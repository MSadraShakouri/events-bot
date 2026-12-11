import { describe, expect, it } from "vitest";
import { listDueMessages, markMessageSent, scheduleMessage } from "../src/db/applications";

type Row = Record<string, unknown>;

class FakeStatement {
  constructor(private db: SimpleFakeDB, private sql: string, private args: unknown[] = []) {}
  bind(...args: unknown[]) { return new FakeStatement(this.db, this.sql, args); }
  normalized() { return this.sql.replace(/\s+/g, " ").trim(); }

  async first<T>(): Promise<T | null> {
    const sql = this.normalized();
    if (sql.startsWith("SELECT * FROM scheduled_messages WHERE due_at")) {
      const nowIso = this.args[0] as string;
      const due = this.db.messages.filter((m) => (m.due_at as string) <= nowIso && !m.sent_at).sort((x, y) => (x.due_at as string).localeCompare(y.due_at as string));
      return (due[0] ?? null) as T | null;
    }
    return null;
  }

  async all<T>(): Promise<{ results: T[] }> {
    const sql = this.normalized();
    if (sql.startsWith("SELECT * FROM scheduled_messages WHERE due_at")) {
      const nowIso = this.args[0] as string;
      const due = this.db.messages.filter((m) => (m.due_at as string) <= nowIso && !m.sent_at).sort((x, y) => (x.due_at as string).localeCompare(y.due_at as string));
      return { results: due.map((m) => ({ ...m }) as T) };
    }
    return { results: [] };
  }

  async run() {
    const sql = this.normalized();
    if (sql.startsWith("INSERT INTO scheduled_messages")) {
      const [message_id, user_id, platform, chat_id, kind, event_id, application_id, due_at, created_at] = this.args as string[];
      this.db.messages.push({ message_id, user_id, platform, chat_id, kind, event_id, application_id, due_at, sent_at: null, created_at });
      return {};
    }
    if (sql.startsWith("UPDATE scheduled_messages SET sent_at = ?")) {
      const [sentAt, messageId] = this.args as string[];
      const m = this.db.messages.find((x) => x.message_id === messageId);
      if (m) m.sent_at = sentAt;
      return {};
    }
    throw new Error(`Fake: unhandled SQL: ${sql}`);
  }
}

class SimpleFakeDB {
  messages: Row[] = [];
  prepare(sql: string) { return new FakeStatement(this, sql); }
  async batch(stmts: FakeStatement[]) { for (const s of stmts) await s.run(); return []; }
}
const db = () => new SimpleFakeDB() as unknown as D1Database;

describe("scheduled queue (§12.2/§12.3)", () => {
  it("only due, unsent rows are returned, oldest first", async () => {
    const d = db();
    await scheduleMessage(d, { userId: "u1", platform: "telegram", chatId: "1", kind: "abandonment", applicationId: "a1", dueAt: "2026-12-11T10:00:00Z" });
    await scheduleMessage(d, { userId: "u2", platform: "telegram", chatId: "2", kind: "abandonment", applicationId: "a2", dueAt: "2026-12-11T09:00:00Z" });
    await scheduleMessage(d, { userId: "u3", platform: "telegram", chatId: "3", kind: "event_reminder", eventId: "e1", dueAt: "2026-12-11T12:00:00Z" });

    const due = await listDueMessages(d, "2026-12-11T11:00:00Z");
    expect(due.map((m) => m.userId)).toEqual(["u2", "u1"]); // e1's is not due yet
    expect(due.map((m) => m.kind)).toEqual(["abandonment", "abandonment"]);
  });

  it("marked sent rows never reappear (idempotent cron ticks)", async () => {
    const d = db();
    const id = await scheduleMessage(d, { userId: "u1", platform: "telegram", chatId: "1", kind: "feedback", applicationId: "a1", dueAt: "2026-12-11T08:00:00Z" });
    expect(await listDueMessages(d, "2026-12-11T09:00:00Z")).toHaveLength(1);
    await markMessageSent(d, id);
    expect(await listDueMessages(d, "2026-12-11T09:00:00Z")).toHaveLength(0);
    expect(await listDueMessages(d, "2026-12-11T10:00:00Z")).toHaveLength(0);
  });
});
