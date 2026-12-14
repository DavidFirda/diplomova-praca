import { useEffect, useMemo, useRef, useState } from "react";
import AppShell from "../components/AppShell";
import CodeEditor from "../components/CodeEditor";
import AssistantWindow, { Sprites, useAssistantWindow } from "../components/AssistantWindow";
import { ChatItems, useAiChat } from "../components/AiChat";
import { ask as aiAsk, history as aiHistory } from "../lib/aiChat";
import { getLang, useI18n } from "../lib/i18n";
import { useAccessCheck, useTitle } from "../lib/hooks";
import { attach, submit as originalitySubmit } from "../lib/originality";
import { go } from "../lib/nav";

const DRAFT_KEY = "ulohy_lang_draft";

const EDITOR_OPTIONS = {
  mode: "python", theme: "default", lineNumbers: true, indentUnit: 4, tabSize: 4, lineWrapping: true, viewportMargin: 10,
};

async function api(path, body) {
  const res = await fetch(`/api/ulohy/${path}`, {
    method: body ? "POST" : "GET",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify({ ...body, lang: getLang() }) : undefined,
  });
  if (res.status === 401) { go("/login"); return null; }
  if (res.status === 403 && path !== "agent") { go("/predtest"); return null; }
  let data = {};
  try { data = await res.json(); } catch (e) {}
  return { status: res.status, ok: res.ok, data };
}

function takeDraft(assignmentId) {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    sessionStorage.removeItem(DRAFT_KEY);
    const d = raw ? JSON.parse(raw) : null;
    return d && d.id === assignmentId ? d : null;
  } catch (e) {
    return null;
  }
}

const pct = (x) => (x == null ? "" : `${Math.round(x * 100)} %`);

export default function Tasks() {
  const { t: tk, tr, lang, questionText, category } = useI18n();
  const t = tr;
  useTitle("title.tasks");
  useAccessCheck();
  const editorRef = useRef(null);
  const guardRef = useRef(null);
  const [task, setTaskState] = useState(null);
  const taskRef = useRef(null);
  const [statsText, setStatsText] = useState("");
  const [output, setOutput] = useState("");
  const [feedback, setFeedback] = useState(null);
  const [solution, setSolution] = useState(null);
  const [showSubmit, setShowSubmit] = useState(null);
  // nepovinná istota pred odoslaním (metakognícia v modeli študenta): "sure" | "unsure" | null
  const [confidence, setConfidence] = useState(null);
  const [busy, setBusyState] = useState(false);
  // výber ďalšej úlohy: "select" = vyberá sa, "generate" = trvá dlhšie -> model pripravuje úlohu na mieru
  const [preparing, setPreparing] = useState(null);
  const busyRef = useRef(false);
  const aliveRef = useRef(true);
  const [showNext, setShowNext] = useState(false);
  const [result, setResultState] = useState({ text: "", kind: null });
  const [empty, setEmpty] = useState(null);
  const [agentBusy, setAgentBusyState] = useState(false);
  const agentBusyRef = useRef(false);
  const { items, boxRef, chat } = useAiChat();
  const inputRef = useRef(null);
  const win = useAssistantWindow({
    boxRef,
    inputRef,
    canShowFab: () => !!(taskRef.current && taskRef.current.status === "open"),
  });

  function setTask(next) {
    taskRef.current = next;
    setTaskState(next);
  }

  function setBusy(on) {
    busyRef.current = on;
    setBusyState(on);
  }

  function setResult(text, kind) {
    setResultState({ text: text || "", kind: kind || null });
  }

  function renderStats(stats) {
    if (!stats) return;
    setStatsText(`${t("ul.solved", "Vyriešené")}: ${stats.solved}/${stats.total}`);
  }

  function showFeedback(fb) {
    setFeedback(fb && fb.message ? fb.message : null);
  }

  function setAgentAvailable(on) {
    if (taskRef.current) setTask({ ...taskRef.current, agent_available: on });
    if (!on) win.hide();
  }

  function showEmpty(message) {
    setEmpty(message);
    const cm = editorRef.current;
    if (cm) cm.getWrapperElement().style.display = "none";
    setShowSubmit(false);
    setShowNext(false);
    setAgentAvailable(false);
  }

  async function loadAgentHistory(assignmentId, reopen) {
    chat.clear();
    const messages = await aiHistory({ mode: "task", assignment_id: assignmentId });
    if (!taskRef.current || taskRef.current.id !== assignmentId) return;
    if (messages.length) chat.restore(messages);
    else chat.plain(t("ul.agentGreeting",
      "Ahoj! Som tvoj AI asistent k tejto úlohe. Pýtaj sa ma kedykoľvek – vysvetlím ti pojmy aj chyby, ale riešenie ti neprezradím. Po nesprávnom pokuse si môžeš vypýtať nápovedu."));
    if (taskRef.current.status !== "open") { setAgentAvailable(false); return; }
    if (reopen) win.open(); else win.setFab(true, false);
  }

  function showTask(a) {
    setTask(a);
    const draft = takeDraft(a.id);
    const startCode = draft ? draft.code : (a.last_code != null ? a.last_code : (a.question.starter_code || ""));
    const cm = editorRef.current;
    cm.getWrapperElement().style.display = "";
    cm.setValue(startCode);
    cm.refresh();
    guardRef.current.reset({ clearHistory: true });
    if (draft && draft.originality) guardRef.current.importState(draft.originality);
    setOutput(a.last_output || "");
    setResult("", null);
    if (a.attempts_used > 0 && a.status === "open") {
      setResult(t("ul.wrongRetry", "Nesprávne. Oprav kód a skús to znova."), "wrong");
    }
    setSolution(null);
    showFeedback(a.last_feedback);
    setConfidence(null);
    setShowSubmit(true);
    setBusy(false);
    setShowNext(false);
    loadAgentHistory(a.id, !!(draft && draft.panelOpen));
  }

  // Kým sa pripravuje ďalšia úloha, študent vidí len stav prípravy - predošlá úloha,
  // jeho kód, výsledok, riešenie aj asistent sa skryjú.
  function clearForNext() {
    setTask(null);
    setOutput("");
    setResult("", null);
    setFeedback(null);
    setSolution(null);
    setShowSubmit(false);
    setShowNext(false);
    win.hide();
    const cm = editorRef.current;
    if (cm) cm.getWrapperElement().style.display = "none";
  }

  async function loadTask() {
    if (busyRef.current) return;
    setBusy(true);
    clearForNext();
    setPreparing("select");
    // 202 = model práve generuje úlohu pre študenta (services/task_prefetch.py) -> opýtať sa znova
    let r = await api("next", {});
    const started = Date.now();
    while (r && r.status === 202 && aliveRef.current && Date.now() - started < 10 * 60 * 1000) {
      setPreparing("generate");
      await new Promise((ok) => setTimeout(ok, ((r.data && r.data.retry_after) || 2) * 1000));
      if (!aliveRef.current) return;
      r = await api("next", {});
    }
    setPreparing(null);
    setBusy(false);
    if (!r) return;
    if (r.status === 202) { showEmpty(t("ul.loadError", "Úlohu sa nepodarilo načítať.")); return; }
    if (r.status === 404) { showEmpty(r.data.error || t("ul.noTasks", "Zatiaľ nie sú ďalšie úlohy.")); return; }
    if (!r.ok) { showEmpty(t("ul.loadError", "Úlohu sa nepodarilo načítať.")); return; }
    renderStats(r.data.stats);
    showTask(r.data.assignment);
  }

  useEffect(() => {
    aliveRef.current = true;
    loadTask();
    return () => { aliveRef.current = false; };
  }, []);

  const firstLang = useRef(lang);
  useEffect(() => {
    if (lang === firstLang.current) return;
    try {
      const cur = taskRef.current;
      if (cur && cur.status === "open") {
        sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
          id: cur.id, code: editorRef.current.getValue(),
          panelOpen: win.isOpen(),
          originality: guardRef.current.exportState(),
        }));
      }
    } catch (e) {}
    window.location.reload();
  }, [lang]);

  function applyState(d) {
    const cur = taskRef.current;
    if (!cur || d.attempts_used === undefined) return;
    const next = {
      ...cur,
      status: d.status, attempts_used: d.attempts_used, wrong_attempts: d.wrong_attempts,
      agent_available: d.agent_available, hints_used: d.hints_used,
      hint_available: d.hint_available, hint_reason: d.hint_reason,
      credit_now: d.credit_now, credit_after_hint: d.credit_after_hint, max_hints: d.max_hints,
    };
    if (d.correct && d.attempt_no) next.solved_on_attempt = d.attempt_no;
    setTask(next);
  }

  async function refreshStats() {
    const r = await api("current");
    if (r && r.ok) renderStats(r.data.stats);
  }

  function finishTask() {
    setShowSubmit(false);
    setShowNext(true);
    setAgentAvailable(false);
    refreshStats();
  }

  async function onSubmit() {
    const cur = taskRef.current;
    if (!cur || busyRef.current) return;
    setBusy(true);
    const assignmentId = cur.id;
    const code = editorRef.current.getValue();
    const conf = confidence;
    const r = await originalitySubmit(
      guardRef.current,
      (integrity) => api("submit", { assignment_id: assignmentId, code, integrity, confidence: conf }),
      (res) => res && res.data,
    );
    setBusy(false);
    if (r && !r.cancelled && r.data && r.data.counted !== false) setConfidence(null);
    if (!r || r.cancelled) return;
    const d = r.data;
    if (r.status === 404 || r.status === 400) { setResult(d.error || t("ul.loadError", "Chyba."), "info"); return; }
    if (d.counted === false && !d.final) {
      applyState(d);
      setResult(d.message || "", "info");
      return;
    }
    applyState(d);
    setOutput(d.student_output || "");
    if (d.already_finished) {
      showFeedback(d.feedback);
      setResult(d.correct ? t("ul.correct", "Správne!") : t("ul.failed", "Nesprávne. Využil si všetkých 5 pokusov."),
        d.correct ? "correct" : "wrong");
      if (d.solution_code) setSolution(d.solution_code);
      finishTask();
      return;
    }
    if (d.void) {
      setResult(d.message, "info");
      finishTask();
      return;
    }
    if (d.correct) {
      showFeedback(null);
      const n = d.attempt_no || (taskRef.current && taskRef.current.solved_on_attempt);
      setResult(`${t("ul.correct", "Správne!")} ${t("ul.solvedOn", "Vyriešené na")} ${n}. ${t("ul.attemptWord", "pokus")}.`, "correct");
      finishTask();
      return;
    }
    if (d.final) {
      showFeedback(d.feedback);
      setResult(t("ul.failed", "Nesprávne. Využil si všetkých 5 pokusov."), "wrong");
      if (d.solution_code) setSolution(d.solution_code);
      finishTask();
      return;
    }
    showFeedback(d.feedback);
    setResult(t("ul.wrongRetry", "Nesprávne. Oprav kód a skús to znova."), "wrong");
    if (d.hint_available && !win.isOpen()) win.setFab(true, true);
  }

  // "Neviem": úloha sa vzdá, ukáže sa riešenie (v modeli študenta nevyriešená úloha)
  async function onGiveUp() {
    const cur = taskRef.current;
    if (!cur || busyRef.current) return;
    if (!window.confirm(t("ul.giveUpConfirm", "Naozaj chceš úlohu vzdať? Ukáže sa riešenie a úloha sa započíta ako nevyriešená."))) return;
    setBusy(true);
    const r = await api("give-up", { assignment_id: cur.id });
    setBusy(false);
    if (!r) return;
    const d = r.data;
    if (!r.ok) { setResult(d.error || t("ul.loadError", "Chyba."), "info"); return; }
    applyState(d);
    showFeedback(null);
    setResult(d.message || t("ul.gaveUp", "Úloha je uzavretá. Pozri si riešenie."), "info");
    if (d.solution_code) setSolution(d.solution_code);
    finishTask();
  }

  const insert = useMemo(() => ({
    fixedTarget: "editor",
    apply(code, _target, how) {
      const cur = taskRef.current;
      if (!cur || cur.status !== "open") return false;
      const cm = editorRef.current;
      const last = cm.lastLine();
      if (how === "replace") {
        cm.replaceRange(code, { line: 0, ch: 0 }, { line: last, ch: cm.getLine(last).length }, "assistant");
      } else {
        const end = { line: last, ch: cm.getLine(last).length };
        cm.replaceRange((cm.getValue().trim() ? "\n" : "") + code, end, end, "assistant");
      }
      cm.focus();
      return true;
    },
  }), []);

  function setAgentBusy(on) {
    agentBusyRef.current = on;
    setAgentBusyState(on);
  }

  async function askAgent(message, action = "chat", shownText = null) {
    const cur = taskRef.current;
    if (!cur || cur.status !== "open" || agentBusyRef.current) return;
    setAgentBusy(true);
    await aiAsk(chat, {
      mode: "task", action, assignment_id: cur.id, message: message || "",
      code: editorRef.current.getValue(),
    }, {
      userText: shownText || message,
      onMeta: (d) => { if (d.task_state) applyState(d.task_state); },
      onDone: (d) => { if (d.task_state) applyState(d.task_state); },
      onError: (d) => { if (d.task_state) applyState(d.task_state); },
    });
    setAgentBusy(false);
  }

  let attemptsLabel = "";
  const dots = [];
  if (task) {
    const used = task.attempts_used;
    const max = task.max_attempts;
    attemptsLabel = task.status !== "open"
      ? `${t("ul.attempts", "Pokusov")}: ${used}/${max}`
      : `${t("ul.attempt", "Pokus")} ${Math.min(used + 1, max)}/${max}`;
    for (let i = 1; i <= max; i++) {
      let cls = "ul-dot";
      if (i <= used) {
        const solvedHere = task.status === "solved" && i === task.solved_on_attempt;
        cls += solvedHere ? " ul-dot--ok" : " ul-dot--bad";
      } else if (i === used + 1 && task.status === "open") {
        cls += " ul-dot--now";
      }
      dots.push(<span key={i} className={cls}></span>);
    }
  }

  let hintsText = "";
  if (task) {
    const max = task.max_hints || 3;
    const parts = [`${t("ul.hints", "Nápovedy")}: ${task.hints_used}/${max}`];
    if (task.status === "open") {
      const reason = task.hint_reason;
      if (task.hint_available) parts.push(`${t("ul.hintCost", "ďalšia zníži hodnotenie na")} ${pct(task.credit_after_hint)}`);
      else if (reason === "no_wrong_attempt") parts.push(t("ul.hintAfterWrong", "nápoveda po prvom nesprávnom pokuse"));
      else if (reason === "need_new_wrong") parts.push(t("ul.hintAfterNextWrong", "ďalšia po ďalšom nesprávnom pokuse"));
      if (task.hints_used > 0) parts.push(`${t("ul.taskScore", "hodnotenie úlohy")} ${pct(task.credit_now)}`);
    }
    hintsText = parts.join(" · ");
  }

  const hidden = empty != null || preparing ? { display: "none" } : undefined;

  return (
    <>
      <AppShell
        active="ulohy"
        mainClass="app-main app-main--centered"
        greeting={<><h1>{tk("ul.title")}</h1><p>{tk("ul.subtitle")}</p></>}
      >
        <div className="centered-card" style={{ maxWidth: "720px" }}>
          <div className="test-card" id="task-container">
            <div className="test-header">
              <span className="test-header__label"><span>{tk("ul.task")}</span>:</span>
              {" "}
              <span className="ul-stats" id="task-stats">{statsText}</span>
            </div>
            {preparing && (
              <div className={"ul-preparing" + (preparing === "generate" ? " ul-preparing--generate" : "")} role="status" aria-live="polite">
                <span className="ul-typing" aria-hidden="true"><i></i><i></i><i></i></span>
                {preparing === "generate" ? (
                  <span>
                    <strong>{t("ul.generating", "Generujem ďalšiu úlohu…")}</strong>
                    <span className="ul-preparing__sub">{t("ul.generatingSub", "Model ju pripravuje na mieru podľa toho, v čom robíš chyby. Môže to chvíľu trvať.")}</span>
                  </span>
                ) : <span>{t("ul.preparing", "Vyberám ďalšiu úlohu…")}</span>}
              </div>
            )}
            <p id="instruction" className="test-instruction" style={hidden}>{task ? questionText(task.question) : ""}</p>
            <div className="test-input-row" style={hidden}>
              <strong><span>{tk("test.input")}</span>:</strong>
              {" "}
              <div className="test-tooltip">
                <span className="test-tooltip__icon">i</span>
                {" "}
                <span className="test-tooltip__text">{tk("ul.inputHint")}</span>
              </div>
            </div>
            <pre id="input" className="test-input-plain" style={hidden}>{task ? (task.question.input_data || "") : ""}</pre>
            <p className="test-category" id="category" style={hidden}>
              {task && <><strong>{tk("test.category")}:</strong> {category(task.question.category)}{task.question.subcategory ? ` › ${category(task.question.subcategory)}` : ""}</>}
              {task && task.question.generated && (
                <span className="ul-generated" title={t("ul.generatedHint", "Túto úlohu vytvoril AI model podľa toho, v čom robíš chyby. Ak je v nej niečo zle, napíš nám v Spätnej väzbe.")}>
                  {t("ul.generated", "úloha na mieru")}
                </span>
              )}
            </p>
            <CodeEditor editorRef={editorRef} options={EDITOR_OPTIONS} onReady={(cm) => { guardRef.current = attach(cm); }} />
            <div className="ul-attempts" id="attempts-bar" aria-live="polite" style={hidden}>
              <span className="ul-attempts__label" id="attempts-label">{attemptsLabel}</span>
              {" "}
              <span className="ul-attempts__dots" id="attempts-dots">{dots}</span>
            </div>
            <pre id="output-box" className="test-output" style={hidden}>{output}</pre>
            <div id="feedback-box" className="ul-feedback" style={{ display: feedback ? "block" : "none" }}>{feedback || ""}</div>
            <div id="solution-box" className="test-solution" style={{ display: solution != null ? "block" : "none" }}>
              <h3>{tk("test.solution")}</h3>
              <pre id="solution-code">{solution || ""}</pre>
            </div>
            <div className="ul-confidence" id="confidence-row" style={showSubmit ? undefined : { display: "none" }}>
              <span className="ul-confidence__label">{t("ul.confidenceQ", "Si si istý, že je riešenie správne?")}</span>
              <button type="button" className={"ul-chip" + (confidence === "sure" ? " ul-chip--on" : "")} aria-pressed={confidence === "sure"}
                disabled={busy} onClick={() => setConfidence((c) => (c === "sure" ? null : "sure"))}>{t("ul.confidenceSure", "Áno, som si istý")}</button>
              <button type="button" className={"ul-chip" + (confidence === "unsure" ? " ul-chip--on" : "")} aria-pressed={confidence === "unsure"}
                disabled={busy} onClick={() => setConfidence((c) => (c === "unsure" ? null : "unsure"))}>{t("ul.confidenceUnsure", "Nie som si istý")}</button>
            </div>
            <button id="submit-answer" style={showSubmit == null ? undefined : { display: showSubmit ? "inline-block" : "none" }} disabled={busy} onClick={onSubmit}>{tk("test.submit")}</button>
            <button id="dont-know" type="button" className="btn--secondary ul-dont-know" style={{ display: showSubmit ? "inline-block" : "none" }} disabled={busy} onClick={onGiveUp}>{t("ul.giveUp", "Neviem")}</button>
            <button id="next-task" className="btn--secondary" style={{ marginTop: "10px", display: showNext ? "inline-block" : "none" }} disabled={busy} onClick={loadTask}>{tk("ul.next")}</button>
            <p className={"test-result" + (result.kind ? ` test-result--${result.kind}` : "")} id="result-message">{result.text}</p>
            <p className="ul-empty" id="empty-message" style={{ display: empty != null ? "block" : "none" }}>{empty || ""}</p>
          </div>
        </div>
      </AppShell>
      <Sprites />
      <AssistantWindow
        win={win}
        boxRef={boxRef}
        inputRef={inputRef}
        inputDisabled={agentBusy}
        onSubmit={(text) => askAgent(text)}
        quick={(
          <>
            <span className="ul-agent__hints" id="agent-hints">{hintsText}</span>
            <button type="button" className="ul-chip" id="agent-explain" disabled={agentBusy}
              onClick={() => askAgent(t("ul.agentExplainMsg", "Vysvetli mi, čo mám v kóde zle (bez riešenia)."), "chat")}>{tk("ul.agentExplain")}</button>
            <button type="button" className="ul-chip" id="agent-hint" disabled={task ? (agentBusy || !task.hint_available) : false}
              onClick={() => askAgent("", "hint", t("ul.agentHintMsg", "Daj mi nápovedu."))}>{tk("ul.agentHint")}</button>
          </>
        )}
      >
        <ChatItems items={items} insert={insert} scrollDown={chat.scrollDown} />
      </AssistantWindow>
    </>
  );
}
