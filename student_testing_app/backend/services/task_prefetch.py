# ============================================================
# AdaptPy - generovanie úloh NA POZADÍ (kým študent rieši aktuálnu úlohu).
#
# Ďalšia úloha závisí od výsledku aktuálnej (POMDP, úspešnosť v podkategórii, typ chyby),
# takže počas riešenia sa dá len odhadnúť. Na pozadí sa preto úloha nepridelí, iba sa vopred
# vygeneruje do banky pre najpravdepodobnejšiu ďalšiu potrebu študenta
# (questions.generated_for = študent -> "pripravená úloha"):
#
#   počas       pri pridelení úlohy a po nesprávnom pokuse (nový typ chyby): odhad - úloha sa
#   riešenia    pripraví do najpravdepodobnejšej slabej kategórie POMDP (bez zmeny jeho stavu),
#               ktorá ešte nemá pripravenú úlohu ani vhodnú úlohu v banke; podkategória a typ
#               chyby ako pri výbere (task_selection.plan). Najviac MAX_READY pripravených úloh.
#   po skončení POMDP už pozná výsledok -> ďalšia úloha sa ROZHODNE hneď (task_flow.decide_next:
#   úlohy      ťah POMDP, podkategória, typ chyby; ten istý výber ako po kliknutí, len skôr).
#               Ak pre ňu nie je úloha v banke ani pripravená, vygeneruje sa presne táto.
#   generuje    task_generator.generate vo vlákne mimo požiadavky (po commite); pre študenta
#               najviac 1 generovanie (nová informácia počas neho -> po ňom sa odhad zopakuje),
#               spolu najviac AI_TASKGEN_PREFETCH_PARALLEL a AI asistent má prednosť
#
# Výber ďalšej úlohy (task_flow.start_task) potom ide: rozhodnutá úloha z banky -> pripravená
# úloha študenta -> čakanie na bežiace generovanie (max WAIT_S; nie počas prvých WARMUP_TASKS
# úloh) -> záloha z DB. Študent počas čakania vidí len "generujem ďalšiu úlohu" (frontend sa
# pýta znova každé POLL_S s - žiadna dlhá HTTP požiadavka).
#
# Stav je v app_settings (zdieľaný gunicorn workermi, prežije reštart):
#   taskgen_job_<id>      posledné generovanie študenta na pozadí (JSON)
#   taskgen_next_<id>     rozhodnutie o ďalšej úlohe po skončení predošlej
#   taskgen_pending_<id>  študent čaká na úlohu (kategória, odkedy, dokedy)
#
# Nastavenia (.env):
#   AI_TASKGEN_PREFETCH=true|false     generovanie na pozadí (false = úloha sa generuje, až keď
#                                      treba, a študent čaká - pôvodné správanie)
#   AI_TASKGEN_PREFETCH_PARALLEL=1     koľko generovaní na pozadí naraz (pre všetkých študentov)
#   AI_TASKGEN_WARMUP=5                prvých N úloh študenta len z DB (bez čakania na model)
#   AI_TASKGEN_WAIT=30                 najdlhšie čakanie študenta na bežiace generovanie (s)
# ============================================================
import json
import logging
import os
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone

from flask import current_app
from sqlalchemy import event
from sqlalchemy.exc import IntegrityError

from models import db, AppSetting, Question
from models_ai import AssistantMessage
from models_ulohy import TaskAssignment
from services import student_model, task_generator, task_selection
from services.task_log import log_event
from taxonomy import CATEGORIES

log = logging.getLogger(__name__)


def _int_env(name, default):
    try:
        return int(os.getenv(name, str(default)))
    except ValueError:
        return default


WARMUP_TASKS = _int_env("AI_TASKGEN_WARMUP", 5)
WAIT_S = _int_env("AI_TASKGEN_WAIT", 30)
PARALLEL = max(1, _int_env("AI_TASKGEN_PREFETCH_PARALLEL", 1))
MAX_READY = 3            # najviac N pripravených (ešte nepoužitých) úloh pre jedného študenta
LANE_WAIT_S = 600        # ako dlho generovanie čaká, kým dobehnú generovania iných študentov
QUIET_S = 20             # správa študenta asistentovi pred < N s = asistent práve odpovedá
QUIET_MAX_WAIT_S = 90    # dlhšie generovanie na asistenta nečaká
POLL_S = 2               # frontend sa počas čakania pýta znova po N s
HEARTBEAT_S = 15         # bežiace generovanie každých N s zapíše, že žije
HEARTBEAT_TTL = 60       # bez tepu dlhšie = mŕtve (reštart backendu počas generovania)
ACTIVE = ("queued", "running")
LANE_KEY = "taskgen_lane"


def enabled():
    return os.getenv("AI_TASKGEN_PREFETCH", "true").strip().lower() not in ("0", "false", "no", "off") \
        and task_generator.enabled()


def _gen_timeout():
    return task_generator._timeout()


def _job_ttl():
    """Najdlhší možný beh jedného generovania (čakanie na miesto, na asistenta a samotné generovanie)."""
    return LANE_WAIT_S + QUIET_MAX_WAIT_S + _gen_timeout() + 60


def _now():
    return datetime.now(timezone.utc)


def _iso(dt=None):
    return (dt or _now()).isoformat()


def _age(iso):
    try:
        return (_now() - datetime.fromisoformat(iso)).total_seconds()
    except (TypeError, ValueError):
        return float("inf")


# ------------------------------------------------------------
# Stav v app_settings
# ------------------------------------------------------------
def _key(kind, student_id):
    return f"taskgen_{kind}_{int(student_id)}"


def _read(kind, student_id, lock=False):
    q = AppSetting.query.filter_by(key=_key(kind, student_id))
    if lock:
        q = q.with_for_update()
    row = q.first()
    if row is None or not row.value:
        return row, None
    try:
        return row, json.loads(row.value)
    except ValueError:
        return row, None


def _write(kind, student_id, data, row=None):
    value = "" if data is None else json.dumps(data, ensure_ascii=False, default=str)
    if row is None:
        row = db.session.get(AppSetting, _key(kind, student_id))
    if row is None:
        db.session.add(AppSetting(key=_key(kind, student_id), value=value))
    else:
        row.value = value


def get_job(student_id):
    return _read("job", student_id)[1]


def job_active(job):
    """Generovanie beží: stav queued/running a vlákno sa nedávno ozvalo (tep), najviac _job_ttl."""
    return bool(job) and job.get("status") in ACTIVE and _age(job.get("started_at")) < _job_ttl() \
        and _age(job.get("heartbeat_at") or job.get("started_at")) < HEARTBEAT_TTL


def get_pending(student_id):
    return _read("pending", student_id)[1]


def set_pending(student_id, category, reason, wait_s):
    now = _now()
    _write("pending", student_id, {"category": category, "reason": reason, "since": _iso(now),
                                   "deadline": _iso(now + timedelta(seconds=wait_s))})


def clear_pending(student_id):
    row = db.session.get(AppSetting, _key("pending", student_id))
    if row is not None and row.value:
        row.value = ""


def pending_expired(pending):
    return _age(pending.get("deadline")) > 0


def pending_seconds(pending):
    return max(0.0, _age(pending.get("since")))


def get_decision(student_id):
    return _read("next", student_id)[1]


def set_decision(student_id, data):
    _write("next", student_id, {**data, "decided_at": _iso()})


def clear_decision(student_id):
    row = db.session.get(AppSetting, _key("next", student_id))
    if row is not None and row.value:
        row.value = ""


# ------------------------------------------------------------
# Pripravené úlohy (vygenerované pre študenta, ešte ich nedostal)
# ------------------------------------------------------------
def _ready_query(student_id, seen):
    q = Question.query.filter(Question.generated_for == int(student_id), Question.source == "generated",
                              Question.active.is_(True))
    if seen:
        q = q.filter(~Question.id.in_(seen))
    return q


def ready_questions(student_id, seen=None):
    if seen is None:
        seen = task_selection.seen_question_ids(student_id)
    return _ready_query(student_id, seen).order_by(Question.id).all()


def ready_question(student_id, category, seen, subcategory=None):
    """Najstaršia pripravená úloha v kategórii (prednostne v podkategórii)."""
    rows = _ready_query(student_id, seen).filter(Question.category == category).order_by(Question.id).all()
    same = [q for q in rows if q.subcategory == subcategory]
    return (same or rows or [None])[0]


def in_warmup(student_id):
    """Prvých WARMUP_TASKS úloh študenta je len z DB (profil chýb sa ešte len skladá)."""
    done = TaskAssignment.query.filter(TaskAssignment.student_id == student_id,
                                       TaskAssignment.status != "void").count()
    return done < WARMUP_TASKS


def warmup_left(student_id):
    done = TaskAssignment.query.filter(TaskAssignment.student_id == student_id,
                                       TaskAssignment.status != "void").count()
    return max(0, WARMUP_TASKS - done)


# ------------------------------------------------------------
# Naplánovanie generovania (volá sa v požiadavke, vlákno sa spustí až po commite)
# ------------------------------------------------------------
def request(student_id, trigger, plan=None, force=False):
    """
    Naplánuje generovanie na pozadí. plan=None -> vlákno samo odhadne ďalšiu potrebu študenta,
    plan -> vygeneruje úlohu presne pre tento plán (kategória, podkategória). Ak študentovi
    generovanie už beží, len si poznačí, že po ňom treba odhad zopakovať (nová informácia).
    Vráti nový job alebo None.
    """
    if not (enabled() or (plan is not None and task_generator.enabled())):
        return None
    row, job = _read("job", student_id, lock=True)
    if job_active(job):
        if plan is None and not job.get("again"):
            job["again"] = trigger
            _write("job", student_id, job, row)
        return None
    job = {"id": uuid.uuid4().hex[:12], "status": "queued", "trigger": trigger, "started_at": _iso(),
           "category": None, "subcategory": None, "mistake": None, "planned": plan is not None}
    if plan is not None:
        job.update(category=plan.category, subcategory=plan.subcategory, mistake=plan.mistake, forced=bool(force))
    _write("job", student_id, job, row)
    db.session.info.setdefault("taskgen_start", []).append(
        (current_app._get_current_object(), int(student_id), job["id"]))
    return job


@event.listens_for(db.session, "after_commit")
def _after_commit(session):
    for app, student_id, job_id in session.info.pop("taskgen_start", None) or ():
        threading.Thread(target=run_job, args=(app, student_id, job_id), daemon=True,
                         name=f"taskgen-{student_id}").start()


@event.listens_for(db.session, "after_rollback")
def _after_rollback(session):
    session.info.pop("taskgen_start", None)    # job sa nezapísal -> nespúšťa sa


# ------------------------------------------------------------
# Vlákno generovania
# ------------------------------------------------------------
def _heartbeat(app, student_id, stop):
    """Kým vlákno generovania žije, každých HEARTBEAT_S s zapíše tep do jobu študenta."""
    with app.app_context():
        try:
            while not stop.wait(HEARTBEAT_S):
                row, job = _read("job", student_id, lock=True)
                if job and job.get("status") in ACTIVE:
                    job["heartbeat_at"] = _iso()
                    _write("job", student_id, job, row)
                db.session.commit()
        except Exception:
            log.exception("Tep generovania zlyhal (študent %s)", student_id)
            db.session.rollback()
        finally:
            db.session.remove()


def run_job(app, student_id, job_id):
    stop = threading.Event()
    threading.Thread(target=_heartbeat, args=(app, student_id, stop), daemon=True,
                     name=f"taskgen-hb-{student_id}").start()
    with app.app_context():
        try:
            for _ in range(2):      # 2. kolo: počas generovania pribudla nová informácia (again)
                again = _run_once(student_id, job_id)
                job_id = _restart(student_id, job_id, again) if again else None
                if not job_id:
                    break
        except Exception:
            log.exception("Generovanie úlohy na pozadí zlyhalo (študent %s)", student_id)
            db.session.rollback()
            try:
                _finish(student_id, job_id, status="failed", error="exception")
            except Exception:
                db.session.rollback()
        finally:
            stop.set()
            db.session.remove()


def _likely_categories(student_id):
    """(kategórie od najvyššej očakávanej odmeny POMDP, model študenta alebo None)."""
    try:
        selector, built = student_model.selector(student_id)
        return selector.likely_categories(), built.model
    except Exception:          # model sa nepodarilo zostaviť -> kategória poslednej úlohy
        log.exception("Odhad kategórie pre generovanie zlyhal (študent %s)", student_id)
        last = (TaskAssignment.query.filter_by(student_id=student_id)
                .order_by(TaskAssignment.id.desc()).first())
        return ([last.category] if last else list(CATEGORIES)), None


def _predict(student_id, seen, ready):
    """
    Plán úlohy na prípravu: prvá z najpravdepodobnejších kategórií POMDP, ktorá nemá pripravenú
    úlohu ani vhodnú nevidenú úlohu v banke. (plán, None) alebo (None, dôvod, čím je pokrytá).
    """
    ready_cats = {q.category for q in ready}
    covered = None
    categories, model = _likely_categories(student_id)
    for category in categories:
        if category in ready_cats:
            covered = covered or ("ready", next(q for q in ready if q.category == category))
            continue
        plan = task_selection.plan(student_id, category, seen, can_generate=True, model=model)
        if plan.question is not None:
            covered = covered or ("bank", plan.question)
            continue
        if plan.subcategory:
            return plan, None
    return None, covered or ("no_subcategory", None)


def _update(student_id, job_id, **fields):
    row, job = _read("job", student_id, lock=True)
    if not job or job.get("id") != job_id:
        db.session.rollback()
        return None
    job.update(fields, heartbeat_at=_iso())
    _write("job", student_id, job, row)
    db.session.commit()
    return job


def _finish(student_id, job_id, status, **fields):
    job = _update(student_id, job_id, status=status, finished_at=_iso(), **fields)
    return (job or {}).get("again")


def _restart(student_id, job_id, again):
    """Ďalšie kolo odhadu v tom istom vlákne (nový job)."""
    row, job = _read("job", student_id, lock=True)
    if not job or job.get("id") != job_id or job.get("status") in ACTIVE:
        db.session.rollback()
        return None
    new = {"id": uuid.uuid4().hex[:12], "status": "queued", "trigger": again, "started_at": _iso(),
           "category": None, "subcategory": None, "mistake": None, "planned": False}
    _write("job", student_id, new, row)
    db.session.commit()
    return new["id"]


def _running_jobs(student_id):
    count = 0
    rows = AppSetting.query.filter(AppSetting.key.like("taskgen_job_%"),
                                   AppSetting.key != _key("job", student_id)).all()
    for row in rows:
        try:
            job = json.loads(row.value) if row.value else None
        except ValueError:
            continue
        if job and job.get("status") == "running" and job_active(job):
            count += 1
    return count


def _acquire_lane(student_id, job_id):
    """Miesto na generovanie: spolu najviac PARALLEL bežiacich generovaní na pozadí."""
    deadline = time.time() + LANE_WAIT_S
    while True:
        lane = AppSetting.query.filter_by(key=LANE_KEY).with_for_update().first()
        if lane is None:
            try:
                db.session.add(AppSetting(key=LANE_KEY, value="")); db.session.commit()
            except IntegrityError:
                db.session.rollback()
            continue
        if _running_jobs(student_id) < PARALLEL:
            row, job = _read("job", student_id, lock=True)
            if not job or job.get("id") != job_id:
                db.session.rollback()
                return False
            job.update(status="running", running_at=_iso(), heartbeat_at=_iso())
            _write("job", student_id, job, row)
            db.session.commit()
            return True
        db.session.commit()
        if time.time() > deadline:
            return False
        time.sleep(3)


def _assistant_busy():
    cutoff = _now() - timedelta(seconds=QUIET_S)
    return db.session.query(AssistantMessage.id).filter(
        AssistantMessage.role == "student", AssistantMessage.created_at >= cutoff).first() is not None


def _wait_assistant_quiet():
    """AI asistent má prednosť: kým študenti práve píšu asistentovi, generovanie počká."""
    waited = 0.0
    while waited < QUIET_MAX_WAIT_S and _assistant_busy():
        db.session.commit()
        time.sleep(3)
        waited += 3
    db.session.commit()
    return waited


def _log(student_id, payload):
    assignment = (TaskAssignment.query.filter_by(student_id=student_id)
                  .order_by(TaskAssignment.id.desc()).first())
    log_event(student_id, "task_prefetch", assignment, payload=payload)
    db.session.commit()


def _run_once(student_id, job_id):
    """Jedno generovanie. Vráti trigger ďalšieho kola (again) alebo None."""
    job = get_job(student_id)
    if not job or job.get("id") != job_id:
        return None
    seen = task_selection.seen_question_ids(student_id)
    base = {"job_id": job_id, "trigger": job.get("trigger")}

    if job.get("planned"):      # úloha pre konkrétny plán (chýbala pri výbere / admin / prázdna DB)
        plan = task_selection.plan_for(student_id, job["category"], job["subcategory"])
    else:                       # odhad ďalšej potreby študenta
        ready = ready_questions(student_id, seen)
        if len(ready) >= MAX_READY:
            again = _finish(student_id, job_id, "covered", reason="ready_limit")
            _log(student_id, {**base, "status": "covered", "reason": "ready_limit"})
            return again
        plan, covered = _predict(student_id, seen, ready)
        if plan is None:
            reason, question = covered
            fields = {"reason": reason, "question_id": getattr(question, "id", None),
                      "category": getattr(question, "category", None),
                      "subcategory": getattr(question, "subcategory", None)}
            again = _finish(student_id, job_id, "covered", **fields)
            _log(student_id, {**base, "status": "covered", **fields})
            return again
    _update(student_id, job_id, category=plan.category, subcategory=plan.subcategory, mistake=plan.mistake)

    if not _acquire_lane(student_id, job_id):
        again = _finish(student_id, job_id, "failed", error="busy")
        _log(student_id, {**base, "status": "failed", "error": "busy", "category": plan.category,
                          "subcategory": plan.subcategory})
        return again
    quiet = _wait_assistant_quiet()

    t0 = time.time()
    seen_instr = task_selection.seen_instructions(student_id, plan.category, plan.subcategory)
    question, record = task_generator.generate(plan, student_id, seen_instr)
    seconds = round(time.time() - t0, 1)
    status = "done" if question is not None else "failed"
    again = _finish(student_id, job_id, status, question_id=getattr(question, "id", None),
                    error=record.get("error"), seconds=seconds)
    _log(student_id, {**base, "status": status, "category": plan.category, "subcategory": plan.subcategory,
                      "mistake": plan.mistake, "question_id": getattr(question, "id", None),
                      "question_mistake_type": record.get("mistake_type"), "error": record.get("error"),
                      "seconds": seconds, "waited_for_assistant_s": quiet, "model": record.get("model"),
                      "attempts": [{k: a.get(k) for k in ("attempt", "seconds", "problems", "error")}
                                   for a in record.get("attempts", [])]})
    return again
