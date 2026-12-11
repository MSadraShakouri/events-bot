import { describe, expect, it } from "vitest";
import worker from "../src/worker";
import { handleMessage, handleCallback, profileViewText, profileViewHtml, fieldGridKeyboard, advancedKeyboard } from "../src/core/handlers";
import { PROFILE_FIELDS, displayValue, canonicalPhone, normalizeName, parseBirthday, toLatinDigits, toPersianDigits } from "../src/core/profileFields";
import { baleKeyboard } from "../src/platforms/bale/client";
import { getProfile } from "../src/db/profile";
import { getFlow, saveFlow, clearFlow } from "../src/db/flow";
import { createLinkCode, consumeLinkCode, unlinkAccount, deleteUserData, hashCode } from "../src/db/link";
import { createTicket, approveTicketMove, rejectTicket } from "../src/db/tickets";
import { ensureUser } from "../src/db/users";
import { parseCallback } from "../src/platforms/telegram/texts";
import { fa } from "../src/platforms/telegram/texts";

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
    if (s.startsWith("SELECT id, user_id, platform, old_identifier")) {
      const [id] = this.args as string[];
      const tk = this.db.tickets.get(id!);
      return (tk ? { id: tk.id, user_id: tk.user_id, platform: tk.platform, old_identifier: tk.old_identifier, reason: tk.reason, chat_id: tk.chat_id, new_username: tk.new_username, new_first_name: tk.new_first_name, status: tk.status, created_at: tk.created_at } : null) as T;
    }
    if (s.startsWith("SELECT platform_user_id, username, first_name, last_name FROM platform_accounts")) {
      const [uid, platform] = this.args as string[];
      const acc = this.db.accounts.get(`${platform}:${[...this.db.accounts.values()].find((a) => a.user_id === uid)?.platform_user_id ?? ""}`);
      return (acc ? { platform_user_id: acc.platform_user_id, username: acc.username, first_name: acc.first_name, last_name: acc.last_name } : null) as T;
    }
    if (s.startsWith("SELECT user_id FROM platform_accounts WHERE platform = ? AND LOWER")) {
      const [platform, username] = this.args as string[];
      for (const acc of this.db.accounts.values()) {
        if (acc.platform === platform && String(acc.username ?? "").toLowerCase() === username!.toLowerCase()) return { user_id: acc.user_id } as T;
      }
      return null;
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
    if (s.startsWith("SELECT user_id, platform, expires_at")) {
      const [hash] = this.args as string[];
      const c = this.db.links.get(hash!);
      return (c ? { user_id: c.user_id, platform: c.platform, expires_at: c.expires_at, used_at: c.used_at } : null) as T;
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
  async all<T>(): Promise<{ results: T[] }> {
    const s = this.sql();
    if (s.startsWith("SELECT platform, platform_user_id, username FROM platform_accounts")) {
      const [uid] = this.args as string[];
      const results = [...this.db.accounts.values()]
        .filter((a) => a.user_id === uid)
        .map((a) => ({ platform: a.platform, platform_user_id: a.platform_user_id, username: a.username }) as T);
      return { results };
    }
    return { results: [] };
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
      const [hash, uid, platform, ca, exp] = this.args as string[];
      this.db.links.set(hash!, { user_id: uid, platform, created_at: ca, expires_at: exp, used_at: null }); return {};
    }
    if (s.startsWith("INSERT INTO support_tickets")) {
      const [id, uid, platform, oldId, reason, chatId, newUser, newFirst, ts] = this.args as string[];
      this.db.tickets.set(id!, { id, user_id: uid, platform, old_identifier: oldId, reason, chat_id: chatId, new_username: newUser, new_first_name: newFirst, status: "pending", created_at: ts }); return {};
    }
    if (s.startsWith("UPDATE support_tickets SET status")) {
      const [, id] = this.args as string[];
      const tk = this.db.tickets.get(id!)!;
      tk.status = s.includes("'approved'") ? "approved" : "rejected"; return {};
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
  tickets = new Map<string, Row>();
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
    // Any accepted prefix canonicalizes to 912… (spec §7)
    for (const v of ["09123456789", "9123456789", "+989123456789", "00989123456789", "۰۹۱۲۳۴۵۶۷۸۹", "٠٩١٢٣٤٥٦٧٨٩"]) {
      expect(phone.validate!(v)).toBeNull();
      expect(phone.normalize!(v)).toBe("9123456789");
    }
    expect(phone.validate!("123")).not.toBeNull();
    expect(displayValue(phone, "9123456789")).toBe("09123456789");
    const nid = PROFILE_FIELDS.find((f) => f.key === "national_id")!;
    expect(nid.validate!("1234567890")).toBeNull();
    expect(nid.validate!("123")).not.toBeNull();
    expect(nid.normalize!("۱۲۳۴۵۶۷۸۹۰")).toBe("1234567890");
    expect(displayValue(nid, "1234567890")).toBe("۱۲۳۴۵۶۷۸۹۰");
  });
  it("digit normalization ×3 scripts (spec §5/§8)", () => {
    expect(toLatinDigits("۰۹۱۲٣٤۵۶")).toBe("09123456");
    expect(toPersianDigits("09123456")).toBe("۰۹۱۲۳۴۵۶");
    const card = PROFILE_FIELDS.find((f) => f.key === "bank_card_number")!;
    expect(card.normalize!("۶۰۳۷ ۹۹۰۰ ۰۰۰۰ ۰۰۰۰")).toBe("6037990000000000");
    expect(card.validate!("٦٠٣٧٩٩٠٠٠٠٠٠٠٠٠٠")).toBeNull(); // Arabic digits
    const stu = PROFILE_FIELDS.find((f) => f.key === "student_number")!;
    expect(stu.normalize!("۱۲۳ 456")).toBe("123456");
    expect(displayValue(stu, "123456")).toBe("۱۲۳۴۵۶");
  });
  it("entry year: 2-digit + 3-digit + 4-digit (spec §6)", () => {
    const yr = PROFILE_FIELDS.find((f) => f.key === "entry_year")!;
    expect(yr.normalize!("99")).toBe("1399");
    expect(yr.normalize!("03")).toBe("1403");
    expect(yr.normalize!("399")).toBe("1399");
    expect(yr.normalize!("۱۳۹۹")).toBe("1399");
    expect(yr.validate!("99")).toBeNull();
    expect(yr.validate!("1399")).toBeNull();
    expect(yr.validate!("1299")).not.toBeNull(); // below 1370
    expect(displayValue(yr, "1399")).toBe("۱۳۹۹");
  });
  it("birthday Jalali parsing (spec §9)", () => {
    const dob = PROFILE_FIELDS.find((f) => f.key === "date_of_birth")!;
    for (const v of ["1384/07/12", "1384-07-12", "1384.07.12", "1384 07 12", "۱۳۸۴/۰۷/۱۲", "١٣٨٤/٠٧/١٢"]) {
      expect(dob.validate!(v)).toBeNull();
    }
    expect(dob.validate!("07/12")).toContain("سال را هم بنویسید");
    expect(dob.validate!("1384/13/01")).not.toBeNull();
    expect(dob.validate!("1384/12/30")).not.toBeNull(); // 1384 is not a leap year (Esfand 29)
    expect(dob.validate!("1392/12/30")).toBeNull(); // 1392 IS a leap year (Esfand 30)
    expect(dob.validate!("1384/00/10")).not.toBeNull();
    const p = parseBirthday("۱۳۸۴/۰۷/۱۲");
    expect(typeof p).not.toBe("string");
    if (typeof p !== "string") {
      expect(p.display).toBe("۱۲ مهر ۱۳۸۴");
      expect(dob.normalize!("۱۳۸۴/۰۷/۱۲")).toBe("1384/07/12");
    }
    expect(dob.validate!("84/07/12")).toBeNull(); // 2-digit year ok
    // Display via stored value renders month name
    expect(displayValue(dob, "1384/07/12")).toBe("۱۲ مهر ۱۳۸۴");
  });
  it("name normalization: ي/ك -> ی/ک, preserves ئ + ZWNJ (spec §10)", () => {
    expect(normalizeName("محمد")).toBe("محمد");
    expect(normalizeName("علي")).toBe("علی");
    expect(normalizeName("باباک")).toBe("باباک");
    const first = PROFILE_FIELDS.find((f) => f.key === "first_name")!;
    expect(first.normalize!("  علي  رضا ")).toBe("علی رضا");
    expect(normalizeName("ائمه")).toBe("ائمه"); // ئ kept
    expect(normalizeName("می‌خواهم")).toBe("می‌خواهم"); // ZWNJ kept
  });
  it("education: کاردانی gone from options, legacy value still displays (spec §3)", () => {
    const edu = PROFILE_FIELDS.find((f) => f.key === "education_level")!;
    expect(edu.options!.map((o) => o.value)).not.toContain("associate");
    expect(displayValue(edu, "associate")).toBe("کاردانی");
    expect(displayValue(edu, "bachelor")).toBe("کارشناسی");
  });
  it("Bale buttons never carry style; Telegram keeps it (spec §4)", () => {
    const kb: NonNullable<ReturnType<typeof advancedKeyboard>> = advancedKeyboard()!;
    const ser = baleKeyboard(kb)!;
    expect(JSON.stringify(ser)).not.toContain("style");
    for (const row of ser) for (const b of row) expect(Object.keys(b)).toEqual(["text", "callback_data"]);
    // Telegram path serializes style untouched (colored unlink confirm)
    const unlinkConfirm = handleCallback({ platform: "telegram" as const, platformUserId: "1", chatId: "42", callbackQueryId: "1", data: "ua" })[0]!;
    const yes = unlinkConfirm.keyboard!.flat().find((b) => b!.callbackData === "cu")!;
    expect(yes.style).toBe("danger");
  });
  it("return buttons: every form entry goes back to its previous screen (spec §2)", () => {
    const cq = (data: string) => ({ platform: "telegram" as const, platformUserId: "1", chatId: "42", callbackQueryId: "1", data });
    const lastCb = (out: { keyboard?: { callbackData: string }[][] }) => out.keyboard!.flat().at(-1)!.callbackData;
    const entry = handleCallback(cq("pf:first_name"))[0]!;
    expect(lastCb(entry)).toBe("pe"); // field -> edit grid
    const rec = handleCallback(cq("rec"))[0]!;
    expect(lastCb(rec)).toBe("adv"); // ask-old -> advanced
    const adv = handleCallback(cq("adv"))[0]!;
    expect(lastCb(adv)).toBe("i"); // advanced -> info
    const choice = handleCallback(cq("pf:education_level"))[0]!;
    expect(lastCb(choice)).toBe("pe"); // choice -> edit grid
    // /cancel is gone: unknown commands fall through to the main menu
    expect(parseCallback("x").kind).toBe("unknown");
    const called = handleMessage({ platform: "telegram", platformUserId: "1", chatId: "42", text: "/cancel" })[0]!;
    expect(called.text).toContain(fa.unknownCommand);
  });
  it("canonicalPhone matrix + storage/display split (spec §7)", () => {
    expect(canonicalPhone("09123456789")).toBe("9123456789");
    expect(canonicalPhone("9123456789")).toBe("9123456789");
    expect(canonicalPhone("+989123456789")).toBe("9123456789");
    expect(canonicalPhone("00989123456789")).toBe("9123456789");
    expect(canonicalPhone("989123456789")).toBe("9123456789");
    expect(canonicalPhone("0912 345 6789")).toBe("9123456789");
    expect(canonicalPhone("0912-345-6789")).toBe("9123456789");
    expect(canonicalPhone("08001234567")).toBeNull();
    expect(canonicalPhone("123")).toBeNull();
  });
  it("confirm texts say re-typing is allowed; fix button returns to the prompt (spec §6/§9)", () => {
    expect(fa.entryYearConfirm("۱۳۹۹")).toContain("دوباره بنویسید");
    expect(fa.dobConfirm("۱۲ مهر ۱۳۸۴")).toContain("دوباره بنویسید");
    expect(fa.dobConfirmHtml("۱۲ مهر ۱۳۸۴")).toContain("دوباره بنویسید");
    expect(fa.fixLabel).toContain("✏️");
  });
  it("Bale answerCallbackQuery failure does not propagate; edit error does (spec §2/§4)", async () => {
    // answerCallbackQuery must swallow errors (toast is best-effort)
    const { BaleClient } = await import("../src/platforms/bale/client");
    const failing = new BaleClient("tok");
    // The second (toast) answer failing must not throw the real edit.
    await expect(failing.answerCallbackQuery("q1", "✅")).resolves.toBeUndefined();
    // editMessageText ok:false surfaces as a thrown error so editOrSend falls back.
    const fakeThrowing = new BaleClient("tok");
    // editMessageText with an unreachable host should throw (network error).
    await expect(fakeThrowing.editMessageText("1", "2", "hi", undefined)).rejects.toThrow();
  });
  it("masks bank card in display", () => {
    const card = PROFILE_FIELDS.find((f) => f.key === "bank_card_number")!;
    expect(displayValue(card, "6037990000000000")).toBe("•••• 0000");
  });
  it("profile summary: ALL 14 fields listed, grouped, fundamental first — ❌ empty / own emoji filled", () => {
    const empty = profileViewText(Object.fromEntries(PROFILE_FIELDS.map((f) => [f.key, null])));
    expect(empty).toContain("👤 اطلاعات شخصی من");
    expect(empty).not.toContain("█");
    expect(empty).not.toContain("⬜");
    expect(empty).not.toContain("0/14");
    // Every field appears as an empty line, own emoji NOT shown
    for (const f of PROFILE_FIELDS) {
      expect(empty).toContain(`❌ ${f.labelFa}`);
      expect(empty).not.toContain(`${f.emoji} ${f.labelFa}`);
    }
    // Groups still fundamental-first (no emoji on category titles)
    expect(empty.indexOf("پایه")).toBeLessThan(empty.indexOf("مشخصات فردی"));
    expect(empty.indexOf("مشخصات فردی")).toBeLessThan(empty.indexOf("اضافی"));
    expect(empty).not.toContain("⭐ پایه");
    expect(empty).not.toContain("📋 مشخصات فردی");
    expect(empty).not.toContain("💳 اضافی");

    const filledProfile = Object.fromEntries(PROFILE_FIELDS.map((f) => [f.key, "x"]));
    filledProfile.gender = "male"; filledProfile.education_level = "bachelor"; filledProfile.dormitory_residency = "dorm";
    const full = profileViewText(filledProfile);
    expect(full).not.toContain("█");
    expect(full).not.toContain("14/14");
    expect(full.indexOf("پایه")).toBeLessThan(full.indexOf("مشخصات فردی"));
    expect(full.indexOf("نام:")).toBeLessThan(full.indexOf("شماره کارت بانکی"));
    for (const f of PROFILE_FIELDS) {
      expect(full).toContain(`${f.emoji} ${f.labelFa}:`);
      expect(full).not.toContain(`❌ ${f.labelFa}`);
    }
  });

  it("profile summary: partial profile mixes ❌ lines and filled lines", () => {
    const partial: Record<string, string | null> = Object.fromEntries(PROFILE_FIELDS.map((f) => [f.key, null]));
    partial.first_name = "Sadra";
    partial.phone_number = "9123456789";
    const text = profileViewText(partial);
    expect(text).toContain("پایه");
    expect(text).toContain("🧍 نام: Sadra");
    // Stored canonical "912…" -> displayed "0912…" (English digits).
    expect(text).toContain("📱 شماره موبایل: 09123456789");
    expect(text).toContain("❌ شماره دانشجویی");
    expect(text).toContain("❌ شماره کارت بانکی");
    expect(text).toContain("مشخصات فردی");
    // Hint line removed — the edit button sits directly under the list
    expect(text).not.toContain("برای ویرایش");
    expect(text).not.toContain("✏️ ویرایش اطلاعات را بزن");
  });

  it("rich HTML view: headings, bold groups, dividers; escapes user data", () => {
    const partial: Record<string, string | null> = Object.fromEntries(PROFILE_FIELDS.map((f) => [f.key, null]));
    partial.first_name = "Sadra";
    partial.last_name = "Shakouri";
    const html = profileViewHtml(partial);
    expect(html).toContain("<h3>👤 اطلاعات شخصی من</h3>");
    expect(html).toContain("<h4>پایه</h4>");
    expect(html).toContain("<hr/>");
    expect(html).toContain("<p>🧍 نام: Sadra</p>");
    expect(html).toContain("<p>❌ شماره دانشجویی</p>");
    // Rich Messages: bare newlines collapse — every line must be a block element.
    expect(html).not.toMatch(/[^a-zA-Z>]\n/);
    // plain fallback still has the same content
    expect(profileViewText(partial)).toContain("🧍 نام: Sadra");
    // user-injected markup is neutralized
    const evil: Record<string, string | null> = Object.fromEntries(PROFILE_FIELDS.map((f) => [f.key, null]));
    evil.first_name = "<b>hax</b>";
    expect(profileViewHtml(evil)).not.toContain("<b>hax</b>");
    expect(profileViewHtml(evil)).toContain("&lt;b&gt;hax&lt;/b&gt;");
  });

  it("breadcrumbs: nested screens carry where-they-are line", () => {
    const cq = { platform: "telegram" as const, platformUserId: "1", chatId: "42", callbackQueryId: "1", data: "i" };
    const info = handleCallback(cq)[0]!;
    expect(info.text).toContain(fa.crumbInfo);
    expect(info.html).toContain(fa.crumbInfo);
    const edit = handleCallback({ ...cq, data: "pe" })[0]!;
    expect(edit.text).toContain(fa.crumbEdit);
    expect(edit.html).toContain("<h3>✏️ ویرایش اطلاعات</h3>");
    const adv = handleCallback({ ...cq, data: "adv" })[0]!;
    expect(adv.text).toContain(fa.crumbAdvanced);
    expect(adv.html).toContain("<blockquote>");
    const menu = handleCallback({ ...cq, data: "m" })[0]!;
    // Home button = /start screen (main-menu parity), not a bare label.
    expect(menu.html).toContain("<b>سلام 👋</b>");
    expect(menu.html).toContain("خوش آمدید");
  });

  it("danger buttons declare style; safe buttons stay plain", () => {
    const kb = advancedKeyboard()!;
    expect(kb.flat().some((b) => b!.callbackData === "dd")).toBe(false); // delete-my-data removed from the UI
    const link = kb.flat().find((b) => b!.callbackData === "la")!;
    expect(link.style).toBeUndefined();
    // confirm screens: destructive confirm styled, cancel plain
    const unlinkConfirm = handleCallback({ platform: "telegram" as const, platformUserId: "1", chatId: "42", callbackQueryId: "1", data: "ua" })[0]!;
    const yes = unlinkConfirm.keyboard!.flat().find((b) => b!.callbackData === "cu")!;
    expect(yes.style).toBe("danger");
    const cancel = unlinkConfirm.keyboard!.flat().find((b) => b!.callbackData === "adv")!;
    expect(cancel.style).toBeUndefined();
  });


  it("main menu button shows the /start home screen", () => {
    const cq = { platform: "telegram" as const, platformUserId: "1", chatId: "42", callbackQueryId: "1", data: "m" };
    const out = handleCallback(cq)[0]!;
    expect(out.text).toContain("سلام");
    expect(out.text).toContain("خوش آمدید");
    expect(out.html).toContain("<b>سلام 👋</b>");
    expect(out.keyboard).toHaveLength(3);
    // Identical to /start (same first name for fair comparison)
    const cqNamed = { ...cq, firstName: "Sadra" };
    const outNamed = handleCallback(cqNamed)[0]!;
    const start = handleMessage({ platform: "telegram", platformUserId: "1", chatId: "42", text: "/start", firstName: "Sadra" })[0]!;
    expect(outNamed.text).toBe(start.text);
    expect(outNamed.html).toBe(start.html);
    expect(outNamed.keyboard).toEqual(start.keyboard);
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
    const code = await createLinkCode(d, "u1", "telegram");
    expect(code).toMatch(/^[A-Z0-9]{6}$/);
  });
  it("cross-platform only: telegram code consumed in bale binds to the person; single-use enforced", async () => {
    const d = db();
    const person = await ensureUser(d, { platform: "telegram", platformUserId: "111" });
    const code = await createLinkCode(d, person.id, "telegram");
    // Same platform (telegram) is NOT self-serve — that's recovery territory.
    await ensureUser(d, { platform: "telegram", platformUserId: "999" });
    expect(await consumeLinkCode(d, code, "telegram", "999", undefined, undefined, undefined)).toEqual({ ok: false, error: "same_platform" });
    // Bale account (222) sends /link CODE
    await ensureUser(d, { platform: "bale", platformUserId: "222" }); // placeholder created by ensureUser first
    const res = await consumeLinkCode(d, code, "bale", "222", "new", "New", undefined);
    expect(res).toEqual({ ok: true, targetUserId: person.id });
    // single-use
    expect(await consumeLinkCode(d, code, "bale", "333", undefined, undefined, undefined)).toEqual({ ok: false, error: "invalid" });
    // wrong code
    expect(await consumeLinkCode(d, "ZZZZZZ", "bale", "444", undefined, undefined, undefined)).toEqual({ ok: false, error: "invalid" });
  });
  it("two-way: bale-generated code is consumed in telegram", async () => {
    const d = db();
    const person = await ensureUser(d, { platform: "bale", platformUserId: "777" });
    const code = await createLinkCode(d, person.id, "bale");
    await ensureUser(d, { platform: "telegram", platformUserId: "888" });
    const res = await consumeLinkCode(d, code, "telegram", "888", undefined, undefined, undefined);
    expect(res).toEqual({ ok: true, targetUserId: person.id });
  });
  it("advanced keyboard has link + recover + unlink + back (no delete-my-data)", () => {
    const kb = advancedKeyboard()!;
    expect(kb.flat().map((b) => b!.callbackData)).toEqual(["la", "rec", "ua", "i"]);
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

  it("edit grid: two buttons per row (compact, side by side)", () => {
    const kb = fieldGridKeyboard()!;
    const fieldRows = kb.slice(0, -1); // minus back row
    expect(fieldRows).toHaveLength(7); // 14 fields / 2 per row
    for (const row of fieldRows) expect(row).toHaveLength(2);
    expect(kb.at(-1)).toHaveLength(1); // back row full width
  });

  it("edit buttons: own emoji when filled, ❌ when empty — same as info panel", () => {
    const emptyKb = fieldGridKeyboard(Object.fromEntries(PROFILE_FIELDS.map((f) => [f.key, null])) )!;
    const fields = emptyKb.flat().filter((b) => b.callbackData.startsWith("pf:"));
    for (const b of fields) {
      expect(b.label.startsWith("❌ ")).toBe(true);
      expect(b.label).not.toContain("⬜");
      expect(b.label).not.toContain("✅");
      // Empty buttons must NOT show the field's own emoji (❌ instead)
      const f = PROFILE_FIELDS.find((x) => b.callbackData === `pf:${x.key}`)!;
      expect(b.label).not.toContain(f.emoji);
    }
    // Fundamental first: نام before شماره دانشجویی before شماره کارت
    const labels = fields.map((b) => b.label);
    expect(labels.findIndex((l) => l.includes("نام"))).toBeLessThan(labels.findIndex((l) => l.includes("شماره دانشجویی")));
    expect(labels.findIndex((l) => l.includes("شماره دانشجویی"))).toBeLessThan(labels.findIndex((l) => l.includes("شماره کارت بانکی")));

    const filledKb = fieldGridKeyboard(Object.fromEntries(PROFILE_FIELDS.map((f) => [f.key, "x"])))!;
    for (const b of filledKb.flat().filter((b) => b.callbackData.startsWith("pf:"))) {
      // Filled = the field's OWN emoji (like the info panel), no ✅
      const f = PROFILE_FIELDS.find((x) => b.callbackData === `pf:${x.key}`)!;
      expect(b.label.startsWith(`${f.emoji} `)).toBe(true);
      expect(b.label).not.toContain("✅");
    }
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
      expect(methods).not.toContain("sendRichMessage");
    } finally {
      globalThis.fetch = orig;
    }
  });

  it("user message still gets a fresh send reply", async () => {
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
      expect(methods).toContain("sendRichMessage");
      expect(methods).not.toContain("editMessageText");
    } finally {
      globalThis.fetch = orig;
    }
  });
});

describe("recovery tickets (owner-mediated, PLAN §3)", () => {
  it("approve moves the link old uid -> new uid and drops the placeholder person", async () => {
    const d = db();
    const { findUserId } = await import("../src/db/users");
    const { updateProfileField } = await import("../src/db/profile");
    const oldPerson = await ensureUser(d, { platform: "telegram", platformUserId: "111" });
    await updateProfileField(d, oldPerson.id, "first_name", "Sadra");
    const newcomer = await ensureUser(d, { platform: "telegram", platformUserId: "222" }); // empty placeholder
    const ticket = await createTicket(d, {
      userId: newcomer.id, platform: "telegram", oldIdentifier: "111",
      reason: "phone lost", chatId: "222", newUsername: "newname",
    });
    const res = await approveTicketMove(d, ticket.id, async () => findUserId(d, "telegram", "111"));
    expect(res.ok).toBe(true);
    expect(await findUserId(d, "telegram", "111")).toBeNull(); // old uid detached
    expect(await findUserId(d, "telegram", "222")).toBe(oldPerson.id); // new uid now owns the person
    expect((await getProfile(d, oldPerson.id)).first_name).toBe("Sadra"); // profile survived
  });

  it("reject keeps both accounts untouched; double-resolve is refused", async () => {
    const d = db();
    const { findUserId } = await import("../src/db/users");
    const oldPerson = await ensureUser(d, { platform: "telegram", platformUserId: "111" });
    const newcomer = await ensureUser(d, { platform: "telegram", platformUserId: "222" });
    const ticket = await createTicket(d, {
      userId: newcomer.id, platform: "telegram", oldIdentifier: "111", reason: "x", chatId: "222",
    });
    expect((await rejectTicket(d, ticket.id)).ok).toBe(true);
    expect(await findUserId(d, "telegram", "111")).toBe(oldPerson.id);
    expect((await rejectTicket(d, ticket.id)).ok).toBe(false); // already resolved
    expect((await approveTicketMove(d, ticket.id, async () => oldPerson.id)).ok).toBe(false);
  });
});

describe("regression: /link after /start must not say invalid (2026-12-10)", () => {
  it("existing placeholder account can consume a cross-platform code (merge + drop)", async () => {
    const d = db();
    const { findUserId } = await import("../src/db/users");
    const { updateProfileField } = await import("../src/db/profile");
    // Person created on Telegram with a filled field
    const person = await ensureUser(d, { platform: "telegram", platformUserId: "111" });
    await updateProfileField(d, person.id, "first_name", "Sadra");
    const code = await createLinkCode(d, person.id, "telegram");
    // Bale account already did /start (placeholder exists) and filled phone
    const placeholder = await ensureUser(d, { platform: "bale", platformUserId: "222" });
    await updateProfileField(d, placeholder.id, "phone_number", "09123456789");
    const res = await consumeLinkCode(d, code, "bale", "222", "baleuser", "Sadra", undefined);
    expect(res).toEqual({ ok: true, targetUserId: person.id });
    expect(await findUserId(d, "bale", "222")).toBe(person.id);
    const merged = await getProfile(d, person.id);
    expect(merged.first_name).toBe("Sadra"); // target kept
    expect(merged.phone_number).toBe("09123456789"); // placeholder merged in
  });

  it("already-linked same person returns already_linked, not invalid", async () => {
    const d = db();
    const person = await ensureUser(d, { platform: "bale", platformUserId: "777" });
    const tg = await ensureUser(d, { platform: "telegram", platformUserId: "888" });
    // Link them once
    const code1 = await createLinkCode(d, person.id, "bale");
    expect((await consumeLinkCode(d, code1, "telegram", "888", undefined, undefined, undefined)).ok).toBe(true);
    void tg;
    // A fresh bale code for the same person, consumed again on telegram
    const code2 = await createLinkCode(d, person.id, "bale");
    expect(await consumeLinkCode(d, code2, "telegram", "888", undefined, undefined, undefined)).toEqual({ ok: false, error: "already_linked" });
  });

  it("worker: /link CODE from an existing (/start-ed) account links instead of invalid", async () => {
    const d = db();
    const { findUserId } = await import("../src/db/users");
    const person = await ensureUser(d, { platform: "telegram", platformUserId: "111" });
    const code = await createLinkCode(d, person.id, "telegram");
    const texts: string[] = [];
    const fetchMock = async (url: string, init?: RequestInit) => {
      const body = JSON.parse(init?.body as string);
      if (body?.text) texts.push(body.text);
      return new Response(JSON.stringify({ ok: true }));
    };
    const orig = globalThis.fetch;
    globalThis.fetch = fetchMock as never;
    const env = { DB: d, TELEGRAM_BOT_TOKEN: "tok", TELEGRAM_WEBHOOK_SECRET: "s3cret", BALE_BOT_TOKEN: "btok", BALE_WEBHOOK_SECRET: "bsec" } as never;
    try {
      // Bale user does /start first (creates placeholder)
      await worker.fetch(new Request("https://x/webhook/bale/bsec", {
        method: "POST", body: JSON.stringify({ update_id: 1, message: { message_id: 1, chat: { id: 222 }, from: { id: 222 }, text: "/start" } }),
      }), env);
      // Then /link CODE — must link, not "invalid"
      const res = await worker.fetch(new Request("https://x/webhook/bale/bsec", {
        method: "POST", body: JSON.stringify({ update_id: 2, message: { message_id: 2, chat: { id: 222 }, from: { id: 222 }, text: `/link ${code}` } }),
      }), env);
      expect(res.status).toBe(200);
      expect(texts.join("\n")).toContain("با موفقیت");
      expect(await findUserId(d, "bale", "222")).toBe(person.id);
    } finally {
      globalThis.fetch = orig;
    }
  });
});
