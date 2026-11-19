export type DiffLine = { kind: "same" | "add" | "del"; text: string } | { kind: "gap" };

export function lineDiff(before: string, after: string, context = 1): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const lcs = Array.from({ length: midA.length + 1 }, () => new Uint32Array(midB.length + 1));
  for (let i = midA.length - 1; i >= 0; i--) {
    for (let j = midB.length - 1; j >= 0; j--) {
      lcs[i][j] = midA[i] === midB[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const all: { kind: "same" | "add" | "del"; text: string }[] = a.slice(0, start).map((text) => ({ kind: "same", text }));
  let i = 0;
  let j = 0;
  while (i < midA.length || j < midB.length) {
    if (i < midA.length && j < midB.length && midA[i] === midB[j]) {
      all.push({ kind: "same", text: midA[i] });
      i++;
      j++;
    } else if (i < midA.length && (j >= midB.length || lcs[i + 1][j] >= lcs[i][j + 1])) {
      all.push({ kind: "del", text: midA[i++] });
    } else {
      all.push({ kind: "add", text: midB[j++] });
    }
  }
  all.push(...a.slice(endA).map((text) => ({ kind: "same" as const, text })));
  const keep = all.map((_, index) =>
    all.slice(Math.max(0, index - context), index + context + 1).some((near) => near.kind !== "same"),
  );
  const out: DiffLine[] = [];
  all.forEach((line, index) => {
    if (line.kind !== "same" && !line.text.trim()) return;
    if (keep[index]) out.push(line);
    else if (out.at(-1)?.kind !== "gap") out.push({ kind: "gap" });
  });
  while (out[0]?.kind === "gap" || (out[0]?.kind === "same" && !out[0].text.trim())) out.shift();
  while (out.at(-1)?.kind === "gap") out.pop();
  return out.filter((line) => line.kind !== "same" || line.text.trim());
}
