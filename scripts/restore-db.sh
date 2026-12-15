#!/usr/bin/env sh
# Restores a custom-format pg_dump file into a target PostgreSQL database and verifies append-only triggers.
# Usage: RESTORE_DATABASE_URL=postgresql://... ./scripts/restore-db.sh ./backups/simdesk-20261215T020000Z.dump
set -eu

if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <path-to-dump-file>" >&2
  exit 1
fi

DUMP_FILE="$1"
: "${RESTORE_DATABASE_URL:?RESTORE_DATABASE_URL must be set}"

if [ -f "${DUMP_FILE}.sha256" ]; then
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -c "${DUMP_FILE}.sha256"
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 -c "${DUMP_FILE}.sha256"
  fi
fi

pg_restore --clean --if-exists --no-owner --no-privileges --dbname="${RESTORE_DATABASE_URL}" "${DUMP_FILE}"

# Verify append-only triggers survived restore
psql "${RESTORE_DATABASE_URL}" -v ON_ERROR_STOP=1 -c "
  SELECT tgname, tgrelid::regclass
  FROM pg_trigger
  WHERE tgname IN ('activity_log_no_update', 'activity_log_no_delete', 'scan_event_no_update', 'scan_event_no_delete')
  ORDER BY tgname;
"

echo "Restore and trigger check completed for ${DUMP_FILE}"
