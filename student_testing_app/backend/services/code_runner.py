# ============================================================
# AdaptPy - klient pre sandbox "runner".
#
# Kód študenta sa NEspúšťa v procese backendu. Posiela sa HTTP-čkom
# do izolovaného kontajnera 'runner'. Backend teda nemôže spadnúť.
# ============================================================
import json
import os
import urllib.error
import urllib.request
from services.i18n import L

RUNNER_URL = os.environ.get("RUNNER_URL", "http://runner:6000")
# musí byť väčší než najväčší možný beh (per-cvičenie timeout), aby backend
# "neodpadol" skôr, než runner stihne bunku zastaviť a odpovedať
HTTP_TIMEOUT = float(os.environ.get("RUN_HTTP_TIMEOUT", "75"))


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
        "code": code or "",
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
