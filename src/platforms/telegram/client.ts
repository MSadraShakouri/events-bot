import type { OutgoingMessage } from "../../core/types";
import { fa, cb } from "./texts";

/** Adapter surface the worker depends on (Telegram + Bale both implement it). */
export interface BotClient {
  sendMessage(msg: OutgoingMessage): Promise<void>;
  editMessageText(chatId: string, messageId: string, text: string, keyboard?: OutgoingMessage["keyboard"]): Promise<void>;
  answerCallbackQuery(id: string, text?: string): Promise<void>;
}

/** Minimal Telegram Bot API client over fetch — no SDK needed on Workers. */

export interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    chat?: { id: number | string; type?: string };
    from?: { id: number; username?: string; first_name?: string; last_name?: string };
    text?: string;
  };
  callback_query?: {
    id: string;
    from?: { id: number; username?: string; first_name?: string; last_name?: string };
    message?: { message_id?: number; chat?: { id: number | string } };
    data?: string;
  };
}

export class TelegramClient {
  constructor(private token: string) {}

  private async call(method: string, payload: Record<string, unknown>): Promise<unknown> {
    const res = await fetch(`https://api.telegram.org/bot${this.token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`Telegram ${method} failed: ${res.status} ${await res.text()}`);
    return res.json();
  }

  async sendMessage(msg: OutgoingMessage): Promise<void> {
    await this.call("sendMessage", {
      chat_id: msg.chatId,
      text: msg.text,
      ...(msg.keyboard
        ? { reply_markup: { inline_keyboard: msg.keyboard.map((row) => row.map((b) => ({ text: b.label, callback_data: b.callbackData }))) } }
        : {}),
    });
  }

  async editMessageText(chatId: string, messageId: string, text: string, keyboard?: OutgoingMessage["keyboard"]): Promise<void> {
    const inline = keyboard?.map((row) => row.map((b) => ({ text: b.label, callback_data: b.callbackData }))) ?? [];
    // Always send reply_markup: omitting it would keep the OLD buttons.
    // Empty array clears the keyboard (Telegram keeps it otherwise).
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

export function mainMenuKeyboard(): OutgoingMessage["keyboard"] {
  return [
    [{ label: fa.findActivity, callbackData: cb.find }],
    [{ label: fa.createActivity, callbackData: cb.create }],
    [{ label: fa.myInfo, callbackData: cb.info }],
  ];
}
