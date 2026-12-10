import type { IncomingCallback, IncomingMessage, OutgoingMessage } from "./types";
import { mainMenuKeyboard } from "../platforms/telegram/client";
import { fa, cb, parseCallback } from "../platforms/telegram/texts";
import { PROFILE_FIELDS, FIELD_BY_KEY, profileSummary } from "./profileFields";

/**
 * Platform-agnostic routing decisions (PLAN §19). Returns messages for the
 * adapter to send; knows nothing about Telegram's API shape.
 *
 * Phase 1: profile viewing/editing (14-field step wizard in flow_sessions),
 * account linking (/link CODE /linkme) and unlink (/unlink), data deletion.
 * Feature buttons that don't exist yet stay honest placeholders.
 */

export const FLOW_PROFILE = "profile_edit";
export const FLOW_LINK_ENTER = "link_enter";

export const btn = (label: string, callbackData: string) => ({ label, callbackData });

export function profileMenuKeyboard(): OutgoingMessage["keyboard"] {
  return [
    [{ label: fa.editProfile, callbackData: cb.editProfile }],
    [{ label: fa.linkAccount, callbackData: cb.linkAccount }],
    [{ label: fa.unlinkAccount, callbackData: cb.unlinkAccount }],
    [{ label: fa.deleteData, callbackData: cb.deleteData }],
    [{ label: fa.backToMenu, callbackData: cb.menu }],
  ];
}

export function fieldGridKeyboard(): OutgoingMessage["keyboard"] {
  const rows: Array<Array<{ label: string; callbackData: string }>> = [];
  // Pair fields two-per-row: the forEach body must NOT push on even
  // indices (that duplicates the previous pair). Push pairs only.
  let pending: { label: string; callbackData: string } | null = null;
  for (const f of PROFILE_FIELDS) {
    const button = { label: f.labelFa, callbackData: `pf:${f.key}` };
    if (pending === null) pending = button;
    else { rows.push([pending, button]); pending = null; }
  }
  if (pending !== null) rows.push([pending]);
  rows.push([{ label: fa.back, callbackData: cb.info }]);
  return rows;
}

export function choiceKeyboard(key: string, options: { value: string; labelFa: string }[]): OutgoingMessage["keyboard"] {
  return [
    ...options.map((o) => [{ label: o.labelFa, callbackData: `pc:${key}:${o.value}` }]),
    [{ label: fa.cancel, callbackData: cb.cancelFlow }],
  ];
}

export function profileViewText(profile: Record<string, string | null>): string {
  return `${fa.yourInfo}\n\n${profileSummary(profile)}`;
}

const LINK_CODE_RE = /^[A-Za-z0-9]{6,10}$/;

export function handleMessage(msg: IncomingMessage): OutgoingMessage[] {
  const text = msg.text.trim();
  if (text === "/start" || text.startsWith("/start ")) {
    // /start CODE → link the sending account to the code owner's person (PLAN §3).
    const arg = text.slice("/start ".length).trim();
    if (arg && LINK_CODE_RE.test(arg)) {
      return [{ chatId: msg.chatId, text: fa.linkWithCode(arg), keyboard: mainMenuKeyboard() }];
    }
    const name = msg.firstName ? ` ${msg.firstName}` : "";
    return [{ chatId: msg.chatId, text: fa.welcome(name), keyboard: mainMenuKeyboard() }];
  }
  if (text === "/help") {
    return [{ chatId: msg.chatId, text: fa.help, keyboard: mainMenuKeyboard() }];
  }
  if (text === "/profile") {
    return [{ chatId: msg.chatId, text: fa.yourInfo, keyboard: profileMenuKeyboard() }];
  }
  if (text === "/linkme") {
    return [{ chatId: msg.chatId, text: fa.linkAccount, keyboard: profileMenuKeyboard() }];
  }
  const linkMatch = text.match(/^\/link\s+([A-Za-z0-9]{6,10})$/i);
  if (linkMatch) {
    return [{ chatId: msg.chatId, text: fa.linkWithCode(linkMatch[1]!), keyboard: mainMenuKeyboard() }];
  }
  if (text === "/unlink") {
    return [{ chatId: msg.chatId, text: fa.confirmUnlink, keyboard: [[{ label: fa.yesUnlink, callbackData: cb.confirmUnlink }, { label: fa.cancel, callbackData: cb.menu }]] }];
  }
  if (text === "/delete") {
    return [{ chatId: msg.chatId, text: fa.confirmDelete, keyboard: [[{ label: fa.yesDelete, callbackData: cb.confirmDelete }, { label: fa.cancel, callbackData: cb.menu }]] }];
  }
  return [{ chatId: msg.chatId, text: fa.unknownCommand, keyboard: mainMenuKeyboard() }];
}

export function handleCallback(cq: IncomingCallback): OutgoingMessage[] {
  const parsed = parseCallback(cq.data);

  switch (parsed.kind) {
    case "menu":
      return [{ chatId: cq.chatId, text: fa.mainMenu, keyboard: mainMenuKeyboard() }];
    case "info":
      return [{ chatId: cq.chatId, text: fa.yourInfo, keyboard: profileMenuKeyboard() }];
    case "find":
    case "create":
      // Honest placeholder until their phase exists — no dead buttons.
      return [{ chatId: cq.chatId, text: fa.comingSoon, keyboard: mainMenuKeyboard() }];
    case "profileField": {
      const field = FIELD_BY_KEY.get(parsed.key);
      if (!field) return [{ chatId: cq.chatId, text: fa.unknownCommand, keyboard: profileMenuKeyboard() }];
      if (field.kind === "choice" && field.options) {
        return [{ chatId: cq.chatId, text: `«${field.labelFa}» را انتخاب کنید:`, keyboard: choiceKeyboard(field.key, field.options) }];
      }
      return [{ chatId: cq.chatId, text: `${field.labelFa} را وارد کنید (یا ${fa.cancel} برای انصراف):`, keyboard: [[{ label: fa.cancel, callbackData: cb.cancelFlow }]] }];
    }
    case "profileChoice": {
      return [{ chatId: cq.chatId, text: fa.saveValue(parsed.key, parsed.value), keyboard: profileMenuKeyboard() }];
    }
    case "confirmUnlink":
      return [{ chatId: cq.chatId, text: fa.unlinked, keyboard: mainMenuKeyboard() }];
    case "confirmDelete":
      return [{ chatId: cq.chatId, text: fa.deleted, keyboard: mainMenuKeyboard() }];
    case "cancelFlow":
      return [{ chatId: cq.chatId, text: fa.cancelled, keyboard: profileMenuKeyboard() }];
    case "editProfile":
      return [{ chatId: cq.chatId, text: fa.chooseField, keyboard: fieldGridKeyboard() }];
    case "linkAccount":
      return [{ chatId: cq.chatId, text: fa.linkAccount, keyboard: profileMenuKeyboard() }];
    case "unlinkAccount":
      return [{ chatId: cq.chatId, text: fa.confirmUnlink, keyboard: [[{ label: fa.yesUnlink, callbackData: cb.confirmUnlink }, { label: fa.cancel, callbackData: cb.info }]] }];
    case "deleteData":
      return [{ chatId: cq.chatId, text: fa.confirmDelete, keyboard: [[{ label: fa.yesDelete, callbackData: cb.confirmDelete }, { label: fa.cancel, callbackData: cb.info }]] }];
    case "backToMenu":
      return [{ chatId: cq.chatId, text: fa.mainMenu, keyboard: mainMenuKeyboard() }];
    case "unknown":
      return [{ chatId: cq.chatId, text: fa.unknownCommand, keyboard: mainMenuKeyboard() }];
  }
}
