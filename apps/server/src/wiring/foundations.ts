import { THREAD_PROTOCOL, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createConversationInputTransfer } from "./conversationInputs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { keepUncleanStopCrashRecord } from "@octant/host-runtime";
import {
  decodeThreadId,
  type ThreadId,
  LOCAL_HOST_ID,
  type ProviderInstance,
  type ProviderModel,
  ReplayCursor,
} from "@octant/contracts";
import { isProviderAllowedByProjectPolicy } from "@octant/domain";
import { Schema } from "effect";
import {
  deriveToolHostId,
  ServerBrowserAuthorityResolver,
} from "../browser/browserAuthorityResolver";
import { CodeEvidenceStore } from "../checkout/codeEvidenceStore";
import { CodeOperationEventStore } from "../checkout/codeOperationEventStore";
import { ExternalLinkedWorktreeStore } from "../checkout/externalLinkedWorktreeStore";
import { createManagedWorktreeNodePorts } from "../checkout/managedWorktreeNodePorts";
import { readCodeSessionConversation } from "../checkout/codeSessionConversation";
import { scriptedWorkflowTurnOwner } from "../scriptedWorkflows/scriptedWorkflowOwnership";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import { requireJournalHydration } from "../persistence/journalHydration";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { createHostPersonScopes } from "../hostPersonScope";
import {
  readDeviceAccessLevel,
  readDeviceRegistrations,
} from "../persistence/remoteAccessProjection";
import { createPersonDevices } from "../remote/personDevices";
import { HostMemoryGuard } from "../hostMemoryGuard";
import { HostDrain } from "../hostDrain";
import { readSystemMemory, type SystemMemorySample } from "../hostMemorySignal";
import { readHostMemoryLimits } from "../persistence/hostMemoryLimitsProjection";
import { ProviderRuntimeRegistry } from "../providers/providerRuntimeRegistry";
import { WorkArtifactProjection } from "../folder/workArtifactProjection";
import { hydrateWorkArtifactProjectionFromJournal } from "../folder/workPromotionProjectPort";
import {
  admittedParentCodeContext,
  type AdmittedParentCodeContextInput,
} from "../agentRun/agentRunParentContext";
import { readImportedConversationHistoryWithForkAncestors } from "../agentRun/importedConversationHistory";
import {
  hydrateFolderThreadProjectionFromJournal,
  FolderThreadProjection,
} from "../folder/folderThreadProjection";
import {
  hydrateWorkCoordinatorProjectionFromJournal,
  WorkCoordinatorProjection,
} from "../folder/workCoordinatorProjection";
import {
  hydrateFolderTurnProjectionFromJournal,
  settleFolderTurnsCutOffByRestart,
  FolderTurnProjection,
} from "../folder/folderTurnProjection";
import {
  keepFolderTurnSnapshots,
  readFolderTurnSnapshot,
} from "../folder/folderTurnProjectionSnapshot";
import type { ServerStart } from "./serverShape";
import { createWindowReachReader, type ZenDeskSlot } from "../windowReach";
import {
  createHostStrictResolver,
  createProjectStrictResolver,
  createStrictResolver,
  type StrictReads,
} from "../strictResolution";
import type { ProjectId } from "@octant/contracts";
import { createThreadModelRule, type ThreadModelRuleSlot } from "../threadModelRule";
import type { ThreadWakeupHolder } from "../wakeups/threadWakeupService";
import type { UsageLimitHandoffContinuationHolder } from "../usage/usageLimitHandoffContinuation";

export type FoundationsDependencies = Pick<ServerStart, "latencyStats" | "options" | "persistence">;

/**
 * What every other area reads and what depends on persistence and options
 * alone: the Work projections (threads, turns, and artifacts), the provider runtime registry, the browser
 * authority, and the Code reads an agent run's parent context is built from.
 * They are built first so that no area has to reach for one through a getter.
 */
export function wireFoundations(deps: FoundationsDependencies) {
  const { latencyStats, options, persistence } = deps;

  const folderThreadProjection = new FolderThreadProjection(persistence.connection);
  requireJournalHydration(
    hydrateFolderThreadProjectionFromJournal({
      replay: (cursor) =>
        persistence.journal.replayAggregateType({
          ...Schema.decodeUnknownSync(ReplayCursor)({
            afterSequence: cursor.afterSequence,
            limit: cursor.limit,
          }),
          aggregateType: cursor.aggregateType ?? "thread.folder",
        }),
      projection: folderThreadProjection,
    }),
    "Thread folder grant",
  );
  const workCoordinatorProjection = new WorkCoordinatorProjection();
  requireJournalHydration(
    hydrateWorkCoordinatorProjectionFromJournal({
      replay: (cursor) =>
        persistence.journal.replayAggregateType({
          ...Schema.decodeUnknownSync(ReplayCursor)({
            afterSequence: cursor.afterSequence,
            limit: cursor.limit,
          }),
          aggregateType: cursor.aggregateType ?? "work-coordinator",
        }),
      projection: workCoordinatorProjection,
    }),
    "Work coordinator",
  );
  const scannedTurns = persistence.takeScannedFolderTurns?.();
  const folderTurnProjection = scannedTurns?.projection ?? new FolderTurnProjection();
  // A snapshot an earlier start or stop saved spares replaying every Work row;
  // any doubt about it means the full rebuild below, as without one.
  const folderTurnSnapshot = readFolderTurnSnapshot(
    persistence.connection,
    persistence.journalFingerprint,
    persistence.journal.headSequence(),
  );
  requireJournalHydration(
    hydrateFolderTurnProjectionFromJournal({
      replay: (cursor) =>
        persistence.journal.replayAggregateType({
          ...Schema.decodeUnknownSync(ReplayCursor)({
            afterSequence: cursor.afterSequence,
            limit: cursor.limit,
          }),
          aggregateType: cursor.aggregateType ?? THREAD_PROTOCOL.folderTurn,
        }),
      projection: folderTurnProjection,
      ...(scannedTurns === undefined ? {} : { scannedTurns }),
      ...(folderTurnSnapshot === undefined ? {} : { snapshot: folderTurnSnapshot }),
    }),
    "Folder turn",
  );
  const settledAt = new Date().toISOString();
  // Journal each restart settlement before advancing memory so a failed write
  // never leaves the projection ahead of the stream.
  const folderTurnsCutOffByRestart = settleFolderTurnsCutOffByRestart({
    projection: folderTurnProjection,
    journal: persistence.journal,
    settledAt,
    uuid: randomUUID,
    actorId: OCTANT_LOCAL_ACTOR_ID,
    ownedByWorkflowRun: (turn) =>
      scriptedWorkflowTurnOwner(
        persistence.scriptedWorkflowProjection,
        {
          mode: THREAD_ROUTE.folder,
          requestId: String(turn.requestId),
          turnId: String(turn.turnId),
        },
        String(turn.threadId),
      ).status === "owned",
  });
  // Saved after the settlements, on a timer, so readiness never waits on it.
  const folderTurnSnapshots = keepFolderTurnSnapshots({
    connection: persistence.connection,
    journal: persistence.journal,
    projection: folderTurnProjection,
    fingerprint: persistence.journalFingerprint,
    clock: () => new Date().toISOString(),
  });
  const workArtifactProjection = new WorkArtifactProjection();
  requireJournalHydration(
    hydrateWorkArtifactProjectionFromJournal({
      replay: (cursor) =>
        persistence.journal.replayAggregateType({
          ...Schema.decodeUnknownSync(ReplayCursor)({
            afterSequence: cursor.afterSequence,
            limit: cursor.limit,
          }),
          aggregateType: cursor.aggregateType ?? "work-artifact",
        }),
      projection: workArtifactProjection,
    }),
    "Work artifact",
  );

  const providerRuntimeRegistry =
    options.providerRuntimeRegistry ??
    new ProviderRuntimeRegistry({
      receiptDirectory: join(persistence.dataDirectory, "providers", "runtime-receipts"),
      observeAcquireMs: (durationMs, kind) =>
        latencyStats.record(
          kind === "started" ? "provider-runtime-acquire" : "provider-runtime-reuse",
          durationMs,
        ),
    });

  // The guard eases the host before the system has to kill it: it stops only
  // what is idle and never a running turn. `start` and `stop` belong to the
  // server's startup and shutdown, so a host that never binds writes nothing.
  let resourceMemory: { readonly sample: SystemMemorySample; readonly at: number } | undefined;
  const readResourceMemory = () =>
    resourceMemory !== undefined && Date.now() - resourceMemory.at < 30_000
      ? resourceMemory.sample
      : undefined;
  const hostMemoryGuard = new HostMemoryGuard({
    stateFile: join(persistence.dataDirectory, "host-memory.json"),
    // The host itself keeps the crash record no watching desktop could: a
    // background-service host, or the native Windows host.
    keepCrashRecord: async (stop) => {
      const record = await keepUncleanStopCrashRecord(persistence.dataDirectory, {
        lastSeenAt: stop.lastSeenAt,
        recordedAt: new Date().toISOString(),
        lastLines: [
          `last reading ${stop.lastSeenAt}: ${stop.pressure} memory pressure, host using ${stop.processMegabytes} MB`,
        ],
        homeDirectory: homedir(),
      });
      return record === undefined
        ? undefined
        : { recordedAt: record.recordedAt, exitReason: record.exitReason };
    },
    readSystem: async () => {
      const sample = await readSystemMemory();
      resourceMemory = { sample, at: Date.now() };
      return sample;
    },
    readProcessRssBytes: () => process.memoryUsage.rss(),
    readLimits: () => readHostMemoryLimits(persistence.connection),
    relief: {
      releaseIdle: () => providerRuntimeRegistry.releaseIdle(),
      trimCaches: () => {
        persistence.connection.exec("PRAGMA shrink_memory");
        // Bun frees its heap garbage on demand; Node has no such call.
        const bun = (globalThis as { readonly Bun?: { readonly gc?: (force: boolean) => void } })
          .Bun;
        bun?.gc?.(true);
        return true;
      },
      activeTurns: () => providerRuntimeRegistry.activeSessionTotal(),
    },
  });

  // The one answer to "is this device the person's own here", for every area.
  const personDevices = createPersonDevices(persistence.connection);
  const hostPersonDeviceScopes = createHostPersonScopes({
    localWindows: () => [],
    devices: () => readDeviceRegistrations(persistence.connection),
    approvedByPerson: personDevices.isPersonDevice,
    hasFullAccess: (deviceId) => readDeviceAccessLevel(persistence.connection, deviceId) === "full",
  });
  // What a window shows, for every check that judges a Project one names. The
  // Zen area binds the desk once it is built.
  const zenDeskSlot: ZenDeskSlot = {};
  const readWindowReach = createWindowReachReader({
    persistence,
    folderThreads: folderThreadProjection,
    zenDesk: zenDeskSlot,
  });
  const browserAuthority = new ServerBrowserAuthorityResolver({
    hostId: deriveToolHostId(persistence.dataDirectory),
    workspaceHostId: LOCAL_HOST_ID,
    persistence,
    readWindowReach,
    folderThreads: folderThreadProjection,
    isPersonPairedDevice: (scopeId) => hostPersonDeviceScopes.deviceActor(scopeId) !== undefined,
  });

  const codeEvidence = new CodeEvidenceStore({ connection: persistence.connection });
  const codeBoardEventStore = new CodeOperationEventStore({
    journal: persistence.journal,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
    actor: { kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID },
  });
  // The catalog, not the runtime observation, carries a model's data tags,
  // so an `eu-zdr` policy is judged against it.
  const isProjectPolicyTargetAllowed = (
    project: Exclude<
      ReturnType<typeof persistence.readProject>,
      undefined | { readonly type: typeof THREAD_ROUTE.text }
    >,
    providerInstanceId: ProviderInstance["id"],
    modelId: ProviderModel["id"],
  ): boolean => {
    const provider = persistence.readProviderInstance(providerInstanceId);
    if (provider === undefined) return false;
    const model = persistence
      .readProviderCatalog?.(providerInstanceId)
      ?.models.find((candidate) => String(candidate.id) === String(modelId));
    return isProviderAllowedByProjectPolicy(project, provider, model);
  };
  // The one question every path asks before it sends a thread's text to a
  // model. The coordinator service and the server Projects bind their slots.
  const threadModelRuleSlot: ThreadModelRuleSlot = {};
  const threadModelRule = createThreadModelRule({
    readThread: (threadId) => persistence.readThread(decodeThreadId(threadId)),
    readProject: (projectId) => persistence.readProject(projectId),
    projectAllows: isProjectPolicyTargetAllowed,
    slot: threadModelRuleSlot,
  });
  // A child's parent context and a provider switch's handoff read a Code
  // thread through one selector, so both carry the same bounds, attribution,
  // taint and omissions.
  const selectCheckoutConversation = (
    threadId: ThreadId,
    selection: Pick<
      AdmittedParentCodeContextInput,
      "purpose" | "excludeOperationId" | "throughOperationId" | "afterOperationId" | "inherited"
    > = {},
  ) =>
    admittedParentCodeContext({
      threadId,
      externalContentIngested: readThreadExternalContentTaint(
        persistence.connection,
        String(threadId),
      ).externalContentIngested,
      readThread: (id) => persistence.readThreadWithCheckout(id),
      readActivity: (id) =>
        persistence
          .readCheckoutThreadActivity()
          .find((activity) => String(activity.threadId) === String(id)),
      conversation: (input) => codeBoardEventStore.conversation(input),
      readEvidence: (reference) => codeEvidence.read(reference),
      readImportedHistory: (id) =>
        readImportedConversationHistoryWithForkAncestors({
          journal: persistence.journal,
          threadId: String(id),
          mode: THREAD_ROUTE.checkout,
          readThread: (candidateId) => {
            const candidate = persistence.readThreadWithCheckout(decodeThreadId(candidateId));
            return candidate === undefined
              ? undefined
              : {
                  id: String(candidate.id),
                  projectId: String(candidate.projectId),
                  ...(candidate.forkedFrom === undefined
                    ? {}
                    : { forkedFrom: { threadId: String(candidate.forkedFrom.threadId) } }),
                };
          },
          ...(selection.inherited === undefined ||
          String(id) === String(selection.inherited.threadId)
            ? {}
            : { stopAtThreadId: String(selection.inherited.threadId) }),
        }),
      // A provider switch's handoff is read by the model it switches to, so
      // its bound comes from that model's context window when the probe
      // reported it. Other purposes keep the fixed bound.
      ...(selection.purpose === "provider-switch" || selection.purpose === "rewind"
        ? (() => {
            const thread = persistence.readThreadWithCheckout(threadId);
            if (thread === undefined) return {};
            const contextLimit = providerRuntimeRegistry
              .observedState(thread.providerInstanceId)
              ?.models.find(
                (candidate) => String(candidate.id) === String(thread.modelId),
              )?.contextLimit;
            return contextLimit === undefined ? {} : { targetContextLimitTokens: contextLimit };
          })()
        : {}),
      ...selection,
    });

  // A checkout thread's whole public conversation, for what the host summarizes
  // on the thread's behalf (a compaction rule's handover).
  const codeSessionConversation = (threadId: ThreadId) =>
    readCodeSessionConversation(threadId, {
      conversation: (input) => codeBoardEventStore.conversation(input),
      readEvidence: (reference) => codeEvidence.read(reference),
    });

  const conversationInputTransfer = createConversationInputTransfer(
    persistence,
    folderThreadProjection,
    providerRuntimeRegistry,
  );
  // Set by the continuation layer once both modes' turn paths exist.
  const threadWakeups: ThreadWakeupHolder = { service: undefined };
  // Set by the continuation layer: the services that finish a stopped turn
  // hand a usage-limit handoff that asked to continue to it.
  const usageLimitHandoffContinuation: UsageLimitHandoffContinuationHolder = {
    continueAfter: undefined,
  };
  // The one reading of Strict every gate uses, decided per launch and call.
  const strictReads = {
    checkoutThread: (threadId) => persistence.readThreadWithCheckout(threadId as ThreadId),
    folderThread: (threadId) => folderThreadProjection.read(threadId as ThreadId),
    project: (projectId) => {
      const project = persistence.readProject(projectId as ProjectId);
      return project?.type === THREAD_ROUTE.text ? undefined : project;
    },
    checkoutSettings: () => persistence.readCheckoutSettings()?.settings,
    folderSettings: () => folderThreadProjection.settings(),
  } satisfies StrictReads;
  const resolveThreadStrict = createStrictResolver(strictReads);
  const resolveProjectStrict = createProjectStrictResolver(strictReads);
  const resolveHostStrict = createHostStrictResolver(strictReads);
  // Draining before an update lives here so every turn admission (Chat, Work,
  // Code, compaction, routines and helper agents) shares one in-process gate.
  const hostDrain = new HostDrain({ now: Date.now });
  // Non-managed host-side bindings for imported sessions in user-created linked
  // Git worktrees, kept strictly separate from managed-worktree receipts.
  const externalLinkedWorktrees = new ExternalLinkedWorktreeStore({
    dataDirectory: persistence.dataDirectory,
  });
  const codeRepository = options.codeRepositoryPort ?? createManagedWorktreeNodePorts().repository;

  return {
    readWindowReach,
    zenDeskSlot,
    codeRepository,
    externalLinkedWorktrees,
    hostDrain,
    resolveThreadStrict,
    resolveProjectStrict,
    resolveHostStrict,
    threadWakeups,
    usageLimitHandoffContinuation,
    codeSessionConversation,
    conversationInputTransfer,
    browserAuthority,
    codeBoardEventStore,
    codeEvidence,
    hostMemoryGuard,
    readResourceMemory,
    isProjectPolicyTargetAllowed,
    threadModelRule,
    threadModelRuleSlot,
    personDevices,
    providerRuntimeRegistry,
    selectCheckoutConversation,
    workArtifactProjection,
    workCoordinatorProjection,
    folderThreadProjection,
    folderTurnProjection,
    folderTurnSnapshots,
    folderTurnsCutOffByRestart,
  };
}

export type FoundationsWiring = ReturnType<typeof wireFoundations>;
