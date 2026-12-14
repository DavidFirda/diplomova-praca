# Generovanie úloh na pozadí (services/task_prefetch.py): čo beží, čo je mŕtve, odhad kategórie.
from datetime import datetime, timedelta, timezone

from algorithms.pomdp_task_selector import POMDPTaskSelector
from algorithms.student_model import Observation, replay
from services import task_prefetch
from services.task_flow import _age_ok
from taxonomy import CATEGORIES, TAXONOMY


def _ago(seconds):
    return (datetime.now(timezone.utc) - timedelta(seconds=seconds)).isoformat()


def test_job_active_needs_heartbeat():
    fresh = {"status": "running", "started_at": _ago(100), "heartbeat_at": _ago(5)}
    assert task_prefetch.job_active(fresh)
    dead = {"status": "running", "started_at": _ago(100), "heartbeat_at": _ago(task_prefetch.HEARTBEAT_TTL + 5)}
    assert not task_prefetch.job_active(dead)            # reštart backendu počas generovania
    queued = {"status": "queued", "started_at": _ago(2)}  # vlákno ešte nezapísalo tep
    assert task_prefetch.job_active(queued)
    assert not task_prefetch.job_active({"status": "done", "started_at": _ago(1), "heartbeat_at": _ago(1)})
    assert not task_prefetch.job_active(None)


def test_pending_deadline_and_wait_time():
    p = {"since": _ago(12), "deadline": _ago(-18)}
    assert not task_prefetch.pending_expired(p)
    assert 11 < task_prefetch.pending_seconds(p) < 14
    assert task_prefetch.pending_expired({"since": _ago(40), "deadline": _ago(10)})


def test_waiting_student_gets_only_newer_generation():
    pending = {"since": _ago(10)}
    assert _age_ok(pending, {"finished_at": _ago(2)})
    assert not _age_ok(pending, {"finished_at": _ago(60)})   # staršia úloha nie je to, na čo čaká


def test_likely_categories_follow_policy_without_changing_state(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    history = [("Lists", "Data Types", 0.0), ("Strings", "Data Types", 0.0), ("Variables", "General Concepts", 1.0),
               ("For Loops", "General Concepts", 1.0), ("Function Definition", "Functions", 1.0),
               ("Return Values", "Functions", 1.0), ("Class Definition", "Object-Oriented Programming", 1.0)]
    model, _ = replay(TAXONOMY, [Observation(kc, cat, e, "predtest", e >= 1) for kc, cat, e in history])
    sel = POMDPTaskSelector(999, CATEGORIES, model)
    order = sel.likely_categories()
    assert order[0] == "Data Types"                        # najslabšia kategória je najpravdepodobnejšia
    assert set(order) == set(CATEGORIES)
    assert not (tmp_path / "data").exists()                # odhad nemení stav (nič sa nezapísalo)
