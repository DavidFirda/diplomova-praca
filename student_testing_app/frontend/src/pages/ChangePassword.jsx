import { useState } from "react";
import AppShell from "../components/AppShell";
import Link from "../components/Link";
import { tr, useI18n } from "../lib/i18n";
import { useTitle } from "../lib/hooks";
import { apiText } from "../lib/apiText";
import { go } from "../lib/nav";

export default function ChangePassword() {
  const { t } = useI18n();
  useTitle("title.changePassword");
  const [form, setForm] = useState({ current: "", next: "", confirm: "" });
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (form.next !== form.confirm) {
      setError(tr("msg.passwordsMismatch", "Nové heslá sa nezhodujú."));
      return;
    }
    try {
      const response = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ current_password: form.current, new_password: form.next }),
      });
      const data = await response.json();
      if (response.ok) {
        setInfo(apiText(data, "message") + " " + tr("change.redirect", "Presmerúvam na dashboard…"));
        setForm({ current: "", next: "", confirm: "" });
        setTimeout(() => go("/dashboard"), 1500);
      } else if (response.status === 401) {
        setError(tr("change.unauthorized", "Nie si prihlásený, alebo je aktuálne heslo nesprávne. Prihlás sa prosím znova."));
      } else {
        setError(apiText(data, "error") || tr("msg.unknownError", "Neznáma chyba."));
      }
    } catch (err) {
      setError(tr("msg.serverError", "Chyba pripojenia k serveru."));
    }
  }

  return (
    <AppShell active="profile" mainClass="app-main app-main--centered" greeting={<h1>{t("change.title")}</h1>}>
      <div className="centered-card">
        <div className="card">
          <form id="change-password-form" onSubmit={submit}>
            <label htmlFor="current_password">{t("change.current")}</label>
            <input type="password" id="current_password" autoComplete="current-password" required value={form.current} onChange={set("current")} />
            <label htmlFor="new_password">{t("change.new")}</label>
            <input type="password" id="new_password" autoComplete="new-password" required minLength={8} value={form.next} onChange={set("next")} />
            <label htmlFor="new_password_confirm">{t("change.confirm")}</label>
            <input type="password" id="new_password_confirm" autoComplete="new-password" required minLength={8} value={form.confirm} onChange={set("confirm")} />
            <button type="submit">{t("change.submit")}</button>
          </form>
          <p id="info-message" className="info-message" style={{ display: info != null ? "block" : "none" }}>{info}</p>
          <p id="error-message" className="error-message" style={{ display: error != null ? "block" : "none" }}>{error}</p>
          <span className="bottom-link"><Link href="/forgot-password">{t("change.forgot")}</Link></span>
          <hr className="divider" />
          <Link className="btn btn--secondary" href="/dashboard">{t("change.back")}</Link>
        </div>
      </div>
    </AppShell>
  );
}
