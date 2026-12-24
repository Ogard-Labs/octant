import type { NativeHarnessRoutingConfiguration } from "@octant/contracts";
import type { ReviewFlowsByProject, ReviewFlowsDocument } from "@octant/contracts/review-flows";
import { builtInModelRoleName, type ModelRoleNames } from "@octant/domain/model-role-names";
import {
  reviewFlowsBlockText,
  reviewFlowsFramingFor,
  reviewFlowsOffForProject,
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
  /** Each Code Project's own Review flows choice. */
  readonly byProject: () => ReviewFlowsByProject | undefined;
}

/**
 * A role's name as the block prints it: a built-in role's name, a custom
 * role's id, and none for a custom role the host's model roles no longer hold.
 */
export function reviewFlowsRoleNames(
  modelRoles: NativeHarnessRoutingConfiguration,
): ModelRoleNames {
  return (modelRole) =>
    builtInModelRoleName(modelRole) ??
    (modelRoles.slots.some((slot) => String(slot.id) === modelRole) ? modelRole : undefined);
}

/**
 * The `review-flows` block for one Code thread's turn, or undefined when the
 * thread reads none. Who reads flows is decided by the pure
 * `reviewFlowsFramingFor`; this only gathers its facts.
 */
export function reviewFlowsBlockFor(
  sources: ReviewFlowsBlockSources,
  thread: {
    readonly projectId: string;
    /** The flow recorded on a worker at its start. */
    readonly coordinatorFlow?: string | undefined;
  },
  /** Whether the thread reads as a coordinator now. */
  coordinates: boolean,
): ReviewFlowsBlock | undefined {
  const framing = reviewFlowsFramingFor({
    projectOff: reviewFlowsOffForProject(sources.byProject(), thread.projectId),
    coordinates,
    workerFlow: thread.coordinatorFlow,
  });
  if (framing === undefined) return undefined;
  const text = reviewFlowsBlockText({
    document: sources.document(),
    framing,
    roleNames: reviewFlowsRoleNames(sources.modelRoles()),
    helperAgents: sources.helperAgents(),
  });
  return text === undefined
    ? undefined
    : { kind: "review-flows", key: REVIEW_FLOWS_CONTEXT_KEY, text };
}
