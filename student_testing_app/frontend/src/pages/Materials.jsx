import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import AppShell from "../components/AppShell";
import { useI18n } from "../lib/i18n";
import { useTitle } from "../lib/hooks";
import { go } from "../lib/nav";

const size = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} kB`);

function Row({ m }) {
  const { tr } = useI18n();
  const head = m.kind === "prednaska"
    ? (m.lecture_no != null ? `${tr("mat.lecture", "Prednáška")} ${m.lecture_no}` : tr("mat.lecture", "Prednáška"))
    : tr("mat.book", "Kniha");
  return (
    <div className="mat-row" id={`m-${m.id}`}>
      <div className="mat-row__ic">{(m.ext || "").toUpperCase().slice(0, 4)}</div>
      <div className="mat-row__body">
        <div className="mat-row__title">{m.title}</div>
        <div className="mat-row__sub">{head} · {m.original_name} · {size(m.size_bytes)}</div>
      </div>
      <a className="btn btn--secondary" href={`/api/materials/${m.id}/download`}>{tr("mat.download", "Stiahnuť")}</a>
    </div>
  );
}

export default function Materials() {
  const { t, tr, lang } = useI18n();
  useTitle("AdaptPy – Materiály");
  const location = useLocation();
  const [list, setList] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await fetch("/api/materials", { credentials: "include" });
        if (r.status === 401) { go("/login"); return; }
        const d = await r.json();
        if (!alive) return;
        setFailed(false);
        setList(d.materials || []);
      } catch (e) {
        if (alive) setFailed(true);
      }
    })();
    return () => { alive = false; };
  }, [lang]);

  useEffect(() => {
    if (!list || !list.length || !location.hash) return;
    const el = document.querySelector(location.hash);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [list, location.hash]);

  let content;
  if (failed) content = <div className="ex-empty">{tr("mat.error", "Materiály sa nepodarilo načítať.")}</div>;
  else if (!list) content = <div className="ex-empty">{t("aiA.loading")}</div>;
  else if (!list.length) content = <div className="ex-empty">{tr("mat.none", "Vyučujúci zatiaľ nesprístupnil žiadne materiály.")}</div>;
  else {
    const lectures = list.filter((m) => m.kind === "prednaska");
    const books = list.filter((m) => m.kind !== "prednaska");
    content = (
      <>
        {lectures.length > 0 && (
          <>
            <h2 className="mat-group-title">{tr("mat.lectures", "Prednášky")}</h2>
            <div className="mat-list">{lectures.map((m) => <Row key={m.id} m={m} />)}</div>
          </>
        )}
        {books.length > 0 && (
          <>
            <h2 className="mat-group-title">{tr("mat.books", "Knihy")}</h2>
            <div className="mat-list">{books.map((m) => <Row key={m.id} m={m} />)}</div>
          </>
        )}
      </>
    );
  }

  return (
    <AppShell active="materials" greeting={<><h1>{t("mat.title")}</h1><p>{t("mat.subtitle")}</p></>}>
      <div id="mat-content">{content}</div>
    </AppShell>
  );
}
