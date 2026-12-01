import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { TRANSLATIONS, CATEGORY_SK, FB_OPTION_EN } from "./translations";

const LANG_KEY = "adeptpy_lang";

let current = (() => {
  try { return localStorage.getItem(LANG_KEY) || "sk"; } catch (e) { return "sk"; }
})();

// Jazyk pozná aj server (cookie ide s každou požiadavkou) - hlášky z API potom prídu
// v rovnakom jazyku ako UI (backend/services/i18n.py).
function syncLangCookie(lang) {
  try { document.cookie = `adaptpy_lang=${lang}; path=/; max-age=31536000; SameSite=Lax`; } catch (e) {}
}
syncLangCookie(current);

export function getLang() {
  return current;
}

export function t(key) {
  return (TRANSLATIONS[current] && TRANSLATIONS[current][key]) || key;
}

export function tr(key, fallback) {
  try {
    const v = t(key);
    if (v && v !== key) return v;
  } catch (e) {}
  return fallback;
}

export function questionText(q) {
  return (current === "sk" && q && q.instruction_sk) || (q && q.instruction) || "";
}

// jazykové nastavenie pre dátumy a čísla (toLocaleString)
export function locale() {
  return current === "en" ? "en-GB" : "sk-SK";
}

// Možnosti dotazníka sa ukladajú po slovensky (hodnota odpovede), v angličtine sa len zobrazia preložené.
export function option(value) {
  return (current === "en" && FB_OPTION_EN[value]) || value;
}

export function category(name) {
  return (current === "sk" && CATEGORY_SK[name]) || name;
}

export function pick(obj, base) {
  return current === "en" ? (obj[base + "_en"] || obj[base + "_sk"]) : (obj[base + "_sk"] || obj[base + "_en"]);
}

const I18nContext = createContext(null);

export function I18nProvider({ children }) {
  const [lang, setLangState] = useState(current);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((next) => {
    current = next;
    try { localStorage.setItem(LANG_KEY, next); } catch (e) {}
    syncLangCookie(next);
    setLangState(next);
    document.dispatchEvent(new CustomEvent("langchange", { detail: { lang: next } }));
  }, []);

  const value = useMemo(() => ({ lang, setLang, t, tr, questionText, category, option, pick }), [lang, setLang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
