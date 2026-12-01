import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { TRANSLATIONS, CATEGORY_SK } from "./translations";

const LANG_KEY = "adeptpy_lang";

let current = (() => {
  try { return localStorage.getItem(LANG_KEY) || "sk"; } catch (e) { return "sk"; }
})();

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
    setLangState(next);
    document.dispatchEvent(new CustomEvent("langchange", { detail: { lang: next } }));
  }, []);

  const value = useMemo(() => ({ lang, setLang, t, tr, questionText, category, pick }), [lang, setLang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
