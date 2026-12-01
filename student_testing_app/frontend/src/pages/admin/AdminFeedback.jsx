import { useState } from "react";
import { createPortal } from "react-dom";
import AppShell from "../../components/AppShell";
import { getLang, locale, option, useI18n } from "../../lib/i18n";
import { useAdminGuard, useTitle } from "../../lib/hooks";

const EMPTY_FORM = { qkey: "", label_sk: "", label_en: "", qtype: "select", options: "", required: true };

export default function AdminFeedback() {
  const { t, tr } = useI18n();
  useTitle("title.adminFeedback");
  const [questions, setQuestions] = useState(null);
  const [qError, setQError] = useState(false);
  const [published, setPublished] = useState(false);
  const [publishReady, setPublishReady] = useState(false);
  const [publishBusy, setPublishBusy] = useState(false);
  const [pubHint, setPubHint] = useState({ text: "", cls: "admin-hint" });
  const [messages, setMessages] = useState(null);
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [qHint, setQHint] = useState({ text: "", cls: "admin-hint" });

  async function loadQuestions() {
    const r = await fetch("/api/admin/feedback/questions", { credentials: "include" });
    if (!r.ok) { setQError(true); return; }
    const d = await r.json();
    setQuestions(d.questions);
  }

  async function loadPublish() {
    try {
      const r = await fetch("/api/admin/questionnaire", { credentials: "include" });
      if (r.ok) {
        setPublished(!!(await r.json()).published);
        setPublishReady(true);
      }
    } catch (e) {}
  }

  async function loadMessages() {
    try {
      const r = await fetch("/api/admin/feedback/messages", { credentials: "include" });
      if (r.ok) setMessages((await r.json()).messages || []);
    } catch (e) {}
  }

  useAdminGuard(() => {
    loadPublish();
    loadQuestions();
    loadMessages();
  });

  async function reorder(qid, dir) {
    const idx = questions.findIndex((q) => q.id === qid);
    const swap = questions[idx + dir];
    if (!swap) return;
    const cur = questions[idx];
    await fetch(`/api/admin/feedback/questions/${cur.id}`, { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ position: swap.position }) });
    await fetch(`/api/admin/feedback/questions/${swap.id}`, { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ position: cur.position }) });
    loadQuestions();
  }

  async function delQuestion(qid) {
    if (!confirm(tr("adminF.confirmDel", "Vymazať túto otázku? Vymažú sa aj odpovede na ňu."))) return;
    const r = await fetch(`/api/admin/feedback/questions/${qid}`, { method: "DELETE", credentials: "include" });
    if (r.ok) loadQuestions();
  }

  function openAdd() {
    setForm(EMPTY_FORM);
    setModal({ editingId: null, title: tr("adminF.newQuestion", "Nová otázka") });
  }

  function openEdit(q) {
    setForm({
      qkey: q.qkey, label_sk: q.label_sk, label_en: q.label_en, qtype: q.qtype,
      options: (q.options || []).join("\n"), required: q.required,
    });
    setModal({ editingId: q.id, title: tr("adminF.editQuestion", "Upraviť otázku") });
  }

  async function save() {
    const qkey = form.qkey.trim();
    const label_sk = form.label_sk.trim();
    const label_en = form.label_en.trim();
    const qtype = form.qtype;
    const required = form.required;
    const options = form.options.split("\n").map((s) => s.trim()).filter(Boolean);
    const editingId = modal.editingId;
    if (!label_sk || !label_en || (!editingId && !qkey)) {
      setQHint({ text: tr("adminF.fillAll", "Vyplň kľúč a text (SK aj EN)."), cls: "admin-hint admin-hint--err" });
      return;
    }
    let r;
    if (editingId) {
      r = await fetch(`/api/admin/feedback/questions/${editingId}`, {
        method: "PATCH", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label_sk, label_en, qtype, options, required }),
      });
    } else {
      r = await fetch("/api/admin/feedback/questions", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ qkey, label_sk, label_en, qtype, options, required }),
      });
    }
    if (r.ok) { setModal(null); loadQuestions(); }
    else {
      const d = await r.json();
      setQHint({ text: d.error || tr("adminF.error", "Chyba."), cls: "admin-hint admin-hint--err" });
    }
  }

  async function togglePublish() {
    setPublishBusy(true);
    setPubHint((h) => ({ ...h, text: "" }));
    try {
      const r = await fetch("/api/admin/questionnaire", {
        method: "PUT", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ published: !published }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        const now = !!d.published;
        setPublished(now);
        setPubHint({ text: now ? tr("adminF.nowPublished", "Dotazník je zverejnený.") : tr("adminF.nowHidden", "Dotazník je skrytý."), cls: "admin-hint admin-hint--ok" });
      } else {
        setPubHint({ text: d.error || tr("adminF.error", "Chyba."), cls: "admin-hint admin-hint--err" });
      }
    } catch (e) {
      setPubHint({ text: tr("adminF.error", "Chyba."), cls: "admin-hint admin-hint--err" });
    }
    setPublishReady(true);
    setPublishBusy(false);
  }

  async function delMessage(id) {
    if (!confirm(tr("adminF.confirmDelMsg", "Vymazať túto správu?"))) return;
    const r = await fetch(`/api/admin/feedback/messages/${id}`, { method: "DELETE", credentials: "include" });
    if (r.ok) loadMessages();
  }

  const CAT_LABEL = {
    bug: () => tr("ff.catBug", "Nahlásiť chybu"),
    idea: () => tr("ff.catIdea", "Nápad na zlepšenie"),
    praise: () => tr("ff.catPraise", "Pochvala"),
    other: () => tr("ff.catOther", "Iné"),
  };

  let qContent;
  if (qError) qContent = <p className="admin-loading">{tr("adminF.error", "Chyba.")}</p>;
  else if (!questions) qContent = <div className="admin-loading">{t("adminF.loading")}</div>;
  else if (!questions.length) qContent = <p className="admin-muted">{t("adminF.empty")}</p>;
  else {
    const lang = getLang();
    qContent = (
      <>
        {questions.map((q, idx) => {
          const label = lang === "en" ? q.label_en : q.label_sk;
          const opts = q.options && q.options.length ? q.options.map(option).join(", ") : "—";
          return (
            <div className="admin-q" data-id={q.id} key={q.id}>
              <div className="admin-q__main">
                <div className="admin-q__label">{`${idx + 1}. ${label}`}</div>
                <div className="admin-q__meta">
                  <span className="admin-q__badge">{q.qtype}</span>
                  <span className="admin-muted">{q.qkey}</span>
                  {q.required && <span className="admin-q__req">{t("adminF.reqBadge")}</span>}
                  {!q.active && <span className="admin-q__inactive">{t("adminF.inactive")}</span>}
                </div>
                {opts !== "—" && <div className="admin-q__opts">{opts}</div>}
              </div>
              <div className="admin-q__actions">
                <button className="admin-order-btn" disabled={idx === 0} title={tr("common.moveUp", "Hore")} onClick={() => reorder(q.id, -1)}>▲</button>
                <button className="admin-order-btn" disabled={idx === questions.length - 1} title={tr("common.moveDown", "Dole")} onClick={() => reorder(q.id, 1)}>▼</button>
                <button className="btn btn--secondary btn--sm" onClick={() => openEdit(q)}>{t("adminF.edit")}</button>
                <button className="btn btn--danger-outline btn--sm" onClick={() => delQuestion(q.id)}>{t("adminF.delete")}</button>
              </div>
            </div>
          );
        })}
        <p className="admin-hint" id="fb-hint"></p>
      </>
    );
  }

  let msgContent;
  if (!messages) msgContent = <div className="admin-loading">{t("adminF.loading")}</div>;
  else if (!messages.length) msgContent = <p className="admin-muted">{tr("adminF.noMessages", "Zatiaľ žiadne správy.")}</p>;
  else {
    msgContent = messages.map((m) => {
      const when = m.created_at ? new Date(m.created_at + (m.created_at.endsWith("Z") ? "" : "Z")).toLocaleString(locale()) : "";
      return (
        <div className="admin-q" key={m.id}>
          <div className="admin-q__main">
            <div className="admin-q__label" style={{ whiteSpace: "pre-wrap" }}>{m.message}</div>
            <div className="admin-q__meta">
              <span className="admin-q__badge">{(CAT_LABEL[m.category] || CAT_LABEL.other)()}</span>
              {m.rating ? <span className="admin-q__badge" title={`${m.rating}/5`}>{"★".repeat(m.rating) + "☆".repeat(5 - m.rating)}</span> : null}
              <span className="admin-muted">{`${m.student.name || ""} (${m.student.login}) · ${when}`}</span>
            </div>
          </div>
          <div className="admin-q__actions">
            <button className="btn btn--danger-outline btn--sm" onClick={() => delMessage(m.id)}>{tr("adminF.delete", "Vymazať")}</button>
          </div>
        </div>
      );
    });
  }

  return (
    <AppShell active="admin-feedback" greeting={<><h1>{t("adminF.title")}</h1><p>{t("adminF.subtitle")}</p></>}>
      <div className="card" id="publish-card" style={{ marginBottom: "16px" }}>
        <div className="admin-q">
          <div className="admin-q__main">
            <div className="admin-q__label">{t("adminF.publishTitle")}</div>
            <div className="admin-muted">{t("adminF.publishDesc")}</div>
            <div className="admin-q__meta" style={{ marginTop: "8px" }}>
              <span className="admin-q__badge" id="publish-status">
                {publishReady ? t(published ? "adminF.statusPublished" : "adminF.statusHidden") : "…"}
              </span>
            </div>
          </div>
          <div className="admin-q__actions">
            <button className={publishReady && published ? "btn btn--secondary" : "btn"} id="publish-btn" disabled={!publishReady || publishBusy} onClick={togglePublish}>
              {t(publishReady && published ? "adminF.unpublish" : "adminF.publish")}
            </button>
          </div>
        </div>
        <p className={pubHint.cls} id="publish-hint">{pubHint.text}</p>
      </div>

      <div className="admin-fb-actions">
        <button className="btn" id="add-question-btn" onClick={openAdd}>{t("adminF.add")}</button>
      </div>

      <div className="card" id="admin-fb-card">{qContent}</div>

      <h2 style={{ margin: "28px 0 12px" }}>{t("adminF.messagesTitle")}</h2>
      <div className="card" id="admin-msg-card">{msgContent}</div>

      {createPortal(
        <div className="admin-modal" id="q-modal" style={{ display: modal ? "flex" : "none" }}>
          <div className="admin-modal__backdrop" onClick={() => setModal(null)}></div>
          <div className="admin-modal__panel">
            <div className="admin-modal__header">
              <h2 id="q-modal-title">{modal ? modal.title : t("adminF.newQuestion")}</h2>
              <button className="icon-btn" aria-label={tr("common.close", "Zavrieť")} onClick={() => setModal(null)}>✕</button>
            </div>
            <div className="admin-modal__body">
              <div className="form-field">
                <label>{t("adminF.qkey")}</label>
                <input type="text" id="q-key" placeholder={tr("adminF.qkeyPh", "napr. gender")} value={form.qkey} disabled={!!(modal && modal.editingId)}
                  onChange={(e) => setForm({ ...form, qkey: e.target.value })} />
              </div>
              <div className="form-field">
                <label>{t("adminF.labelSk")}</label>
                <input type="text" id="q-label-sk" value={form.label_sk} onChange={(e) => setForm({ ...form, label_sk: e.target.value })} />
              </div>
              <div className="form-field">
                <label>{t("adminF.labelEn")}</label>
                <input type="text" id="q-label-en" value={form.label_en} onChange={(e) => setForm({ ...form, label_en: e.target.value })} />
              </div>
              <div className="form-field">
                <label>{t("adminF.qtype")}</label>
                <select id="q-type" value={form.qtype} onChange={(e) => setForm({ ...form, qtype: e.target.value })}>
                  <option value="select">{t("adminF.typeSelect")}</option>
                  <option value="text">{t("adminF.typeText")}</option>
                  <option value="number">{t("adminF.typeNumber")}</option>
                  <option value="textarea">{t("adminF.typeTextarea")}</option>
                </select>
              </div>
              <div className="form-field" id="q-options-field" style={{ display: form.qtype === "select" ? "flex" : "none" }}>
                <label>{t("adminF.options")}</label>
                <textarea id="q-options" rows={4} placeholder={tr("adminF.optionsPh", "Áno\nNie")} value={form.options} onChange={(e) => setForm({ ...form, options: e.target.value })}></textarea>
              </div>
              <label className="admin-check">
                <input type="checkbox" id="q-required" checked={form.required} onChange={(e) => setForm({ ...form, required: e.target.checked })} />
                <span>{t("adminF.required")}</span>
              </label>
              <div className="admin-modal__footer">
                <button className="btn" id="q-save-btn" onClick={save}>{t("adminF.save")}</button>
                <p className={qHint.cls} id="q-hint">{qHint.text}</p>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </AppShell>
  );
}
