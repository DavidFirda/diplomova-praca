# ============================================================
# AdaptPy - klient pre sandbox "runner".
#
# Kód študenta sa NEspúšťa v procese backendu. Posiela sa HTTP-čkom
# do izolovaného kontajnera 'runner'. Backend teda nemôže spadnúť.
# ============================================================
import json
import os
import re
import urllib.error
import urllib.request
import warnings
from services.i18n import L

RUNNER_URL = os.environ.get("RUNNER_URL", "http://runner:6000")
# musí byť väčší než najväčší možný beh (per-cvičenie timeout), aby backend
# "neodpadol" skôr, než runner stihne bunku zastaviť a odpovedať
HTTP_TIMEOUT = float(os.environ.get("RUN_HTTP_TIMEOUT", "75"))


# Editor (CodeMirror) zobrazuje tabulátor ako 4 medzery, Python ho však počíta po 8 stĺpcov
# a zmes tabulátorov a medzier odmietne (TabError / IndentationError). Kód, ktorý v editore
# vyzerá správne odsadený, by tak skončil chybou, ktorú študent nevidí.
EDITOR_TAB_SIZE = 4
_LEADING_WS = re.compile(r"^[ \t]+", re.M)


def _compile_error(code):
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            compile(code, "<bunka>", "exec")     # len preklad, nič sa nespúšťa
        return None
    except (SyntaxError, ValueError) as e:      # IndentationError a TabError sú SyntaxError
        return e


def editor_indentation(code):
    """
    Kód s tabulátormi v odsadení prepočítanými na medzery tak, ako ich ukazuje editor
    (EDITOR_TAB_SIZE) - študent môže odsadzovať tabulátorom aj medzerníkom a kombinovať to.
    Mení sa len kód, ktorý padne na odsadení (TabError / IndentationError); Python spustí
    presne to, čo študent vidí. Skutočná chyba odsadenia (viditeľná aj v editore, napr.
    3 medzery namiesto 4) ostane chybou, len s hlásením k riadku, ktorý študent vidí.
    """
    if not code or "\t" not in code:
        return code
    if not isinstance(_compile_error(code), IndentationError):
        return code
    return _LEADING_WS.sub(lambda m: m.group(0).expandtabs(EDITOR_TAB_SIZE), code)


def execute(prelude, code, workdir_rel=None, timeout=None, separate_stderr=False):
    """
    Spustí kód v sandboxe. Vráti dict:
      { ok, output, error, images, timed_out?, timeout? }
    timeout = želaný limit v sekundách (None/0 -> default runnera).
    separate_stderr = True -> stderr sa NEmieša do `output` (používajú testy, kde
    sa porovnáva čistý stdout). Pri nedostupnom runneri je v odpovedi runner_down=True.
    """
    body = json.dumps({
        "prelude": prelude or "",
        "code": editor_indentation(code or ""),
        "workdir": workdir_rel,
        "timeout": timeout,
        "separate_stderr": bool(separate_stderr),
    }).encode("utf-8")

    req = urllib.request.Request(
        RUNNER_URL + "/run",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            data.setdefault("images", [])
            return data
    except urllib.error.URLError:
        return {"ok": False, "output": "", "images": [], "runner_down": True,
                "error": L("Spúšťač kódu je momentálne nedostupný. Skús to o chvíľu.", "The code runner is currently unavailable. Try again in a moment.")}
    except Exception:
        return {"ok": False, "output": "", "images": [], "runner_down": True,
                "error": L("Kód sa nepodarilo spustiť.", "The code could not be run.")}
