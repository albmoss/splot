import type { LinkPreview } from "./types.ts";

function escapeText(text: string): string {
  return text.replace(/#(?=\p{L})/gu, "").replace(/([\\`*_[\]<>|])/g, "\\$1");
}

export function inspirationBody(parts: { images: string[]; url: string | null; preview: LinkPreview | null; note: string }): string {
  const blocks = parts.note.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  if (parts.preview?.title) blocks.push(`**${escapeText(parts.preview.title)}**`);
  if (parts.url) blocks.push(`<${parts.url}>`);
  if (parts.preview?.description) blocks.push(escapeText(parts.preview.description));
  if (parts.preview?.image) blocks.push(parts.preview.image);
  blocks.push(...parts.images);
  return blocks.join("\n\n");
}
