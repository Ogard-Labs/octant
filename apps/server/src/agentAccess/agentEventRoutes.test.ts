import { createHmac, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  EventActor,
  EventEnvelope,
  decodeFolderlessAttempt,
  decodeNativeHarnessApproval,
  decodeNativeHarnessQuestion,
  decodeNativeHarnessSlotCandidate,
  type FolderlessAttempt,
} from "@octant/contracts";
import {
  answerFolderlessTurnQuestion,
  transitionFolderlessAttempt,
} from "@octant/domain/folderless-thread-policy";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { registerNativeHarnessEvents } from "../harness/nativeHarnessEvents";
import { NativeHarnessSessionStore } from "../harness/nativeHarnessSessionStore";
import { nodeServe } from "../nodeServe";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite } from "../persistence/sqlitePort";
import { AgentEventRoutes, type AgentEventAccess } from "./agentEventRoutes";
import { AgentEventWebhooks, webhookOrigins } from "./agentEventWebhooks";
import { AGENT_EVENTS_VERSION, AgentMilestoneEvents } from "./agentMilestoneEvents";

const grantId = "grant";
const threadId = "10000000-0000-4000-8000-000000000001";
const otherThread = "10000000-0000-4000-8000-000000000002";
const versionMeta = "io.modelcontextprotocol/protocolVersion";
const name = "thread.turn_settled";
const time = Date.parse("2026-11-23T12:00:00.000Z");
const callback = "https://receiver.example/updates";
const key = Buffer.alloc(32, 3);
const secret = "whsec_" + key.toString("base64");
const decode = Schema.decodeUnknownSync(EventEnvelope);

/** A folderless attempt as the turn runner starts one, on the test's thread. */
function folderlessAttempt(): FolderlessAttempt {
  const at = new Date(time).toISOString();
  return decodeFolderlessAttempt({
    id: randomUUID(),
    turnId: randomUUID(),
    threadId,
    providerInstanceId: randomUUID(),
    providerSessionId: randomUUID(),
    modelId: "model",
    contextManifestId: randomUUID(),
    outcome: "streaming",
    responseRefs: [],
    citationIds: [],
    createdAt: at,
    updatedAt: at,
  });
}

function setup(
  options: { readonly legacy?: boolean; readonly webhook?: boolean; readonly echo?: boolean } = {},
) {
  const rows: Array<EventEnvelope> = [];
  const listeners = new Set<() => void>();
  const grant = new AbortController();
  const posts: Array<{
    readonly body: Record<string, unknown>;
    readonly headers: Readonly<Record<string, string>>;
  }> = [];
  const journal = {
    headSequence: () => rows.length,
    replay: ({
      afterSequence,
      limit,
    }: {
      readonly afterSequence: number;
      readonly limit: number;
    }) => rows.slice(afterSequence, afterSequence + limit),
    replayAggregate: (cursor: {
      readonly aggregateType: string;
      readonly aggregateId: string;
      readonly afterVersion: number;
      readonly limit: number;
    }) =>
      rows
        .filter(
          (row) =>
            row.aggregateType === cursor.aggregateType &&
            row.aggregateId === cursor.aggregateId &&
            row.aggregateVersion > cursor.afterVersion,
        )
        .slice(0, cursor.limit),
    subscribeCommitted: (wake: () => void) => {
      listeners.add(wake);
      return () => {
        listeners.delete(wake);
      };
    },
  };
  const events = new AgentMilestoneEvents(
    journal,
    () => key,
    () => time,
  );
  const webhooks = new AgentEventWebhooks(
    events,
    webhookOrigins(
      options.webhook ? JSON.stringify({ [grantId]: [new URL(callback).origin] }) : undefined,
    ),
    async (_url, body, headers) => {
      posts.push({ body: JSON.parse(body), headers });
      return { status: 200, body: options.echo === false ? "{}" : body };
    },
    () => time,
  );
  const routes = new AgentEventRoutes(events, webhooks, options.legacy ?? false);
  const readable = new Set([threadId]);
  const grantReads = { now: true };
  const access: AgentEventAccess = {
    grantId,
    grantSignal: grant.signal,
    allowed: true,
    canRead: (id) => readable.has(id),
    readsThreads: () => grantReads.now,
  };
  const append = (
    thread: string,
    eventName: string,
    payload: unknown,
    occurredAt = time,
    aggregateType = "thread.checkout",
  ) => {
    const sequence = rows.length + 1;
    rows.push(
      decode({
        eventId: randomUUID(),
        globalSequence: sequence,
        aggregateType,
        aggregateId: thread,
        aggregateVersion:
          rows.filter((row) => row.aggregateType === aggregateType && row.aggregateId === thread)
            .length + 1,
        eventName,
        eventVersion: 1,
        hostId: "local",
        correlationId: randomUUID(),
        actor: { kind: "system", actorId: randomUUID() },
        occurredAt: new Date(occurredAt).toISOString(),
        payload,
      }),
    );
    for (const wake of listeners) wake();
  };
  const record = (thread: string, state = "completed", occurredAt = time) => {
    append(
      thread,
      "thread.checkout.runtime-work-updated@1",
      {
        work: {
          kind: "provider-turn",
          threadId: thread,
          state,
          id: "turn-" + (rows.length + 1),
          transcript: "private",
        },
      },
      occurredAt,
    );
  };
  const recordChat = (attempt: Record<string, unknown>) => {
    append(
      threadId,
      "thread.text.attempt-updated@1",
      { attempt: { threadId, ...attempt } },
      time,
      "thread.text",
    );
  };
  const call = (
    method: string,
    args: Record<string, unknown> = {},
    tweaks: {
      readonly eventName?: string | null;
      readonly stdioDraft?: boolean;
      readonly access?: AgentEventAccess;
    } = {},
  ) => {
    const headers = new Headers({ accept: "application/json, text/event-stream" });
    const selectedName =
      tweaks.eventName === undefined
        ? typeof args.name === "string"
          ? args.name
          : name
        : tweaks.eventName;
    if (!tweaks.stdioDraft) {
      headers.set("mcp-protocol-version", AGENT_EVENTS_VERSION);
      headers.set("mcp-method", method);
      if (selectedName !== null && method !== "events/list") headers.set("mcp-name", selectedName);
    }
    const params = {
      ...(method === "events/list" ? {} : { name, arguments: { threadId } }),
      ...(tweaks.stdioDraft ? {} : { _meta: { [versionMeta]: AGENT_EVENTS_VERSION } }),
      ...args,
    };
    const chosenAccess = tweaks.access ?? access;
    return routes.handle({
      request: new Request("https://host.example/mcp", { method: "POST", headers }),
      id: 1,
      method,
      params,
      access: chosenAccess,
      compatibility: routes.compatibility(chosenAccess),
    });
  };
  return {
    call,
    append,
    record,
    recordChat,
    grant,
    grantReads,
    readable,
    posts,
    access,
    listeners,
    journal,
    routes,
  };
}

async function frame(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const next = await reader.read();
  if (next.done) throw new Error("Closed before the next frame");
  return JSON.parse(new TextDecoder().decode(next.value).split("data: ")[1] ?? "");
}

describe("Octant MCP Events", () => {
  it("boots a filtered cursor, replays authorized milestones, and scopes cursors to the grant", async () => {
    const host = setup();
    host.record(threadId);
    const first = await (await host.call("events/poll")).json();
    expect(first.result).toMatchObject({ resultType: "complete", events: [], truncated: false });
    host.record(otherThread);
    host.record(threadId, "running");
    host.record(threadId, "failed");
    const next = await (await host.call("events/poll", { cursor: first.result.cursor })).json();
    expect(next.result.events).toEqual([
      {
        eventId: expect.stringMatching(/^evt_/),
        name,
        timestamp: new Date(time).toISOString(),
        data: { threadId, turnId: "turn-4", status: "failed" },
      },
    ]);
    const fromOtherGrant = await (
      await host.call(
        "events/poll",
        { cursor: first.result.cursor },
        {
          access: { ...host.access, grantId: "other" },
        },
      )
    ).json();
    expect(fromOtherGrant.result).toMatchObject({ events: [], truncated: true });
    const restored = new AgentMilestoneEvents(
      host.journal,
      () => key,
      () => time,
    );
    const oneThread = { grantId, name, threadIds: [threadId], readable: () => true } as const;
    expect(restored.position(oneThread, next.result.cursor)).toEqual({
      sequence: 4,
      truncated: false,
    });
    const forbidden = await (
      await host.call("events/poll", { arguments: { threadId: otherThread } })
    ).json();
    expect(forbidden.error.code).toBe(-32024);
  });

  it("delivers fresh milestones in the poll that skips rows older than the age limit", async () => {
    const host = setup();
    const first = await (await host.call("events/poll")).json();
    host.record(threadId, "completed", time - 4_000);
    host.record(threadId, "failed", time - 1_000);
    const next = await (
      await host.call("events/poll", {
        cursor: first.result.cursor,
        maxAgeMs: 2_000,
      })
    ).json();
    expect(next.result).toMatchObject({
      truncated: true,
      hasMore: false,
      events: [{ data: { threadId, turnId: "turn-2", status: "failed" } }],
    });
  });

  it("publishes the Chat question's request id and omits waiting attempts without a question", async () => {
    const host = setup();
    const event = { name: "thread.input_required" };
    const first = await (await host.call("events/poll", event)).json();
    const attempt = { id: randomUUID(), turnId: randomUUID(), outcome: "waiting" };
    host.recordChat(attempt);
    host.recordChat({
      ...attempt,
      pendingQuestion: { requestId: "provider-question-1", prompt: "Which test runner?" },
    });
    const next = await (
      await host.call("events/poll", { ...event, cursor: first.result.cursor })
    ).json();
    expect(next.result.events).toEqual([
      {
        eventId: expect.stringMatching(/^evt_/),
        name: event.name,
        timestamp: new Date(time).toISOString(),
        data: { threadId, requestId: "provider-question-1", kind: "question" },
      },
    ]);
  });

  it("uses the folderless turn id from the transcript for settled milestones", async () => {
    const host = setup();
    const first = await (await host.call("events/poll")).json();
    const turnId = randomUUID();
    host.recordChat({ id: randomUUID(), turnId, outcome: "completed" });
    const next = await (await host.call("events/poll", { cursor: first.result.cursor })).json();
    expect(next.result.events).toMatchObject([{ data: { threadId, turnId, status: "completed" } }]);
  });

  it("rejects missing or mismatched routing headers on the strict route", async () => {
    const host = setup();
    for (const eventName of [null, "other"]) {
      const response = await host.call("events/poll", {}, { eventName });
      expect(response.status).toBe(400);
      expect((await response.json()).error.code).toBe(-32020);
    }
    const catalog = await (await host.call("events/list")).json();
    expect(
      catalog.result.events.every(
        (event: { delivery: string[] }) => event.delivery.join() === "poll,push",
      ),
    ).toBe(true);
  });

  it("streams committed milestones and closes a revoked grant's stream", async () => {
    const host = setup();
    const response = await host.call("events/stream");
    const reader = response.body?.getReader();
    if (reader === undefined) throw new Error("Expected an event stream");
    expect(await frame(reader)).toMatchObject({
      method: "notifications/events/active",
      params: {
        _meta: { "io.modelcontextprotocol/subscriptionId": 1 },
      },
    });
    host.record(threadId);
    expect(await frame(reader)).toMatchObject({
      method: "notifications/events/event",
      params: { name, data: { threadId } },
    });
    host.grant.abort();
    expect(await frame(reader)).toMatchObject({ method: "notifications/events/terminated" });
    expect(await frame(reader)).toMatchObject({ id: 1, result: { resultType: "complete" } });
    expect((await reader.read()).done).toBe(true);
    expect(host.listeners.size).toBe(0);
  });

  it("reclaims slots from revoked streams even when their readers are stalled", async () => {
    const host = setup();
    const streams = await Promise.all(Array.from({ length: 8 }, () => host.call("events/stream")));
    const replacement = new AbortController();
    try {
      const access = { ...host.access, grantSignal: replacement.signal };
      const atLimit = await host.call("events/stream", {}, { access });
      expect((await atLimit.json()).error.code).toBe(-32025);
      host.grant.abort();
      const reopened = await host.call("events/stream", {}, { access });
      try {
        expect(reopened.headers.get("content-type")).toBe("text/event-stream");
      } finally {
        await reopened.body?.cancel();
      }
    } finally {
      replacement.abort();
      await Promise.all(streams.map((response) => response.body?.cancel()));
    }
  });

  it("reuses a subscription slot when an HTTP client disconnects", async () => {
    const host = setup();
    const occupying = await Promise.all(
      Array.from({ length: 7 }, () => host.call("events/stream")),
    );
    const abort = new AbortController();
    const server = await nodeServe({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) =>
        host.routes.handle({
          request,
          id: 1,
          method: "events/stream",
          params: {
            name,
            arguments: { threadId },
            _meta: { [versionMeta]: AGENT_EVENTS_VERSION },
          },
          access: host.access,
          compatibility: false,
        }),
    });
    try {
      const response = await fetch(server.url, {
        method: "POST",
        headers: {
          accept: "text/event-stream",
          "mcp-protocol-version": AGENT_EVENTS_VERSION,
          "mcp-method": "events/stream",
          "mcp-name": name,
        },
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(3_000)]),
      });
      const reader = response.body?.getReader();
      if (reader === undefined) throw new Error("Expected an event stream");
      expect(await frame(reader)).toMatchObject({ method: "notifications/events/active" });
      const atLimit = await host.call("events/stream");
      expect((await atLimit.json()).error.code).toBe(-32025);
      abort.abort();
      await expect
        .poll(async () => {
          const reopened = await host.call("events/stream");
          await reopened.body?.cancel();
          return reopened.headers.get("content-type");
        })
        .toBe("text/event-stream");
    } finally {
      abort.abort();
      await server.stop(true);
      await Promise.all(occupying.map((response) => response.body?.cancel()));
    }
  });

  it.each([false, true])(
    "verifies and signs webhook deliveries with compatibility %s",
    async (legacy) => {
      const host = setup({ webhook: true, legacy });
      const delivery = { mode: "webhook", url: callback, secret };
      const subscribed = await (
        await host.call("events/subscribe", { delivery }, { stdioDraft: legacy })
      ).json();
      expect(subscribed.result).toMatchObject({
        id: expect.stringMatching(/^sub_/),
        truncated: false,
      });
      expect(host.posts[0]?.body).toMatchObject({
        type: "verification",
        challenge: expect.any(String),
      });
      host.record(threadId);
      await expect.poll(() => host.posts.length).toBe(2);
      const posted = host.posts[1];
      if (posted === undefined) throw new Error("Expected a webhook delivery");
      const id = posted.headers["webhook-id"];
      if (legacy) expect(id).toBe(posted.body["eventId"]);
      else expect(id).toMatch(/^msg_event_/);
      expect(posted.headers["x-mcp-subscription-id"]).toBe(subscribed.result.id);
      const timestamp = posted.headers["webhook-timestamp"];
      expect(posted.headers["webhook-signature"]).toBe(
        "v1," +
          createHmac("sha256", key)
            .update(`${id}.${timestamp}.${JSON.stringify(posted.body)}`)
            .digest("base64"),
      );
      const refreshed = await (
        await host.call("events/subscribe", { delivery }, { stdioDraft: legacy })
      ).json();
      expect(refreshed.result.id).toBe(subscribed.result.id);
      const removed = await (
        await host.call(
          "events/unsubscribe",
          {
            delivery: { url: callback },
          },
          { stdioDraft: legacy },
        )
      ).json();
      expect(removed.result).toEqual({ resultType: "complete" });
      host.record(threadId);
      expect(host.posts).toHaveLength(2);
      expect(host.listeners.size).toBe(0);
    },
  );

  it("restricts callbacks to the grant's approved destination and requires proof of consent", async () => {
    const host = setup({ webhook: true, echo: false });
    const denied = await (
      await host.call("events/subscribe", {
        delivery: { mode: "webhook", url: "https://other.example/updates", secret },
      })
    ).json();
    expect(denied.error.code).toBe(-32024);
    expect(host.posts).toHaveLength(0);
    const invalid = await (
      await host.call("events/subscribe", {
        delivery: { mode: "webhook", url: callback, secret },
      })
    ).json();
    expect(invalid.error).toMatchObject({ code: -32027, data: { reason: "challenge_failed" } });
    expect(host.listeners.size).toBe(0);
  });
});

describe("Octant MCP Events: stopped turns, settled asks and pull request wakes", () => {
  const several = "thread.milestones";
  const pollAll = async (
    host: ReturnType<typeof setup>,
    params: Record<string, unknown>,
    record: () => void,
  ) => {
    const first = await (await host.call("events/poll", params)).json();
    expect(first.result).toBeDefined();
    record();
    const next = await (
      await host.call("events/poll", { ...params, cursor: first.result.cursor, maxEvents: 64 })
    ).json();
    return next.result.events as ReadonlyArray<{
      readonly eventId: string;
      readonly name: string;
      readonly data: Record<string, unknown>;
    }>;
  };
  const folderTurn = (host: ReturnType<typeof setup>, status: string, carried?: true) =>
    host.append(
      threadId,
      "thread.folder.turn-updated@1",
      { threadId, turnId: "work-turn-" + status, status, ...(carried ? { carried } : {}) },
      time,
      "thread.folder",
    );
  const operation = (host: ReturnType<typeof setup>, thread: string, event: unknown) =>
    host.append(thread, "thread.checkout.operation-event-recorded@1", { threadId: thread, event });
  const watchWoke = (
    host: ReturnType<typeof setup>,
    thread: string,
    result: "started" | "refused" | "unmarked" = "started",
  ) =>
    host.append(
      thread,
      "checkout.project-pull-request-watch-recorded@1",
      {
        target: {
          projectId: "20000000-0000-4000-8000-000000000001",
          repositoryOwner: "owner",
          repositoryName: "name",
          number: 12,
        },
        threadId: thread,
        change: {
          kind: "woke",
          headSha: "abc123",
          wake: 1,
          signals: [
            { kind: "checks-failed", key: "abc123" },
            { kind: "behind", key: "abc123" },
            { kind: "checks-failed", key: "abc124" },
          ],
          result,
        },
      },
      time,
      "code-project-pull-request-switches",
    );

  it("lists five event types and one that follows several, each with an optional list of threads", async () => {
    const host = setup();
    const catalog = await (await host.call("events/list")).json();
    const events = catalog.result.events as ReadonlyArray<{
      readonly name: string;
      readonly inputSchema: {
        readonly properties: Record<string, unknown>;
        readonly required?: unknown;
      };
    }>;
    expect(events.map((event) => event.name)).toEqual([
      "thread.turn_settled",
      "thread.input_required",
      "thread.turn_stopped",
      "thread.input_resolved",
      "thread.pull_request_wake",
      several,
    ]);
    for (const event of events) {
      expect(event.inputSchema.properties).toHaveProperty("threadIds");
      expect(event.inputSchema.required).toBeUndefined();
    }
    expect(events[5]?.inputSchema.properties).toHaveProperty("types");
  });

  it("publishes a stopped turn for an interrupted folderless attempt, a cancelled folder turn and an interrupted checkout turn", async () => {
    const host = setup();
    const folderlessTurn = randomUUID();
    const events = await pollAll(host, { name: "thread.turn_stopped" }, () => {
      host.recordChat({ id: randomUUID(), turnId: folderlessTurn, outcome: "interrupted" });
      // A retry runs the same turn again, and it can stop again.
      host.recordChat({ id: randomUUID(), turnId: folderlessTurn, outcome: "interrupted" });
      folderTurn(host, "cancelled");
      folderTurn(host, "cancelled", true);
      folderTurn(host, "completed");
      host.record(threadId, "interrupted");
      host.record(threadId, "ambiguous");
    });
    expect(events.map((event) => event.data)).toEqual([
      { threadId, turnId: folderlessTurn, reason: "interrupted" },
      { threadId, turnId: folderlessTurn, reason: "interrupted" },
      { threadId, turnId: "work-turn-cancelled", reason: "cancelled" },
      { threadId, turnId: "turn-6", reason: "interrupted" },
    ]);
    expect(new Set(events.map((event) => event.eventId)).size).toBe(4);
  });

  it("publishes resolved input for a Code approval its turn left open, as it does for its request", async () => {
    const host = setup();
    const events = await pollAll(host, { name: "thread.input_resolved" }, () => {
      operation(host, threadId, {
        kind: "input-settled",
        ask: "approval",
        requestId: "left-approval",
        resolution: "unanswered",
      });
    });
    expect(events.map((event) => event.data)).toEqual([
      { threadId, requestId: "left-approval", kind: "approval" },
    ]);
  });

  it("publishes a worker's request to the person, and its end, but nothing of one only its coordinator saw", async () => {
    const host = setup();
    const toPerson = randomUUID();
    const passedOn = randomUUID();
    const toCoordinator = randomUUID();
    const commit = () => {
      const raise = (escalationId: string, asks: "person" | "coordinator") =>
        host.append(threadId, "coordinator.escalation-raised@1", {
          escalationId,
          asks,
          summary: "Drop the staging table?",
        });
      const settle = (escalationId: string, asked: "person" | "coordinator") =>
        host.append(threadId, "coordinator.escalation-settled@1", {
          escalationId,
          outcome: "coordinator-answered",
          asked,
        });
      raise(toPerson, "person");
      raise(passedOn, "coordinator");
      raise(toCoordinator, "coordinator");
      host.append(threadId, "coordinator.escalation-passed-on@1", {
        escalationId: passedOn,
        reason: "coordinator-did-not-answer",
      });
      settle(toPerson, "person");
      settle(passedOn, "person");
      settle(toCoordinator, "coordinator");
    };
    const asked = await pollAll(host, { name: "thread.input_required" }, commit);
    const ended = await pollAll(host, { name: "thread.input_resolved" }, commit);
    for (const events of [asked, ended]) {
      expect(events.map((event) => event.data)).toEqual([
        { threadId, requestId: toPerson, kind: "question" },
        { threadId, requestId: passedOn, kind: "question" },
      ]);
      expect(JSON.stringify(events)).not.toContain("staging table");
    }
  });

  it("publishes an answered Work request, a settled Code approval and a settled harness ask as resolved input", async () => {
    const host = setup();
    const events = await pollAll(host, { name: "thread.input_resolved" }, () => {
      const request = { requestId: "work-request", threadId, detail: { kind: "approval" } };
      host.append(threadId, "thread.folder.request-recorded@1", { kind: "requested", request });
      host.append(threadId, "thread.folder.request-recorded@1", { kind: "resolved", request });
      operation(host, threadId, {
        kind: "approval-answered",
        approvalId: "code-approval",
        decision: "approved",
      });
    });
    expect(events.map((event) => event.data)).toEqual([
      { threadId, requestId: "work-request", kind: "approval" },
      { threadId, requestId: "code-approval", kind: "approval" },
    ]);
  });

  it("publishes resolved input for a harness approval and question the session store settles, each once", () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-agent-events-"));
    try {
      const at = new Date(time).toISOString();
      const connection = openSqlite(join(directory, "events.sqlite3"));
      applyMigrations(connection, MIGRATIONS, () => at);
      const journal = new Journal({
        connection,
        registry: registerNativeHarnessEvents(new EventRegistry()),
        projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
        clock: () => at,
      });
      const sessions = new NativeHarnessSessionStore({
        journal,
        uuid: randomUUID,
        actor: Schema.decodeUnknownSync(EventActor)({ kind: "local-user", actorId: randomUUID() }),
        clock: () => at,
      });
      sessions.ensure({
        threadId,
        mode: "code",
        leadSlotId: "default" as never,
        lead: decodeNativeHarnessSlotCandidate({
          hostId: randomUUID(),
          providerInstanceId: randomUUID(),
          modelId: "frontier-large",
        }),
      });
      const approvalId = randomUUID();
      const questionId = randomUUID();
      sessions.askApproval(
        threadId,
        decodeNativeHarnessApproval({
          id: approvalId,
          toolName: "write",
          summary: "write: summary.md",
          approvalClass: "file-writes",
          status: "pending",
          askedAt: at,
        }),
      );
      sessions.askQuestion(
        threadId,
        decodeNativeHarnessQuestion({
          id: questionId,
          prompt: "Which branch?",
          options: [],
          status: "pending",
          askedAt: at,
        }),
      );
      sessions.settleApproval(threadId, approvalId as never, { status: "denied" });
      sessions.settleQuestion(threadId, questionId as never, { status: "cancelled" });

      const feed = new AgentMilestoneEvents(journal, () => key);
      const { entries } = feed.batch(
        { grantId, name: "thread.input_resolved", readable: () => true },
        0,
        100,
      );
      expect(entries.map((entry) => entry.event.data)).toEqual([
        { threadId, requestId: approvalId, kind: "approval" },
        { threadId, requestId: questionId, kind: "question" },
      ]);
      connection.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("publishes resolved input for an answered Chat question, a Chat question its attempt left unanswered and a settled Code provider question, once each", async () => {
    const host = setup();
    const response = await host.call("events/stream", { name: "thread.input_resolved" });
    const reader = response.body?.getReader();
    if (reader === undefined) throw new Error("Expected an event stream");
    expect(await frame(reader)).toMatchObject({ method: "notifications/events/active" });
    // The rows a folderless turn really writes: it parks on a question, the person
    // answers, it parks on a second one, and it is cancelled while it waits.
    const updatedAt = new Date(time).toISOString() as FolderlessAttempt["updatedAt"];
    const park = (attempt: FolderlessAttempt, requestId: string): FolderlessAttempt =>
      decodeFolderlessAttempt({
        ...transitionFolderlessAttempt(attempt, { outcome: "waiting", updatedAt }),
        pendingQuestion: { requestId, prompt: "Which?", options: [] },
      });
    const asked = park(folderlessAttempt(), "answered-question");
    const answered = answerFolderlessTurnQuestion(asked, {
      turnId: asked.turnId,
      attemptId: asked.id,
      requestId: "answered-question",
      answer: "A",
      answeredAt: updatedAt,
    });
    const waiting = park(answered, "left-question");
    const cancelled = transitionFolderlessAttempt(waiting, { outcome: "cancelled", updatedAt });
    expect(cancelled.pendingQuestion).toBeUndefined();
    for (const attempt of [asked, answered, waiting, cancelled]) host.recordChat(attempt);
    operation(host, threadId, {
      kind: "input-settled",
      ask: "question",
      requestId: "code-question",
      resolution: "answered",
    });
    const received: Array<unknown> = [];
    for (let index = 0; index < 3; index += 1) received.push((await frame(reader)).params.data);
    expect(received).toEqual([
      { threadId, requestId: "answered-question", kind: "question" },
      { threadId, requestId: "left-question", kind: "question" },
      { threadId, requestId: "code-question", kind: "question" },
    ]);
    await reader.cancel();
  });

  it("publishes one resolved input for a question an ended attempt lists as answered after its answered row was never written", async () => {
    const host = setup();
    const updatedAt = new Date(time).toISOString() as FolderlessAttempt["updatedAt"];
    const asked = decodeFolderlessAttempt({
      ...transitionFolderlessAttempt(folderlessAttempt(), { outcome: "waiting", updatedAt }),
      pendingQuestion: { requestId: "lost-answer", prompt: "Which?", options: [] },
    });
    const answered = answerFolderlessTurnQuestion(asked, {
      turnId: asked.turnId,
      attemptId: asked.id,
      requestId: "lost-answer",
      answer: "A",
      answeredAt: updatedAt,
    });
    const events = await pollAll(host, { name: "thread.input_resolved" }, () => {
      host.recordChat(asked);
      // The answered row failed to write; the turn still ends from memory.
      host.recordChat(transitionFolderlessAttempt(answered, { outcome: "completed", updatedAt }));
    });
    expect(events.map((event) => event.data)).toEqual([
      { threadId, requestId: "lost-answer", kind: "question" },
    ]);
  });

  it("publishes a pull request watch wake that started the thread and a merge wake-up as a pull request wake, and no wake that started nothing", async () => {
    const host = setup();
    const events = await pollAll(host, { name: "thread.pull_request_wake" }, () => {
      watchWoke(host, threadId, "refused");
      watchWoke(host, threadId, "unmarked");
      watchWoke(host, threadId);
      host.append(
        threadId,
        "thread-wakeup.changed@1",
        {
          change: "fired",
          wakeup: {
            id: "30000000-0000-4000-8000-000000000001",
            threadId,
            schedule: { kind: "pull-request-merged", repository: "owner/name", number: 7 },
          },
        },
        time,
        "thread-wakeup",
      );
      host.append(
        threadId,
        "thread-wakeup.changed@1",
        {
          change: "fired",
          wakeup: {
            id: "30000000-0000-4000-8000-000000000002",
            threadId,
            schedule: { kind: "delay" },
          },
        },
        time,
        "thread-wakeup",
      );
    });
    expect(events.map((event) => event.data)).toMatchObject([
      { threadId, repository: "owner/name", number: 12, signals: ["checks-failed", "behind"] },
      { threadId, repository: "owner/name", number: 7, signals: ["merged"] },
    ]);
  });

  it("publishes only a fired GitLab merge wait with its full path and no prompt", async () => {
    const host = setup();
    const repository = `team/${"a".repeat(255)}/app`;
    const wakeup = {
      id: randomUUID(),
      threadId,
      mode: "code",
      providerToolName: "octant_pull_request",
      prompt: "Private follow-up.",
      humanSchedule: "When !7 merges",
      createdAt: new Date(time).toISOString(),
      nextFireAt: new Date(time).toISOString(),
      schedule: {
        kind: "pull-request-merged",
        forge: "gitlab",
        host: "gitlab.example",
        projectId: randomUUID(),
        repository,
        number: 7,
        mergeRequestId: "302",
        bindingKey: "binding",
      },
    };
    const events = await pollAll(host, { name: "thread.pull_request_wake" }, () => {
      host.append(
        threadId,
        "thread-wakeup.changed@2",
        { change: "scheduled", wakeup: { ...wakeup, status: "pending" } },
        time,
        "thread-wakeup",
      );
      host.append(
        threadId,
        "thread-wakeup.changed@2",
        { change: "fired", wakeup: { ...wakeup, status: "ended", endedReason: "fired" } },
        time,
        "thread-wakeup",
      );
    });
    expect(events.map((event) => event.data)).toEqual([
      {
        threadId,
        repository,
        number: 7,
        signals: ["merged"],
        summary: `${repository}!7: it merged.`,
      },
    ]);
  });

  it("carries a summary written from the pull request and its signal kinds on a pull request wake", async () => {
    const host = setup();
    const events = await pollAll(host, { name: "thread.pull_request_wake" }, () =>
      watchWoke(host, threadId),
    );
    expect(events[0]?.data["summary"]).toBe(
      "owner/name#12: checks failed and the branch is behind its base.",
    );
  });

  it("still publishes only completed and failed turns as settled", async () => {
    const host = setup();
    const events = await pollAll(host, {}, () => {
      host.record(threadId, "completed");
      host.record(threadId, "interrupted");
      host.record(threadId, "failed");
      folderTurn(host, "cancelled");
    });
    expect(events.map((event) => event.data["status"])).toEqual(["completed", "failed"]);
  });

  it("keeps a cursor from a one-thread subscription working", async () => {
    const host = setup();
    const first = await (await host.call("events/poll")).json();
    host.record(threadId);
    const asList = await (
      await host.call("events/poll", {
        arguments: { threadIds: [threadId] },
        cursor: first.result.cursor,
      })
    ).json();
    expect(asList.result).toMatchObject({ truncated: false, events: [{ data: { threadId } }] });
    const otherFilter = await (
      await host.call("events/poll", { arguments: {}, cursor: first.result.cursor })
    ).json();
    expect(otherFilter.result.truncated).toBe(true);
  });

  it("refuses a subscription that names a thread the grant cannot read", async () => {
    const host = setup();
    for (const args of [{ threadId: otherThread }, { threadIds: [threadId, otherThread] }]) {
      const refused = await (await host.call("events/poll", { arguments: args })).json();
      expect(refused.error.code).toBe(-32024);
    }
  });

  it("delivers several event types across several threads on one subscription", async () => {
    const host = setup();
    host.readable.add(otherThread);
    const params = {
      name: several,
      arguments: {
        threadIds: [otherThread, threadId],
        types: ["thread.turn_stopped", "thread.pull_request_wake", "thread.turn_stopped"],
      },
    };
    const events = await pollAll(host, params, () => {
      host.record(threadId, "interrupted");
      watchWoke(host, otherThread);
      host.record(otherThread, "completed");
    });
    expect(events.map((event) => [event.name, event.data["type"], event.data["threadId"]])).toEqual(
      [
        [several, "thread.turn_stopped", threadId],
        [several, "thread.pull_request_wake", otherThread],
      ],
    );
    // Delivered through the several-type entry, an event keeps its own type's id.
    const start = async (event: string) =>
      (await (await host.call("events/poll", { name: event })).json()).result.cursor as string;
    const cursors = [await start("thread.turn_stopped"), await start(several)] as const;
    host.record(threadId, "interrupted");
    const [single, through] = await Promise.all(
      [
        ["thread.turn_stopped", cursors[0]],
        [several, cursors[1]],
      ].map(
        async ([event, cursor]) =>
          (await (await host.call("events/poll", { name: event, cursor })).json()).result.events,
      ),
    );
    expect(through[0].eventId).toBe(single[0].eventId);
  });

  it("delivers events from every thread the grant may read when no thread is named", async () => {
    const host = setup();
    const thirdThread = "10000000-0000-4000-8000-000000000003";
    host.readable.add(thirdThread);
    const events = await pollAll(host, { name: "thread.turn_stopped", arguments: {} }, () => {
      host.record(threadId, "interrupted");
      host.record(otherThread, "interrupted");
      host.record(thirdThread, "interrupted");
    });
    expect(events.map((event) => event.data["threadId"])).toEqual([threadId, thirdThread]);
  });

  it("skips events from a thread the grant can no longer read without closing the subscription", async () => {
    const host = setup();
    host.readable.add(otherThread);
    const response = await host.call("events/stream", { name: name, arguments: {} });
    const reader = response.body?.getReader();
    if (reader === undefined) throw new Error("Expected an event stream");
    expect(await frame(reader)).toMatchObject({ method: "notifications/events/active" });
    host.readable.delete(otherThread);
    host.record(otherThread);
    host.record(threadId);
    expect(await frame(reader)).toMatchObject({
      method: "notifications/events/event",
      params: { data: { threadId } },
    });
    host.grantReads.now = false;
    host.record(threadId);
    expect(await frame(reader)).toMatchObject({ method: "notifications/events/terminated" });
    await reader.cancel();
  });
});
