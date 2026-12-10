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
} as const;

/** Callback tokens — keep short, never embed raw ids longer than needed. */
export const cb = {
  menu: "m",
  find: "f",
  create: "c",
  info: "i",
} as const;
