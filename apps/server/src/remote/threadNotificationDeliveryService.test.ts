import type { ThreadRoute } from "@octant/contracts/thread-route";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Brand } from "effect";
import type {
  FolderlessAttemptUpdated,
  CodeOperationEventFrame,
  CheckoutRuntimeWorkUpdated,
  NativeHarnessApproval,
  RemotePushPreferencesV1,
  WorkRequestFrame,
  FolderTurnUpdated,
} from "@octant/contracts";
import { REMOTE_PUSH_RATE_LIMITS } from "@octant/domain/push-notification-policy";
import { RemotePushRateWindows } from "../push/remotePushRateWindows";
import type { PushDeliverySendResult } from "../automation/pushDeliveryTransport";
import { createRecordingPushDeliveryTransport } from "../automation/pushDeliveryTransport.test-support";
import { createHubPushDeliveryTransport } from "../hub/hubPushTransport";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import {
  createPushNotificationTokenStore,
  PUSH_REGISTRATIONS_FILE,
} from "./pushNotificationTokenStore";
import {
  ThreadNotificationDeliveryService,
  type ThreadNotificationDeliveryOptions,
} from "./threadNotificationDeliveryService";

const hostId = "11111111-1111-4111-8111-111111111111";
const phone = "22222222-2222-4222-8222-222222222222";
const tablet = "33333333-3333-4333-8333-333333333333";
const hostActorId = "00000000-0000-4000-8000-000000000002";
const folderlessThread = "c0000000-0000-4000-8000-000000000001";
const folderThread = "d0000000-0000-4000-8000-000000000001";
const checkoutThread = "e0000000-0000-4000-8000-000000000001";
const now = "2026-10-26T12:00:00.000Z";
const allKinds: RemotePushPreferencesV1 = {
  approvalNeeded: true,
  waiting: true,
  failure: true,
  completion: true,
  threadTitles: false,
};
const titles: Record<string, string> = {
  [folderlessThread]: "Acme renewal draft",
  [folderThread]: "Quarterly plan",
  [checkoutThread]: "Fix the release build",
};
const projects: Record<string, string | undefined> = {
  [folderlessThread]: undefined,
  [folderThread]: "Finance",
  [checkoutThread]: "Octant",
};
const modes: Record<string, ThreadRoute> = {
  [folderlessThread]: "chat",
  [folderThread]: "work",
  [checkoutThread]: "code",
};

const directories: string[] = [];
const connections: SqliteConnection[] = [];
afterEach(() => {
  for (const connection of connections.splice(0)) connection.close();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function host(overrides: Partial<ThreadNotificationDeliveryOptions> = {}) {
  const dataDirectory = mkdtempSync(join(tmpdir(), "octant-thread-notifications-"));
  directories.push(dataDirectory);
  const connection = openSqlite(join(dataDirectory, "store.sqlite3"));
  connections.push(connection);
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  let counter = 0;
  const uuid = () => `44444444-4444-4444-8444-${String(++counter).padStart(12, "0")}`;
  const registrations = createPushNotificationTokenStore({
    dataDirectory,
    journal,
    hostActorId,
    uuid,
  });
  const register = (
    deviceId: typeof phone | typeof tablet,
    preferences: RemotePushPreferencesV1 = allKinds,
  ) =>
    registrations.register({
      hostId,
      deviceId,
      platform: "ios",
      token: `apns-token-${deviceId}`,
      preferences,
      now,
    });
  const transport = createRecordingPushDeliveryTransport();
  const options: ThreadNotificationDeliveryOptions = {
    journal,
    registrations,
    transport,
    observeCommittedEvent: () => () => true,
    openOnDesktop: () => false,
    schedule: (run, delay) => {
      if (delay === 3_000) run();
    },
    hasStanding: () => true,
    readThread: (threadId) => {
      const mode = modes[threadId];
      const title = titles[threadId];
      const projectName = projects[threadId];
      return mode === undefined || title === undefined
        ? undefined
        : { mode, title, ...(projectName === undefined ? {} : { projectName }) };
    },
    computerLabel: () => "Studio Mac",
    readHeldSecrets: async () => ({ status: "ready", values: [] }),
    clock: () => now,
    uuid,
    hostActorId,
    ...overrides,
  };
  const service = new ThreadNotificationDeliveryService(options);
  const receipts = () =>
    (
      connection
        .prepare(
          "SELECT payload_json FROM event_journal WHERE event_name = 'remote.push-delivery-recorded@1' ORDER BY global_sequence",
        )
        .all() as ReadonlyArray<{ readonly payload_json: string }>
    ).map((row) => JSON.parse(row.payload_json) as Record<string, unknown>);
  const joinedReceipts = () =>
    (
      connection
        .prepare(
          "SELECT payload_json FROM event_journal WHERE event_name = 'remote.push-device-joined-delivery-recorded@1' ORDER BY global_sequence",
        )
        .all() as ReadonlyArray<{ readonly payload_json: string }>
    ).map((row) => JSON.parse(row.payload_json) as Record<string, unknown>);
  return {
    connection,
    dataDirectory,
    journal,
    options,
    registrations,
    register,
    receipts,
    joinedReceipts,
    service,
    transport: options.transport === transport ? transport : undefined,
  };
}

function committed(
  eventName: string,
  payload: unknown,
  aggregateId = "55555555-5555-4555-8555-555555555555",
) {
  return { events: [{ eventName, aggregateId, payload }] };
}

async function flushRequests(service: ThreadNotificationDeliveryService) {
  // The fixture runs the timer immediately. It queues dispatch behind the
  // commit-order check, so wait for both passes.
  await service.flush();
  await service.flush();
}

type Shape<T> =
  T extends Brand.Brand<string>
    ? string
    : T extends string | number | boolean
      ? T
      : T extends ReadonlyArray<infer Element>
        ? ReadonlyArray<Shape<Element>>
        : { readonly [Key in keyof T]?: Shape<T[Key]> };

const facts = {
  folderlessQuestion: (requestId: string, questionIndex?: number) =>
    committed("thread.text.attempt-updated@1", {
      kind: "attempt-updated",
      attempt: {
        id: "a0000000-0000-4000-8000-000000000001",
        threadId: folderlessThread,
        outcome: "waiting",
        pendingQuestion: {
          requestId,
          ...(questionIndex === undefined ? {} : { questionIndex, questionCount: 2 }),
        },
      },
    } satisfies Shape<FolderlessAttemptUpdated>),
  chatCompleted: (
    attemptId = "a0000000-0000-4000-8000-000000000001",
    threadId = folderlessThread,
  ) =>
    committed("thread.text.attempt-updated@1", {
      kind: "attempt-updated",
      attempt: { id: attemptId, threadId, outcome: "completed" },
    } satisfies Shape<FolderlessAttemptUpdated>),
  chatHarnessApproval: () =>
    committed(
      "native-harness-approval-asked@1",
      {
        id: "b0000000-0000-4000-8000-000000000001",
        status: "pending",
      } satisfies Shape<NativeHarnessApproval>,
      folderlessThread,
    ),
  workFailed: () =>
    committed("thread.folder.turn-updated@1", {
      kind: "turn-updated",
      threadId: folderThread,
      turnId: "f0000000-0000-4000-8000-000000000001",
      status: "failed",
    } satisfies Shape<FolderTurnUpdated>),
  workCarried: () =>
    committed("thread.folder.turn-updated@1", {
      kind: "turn-updated",
      carried: true,
      threadId: folderThread,
      turnId: "f0000000-0000-4000-8000-000000000002",
      status: "completed",
    } satisfies Shape<FolderTurnUpdated>),
  workApproval: () =>
    committed("thread.folder.request-recorded@1", {
      kind: "requested",
      request: {
        requestId: "f1000000-0000-4000-8000-000000000001",
        threadId: folderThread,
        detail: { kind: "approval" },
      },
    } satisfies Shape<WorkRequestFrame>),
  codeWaiting: () =>
    committed("thread.checkout.runtime-work-updated@1", {
      kind: "runtime-work-updated",
      work: {
        id: "e1000000-0000-4000-8000-000000000001",
        threadId: checkoutThread,
        kind: "provider-turn",
        state: "waiting",
      },
    } satisfies Shape<CheckoutRuntimeWorkUpdated>),
  codeApproval: (approvalId = "e2000000-0000-4000-8000-000000000001") =>
    committed("thread.checkout.operation-event-recorded@1", {
      threadId: checkoutThread,
      operationId: "e1000000-0000-4000-8000-000000000001",
      cursor: 4,
      event: { kind: "approval-requested", approvalId },
    } satisfies Shape<CodeOperationEventFrame>),
  codeQuestion: (
    requestId: string,
    operationId = "e1000000-0000-4000-8000-000000000001",
    cursor = 5,
  ) =>
    committed("thread.checkout.operation-event-recorded@1", {
      threadId: checkoutThread,
      operationId,
      cursor,
      event: { kind: "input-requested", requestId },
    } satisfies Shape<CodeOperationEventFrame>),
};

describe("ordinary-thread notifications", () => {
  it.each(["secrets", "provider-unavailable", "destination-without-standing"])(
    "keeps the urgent budget for real sends after withdrawing requests during %s checks",
    async (stage) => {
      const limit = REMOTE_PUSH_RATE_LIMITS.urgent.maximum;
      let withdrawn = 0;
      let pending = true;
      const transport = createRecordingPushDeliveryTransport({
        send: async ({ current }) => {
          if (withdrawn === limit) return { kind: "delivered" };
          pending = false;
          if (current?.() === false) withdrawn++;
          return { kind: "failed", category: stage, retryable: false };
        },
      });
      const { register, service, receipts } = host({
        transport,
        observeCommittedEvent: () => () => pending,
        readHeldSecrets: async () => {
          if (stage === "secrets" && withdrawn < limit) {
            pending = false;
            withdrawn++;
          }
          return { status: "ready", values: [] };
        },
      });
      register(phone);
      for (let i = 0; i < limit * 2 + 1; i++) {
        pending = true;
        service.onCommittedAppend(facts.codeQuestion(`question-${i}`));
        await flushRequests(service);
      }
      expect(withdrawn).toBe(limit);
      expect(receipts().map((row) => row.outcome)).toEqual([
        ...Array.from({ length: limit }, () => "delivered"),
        "rate-limited",
      ]);
    },
  );

  it("preserves concurrent and unconfirmed sends when a request is withdrawn", async () => {
    const rateWindows = new RemotePushRateWindows();
    const key = `${hostId}\0${phone}`;
    const at = Date.parse(now);
    let pending = true;
    let category = "provider-unavailable";
    const transport = createRecordingPushDeliveryTransport({
      send: async ({ current }) => {
        // Automation can use the same window while the sender loads credentials.
        if (category === "provider-unavailable") rateWindows.admit(key, "waiting", at);
        pending = false;
        current?.();
        return { kind: "failed", category, retryable: false };
      },
    });
    const { register, service, receipts } = host({
      transport,
      rateWindows,
      observeCommittedEvent: () => () => pending,
    });
    register(phone);
    for (let i = 2; i < REMOTE_PUSH_RATE_LIMITS.urgent.maximum; i++)
      rateWindows.admit(key, "waiting", at);
    service.onCommittedAppend(facts.codeQuestion("withdrawn"));
    await flushRequests(service);
    expect(rateWindows.wouldAdmit(key, "waiting", at)).toBe(true);
    category = "delivery-unconfirmed";
    pending = true;
    service.onCommittedAppend(facts.codeApproval());
    await flushRequests(service);
    expect(rateWindows.wouldAdmit(key, "waiting", at)).toBe(false);
    expect(receipts()).toMatchObject([
      { outcome: "failed", failureCategory: "delivery-unconfirmed" },
    ]);
  });

  it("counts handoffs with lost replies when the question settles after dispatch", async () => {
    const direct = createRecordingPushDeliveryTransport();
    let pending = true;
    let handed = 0;
    const transport = createHubPushDeliveryTransport({
      audience: { mode: "on", pilotRequired: false },
      direct,
      handoff: () => ({
        granted: () => true,
        async hand() {
          handed++;
          pending = false;
          return { status: "unreachable" };
        },
      }),
    });
    const { register, service, receipts } = host({
      transport,
      observeCommittedEvent: () => () => pending,
    });
    register(phone);
    const limit = REMOTE_PUSH_RATE_LIMITS.urgent.maximum;
    for (let i = 0; i <= limit; i++) {
      pending = true;
      service.onCommittedAppend(facts.codeQuestion(`question-${i}`));
      await flushRequests(service);
    }
    expect(handed).toBe(limit);
    expect(direct.sent).toHaveLength(0);
    expect(receipts().map((row) => row.outcome)).toEqual([
      ...Array.from({ length: limit }, () => "failed"),
      "rate-limited",
    ]);
  });

  it.each([2_000, 4_000])(
    "honors arrival settings and the request deadline after %i ms in the queue",
    async (elapsed) => {
      let at = new Date("2026-10-26T06:59:59").valueOf();
      const filterId = "10000000-0000-4000-8000-000000000001";
      const scheduled: Array<{ run: () => void; delay: number }> = [];
      const blocked = Promise.withResolvers<void>();
      const started = Promise.withResolvers<void>();
      const transport = createRecordingPushDeliveryTransport({
        send: async () => {
          started.resolve();
          await blocked.promise;
          return { kind: "delivered" };
        },
      });
      const { register, registrations, service, receipts } = host({
        transport,
        clock: () => new Date(at).toISOString(),
        schedule: (run, delay) => scheduled.push({ run, delay }),
        readThread: (id) => ({
          mode: id === checkoutThread ? "code" : "work",
          title: "Title",
          filters: [{ id: filterId, name: "View", mode: "code", projectIds: [] }],
        }),
      });
      const device = { hostId, deviceId: phone };
      registrations.register({
        ...device,
        platform: "ios",
        token: "phone-token",
        now,
        preferences: allKinds,
        viewProfiles: [
          {
            filterId,
            profile: {
              completions: "immediate",
              quietHours: { start: "22:00", end: "07:00", immediateDecisions: false },
            },
          },
        ],
      });
      registrations.setTaskFollow(device, checkoutThread, { kind: "input" }, now);
      service.onCommittedAppend(facts.workFailed());
      await started.promise;
      register(tablet, { ...allKinds, waiting: false });
      service.onCommittedAppend(facts.codeQuestion("suppressed"));
      service.notifyWaitingAsk({ threadId: folderThread, askId: "eligible" }, () => true);
      at += elapsed;
      register(tablet);
      blocked.resolve();
      await service.flush();
      expect(registrations.get(device)?.taskFollows ?? []).toEqual([]);
      expect(scheduled.map(({ delay }) => delay)).toEqual(elapsed < 3_000 ? [1_000, 1_000] : []);
      at += Math.max(0, 3_000 - elapsed);
      for (const { run } of scheduled) run();
      await service.flush();
      expect(receipts().map((row) => row.kind)).toEqual([
        "failure",
        "approval-needed",
        "approval-needed",
      ]);
    },
  );

  it("consumes each new Chat question follow once while deduplicating the attempt's completion", async () => {
    const { register, registrations, service, receipts, options } = host();
    const device = { hostId, deviceId: phone };
    register(phone);
    service.onCommittedAppend(facts.folderlessQuestion("first"));
    await flushRequests(service);
    const restarted = new ThreadNotificationDeliveryService(options);
    registrations.setTaskFollow(device, folderlessThread, { kind: "input" }, now);
    restarted.onCommittedAppend(facts.folderlessQuestion("first"));
    await restarted.flush();
    expect(registrations.get(device)?.taskFollows).toHaveLength(1);
    restarted.onCommittedAppend(facts.folderlessQuestion("set", 1));
    await flushRequests(restarted);
    expect(registrations.get(device)?.taskFollows ?? []).toEqual([]);
    restarted.onCommittedAppend(facts.folderlessQuestion("set", 1));
    restarted.onCommittedAppend(facts.folderlessQuestion("set", 2));
    await flushRequests(restarted);
    restarted.onCommittedAppend(facts.chatCompleted());
    restarted.onCommittedAppend(facts.chatCompleted());
    await restarted.flush();
    expect(receipts().map((row) => row.kind)).toEqual([
      "waiting",
      "waiting",
      "waiting",
      "completion",
    ]);
  });

  it("delivers each Code question occurrence once even when the provider reuses its id", async () => {
    const { register, registrations, service, receipts, options } = host();
    const device = { hostId, deviceId: phone };
    register(phone);
    const first = facts.codeQuestion("reused");
    service.onCommittedAppend(first);
    await flushRequests(service);
    expect(receipts()).toHaveLength(1);

    const restarted = new ThreadNotificationDeliveryService(options);
    const anotherTurn = "e1000000-0000-4000-8000-000000000002";
    const second = facts.codeQuestion("reused", anotherTurn, 5);
    const third = facts.codeQuestion("reused", anotherTurn, 8);
    for (const [previous, next] of [
      [first, second],
      [second, third],
    ] as const) {
      registrations.setTaskFollow(device, checkoutThread, { kind: "input" }, now);
      restarted.onCommittedAppend(previous);
      await flushRequests(restarted);
      expect(registrations.get(device)?.taskFollows).toHaveLength(1);
      restarted.onCommittedAppend(next);
      await flushRequests(restarted);
      expect(registrations.get(device)?.taskFollows ?? []).toEqual([]);
    }
    restarted.onCommittedAppend(third);
    await flushRequests(restarted);
    expect(receipts().map((row) => row.kind)).toEqual(["waiting", "waiting", "waiting"]);
    expect(JSON.stringify(receipts())).not.toContain("reused");
  });

  it("keeps a replacement follow through replay until the last phone finishes its delay", async () => {
    const pending: Array<() => void> = [];
    // Observing a second ask normally replaces the first one's pending check.
    let observed = 0;
    const { register, registrations, service, receipts } = host({
      schedule: (run) => pending.push(run),
      observeCommittedEvent: () => {
        const occurrence = ++observed;
        return () => observed === occurrence;
      },
    });
    register(phone);
    register(tablet);
    const device = { hostId, deviceId: tablet };
    const first = facts.codeQuestion("reused");
    registrations.setTaskFollow(device, checkoutThread, { kind: "input" }, now);
    service.onCommittedAppend(first);
    await service.flush();
    expect(registrations.get(device)?.taskFollows ?? []).toEqual([]);
    registrations.setTaskFollow(device, checkoutThread, { kind: "input" }, now);
    service.onCommittedAppend(first);
    await service.flush();
    expect(registrations.get(device)?.taskFollows).toHaveLength(1);
    expect(pending).toHaveLength(2);
    pending.shift()?.();
    await service.flush();
    service.onCommittedAppend(first);
    await service.flush();
    expect(observed).toBe(1);
    pending.shift()?.();
    await service.flush();
    expect(receipts()).toMatchObject([{ deviceId: phone }]);
    expect(registrations.get(device)?.taskFollows).toHaveLength(1);

    service.onCommittedAppend(facts.codeQuestion("reused", undefined, 6));
    await service.flush();
    expect(registrations.get(device)?.taskFollows ?? []).toEqual([]);
    for (const run of pending) run();
    await service.flush();
    expect(receipts()).toHaveLength(3);
  });

  it("waits off the delivery queue, consumes the matching follow and leaves its replacement alone", async () => {
    const pending: Array<() => void> = [];
    const { register, registrations, service, receipts } = host({
      schedule: (run, delay) => {
        expect(delay).toBe(3_000);
        pending.push(run);
      },
    });
    register(phone);
    const device = { hostId, deviceId: phone };
    registrations.setTaskFollow(device, checkoutThread, { kind: "input" }, now);
    service.onCommittedAppend(facts.codeQuestion("question-1"));
    service.onCommittedAppend(facts.chatCompleted());
    await vi.waitFor(() => expect(receipts().at(-1)?.kind).toBe("completion"));
    expect(receipts()).toHaveLength(1);
    expect(registrations.get(device)?.taskFollows ?? []).toEqual([]);
    expect(pending).toHaveLength(1);
    registrations.setTaskFollow(device, checkoutThread, { kind: "input" }, now);
    pending[0]?.();
    service.onCommittedAppend(facts.workFailed());
    await vi.waitFor(() => expect(receipts().at(-1)?.kind).toBe("failure"));
    expect(receipts()).toHaveLength(2);
    expect(registrations.get(device)?.taskFollows).toHaveLength(1);
  });

  it("checks the same request again after reading secrets and when a sender rechecks consent", async () => {
    let current = true;
    const scheduled: Array<() => void> = [];
    const admission: Array<boolean | undefined> = [];
    const transport = createRecordingPushDeliveryTransport({
      send: async (input) => {
        admission.push(input.current?.());
        current = false;
        admission.push(input.current?.());
        return { kind: "failed", retryable: false, category: "destination-without-standing" };
      },
    });
    let reads = 0;
    const { register, service, receipts } = host({
      transport,
      schedule: (run) => scheduled.push(run),
      observeCommittedEvent: () => () => current,
      readHeldSecrets: async () => {
        if (++reads === 1) current = false;
        return { status: "ready", values: [] };
      },
    });
    register(phone);
    service.onCommittedAppend(facts.codeApproval());
    await service.flush();
    scheduled.shift()?.();
    await service.flush();
    expect(reads).toBe(1);
    expect(transport.sent).toHaveLength(0);
    current = true;
    service.onCommittedAppend(facts.codeQuestion("question-2"));
    await service.flush();
    scheduled.shift()?.();
    await service.flush();
    expect(admission).toEqual([true, false]);
    expect(receipts()).toEqual([]);
  });

  it("checks quiet hours before and after the delay, respecting the decision exception", async () => {
    let time = "21:59";
    const scheduled: Array<() => void> = [];
    const filterId = "10000000-0000-4000-8000-000000000001";
    const { service, registrations, receipts } = host({
      clock: () => new Date(`2026-10-26T${time}:59`).toISOString(),
      readThread: () => ({
        mode: "code",
        title: "Title",
        filters: [{ id: filterId, name: "View", mode: "code", projectIds: [] }],
      }),
      schedule: (run) => scheduled.push(run),
    });
    const register = (immediateDecisions: boolean) =>
      registrations.register({
        hostId,
        deviceId: phone,
        platform: "ios",
        token: "phone-token",
        now,
        preferences: allKinds,
        viewProfiles: [
          {
            filterId,
            profile: {
              completions: "immediate",
              quietHours: { start: "22:00", end: "07:00", immediateDecisions },
            },
          },
        ],
      });
    register(false);
    service.onCommittedAppend(facts.codeApproval());
    await service.flush();
    expect(scheduled).toHaveLength(1);
    time = "22:00";
    scheduled[0]?.();
    service.onCommittedAppend(facts.codeQuestion("during-quiet"));
    await service.flush();
    expect(receipts()).toEqual([]);
    expect(scheduled).toHaveLength(1);
    register(true);
    service.onCommittedAppend(facts.codeQuestion("allowed"));
    await service.flush();
    expect(scheduled).toHaveLength(2);
    scheduled[1]?.();
    await vi.waitFor(() => expect(receipts()).toMatchObject([{ kind: "waiting" }]));
  });

  it("rechecks standing and phone switches per device before spending the request budget", async () => {
    const scheduled: Array<() => void> = [];
    const rateWindows = new RemotePushRateWindows();
    const admit = vi.spyOn(rateWindows, "admit");
    let revoked = false;
    const { register, service, receipts, transport } = host({
      schedule: (run) => scheduled.push(run),
      hasStanding: (_, deviceId) => !(revoked && deviceId === tablet),
      rateWindows,
    });
    register(phone);
    register(tablet);
    service.onCommittedAppend(facts.workApproval());
    await service.flush();
    expect(scheduled).toHaveLength(2);
    register(phone, { ...allKinds, approvalNeeded: false });
    revoked = true;
    for (const run of scheduled) run();
    await service.flush();
    expect(admit).not.toHaveBeenCalled();
    expect(transport?.sent).toEqual([]);
    expect(receipts()).toEqual([]);
  });

  it.each(["grouped", "rate-limited"])(
    "does not describe a %s elapsed alert as a finished thread",
    async (reason) => {
      let at = Date.parse(now);
      const scheduled: Array<() => void> = [];
      const filterId = "10000000-0000-4000-8000-000000000001";
      const rateWindows = new RemotePushRateWindows();
      const { registrations, service, transport } = host({
        rateWindows,
        clock: () => new Date(at).toISOString(),
        turnStartedAt: () => "2026-10-26T11:30:00.000Z",
        schedule: (run) => scheduled.push(run),
        readThread: () => ({
          mode: "chat",
          title: "Private title",
          filters: [{ id: filterId, name: "Private view", mode: "chat", projectIds: [] }],
        }),
      });
      const device = { hostId, deviceId: phone };
      registrations.register({
        ...device,
        platform: "ios",
        token: "phone-token",
        now,
        preferences: allKinds,
        viewProfiles:
          reason === "grouped" ? [{ filterId, profile: { completions: "grouped" } }] : [],
      });
      if (reason === "rate-limited") {
        for (let index = 0; index < REMOTE_PUSH_RATE_LIMITS.normal.maximum; index += 1)
          rateWindows.admit(`${hostId}\0${phone}`, "completion", at);
      }
      registrations.setTaskFollow(device, folderlessThread, { kind: "elapsed", minutes: 15 }, now);
      service.checkElapsed();
      await vi.waitFor(() => expect(scheduled).toHaveLength(1));
      at += 60_001;
      scheduled[0]?.();
      await vi.waitFor(() => expect(transport?.sent).toHaveLength(1));
      expect(transport?.sent[0]?.message).toMatchObject({
        alert: { kind: "held-summary", title: "More thread updates" },
      });
    },
  );

  it("uses only a live turn's start time and claims the elapsed reminder once", async () => {
    let started: string | undefined;
    const { register, registrations, service, receipts, transport } = host({
      turnStartedAt: () => started,
    });
    register(phone);
    register(tablet);
    const device = { hostId, deviceId: phone };
    registrations.setTaskFollow(device, folderThread, { kind: "elapsed", minutes: 15 }, now);
    service.checkElapsed();
    started = "2026-10-26T11:45:01.000Z";
    service.checkElapsed();
    service.onCommittedAppend(facts.chatCompleted());
    await vi.waitFor(() => expect(receipts()).toHaveLength(2));
    expect(registrations.get(device)?.taskFollows).toHaveLength(1);
    started = "2026-10-26T11:45:00.000Z";
    service.checkElapsed();
    service.checkElapsed();
    await vi.waitFor(() => expect(receipts()).toHaveLength(3));
    expect(receipts().at(-1)).toMatchObject({ deviceId: phone, taskUpdate: "elapsed" });
    expect(transport?.sent.at(-1)?.message).toMatchObject({
      alert: { title: "Thread still running" },
    });
    expect(registrations.get(device)?.taskFollows ?? []).toEqual([]);
  });

  it("requires a fresh linked open PR with passing checks, approval and clean mergeability", async () => {
    const { register, registrations, service, receipts, transport } = host();
    register(phone);
    register(tablet);
    registrations.setTaskFollow(
      { hostId, deviceId: phone },
      checkoutThread,
      { kind: "merge-ready" },
      now,
    );
    registrations.setTaskFollow(
      { hostId, deviceId: tablet },
      checkoutThread,
      { kind: "failure" },
      now,
    );
    const row = {
      projectId: "project",
      number: 8,
      headSha: "sha",
      linkedThreads: [{ threadId: checkoutThread }],
      state: "open",
      draft: false,
      checks: "passing",
      review: "approved",
      mergeability: "mergeable",
    } as const;
    service.observePullRequests([
      { ...row, linkedThreads: [] },
      { ...row, draft: true },
      { ...row, review: "pending" },
      { ...row, mergeability: "unknown" },
      { ...row, state: "closed", checks: "failing" },
    ]);
    service.observePullRequests([{ ...row, checks: "failing" }]);
    service.observePullRequests([row]);
    service.observePullRequests([row]);
    await vi.waitFor(() => expect(receipts()).toHaveLength(2));
    expect(receipts()).toMatchObject([
      { deviceId: tablet, taskUpdate: "checks-failed" },
      { deviceId: phone, taskUpdate: "merge-ready" },
    ]);
    expect(transport?.sent[1]?.message).toMatchObject({
      alert: { title: "Pull request ready to merge" },
    });
    expect(JSON.stringify(transport?.sent.map((s) => s.message))).not.toContain("sha");

    // A rerun of the same commit can fail again after the user follows it again.
    const device = { hostId, deviceId: tablet };
    registrations.setTaskFollow(device, checkoutThread, { kind: "failure" }, now);
    service.observePullRequests([{ ...row, checks: "failing" }]);
    service.observePullRequests([{ ...row, checks: "failing" }]);
    await vi.waitFor(() => expect(receipts()).toHaveLength(3));
    expect(receipts().at(-1)).toMatchObject({ deviceId: tablet, taskUpdate: "checks-failed" });
    expect(registrations.get(device)?.taskFollows ?? []).toEqual([]);
  });

  it("delivers the normal completion when a quiet routine check fails", async () => {
    const { register, service, receipts } = host({
      holdCompletion: () => {
        throw new Error("Run history unavailable");
      },
    });
    register(phone);
    service.onCommittedAppend(facts.chatCompleted());
    await vi.waitFor(() => expect(receipts()).toMatchObject([{ kind: "completion" }]));
  });

  it("holds only the exact completion while a quiet routine is checked and releases it on refusal", async () => {
    const held: Array<() => void> = [];
    const turnId = "f0000000-0000-4000-8000-000000000012";
    const { register, service, receipts } = host({
      holdCompletion: (id, turn, deliver) => {
        if (id !== folderThread || turn !== turnId) return false;
        held.push(deliver);
        return true;
      },
    });
    register(phone);
    service.onCommittedAppend(
      committed("thread.folder.turn-updated@1", {
        kind: "turn-updated",
        threadId: folderThread,
        turnId,
        status: "completed",
      } satisfies Shape<FolderTurnUpdated>),
    );
    service.onCommittedAppend(facts.workApproval());
    service.onCommittedAppend(facts.workFailed());
    await vi.waitFor(() =>
      expect(receipts().map((row) => row.kind)).toEqual(["failure", "approval-needed"]),
    );
    expect(held).toHaveLength(1);
    held[0]?.();
    await vi.waitFor(() => expect(receipts().at(-1)?.kind).toBe("completion"));
  });

  it("limits only this phone and thread until its first match and resumes normal alerts", async () => {
    const { register, registrations, service, receipts } = host();
    register(phone);
    register(tablet);
    const device = { hostId, deviceId: phone };
    registrations.setTaskFollow(device, folderlessThread, { kind: "input" }, now);
    service.onCommittedAppend(facts.chatCompleted());
    service.onCommittedAppend(facts.workFailed());
    await vi.waitFor(() => expect(receipts()).toHaveLength(3));
    expect(receipts().filter((r) => r.threadId === folderlessThread)).toMatchObject([
      { deviceId: tablet },
    ]);
    expect(registrations.get(device)?.taskFollows).toHaveLength(1);
    service.onCommittedAppend(facts.chatHarnessApproval());
    service.onCommittedAppend(facts.chatHarnessApproval());
    service.onCommittedAppend(facts.chatCompleted("a0000000-0000-4000-8000-000000000002"));
    await vi.waitFor(() => expect(receipts()).toHaveLength(7));
    expect(registrations.get(device)?.taskFollows ?? []).toEqual([]);
    expect(
      receipts()
        .filter((r) => r.deviceId === phone)
        .map((r) => r.kind),
    ).toEqual(["failure", "completion", "approval-needed"]);
  });

  it("stops on a match even when a device setting suppresses the alert", async () => {
    const { register, registrations, service, receipts } = host();
    register(phone, { ...allKinds, completion: false });
    const device = { hostId, deviceId: phone };
    registrations.setTaskFollow(device, folderlessThread, { kind: "completion" }, now);
    service.onCommittedAppend(facts.chatCompleted());
    service.onCommittedAppend(facts.chatHarnessApproval());
    await vi.waitFor(() => expect(receipts()).toHaveLength(1));
    expect(receipts()[0]?.kind).toBe("approval-needed");
    expect(registrations.get(device)?.taskFollows ?? []).toEqual([]);
  });

  it("alerts only the following phone when a structured test run fails", async () => {
    const { register, registrations, service, transport, receipts } = host();
    register(phone);
    register(tablet);
    registrations.setTaskFollow(
      { hostId, deviceId: phone },
      checkoutThread,
      { kind: "failure" },
      now,
    );
    const result = (verdict: string) =>
      committed("thread.checkout.operation-event-recorded@1", {
        threadId: checkoutThread,
        event: {
          kind: "operation-result",
          result: {
            kind: "repository-test-state",
            state: "completed",
            verdict,
            testRunId: "test-1",
          },
        },
      });
    service.onCommittedAppend(result("inconclusive"));
    service.onCommittedAppend(result("failed"));
    service.onCommittedAppend(result("failed"));
    await vi.waitFor(() => expect(receipts()).toHaveLength(1));
    expect(receipts()[0]).toMatchObject({
      deviceId: phone,
      kind: "failure",
      taskUpdate: "tests-failed",
    });
    expect(transport?.sent[0]?.message).toMatchObject({
      alert: { title: "Tests failed", threadId: checkoutThread },
    });
  });

  it("notifies a paired phone of every kind in Chat, Work, and Code with checked v2 alerts and no titles by default", async () => {
    const { register, service, transport, receipts, connection } = host();
    register(phone);
    for (const fact of [
      facts.chatCompleted(),
      facts.chatHarnessApproval(),
      facts.workFailed(),
      facts.workApproval(),
      facts.codeWaiting(),
    ]) {
      service.onCommittedAppend(fact);
    }
    await vi.waitFor(() => expect(receipts()).toHaveLength(5));

    const alerts = (transport?.sent ?? []).map((send) => {
      expect(send.message.type).toBe("alert");
      if (send.message.type !== "alert") throw new Error("expected alert");
      return send.message.alert;
    });
    expect(alerts.map(({ kind, mode, threadId }) => ({ kind, mode, threadId }))).toEqual([
      { kind: "completion", mode: "chat", threadId: folderlessThread },
      { kind: "failure", mode: "work", threadId: folderThread },
      { kind: "waiting", mode: "code", threadId: checkoutThread },
      { kind: "approval-needed", mode: "chat", threadId: folderlessThread },
      { kind: "approval-needed", mode: "work", threadId: folderThread },
    ]);
    for (const alert of alerts) {
      expect(alert.version).toBe(2);
      expect(alert.hostId).toBe(hostId);
      expect(alert.body).toBe("On Studio Mac");
      expect(alert.title).not.toContain(":");
    }
    expect(JSON.stringify(alerts)).not.toContain("Acme");
    expect(JSON.stringify(alerts)).not.toContain("Finance");

    const written = connection
      .prepare("SELECT DISTINCT stream FROM event_journal ORDER BY stream")
      .all() as ReadonlyArray<{ readonly stream: string }>;
    expect(written.map((row) => row.stream)).toEqual([
      "remote-push-delivery",
      "remote-push-registration",
    ]);
  });

  it("drops planted secrets in thread title, project name, active/remembered secrets, and fails closed when keyring is unreadable", async () => {
    const activeThreadSecret = "custom-active-thread-secret-7731";
    const rememberedSecret = "custom-remembered-secret-8842";
    const prevTitle = titles[checkoutThread];
    const prevProject = projects[checkoutThread];
    try {
      titles[checkoutThread] = `Deploy ${activeThreadSecret} to prod`;
      projects[checkoutThread] = `Repo ${rememberedSecret}`;
      const withSecrets = host({
        readHeldSecrets: async () => ({
          status: "ready",
          values: [activeThreadSecret, rememberedSecret],
        }),
      });
      withSecrets.register(phone, { ...allKinds, threadTitles: true });
      withSecrets.service.onCommittedAppend(facts.codeApproval());
      await vi.waitFor(() => expect(withSecrets.receipts()).toHaveLength(1));

      const sent = withSecrets.transport?.sent[0]?.message;
      expect(sent?.type).toBe("alert");
      if (sent?.type === "alert") {
        expect(sent.alert.title).toBe("Approval needed");
        expect(sent.alert.body).toBe("On Studio Mac");
        expect(JSON.stringify(sent)).not.toContain(activeThreadSecret);
        expect(JSON.stringify(sent)).not.toContain(rememberedSecret);
      }

      // Unreadable keyring fails closed to generic placeholder even for clean titles.
      titles[checkoutThread] = "Ship release";
      projects[checkoutThread] = "Octant";
      const locked = host({
        readHeldSecrets: async () => ({ status: "unavailable" }),
      });
      locked.register(phone, { ...allKinds, threadTitles: true });
      locked.service.onCommittedAppend(facts.codeApproval("e2000000-0000-4000-8000-000000000009"));
      await vi.waitFor(() => expect(locked.receipts()).toHaveLength(1));

      const lockedSent = locked.transport?.sent[0]?.message;
      expect(lockedSent?.type).toBe("alert");
      if (lockedSent?.type === "alert") {
        expect(lockedSent.alert.title).toBe("Octant");
        expect(lockedSent.alert.body).toBe("A paired computer has an update");
        expect(JSON.stringify(lockedSent)).not.toContain("Ship release");
        expect(JSON.stringify(lockedSent)).not.toContain("Studio Mac");
      }
    } finally {
      titles[checkoutThread] = prevTitle ?? "Fix the release build";
      projects[checkoutThread] = prevProject;
    }
  });

  it("sends one notification per thread, kind, and run, even across a restart", async () => {
    const first = host();
    first.register(phone);
    first.service.onCommittedAppend(facts.chatCompleted());
    first.service.onCommittedAppend(facts.chatCompleted());
    first.service.onCommittedAppend(facts.codeWaiting());
    first.service.onCommittedAppend(facts.codeApproval());
    await vi.waitFor(() => expect(first.receipts()).toHaveLength(3));

    const restarted = new ThreadNotificationDeliveryService(first.options);
    restarted.onCommittedAppend(facts.chatCompleted());
    restarted.onCommittedAppend(facts.chatCompleted("a0000000-0000-4000-8000-000000000002"));
    await vi.waitFor(() => expect(first.receipts()).toHaveLength(4));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(first.receipts()).toHaveLength(4);
    expect(first.transport?.sent).toHaveLength(4);
  });

  it("sends nothing for the finished turns a Work fork copies from its source", async () => {
    const fixture = host();
    fixture.register(phone);
    fixture.service.onCommittedAppend(facts.workCarried());
    fixture.service.onCommittedAppend(facts.workFailed());
    await vi.waitFor(() => expect(fixture.receipts()).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fixture.receipts()).toHaveLength(1);
  });

  it("notifies each approval and question a checkout turn asks, and waiting asks held outside the journal", async () => {
    const { register, service, transport, receipts } = host();
    register(phone);
    service.onCommittedAppend(facts.codeApproval());
    service.onCommittedAppend(facts.codeApproval("e2000000-0000-4000-8000-000000000002"));
    service.onCommittedAppend(facts.codeQuestion("provider-question-1"));
    service.onCommittedAppend(facts.codeQuestion("provider-question-2"));
    service.onCommittedAppend(facts.codeApproval());
    const ask = { threadId: folderThread, askId: "f1000000-0000-4000-8000-000000000001" };
    service.notifyWaitingAsk(ask, () => true);
    service.notifyWaitingAsk(ask, () => true);
    await vi.waitFor(() => expect(receipts()).toHaveLength(5));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(transport?.sent).toHaveLength(5);
  });

  it("holds back a device's notifications past the rate limit and journals each one it held", async () => {
    const { register, service, transport, receipts } = host();
    register(phone);
    const sent = REMOTE_PUSH_RATE_LIMITS.normal.maximum + 2;
    for (let index = 0; index < sent; index += 1) {
      service.onCommittedAppend(
        facts.chatCompleted(`a0000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`),
      );
    }
    await vi.waitFor(() => expect(receipts()).toHaveLength(sent));
    expect(transport?.sent).toHaveLength(REMOTE_PUSH_RATE_LIMITS.normal.maximum);
    expect(receipts().map((receipt) => receipt.outcome)).toEqual([
      ...Array.from({ length: REMOTE_PUSH_RATE_LIMITS.normal.maximum }, () => "delivered"),
      "rate-limited",
      "rate-limited",
    ]);
  });

  it("still sends an approval after six completions went out in the same minute", async () => {
    const { register, service, transport, receipts } = host();
    register(phone);
    const completions = REMOTE_PUSH_RATE_LIMITS.normal.maximum + 1;
    for (let index = 0; index < completions; index += 1) {
      service.onCommittedAppend(
        facts.chatCompleted(`a0000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`),
      );
    }
    service.onCommittedAppend(facts.codeApproval());
    await vi.waitFor(() => expect(receipts()).toHaveLength(completions + 1));
    expect(
      receipts()
        .map((receipt) => [receipt.kind, receipt.outcome])
        .at(-1),
    ).toEqual(["approval-needed", "delivered"]);
    expect(transport?.sent).toHaveLength(REMOTE_PUSH_RATE_LIMITS.normal.maximum + 1);
  });

  it("groups matching completions once per phone, preserves decisions and rechecks the view at send time", async () => {
    let at = Date.parse(now);
    const scheduled: Array<{ readonly run: () => void; readonly delayMs: number }> = [];
    const filterId = "10000000-0000-4000-8000-000000000001";
    const filters = [{ id: filterId, name: "Private view", mode: "chat", projectIds: [] }] as const;
    let visible = true;
    const { registrations, register, service, transport } = host({
      clock: () => new Date(at).toISOString(),
      schedule: (run, delayMs) => (delayMs === 3_000 ? run() : scheduled.push({ run, delayMs })),
      readThread: (id) =>
        visible && id === folderlessThread
          ? { mode: "chat", title: "Private title", filters }
          : undefined,
    });
    registrations.register({
      hostId,
      deviceId: phone,
      platform: "ios",
      token: "phone-token",
      now,
      preferences: { ...allKinds, threadTitles: true },
      viewProfiles: [{ filterId, profile: { completions: "grouped" } }],
    });
    register(tablet, { ...allKinds, approvalNeeded: false });
    service.onCommittedAppend(facts.chatCompleted());
    service.onCommittedAppend(facts.chatCompleted());
    service.onCommittedAppend(facts.chatCompleted("second"));
    service.onCommittedAppend(facts.chatHarnessApproval());
    await vi.waitFor(() =>
      expect(transport?.sent.at(-1)?.message).toMatchObject({ alert: { kind: "approval-needed" } }),
    );
    expect(transport?.sent.map((send) => send.destination.deviceId)).toEqual([
      tablet,
      tablet,
      phone,
    ]);
    expect(scheduled.map((task) => task.delayMs)).toEqual([60_000]);
    at += 60_000;
    scheduled[0]?.run();
    await vi.waitFor(() => expect(transport?.sent).toHaveLength(4));
    const summary = transport?.sent.at(-1)?.message;
    expect(summary).toMatchObject({
      alert: { kind: "held-summary", body: "2 more · On Studio Mac" },
    });
    expect(JSON.stringify(summary)).not.toMatch(/Private|filterId|threadId|profile/);
    service.onCommittedAppend(facts.chatCompleted("second"));
    service.onCommittedAppend(facts.chatCompleted("third"));
    await vi.waitFor(() => expect(transport?.sent).toHaveLength(5));
    visible = false;
    at += 60_000;
    scheduled[1]?.run();
    service.notifyDeviceJoined({ alertId: "done", deviceName: "Phone", joined: "host" });
    await vi.waitFor(() =>
      expect(transport?.sent.at(-1)?.message).toMatchObject({ alert: { kind: "device-joined" } }),
    );
    expect(transport?.sent).toHaveLength(7);
  });

  it("sends the completions it held back as one More threads finished summary with their count once the minute passes", async () => {
    let at = Date.parse(now);
    const scheduled: Array<{ readonly run: () => void; readonly delayMs: number }> = [];
    let standing = true;
    const admission: Array<boolean | undefined> = [];
    const transport = createRecordingPushDeliveryTransport({
      send: async ({ current, message }) => {
        if (message.type === "alert" && message.alert.kind === "held-summary") {
          admission.push(current?.());
          standing = false;
          admission.push(current?.());
        }
        return { kind: "delivered" };
      },
    });
    const { register, service, connection } = host({
      transport,
      hasStanding: () => standing,
      clock: () => new Date(at).toISOString(),
      schedule: (run, delayMs) => scheduled.push({ run, delayMs }),
    });
    register(phone);
    const total = REMOTE_PUSH_RATE_LIMITS.normal.maximum + 3;
    for (let index = 0; index < total; index += 1) {
      service.onCommittedAppend(
        facts.chatCompleted(`a0000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`),
      );
    }
    await vi.waitFor(() => expect(scheduled).toHaveLength(1));
    expect(transport?.sent).toHaveLength(REMOTE_PUSH_RATE_LIMITS.normal.maximum);

    at += scheduled[0]?.delayMs ?? 0;
    scheduled[0]?.run();
    await vi.waitFor(() =>
      expect(transport?.sent).toHaveLength(REMOTE_PUSH_RATE_LIMITS.normal.maximum + 1),
    );
    expect(transport?.sent.at(-1)?.message).toMatchObject({
      type: "alert",
      alert: {
        kind: "held-summary",
        title: "More threads finished",
        body: "3 more · On Studio Mac",
      },
    });
    expect(admission).toEqual([true, false]);
    const summaryReceipts = (
      connection
        .prepare(
          "SELECT payload_json FROM event_journal WHERE event_name = 'remote.push-summary-delivery-recorded@1'",
        )
        .all() as ReadonlyArray<{ readonly payload_json: string }>
    ).map((row) => JSON.parse(row.payload_json) as Record<string, unknown>);
    expect(summaryReceipts).toMatchObject([
      { deviceId: phone, heldCount: 3, outcome: "delivered" },
    ]);
    expect(scheduled).toHaveLength(1);
  });

  it("spends one window per device on thread and automation alerts together", async () => {
    const rateWindows = new RemotePushRateWindows();
    const { register, service, transport, receipts } = host({ rateWindows });
    register(phone);
    // Automation alerts spend the same window the thread alerts do.
    for (let index = 0; index < REMOTE_PUSH_RATE_LIMITS.normal.maximum; index += 1) {
      rateWindows.admit(`${hostId}\0${phone}`, "completion", Date.parse(now));
    }
    service.onCommittedAppend(facts.chatCompleted());
    await vi.waitFor(() => expect(receipts()).toHaveLength(1));
    expect(receipts()[0]?.outcome).toBe("rate-limited");
    expect(transport?.sent).toHaveLength(0);
  });

  it("sends each phone only the kinds it asked for, and thread/project names only to a phone that opted in", async () => {
    const { register, service, transport, receipts } = host();
    register(phone, { ...allKinds, completion: false });
    register(tablet, { ...allKinds, threadTitles: true });
    service.onCommittedAppend(facts.chatCompleted());
    service.onCommittedAppend(facts.workFailed());
    await vi.waitFor(() => expect(receipts()).toHaveLength(3));

    const byDevice = (transport?.sent ?? []).map((send) => {
      if (send.message.type !== "alert") throw new Error("expected alert");
      return [
        send.destination.deviceId,
        send.message.alert.kind,
        send.message.alert.title,
        send.message.alert.body,
      ];
    });
    expect(byDevice).toEqual([
      [tablet, "completion", "Thread completed: Acme renewal draft", "On Studio Mac"],
      [phone, "failure", "Thread failed", "On Studio Mac"],
      [tablet, "failure", "Thread failed: Quarterly plan", "Finance · On Studio Mac"],
    ]);
  });

  it("withdraws a pending alert when title sharing ends and keeps a replacement token on a late rejection", async () => {
    const admission: Array<boolean | undefined> = [];
    const owner = host({
      transport: createRecordingPushDeliveryTransport({
        send: async ({ current }) => {
          admission.push(current?.());
          owner.register(phone, allKinds);
          admission.push(current?.());
          owner.registrations.register({
            hostId,
            deviceId: phone,
            platform: "ios",
            token: "replacement",
            preferences: allKinds,
            now,
          });
          return { kind: "destination-gone" };
        },
      }),
    });
    owner.register(phone, { ...allKinds, threadTitles: true });
    owner.service.onCommittedAppend(facts.chatCompleted());
    await vi.waitFor(() => expect(owner.receipts()).toHaveLength(1));
    expect(admission).toEqual([true, false]);
    expect(owner.registrations.get({ hostId, deviceId: phone })?.token).toBe("replacement");
  });

  it("sends nothing for unreadable threads, devices without standing, or while delivery is unavailable, and clears gone destinations", async () => {
    const unreadable = host({ readThread: () => undefined });
    unreadable.register(phone);
    unreadable.service.onCommittedAppend(facts.chatCompleted());

    const revoked = host({ hasStanding: (_hostId, deviceId) => deviceId !== phone });
    revoked.register(phone);
    revoked.register(tablet);
    revoked.service.onCommittedAppend(facts.chatCompleted());

    const unavailable = host({
      transport: createRecordingPushDeliveryTransport({ providerDelivery: "unavailable" }),
    });
    unavailable.register(phone);
    unavailable.service.onCommittedAppend(facts.chatCompleted());

    const gone: PushDeliverySendResult = { kind: "destination-gone" };
    const goneHost = host({
      transport: createRecordingPushDeliveryTransport({ send: async () => gone }),
    });
    goneHost.register(phone);
    goneHost.service.onCommittedAppend(facts.workFailed());

    await vi.waitFor(() => expect(revoked.receipts()).toHaveLength(1));
    await vi.waitFor(() => expect(goneHost.receipts()).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(unreadable.transport?.sent).toHaveLength(0);
    expect(revoked.transport?.sent.map((send) => send.destination.deviceId)).toEqual([tablet]);
    expect(unavailable.receipts()).toEqual([]);
    expect(goneHost.registrations.get({ hostId, deviceId: phone })).toBeUndefined();
  });

  it("keeps tokens, collapse keys, and display text out of the journal, the store, and logs", async () => {
    const consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((method) =>
      vi.spyOn(console, method),
    );
    const captured: string[] = [];
    for (const spy of consoleSpies) {
      spy.mockImplementation((...args: unknown[]) => {
        captured.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
      });
    }
    try {
      const failing = createRecordingPushDeliveryTransport({
        send: async () => {
          throw new Error("delivery path exploded");
        },
      });
      const { register, service, receipts, registrations, dataDirectory } = host({
        transport: failing,
        onError: (message) => console.error(message),
      });
      register(phone, { ...allKinds, threadTitles: true });
      register(tablet, { ...allKinds, threadTitles: true });
      titles[checkoutThread] = "TITLECANARY customer outage";
      service.onCommittedAppend(facts.codeApproval());
      await vi.waitFor(() => expect(receipts()).toHaveLength(2));
      expect(receipts().map((receipt) => receipt.outcome)).toEqual(["failed", "failed"]);

      const secrets = [
        { name: "thread title", value: "TITLECANARY" },
        ...([phone, tablet] as const).flatMap((deviceId) => {
          const record = registrations.get({ hostId, deviceId });
          return [
            { name: "collapse key", value: record?.collapseKey ?? "missing" },
            { name: "token", value: record?.token ?? "missing" },
          ];
        }),
      ];

      const registrationFile = join(dataDirectory, PUSH_REGISTRATIONS_FILE);
      const leaks: string[] = [];
      const scan = (directory: string): void => {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
          const path = join(directory, entry.name);
          if (entry.isDirectory()) {
            scan(path);
            continue;
          }
          if (path === registrationFile) continue;
          const text = readFileSync(path).toString("latin1");
          for (const secret of secrets) {
            if (text.includes(secret.value)) leaks.push(`${entry.name} holds the ${secret.name}`);
          }
        }
      };
      scan(dataDirectory);
      const logs = captured.join("\n");
      for (const secret of secrets) {
        if (logs.includes(secret.value)) leaks.push(`a log line holds the ${secret.name}`);
      }
      expect(leaks).toEqual([]);
    } finally {
      titles[checkoutThread] = "Fix the release build";
      for (const spy of consoleSpies) spy.mockRestore();
    }
  });
});

describe("new-device notifications", () => {
  const alertId = "77777777-7777-4777-8777-777777777777";

  it("tells every standing phone once when a new device joins, without privateAddress or alertId in the push payload", async () => {
    const { register, service, transport, joinedReceipts, receipts } = host();
    register(phone);
    register(tablet);
    service.notifyDeviceJoined({
      alertId,
      deviceName: "Ada's laptop",
      joined: "host",
    });
    service.notifyDeviceJoined({
      alertId,
      deviceName: "Ada's laptop",
      joined: "host",
    });
    await vi.waitFor(() => expect(joinedReceipts()).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 20));

    const sent = transport?.sent.find((entry) => entry.destination.deviceId === phone)?.message;
    expect(sent).toMatchObject({
      type: "alert",
      alert: {
        version: 2,
        kind: "device-joined",
        hostId,
        title: "New device: Ada's laptop",
        body: "Paired with Studio Mac",
        urgency: "high",
      },
    });
    expect(JSON.stringify(sent)).not.toContain("alertId");
    expect(JSON.stringify(sent)).not.toContain("privateAddress");
    expect(receipts()).toEqual([]);
  });

  it("tells neither the new device itself nor a phone that turned new devices off", async () => {
    const { register, service, transport, joinedReceipts } = host();
    register(phone, { ...allKinds, newDevices: false });
    register(tablet);
    service.notifyDeviceJoined({
      alertId,
      deviceName: "Ada's laptop",
      joined: "host",
      newDeviceId: tablet,
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(transport?.sent).toHaveLength(0);
    expect(joinedReceipts()).toEqual([]);
  });
});

describe("test notifications", () => {
  it("withdraws a pending test and keeps a new registration on a late rejection", async () => {
    const admitted: Array<boolean | undefined> = [];
    const owner = host({
      transport: createRecordingPushDeliveryTransport({
        send: async ({ current }) => {
          admitted.push(current?.());
          owner.registrations.register({
            hostId,
            deviceId: phone,
            platform: "ios",
            token: "replacement",
            preferences: allKinds,
            now,
          });
          admitted.push(current?.());
          return { kind: "destination-gone" };
        },
      }),
    });
    owner.register(phone);
    await owner.service.sendTest({ deviceId: phone });
    expect(admitted).toEqual([true, false]);
    expect(owner.registrations.get({ hostId, deviceId: phone })?.token).toBe("replacement");
  });

  it("cancels a test if device access ends during the content check", async () => {
    let standing = true;
    const owner = host({
      hasStanding: () => standing,
      readHeldSecrets: async () => {
        standing = false;
        return { status: "ready", values: [] };
      },
    });
    owner.register(phone);
    expect(await owner.service.sendTest({ deviceId: phone })).toEqual({
      outcome: "destination-gone",
    });
    expect(owner.transport?.sent).toHaveLength(0);
  });

  it("reaches only the asking device's own registration, carries only the word and the computer name, and is journaled apart from thread receipts", async () => {
    const { register, service, transport, receipts, connection } = host();
    register(phone);
    register(tablet);
    const result = await service.sendTest({ deviceId: phone });
    expect(result).toEqual({ outcome: "delivered" });
    expect(transport?.sent).toHaveLength(1);
    expect(transport?.sent[0]?.destination.deviceId).toBe(phone);
    expect(transport?.sent[0]?.message).toMatchObject({
      type: "alert",
      alert: { kind: "test", title: "Test notification", body: "On Studio Mac" },
    });
    const journaled = connection
      .prepare(
        "SELECT payload_json FROM event_journal WHERE event_name = 'remote.push-test-delivery-recorded@1'",
      )
      .all() as ReadonlyArray<{ readonly payload_json: string }>;
    expect(journaled.map((row) => JSON.parse(row.payload_json))).toEqual([
      { hostId, deviceId: phone, outcome: "delivered", recordedAt: now },
    ]);
    expect(receipts()).toEqual([]);
  });

  it("answers why a test failed and turns a second one within thirty seconds away", async () => {
    const failing = createRecordingPushDeliveryTransport({
      send: async () => ({
        kind: "failed",
        retryable: true,
        category: "apns-wrong-environment",
      }),
    });
    const { register, service } = host({ transport: failing });
    register(phone);
    expect(await service.sendTest({ deviceId: phone })).toEqual({
      outcome: "failed",
      failureCategory: "apns-wrong-environment",
    });
    expect(await service.sendTest({ deviceId: phone })).toEqual({ outcome: "rate-limited" });
    expect(failing.sent).toHaveLength(1);
  });

  it("shares the device's twelve-a-minute window, so a full minute turns a test away without sending", async () => {
    const rateWindows = new RemotePushRateWindows();
    const { register, service, transport } = host({ rateWindows });
    register(phone);
    const at = Date.parse(now);
    for (let sent = 0; sent < 6; sent += 1) {
      rateWindows.admit(`${hostId}\0${phone}`, "approval-needed", at);
      rateWindows.admit(`${hostId}\0${phone}`, "completion", at);
    }
    expect(await service.sendTest({ deviceId: phone })).toEqual({ outcome: "rate-limited" });
    expect(transport?.sent).toHaveLength(0);
  });

  it("counts a test in the device's window so thread alerts cannot push it past twelve", async () => {
    const rateWindows = new RemotePushRateWindows();
    const { register, service } = host({ rateWindows });
    register(phone);
    await service.sendTest({ deviceId: phone });
    const key = `${hostId}\0${phone}`;
    const at = Date.parse(now);
    for (let sent = 0; sent < 6; sent += 1) rateWindows.admit(key, "approval-needed", at);
    expect(rateWindows.wouldAdmit(key, "completion", at)).toBe(true);
    for (let sent = 0; sent < 5; sent += 1) rateWindows.admit(key, "completion", at);
    expect(rateWindows.wouldAdmit(key, "completion", at)).toBe(false);
  });

  it("answers that nothing was sent when the device has no registration", async () => {
    const { service, transport } = host();
    expect(await service.sendTest({ deviceId: phone })).toEqual({ outcome: "destination-gone" });
    expect(transport?.sent).toHaveLength(0);
  });
});
