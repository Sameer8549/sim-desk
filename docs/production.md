# Production Deployment Guide

This guide covers deploying **SIM Desk** (`api` and `frontend`) behind HTTPS with a managed PostgreSQL 16 database.

---

## 1. Containers & Images

- **Backend API (`api`):** [backend/Dockerfile](../backend/Dockerfile)
  - Multi-stage Node 22 Alpine build, compiles TypeScript, installs production dependencies only, runs under non-root `node`, executes `prisma migrate deploy` + `run-seed.js` on startup, and exposes `GET /ready` health checks on port `3001`.
- **Frontend (`frontend`):** [frontend/Dockerfile](../frontend/Dockerfile) + [frontend/nginx.conf](../frontend/nginx.conf)
  - Compiles Vite multi-page React 19 assets cleanly at build time, requires `VITE_PUBLIC_APP_URL` to be a non-`localhost` URL in production builds, serves static HTML/JS/CSS via `nginx:1.27-alpine`, proxies `/api/` -> `api:3001/` (with `proxy_buffering off` for SSE), and proxies `/s/` -> `api:3001/s/` for short QR links.
- Reference production compose file: [docker-compose.prod.yml](../docker-compose.prod.yml).

```bash
PUBLIC_APP_URL=https://simdesk.hkbk.edu \
CORS_ORIGIN=https://simdesk.hkbk.edu \
DATABASE_URL="postgresql://simdesk_app:<password>@db.internal:5432/simdesk?sslmode=require" \
docker compose -f docker-compose.prod.yml up -d --build
```

---

## 2. Managed PostgreSQL 16

1. Use a managed **PostgreSQL 16** instance (e.g., Cloud SQL, RDS, Azure Database for PostgreSQL, Neon) in private networking.
2. Require TLS in connection strings (`?sslmode=require` or `verify-full`).
3. Keep `pg_cron` / automated PITR snapshots enabled alongside nightly `pg_dump` backups ([scripts/backup-db.sh](../scripts/backup-db.sh)).
4. **Do not** grant superuser permissions to the runtime DB role; keep `ALLOW_DB_RESET` unset (`db:reset` refuses to run whenever `NODE_ENV=production` regardless).

---

## 3. HTTPS, CORS Origin, and Cookie Domain

- **HTTPS Termination:** Terminate TLS 1.2/1.3 at the edge proxy (Nginx, Caddy, Cloudflare, or cloud load balancer). Forward `X-Forwarded-Proto: https` and `X-Real-IP`.
- **`PUBLIC_APP_URL` & `VITE_PUBLIC_APP_URL`:**
  - Must match the exact public `https://` hostname (e.g., `https://simdesk.hkbk.edu`).
  - Encoded into printable asset QRs (`https://simdesk.hkbk.edu/s/<assetId>`) and used by `GET /s/:assetId` redirects.
  - Both backend startup (`parseEnv`) and Vite production builds (`vite.config.ts`) fail closed if missing or set to `localhost`.
- **`CORS_ORIGIN`:**
  - Restrict strictly to the exact frontend `https://` origin(s), comma-separated if multiple domains share one API (never `*`).
- **`COOKIE_SECURE` & `COOKIE_DOMAIN`:**
  - Always set `COOKIE_SECURE=true` in production (`HttpOnly; Secure; SameSite=Lax`).
  - Leave `COOKIE_DOMAIN` unset for exact-host cookies (strongest isolation), or set `COOKIE_DOMAIN=simdesk.hkbk.edu` only when subdomains must share the operator session cookie (`simdesk_session`) and 15-minute handover verification cookie (`simdesk_handover`).

---

## 4. Environment Secrets Checklist

Store secrets in your platform secret manager (AWS Secrets Manager, GCP Secret Manager, Vault, GitHub Environments) — never in git:

| Variable | Sensitivity | Notes |
|---|---|---|
| `DATABASE_URL` | High | Managed Postgres connection string with credentials + `sslmode=require` |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | High | Meta Cloud API bearer token, webhook HMAC verification secret, verify token |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | High | Required only when `NOTIFY_PROVIDER=twilio` |
| `AIRTEL_CLIENT_ID`, `AIRTEL_CLIENT_SECRET` | High | Optional; keep `TELECOM_PROVIDER=manual` unless Airtel IoT API access is active |
| `ALERT_WEBHOOK_URL` | Medium | Incoming Slack/Teams/PagerDuty webhook for failed jobs & notifications |

Create initial operator accounts via CLI inside the API container (no public sign-up exists):

```bash
docker compose -f docker-compose.prod.yml exec api pnpm user:create \
  --email desk@hkbk.edu.in \
  --name "SIM Desk Operator" \
  --password "<strong-passphrase>"
```
