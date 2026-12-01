import { useRef, useState } from "react";
import { useSearchParams } from "react-router";
import Navbar from "../components/Navbar";
import AuthHero from "../components/AuthHero";
import PwField from "../components/PwField";
import { tr, useI18n } from "../lib/i18n";
import { useTitle } from "../lib/hooks";
import { apiText } from "../lib/apiText";
import { errText, msg } from "../lib/auth";
import { go } from "../lib/nav";

export default function ResetPassword() {
  const { t } = useI18n();
  useTitle("title.resetPassword");
  const [params] = useSearchParams();
  const buddies = useRef(null);
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);

  async function submit(e) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (pw !== pw2) {
      setError(msg(tr("msg.passwordsMismatch", "Heslá sa nezhodujú.")));
      return;
    }
    const uid = params.get("uid");
    const tokenParam = params.get("token");
    if (!uid || !tokenParam) {
      setError(msg(tr("msg.invalidLink", "Odkaz je neplatný. Vyžiadaj si prosím nový.")));
      return;
    }
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uid, token: tokenParam, new_password: pw }),
      });
      const data = await response.json();
      if (response.ok) {
        setInfo(apiText(data, "message") + " " + tr("reset.redirect", "Presmerúvam ťa na prihlásenie…"));
        setTimeout(() => go("/login"), 2000);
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
        <div className="auth-card auth-card--reverse">
          <AuthHero right ref={buddies} title={t("reset.heroTitle")} subtitle={t("reset.heroSubtitle")} error={error} />
          <div className="auth-panel">
            <h1>{t("reset.title")}</h1>
            <p className="auth-switch-line">{t("reset.hint")}</p>
            <form id="reset-password-form" onSubmit={submit}>
              <label htmlFor="new_password">{t("reset.newLabel")}</label>
              <PwField id="new_password" buddiesRef={buddies} inputProps={{
                autoComplete: "new-password", placeholder: "••••••••", required: true, minLength: 8,
                value: pw, onChange: (e) => setPw(e.target.value),
              }} />
              <label htmlFor="new_password_confirm">{t("reset.confirmLabel")}</label>
              <PwField id="new_password_confirm" buddiesRef={buddies} inputProps={{
                autoComplete: "new-password", placeholder: "••••••••", required: true, minLength: 8,
                value: pw2, onChange: (e) => setPw2(e.target.value),
              }} />
              <button type="submit">{t("reset.submit")}</button>
            </form>
            <p id="info-message" className="info-message" style={{ display: info != null ? "block" : "none" }}>{info}</p>
            <p id="error-message" className="error-message" style={{ display: error ? "block" : "none" }}>{error ? error.text : ""}</p>
          </div>
        </div>
      </div>
    </>
  );
}
