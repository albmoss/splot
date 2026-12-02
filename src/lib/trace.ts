const KEY = "notatki.trace";
const MAX_EVENTS = 6000;
const FLUSH_MS = 3000;

type Event = [number, string, Record<string, unknown>?];

let session: string | null = null;
let started = 0;
let events: Event[] = [];
let dirty = false;
let timer: number | null = null;
let hud: HTMLDivElement | null = null;
let hudFrame = 0;
let state: Record<string, unknown> = {};
const lastScroll = new WeakMap<EventTarget, number>();
const listeners: [EventTarget, string, EventListener, AddEventListenerOptions][] = [];

export function traceEnabled(): boolean {
  return session !== null;
}

export function trace(type: string, data?: Record<string, unknown>) {
  if (session === null) return;
  events.push(data ? [Math.round(performance.now() - started), type, data] : [Math.round(performance.now() - started), type]);
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
  dirty = true;
  paintHud();
}

export function traceState(next: Record<string, unknown>) {
  state = next;
  trace("state", next);
}

function describe(target: EventTarget | null): string {
  if (target === document || target === window) return "document";
  if (!(target instanceof Element)) return "?";
  const el = target.closest("[class]") ?? target;
  const classes = Array.from(el.classList).slice(0, 3).join(".");
  return classes ? `${el.tagName.toLowerCase()}.${classes}` : el.tagName.toLowerCase();
}

function touchData(event: TouchEvent): Record<string, unknown> {
  const t = event.changedTouches[0];
  return {
    x: t ? Math.round(t.clientX) : null,
    y: t ? Math.round(t.clientY) : null,
    n: event.touches.length,
    on: describe(event.target),
    prevented: event.defaultPrevented,
    cancelable: event.cancelable,
  };
}

function on(target: EventTarget, type: string, fn: EventListener, options: AddEventListenerOptions = { passive: true }) {
  target.addEventListener(type, fn, options);
  listeners.push([target, type, fn, options]);
}

function stackInfo() {
  const stack = document.querySelector<HTMLElement>(".stack");
  return stack ? { sx: Math.round(stack.scrollLeft), sw: stack.scrollWidth, cw: stack.clientWidth } : null;
}

function paintHud() {
  if (!hud || hudFrame) return;
  hudFrame = requestAnimationFrame(() => {
    hudFrame = 0;
    if (!hud) return;
    const stack = stackInfo();
    hud.textContent = `REC ${events.length} · ${String(state.screen ?? "?")}${state.note ? " · note" : ""} · sx ${stack?.sx ?? "-"}/${stack ? stack.sw - stack.cw : "-"}`;
  });
}

async function flush(keepalive = false) {
  if (session === null || !dirty) return;
  dirty = false;
  const body = JSON.stringify({
    session,
    ua: navigator.userAgent,
    standalone: matchMedia("(display-mode: standalone)").matches,
    screen: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
    events,
  });
  try {
    await fetch("/api/debug/trace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      credentials: "same-origin",
      keepalive: keepalive && body.length < 60_000,
    });
  } catch {
    dirty = true;
  }
}

function install() {
  started = performance.now();
  events = [];
  for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
    on(window, type, (event) => trace(type.slice(5), touchData(event as TouchEvent)));
  }
  on(
    document,
    "scroll",
    (event) => {
      const target = event.target;
      if (!target) return;
      const now = performance.now();
      if (now - (lastScroll.get(target) ?? 0) < 40) return;
      lastScroll.set(target, now);
      const el = target === document ? document.scrollingElement : (target as Element);
      if (!el) return;
      trace("scroll", { on: describe(target), l: Math.round(el.scrollLeft), t: Math.round(el.scrollTop) });
    },
    { passive: true, capture: true },
  );
  on(
    document,
    "scrollend",
    (event) => {
      const target = event.target;
      const el = target === document ? document.scrollingElement : (target as Element | null);
      if (el) trace("scrollend", { on: describe(target), l: Math.round(el.scrollLeft), t: Math.round(el.scrollTop) });
    },
    { passive: true, capture: true },
  );
  on(document, "focusin", (event) => trace("focus", { on: describe(event.target) }));
  on(document, "focusout", (event) => trace("blur", { on: describe(event.target) }));
  on(window, "popstate", (event) => trace("popstate", { state: (event as PopStateEvent).state }));
  on(document, "visibilitychange", () => {
    trace("visibility", { state: document.visibilityState });
    if (document.visibilityState === "hidden") void flush(true);
  });
  const viewport = window.visualViewport;
  if (viewport) {
    const report = () => trace("viewport", { h: Math.round(viewport.height), top: Math.round(viewport.offsetTop) });
    on(viewport, "resize", report);
    on(viewport, "scroll", report);
  }
  hud = document.createElement("div");
  hud.className = "trace-hud";
  document.body.append(hud);
  timer = window.setInterval(() => void flush(), FLUSH_MS);
  trace("start", { w: innerWidth, h: innerHeight, ...stackInfo() });
}

function uninstall() {
  for (const [target, type, fn, options] of listeners.splice(0)) target.removeEventListener(type, fn, options);
  if (timer !== null) window.clearInterval(timer);
  timer = null;
  hud?.remove();
  hud = null;
}

const IS_DEMO = import.meta.env.MODE === "demo" || import.meta.env.VITE_DEMO === "1";

export function setTraceEnabled(enabled: boolean) {
  if (IS_DEMO) return;
  if (enabled === traceEnabled()) return;
  if (enabled) {
    localStorage.setItem(KEY, "1");
    session = new Date().toISOString().replace(/[:.]/g, "-");
    install();
    return;
  }
  localStorage.removeItem(KEY);
  trace("stop");
  dirty = true;
  void flush();
  uninstall();
  session = null;
}

export function initTrace() {
  if (IS_DEMO) return;
  if (localStorage.getItem(KEY) === "1") {
    session = new Date().toISOString().replace(/[:.]/g, "-");
    install();
  }
}
