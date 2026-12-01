import { go } from "./nav";

const TAB_KEY = "adaptpy_tab_session";

let dashPromise = null;
let authCache;
let shellCache = null;

export function getCachedAuth() {
  return authCache;
}

export function setCachedAuth(student) {
  authCache = student;
}

export function getCachedShell() {
  return shellCache;
}

export function setCachedShell(data) {
  shellCache = data;
}

export function resetDashboard() {
  dashPromise = null;
}

export function getDashboard() {
  if (!dashPromise) {
    dashPromise = fetch("/api/auth/dashboard", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : (r.status === 401 ? { _unauth: true } : null)))
      .catch(() => null);
  }
  return dashPromise;
}

export function markTabSession() {
  try { sessionStorage.setItem(TAB_KEY, "1"); } catch (e) {}
}

export async function sessionGuard() {
  let loggedIn = false;
  try {
    const dash = await getDashboard();
    loggedIn = !!(dash && !dash._unauth);
  } catch (e) {
    loggedIn = false;
  }
  const hasTabMark = (() => { try { return sessionStorage.getItem(TAB_KEY) === "1"; } catch (e) { return false; } })();
  if (!loggedIn) return false;
  if (!hasTabMark) {
    try { await fetch("/api/auth/logout", { method: "POST", credentials: "include" }); } catch (e) {}
    try { localStorage.removeItem("student_id"); } catch (e) {}
    go("/login");
    return false;
  }
  return true;
}

export async function logout() {
  try { await fetch("/api/auth/logout", { method: "POST", credentials: "include" }); } catch (e) {}
  localStorage.removeItem("student_id");
  resetDashboard();
  authCache = null;
  shellCache = null;
  go("/");
}

export function accessGranted() {
  try { return sessionStorage.getItem("access_granted") === "true"; } catch (e) { return false; }
}

export function grantAccess() {
  try { sessionStorage.setItem("access_granted", "true"); } catch (e) {}
}
