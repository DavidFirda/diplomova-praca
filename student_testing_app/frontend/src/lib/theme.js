const THEME_KEY = "adeptpy_theme";

let current = (() => {
  try {
    return localStorage.getItem(THEME_KEY) ||
      (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  } catch (e) {
    return "light";
  }
})();

export function applyTheme() {
  document.documentElement.setAttribute("data-theme", current);
}

export function toggleTheme() {
  current = current === "dark" ? "light" : "dark";
  try { localStorage.setItem(THEME_KEY, current); } catch (e) {}
  applyTheme();
}

export function toggleThemeAnimated(btn) {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!document.startViewTransition || reduce || !btn) { toggleTheme(); return; }
  const r = btn.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const root = document.documentElement;
  root.classList.add("theme-vt");
  let transition;
  try {
    transition = document.startViewTransition(() => toggleTheme());
  } catch (err) {
    root.classList.remove("theme-vt");
    toggleTheme();
    return;
  }
  transition.ready.then(() => {
    root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: 520, easing: "cubic-bezier(0.22, 1, 0.36, 1)", pseudoElement: "::view-transition-new(root)" }
    );
  }).catch(() => {});
  transition.finished.finally(() => root.classList.remove("theme-vt"));
}
