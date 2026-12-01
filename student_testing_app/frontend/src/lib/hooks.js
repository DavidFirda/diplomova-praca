import { useEffect } from "react";
import { accessGranted } from "./session";
import { go } from "./nav";
import { useI18n } from "./i18n";

// Titulok karty prehliadača: kľúč prekladu (napr. "title.stats"), prepne sa spolu s jazykom.
export function useTitle(key) {
  const { t, lang } = useI18n();
  useEffect(() => {
    document.title = t(key);
  }, [key, lang]);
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
