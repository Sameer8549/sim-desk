# SIM Desk Operations & Runbook

---

## 1. Health & Readiness Endpoints

| Endpoint | Purpose | Success | Failure |
|---|---|---|---|
| `GET /health` / `GET /health/live` | Process liveness & uptime | `200 OK` | Container restart |
| `GET /ready` / `GET /health/ready` | PostgreSQL connectivity latency probe | `200 OK` (`database: "up"`) | `503 Service Unavailable` (`database: "down"`) |

Configure container orchestrator / load balancer probes against `GET /ready` before sending live traffic.

---

## 2. Prometheus Metrics & Alerting

- **Metrics (`GET /metrics`):** Exposes Prometheus text exposition (`0.0.4`) with:
  - `simdesk_process_uptime_seconds`
  - `simdesk_http_requests_total`
  - `simdesk_http_errors_5xx_total`
  - `simdesk_http_request_duration_ms_sum` / `_count`
  - `simdesk_assets_total`, `simdesk_assets_issued`
  - `simdesk_notifications_failed_total`, `simdesk_bills_failed_total`, `simdesk_jobs_failed_total`
- **Operational Alerts (`GET /ops/alerts`):** Authenticated operator endpoint summarizing:
  - Failed `pg-boss` background jobs (`pgboss.job.state = 'failed'`)
  - Failed WhatsApp/SMS notifications after retry (`Notification.status = 'FAILED'`)
  - Failed bill parsing uploads (`Bill.status = 'FAILED'`)
- **Real-Time Alert Dispatch:** When `ALERT_WEBHOOK_URL` is configured, failed `pg-boss` jobs and notifications that exhaust their retry automatically emit a structured alert log and HTTP `POST` webhook payload containing zero personal data.

---

## 3. Structured Logs (Zero-PII Redaction)

Fastify logs JSON lines via Pino with `x-request-id` correlation headers on every request and response.
Redaction rules (`LOG_REDACT_PATHS` in `backend/src/app.ts`) censor cookies, CSRF headers, passwords, reset/handover tokens, verification codes, emails, employee names, employee IDs, mobile numbers, SIM numbers, IMEIs, ICCIDs, and telecom client secrets as `"[REDACTED]"`.

---

## 4. Schema Migration Policy

1. **All schema changes go through Prisma Migrate:** Generate migrations with `prisma migrate dev` in development; apply in production with `prisma migrate deploy`. Never run `prisma db push` or `db:reset` in production.
2. **Preserve append-only triggers:** `ActivityLog` and `ScanEvent` are protected by PostgreSQL `BEFORE UPDATE OR DELETE` triggers (`activity_log_no_update`, `activity_log_no_delete`, `scan_event_no_update`, `scan_event_no_delete`). Never bypass or drop these triggers in production migrations.
3. **Expand-and-contract zero-downtime rule:** Add nullable columns / new tables in migration N before application writes require them; drop legacy columns only in migration N+1 after old API instances drain.

---

## 5. Nightly `pg_dump` Backup & Restore Drill

### Automated Nightly Schedule (Cron Example at 02:00 IST)

```cron
0 2 * * * DATABASE_URL="postgresql://backup_ro@db.internal:5432/simdesk?sslmode=require" BACKUP_DIR="/var/backups/simdesk" BACKUP_RETENTION_DAYS=30 /opt/sim-desk/scripts/backup-db.sh >> /var/log/simdesk-backup.log 2>&1
```

[scripts/backup-db.sh](../scripts/backup-db.sh) produces custom-format `.dump` files, generates `.sha256` digests, and prunes files older than `BACKUP_RETENTION_DAYS`.

### Restore & Monthly Verification Steps

1. Provision a clean temporary staging database (`simdesk_restore_check`).
2. Verify checksum & restore using [scripts/restore-db.sh](../scripts/restore-db.sh):
   ```bash
   RESTORE_DATABASE_URL="postgresql://simdesk@localhost:5432/simdesk_restore_check" \
   ./scripts/restore-db.sh /var/backups/simdesk/simdesk-YYYYMMDDTHHMMSSZ.dump
   ```
3. Confirm the output lists all four append-only triggers (`activity_log_no_*`, `scan_event_no_*`).
4. Smoke test `pnpm --filter @sim-desk/backend db:migrate:deploy` (reports `No pending migrations`) and `GET /ready`.
