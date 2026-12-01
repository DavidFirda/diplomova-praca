import { useState } from "react";
import AppShell from "../../components/AppShell";
import { useI18n } from "../../lib/i18n";
import { useAdminGuard, useTitle } from "../../lib/hooks";

export default function AdminTests() {
  const { t, tr } = useI18n();
  useTitle("AdaptPy – Správa testov");
  const [enabled, setEnabled] = useState(true);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState({ text: "", cls: "admin-hint" });

  async function load() {
    try {
      const r = await fetch("/api/admin/sections", { credentials: "include" });
      if (r.ok) {
        setEnabled(!!(await r.json()).tests);
        setReady(true);
      }
    } catch (e) {}
  }

  useAdminGuard(load);

  async function toggle() {
    setBusy(true);
    setHint((h) => ({ ...h, text: "" }));
    try {
      const r = await fetch("/api/admin/sections", {
        method: "PUT", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tests: !enabled }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        const now = !!d.tests;
        setEnabled(now);
        setHint({ text: now ? tr("adminS.nowOn", "Testy sú zapnuté.") : tr("adminS.nowOff", "Testy sú vypnuté pre študentov."), cls: "admin-hint admin-hint--ok" });
      } else {
        setHint({ text: d.error || tr("adminS.error", "Chyba."), cls: "admin-hint admin-hint--err" });
      }
    } catch (e) {
      setHint({ text: tr("adminS.error", "Chyba."), cls: "admin-hint admin-hint--err" });
    }
    setReady(true);
    setBusy(false);
  }

  return (
    <AppShell active="admin-tests" greeting={<><h1>{t("adminT.title")}</h1><p>{t("adminT.subtitle")}</p></>}>
      <div className="card" id="admin-sections-card">
        <div className="admin-q">
          <div className="admin-q__main">
            <div className="admin-q__label">{t("adminS.testsTitle")}</div>
            <div className="admin-muted">{t("adminS.testsDesc")}</div>
            <div className="admin-q__meta" style={{ marginTop: "8px" }}>
              <span className="admin-q__badge" id="sec-tests-status">{ready ? t(enabled ? "adminS.statusOn" : "adminS.statusOff") : "…"}</span>
            </div>
          </div>
          <div className="admin-q__actions">
            <button className={ready && !enabled ? "btn" : (ready ? "btn btn--secondary" : "btn")} id="sec-tests-btn" disabled={!ready || busy} onClick={toggle}>
              {t(!ready || enabled ? "adminS.disable" : "adminS.enable")}
            </button>
          </div>
        </div>
        <p className={hint.cls} id="sec-tests-hint">{hint.text}</p>
      </div>
    </AppShell>
  );
}
