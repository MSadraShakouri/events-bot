/**
 * Phase 3 foundation (PLAN §6, §16): event/tag/organization rules.
 * Pure, storage-agnostic — persistence lives in src/db/events.ts.
 */

export type DurationPattern = "one_day" | "multi_day" | "recurring";
export type EventStatus = "draft" | "published" | "archived" | "cancelled";
export type ApprovalStatus = "pending" | "approved" | "rejected";
export type OrgRole = "admin" | "representative";
export type CapacityMode = "unlimited" | "fixed";
export type PaymentPlacement = "none" | "before_review" | "after_acceptance";

export interface DurationConfig {
  sessions?: number;
  sessionDurationMinutes?: number;
  registrationCovers?: "whole_series" | "per_session";
}

export interface EventFaq {
  question: string;
  answer: string;
}

export interface EventInput {
  title: string;
  description?: string | null;
  location?: string | null;
  supportContact?: string | null;
  formId?: string | null;
  /** Null until the creator sets it — a new event has no invented dates. */
  startsAt: string | null;
  endsAt: string | null;
  registrationOpensAt?: string | null;
  registrationClosesAt?: string | null;
  durationPattern: DurationPattern;
  durationConfig?: DurationConfig | null;
  capacityMode: CapacityMode;
  capacity?: number | null;
  paymentPlacement?: PaymentPlacement;
  organizationIds: string[];
  tags?: string[];
  faqs?: EventFaq[];
}

export interface EventAssociation {
  organizationId: string;
  approvalStatus: ApprovalStatus;
}

export interface EventRecord {
  id: string;
  status: EventStatus;
  isHidden: boolean;
  startsAt: string | null;
}

export type DiscoveredEvent<T extends EventRecord = EventRecord> = T & {
  tags: string[];
  associations: EventAssociation[];
  matchedTagCount: number;
};

const SLUG_RE = /^[\p{L}\p{N}_-]+$/u;
const SUPPORT_RE = /^@?[A-Za-z0-9_]{5,32}$/;

/** Support contact: the @ is optional input; stored canonically with it. */
export function normalizeSupportContact(raw: string): string | null {
  const v = raw.trim();
  if (!SUPPORT_RE.test(v)) return null;
  return v.startsWith("@") ? v : `@${v}`;
}

/** Normalize a tag to its slug (lowercase, spaces → -). Returns null when invalid. */
export function normalizeTagSlug(raw: string): string | null {
  const slug = raw.trim().toLowerCase().replace(/\s+/g, "-");
  return SLUG_RE.test(slug) && slug.length <= 40 ? slug : null;
}

function validDate(value: string | null | undefined): boolean {
  return !!value && !Number.isNaN(Date.parse(value));
}

/** Validate an event payload before it is persisted. Persian errors. */
export function validateEventInput(input: EventInput): string[] {
  const errors: string[] = [];
  if (!input.title?.trim() || input.title.trim().length < 2 || input.title.trim().length > 120) {
    errors.push("عنوان فعالیت باید بین ۲ تا ۱۲۰ کاراکتر باشد.");
  }
  if (input.description && input.description.length > 2000) errors.push("توضیح فعالیت حداکثر ۲۰۰۰ کاراکتر می‌تواند باشد.");
  if ((input.startsAt && !validDate(input.startsAt)) || (input.endsAt && !validDate(input.endsAt))) {
    errors.push("تاریخ شروع و پایان فعالیت معتبر نیست.");
  } else if (input.startsAt && input.endsAt && Date.parse(input.endsAt) <= Date.parse(input.startsAt)) {
    errors.push("تاریخ پایان باید بعد از تاریخ شروع باشد.");
  }
  if (input.registrationOpensAt && !validDate(input.registrationOpensAt)) errors.push("تاریخ شروع ثبت‌نام معتبر نیست.");
  if (input.registrationClosesAt && !validDate(input.registrationClosesAt)) errors.push("تاریخ پایان ثبت‌نام معتبر نیست.");
  if (
    input.registrationOpensAt && input.registrationClosesAt &&
    validDate(input.registrationOpensAt) && validDate(input.registrationClosesAt) &&
    Date.parse(input.registrationClosesAt) <= Date.parse(input.registrationOpensAt)
  ) {
    errors.push("پایان ثبت‌نام باید بعد از شروع ثبت‌نام باشد.");
  }
  if (!["one_day", "multi_day", "recurring"].includes(input.durationPattern)) {
    errors.push("الگوی زمان‌بندی فعالیت شناخته شده نیست.");
  }
  if (input.durationPattern === "recurring") {
    const sessions = input.durationConfig?.sessions;
    if (!sessions || sessions < 2 || sessions > 52) errors.push("برای فعالیت دوره‌ای، تعداد جلسات باید بین ۲ تا ۵۲ باشد.");
  }
  if (input.capacityMode === "fixed") {
    if (!input.capacity || input.capacity < 1 || input.capacity > 100000) errors.push("ظرفیت باید عددی مثبت باشد.");
  }
  if (input.supportContact && !SUPPORT_RE.test(input.supportContact.trim())) {
    errors.push("تماس پشتیبانی معتبر نیست (۵ تا ۳۲ حرف، عدد یا _؛ با @ یا بدون آن).");
  }
  // Organizations are optional at creation and only required to publish
  // (§16.3): an event must not be blocked just because no org exists yet.
  if (input.organizationIds && new Set(input.organizationIds).size !== input.organizationIds.length) {
    errors.push("سازمان‌های وابسته تکراری است.");
  }
  for (const tag of input.tags ?? []) {
    if (!normalizeTagSlug(tag)) errors.push(`برچسب «${tag}» معتبر نیست.`);
  }
  for (const faq of input.faqs ?? []) {
    if (!faq.question?.trim() || !faq.answer?.trim() || faq.question.length > 200 || faq.answer.length > 1000) {
      errors.push("پرسش‌های متداول باید متن و پاسخ کوتاه داشته باشند.");
    }
  }
  return errors;
}

/**
 * Publishable only when every associated organization has approved and at
 * least one association exists (§16.3). An unapproved association is never
 * presented as authorized/published.
 */
export function isPublishable(associations: EventAssociation[]): boolean {
  return associations.length > 0 && associations.every((a) => a.approvalStatus === "approved");
}

/** Discoverable = published, not hidden, and publishable. */
export function isDiscoverable(event: EventRecord, associations: EventAssociation[]): boolean {
  return event.status === "published" && !event.isHidden && isPublishable(associations);
}

/** OR semantics (§6.4): how many selected tags does this event carry? */
export function matchedTagCount(eventTags: string[], selectedTags: string[]): number {
  const wanted = new Set(selectedTags.map((t) => t.toLowerCase()));
  return eventTags.filter((t) => wanted.has(t.toLowerCase())).length;
}

/**
 * Search + ranking (§6.4): OR tag matching, then relevance (more matched
 * tags first), then soonest start. With no selected tags, everything
 * discoverable is returned in start order.
 */
export function searchAndRank<T extends EventRecord>(
  events: T[],
  associationsByEvent: Map<string, EventAssociation[]>,
  tagsByEvent: Map<string, string[]>,
  selectedTags: string[] = [],
): DiscoveredEvent<T>[] {
  const wanted = selectedTags.map((t) => t.toLowerCase()).filter(Boolean);
  const out: DiscoveredEvent<T>[] = [];
  for (const event of events) {
    const associations = associationsByEvent.get(event.id) ?? [];
    if (!isDiscoverable(event, associations)) continue;
    const tags = tagsByEvent.get(event.id) ?? [];
    const matched = wanted.length ? matchedTagCount(tags, wanted) : 0;
    if (wanted.length && matched === 0) continue;
    out.push({ ...event, tags, associations, matchedTagCount: matched });
  }
  const startKey = (s: string | null) => (s ? Date.parse(s) : Number.POSITIVE_INFINITY);
  return out.sort((a, b) => b.matchedTagCount - a.matchedTagCount || startKey(a.startsAt) - startKey(b.startsAt));
}

// Jalali conversion lives in ./jalali (single source of truth, shared with profileFields).
export { jalaliToIso, isoToJalali, parseJalaliDateTime, jalaliPartsNeedConfirmation } from "./jalali";

/** Decide whether a role may approve publication for an organization (§16.1). */
export function canDecidePublication(role: OrgRole | null | undefined): boolean {
  return role === "admin" || role === "representative";
}

/** Finished or inactive: cancelled, archived, or its end date has passed. */
export function isFinishedOrArchived(e: { status: EventStatus; endsAt: string | null }, nowMs: number = Date.now()): boolean {
  return e.status === "cancelled" || e.status === "archived" || (!!e.endsAt && Date.parse(e.endsAt) < nowMs);
}

/** Only creators cancel/delete their own event (§8.4, §16.1). */
export function canCancelEvent(actorUserId: string, creatorUserId: string): boolean {
  return actorUserId === creatorUserId;
}

/**
 * Event operator (§16.6): the creator, or a co-organizer of this event.
 * Operators run the event (edit content/forms, publish, FAQs); they may
 * NOT cancel/delete it (creator only, §8.4) or manage the roster.
 */
export function canOperateEvent(actorUserId: string, creatorUserId: string, isCoOrganizer: boolean): boolean {
  return actorUserId === creatorUserId || isCoOrganizer;
}

/** Only the creator adds/removes co-organizers (§16.6). */
export function canManageCoOrganizers(actorUserId: string, creatorUserId: string): boolean {
  return actorUserId === creatorUserId;
}

/** Only organization admins appoint/remove members (§16.1); representatives cannot. */
export function canManageOrgMembers(role: OrgRole | null | undefined): boolean {
  return role === "admin";
}

/** FAQ limits (§15): short question + answer. Returns a Persian error or null. */
export function validateFaq(question: string, answer: string): string | null {
  const q = question.trim();
  const a = answer.trim();
  if (!q || q.length > 200) return "پرسش باید بین ۱ تا ۲۰۰ کاراکتر باشد.";
  if (!a || a.length > 1000) return "پاسخ باید بین ۱ تا ۱۰۰۰ کاراکتر باشد.";
  return null;
}
