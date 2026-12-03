import CodeMirror from "codemirror";
import "codemirror/mode/python/python";

// Odsadenie v editoroch (predtest, test, Úlohy, Cvičenia): študent môže odsadzovať klávesou
// Tab aj medzerníkom a môže to kombinovať - do kódu idú vždy len medzery.
// Predvolene CodeMirror 5 vloží pri Tab znak "\t", kým Enter odsadzuje medzerami; v editore to
// vyzerá rovnako (tabSize 4), ale Python takú zmes odmietne (TabError / IndentationError).
// (Kód, ktorý už tabulátory obsahuje, opraví server: services/code_runner.editor_indentation.)
CodeMirror.defaults.indentWithTabs = false;

// Tab: odsadí po najbližšiu zarážku (4 stĺpce), aj keď už pred kurzorom sú medzery z medzerníka;
// s označeným textom odsadí celé riadky.
CodeMirror.commands.defaultTab = (cm) => {
  if (cm.somethingSelected()) cm.indentSelection("add");
  else cm.execCommand("insertSoftTab");
};

// Backspace v odsadení zmaže celú úroveň (po predchádzajúcu zarážku), ako keby tam bol tabulátor -
// inak by po Tab + Backspace ostali 3 medzery a kód by mal zlé odsadenie.
// Mimo odsadenia (alebo s výberom / viacerými kurzormi) funguje Backspace normálne.
CodeMirror.commands.delIndentOrCharBefore = (cm) => {
  if (cm.somethingSelected() || cm.listSelections().length > 1) return CodeMirror.Pass;
  const cur = cm.getCursor();
  const before = cm.getLine(cur.line).slice(0, cur.ch);
  if (cur.ch === 0 || !/^ +$/.test(before)) return CodeMirror.Pass;
  const unit = cm.getOption("indentUnit") || 4;
  const target = Math.floor((cur.ch - 1) / unit) * unit;
  cm.replaceRange("", { line: cur.line, ch: target }, cur, "+delete");
  return undefined;
};
CodeMirror.keyMap.default.Backspace = "delIndentOrCharBefore";
// Shift+Tab posunie riadok (alebo označené riadky) o úroveň doľava
CodeMirror.keyMap.default["Shift-Tab"] = "indentLess";

export default CodeMirror;
