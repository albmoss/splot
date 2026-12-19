import { useSyncExternalStore } from "react";

const MOVE_CHECKED_KEY = "notatki.moveChecked";
const SLIDESHOW_KEY = "notatki.slideshow";
const NOTE_APPEARANCE_KEY = "notatki.noteAppearance";
const noteFonts = ["default", "system", "verdana", "georgia"] as const;
const noteSizes = ["default", "small", "large", "extra-large"] as const;
const noteSpacing = ["default", "compact", "relaxed"] as const;

export type NoteAppearance = {
  font: typeof noteFonts[number];
  size: typeof noteSizes[number];
  spacing: typeof noteSpacing[number];
};

function appearanceValue<T extends string>(options: readonly [T, ...T[]], value: string | undefined): T {
  return options.find((option) => option === value) ?? options[0];
}

function noteAppearanceValue(): string {
  return localStorage.getItem(NOTE_APPEARANCE_KEY) ?? "";
}

const listeners = new Set<() => void>();

function slideshowEnabled(): boolean {
  return localStorage.getItem(SLIDESHOW_KEY) !== "off";
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === MOVE_CHECKED_KEY || event.key === SLIDESHOW_KEY || event.key === NOTE_APPEARANCE_KEY || event.key === null) listener();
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

export function useNoteAppearance(): NoteAppearance {
  const [font, size, spacing] = useSyncExternalStore(subscribe, noteAppearanceValue).split(":");
  return {
    font: appearanceValue(noteFonts, font),
    size: appearanceValue(noteSizes, size),
    spacing: appearanceValue(noteSpacing, spacing),
  };
}

export function setNoteAppearance({ font, size, spacing }: NoteAppearance) {
  localStorage.setItem(NOTE_APPEARANCE_KEY, `${font}:${size}:${spacing}`);
  listeners.forEach((listener) => listener());
}

export function moveCheckedEnabled(): boolean {
  return localStorage.getItem(MOVE_CHECKED_KEY) !== "off";
}

export function useMoveChecked() {
  return useSyncExternalStore(subscribe, moveCheckedEnabled);
}

export function setMoveChecked(enabled: boolean) {
  if (enabled) localStorage.removeItem(MOVE_CHECKED_KEY);
  else localStorage.setItem(MOVE_CHECKED_KEY, "off");
  listeners.forEach((listener) => listener());
}
