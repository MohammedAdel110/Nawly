#!/bin/sh
set -eu

if [ $# -lt 1 ]; then
  echo "Usage: $0 <path-to-dump-file> [--verify-only]" >&2
  exit 1
fi

DUMP_FILE="$1"
MODE="${2:-restore}"

if [ ! -f "$DUMP_FILE" ]; then
  echo "Dump file not found: $DUMP_FILE" >&2
  exit 1
fi

if [ -f "${DUMP_FILE}.sha256" ]; then
  sha256sum -c "${DUMP_FILE}.sha256"
fi

pg_restore --list "$DUMP_FILE" >/dev/null

if [ "$MODE" = "--verify-only" ]; then
  VERIFY_DB="nawly_restore_verify_$(date -u +%s)"
  echo "[nawly-restore] Drilling non-destructive restore into temporary DB ${VERIFY_DB}..."
  createdb "$VERIFY_DB"
  trap 'dropdb --if-exists "$VERIFY_DB"' EXIT
  pg_restore --no-owner --no-privileges --dbname="$VERIFY_DB" "$DUMP_FILE"
  echo "[nawly-restore] Restore verification drill succeeded cleanly."
  exit 0
fi

echo "[nawly-restore] Restoring ${DUMP_FILE} into ${PGDATABASE}..."
pg_restore --clean --if-exists --no-owner --no-privileges --dbname="$PGDATABASE" "$DUMP_FILE"
echo "[nawly-restore] Restore completed."
