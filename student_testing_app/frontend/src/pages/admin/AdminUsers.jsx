import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import AppShell from "../../components/AppShell";
import Link from "../../components/Link";
import { locale, useI18n } from "../../lib/i18n";
import { useAdminGuard, useTitle } from "../../lib/hooks";

const fmt = (iso) => {
  if (!iso) return "–";
  const d = new Date(iso + (iso.endsWith("Z") ? "" : "Z"));
  return isNaN(d) ? "–" : d.toLocaleDateString(locale());
};

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (x) {}
    ta.remove();
    return ok;
  }
}

function useHint(ms) {
  const [hint, setHintState] = useState({ text: "", cls: "admin-hint" });
  const timer = useRef(null);
  function show(text, ok) {
    setHintState({ text, cls: "admin-hint " + (ok ? "admin-hint--ok" : "admin-hint--err") });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHintState({ text: "", cls: "admin-hint" }), ms);
  }
  useEffect(() => () => clearTimeout(timer.current), []);
  return [hint, show];
}

function CopyButton({ text, className, children, id }) {
  const [flash, setFlash] = useState(false);
  return (
    <button className={className} id={id} onClick={async () => {
      if (await copy(text)) {
        setFlash(true);
        setTimeout(() => setFlash(false), 1200);
      }
    }}>{flash ? "✓" : children}</button>
  );
}

const RES = {
  created: ["inv.rCreated", "Vytvorená"], renewed: ["inv.rRenewed", "Obnovená"],
  already_registered: ["inv.rExisting", "Už má účet"], invalid: ["inv.rInvalid", "Neplatný e-mail"],
};

function Invites({ isAdmin }) {
  const { t, tr } = useI18n();
  const [data, setData] = useState({ invitations: [], stats: {}, mode: "invite" });
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [hint, showHint] = useHint(4000);
  const [modalOpen, setModalOpen] = useState(false);
  const [emails, setEmails] = useState("");
  const [group, setGroup] = useState("");
  const [days, setDays] = useState("7");
  const [mail, setMail] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);
  const emailsRef = useRef(null);

  async function load() {
    try {
      const r = await fetch("/api/admin/invitations", { credentials: "include" });
      if (!r.ok) { setLoadError(true); return; }
      setData(await r.json());
      setLoadError(false);
      setLoaded(true);
    } catch (e) {
      setLoadError(true);
    }
  }

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin]);

  useEffect(() => {
    if (modalOpen && emailsRef.current) emailsRef.current.focus();
  }, [modalOpen]);

  const statusLabel = (s) => (s === "registered" ? tr("inv.registered", "Zaregistrovaný")
    : s === "expired" ? tr("inv.expired", "Vypršalo")
      : tr("inv.pending", "Čaká na registráciu"));

  async function resend(id) {
    const sendMail = confirm(tr("inv.confirmMail", "Poslať aj e-mail? (OK = poslať e-mail, Zrušiť = len vygenerovať odkaz)"));
    const r = await fetch(`/api/admin/invitations/${id}/resend`, {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ send_email: sendMail }),
    });
    const d = await r.json();
    if (!r.ok) { showHint(d.error || tr("adminU.error", "Chyba."), false); return; }
    await copy(d.link);
    await load();
    showHint(tr("inv.linkCopied", "Nový odkaz bol skopírovaný do schránky.") + (sendMail ? " " + tr("inv.mailSent", "E-mail bol odoslaný.") : ""), true);
  }

  async function del(id, email) {
    if (!confirm(tr("inv.confirmDel", "Zrušiť pozvánku pre") + ` ${email}?`)) return;
    const r = await fetch(`/api/admin/invitations/${id}`, { method: "DELETE", credentials: "include" });
    if (r.ok) load(); else showHint(tr("adminU.error", "Chyba."), false);
  }

  function openAdd() {
    setResult(null);
    setModalOpen(true);
  }

  function closeAdd() {
    setModalOpen(false);
    load();
  }

  async function submit() {
    if (!emails.trim()) { setResult({ error: tr("inv.needEmail", "Zadaj aspoň jeden e-mail.") }); return; }
    setSubmitting(true);
    try {
      const r = await fetch("/api/admin/invitations", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emails, group, expires_days: days, send_email: mail }),
      });
      const d = await r.json();
      if (!r.ok) { setResult({ error: d.error || tr("adminU.error", "Chyba.") }); return; }
      setResult({ results: d.results });
      setEmails("");
    } catch (e) {
      setResult({ error: tr("msg.serverError", "Chyba pripojenia k serveru.") });
    } finally {
      setSubmitting(false);
    }
  }

  const s = data.stats || {};
  let table = null;
  if (loadError) table = <p className="admin-loading">{tr("adminU.error", "Chyba načítania.")}</p>;
  else if (loaded && !data.invitations.length) table = <p className="admin-muted">{tr("inv.empty", "Zatiaľ žiadne pozvánky.")}</p>;
  else if (loaded) {
    table = (
      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead><tr>
            <th>{tr("adminU.email", "Email")}</th>
            <th className="admin-hide-sm">{tr("inv.group", "Skupina")}</th>
            <th>{tr("inv.status", "Stav")}</th>
            <th className="admin-hide-sm">{tr("inv.until", "Platí do / registrácia")}</th>
            <th>{tr("adminU.actions", "Akcie")}</th>
          </tr></thead>
          <tbody>
            {data.invitations.map((i) => (
              <tr key={i.id}>
                <td><strong>{i.email}</strong>{(i.name || i.surname) ? <><br /><span className="admin-muted">{(i.name + " " + i.surname).trim()}</span></> : null}</td>
                <td className="admin-hide-sm">{i.group}</td>
                <td><span className={`inv-badge inv-badge--${i.status}`}>{statusLabel(i.status)}</span></td>
                <td className="admin-hide-sm">{i.status === "registered" ? fmt(i.used_at) : fmt(i.expires_at)}</td>
                <td>
                  <div className="admin-actions">
                    {i.status !== "registered" && (
                      <button className="btn btn--secondary btn--sm" onClick={() => resend(i.id)}>{tr("inv.resend", "Nový odkaz / poslať znova")}</button>
                    )}
                    <button className="btn btn--danger-outline btn--sm" onClick={() => del(i.id, i.email)}>{tr("adminU.delete", "Vymazať")}</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  const links = result && result.results ? result.results.filter((x) => x.link).map((x) => `${x.email}\t${x.link}`).join("\n") : "";

  return (
    <>
      <div className="card inv-card" id="admin-invites-card">
        <h2 className="inv-card__title">{t("inv.title")}</h2>
        <div className="inv-stats">
          <span className="inv-chip"><span>{t("inv.total")}</span>: <b id="inv-stat-total">{s.total || 0}</b></span>
          <span className="inv-chip"><span>{t("inv.pending")}</span>: <b id="inv-stat-pending">{s.pending || 0}</b></span>
          <span className="inv-chip"><span>{t("inv.registered")}</span>: <b id="inv-stat-registered">{s.registered || 0}</b></span>
          <span className="inv-chip"><span>{t("inv.expired")}</span>: <b id="inv-stat-expired">{s.expired || 0}</b></span>
          <button type="button" className="btn btn--sm inv-add-btn" id="inv-add" onClick={openAdd}>{t("inv.addBtn")}</button>
        </div>
        <p className="inv-mode" id="inv-mode">
          {loaded ? (data.mode === "open"
            ? tr("inv.modeOpen", "Režim registrácie: voľná (každý sa môže zaregistrovať).")
            : tr("inv.modeInvite", "Režim registrácie: len na pozvánku.")) : ""}
        </p>
        <div id="inv-table-wrap">{table}</div>
        <p className={hint.cls} id="inv-hint">{hint.text}</p>
      </div>

      {createPortal(<div className="admin-modal" id="inv-modal" style={{ display: modalOpen ? "flex" : "none" }}>
        <div className="admin-modal__backdrop" id="inv-backdrop" onClick={closeAdd}></div>
        <div className="admin-modal__panel">
          <div className="admin-modal__header">
            <h2>{t("inv.add")}</h2>
            <button type="button" className="icon-btn" id="inv-close" aria-label={tr("common.close", "Zavrieť")} onClick={closeAdd}>✕</button>
          </div>
          <div className="admin-modal__body inv-form">
            <label htmlFor="inv-emails">{t("inv.emails")}</label>
            <textarea id="inv-emails" spellCheck="false" placeholder={tr("inv.emailsPh", "jan.novak@student.sk\neva@student.sk, Eva, Malá")} ref={emailsRef}
              value={emails} onChange={(e) => setEmails(e.target.value)}></textarea>
            <div className="inv-note">{t("inv.csvHint")}</div>
            <div className="inv-row">
              <div>
                <label htmlFor="inv-group">{t("inv.group")}</label>
                <input type="text" id="inv-group" placeholder={tr("inv.groupPh", "napr. Cvičenie A")} value={group} onChange={(e) => setGroup(e.target.value)} />
              </div>
              <div>
                <label htmlFor="inv-days">{t("inv.days")}</label>
                <input type="number" id="inv-days" min="1" max="60" value={days} onChange={(e) => setDays(e.target.value)} />
              </div>
            </div>
            <label className="inv-check"><input type="checkbox" id="inv-mail" checked={mail} onChange={(e) => setMail(e.target.checked)} /> <span>{t("inv.sendMail")}</span></label>
            <div className="inv-buttons">
              <button type="button" className="btn" id="inv-submit" disabled={submitting} onClick={submit}>{t("inv.create")}</button>
              <button type="button" className="btn btn--secondary" id="inv-cancel" onClick={closeAdd}>{t("inv.close")}</button>
            </div>
            <div id="inv-result">
              {result && result.error && <p className="error-message" style={{ display: "block" }}>{result.error}</p>}
              {result && result.results && (
                <>
                  <div className="inv-res"><table><tbody>
                    {result.results.map((x, i) => (
                      <tr key={i}>
                        <td>{x.email}</td>
                        <td>{tr(RES[x.result][0], RES[x.result][1])}{x.mailed ? " ✉" : ""}</td>
                        <td>{x.link ? <div className="inv-link" title={x.link}>{x.link}</div> : null}</td>
                        <td>{x.link ? <CopyButton className="btn btn--secondary btn--sm" text={x.link}>{tr("inv.copy", "Kopírovať")}</CopyButton> : null}</td>
                      </tr>
                    ))}
                  </tbody></table></div>
                  {links && <CopyButton className="btn btn--secondary btn--sm inv-copyall" id="inv-copyall" text={links}>{tr("inv.copyAll", "Kopírovať všetky odkazy")}</CopyButton>}
                  <div className="inv-note">{tr("inv.linksOnce", "Odkazy sa zobrazia len teraz – neskôr ich dostaneš cez „Nový odkaz“.")}</div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>, document.body)}
    </>
  );
}

export default function AdminUsers() {
  const { t, tr } = useI18n();
  useTitle("title.adminUsers");
  const [users, setUsers] = useState(null);
  const [error, setError] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [hint, showHint] = useHint(3000);

  async function loadUsers() {
    const r = await fetch("/api/admin/users", { credentials: "include" });
    if (!r.ok) { setError(true); return; }
    const d = await r.json();
    setUsers(d.users);
  }

  useAdminGuard(() => {
    setIsAdmin(true);
    loadUsers();
  });

  async function changeRole(uid, role) {
    setUsers((list) => list.map((u) => (u.id === uid ? { ...u, role } : u)));
    const r = await fetch(`/api/admin/users/${uid}/role`, {
      method: "PATCH", credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role }),
    });
    showHint(r.ok ? tr("adminU.roleSaved", "Rola uložená.") : tr("adminU.error", "Chyba."), r.ok);
  }

  async function deleteUser(uid, name) {
    if (!confirm(tr("adminU.confirmDelUser", "Naozaj vymazať používateľa") + ` "${name}"? ` + tr("adminU.irreversible", "Táto akcia je nezvratná."))) return;
    const r = await fetch(`/api/admin/users/${uid}`, { method: "DELETE", credentials: "include" });
    if (r.ok) loadUsers(); else showHint(tr("adminU.error", "Chyba."), false);
  }

  const dash = <span className="admin-muted">–</span>;
  let usersContent;
  if (error) usersContent = <p className="admin-loading">{tr("adminU.error", "Chyba načítania.")}</p>;
  else if (!users) usersContent = <div className="admin-loading">{t("adminU.loading")}</div>;
  else {
    usersContent = (
      <>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>{t("adminU.user")}</th>
                <th className="admin-hide-sm">{t("adminU.email")}</th>
                <th>{t("adminU.role")}</th>
                <th className="admin-hide-sm admin-center">{t("adminU.pretest")}</th>
                <th className="admin-hide-sm admin-center">{t("adminU.exercises")}</th>
                <th className="admin-hide-sm admin-center">{t("adminU.ulohyCol")}</th>
                <th className="admin-hide-sm admin-center">{t("adminU.mainTests")}</th>
                <th className="admin-center">{t("orig.flagsCol")}</th>
                <th>{t("adminU.actions")}</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const flags = (u.flags_ulohy || 0) + (u.flags_tests || 0) + (u.flags_exercises || 0);
                const name = `${u.name} ${u.surname}`;
                return (
                  <tr key={u.id}>
                    <td>{u.id}</td>
                    <td><strong>{name}</strong><br /><span className="admin-muted">{u.login}</span></td>
                    <td className="admin-hide-sm">{u.email}</td>
                    <td>
                      <select className="admin-role-select" data-user={u.id} value={u.role} onChange={(e) => changeRole(u.id, e.target.value)}>
                        <option value="user">{tr("role.user", "Používateľ")}</option>
                        <option value="admin">{tr("role.admin", "Administrátor")}</option>
                      </select>
                    </td>
                    <td className="admin-hide-sm admin-center" title={`${u.pretest_answers}/${u.pretest_total}`}>
                      {u.pretest_done ? "✓" : (u.pretest_answers > 0 ? `${u.pretest_answers}/${u.pretest_total}` : "–")}
                    </td>
                    <td className="admin-hide-sm admin-center" title={tr("adminU.exercisesTitle", "dokončené / publikované")}>
                      {u.exercises_total ? `${u.exercises_done || 0}/${u.exercises_total}` : "–"}
                    </td>
                    <td className="admin-hide-sm admin-center" title={tr("adminU.ulohyTitle", "vyriešené / dokončené")}>{`${u.ulohy_solved || 0}/${u.ulohy_total || 0}`}</td>
                    <td className="admin-hide-sm admin-center">{u.main_tests}</td>
                    <td className="admin-center" title={tr("orig.flagsTitle", "Aktívne red flagy (cvičenia / úlohy / testy)")}>
                      {flags ? <span className="orig-chip">{`${u.flags_exercises || 0} / ${u.flags_ulohy || 0} / ${u.flags_tests || 0}`}</span> : dash}
                    </td>
                    <td>
                      <div className="admin-actions">
                        <Link className="btn btn--secondary btn--sm" href={`/admin-user-exercises?uid=${u.id}`}>{t("adminU.exercises")}</Link>
                        <Link className="btn btn--secondary btn--sm" href={`/admin-user-ulohy?uid=${u.id}`}>{t("adminU.ulohy")}</Link>
                        <Link className="btn btn--secondary btn--sm" href={`/admin-user-tests?uid=${u.id}`} title={tr("adminU.testsHint", "Predtest a hlavné testy")}>{t("adminU.tests")}</Link>
                        <Link className="btn btn--secondary btn--sm" href={`/admin-assistant?student_id=${u.id}`} title={tr("adminU.aiHint", "Konverzácie s AI asistentom")}>{t("adminU.ai")}</Link>
                        <button className="btn btn--danger-outline btn--sm" onClick={() => deleteUser(u.id, name)}>{t("adminU.delete")}</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className={hint.cls} id="admin-hint">{hint.text}</p>
      </>
    );
  }

  return (
    <AppShell active="admin-users" greeting={<><h1>{t("adminU.title")}</h1><p>{t("adminU.subtitle")}</p></>}>
      <Invites isAdmin={isAdmin} />
      <div className="card" id="admin-users-card">{usersContent}</div>
    </AppShell>
  );
}
