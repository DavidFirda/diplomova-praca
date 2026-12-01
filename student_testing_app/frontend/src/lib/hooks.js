import { useEffect } from "react";
import { accessGranted } from "./session";
import { go } from "./nav";

export function useTitle(title) {
  useEffect(() => {
    document.title = title;
  }, [title]);
}

export function useAccessCheck() {
  useEffect(() => {
    if (!accessGranted()) go("/");
  }, []);
}

export function useLegacyStylesheet() {
  useEffect(() => {
    const main = document.getElementById("main-css");
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "/css/legacy.css";
    document.head.appendChild(link);
    if (main) main.disabled = true;
    return () => {
      link.remove();
      if (main) main.disabled = false;
    };
  }, []);
}

export function useAdminGuard(onReady) {
  useEffect(() => {
    (async () => {
      try {
        const r = await fetch("/api/admin/me", { credentials: "include" });
        const d = await r.json();
        if (!d.is_admin) { go("/dashboard"); return; }
      } catch (e) {
        go("/dashboard");
        return;
      }
      onReady();
    })();
  }, []);
}
