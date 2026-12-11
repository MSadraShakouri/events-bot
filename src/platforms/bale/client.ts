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
    const res = await this.call("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      reply_markup: { inline_keyboard: inline },
    });
    // Bale returns ok:false instead of throwing on edit failures (e.g. text
    // unchanged / message too old). Surface them so editOrSend can fallback.
    if (res && typeof res === "object" && (res as { ok?: unknown }).ok === false) {
      throw new Error(`Bale editMessageText failed: ${JSON.stringify(res)}`);
    }
  }

  async answerCallbackQuery(id: string, text?: string): Promise<void> {
    // Bale rejects duplicate answers; the second call for the same query id
    // fails. Warn on ok:false instead of throwing (Telegram ignores this).
    try {
      const res = await this.call("answerCallbackQuery", { callback_query_id: id, ...(text ? { text } : {}) });
      if (res && typeof res === "object" && (res as { ok?: unknown }).ok === false) {
        console.warn("Bale answerCallbackQuery returned ok:false", res);
      }
    } catch (err) {
      console.warn("Bale answerCallbackQuery failed", err);
    }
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
