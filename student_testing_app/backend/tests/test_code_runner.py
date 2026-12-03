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


def test_real_indentation_error_stays_error():
    wrong = "def f():\nreturn 1\n\tx = 1"                 # chýba odsadenie aj v editore
    assert editor_indentation(wrong) == wrong
    syntax = "def f()\n\treturn 1\n    x = 1"            # iná syntaktická chyba
    assert editor_indentation(syntax) == syntax
