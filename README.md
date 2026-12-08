# FitManager

Gym management SaaS for owners, front-desk staff and members. Built as a TypeScript monorepo:

| Path | What |
|---|---|
| `apps/api` | Express 5 REST API, Prisma (PostgreSQL), sessions, RBAC, tenant isolation |
| `apps/web` | Next.js 15 (App Router) + Tailwind 4 web app; proxies `/api/*` to the API |
| `packages/shared` | Date, money, status and permission logic plus Zod schemas, shared by both apps |
| `docs/` | [Architecture](docs/ARCHITECTURE.md) and [roadmap / checklist](docs/ROADMAP.md) |

## Prerequisites

- Node.js ≥ 20.18 (Node 24 LTS recommended, see the architecture doc)
- Docker Desktop (local Postgres for tests, Redis, Mailpit)

## Setup

```bash
npm install
docker compose up -d                   # postgres:5432, redis:6379, mailpit:1025 (UI on :8025)
cp apps/api/.env.example apps/api/.env # then fill in DATABASE_URL, DIRECT_URL, SESSION_SECRET
cp apps/web/.env.example apps/web/.env.local
npm run db:migrate -w @fitmanager/api  # or `npm run db:deploy -w @fitmanager/api` for an existing DB
npm run db:seed                        # development demo data (refuses NODE_ENV=production)
```

## Run

```bash
npm run dev:api   # http://localhost:4000  (health: /health/ready)
npm run dev:web   # http://localhost:3000
```

### Development accounts (seed)

All seeded accounts use the password `FitManager@Dev2026`, which you can override with `SEED_PASSWORD`. They are for local development only.

| Email | Role |
|---|---|
| `owner@irontemple.test` | Owner, Iron Temple Fitness (both branches) |
| `manager@irontemple.test` | Manager (both branches) |
| `reception@irontemple.test` | Receptionist (Andheri West only) |
| `trainer@irontemple.test` | Trainer (Andheri West only) |
| `admin@fitmanager.test` | Platform super admin |

Emails (invites, password resets) go to Mailpit at http://localhost:8025 when `SMTP_URL=smtp://localhost:1025`.

## Quality checks

```bash
npm run lint
npm run typecheck
npm test          # shared unit tests + API integration tests (needs `docker compose up -d postgres`)
npm run build
```

The API integration tests run against `TEST_DATABASE_URL` (default: the local `fitmanager_test` database). Every table is truncated between tests, and the runner refuses any non-local host.

End-to-end tests (Playwright, Chromium) start their own API on port 4100 and a production build of the web app on port 3100 against a local `fitmanager_e2e` database, which is emptied and seeded on every run. They do not touch your development servers or database.

```bash
npx playwright install chromium   # once
npm run test:e2e -w @fitmanager/web
```

## Deployment

Step-by-step production setup (Neon, Render API + worker + Redis, SMTP, Vercel): see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

## Security notes

- Never commit `.env` files. Secrets are validated at startup (`apps/api/src/core/config.ts`).
- Tenant (gym) identity always comes from the session, never from request input.
- See `docs/ARCHITECTURE.md` for the authentication, CSRF, tenancy and audit design.
