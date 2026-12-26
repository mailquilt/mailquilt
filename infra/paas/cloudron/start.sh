#!/bin/sh
set -eu

# Cloudron mounts persistent writable data at /app/data and runs the rest of
# the container root filesystem read-only.
DATA_DIR="/app/data"
SECRETS_FILE="${DATA_DIR}/secrets.env"
ENV_FILE="${DATA_DIR}/env"
LOCAL_STORAGE_DIR="${DATA_DIR}/storage"

mkdir -p "${LOCAL_STORAGE_DIR}"

# Generate AUTH_SECRET and ENCRYPTION_KEYS once on first boot and persist them
# inside /app/data so they survive updates and are included in Cloudron backups.
if [ ! -f "${SECRETS_FILE}" ]; then
  umask 077
  AUTH_SECRET_VALUE="$(openssl rand -base64 32 | tr -d '\n')"
  ENCRYPTION_KEY_VALUE="$(openssl rand -base64 32 | tr -d '\n')"
  cat > "${SECRETS_FILE}" <<EOF
AUTH_SECRET=${AUTH_SECRET_VALUE}
ENCRYPTION_KEYS=1:${ENCRYPTION_KEY_VALUE}
EOF
fi

chmod 0600 "${SECRETS_FILE}"

# Load persisted generated secrets first, then optional operator overrides
# edited via Cloudron File Manager (/app/data/env).
set -a
# shellcheck source=/dev/null
. "${SECRETS_FILE}"
if [ -f "${ENV_FILE}" ]; then
  # shellcheck source=/dev/null
  . "${ENV_FILE}"
fi
set +a

# Map Cloudron platform addon variables to Mailquilt's configuration contract.
if [ -z "${CLOUDRON_APP_ORIGIN:-}" ]; then
  echo "CLOUDRON_APP_ORIGIN is not set; refusing to boot." >&2
  exit 1
fi

if [ -z "${CLOUDRON_POSTGRESQL_URL:-}" ]; then
  echo "CLOUDRON_POSTGRESQL_URL is not set; enable the postgresql addon." >&2
  exit 1
fi

export APP_URL="${CLOUDRON_APP_ORIGIN}"
export DATABASE_URL="${CLOUDRON_POSTGRESQL_URL}"
export PORT="${PORT:-3000}"
export CLIENT_IP_HEADER="${CLIENT_IP_HEADER:-X-Real-IP}"

# Use Cloudron's persistent /app/data/storage volume automatically unless the
# operator configured S3_* object storage in /app/data/env (ADR 0031: S3_* and
# explicit STORAGE_LOCAL_DIR are mutually exclusive).
if [ -z "${S3_ENDPOINT:-}" ] && [ -z "${STORAGE_LOCAL_DIR:-}" ]; then
  export STORAGE_LOCAL_DIR="${LOCAL_STORAGE_DIR}"
fi

# Keep Bun temporary/cache writes off the read-only container filesystem.
export HOME="/tmp"
export TMPDIR="/tmp"

chown -R bun:bun "${LOCAL_STORAGE_DIR}"
chown bun:bun "${SECRETS_FILE}"

# Boot migrations run automatically inside Mailquilt behind an advisory lock.
exec su-exec bun:bun bun apps/server/dist/main.mjs
