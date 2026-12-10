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

const simpleText = (label: string): ProfileField => ({
  key: "",
  labelFa: label,
  emoji: "",
  kind: "text",
  validate: nonEmpty(label),
});
void simpleText;

export const PROFILE_FIELDS: ProfileField[] = [
  { key: "first_name", emoji: "🧍", labelFa: "نام", kind: "text", validate: nonEmpty("نام") },
  { key: "last_name", emoji: "🏷️", labelFa: "نام خانوادگی", kind: "text", validate: nonEmpty("نام خانوادگی") },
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
      { value: "associate", labelFa: "کاردانی" },
      { value: "bachelor", labelFa: "کارشناسی" },
      { value: "master", labelFa: "کارشناسی ارشد" },
      { value: "phd", labelFa: "دکتری" },
    ],
  },
  { key: "field_of_study", emoji: "📚", labelFa: "رشته تحصیلی", kind: "text", validate: nonEmpty("رشته تحصیلی") },
  {
    key: "entry_year", emoji: "🗓️",
    labelFa: "سال ورود به دانشگاه",
    kind: "text",
    validate: (v) => (/^\d{4}$/.test(v) && Number(v) >= 1370 && Number(v) <= 1450 ? null : "سال ورود باید یک عدد ۴ رقمی معتبر باشد، مثلاً ۱۴۰۳."),
  },
  {
    key: "phone_number", emoji: "📱",
    labelFa: "شماره موبایل",
    kind: "text",
    validate: (v) => (/^09\d{9}$/.test(v) ? null : "شماره موبایل باید با 09 شروع و ۱۱ رقم باشد، مثلاً 09123456789."),
  },
  {
    key: "student_number", emoji: "🎫",
    labelFa: "شماره دانشجویی",
    kind: "text",
    validate: (v) => (/^\d{5,15}$/.test(v) ? null : "شماره دانشجویی باید ۵ تا ۱۵ رقم باشد."),
  },
  {
    key: "national_id", emoji: "🪪",
    labelFa: "شماره ملی",
    kind: "text",
    validate: (v) => (/^\d{10}$/.test(v) ? null : "شماره ملی باید دقیقاً ۱۰ رقم باشد."),
  },
  { key: "father_name", emoji: "👪", labelFa: "نام پدر", kind: "text", validate: nonEmpty("نام پدر") },
  {
    key: "date_of_birth", emoji: "🎂",
    labelFa: "تاریخ تولد",
    kind: "text",
    validate: (v) => {
      const m = v.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
      if (!m) return "تاریخ تولد را به شکل YYYY/MM/DD بنویسید، مثلاً 1384/05/12.";
      const [, y, mo, d] = m;
      const yy = Number(y), mm = Number(mo), dd = Number(d);
      return yy >= 1330 && yy <= 1420 && mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31 ? null : "تاریخ تولد معتبر نیست.";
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
    normalize: (v) => v.replace(/[\s-]/g, ""),
    validate: (v) => (/^\d{16}$/.test(v.replace(/[\s-]/g, "")) ? null : "شماره کارت باید دقیقاً ۱۶ رقم باشد."),
  },
];

export const FIELD_BY_KEY = new Map(PROFILE_FIELDS.map((f) => [f.key, f]));
export const FIELD_INDEX = new Map(PROFILE_FIELDS.map((f, i) => [f.key, i]));

/** Persian display value for a stored profile value (choice → label, card → masked). */
export function displayValue(field: ProfileField, value: string | null | undefined): string {
  if (!value) return "—";
  if (field.key === "bank_card_number") return `•••• ${value.slice(-4)}`;
  if (field.options) return field.options.find((o) => o.value === value)?.labelFa ?? value;
  return value;
}

/** Progress bar for labelFa completion, 10 cells. */
export function progressBar(filled: number, total: number): string {
  const cells = 10;
  const on = Math.round((filled / total) * cells);
  return "█".repeat(on) + "⬜".repeat(cells - on);
}

/**
 * Compact info panel (not a 14-line dump): header + progress, then ONLY the
 * filled fields with their emojis; empties collapse to a single count line.
 */
export function profileSummary(profile: Record<string, string | null>): string {
  const filled = PROFILE_FIELDS.filter((f) => profile[f.key]);
  const empty = PROFILE_FIELDS.length - filled.length;
  const head = `👤 اطلاعات من\n━━━━━━━━━━\n✅ ${filled.length}/${PROFILE_FIELDS.length} تکمیل  ${progressBar(filled.length, PROFILE_FIELDS.length)}`;
  if (filled.length === 0) {
    return `${head}\n\nهنوز چیزی ثبت نشده.\nبرای شروع، «✏️ ویرایش اطلاعات» را بزن.`;
  }
  const lines = filled.map((f) => {
    let v = displayValue(f, profile[f.key] ?? null);
    if (v.length > 40) v = v.slice(0, 40) + "…";
    return `${f.emoji} ${f.labelFa}: ${v}`;
  });
  const tail = empty > 0 ? `\n\n⬜ ${empty} مورد خالی` : `\n\n🎉 همه موارد کامل است!`;
  return `${head}\n\n${lines.join("\n")}${tail}`;
}
