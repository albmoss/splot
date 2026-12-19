import { DAY_MS, TRASH_DAYS } from "../../shared/text.ts";
import type { SyncStatus } from "./sync.ts";

const time = new Intl.DateTimeFormat("pl", { hour: "2-digit", minute: "2-digit" });
const dayMonth = new Intl.DateTimeFormat("pl", { day: "numeric", month: "short" });
const dayHeading = new Intl.DateTimeFormat("pl", { day: "numeric", month: "long" });
const dayMonthYear = new Intl.DateTimeFormat("pl", { day: "numeric", month: "short", year: "numeric" });
const longDate = new Intl.DateTimeFormat("pl", { dateStyle: "long", timeStyle: "short" });
const monthName = new Intl.DateTimeFormat("pl", { month: "long" });

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function daysAgo(ms: number, now: number): number {
  return Math.round((startOfDay(now) - startOfDay(ms)) / DAY_MS);
}

export function rowDate(ms: number, now = Date.now()): string {
  const days = daysAgo(ms, now);
  if (days <= 0) return time.format(ms);
  if (days === 1) return "Wczoraj";
  return (new Date(ms).getFullYear() === new Date(now).getFullYear() ? dayMonth : dayMonthYear).format(ms);
}

export function journalDate(ms: number, now = Date.now()): string {
  const days = daysAgo(ms, now);
  if (days <= 0) return "Dzisiaj";
  if (days === 1) return "Wczoraj";
  return (new Date(ms).getFullYear() === new Date(now).getFullYear() ? dayHeading : dayMonthYear).format(ms);
}

export function fullDate(ms: number): string {
  return longDate.format(ms);
}

export function groupLabel(ms: number, now = Date.now()): string {
  const days = daysAgo(ms, now);
  if (days <= 0) return "Dzisiaj";
  if (days === 1) return "Wczoraj";
  if (days < 7) return "Poprzednie 7 dni";
  if (days < 30) return "Poprzednie 30 dni";
  const date = new Date(ms);
  if (date.getFullYear() === new Date(now).getFullYear()) {
    const month = monthName.format(date);
    return month.charAt(0).toUpperCase() + month.slice(1);
  }
  return String(date.getFullYear());
}

export function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return `${n} ${one}`;
  const lastTwo = n % 100;
  const last = n % 10;
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return `${n} ${few}`;
  return `${n} ${many}`;
}

export function trashDaysLeft(deletedAt: number, now = Date.now()): number {
  return Math.max(0, Math.ceil((deletedAt + TRASH_DAYS * DAY_MS - now) / DAY_MS));
}

export function fileSize(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toLocaleString("pl", { maximumFractionDigits: 1 })} GB`;
  if (mb >= 1) return `${mb.toLocaleString("pl", { maximumFractionDigits: mb < 10 ? 1 : 0 })} MB`;
  return `${Math.ceil(bytes / 1024)} KB`;
}

export function statusText(status: SyncStatus, pending: number): string | null {
  if (status === "offline") return pending ? `Offline · ${plural(pending, "zmiana czeka", "zmiany czekają", "zmian czeka")}` : "Offline";
  if (status === "error") return "Błąd synchronizacji";
  return null;
}
