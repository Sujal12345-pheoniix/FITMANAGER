# FitManager — Implementation Roadmap & Checklist

Companion to [ARCHITECTURE.md](ARCHITECTURE.md). Each phase ends with a report covering: what was built, files, DB changes, APIs, tests run, passes and failures, known issues, and what comes next.

**Definition of Done (every feature):** UI + API + DB persistence + Zod validation + permission check + error/loading/empty states + responsive + tests passing + linked to related modules. No fake buttons, no placeholder metrics, no simulated success in production.

Legend: `[ ]` todo · `[~]` in progress · `[x]` done and verified

---

## Phase 0 — Audit & architecture ✅
- [x] Repository audit (empty greenfield; Node 20.18; Docker daemon not running)
- [x] Architecture decisions (ADR-01 … ADR-14)
- [x] Data model draft, risk review, integration/credential map
- [ ] **Approval of this plan** (see open decisions below)

## Phase 1 — Foundation ✅ (2026-12-07)
- [x] Monorepo: npm workspaces, strict TS, ESLint 9, Prettier, Vitest, `.env.example` files, `docker-compose.yml` (Postgres 16, Redis 7, Mailpit)
- [x] `packages/shared`: calendar-date module, money (decimal.js + charge/tax calculation), permission matrix, derived subscription/payment/member status, Zod schemas, API DTO types — 80 unit tests
- [x] Prisma schema + `init` migration (Tenant, Branch, User, TenantMembership, MembershipBranch, Session, AuthToken, AuditLog) with composite tenant FKs; applied to Neon; idempotent dev seed
- [x] API core: Zod config, pino with redaction, error envelope with field errors, request IDs, helmet, CORS allowlist, rate limits, Origin check + session-bound CSRF tokens, `tenantDb` scoped client, `requirePermission`, audit helper, `/health/live` + `/health/ready`
- [x] Auth: login/logout/session, argon2id, server-side sessions (hashed tokens, sliding + absolute expiry), lockout after 5 failures, forgot/reset password, change password, staff invites with single-use tokens
- [x] Gym settings, branches (create/edit/deactivate, branch-scoped visibility), team (invite, resend, edit role/branches, disable/enable), audit log (paginated, filterable)
- [x] Web: Next.js 15 App Router, Tailwind 4 design tokens (graphite/emerald), app shell (sidebar, mobile drawer, branch selector, profile menu), auth pages, invite acceptance, dashboard (setup overview), settings/branches/team/audit/account pages, loading/empty/error/no-access states
- [x] Tests: 44 API integration tests on a real Postgres (auth, sessions, CSRF/origin, reset, invites, permissions, branch scoping, cross-tenant isolation, composite-FK enforcement)
- Moved to Phase 2: `IdempotencyKey` (first needed by payment/renewal endpoints)

**Deliverable met:** owners and staff sign in, manage branches and staff; every request is tenant-scoped and every sensitive change is audited.

### Phase 1 known issues / follow-ups
- Node 20.18 is end-of-life → upgrade to Node 24 LTS, then lift the version pins (see ARCHITECTURE §1).
- One login cannot belong to several gyms yet (invite returns `EMAIL_IN_USE`). Gym switching is planned with Phase 7.
- CSP allows `'unsafe-inline'` scripts (Next.js hydration). Move to nonce-based CSP in Phase 8.
- Rate limiting uses in-memory stores (per process). Move to the Redis store when Redis arrives in Phase 3.
- The Neon database currently holds the demo seed data. Use a separate Neon branch/database for production.
- No E2E (Playwright) suite yet. It starts in Phase 2, with the first full business flow.

## Phase 2 — Core gym operations (the vertical slice) ✅ (2026-12-07)
- [x] Membership plans: create, full edit, duplicate (created inactive), activate/deactivate, branch availability, registration fee, tax rate (inclusive/exclusive), discount allowed, freeze policy (max times / max days); live count of running memberships per plan
- [x] Members: register with an optional first membership and payment in **one transaction**, edit, profile with tabs (memberships, payments, profile; attendance tab stays hidden until Phase 4), suspend/lift, archive (refused while a membership is live or money is owed) and restore, search by name/phone/member ID, status/plan filters, sort, CSV export (formula-injection safe, audited)
- [x] Subscriptions: price snapshot, derived status, renewal (early renewals queue after the current end, late ones start today, start date can be overridden within limits), freeze/unfreeze/extend/cancel with adjustments, reasons and audit, overlap exclusion constraint, later queued memberships shift when one is frozen or extended, expiry filters (today / 3 / 7 / 15 / 30 days / expired, not renewed / pending payment), one-click renew, duplicate-sale guard (2 minutes)
- [x] Payments: full, partial and instalment payments; conditional balance update (no overpayment under concurrency); append-only ledger; per-gym receipt numbers; printable receipt (Print / Save as PDF); refunds (cancelled memberships, written off) and reversals (reopen the balance); payments list with date range, method filter and totals (received / refunded / net)
- [x] Idempotency keys on every money or membership write; a replay returns the stored response
- [x] Owner dashboard: collected, unpaid balances, active / expiring / expired members, new members, renewal rate, 6-month collections and registrations charts, members by plan, and lists (expiring today, upcoming renewals, overdue, recent payments, recent registrations). Every figure is read from the database. Money is hidden from roles without `finance.view`.
- [x] Tests: 26 billing integration tests (sale, renewal chaining, late renewal, payments, overpayment race, refunds/reversals, freeze/extend/cancel, overlap, idempotent replay and key reuse, status SQL ≡ TypeScript, archive guards, branch scoping, cross-tenant isolation, receipts, dashboard KPIs) + date helper unit tests. Totals: 90 shared + 70 API, all passing.
- [x] Verified in the browser against Neon: register + part payment → receipt → pay balance → renew (queued) → freeze (renewal shifts) → filters → reversal → dashboard; receptionist view; 375 px mobile layout
- [ ] Playwright happy path: not started. It needs the Playwright browser download (~150 MB), which waits for your go-ahead.

**Deliverable met:** a gym can register members, sell memberships, collect payments and track expiry end to end.

### Phase 2 known issues / follow-ups
- **Latency from the database region.** Neon runs in `us-east-2`; from here each query is a ~250 ms round trip, so a sale with payment takes 10–18 s in local development. With the API and the database in the same region this falls to well under a second. Choose the same region for both when deploying (e.g. AWS `ap-south-1` for an Indian audience). Reducing round trips (Prisma `relationJoins`, a lighter session lookup) is a Phase 8 item.
- PDF receipts come from the browser's print-to-PDF. Server-generated PDFs (for e-mail/WhatsApp attachments) arrive with Phase 3 messaging.
- CSV member import is scheduled for Phase 3 (queued, with a validation report).
- "Today" uses the gym's timezone; the per-branch timezone override is not yet used.
- The dashboard bundle is 141 kB (Recharts). Lazy-load the charts if it becomes a problem.
- The ledger has an append-only trigger, but no nightly reconciliation job (cached balances vs. Σ ledger) yet. That arrives with the worker in Phase 3.
- The browser checks wrote demo records (members M00001–M00003, receipts IT-000001–000003) to the Neon development database.
- Dependency audit: existing advisories in transitive dev/runtime packages (nodemailer, postcss via Next, vitest/tinypool). Review in Phase 8, or earlier once fixed upstream.

## Phase 3 — Automation ✅ (2026-12-07)
- [x] Redis + BullMQ worker process (`npm run dev:worker`): delivery, scheduler (reminders every 15 min, outbox sweep every minute) and import queues; graceful shutdown; the API keeps working without Redis (messages wait in the outbox)
- [x] Templates: email / SMS / WhatsApp, transactional or promotion, `{{variable}}` placeholders with an insert picker, live preview with sample or real member values, problems shown before saving, 7 recommended templates in one click, provider template ID for SMS (DLT) and WhatsApp (Meta)
- [x] Automations (rules): welcome, payment receipt, expiry (before / on / after, in days), balance due (days after start), birthday; enable/disable; templates filtered by what the trigger can fill in
- [x] Dedupe-keyed outbox, written inside the sale transaction and queued after commit; claim lock, sweeper, 5 retries with exponential backoff
- [x] Channels: real SMTP email (sent as the gym, replies to the gym), MSG91 SMS and WhatsApp Cloud API adapters, `SIMULATED` dev providers that never claim delivery
- [x] Consent: per-channel opt-out and promotions opt-in on the member page and registration form, re-checked before sending, WhatsApp `STOP` handling
- [x] Delivery log: filters (date range, status, channel, search), status totals, per-message history, retry for failed messages; member Messages tab
- [x] Manual send: to one member or to everyone in a membership filter (e.g. pending payment), template or one-off email, preview with skip reasons before sending, idempotent
- [x] WhatsApp delivery/read webhook with signature check and dedupe
- [x] CSV member import: queued, day-first dates, header aliases, browser pre-check, per-row validation report, duplicate phones (in file and already registered)
- [x] Tests: 17 messaging integration tests (templates/rules, event messages, delivery, claim race, retry, permanent failure, consent, reminders, manual send, webhooks, import) + CSV parser unit tests. Totals: 110 shared + 87 API, all passing.
- [x] Verified in the browser and Mailpit: recommended templates, registration → welcome + receipt emails, one-off email, bulk "balance due" (1 sent, 3 skipped with reason), CSV import with report, settings, 375 px mobile layout

### Phase 3 known issues / follow-ups
- **Neon latency** again: registration with a payment and two event messages takes ~15–20 s locally, so the interactive transaction timeout was raised to 45 s. Co-locating the API and the database (Phase 8) fixes this properly.
- SMS delivery receipts (MSG91 webhook) are not implemented; SMS stops at `SENT`.
- Push and in-app notifications arrive with the member app in Phase 5.
- The rate limiter still uses in-memory stores; move it to Redis in Phase 8.
- Server-generated PDF receipts (as attachments) and the nightly ledger reconciliation job are not done yet (Phase 6 / Phase 8).
- CSV import creates member profiles only; memberships are sold afterwards from each member's page so every payment gets a receipt. Imported members get no welcome message.
- An automation that has already sent messages can be turned off but not deleted (its history stays linked).
- Real SMS/WhatsApp sending needs your MSG91 DLT registration and Meta business verification; until then those channels show "Simulated" in development and "Not set up" in production.
- The browser checks wrote demo data to the Neon development database (members M00004–M00007, a few emails in the log).

## Phase 4 — Daily operations ✅ (2026-12-07)
- [x] Check-in desk (`/check-in`): desk branch picker (remembered per user), search by name / phone / member ID with eligibility on every result, camera QR scan (jsQR) and USB-scanner input, check-in, check-out, success banner with any balance due, live "Inside now" list
- [x] Eligibility enforced on the server (membership covers today, not frozen/cancelled/suspended, plan sold at the branch); managers can let a member in with a written reason (`attendance.override`), recorded on the visit and in the audit log
- [x] One open visit per member (partial unique index); auto check-out after the gym's `autoCheckoutHours` (worker job every 5 min, closed at the end of the window); setting in Gym settings
- [x] Printable check-in cards: signed QR (`FMC1…`), credit-card print size, reissue with a reason (old card stops working) — chosen over a rotating code until the Phase 5 member app
- [x] Attendance page: visits, members who came, inside now, busiest hour, daily and by-hour charts, weekday × hour heatmap (with hover readout and a screen-reader table), visit log with filters; member Attendance tab and check-in button on the member page
- [x] Trainers: profiles (optionally linked to a staff login), specializations, home branch, activate/deactivate (refused while they have clients), client assignments (one trainer per member at a time), weekly schedule with overlap checks, session log (scheduled / completed / cancelled / no-show; a linked trainer logs only their own)
- [x] Trainer pay: monthly salary + per-session rate (rate copied onto each session), monthly statement, payout with bonus/deduction and reason, idempotent, booked as a "Trainer pay" expense, paid sessions locked, void (frees the sessions and voids the expense); pay hidden without `finance.view`
- [x] Expenses: categories (8 starters, add / rename / hide; built-in "Trainer pay" locked), record / edit (audited) / void with reason, totals and by-category split, filters, bill attachments (JPEG/PNG/PDF by file signature, 5 MB, 5 per expense, photo metadata removed, served with a sandboxing CSP)
- [x] Staff detail page (`/settings/team/[id]`): this month's work under that login (members, memberships, payments, amount collected, check-ins), recent audit activity, sessions count, "Sign out everywhere"
- [x] Dashboard: check-ins today, inside now, expenses, collected − expenses
- [x] Navigation: Check-in first under Front desk; new Operations section (Attendance, Trainers, Expenses)
- [x] Tests: 21 operations integration tests (check-in and eligibility, override audit, concurrent check-in, branch scoping, desk search without full phone numbers, auto check-out, stats, cards incl. forged/foreign/replaced, trainers, schedules, assignments, own-sessions rule, payouts incl. idempotent replay and void, expenses, categories, uploads and metadata stripping, staff page and sign-out) + shared unit tests. Totals: 126 shared + 108 API, all passing.
- [x] Verified in the browser against Neon: desk search → check-in with balance banner → override → check-out; attendance charts and heatmap; card page and typed card token; trainer create (linked login) → assign → log session → pay statement → payout with deduction → "View expense"; expense with bill upload → void → categories; staff page; gym setting validation; dashboard tiles; 375 px mobile layout

### Phase 4 known issues / follow-ups
- **Uploads are stored on local disk** (`STORAGE_DIR`). Fine for development, not for production (lost on redeploy). An S3-compatible driver behind the existing `Storage` interface is a Phase 8 item.
- Camera scanning could not be tested in the browser pane (no camera access there); typed and USB-scanner card tokens were tested. Try the camera on a phone or laptop before relying on it.
- No unattended kiosk mode yet (a member scanning their own card at the door). The rotating member-app code comes in Phase 5.
- Visits use the gym's timezone; the per-branch timezone override is still unused (same as Phase 2).
- Trainers see the same member fields as other staff with `members.read`; field-level hiding of member contact details for trainers is not done.
- Commission-based trainer pay is not supported (salary + per-session only).
- No current role has `trainers.manage` without `finance.view`, so the code path that hides pay from such a role is covered only at the read level, not by an update test.
- **Neon latency** again: a payout takes ~15 s and desk search 4–8 s from here. Co-locating the API and database (Phase 8) fixes this.
- Fixed during verification: a gym whose first expense category came from a trainer payout never got the starter categories (regression test added).
- The browser checks wrote demo data to the Neon development database (trainer Kabir Singh with a December payout, one voided expense with a bill, a "Water" category, "Marketing" hidden, a few visits).
- Playwright was set up in Phase 5.

## Phase 5 — Member experience (PWA) ✅ (2026-12-08)
- [x] Member login: staff invite from the member page (email + copyable 7-day one-use link), the member sets a password; resend, turn app access off (signs them out) / back on with an audited reason. Members land on `/me`; staff pages and APIs refuse them
- [x] Home: current membership with days left, booked-ahead membership, balance due, "can you check in today" (same eligibility as the desk), open visit, visits this month, trainer, open renewal request, unread messages
- [x] Check-in code: rotating signed QR (`FMA1…`, 30 s windows, 2 windows of grace) that the existing desk scanner accepts; reissuing the card voids it
- [x] Membership history, payments with member-safe receipts (printable), visit history, trainer + upcoming sessions
- [x] Renewal requests (no online payment, as decided): plan list with today's price incl. registration fee and tax, one open request at a time, cancel; staff **Requests** page (nav badge) to sell it with the usual sale dialog (closes the request in the same transaction) or decline with a reason; the member is told in the app either way
- [x] Support: member tickets by topic, conversation, member reply reopens; staff reply / resolve / reopen
- [x] App inbox: new `APP` message channel (templates get a title), unread badge, mark read; web push (VAPID) to the member's devices via the worker, with iOS "add to home screen first" guidance; per-member channel preferences
- [x] Installable PWA: manifest, icons (incl. maskable and Apple touch), service worker for push and notification clicks
- [x] Tests: 19 member-app API tests (role and tenant isolation, own data only, rotating code incl. expiry and reissue, renewals incl. sale linking, decline, cancel and branch rules, support, push to devices, inbox) — 127 API + 128 shared, all passing. Playwright set up with its own stack (API :4100, production build of the web app on :3100, `fitmanager_e2e` database); the first end-to-end spec (4 tests, all passing) walks invite → sign-up → home → check-in code → staff-area lockout → renewal request → staff sale → inbox, and a support round trip.
- [x] Verified in the browser against Neon (desktop and 375 px phone): invite email in Mailpit → accept → home → rotating QR → renewal request → staff sells it from Requests → "Booked ahead" on home and "Membership renewed" in the inbox; support ticket → staff reply and resolve → reply in the inbox; settings and sign-out

### Phase 5 known issues / follow-ups
- The Requests page lists everything in the branches the user can access; it does not follow the branch picker yet.
- The app login email is fixed at invite time. If staff later change the member's email, the login does not follow (they can resend an invite).
- The sign-in page's side panel speaks to gym owners, not members.
- App messages show in the inbox without the worker, but they are marked delivered and pushed only while the worker runs.
- Push could not be tested end to end here: the browser pane blocks notification permission. Try it on a phone (Android Chrome, or iOS 16.4+ after "Add to Home Screen") with VAPID keys set.
- Online renewal payment (Razorpay) was left out by choice; the request → desk flow is the only renewal path.
- Browser checks added demo data to the Neon development database (member Kavya Iyer with an app login, a Quarterly renewal sold from a request, a resolved support ticket).

## Phase 6 — Analytics & reporting
Report catalog (registrations, active/expired, renewal rate, revenue vs cash vs receivables, collections, dues, attendance, trainer performance, expenses, branch comparison), date filters, CSV/PDF export, print layouts.

## Phase 7 — Commercial SaaS
Super admin console (tenant approval/suspension, platform plans, limits & usage metering, platform revenue, audit, provider config, system health), tenant self-signup + onboarding, plan limit enforcement, custom roles.

## Phase 8 — Production readiness
Postgres RLS, ledger reconciliation alerts (the append-only trigger shipped in Phase 2), query round-trip reduction, security review (OWASP ASVS L2 checklist), load test of dashboards/reminders, Sentry, CI/CD (GitHub Actions), Dockerfiles, deploy (Vercel web + Render API/worker + managed Postgres/Redis), backups + restore drill, runbooks, user docs.

---

## Open decisions (need your input before Phase 1)

| # | Decision | Recommendation |
|---|---|---|
| 1 | Local database | Start **Docker Desktop** → `docker compose up` (Postgres, Redis, Mailpit). Alternative: hosted dev DBs (Neon + Upstash), whose URLs you'd put in `.env`. |
| 2 | Version control | `git init` now, so each phase is a reviewable commit. |
| 3 | WhatsApp / SMS vendors | Meta Cloud API + MSG91 as the default adapters. Start the business verification and DLT registration early, because they take days. |
| 4 | Primary market | India (INR, `Asia/Kolkata`, GST-style tax config) as the default, with other currencies and zones supported. |
