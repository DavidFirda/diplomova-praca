# ============================================================
# AdaptPy - CSV kópia vygenerovaných úloh.
#
# Každá úloha, ktorú vytvorí jazykový model (services/task_generator.py), sa uloží do DB
# (questions, source="generated") a zároveň pripíše do CSV v PRESNE rovnakom tvare ako
# final_dataset.csv (rovnaké stĺpce, poradie, kódovanie, "\n" v kóde). Dobré úlohy sa tak dajú
# neskôr skopírovať do datasetu a pri novej DB ich `flask bootstrap` načíta späť.
#
# Cesta: GENERATED_TASKS_CSV (predvolene backend/data/generated/generated_tasks.csv,
# v dockeri priečinok namapovaný na ./generated_tasks).
# ============================================================
import csv
import os
import threading

try:
    import fcntl              # zámok súboru medzi gunicorn workermi (Linux)
except ImportError:           # Windows (lokálny vývoj) - stačí zámok vo vlákne
    fcntl = None

COLUMNS = ["ID", "Instruction", "Input", "Output", "Category", "Subcategory",
           "IncorrectOutput", "Instruction_SK", "TranslationReview", "Concepts"]
FIRST_ID = 900001              # ID generovaných úloh (dataset má ID do pár tisíc)

_lock = threading.Lock()


def csv_path():
    return os.getenv("GENERATED_TASKS_CSV", os.path.join("data", "generated", "generated_tasks.csv"))


def _code(text):
    return str(text or "").replace("\r\n", "\n").strip()


def row_of(question):
    """Riadok CSV z otázky (DB) - hodnoty presne ako vo final_dataset.csv."""
    return {
        "ID": question.id,
        "Instruction": question.instruction or "",
        "Input": question.input_data or "",
        "Output": _code(question.output),
        "Category": question.category or "",
        "Subcategory": question.subcategory or "",
        "IncorrectOutput": _code(question.incorrect_output),
        "Instruction_SK": question.instruction_sk or "",
        "TranslationReview": 0,
        "Concepts": question.concepts or "",
    }


def append(question):
    """Pripíše úlohu na koniec CSV (hlavičku zapíše, ak súbor ešte neexistuje)."""
    path = csv_path()
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with _lock, open(path, "a", encoding="utf-8", newline="") as f:
        if fcntl:
            fcntl.flock(f, fcntl.LOCK_EX)
        try:
            writer = csv.DictWriter(f, fieldnames=COLUMNS, lineterminator="\n")
            if f.tell() == 0:
                writer.writeheader()
            writer.writerow(row_of(question))
            f.flush()
        finally:
            if fcntl:
                fcntl.flock(f, fcntl.LOCK_UN)


def read_rows():
    """Riadky CSV ako dict-y (prázdny zoznam, ak súbor neexistuje)."""
    path = csv_path()
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8", newline="") as f:
        return [r for r in csv.DictReader(f) if (r.get("ID") or "").strip().isdigit()]
