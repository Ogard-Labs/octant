#!/usr/bin/env bash
# Upload a release asset to an existing GitHub release without clobbering the
# live asset before the new bytes arrive and match size and SHA-256 digest.
#
#   scripts/publish-release-asset.sh <tag> <file> [asset-name]
#
# Matches scripts/publish-update-feed.sh: uploads under a temporary `.next-*`
# suffix, verifies state/size/digest on GitHub, removes the previous asset only
# after the replacement is verified, then renames the replacement into place.
# Safe to rerun after an interrupted upload.
set -euo pipefail

if [ "$#" -lt 2 ] || [ "$#" -gt 3 ]; then
  echo "usage: $0 <tag> <file> [asset-name]" >&2
  exit 2
fi

tag=$1
file=$2
name=${3:-$(basename "$file")}

if [ ! -f "$file" ]; then
  echo "release asset not found: ${file}" >&2
  exit 1
fi

case "$name" in
  *[!A-Za-z0-9._-]* | "")
    echo "unsafe release asset name: ${name}" >&2
    exit 2
    ;;
esac

if ! gh release view "$tag" >/dev/null 2>&1; then
  echo "release does not exist: ${tag}" >&2
  exit 1
fi

assets_api="repos/${GITHUB_REPOSITORY}/releases/assets"
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT

ids_matching() {
  gh api "repos/${GITHUB_REPOSITORY}/releases/tags/${tag}" \
    | jq -r --arg re "$1" '.assets[] | select(.name | test($re)) | .id'
}

escaped=$(printf '%s' "$name" | sed 's/[.]/\\./g')
run_id="${GITHUB_RUN_ID:-local}-${GITHUB_RUN_ATTEMPT:-1}"
temp="${name}.next-${run_id}"

for id in $(ids_matching "^${escaped}\\.next-"); do
  gh api -X DELETE "${assets_api}/${id}" >/dev/null
done

cp "$file" "${staging}/${temp}"
gh release upload "$tag" "${staging}/${temp}"

expected_size=$(wc -c <"$file" | tr -d ' ')
if command -v sha256sum >/dev/null 2>&1; then
  expected_sha=$(sha256sum "$file" | awk '{print $1}')
else
  expected_sha=$(shasum -a 256 "$file" | awk '{print $1}')
fi

new_id=$(ids_matching "^${escaped}\\.next-${run_id}\$")
if [ -z "$new_id" ]; then
  echo "uploaded ${temp} could not be located on ${tag}; ${name} left untouched." >&2
  exit 1
fi

meta=$(gh api "${assets_api}/${new_id}")
actual_state=$(printf '%s' "$meta" | jq -r '.state')
actual_size=$(printf '%s' "$meta" | jq -r '.size')
actual_digest=$(printf '%s' "$meta" | jq -r '.digest // ""')

if [ "$actual_state" != "uploaded" ] || [ "$actual_size" != "$expected_size" ]; then
  echo "uploaded ${temp} failed verification (state=${actual_state}, size=${actual_size} expected ${expected_size}); ${name} left untouched." >&2
  gh api -X DELETE "${assets_api}/${new_id}" >/dev/null 2>&1 || true
  exit 1
fi

if [ -n "$actual_digest" ] && [ "$actual_digest" != "sha256:${expected_sha}" ]; then
  echo "uploaded ${temp} digest mismatch (${actual_digest} expected sha256:${expected_sha}); ${name} left untouched." >&2
  gh api -X DELETE "${assets_api}/${new_id}" >/dev/null 2>&1 || true
  exit 1
fi

for id in $(ids_matching "^${escaped}\$"); do
  gh api -X DELETE "${assets_api}/${id}" >/dev/null
done
gh api -X PATCH "${assets_api}/${new_id}" -f name="$name" >/dev/null
