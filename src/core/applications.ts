/**
 * Registration domain rules (PLAN §7–§10, §14, §17, §18): application
 * statuses, capacity/seat logic, eligibility, refund eligibility, waitlist
 * ordering, CSV export, and recommendations. Pure — no storage imports.
 */

export type AppStatus =
  | "in_progress"
  | "submitted"
  | "under_review"
  | "approved"
  | "rejected"
  | "waitlisted"
  | "confirmed"
  | "withdrawn"
  | "cancelled";

export type ReviewDecision = "approved" | "rejected" | "waitlisted" | "confirmed";
export type AttendanceState = "attended" | "absent";
export type RefundRule = "none" | "always" | "min_participants";
export type OutcomeNotices = "auto" | "ask";
export type ReminderPref = "auto" | "ask" | "off";
export type CriterionKind = "hard" | "priority";

export interface EligibilityCriterion {
  profileFieldKey: string;
  kind: CriterionKind;
  values: string[];
}

/** Statuses that occupy a seat (§10). Drafts, waitlist and decided-away apps do not. */
export function occupiesSeat(status: AppStatus): boolean {
  return status === "submitted" || status === "under_review" || status === "approved" || status === "confirmed";
}

/** Capacity check (§10): unlimited always fits; fixed fits while occupying < capacity. */
export function seatAvailable(capacityMode: string, capacity: number | null, occupying: number): boolean {
  if (capacityMode !== "fixed") return true;
  if (!capacity || capacity < 1) return true;
  return occupying < capacity;
}

/**
 * Evaluate eligibility criteria (§7) against a profile.
 * Hard criteria block the application; priority criteria only flag it.
 */
export function evaluateEligibility(
  profile: Record<string, string | null>,
  criteria: EligibilityCriterion[],
): { hardBlocked: boolean; isPriority: boolean; blockedReasons: string[] } {
  const blockedReasons: string[] = [];
  for (const c of criteria) {
    const value = (profile[c.profileFieldKey] ?? "").trim();
    const matches = value !== "" && c.values.some((v) => v.trim().toLowerCase() === value.toLowerCase());
    if (c.kind === "hard" && !matches) blockedReasons.push(c.profileFieldKey);
  }
  // Priority semantics (§7): matching a priority criterion makes the applicant
  // preferred; failing one does not block.
  const isPriority = criteria
    .filter((c) => c.kind === "priority")
    .some((c) => {
      const value = (profile[c.profileFieldKey] ?? "").trim();
      return value !== "" && c.values.some((v) => v.trim().toLowerCase() === value.toLowerCase());
    });
  return { hardBlocked: blockedReasons.length > 0, isPriority, blockedReasons };
}

/**
 * Shared refund-eligibility check (§9.2): used identically for participant
 * cancellations and event-level cancellations. No parallel checks.
 */
export function refundEligible(
  rule: RefundRule,
  threshold: number | null,
  confirmedCount: number,
): boolean {
  if (rule === "always") return true;
  if (rule === "min_participants") return threshold != null && threshold > 0 && confirmedCount >= threshold;
  return false;
}

/**
 * Queue order (§10): priority-flagged first, then earliest application.
 * The creator chooses FIFO / FIFO-filtered / manual; this pure sort implements
 * the first two and never auto-promotes (the creator confirms in the bot).
 */
export interface QueueEntry {
  applicationId: string;
  isPriority: boolean;
  createdAt: string;
}
export function sortQueue(entries: QueueEntry[]): QueueEntry[] {
  return [...entries].sort(
    (a, b) => Number(b.isPriority) - Number(a.isPriority) || a.createdAt.localeCompare(b.createdAt),
  );
}

/** Escape one CSV cell (§17). */
export function csvCell(value: unknown): string {
  const s = value == null ? "" : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Build CSV text (CRLF line endings, UTF-8 BOM for Excel fa-IR). */
export function buildCsv(headers: string[], rows: string[][]): string {
  const lines = [headers, ...rows].map((r) => r.map(csvCell).join(","));
  return "﻿" + lines.join("\r\n") + "\r\n";
}

/**
 * Social-proof aggregate (§6.5): how many people who joined another event
 * the viewer attended also joined this one. Counts only — never names.
 */
export function socialProofCount(
  viewerEventIds: string[],
  otherEventApplicants: Map<string, Set<string>>,
  thisEventApplicantIds: Set<string>,
): number {
  const shared = new Set<string>();
  for (const eventId of viewerEventIds) {
    for (const uid of otherEventApplicants.get(eventId) ?? []) shared.add(uid);
  }
  let n = 0;
  for (const uid of thisEventApplicantIds) if (shared.has(uid)) n += 1;
  return n;
}

/** Segment membership for announcements (§12.1). */
export function segmentMatches(status: AppStatus, segment: string): boolean {
  switch (segment) {
    case "started": return status === "in_progress" || status === "submitted" || status === "under_review" || status === "approved" || status === "confirmed" || status === "waitlisted";
    case "submitted": return status === "submitted" || status === "under_review" || status === "approved" || status === "confirmed";
    case "awaiting_review": return status === "submitted" || status === "under_review";
    case "approved": return status === "approved" || status === "confirmed";
    case "confirmed": return status === "confirmed";
    case "waitlisted": return status === "waitlisted";
    case "cancelled": return status === "cancelled" || status === "withdrawn";
    case "attended": return status === "confirmed" || status === "approved"; // refined by attendance table
    default: return status === "submitted" || status === "under_review" || status === "approved" || status === "confirmed" || status === "waitlisted";
  }
}

/** Allowed review transitions (§8): decided from the active queue only. */
export function canDecide(status: AppStatus): boolean {
  return status === "submitted" || status === "under_review" || status === "waitlisted";
}

/** Withdraw (pre-decision) vs cancel (post-acceptance) — §8.3 distinction. */
export function canWithdraw(status: AppStatus): boolean {
  return status === "in_progress" || status === "submitted" || status === "under_review" || status === "waitlisted";
}
export function canCancelOwn(status: AppStatus): boolean {
  return status === "approved" || status === "confirmed";
}
