import { useEffect, useRef, useState } from "react";
import AppShell from "../components/AppShell";
import TestCard from "./TestCard";
import { useI18n } from "../lib/i18n";
import { useAccessCheck, useTitle } from "../lib/hooks";
import { attach, submit as originalitySubmit } from "../lib/originality";
import { go } from "../lib/nav";

const EDITOR_OPTIONS = {
  mode: "python", theme: "default", lineNumbers: true, indentUnit: 4, tabSize: 4, lineWrapping: true, viewportMargin: 10,
};

export default function Pretest() {
  const { t } = useI18n();
  useTitle("AdaptPy – Predtest");
  useAccessCheck();
  const editorRef = useRef(null);
  const guardRef = useRef(null);
  const [question, setQuestion] = useState(null);
  const [counter, setCounter] = useState("");
  const [output, setOutput] = useState("");
  const [solution, setSolution] = useState(null);
  const [showSubmit, setShowSubmit] = useState(null);
  const [submitDisabled, setSubmitDisabled] = useState(false);
  const [showNext, setShowNext] = useState(false);
  const [result, setResult] = useState({ text: "", kind: null });

  function goToDashboard() {
    localStorage.setItem("test_categories", JSON.stringify(["Data Structures", "Syntax", "Sorting", "Scientific Computing"]));
    go("/dashboard");
  }

  function resetQuestionUi() {
    setShowSubmit(true);
    setSubmitDisabled(false);
    setShowNext(false);
    setOutput("");
    setResult({ text: "", kind: null });
    setSolution(null);
  }

  function showQuestion(q, number, total) {
    setQuestion(q);
    const cm = editorRef.current;
    if (cm) {
      cm.setValue(q.starter_code || "");
      if (guardRef.current) guardRef.current.reset({ clearHistory: true });
    }
    setCounter(`${number}/${total}`);
  }

  async function loadState() {
    const res = await fetch("/api/pretest/state", { credentials: "include" });
    if (res.status === 401) { go("/login"); return; }
    if (!res.ok) { alert("Nepodarilo sa načítať test."); return; }
    const state = await res.json();
    if (state.done || !state.question) { goToDashboard(); return; }
    resetQuestionUi();
    showQuestion(state.question, state.answered + 1, state.total);
  }

  useEffect(() => {
    loadState();
  }, []);

  async function onSubmit() {
    setSubmitDisabled(true);
    const code = editorRef.current.getValue();
    const questionId = question ? String(question.id) : "";
    const sent = await originalitySubmit(guardRef.current, async (integrity) => {
      const res = await fetch("/api/test/answer", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question_id: questionId, code, test_type: "predtest", integrity }),
      });
      let body = null;
      if (res.ok) { try { body = await res.clone().json(); } catch (e) {} }
      return { res, body };
    }, (x) => x.body);
    if (sent.cancelled) { setSubmitDisabled(false); return; }
    const response = sent.res;
    if (response.status === 401) { go("/login"); return; }
    if (response.status === 409) { await loadState(); return; }
    const data = await response.json();
    setOutput(data.student_output || "");
    let kind;
    if (data.correct) kind = "correct";
    else if (data.message && !data.student_output) kind = "info";
    else kind = "wrong";
    setResult({ text: data.message || (data.correct ? "Správne!" : "Nesprávne!"), kind });
    const isFinal = data.correct || data.final || (!data.message && data.correct === false);
    if (data.show_solution && data.solution_code) {
      setSolution(data.solution_code);
      setShowSubmit(false);
      setShowNext(true);
    } else if (isFinal) {
      setShowSubmit(false);
      setShowNext(true);
    } else {
      setSubmitDisabled(false);
    }
  }

  return (
    <AppShell active="pretest" mainClass="app-main app-main--centered" greeting={<h1>{t("test.pretest")}</h1>}>
      <TestCard
        editorRef={editorRef}
        editorOptions={EDITOR_OPTIONS}
        onEditorReady={(cm) => { guardRef.current = attach(cm); }}
        counter={counter}
        question={question}
        output={output}
        solution={solution}
        showSubmit={showSubmit}
        submitDisabled={submitDisabled}
        showNext={showNext}
        result={result}
        onSubmit={onSubmit}
        onNext={loadState}
      />
    </AppShell>
  );
}
