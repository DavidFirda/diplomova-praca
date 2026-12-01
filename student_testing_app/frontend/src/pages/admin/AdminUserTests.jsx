import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import AppShell from "../../components/AppShell";
import Link from "../../components/Link";
import OrigFlag, { OrigChip } from "../../components/OrigFlag";
import { questionText, useI18n } from "../../lib/i18n";
import { useTitle } from "../../lib/hooks";
import { go } from "../../lib/nav";
import { Chip, SaveButton, StudentHead, useOpenState } from "./shared";

const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);

async function call(path, method, body) {
  const r = await fetch(`/api/admin/${path}`, {
    method, credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401 || r.status === 403) { go("/dashboard"); return null; }
  return r;
}

function Answer({ a, idx, reload }) {
  const { tr, category } = useI18n();
  const codeRef = useRef(null);
  const correctRef = useRef(null);
  return (
    <div className={`admin-answer ul-attempt ${a.is_correct ? "ul-attempt--ok" : "ul-attempt--bad"} ${a.integrity && a.integrity.active ? "orig-has-flag" : ""}`} data-answer={a.id}>
      <div className="admin-answer__head">
        <span><strong>{`${idx + 1}. Q#${a.question_id}`}</strong>
          {" "}
          <span className="admin-muted">{` · ${category(a.category)}`}</span></span>
        <label className="admin-check">
          <input type="checkbox" defaultChecked={a.is_correct} ref={correctRef} />
          <span>{tr("adminU.correct", "Správne")}</span>
        </label>
      </div>
      <details className="ux-cell__prompt" style={{ margin: "6px 0 8px" }}>
        <summary>{tr("adminUL.instruction", "Zadanie a riešenie")}</summary>
        <pre className="ux-code ux-code--muted">{`${questionText(a)}\n\n${tr("test.input", "Vstup")}: ${a.input_data == null ? "" : a.input_data}`}</pre>
        <div className="ux-cell__answer-label">{tr("adminUL.solution", "Správne riešenie")}</div>
        <pre className="ux-code">{a.solution_code}</pre>
      </details>
      <OrigFlag integrity={a.integrity} id={a.id} after={reload} onPatch={async (id, dismissed) => {
        const r = await call(`answers/${id}`, "PATCH", { flag_dismissed: dismissed });
        return !!(r && r.ok);
      }} />
      <div className="ux-cell__answer-label">{tr("adminUX.studentCode", "Odpoveď študenta")}</div>
      <textarea className="admin-answer__code" rows={4} defaultValue={a.answer_code == null ? "" : a.answer_code} ref={codeRef}></textarea>
      <div className="admin-answer__actions" style={{ marginTop: "8px" }}>
        <SaveButton label={tr("adminU.saveAnswer", "Uložiť")} after={reload} onSave={async () => {
          const r = await call(`answers/${a.id}`, "PATCH", { answer_code: codeRef.current.value, is_correct: correctRef.current.checked });
          return !!(r && r.ok);
        }} />
        <button className="btn btn--danger-outline btn--sm" onClick={async () => {
          if (!confirm(tr("adminU.confirmDelAnswer", "Vymazať túto odpoveď?"))) return;
          const r = await call(`answers/${a.id}`, "DELETE");
          if (r && r.ok) reload();
        }}>{tr("adminU.delAnswer", "Vymazať odpoveď")}</button>
      </div>
    </div>
  );
}

function Badge({ answered, correct, total, done }) {
  const { tr } = useI18n();
  if (!answered) return <span className="ex-badge ex-badge--locked">{tr("adminUX.notStarted", "Nezačaté")}</span>;
  const txt = `${correct}/${answered} ${tr("adminUT.correctShort", "správne")}`;
  if (done) return <span className="ex-badge ex-badge--done">{`✓ ${txt}`}</span>;
  return <span className="ex-badge ex-badge--progress">{`${txt}${total ? ` · ${answered}/${total}` : ""}`}</span>;
}

function SectionCard({ sKey, num, title, answers, answered, correct, total, done, flags, onDelete, emptyText, details, version, reload }) {
  const { tr } = useI18n();
  const progress = total ? pct(answered, total) : (answered ? 100 : 0);
  return (
    <div className="ux-ex">
      <div className="ux-ex__top">
        <div className="ux-ex__num">{num}</div>
        <div className="ux-ex__main">
          <div className="ux-ex__title">{`${title} `}<OrigChip count={flags} /></div>
          <div className="ex-progress">
            <div className="ex-progress__top">
              <span className="ex-progress__pct">{`${pct(correct, answered)}%`}</span>
              {" "}
              <span className="ex-progress__label">{`${tr("adminUT.accuracy", "úspešnosť")} · ${answered}${total ? "/" + total : ""} ${tr("adminUX.answered", "odpovedí")}`}</span>
            </div>
            <div className="ex-progress__track"><div className="ex-progress__fill" style={{ width: `${progress}%` }}></div></div>
          </div>
        </div>
        <div className="ux-ex__badge"><Badge answered={answered} correct={correct} total={total} done={done} /></div>
      </div>
      <details className="ux-ex__answers" data-key={sKey} {...details(sKey)}>
        <summary>{`${tr("adminUX.showAnswers", "Zobraziť odpovede")} (${answers.length})`}</summary>
        <div className="ux-cells">
          {answers.length
            ? answers.map((a, i) => <Answer key={`${a.id}-${version}`} a={a} idx={i} reload={reload} />)
            : <p className="admin-muted">{emptyText}</p>}
        </div>
        {answers.length > 0 && (
          <div className="admin-answer__actions" style={{ marginTop: "12px" }}>
            <button className="btn btn--danger-outline btn--sm" onClick={onDelete}>
              {sKey === "sec-pretest" ? tr("adminU.delPretest", "Vymazať celý predtest") : tr("adminU.delTest", "Vymazať test")}
            </button>
          </div>
        )}
      </details>
    </div>
  );
}

export default function AdminUserTests() {
  const { t, tr } = useI18n();
  useTitle("title.adminUserTests");
  const [params] = useSearchParams();
  const uid = params.get("uid");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);
  const details = useOpenState(["sec-pretest"]);

  async function load() {
    if (!uid) { setError(tr("adminUL.noUser", "Chýba používateľ.")); return; }
    try {
      const r = await call(`users/${encodeURIComponent(uid)}/tests`, "GET");
      if (!r) return;
      if (!r.ok) { setError(tr("adminUL.error", "Načítanie zlyhalo.")); return; }
      setData(await r.json());
      setVersion((v) => v + 1);
    } catch (e) {
      setError(tr("adminUL.error", "Načítanie zlyhalo."));
    }
  }

  useEffect(() => {
    load();
  }, []);

  let content;
  if (error) content = <div className="ex-empty">{error}</div>;
  else if (!data) content = <div className="ex-empty">{t("adminUL.loading")}</div>;
  else {
    const pre = data.pretest_summary || {};
    const mains = data.main_tests || [];
    const all = [...(data.pretest || []), ...mains.flatMap((x) => x.answers)];
    const correctCount = all.filter((a) => a.is_correct).length;
    const flagCount = all.filter((a) => a.integrity && a.integrity.active).length;
    content = (
      <>
        <StudentHead s={data.user || {}} />
        <div className="card ul-admin-summary">
          <div className="inv-stats">
            <Chip label={tr("adminUT.sPretest", "Predtest")} value={`${pre.answered || 0}/${pre.total || 0}${pre.done ? " ✓" : ""}`} />
            <Chip label={tr("adminUT.sPretestCorrect", "Predtest správne")} value={`${pre.correct || 0}/${pre.answered || 0}`} />
            <Chip label={tr("adminUT.sMain", "Hlavné testy")} value={mains.length} />
            <Chip label={tr("adminUT.sAnswers", "Odpovedí spolu")} value={all.length} />
            <Chip label={tr("adminUT.sAccuracy", "Úspešnosť")} value={`${pct(correctCount, all.length)} %`} />
            {flagCount ? <span className="orig-chip">{`⚑ ${flagCount} ${tr("orig.activeFlags", "red flag")}`}</span> : null}
          </div>
        </div>
        <div className="ux-list">
          <SectionCard
            sKey="sec-pretest" num="P" title={tr("adminU.pretestSection", "Predtest")}
            answers={data.pretest || []} answered={pre.answered || 0} correct={pre.correct || 0}
            total={pre.total} done={pre.done} flags={pre.active_flags || 0}
            emptyText={tr("adminU.noPretest", "Žiadny predtest.")}
            details={details} version={version} reload={load}
            onDelete={async () => {
              if (!confirm(tr("adminU.confirmDelPretest", "Vymazať celý predtest tohto používateľa?"))) return;
              const r = await call(`users/${encodeURIComponent(uid)}/pretest`, "DELETE");
              if (r && r.ok) load();
            }}
          />
          {mains.map((x, i) => (
            <SectionCard
              key={x.test_session}
              sKey={`sec-${x.test_session}`} num={String(i + 1)} title={`${tr("adminUT.mainTest", "Hlavný test")} ${i + 1}`}
              answers={x.answers} answered={x.answered} correct={x.correct} total={x.total}
              done={x.status === "done"} flags={x.active_flags} emptyText=""
              details={details} version={version} reload={load}
              onDelete={async () => {
                if (!confirm(tr("adminU.confirmDelTest", "Vymazať tento test?"))) return;
                const r = await call(`users/${encodeURIComponent(uid)}/tests/${encodeURIComponent(x.test_session)}`, "DELETE");
                if (r && r.ok) load();
              }}
            />
          ))}
        </div>
        {!mains.length && <div className="ex-empty">{tr("adminU.noMain", "Žiadne hlavné testy.")}</div>}
      </>
    );
  }

  return (
    <AppShell
      active="admin-users"
      greeting={<><h1>{t("adminUT.title")}</h1><p><Link href="/admin-users">{t("adminUL.back")}</Link></p></>}
    >
      <div id="ut-content">{content}</div>
    </AppShell>
  );
}
