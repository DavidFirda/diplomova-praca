# ============================================================
# AdaptPy - logika ÚLOH (samoštúdium personalizované POMDP).
#
# Tok jednej úlohy (server rozhoduje o všetkom, klient nič z toho neurčuje):
#
#   od začiatku        AI asistent (voľný chat): vysvetľuje, nikdy nedá riešenie
#   pokus 1            študent píše sám
#   nesprávny pokus    dostane spätnú väzbu "čo bolo zlé", kód musí opraviť sám
#   nápovedy           max. 3, postupne: každá ďalšia až po ďalšom nesprávnom pokuse
#                      (1. kde je chyba, 2. všetky chyby + logika, 3. kostra kódu)
#   5. nesprávny       úloha je NESPRÁVNA: ukáže sa riešenie a POMDP dostane zápornú odmenu
#   správne (1.-5.)    úloha je vyriešená; hodnotenie = HINT_CREDIT[počet nápoved]
#                      (100 / 75 / 50 / 25 %) a s touto váhou ide aj do POMDP
#
# Nezapočítané odoslania (prázdny kód, rovnaký kód ako minule, nedostupný runner)
# sa len zalogujú. Všetko ostatné (každý pokus, správy agenta, ...) ide do DB
# (task_*) aj do textového logu - pozri services/task_log.py.
# Nič sa nedrží v pamäti procesu, stav prežije reštart aj viac workerov.
# ============================================================
import json
from datetime import datetime, timezone

from flask import current_app

from models import db, Question
from services import student_model
from services.knowledge import hint_credit, topic_mastery
from models_ulohy import TaskAssignment, TaskAttempt, TaskEvent
from services import integrity as integrity_check
from services import mistakes, task_agent, task_generator, task_prefetch, task_selection
from services.capture_output import RunnerUnavailable, capture_output, compare_outputs, expected_output
from services.extract_starter_code import extract_starter_code
from services.task_feedback import build_feedback, feedback_payload
from services.task_log import log_event
from services.task_text import normalize_lang, tt
from services.test_flow import get_question, lock_student, question_payload
from taxonomy import CATEGORY_OF
from services.i18n import L

MAX_ATTEMPTS = 5            # po 5 nesprávnych pokusoch je úloha nesprávna a ukáže sa riešenie
AGENT_AFTER_WRONG = 0       # AI asistent (chat) je dostupný od začiatku úlohy
MAX_HINTS = task_agent.MAX_HINTS
MAX_CODE_LEN = 20000
MAX_MESSAGE_LEN = 1000


def _now():
    return datetime.now(timezone.utc)


# ------------------------------------------------------------
# Úlohy študenta
# ------------------------------------------------------------
def open_assignment(student_id):
    return TaskAssignment.query.filter_by(student_id=student_id, status="open").first()


def last_attempt(assignment):
    return (TaskAttempt.query.filter_by(assignment_id=assignment.id)
            .order_by(TaskAttempt.attempt_no.desc()).first())


class Pending:
    """Študent čaká, kým model dogeneruje úlohu (/next vráti 202, frontend sa o retry_after s opýta znova)."""

    def __init__(self, reason, retry_after=None):
        self.reason = reason
        self.retry_after = retry_after or task_prefetch.POLL_S


def _forced_wait(student_id, category, force, seen):
    """Admin nastavil "ďalšia úloha sa vygeneruje": generuje sa na pozadí a študent počká."""
    wait_s = task_prefetch._job_ttl()
    if not task_prefetch.job_active(task_prefetch.get_job(student_id)):
        plan = task_selection.plan(student_id, category, seen, True, force=force)
        if plan.subcategory and task_prefetch.request(student_id, "forced", plan=plan, force=True):
            task_selection.clear_forced_generation(student_id)
    # inak beží iné generovanie študenta - príznak ostáva, vynútené sa spustí po ňom
    task_prefetch.set_pending(student_id, category, "forced", wait_s)
    return Pending("forced")


def _choose(student_id, seen, can_generate, warmup):
    """
    1.-4. Rozhodnutie o ďalšej úlohe: ťah POMDP nad modelom študenta (kategória + vzorky
    očakávaných odmien konceptov), podkategória z tej istej vzorky, typ chyby študenta a úloha
    z banky (task_selection.plan). Počas prvých WARMUP_TASKS úloh len z DB (plan() vtedy skúsi
    aj zálohu). POMDP vyberá len z konceptov, pre ktoré je úloha (alebo sa dá vygenerovať).
    """
    generate = can_generate and not warmup
    selector, built = student_model.selector(
        student_id, available=student_model.available_kcs(seen, generate))
    category = selector.choose_category()
    return task_selection.plan(student_id, category, seen, generate,
                               model=built.model, draws=selector.last_draws)


def _complete(student_id, plan, seen, can_generate, warmup):
    """
    5.-7. Ak rozhodnutá úloha nie je v banke: pripravená úloha študenta (vygenerovaná na pozadí)
    -> čakanie na bežiace generovanie v tejto kategórii (Pending) -> záloha z DB.
    (plán, None) alebo (None, Pending).
    """
    category = plan.category
    if plan.question is not None or not can_generate:
        return plan, None
    if warmup:                                 # len z DB: plan() už skúsil aj zálohu
        return _empty_db(student_id, category, seen, plan)

    # 5. úloha, ktorú model pre študenta vygeneroval na pozadí (task_prefetch)
    question = task_prefetch.ready_question(student_id, category, seen, plan.subcategory)
    if question is not None:
        plan.question, plan.level = question, "prefetched"
        return plan, None

    # 6. generovanie pre túto kategóriu práve beží -> študent chvíľu počká
    job = task_prefetch.get_job(student_id)
    if task_prefetch.job_active(job):
        if job.get("category") in (None, category):
            task_prefetch.set_pending(student_id, category, "wait", task_prefetch.WAIT_S)
            return None, Pending("wait")
    elif plan.subcategory:
        if not task_prefetch.enabled():
            # bez generovania na pozadí: úloha sa vygeneruje teraz a študent počká (pôvodné správanie)
            task_prefetch.request(student_id, "needed", plan=plan)
            task_prefetch.set_pending(student_id, category, "needed", task_prefetch._job_ttl())
            return None, Pending("needed")
        task_prefetch.request(student_id, "needed", plan=plan)   # vygeneruje sa na nabudúce

    # 7. záloha z DB: podkategória bez ohľadu na typ chyby -> kategória -> iná kategória
    task_selection.fallback(plan, seen)
    return _empty_db(student_id, category, seen, plan)


def _decided_plan(student_id, decision, seen):
    """Plán z rozhodnutia po skončení predošlej úlohy (decide_next); úloha z banky, ak je stále nevidená."""
    plan = task_selection.Plan(category=decision["category"], subcategory=decision.get("subcategory"),
                               mistake=decision.get("mistake"), level=decision.get("level"),
                               draws=decision.get("draws") or {})
    qid = decision.get("question_id")
    if qid and qid not in seen:
        question = db.session.get(Question, qid)
        if question is not None and question.active:
            plan.question = question
    if plan.question is None and plan.level not in (None, "none"):
        plan.level = None
    return plan


def decide_next(student_id, finished):
    """
    Po skončení úlohy (POMDP už má výsledok) sa hneď rozhodne o ďalšej úlohe - ten istý výber
    ako po kliknutí na "Ďalšia úloha", len skôr. Ak pre ňu nie je úloha v banke ani pripravená,
    začne sa generovať na pozadí, kým si študent prezerá výsledok. Rozhodnutie použije start_task.
    """
    if task_selection.forced_generation(student_id):
        return None                            # admin: ďalšia úloha sa vygeneruje (start_task)
    lock_student(student_id)
    seen = task_selection.seen_question_ids(student_id)
    can_generate = task_generator.enabled()
    warmup = task_prefetch.in_warmup(student_id)
    plan = _choose(student_id, seen, can_generate, warmup)
    ready = None
    if plan.question is None and can_generate and not warmup:
        ready = task_prefetch.ready_question(student_id, plan.category, seen, plan.subcategory)
        if ready is None and plan.subcategory and task_prefetch.enabled():
            task_prefetch.request(student_id, "next", plan=plan)    # presne táto úloha
    task_prefetch.set_decision(student_id, {
        "after_assignment": finished.id, "category": plan.category, "subcategory": plan.subcategory,
        "mistake": plan.mistake, "level": plan.level, "draws": plan.draws,
        "question_id": plan.question.id if plan.question is not None else None,
        "ready_id": ready.id if ready is not None else None,
    })
    return plan


def _new_plan(student_id, seen, can_generate, decision=None):
    """(plán, None) alebo (None, Pending). Nový výber: rozhodnutie -> banka -> pripravená -> čakanie -> záloha."""
    force = task_selection.forced_generation(student_id) if can_generate else None
    if force:
        category = CATEGORY_OF[force["subcategory"]] if force.get("subcategory") else \
            student_model.selector(student_id)[0].choose_category()
        return None, _forced_wait(student_id, category, force, seen)
    warmup = task_prefetch.in_warmup(student_id)
    if decision is not None:
        plan = _decided_plan(student_id, decision, seen)
        if plan.question is None and warmup:
            task_selection.fallback(plan, seen)
    else:
        plan = _choose(student_id, seen, can_generate, warmup)
    return _complete(student_id, plan, seen, can_generate, warmup)


def _empty_db(student_id, category, seen, plan):
    """Ak ani záloha z DB nič nenašla (študent videl všetko), úloha sa vygeneruje a študent počká."""
    if plan.question is not None:
        return plan, None
    gen = plan if plan.subcategory else task_selection.plan(student_id, category, seen, True)
    if gen.subcategory and (task_prefetch.job_active(task_prefetch.get_job(student_id))
                            or task_prefetch.request(student_id, "empty", plan=gen)):
        task_prefetch.set_pending(student_id, category, "empty", task_prefetch._job_ttl())
        return None, Pending("empty")
    return plan, None


def _age_ok(pending, job):
    """Generovanie skončilo až po začiatku čakania (je to to, na ktoré študent čaká)."""
    return (job.get("finished_at") or "") >= (pending.get("since") or "")


def _resume_pending(student_id, pending, seen, can_generate):
    """Študent čaká na generovanie (opakované /next): hotová úloha, ďalšie čakanie alebo záloha."""
    category = pending["category"]
    job = task_prefetch.get_job(student_id) or {}
    # úloha z generovania, na ktoré študent čaká; pri vynútenom adminom len tá
    question = None
    if job.get("status") == "done" and job.get("question_id") and job["question_id"] not in seen \
            and _age_ok(pending, job):
        question = db.session.get(Question, job["question_id"])
    if question is None and pending.get("reason") != "forced":
        question = task_prefetch.ready_question(student_id, category, seen, job.get("subcategory"))
    if question is None and can_generate and not task_prefetch.pending_expired(pending):
        if task_prefetch.job_active(job):
            return None, Pending(pending.get("reason"))
        force = task_selection.forced_generation(student_id)
        if force:          # vynútené čakalo, kým dobehne iné generovanie študenta
            if force.get("subcategory"):
                category = CATEGORY_OF[force["subcategory"]]
            return None, _forced_wait(student_id, category, force, seen)
    task_prefetch.clear_pending(student_id)
    waited = task_prefetch.pending_seconds(pending)
    if question is not None:
        plan = task_selection.Plan(category=category, subcategory=question.subcategory,
                                   mistake=job.get("mistake"), question=question, level="prefetched_wait",
                                   forced=pending.get("reason") == "forced")
        plan.waited, plan.wait_result = waited, "ready"
        return plan, None
    plan = task_selection.plan(student_id, category, seen, False)   # bez generovania, s fallbackom
    plan.waited = waited
    plan.wait_result = "timeout" if task_prefetch.job_active(job) else "failed"
    return plan, None


def start_task(student_id):
    """
    (úloha alebo Pending, vytvorená_nová?). Rozpracovaná úloha pokračuje, inak sa vyberie nová:
    POMDP -> kategória, services/task_selection.py -> podkategória, typ chyby a úloha z banky;
    ak vhodná nie je, úloha vygenerovaná pre študenta na pozadí (services/task_prefetch.py),
    prípadne študent chvíľu počká na bežiace generovanie (Pending), inak záloha z DB.
    (None, False), ak už nie je z čoho vyberať. Po pridelení sa na pozadí pripravuje ďalšia úloha.
    """
    lock_student(student_id)
    assignment = open_assignment(student_id)
    if assignment is not None:
        return assignment, False

    applied = apply_pending_pomdp(student_id)  # môže commitnúť -> zámok znova
    lock_student(student_id)

    seen = task_selection.seen_question_ids(student_id)
    can_generate = task_generator.enabled()
    pending = task_prefetch.get_pending(student_id)
    if pending:
        plan, wait = _resume_pending(student_id, pending, seen, can_generate)
    else:
        decision = task_prefetch.get_decision(student_id)
        last = (TaskAssignment.query.filter_by(student_id=student_id)
                .order_by(TaskAssignment.id.desc()).first())
        if decision and (applied or last is None or decision.get("after_assignment") != last.id):
            decision = None                    # neplatné (POMDP sa medzitým zmenil / iná úloha)
        task_prefetch.clear_decision(student_id)
        plan, wait = _new_plan(student_id, seen, can_generate, decision)
    if wait is not None:
        return wait, False
    if plan is None or plan.question is None:
        return None, False

    question = plan.question
    assignment = TaskAssignment(
        student_id=student_id, question_id=question.id,
        category=question.category, strategy="pomdp",
    )
    db.session.add(assignment)
    db.session.flush()
    log_event(student_id, "task_assigned", assignment, payload={
        **plan.log(), "subcategory": question.subcategory, "source": question.source,
        "question_mistake_type": question.mistake_type,
        "generated_for_student": question.generated_for == student_id if question.generated_for else None,
    })
    task_prefetch.request(student_id, "assigned")   # ďalšia úloha sa pripravuje, kým študent rieši túto
    return assignment, True


# ------------------------------------------------------------
# Nápovedy a hodnotenie
# ------------------------------------------------------------
def task_credit(a):
    """Hodnotenie úlohy: vyriešená -> podľa nápoved, nevyriešená -> 0, otvorená/zrušená -> None."""
    if a.status == "solved":
        return hint_credit(a.hints_used)
    if a.status == "failed":
        return 0.0
    return None


def hint_state(a):
    """
    Je ďalšia nápoveda dostupná? Pravidlo: max MAX_HINTS a každá ďalšia až po novom
    nesprávnom pokuse (prvá po prvom nesprávnom). Nápovedy sa teda nedajú vypýtať naraz.
    """
    reason = None
    if a.status != "open":
        reason = "closed"
    elif a.hints_used >= MAX_HINTS:
        reason = "max"
    elif a.wrong_attempts < 1:
        reason = "no_wrong_attempt"
    elif a.hints_used > 0 and a.wrong_attempts <= (a.last_hint_wrong or 0):
        reason = "need_new_wrong"
    return {
        "hints_used": a.hints_used, "max_hints": MAX_HINTS,
        "hint_available": reason is None, "hint_reason": reason,
        "credit_now": hint_credit(a.hints_used),
        "credit_after_hint": hint_credit(a.hints_used + 1) if a.hints_used < MAX_HINTS else None,
    }


_HINT_BLOCK = {
    "sk": {
        "closed": "Úloha je už uzavretá.",
        "max": "Využil si už všetky 3 nápovedy k tejto úlohe.",
        "no_wrong_attempt": "Nápovedu dostaneš po prvom nesprávnom pokuse. Najprv to skús sám – a pýtať sa ma môžeš kedykoľvek.",
        "need_new_wrong": "Ďalšiu nápovedu dostaneš po ďalšom nesprávnom pokuse. Skús opraviť kód podľa predchádzajúcej nápovedy.",
    },
    "en": {
        "closed": "The task is already finished.",
        "max": "You have already used all 3 hints for this task.",
        "no_wrong_attempt": "You get a hint after your first wrong attempt. Try it on your own first – you can ask me questions any time.",
        "need_new_wrong": "You get the next hint after another wrong attempt. Try to fix your code using the previous hint.",
    },
}


def hint_block_message(state, lang="sk"):
    return _HINT_BLOCK.get(lang, _HINT_BLOCK["sk"]).get(state["hint_reason"] or "closed")


# ------------------------------------------------------------
# POMDP: výsledok úlohy -> pozorovanie + odmena
# ------------------------------------------------------------
def apply_pomdp(assignment):
    """
    Odovzdá výsledok skončenej úlohy POMDP (idempotentné - podľa pomdp_applied).
    Odmena = zmena modelu študenta po tejto úlohe: 100 · Σ (b_po - b_pred) cez koncepty úlohy
    (services/student_model.py). Do logu ide aj rozklad (diagnóza / učenie, odhad pred a po).
    """
    if assignment.pomdp_applied or assignment.status not in ("solved", "failed"):
        return
    failed = assignment.status == "failed"
    try:
        selector, built = student_model.selector(assignment.student_id)
        update = built.update_for(("task", assignment.id))
        reward = round(update.reward, 2) if update is not None else 0.0
        if update is not None:
            selector.record(update, assignment.id)
    except Exception:
        # zlyhanie modelu nesmie stratiť výsledok študenta;
        # pomdp_applied ostane False a odovzdá sa pri ďalšej úlohe
        current_app.logger.exception("Aktualizácia POMDP po úlohe zlyhala")
        return
    assignment.reward = reward
    assignment.pomdp_applied = True
    log_event(assignment.student_id, "pomdp_update", assignment, payload={
        **(update.log() if update is not None else {"category": assignment.category}),
        "observation_correct": bool(assignment.is_correct), "failed_task": failed,
        "reward": reward, "hints_used": assignment.hints_used,
        "attempts_used": assignment.attempts_used,
        "credit": 0.0 if failed else hint_credit(assignment.hints_used),
    })
    db.session.commit()


def apply_pending_pomdp(student_id):
    """Dobehne výsledky skončených úloh, ktoré sa ešte nedostali do POMDP (napr. po páde procesu)."""
    pending = (TaskAssignment.query
               .filter(TaskAssignment.student_id == student_id,
                       TaskAssignment.status.in_(("solved", "failed")),
                       TaskAssignment.pomdp_applied.is_(False))
               .order_by(TaskAssignment.id).all())
    for assignment in pending:
        apply_pomdp(assignment)
    return len(pending)


# ------------------------------------------------------------
# Serializácia stavu pre klienta
# ------------------------------------------------------------
def state_fields(a):
    return {
        "status": a.status,
        "attempts_used": a.attempts_used,
        "wrong_attempts": a.wrong_attempts,
        "max_attempts": MAX_ATTEMPTS,
        "agent_available": a.status == "open" and a.wrong_attempts >= AGENT_AFTER_WRONG,
        "agent_after": AGENT_AFTER_WRONG,
        **hint_state(a),
        "credit": task_credit(a),
        "gave_up": bool(a.gave_up),
    }


def _feedback_of(attempt, lang):
    if attempt is None or not attempt.feedback_json:
        return None
    try:
        return feedback_payload(json.loads(attempt.feedback_json), lang)
    except ValueError:
        return None


def agent_history(assignment):
    events = (TaskEvent.query
              .filter_by(assignment_id=assignment.id, event_type="agent_message")
              .order_by(TaskEvent.id).all())
    history = []
    for e in events:
        try:
            p = json.loads(e.payload_json or "{}")
        except ValueError:
            continue
        history.append({"role": p.get("role"), "text": p.get("text", "")})
    return history


def assignment_payload(a, lang="sk"):
    """Všetko, čo klient potrebuje na zobrazenie úlohy (aj po obnovení stránky)."""
    question = get_question(a.question_id)
    attempt = last_attempt(a)
    data = {
        "id": a.id,
        "question": question_payload(question, generated=question.source == "generated"),
        **state_fields(a),
        "is_correct": a.is_correct,
        "solved_on_attempt": a.solved_on_attempt,
        "agent_opened": a.agent_opened,
        "last_code": attempt.code if attempt else None,     # po obnovení stránky pokračuje z posledného pokusu
        "last_output": attempt.student_output if attempt else None,
        "last_feedback": _feedback_of(attempt, lang) if attempt and not attempt.is_correct else None,
        "agent_history": agent_history(a) if a.agent_opened else [],
    }
    if a.solution_shown:
        data["solution_code"] = question.output
    return data


def task_stats(student_id):
    rows = TaskAssignment.query.filter_by(student_id=student_id).all()
    solved = [r for r in rows if r.status == "solved"]
    finished = [r for r in rows if r.status in ("solved", "failed")]
    score = sum(task_credit(r) for r in finished)
    return {
        "total": len(finished),
        "solved": len(solved),
        "failed": sum(1 for r in rows if r.status == "failed"),
        "solved_first_try": sum(1 for r in solved if r.solved_on_attempt == 1),
        "solved_with_hints": sum(1 for r in solved if r.hints_used),
        "hints_used": sum(r.hints_used for r in rows),
        # hodnotenie: vyriešená úloha = 1 - zrážka za nápovedy, nevyriešená = 0
        "score": round(score, 2),
        "score_percent": round(100 * score / len(finished)) if finished else None,
    }


def dashboard_summary(student_id):
    """Súhrn pre kartu Úlohy na dashboarde (rozpracovaná úloha, štatistika, zvládnutie tém)."""
    assignment = open_assignment(student_id)
    current = None
    if assignment is not None:
        question = get_question(assignment.question_id)
        current = {
            "question": question_payload(question, generated=question.source == "generated"),
            "category": assignment.category,
            "subcategory": question.subcategory,
            "attempts_used": assignment.attempts_used,
            "wrong_attempts": assignment.wrong_attempts,
            "max_attempts": MAX_ATTEMPTS,
        }
    return {"stats": task_stats(student_id), "mastery": topic_mastery(student_id), "current": current}


# ------------------------------------------------------------
# Odoslanie pokusu
# ------------------------------------------------------------
def _normalize_code(code):
    return "\n".join(line.rstrip() for line in (code or "").strip().splitlines())


def _rejection(a, question, code):
    """Dôvod, prečo sa odoslanie nezapočíta ako pokus (alebo None)."""
    solution = question.output or ""
    starter = extract_starter_code(solution).strip()
    nothing_to_complete = starter == solution.strip()
    if not code.strip() or (code.strip() == starter and not nothing_to_complete):
        return "empty"
    previous = last_attempt(a)
    if previous is not None and _normalize_code(previous.code) == _normalize_code(code):
        return "duplicate"
    return None


def _rejected_response(student_id, a, code, reason, lang, status=200, message=None):
    log_event(student_id, "submission_rejected", a, payload={"reason": reason},
              file_extra={"code": code})
    db.session.commit()
    return status, {
        "correct": False, "counted": False, "reason": reason,
        "message": message or tt(lang, f"reject.{reason}"), **state_fields(a),
    }


def _finished_response(a, lang):
    """Odpoveď pre už uzavretú úlohu (dvojklik, druhá karta, obnovenie)."""
    attempt = last_attempt(a)
    body = {
        "correct": bool(a.is_correct), "final": True, "counted": False, "already_finished": True,
        "student_output": attempt.student_output if attempt else "",
        "feedback": _feedback_of(attempt, lang) if attempt and not attempt.is_correct else None,
        **state_fields(a),
    }
    if a.solution_shown:
        body["solution_code"] = get_question(a.question_id).output
    return 200, body


def _mistake_type(solution_code, code, expected_out, student_out, student_err):
    """Typ chyby v nesprávnom pokuse (services/mistakes.py) - podľa neho sa vyberajú ďalšie úlohy."""
    try:
        return mistakes.classify(solution_code, code, mistakes.run_result(expected_out, None),
                                 mistakes.run_result(student_out, student_err))
    except Exception:      # klasifikácia nesmie pokaziť odovzdanie
        current_app.logger.exception("Určenie typu chyby zlyhalo")
        return None


def submit_attempt(student_id, assignment_id, code, lang="sk", integrity=None, confidence=None):
    """(http_status, telo odpovede). Jediné miesto, kde vzniká pokus a mení sa stav úlohy.
    `integrity` = metriky písania z editora (kontrola originality, services/integrity.py)."""
    lang = normalize_lang(lang)
    code = code or ""
    if len(code) > MAX_CODE_LEN:
        return 400, {"error": L(f"Kód je príliš dlhý (max {MAX_CODE_LEN} znakov).", f"The code is too long (max {MAX_CODE_LEN} characters).")}

    a = db.session.get(TaskAssignment, assignment_id)
    if a is None or a.student_id != student_id:
        return 404, {"error": L("Úloha neexistuje.", "The task does not exist.")}
    if a.status != "open":
        return _finished_response(a, lang)

    question = get_question(a.question_id)
    reason = _rejection(a, question, code)
    if reason:
        return _rejected_response(student_id, a, code, reason, lang)

    # Kontrola originality: podozrivé písanie -> študent najprv potvrdí, čia je to práca.
    # Kým nepotvrdí, kód sa nespustí a pokus sa nezapočíta.
    verdict, integrity_record = integrity_check.check(code, integrity)
    if verdict == "confirm":
        log_event(student_id, "integrity_confirmation_required", a,
                  payload={"reasons": integrity_record}, file_extra={"code": code})
        db.session.commit()
        return 200, integrity_check.confirm_response(integrity_record, state_fields(a))

    # Beh kódu môže trvať sekundy -> DB spojenie sa medzitým vráti do poolu.
    question_id, solution_code = question.id, question.output
    db.session.rollback()
    try:
        expected_out, expected_error = expected_output(question_id, solution_code)
        student_out, student_err = capture_output(code)
    except RunnerUnavailable as e:
        # nie je to chyba študenta - pokus sa nezapočíta, môže to skúsiť znova
        a = db.session.get(TaskAssignment, assignment_id)
        return _rejected_response(student_id, a, code, "runner_unavailable", lang,
                                  status=503, message=str(e))

    # --- zápis: serializovaný per študent, stav sa overí znova pod zámkom ---
    lock_student(student_id)
    a = db.session.get(TaskAssignment, assignment_id)
    if a.status != "open":
        return _finished_response(a, lang)
    question = get_question(a.question_id)
    reason = _rejection(a, question, code)         # súbežný dvojklik: druhý je už "duplicate"
    if reason:
        return _rejected_response(student_id, a, code, reason, lang)

    now = _now()
    if expected_error:
        # chyba referenčného riešenia nie je chyba študenta: úloha sa zruší bez dopadu na POMDP
        a.status, a.finished_at, a.pomdp_applied = "void", now, True
        log_event(student_id, "task_void", a,
                  payload={"reason": "reference_solution_error", "error": str(expected_error)[:500]},
                  file_extra={"code": code})
        db.session.commit()
        return 200, {"correct": False, "final": True, "counted": False, "void": True,
                     "message": tt(lang, "void"), **state_fields(a)}

    correct = student_err is None and compare_outputs(student_out, expected_out)
    feedback = None if correct else build_feedback(student_out, student_err, expected_out)
    mistake_type = None if correct else _mistake_type(solution_code, code, expected_out, student_out, student_err)

    attempt_no = a.attempts_used + 1
    db.session.add(TaskAttempt(
        assignment_id=a.id, student_id=student_id, question_id=a.question_id,
        attempt_no=attempt_no, code=code, is_correct=correct,
        student_output=student_out, error=student_err,
        feedback_kind=feedback["kind"] if feedback else None,
        feedback_json=json.dumps(feedback, ensure_ascii=False) if feedback else None,
        mistake_type=mistake_type,
        self_confidence=confidence if confidence in ("sure", "unsure") else None,
        integrity_json=integrity_check.dumps(integrity_record),
        integrity_flag=verdict == "flagged",
        created_at=now,
    ))
    a.attempts_used = attempt_no

    agent_unlocked_now = False
    finished = False
    if correct:
        a.status, a.is_correct, a.solved_on_attempt, a.finished_at = "solved", True, attempt_no, now
        finished = True
    else:
        a.wrong_attempts += 1
        agent_unlocked_now = a.wrong_attempts == AGENT_AFTER_WRONG
        if a.wrong_attempts >= MAX_ATTEMPTS:
            a.status, a.is_correct, a.solution_shown, a.finished_at = "failed", False, True, now
            finished = True

    if mistake_type and not finished:
        task_prefetch.request(student_id, "mistake")   # nový typ chyby -> odhad ďalšej úlohy znova
    log_event(student_id, "attempt_submitted", a, payload={
        "hints_used": a.hints_used,
        "attempt_no": attempt_no, "is_correct": correct,
        "self_confidence": confidence if confidence in ("sure", "unsure") else None,
        "wrong_attempts": a.wrong_attempts,
        "feedback_kind": feedback["kind"] if feedback else None,
        "feedback_params": feedback["params"] if feedback else None,
        "mistake_type": mistake_type,
    }, file_extra={"code": code, "student_output": student_out, "error": student_err})
    if verdict == "flagged":
        log_event(student_id, "integrity_flagged", a, payload={
            "attempt_no": attempt_no, "reasons": integrity_record["reasons"],
            "confirmation": integrity_record["confirmation"],
        })
    if agent_unlocked_now:
        log_event(student_id, "agent_unlocked", a, payload={"after_wrong_attempts": a.wrong_attempts})
    if a.status == "failed":
        log_event(student_id, "solution_shown", a, payload={"after_wrong_attempts": a.wrong_attempts},
                  file_extra={"solution_code": solution_code})
    if finished:
        log_event(student_id, "task_finished", a, payload={
            "status": a.status, "is_correct": a.is_correct, "attempts_used": a.attempts_used,
            "solved_on_attempt": a.solved_on_attempt, "hints_used": a.hints_used,
            "agent_opened": a.agent_opened, "credit": task_credit(a),
        })
    db.session.commit()

    if finished:
        apply_pomdp(a)
        if a.pomdp_applied:
            try:
                decide_next(student_id, a)     # ďalšia úloha sa rozhodne hneď (POMDP už má výsledok)
                db.session.commit()
            except Exception:                  # rozhodne sa až po kliknutí na "Ďalšia úloha"
                current_app.logger.exception("Rozhodnutie o ďalšej úlohe zlyhalo")
                db.session.rollback()

    body = {
        "correct": correct, "final": finished, "counted": True, "attempt_no": attempt_no,
        "student_output": student_out,
        "feedback": feedback_payload(feedback, lang),
        "agent_unlocked_now": agent_unlocked_now,
        **state_fields(a),
    }
    if a.solution_shown:
        body["solution_code"] = solution_code
    return 200, body


def give_up(student_id, assignment_id, lang="sk"):
    """
    "Neviem": študent úlohu vzdá. Úloha je nevyriešená, ukáže sa riešenie; v modeli študenta
    je to dôkaz e = 0 a typ chyby "neviem" (POMDP dostane zápornú odmenu ako pri 5 chybách).
    """
    lang = normalize_lang(lang)
    lock_student(student_id)
    a = db.session.get(TaskAssignment, assignment_id)
    if a is None or a.student_id != student_id:
        return 404, {"error": L("Úloha neexistuje.", "The task does not exist.")}
    if a.status != "open":
        return _finished_response(a, lang)
    question = get_question(a.question_id)
    now = _now()
    a.status, a.is_correct, a.solution_shown, a.gave_up, a.finished_at = "failed", False, True, True, now
    log_event(student_id, "task_gave_up", a, payload={
        "attempts_used": a.attempts_used, "wrong_attempts": a.wrong_attempts, "hints_used": a.hints_used})
    log_event(student_id, "solution_shown", a, payload={"after_wrong_attempts": a.wrong_attempts, "gave_up": True},
              file_extra={"solution_code": question.output})
    log_event(student_id, "task_finished", a, payload={
        "status": a.status, "is_correct": False, "attempts_used": a.attempts_used,
        "solved_on_attempt": None, "hints_used": a.hints_used, "agent_opened": a.agent_opened,
        "credit": 0.0, "gave_up": True,
    })
    db.session.commit()
    apply_pomdp(a)
    if a.pomdp_applied:
        try:
            decide_next(student_id, a)
            db.session.commit()
        except Exception:
            current_app.logger.exception("Rozhodnutie o ďalšej úlohe zlyhalo")
            db.session.rollback()
    return 200, {"correct": False, "final": True, "counted": False, "gave_up": True,
                 "message": tt(lang, "gave_up"), "solution_code": question.output, **state_fields(a)}


# ------------------------------------------------------------
# Agent
# ------------------------------------------------------------
def agent_chat(student_id, assignment_id, intent=None, message=None, code="", lang="sk"):
    """(http_status, telo odpovede). Agent sa sprístupní po AGENT_AFTER_WRONG nesprávnych pokusoch."""
    lang = normalize_lang(lang)
    message = (message or "").strip()[:MAX_MESSAGE_LEN]
    code = (code or "")[:MAX_CODE_LEN]

    lock_student(student_id)
    a = db.session.get(TaskAssignment, assignment_id)
    if a is None or a.student_id != student_id:
        return 404, {"error": L("Úloha neexistuje.", "The task does not exist.")}
    if a.status != "open":
        return 409, {"error": tt(lang, "agent.closed")}
    if a.wrong_attempts < AGENT_AFTER_WRONG:
        return 403, {"error": L("Agent zatiaľ nie je dostupný.", "The assistant is not available yet."), "agent_available": False}

    question = get_question(a.question_id)
    already_opened = a.agent_opened
    if not already_opened:
        a.agent_opened = True
        log_event(student_id, "agent_opened", a, payload={"wrong_attempts": a.wrong_attempts})

    if intent == "open" and already_opened:
        # pozdrav sa zalogoval pri prvom otvorení; opätovné otvorenie nič nezapisuje
        return 200, {"reply": task_agent.greeting(lang), "intent": "open", "hint_level": None,
                     **state_fields(a)}

    if intent not in ("open", "explain", "hint"):
        intent = task_agent.intent_from_message(message) if message else "hint"
    if intent == "hint":
        state = hint_state(a)
        if not state["hint_available"]:
            db.session.commit()
            return 403, {"error": hint_block_message(state, lang), "hint_reason": state["hint_reason"],
                         **state_fields(a)}
        a.last_hint_wrong = a.wrong_attempts

    if message:
        log_event(student_id, "agent_message", a,
                  payload={"role": "student", "text": message, "intent": intent})

    if intent == "open":
        result = {"text": task_agent.greeting(lang), "intent": "open", "hint_level": None}
    else:
        result = task_agent.reply(question, a, last_attempt(a), code, intent, lang)

    log_event(student_id, "agent_message", a, payload={
        "role": "agent", "text": result["text"], "intent": result["intent"],
        # pravidlový agent (bez LLM): vysvetlenie / nápoveda ako typ pomoci pre model študenta
        "pedagogical_action": {"explain": "explanation", "hint": "hint"}.get(result["intent"]),
        "hint_level": result["hint_level"],
    })
    db.session.commit()
    return 200, {
        "reply": result["text"], "intent": result["intent"], "hint_level": result["hint_level"],
        **state_fields(a),
    }
