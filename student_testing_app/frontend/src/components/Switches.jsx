import { useI18n } from "../lib/i18n";
import { toggleThemeAnimated } from "../lib/theme";

export function LangSwitch() {
  const { lang, setLang, tr } = useI18n();
  return (
    <div className="lang-switch" role="group" aria-label={tr("nav.language", "Jazyk")}>
      <button data-lang="sk" type="button" className={lang === "sk" ? "active" : ""} onClick={() => setLang("sk")}>SK</button>
      <button data-lang="en" type="button" className={lang === "en" ? "active" : ""} onClick={() => setLang("en")}>EN</button>
    </div>
  );
}

export function ThemeToggle({ ariaLabel }) {
  const { t } = useI18n();
  return (
    <button id="theme-toggle" className="theme-slider" type="button" aria-label={ariaLabel || t("nav.theme")} onClick={(e) => toggleThemeAnimated(e.currentTarget)}>
      <span className="theme-slider__knob">
        <svg className="theme-slider__sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M19 5l-1.5 1.5M6.5 17.5L5 19" /></svg>
        <svg className="theme-slider__moon" viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z" /></svg>
      </span>
    </button>
  );
}
