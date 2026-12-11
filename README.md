# events-bot

Kharazmi University activity discovery & registration bot — Telegram first
(@KhuEventsBot), hosted on Cloudflare Workers + D1. Persian (fa-IR) UI.

Product spec: **[PLAN.md](./PLAN.md)** (the single source of truth — §1–§20).

## Status: Phase 4–5 ✅ built 2026-12-11 (all PLAN features implemented; awaiting live test pass)

- Webhook Working at `POST /webhook/telegram`, secret-verified, deduplicated
  by `(platform, update_id)` (PLAN §19).
- `/start` → Persian welcome + main menu:
  `پیدا کردن فعالیت و ثبت‌نام` · `ساخت فعالیت` · `اطلاعات شخصی من`
  (feature buttons reply "coming soon" until Phase 1+ — no dead ends).
- Person-centric identity: first contact find-or-creates the internal user +
  linked Telegram account + empty profile (PLAN §3, no sign-up form).
- D1 schema v1: `users`, `platform_accounts`, `profiles` (14 fields),
  `processed_updates`, `flow_sessions` (resumable workflows, PLAN §5.2).
- Architecture: `src/core` is platform-agnostic; `src/platforms/telegram`
  is the adapter (PLAN §19) — Bale later is a new adapter, not a rewrite.

## Layout

```
src/
  worker.ts                  # fetch entry: /health, /webhook/telegram
  env.ts                     # Worker bindings/secrets
  core/handlers.ts           # routing decisions (no Telegram API shapes)
  core/types.ts              # platform-agnostic domain types
  db/users.ts                # find-or-create user, claimUpdate dedup
  platforms/telegram/        # client, update types, Persian strings
migrations/0001_init.sql     # D1 schema
test/worker.test.ts          # vitest: health, secret, dedup, /start
.github/workflows/deploy.yml # CI: test → migrate → deploy → set webhook
```

## Local development

Wrangler/workerd **does not run on Android/Termux** (Unsupported platform),
so local dev/deploy run in GitHub Actions (Ubuntu). You can still run:

```bash
npm install
npm run typecheck && npm test
```

## Deploy (one-time setup, needs you)

1. ~~**Create the D1 database**~~ ✅ done via Cloudflare MCP:
   `events-bot-db` (`e6887855-4b29-4498-8cf7-39fb0e328d2e`, WEUR),
   schema from `migrations/0001_init.sql` applied, id in `wrangler.jsonc`.
2. **GitHub repo secrets** (Settings → Secrets → Actions):
   `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`
   (`a8225aa519be466a8154ce55eced4e79`, already set),
   `TELEGRAM_BOT_TOKEN` (from @BotFather for @KhuEventsBot — never commit it),
   `TELEGRAM_WEBHOOK_SECRET` (already set, generated random).
   > The Cloudflare MCP session is OAuth and **cannot create API tokens**
   > (`/user/tokens` → 403, "No OAuth scope covers this endpoint"), so
   > `CLOUDFLARE_API_TOKEN` must be created once in the dashboard
   > (Workers template: Edit Cloudflare Workers + D1 Edit).
3. **Push to `main`** — Actions run tests, apply D1 migrations, deploy the
   Worker, set `TELEGRAM_BOT_TOKEN`/`TELEGRAM_WEBHOOK_SECRET` as Worker
   secrets, and call `setWebhook` with the secret token header.
4. Open @KhuEventsBot in Telegram and send `/start`.

## Roadmap (from PLAN.md)

| Phase | Scope |
|---|---|
| 0 ✅ | Skeleton: webhook, dedup, /start, menu, D1 identity/profile |
| 1 | Telegram account linking/recovery + 14-field profile editing (§3) |
| 2 | Form builder + form versions (§5) |
| 3 ✅ | Events, tags, discovery, organizations & publication approval (§6, §16) — **UI done**: events-only create hub, title-only event creation, forms live under their event (0007: one form ↔ one event, many forms per event), orgs optional until publish (choose-or-create in the event's orgs menu, inbox under «اطلاعات شخصی من»); **gaps closed (0008)**: event co-organizers (§16.6, operators except cancel/roster), FAQ management + participant display (§15), org member appoint/remove by admins with last-admin guard (§16.1) |
| 4 ✅ | Registration workflow, capacity/waitlist, payments/refunds (§7–§10) — **built** (0009): fill wizard w/ draft+resume, atomic seat reservation, review queue, waitlist promote, eligibility hard/priority, manual receipts + verification, shared refund rule, attendance marking |
| 5 ✅ | Messaging/reminders/announcements (Cron `*/15`), CSV export + reports, feedback wizard (§12, §14, §17) — **built**: comm config (outcome/reminder prefs, payment & refund settings), deduped segment announcements, abandonment 2h reminders, feedback prompts, social proof (§6.5), rep applications + owner panel + admin inbox (§16.2, §16.4) |
| — | Bale adapter (§20) — code wired; needs a real Bale bot token + webhook (see Deploy) |
| 5 | Messaging/reminders/announcements, exports, feedback (§12, §14, §17) |
| — | Bale adapter (§20 open question) |

## Bale adapter (live)

- Secrets already configured: `BALE_BOT_TOKEN` + `BALE_WEBHOOK_SECRET`
  (GitHub repo secrets; CI re-registers the webhook on every deploy).
- Verified 2026-12-11: `POST /webhook/bale` (no secret path) → `403`
  "forbidden", which only occurs when both secrets are set (unconfigured
  workers return `500`). The webhook URL is
  `https://events-bot.sadra-shakouri.workers.dev/webhook/bale/<secret>`.
- Fallbacks: Bale uses plain text (no rich HTML), choice buttons omit
  `style`, and `answerCallbackQuery` failures never propagate (spec §2/§4,
  tested in phase1.test.ts).

## License

MIT — see [LICENSE](./LICENSE).

## Bugfix 2026-12-10: existing users got no replies

`ensureUser` selected `u.id` but read `existing.user_id` → `undefined` for
any already-registered user. Phase 0 ignored the return value, so it was
invisible; Phase 1 used the id for `getFlow`/`getProfile`, so `/start` and
the info button threw in D1 (`bind undefined`) and sent nothing, while
find/create buttons (no id use) kept working. Fixed with `u.id AS user_id`,
plus regression tests (double `ensureUser`, existing-user `/start` + info
callback) and a try/catch in the webhook so errors ack 200 + log instead
of retrying.

## UI/UX rule (2026-12-10): edit-in-place

A button tap **edits the bot message it came from** (new text + new
keyboard, same `message_id`) instead of stacking new messages. A new
message is sent **only** in reply to a user-sent message. Implemented via
`editOrSend` in `src/worker.ts` (falls back to `sendMessage` if the edit
fails; "message is not modified" is swallowed). Profile view is now a
single panel (summary + keyboard) instead of two messages. Regression
tests assert callbacks use `editMessageText` and never `sendMessage`,
and user messages do the opposite.

## Bugfix 2026-12-10 #2: duplicate field-grid buttons

The edit-profile grid pushed on every even index, rendering the previous
pair twice. Rewritten to push only completed pairs; regression test
asserts 14 unique `pf:` buttons + back row.

## Phase 1 (live 2026-12-10 via MCP deploy, CI pending on push)

- 14-field profile (§3): Persian step wizard — view via 📋/👤, edit one
  field at a time (choice buttons for gender/level/dorm, validated
  free-text for name, field, entry year, phone 09…, student no., national
  id, father name, birthdate, medical info, 16-digit bank card with
  normalization + masked display `•••• xxxx`). State persists in
  `flow_sessions` so `/start` never loses an edit.
- Account linking/recovery: `/linkme` (or اتصال حساب دیگر) issues a
  one-time 6-char code (10-min TTL, SHA-256 hash only in `link_codes`);
  `/link CODE` or `/start CODE` from a new account binds it to the same
  person, replacing their old account on that platform and removing the
  empty placeholder. Single-use enforced.
- `/unlink` disconnects the Telegram account (user + profile retained);
  `/delete` wipes user/profile/accounts/codes/flows.
- Tests: 17 total (4 Phase 0 + 13 Phase 1) — field validation, flow
  round-trip, link consume/single-use/wrong-code, unlink/delete.

## Live status (2026-12-10, via Cloudflare MCP)

- D1 `events-bot-db` created + migrated via MCP (`e6887855-4b29-4498-8cf7-39fb0e328d2e`).
- Worker `events-bot` deployed via MCP at
  **https://events-bot.sadra-shakouri.workers.dev** — `/health` verified.
- Worker secrets set via MCP: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`.
- Telegram webhook set (via local HTTP proxy `127.0.0.1:8080`, since
  `api.telegram.org` hangs direct from Termux in Iran):
  `getWebhookInfo` shows the workers.dev URL, `allowed_updates: message, callback_query`.
- GitHub secrets set: `TELEGRAM_BOT_TOKEN` (from clipboard via
  `termux-clipboard-get`, file deleted + clipboard cleared after use),
  `TELEGRAM_WEBHOOK_SECRET` (generated), `CLOUDFLARE_ACCOUNT_ID`.
- **CI deploys ✅:** `CLOUDFLARE_API_TOKEN` added as repo secret
  (from clipboard). First run failed with D1 `7403` (token missing D1 Edit);
  after adding **D1 → Edit** (+ Workers Scripts → Edit) to the token,
  the workflow succeeded end-to-end: tests → `d1 migrations apply`
  (tracked in `d1_migrations`) → `wrangler deploy` → worker secrets →
  `setWebhook`. Run: https://github.com/MSadraShakouri/events-bot/actions/runs/48665601433
- Next: send `/start` to @KhuEventsBot and verify a row appears in D1
  (`users` / `platform_accounts` / `processed_updates`).
