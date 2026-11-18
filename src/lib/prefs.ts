import { useSyncExternalStore } from "react";

const SLIDESHOW_KEY = "notatki.slideshow";
const listeners = new Set<() => void>();

function slideshowEnabled(): boolean {
  return localStorage.getItem(SLIDESHOW_KEY) !== "off";
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === SLIDESHOW_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function setSlideshow(enabled: boolean) {
  if (enabled) localStorage.removeItem(SLIDESHOW_KEY);
  else localStorage.setItem(SLIDESHOW_KEY, "off");
  listeners.forEach((listener) => listener());
}

export function useSlideshow(): boolean {
  return useSyncExternalStore(subscribe, slideshowEnabled);
}
