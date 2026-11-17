import type { CSSProperties } from "react";
import { trace } from "../lib/trace.ts";

export type TransitionKind = "push" | "pop" | "list" | "mode-in" | "mode-out";

let listWaiters: (() => void)[] = [];
let current: ViewTransition | null = null;

export function listCommitted() {
  const waiters = listWaiters;
  listWaiters = [];
  for (const resolve of waiters) resolve();
}

export function nextListCommit(timeout = 600): Promise<void> {
  return new Promise((resolve) => {
    listWaiters.push(resolve);
    setTimeout(resolve, timeout);
  });
}

export function transitionActive(): boolean {
  return current !== null;
}

export function viewTransition(kind: TransitionKind, update: () => void | Promise<void>): Promise<void> {
  if (!document.startViewTransition) return Promise.resolve(update());
  const root = document.documentElement;
  root.dataset.vt = kind;
  trace("vt", { kind });
  const transition = document.startViewTransition(update);
  current = transition;
  const settle = () => {
    trace("vt-end", { kind });
    if (current !== transition) return;
    current = null;
    delete root.dataset.vt;
  };
  transition.ready.catch(() => undefined);
  transition.finished.then(settle, settle);
  return transition.updateCallbackDone;
}

export function vtName(prefix: string, key: string): CSSProperties {
  const ident = [...key].map((c) => c.codePointAt(0)!.toString(36)).join("-");
  return { "--vt": `${prefix}-${ident}` } as CSSProperties;
}
