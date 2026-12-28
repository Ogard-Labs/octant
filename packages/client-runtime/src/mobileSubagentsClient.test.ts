import { describe, expect, it } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import {
  readMobileLiveTasks,
  readMobileSubagents,
  steerMobileSubagent,
  stopMobileLiveTasks,
  stopMobileSubagent,
} from "./mobileSubagentsClient";

const threadId = "70000000-0000-4000-8000-000000000001";
const runId = "70000000-0000-4000-8000-000000000002";
const provider = "70000000-0000-4000-8000-000000000004";
const at = "2026-11-26T08:00:00.000Z";
const later = "2026-11-26T08:05:21.000Z";

type Sent = {
  readonly path: string;
  readonly query?: string | undefined;
  readonly body: Record<string, unknown>;
};
function host(answer: (sent: Sent) => Response) {
  const sent: Sent[] = [];
  const transport: MobileRemoteTransport = {
    hostId: "host",
    authenticatedFetch: async ({ path, query, body }) => {
      const entry: Sent = {
        path,
        query,
        body: body === undefined ? {} : JSON.parse(String(body)),
      };
      sent.push(entry);
      return answer(entry);
    },
  };
  return { sent, transport };
}

const observed = {
  kind: "observed",
  observationId: "obs-1",
  parentThreadId: threadId,
  mode: "code",
  control: "stop",
  providerInstanceId: provider,
  sessionId: "70000000-0000-4000-8000-000000000003",
  childAgentId: "child-1",
  modelId: "claude-sonnet",
  task: "Search the codebase for callers",
  lifecycleStatus: "running",
  latestSummary: "Reading apps/server/src/checkoutThreadRoutes.ts",
  firstObservedAt: at,
  updatedAt: later,
  historyStatus: "partial",
  history: [],
};

describe("a thread's subagents on the phone", () => {
  it("lists the subagents Octant started and the ones the provider started in one list", async () => {
    const { sent, transport } = host(() =>
      Response.json({
        parentThreadId: threadId,
        entries: [
          {
            runId,
            task: "Condense group A areas",
            lifecycleStatus: "completed",
            route: { executionProviderInstanceId: provider, executionModelId: "opus" },
            normalizedReasoning: "medium",
            result: { reference: "r", text: "\nGroup A is done.\nMore detail", truncated: false },
            createdAt: at,
            updatedAt: later,
          },
        ],
        observations: [observed],
      }),
    );
    const read = await readMobileSubagents({ transport, threadId });
    expect(sent[0]).toMatchObject({
      path: "/api/agent-runs/parent-summary",
      query: `?parentThreadId=${threadId}`,
    });
    expect(read).toEqual({
      status: "listed",
      truncated: false,
      subagents: [
        {
          id: runId,
          origin: "octant-started",
          task: "Condense group A areas",
          status: "completed",
          providerInstanceId: provider,
          modelId: "opus",
          effort: "medium",
          latest: "Group A is done.",
          result: "\nGroup A is done.\nMore detail",
          startedAt: at,
          updatedAt: later,
          stoppable: false,
          steerable: false,
        },
        {
          id: "obs-1",
          origin: "provider-started",
          task: "Search the codebase for callers",
          status: "running",
          providerInstanceId: provider,
          modelId: "claude-sonnet",
          latest: "Reading apps/server/src/checkoutThreadRoutes.ts",
          startedAt: at,
          updatedAt: later,
          stoppable: true,
          steerable: false,
        },
      ],
    });
  });

  it("offers a note only to a running Octant-managed subagent and to a provider subagent whose turn takes a message", async () => {
    const run = (id: string, extra: Record<string, unknown>) => ({
      runId: id,
      task: `Task ${id}`,
      lifecycleStatus: "running",
      createdAt: at,
      updatedAt: later,
      ...extra,
    });
    const { transport } = host(() =>
      Response.json({
        parentThreadId: threadId,
        entries: [
          run("managed", { executionKind: "octant-managed", version: 4 }),
          run("native", { executionKind: "provider-native", version: 4 }),
          run("done", {
            executionKind: "octant-managed",
            version: 9,
            lifecycleStatus: "completed",
          }),
          run("unversioned", { executionKind: "octant-managed" }),
        ],
        observations: [
          { ...observed, observationId: "takes-note", steering: ["background", "message"] },
          { ...observed, observationId: "background-only", steering: ["background"] },
          {
            ...observed,
            observationId: "finished",
            steering: ["message"],
            lifecycleStatus: "completed",
          },
        ],
      }),
    );
    const read = await readMobileSubagents({ transport, threadId });
    if (read.status !== "listed") throw new Error("The subagents were not listed.");
    const steerable = Object.fromEntries(read.subagents.map((s) => [s.id, s.steerable]));
    expect(steerable).toEqual({
      managed: true,
      native: false,
      done: false,
      unversioned: false,
      "takes-note": true,
      "background-only": false,
      finished: false,
    });
    expect(read.subagents.find((s) => s.id === "managed")?.version).toBe(4);
  });

  it("sends a note to the run at the version the phone read, and to a provider subagent by its observation, returning the host's refusal", async () => {
    const { sent, transport } = host((request) => {
      if (request.path === "/api/agent-runs/steer") {
        return request.body.expectedVersion === 4
          ? Response.json({ kind: "run-updated" })
          : Response.json(
              { kind: "run-command-failed", reason: "stale-version", message: "Version moved." },
              { status: 409 },
            );
      }
      return request.body.observationId === "obs-1"
        ? Response.json({ status: "queued" })
        : Response.json({ status: "refused", reason: "not-live" }, { status: 409 });
    });
    const octant = { id: runId, origin: "octant-started", version: 4 } as const;
    expect(
      await steerMobileSubagent({ transport, threadId, subagent: octant, message: "Use pnpm." }),
    ).toEqual({ status: "sent" });
    expect(
      await steerMobileSubagent({
        transport,
        threadId,
        subagent: { ...octant, version: 3 },
        message: "Use pnpm.",
      }),
    ).toEqual({
      status: "refused",
      message: "This subagent changed since the phone read it. Try again.",
    });
    expect(
      await steerMobileSubagent({
        transport,
        threadId,
        subagent: { id: "obs-1", origin: "provider-started" },
        message: "Hold on.",
      }),
    ).toEqual({ status: "sent" });
    expect(
      await steerMobileSubagent({
        transport,
        threadId,
        subagent: { id: "obs-2", origin: "provider-started" },
        message: "Hold on.",
      }),
    ).toEqual({ status: "refused", message: "This subagent already finished." });
    expect(sent.map(({ path, body }) => ({ path, body }))[0]).toEqual({
      path: "/api/agent-runs/steer",
      body: { runId, expectedVersion: 4, message: "Use pnpm." },
    });
    expect(sent[2]).toMatchObject({
      path: "/api/agent-runs/observed/message",
      body: { parentThreadId: threadId, observationId: "obs-1", message: "Hold on." },
    });

    const offline: MobileRemoteTransport = {
      hostId: "host",
      authenticatedFetch: () => Promise.reject(new Error("offline")),
    };
    expect(
      await steerMobileSubagent({
        transport: offline,
        threadId,
        subagent: octant,
        message: "Hi",
      }),
    ).toEqual({ status: "refused", message: "The note was not sent. Nothing changed." });
  });

  it("says the computer refused rather than showing an empty list to a device it does not admit", async () => {
    const { transport } = host(() => Response.json({ error: "no" }, { status: 403 }));
    expect(await readMobileSubagents({ transport, threadId })).toEqual({ status: "refused" });
  });

  it("drops a provider subagent that names another thread", async () => {
    const { transport } = host(() =>
      Response.json({
        parentThreadId: threadId,
        entries: [],
        observations: [{ ...observed, parentThreadId: "70000000-0000-4000-8000-000000000009" }],
      }),
    );
    expect(await readMobileSubagents({ transport, threadId })).toEqual({
      status: "listed",
      subagents: [],
      truncated: false,
    });
  });

  it("cancels an Octant-started run alone and asks the turn to stop a provider-started one", async () => {
    const { sent, transport } = host((request) =>
      request.path === "/api/agent-runs/cancel"
        ? Response.json({ results: [{ kind: "run-updated" }] })
        : Response.json({ status: "refused", reason: "not-live" }),
    );
    expect(
      await stopMobileSubagent({
        transport,
        threadId,
        subagent: { id: runId, origin: "octant-started" },
      }),
    ).toEqual({ status: "stop-requested" });
    expect(
      await stopMobileSubagent({
        transport,
        threadId,
        subagent: { id: "obs-1", origin: "provider-started" },
      }),
    ).toEqual({ status: "refused", message: "This subagent already finished." });
    expect(sent.map(({ path, body }) => ({ path, body }))).toEqual([
      { path: "/api/agent-runs/cancel", body: { runId, scope: "self" } },
      {
        path: "/api/agent-runs/observed/stop",
        body: { parentThreadId: threadId, observationId: "obs-1" },
      },
    ]);
  });

  it("keeps those at work and the newest past its bound, and says some were left out", async () => {
    const run = (index: number, lifecycleStatus: string) => ({
      runId: `run-${index}`,
      task: `Task ${index}`,
      lifecycleStatus,
      createdAt: at,
      updatedAt: at,
    });
    // The computer lists runs oldest first; one started early still runs.
    const entries = [
      run(0, "running"),
      ...Array.from({ length: 99 }, (_, index) => run(index + 1, "completed")),
    ];
    const { transport } = host(() => Response.json({ parentThreadId: threadId, entries }));
    const read = await readMobileSubagents({ transport, threadId });
    if (read.status !== "listed") throw new Error("The subagents were not listed.");
    const ids = read.subagents.map((subagent) => subagent.id);
    expect(ids).toHaveLength(64);
    expect(ids).toContain("run-0");
    expect(ids).toContain("run-99");
    expect(ids).not.toContain("run-1");
    expect(read.truncated).toBe(true);
  });

  it("reads a thread's background tasks, and says so when the computer stopped none", async () => {
    const { sent, transport } = host(({ path }) =>
      path.endsWith("/stop")
        ? Response.json({ kind: "code-live-tasks-stopped", stopped: false })
        : Response.json({ threadId, tasks: [{ taskId: "t1" }], turnRunning: true }),
    );
    expect(await readMobileLiveTasks({ transport, mode: "code", threadId })).toEqual({
      status: "listed",
      tasks: [{ taskId: "t1" }],
      turnRunning: true,
    });
    expect(sent[0]).toMatchObject({ path: "/api/code-live-tasks", query: `?threadId=${threadId}` });
    expect(await stopMobileLiveTasks({ transport, mode: "code", threadId })).toMatchObject({
      status: "refused",
    });
  });
});
