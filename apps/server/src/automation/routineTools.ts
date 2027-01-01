import { THREAD_REFUSAL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  automationIsFollowUp,
  automationRunsInThread,
  AUTOMATION_WEBHOOK_INTEGRATION_ID,
  decodeAutomationCommand,
  decodeAutomationId,
  decodeAutomationRunReportedResult,
  decodeAutomationThreadId,
  decodeProjectId,
  MAX_AUTOMATION_DISPLAY_NAME_LENGTH,
  MAX_AUTOMATION_RUN_RESULT_SUMMARY_BYTES,
  MAX_AUTOMATION_TASK_PROMPT_LENGTH,
  MAX_CODE_OPERATION_SUMMARY_BYTES,
  MAX_THREAD_WAKEUP_PROMPT_CHARACTERS,
  ROUTINES_TOOL_NAME,
  type AutomationCommand,
  type AutomationCommandResult,
  type AutomationDefinition,
  type AutomationThreadDefinition,
  type AutomationId,
  type AutomationEventSourceChoice,
  type AutomationIntegrationEventTrigger,
  type AutomationRun,
  type AutomationRunReference,
  type AutomationRunReportedResult,
  type AutomationThreadId,
  type HostId,
  type ThreadRoute,
  type ProviderExecutionPolicy,
  type ProviderToolDefinition,
  type WindowId,
  type FolderThreadAccess,
} from "@octant/contracts";
import {
  decideRoutineChangeRequest,
  decideRoutineRunResultReport,
  intervalCadence,
  isRoutineVisibleToTurn,
  routineRunLevels,
  routineRunLevelName,
  routineRunsAboveCaller,
  routineScheduleLabel,
  triggerWithoutWebhookEndpoint,
  folderThreadAccessOfPosture,
  type RoutineAgentTurn,
  type RoutineRunLevel,
} from "@octant/domain";
import type {
  ExternalContentIngestionResult,
  RecordExternalContentIngestionInput,
} from "../context/externalContentIngestionStore";
import { withToolFamilyHelp, type AppManagedToolSet } from "../providers/appManagedToolSet";
import { taintAppManagedToolResults } from "../providers/appManagedToolTaint";
import type { AutomationEventSourcePreparation } from "./automationEventSources";
import { AutomationEventStoreError, type AutomationEventStore } from "./automationEventStore";
import type { AutomationFileSourcePreparation } from "./automationFileSourceAuthority";
import type { AutomationProjection } from "./automationProjection";
import type { SchedulePullRequestMerge } from "../wakeups/pullRequestMergeTool";
import {
  agentEventSourceListing,
  cardLine,
  readAgentEventFilters,
  resolveAgentEventTrigger,
  type AgentEventSourceListing,
  type AgentEventTrigger,
  type AgentEventTriggerRequest,
} from "./agentEventTriggers";
import { EVENT_SOURCE_TURN_REFUSAL, type EventSourceTurn } from "./eventSourceTurn";
import type { RoutineProposalService } from "./routineProposalService";
import {
  readWebhookRoutineInputs,
  webhookRoutineInputProperties,
  webhookRoutineKeysChange,
  webhookRoutineKeysRefusal,
} from "./webhookRoutineInputs";

const LIST_LIMIT = 50;
const RECENT_RUNS = 10;
const MAX_REASON_LENGTH = 500;
/** A run's version moves while it runs; a report retries a racing append this many times. */
const REPORT_ATTEMPTS = 3;

function routineToolDefinition(work: boolean): ProviderToolDefinition {
  return {
    name: ROUTINES_TOOL_NAME,
    description: [
      "Inspect and manage Project routines and runs, or report a result.",
      ...(work ? ["watch-merge resumes this thread once after a PR merges."] : []),
      "Use help for operations or octant_propose_routine for creation.",
    ].join(" "),
    inputSchema: {
      type: "object",
      properties: {
        operation: {
          type: "string",
          enum: [
            "help",
            "list",
            "get",
            "sources",
            "pause",
            "resume",
            "update",
            "archive",
            "delete",
            "run-now",
            "report-result",
            ...(work ? ["watch-merge"] : []),
          ],
        },
        ...(work
          ? {
              repository: { type: "string", description: "owner/name, for watch-merge." },
              number: { type: "integer", minimum: 1 },
              base: { type: "string", description: "Required merge branch." },
            }
          : {}),
        source: { type: "string" },
        filters: { type: "object", additionalProperties: { type: "string" } },
        routineId: { type: "string" },
        name: { type: "string" },
        prompt: { type: "string" },
        enabled: { type: "boolean" },
        everyMinutes: { type: "integer", minimum: 1, maximum: 43_200 },
        inThread: { type: "boolean" },
        ...webhookRoutineInputProperties(true),
        reason: { type: "string", maxLength: MAX_REASON_LENGTH },
        outcome: {
          type: "string",
          enum: ["succeeded", "nothing-to-do", "needs-attention", "failed"],
        },
        summary: { type: "string", maxLength: MAX_AUTOMATION_RUN_RESULT_SUMMARY_BYTES },
      },
      required: ["operation"],
      additionalProperties: false,
    },
  };
}
export const routinesDefinition = routineToolDefinition(false);
export const workRoutinesDefinition = routineToolDefinition(true);

const HELP = [
  "list: this Project's routines of this thread's kind, each with its schedule, state, latest run, and whether it is this thread's own (proposedHere, startedThisThread, runningThisTurn).",
  "get { routineId }: one routine's prompt, schedule, and its most recent runs, with any result a run reported.",
  "pause / archive { routineId, reason? }: pause or archive this thread's own routine (one proposed here or whose run started this thread). Refused in Plan and in host-started routine runs; no card outside Strict; under Strict it waits for the person's card at every level.",
  "resume / delete { routineId, reason? }: resume or archive any routine of this Project and thread kind. Refused in Plan and in host-started routine runs; no card outside Strict; under Strict asks below Full access.",
  "update { routineId, name?, prompt?, enabled?, everyMinutes?, inThread?, webhookConditions?, webhookFoldSeconds?, webhookFoldBy?, webhookMaxAgeMinutes?, webhookReplayKey? }: update only the given fields of a routine. inThread true makes each run a turn in this thread (a one-time routine becomes a follow-up here); false gives it a new thread per run. The webhook fields apply to a webhook routine: webhookConditions replaces every condition ([] clears them), null clears another; the person allows it on a card at every level. Refused in Plan and host-started runs; the rest: no card outside Strict; under Strict asks below Full access.",
  "sources: the event sources an agent may set, each with its id and the fields its filters take.",
  "update { routineId, source?, filters? }: change an event routine's trigger (filters replace the whole set; values checked by the source); its source starts over (refused while a run is active): events that wait are skipped, its allowance restored, and the next check starts nothing. A paused routine stays paused until it is resumed. The person allows it on a card at every level.",
  "run-now { routineId }: trigger a routine to run immediately, returning its started run/thread info. Refused in Plan and host-started runs; no card outside Strict; under Strict asks below Full access.",
  `report-result { outcome, summary }: only in a turn a routine's run started. Records how the run went (succeeded, nothing-to-do, needs-attention, failed) with a summary of at most ${MAX_AUTOMATION_RUN_RESULT_SUMMARY_BYTES} bytes.`,
].join("\n");

export type RoutineManagementOperations = Omit<RoutineManagementPort, "askConfirm">;

export interface RoutineManagementServiceDeps {
  readonly historyAvailable: () => boolean;
  readonly getDefinition: (id: AutomationId) => AutomationDefinition | undefined;
  readonly execute: (
    command: AutomationCommand,
    prepared?: {
      readonly fileSource?: AutomationFileSourcePreparation;
      readonly eventSource?: AutomationEventSourcePreparation;
    },
    /** The thread a routine moves into: always the calling thread, which the host knows. */
    threadTarget?: { readonly threadId: AutomationThreadId },
  ) => AutomationCommandResult;
  readonly prepareEventSource?: (input: {
    readonly command: Extract<AutomationCommand, { readonly kind: "update-automation" }>;
    readonly current: () => boolean;
    readonly signal: AbortSignal;
  }) => Promise<AutomationEventSourcePreparation | undefined>;
  readonly prepareFileSource?: (input: {
    readonly command: Extract<AutomationCommand, { readonly kind: "update-automation" }>;
    readonly current: () => boolean;
    readonly signal: AbortSignal;
  }) => Promise<AutomationFileSourcePreparation>;
  /** Every enabled provider's event source choices; absent, agent event triggers are refused. */
  readonly eventSourceChoices?: () => Promise<ReadonlyArray<AutomationEventSourceChoice>>;
  /** Whether the turn may change what starts an automation from outside, as it may set one up. */
  readonly maySetUpEventSource: (turn: EventSourceTurn) => boolean;
  readonly offerRun: (input: {
    readonly definition: AutomationDefinition;
    readonly run: AutomationRun;
    readonly confirmedByWindowId: WindowId;
  }) => void;
  readonly pokeScheduler: () => void;
  readonly uuid: () => string;
  readonly now?: () => number;
}

/**
 * Production command adapter backing `octant_routines` `update`, `resume`,
 * `delete`, and `run-now` through the authoritative `AutomationCommandService`.
 */
export function createRoutineManagementOperations(
  deps: RoutineManagementServiceDeps,
): RoutineManagementOperations {
  const unavailable = {
    status: "refused" as const,
    message: "Automation history could not be loaded, so Automations cannot change.",
  };
  const now = deps.now ?? Date.now;
  const principalOf = (windowId: WindowId) => ({
    kind: "local-window" as const,
    windowId: String(windowId),
    capabilityGeneration: 0,
  });

  return {
    maySetUpEventSource: deps.maySetUpEventSource,
    ...(deps.eventSourceChoices === undefined
      ? {}
      : {
          eventSources: async () =>
            agentEventSourceListing(await (deps.eventSourceChoices?.() ?? Promise.resolve([]))),
        }),
    resolveEventTrigger: async (routine, request) =>
      routine.trigger.kind !== "integration-event" || deps.eventSourceChoices === undefined
        ? {
            status: "refused",
            message: "Only a routine on an event source an agent may set takes source and filters.",
          }
        : resolveAgentEventTrigger(await deps.eventSourceChoices(), request, routine.trigger),
    update: async ({
      windowId,
      threadId,
      routine,
      name,
      prompt,
      enabled,
      everyMinutes,
      inThread,
      filters,
      eventTrigger,
    }) => {
      if (!deps.historyAvailable()) return unavailable;
      // The person's answer took time, and the turn may have been answered by
      // someone else meanwhile, so it is asked again here and as the save goes out.
      const maySave = () =>
        (filters === undefined && eventTrigger === undefined) ||
        (threadId !== undefined &&
          deps.maySetUpEventSource({ windowId, threadId: String(threadId) }));
      if (!maySave()) return EVENT_SOURCE_TURN_REFUSAL;
      const principal = principalOf(windowId);
      let current = deps.getDefinition(routine.id) ?? routine;
      // An edited trigger saves as the person's Review and Re-arm does: a
      // fresh quiet baseline, held items skipped, the allowance restored.
      let editedTrigger: AutomationIntegrationEventTrigger | undefined;
      if (eventTrigger !== undefined) {
        // An interval would replace the trigger these fields edit, and the
        // person's card would show both.
        if (everyMinutes !== undefined)
          return {
            status: "refused",
            message: "Change the schedule or the event trigger, not both in one edit.",
          };
        if (current.trigger.kind !== "integration-event" || deps.eventSourceChoices === undefined)
          return {
            status: "refused",
            message: "Only a routine on an event source an agent may set takes source and filters.",
          };
        const built = resolveAgentEventTrigger(
          await deps.eventSourceChoices(),
          eventTrigger,
          current.trigger,
        );
        if (built.status === "refused") return built;
        // The stored identity and label belong to the old selection; binding
        // the edited one sets both again.
        editedTrigger = {
          kind: "integration-event",
          integrationId: built.integrationId,
          sourceId: built.sourceId,
          filters: built.filters,
          pollMinutes: current.trigger.pollMinutes,
          ...(current.trigger.automaticStartLimit === undefined
            ? {}
            : { automaticStartLimit: current.trigger.automaticStartLimit }),
          ...(current.trigger.pendingLimit === undefined
            ? {}
            : { pendingLimit: current.trigger.pendingLimit }),
        };
        // The trigger was resolved against the routine as read above; a save
        // made while the choices were read would be overwritten.
        const latest = deps.getDefinition(routine.id);
        if (latest !== undefined && latest.version !== current.version)
          return {
            status: "refused",
            message: "The routine changed while this edit was prepared. Read it again and retry.",
          };
      }
      const hasDefinitionChange =
        name !== undefined ||
        prompt !== undefined ||
        everyMinutes !== undefined ||
        inThread !== undefined ||
        filters !== undefined ||
        editedTrigger !== undefined;
      // Only a move into the calling thread names a thread, and only that one:
      // the agent never picks another thread for a routine (maintainer
      // decision, 2026-12-07).
      if (inThread === true && threadId === undefined)
        return {
          status: "refused",
          message: "Only a thread's own turn can move a routine into it.",
        };
      const threadTarget =
        inThread === true &&
        threadId !== undefined &&
        (current.targetPolicy !== "same-thread" ||
          String(current.originThreadId) !== String(threadId))
          ? { threadId }
          : undefined;
      let updateCommand: AutomationCommand | undefined;
      if (hasDefinitionChange) {
        if (filters !== undefined && current.trigger.kind !== "integration-event") {
          return { status: "refused", message: "This routine has no event source keys to change." };
        }
        const nextTrigger =
          everyMinutes !== undefined
            ? {
                kind: "interval" as const,
                anchorAt: new Date(now() + everyMinutes * 60_000).toISOString(),
                intervalMinutes: everyMinutes,
              }
            : (editedTrigger ??
              (filters !== undefined && current.trigger.kind === "integration-event"
                ? { ...current.trigger, filters }
                : current.trigger));
        try {
          updateCommand = decodeAutomationCommand({
            kind: "update-automation",
            automationId: current.id,
            expectedVersion: current.version,
            principal,
            origin: { kind: "interactive" },
            definition: {
              displayName: name ?? current.displayName,
              taskPrompt: prompt ?? current.taskPrompt,
              hostId: current.hostId,
              mode: current.mode,
              projectId: current.projectId,
              projectVersion: current.projectVersion,
              binding: current.binding,
              executionProfile: current.executionProfile,
              authorityProfile: current.authorityProfile,
              deliveryTarget: current.deliveryTarget,
              trigger: nextTrigger,
              // A one-time routine moved in may still say "skip" here. A
              // command's draft is not held to the follow-up rule; the command
              // service saves the move as a follow-up that runs once.
              missedRunPolicy: current.missedRunPolicy,
              targetPolicy:
                inThread === undefined
                  ? current.targetPolicy
                  : inThread
                    ? "same-thread"
                    : "new-thread",
              ...(current.projectLevel === undefined ? {} : { projectLevel: current.projectLevel }),
              ...(current.runLevel === undefined ? {} : { runLevel: current.runLevel }),
              ...(current.quietWhenNothingToDo === true
                ? { quietWhenNothingToDo: true as const }
                : {}),
              ...(current.agentMerge === undefined ? {} : { agentMerge: current.agentMerge }),
              // A fresh session per run belongs to a routine in its thread.
              ...(current.sessionPolicy === undefined || inThread === false
                ? {}
                : { sessionPolicy: current.sessionPolicy }),
              // So does a playbook, which runs in its coordinator thread.
              ...(current.playbookName === undefined || inThread === false
                ? {}
                : { playbookName: current.playbookName }),
            },
            ...(threadTarget === undefined ? {} : { targetThreadId: threadTarget.threadId }),
            ...(editedTrigger === undefined ? {} : { rearmEvents: true }),
          });
        } catch (error) {
          return {
            status: "refused",
            message:
              error instanceof Error
                ? error.message
                : "The requested routine update is not valid for this routine.",
          };
        }
      }
      // Apply and validate the definition update before any lifecycle change so
      // an invalid or refused update never leaves the routine paused or resumed.
      if (updateCommand !== undefined && updateCommand.kind === "update-automation") {
        let commandToExecute = updateCommand;
        let eventSource: AutomationEventSourcePreparation | undefined;
        let fileSource: AutomationFileSourcePreparation | undefined;
        const expectedVersion = updateCommand.expectedVersion;
        const automationId = updateCommand.automationId;
        const abortController = new AbortController();
        const isCurrent = () =>
          !abortController.signal.aborted &&
          maySave() &&
          deps.getDefinition(automationId)?.version === expectedVersion;
        if (updateCommand.definition.trigger.kind === "integration-event") {
          if (deps.prepareEventSource === undefined) {
            return {
              status: "refused",
              message: "The connected event source for this routine cannot be verified right now.",
            };
          }
          try {
            eventSource = await deps.prepareEventSource({
              command: updateCommand,
              current: isCurrent,
              signal: abortController.signal,
            });
          } catch {
            eventSource = undefined;
          }
          if (eventSource === undefined || !eventSource.current() || !isCurrent()) {
            return {
              status: "refused",
              message:
                "The routine's event source is unavailable or changed. Check its connection and try again.",
            };
          }
          commandToExecute = { ...updateCommand, definition: eventSource.definition };
        } else if (updateCommand.definition.trigger.kind === "file-arrival") {
          if (deps.prepareFileSource === undefined) {
            return {
              status: "refused",
              message: "The local input folder for this file routine cannot be verified right now.",
            };
          }
          try {
            fileSource = await deps.prepareFileSource({
              command: updateCommand,
              current: isCurrent,
              signal: abortController.signal,
            });
          } catch {
            fileSource = undefined;
          }
          if (fileSource === undefined || !fileSource.current() || !isCurrent()) {
            return {
              status: "refused",
              message:
                "The local input folder for this file routine is unavailable or changed. Check the Project and try again.",
            };
          }
        }
        const updateRes = deps.execute(
          commandToExecute,
          eventSource === undefined && fileSource === undefined
            ? undefined
            : {
                ...(fileSource === undefined ? {} : { fileSource }),
                ...(eventSource === undefined ? {} : { eventSource }),
              },
          threadTarget,
        );
        if (updateRes.kind === "automation-command-failed") {
          return { status: "refused", message: updateRes.message };
        }
        if (updateRes.kind === "automation-updated") {
          current = updateRes.automation;
        } else {
          current = deps.getDefinition(routine.id) ?? current;
        }
      }
      if (enabled !== undefined) {
        const kind = enabled ? "resume-automation" : "pause-automation";
        const lifecycleRes = deps.execute(
          decodeAutomationCommand({
            kind,
            automationId: current.id,
            expectedVersion: current.version,
            principal,
            origin: { kind: "interactive" },
          }),
        );
        if (lifecycleRes.kind === "automation-command-failed") {
          return { status: "refused", message: lifecycleRes.message };
        }
      }
      deps.pokeScheduler();
      return { status: "updated" };
    },
    resume: async ({ windowId, routine }) => {
      if (!deps.historyAvailable()) return unavailable;
      const current = deps.getDefinition(routine.id) ?? routine;
      const res = deps.execute(
        decodeAutomationCommand({
          kind: "resume-automation",
          automationId: current.id,
          expectedVersion: current.version,
          principal: principalOf(windowId),
          origin: { kind: "interactive" },
        }),
      );
      if (res.kind === "automation-command-failed") {
        return { status: "refused", message: res.message };
      }
      deps.pokeScheduler();
      return { status: "resumed" };
    },
    deleteRoutine: async ({ windowId, routine }) => {
      if (!deps.historyAvailable()) return unavailable;
      const current = deps.getDefinition(routine.id) ?? routine;
      const res = deps.execute(
        decodeAutomationCommand({
          kind: "archive-automation",
          automationId: current.id,
          expectedVersion: current.version,
          principal: principalOf(windowId),
          origin: { kind: "interactive" },
        }),
      );
      if (res.kind === "automation-command-failed") {
        return { status: "refused", message: res.message };
      }
      deps.pokeScheduler();
      return { status: "deleted" };
    },
    runNow: async ({ windowId, routine }) => {
      if (!deps.historyAvailable()) return unavailable;
      const current = deps.getDefinition(routine.id) ?? routine;
      const res = deps.execute(
        decodeAutomationCommand({
          kind: "run-now-automation",
          automationId: current.id,
          expectedVersion: current.version,
          runNowRequestId: deps.uuid(),
          principal: principalOf(windowId),
          origin: { kind: "interactive" },
        }),
      );
      if (res.kind === "automation-command-failed") {
        return { status: "refused", message: res.message };
      }
      if (res.kind === "automation-run-active-conflict") {
        return {
          status: "refused",
          message: `Another run (${String(res.runId)}) is already ${res.lifecycle}.`,
        };
      }
      if (res.kind !== "automation-run-accepted") {
        return { status: "refused", message: "The routine run could not be started." };
      }
      const latest = deps.getDefinition(current.id) ?? current;
      deps.offerRun({
        definition: latest,
        run: res.run,
        confirmedByWindowId: windowId,
      });
      deps.pokeScheduler();
      return {
        status: "started",
        runId: String(res.run.id),
        ...(res.run.threadId === undefined ? {} : { threadId: String(res.run.threadId) }),
      };
    },
  };
}

export interface RoutineManagementPort {
  /** Whether the turn may change what starts an automation from outside, as it may set one up. */
  readonly maySetUpEventSource: (turn: EventSourceTurn) => boolean;
  readonly update: (input: {
    readonly windowId: WindowId;
    /** The calling thread, where `inThread: true` binds the routine. */
    readonly threadId?: AutomationThreadId;
    readonly routine: AutomationDefinition;
    readonly name?: string;
    readonly prompt?: string;
    readonly enabled?: boolean;
    readonly everyMinutes?: number;
    readonly inThread?: boolean;
    /** An integration-event routine's whole set of trigger keys; saved with no re-arm. */
    readonly filters?: Readonly<Record<string, string>>;
    /** An agent-settable event trigger's source or filters; saved with a re-arm. */
    readonly eventTrigger?: AgentEventTriggerRequest;
    readonly signal?: AbortSignal;
  }) => Promise<
    { readonly status: "updated" } | { readonly status: "refused"; readonly message: string }
  >;
  readonly resume: (input: {
    readonly windowId: WindowId;
    readonly routine: AutomationDefinition;
    readonly signal?: AbortSignal;
  }) => Promise<
    { readonly status: "resumed" } | { readonly status: "refused"; readonly message: string }
  >;
  readonly deleteRoutine: (input: {
    readonly windowId: WindowId;
    readonly routine: AutomationDefinition;
    readonly signal?: AbortSignal;
  }) => Promise<
    { readonly status: "deleted" } | { readonly status: "refused"; readonly message: string }
  >;
  readonly runNow: (input: {
    readonly windowId: WindowId;
    readonly routine: AutomationDefinition;
    readonly signal?: AbortSignal;
  }) => Promise<
    | { readonly status: "started"; readonly runId: string; readonly threadId?: string }
    | { readonly status: "refused"; readonly message: string }
  >;
  /** The event sources an agent may set; absent where no provider offers any. */
  readonly eventSources?: () => Promise<ReadonlyArray<AgentEventSourceListing>>;
  /** An edit of a routine's event trigger, resolved as `update` would save it. */
  readonly resolveEventTrigger?: (
    routine: AutomationDefinition,
    request: AgentEventTriggerRequest,
  ) => Promise<AgentEventTrigger>;
  /**
   * Asks the person in the thread. `personOnly` holds the allow to a local
   * window or a device the person paired at Full, as their own commands are.
   */
  readonly askConfirm?: (
    summary: string,
    signal?: AbortSignal,
    options?: { readonly personOnly?: true },
  ) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;
}

export interface RoutineToolPorts {
  /** The host that owns every routine this server holds. */
  readonly hostId: HostId;
  readonly projection: Pick<
    AutomationProjection,
    "listSummaries" | "getDefinition" | "listRuns" | "getRun" | "latestRun" | "runForThread"
  >;
  readonly store: Pick<AutomationEventStore, "appendRunResultReported">;
  readonly changes: Pick<RoutineProposalService, "requestChange">;
  readonly management?: RoutineManagementPort;
  /** The level a thread runs at now, in the routine's mode; absent where it cannot be read. */
  readonly readThreadLevel?: (input: {
    readonly mode: ThreadRoute;
    readonly threadId: string;
  }) => FolderThreadAccess | undefined;
  /** The level a Project's new threads start at now; absent where it cannot be read. */
  readonly readProjectLevel?: (input: {
    readonly mode: ThreadRoute;
    readonly projectId: string;
  }) => FolderThreadAccess | undefined;
}

type ToolOutcome = Awaited<ReturnType<AppManagedToolSet["execute"]>>;

/**
 * Every level a routine's runs take now, or would take placed in or out of
 * the given thread. Both the routine tools and the wait-on-thread proposal
 * read it, so arming a routine with no card meets the same above-the-caller
 * check as running or resuming it.
 */
export function readRoutineRunLevels(
  routine: AutomationDefinition,
  ports: Pick<RoutineToolPorts, "readThreadLevel" | "readProjectLevel">,
  placement?: { readonly inThread: boolean; readonly threadId: string },
): ReadonlyArray<RoutineRunLevel> {
  if (routine.targetPolicy === "workflow-run") return ["unknown"];
  const inThread =
    placement === undefined ? routine.targetPolicy === "same-thread" : placement.inThread;
  const threadId =
    placement?.inThread === true ? placement.threadId : routine.originThreadId?.toString();
  return routineRunLevels({
    routine: {
      mode: routine.mode,
      targetPolicy: inThread ? "same-thread" : "new-thread",
      ...(routine.runLevel === undefined ? {} : { runLevel: routine.runLevel }),
      ...(routine.projectLevel === undefined ? {} : { projectLevel: routine.projectLevel }),
      // Read only where it counts: a Work routine in new threads with no level.
      capturedExecutionPolicy:
        routine.mode === THREAD_ROUTE.folder && routine.runLevel === undefined
          ? routine.authorityProfile.effective.executionPolicy
          : "approval-gated",
    },
    threadLevel:
      inThread && threadId !== undefined
        ? ports.readThreadLevel?.({ mode: routine.mode, threadId })
        : undefined,
    projectLevel: ports.readProjectLevel?.({
      mode: routine.mode,
      projectId: String(routine.projectId),
    }),
  });
}

function refused(reason: string, message: string): ToolOutcome {
  return { result: { status: "refused", reason, message }, isError: true };
}

/**
 * The routine tools for one folder or checkout thread's turn. Reads show the
 * routines a thread like this one could have made, in its own Project and
 * mode. Octant's own tools show no card outside Strict (maintainer decision,
 * 2026-12-07), so there a pause or archive of this thread's own routine, and a
 * resume, update, delete or run now, runs at once for the turn's window. Under
 * Strict a pause or archive is only asked: it waits for the person in the
 * thread, and their confirmation is their own pause or archive through the
 * ordinary Automation command path, never this tool's; the others ask below
 * Full access. A result is reported
 * only by the turn the dispatcher started for that run, which the host names
 * explicitly, so no other turn can write one. Chat is never offered the tool.
 */
export function createRoutineTools(input: {
  readonly windowId: WindowId;
  readonly thread: {
    readonly id: string;
    readonly mode: ThreadRoute;
    readonly projectId: string;
  };
  /** Work and Code: the turn's posture when a call runs. Plan asks for nothing. */
  readonly readPosture?: () => ProviderExecutionPolicy | undefined;
  /**
   * The turn's level in full, Auto included, when a call runs. Absent, the
   * posture stands for it, Ask first for an approval-gated one.
   */
  readonly readCallerLevel?: () => FolderThreadAccess | undefined;
  /**
   * Whether this thread runs under Strict, read when a call runs. The tool
   * shows a card only there. Absent reads as Strict, so a host that cannot
   * tell asks.
   */
  readonly readStrict?: () => boolean;
  /**
   * Whether this turn runs as the host rather than for a person: a routine's
   * run, a usage-limit resume, a child's result. Nobody is there to confirm.
   */
  readonly isAutomationOrigin: boolean;
  /** The run the dispatcher started this turn for; absent for every other turn. */
  readonly routineRun?: AutomationRunReference;
  readonly routines: RoutineToolPorts;
  readonly scheduleMerge?: SchedulePullRequestMerge;
  /** Marks the thread before a read's routines and runs reach the model. */
  readonly recordExternalContentIngestion: (
    input: RecordExternalContentIngestionInput,
  ) => ExternalContentIngestionResult;
  readonly uuid: () => string;
  readonly now: () => number;
}): AppManagedToolSet {
  const mode = input.thread.mode;
  // Chat has no routines a thread can see or change, so a text thread is
  // never offered the tool, and a call that names it anyway is refused here.
  if (mode === THREAD_ROUTE.text) {
    return {
      definitions: [],
      execute: async () =>
        refused(
          THREAD_REFUSAL.textHasNoRoutines,
          "Managing Project routines requires a thread with a folder.",
        ),
    };
  }
  const turn = (): RoutineAgentTurn => ({
    threadId: input.thread.id,
    mode,
    projectId: input.thread.projectId,
    hostStarted: input.isAutomationOrigin,
    plan: input.readPosture?.() === "plan",
  });
  const strict = () => input.readStrict?.() !== false;
  /**
   * A change waits for the person under Strict, and also where the turn's
   * level cannot be read: Plan cannot then be ruled out, and Plan changes no
   * routine. A folder thread with no running turn reads no level.
   */
  const waitsForThePerson = (posture: ProviderExecutionPolicy | undefined) =>
    strict() || posture === undefined;
  const { projection } = input.routines;
  /** The routine whose run started this thread, from the run journal. */
  const startedThisThreadBy = () => projection.runForThread(input.thread.id)?.automationId;
  const flags = (
    routine: Pick<AutomationDefinition, "id" | "originThreadId">,
    startedBy: AutomationId | undefined,
  ) => ({
    proposedHere: routine.originThreadId === input.thread.id,
    startedThisThread: startedBy === routine.id,
    runningThisTurn: input.routineRun?.automationId === routine.id,
  });
  const visible = (routineId: unknown): AutomationThreadDefinition | undefined => {
    const id = automationId(routineId);
    const routine = id === undefined ? undefined : projection.getDefinition(id);
    return routine !== undefined &&
      routine.targetPolicy !== "workflow-run" &&
      isRoutineVisibleToTurn(routine, turn())
      ? routine
      : undefined;
  };

  /**
   * Every level the routine's runs take now, or would take placed in or out
   * of this thread.
   */
  const runLevels = (
    routine: AutomationDefinition,
    placement?: { readonly inThread: boolean },
  ): ReadonlyArray<RoutineRunLevel> =>
    readRoutineRunLevels(
      routine,
      input.routines,
      placement === undefined ? undefined : { ...placement, threadId: input.thread.id },
    );
  const callerLevel = (): FolderThreadAccess | undefined => {
    const level = input.readCallerLevel?.();
    if (level !== undefined) return level;
    const posture = input.readPosture?.();
    return posture === undefined ? undefined : folderThreadAccessOfPosture(posture);
  };
  /**
   * A routine's trigger as this turn may see it: a webhook routine's endpoint,
   * which names its public URL, only to a turn at or above every level its
   * runs take.
   */
  const shownTrigger = (routine: AutomationDefinition) => {
    const withheld = triggerWithoutWebhookEndpoint(routine.trigger);
    if (withheld === routine.trigger) return routine.trigger;
    const caller = callerLevel();
    return caller !== undefined && !routineRunsAboveCaller({ levels: runLevels(routine), caller })
      ? routine.trigger
      : withheld;
  };

  const shownSummaryTrigger = (summary: {
    readonly id: AutomationId;
    readonly trigger: AutomationDefinition["trigger"];
  }) => {
    if (triggerWithoutWebhookEndpoint(summary.trigger) === summary.trigger) return summary.trigger;
    const routine = projection.getDefinition(summary.id);
    return routine === undefined
      ? triggerWithoutWebhookEndpoint(summary.trigger)
      : shownTrigger(routine);
  };

  const set: AppManagedToolSet = {
    definitions: [mode === THREAD_ROUTE.folder ? workRoutinesDefinition : routinesDefinition],
    execute: async ({ inputJson, signal }) => {
      if (signal?.aborted) return refused("tool-interrupted", "The turn was cancelled.");
      const fields = parseFields(inputJson);
      if (fields === undefined)
        return refused("invalid-input", "The tool input must be a JSON object.");
      switch (fields.get("operation")) {
        case "watch-merge": {
          if (mode !== THREAD_ROUTE.folder || input.scheduleMerge === undefined) {
            return refused("unsupported", "This thread cannot watch a pull request.");
          }
          if (input.isAutomationOrigin)
            return refused(
              "automation-recursion",
              "A host-started turn cannot start another watch.",
            );
          const posture = input.readPosture?.();
          if (posture === "plan" || posture === undefined)
            return refused("thread-unavailable", "This thread cannot schedule a follow-up now.");
          const repository = text(fields, "repository");
          const number = fields.get("number");
          const prompt = text(fields, "prompt");
          const baseBranch = text(fields, "base");
          if (
            !repository ||
            typeof number !== "number" ||
            !Number.isSafeInteger(number) ||
            number <= 0 ||
            !prompt ||
            prompt.length > MAX_THREAD_WAKEUP_PROMPT_CHARACTERS ||
            (fields.has("base") && !baseBranch)
          ) {
            return refused(
              "invalid-input",
              "watch-merge needs repository (owner/name), a positive PR number, the prompt to resume, and an optional base branch.",
            );
          }
          if (strict() && posture !== "full-access") {
            const summary = `Resume this thread when ${repository}#${number} merges${baseBranch ? ` into ${baseBranch}` : ""}?\n${prompt}`;
            if (new TextEncoder().encode(summary).byteLength > MAX_CODE_OPERATION_SUMMARY_BYTES) {
              return refused(
                "approval-too-large",
                "Shorten the follow-up so it fits in the confirmation.",
              );
            }
            const answer = await input.routines.management?.askConfirm?.(summary, signal);
            if (answer !== "approved")
              return refused("watch-not-approved", "This follow-up needs the person's approval.");
            const current = input.readPosture?.();
            if (signal?.aborted || current === undefined || current === "plan") {
              return refused("tool-interrupted", "The turn can no longer schedule a follow-up.");
            }
          }
          const outcome = await input.scheduleMerge({
            mode,
            threadId: input.thread.id,
            current: () => input.readPosture?.() === posture,
            repository,
            number,
            prompt,
            ...(baseBranch ? { baseBranch } : {}),
            ...(signal === undefined ? {} : { signal }),
          });
          return outcome.status === "scheduled"
            ? { result: { status: "watching", repository, number, wakeupId: outcome.wakeup.id } }
            : refused("pull-request-merge-follow-up-refused", outcome.reason);
        }
        case "sources": {
          const eventSources = input.routines.management?.eventSources;
          if (eventSources === undefined)
            return refused("unsupported", "No event source an agent may set is offered here.");
          return { result: { sources: await eventSources() } };
        }
        case "list": {
          const page = projection.listSummaries({
            hostId: input.routines.hostId,
            mode,
            projectId: decodeProjectId(input.thread.projectId),
            limit: LIST_LIMIT,
          });
          const startedBy = startedThisThreadBy();
          return {
            result: {
              routines: page.items.map((summary) => {
                const latest = projection.latestRun(summary.id);
                return {
                  routineId: String(summary.id),
                  name: summary.displayName,
                  lifecycle: summary.lifecycle,
                  schedule: shownSummaryTrigger(summary),
                  nextDueAt: summary.nextDueAt,
                  followUp: automationIsFollowUp(summary),
                  ...(automationRunsInThread(summary) ? { inThread: true } : {}),
                  ...flags(summary, startedBy),
                  ...(latest === undefined ? {} : { latestRun: runView(latest, input.routineRun) }),
                };
              }),
              ...(page.nextCursor === undefined ? {} : { truncated: true }),
            },
          };
        }
        case "get": {
          const routine = visible(fields.get("routineId"));
          if (routine === undefined) {
            return refused("routine-unavailable", "No routine with that id is in this Project.");
          }
          return {
            result: {
              routineId: String(routine.id),
              name: routine.displayName,
              prompt: routine.taskPrompt,
              lifecycle: routine.lifecycle,
              schedule: shownTrigger(routine),
              nextDueAt: routine.nextDueAt,
              missedRuns: routine.missedRunPolicy,
              followUp: automationIsFollowUp(routine),
              ...(automationRunsInThread(routine) ? { inThread: true } : {}),
              ...flags(routine, startedThisThreadBy()),
              recentRuns: projection
                .listRuns({ automationId: routine.id, limit: RECENT_RUNS })
                .runs.map((run) => runView(run, input.routineRun)),
            },
          };
        }
        case "pause":
        case "archive": {
          const change = fields.get("operation") === "pause" ? "pause" : "archive";
          const reason = text(fields, "reason");
          if (reason.length > MAX_REASON_LENGTH) {
            return refused("invalid-input", `A reason is at most ${MAX_REASON_LENGTH} characters.`);
          }
          const routine = visible(fields.get("routineId"));
          const decision = decideRoutineChangeRequest({
            turn: turn(),
            routine,
            threadStartedByRoutineId: startedThisThreadBy(),
            change,
          });
          if (decision.kind === "refused") return refused(decision.reason, decision.message);
          // The policy already refused an absent routine; this narrows it.
          if (routine === undefined) {
            return refused("routine-unavailable", "No routine with that id is in this Project.");
          }
          if (!waitsForThePerson(input.readPosture?.())) {
            const management = input.routines.management;
            if (management === undefined) {
              return refused("unsupported", `Routine ${change} is unavailable on this host.`);
            }
            const target = {
              windowId: input.windowId,
              routine,
              ...(signal === undefined ? {} : { signal }),
            };
            if (change === "pause") {
              const paused = await management.update({ ...target, enabled: false });
              return paused.status === "updated"
                ? { result: { status: "paused", routineId: String(routine.id) } }
                : refused("not-changed", paused.message);
            }
            const archived = await management.deleteRoutine(target);
            return archived.status === "deleted"
              ? { result: { status: "archived", routineId: String(routine.id) } }
              : refused("not-changed", archived.message);
          }
          const outcome = await input.routines.changes.requestChange({
            windowId: input.windowId,
            request: {
              threadId: decodeAutomationThreadId(input.thread.id),
              mode,
              projectId: routine.projectId,
              automationId: routine.id,
              change,
              displayName: routine.displayName,
              ...(automationIsFollowUp(routine) ? { targetPolicy: "same-thread" as const } : {}),
              expectedVersion: routine.version,
              ...(reason === "" ? {} : { reason }),
            },
            ...(signal === undefined ? {} : { signal }),
          });
          const done = change === "pause" ? "paused" : "archived";
          switch (outcome.status) {
            case "confirmed":
              return {
                result: {
                  status: "confirmed",
                  message: `The person confirmed. The routine is ${done}.`,
                },
              };
            case "declined":
              return {
                result: {
                  status: "declined",
                  message: `The person declined. The routine is not ${done}.`,
                },
              };
            case "cancelled":
              return {
                result: {
                  status: "cancelled",
                  message: "The request was withdrawn. Nothing changed.",
                },
                isError: true,
              };
            case "not-created":
              return refused("not-changed", `The host refused the change: ${outcome.message}`);
            case "too-many-waiting":
              return refused(
                "too-many-waiting",
                "Too many requests are already waiting on the person. Mention this one in your reply instead.",
              );
          }
        }
        case "resume":
        case "update":
        case "delete":
        case "run-now": {
          const op = fields.get("operation") as "resume" | "update" | "delete" | "run-now";
          if (input.readPosture?.() === "plan") {
            return refused("plan-mode-read-only", `Plan access cannot ${op} a routine.`);
          }
          if (input.isAutomationOrigin) {
            return refused("automation-recursion", `A host-started turn cannot ${op} a routine.`);
          }
          const management = input.routines.management;
          if (management === undefined) {
            return refused("unsupported", `Routine ${op} is unavailable on this host.`);
          }
          const routine = visible(fields.get("routineId"));
          if (routine === undefined) {
            return refused("routine-unavailable", "No routine with that id is in this Project.");
          }
          let updateFields:
            | {
                readonly name?: string;
                readonly prompt?: string;
                readonly enabled?: boolean;
                readonly everyMinutes?: number;
                readonly inThread?: boolean;
                readonly filters?: Readonly<Record<string, string>>;
                readonly eventTrigger?: AgentEventTriggerRequest;
              }
            | undefined;
          if (op === "update") {
            const rawName = fields.get("name");
            const rawPrompt = fields.get("prompt");
            const rawEnabled = fields.get("enabled");
            const rawEvery = fields.get("everyMinutes");
            const rawInThread = fields.get("inThread");
            if (rawInThread !== undefined && typeof rawInThread !== "boolean") {
              return refused("invalid-input", "inThread is true or false.");
            }
            // Moving a routine that waits on a thread is the person's alone.
            if (rawInThread !== undefined && routine.trigger.kind === "thread-finished") {
              return refused(
                "invalid-input",
                "Only the person can move a routine that waits on another thread.",
              );
            }
            if (
              (rawName !== undefined &&
                (typeof rawName !== "string" ||
                  rawName.trim() === "" ||
                  rawName.trim().length > MAX_AUTOMATION_DISPLAY_NAME_LENGTH)) ||
              (rawPrompt !== undefined &&
                (typeof rawPrompt !== "string" ||
                  rawPrompt.trim() === "" ||
                  rawPrompt.trim().length > MAX_AUTOMATION_TASK_PROMPT_LENGTH)) ||
              (rawEnabled !== undefined && typeof rawEnabled !== "boolean") ||
              (rawEvery !== undefined &&
                (typeof rawEvery !== "number" ||
                  !Number.isInteger(rawEvery) ||
                  rawEvery < 1 ||
                  rawEvery > 43_200))
            ) {
              return refused("invalid-input", "Invalid update fields for routine.");
            }
            const webhookInputs = readWebhookRoutineInputs(fields);
            if (webhookInputs.status === "invalid") {
              return refused("invalid-input", webhookInputs.message);
            }
            let filters: Readonly<Record<string, string>> | undefined;
            if (webhookInputs.status === "read") {
              const trigger = routine.trigger;
              if (
                trigger.kind !== "integration-event" ||
                trigger.integrationId !== AUTOMATION_WEBHOOK_INTEGRATION_ID
              ) {
                return refused(
                  "invalid-input",
                  "The webhook fields apply only to a routine whose trigger is a webhook.",
                );
              }
              filters = webhookInputs.apply(trigger.filters);
              const keysRefusal = webhookRoutineKeysRefusal(filters);
              if (keysRefusal !== undefined) {
                return refused(keysRefusal.reason, keysRefusal.message);
              }
              // The rules it has already are no change to ask the person about.
              if (webhookRoutineKeysChange(trigger.filters, filters).length === 0)
                filters = undefined;
            }
            const rawSource = fields.get("source");
            const eventFilters = readAgentEventFilters(fields.get("filters"));
            if (
              eventFilters === null ||
              (rawSource !== undefined &&
                (typeof rawSource !== "string" || rawSource.trim() === ""))
            )
              return refused(
                "invalid-input",
                "source is an id octant_routines sources lists, and filters maps field ids to text.",
              );
            const eventTrigger: AgentEventTriggerRequest | undefined =
              rawSource === undefined && eventFilters === undefined
                ? undefined
                : {
                    ...(typeof rawSource === "string" ? { source: rawSource.trim() } : {}),
                    ...(eventFilters === undefined ? {} : { filters: eventFilters }),
                  };
            // An interval takes the trigger's place, so a card would name rules
            // the save drops.
            if (
              rawEvery !== undefined &&
              (webhookInputs.status === "read" || eventTrigger !== undefined)
            )
              return refused(
                "invalid-input",
                "Change the schedule or the event trigger, not both in one edit.",
              );
            if (
              rawName === undefined &&
              rawPrompt === undefined &&
              rawEnabled === undefined &&
              rawEvery === undefined &&
              rawInThread === undefined &&
              filters === undefined &&
              eventTrigger === undefined
            ) {
              if (webhookInputs.status === "read")
                return refused("not-changed", "The routine already has these webhook rules.");
              return refused(
                "invalid-input",
                "update requires at least one of name, prompt, enabled, everyMinutes, inThread, a webhook field, source, or filters.",
              );
            }
            updateFields = {
              ...(typeof rawName === "string" ? { name: rawName.trim() } : {}),
              ...(typeof rawPrompt === "string" ? { prompt: rawPrompt.trim() } : {}),
              ...(typeof rawEnabled === "boolean" ? { enabled: rawEnabled } : {}),
              ...(typeof rawEvery === "number" ? { everyMinutes: rawEvery } : {}),
              ...(typeof rawInThread === "boolean" ? { inThread: rawInThread } : {}),
              ...(filters === undefined ? {} : { filters }),
              ...(eventTrigger === undefined ? {} : { eventTrigger }),
            };
          }
          // What may start an automation from outside is the person's alone to
          // set up, so a change to it follows the rule for a new one: they allow
          // it on a card at every level, and a turn they do not stand behind is
          // refused before that card.
          const changesWhatStartsIt =
            updateFields?.filters !== undefined || updateFields?.eventTrigger !== undefined;
          if (
            changesWhatStartsIt &&
            !management.maySetUpEventSource({ windowId: input.windowId, threadId: input.thread.id })
          )
            return refused(EVENT_SOURCE_TURN_REFUSAL.reason, EVENT_SOURCE_TURN_REFUSAL.message);
          // The edited trigger is resolved as the save will resolve it, so an
          // edit the source refuses asks nothing, and the card shows the
          // whole resulting trigger, filters carried over from the routine
          // included. The save resolves it again against the routine as it
          // then stands.
          let resolvedTrigger: Extract<AgentEventTrigger, { status: "ok" }> | undefined;
          if (updateFields?.eventTrigger !== undefined) {
            if (management.resolveEventTrigger === undefined)
              return refused("unsupported", "Event triggers cannot be changed on this host.");
            const resolved = await management.resolveEventTrigger(
              routine,
              updateFields.eventTrigger,
            );
            if (resolved.status === "refused") return refused("invalid-input", resolved.message);
            resolvedTrigger = resolved;
          }
          // A change to what a run does, when or where it runs, sets work
          // going at the routine's levels: above the agent's own that is a
          // lowered guardrail, which the person allows and the journal
          // records with who allowed it, so it asks at every level outside
          // Strict too. Renaming, pausing and deleting stay as they were.
          const changesTheRun =
            op === "resume" ||
            op === "run-now" ||
            (updateFields !== undefined &&
              (updateFields.prompt !== undefined ||
                updateFields.everyMinutes !== undefined ||
                updateFields.inThread !== undefined ||
                updateFields.filters !== undefined ||
                updateFields.eventTrigger !== undefined ||
                updateFields.enabled === true));
          const caller = callerLevel();
          const levelsNow = runLevels(routine);
          const levelsAfter =
            updateFields?.inThread === undefined
              ? levelsNow
              : runLevels(routine, { inThread: updateFields.inThread });
          const aboveCaller =
            changesTheRun &&
            (caller === undefined ||
              routineRunsAboveCaller({ levels: levelsNow, caller }) ||
              routineRunsAboveCaller({ levels: levelsAfter, caller }));
          // A device paired below Full may not change, resume or run a routine
          // whose runs take Full access, so it may not allow an agent to either.
          const personOnly =
            changesWhatStartsIt ||
            (changesTheRun &&
              [...levelsNow, ...levelsAfter].some(
                (level) => level === "full-access" || level === "unknown",
              ));
          const posture = input.readPosture?.();
          if (
            (waitsForThePerson(posture) && posture !== "full-access") ||
            aboveCaller ||
            changesWhatStartsIt
          ) {
            if (management.askConfirm === undefined) {
              return refused(
                "approval-unavailable",
                "Human confirmation is required for this routine action.",
              );
            }
            const named = `automation "${cardLine(routine.displayName)}"`;
            const lines: string[] = [
              {
                update: `Update ${named}?`,
                resume: `Resume ${named}?`,
                delete: `Archive ${named}?`,
                "run-now": `Run ${named} now?`,
              }[op],
            ];
            if (updateFields !== undefined) {
              if (updateFields.name !== undefined)
                lines.push(`Name: ${cardLine(updateFields.name)}`);
              if (updateFields.enabled !== undefined) {
                lines.push(`Enabled: ${updateFields.enabled ? "yes" : "no"}`);
              }
              if (updateFields.everyMinutes !== undefined) {
                lines.push(
                  `What starts it: ${intervalCadence(updateFields.everyMinutes)}`,
                  `Until now: ${cardLine(routineScheduleLabel(routine.trigger))}`,
                );
              }
              if (updateFields.inThread !== undefined) {
                lines.push(
                  updateFields.inThread
                    ? "Each run: a new turn in this thread"
                    : "Each run: a new thread",
                );
              }
              if (resolvedTrigger !== undefined) {
                lines.push(
                  "What starts it changes. The events that wait are skipped, and its first check starts nothing:",
                );
                lines.push(`Source: ${cardLine(resolvedTrigger.label)}`);
                const entries = Object.entries(resolvedTrigger.filters);
                if (entries.length === 0) lines.push("Filters: (none)");
                for (const [key, value] of entries)
                  lines.push(`${cardLine(key)}: ${cardLine(value)}`);
              }
              if (
                updateFields.filters !== undefined &&
                routine.trigger.kind === "integration-event"
              ) {
                lines.push(
                  ...webhookRoutineKeysChange(routine.trigger.filters, updateFields.filters),
                );
              }
            }
            if (aboveCaller) {
              const levels = [...new Set([...levelsNow, ...levelsAfter])]
                .filter(
                  (level) =>
                    caller === undefined || routineRunsAboveCaller({ levels: [level], caller }),
                )
                .map(routineRunLevelName)
                .join(" or ");
              lines.push(
                caller === undefined
                  ? `Its runs take ${levels}; this turn's level cannot be read now.`
                  : `Its runs take ${levels}; this turn runs at ${routineRunLevelName(caller)}.`,
              );
            }
            // Last, so nothing an agent writes in it can pass for a line above.
            if (updateFields?.prompt !== undefined) lines.push("Prompt:", updateFields.prompt);
            const summary = lines.join("\n");
            if (
              new TextEncoder().encode(summary.trim()).byteLength > MAX_CODE_OPERATION_SUMMARY_BYTES
            ) {
              return refused(
                "approval-too-large",
                "The routine update is too long to show whole in the approval. Shorten the prompt or the conditions (about 1.5 KB together), or ask the person to change it in the automation itself.",
              );
            }
            const answer = await management.askConfirm(
              summary,
              signal,
              personOnly ? { personOnly: true } : undefined,
            );
            if (answer !== "approved") {
              return refused(
                `routine-${op}-${answer}`,
                answer === "denied" ? "The person declined. Nothing changed." : "Not approved.",
              );
            }
            if (signal?.aborted) {
              return refused("tool-interrupted", "The turn was cancelled.");
            }
            if (input.readPosture?.() === "plan") {
              return refused("plan-mode-read-only", `Plan access cannot ${op} a routine.`);
            }
            // The answer is to the routine the card was about, not to one
            // somebody edited, paused or resumed while it waited. Its version
            // cannot tell: that also rises when Octant looks at its event
            // source and when a run comes due.
            const latest = visible(fields.get("routineId"));
            if (
              latest?.definitionRevision !== routine.definitionRevision ||
              latest.lifecycle !== routine.lifecycle
            ) {
              return refused(
                "routine-changed",
                "The routine changed while the person was asked. Read it again and ask again.",
              );
            }
          }
          if (op === "resume") {
            const res = await management.resume({
              windowId: input.windowId,
              routine,
              ...(signal === undefined ? {} : { signal }),
            });
            return res.status === "resumed"
              ? { result: { status: "resumed", routineId: String(routine.id) } }
              : refused("not-changed", res.message);
          }
          if (op === "delete") {
            const res = await management.deleteRoutine({
              windowId: input.windowId,
              routine,
              ...(signal === undefined ? {} : { signal }),
            });
            return res.status === "deleted"
              ? { result: { status: "deleted", routineId: String(routine.id) } }
              : refused("not-changed", res.message);
          }
          if (op === "run-now") {
            const res = await management.runNow({
              windowId: input.windowId,
              routine,
              ...(signal === undefined ? {} : { signal }),
            });
            return res.status === "started"
              ? {
                  result: {
                    status: "started",
                    routineId: String(routine.id),
                    runId: res.runId,
                    ...(res.threadId === undefined ? {} : { threadId: res.threadId }),
                  },
                }
              : refused("not-started", res.message);
          }
          const updated = await management.update({
            windowId: input.windowId,
            threadId: decodeAutomationThreadId(input.thread.id),
            routine,
            ...updateFields,
            ...(signal === undefined ? {} : { signal }),
          });
          return updated.status === "updated"
            ? { result: { status: "updated", routineId: String(routine.id) } }
            : refused("not-changed", updated.message);
        }
        case "report-result":
          return reportResult(input, fields);
        default:
          return refused(
            "invalid-input",
            'operation is "help", "list", "get", "sources", "pause", "resume", "update", "archive", "delete", "run-now", or "report-result".',
          );
      }
    },
  };
  // A read carries other agents' words: a run's reported summary, and a
  // prompt and name an agent may have proposed. Every list and get marks the
  // thread and passes the Watcher before the model sees it, as a sibling
  // thread's list and read do, and a mark that cannot be journaled withholds
  // the read. Change requests and reports answer with the host's own words.
  // Help is static text, so it is answered outside the wrapper.
  const marked = taintAppManagedToolResults({
    tools: set,
    threadId: input.thread.id,
    recordExternalContentIngestion: input.recordExternalContentIngestion,
    uuid: input.uuid,
    resultTaintsThread: (call) => {
      const operation = parseFields(call.inputJson)?.get("operation");
      // A source's labels are a plugin's words, and may name what a person
      // or another account chose, so they are read as untrusted too.
      return operation === "list" || operation === "get" || operation === "sources";
    },
  });
  return withToolFamilyHelp(marked, {
    [ROUTINES_TOOL_NAME]:
      mode === THREAD_ROUTE.folder
        ? HELP +
          "\nwatch-merge {repository, number, prompt, base?}: wait for the named Project PR to merge, then resume this thread once with the given prompt. Watchers can be stopped from this thread’s waiting details."
        : HELP,
  });
}

function reportResult(
  input: Parameters<typeof createRoutineTools>[0],
  fields: ReadonlyMap<string, unknown>,
): ToolOutcome {
  let result: AutomationRunReportedResult;
  try {
    result = decodeAutomationRunReportedResult({
      outcome: fields.get("outcome"),
      summary: text(fields, "summary"),
      reportedAt: new Date(input.now()).toISOString(),
    });
  } catch {
    return refused(
      "invalid-input",
      `report-result needs an outcome (succeeded, nothing-to-do, needs-attention, failed) and a summary of 1 to ${MAX_AUTOMATION_RUN_RESULT_SUMMARY_BYTES} bytes.`,
    );
  }
  const { projection, store } = input.routines;
  for (let attempt = 0; attempt < REPORT_ATTEMPTS; attempt += 1) {
    const run =
      input.routineRun === undefined ? undefined : projection.getRun(input.routineRun.runId);
    const decision = decideRoutineRunResultReport({
      threadId: input.thread.id,
      dispatchedRun: input.routineRun,
      run:
        run === undefined
          ? undefined
          : {
              id: run.id,
              automationId: run.automationId,
              threadId: run.threadId,
              reported: run.reportedResult !== undefined,
            },
    });
    if (decision.kind === "refused") return refused(decision.reason, decision.message);
    // The policy already refused an absent run; this narrows it.
    if (run === undefined) {
      return refused("run-unavailable", "This run is no longer in the routine's history.");
    }
    try {
      store.appendRunResultReported({
        automationId: run.automationId,
        runId: run.id,
        result,
        expectedVersion: run.version,
      });
      return {
        result: {
          status: "reported",
          message: "Recorded. The person sees it with this run in Automations.",
        },
      };
    } catch (error) {
      // The dispatcher or the notification sender moved the run's version
      // between the read and the append; read it again and decide again.
      if (!(error instanceof AutomationEventStoreError) || error.category !== "conflict")
        throw error;
    }
  }
  return refused("run-busy", "The run kept changing while the result was recorded. Try once more.");
}

function runView(run: AutomationRun, routineRun: AutomationRunReference | undefined) {
  return {
    runId: String(run.id),
    lifecycle: run.lifecycle,
    startedAt: run.claimedAt,
    ...(run.scheduledAt === null ? {} : { scheduledAt: run.scheduledAt }),
    ...(run.completedAt === undefined ? {} : { completedAt: run.completedAt }),
    ...(run.threadId === undefined ? {} : { threadId: String(run.threadId) }),
    ...(run.failure === undefined ? {} : { failure: run.failure.message }),
    ...(run.reportedResult === undefined ? {} : { reportedResult: run.reportedResult }),
    ...(String(run.id) === String(routineRun?.runId) ? { thisTurn: true } : {}),
  };
}

function automationId(value: unknown): AutomationId | undefined {
  try {
    return decodeAutomationId(value);
  } catch {
    return undefined;
  }
}

function parseFields(inputJson: string): ReadonlyMap<string, unknown> | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(inputJson);
  } catch {
    return undefined;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  return new Map<string, unknown>(Object.entries(raw));
}

function text(fields: ReadonlyMap<string, unknown>, key: string): string {
  const value = fields.get(key);
  return typeof value === "string" ? value.trim() : "";
}
