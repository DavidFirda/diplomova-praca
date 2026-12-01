import { useState } from "react";

export function StudentHead({ s, children, style, innerStyle }) {
  const name = `${s.name || ""} ${s.surname || ""}`.trim() || s.login || ("#" + s.id);
  const info = (
    <>
      <div className="ux-student__avatar">{(name[0] || "?").toUpperCase()}</div>
      <div>
        <div className="ux-student__name">{name}</div>
        <div className="ux-student__sub">{s.login || ""}{s.email ? " · " + s.email : ""}</div>
      </div>
    </>
  );
  return (
    <div className="card ux-student" style={style}>
      {innerStyle ? <div style={innerStyle}>{info}</div> : info}
      {children}
    </div>
  );
}

export function Chip({ label, value }) {
  return <span className="inv-chip">{`${label}: `}<b>{value}</b></span>;
}

export function SaveButton({ onSave, after, label }) {
  const [text, setText] = useState(null);
  return (
    <button className="btn btn--secondary btn--sm" onClick={async () => {
      const ok = await onSave();
      setText(ok ? "✓" : "✕");
      setTimeout(() => { setText(null); if (ok) after(); }, 900);
    }}>{text || label}</button>
  );
}

export function useOpenState(initial) {
  const [open, setOpen] = useState(() => new Set(initial || []));
  const bind = (key) => ({
    open: open.has(key),
    onToggle: (e) => {
      const isOpen = e.currentTarget.open;
      setOpen((prev) => {
        if (prev.has(key) === isOpen) return prev;
        const next = new Set(prev);
        if (isOpen) next.add(key); else next.delete(key);
        return next;
      });
    },
  });
  return bind;
}
