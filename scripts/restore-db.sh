#!/usr/bin/env bash
set -euo pipefail

# Verifies SHA-256 checksum and restores a custom-format PostgreSQL dump into a target database.

DUMP_FILE="${1:?Usage: ./scripts/restore-db.sh <path-to-dump-file> [target-db-url-or-name]}"
SHA_FILE="${DUMP_FILE}.sha256"
TARGET="${2:-}"

if [[ ! -f "${DUMP_FILE}" ]]; then
  echo "ERROR: Dump file not found: ${DUMP_FILE}" >&2
  exit 1
fi

if [[ -f "${SHA_FILE}" ]]; then
  sha256sum -c "${SHA_FILE}"
else
  echo "WARNING: Checksum file ${SHA_FILE} not found; skipping integrity verification." >&2
fi

if command -v pg_restore >/dev/null 2>&1; then
  TARGET_URL="${TARGET:-${RESTORE_DATABASE_URL:?Set RESTORE_DATABASE_URL or pass target DB URL}}"
  pg_restore --exit-on-error --no-owner --no-privileges --clean --if-exists -d "${TARGET_URL}" "${DUMP_FILE}"
  psql "${TARGET_URL}" -c "SELECT 'dioceses' AS tbl, count(*) FROM dioceses UNION ALL SELECT 'churches', count(*) FROM churches UNION ALL SELECT 'titles', count(*) FROM titles UNION ALL SELECT 'copies', count(*) FROM copies;"
else
  CONTAINER="${PG_CONTAINER:-sslms-postgres}"
  DB_NAME="${TARGET:-sslms_restore_test}"
  DB_USER="${POSTGRES_USER:-lms_migrator}"
  docker exec "${CONTAINER}" psql -U "${DB_USER}" -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${DB_NAME}\";"
  docker exec "${CONTAINER}" psql -U "${DB_USER}" -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${DB_NAME}\";"
  docker exec -i "${CONTAINER}" pg_restore -U "${DB_USER}" -d "${DB_NAME}" --exit-on-error --no-owner --no-privileges < "${DUMP_FILE}"
  docker exec "${CONTAINER}" psql -U "${DB_USER}" -d "${DB_NAME}" -c "SELECT 'dioceses' AS tbl, count(*) FROM dioceses UNION ALL SELECT 'churches', count(*) FROM churches UNION ALL SELECT 'titles', count(*) FROM titles UNION ALL SELECT 'copies', count(*) FROM copies UNION ALL SELECT 'audit_logs', count(*) FROM audit_logs;"
fi

echo "Restore verification complete."
