import { useEffect, useState } from "react";
import { createNote, discardIfEmpty } from "../lib/notes.ts";
import { NotePane } from "./NotePane.tsx";

type HostMessage = { type: "drag" } | { type: "close" } | { type: "created"; id: string } | { type: "theme"; background: string };

let pendingNote: Promise<string> | null = null;

function post(message: HostMessage) {
  window.chrome?.webview?.postMessage(message);
}

function toHex(color: string): string {
  const channels = (color.match(/[\d.]+/g) ?? []).slice(0, 3).map((value) => Math.round(Number(value)));
  return `#${channels.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

export function Sticky({ param }: { param: string }) {
  const [id, setId] = useState<string | null>(param === "new" ? null : param);

  useEffect(() => {
    if (param !== "new") return;
    pendingNote ??= createNote();
    void pendingNote.then((created) => {
      history.replaceState(null, "", `?sticky=${created}`);
      setId(created);
      post({ type: "created", id: created });
    });
  }, [param]);

  useEffect(() => {
    if (!id) return;
    const media = matchMedia("(prefers-color-scheme: dark)");
    const send = () => {
      const pane = document.querySelector(".note-pane");
      if (pane) post({ type: "theme", background: toHex(getComputedStyle(pane).backgroundColor) });
    };
    send();
    media.addEventListener("change", send);
    return () => media.removeEventListener("change", send);
  }, [id]);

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
        onTrash={noop}
        onRestore={noop}
        onPurge={noop}
        onHistory={noop}
        onTag={noop}
        sticky={{
          drag: () => post({ type: "drag" }),
          close: () => {
            void discardIfEmpty(id).finally(() => post({ type: "close" }));
          },
        }}
      />
    </div>
  );
}
