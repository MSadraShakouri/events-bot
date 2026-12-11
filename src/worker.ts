import type { Env } from "./env";
import { claimUpdate, ensureUser, findUserId, findUserIdByUsername, getLinkedAccounts, getPlatformUid } from "./db/users";
import { getProfile, updateProfileField } from "./db/profile";
import { getFlow, saveFlow, clearFlow } from "./db/flow";
import { createLinkCode, consumeLinkCode, unlinkAccount, deleteUserData } from "./db/link";
import { createTicket, getTicket, approveTicketMove, rejectTicket } from "./db/tickets";
import { TelegramClient, mainMenuKeyboard, type BotClient, type TelegramUpdate } from "./platforms/telegram/client";
import { BaleClient } from "./platforms/bale/client";
import { handleCallback, handleMessage, profileViewText, profileViewHtml, profileMenuKeyboard, advancedKeyboard, fieldGridKeyboard, createHubKeyboard, formsKeyboard, fieldTypeKeyboard, formHomeKeyboard, profileFieldPickerKeyboard, FLOW_PROFILE, FLOW_RECOVERY, FLOW_FORM_BUILDER, FORM_FIELD_TYPES } from "./core/handlers";
import { FIELD_BY_KEY, ORDERED_FIELDS, displayValue, canonicalPhone, parseBirthday, toLatinDigits, toPersianDigits } from "./core/profileFields";
import { fa, cb, parseCallback } from "./platforms/telegram/texts";
import { createForm, createFormVersion, getFormWithDefinition, listFormsByCreator, updateFormMeta } from "./db/forms";
import { deleteFormField, managedFields, moveFormField, nextStableKey, validateFormDefinition, type FormDefinition, type FormFieldDefinition, type FormFieldType } from "./core/forms";
import { fieldListKeyboard, formFieldDeleteKeyboard, formFieldKeyboard, numberedFieldLines } from "./core/handlers";
import { PLATFORM_LABEL_FA, otherPlatform, type Platform } from "./core/types";
import type { IncomingCallback, IncomingMessage, OutgoingMessage } from "./core/types";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Telegram and Bale are peers (PLAN §1): same core, different adapter. */
function makeClient(env: Env, platform: Platform): BotClient | null {
  if (platform === "bale") return env.BALE_BOT_TOKEN ? new BaleClient(env.BALE_BOT_TOKEN) : null;
  return new TelegramClient(env.TELEGRAM_BOT_TOKEN);
}

/**
 * UI/UX RULE (2026-12-10): a button tap EDITS the bot message it came from
 * (new text + new keyboard, same message_id) instead of stacking new
 * messages. A NEW message is sent only in reply to a user-sent message.
 * Fallbacks: if the platform refuses the edit (old message, "not modified"
 * is swallowed), send a fresh message so the user is never left hanging.
 */
async function editOrSend(
  client: BotClient,
  chatId: string,
  messageId: string | undefined,
  out: Pick<OutgoingMessage, "text" | "keyboard" | "html">,
): Promise<void> {
  if (messageId !== undefined) {
    try {
      await client.editMessageText(chatId, messageId, out.text, out.keyboard, out.html);
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("message is not modified")) return; // already showing this
      console.error("editMessageText failed, falling back to sendMessage", err);
    }
  }
  await client.sendMessage({ chatId, text: out.text, keyboard: out.keyboard, html: out.html });
}

/** Single panel: profile text + its keyboard in ONE message (never two). */
async function profilePanel(env: Env, chatId: string, userId: string): Promise<OutgoingMessage> {
  const profile = await getProfile(env.DB, userId);
  return {
    chatId,
    text: fa.crumbLine(fa.crumbInfo, profileViewText(profile)),
    html: fa.crumbLineHtml(fa.crumbInfo, profileViewHtml(profile)),
    keyboard: profileMenuKeyboard(),
  };
}

async function advancedPanelText(env: Env, userId: string): Promise<string> {
  const linked = await getLinkedAccounts(env.DB, userId);
  const line = (p: Platform) => {
    const acc = linked.find((a) => a.platform === p);
    return acc ? `✅ ${PLATFORM_LABEL_FA[p]}${acc.username ? ` @${acc.username}` : ""}` : `❌ ${PLATFORM_LABEL_FA[p]}`;
  };
  return `${fa.crumbLine(fa.crumbAdvanced, fa.advancedHint)}\n\nحساب‌های متصل شما:\n${line("telegram")}\n${line("bale")}`;
}

async function advancedPanelHtml(env: Env, userId: string): Promise<string> {
  const linked = await getLinkedAccounts(env.DB, userId);
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const line = (p: Platform) => {
    const acc = linked.find((a) => a.platform === p);
    return acc ? `✅ ${PLATFORM_LABEL_FA[p]}${acc.username ? ` @${esc(acc.username!)}` : ""}` : `❌ ${PLATFORM_LABEL_FA[p]}`;
  };
  return fa.crumbLineHtml(fa.crumbAdvanced, fa.advancedHtml) + fa.linkedAccountsHtml(line("telegram"), line("bale"));
}

async function advancedPanel(env: Env, chatId: string, userId: string): Promise<OutgoingMessage> {
  return {
    chatId,
    text: await advancedPanelText(env, userId),
    html: await advancedPanelHtml(env, userId),
    keyboard: advancedKeyboard(),
  };
}

/** Issue a cross-platform link code for the OTHER platform (two-way). */
async function startLink(env: Env, chatId: string, userId: string, platform: Platform): Promise<OutgoingMessage> {
  const other = PLATFORM_LABEL_FA[otherPlatform(platform)];
  const code = await createLinkCode(env.DB, userId, platform);
  const text = `${fa.linkCodeHint(other)}\n\n${fa.linkCode(code, other)}`;
  return {
    chatId,
    text: fa.crumbLine(fa.crumbAdvanced, text),
    html: fa.crumbLineHtml(fa.crumbAdvanced, fa.linkCodeHtml(code, other)),
    keyboard: advancedKeyboard(),
  };
}

/** DM the owner (Telegram that we know; Bale if the owner is linked there too). */
async function notifyOwner(env: Env, ticket: { id: string; platform: string; oldIdentifier: string; reason: string; newUsername: string | null; newFirstName: string | null }): Promise<void> {
  const text = fa.ownerTicket(
    PLATFORM_LABEL_FA[ticket.platform as Platform] ?? ticket.platform,
    `${ticket.newFirstName ?? "—"}${ticket.newUsername ? ` @${ticket.newUsername}` : ""}`,
    ticket.oldIdentifier,
    ticket.reason,
  );
  const keyboard = [[
    { label: fa.approveTicket, callbackData: `ra:${ticket.id}`, style: "success" as const },
    { label: fa.rejectTicket, callbackData: `rr:${ticket.id}`, style: "danger" as const },
  ]];
  try {
    if (env.OWNER_TELEGRAM_ID) {
      await new TelegramClient(env.TELEGRAM_BOT_TOKEN).sendMessage({ chatId: env.OWNER_TELEGRAM_ID, text, keyboard });
    }
  } catch (err) {
    console.error("owner telegram notify failed", err);
  }
  try {
    const ownerUserId = env.OWNER_TELEGRAM_ID ? await findUserId(env.DB, "telegram", env.OWNER_TELEGRAM_ID) : null;
    const ownerBaleUid = ownerUserId ? await getPlatformUid(env.DB, ownerUserId, "bale") : null;
    const bale = makeClient(env, "bale");
    if (ownerBaleUid && bale) await bale.sendMessage({ chatId: ownerBaleUid, text, keyboard });
  } catch (err) {
    console.error("owner bale notify failed", err);
  }
}

async function formsPanel(env: Env, chatId: string, userId: string): Promise<OutgoingMessage> {
  const forms = await listFormsByCreator(env.DB, userId);
  const rows = forms.map((form) => [{ label: `${form.title} — نسخه ${form.currentVersion}`, callbackData: `${cb.formHome}:${form.id}` }]);
  if (rows.length) rows.push([{ label: fa.createForm, callbackData: cb.createForm }]);
  rows.push([{ label: fa.back, callbackData: cb.create }]);
  return {
    chatId,
    text: forms.length ? fa.crumbLine(fa.crumbForms, fa.myForms) : fa.crumbLine(fa.crumbForms, fa.formsEmpty),
    html: fa.crumbLineHtml(fa.crumbForms, forms.length ? `<h3>📋 فرم‌های من</h3>` : `<h3>📋 فرم‌های من</h3><p>${fa.formsEmpty}</p>`),
    keyboard: rows,
  };
}

async function formHomePanel(env: Env, chatId: string, userId: string, formId: string): Promise<OutgoingMessage | null> {
  const form = await getFormWithDefinition(env.DB, formId);
  if (!form || form.creatorUserId !== userId) return null;
  return {
    chatId,
    text: fa.crumbLine(fa.crumbForms, `${fa.formHome}: ${form.title}`),
    html: fa.crumbLineHtml(fa.crumbForms, `<h3>📝 ${form.title}</h3><p>${fa.formFieldsReady}</p>`),
    keyboard: formHomeKeyboard(formId),
  };
}

/** Picker keys already on the form — `full_name` counts only when both name fields are present. */
function pickerKeysForForm(fields: FormFieldDefinition[]): string[] {
  const profileKeys = new Set(fields.filter((f) => f.type === "profile_field" && f.profileFieldKey).map((f) => f.profileFieldKey!));
  const keys = [...profileKeys];
  if (profileKeys.has("first_name") && profileKeys.has("last_name")) keys.push("full_name");
  return keys;
}

/** Diff picker selection against the form's current fields — each tap writes a new version immediately. */
async function syncProfileSelection(env: Env, formId: string, pickerKeys: string[]): Promise<void> {
  const existing = await getFormWithDefinition(env.DB, formId);
  if (!existing) return;
  const wanted = new Set(profileSelectionFields(pickerKeys).map((f) => f.profileFieldKey!));
  const kept = existing.definition.fields.filter((f) => f.type !== "profile_field" || !f.profileFieldKey || wanted.has(f.profileFieldKey));
  const have = new Set(kept.map((f) => f.profileFieldKey));
  const added = profileSelectionFields(pickerKeys).filter((f) => !have.has(f.profileFieldKey));
  if (kept.length === existing.definition.fields.length && added.length === 0) return;
  await createFormVersion(env.DB, formId, {
    fields: [...kept, ...added.map((field, index) => ({ ...field, sortOrder: kept.length + index }))],
  });
}

async function fieldListPanel(env: Env, chatId: string, userId: string, formId: string): Promise<OutgoingMessage | null> {
  const form = await getFormWithDefinition(env.DB, formId);
  if (!form || form.creatorUserId !== userId) return null;
  const fields = managedFields(form.definition.fields);
  return {
    chatId,
    text: fa.crumbLine(fa.crumbForms, fields.length ? fa.formFieldsList : fa.formFieldsEmpty),
    html: fa.crumbLineHtml(fa.crumbForms, fields.length ? `<h3>📋 ${fa.formFieldsList}</h3>` : `<h3>📋 ${fa.formFieldsList}</h3><p>${fa.formFieldsEmpty}</p>`),
    keyboard: fieldListKeyboard(formId, form.definition.fields),
  };
}

async function formFieldPanel(env: Env, chatId: string, userId: string, formId: string, stableKey: string, notice?: string): Promise<OutgoingMessage | null> {
  const form = await getFormWithDefinition(env.DB, formId);
  if (!form || form.creatorUserId !== userId) return null;
  const fields = managedFields(form.definition.fields);
  const index = fields.findIndex((f) => f.stableKey === stableKey);
  if (index < 0) return fieldListPanel(env, chatId, userId, formId);
  const field = fields[index]!;
  const lines = numberedFieldLines(form.definition.fields);
  const position = `${toPersianDigits(String(index + 1))} از ${toPersianDigits(String(fields.length))}`;
  return {
    chatId,
    text: fa.crumbLine(fa.crumbForms, `${lines[index] ?? field.label}\n\nموقعیت: ${position}${notice ? `\n\n${notice}` : ""}`),
    html: fa.crumbLineHtml(fa.crumbForms, `<h3>📝 ${field.label}</h3><p>موقعیت: ${position}</p>${notice ? `<p>${notice}</p>` : ""}`),
    keyboard: formFieldKeyboard(stableKey),
  };
}

function profileSelectionFields(selected: string[]): FormFieldDefinition[] {
  const fields: FormFieldDefinition[] = [];
  const used = new Set<string>();
  for (const key of selected) {
    if (key === "full_name") {
      for (const profileKey of ["first_name", "last_name"]) {
        if (used.has(profileKey)) continue;
        used.add(profileKey);
        fields.push({
          stableKey: profileKey,
          label: ORDERED_FIELDS.find((f) => f.key === profileKey)?.labelFa ?? profileKey,
          type: "profile_field",
          required: true,
          profileFieldKey: profileKey,
        });
      }
      continue;
    }
    const field = ORDERED_FIELDS.find((f) => f.key === key);
    if (field && !used.has(key)) {
      used.add(key);
      fields.push({ stableKey: key, label: field.labelFa, type: "profile_field", required: true, profileFieldKey: key });
    }
  }
  return fields;
}

/**
 * Form-builder steps that need free text. The state machine stores only the
 * current draft field; every completed question is appended through
 * createFormVersion(), so previous versions remain immutable (PLAN §5.2).
 */
async function advanceFormBuilder(
  env: Env,
  client: BotClient,
  incoming: IncomingMessage,
  userId: string,
  flow: { step: string; context: Record<string, unknown> },
): Promise<boolean> {
  const text = incoming.text.trim();
  const context = flow.context;
  if (flow.step === "await_title") {
    if (text.length < 2 || text.length > 80) {
      await client.sendMessage({ chatId: incoming.chatId, text: "عنوان فرم باید بین ۲ تا ۸۰ کاراکتر باشد." });
      return true;
    }
    const created = await createForm(env.DB, userId, text, { fields: [] });
    const home = await formHomePanel(env, incoming.chatId, userId, created.id);
    await clearFlow(env.DB, userId, incoming.platform);
    await client.sendMessage({
      chatId: incoming.chatId,
      text: `${fa.formCreated(text)}\n\n${fa.formFieldsReady}`,
      html: home?.html,
      keyboard: home?.keyboard,
    });
    return true;
  }

  if (flow.step === "await_description") {
    const title = typeof context.title === "string" ? context.title : "";
    if (!title) return false;
    const created = await createForm(env.DB, userId, title, { fields: [] });
    const home = await formHomePanel(env, incoming.chatId, userId, created.id);
    await clearFlow(env.DB, userId, incoming.platform);
    await client.sendMessage({ chatId: incoming.chatId, text: `${fa.formCreated(title)}\n\n${fa.formFieldsReady}`, html: home?.html, keyboard: home?.keyboard });
    return true;
  }

  if (flow.step === "await_meta_title" || flow.step === "await_meta_intro" || flow.step === "await_meta_outro") {
    const formId = typeof context.formId === "string" ? context.formId : undefined;
    const which = flow.step === "await_meta_title" ? "title" : flow.step === "await_meta_intro" ? "intro" : "outro";
    if (!formId) return false;
    const cleared = text === "—" || text === "-";
    if (which === "title") {
      if (text.length < 2 || text.length > 80) {
        await client.sendMessage({ chatId: incoming.chatId, text: "عنوان فرم باید بین ۲ تا ۸۰ کاراکتر باشد." });
        return true;
      }
      await updateFormMeta(env.DB, formId, { title: text });
    } else if (which === "intro") {
      if (!cleared && text.length > 1000) {
        await client.sendMessage({ chatId: incoming.chatId, text: "مقدمه حداکثر ۱۰۰۰ کاراکتر می‌تواند باشد." });
        return true;
      }
      await updateFormMeta(env.DB, formId, { description: cleared ? null : text });
    } else {
      if (!cleared && text.length > 1000) {
        await client.sendMessage({ chatId: incoming.chatId, text: "متن پایان حداکثر ۱۰۰۰ کاراکتر می‌تواند باشد." });
        return true;
      }
      await updateFormMeta(env.DB, formId, { outro: cleared ? null : text });
    }
    const home = await formHomePanel(env, incoming.chatId, userId, formId);
    await clearFlow(env.DB, userId, incoming.platform);
    await client.sendMessage({
      chatId: incoming.chatId,
      text: fa.formMetaSaved,
      html: home?.html,
      keyboard: home?.keyboard,
    });
    return true;
  }

  if (flow.step === "await_label") {
    const fieldType = context.fieldType as FormFieldType | undefined;
    const existingFields = Array.isArray(context.existingFields) ? (context.existingFields as FormFieldDefinition[]) : [];
    if (!fieldType) return false;
    if (text.length < 1 || text.length > 200) {
      await client.sendMessage({ chatId: incoming.chatId, text: "متن سوال باید بین ۱ تا ۲۰۰ کاراکتر باشد." });
      return true;
    }
    await saveFlow(env.DB, userId, incoming.platform, {
      flow: FLOW_FORM_BUILDER,
      step: "await_required",
      context: { ...context, label: text, draftFields: existingFields },
    });
    await client.sendMessage({
      chatId: incoming.chatId,
      text: fa.formAskRequired,
      keyboard: [[{ label: fa.requiredYes, callbackData: `${cb.fieldRequired}:1` }, { label: fa.requiredNo, callbackData: `${cb.fieldRequired}:0` }]],
    });
    return true;
  }

  if (flow.step === "await_options") {
    const draftFields = Array.isArray(context.draftFields) ? (context.draftFields as FormFieldDefinition[]) : [];
    const options = text.split(/[,،]/).map((item) => item.trim()).filter(Boolean);
    if (options.length < 2) {
      await client.sendMessage({ chatId: incoming.chatId, text: fa.formAskOptions });
      return true;
    }
    const formId = typeof context.formId === "string" ? context.formId : undefined;
    if (!formId) return false;
    const existing = await getFormWithDefinition(env.DB, formId);
    if (!existing) return false;
    const draft: FormFieldDefinition = {
      stableKey: nextStableKey([...existing.definition.fields, ...draftFields]),
      label: typeof context.label === "string" ? context.label : "سوال",
      type: context.fieldType as FormFieldType,
      required: context.required === true,
      options,
      sortOrder: existing.definition.fields.length + draftFields.length,
    };
    const nextDefinition: FormDefinition = { fields: [...existing.definition.fields, ...draftFields, draft] };
    await createFormVersion(env.DB, formId, nextDefinition);
    const home = await formHomePanel(env, incoming.chatId, userId, formId);
    await clearFlow(env.DB, userId, incoming.platform);
    await client.sendMessage({
      chatId: incoming.chatId,
      text: fa.formSavedField(draft.label),
      html: home?.html,
      keyboard: home?.keyboard,
    });
    return true;
  }

  return false;
}

async function handleUpdate(env: Env, platform: Platform, update: TelegramUpdate): Promise<void> {
  const client = makeClient(env, platform);
  if (!client) return; // platform not configured

  const msg = update.message;
  if (msg?.chat?.id !== undefined && msg.from) {
    const incoming: IncomingMessage = {
      platform,
      platformUserId: String(msg.from.id),
      chatId: String(msg.chat.id),
      text: msg.text ?? "",
      username: msg.from.username,
      firstName: msg.from.first_name,
      lastName: msg.from.last_name,
    };
    const text = incoming.text.trim();

    // /link CODE and /start CODE (cross-platform) — before ensureUser's placeholder can swallow it.
    const linkMatch = text.match(/^\/(?:link|start)\s+([A-Za-z0-9]{6,10})$/i);
    if (linkMatch) {
      // NOTE: do NOT pre-check "account already exists" here. Sending /start
      // before /link creates a placeholder person, and that must still be
      // linkable (merged + removed by consumeLinkCode). The old pre-check
      // returned linkInvalid for every such user — that was the bug.
      const res = await consumeLinkCode(env.DB, linkMatch[1]!, platform, incoming.platformUserId, incoming.username, incoming.firstName, incoming.lastName);
      await client.sendMessage({
        chatId: incoming.chatId,
        text: res.ok ? fa.linked : res.error === "same_platform" ? fa.linkSamePlatform : res.error === "already_linked" ? fa.alreadyLinked : fa.linkInvalid,
        keyboard: res.ok || res.error === "already_linked" ? mainMenuKeyboard() : undefined,
      });
      return;
    }

    const user = await ensureUser(env.DB, incoming);
    const userId = user.id;
    const flow = await getFlow(env.DB, userId, platform);

    if (flow?.flow === FLOW_FORM_BUILDER && !text.startsWith("/")) {
      if (await advanceFormBuilder(env, client, incoming, userId, flow)) return;
    }
    // Recovery wizard (two steps; ↩️ button returns to previous screen).
    // ask_old → advanced; ask_reason → back to ask_old (Option A).
    if (flow?.flow === FLOW_RECOVERY) {
      if (flow.step === "await_old" && !text.startsWith("/")) {
        const oldId = text.replace(/^@/, "").trim();
        if (!/^\d{3,}$/.test(oldId) && !/^[a-zA-Z0-9_]{3,32}$/.test(oldId)) {
          await client.sendMessage({ chatId: incoming.chatId, text: fa.recoverAskOld });
          return;
        }
        await saveFlow(env.DB, userId, platform, { flow: FLOW_RECOVERY, step: "await_reason", context: { old: oldId } });
        await client.sendMessage({ chatId: incoming.chatId, text: fa.recoverAskReason, keyboard: [[{ label: fa.backToAskOld, callbackData: cb.recoverBack }]] });
        return;
      }
      if (flow.step === "await_reason" && !text.startsWith("/")) {
        const reason = text.slice(0, 500);
        const ticket = await createTicket(env.DB, {
          userId,
          platform,
          oldIdentifier: typeof flow.context.old === "string" ? flow.context.old : "",
          reason,
          chatId: incoming.chatId,
          newUsername: incoming.username,
          newFirstName: incoming.firstName,
        });
        await clearFlow(env.DB, userId, platform);
        await notifyOwner(env, ticket);
        await client.sendMessage({ chatId: incoming.chatId, text: fa.recoverSubmitted, keyboard: advancedKeyboard() });
        return;
      }
      if (text.startsWith("/")) {
        await clearFlow(env.DB, userId, platform); // new command abandons the wizard
      }
    }

    // profile_edit wizard: free-text answer to the pending field prompt.
    if (flow?.flow === FLOW_PROFILE && flow.step === "await_text" && typeof flow.context.field === "string") {
      const field = FIELD_BY_KEY.get(flow.context.field);
      const value = incoming.text.trim().replace(/\s+/g, " ");
      if (field && !text.startsWith("/")) {
        // Special fields with confirmation: entry_year (short years) and birthday.
        if (field.key === "entry_year") {
          const digits = toLatinDigits(value).replace(/[^0-9]/g, "");
          const err = field.validate?.(value) ?? null;
          if (err) { await client.sendMessage({ chatId: incoming.chatId, text: err }); return; }
          if (digits.length === 4) {
            const stored = field.normalize ? field.normalize(value) : value;
            await updateProfileField(env.DB, userId, field.key, stored);
            await clearFlow(env.DB, userId, platform);
            await client.sendMessage(await profilePanel(env, incoming.chatId, userId));
            return;
          }
          const stored = field.normalize ? field.normalize(value) : value;
          await saveFlow(env.DB, userId, platform, { flow: FLOW_PROFILE, step: "await_confirm", context: { field: "entry_year", value: stored } });
          await client.sendMessage({
            chatId: incoming.chatId,
            text: fa.entryYearConfirm(toPersianDigits(String(stored))),
            html: fa.entryYearConfirmHtml(toPersianDigits(String(stored))),
            // One ✅ + explicit fix button back to the entry prompt.
            keyboard: [[{ label: fa.confirmYes, callbackData: cb.confirmYes }, { label: fa.fixLabel, callbackData: `pf:${field.key}` }]],
          });
          return;
        }
        if (field.key === "date_of_birth") {
          const parsed = parseBirthday(value);
          if (typeof parsed === "string") {
            await client.sendMessage({ chatId: incoming.chatId, text: parsed });
            return;
          }
          const stored = field.normalize ? field.normalize(value) : value;
          await saveFlow(env.DB, userId, platform, { flow: FLOW_PROFILE, step: "await_confirm", context: { field: "date_of_birth", value: stored } });
          await client.sendMessage({
            chatId: incoming.chatId,
            text: fa.dobConfirm(parsed.display),
            html: fa.dobConfirmHtml(parsed.display),
            // One ✅ + explicit fix button back to the entry prompt.
            keyboard: [[{ label: fa.confirmYes, callbackData: cb.confirmYes }, { label: fa.fixLabel, callbackData: `pf:${field.key}` }]],
          });
          return;
        }
        const err = field.validate?.(value) ?? null;
        if (err) {
          await client.sendMessage({ chatId: incoming.chatId, text: err });
          return; // stay in the wizard so the user can retry
        }
        const stored = field.normalize ? field.normalize(value) : value;
        await updateProfileField(env.DB, userId, field.key, stored);
        await clearFlow(env.DB, userId, platform);
        await client.sendMessage(await profilePanel(env, incoming.chatId, userId));
        return;
      }
    }

    if (text === "/linkme") {
      await client.sendMessage(await startLink(env, incoming.chatId, userId, platform));
      return;
    }
    if (text === "/recover") {
      await saveFlow(env.DB, userId, platform, { flow: FLOW_RECOVERY, step: "await_old", context: {} });
      await client.sendMessage({ chatId: incoming.chatId, text: fa.recoverAskOld, keyboard: [[{ label: fa.back, callbackData: cb.advanced }]] });
      return;
    }
    if (text === "/unlink") {
      await unlinkAccount(env.DB, userId, platform);
      await client.sendMessage(await advancedPanel(env, incoming.chatId, userId));
      return;
    }
    if (text === "/delete") {
      await deleteUserData(env.DB, userId);
      await client.sendMessage({ chatId: incoming.chatId, text: fa.deleted });
      return;
    }
    if (text === "/profile") {
      await client.sendMessage(await profilePanel(env, incoming.chatId, userId));
      return;
    }

    for (const out of handleMessage(incoming)) await client.sendMessage(out);
    return;
  }

  const cq = update.callback_query;
  if (cq?.message?.chat?.id !== undefined && cq.from) {
    // Button tap → EDIT the tapped message in place (the rule). No new
    // messages from this path except edit-failure fallbacks.
    // A callback query can only be ANSWERED ONCE (Telegram/Bale same rule):
    // answering silently first dismisses the toast chance. So we keep a
    // single deferred answer — silent by default, saved-toast when a save
    // happens — fired AFTER the edit, so the toast is never lost.
    let toastText: string | null = null;
    const answer = async () => {
      try {
        await client.answerCallbackQuery(cq.id, toastText ? toastText : undefined);
      } catch (err) {
        console.warn("answerCallbackQuery failed", err);
      }
    };
    const chatId = String(cq.message.chat.id);
    const messageId = cq.message.message_id !== undefined ? String(cq.message.message_id) : undefined;
    const incoming: IncomingCallback = {
      platform,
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

    // Edit grid needs the live profile for ✅/❌ statuses (handlers.ts is DB-free).
    if (parsed.kind === "create") {
      await editOrSend(client, chatId, messageId, {
        text: fa.crumbLine(fa.crumbCreate, fa.createActivity),
        html: fa.crumbLineHtml(fa.crumbCreate, `<h3>➕ ساخت فعالیت</h3><p>برای ساخت فعالیت، اول فرم ثبت‌نام آن را بسازید.</p>`),
        keyboard: createHubKeyboard(),
      });
      await answer();
      return;
    }
    if (parsed.kind === "myForms") {
      await editOrSend(client, chatId, messageId, await formsPanel(env, chatId, userId));
      await answer();
      return;
    }
    if (parsed.kind === "createForm") {
      await saveFlow(env.DB, userId, platform, {
        flow: FLOW_FORM_BUILDER,
        step: "await_title",
        context: {},
      });
      await editOrSend(client, chatId, messageId, {
        text: fa.crumbLine(fa.crumbForms, fa.formAskTitle),
        html: fa.crumbLineHtml(fa.crumbForms, `<h3>📝 ساخت فرم جدید</h3><p>${fa.formAskTitle}</p>`),
        keyboard: [[{ label: fa.back, callbackData: cb.myForms }]],
      });
      await answer();
      return;
    }
    if (parsed.kind === "fieldType") {
      const flow = await getFlow(env.DB, userId, platform);
      const formId = typeof flow?.context.formId === "string" ? flow.context.formId : undefined;
      if (flow?.flow === FLOW_FORM_BUILDER && typeof flow.context.fieldType === "string" && typeof flow.context.label === "string" && flow.step === "await_required") {
        await saveFlow(env.DB, userId, platform, {
          flow: FLOW_FORM_BUILDER,
          step: "await_required",
          context: { ...flow.context },
        });
      } else if (flow?.flow === FLOW_FORM_BUILDER && typeof flow.context.formId === "string" && flow.step === "choose_field") {
        await saveFlow(env.DB, userId, platform, {
          flow: FLOW_FORM_BUILDER,
          step: "await_field_type",
          context: { formId: flow.context.formId },
        });
        await editOrSend(client, chatId, messageId, {
          text: fa.crumbLine(fa.crumbForms, fa.formFieldType),
          html: fa.crumbLineHtml(fa.crumbForms, `<h3>➕ افزودن سوال</h3><p>${fa.formFieldType}</p>`),
          keyboard: fieldTypeKeyboard(),
        });
        await answer();
        return;
      }
      if (flow?.flow === FLOW_FORM_BUILDER && flow.step === "await_field_type" && formId) {
        await saveFlow(env.DB, userId, platform, {
          flow: FLOW_FORM_BUILDER,
          step: "await_field_type",
          context: { formId },
        });
        await editOrSend(client, chatId, messageId, {
          text: fa.crumbLine(fa.crumbForms, fa.formFieldType),
          html: fa.crumbLineHtml(fa.crumbForms, `<h3>➕ افزودن سوال</h3><p>${fa.formFieldType}</p>`),
          keyboard: fieldTypeKeyboard(),
        });
        await answer();
        return;
      }
      await saveFlow(env.DB, userId, platform, {
        flow: FLOW_FORM_BUILDER,
        step: "await_field_type",
        context: {},
      });
      await editOrSend(client, chatId, messageId, {
        text: fa.crumbLine(fa.crumbForms, fa.formFieldType),
        html: fa.crumbLineHtml(fa.crumbForms, `<h3>➕ افزودن سوال</h3><p>${fa.formFieldType}</p>`),
        keyboard: fieldTypeKeyboard(),
      });
      await answer();
      return;
    }
    if (parsed.kind === "formHome") {
      const panel = await formHomePanel(env, chatId, userId, parsed.formId);
      if (!panel) {
        await editOrSend(client, chatId, messageId, { text: "این فرم پیدا نشد.", keyboard: [[{ label: fa.back, callbackData: cb.myForms }]] });
      } else {
        await editOrSend(client, chatId, messageId, panel);
      }
      await answer();
      return;
    }
    if (parsed.kind === "formPreview") {
      const form = await getFormWithDefinition(env.DB, parsed.formId);
      if (!form || form.creatorUserId !== userId) {
        await editOrSend(client, chatId, messageId, { text: "این فرم پیدا نشد.", keyboard: [[{ label: fa.back, callbackData: cb.myForms }]] });
      } else {
        const lines = numberedFieldLines(form.definition.fields);
        await editOrSend(client, chatId, messageId, {
          text: fa.crumbLine(fa.crumbForms, fa.formPreview(form.title, lines, form.description, form.outro)),
          html: fa.crumbLineHtml(fa.crumbForms, fa.formPreviewHtml(form.title, lines, form.description, form.outro)),
          keyboard: [[{ label: fa.back, callbackData: `${cb.formHome}:${form.id}` }]],
        });
      }
      await answer();
      return;
    }
    if (parsed.kind === "formFieldsList") {
      const panel = await fieldListPanel(env, chatId, userId, parsed.formId);
      if (!panel) {
        await editOrSend(client, chatId, messageId, { text: "این فرم پیدا نشد.", keyboard: [[{ label: fa.back, callbackData: cb.myForms }]] });
      } else {
        await saveFlow(env.DB, userId, platform, { flow: FLOW_FORM_BUILDER, step: "field_list", context: { formId: parsed.formId } });
        await editOrSend(client, chatId, messageId, panel);
      }
      await answer();
      return;
    }
    if (parsed.kind === "formFieldsBack") {
      const flow = await getFlow(env.DB, userId, platform);
      const formId = typeof flow?.context.formId === "string" ? flow.context.formId : undefined;
      if (formId) {
        const panel = await fieldListPanel(env, chatId, userId, formId);
        if (panel) await editOrSend(client, chatId, messageId, panel);
      }
      await answer();
      return;
    }
    if (parsed.kind === "formField") {
      const flow = await getFlow(env.DB, userId, platform);
      const formId = typeof flow?.context.formId === "string" ? flow.context.formId : undefined;
      if (formId) {
        await saveFlow(env.DB, userId, platform, { flow: FLOW_FORM_BUILDER, step: "field_manage", context: { formId, stableKey: parsed.stableKey } });
        const panel = await formFieldPanel(env, chatId, userId, formId, parsed.stableKey);
        if (panel) await editOrSend(client, chatId, messageId, panel);
      }
      await answer();
      return;
    }
    if (parsed.kind === "formFieldMove") {
      const flow = await getFlow(env.DB, userId, platform);
      const formId = typeof flow?.context.formId === "string" ? flow.context.formId : undefined;
      if (formId) {
        if (parsed.action === "delete") {
          await editOrSend(client, chatId, messageId, {
            text: fa.crumbLine(fa.crumbForms, fa.formDeleteField),
            html: fa.crumbLineHtml(fa.crumbForms, `<h3>🗑️ ${fa.formDeleteField}</h3>`),
            keyboard: formFieldDeleteKeyboard(parsed.stableKey),
          });
          await answer();
          return;
        }
        const form = await getFormWithDefinition(env.DB, formId);
        const owned = form && form.creatorUserId === userId ? form : null;
        const next = owned ? moveFormField(owned.definition.fields, parsed.stableKey, parsed.action) : null;
        if (form && next) {
          await createFormVersion(env.DB, formId, { fields: next });
          const panel = await formFieldPanel(env, chatId, userId, formId, parsed.stableKey);
          if (panel) await editOrSend(client, chatId, messageId, panel);
        } else if (owned) {
          const panel = await formFieldPanel(env, chatId, userId, formId, parsed.stableKey, fa.formMoveBlocked);
          if (panel) await editOrSend(client, chatId, messageId, panel);
        }
      }
      await answer();
      return;
    }
    if (parsed.kind === "formFieldDeleteConfirm") {
      const flow = await getFlow(env.DB, userId, platform);
      const formId = typeof flow?.context.formId === "string" ? flow.context.formId : undefined;
      if (formId) {
        const form = await getFormWithDefinition(env.DB, formId);
        const owned = form && form.creatorUserId === userId ? form : null;
        const next = owned ? deleteFormField(owned.definition.fields, parsed.stableKey) : null;
        if (form && next) {
          await createFormVersion(env.DB, formId, { fields: next });
          await saveFlow(env.DB, userId, platform, { flow: FLOW_FORM_BUILDER, step: "field_list", context: { formId } });
          const panel = await fieldListPanel(env, chatId, userId, formId);
          if (panel) await editOrSend(client, chatId, messageId, panel);
        } else if (owned) {
          const panel = await formFieldPanel(env, chatId, userId, formId, parsed.stableKey, fa.formDeleteBlocked);
          if (panel) await editOrSend(client, chatId, messageId, panel);
        }
      }
      await answer();
      return;
    }
    if (parsed.kind === "formMetaEdit") {
      const form = await getFormWithDefinition(env.DB, parsed.formId);
      if (!form || form.creatorUserId !== userId) {
        await editOrSend(client, chatId, messageId, { text: "این فرم پیدا نشد.", keyboard: [[{ label: fa.back, callbackData: cb.myForms }]] });
      } else {
        const prompt = parsed.which === "title" ? fa.formAskMetaTitle : parsed.which === "intro" ? fa.formAskMetaIntro : fa.formAskMetaOutro;
        await saveFlow(env.DB, userId, platform, {
          flow: FLOW_FORM_BUILDER,
          step: parsed.which === "title" ? "await_meta_title" : parsed.which === "intro" ? "await_meta_intro" : "await_meta_outro",
          context: { formId: parsed.formId },
        });
        await editOrSend(client, chatId, messageId, {
          text: fa.crumbLine(fa.crumbForms, prompt),
          html: fa.crumbLineHtml(fa.crumbForms, `<h3>✏️ ${prompt}</h3>`),
          keyboard: [[{ label: fa.back, callbackData: `${cb.formHome}:${parsed.formId}` }]],
        });
      }
      await answer();
      return;
    }
    if (parsed.kind === "formAddField") {
      const form = await getFormWithDefinition(env.DB, parsed.formId);
      if (!form || form.creatorUserId !== userId) {
        await editOrSend(client, chatId, messageId, { text: "این فرم پیدا نشد.", keyboard: [[{ label: fa.back, callbackData: cb.myForms }]] });
      } else {
        await saveFlow(env.DB, userId, platform, {
          flow: FLOW_FORM_BUILDER,
          step: "await_field_type",
          context: { formId: parsed.formId },
        });
        await editOrSend(client, chatId, messageId, {
          text: fa.crumbLine(fa.crumbForms, fa.formFieldType),
          html: fa.crumbLineHtml(fa.crumbForms, `<h3>➕ افزودن سوال</h3><p>${fa.formFieldType}</p>`),
          keyboard: fieldTypeKeyboard(),
        });
      }
      await answer();
      return;
    }
    if (parsed.kind === "profileFields") {
      const form = await getFormWithDefinition(env.DB, parsed.formId);
      if (!form || form.creatorUserId !== userId) {
        await editOrSend(client, chatId, messageId, { text: "این فرم پیدا نشد.", keyboard: [[{ label: fa.back, callbackData: cb.myForms }]] });
      } else {
        const picked = pickerKeysForForm(form.definition.fields);
        await saveFlow(env.DB, userId, platform, {
          flow: FLOW_FORM_BUILDER,
          step: "profile_pick",
          context: { formId: parsed.formId, selectedKeys: picked },
        });
        await editOrSend(client, chatId, messageId, {
          text: fa.crumbLine(fa.crumbForms, fa.formProfileTitle),
          html: fa.crumbLineHtml(fa.crumbForms, `<h3>👤 ${fa.formProfileTitle}</h3><p>${fa.formProfileHint}</p>`),
          keyboard: profileFieldPickerKeyboard(parsed.formId, picked),
        });
      }
      await answer();
      return;
    }
    if (parsed.kind === "profileFieldToggle") {
      const flow = await getFlow(env.DB, userId, platform);
      const formId = typeof flow?.context.formId === "string" ? flow.context.formId : undefined;
      if (flow?.flow === FLOW_FORM_BUILDER && formId) {
        const keys = Array.isArray(flow.context.selectedKeys) ? [...(flow.context.selectedKeys as string[])] : [];
        const next = keys.includes(parsed.key) ? keys.filter((key) => key !== parsed.key) : [...keys, parsed.key];
        await saveFlow(env.DB, userId, platform, {
          flow: FLOW_FORM_BUILDER,
          step: "profile_pick",
          context: { formId, selectedKeys: next },
        });
        await syncProfileSelection(env, formId, next);
        await editOrSend(client, chatId, messageId, {
          text: fa.crumbLine(fa.crumbForms, fa.formProfileTitle),
          html: fa.crumbLineHtml(fa.crumbForms, `<h3>👤 ${fa.formProfileTitle}</h3><p>${fa.formProfileHint}</p>`),
          keyboard: profileFieldPickerKeyboard(formId, next),
        });
      }
      await answer();
      return;
    }
    if (parsed.kind === "profileFieldsSave") {
      // Legacy (old messages with the save button): toggles already
      // auto-save, so this just returns to the form home.
      const flow = await getFlow(env.DB, userId, platform);
      const formId = typeof flow?.context.formId === "string" ? flow.context.formId : undefined;
      if (formId) {
        const home = await formHomePanel(env, chatId, userId, formId);
        await clearFlow(env.DB, userId, platform);
        if (home) await editOrSend(client, chatId, messageId, home);
      }
      await answer();
      return;
    }
    if (parsed.kind === "fieldTypeValue") {
      const flow = await getFlow(env.DB, userId, platform);
      const formId = typeof flow?.context.formId === "string" ? flow.context.formId : undefined;
      if (flow?.flow === FLOW_FORM_BUILDER && formId) {
        if (parsed.value === "profile_field") {
          const form = await getFormWithDefinition(env.DB, formId);
          const picked = form ? pickerKeysForForm(form.definition.fields) : [];
          await saveFlow(env.DB, userId, platform, {
            flow: FLOW_FORM_BUILDER,
            step: "profile_pick",
            context: { formId, selectedKeys: picked },
          });
          await editOrSend(client, chatId, messageId, {
            text: fa.crumbLine(fa.crumbForms, fa.formProfileTitle),
            html: fa.crumbLineHtml(fa.crumbForms, `<h3>👤 ${fa.formProfileTitle}</h3><p>${fa.formProfileHint}</p>`),
            keyboard: profileFieldPickerKeyboard(formId, picked),
          });
        } else {
          await saveFlow(env.DB, userId, platform, {
            flow: FLOW_FORM_BUILDER,
            step: "await_label",
            context: { formId, fieldType: parsed.value },
          });
          await editOrSend(client, chatId, messageId, {
            text: fa.crumbLine(fa.crumbForms, fa.formAskLabel),
            html: fa.crumbLineHtml(fa.crumbForms, `<h3>➕ افزودن سوال</h3><p>${fa.formAskLabel}</p>`),
            keyboard: [[{ label: fa.back, callbackData: `${cb.formHome}:${formId}` }]],
          });
        }
      }
      await answer();
      return;
    }
    if (parsed.kind === "fieldRequired") {
      const flow = await getFlow(env.DB, userId, platform);
      if (flow?.flow === FLOW_FORM_BUILDER && typeof flow.context.formId === "string") {
        const formId = flow.context.formId;
        const fieldType = flow.context.fieldType as FormFieldType | undefined;
        const label = typeof flow.context.label === "string" ? flow.context.label : "سوال";
        if (fieldType === "single_choice" || fieldType === "multiple_choice") {
          await saveFlow(env.DB, userId, platform, {
            flow: FLOW_FORM_BUILDER,
            step: "await_options",
            context: { formId, fieldType, label, required: parsed.required },
          });
          await editOrSend(client, chatId, messageId, {
            text: fa.crumbLine(fa.crumbForms, fa.formAskOptions),
            html: fa.crumbLineHtml(fa.crumbForms, `<h3>➕ افزودن سوال</h3><p>${fa.formAskOptions}</p>`),
            keyboard: [[{ label: fa.back, callbackData: `${cb.formHome}:${formId}` }]],
          });
        } else {
          const existing = await getFormWithDefinition(env.DB, formId);
          if (existing && fieldType) {
            const draft: FormFieldDefinition = {
              stableKey: nextStableKey(existing.definition.fields),
              label,
              type: fieldType,
              required: parsed.required,
              sortOrder: existing.definition.fields.length,
            };
            await createFormVersion(env.DB, formId, { fields: [...existing.definition.fields, draft] });
            const home = await formHomePanel(env, chatId, userId, formId);
            await clearFlow(env.DB, userId, platform);
            await editOrSend(client, chatId, messageId, home ?? { text: fa.formSavedField(label), keyboard: formHomeKeyboard(formId) });
          }
        }
      }
      await answer();
      return;
    }
    if (parsed.kind === "editProfile") {
      const profile = await getProfile(env.DB, userId);
      await editOrSend(client, chatId, messageId, {
        text: fa.crumbLine(fa.crumbEdit, fa.chooseField),
        html: fa.crumbLineHtml(fa.crumbEdit, fa.chooseFieldHtml),
        keyboard: fieldGridKeyboard(profile),
      });
      await answer();
      return;
    }

    // Wizard entry/exit + side effects that handlers.ts can't do (DB writes).
    if (parsed.kind === "profileField") {
      const field = FIELD_BY_KEY.get(parsed.key);
      if (field?.kind === "text") {
        await saveFlow(env.DB, userId, platform, { flow: FLOW_PROFILE, step: "await_text", context: { field: field.key } });
        // Special prompts for year / birthday (each with its example).
        if (field.key === "entry_year") {
          await editOrSend(client, chatId, messageId, {
            text: fa.entryYearPrompt,
            html: fa.entryYearPromptHtml,
            keyboard: [[{ label: fa.backToEditGrid, callbackData: cb.editProfile }]],
          });
          await answer();
          return;
        }
        if (field.key === "date_of_birth") {
          await editOrSend(client, chatId, messageId, {
            text: fa.dobPrompt,
            html: fa.dobPromptHtml,
            keyboard: [[{ label: fa.backToEditGrid, callbackData: cb.editProfile }]],
          });
          await answer();
          return;
        }
        await editOrSend(client, chatId, messageId, {
          text: `${field.labelFa} را وارد کنید:`,
          keyboard: [[{ label: fa.backToEditGrid, callbackData: cb.editProfile }]],
        });
        await answer();
        return;
      }
    }
    if (parsed.kind === "confirmYes") {
      const confirmFlow = await getFlow(env.DB, userId, platform);
      if (confirmFlow?.flow === FLOW_PROFILE && confirmFlow.step === "await_confirm" && typeof confirmFlow.context.field === "string" && typeof confirmFlow.context.value === "string") {
        const field = FIELD_BY_KEY.get(confirmFlow.context.field);
        if (field) {
          await updateProfileField(env.DB, userId, field.key, confirmFlow.context.value);
          await clearFlow(env.DB, userId, platform);
          toastText = fa.toastSavedField(field.labelFa, displayValue(field, confirmFlow.context.value));
          await editOrSend(client, chatId, messageId, await profilePanel(env, chatId, userId));
          await answer();
          return;
        }
      }
    }
    if (parsed.kind === "recoverBack") {
      await saveFlow(env.DB, userId, platform, { flow: FLOW_RECOVERY, step: "await_old", context: {} });
      await editOrSend(client, chatId, messageId, {
        text: fa.recoverAskOld,
        keyboard: [[{ label: fa.back, callbackData: cb.advanced }]],
      });
      await answer();
      return;
    }
    if (parsed.kind === "profileChoice") {
      const field = FIELD_BY_KEY.get(parsed.key);
      if (field?.options?.some((o) => o.value === parsed.value)) {
        await updateProfileField(env.DB, userId, parsed.key, parsed.value);
        toastText = fa.toastSavedField(field.labelFa, displayValue(field, parsed.value));
        await editOrSend(client, chatId, messageId, await profilePanel(env, chatId, userId));
        await answer();
        return;
      }
    }
    if (parsed.kind === "linkAccount") {
      await editOrSend(client, chatId, messageId, await startLink(env, chatId, userId, platform));
      await answer();
      return;
    }
    if (parsed.kind === "recover") {
      await saveFlow(env.DB, userId, platform, { flow: FLOW_RECOVERY, step: "await_old", context: {} });
      await editOrSend(client, chatId, messageId, {
        text: fa.recoverAskOld,
        keyboard: [[{ label: fa.back, callbackData: cb.advanced }]],
      });
      await answer();
      return;
    }
    if (parsed.kind === "ticketResolve") {
      const ownerUserId = env.OWNER_TELEGRAM_ID ? await findUserId(env.DB, "telegram", env.OWNER_TELEGRAM_ID) : null;
      if (!ownerUserId || userId !== ownerUserId) {
        await editOrSend(client, chatId, messageId, { text: fa.onlyOwner, keyboard: advancedKeyboard() });
        await answer();
        return;
      }
      const ticket = await getTicket(env.DB, parsed.ticketId);
      if (!ticket) {
        await editOrSend(client, chatId, messageId, { text: fa.ticketFail("درخواست یافت نشد."), keyboard: advancedKeyboard() });
        await answer();
        return;
      }
      const result = parsed.decision === "approve"
        ? await approveTicketMove(env.DB, ticket.id, async (tk) =>
            /^\d+$/.test(tk.oldIdentifier)
              ? findUserId(env.DB, tk.platform, tk.oldIdentifier)
              : findUserIdByUsername(env.DB, tk.platform, tk.oldIdentifier),
          )
        : await rejectTicket(env.DB, ticket.id);
      await editOrSend(client, chatId, messageId, {
        text: result.ok ? (parsed.decision === "approve" ? fa.ticketApprovedOwner : fa.ticketRejectedOwner) : fa.ticketFail(result.ok ? "" : result.error),
        html: result.ok ? (parsed.decision === "approve" ? fa.ticketApprovedOwner : fa.ticketRejectedOwner) : fa.ticketFail(result.ok ? "" : result.error),
        keyboard: advancedKeyboard(),
      });
      // Report the outcome to the requester on THEIR platform.
      const requesterClient = makeClient(env, ticket.platform as Platform);
      if (requesterClient) {
        await requesterClient.sendMessage({ chatId: ticket.chatId, text: fa.ticketResolvedUser(result.ok && parsed.decision === "approve"), keyboard: mainMenuKeyboard() });
      }
      await answer();
      return;
    }
    if (parsed.kind === "advanced") {
      await editOrSend(client, chatId, messageId, await advancedPanel(env, chatId, userId));
      await answer();
      return;
    }
    if (parsed.kind === "confirmUnlink") {
      await unlinkAccount(env.DB, userId, platform);
      await editOrSend(client, chatId, messageId, await advancedPanel(env, chatId, userId));
      await answer();
      return;
    }
    if (parsed.kind === "confirmDelete") {
      await deleteUserData(env.DB, userId);
      await editOrSend(client, chatId, messageId, { text: fa.deleted, html: fa.deleted, keyboard: mainMenuKeyboard() });
      await answer();
      return;
    }
    if (parsed.kind === "info") {
      await editOrSend(client, chatId, messageId, await profilePanel(env, chatId, userId));
      await answer();
      return;
    }

    for (const out of handleCallback(incoming)) {
      await editOrSend(client, chatId, messageId, { text: out.text, keyboard: out.keyboard, html: out.html });
    }
    await answer();
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      return json({ ok: true, bot: env.BOT_USERNAME ?? "KhuEventsBot", phase: 2 });
    }

    const tg = request.method === "POST" && url.pathname === "/webhook/telegram";
    const bale = request.method === "POST" && (url.pathname === "/webhook/bale" || url.pathname.startsWith("/webhook/bale/"));
    if (tg || bale) {
      if (tg && env.TELEGRAM_WEBHOOK_SECRET) {
        const secret = request.headers.get("x-telegram-bot-api-secret-token");
        if (secret !== env.TELEGRAM_WEBHOOK_SECRET) return json({ error: "forbidden" }, 403);
      }
      if (bale) {
        // Bale has no secret-token header: the secret travels in the URL path.
        if (!env.BALE_BOT_TOKEN) return json({ error: "bale not configured" }, 500);
        if (env.BALE_WEBHOOK_SECRET && url.pathname !== `/webhook/bale/${env.BALE_WEBHOOK_SECRET}`) {
          return json({ error: "forbidden" }, 403);
        }
      }
      const platform: Platform = bale ? "bale" : "telegram";
      let update: TelegramUpdate;
      try {
        update = (await request.json()) as TelegramUpdate;
      } catch {
        return json({ error: "bad json" }, 400);
      }
      if (typeof update.update_id !== "number") return json({ error: "bad update" }, 400);

      // Dedup before any side effect (PLAN §19) — duplicates get 200, no reprocessing.
      if (!(await claimUpdate(env.DB, platform, update.update_id))) {
        return json({ ok: true, duplicate: true });
      }
      try {
        await handleUpdate(env, platform, update);
      } catch (err) {
        // Log and still ack 200: a 500 makes the platform retry, amplifying errors.
        console.error(`${platform} update failed`, update.update_id, err);
      }
      return json({ ok: true });
    }

    return json({ error: "not found" }, 404);
  },
};
