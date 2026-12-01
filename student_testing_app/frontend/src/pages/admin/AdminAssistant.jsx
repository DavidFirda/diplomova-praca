import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import AppShell from "../../components/AppShell";
import { toHtml } from "../../lib/aiChat";
import { locale, tr, useI18n } from "../../lib/i18n";
import { useTitle } from "../../lib/hooks";
import { go } from "../../lib/nav";

const when = (iso) => (iso ? new Date(iso).toLocaleString(locale(), { dateStyle: "short", timeStyle: "short" }) : "–");
const ms = (v) => (v == null ? "–" : (v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${v} ms`));
const modeLabel = (mode) => ({ dashboard: "Dashboard", exercise: tr("aiA.modeExercise", "Cvičenie"), task: tr("aiA.modeTask", "Úloha") }[mode] || mode);

async function api(path, opts) {
  const r = await fetch(`/api/admin/assistant${path}`, { credentials: "include", ...(opts || {}) });
  if (r.status === 401) { go("/login"); throw new Error("401"); }
  if (r.status === 403) { go("/dashboard"); throw new Error("403"); }
  let d = {};
  try { d = await r.json(); } catch (e) {}
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}

function qs(filters) {
  return new URLSearchParams(Object.fromEntries(Object.entries(filters).filter(([, v]) => v))).toString();
}

function FilterNote({ filters, onClear }) {
  const { tr } = useI18n();
  if (!filters.student_id) return null;
  return (
    <p className="ai-muted">{tr("aiA.filteredStudent", "Filtrované na študenta")} #{filters.student_id} ·
      {" "}
      <a href="#" id="ai-clear-student" onClick={(e) => { e.preventDefault(); onClear(); }}>{tr("aiA.clearFilter", "zrušiť filter")}</a></p>
  );
}

function Overview({ filters, onClear }) {
  const { tr } = useI18n();
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    setD(null);
    setError(null);
    api(`/stats?${qs(filters)}`).then((x) => { if (alive) setD(x); }).catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [filters.student_id]);

  if (error) return <p>{error}</p>;
  if (!d) return <p className="ai-muted">{tr("aiA.loading", "Načítavam…")}</p>;
  const q = (m) => (d.by_mode[m] || {}).student || 0;
  const kpi = (v, l) => <div className="ai-kpi"><div className="ai-kpi__v">{v}</div><div className="ai-kpi__l">{l}</div></div>;
  const hints = d.hints_by_level || {};
  return (
    <>
      <FilterNote filters={filters} onClear={onClear} />
      <div className="ai-admin-card">
        <h3>{tr("aiA.ovTitle", "Používanie")}</h3>
        <div className="ai-kpis">
          {kpi(q("dashboard"), tr("aiA.qDashboard", "otázok – dashboard"))}
          {kpi(q("exercise"), tr("aiA.qExercise", "otázok – cvičenia"))}
          {kpi(q("task"), tr("aiA.qTask", "otázok/nápoved – úlohy"))}
          {kpi(d.answers, tr("aiA.answers", "odpovedí spolu"))}
          {kpi(ms(d.avg_first_token_ms), tr("aiA.firstToken", "priemer do prvého slova"))}
          {kpi(ms(d.avg_latency_ms), tr("aiA.latency", "priemer celej odpovede"))}
          {kpi(d.avg_tokens_out ?? "–", tr("aiA.tokens", "priem. tokenov odpovede"))}
          {kpi(d.inserts, tr("aiA.inserts", "vložení kódu do bunky"))}
        </div>
        <p className="ai-muted" style={{ marginTop: "10px" }}>
          {`${tr("aiA.statuses", "Stav odpovedí")}: ${Object.entries(d.statuses || {}).map(([k, v]) => `${k} ${v}`).join(" · ") || "–"} · ${tr("aiA.hints", "Nápovedy podľa úrovne")}: 1 → ${hints["1"] || 0}, 2 → ${hints["2"] || 0}, 3 → ${hints["3"] || 0}`}
        </p>
      </div>
      <div className="ai-admin-card">
        <h3>{tr("aiA.topSources", "Najčastejšie zdroje RAG")}</h3>
        {d.top_sources.length ? (
          <table className="ai-table">
            <thead><tr><th>{tr("aiA.type", "Typ")}</th><th>{tr("aiA.material", "Materiál")}</th><th>{tr("aiA.count", "Použité")}</th></tr></thead>
            <tbody>
              {d.top_sources.map((s, i) => (
                <tr key={i}>
                  <td>{s.type === "prednaska" ? tr("mat.lecture", "Prednáška") + (s.lecture_no != null ? " " + s.lecture_no : "") : tr("mat.book", "Kniha")}</td>
                  <td>{s.title}</td>
                  <td>{s.count}×</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="ai-muted">{tr("aiA.none", "Zatiaľ žiadne.")}</p>}
      </div>
    </>
  );
}

function guardText(g, tr) {
  const RULE = {
    similar_to_solution: tr("aiA.rule.similar", "kód podobný riešeniu"),
    solves_task: tr("aiA.rule.solves", "kód po spustení vyrieši úlohu"),
    solution_line_in_text: tr("aiA.rule.line", "riadok riešenia v texte"),
    solution_in_answer: tr("aiA.rule.answer", "riešenie v odpovedi"),
    full_exercise_solution: tr("aiA.rule.fullEx", "celá implementácia funkcie zo cvičenia"),
    long_code: tr("aiA.rule.long", "príliš dlhý kód"),
    code_in_dashboard: tr("aiA.rule.dashCode", "kód na dashboarde"),
    dashboard_forbidden: tr("aiA.rule.forbidden", "interné informácie aplikácie"),
    link_not_allowed: tr("aiA.rule.link", "nepovolený odkaz"),
    run_check_unavailable: tr("aiA.rule.runner", "overenie spustením nedostupné"),
  };
  return g.map((h) => `${RULE[h.rule] || h.rule} → ${h.action}${h.detail ? ` (${h.detail})` : ""}`).join("; ");
}

function ConvMessage({ m }) {
  const { tr } = useI18n();
  const who = m.role === "student" ? tr("aiA.roleStudent", "Študent") : m.role === "assistant" ? tr("aiA.roleAssistant", "Asistent") : tr("aiA.roleEvent", "Udalosť");
  const html = useMemo(() => (m.role === "event" ? null : toHtml(m.text == null ? "" : String(m.text))), [m]);
  const badges = [];
  if (m.hint_level) badges.push(<span key="hint" className="ai-badge ai-badge--info">{tr("aiA.hint", "nápoveda")} {m.hint_level}/3</span>);
  if (m.role === "assistant") {
    badges.push(<span key="st" className={`ai-badge ${m.status === "ok" ? "ai-badge--ok" : m.status === "fallback" ? "ai-badge--warn" : "ai-badge--err"}`}>{m.status}</span>);
    badges.push(<span key="model">{m.model || ""}{m.think ? ` (think ${m.think})` : ""} · {m.prompt_version || ""}</span>);
    badges.push(<span key="lat">{tr("aiA.firstWord", "1. slovo")} {ms(m.first_token_ms)} · {tr("aiA.total", "spolu")} {ms(m.latency_ms)} · {m.tokens_in ?? "–"}→{m.tokens_out ?? "–"} tok.</span>);
    const r = m.context && m.context.retrieval;
    if (r) badges.push(<span key="rag" title={(r.extra_queries || []).join(" | ")}>RAG: {r.vectors ? tr("aiA.vectorsBm25", "vektory + BM25") : "BM25"}{r.error ? " ⚠" : ""}</span>);
  }
  if (m.role === "event" && m.kind === "insert") {
    badges.push(<span key="ins" className="ai-badge ai-badge--ok">{tr("aiA.inserted", "vložené do")} {(m.context || {}).target || ""} ({(m.context || {}).how || ""})</span>);
  }
  const sources = m.sources || [];
  return (
    <div className={`ai-conv__msg ai-conv__msg--${m.role}`}>
      <div className="ai-conv__meta"><strong>{who}</strong> · {when(m.created_at)} {badges.map((b, i) => <Fragment key={i}>{i > 0 ? " " : ""}{b}</Fragment>)}</div>
      {m.role === "event"
        ? <div className="ai-conv__text"><pre>{m.text}</pre></div>
        : <div className="ai-conv__text" data-md="" dangerouslySetInnerHTML={{ __html: html }} />}
      {(m.guard || []).length > 0 && <div className="ai-guard">⚑ {tr("aiA.guard", "Strážca")}: {guardText(m.guard, tr)}</div>}
      {sources.length > 0 && (
        <details className="ai-sources"><summary>{tr("aiA.ragSources", "Zdroje RAG")} ({sources.length})</summary>
          <table className="ai-table ai-src-table">
            <thead><tr><th>#</th><th>{tr("aiA.source", "Zdroj")}</th><th>{tr("aiA.location", "Poloha")}</th><th>{tr("aiA.score", "Skóre")}</th><th>{tr("aiA.signals", "Signály")}</th><th>{tr("aiA.snippet", "Úryvok")}</th></tr></thead>
            <tbody>
              {sources.map((s, i) => (
                <tr key={i}>
                  <td>[{s.rank}]</td>
                  <td>{s.type === "prednaska" ? tr("mat.lecture", "Prednáška") + (s.lecture_no != null ? " " + s.lecture_no : "") : tr("mat.book", "Kniha")}<br /><span className="ai-muted">{s.title}</span></td>
                  <td>{s.location}</td>
                  <td>{s.score ?? "–"}</td>
                  <td className="ai-muted">{s.signals || ""}</td>
                  <td className="snip">{(s.snippet || "").slice(0, 260)}{(s.snippet || "").length > 260 ? "…" : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}

function ConversationDetail({ id, onDeleted }) {
  const { tr } = useI18n();
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const ref = useRef(null);

  useEffect(() => {
    let alive = true;
    setD(null);
    setError(null);
    api(`/conversations/${id}`).then((x) => { if (alive) setD(x); }).catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [id]);

  useEffect(() => {
    if (d && ref.current) ref.current.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [d]);

  if (error) return <p>{error}</p>;
  if (!d) return <div className="ai-admin-card"><p className="ai-muted">{tr("aiA.loading", "Načítavam…")}</p></div>;
  const c = d.conversation;
  return (
    <div className="ai-admin-card" ref={ref}>
      <h3>{c.student_name} ({c.student_login}) · {modeLabel(c.mode)} · {c.context}</h3>
      <div className="ai-filters">
        <span className="ai-muted">{tr("aiA.started", "Začiatok")}: {when(c.created_at)} · {tr("aiA.last", "Posledná aktivita")}: {when(c.updated_at)}</span>
        <button type="button" className="btn--secondary" id="conv-export" onClick={() => {
          window.location.href = `/api/admin/assistant/export.csv?student_id=${c.student_id}&mode=${c.mode}`;
        }}>{tr("aiA.exportOne", "Export tejto konverzácie")}</button>
        <button type="button" className="danger" id="conv-delete" onClick={async () => {
          if (!confirm(tr("aiA.deleteConfirm", "Naozaj zmazať celú konverzáciu? Nedá sa to vrátiť."))) return;
          try { await api(`/conversations/${id}`, { method: "DELETE" }); onDeleted(); }
          catch (e) { alert(e.message); }
        }}>{tr("aiA.delete", "Zmazať konverzáciu")}</button>
      </div>
      <div className="ai-conv">{d.messages.map((m, i) => <ConvMessage key={m.id || i} m={m} />)}</div>
    </div>
  );
}

function Conversations({ filters, setFilters, onClear, refreshKey }) {
  const { tr } = useI18n();
  const [form, setForm] = useState({ q: filters.q, mode: filters.mode, days: filters.days, guard: !!filters.guard });
  const [offset, setOffset] = useState(0);
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setList(null);
    setError(null);
    api(`/conversations?${qs(filters)}&limit=50&offset=${offset}`)
      .then((x) => { if (alive) setList(x); })
      .catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [filters, offset, refreshTick, refreshKey]);

  function readFilters() {
    return { ...filters, q: form.q.trim(), mode: form.mode, days: form.days, guard: form.guard ? "1" : "" };
  }

  function apply() {
    setFilters(readFilters());
    setOffset(0);
    setRefreshTick((x) => x + 1);
  }

  let listContent;
  if (error) listContent = <p>{error}</p>;
  else if (!list) listContent = <p className="ai-muted">{tr("aiA.loading", "Načítavam…")}</p>;
  else if (!list.conversations.length) listContent = <p className="ai-muted">{tr("aiA.noConv", "Žiadne konverzácie.")}</p>;
  else {
    listContent = (
      <>
        <div className="ai-table-wrap"><table className="ai-table">
          <thead><tr><th>{tr("aiA.student", "Študent")}</th><th>{tr("aiA.context", "Kde")}</th><th>{tr("aiA.questions", "Otázky")}</th>
            <th>{tr("aiA.hintsShort", "Nápovedy")}</th><th>{tr("aiA.guardShort", "Strážca")}</th><th>{tr("aiA.insertsShort", "Vložené")}</th><th>{tr("aiA.last", "Posledná aktivita")}</th></tr></thead>
          <tbody>
            {list.conversations.map((c) => (
              <tr className="is-clickable" data-id={c.id} key={c.id} onClick={() => setOpenId(c.id)}>
                <td><strong>{c.student_name}</strong><br /><span className="ai-muted">{c.student_login}</span></td>
                <td><span className="ai-badge ai-badge--info">{modeLabel(c.mode)}</span><br /><span className="ai-muted">{c.context}</span></td>
                <td>{c.questions}</td><td>{c.hints || "–"}</td>
                <td>{c.guard_hits ? <span className="ai-badge ai-badge--warn">{c.guard_hits}</span> : "–"}</td>
                <td>{c.inserts || "–"}</td><td>{when(c.updated_at)}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
        <div className="ai-filters" style={{ marginTop: "10px" }}>
          <span className="ai-muted">{offset + 1}–{offset + list.conversations.length} / {list.total}</span>
          {offset > 0 && <button type="button" id="p-prev" className="btn--secondary" onClick={() => setOffset(Math.max(0, offset - 50))}>←</button>}
          {offset + list.conversations.length < list.total && <button type="button" id="p-next" className="btn--secondary" onClick={() => setOffset(offset + 50)}>→</button>}
        </div>
      </>
    );
  }

  return (
    <>
      <div className="ai-admin-card">
        <FilterNote filters={filters} onClear={onClear} />
        <div className="ai-filters">
          <input type="search" id="f-q" placeholder={tr("aiA.search", "Hľadať text alebo študenta…")} value={form.q}
            onChange={(e) => setForm({ ...form, q: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter") apply(); }} />
          <select id="f-mode" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}>
            <option value="">{tr("aiA.allModes", "Všetky režimy")}</option>
            <option value="dashboard">Dashboard</option>
            <option value="exercise">{tr("aiA.exercise", "Cvičenia")}</option>
            <option value="task">{tr("aiA.task", "Úlohy")}</option>
          </select>
          <select id="f-days" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })}>
            <option value="">{tr("aiA.allTime", "Celé obdobie")}</option>
            <option value="1">{tr("aiA.day", "Posledný deň")}</option>
            <option value="7">{tr("aiA.week", "Posledný týždeň")}</option>
            <option value="30">{tr("aiA.month", "Posledných 30 dní")}</option>
          </select>
          <label className="ai-muted"><input type="checkbox" id="f-guard" className="ai-toggle" checked={form.guard}
            onChange={(e) => setForm({ ...form, guard: e.target.checked })} /> {tr("aiA.onlyGuard", "len so zásahom strážcu")}</label>
          <button type="button" id="f-apply" onClick={apply}>{tr("aiA.filter", "Filtrovať")}</button>
          <button type="button" id="f-export" className="btn--secondary" onClick={() => {
            const next = readFilters();
            setFilters(next);
            window.location.href = `/api/admin/assistant/export.csv?${qs(next)}`;
          }}>{tr("aiA.export", "Export CSV")}</button>
        </div>
        <div id="conv-list">{listContent}</div>
      </div>
      <div id="conv-detail">
        {openId != null && (
          <ConversationDetail key={openId} id={openId} onDeleted={() => { setOpenId(null); setRefreshTick((x) => x + 1); }} />
        )}
      </div>
    </>
  );
}

function Settings() {
  const { tr } = useI18n();
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState("");

  function applyData(x) {
    setD(x);
    setForm({ chat_model: x.config.chat_model || "", think: String(x.config.think), temperature: x.config.temperature == null ? "" : String(x.config.temperature), enabled: x.config.enabled ? "true" : "false" });
  }

  useEffect(() => {
    api("/settings").then(applyData).catch((e) => setError(e.message));
  }, []);

  if (error) return <p>{error}</p>;
  if (!d || !form) return <p className="ai-muted">{tr("aiA.loading", "Načítavam…")}</p>;
  const c = d.config;
  const h = d.health;
  const yes = (b) => (b ? "✓" : "✗");

  async function save() {
    setMsg("…");
    try {
      const nd = await api("/settings", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_model: form.chat_model.trim(), think: form.think, temperature: form.temperature, enabled: form.enabled === "true" }),
      });
      applyData(nd);
      setMsg("✓ " + tr("aiA.saved", "Uložené"));
    } catch (e) {
      setMsg(e.message);
    }
  }

  async function test() {
    setMsg(tr("aiA.testing", "Čakám na odpoveď modelu…"));
    try {
      const r = await fetch("/api/admin/assistant/test", { method: "POST", credentials: "include" });
      const x = await r.json();
      setMsg(x.ok ? `✓ „${x.text}“ (${ms(x.stats.latency_ms)}, ${x.stats.tok_s ?? "–"} tok/s)` : `✗ ${x.error}`);
    } catch (e) {
      setMsg(e.message);
    }
  }

  return (
    <>
      <div className="ai-admin-card">
        <h3>{tr("aiA.ollama", "Stav Ollamy")}</h3>
        <div className="ai-health">
          {h.ok ? <span className="ai-badge ai-badge--ok">{tr("aiA.running", "beží")}</span> : <span className="ai-badge ai-badge--err">{tr("aiA.notRunning", "nedostupná")}</span>}
          {" "}
          <span className="ai-muted">{c.ollama_url}</span><br />
          {tr("aiA.chatModel", "Jazykový model")}: <strong>{c.chat_model}</strong> {h.ok ? yes(h.chat_model_present) : ""}
          {" · "}{tr("aiA.embedModel", "Embedding model")}: <strong>{c.embed_model}</strong> {h.ok ? yes(h.embed_model_present) : ""}
          {h.error && <><br /><span style={{ color: "var(--danger)" }}>{h.error}</span></>}
          {h.ok && !h.chat_model_present && <><br /><span style={{ color: "var(--warning)" }}>{tr("aiA.pullHint", "Model nie je stiahnutý: ollama pull")} {c.chat_model}</span></>}
          {h.ok && h.models.length > 0 && <><br /><span className="ai-muted">{tr("aiA.installed", "Stiahnuté")}: {h.models.join(", ")}</span></>}
        </div>
      </div>
      <div className="ai-admin-card">
        <h3>{tr("aiA.modelSettings", "Nastavenie modelu")}</h3>
        <div className="ai-settings">
          <label>{tr("aiA.chatModel", "Jazykový model")}
            <input id="s-model" value={form.chat_model} list="s-models" onChange={(e) => setForm({ ...form, chat_model: e.target.value })} />
            <datalist id="s-models">{(h.models || []).map((m) => <option key={m} value={m} />)}</datalist>
          </label>
          <label>{tr("aiA.think", "Uvažovanie (think)")}
            <select id="s-think" value={form.think} onChange={(e) => setForm({ ...form, think: e.target.value })}>
              {["false", "true", "low", "medium", "high"].map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>
          <label>{tr("aiA.temperature", "Teplota")}
            <input id="s-temp" type="number" step="0.05" min="0" max="1.5" value={form.temperature} onChange={(e) => setForm({ ...form, temperature: e.target.value })} />
          </label>
          <label>{tr("aiA.enabled", "Asistent pre študentov")}
            <select id="s-enabled" value={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.value })}>
              <option value="true">{tr("aiA.on", "zapnutý")}</option>
              <option value="false">{tr("aiA.off", "vypnutý")}</option>
            </select>
          </label>
        </div>
        <p className="ai-muted">
          {tr("aiA.envNote", "Predvolené hodnoty sú v .env")} (AI_CHAT_MODEL={c.env_model}, AI_THINK={c.env_think}).
          {" "}{tr("aiA.thinkNote", "qwen3.8 s think=true odpovedá presnejšie, ale ~10× pomalšie (podľa prieskumu ~40 s).")}
          {" "}{tr("aiA.limits", "Limit")}: {c.rate_limit} {tr("aiA.msgsPer", "správ /")} {Math.round(c.rate_window / 60)} min {tr("aiA.perStudent", "na študenta")}, {c.max_concurrent} {tr("aiA.concurrent", "odpovede naraz na worker")}, RAG k={c.rag_k}.
        </p>
        <div className="ai-filters">
          <button type="button" id="s-save" onClick={save}>{tr("aiA.save", "Uložiť")}</button>
          <button type="button" id="s-test" className="btn--secondary" onClick={test}>{tr("aiA.test", "Otestovať model")}</button>
          <span id="s-msg" className="ai-muted">{msg}</span>
        </div>
      </div>
    </>
  );
}

export default function AdminAssistant() {
  const { t } = useI18n();
  useTitle("title.adminAssistant");
  const [filters, setFilters] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return { student_id: params.get("student_id") || "", mode: params.get("mode") || "", q: "", days: "", guard: "" };
  });
  const [tab, setTab] = useState(filters.student_id ? "conversations" : "overview");
  const [visited, setVisited] = useState(() => new Set([filters.student_id ? "conversations" : "overview"]));
  const [tabKey, setTabKey] = useState(0);
  const [convKey, setConvKey] = useState(0);

  function show(next) {
    setTab(next);
    setVisited((v) => new Set(v).add(next));
    setTabKey((k) => k + 1);
    if (next === "conversations") setConvKey((k) => k + 1);
  }

  function clearStudent() {
    setFilters((f) => ({ ...f, student_id: "" }));
    window.history.replaceState(window.history.state, "", window.location.pathname);
    setTabKey((k) => k + 1);
  }

  return (
    <AppShell active="admin-assistant" greeting={<><h1>{t("aiA.title")}</h1><p>{t("aiA.subtitle")}</p></>}>
      <div className="ai-admin-tabs" role="tablist">
        <button type="button" data-tab="overview" className={tab === "overview" ? "active" : ""} onClick={() => show("overview")}>{t("aiA.tabOverview")}</button>
        <button type="button" data-tab="conversations" className={tab === "conversations" ? "active" : ""} onClick={() => show("conversations")}>{t("aiA.tabConversations")}</button>
        <button type="button" data-tab="settings" className={tab === "settings" ? "active" : ""} onClick={() => show("settings")}>{t("aiA.tabSettings")}</button>
      </div>
      <section id="tab-overview" hidden={tab !== "overview"}>
        {tab === "overview" && <Overview key={`o-${tabKey}`} filters={filters} onClear={clearStudent} />}
      </section>
      <section id="tab-conversations" hidden={tab !== "conversations"}>
        {visited.has("conversations") && <Conversations filters={filters} setFilters={setFilters} onClear={clearStudent} refreshKey={convKey} />}
      </section>
      <section id="tab-settings" hidden={tab !== "settings"}>
        {tab === "settings" && <Settings key={`s-${tabKey}`} />}
      </section>
    </AppShell>
  );
}
