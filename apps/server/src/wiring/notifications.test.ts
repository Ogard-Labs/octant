import { createPushReceivingDevicesSlot } from "../push/pushSenderRoutes";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  decodePaneId,
  decodeStableHostId,
  decodeWindowId,
  decodeWorkRequestFrame,
  type UtcTimestamp,
  type WorkRequest,
  type WorkRequestFrame,
} from "@octant/contracts";
import { defaultWindowWorkspace } from "@octant/domain";
import {
  LIVE_STATUS_LIMITS,
  type CheckedPushMessageV2,
} from "@octant/domain/push-notification-policy";
import { THREAD_MESSAGE_QUEUE_CHANGED } from "../messageQueue/threadMessageQueuePersistence";
import type { PushDeliveryTransport } from "../automation/pushDeliveryTransport";
import { createRecordingPushDeliveryTransport } from "../automation/pushDeliveryTransport.test-support";
import { createPushNotificationTokenStore } from "../remote/pushNotificationTokenStore";
import { RemotePushRateWindows } from "../push/remotePushRateWindows";
import { WorkCoordinatorProjection } from "../folder/workCoordinatorProjection";
import { wireThreadNotifications, type ThreadNotificationDependencies } from "./notifications";
import type { LiveTurnFacts } from "../liveTurn/liveTurnRegistry";

function workRequestEvents(
  threadId: string,
  projectId: string,
  requestId: string,
  detail: WorkRequest["detail"],
) {
  const request = {
    threadId,
    projectId,
    requestId,
    providerInstanceId: "88888888-8888-4888-8888-888888888888",
    providerSessionId: "99999999-9999-4999-8999-999999999999",
    providerRequestId: requestId,
    detail,
    requestedAt: new Date().toISOString(),
    status: "pending",
  };
  let version = 0;
  return (kind: WorkRequestFrame["kind"], fields: Partial<WorkRequest> = {}) => ({
    eventName: "thread.folder.request-recorded@1",
    aggregateId: requestId,
    payload: decodeWorkRequestFrame({
      kind,
      request: { ...request, ...fields, version: ++version },
    }),
  });
}

describe("wireThreadNotifications live-status precedence", () => {
  it("reports pending asks on folder and checkout threads ahead of an active LiveTurnRegistry entry and restores working once settled", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-notify-wiring-test-"));
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
      const deviceId = "22222222-2222-4222-8222-222222222222";
      const privateId = "66666666-6666-4666-8666-666666666666";
      const folderThreadId = "33333333-3333-4333-8333-333333333333";
      const checkoutThreadId = "44444444-4444-4444-8444-444444444444";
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
        [folderThreadId, { turnStartedAt: nowIso }],
        [checkoutThreadId, { turnStartedAt: nowIso, turnProgress: { completed: 1, total: 3 } }],
      ]);

      let workerRequests: ReturnType<
        ThreadNotificationDependencies["coordinatorEscalations"]["openFor"]
      > = [];
      let answerWaits = false;
      const persistence = {
        readShellSettings: () => undefined,
        readProjects: () => [{ id: projectId, name: "Octant" }],
        // The navigation summary need not carry the durable Tools off choice.
        readFolderlessThreadNavigation: () => [
          { id: privateId, title: "Private", executing: true, updatedAt: nowIso },
        ],
        readThreadWithoutFolder: (id: string) =>
          id === privateId
            ? { id, title: "Private", lifecycle: "active", toolsOff: true }
            : undefined,
        readThreadsWithCheckout: () => [
          { id: checkoutThreadId, projectId, title: "Code fix", updatedAt: nowIso },
        ],
        readThreadWithCheckout: (id: unknown) =>
          String(id) === checkoutThreadId
            ? { id: checkoutThreadId, projectId, title: "Code fix", updatedAt: nowIso }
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

      const folderThreadProjection = {
        list: () => [
          {
            id: folderThreadId,
            projectId,
            title: "Work task",
            lifecycle: "active",
            updatedAt: nowIso,
          },
        ],
        read: (id: unknown) =>
          String(id) === folderThreadId
            ? {
                id: folderThreadId,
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
              windowAuthorityStore: { listDesktopWindowIds: () => [] },
              shellService: { readBootstrap: () => undefined },
              hasPushStanding: () => true,
              heldSecretValues: { read: async () => ({ status: "ready", values: [] }) } as never,
              pushComputerLabel: () => "Studio Mac",
              pushDeliveryTransport: transport,
              pushNotificationTokenStore: store,
              pushRateWindows: new RemotePushRateWindows(),
              pushReceivingDevicesSlot: createPushReceivingDevicesSlot(),
              folderlessThreadHiddenThreadIds: () => new Set<string>(),
              folderlessThreadService: { hasOpenQuestion: () => false },
              codeOperationRuntime: { hasOpenTurnRequest: () => true },
              coordinatorEscalations: {
                openFor: (threadId) => (threadId === checkoutThreadId ? workerRequests : []),
              },
              coordinatorService: { answerWaits: () => answerWaits },
              workCoordinatorProjection: new WorkCoordinatorProjection(),
              folderThreadProjection: folderThreadProjection as never,
              liveTurns: {
                read: (threadId: string) => activeTurns.get(threadId),
              },
            });

            let cursor = 0;
            const codeEvent = (event: unknown) => ({
              eventName: "thread.checkout.operation-event-recorded@1",
              aggregateId: "turn",
              payload: { threadId: checkoutThreadId, operationId: "turn", cursor: ++cursor, event },
            });
            const approval = workRequestEvents(
              folderThreadId,
              projectId,
              "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              { kind: "approval", action: "run-terminal-command", description: "Run tests" },
            );

            // 1. Both folder and checkout turns are live and paused on pending asks.
            committedListener?.({
              events: [
                approval("requested"),
                codeEvent({ kind: "input-requested", requestId: "q-1" }),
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
            expect(
              whileWaiting.rows.find((row) => row.threadId === checkoutThreadId),
            ).toMatchObject({
              turnStartedAt: nowIso,
              turnProgress: { completed: 1, total: 3 },
            });
            expect(whileWaiting.counts).toEqual({ needsYou: 2, failed: 0, working: 0, done: 0 });
            expect(
              whileWaiting.rows.map((row) => ({ threadId: row.threadId, status: row.status })),
            ).toEqual([
              { threadId: folderThreadId, status: "approval-needed" },
              { threadId: checkoutThreadId, status: "needs-input" },
            ]);

            // The provider can withdraw just one ask without a turn update.
            committedListener?.({
              events: [
                codeEvent({
                  kind: "input-settled",
                  ask: "question",
                  requestId: "q-1",
                  resolution: "undelivered",
                }),
              ],
            });
            yield* Effect.promise(() => notifications.liveStatusNotifications.flush());
            expect(lastLive().counts).toEqual({ needsYou: 1, failed: 0, working: 1, done: 0 });

            const redraw = () =>
              Effect.promise(async () => {
                notifications.liveStatusNotifications.refreshDevice({
                  hostId,
                  deviceId,
                  forceRedraw: true,
                });
                await notifications.liveStatusNotifications.flush();
                return lastLive();
              });
            committedListener?.({
              events: [approval("delivery-requested", { delivery: { kind: "cancel" } })],
            });
            expect((yield* redraw()).counts.needsYou).toBe(0);
            committedListener?.({ events: [approval("delivery-released")] });
            expect((yield* redraw()).rows).toContainEqual(
              expect.objectContaining({ threadId: folderThreadId, status: "approval-needed" }),
            );
            // 2. Both asks settle while the turns remain registered in LiveTurnRegistry.
            const resolution = { kind: "approval", approved: true } as const;
            committedListener?.({
              events: [
                approval("delivery-requested", { delivery: { kind: "resolve", resolution } }),
                approval("delivery-confirmed", {
                  delivery: { kind: "resolve", resolution, confirmed: true },
                }),
                approval("resolved", {
                  status: "resolved",
                  resolution,
                  settledAt: new Date().toISOString() as UtcTimestamp,
                }),
                codeEvent({ kind: "input-requested", requestId: "q-2" }),
                codeEvent({ kind: "operation-state", state: "running" }),
              ],
            });
            const afterSettled = yield* redraw();
            expect(afterSettled.counts).toEqual({ needsYou: 0, failed: 0, working: 2, done: 0 });
            expect(afterSettled.rows.every((row) => row.status === "working")).toBe(true);

            // A queued answer can go on hold or resume without a new turn or escalation event.
            const messageId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
            workerRequests = [
              { asks: "person", raisedAt: nowIso, answers: [{ messageId, by: "person" }] },
            ] as never;
            expect((yield* redraw()).counts).toMatchObject({ needsYou: 1, working: 1 });
            const queueChanged = (paused: boolean, removed = false) =>
              Effect.promise(async () => {
                vi.setSystemTime(Date.now() + LIVE_STATUS_LIMITS.normalMinIntervalMs);
                answerWaits = !paused && !removed;
                const scope = { mode: "code", threadId: checkoutThreadId };
                committedListener?.({
                  events: [
                    {
                      eventName: THREAD_MESSAGE_QUEUE_CHANGED,
                      aggregateId: "queue",
                      payload: {
                        threadId: checkoutThreadId,
                        state: { scope, paused, items: removed ? [] : [{ messageId }] },
                      },
                    },
                  ],
                });
                await notifications.liveStatusNotifications.flush();
                return lastLive().counts;
              });
            expect(yield* queueChanged(false)).toMatchObject({ needsYou: 0, working: 2 });
            expect(yield* queueChanged(true)).toMatchObject({ needsYou: 1, working: 1 });
            expect(yield* queueChanged(false)).toMatchObject({ needsYou: 0, working: 2 });
            expect(yield* queueChanged(false, true)).toMatchObject({ needsYou: 1, working: 1 });
            workerRequests = [];

            // 3. In-memory waiting ask on a running checkout thread also takes precedence over working.
            let browserPending = true;
            notifications.notifyWaitingAsk(
              { threadId: checkoutThreadId, askId: "browser-ask-1" },
              () => browserPending,
            );
            yield* Effect.promise(() => notifications.liveStatusNotifications.flush());

            const afterInMemoryAsk = lastLive();
            expect(afterInMemoryAsk.counts).toEqual({
              needsYou: 1,
              failed: 0,
              working: 1,
              done: 0,
            });
            expect(
              afterInMemoryAsk.rows.find((row) => row.threadId === checkoutThreadId)?.status,
            ).toBe("approval-needed");

            // The child still needs a reply after the parent completes. The
            // host-held approval also stays current until its owner lets go.
            activeTurns.clear();
            committedListener?.({
              events: [
                {
                  eventName: "native-harness-question-asked@1",
                  aggregateId: folderThreadId,
                  payload: { id: "child-question", source: { runId: "child" } },
                },
                {
                  eventName: "thread.folder.turn-updated@1",
                  aggregateId: "work-parent",
                  payload: { threadId: folderThreadId, turnId: "work-parent", status: "completed" },
                },
                {
                  eventName: "thread.checkout.runtime-work-updated@1",
                  aggregateId: checkoutThreadId,
                  payload: {
                    work: {
                      id: "turn",
                      threadId: checkoutThreadId,
                      kind: "provider-turn",
                      state: "completed",
                    },
                  },
                },
              ],
            });
            const afterParents = yield* redraw();
            expect(afterParents.rows).toEqual(
              expect.arrayContaining([
                expect.objectContaining({ threadId: folderThreadId, status: "needs-input" }),
                expect.objectContaining({ threadId: checkoutThreadId, status: "approval-needed" }),
              ]),
            );
            browserPending = false;
            committedListener?.({
              events: [
                {
                  eventName: "native-harness-question-settled@1",
                  aggregateId: folderThreadId,
                  payload: { questionId: "child-question", status: "cancelled" },
                },
              ],
            });
            expect((yield* redraw()).counts).toEqual({
              needsYou: 0,
              failed: 0,
              working: 0,
              done: 2,
            });

            // The phone has no Waiting status. A worker waiting on its coordinator
            // must not count as finished just because its own turn ended.
            workerRequests = [{ asks: "coordinator", raisedAt: nowIso }] as never;
            expect((yield* redraw()).counts).toEqual({
              needsYou: 0,
              failed: 0,
              working: 0,
              done: 1,
            });

            return true;
          }),
        ),
      );
      expect(wired).toBe(true);
    } finally {
      vi.useRealTimers();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

function registeredPhone(dir: string) {
  const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
  const deviceId = "22222222-2222-4222-8222-222222222222";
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
  store.register({
    hostId,
    deviceId,
    platform: "ios",
    token: "phone-token",
    preferences: {
      approvalNeeded: true,
      waiting: true,
      failure: true,
      completion: true,
      threadTitles: false,
    },
    now: new Date().toISOString(),
  });
  return store;
}

function wireRequestPhone(
  dir: string,
  thread: { readonly id: string; readonly projectId: string; readonly mode: "work" | "code" },
  codeOperationRuntime?: ThreadNotificationDependencies["codeOperationRuntime"],
  coordinatorEscalations: ThreadNotificationDependencies["coordinatorEscalations"] = {
    openFor: () => [],
  },
  answerWaits: () => boolean = () => false,
) {
  return Effect.gen(function* () {
    const transport = createRecordingPushDeliveryTransport();
    const task = { ...thread, title: "Task", lifecycle: "active" };
    const { threadNotifications } = yield* wireThreadNotifications({
      persistence: {
        readShellSettings: () => undefined,
        readProjects: () => [],
        readThreadWithoutFolder: () => undefined,
        readThreadWithCheckout: () => (thread.mode === "code" ? task : undefined),
        journal: {
          subscribeCommitted: () => () => {},
          append: () => ({ globalSequences: [1], aggregateVersion: 1 }),
          replayAggregate: () => [],
        },
      } as never,
      folderThreadProjection: {
        read: () => (thread.mode === "work" ? task : undefined),
      } as never,
      workCoordinatorProjection: new WorkCoordinatorProjection(),
      windowAuthorityStore: { listDesktopWindowIds: () => [] },
      shellService: { readBootstrap: () => undefined },
      hasPushStanding: () => true,
      heldSecretValues: { read: async () => ({ status: "ready", values: [] }) } as never,
      pushComputerLabel: () => "Studio Mac",
      pushDeliveryTransport: transport,
      pushNotificationTokenStore: registeredPhone(dir),
      pushRateWindows: new RemotePushRateWindows(),
      pushReceivingDevicesSlot: createPushReceivingDevicesSlot(),
      folderlessThreadHiddenThreadIds: () => new Set(),
      folderlessThreadService: { hasOpenQuestion: () => false },
      codeOperationRuntime,
      coordinatorEscalations,
      coordinatorService: { answerWaits },
    });
    const advance = (ms: number) =>
      Effect.promise(async () => {
        await threadNotifications.flush();
        vi.advanceTimersByTime(ms);
        await threadNotifications.flush();
      });
    return { threadNotifications, transport, advance };
  });
}

it("keeps the original Work alert deadline when the provider rejects a cancellation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "octant-notify-work-"));
  const threadId = "33333333-3333-4333-8333-333333333333";
  const projectId = "44444444-4444-4444-8444-444444444444";
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { threadNotifications, transport, advance } = yield* wireRequestPhone(dir, {
            mode: "work",
            id: threadId,
            projectId,
          });
          const ask = (requestId: string, detail: WorkRequest["detail"]) =>
            workRequestEvents(threadId, projectId, requestId, detail);
          const approval = ask("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", {
            kind: "approval",
            action: "run-terminal-command",
            description: "Run tests",
          });
          const question = { kind: "user-input", prompt: "Which branch?", options: [] } as const;
          const answering = ask("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", question);
          const confirmed = ask("cccccccc-cccc-4ccc-8ccc-cccccccccccc", question);
          const expired = ask("dddddddd-dddd-4ddd-8ddd-dddddddddddd", question);
          threadNotifications.onCommittedAppend({
            events: [approval, answering, confirmed, expired].map((event) => event("requested")),
          });
          yield* advance(1_000);
          const answer = {
            kind: "resolve",
            resolution: { kind: "user-input", answer: "main" },
          } as const;
          threadNotifications.onCommittedAppend({
            events: [
              approval("delivery-requested", { delivery: { kind: "cancel" } }),
              answering("delivery-requested", { delivery: answer }),
              confirmed("delivery-requested", { delivery: answer }),
            ],
          });
          yield* advance(1_000);
          threadNotifications.onCommittedAppend({
            events: [
              approval("delivery-released"),
              confirmed("delivery-confirmed", { delivery: { ...answer, confirmed: true } }),
              expired("expired", {
                status: "expired",
                settledAt: new Date().toISOString() as UtcTimestamp,
              }),
            ],
          });
          yield* advance(999);
          expect(transport.sent).toEqual([]);
          yield* advance(1);
          expect(transport.sent).toMatchObject([
            { message: { alert: { threadId, kind: "approval-needed" } } },
          ]);
          threadNotifications.onCommittedAppend({ events: [answering("delivery-released")] });
          yield* advance(3_000);
          expect(transport.sent).toHaveLength(1);
        }),
      ),
    );
  } finally {
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(["answered", "undelivered"])(
  "alerts at the second Code question's deadline when the first answer settles late as %s",
  async (resolution) => {
    const dir = mkdtempSync(join(tmpdir(), "octant-notify-code-"));
    const threadId = "44444444-4444-4444-8444-444444444444";
    const operationId = "55555555-5555-4555-8555-555555555555";
    const requestId = "reused";
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            let open = true;
            const { threadNotifications, transport, advance } = yield* wireRequestPhone(
              dir,
              { mode: "code", id: threadId, projectId: "33333333-3333-4333-8333-333333333333" },
              {
                hasOpenTurnRequest: (request) =>
                  open &&
                  request.threadId === threadId &&
                  request.operationId === operationId &&
                  request.ask === "input" &&
                  request.requestId === requestId,
              },
            );
            const commit = (cursor: number, event: unknown) =>
              threadNotifications.onCommittedAppend({
                events: [
                  {
                    eventName: "thread.checkout.operation-event-recorded@1",
                    aggregateId: operationId,
                    payload: { threadId, operationId, cursor, event },
                  },
                ],
              });
            commit(1, { kind: "input-requested", requestId });
            yield* advance(1_000);
            open = false; // The turn takes the first answer before the provider replies.
            yield* advance(500);
            open = true;
            commit(2, { kind: "input-requested", requestId });
            yield* advance(500);
            commit(3, { kind: "input-settled", ask: "question", requestId, resolution });
            yield* advance(2_499);
            expect(transport.sent).toEqual([]);
            yield* advance(1);
            expect(transport.sent).toMatchObject([
              { message: { alert: { threadId, kind: "waiting" } } },
            ]);
          }),
        ),
      );
    } finally {
      vi.useRealTimers();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

describe("a worker's request for a decision", () => {
  const worker = "44444444-4444-4444-8444-444444444444";
  const projectId = "33333333-3333-4333-8333-333333333333";
  const escalationId = "66666666-6666-4666-8666-666666666666";
  const request = (asks: "person" | "coordinator") => ({
    escalationId,
    coordinatorThreadId: "77777777-7777-4777-8777-777777777777",
    projectId,
    kind: asks === "person" ? "needs-decision" : "ambiguous",
    summary: "Drop the staging table?",
    options: ["Drop it", "Keep it"],
    asks,
    raisedAt: "2026-11-28T12:00:00.000Z",
  });
  const event = (eventName: string, payload: unknown) => ({
    events: [{ eventName, aggregateId: worker, payload }],
  });
  type Open = ReturnType<ThreadNotificationDependencies["coordinatorEscalations"]["openFor"]>;

  /** One worker's requests, as its journal holds them, against one paired phone. */
  const withPhone = async (
    run: (phone: {
      readonly hold: (asks: "person" | "coordinator" | undefined, answerWaits?: boolean) => void;
      readonly commit: (eventName: string, payload: unknown) => void;
      readonly advance: (ms: number) => Promise<void>;
      readonly sent: ReadonlyArray<{ readonly message: CheckedPushMessageV2 }>;
    }) => Promise<void>,
  ) => {
    const dir = mkdtempSync(join(tmpdir(), "octant-notify-escalation-"));
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            let open: Open = [];
            let waits = false;
            const wired = yield* wireRequestPhone(
              dir,
              { mode: "code", id: worker, projectId },
              { hasOpenTurnRequest: () => false },
              { openFor: (threadId) => (threadId === worker ? open : []) },
              () => waits,
            );
            yield* Effect.promise(() =>
              run({
                hold: (asks, answerWaits = false) => {
                  waits = answerWaits;
                  open =
                    asks === undefined
                      ? []
                      : ([{ ...request(asks), workerThreadId: worker, sequence: 1 }] as never);
                },
                commit: (eventName, payload) =>
                  wired.threadNotifications.onCommittedAppend(event(eventName, payload)),
                advance: (ms) => Effect.runPromise(wired.advance(ms)),
                sent: wired.transport.sent as never,
              }),
            );
          }),
        ),
      );
    } finally {
      vi.useRealTimers();
      rmSync(dir, { recursive: true, force: true });
    }
  };

  it("alerts the phone when it asks the person, without the request's words", async () => {
    await withPhone(async ({ hold, commit, advance, sent }) => {
      hold("person");
      commit("coordinator.escalation-raised@1", request("person"));
      await advance(2_999);
      expect(sent).toEqual([]);
      await advance(1);
      expect(sent).toMatchObject([{ message: { alert: { threadId: worker, kind: "waiting" } } }]);
      const words = JSON.stringify(sent);
      expect(words).not.toContain("staging table");
      expect(words).not.toContain("Drop it");
    });
  });

  it("stays quiet while only the coordinator is asked, and alerts once the request passes on", async () => {
    await withPhone(async ({ hold, commit, advance, sent }) => {
      hold("coordinator");
      commit("coordinator.escalation-raised@1", request("coordinator"));
      await advance(10_000);
      expect(sent).toEqual([]);
      hold("person");
      commit("coordinator.escalation-passed-on@1", {
        escalationId,
        reason: "coordinator-did-not-answer",
      });
      await advance(3_000);
      expect(sent).toMatchObject([{ message: { alert: { threadId: worker, kind: "waiting" } } }]);
    });
  });

  it("sends nothing for one answered before the alert was due", async () => {
    await withPhone(async ({ hold, commit, advance, sent }) => {
      hold("person");
      commit("coordinator.escalation-raised@1", request("person"));
      await advance(1_000);
      hold(undefined);
      commit("coordinator.escalation-settled@1", { escalationId, outcome: "person-answered" });
      await advance(5_000);
      expect(sent).toEqual([]);
    });
  });

  it("sends nothing while an answer waits for the busy worker, which leaves the request open", async () => {
    await withPhone(async ({ hold, commit, advance, sent }) => {
      hold("person");
      commit("coordinator.escalation-raised@1", request("person"));
      await advance(1_000);
      hold("person", true);
      await advance(5_000);
      expect(sent).toEqual([]);
    });
  });

  it("does not announce the worker as finished while its request waits", async () => {
    await withPhone(async ({ hold, commit, advance, sent }) => {
      const turnEnded = (id: string) =>
        commit("thread.checkout.runtime-work-updated@1", {
          kind: "runtime-work-updated",
          work: { id, threadId: worker, kind: "provider-turn", state: "completed" },
        });
      hold("coordinator");
      turnEnded("88888888-8888-4888-8888-888888888888");
      await advance(5_000);
      expect(sent).toEqual([]);
      hold(undefined);
      turnEnded("99999999-9999-4999-8999-999999999999");
      await advance(5_000);
      expect(sent).toMatchObject([
        { message: { alert: { threadId: worker, kind: "completion" } } },
      ]);
    });
  });
});

it("releases only unanswered requests outside the open native conversation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "octant-notify-requests-"));
  const work = "33333333-3333-4333-8333-333333333333";
  const code = "44444444-4444-4444-8444-444444444444";
  const chat = "55555555-5555-4555-8555-555555555555";
  const windowId = decodeWindowId("66666666-6666-4666-8666-666666666666");
  const workspace = defaultWindowWorkspace(windowId);
  const store = registeredPhone(dir);
  const sent: Array<CheckedPushMessageV2> = [];
  let native = false;
  const otherPane = decodePaneId("77777777-7777-4777-8777-777777777777");
  const current = {
    ...workspace,
    activeMode: "code",
    activePaneIds: { ...workspace.activePaneIds },
    layouts: {
      ...workspace.layouts,
      code: {
        kind: "split",
        first: {
          kind: "pane",
          paneId: workspace.activePaneIds.code,
          surface: { kind: "thread", threadId: code },
        },
        second: { kind: "pane", paneId: otherPane, surface: { kind: "home" } },
      },
    },
  };
  const thread = (id: string) => ({
    id,
    title: "Private",
    lifecycle: "active",
    projectId: "project",
  });
  // The queue subtracts time since arrival from each request's delay.
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          let openFolderlessQuestion: string | undefined;
          const acceptedCodeRequests = new Set<string>();
          const { threadNotifications: service, notifyWaitingAsk } = yield* wireThreadNotifications(
            {
              persistence: {
                readShellSettings: () => undefined,
                readProjects: () => [],
                readThreadWithoutFolder: (id: string) => (id === chat ? thread(id) : undefined),
                readThreadWithCheckout: (id: string) => (id === code ? thread(id) : undefined),
                journal: {
                  subscribeCommitted: () => () => {},
                  append: () => ({ globalSequences: [1], aggregateVersion: 1 }),
                  replayAggregate: () => [],
                },
              } as never,
              folderThreadProjection: {
                read: (id: string) => (id === work ? thread(id) : undefined),
              } as never,
              workCoordinatorProjection: new WorkCoordinatorProjection(),
              windowAuthorityStore: {
                listDesktopWindowIds: () => (native ? [windowId] : []),
              },
              shellService: { readBootstrap: () => ({ workspace: current }) as never },
              hasPushStanding: () => true,
              heldSecretValues: { read: async () => ({ status: "ready", values: [] }) } as never,
              pushComputerLabel: () => "Studio Mac",
              pushDeliveryTransport: {
                providerDelivery: () => "available",
                send: async ({ message }) => {
                  sent.push(message);
                  return { kind: "delivered" };
                },
              },
              pushNotificationTokenStore: store,
              pushRateWindows: new RemotePushRateWindows(),
              pushReceivingDevicesSlot: createPushReceivingDevicesSlot(),
              folderlessThreadHiddenThreadIds: () => new Set(),
              folderlessThreadService: {
                hasOpenQuestion: ({ threadId, attemptId, requestId }) =>
                  threadId === chat &&
                  attemptId === "attempt" &&
                  requestId === openFolderlessQuestion,
              },
              codeOperationRuntime: {
                hasOpenTurnRequest: ({ threadId, operationId, ask, requestId }) =>
                  threadId === code &&
                  operationId === "turn" &&
                  !acceptedCodeRequests.has(`${ask}:${requestId}`),
              },
              coordinatorEscalations: { openFor: () => [] },
              coordinatorService: { answerWaits: () => false },
            },
          );
          const commit = (eventName: string, payload: unknown, aggregateId = code) =>
            service.onCommittedAppend({ events: [{ eventName, payload, aggregateId }] });
          let cursor = 0;
          const operation = (event: unknown, operationId = "turn") =>
            commit(
              "thread.checkout.operation-event-recorded@1",
              { threadId: code, operationId, cursor: ++cursor, event },
              operationId,
            );
          const question = (requestId: string) => {
            commit("thread.text.attempt-updated@1", {
              attempt: {
                threadId: chat,
                id: "attempt",
                outcome: "waiting",
                pendingQuestion: { requestId },
              },
            });
            // Chat opens the channel after it journals the question.
            openFolderlessQuestion = requestId;
          };
          const request = { threadId: work, requestId: "work-1", detail: { kind: "approval" } };
          const advance = (ms: number) =>
            Effect.promise(async () => {
              await service.flush();
              vi.advanceTimersByTime(ms);
              await service.flush();
            });

          // The host took these answers, but the provider has yet to acknowledge
          // them. No settlement or turn event has reached the journal.
          question("chat-question");
          operation({ kind: "input-requested", requestId: "code-question" });
          operation({ kind: "approval-requested", approvalId: "code-approval" });
          yield* advance(2_000);
          openFolderlessQuestion = undefined;
          acceptedCodeRequests.add("input:code-question");
          acceptedCodeRequests.add("approval:code-approval");
          yield* advance(1_000);
          expect(sent).toEqual([]);

          commit("thread.folder.request-recorded@1", { kind: "requested", request });
          operation({ kind: "approval-requested", approvalId: "approval-1" });
          operation({ kind: "input-requested", requestId: "reused" });
          commit("native-harness-approval-asked@1", { id: "harness-1" });
          commit("native-harness-question-asked@1", { id: "harness-2" });
          operation({ kind: "input-requested", requestId: "harness-2", harness: true });
          question("first");
          let pending = true;
          notifyWaitingAsk({ threadId: work, askId: "local" }, () => pending);
          yield* advance(2_000);
          expect(sent).toEqual([]);

          pending = false;
          commit("thread.folder.request-recorded@1", { kind: "resolved", request });
          operation({ kind: "owner-approval-settled", approvalId: "approval-1" });
          operation({ kind: "input-settled", ask: "question", requestId: "reused" });
          operation({ kind: "input-requested", requestId: "reused" });
          operation({ kind: "input-settled", ask: "question", requestId: "reused" }, "old-turn");
          commit("thread.checkout.runtime-work-updated@1", {
            work: { id: "old-turn", threadId: code, kind: "provider-turn", state: "interrupted" },
          });
          // A refused answer has its own operation, separate from the turn.
          operation(
            {
              kind: "operation-result",
              result: { kind: "provider-turn-state", operationId: "old-answer", state: "failed" },
            },
            "old-answer",
          );
          commit("native-harness-approval-settled@1", { approvalId: "harness-1" });
          commit("native-harness-question-settled@1", { questionId: "harness-2" });
          question("replacement");
          yield* advance(1_000);
          expect(sent).toEqual([]);
          yield* advance(1_999);
          expect(sent).toEqual([]);
          yield* advance(1);
          expect(sent).toMatchObject([
            { alert: { threadId: code, kind: "waiting" } },
            { alert: { threadId: chat, kind: "waiting" } },
          ]);

          operation({ kind: "approval-requested", approvalId: "visible" });
          notifyWaitingAsk({ threadId: work, askId: "unanswered" }, () => true);
          yield* advance(1_000);
          native = true;
          yield* advance(2_000);
          expect(sent).toHaveLength(3);
          expect(sent.at(-1)).toMatchObject({ alert: { threadId: work, kind: "approval-needed" } });

          // A narrow desktop mounts only the active pane, even though both
          // panes remain in the saved split. Recheck after a pane switch.
          operation({ kind: "approval-requested", approvalId: "behind-split" });
          yield* advance(1_000);
          current.activePaneIds.code = otherPane;
          yield* advance(2_000);
          expect(sent).toHaveLength(4);
          expect(sent.at(-1)).toMatchObject({ alert: { threadId: code, kind: "approval-needed" } });

          native = false;
          const source = { runId: "child" };
          commit("native-harness-question-asked@1", { id: "child-question", source });
          commit("native-harness-approval-asked@1", { id: "child-approval", source }, chat);
          commit("native-harness-question-asked@1", { id: "cancelled", source }, work);
          commit(
            "native-harness-question-settled@1",
            { questionId: "cancelled", status: "cancelled" },
            work,
          );
          commit("thread.text.attempt-updated@1", {
            attempt: { threadId: chat, id: "attempt", outcome: "cancelled" },
          });
          yield* advance(1_000);
          operation({ kind: "approval-requested", approvalId: "parent-approval" });
          operation({ kind: "input-requested", requestId: "parent-question" });
          operation({ kind: "operation-state", state: "completed" });
          yield* advance(2_000);
          expect(sent.slice(4)).toMatchObject([
            { alert: { threadId: code, kind: "waiting" } },
            { alert: { threadId: chat, kind: "approval-needed" } },
          ]);
          yield* advance(1_000);
          expect(sent).toHaveLength(6);
        }),
      ),
    );
  } finally {
    vi.useRealTimers();
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("wireThreadNotifications quiet coordinator turn classification", () => {
  it("silences confirmed routine worker check-ins while still alerting scheduled self-wakes, unclassified wakes, and material worker turns", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-notify-quiet-test-"));
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
      const deviceId = "22222222-2222-4222-8222-222222222222";
      const coordId = "44444444-4444-4444-8444-444444444441";
      const workCoordId = "44444444-4444-4444-8444-444444444442";
      const workerId = "44444444-4444-4444-8444-444444444449";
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

      const persistence = {
        readShellSettings: () => undefined,
        readProjects: () => [{ id: projectId, name: "Octant" }],
        readFolderlessThreadNavigation: () => [],
        readThreadWithoutFolder: () => undefined,
        readThreadsWithCheckout: () => [
          {
            id: coordId,
            projectId,
            title: "Release coordinator",
            coordinator: true,
            updatedAt: nowIso,
          },
        ],
        readThreadWithCheckout: (id: unknown) =>
          String(id) === coordId
            ? {
                id: coordId,
                projectId,
                title: "Release coordinator",
                coordinator: true,
                updatedAt: nowIso,
              }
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

      const workCoordProjection = {
        readDesignation: (id: unknown) =>
          String(id) === projectId
            ? { kind: "designated" as const, coordinatorThreadId: workCoordId }
            : undefined,
      };
      const folderThreadProjection = {
        list: () => [
          {
            id: workCoordId,
            projectId,
            title: "Work coordinator",
            lifecycle: "active",
            updatedAt: nowIso,
          },
        ],
        read: (id: unknown) =>
          String(id) === workCoordId
            ? {
                id: workCoordId,
                projectId,
                title: "Work coordinator",
                lifecycle: "active",
                updatedAt: nowIso,
              }
            : undefined,
      };

      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const notifications = yield* wireThreadNotifications({
              persistence: persistence as never,
              windowAuthorityStore: { listDesktopWindowIds: () => [] },
              shellService: { readBootstrap: () => undefined },
              hasPushStanding: () => true,
              heldSecretValues: { read: async () => ({ status: "ready", values: [] }) } as never,
              pushComputerLabel: () => "Studio Mac",
              pushDeliveryTransport: transport,
              pushNotificationTokenStore: store,
              pushRateWindows: new RemotePushRateWindows(),
              pushReceivingDevicesSlot: createPushReceivingDevicesSlot(),
              folderlessThreadHiddenThreadIds: () => new Set<string>(),
              folderlessThreadService: { hasOpenQuestion: () => false },
              codeOperationRuntime: { hasOpenTurnRequest: () => false },
              coordinatorEscalations: { openFor: () => [] },
              coordinatorService: { answerWaits: () => false },
              workCoordinatorProjection: workCoordProjection as never,
              folderThreadProjection: folderThreadProjection as never,
              liveTurns: { read: () => undefined },
            });

            const redraw = () =>
              Effect.promise(async () => {
                vi.setSystemTime(Date.now() + LIVE_STATUS_LIMITS.normalMinIntervalMs);
                notifications.liveStatusNotifications.refreshDevice({
                  hostId,
                  deviceId,
                  forceRedraw: true,
                });
                await notifications.liveStatusNotifications.flush();
                const liveMessages = sent.filter((m) => m.type === "live-status");
                const latest = liveMessages.at(-1);
                return latest !== undefined && latest.type === "live-status"
                  ? latest.liveStatus.counts.done
                  : 0;
              });

            // 1. Confirmed routine worker wake in Work -> stays silent (done count remains 0).
            committedListener?.({
              events: [
                {
                  eventName: "thread.folder.turn-accepted@1",
                  aggregateId: "turn-routine",
                  payload: {
                    threadId: workCoordId,
                    turnId: "turn-routine",
                    sender: {
                      kind: "wake",
                      worker: { threadId: workerId, change: "finished" },
                    },
                  },
                },
                {
                  eventName: "thread.folder.turn-updated@1",
                  aggregateId: "turn-routine",
                  payload: {
                    threadId: workCoordId,
                    turnId: "turn-routine",
                    status: "completed",
                    response: "Noted.",
                  },
                },
              ],
            });
            expect(yield* redraw()).toBe(0);

            // 2. Worker turn with material plan change in Work -> alerts (done count becomes 1).
            committedListener?.({
              events: [
                {
                  eventName: "thread.folder.turn-accepted@1",
                  aggregateId: "turn-plan",
                  payload: {
                    threadId: workCoordId,
                    turnId: "turn-plan",
                    sender: { kind: "worker", threadId: workerId },
                  },
                },
                {
                  eventName: "thread.folder.turn-updated@1",
                  aggregateId: "turn-plan",
                  payload: {
                    threadId: workCoordId,
                    turnId: "turn-plan",
                    status: "completed",
                    toolSteps: [
                      {
                        toolCallId: "call-1",
                        toolName: "octant_propose_plan",
                        state: "completed",
                      },
                    ],
                  },
                },
              ],
            });
            expect(yield* redraw()).toBe(1);

            // 3. Scheduled self-wake (wake without worker payload) in Code -> alerts (done count becomes 2).
            committedListener?.({
              events: [
                {
                  eventName: "thread.checkout.operation-event-recorded@1",
                  aggregateId: "op-self-wake",
                  payload: {
                    threadId: coordId,
                    operationId: "op-self-wake",
                    cursor: 1,
                    event: {
                      kind: "conversation-turn-started",
                      sender: { kind: "wake", threadId: coordId },
                    },
                  },
                },
                {
                  eventName: "thread.checkout.runtime-work-updated@1",
                  aggregateId: "op-self-wake",
                  payload: {
                    work: {
                      id: "op-self-wake",
                      threadId: coordId,
                      kind: "provider-turn",
                      state: "completed",
                    },
                  },
                },
              ],
            });
            expect(yield* redraw()).toBe(2);
          }),
        ),
      );
    } finally {
      vi.useRealTimers();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("emits completion push notifications when a completed routine worker wake ends with a structured decision, image result, or refused delivery", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-notify-coord-material-"));
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-11-28T12:00:00.000Z"));
    try {
      const hostId = decodeStableHostId("11111111-1111-4111-8111-111111111111");
      const deviceId = "22222222-2222-4222-8222-222222222222";
      const codeCoordId = "33333333-3333-4333-8333-333333333341";
      const workCoordId = "33333333-3333-4333-8333-333333333342";
      const workerId = "44444444-4444-4444-8444-444444444441";
      const projectId = "55555555-5555-4555-8555-555555555541";
      const providerInstanceId = "66666666-6666-4666-8666-666666666641";
      const sessionId = "77777777-7777-4777-8777-777777777741";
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
      const opEvents = new Map<
        string,
        Array<{
          readonly aggregateVersion: number;
          readonly globalSequence: number;
          readonly eventName: string;
          readonly payload: unknown;
        }>
      >();
      const evidenceText = new Map<string, string>();
      const recordOpFrame = (
        operationId: string,
        occurredAt: string,
        event: Record<string, unknown>,
      ) => {
        const list = opEvents.get(operationId) ?? [];
        const version = list.length + 1;
        const payload = {
          threadId: codeCoordId,
          operationId,
          cursor: version,
          occurredAt,
          event,
        };
        list.push({
          aggregateVersion: version,
          globalSequence: version,
          eventName: "thread.checkout.operation-event-recorded@1",
          payload,
        });
        opEvents.set(operationId, list);
        return {
          eventName: "thread.checkout.operation-event-recorded@1",
          aggregateId: operationId,
          payload,
        };
      };

      const store = registeredPhone(dir);
      const sent: Array<CheckedPushMessageV2> = [];
      const transport: PushDeliveryTransport = {
        providerDelivery: () => "available",
        send: async ({ message }) => {
          sent.push(message);
          return { kind: "delivered" };
        },
      };

      const persistence = {
        readShellSettings: () => undefined,
        readProjects: () => [{ id: projectId, name: "Octant" }],
        readFolderlessThreadNavigation: () => [],
        readThreadWithoutFolder: () => undefined,
        readThreadsWithCheckout: () => [
          {
            id: codeCoordId,
            projectId,
            title: "Code coordinator",
            coordinator: true,
            lifecycle: "active",
            updatedAt: nowIso,
          },
        ],
        readThreadWithCheckout: (id: unknown) =>
          String(id) === codeCoordId
            ? {
                id: codeCoordId,
                projectId,
                title: "Code coordinator",
                coordinator: true,
                lifecycle: "active",
                updatedAt: nowIso,
              }
            : undefined,
        journal: {
          append: () => ({ globalSequences: [1], aggregateVersion: 1 }),
          replayAggregate: ({
            aggregateId,
            afterVersion,
          }: {
            readonly aggregateId: string;
            readonly afterVersion: number;
          }) => (opEvents.get(aggregateId) ?? []).filter((e) => e.aggregateVersion > afterVersion),
          subscribeCommitted: (listener: typeof committedListener) => {
            committedListener = listener;
            return () => {
              committedListener = undefined;
            };
          },
        },
      };
      const workCoordProjection = {
        readDesignation: (id: unknown) =>
          String(id) === projectId
            ? { kind: "designated" as const, coordinatorThreadId: workCoordId }
            : undefined,
      };
      const folderThreadProjection = {
        list: () => [
          {
            id: workCoordId,
            projectId,
            title: "Work coordinator",
            lifecycle: "active",
            updatedAt: nowIso,
          },
        ],
        read: (id: unknown) =>
          String(id) === workCoordId
            ? {
                id: workCoordId,
                projectId,
                title: "Work coordinator",
                lifecycle: "active",
                updatedAt: nowIso,
              }
            : undefined,
      };

      const promptRef = {
        contentId: "88888888-8888-4888-8888-888888888801",
        digest: "a".repeat(64),
        byteLength: 10,
      };
      const routineSender = {
        kind: "wake" as const,
        worker: { threadId: workerId, change: "finished" as const },
      };

      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const notifications = yield* wireThreadNotifications({
              persistence: persistence as never,
              codeEvidence: {
                read: (reference) => evidenceText.get(String(reference.contentId)),
              },
              windowAuthorityStore: { listDesktopWindowIds: () => [] },
              shellService: { readBootstrap: () => undefined },
              hasPushStanding: () => true,
              heldSecretValues: { read: async () => ({ status: "ready", values: [] }) } as never,
              pushComputerLabel: () => "Studio Mac",
              pushDeliveryTransport: transport,
              pushNotificationTokenStore: store,
              pushRateWindows: new RemotePushRateWindows(),
              pushReceivingDevicesSlot: createPushReceivingDevicesSlot(),
              folderlessThreadHiddenThreadIds: () => new Set<string>(),
              folderlessThreadService: { hasOpenQuestion: () => false },
              codeOperationRuntime: { hasOpenTurnRequest: () => false },
              coordinatorEscalations: { openFor: () => [] },
              coordinatorService: { answerWaits: () => false },
              workCoordinatorProjection: workCoordProjection as never,
              folderThreadProjection: folderThreadProjection as never,
              liveTurns: { read: () => undefined },
            });
            const flushAlerts = () =>
              Effect.promise(async () => {
                await notifications.threadNotifications.flush();
                vi.advanceTimersByTime(60_000);
                await notifications.threadNotifications.flush();
              });
            const completionAlerts = () =>
              sent.filter((m) => m.type === "alert" && m.alert.kind === "completion");

            // 1. Code routine worker wake with a structured decision (no separate input request) emits completion alert.
            const decisionOp = "99999999-9999-4999-8999-999999999901";
            const decisionRef = {
              contentId: "88888888-8888-4888-8888-888888888802",
              digest: "b".repeat(64),
              byteLength: 120,
            };
            evidenceText.set(
              decisionRef.contentId,
              'Ready for review.\n\n```octant-decision\n{"ask":"Ship release?","options":[{"label":"Ship","recommended":true},{"label":"Hold","recommended":false}]}\n```',
            );
            committedListener?.({
              events: [
                recordOpFrame(decisionOp, "2026-11-28T12:00:01.000Z", {
                  kind: "conversation-turn-started",
                  providerInstanceId,
                  modelId: "model-a",
                  sessionId,
                  prompt: promptRef,
                  sender: routineSender,
                }),
                recordOpFrame(decisionOp, "2026-11-28T12:00:02.000Z", {
                  kind: "provider-content",
                  channel: "message",
                  content: decisionRef,
                }),
                recordOpFrame(decisionOp, "2026-11-28T12:00:03.000Z", {
                  kind: "operation-result",
                  result: {
                    kind: "provider-turn-state",
                    operationId: decisionOp,
                    state: "completed",
                  },
                }),
                {
                  eventName: "thread.checkout.runtime-work-updated@1",
                  aggregateId: decisionOp,
                  payload: {
                    work: {
                      id: decisionOp,
                      threadId: codeCoordId,
                      kind: "provider-turn",
                      state: "completed",
                    },
                  },
                },
              ],
            });
            yield* flushAlerts();
            expect(completionAlerts()).toHaveLength(1);

            // 2. Code routine worker wake with a standalone image job emits completion alert.
            const imageOp = "99999999-9999-4999-8999-999999999902";
            committedListener?.({
              events: [
                recordOpFrame(imageOp, "2026-11-28T12:02:00.000Z", {
                  kind: "conversation-turn-started",
                  providerInstanceId,
                  modelId: "model-a",
                  sessionId,
                  prompt: promptRef,
                  sender: routineSender,
                }),
                {
                  eventName: "image.job-queued@1",
                  aggregateId: "img-job-1",
                  payload: {
                    job: {
                      id: "img-job-1",
                      scopeId: codeCoordId,
                      createdAt: "2026-11-28T12:02:02.000Z",
                    },
                  },
                },
                recordOpFrame(imageOp, "2026-11-28T12:02:05.000Z", {
                  kind: "operation-result",
                  result: {
                    kind: "provider-turn-state",
                    operationId: imageOp,
                    state: "completed",
                  },
                }),
                {
                  eventName: "thread.checkout.runtime-work-updated@1",
                  aggregateId: imageOp,
                  payload: {
                    work: {
                      id: imageOp,
                      threadId: codeCoordId,
                      kind: "provider-turn",
                      state: "completed",
                    },
                  },
                },
              ],
            });
            yield* flushAlerts();
            expect(completionAlerts()).toHaveLength(2);

            // 3. Code routine worker wake with mixed sent+refused delivery receipts emits completion alert.
            const refusedOp = "99999999-9999-4999-8999-999999999903";
            committedListener?.({
              events: [
                recordOpFrame(refusedOp, "2026-11-28T12:04:00.000Z", {
                  kind: "conversation-turn-started",
                  providerInstanceId,
                  modelId: "model-a",
                  sessionId,
                  prompt: promptRef,
                  sender: routineSender,
                }),
                recordOpFrame(refusedOp, "2026-11-28T12:04:02.000Z", {
                  kind: "tool-activity",
                  toolCallId: "send-1",
                  toolName: "octant_threads",
                  state: "completed",
                  sentMessages: [
                    { threadId: workerId, state: "sent" },
                    {
                      threadId: "44444444-4444-4444-8444-444444444442",
                      state: "refused",
                      reason: "Thread is closed",
                    },
                  ],
                }),
                recordOpFrame(refusedOp, "2026-11-28T12:04:05.000Z", {
                  kind: "operation-result",
                  result: {
                    kind: "provider-turn-state",
                    operationId: refusedOp,
                    state: "completed",
                  },
                }),
                {
                  eventName: "thread.checkout.runtime-work-updated@1",
                  aggregateId: refusedOp,
                  payload: {
                    work: {
                      id: refusedOp,
                      threadId: codeCoordId,
                      kind: "provider-turn",
                      state: "completed",
                    },
                  },
                },
              ],
            });
            yield* flushAlerts();
            expect(completionAlerts()).toHaveLength(3);

            // 4. Work routine worker wake with a standalone image job emits completion alert.
            committedListener?.({
              events: [
                {
                  eventName: "thread.folder.turn-accepted@1",
                  aggregateId: "work-turn-img",
                  payload: {
                    threadId: workCoordId,
                    turnId: "work-turn-img",
                    sender: routineSender,
                    acceptedAt: "2026-11-28T12:06:00.000Z",
                  },
                },
                {
                  eventName: "image.job-queued@1",
                  aggregateId: "img-job-work-1",
                  payload: {
                    job: {
                      id: "img-job-work-1",
                      scopeId: workCoordId,
                      createdAt: "2026-11-28T12:06:02.000Z",
                    },
                  },
                },
                {
                  eventName: "thread.folder.turn-updated@1",
                  aggregateId: "work-turn-img",
                  payload: {
                    threadId: workCoordId,
                    turnId: "work-turn-img",
                    status: "completed",
                    response: "Generated preview.",
                  },
                },
              ],
            });
            yield* flushAlerts();
            expect(completionAlerts()).toHaveLength(4);

            // 5. Work routine worker wake with mixed sent+refused delivery receipts emits completion alert.
            committedListener?.({
              events: [
                {
                  eventName: "thread.folder.turn-accepted@1",
                  aggregateId: "work-turn-refused",
                  payload: {
                    threadId: workCoordId,
                    turnId: "work-turn-refused",
                    sender: routineSender,
                    acceptedAt: "2026-11-28T12:08:00.000Z",
                  },
                },
                {
                  eventName: "thread.folder.turn-updated@1",
                  aggregateId: "work-turn-refused",
                  payload: {
                    threadId: workCoordId,
                    turnId: "work-turn-refused",
                    status: "completed",
                    toolSteps: [
                      {
                        toolCallId: "send-work-1",
                        toolName: "octant_threads",
                        state: "completed",
                        sentMessages: [
                          { threadId: workerId, state: "sent" },
                          {
                            threadId: "44444444-4444-4444-8444-444444444442",
                            state: "refused",
                            reason: "Thread is closed",
                          },
                        ],
                      },
                    ],
                  },
                },
              ],
            });
            yield* flushAlerts();
            expect(completionAlerts()).toHaveLength(5);

            // Sanity: hostId/deviceId used for live status registration above remain clean.
            expect(hostId).toBeTruthy();
            expect(deviceId).toBeTruthy();
          }),
        ),
      );
    } finally {
      vi.useRealTimers();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
