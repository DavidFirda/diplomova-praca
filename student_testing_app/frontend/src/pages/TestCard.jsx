import CodeEditor from "../components/CodeEditor";
import { useI18n } from "../lib/i18n";

export default function TestCard({
  editorRef, editorOptions, onEditorReady, counter, question, categoryAsText, output, solution,
  showSubmit, submitDisabled, showNext, result, onSubmit, onNext,
}) {
  const { t, questionText, category } = useI18n();
  const sub = question && question.subcategory ? ` › ${category(question.subcategory)}` : "";
  return (
    <div className="centered-card" style={{ maxWidth: "720px" }}>
      <div className="test-card" id="test-container">
        <div className="test-header">
          <span className="test-header__label"><span>{t("test.question")}</span>:</span>
          {" "}
          <span className="test-counter" id="question-counter">{counter}</span>
        </div>
        <p id="instruction" className="test-instruction">{question ? questionText(question) : ""}</p>
        <div className="test-input-row">
          <strong><span>{t("test.input")}</span>:</strong>
          {" "}
          <div className="test-tooltip">
            <span className="test-tooltip__icon">i</span>
            {" "}
            <span className="test-tooltip__text">{t("test.inputHint")}</span>
          </div>
        </div>
        <pre id="input" className="test-input-plain">{question ? question.input_data : ""}</pre>
        <p className="test-category" id="category">
          {question && (categoryAsText
            ? `${t("test.category")}: ${category(question.category)}${sub}`
            : <><strong>{t("test.category")}:</strong> {category(question.category)}{sub}</>)}
        </p>
        <CodeEditor editorRef={editorRef} options={editorOptions} onReady={onEditorReady} />
        <input type="hidden" id="question_id" value={question ? question.id : ""} readOnly />
        <pre id="output-box" className="test-output">{output}</pre>
        <div id="solution-box" className="test-solution" style={{ display: solution != null ? "block" : "none" }}>
          <h3>{t("test.solution")}</h3>
          <pre id="solution-code">{solution || ""}</pre>
        </div>
        <button id="submit-answer" style={showSubmit == null ? undefined : { display: showSubmit ? "inline-block" : "none" }} disabled={submitDisabled} onClick={onSubmit}>{t("test.submit")}</button>
        <button id="next-question" className="btn--secondary" style={{ marginTop: "10px", display: showNext ? "inline-block" : "none" }} onClick={onNext}>{t("test.next")}</button>
        <p className={"test-result" + (result.kind ? ` test-result--${result.kind}` : "")} id="result-message">{result.text}</p>
      </div>
    </div>
  );
}
