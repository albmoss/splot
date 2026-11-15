import { Extension, type AnyExtension } from "@tiptap/core";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";

import { TAG_RE } from "../../shared/text.ts";

function toggleTask(view: EditorView, event: Event) {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || input.type !== "checkbox") return;
  const item = input.closest<HTMLElement>('ul[data-type="taskList"] > li');
  if (!item || !view.dom.contains(item)) return;
  event.stopPropagation();
  if (!view.editable) {
    input.checked = !input.checked;
    return;
  }
  const $pos = view.state.doc.resolve(view.posAtDOM(item.querySelector(":scope > div") ?? item, 0));
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.name !== "taskItem") continue;
    view.dispatch(view.state.tr.setNodeMarkup($pos.before(depth), undefined, { ...node.attrs, checked: input.checked }));
    return;
  }
}

const QuietTasks = Extension.create({
  name: "quietTasks",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        view(view) {
          const onChange = (event: Event) => toggleTask(view, event);
          view.dom.addEventListener("change", onChange, true);
          return { destroy: () => view.dom.removeEventListener("change", onChange, true) };
        },
      }),
    ];
  },
});

export const TAG_TAP_EVENT = "notetagtap";

const TapTargets = Extension.create({
  name: "tapTargets",
  addProseMirrorPlugins() {
    let focusedBeforeTap = false;
    return [
      new Plugin({
        props: {
          handleDOMEvents: {
            pointerdown: (view) => {
              focusedBeforeTap = view.hasFocus();
              return false;
            },
          },
          handleClick: (view, _pos, event) => {
            if (!(event.metaKey || event.ctrlKey || !focusedBeforeTap)) return false;
            const target = event.target as HTMLElement | null;
            const tag = target?.closest(".tag-mark")?.textContent;
            if (tag) {
              (view.dom as HTMLElement).blur();
              view.dom.dispatchEvent(new CustomEvent(TAG_TAP_EVENT, { detail: tag.slice(1).toLowerCase() }));
              return true;
            }
            const link = target?.closest<HTMLAnchorElement>("a[href]");
            if (!link) return false;
            window.open(link.href, "_blank", "noopener,noreferrer");
            event.preventDefault();
            return true;
          },
        },
      }),
    ];
  },
});

function tagDecorations(doc: PMNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text) return;
    for (const match of node.text.matchAll(TAG_RE)) {
      const from = pos + (match.index ?? 0);
      decorations.push(Decoration.inline(from, from + match[0].length, { class: "tag-mark" }));
    }
  });
  return DecorationSet.create(doc, decorations);
}

const TagHighlight = Extension.create({
  name: "tagHighlight",
  addProseMirrorPlugins() {
    const key = new PluginKey<DecorationSet>("tagHighlight");
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_, state) => tagDecorations(state.doc),
          apply: (tr, value) => (tr.docChanged ? tagDecorations(tr.doc) : value),
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ];
  },
});

export function editorExtensions(placeholder: string): AnyExtension[] {
  return [
    StarterKit.configure({
      underline: false,
      heading: { levels: [1, 2, 3] },
      link: { openOnClick: false, autolink: true, defaultProtocol: "https" },
    }),
    TaskList,
    TaskItem.configure({
      nested: true,
      a11y: { checkboxLabel: (node, checked) => `${checked ? "Odhaczone" : "Do zrobienia"}: ${node.textContent || "pusty punkt"}` },
    }),
    TableKit.configure({ table: { resizable: false } }),
    Placeholder.configure({ placeholder }),
    Markdown,
    TagHighlight,
    QuietTasks,
    TapTargets,
  ];
}

export function markdownSignature(markdown: string): string {
  return markdown
    .replace(/^\s*(&nbsp;|&#160;)\s*$/gm, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\\/g, "")
    .replace(/\[([^[\]]*)\]\(([^()\s]*)\)/g, (link, label: string, url: string) =>
      [label, `mailto:${label}`, `http://${label}`, `https://${label}`].includes(url) ? label : link,
    )
    .replace(/<((?:https?:\/\/|mailto:)[^<>\s]+)>/g, "$1")
    .replace(/^\s*\d+[.)]\s/gm, "")
    .toLowerCase()
    .replace(/[\s*_~`#>\-+|:[\]()!=]/g, "");
}
