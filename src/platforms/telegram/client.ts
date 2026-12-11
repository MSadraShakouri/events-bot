import type { OutgoingMessage } from "../../core/types";
import { fa, cb } from "./texts";

/** Adapter surface the worker depends on (Telegram + Bale both implement it). */
export interface BotClient {
  sendMessage(msg: OutgoingMessage): Promise<void>;
  editMessageText(chatId: string, messageId: string, text: string, keyboard?: OutgoingMessage["keyboard"], html?: string): Promise<void>;
  answerCallbackQuery(id: string, text?: string): Promise<void>;
  /** Re-send a file the platform already has by its file_id (§5.1, §17). */
  sendDocument(chatId: string, fileId: string, caption?: string): Promise<void>;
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
    caption?: string;
    photo?: Array<{ file_id: string; file_unique_id?: string }>;
    document?: { file_id: string; file_unique_id?: string; file_name?: string; mime_type?: string; file_size?: number };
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

  /** Re-send a stored Telegram file_id as a document (§5.1 files, §17 CSV bytes via file_id). */
  async sendDocument(chatId: string, fileId: string, caption?: string): Promise<void> {
    await this.call("sendDocument", { chat_id: chatId, document: fileId, ...(caption ? { caption } : {}) });
  }

  /** Send fresh bytes as a document (CSV export §17) via multipart FormData. */
  async sendDocumentData(chatId: string, data: string, filename: string, caption?: string): Promise<void> {
    const form = new FormData();
    form.append("chat_id", chatId);
    form.append("document", new Blob([data], { type: "text/csv;charset=utf-8" }), filename);
    if (caption) form.append("caption", caption);
    const res = await fetch(`https://api.telegram.org/bot${this.token}/sendDocument`, { method: "POST", body: form });
    if (!res.ok) throw new Error(`Telegram sendDocument failed: ${res.status} ${await res.text()}`);
  }
}

export function mainMenuKeyboard(): OutgoingMessage["keyboard"] {
  return [
    [{ label: fa.findActivity, callbackData: cb.find }],
    [{ label: fa.myEvents, callbackData: cb.myEvents }],
    [{ label: fa.myInfo, callbackData: cb.info }],
  ];
}
