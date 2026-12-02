import { useEffect, useState } from "react";
import { ApiError } from "./api.ts";
import { db, type LocalFile } from "./db.ts";
import { IS_DEMO } from "./demo.ts";

export const FILE_URL = /^\/api\/files\/([0-9a-f-]{36})$/;
export const MAX_FILE = 50 * 1024 * 1024;
const MAX_EDGE = 2560;
const RECOMPRESS_ABOVE = 1.5 * 1024 * 1024;

export interface Attachment {
  src: string;
  name: string;
  image: boolean;
}

const objectUrls = new Map<string, string>();

export function fileId(src: string): string | null {
  return FILE_URL.exec(src)?.[1] ?? null;
}

export function isImage(mime: string): boolean {
  return /^image\/(jpeg|png|gif|webp|avif)$/.test(mime);
}

export const canReadImageClipboard = typeof navigator.clipboard?.read === "function";

export function clipboardFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  if (data.files.length) return [...data.files];
  const files: File[] = [];
  for (const item of data.items) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  return files;
}

export async function readClipboardImages(): Promise<File[]> {
  const items = await navigator.clipboard.read();
  const files: File[] = [];
  for (const item of items) {
    const type = item.types.find(isImage);
    if (!type) continue;
    const blob = await item.getType(type);
    files.push(new File([blob], `zdjecie.${type.slice(6)}`, { type }));
  }
  return files;
}

async function shrink(file: File): Promise<{ blob: Blob; name: string; mime: string }> {
  const keep = { blob: file as Blob, name: file.name || "plik", mime: file.type || "application/octet-stream" };
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type)) return keep;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return keep;
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= RECOMPRESS_ABOVE && file.type !== "image/heic" && file.type !== "image/heif") {
    bitmap.close();
    return keep;
  }
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  const base = (file.name || "zdjecie").replace(/\.[^.]+$/, "");
  return { blob, name: `${base}.jpg`, mime: "image/jpeg" };
}

export class FileTooLargeError extends Error {
  constructor(readonly fileName: string) {
    super("file_too_large");
  }
}

export function localBlob(file: LocalFile): Blob {
  return file.blob ?? new Blob([file.data!], { type: file.mime });
}

export async function addFiles(files: File[]): Promise<Attachment[]> {
  const out: Attachment[] = [];
  for (const file of files) {
    const prepared = await shrink(file);
    if (prepared.blob.size > MAX_FILE) throw new FileTooLargeError(prepared.name);
    const record: LocalFile = {
      id: crypto.randomUUID(),
      name: prepared.name,
      mime: prepared.mime,
      data: await prepared.blob.arrayBuffer(),
      pending: 1,
      createdAt: Date.now(),
    };
    await db.files.put(record);
    objectUrls.set(record.id, URL.createObjectURL(prepared.blob));
    out.push({ src: `/api/files/${record.id}`, name: record.name, image: isImage(record.mime) });
  }
  return out;
}

export function attachmentMarkdown(item: Attachment): string {
  const label = item.name.replace(/[[\]]/g, "");
  return item.image ? `![${label}](${item.src})` : `[${label}](${item.src})`;
}

export async function filesToMarkdown(files: File[]): Promise<{ markdown: string; items: Attachment[] }> {
  const items = await addFiles(files);
  return { markdown: items.map(attachmentMarkdown).join("\n\n"), items };
}

export async function uploadPendingFiles(): Promise<void> {
  const pending = await db.files.where("pending").equals(1).toArray();
  if (IS_DEMO) {
    for (const file of pending) await db.files.update(file.id, { pending: 0 });
    return;
  }
  for (const file of pending) {
    const res = await fetch(`/api/files/${file.id}`, {
      method: "PUT",
      headers: { "Content-Type": file.mime, "X-File-Name": encodeURIComponent(file.name) },
      body: localBlob(file),
      credentials: "same-origin",
    });
    if (res.ok) await db.files.update(file.id, { pending: 0 });
    else if (res.status === 401) throw new ApiError(401, "unauthorized");
  }
}

export async function resolveFileUrl(src: string): Promise<string> {
  const id = fileId(src);
  if (!id) return src;
  const cached = objectUrls.get(id);
  if (cached) return cached;
  const local = await db.files.get(id);
  if (!local) return src;
  const url = URL.createObjectURL(localBlob(local));
  objectUrls.set(id, url);
  return url;
}

export function useFileUrl(src: string | null): string | null {
  const [url, setUrl] = useState<string | null>(() => (src && fileId(src) ? objectUrls.get(fileId(src)!) ?? null : src));
  useEffect(() => {
    if (!src) {
      setUrl(null);
      return;
    }
    let live = true;
    void resolveFileUrl(src).then((resolved) => live && setUrl(resolved));
    return () => {
      live = false;
    };
  }, [src]);
  return url;
}

export function cachedFileUrl(src: string): string | null {
  const id = fileId(src);
  return id ? objectUrls.get(id) ?? null : null;
}

export function firstImage(body: string): string | null {
  return /!\[[^\]]*\]\((\/api\/files\/[0-9a-f-]{36})\)/.exec(body)?.[1] ?? null;
}

export async function noteFiles(body: string): Promise<File[]> {
  const out: File[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const [, label, id] of body.matchAll(/!?\[([^\]]*)\]\(\/api\/files\/([0-9a-f-]{36})\)/g)) {
    if (seen.has(id)) continue;
    seen.add(id);
    const local = await db.files.get(id);
    let blob = local ? localBlob(local) : null;
    if (!blob) {
      const res = await fetch(`/api/files/${id}`, { credentials: "same-origin" }).catch(() => null);
      blob = res?.ok ? await res.blob() : null;
    }
    if (!blob || total + blob.size > MAX_FILE) continue;
    total += blob.size;
    out.push(new File([blob], local?.name ?? (label || "plik"), { type: local?.mime ?? blob.type }));
  }
  return out;
}
