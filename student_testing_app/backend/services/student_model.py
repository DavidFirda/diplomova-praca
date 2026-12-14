# ============================================================
# AdaptPy - MODEL ŠTUDENTA nad databázou.
#
# Model (algorithms/student_model.py) sa nikam neukladá: pri každom použití sa
# prepočíta prehratím všetkých uzavretých výsledkov študenta v časovom poradí.
# Zdroje (denník, nič sa neprepisuje):
#   predtest / test   student_answers + answer_attempts (oprava)
#   úlohy             task_assignments (pokusy, nápovedy, Neviem, časy)
#                     task_attempts (typ chyby, originalita, istota, čas a kód pokusu)
#                     task_events (nápovedy, správy s asistentom, typ pomoci, žiadosti o riešenie)
#                     assistant_messages (zásahy strážcu do odpovedí asistenta)
#   obťažnosť úloh    výsledky všetkých ostatných študentov (bez vlastných)
#   parametre         data/student_model_params.json (flask student-model-fit), inak predvolené
# Vďaka tomu sa nikdy nerozíde s logom a po zmene parametrov sa prepočíta celá história.
#
# Kto ho používa:
#   - POMDP v Úlohách (algorithms/pomdp_task_selector.py) - belief a odmena,
#   - task_flow.apply_pomdp - odmena za skončenú úlohu (= zmena modelu),
#   - task_selection - podkategória z ťahu POMDP a obťažnosť úlohy,
#   - knowledge.knowledge_report - štatistiky a graf vývoja,
#   - ai/context + ai/service - profil študenta a typ pomoci pre AI asistenta,
#   - admin (/api/admin/ulohy/...) - celý stav modelu.
# ============================================================
import json
import math
import os
from collections import defaultdict
from dataclasses import dataclass, replace
from datetime import datetime, timezone

from algorithms.pomdp_task_selector import POMDPTaskSelector
from algorithms.student_model import (
    DEFAULT_PARAMS, Observation, StudentModel, answer_evidence, behavior_features,
    item_difficulty, task_evidence,
)
from models import db, AnswerAttempt, Question, StudentAnswer
from models_ai import AssistantConversation, AssistantMessage
from models_ulohy import TaskAssignment, TaskAttempt, TaskEvent
from services import knowledge, mistakes as mistake_types
from taxonomy import CATEGORIES, CATEGORY_OF, TAXONOMY, label

# typy chýb, ktoré nič nehovoria o koncepte (rovnaký kód, nespustený)
IGNORED_MISTAKES = {"rovnaky_vystup", "nespustene"}
PARAMS_FILE = os.environ.get("STUDENT_MODEL_PARAMS", "data/student_model_params.json")
FIT_KEYS = ("p_init", "learn", "guess", "slip")


@dataclass
class Built:
    model: StudentModel
    updates: list            # [Update] v poradí výsledkov

    def update_for(self, ref):
        """Update pre ("task", id) / ("answer", id) alebo None."""
        return next((u for u in reversed(self.updates) if u.obs.ref == ref), None)


def _naive(dt):
    return dt.replace(tzinfo=None) if dt is not None and dt.tzinfo else dt


def utcnow():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def split_concepts(text):
    return tuple(c.strip() for c in (text or "").split("|") if c.strip())


# ------------------------------------------------------------
# Parametre (predvolené alebo dopasované z dát)
# ------------------------------------------------------------
_params_cache = {"mtime": None, "params": DEFAULT_PARAMS}


def current_params():
    """Params s parametrami BKT po kategóriách zo súboru (ak existuje), inak predvolené."""
    try:
        mtime = os.path.getmtime(PARAMS_FILE)
    except OSError:
        return DEFAULT_PARAMS
    if _params_cache["mtime"] != mtime:
        try:
            with open(PARAMS_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
            by_cat = {c: {k: float(v) for k, v in vals.items() if k in FIT_KEYS}
                      for c, vals in (data.get("categories") or {}).items() if c in CATEGORIES}
            _params_cache.update(mtime=mtime, params=replace(DEFAULT_PARAMS, by_category=by_cat))
        except (ValueError, OSError, AttributeError):
            _params_cache.update(mtime=mtime, params=DEFAULT_PARAMS)
    return _params_cache["params"]


# ------------------------------------------------------------
# Zber dát
# ------------------------------------------------------------
def _payload(text):
    try:
        return json.loads(text) if text else {}
    except ValueError:
        return {}


def _task_details(student_id, task_ids):
    """
    Podrobnosti úloh: {assignment_id: {mistakes, flagged, attempts[(čas, správne, kód)],
    confidence[(istota, správne)], hint_times, dialog}}.
    """
    info = {tid: {"mistakes": [], "flagged": False, "attempts": [], "confidence": [],
                  "hint_times": [], "messages": [], "solution_requests": 0, "guard_hits": 0,
                  "assistant_times": []}
            for tid in task_ids}
    if not task_ids:
        return info
    rows = (db.session.query(TaskAttempt.assignment_id, TaskAttempt.is_correct, TaskAttempt.mistake_type,
                             TaskAttempt.integrity_flag, TaskAttempt.flag_dismissed, TaskAttempt.created_at,
                             TaskAttempt.code, TaskAttempt.self_confidence)
            .filter(TaskAttempt.assignment_id.in_(task_ids))
            .order_by(TaskAttempt.assignment_id, TaskAttempt.attempt_no))
    for tid, ok, kind, flag, dismissed, at, code, conf in rows:
        d = info[tid]
        if not ok and kind and kind not in IGNORED_MISTAKES:
            d["mistakes"].append(kind)
        if ok and flag and not dismissed:
            d["flagged"] = True
        d["attempts"].append((_naive(at), bool(ok), code or ""))
        if conf in ("sure", "unsure"):
            d["confidence"].append((conf, bool(ok)))

    events = (db.session.query(TaskEvent.assignment_id, TaskEvent.event_type, TaskEvent.payload_json,
                               TaskEvent.created_at)
              .filter(TaskEvent.student_id == student_id, TaskEvent.assignment_id.in_(task_ids),
                      TaskEvent.event_type.in_(("hint_given", "agent_message", "solution_requested")))
              .order_by(TaskEvent.id))
    for tid, kind, payload, at in events:
        d = info[tid]
        if kind == "hint_given":
            d["hint_times"].append(_naive(at))
        elif kind == "solution_requested":
            d["solution_requests"] += 1
        else:
            d["messages"].append((_payload(payload), _naive(at)))

    guard = (db.session.query(AssistantConversation.assignment_id, db.func.sum(AssistantMessage.guard_hits))
             .join(AssistantMessage, AssistantMessage.conversation_id == AssistantConversation.id)
             .filter(AssistantConversation.student_id == student_id,
                     AssistantConversation.assignment_id.in_(task_ids),
                     AssistantMessage.role == "assistant")
             .group_by(AssistantConversation.assignment_id))
    for tid, hits in guard:
        info[tid]["guard_hits"] = int(hits or 0)
    return info


def _dialog(d, attempts):
    """Dialóg k úlohe: počty správ, typ pomoci (pedagogická akcia), angažovanosť po pomoci."""
    student = [p for p, _ in d["messages"] if p.get("role") == "student" and p.get("intent") != "open"]
    agent = [(p, at) for p, at in d["messages"] if p.get("role") == "agent"]
    actions = [p["pedagogical_action"] for p, _ in agent if p.get("pedagogical_action")]
    last_help = max((at for _, at in agent if at), default=None)
    engaged = None
    if last_help is not None:
        engaged = any(at and at > last_help for at, _, _ in attempts)
    return {
        "student_messages": len(student),
        "hint_requests": sum(1 for p in student if p.get("intent") == "hint"),
        "chat_messages": sum(1 for p in student if p.get("intent") not in ("hint",)),
        "solution_requests": d["solution_requests"],
        "assistant_messages": len(agent),
        "guard_hits": d["guard_hits"],
        "actions": actions,
        "engaged": engaged,
    }


def _item_stats(student_id, task_qids, answer_qids):
    """Obťažnosť úloh a otázok z výsledkov OSTATNÝCH študentov: {("task"|"answer", qid): δ}."""
    out = {}
    if task_qids:
        rows = (db.session.query(TaskAssignment.question_id, TaskAssignment.solved_on_attempt,
                                 TaskAssignment.hints_used)
                .filter(TaskAssignment.question_id.in_(task_qids), TaskAssignment.student_id != student_id,
                        TaskAssignment.status.in_(("solved", "failed"))))
        stats = defaultdict(lambda: [0, 0])
        for qid, solved_on, hints in rows:
            stats[qid][1] += 1
            stats[qid][0] += int(solved_on == 1 and not hints)
        for qid in task_qids:
            s, n = stats.get(qid, (0, 0))
            out[("task", qid)] = item_difficulty(s, n)
    if answer_qids:
        rows = (db.session.query(StudentAnswer.question_id, StudentAnswer.is_correct)
                .filter(StudentAnswer.question_id.in_(answer_qids), StudentAnswer.student_id != student_id))
        stats = defaultdict(lambda: [0, 0])
        for qid, ok in rows:
            stats[qid][1] += 1
            stats[qid][0] += int(bool(ok))
        for qid in answer_qids:
            s, n = stats.get(qid, (0, 0))
            out[("answer", qid)] = item_difficulty(s, n)
    return out


def _retries(student_id):
    """{(test_type, test_session, question_id): použité opravy} pre predtest a testy."""
    rows = (db.session.query(AnswerAttempt.test_type, AnswerAttempt.test_session,
                             AnswerAttempt.question_id, AnswerAttempt.attempts)
            .filter(AnswerAttempt.student_id == student_id))
    return {(t, s or "", q): n or 0 for t, s, q, n in rows}


def observations(student_id, params=None, items=None):
    """Uzavreté výsledky študenta ako pozorovania modelu (časové poradie ako v štatistikách).
    items = knowledge.evidence(student_id), ak ho volajúci už má (jedno pozorovanie na položku)."""
    params = params or current_params()
    items = knowledge.evidence(student_id) if items is None else items
    task_ids = [i["ref"][1] for i in items if i["source"] == "task"]
    details = _task_details(student_id, task_ids)
    difficulty = _item_stats(student_id, {i["question_id"] for i in items if i["source"] == "task"},
                             {i["question_id"] for i in items if i["source"] != "task"})
    retries = _retries(student_id)
    out = []
    for i in items:
        concepts = split_concepts(i.get("concepts"))
        kc = i["subcategory"] if CATEGORY_OF.get(i["subcategory"]) == i["category"] else None
        if i["source"] == "task":
            d = details.get(i["ref"][1]) or {"mistakes": [], "flagged": False, "attempts": [], "confidence": [],
                                             "hint_times": [], "messages": [], "solution_requests": 0,
                                             "guard_hits": 0}
            gave_up = bool(i.get("gave_up"))
            e = 0.0 if gave_up else task_evidence(i["solved"], i["attempt"], i["hints"], params)
            out.append(Observation(
                kc=kc, category=i["category"], result=e, source="task", solved=i["solved"] and not gave_up,
                concepts=concepts, mistakes=tuple(d["mistakes"]), flagged=d["flagged"], ref=i["ref"],
                at=i["at"],
                meta={"question_id": i["question_id"], "attempt": i["attempt"], "hints": i["hints"],
                      "solved": i["solved"]},
                difficulty=difficulty.get(("task", i["question_id"]), 0.0),
                first_correct=bool(i["solved"] and i["attempt"] == 1 and not i["hints"] and not gave_up),
                gave_up=gave_up,
                behavior=behavior_features(i.get("assigned_at"), d["attempts"], d["hint_times"], params),
                confidence=tuple(d["confidence"]),
                dialog=_dialog(d, d["attempts"]),
            ))
        else:
            n = retries.get((i["source"], i.get("test_session") or "", i["question_id"]), 0)
            out.append(Observation(
                kc=kc, category=i["category"], result=answer_evidence(i["correct"], n, params),
                source=i["source"], solved=i["correct"], concepts=concepts, flagged=i["flagged"],
                ref=i["ref"], at=i["at"], meta={"question_id": i["question_id"], "retries": n},
                difficulty=difficulty.get(("answer", i["question_id"]), 0.0),
                first_correct=bool(i["correct"] and not n),
            ))
    return out


def build(student_id, params=None, now=None, observations_=None):
    """Model študenta po všetkých výsledkoch (posunutý na čas `now`) + jednotlivé kroky (odmeny)."""
    params = params or current_params()
    model = StudentModel(TAXONOMY, params)
    obs = observations_ if observations_ is not None else observations(student_id, params)
    updates = [model.observe(o) for o in obs]
    model.advance(now or utcnow())
    return Built(model, updates)


def selector(student_id, built=None, available=None, rng=None):
    """POMDP v Úlohách nad modelom študenta: (selektor, Built)."""
    built = built or build(student_id)
    return POMDPTaskSelector(student_id, CATEGORIES, built.model, available, rng), built


def available_kcs(seen, can_generate):
    """Koncepty, z ktorých sa dá úloha dať: všetky (generovanie), inak tie s nevidenou úlohou v DB."""
    if can_generate:
        return None
    q = (db.session.query(Question.subcategory).filter(Question.active.is_(True)))
    if seen:
        q = q.filter(~Question.id.in_(seen))
    return {sub for (sub,) in q.distinct() if sub in CATEGORY_OF}


def task_difficulties(student_id, question_ids):
    """{question_id: δ} pre kandidátov na úlohu (výber obťažnosti v rámci témy)."""
    stats = _item_stats(student_id, set(question_ids), set())
    return {qid: stats.get(("task", qid), 0.0) for qid in question_ids}


# ------------------------------------------------------------
# Pedagogická akcia (typ pomoci asistenta) a profil pre AI
# ------------------------------------------------------------
def pedagogical_action(student_id, assignment, question, built=None):
    """Typ pomoci asistenta pre otvorenú úlohu: {action, scores, reasons}."""
    built = built or build(student_id)
    kc = question.subcategory if question.subcategory in CATEGORY_OF else None
    task_mistakes = [m for (m,) in db.session.query(TaskAttempt.mistake_type)
                     .filter(TaskAttempt.assignment_id == assignment.id, TaskAttempt.mistake_type.isnot(None))]
    action, scores, reasons = built.model.pedagogical_action(kc, task_mistakes, split_concepts(question.concepts))
    return {"action": action, "scores": scores, "reasons": reasons}


def task_profile(student_id, question, lang="sk", built=None):
    """Kompaktný profil k úlohe pre AI asistenta (do promptu, pár riadkov)."""
    built = built or build(student_id)
    m = built.model
    kc = question.subcategory if question.subcategory in CATEGORY_OF else None
    affect, reason = m.affect()
    meta = m.calibration()
    out = {
        "category_mastery_percent": round(100 * m.category_mastery(question.category)) if question.category in m.kcs else None,
        "frequent_mistakes": [mistake_types.label(k, lang) for k in m.active_mistakes()[:3] if k != "neviem"],
        "tasks_done": m.task_index,
        "affect": affect, "affect_reason": reason,
        "overconfident_recent": meta["overconfident_recent"],
        "dependency": m.dialog_summary()["dependency"],
    }
    if kc:
        b = m.mastery(kc)
        out.update({
            "concept": label(kc, lang),
            "concept_mastery_percent": round(100 * b),
            "concept_level": m.band(b),            # low / medium / high
            "concept_results": round(m.evidence_count(kc), 1),
            "predicted_success_percent": round(100 * m.predicted_success(kc)),
            "stagnation": m.stagnating(kc),
            "review": m.needs_review(kc),
        })
    return out


def snapshot(student_id):
    """Celý stav modelu študenta pre admina (+ presnosť predikcie u tohto študenta)."""
    built = build(student_id)
    snap = built.model.snapshot()
    snap["evaluation"] = metrics(built.model.predictions())
    snap["params"] = {"fitted": bool(built.model.params.by_category),
                      "by_category": built.model.params.by_category}
    return snap


# ------------------------------------------------------------
# Odmeny, evaluácia, dopasovanie parametrov
# ------------------------------------------------------------
def _students_with_results():
    ids = {sid for (sid,) in db.session.query(TaskAssignment.student_id)
           .filter(TaskAssignment.status.in_(("solved", "failed"))).distinct()}
    ids |= {sid for (sid,) in db.session.query(StudentAnswer.student_id).distinct()}
    return sorted(ids)


def recompute_rewards(student_ids=None):
    """Prepočíta odmeny všetkých skončených úloh podľa aktuálneho modelu (napr. po zmene parametrov).
    Vráti počet zmenených úloh. Commit robí volajúci."""
    q = db.session.query(TaskAssignment.student_id).filter(TaskAssignment.status.in_(("solved", "failed")))
    if student_ids:
        q = q.filter(TaskAssignment.student_id.in_(student_ids))
    changed = 0
    for (sid,) in q.distinct():
        built = build(sid)
        for a in TaskAssignment.query.filter(TaskAssignment.student_id == sid,
                                             TaskAssignment.status.in_(("solved", "failed"))):
            u = built.update_for(("task", a.id))
            if u is None:
                continue
            reward = round(u.reward, 2)
            if a.reward != reward:
                a.reward = reward
                changed += 1
    return changed


def metrics(pairs):
    """AUC, RMSE, log-loss a kalibrácia (10 košov) predikcie P(C=1) voči 1. pokusu bez nápovedy."""
    pairs = [(p, int(y)) for p, y in pairs if p is not None]
    n = len(pairs)
    if not n:
        return {"n": 0}
    rmse = math.sqrt(sum((p - y) ** 2 for p, y in pairs) / n)
    logloss = -sum(math.log(min(max(p if y else 1 - p, 1e-9), 1)) for p, y in pairs) / n
    pos = sorted(p for p, y in pairs if y)
    neg = sorted(p for p, y in pairs if not y)
    auc = None
    if pos and neg:
        # Mann-Whitney U cez poradie
        ranked = sorted([(p, 1) for p in pos] + [(p, 0) for p in neg])
        rank_sum, i = 0.0, 0
        while i < len(ranked):
            j = i
            while j < len(ranked) and ranked[j][0] == ranked[i][0]:
                j += 1
            avg = (i + j + 1) / 2
            rank_sum += avg * sum(1 for k in range(i, j) if ranked[k][1])
            i = j
        auc = (rank_sum - len(pos) * (len(pos) + 1) / 2) / (len(pos) * len(neg))
    bins = []
    for b in range(10):
        lo, hi = b / 10, (b + 1) / 10
        sel = [(p, y) for p, y in pairs if lo <= p < hi or (b == 9 and p == 1.0)]
        if sel:
            bins.append({"bin": f"{lo:.1f}-{hi:.1f}", "n": len(sel),
                         "predicted": round(sum(p for p, _ in sel) / len(sel), 3),
                         "observed": round(sum(y for _, y in sel) / len(sel), 3)})
    return {"n": n, "positives": len(pos), "auc": round(auc, 4) if auc is not None else None,
            "rmse": round(rmse, 4), "logloss": round(logloss, 4), "calibration": bins}


def evaluate(student_ids=None, params=None, cache=None):
    """Presnosť predikcie modelu cez všetkých (alebo zadaných) študentov; per kategória aj spolu."""
    params = params or current_params()
    ids = student_ids or _students_with_results()
    pairs, per_cat = [], defaultdict(list)
    for sid in ids:
        obs = cache[sid] if cache is not None and sid in cache else observations(sid, params)
        if cache is not None:
            cache[sid] = obs
        model = StudentModel(TAXONOMY, params)
        for o in obs:
            u = model.observe(o)
            if u.predicted is not None and o.first_correct is not None:
                pairs.append((u.predicted, o.first_correct))
                per_cat[o.category].append((u.predicted, o.first_correct))
    return {"students": len(ids), "all": metrics(pairs),
            "categories": {c: metrics(per_cat[c]) for c in CATEGORIES if per_cat[c]}}


def _loglik(cache, params, category):
    total, n = 0.0, 0
    for obs in cache.values():
        model = StudentModel(TAXONOMY, params)
        for o in obs:
            u = model.observe(o)
            if o.category == category and u.predicted is not None and o.first_correct is not None:
                p = min(max(u.predicted, 1e-6), 1 - 1e-6)
                total += math.log(p if o.first_correct else 1 - p)
                n += 1
    return total, n


FIT_GRID = {
    "p_init": (0.15, 0.3, 0.45, 0.6),
    "learn": (0.05, 0.1, 0.15, 0.25, 0.35),
    "guess": (0.05, 0.1, 0.15, 0.2, 0.3),
    "slip": (0.05, 0.1, 0.15, 0.2, 0.3),
}


def fit_params(min_obs=30, student_ids=None, grid=None, log=print):
    """
    Dopasovanie P(L0), T, G, S po kategóriách maximalizáciou vierohodnosti predikcie 1. pokusu
    (mriežka, nie EM: G a S sú obmedzené na ≤ 0,3 a 1 - S > G, aby nevznikli degenerované
    riešenia - kap. 2.2.1). Kategória s menej ako min_obs pozorovaniami ostáva na predvolených.
    Vráti {"categories": {kat: parametre}, "report": ...}.
    """
    grid = grid or FIT_GRID
    ids = student_ids or _students_with_results()
    cache = {sid: observations(sid, DEFAULT_PARAMS) for sid in ids}
    fitted, report = {}, {}
    base = replace(DEFAULT_PARAMS, by_category={})
    for category in CATEGORIES:
        ll0, n = _loglik(cache, base, category)
        if n < min_obs:
            report[category] = {"n": n, "fitted": False}
            log(f"{category}: {n} pozorovaní (< {min_obs}) - predvolené parametre")
            continue
        best, best_ll = None, ll0
        current = {k: getattr(DEFAULT_PARAMS, k) for k in FIT_KEYS}
        # súradnicový zostup: parameter po parametri, dve kolá
        for _ in range(2):
            for key in FIT_KEYS:
                for value in grid[key]:
                    trial = {**current, key: value}
                    if trial["guess"] >= 1 - trial["slip"]:
                        continue
                    params = replace(base, by_category={**fitted, category: trial})
                    ll, _ = _loglik(cache, params, category)
                    if ll > best_ll + 1e-9:
                        best, best_ll, current = dict(trial), ll, dict(trial)
        if best:
            fitted[category] = best
        report[category] = {"n": n, "fitted": bool(best), "loglik_default": round(ll0, 3),
                            "loglik_fitted": round(best_ll, 3), "params": best or current}
        log(f"{category}: n={n}, log L {ll0:.2f} -> {best_ll:.2f}, {best or 'bez zlepšenia'}")
    return {"categories": fitted, "report": report, "students": len(ids)}


def write_params(result, path=None):
    path = path or PARAMS_FILE
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    data = {"fitted_at": utcnow().isoformat() + "Z", "students": result["students"],
            "categories": result["categories"], "report": result["report"]}
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


def export_sequences(student_ids=None):
    """
    Anonymizované sekvencie pre offline porovnanie KT modelov (simulations/DKT_vs_BKT.py --data):
    {"concepts": [...], "students": [{"steps": [{kc, y (1. pokus správne), bkt (predikcia), source}]}]}.
    """
    params = current_params()
    students = []
    for sid in student_ids or _students_with_results():
        model = StudentModel(TAXONOMY, params)
        steps = []
        for o in observations(sid, params):
            u = model.observe(o)
            if u.predicted is not None and o.first_correct is not None:
                steps.append({"kc": o.kc, "y": int(o.first_correct), "bkt": round(u.predicted, 5), "source": o.source})
        if steps:
            students.append({"steps": steps})
    return {"concepts": list(CATEGORY_OF), "students": students}
