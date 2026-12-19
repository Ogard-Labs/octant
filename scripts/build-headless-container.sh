#!/bin/sh
# Builds the dedicated Octant Headless container image inside an isolated
# temporary build context containing ONLY the Dockerfile, container entrypoint
# and verified tarball(s), so repository files and secrets never enter layers.
#
# Usage:
#   scripts/build-headless-container.sh --version <ver> --tag <image:tag> \
#     [--amd64-tarball <path>] [--arm64-tarball <path>] [--ring stable|candidate|preview] \
#     [--platform linux/amd64[,linux/arm64]] [--push]
set -eu

repo_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
version=""
tag=""
amd64_tar=""
arm64_tar=""
ring="stable"
platform=""
push_flag=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --version) version="$2"; shift 2 ;;
    --tag) tag="$2"; shift 2 ;;
    --amd64-tarball) amd64_tar="$2"; shift 2 ;;
    --arm64-tarball) arm64_tar="$2"; shift 2 ;;
    --ring) ring="$2"; shift 2 ;;
    --platform) platform="$2"; shift 2 ;;
    --push) push_flag=1; shift ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

[ -n "$version" ] && [ -n "$tag" ] || { echo "Missing --version or --tag" >&2; exit 2; }
[ -n "$amd64_tar" ] || [ -n "$arm64_tar" ] || { echo "Provide --amd64-tarball and/or --arm64-tarball" >&2; exit 2; }

case "$ring" in
  stable|candidate|preview) ;;
  *) echo "Invalid --ring: $ring" >&2; exit 2 ;;
esac

ctx=$(mktemp -d)
trap 'rm -rf "$ctx"' EXIT INT TERM
chmod 700 "$ctx"
cp "$repo_root/deploy/headless/Dockerfile" "$ctx/Dockerfile"
cp "$repo_root/deploy/headless/entrypoint.sh" "$ctx/entrypoint.sh"

amd64_name=""
amd64_sha=""
if [ -n "$amd64_tar" ]; then
  amd64_name=$(basename -- "$amd64_tar")
  cp "$amd64_tar" "$ctx/$amd64_name"
  amd64_sha=$(sha256sum "$ctx/$amd64_name" | awk '{print $1}')
fi

arm64_name=""
arm64_sha=""
if [ -n "$arm64_tar" ]; then
  arm64_name=$(basename -- "$arm64_tar")
  cp "$arm64_tar" "$ctx/$arm64_name"
  arm64_sha=$(sha256sum "$ctx/$arm64_name" | awk '{print $1}')
fi

if [ "$push_flag" -eq 1 ]; then
  docker buildx build \
    --platform "${platform:-linux/amd64,linux/arm64}" \
    --build-arg "OCTANT_VERSION=$version" \
    --build-arg "OCTANT_RING=$ring" \
    --build-arg "OCTANT_TARBALL_AMD64=$amd64_name" \
    --build-arg "OCTANT_TARBALL_AMD64_SHA256=$amd64_sha" \
    --build-arg "OCTANT_TARBALL_ARM64=$arm64_name" \
    --build-arg "OCTANT_TARBALL_ARM64_SHA256=$arm64_sha" \
    -t "$tag" \
    --push \
    "$ctx"
else
  if [ -n "$platform" ]; then
    docker build \
      --platform "$platform" \
      --build-arg "OCTANT_VERSION=$version" \
      --build-arg "OCTANT_RING=$ring" \
      --build-arg "OCTANT_TARBALL_AMD64=$amd64_name" \
      --build-arg "OCTANT_TARBALL_AMD64_SHA256=$amd64_sha" \
      --build-arg "OCTANT_TARBALL_ARM64=$arm64_name" \
      --build-arg "OCTANT_TARBALL_ARM64_SHA256=$arm64_sha" \
      -t "$tag" \
      "$ctx"
  else
    docker build \
      --build-arg "OCTANT_VERSION=$version" \
      --build-arg "OCTANT_RING=$ring" \
      --build-arg "OCTANT_TARBALL_AMD64=$amd64_name" \
      --build-arg "OCTANT_TARBALL_AMD64_SHA256=$amd64_sha" \
      --build-arg "OCTANT_TARBALL_ARM64=$arm64_name" \
      --build-arg "OCTANT_TARBALL_ARM64_SHA256=$arm64_sha" \
      -t "$tag" \
      "$ctx"
  fi
fi
