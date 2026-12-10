import { newId } from "./users";

/**
 * One-time cross-platform linking codes (PLAN §3): Telegram <-> Bale.
 * Two-way and symmetric — neither platform is "better". A code generated
 * on one platform can ONLY be consumed on the OTHER platform. Same-platform
 * account swaps are NOT self-serve: that is recovery, handled by an
 * owner-mediated ticket (see db/tickets.ts).
 * The plain code is shown to the user once; only its SHA-256 hash is stored.
 */

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/l
const CODE_TTL_MS = 10 * 60 * 1000;

export function generateCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}

export async function hashCode(code: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code.trim().toUpperCase()));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function createLinkCode(db: D1Database, userId: string, platform: string): Promise<string> {
  const code = generateCode();
  const now = new Date();
  await db
    .prepare(`INSERT INTO link_codes (code_hash, user_id, platform, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`)
    .bind(await hashCode(code), userId, platform, now.toISOString(), new Date(now.getTime() + CODE_TTL_MS).toISOString())
    .run();
  return code;
}

export type ConsumeResult =
  | { ok: true; targetUserId: string }
  | { ok: false; error: "invalid" | "same_platform" | "placeholder_has_data" };

/**
 * Bind a (new) platform account to the person who generated the code.
 * If the new account had just created a placeholder user, that empty
 * placeholder is removed so the person keeps a single internal record.
 * The person's previous account on the same platform is replaced
 * (one Telegram account per person, PLAN §3).
 */
export async function consumeLinkCode(
  db: D1Database,
  code: string,
  platform: string,
  platformUserId: string,
  platformUsername: string | undefined,
  firstName: string | undefined,
  lastName: string | undefined,
): Promise<ConsumeResult> {
  const invalid: ConsumeResult = { ok: false, error: "invalid" };
  const hash = await hashCode(code);
  const row = await db
    .prepare(`SELECT user_id, platform, expires_at, used_at FROM link_codes WHERE code_hash = ?`)
    .bind(hash)
    .first<{ user_id: string; platform: string; expires_at: string; used_at: string | null }>();
  if (!row || row.used_at || new Date(row.expires_at).getTime() < Date.now()) return invalid;
  // Cross-platform only: a telegram code works in bale and vice versa.
  // (Default 'telegram' for rows written before migration 0003.)
  if ((row.platform ?? "telegram") === platform) return { ok: false, error: "same_platform" };

  const targetUserId = row.user_id;
  const ts = new Date().toISOString();

  // Placeholder user currently owning this platform account (created by
  // ensureUser on this very message). Remove it only if it is empty.
  const current = await db
    .prepare(`SELECT user_id FROM platform_accounts WHERE platform = ? AND platform_user_id = ?`)
    .bind(platform, platformUserId)
    .first<{ user_id: string }>();

  const stmts = [
    db.prepare(`UPDATE link_codes SET used_at = ? WHERE code_hash = ?`).bind(ts, hash),
    db.prepare(`DELETE FROM platform_accounts WHERE user_id = ? AND platform = ?`).bind(targetUserId, platform),
  ];
  if (current && current.user_id !== targetUserId) {
    const placeholderProfile = await db
      .prepare(`SELECT first_name FROM profiles WHERE user_id = ?`)
      .bind(current.user_id)
      .first<Record<string, string | null>>();
    const isEmpty = !placeholderProfile || Object.values(placeholderProfile).every((v) => !v);
    if (isEmpty) {
      stmts.push(
        db.prepare(`DELETE FROM flow_sessions WHERE user_id = ?`).bind(current.user_id),
        db.prepare(`DELETE FROM platform_accounts WHERE user_id = ?`).bind(current.user_id),
        db.prepare(`DELETE FROM profiles WHERE user_id = ?`).bind(current.user_id),
        db.prepare(`DELETE FROM users WHERE id = ?`).bind(current.user_id),
      );
    } else {
      // Placeholder already has data — do not merge silently; per PLAN §3 a
      // person has one record, so refuse rather than lose data.
      return { ok: false, error: "placeholder_has_data" };
    }
  }
  stmts.push(
    db.prepare(
      `INSERT INTO platform_accounts (user_id, platform, platform_user_id, username, first_name, last_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(targetUserId, platform, platformUserId, platformUsername ?? null, firstName ?? null, lastName ?? null, ts, ts),
  );
  await db.batch(stmts);
  return { ok: true, targetUserId };
}

export async function unlinkAccount(db: D1Database, userId: string, platform: string): Promise<void> {
  // Internal user + profile are retained (PLAN §3 retention); only the
  // platform link is removed. A link code is the recovery path.
  await db.prepare(`DELETE FROM platform_accounts WHERE user_id = ? AND platform = ?`).bind(userId, platform).run();
}

export async function deleteUserData(db: D1Database, userId: string): Promise<void> {
  await db.batch([
    db.prepare(`DELETE FROM flow_sessions WHERE user_id = ?`).bind(userId),
    db.prepare(`DELETE FROM link_codes WHERE user_id = ?`).bind(userId),
    db.prepare(`DELETE FROM platform_accounts WHERE user_id = ?`).bind(userId),
    db.prepare(`DELETE FROM profiles WHERE user_id = ?`).bind(userId),
    db.prepare(`DELETE FROM users WHERE id = ?`).bind(userId),
  ]);
}

export { newId };
