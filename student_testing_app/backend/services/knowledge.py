# ============================================================
# AdaptPy - štatistiky znalostí študenta (stránka Štatistika, dashboard).
#
# Dôkaz o znalosti = každý uzavretý výsledok študenta:
#   - odpoveď z predtestu alebo testu (StudentAnswer):  správne 1 / nesprávne 0,
#   - ukončená úloha (TaskAssignment solved/failed):    hodnotenie podľa nápoved
#     (HINT_CREDIT: 1 / 0,75 / 0,5 / 0,25), nevyriešená 0.
# Kategória a podkategória sa berú z otázky (questions), teda vždy podľa aktuálnej
# taxonómie. Výsledky k otázkam mimo taxonómie (vyradené z datasetu) sa nezapočítajú.
#
# Z dôkazov sa počíta:
#   - úspešnosť po kategóriách a podkategóriách (priemer výsledkov),
#   - odhad zvládnutia a jeho vývoj v čase: model študenta (services/student_model.py),
#     ten istý, z ktorého POMDP vyberá úlohy a počíta odmenu (BKT po konceptoch).
# ============================================================
from datetime import datetime

from algorithms.student_model import StudentModel
from models import db, Question, StudentAnswer
from models_ulohy import TaskAssignment
from taxonomy import CATEGORIES, SUBCATEGORIES, TAXONOMY

HINT_CREDIT = (1.0, 0.75, 0.5, 0.25)   # hodnotenie vyriešenej úlohy podľa počtu nápoved


def hint_credit(hints_used):
    """Hodnotenie vyriešenej úlohy (0-1) podľa počtu použitých nápoved."""
    return HINT_CREDIT[max(0, min(int(hints_used or 0), len(HINT_CREDIT) - 1))]


def _naive(dt):
    return dt.replace(tzinfo=None) if dt is not None and dt.tzinfo else dt


def evidence(student_id):
    """
    Všetky uzavreté výsledky študenta v časovom poradí:
    [{at, source, question_id, category, subcategory, result (0-1), hints, ref, concepts, ...}].
    `result` je úspešnosť pre štatistiky (správne / hodnotenie za nápovedy); silu dôkazu pre model
    študenta (aj pokusy, chyby, originalita) počíta services/student_model.py.
    source: "predtest" | "main" | "task". Odpovede spred zavedenia času (answered_at NULL)
    idú na začiatok v poradí, v akom vznikli.
    """
    items = []
    answers = (db.session.query(StudentAnswer.id, StudentAnswer.answered_at, StudentAnswer.test_type,
                                StudentAnswer.test_session, StudentAnswer.question_id, StudentAnswer.is_correct,
                                StudentAnswer.integrity_flag, StudentAnswer.flag_dismissed,
                                Question.category, Question.subcategory, Question.concepts)
               .join(Question, Question.id == StudentAnswer.question_id)
               .filter(StudentAnswer.student_id == student_id))
    for aid, at, test_type, session, qid, ok, flag, dismissed, cat, sub, concepts in answers:
        items.append({"order": (0, aid), "at": _naive(at), "source": test_type or "main",
                      "question_id": qid, "category": cat, "subcategory": sub,
                      "result": 1.0 if ok else 0.0, "hints": None,
                      # pre model študenta (services/student_model.py)
                      "ref": ("answer", aid), "test_session": session, "correct": bool(ok),
                      "concepts": concepts, "flagged": bool(flag) and not dismissed})

    tasks = (db.session.query(TaskAssignment.id, TaskAssignment.finished_at, TaskAssignment.status,
                              TaskAssignment.hints_used, TaskAssignment.question_id,
                              TaskAssignment.solved_on_attempt, TaskAssignment.attempts_used,
                              TaskAssignment.assigned_at, TaskAssignment.gave_up,
                              Question.category, Question.subcategory, Question.concepts)
             .join(Question, Question.id == TaskAssignment.question_id)
             .filter(TaskAssignment.student_id == student_id,
                     TaskAssignment.status.in_(("solved", "failed"))))
    for tid, at, status, hints, qid, solved_on, attempts, assigned, gave_up, cat, sub, concepts in tasks:
        items.append({"order": (1, tid), "at": _naive(at), "source": "task",
                      "question_id": qid, "category": cat, "subcategory": sub,
                      "result": hint_credit(hints) if status == "solved" else 0.0, "hints": hints or 0,
                      "ref": ("task", tid), "solved": status == "solved",
                      "attempt": solved_on or attempts or 1, "concepts": concepts, "flagged": False,
                      "assigned_at": _naive(assigned), "gave_up": bool(gave_up)})

    items = [i for i in items if i["category"] in SUBCATEGORIES]
    items.sort(key=lambda i: (i["at"] is not None, i["at"] or datetime.min, i["order"]))
    for item in items:
        del item["order"]
    return items


# ------------------------------------------------------------
# Úspešnosť po kategóriách a podkategóriách
# ------------------------------------------------------------
def _bucket():
    return {"items": 0, "score": 0.0,
            "pretest_total": 0, "pretest_correct": 0,
            "test_total": 0, "test_correct": 0,
            "tasks_total": 0, "tasks_solved": 0, "tasks_score": 0.0}


def _add(bucket, item):
    bucket["items"] += 1
    bucket["score"] += item["result"]
    if item["source"] == "task":
        bucket["tasks_total"] += 1
        bucket["tasks_solved"] += 1 if item["result"] > 0 else 0
        bucket["tasks_score"] += item["result"]
    else:
        key = "pretest" if item["source"] == "predtest" else "test"
        bucket[f"{key}_total"] += 1
        bucket[f"{key}_correct"] += int(item["result"])


def _percent(score, total):
    return round(100 * score / total) if total else None


def _public(bucket):
    return {
        "items": bucket["items"],
        "percent": _percent(bucket["score"], bucket["items"]),
        "pretest": {"total": bucket["pretest_total"], "correct": bucket["pretest_correct"]},
        "test": {"total": bucket["test_total"], "correct": bucket["test_correct"]},
        "tasks": {"total": bucket["tasks_total"], "solved": bucket["tasks_solved"],
                  "score_percent": _percent(bucket["tasks_score"], bucket["tasks_total"])},
    }


def _question_counts():
    """{(kategória, podkategória): počet aktívnych otázok} - ktoré podkategórie majú úlohy."""
    rows = (db.session.query(Question.category, Question.subcategory, db.func.count(Question.id))
            .filter(Question.active.is_(True))
            .group_by(Question.category, Question.subcategory))
    return {(cat, sub): int(n) for cat, sub, n in rows}


# ------------------------------------------------------------
# Odhad zvládnutia a jeho vývoj (model študenta)
# ------------------------------------------------------------
def _pct(value):
    return round(100 * value)


def _replay(student_id, items, now=None):
    """Prehrá výsledky cez model študenta; vráti (časová os, model posunutý na `now`)."""
    from services import student_model           # tu: student_model importuje tento modul
    model = StudentModel(TAXONOMY, student_model.current_params())
    timeline = []
    for n, (item, obs) in enumerate(zip(items, student_model.observations(student_id, items=items)), start=1):
        update = model.observe(obs)
        main = update.kcs[0] if update.kcs and update.kcs[0].role == "main" else None
        timeline.append({
            "n": n,
            "at": item["at"].isoformat() + "Z" if item["at"] else None,
            "source": item["source"],
            "category": item["category"],
            "subcategory": item["subcategory"],
            "result": round(item["result"], 2),
            "evidence": round(obs.result, 2),
            # odmena POMDP (len úlohy) = zmena modelu v p. b.; odhad konceptu pred a po
            "reward": round(update.reward, 1) if item["source"] == "task" else None,
            "concept_before": _pct(main.before) if main else None,
            "concept_after": _pct(main.after) if main else None,
            "overall": _pct(model.overall()),
            "estimates": {c: _pct(model.category_mastery(c)) for c in CATEGORIES},
        })
    model.advance(now or student_model.utcnow())     # zabúdanie od posledného precvičenia
    return timeline, model


def knowledge_report(student_id, now=None):
    """Všetko pre stránku Štatistika: celkovo, kategórie s podkategóriami, vývoj v čase."""
    items = evidence(student_id)
    overall = _bucket()
    cats = {c: _bucket() for c in CATEGORIES}
    subs = {c: {s: _bucket() for s in SUBCATEGORIES[c]} for c in CATEGORIES}
    for item in items:
        _add(overall, item)
        _add(cats[item["category"]], item)
        if item["subcategory"] in subs[item["category"]]:
            _add(subs[item["category"]][item["subcategory"]], item)

    timeline, model = _replay(student_id, items, now)
    counts = _question_counts()
    threshold = model.params.weak_threshold

    categories = []
    for cat in CATEGORIES:
        sub_rows = [
            {"subcategory": sub, "available": counts.get((cat, sub), 0), **_public(subs[cat][sub]),
             # odhad zvládnutia konceptu modelom (aj neskúšaného - z priemeru kategórie)
             "mastery": _pct(model.mastery(sub)), "observed": model.observed(sub),
             "stagnation": model.stagnating(sub), "review": model.needs_review(sub)}
            # všetky podkategórie taxonómie - aj bez úloh v datasete (pri Úlohách sa vygenerujú)
            for sub in SUBCATEGORIES[cat]
        ]
        categories.append({
            "category": cat,
            "available": sum(n for (c, _), n in counts.items() if c == cat),
            **_public(cats[cat]),
            "estimate": _pct(model.category_mastery(cat)),
            # slabá = odhad pod hranicou (0,6); bez výsledkov ju neoznačujeme
            "weak": model.category_mastery(cat) < threshold and cats[cat]["items"] > 0,
            "subcategories": sub_rows,
        })

    rewards = model.task_rewards()
    return {
        "overall": {**_public(overall), "estimate": _pct(model.overall()) if items else None},
        "categories": categories,
        "timeline": timeline,
        "weak_threshold": round(100 * threshold),
        "rewards": {"count": len(rewards), "total": round(sum(rewards), 1)},
    }


def topic_mastery(student_id):
    """
    Zvládnutie kategórií v % pre dashboard (a AI asistenta): priemer výsledkov
    z predtestu, testov a úloh. `percent` je None, kým o kategórii nie je žiadny výsledok.
    """
    totals = {c: [0, 0.0] for c in CATEGORIES}
    for item in evidence(student_id):
        totals[item["category"]][0] += 1
        totals[item["category"]][1] += item["result"]
    return [{"category": c, "answered": n, "percent": _percent(score, n)}
            for c, (n, score) in totals.items()]
