import type { Env } from "./env";
import { claimUpdate, ensureUser, findUserId, findUserIdByUsername, getLinkedAccounts, getPlatformUid } from "./db/users";
import { getProfile, updateProfileField } from "./db/profile";
import { getFlow, saveFlow, clearFlow } from "./db/flow";
import { createLinkCode, consumeLinkCode, unlinkAccount, deleteUserData } from "./db/link";
import { createTicket, getTicket, approveTicketMove, rejectTicket } from "./db/tickets";
import { TelegramClient, mainMenuKeyboard, type BotClient, type TelegramUpdate } from "./platforms/telegram/client";
import { BaleClient } from "./platforms/bale/client";
import { handleCallback, handleMessage, profileViewText, profileViewHtml, profileMenuKeyboard, advancedKeyboard, fieldGridKeyboard, createHubKeyboard, formsKeyboard, fieldTypeKeyboard, formHomeKeyboard, profileFieldPickerKeyboard, FLOW_PROFILE, FLOW_RECOVERY, FLOW_FORM_BUILDER, FLOW_EVENT_BUILDER, FLOW_ORG_BUILDER, FLOW_DISCOVERY, FORM_FIELD_TYPES, eventHomeKeyboard, tagFilterKeyboard, eventOrgsKeyboard, orgHomeKeyboard } from "./core/handlers";
import { jalaliToIso, isoToJalali, isPublishable } from "./core/events";
import { createEvent, getEventWithAssociations, listEventsByCreator, listOrganizations, listOrganizationsForUser, listTags, listPendingApprovals, setEventOrganization, updateEvent, publishEvent, unpublishEvent, cancelEvent, setEventHidden, decideAssociation, createOrganization, addOrganizationMember, searchDiscoverableEvents, type StoredEventWithAssociations } from "./db/events";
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

function escHtml(s: string): string { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

function eventDateText(iso: string): string {
  const j = isoToJalali(iso);
  if (!j) return iso;
  const months = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${toPersianDigits(String(j.day))} ${months[j.month - 1]} ${toPersianDigits(String(j.year))} ${toPersianDigits(pad(d.getUTCHours()))}:${toPersianDigits(pad(d.getUTCMinutes()))}`;
}

function eventSummaryText(e: StoredEventWithAssociations): string {
  const lines = [
    `📌 ${e.title}`,
    `🗓️ شروع: ${eventDateText(e.startsAt)}`,
    `🗓️ پایان: ${eventDateText(e.endsAt)}`,
    e.location ? `📍 ${e.location}` : null,
    e.description ? `\n${e.description}` : null,
    e.tags.length ? `\n🏷️ ${e.tags.join("، ")}` : null,
    `\n👥 ظرفیت: ${e.capacityMode === "fixed" ? toPersianDigits(String(e.capacity ?? 0)) : fa.capacityUnlimited}`,
    e.supportContact ? `📞 پشتیبانی: ${e.supportContact}` : null,
  ].filter(Boolean);
  return lines.join("\n");
}

function eventSummaryHtml(e: StoredEventWithAssociations): string {
  return `<h3>📌 ${escHtml(e.title)}</h3><p>🗓️ شروع: ${escHtml(eventDateText(e.startsAt))}</p><p>🗓️ پایان: ${escHtml(eventDateText(e.endsAt))}</p>${e.location ? `<p>📍 ${escHtml(e.location)}</p>` : ""}${e.description ? `<p>${escHtml(e.description)}</p>` : ""}${e.tags.length ? `<p>🏷️ ${escHtml(e.tags.join("، "))}</p>` : ""}<p>👥 ظرفیت: ${e.capacityMode === "fixed" ? toPersianDigits(String(e.capacity ?? 0)) : fa.capacityUnlimited}</p>${e.supportContact ? `<p>📞 پشتیبانی: ${escHtml(e.supportContact)}</p>` : ""}`;
}

async function eventHomePanel(env: Env, chatId: string, userId: string, eventId: string): Promise<OutgoingMessage | null> {
  const e = await getEventWithAssociations(env.DB, eventId);
  if (!e || e.creatorUserId !== userId) return null;
  const status = e.isHidden ? fa.statusHidden : e.status === "published" ? fa.statusPublished : e.status === "cancelled" ? fa.statusCancelled : fa.statusDraft;
  const approvals = e.associations.map((a) => `${a.approvalStatus === "approved" ? fa.approvalApproved : a.approvalStatus === "rejected" ? fa.approvalRejected : fa.approvalPending}`).join("، ");
  return {
    chatId,
    text: fa.crumbLine(fa.crumbEvents, `${eventSummaryText(e)}\n\nوضعیت: ${status}${approvals ? `\nسازمان‌ها: ${approvals}` : ""}\n\nبارگذاری فرم: ${e.formId ? "✅" : fa.eventFormEmpty}`),
    html: fa.crumbLineHtml(fa.crumbEvents, `${eventSummaryHtml(e)}<p>وضعیت: ${status}</p>`),
    keyboard: eventHomeKeyboard(eventId),
  };
}

async function eventDetailPanel(env: Env, chatId: string, eventId: string): Promise<OutgoingMessage | null> {
  const e = await getEventWithAssociations(env.DB, eventId);
  if (!e) return null;
  return {
    chatId,
    text: fa.crumbLine(fa.crumbFind, eventSummaryText(e)),
    html: fa.crumbLineHtml(fa.crumbFind, eventSummaryHtml(e)),
    keyboard: [[{ label: fa.eventDetailRegister, callbackData: `${cb.eventEdit}:form:${eventId}` }], [{ label: fa.back, callbackData: cb.find }]],
  };
}

async function myEventsPanel(env: Env, chatId: string, userId: string): Promise<OutgoingMessage> {
  const events = await listEventsByCreator(env.DB, userId);
  const rows = events.map((e) => [{ label: `${e.title} — ${e.isHidden ? fa.statusHidden : e.status === "published" ? fa.statusPublished : e.status === "cancelled" ? fa.statusCancelled : fa.statusDraft}`, callbackData: `${cb.eventHome}:${e.id}` }]);
  rows.push([{ label: fa.createEvent, callbackData: cb.eventCreate }]);
  rows.push([{ label: fa.back, callbackData: cb.create }]);
  return { chatId, text: fa.crumbLine(fa.crumbEvents, events.length ? fa.myEvents : fa.eventsEmpty), html: fa.crumbLineHtml(fa.crumbEvents, events.length ? `<h3>🎪 ${fa.myEvents}</h3>` : `<h3>🎪 ${fa.myEvents}</h3><p>${fa.eventsEmpty}</p>`), keyboard: rows };
}

async function discoveryPanel(env: Env, chatId: string, selectedTags: string[]): Promise<OutgoingMessage> {
  const found = await searchDiscoverableEvents(env.DB, selectedTags);
  const rows: OutgoingMessage["keyboard"] = found.map((e) => [{ label: `${e.title} — ${eventDateText(e.startsAt)}`, callbackData: `${cb.eventDetail}:${e.id}` }]);
  rows.push([{ label: fa.back, callbackData: cb.menu }]);
  return {
    chatId,
    text: fa.crumbLine(fa.crumbFind, found.length ? fa.findTitle : fa.findEmpty),
    html: fa.crumbLineHtml(fa.crumbFind, found.length ? `<h3>🔍 ${fa.findTitle}</h3>` : `<h3>🔍 ${fa.findTitle}</h3><p>${fa.findEmpty}</p>`),
    keyboard: rows,
  };
}

async function tagPanel(env: Env, chatId: string, selectedTags: string[]): Promise<OutgoingMessage> {
  const allTags = await listTags(env.DB);
  return { chatId, text: fa.crumbLine(fa.crumbFind, `${fa.findTagsTitle}\n${selectedTags.length ? selectedTags.join("، ") : "—"}`), html: fa.crumbLineHtml(fa.crumbFind, `<h3>🔍 ${fa.findTagsTitle}</h3>`), keyboard: tagFilterKeyboard(allTags, selectedTags) };
}

async function orgsPanel(env: Env, chatId: string, userId: string): Promise<OutgoingMessage> {
  const orgs = await listOrganizationsForUser(env.DB, userId);
  const rows = orgs.map((o) => [{ label: `${o.name} — ${o.role === "admin" ? fa.orgRoleAdmin : fa.orgRoleRep}`, callbackData: `${cb.orgHome}:${o.id}` }]);
  rows.push([{ label: fa.orgCreate, callbackData: cb.orgCreate }]);
  rows.push([{ label: fa.back, callbackData: cb.create }]);
  return { chatId, text: fa.crumbLine(fa.crumbCreate, orgs.length ? fa.myOrgs : fa.orgEmpty), html: fa.crumbLineHtml(fa.crumbCreate, orgs.length ? `<h3>🏢 ${fa.myOrgs}</h3>` : `<h3>🏢 ${fa.myOrgs}</h3><p>${fa.orgEmpty}</p>`), keyboard: rows };
}

async function orgHomePanel(env: Env, chatId: string, orgId: string): Promise<OutgoingMessage | null> {
  const orgs = await listOrganizations(env.DB);
  const org = orgs.find((o) => o.id === orgId);
  if (!org) return null;
  const pending = await listPendingApprovals(env.DB, orgId);
  const rows: OutgoingMessage["keyboard"] = pending.map((e) => [{ label: `⏳ ${e.title}`, callbackData: `${cb.eventDetail}:${e.id}` }]);
  if (pending.length) {
    for (const e of pending) {
      rows.push([{ label: fa.orgApprove, callbackData: `${cb.orgApprove}:${e.id}:${orgId}`, style: "success" as const }, { label: fa.orgReject, callbackData: `${cb.orgReject}:${e.id}:${orgId}`, style: "danger" as const }]);
    }
  }
  rows.push([{ label: fa.back, callbackData: cb.create }]);
  return { chatId, text: fa.crumbLine(fa.crumbCreate, pending.length ? `${fa.orgPendingTitle} (${toPersianDigits(String(pending.length))})` : fa.orgPendingEmpty), html: fa.crumbLineHtml(fa.crumbCreate, pending.length ? `<h3>🏢 ${escHtml(org.name)}</h3><p>${fa.orgPendingTitle}</p>` : `<h3>🏢 ${escHtml(org.name)}</h3><p>${fa.orgPendingEmpty}</p>`), keyboard: rows };
}

async function eventOrgsPanel(env: Env, chatId: string, userId: string, eventId: string): Promise<OutgoingMessage | null> {
  const event = await getEventWithAssociations(env.DB, eventId);
  if (!event || event.creatorUserId !== userId) return null;
  const orgs = await listOrganizations(env.DB);
  const linked = event.associations.map((a) => a.organizationId);
  const pending = event.associations.filter((a) => a.approvalStatus === "pending").length;
  return {
    chatId,
    text: fa.crumbLine(fa.crumbEvents, `${fa.eventOrgsTitle}\n${fa.eventOrgsHint}${pending ? `\n${fa.eventOrgPending(pending)}` : ""}`),
    html: fa.crumbLineHtml(fa.crumbEvents, `<h3>🏢 ${fa.eventOrgsTitle}</h3><p>${fa.eventOrgsHint}</p>`),
    keyboard: eventOrgsKeyboard(eventId, orgs, linked),
  };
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

  if (flow.step === "await_event_title") {
    if (text.length < 2 || text.length > 120) {
      await client.sendMessage({ chatId: incoming.chatId, text: "عنوان فعالیت باید بین ۲ تا ۱۲۰ کاراکتر باشد." });
      return true;
    }
    await saveFlow(env.DB, userId, incoming.platform, { flow: FLOW_EVENT_BUILDER, step: "await_event_org", context: { title: text } });
    const orgs = await listOrganizations(env.DB);
    await client.sendMessage({
      chatId: incoming.chatId,
      text: fa.crumbLine(fa.crumbEvents, fa.eventOrgsTitle),
      html: fa.crumbLineHtml(fa.crumbEvents, `<h3>🏢 ${fa.eventOrgsTitle}</h3><p>${fa.eventOrgsHint}</p>`),
      keyboard: orgs.length ? eventOrgsKeyboard("new", orgs, []) : [[{ label: fa.back, callbackData: cb.myEvents }]],
    });
    return true;
  }

  if (flow.step === "await_event_org") {
    const title = typeof context.title === "string" ? context.title : "";
    const orgIds = Array.isArray(context.organizationIds) ? (context.organizationIds as string[]) : [];
    if (!title || !orgIds.length) {
      await client.sendMessage({ chatId: incoming.chatId, text: fa.eventNoOrgs });
      return true;
    }
    const created = await createEvent(env.DB, userId, {
      title,
      startsAt: "2027-01-01T10:00:00.000Z",
      endsAt: "2027-01-01T12:00:00.000Z",
      durationPattern: "one_day",
      capacityMode: "unlimited",
      organizationIds: orgIds,
      tags: [],
    }).catch(async (err) => {
      await client.sendMessage({ chatId: incoming.chatId, text: err instanceof Error ? err.message : String(err) });
      return null;
    });
    if (!created) return true;
    await clearFlow(env.DB, userId, incoming.platform);
    const home = await eventHomePanel(env, incoming.chatId, userId, created.id);
    await client.sendMessage({ chatId: incoming.chatId, text: `${fa.eventCreated(title)}\n\n${home?.text ?? ""}`, html: home?.html, keyboard: home?.keyboard });
    return true;
  }

  if (flow.step === "await_org_name") {
    if (text.length < 1 || text.length > 120) {
      await client.sendMessage({ chatId: incoming.chatId, text: "نام سازمان باید بین ۱ تا ۱۲۰ کاراکتر باشد." });
      return true;
    }
    const org = await createOrganization(env.DB, text).catch(async (err) => {
      await client.sendMessage({ chatId: incoming.chatId, text: err instanceof Error ? err.message : String(err) });
      return null;
    });
    if (!org) return true;
    await addOrganizationMember(env.DB, org.id, userId, "admin");
    await clearFlow(env.DB, userId, incoming.platform);
    const panel = await orgsPanel(env, incoming.chatId, userId);
    await client.sendMessage({ chatId: incoming.chatId, text: `${fa.orgCreated(text)}\n\n${panel.text}`, html: panel.html, keyboard: panel.keyboard });
    return true;
  }

  if (flow.step === "await_event_edit") {
    const eventId = typeof context.eventId === "string" ? context.eventId : undefined;
    const which = typeof context.which === "string" ? context.which : "";
    if (!eventId || !which) return false;
    const event = await getEventWithAssociations(env.DB, eventId);
    if (!event || event.creatorUserId !== userId) return false;
    const cleared = text === "—" || text === "-";
    const patch: Parameters<typeof updateEvent>[2] = {};
    if (which === "title") {
      if (text.length < 2 || text.length > 120) { await client.sendMessage({ chatId: incoming.chatId, text: "عنوان فعالیت باید بین ۲ تا ۱۲۰ کاراکتر باشد." }); return true; }
      patch.title = text;
    } else if (which === "description") {
      patch.description = cleared ? null : text.slice(0, 2000);
    } else if (which === "location") {
      patch.location = cleared ? null : text.slice(0, 200);
    } else if (which === "starts_at" || which === "ends_at") {
      const iso = jalaliToIso(text);
      if (!iso) { await client.sendMessage({ chatId: incoming.chatId, text: "تاریخ شمسی معتبر بنویسید (مثلاً ۱۴۰۵/۰۹/۲۵ ۱۰:۰۰)." }); return true; }
      patch[which === "starts_at" ? "startsAt" : "endsAt"] = iso;
    } else if (which === "capacity") {
      const digits = text.replace(/[۰-۹٠-٩]/g, (ch) => String(ch.charCodeAt(0) - (ch.charCodeAt(0) >= 0x06f0 ? 0x06f0 : 0x0660)));
      if (text === "نامحدود" || cleared) { patch.capacityMode = "unlimited"; patch.capacity = null; }
      else if (/^\d+$/.test(digits) && Number(digits) > 0) { patch.capacityMode = "fixed"; patch.capacity = Number(digits); }
      else { await client.sendMessage({ chatId: incoming.chatId, text: fa.eventAskCapacity }); return true; }
    } else if (which === "tags") {
      patch.tags = cleared ? [] : text.split(/[,،]/).map((t) => t.trim()).filter(Boolean).slice(0, 10);
    } else if (which === "support") {
      if (!cleared && !/^@[A-Za-z0-9_]{5,32}$/.test(text)) { await client.sendMessage({ chatId: incoming.chatId, text: "آیدی باید به شکل @username باشد." }); return true; }
      patch.supportContact = cleared ? null : text;
    } else {
      return false;
    }
    await updateEvent(env.DB, eventId, patch, userId).catch(async (err) => {
      await client.sendMessage({ chatId: incoming.chatId, text: err instanceof Error ? err.message : String(err) });
    });
    await clearFlow(env.DB, userId, incoming.platform);
    const home = await eventHomePanel(env, incoming.chatId, userId, eventId);
    await client.sendMessage({ chatId: incoming.chatId, text: fa.eventSaved, html: home?.html, keyboard: home?.keyboard });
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

async function advanceEventBuilder(
  env: Env,
  client: BotClient,
  incoming: IncomingMessage,
  userId: string,
  flow: { flow: string; step: string; context: Record<string, unknown> },
): Promise<boolean> {
  // Event/org steps live inside advanceFormBuilder (single free-text dispatcher).
  return advanceFormBuilder(env, client, incoming, userId, flow);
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
    if ((flow?.flow === FLOW_EVENT_BUILDER || flow?.flow === FLOW_ORG_BUILDER || flow?.flow === FLOW_DISCOVERY) && !text.startsWith("/")) {
      if (await advanceEventBuilder(env, client, incoming, userId, flow)) return;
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
    if (parsed.kind === "find") {
      await saveFlow(env.DB, userId, platform, { flow: FLOW_DISCOVERY, step: "browse", context: { selectedTags: [] } });
      await editOrSend(client, chatId, messageId, await discoveryPanel(env, chatId, []));
      await answer();
      return;
    }
    if (parsed.kind === "myEvents") {
      await editOrSend(client, chatId, messageId, await myEventsPanel(env, chatId, userId));
      await answer();
      return;
    }
    if (parsed.kind === "eventCreate") {
      await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "await_event_title", context: {} });
      await editOrSend(client, chatId, messageId, {
        text: fa.crumbLine(fa.crumbEvents, fa.eventAskTitle),
        html: fa.crumbLineHtml(fa.crumbEvents, `<h3>➕ ${fa.eventAskTitle}</h3>`),
        keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]],
      });
      await answer();
      return;
    }
    if (parsed.kind === "orgCreate") {
      await saveFlow(env.DB, userId, platform, { flow: FLOW_ORG_BUILDER, step: "await_org_name", context: {} });
      await editOrSend(client, chatId, messageId, {
        text: fa.crumbLine(fa.crumbCreate, fa.orgAskName),
        html: fa.crumbLineHtml(fa.crumbCreate, `<h3>🏢 ${fa.orgAskName}</h3>`),
        keyboard: [[{ label: fa.back, callbackData: cb.myOrgs }]],
      });
      await answer();
      return;
    }
    if (parsed.kind === "myOrgs") {
      await editOrSend(client, chatId, messageId, await orgsPanel(env, chatId, userId));
      await answer();
      return;
    }
    if (parsed.kind === "orgHome") {
      const panel = await orgHomePanel(env, chatId, parsed.orgId);
      if (!panel) {
        await editOrSend(client, chatId, messageId, { text: fa.orgEmpty, keyboard: [[{ label: fa.back, callbackData: cb.create }]] });
      } else {
        await editOrSend(client, chatId, messageId, panel);
      }
      await answer();
      return;
    }
    if (parsed.kind === "orgApprove" || parsed.kind === "orgReject") {
      await decideAssociation(env.DB, parsed.eventId, parsed.orgId, parsed.kind === "orgApprove" ? "approved" : "rejected", userId).catch(async (err) => {
        await editOrSend(client, chatId, messageId, { text: err instanceof Error ? err.message : String(err), keyboard: [[{ label: fa.back, callbackData: cb.create }]] });
      });
      const panel = await orgHomePanel(env, chatId, parsed.orgId);
      if (panel) await editOrSend(client, chatId, messageId, { text: fa.orgDecided, keyboard: [[{ label: fa.back, callbackData: cb.create }]] });
      await answer();
      return;
    }
    if (parsed.kind === "eventHome" || parsed.kind === "eventDetail" || parsed.kind === "eventOrgs") {
      if (parsed.kind === "eventHome") {
        const panel = await eventHomePanel(env, chatId, userId, parsed.eventId);
        if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.eventNoOrgs, keyboard: [[{ label: fa.back, callbackData: cb.create }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      } else if (parsed.kind === "eventDetail") {
        const panel = await eventDetailPanel(env, chatId, parsed.eventId);
        if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.findEmpty, keyboard: [[{ label: fa.back, callbackData: cb.find }]] }); } else {
          const flow = await getFlow(env.DB, userId, platform);
          const isOrg = flow?.flow === FLOW_ORG_BUILDER || flow?.flow === FLOW_DISCOVERY;
          if (isOrg && panel.keyboard) {
            panel.keyboard = [[{ label: fa.back, callbackData: cb.create }]];
          }
          await editOrSend(client, chatId, messageId, panel);
        }
      } else {
        const panel = await eventOrgsPanel(env, chatId, userId, parsed.eventId);
        if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.eventNoOrgs, keyboard: [[{ label: fa.back, callbackData: cb.create }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      }
      await answer();
      return;
    }
    if (parsed.kind === "eventEdit") {
      const event = await getEventWithAssociations(env.DB, parsed.eventId);
      if (!event || event.creatorUserId !== userId) {
        await editOrSend(client, chatId, messageId, { text: fa.eventNoOrgs, keyboard: [[{ label: fa.back, callbackData: cb.create }]] });
      } else if (parsed.which === "form") {
        await editOrSend(client, chatId, messageId, { text: fa.eventFormEmpty, keyboard: [[{ label: fa.back, callbackData: `${cb.eventHome}:${parsed.eventId}` }]] });
      } else {
        const prompt = parsed.which === "title" ? fa.eventAskTitle : parsed.which === "description" ? fa.eventAskDesc : parsed.which === "location" ? fa.eventAskLocation : parsed.which === "starts_at" ? fa.eventAskStart : parsed.which === "ends_at" ? fa.eventAskEnd : parsed.which === "capacity" ? fa.eventAskCapacity : parsed.which === "tags" ? fa.eventAskTags : fa.eventAskSupport;
        await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "await_event_edit", context: { eventId: parsed.eventId, which: parsed.which } });
        await editOrSend(client, chatId, messageId, { text: fa.crumbLine(fa.crumbEvents, prompt), html: fa.crumbLineHtml(fa.crumbEvents, `<h3>✏️ ${prompt}</h3>`), keyboard: [[{ label: fa.back, callbackData: `${cb.eventHome}:${parsed.eventId}` }]] });
      }
      await answer();
      return;
    }
    if (parsed.kind === "eventOrgToggle") {
      const flow = await getFlow(env.DB, userId, platform);
      if (flow?.flow === FLOW_EVENT_BUILDER && flow.step === "await_event_org") {
        const cur = Array.isArray(flow.context.organizationIds) ? [...(flow.context.organizationIds as string[])] : [];
        const next = cur.includes(parsed.orgId) ? cur.filter((x) => x !== parsed.orgId) : [...cur, parsed.orgId];
        await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "await_event_org", context: { title: flow.context.title, organizationIds: next } });
        const orgs = await listOrganizations(env.DB);
        await editOrSend(client, chatId, messageId, {
          text: fa.crumbLine(fa.crumbEvents, fa.eventOrgsTitle),
          html: fa.crumbLineHtml(fa.crumbEvents, `<h3>🏢 ${fa.eventOrgsTitle}</h3><p>${fa.eventOrgsHint}</p>`),
          keyboard: orgs.length ? eventOrgsKeyboard("new", orgs, next) : [[{ label: fa.back, callbackData: cb.myEvents }]],
        });
        await answer();
        return;
      }
      const event = await getEventWithAssociations(env.DB, parsed.eventId);
      if (event && event.creatorUserId === userId) {
        const linked = event.associations.some((a) => a.organizationId === parsed.orgId);
        const nextAssocs = await setEventOrganization(env.DB, parsed.eventId, parsed.orgId, !linked);
        if (!nextAssocs.length) {
          await editOrSend(client, chatId, messageId, { text: fa.eventNoOrgs });
        }
        const panel = await eventOrgsPanel(env, chatId, userId, parsed.eventId);
        if (panel) await editOrSend(client, chatId, messageId, panel);
      }
      await answer();
      return;
    }
    if (parsed.kind === "eventPublish") {
      const result = await publishEvent(env.DB, parsed.eventId, userId).catch(async (err) => {
        await editOrSend(client, chatId, messageId, { text: fa.eventPublishBlocked(err instanceof Error ? err.message : String(err)) });
        return null;
      });
      if (result) {
        const panel = await eventHomePanel(env, chatId, userId, parsed.eventId);
        if (panel) await editOrSend(client, chatId, messageId, { text: fa.eventPublished, keyboard: panel.keyboard });
      }
      await answer();
      return;
    }
    if (parsed.kind === "eventUnpublish") {
      const event = await getEventWithAssociations(env.DB, parsed.eventId);
      if (event && event.creatorUserId === userId) {
        await unpublishEvent(env.DB, parsed.eventId, userId).catch(async (err) => {
          await editOrSend(client, chatId, messageId, { text: err instanceof Error ? err.message : String(err) });
        });
        const panel = await eventHomePanel(env, chatId, userId, parsed.eventId);
        if (panel) await editOrSend(client, chatId, messageId, { text: fa.eventUnpublished, keyboard: panel.keyboard });
      }
      await answer();
      return;
    }
    if (parsed.kind === "eventCancelConfirm") {
      const result = await cancelEvent(env.DB, parsed.eventId, userId).catch(async (err) => {
        await editOrSend(client, chatId, messageId, { text: err instanceof Error ? err.message : String(err) });
        return null;
      });
      if (result) {
        const panel = await eventHomePanel(env, chatId, userId, parsed.eventId);
        if (panel) await editOrSend(client, chatId, messageId, { text: fa.eventCancelled, keyboard: panel.keyboard });
      }
      await answer();
      return;
    }
    if (parsed.kind === "eventHide" || parsed.kind === "eventRestore") {
      const hidden = parsed.kind === "eventHide";
      await setEventHidden(env.DB, parsed.eventId, userId, hidden).catch(() => undefined);
      const panel = await eventHomePanel(env, chatId, userId, parsed.eventId);
      if (panel) await editOrSend(client, chatId, messageId, panel);
      await answer();
      return;
    }
    if (parsed.kind === "tagToggle") {
      const flow = await getFlow(env.DB, userId, platform);
      const cur = flow?.flow === FLOW_DISCOVERY && Array.isArray(flow.context.selectedTags) ? [...(flow.context.selectedTags as string[])] : [];
      const next = cur.includes(parsed.slug) ? cur.filter((x) => x !== parsed.slug) : [...cur, parsed.slug];
      await saveFlow(env.DB, userId, platform, { flow: FLOW_DISCOVERY, step: "browse", context: { selectedTags: next } });
      await editOrSend(client, chatId, messageId, await tagPanel(env, chatId, next));
      await answer();
      return;
    }
    if (parsed.kind === "findClearTags") {
      await saveFlow(env.DB, userId, platform, { flow: FLOW_DISCOVERY, step: "browse", context: { selectedTags: [] } });
      await editOrSend(client, chatId, messageId, await tagPanel(env, chatId, []));
      await answer();
      return;
    }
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
