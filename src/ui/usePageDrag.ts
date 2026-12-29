import { useEffect, useRef } from "react";

type Move = (from: string, to: string, after: boolean) => void;

export function usePageDrag(move?: Move) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(move);
  latest.current = move;
  useEffect(() => {
    const list = ref.current!;
    let cancel: (() => void) | undefined;
    function start(event: PointerEvent) {
      const button = (event.target as Element).closest<HTMLElement>(".row, .page-grip");
      const source = button?.closest<HTMLElement>("[data-page-id]");
      if (!button || !source || !latest.current || !event.isPrimary || event.button !== 0) return;
      cancel?.();
      const { pointerId, clientX: x, clientY: y } = event;
      const isGrip = button.matches(".page-grip");
      const pins = source.closest('[data-section="pins"]');
      let active = false;
      let target: HTMLElement | null = null;
      let px = x, py = y, frame = 0;
      const scroll = list.scrollTop;
      const bounds = list.getBoundingClientRect();
      const top = list.querySelector(".list-header")!.getBoundingClientRect().bottom;
      const controller = new AbortController();
      const options = { capture: true, signal: controller.signal };
      const update = () => {
        source.style.translate = `${px - x}px ${py - y + list.scrollTop - scroll}px`;
        const hit = document.elementFromPoint(px, py)?.closest<HTMLElement>("[data-page-id]");
        if (target) delete target.dataset.insert;
        target = hit && hit !== source && list.contains(hit) && hit.closest('[data-section="pins"]') === pins ? hit : null;
        if (target) {
          const rect = target.getBoundingClientRect();
          const after = target.dataset.paired ? px > rect.left + rect.width / 2 : py > rect.top + rect.height / 2;
          target.dataset.insert = after ? "after" : "before";
        }
      };
      const tick = () => {
        if (!source.isConnected) return finish();
        const dy = py < top + 32 ? -8 : py > bounds.bottom - 34 ? 8 : 0;
        if (dy && px >= bounds.left && px <= bounds.right) {
          list.scrollTop += dy;
          update();
        }
        frame = requestAnimationFrame(tick);
      };
      const timer = window.setTimeout(() => {
        if (!source.isConnected || list.scrollTop !== scroll) return finish();
        button.setPointerCapture(pointerId);
        source.dataset.lifted = "";
        active = true;
        frame = requestAnimationFrame(tick);
      }, isGrip ? 0 : 350);
      const finish = () => {
        clearTimeout(timer);
        cancelAnimationFrame(frame);
        controller.abort();
        if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
        delete source.dataset.lifted;
        source.style.translate = "";
        if (target) delete target.dataset.insert;
        cancel = undefined;
      };
      cancel = finish;
      window.addEventListener("pointermove", e => {
        if (e.pointerId !== pointerId) return;
        px = e.clientX;
        py = e.clientY;
        if (!active) {
          if (Math.hypot(px - x, py - y) > 6) finish();
          return;
        }
        e.stopPropagation();
        update();
      }, options);
      window.addEventListener("pointerup", e => {
        if (e.pointerId !== pointerId) return;
        const to = target?.dataset.pageId;
        const after = target?.dataset.insert === "after";
        finish();
        if (!active) return;
        const swallow = (click: MouseEvent) => { click.preventDefault(); click.stopPropagation(); };
        window.addEventListener("click", swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", swallow, true), 0);
        if (to) latest.current?.(source.dataset.pageId!, to, after);
        else if (!isGrip && Math.hypot(px - x, py - y) < 6)
          button.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: x, clientY: y }));
      }, options);
      window.addEventListener("touchmove", e => { if (active && e.cancelable) e.preventDefault(); }, { ...options, passive: false });
      window.addEventListener("contextmenu", e => {
        if (active && event.pointerType === "touch") { e.preventDefault(); e.stopPropagation(); }
      }, options);
      window.addEventListener("pointercancel", finish, options);
      window.addEventListener("blur", finish, { signal: controller.signal });
      window.addEventListener("keydown", e => { if (e.key === "Escape") finish(); }, options);
    }
    list.addEventListener("pointerdown", start);
    return () => { cancel?.(); list.removeEventListener("pointerdown", start); };
  }, []);
  return ref;
}
