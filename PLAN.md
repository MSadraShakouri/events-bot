# University Activity & Registration Bot — Product Notes

_Last updated: 19 Azar 1405 (10 December 2026; revised after follow-up discussion)_

## 1. Product direction

Bot-first platform for discovering activities and managing registrations, combining:

1. Registration management for organizers.
2. University activity discovery for participants.
3. Event operations: applications, capacity, payments, communication, attendance, and follow-up.

Designed for Telegram and Bale bots, not as a website with a bot attached. Telegram first, Bale later. Shared business logic with platform-specific interaction adapters; do not force both platforms into the same lowest-common-denominator interface. Define graceful fallbacks for unsupported buttons, menus, deep links, and media.

All participant and organizer workflows stay inside bot conversations — do not build a Telegram Mini App or separate web admin panel.

Main menu: `Find an activity and register`, `Create an activity`, and `My personal information`. Creating an activity includes creating its attached registration form — do not put `Create a form` as a separate top-level action.

Everyday interface stays simple; advanced settings live behind menus within the relevant section. Respect platform limits (e.g., Telegram 64-byte callback data via short opaque tokens; 4096-char messages via pagination or concise summaries).

## 2. Core product principles

- Bot-first UX. Minimize keyboard typing; prefer inline buttons, predefined choices, menus, and compact wizards with clear progress, Back/Cancel/Save, previews, and summaries.
- Person-centric data. A participant has a persistent profile; registrations are associated with that person's internal user record.
- Low-friction onboarding. Platform UIDs are the initial identity mechanism; no separate conventional sign-up.
- Reuse known information. Once supplied, basic profile information is reused instead of asked again.
- Keep organizational authority simple. Separate authorization to publish under an organization's name from the creator's ownership and operation of their event.
- Save form progress continuously, including incomplete applications.
- Keep participant-facing messages considerate, especially when an application is not accepted.
- Automate routine registration, status updates, capacity, payment steps, reminders, and participant communications where rules are clear. Keep human attention for judgment calls, exceptions, and consequential decisions.

## 3. Identity and profile

- **Identity:** One person = one internal user record. Link one Telegram account (and later one Bale account) by platform UID using a one-time code. Users can relink, unlink, or recover their linked account if they change/lose access.
- **No upfront onboarding:** Do not ask users for profile fields at sign-up. Only ask when a form actually needs a field, or let users add/edit their info manually in "My personal information".
- **Profile fields (14):** first name, last name, gender, education level, field of study, university entry year, phone number, student number, national ID number, father's name, date of birth, dormitory residency, medical information, bank card number (for refunds).
- **Reuse:** Forms can include any of the 14 profile fields. If a field is already saved in the user's profile, reuse it without asking again. If it is missing, ask for it during the form and save it to the profile for future forms.
- **Profile vs. form-specific answers:** Only the 14 fields above are saved to the profile. All other questions/answers stay attached to that specific application only.
- **Access & privacy:**
  - Users cannot see other users' profiles.
  - The event creator and the event's co-organizers only see (and can export) the fields included in that event's form, never the rest of a user's profile.
- **Retention:** Keep data indefinitely unless the user asks for deletion.
- **Exports:** Event creators can export all fields included in their form.
- **Validation:** Basic format/regex validation for v1. Authoritative verification (confirming an ID actually belongs to the person) may be added later.

## 4. Main data concepts

Keep these concepts distinct at the product level:

- **Person/User:** persistent identity, linked messaging accounts, profile, preferences, and history.
- **Form:** questions, predefined fields, validation, conditional logic, and form configuration.
- **Event/Activity:** title, description, one or more associated organizations, tags, dates, duration, capacity, and event-specific settings. Organizational association identifies whose name the event is presented under; it does not transfer ownership or operational control.
- **Application/Registration:** the relationship between a person and a form/event, including answers, progress, review outcome, payment state, and registration state.
- **Communication:** reminders, announcements, event messages, and automated follow-ups.
- **Organization:** an entity whose name can be associated with content. It has one or more admins and zero or more representatives, authority to approve event publication under its name, and limited moderation authority. It does not automatically own or manage associated events. Whether an organization can contain sub-organizations/units, and how authority relates across that structure, remains open (see §20).

A registration form is attached to its event; standalone or shared live forms are not part of the initial scope. Templates provide copy-and-customize reuse. Revisit shared live forms only if a real workflow needs them.

## 5. Forms and form builder

### 5.1 Form creation

An event creator can build a form using:

- Predefined profile fields (any of the 14 fields in §3; auto-reused when already saved).
- Custom questions using the question types below (each markable required or optional).
- Own saved templates / past forms as copy-and-customize starting points (no shared live forms and no global template library in v1).

Question types (all in v1):

- Short text
- Long text
- Number
- Date
- Phone number
- Yes/no
- Single-choice
- Multiple-choice
- File upload (any platform file type — photo, document, video, audio; creator can restrict allowed types per question)
- Static information/instructions (display-only)
- Section headings (structural)

### 5.2 Form behavior

- Support conditional questions (for example, show a follow-up only when the participant answers "Yes").
- Allow administrators to preview the participant experience.
- Save every answer and every stage of progress, even if the participant leaves before submitting.
- A participant can resume an unfinished application.
- If a participant sends `/start` or returns after an interruption, detect an unfinished interaction and offer to continue or abandon the temporary flow and return to the main menu. Reconstruct the step from persisted state; saved answers and application progress survive independently of temporary UI state. Abandoning an interaction does not delete a submitted application or saved answers. Resume does not duplicate a completed operation.
- Store the form definition in a typed schema (question type, stable ID, required flag, choices, validation, conditional rules) and validate every answer server-side against that version.
- Preserve the exact form version used by each submitted application. Editing an event's form creates a new version for future applicants; never reinterpret old answers against a changed question set.

## 6. Events, tags, and discovery

### 6.1 Event information and organizational association

An event/activity can include:

- Title and description
- One or more associated organizations (association is required; association alone is not approval)
- Tags
- Start and end date/time
- Location or meeting point
- Duration pattern
- Capacity
- Registration opening and closing
- FAQs
- Announcement destinations
- Registration form
- Payment and approval workflow settings
- Support contact `@username` (who participants should message with questions about the event)

### 6.2 Tags and organizations

Tags describe what content is about; organizations identify whose name the content is associated with. They are separate concepts. Anyone can use any tags, regardless of organizational affiliation or authority. Examples: **Type:** visit, webinar, course; **Category:** educational, cultural, recreational, etc. An organization is not a tag dimension. Participants may later choose tags they are interested in, to improve activity discovery and recommendations.

### 6.3 Duration patterns

Support:

- One-day event
- Multi-day event
- Limited recurring event (for example, every Thursday for four sessions)

For a recurring event, the creator chooses per event whether registration covers the whole series or lets participants select individual sessions. Attendance tracking is optional; if tracked per session, the series view simply counts attended sessions.

If an event's schedule is more complicated than the available patterns, the participant or organizer can contact the organizer and explain what needs to be added.

### 6.4 Search and ranking

- Participants can search/filter by tags.
- Tag matching uses OR semantics by default: an event matching any selected tag can appear.
- Results are then ranked by relevance rather than requiring every selected tag to match.
- Similar-event suggestions are useful when an event is full.

### 6.5 Recommendations

Use available participation and event data to make useful recommendations.

Example: "12 of the 40 people who attended the event you went to also registered for this activity."

Recommendations may use:

- Shared tags and interests.
- Past participation.
- Similar participant activity patterns.
- Event availability and eligibility.

Avoid exposing individual participants' private registration details to other participants. Aggregate or otherwise appropriately limit social-proof information.

## 7. Eligibility, priority, and selection

When creating a form/event, an administrator can define:

- **Hard filters:** only people meeting a condition can apply (for example, only Industrial Engineering students).
- **Priorities:** some applicants are preferred but others may still apply (for example, priority for Industrial Engineering students).
- Other eligibility or ranking criteria.

Examples:

- Only entry year 1405.
- Priority for earlier-year students.
- Only a particular field of study.
- Priority for a particular field of study.

Keep the simple/common controls visible and put more advanced criteria behind the event's settings menu.

## 8. Registration workflow and statuses

The workflow is configurable per event. Possible stages include:

- Discovered
- Started
- In progress
- Submitted
- Under review
- Approved
- Not selected
- Waitlisted
- Payment pending
- Payment receipt submitted
- Payment verified
- Confirmed
- Cancelled
- Attended
- No-show

Not every event uses every stage.

Keep separate dimensions where appropriate:

- Application/review status
- Payment status
- Registration/confirmation status
- Attendance status

### 8.1 Payment placement is configurable

Payment is a flexible step in the workflow. Possible configurations:

- No payment (the default).
- Payment before acceptance/review.
- Payment after acceptance but before final confirmation.
- Other explicitly configured placement where needed.

The administrator chooses the payment step when configuring the event.

### 8.2 Acceptance and rejection messaging

- Make the difference between preliminary application and final registration clear.
- Rejection messages are considerate and non-hostile.
- Participant rejection allows the participant to revise/resubmit the same application.

### 8.3 Application uniqueness

A participant has only one application per event, enforced atomically with a unique constraint. Resuming or correcting answers continues that application; it does not create a second one. Supporting multiple applications for the same event may be added later. A participant may resume a withdrawn application using the same record. If their current workflow state has an ordered queue, they return at the end of that queue — for example, the review queue or, if waitlisted, the waitlist.

**Terminology distinction:** abandoning an unsubmitted draft is different from withdrawing a submitted application before a decision, which is different from cancelling an accepted/confirmed registration. Withdrawal removes the applicant from review; cancellation may release a seat and trigger payment/refund or waitlist effects. Cancellation after an accepted/confirmed place releases the seat immediately. A participant who later wants back in may rejoin the applicable queue at its end; they do not regain their former place. Refund eligibility is handled separately from releasing that seat.

### 8.4 Event-level cancellation

Cancelling an event is different from a participant withdrawing or cancelling their own registration. Only the event creator may cancel or delete the event; co-organizers and organization admins/representatives cannot. When an event is cancelled, mark the event-level state as cancelled and preserve each person's application and payment history rather than recording the cancellation as if the participant initiated it. The notice audience is everyone with a submitted application or later status (including waitlisted, accepted, confirmed, or paid participants), excluding incomplete drafts. Run the same shared refund-eligibility check once for each affected payment; do not maintain a separate event-cancellation refund check. Rescheduling is a separate action: update the event date/time, notify participants, and preserve their applications unless they opt out. Pending applications are cancelled and seats are released.

## 9. Payment, receipts, and refunds

### 9.1 Payment verification

Payment is an external/manual transfer followed by participant-submitted proof/receipt and organizer verification (no online payment gateway).

If payment is required:

- The participant submits proof of payment through the bot for manual verification.
- The exact artifact is not a product-level decision. A simple receipt image with an optional transaction reference is a reasonable implementation default; do not require both without a concrete need.
- If proof is missing, unreadable, or does not match, the appropriate event operator handles that payment case individually (for example, requesting corrected proof or marking it unverified); this response is not an event-wide setting.
- After an operator records a verification outcome, participant-facing outcome notices are an event-level communication preference. Configure this in the event's communication/category settings after core setup; if unset when the first outcome is ready, ask the creator then rather than lengthening setup or sending without authorization. Include an option to ask for each notice.
- Payment verification is separate from application acceptance.
- The workflow determines whether payment happens before or after acceptance.

### 9.2 Refunds

- A refund is considered only as a consequence of a participant cancellation or event-level cancellation; there is no separate, unrelated refund-request flow in the current direction.
- Use one shared refund-eligibility rule/check whenever a cancellation occurs. It reads the event's configured rule (for example, no refund, refund only if a condition such as a participant-count threshold is met, or refund generally available); do not implement parallel checks for participant cancellations versus event cancellations.
- If a refund is applicable, collect or confirm the participant's bank card number (or reuse it from their profile) and restrict it to whoever handles refund processing for that event.
- Track refund processing states after the shared eligibility check (for example, pending, processing, completed), without treating the refund as an independent participant-initiated request.
## 10. Capacity and waiting lists

Capacity is configurable per event. Capacity checks and seat reservations must be atomic so simultaneous registrations never exceed capacity.

Possible capacity modes:

- No capacity limit.
- Fixed capacity.
- Increase capacity.
- Change capacity.

When full, allow the participant to complete a waiting-list application/reservation rather than simply blocking them.

When a place becomes available, inform the creator first in a bot DM and ask what to do. Do not add waitlist policy questions to core event setup. If the creator wants a repeatable rule, help set it in context for future cases, with an option to ask every time. Recipient-selection choices are: FIFO, FIFO filtered by event criteria (such as field of study, entry year, or gender), or manual selection by the creator. A waitlist-offer response window (sometimes called offer expiry) is optional, not a default deadline: ask the creator to set a rule only if needed for the case or future similar cases. No duration, post-window action, or automatic progression is assumed unless the creator sets a rule. Do not choose or message a participant contrary to the creator's direction. If nobody is waiting, inform the creator and ask before any broader invitation or announcement.

## 11. Group registration

Group registration is out of scope for now; revisit only if a concrete event requires it.

## 12. Messaging, reminders, and announcements

Messaging defaults: application-received and payment-proof-received acknowledgements are always sent (receipt only, not acceptance/verification). Routine event reminders and payment-review outcome notices are event-level preferences set after core setup; if unset when first needed, ask the creator then. Keep core event setup short and simple.

**Deletion:** normal bot workflows use reversible archive/hide and preserve history. Hard deletion happens only if a user requests deletion of their data (§3).

### 12.1 Participant audience segments

Administrators can message people based on application progress/status, including:

- People who started.
- People who left the form incomplete.
- People who submitted.
- People awaiting review.
- People approved.
- People confirmed.
- People waitlisted.
- People cancelled.
- People who attended.

Segments can overlap and can also be combined with profile/form filters (for example, Industrial Engineering students on the waitlist). A campaign deduplicates recipients by default so nobody receives duplicate copies.

### 12.2 Event reminders

For routine factual reminders about an event (such as date, time, or location), the creator may set a preference in the event's communication/category settings after the short core event setup. If no preference is set when the first reminder becomes due, ask then before sending; allow a choice for this reminder only, future similar reminders for the event, or asking the creator each time. Do not send until authorized under the selected policy. This decision concerns event reminders, not abandoned-form reminders.

### 12.3 Abandonment reminders are platform-level behavior

Abandoned-form reminders are a platform-level behavior, not an event-admin setting.

- Send **one reminder 2 hours** after the participant stops filling out a form, pointing back to their unfinished application.
- Store `due_at` explicitly for a scheduled job to dispatch.
- Suppress/stop immediately if the application is completed, withdrawn, cancelled, or the event closes.

### 12.4 Announcements

- Direct announcements go through the bot to participants, using the event's communication preference.
- Automatic posting to an associated channel is postponed along with §13.

### 12.5 Other automated messages

Automated message types:

- Registration received.
- Application approved or not selected.
- Payment instructions and verification result.
- Capacity/waitlist updates.
- Event reminders and logistical changes.
- Cancellation/refund updates.
- Post-event feedback request.
- Post-event request for photos/videos.

For each workflow, use the event's communication preference where set; otherwise use the defaults above.

## 13. Telegram/Bale groups and channels

- Automatic group/channel connection, invitations, and access management are postponed for later.
- For now, organizers can simply include a group/channel link in the event description or an announcement/confirmation message.

## 14. Post-event follow-up and feedback

After an event:

- The bot can ask participants to submit photos/videos for sharing with others.
- Media can be forwarded to a designated group or channel, with attribution such as "shared by [participant]". Forwarding to an existing group/channel may be simpler than storing all submitted media inside the platform.
- Send a feedback form after the event.
- Feedback can ask about overall experience, organization, suggestions, and willingness to participate again.
- Feedback forms can use reusable templates.

## 15. FAQs

- Events can have a small, manageable FAQ section.
- Support reusable FAQ templates for administrators.
- Event-specific questions and answers can be added as needed.
- Show the event's support contact `@username` so participants know who to message directly with questions (the bot itself does not run an organizer Q&A chat).

## 16. Administration and authority

Keep two layers distinct. **Formal organizational authority** is the admin/representative model below: it governs organizational legitimacy, event-publication approval, and limited moderation. **Event operations** (reviewing applications, verifying payments/refunds, marking attendance, messaging, exporting) are handled by the event creator and any **co-organizers** they add to that event. Being an organization admin or representative alone never grants operational access to someone else's event.

### 16.1 Authority rules

Every account is a normal user by default. Authority is scoped to an organization and adds capabilities; it does not replace normal-user capabilities. A person may create and manage their own events and forms, represent one or more organizations, and admin another. Anyone may create content and associate it with an organization without being affiliated with that organization. Association does not equal endorsement.

**Organization admin:** An org has one or more admins. Admins can approve or reject requests to publish events under the organization's name, appoint and remove representatives, appoint and remove other admins, and perform limited organizational moderation, including hiding associated content. There is no single head; any admin can act. If an org has no admins left, the platform owner reassigns an admin.

**Representative:** A representative retains normal-user capabilities. Representatives can approve or reject requests to publish events under the organization's name and perform limited organizational moderation, including hiding associated content. They cannot edit, take over, or manage another creator's event. Admins can remove representatives.

**Platform owner:** The platform owner can create organizations, designate/approve org admins, and remove admins. The platform owner does not get general organization administration, cannot manage representatives, and cannot edit or take over organization-associated content or creator operations.

**Creator:** The creator remains responsible for and controls their own event and attached form, including configuration, registration questions, application workflow, capacity, payment rules, communications, registrations, payments, and attendance. The creator may add or remove co-organizers for that event; this does not transfer ownership (only the creator can cancel/delete the event or remove themselves) and grants no organization-wide authority. Organizational approval authorizes publication under the organization's name; it does not transfer management control or grant organizational authorities event-operation permissions.

### 16.2 Authority onboarding

A person claiming to represent an organization applies through the bot; the platform owner reviews and designates the first admin. Once an org has an admin, a person applies in the bot to become a representative and the application goes to an admin for manual approval or rejection. Admins invite representatives via the bot. Reuse profile information already available; an application is not proof of authority.

The application collects (reusing profile fields where available): applicant name and phone number, target organization, claimed position/role in the org, and reason. No separate post-approval onboarding form is needed. An application is not proof of authority.

Admins can add or remove other admins and representatives through the admin panel. If an org has no admins left, the platform owner reassigns an admin.

### 16.3 Event publication approval and moderation

Publication of an event under an organization's name requires initial approval by any admin or representative of that organization. An event may be associated with multiple organizations; each must approve before the event is published under any of their names. While approvals are pending, the creator may continue editing the event. An organization's approval remains valid for its association even if the creator later edits the event, including while another associated organization is still reviewing; approval is not tied to an immutable content version. If an organization rejects publication, the creator may either revise the event and resubmit it to that organization, or remove that organization association. Other organizations' existing approvals remain valid. Removing the last associated organization does not make the event publishable; it must still have at least one approved organization association. If the creator is also an admin or representative of an associated organization, they may approve publication under that organization's name. An unapproved association remains pending and is not presented as authorized or published under the organization's name.

Once initially approved, later edits do not require re-approval or notifications to organization admins. Published event information is public, so organizational authorities do not need a separate privileged browsing role. Representatives and admins may hide associated content if it becomes inappropriate, entering a short reason. Hiding removes the event from public discovery across the platform and DMs the creator with the reason, without deleting the event or transferring management. The creator cannot unhide it unilaterally, but can click "Request restore" (which DMs the organization's admins and representatives); any admin or representative may restore it anytime (including without waiting for a request). They may not edit or take over the event.

### 16.4 Admin-panel experience

A person may hold several capabilities at once — for example, creator of an event, representative of one organization, and admin of another. The admin interface does not force them to choose one global role or present duplicate records/actions for each role.

Working UI direction (adjust as needed once tested in practice):

- One admin home with an actionable "needs attention" inbox (for example, representative applications, publication requests, and moderation items).
- Work grouped by organization and by their own/co-organized events, without duplicating the same work item because of overlapping capabilities.
- Each item shows the relevant capacity (for example, "Creator," "Representative," or "Admin") and which actions that capacity allows.
- Participant-facing navigation separate from admin mode, with contextual actions on the relevant organization/event/form.
- Operational work as a task queue: each item shows its event and status. The creator and all co-organizers for that event are eligible to act on items, and the system records whoever handles it.

The creator may self-approve when they are an admin or representative of the associated organization, as specified in §16.3.

### 16.5 Administrative decisions and audit history

Consequential administrative actions support clear confirmation workflows. Where useful, reviewers may prepare decisions in a batch, inspect a summary, and confirm before execution.

Keep an append-only or otherwise tamper-evident history for meaningful administrative actions. Record who acted, when, the affected object, and relevant decisions or before/after values. Keep current effective state separate from the historical record. Corrections and reversals are new linked actions, not erasures.

### 16.6 Event co-organizers

- Event creators can add or remove co-organizers for a specific event.
- Co-organizers have full operational access for that event (reviewing applications, verifying payments/refunds, marking attendance, sending announcements/messages, exporting CSV), except they cannot cancel/delete the event or remove the creator.
- Multiple co-organizers may work on the same event. Whoever acts on a work item (such as reviewing an application or verifying a receipt) is recorded as its actor in the same transaction (conditional transition from current state — if two act simultaneously, one wins and the other sees the updated status).
- Being an event co-organizer grants no organization-wide authority. Organization-wide executive roles are out of scope for now.
## 17. Exports and reporting

- Event creators can export their own registration/application data as CSV. Exports include all fields that were in their form.
- Useful reports may include application counts, completion rates, payment states, capacity, waiting-list counts, attendance, and feedback summaries.

## 18. Verification and attendance

Full attendance verification is not a first priority. Organizer marks attendance manually. QR-based or automated verification can be considered later.

## 19. Misc

- **Target & users:** Kharazmi University only (no plan to generalize to other universities). Initial student organizations: Basij, then the Islamic Association.
- **Project & deployment:** Individual project, public GitHub repository, MIT license, deployed via GitHub Actions (or equivalent).
- **Technical baseline:** Ignore duplicate webhook updates using `(platform, update_id)`. Keep business logic independent of chat UI via platform adapters.

## 20. Open questions

1. **BLOCKED — external consultation required:** Can organizations contain sub-organizations/units (umbrella orgs with internal groups), and how does authority/approval work?
2. **Telegram vs. Bale parity (deferred until Bale):** Which exact fallbacks apply when Bale support is added after Telegram?
