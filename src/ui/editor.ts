import { Extension, mergeAttributes, type AnyExtension, type Editor } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableCell, TableHeader, TableKit } from "@tiptap/extension-table";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import { Plugin, PluginKey, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";

import { keepLinksUnescaped, LINK_RE } from "../../shared/links.ts";
import { TAG_RE } from "../../shared/text.ts";
import type { NoteKind } from "../../shared/types.ts";
import { cachedFileUrl, fileId, resolveFileUrl } from "../lib/files.ts";
import { moveCheckedEnabled } from "../lib/prefs.ts";

// Blank lines in older Markdown can produce several adjacent taskList nodes.
function sortTasks(tr: Transaction, listPos: number, last?: PMNode) {
  let start = listPos;
  for (;;) {
    const before = tr.doc.resolve(start).nodeBefore;
    if (before?.type.name !== "taskList") break;
    start -= before.nodeSize;
  }
  const lists: PMNode[] = [];
  let end = start;
  while (end < tr.doc.content.size) {
    const next = tr.doc.resolve(end).nodeAfter;
    if (next?.type.name !== "taskList") break;
    lists.push(next);
    end += next.nodeSize;
  }

  const items = lists.flatMap((list) => list.content.content);
  const rank = (item: PMNode) => item === last ? 2 : Number(item.attrs.checked);
  const sorted = [...items].sort((a, b) => rank(a) - rank(b));
  if (sorted.every((item, i) => item === items[i])) return;

  // Preserve the original block boundaries and keep subtasks attached to their parent.
  let offset = 0;
  tr.replaceWith(start, end, lists.map((list) => {
    const children = sorted.slice(offset, offset + list.childCount);
    offset += list.childCount;
    return list.type.create(list.attrs, children, list.marks);
  }));
}

export function moveCheckedDown(editor: Editor) {
  const tr = editor.state.tr;
  const starts: number[] = [];
  tr.doc.descendants((node, pos, parent, index) => {
    if (node.type.name === "taskList" && (!index || parent?.child(index - 1).type.name !== "taskList")) {
      starts.push(pos);
    }
  });
  for (const start of starts.reverse()) sortTasks(tr, start);
  if (tr.docChanged) editor.view.dispatch(tr);
  return tr.docChanged;
}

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
    const tr = view.state.tr.setNodeMarkup($pos.before(depth), undefined, { ...node.attrs, checked: input.checked });
    if (moveCheckedEnabled()) {
      const last = input.checked ? tr.doc.nodeAt($pos.before(depth)) : null;
      sortTasks(tr, $pos.before(depth - 1), last ?? undefined);
    }
    view.dispatch(tr);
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
          const onDown = (event: Event) => {
            if ((event.target as Element).closest?.('ul[data-type="taskList"] > li > label')) event.preventDefault();
          };
          view.dom.addEventListener("change", onChange, true);
          view.dom.addEventListener("mousedown", onDown, true);
          return {
            destroy: () => {
              view.dom.removeEventListener("change", onChange, true);
              view.dom.removeEventListener("mousedown", onDown, true);
            },
          };
        },
      }),
    ];
  },
});

export const TAG_TAP_EVENT = "notetagtap";
export const LINK_TAP_EVENT = "notelinktap";
export const IMAGE_OPEN_EVENT = "noteimageopen";

const NoteImage = Image.extend({
  parseHTML() {
    return [
      {
        tag: "img[data-src]",
        getAttrs: (el) => ({
          src: (el as HTMLElement).getAttribute("data-src"),
          alt: (el as HTMLElement).getAttribute("alt"),
          title: (el as HTMLElement).getAttribute("title"),
        }),
      },
      { tag: 'img[src]:not([src^="data:"])' },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    const attrs = mergeAttributes(this.options.HTMLAttributes, HTMLAttributes);
    if (typeof attrs.src === "string" && fileId(attrs.src)) {
      const cached = cachedFileUrl(attrs.src);
      const { src, ...rest } = attrs;
      return ["img", cached ? { ...rest, src: cached, "data-src": src } : { ...rest, "data-src": src }];
    }
    return ["img", attrs];
  },
  addNodeView() {
    return ({ node }) => {
      const img = document.createElement("img");
      img.className = "note-image";
      img.draggable = false;
      const apply = (src: string, alt: string) => {
        img.alt = alt;
        if (img.dataset.src === src) return;
        img.dataset.src = src;
        void resolveFileUrl(src).then((url) => {
          if (img.dataset.src === src) img.src = url;
        });
      };
      apply(node.attrs.src ?? "", node.attrs.alt ?? "");
      return {
        dom: img,
        update: (next) => {
          if (next.type !== node.type) return false;
          apply(next.attrs.src ?? "", next.attrs.alt ?? "");
          return true;
        },
      };
    };
  },
}).configure({ inline: true });

const CellParagraphs = { content: "paragraph" };

function openImage(view: EditorView, target: HTMLElement | null): boolean {
  const img = target?.closest<HTMLImageElement>("img.note-image");
  if (!img?.dataset.src) return false;
  view.dom.dispatchEvent(new CustomEvent(IMAGE_OPEN_EVENT, { detail: { src: img.dataset.src, alt: img.alt } }));
  return true;
}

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
          handleDoubleClick: (view, _pos, event) => openImage(view, event.target as HTMLElement | null),
          handleClick: (view, _pos, event) => {
            if (!(event.metaKey || event.ctrlKey || !focusedBeforeTap)) return false;
            const target = event.target as HTMLElement | null;
            if (openImage(view, target)) return true;
            const wiki = target?.closest<HTMLElement>(".wiki-link")?.dataset.link;
            if (wiki) {
              (view.dom as HTMLElement).blur();
              view.dom.dispatchEvent(new CustomEvent(LINK_TAP_EVENT, { detail: wiki }));
              return true;
            }
            const tag = target?.closest(".tag-mark")?.textContent;
            if (tag) {
              (view.dom as HTMLElement).blur();
              view.dom.dispatchEvent(new CustomEvent(TAG_TAP_EVENT, { detail: tag.slice(1).toLowerCase() }));
              return true;
            }
            const link = target?.closest<HTMLAnchorElement>("a[href]");
            if (!link) return false;
            const href = link.getAttribute("href") ?? "";
            window.open(fileId(href) ? cachedFileUrl(href) ?? href : link.href, "_blank", "noopener,noreferrer");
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
    for (const match of node.text.matchAll(LINK_RE)) {
      const from = pos + (match.index ?? 0);
      const to = from + match[0].length;
      decorations.push(Decoration.inline(from, to, { class: "wiki-link", "data-link": match[1].trim() }));
      decorations.push(Decoration.inline(from, from + 2, { class: "wiki-bracket" }));
      decorations.push(Decoration.inline(to - 2, to, { class: "wiki-bracket" }));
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

const LinkSafeMarkdown = Markdown.extend({
  onBeforeCreate(event) {
    this.parent?.(event);
    const manager = this.editor.markdown as unknown as { escapeMarkdownSyntax?: (text: string) => string } | undefined;
    if (manager?.escapeMarkdownSyntax) manager.escapeMarkdownSyntax = keepLinksUnescaped(manager.escapeMarkdownSyntax.bind(manager));
  },
});

interface KindStorage {
  kind: NoteKind;
}

export function setEditorKind(editor: Editor, kind: NoteKind) {
  (editor.storage as unknown as Record<string, KindStorage>).noteKind.kind = kind;
}

const NoteKindMode = Extension.create<object, KindStorage>({
  name: "noteKind",
  priority: 1000,
  addStorage: () => ({ kind: "note" }),
  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        if (this.storage.kind !== "list") return false;
        const { $from, empty } = editor.state.selection;
        const block = $from.parent;
        if (!empty || $from.depth !== 1 || !block.isTextblock || block.type.name === "codeBlock") return false;
        if (!block.content.size) return $from.index(0) > 0 ? editor.commands.toggleTaskList() : false;
        if ($from.parentOffset !== block.content.size) return false;
        return editor.chain().splitBlock().toggleTaskList().run();
      },
    };
  },
  addProseMirrorPlugins() {
    const mode = this;
    let progressDoc: PMNode | undefined;
    let progress: DecorationSet | null = null;
    return [
      new Plugin({
        props: {
          decorations(state) {
            if (mode.storage.kind !== "list") return null;
            if (state.doc !== progressDoc) {
              progressDoc = state.doc;
              progress = listProgress(state.doc);
            }
            if (progress || !mode.editor.isEditable) return progress;
            return DecorationSet.create(state.doc, [
              Decoration.widget(state.doc.content.size, listGhost, { side: 1, key: "list-ghost", ignoreSelection: true }),
            ]);
          },
        },
      }),
    ];
  },
});

function listProgress(doc: PMNode): DecorationSet | null {
  let done = 0;
  let total = 0;
  doc.descendants((node) => {
    if (node.type.name === "taskItem") {
      total++;
      if (node.attrs.checked) done++;
    }
    return !node.isTextblock;
  });
  if (!total) return null;

  const first = doc.firstChild;
  const position = first?.isTextblock ? first.nodeSize : 0;
  const count = `${done} z ${total}`;
  const widget = Decoration.widget(position, () => {
    const row = document.createElement("div");
    row.className = "list-progress";
    const bar = document.createElement("progress");
    bar.max = total;
    bar.value = done;
    bar.setAttribute("aria-label", "Postęp listy");
    bar.setAttribute("aria-valuetext", count);
    const label = document.createElement("span");
    label.setAttribute("aria-hidden", "true");
    label.textContent = count;
    row.append(bar, label);
    return row;
  }, { side: position ? -1 : 1, key: `progress-${done}-${total}`, ignoreSelection: true });
  return DecorationSet.create(doc, [widget]);
}

function listGhost(view: EditorView): HTMLElement {
  const row = document.createElement("div");
  row.className = "list-ghost";
  row.contentEditable = "false";
  row.innerHTML = '<span class="list-ghost-box"></span><span>Nowy punkt</span>';
  row.addEventListener("mousedown", (event) => {
    event.preventDefault();
    const { schema, doc } = view.state;
    const item = schema.nodes.taskItem.create({ checked: false }, schema.nodes.paragraph.create());
    const end = doc.content.size;
    const tr = view.state.tr.insert(end, schema.nodes.taskList.create(null, item));
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, end + 3)).scrollIntoView());
    view.focus();
  });
  return row;
}

export function editorExtensions(placeholder = "Nowa strona"): AnyExtension[] {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      link: { openOnClick: false, autolink: true, defaultProtocol: "https" },
    }),
    TaskList,
    TaskItem.configure({
      nested: true,
      a11y: { checkboxLabel: (node, checked) => `${checked ? "Odhaczone" : "Do zrobienia"}: ${node.textContent || "pusty punkt"}` },
    }),
    TableKit.configure({ table: { resizable: false }, tableCell: false, tableHeader: false }),
    TableCell.extend(CellParagraphs),
    TableHeader.extend(CellParagraphs),
    NoteImage,
    Placeholder.configure({
      placeholder: ({ editor }) => {
        const { kind } = (editor.storage as unknown as Record<string, KindStorage>).noteKind;
        return kind === "list" ? "Nowa lista" : kind === "inspiration" ? "Co się podoba?" : placeholder;
      },
    }),
    NoteKindMode,
    LinkSafeMarkdown,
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
