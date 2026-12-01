import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import Navbar from "../components/Navbar";
import Link from "../components/Link";
import { useI18n } from "../lib/i18n";
import { useTitle } from "../lib/hooks";
import { accessGranted, getCachedAuth, grantAccess } from "../lib/session";
import { getAccessCode } from "../lib/config";
import { go } from "../lib/nav";

// ukážkový kód na úvodnej stránke - názvy v jazyku používateľa
const DEMO_NAMES = {
  sk: { fn: "bez_duplikatov", arg: "zoznam", seen: "videne", file: "riesenie.py" },
  en: { fn: "remove_duplicates", arg: "items", seen: "seen", file: "solution.py" },
};
const demoCode = ({ fn, arg, seen }) => `<span class="lc-line"><span class="k">def</span> <span class="f">${fn}</span>(${arg}):</span>
<span class="lc-line">    ${seen} = []</span>
<span class="lc-line">    <span class="k">for</span> x <span class="k">in</span> ${arg}:</span>
<span class="lc-line">        <span class="k">if</span> x <span class="k">not in</span> ${seen}:</span>
<span class="lc-line">            ${seen}.append(x)</span>
<span class="lc-line">    <span class="k">return</span> ${seen}</span>
<span class="lc-line"> </span>
<span class="lc-line"><span class="c">&gt;&gt;&gt;</span> ${fn}([<span class="n">3</span>, <span class="n">1</span>, <span class="n">3</span>, <span class="n">2</span>, <span class="n">1</span>])</span>
<span class="lc-line lc-out">[<span class="n">3</span>, <span class="n">1</span>, <span class="n">2</span>]</span>`;

function AccessOverlay() {
  const { t } = useI18n();
  const inputRef = useRef(null);
  const [value, setValue] = useState("");
  const [wrong, setWrong] = useState(false);

  useEffect(() => {
    if (inputRef.current) inputRef.current.focus();
  }, []);

  function validate() {
    const code = getAccessCode();
    if (code !== undefined && value === code) {
      grantAccess();
      window.location.reload();
    } else {
      setWrong(true);
    }
  }

  return (
    <div id="access-overlay" style={{
      position: "fixed", inset: 0, background: "var(--overlay, rgba(8, 12, 18, 0.5))",
      backdropFilter: "blur(10px)", WebkitBackdropFilter: "blur(10px)",
      display: "flex", justifyContent: "center", alignItems: "center", zIndex: 9999, padding: "20px",
    }}>
      <div style={{
        background: "var(--surface)", border: "1px solid var(--card-border, var(--border))",
        padding: "32px 28px 28px", borderRadius: "18px", boxShadow: "var(--shadow-lg)",
        textAlign: "center", width: "100%", maxWidth: "340px",
      }}>
        <img src="/assets/logo.svg" alt="AdaptPy" width="60" height="60" style={{ borderRadius: "14px", marginBottom: "14px" }} />
        <h2 style={{ margin: "0 0 18px", color: "var(--text)", fontSize: "1.375rem" }}>{t("access.title")}</h2>
        <input type="password" id="popup-password" ref={inputRef} placeholder={t("access.placeholder")}
          value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") validate(); }} />
        <button onClick={validate}>{t("access.submit")}</button>
        <p id="popup-error" className="error-message" style={{ display: wrong ? "block" : "none", marginTop: "12px" }}>{t("access.error")}</p>
      </div>
    </div>
  );
}

export default function Landing() {
  const { t, lang } = useI18n();
  useTitle("title.landing");
  const location = useLocation();
  const [ctaHref, setCtaHref] = useState(getCachedAuth() ? "/dashboard" : "/login");
  const [askAccess, setAskAccess] = useState(false);

  useEffect(() => {
    if (accessGranted()) return;
    if (location.pathname !== "/") go("/");
    else setAskAccess(true);
  }, []);

  const steps = ["index.step1", "index.step2", "index.step3", "index.step4", "index.step5"];

  return (
    <>
      <Navbar onAuth={(student) => { if (student) setCtaHref("/dashboard"); }} />
      <main className="landing">
        <section className="landing-hero">
          <div className="landing-brand">
            <img src="/assets/logo.svg" alt="" className="landing-hero__logo" width="44" height="44" />
            <p className="landing-eyebrow">{t("index.subtitle")}</p>
          </div>
          <h1 className="landing-title" dangerouslySetInnerHTML={{ __html: t("index.title") }} />
          <p className="landing-intro">{t("index.intro")}</p>
          <div className="landing-cta">
            <Link className="btn landing-btn" id="cta-btn" href={ctaHref}>{t("index.cta")}</Link>
            <a className="landing-link" href="#how"><span>{t("index.how")}</span>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg></a>
          </div>
          <div className="landing-demo" aria-hidden="true">
            <div className="lc-window">
              <div className="lc-bar">
                <span className="lc-dot"></span><span className="lc-dot"></span><span className="lc-dot"></span>
                <span className="lc-file">{(DEMO_NAMES[lang] || DEMO_NAMES.sk).file}</span>
              </div>
              <pre className="lc-code" dangerouslySetInnerHTML={{ __html: demoCode(DEMO_NAMES[lang] || DEMO_NAMES.sk) }} />
              <div className="lc-badge"><span className="lc-badge__ic"></span><span>{t("index.demoOk")}</span></div>
            </div>
          </div>
        </section>
        <section className="landing-how" id="how">
          <h2 className="landing-h2" data-reveal="">{t("index.how")}</h2>
          <ol className="landing-steps">
            {steps.map((key, i) => (
              <li key={key} className="landing-step" data-reveal="" style={{ "--reveal-delay": i === 0 ? "0s" : `.${String(i * 6).padStart(2, "0")}s` }}>
                <span className="landing-step__num">{i + 1}</span><span>{t(key)}</span>
              </li>
            ))}
          </ol>
        </section>
        <footer className="landing-foot">
          <p>{t("index.thesis")}</p>
        </footer>
      </main>
      {askAccess && <AccessOverlay />}
    </>
  );
}
