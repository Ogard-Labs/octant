import { createPushReceivingDevicesSlot } from "../push/pushSenderRoutes";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { decodeStableHostId, type UtcTimestamp } from "@octant/contracts";
import type { CheckedPushMessageV2 } from "@octant/domain/push-notification-policy";
import type { PushDeliveryTransport } from "../automation/pushDeliveryTransport";
import { createPushNotificationTokenStore } from "../remote/pushNotificationTokenStore";
import { RemotePushRateWindows } from "../push/remotePushRateWindows";
import { WorkCoordinatorProjection } from "../work/workCoordinatorProjection";
import { wireThreadNotifications } from "./notifications";
import type { LiveTurnFacts } from "../liveTurn/liveTurnRegistry";

describe("wireThreadNotifications live-status precedence", () => {
  it("reports pending asks on Work and Code threads ahead of an active LiveTurnRegistry entry and restores working once settled", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-notify-wiring-test-"));
    try {
      const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
      const deviceId = "22222222-2222-4222-8222-222222222222";
      const privateId = "66666666-6666-4666-8666-666666666666";
      const workThreadId = "33333333-3333-4333-8333-333333333333";
      const codeThreadId = "44444444-4444-4444-8444-444444444444";
      const projectId = "55555555-5555-4555-8555-555555555555";
      const nowIso = "2026-11-28T12:00:00.000Z" as UtcTimestamp;

      let committedListener:
        | ((append: {
            readonly events: ReadonlyArray<{
              readonly eventName: string;
              readonly aggregateId: string;
              readonly payload: unknown;
            }>;
          }) => void)
        | undefined;

      const store = createPushNotificationTokenStore({
        dataDirectory: dir,
        journal: {
          append: (_entry, hooks) => {
            hooks?.beforeEvents?.({} as never);
            return { globalSequences: [1], aggregateVersion: 1 } as never;
          },
          aggregateVersions: () => [],
        },
        uuid: () => "00000000-0000-4000-8000-000000000001",
        hostActorId: "00000000-0000-4000-8000-000000000002",
      });
      store.registerLiveStatus({
        hostId,
        deviceId,
        platform: "ios",
        activityToken: "aabbccdd11223344",
        threadTitles: false,
        now: nowIso,
      });

      const sent: Array<CheckedPushMessageV2> = [];
      const transport: PushDeliveryTransport = {
        providerDelivery: () => "available",
        send: async ({ message }) => {
          sent.push(message);
          return { kind: "delivered" };
        },
      };

      const activeTurns = new Map<string, LiveTurnFacts>([
        [workThreadId, { turnStartedAt: nowIso }],
        [codeThreadId, { turnStartedAt: nowIso, turnProgress: { completed: 1, total: 3 } }],
      ]);

      const persistence = {
        readShellSettings: () => undefined,
        readProjects: () => [{ id: projectId, name: "Octant" }],
        // The navigation summary need not carry the durable Tools off choice.
        readChatNavigation: () => [
          { id: privateId, title: "Private", executing: true, updatedAt: nowIso },
        ],
        readChatThread: (id: string) =>
          id === privateId
            ? { id, title: "Private", lifecycle: "active", toolsOff: true }
            : undefined,
        readCodeThreads: () => [
          { id: codeThreadId, projectId, title: "Code fix", updatedAt: nowIso },
        ],
        readCodeThread: (id: unknown) =>
          String(id) === codeThreadId
            ? { id: codeThreadId, projectId, title: "Code fix", updatedAt: nowIso }
            : undefined,
        journal: {
          append: () => ({ globalSequences: [1], aggregateVersion: 1 }),
          replayAggregate: () => [],
          subscribeCommitted: (listener: typeof committedListener) => {
            committedListener = listener;
            return () => {
              committedListener = undefined;
            };
          },
        },
      };

      const workThreadProjection = {
        list: () => [
          {
            id: workThreadId,
            projectId,
            title: "Work task",
            lifecycle: "active",
            updatedAt: nowIso,
          },
        ],
        read: (id: unknown) =>
          String(id) === workThreadId
            ? {
                id: workThreadId,
                projectId,
                title: "Work task",
                lifecycle: "active",
                updatedAt: nowIso,
              }
            : undefined,
      };

      const wired = await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const notifications = yield* wireThreadNotifications({
              persistence: persistence as never,
              hasPushStanding: () => true,
              heldSecretValues: { read: async () => ({ status: "ready", values: [] }) } as never,
              pushComputerLabel: () => "Studio Mac",
              pushDeliveryTransport: transport,
              pushNotificationTokenStore: store,
              pushRateWindows: new RemotePushRateWindows(),
              pushReceivingDevicesSlot: createPushReceivingDevicesSlot(),
              chatHiddenThreadIds: () => new Set<string>(),
              workCoordinatorProjection: new WorkCoordinatorProjection(),
              workThreadProjection: workThreadProjection as never,
              liveTurns: {
                read: (threadId: string) => activeTurns.get(threadId),
              },
            });

            // 1. Both Work and Code turns are live and paused on pending asks.
            committedListener?.({
              events: [
                {
                  eventName: "work.request-recorded@1",
                  aggregateId: "req-1",
                  payload: {
                    kind: "requested",
                    request: {
                      requestId: "req-1",
                      threadId: workThreadId,
                      detail: { kind: "approval" },
                    },
                  },
                },
                {
                  eventName: "code.operation-event-recorded@1",
                  aggregateId: codeThreadId,
                  payload: {
                    threadId: codeThreadId,
                    event: { kind: "input-requested", requestId: "q-1" },
                  },
                },
              ],
            });
            yield* Effect.promise(() => notifications.liveStatusNotifications.flush());

            const lastLive = () => {
              const liveMessages = sent.filter((m) => m.type === "live-status");
              const latest = liveMessages[liveMessages.length - 1];
              if (latest === undefined || latest.type !== "live-status") {
                throw new Error("expected a live-status message");
              }
              return latest.liveStatus;
            };

            const whileWaiting = lastLive();
            expect(whileWaiting.rows.find((row) => row.threadId === codeThreadId)).toMatchObject({
              turnStartedAt: nowIso,
              turnProgress: { completed: 1, total: 3 },
            });
            expect(whileWaiting.counts).toEqual({ needsYou: 2, failed: 0, working: 0, done: 0 });
            expect(
              whileWaiting.rows.map((row) => ({ threadId: row.threadId, status: row.status })),
            ).toEqual([
              { threadId: workThreadId, status: "approval-needed" },
              { threadId: codeThreadId, status: "needs-input" },
            ]);

            // 2. Both asks settle while the turns remain registered in LiveTurnRegistry.
            committedListener?.({
              events: [
                {
                  eventName: "work.request-recorded@1",
                  aggregateId: "req-1",
                  payload: {
                    kind: "resolved",
                    request: {
                      requestId: "req-1",
                      threadId: workThreadId,
                      detail: { kind: "approval" },
                    },
                  },
                },
                {
                  eventName: "code.operation-event-recorded@1",
                  aggregateId: codeThreadId,
                  payload: {
                    threadId: codeThreadId,
                    event: { kind: "operation-state", state: "running" },
                  },
                },
              ],
            });
            notifications.liveStatusNotifications.refreshDevice({
              hostId,
              deviceId,
              forceRedraw: true,
            });
            yield* Effect.promise(() => notifications.liveStatusNotifications.flush());

            const afterSettled = lastLive();
            expect(afterSettled.counts).toEqual({ needsYou: 0, failed: 0, working: 2, done: 0 });
            expect(afterSettled.rows.every((row) => row.status === "working")).toBe(true);

            // 3. In-memory waiting ask on a running Code thread also takes precedence over working.
            notifications.notifyWaitingAsk({ threadId: codeThreadId, askId: "browser-ask-1" });
            yield* Effect.promise(() => notifications.liveStatusNotifications.flush());

            const afterInMemoryAsk = lastLive();
            expect(afterInMemoryAsk.counts).toEqual({
              needsYou: 1,
              failed: 0,
              working: 1,
              done: 0,
            });
            expect(afterInMemoryAsk.rows.find((row) => row.threadId === codeThreadId)?.status).toBe(
              "approval-needed",
            );

            return true;
          }),
        ),
      );
      expect(wired).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
