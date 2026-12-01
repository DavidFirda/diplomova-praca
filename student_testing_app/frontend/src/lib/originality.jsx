import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { tr } from "./i18n";

const PAUSE_MS = 5000;
const RHYTHM_MAX_GAP = 2000;
const SAME_KEY_MS = 8;
const BULK_INPUT = 30;
const MAX_INTERVALS = 3000;

const REASON_TEXT = {
  no_corrections: ["orig.reason.no_corrections", "kód bol napísaný súvisle, bez jedinej opravy či zmazania"],
  unexplained_insert: ["orig.reason.unexplained_insert", "v kóde je viac textu, než bolo napísané na klávesnici (vloženie cez terminál)"],
  uniform_rhythm: ["orig.reason.uniform_rhythm", "písanie má strojovo pravidelný rytmus"],
  too_fast: ["orig.reason.too_fast", "kód bol napísaný nezvyčajne rýchlo"],
  no_telemetry: ["orig.reason.no_telemetry", "chýbajú údaje o písaní z editora"],
};

export function reasonText(r) {
  const d = REASON_TEXT[r];
  return d ? tr(d[0], d[1]) : r;
}

const norm = (s) => String(s || "").replace(/\r\n?/g, "\n").trim();

let toastApi = null;

function Toast({ register }) {
  const [state, setState] = useState({ text: "", visible: false });
  const timer = useRef(null);
  useEffect(() => {
    register((text) => {
      setState({ text, visible: true });
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setState((s) => ({ ...s, visible: false })), 2600);
    });
  }, [register]);
  return (
    <div className={"orig-toast" + (state.visible ? " is-visible" : "")} role="status" aria-live="polite">{state.text}</div>
  );
}

function toast(text) {
  if (!toastApi) {
    const host = document.createElement("div");
    document.body.appendChild(host);
    let pending = text;
    createRoot(host).render(<Toast register={(fn) => {
      toastApi = fn;
      if (pending != null) { const p = pending; pending = null; setTimeout(() => fn(p), 0); }
    }} />);
    return;
  }
  toastApi(text);
}

let recentCopies = [];

export function attach(cm) {
  let m;
  let intervals = [];
  let lastKeyAt = 0;
  let allowPaste = false;

  function fresh() {
    m = {
      typed_chars: 0, keystrokes: 0, corrections: 0, deleted_chars: 0,
      paste_blocked: 0, internal_chars: 0, active_ms: 0,
      assistant_chars: 0, assistant_inserts: 0,
      baseline_len: cm.getValue().length,
    };
    intervals = [];
    lastKeyAt = 0;
  }

  function blocked() {
    m.paste_blocked += 1;
    toast(tr("orig.pasteBlocked", "Vkladanie textu do odpovede nie je povolené. Napíš kód sám."));
  }

  function rememberCopy() {
    let text = cm.getSelection();
    if (!text) {
      text = cm.listSelections().map((s) => cm.getLine(s.head.line)).join("\n");
    }
    if (!norm(text)) return;
    recentCopies = [norm(text), ...recentCopies.filter((x) => x !== norm(text))].slice(0, 10);
  }
  cm.on("copy", rememberCopy);
  cm.on("cut", rememberCopy);

  cm.on("paste", (_cm, e) => {
    let text = "";
    try { text = (e.clipboardData || window.clipboardData).getData("text"); } catch (err) {}
    if (text && recentCopies.includes(norm(text))) { allowPaste = true; return; }
    e.preventDefault();
    blocked();
  });
  cm.on("drop", (_cm, e) => { e.preventDefault(); blocked(); });

  cm.on("beforeChange", (_cm, change) => {
    const origin = change.origin || "";
    if (origin === "paste" || origin === "drop") {
      if (origin === "paste" && allowPaste) { allowPaste = false; return; }
      change.cancel();
      if (origin === "paste") blocked();
      return;
    }
    if (origin === "+input") {
      const text = (change.text || []).join("\n");
      if (text.replace(/\s/g, "").length > BULK_INPUT) {
        change.cancel();
        blocked();
      }
    }
  });

  cm.on("change", (_cm, change) => {
    const origin = change.origin || "";
    if (origin === "setValue") return;
    if (origin === "assistant") {
      const ins = (change.text || []).join("\n").length;
      m.internal_chars += ins;
      m.assistant_chars += ins;
      m.assistant_inserts += 1;
      return;
    }
    const inserted = (change.text || []).join("\n").length;
    const removed = (change.removed || []).join("\n").length;

    if (origin === "+input" || origin === "*compose") {
      m.typed_chars += inserted;
      if (removed > 0) { m.corrections += 1; m.deleted_chars += removed; }
      const now = performance.now();
      if (lastKeyAt && now - lastKeyAt < SAME_KEY_MS) return;
      m.keystrokes += 1;
      if (lastKeyAt) {
        const gap = now - lastKeyAt;
        m.active_ms += Math.min(gap, PAUSE_MS);
        if (gap <= RHYTHM_MAX_GAP && intervals.length < MAX_INTERVALS) intervals.push(gap);
      }
      lastKeyAt = now;
      return;
    }
    if (origin === "+delete" || origin === "cut") {
      m.corrections += 1;
      m.deleted_chars += removed;
      return;
    }
    if (origin === "undo" || origin === "redo") {
      m.corrections += 1;
      m.internal_chars += inserted;
      m.deleted_chars += removed;
      return;
    }
    m.internal_chars += inserted;
    if (removed > 0) m.deleted_chars += removed;
  });

  function intervalCv() {
    if (intervals.length < 10) return null;
    const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
    if (!mean) return null;
    const variance = intervals.reduce((a, b) => a + (b - mean) * (b - mean), 0) / intervals.length;
    return Math.round((Math.sqrt(variance) / mean) * 1000) / 1000;
  }

  fresh();

  return {
    reset({ clearHistory = false } = {}) {
      if (clearHistory) { cm.clearHistory(); recentCopies = []; }
      fresh();
    },
    payload(confirmation) {
      const out = { ...m, active_ms: Math.round(m.active_ms), interval_cv: intervalCv() };
      if (confirmation) out.confirmation = confirmation;
      return out;
    },
    exportState() {
      return { m: { ...m }, intervals: intervals.slice() };
    },
    importState(s) {
      if (!s || !s.m) return;
      m = { ...m, ...s.m };
      intervals = Array.isArray(s.intervals) ? s.intervals.slice(0, MAX_INTERVALS) : [];
    },
  };
}

function ConfirmDialog({ reasons, onClose }) {
  const [choice, setChoice] = useState(null);
  const boxRef = useRef(null);
  const firstRef = useRef(null);

  useEffect(() => {
    const prevFocus = document.activeElement;
    document.body.classList.add("orig-modal-open");
    if (firstRef.current) firstRef.current.focus();
    function onKey(e) {
      if (e.key === "Escape") e.preventDefault();
      if (e.key === "Tab" && boxRef.current) {
        const f = Array.from(boxRef.current.querySelectorAll("input, button:not([disabled])"));
        const i = f.indexOf(document.activeElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
      }
    }
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.body.classList.remove("orig-modal-open");
      try { if (prevFocus && prevFocus.focus) prevFocus.focus(); } catch (e) {}
    };
  }, []);

  return (
    <div className="orig-modal">
      <div className="orig-modal__box" role="dialog" aria-modal="true" aria-labelledby="orig-title" ref={boxRef}>
        <div className="orig-modal__icon" aria-hidden="true">⚑</div>
        <h2 id="orig-title">{tr("orig.title", "Potvrď, že je to tvoja práca")}</h2>
        <p className="orig-modal__lead">{tr("orig.lead", "Systém si pri tejto odpovedi všimol nezvyčajný spôsob písania:")}</p>
        <ul className="orig-modal__reasons">
          {(reasons || []).map((r, i) => <li key={i}>{reasonText(r)}</li>)}
        </ul>
        <fieldset className="orig-modal__choices">
          <legend>{tr("orig.question", "Ako vznikol tento kód?")}</legend>
          <label className="orig-choice">
            <input type="radio" name="orig-choice" value="own_work" ref={firstRef} onChange={() => setChoice("own_work")} />
            <span>{tr("orig.ownWork", "Napísal/a som ho sám/sama")}</span>
          </label>
          <label className="orig-choice">
            <input type="radio" name="orig-choice" value="outside_source" onChange={() => setChoice("outside_source")} />
            <span>{tr("orig.outsideSource", "Prepisoval/a som ho z iného zdroja (web, AI, spolužiak, poznámky)")}</span>
          </label>
        </fieldset>
        <p className="orig-modal__note">{tr("orig.note", "Tvoju voľbu uvidí vyučujúci pri tejto odpovedi.")}</p>
        <div className="orig-modal__actions">
          <button type="button" data-orig="ok" disabled={!choice} onClick={() => { if (choice) onClose(choice); }}>
            {tr("orig.submit", "Potvrdiť a odoslať")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function confirmDialog(reasons) {
  return new Promise((resolve) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    root.render(<ConfirmDialog reasons={reasons} onClose={(value) => {
      root.unmount();
      host.remove();
      resolve(value);
    }} />);
  });
}

export async function submit(guard, send, bodyOf) {
  let res = await send(guard.payload());
  let body = bodyOf(res);
  if (body && body.needs_confirmation) {
    const choice = await confirmDialog(body.integrity_reasons);
    if (!choice) return { cancelled: true };
    res = await send(guard.payload(choice));
    body = bodyOf(res);
  }
  if (body && body.counted) guard.reset();
  return res;
}
