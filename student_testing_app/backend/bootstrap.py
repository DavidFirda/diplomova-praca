# ============================================================
# AdaptPy - jednorazové naplnenie DB po štarte:  flask bootstrap
# ============================================================
import json
import os

import click
import pandas as pd
from sqlalchemy import case, func, select, update

import taxonomy
from models import db, Student, Question, StudentAnswer, TestSummary, FeedbackQuestion
from services import mistakes

QUESTIONS_CSV = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "final_dataset.csv")

_YES_NO = ["Áno", "Skôr áno", "Skôr nie", "Nie"]
_FEEDBACK_SEED = [
    ("gender", "Aké je tvoje pohlavie?", "What is your gender?", "select", ["Muž", "Žena", "Iné", "Nechcem uviesť"]),
    ("age", "Aký je tvoj vek?", "What is your age?", "number", []),
    ("experience", "Akú máš skúsenosť s programovaním?", "What is your programming experience?", "select", ["Žiadna", "Základná", "Pokročilá", "Profesionálna"]),
    ("field_of_study", "Aký je tvoj študijný odbor?", "What is your field of study?", "text", []),
    ("understand_questions", "Rozumel/a si úlohám?", "Did you understand the tasks?", "select", _YES_NO),
    ("easy_navigation", "Bolo používanie aplikácie pre teba intuitívne?", "Was using the app intuitive?", "select", _YES_NO),
    ("motivation_level", "Ako by si ohodnotil/a svoju motiváciu?", "How would you rate your motivation?", "select", ["Vysoká", "Skôr vysoká", "Skôr nízka", "Nízka"]),
    ("helpful_feedback", "Pomohla ti spätná väzba k odpovediam?", "Did the feedback help you?", "select", _YES_NO),
    ("overall_usefulness", "Bol pre teba test užitočný?", "Was the test useful?", "select", _YES_NO),
    ("difficulty_match", "Boli úlohy primerané tvojej úrovni?", "Did tasks match your level?", "select", _YES_NO),
    ("improved_skills", "Myslíš si, že si sa zlepšil/a?", "Do you think you improved?", "select", _YES_NO),
    ("time_spent", "Koľko času si venoval/a testu?", "How much time did you spend?", "select", ["Menej ako 20 minút", "20 – 40 minút", "40 – 60 minút", "Viac ako 1 hodina"]),
    ("future_interest", "Chcel/a by si riešiť viac úloh?", "Would you like more tasks?", "select", _YES_NO),
    ("ui_satisfaction", "Bol dizajn aplikácie vyhovujúci?", "Was the app design satisfactory?", "select", _YES_NO),
    ("improvement_suggestion", "Máš návrhy na zlepšenie?", "Any suggestions for improvement?", "textarea", []),
]


# stĺpec v DB  <-  stĺpec v CSV
_QUESTION_COLUMNS = {
    "instruction": "Instruction",
    "instruction_sk": "Instruction_SK",
    "input_data": "Input",
    "output": "Output",
    "category": "Category",
    "subcategory": "Subcategory",
    "incorrect_output": "IncorrectOutput",
    "concepts": "Concepts",
}
_SYNC_CHUNK = 200       # riadkov na jeden UPDATE (Neon: menej round-tripov)


def _question_row(record):
    """{stĺpec_db: hodnota} z riadku CSV vo formáte final_dataset.csv."""
    row = {col: (record.get(csv_col) or None) for col, csv_col in _QUESTION_COLUMNS.items()}
    row["input_data"] = record.get("Input", "") or ""     # pôvodne vždy str(...) - prázdny vstup je ""
    # typ chyby v IncorrectOutput - podľa neho sa hľadá úloha na chybu, ktorú robí študent
    row["mistake_type"] = mistakes.classify_static(row["output"], row["incorrect_output"])
    row["active"] = True
    return row


def _csv_questions():
    """{id: {stĺpec_db: hodnota}} z final_dataset.csv (prázdne bunky -> None, Input ako text)."""
    df = pd.read_csv(QUESTIONS_CSV, dtype=str, keep_default_na=False)
    rows = {}
    for record in df.to_dict("records"):
        row = _question_row(record)
        row["source"] = "dataset"
        rows[int(record["ID"])] = row
    return rows


def _bulk_update(changes):
    """UPDATE questions po dávkach: SET stĺpec = CASE id WHEN ... END WHERE id IN (...)."""
    items = list(changes.items())
    for start in range(0, len(items), _SYNC_CHUNK):
        chunk = dict(items[start:start + _SYNC_CHUNK])
        columns = sorted({col for values in chunk.values() for col in values})
        values = {}
        for col in columns:
            whens = {qid: vals[col] for qid, vals in chunk.items() if col in vals}
            values[col] = case(whens, value=Question.id, else_=getattr(Question, col))
        db.session.execute(update(Question).where(Question.id.in_(list(chunk))).values(**values))


def sync_questions():
    """
    Zosúladí tabuľku questions s final_dataset.csv (CSV je zdroj pravdy):
      - nové ID sa vložia, existujúcim sa prepíšu zmenené stĺpce (zadanie, riešenie,
        kategória, podkategória, koncepty, ...),
      - otázky, ktoré v CSV už nie sú, sa len deaktivujú (active=False) - môžu na ne
        odkazovať staré odpovede a úlohy, ale do nových úloh sa nevyberajú.
    Ak sa niektorým otázkam zmenila kategória, prepíšu sa aj kategórie uložené
    pri odpovediach a úlohách (relabel_answers). Idempotentné - pri nezmenenom CSV nič nerobí.
    """
    if not os.path.exists(QUESTIONS_CSV):
        return print(f"[seed] {QUESTIONS_CSV} neexistuje - otázky nenačítané")

    csv_rows = _csv_questions()
    unknown = {(r["category"], r["subcategory"]) for r in csv_rows.values()
               if not taxonomy.is_known(r["category"], r["subcategory"])}
    if unknown:
        print(f"[seed] POZOR: kategórie mimo taxonómie (taxonomy.py): {sorted(unknown)}")

    columns = list(_QUESTION_COLUMNS) + ["mistake_type", "active", "source"]
    existing = {
        row[0]: dict(zip(columns, row[1:]))
        for row in db.session.query(Question.id, *[getattr(Question, c) for c in columns])
    }

    new = [Question(id=qid, **row) for qid, row in csv_rows.items() if qid not in existing]
    changes, recategorized = {}, set()
    for qid, row in csv_rows.items():
        if qid not in existing:
            continue
        diff = {c: v for c, v in row.items() if existing[qid][c] != v}
        if diff:
            changes[qid] = diff
            if "category" in diff or "subcategory" in diff:
                recategorized.add(qid)
    # deaktivujú sa len otázky datasetu - vygenerované úlohy v final_dataset.csv nie sú
    deactivated = [qid for qid, old in existing.items()
                   if qid not in csv_rows and old["active"] and old["source"] == "dataset"]
    for qid in deactivated:
        changes[qid] = {"active": False}

    db.session.add_all(new)
    _bulk_update(changes)
    db.session.commit()
    print(f"[seed] otázky: {len(csv_rows)} v CSV, nových {len(new)}, zmenených "
          f"{len(changes) - len(deactivated)} (z toho iná kategória {len(recategorized)}), "
          f"deaktivovaných {len(deactivated)}")

    if recategorized:
        relabel_answers(recategorized)
    _check_pretest()
    sync_generated()


def sync_generated():
    """
    Vygenerované úlohy z CSV kópie (services/generated_store.py), ktoré v DB chýbajú
    (napr. nová DB), sa vložia späť. Existujúce sa nemenia - zdrojom pravdy je DB.
    """
    from services import generated_store

    rows = generated_store.read_rows()
    if not rows:
        return
    have = {r[0] for r in db.session.query(Question.id).filter(Question.id >= generated_store.FIRST_ID)}
    new = []
    for record in rows:
        qid = int(record["ID"])
        if qid in have or qid < generated_store.FIRST_ID:
            continue
        row = _question_row(record)
        new.append(Question(id=qid, source="generated", **row))
        have.add(qid)
    db.session.add_all(new)
    db.session.commit()
    print(f"[seed] vygenerované úlohy: {len(rows)} v CSV, obnovených v DB {len(new)}")

def relabel_answers(question_ids):
    """
    Kategória je pri odpovediach (student_answers) a úlohách (task_assignments) uložená
    ako kópia z otázky. Po zmene taxonómie ju prepíšeme podľa otázky, aby sa staré výsledky
    započítali do nových kategórií (štatistiky, zahriatie POMDP). Súhrny testov (test_summaries)
    sú z odpovedí odvodené, preto sa dotknutým študentom prepočítajú.
    Mení len otázky zo zoznamu (ručné úpravy admina pri iných otázkach ostanú).
    """
    from models_ulohy import TaskAssignment

    ids = list(question_ids)
    students = set()
    changed_answers = changed_tasks = 0
    for start in range(0, len(ids), 500):
        chunk = ids[start:start + 500]
        for model in (StudentAnswer, TaskAssignment):
            q_cat = (select(Question.category).where(Question.id == model.question_id)
                     .scalar_subquery())
            cond = (model.question_id.in_(chunk), model.category != q_cat)
            students |= {r[0] for r in db.session.query(model.student_id).filter(*cond).distinct()}
            count = db.session.execute(
                update(model).where(*cond).values(category=q_cat).execution_options(synchronize_session=False)
            ).rowcount
            if model is StudentAnswer:
                changed_answers += count
            else:
                changed_tasks += count

    if students:
        _rebuild_test_summaries(students)
    db.session.commit()
    print(f"[seed] nová taxonómia: prepísané kategórie {changed_answers} odpovedí a {changed_tasks} úloh "
          f"({len(students)} študentov)")


def _rebuild_test_summaries(student_ids):
    """test_summaries = súčty odpovedí hlavného testu po kategóriách (predtest sa nesumarizuje)."""
    student_ids = list(student_ids)
    TestSummary.query.filter(TestSummary.student_id.in_(student_ids)).delete(synchronize_session=False)
    rows = (db.session.query(
                StudentAnswer.student_id, StudentAnswer.test_type, StudentAnswer.test_session,
                StudentAnswer.category, func.count(StudentAnswer.id),
                func.sum(case((StudentAnswer.is_correct.is_(True), 1), else_=0)))
            .filter(StudentAnswer.student_id.in_(student_ids), StudentAnswer.test_type != "predtest")
            .group_by(StudentAnswer.student_id, StudentAnswer.test_type,
                      StudentAnswer.test_session, StudentAnswer.category))
    db.session.add_all(
        TestSummary(student_id=sid, test_type=ttype, test_session=session, category=cat,
                    total_answers=int(total), correct_answers=int(correct or 0),
                    incorrect_answers=int(total) - int(correct or 0))
        for sid, ttype, session, cat, total, correct in rows
    )


def _check_pretest():
    """Upozorní, ak niektorá otázka predtestu chýba alebo je deaktivovaná."""
    from services.test_flow import PRETEST_QUESTION_IDS
    found = {q.id: q for q in Question.query.filter(Question.id.in_(PRETEST_QUESTION_IDS))}
    bad = [qid for qid in PRETEST_QUESTION_IDS if qid not in found or not found[qid].active]
    if bad:
        print(f"[seed] POZOR: otázky predtestu chýbajú v datasete alebo sú neaktívne: {bad}")
    covered = {found[qid].category for qid in PRETEST_QUESTION_IDS if qid in found}
    missing = [c for c in taxonomy.CATEGORIES if c not in covered]
    if missing:
        print(f"[seed] POZOR: predtest nepokrýva kategórie: {missing}")


def seed_feedback_questions():
    """Prvotné naplnenie dotazníka (potom ho spravuje admin)."""
    if FeedbackQuestion.query.first():
        return
    for position, (qkey, sk, en, qtype, options) in enumerate(_FEEDBACK_SEED):
        db.session.add(FeedbackQuestion(
            qkey=qkey, label_sk=sk, label_en=en, qtype=qtype,
            options_json=json.dumps(options, ensure_ascii=False),
            required=(qtype != "textarea"), position=position, active=True,
        ))
    db.session.commit()
    print(f"[seed] dotazník: {len(_FEEDBACK_SEED)} otázok")


def seed_admin():
    """Admin účet z .env (ADMIN_LOGIN, ADMIN_PASSWORD, ADMIN_EMAIL, ADMIN_NAME, ADMIN_SURNAME)."""
    login = os.getenv("ADMIN_LOGIN")
    password = os.getenv("ADMIN_PASSWORD")
    if not login or not password:
        return print("[seed] ADMIN_LOGIN/ADMIN_PASSWORD nie sú v .env - admin účet preskočený")

    email = os.getenv("ADMIN_EMAIL", "adaptpy.tuke@gmail.com")
    admin = Student.query.filter((Student.login == login) | (Student.email == email)).first()
    if admin is None:
        admin = Student(
            name=os.getenv("ADMIN_NAME", "Admin"),
            surname=os.getenv("ADMIN_SURNAME", "AdaptPy"),
            login=login, email=email, role="admin",
        )
        admin.set_password(password)
        db.session.add(admin)
        db.session.commit()
        print(f"[seed] vytvorený admin účet ({login})")
    elif not admin.is_admin:
        admin.role = "admin"
        db.session.commit()
        print("[seed] existujúcemu účtu nastavená rola admin")


def sync_exercises():
    from services.notebook_scan import sync_exercises as scan
    try:
        scan()
    except Exception as e:     
        print(f"[cvičenia] sken priečinka preskočený: {e}")


def register_cli(app):
    @app.cli.command("bootstrap")
    def bootstrap():
        sync_questions()
        seed_feedback_questions()
        seed_admin()
        sync_exercises()
        click.echo("bootstrap hotový")

    @app.cli.command("recompute-rewards")
    @click.option("--student", "student_ids", type=int, multiple=True,
                  help="ID študenta (dá sa zopakovať); bez neho všetci študenti s úlohami")
    def recompute_rewards(student_ids):
        """Prepočíta odmeny POMDP pri skončených úlohách podľa modelu študenta
        (po zmene parametrov v algorithms/student_model.py alebo pre úlohy spred modelu)."""
        from services import student_model
        changed = student_model.recompute_rewards(list(student_ids) or None)
        db.session.commit()
        click.echo(f"prepočítané odmeny: {changed} úloh")

    @app.cli.command("student-model-eval")
    @click.option("--student", "student_ids", type=int, multiple=True, help="ID študenta (dá sa zopakovať)")
    @click.option("--json", "as_json", is_flag=True, help="výstup ako JSON")
    def student_model_eval(student_ids, as_json):
        """Presnosť modelu študenta: AUC, RMSE, log-loss a kalibrácia predikcie úspechu na 1. pokus."""
        import json as _json
        from services import student_model
        result = student_model.evaluate(list(student_ids) or None)
        if as_json:
            click.echo(_json.dumps(result, ensure_ascii=False, indent=2))
            return
        def line(name, m):
            if not m.get("n"):
                return f"{name:32} bez dát"
            return (f"{name:32} n={m['n']:5}  AUC={m['auc'] if m['auc'] is not None else '-':>6}  "
                    f"RMSE={m['rmse']:.3f}  log-loss={m['logloss']:.3f}")
        click.echo(f"študenti: {result['students']}")
        click.echo(line("spolu", result["all"]))
        for cat, m in result["categories"].items():
            click.echo(line(cat, m))
        for b in result["all"].get("calibration", []):
            click.echo(f"  kôš {b['bin']}: predikcia {b['predicted']:.2f}, skutočnosť {b['observed']:.2f} (n={b['n']})")

    @app.cli.command("student-model-fit")
    @click.option("--min-obs", type=int, default=30, help="min. počet pozorovaní kategórie na dopasovanie")
    @click.option("--write", is_flag=True, help="uložiť do data/student_model_params.json (model ich začne používať)")
    def student_model_fit(min_obs, write):
        """Dopasuje P(L0), T, G, S po kategóriách z doterajších výsledkov (G, S ≤ 0,3)."""
        from services import student_model
        result = student_model.fit_params(min_obs=min_obs, log=click.echo)
        if write:
            student_model.write_params(result)
            click.echo(f"uložené: {student_model.PARAMS_FILE} - odmeny sa prepočítajú príkazom recompute-rewards")
        else:
            click.echo("(bez --write sa nič neuložilo)")

    @app.cli.command("student-model-export")
    @click.option("--out", "out_path", required=True, help="cieľový JSON (bez identít študentov)")
    def student_model_export(out_path):
        """Sekvencie výsledkov (koncept, 1. pokus, predikcia BKT) na porovnanie s DKT."""
        import json as _json
        from services import student_model
        data = student_model.export_sequences()
        with open(out_path, "w", encoding="utf-8") as f:
            _json.dump(data, f, ensure_ascii=False)
        click.echo(f"{len(data['students'])} študentov -> {out_path} "
                   f"(python simulations/DKT_vs_BKT.py --data {out_path})")
