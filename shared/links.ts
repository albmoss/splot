export const LINK_RE = /\[\[([^[\]|\n]+)(?:\|([^[\]\n]*))?\]\]/g;

export function linkKey(title: string): string {
  return title.trim().toLowerCase();
}

export function linkTargets(body: string): string[] {
  const keys = new Set<string>();
  for (const match of body.replace(/\\([[\]])/g, "$1").matchAll(LINK_RE)) {
    const key = linkKey(match[1]);
    if (key) keys.add(key);
  }
  return [...keys];
}

export function keepLinksUnescaped(escape: (text: string) => string): (text: string) => string {
  return (text) => {
    let out = "";
    let last = 0;
    for (const match of text.matchAll(LINK_RE)) {
      const at = match.index ?? 0;
      out += escape(text.slice(last, at)) + match[0];
      last = at + match[0].length;
    }
    return out + escape(text.slice(last));
  };
}
