import re


def _print_call(lines, start_index):
    """Celé volanie print(...) začínajúce na riadku start_index (aj cez viac riadkov)."""
    line = lines[start_index]
    start = line.find("print(")
    parts, depth = [], 0
    for idx in range(start_index, len(lines)):
        text = line[start:] if idx == start_index else lines[idx]
        for pos, ch in enumerate(text):
            if ch == "(":
                depth += 1
            elif ch == ")":
                depth -= 1
                if depth == 0:
                    parts.append(text[:pos + 1])
                    return "\n".join(parts)
        parts.append(text)
    return "\n".join(parts)    # neuzavretá zátvorka - vráť, čo je


def extract_starter_code(output_code: str) -> str:
    """
    Kostra kódu, ktorú študent dostane do editora: importy, hlavička prvej triedy
    a prvej funkcie/metódy (telo `pass`) a výpisy print(...) z najvyššej úrovne.
    """
    lines = output_code.strip().splitlines()
    starter = []
    top_prints = []
    found_def = False
    found_class = False
    has_non_print_logic = False
    has_only_top_print = True

    for index, line in enumerate(lines):
        stripped = line.strip()
        indent = len(line) - len(line.lstrip())

        if stripped.startswith("import") or stripped.startswith("from"):
            starter.append(line)
            has_non_print_logic = True
            has_only_top_print = False

        # hlavička triedy (inak by metóda v kostre nemala kam patriť)
        if stripped.startswith("class ") and indent == 0 and not found_class and not found_def:
            starter.append(line)
            found_class = True
            has_non_print_logic = True
            has_only_top_print = False

        if stripped.startswith("def") and not found_def:
            starter.append(line)
            starter.append(" " * (indent + 4) + "pass")
            found_def = True
            has_non_print_logic = True
            has_only_top_print = False

        if "print" in line and "print(" in line and indent == 0:
            top_prints.append(_print_call(lines, index))

        if stripped and not stripped.startswith("#") and not re.match(r'^\s*print\s*\(.*\)\s*$', line):
            has_non_print_logic = True

    # trieda bez metódy v kostre potrebuje telo
    if found_class and not found_def:
        class_index = next(i for i, l in enumerate(starter) if l.startswith("class "))
        starter.insert(class_index + 1, "    pass")

    if has_only_top_print and top_prints:
        return "print(...)"

    if has_non_print_logic and top_prints:
        starter.append("")
        starter.extend(top_prints)

    return "\n".join(starter)
