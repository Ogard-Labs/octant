import { THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  type FolderBoundRoute,
  THREAD_STREAM_BY_ROUTE,
  type ThreadStream,
} from "@octant/contracts/thread-route";
import { threadRouteForStream } from "../persistence/threadIdentity";
import { readToolEnabledThreadWithoutFolder } from "../folderless/folderlessToolAuthority";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { workspaceThreadProjectId, type HubActScopeSlot } from "../hub/hubActScope";
import { appToolLevelForThread } from "../providers/providerNativeSetup";
import { accessLevelName, browserAgentAvailability, browserToolTransport } from "@octant/domain";
import {
  createBrowserAppManagedTools,
  BROWSER_TOOL_NAME,
  rememberModelBinding,
} from "../browser/browserAppManagedTools";
import { listBrowserDownloads } from "../browser/browserDownloadJournal";
import { BrowserFlowRuns } from "../browser/browserFlowRuns";
import type { BrowserFlowCustody } from "../browser/browserAutomationService";
import type { BrowserFlowTask } from "@octant/contracts/browser-flows";
import {
  browserProfileKey,
  isToolAllowedByAllowlist,
  storedBrowserProfile,
  folderAccessOf,
} from "@octant/domain";
import { createHash } from "node:crypto";
import { randomUUID } from "node:crypto";
import { approvedWorkingFolderRoot } from "../approvedWorkingFolders";
import {
  decodeContextSubjectRef,
  DEFAULT_FOLDER_THREAD_ACCESS,
  decodeBrowserThreadId,
  sameToolActionAuthority,
  decodeThreadId,
  decodeProjectId,
  type ProviderInstance,
  type WindowId,
} from "@octant/contracts";
import { resolveBoundThreadWorkingDirectory } from "../threadWorkingDirectoryAuthority";
import { threadsFinishedBy } from "../threadArchiveWatch";
import { folderlessImageScopeAllowedForWindow } from "../image/imageScopeAuthority";
import { principalIsDirectlyPaired, type ClientPrincipal } from "../clientPrincipal";
import { assertReadableThreadWithoutFolder } from "../folderless/folderlessThreadService";
import { windowAdmitsProject } from "@octant/domain/shell-policy";
import { SessionCompactionService } from "../context/sessionCompaction";
import {
  nextThreadRun,
  PromptCacheAfterLastTurn,
  promptCacheAfterTurn,
  promptCacheRules,
} from "../context/promptCache";
import { resolveAccountCompactionRules } from "@octant/domain/context-compaction";
import { IdleCompactions } from "../context/idleCompaction";
import { TurnEndCompactions } from "../context/turnEndCompaction";
import { createContextRouteHandler } from "../contextRoutes";
import { createTaskAccessFacts } from "../context/taskAccessFacts";
import { createTaskAccessSubjectReader } from "../context/taskAccessSubject";
import { readThreadExternalContentTaint } from "../context/externalContentTaintProjection";
import { windowCanOpenProject } from "../projectOpenAuthority";
import { createBrowserAutomationRouteHandler } from "../browserAutomationRoutes";
import { createAgentMessageRouteHandler } from "../agentMessage/agentMessageRoutes";
import { defaultShellSettings, enabledModes, providerKeepsConversation } from "@octant/domain";
import { runtimeAnsweredCapabilities } from "@octant/domain/provider-runtime-integration";
import { makeConfiguredProviderDriver, type ProvidersWiring } from "./providers";
import { MAX_JSON_REQUEST_BODY_SIZE, type ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { FoundationsWiring } from "./foundations";
import type { AgentRunsWiring } from "./agentRuns";
import type { IntegrationsWiring } from "./integrations";
import type { WorkspaceWiring } from "./workspace";
import type { CheckoutThreadWiring } from "./checkoutThreads";
import type { BrowserWiring } from "./browser";
import type { CheckoutRuntimeWiring } from "./checkoutRuntime";
import type { FolderlessThreadWiring } from "./folderlessThreads";
import type { FolderThreadWiring } from "./folderThreads";
import type { HarnessWiring } from "./harness";
import type { HarnessStateWiring } from "./harnessState";
import { serverWorkProjectOf } from "../serverProjects/serverFolderThreads";

export type ContextDependencies = Pick<ServerStart, "persistence"> &
  Pick<
    AuthorityWiring,
    | "isPairedDeviceSessionCurrent"
    | "browserCaptures"
    | "windowAuthorityStore"
    | "browserModelBindings"
    | "codeSessionAuthority"
    | "onWindowRevoked"
  > &
  Pick<AgentRunsWiring, "capacityScheduler"> &
  Pick<
    HarnessWiring,
    "nativeHarnessHooks" | "hostShield" | "observeTurnEnded" | "observeEveryTurnEnd"
  > &
  Pick<HarnessStateWiring, "serverProjectStore"> &
  Pick<IntegrationsWiring, "agentMessageProjection"> &
  Pick<WorkspaceWiring, "contextHarness" | "projectService" | "spendCeilingService"> &
  Pick<CheckoutThreadWiring, "canAccessCheckoutProject"> &
  Pick<ProvidersWiring, "configuredDriverOptions" | "providerUsageLimitsService"> &
  Pick<
    BrowserWiring,
    | "browserCredentialUseService"
    | "browserUploadPermissions"
    | "browserDownloadPermissions"
    | "browserSessionGrants"
    | "browserAutomationService"
    | "browserPageOffers"
    | "browserExtensionService"
    | "browserFlowService"
    | "browserProfileService"
    | "browserToolApprovalService"
    | "liveProjectBrowsers"
    | "pairedBrowserControlService"
    | "resolvePairedDeviceName"
  > &
  Pick<CheckoutRuntimeWiring, "codeOperationRuntime" | "routeCheckoutThreadService"> &
  Pick<FolderlessThreadWiring, "folderlessThreadService"> &
  Pick<FolderThreadWiring, "folderThreadService" | "folderTurnService"> &
  Pick<
    FoundationsWiring,
    | "readWindowReach"
    | "codeSessionConversation"
    | "providerRuntimeRegistry"
    | "folderThreadProjection"
    | "folderTurnProjection"
    | "threadWakeups"
  > &
  Pick<FoundationsWiring, "browserAuthority" | "resolveThreadStrict"> & {
    /** The member's Act item for its hub, bound by the hub side after this is built. */
    readonly hubActScopeSlot: HubActScopeSlot;
    /** Marks a thread's running turn as answered from outside a local window. */
    readonly answeredElsewhere: (threadId: string) => void;
  };

export function wireContext(deps: ContextDependencies) {
  const {
    readWindowReach,
    answeredElsewhere,
    hubActScopeSlot,
    agentMessageProjection,
    onWindowRevoked,
    browserAuthority,
    browserAutomationService,
    browserPageOffers,
    browserCredentialUseService,
    browserSessionGrants,
    browserUploadPermissions,
    browserDownloadPermissions,
    browserCaptures,
    browserModelBindings,
    browserToolApprovalService,
    canAccessCheckoutProject,
    capacityScheduler,
    folderlessThreadService,
    codeOperationRuntime,
    codeSessionAuthority,
    codeSessionConversation,
    configuredDriverOptions,
    contextHarness,
    liveProjectBrowsers,
    pairedBrowserControlService,
    resolvePairedDeviceName,
    isPairedDeviceSessionCurrent,
    browserExtensionService,
    browserFlowService,
    browserProfileService,
    nativeHarnessHooks,
    hostShield,
    observeTurnEnded,
    observeEveryTurnEnd,
    persistence,
    projectService,
    providerRuntimeRegistry,
    providerUsageLimitsService,
    routeCheckoutThreadService,
    serverProjectStore,
    spendCeilingService,
    windowAuthorityStore,
    folderThreadProjection,
    threadWakeups,
    folderThreadService,
    folderTurnProjection,
    folderTurnService,
  } = deps;

  // Which threads a window can open, archived ones included. What a thread
  // kept (generated images, Browser captures) is read under this rather than
  // under a live tool authority, which an archived thread no longer has.
  const windowCanOpenThread = async (
    windowId: WindowId,
    threadKind: ThreadStream,
    threadId: string,
    principal?: ClientPrincipal,
  ): Promise<boolean> => {
    try {
      if (threadKind === "thread.text") {
        const thread = assertReadableThreadWithoutFolder(persistence, decodeThreadId(threadId));
        if (thread.toolsOff === true) return false;
        // A paired browser has no desktop layout. Read the same thread that its authenticated Chat Open admits.
        if (principal?.kind === "remote-device") {
          if (
            !principalIsDirectlyPaired(principal) ||
            String(principal.deviceId) !== String(windowId)
          )
            return false;
          return true;
        }
        const workspace = readWindowReach(windowId);
        return folderlessImageScopeAllowedForWindow({
          admitsFolderlessThread:
            workspace === undefined
              ? undefined
              : (projectId) =>
                  windowAdmitsProject(
                    workspace,
                    THREAD_ROUTE.text,
                    projectId === null ? null : decodeProjectId(projectId),
                  ),
          thread,
        });
      }
      if (threadKind === "thread.folder") {
        // Bootstrap leaves archived threads out; a put-away thread still opens.
        return (
          (await folderThreadService.thread(windowId, threadId).catch(() => undefined)) !==
          undefined
        );
      }
      const view = await routeCheckoutThreadService.read(windowId, decodeThreadId(threadId));
      return view !== undefined;
    } catch {
      return false;
    }
  };
  // The same rule for a caller that holds only a thread id (a capture, an
  // agent message). The projections say which kind of thread it is, so one
  // check runs instead of all three on every read.
  const windowCanOpenThreadById = async (
    windowId: WindowId,
    threadId: string,
    principal?: ClientPrincipal,
  ): Promise<boolean> => {
    const id = String(threadId);
    let threadKind: ThreadStream | undefined;
    try {
      if (persistence.readThreadWithoutFolder(decodeThreadId(id)) !== undefined) {
        threadKind = "thread.text";
      } else if (persistence.readThreadWithCheckout(decodeThreadId(id)) !== undefined) {
        threadKind = "thread.checkout";
      } else if (folderThreadProjection.read(decodeThreadId(id)) !== undefined) {
        threadKind = "thread.folder";
      }
    } catch {
      return false;
    }
    return (
      threadKind !== undefined && (await windowCanOpenThread(windowId, threadKind, id, principal))
    );
  };
  // Which Projects a window can open, by the rule its threads are opened by.
  const windowCanOpenProjectById = async (
    windowId: WindowId,
    projectId: string,
  ): Promise<boolean> => {
    try {
      const workspace = readWindowReach(windowId);
      return windowCanOpenProject({
        project: persistence.readProject(decodeProjectId(projectId)),
        admitsFolderlessThread:
          workspace === undefined
            ? undefined
            : (id) => windowAdmitsProject(workspace, THREAD_ROUTE.text, id),
        canAccessCheckoutProject: (id) => canAccessCheckoutProject(windowId, id),
      });
    } catch {
      return false;
    }
  };
  // No route serves yet, so any compaction still running belongs to a host
  // process that has gone. A journal it cannot read must not keep the host
  // from starting: the compaction stays running, which refuses another one
  // on that thread, and every other surface still serves. The error is not
  // logged because a parse failure can quote the payload, which holds the
  // thread's identifiers.
  try {
    contextHarness.closeInterruptedCompactions();
  } catch {
    console.error("[context-compaction] Interrupted compactions could not be closed.");
  }
  const modeEnabled = (mode: typeof THREAD_ROUTE.text | typeof THREAD_ROUTE.folder) =>
    enabledModes(persistence.readShellSettings()?.settings ?? defaultShellSettings()).includes(
      mode,
    );
  const modelSwitchSupported = (providerInstanceId: ProviderInstance["id"]) =>
    providerRuntimeRegistry.observedState(providerInstanceId)?.capabilities.modelSwitch ===
    "supported";
  // The native session a text or folder thread's next turn would resume, read
  // as that turn's admission reads it: the thread's provider, its model or one
  // the provider can carry the session on to, and a cursor to resume from.
  const folderlessThreadRuntimeSession = (threadId: string) => {
    const id = decodeThreadId(threadId);
    const thread = readToolEnabledThreadWithoutFolder(persistence, id);
    if (thread === undefined) return undefined;
    const attempt = persistence.readFolderlessThreadView(id)?.turns.at(-1)?.attempts.at(-1);
    const resumeCursor = attempt?.resumeCursor;
    if (
      attempt === undefined ||
      resumeCursor === undefined ||
      String(attempt.providerInstanceId) !== String(thread.providerInstanceId) ||
      (String(attempt.modelId) !== String(thread.modelId) &&
        !modelSwitchSupported(thread.providerInstanceId))
    ) {
      return undefined;
    }
    return { thread, sessionId: attempt.providerSessionId, resumeCursor };
  };
  const folderRuntimeSession = (threadId: string) => {
    const id = decodeThreadId(threadId);
    const thread = folderThreadProjection.read(id);
    const latest = folderTurnProjection.latestForThread(id);
    const sessionId = latest?.providerSessionId;
    const resumeCursor = latest?.resumeCursor;
    if (
      thread === undefined ||
      latest === undefined ||
      sessionId === undefined ||
      resumeCursor === undefined ||
      String(latest.authority.providerInstanceId) !== String(thread.providerInstanceId) ||
      latest.authority.bindingRevisionId !== thread.bindingRevisionId ||
      (String(latest.authority.modelId) !== String(thread.modelId) &&
        !modelSwitchSupported(thread.providerInstanceId))
    ) {
      return undefined;
    }
    return {
      thread,
      workingDirectory: latest.authority.workingDirectory,
      sessionId,
      resumeCursor,
    };
  };
  const codeCompactionSessions = codeOperationRuntime?.compactionSessions;
  // Each thread's last turn and the Claude prompt cache it left, for the
  // offer to compact when the person comes back after it has expired.
  const promptCacheAfterLastTurn = new PromptCacheAfterLastTurn();
  const compactionRulesOf = (providerInstanceId: ProviderInstance["id"] | undefined) =>
    resolveAccountCompactionRules(
      persistence.readShellSettings()?.settings ?? defaultShellSettings(),
      providerInstanceId,
    );
  const sessionCompaction = new SessionCompactionService({
    promptCacheAfterLastTurn: (subject) => promptCacheAfterLastTurn.read(subject),
    claudeQuietCompaction: (providerInstanceId) =>
      resolveAccountCompactionRules(
        persistence.readShellSettings()?.settings ?? defaultShellSettings(),
        providerInstanceId,
      ).claudeQuietCompaction,
    harness: contextHarness,
    threads: {
      "thread.text": {
        read: (threadId) => {
          const thread = readToolEnabledThreadWithoutFolder(persistence, decodeThreadId(threadId));
          return thread === undefined ||
            thread.lifecycle === "deleting" ||
            thread.lifecycle === "deleted"
            ? undefined
            : {
                mode: THREAD_ROUTE.text,
                ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
                providerInstanceId: thread.providerInstanceId,
                modelId: thread.modelId,
                ...(thread.modelOptionValues === undefined
                  ? {}
                  : { modelOptionValues: thread.modelOptionValues }),
              };
        },
        turnRunning: (threadId) =>
          folderlessThreadService.isTurnActive(decodeThreadId(threadId)) ||
          folderlessThreadService.isTurnStarting(decodeThreadId(threadId)),
        // The check every folderless turn makes first: the thread must be active.
        turnRefusal: (threadId) =>
          folderlessThreadService.turnStandingRefusal(decodeThreadId(threadId)),
        conversation: (threadId) =>
          folderlessThreadService.sessionCompactionConversation(decodeThreadId(threadId)),
        conversationForCompaction: (threadId) =>
          folderlessThreadService.sessionCompactionConversationWithAttachments(
            decodeThreadId(threadId),
          ),
        scratchRoot: (threadId) => folderlessThreadService.scratchRoot(decodeThreadId(threadId)),
        runtimeSessions: {
          exists: (threadId) => folderlessThreadRuntimeSession(threadId) !== undefined,
          open: async (threadId) => {
            const session = folderlessThreadRuntimeSession(threadId);
            if (session === undefined) return undefined;
            const { thread } = session;
            return {
              acquire: {
                instanceId: thread.providerInstanceId,
                projectRoot: await folderlessThreadService.scratchRoot(thread.id),
                mode: THREAD_ROUTE.text,
              },
              resume: {
                sessionId: session.sessionId,
                resumeCursor: session.resumeCursor,
                // The posture every folderless turn runs under; the compaction
                // offers no tool at all.
                executionPolicy: "approval-gated",
                modelId: thread.modelId,
                ...(thread.modelOptionValues === undefined ||
                Object.keys(thread.modelOptionValues).length === 0
                  ? {}
                  : { modelOptionValues: thread.modelOptionValues }),
                tools: [],
              },
            };
          },
        },
      },
      "thread.folder": {
        read: (threadId) => {
          const thread = folderThreadProjection.read(decodeThreadId(threadId));
          if (
            thread === undefined ||
            thread.lifecycle === "deleting" ||
            thread.lifecycle === "deleted"
          ) {
            return undefined;
          }
          // The policy a folder turn on this thread is admitted under. A thread
          // whose Project cannot be read has no policy to check, so it has no
          // session to compact: an unreadable Project never reads as "no
          // policy, allowed".
          const project = persistence.readProject(thread.projectId);
          if (project === undefined || project.type !== THREAD_ROUTE.folder) return undefined;
          const providerPolicy = project.providerPolicy;
          return {
            mode: THREAD_ROUTE.folder,
            projectId: String(thread.projectId),
            providerInstanceId: thread.providerInstanceId,
            modelId: thread.modelId,
            ...(providerPolicy === undefined ? {} : { providerPolicy }),
            ...(thread.modelOptionValues === undefined
              ? {}
              : { modelOptionValues: thread.modelOptionValues }),
          };
        },
        // The decision a folder turn passes for its Project and binding.
        turnRefusal: (threadId) => {
          const thread = folderThreadProjection.read(decodeThreadId(threadId));
          return thread === undefined ? undefined : folderTurnService.turnStandingRefusal(thread);
        },
        turnRunning: (threadId) =>
          folderTurnService.isTurnActive(decodeThreadId(threadId)) ||
          folderTurnService.isTurnStarting(decodeThreadId(threadId)),
        conversation: (threadId) =>
          folderTurnService.sessionCompactionConversation(decodeThreadId(threadId)),
        // The Work stream is fed in process; the Chat stream reads the
        // journaled outcome itself.
        settled: (threadId, compaction) =>
          folderTurnService.compactionSettled(decodeThreadId(threadId), compaction),
        // A folder turn's provider session starts in the bound root; the
        // tool-free summary request starts there too and gains nothing.
        scratchRoot: async (threadId) => {
          const thread = folderThreadProjection.read(decodeThreadId(threadId));
          const project =
            thread === undefined ? undefined : persistence.readProject(thread.projectId);
          if (project === undefined || !("binding" in project)) {
            throw new Error("The Project folder is unavailable.");
          }
          return project.binding.canonicalRoot;
        },
        runtimeSessions: {
          exists: (threadId) => folderRuntimeSession(threadId) !== undefined,
          open: async (threadId) => {
            const session = folderRuntimeSession(threadId);
            if (session === undefined) return undefined;
            const { thread } = session;
            const project = persistence.readProject(thread.projectId);
            if (project?.type !== THREAD_ROUTE.folder) return undefined;
            // The compaction resumes this session on a connection of its own,
            // so a session kept past the last turn is stopped first.
            if (!(await folderTurnService.releaseSessionForCompaction(thread.id))) return undefined;
            return {
              acquire: {
                instanceId: thread.providerInstanceId,
                // The folder the session's turns ran in, inside the bound root.
                projectRoot: await resolveBoundThreadWorkingDirectory(
                  approvedWorkingFolderRoot(project, thread.workingFolderId) ?? "",
                  session.workingDirectory,
                ),
                mode: THREAD_ROUTE.folder,
              },
              resume: {
                sessionId: session.sessionId,
                resumeCursor: session.resumeCursor,
                // Never the thread's auto-accept: the compaction edits nothing.
                executionPolicy: "approval-gated",
                modelId: thread.modelId,
                ...(thread.modelOptionValues === undefined ||
                Object.keys(thread.modelOptionValues).length === 0
                  ? {}
                  : { modelOptionValues: thread.modelOptionValues }),
                tools: [],
              },
            };
          },
        },
      },
      ...(codeCompactionSessions === undefined
        ? {}
        : {
            "thread.checkout": {
              read: (threadId) => {
                const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
                if (thread === undefined || thread.lifecycle !== "active") return undefined;
                // A checkout turn passes its Project's provider policy, so the
                // compaction passes the same one.
                const project = persistence.readProject(thread.projectId);
                if (project?.type !== THREAD_ROUTE.checkout) return undefined;
                const providerPolicy = project.providerPolicy;
                return {
                  mode: THREAD_ROUTE.checkout,
                  projectId: String(thread.projectId),
                  providerInstanceId: thread.providerInstanceId,
                  modelId: thread.modelId,
                  ...(providerPolicy === undefined ? {} : { providerPolicy }),
                  ...(thread.modelOptionValues === undefined
                    ? {}
                    : { modelOptionValues: thread.modelOptionValues }),
                };
              },
              turnRunning: (threadId) => codeOperationRuntime?.turnInProgress?.(threadId) === true,
              // A checkout turn's Project access holds only for an active Code
              // Project, the rule its window check applies.
              turnRefusal: (threadId) => {
                const thread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
                return thread !== undefined &&
                  !projectService.hasActiveProject(thread.projectId, THREAD_ROUTE.checkout)
                  ? "project-unavailable"
                  : undefined;
              },
              runtimeSessions: {
                exists: codeCompactionSessions.exists,
                occupancy: codeCompactionSessions.occupancy,
                open: codeCompactionSessions.open,
              },
              // Read only for a limit rule's handover summary; the runtime keeps
              // the session itself.
              conversation: (threadId) => codeSessionConversation(decodeThreadId(threadId)) ?? [],
              // The summary is one tool-free request, so it runs in a private
              // host folder, never in the thread's checkout, removed once it ends.
              scratchRoot: async (threadId) => {
                const root = join(
                  persistence.dataDirectory,
                  "hand-off-scratch",
                  String(decodeThreadId(threadId)),
                );
                await mkdir(root, { recursive: true, mode: 0o700 });
                return root;
              },
              releaseScratchRoot: async (threadId) => {
                await rm(
                  join(
                    persistence.dataDirectory,
                    "hand-off-scratch",
                    String(decodeThreadId(threadId)),
                  ),
                  { recursive: true, force: true },
                );
              },
            },
          }),
    },
    modeEnabled,
    // The admission every folderless, folder and checkout turn asks of the harness.
    harnessAdmission: (scope) => {
      const admitted = nativeHarnessHooks.admitTurn({
        threadId: scope.threadId,
        mode: scope.mode,
        providerInstanceId: scope.providerInstanceId,
        modelId: scope.modelId,
        ...(scope.projectId === undefined ? {} : { projectId: decodeProjectId(scope.projectId) }),
      });
      if (admitted.kind === "draining") return "draining";
      return admitted.kind === "paused" ? "paused" : "admitted";
    },
    windowOpen: (windowId) =>
      windowAuthorityStore.listWindowIds().some((open) => String(open) === String(windowId)),
    conversationOwner: (providerInstanceId) => {
      const instance = persistence.readProviderInstance(providerInstanceId);
      if (instance === undefined) return undefined;
      return providerKeepsConversation(instance.driverKind) ? "runtime" : "host";
    },
    // What the adapter reported for this install; an instance the host has
    // not observed yet, or one not ready to report (a signed-out Claude lists
    // no capabilities), is undefined, so it reads as unavailable, not unable.
    runtimeCompaction: (providerInstanceId, mode) => {
      const observed = providerRuntimeRegistry.observedState(providerInstanceId);
      if (observed === undefined) return undefined;
      const answer = observed.capabilities.sessionCompaction?.[mode];
      if (answer !== undefined) return answer;
      return runtimeAnsweredCapabilities(observed.readiness) ? "unsupported" : undefined;
    },
    providerFacts: (providerInstanceId, modelId) => {
      const provider = persistence.readProviderInstance(providerInstanceId);
      if (provider === undefined) return undefined;
      const model = persistence
        .readProviderCatalog?.(providerInstanceId)
        ?.models.find((candidate) => String(candidate.id) === String(modelId));
      return { provider, ...(model === undefined ? {} : { model }) };
    },
    availableDriver: (providerInstanceId) => {
      const instance = persistence.readProviderInstance(providerInstanceId);
      if (instance === undefined || !instance.enabled) return undefined;
      const readiness = providerRuntimeRegistry.observedState(providerInstanceId)?.readiness;
      if (
        readiness === "unavailable" ||
        readiness === "unauthenticated" ||
        readiness === "incompatible"
      ) {
        return undefined;
      }
      try {
        return makeConfiguredProviderDriver(instance, configuredDriverOptions);
      } catch {
        return undefined;
      }
    },
    capacity: capacityScheduler,
    spendCeiling: spendCeilingService,
    backgroundCompaction: (providerInstanceId) =>
      compactionRulesOf(providerInstanceId).backgroundCompaction === true,
    uuid: randomUUID,
  });
  // A thread archived, deleted or marked Done takes no next request, so the
  // summary written for it in the background is dropped now; its request is
  // already on the ledger.
  const unsubscribeFinishedThreads = persistence.journal.subscribeCommitted((append) => {
    for (const subject of threadsFinishedBy(append)) contextHarness.discardPreparation(subject);
  });
  const idleCompactions = new IdleCompactions({
    compactions: sessionCompaction,
    latestCompaction: (subject) => contextHarness.latestCompaction(subject),
    cacheEnabled: (providerInstanceId) =>
      promptCacheRules(compactionRulesOf(providerInstanceId)).expiry,
    idleMinutes: (providerInstanceId) =>
      compactionRulesOf(providerInstanceId).autoCompactIdleMinutes,
  });
  const turnEndCompactions = new TurnEndCompactions({
    compactions: sessionCompaction,
    latestCompaction: (subject) => contextHarness.latestCompaction(subject),
    compactionExists: (subject, compactionId) =>
      contextHarness.compaction(subject, compactionId) !== undefined,
    // Asked only for a turn whose account follows Between scheduled runs:
    // the turn's end hands the rule a cache only then.
    nextRun: (subject) => {
      const threadId = String(subject.aggregateId);
      const mode = threadRouteForStream(subject.aggregateType);
      if (mode === undefined) return undefined;
      return nextThreadRun(
        mode,
        threadId,
        persistence.automationProjection.listDefinitions(),
        mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout
          ? (threadWakeups.service?.list(mode, threadId) ?? [])
          : [],
      );
    },
    background: (providerInstanceId) =>
      compactionRulesOf(providerInstanceId).backgroundCompaction === true,
    rules: (providerInstanceId) => {
      const rules = compactionRulesOf(providerInstanceId);
      return {
        octant: rules.autoCompactOctantWindowPercent,
        runtime: rules.autoCompactRuntimeWindowPercent,
        limit: rules.autoCompactLimitPercent,
      };
    },
    // The stored reading the usage page shows; reading it asks no provider.
    accountWindows: (providerInstanceId) => {
      const entry = providerUsageLimitsService
        .snapshot()
        .entries.find(
          (candidate) => String(candidate.providerInstanceId) === String(providerInstanceId),
        );
      return entry?.status === "available" ? (entry.limits.rateLimitWindows ?? []) : [];
    },
  });
  observeTurnEnded((scope, turn) => {
    const subject = decodeContextSubjectRef({
      aggregateType: THREAD_STREAM_BY_ROUTE[scope.mode],
      aggregateId: scope.threadId,
    });
    // The rules of the account that ran the turn: its own choice, else the default.
    const accountRules = compactionRulesOf(scope.providerInstanceId);
    const rules = promptCacheRules(accountRules);
    // Estimated whatever the rules: the offer on return reads it too.
    const cache =
      turn.stopReason === "end-of-turn"
        ? promptCacheAfterTurn(
            persistence.readProviderInstance(scope.providerInstanceId),
            turn.usage,
          )
        : undefined;
    promptCacheAfterLastTurn.turnEnded(subject, turn.endedAt, cache);
    idleCompactions.turnEnded({
      subject,
      endedAt: turn.endedAt,
      windowId: scope.windowId,
      idleEnabled: accountRules.autoCompactIdleMinutes !== null,
      cache: rules.expiry ? cache : undefined,
      providerInstanceId: scope.providerInstanceId,
    });
    turnEndCompactions.turnEnded({
      subject,
      turnKey: turn.endedAt,
      windowId: scope.windowId,
      cache: rules.schedule ? cache : undefined,
    });
  });
  // A recording the agent started and did not stop ends with its turn, also
  // one that ended with no summary (its runtime threw or the provider died).
  observeEveryTurnEnd((scope) => {
    browserAutomationService.endAgentRecordings(
      scope.windowId,
      decodeBrowserThreadId(String(scope.threadId)),
    );
  });
  const readBrowserAvailability = (windowId: WindowId, threadId: string) => {
    const checkoutThread = persistence.readThreadWithCheckout(decodeThreadId(threadId));
    const folderThread = folderThreadProjection.read(decodeThreadId(threadId));
    const textThread = persistence.readThreadWithoutFolder(decodeThreadId(threadId));
    const thread = checkoutThread ?? folderThread ?? textThread;
    const mode =
      checkoutThread !== undefined
        ? THREAD_ROUTE.checkout
        : folderThread !== undefined
          ? THREAD_ROUTE.folder
          : THREAD_ROUTE.text;
    if (
      thread === undefined ||
      !browserAuthority.canAccessWindow(windowId, decodeBrowserThreadId(String(thread.id)), mode)
    )
      return { status: "unknown" as const };
    const effective =
      checkoutThread === undefined
        ? undefined
        : (codeOperationRuntime?.threadWithActiveTurnPosture?.(
            codeSessionAuthority.effectiveThread(windowId, checkoutThread),
          ) ?? codeSessionAuthority.effectiveThread(windowId, checkoutThread));
    const observed = providerRuntimeRegistry.observedState(
      effective?.providerInstanceId ?? thread.providerInstanceId,
    );
    return browserAgentAvailability({
      toolTransport: browserToolTransport(
        observed,
        String(effective?.modelId ?? thread.modelId),
        // Chat has no Full access, so only a folder or checkout thread has a level.
        effective !== undefined
          ? appToolLevelForThread(
              persistence,
              effective,
              deps.resolveThreadStrict(String(effective.id)),
            )
          : folderThread !== undefined
            ? appToolLevelForThread(
                persistence,
                folderThread,
                deps.resolveThreadStrict(String(folderThread.id)),
              )
            : undefined,
      ),
      hostLendsBrowser:
        (checkoutThread !== undefined && codeOperationRuntime !== undefined) ||
        folderThread !== undefined,
      toolConstraints: effective?.toolConstraints ?? checkoutThread?.toolConstraints ?? [],
      readOnly: effective?.executionPolicy === "plan" || folderThread?.access === "plan",
    });
  };
  const taskAccessFacts = createTaskAccessFacts({
    browser: (subject, windowId) => readBrowserAvailability(windowId, String(subject.aggregateId)),
    subject: createTaskAccessSubjectReader({
      [THREAD_ROUTE.checkout]: (id) => persistence.readThreadWithCheckout(id),
      [THREAD_ROUTE.folder]: (id) => folderThreadProjection.read(id),
      project: (id) => persistence.readProject(id),
      checkoutSettings: () =>
        persistence.readCheckoutSettings()?.settings ?? {
          defaultExecutionPolicy: "approval-gated",
        },
      folderSettings: () =>
        folderThreadProjection.settings() ?? { defaultAccess: DEFAULT_FOLDER_THREAD_ACCESS },
      canAccessCheckoutProject,
      session: codeSessionAuthority,
      activeCode: (thread) => codeOperationRuntime?.threadWithActiveTurnPosture?.(thread) ?? thread,
      runningWork: (id) => folderTurnService.runningTurnAccess(id),
      holdsServerFolderThread: (thread) =>
        serverWorkProjectOf(serverProjectStore, thread) !== undefined,
      workStanding: (thread) => folderTurnService.turnStandingRefusal(thread),
      tainted: (id) =>
        readThreadExternalContentTaint(persistence.connection, id).externalContentIngested,
    }),
    instance: (id) => persistence.readProviderInstance(id),
    observed: (id) => providerRuntimeRegistry.observedState(id),
    strict: (subject) => deps.resolveThreadStrict(String(subject.aggregateId)),
    projectCodeTrusted: (subject) => {
      const id = String(subject.aggregateId);
      const strict = deps.resolveThreadStrict(id);
      if (subject.aggregateType === "thread.checkout") {
        const checkoutThread = persistence.readThreadWithCheckout(decodeThreadId(id));
        if (checkoutThread === undefined) return false;
        const active =
          codeOperationRuntime?.threadWithActiveTurnPosture?.(checkoutThread) ?? checkoutThread;
        return appToolLevelForThread(persistence, active, strict).projectCodeTrusted === true;
      }
      if (subject.aggregateType === "thread.folder") {
        const folderThread = folderThreadProjection.read(decodeThreadId(id));
        if (folderThread === undefined) return false;
        const runningAccess = folderTurnService.runningTurnAccess(id);
        const active =
          runningAccess === undefined ? folderThread : { ...folderThread, access: runningAccess };
        return appToolLevelForThread(persistence, active, strict).projectCodeTrusted === true;
      }
      return false;
    },
    reviewer: hostShield.describe,
    clock: () => new Date().toISOString(),
  });
  const contextRoutes = createContextRouteHandler({
    service: {
      taskAccess: (subject, _principal, windowId) => taskAccessFacts(subject, windowId),
      inspect: (subject, afterSequence, principal) =>
        sessionCompaction.inspect(subject, afterSequence, principal),
      execute: (command, principal, windowId, deviceActor) =>
        command.kind === "compact-session"
          ? sessionCompaction.start(command, principal, windowId, undefined, deviceActor)
          : contextHarness.execute(command),
      compactionState: (subject, principal) => sessionCompaction.state(subject, principal),
    },
    windowCanOpenThread,
    windowCanOpenProject: windowCanOpenProjectById,
    windowAuthorityStore,
    maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
  });
  const taskProfileThread = (threadId: string, mode: FolderBoundRoute) => {
    const thread =
      mode === THREAD_ROUTE.folder
        ? folderThreadProjection.read(decodeThreadId(threadId))
        : persistence.readThreadWithCheckout(decodeThreadId(threadId));
    return thread?.lifecycle === "active" ? thread : undefined;
  };
  const flowTaskFacts = (
    windowId: WindowId,
    projectId: import("@octant/contracts").ProjectId,
    task: Pick<BrowserFlowTask, "threadId" | "mode">,
  ) => {
    if (serverProjectStore.project(String(projectId)) !== undefined) return undefined;
    const thread = taskProfileThread(String(task.threadId), task.mode);
    if (
      thread === undefined ||
      thread.completedAt !== undefined ||
      thread.snooze !== undefined ||
      String(thread.projectId) !== String(projectId) ||
      !browserAuthority.canAccessWindow(windowId, task.threadId, task.mode)
    )
      return undefined;
    if (
      task.mode === THREAD_ROUTE.checkout
        ? codeOperationRuntime?.turnInProgress?.(String(task.threadId)) !== false
        : folderTurnService.isTurnStarting(decodeThreadId(String(task.threadId))) ||
          folderTurnService.isTurnActive(decodeThreadId(String(task.threadId)))
    )
      return undefined;
    // A flow runs between turns (a running turn refused above), so the level
    // it runs at is the one the thread holds now: a runtime that carries
    // Octant's tools only at Full access serves a Full access thread's flow.
    if (
      browserToolTransport(
        providerRuntimeRegistry.observedState(thread.providerInstanceId),
        String(thread.modelId),
        appToolLevelForThread(persistence, thread, deps.resolveThreadStrict(String(thread.id))),
      ) !== true
    )
      return undefined;
    const authority = browserAuthority.resolve(task.threadId, task.mode);
    if (authority === undefined) return undefined;
    const checkoutThread =
      task.mode === THREAD_ROUTE.checkout
        ? persistence.readThreadWithCheckout(decodeThreadId(String(task.threadId)))
        : undefined;
    const folderThread =
      task.mode === THREAD_ROUTE.folder
        ? folderThreadProjection.read(decodeThreadId(String(task.threadId)))
        : undefined;
    if (checkoutThread !== undefined) {
      const checkout = persistence.readCodeCheckout(checkoutThread.checkoutId);
      if (
        checkout === undefined ||
        checkout.kind === "remote-root" ||
        checkout.availability !== "available"
      )
        return undefined;
    }
    if (folderThread?.completionConfirmed === true) return undefined;
    if (!isToolAllowedByAllowlist(checkoutThread?.toolConstraints ?? [], BROWSER_TOOL_NAME))
      return undefined;
    const policy =
      checkoutThread?.executionPolicy ??
      folderAccessOf(folderThread?.access ?? DEFAULT_FOLDER_THREAD_ACCESS).executionPolicy;
    if (policy === "plan") return undefined;
    const inspectedContext = browserAutomationService.inspectThread(
      windowId,
      task.threadId,
    ).context;
    // A stopped/expired page does not choose the profile for a new navigation.
    const context =
      inspectedContext?.state === "active" || inspectedContext?.state === "creating"
        ? inspectedContext
        : undefined;
    const choice = thread.browserTaskProfile ?? "private";
    const profile =
      context === undefined
        ? choice === "project"
          ? `project:${projectId}`
          : choice
        : browserProfileKey(storedBrowserProfile(context.policy.profile));
    const settings = persistence.readShellSettings()?.settings ?? defaultShellSettings();
    const digest = (value: unknown) =>
      createHash("sha256").update(JSON.stringify(value)).digest("hex");
    const accessLabel = accessLevelName(
      policy,
      checkoutThread?.autoApprove === true || folderThread?.access === "auto",
    );
    const profileLabel =
      profile === "private"
        ? "Private"
        : profile === "personal"
          ? "Personal"
          : profile.startsWith("project:")
            ? "Project"
            : `Account ${profile.slice("account:".length, "account:".length + 8)}`;
    return {
      thread,
      authority,
      policy,
      accessLabel,
      profileLabel,
      constraints: checkoutThread?.toolConstraints,
      fingerprint: digest({
        authority,
        model: thread.modelId,
        version: thread.version,
        profile,
        policy,
      }),
      resumeFingerprint: digest({
        context: context?.contextId,
        contextProfile: context?.policy.profile,
        allowedOrigins: context?.policy.allowedOrigins,
        binding:
          context === undefined ? undefined : browserModelBindings.get(String(context.contextId)),
        origins: settings.rememberedBrowserOrigins,
        profiles: settings.rememberedBrowserProfileSites,
      }),
    };
  };
  const flowRuns = new BrowserFlowRuns({
    readFlow: (projectId, name) => browserFlowService.get(projectId, name),
    tasks: (windowId, projectId) =>
      [
        ...folderThreadProjection
          .list()
          .filter((thread) => String(thread.projectId) === String(projectId))
          .map((thread) => ({
            threadId: decodeBrowserThreadId(String(thread.id)),
            mode: THREAD_ROUTE.folder,
            title: thread.title.slice(0, 512).trim(),
          })),
        ...persistence
          .readThreadsWithCheckout()
          .filter((thread) => String(thread.projectId) === String(projectId))
          .map((thread) => ({
            threadId: decodeBrowserThreadId(String(thread.id)),
            mode: THREAD_ROUTE.checkout,
            title: thread.title.slice(0, 512).trim(),
          })),
      ].flatMap((task) => {
        const facts = flowTaskFacts(windowId, projectId, task);
        return facts === undefined
          ? []
          : [
              {
                ...task,
                modelId: facts.thread.modelId,
                accessLabel: facts.accessLabel,
                profileLabel: facts.profileLabel,
              },
            ];
      }),
    bindTask: (windowId, projectId, task, actor) => {
      const facts = flowTaskFacts(windowId, projectId, task);
      if (facts === undefined) return undefined;
      let custody: BrowserFlowCustody | undefined;
      const tools = createBrowserAppManagedTools({
        windowId,
        threadId: task.threadId,
        mode: task.mode,
        modelId: String(facts.thread.modelId),
        resolveModelId: () => taskProfileThread(String(task.threadId), task.mode)?.modelId,
        resolveTaskProfile: () =>
          taskProfileThread(String(task.threadId), task.mode)?.browserTaskProfile,
        resolveAuthority: (threadId, mode) => browserAuthority.resolve(threadId, mode),
        modelBindings: browserModelBindings,
        executionPolicy: facts.policy,
        ...(facts.constraints === undefined ? {} : { toolConstraints: facts.constraints }),
        approvals: browserToolApprovalService,
        uuid: randomUUID,
        browser: {
          pageToolsEnabled: browserAutomationService.pageToolsEnabled,
          inspectThread: (owner, threadId) =>
            browserAutomationService.inspectThread(owner, threadId),
          create: (command) =>
            browserAutomationService.create({
              ...command,
              ...(actor === undefined ? {} : { actor }),
              ...(custody === undefined ? {} : { flowRun: custody }),
            }),
          act: (command) =>
            browserAutomationService.act({
              ...command,
              ...(actor === undefined ? {} : { actor }),
              ...(custody === undefined ? {} : { flowRun: custody }),
            }),
          releaseThread: (owner, threadId, endedBy, releaseActor) =>
            browserAutomationService.releaseThread(owner, threadId, endedBy, releaseActor ?? actor),
          snapshotRefs: (owner, threadId) => browserAutomationService.snapshotRefs(owner, threadId),
        },
      });
      return {
        fingerprint: facts.fingerprint,
        resumeFingerprint: facts.resumeFingerprint,
        refs: () => browserAutomationService.snapshotRefs(windowId, task.threadId),
        execute: async (step, signal) => {
          const result = await tools.execute({
            name: BROWSER_TOOL_NAME,
            inputJson: JSON.stringify(step),
            signal,
          });
          return { ...result, isError: result.isError === true };
        },
        claim: (current) => {
          custody = browserAutomationService.claimFlowRun({
            windowId,
            threadId: task.threadId,
            mode: task.mode,
            current: (requiresApprovedPage) => {
              if (!current()) return false;
              if (!requiresApprovedPage) return true;
              const context = browserAutomationService.inspectThread(
                windowId,
                task.threadId,
              ).context;
              const binding =
                context === undefined
                  ? undefined
                  : browserModelBindings.get(String(context.contextId));
              return (
                context?.state === "active" &&
                binding !== undefined &&
                binding.approval !== "pending" &&
                String(binding.modelId) === String(facts.thread.modelId) &&
                sameToolActionAuthority(binding.authority, facts.authority)
              );
            },
          });
          return custody;
        },
      };
    },
    uuid: randomUUID,
    now: Date.now,
  });
  onWindowRevoked((windowId) => flowRuns.revokeWindow(windowId));
  const browserAutomationRoutes = createBrowserAutomationRouteHandler({
    agentAvailability: (windowId, threadId) => readBrowserAvailability(windowId, String(threadId)),
    service: browserAutomationService,
    pageOffers: browserPageOffers,
    taskProfiles: {
      read: (threadId, mode) => {
        const thread = taskProfileThread(String(threadId), mode);
        return thread === undefined
          ? undefined
          : {
              version: thread.version,
              profile: thread.browserTaskProfile ?? "private",
              modelId: String(thread.modelId),
            };
      },
      save: async (windowId, command, commit) => {
        let committed = false;
        const commitBrowserProfile = (persist: () => void) =>
          commit(() => {
            persist();
            committed = true;
          });
        try {
          const common = {
            expectedVersion: command.expectedVersion,
            browserTaskProfile: command.profile,
          };
          if (command.mode === THREAD_ROUTE.folder) {
            await folderThreadService.execute(
              windowId,
              {
                ...common,
                kind: THREAD_COMMAND.folder.changeBrowserProfile,
                threadId: decodeThreadId(String(command.threadId)),
              },
              { commitBrowserProfile },
            );
          } else {
            await routeCheckoutThreadService.execute(
              windowId,
              {
                ...common,
                kind: THREAD_COMMAND.checkout.changeBrowserProfile,
                threadId: decodeThreadId(String(command.threadId)),
              },
              undefined,
              { commitBrowserProfile },
            );
          }
        } catch {
          /* A refused journal never calls the final promotion. A later edit
           * cannot turn a completed switch into a persistence failure. */
        }
        if (committed) return { status: "saved" };
        return {
          status: "refused",
          failure: {
            category: "stale",
            message:
              "The task's Browser profile could not be saved. The page was not replaced; reload and retry.",
          },
        };
      },
      bind: (contextId, modelId, authority) =>
        rememberModelBinding(browserModelBindings, contextId, {
          modelId,
          authority,
          approval: "pending",
        }),
    },
    credentialUse: browserCredentialUseService,
    sessionGrants: browserSessionGrants,
    uploadPermissions: browserUploadPermissions,
    downloadPermissions: browserDownloadPermissions,
    captures: browserCaptures,
    listDownloads: (threadId) =>
      listBrowserDownloads(
        { journal: persistence.journal, connection: persistence.connection },
        threadId,
      ),
    windowCanOpenThread: windowCanOpenThreadById,
    projectBrowsers: liveProjectBrowsers,
    projectAgentPages: {
      windowCanOpenProject: windowCanOpenProjectById,
      threadTitle: (threadId, mode) => {
        try {
          return mode === THREAD_ROUTE.folder
            ? folderThreadProjection.read(decodeThreadId(String(threadId)))?.title
            : persistence.readThreadWithCheckout(decodeThreadId(String(threadId)))?.title;
        } catch {
          return undefined;
        }
      },
    },
    profiles: browserProfileService,
    flows: browserFlowService,
    flowRuns,
    pairedBrowserControl: pairedBrowserControlService,
    resolvePairedDeviceName,
    isPairedDeviceSessionCurrent,
    extensions: browserExtensionService,
    authority: browserAuthority,
    approvals: browserToolApprovalService,
    windowAuthorityStore,
    maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
    hubActScope: hubActScopeSlot.current,
    workspaceThreadProjectId: workspaceThreadProjectId({
      readThreadWithCheckout: (threadId) => persistence.readThreadWithCheckout(threadId),
      readThreadWithFolderGrant: (threadId) => folderThreadProjection.read(threadId),
    }),
    answeredElsewhere,
  });
  const agentMessageRoutes = createAgentMessageRouteHandler({
    windowAuthorityStore,
    projection: agentMessageProjection,
    windowCanOpenThread: windowCanOpenThreadById,
  });
  return {
    agentMessageRoutes,
    browserAutomationRoutes,
    flowRuns,
    contextRoutes,
    idleCompactions,
    unsubscribeFinishedThreads,
    windowCanOpenThread,
  };
}

export type ContextWiring = ReturnType<typeof wireContext>;
