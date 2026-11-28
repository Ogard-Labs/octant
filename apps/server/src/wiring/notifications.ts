import { randomUUID } from "node:crypto";
import {
  decodeChatThreadId,
  decodeCodeThreadId,
  decodeWorkThreadId,
  type LiveStatusRowState,
  type OctantMode,
  type UtcTimestamp,
} from "@octant/contracts";
import { defaultShellSettings, enabledModes } from "@octant/domain";
import type { LiveStatusRowInput } from "@octant/domain/push-notification-policy";
import { Effect } from "effect";
import type { LiveTurnRegistry } from "../liveTurn/liveTurnRegistry";
import {
  LiveStatusDeliveryService,
  type LiveStatusHostSnapshot,
} from "../remote/liveStatusDeliveryService";
import {
  ThreadNotificationDeliveryService,
  threadNotificationFactOf,
} from "../remote/threadNotificationDeliveryService";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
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
  > &
  Pick<ChatWiring, "chatHiddenThreadIds"> &
  Pick<FoundationsWiring, "workThreadProjection"> & {
    readonly liveTurns?: Pick<LiveTurnRegistry, "read">;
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
    workThreadProjection,
  } = deps;
  return Effect.gen(function* () {
    const projectNameFor = (projectId: string | undefined): string | undefined => {
      if (projectId === undefined) return undefined;
      return persistence.readProjects().find((project) => String(project.id) === projectId)?.name;
    };

    // A thread a paired device could read: it still exists, is not being
    // deleted, is not a hidden lane, and its mode is on. Anything else names
    // nothing to the phone.
    const readThread = (
      threadId: string,
    ):
      | { readonly mode: OctantMode; readonly title: string; readonly projectName?: string }
      | undefined => {
      const modes = enabledModes(
        persistence.readShellSettings()?.settings ?? defaultShellSettings(),
      );
      const chatId = decoded(decodeChatThreadId, threadId);
      const chat = chatId === undefined ? undefined : persistence.readChatThread(chatId);
      if (chat !== undefined) {
        if (!modes.includes("chat") || chatHiddenThreadIds().has(threadId)) return undefined;
        if (chat.lifecycle === "deleting" || chat.lifecycle === "deleted") return undefined;
        const projectName = projectNameFor(
          chat.projectId === undefined ? undefined : String(chat.projectId),
        );
        return {
          mode: "chat",
          title: chat.title,
          ...(projectName === undefined ? {} : { projectName }),
        };
      }
      const workId = decoded(decodeWorkThreadId, threadId);
      const work = workId === undefined ? undefined : workThreadProjection.read(workId);
      if (work !== undefined) {
        if (!modes.includes("work")) return undefined;
        if (work.lifecycle === "deleting" || work.lifecycle === "deleted") return undefined;
        const projectName = projectNameFor(String(work.projectId));
        return {
          mode: "work",
          title: work.title,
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
          ...(projectName === undefined ? {} : { projectName }),
        };
      }
      return undefined;
    };

    // Recent non-working thread outcomes observed during this host run, used
    // alongside live-turn truth to populate live-status rows.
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
          let status: LiveStatusRowState | undefined;
          if (thread.awaitingInput === true) {
            status = thread.awaitingKind === "approval" ? "approval-needed" : "needs-input";
          } else if (thread.executing || liveTurns?.read(id) !== undefined) {
            status = "working";
          } else {
            status = observedOutcomes.get(id)?.status;
          }
          if (status === undefined) continue;
          byThreadId.set(id, {
            threadId: id,
            mode: "chat",
            status,
            title: thread.title,
            ...(projectName === undefined ? {} : { projectName }),
            updatedAt: (observedOutcomes.get(id)?.updatedAt ?? thread.updatedAt) as UtcTimestamp,
          });
        }
      }

      if (modes.includes("work")) {
        for (const thread of workThreadProjection.list()) {
          if (thread.lifecycle === "deleting" || thread.lifecycle === "deleted") continue;
          const id = String(thread.id);
          const running = liveTurns?.read(id);
          const status: LiveStatusRowState | undefined =
            running !== undefined ? "working" : observedOutcomes.get(id)?.status;
          if (status === undefined) continue;
          const projectName = projectNames.get(String(thread.projectId));
          byThreadId.set(id, {
            threadId: id,
            mode: "work",
            status,
            title: thread.title,
            ...(projectName === undefined ? {} : { projectName }),
            updatedAt: (running?.turnStartedAt ??
              observedOutcomes.get(id)?.updatedAt ??
              thread.updatedAt) as UtcTimestamp,
          });
        }
      }

      if (modes.includes("code")) {
        for (const thread of persistence.readCodeThreads()) {
          const id = String(thread.id);
          const running = liveTurns?.read(id);
          const status: LiveStatusRowState | undefined =
            running !== undefined ? "working" : observedOutcomes.get(id)?.status;
          if (status === undefined) continue;
          const projectName = projectNames.get(String(thread.projectId));
          byThreadId.set(id, {
            threadId: id,
            mode: "code",
            status,
            title: thread.title,
            ...(projectName === undefined ? {} : { projectName }),
            updatedAt: (running?.turnStartedAt ??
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
      journal: persistence.journal,
      registrations: pushNotificationTokenStore,
      transport: pushDeliveryTransport,
      hasStanding: hasPushStanding,
      readThread,
      computerLabel: pushComputerLabel,
      readHeldSecrets: () => heldSecretValues.read(),
      clock: () => new Date().toISOString(),
      uuid: randomUUID,
      hostActorId: OCTANT_LOCAL_ACTOR_ID,
      onError: (message) => console.error(`[thread-notifications] ${message}`),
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

    const unsubscribe = persistence.journal.subscribeCommitted((append) => {
      const nowIso = new Date().toISOString();
      for (const event of append.events) {
        const observed = threadNotificationFactOf(event);
        if (observed === undefined) continue;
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
      threadNotifications.onCommittedAppend(append);
      liveStatusNotifications.onCommittedAppend(append);
    });

    const notifyWaitingAsk = (ask: { readonly threadId: string; readonly askId: string }): void => {
      recordOutcome(ask.threadId, "approval-needed", new Date().toISOString());
      threadNotifications.notifyWaitingAsk(ask);
      liveStatusNotifications.refreshAll();
    };

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        unsubscribe();
        liveStatusNotifications.stop();
      }),
    );
    return { threadNotifications, liveStatusNotifications, notifyWaitingAsk };
  });
}
