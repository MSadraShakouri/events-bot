import type { PlatformUser, User } from "../core/types";

const now = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();

interface PlatformAccountRow {
  user_id: string;
  created_at: string;
  updated_at: string;
}

/**
 * Find-or-create the internal user for a platform account (PLAN §3: low-friction
 * onboarding — no sign-up form; platform UID is the initial identity).
 * Idempotent: safe to call on every /start.
 */
export async function ensureUser(db: D1Database, pu: PlatformUser): Promise<User> {
  const existing = await db
    .prepare(
      `SELECT u.id AS user_id, u.created_at, u.updated_at
         FROM users u
         JOIN platform_accounts pa ON pa.user_id = u.id
        WHERE pa.platform = ? AND pa.platform_user_id = ?`,
    )
    .bind(pu.platform, pu.platformUserId)
    .first<PlatformAccountRow>();

  if (existing) {
    await db
      .prepare(
        `UPDATE platform_accounts
            SET username = COALESCE(?, username),
                first_name = COALESCE(?, first_name),
                last_name = COALESCE(?, last_name),
                updated_at = ?
          WHERE platform = ? AND platform_user_id = ?`,
      )
      .bind(pu.username ?? null, pu.firstName ?? null, pu.lastName ?? null, now(), pu.platform, pu.platformUserId)
      .run();
    return { id: existing.user_id, createdAt: existing.created_at, updatedAt: existing.updated_at };
  }

  const id = newId();
  const ts = now();
  await db.batch([
    db.prepare(`INSERT INTO users (id, created_at, updated_at) VALUES (?, ?, ?)`).bind(id, ts, ts),
    db.prepare(
      `INSERT INTO platform_accounts
         (user_id, platform, platform_user_id, username, first_name, last_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, pu.platform, pu.platformUserId, pu.username ?? null, pu.firstName ?? null, pu.lastName ?? null, ts, ts),
    db.prepare(`INSERT INTO profiles (user_id, updated_at) VALUES (?, ?)`).bind(id, ts),
  ]);
  return { id, createdAt: ts, updatedAt: ts };
}

/**
 * Claim an update_id atomically (PLAN §19). Returns false if already processed.
 * The unique PK is what makes this safe under concurrent duplicate deliveries.
 */
export async function claimUpdate(db: D1Database, platform: string, updateId: number): Promise<boolean> {
  try {
    await db
      .prepare(`INSERT INTO processed_updates (platform, update_id, received_at) VALUES (?, ?, ?)`)
      .bind(platform, updateId, now())
      .run();
    return true;
  } catch {
    return false; // UNIQUE/PK conflict → duplicate delivery
  }
}

/** Internal user id for a linked platform account, or null. */
export async function findUserId(db: D1Database, platform: string, platformUserId: string): Promise<string | null> {
  const row = await db
    .prepare(`SELECT user_id FROM platform_accounts WHERE platform = ? AND platform_user_id = ?`)
    .bind(platform, platformUserId)
    .first<{ user_id: string }>();
  return row?.user_id ?? null;
}

/**
 * Resolve a person from a human-typed identifier (co-organizer / org-member
 * invites, §16.1, §16.6): numeric platform UID, @username (either platform),
 * or an internal user UUID. The person must have /start-ed the bot once so a
 * platform_accounts row exists. Returns null when nobody matches.
 */
export async function findUserByIdentifier(db: D1Database, raw: string): Promise<string | null> {
  const v = raw.trim().replace(/^@/, "");
  if (!v) return null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) {
    const byId = await db.prepare(`SELECT id FROM users WHERE id = ?`).bind(v).first<{ id: string }>();
    if (byId) return byId.id;
  }
  if (/^\d+$/.test(v)) {
    const row = await db.prepare(`SELECT user_id FROM platform_accounts WHERE platform_user_id = ? LIMIT 1`).bind(v).first<{ user_id: string }>();
    return row?.user_id ?? null;
  }
  const row = await db.prepare(`SELECT user_id FROM platform_accounts WHERE LOWER(username) = LOWER(?) LIMIT 1`).bind(v).first<{ user_id: string }>();
  return row?.user_id ?? null;
}

/** Internal user id by platform username (recovery-ticket lookup), or null. */
export async function findUserIdByUsername(db: D1Database, platform: string, username: string): Promise<string | null> {
  const row = await db
    .prepare(`SELECT user_id FROM platform_accounts WHERE platform = ? AND LOWER(username) = LOWER(?) LIMIT 1`)
    .bind(platform, username.replace(/^@/, ""))
    .first<{ user_id: string }>();
  return row?.user_id ?? null;
}

export interface LinkedAccount {
  platform: string;
  platformUserId: string;
  username: string | null;
}

/** All platform accounts currently linked to a person (for the Advanced panel). */
export async function getLinkedAccounts(db: D1Database, userId: string): Promise<LinkedAccount[]> {
  const rows = await db
    .prepare(`SELECT platform, platform_user_id, username FROM platform_accounts WHERE user_id = ? ORDER BY platform`)
    .bind(userId)
    .all<{ platform: string; platform_user_id: string; username: string | null }>();
  return rows.results.map((r) => ({ platform: r.platform, platformUserId: r.platform_user_id, username: r.username }));
}

/** Chat id (platform UID) of a person's account on a given platform, if linked. */
export async function getPlatformUid(db: D1Database, userId: string, platform: string): Promise<string | null> {
  const row = await db
    .prepare(`SELECT platform_user_id FROM platform_accounts WHERE user_id = ? AND platform = ?`)
    .bind(userId, platform)
    .first<{ platform_user_id: string }>();
  return row?.platform_user_id ?? null;
}
