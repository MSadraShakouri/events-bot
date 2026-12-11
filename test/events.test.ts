import { describe, expect, it } from "vitest";
import {
  canCancelEvent,
  canDecidePublication,
  canManageCoOrganizers,
  canManageOrgMembers,
  canOperateEvent,
  validateFaq,
  isDiscoverable,
  isPublishable,
  isoToJalali,
  jalaliPartsNeedConfirmation,
  jalaliToIso,
  parseJalaliDateTime,
  normalizeTagSlug,
  searchAndRank,
  validateEventInput,
  type EventInput,
} from "../src/core/events";
import { createHubKeyboard, durationCoversKeyboard, eventDatesKeyboard, eventDurationKeyboard, eventFormsKeyboard, eventHomeKeyboard, eventOrgsKeyboard, profileMenuKeyboard, tagFilterKeyboard } from "../src/core/handlers";
import { parseCallback } from "../src/platforms/telegram/texts";
import {
  addEventCoOrganizer,
  addEventFaq,
  addOrganizationMember,
  addOrganizationMemberByActor,
  cancelEvent,
  createEvent,
  createOrganization,
  decideAssociation,
  getEventWithAssociations,
  deleteEventFaq,
  isEventCoOrganizer,
  listEventFaqs,
  listEventsForUser,
  listOrganizationMembers,
  publishEvent,
  removeEventCoOrganizer,
  removeOrganizationMember,
  searchDiscoverableEvents,
  setEventHidden,
  unpublishEvent,
} from "../src/db/events";
import { findUserByIdentifier } from "../src/db/users";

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
    if (sql.startsWith("SELECT user_id FROM event_co_organizers")) {
      return (this.db.coorgs.find((c) => c.event_id === this.args[0] && c.user_id === this.args[1]) ?? null) as T | null;
    }
    if (sql.startsWith("SELECT id FROM users WHERE id = ?")) {
      return (this.db.users.has(this.args[0] as string) ? { id: this.args[0] } : null) as T | null;
    }
    if (sql.startsWith("SELECT user_id FROM platform_accounts WHERE platform_user_id = ?")) {
      const a = this.db.accounts.find((x) => x.platform_user_id === this.args[0]);
      return (a ? { user_id: a.user_id } : null) as T | null;
    }
    if (sql.startsWith("SELECT user_id FROM platform_accounts WHERE LOWER(username)")) {
      const a = this.db.accounts.find((x) => String(x.username ?? "").toLowerCase() === String(this.args[0]).toLowerCase());
      return (a ? { user_id: a.user_id } : null) as T | null;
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
    if (sql.startsWith("SELECT e.* FROM events e JOIN event_organizations")) {
      const orgId = this.args[0];
      const eventIds = new Set(this.db.associations.filter((x) => x.organization_id === orgId && (!sql.includes("'pending'") || x.approval_status === "pending")).map((x) => x.event_id as string));
      const results = [...this.db.events.values()]
        .filter((e) => eventIds.has(e.id as string) && (sql.includes("'pending'") ? ["draft", "published"].includes(e.status as string) : e.status === "published"))
        .map((e) => ({ ...e }) as T);
      return { results };
    }
    if (sql.startsWith("SELECT id, question, answer FROM event_faqs")) {
      return { results: this.db.faqs.filter((f) => f.event_id === this.args[0]).sort((a, b) => Number(a.sort_order) - Number(b.sort_order)).map((f) => ({ id: f.id, question: f.question, answer: f.answer }) as T) };
    }
    if (sql.startsWith("SELECT e.*, CASE WHEN")) {
      const uid = this.args[0];
      const results = [...this.db.events.values()]
        .filter((e) => e.creator_user_id === uid || this.db.coorgs.some((c) => c.event_id === e.id && c.user_id === uid))
        .map((e) => ({ ...e, operator_role: e.creator_user_id === uid ? "creator" : "coorganizer" }) as T);
      return { results };
    }
    if (sql.startsWith("SELECT eco.user_id")) {
      return { results: this.db.coorgs.filter((c) => c.event_id === this.args[0]).map((c) => ({ user_id: c.user_id, first_name: null, last_name: null, username: this.db.accounts.find((a) => a.user_id === c.user_id)?.username ?? null }) as T) };
    }
    if (sql.startsWith("SELECT m.user_id")) {
      return { results: this.db.members.filter((m) => m.organization_id === this.args[0]).map((m) => ({ user_id: m.user_id, role: m.role, first_name: null, last_name: null, username: this.db.accounts.find((a) => a.user_id === m.user_id)?.username ?? null }) as T) };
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
    if (sql.startsWith("UPDATE events SET") && sql.includes("WHERE id = ?") && !sql.includes("status =")) {
      const cols = [...sql.matchAll(/(\w+) = \?/g)].map((m) => m[1]!);
      const ev = this.db.events.get(a[a.length - 1] as string);
      if (ev) cols.forEach((col, i) => { ev[col] = a[i]; });
      return {};
    }
    if (sql.startsWith("UPDATE events SET status = 'cancelled'")) {
      const ev = this.db.events.get(a[1] as string);
      if (ev) { ev.status = "cancelled"; ev.updated_at = a[0]; }
      return {};
    }
    if (sql.startsWith("INSERT OR IGNORE INTO event_co_organizers")) {
      const [eventId, user, by, created] = a as string[];
      if (!this.db.coorgs.some((c) => c.event_id === eventId && c.user_id === user)) this.db.coorgs.push({ event_id: eventId, user_id: user, added_by_user_id: by, created_at: created });
      return {};
    }
    if (sql.startsWith("DELETE FROM event_co_organizers")) {
      this.db.coorgs = this.db.coorgs.filter((c) => !(c.event_id === a[0] && c.user_id === a[1]));
      return {};
    }
    if (sql.startsWith("DELETE FROM event_faqs")) {
      this.db.faqs = this.db.faqs.filter((f) => !(f.id === a[0] && f.event_id === a[1]));
      return {};
    }
    if (sql.startsWith("DELETE FROM organization_members")) {
      this.db.members = this.db.members.filter((m) => !(m.organization_id === a[0] && m.user_id === a[1]));
      return {};
    }
    if (sql.startsWith("UPDATE events SET status = 'published'")) {
      const ev = this.db.events.get(a[1] as string);
      if (ev) { ev.status = "published"; ev.updated_at = a[0]; }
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
  coorgs: Row[] = [];
  accounts: Row[] = [];
  users = new Set<string>();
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
  it("jalaliToIso accepts forgiving input: short year, spaces, single digits", () => {
    // The exact user-reported case: ۴۰۵ ۹ ۲۶ ۷:۴۵
    expect(jalaliToIso("۴۰۵ ۹ ۲۶ ۷:۴۵")).toBe("2026-12-16T07:45:00.000Z");
    // Hour-only: minute inferred -> needs confirmation
    expect(jalaliToIso("۴۰۵ ۲ ۱۵ ۱۴")).toBe("2026-05-04T14:00:00.000Z");
    expect(jalaliPartsNeedConfirmation(parseJalaliDateTime("۴۰۵ ۲ ۱۵ ۱۴")!)).toBe(true);
    expect(jalaliPartsNeedConfirmation(parseJalaliDateTime("1405/09/26 14:30")!)).toBe(false);
    expect(jalaliPartsNeedConfirmation(parseJalaliDateTime("1405/09/26")!)).toBe(true); // defaulted time
    expect(jalaliToIso("1405-9-26 7:5")).toBe("2026-12-16T07:05:00.000Z");
    expect(jalaliToIso("05/9/26")).toBe("2026-12-16T10:00:00.000Z"); // 2-digit year -> 1405, default 10:00
    expect(jalaliToIso("405.9.26 19:05")).toBe("2026-12-16T19:05:00.000Z");
    expect(jalaliToIso("1405/13/01")).toBeNull();
    expect(jalaliToIso("1405/12/30")).toBeNull(); // 1405 is not a leap year
    expect(jalaliToIso("2026/09/26")).toBeNull(); // Gregorian year is out of Jalali range
    expect(jalaliToIso("1405/09/26 24:00")).toBeNull();
    expect(jalaliToIso("1405/09/26 10:60")).toBeNull();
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

  it("an event can be created with no organization (orgs only gate publishing)", async () => {
    const fake = db();
    const event = await createEvent(fake, "creator-1", input("", { organizationIds: [] }));
    expect(event.status).toBe("draft");
    expect(event.associations).toEqual([]);
  });

  it("support contact works with or without @ and is stored with it", async () => {
    expect(validateEventInput(input("o1", { supportContact: "MSadraShakouri" }))).toEqual([]);
    expect(validateEventInput(input("o1", { supportContact: "@MSadraShakouri" }))).toEqual([]);
    expect(validateEventInput(input("o1", { supportContact: "bad handle!" })).length).toBeGreaterThan(0);
    const fake = db();
    const event = await createEvent(fake, "creator-1", input("", { organizationIds: [], supportContact: "MSadraShakouri" }));
    expect(event.supportContact).toBe("@MSadraShakouri");
  });

  it("finished/archived partition: cancelled, archived status, or end date passed", async () => {
    const { isFinishedOrArchived } = await import("../src/core/events");
    const now = Date.parse("2026-12-20T00:00:00Z");
    expect(isFinishedOrArchived({ status: "published", endsAt: "2026-12-19T00:00:00Z" }, now)).toBe(true);
    expect(isFinishedOrArchived({ status: "published", endsAt: "2026-12-21T00:00:00Z" }, now)).toBe(false);
    expect(isFinishedOrArchived({ status: "cancelled", endsAt: null }, now)).toBe(true);
    expect(isFinishedOrArchived({ status: "archived", endsAt: null }, now)).toBe(true);
    expect(isFinishedOrArchived({ status: "draft", endsAt: null }, now)).toBe(false);
  });

  it("a new event has no invented dates", async () => {
    expect(validateEventInput(input("o1", { startsAt: null, endsAt: null }))).toEqual([]);
    const fake = db();
    const event = await createEvent(fake, "creator-1", input("", { organizationIds: [], startsAt: null, endsAt: null }));
    expect(event.startsAt).toBeNull();
    expect(event.endsAt).toBeNull();
  });
});

describe("Phase 3 UX flow (forms under events, orgs at publish)", () => {
  const U = "123e4567-e89b-12d3-a456-426614174000";
  const U2 = "123e4567-e89b-12d3-a456-426614174001";
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  const allWithin64 = (kb: NonNullable<ReturnType<typeof createHubKeyboard>>) => {
    for (const b of kb.flat()) expect(bytes(b!.callbackData)).toBeLessThanOrEqual(64);
  };

  it("main menu goes straight to your events page (no creation hub)", async () => {
    const { mainMenuKeyboard } = await import("../src/platforms/telegram/client");
    const data = mainMenuKeyboard()!.flat().map((b) => b!.callbackData);
    expect(data).toEqual(["f", "em", "i"]);
    const labels = mainMenuKeyboard()!.flat().map((b) => b!.label);
    expect(labels[1]).not.toContain("ساخت");
    allWithin64(mainMenuKeyboard()!);
  });

  it("create hub is events only — no standalone form, no org creation", () => {
    const data = createHubKeyboard()!.flat().map((b) => b!.callbackData);
    expect(data).toEqual(["ec", "em", "m"]);
    allWithin64(createHubKeyboard()!);
  });

  it("organizations live on the person (profile menu), not the creator hub", () => {
    expect(profileMenuKeyboard()!.flat().some((b) => b!.callbackData === "mo")).toBe(true);
  });

  it("event home: forms + orgs first, publish XOR unpublish, cancelled is bare", () => {
    const draft = eventHomeKeyboard(U)!.flat().map((b) => b!.callbackData);
    expect(draft[0]!).toBe(`efm:${U}`);
    expect(draft).toContain(`eo:${U}`);
    expect(draft.some((d) => d.startsWith("ep:"))).toBe(true);
    expect(draft.some((d) => d.startsWith("eu:"))).toBe(false);
    expect(draft.some((d) => d.startsWith("ehi:") || d.startsWith("er:"))).toBe(false);
    expect(eventHomeKeyboard(U, { published: true })!.flat().some((b) => b!.callbackData.startsWith("eu:"))).toBe(true);
    expect(eventHomeKeyboard(U, { published: true })!.flat().some((b) => b!.callbackData.startsWith("ep:"))).toBe(false);
    expect(eventHomeKeyboard(U, { cancelled: true })!.flat()).toHaveLength(1);
    expect(eventHomeKeyboard(U, { isCreator: false })!.flat().map((b) => b!.callbackData).some((d) => d.startsWith("ecx:"))).toBe(false);
    expect(eventHomeKeyboard(U)!.flat().map((b) => b!.callbackData).some((d) => d.startsWith("ecx:"))).toBe(true);
    allWithin64(eventHomeKeyboard(U)!);
  });

  it("event forms menu: new on top, this event's forms only, paginated", () => {
    const kb = eventFormsKeyboard(U, [{ id: U, title: "راند یک", currentVersion: 2 }], 0, 2)!;
    const data = kb.flat().map((b) => b!.callbackData);
    expect(data[0]).toBe("efc"); // new-form button at the top
    expect(data).toContain(`fh:${U}`);
    expect(data).toContain(`efm:${U}:1`); // next page
    expect(data.some((d) => d.startsWith("efa:"))).toBe(false); // no foreign/legacy forms
    expect(data[data.length - 1]!).toBe(`eh:${U}`);
    allWithin64(kb);
    const page2 = eventFormsKeyboard(U, [], 1, 2)!;
    const data2 = page2.flat().map((b) => b!.callbackData);
    expect(data2).toContain(`efm:${U}:0`); // prev page
    expect(data2.some((d) => d.endsWith(":2"))).toBe(false);
    allWithin64(page2);
  });

  it("event editors are 2-per-row; filled shows own emoji, empty shows ❌", () => {
    const kb = eventHomeKeyboard(U, { filled: ["description", "startsAt"] })!;
    // forms/orgs/faqs/coorgs full width, then editor pairs, publish, cancel, back
    expect(kb[2]![0]!.callbackData).toBe(`efa:${U}`);
    expect(kb[3]![0]!.callbackData).toBe(`eco:${U}`);
    expect(kb[4]!.length).toBe(2);
    expect(kb[5]!.length).toBe(2);
    expect(kb[6]!.length).toBe(2);
    const labels = kb.flat().map((b) => b!.label);
    expect(labels.some((l) => l.startsWith("📄 "))).toBe(true); // description filled
    expect(labels.some((l) => l.startsWith("❌ "))).toBe(true); // something empty
    const datesLabel = labels.find((l) => l.includes("تاریخ‌ها"))!;
    expect(datesLabel.startsWith("🗓️")).toBe(true); // startsAt filled
    const emptyKb = eventHomeKeyboard(U)!;
    expect(emptyKb.flat().map((b) => b!.label).find((l) => l.includes("تاریخ‌ها"))!.startsWith("❌")).toBe(true);
    const datesKb = eventDatesKeyboard(U, { hasStart: true, hasEnd: false, hasRegStart: false, hasRegEnd: true })!;
    expect(datesKb[0]![0]!.label.startsWith("🗓️")).toBe(true); // start filled
    expect(datesKb[0]![1]!.label.startsWith("❌")).toBe(true); // end empty
    expect(datesKb[1]![1]!.label.startsWith("🗓️")).toBe(true); // reg-end filled
    expect(datesKb.flat().some((b) => b!.callbackData === `ee:duration:${U}`)).toBe(true);
    allWithin64(kb);
    allWithin64(datesKb);
  });

  it("event orgs menu: choose + create in one menu, single-UUID toggles", () => {
    const kb = eventOrgsKeyboard([{ id: U, name: "بسیج" }, { id: U2, name: "انجمن" }], [U], `eh:${U}`)!;
    const data = kb.flat().map((b) => b!.callbackData);
    expect(data).toContain(`eot:${U}`);
    expect(data).toContain("oc");
    expect(data[data.length - 1]!).toBe(`eh:${U}`);
    allWithin64(kb);
  });

  it("duration keyboards: pattern + coverage choices, short callbacks", () => {
    const dk = eventDurationKeyboard(U)!;
    expect(dk.flat().map((b) => b!.callbackData)).toContain("don");
    expect(dk.flat().map((b) => b!.callbackData)).toContain("dmu");
    expect(dk.flat().map((b) => b!.callbackData)).toContain("drc");
    allWithin64(dk);
    const ck = durationCoversKeyboard(U)!;
    expect(ck.flat().map((b) => b!.callbackData)).toContain("dwh");
    expect(ck.flat().map((b) => b!.callbackData)).toContain("dpe");
    allWithin64(ck);
    expect(parseCallback("don")).toEqual({ kind: "durationOne" });
    expect(parseCallback("dwh")).toEqual({ kind: "durationWhole" });
  });

  it("tag filter uses index callbacks", () => {
    const kb = tagFilterKeyboard(["ورزش", "آموزشی"], ["ورزش"])!;
    const data = kb.flat().map((b) => b!.callbackData);
    expect(data).toContain("tg:0");
    expect(data).toContain("tg:1");
    allWithin64(kb);
  });

  it("single-id callbacks parse; old double-UUID format is unknown (the bug)", () => {
    expect(parseCallback(`eot:${U}`)).toEqual({ kind: "eventOrgToggle", orgId: U });
    expect(parseCallback(`oa:${U}`)).toEqual({ kind: "orgApprove", eventId: U });
    expect(parseCallback(`or:${U}`)).toEqual({ kind: "orgReject", eventId: U });
    expect(parseCallback("tg:12")).toEqual({ kind: "tagToggle", index: 12 });
    expect(parseCallback(`efm:${U}`)).toEqual({ kind: "eventForms", eventId: U, page: 0 });
    expect(parseCallback(`efm:${U}:3`)).toEqual({ kind: "eventForms", eventId: U, page: 3 });
    expect(parseCallback(`ecx:${U}`)).toEqual({ kind: "eventCancelAsk", eventId: U });
    expect(parseCallback(`eca:${U}`)).toEqual({ kind: "eventCancelAsk2", eventId: U });
    expect(parseCallback("ecl1")).toEqual({ kind: "eventClear1" });
    expect(parseCallback("ecl2")).toEqual({ kind: "eventClear2" });
    expect(parseCallback("ecl3")).toEqual({ kind: "eventClearExec" });
    expect(parseCallback("fmc1")).toEqual({ kind: "formMetaClear1" });
    expect(parseCallback("fmc3")).toEqual({ kind: "formMetaClearExec" });
    expect(parseCallback("fmv2:field_1")).toEqual({ kind: "formFieldDeleteConfirm2", stableKey: "field_1" });
    expect(parseCallback("em")).toEqual({ kind: "myEvents", page: 0, archived: false });
    expect(parseCallback("em:2")).toEqual({ kind: "myEvents", page: 2, archived: false });
    expect(parseCallback("em:1:2")).toEqual({ kind: "myEvents", page: 2, archived: true });
    expect(parseCallback("em:0:0")).toEqual({ kind: "myEvents", page: 0, archived: false });
    expect(parseCallback("efc")).toEqual({ kind: "eventFormCreate" });
    expect(parseCallback("ftg")).toEqual({ kind: "findTags" });
    expect(parseCallback(`erg:${U}`)).toEqual({ kind: "eventRegister", eventId: U });
    expect(parseCallback(`efa:${U}`)).toEqual({ kind: "eventFaqs", eventId: U });
    expect(parseCallback("efad")).toEqual({ kind: "eventFaqAdd" });
    expect(parseCallback(`efx:${U}`)).toEqual({ kind: "eventFaqDelete", faqId: U });
    expect(parseCallback(`eco:${U}`)).toEqual({ kind: "eventCoorgs", eventId: U });
    expect(parseCallback("ecoa")).toEqual({ kind: "eventCoorgAdd" });
    expect(parseCallback(`ecor:${U}`)).toEqual({ kind: "eventCoorgRemove", userId: U });
    expect(parseCallback(`om:${U}`)).toEqual({ kind: "orgMembers", orgId: U });
    expect(parseCallback("oma")).toEqual({ kind: "orgMemberAdd" });
    expect(parseCallback(`omx:${U}`)).toEqual({ kind: "orgMemberRemove", userId: U });
    expect(parseCallback("omra")).toEqual({ kind: "orgMemberRole", role: "admin" });
    expect(parseCallback("omrr")).toEqual({ kind: "orgMemberRole", role: "representative" });
    // The old formats that produced "unknown command" for users:
    expect(parseCallback(`eot:new:${U}`).kind).toBe("unknown");
    expect(parseCallback(`eot:${U}:${U2}`).kind).toBe("unknown");
    expect(parseCallback(`oa:${U}:${U2}`).kind).toBe("unknown");
    expect(bytes(`eot:${U}:${U2}`)).toBeGreaterThan(64);
  });
});

describe("Phase 3 gaps (§15 FAQs, §16.1 org members, §16.6 co-organizers)", () => {
  it("pure rules: operator/manage gates + faq validation", () => {
    expect(canOperateEvent("c", "c", false)).toBe(true);
    expect(canOperateEvent("o", "c", true)).toBe(true);
    expect(canOperateEvent("x", "c", false)).toBe(false);
    expect(canManageCoOrganizers("c", "c")).toBe(true);
    expect(canManageCoOrganizers("o", "c")).toBe(false);
    expect(canManageOrgMembers("admin")).toBe(true);
    expect(canManageOrgMembers("representative")).toBe(false);
    expect(validateFaq("سوال؟", "پاسخ.")).toBeNull();
    expect(validateFaq("", "پاسخ.")).not.toBeNull();
    expect(validateFaq("سوال؟", "x".repeat(1001))).not.toBeNull();
  });

  it("co-organizers: creator manages roster, operator publishes, cancel stays creator-only", async () => {
    const fake = db();
    const fdb = fake as unknown as FakeDB;
    const org = await createOrganization(fake, "بسیج");
    await addOrganizationMember(fake, org.id, "rep-1", "admin");
    const event = await createEvent(fake, "creator-1", input(org.id));
    await decideAssociation(fake, event.id, org.id, "approved", "rep-1");

    // Only the creator manages the roster; creator cannot be added to it.
    await expect(addEventCoOrganizer(fake, event.id, "op-1", "stranger")).rejects.toThrow();
    await expect(addEventCoOrganizer(fake, event.id, "creator-1", "creator-1")).rejects.toThrow();
    await addEventCoOrganizer(fake, event.id, "op-1", "creator-1");
    expect(await isEventCoOrganizer(fake, event.id, "op-1")).toBe(true);
    await expect(removeEventCoOrganizer(fake, event.id, "op-1", "op-1")).rejects.toThrow();

    // Co-organizer appears in "my events" as coorganizer; creator as creator.
    expect((await listEventsForUser(fake, "op-1")).map((e) => e.operatorRole)).toEqual(["coorganizer"]);
    expect((await listEventsForUser(fake, "creator-1")).map((e) => e.operatorRole)).toEqual(["creator"]);

    // Operator may publish (§16.6) but NOT cancel (§8.4).
    const published = await publishEvent(fake, event.id, "op-1");
    expect(published.status).toBe("published");
    await expect(cancelEvent(fake, event.id, "op-1")).rejects.toThrow();

    // Creator removes the co-organizer; operator rights end.
    await removeEventCoOrganizer(fake, event.id, "op-1", "creator-1");
    expect(await isEventCoOrganizer(fake, event.id, "op-1")).toBe(false);
    expect(fdb.coorgs).toHaveLength(0);
  });

  it("faqs: operators add/list/delete; strangers and bad text rejected; shown on event", async () => {
    const fake = db();
    const event = await createEvent(fake, "creator-1", input("", { organizationIds: [] }));
    await expect(addEventFaq(fake, event.id, "stranger", "سوال؟", "پاسخ.")).rejects.toThrow();
    await expect(addEventFaq(fake, event.id, "creator-1", "", "پاسخ.")).rejects.toThrow();
    const faq = await addEventFaq(fake, event.id, "creator-1", "هزینه دارد؟", "خیر، رایگان است.");
    await addEventCoOrganizer(fake, event.id, "op-1", "creator-1");
    await addEventFaq(fake, event.id, "op-1", "کجا برگزار می‌شود؟", "دانشگاه خوارزمی.");
    expect((await listEventFaqs(fake, event.id)).map((f) => f.question)).toEqual(["هزینه دارد؟", "کجا برگزار می‌شود؟"]);
    expect((await getEventWithAssociations(fake, event.id))?.faqs).toHaveLength(2);
    await deleteEventFaq(fake, event.id, faq.id, "op-1");
    expect((await listEventFaqs(fake, event.id)).map((f) => f.question)).toEqual(["کجا برگزار می‌شود؟"]);
  });

  it("org members: admins appoint/remove; representatives cannot; last admin protected", async () => {
    const fake = db();
    const org = await createOrganization(fake, "انجمن اسلامی");
    await addOrganizationMember(fake, org.id, "admin-1", "admin");
    await addOrganizationMember(fake, org.id, "rep-1", "representative");

    await expect(addOrganizationMemberByActor(fake, org.id, "x", "representative", "rep-1")).rejects.toThrow();
    await addOrganizationMemberByActor(fake, org.id, "rep-2", "representative", "admin-1");
    expect((await listOrganizationMembers(fake, org.id)).map((m) => m.userId)).toContain("rep-2");

    await expect(removeOrganizationMember(fake, org.id, "rep-2", "rep-1")).rejects.toThrow();
    // Sole admin cannot be removed (§16.1: platform owner rescues).
    await expect(removeOrganizationMember(fake, org.id, "admin-1", "admin-1")).rejects.toThrow();
    await addOrganizationMemberByActor(fake, org.id, "admin-2", "admin", "admin-1");
    await removeOrganizationMember(fake, org.id, "rep-2", "admin-1");
    expect((await listOrganizationMembers(fake, org.id)).map((m) => m.userId)).not.toContain("rep-2");
  });

  it("findUserByIdentifier resolves numeric uid, @username, and UUID", async () => {
    const fake = db();
    const fdb = fake as unknown as FakeDB;
    fdb.users.add("user-1");
    fdb.accounts.push({ user_id: "user-1", platform: "telegram", platform_user_id: "5187438119", username: "Sadraid" });
    expect(await findUserByIdentifier(fake, "5187438119")).toBe("user-1");
    expect(await findUserByIdentifier(fake, "@sadraid")).toBe("user-1");
    expect(await findUserByIdentifier(fake, "user-1")).toBeNull(); // not a UUID, uid, or username
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    fdb.users.add(uuid);
    expect(await findUserByIdentifier(fake, uuid)).toBe(uuid);
    expect(await findUserByIdentifier(fake, "  ")).toBeNull();
  });
});
