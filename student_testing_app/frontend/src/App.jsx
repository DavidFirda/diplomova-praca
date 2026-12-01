import { useEffect, useLayoutEffect, useMemo } from "react";
import { Outlet, ScrollRestoration, useLocation, useNavigate } from "react-router";
import { PAGE_PATHS } from "./lib/nav";
import { resetDashboard } from "./lib/session";
import { restartMotion } from "./lib/motion";

export default function App() {
  const location = useLocation();
  const navigate = useNavigate();

  useMemo(() => resetDashboard(), [location.key]);

  useLayoutEffect(() => {
    restartMotion();
  }, [location.key]);

  useEffect(() => {
    function onClick(e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest ? e.target.closest("a[href]") : null;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || !PAGE_PATHS.has(url.pathname)) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search && url.hash) return;
      e.preventDefault();
      navigate(url.pathname + url.search + url.hash, { viewTransition: true });
    }
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [navigate]);

  return (
    <>
      <Outlet key={location.pathname + location.search} />
      <ScrollRestoration />
    </>
  );
}
