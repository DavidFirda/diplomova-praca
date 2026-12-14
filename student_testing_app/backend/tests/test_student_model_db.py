"""Model študenta nad databázou (services/student_model.py) a odmena v task_flow.apply_pomdp.
SQLite v pamäti, bez runnera a bez jazykového modelu.

Spustenie (v priečinku backend/):  python -m pytest tests -q
"""
import json
import os
import sys
from datetime import datetime, timedelta, timezone

import pytest
from flask import Flask

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import models_ai, models_exercises, models_invites  # noqa: E402,F401  (tabuľky pre create_all)
from models import AnswerAttempt, Question, Student, StudentAnswer, db  # noqa: E402
from models_ulohy import TaskAssignment, TaskAttempt, TaskEvent  # noqa: E402
from services import knowledge, student_model, task_flow, task_log  # noqa: E402

T0 = datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc)


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(task_log, "LOG_DIR", str(tmp_path / "logs"))
    app = Flask(__name__)
    app.config.update(SQLALCHEMY_DATABASE_URI="sqlite://", SQLALCHEMY_TRACK_MODIFICATIONS=False)
    db.init_app(app)
    with app.app_context():
        db.create_all()
        yield app
        db.session.remove()


def _question(qid, category, subcategory, concepts):
    q = Question(id=qid, instruction=f"q{qid}", output="print(1)", category=category,
                 subcategory=subcategory, concepts="|".join(concepts), active=True)
    db.session.add(q)
    return q


def _seed():
    s = Student(id=1, name="A", surname="B", login="ab", email="ab@example.com", password_hash="x")
    db.session.add(s)
    _question(1, "General Concepts", "Variables", ["Variables"])
    _question(2, "Data Types", "Lists", ["Lists", "Variables", "For Loops"])
    _question(3, "Functions", "Function Definition", ["Function Definition", "Return Values"])
    _question(4, "Data Types", "Lists", ["Lists"])
    db.session.add_all([
        StudentAnswer(id=1, student_id=1, question_id=1, category="General Concepts", answer_code="",
                      is_correct=True, test_type="predtest", answered_at=T0),
        StudentAnswer(id=2, student_id=1, question_id=3, category="Functions", answer_code="",
                      is_correct=True, test_type="predtest", answered_at=T0 + timedelta(minutes=1)),
        # správne až po oprave -> slabší dôkaz (0,8)
        AnswerAttempt(student_id=1, test_type="predtest", test_session="", question_id=3, attempts=1),
    ])
    a = TaskAssignment(id=10, student_id=1, question_id=2, category="Data Types", status="solved",
                       attempts_used=2, wrong_attempts=1, hints_used=0, is_correct=True, solved_on_attempt=2,
                       assigned_at=T0 + timedelta(minutes=2), finished_at=T0 + timedelta(minutes=5))
    db.session.add(a)
    db.session.add_all([
        TaskAttempt(assignment_id=10, student_id=1, question_id=2, attempt_no=1, code="x", is_correct=False,
                    mistake_type="hranice_cyklu"),
        TaskAttempt(assignment_id=10, student_id=1, question_id=2, attempt_no=2, code="y", is_correct=True),
    ])
    db.session.commit()
    return a


def test_observations_use_attempts_retries_and_mistakes(app):
    _seed()
    obs = student_model.observations(1)
    assert [o.ref for o in obs] == [("answer", 1), ("answer", 2), ("task", 10)]
    assert obs[0].result == 1.0 and obs[1].result == 0.8              # oprava v predteste
    task = obs[2]
    assert task.kc == "Lists" and task.result == 0.8 and task.mistakes == ("hranice_cyklu",)
    assert set(task.concepts) == {"Lists", "Variables", "For Loops"}


def test_apply_pomdp_reward_equals_model_change(app):
    a = _seed()
    task_flow.apply_pomdp(a)
    assert a.pomdp_applied
    update = student_model.build(1).update_for(("task", 10))
    assert a.reward == round(update.reward, 2)
    event = TaskEvent.query.filter_by(event_type="pomdp_update").one()
    payload = json.loads(event.payload_json)
    assert payload["kc"] == "Lists" and payload["reward"] == a.reward
    roles = {c["kc"]: c["role"] for c in payload["concepts"]}
    assert roles == {"Lists": "main", "For Loops": "blame", "Variables": "secondary"}
    # snímka POMDP s poslednou odmenou
    snap = json.loads(open("data/pomdp/pomdp_1_ulohy.json", encoding="utf-8").read())
    assert snap["last_update"]["assignment_id"] == 10 and snap["version"] == 2
    # prepočet odmien nič nezmení (rovnaký model)
    assert student_model.recompute_rewards() == 0


def test_knowledge_report_shows_model(app):
    _seed()
    report = knowledge.knowledge_report(1, now=T0 + timedelta(hours=1))
    assert [p["reward"] for p in report["timeline"]][:2] == [None, None]
    last = report["timeline"][-1]
    assert last["reward"] is not None and last["concept_after"] > last["concept_before"]
    data_types = next(c for c in report["categories"] if c["category"] == "Data Types")
    lists = next(s for s in data_types["subcategories"] if s["subcategory"] == "Lists")
    assert lists["observed"] and lists["mastery"] == last["concept_after"]
    assert data_types["estimate"] == last["estimates"]["Data Types"]


def test_choose_restricts_to_available_and_profile(app):
    _seed()
    seen = {1, 2, 3}
    available = student_model.available_kcs(seen, can_generate=False)
    assert available == {"Lists"}                                      # len úloha 4 je nevidená
    selector, built = student_model.selector(1, available=available)
    assert selector.choose_category() == "Data Types" and selector.last_kc == "Lists"
    profile = student_model.task_profile(1, db.session.get(Question, 4), "sk")
    assert profile["concept"] == "Zoznamy (list)" and 0 < profile["concept_mastery_percent"] <= 100


# ------------------------------------------------------------
# Nové vrstvy: správanie, istota, dialóg, Neviem, evaluácia, parametre
# ------------------------------------------------------------
from models_ai import AssistantConversation, AssistantMessage  # noqa: E402
from services.task_log import log_event  # noqa: E402


def _seed_rich():
    a = _seed()
    t1 = TaskAttempt.query.filter_by(assignment_id=10, attempt_no=1).one()
    t2 = TaskAttempt.query.filter_by(assignment_id=10, attempt_no=2).one()
    t1.created_at, t1.self_confidence = T0 + timedelta(minutes=3), "sure"
    t2.created_at, t2.self_confidence = T0 + timedelta(minutes=4, seconds=30), "unsure"
    log_event(1, "agent_message", a, payload={"role": "student", "text": "prečo?", "intent": "chat"})
    log_event(1, "agent_message", a, payload={"role": "agent", "text": "Čo vypíše range(3)?",
                                              "intent": "chat", "pedagogical_action": "socratic_question"})
    for e in TaskEvent.query.filter_by(event_type="agent_message"):
        e.created_at = T0 + timedelta(minutes=3, seconds=30)
    conv = AssistantConversation(student_id=1, mode="task", context_key="task:10", assignment_id=10)
    db.session.add(conv)
    db.session.flush()
    db.session.add(AssistantMessage(conversation_id=conv.id, role="assistant", text="...", guard_hits=1))
    db.session.commit()
    return a


def test_observation_carries_behavior_confidence_and_dialog(app):
    _seed_rich()
    task = student_model.observations(1)[-1]
    assert task.behavior["first_submit_s"] == 60.0 and task.behavior["median_interval_s"] == 90.0
    assert task.confidence == (("sure", False), ("unsure", True))
    assert task.dialog["actions"] == ["socratic_question"] and task.dialog["engaged"] is True
    assert task.dialog["guard_hits"] == 1 and task.dialog["student_messages"] == 1
    assert task.first_correct is False


def test_pedagogy_reward_and_snapshot(app):
    a = _seed_rich()
    built = student_model.build(1, now=T0 + timedelta(hours=1))
    u = built.update_for(("task", 10))
    p = built.model.params
    assert abs(u.pedagogy_reward - (u.reward_main + p.engagement_bonus - p.hallucination_penalty)) < 1e-9
    snap = student_model.snapshot(1)
    assert snap["pedagogy"]["socratic_question"]["n"] == 1
    assert snap["metacognition"]["sure_wrong"] == 1 and snap["evaluation"]["n"] >= 1
    action = student_model.pedagogical_action(1, a, db.session.get(Question, 4))
    assert action["action"] in ("socratic_question", "hint", "explanation")


def test_give_up_closes_task_and_feeds_model(app):
    _seed()
    b = TaskAssignment(id=11, student_id=1, question_id=4, category="Data Types", status="open",
                       assigned_at=T0 + timedelta(minutes=10))
    db.session.add(b)
    db.session.commit()
    status, body = task_flow.give_up(1, 11, "sk")
    assert status == 200 and body["gave_up"] and body["solution_code"]
    b = db.session.get(TaskAssignment, 11)
    assert b.status == "failed" and b.gave_up and b.pomdp_applied and b.reward < 0
    u = student_model.build(1).update_for(("task", 11))
    assert u.evidence == 0.0 and "neviem" in u.obs.mistakes + ("neviem",)


def test_evaluate_and_fitted_params_file(app, tmp_path, monkeypatch):
    _seed()
    result = student_model.evaluate()
    assert result["students"] == 1 and result["all"]["n"] == 3
    fit = student_model.fit_params(min_obs=1000, log=lambda *_: None)
    assert fit["categories"] == {} and all(not r["fitted"] for r in fit["report"].values())
    path = tmp_path / "params.json"
    monkeypatch.setattr(student_model, "PARAMS_FILE", str(path))
    student_model.write_params({"students": 1, "report": {},
                                "categories": {"Data Types": {"guess": 0.25, "slip": 0.05,
                                                              "learn": 0.2, "p_init": 0.4}}})
    params = student_model.current_params()
    assert params.by_category["Data Types"]["guess"] == 0.25
    assert student_model.build(1).model.cp("Data Types", "p_init") == 0.4


def test_export_sequences_for_dkt(app):
    _seed()
    data = student_model.export_sequences()
    steps = data["students"][0]["steps"]
    assert len(steps) == 3 and {"kc", "y", "bkt", "source"} <= set(steps[0])
    assert "Lists" in data["concepts"]
