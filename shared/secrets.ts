const PLACEHOLDER_RE = /⟦sekret-([0-9a-f]{8})⟧/g;

const TOKEN_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\bsk-ant-[A-Za-z0-9_-]{20,}/g,
  /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{30,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{35}/g,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /\bhf_[A-Za-z0-9]{30,}/g,
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
  /\bnt_[A-Za-z0-9_-]{20,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];

const BEARER_RE = /(\bBearer\s+)([A-Za-z0-9._~+/=-]{16,})/g;
const URL_PASSWORD_RE = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)([^\s@/]+)(@)/gi;
const LABELED_RE =
  /(\b(?:hasło|haslo|hasła|hasla|password|passwd|pwd|pin|kod pin|secret|sekret|token|api[ _-]?key|apikey|klucz(?: api)?|access[ _-]?key|private[ _-]?key|client[ _-]?secret)\b[^\S\n]*(?:\*\*)?[^\S\n]*[:=][^\S\n]*(?:\*\*)?[^\S\n]*)([`"']?)([^\s`"']{4,})(\2)/giu;
const CARD_RE = /\b\d(?:[ -]?\d){12,18}\b/g;
const IBAN_RE = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g;
const PESEL_RE = /\b\d{11}\b/g;

function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

function validIban(raw: string): boolean {
  const iban = raw.replace(/ /g, "");
  if (iban.length < 15 || iban.length > 34) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const value = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const digit of value) rest = (rest * 10 + Number(digit)) % 97;
  }
  return rest === 1;
}

function validPesel(pesel: string): boolean {
  const weights = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3];
  const sum = weights.reduce((acc, w, i) => acc + w * Number(pesel[i]), 0);
  const month = Number(pesel.slice(2, 4)) % 20;
  return (10 - (sum % 10)) % 10 === Number(pesel[10]) && month >= 1 && month <= 12;
}

function redact(body: string): { text: string; secrets: Map<string, string> } {
  const secrets = new Map<string, string>();
  const mask = (value: string) => {
    const secret = value.replace(PLACEHOLDER_RE, (m, key: string) => secrets.get(key) ?? m);
    const key = hash(secret);
    secrets.set(key, secret);
    return `⟦sekret-${key}⟧`;
  };
  let text = body;
  for (const pattern of TOKEN_PATTERNS) text = text.replace(pattern, (m) => mask(m));
  text = text.replace(BEARER_RE, (_, prefix: string, value: string) => prefix + mask(value));
  text = text.replace(URL_PASSWORD_RE, (_, prefix: string, value: string, at: string) => prefix + mask(value) + at);
  text = text.replace(LABELED_RE, (m, label: string, open: string, value: string, close: string) =>
    value.startsWith("⟦sekret-") ? m : label + open + mask(value) + close,
  );
  text = text.replace(IBAN_RE, (m) => (validIban(m) ? mask(m) : m));
  text = text.replace(CARD_RE, (m) => {
    const digits = m.replace(/\D/g, "");
    return digits.length >= 13 && digits.length <= 19 && luhn(digits) ? mask(m) : m;
  });
  text = text.replace(PESEL_RE, (m) => (validPesel(m) ? mask(m) : m));
  return { text, secrets };
}

export function redactSecrets(body: string): string {
  return redact(body).text;
}

export function restoreSecrets(text: string, original: string): string | null {
  if (!text.includes("⟦sekret-")) return text;
  const { secrets } = redact(original);
  let unknown = false;
  const restored = text.replace(PLACEHOLDER_RE, (m, key: string) => {
    const secret = secrets.get(key);
    if (secret === undefined) unknown = true;
    return secret ?? m;
  });
  return unknown ? null : restored;
}
