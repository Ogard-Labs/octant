import type {
  ScriptedWorkflowRouteCommandAnswer,
  ScriptedWorkflowRouteDefinitionAnswer,
  ScriptedWorkflowRouteRefusal,
  ScriptedWorkflowRouteRunAnswer,
} from "@octant/contracts/scripted-workflow-routes";

/**
 * The shapes the Workflows page, its controller and its sheets share, so each
 * reads a load or a command's outcome the same way.
 */

/** One read of the host: not back yet, back, refused with a reason, or lost. */
export type WorkflowsLoad<T> =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly value: T }
  | { readonly status: "refused"; readonly reason: string; readonly message?: string }
  | { readonly status: "failed"; readonly message: string };

/**
 * What a command came to. `lost` is a request that may or may not have
 * arrived: the caller retries with the same command id, which the host
 * answers once.
 */
export type WorkflowCommandOutcome =
  | { readonly status: "done"; readonly answer?: ScriptedWorkflowRouteCommandAnswer }
  | {
      readonly status: "refused";
      readonly reason: string;
      readonly message?: string;
      readonly refusal?: ScriptedWorkflowRouteRefusal;
    }
  | { readonly status: "lost" };

/** One step's full record, read when the person expands it. */
export type WorkflowStepLoad =
  | { readonly status: "loading" }
  | { readonly status: "found"; readonly step: unknown }
  | { readonly status: "too-large"; readonly bytes: number }
  | { readonly status: "failed"; readonly message: string };

export type WorkflowFoundRun = Extract<ScriptedWorkflowRouteRunAnswer, { status: "found" }>;
export type WorkflowFoundDefinition = Extract<
  ScriptedWorkflowRouteDefinitionAnswer,
  { status: "found" }
>;

/** A model the Project offers a workflow, as the Enable sheet lists it. */
export interface WorkflowOfferedModel {
  readonly projectId: string;
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly label: string;
}
