#!/bin/sh
set -eu

# Official installer for the standalone Mailquilt Platform CLI (`mailquilt`).
# Usage:
#   curl -fsSL https://mailquilt.com/install.sh | sh
#   MAILQUILT_CLI_VERSION=v0.11.0 curl -fsSL https://mailquilt.com/install.sh | sh
#   MAILQUILT_INSTALL_DIR=/usr/local/bin curl -fsSL https://mailquilt.com/install.sh | sh

RELEASE_BASE_URL="${MAILQUILT_RELEASE_BASE_URL:-https://github.com/mailquilt/mailquilt/releases}"
INSTALL_DIR="${MAILQUILT_INSTALL_DIR:-${HOME}/.local/bin}"
REQUESTED_VERSION="${MAILQUILT_CLI_VERSION:-}"

die() {
  printf 'Error: %s\n' "$1" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Required command not found: $1"
}

detect_os() {
  raw_os="$(uname -s 2>/dev/null || true)"
  case "$raw_os" in
    Darwin) printf 'darwin' ;;
    Linux) printf 'linux' ;;
    *)
      die "Unsupported OS '${raw_os}'. On Windows, download mailquilt-cli-*-windows-x64.exe from ${RELEASE_BASE_URL}."
      ;;
  esac
}

detect_arch() {
  raw_arch="$(uname -m 2>/dev/null || true)"
  case "$raw_arch" in
    x86_64|amd64) printf 'x64' ;;
    arm64|aarch64) printf 'arm64' ;;
    *)
      die "Unsupported CPU architecture '${raw_arch}'. Supported architectures: x64, arm64."
      ;;
  esac
}

validate_version() {
  case "$1" in
    v[0-9]*.[0-9]*.[0-9]*)
      if printf '%s' "$1" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.+-]+)?$'; then
        return 0
      fi
      ;;
  esac
  die "Invalid release version '${1}'. Expected a tag like v0.11.0."
}

resolve_version() {
  if [ -n "$REQUESTED_VERSION" ]; then
    case "$REQUESTED_VERSION" in
      v*) resolved="$REQUESTED_VERSION" ;;
      *) resolved="v${REQUESTED_VERSION}" ;;
    esac
    validate_version "$resolved"
    printf '%s' "$resolved"
    return 0
  fi

  effective_url="$(curl -fsSI -o /dev/null -w '%{url_effective}' -L "${RELEASE_BASE_URL}/latest")" \
    || die "Failed to resolve latest release from ${RELEASE_BASE_URL}/latest"

  resolved="${effective_url##*/}"
  validate_version "$resolved"
  printf '%s' "$resolved"
}

compute_sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    die "Neither sha256sum nor shasum is installed; refusing to install without checksum verification."
  fi
}

need_cmd curl
need_cmd awk
need_cmd grep
need_cmd mktemp

os="$(detect_os)"
arch="$(detect_arch)"
version="$(resolve_version)"
asset="mailquilt-cli-${version}-${os}-${arch}"
download_base="${RELEASE_BASE_URL}/download/${version}"

tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT

binary_tmp="${tmp_dir}/${asset}"
sums_tmp="${tmp_dir}/SHA256SUMS"

printf 'Downloading %s...\n' "$asset"
curl -fsSL "${download_base}/${asset}" -o "$binary_tmp" \
  || die "Failed to download ${download_base}/${asset}"

curl -fsSL "${download_base}/SHA256SUMS" -o "$sums_tmp" \
  || die "Failed to download ${download_base}/SHA256SUMS"

expected_sha="$(awk -v target="$asset" '$2 == target || $2 == ("*" target) { print $1; exit }' "$sums_tmp")"
if [ -z "$expected_sha" ] || ! printf '%s' "$expected_sha" | grep -Eq '^[0-9a-fA-F]{64}$'; then
  die "No valid SHA-256 checksum found for ${asset} in SHA256SUMS."
fi

actual_sha="$(compute_sha256 "$binary_tmp")"
expected_lower="$(printf '%s' "$expected_sha" | tr '[:upper:]' '[:lower:]')"
actual_lower="$(printf '%s' "$actual_sha" | tr '[:upper:]' '[:lower:]')"

if [ "$actual_lower" != "$expected_lower" ]; then
  die "SHA-256 checksum mismatch for ${asset} (expected ${expected_lower}, got ${actual_lower})."
fi

mkdir -p "$INSTALL_DIR"
stage_path="${INSTALL_DIR}/.mailquilt.tmp.$$"
cp "$binary_tmp" "$stage_path"
chmod 0755 "$stage_path"
mv -f "$stage_path" "${INSTALL_DIR}/mailquilt"

printf 'Installed mailquilt %s to %s/mailquilt (SHA-256 verified).\n' "$version" "$INSTALL_DIR"

case ":${PATH:-}:" in
  *":${INSTALL_DIR}:"*) ;;
  *)
    printf 'Add %s to your PATH:\n  export PATH="%s:$PATH"\n' "$INSTALL_DIR" "$INSTALL_DIR"
    ;;
esac
