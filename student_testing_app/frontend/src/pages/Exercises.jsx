import { useEffect, useState } from "react";
import AppShell from "../components/AppShell";
import Link from "../components/Link";
import { useI18n } from "../lib/i18n";
import { useTitle } from "../lib/hooks";
import { go } from "../lib/nav";

function Badge({ ex }) {
  const { tr } = useI18n();
  if (ex.status === "completed") return <span className="ex-badge ex-badge--done">{`✓ ${tr("ex.done", "Dokončené")}`}</span>;
  if (ex.locked) return <span className="ex-badge ex-badge--locked">{`🔒 ${tr("ex.locked", "Zamknuté")}`}</span>;
  if (ex.status === "in_progress") return <span className="ex-badge ex-badge--progress">{tr("ex.inProgress", "Rozpracované")}</span>;
  return null;
}

function Row({ ex, idx }) {
  const { tr, pick } = useI18n();
  const title = pick(ex, "title") || ex.slug;
  const desc = pick(ex, "description") || "";
  const topics = (ex.topics || []).slice(0, 5);
  const lockMsg = ex.lock_reason === "not_accessible"
    ? tr("ex.lockAccess", "Zatiaľ nesprístupnené vyučujúcim.")
    : tr("ex.lockPrev", "Najprv dokonči predchádzajúce cvičenie.");
  return (
    <div className={`ex-row ${ex.locked ? "ex-row--locked" : ""} ${ex.status === "completed" ? "ex-row--done" : ""}`}>
      <div className="ex-row__num">{idx + 1}</div>
      <div className="ex-row__body">
        <div className="ex-row__title">{title}</div>
        {desc && <div className="ex-row__desc">{desc}</div>}
        {topics.length > 0 && (
          <div className="ex-topics">{topics.map((tp, i) => <span className="ex-topic" key={i}>{tp}</span>)}</div>
        )}
      </div>
      <div className="ex-row__side">
        <div className="ex-row__badge-slot"><Badge ex={ex} /></div>
        <div className="ex-progress">
          <div className="ex-progress__top">
            <span className="ex-progress__pct">{`${ex.percent}%`}</span>
            {" "}
            <span className="ex-progress__label">{tr("ex.progressLabel", "vypracované")}</span>
          </div>
          <div className="ex-progress__track">
            <div className="ex-progress__fill" style={{ width: `${ex.percent}%` }}></div>
          </div>
          {ex.locked && <div className="ex-progress__label ex-progress__label--note">{lockMsg}</div>}
        </div>
        <div className="ex-row__actions">
          {!ex.locked && (
            <>
              <Link className="btn" href={`/cvicenie?id=${ex.id}`}>
                {ex.status === "not_started" ? tr("ex.start", "Otvoriť") : tr("ex.continue", "Pokračovať")}
              </Link>
              <a className="btn btn--secondary" href={`/api/exercises/${ex.id}/download`}>{tr("ex.download", "Stiahnuť")}</a>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function Exercises() {
  const { t, tr } = useI18n();
  useTitle("AdaptPy – Cvičenia");
  const [list, setList] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch("/api/exercises", { credentials: "include" });
        if (r.status === 401) { go("/login"); return; }
        const data = await r.json();
        setList((data && data.exercises) || []);
      } catch (e) {
        setFailed(true);
      }
    })();
  }, []);

  let content;
  if (failed) content = <div className="ex-empty">{tr("ex.loadError", "Cvičenia sa nepodarilo načítať.")}</div>;
  else if (!list) content = <div className="ex-empty">{t("ex.loading")}</div>;
  else if (!list.length) content = <div className="ex-empty">{tr("ex.none", "Zatiaľ tu nie sú žiadne cvičenia. Vyučujúci ich čoskoro sprístupní.")}</div>;
  else content = list.map((ex, i) => <Row key={ex.id} ex={ex} idx={i} />);

  return (
    <AppShell active="exercises" greeting={<><h1>{t("ex.title")}</h1><p>{t("ex.subtitle")}</p></>}>
      <div id="ex-list" className="ex-list">{content}</div>
    </AppShell>
  );
}
