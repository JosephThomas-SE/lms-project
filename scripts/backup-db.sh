#!/usr/bin/env bash
set -euo pipefail

# Automated PostgreSQL custom-format backup with SHA-256 checksum sidecar.
# Uses local pg_dump when available, or falls back to Docker container sslms-postgres.

BACKUP_DIR="${BACKUP_DIR:-./backups}"
TIMESTAMP="$(date -u +%Y%m%d-%H%M%S)"
DUMP_FILE="${BACKUP_DIR}/sslms-${TIMESTAMP}.dump"
SHA_FILE="${DUMP_FILE}.sha256"

mkdir -p "${BACKUP_DIR}"

if command -v pg_dump >/dev/null 2>&1; then
  : "${MIGRATOR_DATABASE_URL:?Set MIGRATOR_DATABASE_URL to run pg_dump}"
  pg_dump -Fc --no-owner --no-privileges "${MIGRATOR_DATABASE_URL}" > "${DUMP_FILE}"
else
  CONTAINER="${PG_CONTAINER:-sslms-postgres}"
  DB_NAME="${POSTGRES_DB:-sslms}"
  DB_USER="${POSTGRES_USER:-lms_migrator}"
  docker exec "${CONTAINER}" pg_dump -U "${DB_USER}" -d "${DB_NAME}" -Fc --no-owner --no-privileges > "${DUMP_FILE}"
fi

sha256sum "${DUMP_FILE}" > "${SHA_FILE}"
echo "Backup created: ${DUMP_FILE}"
echo "Checksum saved: ${SHA_FILE}"
cat "${SHA_FILE}"
