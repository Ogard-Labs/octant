import {
  MAX_SCRIPTED_WORKFLOW_ANCESTORS,
  decodeScriptedWorkflowStartRequest,
  type ScriptedWorkflowApprovalSnapshot,
  type ScriptedWorkflowDefinitionEnabled,
  type ScriptedWorkflowDefinitionId,
  type ScriptedWorkflowLevel,
  type ScriptedWorkflowStartRequest,
} from "@octant/contracts/scripted-workflows";
import {
  lowerScriptedWorkflowLevel,
  type ScriptedWorkflowFoldedRun,
} from "@octant/domain/scripted-workflow-policy";
import { deterministicUuid } from "../deterministicUuid";
import type { ScriptedWorkflowProjection } from "./scriptedWorkflowProjection";

/*
 * Child runs: what `w.start` checks before it claims a child. The driver owns
 * the claim itself, because the claim is one journal transaction that touches
 * two runs; this module owns the rules that decide whether a child may start,
 * and at what level.
 */

/** The child run a parent's start attempt makes: derived, so a recovery names the same one. */
export function scriptedWorkflowChildRunId(
  parentRunId: string,
  seq: number,
  attempt: number,
): string {
  return deterministicUuid(`scripted-workflow-run:child:${parentRunId}:${seq}:${attempt}`);
}

/** A start step's request as journaled, or undefined when it cannot be read. */
export function readScriptedWorkflowStartRequest(
  request: unknown,
): ScriptedWorkflowStartRequest | undefined {
  try {
    return decodeScriptedWorkflowStartRequest(request);
  } catch {
    return undefined;
  }
}

/** Why a child could not start. Each names the step's failure for the person and the script. */
export type ScriptedWorkflowChildRefusal =
  | "not-enabled"
  | "cycle"
  | "depth"
  | "changed-since-review"
  | "file-missing"
  | "file-unreadable"
  | "authority";

const REFUSAL_TEXT: Readonly<Record<ScriptedWorkflowChildRefusal, string>> = {
  "not-enabled": "The workflow is not enabled in this Project.",
  cycle: "The workflow is already in this run's chain of parents.",
  depth: `The chain of parents would be deeper than ${MAX_SCRIPTED_WORKFLOW_ANCESTORS}.`,
  "changed-since-review": "The workflow's file changed since it was reviewed.",
  "file-missing": "The workflow's file is missing.",
  "file-unreadable": "The workflow's file cannot be read.",
  authority: "The workflow's approval cannot be read at the level the child would run at.",
};

/** The step's failure reason: the cause first, so a script or a person can tell them apart. */
export function scriptedWorkflowChildRefusalReason(
  workflow: string,
  cause: ScriptedWorkflowChildRefusal,
): string {
  return `${cause}: ${REFUSAL_TEXT[cause]} (${workflow})`;
}

/** The workflow's file as the host reads it now, with the failures a start names. */
export type ScriptedWorkflowChildFileRead =
  | { readonly status: "read"; readonly digest: string }
  | { readonly status: "file-missing" | "file-unreadable" | "changed-since-review" };

/**
 * A definitions service's file read as the start names it. A file past its
 * bound or holding a control character is not the file that was reviewed.
 */
export function scriptedWorkflowChildFileRead(read: {
  readonly status: string;
  readonly digest?: string;
}): ScriptedWorkflowChildFileRead {
  if (read.status === "read" && read.digest !== undefined) {
    return { status: "read", digest: read.digest };
  }
  if (read.status === "file-missing" || read.status === "no-folder") {
    return { status: "file-missing" };
  }
  return read.status === "file-too-large" || read.status === "file-invalid-text"
    ? { status: "changed-since-review" }
    : { status: "file-unreadable" };
}

/** The refusal a file read gives against the digest the enabled revision was reviewed on. */
export function scriptedWorkflowChildFileRefusal(
  read: ScriptedWorkflowChildFileRead,
  reviewedDigest: string,
): ScriptedWorkflowChildRefusal | undefined {
  if (read.status !== "read") return read.status;
  return read.digest === reviewedDigest ? undefined : "changed-since-review";
}

export type ScriptedWorkflowChildPlan =
  | {
      readonly status: "ready";
      readonly definitionId: string;
      readonly revisionId: string;
      readonly epoch: number;
      readonly enabled: ScriptedWorkflowDefinitionEnabled;
      /** The lower of the child's reviewed level and its parent's. */
      readonly level: ScriptedWorkflowLevel;
      /** The child's level is below the one it was reviewed at, so it needs an approval of its own. */
      readonly attenuated: boolean;
      readonly ancestors: ReadonlyArray<ScriptedWorkflowDefinitionId>;
    }
  | { readonly status: "refused"; readonly cause: ScriptedWorkflowChildRefusal };

/**
 * Whether the parent may start this workflow now, and at what level: it is
 * enabled in the parent's own Project, is not in the parent's chain (itself
 * included), and the chain stays within its bound. The parent's level is the
 * one it runs at, already the lower of its own and its parents'.
 */
export function planScriptedWorkflowChild(input: {
  readonly projection: Pick<ScriptedWorkflowProjection, "definitionIdByName" | "definition">;
  readonly parent: ScriptedWorkflowFoldedRun;
  readonly workflow: string;
}): ScriptedWorkflowChildPlan {
  const { projection, parent } = input;
  const definitionId = projection.definitionIdByName(
    String(parent.started.projectId),
    input.workflow,
  );
  const definition = definitionId === undefined ? undefined : projection.definition(definitionId);
  const enabled = definition?.enabled;
  if (definitionId === undefined || definition === undefined || enabled === undefined) {
    return { status: "refused", cause: "not-enabled" };
  }
  if (!definition.active) return { status: "refused", cause: "not-enabled" };
  if (parent.started.ancestors.some((ancestor) => String(ancestor) === definitionId)) {
    return { status: "refused", cause: "cycle" };
  }
  const ancestors = [...parent.started.ancestors, enabled.definitionId];
  if (ancestors.length > MAX_SCRIPTED_WORKFLOW_ANCESTORS) {
    return { status: "refused", cause: "depth" };
  }
  const level = lowerScriptedWorkflowLevel(enabled.snapshot.level, parent.started.runLevel);
  return {
    status: "ready",
    definitionId,
    revisionId: String(enabled.revisionId),
    epoch: definition.epoch,
    enabled,
    level,
    attenuated: level !== enabled.snapshot.level,
    ancestors,
  };
}

/** What the approval port answers when a child runs below the level it was reviewed at. */
export interface ScriptedWorkflowChildApprovalRequest {
  readonly parent: ScriptedWorkflowFoldedRun;
  readonly definitionId: string;
  readonly revisionId: string;
  readonly level: ScriptedWorkflowLevel;
}

export type ScriptedWorkflowChildApprovalAnswer =
  | {
      readonly status: "approved";
      readonly snapshot: ScriptedWorkflowApprovalSnapshot;
      readonly factsDigest: string;
      readonly approvalDigest: string;
    }
  | { readonly status: "refused"; readonly reason: "authority" };
