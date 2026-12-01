import { useEffect, useState } from "react";
import AppShell from "../components/AppShell";
import Link from "../components/Link";
import { getLang, useI18n } from "../lib/i18n";
import { useAccessCheck, useTitle } from "../lib/hooks";
import { go } from "../lib/nav";

const CHECK_ICON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 6 9 17l-5-5" /></svg>;

function Field({ q, value, onChange }) {
  const { tr, option } = useI18n();
  const label = getLang() === "en" ? q.label_en : q.label_sk;
  const common = { name: q.qkey, required: !!q.required, value, onChange: (e) => onChange(q.qkey, e.target.value) };
  let input;
  if (q.qtype === "select") {
    input = (
      <select {...common}>
        <option value="">{tr("fb.choose", "-- Vyber --")}</option>
        {(q.options || []).map((o) => <option key={o} value={o}>{option(o)}</option>)}
      </select>
    );
  } else if (q.qtype === "number") {
    input = <input type="number" {...common} />;
  } else if (q.qtype === "textarea") {
    input = <textarea rows={4} {...common} />;
  } else {
    input = <input type="text" {...common} />;
  }
  return <div className="form-field"><label>{label}</label>{input}</div>;
}

export default function Questionnaire() {
  const { t, tr } = useI18n();
  useTitle("title.questionnaire");
  useAccessCheck();
  const [view, setView] = useState("loading");
  const [questions, setQuestions] = useState([]);
  const [answers, setAnswers] = useState({});
  const [alreadySubmitted, setAlreadySubmitted] = useState(false);
  const [sendErrors, setSendErrors] = useState(0);

  useEffect(() => {
    (async () => {
      const studentId = localStorage.getItem("student_id");
      if (!studentId) { go("/login"); return; }
      try {
        const ar = await fetch("/api/admin/me", { credentials: "include" });
        const ad = await ar.json();
        if (ad.is_admin) { setView("admin"); return; }
      } catch (e) {}
      let list = [];
      try {
        const r = await fetch("/api/feedback/questions", { credentials: "include" });
        if (r.status === 401) { go("/login"); return; }
        if (r.status === 403) { setView("unpublished"); return; }
        const d = await r.json();
        list = d.questions || [];
      } catch (e) {}
      if (!list.length) { setView("empty"); return; }
      let existing = {};
      let submitted = false;
      try {
        const r = await fetch("/api/feedback/get", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        const d = await r.json();
        if (d.submitted) { existing = d.feedback || {}; submitted = true; }
      } catch (e) {}
      const initial = {};
      list.forEach((q) => { initial[q.qkey] = existing[q.qkey] != null ? String(existing[q.qkey]) : ""; });
      setQuestions(list);
      setAnswers(initial);
      setAlreadySubmitted(submitted);
      setView("form");
    })();
  }, []);

  async function submit(e) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const payload = {};
    for (const [k, v] of fd.entries()) payload[k] = v;
    try {
      const r = await fetch("/api/feedback", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: payload }),
      });
      await r.json();
      setView("thanks");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setSendErrors((n) => n + 1);
    }
  }

  let content;
  if (view === "admin") {
    content = (
      <div className="fb-thanks">
        <div className="fb-thanks__title">{tr("fb.adminTitle", "Si prihlásený ako administrátor")}</div>
        <div className="fb-thanks__text">{tr("fb.adminText", "Administrátor dotazník nevypĺňa. Otázky môžeš spravovať v sekcii Dotazník (správa).")}</div>
        <Link className="btn" href="/admin-feedback">{t("fb.manageQuestions")}</Link>
      </div>
    );
  } else if (view === "unpublished") {
    content = (
      <div className="fb-thanks">
        <div className="fb-thanks__title">{tr("fb.notPublishedTitle", "Dotazník zatiaľ nie je dostupný")}</div>
        <div className="fb-thanks__text">{tr("fb.notPublishedText", "Dotazník sa sprístupní, keď ho administrátor zverejní. Medzitým nám môžeš napísať cez formulár spätnej väzby.")}</div>
        <Link className="btn" href="/feedback-form">{tr("fb.toFeedbackForm", "Napísať spätnú väzbu")}</Link>
      </div>
    );
  } else if (view === "thanks") {
    content = (
      <div className="fb-thanks">
        <div className="fb-thanks__icon">{CHECK_ICON}</div>
        <div className="fb-thanks__title">{tr("fb.thanksTitle", "Dotazník vyplnený")}</div>
        <div className="fb-thanks__text">{tr("fb.thanksText", "Ďakujeme za tvoje postrehy! Každá odpoveď nám pomáha spraviť AdaptPy o kúsok lepším. Tvoj hlas formuje budúcnosť učenia.")}</div>
        <Link className="btn" href="/dashboard">{tr("fb.backHome", "Späť na prehľad")}</Link>
      </div>
    );
  } else {
    content = (
      <>
        {view === "form" && alreadySubmitted && (
          <div className="fb-message fb-message--info">{tr("fb.editing", "Tvoje odpovede sú načítané. Môžeš ich upraviť a znova uložiť.")}</div>
        )}
        {Array.from({ length: sendErrors }, (_, i) => (
          <div key={i} className="fb-message fb-message--error">{tr("fb.error", "Nepodarilo sa odoslať. Skús to znova.")}</div>
        ))}
        <form id="feedback-form" className="form-grid" onSubmit={submit}>
          {view === "loading" && <div className="admin-loading">{t("fb.loading")}</div>}
          {view === "empty" && <p className="admin-muted">{tr("fb.noQuestions", "Dotazník momentálne nemá žiadne otázky.")}</p>}
          {view === "form" && (
            <>
              {questions.map((q) => (
                <Field key={q.qkey} q={q} value={answers[q.qkey]} onChange={(k, v) => setAnswers((a) => ({ ...a, [k]: v }))} />
              ))}
              <button type="submit">{alreadySubmitted ? tr("fb.update", "Uložiť zmeny") : tr("fb.submit", "Odoslať")}</button>
            </>
          )}
        </form>
      </>
    );
  }

  return (
    <AppShell
      active="feedback"
      mainClass="app-main app-main--centered"
      greeting={<><h1>{t("fb.title")}</h1><p>{t("fb.subtitle")}</p></>}
    >
      <div className="centered-card" style={{ maxWidth: "640px" }}>
        <div className="card">{content}</div>
      </div>
    </AppShell>
  );
}
