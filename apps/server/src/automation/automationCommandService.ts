import { randomUUID } from "node:crypto";
import { AGENT_ACCESS_ORIGIN } from "../clientPrincipal";
import {
  automationIsFollowUp,
  decodeAutomationCancelRunRequestId,
  decodeAutomationCommand,
  decodeAutomationFinishWaitId,
  decodeAutomationFinishWaitRecord,
  automationFileActivityWindowLimit,
  decodeAutomationThreadDefinition,
  decodeAutomationDefinition,
  type AutomationDefinition,
  type AutomationDefinitionDraft,
  deriveAutomationOccurrenceKey,
  type AutomationCommand,
  type AutomationCommandFailure,
  type AutomationCommandResult,
  type AutomationClientPrincipal,
  type AutomationThreadDefinition,
  type AutomationThreadDefinitionDraft,
  type AutomationFileSourceCheckpoint,
  type AutomationFinishWaitRecord,
  type AutomationId,
  type AutomationMode,
  type AutomationRunId,
  type AutomationThreadFinishedOccurrence,
  type AutomationThreadId,
  type AutomationTrigger,
  type AutomationWeeklyResolution,
  type EventActor,
  type UtcTimestamp,
} from "@octant/contracts";
import type { AutomationEventSourcePreparation } from "./automationEventSources";
import type { AutomationFileActivityPorts } from "./automationFileSourceActivity";
import { isDeepStrictEqual } from "node:util";
import { Schema } from "effect";
import {
  admittedDeviceAuthorityKind,
  AutomationPolicyRejected,
  automationFileSourceReviewedBy,
  buildAutomationWeeklyResolution,
  decideThreadFinishWaitArming,
  isAgentRunActiveStatus,
  isAutomationMutationAllowed,
  isAutomationRunLifecycleActive,
  resolveNextAutomationOccurrence,
  validateAutomationDefinition,
} from "@octant/domain";
import { routineFileSourceAwaitsReview } from "@octant/domain/routine-file-source-presentation";
import { eventActorForPrincipal } from "../principalEventActor";
import { AutomationEventStore, AutomationEventStoreError } from "./automationEventStore";
import type {
  AutomationFileSourcePreparation,
  AutomationFileSourceRearmPreparation,
} from "./automationFileSourceAuthority";
import type { AutomationProjection } from "./automationProjection";
import {
  automationRunIdForOccurrence,
  buildAutomationRunForOccurrence,
  deterministicAutomationUuid,
} from "./automationRunIdentity";
import type { VerifiedRemoteFinishWaitTarget } from "./automationThreadFinishRemote";

export interface AutomationCommandServiceOptions {
  readonly store: Pick<
    AutomationEventStore,
    | "appendDefinitionCreated"
    | "appendDefinitionUpdated"
    | "appendDefinitionLifecycleChanged"
    | "appendRunCreated"
    | "appendRunStatusChanged"
    | "appendRunCancellation"
    | "appendOccurrenceLedger"
    | "appendFileSourceWindowChanged"
  >;
  readonly projection: AutomationProjection;
  /** The identifier of the host that owns every definition this server holds. */
  readonly hostId: string;
  /** The listener's stable identity when definitions use a host-local id. */
  readonly remoteHostId?: () => string;
  readonly clock: () => string;
  /**
   * A finished run's delegated children can still be writing into a file
   * routine's input, and the activity scanner finds them only through the
   * runs the window retains. Without this port a clear refuses any retained
   * run that has a thread, since its children cannot be checked.
   */
  readonly workflowActivity?: AutomationFileActivityPorts["workflowActivity"];
  readonly readChildren?: AutomationFileActivityPorts["readChildren"];
  readonly uuid?: () => string;
  /** Checks whether a waited-on thread exists and belongs to the named Project/mode. */
  readonly isTargetThreadAvailable?: (input: {
    readonly mode: AutomationMode;
    readonly threadId: string;
    readonly projectId: string;
    readonly memberId?: string | undefined;
  }) => boolean;
  /** True when `candidateThreadId` is a delegated child run of `parentThreadId`. */
  readonly isChildThreadOf?: (parentThreadId: string, candidateThreadId: string) => boolean;
  /**
   * True when the thread coordinates and its Project keeps the named playbook.
   * Absent, a routine that names a playbook is refused.
   */
  readonly coordinatorKeepsPlaybook?: (
    threadId: string,
    projectId: string,
    name: string,
  ) => boolean;
}

/** Facts about a create that only the host can vouch for. */
export interface AutomationProvenance {
  /** The thread whose agent proposed the routine a person confirmed. */
  readonly originThreadId: AutomationThreadId;
}

/**
 * A thread a person or an agent picked for a routine to run in, which the
 * host found live in the routine's Project and mode before the command ran.
 * A command naming a `targetThreadId` is refused without one.
 */
export interface AutomationThreadTarget {
  readonly threadId: AutomationThreadId;
}

/**
 * The definition a routine placed in a thread is saved with: every run goes
 * to that thread, and a one-time routine there is a follow-up, which runs
 * late rather than never.
 */
function placedInThread(
  definition: AutomationThreadDefinitionDraft,
): AutomationThreadDefinitionDraft {
  return {
    ...definition,
    targetPolicy: "same-thread",
    ...(definition.trigger.kind === "once" || definition.trigger.kind === "thread-finished"
      ? { missedRunPolicy: "run-once" as const }
      : {}),
  };
}

export function workflowBindingMutationRefusal(
  projection: Pick<AutomationProjection, "getDefinition">,
  command: AutomationCommand,
): AutomationCommandFailure | undefined {
  const before = projection.getDefinition(command.automationId);
  const after =
    command.kind === "create-automation" || command.kind === "update-automation"
      ? command.definition
      : undefined;
  const binding = before?.workflow ?? after?.workflow;
  if (binding === undefined) return undefined;
  return failure("blocked", `Change triggers for ${binding.name} from Workflows.`, {
    automationId: command.automationId,
  });
}

interface DueState {
  readonly nextDueAt: UtcTimestamp | null;
  readonly nextDueResolution?: AutomationWeeklyResolution;
}

/**
 * Server-authoritative Automation command service. Every mutation revalidates
 * origin (recursion prohibition), the authenticated principal's host, the
 * expected aggregate version, and the full definition policy before any
 * journal side effect. Run-now and cancel-current-run are idempotent through
 * request-id-derived identities and cancellation tombstone receipts, so
 * retries after crash/reconnect return the original receipt instead of a
 * second side effect. Archive is the only terminal definition transition;
 * delete does not exist and history is preserved.
 */
type InternalAutomationCommandResult =
  | Exclude<AutomationCommandResult, { readonly automation: AutomationThreadDefinition }>
  | {
      readonly kind:
        | "automation-created"
        | "automation-updated"
        | "automation-paused"
        | "automation-resumed"
        | "automation-archived";
      readonly automation: AutomationDefinition;
    };

function isOrdinaryResult(
  result: InternalAutomationCommandResult,
): result is AutomationCommandResult {
  return !("automation" in result) || result.automation.targetPolicy !== "workflow-run";
}

export class AutomationCommandService {
  readonly #store: AutomationCommandServiceOptions["store"];
  readonly #projection: AutomationProjection;
  readonly #hostId: string;
  readonly #remoteHostId: () => string;
  readonly #clock: () => string;
  readonly #workflowActivity: AutomationFileActivityPorts["workflowActivity"];
  readonly #readChildren: AutomationCommandServiceOptions["readChildren"];
  readonly #uuid: () => string;
  readonly #isTargetThreadAvailable: AutomationCommandServiceOptions["isTargetThreadAvailable"];
  readonly #isChildThreadOf: AutomationCommandServiceOptions["isChildThreadOf"];
  readonly #coordinatorKeepsPlaybook: AutomationCommandServiceOptions["coordinatorKeepsPlaybook"];

  constructor(options: AutomationCommandServiceOptions) {
    this.#store = options.store;
    this.#projection = options.projection;
    this.#hostId = options.hostId;
    this.#remoteHostId = options.remoteHostId ?? (() => options.hostId);
    this.#clock = options.clock;
    this.#readChildren = options.readChildren;
    this.#workflowActivity = options.workflowActivity;
    this.#uuid = options.uuid ?? randomUUID;
    this.#isTargetThreadAvailable = options.isTargetThreadAvailable;
    this.#isChildThreadOf = options.isChildThreadOf;
    this.#coordinatorKeepsPlaybook = options.coordinatorKeepsPlaybook;
  }

  executeWorkflowBinding(
    input: AutomationCommand,
    workflow: { readonly definitionId: string; readonly projectId: string },
    source?: AutomationFileSourcePreparation | AutomationFileSourceRearmPreparation,
    eventSource?: AutomationEventSourcePreparation,
    remoteFinishTarget?: VerifiedRemoteFinishWaitTarget,
  ): InternalAutomationCommandResult {
    return this.#execute(
      input,
      undefined,
      source,
      eventSource,
      remoteFinishTarget,
      undefined,
      workflow,
    );
  }

  /**
   * `provenance` is what the host itself knows about a create, never part of
   * the wire command: a route body cannot claim a thread proposed its routine.
   */
  execute(
    input: AutomationCommand,
    provenance?: AutomationProvenance,
    source?: AutomationFileSourcePreparation | AutomationFileSourceRearmPreparation,
    eventSource?: AutomationEventSourcePreparation,
    remoteFinishTarget?: VerifiedRemoteFinishWaitTarget,
    threadTarget?: AutomationThreadTarget,
  ): AutomationCommandResult {
    const result = this.#execute(
      input,
      provenance,
      source,
      eventSource,
      remoteFinishTarget,
      threadTarget,
    );
    if (!isOrdinaryResult(result))
      throw new Error("A routine command returned a private workflow binding.");
    return result;
  }

  #execute(
    input: AutomationCommand,
    provenance?: AutomationProvenance,
    source?: AutomationFileSourcePreparation | AutomationFileSourceRearmPreparation,
    eventSource?: AutomationEventSourcePreparation,
    remoteFinishTarget?: VerifiedRemoteFinishWaitTarget,
    threadTarget?: AutomationThreadTarget,
    workflow?: { readonly definitionId: string; readonly projectId: string },
  ): InternalAutomationCommandResult {
    let command: AutomationCommand;
    try {
      command = decodeAutomationCommand(input);
    } catch {
      return failure("invalid", "Automation command failed strict validation.");
    }
    if (!isAutomationMutationAllowed(command.origin)) {
      return failure(
        "unauthorized",
        "Automation-origin actors cannot mutate Automation definitions or runs.",
        { automationId: command.automationId },
      );
    }
    const principalIssue = this.#checkPrincipalHost(command.principal);
    if (principalIssue !== undefined) return principalIssue;
    const bindingIssue = workflowBindingMutationRefusal(this.#projection, command);
    if (workflow === undefined) {
      if (bindingIssue !== undefined) return bindingIssue;
    } else {
      const existing = this.#projection.getDefinition(command.automationId);
      const draft =
        command.kind === "create-automation" || command.kind === "update-automation"
          ? command.definition
          : undefined;
      const belongs = (definition: AutomationDefinition | AutomationDefinitionDraft | undefined) =>
        definition?.targetPolicy === "workflow-run" &&
        String(definition.workflow.definitionId) === workflow.definitionId &&
        String(definition.projectId) === workflow.projectId;
      if (
        command.origin.kind !== "interactive" ||
        !actsAsHostPerson(command.principal) ||
        (command.kind !== "create-automation" && !belongs(existing)) ||
        (draft !== undefined && !belongs(draft))
      ) {
        return failure(
          "blocked",
          "Only the person who holds this workflow can change its triggers.",
        );
      }
    }
    // A body only names the thread; the host vouches for it, or nothing moves.
    if (
      (command.kind === "create-automation" || command.kind === "update-automation") &&
      (command.targetThreadId === undefined) !== (threadTarget === undefined)
    )
      return failure("invalid", "The host did not check the thread this automation would run in.", {
        automationId: command.automationId,
      });
    if (
      (command.kind === "create-automation" || command.kind === "update-automation") &&
      threadTarget !== undefined &&
      String(threadTarget.threadId) !== String(command.targetThreadId)
    )
      return failure("invalid", "The host did not check the thread this automation would run in.", {
        automationId: command.automationId,
      });
    if (
      (command.kind === "create-automation" || command.kind === "update-automation") &&
      command.definition.trigger.kind === "integration-event" &&
      !(
        workflow !== undefined &&
        command.kind === "update-automation" &&
        eventSource === undefined
      ) &&
      (!actsAsHostPerson(command.principal) ||
        provenance !== undefined ||
        eventSource === undefined ||
        !eventSource.current() ||
        !isDeepStrictEqual(eventSource.definition, command.definition))
    )
      return failure(
        "blocked",
        "Choose and verify a connected event source from a window on this host or a device you paired there.",
      );

    try {
      switch (command.kind) {
        case "rearm-file-automation":
          return this.#rearmFileSource(command, source?.kind === "rearm" ? source : undefined);
        case "change-file-automation-activity-window":
          return this.#changeFileActivityWindow(command);
        case "create-automation":
          return this.#create(
            threadTarget === undefined || command.definition.targetPolicy === "workflow-run"
              ? command
              : { ...command, definition: placedInThread(command.definition) },
            provenance ?? threadTarget?.threadId,
            source?.kind === "definition" ? source : undefined,
            eventSource,
            remoteFinishTarget,
          );
        case "update-automation":
          if (command.definition.targetPolicy === "workflow-run")
            return this.#updateWorkflow(
              command,
              eventSource,
              source?.kind === "definition" ? source : undefined,
            );
          return this.#update(
            threadTarget === undefined
              ? command
              : { ...command, definition: placedInThread(command.definition) },
            source?.kind === "definition" ? source : undefined,
            eventSource,
            threadTarget,
          );
        case "pause-automation":
          return this.#changeLifecycle(command, "paused", "automation-paused");
        case "resume-automation":
          return this.#changeLifecycle(command, "enabled", "automation-resumed");
        case "archive-automation":
          return this.#changeLifecycle(command, "archived", "automation-archived");
        case "run-now-automation":
          return this.#runNow(command);
        case "confirm-automation-run":
          return this.#confirmRun(command);
        case "cancel-current-automation-run":
          return this.#cancelCurrentRun(command);
        case "arm-finish-wait":
          return this.#armFinishWait(command, remoteFinishTarget);
        case "cancel-finish-wait":
          return this.#cancelFinishWait(command);
        case "run-missed-finish-wait":
          return this.#runMissedFinishWait(command);
      }
    } catch (error) {
      return mapCommandError(error, command.automationId);
    }
  }

  #checkPrincipalHost(principal: AutomationClientPrincipal): AutomationCommandFailure | undefined {
    if (principal.kind === "remote-device" && String(principal.hostId) !== this.#remoteHostId()) {
      return failure(
        "unauthorized",
        "Remote principals may only mutate Automations on their owning host.",
      );
    }
    return undefined;
  }

  #rearmFileSource(
    command: Extract<AutomationCommand, { readonly kind: "rearm-file-automation" }>,
    prepared: AutomationFileSourceRearmPreparation | undefined,
  ): InternalAutomationCommandResult {
    const definition = this.#projection.getDefinition(command.automationId);
    const gate = this.#gateDefinitionMutation(definition, command);
    if (gate !== undefined) return gate;
    if (definition === undefined || definition.trigger.kind !== "file-arrival")
      return failure(
        "unsupported",
        "Only an automation that starts when files change can be turned on again this way.",
      );
    const previous = this.#projection.getFileSource(command.automationId);
    if (
      (command.principal.kind === "remote-device" &&
        command.principal.admittedBy !== "host-person") ||
      prepared === undefined ||
      previous === undefined ||
      prepared.automationId !== command.automationId ||
      prepared.expectedVersion !== command.expectedVersion ||
      prepared.review.previousObservationRevision !== command.observationRevision ||
      prepared.review.previousSourceIdentity !== command.sourceIdentity ||
      prepared.review.previousBatchDigest !== command.batchDigest ||
      prepared.review.disposition !== command.disposition ||
      !automationFileSourceReviewedBy(prepared.review, command.principal) ||
      previous.observationRevision !== command.observationRevision ||
      previous.sourceIdentity !== command.sourceIdentity ||
      (previous.held?.digest ?? previous.baselineDigest) !== command.batchDigest ||
      !prepared.current()
    )
      return failure(
        "stale-version",
        "This review is out of date. Refresh, look at the files again, then turn the automation on.",
      );
    if (this.#projection.activeRun(command.automationId) !== undefined)
      return failure(
        "active-occurrence",
        "This automation is still running. Let the run finish or cancel it, then turn the automation on again.",
      );
    const now = this.#now();
    const {
      blockedReason: _blocked,
      blockedRunId: _blockedRun,
      nextDueResolution: _resolution,
      ...base
    } = definition;
    const updated = validateCommandDefinition(
      decodeAutomationDefinition({
        ...base,
        lifecycle: "enabled",
        nextDueAt: null,
        version: definition.version + 1,
        updatedAt: now,
        updatedBy: command.principal,
      }),
    );
    const rearmed = {
      kind: "file-source-rearmed" as const,
      automation: updated,
      previousLifecycle: definition.lifecycle,
      checkpoint: prepared.checkpoint,
      review: prepared.review,
      at: now,
    };
    if (command.disposition === "skip") {
      this.#store.appendOccurrenceLedger({
        ...personActor(command.principal),
        automationId: definition.id,
        expectedVersion: definition.version,
        events: [rearmed],
      });
      return {
        kind: "automation-resumed",
        automation: this.#projection.getDefinition(definition.id) ?? updated,
      };
    }
    const occurrence = {
      kind: "file-arrival" as const,
      automationId: definition.id,
      definitionRevision: definition.definitionRevision,
      source: {
        checkpoint: prepared.checkpoint,
        files: prepared.files,
        automaticStartOrdinal: 1,
        rearm: prepared.review,
      },
    };
    const run = buildAutomationRunForOccurrence({ definition: updated, occurrence, now });
    this.#store.appendRunCreated({ ...personActor(command.principal), run });
    this.#store.appendOccurrenceLedger({
      ...personActor(command.principal),
      automationId: definition.id,
      expectedVersion: definition.version,
      events: [rearmed, { kind: "occurrence-claimed", occurrence, runId: run.id, at: now }],
    });
    return { kind: "automation-run-accepted", run: this.#projection.getRun(run.id) ?? run };
  }

  /**
   * The person's raise or clear of a file routine's activity window, journaled
   * on the routine so replay rebuilds the same window. A clear forgets runs
   * that may still be writing into the input, so it is refused while any of
   * them, or the routine's current run, is active, and the source then needs
   * one fresh quiet observation before an arrival counts again.
   */
  #changeFileActivityWindow(
    command: Extract<
      AutomationCommand,
      { readonly kind: "change-file-automation-activity-window" }
    >,
  ): InternalAutomationCommandResult {
    const definition = this.#projection.getDefinition(command.automationId);
    const gate = this.#gateDefinitionMutation(definition, command);
    if (gate !== undefined) return gate;
    const current = definition as AutomationDefinition;
    const previous = this.#projection.getFileSource(current.id);
    if (current.trigger.kind !== "file-arrival" || previous === undefined)
      return failure("unsupported", "Only a file automation has an activity window.", {
        automationId: current.id,
      });
    const now = this.#now();
    const base = { ...previous, observationRevision: previous.observationRevision + 1 };
    let checkpoint: AutomationFileSourceCheckpoint;
    if (command.change.kind === "raise") {
      if (command.change.activityWindowLimit < automationFileActivityWindowLimit(previous))
        return failure(
          "invalid",
          "An activity window can be raised, not lowered; clear it instead.",
          { automationId: current.id },
        );
      checkpoint = { ...base, activityWindowLimit: command.change.activityWindowLimit };
    } else {
      const stillRunning =
        this.#projection.activeRun(current.id) !== undefined ||
        previous.activityWindow.some((runId) => {
          const run = this.#projection.getRun(runId as AutomationRunId);
          if (run === undefined || isAutomationRunLifecycleActive(run.lifecycle)) return true;
          if (
            run.definitionSnapshot.targetPolicy === "workflow-run" &&
            run.lifecycle === "completed"
          )
            return this.#workflowActivity?.(run) !== "quiet";
          if (run.threadId === undefined) return false;
          const children = this.#readChildren?.(String(run.threadId));
          return (
            children === undefined ||
            children.some((child) => isAgentRunActiveStatus(child.lifecycleStatus))
          );
        });
      if (stillRunning)
        return failure(
          "active-occurrence",
          "Finish or cancel this automation's runs before clearing its activity history.",
          { automationId: current.id },
        );
      const { reason: _reason, ...unreasoned } = base;
      checkpoint =
        previous.phase === "held"
          ? { ...base, activityWindow: [] }
          : {
              ...unreasoned,
              activityWindow: [],
              // Out of runs, it waits for the person's review, which a paused
              // automation would otherwise never reach: nothing scans it.
              // With runs left it arms, as after a pause: the next quiet scan
              // resumes watching, and a change seen meanwhile is held.
              ...(previous.automaticStarts >= current.trigger.automaticStartLimit
                ? { phase: "needs-rearm" as const, reason: "automatic-start-limit" as const }
                : { phase: "arming" as const, reason: "activity-unknown" as const }),
              observedAt: now,
            };
    }
    this.#store.appendFileSourceWindowChanged({
      ...personActor(command.principal),
      automationId: current.id,
      definitionRevision: current.definitionRevision,
      change: command.change.kind === "raise" ? "raised" : "cleared",
      checkpoint,
      expectedVersion: current.version,
      at: now,
    });
    return {
      kind: "automation-updated",
      automation: this.#projection.getDefinition(current.id) ?? current,
    };
  }

  #create(
    command: Extract<AutomationCommand, { readonly kind: "create-automation" }>,
    /** A proposal's thread, or a thread the host checked for the routine to run in. */
    origin: AutomationProvenance | AutomationThreadId | undefined,
    source: AutomationFileSourcePreparation | undefined,
    eventSource: AutomationEventSourcePreparation | undefined,
    remoteFinishTarget: VerifiedRemoteFinishWaitTarget | undefined,
  ): InternalAutomationCommandResult {
    if (String(command.definition.hostId) !== this.#hostId) {
      return failure("unauthorized", "Automation definitions are owned by exactly one host.", {
        automationId: command.automationId,
      });
    }
    if (command.expectedVersion !== 0) {
      return failure("stale-version", "Automation create requires expected version 0.", {
        automationId: command.automationId,
      });
    }
    // A proposal never sets up a file routine; a person may place one in a thread.
    const provenance = typeof origin === "object" ? origin : undefined;
    const originThreadIdOf =
      origin === undefined
        ? undefined
        : typeof origin === "object"
          ? origin.originThreadId
          : origin;
    if (
      command.definition.trigger.kind === "file-arrival" &&
      (provenance !== undefined || !this.#sourcePrepared(command, source))
    )
      return failure(
        "blocked",
        "Choose an available local Work input folder before saving this file automation.",
      );
    if (command.definition.targetPolicy === "same-thread" && originThreadIdOf === undefined)
      return failure("invalid", "Pick the thread this automation runs in.", {
        automationId: command.automationId,
      });
    const playbookRefusal = this.#playbookRefusal(command, originThreadIdOf);
    if (playbookRefusal !== undefined) return playbookRefusal;
    let initialFinishWait: AutomationFinishWaitRecord | undefined;
    if (command.definition.trigger.kind === "thread-finished") {
      if (!actsAsHostPerson(command.principal)) {
        return failure(
          "unauthorized",
          "Only you can set up a wait for another thread, from a window on this computer or a device you paired at Full access.",
          { automationId: command.automationId },
        );
      }
      const trigger = command.definition.trigger;
      const originThreadId = originThreadIdOf === undefined ? undefined : String(originThreadIdOf);
      const counts = this.#projection.countActiveFinishWaits(originThreadId);
      const targetAvailable = this.#finishWaitTargetAvailable(
        {
          mode: trigger.targetMode,
          threadId: String(trigger.targetThreadId),
          projectId: String(trigger.targetProjectId),
          ...(trigger.targetMemberId === undefined
            ? {}
            : { memberId: String(trigger.targetMemberId) }),
        },
        remoteFinishTarget,
      );
      const isChild =
        originThreadId !== undefined && this.#isChildThreadOf !== undefined
          ? this.#isChildThreadOf(originThreadId, String(trigger.targetThreadId))
          : false;
      const arming = decideThreadFinishWaitArming({
        ...(originThreadId === undefined ? {} : { originThreadId }),
        targetThreadId: String(trigger.targetThreadId),
        ...(trigger.targetMemberId === undefined
          ? {}
          : { targetMemberId: String(trigger.targetMemberId) }),
        isTargetChildOfOrigin: isChild,
        targetAvailable,
        activeWaitsForOriginThread: counts.thread,
        activeWaitsForHost: counts.host,
        armedAt: trigger.armedAt,
        expiresAt: trigger.expiresAt,
      });
      if (arming.kind === "refused") {
        return failure(
          arming.reason === "cross-host-unsupported" ? "unsupported" : "blocked",
          arming.message,
          { automationId: command.automationId },
        );
      }
      const now = this.#now();
      initialFinishWait = decodeAutomationFinishWaitRecord({
        waitId: decodeAutomationFinishWaitId(this.#uuid()),
        targetThreadId: trigger.targetThreadId,
        targetMode: trigger.targetMode,
        targetProjectId: trigger.targetProjectId,
        ...(trigger.targetMemberId === undefined ? {} : { targetMemberId: trigger.targetMemberId }),
        ...(trigger.targetMemberName === undefined
          ? {}
          : { targetMemberName: trigger.targetMemberName }),
        condition: trigger.condition,
        armedAt: trigger.armedAt,
        expiresAt: trigger.expiresAt,
        ...(trigger.baselineTurnId === undefined ? {} : { baselineTurnId: trigger.baselineTurnId }),
        ...(trigger.baselineTurnAt === undefined ? {} : { baselineTurnAt: trigger.baselineTurnAt }),
        ...(trigger.baselineDone === undefined ? {} : { baselineDone: trigger.baselineDone }),
        state: "armed",
        updatedAt: now,
        armedBy: command.principal,
      });
    }
    const now = this.#now();
    const paused = command.initialLifecycle === "paused";
    const definition = validateCommandDefinition(
      decodeAutomationDefinition({
        id: command.automationId,
        ...command.definition,
        lifecycle: paused ? "paused" : "enabled",
        definitionRevision: 1,
        ...(paused ? { nextDueAt: null } : this.#dueState(command.definition.trigger)),
        createdBy: command.principal,
        updatedBy: command.principal,
        ...(originThreadIdOf === undefined ? {} : { originThreadId: originThreadIdOf }),
        version: 1,
        createdAt: now,
        updatedAt: now,
      }),
    );
    this.#store.appendDefinitionCreated({
      ...personActor(command.principal),
      automation: definition,
      ...(eventSource?.checkpoint === undefined ? {} : { eventSource: eventSource.checkpoint }),
      ...(command.definition.trigger.kind === "file-arrival" && source !== undefined
        ? { fileSource: source.checkpoint }
        : {}),
      ...(initialFinishWait === undefined ? {} : { finishWait: initialFinishWait }),
    });
    return { kind: "automation-created", automation: definition };
  }

  /**
   * A routine names a playbook only while its thread coordinates and the
   * Project keeps the playbook, whichever way the routine was saved: the
   * thread's own form, a confirmed proposal, or Automation Center.
   */
  #playbookRefusal(
    command: Extract<
      AutomationCommand,
      { readonly kind: "create-automation" | "update-automation" }
    >,
    threadId: AutomationThreadId | undefined,
  ): AutomationCommandResult | undefined {
    const name = command.definition.playbookName;
    if (name === undefined) return undefined;
    if (
      threadId !== undefined &&
      this.#coordinatorKeepsPlaybook?.(
        String(threadId),
        String(command.definition.projectId),
        name,
      ) === true
    )
      return undefined;
    return failure(
      "invalid",
      "Only a coordinator thread whose Project keeps that playbook can run it from an automation.",
      { automationId: command.automationId },
    );
  }

  #update(
    command: Extract<AutomationCommand, { readonly kind: "update-automation" }>,
    source: AutomationFileSourcePreparation | undefined,
    eventSource: AutomationEventSourcePreparation | undefined,
    threadTarget: AutomationThreadTarget | undefined,
  ): AutomationCommandResult {
    const existing = this.#projection.getThreadDefinition(command.automationId);
    const gate = this.#gateDefinitionMutation(existing, command);
    if (gate !== undefined) return gate;
    const current = existing as AutomationThreadDefinition;
    if (command.rearmEvents === true && this.#projection.activeRun(current.id) !== undefined)
      return failure(
        "active-occurrence",
        "Finish or cancel the current run first, then review the source and turn the automation on again.",
        { automationId: current.id },
      );
    if (
      command.definition.trigger.kind === "file-arrival" &&
      !this.#sourcePrepared(command, source)
    )
      return failure(
        "blocked",
        "Choose an available local Work input folder before saving this file automation.",
      );
    if (String(command.definition.hostId) !== this.#hostId) {
      return failure("unauthorized", "Automation definitions cannot move between hosts.", {
        automationId: command.automationId,
      });
    }
    // A routine moves into a thread only to one the host checked; moving
    // out to new threads needs no thread, and keeps the old one as where the
    // routine came from.
    if (
      command.definition.targetPolicy === "same-thread" &&
      current.targetPolicy !== "same-thread" &&
      threadTarget === undefined
    ) {
      return failure("invalid", "Pick the thread this automation runs in.", {
        automationId: command.automationId,
      });
    }
    // A routine that stays in its thread keeps that thread only while it
    // stays in the thread's Project and mode: otherwise it would hold a thread
    // outside its own Project and pause on its next run. Moving it there
    // names a thread the host checked in the new Project.
    if (
      threadTarget === undefined &&
      current.targetPolicy === "same-thread" &&
      command.definition.targetPolicy === "same-thread" &&
      (String(command.definition.projectId) !== String(current.projectId) ||
        command.definition.mode !== current.mode)
    ) {
      return failure("invalid", "Pick the thread this automation runs in, in its new Project.", {
        automationId: command.automationId,
      });
    }
    // Checked when an edit names a playbook or moves the automation, not when
    // it keeps both: a playbook deleted later fails each run with its reason,
    // and must not also lock the automation against renaming or re-arming.
    const playbookRefusal =
      command.definition.playbookName === current.playbookName &&
      threadTarget === undefined &&
      String(command.definition.projectId) === String(current.projectId)
        ? undefined
        : this.#playbookRefusal(command, threadTarget?.threadId ?? current.originThreadId);
    if (playbookRefusal !== undefined) return playbookRefusal;
    // A follow-up runs once at its time; an edit that keeps a routine in its
    // thread neither makes a follow-up repeat nor makes a repeating routine
    // there run once. Moving it out and back is how its kind changes.
    if (
      threadTarget === undefined &&
      current.targetPolicy === "same-thread" &&
      command.definition.targetPolicy === "same-thread" &&
      automationIsFollowUp(current) !== automationIsFollowUp(command.definition)
    ) {
      return failure(
        "invalid",
        "A follow-up runs once. Set up an automation in the thread to repeat it.",
        { automationId: command.automationId },
      );
    }
    // A thread-finished wait is armed with host-verified target authority and
    // baseline facts at creation time; an edit cannot turn another routine into
    // one, strip its trigger, or mutate its watched target or baseline.
    if (
      command.definition.trigger.kind === "thread-finished" ||
      current.trigger.kind === "thread-finished"
    ) {
      if (!actsAsHostPerson(command.principal)) {
        return failure(
          "unauthorized",
          "Only you can change a wait for another thread, from a window on this computer or a device you paired at Full access.",
          { automationId: command.automationId },
        );
      }
      if (
        command.definition.trigger.kind !== "thread-finished" ||
        current.trigger.kind !== "thread-finished"
      ) {
        return failure(
          "invalid",
          "An automation's thread-finished trigger cannot be added or removed after it is created.",
          { automationId: command.automationId },
        );
      }
      if (!sameThreadFinishedTrigger(command.definition.trigger, current.trigger)) {
        return failure(
          "invalid",
          "A wait for another thread cannot be changed. Cancel it and set up a new one.",
          { automationId: command.automationId },
        );
      }
    }
    const now = this.#now();
    const lifecycle = current.lifecycle === "paused" ? "paused" : "enabled";
    const updated = validateAutomationDefinition(
      decodeAutomationThreadDefinition({
        id: current.id,
        ...command.definition,
        lifecycle,
        definitionRevision: current.definitionRevision + 1,
        ...(lifecycle === "enabled"
          ? this.#dueState(command.definition.trigger)
          : { nextDueAt: null }),
        createdBy: current.createdBy,
        updatedBy: command.principal,
        ...(threadTarget !== undefined
          ? { originThreadId: threadTarget.threadId }
          : current.originThreadId === undefined
            ? {}
            : { originThreadId: current.originThreadId }),
        version: current.version + 1,
        createdAt: current.createdAt,
        updatedAt: now,
      }),
    );
    const configuredSource = this.#editedFileSource(current.id, source, now);
    this.#store.appendDefinitionUpdated({
      ...personActor(command.principal),
      automation: updated,
      ...(eventSource?.checkpoint === undefined ? {} : { eventSource: eventSource.checkpoint }),
      ...(command.definition.trigger.kind === "file-arrival" && configuredSource !== undefined
        ? { fileSource: configuredSource }
        : {}),
      previousDefinitionRevision: current.definitionRevision,
      expectedVersion: current.version,
    });
    return { kind: "automation-updated", automation: updated };
  }

  #editedFileSource(
    id: AutomationId,
    source: AutomationFileSourcePreparation | undefined,
    now: UtcTimestamp,
  ) {
    const previousSource = this.#projection.getFileSource(id);
    let configuredSource = source?.checkpoint;
    if (previousSource !== undefined && source !== undefined) {
      const { reason: _sourceReason, held: _sourceHeld, ...unarmed } = previousSource;
      configuredSource = previousSource.baselineReady
        ? {
            ...previousSource,
            sourceIdentity: source.checkpoint.sourceIdentity,
            observationRevision: previousSource.observationRevision + 1,
            phase: "needs-rearm",
            reason:
              previousSource.reason === "activity-history-limit"
                ? "activity-history-limit"
                : "definition-changed",
            observedAt: now,
          }
        : {
            ...unarmed,
            sourceIdentity: source.checkpoint.sourceIdentity,
            observationRevision: previousSource.observationRevision + 1,
            phase: "arming",
            observedAt: now,
          };
    }
    return configuredSource;
  }

  #updateWorkflow(
    command: Extract<AutomationCommand, { readonly kind: "update-automation" }>,
    eventSource: AutomationEventSourcePreparation | undefined,
    source: AutomationFileSourcePreparation | undefined,
  ): InternalAutomationCommandResult {
    const current = this.#projection.getDefinition(command.automationId);
    const gate = this.#gateDefinitionMutation(current, command, true);
    if (gate !== undefined) return gate;
    if (
      current?.targetPolicy !== "workflow-run" ||
      command.definition.targetPolicy !== "workflow-run"
    ) {
      return failure("invalid", "The workflow trigger no longer exists.");
    }
    if (command.rearmEvents === true && this.#projection.activeRun(current.id) !== undefined)
      return failure(
        "active-occurrence",
        "Finish or cancel the current run first, then review the source and turn the automation on again.",
        { automationId: current.id },
      );
    // A generation change alone never resets a source. A person can separately
    // verify a changed folder or re-arm a held event source.
    if (
      source !== undefined &&
      (current.trigger.kind !== "file-arrival" || !this.#sourcePrepared(command, source))
    ) {
      return failure("blocked", "The file source changed during review.");
    }
    if (
      eventSource !== undefined &&
      (current.trigger.kind !== "integration-event" ||
        !eventSource.current() ||
        !isDeepStrictEqual(eventSource.definition, command.definition))
    ) {
      return failure("blocked", "The event source changed during review.");
    }
    const { blockedReason: _reason, blockedRunId: _run, ...before } = current;
    const automation = decodeAutomationDefinition({
      ...before,
      ...command.definition,
      trigger: eventSource?.definition.trigger ?? current.trigger,
      lifecycle: current.lifecycle === "archived" ? "enabled" : current.lifecycle,
      ...(current.lifecycle === "archived" ? this.#dueState(current.trigger) : {}),
      definitionRevision: current.definitionRevision,
      updatedAt: this.#now(),
      updatedBy: command.principal,
      version: current.version + 1,
    });
    const configuredSource = this.#editedFileSource(current.id, source, automation.updatedAt);
    this.#store.appendDefinitionUpdated({
      ...personActor(command.principal),
      automation,
      ...(configuredSource === undefined ? {} : { fileSource: configuredSource }),
      ...(eventSource?.checkpoint === undefined ? {} : { eventSource: eventSource.checkpoint }),
      previousDefinitionRevision: current.definitionRevision,
      expectedVersion: current.version,
    });
    return { kind: "automation-updated", automation };
  }

  #changeLifecycle(
    command: Extract<
      AutomationCommand,
      { readonly kind: "pause-automation" | "resume-automation" | "archive-automation" }
    >,
    lifecycle: "paused" | "enabled" | "archived",
    resultKind: "automation-paused" | "automation-resumed" | "automation-archived",
  ): InternalAutomationCommandResult {
    const existing = this.#projection.getDefinition(command.automationId);
    const allowArchived = lifecycle === "archived";
    const gate = this.#gateDefinitionMutation(existing, command, allowArchived);
    if (gate !== undefined) return gate;
    const current = existing as AutomationDefinition;
    const source = this.#projection.getFileSource(current.id);
    if (
      lifecycle === "enabled" &&
      current.trigger.kind === "file-arrival" &&
      (source === undefined ||
        source.phase === "held" ||
        source.phase === "needs-rearm" ||
        source.automaticStarts >= current.trigger.automaticStartLimit)
    )
      return failure("blocked", fileSourceResumeRefusal(source));
    if (current.lifecycle === lifecycle) {
      return { kind: resultKind, automation: current };
    }
    const {
      nextDueResolution: _resolution,
      blockedReason: _blocked,
      blockedRunId: _blockedRun,
      ...base
    } = current;
    const now = this.#now();
    const changed = validateCommandDefinition(
      decodeAutomationDefinition({
        ...base,
        lifecycle,
        ...(lifecycle === "enabled" ? this.#dueState(current.trigger) : { nextDueAt: null }),
        updatedBy: command.principal,
        version: current.version + 1,
        updatedAt: now,
      }),
    );
    this.#store.appendDefinitionLifecycleChanged({
      ...personActor(command.principal),
      automation: changed,
      previousLifecycle: current.lifecycle,
      expectedVersion: current.version,
    });
    // Archiving a follow-up cancels any held run that never launched a turn,
    // so an awaiting-confirmation follow-up does not stay pending forever.
    if (lifecycle === "archived" && current.targetPolicy === "same-thread") {
      const held = this.#projection.activeRun(current.id);
      if (
        held !== undefined &&
        held.lifecycle === "awaiting-confirmation" &&
        held.cancellationTombstone === undefined &&
        held.firstTurnAcceptance === undefined
      ) {
        this.#store.appendRunCancellation({
          ...personActor(command.principal),
          automationId: current.id,
          runId: held.id,
          previousLifecycle: held.lifecycle,
          tombstone: {
            requestId: decodeAutomationCancelRunRequestId(
              deterministicAutomationUuid(`automation-follow-up-archived:${String(held.id)}`),
            ),
            cancelledAt: now as UtcTimestamp,
          },
          expectedVersion: held.version,
          updatedAt: now as UtcTimestamp,
        });
      }
    }
    // Archiving a routine with an armed or missed finish wait cancels that wait.
    if (lifecycle === "archived") {
      const wait = this.#projection.getFinishWait(current.id);
      if (wait !== undefined && (wait.state === "armed" || wait.state === "missed")) {
        const afterArchive = this.#projection.getDefinition(current.id) ?? changed;
        this.#store.appendOccurrenceLedger({
          ...personActor(command.principal),
          automationId: current.id,
          expectedVersion: afterArchive.version,
          events: [
            {
              kind: "finish-wait-changed",
              definitionRevision: afterArchive.definitionRevision,
              wait: { ...wait, state: "cancelled", updatedAt: now },
              previousState: wait.state,
              at: now,
            },
          ],
        });
      }
    }
    return {
      kind: resultKind,
      automation: this.#projection.getDefinition(current.id) ?? changed,
    };
  }

  #runNow(
    command: Extract<AutomationCommand, { readonly kind: "run-now-automation" }>,
  ): AutomationCommandResult {
    const definition = this.#projection.getThreadDefinition(command.automationId);
    const gate = this.#gateDefinitionMutation(definition, command);
    if (gate !== undefined) return gate;
    const current = definition as AutomationDefinition;
    // A follow-up's one turn is its scheduled one; running it now would send
    // a second turn into the person's thread. An in-thread routine recurs,
    // so running it now is one more of its turns, through the same checks.
    if (automationIsFollowUp(current)) {
      return failure("unsupported", "A follow-up runs only at its time.", {
        automationId: current.id,
      });
    }

    const retry =
      command.retryRunId === undefined ? undefined : this.#projection.getRun(command.retryRunId);
    if (
      command.retryRunId !== undefined &&
      (retry === undefined ||
        String(retry.automationId) !== String(current.id) ||
        !["failed", "interrupted", "cancelled"].includes(retry.lifecycle) ||
        retry.definitionSnapshot.definitionRevision !== current.definitionRevision)
    )
      return failure(
        "blocked",
        "Retry requires a stopped run of this unchanged automation. Review its history or use Run now.",
        { automationId: current.id },
      );

    const occurrence = {
      kind: "manual",
      automationId: current.id,
      definitionRevision: current.definitionRevision,
      runNowRequestId: command.runNowRequestId,
      ...(retry === undefined
        ? {}
        : {
            retryOfRunId: retry.id,
            ...(retry.occurrence.kind === "file-arrival"
              ? { fileSource: retry.occurrence.source }
              : retry.occurrence.kind === "manual" && retry.occurrence.fileSource !== undefined
                ? { fileSource: retry.occurrence.fileSource }
                : {}),
            ...(retry.occurrence.kind === "integration-event"
              ? { eventSource: retry.occurrence.source }
              : retry.occurrence.kind === "manual" && retry.occurrence.eventSource !== undefined
                ? { eventSource: retry.occurrence.eventSource }
                : {}),
          }),
    } as const;
    const occurrenceKey = deriveAutomationOccurrenceKey(occurrence as never);
    const runId = automationRunIdForOccurrence(occurrenceKey);

    // Idempotency receipt: the run id is derived from the occurrence key, so
    // the same request id always names the same run.
    const existingRun = this.#projection.getRun(runId);
    if (existingRun !== undefined) {
      if (
        existingRun.occurrence.kind !== "manual" ||
        String(existingRun.occurrence.retryOfRunId ?? "") !== String(retry?.id ?? "")
      )
        return failure("invalid", "This request already names a different run input.", {
          automationId: current.id,
        });
      return { kind: "automation-run-accepted", run: existingRun };
    }
    const active = this.#projection.activeRun(current.id);
    if (active !== undefined) {
      return {
        kind: "automation-run-active-conflict",
        automationId: current.id,
        runId: active.id,
        lifecycle: active.lifecycle,
      };
    }

    const run = buildAutomationRunForOccurrence({
      definition: current,
      occurrence: occurrence as never,
      now: this.#now(),
    });
    try {
      this.#store.appendRunCreated({ ...personActor(command.principal), run });
    } catch (error) {
      // A crash between append and reply can race the retry; the journal is
      // authoritative, so a conflict resolves to the committed receipt.
      if (error instanceof AutomationEventStoreError && error.category === "conflict") {
        const committed = this.#projection.getRun(runId);
        if (committed !== undefined) {
          return { kind: "automation-run-accepted", run: committed };
        }
      }
      throw error;
    }
    return { kind: "automation-run-accepted", run };
  }

  /**
   * Explicitly confirms a run that paused in `awaiting-confirmation` (for
   * example, a routine targeting a personal sign-in that does not permit
   * unattended runs). Moves it to `dispatching` with the person's actor so the
   * dispatcher can launch its first turn under the confirming window.
   */
  #confirmRun(
    command: Extract<AutomationCommand, { readonly kind: "confirm-automation-run" }>,
  ): AutomationCommandResult {
    const run = this.#projection.getRun(command.runId);
    if (run === undefined || String(run.automationId) !== String(command.automationId)) {
      return failure("not-found", "Automation run does not exist for this Automation.", {
        automationId: command.automationId,
        runId: command.runId,
      });
    }
    const definition = this.#projection.getThreadDefinition(command.automationId);
    const gate = this.#gateDefinitionMutation(definition, command);
    if (gate !== undefined) return gate;
    if (command.expectedRunVersion !== run.version) {
      return failure("stale-version", "Automation run expected version is stale.", {
        automationId: command.automationId,
        runId: run.id,
      });
    }
    if (run.lifecycle !== "awaiting-confirmation") {
      return failure("invalid", "Only a run waiting for confirmation can be confirmed.", {
        automationId: command.automationId,
        runId: run.id,
      });
    }
    if (run.cancellationTombstone !== undefined || run.firstTurnAcceptance !== undefined) {
      return failure("terminal", "Automation run can no longer be confirmed.", {
        automationId: command.automationId,
        runId: run.id,
      });
    }
    const now = this.#now();
    this.#store.appendRunStatusChanged({
      ...personActor(command.principal),
      automationId: command.automationId,
      runId: run.id,
      previousLifecycle: run.lifecycle,
      lifecycle: "dispatching",
      version: run.version + 1,
      expectedVersion: run.version,
      updatedAt: now,
    });
    const confirmed = this.#projection.getRun(run.id);
    if (confirmed === undefined) {
      return failure("invalid", "Confirmed Automation run is missing from the projection.", {
        automationId: command.automationId,
        runId: run.id,
      });
    }
    return { kind: "automation-run-confirmed", run: confirmed };
  }

  #cancelCurrentRun(
    command: Extract<AutomationCommand, { readonly kind: "cancel-current-automation-run" }>,
  ): AutomationCommandResult {
    const run = this.#projection.getRun(command.runId);
    if (run === undefined || String(run.automationId) !== String(command.automationId)) {
      return failure("not-found", "Automation run does not exist for this Automation.", {
        automationId: command.automationId,
        runId: command.runId,
      });
    }
    // Idempotency receipt: the tombstone names the request that cancelled it.
    if (run.cancellationTombstone?.requestId === command.cancelRunRequestId) {
      return { kind: "automation-run-cancelled", run };
    }
    const definition = this.#projection.getDefinition(command.automationId);
    const gate = this.#gateDefinitionMutation(definition, command, true);
    if (gate !== undefined) return gate;
    if (command.expectedRunVersion !== run.version) {
      return failure("stale-version", "Automation run expected version is stale.", {
        automationId: command.automationId,
        runId: run.id,
      });
    }
    if (!isAutomationRunLifecycleActive(run.lifecycle)) {
      return failure("terminal", "Automation run is already terminal.", {
        automationId: command.automationId,
        runId: run.id,
      });
    }
    if (run.firstTurnAcceptance !== undefined) {
      return failure(
        "unsupported",
        "Accepted first turns cancel through the thread interrupt path.",
        { automationId: command.automationId, runId: run.id },
      );
    }
    const now = this.#now();
    this.#store.appendRunCancellation({
      ...personActor(command.principal),
      automationId: command.automationId,
      runId: run.id,
      previousLifecycle: run.lifecycle,
      tombstone: { requestId: command.cancelRunRequestId, cancelledAt: now },
      expectedVersion: run.version,
      updatedAt: now,
    });
    const cancelled = this.#projection.getRun(run.id);
    if (cancelled === undefined) {
      return failure("invalid", "Cancelled Automation run is missing from the projection.", {
        automationId: command.automationId,
        runId: run.id,
      });
    }
    return { kind: "automation-run-cancelled", run: cancelled };
  }

  #armFinishWait(
    command: Extract<AutomationCommand, { readonly kind: "arm-finish-wait" }>,
    remoteFinishTarget: VerifiedRemoteFinishWaitTarget | undefined,
  ): InternalAutomationCommandResult {
    if (!actsAsHostPerson(command.principal)) {
      return failure(
        "unauthorized",
        "Only you can set up a wait for another thread, from a window on this computer or a device you paired at Full access.",
        { automationId: command.automationId },
      );
    }
    const definition = this.#projection.getDefinition(command.automationId);
    const gate = this.#gateDefinitionMutation(definition, command);
    if (gate !== undefined) return gate;
    const current = definition as AutomationDefinition;
    if (
      current.targetPolicy === "same-thread" ||
      (current.trigger.kind === "thread-finished" && current.targetPolicy !== "workflow-run")
    ) {
      return failure(
        "unsupported",
        "Attach a one-shot finish wait to an existing scheduled, file, or event automation.",
        { automationId: current.id },
      );
    }
    const existingWait = this.#projection.getFinishWait(current.id);
    if (existingWait !== undefined && existingWait.state === "armed") {
      return failure("active-occurrence", "This automation already waits for another thread.", {
        automationId: current.id,
      });
    }
    const originThreadId =
      current.originThreadId === undefined ? undefined : String(current.originThreadId);
    const counts = this.#projection.countActiveFinishWaits(originThreadId);
    const targetAvailable = this.#finishWaitTargetAvailable(
      {
        mode: command.wait.targetMode,
        threadId: String(command.wait.targetThreadId),
        projectId: String(command.wait.targetProjectId),
        ...(command.wait.targetMemberId === undefined
          ? {}
          : { memberId: String(command.wait.targetMemberId) }),
      },
      remoteFinishTarget,
    );
    const isChild =
      originThreadId !== undefined && this.#isChildThreadOf !== undefined
        ? this.#isChildThreadOf(originThreadId, String(command.wait.targetThreadId))
        : false;
    const arming = decideThreadFinishWaitArming({
      ...(originThreadId === undefined ? {} : { originThreadId }),
      targetThreadId: String(command.wait.targetThreadId),
      ...(command.wait.targetMemberId === undefined
        ? {}
        : { targetMemberId: String(command.wait.targetMemberId) }),
      isTargetChildOfOrigin: isChild,
      targetAvailable,
      activeWaitsForOriginThread: counts.thread,
      activeWaitsForHost: counts.host,
      armedAt: command.wait.armedAt,
      expiresAt: command.wait.expiresAt,
    });
    if (arming.kind === "refused") {
      return failure(
        arming.reason === "cross-host-unsupported" ? "unsupported" : "blocked",
        arming.message,
        { automationId: current.id },
      );
    }
    const now = this.#now();
    const record = decodeAutomationFinishWaitRecord({
      ...command.wait,
      state: "armed",
      updatedAt: now,
      armedBy: command.principal,
    });
    this.#store.appendOccurrenceLedger({
      ...personActor(command.principal),
      automationId: current.id,
      expectedVersion: current.version,
      events: [
        {
          kind: "finish-wait-changed",
          definitionRevision: current.definitionRevision,
          wait: record,
          ...(existingWait === undefined ? {} : { previousState: existingWait.state }),
          at: now,
        },
      ],
    });
    return {
      kind: "automation-updated",
      automation: this.#projection.getDefinition(current.id) ?? current,
    };
  }

  #finishWaitTargetAvailable(
    target: {
      readonly mode: AutomationMode;
      readonly threadId: string;
      readonly projectId: string;
      readonly memberId?: string | undefined;
    },
    verifiedRemote: VerifiedRemoteFinishWaitTarget | undefined,
  ): boolean {
    if (target.memberId !== undefined) {
      if (
        verifiedRemote !== undefined &&
        verifiedRemote.memberId === target.memberId &&
        verifiedRemote.projectId === target.projectId &&
        verifiedRemote.threadId === target.threadId
      ) {
        return true;
      }
      return this.#isTargetThreadAvailable?.(target) === true;
    }
    return this.#isTargetThreadAvailable === undefined
      ? true
      : this.#isTargetThreadAvailable(target);
  }

  #cancelFinishWait(
    command: Extract<AutomationCommand, { readonly kind: "cancel-finish-wait" }>,
  ): InternalAutomationCommandResult {
    if (!actsAsHostPerson(command.principal)) {
      return failure(
        "unauthorized",
        "Only you can cancel a wait for another thread, from a window on this computer or a device you paired at Full access.",
        { automationId: command.automationId },
      );
    }
    const definition = this.#projection.getDefinition(command.automationId);
    const gate = this.#gateDefinitionMutation(definition, command);
    if (gate !== undefined) return gate;
    const current = definition as AutomationDefinition;
    const wait = this.#projection.getFinishWait(current.id);
    if (wait === undefined || String(wait.waitId) !== String(command.waitId)) {
      return failure("not-found", "That finish wait does not exist on this automation.", {
        automationId: current.id,
      });
    }
    if (wait.state !== "armed" && wait.state !== "missed") {
      return failure("terminal", "That finish wait is no longer active.", {
        automationId: current.id,
      });
    }
    const now = this.#now();
    this.#store.appendOccurrenceLedger({
      ...personActor(command.principal),
      automationId: current.id,
      expectedVersion: current.version,
      events: [
        {
          kind: "finish-wait-changed",
          definitionRevision: current.definitionRevision,
          wait: { ...wait, state: "cancelled", updatedAt: now },
          previousState: wait.state,
          at: now,
        },
      ],
    });
    return {
      kind: "automation-updated",
      automation: this.#projection.getDefinition(current.id) ?? current,
    };
  }

  #runMissedFinishWait(
    command: Extract<AutomationCommand, { readonly kind: "run-missed-finish-wait" }>,
  ): AutomationCommandResult {
    if (!actsAsHostPerson(command.principal)) {
      return failure(
        "unauthorized",
        "Only you can run a missed wait now, from a window on this computer or a device you paired at Full access.",
        { automationId: command.automationId },
      );
    }
    const definition = this.#projection.getDefinition(command.automationId);
    const gate = this.#gateDefinitionMutation(definition, command);
    if (gate !== undefined) return gate;
    const current = definition as AutomationDefinition;
    const wait = this.#projection.getFinishWait(current.id);
    if (
      wait === undefined ||
      String(wait.waitId) !== String(command.waitId) ||
      wait.state !== "missed" ||
      wait.attestedTurnId === undefined ||
      wait.finishedAt === undefined
    ) {
      return failure("invalid", "Only a missed finish wait can be run now.", {
        automationId: current.id,
      });
    }
    const occurrence: AutomationThreadFinishedOccurrence = {
      kind: "thread-finished",
      automationId: current.id,
      definitionRevision: current.definitionRevision,
      targetThreadId: wait.targetThreadId,
      ...(wait.targetMemberId === undefined
        ? {}
        : { targetMemberId: wait.targetMemberId, targetProjectId: wait.targetProjectId }),
      attestedTurnId: wait.attestedTurnId,
      finishedAt: wait.finishedAt,
      waitId: wait.waitId,
      armedBy: command.principal,
    };
    const occurrenceKey = deriveAutomationOccurrenceKey(occurrence);
    const runId = automationRunIdForOccurrence(occurrenceKey);
    const existingRun = this.#projection.getRun(runId);
    if (existingRun !== undefined) {
      return { kind: "automation-run-accepted", run: existingRun };
    }
    const active = this.#projection.activeRun(current.id);
    if (active !== undefined) {
      return {
        kind: "automation-run-active-conflict",
        automationId: current.id,
        runId: active.id,
        lifecycle: active.lifecycle,
      };
    }
    const now = this.#now();
    const run = buildAutomationRunForOccurrence({ definition: current, occurrence, now });
    this.#store.appendRunCreated({ ...personActor(command.principal), run });
    this.#store.appendOccurrenceLedger({
      ...personActor(command.principal),
      automationId: current.id,
      expectedVersion: current.version,
      events: [
        {
          kind: "finish-wait-changed",
          definitionRevision: current.definitionRevision,
          wait: { ...wait, state: "fired", runId: run.id, updatedAt: now },
          previousState: "missed",
          at: now,
        },
        { kind: "occurrence-claimed", occurrence, runId: run.id, at: now },
      ],
    });
    return { kind: "automation-run-accepted", run: this.#projection.getRun(run.id) ?? run };
  }

  /** Shared existence/host/terminal/version gates for definition mutations. */
  #gateDefinitionMutation(
    definition: AutomationDefinition | undefined,
    command: AutomationCommand,
    allowArchived = false,
  ): AutomationCommandFailure | undefined {
    if (definition === undefined) {
      return failure("not-found", "Automation definition does not exist.", {
        automationId: command.automationId,
      });
    }
    if (String(definition.hostId) !== this.#hostId) {
      return failure("unauthorized", "Automation definitions are owned by exactly one host.", {
        automationId: command.automationId,
      });
    }
    if (!allowArchived && definition.lifecycle === "archived") {
      return failure("terminal", "Archived Automations preserve history and reject mutation.", {
        automationId: command.automationId,
      });
    }
    if (command.expectedVersion !== definition.version) {
      return failure("stale-version", "Automation definition expected version is stale.", {
        automationId: command.automationId,
      });
    }
    return undefined;
  }

  #sourcePrepared(
    command: Extract<
      AutomationCommand,
      { readonly kind: "create-automation" | "update-automation" }
    >,
    source: AutomationFileSourcePreparation | undefined,
  ): boolean {
    return (
      actsAsHostPerson(command.principal) &&
      source !== undefined &&
      source.automationId === command.automationId &&
      source.expectedVersion === command.expectedVersion &&
      isDeepStrictEqual(source.definition, command.definition) &&
      source.current()
    );
  }

  #dueState(trigger: AutomationTrigger): DueState {
    if (
      trigger.kind === "file-arrival" ||
      trigger.kind === "integration-event" ||
      trigger.kind === "thread-finished"
    )
      return { nextDueAt: null };
    if (trigger.kind === "once") return { nextDueAt: trigger.scheduledAt };
    const now = this.#now();
    const nextDueAt = resolveNextAutomationOccurrence({ trigger, after: now, inclusive: true });
    if (nextDueAt === undefined) {
      throw new AutomationPolicyRejected(
        "invalid-trigger",
        "Automation trigger has no resolvable next occurrence.",
      );
    }
    if (trigger.kind === "interval") return { nextDueAt };
    return {
      nextDueAt,
      nextDueResolution: buildAutomationWeeklyResolution({ trigger, scheduledAt: nextDueAt }),
    };
  }

  #now(): UtcTimestamp {
    return this.#clock() as UtcTimestamp;
  }
}

function failure(
  reason: AutomationCommandFailure["reason"],
  message: string,
  ids: { readonly automationId?: AutomationId; readonly runId?: AutomationRunId } = {},
): AutomationCommandFailure {
  return {
    kind: "automation-command-failed",
    reason,
    message,
    ...(ids.automationId === undefined ? {} : { automationId: ids.automationId }),
    ...(ids.runId === undefined ? {} : { runId: ids.runId }),
  } as AutomationCommandFailure;
}

function mapCommandError(error: unknown, automationId: AutomationId): AutomationCommandResult {
  if (error instanceof AutomationPolicyRejected) {
    return failure(
      error.code === "unsupported-mode"
        ? "unsupported"
        : error.code === "automation-recursion"
          ? "unauthorized"
          : "invalid",
      error.message,
      { automationId },
    );
  }
  if (error instanceof AutomationEventStoreError) {
    if (error.category === "conflict") {
      return failure("stale-version", error.message, { automationId });
    }
    return failure("invalid", error.message, { automationId });
  }
  // Strict schema decoding failures surface as invalid commands rather than
  // crashing the route; anything else is a real defect and propagates.
  if (isSchemaParseError(error)) {
    return failure("invalid", "Automation command produced an invalid aggregate.", {
      automationId,
    });
  }
  throw error;
}

function isSchemaParseError(error: unknown): boolean {
  return Schema.isSchemaError(error);
}

/**
 * Why Resume cannot turn this file automation on, naming the choice that can:
 * its page offers the review only for an input the host takes one of.
 */
function fileSourceResumeRefusal(source: AutomationFileSourceCheckpoint | undefined): string {
  if (source !== undefined && routineFileSourceAwaitsReview(source))
    return "This automation waits for your review. Under File input, choose Review and turn on again.";
  if (
    source === undefined ||
    source.reason === "source-changed" ||
    source.reason === "authority-changed"
  )
    return "The input folder or its access changed. Edit and save this automation, then turn it on again.";
  return "Octant has to check the input folder again first. Under Activity history, choose Clear history, then Resume.";
}

/**
 * Whether a command comes from the host's own person: a window, or a device
 * that person paired. File and event setup is theirs alone (maintainer
 * decision, 2026-11-13).
 */
function actsAsHostPerson(principal: AutomationClientPrincipal): boolean {
  return (
    principal.kind === "local-window" ||
    (admittedDeviceAuthorityKind(principal) === "person-paired-device" &&
      principal.origin !== AGENT_ACCESS_ORIGIN)
  );
}

/**
 * Who a person's command is journaled as. A command carries the principal the
 * route authenticated, never one the request supplied, so a paired device's
 * routine names the device. A local window leaves the store's own actor.
 */
function validateCommandDefinition(definition: AutomationDefinition): AutomationDefinition {
  return definition.targetPolicy === "workflow-run"
    ? definition
    : validateAutomationDefinition(definition);
}

function personActor(principal: AutomationClientPrincipal): { readonly actor?: EventActor } {
  return principal.kind === "remote-device" ? { actor: eventActorForPrincipal(principal) } : {};
}

function sameThreadFinishedTrigger(
  left: Extract<AutomationThreadDefinition["trigger"], { readonly kind: "thread-finished" }>,
  right: Extract<AutomationThreadDefinition["trigger"], { readonly kind: "thread-finished" }>,
): boolean {
  return (
    String(left.targetThreadId) === String(right.targetThreadId) &&
    left.targetMode === right.targetMode &&
    String(left.targetProjectId) === String(right.targetProjectId) &&
    (left.targetMemberId === undefined) === (right.targetMemberId === undefined) &&
    (left.targetMemberId === undefined ||
      String(left.targetMemberId) === String(right.targetMemberId)) &&
    left.targetMemberName === right.targetMemberName &&
    left.condition === right.condition &&
    left.armedAt === right.armedAt &&
    left.expiresAt === right.expiresAt &&
    left.baselineTurnId === right.baselineTurnId &&
    left.baselineTurnAt === right.baselineTurnAt &&
    left.baselineDone === right.baselineDone
  );
}
