import { Fragment, useRef, useState } from "react";
import AppShell from "../components/AppShell";
import Link from "../components/Link";
import { useI18n } from "../lib/i18n";
import { useAccessCheck, useTitle } from "../lib/hooks";
import { go } from "../lib/nav";

const STAR = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3 6.1 20.6l1.3-6.6L2.5 9.4l6.6-.8z" /></svg>;
const RATE_FALLBACK = { 1: "Zlé", 2: "Slabé", 3: "Priemerné", 4: "Dobré", 5: "Skvelé" };

const CATEGORIES = [
  { value: "idea", i18n: "ff.catIdea", icon: <svg className="ff-chip__ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" /></svg> },
  { value: "bug", i18n: "ff.catBug", icon: <svg className="ff-chip__ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 9a4 4 0 0 1 8 0v6a4 4 0 0 1-8 0zM4 13h4M16 13h4M5 7l3 2M19 7l-3 2M5 19l3-2M19 19l-3-2" /></svg> },
  { value: "praise", i18n: "ff.catPraise", icon: <svg className="ff-chip__ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11a2 2 0 0 0 2-1.7l1.4-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3" /></svg> },
  { value: "other", i18n: "ff.catOther", icon: <svg className="ff-chip__ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg> },
];

export default function FeedbackForm() {
  const { t, tr } = useI18n();
  useTitle("AdaptPy – Spätná väzba");
  useAccessCheck();
  const msgRef = useRef(null);
  const [rating, setRating] = useState(null);
  const [preview, setPreview] = useState(null);
  const [cat, setCat] = useState("idea");
  const [message, setMessage] = useState("");
  const [hint, setHint] = useState({ text: "", err: false });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const rateLabel = (n) => tr("ff.rate" + n, RATE_FALLBACK[n]);
  const shownRating = preview || rating;

  async function submit(e) {
    e.preventDefault();
    setHint({ text: "", err: false });
    if (message.trim().length < 3) {
      setHint({ text: tr("ff.tooShort", "Napíš aspoň pár slov."), err: true });
      if (msgRef.current) msgRef.current.focus();
      return;
    }
    setBusy(true);
    try {
      const r = await fetch("/api/feedback/message", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category: cat, rating, message }),
      });
      if (r.status === 401) { go("/login"); return; }
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setHint({ text: tr(d.error_key, d.error || tr("ff.error", "Nepodarilo sa odoslať. Skús to znova.")), err: true });
        setBusy(false);
        return;
      }
      setDone(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setHint({ text: tr("ff.error", "Nepodarilo sa odoslať. Skús to znova."), err: true });
      setBusy(false);
    }
  }

  return (
    <AppShell
      active="feedback-form"
      mainClass="app-main app-main--centered"
      greeting={<><h1>{t("ff.title")}</h1><p>{t("ff.subtitle")}</p></>}
    >
      <div className="centered-card" style={{ maxWidth: "640px" }}>
        <div className="card">
          {done ? (
            <div className="fb-thanks">
              <div className="fb-thanks__icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M20 6 9 17l-5-5" /></svg></div>
              <div className="fb-thanks__title">{tr("ff.thanksTitle", "Ďakujeme za spätnú väzbu ")}</div>
              <div className="fb-thanks__text">{tr("ff.thanksText", "Tvoja správa nám pomôže spraviť AdaptPy lepším.")}</div>
              <Link className="btn" href="/dashboard">{tr("fb.backHome", "Späť na prehľad")}</Link>
            </div>
          ) : (
            <form id="feedback-form" className="ff" noValidate onSubmit={submit}>
              <fieldset className="ff__group">
                <legend className="ff__label"><span>{t("ff.rating")}</span><span className="ff__opt">{t("ff.optional")}</span></legend>
                <div className="ff-stars" id="ff-stars" role="radiogroup">
                  {[5, 4, 3, 2, 1].map((n) => (
                    <Fragment key={n}>
                      <input type="radio" name="rating" id={`ff-star-${n}`} value={n} checked={rating === n} onChange={() => setRating(n)} />
                      <label htmlFor={`ff-star-${n}`} data-rate={n} title={`${n}/5`} aria-label={`${rateLabel(n)} (${n}/5)`}
                        onMouseEnter={() => setPreview(n)} onMouseLeave={() => setPreview(null)}>{STAR}</label>
                    </Fragment>
                  ))}
                </div>
                <div className="ff__rating-text" id="ff-rating-text" aria-live="polite">
                  {shownRating ? `${rateLabel(shownRating)} (${shownRating}/5)` : ""}
                </div>
              </fieldset>

              <fieldset className="ff__group">
                <legend className="ff__label">{t("ff.category")}</legend>
                <div className="ff-chips">
                  {CATEGORIES.map((c) => (
                    <Fragment key={c.value}>
                      <input type="radio" name="category" id={`ff-cat-${c.value}`} value={c.value} checked={cat === c.value} onChange={() => setCat(c.value)} />
                      <label className="ff-chip" htmlFor={`ff-cat-${c.value}`}>{c.icon}<span>{t(c.i18n)}</span></label>
                    </Fragment>
                  ))}
                </div>
              </fieldset>

              <div className="ff__group">
                <label className="ff__label" htmlFor="ff-message">{t("ff.message")}</label>
                <textarea id="ff-message" className="ff__textarea" name="message" rows={6} maxLength={2000} placeholder={t("ff.placeholder")}
                  ref={msgRef} value={message} onChange={(e) => setMessage(e.target.value)}></textarea>
                <span className="ff__count"><span id="ff-count">{message.length}</span> / 2000</span>
              </div>

              <button type="submit" id="ff-submit" className="ff__submit" disabled={busy}>{t("ff.send")}</button>
              <p className={"admin-hint" + (hint.err ? " admin-hint--err" : "")} id="ff-hint" role="alert">{hint.text}</p>
            </form>
          )}
        </div>
      </div>
    </AppShell>
  );
}
