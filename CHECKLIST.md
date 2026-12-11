# Bot Test Checklist — everything that exists in the bot

_Revision 4 — 20 Azar 1405 (2026-12-11)._
_Built from the code (src/worker.ts, src/core/handlers.ts, src/platforms/telegram/texts.ts,
src/db/*, src/core/*), not from memory. Every entry is an action to perform in the live bot._
_Check an item by flipping 🔶 → ✅ (directly in this file)._
_All buttons are inline buttons inside the bot. The Persian names below are the actual labels._

**How to test quickly:** one normal account + a second "stranger" account + a third "co-organizer" account.
Pick an organizer and an attendee. Re-use one published event with a form containing one of every question type.

---

## 0. Preconditions / smoke test

- 🔶 Run tests: `npm run typecheck && npm test` — expect 9 test files, 119 tests, 0 fail ✅ checked 2026-12-11
- 🔶 `GET /health` returns `{"ok":true,"bot":"KhuEventsBot","phase":4}` ✅ checked 2026-12-11
- 🔶 3 accounts are ready: A = organizer, B = participant, C = stranger/co-organizer; each has sent `/start` once.

---

## 1. Commands, identity, linking, recovery (§3, §19)

- 🔶 A: send unknown text → reply "دستور شناخته نشد. از منوی اصلی ادامه دهید:" + menu keyboard.
- 🔶 A: send `/start` → Persian welcome + 3 buttons: 🔍 پیدا کردن فعالیت و ثبت‌نام · 🎪 فعالیت‌های من · 👤 اطلاعات شخصی من.
- 🔶 A: send `/profile` → opens «اطلاعات شخصی من».
- 🔶 A: send `/linkme` → "اتصال حساب دیگر" panel + generated link code.
- 🔶 A: 👤 اطلاعات شخصی من → ⚙️ پیشرفته → 🔗 اتصال تلگرام و بله panel shows both linked accounts.
- 🔶 B: send `/link CODE` (`/start CODE`) with the code from A → "حساب متصل شد"; B now sees A's profile/events/registrations.
- 🔶 A: send `/recover` → type the old username or numeric ID → type a reason → owner receives the ticket and can approve/reject (buttons `ra:` / `rr:`).
- 🔶 A: send `/unlink` → confirm → "اتصال این حساب قطع شد" (profile + registrations stay).
- 🔶 A or B: send `/delete` → data is wiped (person, profile, accounts).
- 🔶 A: wrong code → "کد نامعتبر یا منقضی شده است…" (no link).
- 🔶 A: link code reused after success → "این کد قبلاً استفاده شده است."
- 🔶 B: Bale → send `/start` (once) → then cross-platform link with a code from Telegram.
- 🔶 A: send `/help` → help text + menu.

---

## 2. Profile editing (§3)

Open: 👤 اطلاعات شخصی من → ✏️ ویرایش اطلاعات (14 fields in a grid; filled = own emoji, empty = ❌).

- 🔶 Edit first name (free text) → toast "«نام» به «…» به‌روزرسانی شد." and grid shows ✅ for it.
- 🔶 Edit last name with Latin + Persian digits mixed (e.g. "A110101") → accepted and saved.
- 🔶 Edit gender → choice buttons (زن/مرد) → saved.
- 🔶 Edit education level → choice buttons → saved.
- 🔶 Edit field of study (free text) → saved.
- 🔶 Edit entry year: try "403" (short year) → confirmation prompt → ✅ بله، درست است → saved as ۴۰۳؛ then try "1400/13/40" → rejected with error.
- 🔶 Edit phone number: "09…" valid → saved; "0912" (short) → rejected.
- 🔶 Edit student number (free text) → saved.
- 🔶 Edit national ID (۱۰ رقم) → saved; "123" → rejected.
- 🔶 Edit father's name (free text) → saved.
- 🔶 Edit birthdate (سال/ماه/روز): "۱۳۸۴/۷/۱۲" → confirmation prompt (needs confirm) → saved; "۱۴۰۵/۱۳/۰۱" → rejected.
- 🔶 Edit dormitory residency → choice buttons (خوابگاه/خوابگاه نیست) → saved.
- 🔶 Edit medical info (free text, optional) → saved.
- 🔶 Edit bank card number (۱۶ رقم) → saved; short → rejected; shows masked `•••• xxxx` after save.
- 🔶 Mid-edit: send `/start` → edit resumes (state in `flow_sessions`), nothing lost.
- 🔶 A: tap "↩️ بازگشت به منو" → back to main menu.
- 🔶 Stranger C: 👤 اطلاعات شخصی من → list of own events/registrations only (no cross-user profile peeking).
- 🔶 Each edit page shows exactly **1** emoji per heading (no duplicates).

---

## 3. Event builder (§6.1, §16.1 — organizer A)

Open: 🎪 فعالیت‌های من → ➕ فعالیت جدید.

- 🔶 Type event title (2–120) → event home shows title + 📝 فرم‌های ثبت‌نام + 🏢 سازمان‌ها + ❓ پرسش‌های متداول + 👥 هم‌سازمان‌دهنده‌ها.
- 🔶 Editors grid — test each, saved = ✅ own emoji (currently shows saved/empty):
  - [x] 📌 عنوان فعالیت
  - [x] 📄 توضیحات
  - [x] 📍 مکان
  - [x] 🗓️ تاریخ‌ها (submenu)
  - [x] 👥 ظرفیت
  - [x] 🏷️ برچسب‌ها
  - [x] 📞 تماس پشتیبانی (`@some_name` or without @, ≥5 chars)
- 🔶 Clear any optional editor → confirm → empty ❌; non-clearable title stays.
- 🔶 Date editing: each of start/end/registration-open/registration-close:
  - valid `۱۴۰۵/۰۹/۲۵ ۱۰:۰۰` (Persian digits) → saved
  - `۴۰۵ ۹ ۲۶ ۷:۴۵` (short year) → confirmation prompt → ✅ → saved
  - end before start → "تاریخ پایان باید بعد از تاریخ شروع باشد."
  - registration window closes before opens → "بازه ثبت‌نام معتبر نیست…"
  - invalid Jalali (e.g. `۱۴۰۵/۱۳/۰۱`) → "تاریخ شمسی معتبر بنویسید…"
- 🔶 Duration pattern:
  - one-day (یک‌روزه) → saved
  - multi-day (چندروزه) → saved
  - recurring (دوره‌ای) → enter sessions ۲–۵۲ → pick «ثبت‌نام کل دوره» or «ثبت‌نام هر جلسه» → saved
- 🔶 Capacity: type `۴۰` → fixed 40; type `نامحدود` → unlimited; type `abc` → re-prompt.
- 🔶 Tags: type `ورزش، آموزشی` → saved as two tags; shows in discovery filter.
- 🔶 Support contact: `someone123` → stored as `@someone123`; garbage (e.g. `!!!`) → rejected.
- 🔶 Label shows capacity in discovery/event detail (`👥 0 از ۴۰` via appSeatMeter).
- 🔶 Status buttons present: 🚀 انتشار (draft) / ↩️ بازگشت به پیش‌نویس (published) / لغو فعالیت (danger) / 🗓️ جابه‌جایی زمان.
- 🔶 Publish blocked without orgs → shows reason + buttons to open برچسب‌ها/سازمان‌ها.
- 🔶 Cancel (creator only): لغو فعالیت → confirm screen 1 (⚠️) → confirm screen 2 (⚠️ مطمئنید؟) → event becomes 🗑️ لغوشده, apps keep history, audience notified (see §13).

### 3b. My events (🎪 فعالیت‌های من)

- 🔶 Draft shows in «جاری»; published shows; cancelled/finished/archived in «تمام‌شده و بایگانی» page.
- 🔶 Pagination (5/page) works; page prev/next buttons are present only when >1 page.
- 🔶 Events list labels: sort by created DESC; co-organized events prefixed 👥 (🔶 test with C later).

---

## 4. Form builder (§5)

Open from an event: 📝 فرم‌های ثبت‌نام → ➕ ساخت فرم جدید.

- 🔶 Create form → title prompt → خانه فرم (meta editors: title/intro/outro).
- 🔶 Add one question of **each type** and preview (👁️ پیش‌نمایش):
  - [x] short text — labeled, required
  - [x] long text
  - [x] number (user types `۲۴` → stored `24`)
  - [x] date (Persian-digit Jalali)
  - [x] phone (09…)
  - [x] yes/no (single-choice built-in)
  - [x] single-choice (two options)
  - [x] multiple-choice (multi-select checkboxes in wizard)
  - [x] file upload (struct field exists; **upload works as file_id; organizer can view/re-send later**)
  - [x] static information / instruction (display-only)
  - [x] section heading (structural)
  - [x] profile-field question
- 🔶 Form home shows: 📝 خانه فرم with fields count; intro/outro editors; field list (📋 لیست سوال‌ها).
- 🔶 Field management: move up/down/first/last (list reorders), delete with confirm 2-step (❌ مطمئنید؟ → حذف).
- 🔶 Delete refusal: try deleting a question a conditional references → "امکان حذف نیست"… (model still supports conditional; builder UI for adding conditions was noted as partial).
- 🔶 Versioning: after every edit, form shows نسخه N+1 in the home; old submissions keep the version they used.
- 🔶 Multi-select profile picker: 👤 اطلاعات پروفایل را انتخاب کنید → toggle several fields (auto-save), shows already-selected; full_name pairs first+last; each toggle writes a new version immediately.
- 🔶 Profile-field exercise: add profile-field for bank card → later wizard step shows "مقدار ذخیره‌شده شما: …" (reuse) or asks.
- 🔶 Preview mode: 👀 پیش‌نمایش shows numbered questions + intro/outro, each screen button-carrying.
- 🔶 Paginated forms list: 6+ forms on one event → page 2 works.

---

## 5. Events → participants: discovery (§6.4)

- 🔶 B: 🔍 پیدا کردن فعالیت و ثبت‌نام → published events listed with title + Jalali date.
- 🔶 🏷️ فیلتر برچسب‌ها: toggle ورزش → ✅; shows only events with ورزش (OR semantics); toggle آموزشی too → both appear (OR), ranked by match count.
- 🔶 ❌ پاک کردن فیلتر → all events again.
- 🔶 Open event detail → summary + 📋 فرم‌های ثبت‌نام preview + seat meter + support contact.
- 🔶 Detail shows FAQs (❓) if any (🔶 after §10).
- 🔶 Detail shows social proof if you attended another event they joined (🔶 after §12).
- 🔶 Stranger opens hidden event (hidden = not in discovery).

---

## 6. Organizations & publication approval (§16)

Setup: A creates an org from the event's orgs menu (choose-or-create in one menu).

- 🔶 From event home → 🏢 سازمان‌ها → choose existing org (toggle) or «🏢 ساخت سازمان جدید» → type name → created + you become admin.
- 🔶 Publish flow: after org attached + approved → 🚀 انتشار succeeds; event appears in discovery.
- 🔶 Publish blocked while any org is ⏳ در انتظار → shows blocker + jumps to orgs menu.
- 🔶 Organization home — for admin/rep:
  - ⏳ pending publish requests list with ✅ تأیید / ❌ رد per request
  - 📌 published events with 🙈 پنهان کردن / 👁️ بازیابی (hide/restore)
  - 👥 اعضای سازمان (admin only)
- 🔶 Admin A: edit org name? (creator of org = admin)
- 🔶 Representative R (appointed): same approve/reject + hide/restore. **Cannot** appoint/remove members, cannot co-manage an event she didn't create.
- 🔶 Approve → "✅ تصمیم شما ثبت شد."; event creator sees approval state.
- 🔶 Reject → same; event shows publish-blocked reason.
- 🔶 Hide → event disappears from discovery for everyone; creator is DM'd with reason. Unh hide → reappears.
- 🔶 Creator, not org member: publish requires at least one approved org.

### 6b. Organization members (§16.1 — admin-only)

Open: org home → 👥 اعضای سازمان (view/add/remove by numeric ID or @username).

- 🔶 List members with role (ادمین/نماینده).
- 🔶 ➕ افزودن عضو → type ID/@username → choose role (ادمین/نماینده) → member listed.
- 🔶 Stranger C by ID → added.
- 🔶 Remove last admin → blocked: "آخرین ادمین سازمان حذف نمی‌شود…"
- 🔶 Representative tries 👥 → "فقط ادمین سازمان به این بخش دسترسی دارد."
- 🔶 All actions audited in `admin_actions`.

### 6c. Co-organizers (§16.6)

- 🔶 Event home (creator A) → 👥 هم‌سازمان‌دهنده‌ها → ➕ افزودن → type C's ID/@username → listed as 👥.
- 🔶 C opens event from "فعالیت‌های من" → sees event **with 👥 prefix** → can edit fields, publish, add FAQ, add forms.
- 🔶 C cannot cancel (🗑️ hidden) or manage roster (add/remove buttons hidden; callbacks return denial message).
- 🔶 A removes C → C loses access (events list, forms, panels).

### 6d. Representative applications (§16.2) + owner panel (§16.1)

- 🔶 Non-member opens org home → see apply panel → pick role → position → reason → "درخواست شما برای ادمین‌های سازمان ارسال شد."
- 🔶 Admin of org: rep application appears under 📥 درخواست‌های نمایندگی with ✅ تأیید / ❌ رد → applicant becomes member on approve.
- 🔶 Owner (OWNER_TELEGRAM_ID) → profile panel → 🛡️ پنل مالک بات:
  - 🏢 ساخت سازمان → name → admin ID → "ادمین سازمان تعیین شد." (admin rescue)
- 🔶 📥 نیازمند توجه (inbox): items = review queue (per operated event), pending publish approvals, rep applications → each jumps to the right surface.

---

## 7. FAQs (§15)

- 🔶 (Operator) event home → ❓ پرسش‌های متداول → ➕ افزودن پرسش → type question → type answer → listed with 🗑️ per row.
- 🔶 Delete a FAQ → only that row is removed; operator-only (stranger gets no access).
- 🔶 Participant (B) opens event detail → ❓ پرسش‌های متداول list rendered with answers.

---

## 8. Eligibility / criteria (§7) — operator-side editing

Open: event home → 🎯 شرایط و اولویت‌ها.

- 🔶 + شرط → pick kind (⛔ فقط این گروه / 🎖️ اولویت برای این گروه) → pick profile field (from 14-field picker) → values (comma-separated) → saved.
- 🔶 Remove a criterion with 🗑️ → criteria list updates.
- 🔶 Participant who fails a hard filter sees "متأسفانه شرایط این فعالیت را ندارید…" when they try to start.
- 🔶 Participant who matches a priority criterion gets flagged 🎖️ in the review queue.

---

## 9. Registration — participant fill wizard (§5.2, §8)

Open (as B): event detail → 📝 فرم‌های ثبت‌نام → (form) or your apps page.

- 🔶 Start the form → questions rendered **one per screen** with "سوال X از Y". Each question:
  - **short_text/long_text**: type answer → saved → next.
  - **number**: type `۴۲` → saved as `42`.
  - **date**: type Jalali → saved.
  - **phone**: type 09… → saved.
  - **yes/no**: two buttons (بله/خیر) → auto-advance.
  - **single_choice**: option buttons → auto-advance. (User types **number** if text-field: "۲" → maps to option 2.)
  - **multiple_choice**: checkboxes → ✅ ذخیره انتخاب‌ها → advance.
  - **file**: send a photo/file → "✅ فایل دریافت شد." → advance.
  - **info/heading**: display-only → ➡️ بعدی.
  - **profile-field**: saved value → choice: ✅ استفاده از مقدار ذخیره‌شده OR ✏️ ویرایش و نوشتن. If empty → asks like normal.
- 🔶 **Back/forward**: ⬅️ سوال قبلی returns; 💾 ذخیره و خروج exits — come back from 📝 ثبت‌نام‌های من → ▶️ ادامه فرم resumes at first unanswered question.
- 🔶 **Draft/resume**: fill half → leave mid-flow → send `/start` → reopen → resume (no data loss).
- 🔶 **Summary step**: after last question → بازبینی list → 📤 ثبت نهایی → status becomes ثبت‌شده (submitted) or لیست انتظار (waitlisted if cap hit).
- 🔶 **Reused answers**: pre-filled profile fields do not re-ask (wizard shows value + استفاده).
- 🔶 **Validation feedback**: wrong-type answer (e.g. text in number) → Persian error, stay on field.

### 9b. Participant registration detail ("گام بعد" page)

Open: 📝 ثبت‌نام‌های من (or from discovery/register panel).

- 🔶 Shows: event title, status (✍️ در حال تکمیل / 📥 ثبت‌شده / 🔍 در بررسی / ✅ تأییدشده / ✔ قطع‌شده / ⏳ لیست انتظار / ↩️ پس‌گرفته‌شده / 🗑️ لغوشده).
- 🔶 Seat meter: 👥 X از Y صندلی پر شده.
- 🔶 Queue position when waitlisted: "⏳ جایگاه شما در انتظار: N".
- 🔶 💳 ارسال رسید پرداخت (when payment required; see §11).

### 9c. My registrations (§8.3)

- 🔶 List all own applications sorted by recency; each shows event title + status.
- 🔶 ▶️ ادامه فرم for in_progress → resumes.
- 🔶 View details button per registration.
- 🔶 Withdraw (in_progress/submitted/under_review/waitlisted) → confirm → status ↩️ پس‌گرفته‌شده. (Draft withdraw works today — tested ✓.)
- 🔶 Withdraw of approved/confirmed → not allowed (no withdraw button).
- 🔶 Cancel own (approved/confirmed events) → cancel → refund check runs (shared rule).
- 🔶 Resubmit a rejected request → starts fresh draft (status in_progress).

---

## 10. Review queue, capacity, waitlist (§8, §10) — operator-side

Open (as A or C): event home → 📬 صف بررسی درخواست‌ها (from app view / participant register panel).

- 🔶 Queue listed with badges: 🎖️ = priority; 💳✅ = payment verified; 💳⏳ = receipt waiting; 📋 = needs attention.
- 🔶 View applicant (👁️ مشاهده درخواست) → full answers + payment status + attendance + refund state.
- 🔶 Decisions (conditional — only first decided wins):
  - ✅ تأیید — status becomes approved.
  - ❌ رد — status becomes rejected (message is considerate).
  - ⏳ لیست انتظار — status becomes waitlisted.
  - Trying to approve a waitlisted person → "ابتدا به صف بررسی دعوتش کنید." (promote first).
- 🔶 Waitlist promote (⬆️ دعوت نفر اول انتظار) → first waitlisted → submitted (in queue order FIFO/priority).
- 🔶 Capacity flow (already in tests): capacity 1 → first submit → submitted (seat); second submit → waitlisted (no seat). ✅
- 🔶 Seat meter updates live (👥 asked vs occupied).
- 🔶 DMs: creator gets DM on new submission; applicant DM'd on decision (approve/reject/waitlist) with polite wording.
- 🔶 Conditional transition race: two operators decide same app → second sees "این درخواست همین حالا تغییر وضعیت داده است."

---

## 11. Payments & receipts (§9) — both placements

Settings: comm config (💬 ارتباطات و پرداخت) → 💳 تنظیمات پرداخت.

- 🔶 Payment placement radio: 🚫 بدون پرداخت / 📥 پیش از بررسی (before_review) / ✅ پس از تأیید (after_acceptance).
- 🔶 Amount (مبلغ) / destination (مقصد — card/ID) / instructions (دستور پرداخت) free texts.
- 🔶 **Before review (before_review)**: participant submits → immediately asked to upload receipt → upload photo/document + optional reference number (کد پیگیری) → "✅ رسید شما دریافت شد و در حال بررسی است." → operator verifies from 📬 صف بررسی (✅ تأیید پرداخت or ❌ رد رسید) → applicant DM'd outcome.
- 🔶 **After acceptance (after_acceptance)**: same but asked after approval.
- 🔶 No-payment events: no receipt prompts anywhere.
- 🔶 Operators see: payment state icon in queue; pay-verify buttons on app view; advance refund (pending → processing → completed).

---

## 12. Attendance (§18)

- 🔶 Operator opens Attendance list (📋 حضور و غیاب) → per confirmed/approved applicant: ✅ حاضر or ❌ غایب.
- 🔶 Mark per applicant; re-mark changes state; audited.
- 🔶 Participant never marks themselves.
- 🔶 (Optional) organizer hides panel? No — direct list only.

---

## 13. Communication & refunds (§12, §9.2)

Settings (per event): event home → 💬 ارتباطات و پرداخت (comm config).

- 🔶 Outcome notices pref: ✅ خودکار ارسال شود vs 📥 هنگام نتیجه از من بپرس → creator asked before each notification.
- 🔶 Reminders pref: auto / ask / off.
- 🔶 Refund rule: 🚫 بدون استرداد / 💸 استرداد همیشه / 📈 استرداد در صورت حداقل شرکت‌کننده → enter threshold number.
- 🔶 Participant cancels own approved registration → shared refund check runs; if eligible, refund row created (pending) + bank card reused from profile; operator advances (pending → processing → completed).
- 🔶 Event cancelled: everyone with submitted+ status is notified once; each payment refund-checked with the same rule; per-person history preserved.

---

## 14. Announcements (§12.1, §12.4)

Open: event home → 📣 پیام همگانی.

- 🔶 Pick audience segment (deduplicated): started/submitted/awaiting_review/approved/confirmed/waitlisted/cancelled/attended.
- 🔶 Type message → preview → 📤 ارسال پیام.
- 🔶 Confirmed: "📣 پیام برای N نفر ارسال شد." N = distinct people matched.
- 🔶 Empty segment: 0 recipients, no broadcast (new guard) — seen as zero-sent toast.

---

## 15. Scheduled jobs / Cron (§12.2, §12.3, §14)

(Wrangler `scheduled` at `*/15`; one-shot runs.)

- 🔶 **Abandonment**: start a draft, leave it untouched ≥2h → one reminder DM with ▶️ ادامه فرم. One only (deduplicated). Not sent if the app is submitted/withdrawn/cancelled or the event closes.
- 🔶 **Event reminder**: operator sets یادآوری (⏰): text + Jalali date/time. On due date:
  - reminders=auto → sent to submitted/approved/confirmed/waitlist automatically.
  - reminders=ask → creator is DM'd with buttons: 📤 همین حالا بفرست / خودکار ارسال شود / هیچ یادآوری‌ای نباشد. (per §12.2)
  - reminders=off → never sent.
- 🔶 **Feedback prompt**: after the event ends (+24h), one DM "نظرت چیست؟" with rate button (⭐).
- 🔶 One-shot semantics: each scheduled message sent exactly once (status=unsent filter); reruns don't resend.

---

## 16. CSV export & reports (§17)

Open: event home → 📊 خروجی CSV.

- 🔶 Report panel shows counts per status.
- 🔶 📊 خروجی CSV → downloads CSV file with columns: id · status · priority · user · submitted_at · then one column per form field.
- 🔶 File answers appear as **file names** (joined from application_files), not raw file_ids.
- 🔶 Multi-form events: columns aligned per form; answers from the same form only; headers include form title prefix.
- 🔶 Export on event with no applications → header row only.
- 🔶 Errors (network) → friendly error + retry button (not silence).

---

## 17. Post-event feedback (§14)

Open: scheduled prompt ⭐ (or 🏁 after event end). Wizard:

- 🔶 Step 1: rate (۱–۵ estrellas) → tap → auto-advance.
- 🔶 Step 2: "دوباره شرکت می‌کنید؟" → ✅ / ❌.
- 🔶 Step 3: organizational feedback text (free text, optional → ⏭️ رد کردن works).
- 🔶 Step 4: suggestions text → ⏭️ رد کردن works → "🙏 ممنون که نظرتان را گفتید!"
- 🔶 Double-tapping an old button (e.g. stale ⭐) does NOT skip steps (step-guarded).
- 🔶 Only the application's owner can answer (ownership checked at start).
- 🔶 Completed feedback cannot be re-answered (one per application; later answers edit).

---

## 18. Recommendations / social proof (§6.5)

- 🔶 Open event detail as B **after** B attended event X where other people also joined this event → detail shows "👥 N نفر از افرادی که در رویدادهای قبلی شما بودند، این را هم ثبت‌نام کرده‌اند."
- 🔶 Count requires N ≥ 2 (threshold). Counts only — never names.
- 🔶 No social proof line when you attended nothing or few.

---

## 19. Event cancellation / reschedule propagation (§8.4)

- 🔶 Creator cancels: event status=🗑️ لغوشده; all submitted+/approved/confirmed/waitlisted people get **one** cancellation DM (not duplicates).
- 🔶 Refund check runs once per payment with the shared rule (none/always/min_participants).
- 🔶 Draft applications are untouched.
- 🔶 🗓️ جابه‌جایی زمان (reschedule): set new start date → participants (submitted+/approved/confirmed/waitlisted) get "🗓️ تاریخ/ساعت این رویداد تغییر کرد. درخواست شما سر جایش است." Operator can be any event operator (co-organizer too).

---

## 20. Organization authority edge cases (§16)

- 🔶 Creator of org is its first admin.
- 🔶 Admin appoints representative → representative retains **normal-user** abilities only (can approve publish + hide/restore; cannot edit/manage someone else's event; cannot appoint/remove).
- 🔶 Admin can appoint/remove other admins & representatives — audit history has who/what/when.
- 🔶 Last admin cannot be removed ("آخرین ادمین سازمان حذف نمی‌شود؛ مالک بات ادمین جدید تعیین می‌کند").
- 🔶 Platform owner (owner panel): create org + designate admin; cannot manage representatives or edit content.

---

## 21. Empty / denied states (no dead ends)

- 🔶 No published events → "در حال حاضر فعالیتی منتشر نشده است. 🙏" + buttons.
- 🔶 No forms on event → "این فعالیت هنوز فرمی ندارد." + create-friend action when operator.
- 🔶 No orgs → "هنوز سازمانی … نشده است." + action.
- 🔶 No FAQ → "هنوز پرسش متداولی ثبت نشده است." + add action.
- 🔶 No applications for operator → "درخواستی برای بررسی ندارید. ✅".
- 🔶 All inline-button pages carry a back button; text replies (user messages) carry a keyboard. (Tested in buttons.test.ts ✓)

---

## 22. Co-organizer flows — full (already §6c, quick re-check)

- 🔶 Co-organizer edits capacity/tags/support/format/criteria/FAQ/forms — all work with the same keyboards.
- 🔶 Co-organizer removes **creator** (self) → blocked.
- 🔶 Co-organizer promotes waitlisted, verifies payments, advances refunds, marks attendance, exports CSV.
- 🔶 Co-organizer tries cancel → button hidden.
- 🔶 Co-organizer creates org from event orgs menu → becomes admin of that org.

---

## 23. Admin inbox / needs attention (§16.4)

- 🔶 📥 نیازمند توجه aggregates: review queue (per operated event), pending approvals, rep applications, payments pending, refunds pending.
- 🔶 Each row jumps to the relevant surface (review queue / org home / rep apps).

---

## 24. Platform parity (Telegram ⇄ Bale) (§20)

- 🔶 Same core sequences available on Bale: /start, events, forms, registration, orgs.
- 🔶 Bale quirks already handled:
  - **No rich HTML** — Bale sees plain text (fallback).
  - No `style` on buttons for Bale.
  - `answerCallbackQuery` failures don't throw; edit errors do propagate (spec-tests ✓ phase1.test.ts).
  - Link/recovery works cross-platform (codes, tickets).
- 🔶 Bale webhook is live (verified 403-vs-500 probe ✅).

---

## § quick reference — by entry point

| Entry | What to test |
|---|---|
| `/start` (menu) | 3 buttons; every button does something (no dead button). |
| 👤 اطلاعات شخصی من | §2 (all 14), inbox, owner panel if owner. |
| 🎪 فعالیت‌های من | §3, §3b, 6c/22 (co-organizer), 📬 review queue (§10), 📊 CSV (§16). |
| 🔍 پیدا کردن فعالیت | §5 discovery, social proof (§18), register (§9). |
| ⚙️ پیشرفته | linking (§1), recover, unlink, delete. |
| 🏢 (from orgs menu) | §6, §6b, §6d, members, hide/restore. |
| Cron (scheduled) | §15 (abandonment, reminders, feedback prompts). |

---

## §Known gaps (not in this checklist — intentionally absent)

- Conditional-question **builder UI** (engine supports conditions; UI to add a condition does not) — §4
- Copy-and-customize **form templates** (versioning exists; duplication does not) — §5.1
- Reusable **FAQ templates** / **feedback templates** — §14, §15
- **Post-event media collection** separate from registration uploads — §14
- Automatic **group/channel posting** & QR attendance — postponed in PLAN (§13, §18)
- **Grouped registration** — out of scope (§11)
- **Recommended/full recommendations** — social proof counts shipped (§6.5 partial)

---

*Generated from the shipped code (migrations 0001–0009, src/core/*, src/db/*, src/worker.ts ~3k lines, src/core/handlers.ts keyboards). Re-run `npm test` : 119/119 ✓, `tsc` clean ✓.*
