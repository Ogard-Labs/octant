import type { Project, ProviderInstanceId, ProviderModelId, Thread } from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";

/** A model that would read a thread, on the account that runs it. */
export interface ThreadModel {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
}

export interface ThreadModelRefusal {
  /** Which rule refuses: the thread's own Project's, or that of its coordinator's Projects. */
  readonly rule: "project" | "assignment";
  readonly message: string;
}

/**
 * Why a thread's text may not go to a model; undefined when it may. The one
 * question every path asks before it sends a thread's text to a model.
 */
export type ThreadModelRule = (
  threadId: string,
  model: ThreadModel,
) => ThreadModelRefusal | undefined;

/** What the rule reads from services built after it. */
export interface ThreadModelRuleSlot {
  /** Why a coordinator that spans Projects, or its worker, may not run on a model. */
  assignment?: (
    threadId: string,
    model: { readonly providerInstanceId: string; readonly modelId: string },
  ) => string | undefined;
  /** A Project on a server keeps no provider rule. Its runtime admits only the Octant Harness. */
  isServerProject?: (projectId: string) => boolean;
}

export const PROJECT_MODEL_REFUSAL =
  "This provider or model is not allowed by this Project's provider policy.";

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
  return (threadId, model) => {
    if (!ownProjectAllows(threadId, model)) {
      return { rule: "project", message: PROJECT_MODEL_REFUSAL };
    }
    const message = deps.slot.assignment?.(threadId, {
      providerInstanceId: String(model.providerInstanceId),
      modelId: String(model.modelId),
    });
    return message === undefined ? undefined : { rule: "assignment", message };
  };
}
