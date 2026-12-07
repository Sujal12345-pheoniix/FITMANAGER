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

## Phase 2 — Core gym operations (the vertical slice)
1. Membership plans: CRUD, duplicate, deactivate, branch availability, tax/fee config
2. Members: create (with first subscription + optional first payment in **one transaction**), edit, profile (tabs: overview, subscriptions, payments, attendance placeholder hidden until Phase 4), archive with safeguards, search (name/phone/code), filters, sort, CSV export
3. Subscriptions: snapshot pricing, derived status, renewal (early/late, idempotent), freeze/extend/cancel with adjustments + audit, overlap constraint, subscriptions table with expiry filters (today / 3 / 7 / 15 / 30 / expired / pending payment), one-click renew
4. Payments: record full/partial/installment, ledger, receipt numbering, printable receipt + PDF, refunds/reversals, member balance, daily collection view
5. Owner dashboard: KPI cards + charts + action lists (all from DB), date range filters
6. Tests: renewal, payment, balance, expiry edge cases; integration for register → subscribe → pay → renew; Playwright happy path

**Deliverable:** a gym can register members, sell memberships, collect payments and track expiry end to end.

## Phase 3 — Automation
Redis + BullMQ worker process; templates (with preview and variables), rules (enable/disable, offsets), dedupe-keyed notification outbox, channel adapters (email via SMTP real; WhatsApp/SMS/push adapters + `SIMULATED` dev providers), consent/opt-out, delivery log, retry, manual send, provider delivery webhooks, CSV import of members (queued, with validation report).

## Phase 4 — Daily operations
Attendance (manual + rotating-QR check-in, check-out, open-check-in constraint, eligibility, override + audit, auto-close job, live "present now", peak hours), trainers (profiles, assignments, schedules, compensation), expenses (categories, attachments), staff management screens.

## Phase 5 — Member experience (PWA)
Member invite + login, home with countdown, digital card with QR, payment history + receipts, outstanding balance, attendance history, renewal requests (→ staff queue, optional Razorpay checkout), trainer & workout schedule, notifications, support requests, installable PWA + web push.

## Phase 6 — Analytics & reporting
Report catalog (registrations, active/expired, renewal rate, revenue vs cash vs receivables, collections, dues, attendance, trainer performance, expenses, branch comparison), date filters, CSV/PDF export, print layouts.

## Phase 7 — Commercial SaaS
Super admin console (tenant approval/suspension, platform plans, limits & usage metering, platform revenue, audit, provider config, system health), tenant self-signup + onboarding, plan limit enforcement, custom roles.

## Phase 8 — Production readiness
Postgres RLS, ledger immutability trigger, security review (OWASP ASVS L2 checklist), load test of dashboards/reminders, Sentry, CI/CD (GitHub Actions), Dockerfiles, deploy (Vercel web + Render API/worker + managed Postgres/Redis), backups + restore drill, runbooks, user docs.

---

## Open decisions (need your input before Phase 1)

| # | Decision | Recommendation |
|---|---|---|
| 1 | Local database | Start **Docker Desktop** → `docker compose up` (Postgres, Redis, Mailpit). Alternative: hosted dev DBs (Neon + Upstash), whose URLs you'd put in `.env`. |
| 2 | Version control | `git init` now, so each phase is a reviewable commit. |
| 3 | WhatsApp / SMS vendors | Meta Cloud API + MSG91 as the default adapters. Start the business verification and DLT registration early, because they take days. |
| 4 | Primary market | India (INR, `Asia/Kolkata`, GST-style tax config) as the default, with other currencies and zones supported. |
