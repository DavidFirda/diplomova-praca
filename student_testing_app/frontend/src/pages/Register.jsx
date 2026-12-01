import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import Navbar from "../components/Navbar";
import AuthHero from "../components/AuthHero";
import PwField from "../components/PwField";
import Link from "../components/Link";
import { getLang, tr, useI18n } from "../lib/i18n";
import { useTitle } from "../lib/hooks";
import { errText, msg } from "../lib/auth";
import { accessGranted, grantAccess } from "../lib/session";
import { go } from "../lib/nav";

const FB = {
  "invite.only": { sk: "Registrácia je možná len na pozvánku od administrátora.", en: "Registration is by invitation from an administrator only." },
  "invite.onlyHint": { sk: "Ak si pozvánku dostal/a e-mailom, otvor odkaz z e-mailu.", en: "If you received an invitation by e-mail, open the link from it." },
  "invite.invalid": { sk: "Pozvánka je neplatná.", en: "The invitation is invalid." },
  "invite.used": { sk: "Táto pozvánka už bola použitá.", en: "This invitation has already been used." },
  "invite.expired": { sk: "Platnosť pozvánky vypršala. Požiadaj administrátora o novú.", en: "The invitation has expired. Ask an administrator for a new one." },
  "invite.welcome": { sk: "Pozvánka je platná – dokonči registráciu.", en: "Invitation is valid – complete your registration." },
  "invite.done": { sk: "Registrácia úspešná! Teraz sa môžeš prihlásiť.", en: "Registration successful! You can now log in." },
  "invite.err": { sk: "Chyba pripojenia k serveru.", en: "Server connection error." },
};

function it(key) {
  const v = tr(key, null);
  if (v) return v;
  return (FB[key] || {})[getLang()] || (FB[key] || {}).sk || key;
}

export default function Register() {
  const { t } = useI18n();
  useTitle("title.register");
  const [params] = useSearchParams();
  const [token] = useState(() => {
    const value = (params.get("invite") || "").trim();
    if (value) grantAccess();
    return value;
  });
  const buddies = useRef(null);
  const [form, setForm] = useState({ name: "", surname: "", login: "", email: "", password: "" });
  const [emailLocked, setEmailLocked] = useState(false);
  const [inviteValid, setInviteValid] = useState(false);
  const [banner, setBanner] = useState(null);
  const [locked, setLocked] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  useEffect(() => {
    if (!accessGranted()) { go("/"); return; }
    let alive = true;
    (async () => {
      if (!token) {
        let mode = "invite";
        try { mode = (await (await fetch("/api/invites/mode")).json()).mode; } catch (e) {}
        if (!alive) return;
        if (mode !== "open") {
          setBanner({ text: it("invite.only"), ok: false });
          setLocked({ hint: it("invite.onlyHint") });
        }
        return;
      }
      let info;
      try {
        info = await (await fetch("/api/invites/check?token=" + encodeURIComponent(token))).json();
      } catch (e) {
        if (!alive) return;
        setBanner({ text: it("invite.err"), ok: false });
        setLocked({ hint: null });
        return;
      }
      if (!alive) return;
      if (!info.valid) {
        setBanner({ text: it("invite." + (info.reason || "invalid")), ok: false });
        setLocked({ hint: null });
        return;
      }
      setBanner({ text: it("invite.welcome"), ok: true });
      setForm((f) => ({ ...f, email: info.email, name: info.name || f.name, surname: info.surname || f.surname }));
      setEmailLocked(true);
      setInviteValid(true);
    })();
    return () => { alive = false; };
  }, []);

  async function submitInvite() {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/invites/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ token, name: form.name, surname: form.surname, login: form.login, password: form.password }),
      });
      const d = await r.json();
      if (r.ok && d.student) {
        alert(it("invite.done"));
        go("/login");
        return;
      }
      let text = d.error || it("invite.err");
      if (d.error_key) {
        const v = tr(d.error_key, null);
        if (v) text = v;
      }
      setError(msg(text));
    } catch (x) {
      setError(msg(it("invite.err")));
    } finally {
      setBusy(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    if (inviteValid) { submitInvite(); return; }
    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(form),
      });
      const data = await response.json();
      if (response.ok && data.student) {
        if (buddies.current) buddies.current.cheer();
        setTimeout(() => {
          alert(it("invite.done"));
          go("/login");
        }, 750);
      } else {
        setError(msg(errText(data)));
      }
    } catch (err) {
      setError(msg(tr("msg.serverError", "Chyba pripojenia k serveru.")));
    }
  }

  const bannerStyle = banner ? {
    display: "block", margin: "0 0 14px", padding: "10px 14px", borderRadius: "10px", fontWeight: 600, fontSize: ".9rem",
    background: banner.ok ? "var(--success-soft, #e6f7ee)" : "var(--danger-soft, #fdecec)",
    color: banner.ok ? "var(--success, #1a7f4b)" : "var(--danger, #c62828)",
  } : { display: "none", margin: "0 0 14px", padding: "10px 14px", borderRadius: "10px", fontWeight: 600, fontSize: ".9rem" };

  return (
    <>
      <Navbar />
      <div className="auth-wrap">
        <div className="auth-card auth-card--reverse">
          <AuthHero right ref={buddies} title={t("register.heroTitle")} subtitle={t("register.heroSubtitle")} error={error} />
          <div className="auth-panel">
            <h1>{t("register.title")}</h1>
            <p className="auth-switch-line">
              <span>{t("register.haveAccountQ")}</span>
              {" "}
              <Link href="/login">{t("register.signin")}</Link>
            </p>
            <p id="invite-banner" style={bannerStyle}>{banner ? banner.text : ""}</p>
            {locked && locked.hint && (
              <p style={{ color: "var(--text-muted)", fontSize: ".9rem", marginTop: "8px" }}>{locked.hint}</p>
            )}
            <form id="register-form" onSubmit={submit} style={locked ? { display: "none" } : undefined}>
              <label htmlFor="name">{t("register.name")}</label>
              <input type="text" id="name" autoComplete="given-name" placeholder={tr("ph.name", "Tvoje meno")} required value={form.name} onChange={set("name")} />
              <label htmlFor="surname">{t("register.surname")}</label>
              <input type="text" id="surname" autoComplete="family-name" placeholder={tr("ph.surname", "Tvoje priezvisko")} required value={form.surname} onChange={set("surname")} />
              <label htmlFor="login">{t("register.login")}</label>
              <input type="text" id="login" autoComplete="username" placeholder={tr("ph.login", "prihlasovacie meno")} required value={form.login} onChange={set("login")} />
              <label htmlFor="email">{t("register.email")}</label>
              <input type="email" id="email" autoComplete="email" placeholder={tr("ph.email", "meno@email.sk")} required value={form.email} onChange={set("email")}
                readOnly={emailLocked} style={emailLocked ? { opacity: ".75" } : undefined} />
              <label htmlFor="password">{t("register.password")}</label>
              <PwField id="password" buddiesRef={buddies} inputProps={{
                autoComplete: "new-password", placeholder: "••••••••", required: true, minLength: 8,
                value: form.password, onChange: set("password"),
              }} />
              <button type="submit" disabled={busy}>{t("register.submit")}</button>
            </form>
            <p id="error-message" className="error-message" style={{ display: error ? "block" : "none" }}>{error ? error.text : ""}</p>
          </div>
        </div>
      </div>
    </>
  );
}
