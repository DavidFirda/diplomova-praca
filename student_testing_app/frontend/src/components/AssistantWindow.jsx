import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../lib/i18n";

export function Sprites({ minimize = true, send = true }) {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" focusable="false">
      <symbol id="ul-robot" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3.2v3" /><circle cx="12" cy="2.9" r="1" fill="currentColor" stroke="none" />
        <rect x="4.5" y="6.5" width="15" height="12.5" rx="4.2" />
        <path d="M2.4 11.6v3.2M21.6 11.6v3.2" />
        <circle cx="9.1" cy="12" r="1.25" fill="currentColor" stroke="none" />
        <circle cx="14.9" cy="12" r="1.25" fill="currentColor" stroke="none" />
        <path d="M9.4 15.6c.75.6 1.6.9 2.6.9s1.85-.3 2.6-.9" />
      </symbol>
      {minimize && (
        <symbol id="ul-minimize" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <path d="M6 12h12" />
        </symbol>
      )}
      {send && (
        <symbol id="ul-send" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 3 10.5 13.5" /><path d="M21 3l-6.5 18-4-7.5L3 9.5 21 3z" />
        </symbol>
      )}
    </svg>
  );
}

export function useAssistantWindow({ canShowFab, boxRef, inputRef }) {
  const [panelOpen, setPanelOpen] = useState(false);
  const [fab, setFabState] = useState({ visible: false, pulsing: false });
  const openRef = useRef(false);
  const canShowRef = useRef(canShowFab);
  canShowRef.current = canShowFab;

  const api = useMemo(() => {
    function setFab(visible, pulsing = false) {
      setFabState({ visible, pulsing: visible && pulsing });
    }
    function open() {
      openRef.current = true;
      setPanelOpen(true);
      setFab(false);
      if (inputRef) setTimeout(() => { if (inputRef.current) inputRef.current.focus({ preventScroll: true }); }, 300);
    }
    function minimize() {
      openRef.current = false;
      setPanelOpen(false);
      setFab(!!(canShowRef.current ? canShowRef.current() : true));
    }
    function hide() {
      openRef.current = false;
      setPanelOpen(false);
      setFab(false);
    }
    return { open, minimize, hide, setFab, isOpen: () => openRef.current };
  }, [inputRef]);

  useEffect(() => {
    if (panelOpen && boxRef && boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [panelOpen, boxRef]);

  useEffect(() => {
    document.body.classList.toggle("has-assistant", fab.visible || panelOpen);
  }, [fab.visible, panelOpen]);

  useEffect(() => () => document.body.classList.remove("has-assistant"), []);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" && openRef.current) api.minimize();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [api]);

  return { ...api, panelOpen, fab };
}

export default function AssistantWindow({ win, boxRef, inputRef, inputDisabled, onSubmit, quick, children }) {
  const { t } = useI18n();

  function submit(e) {
    e.preventDefault();
    const input = inputRef.current;
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    onSubmit(text);
  }

  return (
    <>
      <button
        type="button"
        className={"ul-agent-fab" + (win.fab.visible ? " is-visible" : "") + (win.fab.pulsing ? " is-pulsing" : "")}
        id="agent-fab"
        aria-label={t("ul.agent")}
        aria-expanded={win.panelOpen ? "true" : "false"}
        aria-controls="agent-panel"
        onClick={win.open}
      >
        <svg className="ul-icon" aria-hidden="true"><use href="#ul-robot" /></svg>
        <span className="ul-agent-fab__tip" role="tooltip">{t("ul.agent")}</span>
      </button>
      <section className={"ul-agent" + (win.panelOpen ? " is-open" : "")} id="agent-panel" aria-label={t("ul.agent")} aria-hidden={win.panelOpen ? "false" : "true"}>
        <header className="ul-agent__head">
          <div className="ul-avatar ul-avatar--lg" aria-hidden="true"><svg className="ul-icon"><use href="#ul-robot" /></svg></div>
          <div className="ul-agent__title">
            <strong>{t("ul.agentTitle")}</strong>
            <span className="ul-agent__sub"><i className="ul-online" aria-hidden="true"></i><span>{t("ul.agentSubtitle")}</span></span>
          </div>
          <button type="button" className="ul-agent__min" id="agent-minimize" aria-label={t("ul.agentMinimize")} title={t("ul.agentMinimize")} onClick={win.minimize}>
            <svg className="ul-icon" aria-hidden="true"><use href="#ul-minimize" /></svg>
          </button>
        </header>
        <div className="ul-agent__messages" id="agent-messages" aria-live="polite" ref={boxRef}>{children}</div>
        <div className="ul-agent__quick">{quick}</div>
        <form className="ul-agent__form" id="agent-form" autoComplete="off" onSubmit={submit}>
          <input type="text" id="agent-input" maxLength={500} placeholder={t("ul.agentPlaceholder")} ref={inputRef} disabled={inputDisabled} />
          <button type="submit" className="ul-send" id="agent-send" aria-label={t("ul.agentSend")}>
            <svg className="ul-icon" aria-hidden="true"><use href="#ul-send" /></svg>
          </button>
        </form>
      </section>
    </>
  );
}
