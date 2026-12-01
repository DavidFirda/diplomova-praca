import { useEffect, useState } from "react";
import Link from "./Link";
import { LangSwitch, ThemeToggle } from "./Switches";
import { useI18n } from "../lib/i18n";
import { getCachedAuth, logout, setCachedAuth } from "../lib/session";

async function getAuthState() {
  try {
    const r = await fetch("/api/auth/me", { credentials: "include" });
    if (r.ok) {
      const data = await r.json();
      return data.student || null;
    }
  } catch (e) {}
  return null;
}

export default function Navbar({ onAuth }) {
  const { t } = useI18n();
  const [student, setStudent] = useState(getCachedAuth());

  useEffect(() => {
    let alive = true;
    getAuthState().then((s) => {
      if (!alive) return;
      setCachedAuth(s);
      setStudent(s);
      if (onAuth) onAuth(s);
    });
    return () => { alive = false; };
  }, []);

  if (student === undefined) return <div id="navbar"></div>;

  const displayName = student ? (student.name ? student.name : student.login) : "";
  return (
    <div id="navbar">
      <nav className="navbar">
        <Link className="navbar__brand" href="/">
          <img src="/assets/logo.svg" alt="" className="navbar__brand-logo" width="34" height="34" />
          <span>Adapt<span className="navbar__brand-accent">Py</span></span>
        </Link>
        <div className="navbar__actions">
          <LangSwitch />
          <ThemeToggle />
          {student ? (
            <>
              <Link href="/dashboard" className="navbar__user" title={displayName}>
                <span className="navbar__user-avatar">{(displayName[0] || "?").toUpperCase()}</span>
                <span className="navbar__user-name">{displayName}</span>
              </Link>
              <button className="icon-btn" type="button" onClick={logout}>{t("nav.logout")}</button>
            </>
          ) : (
            <Link href="/login" className="icon-btn">{t("nav.login")}</Link>
          )}
        </div>
      </nav>
    </div>
  );
}
