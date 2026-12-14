# ============================================================
# AdaptPy - MODEL ŠTUDENTA (čistý výpočet, bez databázy).
#
# Model má päť vrstiev nad modelom domény (taxonomy.py) a jednu rozhodovaciu časť:
#
#   1. ZNALOSTI        b_k = P(študent koncept k ovláda) pre každý koncept (KC = podkategória)
#                      Bayesovský Knowledge Tracing (Corbett & Anderson 1995):
#                        sila dôkazu      e ∈ [0, 1]  (správnosť, pokus, nápovedy, originalita, istota)
#                        obťažnosť úlohy  G_q = σ(logit G - κδ), S_q = σ(logit S + κδ)   (Rasch, ako AKT)
#                        predikcia        P(C=1) = b (1 - S_q) + (1 - b) G_q                 (rov. 2.2)
#                        diagnóza         P(o|L) = e(1-S_q) + (1-e)S_q,  P(o|¬L) = eG_q + (1-e)(1-G_q)
#                                         post   = b P(o|L) / (b P(o|L) + (1-b) P(o|¬L))   (rov. 2.3)
#                        učenie           b'     = post + (1 - post) · T_eff · m            (rov. 2.4)
#                                         T_eff  = T · (r0 + (1-r0) · pripravenosť kategórie)
#                        zabúdanie        b ← L0 + (b - L0) · 0,5^(Δdní / polčas)       (medzi sedeniami)
#                        vedľajšie koncepty a koncept z typu chyby: b_k ← b_k + w (b'_k - b_k)
#   2. CHYBY           skóre typov chýb s poklesom (miskoncepcie), chyba -> koncept "na vine"
#   3. SPRÁVANIE       časy, zmena kódu medzi pokusmi, skúšanie naslepo (gaming), Neviem,
#                      stagnácia (wheel-spinning) zo série odmien
#   4. METAKOGNÍCIA    istota pred odoslaním vs. výsledok (kalibrácia, prehnaná istota)
#      A AFEKT         frustrácia / nuda / v poriadku zo správania v sedení
#   5. DIALÓG          správy s asistentom, žiadosti o nápovedu a riešenie, zásahy strážcu
#
#   POMDP (algorithms/pomdp_task_selector.py) - model je jeho belief:
#     skrytý stav  s = (L_1 .. L_K), L_k ∈ {0, 1}
#     akcia        a = kategória + koncept (+ obťažnosť úlohy), pri pomoci typ interakcie
#     ODMENA       R = 100 · Σ_k (b'_k - b_k)   (o koľko p. b. sa zmenil odhad zvládnutia)
#     odmena pomoci asistenta  R_ped = R_hlavný + angažovanosť - halucinácie
#
# Všetko je deterministické vzhľadom na poradie výsledkov, takže sa stav dá kedykoľvek
# prepočítať z databázy (services/student_model.py) - nič sa nedrží v pamäti procesu.
# ============================================================
import math
import random
import statistics
from dataclasses import dataclass, field
from datetime import datetime, timezone


# ------------------------------------------------------------
# Parametre
# ------------------------------------------------------------
@dataclass(frozen=True)
class Params:
    # --- BKT (predvolené; po kategóriách ich môže prepísať by_category) ---
    p_init: float = 0.30            # P(L0): študent koncept ovláda ešte pred prvým výsledkom
    guess: float = 0.15             # G: správne riešenie bez znalosti (tip, skúšanie)
    slip: float = 0.10              # S: chyba napriek znalosti (preklep, nepozornosť)
    learn: float = 0.15             # T: pravdepodobnosť naučenia sa z jednej úlohy
    by_category: dict = field(default_factory=dict)   # {kategória: {p_init, guess, slip, learn}} z fitu
    # m: ako veľmi sa študent z interakcie učí (násobí T)
    learn_task_solved: float = 1.0  # úloha vyriešená (aj s nápovedami)
    learn_task_failed: float = 0.5  # úloha nevyriešená alebo Neviem, videl riešenie
    learn_test: float = 0.3         # predtest / test: len správne/nesprávne + riešenie
    # --- sila dôkazu e ---
    attempt_factor: tuple = (1.0, 0.8, 0.65, 0.55, 0.5)   # pokus 1..5
    hint_credit: tuple = (1.0, 0.75, 0.5, 0.25)            # 0..3 nápovedy (= HINT_CREDIT)
    flagged_weight: float = 0.5     # podozrivé písanie (kontrola originality): dôkaz má polovičnú váhu
    gaming_weight: float = 0.5      # vyriešené skúšaním naslepo: polovičná váha
    unsure_factor: float = 0.85     # vyriešené, ale študent si nebol istý: e × 0,85
    # --- obťažnosť úlohy (Rasch) ---
    difficulty_scale: float = 0.5   # κ: ako silno obťažnosť posúva G a S
    # --- koncepty úlohy (Q-matica) ---
    secondary_weight: float = 0.3   # vedľajší koncept vyriešenej úlohy (stĺpec Concepts)
    blame_weight: float = 0.4       # vedľajší koncept, na ktorý ukazuje typ chyby
    prior_pooling: float = 0.5      # neskúšaný koncept: 50 % P(L0) + 50 % priemer kategórie
    # --- prerekvizity ---
    readiness_floor: float = 0.3    # r0: bez prerekvizít sa študent učí 30 % rýchlosťou
    # --- zabúdanie ---
    forget_half_life_days: float = 60.0   # nad P(L0) sa za 60 dní bez precvičenia stratí polovica
    forget_min_gap_days: float = 1.0      # v rámci jedného dňa sa nezabúda
    # --- stagnácia (z odmien) ---
    stagnation_window: int = 3      # N posledných úloh konceptu bez zlepšenia (odmena ≤ ε)
    stagnation_epsilon: float = 1.0 # ε: odmena do 1 p. b. sa nepovažuje za zlepšenie
    stagnation_mastery: float = 0.6 # ... a odhad stále pod touto hranicou
    stagnation_factor: float = 0.25 # hodnota konceptu pre POMDP sa zníži na štvrtinu
    stagnation_cooldown: int = 4    # na N ďalších úloh
    # --- chyby (miskoncepcie) ---
    mistake_decay: float = 0.8      # po každej úlohe sa skóre chýb násobí
    mistake_active: float = 0.5     # chyba je "aktívna", kým jej skóre neklesne pod (1 výskyt ≈ 3 úlohy)
    overconfident_bonus: float = 0.5  # chyba, pri ktorej si bol študent istý, váži viac
    # --- správanie ---
    rapid_seconds: float = 20.0     # nesprávny pokus do 20 s po predošlom ...
    rapid_change: float = 0.1       # ... s nepatrnou zmenou kódu (< 10 %) = skúšanie naslepo
    gaming_rapid_attempts: int = 2  # od 2 takých pokusov je úloha "gaming"
    hint_burst_seconds: float = 30.0  # 2 nápovedy do 30 s = preklikávanie nápoved
    # --- afekt ---
    session_gap_minutes: float = 30.0   # dlhšia pauza = nové sedenie
    frustration_fail_streak: int = 2    # 2 nevyriešené úlohy po sebe
    boredom_streak: int = 3             # 3 ľahké úlohy po sebe (1. pokus, bez nápovedy, b ≥ 0,8)
    boredom_mastery: float = 0.8
    # --- dialóg a pedagogická akcia ---
    dependency_threshold: float = 0.5   # podiel posledných úloh s ≥ 2 nápovedami / žiadosťou o riešenie
    engagement_bonus: float = 5.0       # R_ped: študent po pomoci pokračoval
    hallucination_penalty: float = 10.0 # R_ped: za každý zásah strážcu do odpovede asistenta
    # --- výstup ---
    weak_threshold: float = 0.6     # slabá kategória / koncept
    mastered_threshold: float = 0.95  # zvládnutý koncept (P(L) > 0,95, kap. 2.2.1)
    low_threshold: float = 0.4      # nízke zvládnutie
    target_success: float = 0.7     # cieľová pravdepodobnosť úspechu pri výbere obťažnosti
    reward_scale: float = 100.0     # odmena v percentuálnych bodoch


DEFAULT_PARAMS = Params()

# Prerekvizity kategórií: z úlohy na OOP sa študent naučí menej, kým nezvláda funkcie
# a údajové typy (T_eff). Kľúče sú názvy kategórií z taxonomy.py.
DEFAULT_PREREQS = {
    "General Concepts": (),
    "Data Types": ("General Concepts",),
    "Functions": ("General Concepts",),
    "Object-Oriented Programming": ("Functions", "Data Types"),
}

# Typ chyby (services/mistakes.py) -> koncepty, ktoré chyba prezrádza ("kto je na vine").
# Uplatní sa len koncept, ktorý úloha naozaj obsahuje (hlavný alebo v stĺpci Concepts).
MISTAKE_KCS = {
    "hranice_cyklu": ("For Loops", "While Loops"),
    "podmienka": ("Branching", "While Loops"),
    "logicky_operator": ("Branching",),
    "aritmetika": ("Variables",),
    "inicializacia": ("Variables",),
    "akumulator": ("Variables", "For Loops"),
    "index": ("Lists", "Strings", "Tuples"),
    "zly_blok": ("For Loops", "While Loops", "Function Definition"),
    "print_namiesto_return": ("Return Values",),
    "kopia": ("Lists",),
    "self": ("Class Definition", "Working with Objects", "Method Calls"),
}

# Typy pomoci asistenta, z ktorých POMDP vyberá (kap. 3.1.3)
PEDAGOGICAL_ACTIONS = ("socratic_question", "hint", "explanation")


def clamp(x, lo=0.0, hi=1.0):
    return max(lo, min(hi, x))


def logit(p):
    p = clamp(p, 1e-6, 1 - 1e-6)
    return math.log(p / (1 - p))


def sigmoid(x):
    return 1 / (1 + math.exp(-x))


# ------------------------------------------------------------
# Sila dôkazu e
# ------------------------------------------------------------
def task_evidence(solved, attempt=1, hints=0, params=DEFAULT_PARAMS):
    """
    Úloha (Úlohy): vyriešená -> hodnotenie za nápovedy × faktor pokusu, nevyriešená/Neviem -> 0.
    Napr. 1. pokus bez nápovedy 1,0 · 2. pokus 0,8 · 3. pokus s 1 nápovedou 0,75·0,65 = 0,49.
    """
    if not solved:
        return 0.0
    a = params.attempt_factor[clamp(int(attempt or 1), 1, len(params.attempt_factor)) - 1]
    h = params.hint_credit[int(clamp(int(hints or 0), 0, len(params.hint_credit) - 1))]
    return round(a * h, 4)


def answer_evidence(correct, retries=0, params=DEFAULT_PARAMS):
    """Predtest / test: správne na prvý pokus 1,0, po oprave 0,8, nesprávne 0."""
    if not correct:
        return 0.0
    return params.attempt_factor[1] if retries else 1.0


def item_difficulty(first_try_successes, finished, prior_rate=0.6, prior_n=4.0):
    """
    Obťažnosť úlohy δ (logit) z výsledkov všetkých študentov (Raschov princíp, kap. 2.2.4 - AKT):
    úspešnosť na prvý pokus vyhladená k priemeru 0,6 (4 "virtuálne" pokusy);
    δ > 0 = ťažšia než priemer, 0 = priemerná alebo bez dát (napr. vygenerovaná úloha).
    """
    rate = (first_try_successes + prior_rate * prior_n) / (finished + prior_n)
    return round(logit(prior_rate) - logit(rate), 4)


def behavior_features(assigned_at, attempts, hint_times=(), params=DEFAULT_PARAMS):
    """
    Správanie pri jednej úlohe. attempts = [(created_at, correct, code)] v poradí pokusov,
    hint_times = časy vyžiadania nápoved. Vráti dict (časy v sekundách, zmeny kódu 0-1, gaming).
    """
    import difflib
    out = {"attempts": len(attempts), "first_submit_s": None, "median_interval_s": None,
           "mean_change": None, "rapid_wrong": 0, "hint_burst": False, "gaming": False}
    if not attempts:
        return out
    times = [t for t, _, _ in attempts]
    if assigned_at and times[0]:
        out["first_submit_s"] = round(max(0.0, (times[0] - assigned_at).total_seconds()), 1)
    intervals, changes = [], []
    for (t0, _, c0), (t1, ok1, c1) in zip(attempts, attempts[1:]):
        dt = (t1 - t0).total_seconds() if t0 and t1 else None
        change = 1 - difflib.SequenceMatcher(None, c0 or "", c1 or "").ratio()
        if dt is not None:
            intervals.append(dt)
        changes.append(change)
        if not ok1 and dt is not None and dt < params.rapid_seconds and change < params.rapid_change:
            out["rapid_wrong"] += 1
    if intervals:
        out["median_interval_s"] = round(statistics.median(intervals), 1)
        out["intervals_s"] = [round(x, 1) for x in intervals]
    if changes:
        out["mean_change"] = round(sum(changes) / len(changes), 3)
    hint_times = sorted(t for t in hint_times if t)
    out["hint_burst"] = any((b - a).total_seconds() < params.hint_burst_seconds
                            for a, b in zip(hint_times, hint_times[1:]))
    out["gaming"] = out["rapid_wrong"] >= params.gaming_rapid_attempts or out["hint_burst"]
    return out


# ------------------------------------------------------------
# Pozorovanie (jeden uzavretý výsledok)
# ------------------------------------------------------------
@dataclass
class Observation:
    kc: str                         # hlavný koncept = podkategória úlohy
    category: str
    result: float                   # sila dôkazu e (0-1)
    source: str = "task"            # "predtest" | "main" | "task"
    solved: bool = None             # úloha: vyriešená? (None -> result >= 0.5)
    concepts: tuple = ()            # všetky koncepty úlohy (Concepts), hlavný sa preskočí
    mistakes: tuple = ()            # typy chýb z nesprávnych pokusov
    flagged: bool = False           # podozrivé písanie (nezrušené adminom)
    ref: tuple = None               # ("task", id) / ("answer", id) - na dohľadanie odmeny
    at: datetime = None
    meta: dict = field(default_factory=dict)   # pokusy, nápovedy, ... (len do logu)
    difficulty: float = 0.0         # δ úlohy (item_difficulty)
    first_correct: bool = None      # 1. pokus správny bez nápovedy (cieľ predikcie, rov. 2.1)
    gave_up: bool = False           # študent zvolil Neviem
    behavior: dict = None           # behavior_features(...)
    confidence: tuple = ()          # [(istota "sure"/"unsure", pokus správny?)] pri pokusoch s voľbou
    dialog: dict = None             # správy s asistentom k úlohe (services/student_model.py)


@dataclass
class KCUpdate:
    kc: str
    role: str                       # "main" | "secondary" | "blame"
    weight: float
    evidence: float
    before: float
    after: float
    diagnosis: float = 0.0          # post - before  (čo sme sa o študentovi dozvedeli)
    learning: float = 0.0           # after - post   (čo sa študent naučil)
    forgotten: float = 0.0          # pokles zabúdaním pred týmto výsledkom (nie je súčasť odmeny)

    @property
    def delta(self):
        return self.after - self.before


@dataclass
class Update:
    """Výsledok jedného pozorovania: zmeny konceptov a odmena POMDP."""
    obs: Observation
    index: int                      # poradie výsledku (1, 2, ...)
    task_index: int                 # poradie úlohy (len úlohy), inak posledné
    kcs: list
    reward: float                   # 100 · Σ Δb  (p. b.)
    reward_main: float              # 100 · Δb hlavného konceptu
    reward_diagnosis: float         # časť hlavného: diagnóza
    reward_learning: float          # časť hlavného: učenie
    expected_reward: float          # očakávaná odmena pred pozorovaním (hlavný koncept)
    readiness: float
    stagnation: bool                # po tejto úlohe je koncept v stagnácii
    predicted: float = None         # P(C=1) pred výsledkom (rov. 2.2), hlavný koncept
    evidence: float = None          # e po úpravách (istota)
    affect_before: str = "ok"
    pedagogy_reward: float = None   # R_ped, ak úlohe pomáhal asistent
    pedagogy_actions: tuple = ()

    def log(self):
        out = {
            "kc": self.obs.kc, "category": self.obs.category, "source": self.obs.source,
            "evidence": round(self.evidence if self.evidence is not None else self.obs.result, 3),
            "predicted": round(self.predicted, 3) if self.predicted is not None else None,
            "first_correct": self.obs.first_correct,
            "difficulty": round(self.obs.difficulty or 0.0, 3),
            "reward": round(self.reward, 2), "reward_main": round(self.reward_main, 2),
            "reward_diagnosis": round(self.reward_diagnosis, 2),
            "reward_learning": round(self.reward_learning, 2),
            "expected_reward": round(self.expected_reward, 2),
            "readiness": round(self.readiness, 3), "stagnation": self.stagnation,
            "affect_before": self.affect_before, "gave_up": self.obs.gave_up,
            "concepts": [{"kc": u.kc, "role": u.role, "weight": round(u.weight, 2),
                          "before": round(100 * u.before, 1), "after": round(100 * u.after, 1),
                          "forgotten": round(100 * u.forgotten, 1)}
                         for u in self.kcs],
        }
        if self.obs.behavior:
            out["behavior"] = {k: v for k, v in self.obs.behavior.items() if k != "intervals_s"}
        if self.pedagogy_reward is not None:
            out["pedagogy"] = {"actions": list(self.pedagogy_actions), "reward": round(self.pedagogy_reward, 2)}
        return out


@dataclass
class KCState:
    p: float                        # b_k
    n: float = 0.0                  # vážený počet dôkazov (neistota)
    tasks: int = 0                  # počet úloh s týmto hlavným konceptom
    rewards: list = field(default_factory=list)   # odmeny úloh s týmto hlavným konceptom
    stagnation_until: int = 0       # do ktorej úlohy (task_index) platí stagnácia
    last_at: datetime = None        # čas, do ktorého je započítané zabúdanie
    practiced_at: datetime = None   # posledné precvičenie (výsledok s týmto konceptom)
    peak: float = 0.0               # najvyšší dosiahnutý odhad (opakovanie po zabudnutí)
    forgotten: float = 0.0          # súčet poklesov zabúdaním
    sources: dict = field(default_factory=dict)   # vážené dôkazy podľa zdroja (predtest/test/úloha)


# ------------------------------------------------------------
# Model
# ------------------------------------------------------------
class StudentModel:
    def __init__(self, taxonomy, params=DEFAULT_PARAMS, prereqs=None):
        """taxonomy = [(kategória, [koncepty])] (taxonomy.TAXONOMY)."""
        self.params = params
        self.taxonomy = [(c, list(subs)) for c, subs in taxonomy]
        self.categories = [c for c, _ in self.taxonomy]
        self.kcs = {c: list(subs) for c, subs in self.taxonomy}
        self.category_of = {k: c for c, subs in self.taxonomy for k in subs}
        self.prereqs = {c: tuple(p for p in (prereqs if prereqs is not None else DEFAULT_PREREQS).get(c, ())
                                 if p in self.kcs) for c in self.categories}
        self.state = {}             # kc -> KCState (len pozorované koncepty)
        self.mistakes = {}          # typ chyby -> skóre (s poklesom)
        self.updates = []           # história (Update)
        self.task_index = 0
        self.tasks = []             # záznamy úloh pre správanie, afekt a dialóg
        self.metacog = {"sure_correct": 0, "sure_wrong": 0, "unsure_correct": 0, "unsure_wrong": 0}
        self.pedagogy = {a: [0, 0.0] for a in PEDAGOGICAL_ACTIONS}   # akcia -> [počet, súčet R_ped]
        self.now = None

    # ---------------- parametre ----------------
    def cp(self, category, name):
        """Parameter BKT pre kategóriu (fit z dát), inak predvolený."""
        return self.params.by_category.get(category, {}).get(name, getattr(self.params, name))

    def _gs(self, category, difficulty=0.0):
        """(G_q, S_q) upravené obťažnosťou úlohy: ťažká úloha = menej tipovania, viac pomýlení."""
        g, s = self.cp(category, "guess"), self.cp(category, "slip")
        if not difficulty:
            return g, s
        k = self.params.difficulty_scale * difficulty
        return sigmoid(logit(g) - k), sigmoid(logit(s) + k)

    # ---------------- 1. znalosti ----------------
    def observed(self, kc):
        return kc in self.state

    def _category_observed_mean(self, category):
        vals = [self.state[k].p for k in self.kcs.get(category, []) if k in self.state]
        return sum(vals) / len(vals) if vals else None

    def prior(self, kc):
        """Neskúšaný koncept: P(L0) kategórie, ak už o kategórii niečo vieme, tak zmes s jej priemerom."""
        category = self.category_of.get(kc)
        l0 = self.cp(category, "p_init")
        mean = self._category_observed_mean(category)
        if mean is None:
            return l0
        w = self.params.prior_pooling
        return (1 - w) * l0 + w * mean

    def mastery(self, kc):
        return self.state[kc].p if kc in self.state else self.prior(kc)

    def evidence_count(self, kc):
        return self.state[kc].n if kc in self.state else 0.0

    def category_mastery(self, category):
        kcs = self.kcs.get(category, [])
        return sum(self.mastery(k) for k in kcs) / len(kcs) if kcs else self.params.p_init

    def overall(self):
        return sum(self.category_mastery(c) for c in self.categories) / len(self.categories)

    def readiness(self, category):
        """Pripravenosť = priemerné zvládnutie prerekvizitných kategórií (1, ak nemá prerekvizity)."""
        pre = self.prereqs.get(category, ())
        if not pre:
            return 1.0
        return sum(self.category_mastery(p) for p in pre) / len(pre)

    def learn_rate(self, category):
        """T_eff = T · (r0 + (1 - r0) · pripravenosť)."""
        p = self.params
        return self.cp(category, "learn") * (p.readiness_floor + (1 - p.readiness_floor) * self.readiness(category))

    def predicted_success(self, kc, difficulty=0.0, b=None):
        """P(C = 1) = b (1 - S_q) + (1 - b) G_q  (rov. 2.2)."""
        b = self.mastery(kc) if b is None else b
        g, s = self._gs(self.category_of.get(kc), difficulty)
        return b * (1 - s) + (1 - b) * g

    def stagnating(self, kc):
        st = self.state.get(kc)
        return bool(st and st.stagnation_until > self.task_index)

    def needs_review(self, kc):
        """Koncept už bol zvládnutý, ale odhad klesol (zabúdanie alebo nové chyby) -> opakovanie."""
        st = self.state.get(kc)
        return bool(st and st.peak >= self.params.mastered_threshold and st.p < self.params.mastered_threshold)

    def weak_categories(self):
        return [c for c in self.categories if self.category_mastery(c) < self.params.weak_threshold]

    def band(self, value):
        if value >= self.params.mastered_threshold:
            return "high"
        return "low" if value < self.params.low_threshold else "medium"

    # ---------------- zabúdanie ----------------
    def _decay(self, kc, at):
        """Zabúdanie medzi sedeniami: nad P(L0) sa za polčas stratí polovica. Vráti pokles."""
        st = self.state.get(kc)
        p = self.params
        if st is None or at is None or st.last_at is None or not p.forget_half_life_days:
            return 0.0
        gap = (at - st.last_at).total_seconds() / 86400
        if gap < p.forget_min_gap_days:
            return 0.0
        floor = self.cp(self.category_of.get(kc), "p_init")
        if st.p <= floor:
            return 0.0
        new = floor + (st.p - floor) * 0.5 ** (gap / p.forget_half_life_days)
        lost = st.p - new
        st.p, st.forgotten, st.last_at = new, st.forgotten + lost, at
        return lost

    def advance(self, now):
        """Posunie model na čas `now` (zabúdanie od posledného precvičenia) - stav 'teraz'."""
        if now is None:
            return
        if now.tzinfo is not None:                  # časy z DB sú naivné UTC
            now = now.astimezone(timezone.utc).replace(tzinfo=None)
        for kc in self.state:
            self._decay(kc, now)
        self.now = now

    # ---------------- 3. správanie ----------------
    def behavior_summary(self, last=10):
        rows = [t["behavior"] for t in self.tasks[-last:] if t.get("behavior")]
        first = [r["first_submit_s"] for r in rows if r.get("first_submit_s") is not None]
        inter = [r["median_interval_s"] for r in rows if r.get("median_interval_s") is not None]
        change = [r["mean_change"] for r in rows if r.get("mean_change") is not None]
        recent = self.tasks[-5:]
        return {
            "tasks": len(self.tasks),
            "median_first_submit_s": round(statistics.median(first), 1) if first else None,
            "median_interval_s": round(statistics.median(inter), 1) if inter else None,
            "mean_code_change": round(sum(change) / len(change), 3) if change else None,
            "gaming_recent": sum(1 for t in recent if (t.get("behavior") or {}).get("gaming")),
            "gave_up_recent": sum(1 for t in recent if t.get("gave_up")),
            "stagnating_concepts": [k for k in self.category_of if self.stagnating(k)],
        }

    # ---------------- 4. afekt a metakognícia ----------------
    def _session_tasks(self):
        """Úlohy aktuálneho sedenia (bez pauzy dlhšej než session_gap_minutes)."""
        gap = self.params.session_gap_minutes * 60
        if not self.tasks:
            return []
        if self.now and self.tasks[-1]["at"] and (self.now - self.tasks[-1]["at"]).total_seconds() > gap:
            return []
        out = [self.tasks[-1]]
        for prev in reversed(self.tasks[:-1]):
            cur = out[-1]
            if prev["at"] and cur["at"] and (cur["at"] - prev["at"]).total_seconds() > gap:
                break
            out.append(prev)
        return list(reversed(out))

    def affect(self):
        """(stav, dôvod): 'frustration' | 'boredom' | 'ok' zo správania v aktuálnom sedení."""
        p = self.params
        tasks = self._session_tasks()
        if not tasks:
            return "ok", None
        last = tasks[-1]
        tail = tasks[-p.frustration_fail_streak:]
        if len(tail) == p.frustration_fail_streak and all(not t["solved"] for t in tail):
            return "frustration", "fail_streak"
        if last["kc"] and self.stagnating(last["kc"]):
            return "frustration", "stagnation"
        beh = last.get("behavior") or {}
        if not last["solved"] and beh.get("rapid_wrong", 0) >= p.gaming_rapid_attempts:
            return "frustration", "rapid_failures"
        easy = tasks[-p.boredom_streak:]
        if len(easy) == p.boredom_streak and all(t["first_try"] and t["before"] >= p.boredom_mastery for t in easy):
            return "boredom", "too_easy"
        return "ok", None

    def calibration(self):
        """Kalibrácia istoty: podiel pokusov, kde istota zodpovedala výsledku (None pod 3 odpoveďami)."""
        m = self.metacog
        total = sum(m.values())
        sure = m["sure_correct"] + m["sure_wrong"]
        return {
            **m, "answers": total,
            "calibration": round((m["sure_correct"] + m["unsure_wrong"]) / total, 3) if total >= 3 else None,
            "overconfidence": round(m["sure_wrong"] / sure, 3) if sure >= 3 else None,
            "overconfident_recent": sum(t.get("sure_wrong", 0) for t in self.tasks[-3:]),
        }

    def target_success(self):
        """Cieľová P(úspech) pri výbere obťažnosti: frustrácia -> ľahšie, nuda -> ťažšie."""
        state, _ = self.affect()
        return {"frustration": 0.85, "boredom": 0.55}.get(state, self.params.target_success)

    # ---------------- 5. dialóg ----------------
    def dialog_summary(self, last=5):
        recent = [t for t in self.tasks[-last:]]
        help_tasks = [t for t in recent if (t.get("dialog") or {}).get("student_messages")]
        dependent = [t for t in recent if t["hints"] >= 2 or (t.get("dialog") or {}).get("solution_requests")]
        allt = [t.get("dialog") or {} for t in self.tasks]
        return {
            "tasks_with_assistant": sum(1 for d in allt if d.get("student_messages")),
            "student_messages": sum(d.get("student_messages", 0) for d in allt),
            "hint_requests": sum(d.get("hint_requests", 0) for d in allt),
            "solution_requests": sum(d.get("solution_requests", 0) for d in allt),
            "guard_hits": sum(d.get("guard_hits", 0) for d in allt),
            "engagement_rate": (round(sum(1 for d in allt if d.get("engaged")) /
                                      max(1, sum(1 for d in allt if d.get("assistant_messages"))), 3)
                                if any(d.get("assistant_messages") for d in allt) else None),
            "help_recent": len(help_tasks),
            "dependency": round(len(dependent) / len(recent), 3) if recent else 0.0,
        }

    # ---------------- pedagogická akcia (typ pomoci asistenta) ----------------
    def pedagogical_action(self, kc, task_mistakes=(), task_concepts=()):
        """
        Typ pomoci asistenta pri úlohe s konceptom kc: (akcia, skóre, dôvody).
        Pravidlá podľa beliefu (scaffolding: čím viac vie, tým menej priamej pomoci) + naučená
        priemerná odmena R_ped tejto akcie u študenta (zmrštená k 0 pri málo pozorovaniach).
        """
        p = self.params
        b = self.mastery(kc) if kc in self.category_of else p.p_init
        affect, _ = self.affect()
        score = {
            "socratic_question": 1.0 if b >= 0.5 else 0.3,
            "hint": 0.8 if 0.3 <= b < 0.8 else 0.4,
            "explanation": 1.0 if b < 0.3 else 0.2,
        }
        reasons = [f"b={b:.2f}"]
        if affect == "frustration" or (kc and self.stagnating(kc)):
            score["explanation"] += 0.6
            score["socratic_question"] -= 0.4
            reasons.append("frustration" if affect == "frustration" else "stagnation")
        concepts = set(task_concepts or ()) | ({kc} if kc else set())
        related = [m for m in set(task_mistakes or ()) | set(self.active_mistakes())
                   if set(MISTAKE_KCS.get(m, ())) & concepts]
        if related or self.calibration()["overconfident_recent"]:
            score["socratic_question"] += 0.4       # miskoncepcia: nech ju študent objaví sám
            reasons.append("misconception:" + ",".join(sorted(related)) if related else "overconfident")
        if self.dialog_summary()["dependency"] >= p.dependency_threshold:
            score["socratic_question"] += 0.3
            score["hint"] -= 0.3
            reasons.append("dependency")
        for a, (n, total) in self.pedagogy.items():
            if n:
                score[a] += (n / (n + 3)) * (total / n) / 20      # naučená hodnota (20 p. b. = +1)
        action = max(score, key=score.get)
        return action, {a: round(v, 3) for a, v in score.items()}, reasons

    # ---------------- hodnota akcie POMDP ----------------
    def expected_gain(self, kc, b=None):
        """
        Očakávaná odmena (p. b.) za úlohu s hlavným konceptom kc pri belief b:
            E[R] = 100 · (1 - b) · T_eff · (G · m_vyriešená + (1 - G) · m_nevyriešená)
        Diagnostická časť má nulovú strednú hodnotu (E[post] = b), takže očakávaná odmena
        je očakávané učenie.
        """
        p = self.params
        b = self.mastery(kc) if b is None else b
        category = self.category_of.get(kc)
        g = self.cp(category, "guess")
        m = g * p.learn_task_solved + (1 - g) * p.learn_task_failed
        return p.reward_scale * (1 - b) * self.learn_rate(category) * m

    def selection_value(self, kc, b=None):
        """
        Hodnota konceptu pre výber POMDP: E[R] · σ (stagnácia 0,25) · α (afekt):
        frustrácia α = 0,4 + P(úspech) (dosiahnuteľné úlohy), nuda α = 1,4 - P(úspech) (výzva).
        """
        p = self.params
        value = self.expected_gain(kc, b)
        if self.stagnating(kc):
            value *= p.stagnation_factor
        affect, _ = self.affect()
        if affect != "ok":
            ps = self.predicted_success(kc, 0.0, b)
            value *= (0.4 + ps) if affect == "frustration" else (1.4 - ps)
        return value

    def sample_mastery(self, kc, rng=random):
        """Vzorka z neistoty odhadu: Beta so strednou hodnotou b a 'počtom' 2 + n."""
        b = clamp(self.mastery(kc), 1e-3, 1 - 1e-3)
        nu = 2.0 + self.evidence_count(kc)
        return rng.betavariate(b * nu, (1 - b) * nu)

    def sample_gains(self, kcs=None, rng=random):
        """Thompsonovo vzorkovanie: {kc: hodnota konceptu pri vyžrebovanom b̃}."""
        kcs = list(kcs) if kcs is not None else list(self.category_of)
        return {k: self.selection_value(k, self.sample_mastery(k, rng)) for k in kcs}

    def choose(self, available=None, rng=random):
        """
        Akcia POMDP: (kategória, koncept, vzorky). Vyhráva koncept s najvyššou vyžrebovanou
        hodnotou; kategória je jeho kategória. available = koncepty, z ktorých sa dá úloha dať.
        """
        kcs = [k for k in self.category_of if available is None or k in available] or list(self.category_of)
        draws = self.sample_gains(kcs, rng)
        kc = max(draws, key=draws.get)
        return self.category_of[kc], kc, draws

    def choose_kc(self, category, candidates, draws=None, rng=random):
        """Koncept v kategórii: najvyššia vzorka (z ťahu POMDP, ak je k dispozícii)."""
        candidates = [k for k in candidates if self.category_of.get(k) == category] or list(candidates)
        if not candidates:
            return None, {}
        if draws is None or not all(k in draws for k in candidates):
            draws = self.sample_gains(candidates, rng)
        sub = {k: draws[k] for k in candidates}
        return max(sub, key=sub.get), sub

    def choose_difficulty(self, kc, items):
        """
        Obťažnosť v rámci témy: z [(id, δ)] poradie úloh podľa toho, ako blízko je predikovaná
        P(úspech) k cieľu (0,7; frustrácia 0,85; nuda 0,55). Vráti [(id, P(úspech))] od najlepšej.
        """
        target = self.target_success()
        scored = [(qid, self.predicted_success(kc, d)) for qid, d in items]
        return sorted(scored, key=lambda x: abs(x[1] - target))

    def category_values(self, available=None):
        """Deterministické poradie kategórií: najvyššia hodnota konceptu (bez žrebovania)."""
        out = {}
        for c in self.categories:
            gains = [self.selection_value(k) for k in self.kcs[c] if available is None or k in available]
            out[c] = max(gains) if gains else 0.0
        return out

    # ---------------- aktualizácia ----------------
    def _bkt(self, b, e, m, t, g, s):
        like_l = e * (1 - s) + (1 - e) * s
        like_n = e * g + (1 - e) * (1 - g)
        post = b * like_l / (b * like_l + (1 - b) * like_n)
        return post, post + (1 - post) * t * m

    def _apply(self, kc, role, weight, e, m, t, at, gs, source):
        forgotten = self._decay(kc, at)
        before = self.mastery(kc)
        post, full = self._bkt(before, e, m, t, *gs)
        after = before + weight * (full - before)
        diag = weight * (post - before)
        st = self.state.get(kc)
        if st is None:
            st = self.state[kc] = KCState(p=before)
        st.p = clamp(after, 1e-4, 1 - 1e-4)
        st.n += weight
        st.peak = max(st.peak, st.p)
        st.sources[source] = round(st.sources.get(source, 0.0) + weight, 3)
        st.last_at = at or st.last_at
        st.practiced_at = at or st.practiced_at
        return KCUpdate(kc=kc, role=role, weight=weight, evidence=e, before=before, after=st.p,
                        diagnosis=diag, learning=st.p - before - diag, forgotten=forgotten)

    def _learning_multiplier(self, obs):
        p = self.params
        if obs.source != "task":
            return p.learn_test
        solved = obs.solved if obs.solved is not None else obs.result >= 0.5
        return p.learn_task_solved if solved and not obs.gave_up else p.learn_task_failed

    def observe(self, obs):
        """Spracuje jeden výsledok, vráti Update (zmeny konceptov a odmenu)."""
        p = self.params
        affect_before, _ = self.affect()
        if obs.source == "task":
            self.task_index += 1
        e = 0.0 if obs.gave_up else clamp(float(obs.result))
        solved = (obs.solved if obs.solved is not None else e >= 0.5) and not obs.gave_up

        # metakognícia: istota pri pokusoch
        sure_wrong = 0
        for stated, correct in obs.confidence or ():
            key = f"{'sure' if stated == 'sure' else 'unsure'}_{'correct' if correct else 'wrong'}"
            self.metacog[key] += 1
            sure_wrong += stated == "sure" and not correct
        if solved and obs.confidence and obs.confidence[-1][0] == "unsure":
            e *= p.unsure_factor                # vyriešil, ale sám si nebol istý

        w0 = 1.0
        if e > 0 and obs.flagged:
            w0 *= p.flagged_weight
        if e > 0 and (obs.behavior or {}).get("gaming"):
            w0 *= p.gaming_weight
        m = self._learning_multiplier(obs)
        kc = obs.kc if obs.kc in self.category_of else None
        category = obs.category if obs.category in self.kcs else self.category_of.get(kc)
        t = self.learn_rate(category) if category else p.learn
        readiness = self.readiness(category) if category else 1.0
        forgotten_main = self._decay(kc, obs.at) if kc else 0.0   # zabúdanie pred predikciou aj odmenou
        expected = self.expected_gain(kc) if kc and obs.source == "task" else 0.0
        predicted = self.predicted_success(kc, obs.difficulty) if kc else None
        before_main = self.mastery(kc) if kc else None
        gs = self._gs(category, obs.difficulty) if category else (p.guess, p.slip)

        concepts = [k for k in dict.fromkeys(obs.concepts or ()) if k in self.category_of and k != kc]
        mistakes = tuple(obs.mistakes or ()) + (("neviem",) if obs.gave_up else ())
        blamed = set()
        for mistake in mistakes:
            blamed.update(k for k in MISTAKE_KCS.get(mistake, ()) if k in concepts)

        updates = []
        if kc:
            updates.append(self._apply(kc, "main", w0, e, m, t, obs.at, gs, obs.source))
        for k in concepts:
            kgs = self._gs(self.category_of[k])
            if k in blamed:                     # chyba ukazuje na tento koncept
                updates.append(self._apply(k, "blame", w0 * p.blame_weight, 0.0, m, t, obs.at, kgs, obs.source))
            elif e >= 0.5:                      # koncept bol použitý vo fungujúcom riešení
                updates.append(self._apply(k, "secondary", w0 * p.secondary_weight, e, m, t, obs.at, kgs, obs.source))

        # 2. chyby (miskoncepcie): pokles starých, pripočítanie nových
        if obs.source == "task":
            self.mistakes = {k: v * p.mistake_decay for k, v in self.mistakes.items()
                             if v * p.mistake_decay >= 0.05}
            for mistake in dict.fromkeys(mistakes):
                bonus = p.overconfident_bonus if sure_wrong and mistake != "neviem" else 0.0
                self.mistakes[mistake] = self.mistakes.get(mistake, 0.0) + 1.0 + bonus

        main = updates[0] if updates and updates[0].role == "main" else None
        if main is not None:
            main.forgotten = forgotten_main
        scale = p.reward_scale
        reward = scale * sum(u.delta for u in updates)
        stagnation = False
        if main is not None and obs.source == "task":
            st = self.state[kc]
            st.tasks += 1
            st.rewards = (st.rewards + [scale * main.delta])[-p.stagnation_window:]
            if scale * main.delta > p.stagnation_epsilon:
                st.stagnation_until = 0         # zlepšenie -> stagnácia končí
            elif (len(st.rewards) >= p.stagnation_window
                  and all(r <= p.stagnation_epsilon for r in st.rewards) and st.p < p.stagnation_mastery):
                st.stagnation_until = self.task_index + p.stagnation_cooldown
                st.rewards = []                 # nová stagnácia až po ďalších N úlohách
            stagnation = st.stagnation_until > self.task_index

        # 5. dialóg: odmena pomoci asistenta R_ped = zmena znalosti + angažovanosť - halucinácie
        ped_reward, actions = None, ()
        dialog = obs.dialog or {}
        if obs.source == "task" and dialog.get("actions"):
            actions = tuple(dict.fromkeys(dialog["actions"]))
            ped_reward = ((scale * main.delta if main else 0.0)
                          + p.engagement_bonus * bool(dialog.get("engaged"))
                          - p.hallucination_penalty * dialog.get("guard_hits", 0))
            for a in actions:
                if a in self.pedagogy:
                    self.pedagogy[a][0] += 1
                    self.pedagogy[a][1] += ped_reward

        if obs.source == "task":
            self.tasks.append({
                "at": obs.at, "kc": kc, "solved": solved, "gave_up": obs.gave_up,
                "first_try": bool(obs.first_correct), "before": before_main if before_main is not None else 0.0,
                "hints": int((obs.meta or {}).get("hints") or 0), "behavior": obs.behavior,
                "dialog": dialog, "sure_wrong": sure_wrong,
            })

        update = Update(
            obs=obs, index=len(self.updates) + 1, task_index=self.task_index, kcs=updates,
            reward=reward, reward_main=scale * main.delta if main else 0.0,
            reward_diagnosis=scale * main.diagnosis if main else 0.0,
            reward_learning=scale * main.learning if main else 0.0,
            expected_reward=expected, readiness=readiness, stagnation=stagnation,
            predicted=predicted, evidence=e, affect_before=affect_before,
            pedagogy_reward=ped_reward, pedagogy_actions=actions,
        )
        self.updates.append(update)
        return update

    # ---------------- výstupy ----------------
    def active_mistakes(self):
        return sorted((k for k, v in self.mistakes.items() if v >= self.params.mistake_active),
                      key=lambda k: -self.mistakes[k])

    def task_rewards(self):
        return [u.reward for u in self.updates if u.obs.source == "task"]

    def predictions(self):
        """[(P(C=1) pred výsledkom, 1. pokus správny bez nápovedy)] - na AUC a kalibráciu."""
        return [(u.predicted, bool(u.obs.first_correct)) for u in self.updates
                if u.predicted is not None and u.obs.first_correct is not None]

    def snapshot(self):
        """Celý stav modelu (JSON) - súbor POMDP, admin, AI asistent."""
        p = self.params
        rewards = self.task_rewards()
        affect, reason = self.affect()
        return {
            "overall": round(self.overall(), 4),
            "categories": {c: {"mastery": round(self.category_mastery(c), 4),
                               "readiness": round(self.readiness(c), 4),
                               "weak": self.category_mastery(c) < p.weak_threshold}
                           for c in self.categories},
            "concepts": {k: {"mastery": round(self.mastery(k), 4), "band": self.band(self.mastery(k)),
                             "observed": self.observed(k),
                             "evidence": round(self.evidence_count(k), 2),
                             "sources": dict(self.state[k].sources) if k in self.state else {},
                             "tasks": self.state[k].tasks if k in self.state else 0,
                             "last_practiced": (self.state[k].practiced_at.isoformat()
                                                if k in self.state and self.state[k].practiced_at else None),
                             "forgotten": round(self.state[k].forgotten, 4) if k in self.state else 0.0,
                             "review": self.needs_review(k),
                             "stagnation": self.stagnating(k),
                             "predicted_success": round(self.predicted_success(k), 4),
                             "expected_reward": round(self.expected_gain(k), 2),
                             "selection_value": round(self.selection_value(k), 2)}
                         for k in self.category_of},
            "mistakes": {k: round(v, 3) for k, v in sorted(self.mistakes.items(), key=lambda kv: -kv[1])},
            "active_mistakes": self.active_mistakes(),
            "behavior": self.behavior_summary(),
            "affect": {"state": affect, "reason": reason, "target_success": self.target_success()},
            "metacognition": self.calibration(),
            "dialog": self.dialog_summary(),
            "pedagogy": {a: {"n": n, "mean_reward": round(total / n, 2) if n else None}
                         for a, (n, total) in self.pedagogy.items()},
            "rewards": {"count": len(rewards), "total": round(sum(rewards), 2),
                        "last": round(rewards[-1], 2) if rewards else None},
            "tasks_done": self.task_index,
        }


def replay(taxonomy, observations, params=DEFAULT_PARAMS, prereqs=None, now=None):
    """Model po prehratí výsledkov v danom poradí: (model, [Update])."""
    model = StudentModel(taxonomy, params, prereqs)
    updates = [model.observe(o) for o in observations]
    model.advance(now)
    return model, updates
