import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tr, useI18n } from "../lib/i18n";
import { esc, logInsert, renderMessageHtml, sourceHint, sourceHref, timeLabel } from "../lib/aiChat";

const STATUS_LABEL = {
  searching: () => tr("ai.searching", "Hľadám v prednáškach…"),
  thinking: () => tr("ai.thinking", "Premýšľam…"),
  writing: () => "",
};

export function useAiChat() {
  const [items, setItems] = useState([]);
  const boxRef = useRef(null);
  const scrollReq = useRef({ always: false, stick: false });

  useLayoutEffect(() => {
    const req = scrollReq.current;
    const box = boxRef.current;
    if (box && (req.always || req.stick)) box.scrollTop = box.scrollHeight;
    req.always = false;
    req.stick = false;
  });

  const chat = useMemo(() => {
    let seq = 0;
    const atBottom = () => {
      const box = boxRef.current;
      return !box || box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    };
    const requestScroll = (mode) => {
      if (mode === "always") scrollReq.current.always = true;
      else if (atBottom()) scrollReq.current.stick = true;
    };
    const add = (item) => setItems((prev) => [...prev, item]);
    const update = (id, patch) => setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));

    function scrollDown() {
      const box = boxRef.current;
      if (box) box.scrollTop = box.scrollHeight;
    }

    function user(text, when) {
      add({ id: ++seq, kind: "user", text, time: timeLabel(when) });
      requestScroll("always");
    }

    function note(text) {
      add({ id: ++seq, kind: "note", text });
      requestScroll("always");
    }

    function assistant() {
      const id = ++seq;
      let text = "";
      let messageId = null;
      add({
        id, kind: "agent", text: "", errorText: "", sources: [], statusLabel: "", statusShown: true,
        streaming: false, error: false, finished: false, time: null, messageId: null, allowInsert: false,
      });
      requestScroll("always");
      return {
        id,
        status(state) {
          const label = (STATUS_LABEL[state] || (() => ""))();
          update(id, { statusLabel: label, statusShown: !(state === "writing" && text) });
        },
        append(delta) {
          if (!delta) return;
          text += delta;
          requestScroll("stick");
          update(id, { text, statusShown: false, streaming: true });
        },
        set(md) {
          text = md || "";
          requestScroll("stick");
          update(id, { text, statusShown: false });
        },
        sources(list) {
          update(id, { sources: list || [] });
        },
        error(msg) {
          if (!text) {
            update(id, { statusShown: false, streaming: false, error: true, errorText: msg });
          } else {
            text += `\n\n_${msg}_`;
            update(id, { text, statusShown: false, streaming: false, error: true });
          }
        },
        finish(info) {
          const i = info || {};
          messageId = i.messageId || messageId;
          update(id, {
            statusShown: false, streaming: false, finished: true, messageId,
            allowInsert: !!i.allowInsert, time: i.withTime !== false ? timeLabel(i.when) : null,
          });
          requestScroll("always");
        },
        get text() { return text; },
      };
    }

    function plain(text, withTime = false) {
      const m = assistant();
      m.set(text);
      m.finish({ withTime });
      return m;
    }

    function restore(messages) {
      (messages || []).forEach((m) => {
        if (m.role === "student") user(m.text, m.created_at);
        else if (m.role === "assistant") {
          const c = assistant();
          c.sources(m.sources || []);
          if (m.status === "error") c.error(m.text);
          else c.set(m.text);
          c.finish({ messageId: m.id, allowInsert: !!m.allow_insert, when: m.created_at });
        } else if (m.role === "event" && m.kind === "insert") {
          const target = (m.context && m.context.target) || "";
          note(`✓ ${tr("ai.insertLog", "Kód z odpovede vložený")}${target ? " → " + target : ""}`);
        }
      });
      requestScroll("always");
    }

    function clear() {
      setItems([]);
    }

    return { user, note, assistant, plain, restore, clear, scrollDown };
  }, []);

  return { items, boxRef, chat };
}

const Robot = () => <svg className="ul-icon" aria-hidden="true"><use href="#ul-robot" /></svg>;

function InsertBar({ code, messageId, insert, scrollDown }) {
  useI18n();
  const [form, setForm] = useState(null);
  const [done, setDone] = useState([]);

  useEffect(() => {
    if (form) scrollDown();
  }, [form !== null]);

  function open() {
    if (form) return;
    const targets = insert.fixedTarget ? [] : (insert.targets() || []);
    const selected = targets.find((x) => x.selected) || targets[0];
    setForm({
      targets,
      target: selected ? selected.value : "",
      how: "append",
      group: `how-${messageId}-${Math.random().toString(36).slice(2, 8)}`,
    });
  }

  function confirm() {
    const target = insert.fixedTarget || form.target;
    if (!target) return;
    const ok = insert.apply(code, target, form.how);
    const targets = form.targets;
    const how = form.how;
    setForm(null);
    if (ok) {
      const tg = targets.find((x) => x.value === target) || {};
      const label = insert.fixedTarget ? tr("ai.insertedEditor", "vložené do editora")
        : `${tr("ai.insertedCell", "vložené do bunky")} ${tg.label || target}`;
      setDone((d) => [...d, "✓ " + label]);
      logInsert(messageId, code, tg.short || target, how);
    }
  }

  return (
    <>
      <button type="button" className="ai-insert__btn" onClick={open}>
        {insert.fixedTarget ? tr("ai.insertEditor", "Vložiť do editora…") : tr("ai.insertCell", "Vložiť do bunky…")}
      </button>
      {done.map((label, i) => <span className="ai-insert__done" key={i}>{label}</span>)}
      {form && (
        <div className="ai-confirm">
          <div className="ai-confirm__q">
            {insert.fixedTarget
              ? tr("ai.confirmEditor", "Vložiť tento kód do editora?")
              : tr("ai.confirmCell", "Do ktorej bunky mám kód vložiť?")}
          </div>
          {form.targets.length > 0 && (
            <select className="ai-confirm__target" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })}>
              {form.targets.map((tg) => <option key={tg.value} value={tg.value}>{tg.label}</option>)}
            </select>
          )}
          <div className="ai-confirm__how">
            <label>
              <input type="radio" name={form.group} value="append" checked={form.how === "append"}
                onChange={() => setForm({ ...form, how: "append" })} /> {tr("ai.howAppend", "pridať na koniec")}
            </label>
            <label>
              <input type="radio" name={form.group} value="replace" checked={form.how === "replace"}
                onChange={() => setForm({ ...form, how: "replace" })} /> {tr("ai.howReplace", "nahradiť obsah")}
            </label>
          </div>
          <div className="ai-confirm__actions">
            <button type="button" className="ai-confirm__ok" onClick={confirm}>{tr("ai.insertOk", "Vložiť")}</button>
            <button type="button" className="ai-confirm__cancel" onClick={() => setForm(null)}>{tr("ai.insertCancel", "Zrušiť")}</button>
          </div>
        </div>
      )}
    </>
  );
}

function AiBody({ item, insert, scrollDown }) {
  const ref = useRef(null);
  const html = useMemo(
    () => (item.text ? renderMessageHtml(item.text, item.sources) : esc(item.errorText || "")),
    [item.text, item.sources, item.errorText],
  );
  const canInsert = !!(item.finished && item.allowInsert && insert && item.messageId);
  const [bars, setBars] = useState([]);

  useLayoutEffect(() => {
    if (!canInsert || !ref.current) return undefined;
    const created = [];
    ref.current.querySelectorAll("pre").forEach((pre) => {
      const code = pre.innerText.replace(/\n$/, "");
      if (!code.trim()) return;
      const bar = document.createElement("div");
      bar.className = "ai-insert";
      pre.after(bar);
      created.push({ el: bar, code });
    });
    setBars(created);
    return () => {
      created.forEach((b) => b.el.remove());
      setBars([]);
    };
  }, [canInsert, html]);

  return (
    <>
      <div className="ai-body" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />
      {bars.map((b, i) => createPortal(
        <InsertBar code={b.code} messageId={item.messageId} insert={insert} scrollDown={scrollDown} />, b.el, `bar-${i}`,
      ))}
    </>
  );
}

function Sources({ list }) {
  return (
    <details className="ai-sources">
      <summary>{`${tr("ai.sources", "Zdroje")} (${list.length})`}</summary>
      <ol>
        {list.map((src, i) => (
          <li key={i} value={src.rank}>
            <a href={sourceHref(src)} target="_blank" rel="noopener" title={sourceHint(src)}>{src.label}</a>
          </li>
        ))}
      </ol>
    </details>
  );
}

const ChatItem = memo(function ChatItem({ item, insert, scrollDown }) {
  if (item.kind === "note") return <div className="ai-note">{item.text}</div>;
  if (item.kind === "user") {
    return (
      <div className="ul-row ul-row--user">
        <div className="ul-bubble-wrap">
          <div className="ul-msg ul-msg--user">{item.text}</div>
          <span className="ul-time">{item.time}</span>
        </div>
      </div>
    );
  }
  const cls = "ul-msg ul-msg--agent ai-msg" + (item.streaming ? " is-streaming" : "") + (item.error ? " ai-msg--error" : "");
  return (
    <div className="ul-row ul-row--agent">
      <div className="ul-avatar"><Robot /></div>
      <div className="ul-bubble-wrap ai-wrap">
        <div className={cls}>
          <div className="ai-status" style={item.statusShown ? undefined : { display: "none" }}>
            <span className="ul-typing"><i></i><i></i><i></i></span>
            <span className="ai-status__text">{item.statusLabel}</span>
          </div>
          <AiBody item={item} insert={insert} scrollDown={scrollDown} />
        </div>
        {item.finished && item.sources.length > 0 && <Sources list={item.sources} />}
        {item.time && <span className="ul-time">{item.time}</span>}
      </div>
    </div>
  );
});

export function ChatItems({ items, insert, scrollDown }) {
  return items.map((item) => <ChatItem key={item.id} item={item} insert={insert} scrollDown={scrollDown} />);
}
