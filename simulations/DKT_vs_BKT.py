# ============================================================
# Porovnanie Knowledge Tracing modelov: BKT (model študenta v aplikácii) vs. DKT (LSTM).
#
# Kapitola 2.2 porovnáva BKT a DKT; v aplikácii je primárny BKT, lebo
#   - odmena POMDP je zmena odhadu a BKT ho mení monotónne (DKT môže po správnej
#     odpovedi odhad znížiť - Yeung & Yeung 2018), krok BKT je zároveň Bayesova úprava beliefu,
#   - BKT je interpretovateľný a nepotrebuje trénovacie dáta.
# Tento skript meria, o koľko lepšie by DKT predikoval úspech na 1. pokus na tých istých
# sekvenciách (AUC na odložených študentoch):
#   - simulované sekvencie (Simulation_StudentModel.py, spojitá znalosť, nie BKT), alebo
#   - reálne sekvencie z aplikácie: `flask --app app student-model-export --out seq.json`
#     a potom  python simulations/DKT_vs_BKT.py --data seq.json
#
# DKT (Piech et al. 2015) je tu implementovaný v numpy (LSTM, BPTT, Adam), bez PyTorchu:
#   vstup x_t = one-hot(koncept_t, správnosť_t) (2K), h_t = LSTM(x_t, h_{t-1}),
#   y_t = σ(V h_t + c) ∈ [0,1]^K, strata = BCE predikcie konceptu v čase t+1.
#
# Spustenie (z koreňa repa):  python simulations/DKT_vs_BKT.py [--students 400] [--epochs 40]
# ============================================================
import argparse
import json
import os
import random
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)


# ------------------------------------------------------------
# Dáta
# ------------------------------------------------------------
def simulated_sequences(n_students, seed, n_tasks=30):
    """[(kc, správne na 1. pokus, predikcia BKT pred krokom)] pre každého simulovaného študenta."""
    import Simulation_StudentModel as S
    from algorithms.student_model import Observation, answer_evidence, task_evidence
    seqs = []
    for s in range(n_students):
        rng = random.Random(seed * 100003 + s)
        student = S.SimStudent(random.Random(seed * 7919 + s))
        policy = S.ModelPOMDP(rng)
        seq = []
        for kc in S.PRETEST:
            pred = policy.model.predicted_success(kc)
            ok, retries = student.answer(kc)
            seq.append((kc, int(ok and not retries), pred))
            policy.model.observe(Observation(kc, S.CATEGORY_OF[kc], answer_evidence(ok, retries), "predtest", ok,
                                             first_correct=ok and not retries))
        for _ in range(n_tasks):
            _, kc = policy.choose()
            concepts = S.task_concepts(kc, rng)
            pred = policy.model.predicted_success(kc)
            solved, attempt, hints, mistakes = student.do_task(kc, concepts)
            first = int(solved and attempt == 1 and hints == 0)
            seq.append((kc, first, pred))
            student.learn_from(kc, solved, hints, concepts)
            policy.model.observe(Observation(kc, S.CATEGORY_OF[kc], task_evidence(solved, attempt, hints), "task",
                                             solved, concepts, tuple(mistakes), first_correct=bool(first)))
        seqs.append(seq)
    return seqs, list(S.KCS)


def exported_sequences(path):
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    kcs = data["concepts"]
    seqs = [[(r["kc"], int(r["y"]), r["bkt"]) for r in st["steps"] if r["kc"] in kcs]
            for st in data["students"]]
    return [s for s in seqs if len(s) >= 2], kcs


# ------------------------------------------------------------
# DKT: LSTM v numpy
# ------------------------------------------------------------
def sig(x):
    return 1 / (1 + np.exp(-np.clip(x, -30, 30)))


class DKT:
    def __init__(self, n_kc, hidden=32, seed=0):
        r = np.random.default_rng(seed)
        d, h = 2 * n_kc, hidden
        self.K, self.H = n_kc, hidden
        s = 1 / np.sqrt(h)
        self.p = {"W": r.uniform(-s, s, (d, 4 * h)), "U": r.uniform(-s, s, (h, 4 * h)),
                  "b": np.zeros(4 * h), "V": r.uniform(-s, s, (h, n_kc)), "c": np.zeros(n_kc)}
        self.p["b"][h:2 * h] = 1.0                        # forget gate bias
        self.m = {k: np.zeros_like(v) for k, v in self.p.items()}
        self.v = {k: np.zeros_like(v) for k, v in self.p.items()}
        self.t = 0

    def forward(self, X):
        B, T, _ = X.shape
        H, p = self.H, self.p
        h, c = np.zeros((B, H)), np.zeros((B, H))
        hs, cache = np.zeros((B, T, H)), []
        for t in range(T):
            z = X[:, t] @ p["W"] + h @ p["U"] + p["b"]
            i, f, o, g = sig(z[:, :H]), sig(z[:, H:2 * H]), sig(z[:, 2 * H:3 * H]), np.tanh(z[:, 3 * H:])
            c_new = f * c + i * g
            tc = np.tanh(c_new)
            cache.append((h, c, i, f, o, g, tc))
            h, c = o * tc, c_new
            hs[:, t] = h
        return hs, hs @ p["V"] + p["c"], cache

    def step(self, X, nxt_kc, nxt_y, mask, lr=0.01, clip=5.0):
        B, T, _ = X.shape
        H, p = self.H, self.p
        hs, logits, cache = self.forward(X)
        bi, ti = np.nonzero(mask)
        pr = sig(logits[bi, ti, nxt_kc[bi, ti]])
        n = max(1, len(bi))
        loss = -np.mean(nxt_y[bi, ti] * np.log(pr + 1e-9) + (1 - nxt_y[bi, ti]) * np.log(1 - pr + 1e-9))
        dlog = np.zeros_like(logits)
        dlog[bi, ti, nxt_kc[bi, ti]] = (pr - nxt_y[bi, ti]) / n
        g = {k: np.zeros_like(v) for k, v in p.items()}
        g["V"] = hs.reshape(-1, H).T @ dlog.reshape(-1, self.K)
        g["c"] = dlog.sum(axis=(0, 1))
        dhs = dlog @ p["V"].T
        dh_next, dc_next = np.zeros((B, H)), np.zeros((B, H))
        for t in reversed(range(T)):
            h_prev, c_prev, i, f, o, gg, tc = cache[t]
            dh = dhs[:, t] + dh_next
            do = dh * tc
            dc = dc_next + dh * o * (1 - tc ** 2)
            di, dgg, df = dc * gg, dc * i, dc * c_prev
            dc_next = dc * f
            dz = np.concatenate([di * i * (1 - i), df * f * (1 - f), do * o * (1 - o), dgg * (1 - gg ** 2)], axis=1)
            g["W"] += X[:, t].T @ dz
            g["U"] += h_prev.T @ dz
            g["b"] += dz.sum(axis=0)
            dh_next = dz @ p["U"].T
        norm = np.sqrt(sum((v ** 2).sum() for v in g.values()))
        scale = min(1.0, clip / (norm + 1e-9))
        self.t += 1
        for k in p:                                       # Adam
            gk = g[k] * scale
            self.m[k] = 0.9 * self.m[k] + 0.1 * gk
            self.v[k] = 0.999 * self.v[k] + 0.001 * gk ** 2
            mh = self.m[k] / (1 - 0.9 ** self.t)
            vh = self.v[k] / (1 - 0.999 ** self.t)
            p[k] -= lr * mh / (np.sqrt(vh) + 1e-8)
        return loss

    def predict(self, X, nxt_kc, mask):
        _, logits, _ = self.forward(X)
        bi, ti = np.nonzero(mask)
        return sig(logits[bi, ti, nxt_kc[bi, ti]]), (bi, ti)


def encode(seqs, kc_index):
    K, B = len(kc_index), len(seqs)
    T = max(len(s) for s in seqs) - 1
    X = np.zeros((B, T, 2 * K))
    nk = np.zeros((B, T), dtype=int)
    ny = np.zeros((B, T))
    bkt = np.zeros((B, T))
    mask = np.zeros((B, T), dtype=bool)
    for b, s in enumerate(seqs):
        for t in range(len(s) - 1):
            k, y, _ = s[t]
            X[b, t, kc_index[k] + K * y] = 1.0
            k2, y2, p2 = s[t + 1]
            nk[b, t], ny[b, t], bkt[b, t], mask[b, t] = kc_index[k2], y2, p2, True
    return X, nk, ny, bkt, mask


def auc(pred, y):
    pred, y = np.asarray(pred), np.asarray(y)
    pos, neg = pred[y == 1], pred[y == 0]
    if not len(pos) or not len(neg):
        return float("nan")
    order = np.argsort(np.concatenate([pos, neg]), kind="mergesort")
    ranks = np.empty(len(order))
    ranks[order] = np.arange(1, len(order) + 1)
    return (ranks[:len(pos)].sum() - len(pos) * (len(pos) + 1) / 2) / (len(pos) * len(neg))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--students", type=int, default=400)
    ap.add_argument("--seed", type=int, default=11)
    ap.add_argument("--epochs", type=int, default=40)
    ap.add_argument("--hidden", type=int, default=32)
    ap.add_argument("--data", help="JSON zo `flask student-model-export` (reálne sekvencie)")
    args = ap.parse_args()

    if args.data:
        seqs, kcs = exported_sequences(args.data)
        source = f"reálne dáta ({args.data})"
    else:
        sys.path.insert(0, os.path.join(os.path.dirname(HERE), "student_testing_app", "backend"))
        seqs, kcs = simulated_sequences(args.students, args.seed)
        source = "simulované sekvencie (Simulation_StudentModel.SimStudent)"
    kc_index = {k: i for i, k in enumerate(kcs)}
    rng = random.Random(args.seed)
    order = list(range(len(seqs)))
    rng.shuffle(order)
    cut = int(0.7 * len(order))
    train = [seqs[i] for i in order[:cut]]
    test = [seqs[i] for i in order[cut:]]

    model = DKT(len(kcs), args.hidden, args.seed)
    Xtr, ktr, ytr, _, mtr = encode(train, kc_index)
    for epoch in range(args.epochs):
        idx = np.random.default_rng(epoch).permutation(len(train))
        losses = [model.step(Xtr[b], ktr[b], ytr[b], mtr[b]) for b in np.array_split(idx, max(1, len(idx) // 32))]
        if epoch % 10 == 9:
            print(f"  epocha {epoch + 1}: strata {np.mean(losses):.4f}")

    Xte, kte, yte, bkte, mte = encode(test, kc_index)
    p_dkt, (bi, ti) = model.predict(Xte, kte, mte)
    y = yte[bi, ti]
    p_bkt = bkte[bi, ti]
    print(f"\n{source}: {len(train)} študentov na tréning, {len(test)} na test, {len(y)} predikcií")
    print(f"  BKT (model študenta, bez tréningu)  AUC = {auc(p_bkt, y):.3f}   RMSE = {np.sqrt(np.mean((p_bkt - y) ** 2)):.3f}")
    print(f"  DKT (LSTM {args.hidden}, {args.epochs} epôch)        AUC = {auc(p_dkt, y):.3f}   RMSE = {np.sqrt(np.mean((p_dkt - y) ** 2)):.3f}")

    # konzistentnosť (Yeung & Yeung 2018): klesne predikcia konceptu po správnej odpovedi naň?
    _, logits, _ = model.forward(Xte)
    probs = sig(logits)
    drops = total = 0
    for b, s in enumerate(test):
        for t in range(1, len(s) - 1):
            k, yk, _ = s[t]
            if yk == 1:
                total += 1
                drops += probs[b, t, kc_index[k]] < probs[b, t - 1, kc_index[k]] - 1e-6
    print(f"  DKT: predikcia konceptu klesla po správnej odpovedi naň v {100 * drops / max(1, total):.1f} % prípadov"
          f" (BKT: 0 %, odhad po úspechu vždy rastie)")


if __name__ == "__main__":
    main()
