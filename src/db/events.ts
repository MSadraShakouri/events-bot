/**
 * Phase 3 persistence (PLAN §6, §16): organizations, events, tags,
 * publication approval, hiding, and audit history. UI/Application flows
 * are later phases — this is storage + the core rules in src/core/events.ts.
 */
import { newId } from "./users";
import {
  canCancelEvent,
  canDecidePublication,
  normalizeSupportContact,
  normalizeTagSlug,
  searchAndRank,
  validateEventInput,
  type ApprovalStatus,
  type CapacityMode,
  type DiscoveredEvent,
  type DurationConfig,
  type DurationPattern,
  type EventAssociation,
  type EventInput,
  type EventStatus,
  type OrgRole,
  type PaymentPlacement,
} from "../core/events";

const now = () => new Date().toISOString();

export interface StoredOrganization {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredEvent {
  id: string;
  creatorUserId: string;
  title: string;
  description: string | null;
  location: string | null;
  supportContact: string | null;
  formId: string | null;
  status: EventStatus;
  isHidden: boolean;
  hiddenReason: string | null;
  /** Null when unset (stored as '' — columns are NOT NULL in schema 0006). */
  startsAt: string | null;
  endsAt: string | null;
  registrationOpensAt: string | null;
  registrationClosesAt: string | null;
  durationPattern: DurationPattern;
  durationConfig: DurationConfig | null;
  capacityMode: CapacityMode;
  capacity: number | null;
  paymentPlacement: PaymentPlacement;
  createdAt: string;
  updatedAt: string;
}

export interface StoredEventWithAssociations extends StoredEvent {
  associations: EventAssociation[];
  tags: string[];
}

interface OrgRow { id: string; name: string; description: string | null; created_at: string; updated_at: string; }
interface EventRow {
  id: string; creator_user_id: string; title: string; description: string | null; location: string | null;
  support_contact: string | null; form_id: string | null; status: EventStatus; is_hidden: number;
  hidden_reason: string | null; starts_at: string | null; ends_at: string | null;
  registration_opens_at: string | null; registration_closes_at: string | null;
  duration_pattern: DurationPattern; duration_config_json?: string | null; capacity_mode: CapacityMode; capacity: number | null;
  payment_placement: PaymentPlacement; created_at: string; updated_at: string;
}
interface AssocRow { event_id: string; organization_id: string; approval_status: ApprovalStatus; decided_by_user_id: string | null; decided_at: string | null; created_at: string; }
interface TagRow { id: string; slug: string; label: string; }

function toStoredEvent(row: EventRow): StoredEvent {
  return {
    id: row.id,
    creatorUserId: row.creator_user_id,
    title: row.title,
    description: row.description,
    location: row.location,
    supportContact: row.support_contact,
    formId: row.form_id,
    status: row.status,
    isHidden: row.is_hidden === 1,
    hiddenReason: row.hidden_reason,
    startsAt: row.starts_at || null,
    endsAt: row.ends_at || null,
    registrationOpensAt: row.registration_opens_at,
    registrationClosesAt: row.registration_closes_at,
    durationPattern: row.duration_pattern,
    durationConfig: row.duration_config_json ? (JSON.parse(row.duration_config_json) as DurationConfig) : null,
    capacityMode: row.capacity_mode,
    capacity: row.capacity,
    paymentPlacement: row.payment_placement,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function audit(db: D1Database, actorUserId: string, action: string, targetType: string, targetId: string, details?: unknown): Promise<void> {
  await db.prepare(
    `INSERT INTO admin_actions (id, actor_user_id, action, target_type, target_id, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(newId(), actorUserId, action, targetType, targetId, details ? JSON.stringify(details) : null, now()).run();
}

export async function createOrganization(db: D1Database, name: string, description?: string): Promise<StoredOrganization> {
  if (!name.trim() || name.trim().length > 120) throw new Error("نام سازمان باید بین ۱ تا ۱۲۰ کاراکتر باشد.");
  const ts = now();
  const org: StoredOrganization = { id: newId(), name: name.trim(), description: description?.trim() || null, createdAt: ts, updatedAt: ts };
  await db.prepare(`INSERT INTO organizations (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).bind(org.id, org.name, org.description, ts, ts).run();
  return org;
}

export async function addOrganizationMember(db: D1Database, organizationId: string, userId: string, role: OrgRole): Promise<void> {
  if (!["admin", "representative"].includes(role)) throw new Error("نقش سازمانی نامعتبر است.");
  await db.prepare(
    `INSERT OR REPLACE INTO organization_members (organization_id, user_id, role, created_at) VALUES (?, ?, ?, ?)`,
  ).bind(organizationId, userId, role, now()).run();
}

export async function getOrganizationRole(db: D1Database, organizationId: string, userId: string): Promise<OrgRole | null> {
  const row = await db.prepare(`SELECT role FROM organization_members WHERE organization_id = ? AND user_id = ?`).bind(organizationId, userId).first<{ role: OrgRole }>();
  return row?.role ?? null;
}

export async function createEvent(db: D1Database, creatorUserId: string, input: EventInput): Promise<StoredEventWithAssociations> {
  const errors = validateEventInput(input);
  if (errors.length) throw new Error(errors.join(" "));
  const ts = now();
  const eventId = newId();

  // Tags are find-or-create by slug (anyone can use any tag, §6.2).
  const tagIds: { id: string; slug: string }[] = [];
  for (const raw of input.tags ?? []) {
    const slug = normalizeTagSlug(raw)!;
    const existing = await db.prepare(`SELECT id, slug FROM tags WHERE slug = ?`).bind(slug).first<TagRow>();
    const id = existing?.id ?? newId();
    if (!existing) {
      await db.prepare(`INSERT INTO tags (id, slug, label, created_at) VALUES (?, ?, ?, ?)`).bind(id, slug, slug, ts).run();
    }
    if (!tagIds.some((t) => t.slug === slug)) tagIds.push({ id, slug });
  }

  await db.batch([
    db.prepare(
      `INSERT INTO events (id, creator_user_id, title, description, location, support_contact, form_id, status, starts_at, ends_at, registration_opens_at, registration_closes_at, duration_pattern, duration_config_json, capacity_mode, capacity, payment_placement, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      eventId, creatorUserId, input.title.trim(), input.description?.trim() || null, input.location?.trim() || null,
      (input.supportContact?.trim() ? normalizeSupportContact(input.supportContact) : null), input.formId ?? null,
      input.startsAt ?? "", input.endsAt ?? "", input.registrationOpensAt ?? null, input.registrationClosesAt ?? null,
      input.durationPattern, input.durationConfig ? JSON.stringify(input.durationConfig) : null,
      input.capacityMode, input.capacityMode === "fixed" ? input.capacity ?? null : null,
      input.paymentPlacement ?? "none", ts, ts,
    ),
    ...input.organizationIds.map((orgId) =>
      db.prepare(`INSERT INTO event_organizations (event_id, organization_id, approval_status, created_at) VALUES (?, ?, 'pending', ?)`).bind(eventId, orgId, ts),
    ),
    ...tagIds.map((t) => db.prepare(`INSERT OR IGNORE INTO event_tags (event_id, tag_id) VALUES (?, ?)`).bind(eventId, t.id)),
    ...(input.faqs ?? []).map((faq, i) =>
      db.prepare(`INSERT INTO event_faqs (id, event_id, question, answer, sort_order) VALUES (?, ?, ?, ?, ?)`).bind(newId(), eventId, faq.question.trim(), faq.answer.trim(), i),
    ),
  ]);

  await audit(db, creatorUserId, "event.create", "event", eventId, { organizationIds: input.organizationIds });
  const created = await getEventWithAssociations(db, eventId);
  if (!created) throw new Error("event not found");
  return created;
}

export async function getEventWithAssociations(db: D1Database, eventId: string): Promise<StoredEventWithAssociations | null> {
  const row = await db.prepare(`SELECT * FROM events WHERE id = ?`).bind(eventId).first<EventRow>();
  if (!row) return null;
  const assocs = await db.prepare(`SELECT * FROM event_organizations WHERE event_id = ?`).bind(eventId).all<AssocRow>();
  const tags = await db.prepare(`SELECT tags.slug FROM tags JOIN event_tags ON event_tags.tag_id = tags.id WHERE event_tags.event_id = ?`).bind(eventId).all<{ slug: string }>();
  return {
    ...toStoredEvent(row),
    associations: assocs.results.map((a) => ({ organizationId: a.organization_id, approvalStatus: a.approval_status })),
    tags: tags.results.map((t) => t.slug),
  };
}

export async function listEventsByCreator(db: D1Database, creatorUserId: string): Promise<StoredEvent[]> {
  const rows = await db.prepare(`SELECT * FROM events WHERE creator_user_id = ? ORDER BY created_at DESC`).bind(creatorUserId).all<EventRow>();
  return rows.results.map(toStoredEvent);
}

/**
 * Approve/reject publication for one organization (§16.3). Only an admin or
 * representative OF THAT organization may decide; later edits never need
 * re-approval, so this never reverts other organizations' approvals.
 */
export async function decideAssociation(
  db: D1Database, eventId: string, organizationId: string, decision: ApprovalStatus, decidedByUserId: string,
): Promise<EventAssociation> {
  if (decision !== "approved" && decision !== "rejected") throw new Error("تصمیم باید تأیید یا رد باشد.");
  const role = await getOrganizationRole(db, organizationId, decidedByUserId);
  if (!canDecidePublication(role)) throw new Error("فقط ادمین یا نماینده این سازمان می‌تواند تصمیم بگیرد.");
  const ts = now();
  await db.prepare(`UPDATE event_organizations SET approval_status = ?, decided_by_user_id = ?, decided_at = ? WHERE event_id = ? AND organization_id = ?`)
    .bind(decision, decidedByUserId, ts, eventId, organizationId).run();
  await audit(db, decidedByUserId, `event.${decision}`, "event", eventId, { organizationId });
  const event = await getEventWithAssociations(db, eventId);
  const assoc = event?.associations.find((a) => a.organizationId === organizationId);
  if (!assoc) throw new Error("وابستگی سازمانی یافت نشد.");
  return assoc;
}

/** Hide/restore (§16.3): removes from discovery, never deletes or transfers management. */
export async function setEventHidden(db: D1Database, eventId: string, actorUserId: string, hidden: boolean, reason?: string): Promise<StoredEvent> {
  const event = await getEventWithAssociations(db, eventId);
  if (!event) throw new Error("event not found");
  await db.prepare(`UPDATE events SET is_hidden = ?, hidden_reason = ?, updated_at = ? WHERE id = ?`)
    .bind(hidden ? 1 : 0, hidden ? reason?.trim() || null : null, now(), eventId).run();
  await audit(db, actorUserId, hidden ? "event.hide" : "event.restore", "event", eventId, hidden ? { reason: reason ?? null } : undefined);
  return (await getEventWithAssociations(db, eventId))!;
}

export async function cancelEvent(db: D1Database, eventId: string, actorUserId: string): Promise<StoredEvent> {
  const event = await getEventWithAssociations(db, eventId);
  if (!event) throw new Error("event not found");
  if (!canCancelEvent(actorUserId, event.creatorUserId)) throw new Error("فقط سازنده فعالیت می‌تواند آن را لغو کند.");
  await db.prepare(`UPDATE events SET status = 'cancelled', updated_at = ? WHERE id = ?`).bind(now(), eventId).run();
  await audit(db, actorUserId, "event.cancel", "event", eventId);
  return (await getEventWithAssociations(db, eventId))!;
}

export async function listOrganizations(db: D1Database): Promise<StoredOrganization[]> {
  const rows = await db.prepare(`SELECT * FROM organizations ORDER BY name ASC`).all<OrgRow>();
  return rows.results.map((r) => ({ id: r.id, name: r.name, description: r.description, createdAt: r.created_at, updatedAt: r.updated_at }));
}

export async function listOrganizationsForUser(db: D1Database, userId: string): Promise<(StoredOrganization & { role: OrgRole })[]> {
  const rows = await db.prepare(`SELECT o.*, m.role AS role FROM organizations o JOIN organization_members m ON m.organization_id = o.id WHERE m.user_id = ? ORDER BY o.name ASC`).bind(userId).all<OrgRow & { role: OrgRole }>();
  return rows.results.map((r) => ({ id: r.id, name: r.name, description: r.description, createdAt: r.created_at, updatedAt: r.updated_at, role: r.role }));
}

export async function listTags(db: D1Database): Promise<string[]> {
  const rows = await db.prepare(`SELECT slug FROM tags ORDER BY slug ASC`).all<{ slug: string }>();
  return rows.results.map((r) => r.slug);
}

/** Pending publication decisions for an organization (§16.3 inbox). */
export async function listPendingApprovals(db: D1Database, organizationId: string): Promise<StoredEvent[]> {
  const rows = await db.prepare(`SELECT e.* FROM events e JOIN event_organizations a ON a.event_id = e.id WHERE a.organization_id = ? AND a.approval_status = 'pending' AND e.status IN ('draft', 'published') ORDER BY e.created_at DESC`).bind(organizationId).all<EventRow>();
  return rows.results.map(toStoredEvent);
}

/** Published events associated with an organization (moderation list, §16.3). */
export async function listPublishedEventsByOrganization(db: D1Database, organizationId: string): Promise<StoredEvent[]> {
  const rows = await db.prepare(`SELECT e.* FROM events e JOIN event_organizations a ON a.event_id = e.id WHERE a.organization_id = ? AND e.status = 'published' ORDER BY e.starts_at ASC`).bind(organizationId).all<EventRow>();
  return rows.results.map(toStoredEvent);
}

/** Link/unlink an organization to an event (§6.1). Approval starts pending; never auto-approved. */
export async function setEventOrganization(db: D1Database, eventId: string, organizationId: string, linked: boolean): Promise<EventAssociation[]> {
  if (linked) {
    await db.prepare(`INSERT OR IGNORE INTO event_organizations (event_id, organization_id, approval_status, created_at) VALUES (?, ?, 'pending', ?)`).bind(eventId, organizationId, now()).run();
  } else {
    await db.prepare(`DELETE FROM event_organizations WHERE event_id = ? AND organization_id = ?`).bind(eventId, organizationId).run();
  }
  const event = await getEventWithAssociations(db, eventId);
  return event?.associations ?? [];
}

/** Edit draft fields after creation. Returns the updated event with associations. */
export async function updateEvent(db: D1Database, eventId: string, patch: Partial<{
  title: string; description: string | null; location: string | null; supportContact: string | null;
  formId: string | null; startsAt: string | null; endsAt: string | null;
  registrationOpensAt: string | null; registrationClosesAt: string | null;
  durationPattern: DurationPattern; durationConfig: DurationConfig | null;
  capacityMode: CapacityMode; capacity: number | null; tags: string[];
}>, actorUserId?: string): Promise<StoredEventWithAssociations> {
  const sets: Array<[string, unknown]> = [];
  if (patch.title !== undefined) sets.push(["title = ?", patch.title.trim()]);
  if (patch.description !== undefined) sets.push(["description = ?", patch.description?.trim() || null]);
  if (patch.location !== undefined) sets.push(["location = ?", patch.location?.trim() || null]);
  if (patch.supportContact !== undefined) sets.push(["support_contact = ?", patch.supportContact?.trim() ? (normalizeSupportContact(patch.supportContact) ?? patch.supportContact.trim()) : null]);
  if (patch.formId !== undefined) sets.push(["form_id = ?", patch.formId]);
  if (patch.startsAt !== undefined) sets.push(["starts_at = ?", patch.startsAt ?? ""]);
  if (patch.endsAt !== undefined) sets.push(["ends_at = ?", patch.endsAt ?? ""]);
  if (patch.capacityMode !== undefined) sets.push(["capacity_mode = ?", patch.capacityMode]);
  if (patch.capacity !== undefined) sets.push(["capacity = ?", patch.capacity]);
  if (patch.registrationOpensAt !== undefined) sets.push(["registration_opens_at = ?", patch.registrationOpensAt]);
  if (patch.registrationClosesAt !== undefined) sets.push(["registration_closes_at = ?", patch.registrationClosesAt]);
  if (patch.durationPattern !== undefined) sets.push(["duration_pattern = ?", patch.durationPattern]);
  if (patch.durationConfig !== undefined) sets.push(["duration_config_json = ?", patch.durationConfig ? JSON.stringify(patch.durationConfig) : null]);
  if (sets.length) {
    await db.prepare(`UPDATE events SET ${sets.map(([s]) => s).join(", ")}, updated_at = ? WHERE id = ?`).bind(...sets.map(([, v]) => v), now(), eventId).run();
  }
  if (patch.tags !== undefined) {
    await db.prepare(`DELETE FROM event_tags WHERE event_id = ?`).bind(eventId).run();
    for (const raw of patch.tags) {
      const slug = normalizeTagSlug(raw);
      if (!slug) continue;
      const existing = await db.prepare(`SELECT id, slug FROM tags WHERE slug = ?`).bind(slug).first<TagRow>();
      const id = existing?.id ?? newId();
      if (!existing) await db.prepare(`INSERT INTO tags (id, slug, label, created_at) VALUES (?, ?, ?, ?)`).bind(id, slug, slug, now()).run();
      await db.prepare(`INSERT OR IGNORE INTO event_tags (event_id, tag_id) VALUES (?, ?)`).bind(eventId, id).run();
    }
  }
  if (actorUserId) await audit(db, actorUserId, "event.update", "event", eventId);
  const updated = await getEventWithAssociations(db, eventId);
  if (!updated) throw new Error("event not found");
  return updated;
}

/** Publish only when fully approved; otherwise the blockers are returned. */
export async function publishEvent(db: D1Database, eventId: string, actorUserId: string): Promise<StoredEventWithAssociations> {
  const event = await getEventWithAssociations(db, eventId);
  if (!event) throw new Error("event not found");
  if (event.creatorUserId !== actorUserId) throw new Error("فقط سازنده فعالیت می‌تواند آن را منتشر کند.");
  if (event.associations.length === 0) throw new Error("فعالیت باید دست‌کم به یک سازمان وابسته باشد.");
  if (!event.associations.every((a) => a.approvalStatus === "approved")) throw new Error("انتشار نیازمند تأیید همه سازمان‌های وابسته است.");
  await db.prepare(`UPDATE events SET status = 'published', updated_at = ? WHERE id = ?`).bind(now(), eventId).run();
  await audit(db, actorUserId, "event.publish", "event", eventId);
  return (await getEventWithAssociations(db, eventId))!;
}

/** Return a published event to draft (creator only). */
export async function unpublishEvent(db: D1Database, eventId: string, actorUserId: string): Promise<StoredEventWithAssociations> {
  const event = await getEventWithAssociations(db, eventId);
  if (!event) throw new Error("event not found");
  if (event.creatorUserId !== actorUserId) throw new Error("فقط سازنده فعالیت می‌تواند آن را به پیش‌نویس برگرداند.");
  await db.prepare(`UPDATE events SET status = 'draft', updated_at = ? WHERE id = ?`).bind(now(), eventId).run();
  await audit(db, actorUserId, "event.unpublish", "event", eventId);
  return (await getEventWithAssociations(db, eventId))!;
}

/** Discovery (§6.4): published + not hidden + fully approved, OR-matched and ranked. */
export async function searchDiscoverableEvents(db: D1Database, selectedTags: string[] = []): Promise<DiscoveredEvent<StoredEvent>[]> {
  const rows = await db.prepare(`SELECT * FROM events WHERE status = 'published' AND is_hidden = 0 ORDER BY starts_at ASC`).all<EventRow>();
  const events = rows.results.map(toStoredEvent);
  const associationsByEvent = new Map<string, EventAssociation[]>();
  const tagsByEvent = new Map<string, string[]>();
  for (const event of events) {
    const full = await getEventWithAssociations(db, event.id);
    if (full) {
      associationsByEvent.set(event.id, full.associations);
      tagsByEvent.set(event.id, full.tags);
    }
  }
  return searchAndRank(events, associationsByEvent, tagsByEvent, selectedTags);
}
