import { useEffect, useRef, useState } from "react";
import Navbar from "../components/Navbar";
import AuthHero from "../components/AuthHero";
import PwField from "../components/PwField";
import Link from "../components/Link";
import { tr, useI18n } from "../lib/i18n";
import { useAccessCheck, useTitle } from "../lib/hooks";
import { errText, fmtTime, LOCKOUT_KEY, msg } from "../lib/auth";
import { markTabSession } from "../lib/session";
import { go } from "../lib/nav";

export default function Login() {
  const { t } = useI18n();
  useTitle("title.login");
  useAccessCheck();
  const buddies = useRef(null);
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [locked, setLocked] = useState(false);
  const timer = useRef(null);

  function startLockout(seconds, skipStore) {
    let remaining = Math.max(1, parseInt(seconds, 10) || 60);
    if (!skipStore) {
      try { localStorage.setItem(LOCKOUT_KEY, String(Date.now() + remaining * 1000)); } catch (e) {}
    }
    if (timer.current) clearInterval(timer.current);
    setLocked(true);
    setError({ lock: remaining, id: Math.random() });
    timer.current = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(timer.current);
        timer.current = null;
        try { localStorage.removeItem(LOCKOUT_KEY); } catch (e) {}
        setLocked(false);
        setError(msg(tr("auth.canRetryNow", "Teraz to môžeš skúsiť znova.")));
        return;
      }
      setError({ lock: remaining, id: Math.random() });
    }, 1000);
  }

  useEffect(() => {
    try {
      const until = parseInt(localStorage.getItem(LOCKOUT_KEY), 10);
      if (until) {
        const remainingMs = until - Date.now();
        if (remainingMs > 0) startLockout(Math.ceil(remainingMs / 1000), true);
        else localStorage.removeItem(LOCKOUT_KEY);
      }
    } catch (e) {}
    return () => { if (timer.current) clearInterval(timer.current); };
  }, []);

  async function submit(e) {
    e.preventDefault();
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ login, password }),
      });
      const data = await response.json();
      if (response.ok && data.student) {
        localStorage.setItem("student_id", data.student.id);
        markTabSession();
        if (buddies.current) buddies.current.cheer();
        setTimeout(() => go("/dashboard"), 650);
      } else if (response.status === 429) {
        startLockout(data.retry_after || 60);
      } else {
        setError(msg(errText(data)));
      }
    } catch (err) {
      setError(msg(tr("msg.serverError", "Chyba pripojenia k serveru.")));
    }
  }

  return (
    <>
      <Navbar />
      <div className="auth-wrap">
        <div className="auth-card">
          <AuthHero ref={buddies} title={t("login.heroTitle")} subtitle={t("login.heroSubtitle")} error={error} />
          <div className="auth-panel">
            <h1>{t("login.title")}</h1>
            <p className="auth-switch-line">
              <span>{t("login.noAccountQ")}</span>
              {" "}
              <Link href="/register">{t("login.signup")}</Link>
            </p>
            <form id="login-form" onSubmit={submit}>
              <label htmlFor="login">{t("login.identifier")}</label>
              <input type="text" id="login" autoComplete="username" placeholder={tr("ph.loginOrEmail", "meno alebo email")} required value={login} onChange={(e) => setLogin(e.target.value)} />
              <label htmlFor="password">{t("login.password")}</label>
              <PwField id="password" buddiesRef={buddies} inputProps={{
                autoComplete: "current-password", placeholder: "••••••••", required: true,
                value: password, onChange: (e) => setPassword(e.target.value),
              }} />
              <button type="submit" id="loginButton" disabled={locked} style={locked ? { opacity: 0.6, cursor: "not-allowed" } : undefined}>
                {t("login.submit")}
              </button>
            </form>
            <p id="error-message" className="error-message" style={{ display: error ? "block" : "none" }}>
              {error && error.lock != null ? (
                <>
                  <span style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{tr("auth.retryIn", "Skús to znova o") + " " + fmtTime(error.lock)}</span>
                  <br />
                  {tr("auth.tooManyLogin", "Príliš veľa pokusov o prihlásenie.")}
                </>
              ) : error ? error.text : null}
            </p>
            <span className="bottom-link"><Link href="/forgot-password">{t("login.forgot")}</Link></span>
          </div>
        </div>
      </div>
    </>
  );
}
