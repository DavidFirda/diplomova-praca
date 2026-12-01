# ============================================================
# AdaptPy - taxonómia úloh (kategórie a podkategórie od vyučujúceho).
#
# Jediné miesto, kde je v kóde zoznam kategórií. Používa ho:
#  - POMDP pri Úlohách (akcia = kategória),
#  - štatistiky a dashboard (úspešnosť podľa kategórií/podkategórií),
#  - bootstrap (kontrola, či CSV zodpovedá taxonómii).
#
# Hodnoty sú presne tie, ktoré sú v stĺpcoch Category / Subcategory
# súboru final_dataset.csv (slovenské názvy prekladá frontend, CATEGORY_SK).
# Poradie = poradie zobrazenia.
# ============================================================

TAXONOMY = [
    ("General Concepts", [
        "Variables", "Branching", "For Loops", "While Loops",
    ]),
    ("Data Types", [
        "Tuples", "Lists", "Dictionaries", "Strings", "NumPy Arrays", "Pandas DataFrames",
    ]),
    ("Functions", [
        "Function Definition", "Parameters and Default Values", "Return Values",
        "Recursion", "Generators", "Lambda Expressions",
    ]),
    ("Object-Oriented Programming", [
        "Class Definition", "Inheritance", "Working with Objects", "Method Calls",
    ]),
]

CATEGORIES = [category for category, _ in TAXONOMY]
SUBCATEGORIES = {category: list(subs) for category, subs in TAXONOMY}
CATEGORY_OF = {sub: category for category, subs in TAXONOMY for sub in subs}


def is_known(category, subcategory=None):
    """Patrí kategória (a podkategória) do aktuálnej taxonómie?"""
    if category not in SUBCATEGORIES:
        return False
    return subcategory is None or subcategory in SUBCATEGORIES[category]
