import { tr } from "./i18n";

// Text zo servera v jazyku používateľa. Server posiela slovenský text (napr. "message")
// a k nemu kľúč prekladu ("message_key" / "error_key"); ak kľúč chýba, ostane text zo servera.
// params (napr. {detail}) sa doplnia do {zástupných} miest prekladu.
export function apiText(data, field = "message") {
  if (!data) return "";
  const text = data[field];
  const key = data[`${field}_key`];
  if (!key) return text || "";
  let out = tr(key, text || "");
  const params = data[`${field}_params`] || {};
  for (const [k, v] of Object.entries(params)) out = out.split(`{${k}}`).join(String(v));
  return out;
}
