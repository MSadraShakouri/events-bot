# Bot Feature Checklist — user-tested & feedback log

_Revision 3 — 20 Azar 1405 (2026-12-11). Living document: update after each
testing round, bump the revision, and date every new entry.

## Rev 3 note (2026-12-11): user confirmed Bale is set up. Verified against
the live worker: `POST /webhook/bale` returns 403 (secret-path guard), which
only happens when BALE_BOT_TOKEN + BALE_WEBHOOK_SECRET are configured — an
unconfigured worker returns 500. CI registers the webhook with the secret
in the path on every deploy.

**Status legend**

- ✅ used by user + feedback received (fixed or accepted)
- 🔶 implemented, **not yet tested by user** (needs a live pass)
- ⬜ not built yet

How to use: after testing, flip 🔶 → ✅ with a one-line note; append new
feedback to the log with its date. Keep the PLAN.md § references so a
feature can be traced back to spec.

---

## 1. Identity, linking & onboarding (§3, §19)

- ✅ First contact find-or-creates person + Telegram account + empty profile (no sign-up)
- ✅ Webhook dedup by `(platform, update_id)`; errors ack 200, never spam retries
- ✅ Cross-platform linking codes (Telegram ↔ Bale, one-time, 10-min TTL, hash-only storage)
- ✅ Same-platform account recovery via owner tickets (`/recover`, approve/reject in DM)
- ✅ `/unlink` disconnects one account, keeps person + profile; `/delete` wipes everything
- 🔶 Live link/recovery ticket flow — coded + tested in CI, needs a real two-account pass

**Feedback history**

- 🐛 Existing users got **no replies at all** — root cause: `ensureUser` read
  `existing.user_id` from a query that selected `u.id` (`undefined` → D1 throw).
  Fixed with `u.id AS user_id` + regression tests (2026-12-10).
- ✅ Rule established: a button tap **edits the message it came from** instead of
  stacking new messages (`editOrSend`); new messages only reply to user-sent text.

## 2. Profile & "My personal information" (§3)

- ✅ 14 fields: name, gender, education level, field of study, entry year,
  phone (`09…`), student №, national ID, father's name, birthdate,
  dormitory, medical info, bank card (masked `•••• xxxx`)
- ✅ Edit one field at a time (choice buttons where applicable, validated free text)
- ✅ Jalali birthday wizard (year → month → day) with Persian-digit input
- ✅ State survives `/start` via `flow_sessions`
- ✅ Main-menu edit button parity; grid icons show filled-vs-empty state
- 🔶 Toast-only saves naming field + value — needs live re-check

**Feedback history**

- 🐛 Duplicate field-grid buttons (previous row rendered twice) — fixed, regression test added.
- ✅ "Edit screen hint must match grid icons" — hint text aligned with the grid's
  filled/empty emoji language.
- ✅ Save toasts should name the saved field **and** value.
- 🐛 Bale choice callbacks — buttons broke with `style` on Bale; serialization fixed,
  edit errors propagate while `answerCallbackQuery` failures don't (spec §2/§4).

## 3. Dates (Jalali) — used across profile & events (§6.1/§6.3)

- ✅ Forgiving parsing: `۴۰۵ ۹ ۲۶ ۷:۴۵`, short years, `-`/`/`/space separators, single digits, hour-only
- ✅ Inferred parts (expanded year, hour-only, defaulted time) must be
  **confirmed** before saving, exactly like the birthday picker
- ✅ Every form/bot response carries buttons (no dead-end messages)
- 🔶 Live re-check of the confirm → save round-trip

**Feedback history**

- ✅ User-reported case `۴۰۵ ۹ ۲۶ ۷:۴۵` — became a permanent regression test.
- ✅ "Mirror the birthday pattern" — date editing now copies its confirm/edit flow exactly.

## 4. Form builder (§5)

- ✅ Versioned forms: every edit appends an immutable version; submissions
  will reference the exact `versionId` they used
- ✅ Question types: short/long text, number, date, phone, yes/no,
  single/multi-choice, field-as-profile-field, static info, section headings
- ✅ Profile-field picker (multi-select, name always paired) as the single
  main entry in the question list; toggles auto-save; already-selected shown
- ✅ Reordering, Persian preview numbering, real intro/outro metadata
- ✅ Forms paginated (5/page)
- 🔶 Full builder pass post-redo (forms under events) — partially re-tested

**Feedback history**

- 🐛 Form-builder navigation broke users (stray `>` in callback regex) — fixed.
- ✅ "No standalone form creation" — forms live only under their event (0007);
  old `/myForms` surface removed from menus.
- ✅ "Show already-selected" in the picker; toggles auto-save (no Save button needed,
  legacy save button kept as fallback).
- ✅ "Real intro/outro metadata" instead of placeholder preview text.

## 5. Event builder (§6.1, §16.1 — creator side)

- ✅ Title-only creation → event home (forms + orgs + editors)
- ✅ Editors: title, description, location, start/end dates, registration
  window, duration (one-day / multi-day / recurring + whole-series vs
  per-session), capacity (fixed / unlimited), tags, support contact (`@` optional)
- ✅ Filled/empty emoji per editor (profile-grid language); current values shown on edit
- ✅ Clearing a field needs confirmation; deletions are double-confirmed
  (single-confirm for low-stakes deletes after feedback)
- ✅ Publish / unpublish / cancel (creator only)
- ✅ Active vs finished/archived split in "My events"
- 🔶 Re-check after the operator widening (co-organizers can edit/publish too)

**Feedback history**

- ✅ "Direct events page" — main menu goes straight to your events, no creation hub.
- ✅ "Publish-blocked way back" — publish failure shows what blocks and how to reach the fix.
- ✅ "No delete-my-data" button in normal flows; hard delete only via explicit request (§12).
- ✅ "Stay on dates page" after saving a date (no bounce back to event home).
- ✅ "Single-confirm deletes" for low-stakes clears; destructive cancel stays double-confirmed.
- ✅ "Emoji audit" — one emoji per heading (fixed, see §9).

## 6. Discovery (§6.4, participant side)

- ✅ Tag filter (OR semantics, ranked by match count then start time)
- ✅ Event detail view, support contact shown
- 🔶 FAQs shown on detail (new — needs live check, §7)
- 🔶 Registration entry still a dead end («ثبت‌نام در فاز بعد فعال می‌شود») — Phase 4

## 7. Organizations & publication approval (§16)

- ✅ Anyone creates an org (becomes its admin) from the event's orgs menu
- ✅ Approval inbox under «اطلاعات شخصی من» (approve/reject per organization)
- ✅ Multi-org rule: every associated org must approve; publish blocked until then
- ✅ Hide / restore moderation by org admins + representatives, with reason
- 🔶 **New (r1, untested): org members panel** — admins appoint/remove
  (last-admin guard); representatives see no members UI; org home gated to members
- 🔶 **New (r1, untested): event FAQs** (§15) — operator add/delete, participant display
- 🔶 **New (r1, untested): event co-organizers** (§16.6) — 0008 roster; operators
  can edit/publish/manage FAQs; cannot cancel; roster is creator-only

**Feedback history**

- ✅ "Organizations only at publish" — creation no longer forces an org.
- ✅ "Single-id callbacks" — double-UUID callbacks broke the 64-byte limit and
  produced "unknown command" taps; fixed.
- 🐛 Duplicate emoji in headings — 4 sites (forms menu, discovery empty, orgs
  empty, field-list empty); fixed 2026-12-11, awaiting live eyeball.

## 8. New this revision — implemented, awaiting live pass (🔶)

- 🔶 Registration wizard: every question type (choice by number to stay under
  64 bytes), profile reuse, draft save/resume, back/forward, summary, submit
- 🔶 Atomic submit (seat vs waitlist), review queue, conditional decisions,
  waitlist promote (manual), attendee proof on event detail
- 🔶 Eligibility (hard/priority) editor + submit-time gate
- 🔶 Payments: placement (none/before/after), amount/destination/instructions,
  receipt upload, verify/reject, refunds with shared rule + advance steps
- 🔶 Attendance marking list; event-cancel propagation + refund check; reschedule broadcast
- 🔶 Comm config: outcome notices (auto/ask), reminders (auto/ask/off), refund rule
- 🔶 Cron (`*/15`): 2h abandonment reminders with explicit due_at (suppressed
  on completion/closed), event reminders (ask-before-send), feedback prompts
- 🔶 Segment announcements (deduplicated), CSV export with reports, feedback wizard
- 🔶 Rep applications (apply → admin inbox → approve/reject), owner panel
  (create org + designate admin), admin "needs attention" inbox, social proof

## 9. Known gaps (still open)

- ✅ Bale adapter — live: token + secret configured, webhook registered via CI (§20); adapter code shipped earlier (client, linking, parity)
- ⬜ Platform-owner admin rescue beyond the owner panel (only via panel here)
- ⬜ Group/channel auto-posting (PLAN §13 — postponed by spec, manual links only)
- ⬜ Automated attendance verification (QR) — manual marking only (§18 partial)
- ⬜ Shared/global template library and sub-organization authority (§20.1 blocked)

## 10. Feedback log (append-only)

| Date | Area | What the user said / found | Outcome |
|---|---|---|---|
| 2026-12-10 | Identity | Existing users received no replies at all | `ensureUser` column-alias bug fixed + tests |
| 2026-12-10 | UX rule | Button taps shouldn't stack messages | Edit-in-place established as a rule |
| 2026-12-10 | Profile grid | Buttons duplicated on the edit grid | Grid rewrite + regression test |
| 2026-12-10 | UX | "Toast names field + value", "hint matches grid icons" | Applied |
| 2026-12-10 | Bale | Choice buttons broken by `style` | Bale serialization fix |
| 2026-12-10 | Forms | Navigation broken; picker needs auto-save + show selected | Fixed |
| 2026-12-10 | Forms | Don't want standalone forms; forms belong under events | 0007 attended, menus rewired |
| 2026-12-10 | Events | "Direct events page", "publish-blocked way back", "no delete-my-data", "emoji audit" | Applied |
| 2026-12-11 | Dates | `۴۰۵ ۹ ۲۶ ۷:۴۵` not parsed | Forgiving Jalali parser + tests |
| 2026-12-11 | Dates | "Mirror the birthday pattern", "every response carries buttons" | Applied |
| 2026-12-11 | Events | "Active/archived split", "stay on dates page", "single-confirm deletes" | Applied |
| 2026-12-11 | Phase | "Close Phase 3 gaps first" | Co-orgs, FAQs, org members shipped |
| 2026-12-11 | Emojis | Duplicate emojis still in places | 4 headings fixed; awaiting live verify |
| 2026-12-11 | Scope | "Complete all PLAN features first, feedback at the end" | Phases 4+5 built and pushed (0009, Cron, CSV, feedback, rep apps, inbox, recos); all 🔶 pending live pass |
