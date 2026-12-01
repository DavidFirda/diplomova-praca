import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { marked } from "marked";
import AppShell from "../components/AppShell";
import Link from "../components/Link";
import { Sprites } from "../components/AssistantWindow";
import { ChatItems, useAiChat } from "../components/AiChat";
import CodeMirror from "../lib/codemirror";
import { keepMeasured } from "../components/CodeEditor";
import { ask as aiAsk, history as aiHistory } from "../lib/aiChat";
import { tr, useI18n } from "../lib/i18n";
import { useTitle } from "../lib/hooks";
import { attach, submit as originalitySubmit } from "../lib/originality";
import { go } from "../lib/nav";

const RUN_ICON = <svg viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none"><polygon points="6 4 20 12 6 20 6 4" /></svg>;
const LOCK_ICON = <svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>;

function LockedCard({ message }) {
  const { tr: trl } = useI18n();
  return (
    <div className="card ex-locked-card">
      <div className="ex-locked-ic">{LOCK_ICON}</div>
      <h2>{message}</h2>
      <p><Link href="/cvicenia">{trl("ex.backToList", "← Späť na zoznam cvičení")}</Link></p>
    </div>
  );
}

function markdownHtml(source, exId) {
  const box = document.createElement("div");
  try { box.innerHTML = marked.parse(source || ""); } catch (e) { box.textContent = source || ""; }
  const isAbs = (s) => /^(https?:|data:|mailto:|#|\/)/i.test(s || "");
  box.querySelectorAll("img[src]").forEach((img) => {
    const s = img.getAttribute("src");
    if (s && !isAbs(s)) img.setAttribute("src", `/api/exercises/${exId}/asset/${s}`);
  });
  box.querySelectorAll("a[href]").forEach((a) => {
    const h = a.getAttribute("href");
    if (h && !isAbs(h)) {
      a.setAttribute("href", `/api/exercises/${exId}/asset/${h}`);
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener");
    }
  });
  return box.innerHTML;
}

function MarkdownCell({ source, exId }) {
  const html = useMemo(() => markdownHtml(source, exId), [source, exId]);
  return <div className="nb-md" dangerouslySetInnerHTML={{ __html: html }} />;
}

function InsertBar({ onAdd }) {
  const { tr: trl } = useI18n();
  return (
    <div className="ex-insert">
      <button className="ex-insert__btn" title={trl("ex.insertHere", "Pridať bunku sem")} onClick={onAdd}>
        <span className="ex-insert__plus">＋</span>
        {" "}
        <span className="ex-insert__label">{trl("ex.insertHere", "Pridať bunku sem")}</span>
      </button>
    </div>
  );
}

function statusView(status) {
  switch (status.kind) {
    case "custom": return ["nb-code__status--custom", tr("ex.scratchCell", "vlastná bunka")];
    case "ok": return ["nb-code__status--ok", "✓ " + tr("ex.cellDone", "hotová")];
    case "err": return ["nb-code__status--err", tr("ex.cellErr", "chyba")];
    case "timedout": return ["nb-code__status--err", tr("ex.timedOut", "zastavené (limit)")];
    case "running": return ["nb-code__status--idle", status.left > 0 ? `${tr("ex.running", "spúšťam…")} (${status.left}s)` : tr("ex.running", "spúšťam…")];
    default: return ["nb-code__status--idle", tr("ex.cellIdle", "nespustená")];
  }
}

function CodeCell({ item, exId, runTimeout, registry, getPrelude, active, onActive, onRemove, onPercent, autoFocus }) {
  useI18n();
  const cell = item.cell;
  const custom = !!cell.custom;
  const wrapRef = useRef(null);
  const hostRef = useRef(null);
  const recRef = useRef(null);
  const onActiveRef = useRef(onActive);
  onActiveRef.current = onActive;
  const [status, setStatus] = useState(custom ? { kind: "custom" } : (cell.done ? { kind: "ok" } : { kind: "idle" }));
  const [done, setDone] = useState(!!cell.done);
  const [output, setOutput] = useState({ mod: "", text: "" });
  const [images, setImages] = useState([]);
  const [running, setRunning] = useState(false);
  const [inserted, setInserted] = useState(false);

  useEffect(() => {
    const initialCode = cell.saved != null ? cell.saved : (cell.source || "");
    const cm = CodeMirror(hostRef.current, {
      value: initialCode, mode: "python", lineNumbers: true, indentUnit: 4, viewportMargin: Infinity,
    });
    keepMeasured(cm);
    const rec = {
      key: item.key,
      code_index: cell.code_index,
      cm,
      guard: attach(cm),
      custom,
      timeout: (!custom && cell.timeout) ? cell.timeout : 0,
      lastOutput: "",
      wrap: wrapRef.current,
      flashInserted() {
        setInserted(true);
        setTimeout(() => setInserted(false), 1600);
      },
    };
    recRef.current = rec;
    registry.current.set(item.key, rec);
    cm.on("focus", () => onActiveRef.current(item.key));
    const doRefresh = () => { try { cm.refresh(); } catch (err) {} };
    requestAnimationFrame(doRefresh);
    const refreshTimer = setTimeout(doRefresh, 120);
    if (autoFocus) {
      requestAnimationFrame(() => { try { cm.refresh(); cm.focus(); } catch (e) {} });
      wrapRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    return () => {
      clearTimeout(refreshTimer);
      registry.current.delete(item.key);
      cm.getWrapperElement().remove();
    };
  }, []);

  async function run() {
    const rec = recRef.current;
    setRunning(true);
    const prevStatus = status;
    const cellLimit = rec.timeout || runTimeout;
    let left = cellLimit;
    const tick = () => {
      setStatus({ kind: "running", left });
      left -= 1;
    };
    tick();
    const timer = cellLimit > 0 ? setInterval(tick, 1000) : null;
    const stopTimer = () => { if (timer) clearInterval(timer); };

    try {
      const code = rec.cm.getValue();
      const prelude = getPrelude(item.key);
      const send = async (integrity) => {
        const r = await fetch(`/api/exercises/${exId}/run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ code_index: rec.code_index, code, prelude, integrity }),
        });
        let data = {};
        try { data = await r.json(); } catch (e) {}
        return { r, data };
      };
      const sent = await originalitySubmit(rec.guard, send, (x) => x.data);
      stopTimer();
      if (sent.cancelled) {
        setStatus(prevStatus);
        return;
      }
      const { r, data } = sent;
      if (!r.ok) {
        setOutput({ mod: "nb-code__output--err", text: data.error || tr("ex.runError", "Bunku sa nepodarilo spustiť.") });
        setStatus({ kind: "err" });
        setImages([]);
        return;
      }
      if (data.timed_out) {
        setOutput({ mod: "nb-code__output--timeout", text: data.error || tr("ex.timeout", "Kód bol zastavený, lebo prekročil časový limit.") });
        setStatus({ kind: "timedout" });
        setImages([]);
        return;
      }
      const text = (data.output || "") + (data.error || "");
      setOutput({ mod: data.ok ? "" : "nb-code__output--err", text });
      rec.lastOutput = text;
      onActiveRef.current(item.key);
      setImages(data.images || []);
      if (rec.custom) {
        setStatus({ kind: data.ok ? "custom" : "err" });
        return;
      }
      if (data.ok) {
        setDone(true);
        setStatus({ kind: "ok" });
      } else {
        setStatus({ kind: "err" });
      }
      onPercent(data.percent);
    } catch (e) {
      stopTimer();
      setOutput({ mod: "nb-code__output--err", text: tr("ex.runError", "Bunku sa nepodarilo spustiť.") });
    } finally {
      stopTimer();
      setRunning(false);
    }
  }

  const [statusCls, statusText] = statusView(status);
  const cls = "nb-code" + (done ? " nb-code--done" : "") + (custom ? " nb-code--custom" : "")
    + (active ? " nb-code--active" : "") + (inserted ? " nb-code--inserted" : "");

  return (
    <div className={cls} ref={wrapRef}>
      <div className="nb-code__toolbar">
        <span className="nb-code__num">{custom ? "✎" : (cell.code_index + 1)}</span>
        <button className="btn nb-code__run" disabled={running} onClick={run}>{RUN_ICON}<span>{tr("ex.run", "Spustiť")}</span></button>
        {!custom && cell.timeout ? <span className="nb-code__limit" title={tr("ex.limit", "Limit na bunku")}>{`⏱ ${cell.timeout}s`}</span> : null}
        {custom && <button className="nb-code__remove" title={tr("ex.removeCell", "Odstrániť bunku")} onClick={onRemove}>✕</button>}
        <span className={`nb-code__status ${statusCls}`}>{statusText}</span>
      </div>
      <div className="nb-code__editor" ref={hostRef}></div>
      <div className={"nb-code__output" + (output.mod ? " " + output.mod : "")}>{output.text}</div>
      <div className="nb-code__images">
        {images.map((src, i) => <img key={i} className="nb-img" src={src} alt="graf" />)}
      </div>
    </div>
  );
}

function ChatPanel({ apiRef, boxRef, items, chat, insert, activeLabel, busy, onAsk }) {
  const { t, tr: trl, lang } = useI18n();
  const panelRef = useRef(null);
  const toggleRef = useRef(null);
  const inputRef = useRef(null);
  const [expanded, setExpandedState] = useState(false);
  const expandedRef = useRef(false);
  const [preview, setPreview] = useState("");

  const isDock = useCallback(() => !!toggleRef.current && getComputedStyle(toggleRef.current).display !== "none", []);

  const setExpanded = useCallback((open) => {
    expandedRef.current = open;
    setExpandedState(open);
    if (open) {
      if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
      if (isDock() && window.matchMedia("(pointer: fine)").matches) {
        setTimeout(() => { try { inputRef.current.focus({ preventScroll: true }); } catch (e) {} }, 60);
      }
    }
  }, [boxRef, isDock]);

  apiRef.current = { setExpanded, isDock };

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    const update = () => {
      const bots = box.querySelectorAll(".ul-row--agent .ai-body");
      const last = bots[bots.length - 1];
      setPreview(last ? last.textContent.replace(/\s+/g, " ").trim().slice(0, 160) : "");
    };
    let raf = 0;
    const mo = new MutationObserver(() => {
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; update(); });
    });
    mo.observe(box, { childList: true, subtree: true, characterData: true });
    update();
    return () => {
      mo.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [boxRef, lang]);

  useEffect(() => {
    const onPointerDown = (e) => {
      if (isDock() && expandedRef.current && panelRef.current && !panelRef.current.contains(e.target)) setExpanded(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    const dockMq = window.matchMedia("(max-width: 1180px), (max-height: 620px)");
    const onDockChange = () => { if (dockMq.matches) setExpanded(false); };
    if (dockMq.addEventListener) dockMq.addEventListener("change", onDockChange); else if (dockMq.addListener) dockMq.addListener(onDockChange);

    const sidePanel = panelRef.current && panelRef.current.closest(".side-panel");
    const workspace = panelRef.current && panelRef.current.closest(".ex-workspace");
    let raf = 0;
    const fit = () => {
      raf = 0;
      if (!sidePanel || !workspace) return;
      if (isDock()) { sidePanel.style.height = ""; return; }
      const toolbar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--toolbar-h")) || 56;
      const ws = workspace.getBoundingClientRect();
      const top = Math.max(ws.top, toolbar + 16);
      const h = Math.min(window.innerHeight - top - 24, ws.bottom - top);
      sidePanel.style.height = Math.max(320, h) + "px";
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(fit); };
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    fit();
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      if (dockMq.removeEventListener) dockMq.removeEventListener("change", onDockChange); else if (dockMq.removeListener) dockMq.removeListener(onDockChange);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [isDock, setExpanded]);

  function submit(e) {
    e.preventDefault();
    const text = inputRef.current.value.trim();
    if (!text) return;
    inputRef.current.value = "";
    onAsk(text);
  }

  const prevBusy = useRef(busy);
  useEffect(() => {
    if (prevBusy.current && !busy && inputRef.current) inputRef.current.focus({ preventScroll: true });
    prevBusy.current = busy;
  }, [busy]);

  const chips = [
    ["ex.aiExplainTaskMsg", "chat.chipExplain"],
    ["ex.aiHintMsg", "chat.chipHint"],
    ["ex.aiSkeletonMsg", "ex.aiSkeleton"],
  ];

  return (
    <section
      className={"chat-panel ai-panel" + (expanded ? " is-expanded" : "")}
      id="chat-panel"
      aria-labelledby="chat-title"
      ref={panelRef}
      onKeyDown={(e) => {
        if (e.key === "Escape" && isDock() && expandedRef.current) { setExpanded(false); if (toggleRef.current) toggleRef.current.focus(); }
      }}
    >
      <header className="chat-panel__header" onClick={() => { if (isDock()) setExpanded(!expandedRef.current); }}>
        <div className="ul-avatar ul-avatar--lg" aria-hidden="true">
          <svg className="ul-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3.2v3" /><circle cx="12" cy="2.9" r="1" fill="currentColor" stroke="none" /><rect x="4.5" y="6.5" width="15" height="12.5" rx="4.2" /><path d="M2.4 11.6v3.2M21.6 11.6v3.2" /><circle cx="9.1" cy="12" r="1.25" fill="currentColor" stroke="none" /><circle cx="14.9" cy="12" r="1.25" fill="currentColor" stroke="none" /><path d="M9.4 15.6c.75.6 1.6.9 2.6.9s1.85-.3 2.6-.9" /></svg>
        </div>
        <div className="chat-panel__title">
          <strong id="chat-title">{t("ex.aiTitle")}</strong>
          <span className="chat-panel__status"><i className="ul-online" aria-hidden="true"></i><span>{t("chat.online")}</span></span>
          <span className="chat-panel__preview" id="chat-preview" aria-hidden="true">{preview}</span>
        </div>
        <span className="ai-panel__cell" id="ai-active-cell" title={t("ex.aiActiveCell")}>{activeLabel}</span>
        <button
          type="button"
          className="chat-panel__toggle"
          id="chat-toggle"
          ref={toggleRef}
          aria-expanded={expanded ? "true" : "false"}
          aria-controls="chat-messages"
          aria-label={expanded ? trl("chat.collapse", "Zbaliť chat") : t("chat.expand")}
          onClick={(e) => { e.stopPropagation(); setExpanded(!expandedRef.current); }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
        </button>
      </header>
      <div className="chat-panel__messages" id="chat-messages" aria-live="polite" ref={boxRef}>
        <ChatItems items={items} insert={insert} scrollDown={chat.scrollDown} />
      </div>
      <div className="chat-panel__quick">
        {chips.map(([prompt, label]) => (
          <button key={prompt} type="button" className="ul-chip" data-ai-prompt={prompt} disabled={busy}
            onClick={() => onAsk(trl(prompt, t(label)))}>{t(label)}</button>
        ))}
      </div>
      <form className="chat-panel__input" id="chat-form" autoComplete="off" onSubmit={submit}>
        <input type="text" id="chat-input" maxLength={1500} autoComplete="off" placeholder={t("ex.aiPlaceholder")} ref={inputRef} disabled={busy}
          onFocus={() => { if (isDock()) setExpanded(true); }} />
        <button type="submit" className="ul-send chat-panel__send" aria-label={t("chat.send")}>
          <svg className="ul-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 3 10.5 13.5" /><path d="M21 3l-6.5 18-4-7.5L3 9.5 21 3z" /></svg>
        </button>
      </form>
    </section>
  );
}

function cellLabel(rec) {
  if (!rec) return "";
  if (rec.custom) return tr("ex.aiScratch", "vlastná bunka");
  return `${tr("ex.aiCell", "Bunka")} ${rec.code_index + 1}`;
}

function firstLine(code) {
  const line = (code || "").split("\n").find((l) => l.trim() && !l.trim().startsWith("#")) || "";
  return line.trim().slice(0, 40);
}

export default function Exercise() {
  const { t, tr: trl, pick } = useI18n();
  useTitle("AdaptPy – Cvičenie");
  const [params] = useSearchParams();
  const exId = params.get("id");
  const [lockedMsg, setLockedMsg] = useState(() => (exId ? null : tr("ex.badId", "Chýba identifikátor cvičenia.")));
  const [ex, setEx] = useState(null);
  const [cells, setCells] = useState([]);
  const [percent, setPercent] = useState(0);
  const [totalCode, setTotalCode] = useState(0);
  const [runTimeout, setRunTimeout] = useState(0);
  const [doneState, setDoneState] = useState({ busy: false, label: null });
  const [activeKey, setActiveKey] = useState(null);
  const [focusKey, setFocusKey] = useState(null);
  const registry = useRef(new Map());
  const cellsRef = useRef(cells);
  cellsRef.current = cells;
  const activeRef = useRef(null);
  const scratchCounter = useRef(1000);
  const chatPanelApi = useRef({ setExpanded() {}, isDock: () => false });
  const { items, boxRef, chat } = useAiChat();
  const [chatReady, setChatReady] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  const chatBusyRef = useRef(false);

  const setActive = useCallback((key) => {
    activeRef.current = key;
    setActiveKey(key);
  }, []);

  const getPrelude = useCallback((key) => {
    const codes = [];
    for (const item of cellsRef.current) {
      if (item.type !== "code") continue;
      if (item.key === key) break;
      const rec = registry.current.get(item.key);
      if (rec) codes.push(rec.cm.getValue());
    }
    return codes.join("\n\n");
  }, []);

  const codeRecs = () => cellsRef.current.filter((i) => i.type === "code").map((i) => registry.current.get(i.key)).filter(Boolean);

  const insert = useMemo(() => ({
    targets() {
      return codeRecs().map((rec) => ({
        value: (rec.custom ? "cx:" : "nb:") + rec.code_index,
        short: cellLabel(rec),
        label: `${cellLabel(rec)}${firstLine(rec.cm.getValue()) ? " – " + firstLine(rec.cm.getValue()) : ""}`,
        selected: rec.key === activeRef.current,
      }));
    },
    apply(code, target, how) {
      const rec = codeRecs().find((e) => (e.custom ? "cx:" : "nb:") + e.code_index === target);
      if (!rec) return false;
      const cm = rec.cm;
      const last = cm.lastLine();
      const end = { line: last, ch: cm.getLine(last).length };
      if (how === "replace") cm.replaceRange(code, { line: 0, ch: 0 }, end, "assistant");
      else cm.replaceRange((cm.getValue().trim() ? "\n\n" : "") + code, end, end, "assistant");
      setActive(rec.key);
      if (chatPanelApi.current.isDock()) chatPanelApi.current.setExpanded(false);
      rec.wrap.scrollIntoView({ behavior: "smooth", block: "center" });
      rec.flashInserted();
      try { cm.focus(); } catch (e) {}
      return true;
    },
  }), []);

  useEffect(() => {
    if (!exId) return;
    (async () => {
      try {
        const r = await fetch(`/api/exercises/${exId}`, { credentials: "include" });
        if (r.status === 401) { go("/login"); return; }
        if (r.status === 403) {
          const d = await r.json();
          setLockedMsg(d.error || tr("ex.locked", "Cvičenie je zamknuté."));
          return;
        }
        if (!r.ok) { setLockedMsg(tr("ex.loadError", "Cvičenie sa nepodarilo načítať.")); return; }
        const data = await r.json();
        setTotalCode(data.code_cells || 0);
        setPercent((data.progress && data.progress.percent) || 0);
        setRunTimeout(data.run_timeout || 0);
        setCells((data.cells || []).map((cell, i) => {
          if (cell.type === "markdown") return { key: `md-${i}`, type: "md", cell };
          if (cell.type === "code") return { key: `nb-${cell.code_index}`, type: "code", cell };
          return null;
        }).filter(Boolean));
        setEx(data);
        const messages = await aiHistory({ mode: "exercise", exercise_id: exId });
        if (messages.length) chat.restore(messages);
        else chat.plain(tr("ex.aiGreeting", "Ahoj! Som AI asistent tohto cvičenia. Klikni do bunky, s ktorou potrebuješ pomôcť, a opýtaj sa. Vysvetlím ti látku z prednášok a navediem ťa – celé riešenie ti nenapíšem, ale dám ti kostru. Kód do bunky vložím len keď to potvrdíš."), false);
        setChatReady(true);
      } catch (e) {
        setLockedMsg(tr("ex.loadError", "Cvičenie sa nepodarilo načítať."));
      }
    })();
  }, []);

  function addScratchAt(position) {
    const index = scratchCounter.current++;
    const key = `cx-${index}`;
    setCells((prev) => {
      const next = prev.slice();
      next.splice(position, 0, { key, type: "code", cell: { type: "code", code_index: index, source: "", done: false, custom: true } });
      return next;
    });
    setFocusKey(key);
  }

  function removeCell(key) {
    if (activeRef.current === key) setActive(null);
    setCells((prev) => prev.filter((c) => c.key !== key));
  }

  async function onComplete() {
    setDoneState({ busy: true, label: doneState.label });
    try {
      const r = await fetch(`/api/exercises/${exId}/complete`, { method: "POST", credentials: "include" });
      await r.json();
      if (!r.ok) {
        setDoneState({ busy: false, label: "notYet" });
        return;
      }
      setPercent(100);
      setDoneState({ busy: true, label: "done" });
      setTimeout(() => go("/cvicenia"), 900);
    } catch (e) {
      setDoneState({ busy: false, label: doneState.label });
    }
  }

  async function askAssistant(text) {
    if (!chatReady || chatBusyRef.current || !text) return;
    chatBusyRef.current = true;
    setChatBusy(true);
    const rec = activeRef.current ? registry.current.get(activeRef.current) : null;
    const body = {
      mode: "exercise", exercise_id: Number(exId), message: text,
      cell_index: rec && !rec.custom ? rec.code_index : null,
      cell_code: rec ? rec.cm.getValue() : null,
      cell_output: rec ? (rec.lastOutput || "") : "",
    };
    const shown = rec ? `${text}\n(${cellLabel(rec)})` : text;
    await aiAsk(chat, body, { userText: shown });
    chatBusyRef.current = false;
    setChatBusy(false);
  }

  let head;
  if (ex) {
    const title = pick(ex, "title") || ex.slug;
    const desc = pick(ex, "description") || "";
    const completed = ex.progress && ex.progress.status === "completed";
    const canFinish = totalCode === 0 || percent >= 100;
    let btnText = completed ? "✓ " + trl("ex.done", "Dokončené") : trl("ex.markDone", "Dokončil som");
    if (doneState.label === "done") btnText = "✓ " + trl("ex.done", "Dokončené");
    else if (doneState.label === "notYet") btnText = trl("ex.notYet", "Ešte nie — spusti všetky bunky");
    head = (
      <div className="ex-head">
        <h2 className="ex-head__title">{title}</h2>
        {desc && <p className="ex-head__desc">{desc}</p>}
        <div className="ex-head__bar-row">
          <div className="ex-progress">
            <div className="ex-progress__top">
              <span className="ex-progress__pct">{`${percent}%`}</span>
              {" "}
              <span className="ex-progress__label">{trl("ex.progressLabel", "vypracované")}</span>
            </div>
            <div className="ex-progress__track">
              <div className="ex-progress__fill" style={{ width: `${percent}%` }}></div>
            </div>
          </div>
          <button className="btn ex-head__done-btn" id="ex-done-btn" disabled={doneState.busy || !canFinish} onClick={onComplete}>
            {btnText}
          </button>
        </div>
        {runTimeout > 0 && <span className="ex-head__limit">{`${trl("ex.limit", "Limit na bunku")}: ${runTimeout}s`}</span>}
      </div>
    );
  } else {
    head = <div className="ex-empty">{t("ex.loading")}</div>;
  }

  const activeRec = activeKey ? registry.current.get(activeKey) : null;
  const body = [<InsertBar key="bar-start" onAdd={() => addScratchAt(0)} />];
  cells.forEach((item, i) => {
    if (item.type === "md") body.push(<MarkdownCell key={item.key} source={item.cell.source} exId={exId} />);
    else {
      body.push(
        <CodeCell
          key={item.key}
          item={item}
          exId={exId}
          runTimeout={runTimeout}
          registry={registry}
          getPrelude={getPrelude}
          active={activeKey === item.key}
          onActive={setActive}
          onRemove={() => removeCell(item.key)}
          onPercent={setPercent}
          autoFocus={focusKey === item.key}
        />,
      );
    }
    body.push(<InsertBar key={`bar-${item.key}`} onAdd={() => addScratchAt(i + 1)} />);
  });

  return (
    <>
      <Sprites minimize={false} send={false} />
      <AppShell
        active="exercises"
        greeting={<><h1>{t("ex.workTitle")}</h1><p><Link href="/cvicenia">{t("ex.backToList")}</Link></p></>}
      >
        <div id="ex-content">
          {lockedMsg ? <LockedCard message={lockedMsg} /> : (
            <div className="ex-workspace">
              <div className="ex-nb-col">
                <div id="ex-head">{head}</div>
                <div id="ex-cells">{ex ? body : null}</div>
                <div className="ex-addcell-note-bar" id="ex-addcell-bar" style={{ display: ex ? "flex" : "none" }}>
                  <span className="ex-addcell-note">{t("ex.scratchHint")}</span>
                </div>
              </div>
              <aside className="side-panel">
                <ChatPanel
                  apiRef={chatPanelApi}
                  boxRef={boxRef}
                  items={items}
                  chat={chat}
                  insert={insert}
                  activeLabel={cellLabel(activeRec)}
                  busy={chatBusy}
                  onAsk={askAssistant}
                />
              </aside>
            </div>
          )}
        </div>
      </AppShell>
    </>
  );
}
