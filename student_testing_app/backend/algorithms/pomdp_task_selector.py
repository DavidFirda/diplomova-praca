# ============================================================
# AdaptPy - POMDP selektor pre ÚLOHY (samoštúdium).
#
# Rovnaký POMDP ako pri hlavnom teste (algorithms/pomdp.py), len:
#  - stav sa drží v samostatnom súbore pomdp_<id>_ulohy.json (nemieša sa s testami),
#  - akcia POMDP = kategória taxonómie (taxonomy.py); POMDP vyberá len kategóriu,
#    podkategóriu, typ chyby a samotnú úlohu (z DB alebo vygenerovanú) vyberá
#    services/task_selection.py,
#  - pri prvom vytvorení sa politika "zahreje" z doterajších výsledkov študenta
#    (predtest, testy aj ukončené úlohy), takže hneď vie, ktoré kategórie študent
#    zvláda slabšie,
#  - stav si pamätá zoznam kategórií; keď sa taxonómia zmení, starý stav sa odloží
#    (.old) a politika sa znova zahreje z histórie (už v nových kategóriách),
#  - výsledok úlohy sa odovzdáva ako pozorovanie + odmena; neúspešná úloha
#    (5 nesprávnych pokusov) má pevne zápornú odmenu a stav sa nezlepší.
# ============================================================
import json
import os

from algorithms.pomdp import TutorAction, TutorObservation, TutorState
from algorithms.pomdp_selector import POMDPQuestionSelector

TASK_SESSION = "ulohy"
FAILED_TASK_REWARD = -10.0     # odmena POMDP za úlohu, ktorú študent nevyriešil


class POMDPTaskSelector(POMDPQuestionSelector):
    def __init__(self, student_id, categories, history=None):
        """
        history - [(kategória, výsledok 0-1)] doterajších výsledkov študenta
                  v časovom poradí (services/knowledge.pomdp_history);
                  použije sa len pri (znovu)vytvorení stavu.
        """
        self.rewards = {"count": 0, "total": 0.0, "last": None}
        self._stale_categories = False
        super().__init__(student_id, TASK_SESSION, categories, [])
        if not os.path.exists(self.model_path) or self._stale_categories:
            self._warm_start(history or [])
            self._save_state()

    # --- načítanie stavu: len ak bol uložený pre tie isté kategórie ---
    def _load_state(self):
        if os.path.exists(self.model_path):
            try:
                with open(self.model_path, "r") as f:
                    saved_categories = json.load(f).get("categories")
            except ValueError:
                saved_categories = None
            if saved_categories != list(self.categories):
                # iná taxonómia (alebo starý formát bez zoznamu kategórií): stav sa odloží
                # a POMDP sa znova zahreje z histórie študenta
                os.replace(self.model_path, self.model_path + ".old")
                self._stale_categories = True
                return
        super()._load_state()

    # --- stav v súbore navyše: kategórie a súhrn odmien ---
    def _restore_extra(self, saved):
        rewards = saved.get("rewards")
        if isinstance(rewards, dict):
            self.rewards.update(rewards)

    def _extra_state(self):
        return {"categories": list(self.categories), "rewards": self.rewards}

    # --- zahriatie politiky z histórie ---
    def _warm_start(self, history):
        """Výsledok 1 = správne, 0 = nesprávne, medzi = úloha vyriešená s nápovedami (HINT_CREDIT)."""
        policy = self.model.agent.policy_model
        reward_model = self.model.env.reward_model
        for category, result in history:
            if category in self.categories:
                weight = max(0.0, min(float(result), 1.0))
                policy.update_performance(category, weight >= 1.0, weight=weight)
                reward_model.update_performance(category, weight >= 1.0, weight=weight)

    # --- výber kategórie (akcia POMDP) ---
    def choose_category(self):
        """Kategória, z ktorej má byť ďalšia úloha (slabá kategória podľa politiky POMDP)."""
        self.last_action = self.model.agent.policy_model.sample(self.model.agent.belief)
        self._save_state()
        return self.last_action.category

    def likely_categories(self):
        """
        Kategórie od najpravdepodobnejšej ďalšej akcie POMDP pri súčasnom stave - bez zmeny stavu
        (odhad pre generovanie úloh na pozadí, services/task_prefetch.py). Politika vyberá
        zo slabých kategórií úmerne slabosti (najslabšia najčastejšie); bez slabých kategórií
        Thompson sampling (najčastejšie kategória s najvyšším odhadom).
        """
        policy = self.model.agent.policy_model
        weak = policy.identify_weak_categories()
        if weak:
            return sorted(weak, key=policy.get_category_strength)
        perf = policy.category_performance
        return sorted(self.categories, key=lambda c: -perf[c]["alpha"] / (perf[c]["alpha"] + perf[c]["beta"]))

    # --- výsledok úlohy -> POMDP ---
    def update_after_task(self, category, correct, failed=False, credit=1.0):
        """
        Odovzdá výsledok úlohy POMDP a vráti odmenu.
          správne         -> pozorovanie "správne", odmena podľa modelu (prechod stavov),
          failed (5 chýb) -> pozorovanie "nesprávne", pevne záporná odmena a stav sa
                             nezlepší (kategória sa tým označí ako slabšia).
          credit (0-1)    -> vyriešené s nápovedami (HINT_CREDIT v services/knowledge.py): výkon v kategórii
                             sa aktualizuje len čiastočne (alpha += credit, beta += 1 - credit),
                             kladná odmena sa zníži v rovnakom pomere; pri credit < 0,5 (3 nápovedy)
                             sa pozorovanie berie ako "nesprávne" a stav sa nezlepší.
        """
        action = TutorAction(category)
        credit = 1.0 if credit is None else max(0.0, min(float(credit), 1.0))
        if not failed and correct and credit < 1.0:
            state = self.model.env.state
            observed_correct = credit >= 0.5
            next_state = None if observed_correct else state
            _, reward = self.model.step_with_action(
                action, TutorObservation(observed_correct), next_state=next_state, weight=credit,
            )
            if reward > 0:
                reward = round(reward * credit, 4)
        elif failed:
            state = self.model.env.state
            next_state = state
            if state.category == category:
                next_state = TutorState(state.category, max(1, state.knowledge_level - 1))
            _, reward = self.model.step_with_action(
                action, TutorObservation(False), reward=FAILED_TASK_REWARD, next_state=next_state,
            )
        else:
            _, reward = self.model.step_with_action(action, TutorObservation(bool(correct)))

        self.rewards["count"] += 1
        self.rewards["total"] = round(self.rewards["total"] + float(reward), 4)
        self.rewards["last"] = float(reward)
        self.last_action = None
        self._save_state()
        return float(reward)
