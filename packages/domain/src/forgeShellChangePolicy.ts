/**
 * The pushes and pull-request changes a shell command makes, read from the
 * command as written, and the hard lines Octant holds on them where nothing
 * else reviews the command. Canonical: docs/design/pull-requests.md and § Octant Shield.
 *
 * At Full access the provider's own `git` and forge command-line tool are the
 * person's choice, so a push or a pull-request change through the shell is
 * journaled rather than asked about. Two acts stay the person's even there:
 * a force-push, with or without a lease or as a rebase the forge makes (it
 * needs the person's approval for that one act, which a standing Full access grant does not stand in for) and
 * a push to another thread's branch (never). A merge follows the Project's Agents may merge
 * switch, which is on unless the person turned it off (maintainer decision,
 * 2026-12-07): with it off a merge needs the person's approval for that one
 * act, as it does in Octant's own merge tool. A command that reads as one of
 * those is refused before it runs where Octant runs it; a command whose
 * target hides behind an expansion is recorded as unreadable, since a word
 * check cannot tell where it goes.
 *
 * `gh` and `glab` are read by the same words. For `glab`, every `mr`
 * subcommand outside its read list writes, and what GitLab turns into a merge
 * with no merge command (a quick-action line in a note or description, an
 * auto-merge push option on `git push`) counts as one; what may hide a merge
 * (a user's alias, an unreadable endpoint, a body from a file) counts as a
 * merge Octant cannot read (maintainer decisions, 2026-12-15 and 2026-12-17).
 * Push options set in git config before the command cannot be read.
 */

import { gitlabQuickActionsIn } from "./gitlabQuickActions";

export type ForgePushForce = "none" | "with-lease" | "plain";

/**
 * The forge a change says it is made on: a `glab` command, a GitLab push
 * option, a GitLab connector's merge, or a rebase `gh` asks GitHub for. Left
 * out, the change reads as GitHub's, and a plain `git push` takes its Project's
 * forge.
 */
export type ForgeShellForge = "github" | "gitlab";

export type ForgeShellChange =
  | {
      readonly kind: "push";
      /** Remote branches the push names; empty when it pushes the current branch. */
      readonly branches: ReadonlyArray<string>;
      /** `--all` or `--mirror`: every local branch, which in a shared repository includes other threads'. */
      readonly allBranches: boolean;
      readonly force: ForgePushForce;
      readonly deletes: boolean;
      /**
       * The command does not show the target: it hides behind an expansion, or a
       * number or an address stands for it. The branches above may be incomplete.
       */
      readonly unreadable: boolean;
      readonly forge?: ForgeShellForge;
    }
  | {
      readonly kind: "merge";
      readonly unreadable: boolean;
      readonly forge?: ForgeShellForge;
      /**
       * `yes`: the command turns the forge's auto-merge on, which may merge
       * later. `maybe`: it merges now or turns auto-merge on, and the command
       * alone does not say which (glab turns auto-merge on by default when a
       * pipeline runs). Left out, it merges now.
       */
      readonly auto?: "yes" | "maybe";
    }
  | {
      readonly kind: "pull-request";
      readonly unreadable: boolean;
      readonly forge?: ForgeShellForge;
    };

export type ForgeShellHardLine = "merge-not-asked" | "force-push-not-asked" | "other-thread-branch";

const MAX_NESTING = 3;
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);
/** The programs whose commands are read: the forge ones, and those that run another command. */
const READ_PROGRAMS = new Set(["git", "gh", "glab", "eval", ...SHELLS]);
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
/** Every long option of `git push`, to tell which one a cut-short name stands for. */
const PUSH_LONG_OPTIONS = [
  "--all",
  "--atomic",
  "--branches",
  "--delete",
  "--dry-run",
  "--exec",
  "--follow-tags",
  "--force",
  "--force-if-includes",
  "--force-with-lease",
  "--ipv4",
  "--ipv6",
  "--mirror",
  "--porcelain",
  "--progress",
  "--prune",
  "--push-option",
  "--quiet",
  "--receive-pack",
  "--recurse-submodules",
  "--repo",
  "--set-upstream",
  "--signed",
  "--tags",
  "--thin",
  "--verbose",
  "--verify",
] as const;

const PUSH_OPTIONS_WITH_VALUE = new Set([
  "-o",
  "--push-option",
  "--repo",
  "--receive-pack",
  "--exec",
]);

interface Segment {
  readonly words: ReadonlyArray<string>;
  /** Per word: it holds an expansion, a glob, or an escape the shell resolves at run time. */
  readonly wordExpands: ReadonlyArray<boolean>;
  /** A word holds an expansion, a glob, or an escape the shell resolves at run time. */
  readonly expands: boolean;
  /** Where a line ended in a backslash: the word that was open there, and how much of it was read. */
  readonly carried: ReadonlyArray<{ readonly word: number; readonly offset: number }>;
}

/** One word of a command, and whether the shell may still change it. */
interface Word {
  readonly text: string;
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
  let wordExpands: boolean[] = [];
  let current = "";
  let inWord = false;
  let expands = false;
  let currentExpands = false;
  let carried: Array<Segment["carried"][number]> = [];
  // Whether a POSIX shell would still be inside double quotes here. A quote
  // after a backslash ends the string for this reader, as on Windows, where a
  // path may end in one, but does not for that shell.
  let quoted = false;
  const endWord = () => {
    if (inWord) {
      words.push(current);
      wordExpands.push(currentExpands);
    }
    current = "";
    inWord = false;
    currentExpands = false;
  };
  const endSegment = () => {
    endWord();
    if (words.length > 0) segments.push({ words, wordExpands, expands, carried });
    words = [];
    wordExpands = [];
    expands = false;
    carried = [];
  };
  // A here-document's body is data for its command, not commands: a commit
  // message that mentions `gh pr merge` is not a merge.
  const heredocs: Array<{ readonly delimiter: string; readonly tabs: boolean }> = [];
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    // A backslash before a line break carries the command on to the next line.
    if (char === "\\" && text.charAt(index + 1) === "\n") {
      // Standing alone inside a message's quotes it ends no line. Attached to a
      // word it may be the end of a path, whatever the quotes before it say.
      if (!quoted || current.length > 0)
        carried.push({ word: words.length, offset: current.length });
      index += 1;
      continue;
    }
    // An escaped backslash is a word's own, so a line break after it ends the command.
    if (char === "\\" && text.charAt(index + 1) === "\\") {
      expands = true;
      currentExpands = true;
      current += "\\\\";
      inWord = true;
      index += 1;
      continue;
    }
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
      if (/[$`\\]/.test(inner)) {
        expands = true;
        currentExpands = true;
      }
      current += inner;
      inWord = true;
      if (!escapedAt(text, index)) quoted = !quoted;
      if (end !== -1 && !escapedAt(text, end)) quoted = !quoted;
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
      if (char === "\n") quoted = false;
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
      currentExpands = true;
    }
    if (/[\\*?[\]{}~]/.test(char)) {
      expands = true;
      currentExpands = true;
    }
    current += char;
    inWord = true;
  }
  endSegment();
  return segments;
}

/** Whether an odd number of backslashes stands before this character. */
function escapedAt(text: string, index: number): boolean {
  let start = index;
  while (text.charAt(start - 1) === "\\") start -= 1;
  return (index - start) % 2 === 1;
}

/** Where the words a segment runs start, past variable assignments and wrappers such as `sudo` or `env`. */
function commandStart(words: ReadonlyArray<string>): number {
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
  return index;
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

/**
 * A long option by its whole name. Git takes one cut short as long as no other
 * option starts the same way, so `--force-w` is `--force-with-lease`.
 */
function wholePushOption(arg: string): string {
  if (!arg.startsWith("--") || arg === "--") return arg;
  const end = arg.indexOf("=");
  const name = end === -1 ? arg : arg.slice(0, end);
  const named = PUSH_LONG_OPTIONS.filter((option) => option.startsWith(name));
  const [only] = named;
  return only === undefined || named.length > 1 ? arg : `${only}${arg.slice(name.length)}`;
}

/**
 * Reads a `git push`, and the GitLab push options it sends. `pushOptions`
 * holds those set with `git -c push.pushOption=…` before the `push` word.
 */
function readPush(
  args: ReadonlyArray<Word>,
  expands: boolean,
  pushOptions: ReadonlyArray<Word>,
): ForgeShellChange[] {
  let force: ForgePushForce = "none";
  let deletes = false;
  let allBranches = false;
  const positionals: string[] = [];
  const options = [...pushOptions];
  for (let index = 0; index < args.length; index += 1) {
    const word = args[index];
    const arg = wholePushOption(word?.text ?? "");
    if (arg === "--") {
      positionals.push(...args.slice(index + 1).map((next) => next.text));
      break;
    }
    if (arg === "-o" || arg === "--push-option") {
      const value = args[index + 1];
      if (value !== undefined) options.push(value);
      index += 1;
      continue;
    }
    if (PUSH_OPTIONS_WITH_VALUE.has(arg)) {
      index += 1;
      continue;
    }
    if (arg.startsWith("--push-option=")) {
      options.push({
        text: arg.slice("--push-option=".length),
        expands: word?.expands === true,
      });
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
      // A cluster: `-fu` is `-f -u`; `-o` takes the rest as its value, or
      // the next word when nothing follows it.
      const flags = arg.slice(1);
      for (let at = 0; at < flags.length; at += 1) {
        const flag = flags.charAt(at);
        if (flag === "o") {
          const rest = flags.slice(at + 1);
          if (rest !== "") options.push({ text: rest, expands: word?.expands === true });
          else {
            const value = args[index + 1];
            if (value !== undefined) options.push(value);
            index += 1;
          }
          break;
        }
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
  return [
    { kind: "push", branches, allBranches, force, deletes, unreadable: expands },
    ...gitlabPushOptionChanges(options),
  ];
}

/**
 * What GitLab does with a push's options. GitLab turns `merge_request.` (or
 * `mr.`) options into a merge request it creates or edits, and
 * `auto_merge` or `merge_when_pipeline_succeeds` into an auto-merge; a
 * `description` or `title` line that starts with `/` runs as a quick action
 * that may merge. An option Octant cannot read may be any of those, so it
 * counts as a merge it cannot read. Every forge receives the options, and
 * only GitLab acts on them.
 */
function gitlabPushOptionChanges(options: ReadonlyArray<Word>): ForgeShellChange[] {
  const changes: ForgeShellChange[] = [];
  let writes = false;
  for (const option of options) {
    if (option.expands) {
      changes.push(UNREADABLE_GITLAB_MERGE);
      continue;
    }
    const matched = /^([^.]+)\.([^=]+)=?([\s\S]*)$/.exec(option.text);
    const namespace = matched?.[1]?.toLowerCase();
    if (namespace !== "merge_request" && namespace !== "mr") continue;
    const key = matched?.[2]?.toLowerCase() ?? "";
    if (key === "auto_merge" || key === "merge_when_pipeline_succeeds") {
      changes.push({ kind: "merge", unreadable: false, forge: "gitlab", auto: "yes" });
      continue;
    }
    writes = true;
    if (key === "description" || key === "title") {
      changes.push(...quickActionChanges(matched?.[3] ?? "", false));
    }
  }
  return writes
    ? [{ kind: "pull-request", unreadable: false, forge: "gitlab" }, ...changes]
    : changes;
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
 * A rebase the forge makes at the command's request. It rewrites the pull
 * request's branch on the remote, so it reads as a plain force-push beside the
 * write (maintainer decision, 2027-01-01). `word` is what the command names: a
 * branch, or a number or an address that does not say whose branch it is; left
 * out, the current branch's. A rebase inside a merge (`gh pr merge --rebase`,
 * `glab mr merge --rebase`, a merge train) is part of that merge and follows its
 * rule.
 */
function forgeRebase(
  forge: ForgeShellForge,
  word: string | undefined,
  unreadable: boolean,
): ForgeShellChange {
  // `2>&1` or `>/dev/null` after the options is a redirection, not a target.
  const target = word !== undefined && /^\d*[<>]/.test(word) ? undefined : word;
  // Git allows no colon in a branch name; an address and a fork's `owner:branch` have one.
  const hidden = target !== undefined && /^[#!]?\d+$|:/.test(target);
  return {
    kind: "push",
    branches: target === undefined || hidden ? [] : [target],
    allBranches: false,
    force: "plain",
    deletes: false,
    unreadable: unreadable || hidden,
    forge,
  };
}

/**
 * `gh pr update-branch` merges the base into the pull request's branch; with
 * `--rebase` GitHub rewrites that branch.
 */
function readGhUpdateBranch(args: ReadonlyArray<string>, expands: boolean): ForgeShellChange[] {
  const update: ForgeShellChange = { kind: "pull-request", unreadable: expands };
  const rebase = args.findLast((arg) => arg === "--rebase" || arg.startsWith("--rebase="));
  if (rebase === undefined || /=(?:false|f|0)$/i.test(rebase)) return [update];
  return [forgeRebase("github", args[afterGhOptions(args, 0)], expands), update];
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
    const at = afterGhOptions(args, 1);
    const action = args[at];
    if (action === undefined) return [];
    if (action === "merge") {
      // `--auto` turns GitHub's auto-merge on, which merges once the checks pass.
      return args.some((arg) => /^--auto(?:=(?:true|t|1))?$/i.test(arg))
        ? [{ kind: "merge", unreadable: expands, auto: "yes" }]
        : [{ kind: "merge", unreadable: expands }];
    }
    if (action === "update-branch") return readGhUpdateBranch(args.slice(at + 1), expands);
    if (PULL_REQUEST_SUBCOMMANDS.has(action)) {
      return [{ kind: "pull-request", unreadable: expands }];
    }
    return GH_PULL_REQUEST_COMMANDS.has(action) ? [] : [{ kind: "merge", unreadable: true }];
  }
  if (group !== "api") return [];
  const rest = args.slice(1);
  if (rest.includes("graphql")) {
    // `updatePullRequestBranch` merges the base in unless its method is
    // `REBASE`. A method a variable carries counts as one unless `MERGE` is
    // written out.
    const rebase =
      /\bupdatePullRequestBranch\b/.test(text) &&
      (/\bREBASE\b/.test(text) || (/\bupdateMethod\b/.test(text) && !/\bMERGE\b/.test(text)))
        ? [forgeRebase("github", undefined, true)]
        : [];
    return /\b(?:mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest)\b/.test(text)
      ? [...rebase, { kind: "merge", unreadable: expands }]
      : /\b(?:createPullRequest|closePullRequest|reopenPullRequest|(?:un)?archivePullRequest|revertPullRequest|markPullRequestReadyForReview|convertPullRequestToDraft|disablePullRequestAutoMerge|dequeuePullRequest|(?:re)?requestReviews\w*|(?:un)?resolveReviewThread|(?:update|add|submit|delete|dismiss)PullRequest\w*)\b/.test(
            text,
          )
        ? [...rebase, { kind: "pull-request", unreadable: expands }]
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
  // GitHub's REST `update-branch` takes no method and merges the base in.
  return /\/pulls\/[^/]+\/merge\b/.test(path)
    ? [{ kind: "merge", unreadable: expands }]
    : [{ kind: "pull-request", unreadable: expands }];
}

/**
 * glab's built-in top-level commands and their aliases, from `root.go` and
 * each command's `Aliases` at glab `main` 0b83364a5c, plus cobra's own
 * `help`, `completion` and completion helpers. Any other word runs a user's
 * alias, which may be `mr merge`, so it is read as a merge Octant cannot read.
 */
const GLAB_COMMANDS = new Set([
  "alias",
  "analytics",
  "api",
  "artifact-central",
  "ac",
  "artifact-registry",
  "ar",
  "attestation",
  "auth",
  "autoflow",
  "changelog",
  "ci",
  "pipe",
  "pipeline",
  "cluster",
  "completion",
  "config",
  "conf",
  "container-registry",
  "cr",
  "deploy-key",
  "deploy-token",
  "dependency-firewall",
  "df",
  "duo",
  "govern",
  "gpg-key",
  "help",
  "incident",
  "issue",
  "iteration",
  "job",
  "label",
  "milestone",
  "minder",
  "mr",
  "opentofu",
  "terraform",
  "tf",
  "orbit",
  "packages",
  "repo",
  "project",
  "release",
  "runner",
  "runner-controller",
  "rc",
  "schedule",
  "sched",
  "skd",
  "search",
  "securefile",
  "security",
  "service-account",
  "skills",
  "snippet",
  "ssh-key",
  "stack",
  "stacks",
  "timelog",
  "todo",
  "token",
  "check-update",
  "update",
  "user",
  "variable",
  "var",
  "version",
  "v",
  "whatsnew",
  "work-items",
  "__complete",
  "__completeNoDesc",
]);

/** `glab mr` subcommands and aliases that only read; every other one writes. */
const GLAB_MR_READS = new Set([
  "list",
  "ls",
  "view",
  "show",
  "diff",
  "checkout",
  "issues",
  "issue",
  "approvers",
]);

/** glab's own `:name` placeholders, which it fills from the current repository. */
const GLAB_BUILT_IN_PLACEHOLDERS = [
  "group/:namespace/:repo",
  "namespace/:repo",
  "fullpath",
  "id",
  "user",
  "username",
  "group",
  "namespace",
  "repo",
  "branch",
];

/**
 * Which flags of one glab command take a value, by long name, and the long
 * name of each one-letter flag that takes a value or is read; any other
 * letter is a switch.
 */
interface GlabFlags {
  readonly values: ReadonlySet<string>;
  readonly shorts: Readonly<Record<string, string>>;
}

const GLAB_MR_MERGE_FLAGS: GlabFlags = {
  values: new Set(["repo", "sha", "message", "squash-message"]),
  shorts: { R: "repo", m: "message" },
};
const GLAB_MR_CREATE_FLAGS: GlabFlags = {
  values: new Set([
    "repo",
    "title",
    "description",
    "description-file",
    "template",
    "label",
    "assignee",
    "reviewer",
    "source-branch",
    "target-branch",
    "milestone",
    "head",
    "related-issue",
    "target-project",
    "merge-after",
    "attach",
  ]),
  shorts: {
    R: "repo",
    t: "title",
    d: "description",
    l: "label",
    a: "assignee",
    s: "source-branch",
    b: "target-branch",
    m: "milestone",
    H: "head",
    i: "related-issue",
    f: "fill",
  },
};
const GLAB_MR_UPDATE_FLAGS: GlabFlags = {
  values: new Set([
    "repo",
    "state",
    "title",
    "description",
    "description-file",
    "label",
    "unlabel",
    "assignee",
    "reviewer",
    "re-request-review",
    "milestone",
    "target-branch",
    "merge-after",
    "attach",
  ]),
  shorts: {
    R: "repo",
    t: "title",
    d: "description",
    l: "label",
    u: "unlabel",
    a: "assignee",
    m: "milestone",
  },
};
const GLAB_MR_NOTE_FLAGS: GlabFlags = {
  values: new Set([
    "repo",
    "message",
    "reply",
    "file",
    "line",
    "old-line",
    "resolve",
    "unresolve",
    "attach",
  ]),
  shorts: { R: "repo", m: "message" },
};
const GLAB_API_FLAGS: GlabFlags = {
  values: new Set([
    "repo",
    "hostname",
    "method",
    "field",
    "raw-field",
    "form",
    "header",
    "input",
    "output",
    "placeholder",
    "jq",
  ]),
  shorts: {
    R: "repo",
    X: "method",
    F: "field",
    f: "raw-field",
    H: "header",
    i: "include",
    q: "jq",
  },
};

interface GlabFlag {
  readonly name: string;
  readonly value?: Word;
}

/** A glab command's flags, by long name, and its positional words, as cobra parses them. */
function readGlabFlags(
  words: ReadonlyArray<Word>,
  spec: GlabFlags,
): { readonly flags: ReadonlyArray<GlabFlag>; readonly positionals: ReadonlyArray<Word> } {
  const flags: GlabFlag[] = [];
  const positionals: Word[] = [];
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (word === undefined) continue;
    const arg = word.text;
    if (arg === "--") {
      positionals.push(...words.slice(index + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const equals = arg.indexOf("=");
      const name = equals === -1 ? arg.slice(2) : arg.slice(2, equals);
      if (equals !== -1) {
        flags.push({ name, value: { text: arg.slice(equals + 1), expands: word.expands } });
      } else if (spec.values.has(name)) {
        const value = words[index + 1];
        flags.push(value === undefined ? { name } : { name, value });
        index += 1;
      } else flags.push({ name });
      continue;
    }
    if (arg.startsWith("-") && arg.length > 1) {
      for (let at = 1; at < arg.length; at += 1) {
        const letter = arg.charAt(at);
        const name = spec.shorts[letter] ?? letter;
        if (!spec.values.has(name)) {
          flags.push({ name });
          continue;
        }
        // `-mtext` and `-m=text` carry the value in the word; `-m text` in the next.
        const rest = arg.slice(at + 1);
        if (rest !== "") {
          flags.push({
            name,
            value: { text: rest.startsWith("=") ? rest.slice(1) : rest, expands: word.expands },
          });
        } else {
          const value = words[index + 1];
          flags.push(value === undefined ? { name } : { name, value });
          index += 1;
        }
        break;
      }
      continue;
    }
    positionals.push(word);
  }
  return { flags, positionals };
}

/** The value a flag was last given, which is the one glab keeps. */
function lastFlag(
  flags: ReadonlyArray<GlabFlag>,
  ...names: ReadonlyArray<string>
): GlabFlag | undefined {
  return flags.findLast((flag) => names.includes(flag.name));
}

/** A boolean flag cobra reads as false: `--name=false` and its spellings. */
function turnedOff(flag: GlabFlag | undefined): boolean {
  return flag?.value !== undefined && /^(?:false|f|0)$/i.test(flag.value.text);
}

/** Where the subcommand word sits, past flags; `takesValue` names the flags whose value is the next word. */
function subcommandAt(words: ReadonlyArray<Word>, takesValue: ReadonlySet<string>): number {
  for (let index = 0; index < words.length; index += 1) {
    const arg = words[index]?.text ?? "";
    if (arg === "--") return index + 1 < words.length ? index + 1 : -1;
    if (!arg.startsWith("-") || arg === "-") return index;
    if (takesValue.has(arg)) index += 1;
  }
  return -1;
}

const GLAB_REPO_FLAGS = new Set(["-R", "--repo"]);

/**
 * What a note's or description's text does: a line GitLab would run as a
 * quick action may merge or rebase, and a text Octant cannot read may hold one.
 * `required` is set where glab reads the text from stdin or an editor when
 * no flag gives it.
 */
function textChanges(
  text: Word | undefined,
  required: boolean,
  unreadable: boolean,
): ForgeShellChange[] {
  if (text === undefined) return required ? [UNREADABLE_GITLAB_MERGE] : [];
  if (text.expands) return [UNREADABLE_GITLAB_MERGE];
  return quickActionChanges(text.text, unreadable);
}

function gitlabWrite(unreadable: boolean): ForgeShellChange {
  return { kind: "pull-request", unreadable, forge: "gitlab" };
}

/** A quick action may merge now or through auto-merge or the train, and the text alone does not say which. */
function quickActionMerge(unreadable: boolean): ForgeShellChange {
  return { kind: "merge", unreadable, forge: "gitlab", auto: "maybe" };
}

/** What a text's quick actions change: `/rebase` rewrites the branch, and any other may merge. */
function quickActionChanges(text: string, unreadable: boolean): ForgeShellChange[] {
  const { rebases, others } = gitlabQuickActionsIn(text);
  return [
    ...(rebases ? [forgeRebase("gitlab", undefined, true)] : []),
    ...(others ? [quickActionMerge(unreadable)] : []),
  ];
}

const UNREADABLE_GITLAB_MERGE: ForgeShellChange = {
  kind: "merge",
  unreadable: true,
  forge: "gitlab",
};

/** `glab …`, past its root flags: `mr`, `api` and `stack sync` change GitLab; another built-in does not. */
function readGlab(words: ReadonlyArray<Word>, expands: boolean): ForgeShellChange[] {
  const at = subcommandAt(words, GLAB_REPO_FLAGS);
  const command = at === -1 ? undefined : words[at];
  if (command === undefined) return [];
  if (command.expands) return [UNREADABLE_GITLAB_MERGE];
  const rest = words.slice(at + 1);
  if (command.text === "mr") return readGlabMr(rest, expands);
  if (command.text === "api") return readGlabApi(rest);
  if (command.text === "stack" || command.text === "stacks") {
    const sub = rest[subcommandAt(rest, GLAB_REPO_FLAGS)];
    // `glab stack sync` force-pushes the stack's branches, which it names
    // only in its own files, and creates or retargets their merge requests.
    if (sub?.text !== "sync" && sub?.expands !== true) return [];
    return [
      {
        kind: "push",
        branches: [],
        allBranches: false,
        force: "plain",
        deletes: false,
        unreadable: true,
        forge: "gitlab",
      },
      gitlabWrite(expands),
    ];
  }
  return GLAB_COMMANDS.has(command.text) ? [] : [UNREADABLE_GITLAB_MERGE];
}

const GLAB_NOTE_VALUE_FLAGS = new Set([
  "-R",
  "--repo",
  "-m",
  "--message",
  "--reply",
  "--file",
  "--line",
  "--old-line",
  "--resolve",
  "--unresolve",
  "--attach",
]);

/**
 * `glab mr …`: every subcommand outside the read list writes to a merge
 * request, and `rebase` rewrites its branch too.
 */
function readGlabMr(words: ReadonlyArray<Word>, expands: boolean): ForgeShellChange[] {
  const at = subcommandAt(words, GLAB_REPO_FLAGS);
  const sub = at === -1 ? undefined : words[at];
  if (sub === undefined) return [];
  if (sub.expands) return [UNREADABLE_GITLAB_MERGE];
  const rest = words.slice(at + 1);
  if (GLAB_MR_READS.has(sub.text)) return [];
  switch (sub.text) {
    case "merge":
    case "accept": {
      const { flags } = readGlabFlags(rest, GLAB_MR_MERGE_FLAGS);
      const plain = turnedOff(lastFlag(flags, "auto-merge", "when-pipeline-succeeds"));
      return [
        plain
          ? { kind: "merge", unreadable: expands, forge: "gitlab" }
          : { kind: "merge", unreadable: expands, forge: "gitlab", auto: "maybe" },
      ];
    }
    case "create":
    case "new":
      return readGlabMrCreate(rest, expands);
    case "update": {
      const { flags } = readGlabFlags(rest, GLAB_MR_UPDATE_FLAGS);
      return [gitlabWrite(expands), ...descriptionChanges(flags, expands)];
    }
    case "note":
    case "comment":
      return readGlabMrNote(rest, expands);
    case "rebase":
      return [
        forgeRebase("gitlab", rest[subcommandAt(rest, GLAB_REPO_FLAGS)]?.text, expands),
        gitlabWrite(expands),
      ];
    default:
      return [gitlabWrite(expands)];
  }
}

/** A description from `-d`, an editor (`-d -`), a file or a template. */
function descriptionChanges(flags: ReadonlyArray<GlabFlag>, expands: boolean): ForgeShellChange[] {
  if (lastFlag(flags, "description-file", "template") !== undefined)
    return [UNREADABLE_GITLAB_MERGE];
  const description = lastFlag(flags, "description")?.value;
  if (description?.text === "-") return [UNREADABLE_GITLAB_MERGE];
  return textChanges(description, false, expands);
}

function readGlabMrCreate(words: ReadonlyArray<Word>, expands: boolean): ForgeShellChange[] {
  const { flags } = readGlabFlags(words, GLAB_MR_CREATE_FLAGS);
  const changes: ForgeShellChange[] = [gitlabWrite(expands)];
  const autoMerge = lastFlag(flags, "auto-merge");
  if (autoMerge !== undefined && !turnedOff(autoMerge)) {
    changes.push({ kind: "merge", unreadable: expands, forge: "gitlab", auto: "yes" });
  }
  changes.push(...descriptionChanges(flags, expands));
  // `--fill` pushes the branch unless `--push=false`; `--push` pushes it alone.
  const fill = lastFlag(flags, "fill");
  const push = lastFlag(flags, "push");
  const pushes = push !== undefined ? !turnedOff(push) : fill !== undefined && !turnedOff(fill);
  if (pushes) {
    const source = lastFlag(flags, "source-branch")?.value;
    changes.push({
      kind: "push",
      branches: source === undefined || source.text === "" ? [] : [source.text],
      allBranches: false,
      force: "none",
      deletes: false,
      unreadable: source?.expands === true,
      forge: "gitlab",
    });
  }
  return changes;
}

function readGlabMrNote(words: ReadonlyArray<Word>, expands: boolean): ForgeShellChange[] {
  const at = subcommandAt(words, GLAB_NOTE_VALUE_FLAGS);
  const sub = at === -1 ? undefined : words[at]?.text;
  const body = (rest: ReadonlyArray<Word>, required: boolean) => {
    const { flags } = readGlabFlags(rest, GLAB_MR_NOTE_FLAGS);
    // The deprecated `--resolve` and `--unresolve` on a bare note send no text.
    const resolves = lastFlag(flags, "resolve", "unresolve") !== undefined;
    return [
      gitlabWrite(expands),
      ...textChanges(lastFlag(flags, "message")?.value, required && !resolves, expands),
    ];
  };
  switch (sub) {
    case "list":
      return [];
    case "create":
    case "update":
      return body(words.slice(at + 1), true);
    case "delete":
    case "resolve":
    case "reopen":
      return [gitlabWrite(expands)];
    case "draft": {
      const draft = words.slice(at + 1);
      const draftAt = subcommandAt(draft, GLAB_NOTE_VALUE_FLAGS);
      const action = draftAt === -1 ? undefined : draft[draftAt]?.text;
      const after = draft.slice(draftAt + 1);
      if (action === "list") return [];
      if (action === "create" || action === "update") return body(after, true);
      if (action === "publish") return body(after, false);
      return [gitlabWrite(expands)];
    }
    default:
      // A bare `glab mr note` reads its text from `-m`, else stdin or an editor.
      return body(words, true);
  }
}

const GITLAB_REBASE_ENDPOINT = /\/merge_requests\/[^/?#]+\/rebase(?:[/?#]|$)/;

/**
 * `glab api`: a write under `/merge_requests` or `/merge_trains` changes a
 * merge request, its merge endpoints merge, and its rebase endpoint rewrites
 * the branch. glab fills `:name`
 * placeholders before it sends the call, so they are filled here first. A
 * write whose endpoint Octant cannot read, or a GraphQL body it cannot read,
 * may be a merge, so it counts as one Octant cannot read, unless the endpoint
 * as written is a merge request's rebase.
 */
function readGlabApi(words: ReadonlyArray<Word>): ForgeShellChange[] {
  const { flags, positionals } = readGlabFlags(words, GLAB_API_FLAGS);
  const endpoint = positionals[0];
  if (endpoint === undefined) return [];
  const placeholders = new Map<string, string>();
  let placeholdersReadable = true;
  for (const flag of flags) {
    if (flag.name !== "placeholder" || flag.value === undefined) continue;
    if (flag.value.expands) placeholdersReadable = false;
    const equals = flag.value.text.indexOf("=");
    if (equals > 0)
      placeholders.set(flag.value.text.slice(0, equals), flag.value.text.slice(equals + 1));
  }
  const fill = (text: string) => fillGlabPlaceholders(text, placeholders);
  const bodies = flags.filter((flag) =>
    ["field", "raw-field", "form", "input"].includes(flag.name),
  );
  const method = lastFlag(flags, "method")?.value;
  const writes =
    method === undefined
      ? bodies.length > 0
      : method.expands || /^(?:POST|PUT|PATCH|DELETE)$/i.test(method.text);
  if (!writes) return [];
  const path = readableGlabPath(endpoint, placeholdersReadable, fill);
  if (path === undefined) {
    // `projects/$ID/merge_requests/$MR/rebase` still says what it asks for.
    return GITLAB_REBASE_ENDPOINT.test(endpoint.text)
      ? [forgeRebase("gitlab", undefined, true), gitlabWrite(true)]
      : [UNREADABLE_GITLAB_MERGE];
  }
  // A body field: `name=value`, where `-F` and `--form` read a value that
  // starts with `@` from a file or stdin, and `--input` sends a whole file.
  const fields: Array<{ readonly name: string; readonly value: string } | "unreadable"> =
    bodies.map((flag) => {
      const value = flag.value;
      if (flag.name === "input" || value === undefined || value.expands || !placeholdersReadable) {
        return "unreadable";
      }
      const equals = value.text.indexOf("=");
      const name = equals === -1 ? value.text : value.text.slice(0, equals);
      const raw = equals === -1 ? "" : value.text.slice(equals + 1);
      if (flag.name !== "raw-field" && raw.startsWith("@")) return "unreadable";
      return { name, value: fill(raw) };
    });
  if (path === "graphql" || /\/api\/graphql(?:[?#]|$)/.test(path)) return readGlabGraphql(fields);
  if (/\/merge_requests\/[^/?#]+\/merge(?:[/?#]|$)/.test(path)) {
    return [{ kind: "merge", unreadable: false, forge: "gitlab" }];
  }
  if (/\/merge_trains\/merge_requests\/[^/?#]+/.test(path)) {
    return [{ kind: "merge", unreadable: false, forge: "gitlab", auto: "maybe" }];
  }
  if (GITLAB_REBASE_ENDPOINT.test(path)) {
    return [forgeRebase("gitlab", undefined, true), gitlabWrite(false)];
  }
  if (!/\/merge_(?:requests|trains)(?:[/?#]|$)/.test(path)) return [];
  const texts = fields.filter(
    (field) =>
      field === "unreadable" || ["body", "note", "description"].includes(field.name.toLowerCase()),
  );
  return [
    gitlabWrite(false),
    ...(texts.some((field) => field === "unreadable")
      ? [UNREADABLE_GITLAB_MERGE]
      : quickActionChanges(
          texts.map((field) => (field === "unreadable" ? "" : field.value)).join("\n"),
          false,
        )),
  ];
}

/**
 * The path a `glab api` call reaches, or `undefined` when Octant cannot read
 * it: it holds an expansion, a placeholder hides behind one, a `:name`
 * placeholder is left that glab would send as written, or it does not decode.
 */
function readableGlabPath(
  endpoint: Word,
  placeholdersReadable: boolean,
  fill: (text: string) => string,
): string | undefined {
  if (endpoint.expands || !placeholdersReadable) return undefined;
  const filled = fill(endpoint.text);
  const unresolved = filled.replace(glabPlaceholderPattern(GLAB_BUILT_IN_PLACEHOLDERS), "");
  if (/:[A-Za-z]/.test(unresolved.replace(/^[a-z][a-z0-9+.-]*:\/\//i, ""))) return undefined;
  try {
    return decodeURIComponent(filled);
  } catch {
    return undefined;
  }
}

/** glab's own placeholder pattern: the longest name first, ended by a word boundary. */
function glabPlaceholderPattern(names: ReadonlyArray<string>): RegExp {
  const sorted = [...names].sort((a, b) => b.length - a.length);
  return new RegExp(
    `:(${sorted.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`,
    "g",
  );
}

/** Fills the `--placeholder` names glab fills; its own repository names are left as they are. */
function fillGlabPlaceholders(text: string, placeholders: ReadonlyMap<string, string>): string {
  if (placeholders.size === 0) return text;
  return text.replace(
    glabPlaceholderPattern([...GLAB_BUILT_IN_PLACEHOLDERS, ...placeholders.keys()]),
    (match, name: string) => placeholders.get(name) ?? match,
  );
}

/**
 * A `glab api graphql` call: `mergeRequestAccept` merges, other
 * merge-request and note mutations write, and a note or description string
 * that starts a line with `/` may run a quick action that merges or rebases.
 */
function readGlabGraphql(
  fields: ReadonlyArray<{ readonly name: string; readonly value: string } | "unreadable">,
): ForgeShellChange[] {
  if (fields.some((field) => field === "unreadable")) return [UNREADABLE_GITLAB_MERGE];
  const text = fields.map((field) => (field === "unreadable" ? "" : field.value)).join("\n");
  if (!/\bmutation\b/.test(text)) return [];
  if (/\bmergeRequestAccept\b/.test(text))
    return [{ kind: "merge", unreadable: false, forge: "gitlab" }];
  if (
    !/\b(?:mergeRequest[A-Z]\w*|createNote|createDiffNote|createImageDiffNote|updateNote)\b/.test(
      text,
    )
  ) {
    return [];
  }
  // A quote or an escaped newline starts a line of the text GitLab reads.
  return [gitlabWrite(false), ...quickActionChanges(text.replace(/"|\\n/g, "\n"), false)];
}

/** What one call still reads of carried lines; a command on one may hold a script with more. */
interface ReadBudget {
  commands: number;
  /** Lines looked at for a command, whether or not one starts there. */
  lines: number;
}

/** More than anyone writes by hand. What is past them is unread, so it may hold anything. */
const MAX_CARRIED_COMMANDS = 64;
const MAX_CARRIED_LINES = 2_000;
const PAST_THE_BUDGET: ReadonlyArray<ForgeShellChange> = [
  { kind: "merge", unreadable: true },
  {
    kind: "push",
    branches: [],
    allBranches: false,
    force: "plain",
    deletes: false,
    unreadable: true,
  },
];

function changesIn(text: string, depth: number, budget: ReadBudget): ForgeShellChange[] {
  const changes: ForgeShellChange[] = [];
  for (const segment of segmentsOf(text)) {
    changes.push(...commandChanges(segment, text, depth, budget));
    if (budget.commands < 0 || budget.lines < 0) continue;
    budget.lines -= segment.carried.length;
    if (budget.lines < 0) {
      changes.push(...PAST_THE_BUDGET);
      continue;
    }
    for (const command of carriedCommands(segment)) {
      budget.commands -= 1;
      if (budget.commands < 0) {
        changes.push(...PAST_THE_BUDGET);
        break;
      }
      changes.push(...commandChanges(command, text, depth, budget));
    }
  }
  return changes;
}

/**
 * What follows a backslash at a line's end, where it starts a program this
 * reader knows. A POSIX shell carries the command on, but on Windows a path
 * may end in that backslash, and the next line is then a command of its own.
 * The text does not say which shell runs it, so both readings count.
 */
function carriedCommands(segment: Segment): ReadonlyArray<Segment> {
  const commands: Segment[] = [];
  // The joined reading already covers the program it starts itself.
  const read = new Set([programAt(segment.words, 0)?.key]);
  for (const { word, offset } of segment.carried) {
    const rest = (segment.words[word] ?? "").slice(offset);
    const from = rest === "" ? word + 1 : word;
    const words = [...(rest === "" ? [] : [rest]), ...segment.words.slice(word + 1)];
    const program = programAt(words, from);
    if (program === undefined || read.has(program.key)) continue;
    if (!(offset > 0 ? READ_PROGRAMS.has(program.name) : readsCarried(program))) continue;
    read.add(program.key);
    commands.push({
      words,
      wordExpands: segment.wordExpands.slice(from),
      expands: segment.expands,
      carried: [],
    });
  }
  return commands;
}

/**
 * Whether a line that starts with this program is read as its command after a
 * backslash that stands alone, as between the parts of one long command. `gh`
 * and `glab` are also names in a list there, as in `brew install`, and the last
 * part of a path, so the next word has to be one of their commands. After a
 * path that ends in a backslash the line is not a list's.
 */
function readsCarried(program: CarriedProgram): boolean {
  if (program.name === "gh") return GH_COMMANDS.has(program.command);
  if (program.name === "glab") return GLAB_COMMANDS.has(program.command);
  return READ_PROGRAMS.has(program.name);
}

interface CarriedProgram {
  readonly name: string;
  /** Tells it from another program in the same segment. */
  readonly key: string;
  /** The word after it, past `-R owner/repo`. */
  readonly command: string;
}

/** The program these words run. */
function programAt(words: ReadonlyArray<string>, from: number): CarriedProgram | undefined {
  const start = commandStart(words);
  const word = words[start];
  if (word === undefined) return undefined;
  const name = programName(word);
  return {
    name,
    key: `${from + start}:${name}`,
    command: words[afterGhOptions(words, start + 1)] ?? "",
  };
}

function commandChanges(
  segment: Segment,
  text: string,
  depth: number,
  budget: ReadBudget,
): ForgeShellChange[] {
  const start = commandStart(segment.words);
  const words = segment.words.slice(start);
  const read: ReadonlyArray<Word> = words.map((word, index) => ({
    text: word,
    expands: segment.wordExpands[start + index] === true,
  }));
  const program = programName(words[0] ?? "");
  if (SHELLS.has(program) && depth < MAX_NESTING) {
    // `-c`, or a cluster that holds it (`-lc`, `-ec`): the next word is the script.
    const script = words.findIndex((word) => /^-[A-Za-z]*c[A-Za-z]*$/.test(word));
    const inner = script === -1 ? undefined : words[script + 1];
    return inner === undefined ? [] : changesIn(inner, depth + 1, budget);
  }
  if (program === "eval" && depth < MAX_NESTING) {
    return changesIn(words.slice(1).join(" "), depth + 1, budget);
  }
  if (program === "git") {
    let index = 1;
    const pushOptions: Word[] = [];
    while (index < words.length && (words[index] ?? "").startsWith("-")) {
      const option = words[index] ?? "";
      const value = read[index + 1];
      // `git -c push.pushOption=…` sends a push option as `-o` does.
      if (option === "-c" && value !== undefined) {
        const equals = value.text.indexOf("=");
        const key = equals === -1 ? value.text : value.text.slice(0, equals);
        // A key that holds an expansion may name the push option.
        if (/[$`]/.test(key) && value.expands) pushOptions.push({ text: key, expands: true });
        else if (key.toLowerCase() === "push.pushoption" && equals !== -1) {
          pushOptions.push({ text: value.text.slice(equals + 1), expands: value.expands });
        }
      }
      // `--config-env` takes the value from the environment, which no reader sees.
      if (/^--config-env=push\.pushoption=/i.test(option)) {
        pushOptions.push({ text: option, expands: true });
      }
      index += GIT_OPTIONS_WITH_VALUE.has(option) ? 2 : 1;
    }
    return words[index] === "push"
      ? readPush(read.slice(index + 1), segment.expands, pushOptions)
      : [];
  }
  if (program === "glab") return readGlab(read.slice(1), segment.expands);
  if (program === "gh") {
    return readGh(words.slice(afterGhOptions(words, 1)), text, segment.expands);
  }
  return [];
}

/** Every push, merge, and pull-request change the command reads as making. */
export function forgeShellChanges(command: string): ReadonlyArray<ForgeShellChange> {
  return changesIn(command, 0, { commands: MAX_CARRIED_COMMANDS, lines: MAX_CARRIED_LINES });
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
 * GitLab MCP tools that merge a merge request. GitLab documents
 * `accept_merge_request` by name only, so the call is held by its name and
 * links nothing (maintainer decision, 2026-12-17).
 */
const GITLAB_CONNECTOR_MERGE_TOOLS: ReadonlyArray<string> = ["accept_merge_request"];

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
  for (const tool of GITLAB_CONNECTOR_MERGE_TOOLS) {
    if (connectorServerCalling(name, tool)?.includes("gitlab") === true) {
      return [{ kind: "merge", unreadable: false, forge: "gitlab" }];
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
 * The line a command crosses, or `undefined`. A force-push needs the person's
 * approval for that one act, also with a lease, onto the thread's own branch, or
 * as a rebase the forge makes (maintainer decisions, 2027-01-01). So does deleting a branch that is
 * not the thread's own, and a merge where the person turned the Project's
 * Agents may merge switch off. A push that names another thread's branch, or pushes every branch while other threads have some, is never the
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
    if (change.force !== "none") return "force-push-not-asked";
    if (change.deletes) {
      const ontoOwn = change.branches.every((branch) => branch === threads.ownBranch);
      if (!ontoOwn || change.allBranches) return "force-push-not-asked";
    }
  }
  return undefined;
}

/**
 * What the agent is told when a command is refused; it names the path that
 * asks the person, and says "merge request" for a command GitLab runs.
 */
export function forgeShellHardLineMessage(
  line: ForgeShellHardLine,
  forge: "github" | "gitlab" = "github",
): string {
  switch (line) {
    case "merge-not-asked":
      return `Octant refused this command: this Project's Agents may merge switch is off, so a ${forge === "gitlab" ? "merge request" : "pull request"} is merged only with the person's approval for that merge. Use Octant's merge tool, which asks for it, or ask the person to turn the switch on.`;
    case "force-push-not-asked":
      return "Octant refused this command: replacing a branch on the remote, also with a lease, or deleting one that is not this thread's own, happens only when the person allows that one push. Deleting the branch and pushing it again is the same act, and so is having the forge rebase it. To replace this thread's own branch, rebase or amend it in the checkout, then use octant_pull_request with operation force-push, which asks them when it must. To bring in the base branch without replacing anything, merge it in and push normally. If you do not have that tool, leave the push to the person and say so.";
    case "other-thread-branch":
      return "Octant refused this command: it pushes to a branch another thread works on, which this thread never changes.";
  }
}

export type ForgeShellChangeKind = "push" | "force-push" | "merge" | "auto-merge" | "pull-request";

/**
 * What a record names: each kind once, in the order first seen, the branches
 * pushed, whether a target hid, and the forge: GitLab when any change is one
 * only GitLab makes, else GitHub. A merge glab may turn into an auto-merge
 * names both, since the command alone does not say which happens.
 */
export function forgeShellChangeSummary(changes: ReadonlyArray<ForgeShellChange>): {
  readonly kinds: ReadonlyArray<ForgeShellChangeKind>;
  readonly branches: ReadonlyArray<string>;
  readonly unreadable: boolean;
  readonly forge: "github" | "gitlab";
} {
  const kinds: ForgeShellChangeKind[] = [];
  const branches: string[] = [];
  for (const change of changes) {
    const named: ReadonlyArray<ForgeShellChangeKind> =
      change.kind === "push"
        ? [change.force !== "none" || change.deletes ? "force-push" : "push"]
        : change.kind === "merge"
          ? change.auto === "yes"
            ? ["auto-merge"]
            : change.auto === "maybe"
              ? ["merge", "auto-merge"]
              : ["merge"]
          : [change.kind];
    for (const kind of named) if (!kinds.includes(kind)) kinds.push(kind);
    if (change.kind === "push") {
      for (const branch of change.branches) if (!branches.includes(branch)) branches.push(branch);
    }
  }
  return {
    kinds,
    branches,
    unreadable: changes.some((change) => change.unreadable),
    forge: changes.some((change) => change.forge === "gitlab") ? "gitlab" : "github",
  };
}

export type ForgeShellChangeAllowedBy = "agents-may-merge" | "full-access" | "runtime-ask";

/**
 * Who allowed a change that ran, for its record. At Full access a Code
 * thread's merge or auto-merge ran because the Project's Agents may merge
 * switch was on; any other change there, and a folder thread's merge (a Work
 * thread has no such switch), ran on Full access. Below Full access the
 * runtime asked its own reviewer or the person, and the tool call's approval
 * events say which, so the call is named. A command refused, or one past a
 * hard line, was allowed by no one.
 */
export function forgeShellChangeAllowedBy(input: {
  readonly changes: ReadonlyArray<ForgeShellChange>;
  readonly outcome: "refused" | "ran" | "seen-after-start";
  readonly fullAccess: boolean;
  readonly hardLine?: ForgeShellHardLine | undefined;
  /** Whether the thread is a checkout thread, whose Project has the Agents may merge switch. */
  readonly checkoutThread?: boolean | undefined;
  /** The runtime's tool call, below Full access. */
  readonly toolCallId?: string | undefined;
}): { readonly allowedBy?: ForgeShellChangeAllowedBy; readonly toolCallId?: string } {
  if (input.outcome === "refused" || input.hardLine !== undefined) return {};
  if (!input.fullAccess) {
    const toolCallId = input.toolCallId?.trim() ?? "";
    // The record keeps a call id of at most 255 characters; without one the
    // approval events cannot be found, so no one is named.
    return toolCallId === "" || toolCallId.length > 255
      ? {}
      : { allowedBy: "runtime-ask", toolCallId };
  }
  const merges = input.changes.some((change) => change.kind === "merge");
  return {
    allowedBy: merges && input.checkoutThread === true ? "agents-may-merge" : "full-access",
  };
}

/** What the agent is told when Octant refuses a connector tool's merge; it names the path that asks the person. */
export const FORGE_CONNECTOR_MERGE_REFUSAL =
  "Octant refused this tool call: this Project's Agents may merge switch is off, so a pull request is merged only with the person's approval for that merge. Use Octant's merge tool, which asks for it, or ask the person to turn the switch on.";

/** Generic shell consent cannot bind a forge act to a repository, head and checks. */
export const FORGE_SHELL_TOOL_REQUIRED_MESSAGE =
  "Octant refused this command: below Full access, pushes and pull-request changes go through octant_pull_request, which checks the repository, branch, revision, authority and required approval. Its create operation pushes this thread's branch and opens its pull request; force-push replaces the branch after a rebase or an amend. If you do not have that tool, leave the change to the person and say so.";
