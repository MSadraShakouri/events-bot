/**
 * The 14 reusable profile fields (PLAN §3). Pure definitions + validation —
 * no DB, no platform code. Only these fields are saved to the profile;
 * all other form answers stay attached to their application.
 */

export interface ChoiceOption {
  value: string;
  labelFa: string;
}

export interface ProfileField {
  key: string;
  labelFa: string;
  /** Single emoji shown next to the field everywhere (info panel + edit grid). */
  emoji: string;
  kind: "text" | "choice";
  options?: ChoiceOption[];
  /** Returns an error message (Persian) or null if valid. Input is pre-trimmed. */
  validate?: (input: string) => string | null;
  /** Normalize before storage (e.g. strip spaces from card numbers). */
  normalize?: (input: string) => string;
}

const nonEmpty = (label: string) => (input: string) =>
  input.length === 0 ? `${label} نمی‌تواند خالی باشد.` : input.length > 100 ? `${label} خیلی طولانی است (حداکثر ۱۰۰ کاراکتر).` : null;

/**
 * Digit normalization: Persian (۰-۹) + Arabic (٠-٩) → Latin (0-9).
 * Applied to every numeric input before validation/storage (spec §5).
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

/**
 * Name normalization: Arabic letterforms ي/ك → Persian ی/ک.
 * ئ (U+0626), ة and ZWNJ (‌) are kept untouched — only ي/ك (and ؤ/إ/أ) map.
 */
export function normalizeName(s: string): string {
  return s
    .replace(/ي/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/ؤ/g, "و")
    .replace(/إ/g, "ا")
    .replace(/أ/g, "ا")
    .replace(/ٱ/g, "ا")
    .replace(/\s+/g, " ")
    .trim();
}

/** Resolve 2-/3-digit year prefixes: 99 -> 1399, 399 -> 1399, 04 -> 1404. */
export function expandYear(digits: string): string {
  if (digits.length === 2) return (Number(digits) <= 50 ? "14" : "13") + digits;
  if (digits.length === 3) return "1" + digits;
  return digits;
}

/**
 * Phone canonicalization: any accepted form
 * (0912…, 912…, +98912…, 0098912…, Persian digits)
 * → stored canonical "912…" (no leading zero, no country code).
 * displayValue renders it back as 0912… everywhere.
 */
export function canonicalPhone(raw: string): string | null {
  let s = toLatinDigits(raw).replace(/[\s-]/g, "");
  if (s.startsWith("+98")) s = s.slice(3);
  else if (s.startsWith("0098")) s = s.slice(4);
  else if (s.startsWith("98") && s.length >= 12) s = s.slice(2);
  if (s.startsWith("0")) s = s.slice(1);
  return /^9\d{9}$/.test(s) ? s : null;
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

export interface ParsedBirthday {
  year: number;
  month: number;
  day: number;
  /** Persian-digits display with month name: «۱۲ مهر ۱۳۸۴». */
  display: string;
  /** 2-digit (or 3-digit) year was expanded — needs confirmation button. */
  expanded: boolean;
}

/**
 * Parse Jalali birthday input `YYYY/MM/DD` (separators `/ - .` or spaces).
 * Accepts Persian/Arabic/English digits and 2-digit years.
 * Returns error text (Persian) when invalid.
 */
export function parseBirthday(raw: string, nowYear: number = 1410): ParsedBirthday | string {
  const s = toLatinDigits(raw).trim();
  // Missing year: exactly two numbers (07/12) — must error before the
  // general regex, which would otherwise split it as Y/M/D (07 / 1 / 2).
  if (/^\d{1,2}\s*[\/.\-]\s*\d{1,2}$/.test(s) || /^\d{1,2}\s+\d{1,2}$/.test(s)) {
    return "سال را هم بنویسید. مثلاً: ۱۳۸۴/۰۷/۱۲";
  }
  const m = s.match(/^(\d{2,4})\s*[\/.\-]?\s*(\d{1,2})\s*[\/.\-]?\s*(\d{1,2})$/);
  if (!m) {
    return "تاریخ تولد را به شکل YYYY/MM/DD بنویسید، مثلاً ۱۳۸۴/۰۷/۱۲";
  }
  const [, yRaw, moRaw, dRaw] = m;
  const expanded = yRaw!.length < 4;
  const year = Number(expandYear(yRaw!));
  const month = Number(moRaw);
  const day = Number(dRaw);
  const maxDay = jalaliMonthDays(year, month);
  if (year < nowYear - 100 || year > nowYear || month < 1 || month > 12 || day < 1 || day > maxDay) {
    return "تاریخ تولد معتبر نیست. توجه کنید: ۶ ماه اول ۳۱ روز، ۵ ماه بعد ۳۰ روز و اسفند ۲۹ یا ۳۰ روز است.";
  }
  return {
    year,
    month,
    day,
    display: `${toPersianDigits(String(day))} ${JALALI_MONTH_NAMES[month - 1]} ${toPersianDigits(String(year))}`,
    expanded,
  };
}

const simpleText = (label: string): ProfileField => ({
  key: "",
  labelFa: label,
  emoji: "",
  kind: "text",
  validate: nonEmpty(label),
});
void simpleText;

export const PROFILE_FIELDS: ProfileField[] = [
  { key: "first_name", emoji: "🧍", labelFa: "نام", kind: "text", normalize: normalizeName, validate: nonEmpty("نام") },
  { key: "last_name", emoji: "🏷️", labelFa: "نام خانوادگی", kind: "text", normalize: normalizeName, validate: nonEmpty("نام خانوادگی") },
  {
    key: "gender", emoji: "🚻",
    labelFa: "جنسیت",
    kind: "choice",
    options: [
      { value: "male", labelFa: "مرد" },
      { value: "female", labelFa: "زن" },
    ],
  },
  {
    key: "education_level", emoji: "🎓",
    labelFa: "مقطع تحصیلی",
    kind: "choice",
    options: [
      // NOTE: "associate/کاردانی" removed from options (was requested out).
      // Old stored values still render via displayValue fallback.
      { value: "bachelor", labelFa: "کارشناسی" },
      { value: "master", labelFa: "کارشناسی ارشد" },
      { value: "phd", labelFa: "دکتری" },
    ],
  },
  { key: "field_of_study", emoji: "📚", labelFa: "رشته تحصیلی", kind: "text", normalize: normalizeName, validate: nonEmpty("رشته تحصیلی") },
  {
    key: "entry_year", emoji: "🗓️",
    labelFa: "سال ورود به دانشگاه",
    kind: "text",
    normalize: (v) => expandYear(toLatinDigits(v).replace(/[^0-9]/g, "")),
    validate: (v) => {
      const d = toLatinDigits(v).replace(/[^0-9]/g, "");
      if (!/^(\d{2}|\d{3}|\d{4})$/.test(d)) return "سال ورود را درست بنویسید، مثلاً ۱۳۹۹ یا ۹۹.";
      const y = Number(expandYear(d));
      return y >= 1370 && y <= 1450 ? null : "سال ورود باید بین ۱۳۷۰ تا ۱۴۵۰ باشد.";
    },
  },
  {
    key: "phone_number", emoji: "📱",
    labelFa: "شماره موبایل",
    kind: "text",
    normalize: (v) => canonicalPhone(v) ?? toLatinDigits(v).replace(/[\s-]/g, ""),
    validate: (v) => (canonicalPhone(v) !== null ? null : "شماره موبایل معتبر نیست. مثلاً: 09123456789"),
  },
  {
    key: "student_number", emoji: "🎫",
    labelFa: "شماره دانشجویی",
    kind: "text",
    normalize: (v) => toLatinDigits(v).replace(/[\s-]/g, ""),
    validate: (v) => (/^\d{5,15}$/.test(toLatinDigits(v).replace(/[\s-]/g, "")) ? null : "شماره دانشجویی باید ۵ تا ۱۵ رقم باشد."),
  },
  {
    key: "national_id", emoji: "🪪",
    labelFa: "شماره ملی",
    kind: "text",
    normalize: (v) => toLatinDigits(v).replace(/[\s-]/g, ""),
    validate: (v) => (/^\d{10}$/.test(toLatinDigits(v).replace(/[\s-]/g, "")) ? null : "شماره ملی باید دقیقاً ۱۰ رقم باشد."),
  },
  { key: "father_name", emoji: "👪", labelFa: "نام پدر", kind: "text", normalize: normalizeName, validate: nonEmpty("نام پدر") },
  {
    key: "date_of_birth", emoji: "🎂",
    labelFa: "تاریخ تولد",
    kind: "text",
    normalize: (v) => {
      const p = parseBirthday(v);
      return typeof p === "string" ? toLatinDigits(v) : `${p.year}/${String(p.month).padStart(2, "0")}/${String(p.day).padStart(2, "0")}`;
    },
    validate: (v) => {
      const p = parseBirthday(v);
      return typeof p === "string" ? p : null;
    },
  },
  {
    key: "dormitory_residency", emoji: "🏠",
    labelFa: "وضعیت خوابگاه",
    kind: "choice",
    options: [
      { value: "dorm", labelFa: "خوابگاهی" },
      { value: "non_dorm", labelFa: "غیرخوابگاهی" },
    ],
  },
  {
    key: "medical_info", emoji: "🏥",
    labelFa: "اطلاعات پزشکی",
    kind: "text",
    validate: (v) => (v.length > 500 ? "اطلاعات پزشکی خیلی طولانی است (حداکثر ۵۰۰ کاراکتر)." : null),
  },
  {
    key: "bank_card_number", emoji: "💳",
    labelFa: "شماره کارت بانکی",
    kind: "text",
    normalize: (v) => toLatinDigits(v).replace(/[\s-]/g, ""),
    validate: (v) => (/^\d{16}$/.test(toLatinDigits(v).replace(/[\s-]/g, "")) ? null : "شماره کارت باید دقیقاً ۱۶ رقم باشد."),
  },
];

export const FIELD_BY_KEY = new Map(PROFILE_FIELDS.map((f) => [f.key, f]));
export const FIELD_INDEX = new Map(PROFILE_FIELDS.map((f, i) => [f.key, i]));

/**
 * Persian display value for a stored profile value.
 * - phone: stored "912…" → displayed "0912…" (English digits)
 * - bank card: masked "•••• 1234" (English digits)
 * - birthdate: "۱۲ مهر ۱۳۸۴" (Persian digits + month name)
 * - other numbers (year, student, national): Persian digits
 * - choices: label; legacy stored values (associate) still render
 */
export function displayValue(field: ProfileField, value: string | null | undefined): string {
  if (!value) return "—";
  if (field.key === "education_level" && value === "associate") return "کاردانی";
  if (field.key === "bank_card_number") return `•••• ${value.slice(-4)}`;
  if (field.key === "phone_number") return `0${value}`;
  if (field.key === "date_of_birth") {
    const parsed = parseBirthday(value);
    if (typeof parsed !== "string") return parsed.display;
    return value;
  }
  if (field.options) return field.options.find((o) => o.value === value)?.labelFa ?? value;
  if (field.key === "student_number" || field.key === "national_id" || field.key === "entry_year") {
    return toPersianDigits(value);
  }
  return value;
}

/**
 * Importance groups — fundamental first. Most registration forms only need
 * the "پایه" group; personal details come next; medical/bank card are
 * only asked when a form actually needs them. Both the info panel and the
 * edit grid follow this order (fundamental higher).
 */
export interface FieldGroup {
  title: string;
  keys: string[];
}

export const FIELD_GROUPS: FieldGroup[] = [
  {
    title: "پایه",
    keys: ["first_name", "last_name", "student_number", "phone_number", "field_of_study", "education_level", "entry_year"],
  },
  {
    title: "مشخصات فردی",
    keys: ["gender", "national_id", "date_of_birth", "father_name", "dormitory_residency"],
  },
  { title: "اضافی", keys: ["medical_info", "bank_card_number"] },
];

/** All fields in importance order (fundamental first). */
export const ORDERED_FIELDS: ProfileField[] = FIELD_GROUPS.flatMap((g) =>
  g.keys.map((k) => FIELD_BY_KEY.get(k)).filter((f): f is ProfileField => Boolean(f)),
);

/**
 * Info panel: ALL 14 fields, grouped by importance, fundamental first.
 * Per line exactly one leading emoji — the field's own emoji when filled,
 * ❌ when empty:  🧍 نام: Sadra   ·   ❌ شماره دانشجویی
 * No progress bar, no counters, no collapsed groups — the user sees the
 * whole profile at a glance and instantly spots what is missing.
 */
export function profileSummary(profile: Record<string, string | null>): string {
  const out: string[] = ["👤 اطلاعات شخصی من", ""];
  for (const group of FIELD_GROUPS) {
    out.push(group.title);
    for (const key of group.keys) {
      const f = FIELD_BY_KEY.get(key);
      if (!f) continue;
      const raw = profile[f.key];
      if (raw) {
        let v = displayValue(f, raw);
        if (v.length > 40) v = v.slice(0, 40) + "…";
        out.push(`${f.emoji} ${f.labelFa}: ${v}`);
      } else {
        out.push(`❌ ${f.labelFa}`);
      }
    }
    out.push("");
  }
  return out.join("\n").trimEnd();
}

/** Escape user data for rich HTML output. */
function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Rich HTML for the info panel (Bot API 10.1 `sendRichMessage`): bold
 * title, section headings, dividers between groups. Same content/order
 * as {@link profileSummary} — plain text is the fallback everywhere.
 */
export function profileSummaryHtml(profile: Record<string, string | null>): string {
  const out: string[] = ["<h3>👤 اطلاعات شخصی من</h3>"];
  FIELD_GROUPS.forEach((group, gi) => {
    if (gi > 0) out.push("<hr/>");
    out.push(`<h4>${escapeHtml(group.title)}</h4>`);
    for (const key of group.keys) {
      const f = FIELD_BY_KEY.get(key);
      if (!f) continue;
      const raw = profile[f.key];
      if (raw) {
        let v = displayValue(f, raw);
        if (v.length > 40) v = v.slice(0, 40) + "…";
        out.push(`<p>${f.emoji} ${escapeHtml(f.labelFa)}: ${escapeHtml(v)}</p>`);
      } else {
        out.push(`<p>❌ ${escapeHtml(f.labelFa)}</p>`);
      }
    }
  });
  return out.join("");
}
