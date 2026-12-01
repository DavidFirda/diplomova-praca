import { tr } from "./i18n";

export function errText(data) {
  if (data && data.error_key) {
    const v = tr(data.error_key, null);
    if (v) return v;
  }
  if (data && data.message_key && !data.error) {
    const v = tr(data.message_key, null);
    if (v) return v;
  }
  return (data && (data.error || data.message)) || tr("msg.unknownError", "Neznáma chyba.");
}

export function fmtTime(secs) {
  const total = Math.max(0, Math.floor(secs));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m + ":" + (s < 10 ? "0" : "") + s;
}

export const LOCKOUT_KEY = "adaptpy_login_lockout_until";

export const msg = (text) => ({ text, id: Math.random() });
