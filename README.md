# SIM Desk — HKBK Group of Institutions

SIM Desk is a unified inventory, QR handover, telecom billing reconciliation, and compliance platform built for **HKBK Group of Institutions** to track institutional SIM cards and mobile devices across departments.

- **One application for everyone:** No admin/principal role switching. Signed-in desk operators share uniform capabilities; employees never hold login accounts and confirm issue, return, and transfer handovers using a scannable asset QR code plus a one-time 6-digit verification code (or revocable 128-bit WhatsApp capability links).
- **Zero-trust QR arrival:** Every sticker/monitor QR encodes strictly `https://<PUBLIC_APP_URL>/s/<assetId>`. Scanning opens the 6-digit verification screen first, logs scan telemetry (`ScanEvent`) with hashed IPs, updates the operator's screen live over SSE, and reveals no asset/employee details until code check succeeds.

---

## Architecture

```mermaid
flowchart TB
    Phone["Phone QR Scanner<br/>(Google Lens / Camera / WhatsApp)"] -->|"GET /s/:assetId"| Proxy["Frontend / Reverse Proxy<br/>(Vite Dev or Nginx Container)"]
    Op["Operator Browser<br/>(Desktop Desk UI)"] -->|"HTTPS + HttpOnly Cookie + CSRF"| Proxy
    Phone -->|"Employee Pages (Mobile-First, No Login)"| Proxy

    Proxy -->|"/api/* & SSE Streams"| API["Fastify 5 API (Node 22, TypeScript, Zod)"]
    Proxy -->|"/s/:assetId"| API

    API -->|"Prisma ORM"| PG[("PostgreSQL 16<br/>Append-only Triggers:<br/>ActivityLog, ScanEvent")]
    API -->|"Queue & Cron"| Boss["pg-boss Workers<br/>(Expiry, Return Ladder,<br/>Bill Parser, Digest)"]
    Boss --> PG

    API -->|"NotificationProvider"| Notify["Console / Meta WhatsApp / Twilio"]
    API -->|"TelecomProvider"| Telecom["Manual Drafts / Airtel IoT Stub"]
    API -->|"Alert Hook"| Alerts["ALERT_WEBHOOK_URL<br/>(/ops/alerts, /metrics)"]
```

---

## Quick Start (`docker compose up`)

Prerequisites for containerized fresh clone: **Docker** with **Docker Compose v2**.

1. Clone the repository and inspect [.env.example](file:///C:/Users/abdul/Downloads/sim-desk/.env.example):
   ```bash
   git clone https://github.com/Sameer8549/sim-desk.git
   cd sim-desk
   cp .env.example .env
   ```
2. Start PostgreSQL 16, run migrations + idempotent seed, and launch both API (`3001`) and Frontend (`8443`):
   ```bash
   docker compose up --build
   ```
3. Create an operator login (there is no public sign-up):
   ```bash
   docker compose exec api pnpm user:create \
     --email desk@hkbk.edu.in \
     --name "SIM Desk Operator" \
     --password "StrongOperatorPass!2026"
   ```
4. Open `http://localhost:8443/login/index.html` and sign in. Check API health at `http://localhost:3001/ready`.

### Local Workspace Development (Node 22 + pnpm 10)

```bash
pnpm install
pnpm --filter @sim-desk/backend prisma:generate
pnpm --filter @sim-desk/backend db:migrate:deploy
pnpm --filter @sim-desk/backend db:seed
pnpm --filter @sim-desk/backend user:create --email desk@hkbk.edu.in --name "Operator" --password "<pass>"
pnpm dev:backend
pnpm dev:frontend
```

> Dev-only clean reset (`NODE_ENV !== "production"` and `ALLOW_DB_RESET=true` required): `ALLOW_DB_RESET=true pnpm db:reset && pnpm db:seed`.

---

## Environment Variables

| Variable | Default (Dev) | Production Requirement | Purpose |
|---|---|---|---|
| `NODE_ENV` | `development` | `production` | Controls fail-closed `PUBLIC_APP_URL`, secure cookies, and blocks `db:reset` |
| `HOST` / `PORT` | `0.0.0.0` / `3001` | `0.0.0.0` / `3001` | Fastify API bind host and port |
| `DATABASE_URL` | `postgresql://simdesk@localhost:5432/simdesk` | Managed PG 16 (`?sslmode=require`) | PostgreSQL connection string for Prisma and `pg-boss` |
| `CORS_ORIGIN` | `http://localhost:8443` | Exact `https://` origin(s) | Strict CORS allow-list with `credentials: true` |
| `APP_URL` | `http://localhost:8443` | Same as `PUBLIC_APP_URL` | Base origin for operator/capability links |
| `PUBLIC_APP_URL` | Defaults to `APP_URL` in dev | **Required**, non-localhost `https://` | Backend QR image & `/s/:assetId` resolver redirect base |
| `VITE_PUBLIC_APP_URL` | `http://localhost:8443` (dev only) | **Required**, build fails if missing/`localhost` | Frontend QR URL generator (`handoverUrl`) |
| `VITE_API_URL` | `/api` | `/api` (Nginx proxy) | Frontend API base path |
| `COOKIE_SECURE` | `false` (dev) | `true` | Enforce `Secure` flag on session & handover cookies |
| `COOKIE_DOMAIN` | unset | Optional (e.g. `simdesk.hkbk.edu`) | Scope `simdesk_session` & `simdesk_handover` cookies when needed |
| `SESSION_TTL_HOURS` | `24` | `8`–`24` | Operator session TTL |
| `HANDOVER_TTL_MINUTES` | `10` | `10` | Handover / code expiry timeout |
| `DEFAULT_DUE_DAYS` | `30` | `30` | Default due date window on issue/transfer |
| `LOGIN_RATE_LIMIT_MAX` / `_WINDOW_MS` | `5` / `60000` | `5` / `60000` | Brute-force throttling on login & verification routes |
| `ENABLE_JOBS` | unset (enabled) | enabled (`true`) | Enables `pg-boss` expiry, return ladder, bill parser, and digest workers |
| `NOTIFY_PROVIDER` | `console` | `whatsapp` or `twilio` | Outbound notification provider |
| `QUIET_HOURS_TZ` | `Asia/Kolkata` | `Asia/Kolkata` | Holds WhatsApp reminders during 21:00–09:00 |
| `WHATSAPP_*` / `TWILIO_*` | unset | Secret manager values | Provider credentials & webhook HMAC verification secrets |
| `UPLOAD_DIR` / `ENABLE_BILL_OCR` | `./uploads` / `false` | Persistent volume / `false` | Bill file upload directory (max 20 MB) & optional scanned PDF OCR |
| `TELECOM_PROVIDER` / `AIRTEL_*` | `manual` / unset | `manual` unless Airtel IoT provisioned | Telecom suspension workflow (`manual` drafts vs Airtel IoT API) |
| `ALERT_WEBHOOK_URL` | unset | Slack/Teams/PagerDuty webhook | Alerts when `pg-boss` jobs or notification retries fail |

---

## Test Pyramid & Verification

| Tier | Scope | Command |
|---|---|---|
| **Unit** | Masking (`number`, `imei`, `iccid`), Luhn IMEI validation, bill last-10 normalization/matching, auth/rate limits, DPDP privacy logic, zero-PII log redaction, OpenAPI sync | `pnpm --filter @sim-desk/backend test` |
| **Integration (Postgres + Testcontainers)** | Real PostgreSQL 16 (CI Postgres service with `LIVE_DB_TEST=true` + ephemeral `@testcontainers/postgresql` with `RUN_TESTCONTAINERS=true`), append-only trigger rejection (`UPDATE`/`DELETE`), transactional ID allocation & rollback, ladder time-travel | `LIVE_DB_TEST=true RUN_TESTCONTAINERS=true pnpm --filter @sim-desk/backend test` |
| **End-to-End (Playwright)** | Dual-context (operator + unauthenticated employee) full issue/return/bill/reports + mobile (`360x800`) & desktop QR resolver across all 9 states | `pnpm --filter ./frontend test:e2e` |

---

## OpenAPI Specification (Generated from Zod)

- Static OpenAPI 3.1 JSON generated directly from route Zod schemas: [docs/openapi.json](file:///C:/Users/abdul/Downloads/sim-desk/docs/openapi.json)
- Live runtime endpoint: `GET /api/openapi.json` (`GET /openapi.json` on the API)
- Regenerate after schema changes:
  ```bash
  pnpm --filter @sim-desk/backend openapi:generate
  ```

---

## Production, Operations, & Privacy Documentation

- **Production Deployment Guide (Managed PG 16, HTTPS, CORS, Cookies, Dockerfiles):** [docs/production.md](file:///C:/Users/abdul/Downloads/sim-desk/docs/production.md)
- **Operations Runbook (`/ready`, `/metrics`, `/ops/alerts`, `pg_dump`/restore scripts, Migration Policy, Zero-PII Logs):** [docs/operations.md](file:///C:/Users/abdul/Downloads/sim-desk/docs/operations.md)
- **India DPDP Act 2023 Data Protection Policy (Minimization, Retention, Export, Erasure, Masking):** [docs/privacy.md](file:///C:/Users/abdul/Downloads/sim-desk/docs/privacy.md)
- **QR Scanner Compatibility & Physical Label Testing Sheet:** [docs/qr-testing.md](file:///C:/Users/abdul/Downloads/sim-desk/docs/qr-testing.md)
- **Meta WhatsApp Template Setup:** [docs/meta-whatsapp-templates.md](file:///C:/Users/abdul/Downloads/sim-desk/docs/meta-whatsapp-templates.md)
- **Airtel Telecom Integration Requirements:** [docs/airtel-requirements.md](file:///C:/Users/abdul/Downloads/sim-desk/docs/airtel-requirements.md)
- **Architecture & Product Decisions Log:** [docs/decisions.md](file:///C:/Users/abdul/Downloads/sim-desk/docs/decisions.md)

### Quick Operations Runbook Summary

- **Readiness & Liveness:** Point container probes at `GET /ready` (`200` when Postgres reachable, `503` otherwise) and `GET /health`.
- **Metrics & Failure Alerts:** Scrape `GET /metrics` (Prometheus text format) and poll `GET /ops/alerts` or configure `ALERT_WEBHOOK_URL` for failed `pg-boss` jobs, failed notification retries, and failed bill parsing.
- **Nightly Backups & Monthly Restore Checks:** Schedule [scripts/backup-db.sh](file:///C:/Users/abdul/Downloads/sim-desk/scripts/backup-db.sh) via cron and validate dumps monthly with [scripts/restore-db.sh](file:///C:/Users/abdul/Downloads/sim-desk/scripts/restore-db.sh) (verifies SHA-256 and append-only triggers).

---

## Requirement-to-Code Compliance Checklist

| Brief Requirement | Implementing Code / Config | Verified By |
|---|---|---|
| Single desk experience (no role/admin/principal modes; no employee accounts) | [frontend/src/components/OperatorAuthGate.tsx](file:///C:/Users/abdul/Downloads/sim-desk/frontend/src/components/OperatorAuthGate.tsx), [backend/src/lib/session-guard.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/lib/session-guard.ts) | [sim-desk.spec.ts](file:///C:/Users/abdul/Downloads/sim-desk/frontend/e2e/sim-desk.spec.ts) |
| Append-only `ActivityLog` & `ScanEvent` enforced by DB triggers | [init migration](file:///C:/Users/abdul/Downloads/sim-desk/backend/prisma/migrations/20261215000000_init/migration.sql), [qr migration](file:///C:/Users/abdul/Downloads/sim-desk/backend/prisma/migrations/20261215070000_qr_resolver_scan_events/migration.sql) | [database.integration.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/database.integration.test.ts), [testcontainers.integration.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/testcontainers.integration.test.ts) |
| Issue lists Available assets only; Return lists Issued assets only | [handovers.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/routes/handovers.ts), [issue/App.tsx](file:///C:/Users/abdul/Downloads/sim-desk/frontend/src/pages/issue/App.tsx), [return/App.tsx](file:///C:/Users/abdul/Downloads/sim-desk/frontend/src/pages/return/App.tsx) | [handovers.unit.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/handovers.unit.test.ts), [handovers.integration.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/handovers.integration.test.ts) |
| Masking by default + `"Number revealed"` audit logging (screen & full exports) | [masking.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/lib/masking.ts), [assets.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/routes/assets.ts), [reports.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/routes/reports.ts) | [core-helpers.unit.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/core-helpers.unit.test.ts), [auth-security.unit.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/auth-security.unit.test.ts) |
| Never mark SIM Inactive from missing usage; savings are review-only (PENDING -> REALISED) | [bills/service.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/bills/service.ts), [bills/App.tsx](file:///C:/Users/abdul/Downloads/sim-desk/frontend/src/pages/bills/App.tsx) | [bills.unit.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/bills.unit.test.ts), [sim-desk.spec.ts](file:///C:/Users/abdul/Downloads/sim-desk/frontend/e2e/sim-desk.spec.ts) |
| Universal QR URL `https://<PUBLIC_APP_URL>/s/<assetId>`, `GET /s/:assetId`, 6-digit code first, 15m cookie + fallback, zero pre-code PII | [qr-resolver.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/routes/qr-resolver.ts), [handover-session.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/lib/handover-session.ts), [QrCode.tsx](file:///C:/Users/abdul/Downloads/sim-desk/frontend/src/lib/QrCode.tsx) | [qr-resolver.unit.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/qr-resolver.unit.test.ts), [qr-resolver.spec.ts](file:///C:/Users/abdul/Downloads/sim-desk/frontend/e2e/qr-resolver.spec.ts) |
| Auth (Argon2id, HttpOnly/SameSite=Lax/CSRF/rate-limit/reset link) & CLI operator creation | [auth.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/routes/auth.ts), [crypto.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/lib/crypto.ts), [user-create.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/scripts/user-create.ts) | [auth-security.unit.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/auth-security.unit.test.ts), [auth.integration.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/auth.integration.test.ts) |
| Escalation return ladder (`pg-boss`), multi-item returns, capability tokens, `/todo` | [return-ladder.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/jobs/return-ladder.ts), [returns.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/routes/returns.ts), [todo.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/routes/todo.ts) | [returns-ladder.unit.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/returns-ladder.unit.test.ts), [returns-ladder.integration.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/returns-ladder.integration.test.ts) |
| WhatsApp notifications (Console/Meta/Twilio, quiet hours, STOP, retry, signed webhooks) | [notifications/providers.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/notifications/providers.ts), [notifications/service.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/notifications/service.ts), [webhooks.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/routes/webhooks.ts) | [notifications.unit.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/notifications.unit.test.ts), [notifications.integration.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/notifications.integration.test.ts) |
| Analytics summary/series, honest null states, and filtered PDF/XLSX/CSV reports | [analytics.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/routes/analytics.ts), [reports.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/routes/reports.ts) | [analytics-reports.unit.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/analytics-reports.unit.test.ts), [analytics-reports.integration.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/analytics-reports.integration.test.ts) |
| Telecom provider abstraction (`ManualProvider` drafts + confirmed `AirtelIotProvider` stub) | [telecom/providers.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/telecom/providers.ts), [routes/telecom.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/routes/telecom.ts) | [telecom.unit.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/telecom.unit.test.ts), [telecom.integration.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/telecom.integration.test.ts) |
| India DPDP Act 2023 compliance, retention, export & erasure, zero-PII logs | [privacy.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/routes/privacy.ts), [app.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/app.ts), [docs/privacy.md](file:///C:/Users/abdul/Downloads/sim-desk/docs/privacy.md) | [ops-privacy-openapi.unit.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/ops-privacy-openapi.unit.test.ts), [testcontainers.integration.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/testcontainers.integration.test.ts) |
| Production Dockerfiles, backups, `/ready`, `/metrics`, `/ops/alerts`, OpenAPI 3.1 | [backend/Dockerfile](file:///C:/Users/abdul/Downloads/sim-desk/backend/Dockerfile), [frontend/Dockerfile](file:///C:/Users/abdul/Downloads/sim-desk/frontend/Dockerfile), [ops.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/routes/ops.ts), [registry.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/src/openapi/registry.ts) | [ops-privacy-openapi.unit.test.ts](file:///C:/Users/abdul/Downloads/sim-desk/backend/tests/ops-privacy-openapi.unit.test.ts), `.github/workflows/ci.yml` |
