import { describe, expect, it } from "vitest";
import {
  canCancelEvent,
  canDecidePublication,
  isDiscoverable,
  isPublishable,
  isoToJalali,
  jalaliToIso,
  normalizeTagSlug,
  searchAndRank,
  validateEventInput,
  type EventInput,
} from "../src/core/events";
import {
  addOrganizationMember,
  cancelEvent,
  createEvent,
  createOrganization,
  decideAssociation,
  getEventWithAssociations,
  searchDiscoverableEvents,
  setEventHidden,
  unpublishEvent,
} from "../src/db/events";

type Row = Record<string, unknown>;

class FakeStatement {
  constructor(private db: FakeDB, private sql: string, private args: unknown[] = []) {}
  bind(...args: unknown[]) { return new FakeStatement(this.db, this.sql, args); }
  normalized() { return this.sql.replace(/\s+/g, " ").trim(); }

  async first<T>(): Promise<T | null> {
    const sql = this.normalized();
    if (sql.startsWith("SELECT role FROM organization_members")) {
      const row = this.db.members.find((m) => m.organization_id === this.args[0] && m.user_id === this.args[1]);
      return (row ? { role: row.role } : null) as T | null;
    }
    if (sql.startsWith("SELECT id, slug FROM tags")) {
      return (this.db.tags.find((t) => t.slug === this.args[0]) ?? null) as T | null;
    }
    if (sql.startsWith("SELECT * FROM events WHERE id = ?")) {
      return (this.db.events.get(this.args[0] as string) ?? null) as T | null;
    }
    return null;
  }

  async all<T>(): Promise<{ results: T[] }> {
    const sql = this.normalized();
    if (sql.startsWith("SELECT * FROM event_organizations")) {
      return { results: this.db.associations.filter((a) => a.event_id === this.args[0]).map((a) => ({ ...a }) as T) };
    }
    if (sql.startsWith("SELECT tags.slug")) {
      const results = this.db.eventTags
        .filter((et) => et.event_id === this.args[0])
        .map((et) => ({ slug: this.db.tags.find((t) => t.id === et.tag_id)?.slug }))
        .filter((r) => r.slug) as unknown as T[];
      return { results };
    }
    if (sql.startsWith("SELECT * FROM events WHERE creator_user_id = ?")) {
      return { results: [...this.db.events.values()].filter((e) => e.creator_user_id === this.args[0]).map((e) => ({ ...e }) as T) };
    }
    if (sql.startsWith("SELECT * FROM events WHERE status = 'published'")) {
      return { results: [...this.db.events.values()].filter((e) => e.status === "published" && e.is_hidden === 0).map((e) => ({ ...e }) as T) };
    }
    return { results: [] };
  }

  async run() {
    const sql = this.normalized();
    const a = this.args;
    if (sql.startsWith("INSERT INTO organizations")) {
      const [id, name, description, created, updated] = a as string[];
      this.db.orgs.set(id!, { id, name, description, created_at: created, updated_at: updated });
      return {};
    }
    if (sql.startsWith("INSERT OR REPLACE INTO organization_members")) {
      const [org, user, role, created] = a as string[];
      this.db.members = this.db.members.filter((m) => !(m.organization_id === org && m.user_id === user));
      this.db.members.push({ organization_id: org, user_id: user, role, created_at: created });
      return {};
    }
    if (sql.startsWith("INSERT INTO tags")) {
      const [id, slug, label, created] = a as string[];
      this.db.tags.push({ id, slug, label, created_at: created });
      return {};
    }
    if (sql.startsWith("INSERT INTO events")) {
      const [id, creator, title, description, location, support, formId, starts, ends, regOpen, regClose, pattern, config, capMode, cap, pay, created, updated] = a as unknown[];
      this.db.events.set(id as string, {
        id, creator_user_id: creator, title, description, location, support_contact: support, form_id: formId,
        status: "draft", is_hidden: 0, hidden_reason: null, starts_at: starts, ends_at: ends,
        registration_opens_at: regOpen, registration_closes_at: regClose, duration_pattern: pattern,
        capacity_mode: capMode, capacity: cap, payment_placement: pay, created_at: created, updated_at: updated,
      });
      return {};
    }
    if (sql.startsWith("INSERT INTO event_organizations")) {
      const [eventId, orgId, created] = a as string[];
      this.db.associations.push({ event_id: eventId, organization_id: orgId, approval_status: "pending", decided_by_user_id: null, decided_at: null, created_at: created });
      return {};
    }
    if (sql.startsWith("INSERT OR IGNORE INTO event_tags")) {
      const [eventId, tagId] = a as string[];
      if (!this.db.eventTags.some((et) => et.event_id === eventId && et.tag_id === tagId)) this.db.eventTags.push({ event_id: eventId, tag_id: tagId });
      return {};
    }
    if (sql.startsWith("INSERT INTO event_faqs")) {
      this.db.faqs.push({ id: a[0], event_id: a[1], question: a[2], answer: a[3], sort_order: a[4] });
      return {};
    }
    if (sql.startsWith("INSERT INTO admin_actions")) {
      this.db.audits.push({ id: a[0], actor: a[1], action: a[2], target: a[4] });
      return {};
    }
    if (sql.startsWith("UPDATE event_organizations SET")) {
      const [status, by, at, eventId, orgId] = a as string[];
      const row = this.db.associations.find((r) => r.event_id === eventId && r.organization_id === orgId);
      if (row) { row.approval_status = status; row.decided_by_user_id = by; row.decided_at = at; }
      return {};
    }
    if (sql.startsWith("UPDATE events SET is_hidden")) {
      const [hidden, reason, updated, id] = a as unknown[];
      const ev = this.db.events.get(id as string);
      if (ev) { ev.is_hidden = hidden; ev.hidden_reason = reason; ev.updated_at = updated; }
      return {};
    }
    if (sql.startsWith("UPDATE events SET status = 'draft'")) {
      const ev = this.db.events.get(a[1] as string);
      if (ev) { ev.status = "draft"; ev.updated_at = a[0]; }
      return {};
    }
    if (sql.startsWith("UPDATE events SET status = 'cancelled'")) {
      const ev = this.db.events.get(a[1] as string);
      if (ev) { ev.status = "cancelled"; ev.updated_at = a[0]; }
      return {};
    }
    throw new Error(`Fake: unhandled SQL: ${sql}`);
  }
}

class FakeDB {
  orgs = new Map<string, Row>();
  members: Row[] = [];
  events = new Map<string, Row>();
  associations: Row[] = [];
  tags: Row[] = [];
  eventTags: Row[] = [];
  faqs: Row[] = [];
  audits: Row[] = [];
  prepare(sql: string) { return new FakeStatement(this, sql); }
  async batch(stmts: FakeStatement[]) { for (const s of stmts) await s.run(); return []; }
}
const db = () => new FakeDB() as unknown as D1Database;

const input = (org: string, extra: Partial<EventInput> = {}): EventInput => ({
  title: "کارگاه مهارت",
  startsAt: "2026-12-20T10:00:00Z",
  endsAt: "2026-12-20T14:00:00Z",
  durationPattern: "one_day",
  capacityMode: "fixed",
  capacity: 40,
  organizationIds: [org],
  tags: ["ورزش", "آموزشی"],
  ...extra,
});

describe("event validation (PLAN §6)", () => {
  it("rejects empty title, bad dates, no org, fixed capacity without capacity", () => {
    const errors = validateEventInput(input("o1", { title: "ا", endsAt: "2026-12-19T10:00:00Z", organizationIds: [], capacity: null }));
    expect(errors.length).toBeGreaterThanOrEqual(3);
  });
  it("requires sessions for recurring events", () => {
    expect(validateEventInput(input("o1", { durationPattern: "recurring" })).some((e) => e.includes("جلسات"))).toBe(true);
    expect(validateEventInput(input("o1", { durationPattern: "recurring", durationConfig: { sessions: 4 } }))).toEqual([]);
  });
  it("converts Jalali dates both ways", () => {
    expect(jalaliToIso("1405/09/25 10:00")).toBe("2026-12-15T10:00:00.000Z");
    expect(isoToJalali("2026-12-15T10:00:00.000Z")).toEqual({ year: 1405, month: 9, day: 25 });
    expect(jalaliToIso("not a date")).toBeNull();
  });
  it("normalizes Persian tag slugs", () => {
    expect(normalizeTagSlug("  ورزش ")).toBe("ورزش");
    expect(normalizeTagSlug("")).toBeNull();
  });
});

describe("publication approval (§16.3)", () => {
  it("publishable only when every association approved", () => {
    expect(isPublishable([])).toBe(false);
    expect(isPublishable([{ organizationId: "a", approvalStatus: "approved" }])).toBe(true);
    expect(isPublishable([{ organizationId: "a", approvalStatus: "approved" }, { organizationId: "b", approvalStatus: "pending" }])).toBe(false);
  });
  it("discoverable requires published + not hidden + publishable", () => {
    const approved = [{ organizationId: "a", approvalStatus: "approved" as const }];
    expect(isDiscoverable({ id: "e", status: "published", isHidden: false, startsAt: "2026-01-01" }, approved)).toBe(true);
    expect(isDiscoverable({ id: "e", status: "published", isHidden: true, startsAt: "2026-01-01" }, approved)).toBe(false);
    expect(isDiscoverable({ id: "e", status: "draft", isHidden: false, startsAt: "2026-01-01" }, approved)).toBe(false);
  });
  it("only admin/representative can decide; only creator cancels", () => {
    expect(canDecidePublication("admin")).toBe(true);
    expect(canDecidePublication("representative")).toBe(true);
    expect(canDecidePublication(null)).toBe(false);
    expect(canCancelEvent("u1", "u1")).toBe(true);
    expect(canCancelEvent("u2", "u1")).toBe(false);
  });
});

describe("discovery search + ranking (§6.4)", () => {
  const events = [
    { id: "e1", status: "published" as const, isHidden: false, startsAt: "2026-12-21T10:00:00Z" },
    { id: "e2", status: "published" as const, isHidden: false, startsAt: "2026-12-20T10:00:00Z" },
    { id: "e3", status: "published" as const, isHidden: false, startsAt: "2026-12-19T10:00:00Z" },
  ];
  const assocs = new Map(events.map((e) => [e.id, [{ organizationId: "o", approvalStatus: "approved" as const }]]));
  it("OR-matches and ranks by matched tags, then start time", () => {
    const tags = new Map([["e1", ["ورزش", "آموزشی"]], ["e2", ["ورزش"]], ["e3", ["فرهنگی"]]]);
    const found = searchAndRank(events, assocs, tags, ["ورزش", "آموزشی"]);
    expect(found.map((f) => f.id)).toEqual(["e1", "e2"]); // e3 has neither; e1 matches 2
    expect(found[0]!.matchedTagCount).toBe(2);
  });
  it("no tags selected returns all discoverable soonest-first", () => {
    const found = searchAndRank(events, assocs, new Map(events.map((e) => [e.id, []])), []);
    expect(found.map((f) => f.id)).toEqual(["e3", "e2", "e1"]);
  });
});

describe("event persistence", () => {
  it("creates draft with pending associations + tags, decides, discovers, hides", async () => {
    const fake = db();
    const org = await createOrganization(fake, "بسیج دانشگاه");
    await addOrganizationMember(fake, org.id, "rep-1", "representative");
    const event = await createEvent(fake, "creator-1", input(org.id));
    expect(event.status).toBe("draft");
    expect(event.associations).toEqual([{ organizationId: org.id, approvalStatus: "pending" }]);
    expect(event.tags.sort()).toEqual(["آموزشی", "ورزش"]);

    // Non-member cannot decide
    await expect(decideAssociation(fake, event.id, org.id, "approved", "stranger")).rejects.toThrow();
    // Representative can
    const decided = await decideAssociation(fake, event.id, org.id, "approved", "rep-1");
    expect(decided.approvalStatus).toBe("approved");

    // Draft is not discoverable even when approved
    expect(await searchDiscoverableEvents(fake)).toHaveLength(0);

    // Publish via direct status flip (status transitions are a later phase)
    (fake as unknown as FakeDB).events.get(event.id)!.status = "published";
    expect((await searchDiscoverableEvents(fake, ["ورزش"])).map((e) => e.id)).toEqual([event.id]);
    expect(await searchDiscoverableEvents(fake, ["فرهنگی"])).toHaveLength(0);

    // Hidden removes from discovery but never deletes
    await setEventHidden(fake, event.id, "rep-1", true, "محتوای نامناسب");
    expect(await searchDiscoverableEvents(fake)).toHaveLength(0);
    const hidden = await getEventWithAssociations(fake, event.id);
    expect(hidden?.isHidden).toBe(true);
    expect(hidden?.hiddenReason).toBe("محتوای نامناسب");

    // Only the creator cancels
    await expect(cancelEvent(fake, event.id, "rep-1")).rejects.toThrow();
    const cancelled = await cancelEvent(fake, event.id, "creator-1");
    expect(cancelled.status).toBe("cancelled");
    expect((fake as unknown as FakeDB).audits.length).toBeGreaterThanOrEqual(3);
  });

  it("rejects invalid events before writing", async () => {
    const fake = db();
    const org = await createOrganization(fake, "انجمن اسلامی");
    await expect(createEvent(fake, "c", input(org.id, { title: "x" }))).rejects.toThrow();
    expect((fake as unknown as FakeDB).events.size).toBe(0);
  });
});
