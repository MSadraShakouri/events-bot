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
    title: "⭐ پایه",
    keys: ["first_name", "last_name", "student_number", "phone_number", "field_of_study", "education_level", "entry_year"],
  },
  {
    title: "📋 مشخصات فردی",
    keys: ["gender", "national_id", "date_of_birth", "father_name", "dormitory_residency"],
  },
  { title: "💳 اضافی", keys: ["medical_info", "bank_card_number"] },
];

/** All fields in importance order (fundamental first). */
export const ORDERED_FIELDS: ProfileField[] = FIELD_GROUPS.flatMap((g) =>
  g.keys.map((k) => FIELD_BY_KEY.get(k)).filter((f): f is ProfileField => Boolean(f)),
);

/**
 * Info panel: grouped by importance, fundamental first. Only filled fields
 * are listed (one emoji per field); an empty group collapses to one line
 * instead of a dump of empty rows. No progress bar / counter chrome.
 */
export function profileSummary(profile: Record<string, string | null>): string {
  const fundamental = FIELD_GROUPS[0]!.keys;
  const missingFundamental = fundamental
    .map((k) => FIELD_BY_KEY.get(k))
    .filter((f): f is ProfileField => f !== undefined && !profile[f.key])
    .map((f) => (f as ProfileField).labelFa);

  const anyFilled = PROFILE_FIELDS.some((f) => profile[f.key]);
  if (!anyFilled) {
    return [
      "👤 اطلاعات شخصی من",
      "",
      "هنوز چیزی ثبت نشده.",
      "",
      "اول پایه را کامل کن — برای بیشتر ثبت‌نام‌ها همین‌ها لازم است:",
      "⭐ نام، شماره دانشجویی و شماره موبایل",
      "",
      "برای شروع «✏️ ویرایش اطلاعات» را بزن.",
    ].join("\n");
  }

  const out: string[] = ["👤 اطلاعات شخصی من", ""];
  for (const group of FIELD_GROUPS) {
    const filled = group.keys
      .map((k) => FIELD_BY_KEY.get(k))
      .filter((f): f is ProfileField => f !== undefined && Boolean(profile[f.key])) as ProfileField[];
    out.push(group.title);
    if (filled.length === 0) {
      out.push("— ثبت نشده");
    } else {
      for (const f of filled) {
        let v = displayValue(f!, profile[f.key] ?? null);
        if (v.length > 40) v = v.slice(0, 40) + "…";
        out.push(`${f!.emoji} ${f!.labelFa}: ${v}`);
      }
    }
    out.push("");
  }
  out.push(
    missingFundamental.length > 0
      ? `⚠️ پایه ناقص است: ${missingFundamental.join("، ")}`
      : "✅ پایه کامل است.",
  );
  return out.join("\n").trimEnd();
}
