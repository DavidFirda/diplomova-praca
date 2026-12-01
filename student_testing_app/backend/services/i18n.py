# ============================================================
# AdaptPy - jazyk textov, ktoré backend posiela do UI (chybové hlásenia, potvrdenia).
#
# Jazyk sa berie z požiadavky: "lang" v tele/URL, inak z cookie "adaptpy_lang", ktorú
# nastavuje frontend pri každej zmene jazyka (src/lib/i18n.jsx). Mimo požiadavky
# (CLI, bootstrap) je to slovenčina.
#   L("Úloha neexistuje.", "The task does not exist.")
# ============================================================
from flask import has_request_context, request

LANGS = ("sk", "en")
LANG_COOKIE = "adaptpy_lang"


def current_lang():
    if not has_request_context():
        return "sk"
    lang = request.args.get("lang")
    if not lang and request.is_json:
        body = request.get_json(silent=True)
        if isinstance(body, dict):
            lang = body.get("lang")
    lang = lang or request.cookies.get(LANG_COOKIE)
    return lang if lang in LANGS else "sk"


def L(sk, en):
    """Text v jazyku aktuálnej požiadavky."""
    return en if current_lang() == "en" else sk
