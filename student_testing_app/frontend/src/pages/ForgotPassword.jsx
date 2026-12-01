import { useRef, useState } from "react";
import Navbar from "../components/Navbar";
import AuthHero from "../components/AuthHero";
import Link from "../components/Link";
import { tr, useI18n } from "../lib/i18n";
import { useTitle } from "../lib/hooks";
import { errText, msg } from "../lib/auth";

export default function ForgotPassword() {
  const { t } = useI18n();
  useTitle("title.forgotPassword");
  const buddies = useRef(null);
  const [email, setEmail] = useState("");
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);

  async function submit(e) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await response.json();
      if (response.ok) {
        let text = data.message;
        if (data.message_key) {
          const v = tr(data.message_key, null);
          if (v) text = v;
        }
        setInfo(text);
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
          <AuthHero ref={buddies} title={t("forgot.heroTitle")} subtitle={t("forgot.heroSubtitle")} error={error} />
          <div className="auth-panel">
            <h1>{t("forgot.title")}</h1>
            <p className="auth-switch-line">
              <span>{t("forgot.remembered")}</span>
              {" "}
              <Link href="/login">{t("forgot.backToLogin")}</Link>
            </p>
            <form id="forgot-password-form" onSubmit={submit}>
              <label htmlFor="email">{t("forgot.emailLabel")}</label>
              <input type="email" id="email" autoComplete="email" placeholder={tr("ph.email", "meno@email.sk")} required value={email} onChange={(e) => setEmail(e.target.value)} />
              <button type="submit">{t("forgot.submit")}</button>
            </form>
            <p id="info-message" className="info-message" style={{ display: info != null ? "block" : "none" }}>{info}</p>
            <p id="error-message" className="error-message" style={{ display: error ? "block" : "none" }}>{error ? error.text : ""}</p>
          </div>
        </div>
      </div>
    </>
  );
}
