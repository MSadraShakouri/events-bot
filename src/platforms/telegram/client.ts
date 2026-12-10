import type { OutgoingMessage } from "../../core/types";
import { fa, cb } from "./texts";

/** Adapter surface the worker depends on (Telegram + Bale both implement it). */
export interface BotClient {
  sendMessage(msg: OutgoingMessage): Promise<void>;
  editMessageText(chatId: string, messageId: string, text: string, keyboard?: OutgoingMessage["keyboard"], html?: string): Promise<void>;
  answerCallbackQuery(id: string, text?: string): Promise<void>;
}

/** Inline keyboard rows -> Bot API JSON (includes `style` when present). */
function wiredKeyboard(kb?: OutgoingMessage["keyboard"]) {
  return kb?.map((row) => row.map((b) => ({
    text: b.label,
    callback_data: b.callbackData,
    ...(b.style ? { style: b.style } : {}),
  })));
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
    const replyMarkup = msg.keyboard ? { reply_markup: { inline_keyboard: wiredKeyboard(msg.keyboard) } } : {};
    // Rich Messages (Bot API 10.1): HTML string + is_rtl for Persian.
    if (msg.html) {
      try {
        await this.call("sendRichMessage", {
          chat_id: msg.chatId,
          rich_message: { html: msg.html, is_rtl: true },
          ...replyMarkup,
        });
        return;
      } catch (err) {
        console.error("sendRichMessage failed, falling back to plain sendMessage", err);
      }
    }
    await this.call("sendMessage", {
      chat_id: msg.chatId,
      text: msg.text,
      ...replyMarkup,
    });
  }

  async editMessageText(chatId: string, messageId: string, text: string, keyboard?: OutgoingMessage["keyboard"], html?: string): Promise<void> {
    const inline = wiredKeyboard(keyboard) ?? [];
    // Always send reply_markup: omitting it would keep the OLD buttons.
    const payload = {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: { inline_keyboard: inline },
    };
    if (html) {
      try {
        await this.call("editMessageText", { ...payload, rich_message: { html, is_rtl: true } });
        return;
      } catch (err) {
        const m = err instanceof Error ? err.message : String(err);
        if (m.includes("message is not modified")) throw err; // let worker swallow
        console.error("rich editMessageText failed, falling back to plain", err);
      }
    }
    await this.call("editMessageText", { ...payload, text });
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
