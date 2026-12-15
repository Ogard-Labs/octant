import type { ScriptedWorkflowFoldedRun } from "@octant/domain/scripted-workflow-policy";
import type { ScriptedWorkflowEventStore } from "./scriptedWorkflowEventStore";
import type { ScriptedWorkflowPolicy } from "./scriptedWorkflowOwnership";
import type { ScriptedWorkflowSettings } from "./scriptedWorkflowSettings";

export interface ScriptedWorkflowPolicyDependencies {
  /** Read at each use, so a change in Settings reaches the next claim without a restart. */
  readonly settings: () => ScriptedWorkflowSettings;
  /** The workflow's live reader of the approved snapshot's facts and the claim's thread. */
  readonly facts: ScriptedWorkflowPolicy["liveFacts"];
  readonly store: Pick<ScriptedWorkflowEventStore, "projection">;
  /** The worker runs on this platform; Windows has none. */
  readonly platformSupported?: () => boolean;
  /** A provider whose personal sign-in refuses turns nobody is present for. */
  readonly providerRefusesUnattended: (providerInstanceId: string) => boolean;
  readonly predecessorHolds?: ScriptedWorkflowPolicy["predecessorHolds"];
  /**
   * The thread's ingestion receipt for a run that holds outside content. Absent
   * until a receipt is recorded anywhere, so the fence refuses such a claim.
   */
  readonly ingestionRecorded?: ScriptedWorkflowPolicy["ingestionRecorded"];
}

const DEFAULT_CONCURRENCY = 1;
const MAX_CONCURRENCY = 16;

function supportedPlatform(): boolean {
  return process.platform === "darwin" || process.platform === "linux";
}

/**
 * The workflow policy the host runs with: the switch and limits from the
 * person's settings, the live facts from their sources, and the rules that
 * depend on the workflow's own declaration. Each member reads at the moment it
 * is asked, because the fence answers inside the receiver's own admission.
 */
export function createScriptedWorkflowPolicy(
  deps: ScriptedWorkflowPolicyDependencies,
): ScriptedWorkflowPolicy {
  const platformSupported = deps.platformSupported ?? supportedPlatform;
  return {
    switchedOn: () => deps.settings().switchedOn && platformSupported(),
    liveFacts: deps.facts,
    ...(deps.predecessorHolds === undefined ? {} : { predecessorHolds: deps.predecessorHolds }),
    ...(deps.ingestionRecorded === undefined ? {} : { ingestionRecorded: deps.ingestionRecorded }),
    refusesUnattended: (run: ScriptedWorkflowFoldedRun) => {
      const snapshot = deps.store.projection.approvedSnapshotOf(run);
      // Without an approved snapshot there is no provider to vouch for.
      if (snapshot === undefined) return true;
      return [snapshot.defaultModel, ...Object.values(snapshot.models)].some((choice) =>
        deps.providerRefusesUnattended(choice.providerInstanceId),
      );
    },
    limits: () => {
      const { limits } = deps.settings();
      return {
        activeRuns: limits.activeRuns,
        stepsPerRun: limits.stepsPerRun,
        stepsMaximum: limits.stepsMaximum,
        agentTurnsPerRun: limits.agentTurnsPerRun,
        agentTurnsMaximum: limits.agentTurnsMaximum,
      };
    },
    resumeAtResetByDefault: () => deps.settings().resumeAtResetByDefault,
    concurrency: (definitionId) => {
      const declared = (
        deps.store.projection.definition(definitionId)?.enabled?.declaration as
          | { readonly concurrency?: unknown }
          | undefined
      )?.concurrency;
      return typeof declared === "number" &&
        Number.isInteger(declared) &&
        declared >= 1 &&
        declared <= MAX_CONCURRENCY
        ? declared
        : DEFAULT_CONCURRENCY;
    },
  };
}
