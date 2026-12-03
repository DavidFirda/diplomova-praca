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

from algorithms.pomdp_task_selector import POMDPTaskSelector
from models import db, Question
from services.knowledge import hint_credit, pomdp_history, topic_mastery
from models_ulohy import TaskAssignment, TaskAttempt, TaskEvent
from services import integrity as integrity_check
from services import mistakes, task_agent, task_generator, task_selection
from services.capture_output import RunnerUnavailable, capture_output, compare_outputs, expected_output
from services.extract_starter_code import extract_starter_code
from services.task_feedback import build_feedback, feedback_payload
from services.task_log import log_event
from services.task_text import normalize_lang, tt
from services.test_flow import get_question, lock_student, question_payload
from taxonomy import CATEGORIES, CATEGORY_OF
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


def _seen_instructions(student_id, category, subcategory, limit=8):
    """Zadania úloh z podkategórie, ktoré študent už mal (model má vymyslieť niečo iné)."""
    seen = task_selection.seen_question_ids(student_id)
    if not seen:
        return []
    rows = (Question.query.filter(Question.id.in_(seen), Question.category == category,
                                  Question.subcategory == subcategory)
            .order_by(Question.id.desc()).with_entities(Question.instruction).limit(limit))
    return [r[0] for r in rows]


def start_task(student_id):
    """
    (úloha, vytvorená_nová?). Rozpracovaná úloha pokračuje, inak sa vyberie nová:
    POMDP -> kategória, services/task_selection.py -> podkategória, typ chyby a úloha z DB,
    a ak vhodná nie je, services/task_generator.py ju vygeneruje (DB + CSV).
    (None, False), ak už nie je z čoho vyberať.
    Riadi aj zámok študenta: generovanie (desiatky sekúnd) beží mimo zámku a transakcie.
    """
    lock_student(student_id)
    assignment = open_assignment(student_id)
    if assignment is not None:
        return assignment, False

    apply_pending_pomdp(student_id)            # môže commitnúť -> zámok znova
    lock_student(student_id)

    selector = POMDPTaskSelector(
        student_id=int(student_id), categories=CATEGORIES, history=pomdp_history(student_id),
    )
    category = selector.choose_category()      # 1. kategória = akcia POMDP
    force = task_selection.forced_generation(student_id)   # admin: "ďalšia úloha sa vygeneruje"
    if force and force.get("subcategory"):
        category = CATEGORY_OF[force["subcategory"]]
    seen = task_selection.seen_question_ids(student_id)
    can_generate = task_generator.enabled()
    plan = task_selection.plan(student_id, category, seen, can_generate, force=force)   # 2.-4.

    generation = None
    if plan.question is None and plan.subcategory and can_generate:
        seen_instr = _seen_instructions(student_id, plan.category, plan.subcategory)
        db.session.commit()                    # uvoľní zámok počas generovania
        question, generation = task_generator.generate(plan, student_id, seen_instr)
        lock_student(student_id)
        assignment = open_assignment(student_id)
        if assignment is not None:             # súbežná požiadavka medzitým otvorila úlohu
            return assignment, False
        seen = task_selection.seen_question_ids(student_id)
        if question is not None and question.id not in seen:
            plan.question, plan.level = question, "generated"
    if plan.question is None:
        task_selection.fallback(plan, seen)    # 5. bez generovania / generovanie zlyhalo
    if plan.question is None:
        return None, False

    question = plan.question
    if force:
        task_selection.clear_forced_generation(student_id)   # jednorazové (zapíše sa s úlohou)
    assignment = TaskAssignment(
        student_id=student_id, question_id=question.id,
        category=question.category, strategy="pomdp",
    )
    db.session.add(assignment)
    db.session.flush()
    if generation is not None:
        log_event(student_id, "task_generated" if plan.level == "generated" else "task_generation_failed",
                  assignment, payload=generation)
    log_event(student_id, "task_assigned", assignment, payload={
        **plan.log(), "subcategory": question.subcategory, "source": question.source,
        "question_mistake_type": question.mistake_type,
    })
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
    """Odovzdá výsledok skončenej úlohy POMDP (idempotentné - podľa pomdp_applied)."""
    if assignment.pomdp_applied or assignment.status not in ("solved", "failed"):
        return
    failed = assignment.status == "failed"
    try:
        selector = POMDPTaskSelector(
            student_id=int(assignment.student_id), categories=CATEGORIES,
            history=pomdp_history(assignment.student_id),
        )
        credit = 0.0 if failed else hint_credit(assignment.hints_used)
        reward = selector.update_after_task(
            assignment.category, correct=bool(assignment.is_correct), failed=failed, credit=credit,
        )
    except Exception:
        # zlyhanie selektora (súbor, ...) nesmie stratiť výsledok študenta;
        # pomdp_applied ostane False a odovzdá sa pri ďalšej úlohe
        current_app.logger.exception("Aktualizácia POMDP po úlohe zlyhala")
        return
    assignment.reward = reward
    assignment.pomdp_applied = True
    log_event(assignment.student_id, "pomdp_update", assignment, payload={
        "category": assignment.category, "observation_correct": bool(assignment.is_correct),
        "failed_task": failed, "reward": reward, "hints_used": assignment.hints_used,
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


def submit_attempt(student_id, assignment_id, code, lang="sk", integrity=None):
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

    log_event(student_id, "attempt_submitted", a, payload={
        "hints_used": a.hints_used,
        "attempt_no": attempt_no, "is_correct": correct,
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
        "hint_level": result["hint_level"],
    })
    db.session.commit()
    return 200, {
        "reply": result["text"], "intent": result["intent"], "hint_level": result["hint_level"],
        **state_fields(a),
    }
