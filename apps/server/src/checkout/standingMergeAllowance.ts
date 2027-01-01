import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  AutomationDefinition,
  AutomationRun,
  CodeCheckoutIdentity,
  CheckoutRuntimeWork,
  CodeMergeStandingSource,
  ThreadWithCheckout,
  Project,
} from "@octant/contracts";
import {
  codeProjectAgentsMayComment,
  codeProjectAgentsMayMerge,
  codeProjectAgentsMayReplaceOwnBranch,
} from "@octant/domain/project-policy";

/**
 * The stored choices that let an agent merge the pull request this thread owns
 * without asking for each act. The host reads them again at every merge, so
 * switching a choice off stops the next merge even in a thread that already
 * relied on it.
 *
 * The Project's setting covers every thread in that Project, and is on unless
 * the person turned it off. A routine's choice
 * covers only the thread one of its runs created, and only while the routine
 * still allows it: the run's own copy and the live definition must both say so,
 * and the routine must be enabled and still bound to this Project.
 */
export function standingMergeAllowanceFor(input: {
  readonly thread: Pick<ThreadWithCheckout, "projectId">;
  readonly project: Project | undefined;
  readonly run: AutomationRun | undefined;
  readonly routine: AutomationDefinition | undefined;
}): ReadonlyArray<CodeMergeStandingSource> {
  const allowances: CodeMergeStandingSource[] = [];
  if (codeProjectAgentsMayMerge(input.project)) {
    allowances.push("project");
  }
  const { run, routine } = input;
  if (
    run !== undefined &&
    routine !== undefined &&
    run.definitionSnapshot.agentMerge === "allowed" &&
    routine.agentMerge === "allowed" &&
    routine.lifecycle === "enabled" &&
    run.definitionSnapshot.mode === THREAD_ROUTE.checkout &&
    run.definitionSnapshot.targetPolicy === "new-thread" &&
    String(run.definitionSnapshot.projectId) === String(input.thread.projectId) &&
    String(routine.projectId) === String(input.thread.projectId)
  ) {
    allowances.push("routine");
  }
  return allowances;
}

/**
 * The Project's stored choices about what reaches the forge without the
 * person's approval for the act: a comment or review reply below Full access,
 * an ordinary push to the default branch, and a force-push of the thread's own
 * branch. Like the merge choice, the host reads them again at every post and
 * push, so switching one off stops the next act. A Project that is gone or is
 * not a checkout Project allows none of them.
 */
export interface ProjectForgeChoices {
  readonly comments: boolean;
  readonly defaultBranchPush: boolean;
  readonly ownBranchReplace: boolean;
}

export function projectForgeChoicesFor(
  project: Project | undefined,
  /** Whether this thread's branch is not its alone; left out, it counts as shared. */
  ownBranchShared: () => boolean = () => true,
): ProjectForgeChoices {
  return {
    comments: codeProjectAgentsMayComment(project),
    defaultBranchPush:
      project?.type === THREAD_ROUTE.checkout && project.agentDefaultBranchPush === "enabled",
    ownBranchReplace: codeProjectAgentsMayReplaceOwnBranch(project) && !ownBranchShared(),
  };
}

/**
 * Whether the thread's branch is not its alone, so that replacing it could
 * replace other work too. Any of these makes it so:
 *
 * - The thread works in a folder that is not a worktree Octant made for a
 *   thread, such as the Project's own checkout, whose branch was there first.
 * - No push of this thread made the branch on the remote. A branch of that
 *   name may then have been there before: one someone pushed since the last
 *   fetch, or the pull request the thread started from.
 * - Another active thread of the same Project works on it.
 */
export function ownBranchIsShared(input: {
  readonly thread: Pick<ThreadWithCheckout, "id" | "projectId" | "deliveryTarget">;
  readonly checkoutKind: CodeCheckoutIdentity["kind"] | undefined;
  readonly threads: ReadonlyArray<
    Pick<ThreadWithCheckout, "id" | "projectId" | "deliveryTarget" | "lifecycle">
  >;
  /** What this thread has run, its pushes among it. */
  readonly runtimeWorks: ReadonlyArray<CheckoutRuntimeWork>;
}): boolean {
  const { thread } = input;
  const { remoteName, branchIntent } = thread.deliveryTarget;
  if (input.checkoutKind !== "managed-worktree") return true;
  const madeHere = input.runtimeWorks.some(
    ({ state, remoteStep: step }) =>
      state === "completed" &&
      step?.kind === "push" &&
      step.createdBranch === true &&
      step.remote === remoteName &&
      step.remoteRef === `refs/heads/${branchIntent}`,
  );
  if (!madeHere) return true;
  return input.threads.some(
    (other) =>
      String(other.projectId) === String(thread.projectId) &&
      String(other.id) !== String(thread.id) &&
      other.lifecycle === "active" &&
      other.deliveryTarget.branchIntent === branchIntent,
  );
}
