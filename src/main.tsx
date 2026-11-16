import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { initPwa } from "./lib/pwa.ts";
import { App } from "./ui/App.tsx";
import "./styles.css";

initPwa();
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
