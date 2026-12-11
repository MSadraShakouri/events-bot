/**
 * All bot-facing strings, Persian (fa-IR). Code/docs stay in English.
 * Callback data uses short opaque tokens (64-byte Telegram limit, PLAN §1).
 */
export const fa = {
  welcome: (name?: string) =>
    `سلام${name ? ` ${name}` : ""} 👋\nبه بات رویدادهای دانشگاه خوارزمی خوش آمدید.\n\nاز منوی زیر می‌توانید فعالیت موردنظرتان را پیدا و ثبت‌نام کنید، فعالیت بسازید یا اطلاعات شخصی‌تان را مدیریت کنید.`,
  mainMenu: "🏠 منوی اصلی\n\nچه کاری می‌خواهید انجام دهید؟ 👇",
  findActivity: "🔍 پیدا کردن فعالیت و ثبت‌نام",
  createActivity: "🎪 فعالیت‌های من",
  myInfo: "👤 اطلاعات شخصی من",
  comingSoon: "این بخش هنوز در حال توسعه است و به‌زودی فعال می‌شود. 🙏",
  unknownCommand: "دستور شناخته نشد. از منوی اصلی ادامه دهید:",
  help: "برای شروع /start را بزنید و از منوی اصلی استفاده کنید.",
  // --- Phase 1: profile + linking (PLAN §3) ---
  yourInfo: "👤 اطلاعات شخصی من",
  crumbMenu: "🏠 منو",
  crumbInfo: "🏠 منو › اطلاعات من",
  crumbEdit: "🏠 منو › اطلاعات من › ویرایش",
  crumbAdvanced: "🏠 منو › اطلاعات من › پیشرفته",
  crumbCreate: "🏠 منو › فعالیت‌های من",
  crumbForms: "🏠 منو › ساخت فعالیت › فرم‌ها",
  toastSaved: "✅ ذخیره شد",
  toastSavedField: (field: string, value: string) => `✅ «${field}» به «${value}» به‌روزرسانی شد`,
  editProfile: "✏️ ویرایش اطلاعات",
  chooseField: "✏️ ویرایش اطلاعات\n\nکدام مورد را می‌خواهید ویرایش کنید؟\nوضعیت هر مورد با آیکونش مشخص است: آیکون خودِ مورد یعنی پر شده، ❌ یعنی خالی.",
  yourInfoHtml: "<h3>👤 اطلاعات شخصی من</h3>",
  chooseFieldHtml: "<h3>✏️ ویرایش اطلاعات</h3><p>کدام مورد را می‌خواهید ویرایش کنید؟</p><p>آیکون خودِ مورد یعنی پر شده، ❌ یعنی خالی.</p>",
  mainMenuHtml: "<h3>🏠 منوی اصلی</h3><blockquote>چه کاری می‌خواهید انجام دهید؟ 👇</blockquote>",
  advancedHtml: "<h3>⚙️ پیشرفته</h3><blockquote>🔗 اتصال تلگرام و بله: دو طرفه و برابر — در هر پلتفرم کد بسازید و در پلتفرم دیگر وارد کنید تا هر دو حساب یک انسان و یک پروفایل باشند.</blockquote><p>🆘 <b>بازیابی حساب:</b> اگر به حساب قبلی دسترسی ندارید، درخواست می‌فرستید و مالک بات بعد از بررسی منتقلش می‌کند.</p><p>🔌 <b>قطع اتصال:</b> جدا کردن همین حساب (اطلاعات می‌ماند)</p>",
  welcomeHtml: (name?: string) =>
    `${name ? `<p><b>سلام${name} 👋</b></p>` : "<p><b>سلام 👋</b></p>"}<p>به بات رویدادهای دانشگاه خوارزمی خوش آمدید.</p><blockquote>از منوی زیر می‌توانید فعالیت موردنظرتان را پیدا و ثبت‌نام کنید، فعالیت بسازید یا اطلاعات شخصی‌تان را مدیریت کنید.</blockquote>`,
  crumbHtml: (crumb: string) => `<i>${crumb}</i>` ,
  /** Prefix with breadcrumb for both plain + rich paths. */
  crumbLine: (crumb: string, body: string) => `${crumb}\n\n${body}`,
  /** Rich-variant breadcrumb: block element so the line always breaks. */
  crumbLineHtml: (crumb: string, body: string) => `<p><i>${crumb}</i></p>${body}`,
  linkCodeHtml: (code: string, other: string) =>
    `<p>این کد فقط برای پلتفرم دیگر (${other}) است — تلگرام و بله دو طرفه و برابرند.</p><p>کد را در حساب ${other} خود با دستور زیر وارد کنید. کد ۱۰ دقیقه اعتبار دارد و فقط یک‌بار قابل استفاده است.</p><code>${code}</code>`,
  linkedAccountsHtml: (telegram: string, bale: string) =>
    `<p>حساب‌های متصل شما:</p><p>${telegram}</p><p>${bale}</p>`,
  advanced: "⚙️ پیشرفته",
  advancedHint: "⚙️ پیشرفته\n\n🔗 اتصال تلگرام و بله: دو طرفه و برابر — در هر پلتفرم کد بسازید و در پلتفرم دیگر وارد کنید تا هر دو حساب یک انسان و یک پروفایل باشند.\n\n🆘 بازیابی حساب: اگر به حساب قبلی دسترسی ندارید، درخواست می‌فرستید و مالک بات بعد از بررسی منتقلش می‌کند.\n\n🔌 قطع اتصال: جدا کردن همین حساب (اطلاعات می‌ماند)",
  back: "↩️ بازگشت",
  home: "🏠 منوی اصلی",
  createForm: "📝 ساخت فرم جدید",
  myForms: "📋 فرم‌های من",
  formCreated: (title: string) => `✅ فرم «${title}» ساخته شد.`,
  formAskTitle: "عنوان فرم را بنویسید (حداکثر ۸۰ کاراکتر):",
  formFieldsReady: "فرم ساخته شد. اکنون سوال‌ها را از خانه فرم اضافه کنید.",
  formHome: "خانه فرم",
  formAddQuestion: "➕ افزودن سوال",
  formUseProfile: "👤 استفاده از اطلاعات پروفایل من",
  formPreviewButton: "👁️ پیش‌نمایش",
  formProfileTitle: "اطلاعات پروفایل را انتخاب کنید",
  formProfileHint: "می‌توانید چند مورد را هم‌زمان انتخاب کنید. نام و نام خانوادگی همیشه با هم انتخاب یا حذف می‌شوند.",
  formProfileFullName: "نام و نام خانوادگی",
  formProfileSave: "✅ ذخیره و ادامه",
  formFieldType: "نوع سوال را انتخاب کنید:",
  formAskLabel: "متن سوال را بنویسید:",
  formAskRequired: "این سوال اجباری است؟",
  requiredYes: "اجباری",
  requiredNo: "اختیاری",
  formAskOptions: "گزینه‌ها را با کاما (،) بنویسید؛ دست‌کم دو گزینه:",
  formAskCondition: "این سوال فقط پس از پاسخ «بله» به سوال بله/خیر قبلی نمایش داده شود؟",
  conditionYes: "فقط پس از «بله»",
  conditionNo: "همیشه نمایش بده",
  formSavedField: (label: string) => `✅ «${label}» به فرم اضافه شد.`,
  formsEmpty: "فرم‌ها فقط داخل فعالیت ساخته می‌شوند. از «🎪 فعالیت‌های من» یک فعالیت را باز کنید.",
  formsTitle: "📋 فرم‌های من",
  formFieldsList: "📋 لیست سوال‌ها",
  formEditTitle: "عنوان فرم",
  formEditIntro: "مقدمه",
  formEditOutro: "متن پایان",
  formAskMetaTitle: "عنوان جدید فرم را بنویسید (۲ تا ۸۰ کاراکتر):",
  formAskMetaIntro: "متن مقدمه را بنویسید (حداکثر ۱۰۰۰ کاراکتر):",
  formAskMetaOutro: "متن پایان را بنویسید (حداکثر ۱۰۰۰ کاراکتر):",
  formMetaSaved: "✅ ذخیره شد.",
  formMoveUp: "⬆️ یک قدم بالا",
  formMoveDown: "⬇️ یک قدم پایین",
  formMoveFirst: "⏫ انتقال به اول",
  formMoveLast: "⏬ انتقال به انتها",
  formDeleteField: "🗑️ حذف سوال",
  formDeleteConfirm: "🗑️ بله، حذف کن",
  formDeleteFinal: "🗑️ بله، برای همیشه حذف کن",
  formDeleteAsk1: "⚠️ این سوال حذف می‌شود. ادامه می‌دهید؟",
  formDeleteAsk2: "⚠️ مطمئنید؟ این سوال برای همیشه حذف می‌شود.",
  clearField: "❌ خالی کردن",
  clearConfirm1: "❌ بله، خالی کن",
  clearConfirm2: "🗑️ بله، برای همیشه خالی کن",
  clearAsk1: "⚠️ این مقدار خالی می‌شود. ادامه می‌دهید؟",
  clearAsk2: "⚠️ مطمئنید؟ این مقدار برای همیشه پاک می‌شود.",
  currentValue: (value: string) => `مقدار فعلی: ${value}`,
  noValueYet: "هنوز مقداری ثبت نشده است.",
  formPagePrev: "⬅️ قبلی",
  formPageNext: "➡️ بعدی",
  formFieldDeleted: "🗑️ سوال حذف شد.",
  formMoveBlocked: "این جابه‌جایی ترتیب شرطی سوال‌ها را به هم می‌زند؛ اول سوال وابسته را جابه‌جا کنید.",
  formDeleteBlocked: "سوال‌های دیگری به این سوال وابسته‌اند؛ اول شرط آن‌ها را حذف کنید.",
  backToFieldList: "↩️ بازگشت به لیست سوال‌ها",
  formFieldsEmpty: "هنوز سوالی به این فرم اضافه نشده است.",
  formPreview: (title: string, lines: string[], intro?: string | null, outro?: string | null) =>
    `پیش‌نمایش «${title}»\n\n${intro ? `${intro}\n\n` : ""}${lines.join("\n") || fa.formFieldsEmpty}${outro ? `\n\n${outro}` : ""}`,
  formPreviewHtml: (title: string, lines: string[], intro?: string | null, outro?: string | null) => {
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return `<h3>👁️ پیش‌نمایش فرم</h3><p><b>${esc(title)}</b></p>${intro ? `<p>${esc(intro)}</p>` : ""}${lines.length ? lines.map((l) => `<p>${esc(l)}</p>`).join("") : `<p>${fa.formFieldsEmpty}</p>`}${outro ? `<p>${esc(outro)}</p>` : ""}`;
  },
  // --- Phase 3: events, discovery, organizations ---
  crumbEvents: "🏠 منو › فعالیت‌های من",
  crumbFind: "🏠 منو › پیدا کردن فعالیت",
  myEvents: "🎪 فعالیت‌های من",
  createEvent: "➕ فعالیت جدید",
  eventsEmpty: "هنوز فعالیتی نساخته‌اید. با «➕ فعالیت جدید» شروع کنید.",
  showArchivedEvents: "🗄️ تمام‌شده و بایگانی",
  showActiveEvents: "🎪 فعالیت‌های جاری",
  archivedEventsEmpty: "فعالیت تمام‌شده یا بایگانی‌شده‌ای ندارید.",
  eventCreated: (title: string) => `✅ فعالیت «${title}» ساخته شد.`,
  eventAskTitle: "عنوان فعالیت را بنویسید (۲ تا ۱۲۰ کاراکتر):",
  eventEditTitle: "عنوان فعالیت",
  eventEditDesc: "توضیحات",
  eventEditLocation: "مکان",
  eventEditStart: "تاریخ شروع",
  eventReschedule: "🗓️ جابه‌جایی زمان",
  eventEditEnd: "تاریخ پایان",
  eventEditDates: "تاریخ‌ها",
  eventEditRegStart: "ثبت‌نام از",
  eventEditRegEnd: "ثبت‌نام تا",
  eventEditDuration: "الگوی مدت",
  eventAskRegStart: "تاریخ شروع ثبت‌نام را به شکل شمسی بنویسید (مثلاً ۱۴۰۵/۰۹/۲۵ ۱۰:۰۰ یا ۱۴۰۵/۰۲/۱۵ ۱۰:۰۰):",
  eventAskRegEnd: "تاریخ پایان ثبت‌نام را به شکل شمسی بنویسید (مثلاً ۱۴۰۵/۰۹/۲۵ ۱۴:۰۰ یا ۱۴۰۵/۰۲/۱۵ ۱۰:۰۰):",
  eventAskDurationSessions: "تعداد جلسات را بنویسید (۲ تا ۵۲):",
  eventDateConfirm: (label: string, display: string) => `${label}: ${display}\n\nدرست است؟\nاشتباه است؟ همین‌جا دوباره بنویسید، یا «✏️ اصلاح و دوباره نوشتن» را بزنید.`,
  eventDateConfirmHtml: (label: string, display: string) => `<p>${label}: <b>${display}</b></p><p>درست است؟ اشتباه است؟ همین‌جا دوباره بنویسید، یا <b>«✏️ اصلاح و دوباره نوشتن»</b> را بزنید.</p>`,
  eventDateOrderInvalid: "تاریخ پایان باید بعد از تاریخ شروع باشد.",
  regWindowInvalid: "بازه ثبت‌نام معتبر نیست: پایان ثبت‌نام باید بعد از شروع آن باشد.",
  durationOneDay: "یک‌روزه",
  durationMultiDay: "چندروزه",
  durationRecurring: "دوره‌ای",
  durationWholeSeries: "ثبت‌نام کل دوره",
  durationPerSession: "ثبت‌نام هر جلسه",
  durationCoversTitle: "ثبت‌نام برای کل دوره است یا هر جلسه جدا؟",
  durationPatternOneDay: "یک‌روزه",
  durationPatternMultiDay: "چندروزه",
  eventEditCapacity: "ظرفیت",
  eventEditTags: "برچسب‌ها",
  eventEditSupport: "تماس پشتیبانی",
  eventEditForm: "📝 فرم ثبت‌نام",
  eventForms: "📝 فرم‌های ثبت‌نام",
  eventFormsEmpty: "این فعالیت هنوز فرمی ندارد.",
  eventFormsHint: "فرم‌ها فقط زیر همین فعالیت‌اند؛ هر فعالیت چند فرم می‌تواند داشته باشد.",
  findTagsButton: "🏷️ فیلتر برچسب‌ها",
  orgModerateDenied: "فقط ادمین یا نماینده سازمان وابسته می‌تواند این فعالیت را پنهان یا بازیابی کند.",
  orgCreateNew: "🏢 ساخت سازمان جدید",
  eventOrgs: "🏢 سازمان‌ها",
  eventPublish: "🚀 انتشار",
  eventUnpublish: "↩️ بازگشت به پیش‌نویس",
  eventCancel: "لغو فعالیت",
  eventCancelConfirm: "بله، لغو شود",
  eventCancelFinal: "بله، برای همیشه لغو کن",
  eventCancelAsk1: "⚠️ این فعالیت لغو می‌شود و از دسترس خارج می‌شود. ادامه می‌دهید؟",
  eventCancelAsk2: "⚠️ مطمئنید؟ این فعالیت برای همیشه لغو می‌شود.",
  eventHide: "🙈 پنهان کردن",
  eventRestore: "👁️ بازیابی",
  eventAskDesc: "توضیحات فعالیت را بنویسید (حداکثر ۲۰۰۰ کاراکتر):",
  eventAskLocation: "مکان فعالیت را بنویسید:",
  eventAskStart: "تاریخ شروع را به شکل شمسی بنویسید (مثلاً ۱۴۰۵/۰۹/۲۵ ۱۰:۰۰ یا ۱۴۰۵/۰۲/۱۵ ۱۰:۰۰):",
  eventAskEnd: "تاریخ پایان را به شکل شمسی بنویسید (مثلاً ۱۴۰۵/۰۹/۲۵ ۱۴:۰۰ یا ۱۴۰۵/۰۲/۱۵ ۱۰:۰۰):",
  eventAskCapacity: "ظرفیت را به صورت عدد بنویسید:",
  eventAskTags: "برچسب‌ها را با کاما بنویسید (مثلاً: ورزش، آموزشی):",
  eventAskSupport: "آیدی پشتیبانی را بنویسید (با @ یا بدون آن):",
  eventSaved: "✅ ذخیره شد.",
  eventOrgsTitle: "🏢 سازمان‌های وابسته را انتخاب کنید",
  eventOrgsHint: "سازمان فقط هنگام انتشار لازم است؛ بدون سازمان هم می‌توانید فعالیت را بسازید. وابستگی یعنی نمایش زیر نام سازمان؛ تأیید انتشار جداگانه لازم است.",
  eventOrgPending: (n: number) => `⏳ در انتظار تأیید: ${n}`,
  eventNoOrgs: "برای انتشار، دست‌کم یک سازمان وابسته و تأییدشده لازم است. از بخش سازمان‌ها یکی را انتخاب کنید.",
  eventPublishBlocked: (why: string) => `انتشار ممکن نیست: ${why}`,
  eventPublished: "🚀 فعالیت منتشر شد و در جستجو نمایش داده می‌شود.",
  eventUnpublished: "فعالیت به پیش‌نویس برگشت.",
  eventCancelled: "🗑️ فعالیت لغو شد.",
  findTitle: "🔍 فعالیت‌های قابل ثبت‌نام",
  findEmpty: "در حال حاضر فعالیتی منتشر نشده است. 🙏",
  findTagsTitle: "برچسب‌ها:",
  findClearTags: "❌ پاک کردن فیلتر",
  eventDetailRegister: "📝 مشاهده فرم ثبت‌نام",
  eventFormEmpty: "این فعالیت هنوز فرمی ندارد.",
  eventRegisterSoon: "ثبت‌نام در فاز بعد فعال می‌شود. 🙏",
  orgCreate: "🏢 ساخت سازمان",
  myOrgs: "🏢 سازمان‌های من",
  orgAskName: "نام سازمان را بنویسید (حداکثر ۱۲۰ کاراکتر):",
  orgCreated: (name: string) => `✅ سازمان «${name}» ساخته شد و شما ادمین آن هستید.`,
  orgEmpty: "هنوز سازمانی نساخته‌اید و عضو سازمانی نیستید.",
  orgPendingTitle: "⏳ درخواست‌های انتشار",
  orgPendingEmpty: "درخواستی برای انتشار ندارید. ✅",
  orgApprove: "✅ تأیید",
  orgReject: "❌ رد",
  orgDecided: "✅ تصمیم شما ثبت شد.",
  orgRoleAdmin: "ادمین",
  orgRoleRep: "نماینده",
  // --- Phase 3 gaps: FAQs (§15), co-organizers (§16.6), org members (§16.1) ---
  eventFaqs: "❓ پرسش‌های متداول",
  eventFaqAdd: "➕ افزودن پرسش",
  eventFaqAskQ: "متن پرسش را بنویسید (حداکثر ۲۰۰ کاراکتر):",
  eventFaqAskA: "پاسخ را بنویسید (حداکثر ۱۰۰۰ کاراکتر):",
  eventFaqSaved: "✅ پرسش ذخیره شد.",
  eventFaqDeleted: "🗑️ پرسش حذف شد.",
  eventFaqEmpty: "هنوز پرسش متداولی ثبت نشده است.",
  eventFaqDelete: "🗑️ حذف",
  eventCoorgs: "👥 هم‌سازمان‌دهنده‌ها",
  eventCoorgAdd: "➕ افزودن هم‌سازمان‌دهنده",
  eventCoorgAskId: "آیدی عددی یا @یوزرنیم فرد را بنویسید (باید قبلاً بات را استارت زده باشد):",
  eventCoorgAdded: "✅ هم‌سازمان‌دهنده اضافه شد.",
  eventCoorgRemoved: "🗑️ هم‌سازمان‌دهنده حذف شد.",
  eventCoorgEmpty: "هنوز هم‌سازمان‌دهنده‌ای برای این فعالیت نیست.",
  eventCoorgCreator: "سازنده فعالیت",
  eventCoorgDenied: "فقط سازنده فعالیت می‌تواند هم‌سازمان‌دهنده اضافه یا حذف کند.",
  eventCoorgRemove: "🗑️ حذف",
  orgMembers: "👥 اعضای سازمان",
  orgMemberAdd: "➕ افزودن عضو",
  orgMemberAskId: "آیدی عددی یا @یوزرنیم فرد را بنویسید (باید قبلاً بات را استارت زده باشد):",
  orgMemberAskRole: "نقش این عضو چه باشد؟",
  orgMemberAdded: "✅ عضو اضافه شد.",
  orgMemberRemoved: "🗑️ عضو حذف شد.",
  orgMemberRemove: "🗑️ حذف",
  orgMembersEmpty: "هنوز عضوی ثبت نشده است.",
  orgAdminOnly: "فقط ادمین سازمان به این بخش دسترسی دارد.",
  // --- Phase 4: registration (§5.2, §7–§10) ---
  myRegs: "📝 ثبت‌نام‌های من",
  appStart: "📝 شروع ثبت‌نام",
  appResume: "▶️ ادامه فرم",
  appSubmit: "📤 ثبت نهایی درخواست",
  appSaveExit: "💾 ذخیره و خروج",
  appWithdraw: "↩️ پس‌گیری درخواست",
  appCancelOwn: "🗑️ لغو ثبت‌نام من",
  appReview: "📬 صف بررسی درخواست‌ها",
  appView: "👁️ مشاهده درخواست",
  appApprove: "✅ تأیید",
  appReject: "❌ رد",
  appWait: "⏳ لیست انتظار",
  appPromote: "⬆️ دعوت نفر اول انتظار",
  appStatusInProgress: "✍️ در حال تکمیل",
  appStatusSubmitted: "📥 ثبت‌شده",
  appStatusUnderReview: "🔍 در بررسی",
  appStatusApproved: "✅ تأییدشده",
  appStatusRejected: "❌ ردشده",
  appStatusWaitlisted: "⏳ لیست انتظار",
  appStatusConfirmed: "🎟️ قطعی‌شده",
  appStatusWithdrawn: "↩️ پس‌گرفته‌شده",
  appStatusCancelled: "🗑️ لغوشده",
  appSubmitted: "✅ درخواست شما ثبت شد و در صف بررسی است.",
  appWaitlisted: "⏳ ظرفیت تکمیل شد؛ درخواست شما در لیست انتظار است و سازنده خبرتان می‌کند.",
  appSavedDraft: "💾 فرم ذخیره شد. هر وقت خواستید از «ثبت‌نام‌های من» ادامه دهید.",
  appWithdrawn: "↩️ درخواست پس گرفته شد.",
  appCancelledOwn: "🗑️ ثبت‌نام شما لغو شد.",
  appAskFile: "📎 لطفاً فایل را بفرستید:",
  appFileReceived: "✅ فایل دریافت شد.",
  appReuseSaved: (value: string) => `📋 مقدار ذخیره‌شده شما: ${value}`,
  appUseSaved: "✅ استفاده از مقدار ذخیره‌شده",
  appEditValue: "✏️ ویرایش و نوشتن",
  appAskOption: "بنویسید (شماره گزینه یا متن):",
  appMultiHint: "چند گزینه را بزنید؛ ✅ یعنی انتخاب شده:",
  appMultiSave: "✅ ذخیره انتخاب‌ها",
  appNext: "➡️ بعدی",
  appBackField: "⬅️ سوال قبلی",
  appSummaryTitle: "📝 بازبینی درخواست",
  appSummaryHint: "اگر درست است، ثبت نهایی کنید؛ با «سوال قبلی» هم می‌توانید برگردید.",
  appSummarySubmit: "📤 ثبت نهایی",
  appQuestionOf: (a: string | number, b: string | number) => `سوال ${a} از ${b}`,
  appNoFormYet: "این فعالیت هنوز فرم ثبت‌نامی ندارد.",
  appAlreadyOpen: (status: string) => `وضعیت درخواست شما: ${status}`,
  appHardBlocked: "متأسفانه شرایط این فعالیت را ندارید و نمی‌توانید ثبت‌نام کنید.",
  appHardBlockedFields: (f: string) => `فیلدهای عدم انطباق: ${f}`,
  appSeatMeter: (occ: number, cap: string) => `👥 ${occ} از ${cap} صندلی پر شده`,
  appQueuePos: (n: number) => `⏳ جایگاه شما در انتظار: ${n}`,
  appDecided: "✅ تصمیم ثبت شد.",
  appNeedsDecision: "این درخواست دیگر در صف نیست.",
  queueEmpty: "درخواستی برای بررسی ندارید. ✅",
  promLabel: (name: string) => `⬆️ دعوت «${name}»`,
  appViewTitle: "📋 جزئیات درخواست",
  appViewApplicant: (name: string) => `متقاضی: ${name}`,
  statusApprovedToast: "🎉 درخواست شما تأیید شد!",
  statusRejectedToast: "متأسفانه درخواست شما پذیرفته نشد. می‌توانید متن درخواست را ببینید و در صورت امکان اصلاح/ثبت دوباره کنید.",
  statusWaitlistedToast: "⏳ درخواست شما در لیست انتظار قرار گرفت.",
  statusConfirmedToast: "🎟️ ثبت‌نام شما قطعی شد!",
  appRegisteredSoon: "ثبت‌نام در فاز بعد فعال می‌شود. 🙏",
  appPaymentNeeded: "💳 پرداخت نیازمند رسید است.",
  appPaySend: "💳 ارسال رسید پرداخت",
  appPayAsk: "رسید پرداخت (تصویر یا سند) را بفرستید؛ در صورت وجود کد پیگیری را هم بنویسید:",
  appPayRef: "کد پیگیری (اختیاری):",
  appPayReceived: "✅ رسید شما دریافت شد و در حال بررسی است.",
  appPayVerified: "✅ پرداخت شما تأیید شد.",
  appPayRejected: "❌ رسید شما تأیید نشد. لطفاً رسید صحیح را دوباره بفرستید.",
  appPayVerify: "✅ تأیید پرداخت",
  appPayReject: "❌ رد رسید",
  refundTitle: "💸 استرداد وجه",
  refundNext: "➡️ گام بعدی استرداد",
  refundCompleted: "✅ استرداد کامل شد.",
  refundPending: "⏳ استرداد در انتظار بررسی است.",
  attendYes: "✅ حاضر",
  attendNo: "❌ غایب",
  attendTitle: "📋 حضور و غیاب",
  critTitle: "🎯 شرایط و اولویت‌ها",
  critAdd: "➕ افزودن شرط",
  critHard: "⛔ فقط این گروه",
  critPriority: "🎖️ اولویت برای این گروه",
  critPickField: "کدام فیلد پروفایل؟",
  critAskValues: "مقادیر مجاز را با کاما بنویسید (مثلاً: مهندسی صنایع، مهندسی برق):",
  critAdded: "✅ شرط اضافه شد.",
  critRemove: "🗑️ حذف شرط",
  critEmpty: "هنوز شرطی تنظیم نشده است.",
  annTitle: "📣 پیام همگانی",
  annPickSegment: "به کدام گروه پیام بدهم؟",
  annAskText: "متن پیام را بنویسید:",
  annSent: (n: number) => `📣 پیام برای ${n} نفر ارسال شد.`,
  annSend: "📤 ارسال پیام",
  annSendPreview: "پیش‌نمایش؛ اگر درست است ارسال کنید.",
  seg_started: "شروع‌کنندگان",
  seg_submitted: "ثبت‌کنندگان",
  seg_awaiting_review: "در صف بررسی",
  seg_approved: "تأییدشده‌ها",
  seg_confirmed: "قطعی‌شده‌ها",
  seg_waitlisted: "لیست انتظار",
  seg_cancelled: "لغوشده‌ها",
  seg_attended: "حاضرین",
  csvExportBtn: "📊 خروجی CSV",
  csvExported: "📊 فایل CSV آماده شد.",
  fbAsk: "نظر شما درباره این رویداد خیلی مهم است 🙏",
  fbRate: "تجربه کلی شما؟",
  fbAgain: "دوباره شرکت می‌کنید؟",
  fbOrg: "نظرتان درباره برگزاری و سازماندهی؟ (اختیاری)",
  fbSuggest: "پیشنهاد یا حرفی دارید؟ (اختیاری)",
  fbSkip: "⏭️ رد کردن",
  fbSaved: "🙏 ممنون که نظرتان را گفتید!",
  repsApply: "🏢 درخواست نمایندگی",
  repsApplyPanel: "🏢 درخواست نمایندگی",
  repsRoleQuestion: "برای چه نقشی درخواست می‌دهید؟",
  repDecided: "تصمیم درباره درخواست شما ثبت شد.",
  repsApplyTitle: "درخواست نمایندگی / ادمین سازمان",
  repsAskPosition: "سمت شما در سازمان چیست؟ (اختیاری)",
  repsAskReason: "دلیل درخواست را بنویسید:",
  repsAskRole: "برای چه نقشی درخواست می‌دهید؟",
  repsSent: "✅ درخواست شما برای ادمین‌های سازمان ارسال شد.",
  repApprove: "✅ تأیید درخواست",
  repReject: "❌ رد درخواست",
  repsInbox: "📥 درخواست‌های نمایندگی",
  ownerPanel: "🛡️ پنل مالک بات",
  ownerCreateOrg: "🏢 ساخت سازمان",
  ownerAskOrgName: "نام سازمان را بنویسید:",
  ownerAskAdminId: "آیدی عددی یا @یوزرنیم ادمین را بنویسید:",
  ownerAdminSet: "✅ ادمین سازمان تعیین شد.",
  inbox: "📥 نیازمند توجه",
  inboxEmpty: "همه‌چیز مرتب است. ✅",
  socialProof: (n: number) => `👥 ${n} نفر از افرادی که در رویدادهای قبلی شما بودند، این را هم ثبت‌نام کرده‌اند.`,
  reminderTitle: "⏰ یادآوری رویداد",
  reminderAskText: "متن یادآوری را بنویسید:",
  reminderAskWhen: "ساعت یادآوری را به شکل شمسی بنویسید (مثلاً ۱۴۰۵/۰۹/۲۸ ۰۹:۰۰):",
  abReminder: "📝 هنوز فرم ثبت‌نام را کامل نکرده‌اید. اگر هنوز می‌خواهید ادامه دهید، همین‌جا ادامه‌اش بدهید:",
  abResume: "▶️ ادامه فرم",
  commTitle: "💬 ارتباطات و پرداخت",
  outcomesTitle: "📣 اطلاع‌رسانی نتایج",
  outcomesAuto: "خودکار ارسال شود",
  outcomesAsk: "هنگام نتیجه از من بپرس",
  outcomesSet: "✅ تنظیم اطلاع‌رسانی ذخیره شد.",
  refundNone: "بدون استرداد",
  refundAlways: "استرداد همیشه",
  refundMin: "استرداد در صورت حداقل شرکت‌کننده",
  refundAskThreshold: "حداقل چند شرکت‌کننده تا استرداد انجام شود؟",
  paySettings: "💳 تنظیمات پرداخت",
  payAskAmount: "مبلغ/متن پرداخت را بنویسید (مثلاً: ۵۰ هزار تومان):",
  payAskDestination: "مقصد پرداخت را بنویسید (شماره کارت یا آیدی):",
  payAskInstructions: "دستور پرداخت را بنویسید:",
  paySaved: "✅ تنظیم پرداخت ذخیره شد.",
  payPlacementSet: "جایگاه پرداخت را انتخاب کنید:",
  payPlacementNone: "بدون پرداخت",
  payPlacementBefore: "پرداخت پیش از بررسی",
  payPlacementAfter: "پرداخت پس از تأیید",
  payPlacementSaved: "✅ جایگاه پرداخت ذخیره شد.",
  eventCancelledNotice: "🗑️ این رویداد لغو شد. درخواست / پرداخت شما در ادامه راهنمایی می‌شود.",
  awaitReceiptShort: "رسید را بفرستید.",
  fbSched: "📩 درخواست نظر پس از رویداد",
  fbSchedDone: "✅ درخواست نظر زمان‌بندی شد.",
  rescheduleNotice: "🗓️ تاریخ/ساعت این رویداد تغییر کرد. درخواست شما سر جایش است.",
  reminderScheduled: "⏰ یادآوری تنظیم شد.",
  reminderAskPref: "برای یادآوری‌ها چه سیاستی باشد؟",
  reminderPrefAuto: "خودکار ارسال شود",
  reminderPrefAsk: "هر بار از من بپرس",
  reminderPrefOff: "هیچ یادآوری‌ای نباشد",
  reminderPrefSet: "✅ سیاست یادآوری ذخیره شد.",
  reminderPrefAskMsg: "یادآوری رویداد آماده است. بفرستم؟",
  reminderSendNow: "📤 همین حالا بفرست",
  outcomeNoticeAsk: (title: string, decision: string) => `تصمیم برای «${title}» ثبت شد (${decision}). اطلاع‌رسانی به متقاضی؟`,
  sendNotice: "📤 ارسال اطلاع",
  noticeWithheld: "⏸️ فعلاً ارسال نمی‌خواهد",
  userNotFound: "کاربری با این آیدی پیدا نشد. آیدی عددی یا @یوزرنیم فردی را وارد کنید که قبلاً بات را استارت زده باشد.",
  approvalPending: "⏳ در انتظار",
  approvalApproved: "✅ تأییدشده",
  approvalRejected: "❌ ردشده",
  capacityUnlimited: "نامحدود",
  statusDraft: "پیش‌نویس",
  statusPublished: "منتشرشده",
  statusCancelled: "لغوشده",
  statusHidden: "پنهان",
  fieldListEmpty: "هنوز سوالی به این فرم اضافه نشده است.",
  saveValue: (key: string, value: string) => `«${key}» به «${value}» به‌روزرسانی شد.`,
  backToMenu: "🏠 بازگشت به منو",
  // --- Cross-platform linking: Telegram <-> Bale, two-way, peers (PLAN §1/§3) ---
  linkAccount: "🔗 اتصال تلگرام و بله",
  linkCodeHint: (other: string) =>
    `این کد فقط برای پلتفرم دیگر (${other}) است — تلگرام و بله دو طرفه و برابرند، هیچ‌کدام بر دیگری برتری ندارد.\n\nکد را در حساب ${other} خود با دستور زیر وارد کنید تا هر دو حساب به یک انسان و یک پروفایل وصل شوند. کد ۱۰ دقیقه اعتبار دارد و فقط یک‌بار قابل استفاده است.`,
  linkCode: (code: string, other: string) =>
    `کد اتصال شما برای ${other} (۱۰ دقیقه اعتبار):\n\n${code}\n\nدر حساب ${other} خود بنویسید:\n/link ${code}`,
  linkWithCode: (code: string) => `در حال اتصال حساب شما با کد ${code}…`,
  linked: "حساب شما با موفقیت به همان انسان و پروفایل متصل شد. ✅ حالا در هر دو پلتفرم به اطلاعات و ثبت‌نام‌هایتان دسترسی دارید.",
  linkInvalid: "کد اتصال معتبر نیست یا منقضی شده است. ❌",
  alreadyLinked: "این حساب قبلاً به همین انسان و پروفایل متصل است. ✅ نیازی به کد نیست — همین‌جا ادامه دهید.",
  linkSamePlatform: "این کد فقط برای پلتفرم دیگر است (تلگرام ⇄ بله) برای اتصال بین تلگرام و بله است. اگر به حساب قبلی‌تان دسترسی ندارید، از «🆘 بازیابی حساب» در بخش پیشرفته استفاده کنید.",
  linkPlaceholderData: "حساب جدید شما روی این پلتفرم قبلاً اطلاعاتی دارد و اتصال خودکار ممکن نیست. برای راهنمایی، درخواست بازیابی ثبت کنید.",
  // --- Recovery: owner-mediated ticket, NOT self-serve ---
  recoverAccount: "🆘 بازیابی حساب",
  recoverAskOld: "برای بازیابی، نام کاربری (یوزرنیم بدون @) یا شناسه‌ی عددی حساب قبلی‌تان را بفرستید:\n\nمثال: oldusername یا 123456789\n\nبرای انصراف «↩️ بازگشت» را بزنید.",
  recoverAskReason: "در یک جمله بگویید چه اتفاقی افتاده است (مثلاً: گوشی‌ام را گم کردم / شماره‌ام عوض شده / به حساب قبلی دسترسی ندارم):",
  recoverSubmitted: "درخواست بازیابی شما ثبت و برای مالک بات ارسال شد. 🙏 بعد از بررسی و تأیید، حساب قبلی شما به این حساب منتقل می‌شود و همین‌جا خبرتان می‌کنیم.",
  recoverCancelled: "درخواست بازیابی لغو شد.",
  // --- Confirmation fields (year + birthday) ---
  confirmYes: "✅ بله، درست است",
  fixLabel: "✏️ اصلاح و دوباره نوشتن",
  entryYearPrompt: "سال ورود به دانشگاه را بنویسید. می‌توانید دو رقم هم بزنید (مثلاً ۰۳ برای ۱۴۰۳).",
  entryYearPromptHtml: "<h3>🗓️ سال ورود به دانشگاه</h3><p>دو رقم هم قابل قبول است — مثلاً <b>۰۳</b> یعنی <b>۱۴۰۳</b></p>",
  entryYearConfirm: (year: string) => `سال ورود: ${year}\n\nدرست است؟\nاشتباه است؟ همین‌جا دوباره بنویسید، یا «✏️ اصلاح و دوباره نوشتن» را بزنید.`,
  entryYearConfirmHtml: (year: string) => `<p>سال ورود: <b>${year}</b></p><p>درست است؟ اشتباه است؟ همین‌جا دوباره بنویسید، یا <b>«✏️ اصلاح و دوباره نوشتن»</b> را بزنید.</p>`,
  dobPrompt: "تاریخ تولد را به شکل YYYY/MM/DD بنویسید. مثلاً: ۱۳۸۴/۰۷/۱۲",
  dobPromptHtml: "<h3>🎂 تاریخ تولد</h3><p>به شکل <b>سال/ماه/روز</b> بنویسید. مثلاً: <b>۱۳۸۴/۰۷/۱۲</b></p>",
  dobConfirm: (display: string) => `تاریخ تولد: ${display}\n\nدرست است؟\nاشتباه است؟ همین‌جا دوباره بنویسید، یا «✏️ اصلاح و دوباره نوشتن» را بزنید.`,
  dobConfirmHtml: (display: string) => `<p>🎂 تاریخ تولد: <b>${display}</b></p><p>درست است؟ اشتباه است؟ همین‌جا دوباره بنویسید، یا <b>«✏️ اصلاح و دوباره نوشتن»</b> را بزنید.</p>`,
  homeScreen: (name?: string) => (name ? `سلام${name} 👋` : "سلام 👋") + "\nبه بات رویدادهای دانشگاه خوارزمی خوش آمدید.\n\nاز منوی زیر ادامه دهید:",
  // --- Return-to-previous ---
  backToPrev: "↩️ بازگشت",
  backToEditGrid: "↩️ بازگشت به ویرایش",
  backToAskOld: "↩️ بازگشت به مرحله قبل",
  ownerTicket: (platform: string, newUser: string, oldId: string, reason: string) =>
    `🆘 درخواست بازیابی حساب\n\nپلتفرم: ${platform}\nحساب جدید: ${newUser}\nحساب قبلی (ادعاشده): ${oldId}\nدلیل: ${reason}\n\nبا تأیید، پروفایل حساب قبلی به حساب جدید منتقل می‌شود و اتصال قبلی قطع می‌گردد. از روی پروفایل قبلی (شماره دانشجویی/ملی و…) هویت را بررسی کنید.`,
  approveTicket: "✅ تأیید و انتقال",
  rejectTicket: "❌ رد درخواست",
  ticketApprovedOwner: "درخواست تأیید و حساب منتقل شد. ✅",
  ticketRejectedOwner: "درخواست رد شد.",
  ticketResolvedUser: (ok: boolean) =>
    ok ? "✅ درخواست بازیابی شما تأیید شد! حساب قبلی‌تان به این حساب منتقل شد و همه‌ی اطلاعات و ثبت‌نام‌هایتان اینجاست. از /start ادامه دهید."
       : "❌ درخواست بازیابی شما رد شد. اگر فکر می‌کنید اشتباهی رخ داده، دوباره با اطلاعات دقیق‌تر درخواست بدهید.",
  ticketFail: (why: string) => `انتقال انجام نشد: ${why}`,
  onlyOwner: "فقط مالک بات می‌تواند این درخواست را بررسی کند.",
  unlinkAccount: "🔌 قطع اتصال این حساب",
  confirmUnlink: "آیا مطمئنید می‌خواهید اتصال این حساب قطع شود؟ اطلاعات شخصی شما حذف نمی‌شود. برای وصل شدن دوباره می‌توانید در پلتفرم دیگر کد اتصال بسازید.",
  yesUnlink: "بله، قطع شود",
  unlinked: "اتصال این حساب قطع شد. اطلاعات شخصی شما حفظ شده است.",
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
  confirmUnlink: "cu",
  backToMenu: "b",
  advanced: "adv",
  recover: "rec",
  confirmYes: "cfy",
  recoverBack: "recb",
  createForm: "cf",
  myForms: "fm",
  fieldType: "fpt",
  formHome: "fh",
  formPreview: "fpv",
  formAddField: "faq",
  profileFields: "fpp",
  profileFieldToggle: "fptg",
  profileFieldsSave: "fps",
  formFieldsList: "fls",
  formField: "fmo",
  formFieldMove: "fmv",
  formFieldDeleteConfirm: "fmvd",
  formFieldDeleteConfirm2: "fmv2",
  eventCancel: "ecx",
  eventCancelAsk: "eca",
  eventClear1: "ecl1",
  eventClear2: "ecl2",
  eventClearExec: "ecl3",
  durationOne: "don",
  durationMulti: "dmu",
  durationRecurring: "drc",
  durationWhole: "dwh",
  durationPerSession: "dpe",
  formMetaClear1: "fmc1",
  formMetaClear2: "fmc2",
  formMetaClearExec: "fmc3",
  formFieldsBack: "flb",
  formMetaEdit: "fem",
  eventHome: "eh",
  eventDetail: "ed",
  eventCreate: "ec",
  myEvents: "em",
  eventEdit: "ee",
  eventOrgs: "eo",
  eventOrgToggle: "eot",
  eventForms: "efm",
  eventFormCreate: "efc",
  eventRegister: "erg",
  findTags: "ftg",
  eventPublish: "ep",
  eventUnpublish: "eu",
  eventCancelConfirm: "ecc",
  eventHide: "ehi",
  eventRestore: "er",
  orgCreate: "oc",
  myOrgs: "mo",
  orgHome: "oh",
  myRegs: "mr",
  appStart: "ast",
  appNext: "anx",
  appReuse: "aru",
  appEdit: "aed",
  appOpt: "aop",
  appMulti: "amu",
  appMultiSave: "ams",
  appSubmit: "asm",
  appBackField: "abf",
  appResume: "adr",
  appWithdraw: "awd",
  appCancelOwn: "aco",
  appPay: "apy",
  appReview: "arv",
  appView: "avw",
  appApprove: "aap",
  appReject: "arj",
  appWait: "awt",
  appPromote: "apr",
  appHome: "ah",
  payVerify: "pv",
  payReject: "prj",
  refundNext: "rfs",
  attendYes: "aty",
  attList: "atl",
  attendNo: "atn",
  criteria: "crt",
  critAdd: "cta",
  critField: "ctf",
  critHard: "cth",
  critPriority: "ctp",
  critRemove: "ctr",
  announce: "ann",
  annSegment: "ans",
  annSend: "ansi",
  csvExport: "csv",
  fbStart: "fbs",
  fbRate: "fbr",
  fbAgainYes: "fby",
  fbAgainNo: "fbn",
  fbSkip: "fbk",
  repsApply: "rpa",
  repApprove: "rpo",
  repReject: "rpr",
  ownerPanel: "owp",
  ownerOrg: "owo",
  ownerAdmin: "owa",
  inbox: "inb",
  reminderAsk: "rma",
  reminderPrefAuto: "rpa2",
  reminderPrefAsk: "rpq",
  reminderPrefOff: "rpo2",
  reminderSend: "rms",
  noticeSend: "nse",
  outcomesAuto: "oca",
  outcomesAsk: "ocq",
  refundNone: "rfn",
  refundAlways: "rfa",
  refundMin: "rfm",
  paySettings: "pys",
  payAmount: "pya",
  payDestination: "pyd",
  payInstructions: "pyi",
  payPlacementNone: "ppn",
  payPlacementBefore: "ppb",
  payPlacementAfter: "ppa",
  payPlacement: "ppl",
  commConfig: "coc",
  fbSched: "fbs2",
  resched: "rsc",

  noticeHold: "nho",

  eventFaqs: "efa",
  eventFaqAdd: "efad",
  eventFaqDelete: "efx",
  eventCoorgs: "eco",
  eventCoorgAdd: "ecoa",
  eventCoorgRemove: "ecor",
  orgMembers: "om",
  orgMemberAdd: "oma",
  orgMemberRemove: "omx",
  orgMemberRoleAdmin: "omra",
  orgMemberRoleRep: "omrr",
  orgApprove: "oa",
  orgReject: "or",
  tagToggle: "tg",
  findClearTags: "fct",
  findBack: "fb2",
  fieldTypeValue: "ftv",
  fieldRequired: "frq",
  fieldAdd: "ffa",
  fieldPreview: "fpv",
  fieldBack: "fb",
} as const;

/**
 * Parse callback data into a discriminated union.
 * Formats: single-letter tokens, `pf:<fieldKey>`, `pc:<fieldKey>:<value>`.
 */
export type ParsedCallback =
  | { kind: "menu" | "find" | "create" | "info" | "editProfile" | "advanced" | "linkAccount" | "recover" | "unlinkAccount" | "confirmUnlink" | "backToMenu" | "confirmYes" | "recoverBack" | "createForm" | "myForms" | "fieldType" | "fieldAdd" | "fieldPreview" | "fieldBack" | "fieldRequiredValue" | "profileFieldsSave" }
  | { kind: "formHome"; formId: string }
  | { kind: "formPreview"; formId: string }
  | { kind: "formAddField"; formId: string }
  | { kind: "profileFields"; formId: string }
  | { kind: "profileFieldToggle"; key: string }
  | { kind: "fieldTypeValue"; value: string }
  | { kind: "fieldRequired"; required: boolean }
  | { kind: "formFieldsList"; formId: string }
  | { kind: "formFieldsBack" }
  | { kind: "formField"; stableKey: string }
  | { kind: "formFieldMove"; action: "up" | "down" | "first" | "last" | "delete"; stableKey: string }
  | { kind: "formFieldDeleteConfirm"; stableKey: string }
  | { kind: "formFieldDeleteConfirm2"; stableKey: string }
  | { kind: "eventCancelAsk"; eventId: string }
  | { kind: "eventCancelAsk2"; eventId: string }
  | { kind: "eventClear1" }
  | { kind: "eventClear2" }
  | { kind: "eventClearExec" }
  | { kind: "durationOne" }
  | { kind: "durationMulti" }
  | { kind: "durationRecurring" }
  | { kind: "durationWhole" }
  | { kind: "durationPerSession" }
  | { kind: "formMetaClear1" }
  | { kind: "formMetaClear2" }
  | { kind: "formMetaClearExec" }
  | { kind: "formMetaEdit"; which: "title" | "intro" | "outro"; formId: string }
  | { kind: "eventHome"; eventId: string }
  | { kind: "eventDetail"; eventId: string }
  | { kind: "eventEdit"; which: string; eventId: string }
  | { kind: "eventOrgs"; eventId: string }
  | { kind: "eventForms"; eventId: string; page: number }
  | { kind: "eventFormCreate" }
  | { kind: "eventRegister"; eventId: string }
  | { kind: "findTags" }
  | { kind: "eventOrgToggle"; orgId: string }
  | { kind: "eventCreate" }
  | { kind: "eventPublish"; eventId: string }
  | { kind: "eventUnpublish"; eventId: string }
  | { kind: "eventCancelConfirm"; eventId: string }
  | { kind: "eventHide"; eventId: string }
  | { kind: "eventRestore"; eventId: string }
  | { kind: "orgCreate" }
  | { kind: "myEvents"; page: number; archived: boolean }
  | { kind: "myOrgs" }
  | { kind: "findClearTags" }
  | { kind: "orgHome"; orgId: string }
  | { kind: "myRegs" }
  | { kind: "appStart"; formId: string }
  | { kind: "appNext" }
  | { kind: "appReuse" }
  | { kind: "appEdit" }
  | { kind: "appOpt"; index: number }
  | { kind: "appMulti"; index: number }
  | { kind: "appMultiSave" }
  | { kind: "appSubmit" }
  | { kind: "appBackField" }
  | { kind: "appResume"; applicationId: string }
  | { kind: "appWithdraw"; applicationId: string }
  | { kind: "appCancelOwn"; applicationId: string }
  | { kind: "appPay"; applicationId: string }
  | { kind: "appReview"; eventId: string }
  | { kind: "appView"; applicationId: string }
  | { kind: "appApprove"; applicationId: string }
  | { kind: "appReject"; applicationId: string }
  | { kind: "appWait"; applicationId: string }
  | { kind: "appPromote"; eventId: string }
  | { kind: "appHome"; applicationId: string }
  | { kind: "payVerify"; applicationId: string }
  | { kind: "payReject"; applicationId: string }
  | { kind: "refundNext"; applicationId: string }
  | { kind: "attendYes"; applicationId: string }
  | { kind: "attList"; eventId: string }
  | { kind: "attendNo"; applicationId: string }
  | { kind: "criteria"; eventId: string }
  | { kind: "critAdd" }
  | { kind: "critField"; fieldKey: string }
  | { kind: "critHard" }
  | { kind: "critPriority" }
  | { kind: "critRemove"; criterionId: string }
  | { kind: "announce"; eventId: string }
  | { kind: "annSegment"; segment: string }
  | { kind: "annSend" }
  | { kind: "csvExport"; eventId: string }
  | { kind: "fbStart"; applicationId: string }
  | { kind: "fbRate"; rating: number }
  | { kind: "fbAgain"; yes: boolean }
  | { kind: "fbSkip" }
  | { kind: "repsApply"; orgId: string; role?: "admin" | "representative" }
  | { kind: "repApprove"; applicationId: string }
  | { kind: "repReject"; applicationId: string }
  | { kind: "ownerPanel" }
  | { kind: "ownerOrg" }
  | { kind: "ownerAdmin"; orgId: string }
  | { kind: "inbox" }
  | { kind: "reminderAsk"; eventId: string }
  | { kind: "reminderPref"; pref: "auto" | "ask" | "off" }
  | { kind: "reminderSend"; eventId: string }
  | { kind: "noticeSend"; applicationId: string }
  | { kind: "noticeHold"; applicationId: string }
  | { kind: "outcomes"; pref: "auto" | "ask" }
  | { kind: "refundRule"; rule: "none" | "always" | "min_participants" }
  | { kind: "paySettings"; eventId: string }
  | { kind: "payAmount" }
  | { kind: "payDestination" }
  | { kind: "payInstructions" }
  | { kind: "payPlacement"; placement: "none" | "before_review" | "after_acceptance" }
  | { kind: "commConfig"; eventId: string }
  | { kind: "fbSched"; eventId: string }
  | { kind: "resched"; eventId: string }
  | { kind: "eventFaqs"; eventId: string }
  | { kind: "eventFaqAdd" }
  | { kind: "eventFaqDelete"; faqId: string }
  | { kind: "eventCoorgs"; eventId: string }
  | { kind: "eventCoorgAdd" }
  | { kind: "eventCoorgRemove"; userId: string }
  | { kind: "orgMembers"; orgId: string }
  | { kind: "orgMemberAdd" }
  | { kind: "orgMemberRemove"; userId: string }
  | { kind: "orgMemberRole"; role: "admin" | "representative" }
  | { kind: "orgApprove"; eventId: string }
  | { kind: "orgReject"; eventId: string }
  | { kind: "tagToggle"; index: number }
  | { kind: "ticketResolve"; decision: "approve" | "reject"; ticketId: string }
  | { kind: "profileField"; key: string }
  | { kind: "profileChoice"; key: string; value: string }
  | { kind: "unknown" };

const UUID_RE = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export function parseCallback(data: string): ParsedCallback {
  const pf = data.match(/^pf:([a-z_]+)$/);
  if (pf) return { kind: "profileField", key: pf[1]! };
  const pc = data.match(/^pc:([a-z_]+):([a-z_]+)$/);
  if (pc) return { kind: "profileChoice", key: pc[1]!, value: pc[2]! };
  const ra = data.match(/^ra:([0-9a-f-]{36})$/);
  if (ra) return { kind: "ticketResolve", decision: "approve", ticketId: ra[1]! };
  const rr = data.match(/^rr:([0-9a-f-]{36})$/);
  if (rr) return { kind: "ticketResolve", decision: "reject", ticketId: rr[1]! };
  const formHome = data.match(new RegExp(`^${cb.formHome}:(${UUID_RE})$`));
  if (formHome) return { kind: "formHome", formId: formHome[1]! };
  const formPreview = data.match(new RegExp(`^(?:${cb.formPreview}|fprev):(${UUID_RE})$`));
  if (formPreview) return { kind: "formPreview", formId: formPreview[1]! };
  const formAddField = data.match(new RegExp(`^${cb.formAddField}:(${UUID_RE})$`));
  if (formAddField) return { kind: "formAddField", formId: formAddField[1]! };
  const profileFields = data.match(new RegExp(`^${cb.profileFields}:(${UUID_RE})$`));
  if (profileFields) return { kind: "profileFields", formId: profileFields[1]! };
  const fieldType = data.match(/^ft:([a-z_]+)$/);
  if (fieldType) return { kind: "fieldType" };
  const fieldTypeValue = data.match(/^ftv:([a-z_]+)$/);
  if (fieldTypeValue) return { kind: "fieldTypeValue", value: fieldTypeValue[1]! };
  const fieldRequired = data.match(/^frq:([01])$/);
  if (fieldRequired) return { kind: "fieldRequired", required: fieldRequired[1] === "1" };
  const profileFieldToggle = data.match(/^fptg:([a-z_]+)$/);
  if (profileFieldToggle) return { kind: "profileFieldToggle", key: profileFieldToggle[1]! };
  const formFieldsList = data.match(new RegExp(`^${cb.formFieldsList}:(${UUID_RE})$`));
  if (formFieldsList) return { kind: "formFieldsList", formId: formFieldsList[1]! };
  const formMetaEdit = data.match(new RegExp(`^${cb.formMetaEdit}:(title|intro|outro):(${UUID_RE})$`));
  if (formMetaEdit) return { kind: "formMetaEdit", which: formMetaEdit[1] as "title" | "intro" | "outro", formId: formMetaEdit[2]! };
  const formFieldDeleteConfirm = data.match(/^fmvd:([a-z][a-z0-9_]*)$/);
  if (formFieldDeleteConfirm) return { kind: "formFieldDeleteConfirm", stableKey: formFieldDeleteConfirm[1]! };
  const formFieldMove = data.match(/^fmv:(up|down|first|last|delete):([a-z][a-z0-9_]*)$/);
  if (formFieldMove) return { kind: "formFieldMove", action: formFieldMove[1] as "up" | "down" | "first" | "last" | "delete", stableKey: formFieldMove[2]! };
  const formField = data.match(/^fmo:([a-z][a-z0-9_]*)$/);
  if (formField) return { kind: "formField", stableKey: formField[1]! };
  if (data === cb.formFieldsBack) return { kind: "formFieldsBack" };
  const eventHome = data.match(new RegExp(`^${cb.eventHome}:(${UUID_RE})$`));
  if (eventHome) return { kind: "eventHome", eventId: eventHome[1]! };
  const eventDetail = data.match(new RegExp(`^${cb.eventDetail}:(${UUID_RE})$`));
  if (eventDetail) return { kind: "eventDetail", eventId: eventDetail[1]! };
  const eventEdit = data.match(new RegExp(`^${cb.eventEdit}:([a-z_]+):(${UUID_RE})$`));
  if (eventEdit) return { kind: "eventEdit", which: eventEdit[1]!, eventId: eventEdit[2]! };
  const eventOrgs = data.match(new RegExp(`^${cb.eventOrgs}:(${UUID_RE})$`));
  if (eventOrgs) return { kind: "eventOrgs", eventId: eventOrgs[1]! };
  // Single-id callbacks only: a second UUID in callback_data breaks the
  // 64-byte limit and the button never reaches the bot. The other id is
  // resolved from flow state (see worker.ts).
  const orgApprove = data.match(new RegExp(`^${cb.orgApprove}:(${UUID_RE})$`));
  if (orgApprove) return { kind: "orgApprove", eventId: orgApprove[1]! };
  const orgReject = data.match(new RegExp(`^${cb.orgReject}:(${UUID_RE})$`));
  if (orgReject) return { kind: "orgReject", eventId: orgReject[1]! };
  const eventForms = data.match(new RegExp(`^${cb.eventForms}:(${UUID_RE})(?::(\\d{1,3}))?$`));
  if (eventForms) return { kind: "eventForms", eventId: eventForms[1]!, page: eventForms[2] ? Number(eventForms[2]) : 0 };
  const eventCancelAsk = data.match(new RegExp(`^${cb.eventCancel}:(${UUID_RE})$`));
  if (eventCancelAsk) return { kind: "eventCancelAsk", eventId: eventCancelAsk[1]! };
  const eventCancelAsk2 = data.match(new RegExp(`^${cb.eventCancelAsk}:(${UUID_RE})$`));
  if (eventCancelAsk2) return { kind: "eventCancelAsk2", eventId: eventCancelAsk2[1]! };
  const formFieldDeleteConfirm2 = data.match(/^fmv2:([a-z][a-z0-9_]*)$/);
  if (formFieldDeleteConfirm2) return { kind: "formFieldDeleteConfirm2", stableKey: formFieldDeleteConfirm2[1]! };
  if (data === cb.eventClear1) return { kind: "eventClear1" };
  if (data === cb.eventClear2) return { kind: "eventClear2" };
  if (data === cb.formMetaClear1) return { kind: "formMetaClear1" };
  if (data === cb.formMetaClear2) return { kind: "formMetaClear2" };
  if (data === cb.eventClearExec) return { kind: "eventClearExec" };
  if (data === cb.durationOne) return { kind: "durationOne" };
  if (data === cb.durationMulti) return { kind: "durationMulti" };
  if (data === cb.durationRecurring) return { kind: "durationRecurring" };
  if (data === cb.durationWhole) return { kind: "durationWhole" };
  if (data === cb.durationPerSession) return { kind: "durationPerSession" };
  if (data === cb.formMetaClearExec) return { kind: "formMetaClearExec" };
  const eventRegister = data.match(new RegExp(`^${cb.eventRegister}:(${UUID_RE})$`));
  if (eventRegister) return { kind: "eventRegister", eventId: eventRegister[1]! };
  const orgHome = data.match(new RegExp(`^${cb.orgHome}:(${UUID_RE})$`));
  if (orgHome) return { kind: "orgHome", orgId: orgHome[1]! };
  const eventFaqs = data.match(new RegExp(`^${cb.eventFaqs}:(${UUID_RE})$`));
  if (eventFaqs) return { kind: "eventFaqs", eventId: eventFaqs[1]! };
  const eventFaqDelete = data.match(new RegExp(`^${cb.eventFaqDelete}:(${UUID_RE})$`));
  if (eventFaqDelete) return { kind: "eventFaqDelete", faqId: eventFaqDelete[1]! };
  const eventCoorgs = data.match(new RegExp(`^${cb.eventCoorgs}:(${UUID_RE})$`));
  if (eventCoorgs) return { kind: "eventCoorgs", eventId: eventCoorgs[1]! };
  const eventCoorgRemove = data.match(new RegExp(`^${cb.eventCoorgRemove}:(${UUID_RE})$`));
  if (eventCoorgRemove) return { kind: "eventCoorgRemove", userId: eventCoorgRemove[1]! };
  const orgMembers = data.match(new RegExp(`^${cb.orgMembers}:(${UUID_RE})$`));
  if (orgMembers) return { kind: "orgMembers", orgId: orgMembers[1]! };
  const orgMemberRemove = data.match(new RegExp(`^${cb.orgMemberRemove}:(${UUID_RE})$`));
  if (orgMemberRemove) return { kind: "orgMemberRemove", userId: orgMemberRemove[1]! };
  if (data === cb.eventFaqAdd) return { kind: "eventFaqAdd" };
  if (data === cb.eventCoorgAdd) return { kind: "eventCoorgAdd" };
  if (data === cb.orgMemberAdd) return { kind: "orgMemberAdd" };
  if (data === cb.orgMemberRoleAdmin) return { kind: "orgMemberRole", role: "admin" };
  const myRegs = data === cb.myRegs;
  if (myRegs) return { kind: "myRegs" };
  const appStart = data.match(new RegExp(`^${cb.appStart}:(${UUID_RE})$`));
  if (appStart) return { kind: "appStart", formId: appStart[1]! };
  if (data === cb.appNext) return { kind: "appNext" };
  if (data === cb.appReuse) return { kind: "appReuse" };
  if (data === cb.appEdit) return { kind: "appEdit" };
  const appOpt = data.match(/^aop:(\d{1,2})$/);
  if (appOpt) return { kind: "appOpt", index: Number(appOpt[1]) };
  const appMulti = data.match(/^amu:(\d{1,2})$/);
  if (appMulti) return { kind: "appMulti", index: Number(appMulti[1]) };
  if (data === cb.appMultiSave) return { kind: "appMultiSave" };
  if (data === cb.appSubmit) return { kind: "appSubmit" };
  if (data === cb.appBackField) return { kind: "appBackField" };
  const appResume = data.match(new RegExp(`^${cb.appResume}:(${UUID_RE})$`));
  if (appResume) return { kind: "appResume", applicationId: appResume[1]! };
  const appWithdraw = data.match(new RegExp(`^${cb.appWithdraw}:(${UUID_RE})$`));
  if (appWithdraw) return { kind: "appWithdraw", applicationId: appWithdraw[1]! };
  const appCancelOwn = data.match(new RegExp(`^${cb.appCancelOwn}:(${UUID_RE})$`));
  if (appCancelOwn) return { kind: "appCancelOwn", applicationId: appCancelOwn[1]! };
  const appPay = data.match(new RegExp(`^${cb.appPay}:(${UUID_RE})$`));
  if (appPay) return { kind: "appPay", applicationId: appPay[1]! };
  const appReview = data.match(new RegExp(`^${cb.appReview}:(${UUID_RE})$`));
  if (appReview) return { kind: "appReview", eventId: appReview[1]! };
  const appView = data.match(new RegExp(`^${cb.appView}:(${UUID_RE})$`));
  if (appView) return { kind: "appView", applicationId: appView[1]! };
  const appApprove = data.match(new RegExp(`^${cb.appApprove}:(${UUID_RE})$`));
  if (appApprove) return { kind: "appApprove", applicationId: appApprove[1]! };
  const appReject = data.match(new RegExp(`^${cb.appReject}:(${UUID_RE})$`));
  if (appReject) return { kind: "appReject", applicationId: appReject[1]! };
  const appWait = data.match(new RegExp(`^${cb.appWait}:(${UUID_RE})$`));
  if (appWait) return { kind: "appWait", applicationId: appWait[1]! };
  const appPromote = data.match(new RegExp(`^${cb.appPromote}:(${UUID_RE})$`));
  if (appPromote) return { kind: "appPromote", eventId: appPromote[1]! };
  const appHome = data.match(new RegExp(`^${cb.appHome}:(${UUID_RE})$`));
  if (appHome) return { kind: "appHome", applicationId: appHome[1]! };
  const payVerify = data.match(new RegExp(`^${cb.payVerify}:(${UUID_RE})$`));
  if (payVerify) return { kind: "payVerify", applicationId: payVerify[1]! };
  const payReject = data.match(new RegExp(`^${cb.payReject}:(${UUID_RE})$`));
  if (payReject) return { kind: "payReject", applicationId: payReject[1]! };
  const refundNext = data.match(new RegExp(`^${cb.refundNext}:(${UUID_RE})$`));
  if (refundNext) return { kind: "refundNext", applicationId: refundNext[1]! };
  const attendYes = data.match(new RegExp(`^${cb.attendYes}:(${UUID_RE})$`));
  if (attendYes) return { kind: "attendYes", applicationId: attendYes[1]! };
  const attList = data.match(new RegExp(`^${cb.attList}:(${UUID_RE})$`));
  if (attList) return { kind: "attList", eventId: attList[1]! };
  const attendNo = data.match(new RegExp(`^${cb.attendNo}:(${UUID_RE})$`));
  if (attendNo) return { kind: "attendNo", applicationId: attendNo[1]! };
  const criteria = data.match(new RegExp(`^${cb.criteria}:(${UUID_RE})$`));
  if (criteria) return { kind: "criteria", eventId: criteria[1]! };
  if (data === cb.critAdd) return { kind: "critAdd" };
  const critField = data.match(/^ctf:([a-z_]+)$/);
  if (critField) return { kind: "critField", fieldKey: critField[1]! };
  if (data === cb.critHard) return { kind: "critHard" };
  if (data === cb.critPriority) return { kind: "critPriority" };
  const critRemove = data.match(new RegExp(`^${cb.critRemove}:(${UUID_RE})$`));
  if (critRemove) return { kind: "critRemove", criterionId: critRemove[1]! };
  const announce = data.match(new RegExp(`^${cb.announce}:(${UUID_RE})$`));
  if (announce) return { kind: "announce", eventId: announce[1]! };
  const annSegment = data.match(/^ans:([a-z_]+)$/);
  if (annSegment) return { kind: "annSegment", segment: annSegment[1]! };
  if (data === cb.annSend) return { kind: "annSend" };
  const csvExport = data.match(new RegExp(`^${cb.csvExport}:(${UUID_RE})$`));
  if (csvExport) return { kind: "csvExport", eventId: csvExport[1]! };
  const fbStart = data.match(new RegExp(`^${cb.fbStart}:(${UUID_RE})$`));
  if (fbStart) return { kind: "fbStart", applicationId: fbStart[1]! };
  const fbRate = data.match(/^fbr:([1-5])$/);
  if (fbRate) return { kind: "fbRate", rating: Number(fbRate[1]) };
  if (data === cb.fbAgainYes) return { kind: "fbAgain", yes: true };
  if (data === cb.fbAgainNo) return { kind: "fbAgain", yes: false };
  if (data === cb.fbSkip) return { kind: "fbSkip" };
  const repsApply = data.match(new RegExp(`^${cb.repsApply}:(${UUID_RE})(?::(admin|representative))?$`));
  if (repsApply) return { kind: "repsApply", orgId: repsApply[1]!, ...(repsApply[2] ? { role: repsApply[2] as "admin" | "representative" } : {}) };
  const repApprove = data.match(new RegExp(`^${cb.repApprove}:(${UUID_RE})$`));
  if (repApprove) return { kind: "repApprove", applicationId: repApprove[1]! };
  const repReject = data.match(new RegExp(`^${cb.repReject}:(${UUID_RE})$`));
  if (repReject) return { kind: "repReject", applicationId: repReject[1]! };
  if (data === cb.ownerPanel) return { kind: "ownerPanel" };
  if (data === cb.ownerOrg) return { kind: "ownerOrg" };
  const ownerAdmin = data.match(new RegExp(`^${cb.ownerAdmin}:(${UUID_RE})$`));
  if (ownerAdmin) return { kind: "ownerAdmin", orgId: ownerAdmin[1]! };
  if (data === cb.inbox) return { kind: "inbox" };
  const reminderAsk = data.match(new RegExp(`^${cb.reminderAsk}:(${UUID_RE})$`));
  if (reminderAsk) return { kind: "reminderAsk", eventId: reminderAsk[1]! };
  if (data === cb.reminderPrefAuto) return { kind: "reminderPref", pref: "auto" };
  if (data === cb.reminderPrefAsk) return { kind: "reminderPref", pref: "ask" };
  if (data === cb.reminderPrefOff) return { kind: "reminderPref", pref: "off" };
  const reminderSend = data.match(new RegExp(`^${cb.reminderSend}:(${UUID_RE})$`));
  if (reminderSend) return { kind: "reminderSend", eventId: reminderSend[1]! };
  const noticeSend = data.match(new RegExp(`^${cb.noticeSend}:(${UUID_RE})$`));
  if (noticeSend) return { kind: "noticeSend", applicationId: noticeSend[1]! };
  const noticeHold = data.match(new RegExp(`^${cb.noticeHold}:(${UUID_RE})$`));
  if (noticeHold) return { kind: "noticeHold", applicationId: noticeHold[1]! };
  if (data === cb.outcomesAuto) return { kind: "outcomes", pref: "auto" };
  if (data === cb.outcomesAsk) return { kind: "outcomes", pref: "ask" };
  if (data === cb.refundNone) return { kind: "refundRule", rule: "none" };
  if (data === cb.refundAlways) return { kind: "refundRule", rule: "always" };
  if (data === cb.refundMin) return { kind: "refundRule", rule: "min_participants" };
  const paySettings = data.match(new RegExp(`^${cb.paySettings}:(${UUID_RE})$`));
  if (paySettings) return { kind: "paySettings", eventId: paySettings[1]! };
  if (data === cb.payAmount) return { kind: "payAmount" };
  if (data === cb.payDestination) return { kind: "payDestination" };
  if (data === cb.payInstructions) return { kind: "payInstructions" };
  if (data === cb.payPlacementNone) return { kind: "payPlacement", placement: "none" };
  if (data === cb.payPlacementBefore) return { kind: "payPlacement", placement: "before_review" };
  if (data === cb.payPlacementAfter) return { kind: "payPlacement", placement: "after_acceptance" };
  const commConfig = data.match(new RegExp(`^${cb.commConfig}:(${UUID_RE})$`));
  if (commConfig) return { kind: "commConfig", eventId: commConfig[1]! };
  const fbSched = data.match(new RegExp(`^${cb.fbSched}:(${UUID_RE})$`));
  if (fbSched) return { kind: "fbSched", eventId: fbSched[1]! };
  const resched = data.match(new RegExp(`^${cb.resched}:(${UUID_RE})$`));
  if (resched) return { kind: "resched", eventId: resched[1]! };
  if (data === cb.orgMemberRoleRep) return { kind: "orgMemberRole", role: "representative" };
  const tagToggle = data.match(/^tg:(\d{1,3})$/);
  if (tagToggle) return { kind: "tagToggle", index: Number(tagToggle[1]) };
  const publishC = data.match(new RegExp(`^${cb.eventPublish}:(${UUID_RE})$`));
  if (publishC) return { kind: "eventPublish", eventId: publishC[1]! };
  const unpublishC = data.match(new RegExp(`^${cb.eventUnpublish}:(${UUID_RE})$`));
  if (unpublishC) return { kind: "eventUnpublish", eventId: unpublishC[1]! };
  const cancelC = data.match(new RegExp(`^${cb.eventCancelConfirm}:(${UUID_RE})$`));
  if (cancelC) return { kind: "eventCancelConfirm", eventId: cancelC[1]! };
  const hideC = data.match(new RegExp(`^${cb.eventHide}:(${UUID_RE})$`));
  if (hideC) return { kind: "eventHide", eventId: hideC[1]! };
  const restoreC = data.match(new RegExp(`^${cb.eventRestore}:(${UUID_RE})$`));
  if (restoreC) return { kind: "eventRestore", eventId: restoreC[1]! };
  const orgToggle = data.match(new RegExp(`^${cb.eventOrgToggle}:(${UUID_RE})$`));
  if (orgToggle) return { kind: "eventOrgToggle", orgId: orgToggle[1]! };
  if (data === cb.eventCreate) return { kind: "eventCreate" };
  if (data === cb.eventFormCreate) return { kind: "eventFormCreate" };
  if (data === cb.findTags) return { kind: "findTags" };
  if (data === cb.orgCreate) return { kind: "orgCreate" };
  const myEv = data.match(/^em(?::([01])(?::(\d{1,3}))?|:(\d{1,3}))?$/);
  if (myEv) return myEv[3] ? { kind: "myEvents", page: Number(myEv[3]), archived: false } : { kind: "myEvents", page: myEv[2] ? Number(myEv[2]) : 0, archived: myEv[1] === "1" };
  if (data === cb.myOrgs) return { kind: "myOrgs" };
  if (data === cb.findClearTags) return { kind: "findClearTags" };
  if (data === cb.createForm) return { kind: "createForm" };
  if (data === cb.myForms) return { kind: "myForms" };
  if (data === cb.fieldType) return { kind: "fieldType" };
  if (data === cb.profileFieldsSave) return { kind: "profileFieldsSave" };
  if (data === cb.fieldAdd) return { kind: "fieldAdd" };
  if (data === cb.fieldPreview) return { kind: "fieldPreview" };
  if (data === cb.fieldBack) return { kind: "fieldBack" };
  switch (data) {
    case cb.menu: return { kind: "menu" };
    case cb.find: return { kind: "find" };
    case cb.create: return { kind: "create" };
    case cb.info: return { kind: "info" };
    case cb.editProfile: return { kind: "editProfile" };
    case cb.advanced: return { kind: "advanced" };
    case cb.recover: return { kind: "recover" };
    case cb.linkAccount: return { kind: "linkAccount" };
    case cb.unlinkAccount: return { kind: "unlinkAccount" };
    case cb.confirmUnlink: return { kind: "confirmUnlink" };
    case cb.confirmYes: return { kind: "confirmYes" };
    case cb.recoverBack: return { kind: "recoverBack" };
    case cb.backToMenu: return { kind: "backToMenu" };
    default: return { kind: "unknown" };
  }
}
