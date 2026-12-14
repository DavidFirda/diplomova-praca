# ============================================================
# Simulácia: model študenta (BKT po konceptoch) + POMDP s odmenou = zmena modelu.
#
# Overuje dve veci na syntetických študentoch, ktorých skutočné znalosti poznáme:
#   1. MÁ ODMENA ZMYSEL?  korelácia odmeny (a jej súčtu za sedenie) so skutočným
#                         zlepšením študenta; porovnanie so starou odmenou POMDP
#                         (náhodný prechod stavu, +10/+15/-1/-5/-10).
#   2. UČÍ SA ŠTUDENT VIAC? skutočné zvládnutie po 30 úlohách pri troch politikách:
#                         náhodný výber, pôvodný POMDP (Beta + slabé kategórie)
#                         a nový POMDP nad modelom študenta.
#
# Simulovaný študent ZÁMERNE nie je BKT (inak by test bol triviálny): znalosť je spojitá
# θ ∈ [0, 1], úspech pokusu je logistická funkcia θ, učí sa spojito a závisí od
# skutočných prerekvizít. Model študenta o tom nič nevie, vidí len výsledky úloh.
#
# Spustenie (z koreňa repa):  python simulations/Simulation_StudentModel.py [--plot]
# ============================================================
import argparse
import math
import os
import random
import statistics
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "student_testing_app", "backend"))

from algorithms.student_model import (  # noqa: E402
    MISTAKE_KCS, Observation, StudentModel, answer_evidence, task_evidence,
)
from taxonomy import CATEGORIES, CATEGORY_OF, SUBCATEGORIES, TAXONOMY  # noqa: E402

KCS = list(CATEGORY_OF)
PREREQ_TRUE = {"General Concepts": [], "Data Types": ["General Concepts"],
               "Functions": ["General Concepts"], "Object-Oriented Programming": ["Functions", "Data Types"]}
CAT_DIFFICULTY = {"General Concepts": 0.0, "Data Types": 0.1, "Functions": 0.2, "Object-Oriented Programming": 0.3}
MASTERED = 0.7
N_TASKS = 30
PRETEST = [kc for c in CATEGORIES for kc in SUBCATEGORIES[c][:3]]     # 3 otázky na kategóriu


# ------------------------------------------------------------
# Simulovaný študent
# ------------------------------------------------------------
class SimStudent:
    def __init__(self, rng):
        self.rng = rng
        ability = rng.gauss(0, 1)
        self.learn = min(0.35, max(0.03, rng.lognormvariate(math.log(0.12), 0.5)))
        self.theta = {}
        for c in CATEGORIES:
            cat_shift = rng.gauss(0, 0.8) - 2.5 * CAT_DIFFICULTY[c]
            for kc in SUBCATEGORIES[c]:
                z = 0.3 * ability + cat_shift + rng.gauss(0, 0.6) - 0.4
                self.theta[kc] = 1 / (1 + math.exp(-1.6 * z))

    def cat_theta(self, c):
        return statistics.mean(self.theta[k] for k in SUBCATEGORIES[c])

    def readiness(self, c):
        pre = PREREQ_TRUE[c]
        return min(1.0, statistics.mean(self.cat_theta(p) for p in pre) / 0.7) if pre else 1.0

    def p_solve(self, kc, bonus=0.0):
        return 1 / (1 + math.exp(-9 * (self.theta[kc] + bonus - 0.55)))

    def answer(self, kc):
        """Predtest: jedna odpoveď + jedna oprava."""
        if self.rng.random() < self.p_solve(kc):
            return True, 0
        if self.rng.random() < self.p_solve(kc, 0.05):
            return True, 1
        return False, 1

    def do_task(self, kc, concepts):
        """Úloha: max 5 pokusov, po nesprávnom pokuse nápoveda s pravdepodobnosťou 0,5 (max 3)."""
        hints, mistakes = 0, []
        weak_sec = [k for k in concepts if k != kc and self.theta[k] < 0.5]
        for attempt in range(1, 6):
            if self.rng.random() < self.p_solve(kc, 0.08 * (attempt - 1) + 0.1 * hints):
                return True, attempt, hints, mistakes
            # chyba: ak je študent slabý v niektorom vedľajšom koncepte, chyba je často tam
            cand = [m for m, ks in MISTAKE_KCS.items() if any(k in weak_sec for k in ks)]
            if cand and self.rng.random() < 0.6:
                mistakes.append(self.rng.choice(cand))
            if hints < 3 and self.rng.random() < 0.5:
                hints += 1
        return False, 5, hints, mistakes

    def learn_from(self, kc, solved, hints, concepts):
        c = CATEGORY_OF[kc]
        gain = self.learn * (1.0 if solved else 0.6) * (0.25 + 0.75 * self.readiness(c)) * (1 + 0.15 * hints)
        before = self.theta[kc]
        self.theta[kc] += gain * (1 - self.theta[kc])
        for k in concepts:
            if k != kc:
                self.theta[k] += 0.25 * gain * (1 - self.theta[k])
        return self.theta[kc] - before

    def mean_theta(self):
        return statistics.mean(self.theta.values())

    def mastered(self):
        return sum(1 for v in self.theta.values() if v >= MASTERED)


def task_concepts(kc, rng):
    """Koncepty úlohy (ako stĺpec Concepts): hlavný + 1-3 vedľajšie, väčšinou zo základov."""
    base = ["Variables", "For Loops", "Branching", "Lists", "Strings", "Function Definition", "Return Values"]
    extra = rng.sample([k for k in base if k != kc], rng.randint(1, 3))
    return tuple([kc] + extra)


# ------------------------------------------------------------
# Politiky
# ------------------------------------------------------------
class RandomPolicy:
    name = "náhodný výber"

    def __init__(self, rng):
        self.rng = rng

    def choose(self):
        c = self.rng.choice(CATEGORIES)
        return c, self.rng.choice(SUBCATEGORIES[c])

    def observe(self, kc, e, solved, concepts, mistakes, source):
        return None


class OldPOMDP:
    """Pôvodný POMDP (algorithms/pomdp.py): Beta(α, β) po kategóriách so zabúdaním 0,95, slabé kategórie
    vyberá úmerne slabosti; podkategória Thompson (najnižšie θ). Odmena: náhodný prechod stavu."""
    name = "pôvodný POMDP"

    def __init__(self, rng):
        self.rng = rng
        self.perf = {c: [1.0, 1.0] for c in CATEGORIES}
        self.sub = {k: [0, 0.0] for k in KCS}
        self.state = (rng.choice(CATEGORIES), 1)

    def strength(self, c):
        a, b = self.perf[c]
        w = (a + b) / (a + b + 5)
        return w * a / (a + b) + (1 - w) * 0.6

    def choose(self):
        weak = [c for c in CATEGORIES if self.strength(c) < 0.6]
        if weak:
            ws = [1 - self.strength(c) for c in weak]
            c = self.rng.choices(weak, weights=ws)[0]
        else:
            c = max(CATEGORIES, key=lambda c: self.rng.betavariate(*self.perf[c]))
        draws = {k: self.rng.betavariate(1 + self.sub[k][1], 1 + self.sub[k][0] - self.sub[k][1])
                 for k in SUBCATEGORIES[c]}
        return c, min(draws, key=draws.get)

    def observe(self, kc, e, solved, concepts, mistakes, source):
        c = CATEGORY_OF[kc]
        credit = e if source != "task" else (e if solved else 0.0)
        for cat in (c,):
            self.perf[cat] = [self.perf[cat][0] * 0.95 + credit, self.perf[cat][1] * 0.95 + 1 - credit]
        self.sub[kc][0] += 1
        self.sub[kc][1] += credit
        if source != "task":
            return None
        # stará odmena: prechod stavu nezávisí od odpovede
        cat, lvl = self.state
        if not solved:
            return -10.0
        if cat != c:
            return -1.0
        r = self.rng.random()
        nxt = min(3, lvl + 1) if r < 0.8 else (lvl if self.rng.random() < 0.1 else max(1, lvl - 1))
        if lvl == 3:
            nxt = 3
        self.state = (cat, nxt)
        return 10.0 if nxt > lvl else (-1.0 if nxt == lvl else -5.0)


class ModelPOMDP:
    name = "nový POMDP (model študenta)"

    def __init__(self, rng):
        self.rng = rng
        self.model = StudentModel(TAXONOMY)

    def choose(self):
        c, kc, _ = self.model.choose(rng=self.rng)
        return c, kc

    def observe(self, kc, e, solved, concepts, mistakes, source):
        u = self.model.observe(Observation(kc, CATEGORY_OF[kc], e, source, solved, concepts, tuple(mistakes)))
        self.last = u
        return u.reward if source == "task" else None


# ------------------------------------------------------------
# Beh
# ------------------------------------------------------------
def run(policy_cls, seed, n_students):
    rows = []
    for s in range(n_students):
        rng = random.Random(seed * 100003 + s)
        student = SimStudent(random.Random(seed * 7919 + s))
        policy = policy_cls(rng)
        for kc in PRETEST:
            ok, retries = student.answer(kc)
            policy.observe(kc, answer_evidence(ok, retries), ok, (kc,), (), "predtest")
        start_mean, start_mastered = student.mean_theta(), student.mastered()
        start_weak = {c: student.cat_theta(c) for c in CATEGORIES}
        rewards, true_gains, fails, model_pred, outcomes, learn_part = [], [], 0, [], [], []
        for _ in range(N_TASKS):
            c, kc = policy.choose()
            concepts = task_concepts(kc, rng)
            if isinstance(policy, ModelPOMDP):
                b = policy.model.mastery(kc)
                p = policy.model.params
                model_pred.append(b * (1 - p.slip) + (1 - b) * p.guess)
            solved, attempt, hints, mistakes = student.do_task(kc, concepts)
            if isinstance(policy, ModelPOMDP):
                outcomes.append(1 if solved and attempt == 1 and hints == 0 else 0)
            before = student.mean_theta()
            student.learn_from(kc, solved, hints, concepts)
            true_gains.append(100 * (student.mean_theta() - before) * len(KCS))
            fails += 0 if solved else 1
            r = policy.observe(kc, task_evidence(solved, attempt, hints), solved, concepts, mistakes, "task")
            rewards.append(r if r is not None else 0.0)
            if isinstance(policy, ModelPOMDP):
                learn_part.append(sum(100 * (k.learning) for k in policy.last.kcs))
        weakest = min(start_weak, key=start_weak.get)
        rows.append({
            "gain_mean": 100 * (student.mean_theta() - start_mean),
            "mastered_gain": student.mastered() - start_mastered,
            "weak_gain": 100 * (student.cat_theta(weakest) - start_weak[weakest]),
            "fail_rate": fails / N_TASKS,
            "rewards": rewards, "true_gains": true_gains,
            "reward_sum": sum(r or 0 for r in rewards), "true_sum": sum(true_gains),
            "pred": model_pred, "out": outcomes, "learn_part": learn_part,
            "model_vs_true": ([(policy.model.mastery(k), student.theta[k]) for k in KCS]
                              if isinstance(policy, ModelPOMDP) else []),
        })
    return rows


def pearson(x, y):
    if len(x) < 3 or statistics.pstdev(x) == 0 or statistics.pstdev(y) == 0:
        return float("nan")
    return statistics.correlation(x, y)


def auc(pred, out):
    pos = [p for p, o in zip(pred, out) if o]
    neg = [p for p, o in zip(pred, out) if not o]
    if not pos or not neg:
        return float("nan")
    wins = sum((p > n) + 0.5 * (p == n) for p in pos for n in neg)
    return wins / (len(pos) * len(neg))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--students", type=int, default=300)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--plot", action="store_true")
    args = ap.parse_args()

    results = {}
    for cls in (RandomPolicy, OldPOMDP, ModelPOMDP):
        results[cls.name] = run(cls, args.seed, args.students)

    print(f"{args.students} simulovaných študentov, predtest 12 otázok + {N_TASKS} úloh\n")
    print(f"{'politika':30} {'Δ znalosť (p.b.)':>17} {'+ zvládnuté KC':>15} {'Δ najslabšia kat.':>18} {'neúspešné úlohy':>16}")
    for name, rows in results.items():
        print(f"{name:30} {statistics.mean(r['gain_mean'] for r in rows):17.1f} "
              f"{statistics.mean(r['mastered_gain'] for r in rows):15.2f} "
              f"{statistics.mean(r['weak_gain'] for r in rows):18.1f} "
              f"{100 * statistics.mean(r['fail_rate'] for r in rows):15.0f} %")

    print("\nZmysel odmeny (korelácia so skutočným zlepšením študenta):")
    for name in ("pôvodný POMDP", "nový POMDP (model študenta)"):
        rows = results[name]
        per_task_r = [r for row in rows for r in row["rewards"]]
        per_task_g = [g for row in rows for g in row["true_gains"]]
        print(f"  {name:30} úloha: r = {pearson(per_task_r, per_task_g):5.2f}   "
              f"súčet za sedenie: r = {pearson([x['reward_sum'] for x in rows], [x['true_sum'] for x in rows]):5.2f}")

    rows = results["nový POMDP (model študenta)"]
    print(f"  {'  z toho časť učenie':30} úloha: r = {pearson([x for r in rows for x in r['learn_part']], [g for r in rows for g in r['true_gains']]):5.2f}")
    pairs = [p for row in rows for p in row["model_vs_true"]]
    print("\nModel študenta vs. skutočnosť:")
    print(f"  korelácia odhadu b_k a skutočnej znalosti θ_k (koniec):      r = {pearson([a for a, _ in pairs], [b for _, b in pairs]):.2f}")
    print(f"  AUC predikcie úspechu ďalšej úlohy (1. pokus bez nápovedy):  {auc([p for r in rows for p in r['pred']], [o for r in rows for o in r['out']]):.2f}")

    if args.plot:
        import matplotlib.pyplot as plt
        fig, ax = plt.subplots(1, 2, figsize=(11, 4))
        for name in ("pôvodný POMDP", "nový POMDP (model študenta)"):
            rs = results[name]
            ax[0].scatter([x["true_sum"] for x in rs], [x["reward_sum"] for x in rs], s=8, alpha=0.5, label=name)
        ax[0].set_xlabel("skutočné zlepšenie za sedenie")
        ax[0].set_ylabel("súčet odmien POMDP")
        ax[0].legend()
        names = list(results)
        ax[1].bar(names, [statistics.mean(r["gain_mean"] for r in results[n]) for n in names])
        ax[1].set_ylabel("Δ priemerná znalosť (p. b.)")
        plt.tight_layout()
        plt.show()


if __name__ == "__main__":
    main()
