import type { OutgoingMessage } from "../../core/types";
import { fa, cb } from "../telegram/texts";

/**
 * Minimal Bale Bot API client (https://docs.bale.ai — API is modeled on
 * Telegram's, so shape mirrors src/platforms/telegram/client.ts).
 * Base: https://tapi.bale.ai/bot<token>/<METHOD>
 */
/** Bale button serialization: never include `style` — Bale choice buttons broke with it (spec §4). */
export function baleKeyboard(kb?: OutgoingMessage["keyboard"]) {
  return kb?.map((row) => row.map((b) => ({ text: b.label, callback_data: b.callbackData })));
}

export class BaleClient {
  constructor(private token: string) {}

  private async call(method: string, payload: Record<string, unknown>): Promise<unknown> {
    const res = await fetch(`https://tapi.bale.ai/bot${this.token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`Bale ${method} failed: ${res.status} ${await res.text()}`);
    return res.json();
  }

  async sendMessage(msg: OutgoingMessage): Promise<void> {
    // Bale has no Rich Messages — `html` is Telegram-only, always use text.
    await this.call("sendMessage", {
      chat_id: msg.chatId,
      text: msg.text,
      ...(msg.keyboard
        ? { reply_markup: { inline_keyboard: baleKeyboard(msg.keyboard) } }
        : {}),
    });
  }

  async editMessageText(chatId: string, messageId: string, text: string, keyboard?: OutgoingMessage["keyboard"], _html?: string): Promise<void> {
    void _html; // Telegram-only rich variant — Bale edits with plain text.
    const inline = baleKeyboard(keyboard) ?? [];
    await this.call("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      reply_markup: { inline_keyboard: inline },
    });
  }

  async answerCallbackQuery(id: string, text?: string): Promise<void> {
    await this.call("answerCallbackQuery", { callback_query_id: id, ...(text ? { text } : {}) });
  }
}

/** Bale updates have the same shape as Telegram's (docs.bale.ai Update). */
export type BaleUpdate = import("../telegram/client").TelegramUpdate;

export function baleMainMenuKeyboard(): OutgoingMessage["keyboard"] {
  return [
    [{ label: fa.findActivity, callbackData: cb.find }],
    [{ label: fa.createActivity, callbackData: cb.create }],
    [{ label: fa.myInfo, callbackData: cb.info }],
  ];
}
