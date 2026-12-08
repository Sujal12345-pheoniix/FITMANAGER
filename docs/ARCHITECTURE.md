# FitManager — Architecture Assessment (Phase 0)

Status: **Draft for approval** · Date: 2026-12-07

---

## 1. Repository audit

| Item | Finding |
|---|---|
| Existing code | **None.** `FITMANAGER/` is empty: no source, no config, no git history. This is a greenfield build, so no existing code needs preserving. |
| Version control | Not a git repository. |
| Node.js | v20.18.0 (npm 10.8.2). Meets Next.js 15 / Prisma 6 minimums (≥ 18.18). |
| pnpm / yarn | Not set up (Corepack would download on first use). → Use **npm workspaces**. |
| Docker | CLI v29.9 + Compose v5.7 installed, but **the daemon is not running**. |
| PostgreSQL / Redis | Not installed locally. → Run them through Docker Compose, or use hosted dev instances. |
| Python | Not installed (not needed). |

**Phase 1 update:** development uses a Neon Postgres database (`DATABASE_URL` pooled, `DIRECT_URL` direct for migrations). Docker Compose provides the local Postgres for the automated tests (`fitmanager_test`), plus Redis and Mailpit.

**Node version constraint:** Node 20 reached end of life in April 2026, and several current releases (Vite 7, Vitest 4+, Prisma 7, ESLint 10, Tailwind ≥ 4.3) need Node ≥ 20.19. Until the machine is upgraded, the repo pins TypeScript 5.9, Vitest 3 / Vite 6, Prisma 6, ESLint 9, Next.js 15.5 and Tailwind 4.2. **Upgrade to Node 24 LTS before Phase 8**, then lift these pins. Production images will use Node 24.

**Conclusion:** we take the preferred stack from the brief as-is. There is no legacy to adapt to. The only environment blocker is a running database. Start Docker Desktop, or provide hosted Postgres and Redis URLs.

---

## 2. Architecture decisions

Each decision is recorded with its reason so later phases don't re-litigate it.

### ADR-01 Modular monolith in an npm-workspaces monorepo

```
fitmanager/
├─ apps/
│  ├─ api/            Express + TypeScript REST API, Prisma, BullMQ workers
│  │  ├─ prisma/      schema.prisma, migrations/, seed.ts
│  │  └─ src/
│  │     ├─ core/     config, logger, errors, http, auth, tenancy context, audit
│  │     ├─ modules/  auth, tenants, branches, users, members, plans,
│  │     │            subscriptions, payments, attendance, trainers, expenses,
│  │     │            notifications, reports, platform (super admin)
│  │     │            └─ each: *.routes.ts, *.service.ts, *.repo.ts, *.schema.ts, *.test.ts
│  │     ├─ jobs/     queues, schedulers, processors
│  │     ├─ integrations/ razorpay, whatsapp, sms, email, push, storage
│  │     ├─ server.ts (HTTP entry)
│  │     └─ worker.ts (queue worker entry — same codebase, separate process)
│  └─ web/            Next.js 15 App Router, Tailwind, shadcn/ui, TanStack Query
│     └─ src/app/
│        ├─ (auth)/   login, invite, reset
│        ├─ (gym)/    owner + staff console
│        ├─ (member)/ member PWA
│        └─ (platform)/ super admin
├─ packages/
│  └─ shared/         Zod schemas, DTO types, permission matrix, date + money
│                     helpers — the single source of truth for both apps
├─ e2e/               Playwright
├─ docker-compose.yml postgres:16, redis:7
└─ docs/
```

*Why:* one deployable API plus one web app is what one team can operate. Module boundaries (service + repo per module, no cross-module DB access except through services) keep a later split possible. The API and the worker share code but run as separate processes, so a burst of reminders never slows the HTTP path.

### ADR-02 Shared domain logic in `packages/shared`

Date math, the money helpers, status derivation, permissions and Zod validation live in one package that both apps import. That way the frontend and backend show the same **daysLeft**, the same status and the same validation errors. This was an explicit requirement.

### ADR-03 Multi-tenancy: shared schema, `tenantId` on every tenant-owned row

- Every tenant-owned table has `tenantId` (FK, indexed, leading column of composite indexes).
- The tenant is **derived only from the authenticated session**. A client-sent `tenantId` is never read.
- Request context goes in `AsyncLocalStorage` as `{ userId, tenantId, role, branchIds }`.
- Data access goes through a **tenant-scoped Prisma client extension**. It injects `where: { tenantId }` on reads, updates and deletes and sets `tenantId` on creates. Raw queries are allowed only in the `reports` repo, which must take `tenantId` as a parameter.
- Branch scope: staff carry `branchIds`. Services filter by branch unless the role is `OWNER`.
- Child rows also carry `tenantId`, with composite FKs where practical, e.g. `(tenantId, memberId) → Member(tenantId, id)`. A row then cannot point at another tenant's parent, even if the app has a bug.
- **Defense in depth (Phase 8):** Postgres Row-Level Security with `SET LOCAL app.tenant_id`.
- Cross-tenant tests are a required part of every module's test suite.

### ADR-04 Authentication: server-side sessions in httpOnly cookies

- Passwords are hashed with **argon2id**.
- An opaque random session token goes in an `httpOnly; Secure; SameSite=Lax` cookie. Only its SHA-256 hash is stored in the `Session` table, which gives instant revocation, logout-everywhere and suspension of a whole tenant.
- The browser reaches the API on the **same origin**: Next.js rewrites `/api/*` to the Express service. That avoids third-party-cookie and CORS problems when the web app is on Vercel and the API on Render. CORS stays an explicit allowlist anyway.
- CSRF: `SameSite=Lax` plus a double-submit CSRF token on every state-changing request.
- Login is rate-limited and locks out progressively. Password reset and invite tokens are single-use, hashed and expiring.
- Member login: staff send an invite (email or WhatsApp link) and the member sets a password. Phone OTP comes later, once an SMS provider is configured (it needs DLT in India).

### ADR-05 Authorization: code-defined permissions, role-mapped

- Permissions are string constants in `shared`, e.g. `members.read`, `payments.record`, `payments.refund`, `finance.view`, `plans.manage`, `attendance.override`.
- System roles: `SUPER_ADMIN` (platform), `OWNER`, `MANAGER`, `RECEPTIONIST`, `TRAINER`, `MEMBER`.
- Each route declares its required permission with `requirePermission('payments.refund')`. Services check it again for sensitive operations.
- Financial aggregates (`finance.view`) belong to OWNER and MANAGER only. A RECEPTIONIST sees only the day's collection they recorded.
- Custom per-tenant roles are deferred to Phase 7. The schema leaves room: role is a string referencing a role table seeded with the system roles.

### ADR-06 Calendar-date semantics (the core business rule)

| Rule | Decision |
|---|---|
| Storage | `startDate` / `endDate` are Postgres `DATE` (no time, no timezone). Transported as `YYYY-MM-DD` strings. |
| Gym timezone | IANA zone on `Tenant` (default `Asia/Kolkata`), overridable per `Branch`. |
| "Today" | `todayIn(tz)` → `YYYY-MM-DD` of the current instant in the gym's zone. This is the only place the clock is read, and it is injectable for tests. |
| Validity | **The end date is inclusive.** A membership is valid from 00:00 on `startDate` through 23:59:59 on `endDate`, gym local time. |
| daysLeft | `daysLeft = diffCalendarDays(endDate, today)`. 0 = "Expires today", negative = expired N days ago. Pure integer date arithmetic, so DST and 24-hour drift cannot affect it. |
| Duration | Plan has `durationValue` + `durationUnit` (`DAY` / `WEEK` / `MONTH` / `YEAR`). `endDate = anniversary(startDate, n) − 1 day`. When the anniversary day doesn't exist (e.g. 31 Jan + 1 month), it **rolls forward to the 1st of the next month**, so the member never loses days: 31 Jan → ends 28 Feb (29 Feb in a leap year), and the next period starts 1 Mar. Renewals chain with `next start = end + 1`, with no gaps and no overlaps. |
| Leap years | Handled by calendar arithmetic. Unit tests cover Feb 29 starts, Dec→Jan rollover and 31st-of-month starts. |
| Timestamps | Events (payments, check-ins, audit) are `timestamptz` (UTC) and rendered in the gym's zone. |

Implementation: `packages/shared/src/date.ts`. It is dependency-free: calendar maths on UTC epoch-day numbers, and `Intl.DateTimeFormat` to find "today" in a zone. No other code calls `new Date()` for business dates.

### ADR-07 Subscription model and status derivation

- **Subscriptions are immutable periods.** A renewal creates a new row with `previousSubscriptionId` and never edits an older one.
- The price is a snapshot: `planNameSnapshot`, `durationSnapshot`, `listPrice`, `registrationFee`, `discount`, `taxAmount`, `finalAmount` are copied at sale time. Later plan edits never change history.
- A **stored lifecycle state** holds only events that people make happen: `SCHEDULED | ACTIVE | FROZEN | CANCELLED`.
- **Derived display status** (computed in `shared`, never stored): `UPCOMING | ACTIVE | EXPIRING_SOON (≤7d) | EXPIRES_TODAY | EXPIRED | FROZEN | CANCELLED`, plus a payment flag `PAID | PARTIAL | UNPAID`.
- Member status is derived from the member's current subscription plus the member-level flags `suspended` and `archived`. No cron job has to flip statuses for the UI to be correct.
- **Renewal start date** = `max(today, currentEnd + 1)`. Renewing early stacks the new period; renewing late starts today. The user can override this, with the override audited.
- **No overlapping periods per member:** a Postgres exclusion constraint (`btree_gist`) on `daterange(startDate, endDate, '[]')` for non-cancelled rows. This is enforced by the database.
- **Duplicate-click protection:** every write endpoint that creates money or subscription records accepts an `Idempotency-Key` header, with a unique `(tenantId, key)` in an `IdempotencyKey` table.
- A freeze is a `SubscriptionAdjustment` row (`FREEZE`, `EXTENSION`, `CANCELLATION`) with a reason, the actor and the date delta. `effectiveEndDate` = original end + the sum of the extensions, and it is the value used everywhere.

**As built (Phase 2).** The design above was simplified in places:
- Stored state is only `ACTIVE | CANCELLED`, plus a freeze window (`frozenFrom`, `frozenUntil`). "Upcoming" and "frozen" are derived from the dates, so nothing has to flip them.
- Member status, in precedence order: `SUSPENDED → NO_MEMBERSHIP → CANCELLED → FROZEN → EXPIRED → PENDING_PAYMENT → UPCOMING → EXPIRING_SOON (tenant setting, default 7 days) → ACTIVE`. It is taken from the member's *current* subscription: the live one covering today, otherwise the latest by start date. The member list computes this in SQL (`LATERAL` join) so it can filter and paginate. `pickCurrent` + `deriveMemberStatus` compute it in TypeScript for a single member, and an integration test asserts that the two agree.
- The exclusion constraint covers `daterange(startDate, effectiveEndDate, '[]')` where `state <> 'CANCELLED'`. A database violation is mapped to `409 SUBSCRIPTION_OVERLAP`.
- Freezing or extending moves the end date. Any later queued memberships are shifted by the same number of days, in an order that never violates the constraint mid-update (latest first when moving forward, earliest first when moving back).
- Selling the same plan to the same member within 2 minutes returns `409 POSSIBLE_DUPLICATE_SALE` unless the request says `confirmDuplicate`. This guards against double-clicks across two devices, which an idempotency key cannot catch.
- **Idempotency:** `POST` routes that create money or membership records accept `Idempotency-Key`. The handler takes a transaction-scoped advisory lock on the key and looks for a stored response: the same body and user get a replay (`Idempotent-Replayed: true`), a different body or user gets `422 IDEMPOTENCY_KEY_REUSED`. The work and the stored key commit in the same transaction, so a key exists only after a success, and a failed attempt can be retried with the same key.
- Dashboard "active members" counts members whose membership runs today (paid or not, frozen or not). That is the same set as the Memberships "Active" filter it links to.

### ADR-08 Money and the ledger

- DB type `Decimal(12,2)`. In code, all arithmetic uses `Prisma.Decimal` (decimal.js). Amounts cross the API as **strings**. Never `number`, never floats.
- Currency is per tenant (default `INR`).
- **The ledger is the source of truth.** `LedgerEntry` rows are append-only (`CHARGE | PAYMENT | REFUND | REVERSAL | ADJUSTMENT`). No updates or deletes: the app enforces it, and a DB trigger is added in Phase 8.
- A `Payment` is one receipt event (method, reference, receipt number, `recordedBy`) and produces a `PAYMENT` ledger entry tied to a subscription. A refund is a separate `Refund` record with its own entry. Payments are never edited; a correction is a `REVERSAL`.
- `Subscription.amountPaid` / `amountDue` are **cached aggregates**, updated in the same DB transaction as the ledger write. A nightly reconciliation job checks cache = Σ ledger and alerts on drift.
- Receipt numbers are a per-tenant gap-free sequence (`ReceiptCounter` row locked `FOR UPDATE`), e.g. `FM-2026-000123`.
- Reports keep **cash collected** (Σ PAYMENT − REFUND by payment date), **recognized revenue** (subscription value spread across its days) and **receivables** (Σ outstanding) separate.

**As built (Phase 2).**
- Ledger entry types are `CHARGE (+)`, `PAYMENT (−)`, `REFUND (+)` and `WAIVER (−)`, all stored as positive amounts with the sign implied by the type. The ledger is **append-only from day one**: the trigger `LedgerEntry_append_only` rejects `UPDATE` and `DELETE`.
- Subscription balance invariant: `amountDue = finalAmount − amountPaid − amountWaived ≥ 0`, enforced by a `CHECK` constraint. A payment updates the subscription with a conditional `updateMany … WHERE amountDue >= amount`, so two concurrent payments cannot overdraw it; the loser gets `409`.
- **Refund** = money handed back for a *cancelled* membership. It writes `REFUND` + `WAIVER`, so the refunded part is not owed again. **Reversal** = a payment recorded by mistake. It must cover the whole remaining amount, writes `REFUND` and reopens the balance. Both are `Refund` rows, and the payment status becomes `PARTIALLY_REFUNDED | REFUNDED | REVERSED`.
- Cancelling can write off the outstanding balance (`WAIVER`).
- Receipt and member numbers come from per-tenant counters, incremented with `UPDATE "Tenant" … RETURNING` inside the sale transaction. That makes them gap-free and race-safe: `{receiptPrefix}-000001`, `M00001`.
- Raw SQL is not covered by the `tenantDb` extension. Every raw query filters on `tenantId` explicitly.

### ADR-09 Online payments (Razorpay)

- The server creates a Razorpay **Order**. The client checkout returns `payment_id`, `order_id` and `signature`, which the server verifies by HMAC. Even so, the payment is only marked **captured** when a **webhook** arrives.
- Webhooks: the raw body is HMAC-SHA256-verified with `RAZORPAY_WEBHOOK_SECRET`, then stored in `WebhookEvent` with a unique `(provider, eventId)`. Duplicates are acknowledged and ignored. Processing goes through the queue.
- A dev-only `SimulatedGateway` is enabled only when `NODE_ENV !== 'production'` and `PAYMENTS_SIMULATED=true`. It refuses to boot in production.

### ADR-10 Reminder engine

```
[scheduler: repeatable job every 15 min]
   → for tenants whose local time ≥ their send-hour and whose run for today is not done:
       enqueue  plan-reminders(tenantId, localDate)
[plan-reminders]
   → evaluate enabled NotificationRules (offsets −7,−3,−1,0,+1,+3,+7, payment-due…)
   → select matching subscriptions/members (respecting consent and opt-out)
   → INSERT Notification rows with a UNIQUE dedupeKey
       (tenantId, ruleId, subscriptionId, channel, targetDate)  ON CONFLICT DO NOTHING
   → enqueue  deliver(notificationId) per inserted row
[deliver]  (per-channel BullMQ queue with a rate limiter)
   → render template → provider.send() → status QUEUED → SENT
   → provider delivery webhooks → DELIVERED / READ / FAILED
   → retries: exponential backoff, max 5, then FAILED (manual retry from the UI)
```

- Statuses: `PENDING | QUEUED | SENT | DELIVERED | READ | FAILED | SKIPPED | SIMULATED`. **`SIMULATED` is what dev providers return, so nothing claims a delivery that did not happen.**
- Provider interface: `send(message) → { providerMessageId, acceptedAt }`. Channel adapters:
  - Email: SMTP / Resend
  - SMS: MSG91, which needs a **DLT-registered** template in India
  - WhatsApp: Meta Cloud API, with Gupshup / Interakt as alternatives. Proactive messages must be **approved templates**; free-form text is allowed only inside the 24-hour service window.
  - Push: Web Push with VAPID
  - In-app: a DB row
- Consent: `Member.communicationPrefs` (per channel opt-in, plus a `STOP` opt-out timestamp). Transactional receipts and marketing/retention are separate categories.

**As built (Phase 3).** The design above was simplified in places:
- **Processes.** The API enqueues; a separate worker (`src/worker.ts`, `npm run dev:worker` / `start:worker`) runs three BullMQ queues: `fm-delivery` (concurrency 10), `fm-scheduler` (repeatable `reminders` every 15 min and `sweep` every minute) and `fm-imports` (concurrency 1). Without `REDIS_URL` the API still works; messages wait in the outbox and the sweeper sends them once a worker runs.
- **Outbox.** Every message is a `Notification` row first, with a unique `(tenantId, dedupeKey)` and `createManyAndReturn … skipDuplicates`. Keys: `welcome:{member}:{rule}`, `payment:{payment}:{rule}`, `rule:{rule}:sub:{sub}:end:{date}` (expiry; a freeze moves the date, so the reminder is due again), `rule:{rule}:sub:{sub}` (payment due), `rule:{rule}:member:{member}:{year}` (birthday), `manual:{batch}:{member}`. Event messages (welcome, receipt) are written **inside** the sale transaction and queued **after commit**, so a rolled-back sale never sends; an error building them is logged and never undoes the sale.
- **Claiming.** A delivery job claims the row with `lockedUntil` (2 min), so two workers cannot send the same message. The sweeper re-queues rows left `PENDING`/`QUEUED` with an expired claim.
- **Statuses.** `PENDING` (in the outbox) → `QUEUED` (claimed) → `SENT` (the provider accepted it) → `DELIVERED`/`READ` (WhatsApp receipts). `FAILED` after 5 attempts with exponential backoff from 30 s, or at once for a permanent error. `SKIPPED` always carries a reason (opted out, no email, no value for `{{days_left}}`, channel not set up…). `SIMULATED` only when `MESSAGING_SIMULATE=true` and the real provider is not configured; the API and worker refuse to start in production with it set.
- **Reminders.** One run per gym per local day after `reminderHour`, claimed by a `ReminderRun(tenantId, localDate)` row; a failed run or one stuck for 30 min may be taken over. Gyms without an enabled scheduled automation are not claimed, so a rule created in the afternoon still runs that day. Expiry reminders skip members who already renewed (another live membership ending later).
- **Consent.** Per-channel `emailOptOutAt` / `smsOptOutAt` / `whatsappOptOutAt` and `marketingOptIn` (required for `MARKETING`) on `Member`, checked when the row is written **and again just before sending**. A WhatsApp `STOP` reply opts the number out at every gym that messaged it.
- **Email** is sent as the gym (`"{gym name}" <EMAIL_FROM address>`) with `Reply-To` set to the gym's contact email.
- **Webhooks.** `/webhooks/whatsapp` is mounted before the JSON parser and verifies `X-Hub-Signature-256` over the raw body with `WHATSAPP_APP_SECRET` (503 when unset). Events are deduplicated in `WebhookEvent`; statuses only move forward (a late `FAILED` after `DELIVERED` is ignored).
- **Templates** use `{{variable}}` placeholders from a fixed list; a template is checked against the triggers of the rules that use it (no `{{receipt_no}}` in an expiry reminder). SMS/WhatsApp templates carry the provider template ID (DLT / Meta approved).
- **CSV import.** The browser pre-checks the file with the same parser as the server (`readMemberImport` in `@fitmanager/shared`). The server stores the CSV on an `ImportJob`, the worker validates every row, creates the valid ones in batches (one counter update + `createMany`, falling back to row-by-row on a conflict), writes a per-row problem report and then clears the CSV. Phones already registered are reported, not overwritten.

### ADR-11 Attendance

- `CheckIn(tenantId, branchId, memberId, checkInAt, checkOutAt?, method, recordedBy, overrideReason?)`.
- **One open check-in per member:** a partial unique index on `(memberId) WHERE checkOutAt IS NULL`.
- Eligibility is checked server-side: the member's effective subscription covers today, it isn't frozen or cancelled, the member isn't suspended, and the plan allows the branch. An override needs `attendance.override` and writes an audit log entry.
- QR: the member card holds a **signed, rotating token** (HMAC of memberId + time window), not the raw member ID. The staff scanner or kiosk posts it to the server.
- Open check-ins are auto-closed after N hours (tenant setting) by a job.

**As built (Phase 4).**
- **Check-in cards are printed, signed and reissuable, not rotating (yet).** The QR holds `FMC1.<memberId>.<version>.<signature>`: an HMAC-SHA256 (truncated to 132 bits) over gym, member and `Member.cardVersion`, keyed by `CARD_SECRET` (required in production; derived from `SESSION_SECRET` in development). Reissuing a card, with a reason that goes to the audit log, bumps the version, so a lost or shared card stops working at once. A static card suits gyms without a member app; the rotating code arrives with the Phase 5 member app and uses the same scanner and endpoint. The desk scans with the device camera (jsQR in the browser) or with a USB scanner typing into the search box.
- **Eligibility** is one function (`eligibilityOf` in the attendance service) used by the desk search, the member page and the check-in itself, so what staff see is what the server enforces. An unpaid balance is shown but never blocks entry.
- **Constraints.** A partial unique index allows one open visit per member (two desks checking in at once: one wins, the other gets `ALREADY_CHECKED_IN`). CHECK constraints keep check-out after check-in, a check-out source on every closed visit, and a non-blank override reason.
- **Auto check-out.** The worker's `close-visits` job (every 5 minutes) closes visits older than the gym's `autoCheckoutHours` (1–24, default 4) at the end of the window, not at the time the job happens to run, with source `AUTO`.
- **Reporting dates.** Each visit stores its `localDate` in the gym's timezone at check-in, so daily counts and the weekday × hour heatmap never shift with the server's clock.

### ADR-12 Files and images

Uploads go to S3-compatible storage (Cloudinary or R2) through **presigned uploads**. The server validates MIME type and size, strips EXIF, and serves through the CDN. Images are never stored in Postgres. In development, storage is a local folder behind the same interface.

**As built (Phase 4).** Expense bills are the first uploads. The browser sends the raw bytes (`application/octet-stream`, up to 5 MB, 5 files per expense) to the API instead of a presigned URL, because the server must inspect and clean every file before storing it: the type is decided from the file's leading bytes (JPEG, PNG or PDF only; the browser's claimed type is ignored), and JPEG APP1/APP13/comment segments and PNG text/EXIF chunks are removed, so photo location data never reaches storage. Files go through a `Storage` interface; the only driver so far writes to a git-ignored local folder (`STORAGE_DIR`), which **is not suitable for production** (lost on redeploy, single server). The S3-compatible driver is a Phase 8 item. Files are served through the API, after the permission check, with `X-Content-Type-Options: nosniff`, a sandboxing CSP and a cleaned file name.

### Trainers and pay (Phase 4)

- A `Trainer` is a profile, optionally linked to a staff login (role `TRAINER`). The linked trainer can log sessions for their own clients only.
- **Pay = monthly salary + a per-session rate**, chosen over commission for the first version. The rate is copied onto each session when it is logged, so a later rate change never rewrites past sessions. Only completed sessions count.
- **A payout is an expense.** Recording a month's pay creates one `TrainerPayout` and one `Expense` in the built-in "Trainer pay" category in the same transaction, and marks the counted sessions paid (they are then locked). A partial unique index allows one live payout per trainer and month; the endpoint takes an idempotency key. Voiding the payout voids its expense and frees the sessions; the expense itself cannot be edited or voided on its own.
- Pay figures (salary, rates, statements) need `finance.view` as well as trainer access. Without it the API hides them and keeps the stored values on update.

### Member app (Phase 5)

- **Same web app, own area.** Members sign in on the same login page with role `MEMBER`, whose only permission is `portal.self`. They land on `/me` (an installable PWA: manifest, icons, service worker for push), and the staff layout sends any member back there. The API serves them from `/api/v1/me/*` only; every handler starts from `portalContext`, which finds the member through the session's user ID, so no member ID is ever taken from the request. Receipts reuse the staff receipt query with the member's ID forced and internal fields (notes, who recorded it) blanked.
- **Login.** Staff invite a member from their page (`members.write`): a 7-day, one-use link by email, also shown to copy. The member sets a password; the login email is the member's email at invite time. Staff can turn app access off (signs the member out everywhere) or back on, with a reason that goes to the audit log.
- **Rotating check-in code.** The app shows `FMA1.<memberId>.<cardVersion>.<window>.<signature>`, signed with the same key as printed cards, for a 30-second window; the desk accepts the current and the two previous windows. Reissuing the card voids app codes too. The desk scanner and endpoint are unchanged; an old code gets `CODE_EXPIRED`.
- **Renewal requests, no online payment.** A member asks for an active plan at their home branch (one open request at a time, enforced by a partial unique index). Requests wait in the staff **Requests** queue; selling the membership there passes `renewalRequestId` to the normal sale endpoint, which closes the request in the same transaction. Declining needs a reason. Either way the member gets an app message.
- **Support.** Members open tickets (at most 10 open) and reply; staff with `support.manage` reply and resolve. A member reply reopens a resolved ticket. Members see the gym's name on staff replies, not the staff member's.
- **App inbox and push.** App messages use the existing messaging pipeline with a new `APP` channel: the `Notification` row is the inbox item and `readAt` marks it read. When the gym has VAPID keys, the worker also sends web push to the member's devices (at most 10 subscriptions; an endpoint moves to whoever registers it last; gone endpoints are deleted). Without keys the inbox still works. Members choose which channels the gym may use in their settings.

### ADR-13 Observability and operations

- Structured JSON logs (pino) with request ID and tenant ID. Passwords, tokens, card data and full phone numbers are redacted.
- Error tracking: Sentry, enabled when `SENTRY_DSN` is set. Health endpoints: `/health/live`, `/health/ready` (checks the DB and Redis).
- `AuditLog(tenantId, actorId, action, entity, entityId, before, after, ip, at)` for every sensitive change: payments, refunds, subscription changes, overrides, role changes, deletes.
- Backups: managed Postgres point-in-time recovery, plus a nightly `pg_dump` to object storage. The restore drill is documented in Phase 8.

### ADR-14 Testing stack

| Layer | Tool |
|---|---|
| Unit (shared date/money/status/permissions, services) | Vitest |
| API integration (real Postgres + Redis) | Vitest + Supertest against Docker Compose services; isolated DB per test run, migrations applied |
| Security (cross-tenant, privilege escalation, webhook forgery/replay) | Same integration harness, dedicated suites |
| E2E | Playwright against seeded data |
| Static | `tsc --noEmit` strict, ESLint, Prettier; CI runs all of the above |

---

## 3. Core data model (Phase 1–2 scope)

All primary keys are UUID v7 (time-ordered, index-friendly). Every table has `createdAt` and `updatedAt`. Tenant tables have `tenantId`. Soft delete (`deletedAt`) is used only where history must survive (Member, Plan, Trainer, User).

| Entity | Key fields | Key constraints |
|---|---|---|
| **Tenant** | name, slug, status (`PENDING/ACTIVE/SUSPENDED/DEACTIVATED`), timezone, currency, platformPlanId, limits | unique slug |
| **Branch** | tenantId, name, address, phone, timezone? | unique (tenantId, name) |
| **User** | email, phone, passwordHash, name, status, platformRole? | unique email (citext) |
| **TenantMembership** | userId, tenantId, role, branchIds[] | unique (userId, tenantId) |
| **Session** | userId, tenantId?, tokenHash, expiresAt, ip, userAgent, revokedAt | unique tokenHash |
| **Member** | tenantId, memberCode (`GYM-000123`), fullName, phone, email, dob, gender, address, emergencyContact, photoUrl, homeBranchId, trainerId, userId?, notes, suspendedAt, archivedAt, communicationPrefs | unique (tenantId, memberCode); unique (tenantId, phone) among non-archived rows; trigram index on name for search |
| **MembershipPlan** | tenantId, name, description, durationValue, durationUnit, price, registrationFee, taxRate, taxInclusive, discountable, freezePolicy (maxDays, maxTimes), branchIds[], accessRules, isActive | unique (tenantId, name) among active plans |
| **Subscription** | tenantId, memberId, planId, branchId, previousSubscriptionId, startDate, endDate, effectiveEndDate, state, the snapshot fields, finalAmount, amountPaid, amountDue, soldBy | exclusion constraint against overlaps per member; index (tenantId, effectiveEndDate) |
| **SubscriptionAdjustment** | subscriptionId, type, days, fromDate, toDate, reason, actorId | — |
| **Payment** | tenantId, memberId, subscriptionId, amount, method, reference, receiptNo, paidAt, recordedBy, gatewayOrderId?, status | unique (tenantId, receiptNo); unique (gateway, gatewayPaymentId) |
| **Refund** | paymentId, amount, reason, method, actorId | — |
| **LedgerEntry** | tenantId, memberId, subscriptionId, type, amount (signed), paymentId?, refundId?, at | append-only |
| **IdempotencyKey** | tenantId, key, requestHash, responseSnapshot, expiresAt | unique (tenantId, key) |
| **WebhookEvent** | provider, eventId, payload, signatureValid, processedAt | unique (provider, eventId) |
| **CheckIn** | see ADR-11 | partial unique open check-in |
| **Trainer** (+ TrainerShift, TrainerAssignment, TrainingSession, TrainerPayout) | tenantId, userId?, name, phone, specializations[], homeBranchId, monthlySalary, sessionRate | one open assignment per member; one live payout per trainer and month; overlapping shifts refused |
| **Expense** (+ ExpenseCategory, ExpenseAttachment) | tenantId, branchId, categoryId, amount, expenseDate, vendor, method, reference, notes, voidedAt/voidReason, recordedBy | index (tenantId, expenseDate); amount > 0; void needs a reason; category names unique per gym |
| **NotificationTemplate / NotificationRule / Notification** | see ADR-10 | unique dedupeKey |
| **AuditLog** | see ADR-13 | index (tenantId, at) |
| **PlatformPlan / TenantUsage** | Phase 7 | — |

---

## 4. Cross-functional review: risks and mitigations

| Discipline | Risk | Mitigation |
|---|---|---|
| Product | The scope (8 phases) is very large, and partially built modules erode trust | Strict Definition of Done per module; ship a usable vertical slice (Phase 2) before going wide |
| Architecture | Logic duplicated between web and API diverges, e.g. a different daysLeft | `packages/shared` is the only implementation (ADR-02) |
| Database | Overlapping or duplicate subscriptions and check-ins caused by races | DB-level exclusion and partial unique constraints, not only app checks |
| SaaS / Security | Cross-tenant leakage through a forgotten `where` | Scoped Prisma extension, composite FKs, mandatory isolation tests, RLS in Phase 8 |
| Payments | Marking payments paid from client callbacks; double webhook processing | Webhook-only capture, signature check, unique event IDs (ADR-09) |
| Notifications | Indian SMS needs DLT; WhatsApp needs Meta-approved templates and a business verification that takes days | Adapter interface + `SIMULATED` status; real sending is flagged as credential-dependent; the owner starts DLT/WABA registration early |
| Notifications | Duplicate reminders after worker retries or restarts | Unique `dedupeKey` on insert + BullMQ jobId = notificationId |
| Date handling | Off-by-one at expiry, timezone drift | Calendar `DATE` + inclusive end + single `todayIn(tz)` (ADR-06); exhaustive unit tests |
| Finance | Mixing up cash, revenue and receivables in reports | Three distinct metrics, labeled in the UI (ADR-08) |
| Privacy | Phone numbers and DOB exposed to trainers or members | Field-level response shaping per role; PII redacted in logs |
| Performance | Dashboard aggregates slow down past 10k members | Composite indexes on (tenantId, date); a materialized daily stats table later if measurements show the need |
| Accessibility | Dashboards that rely on color only | Status badges carry text and icons; WCAG 2.2 AA contrast; keyboard-navigable tables and dialogs |
| DevOps | No running DB locally right now | Docker Compose (needs Docker Desktop started) or hosted Postgres/Redis URLs in `.env` |
| QA | "Test files that test nothing" | Coverage gates on `shared` and the services; integration tests hit a real DB, not mocks |

---

## 5. Credential-dependent integrations

| Integration | Env vars | Dev/test behavior |
|---|---|---|
| Razorpay | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | `SimulatedGateway` (non-prod only) |
| WhatsApp (Meta Cloud API) | `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET` | Console provider → `SIMULATED` |
| SMS (MSG91) | `MSG91_AUTH_KEY`, `MSG91_SENDER_ID`, DLT template IDs | Console provider → `SIMULATED` |
| Email | `SMTP_URL` or `RESEND_API_KEY`, `EMAIL_FROM` | Mailpit container (real SMTP capture) |
| Web Push | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Generated dev keys |
| Storage | `STORAGE_*` / `CLOUDINARY_URL` | Local disk adapter |
| Monitoring | `SENTRY_DSN` | Disabled |

None of these values are committed. `.env.example` documents them, and the config loader validates them with Zod at boot.
