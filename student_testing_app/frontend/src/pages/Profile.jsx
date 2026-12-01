import { useEffect, useState } from "react";
import AppShell from "../components/AppShell";
import Link from "../components/Link";
import { tr, useI18n } from "../lib/i18n";
import { useTitle } from "../lib/hooks";
import { go } from "../lib/nav";

const EMPTY = { name: "", surname: "", email: "", login: "" };

export default function Profile() {
  const { t } = useI18n();
  useTitle("AdaptPy – Profil");
  const [form, setForm] = useState(EMPTY);
  const [role, setRole] = useState(null);
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const fill = (s) => setForm({ name: s.name || "", surname: s.surname || "", email: s.email || "", login: s.login || "" });

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch("/api/auth/me", { credentials: "include" });
        if (r.status === 401) { go("/login"); return; }
        const data = await r.json();
        const s = data.student || {};
        fill(s);
        setRole((s.role || "user").toLowerCase());
      } catch (e) {
        go("/login");
      }
    })();
  }, []);

  async function save(e) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    try {
      const r = await fetch("/api/auth/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(form),
      });
      const data = await r.json();
      if (r.ok) {
        setInfo(tr("profile.saved", "Profil bol uložený."));
        if (data.student) fill(data.student);
      } else if (r.status === 401) {
        go("/login");
      } else {
        setError(data.error || tr("msg.serverError", "Chyba."));
      }
    } catch (err) {
      setError(tr("msg.serverError", "Chyba pripojenia k serveru."));
    }
  }

  let roleLabel = "user";
  if (role) {
    const key = role === "admin" ? "role.admin" : "role.user";
    roleLabel = t(key);
  }

  return (
    <AppShell
      active="profile"
      mainClass="app-main app-main--centered"
      greeting={<><h1>{t("profile.title")}</h1><p>{t("profile.subtitle")}</p></>}
    >
      <div className="centered-card">
        <div className="card">
          <div className="profile-role-row">
            <span>{t("profile.role")}</span>:
            {" "}
            <span className={"role-badge" + (role === "admin" ? " role-badge--admin" : "")} id="p-role-badge">
              <span id="p-role-label">{roleLabel}</span>
            </span>
          </div>
          <form id="profile-form" onSubmit={save}>
            <label htmlFor="p-name">{t("profile.name")}</label>
            <input id="p-name" type="text" autoComplete="given-name" value={form.name} onChange={set("name")} />
            <label htmlFor="p-surname">{t("profile.surname")}</label>
            <input id="p-surname" type="text" autoComplete="family-name" value={form.surname} onChange={set("surname")} />
            <label htmlFor="p-email">{t("profile.email")}</label>
            <input id="p-email" type="email" autoComplete="email" value={form.email} onChange={set("email")} />
            <label htmlFor="p-login">{t("profile.login")}</label>
            <input id="p-login" type="text" autoComplete="username" value={form.login} onChange={set("login")} />
            <button type="submit">{t("profile.save")}</button>
          </form>
          <p id="info-message" className="info-message" style={{ display: info != null ? "block" : "none" }}>{info}</p>
          <p id="error-message" className="error-message" style={{ display: error != null ? "block" : "none" }}>{error}</p>
          <hr className="divider" />
          <Link className="btn btn--secondary" href="/change-password">{t("profile.changePassword")}</Link>
        </div>
      </div>
    </AppShell>
  );
}
