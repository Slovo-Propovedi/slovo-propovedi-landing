#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# APK Refresh Script — slovo-propovedi-landing
# =============================================================================
# Runs ON the VPS as the unprivileged `slovo` user inside a sandboxed systemd
# unit (also manually startable). Fetches the latest mobile release from
# Forgejo (primary), then the GitHub mirror, verifies
# the archive AND the APK signing certificate, and atomically places the APK +
# latest.json into the landing's read-only bind-mount dir. Triggered twice daily by slovo-landing-refresh.timer
# and once after each deploy by the release workflow.
#
# Sources are tried IN ORDER; the first fully-successful one wins. If none
# succeeds the script exits 1 and leaves the previous state untouched. If the
# already-served version matches the latest release, the script exits 0 early
# without re-downloading the ~30MB archive. A notes-only release (the mobile
# pipeline's OTA-only mode: no APK asset at all) exits 0 with a log line — there
# is nothing to refresh, and falling through to a mirror would serve an OLDER
# release as "latest".
#
# A release MAY carry a second asset, `slovo-propovedi-tv-vX.Y.Z.zip` (the
# Android TV build). When present it is fetched from the same source, run
# through the same archive bounds and pinned-signer check, and published as
# `slovo-propovedi-tv-vX.Y.Z.apk`; latest.json then gains a `tv` object. When
# absent the phone flow is unchanged and latest.json has no `tv` field — the
# landing then serves the regular APK to TV visitors too. Until the mobile
# release workflow starts attaching the TV archive this is a no-op path.
# =============================================================================

# --- Env file ---
# The systemd unit passes /etc/default/slovo-landing via EnvironmentFile=. For
# manual runs the same file is read here as DATA — never sourced as shell, so a
# value containing `$(...)` cannot execute. Only known keys are taken, and a
# variable already set in the environment wins. Missing file is NOT an error —
# the required-variable check below fails fast instead.
ENV_FILE="${ENV_FILE:-/etc/default/slovo-landing}"
load_env_file() {
  local key value
  [ -r "$1" ] || return 0
  while IFS='=' read -r key value || [ -n "$key" ]; do
    case "$key" in
      REPOSITORY_URL|REPOSITORY_OWNER|MIRROR_GITHUB_URL|MOBILE_REPOSITORY_NAME|APK_SIGNER_SHA256) ;;
      *) continue ;;
    esac
    [ -n "${!key:-}" ] && continue
    printf -v "$key" '%s' "$value"
    export "${key?}"
  done < "$1"
}
load_env_file "$ENV_FILE"

# --- Required configuration (fail fast, no production defaults) ---
require_env() {
  if [ -z "${!1:-}" ]; then
    echo "ERROR: $1 is required. Set it in $ENV_FILE (ENV_FILE overridable) or in the environment." >&2
    MISSING_ENV=1
  fi
}
MISSING_ENV=0
require_env REPOSITORY_URL
require_env REPOSITORY_OWNER
require_env MIRROR_GITHUB_URL
require_env MOBILE_REPOSITORY_NAME
require_env APK_SIGNER_SHA256
if [ "$MISSING_ENV" -ne 0 ]; then
  echo "ERROR: missing required environment variables — aborting" >&2
  exit 1
fi

# Repository coordinates (read from the env file / environment, written by the
# release deploy from runner-derived and org-variable values — same contract
# as the image build): the primary is a bare https origin plus a plain slug
# owner; each mirror travels as ONE https URL whose only path segment is the
# owner. They are built into API URLs and handed to curl, so anything else is
# a misconfiguration.
for var in REPOSITORY_URL; do
  if ! printf '%s' "${!var}" | grep -Eq '^https://[A-Za-z0-9.-]+(:[0-9]+)?$'; then
    echo "ERROR: $var must be a bare https origin, no path (got '${!var}')" >&2
    exit 1
  fi
done
for var in MIRROR_GITHUB_URL; do
  if ! printf '%s' "${!var}" | grep -Eq '^https://[A-Za-z0-9.-]+(:[0-9]+)?/[A-Za-z0-9][A-Za-z0-9._-]*$'; then
    echo "ERROR: $var must be an https URL with the owner as its only path segment, e.g. https://github.com/Slovo-Propovedi (got '${!var}')" >&2
    exit 1
  fi
done
for var in REPOSITORY_OWNER MOBILE_REPOSITORY_NAME; do
  if ! printf '%s' "${!var}" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]*$'; then
    echo "ERROR: $var must be a plain org/repo slug (got '${!var}')" >&2
    exit 1
  fi
done

# --- Pinned APK signing certificate(s) ---
# APK_SIGNER_SHA256: SHA-256 of the mobile release key's certificate (64 hex,
# as printed by `apksigner verify --print-certs`), or a comma-separated list
# while a key rotation is in progress. Public by nature: it is embedded in every
# signed APK and published in the mobile repo's public/.well-known/
# assetlinks.json. An APK from ANY source not signed with one of these
# certificates is never served — a compromised release host or mirror cannot
# push a foreign APK to new installs. Fail-closed: a missing or malformed value
# stops the script instead of skipping the check.
APK_SIGNER_SHA256="$(printf '%s' "$APK_SIGNER_SHA256" | tr -d '[:space:]' | tr 'A-F' 'a-f')"
if ! printf '%s' "$APK_SIGNER_SHA256" | grep -Eq '^[0-9a-f]{64}(,[0-9a-f]{64})*$'; then
  echo "ERROR: APK_SIGNER_SHA256 must be one or more comma-separated 64-hex SHA-256 digests" >&2
  exit 1
fi

# --- Configuration (override via env) ---
APK_DIR="${APK_DIR:-/slovo/landing/apk}"
KEEP_VERSIONS="${KEEP_VERSIONS:-3}"
TIMEOUT="${TIMEOUT:-120}"
# Zip-bomb guard: the release archive holds one ~50MB APK.
MAX_UNZIPPED_BYTES="${MAX_UNZIPPED_BYTES:-314572800}"
MAX_ZIP_ENTRIES="${MAX_ZIP_ENTRIES:-20}"

# Release API endpoints. GitHub's API host is fixed.
# Owner-bearing mirror URL: the owner is derived from the single URL, so a host
# or owner rename is a variable change, not a script change.
GITHUB_ORG="${MIRROR_GITHUB_URL##*/}"
REPOSITORY_API="$REPOSITORY_URL/api/v1/repos/$REPOSITORY_OWNER/$MOBILE_REPOSITORY_NAME/releases/latest"
GITHUB_API="https://api.github.com/repos/$GITHUB_ORG/$MOBILE_REPOSITORY_NAME/releases/latest"

# jq filters selecting the two zip assets of a release and its checksum asset.
# Names (not URLs) are matched so a mirrored host cannot smuggle a
# differently-shaped asset in: the phone asset is
# `slovo-propovedi-v<version>.zip`, the optional TV asset is
# `slovo-propovedi-tv-v<version>.zip`. They cannot overlap (`v` vs `tv` follows
# the `slovo-propovedi-` prefix). The sums asset is matched as the exact name
# `SHA256SUMS.txt`, case-insensitively — the same contract the mobile updater
# uses; a release without it fails the source (fail-closed).
PHONE_ZIP_SELECT='.assets[] | select(.name | test("^slovo-propovedi-v[0-9][^/]*\\.zip$"))'
TV_ZIP_SELECT='.assets[] | select(.name | test("^slovo-propovedi-tv-v[0-9][^/]*\\.zip$"))'
SUMS_SELECT='.assets[] | select((.name | ascii_downcase) == "sha256sums.txt")'

# https only, including every redirect, and an explicit User-Agent: GitHub's
# API requires one.
CURL_PROTO=(--proto '=https' --proto-redir '=https' --user-agent 'slovo-propovedi-landing-refresh')

# --- Concurrency guard (single refresh at a time) ---
mkdir -p "$APK_DIR"
exec 9>"$APK_DIR/.refresh.lock"
flock -n 9 || { echo "another refresh is running"; exit 0; }

# --- Stale temp cleanup + temp workspace ---
# NOTE: WORKDIR (not TMPDIR) to avoid shadowing the env var of the same name
# which some tools (e.g. mktemp) honour.
rm -f "$APK_DIR"/.tmp-* 2>/dev/null || true
WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

# --- Prerequisites ---
# Installed by vps-deploy.sh (as root); this unprivileged script only checks.
for cmd in curl jq unzip sha256sum sort apksigner; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ERROR: prerequisite '$cmd' is missing — re-run the landing deploy (vps-deploy.sh installs it)" >&2
    exit 1
  fi
done

# =============================================================================
# verify_apk_signature <apk>
#   apksigner must verify the APK, it must carry exactly one signer
#   certificate, and that certificate must be one of the pinned digests.
# =============================================================================
verify_apk_signature() {
  local output digests
  if ! output="$(apksigner verify --print-certs "$1" 2>/dev/null)"; then
    return 1
  fi
  digests="$(printf '%s\n' "$output" \
    | sed -n 's/.*[Ss]igner.*certificate SHA-256 digest: *\([0-9A-Fa-f]\{64\}\).*/\1/p' \
    | tr 'A-F' 'a-f' | sort -u)"
  # Empty or multiple distinct signers never match a single 64-hex digest.
  printf '%s' "$digests" | grep -Eqx '[0-9a-f]{64}' || return 1
  case ",$APK_SIGNER_SHA256," in
    *",$digests,"*) return 0 ;;
    *) return 1 ;;
  esac
}

# =============================================================================
# fetch_verified_apk <name> <kind> <asset_name> <asset_url> <asset_size>
#   Downloads ONE release zip over https, enforces the downloaded size and the
#   zip-bomb bounds, extracts it into a fresh per-kind dir (zip-slip safe),
#   locates exactly one APK and verifies its signing certificate. Shared by the
#   phone and TV assets so both get identical bounds and signature pinning.
#   On success sets VERIFIED_APK_FILE and returns 0; logs why and returns
#   non-zero on any violation.
# =============================================================================
fetch_verified_apk() {
  local name="$1" kind="$2" asset_name="$3" asset_url="$4" asset_size="$5"
  local download_file="$WORKDIR/$kind.zip"
  local exdir="$WORKDIR/extract-$kind"

  # --- download + verify size ---
  echo "  [$name] downloading $kind archive $asset_name..."
  if ! curl -fsSL "${CURL_PROTO[@]}" --max-time "$TIMEOUT" -o "$download_file" --url "$asset_url" 2>/dev/null; then
    echo "  [$name] $kind download failed"
    return 1
  fi
  if [ -n "$asset_size" ]; then
    local actual_size
    actual_size="$(stat -c %s "$download_file")"
    if [ "$actual_size" -ne "$asset_size" ]; then
      echo "  [$name] $kind size mismatch: got $actual_size, expected $asset_size"
      return 1
    fi
  fi

  # --- zip-bomb guard: bound entry count and total uncompressed size ---
  local zip_listing zip_bytes zip_entries
  if ! zip_listing="$(unzip -l "$download_file" 2>/dev/null | tail -n 1)"; then
    echo "  [$name] cannot list $kind archive"
    return 1
  fi
  zip_bytes="$(printf '%s' "$zip_listing" | awk '{print $1}')"
  zip_entries="$(printf '%s' "$zip_listing" | awk '{print $2}')"
  if ! [[ "$zip_bytes" =~ ^[0-9]+$ && "$zip_entries" =~ ^[0-9]+$ ]] \
     || [ "$zip_bytes" -gt "$MAX_UNZIPPED_BYTES" ] || [ "$zip_entries" -gt "$MAX_ZIP_ENTRIES" ]; then
    echo "  [$name] $kind archive too large or malformed ($zip_entries entries, $zip_bytes bytes)"
    return 1
  fi

  # --- unzip into empty subdir (zip-slip safe) ---
  # Fresh dir per asset kind: a previous attempt may have failed AFTER
  # extracting (e.g. a rejected signature), and reusing its dir would make
  # unzip prompt.
  rm -rf "$exdir"
  mkdir -p "$exdir"
  if ! unzip -q "$download_file" -d "$exdir" < /dev/null; then
    echo "  [$name] $kind unzip failed"
    return 1
  fi

  # --- locate exactly one APK (spaces handled) ---
  local apk_file=""
  while IFS= read -r -d '' f; do
    if [ -n "$apk_file" ]; then
      echo "  [$name] multiple .apk files found in $kind archive"
      return 1
    fi
    apk_file="$f"
  done < <(find "$exdir" -type f -name '*.apk' -print0)

  if [ -z "$apk_file" ]; then
    echo "  [$name] no .apk file found in $kind archive"
    return 1
  fi

  # --- signing certificate must be the pinned release key ---
  if ! verify_apk_signature "$apk_file"; then
    echo "  [$name] $kind APK signature check FAILED — not signed with the pinned release certificate; refusing to serve it"
    return 1
  fi

  VERIFIED_APK_FILE="$apk_file"
  return 0
}

# --- Global state set by a successful source ---
RELEASE_VERSION=""
RELEASE_HTML_URL=""
APK_SOURCE_FILE=""
TV_AVAILABLE=0
TV_SOURCE_FILE=""
SUMS_SOURCE_FILE=""
VERIFIED_APK_FILE=""

# =============================================================================
# served_tv_matches <version> <tv_count>
#   Does the already-served state carry exactly the TV artifact a refresh for
#   this release would produce? `tv_count` is the number of TV zip assets in
#   the release (0 or 1). latest.json without a `tv` field matches only a
#   release without a TV asset; otherwise the tv file must be the published
#   one for this version AND still on disk — a stale/missing tv entry must not
#   short-circuit the refresh.
# =============================================================================
served_tv_matches() {
  local version="$1" tv_count="$2" served
  served="$(jq -r '.tv.filename // empty' "$APK_DIR/latest.json" 2>/dev/null || true)"
  if [ "$tv_count" -eq 0 ]; then
    [ -z "$served" ]
    return
  fi
  [ "$served" = "slovo-propovedi-tv-v$version.apk" ] && [ -f "$APK_DIR/$served" ]
}

# =============================================================================
# served_zips_present <version> <tv_count>
#   Are the release zips + SHA256SUMS.txt for this version already on disk?
#   The mobile updater downloads and verifies the release zip from the landing,
#   so a served state from before zips were published (or with a missing file)
#   is NOT up to date and must not short-circuit the refresh.
# =============================================================================
served_zips_present() {
  local version="$1" tv_count="$2"
  [ -f "$APK_DIR/slovo-propovedi-v$version.zip" ] || return 1
  [ -f "$APK_DIR/SHA256SUMS.txt" ] || return 1
  if [ "$tv_count" -eq 1 ]; then
    [ -f "$APK_DIR/slovo-propovedi-tv-v$version.zip" ] || return 1
  fi
  return 0
}

# =============================================================================
# read_sums_row <sums_file> <filename>
#   Prints the lowercase sha256 hex for `filename` from a standard `sha256sum`
#   file ("<hex>  <filename>" or "<hex> *<filename>"), matching the mobile
#   client's parser. Empty output when the row is absent, malformed or
#   duplicated (ambiguous rows are never guessed).
# =============================================================================
read_sums_row() {
  local sums_file="$1" target_name
  target_name="$(printf '%s' "$2" | tr 'A-Z' 'a-z')"
  awk -v target="$target_name" '
    {
      line = $0
      sub(/\r$/, "", line)
      gsub(/^[ \t]+|[ \t]+$/, "", line)
      if (split(line, fields, /[ \t]+/) != 2) next
      hex = tolower(fields[1])
      name = fields[2]
      sub(/^\*/, "", name)
      if (length(hex) != 64 || hex !~ /^[0-9a-f]+$/) next
      if (tolower(name) != target) next
      if (found != "") { found = ""; exit }
      found = hex
    }
    END { if (found != "") printf "%s", found }
  ' "$sums_file"
}

# =============================================================================
# process_source <name> <api> <auth_header> <extra_header>
#   Fetches + validates the release, downloads the zip, unzips it, and locates
#   the single APK. On full success sets the globals above and returns 0;
#   otherwise logs why and returns non-zero so the next source is tried.
#   Special case: returns 2 when the newest release has NO APK zip asset — an
#   OTA-only release. The caller stops there instead of trying older mirrors.
# =============================================================================
process_source() {
  local name="$1" api="$2" auth="$3" extra="$4"
  local http_code json_file
  json_file="$(mktemp)"

  # --- fetch release JSON ---
  # curl's -w '%{http_code}' prints "000" for a network failure and the real
  # code (e.g. "404") for an HTTP error even with -f, so the code alone
  # distinguishes the two cases.
  local curl_args=(-fsS "${CURL_PROTO[@]}" --max-time "$TIMEOUT" -o "$json_file" -w '%{http_code}')
  if [ -n "$auth" ]; then curl_args+=(-H "$auth"); fi
  if [ -n "$extra" ]; then curl_args+=(-H "$extra"); fi
  curl_args+=(--url "$api")

  http_code="$(curl "${curl_args[@]}" 2>/dev/null || true)"
  if [ -z "$http_code" ]; then
    http_code="000"
  fi

  if [ "$http_code" = "000" ]; then
    echo "  [$name] network failure"
    rm -f "$json_file"
    return 1
  fi

  if [ "$http_code" = "401" ] || [ "$http_code" = "403" ]; then
    # Public repositories need no auth: 401/403 means rate-limited or blocked.
    echo "  [$name] HTTP $http_code (rate-limited or forbidden)"
    rm -f "$json_file"
    return 1
  fi

  if [ "$http_code" -ge 400 ]; then
    echo "  [$name] HTTP $http_code"
    rm -f "$json_file"
    return 1
  fi

  if ! jq -e . "$json_file" >/dev/null 2>&1; then
    echo "  [$name] invalid JSON"
    rm -f "$json_file"
    return 1
  fi

  # --- parse + validate (parse, don't validate) ---
  local tag count asset_name asset_url asset_size html_url
  tag="$(jq -r '.tag_name // empty' "$json_file")"
  if [ -z "$tag" ] || ! printf '%s' "$tag" | grep -Eq '^v?[0-9]+\.[0-9]+\.[0-9]+$'; then
    echo "  [$name] tag_name '$tag' is not semver"
    rm -f "$json_file"
    return 1
  fi

  count="$(jq "[$PHONE_ZIP_SELECT] | length" "$json_file")" || {
    echo "  [$name] could not inspect assets"
    rm -f "$json_file"
    return 1
  }
  if [ "$count" -eq 0 ]; then
    # Notes-only release: the mobile pipeline publishes JS-only releases with
    # no APK asset (delivered through OTA). Nothing to refresh here.
    echo "  [$name] latest release has no APK zip asset — OTA-only release, nothing to refresh"
    rm -f "$json_file"
    return 2
  fi
  if [ "$count" -ne 1 ]; then
    echo "  [$name] expected exactly one matching zip asset, found $count"
    rm -f "$json_file"
    return 1
  fi

  asset_name="$(jq -r "[$PHONE_ZIP_SELECT][0].name" "$json_file")"
  asset_url="$(jq -r "[$PHONE_ZIP_SELECT][0].browser_download_url" "$json_file")"
  asset_size="$(jq -r "[$PHONE_ZIP_SELECT][0].size // empty" "$json_file")"
  html_url="$(jq -r '.html_url // empty' "$json_file")"

  # --- required checksum asset (fail-closed) ---
  # The mobile updater verifies a downloaded zip against SHA256SUMS.txt and
  # refuses unverified downloads; a release without the sums asset cannot be
  # published here, so this source fails and the next one is tried.
  local sums_count sums_asset_name="" sums_asset_url="" sums_asset_size=""
  sums_count="$(jq "[$SUMS_SELECT] | length" "$json_file")" || {
    echo "  [$name] could not inspect SHA256SUMS assets"
    rm -f "$json_file"
    return 1
  }
  if [ "$sums_count" -ne 1 ]; then
    echo "  [$name] expected exactly one SHA256SUMS.txt asset, found $sums_count"
    rm -f "$json_file"
    return 1
  fi
  sums_asset_name="$(jq -r "[$SUMS_SELECT][0].name" "$json_file")"
  sums_asset_url="$(jq -r "[$SUMS_SELECT][0].browser_download_url" "$json_file")"
  sums_asset_size="$(jq -r "[$SUMS_SELECT][0].size // empty" "$json_file")"

  # --- optional TV asset of the same release ---
  # 0 = not attached yet (the mobile workflow starts shipping it later), 1 =
  # exactly one. More than one is ambiguous and never guessed.
  local tv_count tv_asset_name="" tv_asset_url="" tv_asset_size=""
  tv_count="$(jq "[$TV_ZIP_SELECT] | length" "$json_file")" || {
    echo "  [$name] could not inspect TV assets"
    rm -f "$json_file"
    return 1
  }
  if [ "$tv_count" -gt 1 ]; then
    echo "  [$name] expected at most one TV zip asset, found $tv_count"
    rm -f "$json_file"
    return 1
  fi
  if [ "$tv_count" -eq 1 ]; then
    tv_asset_name="$(jq -r "[$TV_ZIP_SELECT][0].name" "$json_file")"
    tv_asset_url="$(jq -r "[$TV_ZIP_SELECT][0].browser_download_url" "$json_file")"
    tv_asset_size="$(jq -r "[$TV_ZIP_SELECT][0].size // empty" "$json_file")"
  fi
  rm -f "$json_file"

  local version="${tag#v}"

  # --- early no-op: already serving this version? ---
  # Mobile releases are tag-driven: a given version is published exactly once
  # and never re-published, so version equality alone proves the served APK is
  # the latest. The TV half of the check matters once the mobile workflow
  # attaches TV archives: a served phone APK without the matching `tv` entry
  # (or with a stale one) is NOT up to date, so the refresh must not exit here.
  # (The post-download sha256 deep check below still catches the case where
  # versions differ but content is identical, avoiding republish churn.) This
  # avoids re-downloading the ~30MB archive on every timer run.
  local current_version
  current_version="$(jq -r '.version // empty' "$APK_DIR/latest.json" 2>/dev/null || true)"
  if [ -n "$current_version" ] && [ "$current_version" = "$version" ] \
     && [ -f "$APK_DIR/slovo-propovedi-v$version.apk" ] \
     && served_tv_matches "$version" "$tv_count" \
     && served_zips_present "$version" "$tv_count"; then
    echo ">> Up to date (v$version already served); nothing to do"
    exit 0
  fi

  # The asset URLs come from remote JSON: accept https only, and pass them via
  # --url so a value starting with `-` can never be parsed as a curl option.
  if ! printf '%s' "$asset_url" | grep -Eq '^https://[^[:space:]]+$'; then
    echo "  [$name] asset URL is not https: '$asset_url'"
    return 1
  fi
  if [ "$tv_count" -eq 1 ] && ! printf '%s' "$tv_asset_url" | grep -Eq '^https://[^[:space:]]+$'; then
    echo "  [$name] TV asset URL is not https: '$tv_asset_url'"
    return 1
  fi
  if ! printf '%s' "$sums_asset_url" | grep -Eq '^https://[^[:space:]]+$'; then
    echo "  [$name] SHA256SUMS URL is not https: '$sums_asset_url'"
    return 1
  fi

  # --- phone APK: download, bounds, signer ---
  if ! fetch_verified_apk "$name" phone "$asset_name" "$asset_url" "$asset_size"; then
    return 1
  fi
  local phone_apk="$VERIFIED_APK_FILE"

  # --- TV APK (optional): identical bounds and the same pinned signer ---
  # A present-but-invalid TV archive fails the source instead of publishing a
  # half-release (phone updated, TV missing or mismatched).
  TV_AVAILABLE=0
  TV_SOURCE_FILE=""
  if [ "$tv_count" -eq 1 ]; then
    if ! fetch_verified_apk "$name" tv "$tv_asset_name" "$tv_asset_url" "$tv_asset_size"; then
      echo "  [$name] TV APK rejected — refusing to publish a partial release"
      return 1
    fi
    TV_AVAILABLE=1
    TV_SOURCE_FILE="$VERIFIED_APK_FILE"
  fi

  # --- SHA256SUMS.txt: download (fail-closed for the mobile updater) ---
  local sums_file="$WORKDIR/SHA256SUMS.txt" sums_actual_size
  echo "  [$name] downloading SHA256SUMS.txt ($sums_asset_name)..."
  if ! curl -fsSL "${CURL_PROTO[@]}" --max-time "$TIMEOUT" -o "$sums_file" --url "$sums_asset_url" 2>/dev/null; then
    echo "  [$name] SHA256SUMS.txt download failed"
    return 1
  fi
  if [ -n "$sums_asset_size" ]; then
    sums_actual_size="$(stat -c %s "$sums_file")"
    if [ "$sums_actual_size" -ne "$sums_asset_size" ]; then
      echo "  [$name] SHA256SUMS.txt size mismatch: got $sums_actual_size, expected $sums_asset_size"
      return 1
    fi
  fi

  # --- SHA256SUMS.txt must cover the published zips (fail-closed) ---
  # A sums file without rows for the zips we publish would pass the download
  # checks and break every mobile update until the next release.
  local phone_zip_name="slovo-propovedi-v$version.zip"
  local tv_zip_name="slovo-propovedi-tv-v$version.zip"
  if ! grep -Fq "$phone_zip_name" "$sums_file"; then
    echo "  [$name] sums missing phone zip row ($phone_zip_name)"
    return 1
  fi
  if [ "$tv_count" -eq 1 ] && ! grep -Fq "$tv_zip_name" "$sums_file"; then
    echo "  [$name] sums missing TV zip row ($tv_zip_name)"
    return 1
  fi

  # Defense in depth: each sums row must match the zip we actually downloaded.
  local phone_zip_sha phone_zip_row_sha
  phone_zip_sha="$(sha256sum "$WORKDIR/phone.zip" | awk '{print $1}')"
  phone_zip_row_sha="$(read_sums_row "$sums_file" "$phone_zip_name")"
  if [ -z "$phone_zip_row_sha" ] || [ "$phone_zip_row_sha" != "$phone_zip_sha" ]; then
    echo "  [$name] sums row does not match downloaded phone zip"
    return 1
  fi
  if [ "$tv_count" -eq 1 ]; then
    local tv_zip_sha tv_zip_row_sha
    tv_zip_sha="$(sha256sum "$WORKDIR/tv.zip" | awk '{print $1}')"
    tv_zip_row_sha="$(read_sums_row "$sums_file" "$tv_zip_name")"
    if [ -z "$tv_zip_row_sha" ] || [ "$tv_zip_row_sha" != "$tv_zip_sha" ]; then
      echo "  [$name] sums row does not match downloaded TV zip"
      return 1
    fi
  fi

  # --- success ---
  RELEASE_VERSION="$version"
  RELEASE_HTML_URL="$html_url"
  APK_SOURCE_FILE="$phone_apk"
  SUMS_SOURCE_FILE="$sums_file"
  if [ "$tv_count" -eq 1 ]; then
    echo "  [$name] OK: v$version ($asset_name + $tv_asset_name)"
  else
    echo "  [$name] OK: v$version ($asset_name)"
  fi
  return 0
}

# --- Try sources in order; first success wins ---
# NO_APK_RELEASE latches when a source reports an OTA-only release (no APK
# asset); the chain stops on the next elif instead of falling through to a
# mirror that would only serve an OLDER release.
NO_APK_RELEASE=0
try_source() {
  local status=0
  process_source "$@" || status=$?
  if [ "$status" -eq 2 ]; then
    NO_APK_RELEASE=1
  fi
  return "$status"
}

echo ">> Fetching latest mobile release..."
if try_source "forgejo-anon" "$REPOSITORY_API" "" ""; then
  :
elif [ "$NO_APK_RELEASE" -eq 1 ]; then
  :
elif try_source "github-anon" "$GITHUB_API" "" "Accept: application/vnd.github+json"; then
  :
elif [ "$NO_APK_RELEASE" -eq 1 ]; then
  :
else
  echo "ERROR: no release source succeeded; leaving previous state untouched" >&2
  exit 1
fi

if [ "$NO_APK_RELEASE" -eq 1 ]; then
  echo ">> Latest release has no APK asset — OTA-only release, nothing to refresh"
  exit 0
fi

# --- SHA-256 deep check (versions differ but content may be identical) ---
echo ">> Verifying SHA-256..."
SHA256="$(sha256sum "$APK_SOURCE_FILE" | awk '{print $1}')"
TV_SHA256=""
if [ "$TV_AVAILABLE" -eq 1 ]; then
  TV_SHA256="$(sha256sum "$TV_SOURCE_FILE" | awk '{print $1}')"
fi

existing_sha="$(jq -r '.sha256 // empty' "$APK_DIR/latest.json" 2>/dev/null || true)"
existing_file="$(jq -r '.filename // empty' "$APK_DIR/latest.json" 2>/dev/null || true)"
# Content equality alone is not enough: the TV half of the served state must
# match this release too, otherwise republish (latest.json gains/loses `tv`).
if [ -n "$existing_sha" ] && [ "$existing_sha" = "$SHA256" ] \
   && [ -n "$existing_file" ] && [ -f "$APK_DIR/$existing_file" ] \
   && served_tv_matches "$RELEASE_VERSION" "$TV_AVAILABLE" \
   && served_zips_present "$RELEASE_VERSION" "$TV_AVAILABLE"; then
  echo ">> Up to date (sha256 $SHA256 already served); nothing to do"
  exit 0
fi

# --- Atomic placement ---
echo ">> Installing v$RELEASE_VERSION..."
target_name="slovo-propovedi-v$RELEASE_VERSION.apk"
cp "$APK_SOURCE_FILE" "$APK_DIR/.tmp-$$.apk"
mv -f "$APK_DIR/.tmp-$$.apk" "$APK_DIR/$target_name"
chmod 0644 "$APK_DIR/$target_name"

# The TV APK is published next to the phone APK under its own version-derived
# name, so `/apk/slovo-propovedi-tv-vX.Y.Z.apk` is immutable and cacheable.
tv_target_name=""
if [ "$TV_AVAILABLE" -eq 1 ]; then
  tv_target_name="slovo-propovedi-tv-v$RELEASE_VERSION.apk"
  cp "$TV_SOURCE_FILE" "$APK_DIR/.tmp-$$-tv.apk"
  mv -f "$APK_DIR/.tmp-$$-tv.apk" "$APK_DIR/$tv_target_name"
  chmod 0644 "$APK_DIR/$tv_target_name"
fi

# The release ZIP archives + SHA256SUMS.txt are published next to the APKs for
# the mobile updater, which downloads the zip from the landing and verifies it
# against SHA256SUMS.txt. Placed BEFORE latest.json is promoted so latest.json
# never promises a zip that is not on disk yet.
cp "$WORKDIR/phone.zip" "$APK_DIR/.tmp-$$-phone.zip"
mv -f "$APK_DIR/.tmp-$$-phone.zip" "$APK_DIR/slovo-propovedi-v$RELEASE_VERSION.zip"
chmod 0644 "$APK_DIR/slovo-propovedi-v$RELEASE_VERSION.zip"

if [ "$TV_AVAILABLE" -eq 1 ]; then
  cp "$WORKDIR/tv.zip" "$APK_DIR/.tmp-$$-tv.zip"
  mv -f "$APK_DIR/.tmp-$$-tv.zip" "$APK_DIR/slovo-propovedi-tv-v$RELEASE_VERSION.zip"
  chmod 0644 "$APK_DIR/slovo-propovedi-tv-v$RELEASE_VERSION.zip"
fi

cp "$SUMS_SOURCE_FILE" "$APK_DIR/.tmp-$$-SHA256SUMS.txt"
mv -f "$APK_DIR/.tmp-$$-SHA256SUMS.txt" "$APK_DIR/SHA256SUMS.txt"
chmod 0644 "$APK_DIR/SHA256SUMS.txt"

# --- Write latest.json atomically ---
size="$(stat -c %s "$APK_DIR/$target_name")"
date="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
# The optional `tv` object appears only when this release published a TV
# build; `null` removes a stale entry left by an older, TV-enabled release.
tv_json="null"
if [ "$TV_AVAILABLE" -eq 1 ]; then
  tv_size="$(stat -c %s "$APK_DIR/$tv_target_name")"
  tv_json="$(jq -n \
    --arg filename "$tv_target_name" \
    --argjson size "$tv_size" \
    --arg sha256 "$TV_SHA256" \
    --arg downloadUrl "/apk/$tv_target_name" \
    '{filename: $filename, downloadUrl: $downloadUrl, size: $size, sha256: $sha256}')"
fi
jq -n \
  --arg version "$RELEASE_VERSION" \
  --arg filename "$target_name" \
  --argjson size "$size" \
  --arg sha256 "$SHA256" \
  --arg date "$date" \
  --arg downloadUrl "/apk/$target_name" \
  --arg sourceUrl "$RELEASE_HTML_URL" \
  --argjson tv "$tv_json" \
  '{version: $version, filename: $filename, size: $size, sha256: $sha256, date: $date, downloadUrl: $downloadUrl, sourceUrl: $sourceUrl}
   + (if $tv == null then {} else {tv: $tv} end)' \
  > "$APK_DIR/.tmp-latest.json"
mv -f "$APK_DIR/.tmp-latest.json" "$APK_DIR/latest.json"
chmod 0644 "$APK_DIR/latest.json"

# --- Cleanup old versions (only after full success) ---
echo ">> Pruning old versions (keeping newest $KEEP_VERSIONS)..."
# APKs and release zips are each split into two families (phone, TV), pruned
# independently. Under a mixed `slovo-propovedi-*` glob, `sort -V` places every
# tv name before every phone name (first differing character `t` < `v`,
# decided before any digit run), so the `head -n -3` tail is always pure phone
# and the current phone file would survive — but every tv file would fall into
# the deleted head: zero TV retention while stale phone files survive.
# SHA256SUMS.txt is a single overwritten file and is never pruned.
# shellcheck disable=SC2012 # filenames are script-controlled; ls|sort -V is the version-sort idiom
mapfile -t to_delete < <(ls "$APK_DIR"/slovo-propovedi-v*.apk 2>/dev/null | sort -V | head -n -"$KEEP_VERSIONS")
# shellcheck disable=SC2012 # same idiom for the TV family
mapfile -t to_delete_tv < <(ls "$APK_DIR"/slovo-propovedi-tv-v*.apk 2>/dev/null | sort -V | head -n -"$KEEP_VERSIONS")
# shellcheck disable=SC2012 # same idiom for the phone release-zip family
mapfile -t to_delete_zip < <(ls "$APK_DIR"/slovo-propovedi-v*.zip 2>/dev/null | sort -V | head -n -"$KEEP_VERSIONS")
# shellcheck disable=SC2012 # same idiom for the TV release-zip family
mapfile -t to_delete_zip_tv < <(ls "$APK_DIR"/slovo-propovedi-tv-v*.zip 2>/dev/null | sort -V | head -n -"$KEEP_VERSIONS")
for f in "${to_delete[@]}" "${to_delete_tv[@]}" "${to_delete_zip[@]}" "${to_delete_zip_tv[@]}"; do
  rm -f "$f"
  echo "  removed ${f##*/}"
done
rm -f "$APK_DIR"/.tmp-* 2>/dev/null || true

# --- Ownership (only meaningful when running as root; sandbox runs skip it) ---
if [ "$(id -u)" -eq 0 ]; then
  chown -R slovo:slovo "$APK_DIR"
fi

echo ">> Done: v$RELEASE_VERSION installed ($target_name)"
