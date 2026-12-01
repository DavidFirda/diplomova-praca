import { useEffect, useRef } from "react";
import CodeMirror from "../lib/codemirror";
import { afterTransition } from "../lib/nav";

export function keepMeasured(cm) {
  const refresh = () => { try { cm.refresh(); } catch (e) {} };
  afterTransition(refresh);
  cm.on("change", (_cm, change) => {
    if (change.origin === "setValue") afterTransition(refresh);
  });
}

export default function CodeEditor({ editorRef, options, onReady }) {
  const taRef = useRef(null);

  useEffect(() => {
    const cm = CodeMirror.fromTextArea(taRef.current, options);
    keepMeasured(cm);
    editorRef.current = cm;
    if (onReady) onReady(cm);
    return () => {
      editorRef.current = null;
      cm.toTextArea();
    };
  }, []);

  return <textarea id="student_code" name="code" ref={taRef} />;
}
