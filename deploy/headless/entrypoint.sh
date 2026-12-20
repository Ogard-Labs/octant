#!/bin/sh
set -eu

starts_server() {
  # The image supplies the CLI path as $1. The web launcher can also
  # start a host when it cannot reach one in this container.
  [ "${2-}" = web ] && return 0
  [ "${2-}" = server ] || return 1
  shift 2
  # --port can precede the subcommand. Like the CLI, only consume its
  # value when the following argument is not another flag.
  while [ "${1-}" = --port ] && [ "$#" -ge 2 ]; do
    shift
    case "$1" in
      --*) ;;
      *) shift ;;
    esac
  done
  [ "${1-}" = run ]
}

# Each container has its own /tmp control socket and PID namespace. Claim
# the shared directory before the host can recover a seemingly stale owner.
if starts_server "$@"; then
  if [ ! -d "${OCTANT_DATA_DIR-}" ]; then
    echo "Octant requires a mounted data directory." >&2
    exit 1
  fi
  # Keep the descriptor open across exec and supervised server restarts.
  # The kernel releases it even on SIGKILL, with no stale file to remove.
  exec 9<"$OCTANT_DATA_DIR"
  /usr/bin/flock -n -E 75 9 || {
    status=$?
    if [ "$status" -eq 75 ]; then
      echo "Octant data directory is already in use. Stop the running container before starting its replacement." >&2
    fi
    exit "$status"
  }
fi

exec "$@"
