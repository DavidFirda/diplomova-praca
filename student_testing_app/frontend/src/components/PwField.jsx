import { useState } from "react";
import { useI18n } from "../lib/i18n";

export default function PwField({ id, buddiesRef, inputProps }) {
  const { tr } = useI18n();
  const [shown, setShown] = useState(false);
  const [toggled, setToggled] = useState(false);

  function toggle() {
    const willShow = !shown;
    setShown(willShow);
    setToggled(true);
    if (buddiesRef && buddiesRef.current) buddiesRef.current.peek(willShow);
  }

  return (
    <div className="pw-field">
      <input type={shown ? "text" : "password"} id={id} {...inputProps} />
      <button type="button" className="pw-toggle" data-target={id} aria-label={shown ? tr("pw.hide", "Skryť heslo") : tr("pw.show", "Zobraziť heslo")} onClick={toggle}>
        <svg className="pw-eye" viewBox="0 0 24 24" style={toggled ? { display: shown ? "none" : "block" } : undefined}><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
        <svg className="pw-eye-off" viewBox="0 0 24 24" style={{ display: shown ? "block" : "none" }}><path d="M17.94 17.94A10 10 0 0 1 12 20c-7 0-11-8-11-8a18 18 0 0 1 5.06-5.94M9.9 4.24A10 10 0 0 1 12 4c7 0 11 8 11 8a18 18 0 0 1-2.16 3.19" /><line x1="1" y1="1" x2="23" y2="23" /></svg>
      </button>
    </div>
  );
}
