import type { Env } from "./env";
import { claimUpdate, ensureUser, findUserId } from "./db/users";
import { getProfile, updateProfileField } from "./db/profile";
import { getFlow, saveFlow, clearFlow } from "./db/flow";
import { createLinkCode, consumeLinkCode, unlinkAccount, deleteUserData } from "./db/link";
import { TelegramClient, type TelegramUpdate } from "./platforms/telegram/client";
import { handleCallback, handleMessage, profileViewText, profileMenuKeyboard, FLOW_PROFILE } from "./core/handlers";
import { FIELD_BY_KEY, displayValue } from "./core/profileFields";
import { fa, cb, parseCallback } from "./platforms/telegram/texts";
import type { IncomingCallback, IncomingMessage, OutgoingMessage } from "./core/types";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * UI/UX RULE (2026-12-10): a button tap EDITS the bot message it came from
 * (new text + new keyboard, same message_id) instead of stacking new
 * messages. A NEW message is sent only in reply to a user-sent message.
 * Fallbacks: if Telegram refuses the edit (old message, "not modified" is
 * swallowed), send a fresh message so the user is never left hanging.
 */
async function editOrSend(
  telegram: TelegramClient,
  chatId: string,
  messageId: string | undefined,
  out: Pick<OutgoingMessage, "text" | "keyboard">,
): Promise<void> {
  if (messageId !== undefined) {
    try {
      await telegram.editMessageText(chatId, messageId, out.text, out.keyboard);
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("message is not modified")) return; // already showing this
      console.error("editMessageText failed, falling back to sendMessage", err);
    }
  }
  await telegram.sendMessage({ chatId, text: out.text, keyboard: out.keyboard });
}

/** Single panel: profile text + its keyboard in ONE message (never two). */
async function profilePanel(env: Env, chatId: string, userId: string): Promise<OutgoingMessage> {
  const profile = await getProfile(env.DB, userId);
  return { chatId, text: profileViewText(profile), keyboard: profileMenuKeyboard() };
}

/** Handle `/link CODE` after ensureUser has created a (possibly placeholder) record. */
async function tryLink(env: Env, user: IncomingMessage, code: string): Promise<boolean> {
  const res = await consumeLinkCode(env.DB, code, user.platform, user.platformUserId, user.username, user.firstName, user.lastName);
  return res !== null;
}

async function handleTelegramUpdate(env: Env, update: TelegramUpdate): Promise<void> {
  const telegram = new TelegramClient(env.TELEGRAM_BOT_TOKEN);

  const msg = update.message;
  if (msg?.chat?.id !== undefined && msg.from) {
    // User-sent message → NEW message reply is correct here (the rule).
    const incoming: IncomingMessage = {
      platform: "telegram",
      platformUserId: String(msg.from.id),
      chatId: String(msg.chat.id),
      text: msg.text ?? "",
      username: msg.from.username,
      firstName: msg.from.first_name,
      lastName: msg.from.last_name,
    };
    // /link CODE and /start CODE link before ensureUser's placeholder can
    // swallow the intent: consume first if the account is new, then fall back.
    const text = incoming.text.trim();
    const linkMatch = text.match(/^\/(?:link|start)\s+([A-Za-z0-9]{6,10})$/i);
    if (linkMatch) {
      const existing = await findUserId(env.DB, "telegram", incoming.platformUserId);
      if (!existing) {
        const ok = await tryLink(env, incoming, linkMatch[1]!);
        await telegram.sendMessage({ chatId: incoming.chatId, text: ok ? fa.linked : fa.linkInvalid });
        return;
      }
      // Already linked to a person — linking a second time would replace
      // their other account; be explicit instead.
      await telegram.sendMessage({ chatId: incoming.chatId, text: fa.linkInvalid });
      return;
    }

    const user = await ensureUser(env.DB, incoming);
    const userId = user.id;

    // profile_edit wizard: free-text answer to the pending field prompt.
    const flow = await getFlow(env.DB, userId, "telegram");
    if (flow?.flow === FLOW_PROFILE && flow.step === "await_text" && typeof flow.context.field === "string") {
      const field = FIELD_BY_KEY.get(flow.context.field);
      const value = incoming.text.trim().replace(/\s+/g, " ");
      if (text === "/cancel" || text === "cancel") {
        await clearFlow(env.DB, userId, "telegram");
        const { profileMenuKeyboard: kb } = await import("./core/handlers");
        await telegram.sendMessage({ chatId: incoming.chatId, text: fa.cancelled, keyboard: kb() });
        return;
      }
      if (field && !text.startsWith("/")) {
        const err = field.validate?.(value) ?? null;
        if (err) {
          await telegram.sendMessage({ chatId: incoming.chatId, text: err });
          return; // stay in the wizard so the user can retry
        }
        const stored = field.normalize ? field.normalize(value) : value;
        await updateProfileField(env.DB, userId, field.key, stored);
        await clearFlow(env.DB, userId, "telegram");
        await telegram.sendMessage({
          chatId: incoming.chatId,
          text: fa.saved(field.labelFa, displayValue(field, stored)),
          keyboard: profileMenuKeyboard(),
        });
        return;
      }
    }

    if (text === "/linkme") {
      const code = await createLinkCode(env.DB, userId);
      await telegram.sendMessage({ chatId: incoming.chatId, text: fa.linkCode(code), keyboard: profileMenuKeyboard() });
      return;
    }
    if (text === "/unlink") {
      await unlinkAccount(env.DB, userId, "telegram");
      await telegram.sendMessage({ chatId: incoming.chatId, text: fa.unlinked, keyboard: profileMenuKeyboard() });
      return;
    }
    if (text === "/delete") {
      await deleteUserData(env.DB, userId);
      await telegram.sendMessage({ chatId: incoming.chatId, text: fa.deleted });
      return;
    }
    if (text === "/profile") {
      await telegram.sendMessage(await profilePanel(env, incoming.chatId, userId));
      return;
    }

    for (const out of handleMessage(incoming)) await telegram.sendMessage(out);
    return;
  }

  const cq = update.callback_query;
  if (cq?.message?.chat?.id !== undefined && cq.from) {
    // Button tap → EDIT the tapped message in place (the rule). No new
    // messages from this path except edit-failure fallbacks.
    await telegram.answerCallbackQuery(cq.id);
    const chatId = String(cq.message.chat.id);
    const messageId = cq.message.message_id !== undefined ? String(cq.message.message_id) : undefined;
    const incoming: IncomingCallback = {
      platform: "telegram",
      platformUserId: String(cq.from.id),
      chatId,
      messageId,
      callbackQueryId: cq.id,
      data: cq.data ?? "",
      username: cq.from.username,
      firstName: cq.from.first_name,
      lastName: cq.from.last_name,
    };
    const user = await ensureUser(env.DB, incoming);
    const userId = user.id;
    const parsed = parseCallback(incoming.data);

    // Wizard entry/exit + side effects that handlers.ts can't do (DB writes).
    if (parsed.kind === "profileField") {
      const field = FIELD_BY_KEY.get(parsed.key);
      if (field?.kind === "text") {
        await saveFlow(env.DB, userId, "telegram", { flow: FLOW_PROFILE, step: "await_text", context: { field: field.key } });
        await editOrSend(telegram, chatId, messageId, {
          text: `${field.labelFa} را وارد کنید (یا /cancel برای انصراف):`,
          keyboard: [[{ label: fa.cancel, callbackData: cb.cancelFlow }]],
        });
        return;
      }
    }
    if (parsed.kind === "profileChoice") {
      const field = FIELD_BY_KEY.get(parsed.key);
      if (field?.options?.some((o) => o.value === parsed.value)) {
        await updateProfileField(env.DB, userId, parsed.key, parsed.value);
        await editOrSend(telegram, chatId, messageId, {
          text: fa.saved(field.labelFa, displayValue(field, parsed.value)),
          keyboard: profileMenuKeyboard(),
        });
        return;
      }
    }
    if (parsed.kind === "cancelFlow") {
      await clearFlow(env.DB, userId, "telegram");
    }
    if (parsed.kind === "linkAccount") {
      const code = await createLinkCode(env.DB, userId);
      await editOrSend(telegram, chatId, messageId, {
        text: `${fa.linkCodeHint}\n\n${fa.linkCode(code)}`,
        keyboard: profileMenuKeyboard(),
      });
      return;
    }
    if (parsed.kind === "confirmUnlink") {
      await unlinkAccount(env.DB, userId, "telegram");
      await editOrSend(telegram, chatId, messageId, { text: fa.unlinked, keyboard: profileMenuKeyboard() });
      return;
    }
    if (parsed.kind === "confirmDelete") {
      await deleteUserData(env.DB, userId);
      await editOrSend(telegram, chatId, messageId, { text: fa.deleted });
      return;
    }
    if (parsed.kind === "info") {
      await editOrSend(telegram, chatId, messageId, await profilePanel(env, chatId, userId));
      return;
    }

    for (const out of handleCallback(incoming)) {
      await editOrSend(telegram, chatId, messageId, { text: out.text, keyboard: out.keyboard });
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      return json({ ok: true, bot: env.BOT_USERNAME ?? "KhuEventsBot", phase: 1 });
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
      try {
        await handleTelegramUpdate(env, update);
      } catch (err) {
        // Log and still ack 200: a 500 makes Telegram retry, amplifying errors.
        console.error("telegram update failed", update.update_id, err);
      }
      return json({ ok: true });
    }

    return json({ error: "not found" }, 404);
  },
};
