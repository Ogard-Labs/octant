import type {
  CheckoutRuntimeRemoteStep,
  CodeCheckoutId,
  CodeRepositoryId,
} from "@octant/contracts/checkout-threads";
import type {
  PermissionPersistence,
  ProviderDriverKind,
  ProviderExecutionPolicy,
} from "@octant/contracts/providers";
import { folderContainsPath } from "./projectPolicy";
import { isNativeHarnessDriverKind } from "./providerPolicy";

export type CodeCheckoutReachScope = "primary-only" | "git-and-review";

/**
 * Computes the extra bound roots for a ready worktree-set thread:
 * - linked worktree paths replace their original repository folders;
 * - any Project extra folder that equals or contains a chosen repository's
 *   original checkout is excluded so a confined turn can never write to an
 *   original checkout through an extra-folder grant;
 * - unlinked extra folders remain writable as before;
 * - the shared thread folder itself is never included.
 */
export function resolveWorktreeSetExtraFolders(input: {
  readonly primaryWorktreePath: string;
  readonly linkedWorktreePaths: ReadonlyArray<string>;
  readonly chosenOriginalRepositoryPaths: ReadonlyArray<string>;
  readonly projectExtraFolders: ReadonlyArray<string>;
}): ReadonlyArray<string> {
  const unlinkedExtraFolders = input.projectExtraFolders.filter(
    (extraFolder) =>
      !input.chosenOriginalRepositoryPaths.some(
        (repoRoot) =>
          extraFolder === repoRoot ||
          folderContainsPath(extraFolder, repoRoot) ||
          folderContainsPath(repoRoot, extraFolder),
      ),
  );
  return [...new Set([...input.linkedWorktreePaths, ...unlinkedExtraFolders])].filter(
    (folder) => folder !== input.primaryWorktreePath,
  );
}

export interface ThreadCheckoutMembership {
  readonly checkoutId: CodeCheckoutId;
  readonly repositoryId: CodeRepositoryId;
  readonly linkedCheckouts?:
    | ReadonlyArray<{
        readonly checkoutId: CodeCheckoutId;
        readonly repositoryId: CodeRepositoryId;
        readonly label: string;
      }>
    | undefined;
}

export type ThreadCheckoutReach =
  | {
      readonly reachable: true;
      readonly role: "primary" | "linked";
      readonly checkoutId: CodeCheckoutId;
      readonly repositoryId: CodeRepositoryId;
      readonly label?: string;
    }
  | { readonly reachable: false };

/**
 * Whether `thread` may address `checkoutId` under `scope`.
 *
 * Diff, staging, commit, push, and pull-request operations may target either
 * the thread's primary checkout or one of its explicitly linked checkouts
 * (`git-and-review`). Every other operation stays primary-only so linked
 * repositories never widen turns, terminals, tests, rewinds, or child runs.
 */
export function threadReachesCheckout(
  thread: ThreadCheckoutMembership,
  checkoutId: CodeCheckoutId,
  scope: CodeCheckoutReachScope = "git-and-review",
): ThreadCheckoutReach {
  if (String(thread.checkoutId) === String(checkoutId)) {
    return {
      reachable: true,
      role: "primary",
      checkoutId: thread.checkoutId,
      repositoryId: thread.repositoryId,
    };
  }
  if (scope !== "git-and-review") return { reachable: false };
  const linked = thread.linkedCheckouts?.find(
    (entry) => String(entry.checkoutId) === String(checkoutId),
  );
  if (linked === undefined) return { reachable: false };
  return {
    reachable: true,
    role: "linked",
    checkoutId: linked.checkoutId,
    repositoryId: linked.repositoryId,
    label: linked.label,
  };
}

/**
 * Operations whose checkout scope may target any repository linked to the
 * thread (diff, staging, commit, push, pull request). Everything else stays
 * on the primary checkout.
 */
export function codeOperationReachScope(commandKind: string): CodeCheckoutReachScope {
  switch (commandKind) {
    case "observe-git":
    case "prepare-git-hunks":
    case "stage-git-hunks":
    case "unstage-git-hunks":
    case "reverse-git-hunks":
    case "stage-git":
    case "unstage-git":
    case "discard-git-changes":
    case "commit-git":
    case "push-git":
    case "draft-git-text":
    case "switch-git-branch":
    case "create-git-branch":
    case "create-pull-request":
    case "update-pull-request":
    case "comment-pull-request":
    case "merge-pull-request":
    case "observe-pull-request":
    case "prepare-review-target":
      return "git-and-review";
    default:
      return "primary-only";
  }
}

export type CodeActor = "local-user" | "agent" | "remote-client";
export type CodeOperation =
  | "read"
  | "edit"
  | "terminal"
  | "test"
  | "stage"
  | "unstage"
  | "discard"
  | "restore-checkpoint"
  | "commit"
  | "push"
  | "create-pr"
  | "update-pr"
  | "merge-run"
  | "managed-root"
  | "pr-mutation";
export type CheckoutThreadPolicyDecisionValue =
  | "allow"
  | "deny"
  | "prompt"
  | "request-local-confirmation"
  | "host-clamped"
  | "host-thread-clamped"
  | "host-thread-credential-clamped";

export interface CheckoutThreadPolicyInput {
  readonly actor: CodeActor;
  readonly posture: ProviderExecutionPolicy;
  readonly operation: CodeOperation;
  /**
   * Who is asking. `agent` (default) is a provider acting on the user's
   * behalf and is what the approval-gated posture exists to gate. `user` is
   * the local person acting directly (e.g. saving in the editor, opening a
   * repository terminal): their own action is the approval, so a plain edit
   * or their own confined shell needs no further prompt. Plan mode stays
   * read-only for both.
   */
  readonly initiator?: "agent" | "user";
}

export interface CheckoutThreadPolicyDecision {
  readonly decision: CheckoutThreadPolicyDecisionValue;
}

/**
 * Rank of a Code access posture from least authority to most. Used everywhere
 * a per-message intent is compared with a thread grant: a turn may only ever
 * sit at or below the thread.
 */
export const ACCESS_POSTURE_RANK = {
  plan: 0,
  "approval-gated": 1,
  "auto-accept-edits": 2,
  "full-access": 3,
} as const satisfies Record<ProviderExecutionPolicy, number>;

/** Postures from least authority to most, for composer option lists. */
export const ACCESS_POSTURES_NARROWEST_FIRST = [
  "plan",
  "approval-gated",
  "auto-accept-edits",
  "full-access",
] as const satisfies ReadonlyArray<ProviderExecutionPolicy>;

/**
 * The posture a turn actually runs under.
 *
 * The composer sends an intent; the host clamps it to the thread's grant so a
 * per-message choice can only narrow. Asking for more than the thread allows
 * is not a refusal of the turn — the turn still runs, under the thread. Plan
 * is the floor: a Plan thread stays read-only even when the intent names a
 * writing posture.
 */
export function clampTurnAccessPosture(input: {
  readonly requested?: ProviderExecutionPolicy;
  readonly thread: ProviderExecutionPolicy;
}): ProviderExecutionPolicy {
  if (input.requested === undefined) return input.thread;
  return ACCESS_POSTURE_RANK[input.requested] <= ACCESS_POSTURE_RANK[input.thread]
    ? input.requested
    : input.thread;
}

/** Postures the composer may offer for the next turn given the thread's grant. */
export function accessPosturesAtOrBelow(
  ceiling: ProviderExecutionPolicy,
): ReadonlyArray<ProviderExecutionPolicy> {
  const rank = ACCESS_POSTURE_RANK[ceiling];
  return ACCESS_POSTURES_NARROWEST_FIRST.filter((posture) => ACCESS_POSTURE_RANK[posture] <= rank);
}

/**
 * Postures that would widen the thread. The composer offers these as a grant
 * raise, never as a one-shot: a turn may only sit at or below the thread.
 */
export function accessPosturesAbove(
  floor: ProviderExecutionPolicy,
): ReadonlyArray<ProviderExecutionPolicy> {
  const rank = ACCESS_POSTURE_RANK[floor];
  return ACCESS_POSTURES_NARROWEST_FIRST.filter((posture) => ACCESS_POSTURE_RANK[posture] > rank);
}

/**
 * Whether this posture decides gated Code effects by explicit approval.
 *
 * Accept edits changes how one class is decided — project file writes —
 * and nothing else, so every surface that asks "does this effect need an
 * approval receipt?" must treat it exactly as it treats approval-gated. Asking
 * that question by equality against `"approval-gated"` is what would silently
 * let the new posture through an approval gate.
 */
export function decidesCodeEffectsByApproval(posture: ProviderExecutionPolicy): boolean {
  return posture === "approval-gated" || posture === "auto-accept-edits";
}

/**
 * Whether a checkout thread shown as Full access still has its approvals asked.
 *
 * A session-only grant of Full access lives in the window's memory; the
 * journaled thread stays approval-gated. Provider runtimes receive the
 * window's grant with each turn, but Octant's own agent decides every tool
 * call from the journaled thread, so under a session-only grant it still
 * asks before it writes or runs a command. A remembered grant is journaled
 * as Full access and is honoured. Surfaces that print the posture read this
 * so the words match what happens.
 */
export function harnessAsksUnderSessionFullAccess(input: {
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly permissionPersistence: PermissionPersistence;
  readonly driverKind: ProviderDriverKind;
}): boolean {
  return (
    input.executionPolicy === "full-access" &&
    input.permissionPersistence === "current-session" &&
    isNativeHarnessDriverKind(input.driverKind)
  );
}

/**
 * Whether the harness's native reviewer answers approval prompts for this
 * thread, instead of the user.
 *
 * The flag is orthogonal to the posture: it changes who answers a prompt, not
 * what the sandbox permits. It is effective only when the posture produces
 * prompts (`approval-gated` or `auto-accept-edits`), the provider reports the
 * capability, and, under Strict, the thread has not ingested untrusted
 * content. Under Strict taint still wins: a tainted thread cannot delegate,
 * so irreversible classes come back to the user. Outside Strict outside
 * content marks the thread and the provider's own reviewer keeps answering,
 * as it does on its own (Architecture: "Octant adds no restrictions of its
 * own unless Strict is on").
 */
export function harnessAutoReviewEffective(input: {
  readonly autoApprove: boolean;
  readonly posture: ProviderExecutionPolicy;
  readonly externalContentIngested: boolean;
  readonly strict: boolean;
  readonly capabilitySupported: boolean;
}): boolean {
  return (
    input.autoApprove &&
    input.capabilitySupported &&
    decidesCodeEffectsByApproval(input.posture) &&
    !(input.externalContentIngested && input.strict)
  );
}

/**
 * Whether a turn under this posture may leave the repository different than it
 * found it.
 *
 * Plan is read-only, and read-only is a promise about the repository, not only
 * about the working tree: a host that records a restore point by writing trees
 * into the object database has still written to a repository the user was told
 * nothing would be written to. Ask this before any preparatory write, not only
 * before the effects a provider requests.
 */
export function mayWriteToRepository(posture: ProviderExecutionPolicy): boolean {
  return posture !== "plan";
}

export interface InPlaceRestoreTurn {
  readonly threadId: string;
  readonly checkoutRoot: string;
  readonly state: "running" | "waiting" | "completed" | "interrupted" | "failed";
  readonly posture: ProviderExecutionPolicy;
}

/**
 * Whether another thread's live turn would race an in-place restore of the
 * requester's checkout. A turn parked on an approval counts: it writes as soon
 * as it is answered. Roots are compared as paths, never by checkout id, which
 * differs between two Projects on one folder; a managed worktree has its own
 * path and so never matches.
 */
export function turnBlocksInPlaceRestore(
  turn: InPlaceRestoreTurn,
  requester: { readonly threadId: string; readonly checkoutRoot: string },
): boolean {
  return (
    turn.threadId !== requester.threadId &&
    turn.checkoutRoot === requester.checkoutRoot &&
    (turn.state === "running" || turn.state === "waiting") &&
    mayWriteToRepository(turn.posture)
  );
}

/**
 * Whether nothing could ever say how this step ended, once its answer is lost.
 * A lost comment is looked for by its pull request and the count taken before
 * it was sent, and nobody is asked about one. Without both, holding the thread
 * for it would hold the thread for good.
 */
export function lostStepCannotBeSettled(step: CheckoutRuntimeRemoteStep | undefined): boolean {
  return (
    step?.kind === "pull-request" &&
    step.action === "comment" &&
    (step.pullRequest === undefined || step.priorMatches === undefined)
  );
}

const RESTORE_REFUSAL_TITLE_LIMIT = 100;

/** `title` is given only when the writing thread is in the requester's Project. */
export function inPlaceRestoreRefusalText(
  title?: string,
  action: "restore" | "discard" | "switch" = "restore",
): string {
  if (title === undefined) {
    return `A thread in another Project is writing in this checkout. Wait for its turn to finish or stop it, then ${action}.`;
  }
  // Cut by code point: a UTF-16 slice can split an emoji into a lone surrogate.
  const shown = Array.from(title).slice(0, RESTORE_REFUSAL_TITLE_LIMIT).join("");
  return `Another thread is writing in this checkout: "${shown}". Wait for its turn to finish or stop it, then ${action}.`;
}

export function authorizeCodeOperation(
  input: CheckoutThreadPolicyInput,
): CheckoutThreadPolicyDecision {
  if (input.operation === "pr-mutation") return { decision: "deny" };
  if (input.operation === "managed-root") {
    return {
      decision: input.posture === "plan" ? "deny" : "request-local-confirmation",
    };
  }

  if (input.actor === "remote-client") {
    if (input.operation === "read") return { decision: "host-clamped" };
    if (input.posture === "plan") return { decision: "deny" };
    if (
      input.operation === "push" ||
      input.operation === "create-pr" ||
      input.operation === "update-pr"
    ) {
      return { decision: "host-thread-credential-clamped" };
    }
    // A remote client may ask for a merge into the person's own checkout, but
    // it is clamped to the host's thread authority like every other mutation:
    // the decision is still made where the checkout is.
    if (input.operation === "merge-run") return { decision: "host-thread-clamped" };
    return { decision: "host-thread-clamped" };
  }

  if (input.operation === "read") return { decision: "allow" };
  if (input.posture === "plan") return { decision: "deny" };
  if (
    input.initiator === "user" &&
    (input.operation === "edit" || input.operation === "terminal")
  ) {
    return { decision: "allow" };
  }
  // Accept edits covers project file writes and nothing else: shell,
  // tests, and every Git effect keep prompting exactly as approval-gated does.
  if (input.posture === "auto-accept-edits" && input.operation === "edit") {
    return { decision: "allow" };
  }
  return { decision: input.posture === "full-access" ? "allow" : "prompt" };
}
