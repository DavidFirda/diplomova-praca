import { marked } from "marked";
import DOMPurify from "dompurify";
import { getLang, tr } from "./i18n";
import { go } from "./nav";
import { COURSE_URL } from "./config";

export function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (m) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}

export function timeLabel(when) {
  const d = when ? new Date(when) : new Date();
  return d.toLocaleTimeString(getLang() === "sk" ? "sk-SK" : "en-GB", { hour: "2-digit", minute: "2-digit" });
}

function fallbackMarkdown(md) {
  const parts = String(md || "").split(/```[a-zA-Z0-9_-]*\n?/);
  return parts.map((p, i) => (i % 2 === 1)
    ? `<pre><code>${esc(p.replace(/\n$/, ""))}</code></pre>`
    : esc(p).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .split(/\n{2,}/).map((x) => x.trim() ? `<p>${x.replace(/\n/g, "<br>")}</p>` : "").join("")).join("");
}

export function toHtml(md) {
  let html;
  try {
    html = marked.parse(String(md || ""), { breaks: true, gfm: true });
  } catch (e) {
    html = fallbackMarkdown(md);
  }
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ["p", "br", "strong", "em", "b", "i", "code", "pre", "ul", "ol", "li", "a",
                   "blockquote", "h3", "h4", "h5", "table", "thead", "tbody", "tr", "th", "td", "hr", "sup", "span"],
    ALLOWED_ATTR: ["href", "title", "class"],
  });
}

export function linkAllowed(href) {
  return typeof href === "string" && href.startsWith("/") && !href.startsWith("//");
}

// Kam vedie zdroj: sprístupnený materiál sa otvorí na novej karte (/api/materials/<id>/view,
// pri PDF rovno na strane), inak stránka predmetu.
export function sourceHref(src) {
  return src && linkAllowed(src.link) ? src.link : COURSE_URL;
}

export function sourceHint(src) {
  return src && linkAllowed(src.link)
    ? tr("ai.citeOpen", "Otvoriť materiál na novej karte")
    : tr("ai.citeCourse", "Materiál nie je sprístupnený – otvorí sa stránka predmetu");
}

function markCitations(root, sources) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement && n.parentElement.closest("pre, code, a")) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const nodes = [];
  while (walker.nextNode()) if (/\[\d{1,2}\]/.test(walker.currentNode.nodeValue)) nodes.push(walker.currentNode);
  nodes.forEach((node) => {
    const frag = document.createDocumentFragment();
    node.nodeValue.split(/(\[\d{1,2}\])/).forEach((part) => {
      const m = part.match(/^\[(\d{1,2})\]$/);
      if (!m) { frag.appendChild(document.createTextNode(part)); return; }
      const src = (sources || []).find((s) => s.rank === Number(m[1]));
      if (!src) {   // číslo bez zdroja (model si ho vymyslel) - len značka, bez odkazu
        const sup = document.createElement("sup");
        sup.className = "ai-cite";
        sup.textContent = m[1];
        frag.appendChild(sup);
        return;
      }
      const a = document.createElement("a");
      a.className = "ai-cite ai-cite--link";
      a.textContent = m[1];
      a.href = sourceHref(src);
      a.target = "_blank";
      a.rel = "noopener";
      a.title = `${src.label} – ${sourceHint(src)}`;
      frag.appendChild(a);
    });
    node.parentNode.replaceChild(frag, node);
  });
}

export function renderMessageHtml(md, sources) {
  const box = document.createElement("div");
  box.innerHTML = toHtml(md);
  box.querySelectorAll("a").forEach((a) => {
    const href = a.getAttribute("href");
    if (!linkAllowed(href)) { a.replaceWith(document.createTextNode(a.textContent)); return; }
    a.removeAttribute("target");
  });
  markCitations(box, sources);
  return box.innerHTML;
}

export async function stream(body, handlers) {
  const h = handlers || {};
  let res;
  try {
    res = await fetch("/api/assistant/stream", {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json", "Accept": "text/event-stream" },
      body: JSON.stringify({ ...body, lang: getLang() }),
    });
  } catch (e) {
    if (h.onError) h.onError({ error: tr("ai.netError", "Spojenie so serverom zlyhalo.") });
    return;
  }
  if (res.status === 401) { go("/login"); return; }
  const ctype = res.headers.get("Content-Type") || "";
  if (!res.ok || !ctype.includes("text/event-stream")) {
    let data = {};
    try { data = await res.json(); } catch (e) {}
    if (h.onError) h.onError({ status: res.status, ...data, error: data.error || tr("ai.error", "Asistent teraz neodpovedá.") });
    return;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let finished = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n\n")) !== -1) {
        const raw = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        let event = "message";
        let data = "";
        raw.split("\n").forEach((line) => {
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) data += line.slice(5).trim();
        });
        let payload = {};
        try { payload = data ? JSON.parse(data) : {}; } catch (e) { continue; }
        if (event === "done" || event === "error") finished = true;
        if (event === "error") { if (h.onError) h.onError(payload); }
        else if (h.onEvent) h.onEvent(event, payload);
      }
    }
  } catch (e) {}
  if (!finished && h.onError) h.onError({ error: tr("ai.interrupted", "Odpoveď sa prerušila. Skús to znova."), interrupted: true });
}

export async function history(params) {
  const q = new URLSearchParams({ ...params, lang: getLang() });
  try {
    const r = await fetch(`/api/assistant/history?${q}`, { credentials: "include" });
    if (!r.ok) return [];
    const d = await r.json();
    return d.messages || [];
  } catch (e) {
    return [];
  }
}

export async function logInsert(messageId, code, target, how) {
  try {
    await fetch("/api/assistant/insert", {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message_id: messageId, code, target, how }),
    });
  } catch (e) {}
}

export function ask(chat, body, opts) {
  const o = opts || {};
  if (o.showUser !== false && o.userText) chat.user(o.userText);
  const m = chat.assistant();
  m.status(body.mode === "dashboard" ? "writing" : "searching");
  return new Promise((resolve) => {
    stream(body, {
      onEvent(ev, d) {
        if (ev === "meta") { if (o.onMeta) o.onMeta(d); }
        else if (ev === "status") m.status(d.state);
        else if (ev === "sources") m.sources(d.sources);
        else if (ev === "delta") m.append(d.text);
        else if (ev === "replace") m.set(d.text);
        else if (ev === "done") {
          m.finish({ messageId: d.message_id, allowInsert: d.allow_insert });
          if (o.onDone) o.onDone(d);
          resolve({ ok: true, data: d });
        }
      },
      onError(d) {
        m.error(d.error || tr("ai.error", "Asistent teraz neodpovedá."));
        m.finish({ withTime: false });
        if (o.onError) o.onError(d);
        resolve({ ok: false, data: d });
      },
    });
  });
}
