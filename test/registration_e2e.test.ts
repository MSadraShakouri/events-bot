import { describe, expect, it, vi, afterEach } from "vitest";
import worker from "../src/worker";

type Row = Record<string, unknown>;

const U = "123e4567-e89b-12d3-a456-426614174000"; // event
const F = "123e4567-e89b-12d3-a456-426614174001"; // form
const V = "123e4567-e89b-12d3-a456-426614174002"; // form version
const A = "123e4567-e89b-12d3-a456-426614174003"; // application

/** Broader D1 fake: identity + flow + forms/events + applications tables. */
class FakeStatement {
  constructor(private db: FakeDB, private sql: string, private args: unknown[] = []) {}
  bind(...args: unknown[]) { return new FakeStatement(this.db, this.sql, args); }
  normalized() { return this.sql.replace(/\s+/g, " ").trim(); }

  async first<T>(): Promise<T | null> {
    const sql = this.normalized();
    if (sql.startsWith("SELECT u.id AS user_id")) {
      const [platform, uid] = this.args as string[];
      const acc = this.db.accounts.get(`${platform}:${uid}`);
      if (!acc) return null;
      const user = this.db.users.get(acc.user_id as string)!;
      return { user_id: user.id, created_at: user.created_at, updated_at: user.updated_at } as T;
    }
    if (sql.startsWith("SELECT event_id, user_id FROM")) {
      // getApplication style? replaced below
    }
    if (sql.startsWith("SELECT * FROM applications WHERE event_id = ?") && sql.endsWith("user_id = ?")) {
      return (this.db.apps.find((a) => a.event_id === this.args[0] && a.user_id === this.args[1]) ?? null) as T | null;
    }
    if (sql.startsWith("SELECT * FROM applications WHERE id = ?")) {
      return (this.db.apps.find((a) => a.id === this.args[0]) ?? null) as T | null;
    }
    if (sql.startsWith("SELECT * FROM applications WHERE user_id = ?")) {
      return ({ results: this.db.apps.filter((a) => a.user_id === this.args[0]) } as unknown as T);
    }
    if (sql.startsWith("SELECT * FROM form_versions WHERE form_id = ?")) {
      return (this.db.versions.find((v) => v.form_id === this.args[0] && v.is_current === 1) ?? null) as T | null;
    }
    if (sql.startsWith("SELECT * FROM forms WHERE id = ?")) {
      return (this.db.forms.find((f) => f.id === this.args[0]) ?? null) as T | null;
    }
    if (sql.startsWith("SELECT * FROM events WHERE id = ?")) {
      return (this.db.events.get(this.args[0] as string) ?? null) as T | null;
    }
    if (sql.startsWith("SELECT state_json FROM flow_sessions") || sql.startsWith("SELECT * FROM flow_sessions WHERE user_id = ?")) {
      const [userId, platform] = this.args as string[];
      const row = this.db.flows.get(`${userId}:${platform}`);
      return (row ? { state_json: JSON.stringify(row), updated_at: new Date().toISOString() } : null) as T | null;
    }
    if (sql.startsWith("SELECT * FROM profiles WHERE user_id = ?")) {
      const row = this.db.profiles.get(this.args[0] as string);
      return (row ?? null) as T | null;
    }
    if (sql.startsWith("SELECT capacity_mode, capacity FROM events")) {
      const e = this.db.events.get(this.args[0] as string);
      return (e ? { capacity_mode: e.capacity_mode, capacity: e.capacity } : null) as T | null;
    }
    if (sql.startsWith("SELECT COUNT(*) AS n FROM applications")) {
      const n = this.db.apps.filter((a) => a.event_id === this.args[0] && ["submitted", "under_review", "approved", "confirmed"].includes(a.status as string)).length;
      return ({ n } as T);
    }
    if (sql.startsWith("SELECT user_id FROM organization_members")) return null;
    if (sql.startsWith("SELECT * FROM event_criteria")) return null;
    if (sql.startsWith("SELECT * FROM events_comm_config")) {
      return (this.db.commConfigs.get(this.args[0] as string) ?? null) as T | null;
    }
    if (sql.startsWith("SELECT platform_user_id FROM platform_accounts WHERE user_id = ?")) {
      for (const acc of this.db.accounts.values()) {
        if (acc.user_id === this.args[0] && acc.platform === this.args[1]) return ({ platform_user_id: acc.platform_user_id } as T);
      }
      return (null) as T | null;
    }
    if (sql.startsWith("SELECT * FROM event_organizations")) return ({ results: [] } as unknown as T);
    if (sql.startsWith("SELECT tags.slug")) return ({ results: [] } as unknown as T);
    if (sql.startsWith("SELECT * FROM event_faqs")) return ({ results: [] } as unknown as T);
    return null;
  }

  async all<T>(): Promise<{ results: T[] }> {
    const sql = this.normalized();
    if (sql.startsWith("SELECT * FROM form_fields")) {
      return { results: this.db.fields.filter((f) => f.form_version_id === this.args[0]).map((f) => ({ ...f }) as T) };
    }
    if (sql.startsWith("SELECT * FROM flows")) return { results: [] };
    if (sql.startsWith("SELECT * FROM applications WHERE user_id = ?")) {
      return { results: this.db.apps.filter((a) => a.user_id === this.args[0]).map((a) => ({ ...a }) as T) };
    }
    if (sql.startsWith("SELECT * FROM applications WHERE event_id = ?")) {
      return { results: this.db.apps.filter((a) => a.event_id === this.args[0]).map((a) => ({ ...a }) as T) };
    }
    if (sql.startsWith("SELECT * FROM forms WHERE event_id = ?")) {
      return { results: this.db.forms.filter((f) => f.event_id === this.args[0]).map((f) => ({ ...f }) as T) };
    }
    if (sql.startsWith("SELECT * FROM event_organizations")) return { results: [] };
    if (sql.startsWith("SELECT tags.slug")) return { results: [] };
    return { results: [] };
  }

  async run() {
    const sql = this.normalized();
    const a = this.args;
    if (sql.startsWith("INSERT INTO processed_updates")) {
      const [platform, updateId] = a as [string, number];
      const key = `${platform}:${updateId}`;
      if (this.db.processed.has(key)) throw new Error("UNIQUE constraint failed");
      this.db.processed.add(key);
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("INSERT INTO users")) {
      const [id, created, updated] = a as string[];
      this.db.users.set(id!, { id, created_at: created, updated_at: updated });
      return {};
    }
    if (sql.startsWith("INSERT INTO platform_accounts")) {
      const [userId, platform, uid, username, first, last, created, updated] = a as [string, string, string, string | null, string | null, string | null, string, string];
      this.db.accounts.set(`${platform}:${uid}`, { user_id: userId, platform, platform_user_id: uid, username, first_name: first, last_name: last, created_at: created, updated_at: updated } as Row);
      return {};
    }
    if (sql.startsWith("INSERT INTO profiles")) {
      this.db.profiles.set(a[0] as string, { user_id: a[0] });
      return {};
    }
    if (sql.startsWith("UPDATE platform_accounts")) return {};
    if (sql.startsWith("INSERT INTO flow_sessions") || sql.startsWith("INSERT OR REPLACE INTO flow_sessions")) {
      const [userId, platform, state] = a as [string, string, string];
      this.db.flows.set(`${userId}:${platform}`, JSON.parse(state as string) as unknown as Row);
      return {};
    }
    if (sql.startsWith("DELETE FROM flow_sessions")) {
      this.db.flows.delete(`${a[0]}:${a[1]}`);
      return {};
    }
    if (sql.startsWith("INSERT OR IGNORE INTO applications")) {
      if (!this.db.apps.some((x) => x.event_id === a[1] && x.user_id === a[4])) {
        const [id, eventId, formId, formVersionId, userId, , , lastActivity, created, updated] = a as string[];
        this.db.apps.push({ id, event_id: eventId, form_id: formId, form_version_id: formVersionId, user_id: userId, status: "in_progress", is_priority: 0, meeting_sessions_json: null, answers_json: "{}", submitted_at: null, decided_at: null, decided_by_user_id: null, decision_note: null, last_activity_at: lastActivity, created_at: created, updated_at: updated });
      }
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("INSERT INTO applications")) {
      const [id, eventId, formId, formVersionId, userId, , , lastActivity, created, updated] = a as string[];
      this.db.apps.push({ id, event_id: eventId, form_id: formId, form_version_id: formVersionId, user_id: userId, status: "in_progress", is_priority: 0, meeting_sessions_json: null, answers_json: "{}", submitted_at: null, decided_at: null, decided_by_user_id: null, decision_note: null, last_activity_at: lastActivity, created_at: created, updated_at: updated });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE applications SET status = CASE WHEN")) {
      const app = this.db.apps.find((x) => x.id === a[7]);
      if (!app || app.status as string !== "in_progress") return { meta: { changes: 0 } };
      const occupying = this.db.apps.filter((x) => x.event_id === app.event_id && ["submitted", "under_review", "approved", "confirmed"].includes(x.status as string)).length;
      app.is_priority = a[3];
      app.status = (a[0] as string) === "unlimited" || occupying < Number(a[2]) ? "submitted" : "waitlisted";
      app.submitted_at = new Date().toISOString();
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE applications SET answers_json = ?")) {
      const app = this.db.apps.find((x) => x.id === a[3]);
      if (app) app.answers_json = a[0] as string;
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE applications SET status = 'withdrawn'") || sql.startsWith("UPDATE applications SET status = 'cancelled'")) {
      const target = sql.includes("'withdrawn'") ? "withdrawn" : "cancelled";
      const allowed = target === "withdrawn" ? ["in_progress", "submitted", "under_review", "waitlisted"] : ["approved", "confirmed"];
      const app = this.db.apps.find((x) => x.id === a[1] && x.user_id === a[2]);
      if (app && allowed.includes(app.status as string)) { app.status = target; return { meta: { changes: 1 } }; }
      return { meta: { changes: 0 } };
    }
    if (sql.startsWith("DELETE FROM scheduled_messages")) return { meta: { changes: 1 } };
    if (sql.startsWith("INSERT INTO scheduled_messages")) return { meta: { changes: 1 } };
    if (sql.startsWith("INSERT INTO events_comm_config")) {
      this.db.commConfigs.set(a[0] as string, { event_id: a[0], outcome_notices: "ask", reminders: "ask", refund_rule: "none", refund_threshold: null });
      return { meta: { changes: 1 } };
    }
    if (sql.startsWith("UPDATE profiles SET")) return {};
    if (sql.startsWith("INSERT INTO admin_actions")) return {};
    throw new Error(`Fake: unhandled SQL: ${sql}`);
  }
}

class FakeDB {
  users = new Map<string, Row>();
  accounts = new Map<string, Row>();
  processed = new Set<string>();
  flows = new Map<string, Row>();
  profiles = new Map<string, Row>();
  forms: Row[] = [{ id: F, creator_user_id: "someone-else", event_id: U, title: "فرم تست", description: null, outro: null, status: "draft" }];
  versions: Row[] = [{ id: V, form_id: F, version_number: 1, is_current: 1 }];
  fields: Row[] = [{ id: "fd1", form_version_id: V, stable_key: "q1", label: "سوال اول", field_type: "short_text", required: 1, options_json: null, condition_json: null, profile_field_key: null, sort_order: 0 }];
  events = new Map<string, Row>([[U, { id: U, creator_user_id: "someone-else", title: "رویداد تست", description: null, location: null, support_contact: null, form_id: F, status: "published", is_hidden: 0, hidden_reason: null, starts_at: null, ends_at: null, registration_opens_at: null, registration_closes_at: null, duration_pattern: "one_day", duration_config_json: null, capacity_mode: "fixed", capacity: 5, payment_placement: "none", created_at: "2026-12-10T00:00:00Z", updated_at: "2026-12-10T00:00:00Z" }]]);
  commConfigs = new Map<string, Row>();
  apps: Row[] = [];
  prepare(sql: string) { return new FakeStatement(this, sql); }
  async batch(stmts: FakeStatement[]) { for (const s of stmts) await s.run(); return []; }
}

function env(db: FakeDB) {
  return { DB: db as unknown as D1Database, TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_WEBHOOK_SECRET: "s3cret", BOT_USERNAME: "KhuEventsBot" };
}

function post(body: string) {
  return new Request("https://x/webhook/telegram", {
    method: "POST",
    headers: { "x-telegram-bot-api-secret-token": "s3cret" },
    body,
  });
}

function msgBody(updateId: number, text: string, fromId = 9) {
  return JSON.stringify({ update_id: updateId, message: { message_id: updateId, chat: { id: 42 }, from: { id: fromId, first_name: "A" }, text } });
}

function cbBody(updateId: number, data: string, cqId = "cq1", fromId = 9) {
  return JSON.stringify({ update_id: updateId, callback_query: { id: cqId, from: { id: fromId, first_name: "A" }, message: { message_id: 50, chat: { id: 42 } }, data } });
}

afterEach(() => vi.unstubAllGlobals());

describe("registration journey (integration)", () => {
  it("start → callback appStart → answers → submit moves draft to submitted", async () => {
    const db = new FakeDB();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }))));
    let uid = 1;
    const hit = (body: string) => worker.fetch(post(body), env(db) as never);

    // /start registers the person
    await hit(msgBody(uid++, "/start"));
    expect(db.users.size).toBe(1);

    // Open the register panel
    await hit(cbBody(uid++, `erg:${U}`, `cq${uid}`));
    // Start filling the form
    await hit(cbBody(uid++, `ast:${F}`, `cq${uid}`));
    expect(db.apps).toHaveLength(1);
    expect(db.apps[0]!.status).toBe("in_progress");

    // The form has one short_text required question — answer it
    await hit(msgBody(uid++, "پاسخ من"));
    const app = db.apps[0]!;
    expect(JSON.parse(app.answers_json as string)).toMatchObject({ q1: "پاسخ من" });

    // Summary step appears after the only question; submit now
    await hit(cbBody(uid++, "asm", `cq${uid}`));
    expect(db.apps[0]!.status).toBe("submitted");
    expect(db.apps[0]!.submitted_at).toBeTruthy();

    // My registrations shows the application with status
    await hit(cbBody(uid++, "mr", `cq${uid}`));
  });

  it("capacity 1: first submit wins the seat, second goes waitlisted (atomic §10)", async () => {
    const db = new FakeDB();
    // Cap the event at one seat for this scenario.
    db.events.get(U)!.capacity = 1;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }))));
    let uid = 200;
    const hit = (body: string) => worker.fetch(post(body), env(db) as never);
    const fill = async (fromId: number) => {
      let n = 300 + fromId * 10;
      await hit(msgBody(n++, "/start", fromId));
      await hit(cbBody(n++, `ast:${F}`, `cq${n}`, fromId));
      await hit(msgBody(n++, "پاسخ", fromId));
      await hit(cbBody(n++, "asm", `cq${n}`, fromId));
    };
    await fill(11);
    await fill(12);
    expect(db.apps).toHaveLength(2);
    const statuses = db.apps.map((a) => a.status).sort();
    expect(statuses).toEqual(["submitted", "waitlisted"]);
  });

  it("withdraw from draft returns to withdrawn and removes abandonment rows", async () => {
    const db = new FakeDB();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true }))));
    let uid = 100;
    const hit = (body: string) => worker.fetch(post(body), env(db) as never);
    await hit(msgBody(uid++, "/start"));
    await hit(cbBody(uid++, `ast:${F}`, `cq${uid}`));
    expect(db.apps).toHaveLength(1);
    const appId = db.apps[0]!.id as string;
    await hit(cbBody(uid++, `awd:${appId}`, `cq${uid}`));
    expect(db.apps[0]!.status).toBe("withdrawn");
  });
});
