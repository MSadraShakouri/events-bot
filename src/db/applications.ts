/**
 * Registration persistence (PLAN §7–§10, §14, §16.2, §17, §18, §12):
 * applications + atomic submit/capacity, review queue, waitlist,
 * eligibility criteria, payments/refunds, attendance, comm config,
 * announcements, feedback, scheduled messages, rep applications.
 * Pure rules live in src/core/applications.ts.
 */
import { newId } from "./users";
import type { Platform } from "../core/types";
import {
  canCancelOwn,
  canDecide,
  canWithdraw,
  occupiesSeat,
  seatAvailable,
  type AppStatus,
  type AttendanceState,
  type CriterionKind,
  type OutcomeNotices,
  type RefundRule,
  type ReminderPref,
  type ReviewDecision,
} from "../core/applications";
import { validateFormAnswers, visibleFields, type FormDefinition } from "../core/forms";

const now = () => new Date().toISOString();

export interface StoredApplication {
  id: string;
  eventId: string;
  formId: string;
  formVersionId: string;
  userId: string;
  status: AppStatus;
  isPriority: boolean;
  meetingSessions: number[] | null;
  answers: Record<string, unknown>;
  submittedAt: string | null;
  decidedAt: string | null;
  decidedByUserId: string | null;
  decisionNote: string | null;
  lastActivityAt: string;
  createdAt: string;
  updatedAt: string;
}

interface AppRow {
  id: string; event_id: string; form_id: string; form_version_id: string; user_id: string;
  status: AppStatus; is_priority: number; meeting_sessions_json: string | null;
  answers_json: string; submitted_at: string | null; decided_at: string | null;
  decided_by_user_id: string | null; decision_note: string | null;
  last_activity_at: string; created_at: string; updated_at: string; abandonment_reminder_sent_at?: string | null;
}

function toApp(row: AppRow): StoredApplication {
  return {
    id: row.id,
    eventId: row.event_id,
    formId: row.form_id,
    formVersionId: row.form_version_id,
    userId: row.user_id,
    status: row.status,
    isPriority: row.is_priority === 1,
    meetingSessions: row.meeting_sessions_json ? (JSON.parse(row.meeting_sessions_json) as number[]) : null,
    answers: JSON.parse(row.answers_json || "{}") as Record<string, unknown>,
    submittedAt: row.submitted_at,
    decidedAt: row.decided_at,
    decidedByUserId: row.decided_by_user_id,
    decisionNote: row.decision_note,
    lastActivityAt: row.last_activity_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function audit(db: D1Database, actorUserId: string, action: string, targetType: string, targetId: string, details?: unknown): Promise<void> {
  await db.prepare(
    `INSERT INTO admin_actions (id, actor_user_id, action, target_type, target_id, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).bind(newId(), actorUserId, action, targetType, targetId, details ? JSON.stringify(details) : null, now()).run();
}

// --- Applications ------------------------------------------------------------

export async function getApplication(db: D1Database, eventId: string, userId: string): Promise<StoredApplication | null> {
  const row = await db.prepare(`SELECT * FROM applications WHERE event_id = ? AND user_id = ?`).bind(eventId, userId).first<AppRow>();
  return row ? toApp(row) : null;
}

export async function getApplicationById(db: D1Database, id: string): Promise<StoredApplication | null> {
  const row = await db.prepare(`SELECT * FROM applications WHERE id = ?`).bind(id).first<AppRow>();
  return row ? toApp(row) : null;
}

export async function listApplicationsForUser(db: D1Database, userId: string): Promise<StoredApplication[]> {
  const rows = await db.prepare(`SELECT * FROM applications WHERE user_id = ? ORDER BY updated_at DESC`).bind(userId).all<AppRow>();
  return rows.results.map(toApp);
}

export async function listApplicationsByEvent(db: D1Database, eventId: string): Promise<StoredApplication[]> {
  const rows = await db.prepare(`SELECT * FROM applications WHERE event_id = ? ORDER BY created_at ASC`).bind(eventId).all<AppRow>();
  return rows.results.map(toApp);
}

/** Creator/co-organizer queue: active applications, priority first (§7, §16.6). */
export async function listReviewQueue(db: D1Database, eventId: string): Promise<StoredApplication[]> {
  const rows = await db.prepare(
    `SELECT * FROM applications WHERE event_id = ? AND status IN ('submitted','under_review','waitlisted') ORDER BY is_priority DESC, created_at ASC`,
  ).bind(eventId).all<AppRow>();
  return rows.results.map(toApp);
}

export async function countOccupying(db: D1Database, eventId: string): Promise<number> {
  const row = await db.prepare(
    `SELECT COUNT(*) AS n FROM applications WHERE event_id = ? AND status IN ('submitted','under_review','approved','confirmed')`,
  ).bind(eventId).first<{ n: number }>();
  return row?.n ?? 0;
}

/** Draft-or-resume (§5.2, §8.3): one row per (event, person), never duplicated. */
export async function getOrCreateDraft(
  db: D1Database, eventId: string, formId: string, formVersionId: string, userId: string,
): Promise<StoredApplication> {
  const existing = await getApplication(db, eventId, userId);
  if (existing) {
    if (existing.status === "withdrawn" || existing.status === "cancelled" || existing.status === "rejected") {
      // §8.3: resume reuses the same record and re-enters the queue at its
      // end. Guarded by the old status so a concurrent decision can never be
      // clobbered back to in_progress.
      const ts = now();
      const res = await db.prepare(
        `UPDATE applications SET status = 'in_progress', form_id = ?, form_version_id = ?, answers_json = ?, submitted_at = NULL, decided_at = NULL, decided_by_user_id = NULL, decision_note = NULL, last_activity_at = ?, updated_at = ? WHERE id = ? AND status IN ('withdrawn','cancelled','rejected')`,
      ).bind(formId, formVersionId, "{}", ts, ts, existing.id).run();
      if ((res as { meta?: { changes?: number } }).meta?.changes === 0) {
        return (await getApplication(db, eventId, userId))!;
      }
    }
    return (await getApplication(db, eventId, userId))!;
  }
  // Race-safe insert (§8.3): UNIQUE(event_id,user_id) — the loser re-reads.
  const ts = now();
  const app: StoredApplication = {
    id: newId(), eventId, formId, formVersionId, userId, status: "in_progress", isPriority: false,
    meetingSessions: null, answers: {}, submittedAt: null, decidedAt: null,
    decidedByUserId: null, decisionNote: null, lastActivityAt: ts, createdAt: ts, updatedAt: ts,
  };
  await db.prepare(
    `INSERT OR IGNORE INTO applications (id, event_id, form_id, form_version_id, user_id, status, is_priority, answers_json, last_activity_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'in_progress', 0, '{}', ?, ?, ?)`,
  ).bind(app.id, eventId, formId, formVersionId, userId, ts, ts, ts).run();
  return (await getApplication(db, eventId, userId)) ?? app;
}

/** Save one answer (draft persistence, §5.2) and push the abandonment due_at (§12.3). */
export async function saveAnswer(db: D1Database, applicationId: string, key: string, value: unknown, profileFieldKey?: string, profile?: Record<string, unknown>): Promise<void> {
  const app = await getApplicationById(db, applicationId);
  if (!app) throw new Error("application not found");
  const answers = { ...app.answers, [key]: value };
  const ts = now();
  await db.batch([
    db.prepare(`UPDATE applications SET answers_json = ?, last_activity_at = ?, updated_at = ? WHERE id = ?`)
      .bind(JSON.stringify(answers), ts, ts, applicationId),
    db.prepare(`DELETE FROM scheduled_messages WHERE application_id = ? AND kind = 'abandonment' AND sent_at IS NULL`).bind(applicationId),
    db.prepare(
      `INSERT INTO scheduled_messages (message_id, user_id, platform, chat_id, kind, event_id, application_id, due_at, created_at) VALUES (?, ?, '', '', 'abandonment', ?, ?, ?, ?)`,
    ).bind(newId(), app.userId, app.eventId, applicationId, new Date(Date.parse(ts) + 2 * 3600_000).toISOString(), ts),
  ]);
  // Profile-field answers are saved back to the profile for reuse (§3).
  if (profileFieldKey && profile) {
    await db.prepare(`UPDATE profiles SET ${profileFieldKey} = ?, updated_at = ? WHERE user_id = ?`).bind(value ?? null, ts, app.userId).run();
  }
}

/** Mark a profile-field answer as reused (already saved) without re-asking. */
export async function saveReusedAnswer(db: D1Database, applicationId: string, key: string, value: string): Promise<void> {
  const app = await getApplicationById(db, applicationId);
  if (!app || app.answers[key] !== undefined) return;
  const answers = { ...app.answers, [key]: value };
  await db.prepare(`UPDATE applications SET answers_json = ?, last_activity_at = ?, updated_at = ? WHERE id = ?`)
    .bind(JSON.stringify(answers), now(), now(), applicationId).run();
}

export interface SubmitResult {
  status: "submitted" | "waitlisted";
  hasSeats: boolean;
}

/**
 * Submit (§8, §10): validates every visible answer, then reserves a seat with
 * ONE conditional statement (atomic under concurrent submits): if the event
 * has a free seat the application is 'submitted', otherwise 'waitlisted'.
 */
export async function submitApplication(
  db: D1Database, applicationId: string, definition: FormDefinition, profile?: Record<string, string | null>, isPriority?: boolean,
): Promise<SubmitResult> {
  const app = await getApplicationById(db, applicationId);
  if (!app) throw new Error("application not found");
  if (app.status !== "in_progress") throw new Error("این درخواست قبلاً ثبت شده است.");

  const flat: Record<string, string> = {};
  for (const [k, v] of Object.entries(app.answers)) flat[k] = Array.isArray(v) ? JSON.stringify(v) : String(v ?? "");
  const errors = validateFormAnswers(definition, flat, profile);
  const firstError = Object.values(errors)[0];
  if (firstError) throw new Error(firstError);

  const eventRow = await db.prepare(`SELECT capacity_mode, capacity FROM events WHERE id = ?`).bind(app.eventId).first<{ capacity_mode: string; capacity: number | null }>();
  const mode = eventRow?.capacity_mode ?? "unlimited";
  const cap = eventRow?.capacity ?? null;
  const ts = now();
  // Atomic seat reservation in a single statement: the guard runs inside the
  // UPDATE, so two simultaneous submits can never exceed capacity (§10).
  const res = await db.prepare(
    `UPDATE applications
     SET status = CASE WHEN ? = 'unlimited' OR (SELECT COUNT(*) FROM applications WHERE event_id = ? AND status IN ('submitted','under_review','approved','confirmed')) < ? THEN 'submitted' ELSE 'waitlisted' END,
         is_priority = ?, submitted_at = ?, last_activity_at = ?, updated_at = ?
     WHERE id = ? AND status = 'in_progress'`,
  ).bind(mode, app.eventId, cap ?? 0, isPriority ? 1 : 0, ts, ts, ts, applicationId).run();
  if ((res as { meta?: { changes?: number } }).meta?.changes !== 1) {
    throw new Error("ثبت درخواست ممکن نشد؛ لطفاً دوباره تلاش کنید.");
  }
  await db.prepare(`DELETE FROM scheduled_messages WHERE application_id = ? AND kind = 'abandonment' AND sent_at IS NULL`).bind(applicationId).run();
  const updated = (await getApplicationById(db, applicationId))!;
  return { status: updated.status as "submitted" | "waitlisted", hasSeats: updated.status === "submitted" };
}

/** Review decision (§8): conditional transition — one winner under concurrency. */
export async function decideApplication(
  db: D1Database, applicationId: string, decision: ReviewDecision, actorUserId: string, note?: string,
): Promise<StoredApplication> {
  const app = await getApplicationById(db, applicationId);
  if (!app || !canDecide(app.status)) throw new Error("این درخواست دیگر در صف تصمیم‌گیری نیست.");
  if (decision === "approved" && app.status === "waitlisted") {
    throw new Error("این درخواست در لیست انتظار است؛ ابتدا به صف بررسی دعوتش کنید.");
  }
  const ts = now();
  const res = await db.prepare(
    `UPDATE applications SET status = ?, decided_at = ?, decided_by_user_id = ?, decision_note = ?, updated_at = ? WHERE id = ? AND status IN ('submitted','under_review','waitlisted')`,
  ).bind(decision, ts, actorUserId, note?.trim() || null, ts, applicationId).run();
  if ((res as { meta?: { changes?: number } }).meta?.changes !== 1) throw new Error("این درخواست همین حالا توسط همکار دیگری بررسی شد.");
  await audit(db, actorUserId, `application.${decision}`, "application", applicationId, { eventId: app.eventId });
  return (await getApplicationById(db, applicationId))!;
}

/**
 * Promote from waitlist (§10): the creator explicitly invites the next
 * person; never automatic. Moves waitlisted → submitted (a seat is held
 * even if it nudges past nominal capacity — the creator chose it).
 */
export async function promoteWaitlisted(db: D1Database, applicationId: string, actorUserId: string): Promise<StoredApplication> {
  const app = await getApplicationById(db, applicationId);
  if (!app || app.status !== "waitlisted") throw new Error("این درخواست در لیست انتظار نیست.");
  const ts = now();
  const res = await db.prepare(`UPDATE applications SET status = 'submitted', decided_at = ?, decided_by_user_id = ?, updated_at = ? WHERE id = ? AND status = 'waitlisted'`)
    .bind(ts, actorUserId, ts, applicationId).run();
  if ((res as { meta?: { changes?: number } }).meta?.changes !== 1) throw new Error("این درخواست همین حالا تغییر وضعیت داده است.");
  await audit(db, actorUserId, "application.promoted", "application", applicationId, { eventId: app.eventId });
  return (await getApplicationById(db, applicationId))!;
}

/** Withdraw (§8.3, pre-decision) vs participant cancel (§8.3, post-acceptance). */
export async function withdrawApplication(db: D1Database, applicationId: string, userId: string): Promise<StoredApplication> {
  // Conditional: a concurrent decision wins and this throws instead of clobbering it.
  const res = await db.prepare(`UPDATE applications SET status = 'withdrawn', updated_at = ? WHERE id = ? AND user_id = ? AND status IN ('in_progress','submitted','under_review','waitlisted')`)
    .bind(now(), applicationId, userId).run();
  if ((res as { meta?: { changes?: number } }).meta?.changes !== 1) throw new Error("این درخواست دیگر قابل پس‌گیری نیست.");
  return (await getApplicationById(db, applicationId))!;
}

export async function cancelOwnApplication(db: D1Database, applicationId: string, userId: string): Promise<StoredApplication> {
  const res = await db.prepare(`UPDATE applications SET status = 'cancelled', updated_at = ? WHERE id = ? AND user_id = ? AND status IN ('approved','confirmed')`)
    .bind(now(), applicationId, userId).run();
  if ((res as { meta?: { changes?: number } }).meta?.changes !== 1) throw new Error("این درخواست دیگر قابل لغو نیست.");
  return (await getApplicationById(db, applicationId))!;
}

// --- Eligibility criteria (§7) ------------------------------------------------

export interface StoredCriterion { id: string; profileFieldKey: string; kind: CriterionKind; values: string[]; }

export async function listCriteria(db: D1Database, eventId: string): Promise<StoredCriterion[]> {
  const rows = await db.prepare(`SELECT id, profile_field_key, kind, values_json FROM event_criteria WHERE event_id = ? ORDER BY kind DESC, created_at ASC`).bind(eventId).all<{ id: string; profile_field_key: string; kind: CriterionKind; values_json: string }>();
  return rows.results.map((r) => ({ id: r.id, profileFieldKey: r.profile_field_key, kind: r.kind, values: JSON.parse(r.values_json) as string[] }));
}

export async function addCriterion(db: D1Database, eventId: string, actorUserId: string, profileFieldKey: string, kind: CriterionKind, values: string[]): Promise<void> {
  if (!profileFieldKey || values.length === 0) throw new Error("شرط باید فیلد و دست‌کم یک مقدار داشته باشد.");
  await db.prepare(`INSERT INTO event_criteria (id, event_id, profile_field_key, kind, values_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(newId(), eventId, profileFieldKey, kind, JSON.stringify(values), now()).run();
  await audit(db, actorUserId, `event.criterion_add`, "event", eventId, { profileFieldKey, kind });
}

export async function removeCriterion(db: D1Database, criterionId: string, actorUserId: string): Promise<string | null> {
  const row = await db.prepare(`SELECT event_id FROM event_criteria WHERE id = ?`).bind(criterionId).first<{ event_id: string }>();
  await db.prepare(`DELETE FROM event_criteria WHERE id = ?`).bind(criterionId).run();
  if (row) await audit(db, actorUserId, "event.criterion_remove", "event", row.event_id, { criterionId });
  return row?.event_id ?? null;
}

// --- Comm config (§12, §9.2) ---------------------------------------------------

export interface StoredCommConfig {
  outcomeNotices: OutcomeNotices;
  reminders: ReminderPref;
  refundRule: RefundRule;
  refundThreshold: number | null;
  paymentAmountText: string | null;
  paymentDestination: string | null;
  paymentInstructions: string | null;
}

export async function getCommConfig(db: D1Database, eventId: string): Promise<StoredCommConfig> {
  const row = await db.prepare(`SELECT * FROM events_comm_config WHERE event_id = ?`).bind(eventId).first<{
    outcome_notices: OutcomeNotices; reminders: ReminderPref; refund_rule: RefundRule; refund_threshold: number | null;
    payment_amount_text: string | null; payment_destination: string | null; payment_instructions: string | null;
  }>();
  if (!row) {
    await db.prepare(`INSERT OR IGNORE INTO events_comm_config (event_id, created_at, updated_at) VALUES (?, ?, ?)`).bind(eventId, now(), now()).run();
    return { outcomeNotices: "ask", reminders: "ask", refundRule: "none", refundThreshold: null, paymentAmountText: null, paymentDestination: null, paymentInstructions: null };
  }
  return { outcomeNotices: row.outcome_notices, reminders: row.reminders, refundRule: row.refund_rule, refundThreshold: row.refund_threshold, paymentAmountText: row.payment_amount_text, paymentDestination: row.payment_destination, paymentInstructions: row.payment_instructions };
}

export async function updateCommConfig(db: D1Database, eventId: string, patch: Partial<StoredCommConfig>, actorUserId: string): Promise<StoredCommConfig> {
  await getCommConfig(db, eventId);
  const sets: [string, unknown][] = [];
  if (patch.outcomeNotices !== undefined) sets.push(["outcome_notices = ?", patch.outcomeNotices]);
  if (patch.reminders !== undefined) sets.push(["reminders = ?", patch.reminders]);
  if (patch.refundRule !== undefined) sets.push(["refund_rule = ?", patch.refundRule]);
  if (patch.refundThreshold !== undefined) sets.push(["refund_threshold = ?", patch.refundThreshold]);
  if (patch.paymentAmountText !== undefined) sets.push(["payment_amount_text = ?", patch.paymentAmountText]);
  if (patch.paymentDestination !== undefined) sets.push(["payment_destination = ?", patch.paymentDestination]);
  if (patch.paymentInstructions !== undefined) sets.push(["payment_instructions = ?", patch.paymentInstructions]);
  if (sets.length) {
    await db.prepare(`UPDATE events_comm_config SET ${sets.map(([s]) => s).join(", ")}, updated_at = ? WHERE event_id = ?`).bind(...sets.map(([, v]) => v), now(), eventId).run();
  }
  await audit(db, actorUserId, "event.comm_update", "event", eventId);
  return getCommConfig(db, eventId);
}

// --- Payments (§9) ---------------------------------------------------------------

export interface StoredPayment {
  id: string;
  state: "pending" | "receipt_submitted" | "verified" | "rejected";
  receiptTelegramFileId: string | null;
  receiptBaleFileId: string | null;
  transactionRef: string | null;
  verificationNote: string | null;
  verifiedByUserId: string | null;
}

export async function getPayment(db: D1Database, applicationId: string): Promise<StoredPayment | null> {
  const row = await db.prepare(`SELECT * FROM payments WHERE application_id = ?`).bind(applicationId).first<{
    id: string; state: StoredPayment["state"]; receipt_telegram_file_id: string | null; receipt_bale_file_id: string | null;
    transaction_ref: string | null; verification_note: string | null; verified_by_user_id: string | null;
  }>();
  return row ? { id: row.id, state: row.state, receiptTelegramFileId: row.receipt_telegram_file_id, receiptBaleFileId: row.receipt_bale_file_id, transactionRef: row.transaction_ref, verificationNote: row.verification_note, verifiedByUserId: row.verified_by_user_id } : null;
}

export async function submitReceipt(db: D1Database, applicationId: string, fileId: string, platform: string, ref?: string): Promise<void> {
  const existing = await getPayment(db, applicationId);
  if (existing) {
    await db.prepare(`UPDATE payments SET state = 'receipt_submitted', receipt_telegram_file_id = ?, receipt_bale_file_id = ?, transaction_ref = ?, updated_at = ? WHERE application_id = ?`)
      .bind(platform === "telegram" ? fileId : existing.receiptTelegramFileId, platform === "bale" ? fileId : existing.receiptBaleFileId, ref?.trim() || null, now(), applicationId).run();
    return;
  }
  await db.prepare(`INSERT INTO payments (id, application_id, state, receipt_telegram_file_id, receipt_bale_file_id, transaction_ref, created_at, updated_at) VALUES (?, ?, 'receipt_submitted', ?, ?, ?, ?, ?)`)
    .bind(newId(), applicationId, platform === "telegram" ? fileId : null, platform === "bale" ? fileId : null, ref?.trim() || null, now(), now()).run();
}

export async function verifyPayment(db: D1Database, applicationId: string, actorUserId: string, ok: boolean, note?: string): Promise<void> {
  const res = await db.prepare(`UPDATE payments SET state = ?, verification_note = ?, verified_by_user_id = ?, verified_at = ?, updated_at = ? WHERE application_id = ? AND state = 'receipt_submitted'`)
    .bind(ok ? "verified" : "rejected", note?.trim() || null, actorUserId, now(), now(), applicationId).run();
  if ((res as { meta?: { changes?: number } }).meta?.changes !== 1) throw new Error("رسید در وضعیت قابل بررسی نیست.");
  const app = await getApplicationById(db, applicationId);
  await audit(db, actorUserId, ok ? "payment.verified" : "payment.rejected", "application", applicationId, { eventId: app?.eventId });
}

// --- Refunds (§9.2) ---------------------------------------------------------------

export async function getRefund(db: D1Database, applicationId: string): Promise<{ state: "pending" | "processing" | "completed" } | null> {
  const row = await db.prepare(`SELECT state FROM refunds WHERE application_id = ?`).bind(applicationId).first<{ state: "pending" | "processing" | "completed" }>();
  return row ? { state: row.state } : null;
}

export async function createRefundIfNeeded(db: D1Database, applicationId: string, eligible: boolean, bankCard: string | null): Promise<boolean> {
  if (!eligible) return false;
  const existing = await getRefund(db, applicationId);
  if (existing) return true;
  await db.prepare(`INSERT INTO refunds (id, application_id, state, bank_card_number, created_at, updated_at) VALUES (?, ?, 'pending', ?, ?, ?)`)
    .bind(newId(), applicationId, bankCard, now(), now()).run();
  return true;
}

export async function advanceRefund(db: D1Database, applicationId: string, actorUserId: string, next: "processing" | "completed"): Promise<void> {
  const res = await db.prepare(`UPDATE refunds SET state = ?, processed_by_user_id = ?, processed_at = ?, updated_at = ? WHERE application_id = ?`)
    .bind(next, actorUserId, now(), now(), applicationId).run();
  if ((res as { meta?: { changes?: number } }).meta?.changes !== 1) throw new Error("تراکنش استرداد یافت نشد.");
  await audit(db, actorUserId, `refund.${next}`, "application", applicationId);
}

// --- Attendance (§18) ---------------------------------------------------------------

export async function getAttendance(db: D1Database, applicationId: string): Promise<AttendanceState | null> {
  const row = await db.prepare(`SELECT state FROM attendance WHERE application_id = ?`).bind(applicationId).first<{ state: AttendanceState }>();
  return row?.state ?? null;
}

export async function markAttendance(db: D1Database, applicationId: string, actorUserId: string, state: AttendanceState): Promise<void> {
  const ts = now();
  await db.prepare(`INSERT OR REPLACE INTO attendance (application_id, state, marked_by_user_id, marked_at) VALUES (?, ?, ?, ?)`)
    .bind(applicationId, state, actorUserId, ts).run();
  const app = await getApplicationById(db, applicationId);
  await audit(db, actorUserId, `attendance.${state}`, "application", applicationId, { eventId: app?.eventId });
}

export async function listAttendedUserIds(db: D1Database, eventId: string, state: AttendanceState): Promise<string[]> {
  const rows = await db.prepare(
    `SELECT a.user_id FROM applications a JOIN attendance t ON t.application_id = a.id WHERE a.event_id = ? AND t.state = ?`,
  ).bind(eventId, state).all<{ user_id: string }>();
  return rows.results.map((r) => r.user_id);
}

// --- Announcements (§12.1) --------------------------------------------------------------

export async function createAnnouncement(db: D1Database, eventId: string, segment: string, text: string, actorUserId: string): Promise<string[]> {
  const { segmentMatches } = await import("../core/applications");
  const KNOWN = ["started", "submitted", "awaiting_review", "approved", "confirmed", "waitlisted", "cancelled", "attended"];
  if (!KNOWN.includes(segment)) return [];
  const apps = await listApplicationsByEvent(db, eventId);
  let recipients: string[];
  if (segment === "attended") {
    // §12.1: the attended segment comes from the attendance table, not statuses.
    recipients = [...new Set(await listAttendedUserIds(db, eventId, "attended"))];
  } else {
    recipients = [...new Set(apps.filter((a) => segmentMatches(a.status, segment)).map((a) => a.userId))];
  }
  const id = newId();
  await db.prepare(`INSERT INTO announcements (id, event_id, segment, text, created_by_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(id, eventId, segment, text, actorUserId, now()).run();
  await audit(db, actorUserId, "event.announcement", "event", eventId, { segment, recipients: recipients.length });
  return recipients;
}

// --- Feedback (§14) ------------------------------------------------------------------------

export interface StoredFeedback { experience: number | null; organization: string | null; suggestions: string | null; wouldRepeat: boolean | null; }

export async function getFeedback(db: D1Database, applicationId: string): Promise<StoredFeedback | null> {
  const row = await db.prepare(`SELECT experience, organization, suggestions, would_repeat FROM feedback WHERE application_id = ?`).bind(applicationId).first<{
    experience: number | null; organization: string | null; suggestions: string | null; would_repeat: number | null;
  }>();
  return row ? { experience: row.experience, organization: row.organization, suggestions: row.suggestions, wouldRepeat: row.would_repeat === null ? null : row.would_repeat === 1 } : null;
}

export async function saveFeedback(db: D1Database, applicationId: string, patch: Partial<StoredFeedback>): Promise<void> {
  const existing = await getFeedback(db, applicationId);
  if (existing) {
    await db.prepare(`UPDATE feedback SET experience = COALESCE(?, experience), organization = COALESCE(?, organization), suggestions = COALESCE(?, suggestions), would_repeat = COALESCE(?, would_repeat) WHERE application_id = ?`)
      .bind(patch.experience ?? null, patch.organization ?? null, patch.suggestions ?? null, patch.wouldRepeat === undefined || patch.wouldRepeat === null ? null : patch.wouldRepeat ? 1 : 0, applicationId).run();
    return;
  }
  await db.prepare(`INSERT INTO feedback (id, application_id, experience, organization, suggestions, would_repeat, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(newId(), applicationId, patch.experience ?? null, patch.organization ?? null, patch.suggestions ?? null, patch.wouldRepeat === undefined || patch.wouldRepeat === null ? null : patch.wouldRepeat ? 1 : 0, now()).run();
}

// --- Scheduled messages (§12.2/§12.3) -----------------------------------------------------

export interface DueMessage {
  messageId: string; userId: string; platform: string; chatId: string;
  kind: string; eventId: string | null; applicationId: string | null;
}

export async function listDueMessages(db: D1Database, nowIso: string): Promise<DueMessage[]> {
  const rows = await db.prepare(`SELECT * FROM scheduled_messages WHERE due_at <= ? AND sent_at IS NULL ORDER BY due_at ASC LIMIT 200`).bind(nowIso).all<{
    message_id: string; user_id: string; platform: string; chat_id: string; kind: string; event_id: string | null; application_id: string | null;
  }>();
  return rows.results.map((r) => ({ messageId: r.message_id, userId: r.user_id, platform: r.platform, chatId: r.chat_id, kind: r.kind, eventId: r.event_id, applicationId: r.application_id }));
}

export async function markMessageSent(db: D1Database, messageId: string): Promise<void> {
  await db.prepare(`UPDATE scheduled_messages SET sent_at = ? WHERE message_id = ?`).bind(now(), messageId).run();
}

export async function scheduleMessage(db: D1Database, input: { userId: string; platform: string; chatId: string; kind: string; eventId?: string | null; applicationId?: string | null; dueAt: string; text?: string }): Promise<string> {
  const id = newId();
  await db.prepare(`INSERT INTO scheduled_messages (message_id, user_id, platform, chat_id, kind, event_id, application_id, due_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, input.userId, input.platform, input.chatId, input.kind, input.eventId ?? null, input.applicationId ?? null, input.dueAt, now()).run();
  return id;
}

// --- Rep applications (§16.2) -------------------------------------------------------------

export interface StoredRepApplication {
  id: string; requesterUserId: string; organizationId: string;
  targetRole: "admin" | "representative"; claimedPosition: string | null; reason: string | null;
  status: "pending" | "approved" | "rejected";
}

export async function createRepApplication(db: D1Database, requesterUserId: string, organizationId: string, targetRole: "admin" | "representative", claimedPosition?: string, reason?: string): Promise<StoredRepApplication> {
  const id = newId();
  await db.prepare(`INSERT INTO rep_applications (id, requester_user_id, organization_id, target_role, claimed_position, reason, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`)
    .bind(id, requesterUserId, organizationId, targetRole, claimedPosition?.trim() || null, reason?.trim() || null, now()).run();
  return { id, requesterUserId, organizationId, targetRole, claimedPosition: claimedPosition?.trim() || null, reason: reason?.trim() || null, status: "pending" };
}

export async function listRepApplications(db: D1Database, organizationId: string, status: "pending" | "approved" | "rejected" = "pending"): Promise<StoredRepApplication[]> {
  const rows = await db.prepare(`SELECT * FROM rep_applications WHERE organization_id = ? AND status = ? ORDER BY created_at ASC`).bind(organizationId, status).all<{
    id: string; requester_user_id: string; organization_id: string; target_role: "admin" | "representative"; claimed_position: string | null; reason: string | null; status: "pending" | "approved" | "rejected";
  }>();
  return rows.results.map((r) => ({ id: r.id, requesterUserId: r.requester_user_id, organizationId: r.organization_id, targetRole: r.target_role, claimedPosition: r.claimed_position, reason: r.reason, status: r.status }));
}

export async function decideRepApplication(db: D1Database, applicationId: string, actorUserId: string, approve: boolean): Promise<StoredRepApplication | null> {
  const row = await db.prepare(`SELECT * FROM rep_applications WHERE id = ? AND status = 'pending'`).bind(applicationId).first<{
    id: string; requester_user_id: string; organization_id: string; target_role: "admin" | "representative"; claimed_position: string | null; reason: string | null;
  }>();
  if (!row) return null;
  const ts = now();
  await db.prepare(`UPDATE rep_applications SET status = ?, decided_by_user_id = ?, decided_at = ? WHERE id = ? AND status = 'pending'`)
    .bind(approve ? "approved" : "rejected", actorUserId, ts, applicationId).run();
  if (approve) {
    await db.prepare(`INSERT OR REPLACE INTO organization_members (organization_id, user_id, role, created_at) VALUES (?, ?, ?, ?)`)
      .bind(row.organization_id, row.requester_user_id, row.target_role, ts).run();
  }
  await audit(db, actorUserId, approve ? "rep_application.approved" : "rep_application.rejected", "organization", row.organization_id, { requesterUserId: row.requester_user_id });
  return { id: row.id, requesterUserId: row.requester_user_id, organizationId: row.organization_id, targetRole: row.target_role, claimedPosition: row.claimed_position, reason: row.reason, status: approve ? "approved" : "rejected" };
}

// --- File answers (§5.1) --------------------------------------------------------------

export interface StoredApplicationFile { id: string; stableKey: string; telegramFileId: string | null; baleFileId: string | null; fileName: string | null; }

export async function recordApplicationFile(db: D1Database, applicationId: string, stableKey: string, platform: string, fileId: string, fileName?: string, mimeType?: string, fileSize?: number): Promise<void> {
  await db.prepare(`INSERT INTO application_files (id, application_id, stable_key, telegram_file_id, bale_file_id, file_name, mime_type, file_size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(newId(), applicationId, stableKey, platform === "telegram" ? fileId : null, platform === "bale" ? fileId : null, fileName ?? null, mimeType ?? null, fileSize ?? null, now()).run();
}

export async function listApplicationFiles(db: D1Database, applicationId: string): Promise<StoredApplicationFile[]> {
  const rows = await db.prepare(`SELECT id, stable_key, telegram_file_id, bale_file_id, file_name FROM application_files WHERE application_id = ? ORDER BY created_at ASC`).bind(applicationId).all<{ id: string; stable_key: string; telegram_file_id: string | null; bale_file_id: string | null; file_name: string | null }>();
  return rows.results.map((r) => ({ id: r.id, stableKey: r.stable_key, telegramFileId: r.telegram_file_id, baleFileId: r.bale_file_id, fileName: r.file_name }));
}

/** Does this event's application occupy a seat right now? (for the UI seat meter) */
export async function eventSeatInfo(db: D1Database, eventId: string): Promise<{ mode: string; capacity: number | null; occupying: number }> {
  const row = await db.prepare(`SELECT capacity_mode, capacity FROM events WHERE id = ?`).bind(eventId).first<{ capacity_mode: string; capacity: number | null }>();
  const occupying = await countOccupying(db, eventId);
  return { mode: row?.capacity_mode ?? "unlimited", capacity: row?.capacity ?? null, occupying };
}

/** Backfill profile answers saved during filling — used when reusing (§3). */
export async function getProfileForCriteria(db: D1Database, userId: string): Promise<Record<string, string | null>> {
  const row = await db.prepare(`SELECT * FROM profiles WHERE user_id = ?`).bind(userId).first<Record<string, string | number | null>>()
    .catch(() => null) as Record<string, string | number | null> | null;
  if (!row) return {};
  const out: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(row)) out[k] = v == null ? null : String(v);
  return out;
}

export { occupiesSeat, seatAvailable };
