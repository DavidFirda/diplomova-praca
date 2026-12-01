import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import AppShell from "../../components/AppShell";
import { useI18n } from "../../lib/i18n";
import { useTitle } from "../../lib/hooks";

function autoGrow(ta) {
  if (!ta) return;
  ta.style.height = "auto";
  ta.style.height = Math.min(600, Math.max(70, ta.scrollHeight + 2)) + "px";
}

function cellSourceToText(cell) {
  const s = cell.source;
  return Array.isArray(s) ? s.join("") : (s || "");
}

let nbSeq = 0;

function NbCell({ cell, onChange, onOp, focus }) {
  const { tr } = useI18n();
  const taRef = useRef(null);
  const blockRef = useRef(null);
  const type = cell.type;

  useLayoutEffect(() => {
    requestAnimationFrame(() => autoGrow(taRef.current));
  }, [type]);

  useEffect(() => {
    if (focus) {
      autoGrow(taRef.current);
      taRef.current.focus();
      blockRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, []);

  return (
    <div className="nbedit-cell" data-type={type} ref={blockRef}>
      <div className="nbedit-cell__bar">
        <span className={`nbedit-cell__tag nbedit-cell__tag--${type}`}>{type === "code" ? tr("exadmin.codeCell", "Kód") : tr("exadmin.textCell", "Text")}</span>
        {type === "code" && (
          <label className="nbedit-limit">{tr("exadmin.cellLimit", "limit (s)")}
            {" "}
            <input type="number" className="nbedit-limit__input" min="1" max="60" placeholder="—" value={cell.timeout}
              onChange={(e) => onChange({ timeout: e.target.value })} />
          </label>
        )}
        <div className="nbedit-cell__ops">
          <button className="nbedit-op" data-op="up" title="Hore" onClick={() => onOp("up")}>↑</button>
          <button className="nbedit-op" data-op="down" title="Dole" onClick={() => onOp("down")}>↓</button>
          <button className="nbedit-op" data-op="type" title="Prepnúť typ" onClick={() => onOp("type")}>⇄ {type === "code" ? tr("exadmin.textCell", "Text") : tr("exadmin.codeCell", "Kód")}</button>
          <button className="nbedit-op nbedit-op--del" data-op="del" title="Zmazať" onClick={() => onOp("del")}>✕</button>
        </div>
      </div>
      <textarea className={"nbedit-cell__src" + (type === "code" ? " nbedit-cell__src--code" : "")} spellCheck="false" ref={taRef}
        value={cell.text} onChange={(e) => { onChange({ text: e.target.value }); autoGrow(e.target); }}></textarea>
    </div>
  );
}

function NotebookEditor({ open, item, onClose, onSaved }) {
  const { tr } = useI18n();
  const [state, setState] = useState({ loading: true, error: null });
  const [cells, setCells] = useState([]);
  const [hint, setHint] = useState({ text: "", cls: "nbedit-hint" });
  const [saving, setSaving] = useState(false);
  const [focusId, setFocusId] = useState(null);
  const nbObj = useRef(null);

  useEffect(() => {
    if (!open || !item) return;
    let alive = true;
    nbObj.current = null;
    setState({ loading: true, error: null });
    setCells([]);
    setHint({ text: "", cls: "nbedit-hint" });
    (async () => {
      try {
        const r = await fetch(`/api/admin/exercises/${item.id}/raw`, { credentials: "include" });
        const d = await r.json();
        if (!alive) return;
        if (!r.ok) { setState({ loading: false, error: d.error || tr("exadmin.loadError", "Načítanie zlyhalo.") }); return; }
        const obj = JSON.parse(d.content);
        if (!obj.cells) obj.cells = [];
        nbObj.current = obj;
        setCells(obj.cells.map((c) => {
          const type = c.cell_type === "code" ? "code" : "markdown";
          const to = type === "code" && c.metadata && c.metadata.adaptpy ? c.metadata.adaptpy.timeout : "";
          return { id: ++nbSeq, type, text: cellSourceToText(c), timeout: to ? Number(to) : "" };
        }));
        setState({ loading: false, error: null });
      } catch (e) {
        if (alive) setState({ loading: false, error: tr("exadmin.parseErr", "Notebook sa nepodarilo prečítať (neplatný JSON).") });
      }
    })();
    return () => { alive = false; };
  }, [open, item && item.id]);

  function addCell(type) {
    const id = ++nbSeq;
    setCells((list) => [...list, { id, type, text: "", timeout: "" }]);
    setFocusId(id);
  }

  function op(id, kind) {
    const idx = cells.findIndex((c) => c.id === id);
    if (idx < 0) return;
    if (kind === "del" && !confirm(tr("exadmin.delCell", "Zmazať túto bunku?"))) return;
    const next = cells.slice();
    if (kind === "del") next.splice(idx, 1);
    else if (kind === "up") {
      if (idx === 0) return;
      [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
    } else if (kind === "down") {
      if (idx === cells.length - 1) return;
      [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
    } else if (kind === "type") {
      const type = next[idx].type === "code" ? "markdown" : "code";
      next[idx] = { ...next[idx], type, timeout: type === "code" ? next[idx].timeout : "" };
    }
    setCells(next);
  }

  async function save() {
    if (!nbObj.current || !item) return;
    const obj = nbObj.current;
    obj.cells = cells.map((c) => {
      if (c.type === "code") {
        const lim = parseInt(c.timeout, 10);
        const meta = lim > 0 ? { adaptpy: { timeout: Math.min(lim, 60) } } : {};
        return { cell_type: "code", metadata: meta, execution_count: null, outputs: [], source: c.text };
      }
      return { cell_type: "markdown", metadata: {}, source: c.text };
    });
    if (!obj.nbformat) obj.nbformat = 4;
    if (!obj.nbformat_minor) obj.nbformat_minor = 5;
    if (!obj.metadata) obj.metadata = {};
    setSaving(true);
    setHint({ text: tr("exadmin.saving", "Ukladám…"), cls: "nbedit-hint" });
    try {
      const r = await fetch(`/api/admin/exercises/${item.id}/raw`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ content: JSON.stringify(obj, null, 1) }),
      });
      const d = await r.json();
      if (!r.ok) {
        setHint({ text: d.error || tr("exadmin.saveErr", "Uloženie zlyhalo."), cls: "nbedit-hint nbedit-hint--err" });
        return;
      }
      if (d.exercise) onSaved(d.exercise);
      setHint({ text: tr("exadmin.saved2", "Uložené ✓"), cls: "nbedit-hint nbedit-hint--ok" });
    } catch (e) {
      setHint({ text: tr("exadmin.saveErr", "Uloženie zlyhalo."), cls: "nbedit-hint nbedit-hint--err" });
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div className="nbedit-modal" id="nbedit-modal" style={{ display: open ? "flex" : "none" }}>
      <div className="nbedit-backdrop" onClick={onClose}></div>
      <div className="nbedit-panel">
        <div className="nbedit-header">
          <h2 className="nbedit-title">{tr("exadmin.nbTitle", "Úprava notebooku")}: <span id="nbedit-name">{item ? (item.filename || item.slug) : ""}</span></h2>
          <div className="nbedit-header__actions">
            <button className="btn btn--secondary btn--sm" id="nbedit-add-md" onClick={() => addCell("markdown")}>+ {tr("exadmin.textCell", "Text")}</button>
            <button className="btn btn--secondary btn--sm" id="nbedit-add-code" onClick={() => addCell("code")}>+ {tr("exadmin.codeCell", "Kód")}</button>
            <button className="btn btn--sm" id="nbedit-save" disabled={saving} onClick={save}>{tr("exadmin.save", "Uložiť")}</button>
            <button className="icon-btn" id="nbedit-close" aria-label="Zavrieť" onClick={onClose}>✕</button>
          </div>
        </div>
        <div className={hint.cls} id="nbedit-hint">{hint.text}</div>
        <div className="nbedit-body" id="nbedit-cells">
          {state.loading && <div className="ex-empty">{tr("exadmin.loading", "Načítavam…")}</div>}
          {state.error && <div className="ex-empty">{state.error}</div>}
          {!state.loading && !state.error && cells.map((c) => (
            <NbCell key={c.id} cell={c} focus={focusId === c.id}
              onChange={(patch) => setCells((list) => list.map((x) => (x.id === c.id ? { ...x, ...patch } : x)))}
              onOp={(kind) => op(c.id, kind)} />
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function EditModal({ ex, onClose, onSave }) {
  const { tr } = useI18n();
  const [form, setForm] = useState(null);

  useEffect(() => {
    if (!ex) { setForm(null); return; }
    setForm({
      title_sk: ex.title_sk || "", title_en: ex.title_en || "",
      description_sk: ex.description_sk || "", description_en: ex.description_en || "",
      order_index: ex.order_index != null ? String(ex.order_index) : "",
      run_timeout: ex.run_timeout != null ? String(ex.run_timeout) : "",
      topics: (ex.topics || []).join("\n"),
    });
  }, [ex]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  return createPortal(
    <div className="admin-modal" id="ex-edit-modal" style={{ display: ex ? "flex" : "none" }}>
      <div className="admin-modal__backdrop" onClick={onClose}></div>
      <div className="admin-modal__panel">
        <div className="admin-modal__header">
          <h2>{tr("exadmin.editTitle", "Upraviť cvičenie")}</h2>
          <button className="icon-btn" aria-label="Zavrieť" onClick={onClose}>✕</button>
        </div>
        <div className="admin-modal__body" id="ex-edit-body">
          {form && (
            <>
              <label>{tr("exadmin.titleSk", "Názov (SK)")}</label>
              <input type="text" id="edit-title-sk" value={form.title_sk} onChange={set("title_sk")} />
              <label>{tr("exadmin.titleEn", "Názov (EN)")}</label>
              <input type="text" id="edit-title-en" value={form.title_en} onChange={set("title_en")} />
              <label>{tr("exadmin.descSk", "Popis (SK)")}</label>
              <textarea id="edit-desc-sk" value={form.description_sk} onChange={set("description_sk")}></textarea>
              <label>{tr("exadmin.descEn", "Popis (EN)")}</label>
              <textarea id="edit-desc-en" value={form.description_en} onChange={set("description_en")}></textarea>
              <label>{tr("exadmin.order", "Poradie")}</label>
              <input type="number" id="edit-order" value={form.order_index} onChange={set("order_index")} />
              <label>{tr("exadmin.timeout", "Časový limit na bunku (s) – prázdne = predvolené")}</label>
              <input type="number" id="edit-timeout" min="1" max="60" value={form.run_timeout} onChange={set("run_timeout")} />
              <label>{tr("exadmin.topics", "Témy / časti (každá na nový riadok)")}</label>
              <textarea id="edit-topics" value={form.topics} onChange={set("topics")}></textarea>
              <button className="btn" id="edit-save" onClick={async () => {
                await onSave({
                  title_sk: form.title_sk, title_en: form.title_en,
                  description_sk: form.description_sk, description_en: form.description_en,
                  order_index: form.order_index, run_timeout: form.run_timeout,
                  topics: form.topics.split("\n").map((s) => s.trim()).filter(Boolean),
                });
                onClose();
              }}>{tr("exadmin.save", "Uložiť")}</button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default function AdminExercises() {
  const { t, tr } = useI18n();
  useTitle("AdaptPy – Správa cvičení");
  const [items, setItems] = useState(null);
  const [listError, setListError] = useState(null);
  const [upload, setUpload] = useState({ title_sk: "", title_en: "", order_index: "", description_sk: "", run_timeout: "" });
  const [uploadMsg, setUploadMsg] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [rescanning, setRescanning] = useState(false);
  const [editId, setEditId] = useState(null);
  const [nbId, setNbId] = useState(null);
  const fileRef = useRef(null);

  async function load() {
    try {
      const r = await fetch("/api/admin/exercises", { credentials: "include" });
      if (r.status === 401 || r.status === 403) { setListError(tr("exadmin.noAccess", "Prístup len pre administrátora.")); return; }
      const d = await r.json();
      setListError(null);
      setItems(d.exercises || []);
    } catch (e) {
      setListError(tr("exadmin.loadError", "Načítanie zlyhalo."));
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function patch(id, body) {
    try {
      const r = await fetch(`/api/admin/exercises/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (r.ok && d.exercise) setItems((list) => list.map((x) => (x.id === id ? d.exercise : x)));
    } catch (e) {}
  }

  async function del(id) {
    if (!confirm(tr("exadmin.confirmDel", "Vymazať toto cvičenie? Progres študentov k nemu sa tiež odstráni."))) return;
    const alsoFile = confirm(tr("exadmin.delFile", "Vymazať aj samotný .ipynb súbor z priečinka? (OK = áno)"));
    try {
      const r = await fetch(`/api/admin/exercises/${id}?file=${alsoFile ? "1" : "0"}`, { method: "DELETE", credentials: "include" });
      if (r.ok) setItems((list) => list.filter((x) => x.id !== id));
    } catch (e) {}
  }

  async function doUpload() {
    const input = fileRef.current;
    if (!input.files.length) { setUploadMsg({ text: tr("exadmin.pickFile", "Vyber súbor .ipynb."), err: true }); return; }
    const fd = new FormData();
    fd.append("file", input.files[0]);
    fd.append("title_sk", upload.title_sk);
    fd.append("title_en", upload.title_en);
    fd.append("description_sk", upload.description_sk);
    fd.append("order_index", upload.order_index);
    fd.append("run_timeout", upload.run_timeout);
    setUploading(true);
    try {
      const r = await fetch("/api/admin/exercises", { method: "POST", credentials: "include", body: fd });
      const d = await r.json();
      if (!r.ok) { setUploadMsg({ text: d.error || tr("exadmin.uploadErr", "Nahratie zlyhalo."), err: true }); return; }
      setUploadMsg({ text: tr("exadmin.uploaded", "Cvičenie nahraté. Nezabudni ho publikovať a sprístupniť."), err: false });
      input.value = "";
      setUpload({ title_sk: "", title_en: "", order_index: "", description_sk: "", run_timeout: "" });
      load();
    } catch (e) {
      setUploadMsg({ text: tr("exadmin.uploadErr", "Nahratie zlyhalo."), err: true });
    } finally {
      setUploading(false);
    }
  }

  async function rescan() {
    setRescanning(true);
    try {
      const r = await fetch("/api/admin/exercises/rescan", { method: "POST", credentials: "include" });
      const d = await r.json();
      if (r.ok) setItems(d.exercises || []);
    } catch (e) {} finally {
      setRescanning(false);
    }
  }

  const setU = (key) => (e) => setUpload((u) => ({ ...u, [key]: e.target.value }));

  let list;
  if (listError) list = <div className="ex-empty">{listError}</div>;
  else if (!items) list = <div className="ex-empty">{t("exadmin.loading")}</div>;
  else if (!items.length) list = <div className="ex-empty">{tr("exadmin.empty", "Zatiaľ žiadne cvičenia. Nahraj prvý notebook vyššie.")}</div>;
  else {
    list = items.map((ex) => {
      const stats = ex.stats || { completed: 0, in_progress: 0 };
      const limit = ex.run_timeout ? ` · ${ex.run_timeout}s` : "";
      return (
        <div className="exadmin-item" data-id={ex.id} key={ex.id}>
          <div className="exadmin-item__ord">{ex.order_index}</div>
          <div className="exadmin-item__main">
            <div className="exadmin-item__title">{ex.title_sk || ex.slug}</div>
            <div className="exadmin-item__meta">
              {`${ex.filename} · ${ex.code_cells} ${tr("exadmin.cells", "buniek")}${limit} · ✓ ${stats.completed} ${tr("exadmin.completedBy", "dokončili")}`}
            </div>
            <div className="exadmin-item__controls">
              <label className="ex-toggle">
                <input type="checkbox" className="ex-pub" checked={!!ex.published} onChange={(e) => patch(ex.id, { published: e.target.checked })} />
                <span className="ex-toggle__track"></span>
                <span>{tr("exadmin.published", "Publikované")}</span>
              </label>
              <label className="ex-toggle">
                <input type="checkbox" className="ex-acc" checked={!!ex.accessible} onChange={(e) => patch(ex.id, { accessible: e.target.checked })} />
                <span className="ex-toggle__track"></span>
                <span>{tr("exadmin.accessible", "Sprístupnené")}</span>
              </label>
              <div className="exadmin-item__actions">
                <button className="btn btn--secondary ex-notebook" onClick={() => setNbId(ex.id)}>{tr("exadmin.notebook", "Upraviť notebook")}</button>
                <button className="btn btn--secondary ex-edit" onClick={() => setEditId(ex.id)}>{tr("exadmin.edit", "Metadáta")}</button>
                <button className="btn btn--secondary ex-del" onClick={() => del(ex.id)}>{tr("exadmin.delete", "Vymazať")}</button>
              </div>
            </div>
          </div>
        </div>
      );
    });
  }

  const editEx = items && editId != null ? items.find((x) => x.id === editId) : null;
  const nbEx = items && nbId != null ? items.find((x) => x.id === nbId) : null;

  return (
    <AppShell active="admin-exercises" greeting={<><h1>{t("exadmin.title")}</h1><p>{t("exadmin.subtitle")}</p></>}>
      <div className="card">
        <h3>{t("exadmin.uploadTitle")}</h3>
        <div className="exadmin-upload">
          <div className="full">
            <label>{t("exadmin.file")}</label>
            <input type="file" id="ex-file" accept=".ipynb" ref={fileRef} />
          </div>
          <div>
            <label>{t("exadmin.titleSk")}</label>
            <input type="text" id="ex-title-sk" placeholder="napr. Cvičenie 1: Úvod" value={upload.title_sk} onChange={setU("title_sk")} />
          </div>
          <div>
            <label>{t("exadmin.titleEn")}</label>
            <input type="text" id="ex-title-en" placeholder="e.g. Lab 1: Introduction" value={upload.title_en} onChange={setU("title_en")} />
          </div>
          <div>
            <label>{t("exadmin.order")}</label>
            <input type="number" id="ex-order" placeholder="1" value={upload.order_index} onChange={setU("order_index")} />
          </div>
          <div>
            <label>{t("exadmin.descSk")}</label>
            <input type="text" id="ex-desc-sk" placeholder="Čo sa v cvičení preberá" value={upload.description_sk} onChange={setU("description_sk")} />
          </div>
          <div className="full">
            <div className="form-group ex-upload-timeout">
              <label htmlFor="ex-timeout">{t("exadmin.timeout")}</label>
              <input type="number" id="ex-timeout" min="1" max="60" placeholder="napr. 10" value={upload.run_timeout} onChange={setU("run_timeout")} />
            </div>
            <button className="btn" id="ex-upload-btn" disabled={uploading} onClick={doUpload}>{t("exadmin.upload")}</button>
            <div className={uploadMsg && uploadMsg.err ? "error-message" : "info-message"} id="ex-upload-msg" style={{ display: uploadMsg ? "block" : "none" }}>
              {uploadMsg ? uploadMsg.text : ""}
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
          <h3 style={{ margin: 0 }}>{t("exadmin.listTitle")}</h3>
          <button className="btn btn--secondary" id="ex-rescan" style={{ width: "auto", minHeight: "38px", padding: "8px 16px" }} disabled={rescanning} onClick={rescan}>{t("exadmin.rescan")}</button>
        </div>
        <div id="ex-admin-list" className="exadmin-table">{list}</div>
      </div>

      <EditModal ex={editEx} onClose={() => setEditId(null)} onSave={(body) => patch(editId, body)} />
      <NotebookEditor
        open={nbId != null}
        item={nbEx}
        onClose={() => setNbId(null)}
        onSaved={(exercise) => setItems((list) => list.map((x) => (x.id === exercise.id ? exercise : x)))}
      />
    </AppShell>
  );
}
