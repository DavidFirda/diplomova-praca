import { useEffect, useImperativeHandle, useRef } from "react";

function SceneSvg() {
  return (
    <svg className="auth-scene" viewBox="0 0 400 480" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <path className="sc-blob sc-blob--1" d="M-60 150 C 10 60, 150 70, 185 150 S 130 300, 20 285 S -130 235, -60 150Z" />
      <path className="sc-blob sc-blob--2" d="M290 60 C 370 10, 470 70, 445 165 S 330 240, 295 175 S 230 95, 290 60Z" />
      <circle className="sc-blob sc-blob--3" cx="345" cy="330" r="62" />
      <g className="sc-syms">
        <text className="sc-sym" x="40" y="470" style={{ "--t": "13s", "--d": "0s" }}>{"{ }"}</text>
        <text className="sc-sym" x="300" y="470" style={{ "--t": "11s", "--d": "2.4s" }}>{">>>"}</text>
        <text className="sc-sym" x="175" y="470" style={{ "--t": "15s", "--d": "5s" }}>#</text>
        <text className="sc-sym" x="95" y="470" style={{ "--t": "12s", "--d": "7.2s" }}>( )</text>
        <text className="sc-sym" x="355" y="470" style={{ "--t": "14s", "--d": "8.6s" }}>def</text>
        <text className="sc-sym" x="240" y="470" style={{ "--t": "12.5s", "--d": "10.4s" }}>[ ]</text>
        <circle className="sc-bubble" cx="140" cy="470" r="5" style={{ "--t": "10s", "--d": "1.2s" }} />
        <circle className="sc-bubble" cx="268" cy="470" r="3.5" style={{ "--t": "9s", "--d": "4.1s" }} />
        <circle className="sc-bubble" cx="62" cy="470" r="4" style={{ "--t": "11s", "--d": "6.4s" }} />
        <circle className="sc-bubble" cx="330" cy="470" r="6" style={{ "--t": "12s", "--d": "9.5s" }} />
      </g>
      <g className="sc-wave sc-wave--back">
        <path d="M0 418 Q50 398 100 418 T200 418 T300 418 T400 418 T500 418 T600 418 T700 418 T800 418 V480 H0Z" />
      </g>
    </svg>
  );
}

function FrontSvg() {
  return (
    <svg className="auth-front" viewBox="0 0 400 40" preserveAspectRatio="none" aria-hidden="true">
      <g className="sc-wave sc-wave--front">
        <path d="M0 16 Q50 4 100 16 T200 16 T300 16 T400 16 T500 16 T600 16 T700 16 T800 16 V40 H0Z" />
      </g>
    </svg>
  );
}

let eyeSeq = 0;

function Eye({ cx, cy, r, gx, gy, pr, lid }) {
  const idRef = useRef(null);
  if (!idRef.current) idRef.current = "bd-eye-" + (++eyeSeq);
  const id = idRef.current;
  const lw = Math.max(2.4, r * 0.2).toFixed(1);
  return (
    <g className="eyeball">
      <clipPath id={id}><circle cx={cx} cy={cy} r={r} /></clipPath>
      <circle cx={cx} cy={cy} r={r} fill="#fff" />
      <g className="eye" data-cx={gx} data-cy={gy} data-r={pr}>
        <circle cx={cx} cy={cy} r={pr} fill="#2b2b33" />
        <circle cx={cx + pr * 0.38} cy={cy - pr * 0.4} r={Math.max(1.6, pr * 0.32)} fill="#fff" />
      </g>
      <g clipPath={`url(#${id})`}>
        <g className="lid" style={{ "--up": `${-(r + 2)}px`, "--half": `${(-r * 0.12).toFixed(1)}px`, "--down": `${r + 1}px` }}>
          <rect x={cx - r - 1} y={cy - 2 * r - 2} width={2 * r + 2} height={2 * r + 2} fill={lid} />
          <rect x={cx - r - 1} y={cy - 2.6} width={2 * r + 2} height="2.6" fill="#000" opacity=".18" />
        </g>
      </g>
      <circle cx={cx} cy={cy} r={r - 0.6} fill="none" stroke="#000" strokeOpacity=".07" strokeWidth="1.2" />
      <path
        className="eye-closed"
        d={`M${cx - r * 0.62} ${cy + r * 0.05} Q${cx} ${cy + r * 0.62} ${cx + r * 0.62} ${cy + r * 0.05}`}
        fill="none" stroke="#2b2b33" strokeWidth={lw} strokeLinecap="round"
      />
    </g>
  );
}

const FLUFF = (() => {
  const circles = [<circle key="c" cx="86" cy="228" r="46" />];
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 - Math.PI / 2;
    const rr = 15 + (i % 2) * 2.5;
    circles.push(<circle key={i} cx={(86 + Math.cos(a) * 44).toFixed(1)} cy={(228 + Math.sin(a) * 42).toFixed(1)} r={rr} />);
  }
  return circles;
})();

function BuddiesSvg() {
  return (
    <svg viewBox="0 0 320 400" preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      <defs>
        <linearGradient id="bdg-pink" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fbcbdf" /><stop offset="1" stopColor="#f19bbf" /></linearGradient>
        <linearGradient id="bdg-red" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f4789f" /><stop offset="1" stopColor="#df3f7b" /></linearGradient>
        <linearGradient id="bdg-redleg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#ef5e90" /><stop offset="1" stopColor="#d43873" /></linearGradient>
        <linearGradient id="bdg-teal" gradientUnits="userSpaceOnUse" x1="40" y1="180" x2="130" y2="280"><stop offset="0" stopColor="#a6e9e4" /><stop offset="1" stopColor="#5cc1ba" /></linearGradient>
        <linearGradient id="bdg-blue" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#6ab9ff" /><stop offset="1" stopColor="#2a84e4" /></linearGradient>
      </defs>

      <g className="bd bd--ghost"><g className="bd__enter"><g className="bd__bob">
        <path className="bd__body" d="M136 132 a77 77 0 0 1 154 0 V400 H136 Z" fill="url(#bdg-pink)" />
        <ellipse cx="168" cy="104" rx="20" ry="9" fill="#fff" opacity=".35" transform="rotate(-38 168 104)" />
        <g className="bd__head">
          <Eye cx={204} cy={192} r={31} gx={204} gy={192} pr={13} lid="#f6b3d0" />
          <ellipse className="blush" cx="170" cy="236" rx="11" ry="6" fill="#ef6f9e" opacity=".35" />
          <g className="mouth" data-cx="252" data-cy="240" data-r="4">
            <ellipse cx="252" cy="240" rx="10" ry="12" fill="#b85c78" />
            <rect x="245.5" y="230" width="6" height="6.5" rx="2" fill="#fff" />
            <rect x="252.5" y="230" width="6" height="6.5" rx="2" fill="#fff" />
          </g>
        </g>
      </g></g></g>

      <g className="bd bd--tall"><g className="bd__enter"><g className="bd__bob">
        <rect className="leg leg--l" x="80" y="95" width="16" height="305" rx="8" fill="url(#bdg-redleg)" />
        <rect className="leg leg--r" x="102" y="95" width="16" height="305" rx="8" fill="url(#bdg-redleg)" />
        <g className="bd__head">
          <g className="mouth-closed">
            <rect x="20" y="69" width="126" height="46" rx="20" fill="url(#bdg-red)" />
            <rect x="30" y="74" width="40" height="7" rx="3.5" fill="#fff" opacity=".3" />
            <rect className="mouth" data-cx="120" data-cy="74" data-r="4" x="108" y="83" width="24" height="11" rx="5.5" fill="#fff" />
          </g>
          <g className="mouth-open">
            <rect x="22" y="65" width="130" height="46" rx="23" fill="url(#bdg-red)" />
            <rect x="32" y="75" width="110" height="26" rx="8" fill="#fff" />
            <g stroke="#e84c86" strokeWidth="2">
              <line x1="48" y1="75" x2="48" y2="101" /><line x1="64" y1="75" x2="64" y2="101" />
              <line x1="80" y1="75" x2="80" y2="101" /><line x1="96" y1="75" x2="96" y2="101" />
              <line x1="112" y1="75" x2="112" y2="101" /><line x1="128" y1="75" x2="128" y2="101" />
              <line x1="32" y1="88" x2="142" y2="88" />
            </g>
          </g>
          <Eye cx={76} cy={61} r={15} gx={76} gy={46} pr={6.5} lid="#ea5f8f" />
          <Eye cx={104} cy={61} r={15} gx={104} gy={46} pr={6.5} lid="#ea5f8f" />
        </g>
      </g></g></g>

      <g className="bd bd--fluff"><g className="bd__enter"><g className="bd__bob">
        <rect className="leg leg--l" x="66" y="262" width="14" height="138" rx="7" fill="#6fcdc6" />
        <rect className="leg leg--r" x="96" y="262" width="14" height="138" rx="7" fill="#5fc3bc" />
        <g className="bd__head">
          <g fill="url(#bdg-teal)">{FLUFF}</g>
          <ellipse cx="62" cy="196" rx="9" ry="5" fill="#fff" opacity=".35" transform="rotate(-30 62 196)" />
          <Eye cx={72} cy={222} r={14.5} gx={72} gy={222} pr={6.5} lid="#86d6cf" />
          <Eye cx={100} cy={222} r={14.5} gx={100} gy={222} pr={6.5} lid="#86d6cf" />
          <ellipse className="blush" cx="56" cy="244" rx="8" ry="4.5" fill="#2f9f97" opacity=".3" />
          <ellipse className="blush" cx="117" cy="244" rx="8" ry="4.5" fill="#2f9f97" opacity=".3" />
          <ellipse className="mouth mouth-fluff-small" data-cx="87" data-cy="248" data-r="3" cx="87" cy="248" rx="8" ry="6" fill="#2a7f79" />
          <rect className="mouth-fluff-dash" x="70" y="243" width="34" height="10" rx="5" fill="#2a7f79" />
        </g>
      </g></g></g>

      <g className="bd bd--blue"><g className="bd__enter"><g className="bd__bob">
        <rect className="leg leg--l" x="142" y="322" width="14" height="78" rx="7" fill="#3a95ef" />
        <rect className="leg leg--r" x="172" y="322" width="14" height="78" rx="7" fill="#2f86e0" />
        <g className="bd__head">
          <circle cx="163" cy="292" r="44" fill="url(#bdg-blue)" />
          <ellipse cx="141" cy="263" rx="11" ry="6" fill="#fff" opacity=".35" transform="rotate(-35 141 263)" />
          <Eye cx={150} cy={282} r={14} gx={150} gy={282} pr={6} lid="#4ea2f6" />
          <Eye cx={176} cy={282} r={14} gx={176} gy={282} pr={6} lid="#4ea2f6" />
          <ellipse className="blush" cx="136" cy="304" rx="7" ry="4" fill="#ff8fb6" opacity=".45" />
          <ellipse className="blush" cx="191" cy="304" rx="7" ry="4" fill="#ff8fb6" opacity=".45" />
          <ellipse className="mouth mouth-blue-small" data-cx="164" data-cy="308" data-r="3" cx="164" cy="308" rx="7" ry="5.5" fill="#0a4a8f" />
          <g className="mouth-blue-open">
            <ellipse cx="164" cy="311" rx="10" ry="11" fill="#0a4a8f" />
            <rect x="158.5" y="302" width="5" height="5.5" rx="1.8" fill="#fff" />
            <rect x="165.5" y="302" width="5" height="5.5" rx="1.8" fill="#fff" />
          </g>
        </g>
      </g></g></g>
    </svg>
  );
}

const STATES = ["buddies-away", "buddies-looking", "buddies-watch", "buddies-sad", "buddies-cheer"];

function isPw(el) {
  return !!el && el.tagName === "INPUT" &&
    (el.type === "password" || el.type === "text") &&
    (el.id === "password" || el.id === "new_password" || el.id === "new_password_confirm" ||
     el.getAttribute("autocomplete") === "current-password" ||
     el.getAttribute("autocomplete") === "new-password");
}

function isField(el) {
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA") && !!el.closest(".auth-panel") && !isPw(el);
}

export default function AuthHero({ right = false, title, subtitle, error, ref }) {
  const heroRef = useRef(null);
  const mountRef = useRef(null);
  const ctl = useRef({ peek() {}, sad() {}, cheer() {} });

  useImperativeHandle(ref, () => ({
    peek: (show) => ctl.current.peek(show),
    cheer: () => ctl.current.cheer(),
  }), []);

  useEffect(() => {
    const hero = heroRef.current;
    const mount = mountRef.current;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const svg = mount.querySelector("svg");
    const buddies = [].slice.call(mount.querySelectorAll(".bd"));
    const movers = [].slice.call(mount.querySelectorAll(".eye, .mouth"));
    const dirToForm = right ? -1 : 1;
    const timers = [];
    const intervals = [];
    let alive = true;
    let state = "idle";
    let lastPointer = 0;
    let tempTimer = null;
    let lastHop = 0;

    const later = (fn, ms) => { const id = setTimeout(() => { if (alive) fn(); }, ms); timers.push(id); return id; };

    function moveTo(el, ox, oy) {
      el.setAttribute("transform", "translate(" + ox.toFixed(1) + "," + oy.toFixed(1) + ")");
    }
    function follow(clientX, clientY) {
      if (state !== "idle") return;
      const r = svg.getBoundingClientRect();
      if (!r.width) return;
      const vb = svg.viewBox.baseVal;
      const sx = vb.width / r.width;
      const sy = vb.height / r.height;
      const mx = (clientX - r.left) * sx;
      const my = (clientY - r.top) * sy;
      movers.forEach((el) => {
        const ex = +el.dataset.cx;
        const ey = +el.dataset.cy;
        const mo = +el.dataset.r;
        const dx = mx - ex;
        const dy = my - ey;
        const d = Math.hypot(dx, dy) || 1;
        moveTo(el, dx / d * Math.min(mo, d), dy / d * Math.min(mo, d));
      });
    }
    function setGaze(sx, sy) {
      movers.forEach((el) => {
        const mo = +el.dataset.r;
        moveTo(el, dirToForm * sx * mo, (sy || 0) * mo);
      });
    }
    function apply(next) {
      state = next;
      STATES.forEach((c) => hero.classList.remove(c));
      if (next === "away") { hero.classList.add("buddies-away"); setGaze(-1, 0.15); }
      else if (next === "looking") { hero.classList.add("buddies-looking"); setGaze(1, -0.45); }
      else if (next === "watch") { hero.classList.add("buddies-watch"); setGaze(0.9, 0.35); }
      else if (next === "sad") { hero.classList.add("buddies-sad"); setGaze(0.2, 0.9); }
      else if (next === "cheer") { hero.classList.add("buddies-cheer"); setGaze(0, -0.5); }
      else setGaze(0, 0);
    }
    function settle() {
      const a = document.activeElement;
      if (isPw(a)) apply(a.type === "password" ? "away" : "looking");
      else if (isField(a)) apply("watch");
      else apply("idle");
    }
    function temporary(next, ms) {
      clearTimeout(tempTimer);
      apply(next);
      tempTimer = later(settle, ms);
    }
    function once(el, cls, ms) {
      el.classList.remove(cls);
      void el.getBoundingClientRect();
      el.classList.add(cls);
      later(() => el.classList.remove(cls), ms);
    }
    const hop = (b) => { if (!reduce) once(b, "is-hop", 340); };
    const jump = (b) => { if (!reduce) once(b, "is-jump", 700); };
    const blink = (b) => once(b, "is-blink", 200);

    const onPointerMove = (e) => {
      if (e.pointerType === "mouse") { lastPointer = Date.now(); follow(e.clientX, e.clientY); }
    };
    const onFocusIn = (e) => {
      const el = e.target;
      if (isPw(el)) { clearTimeout(tempTimer); apply(el.type === "password" ? "away" : "looking"); }
      else if (isField(el)) { clearTimeout(tempTimer); apply("watch"); }
    };
    const onInput = (e) => {
      const el = e.target;
      if (isPw(el)) { apply(el.type === "password" ? "away" : "looking"); return; }
      if (!isField(el)) return;
      if (state !== "watch") apply("watch");
      const now = Date.now();
      if (now - lastHop > 140) {
        lastHop = now;
        hop(buddies[Math.floor(Math.random() * buddies.length)]);
      }
    };
    const onFocusOut = (e) => {
      if (!isPw(e.target) && !isField(e.target)) return;
      later(() => { if (state !== "sad" && state !== "cheer") settle(); }, 0);
    };
    const clickHandlers = buddies.map((b) => {
      const h = () => jump(b);
      b.addEventListener("click", h);
      return h;
    });

    document.addEventListener("pointermove", onPointerMove);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("input", onInput);
    document.addEventListener("focusout", onFocusOut);

    if (!reduce) {
      buddies.forEach((b, i) => {
        const loop = () => {
          later(() => {
            if (state !== "away") {
              blink(b);
              if (Math.random() < 0.25) later(() => blink(b), 260);
            }
            loop();
          }, 2200 + Math.random() * 3800 + i * 300);
        };
        loop();
      });
      intervals.push(setInterval(() => {
        if (state !== "idle" || Date.now() - lastPointer < 4000) return;
        setGaze((Math.random() * 2 - 1) * dirToForm, Math.random() * 1.2 - 0.6);
      }, 2600));
    }

    ctl.current = {
      peek(show) { apply(show ? "looking" : (isPw(document.activeElement) ? "away" : "idle")); },
      sad() { temporary("sad", 1800); },
      cheer() {
        temporary("cheer", 2000);
        buddies.forEach((b, i) => later(() => jump(b), i * 90));
      },
    };

    return () => {
      alive = false;
      timers.forEach(clearTimeout);
      intervals.forEach(clearInterval);
      buddies.forEach((b, i) => b.removeEventListener("click", clickHandlers[i]));
      document.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("input", onInput);
      document.removeEventListener("focusout", onFocusOut);
      ctl.current = { peek() {}, sad() {}, cheer() {} };
    };
  }, [right]);

  useEffect(() => {
    if (error) ctl.current.sad();
  }, [error]);

  return (
    <div className={"auth-hero" + (right ? " auth-hero--right" : "")} ref={heroRef}>
      <SceneSvg />
      <div className="auth-hero__head">
        <h2 className="auth-hero__title">{title}</h2>
        <p className="auth-hero__subtitle">{subtitle}</p>
      </div>
      <div className="auth-buddies" id="buddies-mount" ref={mountRef}>
        <BuddiesSvg />
      </div>
      <FrontSvg />
    </div>
  );
}
