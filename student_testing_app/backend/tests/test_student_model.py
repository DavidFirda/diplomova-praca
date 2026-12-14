"""Model študenta (algorithms/student_model.py) a POMDP nad ním - bez DB.

Spustenie (v priečinku backend/):  python -m pytest tests -q
"""
import json
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from algorithms.pomdp_task_selector import POMDPTaskSelector  # noqa: E402
from algorithms.student_model import (  # noqa: E402
    DEFAULT_PARAMS, Observation, StudentModel, answer_evidence, replay, task_evidence,
)
from taxonomy import CATEGORIES, TAXONOMY  # noqa: E402

GC, DT, FN, OOP = CATEGORIES


def task(kc, cat, solved=True, attempt=1, hints=0, concepts=(), mistakes=(), flagged=False, ref=None):
    return Observation(kc, cat, task_evidence(solved, attempt, hints), "task", solved,
                       concepts, mistakes, flagged, ref)


def answer(kc, cat, correct=True, retries=0):
    return Observation(kc, cat, answer_evidence(correct, retries), "predtest", correct)


# ------------------------------------------------------------
# Sila dôkazu
# ------------------------------------------------------------
def test_evidence_combines_attempts_and_hints():
    assert task_evidence(True, 1, 0) == 1.0
    assert task_evidence(True, 2, 0) == 0.8
    assert task_evidence(True, 3, 1) == round(0.65 * 0.75, 4)
    assert task_evidence(False, 5, 3) == 0.0
    assert answer_evidence(True, 0) == 1.0 and answer_evidence(True, 1) == 0.8 and answer_evidence(False) == 0.0


# ------------------------------------------------------------
# Aktualizácia a odmena
# ------------------------------------------------------------
def test_correct_raises_wrong_lowers_and_half_evidence_is_neutral():
    m = StudentModel(TAXONOMY)
    up = m.observe(answer("Variables", GC, True))
    down = m.observe(answer("Function Definition", FN, False))
    assert up.kcs[0].after > DEFAULT_PARAMS.p_init > down.kcs[0].after
    neutral = m.observe(Observation("Lists", DT, 0.5, "task", True))
    assert abs(neutral.reward_diagnosis) < 1e-9                  # e = 0,5 nič nehovorí o znalosti
    assert neutral.reward_learning > 0                           # ale študent sa učil


def test_reward_is_change_of_the_model_and_sums_up():
    m = StudentModel(TAXONOMY)
    before = {k: m.mastery(k) for k in ("Lists", "Variables", "For Loops")}
    u = m.observe(task("Lists", DT, concepts=("Lists", "Variables", "For Loops")))
    assert abs(u.reward - 100 * sum(x.after - x.before for x in u.kcs)) < 1e-9
    assert abs(u.reward_main - u.reward_diagnosis - u.reward_learning) < 1e-9
    assert {x.kc for x in u.kcs} == set(before)                 # hlavný + 2 vedľajšie koncepty
    # súčet odmien hlavného konceptu = celkový nárast jeho odhadu
    m2 = StudentModel(TAXONOMY)
    start = m2.mastery("Strings")
    total = sum(m2.observe(task("Strings", DT, solved=s)).reward for s in (False, True, True, False, True))
    assert abs(total - 100 * (m2.mastery("Strings") - start)) < 1e-9


def test_expected_reward_is_expected_learning():
    """E[R] = očakávané učenie: diagnostická časť má nulovú strednú hodnotu (simulácia podľa modelu)."""
    rng = random.Random(3)
    m = StudentModel(TAXONOMY)
    m.observe(answer("Variables", GC, True))
    p = m.params
    b = m.mastery("Branching")
    expected = m.expected_gain("Branching")
    total, n = 0.0, 20000
    for _ in range(n):
        knows = rng.random() < b
        solved = rng.random() < ((1 - p.slip) if knows else p.guess)
        trial = StudentModel(TAXONOMY)
        trial.observe(answer("Variables", GC, True))
        total += trial.observe(task("Branching", GC, solved=solved)).reward
    assert abs(total / n - expected) < 0.4


def test_mistake_blames_the_concept_it_points_to():
    m = StudentModel(TAXONOMY)
    u = m.observe(task("Lists", DT, solved=False, concepts=("Lists", "For Loops", "Variables"),
                       mistakes=("hranice_cyklu",)))
    roles = {x.kc: x.role for x in u.kcs}
    assert roles == {"Lists": "main", "For Loops": "blame"}       # Variables: neúspech, žiadna chyba naň
    assert m.mastery("For Loops") < DEFAULT_PARAMS.p_init
    assert m.active_mistakes() == ["hranice_cyklu"]


def test_flagged_solution_is_weaker_evidence():
    a, b = StudentModel(TAXONOMY), StudentModel(TAXONOMY)
    a.observe(task("Lists", DT))
    b.observe(task("Lists", DT, flagged=True))
    assert a.mastery("Lists") > b.mastery("Lists") > DEFAULT_PARAMS.p_init


def test_untested_concept_borrows_from_its_category():
    m = StudentModel(TAXONOMY)
    m.observe(answer("Lists", DT, True))
    m.observe(answer("Strings", DT, True))
    assert m.prior("Tuples") > DEFAULT_PARAMS.p_init
    assert m.prior("Recursion") == DEFAULT_PARAMS.p_init         # o Funkciách nevieme nič


def test_prerequisites_slow_down_learning():
    weak, strong = StudentModel(TAXONOMY), StudentModel(TAXONOMY)
    for kc in ("Function Definition", "Return Values"):
        strong.observe(answer(kc, FN, True))
        weak.observe(answer(kc, FN, False))
    assert strong.learn_rate(OOP) > weak.learn_rate(OOP)
    assert weak.learn_rate(GC) == DEFAULT_PARAMS.learn            # bez prerekvizít


# ------------------------------------------------------------
# Stagnácia: odmena sa vracia do modelu
# ------------------------------------------------------------
def test_stagnation_after_tasks_without_improvement_and_recovery():
    m = StudentModel(TAXONOMY)
    m.observe(answer("Recursion", FN, False))
    for _ in range(DEFAULT_PARAMS.stagnation_window):
        u = m.observe(task("Recursion", FN, solved=False))
    assert u.stagnation and m.stagnating("Recursion")
    assert m.selection_value("Recursion") < m.selection_value("Generators")
    u = m.observe(task("Recursion", FN, solved=True))                 # zlepšenie stagnáciu ruší
    assert u.reward_main > DEFAULT_PARAMS.stagnation_epsilon and not m.stagnating("Recursion")


def test_stagnation_expires_after_other_tasks():
    m = StudentModel(TAXONOMY)
    for _ in range(3):
        m.observe(task("Recursion", FN, solved=False))
    assert m.stagnating("Recursion")
    for _ in range(DEFAULT_PARAMS.stagnation_cooldown):
        m.observe(task("Variables", GC))
    assert not m.stagnating("Recursion")


# ------------------------------------------------------------
# POMDP: výber akcie
# ------------------------------------------------------------
def _beginner():
    obs = [answer(k, c, ok) for k, c, ok in (
        ("Variables", GC, True), ("For Loops", GC, False), ("Branching", GC, False),
        ("Lists", DT, False), ("Function Definition", FN, False), ("Class Definition", OOP, False))]
    return replay(TAXONOMY, obs)[0]


def test_beginner_starts_with_basics_not_oop():
    rng = random.Random(1)
    model = _beginner()
    wins = {c: 0 for c in CATEGORIES}
    for _ in range(2000):
        wins[model.choose(rng=rng)[0]] += 1
    assert wins[GC] > wins[OOP]                                   # OOP čaká na prerekvizity
    assert max(wins, key=wins.get) == GC


def test_selector_draws_pick_subcategory_from_same_move(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    model = _beginner()
    sel = POMDPTaskSelector(7, CATEGORIES, model, rng=random.Random(2))
    category = sel.choose_category()
    sub, draws = model.choose_kc(category, [k for k, c in model.category_of.items() if c == category],
                                 sel.last_draws)
    assert sub == sel.last_kc and model.category_of[sub] == category
    snap = json.loads((tmp_path / "data" / "pomdp" / "pomdp_7_ulohy.json").read_text())
    assert snap["version"] == 2 and snap["last_action"]["category"] == category


def test_likely_categories_do_not_change_state(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    model = _beginner()
    sel = POMDPTaskSelector(9, CATEGORIES, model)
    order = sel.likely_categories()
    assert set(order) == set(CATEGORIES) and order[0] == GC
    assert not (tmp_path / "data").exists()                       # nič sa nezapísalo


def test_available_restricts_choice(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    sel = POMDPTaskSelector(3, CATEGORIES, _beginner(), available={"Class Definition"}, rng=random.Random(5))
    assert sel.choose_category() == OOP and sel.last_kc == "Class Definition"


def test_old_snapshot_is_moved_aside(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    path = tmp_path / "data" / "pomdp" / "pomdp_4_ulohy.json"
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps({"policy": {}, "state": {"category": "Syntax", "level": 1}}))
    POMDPTaskSelector(4, CATEGORIES, _beginner()).choose_category()
    assert (path.parent / "pomdp_4_ulohy.json.old").exists()
    assert json.loads(path.read_text())["version"] == 2


# ------------------------------------------------------------
# Rozšírenia: predikcia, obťažnosť, zabúdanie, parametre po kategóriách
# ------------------------------------------------------------
from datetime import datetime, timedelta  # noqa: E402

from algorithms.student_model import (  # noqa: E402
    Params, behavior_features, item_difficulty,
)

T0 = datetime(2026, 12, 1, 10, 0)


def test_prediction_is_equation_2_2_and_difficulty_moves_it():
    m = StudentModel(TAXONOMY)
    b = m.mastery("Lists")
    p = DEFAULT_PARAMS
    assert abs(m.predicted_success("Lists") - (b * (1 - p.slip) + (1 - b) * p.guess)) < 1e-12
    assert m.predicted_success("Lists", difficulty=1.0) < m.predicted_success("Lists") < m.predicted_success("Lists", -1.0)
    easy, hard = StudentModel(TAXONOMY), StudentModel(TAXONOMY)
    u_easy = easy.observe(Observation("Lists", DT, 1.0, "task", True, difficulty=-1.0))
    u_hard = hard.observe(Observation("Lists", DT, 1.0, "task", True, difficulty=1.0))
    assert u_hard.reward_main > u_easy.reward_main          # úspech na ťažkej úlohe je silnejší dôkaz
    assert u_easy.predicted > u_hard.predicted


def test_item_difficulty_from_other_students():
    assert item_difficulty(0, 0) == 0.0                      # bez dát = priemerná
    assert item_difficulty(1, 10) > 0 > item_difficulty(10, 10)


def test_forgetting_between_sessions_and_review():
    m = StudentModel(TAXONOMY)
    for i in range(3):
        m.observe(Observation("Lists", DT, 1.0, "task", True, at=T0 + timedelta(minutes=i)))
    high = m.mastery("Lists")
    assert high >= DEFAULT_PARAMS.mastered_threshold and not m.needs_review("Lists")
    m.advance(T0 + timedelta(days=60))
    l0 = DEFAULT_PARAMS.p_init
    assert abs((m.mastery("Lists") - l0) - (high - l0) / 2) < 1e-3     # polčas 60 dní
    assert m.needs_review("Lists")
    # odmena ďalšej úlohy sa počíta až od odhadu po zabudnutí
    u = m.observe(Observation("Lists", DT, 1.0, "task", True, at=T0 + timedelta(days=60)))
    assert u.kcs[0].forgotten == 0 and abs(u.kcs[0].before - (l0 + (high - l0) / 2)) < 1e-3


def test_forgetting_reported_on_the_task_after_a_gap():
    m = StudentModel(TAXONOMY)
    m.observe(Observation("Lists", DT, 1.0, "task", True, at=T0))
    u = m.observe(Observation("Lists", DT, 1.0, "task", True, at=T0 + timedelta(days=30)))
    assert u.kcs[0].forgotten > 0


def test_parameters_per_category():
    params = Params(by_category={DT: {"guess": 0.3, "learn": 0.3}})
    m = StudentModel(TAXONOMY, params)
    assert m.cp(DT, "guess") == 0.3 and m.cp(GC, "guess") == DEFAULT_PARAMS.guess
    assert m.learn_rate(DT) > StudentModel(TAXONOMY).learn_rate(DT)


# ------------------------------------------------------------
# Správanie, metakognícia, Neviem
# ------------------------------------------------------------
def test_behavior_detects_rapid_guessing_and_hint_burst():
    attempts = [(T0 + timedelta(seconds=40), False, "print(1)"),
                (T0 + timedelta(seconds=45), False, "print(1) "),
                (T0 + timedelta(seconds=50), False, "print(1)  "),
                (T0 + timedelta(seconds=200), True, "for i in range(3):\n    print(i)")]
    b = behavior_features(T0, attempts, hint_times=[T0 + timedelta(seconds=60), T0 + timedelta(seconds=70)])
    assert b["first_submit_s"] == 40 and b["rapid_wrong"] == 2 and b["hint_burst"] and b["gaming"]
    calm = behavior_features(T0, attempts[-1:])
    assert not calm["gaming"] and calm["first_submit_s"] == 200


def test_gaming_and_unsure_success_are_weaker_evidence():
    normal, gaming, unsure = (StudentModel(TAXONOMY) for _ in range(3))
    normal.observe(Observation("Lists", DT, 1.0, "task", True))
    gaming.observe(Observation("Lists", DT, 1.0, "task", True, behavior={"gaming": True}))
    unsure.observe(Observation("Lists", DT, 1.0, "task", True, confidence=(("unsure", True),)))
    assert normal.mastery("Lists") > unsure.mastery("Lists") > DEFAULT_PARAMS.p_init
    assert normal.mastery("Lists") > gaming.mastery("Lists") > DEFAULT_PARAMS.p_init


def test_overconfident_error_strengthens_misconception_and_calibration():
    m = StudentModel(TAXONOMY)
    m.observe(Observation("Lists", DT, 0.0, "task", False, mistakes=("index",), confidence=(("sure", False),)))
    m.observe(Observation("Lists", DT, 1.0, "task", True, confidence=(("sure", True),)))
    m.observe(Observation("Lists", DT, 0.0, "task", False, confidence=(("unsure", False),)))
    cal = m.calibration()
    assert cal["sure_wrong"] == 1 and cal["sure_correct"] == 1 and cal["unsure_wrong"] == 1
    assert cal["calibration"] == round(2 / 3, 3)
    assert m.mistakes["index"] > DEFAULT_PARAMS.mistake_decay ** 2 * 1.0   # 1,5 · 0,8² > 0,64


def test_give_up_is_failure_with_neviem_mistake():
    m = StudentModel(TAXONOMY)
    u = m.observe(Observation("Lists", DT, 1.0, "task", True, gave_up=True))
    assert u.evidence == 0.0 and u.reward_main < 0
    assert "neviem" in m.mistakes


# ------------------------------------------------------------
# Afekt a jeho vplyv na výber
# ------------------------------------------------------------
def test_frustration_after_failures_prefers_achievable_tasks():
    m = StudentModel(TAXONOMY)
    m.observe(answer("Variables", GC, True))
    for i in range(2):
        m.observe(Observation("Recursion", FN, 0.0, "task", False, at=T0 + timedelta(minutes=5 * i)))
    assert m.affect()[0] == "frustration"
    assert m.target_success() > DEFAULT_PARAMS.target_success
    calm = StudentModel(TAXONOMY)
    calm.observe(answer("Variables", GC, True))
    # pri frustrácii stúpne hodnota konceptu s vyššou P(úspech) oproti ťažšiemu
    ratio = lambda model: model.selection_value("Variables") / model.selection_value("Generators")  # noqa: E731
    assert ratio(m) > ratio(calm)
    m.advance(T0 + timedelta(hours=3))                       # nové sedenie
    assert m.affect()[0] == "ok"


def test_boredom_after_easy_tasks():
    m = StudentModel(TAXONOMY)
    for i in range(6):
        m.observe(Observation("Variables", GC, 1.0, "task", True, first_correct=True, at=T0 + timedelta(minutes=i)))
    assert m.affect()[0] == "boredom" and m.target_success() < DEFAULT_PARAMS.target_success


def test_choose_difficulty_targets_predicted_success():
    m = StudentModel(TAXONOMY)
    order = m.choose_difficulty("Lists", [(1, -2.0), (2, 0.0), (3, 2.0)])
    target = m.target_success()
    assert [abs(p - target) for _, p in order] == sorted(abs(p - target) for _, p in order)


# ------------------------------------------------------------
# Dialóg a pedagogická akcia
# ------------------------------------------------------------
def test_pedagogical_action_follows_belief():
    weak = StudentModel(TAXONOMY)
    weak.observe(answer("Lists", DT, False))
    assert weak.pedagogical_action("Lists")[0] == "explanation"
    strong = StudentModel(TAXONOMY)
    for _ in range(2):
        strong.observe(Observation("Lists", DT, 1.0, "task", True))
    assert strong.pedagogical_action("Lists")[0] == "socratic_question"


def test_pedagogy_reward_combines_learning_engagement_and_hallucinations():
    m = StudentModel(TAXONOMY)
    u = m.observe(Observation("Lists", DT, 0.8, "task", True,
                              dialog={"actions": ["hint"], "engaged": True, "guard_hits": 1}))
    p = DEFAULT_PARAMS
    assert abs(u.pedagogy_reward - (u.reward_main + p.engagement_bonus - p.hallucination_penalty)) < 1e-9
    assert m.pedagogy["hint"][0] == 1
    # naučená hodnota akcie sa premietne do skóre
    before = m.pedagogical_action("Lists")[1]["hint"]
    m.observe(Observation("Lists", DT, 1.0, "task", True, dialog={"actions": ["hint"], "engaged": True}))
    assert m.pedagogical_action("Lists")[1]["hint"] != before


def test_snapshot_has_all_layers():
    m = StudentModel(TAXONOMY)
    m.observe(Observation("Lists", DT, 1.0, "task", True))
    snap = m.snapshot()
    for key in ("concepts", "mistakes", "behavior", "affect", "metacognition", "dialog", "pedagogy", "rewards"):
        assert key in snap
    assert snap["concepts"]["Lists"]["sources"] == {"task": 1.0}
