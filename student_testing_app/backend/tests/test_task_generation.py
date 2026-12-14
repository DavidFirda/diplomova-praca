"""Testy výberu a generovania úloh - bez DB, bez modelu, bez sandboxu.

Spustenie (v priečinku backend/):  python -m pytest tests -q
"""
import csv
import json
import os
import random
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from algorithms.student_model import Observation, replay  # noqa: E402
from services import generated_store, mistakes, task_generator, task_selection  # noqa: E402
from taxonomy import TAXONOMY  # noqa: E402
from services.task_selection import Plan  # noqa: E402

SOLUTION = """def sum_to(n):
    total = 0
    for i in range(1, n + 1):
        total += i
    return total

n = 10
print(sum_to(n))"""


# ------------------------------------------------------------
# Typy chýb
# ------------------------------------------------------------
def test_static_syntax_mistakes():
    assert mistakes.classify_static(SOLUTION, SOLUTION.replace("def sum_to(n):", "def sum_to(n)")) == "chyba_dvojbodka"
    assert mistakes.classify_static(SOLUTION, SOLUTION.replace("return total", "retrn total")) == "ina_syntakticka"


def test_static_logic_mistakes():
    assert mistakes.classify_static(SOLUTION, SOLUTION.replace("range(1, n + 1)", "range(1, n)")) == "hranice_cyklu"
    assert mistakes.classify_static(SOLUTION, SOLUTION.replace("total += i", "total = i")) == "akumulator"
    assert mistakes.classify_static(SOLUTION, SOLUTION.replace("print(sum_to(n))", "print(sum_too(n))")) == "preklep_v_nazve"


def test_run_result_from_runner_traceback():
    tb = ('Traceback (most recent call last):\n  File "<bunka>", line 1\n    def f(x)\n            ^\n'
          "SyntaxError: expected ':'\n")
    run = mistakes.run_result("", tb)
    assert run["ok"] is False and run["typ_chyby"] == "SyntaxError" and "expected ':'" in run["chyba"]
    assert mistakes.run_result("55", None) == {"spustene": True, "ok": True, "stdout": "55", "chyba": "", "typ_chyby": ""}


def test_classify_student_attempt_with_run():
    wrong = SOLUTION.replace("range(1, n + 1)", "range(n)")
    kind = mistakes.classify(SOLUTION, wrong, mistakes.run_result("55", None), mistakes.run_result("45", None))
    assert kind == "hranice_cyklu"


# ------------------------------------------------------------
# Podkategória: ťah POMDP nad modelom študenta (Thompsonovo vzorkovanie očakávanej odmeny)
# ------------------------------------------------------------
def test_subcategory_prefers_weak_and_untested():
    obs = [Observation("Variables", "General Concepts", 1.0, "task", True) for _ in range(6)]
    obs += [Observation("Branching", "General Concepts", 0.0, "task", False),
            Observation("Branching", "General Concepts", 1.0, "task", True),
            Observation("Branching", "General Concepts", 0.0, "task", False)]
    model, _ = replay(TAXONOMY, obs)
    rng = random.Random(7)
    subs = ["Variables", "Branching", "For Loops"]
    wins = {k: 0 for k in subs}
    for _ in range(2000):
        sub, _ = task_selection.choose_subcategory(1, "General Concepts", subs, rng, model=model)
        wins[sub] += 1
    assert wins["Branching"] > wins["Variables"]          # slabá vyhráva nad zvládnutou
    assert wins["For Loops"] > wins["Variables"]          # neskúšaná sa tiež dostane na rad
    assert wins["Variables"] < 100


def test_subcategory_uses_draws_of_the_pomdp_move():
    model, _ = replay(TAXONOMY, [])
    draws = {"Variables": 1.0, "Branching": 9.0, "For Loops": 3.0, "While Loops": 2.0}
    sub, used = task_selection.choose_subcategory(1, "General Concepts", ["Variables", "For Loops"],
                                                  model=model, draws=draws)
    assert sub == "For Loops" and set(used) == {"Variables", "For Loops"}   # Branching nemá úlohy


# ------------------------------------------------------------
# Generovanie: prompt a spracovanie odpovede modelu
# ------------------------------------------------------------
class _Q:
    def __init__(self, **kw):
        self.__dict__.update(kw)


def test_prompt_contains_subcategory_profile_and_seen(monkeypatch):
    monkeypatch.setattr(task_generator, "expected_output", lambda qid, code: ("55", None))
    example = _Q(id=1, instruction="Create a function ...", instruction_sk="Vytvorte funkciu ...", input_data="n = 10",
                 output=SOLUTION, incorrect_output=SOLUTION.replace(":", "", 1), concepts="Variables|For Loops")
    plan = Plan(category="General Concepts", subcategory="For Loops", mistake="hranice_cyklu", mistake_examples=[
        {"instruction": "Sum numbers", "code": SOLUTION.replace("n + 1", "n"), "output": "45", "error": None,
         "question_id": 1, "solution": SOLUTION}])
    msgs = task_generator.build_messages(plan, [example], ["Print numbers from 1 to n."])
    system, user = msgs[0]["content"], msgs[1]["content"]
    assert "personalised" in system
    assert "Subcategory (the main concept to practise): For Loops" in user
    assert "wrong output '45', expected '55'" in user
    assert "Diagnosed mistake: wrong loop bounds" in user
    assert "Print numbers from 1 to n." in user


def test_parse_strips_fences_and_unknown_concepts():
    raw = json.dumps({"Instruction": "Write a program.", "Instruction_SK": "Napíšte program.", "Input": "",
                      "Output": "```python\nprint(1)\n```", "IncorrectOutput": "print(2)",
                      "Concepts": ["Variables", "Nonsense"], "Focus": "x", "Mistake": "y"})
    task = task_generator._parse(raw)
    assert task["Output"] == "print(1)"
    assert task["Concepts"] == ["Variables"]


def test_schema_allows_only_taxonomy_concepts():
    enum = task_generator.SCHEMA["properties"]["Concepts"]["items"]["enum"]
    assert "Recursion" in enum and "Lists" in enum and "Sorting" not in enum


# ------------------------------------------------------------
# CSV kópia v tvare final_dataset.csv
# ------------------------------------------------------------
def test_generated_csv_has_dataset_format(tmp_path, monkeypatch):
    path = tmp_path / "gen" / "generated_tasks.csv"
    monkeypatch.setenv("GENERATED_TASKS_CSV", str(path))
    q = _Q(id=900001, instruction="Write a program.", input_data="n = 3", output="n = 3\r\nprint(n)",
           category="General Concepts", subcategory="Variables", incorrect_output="n = 3\nprint(m)",
           instruction_sk="Napíšte program.", concepts="Variables")
    generated_store.append(q)
    generated_store.append(_Q(**{**q.__dict__, "id": 900002}))
    with open(path, encoding="utf-8", newline="") as f:
        rows = list(csv.reader(f))
    assert rows[0] == generated_store.COLUMNS
    assert len(rows) == 3 and rows[1][0] == "900001" and rows[1][3] == "n = 3\nprint(n)"
    assert [r["ID"] for r in generated_store.read_rows()] == ["900001", "900002"]
