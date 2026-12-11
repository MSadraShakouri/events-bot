/**
 * Jalali calendar + digit conversion — the single date module.
 *
 * Forgiving by design (users type dates like «۴۰۵ ۹ ۲۶ ۷:۴۵»):
 * Persian/Arabic/Latin digits, `/ - .` or space separators, 2- or
 * 3-digit years expanded (۴۰۵ → ۱۴۰۵, ۹۹ → ۱۳۹۹), single-digit
 * month/day/hour/minute. profileFields (birthdays/years) and events
 * both parse through here so the rules can never drift apart.
 */

export function toLatinDigits(s: string): string {
  return s.replace(/[۰-۹٠-٩]/g, (ch) => {
    const code = ch.charCodeAt(0);
    if (code >= 0x06f0 && code <= 0x06f9) return String(code - 0x06f0);
    if (code >= 0x0660 && code <= 0x0669) return String(code - 0x0660);
    return ch;
  });
}

/** Latin → Persian digits for display (normal numbers only). */
export function toPersianDigits(s: string): string {
  return s.replace(/[0-9]/g, (ch) => String.fromCharCode(0x06f0 + (ch.charCodeAt(0) - 0x30)));
}

export const JALALI_MONTH_NAMES = [
  "فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور",
  "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند",
] as const;

/** Leap year in the Persian calendar (33-year cycle). */
export function isJalaliLeap(year: number): boolean {
  return ((year % 33) + 1) % 33 < 8;
}

export function jalaliMonthDays(year: number, month: number): number {
  if (month >= 1 && month <= 6) return 31;
  if (month >= 7 && month <= 11) return 30;
  if (month === 12) return isJalaliLeap(year) ? 30 : 29;
  return 0;
}

/** Resolve 2-/3-digit year prefixes: 99 -> 1399, 399 -> 1399, 04 -> 1404. */
export function expandYear(digits: string): string {
  if (digits.length === 2) return (Number(digits) <= 50 ? "14" : "13") + digits;
  if (digits.length === 3) return "1" + digits;
  return digits;
}

export interface JalaliDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour?: number;
  minute?: number;
  /** Year was typed short (2–3 digits) and expanded — caller should confirm. */
  expandedYear: boolean;
  /** Only an hour was typed («… ۲۶ ۱۴») — the minute was inferred. */
  hourOnly: boolean;
  /** No time was typed at all — the default time was inferred. */
  hasTime: boolean;
}

/** Inferred parts (like the birthday picker's expanded year) need a confirmation tap. */
export function jalaliPartsNeedConfirmation(p: JalaliDateTimeParts): boolean {
  return p.expandedYear || p.hourOnly || !p.hasTime;
}

/**
 * Parse a Jalali date (optionally with time) in any forgiving form:
 * `1405/09/26 10:00`, `1405-9-26`, `۴۰۵ ۹ ۲۶ ۷:۴۵`, `405.9.26 7:5`.
 * Returns null for anything that is not a real Jalali date in a
 * plausible year range (1300–1499 after expansion).
 */
export function parseJalaliDateTime(raw: string): JalaliDateTimeParts | null {
  const s = toLatinDigits(raw).trim().replace(/\s+/g, " ");
  const m = s.match(/^(\d{2,4})(?:[/.\- ]+)(\d{1,2})(?:[/.\- ]+)(\d{1,2})(?:[ T](\d{1,2})(?::(\d{1,2}))?)?$/);
  if (!m) return null;
  const [, yRaw, moRaw, dRaw, hRaw, miRaw] = m;
  const year = Number(expandYear(yRaw!));
  const month = Number(moRaw);
  const day = Number(dRaw);
  const hour = hRaw !== undefined ? Number(hRaw) : undefined;
  const minute = miRaw !== undefined ? Number(miRaw) : undefined;
  if (year < 1300 || year > 1499) return null;
  if (month < 1 || month > 12 || day < 1 || day > jalaliMonthDays(year, month)) return null;
  if (hour !== undefined && (hour > 23 || (minute !== undefined && minute > 59))) return null;
  return {
    year,
    month,
    day,
    ...(hour !== undefined ? { hour, minute: minute ?? 0 } : {}),
    expandedYear: yRaw!.length < 4,
    hourOnly: hour !== undefined && minute === undefined,
    hasTime: hour !== undefined,
  };
}

// Anchor: 1403-01-01 = 2024-03-20 (UTC).
const ANCHOR_MS = Date.UTC(2024, 2, 20);
const DAY_MS = 86_400_000;

/** Jalali date/time input → ISO Gregorian (default time 10:00), or null. */
export function jalaliToIso(raw: string): string | null {
  const p = parseJalaliDateTime(raw);
  if (!p) return null;
  let days = 0;
  if (p.year >= 1403) { for (let y = 1403; y < p.year; y++) days += isJalaliLeap(y) ? 366 : 365; }
  else { for (let y = p.year; y < 1403; y++) days -= isJalaliLeap(y) ? 366 : 365; }
  for (let mm = 1; mm < p.month; mm++) days += jalaliMonthDays(p.year, mm);
  days += p.day - 1;
  return new Date(ANCHOR_MS + days * DAY_MS + ((p.hour ?? 10) * 60 + (p.minute ?? 0)) * 60_000).toISOString();
}

/** ISO Gregorian → Jalali {year, month, day}, or null. */
export function isoToJalali(iso: string): { year: number; month: number; day: number } | null {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  let days = Math.floor((t - ANCHOR_MS) / DAY_MS);
  let jy = 1403;
  if (days >= 0) { while (days >= (isJalaliLeap(jy) ? 366 : 365)) { days -= isJalaliLeap(jy) ? 366 : 365; jy++; } }
  else { while (days < 0) { jy--; days += isJalaliLeap(jy) ? 366 : 365; } }
  let jm = 1;
  while (days >= jalaliMonthDays(jy, jm)) { days -= jalaliMonthDays(jy, jm); jm++; }
  return { year: jy, month: jm, day: days + 1 };
}
