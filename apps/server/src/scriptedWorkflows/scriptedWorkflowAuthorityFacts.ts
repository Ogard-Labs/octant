import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import type { Project, ProviderInstance } from "@octant/contracts";
import {
  SCRIPTED_WORKFLOW_LEVELS,
  type ScriptedWorkflowApprovalSnapshot,
  type ScriptedWorkflowLevel,
  type ScriptedWorkflowPrincipal,
  type ScriptedWorkflowRefusalPhase,
} from "@octant/contracts/scripted-workflows";
import { canonicalizeScriptedWorkflowJson } from "@octant/domain/scripted-workflow-canonical-json";
import {
  permissionModeOfFolderThreadAccess,
  projectLimitRefusal,
  folderAccessOf,
} from "@octant/domain/guardrail-policy";
import {
  lowerScriptedWorkflowLevel,
  type ScriptedWorkflowFoldedRun,
} from "@octant/domain/scripted-workflow-policy";
import {
  scriptedWorkflowAttemptThreadId,
  type ScriptedWorkflowEventStore,
} from "./scriptedWorkflowEventStore";
import type {
  ScriptedWorkflowClaimRef,
  ScriptedWorkflowLiveFacts,
} from "./scriptedWorkflowOwnership";

/**
 * One device as the host's authorization sees it, each answer read from its
 * own record at the moment of the call.
 */
export interface ScriptedWorkflowDeviceReader {
  /** The device's registration is active and has not expired. */
  readonly registrationCurrent: (deviceId: string) => boolean;
  /** The host's person approved this device's pairing (not a hub introduction). */
  readonly pairedByPerson: (deviceId: string) => boolean;
  /** The level the person chose for the device; Full when none is recorded. */
  readonly accessLevel: (deviceId: string) => string;
  /** The host honors this owner device as its person. */
  readonly ownerDeviceActsAsPerson: (deviceId: string) => boolean;
}

/**
 * Where each authority fact is read from. Narrow functions rather than host
 * singletons, so the reader takes no shortcut a plugin could not take. A
 * function that throws, or answers `undefined` for a fact that must exist,
 * makes that fact unreadable.
 */
export interface ScriptedWorkflowAuthorityFactSources {
  readonly hostId: () => string;
  readonly readProject: (projectId: string) => Project | undefined;
  readonly readProviderInstance: (
    providerInstanceId: string,
  ) => Pick<ProviderInstance, "enabled"> | undefined;
  /** The model ids the provider instance's catalog offers; undefined when it has no catalog yet. */
  readonly offeredModelIds: (providerInstanceId: string) => ReadonlyArray<string> | undefined;
  /** Absent on a host with no device records: a remote-device approver then fails closed. */
  readonly device?: ScriptedWorkflowDeviceReader;
  /** A folder thread, as the fence compares a step's thread with the run. */
  readonly readThread: (threadId: string) => ScriptedWorkflowStepThreadFacts | undefined;
  /** A checkout thread, read when no folder thread has the id. Absent on a host with no Code. */
  readonly readThreadWithCheckout?: (
    threadId: string,
  ) => ScriptedWorkflowStepThreadFacts | undefined;
}

/** What the fence compares of a step's thread: its access level and its model. */
export interface ScriptedWorkflowStepThreadFacts {
  readonly access: string;
  readonly providerInstanceId: string;
  readonly modelId: string;
}

export interface ScriptedWorkflowAuthorityFactsInput {
  readonly projectId: string;
  readonly principal: ScriptedWorkflowPrincipal;
  readonly level: ScriptedWorkflowLevel;
  readonly snapshot: Pick<ScriptedWorkflowApprovalSnapshot, "defaultModel" | "models">;
}

/** What the facts are read as: a record the snapshot's `facts` holds in the same form. */
export type ScriptedWorkflowAuthorityFacts = Readonly<Record<string, unknown>>;

export type ScriptedWorkflowAuthorityFactsRead =
  | { readonly status: "read"; readonly facts: ScriptedWorkflowAuthorityFacts }
  | { readonly status: "unreadable"; readonly source: string };

/** The digest of a facts record in the engine's canonical form, or undefined when it is not JSON data. */
export function scriptedWorkflowFactsDigest(facts: unknown): string | undefined {
  const canonical = canonicalizeScriptedWorkflowJson(facts);
  return canonical.status === "canonical"
    ? `sha256:${createHash("sha256").update(canonical.text, "utf8").digest("hex")}`
    : undefined;
}

class Unreadable extends Error {
  readonly source: string;
  constructor(source: string) {
    super(source);
    this.source = source;
  }
}

function required<T>(source: string, value: T | undefined): T {
  if (value === undefined) throw new Unreadable(source);
  return value;
}

/**
 * Reads every authority fact from its live source, synchronously: the host
 * id, the Project and its binding, the approving principal, the run's level,
 * and for each approved model its provider instance and the posture a step
 * runs under. Enable records the result in the snapshot, and every claim and
 * the fence read it again and compare digests, so a changed fact is never
 * mistaken for a present one. A source that cannot be read fails the whole
 * read, and the caller treats that as a change.
 */
export function readScriptedWorkflowAuthorityFacts(
  sources: ScriptedWorkflowAuthorityFactSources,
  input: ScriptedWorkflowAuthorityFactsInput,
): ScriptedWorkflowAuthorityFactsRead {
  try {
    const project = sources.readProject(input.projectId);
    const bound = project !== undefined && "bindingHistory" in project ? project : undefined;
    const work = project?.type === THREAD_ROUTE.folder ? project : undefined;
    const choices = new Map<string, { providerInstanceId: string; model: string }>();
    for (const choice of [input.snapshot.defaultModel, ...Object.values(input.snapshot.models)]) {
      choices.set(`${choice.providerInstanceId}\u0000${choice.model}`, {
        providerInstanceId: choice.providerInstanceId,
        model: choice.model,
      });
    }
    const models = [...choices.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, choice]) => {
        const instance = sources.readProviderInstance(choice.providerInstanceId);
        const offered = required(
          `the provider's models: ${choice.providerInstanceId}`,
          sources.offeredModelIds(choice.providerInstanceId),
        );
        return {
          providerInstanceId: choice.providerInstanceId,
          model: choice.model,
          enabled: instance?.enabled === true,
          offered: instance !== undefined && offered.includes(choice.model),
        };
      });
    return {
      status: "read",
      facts: {
        hostId: sources.hostId(),
        project:
          project === undefined
            ? null
            : {
                id: String(project.id),
                mode: project.type,
                active: project.lifecycle === "active",
                version: Number(project.version),
                bindingRevisionId:
                  bound === undefined ? null : String(bound.bindingHistory.at(-1)?.revisionId),
              },
        principal: readPrincipal(sources, input.principal),
        level: input.level,
        // The posture a step's thread runs under: its level's, and the Project's own
        // defaults that shape how that level asks or sandboxes.
        execution: {
          policy: folderAccessOf(input.level).executionPolicy,
          strict: work?.defaultStrict ?? null,
          fullAccessSandbox: work?.defaultFullAccessSandbox ?? null,
          autoReviewer: work?.autoReviewer ?? null,
        },
        models,
      },
    };
  } catch (error) {
    return {
      status: "unreadable",
      source: error instanceof Unreadable ? error.source : "a source that failed to answer",
    };
  }
}

function readPrincipal(
  sources: ScriptedWorkflowAuthorityFactSources,
  principal: ScriptedWorkflowPrincipal,
): Readonly<Record<string, unknown>> {
  if (principal.kind === "local-user") return { kind: "local-user" };
  const device = required("the device records", sources.device);
  const deviceId = principal.deviceId;
  // The host's person: a device they paired at Full, or an owner device the host honors.
  const actsAsPerson =
    device.registrationCurrent(deviceId) &&
    (device.ownerDeviceActsAsPerson(deviceId) ||
      (device.pairedByPerson(deviceId) && device.accessLevel(deviceId) === "full"));
  return { kind: "remote-device", deviceId, actsAsPerson };
}

/**
 * Why a workflow may not run at this level under its Project's highest one;
 * undefined when it may. A run keeps the level it was approved for, so one
 * above the limit is refused rather than run at a level nobody reviewed.
 */
export function scriptedWorkflowProjectLimitRefusal(
  sources: Pick<ScriptedWorkflowAuthorityFactSources, "readProject">,
  projectId: string,
  level: ScriptedWorkflowLevel,
): string | undefined {
  const project = sources.readProject(projectId);
  return project === undefined || project.type === THREAD_ROUTE.text
    ? undefined
    : projectLimitRefusal(permissionModeOfFolderThreadAccess(level), project.accessLimit);
}

/** A child runs at the lower of its own level and each ancestor's, never its revision's reviewed level. */
function runLevelOf(
  store: Pick<ScriptedWorkflowEventStore, "readRun">,
  run: ScriptedWorkflowFoldedRun,
): ScriptedWorkflowLevel | undefined {
  let level = run.started.runLevel;
  let current: ScriptedWorkflowFoldedRun | undefined = run;
  for (let depth = 0; depth <= 17; depth += 1) {
    const parentId: string | undefined =
      current.started.parentRunId === undefined ? undefined : String(current.started.parentRunId);
    if (parentId === undefined) return level;
    current = store.readRun(parentId);
    if (current === undefined) return undefined;
    level = lowerScriptedWorkflowLevel(level, current.started.runLevel);
  }
  return undefined;
}

/**
 * The fence's and every claim's live reader. Answers `hold` only when the run's
 * approved snapshot has a digest equal to the digest of the facts read now.
 * It does not reuse the routine reader, which counts any non-empty captured
 * digest as a match.
 *
 * A folder thread takes no agent profile, so the snapshot holds no profile fact.
 */
export function createScriptedWorkflowLiveFacts(
  sources: ScriptedWorkflowAuthorityFactSources & {
    readonly store: Pick<ScriptedWorkflowEventStore, "readRun" | "projection">;
  },
): (
  run: ScriptedWorkflowFoldedRun,
  claim?: ScriptedWorkflowClaimRef,
  phase?: ScriptedWorkflowRefusalPhase,
) => ScriptedWorkflowLiveFacts {
  const authorityHolds = (run: ScriptedWorkflowFoldedRun): boolean => {
    const snapshot = sources.store.projection.approvedSnapshotOf(run);
    const principal = sources.store.projection.approvedPrincipalOf(run);
    const level = runLevelOf(sources.store, run);
    if (snapshot === undefined || principal === undefined || level === undefined) return false;
    // A run is approved for its own level: a snapshot approved for another one never holds.
    if (!SCRIPTED_WORKFLOW_LEVELS.includes(snapshot.level) || snapshot.level !== level) {
      return false;
    }
    if (
      scriptedWorkflowProjectLimitRefusal(sources, String(run.started.projectId), level) !==
      undefined
    ) {
      return false;
    }
    const approved = scriptedWorkflowFactsDigest(snapshot.facts);
    if (approved === undefined) return false;
    const read = readScriptedWorkflowAuthorityFacts(sources, {
      projectId: String(run.started.projectId),
      principal,
      level,
      snapshot,
    });
    return read.status === "read" && scriptedWorkflowFactsDigest(read.facts) === approved;
  };
  return (run, claim, phase) => {
    try {
      // At creation the step's thread is being made, so its plan mode and its
      // changes are left to admission, which reads the created thread.
      const threadId =
        claim === undefined || phase === "creation"
          ? undefined
          : scriptedWorkflowAttemptThreadId(
              sources.store.projection,
              run.runId,
              claim.seq,
              claim.attempt,
            );
      const thread =
        threadId === undefined
          ? undefined
          : (sources.readThread(threadId) ?? sources.readThreadWithCheckout?.(threadId));
      // A step's own new thread does not exist before its creation, so the
      // claim's own check (no phase) and the creation fence skip it. From
      // admission on the step has a thread, and one that is gone has changed.
      if (
        claim !== undefined &&
        thread === undefined &&
        (phase === "admission" || phase === "preparation")
      ) {
        return "thread-changed";
      }
      if (thread?.access === "plan") return "plan-mode";
      if (thread !== undefined) {
        const snapshot = sources.store.projection.approvedSnapshotOf(run);
        const approvedModel = [snapshot?.defaultModel, ...Object.values(snapshot?.models ?? {})]
          .flatMap((choice) => (choice === undefined ? [] : [choice]))
          .some(
            (choice) =>
              choice.providerInstanceId === thread.providerInstanceId &&
              choice.model === thread.modelId,
          );
        // The posture follows from the level, so a thread at another level has another policy.
        if (thread.access !== runLevelOf(sources.store, run) || !approvedModel) {
          return "thread-changed";
        }
      }
      return authorityHolds(run) ? "hold" : "authority";
    } catch {
      return "authority";
    }
  };
}
