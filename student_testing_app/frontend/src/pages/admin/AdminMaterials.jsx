import { useEffect, useRef, useState } from "react";
import AppShell from "../../components/AppShell";
import { useI18n } from "../../lib/i18n";
import { useTitle } from "../../lib/hooks";
import { go } from "../../lib/nav";

const size = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} kB`);
const STATUS = {
  pending: ["ai-badge--info", "čaká"], indexing: ["ai-badge--warn", "indexujem…"],
  ready: ["ai-badge--ok", "pripravené"], error: ["ai-badge--err", "chyba"],
};

async function api(path, opts) {
  const r = await fetch(`/api/admin/materials${path}`, { credentials: "include", ...(opts || {}) });
  if (r.status === 401) { go("/login"); throw new Error("401"); }
  if (r.status === 403) { go("/dashboard"); throw new Error("403"); }
  let d = {};
  try { d = await r.json(); } catch (e) {}
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}

function onNativeChange(fn) {
  return (el) => {
    if (el && !el.__adaptpyChange) {
      el.__adaptpyChange = true;
      el.addEventListener("change", (e) => fn(e.target.value));
    }
  };
}

function MaterialRow({ m, reload }) {
  const { tr } = useI18n();
  const [cls, label] = STATUS[m.status] || ["", m.status];

  async function patch(field, value) {
    try {
      await api(`/${m.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [field]: value }) });
      if (field === "kind" || field === "title") reload();
    } catch (e) {
      alert(e.message);
      reload();
    }
  }

  return (
    <tr data-id={m.id}>
      <td>
        <input className="mat-admin-title" data-f="title" defaultValue={m.title} ref={onNativeChange((v) => patch("title", v))} />
        <div className="ai-muted">{m.original_name} · {size(m.size_bytes)}</div>
      </td>
      <td>
        <select data-f="kind" className="mat-admin-num" style={{ width: "auto" }} value={m.kind} onChange={(e) => patch("kind", e.target.value)}>
          <option value="prednaska">{tr("mat.lecture", "Prednáška")}</option>
          <option value="kniha">{tr("mat.book", "Kniha")}</option>
        </select>
      </td>
      <td>
        <input className="mat-admin-num" data-f="lecture_no" type="number" min="0" defaultValue={m.lecture_no ?? ""} disabled={m.kind === "kniha"}
          ref={onNativeChange((v) => patch("lecture_no", v))} />
      </td>
      <td>
        <input className="mat-admin-num" data-f="weight" type="number" step="0.1" min="0" max="3" placeholder={m.default_weight} defaultValue={m.weight ?? ""}
          ref={onNativeChange((v) => patch("weight", v))} />
      </td>
      <td>
        <span className={`ai-badge ${cls}`}>{tr("aiM.status." + m.status, label)}</span>
        {m.status === "ready" && <div className="ai-muted">{m.chunks} {tr("aiM.chunks", "kúskov")}</div>}
        {m.error && <div className="ai-muted" style={{ color: "var(--danger)" }} title={m.error}>{m.error.slice(0, 80)}</div>}
      </td>
      <td><input type="checkbox" className="ai-toggle" data-f="use_in_assistant" checked={!!m.use_in_assistant} onChange={(e) => patch("use_in_assistant", e.target.checked)} /></td>
      <td><input type="checkbox" className="ai-toggle" data-f="visible_to_students" checked={!!m.visible_to_students} onChange={(e) => patch("visible_to_students", e.target.checked)} /></td>
      <td>
        <div className="ai-actions">
          <a className="btn btn--secondary btn--sm" href={`/api/admin/materials/${m.id}/download`}>{tr("aiM.download", "Stiahnuť")}</a>
          <button type="button" data-act="reindex" className="btn--secondary" onClick={async () => {
            try { await api(`/${m.id}/reindex`, { method: "POST" }); reload(); } catch (e) { alert(e.message); }
          }}>{tr("aiM.reindex", "Reindex")}</button>
          <button type="button" data-act="delete" className="danger" onClick={async () => {
            if (!confirm(tr("aiM.deleteConfirm", "Zmazať materiál aj jeho index? Súbor sa natrvalo odstráni zo servera."))) return;
            try { await api(`/${m.id}`, { method: "DELETE" }); reload(); } catch (e) { alert(e.message); }
          }}>{tr("aiM.delete", "Zmazať")}</button>
        </div>
      </td>
    </tr>
  );
}

export default function AdminMaterials() {
  const { t, tr } = useI18n();
  useTitle("AdaptPy – Materiály (správa)");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [kind, setKind] = useState("prednaska");
  const [visible, setVisible] = useState(false);
  const [uploadMsg, setUploadMsg] = useState("");
  const [q, setQ] = useState("");
  const [k, setK] = useState("5");
  const [search, setSearch] = useState(null);
  const filesRef = useRef(null);
  const pollTimer = useRef(null);
  const alive = useRef(true);

  async function load() {
    let d;
    try {
      d = await api("");
    } catch (e) {
      if (alive.current) setError(e.message);
      return;
    }
    if (!alive.current) return;
    setError(null);
    setData(d);
    const busy = d.materials.some((m) => m.status === "pending" || m.status === "indexing");
    clearTimeout(pollTimer.current);
    if (busy) pollTimer.current = setTimeout(load, 3000);
  }

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
      clearTimeout(pollTimer.current);
    };
  }, []);

  async function upload(e) {
    e.preventDefault();
    const files = filesRef.current.files;
    if (!files.length) { setUploadMsg(tr("aiM.noFile", "Vyber súbory.")); return; }
    const fd = new FormData();
    [...files].forEach((f) => fd.append("files", f));
    fd.append("kind", kind);
    fd.append("visible_to_students", visible ? "true" : "false");
    setUploadMsg(tr("aiM.uploading", "Nahrávam…"));
    try {
      const d = await api("", { method: "POST", body: fd });
      const reasons = { duplicate: tr("aiM.dup", "už existuje"), unsupported: tr("aiM.unsupported", "nepodporovaný typ"), too_large: tr("aiM.tooLarge", "príliš veľký") };
      const skipped = d.skipped.map((s) => `${s.name} (${reasons[s.reason] || s.reason})`);
      setUploadMsg(`✓ ${d.created.length} ${tr("aiM.uploaded", "nahraných")}` + (skipped.length ? ` · ${tr("aiM.skipped", "preskočené")}: ${skipped.join(", ")}` : ""));
      filesRef.current.value = "";
      load();
    } catch (err) {
      setUploadMsg(err.message);
    }
  }

  async function reindexAll() {
    if (!confirm(tr("aiM.reindexConfirm", "Prepočítať index všetkých materiálov? Pri knihách to môže trvať niekoľko minút."))) return;
    try { await api("/reindex-all", { method: "POST" }); load(); } catch (e) { alert(e.message); }
  }

  async function searchTest() {
    const question = q.trim();
    if (!question) return;
    setSearch({ loading: true });
    try {
      const d = await api("/search-test", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, k: Number(k) }),
      });
      setSearch({ data: d });
    } catch (e) {
      setSearch({ error: e.message });
    }
  }

  let note = "";
  let indexInfo = "";
  let table = null;
  if (data) {
    note = `${tr("aiM.formats", "Podporované")}: ${data.upload_exts.join(", ")} · max ${data.max_upload_mb} MB · ${tr("aiM.zipNote", "zip = napr. kódy z prednášky")}`;
    const i = data.index;
    indexInfo = `· ${i.materials_in_assistant} ${tr("aiM.inAssistant", "v asistentovi")}, ${i.chunks_in_assistant} ${tr("aiM.chunks", "kúskov")}, embedding ${i.embed_model}`
      + (i.outdated_embeddings ? ` · ⚠ ${i.outdated_embeddings} ${tr("aiM.outdated", "s iným embedding modelom – reindexuj")}` : "");
    if (!data.materials.length) {
      table = <p className="ai-muted">{tr("aiM.empty", "Zatiaľ žiadne materiály. Nahraj prednášky (pptx) a knihy (pdf).")}</p>;
    } else {
      table = (
        <table className="ai-table">
          <thead><tr>
            <th>{tr("aiM.colTitle", "Názov")}</th><th>{tr("aiM.colType", "Typ")}</th><th>{tr("aiM.colNo", "Č. prednášky")}</th>
            <th>{tr("aiM.colWeight", "Váha")}</th><th>{tr("aiM.colStatus", "Stav")}</th>
            <th>{tr("aiM.colAssistant", "Asistent")}</th><th>{tr("aiM.colStudents", "Študenti")}</th><th></th>
          </tr></thead>
          <tbody>{data.materials.map((m) => <MaterialRow key={`${m.id}-${m.title}-${m.kind}-${m.lecture_no}-${m.weight}`} m={m} reload={load} />)}</tbody>
        </table>
      );
    }
  } else if (error) {
    table = <p>{error}</p>;
  }

  let searchOut = null;
  if (search && search.loading) searchOut = <p className="ai-muted">{tr("aiA.loading", "Načítavam…")}</p>;
  else if (search && search.error) searchOut = <p>{search.error}</p>;
  else if (search && search.data) {
    const info = search.data.info;
    searchOut = (
      <>
        <p className="ai-muted">{tr("aiM.indexSize", "Kúskov v indexe")}: {info.chunks_total} · {info.vectors ? tr("aiA.vectorsBm25", "vektory + BM25") : "BM25"}{info.error ? ` · ⚠ ${info.error}` : ""}</p>
        <div className="ai-search-results">
          {search.data.results.length ? search.data.results.map((r, i) => (
            <div className="item" key={i}><strong>[{r.rank}] {r.label}</strong>
              {" "}
              <span className="ai-muted">· {tr("aiA.score", "skóre")} {r.score} · {Object.entries(r.signals || {}).map(([sk, sv]) => `${sk} #${sv}`).join(", ")}</span>
              <pre>{r.text}</pre></div>
          )) : <p className="ai-muted">{tr("aiM.noResults", "Nič sa nenašlo.")}</p>}
        </div>
      </>
    );
  }

  return (
    <AppShell active="admin-materials" greeting={<><h1>{t("aiM.title")}</h1><p>{t("aiM.subtitle")}</p></>}>
      <div id="mat-admin">
        <div className="ai-admin-card">
          <h3>{tr("aiM.upload", "Nahrať materiály")}</h3>
          <form className="mat-upload" id="mat-form" onSubmit={upload}>
            <input type="file" id="mat-files" multiple ref={filesRef} />
            <select id="mat-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="prednaska">{tr("mat.lecture", "Prednáška")}</option>
              <option value="kniha">{tr("mat.book", "Kniha")}</option>
            </select>
            <label className="inline"><input type="checkbox" id="mat-visible" checked={visible} onChange={(e) => setVisible(e.target.checked)} /> {tr("aiM.visibleNew", "sprístupniť študentom")}</label>
            <button type="submit" className="btn-sm">{tr("aiM.uploadBtn", "Nahrať a zaindexovať")}</button>
            <span className="ai-muted" id="mat-upload-msg">{uploadMsg}</span>
          </form>
          <p className="ai-muted" id="mat-upload-note">{note}</p>
        </div>
        <div className="ai-admin-card">
          <h3>{`${tr("aiM.list", "Materiály")} `}<span className="ai-muted" id="mat-index-info">{indexInfo}</span></h3>
          <div className="ai-filters">
            <button type="button" className="btn--secondary" id="mat-reindex-all" onClick={reindexAll}>{tr("aiM.reindexAll", "Reindexovať všetko")}</button>
            <span className="ai-muted">{tr("aiM.weightNote", "Váha: prednášky 1,0 a knihy 0,6 (knihy majú veľa kúskov a sú po anglicky, bez nižšej váhy by vytlačili slajdy).")}</span>
          </div>
          <div className="ai-table-wrap" id="mat-table">{table}</div>
        </div>
        <div className="ai-admin-card">
          <h3>{tr("aiM.searchTest", "Test vyhľadávania (RAG)")}</h3>
          <div className="ai-filters">
            <input type="search" id="mat-q" style={{ flex: 1, minWidth: "240px" }} placeholder={tr("aiM.searchPh", "napr. ako funguje dedenie")}
              value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") searchTest(); }} />
            <select id="mat-k" value={k} onChange={(e) => setK(e.target.value)}>
              {[3, 5, 8].map((n) => <option key={n} value={String(n)}>k = {n}</option>)}
            </select>
            <button type="button" id="mat-search" onClick={searchTest}>{tr("aiM.searchBtn", "Hľadať")}</button>
          </div>
          <div id="mat-search-out">{searchOut}</div>
        </div>
      </div>
    </AppShell>
  );
}
