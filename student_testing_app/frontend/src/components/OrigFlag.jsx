import { useState } from "react";
import { locale, useI18n } from "../lib/i18n";

const REASON_FB = {
  no_corrections: "kód bol napísaný súvisle, bez jedinej opravy či zmazania",
  unexplained_insert: "v kóde je viac textu, než bolo napísané na klávesnici (vloženie cez terminál)",
  uniform_rhythm: "písanie má strojovo pravidelný rytmus",
  too_fast: "kód bol napísaný nezvyčajne rýchlo",
  no_telemetry: "chýbajú údaje o písaní z editora",
};

function when(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d) ? iso : d.toLocaleString(locale());
}

export function OrigChip({ count }) {
  const { tr } = useI18n();
  if (!count) return null;
  return <span className="orig-chip" title={tr("orig.flagTitle", "Podozrivé písanie")}>{`⚑ ${count} ${tr("orig.activeFlags", "red flag")}`}</span>;
}

export default function OrigFlag({ integrity, id, onPatch, after }) {
  const { tr } = useI18n();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!integrity || !integrity.flag) return null;
  const g = integrity;
  const m = g.metrics;

  async function click() {
    setBusy(true);
    const ok = await onPatch(String(id), !g.dismissed);
    if (!ok) { setBusy(false); setFailed(true); return; }
    if (after) after();
  }

  let label = g.dismissed ? tr("orig.restore", "Obnoviť red flag") : tr("orig.dismiss", "Zrušiť red flag");
  if (failed) label = "✕";

  return (
    <div className={`orig-flag ${g.dismissed ? "orig-flag--dismissed" : ""}`}>
      <div className="orig-flag__head">
        <span className="orig-flag__title">{`⚑ ${tr("orig.flagTitle", "Podozrivé písanie – možný plagiát")}`}</span>
        <button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={click}>{label}</button>
      </div>
      {(g.reasons || []).length > 0 && (
        <ul className="orig-flag__reasons">
          {g.reasons.map((r, i) => <li key={i}>{tr("orig.reason." + r, REASON_FB[r] || r)}</li>)}
        </ul>
      )}
      {g.confirmation === "own_work" && (
        <div className="orig-flag__confirm">{`✓ ${tr("orig.ownWorkShort", "Študent potvrdil: vlastná práca")}`}</div>
      )}
      {g.confirmation === "outside_source" && (
        <div className="orig-flag__confirm orig-flag__confirm--outside">{`⚠ ${tr("orig.outsideShort", "Študent priznal: prepisované z iného zdroja")}`}</div>
      )}
      {m && (
        <div className="orig-flag__metrics">
          {tr("orig.metrics", "Napísané: {typed} zn. · opravy: {corr} · zablokované vloženia: {paste}")
            .replace("{typed}", m.typed_chars ?? "–")
            .replace("{corr}", m.corrections ?? "–")
            .replace("{paste}", m.paste_blocked ?? "–")}
          {m.cpm ? ` · ${m.cpm} ${tr("orig.cpm", "zn./min")}` : ""}
          {m.assistant_chars ? ` · ${tr("orig.fromAssistant", "vložené z AI asistenta")}: ${m.assistant_chars} ${tr("orig.chars", "zn.")}` : ""}
        </div>
      )}
      {g.dismissed && (
        <div className="orig-flag__metrics">
          {tr("orig.dismissed", "Red flag zrušený adminom")}{g.dismissed_at ? " · " + when(g.dismissed_at) : ""}
        </div>
      )}
    </div>
  );
}
