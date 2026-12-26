#!/bin/sh
set -eu

# Cloudron mounts persistent writable data at /app/data and runs the rest of
# the container root filesystem read-only.
DATA_DIR="${CLOUDRON_DATA_DIR:-/app/data}"
SECRETS_FILE="${DATA_DIR}/secrets.env"
ENV_FILE="${DATA_DIR}/env"
LOCAL_STORAGE_DIR="${DATA_DIR}/storage"

TAB_CHAR="$(printf '\t')"
CR_CHAR="$(printf '\r')"

refuse_symlink() {
  target_path="$1"

  if [ -L "${target_path}" ]; then
    echo "Refusing symlink: ${target_path}" >&2
    exit 1
  fi
}

# Strict KEY=VALUE parser for /app/data/secrets.env and /app/data/env.
# Avoids POSIX `.` sourcing and `eval` so values containing $, backticks,
# semicolons, or spaces are exported verbatim without shell expansion.
load_env_file() {
  env_path="$1"

  refuse_symlink "${env_path}"

  if [ ! -f "${env_path}" ]; then
    echo "Expected regular file: ${env_path}" >&2
    exit 1
  fi

  line_no=0

  while IFS= read -r line || [ -n "${line}" ]; do
    line_no=$((line_no + 1))
    line="${line%"${CR_CHAR}"}"
    trimmed="${line}"

    while true; do
      case "${trimmed}" in
        " "*) trimmed="${trimmed# }" ;;
        "${TAB_CHAR}"*) trimmed="${trimmed#"${TAB_CHAR}"}" ;;
        *) break ;;
      esac
    done

    case "${trimmed}" in
      "" | \#*)
        continue
        ;;
      "export "* | "export${TAB_CHAR}"*)
        trimmed="${trimmed#export}"
        while true; do
          case "${trimmed}" in
            " "*) trimmed="${trimmed# }" ;;
            "${TAB_CHAR}"*) trimmed="${trimmed#"${TAB_CHAR}"}" ;;
            *) break ;;
          esac
        done
        ;;
    esac

    case "${trimmed}" in
      *=*)
        key="${trimmed%%=*}"
        value="${trimmed#*=}"
        ;;
      *)
        echo "Invalid line ${line_no} in ${env_path}: expected KEY=VALUE." >&2
        exit 1
        ;;
    esac

    case "${key}" in
      [ABCDEFGHIJKLMNOPQRSTUVWXYZ]*)
        ;;
      *)
        echo "Invalid variable name on line ${line_no} in ${env_path}." >&2
        exit 1
        ;;
    esac

    case "${key}" in
      *[!ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_]*)
        echo "Invalid variable name on line ${line_no} in ${env_path}." >&2
        exit 1
        ;;
    esac

    case "${value}" in
      \"*\")
        value="${value#\"}"
        value="${value%\"}"
        ;;
      \'*\')
        value="${value#\'}"
        value="${value%\'}"
        ;;
    esac

    export "${key}=${value}"
  done < "${env_path}"
}

uri_encode() {
  raw="$1"
  encoded=""

  while [ -n "${raw}" ]; do
    ch="${raw%"${raw#?}"}"
    raw="${raw#?}"
    case "${ch}" in
      [ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._~-])
        encoded="${encoded}${ch}"
        ;;
      *)
        hex="$(LC_ALL=C printf '%%%02X' "'${ch}")"
        encoded="${encoded}${hex}"
        ;;
    esac
  done

  printf '%s' "${encoded}"
}

resolve_database_url() {
  if [ -n "${CLOUDRON_POSTGRESQL_HOST:-}" ] &&
    [ -n "${CLOUDRON_POSTGRESQL_USERNAME:-}" ] &&
    [ -n "${CLOUDRON_POSTGRESQL_PASSWORD:-}" ] &&
    [ -n "${CLOUDRON_POSTGRESQL_DATABASE:-}" ]; then
    pg_user="$(uri_encode "${CLOUDRON_POSTGRESQL_USERNAME}")"
    pg_pass="$(uri_encode "${CLOUDRON_POSTGRESQL_PASSWORD}")"
    pg_db="$(uri_encode "${CLOUDRON_POSTGRESQL_DATABASE}")"
    pg_host="${CLOUDRON_POSTGRESQL_HOST}"
    pg_port="${CLOUDRON_POSTGRESQL_PORT:-5432}"

    case "${pg_host}" in
      \[*\])
        ;;
      *:*)
        pg_host="[${pg_host}]"
        ;;
    esac

    pg_query=""
    if [ -n "${CLOUDRON_POSTGRESQL_URL:-}" ]; then
      pg_url_after_at="${CLOUDRON_POSTGRESQL_URL##*@}"
      case "${pg_url_after_at}" in
        *"/${CLOUDRON_POSTGRESQL_DATABASE}?"*)
          pg_query_tail="${pg_url_after_at#*"/${CLOUDRON_POSTGRESQL_DATABASE}?"}"
          if [ -n "${pg_query_tail}" ]; then
            pg_query="?${pg_query_tail}"
          fi
          ;;
        *"/${pg_db}?"*)
          pg_query_tail="${pg_url_after_at#*"/${pg_db}?"}"
          if [ -n "${pg_query_tail}" ]; then
            pg_query="?${pg_query_tail}"
          fi
          ;;
      esac
    fi

    printf 'postgres://%s:%s@%s:%s/%s%s' \
      "${pg_user}" \
      "${pg_pass}" \
      "${pg_host}" \
      "${pg_port}" \
      "${pg_db}" \
      "${pg_query}"
    return 0
  fi

  if [ -z "${CLOUDRON_POSTGRESQL_URL:-}" ]; then
    echo "CLOUDRON_POSTGRESQL_URL is not set; enable the postgresql addon." >&2
    exit 1
  fi

  case "${CLOUDRON_POSTGRESQL_URL}" in
    postgres://* | postgresql://*)
      ;;
    *)
      echo "CLOUDRON_POSTGRESQL_URL must use a postgres:// or postgresql:// URI." >&2
      exit 1
      ;;
  esac

  case "${CLOUDRON_POSTGRESQL_URL}" in
    *[[:space:]]*)
      echo "CLOUDRON_POSTGRESQL_URL must not contain whitespace." >&2
      exit 1
      ;;
  esac

  printf '%s' "${CLOUDRON_POSTGRESQL_URL}"
}

if [ "${1:-}" = "sync-local-to-s3" ]; then
  shift
  refuse_symlink "${ENV_FILE}"
  if [ -e "${ENV_FILE}" ]; then
    load_env_file "${ENV_FILE}"
  fi
  export HOME="/tmp"
  export TMPDIR="/tmp"
  if [ "$#" -eq 0 ]; then
    exec su-exec bun:bun bun /app/apps/server/dist/main.mjs sync-local-to-s3 --source "${LOCAL_STORAGE_DIR}"
  fi
  exec su-exec bun:bun bun /app/apps/server/dist/main.mjs sync-local-to-s3 "$@"
fi

refuse_symlink "${LOCAL_STORAGE_DIR}"
refuse_symlink "${SECRETS_FILE}"
refuse_symlink "${ENV_FILE}"

mkdir -p "${LOCAL_STORAGE_DIR}"

# Generate AUTH_SECRET and ENCRYPTION_KEYS once on first boot atomically inside
# a private subshell so interrupted boots cannot leave truncated files and the
# bun runtime never inherits umask 077. /app/data/secrets.env stays root:root
# (0600) because start.sh exports the variables before dropping privileges.
if [ ! -e "${SECRETS_FILE}" ]; then
  (
    umask 077
    tmp_secrets="$(mktemp "${DATA_DIR}/.secrets.env.XXXXXX")"
    trap 'rm -f "${tmp_secrets}"' EXIT INT TERM
    auth_secret_value="$(openssl rand -base64 32 | tr -d '\n')"
    encryption_key_value="$(openssl rand -base64 32 | tr -d '\n')"
    if [ -z "${auth_secret_value}" ] || [ -z "${encryption_key_value}" ]; then
      echo "Failed to generate secrets." >&2
      exit 1
    fi
    printf 'AUTH_SECRET=%s\nENCRYPTION_KEYS=1:%s\n' \
      "${auth_secret_value}" \
      "${encryption_key_value}" > "${tmp_secrets}"
    chmod 0600 "${tmp_secrets}"
    mv -f "${tmp_secrets}" "${SECRETS_FILE}"
    trap - EXIT INT TERM
  )
fi

if [ ! -f "${SECRETS_FILE}" ]; then
  echo "Expected regular file: ${SECRETS_FILE}" >&2
  exit 1
fi

chmod 0600 "${SECRETS_FILE}"

# Load persisted generated secrets first, then optional operator overrides
# edited via Cloudron File Manager (/app/data/env).
load_env_file "${SECRETS_FILE}"
if [ -e "${ENV_FILE}" ]; then
  load_env_file "${ENV_FILE}"
fi

# Map Cloudron platform addon variables to Mailquilt's configuration contract.
if [ -z "${CLOUDRON_APP_ORIGIN:-}" ]; then
  echo "CLOUDRON_APP_ORIGIN is not set; refusing to boot." >&2
  exit 1
fi

DATABASE_URL_VALUE="$(resolve_database_url)"

export APP_URL="${CLOUDRON_APP_ORIGIN}"
export DATABASE_URL="${DATABASE_URL_VALUE}"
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

# Boot migrations run automatically inside Mailquilt behind an advisory lock.
exec su-exec bun:bun bun /app/apps/server/dist/main.mjs
