/**
 * All bot-facing strings, Persian (fa-IR). Code/docs stay in English.
 * Callback data uses short opaque tokens (64-byte Telegram limit, PLAN §1).
 */
export const fa = {
  welcome: (name?: string) =>
    `سلام${name ? ` ${name}` : ""} 👋\nبه بات رویدادهای دانشگاه خوارزمی خوش آمدید.\n\nاز منوی زیر می‌توانید فعالیت موردنظرتان را پیدا و ثبت‌نام کنید، فعالیت بسازید یا اطلاعات شخصی‌تان را مدیریت کنید.`,
  mainMenu: "منوی اصلی",
  findActivity: "🔍 پیدا کردن فعالیت و ثبت‌نام",
  createActivity: "➕ ساخت فعالیت",
  myInfo: "👤 اطلاعات شخصی من",
  comingSoon: "این بخش هنوز در حال توسعه است و به‌زودی فعال می‌شود. 🙏",
  unknownCommand: "دستور شناخته نشد. از منوی اصلی ادامه دهید:",
  help: "برای شروع /start را بزنید و از منوی اصلی استفاده کنید.",
  // --- Phase 1: profile + linking (PLAN §3) ---
  yourInfo: "اطلاعات شخصی شما:",
  editProfile: "✏️ ویرایش اطلاعات",
  chooseField: "کدام مورد را می‌خواهید ویرایش کنید؟",
  back: "↩️ بازگشت",
  cancel: "❌ انصراف",
  cancelled: "عملیات لغو شد.",
  saved: (field: string, value: string) => `«${field}» به «${value}» به‌روزرسانی شد.`,
  saveValue: (key: string, value: string) => `«${key}» به «${value}» به‌روزرسانی شد.`,
  backToMenu: "‹ بازگشت به منوی اصلی",
  linkAccount: "🔗 اتصال حساب دیگر",
  unlinkAccount: "🔌 قطع اتصال این حساب",
  deleteData: "🗑️ حذف اطلاعات من",
  linkCodeHint: "برای اتصال یک حساب دیگر، از بخش اتصال حساب در همین حساب یک «کد اتصال» بگیرید و آن را در حساب جدید با دستور /link CODE وارد کنید. کد ۱۰ دقیقه اعتبار دارد.",
  linkCode: (code: string) => `کد اتصال شما (۱۰ دقیقه اعتبار دارد):\n\n${code}\n\nاین کد را در حساب جدید با دستور زیر وارد کنید:\n/link ${code}`,
  linkWithCode: (code: string) => `در حال اتصال حساب شما با کد ${code}…`,
  linked: "حساب جدید با موفقیت به اطلاعات شخصی شما متصل شد. ✅",
  linkInvalid: "کد اتصال معتبر نیست یا منقضی شده است. ❌",
  confirmUnlink: "آیا مطمئنید می‌خواهید اتصال این حساب (تلگرام) قطع شود؟ اطلاعات شخصی شما حذف نمی‌شود و با یک کد اتصال می‌توانید دوباره وصل شوید.",
  yesUnlink: "بله، قطع شود",
  unlinked: "اتصال این حساب قطع شد. اطلاعات شخصی شما حفظ شده است.",
  confirmDelete: "⚠️ این عمل همه اطلاعات شخصی شما (پروفایل و حساب‌های متصل) را برای همیشه حذف می‌کند و قابل برگشت نیست. ادامه می‌دهید؟",
  yesDelete: "بله، همه را حذف کن",
  deleted: "همه اطلاعات شما حذف شد.",
} as const;

/** Callback tokens — keep short, never embed raw ids longer than needed. */
export const cb = {
  menu: "m",
  find: "f",
  create: "c",
  info: "i",
  editProfile: "pe",
  linkAccount: "la",
  unlinkAccount: "ua",
  deleteData: "dd",
  confirmUnlink: "cu",
  confirmDelete: "cd",
  cancelFlow: "x",
  backToMenu: "b",
} as const;

/**
 * Parse callback data into a discriminated union.
 * Formats: single-letter tokens, `pf:<fieldKey>`, `pc:<fieldKey>:<value>`.
 */
export type ParsedCallback =
  | { kind: "menu" | "find" | "create" | "info" | "editProfile" | "linkAccount" | "unlinkAccount" | "deleteData" | "confirmUnlink" | "confirmDelete" | "cancelFlow" | "backToMenu" }
  | { kind: "profileField"; key: string }
  | { kind: "profileChoice"; key: string; value: string }
  | { kind: "unknown" };

export function parseCallback(data: string): ParsedCallback {
  const pf = data.match(/^pf:([a-z_]+)$/);
  if (pf) return { kind: "profileField", key: pf[1]! };
  const pc = data.match(/^pc:([a-z_]+):([a-z_]+)$/);
  if (pc) return { kind: "profileChoice", key: pc[1]!, value: pc[2]! };
  switch (data) {
    case cb.menu: return { kind: "menu" };
    case cb.find: return { kind: "find" };
    case cb.create: return { kind: "create" };
    case cb.info: return { kind: "info" };
    case cb.editProfile: return { kind: "editProfile" };
    case cb.linkAccount: return { kind: "linkAccount" };
    case cb.unlinkAccount: return { kind: "unlinkAccount" };
    case cb.deleteData: return { kind: "deleteData" };
    case cb.confirmUnlink: return { kind: "confirmUnlink" };
    case cb.confirmDelete: return { kind: "confirmDelete" };
    case cb.cancelFlow: return { kind: "cancelFlow" };
    case cb.backToMenu: return { kind: "backToMenu" };
    default: return { kind: "unknown" };
  }
}
