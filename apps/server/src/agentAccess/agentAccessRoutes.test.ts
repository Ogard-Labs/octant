import { DEFAULT_AGENT_GRANT_LIMITS, decodeAgentGrant, type AgentGrant } from "@octant/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAgentAccessListenerRouteHandler } from "./agentAccessRoutes";
import type { AgentAccessService } from "./agentAccessService";
import type { AgentSessionDependencies } from "./agentAccessSession";

const projectId = "64000000-0000-4000-8000-000000000002";

const grant: AgentGrant = decodeAgentGrant({
  grantId: "64000000-0000-4000-8000-000000000001",
  scopeId: "64000000-0000-4000-8000-000000000003",
  name: "Stream agent",
  scope: {
    projects: [projectId],
    modes: ["code"],
    highestLevel: "ask-first",
    threads: "own",
    tools: ["start_work", "read_thread"],
    limits: DEFAULT_AGENT_GRANT_LIMITS,
    direct: true,
  },
  state: "active",
  generation: 1,
  keys: [],
  createdAt: "2026-11-11T10:00:00.000Z",
  expiresAt: "2026-12-11T10:00:00.000Z",
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Agent access SSE route cleanup", () => {
  it("stops keepalives on client disconnect and ignores late tool completion without throwing", async () => {
    vi.useFakeTimers();
    const grantAbort = new AbortController();
    const pendingProjectList = Promise.withResolvers<ReadonlyArray<never>>();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval");
      const service = {
        authenticate: () => ({ kind: "authenticated" as const, grant, signal: grantAbort.signal }),
        readActive: () => grant,
        projectIsActive: () => true,
      } as unknown as AgentAccessService;
      const session = {
        createWindow: async () => {
          await pendingProjectList.promise;
          return {
            windowId: "64000000-0000-4000-8000-000000000099",
            capability: "cap",
          };
        },
        revokeWindow: () => {},
        fetch: async () => Response.json({ active: [], archived: [] }),
        baseUrl: "http://127.0.0.1:13773",
        threadProject: () => undefined,
        projectName: () => "Repo",
        recordThreadStarted: () => {},
        takeTurn: () => true,
        grantOwnedThreads: () => new Set<string>(),
      } as unknown as AgentSessionDependencies;

      const handler = createAgentAccessListenerRouteHandler({
        service,
        session,
        version: "0.0.0-test",
      });
      const response = await handler(
        new Request("https://192.168.1.20:8443/api/agent-access/mcp", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "text/event-stream",
            authorization: "Bearer oak_test",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "start_work", arguments: { prompt: "Fix build", mode: "code" } },
          }),
        }),
        { sourceClass: "lan-private" },
      );

      expect(response?.status).toBe(200);
      expect(response?.headers.get("content-type")).toBe("text/event-stream");
      const reader = response?.body?.getReader();
      if (reader === undefined) throw new Error("Expected SSE body reader.");

      // Client disconnects before the tool call finishes.
      await reader.cancel();
      expect(clearIntervalSpy).toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);

      // Resolving the tool call after disconnect must not enqueue/close a cancelled controller.
      pendingProjectList.resolve([]);
      await Promise.resolve();
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
