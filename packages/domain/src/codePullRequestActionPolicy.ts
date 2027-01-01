/**
 * Which pull-request and push actions a caller may take, decided without
 * touching Git or the forge. The server asks these before any side effect and
 * journals the answer; the renderer never decides.
 */

export type ForcePushMode = "with-lease" | "plain";

export type PushBranchRefusal = "not-own-branch" | "needs-the-persons-request" | "lease-missing";

export type PushBranchDecision =
  | { readonly decision: "allow" }
  | { readonly decision: "refuse"; readonly reason: PushBranchRefusal };

/**
 * A push names one remote branch. A thread pushes its own delivery branch,
 * and only a `create` from a named head, or the person's own push of the branch
 * their checkout stands on, pushes another (`verifiedNamedHead`).
 * Any other branch is refused: the host has no rule that tells another
 * thread's branch, or a shared one, from a branch the agent may update. A
 * force-push, with or without a lease, is the person's call, made for this one
 * act: a standing Full access grant does not stand in for it, so it needs
 * `approvedForThisAct`. The one standing choice that stands in for it is the
 * Project's `ownBranchReplace`, for the thread's own branch only: never its
 * base, never the repository's default branch. The default (base)
 * branch is the same call unless the Project's stored choice
 * (`defaultBranchAllowedByProject`) lets an ordinary push reach it; that
 * choice never covers a force of either kind onto the default branch.
 *
 * A force-with-lease must name the remote head it expects to replace, so a
 * branch someone else moved in the meantime is refused by Git, not overwritten.
 */
export function decidePushBranch(input: {
  readonly remoteBranch: string;
  readonly ownBranch: string;
  readonly baseBranch: string;
  readonly force?: { readonly mode: ForcePushMode; readonly expectedRemoteOid?: string };
  readonly approvedForThisAct: boolean;
  readonly defaultBranchAllowedByProject?: boolean;
  /**
   * A local branch the host verified for a `create` from a named head: it
   * exists, is checked out in a worktree of the same repository, and is not
   * the base. Or the branch the person pushes from this checkout, which Git
   * then refuses unless the checkout is on it. Either is pushed as the
   * thread's own branch is, and never forced;
   * when it is the repository's default branch (`isDefaultBranch`, true too
   * when the host could not tell), its push follows the default-branch rule.
   */
  readonly verifiedNamedHead?: { readonly branch: string; readonly isDefaultBranch: boolean };
  /**
   * The Project's choice to let agents replace their own branch, named when
   * the push relies on it. `isDefaultBranch` is true too when the host could
   * not tell whether the thread's own branch is the repository's default one.
   */
  readonly ownBranchReplace?: {
    readonly allowedByProject: boolean;
    readonly isDefaultBranch: boolean;
  };
}): PushBranchDecision {
  const toNamedHead =
    input.remoteBranch !== input.baseBranch &&
    input.verifiedNamedHead !== undefined &&
    input.remoteBranch === input.verifiedNamedHead.branch;
  if (toNamedHead && input.force !== undefined)
    return { decision: "refuse", reason: "not-own-branch" };
  const toBase =
    input.remoteBranch === input.baseBranch ||
    (toNamedHead && input.verifiedNamedHead?.isDefaultBranch === true);
  const toOwn = input.remoteBranch === input.ownBranch || toNamedHead;
  if (!toBase && !toOwn) {
    return { decision: "refuse", reason: "not-own-branch" };
  }
  if (input.force?.mode === "with-lease" && input.force.expectedRemoteOid === undefined) {
    return { decision: "refuse", reason: "lease-missing" };
  }
  const baseOpenedByProject =
    input.defaultBranchAllowedByProject === true && input.force === undefined;
  const replaceOpenedByProject =
    !toBase &&
    input.remoteBranch === input.ownBranch &&
    input.ownBranchReplace?.allowedByProject === true &&
    !input.ownBranchReplace.isDefaultBranch;
  if (
    ((toBase && !baseOpenedByProject) || (input.force !== undefined && !replaceOpenedByProject)) &&
    !input.approvedForThisAct
  ) {
    return { decision: "refuse", reason: "needs-the-persons-request" };
  }
  return { decision: "allow" };
}

export type RequiredChecksState = "passing" | "failing" | "pending" | "none" | "unknown";

export type RemoteMergeRefusal =
  | "not-authorized"
  | "not-confirmed"
  | "checks-not-passing"
  | "checks-unknown";

export type RemoteMergeDecision =
  | { readonly decision: "allow" }
  | { readonly decision: "refuse"; readonly reason: RemoteMergeRefusal };

/**
 * A merge from a paired phone or web client, or an agent's merge on request or
 * on a standing permission the person stored (the Project setting or a
 * routine). Only the person's own client may ask, with an explicit confirmation
 * of the head they reviewed, or an agent holding that permission with the head
 * it read; the required checks must be passing (or the repository must require
 * none). A state the host cannot read is refused, never assumed.
 */
export function decideRemotePullRequestMerge(input: {
  readonly caller:
    | "local-window"
    | "remote-device"
    | "agent-on-request"
    | "agent-on-standing-permission"
    | "agent-on-its-own";
  readonly confirmed: boolean;
  readonly requiredChecks: RequiredChecksState;
}): RemoteMergeDecision {
  if (input.caller === "agent-on-its-own") return { decision: "refuse", reason: "not-authorized" };
  if (!input.confirmed) return { decision: "refuse", reason: "not-confirmed" };
  if (input.requiredChecks === "failing" || input.requiredChecks === "pending") {
    return { decision: "refuse", reason: "checks-not-passing" };
  }
  if (input.requiredChecks === "unknown") return { decision: "refuse", reason: "checks-unknown" };
  return { decision: "allow" };
}

export const MAX_PULL_REQUEST_STACK_MERGE = 10;

export type StackMergeRefusal = "empty" | "too-long" | "duplicate" | "not-a-chain";

export type StackMergeDecision =
  | { readonly decision: "allow" }
  | { readonly decision: "refuse"; readonly reason: StackMergeRefusal };

/**
 * A stack merges from the bottom: each pull request's base is the head branch
 * of the one before it. Anything else is not one stack and is refused whole,
 * before the first merge.
 */
export function decideStackMerge(
  items: ReadonlyArray<{
    readonly number: number;
    readonly headBranch: string;
    readonly baseBranch: string;
  }>,
): StackMergeDecision {
  if (items.length === 0) return { decision: "refuse", reason: "empty" };
  if (items.length > MAX_PULL_REQUEST_STACK_MERGE) {
    return { decision: "refuse", reason: "too-long" };
  }
  if (new Set(items.map((item) => item.number)).size !== items.length) {
    return { decision: "refuse", reason: "duplicate" };
  }
  for (let index = 1; index < items.length; index += 1) {
    if (items[index]?.baseBranch !== items[index - 1]?.headBranch) {
      return { decision: "refuse", reason: "not-a-chain" };
    }
  }
  return { decision: "allow" };
}

export type StackRebaseDecision =
  | { readonly decision: "allow" }
  | {
      readonly decision: "refuse";
      readonly reason: "empty" | "duplicate" | "not-a-chain" | "base-changed" | "head-not-pushable";
    };

/**
 * Whether a stack may be rebased in one action: the same chain rule as a
 * stack merge, with no cap on its layers (a rebase lands nothing, and its
 * Git commands are bounded one by one), the bottom on the branch the person
 * confirmed, and every head in a repository the person can push to.
 *
 * What a stack is: each layer's base is the branch the layer below pushes,
 * in the base repository. A pull request's base always lives in the base
 * repository, so only the top layer's head may live in a fork; a fork head
 * lower down only shares a name with the branch the next layer builds on.
 * The repository's default branch is the stack's trunk, never one of its
 * layers. Neither is a refusal of something a stack could be: a chain that
 * breaks either rule is not a stack (`not-a-chain`). `duplicate`, `stale`,
 * `base-changed` and `not-a-chain` keep the push matching what the person
 * confirmed.
 */
export function decideStackRebase(input: {
  readonly baseBranch: string;
  /** The repository's default branch, as its remote or the forge names it. */
  readonly defaultBranch: string;
  readonly items: ReadonlyArray<{
    readonly number: number;
    readonly headBranch: string;
    readonly baseBranch: string;
    readonly crossRepository: boolean;
    readonly pushable: boolean;
  }>;
}): StackRebaseDecision {
  const { items } = input;
  if (items.length === 0) return { decision: "refuse", reason: "empty" };
  if (new Set(items.map((item) => item.number)).size !== items.length) {
    return { decision: "refuse", reason: "duplicate" };
  }
  for (let index = 1; index < items.length; index += 1) {
    if (items[index]?.baseBranch !== items[index - 1]?.headBranch) {
      return { decision: "refuse", reason: "not-a-chain" };
    }
  }
  if (
    items.some(
      (item, index) =>
        (item.crossRepository && index < items.length - 1) ||
        (!item.crossRepository && item.headBranch === input.defaultBranch),
    )
  ) {
    return { decision: "refuse", reason: "not-a-chain" };
  }
  if (items[0]?.baseBranch !== input.baseBranch) {
    return { decision: "refuse", reason: "base-changed" };
  }
  if (items.some((item) => !item.pushable)) {
    return { decision: "refuse", reason: "head-not-pushable" };
  }
  return { decision: "allow" };
}

/**
 * Pull-request changes that need the person's approval for this one act at
 * every guardrail level, Full access included, when no stored choice allows
 * them: merging, which cannot be taken back. The Project's Agents may merge
 * switch, on by default, is such a choice, so the ask shows only where the
 * person turned it off and no routine's merge choice applies. A review shows
 * no card outside Strict (maintainer decision, 2026-12-07). A comment follows
 * {@link decidePullRequestComment}. A watch changes nothing on the forge and
 * is bounded by its own wake and lifetime limits, so it never asks; neither
 * does ending one.
 */
export function pullRequestChangeNeedsPerActApproval(
  kind: "merge" | "comment" | "close" | "reopen" | "labels" | "watch" | "unwatch",
): boolean {
  return kind === "merge";
}

export type PullRequestCommentDecision = "post" | "post-on-project-choice" | "ask";

/**
 * Whether an agent's comment or review reply, which posts under the person's
 * name, asks first. Full access never asks. Below it the Project's stored
 * choice stands in for the ask only on a thread that has read no outside
 * content: text from outside could otherwise have its words posted under the
 * person's name on a choice made before it arrived. Without that choice, or
 * once the thread is marked, each post asks, and the approval shows the whole
 * text. Plan is refused before this is reached.
 *
 * `fullAccess` is the level the turn runs at, not the thread's stored level.
 */
export function decidePullRequestComment(input: {
  readonly fullAccess: boolean;
  readonly projectAllowsComments: boolean;
  readonly readOutsideContent: boolean;
}): PullRequestCommentDecision {
  if (input.fullAccess) return "post";
  return input.projectAllowsComments && !input.readOutsideContent
    ? "post-on-project-choice"
    : "ask";
}
