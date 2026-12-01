# ============================================================
# AdaptPy - model znalostí študenta (štatistiky, dashboard, zahriatie POMDP).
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
#   - vývoj znalostí: po každom výsledku odhad zvládnutia každej kategórie tým istým
#     Bayesovským modelom, aký používa POMDP pri výbere úloh (Beta(alpha, beta),
#     zabúdanie 0,95 -> odhad odráža skôr posledné výsledky ako celú históriu),
#   - história pre zahriatie POMDP (kategória, výsledok) v časovom poradí.
# ============================================================
from datetime import datetime

from algorithms.pomdp import BayesianTutorPolicy
from models import db, Question, StudentAnswer
from models_ulohy import TaskAssignment
from taxonomy import CATEGORIES, SUBCATEGORIES

HINT_CREDIT = (1.0, 0.75, 0.5, 0.25)   # hodnotenie vyriešenej úlohy podľa počtu nápoved
OVERALL = "__overall__"                 # pseudo-kategória pre celkový odhad


def hint_credit(hints_used):
    """Hodnotenie vyriešenej úlohy (0-1) podľa počtu použitých nápoved."""
    return HINT_CREDIT[max(0, min(int(hints_used or 0), len(HINT_CREDIT) - 1))]


def _naive(dt):
    return dt.replace(tzinfo=None) if dt is not None and dt.tzinfo else dt


def evidence(student_id):
    """
    Všetky uzavreté výsledky študenta v časovom poradí:
    [{at, source, question_id, category, subcategory, result (0-1), hints}].
    source: "predtest" | "main" | "task". Odpovede spred zavedenia času (answered_at NULL)
    idú na začiatok v poradí, v akom vznikli.
    """
    items = []
    answers = (db.session.query(StudentAnswer.id, StudentAnswer.answered_at, StudentAnswer.test_type,
                                StudentAnswer.question_id, StudentAnswer.is_correct,
                                Question.category, Question.subcategory)
               .join(Question, Question.id == StudentAnswer.question_id)
               .filter(StudentAnswer.student_id == student_id))
    for aid, at, test_type, qid, ok, cat, sub in answers:
        items.append({"order": (0, aid), "at": _naive(at), "source": test_type or "main",
                      "question_id": qid, "category": cat, "subcategory": sub,
                      "result": 1.0 if ok else 0.0, "hints": None})

    tasks = (db.session.query(TaskAssignment.id, TaskAssignment.finished_at, TaskAssignment.status,
                              TaskAssignment.hints_used, TaskAssignment.question_id,
                              Question.category, Question.subcategory)
             .join(Question, Question.id == TaskAssignment.question_id)
             .filter(TaskAssignment.student_id == student_id,
                     TaskAssignment.status.in_(("solved", "failed"))))
    for tid, at, status, hints, qid, cat, sub in tasks:
        items.append({"order": (1, tid), "at": _naive(at), "source": "task",
                      "question_id": qid, "category": cat, "subcategory": sub,
                      "result": hint_credit(hints) if status == "solved" else 0.0, "hints": hints or 0})

    items = [i for i in items if i["category"] in SUBCATEGORIES]
    items.sort(key=lambda i: (i["at"] is not None, i["at"] or datetime.min, i["order"]))
    for item in items:
        del item["order"]
    return items


def pomdp_history(student_id):
    """[(kategória, výsledok 0-1)] na zahriatie POMDP - rovnaké poradie aj váhy ako v štatistikách."""
    return [(i["category"], i["result"]) for i in evidence(student_id)]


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
# Vývoj znalostí (rovnaký Bayesovský model ako POMDP)
# ------------------------------------------------------------
def _estimate(policy, category):
    perf = policy.category_performance[category]
    return round(100 * perf["alpha"] / (perf["alpha"] + perf["beta"]))


def _replay(items):
    """Prehrá výsledky cez politiku POMDP; vráti (časová os, politika po poslednom výsledku)."""
    policy = BayesianTutorPolicy(list(CATEGORIES) + [OVERALL])
    timeline = []
    for n, item in enumerate(items, start=1):
        policy.update_performance(item["category"], item["result"] >= 1.0, weight=item["result"])
        policy.update_performance(OVERALL, item["result"] >= 1.0, weight=item["result"])
        timeline.append({
            "n": n,
            "at": item["at"].isoformat() + "Z" if item["at"] else None,
            "source": item["source"],
            "category": item["category"],
            "subcategory": item["subcategory"],
            "result": round(item["result"], 2),
            "overall": _estimate(policy, OVERALL),
            "estimates": {c: _estimate(policy, c) for c in CATEGORIES},
        })
    policy.categories = list(CATEGORIES)     # slabé kategórie len z taxonómie (bez OVERALL)
    return timeline, policy


def knowledge_report(student_id):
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

    timeline, policy = _replay(items)
    weak = set(policy.identify_weak_categories())
    counts = _question_counts()

    categories = []
    for cat in CATEGORIES:
        sub_rows = [
            {"subcategory": sub, "available": counts.get((cat, sub), 0), **_public(subs[cat][sub])}
            for sub in SUBCATEGORIES[cat]
            # podkategórie bez úloh v datasete (napr. Rekurzia) sa nezobrazujú
            if counts.get((cat, sub), 0) or subs[cat][sub]["items"]
        ]
        categories.append({
            "category": cat,
            "available": sum(n for (c, _), n in counts.items() if c == cat),
            **_public(cats[cat]),
            "estimate": _estimate(policy, cat),
            # slabá = pod hranicou POMDP (0,6); bez výsledkov ju neoznačujeme
            "weak": cat in weak and cats[cat]["items"] > 0,
            "subcategories": sub_rows,
        })

    return {
        "overall": {**_public(overall), "estimate": _estimate(policy, OVERALL) if items else None},
        "categories": categories,
        "timeline": timeline,
        "weak_threshold": round(100 * policy.weak_threshold),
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
