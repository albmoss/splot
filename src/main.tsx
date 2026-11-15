import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { flushDraft } from "./lib/notes.ts";
import { App } from "./ui/App.tsx";
import "./styles.css";

const UPDATE_CHECK_MS = 60 * 60_000;

const updateApp = registerSW({
  immediate: true,
  onNeedRefresh() {
    const apply = () => {
      if (document.visibilityState !== "hidden") return;
      document.removeEventListener("visibilitychange", apply);
      void flushDraft().finally(() => updateApp(true));
    };
    document.addEventListener("visibilitychange", apply);
    apply();
  },
  onRegisteredSW(_url, registration) {
    if (!registration) return;
    setInterval(() => {
      if (navigator.onLine) void registration.update();
    }, UPDATE_CHECK_MS);
  },
});
void navigator.storage?.persist?.();

const viewport = window.visualViewport;
if (viewport) {
  const fit = () => {
    document.documentElement.style.setProperty("--viewport-height", `${Math.round(viewport.height * viewport.scale)}px`);
    if (viewport.scale === 1 && viewport.offsetTop > 0) window.scrollTo(0, 0);
  };
  viewport.addEventListener("resize", fit);
  fit();
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
