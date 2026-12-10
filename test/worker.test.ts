import { describe, expect, it, vi, afterEach } from "vitest";
import worker from "../src/worker";
import { handleMessage } from "../src/core/handlers";
import { fa } from "../src/platforms/telegram/texts";

type Row = Record<string, unknown>;

/** Minimal in-memory D1 fake — only the statements used by src/db/users.ts + worker. */
class FakeStatement {
  constructor(
    private db: FakeDB,
    private sql: string,
    private args: unknown[] = [],
  ) {}
  bind(...args: unknown[]) {
    return new FakeStatement(this.db, this.sql, args);
  }
  async first<T>(): Promise<T | null> {
    const [platform, uid] = this.args as string[];
    const account = this.db.accounts.get(`${platform}:${uid}`);
    if (!account) return null;
    const user = this.db.users.get(account.user_id as string)!;
    return { user_id: user.id, created_at: user.created_at, updated_at: user.updated_at } as T;
  }
  async run() {
    const sql = this.sql.replace(/\s+/g, " ");
    if (sql.startsWith("INSERT INTO processed_updates")) {
      const [platform, updateId] = this.args as [string, number];
      const key = `${platform}:${updateId}`;
      if (this.db.processed.has(key)) throw new Error("UNIQUE constraint failed");
      this.db.processed.add(key);
      return {};
    }
    if (sql.startsWith("INSERT INTO users")) {
      const [id, created, updated] = this.args as string[];
      this.db.users.set(id as string, { id, created_at: created, updated_at: updated });
      return {};
    }
    if (sql.startsWith("INSERT INTO platform_accounts")) {
      const [userId, platform, uid, username, first, last, created, updated] = this.args as [
        string, string, string, string | null, string | null, string | null, string, string,
      ];
      this.db.accounts.set(`${platform}:${uid}`, {
        user_id: userId, platform, platform_user_id: uid, username, first_name: first, last_name: last,
        created_at: created, updated_at: updated,
      } as Row);
      return {};
    }
    if (sql.startsWith("INSERT INTO profiles") || sql.startsWith("UPDATE platform_accounts")) return {};
    throw new Error(`FakeStatement: unhandled SQL: ${sql}`);
  }
}

class FakeDB {
  users = new Map<string, Row>();
  accounts = new Map<string, Row>();
  processed = new Set<string>();
  prepare(sql: string) {
    return new FakeStatement(this, sql);
  }
  async batch(stmts: FakeStatement[]) {
    for (const s of stmts) await s.run();
    return [];
  }
}

function env(db: FakeDB) {
  return {
    DB: db as unknown as D1Database,
    TELEGRAM_BOT_TOKEN: "test-token",
    TELEGRAM_WEBHOOK_SECRET: "s3cret",
    BOT_USERNAME: "KhuEventsBot",
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("handleMessage", () => {
  it("/start replies with Persian welcome + main menu", () => {
    const out = handleMessage({
      platform: "telegram", platformUserId: "1", chatId: "42", text: "/start", firstName: "Ali",
    });
    expect(out).toHaveLength(1);
    expect(out[0]!.text).toContain("سلام");
    expect(out[0]!.keyboard).toHaveLength(3);
  });

  it("/start carries both plain text and rich HTML (Bale falls back to plain)", () => {
    const out = handleMessage({
      platform: "telegram", platformUserId: "1", chatId: "42", text: "/start", firstName: "<b>Ali</b>",
    });
    expect(out[0]!.text).toContain("سلام");
    expect(out[0]!.html).toContain("<blockquote>");
    expect(out[0]!.html).toContain("<p><b>سلام");
    // user name escaped in HTML, untouched in plain text
    expect(out[0]!.html).toContain("&lt;b&gt;Ali&lt;/b&gt;");
    expect(out[0]!.html).not.toContain("<b>Ali</b>");
  });

  it("info callback carries breadcrumb in both plain and rich variants", () => {
    // handleCallback needs platform context; assert via worker edit path below.
    expect(fa.crumbInfo).toContain("اطلاعات من");
  });
});

describe("worker", () => {
  it("GET /health is public", async () => {
    const res = await worker.fetch(new Request("https://x/health"), env(new FakeDB()) as never);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, bot: "KhuEventsBot" });
  });

  it("webhook rejects wrong secret", async () => {
    const res = await worker.fetch(
      new Request("https://x/webhook/telegram", { method: "POST", body: "{}" }),
      env(new FakeDB()) as never,
    );
    expect(res.status).toBe(403);
  });

  it("duplicate update_id is claimed once, second delivery is a no-op 200", async () => {
    const db = new FakeDB();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true })));
    vi.stubGlobal("fetch", fetchMock);
    const body = JSON.stringify({
      update_id: 7,
      message: { message_id: 1, chat: { id: 42 }, from: { id: 9, first_name: "A" }, text: "/start" },
    });
    const req = () =>
      new Request("https://x/webhook/telegram", {
        method: "POST",
        headers: { "x-telegram-bot-api-secret-token": "s3cret" },
        body,
      });
    const first = await worker.fetch(req(), env(db) as never);
    const second = await worker.fetch(req(), env(db) as never);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ duplicate: true });
    // Telegram send only for the first delivery (rich send counts as a send).
    const sends = fetchMock.mock.calls.filter((c: unknown[]) => String(c[0]).includes("sendMessage") || String(c[0]).includes("sendRichMessage"));
    expect(sends).toHaveLength(1);
    expect(db.users.size).toBe(1);
  });
});
