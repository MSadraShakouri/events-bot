import { newId } from "./users";
import { getProfile } from "./profile";

/**
 * Recovery tickets (PLAN §3, owner-mediated): a person who lost access to
 * their old account (new phone/number, lost account) cannot self-serve a
 * same-platform swap — a stale code must never move a profile. Instead the
 * user files a ticket; the bot owner verifies identity against the old
 * profile and approves, which moves the link (UID) old -> new.
 *
 * status: pending -> approved | rejected (resolved_at set on decision).
 */

export interface SupportTicket {
  id: string;
  userId: string; // requester = the NEW (placeholder) person
  platform: string;
  oldIdentifier: string; // old username (no @) or numeric uid, as given
  reason: string;
  chatId: string;
  newUsername: string | null;
  newFirstName: string | null;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
}

export async function createTicket(
  db: D1Database,
  input: {
    userId: string;
    platform: string;
    oldIdentifier: string;
    reason: string;
    chatId: string;
    newUsername?: string;
    newFirstName?: string;
  },
): Promise<SupportTicket> {
  const ts = new Date().toISOString();
  const id = newId();
  await db
    .prepare(
      `INSERT INTO support_tickets (id, user_id, platform, old_identifier, reason, chat_id, new_username, new_first_name, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    )
    .bind(id, input.userId, input.platform, input.oldIdentifier, input.reason, input.chatId, input.newUsername ?? null, input.newFirstName ?? null, ts)
    .run();
  return { ...input, id, status: "pending", createdAt: ts, newUsername: input.newUsername ?? null, newFirstName: input.newFirstName ?? null };
}

interface TicketRow {
  id: string;
  user_id: string;
  platform: string;
  old_identifier: string;
  reason: string;
  chat_id: string;
  new_username: string | null;
  new_first_name: string | null;
  status: string;
  created_at: string;
}

export async function getTicket(db: D1Database, ticketId: string): Promise<SupportTicket | null> {
  const row = await db
    .prepare(
      `SELECT id, user_id, platform, old_identifier, reason, chat_id, new_username, new_first_name, status, created_at
         FROM support_tickets WHERE id = ?`,
    )
    .bind(ticketId)
    .first<TicketRow>();
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    platform: row.platform,
    oldIdentifier: row.old_identifier,
    reason: row.reason,
    chatId: row.chat_id,
    newUsername: row.new_username,
    newFirstName: row.new_first_name,
    status: row.status as SupportTicket["status"],
    createdAt: row.created_at,
  };
}

export type ResolveResult = { ok: true } | { ok: false; error: string };

/**
 * Approve = move the person's link from the OLD uid to the NEW uid.
 * Only runs when the requester's placeholder profile is empty (nothing to
 * lose); otherwise the owner must merge manually — fail loudly instead.
 */
export async function approveTicketMove(
  db: D1Database,
  ticketId: string,
  lookupOldUserId: (ticket: SupportTicket) => Promise<string | null>,
): Promise<ResolveResult> {
  const ticket = await getTicket(db, ticketId);
  if (!ticket || ticket.status !== "pending") return { ok: false, error: "ticket is not pending" };

  const oldUserId = await lookupOldUserId(ticket);
  if (!oldUserId) return { ok: false, error: "no account found for the claimed old identifier" };
  if (oldUserId === ticket.userId) return { ok: false, error: "old and new accounts are the same person already" };

  const placeholderProfile = await getProfile(db, ticket.userId);
  const placeholderEmpty = Object.values(placeholderProfile).every((v) => !v);
  if (!placeholderEmpty) {
    return { ok: false, error: "the new account already has profile data — merge manually" };
  }

  const ts = new Date().toISOString();
  const newUidRow = await db
    .prepare(`SELECT platform_user_id, username, first_name, last_name FROM platform_accounts WHERE user_id = ? AND platform = ?`)
    .bind(ticket.userId, ticket.platform)
    .first<{ platform_user_id: string; username: string | null; first_name: string | null; last_name: string | null }>();
  if (!newUidRow) return { ok: false, error: "new account link not found" };

  await db.batch([
    db.prepare(`UPDATE support_tickets SET status = 'approved', resolved_at = ? WHERE id = ?`).bind(ts, ticketId),
    // Drop the empty placeholder person entirely.
    db.prepare(`DELETE FROM flow_sessions WHERE user_id = ?`).bind(ticket.userId),
    db.prepare(`DELETE FROM platform_accounts WHERE user_id = ?`).bind(ticket.userId),
    db.prepare(`DELETE FROM profiles WHERE user_id = ?`).bind(ticket.userId),
    db.prepare(`DELETE FROM users WHERE id = ?`).bind(ticket.userId),
    // Move the (real) person's link: old uid out, new uid in.
    db.prepare(`DELETE FROM platform_accounts WHERE user_id = ? AND platform = ?`).bind(oldUserId, ticket.platform),
    db.prepare(
      `INSERT INTO platform_accounts (user_id, platform, platform_user_id, username, first_name, last_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(oldUserId, ticket.platform, newUidRow.platform_user_id, newUidRow.username, newUidRow.first_name, newUidRow.last_name, ts, ts),
  ]);
  return { ok: true };
}

export async function rejectTicket(db: D1Database, ticketId: string): Promise<ResolveResult> {
  const ticket = await getTicket(db, ticketId);
  if (!ticket || ticket.status !== "pending") return { ok: false, error: "ticket is not pending" };
  await db
    .prepare(`UPDATE support_tickets SET status = 'rejected', resolved_at = ? WHERE id = ?`)
    .bind(new Date().toISOString(), ticketId)
    .run();
  return { ok: true };
}
