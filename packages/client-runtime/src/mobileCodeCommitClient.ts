import {
  decodeCodeOperationCommand,
  GitBranchName,
  MAX_CODE_OPERATION_PATHS,
  type CodeOperationCommand,
  type CodeOperationResult,
  type ThreadWithCheckout,
} from "@octant/contracts";
import { decidesCodeEffectsByApproval } from "@octant/domain";
import { Schema } from "effect";
import {
  executeMobileCodeOperation,
  mobilePushTarget,
  type MobilePushTarget,
} from "./mobileCodeOperationsClient";
import { MobileInboxFailure, type MobileRemoteTransport } from "./mobileInboxClient";
import type { MobilePaneRead } from "./mobileThreadPanesClient";

type GitObservation = Extract<CodeOperationResult, { readonly kind: "git-observed" }>;
type StatusEntry = GitObservation["status"][number];

export type MobileCommitChangeKind = "new" | "changed" | "deleted" | "renamed" | "conflict";

/**
 * One row of the commit list: a changed file, or a folder holding only new
 * files, which Git lists as one entry and the host names like any other path.
 */
export interface MobileCommitFile {
  readonly path: string;
  readonly originalPath?: string;
  readonly kind: MobileCommitChangeKind;
  /** Git has no lines to show for what it does not track. */
  readonly untracked: boolean;
}

/** The uncommitted changes the person is shown, and the state they are bound to. */
export interface MobileCommitChanges {
  readonly stateToken: string;
  readonly headOid?: string;
  readonly head:
    | { readonly kind: "branch"; readonly name: string }
    | { readonly kind: "detached" }
    | { readonly kind: "unborn"; readonly name: string };
  readonly files: ReadonlyArray<MobileCommitFile>;
  /** The entries as Git reported them; the commit is checked against these. */
  readonly entries: ReadonlyArray<StatusEntry>;
  readonly push?: MobilePushTarget;
}

type CommitScope = Pick<ThreadWithCheckout, "id" | "checkoutId" | "deliveryTarget">;

function isConflict({ index, worktree }: StatusEntry): boolean {
  if (index === "U" || worktree === "U") return true;
  return index === worktree && (index === "A" || index === "D");
}

function isInIndex(entry: StatusEntry): boolean {
  return entry.index !== " " && entry.index !== "?";
}

function isUntracked(entry: StatusEntry): boolean {
  return entry.index === "?" || entry.worktree === "?";
}

function changeKind(entry: StatusEntry): MobileCommitChangeKind {
  if (isConflict(entry)) return "conflict";
  if (isUntracked(entry) || entry.index === "A") return "new";
  if (entry.index === "R" || entry.index === "C") return "renamed";
  if (entry.index === "D" || entry.worktree === "D") return "deleted";
  return "changed";
}

function commitChanges(observed: GitObservation, thread: CommitScope): MobileCommitChanges {
  const { head } = observed;
  const push = mobilePushTarget(observed, thread);
  return {
    stateToken: observed.stateToken,
    ...(head.kind === "unborn" ? {} : { headOid: head.oid }),
    head: head.kind === "detached" ? { kind: "detached" } : { kind: head.kind, name: head.name },
    entries: observed.status,
    files: observed.status.map((entry) => ({
      path: entry.path,
      ...(entry.originalPath === undefined ? {} : { originalPath: entry.originalPath }),
      kind: changeKind(entry),
      untracked: isUntracked(entry),
    })),
    ...(push.status === "ready" ? { push: push.value } : {}),
  };
}

/** The files ticked when the list opens: every one but a conflict nobody has settled. */
export function initialMobileCommitChoice(
  changes: Pick<MobileCommitChanges, "files">,
): ReadonlySet<string> {
  return new Set(changes.files.filter((file) => file.kind !== "conflict").map((file) => file.path));
}

/** Whether a ticked entry speaks for this path: itself, or a folder it lies in. */
function covers(chosen: ReadonlySet<string>, path: string): boolean {
  if (chosen.has(path)) return true;
  for (let end = path.indexOf("/"); end !== -1; end = path.indexOf("/", end + 1))
    if (chosen.has(path.slice(0, end))) return true;
  return false;
}

/**
 * The person's ticks carried over to a newer list. A file that was ticked and
 * is still changed stays ticked; one that appeared since is left out until the
 * person ticks it, and `appeared` counts those so they can be told.
 */
export function carryMobileCommitChoice(input: {
  readonly before: Pick<MobileCommitChanges, "files">;
  readonly chosen: ReadonlySet<string>;
  readonly after: Pick<MobileCommitChanges, "files">;
}): { readonly chosen: ReadonlySet<string>; readonly appeared: number } {
  const known = new Set(
    input.before.files.flatMap((file) =>
      file.originalPath === undefined ? [file.path] : [file.path, file.originalPath],
    ),
  );
  const leftOut = new Set([...known].filter((path) => !input.chosen.has(path)));
  const chosen = new Set<string>();
  let appeared = 0;
  for (const { path, originalPath } of input.after.files) {
    // Git folds a folder back into one row when none of its files is staged.
    // The folder is ticked only when every known file in it was.
    const inside = [...known].filter((entry) => entry.startsWith(`${path}/`));
    if (
      covers(input.chosen, path) ||
      (originalPath !== undefined &&
        covers(input.chosen, originalPath) &&
        !leftOut.has(path) &&
        known.has(originalPath)) ||
      (inside.length > 0 && inside.every((entry) => input.chosen.has(entry)))
    )
      chosen.add(path);
    else if (!covers(known, path) && inside.length === 0) appeared += 1;
  }
  return { chosen, appeared };
}

export type MobileCommitPlan =
  | {
      readonly status: "ready";
      readonly unstage: ReadonlyArray<string>;
      readonly stage: ReadonlyArray<string>;
    }
  /** Git commits nothing while a conflict stands, so one left out stops the commit. */
  | { readonly status: "conflict"; readonly paths: ReadonlyArray<string> }
  | { readonly status: "nothing-chosen" };

/** What to move in and out of the index so that it holds the ticked files and nothing else. */
export function planMobileCommit(
  entries: MobileCommitChanges["entries"],
  chosen: ReadonlySet<string>,
): MobileCommitPlan {
  const included = entries.filter((entry) => chosen.has(entry.path));
  if (included.length === 0) return { status: "nothing-chosen" };
  const excluded = entries.filter((entry) => !chosen.has(entry.path));
  const conflicts = excluded.filter(isConflict);
  if (conflicts.length > 0)
    return { status: "conflict", paths: conflicts.map((entry) => entry.path) };
  return {
    status: "ready",
    // A rename occupies two paths, and both sides leave together.
    unstage: [
      ...new Set(
        excluded
          .filter(isInIndex)
          .flatMap((entry) =>
            entry.originalPath === undefined ? [entry.path] : [entry.path, entry.originalPath],
          ),
      ),
    ],
    stage: included
      .filter((entry) => isConflict(entry) || !isInIndex(entry) || entry.worktree !== " ")
      .map((entry) => entry.path),
  };
}

/** Whether the index now holds every ticked change and no other. */
export function indexMatchesMobileChoice(
  entries: MobileCommitChanges["entries"],
  chosen: ReadonlySet<string>,
): boolean {
  const staged = entries.filter(isInIndex);
  if (staged.length === 0 || staged.some(isConflict)) return false;
  const held = new Set<string>();
  for (const { path, originalPath } of staged) {
    if (!covers(chosen, path)) return false;
    held.add(path);
    if (originalPath !== undefined) held.add(originalPath);
  }
  return [...chosen].every(
    (path) => held.has(path) || [...held].some((entry) => entry.startsWith(`${path}/`)),
  );
}

export type MobileGitRefusalReason =
  | "read-only"
  | "approval-unavailable"
  | "cancelled"
  | "nothing-chosen"
  | "conflict"
  | "too-many-files"
  | "identity-missing"
  | "index-locked"
  | "branch-exists"
  | "invalid-branch"
  | "no-commit-yet"
  | "update-needed"
  | "unconfirmed"
  | "failed";

export interface MobileGitRefusal {
  readonly status: "refused";
  readonly reason: MobileGitRefusalReason;
  /** The host's or Git's own words, where it gave some. */
  readonly detail?: string;
}

/** The checkout is no longer as it was shown. `changes` is what it holds now. */
export interface MobileCommitStale {
  readonly status: "changed";
  readonly changes: MobileCommitChanges;
}

type StepResult<T> = { readonly status: "ok"; readonly value: T } | MobileGitRefusal;

type MutationAnswer =
  | { readonly status: "ok"; readonly value: { readonly headBranch?: string } }
  | { readonly status: "stale" }
  | MobileGitRefusal;

interface CommitPorts {
  readonly transport: MobileRemoteTransport;
  readonly thread: ThreadWithCheckout;
  readonly confirmOperation?: (command: CodeOperationCommand) => Promise<string | undefined>;
}

function refused(reason: MobileGitRefusalReason, detail?: string): MobileGitRefusal {
  return { status: "refused", reason, ...(detail === undefined ? {} : { detail }) };
}

function scopeOf(thread: Pick<ThreadWithCheckout, "id" | "checkoutId">) {
  return {
    threadId: thread.id,
    checkoutId: thread.checkoutId,
    operationId: crypto.randomUUID(),
    gitOperationId: crypto.randomUUID(),
  };
}

async function observe(
  transport: MobileRemoteTransport,
  thread: CommitScope,
): Promise<StepResult<MobileCommitChanges>> {
  try {
    const observed = await executeMobileCodeOperation(
      transport,
      decodeCodeOperationCommand({ kind: "observe-git", ...scopeOf(thread), maxDiffBytes: 1 }),
    );
    if (observed.kind === "operation-failed") return refused("failed", observed.failure.message);
    if (observed.kind !== "git-observed") return refused("failed");
    return { status: "ok", value: commitChanges(observed, thread) };
  } catch (cause) {
    return cause instanceof MobileInboxFailure
      ? refused("failed", cause.message)
      : refused("failed");
  }
}

/** The uncommitted changes in a checkout thread's checkout, as the commit form lists them. */
export async function loadMobileCommitChanges(
  transport: MobileRemoteTransport,
  thread: CommitScope,
): Promise<MobilePaneRead<MobileCommitChanges>> {
  const read = await observe(transport, thread);
  if (read.status === "ok") return { status: "ready", value: read.value };
  return {
    status: "unavailable",
    message: read.detail ?? "Uncommitted changes could not be read.",
  };
}

/** Why nothing may be asked of the checkout at all, before any request leaves. */
function standingRefusal(ports: CommitPorts): MobileGitRefusal | undefined {
  if (ports.thread.executionPolicy === "plan") return refused("read-only");
  if (
    decidesCodeEffectsByApproval(ports.thread.executionPolicy) &&
    ports.confirmOperation === undefined
  )
    return refused("approval-unavailable");
  return undefined;
}

/** One change to the checkout, confirmed on this phone first where the thread asks for it. */
async function mutate(
  ports: CommitPorts,
  fields: Readonly<Record<string, unknown>>,
): Promise<MutationAnswer> {
  let sent = false;
  try {
    const command = decodeCodeOperationCommand({ ...scopeOf(ports.thread), ...fields });
    if (
      decidesCodeEffectsByApproval(ports.thread.executionPolicy) &&
      (await ports.confirmOperation?.(command)) === undefined
    )
      return refused("cancelled");
    sent = true;
    const result = await executeMobileCodeOperation(ports.transport, command);
    if (result.kind === "operation-failed") return refused("failed", result.failure.message);
    if (result.kind !== "git-mutation-state") return refused("failed");
    if (result.state === "completed")
      return {
        status: "ok",
        value: result.headBranch === undefined ? {} : { headBranch: result.headBranch },
      };
    switch (result.reason) {
      case "stale-state":
      case "unlisted-path":
        return { status: "stale" };
      case "identity-missing":
      case "index-locked":
      case "branch-exists":
      case "invalid-branch":
        return refused(result.reason, result.detail);
      case "invalid-commit":
        return refused(
          command.kind === "create-git-branch" ? "no-commit-yet" : "failed",
          result.detail,
        );
      case "read-only":
        return refused("read-only");
      default:
        return refused("failed", result.detail);
    }
  } catch (cause) {
    if (cause instanceof MobileInboxFailure) {
      if (cause.category === "incompatible") return refused("update-needed");
      if (cause.category === "rejected") return refused("failed", cause.message);
    }
    // A request that never got an answer may still have run on the computer.
    return refused(sent ? "unconfirmed" : "failed");
  }
}

/** Reads the checkout again after a stale answer, so the person sees what it holds now. */
async function reread(ports: CommitPorts): Promise<MobileCommitStale | MobileGitRefusal> {
  const read = await observe(ports.transport, ports.thread);
  return read.status === "ok" ? { status: "changed", changes: read.value } : read;
}

/**
 * Brings the index to exactly the ticked files. Every step is bound to a state
 * the person was shown or that this phone's own step left behind, and a file
 * list that moved in between ends in `changed`.
 */
async function stageChosen(
  ports: CommitPorts,
  changes: MobileCommitChanges,
  chosen: ReadonlySet<string>,
): Promise<StepResult<MobileCommitChanges> | MobileCommitStale> {
  const plan = planMobileCommit(changes.entries, chosen);
  if (plan.status === "conflict") return refused("conflict", plan.paths.join(", "));
  if (plan.status !== "ready") return refused(plan.status);
  if (Math.max(plan.stage.length, plan.unstage.length) > MAX_CODE_OPERATION_PATHS)
    return refused("too-many-files");
  let current = changes;
  for (const [kind, paths] of [
    ["unstage-git", plan.unstage],
    ["stage-git", plan.stage],
  ] as const) {
    if (paths.length === 0) continue;
    const answer = await mutate(ports, { kind, paths, expectedStateToken: current.stateToken });
    if (answer.status === "stale") return reread(ports);
    if (answer.status !== "ok") return answer;
    const read = await observe(ports.transport, ports.thread);
    if (read.status !== "ok") return read;
    current = read.value;
  }
  return indexMatchesMobileChoice(current.entries, chosen)
    ? { status: "ok", value: current }
    : { status: "changed", changes: current };
}

/** Whether the phone may send this name; the host asks Git itself before it makes the branch. */
export const isMobileBranchName: (name: string) => boolean = Schema.is(GitBranchName);

export type MobileCommitOutcome = (
  | {
      readonly status: "committed";
      /** The branch the commit is on; absent on a detached checkout. */
      readonly branch?: string;
      /** What the checkout holds after the commit, when it could be read. */
      readonly changes?: MobileCommitChanges;
    }
  | MobileCommitStale
  | (MobileGitRefusal & {
      /** What the checkout holds now, when a step of this commit had moved it. */
      readonly changes?: MobileCommitChanges;
    })
) & {
  /** The new branch was made and the checkout is on it, whatever came of the commit. */
  readonly branchMade?: string;
};

/**
 * Commits exactly the ticked files with the person's message, on a new branch
 * when one is named. The checkout is the host's: every step carries the state
 * it was decided on, and nothing here retries on a state the person has not
 * seen. A commit that fails after the branch was made says so in `branchMade`.
 */
export async function commitMobileCodeChanges(
  input: CommitPorts & {
    readonly changes: MobileCommitChanges;
    readonly chosen: ReadonlySet<string>;
    readonly message: string;
    readonly newBranch?: string;
  },
): Promise<MobileCommitOutcome> {
  const standing = standingRefusal(input);
  if (standing !== undefined) return standing;
  // Everything the phone can tell is wrong comes before the branch is made.
  const plan = planMobileCommit(input.changes.entries, input.chosen);
  if (plan.status === "conflict") return refused("conflict", plan.paths.join(", "));
  if (plan.status !== "ready") return refused(plan.status);

  let current = input.changes;
  let made: { readonly branchMade?: string } = {};
  if (input.newBranch !== undefined) {
    if (!isMobileBranchName(input.newBranch)) return refused("invalid-branch");
    const answer = await mutate(input, {
      kind: "create-git-branch",
      branch: input.newBranch,
      expectedStateToken: current.stateToken,
    });
    if (answer.status === "stale") return reread(input);
    if (answer.status !== "ok") return answer;
    made = { branchMade: answer.value.headBranch ?? input.newBranch };
    const read = await observe(input.transport, input.thread);
    if (read.status !== "ok") return { ...read, ...made };
    if (!sameEntries(read.value.entries, current.entries))
      return { status: "changed", changes: read.value, ...made };
    current = read.value;
  }

  const staged = await stageChosen(input, current, input.chosen);
  if (staged.status === "changed") return { ...staged, ...made };
  if (staged.status !== "ok") return withFreshChanges(input, staged, made);
  current = staged.value;
  const answer = await mutate(input, {
    kind: "commit-git",
    message: input.message,
    stagedSummary: current.entries.filter(isInIndex),
    expectedStateToken: current.stateToken,
  });
  if (answer.status === "stale") return { ...(await reread(input)), ...made };
  if (answer.status !== "ok") return withFreshChanges(input, answer, made);
  const after = await observe(input.transport, input.thread);
  return {
    status: "committed",
    ...(current.head.kind === "detached" ? {} : { branch: current.head.name }),
    ...(after.status === "ok" ? { changes: after.value } : {}),
    ...made,
  };
}

/** After a refusal the list on screen may be a step old, so the next try starts from a fresh one. */
async function withFreshChanges(
  ports: CommitPorts,
  refusal: MobileGitRefusal,
  made: { readonly branchMade?: string },
): Promise<MobileCommitOutcome> {
  const read = await observe(ports.transport, ports.thread);
  return { ...refusal, ...made, ...(read.status === "ok" ? { changes: read.value } : {}) };
}

function sameEntries(
  left: MobileCommitChanges["entries"],
  right: MobileCommitChanges["entries"],
): boolean {
  return (
    left.length === right.length &&
    left.every((entry, index) => {
      const other = right[index];
      return (
        entry.path === other?.path &&
        entry.originalPath === other.originalPath &&
        entry.index === other.index &&
        entry.worktree === other.worktree
      );
    })
  );
}

export type MobileCommitDraftOutcome =
  | {
      readonly status: "drafted";
      readonly message: string;
      readonly changes: MobileCommitChanges;
    }
  /** The host had no draft to give. `changes` carries the ticked files already staged. */
  | { readonly status: "no-draft"; readonly changes: MobileCommitChanges }
  | MobileCommitStale
  | (MobileGitRefusal & { readonly changes?: MobileCommitChanges });

/**
 * Asks the thread's own provider for a commit message. The host drafts from
 * what is staged, so the ticked files are staged first; nothing is committed.
 */
export async function draftMobileCommitMessage(
  input: CommitPorts & {
    readonly changes: MobileCommitChanges;
    readonly chosen: ReadonlySet<string>;
  },
): Promise<MobileCommitDraftOutcome> {
  const standing = standingRefusal(input);
  if (standing !== undefined) return standing;
  const staged = await stageChosen(input, input.changes, input.chosen);
  if (staged.status === "changed") return staged;
  if (staged.status !== "ok") {
    const read = await observe(input.transport, input.thread);
    return { ...staged, ...(read.status === "ok" ? { changes: read.value } : {}) };
  }
  const changes = staged.value;
  try {
    const result = await executeMobileCodeOperation(
      input.transport,
      decodeCodeOperationCommand({
        kind: "draft-git-text",
        operationId: crypto.randomUUID(),
        threadId: input.thread.id,
        checkoutId: input.thread.checkoutId,
        purpose: "commit-message",
      }),
    );
    if (result.kind === "operation-failed")
      return { ...refused("failed", result.failure.message), changes };
    if (
      result.kind !== "git-draft-state" ||
      result.state !== "completed" ||
      result.title === undefined
    )
      return { status: "no-draft", changes };
    return {
      status: "drafted",
      message: result.body === undefined ? result.title : `${result.title}\n\n${result.body}`,
      changes,
    };
  } catch {
    return { status: "no-draft", changes };
  }
}
