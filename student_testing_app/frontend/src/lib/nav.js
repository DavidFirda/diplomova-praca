export const PAGE_PATHS = new Set([
  "/", "/login", "/register", "/forgot-password", "/reset-password", "/change-password",
  "/dashboard", "/profile", "/predtest", "/hlavnytest", "/analyza", "/feedback", "/feedback-form",
  "/feedback-visualization", "/algorithm-comparison", "/admin-users", "/admin-feedback", "/cvicenia",
  "/cvicenie", "/admin-exercises", "/admin-tests", "/admin-user-exercises", "/ulohy", "/admin-user-ulohy",
  "/admin-user-tests", "/admin-assistant", "/admin-materials", "/materialy",
]);

let router = null;

export function setRouter(r) {
  router = r;
}

export function go(to, options) {
  if (router) router.navigate(to, { viewTransition: true, ...(options || {}) });
  else window.location.href = to;
}

let activeTransition = null;

if (typeof document !== "undefined" && document.startViewTransition) {
  const start = document.startViewTransition.bind(document);
  document.startViewTransition = (arg) => {
    const transition = start(arg);
    activeTransition = transition;
    transition.finished.finally(() => {
      if (activeTransition === transition) activeTransition = null;
    });
    return transition;
  };
}

export function afterTransition(fn) {
  if (activeTransition) activeTransition.finished.finally(fn);
  else requestAnimationFrame(fn);
}
