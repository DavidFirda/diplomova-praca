import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import AppShell from "../../components/AppShell";
import Link from "../../components/Link";
import OrigFlag, { OrigChip } from "../../components/OrigFlag";
import { category, locale, questionText, tr, useI18n } from "../../lib/i18n";
import { useTitle } from "../../lib/hooks";
import { go } from "../../lib/nav";
import { Chip, SaveButton, StudentHead, useOpenState } from "./shared";

function when(iso) {
  if (!iso) return "";
  const d = new Date(iso.endsWith("Z") || /[+-]\d\d:\d\d$/.test(iso) ? iso : iso + "Z");
  return isNaN(d) ? iso : d.toLocaleString(locale());
}

async function call(path, method, body) {
  const r = await fetch(`/api/admin/ulohy/${path}`, {
    method, credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401 || r.status === 403) { go("/dashboard"); return null; }
  return r;
}

function eventSummary(e) {
  const p = e.payload || {};
  switch (e.type) {
    case "agent_message": return `${p.role === "agent" ? `AI${p.pedagogical_action ? ` [${tr(`adminUL.ped.${p.pedagogical_action}`, p.pedagogical_action)}]` : ""}:` : `${tr("aiA.roleStudent", "Študent")}:`} ${p.text || ""}`;
    case "task_gave_up": return tr("adminUL.gaveUp", "študent zvolil Neviem");
    case "solution_requested": return `${tr("adminUL.solutionRequested", "žiadosť o hotové riešenie (odmietnutá)")}: ${p.text || ""}`;
    case "attempt_submitted": return `#${p.attempt_no}: ${p.is_correct ? "✓" : "✕"} ${p.feedback_kind || ""}`;
    case "submission_rejected": return p.reason || "";
    case "pomdp_update": {
      // odmena = zmena modelu študenta (p. b.); staršie záznamy (pred modelom) nemajú koncepty
      const main = (p.concepts || []).find((c) => c.role === "main");
      const sign = (v) => (v > 0 ? `+${v}` : `${v}`);
      const model = main ? ` · ${category(main.kc)} ${main.before} → ${main.after} %, ${tr("adminUL.rewardSplit", "diagnóza {d} / učenie {l}").replace("{d}", sign(p.reward_diagnosis)).replace("{l}", sign(p.reward_learning))}` : "";
      return `${tr("adminUL.reward", "odmena POMDP")} ${sign(p.reward)}${model} (${p.observation_correct ? tr("stats.resultCorrect", "správne") : tr("stats.resultWrong", "nesprávne")}${p.failed_task ? `, ${tr("adminUL.fiveWrong", "5 chýb")}` : ""}${p.stagnation ? `, ${tr("adminUL.stagnation", "stagnácia")}` : ""})`;
    }
    case "task_assigned": return `${category(p.category || "")}${p.subcategory ? ` › ${category(p.subcategory)}` : ""} (${tr(`adminUL.sel.${p.selection}`, p.selection || "")}${p.mistake ? `, ${tr("adminUL.studentMistake", "chyba študenta")}: ${p.mistake}` : ""}${p.forced ? `, ${tr("adminUL.next.forcedLog", "generovanie nastavil admin")}` : ""}${p.waited_s != null ? `, ${tr("adminUL.bg.waited", "čakal {s} s").replace("{s}", p.waited_s)} – ${tr(`adminUL.bg.wait.${p.wait_result}`, p.wait_result || "")}` : ""})`;
    case "task_prefetch": return `${tr("adminUL.bg.log", "na pozadí")} [${tr(`adminUL.bg.trigger.${p.trigger}`, p.trigger || "")}]: ${tr(`adminUL.bg.status.${p.status}`, p.status || "")}${p.category ? ` – ${category(p.category)}${p.subcategory ? ` › ${category(p.subcategory)}` : ""}` : ""}${p.mistake ? ` (${p.mistake})` : ""}${p.question_id ? ` Q#${p.question_id}` : ""}${p.reason ? `, ${tr(`adminUL.bg.reason.${p.reason}`, p.reason)}` : ""}${p.seconds != null ? `, ${p.seconds} s` : ""}${p.error ? `, ${p.error}` : ""}${((p.attempts || []).slice(-1)[0] || {}).problems?.length ? ` ${JSON.stringify(p.attempts.slice(-1)[0].problems)}` : ""}`;
    case "task_generated": return `${tr("adminUL.generatedOk", "model vytvoril úlohu")} Q#${p.question_id} (${p.model || ""}, ${(p.attempts || []).length}× , ${tr("adminUL.questionMistake", "chyba v úlohe")}: ${p.mistake_type || "–"})`;
    case "task_generation_failed": return `${tr("adminUL.generatedFail", "generovanie zlyhalo")}: ${p.error || ""} ${((p.attempts || []).slice(-1)[0] || {}).problems ? JSON.stringify(((p.attempts || []).slice(-1)[0]).problems) : ""}`;
    case "task_finished": return `${tr(`adminUL.status.${p.status}`, p.status)}, ${tr("adminUL.attemptsUsed", "pokusov")} ${p.attempts_used}`;
    case "integrity_flagged": return `⚑ #${p.attempt_no}: ${(p.reasons || []).join(", ")} → ${p.confirmation || ""}`;
    case "integrity_confirmation_required": return `⚑ ${(p.reasons || []).join(", ")}`;
    default: return Object.keys(p).length ? JSON.stringify(p) : "";
  }
}

function StatusBadge({ a }) {
  const { tr } = useI18n();
  if (a.status === "solved") {
    const txt = tr("adminUL.solvedOn", "vyriešená na {n}. pokus").replace("{n}", a.solved_on_attempt);
    return <span className="ex-badge ex-badge--done">{`✓ ${txt}`}</span>;
  }
  if (a.status === "failed") return <span className="ex-badge ex-badge--fail">{`✕ ${tr("adminUL.failed", "Nevyriešená")}`}</span>;
  if (a.status === "void") return <span className="ex-badge ex-badge--locked">{tr("adminUL.void", "Zrušená")}</span>;
  return <span className="ex-badge ex-badge--progress">{tr("adminUL.open", "Rozpracovaná")}</span>;
}

function Attempt({ tAttempt, reload }) {
  const { tr } = useI18n();
  const codeRef = useRef(null);
  const correctRef = useRef(null);
  const x = tAttempt;
  return (
    <div className={`admin-answer ul-attempt ${x.is_correct ? "ul-attempt--ok" : "ul-attempt--bad"} ${x.integrity && x.integrity.active ? "orig-has-flag" : ""}`} data-attempt={x.id}>
      <div className="admin-answer__head">
        <span><strong>{`${tr("adminUL.attempt", "Pokus")} ${x.attempt_no}/5`}</strong>
          {" "}
          <span className="admin-muted">{` · ${when(x.created_at)}`}</span></span>
        <label className="admin-check">
          <input type="checkbox" defaultChecked={x.is_correct} ref={correctRef} />
          <span>{tr("adminUL.correct", "Správne")}</span>
        </label>
      </div>
      <OrigFlag integrity={x.integrity} id={x.id} after={reload} onPatch={async (id, dismissed) => {
        const r = await call(`attempts/${id}`, "PATCH", { flag_dismissed: dismissed });
        return !!(r && r.ok);
      }} />
      <textarea className="admin-answer__code" rows={4} defaultValue={x.code == null ? "" : x.code} ref={codeRef}></textarea>
      {(x.student_output || "").trim() && (
        <>
          <div className="ux-cell__answer-label">{tr("adminUL.output", "Výstup")}</div>
          <pre className="ux-code">{x.student_output}</pre>
        </>
      )}
      {x.feedback && x.feedback.message && (
        <div className="ul-admin-fb"><b>{tr("adminUL.feedback", "Spätná väzba")}:</b> {x.feedback.message}</div>
      )}
      {x.mistake_label && (
        <div className="ul-admin-fb"><b>{tr("adminUL.mistakeType", "Typ chyby")}:</b> {x.mistake_label}</div>
      )}
      <div className="admin-answer__actions" style={{ marginTop: "8px" }}>
        <SaveButton label={tr("adminUL.save", "Uložiť")} after={reload} onSave={async () => {
          const r = await call(`attempts/${x.id}`, "PATCH", { code: codeRef.current.value, is_correct: correctRef.current.checked });
          return !!(r && r.ok);
        }} />
      </div>
    </div>
  );
}

function Assignment({ a, idx, details, version, reload }) {
  const { tr } = useI18n();
  const closed = a.status === "solved" || a.status === "failed";
  const key = `as-${a.id}`;
  const evKey = `ev-${a.id}`;
  return (
    <div className="ux-ex" data-assignment={a.id}>
      <div className="ux-ex__top">
        <div className="ux-ex__num">{idx + 1}</div>
        <div className="ux-ex__main">
          <div className="ux-ex__title">{`Q#${a.question_id} · ${category(a.category)}${a.subcategory ? ` › ${category(a.subcategory)}` : ""}`}</div>
          <div className="inv-stats" style={{ margin: 0 }}>
            <Chip label={tr("adminUL.attemptsUsed", "pokusov")} value={`${a.attempts_used}/5`} />
            <Chip label={tr("adminUL.hints", "nápovedy")} value={`${a.hints_used}/3`} />
            {a.credit != null && <Chip label={tr("adminUL.credit", "hodnotenie")} value={`${Math.round(a.credit * 100)} %`} />}
            {a.source === "generated" && <span className="inv-chip" title={a.question_mistake_label ? `${tr("adminUL.questionMistake", "chyba v úlohe")}: ${a.question_mistake_label}` : undefined}>{tr("adminUL.generatedTask", "vygenerovaná úloha")}</span>}
            {a.agent_opened && <span className="inv-chip"> {tr("adminUL.agentOpened", "asistent otvorený")}</span>}
            {a.solution_shown && <span className="inv-chip">{tr("adminUL.solutionShown", "riešenie ukázané")}</span>}
            {a.reward != null && <Chip label={tr("adminUL.reward", "odmena POMDP")} value={a.reward} />}
            <OrigChip count={a.active_flags} />
          </div>
        </div>
        <div className="ux-ex__badge"><StatusBadge a={a} /></div>
      </div>
      <details className="ux-ex__answers" data-key={key} {...details(key)}>
        <summary>{`${tr("adminUL.attempt", "Pokus")} (${a.attempts.length})`}</summary>
        <details className="ux-cell__prompt" style={{ margin: "6px 0 10px" }}>
          <summary>{tr("adminUL.instruction", "Zadanie a riešenie")}</summary>
          <pre className="ux-code ux-code--muted">{`${questionText(a)}\n\n${tr("test.input", "Vstup")}: ${a.input_data == null ? "" : a.input_data}`}</pre>
          <div className="ux-cell__answer-label">{tr("adminUL.solution", "Správne riešenie")}</div>
          <pre className="ux-code">{a.solution_code}</pre>
        </details>
        <div className="ux-cells">
          {a.attempts.length
            ? a.attempts.map((x) => <Attempt key={`${x.id}-${version}`} tAttempt={x} reload={reload} />)
            : <p className="admin-muted">{tr("adminUL.noAttempts", "Zatiaľ žiadne pokusy.")}</p>}
        </div>
        <div className="admin-answer__actions" style={{ marginTop: "12px", flexWrap: "wrap" }}>
          {closed && (
            <label className="admin-check">
              <input type="checkbox" key={`tc-${version}`} defaultChecked={a.is_correct} onChange={async (e) => {
                const r = await call(`assignments/${a.id}`, "PATCH", { is_correct: e.target.checked });
                if (r && r.ok) reload();
              }} />
              <span>{tr("adminUL.taskCorrect", "Úloha vyriešená")}</span>
            </label>
          )}
          <button className="btn btn--danger-outline btn--sm" onClick={async () => {
            if (!confirm(tr("adminUL.confirmDelTask", "Vymazať túto úlohu a jej pokusy?"))) return;
            const r = await call(`assignments/${a.id}`, "DELETE");
            if (r && r.ok) reload();
          }}>{tr("adminUL.delTask", "Vymazať úlohu")}</button>
        </div>
      </details>
      {a.events.length > 0 && (
        <details className="ux-ex__answers" data-key={evKey} {...details(evKey)}>
          <summary>{`${tr("adminUL.events", "Log interakcií")} (${a.events.length})`}</summary>
          <div className="admin-table-wrap"><table className="admin-table ul-admin-events"><tbody>
            {a.events.map((e, i) => (
              <tr key={i}>
                <td className="admin-muted" style={{ whiteSpace: "nowrap" }}>{when(e.created_at)}</td>
                <td><code>{e.type}</code></td><td>{eventSummary(e)}</td>
              </tr>
            ))}
          </tbody></table></div>
        </details>
      )}
    </div>
  );
}

// Admin: ďalšia úloha študenta sa nevyberie z DB, ale vygeneruje modelom (jednorazovo).
function NextTaskCard({ uid, state, reload }) {
  const { tr } = useI18n();
  const [sub, setSub] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const jobActive = !!(state && state.job && state.job.active);
  useEffect(() => {                       // kým generovanie na pozadí beží, stav sa obnovuje
    if (!jobActive) return undefined;
    const id = setInterval(reload, 4000);
    return () => clearInterval(id);
  }, [jobActive]);
  if (!state) return null;
  const forced = state.forced;
  const job = state.job;
  const place = (cat, subcat) => `${category(cat || "")}${subcat ? ` › ${category(subcat)}` : ""}`;

  async function send(method) {
    setBusy(true); setMsg("");
    const r = await call(`user/${encodeURIComponent(uid)}/generate-next`, method,
      method === "POST" ? { subcategory: sub || null } : undefined);
    setBusy(false);
    if (!r) return;
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      setMsg(d.error || tr("adminUL.error", "Načítanie zlyhalo."));
      return;
    }
    reload();
  }

  return (
    <div className="card ul-admin-next">
      <div className="ul-admin-next__title">{tr("adminUL.next.title", "Ďalšia úloha")}</div>
      {!state.generation_enabled ? (
        <div className="admin-muted">{tr("adminUL.next.disabled", "Generovanie je vypnuté (AI asistent alebo AI_TASKGEN), úlohy sa vyberajú len z databázy.")}</div>
      ) : forced ? (
        <div className="ul-admin-next__row">
          <span className="ul-generated">
            {`${tr("adminUL.next.forcedOn", "Ďalšia úloha sa vygeneruje")}: ${forced.subcategory
              ? `${category(state.taxonomy.find(([, subs]) => subs.includes(forced.subcategory))?.[0] || "")} › ${category(forced.subcategory)}`
              : tr("adminUL.next.auto", "kategória podľa POMDP, podkategória podľa úspešnosti")}`}
          </span>
          <button className="btn btn--secondary btn--sm" disabled={busy} onClick={() => send("DELETE")}>
            {tr("adminUL.next.cancel", "Zrušiť")}
          </button>
        </div>
      ) : (
        <div className="ul-admin-next__row">
          <select value={sub} onChange={(e) => setSub(e.target.value)} aria-label={tr("adminUL.next.subcategory", "Podkategória")}>
            <option value="">{tr("adminUL.next.auto", "kategória podľa POMDP, podkategória podľa úspešnosti")}</option>
            {state.taxonomy.map(([cat, subs]) => (
              <optgroup key={cat} label={category(cat)}>
                {subs.map((x) => <option key={x} value={x}>{category(x)}</option>)}
              </optgroup>
            ))}
          </select>
          <button className="btn btn--sm" disabled={busy} onClick={() => send("POST")}>
            {tr("adminUL.next.button", "Vygenerovať ďalšiu úlohu")}
          </button>
        </div>
      )}
      {state.generation_enabled && (
        <div className="admin-muted ul-admin-next__note">
          {tr("adminUL.next.note", "Platí jednorazovo: keď študent klikne na ďalšiu úlohu, nevyberie sa z databázy, ale vygeneruje ju model (podľa jeho chýb). Ak generovanie zlyhá, dostane úlohu z databázy; výsledok je v logu úlohy.")}
          {state.open_task && ` ${tr("adminUL.next.openTask", "Študent má rozpracovanú úlohu – nastavenie sa použije až pri ďalšej (rozpracovanú môžeš vymazať).")}`}
        </div>
      )}
      {state.generation_enabled && (
        <div className="ul-admin-bg">
          <div className="ul-admin-bg__head">
            <span className="ul-admin-next__title">{tr("adminUL.bg.title", "Generovanie na pozadí")}</span>
            <button className="btn btn--secondary btn--sm" onClick={reload}>{tr("adminUL.bg.refresh", "Obnoviť")}</button>
          </div>
          {!state.prefetch_enabled && (
            <div className="admin-muted">{tr("adminUL.bg.off", "Vypnuté (AI_TASKGEN_PREFETCH=false): úloha sa generuje, až keď je potrebná, a študent na ňu čaká.")}</div>
          )}
          <div className="ul-admin-bg__row">
            <span className="admin-muted">{tr("adminUL.bg.now", "Stav")}:</span>{" "}
            {!job ? tr("adminUL.bg.none", "zatiaľ nič") : (
              <span className={job.active ? "ul-generated" : undefined}>
                {tr(`adminUL.bg.status.${job.status}`, job.status)}
                {job.category ? ` – ${place(job.category, job.subcategory)}` : ""}
                {job.mistake ? ` (${job.mistake_label || job.mistake})` : ""}
                {job.trigger ? ` [${tr(`adminUL.bg.trigger.${job.trigger}`, job.trigger)}]` : ""}
                {job.question_id ? ` Q#${job.question_id}` : ""}
                {job.reason ? `, ${tr(`adminUL.bg.reason.${job.reason}`, job.reason)}` : ""}
                {job.seconds != null ? `, ${job.seconds} s` : ""}
                {job.error ? `, ${job.error}` : ""}
                {job.started_at ? ` · ${when(job.started_at)}` : ""}
              </span>
            )}
          </div>
          <div className="ul-admin-bg__row">
            <span className="admin-muted">{tr("adminUL.bg.ready", "Pripravené úlohy")}:</span>{" "}
            {state.ready.length === 0 ? tr("adminUL.bg.none", "zatiaľ nič") : state.ready.map((q) => (
              <span key={q.id} className="ul-admin-bg__chip">{`Q#${q.id} ${place(q.category, q.subcategory)}${q.mistake_label ? ` (${q.mistake_label})` : ""}`}</span>
            ))}
          </div>
          {state.warmup_left > 0 && (
            <div className="ul-admin-bg__row admin-muted">
              {tr("adminUL.bg.warmup", "Prvé úlohy sú len z databázy: ešte {n} z {m}.").replace("{n}", state.warmup_left).replace("{m}", state.warmup_tasks)}
            </div>
          )}
        </div>
      )}
      {msg && <div className="ul-admin-next__error">{msg}</div>}
    </div>
  );
}

// Model študenta: všetky vrstvy (services/student_model.snapshot)
function pct(v) { return v == null ? "–" : `${Math.round(100 * v)} %`; }

function StudentModelCard({ m }) {
  if (!m) return null;
  const concepts = Object.entries(m.concepts || {});
  const ev = m.evaluation || {};
  const meta = m.metacognition || {};
  const dlg = m.dialog || {};
  const beh = m.behavior || {};
  const ped = m.pedagogy || {};
  return (
    <details className="card ul-admin-model">
      <summary><strong>{tr("adminUL.model.title", "Model študenta")}</strong>
        <span className="admin-muted">{` · ${tr("adminUL.model.overall", "celkové zvládnutie")} ${pct(m.overall)} · ${tr("adminUL.model.affect", "afekt")}: ${tr(`adminUL.affect.${m.affect?.state}`, m.affect?.state || "")}`}</span>
      </summary>
      <div className="inv-stats" style={{ marginTop: "10px" }}>
        <Chip label={tr("adminUL.model.affect", "Afekt")} value={`${tr(`adminUL.affect.${m.affect?.state}`, m.affect?.state || "–")}${m.affect?.reason ? ` (${m.affect.reason})` : ""}`} />
        <Chip label={tr("adminUL.model.gaming", "Skúšanie naslepo (posl. 5)")} value={beh.gaming_recent ?? "–"} />
        <Chip label={tr("adminUL.model.firstSubmit", "Medián 1. odoslania")} value={beh.median_first_submit_s == null ? "–" : `${beh.median_first_submit_s} s`} />
        <Chip label={tr("adminUL.model.calibration", "Kalibrácia istoty")} value={pct(meta.calibration)} />
        <Chip label={tr("adminUL.model.overconfidence", "Prehnaná istota")} value={pct(meta.overconfidence)} />
        <Chip label={tr("adminUL.model.dependency", "Závislosť na pomoci")} value={pct(dlg.dependency)} />
        <Chip label={tr("adminUL.model.engagement", "Pokračoval po pomoci")} value={pct(dlg.engagement_rate)} />
        <Chip label={tr("adminUL.model.guard", "Zásahy strážcu")} value={dlg.guard_hits ?? 0} />
        <Chip label={tr("adminUL.model.auc", "AUC predikcie")} value={ev.auc == null ? "–" : ev.auc} />
      </div>
      <p className="admin-muted" style={{ margin: "8px 0" }}>
        {tr("adminUL.model.mistakes", "Aktívne chyby")}: {(m.active_mistakes || []).join(", ") || "–"}
        {" · "}{tr("adminUL.model.pedagogy", "Typ pomoci (počet / priem. odmena)")}: {Object.entries(ped).map(([a, v]) => `${tr(`adminUL.ped.${a}`, a)} ${v.n}/${v.mean_reward ?? "–"}`).join(", ")}
      </p>
      <div className="admin-table-wrap"><table className="admin-table">
        <thead><tr>
          <th>{tr("adminUL.model.concept", "Koncept")}</th><th>{tr("adminUL.model.mastery", "Zvládnutie")}</th>
          <th>{tr("adminUL.model.evidence", "Dôkazy")}</th><th>{tr("adminUL.model.predicted", "P(úspech)")}</th>
          <th>{tr("adminUL.model.value", "Hodnota pre POMDP")}</th><th>{tr("adminUL.model.flags", "Stav")}</th>
        </tr></thead>
        <tbody>{concepts.map(([k, c]) => (
          <tr key={k}>
            <td>{category(k)}</td>
            <td>{pct(c.mastery)}{c.observed ? "" : " *"}</td>
            <td>{c.evidence}</td>
            <td>{pct(c.predicted_success)}</td>
            <td>{c.selection_value}</td>
            <td>{[c.stagnation && tr("stats.stagnation", "bez zlepšenia"), c.review && tr("stats.review", "na zopakovanie")].filter(Boolean).join(", ")}</td>
          </tr>
        ))}</tbody>
      </table></div>
      <p className="admin-muted" style={{ marginTop: "6px" }}>{tr("adminUL.model.note", "* neskúšaný koncept (odhad z priemeru kategórie)")}</p>
    </details>
  );
}

export default function AdminUserTasks() {
  const { t, tr } = useI18n();
  useTitle("title.adminUserTasks");
  const [params] = useSearchParams();
  const uid = params.get("uid");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [version, setVersion] = useState(0);
  const details = useOpenState();

  async function load() {
    if (!uid) { setError(tr("adminUL.noUser", "Chýba používateľ.")); return; }
    try {
      const r = await call(`user/${encodeURIComponent(uid)}`, "GET");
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
    const list = data.assignments || [];
    const s = data.summary;
    const avg = s.avg_attempts_to_solve == null ? "–" : s.avg_attempts_to_solve;
    content = (
      <>
        <StudentHead s={data.student || {}} style={{ justifyContent: "space-between", flexWrap: "wrap" }}
          innerStyle={{ display: "flex", alignItems: "center", gap: "14px" }}>
          {list.length > 0 && (
            <button className="btn btn--danger-outline btn--sm" id="del-all" onClick={async () => {
              if (!confirm(tr("adminUL.confirmDelAll", "Vymazať všetky úlohy používateľa?"))) return;
              const r = await call(`user/${uid}`, "DELETE");
              if (r && r.ok) load();
            }}>{tr("adminUL.delAll", "Vymazať všetky úlohy")}</button>
          )}
        </StudentHead>
        <NextTaskCard uid={uid} state={data.next_task} reload={load} />
        <StudentModelCard m={data.student_model} />
        <div className="card ul-admin-summary">
          <div className="inv-stats">
            <Chip label={tr("adminUL.sTotal", "Dokončené úlohy")} value={s.total} />
            <Chip label={tr("adminUL.sSolved", "Vyriešené")} value={s.solved} />
            <Chip label={tr("adminUL.sFailed", "Nevyriešené")} value={s.failed} />
            <Chip label={tr("adminUL.sFirst", "Na 1. pokus")} value={s.solved_first_try} />
            <Chip label={tr("adminUL.sAvg", "Priem. pokusov do vyriešenia")} value={avg} />
            <Chip label={tr("adminUL.sAttempts", "Pokusov spolu")} value={s.total_attempts} />
            <Chip label={tr("adminUL.sReward", "Súčet odmien POMDP")} value={s.total_reward} />
          </div>
        </div>
        {list.length
          ? <div className="ux-list">{list.map((a, i) => <Assignment key={a.id} a={a} idx={i} details={details} version={version} reload={load} />)}</div>
          : <div className="ex-empty">{tr("adminUL.empty", "Používateľ zatiaľ nemá žiadne úlohy.")}</div>}
      </>
    );
  }

  return (
    <AppShell
      active="admin-users"
      greeting={<><h1>{t("adminUL.title")}</h1><p><Link href="/admin-users">{t("adminUL.back")}</Link></p></>}
    >
      <div id="ul-content">{content}</div>
    </AppShell>
  );
}
