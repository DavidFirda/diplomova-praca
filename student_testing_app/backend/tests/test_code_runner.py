# Tabulátory v odsadení: kód sa spustí tak, ako ho študent vidí v editore (tabulátor = 4 medzery).
from services.code_runner import editor_indentation

SPACES = ("def sum_squares(nums):\n    result = 0\n    for num in nums:\n"
          "        result += num * num\n\n    return result\n\nprint(sum_squares([3, 4, 5]))")


def _ok(code):
    compile(code, "<t>", "exec")
    return True


def test_mixed_tabs_and_spaces_run_as_shown_in_editor():
    for mixed in (SPACES.replace("    result = 0", "\tresult = 0"),
                  SPACES.replace("    for num", "\tfor num"),
                  SPACES.replace("    return", "\treturn"),
                  SPACES.replace("        result +=", "\t\tresult +=")):
        fixed = editor_indentation(mixed)
        assert fixed == SPACES and _ok(fixed)


def test_valid_code_is_unchanged():
    assert editor_indentation(SPACES) is SPACES
    tabs_only = SPACES.replace("    ", "\t")             # čisto tabulátory Python zvládne
    assert editor_indentation(tabs_only) == tabs_only
    in_string = 'print("a\\tb")\nx = "\tc"'                 # tabulátor mimo odsadenia
    assert editor_indentation(in_string) == in_string


def test_tab_and_spacebar_combined():
    # riadky odsadené tabulátorom, medzerníkom aj kombináciou (2 medzery + Tab = 4 stĺpce)
    mixed = ("def f(nums):\n\tr = 0\n    for n in nums:\n  \t    r += n\n"
             "\t\tif n > 1:\n            r += 1\n\treturn r\n\nprint(f([1, 2]))")
    fixed = editor_indentation(mixed)
    assert "\t" not in fixed and _ok(fixed)


def _fails(code):
    try:
        compile(code, "<t>", "exec")
        return False
    except SyntaxError:
        return True


def test_real_indentation_error_stays_error():
    wrong = "def f():\n\tx = 1\n   return x"              # 3 medzery vs. Tab (4) - vidno to aj v editore
    assert _fails(wrong) and _fails(editor_indentation(wrong))
    missing = "def f():\nreturn 1\n\tx = 1"               # chýba odsadenie aj v editore
    assert _fails(editor_indentation(missing))
    syntax = "def f()\n\treturn 1\n    x = 1"            # iná syntaktická chyba - kód sa nemení
    assert editor_indentation(syntax) == syntax
