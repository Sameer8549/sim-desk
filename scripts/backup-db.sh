#!/usr/bin/env sh
# Nightly PostgreSQL backup with checksum verification and retention pruning.
# Usage: DATABASE_URL=postgresql://... BACKUP_DIR=/var/backups/simdesk ./scripts/backup-db.sh
set -eu

: "${DATABASE_URL:?DATABASE_URL must be set}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/simdesk-${STAMP}.dump"

mkdir -p "${BACKUP_DIR}"
pg_dump --format=custom --no-owner --no-privileges --file="${OUT_FILE}" "${DATABASE_URL}"

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "${OUT_FILE}" > "${OUT_FILE}.sha256"
elif command -v shasum >/dev/null 2>&1; then
  shasum -a 256 "${OUT_FILE}" > "${OUT_FILE}.sha256"
fi

# Prune backups older than retention window
find "${BACKUP_DIR}" -type f \( -name "simdesk-*.dump" -o -name "simdesk-*.dump.sha256" \) -mtime "+${RETENTION_DAYS}" -delete

echo "Backup completed: ${OUT_FILE}"
