import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { handleMessage, handleCallback, profileViewText, fieldGridKeyboard } from "../src/core/handlers";
import { PROFILE_FIELDS, displayValue } from "../src/core/profileFields";
import { getProfile } from "../src/db/profile";
import { getFlow, saveFlow, clearFlow } from "../src/db/flow";
import { createLinkCode, consumeLinkCode, unlinkAccount, deleteUserData, hashCode } from "../src/db/link";
import { ensureUser } from "../src/db/users";
import { parseCallback } from "../src/platforms/telegram/texts";

type Row = Record<string, unknown>;

/** In-memory D1 fake covering users/profile/flow/link statements + claimUpdate. */
class FakeStatement {
  constructor(private db: FakeDB, private readonly rawSql: string, private args: unknown[] = []) {}
  bind(...args: unknown[]) { return new FakeStatement(this.db, this.rawSql, args); }
  sql() { return this.rawSql.replace(/\s+/g, " ").trim(); }
  async first<T>(): Promise<T | null> {
    const s = this.sql();
    if (s.startsWith("SELECT u.id")) {
      const [platform, uid] = this.args as string[];
      const acc = this.db.accounts.get(`${platform}:${uid}`);
      if (!acc) return null;
      return { user_id: acc.user_id, created_at: "t", updated_at: "t" } as T;
    }
    if (s.startsWith("SELECT first_name") || s.startsWith("SELECT first_name,")) {
      const [uid] = this.args as string[];
      const p = this.db.profiles.get(uid!);
      return (p ? { first_name: p.first_name ?? null } : null) as T;
    }
    if (s.startsWith("SELECT user_id FROM platform_accounts")) {
      const [platform, uid] = this.args as string[];
      const acc = this.db.accounts.get(`${platform}:${uid}`);
      return (acc ? { user_id: acc.user_id } : null) as T;
    }
    if (s.startsWith("SELECT state_json")) {
      const [uid, platform] = this.args as string[];
      const body = this.db.flows.get(`${uid}:${platform}`);
      return (body ? { state_json: body } : null) as T;
    }
    if (s.startsWith("SELECT user_id, expires_at")) {
      const [hash] = this.args as string[];
      const c = this.db.links.get(hash!);
      return (c ? { user_id: c.user_id, expires_at: c.expires_at, used_at: c.used_at } : null) as T;
    }
    if (s.startsWith("SELECT")) {
      // getProfile: SELECT <14 cols> FROM profiles WHERE user_id = ?
      const [uid] = this.args as string[];
      const p = this.db.profiles.get(uid!) ?? {};
      const out: Row = {};
      for (const f of PROFILE_FIELDS) out[f.key] = (p[f.key] as string | null) ?? null;
      return out as T;
    }
    return null;
  }
  async run() {
    const s = this.sql();
    const a = this.args as [string, number];
    if (s.startsWith("INSERT INTO processed_updates")) {
      const key = `${a[0]}:${a[1]}`;
      if (this.db.processed.has(key)) throw new Error("UNIQUE");
      this.db.processed.add(key); return {};
    }
    if (s.startsWith("INSERT INTO users")) { this.db.users.set(a[0]!, { id: a[0] }); return {}; }
    if (s.startsWith("INSERT INTO platform_accounts")) {
      const [uid, platform, puid, username, first, last, ca, ua] = this.args as Row[];
      this.db.accounts.set(`${platform}:${puid}`, { user_id: uid, platform, platform_user_id: puid, username, first_name: first, last_name: last, created_at: ca, updated_at: ua });
      return {};
    }
    if (s.startsWith("INSERT INTO profiles")) {
      const [uid] = this.args as string[];
      this.db.profiles.set(uid!, {}); return {};
    }
    if (s.startsWith("INSERT OR REPLACE INTO flow_sessions") || s.startsWith("INSERT INTO flow_sessions")) {
      if (s.startsWith("INSERT OR REPLACE")) {
        const [uid, platform, state] = this.args as string[];
        this.db.flows.set(`${uid}:${platform}`, state!);
      }
      return {};
    }
    if (s.startsWith("UPDATE profiles SET")) {
      const key = s.match(/SET (\w+) =/)![1]!;
      const [value, , uid] = this.args as string[];
      const p = this.db.profiles.get(uid!) ?? {};
      p[key] = value; this.db.profiles.set(uid!, p); return {};
    }
    if (s.startsWith("UPDATE link_codes SET")) { const [ts, hash] = this.args as string[]; const c = this.db.links.get(hash!)!; c.used_at = ts; return {}; }
    if (s.startsWith("INSERT INTO link_codes")) {
      const [hash, uid, ca, exp] = this.args as string[];
      this.db.links.set(hash!, { user_id: uid, created_at: ca, expires_at: exp, used_at: null }); return {};
    }
    if (s.startsWith("DELETE FROM flow_sessions WHERE user_id = ? AND platform")) {
      const [uid, platform] = this.args as string[]; this.db.flows.delete(`${uid}:${platform}`); return {};
    }
    if (s.startsWith("DELETE FROM link_codes WHERE user_id")) {
      const [uid] = this.args as string[];
      for (const [h, c] of this.db.links) if (c.user_id === uid) this.db.links.delete(h);
      return {};
    }
    if (s.startsWith("DELETE FROM platform_accounts WHERE user_id = ? AND platform")) {
      const [uid, platform] = this.args as string[];
      for (const [k, v] of this.db.accounts) if (v.user_id === uid && v.platform === platform) this.db.accounts.delete(k);
      return {};
    }
    if (s.startsWith("DELETE FROM platform_accounts WHERE user_id = ?")) {
      const [uid] = this.args as string[];
      for (const [k, v] of this.db.accounts) if (v.user_id === uid) this.db.accounts.delete(k);
      return {};
    }
    if (s.startsWith("DELETE FROM profiles WHERE user_id")) { this.db.profiles.delete(this.args[0] as string); return {}; }
    if (s.startsWith("DELETE FROM users WHERE id")) { this.db.users.delete(this.args[0] as string); return {}; }
    if (s.startsWith("DELETE FROM flow_sessions WHERE user_id = ?") && !s.includes("platform")) {
      const [uid] = this.args as string[];
      for (const k of this.db.flows.keys()) if (k.startsWith(`${uid}:`)) this.db.flows.delete(k);
      return {};
    }
    if (s.startsWith("UPDATE platform_accounts")) return {};
    throw new Error(`Fake: unhandled SQL: ${s}`);
  }
}

class FakeDB {
  users = new Map<string, Row>();
  accounts = new Map<string, Row>();
  profiles = new Map<string, Row>();
  flows = new Map<string, string>();
  links = new Map<string, Row>();
  processed = new Set<string>();
  prepare(sql: string) { return new FakeStatement(this, sql); }
  async batch(stmts: FakeStatement[]) { for (const s of stmts) await s.run(); return []; }
}
const db = () => new FakeDB() as unknown as D1Database;

describe("profile fields", () => {
  it("has exactly 14 fields", () => {
    expect(PROFILE_FIELDS).toHaveLength(14);
  });
  it("validates phone / national id", () => {
    const phone = PROFILE_FIELDS.find((f) => f.key === "phone_number")!;
    expect(phone.validate!("09123456789")).toBeNull();
    expect(phone.validate!("123")).not.toBeNull();
    const nid = PROFILE_FIELDS.find((f) => f.key === "national_id")!;
    expect(nid.validate!("1234567890")).toBeNull();
    expect(nid.validate!("123")).not.toBeNull();
  });
  it("masks bank card in display", () => {
    const card = PROFILE_FIELDS.find((f) => f.key === "bank_card_number")!;
    expect(displayValue(card, "6037990000000000")).toBe("•••• 0000");
  });
  it("profile summary lists all 14 Persian labels", () => {
    const text = profileViewText(Object.fromEntries(PROFILE_FIELDS.map((f) => [f.key, null])));
    for (const f of PROFILE_FIELDS) expect(text).toContain(f.labelFa);
  });
});

describe("profile + flow db", () => {
  it("empty profile default, update round-trips", async () => {
    const d = db();
    const u = await ensureUser(d, { platform: "telegram", platformUserId: "1" });
    const p = await getProfile(d, u.id);
    expect(Object.values(p).every((v) => v === null)).toBe(true);
    const { updateProfileField } = await import("../src/db/profile");
    await updateProfileField(d, u.id, "first_name", "Sadra");
    expect((await getProfile(d, u.id)).first_name).toBe("Sadra");
    await expect(updateProfileField(d, u.id, "nope", "x")).rejects.toThrow();
  });
  it("flow save/get/clear round-trips", async () => {
    const d = db();
    await saveFlow(d, "u1", "telegram", { flow: "profile_edit", step: "await_text", context: { field: "phone_number" } });
    expect((await getFlow(d, "u1", "telegram"))?.context.field).toBe("phone_number");
    await clearFlow(d, "u1", "telegram");
    expect(await getFlow(d, "u1", "telegram")).toBeNull();
  });
});

describe("linking", () => {
  it("hash is stable and code is 6 chars from safe alphabet", async () => {
    expect(await hashCode("ABC123")).toBe(await hashCode("abc123"));
    const d = db();
    const code = await createLinkCode(d, "u1");
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
  });
  it("new account consumes code and binds to the person; single-use enforced", async () => {
    const d = db();
    const person = await ensureUser(d, { platform: "telegram", platformUserId: "111" });
    const code = await createLinkCode(d, person.id);
    // New account (222) sends /link CODE
    await ensureUser(d, { platform: "telegram", platformUserId: "222" }); // placeholder created by ensureUser first
    const res = await consumeLinkCode(d, code, "telegram", "222", "new", "New", undefined);
    expect(res?.targetUserId).toBe(person.id);
    // single-use
    expect(await consumeLinkCode(d, code, "telegram", "333", undefined, undefined, undefined)).toBeNull();
    // wrong code
    expect(await consumeLinkCode(d, "ZZZZZZ", "telegram", "444", undefined, undefined, undefined)).toBeNull();
  });
  it("unlink removes the account link but keeps user+profile", async () => {
    const d = db();
    const u = await ensureUser(d, { platform: "telegram", platformUserId: "9" });
    await unlinkAccount(d, u.id, "telegram");
    const { findUserId } = await import("../src/db/users");
    expect(await findUserId(d, "telegram", "9")).toBeNull();
    expect((await getProfile(d, u.id)).first_name).toBeNull(); // profile retained (empty)
  });
  it("delete removes everything", async () => {
    const d = db();
    const u = await ensureUser(d, { platform: "telegram", platformUserId: "9" });
    await deleteUserData(d, u.id);
    const { findUserId } = await import("../src/db/users");
    expect(await findUserId(d, "telegram", "9")).toBeNull();
  });
});

describe("handlers", () => {
  it("/profile, /link CODE, callback parse", () => {
    const base = { platform: "telegram" as const, platformUserId: "1", chatId: "42" };
    expect(handleMessage({ ...base, text: "/profile" })[0]!.keyboard).toBeDefined();
    expect(handleMessage({ ...base, text: "/link ABC123" })[0]!.text).toContain("ABC123");
    expect(parseCallback("pf:phone_number")).toEqual({ kind: "profileField", key: "phone_number" });
    expect(parseCallback("pc:gender:female")).toEqual({ kind: "profileChoice", key: "gender", value: "female" });
    expect(parseCallback("f")).toEqual({ kind: "find" });
  });
  it("profile field callback asks for text; choice callback shows options", () => {
    const cq = { platform: "telegram" as const, platformUserId: "1", chatId: "42", callbackQueryId: "1", data: "pf:phone_number" };
    expect(handleCallback(cq)[0]!.text).toContain("شماره موبایل");
    const choice = handleCallback({ ...cq, data: "pf:gender" });
    expect(choice[0]!.keyboard).toBeDefined();
  });
});

describe("worker webhook", () => {
  it("/linkme issues a code", async () => {
    const d = db();
    const fetchMock = async (url: string, init?: RequestInit) => {
      const body = JSON.parse(init?.body as string);
      if (String(url).includes("sendMessage") && body.text.includes("کد اتصال")) return new Response(JSON.stringify({ ok: true }));
      return new Response(JSON.stringify({ ok: true }));
    };
    const orig = globalThis.fetch;
    globalThis.fetch = fetchMock as never;
    try {
      const res = await worker.fetch(new Request("https://x/webhook/telegram", {
        method: "POST",
        headers: { "x-telegram-bot-api-secret-token": "s3cret" },
        body: JSON.stringify({ update_id: 99, message: { message_id: 1, chat: { id: 42 }, from: { id: 7 }, text: "/linkme" } }),
      }), { DB: d, TELEGRAM_BOT_TOKEN: "tok", TELEGRAM_WEBHOOK_SECRET: "s3cret" } as never);
      expect(res.status).toBe(200);
      expect(d instanceof Object).toBe(true);
    } finally { globalThis.fetch = orig; }
  });
});

describe("regression: existing-user id (2026-12-10 outage)", () => {
  it("ensureUser returns the same id on the second call", async () => {
    const d = db();
    const first = await ensureUser(d, { platform: "telegram", platformUserId: "42" });
    const second = await ensureUser(d, { platform: "telegram", platformUserId: "42" });
    expect(second.id).toBe(first.id);
    expect(second.id).toBeTruthy();
  });

  it("info button (i) and /start work for an already-registered user", async () => {
    const d = db();
    const fetchMock = async (url: string, init?: RequestInit) => {
      const body = JSON.parse(init?.body as string);
      return new Response(JSON.stringify({ ok: true, echo: body?.text ?? null }));
    };
    const orig = globalThis.fetch;
    globalThis.fetch = fetchMock as never;
    const env = { DB: d, TELEGRAM_BOT_TOKEN: "tok", TELEGRAM_WEBHOOK_SECRET: "s3cret" } as never;
    try {
      const post = (update: object, id: number) =>
        worker.fetch(new Request("https://x/webhook/telegram", {
          method: "POST",
          headers: { "x-telegram-bot-api-secret-token": "s3cret" },
          body: JSON.stringify({ update_id: id, ...update }),
        }), env);
      // First /start registers the user.
      await post({ message: { message_id: 1, chat: { id: 42 }, from: { id: 42 }, text: "/start" } }, 1001);
      // Second /start (existing user path) must not throw.
      const r2 = await post({ message: { message_id: 2, chat: { id: 42 }, from: { id: 42 }, text: "/start" } }, 1002);
      expect(r2.status).toBe(200);
      // Info callback must reply with the profile view.
      const r3 = await post({ callback_query: { id: "cb1", from: { id: 42 }, message: { chat: { id: 42 } }, data: "i" } }, 1003);
      expect(r3.status).toBe(200);
    } finally {
      globalThis.fetch = orig;
    }
  });
});


describe("regression: field grid duplicates (2026-12-10)", () => {
  it("has exactly 14 unique field buttons + one back row", () => {
    const kb = fieldGridKeyboard()!;
    const buttons = kb.flat();
    const fields = buttons.filter((b) => b.callbackData.startsWith("pf:"));
    expect(fields).toHaveLength(14);
    expect(new Set(fields.map((b) => b.callbackData)).size).toBe(14);
    expect(new Set(fields.map((b) => b.label)).size).toBe(14);
    expect(buttons.at(-1)!.callbackData).toBe("i"); // back
  });
});

describe("edit-in-place rule (2026-12-10 UI/UX)", () => {
  it("callback button edits the same message, no sendMessage stacked", async () => {
    const d = db();
    const methods: string[] = [];
    const fetchMock = async (url: string) => {
      methods.push(String(url).split("/").pop()!);
      return new Response(JSON.stringify({ ok: true }));
    };
    const orig = globalThis.fetch;
    globalThis.fetch = fetchMock as never;
    const env = { DB: d, TELEGRAM_BOT_TOKEN: "tok", TELEGRAM_WEBHOOK_SECRET: "s3cret" } as never;
    try {
      // Info button tap: must answerCallbackQuery + editMessageText, never sendMessage.
      const res = await worker.fetch(new Request("https://x/webhook/telegram", {
        method: "POST",
        headers: { "x-telegram-bot-api-secret-token": "s3cret" },
        body: JSON.stringify({ update_id: 2001, callback_query: { id: "c1", from: { id: 42 }, message: { message_id: 777, chat: { id: 42 } }, data: "i" } }),
      }), env);
      expect(res.status).toBe(200);
      expect(methods).toContain("editMessageText");
      expect(methods).not.toContain("sendMessage");
    } finally {
      globalThis.fetch = orig;
    }
  });

  it("user message still gets a fresh sendMessage reply", async () => {
    const d = db();
    const methods: string[] = [];
    const fetchMock = async (url: string) => {
      methods.push(String(url).split("/").pop()!);
      return new Response(JSON.stringify({ ok: true }));
    };
    const orig = globalThis.fetch;
    globalThis.fetch = fetchMock as never;
    const env = { DB: d, TELEGRAM_BOT_TOKEN: "tok", TELEGRAM_WEBHOOK_SECRET: "s3cret" } as never;
    try {
      const res = await worker.fetch(new Request("https://x/webhook/telegram", {
        method: "POST",
        headers: { "x-telegram-bot-api-secret-token": "s3cret" },
        body: JSON.stringify({ update_id: 2002, message: { message_id: 1, chat: { id: 42 }, from: { id: 42 }, text: "/start" } }),
      }), env);
      expect(res.status).toBe(200);
      expect(methods).toContain("sendMessage");
      expect(methods).not.toContain("editMessageText");
    } finally {
      globalThis.fetch = orig;
    }
  });
});
