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
export const FLOW_RECOVERY = "recovery";
export const FLOW_LINK_ENTER = "link_enter";
export const FLOW_FORM_BUILDER = "form_builder";
export const FLOW_EVENT_BUILDER = "event_builder";
export const FLOW_ORG_BUILDER = "org_builder";
export const FLOW_DISCOVERY = "discovery";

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

/** Info page: only the two everyday actions + home. Everything else lives in Advanced. */
export function profileMenuKeyboard(): OutgoingMessage["keyboard"] {
  return [
    [{ label: fa.editProfile, callbackData: cb.editProfile }],
    [{ label: fa.advanced, callbackData: cb.advanced }],
    [{ label: fa.backToMenu, callbackData: cb.menu }],
  ];
}

/** Create hub: activities contain their form, events contain the activity (PLAN §1). */
export function createHubKeyboard(): OutgoingMessage["keyboard"] {
  return [
    [{ label: fa.createEvent, callbackData: cb.eventCreate }],
    [{ label: fa.myEvents, callbackData: cb.myEvents }],
    [{ label: fa.createForm, callbackData: cb.createForm }],
    [{ label: fa.myForms, callbackData: cb.myForms }],
    [{ label: fa.myOrgs, callbackData: cb.myOrgs }],
    [{ label: fa.back, callbackData: cb.menu }],
  ];
}

/** Event home: one row per editor, one leading emoji (consistent with form home). */
export function eventHomeKeyboard(eventId: string): OutgoingMessage["keyboard"] {
  return [
    [{ label: fa.eventEditTitle, callbackData: `${cb.eventEdit}:title:${eventId}` }],
    [{ label: fa.eventEditDesc, callbackData: `${cb.eventEdit}:description:${eventId}` }],
    [{ label: fa.eventEditLocation, callbackData: `${cb.eventEdit}:location:${eventId}` }],
    [{ label: fa.eventEditStart, callbackData: `${cb.eventEdit}:starts_at:${eventId}` }],
    [{ label: fa.eventEditEnd, callbackData: `${cb.eventEdit}:ends_at:${eventId}` }],
    [{ label: fa.eventEditCapacity, callbackData: `${cb.eventEdit}:capacity:${eventId}` }],
    [{ label: fa.eventEditTags, callbackData: `${cb.eventEdit}:tags:${eventId}` }],
    [{ label: fa.eventEditSupport, callbackData: `${cb.eventEdit}:support:${eventId}` }],
    [{ label: fa.eventOrgs, callbackData: `${cb.eventOrgs}:${eventId}` }],
    [{ label: fa.eventPublish, callbackData: `${cb.eventPublish}:${eventId}` }],
    [{ label: fa.eventUnpublish, callbackData: `${cb.eventUnpublish}:${eventId}` }],
    [{ label: fa.eventCancel, callbackData: `${cb.eventCancelConfirm}:${eventId}`, style: "danger" }],
    [{ label: fa.back, callbackData: cb.myEvents }],
  ];
}

/** Discovery tag filter: 2-per-row ✅/❌ (same as profile picker). */
export function tagFilterKeyboard(allTags: string[], selected: string[]): OutgoingMessage["keyboard"] {
  const rows: OutgoingMessage["keyboard"] = [];
  for (let i = 0; i < allTags.length; i += 2) {
    rows.push(allTags.slice(i, i + 2).map((slug) => ({
      label: `${selected.includes(slug) ? "✅" : "❌"} ${slug}`,
      callbackData: `${cb.tagToggle}:${slug}`,
    })));
  }
  if (selected.length) rows.push([{ label: fa.findClearTags, callbackData: cb.findClearTags }]);
  rows.push([{ label: fa.back, callbackData: cb.menu }]);
  return rows;
}

/** Organization picker for an event: 2-per-row ✅/❌. */
export function eventOrgsKeyboard(eventId: string, orgs: { id: string; name: string }[], linkedIds: string[]): OutgoingMessage["keyboard"] {
  const rows: OutgoingMessage["keyboard"] = [];
  for (let i = 0; i < orgs.length; i += 2) {
    rows.push(orgs.slice(i, i + 2).map((o) => ({
      label: `${linkedIds.includes(o.id) ? "✅" : "❌"} ${o.name}`,
      callbackData: `${cb.eventOrgToggle}:${eventId}:${o.id}`,
    })));
  }
  rows.push([{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]);
  return rows;
}

/** Organization home: pending inbox first (needs attention), then hide/restore. */
export function orgHomeKeyboard(pending: { id: string; title: string }[], orgId: string): OutgoingMessage["keyboard"] {
  const rows: OutgoingMessage["keyboard"] = pending.map((e) => [{ label: `⏳ ${e.title}`, callbackData: `${cb.orgHome}:${orgId}` }]);
  rows.push([{ label: fa.back, callbackData: cb.create }]);
  return rows;
}

export function formsKeyboard(): OutgoingMessage["keyboard"] {
  return [
    [{ label: fa.createForm, callbackData: cb.createForm }],
    [{ label: fa.back, callbackData: cb.create }],
  ];
}

export function fieldTypeKeyboard(): OutgoingMessage["keyboard"] {
  // Profile fields are the main entry (one big full-width row on top),
  // not a buried pair — the only way into the profile picker.
  const rows: OutgoingMessage["keyboard"] = [
    [{ label: fa.formUseProfile, callbackData: "ftv:profile_field" }],
  ];
  for (let i = 0; i < FORM_FIELD_TYPES.length; i += 2) {
    rows.push(FORM_FIELD_TYPES.slice(i, i + 2).map(([value, label]) => ({ label, callbackData: `ftv:${value}` })));
  }
  rows.push([{ label: fa.back, callbackData: cb.myForms }]);
  return rows;
}

export function formHomeKeyboard(formId: string): OutgoingMessage["keyboard"] {
  return [
    [{ label: fa.formAddQuestion, callbackData: `${cb.formAddField}:${formId}` }],
    [{ label: fa.formFieldsList, callbackData: `${cb.formFieldsList}:${formId}` }],
    [{ label: fa.formEditTitle, callbackData: `${cb.formMetaEdit}:title:${formId}` }],
    [{ label: fa.formEditIntro, callbackData: `${cb.formMetaEdit}:intro:${formId}` }],
    [{ label: fa.formEditOutro, callbackData: `${cb.formMetaEdit}:outro:${formId}` }],
    [{ label: fa.formPreviewButton, callbackData: `${cb.formPreview}:${formId}` }],
    [{ label: fa.back, callbackData: cb.myForms }],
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
    [{ label: fa.formDeleteConfirm, callbackData: `${cb.formFieldDeleteConfirm}:${stableKey}`, style: "danger" }],
    [{ label: fa.backToFieldList, callbackData: cb.formFieldsBack }],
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

/** Advanced (recovery / danger zone): linking, unlink, delete. Back goes to Info. */
export function advancedKeyboard(): OutgoingMessage["keyboard"] {
  return [
    [{ label: fa.linkAccount, callbackData: cb.linkAccount }],
    [{ label: fa.recoverAccount, callbackData: cb.recover }],
    [{ label: fa.unlinkAccount, callbackData: cb.unlinkAccount }],
    [{ label: fa.deleteData, callbackData: cb.deleteData, style: "danger" }],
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
  if (text === "/delete") {
    return [{ chatId: msg.chatId, text: fa.confirmDelete, keyboard: [[{ label: fa.yesDelete, callbackData: cb.confirmDelete, style: "danger" }, { label: fa.back, callbackData: cb.advanced }]] }];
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
      return [{ chatId: cq.chatId, text: fa.crumbLine(fa.crumbCreate, fa.createActivity), html: fa.crumbLineHtml(fa.crumbCreate, `<h3>➕ ساخت فعالیت</h3><p>برای ساخت فعالیت، اول فرم ثبت‌نام آن را بسازید.</p>`), keyboard: createHubKeyboard() }];
    case "myForms":
      return [{ chatId: cq.chatId, text: fa.crumbLine(fa.crumbForms, fa.myForms), html: fa.crumbLineHtml(fa.crumbForms, `<h3>📋 فرم‌های من</h3>`), keyboard: formsKeyboard() }];
    case "createForm":
      return [{ chatId: cq.chatId, text: fa.crumbLine(fa.crumbForms, fa.formAskTitle), html: fa.crumbLineHtml(fa.crumbForms, `<h3>📝 ساخت فرم جدید</h3><p>${fa.formAskTitle}</p>`), keyboard: [[{ label: fa.back, callbackData: cb.myForms }]] }];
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
    case "confirmDelete":
      return [{ chatId: cq.chatId, text: fa.deleted, keyboard: mainMenuKeyboard() }];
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
    case "deleteData":
      return [{ chatId: cq.chatId, text: fa.confirmDelete, keyboard: [[{ label: fa.yesDelete, callbackData: cb.confirmDelete, style: "danger" }, { label: fa.back, callbackData: cb.advanced }]] }];
    case "ticketResolve":
      // Handled in worker.ts (owner check + DB move); never reached via pure routing.
      return [{ chatId: cq.chatId, text: fa.onlyOwner, keyboard: profileMenuKeyboard() }];
    case "fieldAdd":
    case "fieldPreview":
    case "fieldBack":
    case "fieldRequiredValue":
      return [{ chatId: cq.chatId, text: fa.crumbLine(fa.crumbForms, fa.myForms), keyboard: formsKeyboard() }];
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
      return [{ chatId: cq.chatId, text: fa.crumbLine(fa.crumbForms, fa.myForms), keyboard: formsKeyboard() }];
    case "backToMenu":
      return [homeScreenMessage(cq.chatId, cq.firstName)];
    case "unknown":
      return [{ chatId: cq.chatId, text: fa.unknownCommand, keyboard: mainMenuKeyboard() }];
  }
}
