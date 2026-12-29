import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { initPwa } from "./lib/pwa.ts";
import { initTrace } from "./lib/trace.ts";
import { App } from "./ui/App.tsx";
import "./styles.css";
import "./styles-workspace.css";
import "./styles-settings.css";

initPwa();
initTrace();
void navigator.storage?.persist?.();
if (!("switch" in HTMLInputElement.prototype)) document.documentElement.dataset.customSwitch = "";

const viewport = window.visualViewport;
if (viewport) {
  const floating = ".format-dock, .dock-compose, .list-footer";
  const motion = matchMedia("(prefers-reduced-motion: no-preference)");
  const root = document.documentElement.style;
  const fit = () => {
    if (viewport.scale === 1 && viewport.offsetTop > 0) window.scrollTo(0, 0);
    const height = `${Math.round(viewport.height * viewport.scale)}px`;
    const top = `${viewport.scale === 1 ? Math.round(viewport.offsetTop) : 0}px`;
    if (root.getPropertyValue("--viewport-height") === height && root.getPropertyValue("--viewport-top") === top) return;
    const moving = motion.matches ? [...document.querySelectorAll<HTMLElement>(floating)].filter((el) => el.offsetParent) : [];
    const before = moving.map((el) => el.getBoundingClientRect().top);
    root.setProperty("--viewport-height", height);
    root.setProperty("--viewport-top", top);
    moving.forEach((el, i) => {
      const delta = before[i] - el.getBoundingClientRect().top;
      if (Math.abs(delta) < 1) return;
      el.animate([{ translate: `0 ${delta}px` }, { translate: "0 0" }], { duration: 300, easing: "cubic-bezier(0.32, 0.72, 0, 1)" });
    });
    const active = document.activeElement;
    if (active instanceof HTMLElement && active.closest("dialog") && active.matches("input, textarea")) {
      const group = active.closest<HTMLElement>("form, .settings-card") ?? active;
      requestAnimationFrame(() => group.scrollIntoView({ block: "nearest", behavior: motion.matches ? "smooth" : "instant" }));
    } else if (active instanceof HTMLElement && active.isContentEditable) {
      requestAnimationFrame(() => {
        const scroller = active.closest<HTMLElement>(".note-scroll");
        const selection = getSelection();
        if (!scroller || !selection?.rangeCount) return;
        const range = selection.getRangeAt(0).getBoundingClientRect();
        const node = selection.focusNode;
        const block = node instanceof Element ? node : node?.parentElement;
        const caret = range.height ? range : block?.getBoundingClientRect();
        const limit = scroller.getBoundingClientRect().bottom - 80;
        if (caret?.height && caret.bottom > limit) scroller.scrollBy({ top: caret.bottom - limit, behavior: motion.matches ? "smooth" : "instant" });
      });
    }
  };
  viewport.addEventListener("resize", fit);
  viewport.addEventListener("scroll", fit);
  fit();
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
