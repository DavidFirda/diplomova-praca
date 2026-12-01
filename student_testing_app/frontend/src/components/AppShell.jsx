import { useEffect, useRef, useState } from "react";
import Sidebar from "./Sidebar";
import { LangSwitch, ThemeToggle } from "./Switches";
import { useI18n } from "../lib/i18n";
import { logout } from "../lib/session";

const MENU_IC = (
  <svg viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" width="22" height="22" aria-hidden="true">
    <line x1="4" y1="7" x2="20" y2="7" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="17" x2="20" y2="17" />
  </svg>
);

const LOGOUT_IC = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="M16 17l5-5-5-5" /><path d="M21 12H9" />
  </svg>
);

function TopbarControls({ greetingRef, sidebarOpen, toggleSidebar }) {
  const { t, lang } = useI18n();
  const barRef = useRef(null);
  const [title, setTitle] = useState("");
  const [scrolled, setScrolled] = useState(false);
  const [showTitle, setShowTitle] = useState(false);

  useEffect(() => {
    const h1 = greetingRef.current && greetingRef.current.querySelector("h1");
    const sync = () => { if (h1) setTitle(h1.textContent.replace(/\s+/g, " ").trim()); };
    sync();
    let mo = null;
    if (h1 && "MutationObserver" in window) {
      mo = new MutationObserver(sync);
      mo.observe(h1, { childList: true, subtree: true, characterData: true });
    }
    let ticking = false;
    const update = () => {
      ticking = false;
      const bar = barRef.current;
      if (!bar) return;
      setScrolled(window.scrollY > 2);
      const barH = bar.offsetHeight || 56;
      setShowTitle(h1 ? h1.getBoundingClientRect().bottom < barH : false);
    };
    const onScroll = () => {
      if (!ticking) { ticking = true; requestAnimationFrame(update); }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", update, { passive: true });
    update();
    return () => {
      if (mo) mo.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", update);
    };
  }, [greetingRef, lang]);

  return (
    <div
      className={"app-topbar__actions" + (scrolled ? " is-scrolled" : "") + (showTitle ? " show-title" : "")}
      id="topbar-controls"
      ref={barRef}
    >
      <button className="topbar-hamburger" type="button" onClick={toggleSidebar} aria-label={t("sb.menu")} aria-expanded={sidebarOpen ? "true" : "false"} aria-controls="sidebar">
        {MENU_IC}
      </button>
      <span className="topbar-title" aria-hidden="true">{title}</span>
      <div className="topbar-switches">
        <LangSwitch />
        <ThemeToggle ariaLabel={t("nav.theme")} />
        <span className="topbar-sep" aria-hidden="true"></span>
        <button className="topbar-logout" type="button" onClick={logout} aria-label={t("sb.logout")}>
          {LOGOUT_IC}<span>{t("sb.logout")}</span>
        </button>
      </div>
    </div>
  );
}

export default function AppShell({ active, mainClass = "app-main", greeting, children }) {
  const greetingRef = useRef(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <div className="app-shell">
      <Sidebar active={active} open={sidebarOpen} setOpen={setSidebarOpen} />
      <main className={mainClass}>
        <div className="app-topbar">
          <div className="app-topbar__greeting" ref={greetingRef}>{greeting}</div>
          <TopbarControls greetingRef={greetingRef} sidebarOpen={sidebarOpen} toggleSidebar={() => setSidebarOpen((o) => !o)} />
        </div>
        {children}
      </main>
    </div>
  );
}
