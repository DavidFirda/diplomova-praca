import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import AppShell from "../../components/AppShell";
import Link from "../../components/Link";
import OrigFlag, { OrigChip } from "../../components/OrigFlag";
import { useI18n } from "../../lib/i18n";
import { useTitle } from "../../lib/hooks";
import { go } from "../../lib/nav";
import { StudentHead, useOpenState } from "./shared";

function StatusBadge({ status }) {
  const { tr } = useI18n();
  if (status === "completed") return <span className="ex-badge ex-badge--done">{`✓ ${tr("ex.done", "Dokončené")}`}</span>;
  if (status === "in_progress") return <span className="ex-badge ex-badge--progress">{tr("ex.inProgress", "Rozpracované")}</span>;
  return <span className="ex-badge ex-badge--locked">{tr("adminUX.notStarted", "Nezačaté")}</span>;
}

export default function AdminUserExercises() {
  const { t, tr, pick } = useI18n();
  useTitle("AdaptPy – Cvičenia používateľa");
  const [params] = useSearchParams();
  const uid = params.get("uid");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);
  const details = useOpenState();

  async function load() {
    if (!uid) { setError(tr("adminUX.noUser", "Chýba používateľ.")); return; }
    try {
      const r = await fetch(`/api/admin/exercises/user/${uid}`, { credentials: "include" });
      if (r.status === 401 || r.status === 403) { go("/dashboard"); return; }
      if (!r.ok) { setError(tr("adminUX.error", "Načítanie zlyhalo.")); return; }
      setData(await r.json());
      setVersion((v) => v + 1);
    } catch (e) {
      setError(tr("adminUX.error", "Načítanie zlyhalo."));
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function patchFlag(id, dismissed) {
    const [eid, ci] = id.split(":");
    const r = await fetch(`/api/admin/exercises/user/${encodeURIComponent(uid)}/${eid}/cells/${ci}/flag`, {
      method: "PATCH", credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ flag_dismissed: dismissed }),
    });
    return r.ok;
  }

  let content;
  if (error) content = <div className="ex-empty">{error}</div>;
  else if (!data) content = <div className="ex-empty">{t("adminUX.loading")}</div>;
  else {
    const list = data.exercises || [];
    content = (
      <>
        <StudentHead s={data.student || {}} />
        {list.length ? (
          <div className="ux-list">
            {list.map((ex, idx) => {
              const cells = ex.cells || [];
              const answeredCount = cells.filter((c) => c.answered).length;
              return (
                <div className="ux-ex" key={ex.id}>
                  <div className="ux-ex__top">
                    <div className="ux-ex__num">{idx + 1}</div>
                    <div className="ux-ex__main">
                      <div className="ux-ex__title">{`${pick(ex, "title") || ("#" + ex.id)} `}<OrigChip count={ex.active_flags} /></div>
                      <div className="ex-progress">
                        <div className="ex-progress__top">
                          <span className="ex-progress__pct">{`${ex.percent}%`}</span>
                          {" "}
                          <span className="ex-progress__label">{`${tr("ex.progressLabel", "vypracované")} · ${answeredCount}/${ex.code_cells} ${tr("adminUX.answered", "odpovedí")}`}</span>
                        </div>
                        <div className="ex-progress__track"><div className="ex-progress__fill" style={{ width: `${ex.percent}%` }}></div></div>
                      </div>
                    </div>
                    <div className="ux-ex__badge"><StatusBadge status={ex.status} /></div>
                  </div>
                  <details className="ux-ex__answers" data-key={`ex-${ex.id}`} {...details(`ex-${ex.id}`)}>
                    <summary>{tr("adminUX.showAnswers", "Zobraziť odpovede")}</summary>
                    <div className="ux-cells">
                      {cells.length ? cells.map((c) => {
                        const stateCls = c.ran_ok ? "ux-cell--ok" : (c.answered ? "ux-cell--err" : "ux-cell--none");
                        const stateLbl = c.ran_ok
                          ? "✓ " + tr("adminUX.ranOk", "bez chyby")
                          : (c.answered ? tr("adminUX.notOk", "nespustené / s chybou") : tr("adminUX.noAnswer", "bez odpovede"));
                        const g = c.integrity;
                        return (
                          <div className={`ux-cell ${stateCls} ${g && g.active ? "orig-has-flag" : ""}`} key={`${c.code_index}-${version}`}>
                            <div className="ux-cell__head">
                              <span className="ux-cell__idx">{`${tr("adminUX.cell", "Bunka")} ${c.code_index + 1}`}</span>
                              <span className="ux-cell__state">{stateLbl}</span>
                            </div>
                            <details className="ux-cell__prompt">
                              <summary>{tr("adminUX.prompt", "Predpis")}</summary>
                              <pre className="ux-code ux-code--muted">{c.prompt}</pre>
                            </details>
                            <OrigFlag integrity={g} id={`${ex.id}:${c.code_index}`} onPatch={patchFlag} after={load} />
                            <div className="ux-cell__answer-label">{tr("adminUX.studentCode", "Odpoveď študenta")}</div>
                            <pre className="ux-code">{c.answered ? c.answer : <span className="ux-muted">{tr("adminUX.noAnswer", "bez odpovede")}</span>}</pre>
                            {g && g.code && g.code !== c.answer && (
                              <>
                                <div className="ux-cell__answer-label">{tr("orig.flaggedCode", "Kód pri podozrivom spustení")}</div>
                                <pre className="ux-code">{g.code}</pre>
                              </>
                            )}
                          </div>
                        );
                      }) : <div className="ux-muted" style={{ padding: "8px 0" }}>{tr("adminUX.noCells", "Cvičenie nemá code-bunky.")}</div>}
                    </div>
                  </details>
                </div>
              );
            })}
          </div>
        ) : <div className="ex-empty">{tr("adminUX.noExercises", "Zatiaľ nie sú žiadne publikované cvičenia.")}</div>}
      </>
    );
  }

  return (
    <AppShell
      active="admin-users"
      greeting={<><h1>{t("adminUX.title")}</h1><p><Link href="/admin-users">{t("adminUX.back")}</Link></p></>}
    >
      <div id="ux-content">{content}</div>
    </AppShell>
  );
}
