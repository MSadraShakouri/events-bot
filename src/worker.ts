import type { Env } from "./env";
import { claimUpdate, ensureUser, findUserByIdentifier, findUserId, findUserIdByUsername, getLinkedAccounts, getPlatformUid } from "./db/users";
import { getProfile, updateProfileField } from "./db/profile";
import { getFlow, saveFlow, clearFlow } from "./db/flow";
import { createLinkCode, consumeLinkCode, unlinkAccount } from "./db/link";
import { createTicket, getTicket, approveTicketMove, rejectTicket } from "./db/tickets";
import { TelegramClient, mainMenuKeyboard, type BotClient, type TelegramUpdate } from "./platforms/telegram/client";
import { BaleClient } from "./platforms/bale/client";
import { handleCallback, handleMessage, profileViewText, profileViewHtml, profileMenuKeyboard, advancedKeyboard, fieldGridKeyboard, formsKeyboard, fieldTypeKeyboard, formHomeKeyboard, profileFieldPickerKeyboard, FLOW_PROFILE, FLOW_RECOVERY, FLOW_FORM_BUILDER, FLOW_EVENT_BUILDER, FLOW_ORG_BUILDER, FLOW_DISCOVERY, FLOW_REGISTRATION, FLOW_FEEDBACK, FORM_FIELD_TYPES, eventHomeKeyboard, eventFormsKeyboard, tagFilterKeyboard, eventOrgsKeyboard } from "./core/handlers";
import { isFinishedOrArchived, jalaliToIso, isoToJalali, jalaliPartsNeedConfirmation, normalizeSupportContact, parseJalaliDateTime } from "./core/events";
import { createEvent, getEventWithAssociations, getOrganizationRole, listEventsForUser, listOrganizations, listOrganizationsForUser, listPublishedEventsByOrganization, listTags, listPendingApprovals, setEventOrganization, updateEvent, publishEvent, unpublishEvent, cancelEvent, setEventHidden, decideAssociation, createOrganization, addOrganizationMember, searchDiscoverableEvents, updatePaymentPlacement, isEventOperator, listEventCoOrganizers, addEventCoOrganizer, removeEventCoOrganizer, listEventFaqs, addEventFaq, deleteEventFaq, listOrganizationMembers, addOrganizationMemberByActor, removeOrganizationMember, type StoredEventWithAssociations } from "./db/events";
import { FIELD_BY_KEY, ORDERED_FIELDS, displayValue, canonicalPhone, parseBirthday, toLatinDigits, toPersianDigits } from "./core/profileFields";
import { fa, cb, parseCallback } from "./platforms/telegram/texts";
import { createForm, createFormVersion, getFormWithDefinition, listFormsByCreator, listFormsByEvent, updateFormMeta } from "./db/forms";
import { deleteFormField, managedFields, moveFormField, nextStableKey, normalizeFormAnswer, validateFormAnswer, validateFormAnswers, validateFormDefinition, visibleFields, type FormDefinition, type FormFieldDefinition, type FormFieldType } from "./core/forms";
import { durationCoversKeyboard, eventDatesKeyboard, eventDurationKeyboard, fieldListKeyboard, formFieldDeleteKeyboard, formFieldKeyboard, numberedFieldLines } from "./core/handlers";
import { PLATFORM_LABEL_FA, otherPlatform, type Platform } from "./core/types";
import type { IncomingCallback, IncomingMessage, OutgoingMessage } from "./core/types";
import { evaluateEligibility, type AppStatus } from "./core/applications";
import { getApplication, getOrCreateDraft, getApplicationById, listApplicationsForUser, listApplicationsByEvent, listReviewQueue, saveAnswer, saveReusedAnswer, submitApplication, decideApplication, promoteWaitlisted, withdrawApplication, cancelOwnApplication, addCriterion, listCriteria, removeCriterion, eventSeatInfo, listDueMessages, markMessageSent, scheduleMessage, createRepApplication, listRepApplications, decideRepApplication, getPayment, submitReceipt, verifyPayment, getRefund, createRefundIfNeeded, advanceRefund, getAttendance, markAttendance, getCommConfig, updateCommConfig, listAttendedUserIds, createAnnouncement, getFeedback, saveFeedback, recordApplicationFile, listApplicationFiles, getProfileForCriteria, type StoredApplication } from "./db/applications";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * Operator check (§16.6): creator or co-organizer of the event. Forms defer
 * to their event; a form's own creator always operates it (covers forms
 * created by the event creator before co-organizers existed).
 */
async function canOperateForm(env: Env, form: { creatorUserId: string; eventId?: string | null }, userId: string): Promise<boolean> {
  if (form.creatorUserId === userId) return true;
  if (!form.eventId) return false;
  const event = await getEventWithAssociations(env.DB, form.eventId);
  return !!event && isEventOperator(env.DB, event, userId);
}

async function eventOperatorPanelGate(env: Env, eventId: string, userId: string): Promise<StoredEventWithAssociations | null> {
  const event = await getEventWithAssociations(env.DB, eventId);
  if (!event || !(await isEventOperator(env.DB, event, userId))) return null;
  return event;
}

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
  const keyboard = profileMenuKeyboard() ?? [];
  if (env.OWNER_TELEGRAM_ID && userId === env.OWNER_TELEGRAM_ID) {
    keyboard.splice(1, 0, [{ label: fa.ownerPanel, callbackData: cb.ownerPanel }]);
  }
  return {
    chatId,
    text: fa.crumbLine(fa.crumbInfo, profileViewText(profile)),
    html: fa.crumbLineHtml(fa.crumbInfo, profileViewHtml(profile)),
    keyboard,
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
  // Legacy only (old messages): forms are created inside events now.
  const forms = await listFormsByCreator(env.DB, userId);
  const rows = forms.map((form) => [{ label: `${form.title} — نسخه ${form.currentVersion}`, callbackData: `${cb.formHome}:${form.id}` }]);
  rows.push([{ label: fa.myEvents, callbackData: cb.myEvents }]);
  rows.push([{ label: fa.back, callbackData: cb.myEvents }]);
  return {
    chatId,
    text: forms.length ? fa.crumbLine(fa.crumbForms, fa.myForms) : fa.crumbLine(fa.crumbForms, fa.formsEmpty),
    html: fa.crumbLineHtml(fa.crumbForms, forms.length ? `<h3>📋 فرم‌های من</h3>` : `<h3>📋 فرم‌های من</h3><p>${fa.formsEmpty}</p>`),
    keyboard: rows,
  };
}

async function formHomePanel(env: Env, chatId: string, userId: string, formId: string): Promise<OutgoingMessage | null> {
  const form = await getFormWithDefinition(env.DB, formId);
  if (!form || !(await canOperateForm(env, form, userId))) return null;
  return {
    chatId,
    text: fa.crumbLine(fa.crumbForms, `${fa.formHome}: ${form.title}`),
    html: fa.crumbLineHtml(fa.crumbForms, `<h3>📝 ${form.title}</h3><p>${fa.formFieldsReady}</p>`),
    keyboard: formHomeKeyboard(formId, form.eventId, { hasIntro: !!form.description, hasOutro: !!form.outro }),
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
  if (!form || !(await canOperateForm(env, form, userId))) return null;
  const fields = managedFields(form.definition.fields);
  return {
    chatId,
    text: fa.crumbLine(fa.crumbForms, fields.length ? fa.formFieldsList : fa.formFieldsEmpty),
    html: fa.crumbLineHtml(fa.crumbForms, fields.length ? `<h3>${fa.formFieldsList}</h3>` : `<h3>${fa.formFieldsList}</h3><p>${fa.formFieldsEmpty}</p>`),
    keyboard: fieldListKeyboard(formId, form.definition.fields),
  };
}

async function formFieldPanel(env: Env, chatId: string, userId: string, formId: string, stableKey: string, notice?: string): Promise<OutgoingMessage | null> {
  const form = await getFormWithDefinition(env.DB, formId);
  if (!form || !(await canOperateForm(env, form, userId))) return null;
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

function eventDateText(iso: string | null): string {
  if (!iso) return "";
  const j = isoToJalali(iso);
  if (!j) return iso;
  const months = ["فروردین", "اردیبهشت", "خرداد", "تیر", "مرداد", "شهریور", "مهر", "آبان", "آذر", "دی", "بهمن", "اسفند"];
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${toPersianDigits(String(j.day))} ${months[j.month - 1]} ${toPersianDigits(String(j.year))} ${toPersianDigits(pad(d.getUTCHours()))}:${toPersianDigits(pad(d.getUTCMinutes()))}`;
}

function durationText(e: StoredEventWithAssociations): string {
  if (e.durationPattern === "multi_day") return fa.durationPatternMultiDay;
  if (e.durationPattern === "recurring") {
    const s = e.durationConfig?.sessions;
    const cover = e.durationConfig?.registrationCovers === "whole_series" ? fa.durationWholeSeries : e.durationConfig?.registrationCovers === "per_session" ? fa.durationPerSession : null;
    return `${fa.durationRecurring}${s ? ` — ${toPersianDigits(String(s))} جلسه` : ""}${cover ? ` (${cover})` : ""}`;
  }
  return fa.durationPatternOneDay;
}

function eventSummaryText(e: StoredEventWithAssociations): string {
  const lines = [
    `📌 ${e.title}`,
    e.startsAt ? `🗓️ شروع: ${eventDateText(e.startsAt)}` : null,
    e.endsAt ? `🗓️ پایان: ${eventDateText(e.endsAt)}` : null,
    e.location ? `📍 ${e.location}` : null,
    e.description ? `\n${e.description}` : null,
    e.tags.length ? `\n🏷️ ${e.tags.join("، ")}` : null,
    `\n👥 ظرفیت: ${e.capacityMode === "fixed" ? toPersianDigits(String(e.capacity ?? 0)) : fa.capacityUnlimited}`,
    e.supportContact ? `📞 پشتیبانی: ${e.supportContact}` : null,
    e.registrationOpensAt ? `ثبت‌نام از: ${eventDateText(e.registrationOpensAt)}` : null,
    e.registrationClosesAt ? `ثبت‌نام تا: ${eventDateText(e.registrationClosesAt)}` : null,
    `${fa.eventEditDuration}: ${durationText(e)}`,
  ].filter(Boolean);
  return lines.join("\n");
}

function eventSummaryHtml(e: StoredEventWithAssociations): string {
  return `<h3>📌 ${escHtml(e.title)}</h3>${e.startsAt ? `<p>🗓️ شروع: ${escHtml(eventDateText(e.startsAt))}</p>` : ""}${e.endsAt ? `<p>🗓️ پایان: ${escHtml(eventDateText(e.endsAt))}</p>` : ""}${e.location ? `<p>📍 ${escHtml(e.location)}</p>` : ""}${e.description ? `<p>${escHtml(e.description)}</p>` : ""}${e.tags.length ? `<p>🏷️ ${escHtml(e.tags.join("، "))}</p>` : ""}<p>👥 ظرفیت: ${e.capacityMode === "fixed" ? toPersianDigits(String(e.capacity ?? 0)) : fa.capacityUnlimited}</p>${e.supportContact ? `<p>📞 پشتیبانی: ${escHtml(e.supportContact)}</p>` : ""}${e.registrationOpensAt ? `<p>ثبت‌نام از: ${escHtml(eventDateText(e.registrationOpensAt))}</p>` : ""}${e.registrationClosesAt ? `<p>ثبت‌نام تا: ${escHtml(eventDateText(e.registrationClosesAt))}</p>` : ""}<p>${fa.eventEditDuration}: ${escHtml(durationText(e))}</p>`;
}

async function eventHomePanel(env: Env, chatId: string, userId: string, eventId: string): Promise<OutgoingMessage | null> {
  const e = await eventOperatorPanelGate(env, eventId, userId);
  if (!e) return null;
  const status = e.isHidden ? fa.statusHidden : e.status === "published" ? fa.statusPublished : e.status === "cancelled" ? fa.statusCancelled : fa.statusDraft;
  const approvals = e.associations.map((a) => `${a.approvalStatus === "approved" ? fa.approvalApproved : a.approvalStatus === "rejected" ? fa.approvalRejected : fa.approvalPending}`).join("، ");
  const forms = await listFormsByEvent(env.DB, eventId);
  return {
    chatId,
    text: fa.crumbLine(fa.crumbEvents, `${eventSummaryText(e)}\n\nوضعیت: ${status}${approvals ? `\nسازمان‌ها: ${approvals}` : ""}\n\n📝 فرم‌ها: ${toPersianDigits(String(forms.length))}`),
    html: fa.crumbLineHtml(fa.crumbEvents, `${eventSummaryHtml(e)}<p>وضعیت: ${status}</p>`),
    keyboard: eventHomeKeyboard(eventId, {
      published: e.status === "published",
      cancelled: e.status === "cancelled",
      isCreator: e.creatorUserId === userId,
      filled: [
        "title",
        ...(e.description ? ["description"] : []),
        ...(e.location ? ["location"] : []),
        ...(e.startsAt ? ["startsAt"] : []),
        ...(e.endsAt ? ["endsAt"] : []),
        ...(e.capacityMode === "fixed" ? ["capacity"] : []),
        ...(e.tags.length ? ["tags"] : []),
        ...(e.supportContact ? ["support"] : []),
      ],
    }),
  };
}

async function eventDetailPanel(env: Env, chatId: string, eventId: string, viewerUserId?: string): Promise<OutgoingMessage | null> {
  const e = await getEventWithAssociations(env.DB, eventId);
  if (!e) return null;
  let proofText = "";
  let proofHtml = "";
  if (viewerUserId) {
    try {
      const { socialProofCount } = await import("./core/applications");
      const myApps = await listApplicationsForUser(env.DB, viewerUserId);
      const myEvents = [...new Set(myApps.filter((a) => a.status === "confirmed" || a.status === "approved").map((a) => a.eventId).filter((id) => id !== eventId))];
      if (myEvents.length > 0) {
        const map = new Map<string, Set<string>>();
        for (const mid of myEvents) {
          const apps = await listApplicationsByEvent(env.DB, mid);
          map.set(mid, new Set(apps.filter((a) => ["confirmed", "approved", "submitted"].includes(a.status)).map((a) => a.userId)));
        }
        const thisApplicants = new Set((await listApplicationsByEvent(env.DB, eventId)).map((a) => a.userId));
        const n = socialProofCount(myEvents, map, thisApplicants);
        if (n >= 2) {
          proofText = `\n\n${fa.socialProof(n)}`;
          proofHtml = `<p>${fa.socialProof(n)}</p>`;
        }
      }
    } catch { proofText = ""; proofHtml = ""; }
  }
  const faqText = e.faqs.length ? `\n\n${fa.eventFaqs}\n${e.faqs.map((f) => `❓ ${f.question}\n${f.answer}`).join("\n\n")}` : "";
  const faqHtml = e.faqs.length ? `<h3>${fa.eventFaqs}</h3>${e.faqs.map((f) => `<p><b>❓ ${escHtml(f.question)}</b></p><p>${escHtml(f.answer)}</p>`).join("")}` : "";
  return {
    chatId,
    text: fa.crumbLine(fa.crumbFind, `${eventSummaryText(e)}${faqText}${proofText}`),
    html: fa.crumbLineHtml(fa.crumbFind, `${eventSummaryHtml(e)}${faqHtml}${proofHtml}`),
    keyboard: [[{ label: fa.eventDetailRegister, callbackData: `${cb.eventRegister}:${eventId}` }], [{ label: fa.back, callbackData: cb.find }]],
  };
}

async function myEventsPanel(env: Env, chatId: string, userId: string, page = 0, archived = false): Promise<OutgoingMessage> {
  const all = await listEventsForUser(env.DB, userId);
  const filtered = all.filter((e) => isFinishedOrArchived(e) === archived);
  const perPage = 5;
  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const pageEvents = filtered.slice(safePage * perPage, safePage * perPage + perPage);
  const rows: OutgoingMessage["keyboard"] = [];
  if (!archived) rows.push([{ label: fa.createEvent, callbackData: cb.eventCreate }]);
  for (const e of pageEvents) {
    rows.push([{ label: `${e.operatorRole === "coorganizer" ? "👥 " : ""}${e.title} — ${e.isHidden ? fa.statusHidden : e.status === "published" ? fa.statusPublished : e.status === "cancelled" ? fa.statusCancelled : fa.statusDraft}`, callbackData: `${cb.eventHome}:${e.id}` }]);
  }
  if (totalPages > 1) {
    const pager: NonNullable<OutgoingMessage["keyboard"]>[number] = [];
    if (safePage > 0) pager.push({ label: fa.formPagePrev, callbackData: `${cb.myEvents}:${archived ? 1 : 0}:${safePage - 1}` });
    if (safePage < totalPages - 1) pager.push({ label: fa.formPageNext, callbackData: `${cb.myEvents}:${archived ? 1 : 0}:${safePage + 1}` });
    if (pager.length) rows.push(pager);
  }
  rows.push([archived
    ? { label: fa.showActiveEvents, callbackData: `${cb.myEvents}:0:0` }
    : { label: fa.showArchivedEvents, callbackData: `${cb.myEvents}:1:0` }]);
  rows.push([{ label: fa.back, callbackData: cb.menu }]);
  const emptyText = archived ? fa.archivedEventsEmpty : fa.eventsEmpty;
  return { chatId, text: fa.crumbLine(fa.crumbEvents, filtered.length ? fa.myEvents : emptyText), html: fa.crumbLineHtml(fa.crumbEvents, filtered.length ? `<h3>${fa.myEvents}</h3>` : `<h3>${fa.myEvents}</h3><p>${emptyText}</p>`), keyboard: rows };
}

async function discoveryPanel(env: Env, chatId: string, selectedTags: string[]): Promise<OutgoingMessage> {
  const found = await searchDiscoverableEvents(env.DB, selectedTags);
  const allTags = await listTags(env.DB);
  const rows: OutgoingMessage["keyboard"] = found.map((e) => [{ label: e.startsAt ? `${e.title} — ${eventDateText(e.startsAt)}` : e.title, callbackData: `${cb.eventDetail}:${e.id}` }]);
  if (allTags.length) rows.push([{ label: fa.findTagsButton, callbackData: cb.findTags }]);
  rows.push([{ label: fa.back, callbackData: cb.menu }]);
  return {
    chatId,
    text: fa.crumbLine(fa.crumbFind, found.length ? fa.findTitle : fa.findEmpty),
    html: fa.crumbLineHtml(fa.crumbFind, found.length ? `<h3>${fa.findTitle}</h3>` : `<h3>${fa.findTitle}</h3><p>${fa.findEmpty}</p>`),
    keyboard: rows,
  };
}

async function tagPanel(env: Env, chatId: string, selectedTags: string[]): Promise<OutgoingMessage> {
  const allTags = await listTags(env.DB);
  return { chatId, text: fa.crumbLine(fa.crumbFind, `${fa.findTagsTitle}\n${selectedTags.length ? selectedTags.join("، ") : "—"}`), html: fa.crumbLineHtml(fa.crumbFind, `<h3>🔍 ${fa.findTagsTitle}</h3>`), keyboard: tagFilterKeyboard(allTags, selectedTags) };
}

async function orgsPanel(env: Env, chatId: string, userId: string): Promise<OutgoingMessage> {
  // Creating an org lives only in the event orgs menu (when publishing needs one).
  const orgs = await listOrganizationsForUser(env.DB, userId);
  const rows = orgs.map((o) => [{ label: `${o.name} — ${o.role === "admin" ? fa.orgRoleAdmin : fa.orgRoleRep}`, callbackData: `${cb.orgHome}:${o.id}` }]);
  rows.push([{ label: fa.back, callbackData: cb.info }]);
  return { chatId, text: fa.crumbLine(fa.crumbInfo, orgs.length ? fa.myOrgs : fa.orgEmpty), html: fa.crumbLineHtml(fa.crumbInfo, orgs.length ? `<h3>${fa.myOrgs}</h3>` : `<h3>${fa.myOrgs}</h3><p>${fa.orgEmpty}</p>`), keyboard: rows };
}

async function orgHomePanel(env: Env, chatId: string, userId: string, orgId: string): Promise<OutgoingMessage | null> {
  const orgs = await listOrganizations(env.DB);
  const org = orgs.find((o) => o.id === orgId);
  if (!org) return null;
  const myRole = await getOrganizationRole(env.DB, orgId, userId);
  if (!myRole) return null;
  if (!myRole) {
    return {
      chatId,
      text: fa.crumbLine(fa.crumbInfo, `${org.name}\n\n${fa.repsApplyPanel}`),
      html: fa.crumbLineHtml(fa.crumbInfo, `<h3>🏢 ${escHtml(org.name)}</h3><p>${fa.repsApplyPanel}</p>`),
      keyboard: [
        [{ label: fa.orgRoleAdmin, callbackData: `${cb.repsApply}:${orgId}:admin` }],
        [{ label: fa.orgRoleRep, callbackData: `${cb.repsApply}:${orgId}:representative` }],
        [{ label: fa.back, callbackData: cb.myOrgs }],
      ],
    };
  }
  const pending = await listPendingApprovals(env.DB, orgId);
  const published = await listPublishedEventsByOrganization(env.DB, orgId);
  const repApps = myRole === "admin" ? await listRepApplications(env.DB, orgId) : [];
  const rows: OutgoingMessage["keyboard"] = [];
  for (const app of repApps) {
    const label = await applicantLabel(env.DB, app.requesterUserId);
    rows.push([
      { label: `📥 ${label} — ${app.targetRole === "admin" ? fa.orgRoleAdmin : fa.orgRoleRep}`, callbackData: `${cb.orgHome}:${orgId}` },
      { label: fa.repApprove, callbackData: `${cb.repApprove}:${app.id}`, style: "success" },
      { label: fa.repReject, callbackData: `${cb.repReject}:${app.id}`, style: "danger" },
    ]);
  }
  for (const e of pending) {
    rows.push([{ label: `⏳ ${e.title}`, callbackData: `${cb.eventDetail}:${e.id}` }]);
    rows.push([{ label: fa.orgApprove, callbackData: `${cb.orgApprove}:${e.id}`, style: "success" as const }, { label: fa.orgReject, callbackData: `${cb.orgReject}:${e.id}`, style: "danger" as const }]);
  }
  for (const e of published) {
    rows.push([{ label: `📌 ${e.title}`, callbackData: `${cb.eventDetail}:${e.id}` }]);
    rows.push([e.isHidden
      ? { label: fa.eventRestore, callbackData: `${cb.eventRestore}:${e.id}` }
      : { label: fa.eventHide, callbackData: `${cb.eventHide}:${e.id}` }]);
  }
  if (myRole === "admin") {
    rows.push([{ label: fa.orgMembers, callbackData: `${cb.orgMembers}:${orgId}` }]);
  }
  rows.push([{ label: fa.back, callbackData: cb.myOrgs }]);
  const body = pending.length ? `${fa.orgPendingTitle} (${toPersianDigits(String(pending.length))})` : fa.orgPendingEmpty;
  return { chatId, text: fa.crumbLine(fa.crumbInfo, `${org.name}\n\n${body}`), html: fa.crumbLineHtml(fa.crumbInfo, `<h3>🏢 ${escHtml(org.name)}</h3><p>${body}</p>`), keyboard: rows };
}

async function eventDatesPanel(env: Env, chatId: string, userId: string, eventId: string): Promise<OutgoingMessage | null> {
  const e = await eventOperatorPanelGate(env, eventId, userId);
  if (!e) return null;
  const lines = [
    `${fa.eventEditStart}: ${e.startsAt ? eventDateText(e.startsAt) : fa.noValueYet}`,
    `${fa.eventEditEnd}: ${e.endsAt ? eventDateText(e.endsAt) : fa.noValueYet}`,
    `${fa.eventEditRegStart}: ${e.registrationOpensAt ? eventDateText(e.registrationOpensAt) : fa.noValueYet}`,
    `${fa.eventEditRegEnd}: ${e.registrationClosesAt ? eventDateText(e.registrationClosesAt) : fa.noValueYet}`,
    `${fa.eventEditDuration}: ${durationText(e)}`,
  ];
  return {
    chatId,
    text: fa.crumbLine(fa.crumbEvents, lines.join("\n")),
    html: fa.crumbLineHtml(fa.crumbEvents, `<h3>🗓️ ${fa.eventEditDates}</h3>${lines.map((l) => `<p>${escHtml(l)}</p>`).join("")}`),
    keyboard: eventDatesKeyboard(eventId, { hasStart: !!e.startsAt, hasEnd: !!e.endsAt, hasRegStart: !!e.registrationOpensAt, hasRegEnd: !!e.registrationClosesAt }),
  };
}

const DATE_WHENS = ["starts_at", "ends_at", "reg_starts_at", "reg_ends_at"];

async function eventFormsPanel(env: Env, chatId: string, userId: string, eventId: string, page = 0): Promise<OutgoingMessage | null> {
  const event = await eventOperatorPanelGate(env, eventId, userId);
  if (!event) return null;
  const all = await listFormsByEvent(env.DB, eventId);
  const perPage = 5;
  const totalPages = Math.max(1, Math.ceil(all.length / perPage));
  const safePage = Math.min(Math.max(0, page), totalPages - 1);
  const pageForms = all.slice(safePage * perPage, safePage * perPage + perPage);
  return {
    chatId,
    text: fa.crumbLine(fa.crumbEvents, `${fa.eventForms}\n\n${fa.eventFormsHint}${all.length ? "" : `\n${fa.eventFormsEmpty}`}`),
    html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${fa.eventForms}</h3><p>${fa.eventFormsHint}</p>${all.length ? "" : `<p>${fa.eventFormsEmpty}</p>`}`),
    keyboard: eventFormsKeyboard(eventId, pageForms, safePage, totalPages),
  };
}

async function eventRegisterPanel(env: Env, chatId: string, userId: string, eventId: string): Promise<OutgoingMessage | null> {
  const event = await getEventWithAssociations(env.DB, eventId);
  if (!event) return null;
  const forms = await listFormsByEvent(env.DB, eventId);
  const existing = await getApplication(env.DB, eventId, userId);
  const rows: OutgoingMessage["keyboard"] = [];
  if (existing) {
    rows.push([{ label: `${STATUS_FA[existing.status]} ${STATUS_TEXT[existing.status]}`, callbackData: `${cb.appHome}:${existing.id}` }]);
  }
  if (forms.length === 0) {
    rows.push([{ label: fa.appNoFormYet, callbackData: cb.myRegs }]);
  } else {
    for (const f of forms) {
      if (existing && existing.status === "rejected") {
        rows.push([{ label: `📝 ${f.title}`, callbackData: `${cb.appStart}:${f.id}` }]);
      } else if (existing && existing.status !== "in_progress") {
        rows.push([{ label: `📝 ${f.title}`, callbackData: `${cb.appHome}:${existing.id}` }]);
      } else {
        rows.push([{ label: `📝 ${f.title}`, callbackData: `${cb.appStart}:${f.id}` }]);
      }
    }
  }
  const seats = await eventSeatInfo(env.DB, eventId);
  const seatLine = fa.appSeatMeter(seats.occupying, seats.mode === "fixed" ? toPersianDigits(String(seats.capacity ?? 0)) : fa.capacityUnlimited);
  rows.push([{ label: fa.back, callbackData: cb.find }]);
  return {
    chatId,
    text: fa.crumbLine(fa.crumbFind, `${eventSummaryText(event)}\n\n${seatLine}`),
    html: fa.crumbLineHtml(fa.crumbFind, `${eventSummaryHtml(event)}<p>${escHtml(seatLine)}</p>`),
    keyboard: rows,
  };
}

/** Org that can decide/moderate for an event: flow org first, else any org the user belongs to. */
async function resolveOrgForEvent(env: Env, userId: string, eventId: string, preferredOrgId?: string): Promise<string | null> {
  const event = await getEventWithAssociations(env.DB, eventId);
  const assocOrgIds = event?.associations.map((a) => a.organizationId) ?? [];
  if (preferredOrgId && assocOrgIds.includes(preferredOrgId) && await getOrganizationRole(env.DB, preferredOrgId, userId)) return preferredOrgId;
  const mine = await listOrganizationsForUser(env.DB, userId);
  return mine.find((o) => assocOrgIds.includes(o.id))?.id ?? null;
}

async function eventOrgsPanel(env: Env, chatId: string, userId: string, eventId: string): Promise<OutgoingMessage | null> {
  const event = await eventOperatorPanelGate(env, eventId, userId);
  if (!event) return null;
  const orgs = await listOrganizations(env.DB);
  const linked = event.associations.map((a) => a.organizationId);
  const pending = event.associations.filter((a) => a.approvalStatus === "pending").length;
  return {
    chatId,
    text: fa.crumbLine(fa.crumbEvents, `${fa.eventOrgsTitle}\n${fa.eventOrgsHint}${pending ? `\n${fa.eventOrgPending(pending)}` : ""}`),
    html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${fa.eventOrgsTitle}</h3><p>${fa.eventOrgsHint}</p>`),
    keyboard: eventOrgsKeyboard(orgs, linked, `${cb.eventHome}:${eventId}`),
  };
}

/** Operator FAQ management (§15): list (delete per row) + add. */
async function eventFaqsPanel(env: Env, chatId: string, userId: string, eventId: string): Promise<OutgoingMessage | null> {
  const event = await eventOperatorPanelGate(env, eventId, userId);
  if (!event) return null;
  const faqs = await listEventFaqs(env.DB, eventId);
  const rows: OutgoingMessage["keyboard"] = [];
  for (const f of faqs) {
    const q = f.question.length > 34 ? `${f.question.slice(0, 34)}…` : f.question;
    rows.push([{ label: `❓ ${q}`, callbackData: `${cb.eventFaqDelete}:${f.id}`, style: "danger" }]);
  }
  rows.push([{ label: fa.eventFaqAdd, callbackData: cb.eventFaqAdd }]);
  rows.push([{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]);
  const body = faqs.length
    ? `${faqs.map((f, i) => `${toPersianDigits(String(i + 1))}. ❓ ${f.question}\n${f.answer}`).join("\n\n")}`
    : fa.eventFaqEmpty;
  return {
    chatId,
    text: fa.crumbLine(fa.crumbEvents, `${fa.eventFaqs}\n\n${body}`),
    html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${fa.eventFaqs}</h3>${faqs.map((f) => `<p><b>❓ ${escHtml(f.question)}</b></p><p>${escHtml(f.answer)}</p>`).join("") || `<p>${fa.eventFaqEmpty}</p>`}`),
    keyboard: rows,
  };
}

/** Co-organizer roster (§16.6): creator manages, co-organizers view read-only. */
async function eventCoorgsPanel(env: Env, chatId: string, userId: string, eventId: string): Promise<OutgoingMessage | null> {
  const event = await eventOperatorPanelGate(env, eventId, userId);
  if (!event) return null;
  const isCreator = event.creatorUserId === userId;
  const coorgs = await listEventCoOrganizers(env.DB, eventId);
  const rows: OutgoingMessage["keyboard"] = [];
  for (const c of coorgs) {
    const row: NonNullable<OutgoingMessage["keyboard"]>[number] = [{ label: `👥 ${c.label}`, callbackData: `${cb.eventCoorgs}:${eventId}` }];
    if (isCreator) row.push({ label: fa.eventCoorgRemove, callbackData: `${cb.eventCoorgRemove}:${c.userId}`, style: "danger" });
    rows.push(row);
  }
  if (isCreator) rows.push([{ label: fa.eventCoorgAdd, callbackData: cb.eventCoorgAdd }]);
  rows.push([{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]);
  const lines = [`سازنده: ${fa.eventCoorgCreator}`, ...(coorgs.length ? coorgs.map((c) => `👥 ${c.label}`) : [fa.eventCoorgEmpty]), ...(isCreator ? [] : [fa.eventCoorgDenied])];
  return {
    chatId,
    text: fa.crumbLine(fa.crumbEvents, `${fa.eventCoorgs}\n\n${lines.join("\n")}`),
    html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${fa.eventCoorgs}</h3>${lines.map((l) => `<p>${escHtml(l)}</p>`).join("")}`),
    keyboard: rows,
  };
}

/** Org member management (§16.1): admins only; last-admin guard lives in db. */
async function orgMembersPanel(env: Env, chatId: string, userId: string, orgId: string): Promise<OutgoingMessage | null> {
  if ((await getOrganizationRole(env.DB, orgId, userId)) !== "admin") return null;
  const members = await listOrganizationMembers(env.DB, orgId);
  const rows: OutgoingMessage["keyboard"] = [];
  for (const m of members) {
    rows.push([
      { label: `${m.label} — ${m.role === "admin" ? fa.orgRoleAdmin : fa.orgRoleRep}`, callbackData: `${cb.orgMembers}:${orgId}` },
      { label: fa.orgMemberRemove, callbackData: `${cb.orgMemberRemove}:${m.userId}`, style: "danger" },
    ]);
  }
  rows.push([{ label: fa.orgMemberAdd, callbackData: cb.orgMemberAdd }]);
  rows.push([{ label: fa.back, callbackData: `${cb.orgHome}:${orgId}` }]);
  const body = members.length ? members.map((m) => `${m.label} — ${m.role === "admin" ? fa.orgRoleAdmin : fa.orgRoleRep}`).join("\n") : fa.orgMembersEmpty;
  return {
    chatId,
    text: fa.crumbLine(fa.crumbInfo, `${fa.orgMembers}\n\n${body}`),
    html: fa.crumbLineHtml(fa.crumbInfo, `<h3>${fa.orgMembers}</h3>${members.map((m) => `<p>${escHtml(`${m.label} — ${m.role === "admin" ? fa.orgRoleAdmin : fa.orgRoleRep}`)}</p>`).join("") || `<p>${escHtml(fa.orgMembersEmpty)}</p>`}`),
    keyboard: rows,
  };
}

// ============================================================================
// Registration (§5.2, §7–§10, §16.6, §18) — participant fill wizard,
// creator review queue, payments (§9), refunds (§9.2), attendance (§18).
// ============================================================================

const STATUS_FA: Record<AppStatus, string> = {
  in_progress: "✍️", submitted: "📥", under_review: "🔍", approved: "✅",
  rejected: "❌", waitlisted: "⏳", confirmed: "🎟️", withdrawn: "↩️", cancelled: "🗑️",
};
const STATUS_TEXT: Record<AppStatus, string> = {
  in_progress: fa.appStatusInProgress, submitted: fa.appStatusSubmitted,
  under_review: fa.appStatusUnderReview, approved: fa.appStatusApproved,
  rejected: fa.appStatusRejected, waitlisted: fa.appStatusWaitlisted,
  confirmed: fa.appStatusConfirmed, withdrawn: fa.appStatusWithdrawn, cancelled: fa.appStatusCancelled,
};

async function applicantLabel(db: D1Database, userId: string): Promise<string> {
  const p = await getProfileForCriteria(db, userId);
  const name = `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim();
  return name || userId.slice(0, 8);
}

async function answerLine(field: FormFieldDefinition, value: unknown): Promise<string> {
  if (value === undefined || value === null || value === "") return "";
  if (Array.isArray(value)) return `${field.label}: ${value.join("، ")}`;
  if (field.type === "file") return `${field.label}: 📎`;
  return `${field.label}: ${String(value)}`;
}

/** Participant registrations hub (§8): every application grouped by event. */
async function myRegsPanel(env: Env, chatId: string, userId: string): Promise<OutgoingMessage> {
  const apps = await listApplicationsForUser(env.DB, userId);
  const rows: OutgoingMessage["keyboard"] = [];
  if (apps.length === 0) {
    return { chatId, text: fa.crumbLine(fa.crumbFind, fa.findEmpty), html: fa.crumbLineHtml(fa.crumbFind, `<p>${fa.findEmpty}</p>`), keyboard: [[{ label: fa.back, callbackData: cb.menu }]] };
  }
  for (const a of apps) {
    const ev = await getEventWithAssociations(env.DB, a.eventId);
    const title = ev ? escHtml(ev.title) : a.eventId.slice(0, 8);
    rows.push([{ label: `${STATUS_FA[a.status]} ${title} — ${STATUS_TEXT[a.status]}`, callbackData: `${cb.appHome}:${a.id}` }]);
  }
  rows.push([{ label: fa.back, callbackData: cb.menu }]);
  return { chatId, text: fa.crumbLine(fa.crumbFind, fa.myRegs), html: fa.crumbLineHtml(fa.crumbFind, `<h3>${fa.myRegs}</h3>`), keyboard: rows };
}

/** Participant-facing application detail (§8.2, §8.3, §9). */
async function appHomePanel(env: Env, chatId: string, userId: string, appId: string): Promise<OutgoingMessage | null> {
  const app = await getApplicationById(env.DB, appId);
  if (!app || app.userId !== userId) return null;
  const ev = await getEventWithAssociations(env.DB, app.eventId);
  const payment = await getPayment(env.DB, appId);
  const refundRow = await getRefund(env.DB, appId);
  const lines: string[] = [fa.appAlreadyOpen(`${STATUS_FA[app.status]} ${STATUS_TEXT[app.status]}`)];
  if (app.status === "waitlisted") {
    const others = await listApplicationsByEvent(env.DB, app.eventId);
    const pos = others.filter((x) => x.status === "waitlisted" && x.createdAt <= app.createdAt).length;
    lines.push(fa.appQueuePos(pos));
  }
  if (payment) {
    lines.push(payment.state === "verified" ? fa.appPayVerified : payment.state === "rejected" ? fa.appPayRejected : fa.appPayReceived);
  }
  if (refundRow) lines.push(refundRow.state === "completed" ? fa.refundCompleted : fa.refundPending);
  const rows: OutgoingMessage["keyboard"] = [];
  if (app.status === "in_progress") rows.push([{ label: fa.appResume, callbackData: `${cb.appResume}:${app.id}` }]);
  if (ev && (ev.paymentPlacement === "before_review" || ev.paymentPlacement === "after_acceptance") && (app.status === "submitted" || app.status === "approved") && (!payment || payment.state === "rejected")) {
    rows.push([{ label: fa.appPaySend, callbackData: `${cb.appPay}:${app.id}` }]);
  }
  if (["in_progress", "submitted", "under_review", "waitlisted"].includes(app.status)) rows.push([{ label: fa.appWithdraw, callbackData: `${cb.appWithdraw}:${app.id}`, style: "danger" }]);
  if (["approved", "confirmed"].includes(app.status)) rows.push([{ label: fa.appCancelOwn, callbackData: `${cb.appCancelOwn}:${app.id}`, style: "danger" }]);
  rows.push([{ label: fa.back, callbackData: cb.myRegs }]);
  return {
    chatId,
    text: fa.crumbLine(fa.crumbFind, `${ev?.title ?? ""}\n\n${lines.join("\n")}`),
    html: fa.crumbLineHtml(fa.crumbFind, `<h3>${escHtml(ev?.title ?? "")}</h3>${lines.map((l) => `<p>${escHtml(l)}</p>`).join("")}`),
    keyboard: rows,
  };
}

/** Creator/co-organizer review queue (§8, §16.6): decide on each applicant. */
async function reviewPanel(env: Env, chatId: string, userId: string, eventId: string): Promise<OutgoingMessage | null> {
  const ev = await eventOperatorPanelGate(env, eventId, userId);
  if (!ev) return null;
  const queue = await listReviewQueue(env.DB, eventId);
  const seats = await eventSeatInfo(env.DB, eventId);
  const waitlisted = queue.filter((a) => a.status === "waitlisted");
  const rows: OutgoingMessage["keyboard"] = [];
  for (const a of queue) {
    const name = await applicantLabel(env.DB, a.userId);
    const pay = await getPayment(env.DB, a.id);
    const marker = pay?.state === "verified" ? " 💳✅" : pay?.state === "receipt_submitted" ? " 💳⏳" : "";
    rows.push([{ label: `${a.isPriority ? "🎖️ " : ""}${STATUS_FA[a.status]} ${name}${marker}`, callbackData: `${cb.appView}:${a.id}` }]);
  }
  if (waitlisted.length > 0) {
    const nextName = await applicantLabel(env.DB, waitlisted[0]!.userId);
    rows.push([{ label: fa.promLabel(nextName), callbackData: `${cb.appPromote}:${eventId}` }]);
  }
  rows.push([{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]);
  const header = fa.appSeatMeter(seats.occupying, seats.mode === "fixed" ? toPersianDigits(String(seats.capacity ?? 0)) : fa.capacityUnlimited);
  const body = queue.length ? header : `${header}\n\n${fa.queueEmpty}`;
  return {
    chatId,
    text: fa.crumbLine(fa.crumbEvents, `${fa.appReview}\n\n${body}`),
    html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${fa.appReview}</h3><p>${escHtml(body).replace(/\n/g, "</p><p>")}</p>`),
    keyboard: rows,
  };
}

/** Creator view of one application (§8, §9, §18): answers, payment, attendance, refund. */
async function appViewPanel(env: Env, chatId: string, userId: string, appId: string): Promise<OutgoingMessage | null> {
  const app = await getApplicationById(env.DB, appId);
  if (!app) return null;
  const ev = await eventOperatorPanelGate(env, app.eventId, userId);
  if (!ev) return null;
  const form = await getFormWithDefinition(env.DB, app.formId);
  const files = await listApplicationFiles(env.DB, appId);
  const payment = await getPayment(env.DB, appId);
  const refundRow = await getRefund(env.DB, appId);
  const attendance = await getAttendance(env.DB, appId);
  const name = await applicantLabel(env.DB, app.userId);
  const lines: string[] = [`${fa.appViewApplicant(name)}`, `${STATUS_TEXT[app.status]}`];
  if (app.isPriority) lines.push("🎖️ اولویت");
  if (form) {
    for (const f of form.definition.fields) {
      const line = await answerLine(f, app.answers[f.stableKey]);
      if (line) lines.push(line);
    }
  }
  if (files.length) lines.push(`📎 ${fa.appFileReceived} (${files.length})`);
  if (payment) lines.push(`💳 ${payment.state === "verified" ? fa.appPayVerified : payment.state === "rejected" ? fa.appPayRejected : fa.appPayReceived}${payment.transactionRef ? ` — ${payment.transactionRef}` : ""}`);
  if (refundRow) lines.push(`💸 ${refundRow.state === "completed" ? fa.refundCompleted : fa.refundPending}`);
  if (attendance) lines.push(attendance === "attended" ? fa.attendYes : fa.attendNo);
  const rows: OutgoingMessage["keyboard"] = [];
  if (["submitted", "under_review", "waitlisted"].includes(app.status)) {
    rows.push([
      { label: fa.appApprove, callbackData: `${cb.appApprove}:${app.id}`, style: "success" },
      { label: fa.appReject, callbackData: `${cb.appReject}:${app.id}`, style: "danger" },
    ]);
    rows.push([{ label: fa.appWait, callbackData: `${cb.appWait}:${app.id}` }]);
  }
  if (payment?.state === "receipt_submitted") {
    rows.push([
      { label: fa.appPayVerify, callbackData: `${cb.payVerify}:${app.id}` },
      { label: fa.appPayReject, callbackData: `${cb.payReject}:${app.id}` },
    ]);
  }
  if (refundRow && refundRow.state !== "completed") {
    rows.push([{ label: fa.refundNext, callbackData: `${cb.refundNext}:${app.id}` }]);
  }
  if (app.status === "confirmed" || app.status === "approved") {
    rows.push([
      { label: fa.attendYes, callbackData: `${cb.attendYes}:${app.id}` },
      { label: fa.attendNo, callbackData: `${cb.attendNo}:${app.id}` },
    ]);
  }
  rows.push([{ label: fa.back, callbackData: `${cb.appReview}:${app.eventId}` }]);
  return {
    chatId,
    text: fa.crumbLine(fa.crumbEvents, `${fa.appViewTitle}\n\n${lines.join("\n")}`),
    html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${fa.appViewTitle}</h3>${lines.map((l) => `<p>${escHtml(l)}</p>`).join("")}`),
    keyboard: rows,
  };
}

/** Attendance marking list (§18): confirmed/approved applicants only. */
async function attListPanel(env: Env, chatId: string, userId: string, eventId: string): Promise<OutgoingMessage | null> {
  const ev = await eventOperatorPanelGate(env, eventId, userId);
  if (!ev) return null;
  const apps = (await listApplicationsByEvent(env.DB, eventId)).filter((a) => a.status === "confirmed" || a.status === "approved");
  const rows: OutgoingMessage["keyboard"] = [];
  for (const a of apps) {
    const name = await applicantLabel(env.DB, a.userId);
    const attendance = await getAttendance(env.DB, a.id);
    rows.push([
      { label: `${name}${attendance === "attended" ? " ✅" : attendance === "absent" ? " ❌" : ""}`, callbackData: `${cb.attList}:${eventId}` },
      { label: fa.attendYes, callbackData: `${cb.attendYes}:${a.id}` },
      { label: fa.attendNo, callbackData: `${cb.attendNo}:${a.id}` },
    ]);
  }
  rows.push([{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]);
  return {
    chatId,
    text: fa.crumbLine(fa.crumbEvents, fa.attendTitle),
    html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${fa.attendTitle}</h3>`),
    keyboard: rows,
  };
}

/** Criteria editor (§7): hard filters + priorities over profile fields. */
async function criteriaPanel(env: Env, chatId: string, userId: string, eventId: string): Promise<OutgoingMessage | null> {
  const ev = await eventOperatorPanelGate(env, eventId, userId);
  if (!ev) return null;
  const criteria = await listCriteria(env.DB, eventId);
  const rows: OutgoingMessage["keyboard"] = [];
  for (const c of criteria) {
    const fieldLabel = FIELD_BY_KEY.get(c.profileFieldKey)?.labelFa ?? c.profileFieldKey;
    rows.push([
      { label: `${c.kind === "hard" ? "⛔" : "🎖️"} ${fieldLabel}: ${c.values.join("، ")}`, callbackData: `${cb.criteria}:${eventId}` },
      { label: fa.critRemove, callbackData: `${cb.critRemove}:${c.id}`, style: "danger" },
    ]);
  }
  rows.push([{ label: fa.critAdd, callbackData: cb.critAdd }]);
  rows.push([{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]);
  const body = criteria.length ? `${fa.critTitle}` : fa.critEmpty;
  return {
    chatId,
    text: fa.crumbLine(fa.crumbEvents, body),
    html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${fa.critTitle}</h3><p>${escHtml(body)}</p>`),
    keyboard: rows,
  };
}

// --- Registration fill wizard (§5.2) -------------------------------------------

interface RegFlowCtx { appId: string; formId: string; eventId: string; idx: number; multiSelected?: string[]; craft?: string }

async function regLoad(env: Env, ctx: RegFlowCtx): Promise<{ app: StoredApplication; form: NonNullable<Awaited<ReturnType<typeof getFormWithDefinition>>>; fields: FormFieldDefinition[] } | null> {
  const app = await getApplicationById(env.DB, ctx.appId);
  const form = await getFormWithDefinition(env.DB, ctx.formId);
  if (!app || !form) return null;
  const flat: Record<string, unknown> = app.answers;
  const fields = visibleFields(form.definition, flat);
  return { app, form, fields };
}

async function regSaveFlow(env: Env, userId: string, platform: Platform, ctx: RegFlowCtx, step: string): Promise<void> {
  await saveFlow(env.DB, userId, platform, { flow: FLOW_REGISTRATION, step, context: { appId: ctx.appId, formId: ctx.formId, eventId: ctx.eventId, idx: ctx.idx, multiSelected: ctx.multiSelected ?? [] } });
}

/** Render the field at ctx.idx (or the summary when past the end). */
async function regShowField(env: Env, client: BotClient, chatId: string, userId: string, platform: Platform, ctx: RegFlowCtx): Promise<void> {
  const loaded = await regLoad(env, ctx);
  if (!loaded) return;
  const { form, fields, app } = loaded;
  const profile = await getProfile(env.DB, userId);
  if (ctx.idx >= fields.length) {
    // Summary step (§8.1: application vs final registration must be clear).
    await regSaveFlow(env, userId, platform, ctx, "summary");
    const lines: string[] = [];
    for (const f of fields) {
      const line = await answerLine(f, app.answers[f.stableKey]);
      if (line) lines.push(line);
    }
    await client.sendMessage({
      chatId,
      text: fa.crumbLine(fa.crumbFind, `${fa.appSummaryTitle}\n\n${lines.join("\n") || fa.eventFormsEmpty}\n\n${fa.appSummaryHint}`),
      html: fa.crumbLineHtml(fa.crumbFind, `<h3>${fa.appSummaryTitle}</h3>${lines.map((l) => `<p>${escHtml(l)}</p>`).join("")}<p>${fa.appSummaryHint}</p>`),
      keyboard: [
        [{ label: fa.appSummarySubmit, callbackData: cb.appSubmit, style: "success" }],
        [{ label: fa.appBackField, callbackData: cb.appBackField }, { label: fa.appSaveExit, callbackData: cb.myRegs }],
      ],
    });
    return;
  }
  const field = fields[ctx.idx]!;
  const counter = `${fa.appQuestionOf(toPersianDigits(String(ctx.idx + 1)), String(fields.length))}${field.required ? ` (${fa.requiredYes})` : ""}`;
  const base = { chatId, text: fa.crumbLine(fa.crumbFind, `${form.title}\n\n${counter}\n\n`), html: "" };
  const backRow = [{ label: fa.appBackField, callbackData: cb.appBackField }, { label: fa.appSaveExit, callbackData: cb.myRegs }];
  if (field.type === "info" || field.type === "heading") {
    await regSaveFlow(env, userId, platform, ctx, "fill");
    await client.sendMessage({
      ...base,
      text: fa.crumbLine(fa.crumbFind, `${form.title}\n\n${counter}\n\n${field.label}`),
      html: fa.crumbLineHtml(fa.crumbFind, `<h3>${escHtml(form.title)}</h3><p>${escHtml(counter)}</p><p>${escHtml(field.label)}</p>`),
      keyboard: [[{ label: fa.appNext, callbackData: cb.appNext }], backRow],
    });
    return;
  }
  if (field.type === "profile_field" && field.profileFieldKey) {
    const saved = profile[field.profileFieldKey];
    if (saved) {
      await regSaveFlow(env, userId, platform, ctx, "fill");
      await client.sendMessage({
        ...base,
        text: fa.crumbLine(fa.crumbFind, `${form.title}\n\n${counter}\n\n${field.label}:\n\n${fa.appReuseSaved(saved)}`),
        html: fa.crumbLineHtml(fa.crumbFind, `<h3>${escHtml(form.title)}</h3><p>${escHtml(counter)}</p><p>${escHtml(field.label)}</p><p>${escHtml(fa.appReuseSaved(saved))}</p>`),
        keyboard: [
          [{ label: fa.appUseSaved, callbackData: cb.appReuse, style: "success" }, { label: fa.appEditValue, callbackData: cb.appEdit }],
          backRow,
        ],
      });
      return;
    }
  }
  if (field.type === "yes_no" || field.type === "single_choice") {
    const options = field.type === "yes_no" ? ["yes", "no"] : field.options ?? [];
    await regSaveFlow(env, userId, platform, ctx, "fill");
    const current = app.answers[field.stableKey];
    const rows: OutgoingMessage["keyboard"] = options.map((opt, i) => [{
      label: `${current === opt ? "✅ " : ""}${field.type === "yes_no" ? (opt === "yes" ? "بله" : "خیر") : opt}`,
      callbackData: `${cb.appOpt}:${i}`,
    }]);
    rows.push(backRow);
    await client.sendMessage({
      ...base,
      text: fa.crumbLine(fa.crumbFind, `${form.title}\n\n${counter}\n\n${field.label}:`),
      html: fa.crumbLineHtml(fa.crumbFind, `<h3>${escHtml(form.title)}</h3><p>${escHtml(counter)}</p><p>${escHtml(field.label)}</p>`),
      keyboard: rows,
    });
    return;
  }
  if (field.type === "multiple_choice") {
    const selected = Array.isArray(ctx.multiSelected) ? ctx.multiSelected : (Array.isArray(app.answers[field.stableKey]) ? (app.answers[field.stableKey] as string[]) : []);
    await regSaveFlow(env, userId, platform, { ...ctx, multiSelected: selected }, "fill");
    const rows: OutgoingMessage["keyboard"] = (field.options ?? []).map((opt, i) => [{
      label: `${selected.includes(opt) ? "✅ " : "❌ "}${opt}`,
      callbackData: `${cb.appMulti}:${i}`,
    }]);
    rows.push([{ label: fa.appMultiSave, callbackData: cb.appMultiSave, style: "success" }], backRow);
    await client.sendMessage({
      ...base,
      text: fa.crumbLine(fa.crumbFind, `${form.title}\n\n${counter}\n\n${field.label}:\n\n${fa.appMultiHint}`),
      html: fa.crumbLineHtml(fa.crumbFind, `<h3>${escHtml(form.title)}</h3><p>${escHtml(counter)}</p><p>${escHtml(field.label)}</p><p>${fa.appMultiHint}</p>`),
      keyboard: rows,
    });
    return;
  }
  if (field.type === "file") {
    await regSaveFlow(env, userId, platform, ctx, "await_file");
    await client.sendMessage({
      ...base,
      text: fa.crumbLine(fa.crumbFind, `${form.title}\n\n${counter}\n\n${field.label}:\n\n${fa.appAskFile}`),
      html: fa.crumbLineHtml(fa.crumbFind, `<h3>${escHtml(form.title)}</h3><p>${escHtml(counter)}</p><p>${escHtml(field.label)}</p><p>${fa.appAskFile}</p>`),
      keyboard: [backRow],
    });
    return;
  }
  // Free-text answer types (short/long/number/date/phone/profile-missing).
  await regSaveFlow(env, userId, platform, ctx, "await_text");
  await client.sendMessage({
    ...base,
    text: fa.crumbLine(fa.crumbFind, `${form.title}\n\n${counter}\n\n${field.label}:`),
    html: fa.crumbLineHtml(fa.crumbFind, `<h3>${escHtml(form.title)}</h3><p>${escHtml(counter)}</p><p>${escHtml(field.label)}</p>`),
    keyboard: [backRow],
  });
}

async function regAdvance(env: Env, client: BotClient, chatId: string, userId: string, platform: Platform, ctx: RegFlowCtx): Promise<void> {
  await regShowField(env, client, chatId, userId, platform, { ...ctx, idx: ctx.idx + 1 });
}

async function regFinish(env: Env, client: BotClient, chatId: string, userId: string, platform: Platform, ctx: RegFlowCtx): Promise<void> {
  const loaded = await regLoad(env, ctx);
  if (!loaded) return;
  const { app, fields } = loaded;
  const profile = await getProfile(env.DB, userId);
  const flat: Record<string, string> = {};
  for (const [k, v] of Object.entries(app.answers)) flat[k] = Array.isArray(v) ? JSON.stringify(v) : String(v ?? "");
  const errors = validateFormAnswers(loaded.form.definition, flat, profile);
  const first = Object.values(errors)[0];
  if (first) {
    await client.sendMessage({ chatId, text: first, keyboard: [[{ label: fa.appBackField, callbackData: cb.appBackField }]] });
    return;
  }
  // Eligibility (§7): hard filters may block; priority only flags.
  const criteria = await listCriteria(env.DB, app.eventId);
  const eligibility = evaluateEligibility(profile, criteria);
  if (eligibility.hardBlocked) {
    const labels = eligibility.blockedReasons.map((k) => FIELD_BY_KEY.get(k)?.labelFa ?? k).join("، ");
    await client.sendMessage({ chatId, text: `${fa.appHardBlocked}\n${fa.appHardBlockedFields(labels)}`, keyboard: [[{ label: fa.back, callbackData: cb.find }]] });
    return;
  }
  // Submit atomically reserves the seat (§10) and stores the priority flag (§7).
  const result = await submitApplication(env.DB, app.id, loaded.form.definition, profile, eligibility.isPriority).catch(async (err) => {
    await client.sendMessage({ chatId, text: err instanceof Error ? err.message : String(err), keyboard: [[{ label: fa.back, callbackData: cb.myRegs }]] });
    return null;
  });
  await clearFlow(env.DB, userId, platform);
  if (!result) return;
  const ev = await getEventWithAssociations(env.DB, app.eventId);
  const outcome = result.status === "submitted" ? fa.appSubmitted : fa.appWaitlisted;
  // Payment before review (§9): ask for the receipt right away.
  if (ev && ev.paymentPlacement === "before_review" && result.status === "submitted") {
    const cfg = await getCommConfig(env.DB, app.eventId);
    await saveFlow(env.DB, userId, platform, { flow: FLOW_REGISTRATION, step: "await_receipt", context: { appId: app.id, eventId: app.eventId } });
    await client.sendMessage({
      chatId,
      text: fa.crumbLine(fa.crumbFind, `${outcome}\n\n${fa.appPaymentNeeded}\n${cfg.paymentAmountText ?? ""}\n${cfg.paymentDestination ?? ""}\n${cfg.paymentInstructions ?? ""}\n\n${fa.appPayAsk}\n${fa.appPayRef}`),
      html: fa.crumbLineHtml(fa.crumbFind, `<h3>${fa.appPaymentNeeded}</h3><p>${escHtml(outcome)}</p><p>${escHtml(cfg.paymentAmountText ?? "")}</p><p>${escHtml(cfg.paymentDestination ?? "")}</p><p>${escHtml(cfg.paymentInstructions ?? "")}</p><p>${fa.appPayAsk}</p>`),
      keyboard: [[{ label: fa.back, callbackData: cb.myRegs }]],
    });
    return;
  }
  await client.sendMessage({
    chatId,
    text: fa.crumbLine(fa.crumbFind, outcome),
    html: fa.crumbLineHtml(fa.crumbFind, `<p>${escHtml(outcome)}</p>`),
    keyboard: [[{ label: fa.myRegs, callbackData: cb.myRegs }]],
  });
  await notifyCreatorOfApplication(env, app, result.status);
}

/** Creator DM hook: new submitted/waitlisted application (+outcome-notice pref ask, §12). */
async function notifyCreatorOfApplication(env: Env, app: { id: string; eventId: string; userId: string }, status: string): Promise<void> {
  const ev = await getEventWithAssociations(env.DB, app.eventId);
  if (!ev) return;
  const name = await applicantLabel(env.DB, app.userId);
  const text = `${fa.appViewApplicant(name)} — ${STATUS_TEXT[(status as AppStatus)] ?? status}`;
  for (const actorId of [ev.creatorUserId]) {
    const uid = await getPlatformUid(env.DB, actorId, "telegram").catch(() => null);
    if (!uid) continue;
    const c = makeClient(env, "telegram");
    if (c) await c.sendMessage({ chatId: uid, text: `${ev.title}\n\n${text}`, keyboard: [[{ label: fa.appView, callbackData: `${cb.appView}:${app.id}` }]] }).catch(() => undefined);
  }
}

/** DM the applicant about a review decision (§8.2, §12). Pref handling lands with messaging. */
async function notifyApplicantDecision(env: Env, app: StoredApplication): Promise<void> {
  const uid = await getPlatformUid(env.DB, app.userId, "telegram").catch(() => null);
  const ev = await getEventWithAssociations(env.DB, app.eventId);
  const decisionText = app.status === "approved" ? fa.statusApprovedToast : app.status === "rejected" ? fa.statusRejectedToast : app.status === "waitlisted" ? fa.statusWaitlistedToast : app.status === "confirmed" ? fa.statusConfirmedToast : "";
  const msg = `${ev?.title ?? ""}\n\n${decisionText}${app.decisionNote ? `\n${app.decisionNote}` : ""}`;
  if (uid) {
    const c = makeClient(env, "telegram");
    if (c) {
      if (app.status === "approved" && ev && ev.paymentPlacement === "after_acceptance") {
        const cfg = await getCommConfig(env.DB, app.eventId);
        await c.sendMessage({ chatId: uid, text: `${msg}\n\n${fa.appPaymentNeeded}\n${cfg.paymentAmountText ?? ""}\n${cfg.paymentDestination ?? ""}\n${cfg.paymentInstructions ?? ""}`, keyboard: [[{ label: fa.appPaySend, callbackData: `${cb.appPay}:${app.id}` }]] }).catch(() => undefined);
        return;
      }
      await c.sendMessage({ chatId: uid, text: msg, keyboard: [[{ label: fa.myRegs, callbackData: cb.myRegs }]] }).catch(() => undefined);
    }
  }
  // Bale fallback: try the linked Bale account on the other platform.
  const baleUid = await getPlatformUid(env.DB, app.userId, "bale").catch(() => null);
  if (baleUid) {
    const b = makeClient(env, "bale");
    if (b) await b.sendMessage({ chatId: baleUid, text: msg, keyboard: [[{ label: fa.myRegs, callbackData: cb.myRegs }]] }).catch(() => undefined);
  }
}

/** DM the applicant about a payment verification outcome (§9, §12). */
async function notifyApplicantPayment(env: Env, app: StoredApplication, ok: boolean): Promise<void> {
  const uid = await getPlatformUid(env.DB, app.userId, "telegram").catch(() => null);
  const text = ok ? fa.appPayVerified : fa.appPayRejected;
  if (uid) {
    const c = makeClient(env, "telegram");
    if (c) await c.sendMessage({ chatId: uid, text, keyboard: [[{ label: fa.myRegs, callbackData: cb.myRegs }]] }).catch(() => undefined);
  }
  const baleUid = await getPlatformUid(env.DB, app.userId, "bale").catch(() => null);
  if (baleUid) {
    const b = makeClient(env, "bale");
    if (b) await b.sendMessage({ chatId: baleUid, text, keyboard: [[{ label: fa.myRegs, callbackData: cb.myRegs }]] }).catch(() => undefined);
  }
}

async function advanceRegistration(
  env: Env, client: BotClient, incoming: IncomingMessage, userId: string,
  flow: { step: string; context: Record<string, unknown> },
): Promise<boolean> {
  const ctx = flow.context as unknown as RegFlowCtx;
  const chatId = incoming.chatId;
  const platform = incoming.platform;

  // Receipt upload (§9) needs no form definition — handled before regLoad so
  // the appPay/pay-button flow (which carries only an applicationId) works.
  if (flow.step === "await_receipt") {
    if (!ctx.appId) return false;
    if (!incoming.file) {
      await client.sendMessage({ chatId, text: fa.appPayAsk, keyboard: [[{ label: fa.back, callbackData: cb.myRegs }]] });
      return true;
    }
    await submitReceipt(env.DB, ctx.appId, incoming.file.fileId, platform);
    await clearFlow(env.DB, userId, platform);
    await client.sendMessage({ chatId, text: fa.appPayReceived, keyboard: [[{ label: fa.myRegs, callbackData: cb.myRegs }]] });
    return true;
  }

  if (!ctx.appId || !ctx.formId) return false;
  const loaded = await regLoad(env, ctx);
  if (!loaded) return false;
  const field = loaded.fields[ctx.idx];
  if (flow.step === "await_file") {
    if (!field || field.type !== "file") return false;
    if (!incoming.file) {
      await client.sendMessage({ chatId, text: fa.appAskFile, keyboard: [[{ label: fa.appBackField, callbackData: cb.appBackField }]] });
      return true;
    }
    await recordApplicationFile(env.DB, ctx.appId, field.stableKey, platform, incoming.file.fileId, incoming.file.fileName, incoming.file.mimeType, incoming.file.fileSize);
    await saveAnswer(env.DB, ctx.appId, field.stableKey, incoming.file.fileId);
    await client.sendMessage({ chatId, text: fa.appFileReceived, keyboard: [[{ label: fa.appNext, callbackData: cb.appNext }]] });
    await regAdvance(env, client, chatId, userId, platform, ctx);
    return true;
  }
  if (flow.step === "await_text") {
    if (!field) return false;
    const raw = incoming.text.trim();
    const profile = await getProfile(env.DB, userId);
    const err = validateFormAnswer(field, raw, profile);
    if (err) {
      await client.sendMessage({ chatId, text: err, keyboard: [[{ label: fa.appBackField, callbackData: cb.appBackField }]] });
      return true;
    }
    const value = normalizeFormAnswer(field, raw, profile);
    const profileKey = field.type === "profile_field" ? field.profileFieldKey : undefined;
    await saveAnswer(env.DB, ctx.appId, field.stableKey, value, profileKey, profile);
    await regAdvance(env, client, chatId, userId, platform, ctx);
    return true;
  }
  return false;
}

// ============================================================================
// Communication, payments, refunds, reminders, announcements, feedback,
// CSV export, recommendations, rep applications, owner panel, inbox
// (PLAN §9, §12, §14, §16, §17, §6.5).
// ============================================================================

const REFUND_LABEL: Record<string, string> = { none: fa.refundNone, always: fa.refundAlways, min_participants: fa.refundMin };
const SEGMENT_LABEL: Record<string, string> = {
  started: fa.seg_started, submitted: fa.seg_submitted, awaiting_review: fa.seg_awaiting_review,
  approved: fa.seg_approved, confirmed: fa.seg_confirmed, waitlisted: fa.seg_waitlisted,
  cancelled: fa.seg_cancelled, attended: fa.seg_attended,
};
const SEGMENTS = ["started", "submitted", "awaiting_review", "approved", "confirmed", "waitlisted", "cancelled", "attended"];

/** Send a plain message to a person on every linked platform (§12.4 direct). */
async function sendToUser(env: Env, userId: string, text: string, keyboard?: OutgoingMessage["keyboard"]): Promise<void> {
  const accounts = await getLinkedAccounts(env.DB, userId);
  for (const acc of accounts) {
    const c = makeClient(env, acc.platform as Platform);
    if (c) await c.sendMessage({ chatId: acc.platformUserId, text, keyboard }).catch(() => undefined);
  }
}

/** Comm + payment + refund configuration hub (§12, §9.2). */
async function commConfigPanel(env: Env, chatId: string, userId: string, eventId: string): Promise<OutgoingMessage | null> {
  const ev = await eventOperatorPanelGate(env, eventId, userId);
  if (!ev) return null;
  const cfg = await getCommConfig(env.DB, eventId);
  const payment = ev.paymentPlacement === "none" ? fa.payPlacementNone : ev.paymentPlacement === "before_review" ? fa.payPlacementBefore : fa.payPlacementAfter;
  const refundLine = cfg.refundRule === "min_participants" ? `${REFUND_LABEL[cfg.refundRule]} (${toPersianDigits(String(cfg.refundThreshold ?? 0))})` : REFUND_LABEL[cfg.refundRule]!;
  const lines = [
    `${fa.outcomesTitle}: ${cfg.outcomeNotices === "auto" ? fa.outcomesAuto : fa.outcomesAsk}`,
    `${fa.reminderTitle}: ${cfg.reminders === "auto" ? fa.reminderPrefAuto : cfg.reminders === "ask" ? fa.reminderPrefAsk : fa.reminderPrefOff}`,
    `${fa.refundTitle}: ${refundLine}`,
    `${fa.paySettings}: ${payment}${cfg.paymentAmountText ? ` — ${cfg.paymentAmountText}` : ""}`,
  ];
  const rows: OutgoingMessage["keyboard"] = [
    [{ label: `${fa.outcomesAuto}${cfg.outcomeNotices === "auto" ? " ✅" : ""}`, callbackData: cb.outcomesAuto }, { label: `${fa.outcomesAsk}${cfg.outcomeNotices === "ask" ? " ✅" : ""}`, callbackData: cb.outcomesAsk }],
    [
      { label: `${fa.reminderPrefAuto}${cfg.reminders === "auto" ? " ✅" : ""}`, callbackData: cb.reminderPrefAuto },
      { label: `${fa.reminderPrefAsk}${cfg.reminders === "ask" ? " ✅" : ""}`, callbackData: cb.reminderPrefAsk },
      { label: `${fa.reminderPrefOff}${cfg.reminders === "off" ? " ✅" : ""}`, callbackData: cb.reminderPrefOff },
    ],
    [
      { label: `${fa.refundNone}${cfg.refundRule === "none" ? " ✅" : ""}`, callbackData: cb.refundNone },
      { label: `${fa.refundAlways}${cfg.refundRule === "always" ? " ✅" : ""}`, callbackData: cb.refundAlways },
      { label: `${fa.refundMin}${cfg.refundRule === "min_participants" ? " ✅" : ""}`, callbackData: cb.refundMin },
    ],
    [{ label: fa.paySettings, callbackData: `${cb.paySettings}:${eventId}` }],
    [{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }],
  ];
  return {
    chatId,
    text: fa.crumbLine(fa.crumbEvents, `${fa.commTitle}\n\n${lines.join("\n")}`),
    html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${fa.commTitle}</h3>${lines.map((l) => `<p>${escHtml(l)}</p>`).join("")}`),
    keyboard: rows,
  };
}

/** Payment configuration (§9): placement, amount, destination, instructions. */
async function paySettingsPanel(env: Env, chatId: string, userId: string, eventId: string): Promise<OutgoingMessage | null> {
  const ev = await eventOperatorPanelGate(env, eventId, userId);
  if (!ev) return null;
  const cfg = await getCommConfig(env.DB, eventId);
  const lines = [
    `${fa.payPlacementSet}: ${ev.paymentPlacement === "none" ? fa.payPlacementNone : ev.paymentPlacement === "before_review" ? fa.payPlacementBefore : fa.payPlacementAfter}`,
    `مبلغ: ${cfg.paymentAmountText ?? fa.noValueYet}`,
    `مقصد: ${cfg.paymentDestination ?? fa.noValueYet}`,
  ];
  const rows: OutgoingMessage["keyboard"] = [
    [
      { label: fa.payPlacementNone, callbackData: cb.payPlacementNone },
      { label: fa.payPlacementBefore, callbackData: cb.payPlacementBefore },
      { label: fa.payPlacementAfter, callbackData: cb.payPlacementAfter },
    ],
    [{ label: fa.payAskAmount, callbackData: cb.payAmount }],
    [{ label: fa.payAskDestination, callbackData: cb.payDestination }],
    [{ label: fa.payAskInstructions, callbackData: cb.payInstructions }],
    [{ label: fa.back, callbackData: `${cb.commConfig}:${eventId}` }],
  ];
  return { chatId, text: fa.crumbLine(fa.crumbEvents, `${fa.paySettings}\n\n${lines.join("\n")}`), html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${fa.paySettings}</h3>${lines.map((l) => `<p>${escHtml(l)}</p>`).join("")}`), keyboard: rows };
}

/** Announcement composer (§12.1/§12.4): pick segment → text → fan-out. */
async function announcePanel(env: Env, chatId: string, userId: string, eventId: string): Promise<OutgoingMessage | null> {
  const ev = await eventOperatorPanelGate(env, eventId, userId);
  if (!ev) return null;
  const rows: OutgoingMessage["keyboard"] = [];
  for (let i = 0; i < SEGMENTS.length; i += 2) {
    const pair = SEGMENTS.slice(i, i + 2).map((seg) => ({ label: SEGMENT_LABEL[seg]!, callbackData: `${cb.annSegment}:${seg}` }));
    rows.push(pair);
  }
  rows.push([{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]);
  return {
    chatId,
    text: fa.crumbLine(fa.crumbEvents, `${fa.annTitle}\n\n${fa.annPickSegment}`),
    html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${fa.annTitle}</h3><p>${fa.annPickSegment}</p>`),
    keyboard: rows,
  };
}

async function sendAnnouncement(env: Env, eventId: string, segment: string, text: string, actorUserId: string): Promise<number> {
  // Resolve recipients FIRST so an empty segment never writes an announcement row.
  const { segmentMatches } = await import("./core/applications");
  const KNOWN = ["started", "submitted", "awaiting_review", "approved", "confirmed", "waitlisted", "cancelled", "attended"];
  if (!KNOWN.includes(segment)) return 0;
  const apps = await listApplicationsByEvent(env.DB, eventId);
  let recipients: string[];
  if (segment === "attended") {
    recipients = [...new Set(await listAttendedUserIds(env.DB, eventId, "attended"))];
  } else {
    recipients = [...new Set(apps.filter((a) => segmentMatches(a.status, segment)).map((a) => a.userId))];
  }
  if (recipients.length === 0) return 0;
  await createAnnouncement(env.DB, eventId, segment, text, actorUserId);
  const ev = await getEventWithAssociations(env.DB, eventId);
  for (const uid of recipients) {
    await sendToUser(env, uid, `${ev?.title ?? ""}\n\n${text}`);
  }
  return recipients.length;
}

/** CSV export panel (§17): reports + export over the event's submissions. */
async function csvExportPanel(env: Env, chatId: string, userId: string, eventId: string): Promise<OutgoingMessage | null> {
  const ev = await eventOperatorPanelGate(env, eventId, userId);
  if (!ev) return null;
  const apps = await listApplicationsByEvent(env.DB, eventId);
  const counts = new Map<string, number>();
  for (const a of apps) counts.set(a.status, (counts.get(a.status) ?? 0) + 1);
  const lines = [...counts.entries()].map(([st, n]) => `${STATUS_FA[st as AppStatus]} ${STATUS_TEXT[st as AppStatus]}: ${toPersianDigits(String(n))}`);
  const body = lines.length ? lines.join("\n") : fa.queueEmpty;
  return {
    chatId,
    text: fa.crumbLine(fa.crumbEvents, `${fa.csvExportBtn}\n\n${body}`),
    html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${fa.csvExportBtn}</h3>${lines.map((l) => `<p>${escHtml(l)}</p>`).join("") || `<p>${fa.queueEmpty}</p>`}`),
    keyboard: [
      [{ label: fa.csvExportBtn, callbackData: `${cb.csvExport}:${eventId}` }],
      [{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }],
    ],
  };
}

async function runCsvExport(env: Env, client: BotClient, chatId: string, userId: string, eventId: string): Promise<void> {
  const ev = await eventOperatorPanelGate(env, eventId, userId);
  if (!ev) return;
  const apps = await listApplicationsByEvent(env.DB, eventId);
  const forms = await listFormsByEvent(env.DB, eventId);

  // Cache every definition ONCE so header and rows come from the same version.
  const defs = new Map<string, NonNullable<Awaited<ReturnType<typeof getFormWithDefinition>>>>();
  for (const f of forms) {
    const full = await getFormWithDefinition(env.DB, f.id);
    if (full) defs.set(f.id, full);
  }

  const { buildCsv } = await import("./core/applications");
  const columns: string[] = ["id", "status", "priority", "user", "submitted_at"];
  const labelByKey = new Map<string, string>();
  for (const f of forms) {
    const full = defs.get(f.id);
    if (!full) continue;
    for (const field of full.definition.fields) {
      const col = `${f.title}::${field.label}`;
      columns.push(col);
      labelByKey.set(col, field.label);
    }
  }

  // File names per application (§5.1): one extra query per app is avoided by
  // loading all files per form via a single join statement.
  const fileNameByApp = new Map<string, Map<string, string>>();
  for (const a of apps) {
    const files = await listApplicationFiles(env.DB, a.id).catch(() => [] as Awaited<ReturnType<typeof listApplicationFiles>>);
    if (files.length > 0) {
      fileNameByApp.set(a.id, new Map(files.map((fl) => [fl.stableKey, fl.fileName ?? fl.telegramFileId ?? fl.baleFileId ?? "📎"])));
    }
  }

  const rows: string[][] = [];
  for (const a of apps) {
    const row = [a.id, a.status, a.isPriority ? "1" : "0", a.userId, a.submittedAt ?? ""];
    for (const f of forms) {
      const full = defs.get(f.id);
      if (!full) continue;
      for (const field of full.definition.fields) {
        let v = a.formId === f.id ? a.answers[field.stableKey] : undefined;
        if (field.type === "file" && a.formId === f.id) v = fileNameByApp.get(a.id)?.get(field.stableKey) ?? v;
        row.push(Array.isArray(v) ? v.join("، ") : v == null ? "" : String(v));
      }
    }
    rows.push(row);
  }
  const csv = buildCsv(columns.map((c) => String(c)), rows);
  const c = client as BotClient & { sendDocumentData?: (chatId: string, data: string, filename: string, caption?: string) => Promise<void> };
  try {
    if (c.sendDocumentData) {
      await c.sendDocumentData(chatId, csv, `event-${eventId}.csv`, fa.csvExported);
    } else {
      await client.sendMessage({ chatId, text: fa.csvExported, keyboard: [[{ label: fa.back, callbackData: `${cb.csvExport}:${eventId}` }]] });
    }
  } catch (err) {
    await client.sendMessage({ chatId, text: `⛔ ${err instanceof Error ? err.message : String(err)}`, keyboard: [[{ label: fa.back, callbackData: `${cb.csvExport}:${eventId}` }]] }).catch(() => undefined);
  }
}

async function fbShowNext(env: Env, client: BotClient, chatId: string, userId: string, platform: Platform, rawCtx: Record<string, unknown>): Promise<void> {
  const applicationId = rawCtx.applicationId as string;
  const fb = await getFeedback(env.DB, applicationId);
  const step = rawCtx.step as string;
  if (step === "rate") {
    await client.sendMessage({
      chatId, text: fa.crumbLine(fa.crumbFind, `${fa.fbAsk}\n\n${fa.fbRate}`),
      keyboard: [1, 2, 3, 4, 5].map((n) => [{ label: "⭐".repeat(n), callbackData: `${cb.fbRate}:${n}` }]),
    });
    return;
  }
  if (step === "again") {
    await client.sendMessage({
      chatId, text: fa.fbAgain,
      keyboard: [[{ label: "✅", callbackData: cb.fbAgainYes }, { label: "❌", callbackData: cb.fbAgainNo }], [{ label: fa.fbSkip, callbackData: cb.fbSkip }]],
    });
    return;
  }
  if (step === "org") {
    await client.sendMessage({ chatId, text: fa.fbOrg, keyboard: [[{ label: fa.fbSkip, callbackData: cb.fbSkip }]] });
    return;
  }
  if (step === "suggest") {
    await client.sendMessage({ chatId, text: fa.fbSuggest, keyboard: [[{ label: fa.fbSkip, callbackData: cb.fbSkip }]] });
    return;
  }
  // feedback complete
  void fb;
  await client.sendMessage({ chatId, text: fa.fbSaved, keyboard: [[{ label: fa.back, callbackData: cb.menu }]] });
}

async function advanceFeedback(
  env: Env, client: BotClient, incoming: IncomingMessage, userId: string,
  flow: { step: string; context: Record<string, unknown> },
): Promise<boolean> {
  const applicationId = flow.context.applicationId as string | undefined;
  if (!applicationId) return false;
  if (flow.step === "org" || flow.step === "suggest") {
    const text = incoming.text.trim().slice(0, 1000);
    await saveFeedback(env.DB, applicationId, flow.step === "org" ? { organization: text || null } : { suggestions: text || null });
    const next = flow.step === "org" ? "suggest" : "done";
    if (next === "done") {
      await clearFlow(env.DB, userId, incoming.platform);
      await client.sendMessage({ chatId: incoming.chatId, text: fa.fbSaved, keyboard: [[{ label: fa.back, callbackData: cb.menu }]] });
      return true;
    }
    await saveFlow(env.DB, userId, incoming.platform, { flow: FLOW_FEEDBACK, step: next, context: { applicationId } });
    await fbShowNext(env, client, incoming.chatId, userId, incoming.platform, { applicationId, step: next });
    return true;
  }
  return false;
}

/** Scheduled jobs (§12.2/§12.3, §14): abandonment, event reminders, feedback prompts. */
async function runScheduledJobs(env: Env): Promise<void> {
  const due = await listDueMessages(env.DB, new Date().toISOString());
  for (const m of due) {
    try {
      const app = m.applicationId ? await getApplicationById(env.DB, m.applicationId) : null;
      if (m.kind === "abandonment") {
        // Stop immediately when completed/withdrawn/cancelled or event closed (§12.3).
        if (app && app.status === "in_progress") {
          const chatId = m.chatId || (await getPlatformUid(env.DB, m.userId, m.platform as Platform));
          if (chatId) {
            const c = makeClient(env, m.platform as Platform);
            if (c) await c.sendMessage({ chatId, text: fa.abReminder, keyboard: [[{ label: fa.abResume, callbackData: `${cb.appResume}:${app.id}` }], [{ label: fa.myRegs, callbackData: cb.myRegs }]] });
          }
        }
        await markMessageSent(env.DB, m.messageId);
        continue;
      }
      if (m.kind === "event_reminder" && m.eventId) {
        const cfg = await getCommConfig(env.DB, m.eventId);
        const ev = await getEventWithAssociations(env.DB, m.eventId);
        if (ev && ev.status === "published" && cfg.reminders !== "off") {
          const apps = await listApplicationsByEvent(env.DB, m.eventId);
          const recipients = [...new Set(apps.filter((a) => ["submitted", "approved", "confirmed"].includes(a.status) || (a.status === "waitlisted" && cfg.reminders === "auto")).map((a) => a.userId))];
          const text = `${fa.reminderTitle}: ${ev.title}\n${ev.startsAt ? eventDateText(ev.startsAt) : ""} ${ev.location ?? ""}`;
          if (cfg.reminders === "auto" && recipients.length > 0) {
            for (const uid of recipients) await sendToUser(env, uid, text);
          } else if (cfg.reminders === "ask") {
            // Ask the creator first (PLAN §12.2): buttons to send once / future auto / never.
            const creatorChat = await getPlatformUid(env.DB, ev.creatorUserId, "telegram");
            if (creatorChat) {
              const c = makeClient(env, "telegram");
              if (c) await c.sendMessage({
                chatId: creatorChat,
                text: `${fa.reminderPrefAskMsg}\n\n${text}`,
                keyboard: [
                  [{ label: fa.reminderSendNow, callbackData: `${cb.reminderSend}:${ev.id}` }],
                  [{ label: fa.reminderPrefAuto, callbackData: cb.reminderPrefAuto }, { label: fa.reminderPrefOff, callbackData: cb.reminderPrefOff }],
                ],
              });
            }
          }
        }
        await markMessageSent(env.DB, m.messageId);
        continue;
      }
      if (m.kind === "feedback") {
        if (app && (app.status === "confirmed" || app.status === "approved")) {
          const existing = await getFeedback(env.DB, app.id);
          if (!existing) {
            const chatId = m.chatId || (await getPlatformUid(env.DB, m.userId, m.platform as Platform));
            if (chatId) {
              const c = makeClient(env, m.platform as Platform);
              if (c) await c.sendMessage({ chatId, text: fa.fbAsk, keyboard: [[{ label: fa.fbRate ?? "⭐", callbackData: `${cb.fbStart}:${app.id}` }]] });
            }
          }
        }
        await markMessageSent(env.DB, m.messageId);
        continue;
      }
      await markMessageSent(env.DB, m.messageId);
    } catch (err) {
      console.error(`scheduled ${m.kind} ${m.messageId} failed`, err);
    }
  }
}

/** Admin "needs attention" inbox (§16.4): review queue, payment, refunds, approvals, rep apps. */
async function inboxPanel(env: Env, chatId: string, userId: string): Promise<OutgoingMessage> {
  const sections: Array<{ text: string; callbackData: string }> = [];
  const myEvents = await listEventsForUser(env.DB, userId);
  for (const e of myEvents) {
    const queue = await listReviewQueue(env.DB, e.id);
    if (queue.length === 0) continue;
    sections.push({ text: `📬 ${e.title}: ${fa.appReview} (${queue.length})`, callbackData: `${cb.appReview}:${e.id}` });
    void queue;
  }
  const orgs = await listOrganizationsForUser(env.DB, userId);
  for (const o of orgs) {
    const pending = await listPendingApprovals(env.DB, o.id);
    if (pending.length > 0) sections.push({ text: `⏳ ${o.name}: ${fa.orgPendingTitle} (${pending.length})`, callbackData: `${cb.orgHome}:${o.id}` });
    if (o.role === "admin") {
      const apps = await listRepApplications(env.DB, o.id);
      if (apps.length > 0) sections.push({ text: `📥 ${o.name}: ${fa.repsInbox} (${apps.length})`, callbackData: `${cb.orgHome}:${o.id}` });
    }
  }
  const rows: OutgoingMessage["keyboard"] = [];
  for (const sec of sections) rows.push([{ label: sec.text, callbackData: sec.callbackData }]);
  rows.push([{ label: fa.back, callbackData: cb.info }]);
  const body = sections.length ? sections.map((s_) => s_.text).join("\n") : fa.inboxEmpty;
  return {
    chatId,
    text: fa.crumbLine(fa.crumbInfo, `${fa.inbox}\n\n${body}`),
    html: fa.crumbLineHtml(fa.crumbInfo, `<h3>${fa.inbox}</h3><p>${escHtml(body).replace(/\n/g, "</p><p>")}</p>`),
    keyboard: rows,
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
      await client.sendMessage({ chatId: incoming.chatId, text: "عنوان فرم باید بین ۲ تا ۸۰ کاراکتر باشد.", keyboard: [[{ label: fa.back, callbackData: typeof context.eventId === "string" ? `${cb.eventForms}:${context.eventId}` : cb.myEvents }]] });
      return true;
    }
    const eventId = typeof context.eventId === "string" ? context.eventId : undefined;
    if (eventId && !(await eventOperatorPanelGate(env, eventId, userId))) return false;
    const created = await createForm(env.DB, userId, text, { fields: [] }, undefined, undefined, eventId ?? null);
    if (eventId) await updateEvent(env.DB, eventId, { formId: created.id });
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
    const eventId = typeof context.eventId === "string" ? context.eventId : undefined;
    const created = await createForm(env.DB, userId, title, { fields: [] }, undefined, undefined, eventId ?? null);
    if (eventId) await updateEvent(env.DB, eventId, { formId: created.id });
    const home = await formHomePanel(env, incoming.chatId, userId, created.id);
    await clearFlow(env.DB, userId, incoming.platform);
    await client.sendMessage({ chatId: incoming.chatId, text: `${fa.formCreated(title)}\n\n${fa.formFieldsReady}`, html: home?.html, keyboard: home?.keyboard });
    return true;
  }

  if (flow.step === "await_event_title") {
    if (text.length < 2 || text.length > 120) {
      await client.sendMessage({ chatId: incoming.chatId, text: "عنوان فعالیت باید بین ۲ تا ۱۲۰ کاراکتر باشد.", keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]] });
      return true;
    }
    // Creation asks only the title. Organizations are optional here and
    // only become relevant at publish time (event home → سازمان‌ها).
    const created = await createEvent(env.DB, userId, {
      title: text,
      startsAt: null,
      endsAt: null,
      durationPattern: "one_day",
      capacityMode: "unlimited",
      organizationIds: [],
      tags: [],
    }).catch(async (err) => {
      await client.sendMessage({ chatId: incoming.chatId, text: err instanceof Error ? err.message : String(err), keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]] });
      return null;
    });
    if (!created) return true;
    await clearFlow(env.DB, userId, incoming.platform);
    const home = await eventHomePanel(env, incoming.chatId, userId, created.id);
    await client.sendMessage({ chatId: incoming.chatId, text: `${fa.eventCreated(text)}\n\n${home?.text ?? ""}`, html: home?.html, keyboard: home?.keyboard });
    return true;
  }

  if (flow.step === "await_org_name") {
    if (text.length < 1 || text.length > 120) {
      await client.sendMessage({ chatId: incoming.chatId, text: "نام سازمان باید بین ۱ تا ۱۲۰ کاراکتر باشد.", keyboard: [[{ label: fa.back, callbackData: typeof context.returnToEventId === "string" ? `${cb.eventOrgs}:${context.returnToEventId}` : cb.myOrgs }]] });
      return true;
    }
    const org = await createOrganization(env.DB, text).catch(async (err) => {
      await client.sendMessage({ chatId: incoming.chatId, text: err instanceof Error ? err.message : String(err), keyboard: [[{ label: fa.back, callbackData: typeof context.returnToEventId === "string" ? `${cb.eventOrgs}:${context.returnToEventId}` : cb.myOrgs }]] });
      return null;
    });
    if (!org) return true;
    await addOrganizationMember(env.DB, org.id, userId, "admin");
    const returnToEventId = typeof context.returnToEventId === "string" ? context.returnToEventId : undefined;
    if (returnToEventId) {
      const event = await getEventWithAssociations(env.DB, returnToEventId);
      if (event && (await isEventOperator(env.DB, event, userId))) {
        // Created and selected in the same menu: link it right away.
        await setEventOrganization(env.DB, returnToEventId, org.id, true);
        await saveFlow(env.DB, userId, incoming.platform, { flow: FLOW_EVENT_BUILDER, step: "event_orgs", context: { eventId: returnToEventId } });
        const panel = await eventOrgsPanel(env, incoming.chatId, userId, returnToEventId);
        await client.sendMessage({ chatId: incoming.chatId, text: `${fa.orgCreated(text)}\n\n${panel?.text ?? ""}`, html: panel?.html, keyboard: panel?.keyboard });
        return true;
      }
    }
    await clearFlow(env.DB, userId, incoming.platform);
    const panel = await orgsPanel(env, incoming.chatId, userId);
    await client.sendMessage({ chatId: incoming.chatId, text: `${fa.orgCreated(text)}\n\n${panel.text}`, html: panel.html, keyboard: panel.keyboard });
    return true;
  }

  if (flow.step === "await_event_edit") {
    const eventId = typeof context.eventId === "string" ? context.eventId : undefined;
    const which = typeof context.which === "string" ? context.which : "";
    if (!eventId || !which) return false;
    const event = await eventOperatorPanelGate(env, eventId, userId);
    if (!event) return false;
    const patch: Parameters<typeof updateEvent>[2] = {};
    if (which === "title") {
      if (text.length < 2 || text.length > 120) { await client.sendMessage({ chatId: incoming.chatId, text: "عنوان فعالیت باید بین ۲ تا ۱۲۰ کاراکتر باشد.", keyboard: [[{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]] }); return true; }
      patch.title = text;
    } else if (which === "description") {
      patch.description = text.slice(0, 2000);
    } else if (which === "location") {
      patch.location = text.slice(0, 200);
    } else if (DATE_WHENS.includes(which)) {
      const parts = parseJalaliDateTime(text);
      const iso = parts ? jalaliToIso(text) : null;
      if (!parts || !iso) { await client.sendMessage({ chatId: incoming.chatId, text: "تاریخ شمسی معتبر بنویسید (مثلاً ۱۴۰۵/۰۲/۱۵ ۱۰:۰۰).", keyboard: [[{ label: fa.back, callbackData: `${cb.eventEdit}:dates:${eventId}` }]] }); return true; }
      const isReg = which.startsWith("reg_");
      const startIso = which === "starts_at" || which === "reg_starts_at" ? iso : isReg ? event.registrationOpensAt : event.startsAt;
      const endIso = which === "ends_at" || which === "reg_ends_at" ? iso : isReg ? event.registrationClosesAt : event.endsAt;
      const backToDates = [[{ label: fa.back, callbackData: `${cb.eventEdit}:dates:${eventId}` }]];
      if (startIso && endIso && Date.parse(endIso) <= Date.parse(startIso)) {
        await client.sendMessage({ chatId: incoming.chatId, text: isReg ? fa.regWindowInvalid : fa.eventDateOrderInvalid, keyboard: backToDates });
        return true;
      }
      if (jalaliPartsNeedConfirmation(parts)) {
        // Like the birthday/year picker: inferred parts (expanded year,
        // hour-only, defaulted time) must be confirmed before saving.
        await saveFlow(env.DB, userId, incoming.platform, { flow: FLOW_EVENT_BUILDER, step: "await_event_date_confirm", context: { eventId, which, iso } });
        const label = which === "starts_at" ? fa.eventEditStart : which === "ends_at" ? fa.eventEditEnd : which === "reg_starts_at" ? fa.eventEditRegStart : fa.eventEditRegEnd;
        const display = eventDateText(iso);
        await client.sendMessage({
          chatId: incoming.chatId,
          text: fa.crumbLine(fa.crumbEvents, fa.eventDateConfirm(label, display)),
          html: fa.crumbLineHtml(fa.crumbEvents, fa.eventDateConfirmHtml(label, display)),
          keyboard: [[{ label: fa.confirmYes, callbackData: cb.confirmYes }, { label: fa.fixLabel, callbackData: `${cb.eventEdit}:${which}:${eventId}` }]],
        });
        return true;
      }
      if (which === "starts_at") patch.startsAt = iso;
      else if (which === "ends_at") patch.endsAt = iso;
      else if (which === "reg_starts_at") patch.registrationOpensAt = iso;
      else patch.registrationClosesAt = iso;
    } else if (which === "duration_sessions") {
      const digits = toLatinDigits(text).replace(/[^0-9]/g, "");
      const sessions = Number(digits);
      if (!/^\d+$/.test(digits) || sessions < 2 || sessions > 52) {
        await client.sendMessage({ chatId: incoming.chatId, text: fa.eventAskDurationSessions, keyboard: [[{ label: fa.back, callbackData: `${cb.eventEdit}:duration:${eventId}` }]] });
        return true;
      }
      await saveFlow(env.DB, userId, incoming.platform, { flow: FLOW_EVENT_BUILDER, step: "await_duration_covers", context: { eventId, sessions } });
      await client.sendMessage({
        chatId: incoming.chatId,
        text: fa.crumbLine(fa.crumbEvents, fa.durationCoversTitle),
        html: fa.crumbLineHtml(fa.crumbEvents, `<h3>🔁 ${fa.durationCoversTitle}</h3>`),
        keyboard: durationCoversKeyboard(eventId),
      });
      return true;
    } else if (which === "capacity") {
      const digits = text.replace(/[۰-۹٠-٩]/g, (ch) => String(ch.charCodeAt(0) - (ch.charCodeAt(0) >= 0x06f0 ? 0x06f0 : 0x0660)));
      if (text === "نامحدود") { patch.capacityMode = "unlimited"; patch.capacity = null; }
      else if (/^\d+$/.test(digits) && Number(digits) > 0) { patch.capacityMode = "fixed"; patch.capacity = Number(digits); }
      else { await client.sendMessage({ chatId: incoming.chatId, text: fa.eventAskCapacity, keyboard: [[{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]] }); return true; }
    } else if (which === "tags") {
      patch.tags = text.split(/[,،]/).map((t) => t.trim()).filter(Boolean).slice(0, 10);
    } else if (which === "support") {
      const sup = normalizeSupportContact(text);
      if (!sup) { await client.sendMessage({ chatId: incoming.chatId, text: "آیدی معتبر نیست (۵ تا ۳۲ حرف، عدد یا _؛ با @ یا بدون آن).", keyboard: [[{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]] }); return true; }
      patch.supportContact = sup;
    } else {
      return false;
    }
    await updateEvent(env.DB, eventId, patch, userId).catch(async (err) => {
      await client.sendMessage({ chatId: incoming.chatId, text: err instanceof Error ? err.message : String(err), keyboard: [[{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]] });
    });
    await clearFlow(env.DB, userId, incoming.platform);
    const savedPanel = DATE_WHENS.includes(which)
      ? await eventDatesPanel(env, incoming.chatId, userId, eventId)
      : await eventHomePanel(env, incoming.chatId, userId, eventId);
    if (savedPanel) await client.sendMessage(savedPanel);
    else await client.sendMessage({ chatId: incoming.chatId, text: fa.eventSaved, keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]] });
    return true;
  }

  if (flow.step === "await_faq_question") {
    const eventId = typeof context.eventId === "string" ? context.eventId : undefined;
    if (!eventId) return false;
    if (!text || text.length > 200) {
      await client.sendMessage({ chatId: incoming.chatId, text: fa.eventFaqAskQ, keyboard: [[{ label: fa.back, callbackData: `${cb.eventFaqs}:${eventId}` }]] });
      return true;
    }
    await saveFlow(env.DB, userId, incoming.platform, { flow: FLOW_EVENT_BUILDER, step: "await_faq_answer", context: { eventId, question: text } });
    await client.sendMessage({ chatId: incoming.chatId, text: fa.eventFaqAskA, keyboard: [[{ label: fa.back, callbackData: `${cb.eventFaqs}:${eventId}` }]] });
    return true;
  }

  if (flow.step === "await_faq_answer") {
    const eventId = typeof context.eventId === "string" ? context.eventId : undefined;
    const question = typeof context.question === "string" ? context.question : "";
    if (!eventId || !question) return false;
    const added = await addEventFaq(env.DB, eventId, userId, question, text).catch(async (err) => {
      await client.sendMessage({ chatId: incoming.chatId, text: err instanceof Error ? err.message : String(err), keyboard: [[{ label: fa.back, callbackData: `${cb.eventFaqs}:${eventId}` }]] });
      return null;
    });
    if (!added) return true;
    await clearFlow(env.DB, userId, incoming.platform);
    const panel = await eventFaqsPanel(env, incoming.chatId, userId, eventId);
    if (panel) await client.sendMessage({ chatId: incoming.chatId, text: `${fa.eventFaqSaved}\n\n${panel.text}`, html: panel.html, keyboard: panel.keyboard });
    return true;
  }

  if (flow.step === "await_coorg_identifier") {
    const eventId = typeof context.eventId === "string" ? context.eventId : undefined;
    if (!eventId) return false;
    const targetUserId = await findUserByIdentifier(env.DB, text);
    if (!targetUserId) {
      await client.sendMessage({ chatId: incoming.chatId, text: fa.userNotFound, keyboard: [[{ label: fa.back, callbackData: `${cb.eventCoorgs}:${eventId}` }]] });
      return true;
    }
    const added = await addEventCoOrganizer(env.DB, eventId, targetUserId, userId).then(() => true).catch(async (err) => {
      await client.sendMessage({ chatId: incoming.chatId, text: err instanceof Error ? err.message : String(err), keyboard: [[{ label: fa.back, callbackData: `${cb.eventCoorgs}:${eventId}` }]] });
      return false;
    });
    if (!added) return true;
    await clearFlow(env.DB, userId, incoming.platform);
    const panel = await eventCoorgsPanel(env, incoming.chatId, userId, eventId);
    if (panel) await client.sendMessage({ chatId: incoming.chatId, text: `${fa.eventCoorgAdded}\n\n${panel.text}`, html: panel.html, keyboard: panel.keyboard });
    return true;
  }

  if (flow.step === "await_member_identifier") {
    const orgId = typeof context.orgId === "string" ? context.orgId : undefined;
    if (!orgId) return false;
    const targetUserId = await findUserByIdentifier(env.DB, text);
    if (!targetUserId) {
      await client.sendMessage({ chatId: incoming.chatId, text: fa.userNotFound, keyboard: [[{ label: fa.back, callbackData: `${cb.orgMembers}:${orgId}` }]] });
      return true;
    }
    await saveFlow(env.DB, userId, incoming.platform, { flow: FLOW_ORG_BUILDER, step: "await_member_role", context: { orgId, targetUserId } });
    await client.sendMessage({
      chatId: incoming.chatId,
      text: fa.orgMemberAskRole,
      keyboard: [
        [{ label: fa.orgRoleAdmin, callbackData: cb.orgMemberRoleAdmin }, { label: fa.orgRoleRep, callbackData: cb.orgMemberRoleRep }],
        [{ label: fa.back, callbackData: `${cb.orgMembers}:${orgId}` }],
      ],
    });
    return true;
  }

  if (flow.step === "await_crit_values") {
    const eventId = typeof context.eventId === "string" ? context.eventId : undefined;
    const kind = typeof context.kind === "string" ? context.kind : undefined;
    const fieldKey = typeof context.fieldKey === "string" ? context.fieldKey : undefined;
    if (!eventId || (kind !== "hard" && kind !== "priority") || !fieldKey) return false;
    const values = text.split(/[,،]/).map((v) => v.trim()).filter(Boolean).slice(0, 20);
    if (values.length === 0) {
      await client.sendMessage({ chatId: incoming.chatId, text: fa.critAskValues, keyboard: [[{ label: fa.back, callbackData: `${cb.criteria}:${eventId}` }]] });
      return true;
    }
    const added = await addCriterion(env.DB, eventId, userId, fieldKey, kind, values).then(() => true).catch(async (err) => {
      await client.sendMessage({ chatId: incoming.chatId, text: err instanceof Error ? err.message : String(err), keyboard: [[{ label: fa.back, callbackData: `${cb.criteria}:${eventId}` }]] });
      return false;
    });
    if (!added) return false;
    await clearFlow(env.DB, userId, incoming.platform);
    const panel = await criteriaPanel(env, incoming.chatId, userId, eventId);
    if (panel) await client.sendMessage({ chatId: incoming.chatId, text: `${fa.critAdded}\n\n${panel.text}`, html: panel.html, keyboard: panel.keyboard });
    return true;
  }

  if (flow.step === "await_pay_amount" || flow.step === "await_pay_destination" || flow.step === "await_pay_instructions") {
    const eventId = typeof context.eventId === "string" ? context.eventId : undefined;
    if (!eventId) return false;
    if (!text || text.length > 500) {
      await client.sendMessage({ chatId: incoming.chatId, text: fa.paySaved, keyboard: [[{ label: fa.back, callbackData: `${cb.paySettings}:${eventId}` }]] });
      return true;
    }
    const field = flow.step === "await_pay_amount" ? "paymentAmountText" : flow.step === "await_pay_destination" ? "paymentDestination" : "paymentInstructions";
    await updateCommConfig(env.DB, eventId, { [field]: text }, userId);
    await clearFlow(env.DB, userId, incoming.platform);
    const panel = await paySettingsPanel(env, incoming.chatId, userId, eventId);
    if (panel) await client.sendMessage({ chatId: incoming.chatId, text: `${fa.paySaved}\n\n${panel.text}`, html: panel.html, keyboard: panel.keyboard });
    return true;
  }

  if (flow.step === "await_refund_threshold") {
    const eventId = typeof context.eventId === "string" ? context.eventId : undefined;
    if (!eventId) return false;
    const digits = toLatinDigits(text).replace(/[^0-9]/g, "");
    if (!/^\d+$/.test(digits) || Number(digits) < 1) {
      await client.sendMessage({ chatId: incoming.chatId, text: fa.refundAskThreshold, keyboard: [[{ label: fa.back, callbackData: `${cb.commConfig}:${eventId}` }]] });
      return true;
    }
    await updateCommConfig(env.DB, eventId, { refundRule: "min_participants", refundThreshold: Number(digits) }, userId);
    await clearFlow(env.DB, userId, incoming.platform);
    const panel = await commConfigPanel(env, incoming.chatId, userId, eventId);
    if (panel) await client.sendMessage({ chatId: incoming.chatId, text: `${fa.paySaved}\n\n${panel.text}`, html: panel.html, keyboard: panel.keyboard });
    return true;
  }

  if (flow.step === "await_ann_text") {
    const eventId = typeof context.eventId === "string" ? context.eventId : undefined;
    const segment = typeof context.segment === "string" ? context.segment : undefined;
    if (!eventId || !segment) return false;
    if (!text || text.length > 2000) {
      await client.sendMessage({ chatId: incoming.chatId, text: fa.annAskText, keyboard: [[{ label: fa.back, callbackData: `${cb.announce}:${eventId}` }]] });
      return true;
    }
    await saveFlow(env.DB, userId, incoming.platform, { flow: FLOW_EVENT_BUILDER, step: "event_announce", context: { eventId, segment, annText: text } });
    await client.sendMessage({
      chatId: incoming.chatId,
      text: `${fa.annTitle} — ${SEGMENT_LABEL[segment] ?? segment}\n\n${text}\n\n${fa.annSendPreview ?? ""}`.trim(),
      keyboard: [[{ label: fa.annSend, callbackData: cb.annSend, style: "success" }], [{ label: fa.back, callbackData: `${cb.announce}:${eventId}` }]],
    });
    return true;
  }

  if (flow.step === "await_reminder_text") {
    const eventId = typeof context.eventId === "string" ? context.eventId : undefined;
    if (!eventId || !text || text.length > 1000) return false;
    await saveFlow(env.DB, userId, incoming.platform, { flow: FLOW_EVENT_BUILDER, step: "await_reminder_when", context: { eventId, reminderText: text } });
    await client.sendMessage({ chatId: incoming.chatId, text: fa.crumbLine(fa.crumbEvents, fa.reminderAskWhen), keyboard: [[{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]] });
    return true;
  }

  if (flow.step === "await_reminder_when") {
    const eventId = typeof context.eventId === "string" ? context.eventId : undefined;
    if (!eventId) return false;
    const parts = parseJalaliDateTime(text);
    const iso = parts ? jalaliToIso(text) : null;
    if (!parts || !iso) {
      await client.sendMessage({ chatId: incoming.chatId, text: "تاریخ شمسی معتبر بنویسید (مثلاً ۱۴۰۵/۰۹/۲۸ ۰۹:۰۰).", keyboard: [[{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]] });
      return true;
    }
    await scheduleMessage(env.DB, { userId, platform: "", chatId: "", kind: "event_reminder", eventId, dueAt: iso });
    await clearFlow(env.DB, userId, incoming.platform);
    await client.sendMessage({ chatId: incoming.chatId, text: fa.reminderScheduled, keyboard: [[{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]] });
    return true;
  }

  if (flow.step === "await_resched_when") {
    const eventId = typeof context.eventId === "string" ? context.eventId : undefined;
    if (!eventId) return false;
    const parts = parseJalaliDateTime(text);
    const iso = parts ? jalaliToIso(text) : null;
    if (!parts || !iso) {
      await client.sendMessage({ chatId: incoming.chatId, text: "تاریخ شمسی معتبر بنویسید (مثلاً ۱۴۰۵/۰۹/۲۸ ۱۰:۰۰).", keyboard: [[{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]] });
      return true;
    }
    await updateEvent(env.DB, eventId, { startsAt: iso }, userId).catch(() => null);
    await clearFlow(env.DB, userId, incoming.platform);
    // Notifying participants (§8.4) via the proposal used for reminders.
    const apps = await listApplicationsByEvent(env.DB, eventId);
    for (const uid of [...new Set(apps.filter((a) => ["submitted", "approved", "confirmed", "waitlisted"].includes(a.status)).map((a) => a.userId))]) {
      await sendToUser(env, uid, `${fa.rescheduleNotice}`);
    }
    await client.sendMessage({ chatId: incoming.chatId, text: fa.eventSaved, keyboard: [[{ label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]] });
    return true;
  }

  if (flow.step === "await_reps_position") {
    const orgId = typeof context.orgId === "string" ? context.orgId : undefined;
    const role = typeof context.role === "string" ? context.role : undefined;
    if (!orgId || (role !== "admin" && role !== "representative")) return false;
    await saveFlow(env.DB, userId, incoming.platform, { flow: FLOW_ORG_BUILDER, step: "await_reps_reason", context: { orgId, role, position: text.slice(0, 200) } });
    await client.sendMessage({ chatId: incoming.chatId, text: fa.crumbLine(fa.crumbInfo, fa.repsAskReason), keyboard: [[{ label: fa.back, callbackData: `${cb.orgHome}:${orgId}` }]] });
    return true;
  }

  if (flow.step === "await_reps_reason") {
    const orgId = typeof context.orgId === "string" ? context.orgId : undefined;
    const role = typeof context.role === "string" ? context.role : undefined;
    const position = typeof context.position === "string" ? context.position : undefined;
    if (!orgId || (role !== "admin" && role !== "representative")) return false;
    const created = await createRepApplication(env.DB, userId, orgId, role, position || undefined, text.slice(0, 500)).catch(async (err) => {
      await client.sendMessage({ chatId: incoming.chatId, text: err instanceof Error ? err.message : String(err), keyboard: [[{ label: fa.back, callbackData: `${cb.orgHome}:${orgId}` }]] });
      return null;
    });
    if (!created) return true;
    // Notify the org's admins (manual decision, §16.2); owner if first admin.
    const members = await listOrganizationMembers(env.DB, orgId).catch(() => [] as Awaited<ReturnType<typeof listOrganizationMembers>>);
    const admins = members.filter((m) => m.role === "admin");
    const orgs = await listOrganizations(env.DB);
    const orgName = orgs.find((o) => o.id === orgId)?.name ?? "";
    const notifyText = `📥 درخواست نمایندگی جدید برای «${orgName}»: ${role === "admin" ? fa.orgRoleAdmin : fa.orgRoleRep}${position ? ` — ${position}` : ""}\n\n${text.slice(0, 500)}`;
    if (admins.length > 0) {
      for (const a of admins) await sendToUser(env, a.userId, notifyText).catch(() => undefined);
    }
    await clearFlow(env.DB, userId, incoming.platform);
    await client.sendMessage({ chatId: incoming.chatId, text: fa.crumbLine(fa.crumbInfo, fa.repsSent), keyboard: [[{ label: fa.back, callbackData: cb.myOrgs }]] });
    return true;
  }

  if (flow.step === "await_old_name") {
    if (text.length < 1 || text.length > 120) {
      await client.sendMessage({ chatId: incoming.chatId, text: fa.ownerAskOrgName, keyboard: [[{ label: fa.back, callbackData: cb.ownerPanel }]] });
      return true;
    }
    const org = await createOrganization(env.DB, text).catch(async (err) => {
      await client.sendMessage({ chatId: incoming.chatId, text: err instanceof Error ? err.message : String(err), keyboard: [[{ label: fa.back, callbackData: cb.ownerPanel }]] });
      return null;
    });
    if (!org) return true;
    await saveFlow(env.DB, userId, incoming.platform, { flow: FLOW_ORG_BUILDER, step: "await_old_id", context: { orgId: org.id } });
    await client.sendMessage({ chatId: incoming.chatId, text: fa.ownerAskAdminId, keyboard: [[{ label: fa.back, callbackData: cb.ownerPanel }]] });
    return true;
  }

  if (flow.step === "await_old_id") {
    const orgId = typeof context.orgId === "string" ? context.orgId : undefined;
    if (!orgId) return false;
    const targetUserId = await findUserByIdentifier(env.DB, text);
    if (!targetUserId) {
      await client.sendMessage({ chatId: incoming.chatId, text: fa.userNotFound, keyboard: [[{ label: fa.back, callbackData: cb.ownerPanel }]] });
      return true;
    }
    await addOrganizationMember(env.DB, orgId, targetUserId, "admin").catch(() => null);
    await clearFlow(env.DB, userId, incoming.platform);
    await client.sendMessage({ chatId: incoming.chatId, text: fa.ownerAdminSet, keyboard: [[{ label: fa.ownerPanel, callbackData: cb.ownerPanel }]] });
    return true;
  }

  if (flow.step === "await_meta_title" || flow.step === "await_meta_intro" || flow.step === "await_meta_outro") {
    const formId = typeof context.formId === "string" ? context.formId : undefined;
    const which = flow.step === "await_meta_title" ? "title" : flow.step === "await_meta_intro" ? "intro" : "outro";
    if (!formId) return false;
    if (which === "title") {
      if (text.length < 2 || text.length > 80) {
        await client.sendMessage({ chatId: incoming.chatId, text: "عنوان فرم باید بین ۲ تا ۸۰ کاراکتر باشد.", keyboard: [[{ label: fa.back, callbackData: `${cb.formHome}:${formId}` }]] });
        return true;
      }
      await updateFormMeta(env.DB, formId, { title: text });
    } else if (which === "intro") {
      if (text.length > 1000) {
        await client.sendMessage({ chatId: incoming.chatId, text: "مقدمه حداکثر ۱۰۰۰ کاراکتر می‌تواند باشد.", keyboard: [[{ label: fa.back, callbackData: `${cb.formHome}:${formId}` }]] });
        return true;
      }
      await updateFormMeta(env.DB, formId, { description: text });
    } else {
      if (text.length > 1000) {
        await client.sendMessage({ chatId: incoming.chatId, text: "متن پایان حداکثر ۱۰۰۰ کاراکتر می‌تواند باشد.", keyboard: [[{ label: fa.back, callbackData: `${cb.formHome}:${formId}` }]] });
        return true;
      }
      await updateFormMeta(env.DB, formId, { outro: text });
    }
    const home = await formHomePanel(env, incoming.chatId, userId, formId);
    await clearFlow(env.DB, userId, incoming.platform);
    if (home) await client.sendMessage(home);
    else await client.sendMessage({
      chatId: incoming.chatId,
      text: fa.formMetaSaved,
      keyboard: [[{ label: fa.back, callbackData: `${cb.formHome}:${formId}` }]],
    });
    return true;
  }

  if (flow.step === "await_label") {
    const fieldType = context.fieldType as FormFieldType | undefined;
    const existingFields = Array.isArray(context.existingFields) ? (context.existingFields as FormFieldDefinition[]) : [];
    if (!fieldType) return false;
    if (text.length < 1 || text.length > 200) {
      await client.sendMessage({ chatId: incoming.chatId, text: "متن سوال باید بین ۱ تا ۲۰۰ کاراکتر باشد.", keyboard: [[{ label: fa.back, callbackData: typeof context.formId === "string" ? `${cb.formHome}:${context.formId}` : cb.myEvents }]] });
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
      await client.sendMessage({ chatId: incoming.chatId, text: fa.formAskOptions, keyboard: [[{ label: fa.back, callbackData: typeof context.formId === "string" ? `${cb.formHome}:${context.formId}` : cb.myEvents }]] });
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
    const fileDoc = msg.document ?? msg.photo?.at(-1);
    const incoming: IncomingMessage = {
      platform,
      platformUserId: String(msg.from.id),
      chatId: String(msg.chat.id),
      text: msg.text ?? msg.caption ?? "",
      username: msg.from.username,
      firstName: msg.from.first_name,
      lastName: msg.from.last_name,
      senderName: [msg.from.first_name, msg.from.last_name].filter(Boolean).join(" ") || undefined,
      ...(fileDoc ? { file: { fileId: fileDoc.file_id, fileName: msg.document?.file_name, mimeType: msg.document?.mime_type, fileSize: msg.document?.file_size } } : {}),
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
        keyboard: mainMenuKeyboard(),
      });
      return;
    }

    const user = await ensureUser(env.DB, incoming);
    const userId = user.id;
    const flow = await getFlow(env.DB, userId, platform);

    if (flow?.flow === FLOW_FEEDBACK && !text.startsWith("/")) {
      if (await advanceFeedback(env, client, incoming, userId, flow)) return;
    }
    if (flow?.flow === FLOW_REGISTRATION && !text.startsWith("/")) {
      if (await advanceRegistration(env, client, incoming, userId, flow)) return;
    }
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
          await client.sendMessage({ chatId: incoming.chatId, text: fa.recoverAskOld, keyboard: [[{ label: fa.back, callbackData: cb.advanced }]] });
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
          if (err) { await client.sendMessage({ chatId: incoming.chatId, text: err, keyboard: [[{ label: fa.backToEditGrid, callbackData: cb.editProfile }]] }); return; }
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
            await client.sendMessage({ chatId: incoming.chatId, text: parsed, keyboard: [[{ label: fa.backToEditGrid, callbackData: cb.editProfile }]] });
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
          await client.sendMessage({ chatId: incoming.chatId, text: err, keyboard: [[{ label: fa.backToEditGrid, callbackData: cb.editProfile }]] });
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
      const prev = await getFlow(env.DB, userId, platform);
      const kept = prev?.flow === FLOW_DISCOVERY && Array.isArray(prev.context.selectedTags) ? (prev.context.selectedTags as string[]) : [];
      await saveFlow(env.DB, userId, platform, { flow: FLOW_DISCOVERY, step: "browse", context: { selectedTags: kept } });
      await editOrSend(client, chatId, messageId, await discoveryPanel(env, chatId, kept));
      await answer();
      return;
    }
    if (parsed.kind === "findTags") {
      const prev = await getFlow(env.DB, userId, platform);
      const kept = prev?.flow === FLOW_DISCOVERY && Array.isArray(prev.context.selectedTags) ? (prev.context.selectedTags as string[]) : [];
      await saveFlow(env.DB, userId, platform, { flow: FLOW_DISCOVERY, step: "browse", context: { selectedTags: kept } });
      await editOrSend(client, chatId, messageId, await tagPanel(env, chatId, kept));
      await answer();
      return;
    }
    if (parsed.kind === "myEvents") {
      await editOrSend(client, chatId, messageId, await myEventsPanel(env, chatId, userId, parsed.page, parsed.archived));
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
      const prev = await getFlow(env.DB, userId, platform);
      const returnToEventId = prev?.flow === FLOW_EVENT_BUILDER && typeof prev.context.eventId === "string" ? prev.context.eventId : undefined;
      await saveFlow(env.DB, userId, platform, { flow: FLOW_ORG_BUILDER, step: "await_org_name", context: returnToEventId ? { returnToEventId } : {} });
      await editOrSend(client, chatId, messageId, {
        text: fa.crumbLine(fa.crumbCreate, fa.orgAskName),
        html: fa.crumbLineHtml(fa.crumbCreate, `<h3>🏢 ${fa.orgAskName}</h3>`),
        keyboard: [[{ label: fa.back, callbackData: returnToEventId ? `${cb.eventOrgs}:${returnToEventId}` : cb.myOrgs }]],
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
      await saveFlow(env.DB, userId, platform, { flow: FLOW_ORG_BUILDER, step: "org_home", context: { orgId: parsed.orgId } });
      const panel = await orgHomePanel(env, chatId, userId, parsed.orgId);
      if (!panel) {
        await editOrSend(client, chatId, messageId, { text: fa.orgEmpty, keyboard: [[{ label: fa.back, callbackData: cb.info }]] });
      } else {
        await editOrSend(client, chatId, messageId, panel);
      }
      await answer();
      return;
    }
    if (parsed.kind === "orgApprove" || parsed.kind === "orgReject") {
      const prev = await getFlow(env.DB, userId, platform);
      const preferred = prev?.flow === FLOW_ORG_BUILDER && typeof prev.context.orgId === "string" ? prev.context.orgId : undefined;
      const orgId = await resolveOrgForEvent(env, userId, parsed.eventId, preferred);
      if (!orgId) {
        await editOrSend(client, chatId, messageId, { text: fa.orgModerateDenied, keyboard: [[{ label: fa.back, callbackData: cb.info }]] });
        await answer();
        return;
      }
      await decideAssociation(env.DB, parsed.eventId, orgId, parsed.kind === "orgApprove" ? "approved" : "rejected", userId).catch(async (err) => {
        await editOrSend(client, chatId, messageId, { text: err instanceof Error ? err.message : String(err), keyboard: [[{ label: fa.back, callbackData: cb.info }]] });
      });
      await saveFlow(env.DB, userId, platform, { flow: FLOW_ORG_BUILDER, step: "org_home", context: { orgId } });
      const panel = await orgHomePanel(env, chatId, userId, orgId);
      if (panel) await editOrSend(client, chatId, messageId, { text: `${fa.orgDecided}\n\n${panel.text}`, html: panel.html, keyboard: panel.keyboard });
      await answer();
      return;
    }
    if (parsed.kind === "eventForms") {
      await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "event_forms", context: { eventId: parsed.eventId, page: parsed.page } });
      const panel = await eventFormsPanel(env, chatId, userId, parsed.eventId, parsed.page);
      if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.eventFormEmpty, keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      await answer();
      return;
    }
    if (parsed.kind === "eventFormCreate") {
      const prev = await getFlow(env.DB, userId, platform);
      const eventId = prev?.flow === FLOW_EVENT_BUILDER && typeof prev.context.eventId === "string" ? prev.context.eventId : undefined;
      if (!eventId) {
        await editOrSend(client, chatId, messageId, { text: fa.formsEmpty, keyboard: [[{ label: fa.myEvents, callbackData: cb.myEvents }]] });
        await answer();
        return;
      }
      await saveFlow(env.DB, userId, platform, { flow: FLOW_FORM_BUILDER, step: "await_title", context: { eventId } });
      await editOrSend(client, chatId, messageId, {
        text: fa.crumbLine(fa.crumbForms, fa.formAskTitle),
        html: fa.crumbLineHtml(fa.crumbForms, `<h3>📝 ساخت فرم جدید</h3><p>${fa.formAskTitle}</p>`),
        keyboard: [[{ label: fa.back, callbackData: `${cb.eventForms}:${eventId}` }]],
      });
      await answer();
      return;
    }
    if (parsed.kind === "eventRegister") {
      const panel = await eventRegisterPanel(env, chatId, userId, parsed.eventId);
      if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.findEmpty, keyboard: [[{ label: fa.back, callbackData: cb.find }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      await answer();
      return;
    }
    if (parsed.kind === "eventHome" || parsed.kind === "eventDetail" || parsed.kind === "eventOrgs") {
      if (parsed.kind === "eventHome") {
        const panel = await eventHomePanel(env, chatId, userId, parsed.eventId);
        if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.eventNoOrgs, keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      } else if (parsed.kind === "eventDetail") {
        const panel = await eventDetailPanel(env, chatId, parsed.eventId, userId);
        if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.findEmpty, keyboard: [[{ label: fa.back, callbackData: cb.find }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      } else {
        await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "event_orgs", context: { eventId: parsed.eventId } });
        const panel = await eventOrgsPanel(env, chatId, userId, parsed.eventId);
        if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.eventNoOrgs, keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      }
      await answer();
      return;
    }
    if (parsed.kind === "eventEdit") {
      const event = await getEventWithAssociations(env.DB, parsed.eventId);
      if (!event || !(await isEventOperator(env.DB, event, userId))) {
        await editOrSend(client, chatId, messageId, { text: fa.eventNoOrgs, keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]] });
      } else if (parsed.which === "form") {
        const panel = await eventFormsPanel(env, chatId, userId, parsed.eventId);
        if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.eventFormEmpty, keyboard: [[{ label: fa.back, callbackData: `${cb.eventHome}:${parsed.eventId}` }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      } else if (parsed.which === "dates") {
        await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "event_dates", context: { eventId: parsed.eventId } });
        const panel = await eventDatesPanel(env, chatId, userId, parsed.eventId);
        if (panel) await editOrSend(client, chatId, messageId, panel);
      } else if (parsed.which === "duration") {
        await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "event_duration", context: { eventId: parsed.eventId } });
        await editOrSend(client, chatId, messageId, {
          text: fa.crumbLine(fa.crumbEvents, `${fa.eventEditDuration}: ${durationText(event)}`),
          html: fa.crumbLineHtml(fa.crumbEvents, `<h3>🔁 ${fa.eventEditDuration}</h3><p>${escHtml(durationText(event))}</p>`),
          keyboard: eventDurationKeyboard(parsed.eventId),
        });
      } else {
        const prompt = parsed.which === "title" ? fa.eventAskTitle : parsed.which === "description" ? fa.eventAskDesc : parsed.which === "location" ? fa.eventAskLocation : parsed.which === "starts_at" ? fa.eventAskStart : parsed.which === "ends_at" ? fa.eventAskEnd : parsed.which === "reg_starts_at" ? fa.eventAskRegStart : parsed.which === "reg_ends_at" ? fa.eventAskRegEnd : parsed.which === "capacity" ? fa.eventAskCapacity : parsed.which === "tags" ? fa.eventAskTags : fa.eventAskSupport;
        const current =
          parsed.which === "title" ? event.title :
          parsed.which === "description" ? event.description :
          parsed.which === "location" ? event.location :
          parsed.which === "starts_at" ? (event.startsAt ? eventDateText(event.startsAt) : null) :
          parsed.which === "ends_at" ? (event.endsAt ? eventDateText(event.endsAt) : null) :
          parsed.which === "reg_starts_at" ? (event.registrationOpensAt ? eventDateText(event.registrationOpensAt) : null) :
          parsed.which === "reg_ends_at" ? (event.registrationClosesAt ? eventDateText(event.registrationClosesAt) : null) :
          parsed.which === "capacity" ? (event.capacityMode === "fixed" ? toPersianDigits(String(event.capacity ?? 0)) : fa.capacityUnlimited) :
          parsed.which === "tags" ? (event.tags.length ? event.tags.join("، ") : null) :
          event.supportContact;
        const clearable = parsed.which !== "title";
        const hasValue = parsed.which === "capacity" ? event.capacityMode === "fixed" : !!current;
        await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "await_event_edit", context: { eventId: parsed.eventId, which: parsed.which } });
        const kb: OutgoingMessage["keyboard"] = [];
        if (clearable && hasValue) kb.push([{ label: fa.clearField, callbackData: cb.eventClear1, style: "danger" }]);
        kb.push([{ label: fa.back, callbackData: DATE_WHENS.includes(parsed.which) ? `${cb.eventEdit}:dates:${parsed.eventId}` : `${cb.eventHome}:${parsed.eventId}` }]);
        await editOrSend(client, chatId, messageId, {
          text: fa.crumbLine(fa.crumbEvents, `${current ? `${fa.currentValue(current)}\n\n` : ""}${prompt}`),
          html: fa.crumbLineHtml(fa.crumbEvents, `${current ? `<p>${fa.currentValue(escHtml(current))}</p>` : ""}<h3>✏️ ${escHtml(prompt)}</h3>`),
          keyboard: kb,
        });
      }
      await answer();
      return;
    }
    if (parsed.kind === "eventClear1" || parsed.kind === "eventClear2" || parsed.kind === "eventClearExec") {
      const flow = await getFlow(env.DB, userId, platform);
      const eventId = typeof flow?.context.eventId === "string" ? flow.context.eventId : undefined;
      const which = typeof flow?.context.which === "string" ? flow.context.which : "";
      if (eventId) {
        if (parsed.kind !== "eventClear1") {
          const clearedPatch: Parameters<typeof updateEvent>[2] =
            which === "description" ? { description: null } :
            which === "location" ? { location: null } :
            which === "starts_at" ? { startsAt: null } :
            which === "ends_at" ? { endsAt: null } :
            which === "reg_starts_at" ? { registrationOpensAt: null } :
            which === "reg_ends_at" ? { registrationClosesAt: null } :
            which === "capacity" ? { capacityMode: "unlimited", capacity: null } :
            which === "tags" ? { tags: [] } :
            which === "support" ? { supportContact: null } : {};
          await updateEvent(env.DB, eventId, clearedPatch, userId).catch(() => undefined);
          await clearFlow(env.DB, userId, platform);
          const panel = DATE_WHENS.includes(which)
            ? await eventDatesPanel(env, chatId, userId, eventId)
            : await eventHomePanel(env, chatId, userId, eventId);
          toastText = fa.eventSaved;
          if (panel) await editOrSend(client, chatId, messageId, panel);
        } else {
          await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "await_event_clear1", context: { eventId, which } });
          await editOrSend(client, chatId, messageId, {
            text: fa.crumbLine(fa.crumbEvents, fa.clearAsk1),
            html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${fa.clearAsk1}</h3>`),
            keyboard: [[{ label: fa.clearConfirm1, callbackData: cb.eventClear2, style: "danger" }, { label: fa.back, callbackData: `${cb.eventHome}:${eventId}` }]],
          });
        }
      }
      await answer();
      return;
    }
    if (parsed.kind === "eventOrgToggle") {
      // Single-id callback; the event comes from the orgs-panel flow.
      const flow = await getFlow(env.DB, userId, platform);
      const eventId = flow?.flow === FLOW_EVENT_BUILDER && typeof flow.context.eventId === "string" ? flow.context.eventId : undefined;
      if (eventId) {
        const event = await getEventWithAssociations(env.DB, eventId);
        if (event && (await isEventOperator(env.DB, event, userId))) {
          const linked = event.associations.some((a) => a.organizationId === parsed.orgId);
          await setEventOrganization(env.DB, eventId, parsed.orgId, !linked);
          const panel = await eventOrgsPanel(env, chatId, userId, eventId);
          if (panel) await editOrSend(client, chatId, messageId, panel);
        }
      } else {
        await editOrSend(client, chatId, messageId, await orgsPanel(env, chatId, userId));
      }
      await answer();
      return;
    }
    if (parsed.kind === "durationOne" || parsed.kind === "durationMulti" || parsed.kind === "durationRecurring" || parsed.kind === "durationWhole" || parsed.kind === "durationPerSession") {
      const flow = await getFlow(env.DB, userId, platform);
      const eventId = typeof flow?.context.eventId === "string" ? flow.context.eventId : undefined;
      if (eventId) {
        const event = await getEventWithAssociations(env.DB, eventId);
        if (event && (await isEventOperator(env.DB, event, userId))) {
          if (parsed.kind === "durationRecurring") {
            const curSessions = event.durationConfig?.sessions;
            await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "await_event_edit", context: { eventId, which: "duration_sessions" } });
            await editOrSend(client, chatId, messageId, {
              text: fa.crumbLine(fa.crumbEvents, `${curSessions ? `${fa.currentValue(toPersianDigits(String(curSessions)))}\n\n` : ""}${fa.eventAskDurationSessions}`),
              html: fa.crumbLineHtml(fa.crumbEvents, `${curSessions ? `<p>${fa.currentValue(toPersianDigits(String(curSessions)))}</p>` : ""}<h3>🔁 ${escHtml(fa.eventAskDurationSessions)}</h3>`),
              keyboard: [[{ label: fa.back, callbackData: `${cb.eventEdit}:duration:${eventId}` }]],
            });
          } else if (parsed.kind === "durationWhole" || parsed.kind === "durationPerSession") {
            const sessions = typeof flow?.context.sessions === "number" ? flow.context.sessions : event.durationConfig?.sessions;
            if (sessions) {
              await updateEvent(env.DB, eventId, { durationPattern: "recurring", durationConfig: { sessions, registrationCovers: parsed.kind === "durationWhole" ? "whole_series" : "per_session" } }, userId).catch(() => undefined);
              await clearFlow(env.DB, userId, platform);
              const panel = await eventDatesPanel(env, chatId, userId, eventId);
              toastText = fa.eventSaved;
              if (panel) await editOrSend(client, chatId, messageId, panel);
              await answer();
              return;
            }
            await editOrSend(client, chatId, messageId, { text: fa.eventAskDurationSessions, keyboard: [[{ label: fa.back, callbackData: `${cb.eventEdit}:duration:${eventId}` }]] });
          } else {
            await updateEvent(env.DB, eventId, { durationPattern: parsed.kind === "durationOne" ? "one_day" : "multi_day", durationConfig: null }, userId).catch(() => undefined);
            await clearFlow(env.DB, userId, platform);
            const panel = await eventDatesPanel(env, chatId, userId, eventId);
            toastText = fa.eventSaved;
            if (panel) await editOrSend(client, chatId, messageId, panel);
          }
        }
      }
      await answer();
      return;
    }
    if (parsed.kind === "eventPublish") {
      const result = await publishEvent(env.DB, parsed.eventId, userId).catch(async (err) => {
        await editOrSend(client, chatId, messageId, {
          text: fa.eventPublishBlocked(err instanceof Error ? err.message : String(err)),
          keyboard: [
            [{ label: fa.eventOrgs, callbackData: `${cb.eventOrgs}:${parsed.eventId}` }],
            [{ label: fa.back, callbackData: `${cb.eventHome}:${parsed.eventId}` }],
          ],
        });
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
      if (event && (await isEventOperator(env.DB, event, userId))) {
        let failed: string | null = null;
        await unpublishEvent(env.DB, parsed.eventId, userId).catch((err) => { failed = err instanceof Error ? err.message : String(err); });
        const panel = await eventHomePanel(env, chatId, userId, parsed.eventId);
        if (panel) await editOrSend(client, chatId, messageId, { text: failed ?? fa.eventUnpublished, keyboard: panel.keyboard });
      }
      await answer();
      return;
    }
    if (parsed.kind === "eventCancelAsk" || parsed.kind === "eventCancelAsk2") {
      const ask = parsed.kind === "eventCancelAsk" ? fa.eventCancelAsk1 : fa.eventCancelAsk2;
      const btn = parsed.kind === "eventCancelAsk"
        ? { label: fa.eventCancelConfirm, callbackData: `${cb.eventCancelAsk}:${parsed.eventId}`, style: "danger" as const }
        : { label: fa.eventCancelFinal, callbackData: `${cb.eventCancelConfirm}:${parsed.eventId}`, style: "danger" as const };
      await editOrSend(client, chatId, messageId, {
        text: fa.crumbLine(fa.crumbEvents, ask),
        html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${ask}</h3>`),
        keyboard: [[btn, { label: fa.back, callbackData: `${cb.eventHome}:${parsed.eventId}` }]],
      });
      await answer();
      return;
    }
    if (parsed.kind === "eventCancelConfirm") {
      const launched = await listApplicationsByEvent(env.DB, parsed.eventId).catch(() => [] as StoredApplication[]);
      const result = await cancelEvent(env.DB, parsed.eventId, userId).catch(async (err) => {
        await editOrSend(client, chatId, messageId, { text: err instanceof Error ? err.message : String(err), keyboard: [[{ label: fa.back, callbackData: `${cb.eventHome}:${parsed.eventId}` }]] });
        return null;
      });
      if (result) {
        const panel = await eventHomePanel(env, chatId, userId, parsed.eventId);
        // §8.4: notice the audience + run the shared refund check once per payment.
        const submitted = launched.filter((a) => ["submitted", "under_review", "approved", "confirmed", "waitlisted"].includes(a.status));
        const audience = [...new Set(submitted.map((a) => a.userId))];
        const cfg = await getCommConfig(env.DB, parsed.eventId).catch(() => null);
        for (const a of launched.filter((x) => ["approved", "confirmed"].includes(x.status))) {
          let eligible = false;
          if (cfg) {
            const { refundEligible } = await import("./core/applications");
            const confirmedCount = launched.filter((x) => x.status === "confirmed").length;
            eligible = refundEligible(cfg.refundRule, cfg.refundThreshold, confirmedCount);
          }
          const profile = await getProfile(env.DB, a.userId).catch(() => ({} as Record<string, string | null>));
          await createRefundIfNeeded(env.DB, a.id, eligible, profile.bank_card_number ?? null).catch(() => false);
        }
        for (const uid of audience) await sendToUser(env, uid, fa.eventCancelledNotice);
        if (panel) await editOrSend(client, chatId, messageId, { text: fa.eventCancelled, keyboard: panel.keyboard });
      }      await answer();
      return;
    }
    if (parsed.kind === "eventHide" || parsed.kind === "eventRestore") {
      const hidden = parsed.kind === "eventHide";
      const prev = await getFlow(env.DB, userId, platform);
      const preferred = prev?.flow === FLOW_ORG_BUILDER && typeof prev.context.orgId === "string" ? prev.context.orgId : undefined;
      const orgId = await resolveOrgForEvent(env, userId, parsed.eventId, preferred);
      if (!orgId) {
        await editOrSend(client, chatId, messageId, { text: fa.orgModerateDenied, keyboard: [[{ label: fa.back, callbackData: cb.info }]] });
        await answer();
        return;
      }
      await setEventHidden(env.DB, parsed.eventId, userId, hidden).catch(() => undefined);
      const panel = await orgHomePanel(env, chatId, userId, orgId);
      if (panel) await editOrSend(client, chatId, messageId, panel);
      await answer();
      return;
    }
    if (parsed.kind === "eventFaqs") {
      await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "event_faqs", context: { eventId: parsed.eventId } });
      const panel = await eventFaqsPanel(env, chatId, userId, parsed.eventId);
      if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.eventNoOrgs, keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      await answer();
      return;
    }
    if (parsed.kind === "eventFaqAdd") {
      const flow = await getFlow(env.DB, userId, platform);
      const eventId = flow?.flow === FLOW_EVENT_BUILDER && typeof flow.context.eventId === "string" ? flow.context.eventId : undefined;
      if (eventId && (await eventOperatorPanelGate(env, eventId, userId))) {
        await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "await_faq_question", context: { eventId } });
        await editOrSend(client, chatId, messageId, { text: fa.crumbLine(fa.crumbEvents, fa.eventFaqAskQ), html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${fa.eventFaqs}</h3><p>${fa.eventFaqAskQ}</p>`), keyboard: [[{ label: fa.back, callbackData: `${cb.eventFaqs}:${eventId}` }]] });
      }
      await answer();
      return;
    }
    if (parsed.kind === "eventFaqDelete") {
      const flow = await getFlow(env.DB, userId, platform);
      const eventId = flow?.flow === FLOW_EVENT_BUILDER && typeof flow.context.eventId === "string" ? flow.context.eventId : undefined;
      if (eventId) {
        const err = await deleteEventFaq(env.DB, eventId, parsed.faqId, userId).then(() => null).catch((e) => e instanceof Error ? e.message : String(e));
        const panel = await eventFaqsPanel(env, chatId, userId, eventId);
        if (panel) await editOrSend(client, chatId, messageId, { text: `${err ?? fa.eventFaqDeleted}\n\n${panel.text}`, html: panel.html, keyboard: panel.keyboard });
      }
      await answer();
      return;
    }
    if (parsed.kind === "eventCoorgs") {
      await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "event_coorgs", context: { eventId: parsed.eventId } });
      const panel = await eventCoorgsPanel(env, chatId, userId, parsed.eventId);
      if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.eventNoOrgs, keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      await answer();
      return;
    }
    if (parsed.kind === "eventCoorgAdd") {
      const flow = await getFlow(env.DB, userId, platform);
      const eventId = flow?.flow === FLOW_EVENT_BUILDER && typeof flow.context.eventId === "string" ? flow.context.eventId : undefined;
      const event = eventId ? await getEventWithAssociations(env.DB, eventId) : null;
      if (eventId && event && event.creatorUserId === userId) {
        await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "await_coorg_identifier", context: { eventId } });
        await editOrSend(client, chatId, messageId, { text: fa.crumbLine(fa.crumbEvents, fa.eventCoorgAskId), html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${fa.eventCoorgs}</h3><p>${fa.eventCoorgAskId}</p>`), keyboard: [[{ label: fa.back, callbackData: `${cb.eventCoorgs}:${eventId}` }]] });
      } else if (eventId) {
        await editOrSend(client, chatId, messageId, { text: fa.eventCoorgDenied, keyboard: [[{ label: fa.back, callbackData: `${cb.eventCoorgs}:${eventId}` }]] });
      }
      await answer();
      return;
    }
    if (parsed.kind === "eventCoorgRemove") {
      const flow = await getFlow(env.DB, userId, platform);
      const eventId = flow?.flow === FLOW_EVENT_BUILDER && typeof flow.context.eventId === "string" ? flow.context.eventId : undefined;
      if (eventId) {
        const err = await removeEventCoOrganizer(env.DB, eventId, parsed.userId, userId).then(() => null).catch((e) => e instanceof Error ? e.message : String(e));
        const panel = await eventCoorgsPanel(env, chatId, userId, eventId);
        if (panel) await editOrSend(client, chatId, messageId, { text: `${err ?? fa.eventCoorgRemoved}\n\n${panel.text}`, html: panel.html, keyboard: panel.keyboard });
      }
      await answer();
      return;
    }
    if (parsed.kind === "orgMembers") {
      await saveFlow(env.DB, userId, platform, { flow: FLOW_ORG_BUILDER, step: "org_members", context: { orgId: parsed.orgId } });
      const panel = await orgMembersPanel(env, chatId, userId, parsed.orgId);
      if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.orgAdminOnly, keyboard: [[{ label: fa.back, callbackData: `${cb.orgHome}:${parsed.orgId}` }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      await answer();
      return;
    }
    if (parsed.kind === "orgMemberAdd") {
      const flow = await getFlow(env.DB, userId, platform);
      const orgId = flow?.flow === FLOW_ORG_BUILDER && typeof flow.context.orgId === "string" ? flow.context.orgId : undefined;
      if (orgId && (await getOrganizationRole(env.DB, orgId, userId)) === "admin") {
        await saveFlow(env.DB, userId, platform, { flow: FLOW_ORG_BUILDER, step: "await_member_identifier", context: { orgId } });
        await editOrSend(client, chatId, messageId, { text: fa.crumbLine(fa.crumbInfo, fa.orgMemberAskId), html: fa.crumbLineHtml(fa.crumbInfo, `<h3>${fa.orgMembers}</h3><p>${fa.orgMemberAskId}</p>`), keyboard: [[{ label: fa.back, callbackData: `${cb.orgMembers}:${orgId}` }]] });
      }
      await answer();
      return;
    }
    if (parsed.kind === "orgMemberRemove") {
      const flow = await getFlow(env.DB, userId, platform);
      const orgId = flow?.flow === FLOW_ORG_BUILDER && typeof flow.context.orgId === "string" ? flow.context.orgId : undefined;
      if (orgId) {
        const err = await removeOrganizationMember(env.DB, orgId, parsed.userId, userId).then(() => null).catch((e) => e instanceof Error ? e.message : String(e));
        const panel = await orgMembersPanel(env, chatId, userId, orgId);
        if (panel) await editOrSend(client, chatId, messageId, { text: `${err ?? fa.orgMemberRemoved}\n\n${panel.text}`, html: panel.html, keyboard: panel.keyboard });
        else await editOrSend(client, chatId, messageId, { text: err ?? fa.orgAdminOnly, keyboard: [[{ label: fa.back, callbackData: `${cb.orgHome}:${orgId}` }]] });
      }
      await answer();
      return;
    }
    if (parsed.kind === "orgMemberRole") {
      const flow = await getFlow(env.DB, userId, platform);
      const orgId = flow?.flow === FLOW_ORG_BUILDER && typeof flow.context.orgId === "string" ? flow.context.orgId : undefined;
      const targetUserId = flow?.flow === FLOW_ORG_BUILDER && typeof flow.context.targetUserId === "string" ? flow.context.targetUserId : undefined;
      if (orgId && targetUserId) {
        const err = await addOrganizationMemberByActor(env.DB, orgId, targetUserId, parsed.role, userId).then(() => null).catch((e) => e instanceof Error ? e.message : String(e));
        await saveFlow(env.DB, userId, platform, { flow: FLOW_ORG_BUILDER, step: "org_members", context: { orgId } });
        const panel = await orgMembersPanel(env, chatId, userId, orgId);
        if (panel) await editOrSend(client, chatId, messageId, { text: `${err ?? fa.orgMemberAdded}\n\n${panel.text}`, html: panel.html, keyboard: panel.keyboard });
      }
      await answer();
      return;
    }
    if (parsed.kind === "tagToggle") {
      const allTags = await listTags(env.DB);
      const slug = allTags[parsed.index];
      const flow = await getFlow(env.DB, userId, platform);
      const cur = flow?.flow === FLOW_DISCOVERY && Array.isArray(flow.context.selectedTags) ? [...(flow.context.selectedTags as string[])] : [];
      if (slug) {
        const next = cur.includes(slug) ? cur.filter((x) => x !== slug) : [...cur, slug];
        await saveFlow(env.DB, userId, platform, { flow: FLOW_DISCOVERY, step: "browse", context: { selectedTags: next } });
        await editOrSend(client, chatId, messageId, await tagPanel(env, chatId, next));
      }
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
      // Legacy hub token (old main-menu buttons): straight to your events.
      await editOrSend(client, chatId, messageId, await myEventsPanel(env, chatId, userId, 0));
      await answer();
      return;
    }
    if (parsed.kind === "myForms") {
      await editOrSend(client, chatId, messageId, await formsPanel(env, chatId, userId));
      await answer();
      return;
    }
    if (parsed.kind === "createForm") {
      // Legacy entry (old messages): standalone forms no longer exist.
      await editOrSend(client, chatId, messageId, {
        text: fa.crumbLine(fa.crumbForms, fa.formsEmpty),
        html: fa.crumbLineHtml(fa.crumbForms, `<h3>📝 فرم‌ها</h3><p>${fa.formsEmpty}</p>`),
        keyboard: [[{ label: fa.myEvents, callbackData: cb.myEvents }]],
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
          keyboard: fieldTypeKeyboard(flow.context.formId as string),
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
          keyboard: fieldTypeKeyboard(formId ?? (typeof flow?.context.formId === "string" ? flow.context.formId : undefined)),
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
        keyboard: fieldTypeKeyboard(formId ?? (typeof flow?.context.formId === "string" ? flow.context.formId : undefined)),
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
      if (!form || !(await canOperateForm(env, form, userId))) {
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
            text: fa.crumbLine(fa.crumbForms, fa.formDeleteAsk1),
            html: fa.crumbLineHtml(fa.crumbForms, `<h3>${fa.formDeleteAsk1}</h3>`),
            keyboard: formFieldDeleteKeyboard(parsed.stableKey),
          });
          await answer();
          return;
        }
        const form = await getFormWithDefinition(env.DB, formId);
        const owned = form && (await canOperateForm(env, form, userId)) ? form : null;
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
    if (parsed.kind === "formFieldDeleteConfirm" || parsed.kind === "formFieldDeleteConfirm2") {
      const flow = await getFlow(env.DB, userId, platform);
      const formId = typeof flow?.context.formId === "string" ? flow.context.formId : undefined;
      if (formId) {
        const form = await getFormWithDefinition(env.DB, formId);
        const owned = form && (await canOperateForm(env, form, userId)) ? form : null;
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
      if (!form || !(await canOperateForm(env, form, userId))) {
        await editOrSend(client, chatId, messageId, { text: "این فرم پیدا نشد.", keyboard: [[{ label: fa.back, callbackData: cb.myForms }]] });
      } else {
        const prompt = parsed.which === "title" ? fa.formAskMetaTitle : parsed.which === "intro" ? fa.formAskMetaIntro : fa.formAskMetaOutro;
        const current = parsed.which === "title" ? form.title : parsed.which === "intro" ? form.description : form.outro;
        await saveFlow(env.DB, userId, platform, {
          flow: FLOW_FORM_BUILDER,
          step: parsed.which === "title" ? "await_meta_title" : parsed.which === "intro" ? "await_meta_intro" : "await_meta_outro",
          context: { formId: parsed.formId, which: parsed.which },
        });
        const kb: OutgoingMessage["keyboard"] = [];
        if (parsed.which !== "title" && current) kb.push([{ label: fa.clearField, callbackData: cb.formMetaClear1, style: "danger" }]);
        kb.push([{ label: fa.back, callbackData: `${cb.formHome}:${parsed.formId}` }]);
        await editOrSend(client, chatId, messageId, {
          text: fa.crumbLine(fa.crumbForms, `${current ? `${fa.currentValue(current)}

` : ""}${prompt}`),
          html: fa.crumbLineHtml(fa.crumbForms, `${current ? `<p>${fa.currentValue(escHtml(current))}</p>` : ""}<h3>✏️ ${escHtml(prompt)}</h3>`),
          keyboard: kb,
        });
      }
      await answer();
      return;
    }
    if (parsed.kind === "formMetaClear1" || parsed.kind === "formMetaClear2" || parsed.kind === "formMetaClearExec") {
      const flow = await getFlow(env.DB, userId, platform);
      const formId = typeof flow?.context.formId === "string" ? flow.context.formId : undefined;
      const which = typeof flow?.context.which === "string" ? flow.context.which : "";
      if (formId) {
        if (parsed.kind !== "formMetaClear1") {
          if (which === "intro") await updateFormMeta(env.DB, formId, { description: null });
          else if (which === "outro") await updateFormMeta(env.DB, formId, { outro: null });
          const home = await formHomePanel(env, chatId, userId, formId);
          await clearFlow(env.DB, userId, platform);
          toastText = fa.formMetaSaved;
          if (home) await editOrSend(client, chatId, messageId, home);
        } else {
          await editOrSend(client, chatId, messageId, {
            text: fa.crumbLine(fa.crumbForms, fa.clearAsk1),
            html: fa.crumbLineHtml(fa.crumbForms, `<h3>${fa.clearAsk1}</h3>`),
            keyboard: [[{ label: fa.clearConfirm1, callbackData: cb.formMetaClear2, style: "danger" }, { label: fa.back, callbackData: `${cb.formHome}:${formId}` }]],
          });
        }
      }
      await answer();
      return;
    }
    if (parsed.kind === "formAddField") {
      const form = await getFormWithDefinition(env.DB, parsed.formId);
      if (!form || !(await canOperateForm(env, form, userId))) {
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
          keyboard: fieldTypeKeyboard(parsed.formId),
        });
      }
      await answer();
      return;
    }
    if (parsed.kind === "profileFields") {
      const form = await getFormWithDefinition(env.DB, parsed.formId);
      if (!form || !(await canOperateForm(env, form, userId))) {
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
            await editOrSend(client, chatId, messageId, home ?? { text: fa.formSavedField(label), keyboard: formHomeKeyboard(formId, existing.eventId) });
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
        const profileNow = await getProfile(env.DB, userId);
        const currentDisp = profileNow[field.key] ? displayValue(field, profileNow[field.key]) : null;
        const withCurrent = (plain: string, html: string) => ({
          text: currentDisp ? `${fa.currentValue(currentDisp)}\n\n${plain}` : plain,
          html: currentDisp ? `${fa.currentValue(escHtml(currentDisp))}<p>${html}</p>` : html,
        });
        // Special prompts for year / birthday (each with its example).
        if (field.key === "entry_year") {
          await editOrSend(client, chatId, messageId, {
            ...withCurrent(fa.entryYearPrompt, fa.entryYearPromptHtml),
            keyboard: [[{ label: fa.backToEditGrid, callbackData: cb.editProfile }]],
          });
          await answer();
          return;
        }
        if (field.key === "date_of_birth") {
          await editOrSend(client, chatId, messageId, {
            ...withCurrent(fa.dobPrompt, fa.dobPromptHtml),
            keyboard: [[{ label: fa.backToEditGrid, callbackData: cb.editProfile }]],
          });
          await answer();
          return;
        }
        await editOrSend(client, chatId, messageId, {
          text: currentDisp ? `${fa.currentValue(currentDisp)}\n\n${field.labelFa} را وارد کنید:` : `${field.labelFa} را وارد کنید:`,
          keyboard: [[{ label: fa.backToEditGrid, callbackData: cb.editProfile }]],
        });
        await answer();
        return;
      }
    }
    if (parsed.kind === "confirmYes") {
      const confirmFlow = await getFlow(env.DB, userId, platform);
      if (confirmFlow?.flow === FLOW_EVENT_BUILDER && confirmFlow.step === "await_event_date_confirm" && typeof confirmFlow.context.iso === "string" && typeof confirmFlow.context.which === "string") {
        const eventId = typeof confirmFlow.context.eventId === "string" ? confirmFlow.context.eventId : undefined;
        const which = confirmFlow.context.which;
        if (eventId) {
          const iso = confirmFlow.context.iso;
          const patch: Parameters<typeof updateEvent>[2] =
            which === "starts_at" ? { startsAt: iso } :
            which === "ends_at" ? { endsAt: iso } :
            which === "reg_starts_at" ? { registrationOpensAt: iso } :
            { registrationClosesAt: iso };
          await updateEvent(env.DB, eventId, patch, userId).catch(() => undefined);
          await clearFlow(env.DB, userId, platform);
          toastText = fa.eventSaved;
          const panel = await eventDatesPanel(env, chatId, userId, eventId);
          if (panel) await editOrSend(client, chatId, messageId, panel);
          await answer();
          return;
        }
      }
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
    if (parsed.kind === "info") {
      await editOrSend(client, chatId, messageId, await profilePanel(env, chatId, userId));
      await answer();
      return;
    }

    // --- Registration callbacks (Phase 4) ---
    if (parsed.kind === "myRegs") {
      await editOrSend(client, chatId, messageId, await myRegsPanel(env, chatId, userId));
      await answer();
      return;
    }
    if (parsed.kind === "appStart") {
      const form = await getFormWithDefinition(env.DB, parsed.formId);
      if (!form) { await editOrSend(client, chatId, messageId, { text: fa.eventFormsEmpty, keyboard: [[{ label: fa.back, callbackData: cb.find }]] }); await answer(); return; }
      const eventId = form.eventId;
      if (!eventId) { await editOrSend(client, chatId, messageId, { text: fa.appNoFormYet, keyboard: [[{ label: fa.back, callbackData: cb.find }]] }); await answer(); return; }
      // Eligibility gate before filling (§7): hard criteria block.
      const profile = await getProfile(env.DB, userId);
      const criteria = await listCriteria(env.DB, eventId);
      const eligibility = evaluateEligibility(profile, criteria);
      if (eligibility.hardBlocked) {
        const labels = eligibility.blockedReasons.map((k) => FIELD_BY_KEY.get(k)?.labelFa ?? k).join("، ");
        await editOrSend(client, chatId, messageId, { text: `${fa.appHardBlocked}\n${fa.appHardBlockedFields(labels)}`, keyboard: [[{ label: fa.back, callbackData: cb.find }]] });
        await answer();
        return;
      }
      const app = await getOrCreateDraft(env.DB, eventId, form.id, form.versionId, userId);
      const ctx: RegFlowCtx = { appId: app.id, formId: form.id, eventId, idx: 0 };
      await saveFlow(env.DB, userId, platform, { flow: FLOW_REGISTRATION, step: "fill", context: { appId: ctx.appId, formId: ctx.formId, eventId: ctx.eventId, idx: 0, multiSelected: [] } });
      await regShowField(env, client, chatId, userId, platform, ctx);
      await answer();
      return;
    }
    if (parsed.kind === "appResume") {
      const app = await getApplicationById(env.DB, parsed.applicationId);
      if (app && app.userId === userId && app.status === "in_progress") {
        const ctx: RegFlowCtx = { appId: app.id, formId: app.formId, eventId: app.eventId, idx: 0 };
        const loaded = await regLoad(env, ctx);
        const firstOpen = loaded ? loaded.fields.findIndex((f) => app.answers[f.stableKey] === undefined) : -1;
        ctx.idx = firstOpen < 0 ? loaded!.fields.length : firstOpen;
        await regShowField(env, client, chatId, userId, platform, ctx);
      }
      await answer();
      return;
    }
    if (parsed.kind === "appNext" || parsed.kind === "appBackField" || parsed.kind === "appReuse" || parsed.kind === "appEdit" || parsed.kind === "appOpt" || parsed.kind === "appMulti" || parsed.kind === "appMultiSave" || parsed.kind === "appSubmit") {
      const flow = await getFlow(env.DB, userId, platform);
      const ctx = flow?.context as RegFlowCtx | undefined;
      if (ctx?.appId && flow?.flow === FLOW_REGISTRATION) {
        if (parsed.kind === "appNext") {
          await regAdvance(env, client, chatId, userId, platform, ctx);
        } else if (parsed.kind === "appBackField") {
          await regShowField(env, client, chatId, userId, platform, { ...ctx, idx: Math.max(0, ctx.idx - 1) });
        } else if (parsed.kind === "appReuse") {
          const loaded = await regLoad(env, ctx);
          const field = loaded?.fields[ctx.idx];
          if (field?.profileFieldKey) {
            const profile = await getProfile(env.DB, userId);
            const saved = profile[field.profileFieldKey];
            if (saved) await saveReusedAnswer(env.DB, ctx.appId, field.stableKey, saved);
          }
          await regAdvance(env, client, chatId, userId, platform, ctx);
        } else if (parsed.kind === "appEdit" || parsed.kind === "appOpt" || parsed.kind === "appMulti" || parsed.kind === "appMultiSave") {
          const loaded = await regLoad(env, ctx);
          const field = loaded?.fields[ctx.idx];
          if (!field) { await answer(); return; }
          if (parsed.kind === "appOpt") {
            const options = field.type === "yes_no" ? ["yes", "no"] : field.options ?? [];
            const value = options[parsed.index];
            if (value !== undefined) {
              await saveAnswer(env.DB, ctx.appId, field.stableKey, value);
              await regAdvance(env, client, chatId, userId, platform, { ...ctx, multiSelected: [] });
            }
          } else if (parsed.kind === "appMulti") {
            const options = field.options ?? [];
            const value = options[parsed.index];
            if (value !== undefined) {
              const current = Array.isArray(flow.context.multiSelected) ? [...(flow.context.multiSelected as string[])] : (Array.isArray(loaded?.app.answers[field.stableKey]) ? [...(loaded!.app.answers[field.stableKey] as string[])] : []);
              const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
              await regShowField(env, client, chatId, userId, platform, { ...ctx, multiSelected: next });
            }
          } else if (parsed.kind === "appMultiSave") {
            const selected = Array.isArray(flow.context.multiSelected) ? (flow.context.multiSelected as string[]) : [];
            if (field.required && selected.length === 0) {
              await client.sendMessage({ chatId, text: `پاسخ «${field.label}» الزامی است.`, keyboard: [[{ label: fa.appBackField, callbackData: cb.appBackField }]] });
            } else {
              await saveAnswer(env.DB, ctx.appId, field.stableKey, selected);
              await regAdvance(env, client, chatId, userId, platform, { ...ctx, multiSelected: [] });
            }
          } else if (parsed.kind === "appEdit") {
            await saveFlow(env.DB, userId, platform, { flow: FLOW_REGISTRATION, step: "await_text", context: { appId: ctx.appId, formId: ctx.formId, eventId: ctx.eventId, idx: ctx.idx } });
            await client.sendMessage({ chatId, text: fa.crumbLine(fa.crumbFind, `${field.label}:`), keyboard: [[{ label: fa.appBackField, callbackData: cb.appBackField }]] });
          }
        } else if (parsed.kind === "appSubmit") {
          await regFinish(env, client, chatId, userId, platform, ctx);
        }
      }
      await answer();
      return;
    }
    if (parsed.kind === "appHome") {
      const panel = await appHomePanel(env, chatId, userId, parsed.applicationId);
      if (panel) await editOrSend(client, chatId, messageId, panel);
      await answer();
      return;
    }
    if (parsed.kind === "appWithdraw") {
      const app = await getApplicationById(env.DB, parsed.applicationId);
      if (app && app.userId === userId) {
        const updated = await withdrawApplication(env.DB, app.id, userId).catch(() => null);
        const panel = await appHomePanel(env, chatId, userId, app.id);
        if (panel) { toastText = updated ? fa.appWithdrawn : null; await editOrSend(client, chatId, messageId, panel); }
      }
      await answer();
      return;
    }
    if (parsed.kind === "appCancelOwn") {
      const app = await getApplicationById(env.DB, parsed.applicationId);
      if (app && app.userId === userId) {
        const updated = await cancelOwnApplication(env.DB, app.id, userId).catch(() => null);
        if (updated) {
          // Shared refund-eligibility check (§9.2) — same as event cancellation.
          const cfg = await getCommConfig(env.DB, app.eventId);
          const ev = await getEventWithAssociations(env.DB, app.eventId);
          const confirmedCount = ev ? (await listApplicationsByEvent(env.DB, app.eventId)).filter((a) => a.status === "confirmed").length : 0;
          const { refundEligible } = await import("./core/applications");
          const eligible = refundEligible(cfg.refundRule, cfg.refundThreshold, confirmedCount);
          const profile = await getProfile(env.DB, userId);
          const needsRefund = await createRefundIfNeeded(env.DB, app.id, eligible, profile.bank_card_number ?? null);
          toastText = needsRefund ? fa.appCancelledOwn + " " + fa.refundPending : fa.appCancelledOwn;
        }
        const panel = await appHomePanel(env, chatId, userId, app.id);
        if (panel) await editOrSend(client, chatId, messageId, panel);
      }
      await answer();
      return;
    }
    if (parsed.kind === "appPay") {
      await saveFlow(env.DB, userId, platform, { flow: FLOW_REGISTRATION, step: "await_receipt", context: { appId: parsed.applicationId, formId: "", eventId: "", idx: 0 } });
      await editOrSend(client, chatId, messageId, { text: fa.appPayAsk, keyboard: [[{ label: fa.back, callbackData: `${cb.appHome}:${parsed.applicationId}` }]] });
      await answer();
      return;
    }
    if (parsed.kind === "appReview") {
      const panel = await reviewPanel(env, chatId, userId, parsed.eventId);
      if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.eventNoOrgs, keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      await answer();
      return;
    }
    if (parsed.kind === "appView") {
      const panel = await appViewPanel(env, chatId, userId, parsed.applicationId);
      if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.eventNoOrgs, keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      await answer();
      return;
    }
    if (parsed.kind === "appApprove" || parsed.kind === "appReject" || parsed.kind === "appWait") {
      const decision = parsed.kind === "appApprove" ? "approved" : parsed.kind === "appReject" ? "rejected" : "waitlisted";
      const app0 = await getApplicationById(env.DB, parsed.applicationId);
      const gate0 = app0 ? await eventOperatorPanelGate(env, app0.eventId, userId) : null;
      const decided = app0 && gate0 ? await decideApplication(env.DB, app0.id, decision, userId).catch(() => null) : null;
      const app = app0;
      if (!decided && app0?.status === "waitlisted" && decision === "approved") {
        toastText = fa.appPromote; // hint: promote from the waitlist first
      }
      if (decided) {
        toastText = fa.appDecided;
        await notifyApplicantDecision(env, decided);
        const panel = await appViewPanel(env, chatId, userId, decided.id);
        if (panel) await editOrSend(client, chatId, messageId, panel);
      } else {
        await editOrSend(client, chatId, messageId, { text: fa.appNeedsDecision, keyboard: [[{ label: fa.back, callbackData: `${cb.appReview}:${app?.eventId ?? ""}` }]] });
      }
      await answer();
      return;
    }
    if (parsed.kind === "appPromote") {
      // §10: the creator decides who is invited; never auto-promote silently.
      if (!(await eventOperatorPanelGate(env, parsed.eventId, userId))) { await answer(); return; }
      const queue = await listReviewQueue(env.DB, parsed.eventId);
      const head = queue.find((a) => a.status === "waitlisted") ?? null;
      if (head) {
        const promoted = await promoteWaitlisted(env.DB, head.id, userId).catch(() => null);
        if (promoted) {
          toastText = fa.appDecided;
          await notifyApplicantDecision(env, promoted);
        }
      }
      const panel = await reviewPanel(env, chatId, userId, parsed.eventId);
      if (panel) await editOrSend(client, chatId, messageId, panel);
      await answer();
      return;
    }
    if (parsed.kind === "payVerify" || parsed.kind === "payReject") {
      const app0 = await getApplicationById(env.DB, parsed.applicationId);
      const gate0 = app0 ? await eventOperatorPanelGate(env, app0.eventId, userId) : null;
      if (!gate0) { await answer(); return; }
      const ok = parsed.kind === "payVerify";
      await verifyPayment(env.DB, parsed.applicationId, userId, ok).catch(() => null);
      toastText = ok ? fa.appPayVerified : fa.appPayRejected;
      const app = await getApplicationById(env.DB, parsed.applicationId);
      if (app) await notifyApplicantPayment(env, app, ok);
      const panel = await appViewPanel(env, chatId, userId, parsed.applicationId);
      if (panel) await editOrSend(client, chatId, messageId, panel);
      await answer();
      return;
    }
    if (parsed.kind === "refundNext") {
      const app0 = await getApplicationById(env.DB, parsed.applicationId);
      if (!app0 || !(await eventOperatorPanelGate(env, app0.eventId, userId))) { await answer(); return; }
      const refund = await getRefund(env.DB, parsed.applicationId);
      if (refund && refund.state !== "completed") {
        await advanceRefund(env.DB, parsed.applicationId, userId, refund.state === "pending" ? "processing" : "completed").catch(() => null);
      }
      const panel = await appViewPanel(env, chatId, userId, parsed.applicationId);
      if (panel) await editOrSend(client, chatId, messageId, panel);
      await answer();
      return;
    }
    if (parsed.kind === "attendYes" || parsed.kind === "attendNo") {
      const app0 = await getApplicationById(env.DB, parsed.applicationId);
      if (!app0 || !(await eventOperatorPanelGate(env, app0.eventId, userId))) { await answer(); return; }
      await markAttendance(env.DB, parsed.applicationId, userId, parsed.kind === "attendYes" ? "attended" : "absent").catch(() => null);
      const app = await getApplicationById(env.DB, parsed.applicationId);
      const panel = app ? await attListPanel(env, chatId, userId, app.eventId) : null;
      if (panel) await editOrSend(client, chatId, messageId, panel);
      await answer();
      return;
    }
    if (parsed.kind === "attList") {
      const panel = await attListPanel(env, chatId, userId, parsed.eventId);
      if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.eventNoOrgs, keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      await answer();
      return;
    }
    if (parsed.kind === "criteria") {
      const panel = await criteriaPanel(env, chatId, userId, parsed.eventId);
      if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.eventNoOrgs, keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      await answer();
      return;
    }
    if (parsed.kind === "critAdd") {
      const flow = await getFlow(env.DB, userId, platform);
      const eventId = flow?.flow === FLOW_EVENT_BUILDER && typeof flow.context.eventId === "string" ? flow.context.eventId : undefined;
      if (eventId) {
        await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "await_crit_kind", context: { eventId } });
        await editOrSend(client, chatId, messageId, {
          text: fa.crumbLine(fa.crumbEvents, fa.critTitle),
          html: fa.crumbLineHtml(fa.crumbEvents, `<h3>${fa.critTitle}</h3>`),
          keyboard: [
            [{ label: fa.critHard, callbackData: cb.critHard }, { label: fa.critPriority, callbackData: cb.critPriority }],
            [{ label: fa.back, callbackData: `${cb.criteria}:${eventId}` }],
          ],
        });
      }
      await answer();
      return;
    }
    if (parsed.kind === "critHard" || parsed.kind === "critPriority") {
      const flow = await getFlow(env.DB, userId, platform);
      const eventId = flow?.flow === FLOW_EVENT_BUILDER && typeof flow.context.eventId === "string" ? flow.context.eventId : undefined;
      const kind = parsed.kind === "critHard" ? "hard" : "priority";
      if (eventId) {
        await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "await_crit_field", context: { eventId, kind } });
        await editOrSend(client, chatId, messageId, {
          text: fa.crumbLine(fa.crumbEvents, fa.critPickField),
          keyboard: ORDERED_FIELDS.map((f) => [{ label: f.labelFa, callbackData: `${cb.critField}:${f.key}` }]),
        });
      }
      await answer();
      return;
    }
    if (parsed.kind === "critField") {
      const flow = await getFlow(env.DB, userId, platform);
      const eventId = flow?.flow === FLOW_EVENT_BUILDER && typeof flow.context.eventId === "string" ? flow.context.eventId : undefined;
      const kind = flow?.flow === FLOW_EVENT_BUILDER && typeof flow.context.kind === "string" ? flow.context.kind : undefined;
      if (eventId && (kind === "hard" || kind === "priority")) {
        await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "await_crit_values", context: { eventId, kind, fieldKey: parsed.fieldKey } });
        await editOrSend(client, chatId, messageId, {
          text: fa.crumbLine(fa.crumbEvents, fa.critAskValues),
          keyboard: [[{ label: fa.back, callbackData: `${cb.criteria}:${eventId}` }]],
        });
      }
      await answer();
      return;
    }
    if (parsed.kind === "critRemove") {
      const eventId = await removeCriterion(env.DB, parsed.criterionId, userId).catch(() => null);
      const panel = eventId ? await criteriaPanel(env, chatId, userId, eventId) : null;
      if (panel) await editOrSend(client, chatId, messageId, panel);
      await answer();
      return;
    }

    // --- Comm / payment / refund / announce / csv / feedback / reminders (batches D+E) ---
    if (parsed.kind === "commConfig") {
      const panel = await commConfigPanel(env, chatId, userId, parsed.eventId);
      if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.eventNoOrgs, keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      await answer();
      return;
    }
    if (parsed.kind === "paySettings") {
      const panel = await paySettingsPanel(env, chatId, userId, parsed.eventId);
      if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.eventNoOrgs, keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      await answer();
      return;
    }
    if (parsed.kind === "outcomes") {
      const flowE = await getFlow(env.DB, userId, platform);
      const eventId = flowE?.flow === FLOW_EVENT_BUILDER && typeof flowE.context.eventId === "string" ? flowE.context.eventId : undefined;
      if (eventId && (await eventOperatorPanelGate(env, eventId, userId))) {
        await updateCommConfig(env.DB, eventId, { outcomeNotices: parsed.pref }, userId);
        toastText = fa.outcomesSet;
        const panel = await commConfigPanel(env, chatId, userId, eventId);
        if (panel) await editOrSend(client, chatId, messageId, panel);
      }
      await answer();
      return;
    }
    if (parsed.kind === "refundRule") {
      const flowE = await getFlow(env.DB, userId, platform);
      const eventId = flowE?.flow === FLOW_EVENT_BUILDER && typeof flowE.context.eventId === "string" ? flowE.context.eventId : undefined;
      if (eventId && (await eventOperatorPanelGate(env, eventId, userId))) {
        if (parsed.rule === "min_participants") {
          await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "await_refund_threshold", context: { eventId } });
          await editOrSend(client, chatId, messageId, { text: fa.crumbLine(fa.crumbEvents, fa.refundAskThreshold), keyboard: [[{ label: fa.back, callbackData: `${cb.commConfig}:${eventId}` }]] });
        } else {
          await updateCommConfig(env.DB, eventId, { refundRule: parsed.rule, refundThreshold: null }, userId);
          toastText = fa.paySaved;
          const panel = await commConfigPanel(env, chatId, userId, eventId);
          if (panel) await editOrSend(client, chatId, messageId, panel);
        }
      }
      await answer();
      return;
    }
    if (parsed.kind === "reminderPref") {
      const flowE = await getFlow(env.DB, userId, platform);
      const eventId = flowE?.flow === FLOW_EVENT_BUILDER && typeof flowE.context.eventId === "string" ? flowE.context.eventId : undefined;
      if (eventId && (await eventOperatorPanelGate(env, eventId, userId))) {
        await updateCommConfig(env.DB, eventId, { reminders: parsed.pref }, userId);
        toastText = fa.reminderPrefSet;
        const panel = await commConfigPanel(env, chatId, userId, eventId);
        if (panel) await editOrSend(client, chatId, messageId, panel);
      }
      await answer();
      return;
    }
    if (parsed.kind === "reminderAsk") {
      await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "await_reminder_text", context: { eventId: parsed.eventId } });
      await editOrSend(client, chatId, messageId, { text: fa.crumbLine(fa.crumbEvents, fa.reminderAskText), keyboard: [[{ label: fa.back, callbackData: `${cb.eventHome}:${parsed.eventId}` }]] });
      await answer();
      return;
    }
    if (parsed.kind === "reminderSend") {
      const ev = await getEventWithAssociations(env.DB, parsed.eventId);
      const apps = await listApplicationsByEvent(env.DB, parsed.eventId);
      const recipients = [...new Set(apps.filter((a) => ["submitted", "approved", "confirmed"].includes(a.status) || a.status === "waitlisted").map((a) => a.userId))];
      const text = `${fa.reminderTitle}: ${ev?.title ?? ""}\n${ev?.startsAt ? eventDateText(ev.startsAt) : ""} ${ev?.location ?? ""}`;
      for (const uid of recipients) await sendToUser(env, uid, text);
      toastText = fa.reminderScheduled;
      await answer();
      return;
    }
    if (parsed.kind === "payAmount" || parsed.kind === "payDestination" || parsed.kind === "payInstructions") {
      const flowE = await getFlow(env.DB, userId, platform);
      const eventId = flowE?.flow === FLOW_EVENT_BUILDER && typeof flowE.context.eventId === "string" ? flowE.context.eventId : undefined;
      if (eventId) {
        const step = parsed.kind === "payAmount" ? "await_pay_amount" : parsed.kind === "payDestination" ? "await_pay_destination" : "await_pay_instructions";
        await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step, context: { eventId } });
        await editOrSend(client, chatId, messageId, {
          text: fa.crumbLine(fa.crumbEvents, parsed.kind === "payAmount" ? fa.payAskAmount : parsed.kind === "payDestination" ? fa.payAskDestination : fa.payAskInstructions),
          keyboard: [[{ label: fa.back, callbackData: `${cb.paySettings}:${eventId}` }]],
        });
      }
      await answer();
      return;
    }
    if (parsed.kind === "payPlacement") {
      const flowE = await getFlow(env.DB, userId, platform);
      const eventId = flowE?.flow === FLOW_EVENT_BUILDER && typeof flowE.context.eventId === "string" ? flowE.context.eventId : undefined;
      if (eventId && (await eventOperatorPanelGate(env, eventId, userId))) {
        await updatePaymentPlacement(env.DB, eventId, parsed.placement).catch(() => null);
        toastText = fa.payPlacementSaved;
        const panel = await paySettingsPanel(env, chatId, userId, eventId);
        if (panel) await editOrSend(client, chatId, messageId, panel);
      }
      await answer();
      return;
    }
    if (parsed.kind === "announce") {
      await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "event_announce", context: { eventId: parsed.eventId } });
      const panel = await announcePanel(env, chatId, userId, parsed.eventId);
      if (!panel) { await editOrSend(client, chatId, messageId, { text: fa.eventNoOrgs, keyboard: [[{ label: fa.back, callbackData: cb.myEvents }]] }); } else { await editOrSend(client, chatId, messageId, panel); }
      await answer();
      return;
    }
    if (parsed.kind === "annSegment") {
      const flowE = await getFlow(env.DB, userId, platform);
      const eventId = flowE?.flow === FLOW_EVENT_BUILDER && typeof flowE.context.eventId === "string" ? flowE.context.eventId : undefined;
      if (eventId) {
        await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "await_ann_text", context: { eventId, segment: parsed.segment } });
        await editOrSend(client, chatId, messageId, { text: `${fa.annTitle} — ${SEGMENT_LABEL[parsed.segment] ?? parsed.segment}\n\n${fa.annAskText}`, keyboard: [[{ label: fa.back, callbackData: `${cb.announce}:${eventId}` }]] });
      }
      await answer();
      return;
    }
    if (parsed.kind === "annSend") {
      const flowE = await getFlow(env.DB, userId, platform);
      const eventId = flowE?.flow === FLOW_EVENT_BUILDER && typeof flowE.context.eventId === "string" ? flowE.context.eventId : undefined;
      const text = flowE?.flow === FLOW_EVENT_BUILDER && typeof flowE.context.annText === "string" ? flowE.context.annText : undefined;
      const segment = flowE?.flow === FLOW_EVENT_BUILDER && typeof flowE.context.segment === "string" ? flowE.context.segment : undefined;
      if (eventId && text && segment) {
        await clearFlow(env.DB, userId, platform);
        const n = await sendAnnouncement(env, eventId, segment, text, userId);
        toastText = fa.annSent(n);
        const panel = await announcePanel(env, chatId, userId, eventId);
        if (panel) await editOrSend(client, chatId, messageId, panel);
      }
      await answer();
      return;
    }
    if (parsed.kind === "csvExport") {
      await runCsvExport(env, client, chatId, userId, parsed.eventId);
      const panel = await csvExportPanel(env, chatId, userId, parsed.eventId);
      if (panel) await editOrSend(client, chatId, messageId, panel);
      await answer();
      return;
    }
    if (parsed.kind === "fbStart") {
      const appF = await getApplicationById(env.DB, parsed.applicationId);
      if (!appF || appF.userId !== userId) { await answer(); return; }
      await saveFlow(env.DB, userId, platform, { flow: FLOW_FEEDBACK, step: "rate", context: { applicationId: parsed.applicationId } });
      await fbShowNext(env, client, chatId, userId, platform, { applicationId: parsed.applicationId, step: "rate" });
      await answer();
      return;
    }
    if (parsed.kind === "fbRate") {
      const flowF = await getFlow(env.DB, userId, platform);
      if (flowF?.flow !== FLOW_FEEDBACK || flowF.step !== "rate") { await answer(); return; }
      const applicationId = flowF?.flow === FLOW_FEEDBACK && typeof flowF.context.applicationId === "string" ? flowF.context.applicationId : undefined;
      if (applicationId) {
        await saveFeedback(env.DB, applicationId, { experience: parsed.rating });
        await saveFlow(env.DB, userId, platform, { flow: FLOW_FEEDBACK, step: "again", context: { applicationId } });
        await fbShowNext(env, client, chatId, userId, platform, { applicationId, step: "again" });
      }
      await answer();
      return;
    }
    if (parsed.kind === "fbAgain") {
      const flowF = await getFlow(env.DB, userId, platform);
      if (flowF?.flow !== FLOW_FEEDBACK || flowF.step !== "again") { await answer(); return; }
      const applicationId = flowF?.flow === FLOW_FEEDBACK && typeof flowF.context.applicationId === "string" ? flowF.context.applicationId : undefined;
      if (applicationId) {
        await saveFeedback(env.DB, applicationId, { wouldRepeat: parsed.yes });
        await saveFlow(env.DB, userId, platform, { flow: FLOW_FEEDBACK, step: "org", context: { applicationId } });
        await fbShowNext(env, client, chatId, userId, platform, { applicationId, step: "org" });
      }
      await answer();
      return;
    }
    if (parsed.kind === "fbSkip") {
      const flowF = await getFlow(env.DB, userId, platform);
      const applicationId = flowF?.flow === FLOW_FEEDBACK && typeof flowF.context.applicationId === "string" ? flowF.context.applicationId : undefined;
      const step = flowF?.step;
      if (applicationId && (step === "again" || step === "org")) {
        if (step === "again") {
          await saveFlow(env.DB, userId, platform, { flow: FLOW_FEEDBACK, step: "org", context: { applicationId } });
          await fbShowNext(env, client, chatId, userId, platform, { applicationId, step: "org" });
        } else {
          await saveFlow(env.DB, userId, platform, { flow: FLOW_FEEDBACK, step: "suggest", context: { applicationId } });
          await fbShowNext(env, client, chatId, userId, platform, { applicationId, step: "suggest" });
        }
      }
      await answer();
      return;
    }
    if (parsed.kind === "fbSched") {
      // Schedule feedback prompts for confirmed applicants (§14): event end + 24h.
      const ev = await getEventWithAssociations(env.DB, parsed.eventId);
      if (ev) {
        const apps = (await listApplicationsByEvent(env.DB, parsed.eventId)).filter((a) => a.status === "confirmed" || a.status === "approved");
        const due = ev.endsAt ? new Date(Date.parse(ev.endsAt) + 24 * 3600_000).toISOString() : new Date(Date.now() + 24 * 3600_000).toISOString();
        for (const a of apps) {
          await scheduleMessage(env.DB, { userId: a.userId, platform: "", chatId: "", kind: "feedback", eventId: parsed.eventId, applicationId: a.id, dueAt: due });
        }
        toastText = fa.fbSchedDone;
      }
      await answer();
      return;
    }
    if (parsed.kind === "resched") {
      await saveFlow(env.DB, userId, platform, { flow: FLOW_EVENT_BUILDER, step: "await_resched_when", context: { eventId: parsed.eventId } });
      await editOrSend(client, chatId, messageId, { text: fa.crumbLine(fa.crumbEvents, fa.reminderAskWhen), keyboard: [[{ label: fa.back, callbackData: `${cb.eventHome}:${parsed.eventId}` }]] });
      await answer();
      return;
    }
    if (parsed.kind === "noticeSend") {
      const app = await getApplicationById(env.DB, parsed.applicationId);
      if (app) await notifyApplicantDecision(env, app);
      await answer();
      return;
    }
    if (parsed.kind === "noticeHold") {
      await answer();
      return;
    }

    if (parsed.kind === "repsApply") {
      await saveFlow(env.DB, userId, platform, { flow: FLOW_ORG_BUILDER, step: "await_reps_position", context: { orgId: parsed.orgId, role: parsed.role ?? "representative" } });
      await editOrSend(client, chatId, messageId, { text: fa.crumbLine(fa.crumbInfo, fa.repsAskPosition), keyboard: [[{ label: fa.back, callbackData: `${cb.orgHome}:${parsed.orgId}` }]] });
      await answer();
      return;
    }
    if (parsed.kind === "repApprove" || parsed.kind === "repReject") {
      const approve = parsed.kind === "repApprove";
      const decided = await decideRepApplication(env.DB, parsed.applicationId, userId, approve).catch(() => null);
      if (decided) {
        toastText = fa.repDecided;
        const uid = await getPlatformUid(env.DB, decided.requesterUserId, "telegram");
        const orgs = await listOrganizations(env.DB);
        const orgName = orgs.find((o) => o.id === decided.organizationId)?.name ?? "";
        const msg = `🏢 «${orgName}»: ${fa.repDecided} (${approve ? "✅" : "❌"})`;
        if (uid) { const c = makeClient(env, "telegram"); if (c) await c.sendMessage({ chatId: uid, text: msg, keyboard: [[{ label: fa.myOrgs, callbackData: cb.myOrgs }]] }).catch(() => undefined); }
        const flowO = await getFlow(env.DB, userId, platform);
        const orgId = flowO?.flow === FLOW_ORG_BUILDER && typeof flowO.context.orgId === "string" ? flowO.context.orgId : undefined;
        const panel = orgId ? await orgHomePanel(env, chatId, userId, orgId) : null;
        if (panel) await editOrSend(client, chatId, messageId, panel);
      }
      await answer();
      return;
    }
    if (parsed.kind === "ownerPanel") {
      if (!env.OWNER_TELEGRAM_ID || userId !== env.OWNER_TELEGRAM_ID) { await answer(); return; }
      const orgs = await listOrganizations(env.DB);
      const rows: OutgoingMessage["keyboard"] = [];
      for (const o of orgs) rows.push([{ label: `🏢 ${o.name}`, callbackData: `${cb.ownerAdmin}:${o.id}` }]);
      rows.push([{ label: fa.ownerCreateOrg, callbackData: cb.ownerOrg }]);
      rows.push([{ label: fa.back, callbackData: cb.info }]);
      await editOrSend(client, chatId, messageId, { text: fa.crumbLine(fa.crumbInfo, fa.ownerPanel), html: fa.crumbLineHtml(fa.crumbInfo, `<h3>${fa.ownerPanel}</h3>`), keyboard: rows });
      await answer();
      return;
    }
    if (parsed.kind === "ownerOrg") {
      if (!env.OWNER_TELEGRAM_ID || userId !== env.OWNER_TELEGRAM_ID) { await answer(); return; }
      await saveFlow(env.DB, userId, platform, { flow: FLOW_ORG_BUILDER, step: "await_old_name", context: { ownerMode: true } });
      await editOrSend(client, chatId, messageId, { text: fa.crumbLine(fa.crumbInfo, fa.ownerAskOrgName), keyboard: [[{ label: fa.back, callbackData: cb.ownerPanel }]] });
      await answer();
      return;
    }
    if (parsed.kind === "ownerAdmin") {
      if (!env.OWNER_TELEGRAM_ID || userId !== env.OWNER_TELEGRAM_ID) { await answer(); return; }
      await saveFlow(env.DB, userId, platform, { flow: FLOW_ORG_BUILDER, step: "await_old_id", context: { orgId: parsed.orgId } });
      await editOrSend(client, chatId, messageId, { text: fa.crumbLine(fa.crumbInfo, fa.ownerAskAdminId), keyboard: [[{ label: fa.back, callbackData: cb.ownerPanel }]] });
      await answer();
      return;
    }
    if (parsed.kind === "inbox") {
      const panel = await inboxPanel(env, chatId, userId);
      await editOrSend(client, chatId, messageId, panel);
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
  async scheduled(entrypoint: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    void ctx;
    void entrypoint;
    await runScheduledJobs(env);
  },
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      return json({ ok: true, bot: env.BOT_USERNAME ?? "KhuEventsBot", phase: 4 });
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
