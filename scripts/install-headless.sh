#!/bin/sh
# Octant Headless verified installer.
# Canonical source: scripts/install-headless.sh (served at https://octant.sh/install.sh).
#
# Usage:
#   curl -fsSL https://octant.sh/install.sh | sh
#   curl -fsSL https://octant.sh/install.sh | sh -s -- --channel preview
#   curl -fsSL https://octant.sh/install.sh | sh -s -- --channel nightly
#   curl -fsSL https://octant.sh/install.sh | sh -s -- --version 0.1.0
#
# Security:
#   - HTTPS only (TLS 1.2+, at most 5 redirects, no URL credentials).
#   - Verifies the release feed's Ed25519 signature against the pinned public
#     keys below BEFORE downloading, unpacking, or executing any binary.
#   - Verifies the downloaded tarball's SHA-256 and archive entries before
#     extracting into a private (0700) temporary directory.
#   - Never passes --self-built, never runs sudo, never overwrites unrelated
#     binaries, and never opens a remote listener or grants a pairing.
set -eu

# Pinned Ed25519 SPKI DER (base64) public keys. Must stay identical to
# packages/host-runtime/src/updateReleaseKeys.ts (verified by automated test).
OCTANT_STABLE_PUBLIC_KEY="MCowBQYDK2VwAyEA5n78HQaS4Z3kQbVzFG3NCUaW3Gkx4ZogaxpTYPt4B/8="
OCTANT_PREVIEW_PUBLIC_KEY="MCowBQYDK2VwAyEAAySanIDCejRkQ3oaFsVukg6T7YS+0MaEfYcsdlrSSHc="

DEFAULT_FEED_BASE="https://octant.sh/updates"
MIN_FREE_KB=131072
MAX_FEED_BYTES=65536

channel="stable"
requested_version=""
install_root=""
bin_dir=""
data_dir=""
json_output=0
work_dir=""

usage() {
  cat <<'EOF'
Install Octant Headless for the current user.

Options:
  --channel <stable|preview|nightly>  Release channel (default: stable)
  --version <version>                 Install an exact signed version
  --install-root <dir>                Installation root directory
  --bin-dir <dir>                     Directory for the `octant` symlink (default: ~/.local/bin)
  --data-dir <dir>                    Data directory (sets OCTANT_DATA_DIR for install)
  --yes, --non-interactive            Never prompt (default behavior; kept for scripts)
  --json                              Print a single machine-readable JSON result
  -h, --help                          Show this help message

Environment:
  OCTANT_UPDATE_FEED_BASE_URL         HTTPS base URL of a signed update feed mirror
EOF
}

cleanup() {
  if [ -n "$work_dir" ] && [ -d "$work_dir" ]; then
    rm -rf "$work_dir" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g; s/	/\\t/g' | tr '\n' ' ' | tr -d '\r'
}

fail() {
  code="$1"
  msg="$2"
  if [ "$json_output" -eq 1 ]; then
    printf '{"ok":false,"code":"%s","message":"%s"}\n' "$(json_escape "$code")" "$(json_escape "$msg")"
  else
    printf 'octant install: %s\n' "$msg" >&2
  fi
  exit 1
}

info() {
  if [ "$json_output" -eq 0 ]; then
    printf '%s\n' "$1"
  fi
}

require_value() {
  if [ "$2" -lt 2 ]; then
    fail "invalid-arguments" "Option $1 requires a value."
  fi
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --channel)
      require_value "$1" "$#"
      channel="$2"
      shift 2
      ;;
    --channel=*)
      channel="${1#--channel=}"
      shift
      ;;
    --version)
      require_value "$1" "$#"
      requested_version="$2"
      shift 2
      ;;
    --version=*)
      requested_version="${1#--version=}"
      shift
      ;;
    --install-root)
      require_value "$1" "$#"
      install_root="$2"
      shift 2
      ;;
    --install-root=*)
      install_root="${1#--install-root=}"
      shift
      ;;
    --bin-dir)
      require_value "$1" "$#"
      bin_dir="$2"
      shift 2
      ;;
    --bin-dir=*)
      bin_dir="${1#--bin-dir=}"
      shift
      ;;
    --data-dir)
      require_value "$1" "$#"
      data_dir="$2"
      shift 2
      ;;
    --data-dir=*)
      data_dir="${1#--data-dir=}"
      shift
      ;;
    --yes | --non-interactive)
      shift
      ;;
    --json)
      json_output=1
      shift
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    *)
      fail "invalid-arguments" "Unknown option: $1. Run with --help for usage."
      ;;
  esac
done

case "$channel" in
  stable) ring="stable" ;;
  preview) ring="candidate" ;;
  nightly) ring="preview" ;;
  *) fail "invalid-channel" "Unknown channel '$channel'. Choose stable, preview, or nightly." ;;
esac

if [ -n "$requested_version" ]; then
  if ! printf '%s' "$requested_version" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-(preview|candidate)\.[0-9]{8}\.(0|[1-9][0-9]*))?$'; then
    fail "invalid-version" "Version '$requested_version' is not a valid Octant release version."
  fi
fi

if [ -z "${HOME:-}" ]; then
  fail "missing-home" "HOME must be set to install Octant for the current user."
fi

if [ -n "$data_dir" ]; then
  case "$data_dir" in
    /*) ;;
    *) fail "invalid-path" "--data-dir must be an absolute path." ;;
  esac
  OCTANT_DATA_DIR="$data_dir"
  export OCTANT_DATA_DIR
fi

if [ -z "$bin_dir" ]; then
  bin_dir="$HOME/.local/bin"
fi
case "$bin_dir" in
  /*) ;;
  *) fail "invalid-path" "--bin-dir must be an absolute path." ;;
esac

if [ -z "$install_root" ]; then
  if [ -n "${OCTANT_INSTALL_ROOT:-}" ]; then
    install_root="$OCTANT_INSTALL_ROOT"
  elif [ -n "${OCTANT_DATA_DIR:-}" ]; then
    install_root="$OCTANT_DATA_DIR/state/install"
  elif [ "$(uname -s)" = "Darwin" ]; then
    install_root="$HOME/Library/Application Support/Octant/install"
  else
    install_root="${XDG_STATE_HOME:-$HOME/.local/state}/octant/install"
  fi
fi
case "$install_root" in
  /*) ;;
  *) fail "invalid-path" "--install-root must be an absolute path." ;;
esac
install_root=$(printf '%s' "$install_root" | sed 's:/*$::')
bin_dir=$(printf '%s' "$bin_dir" | sed 's:/*$::')
if [ -n "$data_dir" ]; then
  data_dir=$(printf '%s' "$data_dir" | sed 's:/*$::')
  OCTANT_DATA_DIR="$data_dir"
  export OCTANT_DATA_DIR
fi

validate_https_url() {
  u="$1"
  label="$2"
  case "$u" in
    https://*) ;;
    *) fail "invalid-url" "$label must be an https:// URL." ;;
  esac
  case "$u" in
    *@* | *" "* | *"	"* | *"
"*)
      fail "invalid-url" "$label must not contain embedded credentials or whitespace."
      ;;
  esac
}

feed_base="${OCTANT_UPDATE_FEED_BASE_URL:-$DEFAULT_FEED_BASE}"
feed_base=$(printf '%s' "$feed_base" | sed 's:/*$::')
validate_https_url "$feed_base" "OCTANT_UPDATE_FEED_BASE_URL"

# 1. Detect OS, architecture, and libc before contacting the network.
os_raw=$(uname -s)
arch_raw=$(uname -m)
case "$os_raw" in
  Linux) platform="linux" ;;
  Darwin) platform="darwin" ;;
  *) fail "unsupported-platform" "Unsupported operating system: $os_raw. Supported: Linux (x64, arm64) and macOS Apple Silicon (arm64)." ;;
esac
case "$arch_raw" in
  x86_64 | amd64) arch="x64" ;;
  aarch64 | arm64) arch="arm64" ;;
  *) fail "unsupported-platform" "Unsupported architecture: $arch_raw. Supported: x64 and arm64." ;;
esac
if [ "$platform" = "darwin" ] && [ "$arch" != "arm64" ]; then
  fail "unsupported-platform" "macOS headless builds support Apple Silicon (arm64) only."
fi
target="${platform}-${arch}"

if [ "$platform" = "linux" ]; then
  is_musl=0
  if command -v ldd >/dev/null 2>&1; then
    if ldd --version 2>&1 | grep -qi 'musl'; then
      is_musl=1
    fi
  elif ls /lib/ld-musl-*.so* >/dev/null 2>&1 && ! ls /lib/ld-linux*.so* /lib64/ld-linux*.so* >/dev/null 2>&1; then
    is_musl=1
  fi
  if [ "$is_musl" -eq 1 ]; then
    fail "unsupported-libc" "Octant Headless requires glibc Linux. musl libc systems are not supported."
  fi
fi

# 2. Check required tools.
resolve_openssl() {
  if command -v openssl >/dev/null 2>&1; then
    if openssl pkeyutl -help 2>&1 | grep -q -- '-rawin'; then
      command -v openssl
      return 0
    fi
  fi
  for candidate in /opt/homebrew/opt/openssl@3/bin/openssl /usr/local/opt/openssl@3/bin/openssl; do
    if [ -x "$candidate" ] && "$candidate" pkeyutl -help 2>&1 | grep -q -- '-rawin'; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  if command -v openssl >/dev/null 2>&1; then
    command -v openssl
    return 0
  fi
  return 1
}

missing_tools=""
for tool in curl tar gzip base64 mktemp awk tr sed grep; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    missing_tools="$missing_tools $tool"
  fi
done
openssl_bin=""
if ! openssl_bin=$(resolve_openssl); then
  missing_tools="$missing_tools openssl"
fi
hash_cmd=""
if command -v sha256sum >/dev/null 2>&1; then
  hash_cmd="sha256sum"
elif command -v shasum >/dev/null 2>&1; then
  hash_cmd="shasum"
else
  missing_tools="$missing_tools sha256sum"
fi
if [ -n "$missing_tools" ]; then
  fail "missing-tools" "Missing required tool(s):${missing_tools}. Install them and run again."
fi

compute_sha256() {
  if [ "$hash_cmd" = "sha256sum" ]; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

# 3. Refuse to overwrite externally managed installations before downloading.
if [ -e "$install_root/installation.json" ] && [ ! -L "$install_root/installation.json" ]; then
  existing_owner=$(sed -n 's/.*"owner"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$install_root/installation.json" | head -n 1 || true)
  case "$existing_owner" in
    package-manager | container | desktop | temporary-ssh)
      fail "external-owner" "Octant at $install_root is managed by $existing_owner. Use that manager to update or remove it."
      ;;
  esac
fi

# 4. Check free disk space where df -Pk reports it.
check_free_space() {
  dir="$1"
  while [ ! -d "$dir" ] && [ "$dir" != "/" ]; do
    dir=$(dirname "$dir")
  done
  if command -v df >/dev/null 2>&1 && [ -d "$dir" ]; then
    avail=$(df -Pk "$dir" 2>/dev/null | awk 'NR==2 {print $4}' || true)
    if printf '%s' "$avail" | grep -Eq '^[0-9]+$' && [ "$avail" -lt "$MIN_FREE_KB" ]; then
      fail "insufficient-space" "Less than $((MIN_FREE_KB / 1024)) MB free on $dir ($((avail / 1024)) MB available)."
    fi
  fi
}
check_free_space "$install_root"
check_free_space "${TMPDIR:-/tmp}"

# 5. Prepare private temporary storage.
umask 077
work_dir=$(mktemp -d "${TMPDIR:-/tmp}/octant-install.XXXXXX")
chmod 0700 "$work_dir"

# 6. Fetch the signed headless listing.
if [ -n "$requested_version" ]; then
  feed_url="${feed_base}/versions/${requested_version}/${target}.octant-headless.json"
else
  feed_url="${feed_base}/${ring}/${target}.octant-headless.json"
fi
feed_file="$work_dir/feed.json"
info "Fetching signed Octant ${channel} listing for ${target}..."
if ! curl --proto '=https' --tlsv1.2 --max-redirs 5 --connect-timeout 15 --max-time 60 --max-filesize "$MAX_FEED_BYTES" -fsSL -H 'Accept: application/json' -A 'Octant' "$feed_url" -o "$feed_file"; then
  if [ -n "$requested_version" ]; then
    fail "release-not-found" "Could not fetch signed listing for Octant ${requested_version} (${target}) from ${feed_url}."
  fi
  fail "release-not-found" "Could not fetch signed listing for channel '${channel}' (${target}) from ${feed_url}. No release may be published on this channel yet."
fi

feed_size=$(wc -c <"$feed_file" | tr -d ' ')
if [ "$feed_size" -eq 0 ] || [ "$feed_size" -gt "$MAX_FEED_BYTES" ]; then
  fail "malformed-feed" "Signed listing size is invalid (${feed_size} bytes)."
fi

# 7. Parse the listing strictly and construct canonical bytes for Ed25519 verification.
canonical_file="$work_dir/canonical.json"
sig_b64_file="$work_dir/signature.b64"
fields_file="$work_dir/fields.txt"

if command -v python3 >/dev/null 2>&1; then
  if ! python3 - "$feed_file" "$canonical_file" "$sig_b64_file" "$fields_file" <<'PY'
import json, sys

feed_path, canon_path, sig_path, fields_path = sys.argv[1:5]
with open(feed_path, "rb") as f:
    raw = f.read()
doc = json.loads(raw.decode("utf-8"))
if not isinstance(doc, dict) or set(doc.keys()) != {"schemaVersion", "release", "signature"}:
    sys.exit(1)
if doc["schemaVersion"] != 1 or not isinstance(doc["signature"], str) or not doc["signature"]:
    sys.exit(1)
rel = doc["release"]
expected = {"product", "releasedAt", "ring", "sha256", "target", "url", "version"}
if not isinstance(rel, dict) or set(rel.keys()) != expected:
    sys.exit(1)
for k in expected:
    v = rel[k]
    if not isinstance(v, str) or "\n" in v or "\r" in v or "\x00" in v:
        sys.exit(1)
canonical = json.dumps({k: rel[k] for k in sorted(expected)}, separators=(",", ":"), ensure_ascii=False)
with open(canon_path, "wb") as f:
    f.write(canonical.encode("utf-8"))
with open(sig_path, "w", encoding="ascii") as f:
    f.write(doc["signature"])
with open(fields_path, "w", encoding="utf-8") as f:
    for k in sorted(expected):
        f.write(f"{k}={rel[k]}\n")
PY
  then
    fail "malformed-feed" "The downloaded listing is not a valid Octant headless feed document."
  fi
else
  # Minimal strict POSIX parser when python3 is absent: rejects escapes and unknown structure.
  if ! awk -v fields_path="$fields_file" -v canon_path="$canonical_file" -v sig_path="$sig_b64_file" '
    BEGIN { RS=""; FS="\n" }
    {
      s = $0
      gsub(/[\r\n\t]+/, " ", s)
      if (index(s, "\\") > 0) exit 1
      if (s !~ /"schemaVersion"[ ]*:[ ]*1([^0-9]|$)/) exit 1
      keys[1]="product"; keys[2]="releasedAt"; keys[3]="ring"; keys[4]="sha256"; keys[5]="target"; keys[6]="url"; keys[7]="version"
      out = "{"
      for (i = 1; i <= 7; i++) {
        k = keys[i]
        if (!match(s, "\"" k "\"[ ]*:[ ]*\"[^\"]*\"")) exit 1
        chunk = substr(s, RSTART, RLENGTH)
        sub("^\"[^\"]*\"[ ]*:[ ]*\"", "", chunk)
        sub("\"$", "", chunk)
        if (i > 1) out = out ","
        out = out "\"" k "\":\"" chunk "\""
        print k "=" chunk > fields_path
      }
      out = out "}"
      printf "%s", out > canon_path
      if (!match(s, "\"signature\"[ ]*:[ ]*\"[^\"]*\"")) exit 1
      sig = substr(s, RSTART, RLENGTH)
      sub("^\"signature\"[ ]*:[ ]*\"", "", sig)
      sub("\"$", "", sig)
      printf "%s", sig > sig_path
    }
  ' "$feed_file"; then
    fail "malformed-feed" "Could not parse the signed listing (install python3 for full JSON parsing)."
  fi
fi

read_field() {
  awk -F= -v k="$1" '$1==k { sub(/^[^=]*=/, ""); print; exit }' "$fields_file"
}

rel_product=$(read_field product)
rel_ring=$(read_field ring)
rel_target=$(read_field target)
rel_version=$(read_field version)
rel_sha256=$(read_field sha256)
rel_url=$(read_field url)

# 8. Verify Ed25519 signature using OpenSSL against the pinned keys for the ring.
sig_bin="$work_dir/signature.bin"
if ! base64 -d <"$sig_b64_file" >"$sig_bin" 2>/dev/null; then
  if ! base64 -D <"$sig_b64_file" >"$sig_bin" 2>/dev/null; then
    fail "malformed-signature" "The listing signature could not be base64-decoded."
  fi
fi

verify_with_key() {
  key_b64="$1"
  pub_pem="$work_dir/pub.pem"
  printf -- '-----BEGIN PUBLIC KEY-----\n%s\n-----END PUBLIC KEY-----\n' "$key_b64" >"$pub_pem"
  "$openssl_bin" pkeyutl -verify -rawin -pubin -inkey "$pub_pem" -sigfile "$sig_bin" -in "$canonical_file" >/dev/null 2>"$work_dir/openssl.err"
}

verified=0
if [ "$ring" = "stable" ]; then
  if verify_with_key "$OCTANT_STABLE_PUBLIC_KEY"; then verified=1; fi
else
  if verify_with_key "$OCTANT_PREVIEW_PUBLIC_KEY"; then
    verified=1
  elif verify_with_key "$OCTANT_STABLE_PUBLIC_KEY"; then
    verified=1
  fi
fi

if [ "$verified" -ne 1 ]; then
  if grep -qiE 'unknown option.*rawin|unsupported|not supported' "$work_dir/openssl.err" 2>/dev/null; then
    fail "verifier-unsupported" "Your openssl binary does not support Ed25519 verification (-rawin). Install OpenSSL 1.1.1+ (or 3.x) and retry."
  fi
  fail "untrusted-signature" "The listing signature did not verify against Octant's pinned ${channel} release keys. Nothing was downloaded or executed."
fi

# 9. Validate signed fields match what was requested.
if [ "$rel_product" != "octant" ]; then
  fail "wrong-product" "Signed listing is for '${rel_product}', not 'octant'."
fi
if [ "$rel_ring" != "$ring" ]; then
  fail "wrong-ring" "Signed listing is for ring '${rel_ring}', not '${ring}'."
fi
if [ "$rel_target" != "$target" ]; then
  fail "wrong-target" "Signed listing is for target '${rel_target}', not '${target}'."
fi
if [ -n "$requested_version" ] && [ "$rel_version" != "$requested_version" ]; then
  fail "wrong-version" "Signed listing returned '${rel_version}', not requested '${requested_version}'."
fi
if ! printf '%s' "$rel_version" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-(preview|candidate)\.[0-9]{8}\.(0|[1-9][0-9]*))?$'; then
  fail "malformed-feed" "Signed listing carries an invalid version string."
fi
if ! printf '%s' "$rel_sha256" | grep -Eq '^[0-9a-f]{64}$'; then
  fail "malformed-feed" "Signed listing carries an invalid SHA-256 digest."
fi
validate_https_url "$rel_url" "Signed artifact URL"

# Helper to expose <bin_dir>/octant safely without overwriting unrelated binaries.
link_launcher() {
  desired="$install_root/current/bin/octant"
  mkdir -p "$bin_dir"
  link_path="$bin_dir/octant"
  if [ -L "$link_path" ]; then
    existing_target=$(readlink "$link_path" || true)
    case "$existing_target" in
      "$desired" | "$install_root"/*) ;;
      *)
        fail "launcher-conflict" "Refusing to replace $link_path because it points to $existing_target (outside $install_root). Pass --bin-dir or remove it manually."
        ;;
    esac
  elif [ -e "$link_path" ]; then
    fail "launcher-conflict" "Refusing to replace existing non-symlink file $link_path. Pass --bin-dir or remove it manually."
  fi
  tmp_link="$bin_dir/.octant.tmp.$$"
  rm -f "$tmp_link"
  ln -s "$desired" "$tmp_link"
  mv -f "$tmp_link" "$link_path"
}

emit_success() {
  outcome="$1"
  on_path=0
  case ":${PATH:-}:" in
    *":${bin_dir}:"*) on_path=1 ;;
  esac
  if [ "$json_output" -eq 1 ]; then
    printf '{"ok":true,"outcome":"%s","version":"%s","channel":"%s","ring":"%s","target":"%s","installRoot":"%s","launcher":"%s","binDirOnPath":%s}\n' \
      "$(json_escape "$outcome")" \
      "$(json_escape "$rel_version")" \
      "$(json_escape "$channel")" \
      "$(json_escape "$ring")" \
      "$(json_escape "$target")" \
      "$(json_escape "$install_root")" \
      "$(json_escape "$bin_dir/octant")" \
      "$([ "$on_path" -eq 1 ] && printf true || printf false)"
  else
    if [ "$outcome" = "already-installed" ]; then
      info "Octant ${rel_version} (${channel}) is already installed at ${install_root}."
    elif [ "$outcome" = "upgraded" ]; then
      info "Octant upgraded to ${rel_version} (${channel}) at ${install_root}."
    else
      info "Octant ${rel_version} (${channel}) installed at ${install_root}."
    fi
    info "Launcher: ${bin_dir}/octant -> ${install_root}/current/bin/octant"
    if [ "$on_path" -eq 0 ]; then
      info ""
      info "Add ${bin_dir} to your PATH to run \`octant\` directly:"
      info "  export PATH=\"${bin_dir}:\$PATH\""
    fi
    info ""
    info "Next steps:"
    info "  octant up          # start and enable the local per-user host service"
    info "  octant up --pair   # start the service and pair a phone or another computer"
  fi
}

# 10. Check for an existing installation of the exact same version (idempotent repeat).
current_manifest="$install_root/current/octant-artifact.json"
if [ -f "$current_manifest" ] && [ -x "$install_root/current/bin/octant" ]; then
  current_version=$(sed -n 's/.*"artifactVersion"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$current_manifest" | head -n 1 || true)
  if [ "$current_version" = "$rel_version" ]; then
    link_launcher
    emit_success "already-installed"
    exit 0
  fi
fi

# 11. Download the archive and verify its SHA-256 digest before inspecting or unpacking.
tar_file="$work_dir/octant-${rel_version}-${target}.tar.gz"
info "Downloading Octant ${rel_version} (${target})..."
if ! curl --proto '=https' --tlsv1.2 --max-redirs 5 --connect-timeout 15 --max-time 900 -fsSL -o "$tar_file" "$rel_url"; then
  fail "download-failed" "Could not download Octant ${rel_version} from ${rel_url}."
fi

actual_sha256=$(compute_sha256 "$tar_file")
if [ "$actual_sha256" != "$rel_sha256" ]; then
  fail "digest-mismatch" "Downloaded archive SHA-256 (${actual_sha256}) does not match the signed digest (${rel_sha256}). Nothing was executed."
fi

# 12. Validate archive paths and entry types before extracting (no traversal, no symlinks).
expected_prefix="octant-${rel_version}-${target}"
if ! tar -tzf "$tar_file" >"$work_dir/tar.list" 2>/dev/null; then
  fail "corrupt-archive" "Downloaded archive could not be listed as a valid gzip tar."
fi
if [ ! -s "$work_dir/tar.list" ]; then
  fail "corrupt-archive" "Downloaded archive is empty."
fi
while IFS= read -r entry; do
  case "$entry" in
    /* | *../* | .. | */..)
      fail "unsafe-archive" "Refusing archive containing unsafe path: $entry"
      ;;
    "${expected_prefix}" | "${expected_prefix}/"*) ;;
    *)
      fail "unsafe-archive" "Refusing archive entry outside ${expected_prefix}/: $entry"
      ;;
  esac
done <"$work_dir/tar.list"

if ! tar -tvzf "$tar_file" >"$work_dir/tar.verbose" 2>/dev/null; then
  fail "corrupt-archive" "Downloaded archive headers could not be inspected."
fi
if awk 'substr($0,1,1) != "-" && substr($0,1,1) != "d" { exit 1 }' "$work_dir/tar.verbose"; then
  :
else
  fail "unsafe-archive" "Refusing archive containing symlinks, hardlinks, or special files."
fi

unpacked="$work_dir/unpacked"
mkdir -p "$unpacked"
chmod 0700 "$unpacked"
if ! tar -xzf "$tar_file" -C "$unpacked" --no-same-owner 2>/dev/null; then
  if ! tar -xzf "$tar_file" -C "$unpacked"; then
    fail "extract-failed" "Could not extract the verified archive."
  fi
fi

artifact_root="$unpacked/$expected_prefix"
if [ -L "$artifact_root" ] || [ ! -d "$artifact_root" ] || [ -L "$artifact_root/bin/octant" ] || [ ! -f "$artifact_root/bin/octant" ] || [ -L "$artifact_root/octant-artifact.sig" ] || [ ! -f "$artifact_root/octant-artifact.sig" ]; then
  fail "unsafe-archive" "Extracted archive is missing required signed build files."
fi

# 13. Install or upgrade via Octant's own signed artifact verifier (never --self-built).
OCTANT_INSTALL_ROOT="$install_root"
export OCTANT_INSTALL_ROOT

if [ -f "$current_manifest" ] && [ -x "$install_root/current/bin/octant" ]; then
  info "Upgrading existing Octant installation at ${install_root}..."
  if [ "$json_output" -eq 1 ]; then
    if ! "$install_root/current/bin/octant" server upgrade --artifact "$artifact_root" --install-root "$install_root" >"$work_dir/cli.out" 2>&1; then
      err=$(tail -n 3 "$work_dir/cli.out" || true)
      fail "upgrade-failed" "${err:-Upgrade failed.}"
    fi
  else
    if ! "$install_root/current/bin/octant" server upgrade --artifact "$artifact_root" --install-root "$install_root"; then
      fail "upgrade-failed" "Upgrade failed; existing installation was left intact or rolled back."
    fi
  fi
  outcome="upgraded"
else
  info "Installing Octant ${rel_version} to ${install_root}..."
  if [ "$json_output" -eq 1 ]; then
    if ! "$artifact_root/bin/octant" server install --artifact "$artifact_root" --install-root "$install_root" --origin installer-script >"$work_dir/cli.out" 2>&1; then
      err=$(tail -n 3 "$work_dir/cli.out" || true)
      fail "install-failed" "${err:-Install failed.}"
    fi
  else
    if ! "$artifact_root/bin/octant" server install --artifact "$artifact_root" --install-root "$install_root" --origin installer-script; then
      fail "install-failed" "Install failed; no existing installation was modified."
    fi
  fi
  outcome="installed"
fi

# 14. Expose stable symlink through ~/.local/bin (or --bin-dir).
link_launcher
emit_success "$outcome"
