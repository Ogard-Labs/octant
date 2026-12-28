import type {
  CoordinatorChoices,
  NativeHarnessRoutingConfiguration,
  NativeHarnessRoutingSettings,
  ThreadHelperModel,
} from "@octant/contracts";
import type { ReviewFlowsByProject, ReviewFlowsDocument } from "@octant/contracts/review-flows";
import { modelRoleNamesFor, type ModelRoleNames } from "@octant/domain/model-role-names";
import {
  reviewFlowsBlockText,
  reviewFlowsFramingFor,
  reviewFlowsOffForProject,
  reviewFlowsUseIn,
} from "@octant/domain/review-flows-policy";

/**
 * The key every copy of the review flows block carries, so a session that
 * holds an earlier copy is sent a change once, appended as a revision, rather
 * than having its whole standing context restated. One key serves a
 * coordinator's block and a worker's: a thread reads at most one of them.
 */
export const REVIEW_FLOWS_CONTEXT_KEY = "octant-review-flows";

/**
 * The review flows as a turn receives them. Its kind is also its context
 * category, so the inspector names it Review flows.
 */
export interface ReviewFlowsBlock {
  readonly kind: "review-flows";
  readonly key: string;
  readonly text: string;
}

/** What the block is built from, each read as the turn launches. */
export interface ReviewFlowsBlockSources {
  /** The flows as Settings has them now. */
  readonly document: () => ReviewFlowsDocument;
  /** The host's model roles, read only for the roles' names. */
  readonly modelRoles: () => NativeHarnessRoutingConfiguration;
  /** Whether helper agents are on for this host. */
  readonly helperAgents: () => boolean;
  /** Each checkout Project's own Review flows choice. */
  readonly byProject: () => ReviewFlowsByProject | undefined;
  /**
   * The person's two choices, in Model roles, of what the agents of a thread
   * they start run on. Absent, such a thread is not known to use model roles
   * and reads no flows.
   */
  readonly helperModels?: () => Pick<
    NativeHarnessRoutingSettings,
    "helpersOfStartedThreads" | "helperModelsPerThread"
  >;
}

/**
 * A role's name as the block prints it: a built-in role's name, the name the
 * person gave a role of their own (its id where it has none), and none for a
 * role the host's model roles no longer hold.
 */
export function reviewFlowsRoleNames(
  modelRoles: NativeHarnessRoutingConfiguration,
): ModelRoleNames {
  return modelRoleNamesFor(modelRoles);
}

/**
 * The `review-flows` block for one checkout thread's turn, or undefined when the
 * thread reads none. Who reads flows is decided by the pure
 * `reviewFlowsFramingFor`; this only gathers its facts.
 */
export function reviewFlowsBlockFor(
  sources: ReviewFlowsBlockSources,
  thread: {
    readonly projectId: string;
    /** The flow recorded on a worker at its start. */
    readonly coordinatorFlow?: string | undefined;
    /** A coordinator started the thread, with a flow or with none. */
    readonly worker?: boolean | undefined;
    /** The thread's own choice of the model its agents run on. */
    readonly helperModel?: ThreadHelperModel | undefined;
    /**
     * A coordinator's own choices in force for the thread: a coordinator's
     * own, and for a worker those of the coordinator that started it.
     */
    readonly coordinatorChoices?:
      | Pick<CoordinatorChoices, "reviewFlows" | "defaultFlow">
      | undefined;
  },
  /** Whether the thread reads as a coordinator now. */
  coordinates: boolean,
): ReviewFlowsBlock | undefined {
  const helperModels = sources.helperModels?.();
  const framing = reviewFlowsFramingFor({
    projectOff: reviewFlowsOffForProject(sources.byProject(), thread.projectId),
    coordinates,
    workerFlow: thread.coordinatorFlow,
    worker: thread.worker,
    useFlowsIn: reviewFlowsUseIn(sources.document()),
    ...(helperModels === undefined
      ? {}
      : {
          helperModels: {
            helpersOfStartedThreads: helperModels.helpersOfStartedThreads,
            helperModelsPerThread: helperModels.helperModelsPerThread,
            threadChoice: thread.helperModel,
          },
        }),
    coordinatorOff: thread.coordinatorChoices?.reviewFlows === "off",
  });
  if (framing === undefined) return undefined;
  const text = reviewFlowsBlockText({
    document: sources.document(),
    framing,
    roleNames: reviewFlowsRoleNames(sources.modelRoles()),
    helperAgents: sources.helperAgents(),
    coordinatorDefaultFlow: thread.coordinatorChoices?.defaultFlow,
  });
  return text === undefined
    ? undefined
    : { kind: "review-flows", key: REVIEW_FLOWS_CONTEXT_KEY, text };
}
