import CodeMirror from "codemirror";
import "codemirror/mode/python/python";

// Tab vkladá medzery, nie znak tabulátora. Predvolene CodeMirror 5 vloží "\t", kým Enter
// odsadzuje medzerami; v editore to vyzerá rovnako (tabSize 4), ale Python takú zmes
// odmietne (TabError / IndentationError). Platí pre všetky editory v aplikácii.
CodeMirror.defaults.indentWithTabs = false;
CodeMirror.commands.defaultTab = (cm) => {
  if (cm.somethingSelected()) cm.indentSelection("add");
  else cm.execCommand("insertSoftTab");
};

export default CodeMirror;
