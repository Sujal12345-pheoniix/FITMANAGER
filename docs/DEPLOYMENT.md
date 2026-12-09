# Deploying FitManager

FitManager runs as four pieces:

| Piece | Service | What it is |
|---|---|---|
| Database | **Neon** (Postgres) | All data |
| API + worker + Redis | **Render** | `apps/api`: the Express API (`dist/server.js`), the background worker (`dist/worker.js`) and the job queue |
| Email | Any SMTP provider | Invites, password resets, receipts, reminders |
| Website | **Vercel** | `apps/web`: the Next.js app. It forwards every `/api/*` request to the API |

Follow the steps in order: the website needs the API's address, and the API needs the website's address.

> Never commit any of the values below. They go only into the hosting dashboards.

---

## Step 1 — Production database (Neon)

1. In Neon, create a **new project** (e.g. `fitmanager-prod`) in the region closest to your gyms and to the Render region you pick: **Asia Pacific (Singapore)** for India, US East for the Americas. Do not reuse the development database.
2. From **Connect**, copy two connection strings:
   - **Pooled** (host contains `-pooler`) → `DATABASE_URL`
   - **Direct** (no `-pooler`) → `DIRECT_URL`

   Both end in `?sslmode=require`.

## Step 2 — Email (SMTP)

1. Sign up with an SMTP provider (Resend, Brevo, Amazon SES, …) and verify your sending domain.
2. Build the URL: `smtp://USERNAME:PASSWORD@HOST:587` → `SMTP_URL`.

## Step 3 — Secrets

Run this twice and keep both values private:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

First value → `SESSION_SECRET`, second → `CARD_SECRET`. Keep them apart: rotating `SESSION_SECRET` signs everyone out, rotating `CARD_SECRET` voids every printed check-in card.

Web push keys for the member app:

```powershell
npx web-push generate-vapid-keys
```

## Step 4 — Redis (Render Key Value)

1. In Render: **New → Key Value**, region **Singapore** (or the region you chose for Neon; all Render services must share it).
2. Set **Maxmemory policy** to `noeviction`. The job queue (BullMQ) needs it; with eviction, queued jobs can disappear.
3. Copy the **Internal URL** → `REDIS_URL`.

## Step 5 — API (Render Web Service)

1. **New → Web Service**, connect the GitHub repository, branch `main`. Render uses the Node version in `.node-version` (22 LTS).
2. Settings:
   - **Region:** Singapore (same as the Key Value) · **Root Directory:** blank · **Runtime:** Node
   - **Build command** (installs, generates the database client, applies migrations, builds):
     ```
     npm ci --include=dev && npx prisma generate --schema apps/api/prisma/schema.prisma && npx prisma migrate deploy --schema apps/api/prisma/schema.prisma && npm run build -w @fitmanager/api
     ```
   - **Start command:** `npm run start -w @fitmanager/api`
   - **Health check path:** `/health/ready`
3. Environment variables:

   | Variable | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `DATABASE_URL` | Neon pooled URL |
   | `DIRECT_URL` | Neon direct URL |
   | `SESSION_SECRET` | secret 1 |
   | `CARD_SECRET` | secret 2 |
   | `WEB_ORIGIN` | `https://placeholder.vercel.app` for now (fixed in step 9) |
   | `REDIS_URL` | Key Value internal URL |
   | `SMTP_URL` | your SMTP URL |
   | `EMAIL_FROM` | `Your Gym <no-reply@yourdomain.com>` |
   | `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | from step 3 |
   | `VAPID_SUBJECT` | `mailto:you@yourdomain.com` |
   | `TRUST_PROXY` | `2` (see "After launch") |

   Set these **before the first deploy**: the build applies migrations, so it fails with `Environment variable not found: DIRECT_URL` if the database URLs are missing. If you use an Environment Group, link it to the service.

   Do **not** set `MESSAGING_SIMULATE`: the API refuses to start with it in production. SMS and WhatsApp keys (`MSG91_AUTH_KEY`, `WHATSAPP_*`) can be added later.
4. Deploy, then open `https://<your-api>.onrender.com/health/ready`. Expect `{"status":"ok","database":"ok"}`.

## Step 6 — Worker (Render Background Worker)

1. **New → Background Worker**: same repository, branch, region and build command as step 5.
2. **Start command:** `npm run start:worker -w @fitmanager/api`
3. The **same environment variables** as the API. A Render *Environment Group* attached to both services keeps them in step.

Without the worker the app still works, but nothing is sent: no reminders, emails, app notifications or push, and no automatic check-out.

## Step 7 — First login

There is no gym sign-up yet (Phase 7). Until then, run the seed **once, from your own computer**, against the production database, with a **strong password of your own**. From the repository root, in PowerShell:

```powershell
cd apps\api
$env:DATABASE_URL="<Neon pooled URL>"; $env:DIRECT_URL="<Neon direct URL>"; $env:SEED_PASSWORD="<your strong password>"
npx tsx prisma/seed.ts
```

Then **close that PowerShell window** so the production URL does not stay in your session. (The seed refuses to run when `NODE_ENV=production`, so leave that unset on your computer.)

This creates the demo gym "Iron Temple Fitness" with two branches, four plans, and these logins, all with your password: `owner@irontemple.test`, `manager@irontemple.test`, `reception@irontemple.test`, `trainer@irontemple.test` and `admin@fitmanager.test` (platform admin). After signing in:

- Rename the gym and branches in **Settings**.
- Invite your real staff from **Team** and switch off the demo accounts you don't use.

## Step 8 — Website (Vercel)

1. **Import** the repository. **Root Directory:** `apps/web`. **Framework:** Next.js. Install and build commands come from `apps/web/vercel.json`.
2. Environment variables:
   - `API_URL` = `https://<your-api>.onrender.com` (no trailing slash)
   - Do **not** add `NODE_ENV`.
3. Deploy. `API_URL` is fixed into the build, so **redeploy** whenever you change it.

## Step 9 — Connect them

1. Copy the Vercel address, e.g. `https://fitmanager-xyz.vercel.app`.
2. In Render, set `WEB_ORIGIN` to it on **both** the API and the worker, and redeploy both.
   - Several addresses (custom domain, preview URLs) go comma-separated.
   - The **first** one is used in email links (invites, password resets), so put your main domain first.

Without this, sign-in fails with "Cross-origin request blocked".

## Step 10 — Check it end to end

1. Open the Vercel site and sign in as `owner@irontemple.test` with your seed password.
2. Add a member with **your own email**, sell a plan, record a payment, open the receipt.
3. On the member page, **Invite to app**. The email arriving proves the worker and SMTP work.
4. Accept the invite on your phone: member home, check-in QR, **Add to Home Screen**, allow notifications.
5. Ask to renew from the phone, then sell it from **Requests** as the owner. The phone should get "Membership renewed" (and a push notification).
6. Check both services' logs on Render for errors.

---

## After launch

- **Uploaded expense bills** are stored on the API's disk (`STORAGE_DIR`, default `uploads`). Render wipes it on every deploy unless you attach a **persistent disk** to the API service and point `STORAGE_DIR` at it. Cloud storage is a Phase 8 item.
- **Visitor IP addresses.** Requests reach the API through Vercel. Check that the API logs show real visitor addresses, not Vercel's; otherwise the per-IP rate limit is shared by everyone. Adjust `TRUST_PROXY` until they do.
- **Render's free web service sleeps** when idle (the next request waits about a minute), and background workers have no free plan. Use paid instances for a gym that relies on it.
- **SMS and WhatsApp** stay off until you add provider keys. Messages on those channels are recorded as skipped, never shown as sent.
- **Updates.** Pushing to `main` redeploys all three services. Database migrations run in the Render build, before the new API starts.
