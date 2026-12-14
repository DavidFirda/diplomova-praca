# ============================================================
# AdaptPy - POMDP pre ÚLOHY (samoštúdium) nad modelom študenta.
#
#   skrytý stav   s = (L_1 .. L_K), L_k ∈ {vie, nevie} pre každý koncept (podkategóriu)
#   belief        b_k = P(L_k = vie)  = model študenta (algorithms/student_model.py)
#   akcia         a = kategória taxonómie (a v nej koncept = podkategória úlohy)
#   prechod       nevie -> vie s pravdepodobnosťou T_eff · m pri precvičovaní konceptu
#   pozorovanie   výsledok úlohy (sila dôkazu e, typy chýb)
#   odmena        R = 100 · Σ (b'_k - b_k)   (zmena modelu študenta v p. b.)
#   politika      najvyššia očakávaná odmena E[R_k] = 100 (1 - b_k) T_eff (G + (1-G)·0,5) · σ_k
#                 s Thompsonovým vzorkovaním b̃_k ~ Beta(b_k (2+n_k), (1-b_k)(2+n_k));
#                 σ_k = 0,25 pri stagnácii (séria odmien ≤ 1 p. b.), inak 1.
#
# Belief sa neukladá - model študenta sa prepočíta z databázy (services/student_model.py)
# a selektor ho dostane hotový. Súbor data/pomdp/pomdp_<id>_ulohy.json je len čitateľná
# snímka (belief, posledná akcia, posledná odmena) pre admina a analýzu.
# Pôvodný POMDP (algorithms/pomdp.py) ostáva pre hlavný test.
# ============================================================
import json
import os
import random
from datetime import datetime, timezone

from algorithms.storage import save_json

TASK_SESSION = "ulohy"
SNAPSHOT_VERSION = 2


class POMDPTaskSelector:
    def __init__(self, student_id, categories, model, available=None, rng=None):
        """
        model     - StudentModel po všetkých výsledkoch študenta (belief),
        available - koncepty, z ktorých sa dá úloha dať (None = všetky, napr. pri generovaní).
        """
        self.student_id = int(student_id)
        self.categories = list(categories)
        self.model = model
        self.available = set(available) if available is not None else None
        self.rng = rng or random
        self.model_path = os.path.join("data/pomdp", f"pomdp_{self.student_id}_{TASK_SESSION}.json")
        self.last_kc = None
        self.last_draws = {}

    # --- akcia POMDP ---
    def choose_category(self):
        """Kategória ďalšej úlohy; koncept a vzorky očakávaných odmien sú v last_kc / last_draws."""
        available = self.available
        if available is not None:
            available = {k for k in available if self.model.category_of.get(k) in self.categories}
        category, kc, draws = self.model.choose(available or None, self.rng)
        if category not in self.categories:          # koncept mimo zoznamu kategórií selektora
            category = max(self.categories, key=lambda c: self.model.category_values().get(c, 0.0))
            kc = None
        self.last_kc, self.last_draws = kc, draws
        self._save({"last_action": {"category": category, "kc": kc,
                                    "draws": {k: round(v, 3) for k, v in draws.items()},
                                    "at": _now()}})
        return category

    def likely_categories(self):
        """Kategórie od najvyššej očakávanej odmeny (bez žrebovania, bez zmeny stavu) -
        odhad pre generovanie úloh na pozadí (services/task_prefetch.py)."""
        values = self.model.category_values(self.available)
        return sorted(self.categories, key=lambda c: -values.get(c, 0.0))

    def expected_rewards(self):
        """{koncept: očakávaná odmena v p. b.} pri súčasnom belief."""
        return {k: round(self.model.expected_gain(k), 2) for k in self.model.category_of}

    # --- výsledok úlohy ---
    def record(self, update, assignment_id=None):
        """Zapíše odmenu poslednej úlohy do snímky (odmenu počíta model študenta)."""
        self._save({"last_update": {"assignment_id": assignment_id, "at": _now(), **update.log()}})
        return update.reward

    # --- snímka ---
    def _save(self, extra):
        previous = {}
        if os.path.exists(self.model_path):
            try:
                with open(self.model_path, "r", encoding="utf-8") as f:
                    previous = json.load(f)
            except (ValueError, OSError):
                previous = {}
            if previous.get("version") != SNAPSHOT_VERSION:
                # stav pôvodného POMDP (pred modelom študenta) sa odloží, nič sa z neho nepoužíva
                os.replace(self.model_path, self.model_path + ".old")
                previous = {}
        data = {
            "version": SNAPSHOT_VERSION,
            "categories": self.categories,
            "belief": self.model.snapshot(),
            "expected_rewards": self.expected_rewards(),
            "last_action": previous.get("last_action"),
            "last_update": previous.get("last_update"),
        }
        data.update(extra)
        try:
            save_json(self.model_path, data, indent=2, ensure_ascii=False)
        except OSError:
            pass                                        # snímka je len informatívna


def _now():
    return datetime.now(timezone.utc).isoformat()
