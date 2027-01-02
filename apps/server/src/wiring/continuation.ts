import { deliveryScopeOrigin } from "../agentRun/deliveryScopeOrigin";
import { readCoordinatorScopeOrigin } from "../checkout/codeProviderTurnRecordedState";
import { checkoutTurnParked } from "../messageQueue/threadMessageQueuePorts";
import { THREAD_PROTOCOL, THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { type FolderBoundRoute, type ThreadStream } from "@octant/contracts/thread-route";
import {
  readToolEnabledThreadWithoutFolder,
  readToolEnabledTextView,
} from "../folderless/folderlessToolAuthority";
import {
  storedUsageLimitDefaultRecords,
  UsageLimitDefaults,
  type UsageLimitStop,
} from "../usage/usageLimitDefaults";
import {
  scriptedWorkflowTurnOwner,
  type ScriptedWorkflowTurnOwnership,
} from "../scriptedWorkflows/scriptedWorkflowOwnership";
import type { ScriptedWorkflowProjection } from "../scriptedWorkflows/scriptedWorkflowProjection";
import { usageLimitDefaultCommands } from "../usage/usageLimitDefaultCommands";
import { readAggregateVersion } from "../persistence/folderlessThreadProjection";
import { INCOMING_MOVE, moveHead } from "../persistence/threadMoveOwnership";
import { randomUUID } from "node:crypto";
import {
  decodeFolderlessSubmissionId,
  decodeThreadId,
  type ThreadId,
  decodeContextSubjectRef,
  decodeProviderInstanceId,
  personalSignInRefusals,
  decodeProviderSessionId,
  decodeUtcTimestamp,
  type CodeOperationCommand,
  decodeFolderTurnId,
  decodeFolderTurnRequestId,
  LOCAL_HOST_ID,
  USAGE_RESUME_SETTLED,
  type AgentRun,
  type HostRestartRecovery,
  type HostRestartRecoveryHold,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import { Effect } from "effect";
import {
  checkoutThreadRestartResumability,
  continueCheckoutTurnsCutOffByRestart,
  createCheckoutThreadRestartContinuationAttempts,
} from "../checkout/checkoutThreadRestartContinuation";
import { CheckoutThreadServiceError } from "../checkout/checkoutThreadService";
import {
  releaseQueueBehindRestartContinuation,
  restartContinuationId,
} from "../harness/restartContinuation";
import { QUIT_HOLD_DETAIL } from "../checkout/checkoutThreadRestartContinuation";
import { harnessOffRefusal } from "../harness/octantHarnessSwitch";
import {
  continueThreadTurnsCutOffByRestart,
  HOLD_DETAIL,
  mergeRestartRecoveries,
  type ThreadRestartContinuationPorts,
} from "../harness/threadRestartContinuation";
import {
  FolderlessThreadServiceError,
  type FolderlessAttemptCutOffByRestart,
  type FolderlessThreadService,
} from "../folderless/folderlessThreadService";
import { FolderTurnServiceError, type FolderTurnService } from "../folder/folderTurnService";
import type { FolderTurnCutOffByRestart } from "../folder/folderTurnProjection";
import type { GoalLoopService } from "../goal/goalLoopService";
import type { SqliteConnection } from "../persistence/sqlitePort";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import { consumePersonQuit } from "../personQuit";
import { uncertainToolCallHold, type ToolEffectLedger } from "../toolEffects/toolEffectLedger";
import type { HarnessWiring } from "./harness";
import { createFolderlessAgentResultDeliveryPort } from "../folderless/folderlessAgentResultDeliveryPort";
import { UsageResumeService } from "../usage/usageResumeService";
import { ThreadWakeupService } from "../wakeups/threadWakeupService";
import {
  createUsageResumePorts,
  type UsageResumePortDependencies,
} from "../usage/usageResumePorts";
import { UsageLimitHandoffContinuation } from "../usage/usageLimitHandoffContinuation";
import { AgentRunDependencyScheduler } from "../agentRun/agentRunDependencyScheduler";
import { AgentRunProviderSlotScheduler } from "../agentRun/agentRunProviderSlotScheduler";
import { AgentResultDeliveryService } from "../agentRun/agentResultDeliveryService";
import { recordAgentRunResultIngestion } from "../agentRun/agentRunDelegation";
import { journalAgentResultSteered } from "../agentRun/agentResultSteeredRecord";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { continueAgentRunsCutOffByRestart } from "../agentRun/agentRunRestartContinuation";
import { continueCoordinatorWakesAfterRestart } from "../coordinator/coordinatorWakeRestartContinuation";
import {
  createAgentResultSteering,
  createCheckoutAgentResultDeliveryPort,
  createFolderAgentResultDeliveryPort,
  holdWhileHarnessOff,
} from "../agentRun/agentResultDeliveryPorts";
import { CheckoutThreadService } from "../checkout/checkoutThreadService";
import { SideTaskReportFailureWake } from "../sideTasks/sideTaskReportFailureWake";
import { SideTaskReportDeliveryService } from "../sideTasks/sideTaskReportDeliveryService";
import {
  createFolderlessSideTaskReportDeliveryPort,
  createCodeSideTaskReportDeliveryPort,
  createWorkSideTaskReportDeliveryPort,
  noteRunningParent,
} from "../sideTasks/sideTaskReportDeliveryPorts";
import { defaultShellSettings, enabledModes, stopLeftToUsageLimitHandoff } from "@octant/domain";
import type { ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { FoundationsWiring } from "./foundations";
import type { AgentRunsWiring } from "./agentRuns";
import type { HarnessStateWiring } from "./harnessState";
import {
  createFolderlessHelperQuestionDeliveryPort,
  createCodeHelperQuestionDeliveryPort,
  createWorkHelperQuestionDeliveryPort,
  HelperQuestionDeliveryService,
  turnTakesHelperQuestion,
} from "../agentRun/helperQuestionDeliveryService";
import {
  journalHelperQuestionSteered,
  steeredRecordTurnKey,
} from "../agentRun/helperQuestionSteeredRecord";
import type { WorkspaceWiring } from "./workspace";
import type { CheckoutRuntimeWiring } from "./checkoutRuntime";
import type { FolderlessThreadWiring } from "./folderlessThreads";
import type { FolderThreadWiring } from "./folderThreads";

export type ContinuationDependencies = Pick<ServerStart, "persistence"> &
  Pick<
    AuthorityWiring,
    | "agentRunParentAuthority"
    | "agentRunPersistence"
    | "agentRunsCutOffByRestart"
    | "toolEffectLedger"
    | "joinsRunningTurn"
    | "liveTurns"
  > &
  Pick<
    AgentRunsWiring,
    | "agentResultHolds"
    | "agentRunOrchestration"
    | "capacityScheduler"
    | "externalContentIngestionStore"
    | "sideTasks"
    | "sideTaskReports"
    | "threadUnfinishedWorkHost"
    | "helperQuestions"
  > &
  Pick<
    HarnessStateWiring,
    "nativeHarnessQuestions" | "onHarnessQuestionAsked" | "onHarnessQuestionSettled"
  > &
  Pick<WorkspaceWiring, "contextHarness"> &
  Pick<
    CheckoutRuntimeWiring,
    | "codeOperationRuntime"
    | "checkoutThreadService"
    | "coordinatorService"
    | "coordinatorWakes"
    | "routeCheckoutThreadService"
    | "pullRequestMergeObserver"
    | "checkoutThreadWakeupPort"
  > &
  Pick<FolderlessThreadWiring, "folderlessAttemptsCutOffByRestart" | "folderlessThreadService"> &
  Pick<HarnessWiring, "liftRestartRecovery" | "hostDrain"> &
  Pick<
    FolderThreadWiring,
    | "goalLoopService"
    | "threadMessageQueue"
    | "folderThreadService"
    | "folderTurnService"
    | "folderThreadWakeupPort"
  > &
  Pick<
    FoundationsWiring,
    | "codeBoardEventStore"
    | "folderThreadProjection"
    | "folderTurnProjection"
    | "folderTurnsCutOffByRestart"
    | "threadWakeups"
    | "usageLimitHandoffContinuation"
  >;

export function wireContinuation(deps: ContinuationDependencies) {
  const {
    agentRunOrchestration,
    agentRunParentAuthority,
    agentRunPersistence,
    capacityScheduler,
    folderlessThreadService,
    contextHarness,
    externalContentIngestionStore,
    persistence,
    routeCheckoutThreadService,
    folderThreadProjection,
    folderTurnProjection,
    folderTurnService,
    threadWakeups,
    usageLimitHandoffContinuation,
    folderThreadWakeupPort,
    checkoutThreadWakeupPort,
    hostDrain,
  } = deps;
  // An agent a person started from a side task is worded as that in every
  // delivery of its result, whichever mode or path carries it.
  const startedFromSideTask = (run: AgentRun): boolean =>
    deps.sideTasks.offerOfAgentRun(run) !== undefined;
  // Why a Work or Code thread runs no turn now although its account is set up:
  // Octant Harness is off. What the host owes the thread waits for the switch.
  const accountRefusal = (mode: FolderBoundRoute, threadId: string): string | undefined => {
    const id = decodeThreadId(threadId);
    const thread =
      mode === THREAD_ROUTE.folder
        ? folderThreadProjection.read(id)
        : persistence.readThreadWithCheckout(id);
    return thread === undefined
      ? undefined
      : harnessOffRefusal(persistence, persistence.readProviderInstance(thread.providerInstanceId));
  };
  return Effect.gen(function* () {
    // Wake-ups a thread's agent asked for: the journal is the record, the
    // service rebuilds what waits after a restart (calling missed what came
    // due while the host was down), and each due one starts its thread's
    // turn through the mode's ordinary admission.
    const threadWakeupService = new ThreadWakeupService({
      journal: persistence.journal,
      clock: () => new Date(),
      uuid: randomUUID,
      ports: {
        [THREAD_ROUTE.folder]: folderThreadWakeupPort,
        [THREAD_ROUTE.checkout]: checkoutThreadWakeupPort,
      },
      readPullRequest: deps.pullRequestMergeObserver.readPullRequest,
      readGitlabMerge: deps.pullRequestMergeObserver.readGitlabMerge,
      bindingCurrent: deps.pullRequestMergeObserver.bindingCurrent,
      refusesNewTurns: () => hostDrain.refusal() !== undefined,
      accountRefusal,
      limits: () => {
        const settings = persistence.readShellSettings()?.settings ?? defaultShellSettings();
        return {
          waitingPerThread: settings.threadWakeupsWaitingLimit,
          runMissedOnReturn: settings.threadWakeupsRunMissedOnReturn,
        };
      },
      onError: (message, error) => console.error(`[wake-ups] ${message}`, error),
    });
    const unsubscribeThreadWakeups = persistence.journal.subscribeCommitted((append) =>
      threadWakeupService.onCommittedAppend(append),
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        unsubscribeThreadWakeups();
        threadWakeupService.stop();
        threadWakeups.service = undefined;
      }),
    );
    threadWakeupService.start();
    threadWakeups.service = threadWakeupService;
    // Host-owned recovery for provider usage-limited stops: the journal record
    // is the opt-in, the projection rebuilds what is armed after a restart, and
    // every reset fires through the mode's ordinary turn admission.
    const usageResumePortDeps: UsageResumePortDependencies = {
      connection: persistence.connection,
      journal: persistence.journal,
      clock: () => new Date(),
      uuid: randomUUID,
      [THREAD_ROUTE.text]: {
        readThread: (threadId) => readToolEnabledThreadWithoutFolder(persistence, threadId),
        readThreadView: (threadId) => readToolEnabledTextView(persistence, threadId),
        execute: (input, executionContext) =>
          folderlessThreadService.execute(input, executionContext),
        compacting: (threadId) =>
          contextHarness.compactionRunning(
            decodeContextSubjectRef({ aggregateType: "thread.text", aggregateId: threadId }),
          ),
      },
      [THREAD_ROUTE.folder]: {
        compacting: (threadId) =>
          contextHarness.compactionRunning(
            decodeContextSubjectRef({ aggregateType: "thread.folder", aggregateId: threadId }),
          ),
        isEnabled: () =>
          enabledModes(
            persistence.readShellSettings()?.settings ?? defaultShellSettings(),
          ).includes(THREAD_ROUTE.folder),
        readThread: (threadId) => folderThreadProjection.read(threadId),
        listTurns: (threadId) => folderTurnProjection.listForThread(threadId),
        startFirstTurn: (windowId, input, options) =>
          folderTurnService.startFirstTurn(windowId, input, options),
        applySettled: (usageResumePayload, threadUpdate) => {
          folderThreadProjection.applyUsageResume({
            eventName: USAGE_RESUME_SETTLED,
            payload: usageResumePayload,
          });
          if (threadUpdate !== undefined) {
            folderThreadProjection.apply(threadUpdate);
          }
        },
      },
      [THREAD_ROUTE.checkout]: {
        readThread: (threadId) => persistence.readThreadWithCheckout(threadId),
        compacting: (threadId) =>
          contextHarness.compactionRunning(
            decodeContextSubjectRef({ aggregateType: "thread.checkout", aggregateId: threadId }),
          ),
        readRuntimeWorks: (threadId) => persistence.readCheckoutRuntimeWorks(threadId),
        ...(routeCheckoutThreadService.readOperationContents === undefined
          ? {}
          : { readOperationContents: routeCheckoutThreadService.readOperationContents }),
        ...(routeCheckoutThreadService.stageEvidence === undefined
          ? {}
          : { stageEvidence: routeCheckoutThreadService.stageEvidence }),
        ...(routeCheckoutThreadService.executeOperation === undefined
          ? {}
          : (() => {
              const execute = routeCheckoutThreadService.executeOperation;
              return {
                executeOperation: (
                  windowId: Parameters<typeof execute>[0],
                  command: Parameters<typeof execute>[1],
                  options?: Parameters<typeof execute>[2],
                ) => execute(windowId, command, { ...options, coordinatorHostTurn: true }),
              };
            })()),
      },
      agentRun: {
        readRun: (runId) => agentRunPersistence.getById(runId),
        liveAuthority: agentRunParentAuthority,
        resume: (runId, expectedVersion, liveAuthority) =>
          agentRunOrchestration.resume(runId, expectedVersion, liveAuthority, {
            resolveLiveAuthority: () => {
              const run = agentRunPersistence.getById(runId);
              return run === undefined ? undefined : agentRunParentAuthority(run);
            },
          }),
        applySettled: (settled) => agentRunPersistence.applyUsageResumeSettled(settled),
      },
    };
    const usageResumeService = new UsageResumeService({
      ownedTurn: (aggregateType, record) =>
        (aggregateType === "thread.folder" || aggregateType === "thread.checkout") &&
        scriptedWorkflowStopOwnership(persistence.scriptedWorkflowProjection, {
          mode: aggregateType === "thread.folder" ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout,
          threadId: record.threadId,
          turnId: record.turnId,
        }) === "owned",
      refusesNewTurns: () => hostDrain.refusal() !== undefined,
      journal: persistence.journal,
      connection: persistence.connection,
      clock: () => new Date(),
      uuid: randomUUID,
      ports: createUsageResumePorts(usageResumePortDeps),
      onError: (message, error) => console.error(`[usage-resume] ${message}`, error),
    });
    const unsubscribeUsageResume = persistence.journal.subscribeCommitted((append) =>
      usageResumeService.onCommittedAppend(append),
    );
    // Armed timers can sit hours out; both must go down with the server or a
    // late fire would read and append against a closed store.
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        unsubscribeUsageResume();
        usageResumeService.stop();
      }),
    );
    usageResumeService.start();
    // "And continue there": a handoff the person asked to continue sends the
    // stopped message once on the named account, through the same ports.
    const handoffContinuation = new UsageLimitHandoffContinuation({
      ports: usageResumePortDeps,
      refusesNewTurns: () => hostDrain.refusal() !== undefined,
      refusesUnattendedRuns: (providerInstanceId) =>
        personalSignInRefusals(
          persistence.readProviderInstance(decodeProviderInstanceId(providerInstanceId)),
        )?.refusesUnattendedRuns,
      record: (stop, continuation) => {
        if (stop.mode === THREAD_ROUTE.text) {
          folderlessThreadService.recordUsageLimitContinuation(
            decodeThreadId(stop.threadId),
            stop.stopId,
            continuation,
          );
        } else if (stop.mode === THREAD_ROUTE.folder) {
          deps.folderThreadService.recordUsageLimitContinuation(
            decodeThreadId(stop.threadId),
            stop.stopId,
            continuation,
          );
        } else if (deps.checkoutThreadService instanceof CheckoutThreadService) {
          deps.checkoutThreadService.recordUsageLimitContinuation(
            decodeThreadId(stop.threadId),
            stop.stopId,
            continuation,
          );
        }
      },
      clock: () => new Date(),
      onError: (message, error) => console.error(`[usage-limit continuation] ${message}`, error),
    });
    usageLimitHandoffContinuation.continueAfter = (stop) => handoffContinuation.continueAfter(stop);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        usageLimitHandoffContinuation.continueAfter = undefined;
      }),
    );
    // The person's usage-limit defaults: arm the resume or the snooze on
    // every usage-limited stop, whoever started the turn, through each mode's
    // ordinary command, as the host. The resume then fires through the
    // scheduler above.
    const usageLimitDefaults = new UsageLimitDefaults({
      // A turn a purge released from its run is the person's, with every
      // automatic action off: the stop is offered to the person, never armed.
      ownedTurn: (stop) =>
        (stop.mode === THREAD_ROUTE.folder || stop.mode === THREAD_ROUTE.checkout) &&
        scriptedWorkflowStopOwnership(persistence.scriptedWorkflowProjection, {
          mode: stop.mode,
          threadId: stop.threadId,
          turnId: stop.turnId,
        }) !== "not-owned",
      settings: () => {
        const settings = persistence.readShellSettings()?.settings ?? defaultShellSettings();
        return {
          resumeAtReset: settings.usageLimitResumeAtResetByDefault === true,
          snoozeUntilReset: settings.usageLimitSnoozeUntilResetByDefault === true,
        };
      },
      // A default the person cancelled stays cancelled across a restart.
      records: storedUsageLimitDefaultRecords(deps.persistence.connection, () =>
        new Date().toISOString(),
      ),
      isStale: (error) =>
        typeof error === "object" &&
        error !== null &&
        "failure" in error &&
        (error as { readonly failure?: { readonly category?: unknown } }).failure?.category ===
          "stale",
      providerInstanceOf: (mode, threadId) => {
        const providerInstanceId =
          mode === THREAD_ROUTE.text
            ? readToolEnabledThreadWithoutFolder(persistence, decodeThreadId(threadId))
                ?.providerInstanceId
            : mode === THREAD_ROUTE.folder
              ? folderThreadProjection.read(decodeThreadId(threadId))?.providerInstanceId
              : persistence.readThreadWithCheckout(decodeThreadId(threadId))?.providerInstanceId;
        return providerInstanceId === undefined ? undefined : String(providerInstanceId);
      },
      // The stop id is the one the handoff records: the folderless attempt, the
      // Folder turn, the Code provider-turn operation.
      leftToAccountHandoff: (stop) => {
        const stopId = stop.attemptId ?? stop.turnId;
        const current =
          stop.mode === THREAD_ROUTE.text
            ? readToolEnabledThreadWithoutFolder(persistence, decodeThreadId(stop.threadId))
            : stop.mode === THREAD_ROUTE.folder
              ? folderThreadProjection.read(decodeThreadId(stop.threadId))
              : persistence.readThreadWithCheckout(decodeThreadId(stop.threadId));
        if (current === undefined) return false;
        const target = current.usageLimitHandoff?.providerInstanceId;
        return stopLeftToUsageLimitHandoff({
          thread: current,
          stopId,
          // Chat's handoff stays put while a model pool is on; Work and Code have none.
          modelPoolOn: "multiModelPool" in current && current.multiModelPool !== undefined,
          from: persistence.readProviderInstance(current.providerInstanceId),
          to: target === undefined ? undefined : persistence.readProviderInstance(target),
        });
      },
      refusesHostContinuations: (providerInstanceId) =>
        personalSignInRefusals(
          persistence.readProviderInstance(decodeProviderInstanceId(providerInstanceId)),
        )?.refusesUnattendedRuns !== undefined,
      clock: () => new Date(),
      ...usageLimitDefaultCommands({
        hostScope: ROUTINE_HOST_SCOPE_ID,
        readVersion: (aggregateType, threadId) =>
          readAggregateVersion(persistence.connection, aggregateType, threadId),
        [THREAD_ROUTE.text]: {
          execute: (input, context) => folderlessThreadService.execute(input, context),
        },
        [THREAD_ROUTE.folder]: {
          execute: (windowId, input, context) =>
            deps.folderThreadService.execute(windowId, input, context),
        },
        [THREAD_ROUTE.checkout]: {
          execute: (windowId, input, signal, context) =>
            deps.checkoutThreadService.execute(windowId, input, signal, context),
        },
      }),
      onError: (message, error) => console.error(`[usage-limit defaults] ${message}`, error),
    });
    const unsubscribeUsageLimitDefaults = persistence.journal.subscribeCommitted((append) =>
      usageLimitDefaults.onCommittedAppend(append),
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => unsubscribeUsageLimitDefaults()));
    // The parent's newest turn, as its steered records name it: a folderless turn
    // id, a Work request id, or a Code operation id.
    const newestTurnKey = (mode: string, threadId: string): string | undefined => {
      const key =
        mode === THREAD_ROUTE.text
          ? readToolEnabledTextView(persistence, decodeThreadId(threadId))?.turns.at(-1)?.id
          : mode === THREAD_ROUTE.folder
            ? folderTurnProjection.latestForThread(decodeThreadId(threadId))?.requestId
            : mode === THREAD_ROUTE.checkout
              ? persistence.journal.latestThreadEvents({
                  aggregateType: THREAD_PROTOCOL.checkoutOperation,
                  threadId,
                  kind: "conversation-turn-started",
                  limit: 1,
                })[0]?.aggregateId
              : undefined;
      return key === undefined ? undefined : String(key);
    };
    // What holds a folder thread and ends by itself, so a host turn waits it out.
    const folderThreadBusy = (threadId: ThreadId): boolean =>
      folderTurnService.isTurnActive(threadId) ||
      folderTurnService.isTurnStarting(threadId) ||
      contextHarness.compactionRunning(
        decodeContextSubjectRef({ aggregateType: "thread.folder", aggregateId: threadId }),
      );
    // A finished subagent run owes its parent thread a journaled turn carrying
    // its result. The service watches committed appends and dispatches through
    // each mode's ordinary turn admission — the mark on that turn is what
    // keeps a replayed delivery from minting a second one.
    const helperDeliveryOptions = (command: CodeOperationCommand) => ({
      coordinatorHostTurn: true as const,
      coordinatorScopeOrigin: deliveryScopeOrigin(
        command.kind === "start-provider-turn" ? command.delivery : undefined,
        (runId) => agentRunPersistence.scopeOriginOf(runId),
      ),
    });
    // A helper's words hold the origin of the turn that started it, less what
    // a lesser sender took from it.
    const helperWordsJoin = (run: AgentRun) =>
      deps.joinsRunningTurn(String(run.parentThreadId), agentRunPersistence.scopeOriginOf(run.id));
    const agentResultDeliveryService = new AgentResultDeliveryService({
      journal: persistence.journal,
      agentRuns: agentRunPersistence,
      clock: () => new Date(),
      recordResultIngestion: (run) =>
        recordAgentRunResultIngestion(
          (input) => externalContentIngestionStore.record(input),
          run,
          randomUUID,
        ),
      steer: createAgentResultSteering({
        liveTurn: (threadId) => deps.liveTurns.connection(threadId),
        resultText: (id) => agentRunPersistence.resultText(id),
        joins: helperWordsJoin,
        startedFromSideTask,
        // The turn that took the results is the parent's newest: it was
        // running when the runtime accepted them.
        recordSteered: (runs, message) => {
          const run = runs[0];
          if (run === undefined) return;
          const threadId = String(run.parentThreadId);
          const turnKey = newestTurnKey(run.workspaceReceipt.mode, threadId);
          if (turnKey === undefined) return;
          const record = journalAgentResultSteered(persistence.journal, {
            runs,
            body: message,
            turnKey: String(turnKey),
            steeredAt: new Date().toISOString(),
            uuid: randomUUID,
            actorId: OCTANT_LOCAL_ACTOR_ID,
          });
          // Work keeps its turns in memory; the journal rebuilds them at start.
          if (run.workspaceReceipt.mode === THREAD_ROUTE.folder)
            folderTurnProjection.applySteered(record);
        },
      }),
      ports: {
        [THREAD_ROUTE.text]: holdWhileHarnessOff(
          createFolderlessAgentResultDeliveryPort({
            readThread: (threadId) => readToolEnabledThreadWithoutFolder(persistence, threadId),
            [THREAD_ROUTE.text]: folderlessThreadService,
          }),
        ),
        [THREAD_ROUTE.folder]: holdWhileHarnessOff(
          createFolderAgentResultDeliveryPort({
            uuid: randomUUID,
            resultText: (id) => agentRunPersistence.resultText(id),
            startedFromSideTask,
            isEnabled: () =>
              enabledModes(
                persistence.readShellSettings()?.settings ?? defaultShellSettings(),
              ).includes(THREAD_ROUTE.folder),
            readThread: (threadId) => folderThreadProjection.read(threadId),
            busy: folderThreadBusy,
            startFirstTurn: (windowId, input) => folderTurnService.startFirstTurn(windowId, input),
          }),
          (threadId) => accountRefusal(THREAD_ROUTE.folder, threadId),
        ),
        [THREAD_ROUTE.checkout]: holdWhileHarnessOff(
          createCheckoutAgentResultDeliveryPort({
            uuid: randomUUID,
            resultText: (id) => agentRunPersistence.resultText(id),
            startedFromSideTask,
            readThread: (threadId) => persistence.readThreadWithCheckout(threadId),
            compacting: (threadId) =>
              contextHarness.compactionRunning(
                decodeContextSubjectRef({
                  aggregateType: "thread.checkout",
                  aggregateId: threadId,
                }),
              ),
            ...(routeCheckoutThreadService.stageEvidence === undefined
              ? {}
              : { stageEvidence: routeCheckoutThreadService.stageEvidence }),
            ...(routeCheckoutThreadService.executeOperation === undefined
              ? {}
              : (() => {
                  const execute = routeCheckoutThreadService.executeOperation;
                  return {
                    executeOperation: (
                      windowId: Parameters<typeof execute>[0],
                      command: Parameters<typeof execute>[1],
                    ) => execute(windowId, command, helperDeliveryOptions(command)),
                  };
                })()),
          }),
          (threadId) => accountRefusal(THREAD_ROUTE.checkout, threadId),
        ),
      },
      onError: (message, error) => console.error(`[agent-run-delivery] ${message}`, error),
    });
    const unsubscribeAgentResultDelivery = persistence.journal.subscribeCommitted((append) =>
      agentResultDeliveryService.onCommittedAppend(append),
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        unsubscribeAgentResultDelivery();
        agentResultDeliveryService.stop();
      }),
    );
    agentResultDeliveryService.start();
    deps.agentResultHolds.read = (run) => agentResultDeliveryService.heldDetail(run);
    // The turn as `wait` records it: a folder turn by its turn id, which its
    // steered records name by request id instead.
    const helperQuestionTurn = (run: AgentRun): string | undefined => {
      const threadId = String(run.parentThreadId);
      const live = deps.liveTurns.connection(threadId);
      if (!turnTakesHelperQuestion(live)) return undefined;
      return run.workspaceReceipt.mode === THREAD_ROUTE.folder
        ? folderTurnProjection.latestForThread(decodeThreadId(threadId))?.turnId
        : newestTurnKey(run.workspaceReceipt.mode, threadId);
    };
    // A helper's question reaches its parent agent: steered into a running
    // turn that takes a note, or as one wake turn once the parent is idle.
    const helperQuestionDelivery = new HelperQuestionDeliveryService({
      getRun: (runId) => agentRunPersistence.getById(runId),
      pending: (threadId, requestId) => deps.nativeHarnessQuestions.owns(threadId, requestId),
      note: (run, requestId) => deps.helperQuestions.question(run, requestId),
      markParent: (run, requestId) => deps.helperQuestions.markQuestion(run, requestId),
      steerableTurn: helperQuestionTurn,
      reportedInTurn: (entry, turnKey) =>
        deps.helperQuestions.reportedInTurn(entry.run, entry.requestId, turnKey),
      steer: async (entry, turnKey, message) => {
        const threadId = String(entry.run.parentThreadId);
        const live = deps.liveTurns.connection(threadId);
        const steer = live?.connection.steer;
        if (live === undefined || steer === undefined || !turnTakesHelperQuestion(live))
          return "not-steered";
        // The pass read its turn before it marked and composed this note; a
        // turn that ended since would file the note under the wrong turn.
        const liveTurn = helperQuestionTurn(entry.run);
        if (liveTurn === undefined) return "not-steered";
        if (liveTurn !== turnKey) return "turn-changed";
        if (!helperWordsJoin(entry.run)) return "not-steered";
        // The runtime frames a host-relayed helper's words apart from the person's.
        const outcome = await Effect.runPromise(
          steer({ sessionId: live.sessionId, message, source: "agent-result" }).pipe(
            Effect.catch(() => Effect.succeed("unsupported" as const)),
          ),
        );
        if (outcome !== "steered") return "not-steered";
        const recordKey = steeredRecordTurnKey(
          entry.run.workspaceReceipt.mode,
          turnKey,
          entry.run.workspaceReceipt.mode === THREAD_ROUTE.folder
            ? folderTurnProjection.listForThread(decodeThreadId(threadId)).map((turn) => ({
                turnId: String(turn.turnId),
                requestId: String(turn.requestId),
              }))
            : [],
        );
        if (recordKey === undefined) return "steered";
        try {
          const record = journalHelperQuestionSteered(persistence.journal, {
            threadId: entry.run.parentThreadId,
            turnKey: recordKey,
            runId: entry.run.id,
            requestId: entry.requestId,
            steeredAt: new Date().toISOString(),
            uuid: randomUUID,
            actorId: OCTANT_LOCAL_ACTOR_ID,
          });
          // Work keeps its turns in memory; the journal rebuilds them at start.
          if (entry.run.workspaceReceipt.mode === THREAD_ROUTE.folder)
            folderTurnProjection.applySteeredQuestion(record);
        } catch (error) {
          // The runtime already took the note; only the transcript line is lost.
          console.error("[helper-question] The steered note was not recorded.", error);
        }
        return "steered";
      },
      ports: {
        [THREAD_ROUTE.text]: createFolderlessHelperQuestionDeliveryPort({
          readThread: (threadId) => readToolEnabledThreadWithoutFolder(persistence, threadId),
          [THREAD_ROUTE.text]: folderlessThreadService,
        }),
        [THREAD_ROUTE.folder]: createWorkHelperQuestionDeliveryPort({
          uuid: randomUUID,
          isEnabled: () =>
            enabledModes(
              persistence.readShellSettings()?.settings ?? defaultShellSettings(),
            ).includes(THREAD_ROUTE.folder),
          readThread: (threadId) => folderThreadProjection.read(threadId),
          startFirstTurn: (windowId, input) => folderTurnService.startFirstTurn(windowId, input),
          turnDeliveryMarks: (threadId) =>
            folderTurnProjection
              .listForThread(decodeThreadId(threadId))
              .flatMap((turn) => (turn.delivery === undefined ? [] : [turn.delivery])),
        }),
        [THREAD_ROUTE.checkout]: createCodeHelperQuestionDeliveryPort({
          uuid: randomUUID,
          isEnabled: () =>
            enabledModes(
              persistence.readShellSettings()?.settings ?? defaultShellSettings(),
            ).includes(THREAD_ROUTE.checkout),
          readThread: (threadId) => persistence.readThreadWithCheckout(threadId),
          turnDeliveryMarks: (threadId) => {
            const history = deps.codeBoardEventStore.historyForThread(decodeThreadId(threadId));
            if (history.status !== "ok") return undefined;
            return history.frames.flatMap(({ event }) =>
              event.kind === "conversation-turn-started" && event.delivery !== undefined
                ? [event.delivery]
                : [],
            );
          },
          busy: (threadId) =>
            deps.codeOperationRuntime?.turnInProgress?.(String(threadId)) === true ||
            contextHarness.compactionRunning(
              decodeContextSubjectRef({ aggregateType: "thread.checkout", aggregateId: threadId }),
            ),
          ...(routeCheckoutThreadService.stageEvidence === undefined
            ? {}
            : { stageEvidence: routeCheckoutThreadService.stageEvidence }),
          ...(routeCheckoutThreadService.executeOperation === undefined
            ? {}
            : (() => {
                const execute = routeCheckoutThreadService.executeOperation;
                return {
                  executeOperation: (
                    windowId: Parameters<typeof execute>[0],
                    command: Parameters<typeof execute>[1],
                  ) => execute(windowId, command, helperDeliveryOptions(command)),
                };
              })()),
        }),
      },
      clock: () => new Date(),
      onError: (message, error) => console.error(`[helper-question] ${message}`, error),
    });
    deps.onHarnessQuestionAsked(({ threadId, question }) => {
      if (question.source !== undefined)
        helperQuestionDelivery.asked({
          threadId,
          runId: question.source.runId,
          requestId: String(question.id),
        });
    });
    deps.onHarnessQuestionSettled((input) => helperQuestionDelivery.settled(input));
    const unsubscribeHelperQuestions = persistence.journal.subscribeCommitted((append) =>
      helperQuestionDelivery.onCommittedAppend(append),
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        unsubscribeHelperQuestions();
        helperQuestionDelivery.stop();
      }),
    );
    // A turn that ends in a side-task child owes its offering thread a
    // journaled turn carrying the report. The service watches committed
    // appends and dispatches through each mode's ordinary turn admission —
    // the mark on that turn is what keeps a replayed delivery from minting a
    // second one, and a parent that can never take the reports settles them
    // as refused rather than retrying forever.
    const compacting = (aggregateType: ThreadStream, threadId: string): boolean =>
      contextHarness.compactionRunning(
        decodeContextSubjectRef({ aggregateType, aggregateId: threadId }),
      );
    const checkoutTurnInProgress = (threadId: string): boolean =>
      deps.codeOperationRuntime?.turnInProgress?.(threadId) === true;
    const sideTaskReportDeliveryService = new SideTaskReportDeliveryService({
      journal: persistence.journal,
      reports: deps.sideTaskReports,
      clock: () => new Date(),
      childDeleted: (childThreadId) => {
        const lifecycle = persistence.readThreadWithoutFolder(
          decodeThreadId(childThreadId),
        )?.lifecycle;
        return lifecycle === "deleting" || lifecycle === "deleted";
      },
      ports: {
        [THREAD_ROUTE.text]: noteRunningParent(
          createFolderlessSideTaskReportDeliveryPort({
            readThread: (threadId) => readToolEnabledThreadWithoutFolder(persistence, threadId),
            readThreadView: (threadId) => readToolEnabledTextView(persistence, threadId),
            [THREAD_ROUTE.text]: folderlessThreadService,
          }),
          (threadId) =>
            folderlessThreadService.isTurnActive(decodeThreadId(threadId)) ||
            compacting("thread.text", threadId),
        ),
        [THREAD_ROUTE.folder]: noteRunningParent(
          createWorkSideTaskReportDeliveryPort({
            uuid: randomUUID,
            isEnabled: () =>
              enabledModes(
                persistence.readShellSettings()?.settings ?? defaultShellSettings(),
              ).includes(THREAD_ROUTE.folder),
            readThread: (threadId) => folderThreadProjection.read(threadId),
            busy: folderThreadBusy,
            listTurns: (threadId) => folderTurnProjection.listForThread(threadId),
            startFirstTurn: (windowId, input) => folderTurnService.startFirstTurn(windowId, input),
          }),
          (threadId) => {
            const status = folderTurnProjection
              .listForThread(decodeThreadId(threadId))
              .at(-1)?.status;
            return (
              status === "accepted" || status === "running" || compacting("thread.folder", threadId)
            );
          },
        ),
        [THREAD_ROUTE.checkout]: noteRunningParent(
          createCodeSideTaskReportDeliveryPort({
            uuid: randomUUID,
            readThread: (threadId) => persistence.readThreadWithCheckout(threadId),
            busy: (threadId) => checkoutTurnInProgress(String(threadId)),
            compacting: (threadId) => compacting("thread.checkout", String(threadId)),
            turnDeliveryMarks: (threadId) => {
              const history = deps.codeBoardEventStore.historyForThread(decodeThreadId(threadId));
              if (history.status !== "ok")
                throw new Error("Thread delivery history is unavailable.");
              return history.frames.flatMap(({ event }) =>
                event.kind === "conversation-turn-started" && event.delivery !== undefined
                  ? [event.delivery]
                  : [],
              );
            },
            ...(routeCheckoutThreadService.stageEvidence === undefined
              ? {}
              : { stageEvidence: routeCheckoutThreadService.stageEvidence }),
            ...(routeCheckoutThreadService.executeOperation === undefined
              ? {}
              : (() => {
                  const execute = routeCheckoutThreadService.executeOperation;
                  return {
                    executeOperation: (
                      windowId: Parameters<typeof execute>[0],
                      command: Parameters<typeof execute>[1],
                    ) => execute(windowId, command, { coordinatorHostTurn: true }),
                  };
                })()),
          }),
          (threadId) => checkoutTurnInProgress(threadId) || compacting("thread.checkout", threadId),
        ),
      },
      onError: (message, error) => console.error(`[side-task-report] ${message}`, error),
    });
    const unsubscribeSideTaskReportDelivery = persistence.journal.subscribeCommitted((append) =>
      sideTaskReportDeliveryService.onCommittedAppend(append),
    );
    const reportFailureWake = new SideTaskReportFailureWake({
      folderlessTurnMark: (threadId, turnId) =>
        readToolEnabledTextView(persistence, threadId)?.turns.find(
          (turn) => String(turn.id) === turnId,
        )?.delivery,
      folderTurnMark: (requestId) => folderTurnProjection.lookup(requestId)?.delivery,
      checkoutTurnMark: (threadId, operationId) => {
        // A turn journals its start before anything its provider does.
        const opening = deps.codeBoardEventStore.replay({
          threadId,
          operationId,
          afterCursor: 0,
          limit: 256,
        });
        if (opening.status !== "ok") return undefined;
        for (const { event } of opening.frames) {
          if (event.kind === "conversation-turn-started") return event.delivery;
        }
        return undefined;
      },
      wakeFolderlessThread: (threadId) => folderlessThreadService.noteReportTurnFailed(threadId),
      wakeWork: (threadId) => deps.folderThreadService.noteReportTurnFailed(threadId),
      wakeCode: (threadId) => {
        if (deps.checkoutThreadService instanceof CheckoutThreadService)
          deps.checkoutThreadService.noteReportTurnFailed(threadId);
      },
      onError: (message, error) => console.error(`[side-task-report] ${message}`, error),
    });
    const unsubscribeReportFailureWake = persistence.journal.subscribeCommitted((append) =>
      reportFailureWake.onCommittedEvents(append.events),
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        unsubscribeReportFailureWake();
        unsubscribeSideTaskReportDelivery();
        sideTaskReportDeliveryService.stop();
      }),
    );
    deps.threadUnfinishedWorkHost.reportsHeld = (parentThreadId) =>
      sideTaskReportDeliveryService.heldFor(parentThreadId);
    sideTaskReportDeliveryService.start();
    const agentRunDependencyScheduler = new AgentRunDependencyScheduler({
      agentRuns: agentRunPersistence,
      orchestration: agentRunOrchestration,
      onError: (message, error) => console.error(`[agent-run-dependencies] ${message}`, error),
    });
    const unsubscribeAgentRunDependencies = persistence.journal.subscribeCommitted((append) =>
      agentRunDependencyScheduler.onCommittedAppend(append),
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => unsubscribeAgentRunDependencies()));
    agentRunDependencyScheduler.start();
    // A helper the provider had no free slot for waits and starts when one
    // frees, so it is asked again whenever a turn ends and while it waits.
    const agentRunProviderSlotScheduler = new AgentRunProviderSlotScheduler({
      orchestration: agentRunOrchestration,
      onCapacityFreed: (listener) => capacityScheduler.onCapacityFreed(listener),
      onError: (message, error) => console.error(`[agent-run-provider-slots] ${message}`, error),
    });
    const unsubscribeAgentRunProviderSlots = persistence.journal.subscribeCommitted((append) =>
      agentRunProviderSlotScheduler.onCommittedAppend(append),
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        unsubscribeAgentRunProviderSlots();
        agentRunProviderSlotScheduler.stop();
      }),
    );
    agentRunProviderSlotScheduler.start();
    const restart = startRestartContinuation(deps);
    return {
      restartRecovery: restart.summary,
      restartContinuationSettled: restart.settled,
      usageResetValid: (stop: Omit<UsageLimitStop, "mode">) =>
        usageLimitDefaults.resetValid({ mode: THREAD_ROUTE.folder, ...stop }),
      codeUsageResetValid: (stop: Omit<UsageLimitStop, "mode">) =>
        usageLimitDefaults.resetValid({ mode: THREAD_ROUTE.checkout, ...stop }),
      cutOffToolCallHold: cutOffToolCallHold(deps),
    };
  });
}

/**
 * Continues, as the host, the turns the previous host was running when it
 * stopped, in every mode (docs/design/journal-and-replay.md, restart recovery). It runs
 * once per start, after the queues have recovered, and answers the summary
 * the restart notice reads.
 */
function startRestartContinuation(deps: ContinuationDependencies): {
  readonly summary: () => HostRestartRecovery | undefined;
  /** Every mode's restart path has decided its cut-off turns. */
  readonly settled: Promise<void>;
} {
  // Read and removed on every start, whether or not anything was cut off, so
  // a quit with nothing running holds nothing after a later crash.
  const quitByPerson = consumePersonQuit(deps.persistence.dataDirectory);
  void settleStrandedCheckoutTurns(deps).catch((error: unknown) => {
    console.error("[restart-continuation] A stranded turn could not be settled.", error);
  });
  // Read before anything this start wakes can append a newer frame.
  const openWakes = deps.coordinatorWakes.open();
  if (
    deps.persistence.checkoutTurnsCutOffByRestart.length === 0 &&
    deps.folderlessAttemptsCutOffByRestart.length === 0 &&
    deps.folderTurnsCutOffByRestart.length === 0 &&
    deps.goalLoopService.runningLoopThreads().length === 0 &&
    deps.agentRunsCutOffByRestart.length === 0 &&
    openWakes.length === 0
  )
    return { summary: () => undefined, settled: Promise.resolve() };
  let summary: HostRestartRecovery | undefined;
  const settled = <T>(promise: Promise<T>, mode: string) =>
    promise.catch((error: unknown) => {
      console.error(`[restart-continuation] ${mode} recovery did not finish.`, error);
      return undefined;
    });
  const uncertainToolCall = cutOffToolCallHold(deps);
  const decided = (async () => {
    const checkoutResult = await settled(continueCheckoutTurns(deps, quitByPerson), "Checkout");
    const textResult = await settled(
      continueFolderlessTurns({
        cutOff: deps.folderlessAttemptsCutOffByRestart,
        quitByPerson,
        service: deps.folderlessThreadService,
        enabled: () =>
          deps.persistence.readFolderlessSettings()?.settings.restartContinuation !== false,
        connection: deps.persistence.connection,
        liftHarnessRecovery: (threadId) => deps.liftRestartRecovery(threadId),
        uncertainToolCall,
        releaseQueue: (threadId) =>
          releaseQueueBehindRestartContinuation(deps.threadMessageQueue, {
            scopeId: ROUTINE_HOST_SCOPE_ID,
            threadId,
            mode: THREAD_ROUTE.text,
          }),
      }),
      "Text thread",
    );
    const folderResult = await settled(
      continueFolderTurns({
        cutOff: deps.folderTurnsCutOffByRestart,
        quitByPerson,
        folderTurns: deps.folderTurnService,
        goalLoops: deps.goalLoopService,
        readThread: (threadId) => deps.folderThreadProjection.read(threadId),
        // A released turn's cut-off is recorded and offered to the person;
        // nothing continues it on its own.
        ownsTurn: (cut) =>
          scriptedWorkflowTurnOwner(
            deps.persistence.scriptedWorkflowProjection,
            {
              mode: THREAD_ROUTE.folder,
              requestId: String(cut.requestId),
              turnId: String(cut.settlement.turnId),
            },
            String(cut.threadId),
          ).status !== "not-owned",
        enabled: () => deps.folderThreadProjection.settings()?.restartContinuation !== false,
        modeEnabled: () =>
          enabledModes(
            deps.persistence.readShellSettings()?.settings ?? defaultShellSettings(),
          ).includes(THREAD_ROUTE.folder),
        accountRefusal: (thread) =>
          harnessOffRefusal(
            deps.persistence,
            deps.persistence.readProviderInstance(thread.providerInstanceId),
          ),
        connection: deps.persistence.connection,
        liftHarnessRecovery: (threadId) => deps.liftRestartRecovery(threadId),
        uncertainToolCall,
        releaseQueue: (threadId) =>
          releaseQueueBehindRestartContinuation(deps.threadMessageQueue, {
            scopeId: ROUTINE_HOST_SCOPE_ID,
            threadId,
            mode: THREAD_ROUTE.folder,
          }),
      }),
      "Folder thread",
    );
    // After the threads, so a parent thread's own continuation is admitted
    // before its children resume under its live authority.
    const agentRuns = await settled(continueAgentRuns(deps, quitByPerson), "Subagent");
    // After Code, so a wake never starts beside its thread's own continuation
    // and waits with a thread Code recovery held.
    const wakes = await settled(
      continueCoordinatorWakesAfterRestart({
        quitByPerson,
        open: openWakes,
        enabled: () =>
          deps.persistence.readCheckoutSettings()?.settings.restartContinuation !== false,
        modeEnabled: () =>
          enabledModes(
            deps.persistence.readShellSettings()?.settings ?? defaultShellSettings(),
          ).includes(THREAD_ROUTE.checkout),
        optedOut: (threadId) => {
          try {
            return (
              deps.persistence.readThreadWithCheckout(decodeThreadId(threadId))
                ?.restartContinuationOff === true
            );
          } catch {
            return false;
          }
        },
        heldByCode: new Set(
          (checkoutResult?.held ?? [])
            .filter(
              (entry: HostRestartRecovery["held"][number]) => entry.mode === THREAD_ROUTE.checkout,
            )
            .map((entry: HostRestartRecovery["held"][number]) => entry.threadId),
        ),
        attempts: createCheckoutThreadRestartContinuationAttempts(deps.persistence.connection),
        coordinator: deps.coordinatorService,
      }),
      "Coordinator wake",
    );
    summary = mergeRestartRecoveries(decodeUtcTimestamp(new Date().toISOString()), [
      checkoutResult,
      textResult,
      folderResult,
      agentRuns,
      wakes,
    ]);
  })();
  return { summary: () => summary, settled: decided };
}

/** What continuing Chat answers after a restart reads and does. */
/** A turn a restart cut off, as its mode names it: a Code operation, a folderless attempt, a folder turn request. */
interface CutOffTurn {
  readonly threadId: string;
  readonly turnId: string;
}

/**
 * Why a cut-off turn waits for a tool call nobody saw finish: one of its own,
 * or one of a child run of its thread that this start also found cut off. A
 * child runs its tools outside the turn that started it, and continuing the
 * parent could start the same child work again.
 */
export function cutOffToolCallHold(deps: {
  readonly agentRunsCutOffByRestart: ReadonlyArray<Pick<AgentRun, "id" | "parentThreadId">>;
  readonly toolEffectLedger: Pick<ToolEffectLedger, "certainty">;
}): (turn: CutOffTurn) => string | undefined {
  return (turn) => {
    const own = uncertainToolCallHold(deps.toolEffectLedger.certainty(turn.turnId));
    if (own !== undefined) return own;
    for (const run of deps.agentRunsCutOffByRestart) {
      if (String(run.parentThreadId) !== turn.threadId) continue;
      const child = uncertainToolCallHold(deps.toolEffectLedger.certainty(String(run.id)), "child");
      if (child !== undefined) return child;
    }
    return undefined;
  };
}

export interface FolderlessThreadRestartContinuationDependencies {
  readonly cutOff: ReadonlyArray<FolderlessAttemptCutOffByRestart>;
  /** The previous host stopped because a person quit it (personQuit.ts). */
  readonly quitByPerson: boolean;
  readonly service: Pick<
    FolderlessThreadService,
    "read" | "execute" | "restartContinuationReadiness"
  >;
  /** Settings › Threads › Continue after restart. */
  readonly enabled: () => boolean;
  /** The store the crash-loop guard counts in. */
  readonly connection: SqliteConnection;
  /** Lifts the thread's harness session out of its restart recovery (threadRestartContinuation.ts). */
  readonly liftHarnessRecovery: ThreadRestartContinuationPorts["liftHarnessRecovery"];
  /** Why the cut-off turn must wait for a tool call nobody saw finish. */
  readonly uncertainToolCall: (turn: CutOffTurn) => string | undefined;
  readonly releaseQueue: (threadId: string) => Promise<void>;
}

/** Continues text replies interrupted by a host restart. */
export function continueFolderlessTurns(deps: FolderlessThreadRestartContinuationDependencies) {
  const { service, cutOff } = deps;
  const byAttempt = new Map(cutOff.map((cut) => [String(cut.attemptId), cut] as const));
  return continueThreadTurnsCutOffByRestart({
    mode: THREAD_ROUTE.text,
    quitByPerson: deps.quitByPerson,
    cutOff: cutOff.map((cut) => ({
      threadId: String(cut.threadId),
      turnId: String(cut.attemptId),
    })),
    readiness: (turn) => {
      const cut = byAttempt.get(turn.turnId);
      return cut === undefined ? { kind: "settled" } : service.restartContinuationReadiness(cut);
    },
    enabled: deps.enabled,
    attempts: createCheckoutThreadRestartContinuationAttempts(deps.connection),
    liftHarnessRecovery: deps.liftHarnessRecovery,
    uncertainToolCall: (turn) => deps.uncertainToolCall(turn),
    // A host continuation is an ordinary send under its one submission
    // identity: a repeated recovery finds the turn the first one made, and
    // the send's own admission rechecks the thread's authority and spend.
    dispatch: (turn, continuation, prompt) =>
      new Promise((resolve) => {
        const refused = (detail: string) => resolve({ kind: "refused", detail });
        let thread;
        try {
          thread = service.read(decodeThreadId(turn.threadId)).thread;
        } catch {
          refused("The thread is unavailable.");
          return;
        }
        service
          .execute(
            {
              kind: THREAD_COMMAND.text.sendTurn,
              threadId: thread.id,
              expectedVersion: thread.version,
              prompt,
              submissionId: decodeFolderlessSubmissionId(continuation),
            },
            {
              sender: { kind: "wake" },
              onTurnAccepted: () => resolve({ kind: "dispatched" }),
            },
          )
          .then(
            () => resolve({ kind: "dispatched" }),
            (error: unknown) =>
              refused(
                error instanceof FolderlessThreadServiceError
                  ? error.failure.message
                  : "The continuation could not start.",
              ),
          );
      }),
    releaseQueue: deps.releaseQueue,
  });
}

/** What continuing folder turns after a restart reads and does. */
export interface FolderThreadRestartContinuationDependencies {
  readonly cutOff: ReadonlyArray<FolderTurnCutOffByRestart>;
  /** The previous host stopped because a person quit it (personQuit.ts). */
  readonly quitByPerson: boolean;
  readonly folderTurns: Pick<FolderTurnService, "startFirstTurn" | "restartContinuationReadiness">;
  /** The goal loops replayed from the journal; a loop the restart found running follows its thread. */
  readonly goalLoops: Pick<
    GoalLoopService,
    | "runningLoopThreads"
    | "openRoundThreads"
    | "settleAfterRestart"
    | "crashLooping"
    | "continueAfterRestart"
    | "holdAfterRestart"
  >;
  readonly readThread: (threadId: ThreadId) => ThreadWithFolderGrant | undefined;
  /** Settings › Threads › Continue after restart. */
  readonly enabled: () => boolean;
  /** Whether Work is on at all; the folder turn path does not read the mode switch. */
  readonly modeEnabled: () => boolean;
  /** Why the thread's account, though set up, runs no threads now: Octant Harness is off. */
  readonly accountRefusal: (thread: ThreadWithFolderGrant) => string | undefined;
  /** The store the crash-loop guard counts in. */
  readonly connection: SqliteConnection;
  /** Lifts the thread's harness session out of its restart recovery (threadRestartContinuation.ts). */
  readonly liftHarnessRecovery: ThreadRestartContinuationPorts["liftHarnessRecovery"];
  /** Why the cut-off turn must wait for a tool call nobody saw finish. */
  readonly uncertainToolCall: (turn: CutOffTurn) => string | undefined;
  readonly releaseQueue: (threadId: string) => Promise<void>;
  /**
   * A workflow claimed the cut-off turn. Its run continues it: Work's restart
   * settlement already recorded the cut-off, and nothing more happens here,
   * no continuation attempt, no harness lift.
   */
  readonly ownsTurn?: (turn: FolderTurnCutOffByRestart) => boolean;
}

/**
 * Continues the folder turns this start settled as cut off, and the goal loops
 * it found running (docs/design/journal-and-replay.md, Work restart recovery).
 *
 * A loop follows its thread's decision. On a thread whose round turn the
 * restart cut off, the loop's next round is the continuation, through the same
 * holds a cut-off turn passes, so the thread never gets a continuation turn and
 * a round at once. A loop found running with no cut-off turn (stopped between
 * rounds) continues unless the setting, the thread's switch, Work itself,
 * Octant Harness being off or a person's quit holds it. A held loop is paused
 * with `held-after-restart`.
 */
export async function continueFolderTurns(deps: FolderThreadRestartContinuationDependencies) {
  const { goalLoops } = deps;
  // The round a restart cut off is charged and recorded first, so the
  // crash-loop count below reads it.
  // Every open round is settled, a paused or stopped loop's too; only a
  // running loop is then continued or held.
  for (const threadId of goalLoops.openRoundThreads()) {
    await goalLoops.settleAfterRestart(threadId).catch(() => undefined);
  }
  const crashLooping = new Set<string>();
  for (const threadId of goalLoops.runningLoopThreads()) {
    const settled = await goalLoops
      .settleAfterRestart(threadId)
      .catch(() => ({ roundsCutOffInARow: 0 }));
    if (goalLoops.crashLooping(settled.roundsCutOffInARow)) crashLooping.add(threadId);
  }
  const holdReason = (threadId: string): HostRestartRecovery["held"][number] | undefined => {
    const thread = deps.readThread(decodeThreadId(threadId));
    const held = (reason: HostRestartRecoveryHold, detail: string) => ({
      mode: THREAD_ROUTE.folder,
      threadId,
      reason,
      detail,
    });
    if (!deps.enabled()) return held("turned-off", HOLD_DETAIL["turned-off"]);
    if (thread?.restartContinuationOff === true) return held("opted-out", HOLD_DETAIL["opted-out"]);
    if (deps.quitByPerson) return held("quit", QUIT_HOLD_DETAIL);
    if (crashLooping.has(threadId)) return held("crash-loop", LOOP_CRASH_LOOP_DETAIL);
    if (!deps.modeEnabled()) return held("refused", "Folder threads are turned off on this host.");
    const withheld = thread === undefined ? undefined : deps.accountRefusal(thread);
    return withheld === undefined ? undefined : held("refused", withheld);
  };
  const continued: Array<HostRestartRecovery["continued"][number]> = [];
  const held: Array<HostRestartRecovery["held"][number]> = [];
  // A crash-looping loop is held before its cut-off turn is looked at, so the
  // host neither starts its round nor a continuation turn in its place.
  const crashHeld = new Set<string>();
  for (const threadId of crashLooping) {
    const reason = holdReason(threadId);
    if (reason?.reason !== "crash-loop") continue;
    crashHeld.add(threadId);
    goalLoops.holdAfterRestart(threadId);
    held.push(reason);
  }
  const cutOff = deps.cutOff.filter(
    (cut) => !crashHeld.has(String(cut.threadId)) && deps.ownsTurn?.(cut) !== true,
  );
  const recovered = await continueCutOffFolderTurns({ ...deps, cutOff });
  const decided = new Set(cutOff.map((cut) => String(cut.threadId)));
  for (const entry of recovered.held) goalLoops.holdAfterRestart(entry.threadId);
  for (const threadId of goalLoops.runningLoopThreads()) {
    if (decided.has(threadId)) {
      // A cut-off turn that read settled was neither continued nor held:
      // the thread moved on, so the loop takes its next round as usual.
      if (!recovered.continued.some((entry) => entry.threadId === threadId))
        goalLoops.continueAfterRestart(threadId);
      continue;
    }
    // Caught between rounds: nothing was cut off, but the loop is still
    // continued or held by the same rule, and the notice says which.
    const reason = holdReason(threadId);
    if (reason === undefined) {
      if (goalLoops.continueAfterRestart(threadId))
        continued.push({ mode: THREAD_ROUTE.folder, threadId });
    } else if (goalLoops.holdAfterRestart(threadId)) held.push(reason);
  }
  return {
    continued: [...recovered.continued, ...continued],
    held: [...recovered.held, ...held],
  };
}

const LOOP_CRASH_LOOP_DETAIL =
  "Octant stopped during this thread's goal loop rounds three times in a row. Check it before resuming the loop.";

function continueCutOffFolderTurns(deps: FolderThreadRestartContinuationDependencies) {
  const { cutOff, folderTurns } = deps;
  const byRequest = new Map(cutOff.map((cut) => [String(cut.requestId), cut] as const));
  return continueThreadTurnsCutOffByRestart({
    mode: THREAD_ROUTE.folder,
    quitByPerson: deps.quitByPerson,
    cutOff: cutOff.map((cut) => ({
      threadId: String(cut.threadId),
      turnId: String(cut.requestId),
    })),
    readiness: (turn) => {
      const cut = byRequest.get(turn.turnId);
      return cut === undefined
        ? { kind: "settled" }
        : folderTurns.restartContinuationReadiness(
            deps.readThread(decodeThreadId(turn.threadId)),
            cut,
          );
    },
    enabled: deps.enabled,
    attempts: createCheckoutThreadRestartContinuationAttempts(deps.connection),
    liftHarnessRecovery: deps.liftHarnessRecovery,
    uncertainToolCall: (turn) => deps.uncertainToolCall(turn),
    dispatch: async (turn, continuation, prompt) => {
      if (!deps.modeEnabled())
        return { kind: "refused", detail: "Folder threads are turned off on this host." };
      if (deps.goalLoops.continueAfterRestart(turn.threadId)) return { kind: "dispatched" };
      const thread = deps.readThread(decodeThreadId(turn.threadId));
      if (thread?.bindingRevisionId === undefined)
        return { kind: "refused", detail: "The thread has no bound project revision." };
      const continuedTurnId = decodeFolderTurnId(restartContinuationId(`turn:${continuation}`));
      try {
        const result = await folderTurns.startFirstTurn(
          ROUTINE_HOST_SCOPE_ID,
          {
            kind: THREAD_COMMAND.folder.startTurn,
            requestId: decodeFolderTurnRequestId(continuation),
            turnId: continuedTurnId,
            threadId: thread.id,
            prompt,
            authority: {
              hostId: LOCAL_HOST_ID,
              projectId: thread.projectId,
              bindingRevisionId: thread.bindingRevisionId,
              workingDirectory: thread.workingDirectory ?? ".",
              ...(thread.workingFolderId === undefined
                ? {}
                : { workingFolderId: thread.workingFolderId }),
              confinementPosture: "project-root-confined",
              providerInstanceId: thread.providerInstanceId,
              modelId: thread.modelId,
            },
          },
          { sender: { kind: "wake" } },
        );
        return result.kind === "accepted"
          ? { kind: "dispatched" }
          : {
              kind: "refused",
              detail: "message" in result ? result.message : "The continuation was not admitted.",
            };
      } catch (error) {
        return {
          kind: "refused",
          detail:
            error instanceof FolderTurnServiceError
              ? error.failure.message
              : "The continuation could not start.",
        };
      }
    },
    releaseQueue: deps.releaseQueue,
  });
}

/** Resumes the subagent runs this start interrupted (docs/design/journal-and-replay.md, subagent restart recovery). */
function continueAgentRuns(deps: ContinuationDependencies, quitByPerson: boolean) {
  const { agentRunOrchestration, agentRunParentAuthority, agentRunPersistence, persistence } = deps;
  return continueAgentRunsCutOffByRestart({
    quitByPerson,
    cutOff: deps.agentRunsCutOffByRestart,
    readRun: (run) => agentRunPersistence.getById(run.id),
    enabled: (mode) =>
      mode === THREAD_ROUTE.text
        ? persistence.readFolderlessSettings()?.settings.restartContinuation !== false
        : mode === THREAD_ROUTE.folder
          ? deps.folderThreadProjection.settings()?.restartContinuation !== false
          : persistence.readCheckoutSettings()?.settings.restartContinuation !== false,
    parentOptedOut: (run) => {
      const threadId = String(run.parentThreadId);
      try {
        switch (run.workspaceReceipt.mode) {
          case THREAD_ROUTE.text:
            return (
              persistence.readThreadWithoutFolder(decodeThreadId(threadId))
                ?.restartContinuationOff === true
            );
          case THREAD_ROUTE.folder:
            return (
              deps.folderThreadProjection.read(decodeThreadId(threadId))?.restartContinuationOff ===
              true
            );
          case THREAD_ROUTE.checkout:
            return (
              persistence.readThreadWithCheckout(decodeThreadId(threadId))
                ?.restartContinuationOff === true
            );
        }
      } catch {
        // A parent that cannot be read is left to the resume's own authority check.
        return false;
      }
    },
    modeEnabled: (mode) =>
      enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
        mode,
      ),
    uncertainToolCall: (run) =>
      uncertainToolCallHold(deps.toolEffectLedger.certainty(String(run.id)), "child"),
    latestStartVersion: (run) => agentRunPersistence.latestStartVersion(run.id),
    attempts: createCheckoutThreadRestartContinuationAttempts(persistence.connection),
    // The parent's live grant is read again inside the resume, after its
    // preflight yields, exactly as a person's Resume reads it.
    resume: async (run, message) => {
      const liveAuthority = agentRunParentAuthority(run);
      if (liveAuthority === undefined)
        return {
          kind: "run-command-failed",
          reason: "unsupported-transition",
          message: "The parent thread's grant is unavailable.",
        };
      return agentRunOrchestration.resume(run.id, run.version, liveAuthority, {
        message,
        resolveLiveAuthority: () => {
          const current = agentRunPersistence.getById(run.id);
          return current === undefined ? undefined : agentRunParentAuthority(current);
        },
      });
    },
  });
}

export type CheckoutThreadRestartContinuationDependencies = {
  readonly persistence: Pick<
    ContinuationDependencies["persistence"],
    | "checkoutTurnsCutOffByRestart"
    | "journal"
    | "readThreadWithCheckout"
    | "readCheckoutRuntimeWorks"
    | "readCheckoutSettings"
    | "readWaitingCheckoutTurns"
    | "connection"
    | "scriptedWorkflowProjection"
  >;
  readonly codeBoardEventStore: Pick<
    ContinuationDependencies["codeBoardEventStore"],
    "providerSessionForThread"
  >;
  readonly codeOperationRuntime:
    | Pick<
        NonNullable<ContinuationDependencies["codeOperationRuntime"]>,
        "settleCutOffTurns" | "settleCutOffOperation"
      >
    | undefined;
  readonly routeCheckoutThreadService: Pick<
    ContinuationDependencies["routeCheckoutThreadService"],
    "bootstrap" | "stageEvidence" | "executeOperation"
  >;
  readonly threadMessageQueue: Pick<
    ContinuationDependencies["threadMessageQueue"],
    "read" | "execute"
  >;
  readonly liftRestartRecovery: ContinuationDependencies["liftRestartRecovery"];
} & Parameters<typeof cutOffToolCallHold>[0];

/**
 * Settles the turns that already read `waiting` before the last host stopped,
 * with nothing asked of anyone: the runtime they waited on is gone, so nothing
 * can answer them, and each would hold its thread and its queue for good. A
 * usage limit, a refused resume and an open ask are real waits and stay.
 */
export async function settleStrandedCheckoutTurns(
  deps: Pick<CheckoutThreadRestartContinuationDependencies, "codeOperationRuntime"> & {
    readonly persistence: Pick<
      CheckoutThreadRestartContinuationDependencies["persistence"],
      | "checkoutTurnsCutOffByRestart"
      | "journal"
      | "readThreadWithCheckout"
      | "readWaitingCheckoutTurns"
      | "scriptedWorkflowProjection"
    >;
  },
): Promise<void> {
  const { codeOperationRuntime, persistence } = deps;
  const cutOff = new Set(
    persistence.checkoutTurnsCutOffByRestart.map(({ operationId }) => operationId),
  );
  for (const { threadId, operationId } of persistence.readWaitingCheckoutTurns()) {
    if (cutOff.has(operationId)) continue;
    const thread = persistence.readThreadWithCheckout(threadId);
    if (
      thread === undefined ||
      !checkoutTurnParked(persistence, thread, { id: operationId, state: "waiting" }) ||
      scriptedWorkflowTurnOwner(
        persistence.scriptedWorkflowProjection,
        { mode: THREAD_ROUTE.checkout, operationId },
        threadId,
      ).status !== "not-owned"
    )
      continue;
    await codeOperationRuntime?.settleCutOffOperation?.(String(threadId), operationId, {
      agentGone: true,
    });
  }
}

/** Continues the checkout turns this start found cut off (docs/design/journal-and-replay.md, Code restart recovery). */
export function continueCheckoutTurns(
  deps: CheckoutThreadRestartContinuationDependencies,
  quitByPerson: boolean,
): Promise<HostRestartRecovery | undefined> {
  const {
    codeBoardEventStore,
    codeOperationRuntime,
    liftRestartRecovery,
    persistence,
    routeCheckoutThreadService,
    threadMessageQueue,
  } = deps;
  if (persistence.checkoutTurnsCutOffByRestart.length === 0) return Promise.resolve(undefined);
  const refused = (detail: string) => ({ kind: "refused" as const, detail });
  return continueCheckoutTurnsCutOffByRestart({
    cutOff: persistence.checkoutTurnsCutOffByRestart,
    quitByPerson,
    readThread: (threadId) => persistence.readThreadWithCheckout(threadId),
    runtimeWorks: (threadId) => persistence.readCheckoutRuntimeWorks(threadId),
    enabled: () => persistence.readCheckoutSettings()?.settings.restartContinuation !== false,
    uncertainToolCall: cutOffToolCallHold(deps),
    attempts: createCheckoutThreadRestartContinuationAttempts(persistence.connection),
    resumability: (thread, continuation, cutOffOperationId) => {
      const receipt = moveHead(persistence.journal, INCOMING_MOVE, cutOffOperationId)?.record;
      if (receipt?.checkoutStart && receipt.destinationThreadId === thread.id)
        return {
          kind: "held",
          detail:
            "The first message after a move was interrupted. Check this thread before continuing.",
        };
      return checkoutThreadRestartResumability(
        codeBoardEventStore.providerSessionForThread(thread.id, continuation),
        thread,
        cutOffOperationId,
      );
    },
    // What a window's first read does: the restart left every checkout
    // waiting until someone looks at it again.
    recoverCheckouts: async () => {
      await routeCheckoutThreadService.bootstrap(ROUTINE_HOST_SCOPE_ID);
    },
    liftHarnessRecovery: (threadId) => liftRestartRecovery(String(threadId)),
    settleCutOffTurns: (threadId) => codeOperationRuntime?.settleCutOffTurns?.(String(threadId)),
    ownership: ({ threadId, operationId }) =>
      scriptedWorkflowTurnOwner(
        persistence.scriptedWorkflowProjection,
        { mode: THREAD_ROUTE.checkout, operationId },
        threadId,
      ).status,
    settleCutOffOperation: (threadId, operationId) =>
      codeOperationRuntime?.settleCutOffOperation?.(String(threadId), operationId) ??
      Promise.resolve({ status: "read-failed" }),
    dispatch: async (thread, continuation, prompt, cutOffOperationId) => {
      if (
        routeCheckoutThreadService.stageEvidence === undefined ||
        routeCheckoutThreadService.executeOperation === undefined
      )
        return refused("Turns are unavailable on this host.");
      try {
        const staged = await routeCheckoutThreadService.stageEvidence(
          ROUTINE_HOST_SCOPE_ID,
          thread.id,
          prompt,
        );
        const result = await routeCheckoutThreadService.executeOperation(
          ROUTINE_HOST_SCOPE_ID,
          {
            kind: "start-provider-turn",
            operationId: continuation,
            threadId: thread.id,
            checkoutId: thread.checkoutId,
            sessionId: decodeProviderSessionId(restartContinuationId(`session:${continuation}`)),
            prompt: staged,
          },
          {
            coordinatorHostTurn: true,
            sender: { kind: "wake" },
            coordinatorScopeOrigin: readCoordinatorScopeOrigin(
              persistence.journal,
              cutOffOperationId,
            ),
          },
        );
        return result.kind === "provider-turn-state" &&
          (result.state === "running" || result.state === "waiting" || result.state === "completed")
          ? { kind: "dispatched" as const }
          : refused(
              result.kind === "provider-turn-state" && result.failure !== undefined
                ? result.failure.message
                : "The continuation was not admitted.",
            );
      } catch (error) {
        return refused(
          error instanceof CheckoutThreadServiceError
            ? error.failure.message
            : "The continuation could not start.",
        );
      }
    },
    releaseQueue: (threadId) =>
      releaseQueueBehindRestartContinuation(threadMessageQueue, {
        scopeId: ROUTINE_HOST_SCOPE_ID,
        threadId: String(threadId),
        mode: THREAD_ROUTE.checkout,
      }),
    clock: () => new Date().toISOString(),
  });
}

/**
 * Who owns the turn a usage limit stopped: a workflow run, a purge's release,
 * or nobody. A Code stop names its turn by operation id. Every usage-limit
 * path asks it, so a workflow's turn is continued only by its run.
 */
export function scriptedWorkflowStopOwnership(
  projection: ScriptedWorkflowProjection,
  stop: {
    readonly mode: FolderBoundRoute;
    readonly threadId: string;
    readonly turnId: string;
  },
): ScriptedWorkflowTurnOwnership {
  return scriptedWorkflowTurnOwner(
    projection,
    stop.mode === THREAD_ROUTE.checkout
      ? { mode: THREAD_ROUTE.checkout, operationId: stop.turnId }
      : { mode: THREAD_ROUTE.folder, turnId: stop.turnId },
    stop.threadId,
  ).status;
}
