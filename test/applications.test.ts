import { describe, expect, it } from "vitest";
import {
  buildCsv,
  csvCell,
  evaluateEligibility,
  occupiesSeat,
  refundEligible,
  seatAvailable,
  segmentMatches,
  socialProofCount,
  sortQueue,
  canDecide,
  canWithdraw,
  canCancelOwn,
} from "../src/core/applications";
import { countOccupying, decideApplication, getApplication, getOrCreateDraft, submitApplication } from "../src/db/applications";

describe("seat + status rules (§10)", () => {
  it("occupying statuses reserve seats, drafts/waitlist/decided-away do not", () => {
    for (const s of ["submitted", "under_review", "approved", "confirmed"] as const) expect(occupiesSeat(s)).toBe(true);
    for (const s of ["in_progress", "rejected", "waitlisted", "withdrawn", "cancelled"] as const) expect(occupiesSeat(s)).toBe(false);
  });
  it("seatAvailable: unlimited always fits, fixed fits below capacity", () => {
    expect(seatAvailable("unlimited", null, 999)).toBe(true);
    expect(seatAvailable("fixed", 3, 2)).toBe(true);
    expect(seatAvailable("fixed", 3, 3)).toBe(false);
  });
  it("review/withdraw/cancel gates (§8.3)", () => {
    expect(canDecide("submitted")).toBe(true);
    expect(canDecide("under_review")).toBe(true);
    expect(canDecide("waitlisted")).toBe(true);
    expect(canDecide("approved")).toBe(false);
    expect(canWithdraw("submitted")).toBe(true);
    expect(canWithdraw("approved")).toBe(false);
    expect(canCancelOwn("approved")).toBe(true);
    expect(canCancelOwn("submitted")).toBe(false);
  });
});

describe("eligibility (§7)", () => {
  const profile = { field_of_study: "مهندسی صنایع", entry_year: "1404", gender: "male" } as Record<string, string | null>;
  it("hard criteria block on mismatch, pass on match", () => {
    const crit = [{ profileFieldKey: "field_of_study", kind: "hard" as const, values: ["مهندسی صنایع", "مهندسی برق"] }];
    expect(evaluateEligibility(profile, crit).hardBlocked).toBe(false);
    expect(evaluateEligibility({ ...profile, field_of_study: "حقوق" }, crit).hardBlocked).toBe(true);
    // Empty profile value never matches a hard criterion
    expect(evaluateEligibility({ ...profile, field_of_study: null }, crit).hardBlocked).toBe(true);
  });
  it("priority criteria only flag, never block", () => {
    const crit = [{ profileFieldKey: "entry_year", kind: "priority" as const, values: ["1404"] }];
    expect(evaluateEligibility(profile, crit)).toMatchObject({ isPriority: true, hardBlocked: false });
    expect(evaluateEligibility({ ...profile, entry_year: "1402" }, crit)).toMatchObject({ isPriority: false, hardBlocked: false });
  });
});

describe("refund eligibility (§9.2) + waitlist queue (§10)", () => {
  it("one shared rule for participant and event cancellations", () => {
    expect(refundEligible("none", 5, 100)).toBe(false);
    expect(refundEligible("always", null, 0)).toBe(true);
    expect(refundEligible("min_participants", 20, 25)).toBe(true);
    expect(refundEligible("min_participants", 20, 10)).toBe(false);
  });
  it("queue: priority first, then earliest", () => {
    const q = sortQueue([
      { applicationId: "c", isPriority: false, createdAt: "2026-12-11T10:00:00Z" },
      { applicationId: "b", isPriority: true, createdAt: "2026-12-11T11:00:00Z" },
      { applicationId: "a", isPriority: true, createdAt: "2026-12-11T09:00:00Z" },
    ]);
    expect(q.map((e) => e.applicationId)).toEqual(["a", "b", "c"]);
  });
});

describe("csv + social proof + segments (§17, §6.5, §12.1)", () => {
  it("csvCell quotes commas/quotes/newlines; buildCsv has BOM + CRLF", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell(null)).toBe("");
    const csv = buildCsv(["نام", "متن"], [["سلام", "خط یک\nخط دو"]]);
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv).toContain("\r\n");
  });
  it("social proof counts only shared applicants, never names", () => {
    const n = socialProofCount(["e1"], new Map([["e1", new Set(["u1", "u2", "u3"])]]), new Set(["u2", "u4"]));
    expect(n).toBe(1);
  });
  it("segments pick the right statuses", () => {
    expect(segmentMatches("submitted", "awaiting_review")).toBe(true);
    expect(segmentMatches("approved", "awaiting_review")).toBe(false);
    expect(segmentMatches("waitlisted", "waitlisted")).toBe(true);
    expect(segmentMatches("withdrawn", "cancelled")).toBe(true);
    expect(segmentMatches("in_progress", "started")).toBe(true);
  });
});

// --- DB layer: atomic submit + draft uniqueness + decide-once ---------------

type Row = Record<string, unknown>;

class FakeStatement {
  constructor(private db: FakeDB, private sql: string, private args: unknown[] = []) {}
  bind(...args: unknown[]) { return new FakeStatement(this.db, this.sql, args); }
  normalized() { return this.sql.replace(/\s+/g, " ").trim(); }

  async first<T>(): Promise<T | null> {
    const sql = this.normalized();
    if (sql.startsWith("SELECT * FROM applications WHERE event_id = ?") && sql.endsWith("user_id = ?")) {
      return (this.db.apps.find((a) => a.event_id === this.args[0] && a.user_id === this.args[1]) ?? null) as T | null;
    }
    if (sql.startsWith("SELECT * FROM applications WHERE id = ?")) {
      return (this.db.apps.find((a) => a.id === this.args[0]) ?? null) as T | null;
    }
    if (sql.startsWith("SELECT capacity_mode, capacity FROM events")) {
      const e = this.db.event;
      return e ? ({ capacity_mode: e.capacity_mode, capacity: e.capacity } as T) : null;
    }
    if (sql.startsWith("SELECT COUNT(*) AS n")) {
      const n = this.db.apps.filter((a) => a.event_id === this.args[0] && ["submitted", "under_review", "approved", "confirmed"].includes(a.status as string)).length;
      return ({ n } as T);
    }
    if (sql.startsWith("SELECT * FROM applications WHERE event_id = ? ORDER BY")) {
      return { results: this.db.apps.filter((a) => a.event_id === this.args[0]) } as unknown as T | null;
    }
    return null;
  }

  async all<T>(): Promise<{ results: T[] }> {
    const sql = this.normalized();
    if (sql.startsWith("SELECT * FROM applications")) {
      return { results: this.db.apps.filter((a) => a.event_id === this.args[0] || a.user_id === this.args[0]).map((a) => ({ ...a }) as T) };
    }
    return { results: [] };
  }

  async run() {
    const sql = this.normalized();
    const a = this.args;
    if (sql.startsWith("INSERT OR IGNORE INTO applications")) {
    if (!this.db.apps.some((x) => x.event_id === this.args[1] && x.user_id === this.args[4])) {
      const [id, eventId, formId, formVersionId, userId, , , lastActivity, created, updated] = this.args as string[];
      this.db.apps.push({ id, event_id: eventId, form_id: formId, form_version_id: formVersionId, user_id: userId, status: "in_progress", is_priority: 0, meeting_sessions_json: null, answers_json: "{}", submitted_at: null, decided_at: null, decided_by_user_id: null, decision_note: null, last_activity_at: lastActivity, created_at: created, updated_at: updated });
    }
    return { meta: { changes: 1 } };
  }
  if (sql.startsWith("INSERT INTO applications")) {
      const [id, eventId, formId, formVersionId, userId, , , lastActivity, created, updated] = a as string[];
      this.db.apps.push({
        id, event_id: eventId, form_id: formId, form_version_id: formVersionId, user_id: userId,
        status: "in_progress", is_priority: 0, meeting_sessions_json: null, answers_json: "{}",
        submitted_at: null, decided_at: null, decided_by_user_id: null, decision_note: null,
        last_activity_at: lastActivity, created_at: created, updated_at: updated,
      });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE applications SET status = CASE WHEN")) {
      // Atomic seat reservation: simulate the in-statement guard.
      const app = this.db.apps.find((x) => x.id === a[7]);
      if (!app || app.status as string !== "in_progress") return { meta: { changes: 0 } };
      const occupying = this.db.apps.filter((x) => x.event_id === app.event_id && ["submitted", "under_review", "approved", "confirmed"].includes(x.status as string)).length;
      const mode = a[0] as string;
      const cap = Number(a[2]);
      app.status = mode === "unlimited" || occupying < cap ? "submitted" : "waitlisted";
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE applications SET status = ?, decided_at = ?")) {
      const [status, decidedAt, by, note, updated, id] = a as string[];
      const app = this.db.apps.find((x) => x.id === id);
      if (!app || !["submitted", "under_review", "waitlisted"].includes(app.status as string)) return { meta: { changes: 0 } };
      app.status = status; app.decided_at = decidedAt; app.decided_by_user_id = by; app.decision_note = note; app.updated_at = updated;
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE applications SET status = 'in_progress'")) {
      const app = this.db.apps.find((x) => x.id === a[6]);
      if (app) { app.status = "in_progress"; app.answers_json = "{}"; app.submitted_at = null; }
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE applications SET answers_json = ?")) {
      const app = this.db.apps.find((x) => x.id === a[a.length - 1]);
      if (app) { app.answers_json = a[0] as string; app.updated_at = a[2] as string; }
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("DELETE FROM scheduled_messages")) return { meta: { changes: 1 } };
    if (sql.startsWith("INSERT INTO admin_actions")) return { meta: { changes: 1 } };
    throw new Error(`Fake: unhandled SQL: ${sql}`);
  }
}

class FakeDB {
  apps: Row[] = [];
  event: Row = { capacity_mode: "fixed", capacity: 1 };
  prepare(sql: string) { return new FakeStatement(this, sql); }
  async batch(stmts: FakeStatement[]) { for (const s of stmts) await s.run(); return []; }
}
const db = () => new FakeDB() as unknown as D1Database;

describe("applications db: draft uniqueness, submit capacity, decide-once", () => {
  const definition = {
    fields: [
      { stableKey: "q1", label: "سوال", type: "short_text" as const, required: true, sortOrder: 0 },
    ],
  };

  it("getOrCreateDraft returns one row per (event, user) and resumes it", async () => {
    const fake = db();
    const d1 = await getOrCreateDraft(fake, "e1", "f1", "v1", "u1");
    const d2 = await getOrCreateDraft(fake, "e1", "f1", "v1", "u1");
    expect(d2.id).toBe(d1.id);
    expect(((fake as unknown as FakeDB).apps)).toHaveLength(1);
  });

  it("submit reserves the only seat; the next submit goes waitlisted (capacity=1)", async () => {
    const fake = db();
    for (const u of ["u1", "u2"]) {
      const d = await getOrCreateDraft(fake, "e1", "f1", "v1", u);
      // Seed the required answer directly (draft save is exercised via saveAnswer in CI fakes).
      (fake as unknown as FakeDB).apps.find((a) => a.id === d.id)!.answers_json = JSON.stringify({ q1: "پاسخ" });
    }
    const r1 = await submitApplication(fake, ((fake as unknown as FakeDB).apps.find((a) => a.user_id === "u1"))!.id as string, definition);
    const r2 = await submitApplication(fake, ((fake as unknown as FakeDB).apps.find((a) => a.user_id === "u2"))!.id as string, definition);
    expect(r1.status).toBe("submitted");
    expect(r2.status).toBe("waitlisted");
    expect(await countOccupying(fake, "e1")).toBe(1);
  });

  it("decideApplication is conditional: second decision throws", async () => {
    const fake = db();
    const d = await getOrCreateDraft(fake, "e1", "f1", "v1", "u1");
    (fake as unknown as FakeDB).apps.find((a) => a.id === d.id)!.answers_json = JSON.stringify({ q1: "پاسخ" });
    await submitApplication(fake, d.id, definition);
    const decided = await decideApplication(fake, d.id, "approved", "staff-1");
    expect(decided.status).toBe("approved");
    await expect(decideApplication(fake, d.id, "rejected", "staff-2")).rejects.toThrow();
    expect((await getApplication(fake, "e1", "u1"))?.status).toBe("approved");
  });
});
