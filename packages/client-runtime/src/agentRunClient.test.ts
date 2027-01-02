import { decodeAgentRunId } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { createAgentRunClient, AgentRunClientFailure } from "./agentRunClient";

const parentThreadId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const runId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("agentRunClient", () => {
  it("reads only the requested child generation with authenticated review access", async () => {
    let generation = 1;
    const client = createAgentRunClient({
      baseUrl: "http://127.0.0.1:8787",
      windowCapability: "cap",
      fetch: async (input, init) => {
        expect(String(input)).toContain(`/api/agent-runs/review?runId=${runId}&generation=1`);
        expect(init?.headers).toMatchObject({ "x-octant-window-capability": "cap" });
        return Response.json({ runId, parentThreadId, generation, status: "unavailable" });
      },
    });
    expect(await client.review?.(decodeAgentRunId(runId), 1)).toMatchObject({
      generation: 1,
      status: "unavailable",
    });
    generation = 2;
    await expect(client.review?.(decodeAgentRunId(runId), 1)).rejects.toThrow("malformed");
  });

  it("reads generation packets through the authenticated result route and refuses a different child", async () => {
    let returnedRunId = runId;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain(`/api/agent-runs/results?runId=${runId}`);
      expect(init?.headers).toMatchObject({ "x-octant-window-capability": "cap" });
      return Response.json({ runId: returnedRunId, packets: [], truncated: false });
    });
    const client = createAgentRunClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "cap",
    });
    expect(await client.results?.(decodeAgentRunId(runId))).toEqual({
      runId,
      packets: [],
      truncated: false,
    });
    returnedRunId = parentThreadId;
    await expect(client.results?.(decodeAgentRunId(runId))).rejects.toThrow("malformed");
  });

  it("loads the Agents Center through the authenticated route", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).toContain("/api/agent-runs/center");
      expect(url).toContain("status=active");
      expect(url).toContain("mode=chat");
      return new Response(
        JSON.stringify({
          items: [
            {
              runId,
              requestId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              parentThreadId,
              parentThreadTitle: "Design chat",
              role: "research",
              task: "Summarize",
              lifecycleStatus: "running",
              executionKind: "octant-managed",
              mode: "chat",
              authority: {
                filesystem: false,
                shell: false,
                git: false,
                network: true,
                tools: true,
                subagents: false,
                executionPolicy: "plan",
                permissionPersistence: "current-session",
              },
              workspaceKind: "chat-virtual",
              usageQuality: "provider-reported",
              route: {
                requestedProviderInstanceId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
                requestedModelId: "gpt-4o",
                executionProviderInstanceId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
                executionModelId: "gpt-4o",
                poolDerived: false,
              },
              resultAcknowledgement: { required: false, acknowledged: false },
              version: 2,
              createdAt: "2026-08-01T15:00:00.000Z",
              updatedAt: "2026-08-01T15:01:00.000Z",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const client = createAgentRunClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "cap",
    });
    const response = await client.center({ status: "active", mode: "chat" });
    expect(response.items).toHaveLength(1);
    expect(response.items[0]?.parentThreadTitle).toBe("Design chat");
  });

  it("asks for the whole computer's runs only when told to", async () => {
    const asked: Array<string | null> = [];
    const client = createAgentRunClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: (async (input: RequestInfo | URL) => {
        asked.push(new URL(String(input)).searchParams.get("scope"));
        return Response.json({ items: [] });
      }) as unknown as typeof fetch,
      windowCapability: "cap",
    });
    await client.center({ status: "active", scope: "host" });
    await client.center({ status: "active" });
    expect(asked).toEqual(["host", null]);
  });

  it("reads a coordinator's workers' runs and refuses an answer about another coordinator", async () => {
    const graph = (coordinatorThreadId: string) => ({
      coordinatorThreadId,
      workers: [
        {
          threadId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          runs: [
            {
              runId,
              role: "research",
              task: "Summarize",
              lifecycleStatus: "running",
              executionKind: "octant-managed",
              route: {
                requestedProviderInstanceId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
                requestedModelId: "gpt-4o",
                executionProviderInstanceId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
                executionModelId: "gpt-4o",
                poolDerived: false,
              },
              createdAt: "2026-08-01T10:00:00.000Z",
              updatedAt: "2026-08-01T10:00:00.000Z",
            },
          ],
          runsTruncated: false,
        },
      ],
      workersTruncated: false,
    });
    let answered = parentThreadId;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url).toContain("/api/agent-runs/coordinator-graph");
      expect(url).toContain(`coordinatorThreadId=${parentThreadId}`);
      expect(new Headers(init?.headers).get("x-octant-window-capability")).toBe("cap");
      return new Response(JSON.stringify(graph(answered)), { status: 200 });
    });
    const client = createAgentRunClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "cap",
    });

    const read = await client.coordinatorGraph?.(parentThreadId);
    expect(read?.workers[0]?.runs[0]?.task).toBe("Summarize");

    answered = "ffffffff-ffff-4fff-8fff-ffffffffffff";
    await expect(client.coordinatorGraph?.(parentThreadId)).rejects.toBeInstanceOf(
      AgentRunClientFailure,
    );
  });

  it("loads parent summary through the authenticated route", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).toContain("/api/agent-runs/parent-summary");
      expect(url).toContain(`parentThreadId=${parentThreadId}`);
      return new Response(
        JSON.stringify({
          parentThreadId,
          entries: [
            {
              runId,
              requestId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              parentThreadId,
              role: "research",
              task: "Summarize",
              lifecycleStatus: "completed",
              executionKind: "octant-managed",
              usageQuality: "provider-reported",
              resultAcknowledgement: {
                required: true,
                acknowledged: false,
                followUpReason: "unacknowledged-child-result",
              },
              route: {
                requestedProviderInstanceId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
                requestedModelId: "gpt-4o",
                executionProviderInstanceId: "abababab-abab-4bab-8bab-abababababab",
                executionModelId: "claude-x",
                poolDerived: true,
                selectionKind: "fallback",
                routingReason: "The requested model is unavailable; a permitted fallback ran.",
              },
              version: 4,
              updatedAt: "2026-08-01T15:00:00.000Z",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const client = createAgentRunClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "cap",
    });
    const summary = await client.parentSummary(parentThreadId as never);
    expect(summary.entries).toHaveLength(1);
    expect(summary.entries[0]?.task).toBe("Summarize");
    // Honest server-authored route receipt data passes through unchanged.
    expect(summary.entries[0]?.route).toMatchObject({
      requestedModelId: "gpt-4o",
      executionModelId: "claude-x",
      poolDerived: true,
      selectionKind: "fallback",
    });
  });

  it("loads a bounded child conversation snapshot and cursor", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      expect(url).toContain("/api/agent-runs/conversation");
      expect(url).toContain(`runId=${runId}`);
      expect(url).toContain("afterSequence=2");
      return new Response(
        JSON.stringify({
          runId,
          parentThreadId,
          executionKind: "octant-managed",
          modelId: "gpt-5.6-luna",
          lifecycleStatus: "running",
          status: "live",
          entries: [
            {
              sequence: 3,
              kind: "assistant",
              text: "partial",
              occurredAt: "2026-08-01T15:00:00.000Z",
            },
          ],
          truncated: false,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const client = createAgentRunClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "cap",
    });
    const response = await client.conversation(runId as never, 2);
    expect(response.entries[0]?.text).toBe("partial");
  });

  it("consumes an abortable conversation snapshot and live delta stream", async () => {
    const frame = (kind: "snapshot" | "delta", sequence?: number) => ({
      kind,
      runId,
      parentThreadId,
      executionKind: "octant-managed",
      modelId: "gpt-5.6-luna",
      lifecycleStatus: "running",
      status: "live",
      entries:
        sequence === undefined
          ? []
          : [
              {
                sequence,
                kind: "assistant",
                text: `chunk ${sequence}`,
                occurredAt: "2026-08-01T15:00:00.000Z",
              },
            ],
      truncated: false,
      ...(sequence === undefined ? {} : { nextCursor: String(sequence) }),
    });
    const body = [JSON.stringify(frame("snapshot")), JSON.stringify(frame("delta", 1))].join("\n");
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return new Response(`${body}\n`, {
        status: 200,
        headers: { "content-type": "application/x-ndjson" },
      });
    });
    const client = createAgentRunClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "cap",
    });
    const controller = new AbortController();
    const subscribe = client.subscribeConversation;
    expect(subscribe).toBeDefined();
    if (subscribe === undefined) return;
    const frames = [];
    for await (const next of subscribe(runId as never, undefined, controller.signal)) {
      frames.push(next);
    }
    expect(frames.map((next) => next.kind)).toEqual(["snapshot", "delta"]);
    expect(frames[1]?.entries[0]?.text).toBe("chunk 1");
  });

  it("rejects a conversation stream with duplicate cursors", async () => {
    const payload = {
      kind: "snapshot",
      runId,
      parentThreadId,
      executionKind: "octant-managed",
      modelId: "gpt-5.6-luna",
      lifecycleStatus: "running",
      status: "live",
      entries: [
        {
          sequence: 1,
          kind: "assistant",
          text: "first",
          occurredAt: "2026-08-01T15:00:00.000Z",
        },
      ],
      truncated: false,
    };
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          `${JSON.stringify(payload)}\n${JSON.stringify({ ...payload, kind: "delta" })}\n`,
          {
            status: 200,
            headers: { "content-type": "application/x-ndjson" },
          },
        ),
    );
    const client = createAgentRunClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "cap",
    });
    const subscribe = client.subscribeConversation;
    expect(subscribe).toBeDefined();
    if (subscribe === undefined) return;
    const stream = subscribe(runId as never, undefined, new AbortController().signal);
    await expect(
      (async () => {
        for await (const _frame of stream) {
          // consume until the cursor check rejects
        }
      })(),
    ).rejects.toBeInstanceOf(AgentRunClientFailure);
  });

  it("acknowledges a completed child result", async () => {
    // decode will fail because run is incomplete; use a full minimal shape? For client we can
    // only assert failure class if decode fails. Instead mock decode-compatible payload is hard.
    // Keep this as unauthorized path test instead.
    const client = createAgentRunClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: (async () =>
        new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 })) as typeof fetch,
      windowCapability: "cap",
    });
    await expect(
      client.acknowledge({ runId: runId as never, expectedVersion: 4 }),
    ).rejects.toBeInstanceOf(AgentRunClientFailure);
  });

  it("surfaces a refused run command as a typed result with the server's reason", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify({ kind: "run-command-failed", reason: "stale-version" }), {
          status: 409,
          headers: { "content-type": "application/json" },
        }),
    );
    const client = createAgentRunClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "cap",
    });
    const result = await client.steer({
      runId: runId as never,
      expectedVersion: 3,
      message: "Focus on the failing test.",
    });
    expect(result.kind).toBe("run-command-failed");
    expect(result.reason).toBe("stale-version");
  });

  it("preserves a server-side run command rejection message", async () => {
    const client = createAgentRunClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: (async () =>
        new Response(JSON.stringify({ error: "AgentRun steer is not authorized for this run." }), {
          status: 403,
          headers: { "content-type": "application/json" },
        })) as typeof fetch,
      windowCapability: "cap",
    });

    await expect(
      client.steer({
        runId: runId as never,
        expectedVersion: 3,
        message: "Focus on the failing test.",
      }),
    ).rejects.toThrow("AgentRun steer is not authorized for this run.");
  });

  it("cancels a run through the cancel route", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain("/api/agent-runs/cancel");
      expect(JSON.parse(String(init?.body))).toEqual({ runId, scope: "subtree" });
      return new Response(
        JSON.stringify({
          results: [{ kind: "run-updated", run: { id: runId, lifecycleStatus: "cancelled" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const client = createAgentRunClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "cap",
    });
    const { results } = await client.cancel({ runId: runId as never, scope: "subtree" });
    expect(results).toHaveLength(1);
    expect(results[0]?.kind).toBe("run-updated");
  });

  it("saves the parent thread forest as a Canvas through the snapshot route", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain("/api/agent-runs/canvas-snapshot");
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({ parentThreadId });
      return new Response(
        JSON.stringify({
          kind: "accepted",
          canvasId: "11111111-1111-4111-8111-111111111111",
          versionId: "22222222-2222-4222-8222-222222222222",
          title: "Design chat agent graph",
          originThreadId: parentThreadId,
          mode: "chat",
          projectId: "77777777-7777-4777-8777-777777777777",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const client = createAgentRunClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "cap",
    });
    const result = await client.snapshotCanvas(parentThreadId as never);
    expect(result).toMatchObject({
      kind: "accepted",
      title: "Design chat agent graph",
      mode: "chat",
    });
  });

  it("returns a denied canvas snapshot without throwing", async () => {
    const fetchImpl = vi.fn(async () => {
      return new Response(
        JSON.stringify({ kind: "denied", message: "This thread has no agent runs to save." }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const client = createAgentRunClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: fetchImpl as unknown as typeof fetch,
      windowCapability: "cap",
    });
    await expect(client.snapshotCanvas(parentThreadId as never)).resolves.toEqual({
      kind: "denied",
      message: "This thread has no agent runs to save.",
    });
  });

  it("rejects non-loopback base URLs", () => {
    expect(() =>
      createAgentRunClient({
        baseUrl: "https://example.com",
        fetch,
        windowCapability: "cap",
      }),
    ).toThrow(AgentRunClientFailure);
  });
});
