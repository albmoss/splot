import { diff3Merge, diffComm } from "node-diff3";

export function mergeText(base: string, local: string, remote: string): string {
  if (local === remote || remote === base) return local;
  if (local === base) return remote;
  const out: string[] = [];
  const regions = diff3Merge(local.split("\n"), base.split("\n"), remote.split("\n"), { excludeFalseConflicts: true });
  for (const region of regions) {
    if (region.ok) {
      out.push(...region.ok);
      continue;
    }
    const { a, o, b } = region.conflict;
    out.push(...a);
    for (const part of diffComm(o, b)) {
      if (part.buffer2 && part.buffer1.length === 0) out.push(...part.buffer2);
    }
  }
  return out.join("\n");
}
