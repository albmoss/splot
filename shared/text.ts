export const TAG_RE = /(?<![\p{L}\p{N}_&/#])#([\p{L}\p{N}_-]*\p{L}[\p{L}\p{N}_-]*)/gu;

const STRUCTURED_FENCE_RE = /```splot-(?:feed|panels|gallery)\s*\n[\s\S]*?\n```/g;

export function extractTags(body: string): string[] {
  const tags = new Set<string>();
  const clean = body.replace(STRUCTURED_FENCE_RE, "");
  for (const match of clean.replace(/\\([_-])/g, "$1").matchAll(TAG_RE)) tags.add(match[1].toLowerCase());
  return [...tags].sort((a, b) => a.localeCompare(b, "pl"));
}

const PRIVATE_SUFFIX = "\n\n#prywatne";

export function pageContent(body: string): string {
  return body.endsWith(PRIVATE_SUFFIX) ? body.slice(0, -PRIVATE_SUFFIX.length) : body;
}

export function privateBody(body: string): string {
  return extractTags(body).includes("prywatne") ? body : body + PRIVATE_SUFFIX;
}

const BLOCK_LINE = /^\s*([-*+]\s|\d+[.)]\s|>|\||#{1,6}\s|<|(=+|-+)\s*$)/;
const LIST_OR_QUOTE = /^\s*([-*+]\s|\d+[.)]\s|>)/;

export function normalizeAgentMarkdown(text: string): string {
  const out: string[] = [];
  let fence = false;
  let previous: "plain" | "list" | "other" = "other";
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence;
      previous = "other";
      out.push(line);
      continue;
    }
    if (fence) {
      out.push(line);
      continue;
    }
    const plain = line.trim() !== "" && !BLOCK_LINE.test(line) && !/^ {4}|^\t/.test(line);
    const hardBreak = /( {2}|\\)$/.test(out[out.length - 1] ?? "");
    if (plain && !hardBreak && (previous === "plain" || (previous === "list" && /^\S/.test(line)))) out.push("");
    out.push(line);
    previous = plain ? "plain" : LIST_OR_QUOTE.test(line) ? "list" : "other";
  }
  return out.join("\n");
}

export type ContentWarning = "external_image" | "raw_html";

export function contentWarnings(text: string): ContentWarning[] {
  const prose = text
    .replace(/^\s*(```|~~~)[\s\S]*?^\s*\1/gm, "")
    .replace(/(`+)[\s\S]*?\1/g, "")
    .replace(/\\[\\<>!\[]/g, "");
  const warnings: ContentWarning[] = [];
  if (/!\[[^\]]*\]\((?!\/api\/files\/)[^)]*\)/.test(prose)) warnings.push("external_image");
  const html = prose.replace(/<(?:https?:\/\/|mailto:)[^<>\s]+>/gi, "").replace(/<\/?u>/gi, "");
  if (/<\/?[a-z][a-z0-9-]*(\s[^<>]*)?\/?>|<!--/i.test(html)) warnings.push("raw_html");
  return warnings;
}

function stripInline(line: string): string {
  return line
    .replace(/!\[([^[\]]*)\]\([^()]*\)/g, "")
    .replace(/\[([^[\]]*)\]\([^()]*\)/g, "$1")
    .replace(/<((?:https?:\/\/|mailto:)[^<>\s]+)>/g, "$1")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/(^|\s)[*_](\S[^*_]*\S|\S)[*_](?=\s|$)/g, "$1$2")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/?u>/gi, "")
    .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, "$1")
    .trim();
}

export function plainLines(body: string, max = Infinity): string[] {
  const lines: string[] = [];
  for (const raw of body.split("\n")) {
    if (lines.length >= max) break;
    const trimmed = raw.trim();
    if (trimmed.includes("---") && /^[|:\s-]+$/.test(trimmed)) continue;
    const row =
      trimmed.length > 1 && trimmed.startsWith("|") && trimmed.endsWith("|")
        ? trimmed.slice(1, -1).split("|").map((cell) => cell.trim()).filter(Boolean).join("  ")
        : raw;
    const line = stripInline(
      row
        .replace(/^\s*>\s?/, "")
        .replace(/^\s*#{1,6}\s+/, "")
        .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/, "")
        .replace(/^\s*[-*+]\s+/, "")
        .replace(/^\s*\d+[.)]\s+/, "")
        .replace(/^\s*(```|~~~).*$/, "")
        .replace(/^\s*([-*_]\s*){3,}$/, ""),
    );
    if (line) lines.push(line);
  }
  return lines;
}

export function shareText(body: string): string {
  const out: string[] = [];
  for (const raw of body.split("\n")) {
    const trimmed = raw.trim();
    if (trimmed.includes("---") && /^[|:\s-]+$/.test(trimmed)) continue;
    if (/^(```|~~~)/.test(trimmed)) continue;
    if (trimmed.length > 1 && trimmed.startsWith("|") && trimmed.endsWith("|")) {
      out.push(trimmed.slice(1, -1).split("|").map(stripInline).join(" | "));
      continue;
    }
    const indent = (/^\s*/.exec(raw)?.[0] ?? "").replace(/\t/g, "  ");
    const prefix = /^[-*+]\s+\[[xX]\]/.test(trimmed)
      ? "☑ "
      : /^[-*+]\s+\[ \]/.test(trimmed)
        ? "☐ "
        : /^[-*+]\s+/.test(trimmed)
          ? "• "
          : (/^\d+[.)]\s+/.exec(trimmed)?.[0] ?? "");
    const rest = trimmed
      .replace(/^>\s?/, "")
      .replace(/^#{1,6}\s+/, "")
      .replace(/^[-*+]\s+(\[[ xX]\]\s*)?/, "")
      .replace(/^\d+[.)]\s+/, "");
    const text = stripInline(rest);
    if (!text && rest) continue;
    out.push(text ? indent + prefix + text : "");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function noteTitle(body: string): string {
  return (plainLines(pageContent(body), 1)[0] ?? "").slice(0, 200);
}

export function noteSnippet(body: string): string {
  return (plainLines(pageContent(body).replace(STRUCTURED_FENCE_RE, ""), 2)[1] ?? "").slice(0, 200);
}

export function taskProgress(body: string): { done: number; total: number } {
  let done = 0;
  let total = 0;
  let fence = false;
  for (const line of body.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const match = /^\s*[-*+]\s+\[([ xX])\]/.exec(line);
    if (!match) continue;
    total++;
    if (match[1] !== " ") done++;
  }
  return { done, total };
}

export const TRASH_DAYS = 30;
export const DAY_MS = 86_400_000;
export const MAX_BODY = 1_000_000;
export const MAX_QUERY = 200;

export function appendBlock(body: string, addition: string): string {
  return body.replace(/\s+$/, "") + (body.trim() ? "\n\n" : "") + addition;
}

export interface Replacement {
  old: string;
  new: string;
}

export function applyReplacements(body: string, edits: Replacement[]): string | { error: "replace_not_found" | "replace_ambiguous"; index: number } {
  let text = body;
  for (const [index, edit] of edits.entries()) {
    const at = edit.old ? text.indexOf(edit.old) : -1;
    if (at < 0) return { error: "replace_not_found", index };
    if (text.indexOf(edit.old, at + 1) >= 0) return { error: "replace_ambiguous", index };
    text = text.slice(0, at) + edit.new + text.slice(at + edit.old.length);
  }
  return text;
}

function normalizeForSearch(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l").replace(/Ł/g, "L").toLowerCase();
}

export function matchesQuery(body: string, query: string): boolean {
  const terms = normalizeForSearch(query.slice(0, MAX_QUERY)).split(/\s+/).filter(Boolean);
  const haystack = normalizeForSearch(plainLines(body).join("\n"));
  return terms.every((term) => haystack.includes(term));
}

export function matchingLine(body: string, query: string): string {
  const term = normalizeForSearch(query.slice(0, MAX_QUERY)).split(/\s+/).find(Boolean);
  const lines = plainLines(body);
  if (!term) return lines[1] ?? "";
  const hit = lines.slice(1).find((line) => normalizeForSearch(line).includes(term));
  return (hit ?? lines[1] ?? "").slice(0, 200);
}

export function matchingLines(body: string, query: string, max = 2, width = 160): string[] {
  const terms = normalizeForSearch(query.slice(0, MAX_QUERY)).split(/\s+/).filter(Boolean);
  const lines = plainLines(body).slice(1);
  const scored = lines
    .map((line, index) => {
      const plain = normalizeForSearch(line);
      return { line, index, plain, score: terms.filter((term) => plain.includes(term)).length };
    })
    .filter((entry) => entry.score > 0);
  const best = scored.sort((a, b) => b.score - a.score || a.index - b.index).slice(0, max).sort((a, b) => a.index - b.index);
  if (!best.length) return lines[0] ? [lines[0].slice(0, width)] : [];
  return best.map(({ line, plain }) => {
    if (line.length <= width) return line;
    const at = Math.max(0, Math.min(...terms.map((term) => plain.indexOf(term)).filter((i) => i >= 0)) - Math.floor(width / 3));
    const start = Math.min(at, line.length - width);
    return `${start > 0 ? "…" : ""}${line.slice(start, start + width).trim()}${start + width < line.length ? "…" : ""}`;
  });
}
