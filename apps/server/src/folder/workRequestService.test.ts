import { APPROVAL_POSTURE_CHANGED_MESSAGE } from "@octant/domain";
import { HubMemberId } from "@octant/contracts";
import { WorkRequestRuntime } from "./workRequestRuntime";
import { providerApprovalCall } from "../providers/providerApprovalCall";
import { Effect } from "effect";
import { type WorkRequest, decodeProviderRuntimeEvent } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { Schema } from "effect";
import {
  AggregateVersion,
  decodeWorkRequestId,
  decodeThreadId,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderSessionId,
  type WorkRequestFrame,
  type WorkRequestId,
} from "@octant/contracts";

const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
import { EventActor } from "@octant/contracts/events";
import { WorkRequestProjection } from "./workRequestProjection";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite } from "../persistence/sqlitePort";
import { WorkRequestEventStore } from "./workRequestEventStore";
import {
  WorkRequestService,
  type WorkApprovalNotDeliverable,
  type WorkApprovalReasonDelivered,
  type WorkApprovalKeptForSession,
  type WorkRequestDeclineReasonPort,
  type WorkRequestLevelChangePort,
  type WorkRequestProjectPort,
} from "./workRequestService";

const ids = {
  request: decodeWorkRequestId("11111111-1111-4111-8111-111111111111"),
  project: decodeProjectId("22222222-2222-4222-8222-222222222222"),
  thread: decodeThreadId("33333333-3333-4333-8333-333333333333"),
  provider: decodeProviderInstanceId("44444444-4444-4444-8444-444444444444"),
  session: decodeProviderSessionId("77777777-7777-4777-8777-777777777777"),
  otherProvider: decodeProviderInstanceId("88888888-8888-4888-8888-888888888888"),
  actor: "55555555-5555-4555-8555-555555555555",
} as const;

const actor = Schema.decodeUnknownSync(EventActor)({ kind: "local-user", actorId: ids.actor });
const systemActor = Schema.decodeUnknownSync(EventActor)({ kind: "system", actorId: ids.actor });
const clockNow = "2026-08-10T08:00:00.000Z";
const clockLater = "2026-08-10T08:05:00.000Z";

const approvalDetail = {
  kind: "approval",
  action: "run-terminal-command",
  description: "Run `bun install`.",
} as const;

interface TestHarness {
  service: WorkRequestService;
  projection: WorkRequestProjection;
  clock: { ticks: number; now: () => string };
}

function createService(
  options: {
    projects?: WorkRequestProjectPort;
    actorOverride?: typeof EventActor.Type;
    providerSessions?: Partial<{
      answerApproval: (input: {
        readonly sessionId: string;
        readonly requestId: string;
        readonly approved: boolean;
        readonly reason?: string;
        readonly keepForSession?: true;
      }) => Promise<
        void | WorkApprovalNotDeliverable | WorkApprovalReasonDelivered | WorkApprovalKeptForSession
      >;
      answerUserInput: (input: {
        readonly sessionId: string;
        readonly requestId: string;
        readonly answer: string;
      }) => Promise<void>;
      cancel: (input: {
        readonly sessionId: string;
        readonly requestId: string;
        readonly kind: "approval" | "user-input";
      }) => Promise<void>;
      changeLevelInPlace: (input: {
        readonly sessionId: string;
      }) => Promise<{ readonly status: "applied" | "refused" | "failed" }>;
    }>;
    levelChanges?: WorkRequestLevelChangePort;
    declineReasons?: WorkRequestDeclineReasonPort;
    answeredElsewhere?: (threadId: string) => void;
    eventStore?: {
      append(input: {
        readonly requestId: WorkRequestId;
        readonly expectedVersion: number;
        readonly frame: WorkRequestFrame;
        readonly occurredAt: string;
        readonly actor: typeof EventActor.Type;
      }): WorkRequestFrame;
      replayAll(): { readonly status: "ok"; readonly frames: ReadonlyArray<WorkRequestFrame> };
    };
  } = {},
): TestHarness {
  const projection = new WorkRequestProjection();
  const clock = { ticks: 0, now: () => (clock.ticks++ === 0 ? clockNow : clockLater) };
  const projects: WorkRequestProjectPort = options.projects ?? {
    projectType: (id) => (id === ids.project ? "work" : "unknown"),
    isActiveFolderProject: (id) => id === ids.project,
    workCanonicalRoot: () => "/work",
    threadProjectId: () => ids.project,
    threadProviderInstanceId: () => ids.provider,
    threadApprovalPosture: () => "ask-first",
  };
  let sequence = 0;
  const frames = new Map<WorkRequestId, Array<WorkRequestFrame>>();
  const defaultEventStore = {
    append(input: {
      requestId: WorkRequestId;
      expectedVersion: number;
      frame: WorkRequestFrame;
      occurredAt: string;
    }) {
      const existing = frames.get(input.requestId) ?? [];
      if (existing.length !== input.expectedVersion) {
        throw new Error("optimistic concurrency conflict");
      }
      sequence += 1;
      frames.set(input.requestId, [...existing, input.frame]);
      return input.frame;
    },
    replayAll() {
      return {
        status: "ok" as const,
        frames: [...frames.values()].flat(),
      };
    },
  };
  const eventStore = options.eventStore ?? defaultEventStore;
  void sequence;
  const service = new WorkRequestService({
    projects,
    projection,
    eventStore,
    actor: options.actorOverride ?? actor,
    clock: clock.now,
    ...(options.providerSessions === undefined
      ? {}
      : { providerSessions: options.providerSessions }),
    ...(options.levelChanges === undefined ? {} : { levelChanges: options.levelChanges }),
    ...(options.declineReasons === undefined ? {} : { declineReasons: options.declineReasons }),
    ...(options.answeredElsewhere === undefined
      ? {}
      : { answeredElsewhere: options.answeredElsewhere }),
  } as never);
  return { service, projection, clock };
}

describe("WorkRequestService.record", () => {
  it("records a new pending approval request", () => {
    const { service } = createService();
    const result = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.request.status).toBe("pending");
    expect(result.request.version).toBe(1);
  });

  it("settles with the journal's own ask and settle stamps for the wait a caller bills", async () => {
    const { service } = createService();
    const recorded = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    expect(recorded.status).toBe("ok");
    if (recorded.status !== "ok") return;
    const heard: Array<{
      readonly person: boolean;
      readonly requestedAt?: string;
      readonly settledAt?: string;
    }> = [];
    service.onSettled(
      { providerSessionId: ids.session, providerCallbackId: "provider-req-1" },
      (settled) => heard.push(settled ?? { person: false }),
    );
    await service.resolve({
      kind: "resolve-work-request",
      requestId: recorded.request.requestId,
      expectedVersion: recorded.request.version,
      resolution: { kind: "approval", approved: true },
    });
    expect(heard).toEqual([{ person: true, requestedAt: clockNow, settledAt: clockLater }]);
    // A listener arriving after the settle reads the same recorded pair.
    const late: typeof heard = [];
    service.onSettled(
      { providerSessionId: ids.session, providerCallbackId: "provider-req-1" },
      (settled) => late.push(settled ?? { person: false }),
    );
    expect(late).toEqual([{ person: true, requestedAt: clockNow, settledAt: clockLater }]);
  });

  it("settles listeners by provider session and callback identity", async () => {
    const { service } = createService();
    let settled = false;
    const removeListener = service.onSettled(
      { providerSessionId: ids.session, providerCallbackId: "call_1" },
      () => {
        settled = true;
      },
    );
    expect(() =>
      service.onSettled(
        { providerSessionId: ids.session, providerCallbackId: "unknown" },
        () => undefined,
      ),
    ).not.toThrow();

    const recorded = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "call_1",
      detail: approvalDetail,
    });
    if (recorded.status !== "ok") throw new Error("setup failed");

    await service.resolve({
      kind: "resolve-work-request",
      requestId: recorded.request.requestId,
      expectedVersion: recorded.request.version,
      resolution: { kind: "approval", approved: true },
    });

    expect(settled).toBe(true);
    removeListener();
  });

  it("tells a listener registering after the answer that a person settled, at the recorded instant", async () => {
    const { service } = createService();
    const recorded = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "call_quick",
      detail: approvalDetail,
    });
    if (recorded.status !== "ok") throw new Error("setup failed");

    // The person answers before the turn's settle listener ever registers —
    // the common race between the provider event and the journal's request.
    await service.resolve({
      kind: "resolve-work-request",
      requestId: recorded.request.requestId,
      expectedVersion: recorded.request.version,
      resolution: { kind: "approval", approved: true },
    });

    const heard: Array<{ readonly person?: boolean; readonly settledAt?: string }> = [];
    service.onSettled(
      { providerSessionId: ids.session, providerCallbackId: "call_quick" },
      (settled) => {
        heard.push(settled ?? {});
      },
    );
    expect(heard).toEqual([{ person: true, requestedAt: clockNow, settledAt: clockLater }]);
  });

  it("tells a listener that an expired ask ended person-facing wait at its recorded expiry", () => {
    const { service } = createService();
    const recorded = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "call_expiring",
      detail: approvalDetail,
    });
    if (recorded.status !== "ok") throw new Error("setup failed");

    const expired = service.expire(recorded.request.requestId);
    expect(expired.status).toBe("ok");

    const heard: Array<{ readonly person?: boolean; readonly settledAt?: string }> = [];
    service.onSettled(
      { providerSessionId: ids.session, providerCallbackId: "call_expiring" },
      (settled) => {
        heard.push(settled ?? {});
      },
    );
    // The ask stood person-facing until it ran out: the wait is billed, and
    // it ends where the journal says it ended, not when the listener asked.
    expect(heard).toEqual([{ person: true, requestedAt: clockNow, settledAt: clockLater }]);
  });

  it("tells a listener already waiting that an expiry is still person-facing wait", () => {
    const { service } = createService();
    const recorded = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "call_expiring_live",
      detail: approvalDetail,
    });
    if (recorded.status !== "ok") throw new Error("setup failed");

    const heard: Array<{ readonly person?: boolean; readonly settledAt?: string }> = [];
    service.onSettled(
      { providerSessionId: ids.session, providerCallbackId: "call_expiring_live" },
      (settled) => {
        heard.push(settled ?? {});
      },
    );
    service.expire(recorded.request.requestId);
    expect(heard).toEqual([{ person: true, requestedAt: clockNow, settledAt: clockLater }]);
  });

  it("does not bill an automated reviewer's answer as person-facing wait", async () => {
    const { service } = createService();
    const recorded = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "call_reviewed",
      detail: approvalDetail,
    });
    if (recorded.status !== "ok") throw new Error("setup failed");

    const heard: Array<{ readonly person?: boolean; readonly settledAt?: string }> = [];
    service.onSettled(
      { providerSessionId: ids.session, providerCallbackId: "call_reviewed" },
      (settled) => {
        heard.push(settled ?? {});
      },
    );
    const agent = Schema.decodeUnknownSync(EventActor)({
      kind: "agent",
      actorId: ids.actor,
      providerInstanceId: ids.provider,
      threadId: String(ids.thread),
    });
    await service.resolve(
      {
        kind: "resolve-work-request",
        requestId: recorded.request.requestId,
        expectedVersion: recorded.request.version,
        resolution: { kind: "approval", approved: false },
      },
      undefined,
      agent,
    );

    expect(heard).toEqual([{ person: false, requestedAt: clockNow, settledAt: clockLater }]);
  });

  it("keeps a credential-bearing provider callback private while delivering it exactly", async () => {
    const delivered: Array<string> = [];
    const { service, projection } = createService({
      providerSessions: {
        answerApproval: async (input) => {
          delivered.push(input.requestId);
        },
      },
    });
    const providerCallbackId = "postgres://alice:secret@host/request";
    const result = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId,
      detail: approvalDetail,
    });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.request.providerRequestId).toBe(String(ids.request));
    expect(JSON.stringify(result.request)).not.toContain(providerCallbackId);
    expect(projection.lookup(result.request.requestId)?.providerCallbackId).toBe(
      providerCallbackId,
    );

    await service.resolve({
      kind: "resolve-work-request",
      requestId: result.request.requestId,
      expectedVersion: result.request.version,
      resolution: { kind: "approval", approved: true },
    });
    expect(delivered).toEqual([providerCallbackId]);
  });

  it("is idempotent for a redelivered providerRequestId on the same thread", () => {
    const { service } = createService();
    const first = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    const second = service.record({
      requestId: decodeWorkRequestId("66666666-6666-4666-8666-666666666666"),
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");
    if (first.status !== "ok" || second.status !== "ok") return;
    expect(second.request.requestId).toBe(first.request.requestId);
  });

  it("does not collapse a reused provider request id from a new provider session", () => {
    const { service } = createService();
    const first = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    const second = service.record({
      requestId: decodeWorkRequestId("66666666-6666-4666-8666-666666666666"),
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: decodeProviderSessionId("77777777-7777-4777-8777-777777777778"),
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");
    if (first.status !== "ok" || second.status !== "ok") return;
    expect(second.request.requestId).not.toBe(first.request.requestId);
  });

  it("fails closed for a non-Work Project", () => {
    const { service } = createService({
      projects: {
        projectType: () => "chat",
        isActiveFolderProject: () => true,
        workCanonicalRoot: () => "/work",
        threadProjectId: () => ids.project,
        threadProviderInstanceId: () => ids.provider,
        threadApprovalPosture: () => "ask-first",
      },
    });
    const result = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    expect(result.status).toBe("failure");
    if (result.status !== "failure") return;
    expect(result.failure.code).toBe("not-found");
  });

  it("rejects provider requests for an archived folder Project", () => {
    const { service } = createService({
      projects: {
        projectType: () => "work",
        isActiveFolderProject: () => false,
        workCanonicalRoot: () => "/work",
        threadProjectId: () => ids.project,
        threadProviderInstanceId: () => ids.provider,
        threadApprovalPosture: () => "ask-first",
      },
    });

    expect(
      service.record({
        requestId: ids.request,
        projectId: ids.project,
        threadId: ids.thread,
        providerInstanceId: ids.provider,
        providerSessionId: ids.session,
        providerCallbackId: "provider-req-1",
        detail: approvalDetail,
      }),
    ).toMatchObject({ status: "failure", failure: { code: "unauthorized" } });
  });

  it("fails closed when the Work canonical root is unavailable (confinement)", () => {
    const { service } = createService({
      projects: {
        projectType: () => "work",
        isActiveFolderProject: () => true,
        workCanonicalRoot: () => undefined,
        threadProjectId: () => ids.project,
        threadProviderInstanceId: () => ids.provider,
        threadApprovalPosture: () => "ask-first",
      },
    });
    const result = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    expect(result.status).toBe("failure");
    if (result.status !== "failure") return;
    expect(result.failure.code).toBe("unauthorized");
  });

  it("fails closed when the recording provider does not match the thread's current provider", () => {
    const { service } = createService({
      projects: {
        projectType: () => "work",
        isActiveFolderProject: () => true,
        workCanonicalRoot: () => "/work",
        threadProjectId: () => ids.project,
        threadProviderInstanceId: () => ids.otherProvider,
        threadApprovalPosture: () => "ask-first",
      },
    });
    const result = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    expect(result.status).toBe("failure");
    if (result.status !== "failure") return;
    expect(result.failure.code).toBe("unauthorized");
  });

  it("rejects a request whose thread belongs to a different Project", () => {
    const otherProject = decodeProjectId("99999999-9999-4999-8999-999999999999");
    const { service } = createService({
      projects: {
        projectType: () => "work",
        isActiveFolderProject: () => true,
        workCanonicalRoot: () => "/work",
        threadProviderInstanceId: () => ids.provider,
        threadApprovalPosture: () => "ask-first",
        threadProjectId: () => otherProject,
      },
    });
    const result = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    expect(result.status).toBe("failure");
    if (result.status !== "failure") return;
    expect(result.failure.code).toBe("unauthorized");
  });

  it("rejects a request for an unknown thread", () => {
    const { service } = createService({
      projects: {
        projectType: () => "work",
        isActiveFolderProject: () => true,
        workCanonicalRoot: () => "/work",
        threadProviderInstanceId: () => ids.provider,
        threadApprovalPosture: () => "ask-first",
        threadProjectId: () => undefined,
      },
    });
    const result = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    expect(result.status).toBe("failure");
    if (result.status !== "failure") return;
    expect(result.failure.code).toBe("not-found");
  });
});

describe("WorkRequestService.resolve", () => {
  function recordOne(service: WorkRequestService) {
    const result = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    if (result.status !== "ok") throw new Error("setup failed");
    return result.request;
  }

  it("resolves a pending approval request", async () => {
    const { service } = createService();
    const request = recordOne(service);
    const result = await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: true },
    });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.request.status).toBe("resolved");
  });

  it("journals provider-driven and user-driven transitions with their service-clock times", async () => {
    const actors: Array<(typeof EventActor.Type)["kind"]> = [];
    const occurredAt: Array<string> = [];
    const { service } = createService({
      eventStore: {
        append(input) {
          actors.push(input.actor.kind);
          occurredAt.push(input.occurredAt);
          return input.frame;
        },
        replayAll: () => ({ status: "ok", frames: [] }),
      },
    });
    const request = recordOne(service);

    await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: true },
    });

    expect(actors).toEqual(["system", "local-user", "local-user", "local-user"]);
    expect(occurredAt).toEqual([clockNow, clockLater, clockLater, clockLater]);
  });

  it("journals a paired device's answer and cancellation with the device as their actor, and keeps the request's arrival the system's", async () => {
    const deviceId = "00000000-0000-4000-8000-0000000000d1";
    const device = { kind: "remote-device", actorId: deviceId, deviceId } as never;
    const journaledBy = async (act: "resolve" | "cancel") => {
      const actors: Array<typeof EventActor.Type> = [];
      const { service } = createService({
        eventStore: {
          append(input) {
            actors.push(input.actor);
            return input.frame;
          },
          replayAll: () => ({ status: "ok", frames: [] }),
        },
      });
      const request = recordOne(service);
      if (act === "resolve") {
        await service.resolve(
          {
            kind: "resolve-work-request",
            requestId: request.requestId,
            expectedVersion: request.version,
            resolution: { kind: "approval", approved: true },
          },
          undefined,
          device,
        );
      } else {
        await service.cancel(
          {
            kind: "cancel-work-request",
            requestId: request.requestId,
            expectedVersion: request.version,
          },
          device,
        );
      }
      return actors;
    };

    for (const act of ["resolve", "cancel"] as const) {
      const [arrival, ...answered] = await journaledBy(act);
      expect(arrival?.kind).toBe("system");
      expect(answered.length).toBeGreaterThan(0);
      expect(answered).toEqual(answered.map(() => device));
    }
  });

  it("marks the thread's turn as answered elsewhere when a paired device answers or dismisses, and not when a window does", async () => {
    const device = {
      kind: "remote-device",
      actorId: "00000000-0000-4000-8000-0000000000d2",
      deviceId: "00000000-0000-4000-8000-0000000000d2",
    } as never;
    const markedBy = async (act: "resolve" | "cancel", answeredBy?: never) => {
      const marked: Array<string> = [];
      const { service } = createService({ answeredElsewhere: (threadId) => marked.push(threadId) });
      const request = recordOne(service);
      if (act === "resolve") {
        await service.resolve(
          {
            kind: "resolve-work-request",
            requestId: request.requestId,
            expectedVersion: request.version,
            resolution: { kind: "approval", approved: true },
          },
          undefined,
          answeredBy,
        );
      } else {
        await service.cancel(
          {
            kind: "cancel-work-request",
            requestId: request.requestId,
            expectedVersion: request.version,
          },
          answeredBy,
        );
      }
      return marked;
    };
    for (const act of ["resolve", "cancel"] as const) {
      expect(await markedBy(act, device)).toEqual([String(ids.thread)]);
      expect(await markedBy(act)).toEqual([]);
    }
  });

  it("answers the originating approval session before journaling resolution", async () => {
    const calls: Array<string> = [];
    const { service } = createService({
      providerSessions: {
        answerApproval: async (input) => {
          calls.push(`answer:${input.sessionId}:${input.requestId}:${input.approved}`);
        },
        answerUserInput: async () => undefined,
      },
    });
    const request = recordOne(service);
    const result = await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: true },
    });
    expect(result.status).toBe("ok");
    expect(calls).toEqual([`answer:${ids.session}:provider-req-1:true`]);
  });

  it("answers the originating user-input session before journaling resolution", async () => {
    const calls: Array<string> = [];
    const { service } = createService({
      providerSessions: {
        answerApproval: async () => undefined,
        answerUserInput: async (input) => {
          calls.push(`answer:${input.sessionId}:${input.requestId}:${input.answer}`);
        },
      },
    });
    const result = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-input-1",
      detail: { kind: "user-input", prompt: "Choose", options: [] },
    });
    if (result.status !== "ok") throw new Error("setup failed");
    const resolved = await service.resolve({
      kind: "resolve-work-request",
      requestId: result.request.requestId,
      expectedVersion: result.request.version,
      resolution: { kind: "user-input", answer: "PDF" },
    });
    expect(resolved.status).toBe("ok");
    expect(calls).toEqual([`answer:${ids.session}:provider-input-1:PDF`]);
  });

  it("hands a secret question's answer to the provider and records only that it was given", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-work-request-secret-"));
    try {
      const connection = openSqlite(join(directory, "events.sqlite3"));
      applyMigrations(connection, MIGRATIONS, () => clockNow);
      const journal = new Journal({
        connection,
        registry: new EventRegistry().register(
          "thread.folder.request-recorded@1",
          1,
          Schema.Unknown,
        ),
        projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
        clock: () => clockNow,
      });
      let uuid = 0;
      const delivered: Array<{ requestId: string; answer: string }> = [];
      const { service, projection } = createService({
        eventStore: new WorkRequestEventStore({
          journal,
          uuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, "0")}`,
        }) as never,
        providerSessions: {
          answerUserInput: async ({ requestId, answer }) => {
            delivered.push({ requestId, answer });
          },
        },
      });
      const record = (requestId: string, callback: string, secret: boolean) => {
        const recorded = service.record({
          requestId: decodeWorkRequestId(requestId),
          projectId: ids.project,
          threadId: ids.thread,
          providerInstanceId: ids.provider,
          providerSessionId: ids.session,
          providerCallbackId: callback,
          detail: {
            kind: "user-input",
            prompt: secret ? "Database credential?" : "Which host?",
            options: [],
            ...(secret ? { secret: true as const } : {}),
          },
        });
        if (recorded.status !== "ok") throw new Error("setup failed");
        return recorded.request;
      };
      const secretRequest = record("11111111-1111-4111-8111-111111111112", "ask-secret", true);
      const plainRequest = record("11111111-1111-4111-8111-111111111113", "ask-host", false);
      const sentinel = "hunter2-secret-sentinel";
      const resolve = (request: WorkRequest, answer: Record<string, unknown>) =>
        service.resolve({
          kind: "resolve-work-request",
          requestId: request.requestId,
          expectedVersion: request.version,
          ...answer,
        } as never);

      // A secret goes to no plain question, a secret question takes no answer
      // the request would record, and the value never travels without its
      // secret resolution or the other way round.
      for (const [request, answer] of [
        [
          plainRequest,
          { resolution: { kind: "user-input", secret: true }, secretAnswer: sentinel },
        ],
        [secretRequest, { resolution: { kind: "user-input", answer: sentinel } }],
        [secretRequest, { resolution: { kind: "user-input", secret: true } }],
        [
          secretRequest,
          { resolution: { kind: "user-input", answer: "db.internal" }, secretAnswer: sentinel },
        ],
      ] as const)
        await expect(resolve(request, answer)).resolves.toMatchObject({
          status: "failure",
          failure: { code: "invalid" },
        });
      expect(delivered).toEqual([]);

      const resolved = await resolve(secretRequest, {
        resolution: { kind: "user-input", secret: true },
        secretAnswer: sentinel,
      });
      expect(resolved).toMatchObject({
        status: "ok",
        request: { status: "resolved", resolution: { kind: "user-input", secret: true } },
      });
      expect(delivered).toEqual([{ requestId: "ask-secret", answer: sentinel }]);
      expect(JSON.stringify([...projection.snapshot().values()])).not.toContain(sentinel);
      connection.close();
      for (const file of readdirSync(directory))
        expect(readFileSync(join(directory, file)).includes(sentinel)).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps a person-only questionnaire open until an authorized answer arrives", async () => {
    const deliver = vi.fn(async () => undefined);
    const { service, projection } = createService({
      providerSessions: { answerApproval: async () => undefined, answerUserInput: deliver },
    });
    const recorded = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "app-access",
      detail: {
        kind: "user-input",
        prompt: "Add event?",
        options: [],
        questionnaire: {
          personOnly: true,
          allowComment: false,
          questions: [
            {
              id: "q0",
              prompt: "Add event?",
              selection: "single",
              options: [{ id: "o0", label: "Allow once" }],
            },
          ],
        },
      },
    });
    if (recorded.status !== "ok") throw new Error("setup failed");
    const command = {
      kind: "resolve-work-request",
      requestId: ids.request,
      expectedVersion: recorded.request.version,
      resolution: {
        kind: "user-input",
        answer: { version: 1, answers: [{ questionId: "q0", selectedOptionIds: ["o0"] }] },
      },
    } as const;
    for (const initiator of ["agent", undefined] as const)
      expect(await service.resolve(command, undefined, undefined, initiator)).toMatchObject({
        status: "failure",
        failure: { code: "unauthorized" },
      });
    expect(deliver).not.toHaveBeenCalled();
    expect(projection.lookup(ids.request)?.request.status).toBe("pending");
    expect(await service.resolve(command, undefined, undefined, "user")).toMatchObject({
      status: "ok",
    });
    expect(deliver).toHaveBeenCalledOnce();
  });

  it("validates the full questionnaire before delivery and preserves the exact durable answer", async () => {
    const delivered: string[] = [];
    const { service, projection } = createService({
      providerSessions: {
        answerUserInput: async ({ answer }) => {
          delivered.push(answer);
        },
      },
    });
    const questionnaire = {
      allowComment: false,
      questions: [
        {
          id: "q0",
          prompt: "Formats?",
          selection: "multiple" as const,
          options: [
            { id: "pdf", label: "PDF" },
            { id: "text", label: "Text" },
          ],
        },
      ],
    };
    const result = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "native-form",
      detail: { kind: "user-input", prompt: "Choose", options: [], questionnaire },
    });
    if (result.status !== "ok") throw new Error("setup failed");
    const command = {
      kind: "resolve-work-request" as const,
      requestId: ids.request,
      expectedVersion: result.request.version,
    };
    expect(
      await service.resolve({
        ...command,
        resolution: {
          kind: "user-input",
          answer: { version: 1, answers: [{ questionId: "q0", selectedOptionIds: ["unknown"] }] },
        },
      }),
    ).toMatchObject({ status: "failure", failure: { code: "invalid" } });
    expect(delivered).toEqual([]);
    expect(projection.lookup(ids.request)?.request.status).toBe("pending");
    const answer = {
      version: 1 as const,
      answers: [{ questionId: "q0", selectedOptionIds: ["pdf", "text"] }],
    };
    expect(
      await service.resolve({ ...command, resolution: { kind: "user-input", answer } }),
    ).toMatchObject({
      status: "ok",
      request: { status: "resolved", resolution: { kind: "user-input", answer } },
    });
    expect(delivered).toEqual([JSON.stringify(answer)]);
    service.hydrate();
    expect(projection.lookup(ids.request)?.request.resolution).toEqual({
      kind: "user-input",
      answer,
    });
  });

  it("keeps both questions independently answerable in the same provider session", async () => {
    const delivered: Array<string> = [];
    const { service } = createService({
      providerSessions: {
        answerApproval: async () => undefined,
        answerUserInput: async (input) => {
          delivered.push(input.requestId);
        },
      },
    });
    const first = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "question-1",
      detail: { kind: "user-input", prompt: "First?", options: [] },
    });
    const second = service.record({
      requestId: decodeWorkRequestId("11111111-1111-4111-8111-111111111112"),
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "question-2",
      detail: { kind: "user-input", prompt: "Second?", options: [] },
    });
    if (first.status !== "ok" || second.status !== "ok") throw new Error("Missing questions");
    expect(first.request.requestId).not.toBe(second.request.requestId);
    for (const request of [second.request, first.request]) {
      expect(
        await service.resolve({
          kind: "resolve-work-request",
          requestId: request.requestId,
          expectedVersion: request.version,
          resolution: { kind: "user-input", answer: "Yes" },
        }),
      ).toMatchObject({ status: "ok" });
    }
    expect(delivered).toEqual(["question-2", "question-1"]);
  });

  it("keeps the request pending when the provider rejects the answer", async () => {
    const { service, projection } = createService({
      providerSessions: {
        answerApproval: async () => {
          throw new Error("provider disconnected");
        },
        answerUserInput: async () => undefined,
      },
    });
    const request = recordOne(service);
    const result = await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: true },
    });
    expect(result).toMatchObject({ status: "failure", failure: { code: "unavailable" } });
    expect(projection.lookup(request.requestId)?.request).toMatchObject({
      status: "pending",
      version: 3,
    });
  });

  it("does not settle an identical resolve while its provider delivery is in flight", async () => {
    let releaseProvider: (() => void) | undefined;
    let providerStarted: (() => void) | undefined;
    const { service, projection } = createService({
      providerSessions: {
        answerApproval: async () =>
          new Promise<void>((resolve) => {
            releaseProvider = resolve;
            providerStarted?.();
          }),
      },
    });
    const request = recordOne(service);
    const command = {
      kind: "resolve-work-request" as const,
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval" as const, approved: true },
    };
    const started = new Promise<void>((resolve) => {
      providerStarted = resolve;
    });

    const first = service.resolve(command);
    await started;
    // A provider terminal event can race this acknowledgement; it must not
    // convert the delivery intent into an interruption before it settles.
    expect(service.interruptSession(ids.session)).toEqual([]);
    const duplicate = await service.resolve(command);

    expect(duplicate).toMatchObject({ status: "failure", failure: { code: "conflict" } });
    expect(projection.lookup(request.requestId)?.request).toMatchObject({
      status: "pending",
      delivery: { kind: "resolve" },
      version: 2,
    });
    releaseProvider?.();
    expect(await first).toMatchObject({ status: "ok", request: { status: "resolved" } });
  });

  it("reconciles a provider-accepted answer after its terminal journal append fails", async () => {
    const projection = new WorkRequestProjection();
    const frames = new Map<WorkRequestId, Array<WorkRequestFrame>>();
    let failTerminalAppend = true;
    const eventStore = {
      append(input: {
        requestId: WorkRequestId;
        expectedVersion: number;
        frame: WorkRequestFrame;
      }) {
        if (input.frame.kind === "resolved" && failTerminalAppend) {
          failTerminalAppend = false;
          throw new Error("journal unavailable");
        }
        const existing = frames.get(input.requestId) ?? [];
        if (existing.length !== input.expectedVersion) throw new Error("stale");
        frames.set(input.requestId, [...existing, input.frame]);
        return input.frame;
      },
      replayAll: () => ({ status: "ok" as const, frames: [...frames.values()].flat() }),
    };
    const answers: Array<string> = [];
    const service = new WorkRequestService({
      projects: {
        projectType: () => "work",
        isActiveFolderProject: () => true,
        workCanonicalRoot: () => "/work",
        threadProjectId: () => ids.project,
        threadProviderInstanceId: () => ids.provider,
        threadApprovalPosture: () => "ask-first",
      },
      projection,
      eventStore,
      actor,
      clock: () => clockNow,
      providerSessions: {
        answerApproval: async (input) => {
          answers.push(`${input.sessionId}:${input.requestId}:${input.approved}`);
        },
      },
    });
    const recorded = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    if (recorded.status !== "ok") throw new Error("setup failed");
    const command = {
      kind: "resolve-work-request" as const,
      requestId: recorded.request.requestId,
      expectedVersion: recorded.request.version,
      resolution: { kind: "approval" as const, approved: true },
    };

    expect(await service.resolve(command)).toMatchObject({
      status: "failure",
      failure: { code: "unavailable" },
    });
    expect(projection.lookup(ids.request)?.request).toMatchObject({
      status: "pending",
      delivery: {
        kind: "resolve",
        resolution: { kind: "approval", approved: true },
        confirmed: true,
      },
      version: 3,
    });

    expect(service.interruptSession(ids.session)).toMatchObject([
      { status: "ok", request: { status: "resolved", version: 4 } },
    ]);
    // A terminal provider event completes the durable, provider-confirmed
    // user intent; it must not overwrite it as an interruption.
    expect(projection.lookup(ids.request)?.request.status).toBe("resolved");
    expect(answers).toEqual([`${ids.session}:provider-req-1:true`]);
  });

  it("returns not-found for an unknown request", async () => {
    const { service } = createService();
    const result = await service.resolve({
      kind: "resolve-work-request",
      requestId: ids.request,
      expectedVersion: decodeAggregateVersion(1),
      resolution: { kind: "approval", approved: true },
    });
    expect(result.status).toBe("failure");
    if (result.status !== "failure") return;
    expect(result.failure.code).toBe("not-found");
  });

  it("returns stale when expectedVersion does not match the current head", async () => {
    const { service } = createService();
    const request = recordOne(service);
    const result = await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: decodeAggregateVersion(request.version + 1),
      resolution: { kind: "approval", approved: true },
    });
    expect(result.status).toBe("failure");
    if (result.status !== "failure") return;
    expect(result.failure.code).toBe("stale");
  });

  it("returns invalid when the resolution kind does not match the request's detail kind", async () => {
    const { service } = createService();
    const request = recordOne(service);
    const result = await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "user-input", answer: "PDF" },
    });
    expect(result.status).toBe("failure");
    if (result.status !== "failure") return;
    expect(result.failure.code).toBe("invalid");
  });

  it("settles a duplicate resolve with the same resolution idempotently", async () => {
    const { service } = createService();
    const request = recordOne(service);
    const command = {
      kind: "resolve-work-request" as const,
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval" as const, approved: true },
    };
    const first = await service.resolve(command);
    const second = await service.resolve(command);
    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");
    if (first.status !== "ok" || second.status !== "ok") return;
    expect(second.request.version).toBe(first.request.version);
  });

  it("returns conflict when a duplicate resolve carries a different resolution", async () => {
    const { service } = createService();
    const request = recordOne(service);
    await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: true },
    });
    const result = await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: false },
    });
    expect(result.status).toBe("failure");
    if (result.status !== "failure") return;
    expect(result.failure.code).toBe("conflict");
  });

  it("rejects a resolve issued by a system actor", async () => {
    const { service } = createService({ actorOverride: systemActor });
    const request = recordOne(service);
    const result = await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: true },
    });
    expect(result.status).toBe("failure");
    if (result.status !== "failure") return;
    expect(result.failure.code).toBe("unauthorized");
  });

  it("fails closed when the thread's provider changed since the request was recorded", async () => {
    let currentProvider = ids.provider;
    const { service } = createService({
      projects: {
        projectType: () => "work",
        isActiveFolderProject: () => true,
        workCanonicalRoot: () => "/work",
        threadProjectId: () => ids.project,
        threadProviderInstanceId: () => currentProvider,
        threadApprovalPosture: () => "ask-first",
      },
    });
    const request = recordOne(service);
    currentProvider = ids.otherProvider;
    const result = await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: true },
    });
    expect(result.status).toBe("failure");
    if (result.status !== "failure") return;
    expect(result.failure.code).toBe("unauthorized");
  });

  it("refuses an allow answered after the thread's posture changed and asks again, while a denial still goes through", async () => {
    const answers: Array<boolean> = [];
    let posture = "auto-accept-edits";
    const { service } = createService({
      projects: {
        projectType: (id) => (id === ids.project ? "work" : "unknown"),
        isActiveFolderProject: (id) => id === ids.project,
        workCanonicalRoot: () => "/work",
        threadProjectId: () => ids.project,
        threadProviderInstanceId: () => ids.provider,
        threadApprovalPosture: () => posture,
      },
      providerSessions: {
        answerApproval: async (input) => {
          answers.push(input.approved);
        },
        answerUserInput: async () => undefined,
      },
    });
    const request = recordOne(service);
    posture = "ask-first";

    const refused = await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: true },
    });
    expect(refused).toEqual({
      status: "failure",
      failure: { code: "stale", message: APPROVAL_POSTURE_CHANGED_MESSAGE },
    });
    expect(answers).toEqual([]);
    expect(service.lookup(request.requestId)).toMatchObject({ status: "pending", version: 1 });

    // The ask now stands under the narrower posture; a denial is never wider.
    const denied = await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: false },
    });
    expect(denied.status).toBe("ok");
    expect(answers).toEqual([false]);
  });

  it("delivers an allow asked again under the posture the thread now holds", async () => {
    const answers: Array<boolean> = [];
    let posture = "auto-accept-edits";
    const { service } = createService({
      projects: {
        projectType: (id) => (id === ids.project ? "work" : "unknown"),
        isActiveFolderProject: (id) => id === ids.project,
        workCanonicalRoot: () => "/work",
        threadProjectId: () => ids.project,
        threadProviderInstanceId: () => ids.provider,
        threadApprovalPosture: () => posture,
      },
      providerSessions: {
        answerApproval: async (input) => {
          answers.push(input.approved);
        },
        answerUserInput: async () => undefined,
      },
    });
    const request = recordOne(service);
    posture = "ask-first";
    const resolve = () =>
      service.resolve({
        kind: "resolve-work-request",
        requestId: request.requestId,
        expectedVersion: request.version,
        resolution: { kind: "approval", approved: true },
      });
    expect((await resolve()).status).toBe("failure");
    expect((await resolve()).status).toBe("ok");
    expect(answers).toEqual([true]);
  });
});

describe("Allow for this session on a Work approval", () => {
  const offered = { ...approvalDetail, answers: { reason: true, session: "offered" } } as const;
  const record = (
    service: WorkRequestService,
    detail: Parameters<WorkRequestService["record"]>[0]["detail"] = offered,
  ) => {
    const result = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail,
    });
    if (result.status !== "ok") throw new Error("setup failed");
    return result.request;
  };
  const allow = (request: WorkRequest, keepForSession: boolean) => ({
    kind: "resolve-work-request" as const,
    requestId: request.requestId,
    expectedVersion: request.version,
    resolution: { kind: "approval" as const, approved: true },
    ...(keepForSession ? { keepForSession: true as const } : {}),
  });

  it("keeps an answer for the session only when the person chose it", async () => {
    for (const keepForSession of [true, false]) {
      const answerApproval = vi.fn(async (input: { readonly keepForSession?: true }) =>
        input.keepForSession === true ? ({ status: "kept-for-session" } as const) : undefined,
      );
      const { service } = createService({ providerSessions: { answerApproval } });
      const result = await service.resolve(allow(record(service), keepForSession));
      expect(answerApproval.mock.lastCall?.[0].keepForSession).toBe(
        keepForSession ? true : undefined,
      );
      expect(result).toMatchObject({ status: "ok", request: { status: "resolved" } });
      // The mark is the host's, on the settled request; the resolution and
      // its delivery intent keep their shape.
      if (result.status === "ok") {
        expect(result.request.kept).toBe(keepForSession ? "session" : undefined);
        expect(result.request.resolution).toEqual({ kind: "approval", approved: true });
      }
    }
  });

  it("holds a plain allow to one call", async () => {
    // Allow once on an ask that offered a session answer keeps nothing.
    const answerApproval = vi.fn(async (_input: { readonly keepForSession?: true }) => undefined);
    const { service } = createService({ providerSessions: { answerApproval } });
    const result = await service.resolve(allow(record(service), false));
    expect(answerApproval).toHaveBeenCalledOnce();
    expect(answerApproval.mock.lastCall?.[0]).not.toHaveProperty("keepForSession");
    expect(result).toMatchObject({ status: "ok", request: { status: "resolved" } });
    if (result.status === "ok") expect(result.request).not.toHaveProperty("kept");
  });

  it("keeps nothing on an ask that offered no session answer", async () => {
    const answerApproval = vi.fn(async (_input: { readonly keepForSession?: true }) => undefined);
    const { service } = createService({ providerSessions: { answerApproval } });
    await service.resolve(allow(record(service, approvalDetail), true));
    expect(answerApproval.mock.lastCall?.[0]).not.toHaveProperty("keepForSession");
  });

  it("keeps a session answer from a device paired at Approve and steer and from a hub-introduced device within its Act item", async () => {
    // Who may answer is the route's rule; every answer it admitted may keep one.
    for (const answeredBy of [
      { kind: "remote-device", actorId: "steer", deviceId: "steer" },
      { kind: "remote-device", actorId: "hub", deviceId: "hub" },
    ] as never[]) {
      const answerApproval = vi.fn(async () => ({ status: "kept-for-session" }) as const);
      const { service } = createService({ providerSessions: { answerApproval } });
      const result = await service.resolve(allow(record(service), true), undefined, answeredBy);
      expect(answerApproval).toHaveBeenCalledWith(
        expect.objectContaining({ approved: true, keepForSession: true }),
      );
      if (result.status === "ok") expect(result.request.kept).toBe("session");
    }
  });
});

describe("a decline reason on a Work approval", () => {
  const record = (service: WorkRequestService, detail = approvalDetail) => {
    const result = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail,
    });
    if (result.status !== "ok") throw new Error("setup failed");
    return result.request;
  };
  const deny = (request: WorkRequest, declineReason?: string) => ({
    kind: "resolve-work-request" as const,
    requestId: request.requestId,
    expectedVersion: request.version,
    resolution: { kind: "approval" as const, approved: false },
    ...(declineReason === undefined ? {} : { declineReason }),
  });

  it("records a delivered reason as the answerer's message on the asking turn", async () => {
    const recorded: Array<Record<string, unknown>> = [];
    const answerApproval = vi.fn(async (input: { readonly reason?: string }) =>
      input.reason === undefined ? undefined : ({ status: "reason-delivered" } as const),
    );
    const { service } = createService({
      providerSessions: { answerApproval },
      declineReasons: { record: (input) => recorded.push({ ...input }) },
    });
    const device = { kind: "remote-device", actorId: "device", deviceId: "device" } as never;
    const result = await service.resolve(
      deny(record(service), "Use the staging bucket."),
      undefined,
      device,
    );
    expect(result).toMatchObject({ status: "ok", declineReason: "delivered" });
    expect(answerApproval).toHaveBeenCalledWith(
      expect.objectContaining({ approved: false, reason: "Use the staging bucket." }),
    );
    expect(recorded).toEqual([
      { threadId: ids.thread, body: "Use the staging bucket.", actor: device },
    ]);
    // The request, its resolution and its delivery intent never hold the text.
    if (result.status === "ok") expect(JSON.stringify(result.request)).not.toContain("staging");
  });

  it("delivers a denial whether or not its reason can be, and says a reason was not delivered when the runtime takes none", async () => {
    const recorded: unknown[] = [];
    const answerApproval = vi.fn(async () => undefined);
    const { service } = createService({
      providerSessions: { answerApproval },
      declineReasons: { record: (input) => recorded.push(input) },
    });
    const result = await service.resolve(deny(record(service), "Use the staging bucket."));
    expect(result).toMatchObject({
      status: "ok",
      declineReason: "not-delivered",
      request: { status: "resolved", resolution: { kind: "approval", approved: false } },
    });
    expect(recorded).toEqual([]);
  });

  it("hands on a reason from a device paired at Approve and steer, and from a hub-introduced device within its Act item", async () => {
    // Who may answer is the route's rule; every answer it admitted carries its reason.
    for (const answeredBy of [
      { kind: "remote-device", actorId: "steer", deviceId: "steer" },
      { kind: "remote-device", actorId: "hub", deviceId: "hub" },
    ] as never[]) {
      const answerApproval = vi.fn(async () => ({ status: "reason-delivered" }) as const);
      const { service } = createService({ providerSessions: { answerApproval } });
      await expect(
        service.resolve(deny(record(service), "Not that folder."), undefined, answeredBy),
      ).resolves.toMatchObject({ declineReason: "delivered" });
      expect(answerApproval).toHaveBeenCalledWith(
        expect.objectContaining({ reason: "Not that folder." }),
      );
    }
  });

  it("takes no reason on a level change", async () => {
    const answerApproval = vi.fn(async () => undefined);
    const { service } = createService({ providerSessions: { answerApproval } });
    const result = await service.resolve(
      deny(
        record(service, {
          kind: "approval",
          action: "Plan first",
          description: "The agent asks to plan first.",
          levelChange: { to: "plan" },
        } as never),
        "Just do it.",
      ),
    );
    expect(result).toMatchObject({ status: "ok" });
    expect(result).not.toHaveProperty("declineReason");
    expect(answerApproval).toHaveBeenCalledWith(
      expect.not.objectContaining({ reason: expect.anything() }),
    );
  });
});

describe("WorkRequestService.cancel", () => {
  function recordOne(service: WorkRequestService) {
    const result = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    if (result.status !== "ok") throw new Error("setup failed");
    return result.request;
  }

  it("cancels a pending request", async () => {
    const { service } = createService();
    const request = recordOne(service);
    const result = await service.cancel({
      kind: "cancel-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
    });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.request.status).toBe("cancelled");
  });

  it("settles a duplicate cancel idempotently", async () => {
    const { service } = createService();
    const request = recordOne(service);
    const command = {
      kind: "cancel-work-request" as const,
      requestId: request.requestId,
      expectedVersion: request.version,
    };
    const first = await service.cancel(command);
    const second = await service.cancel(command);
    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");
  });

  it("delivers cancellation to the originating provider before settling", async () => {
    const calls: Array<string> = [];
    const { service } = createService({
      providerSessions: {
        answerApproval: async () => undefined,
        answerUserInput: async () => undefined,
        cancel: async (input) => {
          calls.push(`${input.sessionId}:${input.requestId}:${input.kind}`);
        },
      },
    });
    const request = recordOne(service);
    const result = await service.cancel({
      kind: "cancel-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
    });
    expect(result.status).toBe("ok");
    expect(calls).toEqual([`${ids.session}:provider-req-1:approval`]);
  });

  it("keeps the request pending when cancellation delivery fails", async () => {
    const { service, projection } = createService({
      providerSessions: {
        answerApproval: async () => undefined,
        answerUserInput: async () => undefined,
        cancel: async () => {
          throw new Error("provider disconnected");
        },
      },
    });
    const request = recordOne(service);
    const result = await service.cancel({
      kind: "cancel-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
    });
    expect(result).toMatchObject({ status: "failure", failure: { code: "unavailable" } });
    expect(projection.lookup(request.requestId)?.request).toMatchObject({
      status: "pending",
      version: 3,
    });
  });

  it("returns conflict when cancelling an already-resolved request", async () => {
    const { service } = createService();
    const request = recordOne(service);
    await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: true },
    });
    const result = await service.cancel({
      kind: "cancel-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
    });
    expect(result.status).toBe("failure");
    if (result.status !== "failure") return;
    expect(result.failure.code).toBe("conflict");
  });
});

describe("WorkRequestService interruption and expiry", () => {
  function recordOne(service: WorkRequestService) {
    const result = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    if (result.status !== "ok") throw new Error("setup failed");
    return result.request;
  }

  it("interrupts a pending request", () => {
    const { service } = createService();
    const request = recordOne(service);
    const result = service.interrupt(request.requestId);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.request.status).toBe("interrupted");
  });

  it("settles a duplicate interrupt idempotently", () => {
    const { service } = createService();
    const request = recordOne(service);
    const first = service.interrupt(request.requestId);
    const second = service.interrupt(request.requestId);
    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");
  });

  it("does not overwrite an already-resolved request with interrupted", async () => {
    const { service } = createService();
    const request = recordOne(service);
    await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: true },
    });
    const result = service.interrupt(request.requestId);
    expect(result.status).toBe("failure");
    if (result.status !== "failure") return;
    expect(result.failure.code).toBe("conflict");
  });

  it("expires a pending request", () => {
    const { service } = createService();
    const request = recordOne(service);
    const result = service.expire(request.requestId);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.request.status).toBe("expired");
  });

  it("settles a duplicate expire idempotently", () => {
    const { service } = createService();
    const request = recordOne(service);
    const first = service.expire(request.requestId);
    const second = service.expire(request.requestId);
    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");
  });
});

describe("WorkRequestService hydration and listing", () => {
  it("hydrates a fresh projection from the authoritative journal after restart", () => {
    const projects: WorkRequestProjectPort = {
      projectType: (id) => (id === ids.project ? "work" : "unknown"),
      isActiveFolderProject: (id) => id === ids.project,
      workCanonicalRoot: () => "/work",
      threadProjectId: () => ids.project,
      threadProviderInstanceId: () => ids.provider,
      threadApprovalPosture: () => "ask-first",
    };
    const frames = new Map<WorkRequestId, Array<WorkRequestFrame>>();
    const eventStore = {
      append(input: {
        requestId: WorkRequestId;
        expectedVersion: number;
        frame: WorkRequestFrame;
      }) {
        const existing = frames.get(input.requestId) ?? [];
        if (existing.length !== input.expectedVersion) {
          throw new Error("optimistic concurrency conflict");
        }
        frames.set(input.requestId, [...existing, input.frame]);
        return input.frame;
      },
      replayAll: () => ({ status: "ok" as const, frames: [...frames.values()].flat() }),
    };
    const firstProjection = new WorkRequestProjection();
    const firstService = new WorkRequestService({
      projects,
      projection: firstProjection,
      eventStore,
      actor,
      clock: () => clockNow,
    });
    firstService.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });

    // Simulate a server restart: a fresh projection and service instance
    // share only the authoritative event store.
    const rehydratedProjection = new WorkRequestProjection();
    const restartedService = new WorkRequestService({
      projects,
      projection: rehydratedProjection,
      eventStore,
      actor,
      clock: () => clockNow,
    });
    expect(rehydratedProjection.lookup(ids.request)).toBeUndefined();
    restartedService.hydrate();
    expect(rehydratedProjection.lookup(ids.request)?.request.status).toBe("pending");

    // Hydrating again (e.g. a duplicate reconnect hydration) is idempotent.
    restartedService.hydrate();
    expect(rehydratedProjection.lookup(ids.request)?.request.version).toBe(1);
  });

  it("interrupts pending requests after restart because no provider session survives", () => {
    const { service, projection } = createService();
    const recorded = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    if (recorded.status !== "ok") throw new Error("setup failed");
    const request = recorded.request;

    expect(service.interruptOnRestart()).toMatchObject([
      { status: "ok", request: { requestId: request.requestId, status: "interrupted" } },
    ]);
    expect(projection.lookup(request.requestId)?.request.status).toBe("interrupted");
  });

  it("lists pending requests for a Project", () => {
    const { service } = createService();
    service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    expect(service.listPending(ids.project)).toHaveLength(1);
  });

  it("lists requests for a Project-scoped thread", () => {
    const { service } = createService();
    service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    expect(service.listForThread(ids.project, ids.thread)).toHaveLength(1);
  });

  it("excludes and reconciles pending requests whose provider or Project became unavailable", () => {
    let active = true;
    let currentProvider = ids.provider;
    const { service, projection } = createService({
      projects: {
        projectType: () => "work",
        isActiveFolderProject: () => active,
        workCanonicalRoot: () => "/work",
        threadProjectId: () => ids.project,
        threadProviderInstanceId: () => currentProvider,
        threadApprovalPosture: () => "ask-first",
      },
    });
    const recorded = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    expect(recorded.status).toBe("ok");

    // The Work list asks for one thread at a time. Check each authority
    // while the request is still pending, before reconciliation settles it.
    expect(service.listPending(ids.project, ids.thread)).toMatchObject([
      { requestId: ids.request },
    ]);
    active = false;
    expect(service.listPending(ids.project, ids.thread)).toEqual([]);
    active = true;
    currentProvider = ids.otherProvider;
    expect(service.listPending(ids.project, ids.thread)).toEqual([]);
    expect(service.listPending(ids.project)).toEqual([]);
    expect(service.listForThread(ids.project, ids.thread)).toEqual([]);
    expect(service.reconcileUnavailableRequests()).toMatchObject([
      { status: "ok", request: { status: "interrupted" } },
    ]);

    active = false;
    expect(service.listPending(ids.project)).toEqual([]);
    expect(service.interruptProject(ids.project)).toEqual([]);
    expect(projection.lookup(ids.request)?.request.status).toBe("interrupted");
  });

  it("interrupts an unconfirmed delivery intent restored after restart", async () => {
    const frames = new Map<WorkRequestId, Array<WorkRequestFrame>>();
    const eventStore = {
      append(input: {
        requestId: WorkRequestId;
        expectedVersion: number;
        frame: WorkRequestFrame;
      }) {
        const existing = frames.get(input.requestId) ?? [];
        if (existing.length !== input.expectedVersion) throw new Error("stale");
        frames.set(input.requestId, [...existing, input.frame]);
        return input.frame;
      },
      replayAll: () => ({ status: "ok" as const, frames: [...frames.values()].flat() }),
    };
    let releaseProvider: (() => void) | undefined;
    let providerDeliveryStarted: (() => void) | undefined;
    const providerStarted = new Promise<void>((resolve) => {
      providerDeliveryStarted = resolve;
    });
    const first = new WorkRequestService({
      projects: {
        projectType: () => "work",
        isActiveFolderProject: () => true,
        workCanonicalRoot: () => "/work",
        threadProjectId: () => ids.project,
        threadProviderInstanceId: () => ids.provider,
        threadApprovalPosture: () => "ask-first",
      },
      projection: new WorkRequestProjection(),
      eventStore,
      actor,
      clock: () => clockNow,
      providerSessions: {
        answerApproval: async () => {
          providerDeliveryStarted?.();
          await new Promise<void>((resolve) => {
            releaseProvider = resolve;
          });
        },
      },
    });
    const recorded = first.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    if (recorded.status !== "ok") throw new Error("setup failed");
    const resolving = first.resolve({
      kind: "resolve-work-request",
      requestId: ids.request,
      expectedVersion: recorded.request.version,
      resolution: { kind: "approval", approved: true },
    });
    await providerStarted;
    // The live delivery owns this request until its provider callback returns;
    // a terminal event during that window must not race it to interrupted.
    expect(first.interruptSession(ids.session)).toEqual([]);

    const projection = new WorkRequestProjection();
    const restarted = new WorkRequestService({
      projects: {
        projectType: () => "work",
        isActiveFolderProject: () => true,
        workCanonicalRoot: () => "/work",
        threadProjectId: () => ids.project,
        threadProviderInstanceId: () => ids.provider,
        threadApprovalPosture: () => "ask-first",
      },
      projection,
      eventStore,
      actor,
      clock: () => clockLater,
    });
    restarted.hydrate();

    expect(restarted.interruptSession(ids.session)).toMatchObject([
      { status: "ok", request: { status: "interrupted" } },
    ]);
    expect(projection.lookup(ids.request)?.request.delivery).toBeUndefined();
    releaseProvider?.();
    await expect(resolving).resolves.toMatchObject({ status: "failure" });
  });

  it("restores private provider option values before resolving a rehydrated request", async () => {
    const frames = new Map<WorkRequestId, Array<WorkRequestFrame>>();
    const eventStore = {
      append(input: {
        requestId: WorkRequestId;
        expectedVersion: number;
        frame: WorkRequestFrame;
      }) {
        const existing = frames.get(input.requestId) ?? [];
        if (existing.length !== input.expectedVersion) throw new Error("stale");
        frames.set(input.requestId, [...existing, input.frame]);
        return input.frame;
      },
      replayAll: () => ({ status: "ok" as const, frames: [...frames.values()].flat() }),
    };
    const first = new WorkRequestService({
      projects: {
        projectType: () => "work",
        isActiveFolderProject: () => true,
        workCanonicalRoot: () => "/work",
        threadProjectId: () => ids.project,
        threadProviderInstanceId: () => ids.provider,
        threadApprovalPosture: () => "ask-first",
      },
      projection: new WorkRequestProjection(),
      eventStore,
      actor,
      clock: () => clockNow,
    });
    const recorded = first.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: {
        kind: "user-input",
        prompt: "Pick a source",
        options: ["Option 1: [redacted reference]"],
      },
      providerOptionValues: ["file:///private/source"],
    } as never);
    if (recorded.status !== "ok") throw new Error("setup failed");

    const answers: string[] = [];
    const restarted = new WorkRequestService({
      projects: {
        projectType: () => "work",
        isActiveFolderProject: () => true,
        workCanonicalRoot: () => "/work",
        threadProjectId: () => ids.project,
        threadProviderInstanceId: () => ids.provider,
        threadApprovalPosture: () => "ask-first",
      },
      projection: new WorkRequestProjection(),
      eventStore,
      actor,
      clock: () => clockLater,
      providerSessions: {
        answerUserInput: async (input) => {
          answers.push(input.answer);
        },
      },
    });
    restarted.hydrate();

    expect(
      await restarted.resolve({
        kind: "resolve-work-request",
        requestId: ids.request,
        expectedVersion: recorded.request.version,
        resolution: { kind: "user-input", answer: "Option 1: [redacted reference]" },
      }),
    ).toMatchObject({ status: "ok", request: { status: "resolved" } });
    expect(answers).toEqual(["file:///private/source"]);
  });
});

describe("owner Work approval admission", () => {
  it.each(["Write", "Bash"] as const)(
    "keeps the exact live %s callback through the durable intent and delivers once without a remembered grant",
    async (tool) => {
      let runtime: WorkRequestRuntime | undefined;
      const answerApproval = vi.fn(() => Effect.void);
      const { service } = createService({
        providerSessions: {
          answerApproval: async (input) => {
            if (runtime === undefined) throw new Error("Runtime unavailable.");
            await runtime.answerApproval({
              ...input,
              sessionId: decodeProviderSessionId(input.sessionId),
            });
          },
        },
      });
      runtime = new WorkRequestRuntime({ requests: service, uuid: () => String(ids.request) });
      const input = {
        projectId: ids.project,
        threadId: ids.thread,
        providerInstanceId: ids.provider,
        sessionId: ids.session,
        projectRoot: "/work",
        connection: {
          answerApproval,
          answerUserInput: () => Effect.void,
          interrupt: () => Effect.void,
          subscribe: Effect.die("No subscription needed for the deterministic fixture."),
          approvalCall: () =>
            providerApprovalCall({
              tool,
              arguments:
                tool === "Write"
                  ? { file_path: "/work/a.txt", content: "full file content" }
                  : { command: "printf full-command" },
              workingDirectory: "/work",
              ownerShell: tool === "Bash",
            }),
        },
      };
      const release = runtime.register(input);
      try {
        await Effect.runPromise(
          runtime.observe(
            input,
            decodeProviderRuntimeEvent({
              kind: "approval-request",
              instanceId: ids.provider,
              sessionId: ids.session,
              sequence: 1,
              correlationId: ids.request,
              occurredAt: clockNow,
              requestId: "exact-callback",
              action: tool,
              description: "Write file",
            }),
          ),
        );
        const answer = async (request: WorkRequest, approved: boolean, current: () => boolean) =>
          (
            await service.resolve(
              {
                kind: "resolve-work-request",
                requestId: request.requestId,
                expectedVersion: request.version,
                resolution: { kind: "approval", approved },
              },
              current,
            )
          ).status === "ok";
        let pending = runtime.ownerApprovals(service.listPending(ids.project), answer)[0];
        if (pending === undefined) throw new Error("Missing owner Work approval.");
        expect(pending.action?.input).toContain(
          tool === "Write" ? "full file content" : "full-command",
        );
        expect(
          await pending.answer(true, () => false, {
            kind: "owner-unlock",
            memberId: HubMemberId.make(String(ids.project)),
          }),
        ).toBe(false);
        expect(answerApproval).not.toHaveBeenCalled();
        let admissions = 0;
        expect(
          await pending.answer(true, () => ++admissions < 3, {
            kind: "owner-unlock",
            memberId: HubMemberId.make(String(ids.project)),
          }),
        ).toBe(false);
        expect(answerApproval).not.toHaveBeenCalled();
        pending = runtime.ownerApprovals(service.listPending(ids.project), answer)[0];
        if (pending === undefined)
          throw new Error("Missing live pending request after refused delivery.");
        expect(
          await pending.answer(true, pending.current, {
            kind: "owner-unlock",
            memberId: HubMemberId.make(String(ids.project)),
          }),
        ).toBe(true);
        expect(answerApproval).toHaveBeenCalledExactlyOnceWith({
          sessionId: ids.session,
          requestId: "exact-callback",
          approved: true,
          scope: "once",
        });
        expect(runtime.ownerApprovals(service.listPending(ids.project), answer)).toHaveLength(0);
      } finally {
        release();
      }
    },
  );
});

describe("an answer the agent cannot take as asked", () => {
  it("tells the person why, keeps the request pending, and records no approval", async () => {
    let runtime: WorkRequestRuntime | undefined;
    const refusal =
      "The agent only offers Always allow here. Approve it for this session, or deny it.";
    const answerApproval = vi.fn((input: { readonly approved: boolean }) =>
      input.approved
        ? Effect.fail({ category: "unsupported" as const, message: refusal })
        : Effect.void,
    );
    const { service, projection } = createService({
      providerSessions: {
        answerApproval: async (input) => {
          if (runtime === undefined) throw new Error("Runtime unavailable.");
          return runtime.answerApproval({
            ...input,
            sessionId: decodeProviderSessionId(input.sessionId),
          });
        },
      },
    });
    runtime = new WorkRequestRuntime({ requests: service, uuid: () => String(ids.request) });
    const input = {
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      sessionId: ids.session,
      projectRoot: "/work",
      connection: {
        answerApproval,
        answerUserInput: () => Effect.void,
        interrupt: () => Effect.void,
        subscribe: Effect.die("No subscription needed for the deterministic fixture."),
      },
    };
    const release = runtime.register(input);
    try {
      await Effect.runPromise(
        runtime.observe(
          input,
          decodeProviderRuntimeEvent({
            kind: "approval-request",
            instanceId: ids.provider,
            sessionId: ids.session,
            sequence: 1,
            correlationId: ids.request,
            occurredAt: clockNow,
            requestId: "always-only",
            action: "Edit",
            description: "Edit a.txt",
          }),
        ),
      );
      const recorded = projection.lookup(ids.request)?.request;
      if (recorded === undefined) throw new Error("Missing recorded request.");
      const answer = (approved: boolean, expectedVersion: WorkRequest["version"]) =>
        service.resolve({
          kind: "resolve-work-request",
          requestId: recorded.requestId,
          expectedVersion,
          resolution: { kind: "approval", approved },
        });
      expect(await answer(true, recorded.version)).toEqual({
        status: "failure",
        failure: { code: "unavailable", message: refusal },
      });
      const pending = projection.lookup(ids.request)?.request;
      if (pending === undefined) throw new Error("Missing pending request.");
      expect(pending).toMatchObject({ status: "pending" });
      expect(pending.delivery).toBeUndefined();
      expect(await answer(false, pending.version)).toMatchObject({
        status: "ok",
        request: { status: "resolved", resolution: { kind: "approval", approved: false } },
      });
    } finally {
      release();
    }
  });
});

describe("an agent's ask to plan first or to leave Plan", () => {
  const exitPlan = {
    ...approvalDetail,
    action: "ExitPlanMode",
    description: "Claude finished planning and asks to leave Plan.",
    levelChange: { to: "auto-accept-edits", plan: "1. Edit src/main.ts" },
  } as const;

  const enterPlan = {
    ...approvalDetail,
    action: "EnterPlanMode",
    description: "Claude asks to plan first.",
    levelChange: { to: "plan" },
  } as const;

  function recordLevelChange(
    service: WorkRequestService,
    detail: typeof exitPlan | typeof enterPlan = exitPlan,
  ) {
    const recorded = service.record({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "exit-plan-1",
      detail,
    });
    if (recorded.status !== "ok") throw new Error("setup failed");
    return recorded.request;
  }

  it("moves the thread as the person who answered before the provider hears yes, then ends the turn", async () => {
    const order: Array<string> = [];
    const paired = Schema.decodeUnknownSync(EventActor)({
      kind: "remote-device",
      actorId: ids.actor,
      deviceId: "99999999-9999-4999-8999-999999999999",
    });
    const { service } = createService({
      providerSessions: {
        answerApproval: async (input) => {
          order.push(`provider:${String(input.approved)}`);
        },
      },
      levelChanges: {
        change: (input) => {
          order.push(`level:${input.kind}:${input.actor.kind}`);
          return { status: "changed" };
        },
        endTurn: () => order.push("end-turn"),
      },
    });
    const request = recordLevelChange(service);

    const result = await service.resolve(
      {
        kind: "resolve-work-request",
        requestId: request.requestId,
        expectedVersion: request.version,
        resolution: { kind: "approval", approved: true },
      },
      undefined,
      paired,
    );

    expect(result.status).toBe("ok");
    expect(order).toEqual(["level:exit-plan:remote-device", "provider:true", "end-turn"]);
  });

  function inPlaceHarness(inPlace: "applied" | "refused" | "failed") {
    const order: Array<string> = [];
    const harness = createService({
      providerSessions: {
        answerApproval: async (input) => {
          order.push(`provider:${String(input.approved)}`);
        },
        changeLevelInPlace: async () => {
          order.push("in-place");
          return { status: inPlace };
        },
      },
      levelChanges: {
        change: (input) => {
          order.push(`level:${input.kind}`);
          return { status: "changed" };
        },
        endTurn: () => order.push("end-turn"),
        enteredPlanInPlace: () => order.push("entered-plan"),
      },
    });
    return { ...harness, order };
  }

  it("enters Plan inside the running turn where the provider can hold its session to Plan", async () => {
    const { service, order } = inPlaceHarness("applied");
    const request = recordLevelChange(service, enterPlan);

    const result = await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: true },
    });

    expect(result).toMatchObject({ status: "ok", request: { levelChangeApplied: "in-place" } });
    expect(order).toEqual(["level:enter-plan", "in-place", "entered-plan", "provider:true"]);
  });

  it("ends the turn when the provider fails to enter Plan in place", async () => {
    const { service, order } = inPlaceHarness("failed");
    const request = recordLevelChange(service, enterPlan);

    const result = await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: true },
    });

    expect(result).toMatchObject({ status: "ok", request: { levelChangeApplied: "next-turn" } });
    expect(order).toEqual(["level:enter-plan", "in-place", "provider:true", "end-turn"]);
  });

  it("ends the turn on leaving Plan without trying an in-place change", async () => {
    const { service, order } = inPlaceHarness("applied");
    const request = recordLevelChange(service);

    const result = await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: true },
    });

    expect(result).toMatchObject({ status: "ok", request: { levelChangeApplied: "next-turn" } });
    expect(order).toEqual(["level:exit-plan", "provider:true", "end-turn"]);
  });

  it("leaves the ask waiting when the host cannot change the level, and tells the provider nothing", async () => {
    const answerApproval = vi.fn(async () => undefined);
    const { service, projection } = createService({
      providerSessions: { answerApproval },
      levelChanges: {
        change: () => ({ status: "refused", message: "The thread's level could not be changed." }),
        endTurn: () => undefined,
      },
    });
    const request = recordLevelChange(service);

    const result = await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: true },
    });

    expect(result).toMatchObject({ status: "failure", failure: { code: "conflict" } });
    expect(answerApproval).not.toHaveBeenCalled();
    expect(projection.lookup(request.requestId)?.request.status).toBe("pending");
  });

  it("changes nothing for a stale answer", async () => {
    const change = vi.fn(() => ({ status: "changed" as const }));
    const answerApproval = vi.fn(async () => undefined);
    const { service } = createService({
      providerSessions: { answerApproval },
      levelChanges: { change, endTurn: () => undefined },
    });
    const request = recordLevelChange(service);

    const result = await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: (request.version + 1) as typeof request.version,
      resolution: { kind: "approval", approved: true },
    });

    expect(result).toMatchObject({ status: "failure", failure: { code: "stale" } });
    expect(change).not.toHaveBeenCalled();
    expect(answerApproval).not.toHaveBeenCalled();
  });

  it("moves the level back when the provider never hears the answer, so a retry can apply it again", async () => {
    const levels: Array<string> = [];
    let fail = true;
    const { service, projection } = createService({
      providerSessions: {
        answerApproval: async () => {
          if (fail) throw new Error("provider unreachable");
        },
      },
      levelChanges: {
        change: (input) => {
          levels.push(input.kind);
          return { status: "changed" };
        },
        endTurn: () => levels.push("end-turn"),
      },
    });
    const request = recordLevelChange(service);
    const answer = (expectedVersion: typeof request.version) =>
      service.resolve({
        kind: "resolve-work-request",
        requestId: request.requestId,
        expectedVersion,
        resolution: { kind: "approval", approved: true },
      });

    await answer(request.version);
    expect(levels).toEqual(["exit-plan", "enter-plan"]);
    const pending = projection.lookup(request.requestId)?.request;
    expect(pending?.status).toBe("pending");

    fail = false;
    const retried = await answer(pending?.version ?? request.version);
    expect(retried.status).toBe("ok");
    expect(levels).toEqual(["exit-plan", "enter-plan", "exit-plan", "end-turn"]);
  });

  it("keeps the level and the turn when the person says no", async () => {
    const change = vi.fn(() => ({ status: "changed" as const }));
    const endTurn = vi.fn();
    const { service } = createService({ levelChanges: { change, endTurn } });
    const request = recordLevelChange(service);

    await service.resolve({
      kind: "resolve-work-request",
      requestId: request.requestId,
      expectedVersion: request.version,
      resolution: { kind: "approval", approved: false },
    });

    expect(change).not.toHaveBeenCalled();
    expect(endTurn).not.toHaveBeenCalled();
  });
});
