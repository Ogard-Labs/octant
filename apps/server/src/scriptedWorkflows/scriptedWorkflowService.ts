import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { AutomationClientPrincipal } from "@octant/contracts";
import { Schema } from "effect";
import type {
  ScriptedWorkflowTriggerChoices,
  ScriptedWorkflowTriggerControl,
  ScriptedWorkflowTriggerView,
} from "@octant/contracts/scripted-workflow-triggers";
import type { ScriptedWorkflowBindings } from "./scriptedWorkflowBindings";
import type { PlatformToolConfirmOutcome } from "@octant/plugin-host/ports/platform-tools";
import { publicScriptedWorkflowCommandRequest } from "./scriptedWorkflowCommandRequest";
import type { UtcTimestamp, WorkflowQuestionPendingRequest } from "@octant/contracts";
import type {
  ScriptedWorkflowRouteQuestion,
  ScriptedWorkflowRouteRunSummary,
  ScriptedWorkflowRouteTurnOwnerQuery,
  ScriptedWorkflowRouteWait,
} from "@octant/contracts/scripted-workflow-routes";
import {
  MAX_SCRIPTED_WORKFLOW_KEY_BYTES,
  type ScriptedWorkflowApprovalSnapshot,
  type ScriptedWorkflowLevel,
  type ScriptedWorkflowPrincipal,
  scriptedWorkflowJsonBytes,
} from "@octant/contracts/scripted-workflows";
import { accessLevelName } from "@octant/domain/access-level-names";
import { canonicalizeScriptedWorkflowJson } from "@octant/domain/scripted-workflow-canonical-json";
import {
  compareScriptedWorkflowLevels,
  openScriptedWorkflowStep,
  scriptedWorkflowLimitOfPause,
  scriptedWorkflowRunStatus,
  type ScriptedWorkflowButton,
  type ScriptedWorkflowFoldedRun,
  type ScriptedWorkflowFoldedStep,
  type ScriptedWorkflowRunStatus,
} from "@octant/domain/scripted-workflow-policy";
import {
  isAgentGrantSession,
  principalActsAsHostPerson,
  type ClientPrincipal,
} from "../clientPrincipal";
import {
  readScriptedWorkflowAuthorityFacts,
  scriptedWorkflowFactsDigest,
  scriptedWorkflowProjectLimitRefusal,
  type ScriptedWorkflowAuthorityFactSources,
  type ScriptedWorkflowAuthorityFactsRead,
} from "./scriptedWorkflowAuthorityFacts";
import {
  commandIdRefusal,
  type ScriptedWorkflowCheck,
  type ScriptedWorkflowDefinitions,
  type ScriptedWorkflowDisableOutcome,
  type ScriptedWorkflowDiscovery,
  type ScriptedWorkflowEnableChoices,
  type ScriptedWorkflowEnableOutcome,
  type ScriptedWorkflowReview,
  type ScriptedWorkflowValidation,
} from "./scriptedWorkflowDefinitions";
import type { ScriptedWorkflowChildApprovalAnswer } from "./scriptedWorkflowChildRun";
import {
  scriptedWorkflowAttemptThreadId,
  scriptedWorkflowReceiptId,
  type ScriptedWorkflowEventStore,
} from "./scriptedWorkflowEventStore";
import { scriptedWorkflowTurnOwner } from "./scriptedWorkflowOwnership";
import { scriptedWorkflowTextHoldsSecret } from "./scriptedWorkflowRedaction";
import {
  openScriptedWorkflowQuestion,
  openScriptedWorkflowWait,
  scriptedWorkflowRouteWait,
} from "./scriptedWorkflowWait";
import {
  scriptedWorkflowAgentRunId,
  scriptedWorkflowDigest,
  type ScriptedWorkflowApprovalAnswer,
  type ScriptedWorkflowCommandOutcome,
  type ScriptedWorkflowRunDriver,
  type ScriptedWorkflowRunDriverOptions,
  type ScriptedWorkflowSignalOutcome,
  type ScriptedWorkflowStartOutcome,
} from "./scriptedWorkflowRunDriver";

/*
 * The workflow service: the one place the authority table is enforced. The
 * routes and the agent tool call only this, so a row of the table cannot hold
 * at one door and not at another.
 *
 * Two kinds of caller reach it, and they share nothing. The host's person is a
 * `ClientPrincipal`: a window on this host that holds the Project, or a device the
 * person paired at Full. An
 * agent is a `ScriptedWorkflowAgentCaller` built by the workflows agent tool
 * for a window or Full-paired device scope, and has only the agent rows.
 * A turn the host runs as itself has neither, so it has no operation here.
 */

/** Route answers stay under this many encoded bytes (the remote route policy's cap). */
export const SCRIPTED_WORKFLOW_ANSWER_BYTES = 2 * 1_048_576;
export const SCRIPTED_WORKFLOW_DEFINITIONS_PAGE = 50;
export const SCRIPTED_WORKFLOW_RUNS_PAGE = 100;
export const SCRIPTED_WORKFLOW_STEPS_PAGE = 50;
/** What a run answer sets aside for its header, revision link, waits and envelope. */
const RUN_HEADER_BYTES = 64 * 1_024;
/** The log lines' own share of a run answer. */
const LOG_SECTION_BYTES = 256 * 1_024;

// ---------------------------------------------------------------------------
// The approval a Reauthorize records

export interface ScriptedWorkflowApprovalOptions {
  readonly sources: ScriptedWorkflowAuthorityFactSources;
  readonly store: Pick<ScriptedWorkflowEventStore, "projection">;
  /** A provider whose personal sign-in refuses turns nobody is present for. */
  readonly providerRefusesUnattended: (providerInstanceId: string) => boolean;
  readonly platformSupported: () => boolean;
}

/**
 * The driver's approval port. It reads every authority fact from its live
 * source in the synchronous section that journals, and answers with the
 * snapshot the person is approving, which is exactly those facts. A fact that
 * cannot hold for any approval refuses first; a mismatch with the digest the
 * sheet showed refuses as `facts-changed` with the facts now; a fact that
 * changed but holds, such as a new Project version, is approved by this act.
 */
export function createScriptedWorkflowApproval(
  options: ScriptedWorkflowApprovalOptions,
): NonNullable<ScriptedWorkflowRunDriverOptions["approval"]> {
  return (run, request): ScriptedWorkflowApprovalAnswer | undefined => {
    const projection = options.store.projection;
    const snapshot = projection.approvedSnapshotOf(run);
    const revision = projection.revision(String(run.started.revisionId));
    if (snapshot === undefined || revision === undefined) return undefined;
    const unreadable: ScriptedWorkflowApprovalAnswer = {
      status: "refused",
      reason: "facts-changed",
    };
    try {
      const read = readRunFacts(options.sources, run, snapshot, request.principal);
      if (read.status !== "read") return unreadable;
      const hard = factThatCannotHold(options, String(run.started.projectId), snapshot);
      if (hard !== undefined) {
        return {
          status: "refused",
          reason: hard,
          facts: read.facts,
          factsDigest: read.factsDigest,
        };
      }
      if (read.factsDigest !== request.factsDigest) {
        return {
          status: "refused",
          reason: "facts-changed",
          facts: read.facts,
          factsDigest: read.factsDigest,
        };
      }
      const approved: ScriptedWorkflowApprovalSnapshot = { ...snapshot, facts: { ...read.facts } };
      return {
        status: "approved",
        snapshot: approved,
        factsDigest: read.factsDigest,
        // The revision's journaled source, as Enable's approval digest takes it.
        approvalDigest: digestOfJson({
          sourceDigest: scriptedWorkflowDigest(revision.source),
          declarationDigest: revision.declarationDigest,
          ...(revision.commandsReviewed ? { commandsReviewed: true } : {}),
          snapshot: approved,
        }),
      };
    } catch {
      return unreadable;
    }
  };
}

/**
 * The approval a child below its reviewed level runs under: its own revision's
 * choices at the level it runs at, with the facts read now. It is stored in
 * the child's start, apart from the revision, so the fence compares the child
 * with the level it actually has.
 */
export function createScriptedWorkflowChildApproval(
  options: ScriptedWorkflowApprovalOptions,
): NonNullable<ScriptedWorkflowRunDriverOptions["childApproval"]> {
  return (request): ScriptedWorkflowChildApprovalAnswer => {
    const revision = options.store.projection.revision(request.revisionId);
    if (revision === undefined) return { status: "refused", reason: "authority" };
    try {
      const snapshot: ScriptedWorkflowApprovalSnapshot = {
        ...revision.snapshot,
        level: request.level,
      };
      const read = readRunFacts(options.sources, request.parent, snapshot, revision.principal);
      if (read.status !== "read") return { status: "refused", reason: "authority" };
      if (
        factThatCannotHold(options, String(request.parent.started.projectId), snapshot) !==
        undefined
      ) {
        return { status: "refused", reason: "authority" };
      }
      const approved: ScriptedWorkflowApprovalSnapshot = { ...snapshot, facts: { ...read.facts } };
      return {
        status: "approved",
        snapshot: approved,
        factsDigest: read.factsDigest,
        approvalDigest: digestOfJson({
          sourceDigest: scriptedWorkflowDigest(revision.source),
          declarationDigest: revision.declarationDigest,
          ...(revision.commandsReviewed ? { commandsReviewed: true } : {}),
          snapshot: approved,
        }),
      };
    } catch {
      return { status: "refused", reason: "authority" };
    }
  };
}

type RunFactsRead =
  | {
      readonly status: "read";
      readonly facts: Readonly<Record<string, unknown>>;
      readonly factsDigest: string;
    }
  | { readonly status: "unreadable"; readonly source: string };

/** The facts as the run's own approved choices would be approved today, by `principal`. */
function readRunFacts(
  sources: ScriptedWorkflowAuthorityFactSources,
  run: ScriptedWorkflowFoldedRun,
  snapshot: ScriptedWorkflowApprovalSnapshot,
  principal: ScriptedWorkflowPrincipal,
): RunFactsRead {
  const read: ScriptedWorkflowAuthorityFactsRead = readScriptedWorkflowAuthorityFacts(sources, {
    projectId: String(run.started.projectId),
    principal,
    level: snapshot.level,
    snapshot,
  });
  if (read.status !== "read") return { status: "unreadable", source: read.source };
  const factsDigest = scriptedWorkflowFactsDigest(read.facts);
  return factsDigest === undefined
    ? { status: "unreadable", source: "facts that are not JSON data" }
    : { status: "read", facts: read.facts, factsDigest };
}

/** A fact no approval can hold; named so the sheet can say which. */
function factThatCannotHold(
  options: ScriptedWorkflowApprovalOptions,
  projectId: string,
  snapshot: ScriptedWorkflowApprovalSnapshot,
):
  | "project-inactive"
  | "above-project-limit"
  | "unsupported-platform"
  | "provider-disabled"
  | "model-unavailable"
  | "provider-refuses-unattended"
  | undefined {
  if (options.sources.readProject(projectId)?.lifecycle !== "active") return "project-inactive";
  if (
    scriptedWorkflowProjectLimitRefusal(options.sources, projectId, snapshot.level) !== undefined
  ) {
    return "above-project-limit";
  }
  if (!options.platformSupported()) return "unsupported-platform";
  for (const choice of [snapshot.defaultModel, ...Object.values(snapshot.models)]) {
    if (options.sources.readProviderInstance(choice.providerInstanceId)?.enabled !== true) {
      return "provider-disabled";
    }
    if (!options.sources.offeredModelIds(choice.providerInstanceId)?.includes(choice.model)) {
      return "model-unavailable";
    }
    if (options.providerRefusesUnattended(choice.providerInstanceId)) {
      return "provider-refuses-unattended";
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Callers

/**
 * An agent through the workflows agent tool: a thread, its Project, and the live
 * reads the tool's turn already has. Every read is made at the moment the
 * service needs it, never captured: a thread put in Plan, narrowed or moved
 * while an ask waited must refuse the call.
 */
export interface ScriptedWorkflowAgentCaller {
  readonly threadId: string;
  readonly projectId: string;
  /** The turn's requested ceiling clamped by the thread's current grant; undefined when it cannot be read. */
  readonly liveLevel: () => ScriptedWorkflowLevel | undefined;
  readonly inPlan: () => boolean;
  readonly fullAccess: () => boolean;
  /** Absent Strict reads as Strict in the tool's turn; the caller answers that. */
  readonly strict: () => boolean;
  /** The thread still exists. */
  readonly threadExists: () => boolean;
  /** The turn's window or Full-paired device scope still holds the thread's Project. */
  readonly allowed: () => boolean;
  readonly confirm?: (summary: string, signal?: AbortSignal) => Promise<PlatformToolConfirmOutcome>;
}

export interface ScriptedWorkflowServiceOptions {
  readonly store: Pick<ScriptedWorkflowEventStore, "projection" | "readRun" | "now">;
  readonly driver: Pick<
    ScriptedWorkflowRunDriver,
    "startRun" | "command" | "agentCancel" | "overlay" | "signal" | "admits"
  >;
  readonly definitions: Pick<
    ScriptedWorkflowDefinitions,
    "discover" | "review" | "validate" | "check" | "enable" | "disable" | "currentDigest"
  > &
    Partial<Pick<ScriptedWorkflowDefinitions, "changeTriggers">>;
  /** The sources the facts are read from; its device reader answers every live principal check. */
  readonly facts: ScriptedWorkflowAuthorityFactSources;
  /** The Project check Playbook routes use: whether a window's workspace holds the Project. */
  readonly windowHoldsProject: (windowId: string, projectId: string) => boolean;
  readonly switchedOn: () => boolean;
  /** The run's last log lines, kept in memory by the activations. */
  readonly logLines?: (runId: string) => ReadonlyArray<string>;
  /** Defaults to 2 MiB; a test sets a smaller bound to reach a page's end. */
  readonly answerBytes?: number;
  /** The provider instances whose sign-in refuses unattended turns, named in a definition's review. */
  readonly refusesUnattended?: () => ReadonlyArray<string>;
}

// ---------------------------------------------------------------------------
// Results

type PersonRefusal = "not-the-person" | "not-held";
type AgentRefusal =
  | "not-held"
  | "from-workflow-step"
  | "plan-mode"
  | "thread-gone"
  | "level-exceeds-thread";

export type ScriptedWorkflowRefusal = PersonRefusal | AgentRefusal;

export type ScriptedWorkflowServiceOutcome<T> =
  | T
  | { readonly status: "refused"; readonly reason: ScriptedWorkflowRefusal };

type StartRefusal =
  | "workflows-off"
  | "invalid-command-id"
  | "invalid-key"
  | "changed-since-review"
  | "file-missing"
  | "file-unreadable"
  | "confirmation-declined"
  | "confirmation-unavailable";

export type ScriptedWorkflowStartResult =
  | Extract<ScriptedWorkflowStartOutcome, { status: "started" }>
  | {
      readonly status: "refused";
      readonly reason:
        | Extract<ScriptedWorkflowStartOutcome, { status: "refused" }>["reason"]
        | StartRefusal
        | ScriptedWorkflowRefusal;
    };

export type ScriptedWorkflowPersonCommand =
  | {
      readonly kind: "continue" | "continue-at-reset" | "retry" | "run-again";
      readonly runId: string;
      readonly commandId: string;
      /** The pause the person answers; a stale one is refused as `pause-changed`. */
      readonly pausedAt: number;
    }
  | {
      readonly kind: "reauthorize";
      readonly runId: string;
      readonly commandId: string;
      readonly pausedAt?: number;
      readonly revisionId: string;
      /** The facts the sheet showed. */
      readonly factsDigest: string;
    }
  | {
      readonly kind: "cancel";
      readonly runId: string;
      readonly commandId: string;
      readonly reason?: string;
    }
  | {
      readonly kind: "answer";
      readonly commandConfirmation?: true;
      readonly runId: string;
      readonly commandId: string;
      readonly requestId: string;
      readonly attempt: number;
      readonly choice: string;
      readonly reason?: string;
    }
  | {
      readonly kind: "withdraw";
      readonly runId: string;
      readonly commandId: string;
      readonly requestId: string;
      readonly attempt: number;
    };

export type ScriptedWorkflowCommandResult =
  | ScriptedWorkflowCommandOutcome
  | { readonly status: "refused"; readonly reason: ScriptedWorkflowRefusal };

/** A signal's outcome, or why the caller may not send it. */
export type ScriptedWorkflowSignalResult =
  | Extract<ScriptedWorkflowSignalOutcome, { readonly status: "done" }>
  | {
      readonly status: "refused";
      readonly reason:
        | Extract<ScriptedWorkflowSignalOutcome, { readonly status: "refused" }>["reason"]
        | ScriptedWorkflowRefusal
        | "not-owned"
        | "ended"
        | "revoked"
        | "confirmation-declined"
        | "confirmation-unavailable";
    };

export type ScriptedWorkflowAgentCancelResult =
  | { readonly status: "done" }
  | {
      readonly status: "refused";
      readonly reason: "not-found" | "ended" | "conflict" | "not-owned" | ScriptedWorkflowRefusal;
    };

/**
 * What bounds an agent's read: the encoded bytes of an answer, the items of a
 * page and the log's share of a run answer. A person's read has the route's.
 */
export interface ScriptedWorkflowReadBounds {
  readonly answerBytes: number;
  readonly pageItems: number;
  readonly logBytes: number;
}

/** Who is reading: the person, or an agent confined to its own Project. */
export type ScriptedWorkflowReader =
  | { readonly kind: "person"; readonly principal: ClientPrincipal }
  | {
      readonly kind: "agent";
      readonly caller: ScriptedWorkflowAgentCaller;
      readonly bounds?: ScriptedWorkflowReadBounds;
    };

/** A read that was refused, and why. */
export type ScriptedWorkflowReadRefusal = {
  readonly status: "refused";
  readonly reason: ScriptedWorkflowRefusal | "not-found" | "bad-cursor" | "not-permitted";
};

/** One page of a list: the items that fit, and where the next page starts. */
export interface ScriptedWorkflowPage<T> {
  readonly items: ReadonlyArray<T>;
  /** Opaque; absent on the last page. */
  readonly next?: string;
}

/** An item that cannot fit a page by itself. `skip` continues after it. */
export interface ScriptedWorkflowItemTooLarge {
  readonly status: "item-too-large";
  readonly item: string;
  readonly bytes: number;
  readonly skip?: string;
}

export interface ScriptedWorkflowDefinitionSummary {
  readonly name: string;
  readonly file:
    | { readonly status: "present"; readonly digest: string; readonly bytes: number }
    | { readonly status: "missing" | "link" | "too-large" | "unreadable" | "invalid-text" };
  readonly state?: string;
  readonly triggersIncomplete?: boolean;
  readonly enabled?: {
    readonly definitionId: string;
    readonly revisionId: string;
    readonly level: ScriptedWorkflowLevel;
    readonly epoch: number;
    readonly active: boolean;
  };
}

export type ScriptedWorkflowDefinitionsRead =
  | ({ readonly status: "page" } & ScriptedWorkflowPage<ScriptedWorkflowDefinitionSummary>)
  | { readonly status: Exclude<ScriptedWorkflowDiscovery["status"], "discovered"> }
  | ScriptedWorkflowItemTooLarge
  | ScriptedWorkflowReadRefusal;

export interface ScriptedWorkflowRunSummary {
  readonly runId: string;
  readonly workflow: string;
  readonly definitionId: string;
  readonly revisionId: string;
  readonly status: ScriptedWorkflowRunStatus;
  readonly overlay: string;
  readonly level: ScriptedWorkflowLevel;
  readonly origin: string;
  readonly trigger?: import("@octant/contracts").AutomationTriggerKind;
  readonly triggerLabel?: string;
  readonly by?: { readonly kind: "agent" };
  readonly projectId: string;
  readonly startedAt: string;
  readonly steps: number;
  readonly agentTurns: number;
  readonly pause?: {
    readonly reason: string;
    readonly version: number;
    readonly seq?: number;
    readonly message: string;
    readonly occurredAt: string;
    readonly resetAt?: string;
    readonly scheduledAt?: string;
    readonly limit?: "steps" | "agent-turns";
  };
  readonly outcome?: string;
  /** Why the run ended so: only one run's own answer to a person carries it. */
  readonly reason?: string;
  readonly endedAt?: string;
  /** What a running run waits on; absent when it waits on nothing outside itself. */
  readonly waiting?: NonNullable<ScriptedWorkflowRouteRunSummary["waiting"]>;
  /** The buttons the command rule admits now, computed by the driver. */
  readonly admits: ReadonlyArray<ScriptedWorkflowButton>;
  readonly label: ScriptedWorkflowFoldedRun["label"];
}

export type ScriptedWorkflowRunsRead =
  | ({ readonly status: "page" } & ScriptedWorkflowPage<ScriptedWorkflowRunSummary>)
  | ScriptedWorkflowItemTooLarge
  | ScriptedWorkflowReadRefusal;

export interface ScriptedWorkflowStepSummary {
  readonly cleanupUncertain?: true;
  readonly seq: number;
  readonly kind: string;
  readonly form: string;
  readonly name: string;
  readonly attempts: number;
  readonly outcome?: string;
  readonly requestedAt?: string;
  readonly settledAt?: string;
  readonly agent?: {
    readonly position: "created" | "sent" | "running" | "ended";
    readonly since?: string;
    readonly thread?: {
      readonly mode: FolderBoundRoute;
      readonly threadId: string;
    };
  };
}

export type ScriptedWorkflowRunRead =
  | {
      readonly status: "found";
      readonly run: ScriptedWorkflowRunSummary;
      readonly steps: ScriptedWorkflowPage<ScriptedWorkflowStepSummary>;
      /** The open question, for a person reader only: an agent is never handed one here. */
      readonly question?: ScriptedWorkflowRouteQuestion;
      /** The run's open signal and thread waits, with the `waitId` a signal names. */
      readonly waits: ReadonlyArray<ScriptedWorkflowRouteWait>;
      readonly log: ReadonlyArray<string>;
    }
  | ScriptedWorkflowItemTooLarge
  | ScriptedWorkflowReadRefusal;

/** A step's settled value as canonical JSON text, never naming who answered. */
export type ScriptedWorkflowStepValueRead =
  | {
      readonly status: "found";
      readonly seq: number;
      readonly name: string;
      readonly kind: string;
      readonly text: string;
    }
  | { readonly status: "no-value"; readonly reason: "not-settled" }
  | ScriptedWorkflowReadRefusal;

/** A run's result as canonical JSON text. */
export type ScriptedWorkflowRunResultRead =
  | { readonly status: "found"; readonly outcome: string; readonly text: string }
  | { readonly status: "no-value"; readonly reason: "not-ended" }
  | ScriptedWorkflowReadRefusal;

export type ScriptedWorkflowStepRead =
  | { readonly status: "found"; readonly step: ScriptedWorkflowFoldedStep }
  | ScriptedWorkflowItemTooLarge
  | ScriptedWorkflowReadRefusal;

export type ScriptedWorkflowDefinitionRead =
  | {
      readonly status: "found";
      readonly review: Extract<ScriptedWorkflowReview, { status: "reviewed" }>;
      /** The provider instances whose sign-in refuses unattended turns. */
      readonly refusesUnattended: ReadonlyArray<string>;
      readonly triggers?: ScriptedWorkflowTriggerView;
      /** The enabled revision as journaled, so the sheet can diff it against the file. */
      readonly enabledRevision?: {
        readonly source: string;
        readonly declaration: unknown;
        readonly snapshot: ScriptedWorkflowApprovalSnapshot;
      };
    }
  | { readonly status: "unavailable"; readonly reason: ScriptedWorkflowReview["status"] }
  | ScriptedWorkflowReadRefusal;

export type ScriptedWorkflowRevisionRead =
  | {
      readonly status: "found";
      readonly revisionId: string;
      readonly name: string;
      readonly source: string;
      readonly declaration: unknown;
      /** What the run is approved with now, and who approved it. */
      readonly approved: {
        readonly snapshot: ScriptedWorkflowApprovalSnapshot;
        readonly principal: ScriptedWorkflowPrincipal | undefined;
      };
      /** The facts as they are now, for the person reading, and their digest. */
      readonly current:
        | {
            readonly status: "read";
            readonly facts: Readonly<Record<string, unknown>>;
            readonly factsDigest: string;
          }
        | { readonly status: "unreadable"; readonly source: string };
      /** The definition's current revision when it is not the run's own. */
      readonly currentRevision?: {
        readonly revisionId: string;
        readonly source: string;
        readonly declaration: unknown;
        readonly snapshot: ScriptedWorkflowApprovalSnapshot;
      };
      readonly definitionActive: boolean;
    }
  | ScriptedWorkflowReadRefusal;

// ---------------------------------------------------------------------------

export class ScriptedWorkflowService {
  readonly #options: ScriptedWorkflowServiceOptions;
  #bindings: ScriptedWorkflowBindings | undefined;
  readonly #answerBytes: number;

  constructor(options: ScriptedWorkflowServiceOptions) {
    this.#options = options;
    this.#answerBytes = options.answerBytes ?? SCRIPTED_WORKFLOW_ANSWER_BYTES;
  }

  // -------------------------------------------------------------------------
  bindRoutineTriggers(bindings: ScriptedWorkflowBindings): void {
    this.#bindings = bindings;
  }

  // Who may act

  /** The person the principal is for this Project, or why it is not. */
  #person(
    principal: ClientPrincipal,
    projectId: string,
  ): ScriptedWorkflowPrincipal | { readonly refusal: PersonRefusal } {
    if (isAgentGrantSession(principal) || !principalActsAsHostPerson(principal)) {
      return { refusal: "not-the-person" };
    }
    if (principal.kind === "local-window") {
      return this.#options.windowHoldsProject(principal.windowId, projectId)
        ? { kind: "local-user" }
        : { refusal: "not-held" };
    }
    return { kind: "remote-device", deviceId: String(principal.deviceId) };
  }

  /**
   * The same question asked of the device's own records, in the synchronous
   * section before an append: a device narrowed or unpaired since the request
   * was authenticated is refused here. A device with no records to read fails
   * closed, as the facts reader does.
   */
  #personIsLive(principal: ClientPrincipal, projectId: string): boolean {
    if (isAgentGrantSession(principal)) return false;
    if (principal.kind === "local-window") {
      return this.#options.windowHoldsProject(principal.windowId, projectId);
    }
    const device = this.#options.facts.device;
    if (device === undefined) return false;
    const deviceId = String(principal.deviceId);
    try {
      return (
        device.registrationCurrent(deviceId) &&
        device.pairedByPerson(deviceId) &&
        device.accessLevel(deviceId) === "full"
      );
    } catch {
      return false;
    }
  }

  /** A thread that a run which has not ended created or continued: it may read, never write. */
  #isStepThread(threadId: string): boolean {
    const projection = this.#options.store.projection;
    return projection
      .linksTo(threadId)
      .some((link) => projection.run(String(link.runId))?.ended === undefined);
  }

  /** The refusals every agent write shares, in the order they are told. */
  #agentWriteGate(
    caller: ScriptedWorkflowAgentCaller,
    options: { readonly plan: boolean },
  ): AgentRefusal | undefined {
    if (!caller.threadExists()) return "thread-gone";
    if (!caller.allowed()) return "not-held";
    if (this.#isStepThread(caller.threadId)) return "from-workflow-step";
    if (options.plan && caller.inPlan()) return "plan-mode";
    return undefined;
  }

  /** The bounds a read answers within: the agent's own, or the route's. */
  #bounds(reader: ScriptedWorkflowReader, pageItems: number): ScriptedWorkflowReadBounds {
    return reader.kind === "agent" && reader.bounds !== undefined
      ? reader.bounds
      : { answerBytes: this.#answerBytes, pageItems, logBytes: LOG_SECTION_BYTES };
  }

  /**
   * A run of another Project is not found from an agent: `not-held` would
   * confirm that it exists. Asked before the gate, which keeps `thread-gone`
   * and `not-held` for the caller's own scope.
   */
  #inOtherProject(reader: ScriptedWorkflowReader, run: ScriptedWorkflowFoldedRun): boolean {
    return reader.kind === "agent" && String(run.started.projectId) !== reader.caller.projectId;
  }

  #readGate(
    reader: ScriptedWorkflowReader,
    projectId: string,
  ): ScriptedWorkflowReadRefusal | undefined {
    if (reader.kind === "person") {
      const person = this.#person(reader.principal, projectId);
      return "refusal" in person ? { status: "refused", reason: person.refusal } : undefined;
    }
    const caller = reader.caller;
    // A step thread reads: the gate asks only for the thread and its Project.
    if (!caller.threadExists()) return { status: "refused", reason: "thread-gone" };
    if (!caller.allowed() || caller.projectId !== projectId) {
      return { status: "refused", reason: "not-held" };
    }
    return undefined;
  }

  // -------------------------------------------------------------------------
  // Person: definitions

  validate(
    reader: ScriptedWorkflowReader,
    request: {
      readonly projectId: string;
      readonly name: string;
      readonly choices: ScriptedWorkflowEnableChoices;
    },
  ): Promise<ScriptedWorkflowValidation | ScriptedWorkflowReadRefusal> {
    const refusal = this.#readGate(reader, request.projectId);
    if (refusal !== undefined) return Promise.resolve(refusal);
    return this.#options.definitions.validate({
      ...request,
      // An agent's validation only measures the payload; the facts' principal is
      // the person who will approve at Enable, who reads them afresh.
      principal:
        reader.kind === "person" ? this.#scripted(reader.principal) : { kind: "local-user" },
    });
  }

  async enable(
    principal: ClientPrincipal,
    request: {
      readonly projectId: string;
      readonly name: string;
      readonly sourceDigest: string;
      readonly declarationDigest: string;
      readonly commandsReviewed?: true;
      readonly factsDigest: string;
      readonly choices: ScriptedWorkflowEnableChoices;
      readonly commandId: string;
      readonly expectedGeneration?: number;
      readonly triggers?: ScriptedWorkflowTriggerChoices;
    },
  ): Promise<ScriptedWorkflowEnableOutcome | ScriptedWorkflowReadRefusal> {
    const person = this.#person(principal, request.projectId);
    if ("refusal" in person) return { status: "refused", reason: person.refusal };
    const outcome = await this.#options.definitions.enable({
      ...request,
      principal: person,
      // Asked in the synchronous section of the append, so a device narrowed
      // during a slow describe is refused there.
      admit: () => this.#personIsLive(principal, request.projectId),
    });
    if (outcome.status === "enabled") {
      const state = this.#options.store.projection.definition(outcome.definitionId);
      const reviewedGeneration = request.expectedGeneration ?? 0;
      // A lost Enable answer may be retried after an independent trigger edit.
      // Its receipt only authorizes finishing the plan published by that Enable.
      if (
        state?.active === true &&
        String(state.enabled?.revisionId) === outcome.revisionId &&
        (request.triggers !== undefined || reviewedGeneration > 0) &&
        state.triggerPlan?.generation === reviewedGeneration + 1
      ) {
        await this.#bindings?.repair(
          state,
          Schema.decodeUnknownSync(AutomationClientPrincipal)(principal),
          () => this.#personIsLive(principal, request.projectId),
        );
      }
    }
    return outcome;
  }

  async triggers(
    principal: ClientPrincipal,
    request: { readonly projectId: string; readonly name: string } & (
      | {
          readonly kind: "change-triggers";
          readonly expectedRevisionId: string;
          readonly expectedGeneration: number;
          readonly triggers: ScriptedWorkflowTriggerChoices;
        }
      | { readonly kind: "repair-triggers"; readonly expectedGeneration: number }
      | { readonly kind: "control-trigger"; readonly control: ScriptedWorkflowTriggerControl }
    ),
    requestCurrent: () => boolean = () => true,
  ) {
    const person = this.#person(principal, request.projectId);
    if ("refusal" in person) return { status: "refused" as const, reason: person.refusal };
    const admit = () => requestCurrent() && this.#personIsLive(principal, request.projectId);
    if (!admit()) return { status: "refused" as const, reason: "not-the-person" };
    if (
      !this.#options.switchedOn() &&
      !(request.kind === "control-trigger" && request.control.kind === "cancel-finish-wait")
    )
      return { status: "refused" as const, reason: "workflows-off" };
    const bindings = this.#bindings;
    if (bindings === undefined)
      return { status: "refused" as const, reason: "workflows-unavailable" };
    const projection = this.#options.store.projection;
    const definitionId = projection.definitionIdByName(request.projectId, request.name);
    const state = definitionId === undefined ? undefined : projection.definition(definitionId);
    if (state?.active !== true) return { status: "refused" as const, reason: "not-enabled" };
    const routinePrincipal = Schema.decodeUnknownSync(AutomationClientPrincipal)(principal);
    if (request.kind === "control-trigger")
      return bindings.control(state, routinePrincipal, request.control, admit);
    if (request.kind === "change-triggers") {
      const changed = this.#options.definitions.changeTriggers?.({
        ...request,
        principal: person,
        admit,
      });
      if (changed === undefined)
        return { status: "refused" as const, reason: "workflows-unavailable" };
      if (changed.status === "refused") return changed;
    } else if (request.expectedGeneration !== (state.triggerPlan?.generation ?? 0)) {
      return { status: "refused" as const, reason: "stale-generation" };
    }
    const latest = projection.definition(state.definitionId);
    if (latest?.active !== true) return { status: "refused" as const, reason: "not-enabled" };
    const triggers = await bindings.repair(latest, routinePrincipal, admit);
    // Repair stops when its reviewed definition moves on. Its answer can show
    // the latest state, so verify it still describes the requested plan.
    if (projection.definition(state.definitionId) !== latest)
      return { status: "refused" as const, reason: "stale-generation" };
    return { status: "changed" as const, triggers };
  }

  async disable(
    principal: ClientPrincipal,
    request: { readonly projectId: string; readonly name: string; readonly commandId: string },
  ): Promise<ScriptedWorkflowDisableOutcome | ScriptedWorkflowReadRefusal> {
    const person = this.#person(principal, request.projectId);
    if ("refusal" in person) return { status: "refused", reason: person.refusal };
    const outcome = await this.#options.definitions.disable({
      ...request,
      principal: person,
      admit: () => this.#personIsLive(principal, request.projectId),
    });
    if (outcome.status === "disabled") this.#bindings?.cleanup();
    return outcome;
  }

  // -------------------------------------------------------------------------
  // Person: starting and commands

  /**
   * Starts a run of the enabled revision. The file is read again first and
   * its digest compared with the revision's: a file edited since review
   * starts nothing new. A repeated command id answers its first outcome
   * without reading the file, so a lost answer survives an edit.
   */
  async start(
    principal: ClientPrincipal,
    request: {
      readonly projectId: string;
      readonly name: string;
      readonly input: unknown;
      readonly commandId: string;
    },
  ): Promise<ScriptedWorkflowStartResult> {
    const person = this.#person(principal, request.projectId);
    if ("refusal" in person) return { status: "refused", reason: person.refusal };
    const idRefusal = commandIdRefusal(request.commandId);
    if (idRefusal !== undefined) return { status: "refused", reason: idRefusal };
    const definitionId = this.#options.store.projection.definitionIdByName(
      request.projectId,
      request.name,
    );
    if (definitionId === undefined) return { status: "refused", reason: "not-enabled" };
    const repeated =
      this.#options.store.projection.receipt(
        scriptedWorkflowReceiptId("command", request.commandId),
      ) !== undefined;
    if (!repeated) {
      if (!this.#options.switchedOn()) return { status: "refused", reason: "workflows-off" };
      const unchanged = await this.#fileUnchanged(request.projectId, request.name, definitionId);
      if (unchanged !== undefined) return { status: "refused", reason: unchanged };
    }
    // Nothing is awaited between this check and the driver's append.
    if (!this.#personIsLive(principal, request.projectId)) {
      return { status: "refused", reason: "not-the-person" };
    }
    return this.#options.driver.startRun({
      definitionId,
      input: request.input,
      origin: "person",
      commandId: request.commandId,
      principal: person,
    });
  }

  /** Retry, Continue, Continue at reset, Reauthorize, Run again, Cancel, and a question's answer or withdrawal. */
  command(
    principal: ClientPrincipal,
    command: ScriptedWorkflowPersonCommand,
  ): ScriptedWorkflowCommandResult {
    const run = this.#options.store.readRun(command.runId);
    if (run === undefined) return { status: "refused", reason: "not-found" };
    const projectId = String(run.started.projectId);
    const person = this.#person(principal, projectId);
    if ("refusal" in person) return { status: "refused", reason: person.refusal };
    // Live admission: the principal is read again, then the driver journals
    // with nothing awaited in between.
    if (!this.#personIsLive(principal, projectId)) {
      return { status: "refused", reason: "not-the-person" };
    }
    return this.#options.driver.command({ ...command, principal: person });
  }

  /**
   * The person's signal: any open signal wait of a run of a Project they hold.
   * It is the signal's own id that makes a repeat safe, never a command id.
   */
  signal(
    principal: ClientPrincipal,
    request: {
      readonly runId: string;
      readonly waitId: string;
      readonly signalId: string;
      readonly value: unknown;
    },
  ): ScriptedWorkflowSignalResult {
    const run = this.#options.store.readRun(request.runId);
    if (run === undefined) return { status: "refused", reason: "not-found" };
    const projectId = String(run.started.projectId);
    const person = this.#person(principal, projectId);
    if ("refusal" in person) return { status: "refused", reason: person.refusal };
    // Live admission, as for every command of the person.
    if (!this.#personIsLive(principal, projectId)) {
      return { status: "refused", reason: "not-the-person" };
    }
    return this.#options.driver.signal({ ...request, principal: person });
  }

  // -------------------------------------------------------------------------
  // Agent: the rows an agent has

  /**
   * Starts an enabled workflow of the thread's own Project. Under Strict below
   * Full access it asks first, through the turn's own confirmation path; after
   * the answer every fact the ask depended on is read again, because a
   * person can take minutes and the thread can change in that time.
   */
  async agentStart(
    caller: ScriptedWorkflowAgentCaller,
    request: { readonly name: string; readonly input: unknown; readonly key: string },
  ): Promise<ScriptedWorkflowStartResult> {
    const gate = this.#agentWriteGate(caller, { plan: true });
    if (gate !== undefined) return { status: "refused", reason: gate };
    if (
      request.key.length === 0 ||
      new TextEncoder().encode(request.key).byteLength > MAX_SCRIPTED_WORKFLOW_KEY_BYTES
    ) {
      return { status: "refused", reason: "invalid-key" };
    }
    if (scriptedWorkflowTextHoldsSecret(request.key)) {
      return { status: "refused", reason: "secret-in-control-value" };
    }
    const projection = this.#options.store.projection;
    const definitionId = projection.definitionIdByName(caller.projectId, request.name);
    if (definitionId === undefined) return { status: "refused", reason: "not-enabled" };
    // A key already used answers from its run: no second ask, no file read.
    const alreadyStarted =
      this.#options.store.readRun(
        scriptedWorkflowAgentRunId(caller.threadId, definitionId, request.key),
      ) !== undefined;
    if (alreadyStarted) {
      // A repeat answers its first outcome: only who is asking is checked
      // again, not the revision's enabled state or level, which may have moved on.
      const gate = this.#agentWriteGate(caller, { plan: true });
      if (gate !== undefined) return { status: "refused", reason: gate };
      return this.#agentStartRun(caller, definitionId, request, undefined);
    }

    if (!this.#options.switchedOn()) return { status: "refused", reason: "workflows-off" };
    const before = this.#agentStartFacts(caller, definitionId);
    if ("status" in before) return before;
    const unchanged = await this.#fileUnchanged(caller.projectId, request.name, definitionId);
    if (unchanged !== undefined) return { status: "refused", reason: unchanged };

    if (caller.strict() && !caller.fullAccess()) {
      const canonical = canonicalizeScriptedWorkflowJson(request.input);
      if (canonical.status !== "canonical") return { status: "refused", reason: "invalid-input" };
      if (caller.confirm === undefined) {
        return { status: "refused", reason: "confirmation-unavailable" };
      }
      const answer = await caller.confirm(
        `Start the workflow "${request.name}" (revision ${before.revisionId}) with input ${scriptedWorkflowDigest(canonical.text)} at level ${accessLevelName(before.level)}.`,
      );
      if (answer !== "approved") {
        return {
          status: "refused",
          reason: answer === "unavailable" ? "confirmation-unavailable" : "confirmation-declined",
        };
      }
      // The file can change while the person decides; the revision is checked below.
      const stillUnchanged = await this.#fileUnchanged(
        caller.projectId,
        request.name,
        definitionId,
      );
      if (stillUnchanged !== undefined) return { status: "refused", reason: stillUnchanged };
    }
    return this.#agentStartNow(caller, definitionId, request, before.revisionId);
  }

  /**
   * The synchronous section of an agent's start: every live fact again, then
   * the driver's append, which refuses as `revision-changed` when another
   * revision was enabled since the ask.
   */
  #agentStartNow(
    caller: ScriptedWorkflowAgentCaller,
    definitionId: string,
    request: { readonly input: unknown; readonly key: string },
    expectedRevisionId: string,
  ): ScriptedWorkflowStartResult {
    const gate = this.#agentWriteGate(caller, { plan: true });
    if (gate !== undefined) return { status: "refused", reason: gate };
    const facts = this.#agentStartFacts(caller, definitionId);
    if ("status" in facts) return facts;
    return this.#agentStartRun(caller, definitionId, request, expectedRevisionId);
  }

  #agentStartRun(
    caller: ScriptedWorkflowAgentCaller,
    definitionId: string,
    request: { readonly input: unknown; readonly key: string },
    expectedRevisionId: string | undefined,
  ): ScriptedWorkflowStartResult {
    return this.#options.driver.startRun({
      definitionId,
      input: request.input,
      origin: "agent",
      key: request.key,
      ownerThreadId: caller.threadId,
      ...(expectedRevisionId === undefined ? {} : { expectedRevisionId }),
    });
  }

  /** The revision a start would use, if the thread's live level reaches it. */
  #agentStartFacts(
    caller: ScriptedWorkflowAgentCaller,
    definitionId: string,
  ):
    | { readonly revisionId: string; readonly level: ScriptedWorkflowLevel }
    | ScriptedWorkflowStartResult {
    const definition = this.#options.store.projection.definition(definitionId);
    const enabled = definition?.enabled;
    if (definition === undefined || enabled === undefined || !definition.active) {
      return { status: "refused", reason: "not-enabled" };
    }
    const live = caller.liveLevel();
    if (live === undefined) return { status: "refused", reason: "thread-gone" };
    // A lower-authority turn never starts a more powerful run.
    if (compareScriptedWorkflowLevels(enabled.snapshot.level, live) > 0) {
      return { status: "refused", reason: "level-exceeds-thread" };
    }
    return { revisionId: String(enabled.revisionId), level: enabled.snapshot.level };
  }

  /**
   * Checks a file's shape for an agent: call sites, declared models and
   * whether it declares an input and an output. It needs no model choices and
   * answers neither source nor digests.
   */
  agentValidate(
    caller: ScriptedWorkflowAgentCaller,
    request: { readonly name: string },
  ): Promise<ScriptedWorkflowCheck | ScriptedWorkflowReadRefusal> {
    const refusal = this.#readGate({ kind: "agent", caller }, caller.projectId);
    if (refusal !== undefined) return Promise.resolve(refusal);
    return this.#options.definitions.check(caller.projectId, request.name);
  }

  /** Stops a run the thread owns. Not in Plan; no ask, because it only stops work. */
  agentCancel(
    caller: ScriptedWorkflowAgentCaller,
    runId: string,
    reason?: string,
  ): ScriptedWorkflowAgentCancelResult {
    const gate = this.#agentWriteGate(caller, { plan: true });
    if (gate !== undefined) return { status: "refused", reason: gate };
    const run = this.#options.store.readRun(runId);
    if (run === undefined) return { status: "refused", reason: "not-found" };
    // A run of another Project is not found from here: `not-owned` would
    // confirm that it exists.
    if (String(run.started.projectId) !== caller.projectId) {
      return { status: "refused", reason: "not-found" };
    }
    if (String(run.started.ownerThreadId ?? "") !== caller.threadId) {
      return { status: "refused", reason: "not-owned" };
    }
    return this.#options.driver.agentCancel(runId, reason);
  }

  /**
   * An agent's signal to a run its thread owns. The run's level must be at or
   * below the thread's live level, its own authorization current (its epoch,
   * or its own reauthorization, whatever revision was enabled since) and the
   * run not ended. Under Strict below Full access it asks first, and every
   * fact is read again after the answer, in the section that journals. A
   * repeat answers its first outcome without asking, once the caller's
   * authority has been checked again.
   */
  async agentSignal(
    caller: ScriptedWorkflowAgentCaller,
    request: {
      readonly runId: string;
      readonly waitId: string;
      readonly signalId: string;
      readonly value: unknown;
    },
  ): Promise<ScriptedWorkflowSignalResult> {
    const repeated =
      this.#options.store.projection.receipt(
        scriptedWorkflowReceiptId(`signal:${request.runId}`, request.signalId),
      ) !== undefined;
    const refused = this.#agentSignalRefusal(caller, request.runId, repeated);
    if (refused !== undefined) return refused;
    if (!repeated && caller.strict() && !caller.fullAccess()) {
      const canonical = canonicalizeScriptedWorkflowJson(request.value);
      if (canonical.status !== "canonical") return { status: "refused", reason: "invalid-value" };
      if (caller.confirm === undefined) {
        return { status: "refused", reason: "confirmation-unavailable" };
      }
      const answer = await caller.confirm(
        `Signal wait ${request.waitId} of the workflow run ${request.runId} with value ${scriptedWorkflowDigest(canonical.text)}.`,
      );
      if (answer !== "approved") {
        return {
          status: "refused",
          reason: answer === "unavailable" ? "confirmation-unavailable" : "confirmation-declined",
        };
      }
      // A person can take minutes: the grant, the thread and the run may all have moved.
      const stale = this.#agentSignalRefusal(caller, request.runId, false);
      if (stale !== undefined) return stale;
    }
    return this.#options.driver.signal({
      ...request,
      principal: { kind: "agent" },
      callerThreadId: caller.threadId,
    });
  }

  /**
   * The refusals an agent's signal meets, read live and in the order they are
   * told. A repeat answers its first outcome, as an agent's repeated start
   * does, so it meets only who is asking and not the run's state, which may
   * have ended or been revoked since.
   */
  #agentSignalRefusal(
    caller: ScriptedWorkflowAgentCaller,
    runId: string,
    repeat: boolean,
  ): Extract<ScriptedWorkflowSignalResult, { readonly status: "refused" }> | undefined {
    const gate = this.#agentWriteGate(caller, { plan: true });
    if (gate !== undefined) return { status: "refused", reason: gate };
    const run = this.#options.store.readRun(runId);
    // A run of another Project is not found from here: `not-owned` would confirm that it exists.
    if (run === undefined || String(run.started.projectId) !== caller.projectId) {
      return { status: "refused", reason: "not-found" };
    }
    if (String(run.started.ownerThreadId ?? "") !== caller.threadId) {
      return { status: "refused", reason: "not-owned" };
    }
    if (!repeat) {
      if (run.ended !== undefined) return { status: "refused", reason: "ended" };
      // The run's own authorization, not its revision's: a pinned or individually
      // reauthorized run keeps it while a newer revision is enabled.
      if (this.#options.driver.overlay(run) === "revoked") {
        return { status: "refused", reason: "revoked" };
      }
    }
    const live = caller.liveLevel();
    if (live === undefined) return { status: "refused", reason: "thread-gone" };
    // A lower-authority turn never steers a more powerful run.
    if (compareScriptedWorkflowLevels(run.started.runLevel, live) > 0) {
      return { status: "refused", reason: "level-exceeds-thread" };
    }
    return undefined;
  }

  // -------------------------------------------------------------------------
  // Reads

  /**
   * The questions open on runs of Projects this reader may answer for, for the
   * pending-request list. Only the host's person is listed one, so a reader
   * with no person behind it gets none. A question on a Suspended or Revoked
   * run is listed: its answer journals either way.
   */
  questions(reader: {
    readonly scopeId: string;
    readonly principal?: ClientPrincipal;
  }): ReadonlyArray<WorkflowQuestionPendingRequest> {
    const { projection } = this.#options.store;
    const now = this.#options.store.now();
    const rows: WorkflowQuestionPendingRequest[] = [];
    const reads = new Map<string, boolean>();
    const mayAnswer = (projectId: string): boolean => {
      const known = reads.get(projectId);
      if (known !== undefined) return known;
      const principal = reader.principal;
      const person =
        principal === undefined
          ? this.#options.windowHoldsProject(reader.scopeId, projectId)
          : !("refusal" in this.#person(principal, projectId)) &&
            this.#personIsLive(principal, projectId);
      reads.set(projectId, person);
      return person;
    };
    for (const runId of projection.runIds()) {
      const run = this.#options.store.readRun(runId);
      if (run === undefined) continue;
      const question = openScriptedWorkflowQuestion(run, now);
      if (question === undefined) continue;
      const projectId = String(run.started.projectId);
      const project = this.#options.facts.readProject(projectId);
      if (project === undefined || !mayAnswer(projectId)) continue;
      const requestedAt = projection
        .runEvents(runId)
        .find((event) => event.version === question.step.requestedVersion)?.occurredAt;
      if (requestedAt === undefined) continue;
      rows.push({
        kind: "workflow-question",
        requestId: question.requestId,
        runId: run.started.runId,
        attempt: question.attempt.attempt,
        workflow: run.started.workflow,
        projectId: run.started.projectId,
        mode: project.type,
        step: question.step.name,
        title: question.request.title,
        ...(question.request.detail === undefined ? {} : { detail: question.request.detail }),
        choices: question.request.choices,
        ...(question.request.links === undefined ? {} : { links: question.request.links }),
        requestedAt,
        ...(question.attempt.deadline === undefined
          ? {}
          : { deadline: question.attempt.deadline as UtcTimestamp }),
      });
    }
    return rows;
  }

  /** One definition's sheet: the file as reviewed, the facts, and the enabled revision beside it. */
  async definition(
    reader: ScriptedWorkflowReader,
    request: {
      readonly projectId: string;
      readonly name: string;
      readonly choices?: ScriptedWorkflowEnableChoices;
    },
  ): Promise<ScriptedWorkflowDefinitionRead> {
    const refusal = this.#readGate(reader, request.projectId);
    if (refusal !== undefined) return refusal;
    const review = await this.#options.definitions.review(request.projectId, request.name, {
      principal:
        reader.kind === "person" ? this.#scripted(reader.principal) : { kind: "local-user" },
      ...(request.choices === undefined ? {} : { choices: request.choices }),
    });
    if (review.status !== "reviewed") return { status: "unavailable", reason: review.status };
    const enabledId = review.enabled?.revisionId;
    const revision =
      enabledId === undefined ? undefined : this.#options.store.projection.revision(enabledId);
    const definitionId = this.#options.store.projection.definitionIdByName(
      request.projectId,
      request.name,
    );
    const definition =
      definitionId === undefined
        ? undefined
        : this.#options.store.projection.definition(definitionId);
    const triggers =
      reader.kind !== "person" || definition === undefined
        ? undefined
        : this.#bindings?.view(definition);
    return {
      status: "found",
      review,
      ...(triggers === undefined ? {} : { triggers }),
      refusesUnattended: this.#options.refusesUnattended?.() ?? [],
      ...(revision === undefined
        ? {}
        : {
            enabledRevision: {
              source: revision.source,
              declaration: revision.declaration,
              snapshot: revision.snapshot,
            },
          }),
    };
  }

  /** Definitions of a Project by name, 50 to a page, each page within the answer bound. */
  async definitions(
    reader: ScriptedWorkflowReader,
    projectId: string,
    cursor?: string,
  ): Promise<ScriptedWorkflowDefinitionsRead> {
    const refusal = this.#readGate(reader, projectId);
    if (refusal !== undefined) return refusal;
    const bounds = this.#bounds(reader, SCRIPTED_WORKFLOW_DEFINITIONS_PAGE);
    const discovered = await this.#options.definitions.discover(projectId);
    const projection = this.#options.store.projection;
    const known = projection.definitionNamesOf(projectId);
    if (discovered.status !== "discovered" && known.length === 0) {
      return { status: discovered.status };
    }
    // A folder that cannot be listed says what happened to every known file.
    const folderFile: ScriptedWorkflowDefinitionSummary["file"] =
      discovered.status === "discovered"
        ? { status: "missing" }
        : {
            status:
              discovered.status === "no-folder"
                ? "missing"
                : discovered.status === "folder-link"
                  ? "link"
                  : "unreadable",
          };
    const files = new Map<
      string,
      { file: ScriptedWorkflowDefinitionSummary["file"]; state?: string }
    >();
    for (const workflow of discovered.status === "discovered" ? discovered.workflows : []) {
      files.set(
        workflow.name,
        workflow.status === "read"
          ? {
              file: { status: "present", digest: workflow.digest, bytes: workflow.bytes },
              state: workflow.state,
            }
          : { file: { status: workflow.status } },
      );
    }
    // The union of the files on disk and the definitions the journal knows, so
    // one whose file is gone is still listed, with its runs, and can be disabled.
    if (this.#options.switchedOn() && reader.kind === "person") {
      for (const [name, found] of files) {
        if (found.state !== "changed-since-review") continue;
        const id = projection.definitionIdByName(projectId, name);
        const definition = id === undefined ? undefined : projection.definition(id);
        if (definition?.active === true && (definition.triggerPlan?.items.length ?? 0) > 0) {
          await this.#options.definitions.check(projectId, name);
        }
      }
    }
    const names = [...new Set([...files.keys(), ...known])];
    const summaries = names
      .map((name): ScriptedWorkflowDefinitionSummary => {
        const definitionId = projection.definitionIdByName(projectId, name);
        const definition =
          definitionId === undefined ? undefined : projection.definition(definitionId);
        const enabled = definition?.enabled;
        const found = files.get(name);
        return {
          name,
          file: found?.file ?? folderFile,
          ...(reader.kind === "person" &&
          definition !== undefined &&
          this.#bindings?.view(definition).incomplete === true
            ? { triggersIncomplete: true }
            : {}),
          ...(found?.state === undefined ? {} : { state: found.state }),
          ...(definition === undefined || enabled === undefined
            ? {}
            : {
                enabled: {
                  definitionId: definition.definitionId,
                  revisionId: String(enabled.revisionId),
                  level: enabled.snapshot.level,
                  epoch: definition.epoch,
                  active: definition.active,
                },
              }),
        };
      })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const start = this.#startAfter(summaries, (item) => item.name, cursor);
    if (start === "bad-cursor") return { status: "refused", reason: "bad-cursor" };
    const page = this.#fit(
      summaries,
      start,
      bounds.pageItems,
      bounds.answerBytes,
      (item) => item.name,
    );
    return page.status === "item-too-large" ? page : { status: "page", ...page.page };
  }

  /** A Project's runs, newest first, filtered by workflow and status. */
  runs(
    reader: ScriptedWorkflowReader,
    request: {
      readonly projectId: string;
      readonly workflow?: string;
      readonly status?: ScriptedWorkflowRunStatus;
      readonly cursor?: string;
      readonly limit?: number;
    },
  ): ScriptedWorkflowRunsRead {
    const refusal = this.#readGate(reader, request.projectId);
    if (refusal !== undefined) return refusal;
    const bounds = this.#bounds(reader, SCRIPTED_WORKFLOW_RUNS_PAGE);
    const bounded = reader.kind === "agent" && reader.bounds !== undefined;
    const fallback = bounded ? bounds.pageItems : 50;
    const limit = Math.min(
      Math.max(Math.trunc(request.limit ?? fallback) || fallback, 1),
      bounds.pageItems,
    );
    const summaries: ScriptedWorkflowRunSummary[] = [];
    for (const runId of [...this.#options.store.projection.runIds()].reverse()) {
      const run = this.#options.store.readRun(runId);
      if (run === undefined || String(run.started.projectId) !== request.projectId) continue;
      if (request.workflow !== undefined && run.started.workflow !== request.workflow) continue;
      if (request.status !== undefined && scriptedWorkflowRunStatus(run) !== request.status)
        continue;
      summaries.push(this.#summaryOf(run));
    }
    const start = this.#startAfter(summaries, (item) => item.runId, request.cursor);
    if (start === "bad-cursor") return { status: "refused", reason: "bad-cursor" };
    const page = this.#fit(summaries, start, limit, bounds.answerBytes, (item) => item.runId);
    return page.status === "item-too-large" ? page : { status: "page", ...page.page };
  }

  /** One run, with a page of its step summaries and its log within the answer bound. */
  run(reader: ScriptedWorkflowReader, runId: string, cursor?: string): ScriptedWorkflowRunRead {
    const run = this.#options.store.readRun(runId);
    if (run === undefined || this.#inOtherProject(reader, run)) {
      return { status: "refused", reason: "not-found" };
    }
    const refusal = this.#readGate(reader, String(run.started.projectId));
    if (refusal !== undefined) return refusal;
    const bounds = this.#bounds(reader, SCRIPTED_WORKFLOW_STEPS_PAGE);
    const times = this.#versionTimes(runId);
    // An agent reads the reason with the run's result, where it reads a script's other text.
    const reason = reader.kind === "person" ? run.ended?.payload.reason : undefined;
    const summary: ScriptedWorkflowRunSummary = {
      ...this.#summaryOf(run, times),
      ...(reason === undefined ? {} : { reason }),
    };
    const log = this.#logWithin(runId, bounds.logBytes);
    const steps = run.steps.map((step): ScriptedWorkflowStepSummary => {
      const attempt = step.attempts.at(-1);
      const outcome = attempt?.settled?.payload.outcome;
      const requestedAt = times().get(step.requestedVersion);
      const settledAt = attempt?.settled?.occurredAt;
      const agent = step.kind === "agent" ? this.#agentOf(run, step, times()) : undefined;
      return {
        seq: step.seq,
        kind: step.kind,
        form: step.form,
        name: step.name,
        attempts: step.attempts.length,
        ...(attempt?.command?.progress.stage === "ended" &&
        attempt.command.progress.result.cleanupUncertain
          ? { cleanupUncertain: true as const }
          : {}),
        ...(outcome === undefined ? {} : { outcome }),
        ...(requestedAt === undefined ? {} : { requestedAt }),
        ...(settledAt === undefined ? {} : { settledAt }),
        ...(agent === undefined ? {} : { agent }),
      };
    });
    const start = this.#startAfter(steps, (item) => String(item.seq), cursor);
    if (start === "bad-cursor") return { status: "refused", reason: "bad-cursor" };
    const question = reader.kind === "person" ? this.#questionOf(run) : undefined;
    const open = openScriptedWorkflowWait(run);
    const waits = open === undefined ? [] : [scriptedWorkflowRouteWait(open)];
    const stepsBudget =
      bounds.answerBytes - Math.min(RUN_HEADER_BYTES, Math.floor(bounds.answerBytes / 4));
    const recordBytes =
      scriptedWorkflowJsonBytes(summary) +
      scriptedWorkflowJsonBytes(log) +
      (question === undefined ? 0 : scriptedWorkflowJsonBytes(question)) +
      (open === undefined ? 0 : scriptedWorkflowJsonBytes(waits));
    const budget = Math.max(0, stepsBudget - recordBytes);
    const page = this.#fit(steps, start, bounds.pageItems, budget, (item) => String(item.seq));
    if (page.status === "item-too-large") {
      // A step that would fit an answer by itself is refused only because the
      // run's own record left no room. Naming the step, with a skip, sent the
      // client one request per step before it learned the run cannot be shown;
      // naming the run says so in one answer.
      const fitsAlone = 2 + page.bytes <= stepsBudget;
      return fitsAlone ? { status: "item-too-large", item: runId, bytes: recordBytes } : page;
    }
    return {
      status: "found",
      run: summary,
      steps: page.page,
      ...(question === undefined ? {} : { question }),
      waits,
      log,
    };
  }

  /** One step's request, values and outcome, whole or named as too large. */
  step(reader: ScriptedWorkflowReader, runId: string, seq: number): ScriptedWorkflowStepRead {
    const opened = this.#openRun(reader, runId);
    if (opened.status === "refused") return opened;
    const step = opened.run.steps[seq - 1];
    if (step === undefined) return { status: "refused", reason: "not-found" };
    const visible =
      step.kind === "command"
        ? { ...step, request: publicScriptedWorkflowCommandRequest(step.request) }
        : step;
    const bytes = scriptedWorkflowJsonBytes(visible);
    if (bytes > this.#bounds(reader, 0).answerBytes - RUN_HEADER_BYTES) {
      return { status: "item-too-large", item: String(seq), bytes };
    }
    return { status: "found", step: visible };
  }

  /**
   * One step's settled value as canonical JSON text, from its latest attempt.
   * An agent step's value is the last output its attempt accepted. It names
   * what was answered or signalled and when, never who did.
   */
  stepValue(
    reader: ScriptedWorkflowReader,
    runId: string,
    seq: number,
  ): ScriptedWorkflowStepValueRead {
    const opened = this.#openRun(reader, runId);
    if (opened.status === "refused") return opened;
    const step = opened.run.steps[seq - 1];
    if (step === undefined) return { status: "refused", reason: "not-found" };
    const attempt = step.attempts.at(-1);
    const settled = attempt?.settled?.payload;
    if (attempt === undefined || settled === undefined) {
      return { status: "no-value", reason: "not-settled" };
    }
    const accepted =
      step.kind === "agent"
        ? attempt.claims.findLast((claim) => claim.output !== undefined)
        : undefined;
    const value = step.kind === "agent" ? accepted?.output?.value : settled.value;
    const text = canonicalText({
      outcome: settled.outcome,
      ...(value === undefined ? {} : { value }),
      ...(settled.reply === undefined ? {} : { reply: settled.reply }),
      ...(settled.truncated === undefined ? {} : { truncated: settled.truncated }),
      ...(settled.reason === undefined ? {} : { reason: settled.reason }),
      ...(settled.failure === undefined ? {} : { failure: settled.failure }),
      ...(settled.closedBy === undefined ? {} : { closedBy: settled.closedBy }),
      ...(settled.answer === undefined
        ? {}
        : {
            answer: {
              choice: settled.answer.choice,
              ...(settled.answer.reason === undefined ? {} : { reason: settled.answer.reason }),
            },
          }),
      ...(settled.signal === undefined
        ? {}
        : {
            signal: {
              signalId: settled.signal.signalId,
              waitId: settled.signal.waitId,
              receivedAt: settled.signal.receivedAt,
            },
          }),
    });
    return { status: "found", seq: step.seq, name: step.name, kind: step.kind, text };
  }

  /** The run's result as canonical JSON text, once it has ended. */
  runResult(reader: ScriptedWorkflowReader, runId: string): ScriptedWorkflowRunResultRead {
    const opened = this.#openRun(reader, runId);
    if (opened.status === "refused") return opened;
    const ended = opened.run.ended?.payload;
    if (ended === undefined) return { status: "no-value", reason: "not-ended" };
    const text = canonicalText({
      outcome: ended.outcome,
      ...(ended.value === undefined ? {} : { value: ended.value }),
      ...(ended.reason === undefined ? {} : { reason: ended.reason }),
    });
    return { status: "found", outcome: ended.outcome, text };
  }

  /** The run a reader may read: not found from another Project, then the reader's own gate. */
  #openRun(
    reader: ScriptedWorkflowReader,
    runId: string,
  ):
    | { readonly status: "open"; readonly run: ScriptedWorkflowFoldedRun }
    | ScriptedWorkflowReadRefusal {
    const run = this.#options.store.readRun(runId);
    if (run === undefined || this.#inOtherProject(reader, run)) {
      return { status: "refused", reason: "not-found" };
    }
    const refusal = this.#readGate(reader, String(run.started.projectId));
    return refusal ?? { status: "open", run };
  }

  /**
   * The run's own revision for the Reauthorize sheet: its source, declaration
   * and approved snapshot, the current revision beside it, and the facts as
   * they are now with the digest a Reauthorize must carry. Person only: the
   * digest is bound to the principal who reads it.
   */
  revision(principal: ClientPrincipal, runId: string): ScriptedWorkflowRevisionRead {
    const run = this.#options.store.readRun(runId);
    if (run === undefined) return { status: "refused", reason: "not-found" };
    const person = this.#person(principal, String(run.started.projectId));
    if ("refusal" in person) return { status: "refused", reason: person.refusal };
    const projection = this.#options.store.projection;
    const revision = projection.revision(String(run.started.revisionId));
    const snapshot = projection.approvedSnapshotOf(run);
    if (revision === undefined || snapshot === undefined) {
      return { status: "refused", reason: "not-found" };
    }
    const definition = projection.definition(String(run.started.definitionId));
    const current = definition?.enabled;
    const currentRevision =
      current === undefined || String(current.revisionId) === String(run.started.revisionId)
        ? undefined
        : projection.revision(String(current.revisionId));
    const facts = readRunFacts(this.#options.facts, run, snapshot, person);
    return {
      status: "found",
      revisionId: String(run.started.revisionId),
      name: revision.name,
      source: revision.source,
      declaration: revision.declaration,
      approved: { snapshot, principal: projection.approvedPrincipalOf(run) },
      current: facts,
      ...(currentRevision === undefined || current === undefined
        ? {}
        : {
            currentRevision: {
              revisionId: String(current.revisionId),
              source: currentRevision.source,
              declaration: currentRevision.declaration,
              snapshot: currentRevision.snapshot,
            },
          }),
      definitionActive: definition?.active === true,
    };
  }

  /**
   * The run that owns a turn, for the thread that shows Open run in place of
   * its own continue buttons. The reader must hold the owning run's Project,
   * and a released turn reads as not owned.
   */
  turnOwner(
    reader: ScriptedWorkflowReader,
    query: ScriptedWorkflowRouteTurnOwnerQuery,
  ):
    | {
        readonly status: "owned";
        readonly runId: string;
        readonly workflow: string;
        readonly projectId: string;
      }
    | { readonly status: "not-owned" }
    | ScriptedWorkflowReadRefusal {
    const { projection } = this.#options.store;
    const owner = scriptedWorkflowTurnOwner(
      projection,
      query.mode === THREAD_ROUTE.folder
        ? { mode: THREAD_ROUTE.folder, turnId: query.turnId }
        : { mode: THREAD_ROUTE.checkout, operationId: query.operationId },
      query.threadId,
    );
    if (owner.status !== "owned") return { status: "not-owned" };
    const projectId = projection.run(owner.runId)?.started.projectId;
    if (projectId === undefined) return { status: "not-owned" };
    const refusal = this.#readGate(reader, String(projectId));
    if (refusal !== undefined) return refusal;
    return {
      status: "owned",
      runId: owner.runId,
      workflow: owner.workflow,
      projectId: String(projectId),
    };
  }

  // -------------------------------------------------------------------------
  // Helpers

  #scripted(principal: ClientPrincipal): ScriptedWorkflowPrincipal {
    return principal.kind === "local-window"
      ? { kind: "local-user" }
      : { kind: "remote-device", deviceId: String(principal.deviceId) };
  }

  /**
   * The run's event times by version, built once on first use: a read that
   * needs a few of them does not scan the journal for each.
   */
  #versionTimes(runId: string): () => ReadonlyMap<number, string> {
    let times: Map<number, string> | undefined;
    return () => {
      if (times === undefined) {
        times = new Map();
        for (const event of this.#options.store.projection.runEvents(runId)) {
          times.set(event.version, event.occurredAt);
        }
      }
      return times;
    };
  }

  #summaryOf(
    run: ScriptedWorkflowFoldedRun,
    times: () => ReadonlyMap<number, string> = this.#versionTimes(run.runId),
  ): ScriptedWorkflowRunSummary {
    const overlay = this.#options.driver.overlay(run);
    const status = scriptedWorkflowRunStatus(run);
    const pause = run.pause;
    const waiting =
      status === "running" && pause === undefined && overlay === "none"
        ? this.#waitingOf(run, times)
        : undefined;
    return {
      runId: run.runId,
      workflow: run.started.workflow,
      definitionId: String(run.started.definitionId),
      revisionId: String(run.started.revisionId),
      status,
      overlay,
      level: run.started.runLevel,
      origin: run.started.origin,
      ...(run.started.triggerLabel === undefined ? {} : { triggerLabel: run.started.triggerLabel }),
      ...(run.started.triggerOrigin === undefined
        ? {}
        : { trigger: run.started.triggerOrigin.trigger }),
      ...(run.started.by === undefined ? {} : { by: run.started.by }),
      projectId: String(run.started.projectId),
      startedAt: run.startedAt,
      steps: run.steps.length,
      agentTurns: run.agentTurnsReserved,
      ...(pause === undefined
        ? {}
        : {
            pause: {
              reason: pause.payload.reason,
              version: pause.version,
              ...(pause.payload.seq === undefined ? {} : { seq: pause.payload.seq }),
              message: pause.payload.message,
              occurredAt: pause.occurredAt,
              ...(pause.payload.resetAt === undefined ? {} : { resetAt: pause.payload.resetAt }),
              ...(pause.scheduled === undefined ? {} : { scheduledAt: pause.scheduled.at }),
              ...(pause.payload.reason === "limit"
                ? { limit: scriptedWorkflowLimitOfPause(pause.payload) }
                : {}),
            },
          }),
      ...(run.ended === undefined
        ? {}
        : { outcome: run.ended.payload.outcome, endedAt: run.ended.occurredAt }),
      ...(waiting === undefined ? {} : { waiting }),
      admits: this.#options.driver.admits(run),
      label: run.label,
    };
  }

  /** What a running run with no pause waits on, from its open step. */
  #waitingOf(
    run: ScriptedWorkflowFoldedRun,
    times: () => ReadonlyMap<number, string>,
  ): ScriptedWorkflowRunSummary["waiting"] {
    const open = openScriptedWorkflowStep(run);
    if (open === undefined) return undefined;
    const until = open.attempt.deadline === undefined ? {} : { until: open.attempt.deadline };
    switch (open.step.kind) {
      case "sleep":
        return { on: "time", ...until };
      case "wait": {
        const wait = openScriptedWorkflowWait(run);
        return wait === undefined
          ? undefined
          : { on: scriptedWorkflowRouteWait(wait).kind, ...until };
      }
      case "start":
        return { on: "child", ...until };
      case "command":
        return {
          on: open.attempt.command?.progress.stage === "confirmation" ? "question" : "command",
        };
      case "ask":
        return { on: "question", ...until };
      case "agent": {
        const claim = open.attempt.claims.at(-1);
        if (claim === undefined) return undefined;
        if (claim.accepted !== undefined) {
          if (claim.ended !== undefined) return undefined;
          const threadId = scriptedWorkflowAttemptThreadId(
            this.#options.store.projection,
            run.runId,
            open.step.seq,
            open.attempt.attempt,
          );
          if (threadId === undefined) return { on: "turn", since: claim.accepted.acceptedAt };
          const projectType = this.#options.facts.readProject(String(run.started.projectId))?.type;
          return {
            on: "turn",
            since: claim.accepted.acceptedAt,
            threadId,
            // The page keys its pending requests by mode, so a Code wait must say it is one.
            ...(projectType === THREAD_ROUTE.folder || projectType === THREAD_ROUTE.checkout
              ? { mode: projectType }
              : {}),
          };
        }
        if (
          claim.unsent !== undefined ||
          claim.uncertain !== undefined ||
          claim.refused !== undefined
        ) {
          return undefined;
        }
        const since = times().get(claim.claimedVersion);
        return { on: "evidence", ...(since === undefined ? {} : { since }) };
      }
      default:
        return undefined;
    }
  }

  /** Where an agent step's latest turn stands, and its thread once that exists. */
  #agentOf(
    run: ScriptedWorkflowFoldedRun,
    step: ScriptedWorkflowFoldedStep,
    times: ReadonlyMap<number, string>,
  ): ScriptedWorkflowStepSummary["agent"] {
    const attempt = step.attempts.at(-1);
    const claim = attempt?.claims.at(-1);
    if (attempt === undefined || claim === undefined) return undefined;
    const { facts, store } = this.#options;
    // The derived id exists before the thread does, so the thread is named only once it is there.
    const threadId = scriptedWorkflowAttemptThreadId(
      store.projection,
      run.runId,
      step.seq,
      attempt.attempt,
    );
    const projectType = facts.readProject(String(run.started.projectId))?.type;
    const thread =
      threadId === undefined
        ? undefined
        : projectType === THREAD_ROUTE.folder && facts.readThread(threadId) !== undefined
          ? { mode: THREAD_ROUTE.folder, threadId }
          : projectType === THREAD_ROUTE.checkout &&
              facts.readThreadWithCheckout?.(threadId) !== undefined
            ? { mode: THREAD_ROUTE.checkout, threadId }
            : undefined;
    let position: "created" | "sent" | "running" | "ended";
    let since: string | undefined;
    if (claim.ended !== undefined) {
      position = "ended";
      since = times.get(claim.ended.version);
    } else if (claim.accepted !== undefined) {
      position = "running";
      since = claim.accepted.acceptedAt;
    } else if (claim.uncertain !== undefined) {
      position = "sent";
    } else if (claim.unsent !== undefined || claim.refused !== undefined) {
      if (thread === undefined) return undefined;
      position = "created";
    } else {
      position = "sent";
    }
    return {
      position,
      ...(since === undefined ? {} : { since }),
      ...(thread === undefined ? {} : { thread }),
    };
  }

  /** The question the run holds open, in the form the page answers it. */
  #questionOf(run: ScriptedWorkflowFoldedRun): ScriptedWorkflowRouteQuestion | undefined {
    const open = openScriptedWorkflowQuestion(run, this.#options.store.now());
    if (open === undefined) return undefined;
    return {
      requestId: open.requestId,
      attempt: open.attempt.attempt,
      step: open.step.name,
      title: open.request.title,
      ...(open.request.detail === undefined ? {} : { detail: open.request.detail }),
      choices: open.request.choices,
      ...(open.request.links === undefined ? {} : { links: open.request.links }),
      ...(open.attempt.deadline === undefined ? {} : { deadline: open.attempt.deadline }),
    };
  }

  /** The newest log lines that fit, oldest first. */
  #logWithin(runId: string, budget: number): ReadonlyArray<string> {
    const lines = this.#options.logLines?.(runId) ?? [];
    const kept: string[] = [];
    let used = 2;
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const line = lines[index] ?? "";
      used += scriptedWorkflowJsonBytes(line) + 1;
      if (used > budget) break;
      kept.unshift(line);
    }
    return kept;
  }

  /**
   * Whether the file on disk is still the one the enabled revision was
   * reviewed on, as a refusal to start or undefined.
   */
  async #fileUnchanged(
    projectId: string,
    name: string,
    definitionId: string,
  ): Promise<
    "not-enabled" | "changed-since-review" | "file-missing" | "file-unreadable" | undefined
  > {
    const enabled = this.#options.store.projection.definition(definitionId)?.enabled;
    if (enabled === undefined) return "not-enabled";
    const read = await this.#options.definitions.currentDigest(projectId, name);
    if (read.status === "read") {
      return read.digest === enabled.sourceDigest ? undefined : "changed-since-review";
    }
    if (read.status === "file-missing" || read.status === "no-folder") return "file-missing";
    // A file grown past the source bound, or holding a control character, is
    // not the file that was reviewed.
    return read.status === "file-too-large" || read.status === "file-invalid-text"
      ? "changed-since-review"
      : "file-unreadable";
  }

  /** The index after the item a cursor names, or `bad-cursor` when it names nothing here. */
  #startAfter<T>(
    items: ReadonlyArray<T>,
    keyOf: (item: T) => string,
    cursor: string | undefined,
  ): number | "bad-cursor" {
    if (cursor === undefined) return 0;
    const after = decodeCursor(cursor);
    if (after === undefined) return "bad-cursor";
    const index = items.findIndex((item) => keyOf(item) === after);
    return index < 0 ? "bad-cursor" : index + 1;
  }

  /**
   * The items from `start` that fit `budget` encoded bytes, at most `max`. A
   * page stops before the item that would pass the bound; an item that cannot
   * fit even an empty page is named, with a cursor that continues after it.
   */
  #fit<T>(
    items: ReadonlyArray<T>,
    start: number,
    max: number,
    budget: number,
    keyOf: (item: T) => string,
  ):
    | { readonly status: "page"; readonly page: ScriptedWorkflowPage<T> }
    | ScriptedWorkflowItemTooLarge {
    const taken: T[] = [];
    // The brackets of the array around the items.
    let used = 2;
    for (let index = start; index < items.length && taken.length < max; index += 1) {
      const item = items[index];
      if (item === undefined) break;
      const bytes = scriptedWorkflowJsonBytes(item) + 1;
      if (used + bytes > budget) {
        if (taken.length > 0) break;
        const skip = index + 1 < items.length ? encodeCursor(keyOf(item)) : undefined;
        return {
          status: "item-too-large",
          item: keyOf(item),
          bytes,
          ...(skip === undefined ? {} : { skip }),
        };
      }
      used += bytes;
      taken.push(item);
    }
    const last = taken.at(-1);
    const more = start + taken.length < items.length;
    return {
      status: "page",
      page: {
        items: taken,
        ...(more && last !== undefined ? { next: encodeCursor(keyOf(last)) } : {}),
      },
    };
  }
}

// ---------------------------------------------------------------------------

/** Cursors are opaque to a client: the key of the last item it saw. */
function encodeCursor(after: string): string {
  return Buffer.from(JSON.stringify({ v: 1, after }), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "v" in parsed &&
      parsed.v === 1 &&
      "after" in parsed &&
      typeof parsed.after === "string"
    ) {
      return parsed.after;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function canonicalText(value: unknown): string {
  const canonical = canonicalizeScriptedWorkflowJson(value);
  // Every part came from a journaled payload, which is JSON data already.
  if (canonical.status !== "canonical") throw new Error("A settled value is not canonical JSON.");
  return canonical.text;
}

function digestOfJson(value: unknown): string {
  const canonical = canonicalizeScriptedWorkflowJson(value);
  return scriptedWorkflowDigest(canonical.status === "canonical" ? canonical.text : "");
}
