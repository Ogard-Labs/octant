import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  AutomationDefinition,
  AutomationRun,
  CodeMergeStandingSource,
  ThreadWithCheckout,
  Project,
} from "@octant/contracts";
import {
  codeProjectAgentsMayComment,
  codeProjectAgentsMayMerge,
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
 * The Project's two stored choices about what reaches the forge without the
 * person's approval for the act: a comment or review reply below Full access,
 * and an ordinary push to the default branch. Like the merge choice, the host
 * reads them again at every post and push, so switching one off stops the
 * next act. A Project that is gone or is not a checkout Project allows neither.
 */
export interface ProjectForgeChoices {
  readonly comments: boolean;
  readonly defaultBranchPush: boolean;
}

export function projectForgeChoicesFor(project: Project | undefined): ProjectForgeChoices {
  return {
    comments: codeProjectAgentsMayComment(project),
    defaultBranchPush:
      project?.type === THREAD_ROUTE.checkout && project.agentDefaultBranchPush === "enabled",
  };
}
