import { useEffect, useState } from "react";
import { createNote, discardIfEmpty } from "../lib/notes.ts";
import { NotePane } from "./NotePane.tsx";

type HostMessage =
  | { type: "drag" }
  | { type: "close" }
  | { type: "created"; id: string }
  | { type: "theme"; background: string }
  | { type: "share"; active: boolean };

let pendingNote: Promise<string> | null = null;

export function postHost(message: HostMessage) {
  window.chrome?.webview?.postMessage(message);
}

function toHex(color: string): string {
  const channels = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map((value) => Math.round(Number(value)));
  return `#${channels.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

export function useHostTheme(selector: string, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const media = matchMedia("(prefers-color-scheme: dark)");
    const send = () => {
      const el = document.querySelector(selector);
      const raw = el ? getComputedStyle(el).backgroundColor : "";
      const color = raw && !raw.endsWith(", 0)") && raw !== "transparent" ? raw : getComputedStyle(document.body).backgroundColor;
      postHost({ type: "theme", background: toHex(color) });
    };
    send();
    media.addEventListener("change", send);
    return () => media.removeEventListener("change", send);
  }, [selector, active]);
}

export function Sticky({ param }: { param: string }) {
  const [id, setId] = useState<string | null>(param === "new" ? null : param);

  useEffect(() => {
    if (param !== "new") return;
    let live = true;
    pendingNote ??= createNote();
    void pendingNote.then((created) => {
      if (!live) return;
      history.replaceState(null, "", `?sticky=${created}`);
      setId(created);
      postHost({ type: "created", id: created });
    });
    return () => {
      live = false;
    };
  }, [param]);

  useHostTheme(".note-pane", id !== null);

  if (!id) return null;
  const noop = () => {};
  return (
    <div className="app" data-layout="narrow">
      <NotePane
        noteId={id}
        trash={false}
        backLabel=""
        onBack={noop}
        onTogglePin={noop}
        onMove={noop}
        onTrash={noop}
        onRestore={noop}
        onPurge={noop}
        onHistory={noop}
        onTag={noop}
        sticky={{
          drag: () => postHost({ type: "drag" }),
          sharing: (active) => postHost({ type: "share", active }),
          close: () => {
            void discardIfEmpty(id).finally(() => postHost({ type: "close" }));
          },
        }}
      />
    </div>
  );
}
