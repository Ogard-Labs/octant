import type {
  Project,
  ProjectId,
  ProviderInstanceId,
  ProviderModelId,
  Thread,
  WindowId,
} from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { isRoutineHostScope } from "./routineHostScope";

/** A model that would read a thread, on the account that runs it. */
export interface ThreadModel {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
}

export interface ThreadModelRefusal {
  /**
   * The first rule that refuses, in words: the thread's own Project's, else its
   * coordinator's. It names another Project only to a person who may see it.
   */
  readonly message: string;
  /**
   * Why the Projects its coordinator spans refuse, named also when the
   * thread's own Project does. Some helpers of a turn run on a model the
   * person chose for the whole host and ask only this.
   */
  readonly assignment?: string;
}

/**
 * Why a thread's text may not go to a model; undefined when it may. The one
 * question every path asks before it sends a thread's text to a model.
 */
export type ThreadModelRule = (
  threadId: string,
  model: ThreadModel,
  /** The window the answer is shown in, where a person asked themselves (`askedInWindow`). */
  shownIn?: WindowId,
) => ThreadModelRefusal | undefined;

/** What the rule reads from services built after it. */
export interface ThreadModelRuleSlot {
  /** Why a coordinator that spans Projects, or its worker, may not run on a model. */
  assignment?: (
    threadId: string,
    model: { readonly providerInstanceId: string; readonly modelId: string },
  ) => { readonly projectId: ProjectId; readonly named: string } | undefined;
  /** Whether a person at this window may see that Project, and so read its name. */
  showsProject?: (windowId: WindowId, projectId: ProjectId) => boolean;
  /** A Project on a server keeps no provider rule. Its runtime admits only the Octant Harness. */
  isServerProject?: (projectId: string) => boolean;
}

export const PROJECT_MODEL_REFUSAL =
  "This provider or model is not allowed by this Project's provider policy.";

/** Says no Project's name: who reads it may be an agent that is told of none. */
export const ASSIGNMENT_MODEL_REFUSAL =
  "A Project this coordinator works in does not allow this model. Every model of a coordinator that spans Projects must be allowed in all of them.";

/**
 * The window of a person who acts there themselves. An agent acts through the
 * window its turn came from, and the host through one of its own.
 */
export function askedInWindow(
  windowId: WindowId,
  by: {
    readonly sender?: unknown;
    readonly coordinatorScopeOrigin?: unknown;
    readonly routineRun?: unknown;
  } = {},
): WindowId | undefined {
  return isRoutineHostScope(windowId) ||
    by.sender !== undefined ||
    by.routineRun !== undefined ||
    // Named by who starts it for a turn of its own, also when it names none.
    "coordinatorScopeOrigin" in by
    ? undefined
    : windowId;
}

/**
 * Joins the provider rule of the thread's own Project with the rule of the
 * Projects its coordinator spans, so no caller can ask one and forget the
 * other. A Chat has no provider rule. A thread or Project that cannot be read
 * is refused.
 */
export function createThreadModelRule(deps: {
  readonly readThread: (threadId: string) => Pick<Thread, "projectId"> | undefined;
  readonly readProject: (projectId: NonNullable<Thread["projectId"]>) => Project | undefined;
  readonly projectAllows: (
    project: Exclude<Project, { readonly type: typeof THREAD_ROUTE.text }>,
    providerInstanceId: ProviderInstanceId,
    modelId: ProviderModelId,
  ) => boolean;
  readonly slot: ThreadModelRuleSlot;
}): ThreadModelRule {
  const ownProjectAllows = (threadId: string, model: ThreadModel): boolean => {
    const thread = deps.readThread(threadId);
    if (thread === undefined) return false;
    if (thread.projectId === undefined) return true;
    if (deps.slot.isServerProject?.(String(thread.projectId)) === true) return true;
    const project = deps.readProject(thread.projectId);
    if (project === undefined) return false;
    return (
      project.type === THREAD_ROUTE.text ||
      deps.projectAllows(project, model.providerInstanceId, model.modelId)
    );
  };
  return (threadId, model, shownIn) => {
    const refusing = deps.slot.assignment?.(threadId, {
      providerInstanceId: String(model.providerInstanceId),
      modelId: String(model.modelId),
    });
    const assignment =
      refusing === undefined
        ? undefined
        : shownIn !== undefined && deps.slot.showsProject?.(shownIn, refusing.projectId) === true
          ? refusing.named
          : ASSIGNMENT_MODEL_REFUSAL;
    const message = ownProjectAllows(threadId, model) ? assignment : PROJECT_MODEL_REFUSAL;
    if (message === undefined) return undefined;
    return assignment === undefined ? { message } : { message, assignment };
  };
}
