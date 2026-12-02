#!/bin/sh
set -eu

BACKUP_DIR="${BACKUP_DIR:-/backups}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
INTERVAL_SECONDS="${BACKUP_INTERVAL_SECONDS:-86400}"

CURRENT_TMP_FILE=""
CURRENT_SHA_TMP_FILE=""

cleanup() {
  if [ -n "${CURRENT_TMP_FILE:-}" ]; then
    rm -f "$CURRENT_TMP_FILE"
    CURRENT_TMP_FILE=""
  fi
  if [ -n "${CURRENT_SHA_TMP_FILE:-}" ]; then
    rm -f "$CURRENT_SHA_TMP_FILE"
    CURRENT_SHA_TMP_FILE=""
  fi
}

on_signal() {
  cleanup
  exit 1
}

trap cleanup EXIT
trap on_signal INT TERM

mkdir -p "$BACKUP_DIR"

run_backup() {
  STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
  TARGET_FILE="${BACKUP_DIR}/nawly_${PGDATABASE}_${STAMP}.dump"
  TMP_FILE="${TARGET_FILE}.tmp"
  SHA_TMP_FILE="${TARGET_FILE}.sha256.tmp"

  CURRENT_TMP_FILE="$TMP_FILE"
  CURRENT_SHA_TMP_FILE="$SHA_TMP_FILE"

  echo "[nawly-backup] Starting PostgreSQL dump -> ${TMP_FILE}"
  pg_dump --format=custom --compress=6 --no-owner --no-privileges --file="$TMP_FILE"

  # Verify archive TOC readability before promoting to final backup artifact
  pg_restore --list "$TMP_FILE" >/dev/null

  mv "$TMP_FILE" "$TARGET_FILE"
  CURRENT_TMP_FILE=""

  sha256sum "$TARGET_FILE" > "$SHA_TMP_FILE"
  mv "$SHA_TMP_FILE" "${TARGET_FILE}.sha256"
  CURRENT_SHA_TMP_FILE=""

  find "$BACKUP_DIR" -type f \( -name "*.dump" -o -name "*.sha256" -o -name "*.tmp" \) -mtime +"$RETENTION_DAYS" -delete
  echo "[nawly-backup] Completed and verified ${TARGET_FILE}"
}

if [ "${1:-}" = "--daemon" ]; then
  while true; do
    run_backup
    sleep "$INTERVAL_SECONDS"
  done
else
  run_backup
fi
