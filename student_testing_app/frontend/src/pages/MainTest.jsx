import { useEffect, useRef, useState } from "react";
import AppShell from "../components/AppShell";
import TestCard from "./TestCard";
import { tr, useI18n } from "../lib/i18n";
import { useAccessCheck, useTitle } from "../lib/hooks";
import { attach, submit as originalitySubmit } from "../lib/originality";
import { go } from "../lib/nav";
import { apiText } from "../lib/apiText";

const EDITOR_OPTIONS = {
  mode: "python", theme: "default", lineNumbers: true, indentUnit: 4, tabSize: 4, lineWrapping: true,
};

export default function MainTest() {
  const { t } = useI18n();
  useTitle("title.mainTest");
  useAccessCheck();
  const editorRef = useRef(null);
  const guardRef = useRef(null);
  const busy = useRef(false);
  const [question, setQuestion] = useState(null);
  const [counter, setCounter] = useState("");
  const [output, setOutput] = useState("");
  const [solution, setSolution] = useState(null);
  const [showSubmit, setShowSubmit] = useState(null);
  const [submitDisabled, setSubmitDisabled] = useState(false);
  const [showNext, setShowNext] = useState(false);
  const [result, setResult] = useState({ text: "", kind: null });

  function displayQuestion(q) {
    setQuestion(q);
    setCounter(`${q.answered + 1}/${q.total}`);
    editorRef.current.setValue(q.starter_code || "");
    guardRef.current.reset({ clearHistory: true });
    setShowSubmit(true);
    setShowNext(false);
    setResult((r) => ({ ...r, text: "" }));
    setOutput("");
    setSolution(null);
  }

  async function fetchNextQuestion() {
    const response = await fetch("/api/main_test/start", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (response.status === 401) { go("/login"); return; }
    if (response.status === 403) { go("/predtest"); return; }
    if (!response.ok) { alert(tr("test.loadQuestionError", "Nepodarilo sa načítať otázku.")); return; }
    const q = await response.json();
    if (q.test_session) localStorage.setItem("main_test_session", q.test_session);
    if (q.finished) {
      alert(tr("test.mainDone", "Hlavný test hotový!"));
      go("/analyza");
      return;
    }
    displayQuestion(q);
  }

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch("/api/auth/dashboard", { credentials: "include" });
        if (r.status === 401) { go("/login"); return; }
        const dash = await r.json();
        if (dash.sections && dash.sections.tests === false && !dash.is_admin) { go("/dashboard"); return; }
        if (!dash.pretest || !dash.pretest.done) {
          alert(t("test.pretestRequired"));
          go("/predtest");
          return;
        }
      } catch (e) {
        go("/dashboard");
        return;
      }
      await fetchNextQuestion();
    })();
  }, []);

  async function onSubmit() {
    if (busy.current) return;
    const code = editorRef.current.getValue();
    const questionId = question ? String(question.id) : "";
    busy.current = true;
    setSubmitDisabled(true);
    const sent = await originalitySubmit(guardRef.current, async (integrity) => {
      const res = await fetch("/api/test/answer", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question_id: questionId, code, test_type: "main", integrity }),
      });
      let body = null;
      if (res.ok) { try { body = await res.clone().json(); } catch (e) {} }
      return { res, body };
    }, (x) => x.body);
    busy.current = false;
    setSubmitDisabled(false);
    if (sent.cancelled) return;
    const response = sent.res;
    if (response.status === 401) { go("/login"); return; }
    if (response.status === 409) { await fetchNextQuestion(); return; }
    const data = await response.json();
    setOutput(data.student_output || "");
    let kind;
    if (data.correct) kind = "correct";
    else if (data.message && !data.student_output) kind = "info";
    else kind = "wrong";
    setResult({ text: apiText(data, "message") || (data.correct ? tr("test.correct", "Správne!") : tr("test.wrong", "Nesprávne!")), kind });
    const isFinal = data.correct || data.final || (!data.message && data.correct === false);
    if (data.show_solution) setSolution(data.solution_code || "");
    if (isFinal) {
      setShowSubmit(false);
      setShowNext(true);
    }
  }

  return (
    <AppShell active="tests" mainClass="app-main app-main--centered" greeting={<h1>{t("test.main")}</h1>}>
      <TestCard
        editorRef={editorRef}
        editorOptions={EDITOR_OPTIONS}
        onEditorReady={(cm) => { guardRef.current = attach(cm); }}
        counter={counter}
        question={question}
        categoryAsText
        output={output}
        solution={solution}
        showSubmit={showSubmit}
        submitDisabled={submitDisabled}
        showNext={showNext}
        result={result}
        onSubmit={onSubmit}
        onNext={fetchNextQuestion}
      />
    </AppShell>
  );
}
