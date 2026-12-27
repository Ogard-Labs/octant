#!/usr/bin/env bash
set -euo pipefail

# The runner image usually has usable indexes. Refresh once if a package
# is missing or the mirror no longer serves the version in those indexes.
install=(sudo apt-get install -y --no-install-recommends "$@")
if ! "${install[@]}"; then
  echo "Refreshing Ubuntu package indexes before retrying the install." >&2
  sudo apt-get update --error-on=any -o Acquire::Languages=none
  "${install[@]}"
fi
