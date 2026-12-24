/** Fixed arguments for Git started by Octant on the server, including its children. */
const READ_CONFIG = [
  "-c",
  "core.fsmonitor=false",
  "-c",
  "log.showSignature=false",
  "-c",
  "core.hooksPath=/dev/null",
] as const;

export const SERVER_READ_GIT = `git ${READ_CONFIG.join(" ")}`;

/**
 * Run in the same login as the operation, with the checkout in $1. Ask Git
 * for names and scopes only, so no command text leaves the server. As in
 * repositoryFilterCommands, only nonempty local and worktree commands block
 * the operation. Git returns 1 for no matches. Any other error fails closed.
 */
export const CHECK_SERVER_FILTERS = `
filters=$(${SERVER_READ_GIT} -C "$1" config --includes --show-scope --name-only --get-regexp '^filter\\..*\\.(clean|smudge|process)$' '[^[:space:]]') || {
  [ "$?" = 1 ] || { echo "Could not read Git settings." >&2; exit 13; }
}
if [ -n "$filters" ]; then
  while read -r scope name; do
    case "$scope" in
      global|system|command) ;;
      *) echo "Octant cannot inspect this checkout with repository filters." >&2; exit 13 ;;
    esac
  done <<OCTANT_FILTERS
$filters
OCTANT_FILTERS
fi
`;

/** Called only for the read ports and for observations within a mutation. */
export function serverReadArguments(args: readonly string[]): readonly string[] {
  // These ports may prefix a command with -C, -c or --literal-pathspecs.
  // Never treat a path, revision or option value as the subcommand.
  let index = 0;
  while (args[index] === "-C" || args[index] === "-c") index += 2;
  if (args[index] === "--literal-pathspecs") index++;
  const command = args[index];
  const flags =
    command === "diff" || command === "diff-tree" || command === "log" || command === "show"
      ? ["--no-ext-diff", "--no-textconv"]
      : [];
  if (command === "status" || command === "diff") flags.push("--ignore-submodules=dirty");
  return [...READ_CONFIG, ...args.slice(0, index + 1), ...flags, ...args.slice(index + 1)];
}
