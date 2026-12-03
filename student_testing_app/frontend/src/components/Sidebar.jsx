import { useEffect, useState } from "react";
import Link from "./Link";
import { useI18n } from "../lib/i18n";
import { getCachedShell, getDashboard, sessionGuard, setCachedShell } from "../lib/session";
import { COURSE_URL } from "../lib/config";

const Svg = ({ children }) => <svg viewBox="0 0 24 24" strokeWidth="1.8">{children}</svg>;

export const ICONS = {
  dashboard: <Svg><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /></Svg>,
  pretest: <Svg><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4" /></Svg>,
  tests: <Svg><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" /><rect x="9" y="3" width="6" height="4" rx="1" /><path d="M9 12l2 2 4-4" /></Svg>,
  stats: <Svg><path d="M3 3v18h18" /><path d="M7 15l3-4 3 2 4-6" /></Svg>,
  profile: <Svg><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></Svg>,
  feedback: <Svg><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" /><rect x="9" y="3" width="6" height="4" rx="1" /><path d="M9 12h6M9 16h4" /></Svg>,
  feedbackForm: <Svg><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></Svg>,
  logout: <Svg><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="M16 17l5-5-5-5" /><path d="M21 12H9" /></Svg>,
  course: <Svg><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></Svg>,
  adminUsers: <Svg><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></Svg>,
  adminFeedback: <Svg><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><path d="M9 13h6M9 17h4" /></Svg>,
  ulohy: <Svg><path d="M8 7l-5 5 5 5" /><path d="M16 7l5 5-5 5" /><path d="M14 4l-4 16" /></Svg>,
  exercises: <Svg><path d="M4 4h11l5 5v11a0 0 0 0 1 0 0H4z" /><path d="M14 4v5h5" /><path d="M8 13l2 2 4-4" /></Svg>,
  adminTests: <Svg><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" /><rect x="9" y="3" width="6" height="4" rx="1" /><path d="M9 14h6M9 17h4" /></Svg>,
  adminExercises: <Svg><path d="M4 4h11l5 5v11H4z" /><path d="M14 4v5h5" /><path d="M8 14h6M8 17h4" /></Svg>,
  materials: <Svg><path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z" /><path d="M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z" /></Svg>,
  adminAssistant: <Svg><rect x="4.5" y="6.5" width="15" height="12.5" rx="4.2" /><path d="M12 3.2v3" /><path d="M9 12h.01M15 12h.01" /><path d="M9.4 15.6c.75.6 1.6.9 2.6.9s1.85-.3 2.6-.9" /></Svg>,
  adminMaterials: <Svg><path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z" /><path d="M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z" /><path d="M15 9h4" /></Svg>,
};

const NAV = [
  { key: "dashboard", href: "/dashboard", i18n: "sb.dashboard" },
  { key: "pretest", href: "/predtest", i18n: "sb.pretest" },
  { key: "exercises", href: "/cvicenia", i18n: "sb.exercises" },
  { key: "ulohy", href: "/ulohy", i18n: "sb.ulohy" },
  { key: "tests", href: "/hlavnytest", i18n: "sb.tests", sectionKey: "tests" },
  { key: "stats", href: "/analyza", i18n: "sb.stats" },
  { key: "materials", href: "/materialy", i18n: "sb.materials", materialsOnly: true },
  { key: "feedbackForm", href: "/feedback-form", i18n: "sb.feedbackForm" },
  { key: "feedback", href: "/feedback", i18n: "sb.feedback", questionnaireOnly: true },
];

const ADMIN_NAV = [
  { key: "adminUsers", href: "/admin-users", i18n: "sb.adminUsers", active: "admin-users" },
  { key: "adminAssistant", href: "/admin-assistant", i18n: "sb.adminAssistant", active: "admin-assistant" },
  { key: "adminExercises", href: "/admin-exercises", i18n: "sb.adminExercises", active: "admin-exercises" },
  { key: "adminTests", href: "/admin-tests", i18n: "sb.adminTests", active: "admin-tests" },
  { key: "adminMaterials", href: "/admin-materials", i18n: "sb.adminMaterials", active: "admin-materials" },
  { key: "adminFeedback", href: "/admin-feedback", i18n: "sb.adminFeedback", active: "admin-feedback" },
];

const MORE_KEYS = ["feedbackForm", "feedback"];

const EXT_ICON = (
  <svg className="sidebar__ext" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 17L17 7" /><path d="M8 7h9v9" />
  </svg>
);

function shellFromDashboard(dash) {
  return {
    student: dash.student || null,
    pretestDone: !!(dash.pretest && dash.pretest.done),
    isAdmin: !!dash.is_admin,
    questionnairePublished: !!dash.questionnaire_published,
    sections: dash.sections || null,
    materialsCount: dash.materials_count || 0,
  };
}

export default function Sidebar({ active, open, setOpen }) {
  const { t, tr } = useI18n();
  const [data, setData] = useState(getCachedShell());

  useEffect(() => {
    let alive = true;
    (async () => {
      const ok = await sessionGuard();
      if (!alive) return;
      if (!ok) { setData(null); return; }
      const dash = await getDashboard();
      if (!alive) return;
      const next = dash && !dash._unauth
        ? shellFromDashboard(dash)
        : { student: null, pretestDone: false, isAdmin: false, questionnairePublished: false, sections: null, materialsCount: 0 };
      setCachedShell(next);
      setData(next);
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && open) setOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  if (!data) return <div id="sidebar-mount" data-active={active}></div>;

  const { student, pretestDone, isAdmin, questionnairePublished, sections, materialsCount } = data;
  const sectionOff = (i) => !!(i.sectionKey && sections && sections[i.sectionKey] === false);
  const navItems = NAV.filter((i) =>
    !(pretestDone && i.key === "pretest") &&
    !(i.questionnaireOnly && !questionnairePublished) &&
    !(i.materialsOnly && !materialsCount && !isAdmin) &&
    !(sectionOff(i) && !isAdmin));

  const linkEl = (item) => (
    <Link key={item.key} className={`sidebar__link ${item.key === active ? "active" : ""}`} href={item.href} aria-current={item.key === active ? "page" : undefined}>
      <span className="ic">{ICONS[item.key]}</span>
      <span>{t(item.i18n)}</span>
      {sectionOff(item) && <span className="sidebar__tag" title={tr("sb.hiddenTitle", "Skryté pre študentov")}>{t("sb.hiddenTag")}</span>}
    </Link>
  );

  const learnItems = navItems.filter((i) => !MORE_KEYS.includes(i.key));
  const moreItems = navItems.filter((i) => MORE_KEYS.includes(i.key));

  const tabKeys = ["dashboard", pretestDone ? "ulohy" : "pretest", "exercises", "tests", "stats"];
  const tabItems = tabKeys.map((k) => navItems.find((i) => i.key === k)).filter(Boolean).slice(0, 5);

  let profile = null;
  if (student) {
    const fullName = (student.name && student.surname)
      ? `${student.name} ${student.surname}`
      : (student.name || student.login || "");
    const initial = ((student.name || student.login || "?")[0] || "?").toUpperCase();
    profile = (
      <Link className={`sidebar__profile${active === "profile" ? " active" : ""}`} href="/profile" title={student.login || ""} aria-current={active === "profile" ? "page" : undefined}>
        <span className="sidebar__profile-avatar" aria-hidden="true">{initial}</span>
        <span className="sidebar__profile-info">
          <span className="sidebar__profile-name">{fullName}</span>
          <span className="sidebar__profile-sub">{t("sb.profileSub")}</span>
        </span>
      </Link>
    );
  }

  return (
    <div id="sidebar-mount" data-active={active}>
      <div className={"sidebar-backdrop" + (open ? " show" : "")} id="sidebar-backdrop" onClick={() => setOpen(false)}></div>
      <aside className={"sidebar" + (open ? " open" : "")} id="sidebar" aria-label={t("sb.menu")}>
        <Link className="sidebar__brand" href="/">
          <img src="/assets/logo.svg" alt="" />
          <span>Adapt<span className="accent-py">Py</span></span>
        </Link>
        <nav className="sidebar__nav">
          <div className="sidebar__section-label">{t("sb.learn")}</div>
          {learnItems.map(linkEl)}
          {moreItems.length > 0 && (
            <>
              <div className="sidebar__section-label">{t("sb.more")}</div>
              {moreItems.map(linkEl)}
            </>
          )}
          {isAdmin && (
            <>
              <div className="sidebar__section-label">{t("sb.adminSection")}</div>
              {ADMIN_NAV.map((item) => (
                <Link key={item.key} className={`sidebar__link ${item.active === active ? "active" : ""}`} href={item.href} aria-current={item.active === active ? "page" : undefined}>
                  <span className="ic">{ICONS[item.key]}</span>
                  <span>{t(item.i18n)}</span>
                </Link>
              ))}
            </>
          )}
        </nav>
        <div className="sidebar__spacer"></div>
        <div className="sidebar__footer">
          <a className="sidebar__link" href={COURSE_URL} target="_blank" rel="noopener">
            <span className="ic">{ICONS.course}</span>
            <span>{t("sb.course")}</span>
            {EXT_ICON}
          </a>
          {profile}
        </div>
      </aside>
      <nav className="tabbar" aria-label={tr("sb.mainSections", "Hlavné sekcie")}>
        {tabItems.map((item) => (
          <Link key={item.key} className={`tabbar__item ${item.key === active ? "active" : ""}`} href={item.href} aria-current={item.key === active ? "page" : undefined}>
            {ICONS[item.key]}
            <span>{t(item.i18n)}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
