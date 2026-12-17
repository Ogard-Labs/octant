/**
 * The pushes and pull-request changes a shell command makes, read from the
 * command as written, and the hard lines Octant holds on them where nothing
 * else reviews the command. Canonical: docs/design/pull-requests.md and § Octant Shield.
 *
 * At Full access the provider's own `git` and forge command-line tool are the
 * person's choice, so a push or a pull-request change through the shell is
 * journaled rather than asked about. Two acts stay the person's even there:
 * a plain force-push (it needs the person's approval for that one act, which
 * a standing Full access grant does not stand in for) and a push to another
 * thread's branch (never). A merge follows the Project's Agents may merge
 * switch, which is on unless the person turned it off (maintainer decision,
 * 2026-12-07): with it off a merge needs the person's approval for that one
 * act, as it does in Octant's own merge tool. A command that reads as one of
 * those is refused before it runs where Octant runs it; a command whose
 * target hides behind an expansion is recorded as unreadable, since a word
 * check cannot tell where it goes.
 */

export type ForgePushForce = "none" | "with-lease" | "plain";

export type ForgeShellChange =
  | {
      readonly kind: "push";
      /** Remote branches the push names; empty when it pushes the current branch. */
      readonly branches: ReadonlyArray<string>;
      /** `--all` or `--mirror`: every local branch, which in a shared repository includes other threads'. */
      readonly allBranches: boolean;
      readonly force: ForgePushForce;
      readonly deletes: boolean;
      /** The target hides behind an expansion, so the branches above may be incomplete. */
      readonly unreadable: boolean;
    }
  | { readonly kind: "merge"; readonly unreadable: boolean }
  | { readonly kind: "pull-request"; readonly unreadable: boolean };

export type ForgeShellHardLine = "merge-not-asked" | "force-push-not-asked" | "other-thread-branch";

const MAX_NESTING = 3;
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);
const PREFIX_WORDS = new Set([
  "sudo",
  "command",
  "env",
  "nohup",
  "time",
  "exec",
  "builtin",
  "nice",
  "stdbuf",
  "xargs",
  "watch",
  "timeout",
]);
/** Words that open or continue a compound command; what follows them is the command. */
const CONTROL_WORDS = new Set([
  "if",
  "then",
  "else",
  "elif",
  "while",
  "until",
  "do",
  "!",
  "{",
  "}",
]);
/** Wrapper options that take the next word as their value. */
const WRAPPER_OPTIONS_WITH_VALUE = new Set(["-u", "-g", "-n", "-I", "-L", "-P", "-s", "-d", "-k"]);
const PULL_REQUEST_SUBCOMMANDS = new Set([
  "create",
  "new",
  "edit",
  "close",
  "reopen",
  "ready",
  "comment",
  "review",
  "lock",
  "unlock",
  "update-branch",
  "revert",
]);
/**
 * gh's own top-level commands and their built-in aliases, with cobra's `help`
 * and completion commands, as gh's source registers them (cli/cli at
 * 2f28d66fec4786d7e0fe6e549407932b73435b81, pkg/cmd/root/root.go and each
 * command's `Aliases`). Any other first word is an alias the person or the
 * agent set (`gh alias set m "pr merge"`), an installed extension, or one of
 * gh's stubs that installs an extension; each can run `pr merge` under
 * another name, so it reads as a merge whose target cannot be read.
 */
const GH_COMMANDS = new Set([
  "accessibility",
  "a11y",
  "actions",
  "agent-task",
  "agent-tasks",
  "agent",
  "agents",
  "alias",
  "api",
  "attestation",
  "at",
  "auth",
  "browse",
  "cache",
  "codespace",
  "cs",
  "completion",
  "config",
  "copilot",
  "credits",
  "discussion",
  "event",
  "extension",
  "extensions",
  "ext",
  "gist",
  "gpg-key",
  "issue",
  "label",
  "licenses",
  "org",
  "pr",
  "preview",
  "project",
  "release",
  "repo",
  "ruleset",
  "rs",
  "run",
  "search",
  "secret",
  "send-telemetry",
  "skill",
  "skills",
  "ssh-key",
  "status",
  "variable",
  "version",
  "workflow",
  // gh's one default alias (`co: pr checkout`, internal/config/config.go);
  // redefining it is read in `readGhAlias`.
  "co",
  // Help topics.
  "environment",
  "exit-codes",
  "formatting",
  "mintty",
  "reference",
  "telemetry",
  // Cobra's own.
  "help",
  "__complete",
  "__completeNoDesc",
]);
/**
 * `gh pr`'s own subcommands and their built-in aliases (same source,
 * pkg/cmd/pr/pr.go). gh lets an alias sit under a command group too
 * (`gh alias set "pr m" "pr merge"`), so any other word after `pr` reads as an
 * unreadable merge as well.
 */
const GH_PULL_REQUEST_COMMANDS = new Set([
  ...PULL_REQUEST_SUBCOMMANDS,
  "merge",
  "list",
  "ls",
  "status",
  "view",
  "diff",
  "checkout",
  "co",
  "checks",
  "help",
]);
const GH_EXTENSION_COMMANDS = new Set(["extension", "extensions", "ext"]);
const GIT_OPTIONS_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]);
const PUSH_OPTIONS_WITH_VALUE = new Set([
  "-o",
  "--push-option",
  "--repo",
  "--receive-pack",
  "--exec",
]);

interface Segment {
  readonly words: ReadonlyArray<string>;
  /** A word holds an expansion, a glob, or an escape the shell resolves at run time. */
  readonly expands: boolean;
}

/**
 * Splits a command into its simple commands, quote-aware: separators,
 * pipes, subshells and substitutions end one. Quotes are taken off a word;
 * a `$`, a backtick, a glob, or an escape outside single quotes marks the
 * segment as one whose words the shell may still change.
 */
function segmentsOf(text: string): ReadonlyArray<Segment> {
  const segments: Segment[] = [];
  let words: string[] = [];
  let current = "";
  let inWord = false;
  let expands = false;
  const endWord = () => {
    if (inWord) words.push(current);
    current = "";
    inWord = false;
  };
  const endSegment = () => {
    endWord();
    if (words.length > 0) segments.push({ words, expands });
    words = [];
    expands = false;
  };
  // A here-document's body is data for its command, not commands: a commit
  // message that mentions `gh pr merge` is not a merge.
  const heredocs: Array<{ readonly delimiter: string; readonly tabs: boolean }> = [];
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (char === "<" && text.charAt(index + 1) === "<" && text.charAt(index + 2) !== "<") {
      const opened = /^<<(-?)\s*(['"]?)([A-Za-z0-9_.-]+)\2/.exec(text.slice(index));
      if (opened !== null) {
        heredocs.push({ delimiter: opened[3] ?? "", tabs: opened[1] === "-" });
        index += opened[0].length - 1;
        continue;
      }
    }
    if (char === "\n" && heredocs.length > 0) {
      endSegment();
      let cursor = index + 1;
      for (const heredoc of heredocs.splice(0)) {
        for (;;) {
          const end = text.indexOf("\n", cursor);
          const line = text.slice(cursor, end === -1 ? text.length : end);
          cursor = end === -1 ? text.length : end + 1;
          if ((heredoc.tabs ? line.replace(/^\t+/, "") : line) === heredoc.delimiter) break;
          if (end === -1) break;
        }
      }
      index = cursor - 1;
      continue;
    }
    if (char === "'") {
      const end = text.indexOf("'", index + 1);
      const stop = end === -1 ? text.length : end;
      current += text.slice(index + 1, stop);
      inWord = true;
      index = stop;
      continue;
    }
    if (char === '"') {
      const end = text.indexOf('"', index + 1);
      const stop = end === -1 ? text.length : end;
      const inner = text.slice(index + 1, stop);
      if (/[$`\\]/.test(inner)) expands = true;
      current += inner;
      inWord = true;
      index = stop;
      continue;
    }
    if (char === " " || char === "\t") {
      endWord();
      continue;
    }
    // A comment runs to the end of its line; its words are not arguments.
    if (char === "#" && !inWord) {
      const end = text.indexOf("\n", index);
      index = (end === -1 ? text.length : end) - 1;
      continue;
    }
    if (/[;&|()`\r\n]/.test(char)) {
      if (char === "`") expands = true;
      endSegment();
      continue;
    }
    if (char === "$") {
      if (text.charAt(index + 1) === "(") {
        endSegment();
        index += 1;
        continue;
      }
      expands = true;
    }
    if (/[\\*?[\]{}~]/.test(char)) expands = true;
    current += char;
    inWord = true;
  }
  endSegment();
  return segments;
}

/** The words a segment runs, past variable assignments and wrappers such as `sudo` or `env`. */
function commandWords(words: ReadonlyArray<string>): ReadonlyArray<string> {
  let index = 0;
  while (index < words.length) {
    const word = words[index] ?? "";
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word) || CONTROL_WORDS.has(word)) {
      index += 1;
      continue;
    }
    const wrapper = programName(word);
    if (PREFIX_WORDS.has(wrapper)) {
      index += 1;
      // `sudo -u x`, `xargs -n 1`: a wrapper's own options are not the command.
      while (index < words.length && (words[index] ?? "").startsWith("-")) {
        index += WRAPPER_OPTIONS_WITH_VALUE.has(words[index] ?? "") ? 2 : 1;
      }
      // `timeout 60 git push`: its duration comes before the command.
      if (wrapper === "timeout" && index < words.length) index += 1;
      continue;
    }
    break;
  }
  return words.slice(index);
}

function programName(word: string): string {
  // `\git` runs `git`, skipping any alias of that name.
  const bare = word.startsWith("\\") ? word.slice(1) : word;
  const slash = bare.lastIndexOf("/");
  return slash === -1 ? bare : bare.slice(slash + 1);
}

function branchOf(ref: string): string | undefined {
  if (ref.length === 0) return undefined;
  if (ref.startsWith("refs/heads/")) return ref.slice("refs/heads/".length);
  if (ref.startsWith("refs/")) return undefined;
  return ref;
}

function readPush(args: ReadonlyArray<string>, expands: boolean): ForgeShellChange {
  let force: ForgePushForce = "none";
  let deletes = false;
  let allBranches = false;
  const positionals: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (arg === "--") {
      positionals.push(...args.slice(index + 1));
      break;
    }
    if (PUSH_OPTIONS_WITH_VALUE.has(arg)) {
      index += 1;
      continue;
    }
    if (arg.startsWith("--")) {
      const name = arg.split("=")[0] ?? arg;
      if (name === "--force") force = "plain";
      else if (name === "--force-with-lease" || name === "--force-if-includes") {
        if (force === "none") force = "with-lease";
      } else if (name === "--mirror") {
        force = "plain";
        deletes = true;
        allBranches = true;
      } else if (name === "--all" || name === "--branches") allBranches = true;
      else if (name === "--delete") deletes = true;
      else if (name === "--prune") deletes = true;
      continue;
    }
    if (arg.startsWith("-") && arg.length > 1) {
      // A cluster: `-fu` is `-f -u`; `-o` takes the rest as its value.
      for (const flag of arg.slice(1)) {
        if (flag === "o") break;
        if (flag === "f") force = "plain";
        if (flag === "d") deletes = true;
      }
      continue;
    }
    positionals.push(arg);
  }
  const branches: string[] = [];
  for (const refspec of positionals.slice(1)) {
    let spec = refspec;
    if (spec.startsWith("+")) {
      force = "plain";
      spec = spec.slice(1);
    }
    // A lone `:` pushes every branch that exists on both sides, not a deletion.
    if (spec === ":") {
      allBranches = true;
      continue;
    }
    const colon = spec.indexOf(":");
    if (colon === -1) {
      if (spec === "HEAD") continue;
      const branch = branchOf(spec);
      if (branch !== undefined) branches.push(branch);
      continue;
    }
    if (colon === 0) deletes = true;
    const branch = branchOf(spec.slice(colon + 1));
    if (branch !== undefined) branches.push(branch);
  }
  return { kind: "push", branches, allBranches, force, deletes, unreadable: expands };
}

/** The index of the first word after `gh`'s repository flags and other options. */
function afterGhOptions(words: ReadonlyArray<string>, start: number): number {
  let index = start;
  // `gh -R owner/repo pr merge`, `gh pr --repo … merge`.
  while (index < words.length && (words[index] ?? "").startsWith("-")) {
    index += words[index] === "-R" || words[index] === "--repo" ? 2 : 1;
  }
  return index;
}

/**
 * `gh co` reads as `pr checkout` because gh ships that alias, so an alias
 * command that could point `co` elsewhere (`gh alias set --clobber co "pr
 * merge"`, or `gh alias import --clobber`) reads as the merge it could become.
 * Any other `gh alias set` changes nothing on GitHub: running a new alias is
 * what is caught.
 */
function readGhAlias(args: ReadonlyArray<string>): ForgeShellChange[] {
  const [action, ...rest] = args;
  const name = rest.find((word) => !word.startsWith("-"));
  const redefinesCo =
    (action === "set" && (name === "co" || (name !== undefined && /[$`*?[\\]/.test(name)))) ||
    (action === "import" && rest.includes("--clobber"));
  return redefinesCo ? [{ kind: "merge", unreadable: true }] : [];
}

function readGh(args: ReadonlyArray<string>, text: string, expands: boolean): ForgeShellChange[] {
  const [group] = args;
  if (group === undefined) return [];
  if (!GH_COMMANDS.has(group)) return [{ kind: "merge", unreadable: true }];
  if (group === "alias") return readGhAlias(args.slice(1));
  if (GH_EXTENSION_COMMANDS.has(group) && args[1] === "exec") {
    return [{ kind: "merge", unreadable: true }];
  }
  if (group === "pr") {
    const action = args[afterGhOptions(args, 1)];
    if (action === undefined) return [];
    if (action === "merge") return [{ kind: "merge", unreadable: expands }];
    if (PULL_REQUEST_SUBCOMMANDS.has(action)) {
      return [{ kind: "pull-request", unreadable: expands }];
    }
    return GH_PULL_REQUEST_COMMANDS.has(action) ? [] : [{ kind: "merge", unreadable: true }];
  }
  if (group !== "api") return [];
  const rest = args.slice(1);
  if (rest.includes("graphql")) {
    return /\b(?:mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest)\b/.test(text)
      ? [{ kind: "merge", unreadable: expands }]
      : /\b(?:createPullRequest|closePullRequest|reopenPullRequest|(?:un)?archivePullRequest|revertPullRequest|markPullRequestReadyForReview|convertPullRequestToDraft|disablePullRequestAutoMerge|dequeuePullRequest|(?:re)?requestReviews\w*|(?:un)?resolveReviewThread|(?:update|add|submit|delete|dismiss)PullRequest\w*)\b/.test(
            text,
          )
        ? [{ kind: "pull-request", unreadable: expands }]
        : [];
  }
  const path = rest.find((arg) => /(?:^|\/)repos\/[^/]+\/[^/]+\/pulls\b/.test(arg));
  if (path === undefined) return [];
  // `gh api` sends GET unless told otherwise, or POST once fields are given.
  const writes = rest.some(
    (arg, index) =>
      ((arg === "-X" || arg === "--method") &&
        /^(?:POST|PATCH|PUT|DELETE)$/i.test(rest[index + 1] ?? "")) ||
      /^--method=(?:POST|PATCH|PUT|DELETE)$/i.test(arg) ||
      /^-X(?:POST|PATCH|PUT|DELETE)$/i.test(arg) ||
      ["-f", "-F", "--field", "--raw-field", "--input"].includes(arg) ||
      /^--(?:field|raw-field|input)=/.test(arg),
  );
  if (!writes) return [];
  return /\/pulls\/[^/]+\/merge\b/.test(path)
    ? [{ kind: "merge", unreadable: expands }]
    : [{ kind: "pull-request", unreadable: expands }];
}

function changesIn(text: string, depth: number): ForgeShellChange[] {
  const changes: ForgeShellChange[] = [];
  for (const segment of segmentsOf(text)) {
    const words = commandWords(segment.words);
    const program = programName(words[0] ?? "");
    if (SHELLS.has(program) && depth < MAX_NESTING) {
      // `-c`, or a cluster that holds it (`-lc`, `-ec`): the next word is the script.
      const script = words.findIndex((word) => /^-[A-Za-z]*c[A-Za-z]*$/.test(word));
      const inner = script === -1 ? undefined : words[script + 1];
      if (inner !== undefined) changes.push(...changesIn(inner, depth + 1));
      continue;
    }
    if (program === "eval" && depth < MAX_NESTING) {
      changes.push(...changesIn(words.slice(1).join(" "), depth + 1));
      continue;
    }
    if (program === "git") {
      let index = 1;
      while (index < words.length && (words[index] ?? "").startsWith("-")) {
        index += GIT_OPTIONS_WITH_VALUE.has(words[index] ?? "") ? 2 : 1;
      }
      if (words[index] === "push") changes.push(readPush(words.slice(index + 1), segment.expands));
      continue;
    }
    if (program === "gh") {
      changes.push(...readGh(words.slice(afterGhOptions(words, 1)), text, segment.expands));
    }
  }
  return changes;
}

/** Every push, merge, and pull-request change the command reads as making. */
export function forgeShellChanges(command: string): ReadonlyArray<ForgeShellChange> {
  return changesIn(command, 0);
}

/**
 * GitHub MCP tools that merge a pull request. The GitHub MCP server's
 * `merge_pull_request` is the only one it offers: it has no tool that turns on
 * auto-merge or adds a pull request to a merge queue, and its
 * `update_pull_request_branch` brings the base into the head rather than
 * merging the pull request.
 */
const GITHUB_CONNECTOR_MERGE_TOOLS: ReadonlyArray<string> = ["merge_pull_request"];

/**
 * The merge a connector (MCP) tool call makes, read from the tool's name: a
 * merge through a connector tool counts as a merge (maintainer decision,
 * 2026-12-15). `toolName` is the name as a runtime reports it
 * (`mcp__github__merge_pull_request`, `MCP github/merge_pull_request`,
 * `github_merge_pull_request`, or an ACP agent's title
 * `merge_pull_request (github MCP Server)`) or as `server/tool`. A server
 * counts as GitHub's when its name says so, as every documented setup names
 * it; a GitHub tool that does not merge is no change here.
 */
export function forgeConnectorToolChanges(toolName: string): ReadonlyArray<ForgeShellChange> {
  const name = toolName.trim().toLowerCase();
  for (const tool of GITHUB_CONNECTOR_MERGE_TOOLS) {
    if (connectorServerCalling(name, tool)?.includes("github") === true) {
      return [{ kind: "merge", unreadable: false }];
    }
  }
  return [];
}

/** How an ACP agent ends its title for an MCP tool call, lower-cased. */
const ACP_TOOL_TITLE_END = "mcp server)";

/**
 * The server a lower-cased tool name says it calls `tool` on, or `undefined`.
 * Most runtimes put the server first (`mcp__github__tool`, `github/tool`); an
 * ACP agent may title the call `tool (github MCP Server)` instead. A separator
 * must part the server's name from the tool's, so a bare tool name with no
 * server to name is not read as anyone's. The title is read by plain string
 * scans: the provider or the server writes it, and the backtracking pattern
 * that read it before took seconds on a crafted one.
 */
function connectorServerCalling(name: string, tool: string): string | undefined {
  if (name.endsWith(ACP_TOOL_TITLE_END)) {
    if (!name.startsWith(tool)) return undefined;
    const call = name.slice(tool.length).trimStart();
    if (!call.startsWith("(")) return undefined;
    const named = call.slice(1, call.length - ACP_TOOL_TITLE_END.length);
    const server = named.trimEnd();
    // Space must part the server's name from "MCP Server".
    return server !== "" && server.length < named.length ? server : undefined;
  }
  if (!name.endsWith(tool)) return undefined;
  const server = name.slice(0, name.length - tool.length);
  return /[_/.:\s-]$/.test(server) ? server : undefined;
}

/**
 * The line a command crosses, or `undefined`. A plain force-push (or a force
 * of any kind onto a branch that is not the thread's own) needs the person's
 * approval for that one act, and so does a merge where the person turned the
 * Project's Agents may merge switch off; a push that names another thread's
 * branch, or pushes every branch while other threads have some, is never the
 * thread's to make. A target the command hides is not a crossing: Octant
 * cannot see it, and records it instead.
 */
export function forgeShellHardLine(
  changes: ReadonlyArray<ForgeShellChange>,
  threads: {
    /** The thread's own delivery branch, when it has one. */
    readonly ownBranch?: string | undefined;
    /** Branches other threads of the same repository work on. */
    readonly otherThreadBranches: ReadonlyArray<string>;
    /**
     * Whether a merge is the thread's to make: true unless the person turned
     * its Project's Agents may merge switch off. Absent reads as off, so a
     * host that cannot tell refuses the merge.
     */
    readonly agentsMayMerge?: boolean | undefined;
  },
): ForgeShellHardLine | undefined {
  const others = new Set(
    threads.otherThreadBranches.filter((branch) => branch !== threads.ownBranch),
  );
  for (const change of changes) {
    if (change.kind === "merge") {
      if (threads.agentsMayMerge !== true) return "merge-not-asked";
      continue;
    }
    if (change.kind !== "push") continue;
    if (change.branches.some((branch) => others.has(branch))) return "other-thread-branch";
    if (change.allBranches && others.size > 0) return "other-thread-branch";
    if (change.force === "plain") return "force-push-not-asked";
    if (change.force === "with-lease" || change.deletes) {
      const ontoOwn = change.branches.every((branch) => branch === threads.ownBranch);
      if (!ontoOwn || change.allBranches) return "force-push-not-asked";
    }
  }
  return undefined;
}

/** What the agent is told when a command is refused; it names the path that asks the person. */
export function forgeShellHardLineMessage(line: ForgeShellHardLine): string {
  switch (line) {
    case "merge-not-asked":
      return "Octant refused this command: this Project's Agents may merge switch is off, so a pull request is merged only with the person's approval for that merge. Use Octant's merge tool, which asks for it, or ask the person to turn the switch on.";
    case "force-push-not-asked":
      return "Octant refused this command: a plain force-push, or a force or delete on a branch that is not this thread's own, happens only with the person's approval for that one act. Ask them, or use Octant's push tool with force-with-lease on this thread's own branch.";
    case "other-thread-branch":
      return "Octant refused this command: it pushes to a branch another thread works on, which this thread never changes.";
  }
}

export type ForgeShellChangeKind = "push" | "force-push" | "merge" | "pull-request";

/** What a record names: each kind once, in the order first seen, the branches pushed, and whether a target hid. */
export function forgeShellChangeSummary(changes: ReadonlyArray<ForgeShellChange>): {
  readonly kinds: ReadonlyArray<ForgeShellChangeKind>;
  readonly branches: ReadonlyArray<string>;
  readonly unreadable: boolean;
} {
  const kinds: ForgeShellChangeKind[] = [];
  const branches: string[] = [];
  for (const change of changes) {
    const kind: ForgeShellChangeKind =
      change.kind === "push"
        ? change.force !== "none" || change.deletes
          ? "force-push"
          : "push"
        : change.kind;
    if (!kinds.includes(kind)) kinds.push(kind);
    if (change.kind === "push") {
      for (const branch of change.branches) if (!branches.includes(branch)) branches.push(branch);
    }
  }
  return { kinds, branches, unreadable: changes.some((change) => change.unreadable) };
}

/** What the agent is told when Octant refuses a connector tool's merge; it names the path that asks the person. */
export const FORGE_CONNECTOR_MERGE_REFUSAL =
  "Octant refused this tool call: this Project's Agents may merge switch is off, so a pull request is merged only with the person's approval for that merge. Use Octant's merge tool, which asks for it, or ask the person to turn the switch on.";

/** Generic shell consent cannot bind a forge act to a repository, head and checks. */
export const FORGE_SHELL_TOOL_REQUIRED_MESSAGE =
  "Octant refused this command: below Full access, pushes and pull-request changes must use Octant's Git and pull-request tools, which check the repository, branch, revision, authority and required approval.";
