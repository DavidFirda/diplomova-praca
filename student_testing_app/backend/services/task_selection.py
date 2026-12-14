# ============================================================
# AdaptPy - výber ďalšej úlohy (Úlohy, samoštúdium).
#
#   1. KATEGÓRIA      vyberá POMDP nad modelom študenta (algorithms/pomdp_task_selector.py):
#                     koncept s najvyššou vyžrebovanou očakávanou odmenou (= očakávaným učením).
#   2. PODKATEGÓRIA   koncept z toho istého ťahu POMDP (rovnaké vzorky); ak preň nie je úloha,
#                     ďalší najlepší v kategórii. Bez vzoriek (generovanie na pozadí) sa vyžrebujú
#                     znova z modelu študenta (services/student_model.py). Slabé a málo preskúmané
#                     koncepty vyhrávajú často, takže sa postupne dostane na všetky podkategórie,
#                     aj na tie, ktoré v datasete nemajú úlohy (vtedy sa úloha vygeneruje).
#   3. TYP CHYBY      najčastejší typ chyby v nesprávnych pokusoch posledných úloh študenta
#                     v tejto podkategórii (inak v kategórii) - services/mistakes.py; ak posledné
#                     dve úlohy vyriešil na prvý pokus bez nápovedy, chyba sa berie za prekonanú.
#   4. ÚLOHA          nevidená aktívna úloha z DB (dataset + skôr vygenerované) v kategórii
#                     a podkategórii, ktorej IncorrectOutput má rovnaký typ chyby.
#                     Bez typu chyby stačí kategória + podkategória.
#                     Ak taká nie je -> vygeneruje sa nová (services/task_generator.py).
#   5. ZÁLOHA         (generovanie vypnuté/zlyhalo) nevidená úloha v podkategórii bez ohľadu
#                     na typ chyby -> v inej podkategórii kategórie -> v inej kategórii.
#
# Úloha, ktorú študent už dostal (predtest, test, úloha), sa mu znova nepoloží.
# ============================================================
import json
import random
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timezone

from models import db, AppSetting, Question, StudentAnswer
from models_ulohy import TaskAssignment, TaskAttempt
from services import mistakes, student_model
from taxonomy import CATEGORIES, CATEGORY_OF, SUBCATEGORIES

PROFILE_TASKS = 5           # typ chyby sa určuje z posledných N úloh podkategórie (kategórie)
OVERCOME_STREAK = 2         # N posledných úloh na prvý pokus bez nápovedy = chyba prekonaná
PROFILE_EXAMPLES = 3        # koľko nesprávnych pokusov dostane model ako ukážku


@dataclass
class Plan:
    category: str
    subcategory: str
    mistake: str = None                 # typ chyby študenta (alebo None)
    mistake_examples: list = field(default_factory=list)   # pokusy s touto chybou (pre prompt)
    question: Question = None           # nájdená úloha z DB
    level: str = None                   # ako sa úloha našla (do logu)
    draws: dict = field(default_factory=dict)              # vzorky hodnôt podkategórií (do logu)
    predicted: float = None             # predikovaná P(úspech) zvolenej úlohy (model študenta)
    difficulty: float = None            # obťažnosť δ zvolenej úlohy (z výsledkov ostatných)
    forced: bool = False                # admin nastavil "ďalšia úloha sa vygeneruje"
    waited: float = None                # študent čakal na generovanie (s)
    wait_result: str = None             # čakanie: "ready" | "timeout" | "failed"

    def log(self):
        out = {"category": self.category, "subcategory": self.subcategory,
               "mistake": self.mistake, "selection": self.level,
               "subcategory_draws": {k: round(v, 3) for k, v in self.draws.items()}}
        if self.predicted is not None:
            out.update(predicted_success=round(self.predicted, 3), difficulty=round(self.difficulty or 0.0, 3))
        if self.forced:
            out["forced"] = True
        if self.waited is not None:
            out.update(waited_s=round(self.waited, 1), wait_result=self.wait_result)
        return out


# ------------------------------------------------------------
# Admin: "ďalšia úloha študenta sa vygeneruje" (jednorazovo, napr. na otestovanie modelu)
# Uložené v app_settings (zdieľané workermi); zmaže sa pri ďalšej pridelenej úlohe.
# ------------------------------------------------------------
def _force_key(student_id):
    return f"taskgen_force_{int(student_id)}"


def forced_generation(student_id):
    """None alebo {"subcategory": str|None, "by": admin_id, "at": iso}."""
    row = db.session.get(AppSetting, _force_key(student_id))
    if row is None or not row.value:
        return None
    try:
        data = json.loads(row.value)
    except ValueError:
        return None
    if data.get("subcategory") not in CATEGORY_OF:
        data["subcategory"] = None
    return data


def set_forced_generation(student_id, subcategory=None, admin_id=None):
    """Nastaví príznak (commitne). subcategory=None -> kategóriu vyberie POMDP, podkategóriu úspešnosť."""
    key = _force_key(student_id)
    value = json.dumps({"subcategory": subcategory if subcategory in CATEGORY_OF else None,
                        "by": admin_id, "at": datetime.now(timezone.utc).isoformat()})
    row = db.session.get(AppSetting, key)
    if row is None:
        db.session.add(AppSetting(key=key, value=value))
    else:
        row.value = value
    db.session.commit()


def clear_forced_generation(student_id):
    """Zmaže príznak (bez commitu - zapíše sa spolu s pridelenou úlohou)."""
    row = db.session.get(AppSetting, _force_key(student_id))
    if row is not None:
        db.session.delete(row)
        return True
    return False


# ------------------------------------------------------------
# Čo už študent videl
# ------------------------------------------------------------
def seen_question_ids(student_id):
    """Otázky, ktoré už študent dostal (predtest, testy aj úlohy) - znova sa nepoložia."""
    seen = {r[0] for r in db.session.query(StudentAnswer.question_id)
            .filter(StudentAnswer.student_id == student_id)}
    return seen | {r[0] for r in db.session.query(TaskAssignment.question_id)
                   .filter(TaskAssignment.student_id == student_id)}


def seen_instructions(student_id, category, subcategory, limit=8):
    """Zadania úloh z podkategórie, ktoré študent už mal (model má vymyslieť niečo iné)."""
    seen = seen_question_ids(student_id)
    if not seen:
        return []
    rows = (Question.query.filter(Question.id.in_(seen), Question.category == category,
                                  Question.subcategory == subcategory)
            .order_by(Question.id.desc()).with_entities(Question.instruction).limit(limit))
    return [r[0] for r in rows]


def _unseen(seen, **filters):
    """Query na aktívne nevidené otázky (filtre: category, subcategory, mistake_type)."""
    q = Question.query.filter(Question.active.is_(True))
    for col, value in filters.items():
        q = q.filter(getattr(Question, col) == value)
    if seen:
        q = q.filter(~Question.id.in_(seen))
    return q


def _random(query):
    ids = [r[0] for r in query.with_entities(Question.id).all()]
    return db.session.get(Question, random.choice(ids)) if ids else None


TOP_DIFFICULTY = 3          # náhodne z 3 úloh s P(úspech) najbližšie k cieľu


def _by_difficulty(student_id, query, model, kc, plan_, rng=random):
    """
    Výber obťažnosti v rámci témy (kap. 3.1.3): z nevidených úloh tá, ktorej predikovaná
    P(úspech) = b (1 - S_q) + (1 - b) G_q je najbližšie k cieľu modelu (0,7; pri frustrácii
    ľahšia, pri nude ťažšia). δ úlohy je z výsledkov ostatných študentov.
    """
    ids = [r[0] for r in query.with_entities(Question.id).all()]
    if not ids:
        return None
    if model is None or kc not in model.category_of:
        return db.session.get(Question, rng.choice(ids))
    rng.shuffle(ids)                                   # rovnaké δ (napr. bez dát) -> náhodne
    deltas = student_model.task_difficulties(student_id, ids)
    ranked = model.choose_difficulty(kc, [(qid, deltas[qid]) for qid in ids])
    qid, predicted = rng.choice(ranked[:TOP_DIFFICULTY])
    plan_.predicted, plan_.difficulty = predicted, deltas[qid]
    return db.session.get(Question, qid)


# ------------------------------------------------------------
# 2. Podkategória = koncept z ťahu POMDP (model študenta)
# ------------------------------------------------------------
def choose_subcategory(student_id, category, candidates, rng=random, model=None, draws=None):
    """
    (podkategória, {podkategória: vzorka očakávanej odmeny v p. b.}). Vyhráva najvyššia vzorka;
    draws = vzorky z ťahu POMDP (rovnaký ťah určil kategóriu), inak sa vyžrebujú z modelu.
    """
    model = model or student_model.build(student_id).model
    return model.choose_kc(category, candidates, draws, rng)


# ------------------------------------------------------------
# 3. Typ chyby študenta
# ------------------------------------------------------------
def mistake_profile(student_id, category, subcategory):
    """
    (typ chyby, ukážky) z nesprávnych pokusov v posledných PROFILE_TASKS úlohách podkategórie
    (ak v nej študent ešte nemal úlohu, tak kategórie). Najčastejší typ, pri zhode novší.
    Ak posledné OVERCOME_STREAK úlohy vyriešil na prvý pokus bez nápovedy, chybu už prekonal
    a profil je prázdny. (None, []) = bez chyby -> úloha len podľa podkategórie.
    """
    base = (TaskAssignment.query.join(Question, Question.id == TaskAssignment.question_id)
            .filter(TaskAssignment.student_id == student_id,
                    TaskAssignment.status.in_(("solved", "failed")), Question.category == category))
    recent = base.filter(Question.subcategory == subcategory) \
        .order_by(TaskAssignment.id.desc()).limit(PROFILE_TASKS).all() \
        or base.order_by(TaskAssignment.id.desc()).limit(PROFILE_TASKS).all()
    if not recent:
        return None, []
    streak = recent[:OVERCOME_STREAK]
    if len(streak) == OVERCOME_STREAK and all(a.solved_on_attempt == 1 and not a.hints_used for a in streak):
        return None, []

    rows = (db.session.query(TaskAttempt, Question)
            .join(Question, Question.id == TaskAttempt.question_id)
            .filter(TaskAttempt.assignment_id.in_([a.id for a in recent]), TaskAttempt.is_correct.is_(False),
                    TaskAttempt.mistake_type.isnot(None),
                    ~TaskAttempt.mistake_type.in_(("rovnaky_vystup", "nespustene")))
            .order_by(TaskAttempt.created_at.desc(), TaskAttempt.id.desc()).all())
    if not rows:
        return None, []
    counts = Counter(a.mistake_type for a, _ in rows)
    top = max(counts.values())
    kind = next(a.mistake_type for a, _ in rows if counts[a.mistake_type] == top)   # rows sú od najnovšieho
    examples = [{"instruction": q.instruction, "code": a.code, "output": a.student_output,
                 "error": a.error, "question_id": q.id, "solution": q.output}
                for a, q in rows if a.mistake_type == kind][:PROFILE_EXAMPLES]
    return kind, examples


# ------------------------------------------------------------
# 1-4. Plán ďalšej úlohy
# ------------------------------------------------------------
def plan(student_id, category, seen, can_generate, rng=random, force=None, model=None, draws=None):
    """
    Plán pre kategóriu od POMDP. Ak plan.question je None a can_generate, treba úlohu
    vygenerovať (services/task_generator.py); ak generovanie zlyhá, fallback().
    force = príznak od admina (forced_generation): úloha z DB sa nehľadá, rovno sa generuje;
    ak má podkategóriu, použije sa tá (kategóriu z nej určí volajúci).
    model / draws = model študenta a vzorky z ťahu POMDP (inak sa model prepočíta).
    """
    subs = SUBCATEGORIES.get(category, [])
    model = model or student_model.build(student_id).model
    forced_sub = (force or {}).get("subcategory")
    if force and can_generate and forced_sub in subs:
        candidates = [forced_sub]
    elif can_generate:
        candidates = list(subs)          # aj podkategórie bez úloh v datasete - vygenerujú sa
    else:
        candidates = [s for s in subs if _unseen(seen, category=category, subcategory=s).first()]
    if not candidates:
        return Plan(category=category, subcategory=None, level="no_subcategory")

    sub, draws = choose_subcategory(student_id, category, candidates, rng, model=model, draws=draws)
    kind, examples = mistake_profile(student_id, category, sub)
    p = Plan(category=category, subcategory=sub, mistake=kind, mistake_examples=examples, draws=draws,
             forced=bool(force) and can_generate)
    if p.forced:
        return p                         # question=None -> vygeneruje sa

    if kind:
        p.question = _by_difficulty(student_id, _unseen(seen, category=category, subcategory=sub, mistake_type=kind),
                                    model, sub, p, rng)
        p.level = "bank_mistake" if p.question else None
    else:
        p.question = _by_difficulty(student_id, _unseen(seen, category=category, subcategory=sub), model, sub, p, rng)
        p.level = "bank" if p.question else None
    if p.question is None and not can_generate:
        return fallback(p, seen)
    return p


def plan_for(student_id, category, subcategory):
    """Plán pre zadanú podkategóriu (typ chyby podľa profilu) - na generovanie, bez hľadania v DB."""
    kind, examples = mistake_profile(student_id, category, subcategory)
    return Plan(category=category, subcategory=subcategory, mistake=kind, mistake_examples=examples)


def fallback(p, seen):
    """Úloha bez generovania: podkategória bez ohľadu na typ chyby -> kategória -> iná kategória."""
    steps = []
    if p.subcategory:
        steps.append(("fallback_subcategory", {"category": p.category, "subcategory": p.subcategory}))
    steps.append(("fallback_category", {"category": p.category}))
    steps += [("other_category", {"category": c}) for c in CATEGORIES if c != p.category]
    for level, filters in steps:
        question = _random(_unseen(seen, **filters))
        if question is not None:
            p.question, p.level = question, level
            return p
    p.question, p.level = None, "none"
    return p


def label(kind, lang="sk"):
    return mistakes.label(kind, lang)
