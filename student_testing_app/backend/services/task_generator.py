# ============================================================
# AdaptPy - generovanie úloh jazykovým modelom (Ollama), keď v DB nie je vhodná úloha.
#
# Vychádza z experimentu rag_asistent/gen_eval.py (režim "s_profilom"):
#   - model dostane kategóriu a podkategóriu, 3 príklady z datasetu z tej istej podkategórie
#     (few-shot -> rovnaký tvar a štýl ako final_dataset.csv) a profil študenta: jeho posledné
#     nesprávne pokusy s rovnakým typom chyby (kód + čo sa stalo pri spustení),
#   - odpoveď je vynútený JSON (Ollama `format` so schémou),
#   - úloha sa overí v sandboxe (runner): riešenie beží a niečo vypíše, IncorrectOutput je naozaj
#     chybné, typ chyby v IncorrectOutput, slovenské zadanie, nie je kópia existujúcej úlohy,
#   - pri chybe dostane model raz spätnú väzbu a opraví úlohu (max GEN_ATTEMPTS pokusov),
#   - dobrá úloha sa uloží do DB (questions, source="generated") aj do CSV
#     (services/generated_store.py) a ďalší študenti ju dostanú z DB bez generovania.
#
# Nastavenia (.env):
#   AI_TASKGEN=true|false        generovanie zapnuté (predvolene true; vyžaduje aj zapnutého asistenta)
#   AI_TASKGEN_MODEL             model (predvolene ten istý ako asistent, AI_CHAT_MODEL / admin)
#   AI_TASKGEN_THINK=false       uvažovanie modelu (presnejšie, ale niekoľkonásobne pomalšie)
#   AI_TASKGEN_TEMPERATURE=0.7   vyššia = rozmanitejšie úlohy
#   AI_TASKGEN_TIMEOUT=180       najdlhší čas na jednu úlohu (s), potom sa vyberie úloha z datasetu
# ============================================================
import ast
import difflib
import json
import logging
import os
import random
import re
import time
from dataclasses import replace
from datetime import datetime, timezone

from sqlalchemy.exc import IntegrityError

from models import db, Question
from services import generated_store, mistakes
from services.ai import config as ai_config
from services.ai import llm
from services.capture_output import RunnerUnavailable, capture_output, compare_outputs, expected_output
from services.extract_starter_code import extract_starter_code
from taxonomy import CATEGORY_OF, SUBCATEGORIES

log = logging.getLogger(__name__)

PROMPT_VERSION = "taskgen-1"
GEN_ATTEMPTS = 2                 # 1 + 1 oprava podľa spätnej väzby
MAX_CODE_CHARS = 3000
DUPLICATE_RATIO = 0.9            # zadanie podobné existujúcemu aspoň na 90 % = kópia
SK_CHARS = re.compile(r"[áäčďéíĺľňóôŕšťúýž]", re.I)
FORBIDDEN = re.compile(r"\binput\s*\(|\bopen\s*\(|\bimport\s+(os|sys|subprocess|socket|shutil|requests|urllib)\b"
                       r"|\bfrom\s+(os|sys|subprocess|socket|shutil|requests|urllib)\b|\b(eval|exec)\s*\(")

CONCEPTS_ORDER = [sub for subs in SUBCATEGORIES.values() for sub in subs]   # poradie z taxonómie
CONCEPTS = sorted(CATEGORY_OF)   # povolené koncepty = všetky podkategórie taxonómie
TEXT_FIELDS = ["Instruction", "Instruction_SK", "Input", "Output", "IncorrectOutput", "Focus", "Mistake"]
SCHEMA = {
    "type": "object",
    "properties": {
        **{f: {"type": "string"} for f in TEXT_FIELDS},
        "Concepts": {"type": "array", "items": {"type": "string", "enum": CONCEPTS}},
    },
    "required": TEXT_FIELDS + ["Concepts"],
}

RULES = """You create short Python practice tasks for beginner university students, in exactly the same format and style as the course dataset (see the examples).
Each task has these fields:
- Instruction: the assignment in English, 1-2 sentences, in the same style as the examples (for example "Write a Python program that ..." or "Create a function in Python that ...").
- Instruction_SK: the same assignment in natural Slovak, formal imperative like the examples (for example "Napíšte program v jazyku Python, ktorý ..." or "Vytvorte v jazyku Python funkciu, ktorá ...").
- Input: the input values given to the student (for example "nums = [3, 4, 5]" or "n = 10"), or an empty string.
- Output: a complete, correct, runnable Python program that solves the task for this input and prints the result.
  Define the input values inside the program like the examples do. Do not use input(), files, the network, randomness or libraries other than math, numpy and pandas.
  Keep it short (usually 5-20 lines), the result must be printed with print().
- IncorrectOutput: the same program with exactly one realistic beginner mistake. Prefer mistakes in the logic that still
  run but give a wrong result or crash (wrong loop bounds, < instead of <=, wrong operator, wrong initial value,
  = instead of +=, wrong index, return or print inside the loop, print instead of return, missing self., list not copied)
  over simple typos.
- Concepts: the programming concepts the solution uses, only from the allowed list; it must contain the subcategory.
- Focus: one sentence in Slovak: which concept the task practises and, if a student profile is given, how it targets the student's mistake.
- Mistake: one sentence in Slovak describing the mistake in IncorrectOutput.
The task must practise the given subcategory and must be different from the examples and from the tasks the student already had.
Answer ONLY with JSON."""

PROFILE_RULES = """
The task is personalised: below are the student's recent mistakes.
Create a NEW task in which the student practises exactly the concept they get wrong (not the same task again).
If the mistakes are in the logic, make the task a bit simpler than the failed ones, so that the concept is clearly visible.
The IncorrectOutput must contain the same kind of mistake the student makes."""


# ------------------------------------------------------------
# Nastavenia
# ------------------------------------------------------------
def _env_bool(name, default):
    return os.getenv(name, str(default)).strip().lower() in ("1", "true", "yes", "on")


def generation_config():
    """Konfigurácia AI asistenta s modelom/think/teplotou pre generovanie (None = vypnuté)."""
    cfg = ai_config.load()
    if not (cfg.enabled and _env_bool("AI_TASKGEN", True)):
        return None
    try:
        temperature = float(os.getenv("AI_TASKGEN_TEMPERATURE", "0.7"))
    except ValueError:
        temperature = 0.7
    return replace(
        cfg,
        chat_model=os.getenv("AI_TASKGEN_MODEL", "").strip() or cfg.chat_model,
        think=ai_config.parse_think(os.getenv("AI_TASKGEN_THINK", "false")),
        temperature=temperature,
    )


def enabled():
    return generation_config() is not None


def _timeout():
    try:
        return float(os.getenv("AI_TASKGEN_TIMEOUT", "180"))
    except ValueError:
        return 180.0


# ------------------------------------------------------------
# Prompt
# ------------------------------------------------------------
def _examples(category, subcategory, mistake, rng, n=3):
    """Príklady z datasetu: tá istá podkategória (ak je, jeden s rovnakým typom chyby), inak kategória."""
    base = Question.query.filter(Question.active.is_(True), Question.source == "dataset",
                                 Question.category == category)
    picked = []
    if mistake:
        ids = [r[0] for r in base.filter(Question.subcategory == subcategory,
                                         Question.mistake_type == mistake).with_entities(Question.id)]
        picked += rng.sample(ids, min(1, len(ids)))
    for query in (base.filter(Question.subcategory == subcategory), base):
        ids = [r[0] for r in query.with_entities(Question.id) if r[0] not in picked]
        picked += rng.sample(ids, min(n - len(picked), len(ids)))
        if len(picked) >= n:
            break
    return [db.session.get(Question, qid) for qid in picked]


def _example_json(q):
    return json.dumps({
        "Instruction": q.instruction, "Instruction_SK": q.instruction_sk or "", "Input": q.input_data or "",
        "Output": mistakes.clean_code(q.output), "IncorrectOutput": mistakes.clean_code(q.incorrect_output),
        "Concepts": [c for c in (q.concepts or "").split("|") if c],
    }, ensure_ascii=False, indent=1)


def _profile_text(kind, examples):
    parts = []
    for k, ex in enumerate(examples, 1):
        exp_out, _ = expected_output(ex["question_id"], ex["solution"])
        ok = {"ok": True, "stdout": exp_out or ""}
        bad = mistakes.run_result(ex.get("output"), ex.get("error"))
        parts.append(f"{k}. Task: {ex['instruction']}\nStudent's code:\n```python\n{mistakes.clean_code(ex['code'])}\n```\n"
                     f"Result: {mistakes.run_text(ok, bad)}")
    return "\n\n".join(parts) + f"\n\nDiagnosed mistake: {mistakes.label(kind, 'en')}"


def build_messages(plan, examples, seen_instructions):
    system = RULES + (PROFILE_RULES if plan.mistake else "")
    user = (f"Category: {plan.category}\nSubcategory (the main concept to practise): {plan.subcategory}\n"
            f"Allowed concepts: {', '.join(CONCEPTS)}\n\nExamples from the dataset:\n"
            + "\n".join(_example_json(q) for q in examples))
    if plan.mistake:
        if plan.mistake_examples:
            user += "\n\nStudent profile - recent mistakes:\n\n" + _profile_text(plan.mistake, plan.mistake_examples)
        else:
            user += f"\n\nThe student often makes this mistake: {mistakes.label(plan.mistake, 'en')}."
    if seen_instructions:
        user += "\n\nTasks the student already had (create something different):\n" + \
            "\n".join(f"- {s}" for s in seen_instructions)
    return [{"role": "system", "content": system}, {"role": "user", "content": user + "\n\nCreate one new task."}]


# ------------------------------------------------------------
# Kontrola vygenerovanej úlohy
# ------------------------------------------------------------
def _parse(text):
    data = json.loads(mistakes.clean_code(text) if text.strip().startswith("```") else text)
    if not isinstance(data, dict):
        raise ValueError("JSON nie je objekt")
    task = {f: str(data.get(f) or "").strip() for f in TEXT_FIELDS}
    concepts = data.get("Concepts") or []
    task["Concepts"] = [c for c in concepts if c in CATEGORY_OF] if isinstance(concepts, list) else []
    task["Output"] = mistakes.clean_code(task["Output"])
    task["IncorrectOutput"] = mistakes.clean_code(task["IncorrectOutput"])
    return task


def _most_similar(instruction, category, subcategory):
    rows = Question.query.filter(Question.category == category, Question.subcategory == subcategory) \
        .with_entities(Question.instruction).all()
    best, text = 0.0, ""
    for (other,) in rows:
        m = difflib.SequenceMatcher(None, instruction.lower(), (other or "").lower())
        if m.quick_ratio() <= best:
            continue
        ratio = m.ratio()
        if ratio > best:
            best, text = ratio, other
    return round(best, 2), text


def validate(task, plan):
    """(problémy, info). Prázdne problémy = úloha je použiteľná. Spúšťa kód v runneri."""
    problems, info = [], {}
    for f in ("Instruction", "Instruction_SK", "Output", "IncorrectOutput"):
        if not task[f]:
            problems.append(f"{f} is empty")
    if problems:
        return problems, info
    if not SK_CHARS.search(task["Instruction_SK"]):
        problems.append("Instruction_SK is not in Slovak")
    for f in ("Output", "IncorrectOutput"):
        if len(task[f]) > MAX_CODE_CHARS:
            problems.append(f"{f} is too long")
        if FORBIDDEN.search(task[f]):
            problems.append(f"{f} uses input(), files, eval/exec or a forbidden module")
    try:
        ast.parse(task["Output"])
        ast.parse(extract_starter_code(task["Output"]))
    except SyntaxError as e:
        problems.append(f"Output is not valid Python: {e.msg}")
    if problems:
        return problems, info

    good_out, good_err = capture_output(task["Output"])          # RunnerUnavailable ide vyššie
    info["output"] = (good_out or "")[:500]
    if good_err:
        problems.append(f"Output crashes: {mistakes.error_type(good_err) or good_err.splitlines()[-1][:200]}")
    elif not good_out.strip():
        problems.append("Output prints nothing")
    if problems:
        return problems, info

    bad_out, bad_err = capture_output(task["IncorrectOutput"])
    if not bad_err and compare_outputs(bad_out, good_out):
        problems.append("IncorrectOutput prints the same result as Output, it contains no real mistake")
        return problems, info
    ok_run = mistakes.run_result(good_out, None)
    bad_run = mistakes.run_result(bad_out, bad_err)
    info["mistake_type"] = mistakes.classify(task["Output"], task["IncorrectOutput"], ok_run, bad_run)
    info["incorrect_result"] = mistakes.run_text(ok_run, bad_run)[:300]

    sim, similar = _most_similar(task["Instruction"], plan.category, plan.subcategory)
    info["similarity"], info["most_similar"] = sim, similar
    if sim >= DUPLICATE_RATIO:
        problems.append(f"the task is almost the same as an existing one: {similar!r}")
    return problems, info


# ------------------------------------------------------------
# Uloženie
# ------------------------------------------------------------
def _store(task, plan, info, meta):
    # koncepty v poradí taxonómie, ako vo final_dataset.csv (Variables|For Loops|Lists|...)
    concepts = sorted(set(([plan.subcategory] if plan.subcategory else []) + task["Concepts"]), key=CONCEPTS_ORDER.index)
    for _ in range(5):
        next_id = max(db.session.query(db.func.max(Question.id)).scalar() or 0, generated_store.FIRST_ID - 1) + 1
        q = Question(
            id=next_id, source="generated", active=True,
            instruction=task["Instruction"], instruction_sk=task["Instruction_SK"],
            input_data=task["Input"], output=task["Output"], incorrect_output=task["IncorrectOutput"],
            category=plan.category, subcategory=plan.subcategory, concepts="|".join(concepts),
            mistake_type=info.get("mistake_type"), created_at=datetime.now(timezone.utc),
            generated_for=meta.get("student_id"),
            generation_json=json.dumps(meta, ensure_ascii=False, default=str),
        )
        db.session.add(q)
        try:
            db.session.commit()
        except IntegrityError:          # súbežne vygenerovaná úloha dostala to isté ID
            db.session.rollback()
            continue
        try:
            generated_store.append(q)
        except OSError as e:
            log.warning("generated task %s not written to CSV: %s", q.id, e)
        return q
    return None


# ------------------------------------------------------------
# Hlavná funkcia
# ------------------------------------------------------------
def generate(plan, student_id=None, seen_instructions=(), rng=None):
    """
    Vygeneruje, overí a uloží úlohu pre plán (kategória, podkategória, typ chyby).
    Vráti (Question alebo None, záznam o generovaní pre log). Nikdy nevyhodí výnimku -
    pri chybe vráti None a volajúci vyberie úlohu z datasetu.
    """
    rng = rng or random.Random()
    record = {"category": plan.category, "subcategory": plan.subcategory, "requested_mistake": plan.mistake,
              "attempts": [], "prompt_version": PROMPT_VERSION}
    cfg = generation_config()
    if cfg is None:
        record["error"] = "disabled"
        return None, record
    record.update(model=cfg.chat_model, think=ai_config.think_label(cfg.think))
    deadline = time.time() + _timeout()

    try:
        examples = _examples(plan.category, plan.subcategory, plan.mistake, rng)
        messages = build_messages(plan, examples, list(seen_instructions)[:8])
        record["example_ids"] = [q.id for q in examples]
        db.session.commit()      # počas generovania nedržať DB spojenie/transakciu
    except RunnerUnavailable as e:
        record["error"] = f"runner: {e}"
        return None, record

    for attempt in range(1, GEN_ATTEMPTS + 1):
        left = deadline - time.time()
        if left < 15:
            record["error"] = "timeout"
            break
        step = {"attempt": attempt}
        t0 = time.time()
        try:
            with llm.slot(cfg, wait_s=min(60, left)):
                gen_cfg = replace(cfg, request_timeout=int(max(15, deadline - time.time())))
                text, stats = llm.chat(gen_cfg, messages, max_tokens=3000, temperature=cfg.temperature,
                                       think=cfg.think, fmt=SCHEMA)
            step.update(seconds=round(time.time() - t0, 1), tokens_out=stats.get("tokens_out"))
            task = _parse(text)
            problems, info = validate(task, plan)
        except (llm.LlmUnavailable, llm.Busy) as e:
            step["error"] = f"{type(e).__name__}: {e}"[:300]
            record["attempts"].append(step)
            record["error"] = "busy" if isinstance(e, llm.Busy) else "llm_unavailable"
            break
        except RunnerUnavailable as e:
            step["error"] = f"runner: {e}"[:300]
            record["attempts"].append(step)
            record["error"] = "runner_unavailable"
            break
        except (ValueError, TypeError) as e:            # neplatný JSON
            step["error"] = f"invalid JSON: {e}"[:300]
            record["attempts"].append(step)
            messages = messages + [{"role": "user", "content": "Your answer was not valid JSON. Answer again with ONLY the JSON object."}]
            continue
        finally:
            db.session.rollback()

        step.update(problems=problems, **{k: v for k, v in info.items() if k != "output"})
        record["attempts"].append(step)
        if not problems:
            meta = {**record, "student_id": student_id, "focus": task["Focus"], "mistake_text": task["Mistake"],
                    "mistake_type": info.get("mistake_type"), "output": info.get("output"),
                    "similarity": info.get("similarity")}
            question = _store(task, plan, info, meta)
            record["question_id"] = question.id if question else None
            record["mistake_type"] = info.get("mistake_type")
            return question, record
        # druhá šanca: model dostane, čo bolo zle
        messages = messages + [
            {"role": "assistant", "content": text},
            {"role": "user", "content": "The task was rejected by the automatic check:\n- " + "\n- ".join(problems)
                                        + "\nFix it and answer again with the whole task as JSON."},
        ]
    record.setdefault("error", "rejected")
    return None, record
