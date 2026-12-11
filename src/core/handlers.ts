import type { IncomingCallback, IncomingMessage, OutgoingMessage } from "./types";
import { mainMenuKeyboard } from "../platforms/telegram/client";
import { fa, cb, parseCallback } from "../platforms/telegram/texts";
import { FIELD_BY_KEY, ORDERED_FIELDS, profileSummary, profileSummaryHtml, toPersianDigits } from "./profileFields";
import { isNumberedField, managedFields, type FormFieldDefinition } from "./forms";

/**
 * Platform-agnostic routing decisions (PLAN §19). Returns messages for the
 * adapter to send; knows nothing about Telegram's API shape.
 *
 * Phase 1: profile viewing/editing (14-field step wizard in flow_sessions),
 * account linking (/link CODE /linkme) and unlink (/unlink), data deletion.
 * Feature buttons that don't exist yet stay honest placeholders.
 */

export const FLOW_PROFILE = "profile_edit";
export const FLOW_FEEDBACK = "feedback";
export const FLOW_RECOVERY = "recovery";
export const FLOW_LINK_ENTER = "link_enter";
export const FLOW_FORM_BUILDER = "form_builder";
export const FLOW_EVENT_BUILDER = "event_builder";
export const FLOW_ORG_BUILDER = "org_builder";
export const FLOW_DISCOVERY = "discovery";
export const FLOW_REGISTRATION = "registration";

export const FORM_FIELD_TYPES: Array<[string, string]> = [
  ["short_text", "متن کوتاه"],
  ["long_text", "متن طولانی"],
  ["number", "عدد"],
  ["date", "تاریخ"],
  ["phone", "تلفن"],
  ["yes_no", "بله/خیر"],
  ["single_choice", "تک‌گزینه‌ای"],
  ["multiple_choice", "چندگزینه‌ای"],
  ["file", "فایل"],
  ["info", "متن ثابت"],
  ["heading", "عنوان بخش"],
];

export const btn = (label: string, callbackData: string) => ({ label, callbackData });

/** Info page: everyday actions + your organizations. Everything else lives in Advanced. */
export function profileMenuKeyboard(): OutgoingMessage["keyboard"] {
  return [
    [{ label: fa.editProfile, callbackData: cb.editProfile }],
    [{ label: fa.myRegs, callbackData: cb.myRegs }],
    [{ label: fa.inbox, callbackData: cb.inbox }],
    [{ label: fa.myOrgs, callbackData: cb.myOrgs }],
    [{ label: fa.advanced, callbackData: cb.advanced }],
    [{ label: fa.backToMenu, callbackData: cb.menu }],
  ];
}

/**
 * Create hub: events only (PLAN §1). A form is a sub-object of an event
 * (created from the event, never standalone) and organizations are a
 * person's capabilities (from «اطلاعات شخصی من»), not creator entries.
 */
export function createHubKeyboard(): OutgoingMessage["keyboard"] {
  return [
    [{ label: fa.createEvent, callbackData: cb.eventCreate }],
    [{ label: fa.myEvents, callbackData: cb.myEvents }],
    [{ label: fa.back, callbackData: cb.menu }],
  ];
}

/** Event home: forms/orgs full-width, editors 2-per-row with filled/empty emoji (profile-grid language). */
export function eventHomeKeyboard(eventId: string, opts: { published?: boolean; cancelled?: boolean; filled?: string[]; isCreator?: boolean } = {}): OutgoingMessage["keyboard"] {
  if (opts.cancelled) {
    return [[{ label: fa.back, callbackData: cb.myEvents }]];
  }
  const has = (k: string) => (opts.filled ?? []).includes(k);
  const ed = (emoji: string, label: string, filledKey: string) => ({
    label: `${has(filledKey) ? emoji : "❌"} ${label}`,
    callbackData: `${cb.eventEdit}:${filledKey}:${eventId}`,
  });
  const rows: OutgoingMessage["keyboard"] = [
    [{ label: fa.eventForms, callbackData: `${cb.eventForms}:${eventId}` }],
    [{ label: fa.eventOrgs, callbackData: `${cb.eventOrgs}:${eventId}` }],
    [{ label: fa.eventFaqs, callbackData: `${cb.eventFaqs}:${eventId}` }],
    [{ label: fa.eventCoorgs, callbackData: `${cb.eventCoorgs}:${eventId}` }],
    [
      { label: fa.critTitle, callbackData: `${cb.criteria}:${eventId}` },
      { label: fa.attendTitle, callbackData: `${cb.attList}:${eventId}` },
    ],
    [
      { label: fa.annTitle, callbackData: `${cb.announce}:${eventId}` },
      { label: fa.csvExportBtn, callbackData: `${cb.csvExport}:${eventId}` },
    ],
    [
      { label: fa.commTitle, callbackData: `${cb.commConfig}:${eventId}` },
      { label: fa.paySettings, callbackData: `${cb.paySettings}:${eventId}` },
    ],
    [
      { label: fa.reminderTitle, callbackData: `${cb.reminderAsk}:${eventId}` },
      { label: fa.fbSched, callbackData: `${cb.fbSched}:${eventId}` },
    ],
    [
      { label: `📌 ${fa.eventEditTitle}`, callbackData: `${cb.eventEdit}:title:${eventId}` },
      ed("📄", fa.eventEditDesc, "description"),
    ],
    [
      ed("📍", fa.eventEditLocation, "location"),
      { label: `${has("startsAt") || has("endsAt") ? "🗓️" : "❌"} ${fa.eventEditDates}`, callbackData: `${cb.eventEdit}:dates:${eventId}` },
    ],
    [
      ed("👥", fa.eventEditCapacity, "capacity"),
      ed("🏷️", fa.eventEditTags, "tags"),
    ],
    [ed("📞", fa.eventEditSupport, "support")],
  ];
  rows.push(opts.published
    ? [{ label: fa.eventUnpublish, callbackData: `${cb.eventUnpublish}:${eventId}` }]
    : [{ label: fa.eventPublish, callbackData: `${cb.eventPublish}:${eventId}` }]);
  // Reschedule (§8.4): any operator moves the date and notifies participants.
  rows.push([{ label: fa.eventReschedule, callbackData: `${cb.resched}:${eventId}` }]);
  // Cancel is creator-only (§8.4, §16.6) — co-organizers never see it.
  if (opts.isCreator !== false) {
    rows.push([{ label: fa.eventCancel, callbackData: `${cb.eventCancel}:${eventId}`, style: "danger" }]);
  }
  rows.push([{ label: fa.back, callbackData: cb.myEvents }]);
  return rows;
}

/**
 * Dates submenu (PLAN §6.1/§6.3): start/end, registration window and
 * duration pattern — filled/empty emoji like the profile grid.
 */
export function eventDatesKeyboard(eventId: string, opts: { hasStart: boolean; hasEnd: boolean; hasRegStart: boolean; hasRegEnd: boolean }): OutgoingMessage["keyboard"] {
  const d = (label: string, filled: boolean, which: string) => ({
    label: `${filled ? "🗓️" : "❌"} ${label}`,
    callbackData: `${cb.eventEdit}:${which}:${eventId}`,
  });
  return [
    [d(fa.eventEditStart, opts.hasStart, "starts_at"), d(fa.eventEditEnd, opts.hasEnd, "ends_at")],
    [d(fa.eventEditRegStart, opts.hasRegStart, "reg_starts_at"), d(fa.eventEditRegEnd, opts.hasRegEnd, "reg_ends_at")],
    [{ label: `🔁 ${fa.eventEditDuration}`, callbackData: `${cb.eventEdit}:duration:${eventId}` }],
    [{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }],
  ];
}

/** Duration-pattern choice (PLAN §6.3): one-day / multi-day / recurring. */
export function eventDurationKeyboard(eventId: string): OutgoingMessage["keyboard"] {
  return [
    [
      { label: fa.durationOneDay, callbackData: cb.durationOne },
      { label: fa.durationMultiDay, callbackData: cb.durationMulti },
    ],
    [{ label: fa.durationRecurring, callbackData: cb.durationRecurring }],
    [{ label: fa.back, callbackData: `${cb.eventEdit}:dates:${eventId}` }],
  ];
}

/** Recurring registration coverage: whole series vs per session (PLAN §6.3). */
export function durationCoversKeyboard(eventId: string): OutgoingMessage["keyboard"] {
  return [
    [{ label: fa.durationWholeSeries, callbackData: cb.durationWhole }],
    [{ label: fa.durationPerSession, callbackData: cb.durationPerSession }],
    [{ label: fa.back, callbackData: `${cb.eventEdit}:duration:${eventId}` }],
  ];
}

/**
 * Forms of one event (5 per page): «new form» on top, then this event's
 * forms only — forms never appear outside their event.
 */
export function eventFormsKeyboard(
  eventId: string,
  pageForms: { id: string; title: string; currentVersion: number }[],
  page: number,
  totalPages: number,
): OutgoingMessage["keyboard"] {
  const rows: OutgoingMessage["keyboard"] = [[{ label: fa.createForm, callbackData: cb.eventFormCreate }]];
  for (const f of pageForms) {
    rows.push([{ label: `📝 ${f.title} — نسخه ${f.currentVersion}`, callbackData: `${cb.formHome}:${f.id}` }]);
  }
  if (totalPages > 1) {
    const pager: NonNullable<OutgoingMessage["keyboard"]>[number] = [];
    if (page > 0) pager.push({ label: fa.formPagePrev, callbackData: `${cb.eventForms}:${eventId}:${page - 1}` });
    if (page < totalPages - 1) pager.push({ label: fa.formPageNext, callbackData: `${cb.eventForms}:${eventId}:${page + 1}` });
    if (pager.length) rows.push(pager);
  }
  rows.push([{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]);
  return rows;
}

/** Discovery tag filter: 2-per-row ✅/❌ (same as profile picker), index callbacks (≤64 bytes). */
export function tagFilterKeyboard(allTags: string[], selected: string[]): OutgoingMessage["keyboard"] {
  const rows: OutgoingMessage["keyboard"] = [];
  allTags.forEach((slug, i) => {
    if (i % 2 === 0) rows.push([]);
    rows.at(-1)!.push({
      label: `${selected.includes(slug) ? "✅" : "❌"} ${slug}`,
      callbackData: `${cb.tagToggle}:${i}`,
    });
  });
  if (selected.length) rows.push([{ label: fa.findClearTags, callbackData: cb.findClearTags }]);
  rows.push([{ label: fa.back, callbackData: cb.find }]);
  return rows;
}

/**
 * Organization picker for an event: choose existing OR create new, in ONE
 * menu. Single-id toggle callbacks; the event comes from flow state.
 */
export function eventOrgsKeyboard(orgs: { id: string; name: string }[], linkedIds: string[], backData: string): OutgoingMessage["keyboard"] {
  const rows: OutgoingMessage["keyboard"] = [];
  for (let i = 0; i < orgs.length; i += 2) {
    rows.push(orgs.slice(i, i + 2).map((o) => ({
      label: `${linkedIds.includes(o.id) ? "✅" : "❌"} ${o.name}`,
      callbackData: `${cb.eventOrgToggle}:${o.id}`,
    })));
  }
  rows.push([{ label: fa.orgCreateNew, callbackData: cb.orgCreate }]);
  rows.push([{ label: fa.back, callbackData: backData }]);
  return rows;
}

/** Organization home rows: pending inbox (detail + ✅/❌ single-id callbacks). */
export function orgHomeKeyboard(pending: { id: string; title: string }[]): OutgoingMessage["keyboard"] {
  const rows: OutgoingMessage["keyboard"] = [];
  for (const e of pending) {
    rows.push([{ label: `⏳ ${e.title}`, callbackData: `${cb.eventDetail}:${e.id}` }]);
    rows.push([
      { label: fa.orgApprove, callbackData: `${cb.orgApprove}:${e.id}`, style: "success" },
      { label: fa.orgReject, callbackData: `${cb.orgReject}:${e.id}`, style: "danger" },
    ]);
  }
  rows.push([{ label: fa.back, callbackData: cb.info }]);
  return rows;
}

export function formsKeyboard(): OutgoingMessage["keyboard"] {
  // Legacy fallback only (old messages): forms are created inside events now.
  return [
    [{ label: fa.myEvents, callbackData: cb.myEvents }],
    [{ label: fa.back, callbackData: cb.myEvents }],
  ];
}

export function fieldTypeKeyboard(formId?: string): OutgoingMessage["keyboard"] {
  // Profile fields are the main entry (one big full-width row on top),
  // not a buried pair — the only way into the profile picker.
  const rows: OutgoingMessage["keyboard"] = [
    [{ label: fa.formUseProfile, callbackData: "ftv:profile_field" }],
  ];
  for (let i = 0; i < FORM_FIELD_TYPES.length; i += 2) {
    rows.push(FORM_FIELD_TYPES.slice(i, i + 2).map(([value, label]) => ({ label, callbackData: `ftv:${value}` })));
  }
  rows.push([{ label: fa.back, callbackData: formId ? `${cb.formHome}:${formId}` : cb.myForms }]);
  return rows;
}

export function formHomeKeyboard(formId: string, eventId?: string | null, opts: { hasIntro?: boolean; hasOutro?: boolean } = {}): OutgoingMessage["keyboard"] {
  const meta = (emoji: string, label: string, filled: boolean, which: string) => ({
    label: `${filled ? emoji : "❌"} ${label}`,
    callbackData: `${cb.formMetaEdit}:${which}:${formId}`,
  });
  return [
    [
      { label: fa.formAddQuestion, callbackData: `${cb.formAddField}:${formId}` },
      { label: fa.formFieldsList, callbackData: `${cb.formFieldsList}:${formId}` },
    ],
    [
      { label: fa.formPreviewButton, callbackData: `${cb.formPreview}:${formId}` },
      meta("📌", fa.formEditTitle, true, "title"),
    ],
    [
      meta("📄", fa.formEditIntro, !!opts.hasIntro, "intro"),
      meta("📄", fa.formEditOutro, !!opts.hasOutro, "outro"),
    ],
    [{ label: fa.back, callbackData: eventId ? `${cb.eventForms}:${eventId}` : cb.myForms }],
  ];
}

/** Preview/list lines: Persian numbers, once, skipped for info/heading rows. */
export function numberedFieldLines(fields: FormFieldDefinition[]): string[] {
  const lines: string[] = [];
  let n = 0;
  for (const field of managedFields(fields)) {
    if (isNumberedField(field)) {
      n += 1;
      lines.push(`${toPersianDigits(String(n))}. ${field.label}`);
    } else {
      lines.push(field.label);
    }
  }
  return lines;
}

/** Field management list — every field is one tappable row. */
export function fieldListKeyboard(formId: string, fields: FormFieldDefinition[]): OutgoingMessage["keyboard"] {
  const list = managedFields(fields);
  const labels = numberedFieldLines(list);
  const rows: OutgoingMessage["keyboard"] = list.map((field, i) => [{
    label: labels[i] ?? field.label,
    callbackData: `${cb.formField}:${field.stableKey}`,
  }]);
  rows.push([{ label: fa.back, callbackData: `${cb.formHome}:${formId}` }]);
  return rows;
}

/** Per-field sheet: jump-safe moves (first/last) + delete, auto-saved. */
export function formFieldKeyboard(stableKey: string): OutgoingMessage["keyboard"] {
  return [
    [{ label: fa.formMoveUp, callbackData: `${cb.formFieldMove}:up:${stableKey}` }, { label: fa.formMoveDown, callbackData: `${cb.formFieldMove}:down:${stableKey}` }],
    [{ label: fa.formMoveFirst, callbackData: `${cb.formFieldMove}:first:${stableKey}` }, { label: fa.formMoveLast, callbackData: `${cb.formFieldMove}:last:${stableKey}` }],
    [{ label: fa.formDeleteField, callbackData: `${cb.formFieldMove}:delete:${stableKey}`, style: "danger" }],
    [{ label: fa.backToFieldList, callbackData: cb.formFieldsBack }],
  ];
}

export function formFieldDeleteKeyboard(stableKey: string): OutgoingMessage["keyboard"] {
  return [
    [
      { label: fa.formDeleteConfirm, callbackData: `${cb.formFieldDeleteConfirm}:${stableKey}`, style: "danger" },
      { label: fa.backToFieldList, callbackData: cb.formFieldsBack },
    ],
  ];
}


export function profileFieldPickerKeyboard(formId: string, selected: string[] = []): OutgoingMessage["keyboard"] {
  const items: Array<[string, string]> = [
    ["full_name", fa.formProfileFullName],
    ...ORDERED_FIELDS.filter((f) => !new Set(["first_name", "last_name"]).has(f.key)).map((f) => [f.key, f.labelFa] as [string, string]),
  ];
  const rows: OutgoingMessage["keyboard"] = [];
  for (let i = 0; i < items.length; i += 2) {
    rows.push(items.slice(i, i + 2).map(([key, label]) => ({
      label: `${selected.includes(key) ? "✅" : "❌"} ${label}`,
      callbackData: `${cb.profileFieldToggle}:${key}`,
    })));
  }
  rows.push([{ label: fa.back, callbackData: `${cb.formHome}:${formId}` }]);
  return rows;
}

/** Advanced (recovery / danger zone): linking, unlink. Back goes to Info. */
export function advancedKeyboard(): OutgoingMessage["keyboard"] {
  return [
    [{ label: fa.linkAccount, callbackData: cb.linkAccount }],
    [{ label: fa.recoverAccount, callbackData: cb.recover }],
    [{ label: fa.unlinkAccount, callbackData: cb.unlinkAccount }],
    [{ label: fa.back, callbackData: cb.info }],
  ];
}

/**
 * Edit grid: TWO buttons per row (side by side, compact — 14 fields fit
 * in 7 rows instead of 14 tall rows), fundamental fields first
 * (ORDERED_FIELDS). Same icon language as the info panel: filled =
 * the field's own emoji; empty = ❌. Exactly one leading icon, no
 * status checkmarks. Pass the profile so statuses are real.
 */
export function fieldGridKeyboard(profile?: Record<string, string | null>): OutgoingMessage["keyboard"] {
  const buttons = ORDERED_FIELDS.map((f) => ({
    label: `${profile?.[f.key] ? f.emoji : "❌"} ${f.labelFa}`,
    callbackData: `pf:${f.key}`,
  }));
  const rows: OutgoingMessage["keyboard"] = [];
  for (let i = 0; i < buttons.length; i += 2) {
    rows.push(buttons.slice(i, i + 2));
  }
  rows.push([{ label: fa.back, callbackData: cb.info }]);
  return rows;
}

export function choiceKeyboard(key: string, options: { value: string; labelFa: string }[]): OutgoingMessage["keyboard"] {
  return [
    ...options.map((o) => [{ label: o.labelFa, callbackData: `pc:${key}:${o.value}` }]),
    [{ label: fa.backToEditGrid, callbackData: cb.editProfile }],
  ];
}

export function profileViewText(profile: Record<string, string | null>): string {
  return profileSummary(profile);
}

/** Rich HTML view — Telegram-only; Bale falls back to {@link profileViewText}. */
export function profileViewHtml(profile: Record<string, string | null>): string {
  return profileSummaryHtml(profile);
}

const LINK_CODE_RE = /^[A-Za-z0-9]{6,10}$/;

/** Escape user-supplied names for rich HTML (Bot API 10.1). */
function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Shared /start-equivalent home screen (menu button shows the same as /start). */
export function homeScreenMessage(chatId: string, firstName?: string): OutgoingMessage {
  const name = firstName ? ` ${escapeHtml(firstName)}` : "";
  return { chatId, text: fa.homeScreen(name), html: fa.welcomeHtml(name), keyboard: mainMenuKeyboard() };
}

export function handleMessage(msg: IncomingMessage): OutgoingMessage[] {
  const text = msg.text.trim();
  if (text === "/start" || text.startsWith("/start ")) {
    // /start CODE → link the sending account to the code owner's person (PLAN §3).
    const arg = text.slice("/start ".length).trim();
    if (arg && LINK_CODE_RE.test(arg)) {
      return [{ chatId: msg.chatId, text: fa.linkWithCode(arg), keyboard: mainMenuKeyboard() }];
    }
    return [homeScreenMessage(msg.chatId, msg.firstName)];
  }
  if (text === "/help") {
    return [{ chatId: msg.chatId, text: fa.help, keyboard: mainMenuKeyboard() }];
  }
  if (text === "/profile") {
    return [{ chatId: msg.chatId, text: fa.yourInfo, html: fa.crumbLineHtml(fa.crumbInfo, fa.yourInfoHtml), keyboard: profileMenuKeyboard() }];
  }
  if (text === "/linkme") {
    return [{ chatId: msg.chatId, text: fa.linkAccount, keyboard: advancedKeyboard() }];
  }
  if (text === "/recover") {
    return [{ chatId: msg.chatId, text: fa.recoverAskOld, keyboard: [[{ label: fa.back, callbackData: cb.advanced }]] }];
  }
  const linkMatch = text.match(/^\/link\s+([A-Za-z0-9]{6,10})$/i);
  if (linkMatch) {
    return [{ chatId: msg.chatId, text: fa.linkWithCode(linkMatch[1]!), keyboard: mainMenuKeyboard() }];
  }
  if (text === "/unlink") {
    return [{ chatId: msg.chatId, text: fa.confirmUnlink, keyboard: [[{ label: fa.yesUnlink, callbackData: cb.confirmUnlink, style: "danger" }, { label: fa.back, callbackData: cb.advanced }]] }];
  }
  return [{ chatId: msg.chatId, text: fa.unknownCommand, keyboard: mainMenuKeyboard() }];
}

export function handleCallback(cq: IncomingCallback): OutgoingMessage[] {
  const parsed = parseCallback(cq.data);

  switch (parsed.kind) {
    case "menu":
      return [homeScreenMessage(cq.chatId, cq.firstName)];
    case "info":
      return [{ chatId: cq.chatId, text: fa.crumbLine(fa.crumbInfo, fa.yourInfo), html: fa.crumbLineHtml(fa.crumbInfo, fa.yourInfoHtml), keyboard: profileMenuKeyboard() }];
    case "find":
      return [{ chatId: cq.chatId, text: fa.comingSoon, keyboard: mainMenuKeyboard() }];
    case "create":
      return [{ chatId: cq.chatId, text: fa.crumbLine(fa.crumbCreate, fa.createActivity), html: fa.crumbLineHtml(fa.crumbCreate, `<h3>🎪 فعالیت‌های من</h3><p>فعالیت‌های خود را ببینید یا فعالیت جدید بسازید؛ فرم ثبت‌نام داخل خود فعالیت ساخته می‌شود.</p>`), keyboard: createHubKeyboard() }];
    case "myForms":
      return [{ chatId: cq.chatId, text: fa.crumbLine(fa.crumbForms, fa.myForms), html: fa.crumbLineHtml(fa.crumbForms, `<h3>📋 فرم‌های من</h3>`), keyboard: formsKeyboard() }];
    case "createForm":
      // Forms live under events now; handled in worker.ts with event context.
      return [{ chatId: cq.chatId, text: fa.crumbLine(fa.crumbForms, fa.formsEmpty), html: fa.crumbLineHtml(fa.crumbForms, `<h3>📝 فرم‌ها</h3><p>${fa.formsEmpty}</p>`), keyboard: [[{ label: fa.myEvents, callbackData: cb.myEvents }]] }];
    case "fieldType":
      return [{ chatId: cq.chatId, text: fa.crumbLine(fa.crumbForms, fa.formFieldType), html: fa.crumbLineHtml(fa.crumbForms, `<h3>➕ افزودن سوال</h3><p>${fa.formFieldType}</p>`), keyboard: fieldTypeKeyboard() }];
    case "profileField": {
      const field = FIELD_BY_KEY.get(parsed.key);
      if (!field) return [{ chatId: cq.chatId, text: fa.unknownCommand, keyboard: profileMenuKeyboard() }];
      if (field.kind === "choice" && field.options) {
        return [{ chatId: cq.chatId, text: `«${field.labelFa}» را انتخاب کنید:`, keyboard: choiceKeyboard(field.key, field.options) }];
      }
      return [{ chatId: cq.chatId, text: `${field.labelFa} را وارد کنید:`, keyboard: [[{ label: fa.backToEditGrid, callbackData: cb.editProfile }]] }];
    }
    case "profileChoice": {
      return [{ chatId: cq.chatId, text: fa.saveValue(parsed.key, parsed.value), keyboard: profileMenuKeyboard() }];
    }
    case "confirmUnlink":
      return [{ chatId: cq.chatId, text: fa.unlinked, keyboard: mainMenuKeyboard() }];
    case "confirmYes":
      // Handled in worker.ts (DB write); pure-routing fallback keeps the panel.
      return [{ chatId: cq.chatId, text: fa.yourInfo, html: fa.crumbLineHtml(fa.crumbInfo, fa.yourInfoHtml), keyboard: profileMenuKeyboard() }];
    case "recoverBack":
      return [{ chatId: cq.chatId, text: fa.recoverAskOld, keyboard: [[{ label: fa.back, callbackData: cb.advanced }]] }];
    case "backToMenu":
      return [homeScreenMessage(cq.chatId, cq.firstName)];
    case "editProfile":
      return [{ chatId: cq.chatId, text: fa.crumbLine(fa.crumbEdit, fa.chooseField), html: fa.crumbLineHtml(fa.crumbEdit, fa.chooseFieldHtml), keyboard: fieldGridKeyboard() }];
    case "advanced":
      return [{ chatId: cq.chatId, text: fa.crumbLine(fa.crumbAdvanced, fa.advancedHint), html: fa.crumbLineHtml(fa.crumbAdvanced, fa.advancedHtml), keyboard: advancedKeyboard() }];
    case "linkAccount":
      return [{ chatId: cq.chatId, text: fa.linkAccount, keyboard: advancedKeyboard() }];
    case "recover":
      return [{ chatId: cq.chatId, text: fa.recoverAskOld, keyboard: [[{ label: fa.back, callbackData: cb.advanced }]] }];
    case "unlinkAccount":
      return [{ chatId: cq.chatId, text: fa.confirmUnlink, keyboard: [[{ label: fa.yesUnlink, callbackData: cb.confirmUnlink, style: "danger" }, { label: fa.back, callbackData: cb.advanced }]] }];
    case "ticketResolve":
      // Handled in worker.ts (owner check + DB move); never reached via pure routing.
      return [{ chatId: cq.chatId, text: fa.onlyOwner, keyboard: profileMenuKeyboard() }];
    case "fieldAdd":
    case "fieldPreview":
    case "fieldBack":
    case "fieldRequiredValue":
      return [{ chatId: cq.chatId, text: fa.crumbLine(fa.crumbForms, fa.myForms), keyboard: formsKeyboard() }];
    case "eventForms":
    case "eventFormCreate":
    case "eventRegister":
    case "findTags":
    case "eventCancelAsk":
    case "eventCancelAsk2":
    case "durationOne":
    case "durationMulti":
    case "durationRecurring":
    case "durationWhole":
    case "durationPerSession":
    case "eventClearExec":
    case "formMetaClearExec":
    case "eventClear1":
    case "eventClear2":
    case "formMetaClear1":
    case "formMetaClear2":
    case "formFieldDeleteConfirm2":
    case "eventHome":
    case "eventDetail":
    case "eventCreate":
    case "eventEdit":
    case "eventOrgs":
    case "eventOrgToggle":
    case "eventPublish":
    case "eventUnpublish":
    case "eventCancelConfirm":
    case "eventHide":
    case "eventRestore":
    case "orgCreate":
    case "orgHome":
    case "eventFaqs":
    case "eventFaqAdd":
    case "eventFaqDelete":
    case "eventCoorgs":
    case "eventCoorgAdd":
    case "eventCoorgRemove":
    case "orgMembers":
    case "orgMemberAdd":
    case "orgMemberRemove":
    case "orgMemberRole":
    case "orgApprove":
    case "orgReject":
    case "myEvents":
    case "myOrgs":
    case "tagToggle":
    case "findClearTags":
    case "formHome":
    case "formPreview":
    case "formAddField":
    case "formFieldsList":
    case "formFieldsBack":
    case "formField":
    case "formFieldMove":
    case "formFieldDeleteConfirm":
    case "formMetaEdit":
    case "profileFields":
    case "profileFieldToggle":
    case "profileFieldsSave":
    case "fieldTypeValue":
    case "fieldRequired":
    case "myRegs":
    case "appStart":
    case "appNext":
    case "appReuse":
    case "appEdit":
    case "appOpt":
    case "appMulti":
    case "appMultiSave":
    case "appSubmit":
    case "appBackField":
    case "appResume":
    case "appWithdraw":
    case "appCancelOwn":
    case "appPay":
    case "appReview":
    case "appView":
    case "appApprove":
    case "appReject":
    case "appWait":
    case "appPromote":
    case "appHome":
    case "payVerify":
    case "payReject":
    case "refundNext":
    case "attendYes":
    case "attendNo":
    case "attList":
    case "criteria":
    case "critAdd":
    case "critField":
    case "critHard":
    case "critPriority":
    case "critRemove":
    case "announce":
    case "annSegment":
    case "annSend":
    case "csvExport":
    case "fbStart":
    case "fbRate":
    case "fbAgain":
    case "fbSkip":
    case "repsApply":
    case "repApprove":
    case "repReject":
    case "ownerPanel":
    case "ownerOrg":
    case "ownerAdmin":
    case "inbox":
    case "reminderAsk":
    case "reminderPref":
    case "reminderSend":
    case "noticeSend":
    case "noticeHold":
    case "outcomes":
    case "refundRule":
    case "paySettings":
    case "payAmount":
    case "payDestination":
    case "payInstructions":
    case "payPlacement":
    case "commConfig":
    case "fbSched":
    case "resched":
      return [{ chatId: cq.chatId, text: fa.crumbLine(fa.crumbForms, fa.myForms), keyboard: formsKeyboard() }];
    case "unknown":
      return [{ chatId: cq.chatId, text: fa.unknownCommand, keyboard: mainMenuKeyboard() }];
  }
}
