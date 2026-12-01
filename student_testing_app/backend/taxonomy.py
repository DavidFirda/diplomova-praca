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


# Slovenské názvy pre texty z backendu (AI asistent). Frontend má rovnaké názvy
# v src/lib/translations.js (CATEGORY_SK) - pri zmene uprav obe miesta.
NAMES_SK = {
    "General Concepts": "Všeobecné koncepty",
    "Data Types": "Údajové typy",
    "Functions": "Funkcie",
    "Object-Oriented Programming": "Objektovo orientované programovanie",
    "Variables": "Práca s premennými",
    "Branching": "Vetvenie (if-elif-else)",
    "For Loops": "Iterácie s for",
    "While Loops": "Iterácie s while",
    "Tuples": "Tuple (n-tice)",
    "Lists": "Zoznamy (list)",
    "Dictionaries": "Slovníky (dictionary)",
    "Strings": "Reťazce (string)",
    "NumPy Arrays": "NumPy polia",
    "Pandas DataFrames": "Pandas DataFrame",
    "Function Definition": "Definícia funkcie",
    "Parameters and Default Values": "Parametre a predvolené hodnoty",
    "Return Values": "Návratové hodnoty",
    "Recursion": "Rekurzia",
    "Generators": "Generátory",
    "Lambda Expressions": "Lambda výrazy",
    "Class Definition": "Definícia tried",
    "Inheritance": "Dedenie",
    "Working with Objects": "Práca s objektmi",
    "Method Calls": "Volanie metód nad objektmi",
}


def label(name, lang="sk"):
    """Názov kategórie/podkategórie v jazyku používateľa (v angličtine pôvodný názov z datasetu)."""
    return NAMES_SK.get(name, name) if lang == "sk" else name


def is_known(category, subcategory=None):
    """Patrí kategória (a podkategória) do aktuálnej taxonómie?"""
    if category not in SUBCATEGORIES:
        return False
    return subcategory is None or subcategory in SUBCATEGORIES[category]
