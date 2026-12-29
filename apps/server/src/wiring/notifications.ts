import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { readToolEnabledThreadWithoutFolder } from "../folderless/folderlessToolAuthority";
import { projectConversationId } from "../checkout/projectConversationBinding";
import { randomUUID } from "node:crypto";
import {
  IMAGE_JOB_QUEUED,
  THREAD_STREAM_BY_ROUTE,
  decodeImageGenerationScopeId,
  decodeThreadId,
  decodeHostPushReceivingDevicesV1,
  LOCAL_HOST_ID,
  MessageSender,
  type WorkspaceLayoutNode,
  type LiveStatusRowState,
  type UtcTimestamp,
} from "@octant/contracts";
import { Schema } from "effect";
import {
  activePaneContext,
  defaultShellSettings,
  enabledModes,
  extractFolderTurnMaterialOutcome,
  hasImageJobInTurnSpan,
  hasRefusedSentMessages,
  isCredentialToolName,
  isImageResultToolName,
  isPlanChangeToolName,
  isSilentCoordinatorTurnCompletion,
} from "@octant/domain";
import type { CodeEvidenceStore } from "../checkout/codeEvidenceStore";
import { readCodeProviderTurnQuietFacts } from "../checkout/codeProviderTurnRecordedState";
import { readDeviceRegistrations } from "../persistence/remoteAccessProjection";
import { readLastPushDeliveryPerDevice } from "../persistence/pushDeliveryRecentProjection";
import {
  liveStatusProgress,
  type LiveStatusRowInput,
} from "@octant/domain/push-notification-policy";
import { Effect } from "effect";
import type { CodeOperationRuntime } from "../checkout/codeOperationRuntime";
import {
  COORDINATOR_ESCALATION_EVENT_NAMES,
  escalationWait,
  type CoordinatorEscalations,
} from "../coordinator/coordinatorEscalationJournal";
import type { CoordinatorService } from "../coordinator/coordinatorService";
import type { LiveTurnRegistry } from "../liveTurn/liveTurnRegistry";
import { THREAD_MESSAGE_QUEUE_CHANGED } from "../messageQueue/threadMessageQueuePersistence";
import {
  LiveStatusDeliveryService,
  type LiveStatusHostSnapshot,
} from "../remote/liveStatusDeliveryService";
import {
  ThreadNotificationDeliveryService,
  threadNotificationFactOf,
  type ThreadNotificationDeliveryOptions,
} from "../remote/threadNotificationDeliveryService";
import type { WaitingAskListener } from "../waitingAsk";
import type { WindowAuthorityStore } from "../windowAuthorityStore";
import { OCTANT_LOCAL_ACTOR_ID, type ShellServiceApi } from "../shellService";
import type { ServerStart } from "./serverShape";
import type { AutomationWiring } from "./automation";
import type { FolderlessThreadWiring } from "./folderlessThreads";
import type { FoundationsWiring } from "./foundations";

export type ThreadNotificationDependencies = Pick<ServerStart, "persistence"> &
  Pick<
    AutomationWiring,
    | "hasPushStanding"
    | "heldSecretValues"
    | "pushComputerLabel"
    | "pushDeliveryTransport"
    | "pushNotificationTokenStore"
    | "pushRateWindows"
    | "pushReceivingDevicesSlot"
  > &
  Pick<FolderlessThreadWiring, "folderlessThreadHiddenThreadIds"> &
  Pick<FoundationsWiring, "folderThreadProjection" | "workCoordinatorProjection"> & {
    readonly folderlessThreadService: Pick<
      FolderlessThreadWiring["folderlessThreadService"],
      "hasOpenQuestion"
    >;
    readonly codeOperationRuntime: Pick<CodeOperationRuntime, "hasOpenTurnRequest"> | undefined;
    readonly codeEvidence?: Pick<CodeEvidenceStore, "read"> | undefined;
    readonly windowAuthorityStore: Pick<WindowAuthorityStore, "listDesktopWindowIds">;
    readonly shellService: Pick<ShellServiceApi, "readBootstrap">;
    readonly holdCompletion?: ThreadNotificationDeliveryOptions["holdCompletion"];
    readonly coordinatorEscalations: Pick<CoordinatorEscalations, "openFor">;
    readonly coordinatorService: Pick<CoordinatorService, "answerWaits">;
    readonly liveTurns?: Pick<LiveTurnRegistry, "read"> &
      Partial<Pick<LiveTurnRegistry, "subscribeProgress">>;
  };

function decoded<A>(decode: (value: unknown) => A, value: string): A | undefined {
  try {
    return decode(value);
  } catch {
    return undefined;
  }
}

/**
 * Ordinary-thread notifications and live status (iOS Live Activities & Android
 * Live Updates) for paired phones. Both services follow the journal as it
 * commits and share the Automation path's registrations, secret check, and
 * transport, so direct-push availability and a device's standing govern all of
 * them. Outside-agent names are not prefixed to thread titles, and hidden
 * threads/bots are filtered before entering the push builder.
 */
export function wireThreadNotifications(deps: ThreadNotificationDependencies) {
  const {
    folderlessThreadHiddenThreadIds,
    hasPushStanding,
    heldSecretValues,
    liveTurns,
    persistence,
    pushComputerLabel,
    pushDeliveryTransport,
    pushNotificationTokenStore,
    pushRateWindows,
    pushReceivingDevicesSlot,
    folderThreadProjection,
    workCoordinatorProjection,
  } = deps;
  return Effect.gen(function* () {
    const projectNameFor = (projectId: string | undefined): string | undefined => {
      if (projectId === undefined) return undefined;
      return persistence.readProjects().find((project) => String(project.id) === projectId)?.name;
    };

    // A thread a paired device could read: it still exists, is not being
    // deleted, is not a hidden lane, and its mode is on. Anything else names
    // nothing to the phone.
    const readThread: ThreadNotificationDeliveryOptions["readThread"] = (threadId) => {
      const settings = persistence.readShellSettings()?.settings ?? defaultShellSettings();
      const modes = enabledModes(settings);
      const filters = settings.mobileThreadViews?.filters ?? [];
      const needsCoordinator = filters.some((filter) => filter.mode === "coordinators");
      const folderlessThreadId = decoded(decodeThreadId, threadId);
      const textThread =
        folderlessThreadId === undefined
          ? undefined
          : persistence.readThreadWithoutFolder(folderlessThreadId);
      if (textThread !== undefined) {
        if (
          textThread.toolsOff === true ||
          !modes.includes(THREAD_ROUTE.text) ||
          folderlessThreadHiddenThreadIds().has(threadId)
        )
          return undefined;
        if (textThread.lifecycle === "deleting" || textThread.lifecycle === "deleted")
          return undefined;
        const projectName = projectNameFor(
          textThread.projectId === undefined ? undefined : String(textThread.projectId),
        );
        return {
          mode: THREAD_ROUTE.text,
          title: textThread.title,
          filters,
          ...(textThread.projectId === undefined
            ? {}
            : { projectId: String(textThread.projectId) }),
          ...(projectName === undefined ? {} : { projectName }),
        };
      }
      const workId = decoded(decodeThreadId, threadId);
      const folderThread = workId === undefined ? undefined : folderThreadProjection.read(workId);
      if (folderThread !== undefined) {
        if (!modes.includes(THREAD_ROUTE.folder)) return undefined;
        if (folderThread.lifecycle === "deleting" || folderThread.lifecycle === "deleted")
          return undefined;
        const projectName = projectNameFor(String(folderThread.projectId));
        const designation = needsCoordinator
          ? workCoordinatorProjection.readDesignation(folderThread.projectId)
          : undefined;
        return {
          mode: THREAD_ROUTE.folder,
          title: folderThread.title,
          filters,
          projectId: String(folderThread.projectId),
          coordinator:
            needsCoordinator &&
            ((folderThread.lifecycle === "active" &&
              folderThread.coordinatorThreadId === undefined &&
              folderThreadProjection.projectConversationId(folderThread.projectId) ===
                folderThread.id) ||
              (designation?.kind === "designated" &&
                String(designation.coordinatorThreadId) === threadId)),
          ...(projectName === undefined ? {} : { projectName }),
        };
      }
      const codeId = decoded(decodeThreadId, threadId);
      const checkoutThread =
        codeId === undefined ? undefined : persistence.readThreadWithCheckout(codeId);
      if (checkoutThread !== undefined && modes.includes(THREAD_ROUTE.checkout)) {
        const projectName = projectNameFor(String(checkoutThread.projectId));
        return {
          mode: THREAD_ROUTE.checkout,
          title: checkoutThread.title,
          filters,
          projectId: String(checkoutThread.projectId),
          coordinator:
            checkoutThread.coordinator === true ||
            (needsCoordinator &&
              (String(persistence.readCheckoutPlannerThreadId(checkoutThread.projectId)) ===
                threadId ||
                (checkoutThread.lifecycle === "active" &&
                  checkoutThread.coordinatorThreadId === undefined &&
                  projectConversationId(persistence.journal, checkoutThread.projectId) ===
                    checkoutThread.id))),
          ...(projectName === undefined ? {} : { projectName }),
        };
      }
      return undefined;
    };

    // Only a bootstrapped desktop with a current registration can show a
    // local conversation. Saved layouts, other modes and hidden panes cannot.
    const openOnDesktop: ThreadNotificationDeliveryOptions["openOnDesktop"] = (threadId, mode) =>
      deps.windowAuthorityStore.listDesktopWindowIds().some((windowId) => {
        const workspace = deps.shellService.readBootstrap(windowId)?.workspace;
        if (
          workspace?.activeMode !== mode ||
          activePaneContext(workspace, mode).host !== LOCAL_HOST_ID
        )
          return false;
        // Narrow windows present just the active pane. The saved split has
        // no viewport information, so only count the pane known to be shown.
        const shownPaneId = workspace.focusedPaneId ?? workspace.activePaneIds[mode];
        const showsThread = (layout: WorkspaceLayoutNode): boolean => {
          if (layout.kind === "split")
            return showsThread(layout.first) || showsThread(layout.second);
          if (layout.paneId !== shownPaneId) return false;
          const { surface } = layout;
          return (
            surface.kind === "thread" &&
            surface.threadId === threadId &&
            (!("hostId" in surface) || !surface.hostId || surface.hostId === LOCAL_HOST_ID)
          );
        };
        return showsThread(workspace.layouts[mode]);
      });

    // Outstanding asks (approvals and user-input requests) take precedence over
    // a still-registered live turn in Work, Code, and Chat because
    // `LiveTurnRegistry` keeps the turn entry alive while paused on the person.
    type PendingAskKind = "approval-needed" | "needs-input";
    interface PendingAskEntry {
      readonly status: PendingAskKind;
      readonly updatedAt: UtcTimestamp;
      readonly replacesPending: boolean;
      readonly isPending?: () => boolean;
      deliveryHeld?: boolean;
    }
    const pendingAsksByThread = new Map<string, Map<string, PendingAskEntry>>();

    const addPendingAsk = (
      threadId: string,
      askKey: string,
      status: PendingAskKind,
      updatedAt: string,
      isPending?: () => boolean,
    ) => {
      let asks = pendingAsksByThread.get(threadId);
      if (asks === undefined) {
        asks = new Map();
        pendingAsksByThread.set(threadId, asks);
      }
      const entry: PendingAskEntry = {
        status,
        updatedAt: updatedAt as UtcTimestamp,
        replacesPending: asks.has(askKey),
        ...(isPending ? { isPending } : {}),
      };
      asks.set(askKey, entry);
      // A provider may reuse an id. Only this occurrence can release its alert.
      return () => !entry.deliveryHeld && pendingAsksByThread.get(threadId)?.get(askKey) === entry;
    };

    const clearPendingAsk = (threadId: string, askKey: string) => {
      const asks = pendingAsksByThread.get(threadId);
      if (!asks?.delete(askKey)) return;
      if (asks.size === 0) pendingAsksByThread.delete(threadId);
      // Code answers and withdrawals can be the last event while a turn
      // continues, and do not themselves trigger a live-status refresh.
      liveStatusNotifications.refreshAll();
    };

    const clearPendingAsksWithPrefix = (threadId: string, prefix: string) => {
      const asks = pendingAsksByThread.get(threadId);
      if (asks === undefined) return;
      for (const key of asks.keys()) {
        if (key.startsWith(prefix)) asks.delete(key);
      }
      if (asks.size === 0) pendingAsksByThread.delete(threadId);
    };

    // A child or terminal can hold an ask on the thread beyond the parent's
    // turn. Only the service holding it knows when it has gone away.
    const pruneSettledHostAsks = () => {
      let changed = false;
      for (const [threadId, asks] of pendingAsksByThread) {
        for (const [key, entry] of asks) {
          if (entry.isPending?.() === false) {
            asks.delete(key);
            changed = true;
          }
        }
        if (asks.size === 0) pendingAsksByThread.delete(threadId);
      }
      return changed;
    };

    const pendingAskOf = (threadId: string): PendingAskEntry | undefined => {
      const asks = pendingAsksByThread.get(threadId);
      if (asks === undefined || asks.size === 0) return undefined;
      let fallback: PendingAskEntry | undefined;
      for (const entry of asks.values()) {
        if (entry.deliveryHeld || entry.isPending?.() === false) continue;
        if (entry.status === "approval-needed") return entry;
        fallback ??= entry;
      }
      return fallback;
    };

    /** A worker's requests nobody has answered yet: one whose answer is on its way asks nobody. */
    const unansweredRequestsOf = (threadId: string) =>
      deps.coordinatorEscalations
        .openFor(threadId)
        .filter(({ escalationId }) => !deps.coordinatorService.answerWaits(threadId, escalationId));

    // Recent non-working terminal/parked thread outcomes observed during this
    // host run, used when no ask is waiting and no live turn is running.
    const observedOutcomes = new Map<
      string,
      { readonly status: LiveStatusRowState; readonly updatedAt: UtcTimestamp }
    >();

    const recordOutcome = (threadId: string, status: LiveStatusRowState, updatedAt: string) => {
      observedOutcomes.set(threadId, { status, updatedAt: updatedAt as UtcTimestamp });
      if (observedOutcomes.size > 200) {
        const oldest = observedOutcomes.keys().next().value;
        if (oldest !== undefined) observedOutcomes.delete(oldest);
      }
    };

    const recordField = (value: unknown, key: string): unknown =>
      typeof value === "object" && value !== null
        ? (value as Record<string, unknown>)[key]
        : undefined;

    const stringField = (value: unknown, key: string): string | undefined => {
      const field = recordField(value, key);
      return typeof field === "string" && field.length > 0 ? field : undefined;
    };

    const decodeOptionalSender = (value: unknown): MessageSender | undefined => {
      if (value === undefined) return undefined;
      try {
        return Schema.decodeUnknownSync(MessageSender)(value);
      } catch {
        return undefined;
      }
    };

    const turnSenders = new Map<string, MessageSender>();
    const turnAcceptedAt = new Map<string, string>();
    const materialTurns = new Set<string>();
    const recentImageJobsByScope = new Map<string, Array<{ readonly createdAt: string }>>();
    const rememberTurnSender = (
      threadId: string,
      turnId: string | undefined,
      sender: MessageSender | undefined,
      acceptedAt?: string,
    ) => {
      if (turnId === undefined) return;
      const key = `${threadId}:${turnId}`;
      if (acceptedAt !== undefined) {
        turnAcceptedAt.delete(key);
        turnAcceptedAt.set(key, acceptedAt);
        if (turnAcceptedAt.size > 512) {
          const oldest = turnAcceptedAt.keys().next().value;
          if (oldest !== undefined) turnAcceptedAt.delete(oldest);
        }
      }
      if (sender === undefined) return;
      turnSenders.delete(key);
      turnSenders.set(key, sender);
      if (turnSenders.size > 512) {
        const oldest = turnSenders.keys().next().value;
        if (oldest !== undefined) {
          turnSenders.delete(oldest);
          materialTurns.delete(oldest);
          turnAcceptedAt.delete(oldest);
        }
      }
    };
    const rememberImageJob = (scopeId: string, createdAt: string) => {
      const existing = recentImageJobsByScope.get(scopeId) ?? [];
      recentImageJobsByScope.delete(scopeId);
      const next = [...existing.slice(-31), { createdAt }];
      recentImageJobsByScope.set(scopeId, next);
      if (recentImageJobsByScope.size > 256) {
        const oldest = recentImageJobsByScope.keys().next().value;
        if (oldest !== undefined) recentImageJobsByScope.delete(oldest);
      }
    };
    const imageJobsForThread = (
      threadId: string,
    ): ReadonlyArray<{ readonly createdAt: string }> => {
      const observed = recentImageJobsByScope.get(threadId) ?? [];
      const projection = persistence.imageJobProjection;
      if (projection === undefined) return observed;
      try {
        const projected = projection.listByScope(decodeImageGenerationScopeId(threadId));
        if (observed.length === 0) return projected;
        if (projected.length === 0) return observed;
        return [...projected, ...observed];
      } catch {
        return observed;
      }
    };
    const markTurnMaterial = (threadId: string, turnId: string | undefined) => {
      if (turnId === undefined) return;
      const key = `${threadId}:${turnId}`;
      materialTurns.delete(key);
      materialTurns.add(key);
      if (materialTurns.size > 512) {
        const oldest = materialTurns.values().next().value;
        if (oldest !== undefined) materialTurns.delete(oldest);
      }
    };

    const isCoordinatorThread = (threadId: string): boolean => {
      const id = decoded(decodeThreadId, threadId);
      if (id === undefined) return false;
      const checkoutThread = persistence.readThreadWithCheckout(id);
      if (checkoutThread !== undefined) {
        return (
          checkoutThread.coordinator === true ||
          (typeof persistence.readCheckoutPlannerThreadId === "function" &&
            String(persistence.readCheckoutPlannerThreadId(checkoutThread.projectId)) ===
              threadId) ||
          (checkoutThread.lifecycle === "active" &&
            checkoutThread.coordinatorThreadId === undefined &&
            projectConversationId(persistence.journal, checkoutThread.projectId) ===
              checkoutThread.id)
        );
      }
      const folderThread = folderThreadProjection.read(id);
      if (folderThread !== undefined) {
        const designation =
          typeof workCoordinatorProjection.readDesignation === "function"
            ? workCoordinatorProjection.readDesignation(folderThread.projectId)
            : undefined;
        return (
          (folderThread.lifecycle === "active" &&
            folderThread.coordinatorThreadId === undefined &&
            typeof folderThreadProjection.projectConversationId === "function" &&
            folderThreadProjection.projectConversationId(folderThread.projectId) ===
              folderThread.id) ||
          (designation?.kind === "designated" &&
            String(designation.coordinatorThreadId) === threadId)
        );
      }
      return false;
    };

    const isRoutineCoordinatorTurn = (
      threadId: string,
      turnId: string | undefined,
      extraMaterial?: {
        readonly mode?: "checkout" | "folder";
        readonly payload?: Readonly<Record<string, unknown>>;
      },
    ): boolean => {
      if (turnId === undefined) return false;
      if (!isCoordinatorThread(threadId)) return false;
      const key = `${threadId}:${turnId}`;
      if (materialTurns.has(key)) return false;
      if (deps.coordinatorEscalations.openFor(threadId).length > 0) return false;
      if (pendingAskOf(threadId) !== undefined) return false;
      let sender = turnSenders.get(key);
      const imageJobs = imageJobsForThread(threadId);
      if (extraMaterial?.mode !== "folder") {
        const recorded = readCodeProviderTurnQuietFacts(persistence.journal, turnId, {
          ...(deps.codeEvidence === undefined
            ? {}
            : { readEvidence: (reference) => deps.codeEvidence?.read(reference) }),
          imageJobs,
        });
        if (recorded !== undefined) {
          sender ??= recorded.sender;
          const silent =
            recorded.state !== "failed" &&
            recorded.state !== "waiting" &&
            recorded.state !== "interrupted" &&
            isSilentCoordinatorTurnCompletion({
              isCoordinator: true,
              sender,
              ...recorded.quietSignals,
            });
          if (!silent) markTurnMaterial(threadId, turnId);
          return silent;
        }
      }
      if (sender === undefined) return false;
      if (extraMaterial?.mode === "folder" && extraMaterial.payload !== undefined) {
        const folderOutcome = extractFolderTurnMaterialOutcome(
          {
            status:
              (stringField(extraMaterial.payload, "status") as
                | "accepted"
                | "running"
                | "completed"
                | "cancelled"
                | "failed"
                | "waiting"
                | undefined) ?? "completed",
            acceptedAt: stringField(extraMaterial.payload, "acceptedAt") ?? turnAcceptedAt.get(key),
            failure: recordField(extraMaterial.payload, "failure") as never,
            response: stringField(extraMaterial.payload, "response"),
            transcript: Array.isArray(extraMaterial.payload["transcript"])
              ? (extraMaterial.payload["transcript"] as ReadonlyArray<{
                  readonly role: string;
                  readonly text: string;
                }>)
              : undefined,
            toolSteps: Array.isArray(extraMaterial.payload["toolSteps"])
              ? (extraMaterial.payload["toolSteps"] as never)
              : undefined,
            tasks: Array.isArray(extraMaterial.payload["tasks"])
              ? (extraMaterial.payload["tasks"] as never)
              : undefined,
          },
          { imageJobs },
        );
        const silent = isSilentCoordinatorTurnCompletion({
          isCoordinator: true,
          sender,
          ...folderOutcome,
        });
        if (!silent) markTurnMaterial(threadId, turnId);
        return silent;
      }
      if (hasImageJobInTurnSpan(imageJobs, { startedAt: turnAcceptedAt.get(key) })) {
        markTurnMaterial(threadId, turnId);
        return false;
      }
      return isSilentCoordinatorTurnCompletion({
        isCoordinator: true,
        sender,
        failed: false,
        hasPendingRequest: false,
      });
    };

    const observeCommittedEvent: ThreadNotificationDeliveryOptions["observeCommittedEvent"] = (
      event,
    ) => {
      const nowIso = new Date().toISOString();
      switch (event.eventName) {
        case IMAGE_JOB_QUEUED: {
          const job = recordField(event.payload, "job");
          const scopeId = stringField(job, "scopeId");
          const createdAt = stringField(job, "createdAt") ?? nowIso;
          if (scopeId !== undefined) rememberImageJob(scopeId, createdAt);
          return;
        }
        case "thread.folder.turn-accepted@1": {
          const threadId = stringField(event.payload, "threadId");
          const turnId = stringField(event.payload, "turnId");
          const sender = decodeOptionalSender(recordField(event.payload, "sender"));
          const acceptedAt = stringField(event.payload, "acceptedAt") ?? nowIso;
          if (threadId !== undefined) rememberTurnSender(threadId, turnId, sender, acceptedAt);
          return;
        }
        case "thread.folder.request-recorded@1": {
          const kind = stringField(event.payload, "kind");
          const request = recordField(event.payload, "request");
          const threadId = stringField(request, "threadId");
          const requestId = stringField(request, "requestId");
          if (threadId === undefined || requestId === undefined) return;
          const askKey = `${THREAD_STREAM_BY_ROUTE[THREAD_ROUTE.folder]}:${requestId}`;
          if (kind === "requested") {
            const turnId = stringField(request, "turnId");
            markTurnMaterial(threadId, turnId);
            const detailKind = stringField(recordField(request, "detail"), "kind");
            if (detailKind === "approval") {
              return addPendingAsk(threadId, askKey, "approval-needed", nowIso);
            } else if (detailKind === "user-input") {
              return addPendingAsk(threadId, askKey, "needs-input", nowIso);
            }
          } else if (stringField(request, "status") === "pending") {
            // A rejected answer or cancellation releases the same request.
            // Keep its original deadline while the provider holds the response.
            const entry = pendingAsksByThread.get(threadId)?.get(askKey);
            if (entry) entry.deliveryHeld = recordField(request, "delivery") !== undefined;
          } else if (kind !== undefined) {
            clearPendingAsk(threadId, askKey);
          }
          return;
        }
        case "thread.folder.turn-updated@1": {
          if (recordField(event.payload, "carried") === true) return;
          const threadId = stringField(event.payload, "threadId");
          const turnId = stringField(event.payload, "turnId");
          const status = stringField(event.payload, "status");
          if (threadId === undefined || status === undefined) return;
          if (status === "completed" || status === "failed" || status === "cancelled") {
            clearPendingAsksWithPrefix(threadId, `${THREAD_STREAM_BY_ROUTE[THREAD_ROUTE.folder]}:`);
            if (status === "cancelled") observedOutcomes.delete(threadId);
            else if (
              status === "completed" &&
              isRoutineCoordinatorTurn(threadId, turnId, {
                mode: "folder",
                payload:
                  typeof event.payload === "object" && event.payload !== null
                    ? (event.payload as Readonly<Record<string, unknown>>)
                    : {},
              })
            )
              return;
            else recordOutcome(threadId, status === "completed" ? "done" : "failed", nowIso);
          } else if (status === "waiting") {
            recordOutcome(threadId, "needs-input", nowIso);
          }
          return;
        }
        case "thread.checkout.operation-event-recorded@1": {
          const threadId = stringField(event.payload, "threadId");
          const frame = recordField(event.payload, "event");
          const kind = stringField(frame, "kind");
          if (threadId === undefined || kind === undefined) return;
          // Even an answer command gets a provider-turn-state result. It
          // can end only its own operation, never the turn that asked.
          const operationId = stringField(event.payload, "operationId") ?? event.aggregateId;
          const owner = `${THREAD_STREAM_BY_ROUTE[THREAD_ROUTE.checkout]}:${operationId}:`;
          const isOpen = (ask: "approval" | "input", requestId: string) =>
            deps.codeOperationRuntime?.hasOpenTurnRequest?.({
              threadId,
              operationId,
              ask,
              requestId,
            }) === true;
          if (kind === "conversation-turn-started") {
            rememberTurnSender(
              threadId,
              operationId,
              decodeOptionalSender(recordField(frame, "sender")),
            );
            return;
          }
          if (kind === "approval-reviewed") {
            markTurnMaterial(threadId, operationId);
            return;
          }
          if (kind === "tool-activity") {
            const toolState = stringField(frame, "state");
            const toolName = stringField(frame, "toolName") ?? "";
            const sentMessages = recordField(frame, "sentMessages");
            if (
              toolState === "failed" ||
              (Array.isArray(sentMessages) &&
                hasRefusedSentMessages(
                  sentMessages as ReadonlyArray<{ readonly state: string }>,
                )) ||
              recordField(frame, "published") !== undefined ||
              recordField(frame, "routine") !== undefined ||
              recordField(frame, "canvasPreview") !== undefined ||
              recordField(frame, "connectorApp") !== undefined ||
              isPlanChangeToolName(toolName) ||
              isCredentialToolName(toolName) ||
              isImageResultToolName(toolName)
            ) {
              markTurnMaterial(threadId, operationId);
            }
            return;
          }
          if (kind === "task-progress") {
            const taskState = stringField(frame, "state");
            if (taskState === "failed" || taskState === "waiting") {
              markTurnMaterial(threadId, operationId);
            }
            return;
          }
          if (kind === "approval-requested" || kind === "input-requested") {
            markTurnMaterial(threadId, operationId);
            // A harness question also has its own ask and settlement events.
            if (kind === "input-requested" && recordField(frame, "harness") === true) return;
            const ask = kind === "approval-requested" ? "approval" : "input";
            const requestId = stringField(frame, ask === "approval" ? "approvalId" : "requestId");
            if (requestId === undefined) return;
            const current = addPendingAsk(
              threadId,
              `${owner}${ask}:${requestId}`,
              ask === "approval" ? "approval-needed" : "needs-input",
              nowIso,
            );
            // The turn takes an answer before journaling delivery. A refused
            // approval can reopen under this same occurrence.
            return () => current() && isOpen(ask, requestId);
          } else if (kind === "approval-answered" || kind === "owner-approval-settled") {
            const approvalId = stringField(frame, "approvalId");
            if (approvalId !== undefined) {
              clearPendingAsk(threadId, `${owner}approval:${approvalId}`);
            }
          } else if (kind === "input-settled") {
            const requestId = stringField(frame, "requestId");
            if (requestId === undefined) return;
            const ask = stringField(frame, "ask") === "approval" ? "approval" : "input";
            const askKey = `${owner}${ask}:${requestId}`;
            const resolution = stringField(frame, "resolution");
            // The turn removes a question before sending its answer. If a
            // provider reused the id while delivery was in flight, the open
            // question belongs to the newer frame. Turn endings still win.
            if (
              ask === "input" &&
              resolution !== "unanswered" &&
              resolution !== "interrupted" &&
              pendingAsksByThread.get(threadId)?.get(askKey)?.replacesPending &&
              isOpen(ask, requestId)
            )
              return;
            clearPendingAsk(threadId, askKey);
          } else if (kind === "operation-state") {
            const state = stringField(frame, "state");
            if (state === "running") {
              clearPendingAsksWithPrefix(threadId, `${owner}input:`);
            } else if (state === "completed" || state === "failed" || state === "interrupted") {
              clearPendingAsksWithPrefix(threadId, owner);
            }
          } else if (kind === "operation-result") {
            const result = recordField(frame, "result");
            if (
              stringField(result, "kind") === "provider-turn-state" &&
              ["completed", "failed", "interrupted", "ambiguous"].includes(
                stringField(result, "state") ?? "",
              )
            ) {
              clearPendingAsksWithPrefix(threadId, owner);
            }
          }
          return;
        }
        case "thread.checkout.runtime-work-updated@1": {
          const work = recordField(event.payload, "work");
          if (stringField(work, "kind") !== "provider-turn") return;
          const threadId = stringField(work, "threadId");
          const state = stringField(work, "state");
          const operationId = stringField(work, "id");
          if (threadId === undefined || state === undefined || operationId === undefined) return;
          const owner = `${THREAD_STREAM_BY_ROUTE[THREAD_ROUTE.checkout]}:${operationId}:`;
          if (state === "running") {
            clearPendingAsksWithPrefix(threadId, `${owner}input:`);
          } else if (state === "completed" || state === "failed") {
            clearPendingAsksWithPrefix(threadId, owner);
            if (
              state === "completed" &&
              isRoutineCoordinatorTurn(threadId, operationId, { mode: "checkout" })
            )
              return;
            recordOutcome(threadId, state === "completed" ? "done" : "failed", nowIso);
          } else if (state === "interrupted" || state === "ambiguous") {
            clearPendingAsksWithPrefix(threadId, owner);
            observedOutcomes.delete(threadId);
          } else if (state === "waiting") {
            recordOutcome(threadId, "needs-input", nowIso);
          }
          return;
        }
        // Harness asks share the parent thread, but a child may still be
        // waiting after the parent finishes. Each has its own settlement.
        case "native-harness-approval-asked@1": {
          const id = stringField(event.payload, "id");
          if (id !== undefined) {
            return addPendingAsk(event.aggregateId, `harness:${id}`, "approval-needed", nowIso);
          }
          return;
        }
        case "native-harness-approval-settled@1": {
          const id = stringField(event.payload, "approvalId");
          if (id !== undefined) clearPendingAsk(event.aggregateId, `harness:${id}`);
          return;
        }
        case "native-harness-question-asked@1": {
          const id = stringField(event.payload, "id");
          if (id !== undefined) {
            return addPendingAsk(event.aggregateId, `harness:${id}`, "needs-input", nowIso);
          }
          return;
        }
        case "native-harness-question-settled@1": {
          const id = stringField(event.payload, "questionId");
          if (id !== undefined) clearPendingAsk(event.aggregateId, `harness:${id}`);
          return;
        }
        case "thread.text.attempt-updated@1": {
          const attempt = recordField(event.payload, "attempt");
          const threadId = stringField(attempt, "threadId");
          const attemptId = stringField(attempt, "id");
          const outcome = stringField(attempt, "outcome");
          if (threadId === undefined || attemptId === undefined || outcome === undefined) return;
          const askKey = `${THREAD_STREAM_BY_ROUTE[THREAD_ROUTE.text]}:${attemptId}`;
          clearPendingAsk(threadId, askKey);
          if (outcome === "completed") {
            recordOutcome(threadId, "done", nowIso);
          } else if (outcome === "failed") {
            recordOutcome(threadId, "failed", nowIso);
          } else if (outcome === "cancelled" || outcome === "interrupted") {
            observedOutcomes.delete(threadId);
          } else if (outcome === "waiting") {
            recordOutcome(threadId, "needs-input", nowIso);
            const requestId = stringField(recordField(attempt, "pendingQuestion"), "requestId");
            if (requestId === undefined) return;
            const current = addPendingAsk(threadId, askKey, "needs-input", nowIso);
            // The runner opens the answer channel just after committing the ask.
            return () =>
              current() &&
              deps.folderlessThreadService.hasOpenQuestion({ threadId, attemptId, requestId });
          }
          return;
        }
        case THREAD_MESSAGE_QUEUE_CHANGED: {
          // Pausing, resuming or removing an answer changes who is waiting
          // without a new escalation or turn event.
          const threadId = stringField(event.payload, "threadId");
          if (
            threadId !== undefined &&
            deps.coordinatorEscalations
              .openFor(threadId)
              .some((request) => request.asks === "person" && request.answers !== undefined)
          )
            liveStatusNotifications.refreshAll();
          return;
        }
        // The journal keeps a worker's request, so a restart loses none. It
        // stays open while its answer waits for a busy worker, and asks nobody.
        case COORDINATOR_ESCALATION_EVENT_NAMES.raised:
        case COORDINATOR_ESCALATION_EVENT_NAMES.passedOn: {
          const id = stringField(event.payload, "escalationId");
          return () =>
            unansweredRequestsOf(event.aggregateId).some(
              (open) => open.escalationId === id && open.asks === "person",
            );
        }
        default: {
          const observed = threadNotificationFactOf(event);
          if (observed === undefined) return;
          const status: LiveStatusRowState =
            observed.kind === "approval-needed"
              ? "approval-needed"
              : observed.kind === "waiting"
                ? "needs-input"
                : observed.kind === "failure"
                  ? "failed"
                  : "done";
          recordOutcome(observed.threadId, status, nowIso);
        }
      }
    };

    const readLiveStatusSnapshot = (): LiveStatusHostSnapshot => {
      const modes = enabledModes(
        persistence.readShellSettings()?.settings ?? defaultShellSettings(),
      );
      const hidden = folderlessThreadHiddenThreadIds();
      const projectNames = new Map(
        persistence.readProjects().map((project) => [String(project.id), project.name]),
      );
      const byThreadId = new Map<string, LiveStatusRowInput>();

      if (modes.includes(THREAD_ROUTE.text)) {
        for (const thread of persistence.readFolderlessThreadNavigation()) {
          const id = String(thread.id);
          if (hidden.has(id)) continue;
          const projectName =
            thread.projectId === undefined ? undefined : projectNames.get(String(thread.projectId));
          const pending = pendingAskOf(id);
          const running = liveTurns?.read(id);
          let status: LiveStatusRowState | undefined;
          if (thread.awaitingInput === true) {
            status = thread.awaitingKind === "approval" ? "approval-needed" : "needs-input";
          } else if (pending !== undefined) {
            status = pending.status;
          } else if (thread.executing || running !== undefined) {
            status = "working";
          } else {
            status = observedOutcomes.get(id)?.status;
          }
          if (
            status === undefined ||
            readToolEnabledThreadWithoutFolder(persistence, thread.id) === undefined
          )
            continue;
          byThreadId.set(id, {
            threadId: id,
            mode: THREAD_ROUTE.text,
            status,
            ...liveStatusProgress(running ?? {}, status, Date.now()),
            title: thread.title,
            ...(projectName === undefined ? {} : { projectName }),
            updatedAt: (pending?.updatedAt ??
              observedOutcomes.get(id)?.updatedAt ??
              thread.updatedAt) as UtcTimestamp,
          });
        }
      }

      if (modes.includes(THREAD_ROUTE.folder)) {
        for (const thread of folderThreadProjection.list()) {
          if (thread.lifecycle === "deleting" || thread.lifecycle === "deleted") continue;
          const id = String(thread.id);
          const pending = pendingAskOf(id);
          const running = liveTurns?.read(id);
          const status: LiveStatusRowState | undefined =
            pending !== undefined
              ? pending.status
              : running !== undefined
                ? "working"
                : observedOutcomes.get(id)?.status;
          if (status === undefined) continue;
          const projectName = projectNames.get(String(thread.projectId));
          byThreadId.set(id, {
            threadId: id,
            mode: THREAD_ROUTE.folder,
            status,
            ...liveStatusProgress(running ?? {}, status, Date.now()),
            title: thread.title,
            ...(projectName === undefined ? {} : { projectName }),
            updatedAt: (pending?.updatedAt ??
              running?.turnStartedAt ??
              observedOutcomes.get(id)?.updatedAt ??
              thread.updatedAt) as UtcTimestamp,
          });
        }
      }

      if (modes.includes(THREAD_ROUTE.checkout)) {
        for (const thread of persistence.readThreadsWithCheckout()) {
          const id = String(thread.id);
          const request = escalationWait(unansweredRequestsOf(id));
          const pending =
            pendingAskOf(id) ??
            (request?.on === "person"
              ? { status: "needs-input" as const, updatedAt: request.since }
              : undefined);
          const running = liveTurns?.read(id);
          const status: LiveStatusRowState | undefined =
            pending !== undefined
              ? pending.status
              : running !== undefined
                ? "working"
                : observedOutcomes.get(id)?.status;
          if (status === undefined) continue;
          // Live status has no row for a wait on a coordinator or an answer in transit.
          if (status === "done" && deps.coordinatorEscalations.openFor(id).length > 0) continue;
          const projectName = projectNames.get(String(thread.projectId));
          byThreadId.set(id, {
            threadId: id,
            mode: THREAD_ROUTE.checkout,
            status,
            ...liveStatusProgress(running ?? {}, status, Date.now()),
            title: thread.title,
            ...(projectName === undefined ? {} : { projectName }),
            updatedAt: (pending?.updatedAt ??
              running?.turnStartedAt ??
              observedOutcomes.get(id)?.updatedAt ??
              thread.updatedAt) as UtcTimestamp,
          });
        }
      }

      const rows = [...byThreadId.values()];
      let needsYou = 0;
      let failed = 0;
      let working = 0;
      let done = 0;
      for (const row of rows) {
        if (row.status === "approval-needed" || row.status === "needs-input") needsYou += 1;
        else if (row.status === "failed") failed += 1;
        else if (row.status === "working") working += 1;
        else done += 1;
      }
      return { counts: { needsYou, failed, working, done }, rows };
    };

    const threadNotifications = new ThreadNotificationDeliveryService({
      // A worker whose request still waits has not finished, so its turn's end
      // is not announced as if it had.
      holdCompletion: (threadId, turnId, deliver) =>
        deps.coordinatorEscalations.openFor(threadId).length > 0 ||
        isRoutineCoordinatorTurn(threadId, turnId) ||
        deps.holdCompletion?.(threadId, turnId, deliver) === true,
      journal: persistence.journal,
      registrations: pushNotificationTokenStore,
      transport: pushDeliveryTransport,
      rateWindows: pushRateWindows,
      hasStanding: hasPushStanding,
      readThread,
      observeCommittedEvent,
      openOnDesktop,
      turnStartedAt: (threadId) => liveTurns?.read(threadId)?.turnStartedAt,
      computerLabel: pushComputerLabel,
      readHeldSecrets: () => heldSecretValues.read(),
      clock: () => new Date().toISOString(),
      uuid: randomUUID,
      hostActorId: OCTANT_LOCAL_ACTOR_ID,
      onError: (message) => console.error(`[thread-notifications] ${message}`),
    });

    // The desktop's list of receiving devices: each registration with the
    // device's name and how its last notification ended. A paired device never
    // lists the others; only a local window reaches this port.
    pushReceivingDevicesSlot.bind({
      list: () => {
        const labels = new Map(
          readDeviceRegistrations(persistence.connection).map((row) => [
            row.device_id,
            row.device_label,
          ]),
        );
        const destinations = pushNotificationTokenStore.listDestinations();
        const lasts = new Map<string, ReturnType<typeof readLastPushDeliveryPerDevice>[number]>();
        for (const hostId of new Set(destinations.map((entry) => entry.hostId))) {
          for (const last of readLastPushDeliveryPerDevice(persistence.connection, { hostId })) {
            lasts.set(last.deviceId, last);
          }
        }
        return decodeHostPushReceivingDevicesV1({
          devices: destinations.map((entry) => {
            const last = lasts.get(entry.deviceId);
            return {
              deviceId: entry.deviceId,
              label: (labels.get(entry.deviceId) ?? "Paired device").slice(0, 120),
              platform: entry.platform,
              ...(last === undefined
                ? {}
                : {
                    lastOutcome: last.outcome,
                    ...(last.failureCategory === undefined
                      ? {}
                      : { lastFailureCategory: last.failureCategory }),
                    lastAt: last.recordedAt,
                  }),
            };
          }),
        });
      },
      stop: (deviceId) => {
        const entry = pushNotificationTokenStore
          .listDestinations()
          .find((candidate) => candidate.deviceId === deviceId);
        if (entry === undefined) return { result: "already-cleared" };
        return pushNotificationTokenStore.clear({
          hostId: entry.hostId,
          deviceId,
          reason: "owner-stopped",
          now: new Date().toISOString(),
        });
      },
      test: (deviceId) => threadNotifications.sendTest({ deviceId }),
    });

    const liveStatusNotifications = new LiveStatusDeliveryService({
      registrations: pushNotificationTokenStore,
      transport: pushDeliveryTransport,
      hasStanding: hasPushStanding,
      readSnapshot: readLiveStatusSnapshot,
      computerLabel: pushComputerLabel,
      readHeldSecrets: () => heldSecretValues.read(),
      now: Date.now,
      onError: (message) => console.error(`[live-status] ${message}`),
    });

    // A long-running turn need not produce a journal or progress event.
    const followClock = setInterval(() => {
      threadNotifications.checkElapsed();
      if (pruneSettledHostAsks()) liveStatusNotifications.refreshAll();
    }, 10_000);
    followClock.unref();
    // A card this host started before it stopped is still on the phone. Pick it
    // up once the push credentials have been read, so it is updated or ended
    // even if nothing happens on this computer for a while.
    const resumeLiveStatus = setTimeout(() => liveStatusNotifications.refreshAll(), 5_000);
    resumeLiveStatus.unref();
    const unsubscribeProgress = liveTurns?.subscribeProgress?.(() =>
      liveStatusNotifications.refreshAll(),
    );
    const unsubscribe = persistence.journal.subscribeCommitted((append) => {
      threadNotifications.onCommittedAppend(append);
      liveStatusNotifications.onCommittedAppend(append);
    });

    const notifyWaitingAsk: WaitingAskListener = (ask, isPending) => {
      addPendingAsk(
        ask.threadId,
        `waiting:${ask.askId}`,
        "approval-needed",
        new Date().toISOString(),
        isPending,
      );
      threadNotifications.notifyWaitingAsk(ask, isPending);
      liveStatusNotifications.refreshAll();
    };

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        unsubscribe();
        clearInterval(followClock);
        clearTimeout(resumeLiveStatus);
        unsubscribeProgress?.();
        threadNotifications.stop();
        liveStatusNotifications.stop();
      }),
    );
    return { threadNotifications, liveStatusNotifications, notifyWaitingAsk };
  });
}
