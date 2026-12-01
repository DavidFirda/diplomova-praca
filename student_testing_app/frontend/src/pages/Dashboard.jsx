import { useEffect, useRef, useState } from "react";
import AppShell from "../components/AppShell";
import Link from "../components/Link";
import AssistantWindow, { Sprites, useAssistantWindow } from "../components/AssistantWindow";
import { ChatItems, useAiChat } from "../components/AiChat";
import { ask as aiAsk, history as aiHistory } from "../lib/aiChat";
import { useI18n } from "../lib/i18n";
import { useTitle } from "../lib/hooks";
import { getDashboard } from "../lib/session";
import { go } from "../lib/nav";

async function getJson(url) {
  const r = await fetch(url, { credentials: "include" });
  if (!r.ok) throw new Error(url + " " + r.status);
  return r.json();
}

function MasteryRows({ mastery }) {
  const { tr, category } = useI18n();
  const known = mastery.filter((m) => m.percent != null);
  const lowest = known.length ? Math.min(...known.map((m) => m.percent)) : null;
  const focusCat = lowest != null && lowest < 80 ? known.find((m) => m.percent === lowest).category : null;
  return mastery.map((m, i) => {
    const pct = m.percent;
    const level = pct == null ? "" : pct < 50 ? "dash-bar--low" : pct < 75 ? "dash-bar--mid" : "dash-bar--high";
    return (
      <div className="dash-mastery__row" key={i}>
        <div className="dash-mastery__top">
          <span className="dash-mastery__name">
            {category(m.category)}
            {m.category === focusCat && <span className="dash-pill dash-pill--warn">{tr("dash.ulohy.focus", "hlavný cieľ")}</span>}
          </span>
          <span className="dash-mastery__pct">{pct == null ? "–" : pct + " %"}</span>
        </div>
        <div className={`dash-bar ${level}`}><div className="dash-bar__fill" style={{ width: `${pct == null ? 0 : pct}%` }}></div></div>
      </div>
    );
  });
}

function NextPanel({ summary }) {
  const { tr, category, questionText } = useI18n();
  const c = summary.current;
  if (!c) {
    return (
      <>
        <div className="dash-label">{tr("dash.ulohy.how", "Ako to funguje")}</div>
        <ul className="dash-how">
          <li>{tr("dash.ulohy.how1", "Máš 5 pokusov, prvý robíš bez pomoci.")}</li>
          <li>{tr("dash.ulohy.how2", "Po nesprávnej odpovedi uvidíš, čo je zle, a kód opravíš sám.")}</li>
          <li>{tr("dash.ulohy.how3", "Po 2. chybe ti pomôže asistent, po 5. sa ukáže riešenie.")}</li>
        </ul>
      </>
    );
  }
  const dots = [];
  for (let i = 1; i <= c.max_attempts; i++) {
    const cls = i <= c.attempts_used ? "dash-dot--bad" : (i === c.attempts_used + 1 ? "dash-dot--now" : "");
    dots.push(<i key={i} className={`dash-dot ${cls}`}></i>);
  }
  return (
    <>
      <div className="dash-next__head">
        <span className="dash-label">{tr("dash.ulohy.current", "Rozpracovaná úloha")}</span>
        {" "}
        <span className="dash-pill dash-pill--warn">{category(c.category)}{c.subcategory ? ` › ${category(c.subcategory)}` : ""}</span>
      </div>
      <div className="dash-next__text">{questionText(c.question)}</div>
      <div className="dash-next__input"><b>{`${tr("dash.ulohy.input", "Vstup")}:`}</b> <code>{c.question.input_data}</code></div>
      <div className="dash-next__foot">
        <span>{`${tr("dash.ulohy.attempt", "Pokus")} ${Math.min(c.attempts_used + 1, c.max_attempts)}/${c.max_attempts}`}</span>
        {" "}
        <span className="dash-dots" aria-hidden="true">{dots}</span>
      </div>
    </>
  );
}

function ExItem({ ex }) {
  const { tr, lang } = useI18n();
  let badge;
  let cls = "";
  if (ex.locked) { badge = tr("ex.locked", "Zamknuté"); cls = "dash-ex--locked"; }
  else if (ex.status === "completed") { badge = tr("ex.done", "Dokončené"); cls = "dash-ex--done"; }
  else if (ex.status === "in_progress") { badge = tr("ex.inProgress", "Rozpracované"); cls = "dash-ex--progress"; }
  else { badge = tr("dash.cv.notStarted", "Nezačaté"); }
  const pct = Math.max(0, Math.min(100, ex.percent || 0));
  const title = lang === "en" ? (ex.title_en || ex.title_sk) : (ex.title_sk || ex.title_en);
  const inner = (
    <>
      <div className="dash-ex__top">
        <span className="dash-ex__title">{title || ex.slug}</span>
        {" "}
        <span className="dash-ex__badge">{badge}</span>
      </div>
      <div className="dash-bar"><div className="dash-bar__fill" style={{ width: `${pct}%` }}></div></div>
      <div className="dash-ex__note">{`${pct} % ${tr("ex.progressLabel", "vypracované")}`}</div>
    </>
  );
  return ex.locked
    ? <div className={`dash-ex ${cls}`}>{inner}</div>
    : <Link className={`dash-ex ${cls}`} href={`/cvicenie?id=${ex.id}`}>{inner}</Link>;
}

function DashboardAssistant() {
  const { tr, lang } = useI18n();
  const { items, boxRef, chat } = useAiChat();
  const inputRef = useRef(null);
  const win = useAssistantWindow({ boxRef, inputRef });
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const greeting = useRef(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  function showGreeting() {
    const text = tr("as.greeting", "Ahoj! Som tvoj AI asistent. Pomôžem ti zorientovať sa v aplikácii.");
    if (greeting.current && itemsRef.current.some((it) => it.id === greeting.current.id)) greeting.current.set(text);
    else greeting.current = chat.plain(text, false);
  }

  async function fallback(kind) {
    if (kind === "how") return tr("as.replyHow", "");
    let d = {};
    try { d = (await getDashboard()) || {}; } catch (e) { d = {}; }
    if (!(d.pretest && d.pretest.done)) return tr("as.replyPretest", "Najprv urob predtest.");
    const testsOn = !d.sections || d.sections.tests !== false;
    return tr("as.replyNext", "Pokračuj v úlohách.") + (testsOn ? tr("as.replyNextTests", "") : "");
  }

  async function ask(text, fallbackKind) {
    if (busyRef.current || !text) return;
    busyRef.current = true;
    setBusy(true);
    const res = await aiAsk(chat, { mode: "dashboard", message: text }, { userText: text });
    if (!res.ok && fallbackKind && !(res.data && res.data.status === 429)) {
      const reply = await fallback(fallbackKind);
      if (reply) chat.plain(reply);
    }
    busyRef.current = false;
    setBusy(false);
    setTimeout(() => { if (inputRef.current) inputRef.current.focus({ preventScroll: true }); }, 0);
  }

  useEffect(() => {
    (async () => {
      const messages = await aiHistory({ mode: "dashboard" });
      if (messages.length) chat.restore(messages);
      else showGreeting();
      win.minimize();
    })();
  }, []);

  const firstLang = useRef(lang);
  useEffect(() => {
    if (lang === firstLang.current) return;
    firstLang.current = lang;
    if (greeting.current && itemsRef.current.length <= 1) showGreeting();
  }, [lang]);

  return (
    <AssistantWindow
      win={win}
      boxRef={boxRef}
      inputRef={inputRef}
      inputDisabled={busy}
      onSubmit={(text) => ask(text)}
      quick={(
        <>
          <button type="button" className="ul-chip" id="agent-next" disabled={busy}
            onClick={() => ask(tr("as.chipNext", "Čo mám robiť ďalej?"), "next")}>{tr("as.chipNext", "Čo mám robiť ďalej?")}</button>
          <button type="button" className="ul-chip" id="agent-how" disabled={busy}
            onClick={() => ask(tr("as.chipHow", "Ako funguje aplikácia?"), "how")}>{tr("as.chipHow", "Ako funguje aplikácia?")}</button>
        </>
      )}
    >
      <ChatItems items={items} scrollDown={chat.scrollDown} />
    </AssistantWindow>
  );
}

export default function Dashboard() {
  const { t, tr } = useI18n();
  useTitle("title.dashboard");
  const [data, setData] = useState(null);
  const [ulohy, setUlohy] = useState(null);
  const [ulohyFailed, setUlohyFailed] = useState(false);
  const [exercises, setExercises] = useState(null);
  const [exercisesFailed, setExercisesFailed] = useState(false);

  useEffect(() => {
    (async () => {
      let d;
      try {
        d = await getDashboard();
        if (!d || d._unauth) { go("/login"); return; }
      } catch (e) {
        go("/login");
        return;
      }
      setData(d);
      const [uRes, eRes] = await Promise.allSettled([getJson("/api/ulohy/summary"), getJson("/api/exercises")]);
      if (uRes.status === "fulfilled") setUlohy(uRes.value);
      else setUlohyFailed(true);
      if (eRes.status === "fulfilled") setExercises(eRes.value.exercises || []);
      else setExercisesFailed(true);
    })();
  }, []);

  const s = (data && data.student) || {};
  const displayName = data ? (s.name || s.login || "") : "…";
  const pretestDone = !!(data && data.pretest && data.pretest.done);
  const mainCount = data ? ((data.main_tests && data.main_tests.count) || 0) : 0;
  const testsOff = !!(data && data.sections && data.sections.tests === false);
  const isAdmin = !!(data && data.is_admin);
  const stats = (data && data.stats) || {};
  const mainLocked = !!data && !pretestDone;
  const hideMain = testsOff && !isAdmin;

  const ulohyLocked = ulohy && !ulohy.pretest_done;
  const ust = (ulohy && ulohy.stats) || { total: 0, solved: 0, solved_first_try: 0 };
  let ulohyMetric = "–";
  if (ulohy && !ulohyLocked && ust.total > 0) ulohyMetric = `${ust.solved} / ${ust.total}`;
  let ulohyBtnText = tr("dash.ulohy.start", "Začať úlohy");
  if (ulohy) {
    if (ulohyLocked) ulohyBtnText = tr("dash.pretest.locked", "Najprv dokonči predtest");
    else ulohyBtnText = ulohy.current ? tr("dash.ulohy.resume", "Pokračovať v úlohe")
      : ust.total > 0 ? tr("dash.ulohy.continue", "Pokračovať v úlohách")
        : tr("dash.ulohy.start", "Začať úlohy");
  }

  let topExercises = null;
  if (exercises) {
    const rank = (e) => (e.locked ? 3 : e.status === "in_progress" ? 0 : e.status === "not_started" ? 1 : 2);
    topExercises = exercises.map((e, i) => ({ e, i }))
      .sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i).slice(0, 3).map((x) => x.e);
  }

  return (
    <>
      <Sprites />
      <AppShell
        active="dashboard"
        greeting={(
          <>
            <h1><span>{t("dash.welcome")}</span>, <span id="dash-name">{displayName}</span></h1>
            <p>{t("dash.subtitle")}</p>
          </>
        )}
      >
        <div className="app-layout">
          <div className="app-layout__main">
            <div className="metric-row" style={{ marginBottom: "24px" }}>
              <div className="metric">
                <div className="metric__label">{t("dash.stats.accuracy")}</div>
                <div className="metric__value" id="stat-accuracy">{stats.total_answers > 0 ? stats.accuracy + " %" : "–"}</div>
              </div>
              <div className="metric">
                <div className="metric__label">{t("dash.stats.answers")}</div>
                <div className="metric__value" id="stat-answers">{String(stats.total_answers || 0)}</div>
              </div>
              <div className="metric" id="metric-ulohy">
                <div className="metric__label">{t("dash.ulohy.metric")}</div>
                <div className="metric__value" id="stat-ulohy">{ulohyMetric}</div>
              </div>
              <div className="metric" style={testsOff && !isAdmin ? { display: "none" } : undefined}>
                <div className="metric__label">{t("dash.main.count")}</div>
                <div className="metric__value" id="main-count">{String(mainCount)}</div>
              </div>
            </div>

            <div className="task-list">
              <div className="task-row" id="row-questionnaire" style={data && data.questionnaire_published ? undefined : { display: "none" }}>
                <div className="task-row__icon">
                  <svg viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" fill="none"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" /><rect x="9" y="3" width="6" height="4" rx="1" /><path d="M9 12h6M9 16h4" /></svg>
                </div>
                <div className="task-row__body">
                  <div className="task-row__title">{t("dash.feedback.title")}</div>
                  <div className="task-row__desc">{t("dash.feedback.desc")}</div>
                </div>
                <div className="task-row__badge" id="feedback-badge" style={{ display: data && data.questionnaire_published && data.feedback_done ? "inline-flex" : "none" }}>
                  ✓ <span>{t("dash.feedback.done")}</span>
                </div>
                <div className="task-row__action">
                  <Link className="btn btn--secondary" id="feedback-btn" href="/feedback">
                    {t("dash.feedback.open")}
                  </Link>
                </div>
              </div>

              <div className="task-row" id="row-pretest" style={pretestDone ? { display: "none" } : undefined}>
                <div className="task-row__icon">
                  <svg viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" fill="none"><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4" /></svg>
                </div>
                <div className="task-row__body">
                  <div className="task-row__title">{t("dash.pretest.title")}</div>
                  <div className="task-row__desc">{t("dash.pretest.desc")}</div>
                </div>
                <div className="task-row__badge" id="pretest-badge" style={{ display: "none" }}>
                  ✓ <span>{t("dash.pretest.done")}</span>
                </div>
                <div className="task-row__action" id="pretest-action">
                  <Link className="btn" href="/predtest">{t("dash.pretest.start")}</Link>
                </div>
              </div>

              <section className={"dash-hero" + (ulohyLocked ? " dash-hero--locked" : "")} id="row-ulohy" style={ulohyFailed ? { display: "none" } : undefined}>
                <div className="dash-hero__head">
                  <div className="dash-hero__icon">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 7l-5 5 5 5" /><path d="M16 7l5 5-5 5" /><path d="M14 4l-4 16" /></svg>
                  </div>
                  <div className="dash-hero__titles">
                    <div className="dash-hero__name">
                      <span>{t("dash.ulohy.title")}</span>
                      {" "}
                      <span className="dash-pill">{t("dash.ulohy.pill")}</span>
                    </div>
                    <div className="dash-hero__desc">{t("dash.ulohy.desc")}</div>
                  </div>
                </div>
                <div className="dash-hero__body" id="ulohy-body" style={ulohyLocked ? { display: "none" } : undefined}>
                  <div className="dash-mastery">
                    <div className="dash-label">{t("dash.ulohy.topics")}</div>
                    <div className="dash-mastery__list" id="ulohy-mastery">
                      {ulohy && !ulohyLocked && <MasteryRows mastery={ulohy.mastery || []} />}
                    </div>
                  </div>
                  <div className="dash-next" id="ulohy-next">
                    {ulohy && !ulohyLocked && <NextPanel summary={ulohy} />}
                  </div>
                </div>
                <div className="dash-hero__foot">
                  <span className="dash-hero__stats" id="ulohy-stats">
                    {ulohy && !ulohyLocked && ust.total > 0 && (
                      <>
                        {tr("dash.ulohy.statSolved", "Vyriešené")}: <b>{ust.solved}</b> {tr("dash.ulohy.statOf", "z")} <b>{ust.total}</b>
                        {" · "}{tr("dash.ulohy.statFirst", "na 1. pokus")}: <b>{ust.solved_first_try}</b>
                      </>
                    )}
                  </span>
                  {ulohyLocked
                    ? <a className="task-row__locked-label" id="ulohy-btn">{ulohyBtnText}</a>
                    : <Link className="btn btn--secondary" id="ulohy-btn" href="/ulohy">{ulohyBtnText}</Link>}
                </div>
              </section>

              <section className="dash-card" id="row-cvicenia" style={exercisesFailed ? { display: "none" } : undefined}>
                <div className="dash-card__head">
                  <div className="task-row__icon">
                    <svg viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" fill="none"><path d="M4 4h11l5 5v11H4z" /><path d="M14 4v5h5" /><path d="M8 13l2 2 4-4" /></svg>
                  </div>
                  <div className="task-row__body">
                    <div className="task-row__title">{t("dash.cv.title")}</div>
                    <div className="task-row__desc">{t("dash.cv.desc")}</div>
                  </div>
                  <div className="task-row__action">
                    <Link className="btn btn--secondary" href="/cvicenia">{t("dash.cv.open")}</Link>
                  </div>
                </div>
                <div className="dash-ex-grid" id="cvicenia-list">
                  {topExercises && (topExercises.length
                    ? topExercises.map((ex) => <ExItem key={ex.id} ex={ex} />)
                    : <div className="dash-empty">{tr("ex.none", "Zatiaľ tu nie sú žiadne cvičenia.")}</div>)}
                </div>
              </section>

              <div className={"task-row" + (mainLocked ? " task-row--locked" : "")} id="row-main" style={hideMain ? { display: "none" } : undefined}>
                <div className="task-row__icon">
                  <svg viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" fill="none"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" /><rect x="9" y="3" width="6" height="4" rx="1" /><path d="M9 12l2 2 4-4" /></svg>
                </div>
                <div className="task-row__body">
                  <div className="task-row__title">{t("dash.main.title")}</div>
                  <div className="task-row__desc">{t("dash.main.desc")}</div>
                  {testsOff && isAdmin && <span className="task-row__tag">{t("dash.hiddenTag")}</span>}
                </div>
                <div className="task-row__action" id="main-action">
                  {mainLocked
                    ? <a className="task-row__locked-label" id="main-btn" style={{ pointerEvents: "none" }}>{t("dash.main.start")}</a>
                    : <Link className="btn" id="main-btn" href="/hlavnytest">{t("dash.main.start")}</Link>}
                </div>
              </div>

              <div className="task-row" id="row-feedback-form">
                <div className="task-row__icon">
                  <svg viewBox="0 0 24 24" strokeWidth="1.8" stroke="currentColor" fill="none"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
                </div>
                <div className="task-row__body">
                  <div className="task-row__title">{t("dash.ff.title")}</div>
                  <div className="task-row__desc">{t("dash.ff.desc")}</div>
                </div>
                <div className="task-row__action">
                  <Link className="btn btn--secondary" href="/feedback-form">{t("dash.ff.open")}</Link>
                </div>
              </div>
            </div>
          </div>
        </div>
      </AppShell>
      <DashboardAssistant />
    </>
  );
}
