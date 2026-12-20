#!/usr/bin/env bash
# A production workspace install needs every manifest and patch, but the
# share process imports source only from the service and these three packages.
set -euo pipefail
context=${1:?expected a fresh build directory}
mkdir "$context"
inputs=(
  .dockerignore bun.lock bunfig.toml package.json patches tsconfig.base.json
  'apps/*/package.json' 'packages/*/package.json' scripts/package.json
  apps/share/Dockerfile apps/share/src apps/share/tsconfig.json
  packages/contracts packages/domain packages/theme
)
# Materialize and fingerprint the same tracked paths, including file modes.
git ls-files -z -- "${inputs[@]}" | git checkout-index --prefix="$context/" --stdin -z
git ls-files --stage -z -- "${inputs[@]}" scripts/share-image-context.sh .github/workflows/share-image.yml |
  shasum -a 256 | cut -d' ' -f1
