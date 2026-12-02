import { useSyncExternalStore } from "react";
import { registerSW } from "virtual:pwa-register";
import { flushDraft } from "./notes.ts";

const UPDATE_CHECK_MS = 60 * 60_000;
const LAUNCH_WINDOW_MS = 6_000;

interface PwaUpdateState {
  ready: boolean;
  applying: boolean;
}

let snapshot: PwaUpdateState = { ready: false, applying: false };
let registration: ServiceWorkerRegistration | null = null;
let applyFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
let initialized = false;
const listeners = new Set<() => void>();

function setState(patch: Partial<PwaUpdateState>) {
  const ready = patch.ready ?? snapshot.ready;
  const applying = patch.applying ?? snapshot.applying;
  if (ready === snapshot.ready && applying === snapshot.applying) return;
  snapshot = { ready, applying };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePwaUpdate(): PwaUpdateState {
  return useSyncExternalStore(subscribe, () => snapshot);
}

const IS_DEMO = import.meta.env.MODE === "demo" || import.meta.env.VITE_DEMO === "1";

export function initPwa() {
  if (IS_DEMO || initialized) return;
  initialized = true;
  applyFn = registerSW({
    immediate: true,
    onNeedRefresh() {
      setState({ ready: true });
      if (performance.now() < LAUNCH_WINDOW_MS && !document.activeElement?.closest("input, textarea, [contenteditable='true']")) {
        void applyPwaUpdate();
        return;
      }
      const applyOnHide = () => {
        if (document.visibilityState !== "hidden") return;
        document.removeEventListener("visibilitychange", applyOnHide);
        void applyPwaUpdate();
      };
      document.addEventListener("visibilitychange", applyOnHide);
      applyOnHide();
    },
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      registration = reg;
      if (reg.waiting) setState({ ready: true });
      setInterval(() => {
        if (navigator.onLine) void reg.update();
      }, UPDATE_CHECK_MS);
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && navigator.onLine) void reg.update();
      });
    },
  });
}

export async function checkPwaUpdate() {
  if (IS_DEMO || !navigator.onLine || !("serviceWorker" in navigator)) return;
  try {
    const reg = registration ?? (await navigator.serviceWorker.getRegistration());
    if (!reg) return;
    registration = reg;
    await reg.update();
    if (reg.waiting) setState({ ready: true });
  } catch {
  }
}

export async function applyPwaUpdate() {
  if (snapshot.applying || !applyFn) return;
  setState({ applying: true });
  try {
    await flushDraft();
    await applyFn(true);
  } finally {
    setState({ applying: false });
  }
}
