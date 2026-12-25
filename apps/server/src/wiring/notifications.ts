import { readToolEnabledChatThread } from "../chat/chatToolAuthority";
import { randomUUID } from "node:crypto";
import {
  decodeChatThreadId,
  decodeCodeThreadId,
  decodeWorkThreadId,
  decodeHostPushReceivingDevicesV1,
  LOCAL_HOST_ID,
  type WorkspaceLayoutNode,
  type LiveStatusRowState,
  type UtcTimestamp,
} from "@octant/contracts";
import { activePaneContext, defaultShellSettings, enabledModes } from "@octant/domain";
import { readDeviceRegistrations } from "../persistence/remoteAccessProjection";
import { readLastPushDeliveryPerDevice } from "../persistence/pushDeliveryRecentProjection";
import {
  liveStatusProgress,
  type LiveStatusRowInput,
} from "@octant/domain/push-notification-policy";
import { Effect } from "effect";
import type { LiveTurnRegistry } from "../liveTurn/liveTurnRegistry";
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
import type { ChatWiring } from "./chat";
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
  Pick<ChatWiring, "chatHiddenThreadIds"> &
  Pick<FoundationsWiring, "workThreadProjection" | "workCoordinatorProjection"> & {
    readonly windowAuthorityStore: Pick<WindowAuthorityStore, "listDesktopWindowIds">;
    readonly shellService: Pick<ShellServiceApi, "readBootstrap">;
    readonly holdCompletion?: ThreadNotificationDeliveryOptions["holdCompletion"];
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
    chatHiddenThreadIds,
    hasPushStanding,
    heldSecretValues,
    liveTurns,
    persistence,
    pushComputerLabel,
    pushDeliveryTransport,
    pushNotificationTokenStore,
    pushRateWindows,
    pushReceivingDevicesSlot,
    workThreadProjection,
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
      const chatId = decoded(decodeChatThreadId, threadId);
      const chat = chatId === undefined ? undefined : persistence.readChatThread(chatId);
      if (chat !== undefined) {
        if (
          chat.toolsOff === true ||
          !modes.includes("chat") ||
          chatHiddenThreadIds().has(threadId)
        )
          return undefined;
        if (chat.lifecycle === "deleting" || chat.lifecycle === "deleted") return undefined;
        const projectName = projectNameFor(
          chat.projectId === undefined ? undefined : String(chat.projectId),
        );
        return {
          mode: "chat",
          title: chat.title,
          filters,
          ...(chat.projectId === undefined ? {} : { projectId: String(chat.projectId) }),
          ...(projectName === undefined ? {} : { projectName }),
        };
      }
      const workId = decoded(decodeWorkThreadId, threadId);
      const work = workId === undefined ? undefined : workThreadProjection.read(workId);
      if (work !== undefined) {
        if (!modes.includes("work")) return undefined;
        if (work.lifecycle === "deleting" || work.lifecycle === "deleted") return undefined;
        const projectName = projectNameFor(String(work.projectId));
        const designation = needsCoordinator
          ? workCoordinatorProjection.readDesignation(work.projectId)
          : undefined;
        return {
          mode: "work",
          title: work.title,
          filters,
          projectId: String(work.projectId),
          coordinator:
            designation?.kind === "designated" &&
            String(designation.coordinatorThreadId) === threadId,
          ...(projectName === undefined ? {} : { projectName }),
        };
      }
      const codeId = decoded(decodeCodeThreadId, threadId);
      const code = codeId === undefined ? undefined : persistence.readCodeThread(codeId);
      if (code !== undefined && modes.includes("code")) {
        const projectName = projectNameFor(String(code.projectId));
        return {
          mode: "code",
          title: code.title,
          filters,
          projectId: String(code.projectId),
          coordinator:
            code.coordinator === true ||
            (needsCoordinator &&
              String(persistence.readCodePlannerThreadId(code.projectId)) === threadId),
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
            (surface.kind === "chat-thread" ||
              surface.kind === "work-thread" ||
              surface.kind === "code-overview") &&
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
    }
    const pendingAsksByThread = new Map<string, Map<string, PendingAskEntry>>();

    const addPendingAsk = (
      threadId: string,
      askKey: string,
      status: PendingAskKind,
      updatedAt: string,
    ) => {
      let asks = pendingAsksByThread.get(threadId);
      if (asks === undefined) {
        asks = new Map();
        pendingAsksByThread.set(threadId, asks);
      }
      const entry = { status, updatedAt: updatedAt as UtcTimestamp };
      asks.set(askKey, entry);
      // A provider may reuse an id. Only this occurrence can release its alert.
      return () => pendingAsksByThread.get(threadId)?.get(askKey) === entry;
    };

    const clearPendingAsk = (threadId: string, askKey: string) => {
      const asks = pendingAsksByThread.get(threadId);
      if (asks === undefined) return;
      asks.delete(askKey);
      if (asks.size === 0) pendingAsksByThread.delete(threadId);
    };

    const clearPendingAsksWithPrefix = (threadId: string, prefix: string) => {
      const asks = pendingAsksByThread.get(threadId);
      if (asks === undefined) return;
      for (const key of asks.keys()) {
        if (key.startsWith(prefix)) asks.delete(key);
      }
      if (asks.size === 0) pendingAsksByThread.delete(threadId);
    };

    const clearAllPendingAsks = (threadId: string) => {
      pendingAsksByThread.delete(threadId);
    };

    const pendingAskOf = (threadId: string): PendingAskEntry | undefined => {
      const asks = pendingAsksByThread.get(threadId);
      if (asks === undefined || asks.size === 0) return undefined;
      let fallback: PendingAskEntry | undefined;
      for (const entry of asks.values()) {
        if (entry.status === "approval-needed") return entry;
        fallback ??= entry;
      }
      return fallback;
    };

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

    const observeCommittedEvent: ThreadNotificationDeliveryOptions["observeCommittedEvent"] = (
      event,
    ) => {
      const nowIso = new Date().toISOString();
      switch (event.eventName) {
        case "work.request-recorded@1": {
          const kind = stringField(event.payload, "kind");
          const request = recordField(event.payload, "request");
          const threadId = stringField(request, "threadId");
          const requestId = stringField(request, "requestId");
          if (threadId === undefined || requestId === undefined) return;
          if (kind === "requested") {
            const detailKind = stringField(recordField(request, "detail"), "kind");
            if (detailKind === "approval") {
              return addPendingAsk(threadId, `work:${requestId}`, "approval-needed", nowIso);
            } else if (detailKind === "user-input") {
              return addPendingAsk(threadId, `work:${requestId}`, "needs-input", nowIso);
            }
          } else if (kind !== undefined) {
            clearPendingAsk(threadId, `work:${requestId}`);
          }
          return;
        }
        case "work.turn-accepted@1": {
          const threadId = stringField(event.payload, "threadId");
          if (threadId !== undefined) clearPendingAsksWithPrefix(threadId, "waiting:");
          return;
        }
        case "work.turn-updated@1": {
          if (recordField(event.payload, "carried") === true) return;
          const threadId = stringField(event.payload, "threadId");
          const status = stringField(event.payload, "status");
          if (threadId === undefined || status === undefined) return;
          if (status === "running") {
            clearPendingAsksWithPrefix(threadId, "waiting:");
          } else if (status === "completed") {
            clearAllPendingAsks(threadId);
            recordOutcome(threadId, "done", nowIso);
          } else if (status === "failed") {
            clearAllPendingAsks(threadId);
            recordOutcome(threadId, "failed", nowIso);
          } else if (status === "cancelled") {
            clearAllPendingAsks(threadId);
          } else if (status === "waiting") {
            recordOutcome(threadId, "needs-input", nowIso);
          }
          return;
        }
        case "code.operation-event-recorded@1": {
          const threadId = stringField(event.payload, "threadId");
          const frame = recordField(event.payload, "event");
          const kind = stringField(frame, "kind");
          if (threadId === undefined || kind === undefined) return;
          if (kind === "approval-requested") {
            const approvalId = stringField(frame, "approvalId");
            if (approvalId !== undefined) {
              return addPendingAsk(
                threadId,
                `code-approval:${approvalId}`,
                "approval-needed",
                nowIso,
              );
            }
          } else if (kind === "approval-answered" || kind === "owner-approval-settled") {
            const approvalId = stringField(frame, "approvalId");
            if (approvalId !== undefined) {
              clearPendingAsk(threadId, `code-approval:${approvalId}`);
            }
          } else if (kind === "input-requested") {
            // A harness question also has its own ask and settlement events.
            if (recordField(frame, "harness") === true) return;
            const requestId = stringField(frame, "requestId");
            if (requestId !== undefined) {
              return addPendingAsk(threadId, `code-input:${requestId}`, "needs-input", nowIso);
            }
          } else if (kind === "input-settled") {
            // An ask settled while its turn runs on (an answer that could not
            // be sent, a withdrawn approval) stops asking now, not at turn end.
            const requestId = stringField(frame, "requestId");
            const prefix =
              stringField(frame, "ask") === "approval" ? "code-approval" : "code-input";
            if (requestId !== undefined) clearPendingAsk(threadId, `${prefix}:${requestId}`);
          } else if (kind === "operation-state") {
            const state = stringField(frame, "state");
            if (state === "running") {
              clearPendingAsksWithPrefix(threadId, "code-input:");
              clearPendingAsksWithPrefix(threadId, "waiting:");
            } else if (state === "completed" || state === "failed" || state === "interrupted") {
              clearAllPendingAsks(threadId);
            }
          } else if (kind === "operation-result") {
            const result = recordField(frame, "result");
            if (
              stringField(result, "kind") === "provider-turn-state" &&
              ["completed", "failed", "interrupted", "ambiguous"].includes(
                stringField(result, "state") ?? "",
              )
            ) {
              clearAllPendingAsks(threadId);
            }
          }
          return;
        }
        case "code.runtime-work-updated@1": {
          const work = recordField(event.payload, "work");
          if (stringField(work, "kind") !== "provider-turn") return;
          const threadId = stringField(work, "threadId");
          const state = stringField(work, "state");
          if (threadId === undefined || state === undefined) return;
          if (state === "running") {
            clearPendingAsksWithPrefix(threadId, "code-input:");
            clearPendingAsksWithPrefix(threadId, "waiting:");
          } else if (state === "completed") {
            clearAllPendingAsks(threadId);
            recordOutcome(threadId, "done", nowIso);
          } else if (state === "failed") {
            clearAllPendingAsks(threadId);
            recordOutcome(threadId, "failed", nowIso);
          } else if (state === "interrupted" || state === "ambiguous") {
            clearAllPendingAsks(threadId);
          } else if (state === "waiting") {
            recordOutcome(threadId, "needs-input", nowIso);
          }
          return;
        }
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
        case "chat.attempt-updated@1": {
          const attempt = recordField(event.payload, "attempt");
          const threadId = stringField(attempt, "threadId");
          const outcome = stringField(attempt, "outcome");
          if (threadId === undefined || outcome === undefined) return;
          clearPendingAsksWithPrefix(threadId, "chat:");
          if (outcome === "completed") {
            clearAllPendingAsks(threadId);
            recordOutcome(threadId, "done", nowIso);
          } else if (outcome === "failed") {
            clearAllPendingAsks(threadId);
            recordOutcome(threadId, "failed", nowIso);
          } else if (outcome === "cancelled") {
            clearAllPendingAsks(threadId);
          } else if (outcome === "waiting") {
            recordOutcome(threadId, "needs-input", nowIso);
            const id = stringField(recordField(attempt, "pendingQuestion"), "requestId");
            if (id) return addPendingAsk(threadId, `chat:${id}`, "needs-input", nowIso);
          }
          return;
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
      const hidden = chatHiddenThreadIds();
      const projectNames = new Map(
        persistence.readProjects().map((project) => [String(project.id), project.name]),
      );
      const byThreadId = new Map<string, LiveStatusRowInput>();

      if (modes.includes("chat")) {
        for (const thread of persistence.readChatNavigation()) {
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
            readToolEnabledChatThread(persistence, thread.id) === undefined
          )
            continue;
          byThreadId.set(id, {
            threadId: id,
            mode: "chat",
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

      if (modes.includes("work")) {
        for (const thread of workThreadProjection.list()) {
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
            mode: "work",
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

      if (modes.includes("code")) {
        for (const thread of persistence.readCodeThreads()) {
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
            mode: "code",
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
      ...(deps.holdCompletion === undefined ? {} : { holdCompletion: deps.holdCompletion }),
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
    const followClock = setInterval(() => threadNotifications.checkElapsed(), 10_000);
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
