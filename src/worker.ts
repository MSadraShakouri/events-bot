import type { Env } from "./env";
import { claimUpdate, ensureUser } from "./db/users";
import { TelegramClient, type TelegramUpdate } from "./platforms/telegram/client";
import { handleCallback, handleMessage } from "./core/handlers";
import type { IncomingCallback, IncomingMessage } from "./core/types";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function handleTelegramUpdate(env: Env, update: TelegramUpdate): Promise<void> {
  const telegram = new TelegramClient(env.TELEGRAM_BOT_TOKEN);

  const msg = update.message;
  if (msg?.chat?.id !== undefined && msg.from) {
    const incoming: IncomingMessage = {
      platform: "telegram",
      platformUserId: String(msg.from.id),
      chatId: String(msg.chat.id),
      text: msg.text ?? "",
      username: msg.from.username,
      firstName: msg.from.first_name,
      lastName: msg.from.last_name,
    };
    await ensureUser(env.DB, incoming);
    for (const out of handleMessage(incoming)) await telegram.sendMessage(out);
    return;
  }

  const cq = update.callback_query;
  if (cq?.message?.chat?.id !== undefined && cq.from) {
    await telegram.answerCallbackQuery(cq.id);
    const incoming: IncomingCallback = {
      platform: "telegram",
      platformUserId: String(cq.from.id),
      chatId: String(cq.message.chat.id),
      callbackQueryId: cq.id,
      data: cq.data ?? "",
      username: cq.from.username,
      firstName: cq.from.first_name,
      lastName: cq.from.last_name,
    };
    await ensureUser(env.DB, incoming);
    for (const out of handleCallback(incoming)) await telegram.sendMessage(out);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      return json({ ok: true, bot: env.BOT_USERNAME ?? "KhuEventsBot", phase: 0 });
    }

    if (request.method === "POST" && url.pathname === "/webhook/telegram") {
      // Fail closed when a secret is configured (PLAN §1/§19: authenticated webhook).
      if (env.TELEGRAM_WEBHOOK_SECRET) {
        const secret = request.headers.get("x-telegram-bot-api-secret-token");
        if (secret !== env.TELEGRAM_WEBHOOK_SECRET) return json({ error: "forbidden" }, 403);
      }
      let update: TelegramUpdate;
      try {
        update = (await request.json()) as TelegramUpdate;
      } catch {
        return json({ error: "bad json" }, 400);
      }
      if (typeof update.update_id !== "number") return json({ error: "bad update" }, 400);

      // Dedup before any side effect (PLAN §19) — duplicates get 200, no reprocessing.
      if (!(await claimUpdate(env.DB, "telegram", update.update_id))) {
        return json({ ok: true, duplicate: true });
      }
      await handleTelegramUpdate(env, update);
      return json({ ok: true });
    }

    return json({ error: "not found" }, 404);
  },
};
