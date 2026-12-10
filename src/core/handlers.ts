import type { IncomingCallback, IncomingMessage, OutgoingMessage } from "./types";
import { mainMenuKeyboard } from "../platforms/telegram/client";
import { fa, cb } from "../platforms/telegram/texts";

/**
 * Platform-agnostic routing decisions (PLAN §19). Returns messages for the
 * adapter to send; knows nothing about Telegram's API shape.
 * Phase 0: /start + main menu only. Feature flows land behind these entries.
 */

export function handleMessage(msg: IncomingMessage): OutgoingMessage[] {
  const text = msg.text.trim();
  if (text === "/start" || text.startsWith("/start ")) {
    const name = msg.firstName ? ` ${msg.firstName}` : "";
    return [{ chatId: msg.chatId, text: fa.welcome(name), keyboard: mainMenuKeyboard() }];
  }
  if (text === "/help") {
    return [{ chatId: msg.chatId, text: fa.help, keyboard: mainMenuKeyboard() }];
  }
  return [{ chatId: msg.chatId, text: fa.unknownCommand, keyboard: mainMenuKeyboard() }];
}

export function handleCallback(cq: IncomingCallback): OutgoingMessage[] {
  switch (cq.data) {
    case cb.menu:
      return [{ chatId: cq.chatId, text: fa.mainMenu, keyboard: mainMenuKeyboard() }];
    case cb.find:
    case cb.create:
    case cb.info:
      // Honest placeholder until the Phase 1+ flows exist — no dead buttons.
      return [{ chatId: cq.chatId, text: fa.comingSoon, keyboard: mainMenuKeyboard() }];
    default:
      return [{ chatId: cq.chatId, text: fa.unknownCommand, keyboard: mainMenuKeyboard() }];
  }
}
