import html
import json
import os
from datetime import datetime, timedelta, timezone

from flask import Blueprint, current_app, jsonify, request
from flask_login import current_user, login_required
from sqlalchemy import case, func

from models import (
    db, Question, StudentAnswer, TestSummary, TestProgress,
    FeedbackQuestion, FeedbackResponse, FeedbackMessage,
)
from services.capture_output import (
    RunnerUnavailable, capture_output, compare_outputs, expected_output,
)
from services import integrity as integrity_check
from services.extract_starter_code import extract_starter_code
from services.mail_utils import send_email
from services.settings import questionnaire_published, tests_enabled
from services.i18n import L
from services.test_flow import (
    MAIN_TEST_TOTAL, QuestionFlow,
    answered_question_ids, build_selector, get_question, get_retries_used, get_turn,
    add_pending_integrity, lock_student, pending_integrity, pretest_state, question_payload,
    set_retries_used,
    start_main_progress, active_main_progress, update_selector,
)

api_bp = Blueprint('api', __name__)

def _tests_disabled():
    """Admin vypol hlavné testy: študent dostane 403, admin ich vidí stále."""
    if tests_enabled() or current_user.is_admin:
        return None
    return jsonify({
        "error": L("Testy sú momentálne nedostupné.", "Tests are currently unavailable."),
        "error_key": "test.sectionDisabled",
    }), 403


# Identita študenta je VŽDY z prihláseného používateľa (current_user, Flask-Login),
# nikdy z tela požiadavky - inak by si klient mohol podstrčiť cudzie student_id.


@api_bp.route("/", methods=["GET"])
def home():
    return jsonify({"message": "API is running!"}), 200


# ============================================================
# PREDTEST - progres sa ukladá priebežne (odvodzuje sa zo StudentAnswer)
# ============================================================
@api_bp.route("/pretest/state", methods=["GET"])
@login_required
def pretest_current():
    """
    Stav predtestu + otázka, na ktorej študent skončil (prvá nezodpovedaná
    v pevnom poradí). Po návrate sa tak zobrazí presne tá istá otázka;
    späť na predchádzajúce sa vrátiť nedá.
    """
    student_id = current_user.id
    state = pretest_state(student_id)
    question, retries_used = None, 0
    if not state["done"]:
        q = get_question(state["next_question_id"])
        if q:
            question = question_payload(q)
            retries_used = get_retries_used(student_id, "predtest", None, q.id)

    return jsonify({
        "done": state["done"],
        "answered": state["answered"],
        "total": state["total"],
        "attempts_used": retries_used,
        "question": question,
    })


# ============================================================
# HLAVNÝ TEST - progres v tabuľke test_progress
# ============================================================
@api_bp.route("/main_test/start", methods=["POST"])
@login_required
def start_main_test():
    """
    Vráti otázku hlavného testu:
      - rozpracovaný test pokračuje tou istou nezodpovedanou otázkou,
      - inak sa vyberie nová otázka (stratégia podľa ID študenta),
      - po 30 zodpovedaných vráti {"finished": true}.
    Kategórie, už použité otázky a session určuje server (nie klient).
    """
    student_id = current_user.id
    blocked = _tests_disabled()
    if blocked:
        return blocked
    if not pretest_state(student_id)["done"]:
        return jsonify({
            "error": L("Najprv musíš dokončiť predtest.", "You need to finish the pre-test first."),
            "error_key": "test.pretestRequired",
        }), 403

    lock_student(student_id)
    prog = active_main_progress(student_id) or start_main_progress(student_id)
    answered = answered_question_ids(student_id, "main", prog.test_session)
    meta = {
        "test_session": prog.test_session,
        "answered": len(answered),
        "total": prog.total_questions or MAIN_TEST_TOTAL,
    }

    if len(answered) >= meta["total"]:
        prog.status = "done"
        prog.current_question_id = None
        db.session.commit()
        return jsonify({"finished": True, **meta})

    # pokračovanie: otázka, ktorá už bola zobrazená, ale ešte nie je zodpovedaná
    question = get_question(prog.current_question_id) if prog.current_question_id else None
    if question is None or question.id in answered:
        question = build_selector(student_id, prog.test_session, excluded_ids=answered).select()
        if question is None:
            db.session.rollback()
            return jsonify({"error": L("Žiadne ďalšie otázky", "No more questions")}), 404
        prog.current_question_id = question.id

    payload = question_payload(question, **meta)
    db.session.commit()
    return jsonify(payload)


# ============================================================
# VYHODNOTENIE ODPOVEDE (predtest aj hlavný test)
# ============================================================
def _check_turn(student_id, test_type, question_id):
    """(turn, chybová odpoveď | None): je táto otázka práve na rade?"""
    turn = get_turn(student_id, test_type)
    status = turn.status_of(question_id)
    if status == "answered":
        row = (StudentAnswer.query
               .filter_by(student_id=student_id, question_id=question_id, test_type=test_type)
               .filter(StudentAnswer.test_session == turn.test_session)
               .order_by(StudentAnswer.id.desc()).first())
        # odpoveď už je uložená (dvojklik, obnovenie, druhá karta) - nezapisuj znova
        body = {"correct": bool(row and row.is_correct), "final": True, "already_answered": True}
        if row and not row.is_correct:
            body.update(show_solution=True, solution_code=get_question(question_id).output)
        return turn, jsonify(body)
    if status == "not_current":
        return turn, (jsonify({
            "error": L("Táto otázka teraz nie je na rade.", "This question is not up next."),
            "expected_question_id": turn.expected_question_id,
        }), 409)
    return turn, None


@api_bp.route("/test/answer", methods=["POST"])
@login_required
def evaluate_answer():
    student_id = current_user.id
    data = request.get_json(silent=True) or {}
    test_type = data.get("test_type", "main")
    code = data.get("code") or ""
    try:
        question_id = int(data.get("question_id"))
    except (TypeError, ValueError):
        return jsonify({"error": "Missing question ID"}), 400
    if test_type not in ("predtest", "main"):
        return jsonify({"error": L("Neplatný typ testu", "Invalid test type")}), 400
    if test_type == "main":
        blocked = _tests_disabled()
        if blocked:
            return blocked

    question = get_question(question_id)
    if question is None:
        return jsonify({"error": L("Otázka neexistuje", "The question does not exist")}), 404
    category, solution_code = question.category, question.output

    _, error = _check_turn(student_id, test_type, question_id)
    if error:
        return error

    # Úloha, v ktorej je zadanie rovnaké ako riešenie (napr. len `print(...)`), nemá čo
    # dopĺňať - nezmenený kód je platná odpoveď (inak by na nej študent uviazol).
    starter_code = extract_starter_code(solution_code).strip()
    nothing_to_complete = starter_code == solution_code.strip()
    if not code.strip() or (code.strip() == starter_code and not nothing_to_complete):
        return jsonify({
            "correct": False, "counted": False,
            "message": L("Nezadal si žiadny kód. Skús niečo napísať a odoslať odpoveď.", "You did not enter any code. Write something and submit your answer.")
        })

    # Kontrola originality: podozrivé písanie -> študent najprv potvrdí, čia je to práca
    # (kód sa dovtedy nespustí a odoslanie sa nezapočíta). Pozri services/integrity.py.
    verdict, integrity_record = integrity_check.check(code, data.get("integrity"))
    if verdict == "confirm":
        return jsonify(integrity_check.confirm_response(integrity_record))

    # Beh kódu môže trvať sekundy -> DB spojenie sa medzitým vráti do poolu
    # (inak by pri veľa študentoch naraz došli spojenia).
    db.session.rollback()
    try:
        expected_out, expected_error = expected_output(question_id, solution_code)
        student_out, _ = capture_output(code)
    except RunnerUnavailable as e:
        # nie je to chyba študenta - nič sa nezapisuje, môže to skúsiť znova
        return jsonify({"correct": False, "message": f"{e}"}), 503

    # --- zápis: serializovaný per študent, stav sa overí znova pod zámkom ---
    lock_student(student_id)
    turn, error = _check_turn(student_id, test_type, question_id)
    if error:
        return error

    if expected_error:
        # chyba referenčného riešenia nie je chyba študenta: otázka sa uzavrie bez opravy
        _record_final(student_id, turn, question_id, category, code, correct=False,
                      integrity=(verdict, integrity_record))
        return jsonify({
            "correct": False, "final": True, "counted": True, "student_output": student_out,
            "message": L("Interná chyba v hodnotení otázky", "Internal error while grading the question") + f": {expected_error}",
        })

    correct = compare_outputs(student_out, expected_out)
    flow = QuestionFlow(get_retries_used(student_id, test_type, turn.test_session, question_id))
    flow.correct() if correct else flow.wrong()

    if flow.state == "retry":
        set_retries_used(student_id, test_type, turn.test_session, question_id, flow.retries_used)
        if verdict == "flagged":
            db.session.flush()      # riadok opráv musí existovať, aby sa doň zapísalo
            add_pending_integrity(student_id, test_type, turn.test_session, question_id, integrity_record)
        db.session.commit()
        return jsonify({
            "correct": False, "counted": True,
            "message": L("Výstup nie je správny. Skús to ešte raz opraviť!", "The output is not correct. Try to fix it once more!"),
            "student_output": student_out,
        })

    _record_final(student_id, turn, question_id, category, code, correct,
                  integrity=(verdict, integrity_record))
    response = {"correct": correct, "final": True, "counted": True, "student_output": student_out}
    if not correct:
        response.update(show_solution=True, solution_code=solution_code)
    return jsonify(response)


def _record_final(student_id, turn, question_id, category, code, correct, integrity=None):
    """
    Jediné miesto, kde sa zapíše výsledok otázky: StudentAnswer + súhrn
    (a posun progresu hlavného testu) a výsledok sa odovzdá selektoru.
    Volá sa pod zámkom študenta; všetko sa zapíše jedným commitom.

    `integrity` = (verdikt, záznam) kontroly originality posledného odoslania. Red flag
    dostane odpoveď, ak bolo podozrivé hociktoré odoslanie tejto otázky (aj počas opráv).
    """
    verdict, record = integrity or ("ok", None)
    flagged = pending_integrity(student_id, turn.test_type, turn.test_session, question_id)
    if verdict == "flagged":
        flagged.append(record)
    integrity_data = {"metrics": (record or {}).get("metrics"), "flagged": flagged}

    update_summary(student_id, turn.test_type, turn.test_session, category, correct)
    db.session.add(StudentAnswer(
        student_id=student_id, question_id=question_id, answer_code=code,
        category=category, is_correct=correct,
        test_type=turn.test_type, test_session=turn.test_session,
        integrity_json=integrity_check.dumps(integrity_data),
        integrity_flag=bool(flagged),
    ))
    if turn.progress is not None:
        turn.progress.current_question_id = None

    if turn.test_type == "main":
        # zlyhanie selektora (súbor, ...) nesmie stratiť odpoveď študenta
        try:
            update_selector(student_id, turn.test_session, question_id, category, correct)
        except Exception:
            current_app.logger.exception("Aktualizácia selektora zlyhala")
    db.session.commit()


def update_summary(student_id, test_type, test_session, category, is_correct):
    if test_type == "predtest":
        return

    summary = TestSummary.query.filter_by(
        student_id=student_id, test_type=test_type,
        test_session=test_session, category=category,
    ).first()
    if not summary:
        summary = TestSummary(
            student_id=student_id, test_type=test_type, test_session=test_session,
            category=category, total_answers=0, correct_answers=0, incorrect_answers=0,
        )
        db.session.add(summary)

    summary.total_answers = (summary.total_answers or 0) + 1
    if is_correct:
        summary.correct_answers = (summary.correct_answers or 0) + 1
    else:
        summary.incorrect_answers = (summary.incorrect_answers or 0) + 1


@api_bp.route("/test/analysis", methods=["POST"])
@login_required
def test_analysis():
    student_id = current_user.id
    blocked = _tests_disabled()
    if blocked:
        return blocked
    data = request.get_json(silent=True) or {}
    test_session = data.get("test_session")
    if not test_session:
        # bez zadanej session: posledný test študenta
        last = (TestProgress.query
                .filter_by(student_id=student_id, test_type="main")
                .order_by(TestProgress.id.desc()).first())
        test_session = last.test_session if last else None
    if not test_session:
        return jsonify({"error": "Missing test_session"}), 400

    total_questions, correct_answers = db.session.query(
        func.count(StudentAnswer.id),
        func.coalesce(func.sum(case((StudentAnswer.is_correct.is_(True), 1), else_=0)), 0),
    ).filter(
        StudentAnswer.student_id == student_id,
        StudentAnswer.test_type == "main",
        StudentAnswer.test_session == test_session,
    ).one()
    if not total_questions:
        return jsonify({"error": "No answers found"}), 404

    student_accuracy = round(correct_answers / total_questions * 100, 1)

    # Percentil: aký podiel študentov má horší celkový výsledok v hlavných testoch
    # (jedna agregačná query namiesto prechádzania všetkých odpovedí všetkých študentov).
    accuracies = [
        float(row[0]) for row in db.session.query(
            func.avg(case((StudentAnswer.is_correct.is_(True), 1.0), else_=0.0))
        ).filter(StudentAnswer.test_type == "main").group_by(StudentAnswer.student_id)
    ]
    below = sum(1 for acc in accuracies if acc < student_accuracy / 100)
    percentile = round(below / len(accuracies) * 100, 1) if accuracies else 0.0

    return jsonify({
        "correct_answers": int(correct_answers),
        "total_questions": total_questions,
        "student_accuracy": student_accuracy,
        "percentile_rank": percentile,
    })


# ============================================================
# DOTAZNÍK (zverejňuje ho admin) a FEEDBACK FORMULÁR (dostupný vždy)
# ============================================================
FEEDBACK_CATEGORIES = ("bug", "idea", "praise", "other")
FEEDBACK_MESSAGE_MAX = 2000
FEEDBACK_MESSAGE_MIN = 3
FEEDBACK_HOURLY_LIMIT = 10          # ochrana pred zahltením


def _questionnaire_closed_response():
    return jsonify({
        "error": L("Dotazník momentálne nie je zverejnený.", "The questionnaire is not published at the moment."),
        "error_key": "fb.notPublished",
        "published": False,
    }), 403


@api_bp.route("/feedback/status", methods=["GET"])
@login_required
def feedback_status():
    """Stav dotazníka pre UI (sidebar, dashboard, stránka dotazníka)."""
    done = FeedbackResponse.query.filter_by(student_id=current_user.id).first() is not None
    return jsonify({
        "questionnaire_published": questionnaire_published(),
        "questionnaire_done": done,
    })


@api_bp.route("/feedback/questions", methods=["GET"])
@login_required
def feedback_questions():
    """Aktívne otázky dotazníka (len ak ho admin zverejnil)."""
    if not questionnaire_published():
        return _questionnaire_closed_response()
    qs = FeedbackQuestion.query.filter_by(active=True).order_by(
        FeedbackQuestion.position, FeedbackQuestion.id
    ).all()
    out = []
    for q in qs:
        try:
            opts = json.loads(q.options_json) if q.options_json else []
        except Exception:
            opts = []
        out.append({
            "qkey": q.qkey,
            "label_sk": q.label_sk,
            "label_en": q.label_en,
            "qtype": q.qtype,
            "options": opts,
            "required": q.required,
        })
    return jsonify({"questions": out})


@api_bp.route("/feedback", methods=["POST"])
@login_required
def feedback():
    if not questionnaire_published():
        return _questionnaire_closed_response()
    student_id = current_user.id
    answers = (request.get_json(silent=True) or {}).get("answers") or {}
    if not isinstance(answers, dict):
        return jsonify({"error": L("Neplatné odpovede.", "Invalid answers.")}), 400

    # ukladajú sa len odpovede na existujúce aktívne otázky (klient nevie vkladať cudzie kľúče)
    valid_keys = {q.qkey for q in FeedbackQuestion.query.filter_by(active=True)}
    existing = {r.qkey: r for r in FeedbackResponse.query.filter_by(student_id=student_id)}
    updated = False
    for qkey, value in answers.items():
        if qkey not in valid_keys:
            continue
        value = str(value) if value is not None else None
        if qkey in existing:
            existing[qkey].value = value
            updated = True
        else:
            db.session.add(FeedbackResponse(student_id=student_id, qkey=qkey, value=value))
    db.session.commit()

    msg = L("Odpovede boli aktualizované. Ďakujeme!", "Your answers were updated. Thank you!") if updated else L("Ďakujeme za vyplnenie dotazníka!", "Thank you for filling in the questionnaire!")
    return jsonify({"message": msg, "updated": updated})


@api_bp.route("/feedback/get", methods=["POST"])
@login_required
def get_feedback():
    if not questionnaire_published():
        return _questionnaire_closed_response()
    responses = FeedbackResponse.query.filter_by(student_id=current_user.id).all()
    if not responses:
        return jsonify({"submitted": False, "feedback": {}})
    return jsonify({"submitted": True, "feedback": {r.qkey: r.value for r in responses}})


@api_bp.route("/feedback/check", methods=["POST"])
@login_required
def check_feedback_submitted():
    existing = FeedbackResponse.query.filter_by(student_id=current_user.id).first()
    return jsonify({"submitted": existing is not None})


@api_bp.route("/feedback/message", methods=["POST"])
@login_required
def send_feedback_message():
    """Feedback formulár - dostupný vždy, nezávisle od zverejnenia dotazníka."""
    data = request.get_json(silent=True) or {}
    message = (data.get("message") or "").strip()
    category = data.get("category") or "other"
    if category not in FEEDBACK_CATEGORIES:
        category = "other"
    rating = data.get("rating")
    if rating is not None:
        # bool je podtrieda int, ale True/False nie je platné hodnotenie
        if isinstance(rating, bool) or not isinstance(rating, int) or not 1 <= rating <= 5:
            return jsonify({"error": L("Hodnotenie musí byť 1 až 5.", "The rating must be 1 to 5."), "error_key": "ff.badRating"}), 400
    if len(message) < FEEDBACK_MESSAGE_MIN:
        return jsonify({"error": L("Napíš aspoň pár slov.", "Write at least a few words."), "error_key": "ff.tooShort"}), 400
    if len(message) > FEEDBACK_MESSAGE_MAX:
        return jsonify({"error": L(f"Správa môže mať najviac {FEEDBACK_MESSAGE_MAX} znakov.", f"The message can have at most {FEEDBACK_MESSAGE_MAX} characters."),
                        "error_key": "ff.tooLong"}), 400

    since = datetime.now(timezone.utc) - timedelta(hours=1)
    recent = FeedbackMessage.query.filter(
        FeedbackMessage.student_id == current_user.id, FeedbackMessage.created_at >= since
    ).count()
    if recent >= FEEDBACK_HOURLY_LIMIT:
        return jsonify({"error": L("Príliš veľa správ za hodinu. Skús to neskôr.", "Too many messages in an hour. Try again later."),
                        "error_key": "ff.rateLimited"}), 429

    entry = FeedbackMessage(student_id=current_user.id, category=category, rating=rating, message=message)
    db.session.add(entry)
    db.session.commit()
    _notify_feedback_by_email(entry, current_user)
    return jsonify({"message": L("Ďakujeme za spätnú väzbu!", "Thank you for your feedback!")}), 201


# ------------------------------------------------------------
# E-mailová notifikácia o novej správe z feedback formulára
# ------------------------------------------------------------
FEEDBACK_CATEGORY_LABELS = {
    "bug": "Chyba", "idea": "Nápad na zlepšenie", "praise": "Pochvala", "other": "Iné",
}


def _one_line(text):
    """Text do hlavičky e-mailu: bez zalomení (ochrana pred vkladaním hlavičiek)."""
    return " ".join(str(text).split())


def _notify_feedback_by_email(entry, student):
    """
    Pošle správu na FEEDBACK_NOTIFY_EMAIL (predvolene adaptpy.tuke@gmail.com).
    Správa je už uložená v DB, takže zlyhanie e-mailu ju nestratí ani nezhodí
    request (send_email beží na pozadí a výnimky nevyhadzuje).
    """
    to_email = os.getenv("FEEDBACK_NOTIFY_EMAIL", "adaptpy.tuke@gmail.com").strip()
    if not to_email:
        return
    try:
        category = FEEDBACK_CATEGORY_LABELS.get(entry.category, "Iné")
        full_name = f"{student.name} {student.surname}".strip()
        when = entry.created_at.strftime("%d.%m.%Y %H:%M UTC") if entry.created_at else ""
        rating_text = f"{'★' * entry.rating}{'☆' * (5 - entry.rating)} ({entry.rating}/5)" if entry.rating else "bez hodnotenia"
        subject = _one_line(f"[AdaptPy] Spätná väzba - {category} - {student.login}")

        text = (
            f"Nová správa z feedback formulára AdaptPy\n"
            f"{'=' * 44}\n"
            f"Typ:        {category}\n"
            f"Hodnotenie: {rating_text}\n"
            f"Od:         {full_name}\n"
            f"ID študenta: {student.id}\n"
            f"Login:      {student.login}\n"
            f"E-mail:     {student.email}\n"
            f"Čas:        {when}\n"
            f"ID správy:  {entry.id}\n\n"
            f"Správa:\n{entry.message}\n"
        )
        e = html.escape
        html_body = (
            "<h3>Nová správa z feedback formulára AdaptPy</h3>"
            "<table cellpadding='4'>"
            f"<tr><td><b>Typ</b></td><td>{e(category)}</td></tr>"
            f"<tr><td><b>Hodnotenie</b></td><td>{e(rating_text)}</td></tr>"
            f"<tr><td><b>Od</b></td><td>{e(full_name)}</td></tr>"
            f"<tr><td><b>ID študenta</b></td><td>{student.id}</td></tr>"
            f"<tr><td><b>Login</b></td><td>{e(student.login)}</td></tr>"
            f"<tr><td><b>E-mail</b></td><td>{e(student.email)}</td></tr>"
            f"<tr><td><b>Čas</b></td><td>{e(when)}</td></tr>"
            f"<tr><td><b>ID správy</b></td><td>{entry.id}</td></tr>"
            "</table>"
            f"<p><b>Správa:</b></p><blockquote style='white-space:pre-wrap'>{e(entry.message)}</blockquote>"
        )
        # Reply-To = e-mail študenta, aby sa dalo odpovedať priamo z Gmailu
        send_email(to_email, subject, text, html_body, reply_to=_one_line(student.email))
    except Exception:
        current_app.logger.exception("Notifikácia o spätnej väzbe sa nepodarila (správa je uložená)")
