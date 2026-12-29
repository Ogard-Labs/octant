import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import Ajv from "ajv";
import {
  AGENT_PROOF_HEADER,
  DEFAULT_AGENT_GRANT_LIMITS,
  decodeAgentGrant,
  type AgentGrant,
} from "@octant/contracts";
import { agentProofHeader, agentProofPayload } from "@octant/domain";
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

  it("emits a sanitized terminal JSON-RPC -32001 error on mid-stream revocation for an ordinary SSE call like list_projects", async () => {
    const grantAbort = new AbortController();
    const enteredProjectsRead = Promise.withResolvers<void>();
    const releaseProjectsRead = Promise.withResolvers<void>();
    const projectsGrant = decodeAgentGrant({
      ...grant,
      scope: { ...grant.scope, tools: ["list_projects"] },
    });
    const service = {
      authenticate: () => ({
        kind: "authenticated" as const,
        grant: projectsGrant,
        signal: grantAbort.signal,
      }),
      readActive: () => (grantAbort.signal.aborted ? undefined : projectsGrant),
      projectIsActive: () => true,
      threadOwner: () => undefined,
      recordThreadStarted: () => undefined,
      threadsOf: () => [],
      takeTurn: () => true,
      holdTurnStart: () => ({ startingAlready: 0, release: () => undefined }),
      noteTurnThread: () => undefined,
      turnThreadsOf: () => [],
      recordTurnSent: () => undefined,
    } as unknown as AgentAccessService;
    const session: AgentSessionDependencies = {
      service,
      hostId: () => "30000000-0000-4000-8000-000000000001",
      threadProject: () => undefined,
      threadAccess: () => undefined,
      markOutsideContent: () => undefined,
      dispatch: async ({ request }) => {
        if (new URL(request.url).pathname === "/api/projects/bootstrap") {
          enteredProjectsRead.resolve();
          await releaseProjectsRead.promise;
          return Response.json({ active: [], archived: [], availability: [], memory: [] });
        }
        return Response.json({ message: "Not found" }, { status: 404 });
      },
    };

    const handler = createAgentAccessListenerRouteHandler({
      service,
      session,
      version: "0.0.0-test",
    });
    const requestId = "req-list-projects-42";
    const response = await handler(
      new Request("https://192.168.1.20:8443/api/agent-access/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: "Bearer oak_test",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: requestId,
          method: "tools/call",
          params: { name: "list_projects", arguments: {} },
        }),
      }),
      { sourceClass: "lan-private" },
    );

    // SSE headers are already committed while list_projects is in flight.
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("text/event-stream");
    await enteredProjectsRead.promise;

    // Revoke the grant mid-stream -> must emit sanitized JSON-RPC -32001 error and close cleanly.
    grantAbort.abort();
    const raw = await response?.text();
    releaseProjectsRead.resolve();

    const dataLines = (raw ?? "")
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => JSON.parse(line.slice("data:".length).trim()) as Record<string, unknown>);
    expect(dataLines).toEqual([
      {
        jsonrpc: "2.0",
        id: requestId,
        error: { code: -32001, message: "unauthorized" },
      },
    ]);
  });
});

describe("Agent access structured results, output schemas, grant narrowing, and deep links", () => {
  const threadA = "64000000-0000-4000-8000-000000000011";
  const threadB = "64000000-0000-4000-8000-000000000012";
  const hostId = "30000000-0000-4000-8000-000000000001";
  const at = "2026-11-11T10:00:00.000Z";

  function makeGrantHandler(sourceGrant: AgentGrant) {
    const grantAbort = new AbortController();
    const cursorKey = randomBytes(32);
    const service = {
      authenticate: () => ({
        kind: "authenticated" as const,
        grant: sourceGrant,
        signal: grantAbort.signal,
      }),
      readActive: () => sourceGrant,
      projectIsActive: (id: string) => id === projectId,
      threadOwner: (id: string) =>
        id === threadA || id === threadB
          ? { grantId: String(sourceGrant.grantId), mode: "code" as const }
          : undefined,
      recordThreadStarted: () => undefined,
      threadsOf: () => [],
      takeTurn: () => true,
      holdTurnStart: () => ({ startingAlready: 0, release: () => undefined }),
      noteTurnThread: () => undefined,
      turnThreadsOf: () => [],
      recordTurnSent: () => undefined,
    } as unknown as AgentAccessService;
    const session: AgentSessionDependencies = {
      service,
      hostId: () => hostId,
      threadProject: (id) => (id === threadA || id === threadB ? { projectId } : undefined),
      threadAccess: (id) =>
        id === threadA || id === threadB
          ? {
              kind: "code",
              modelId: "model",
              executionPolicy: "approval-gated",
              autoApprove: false,
              fullAccessSandbox: false,
            }
          : undefined,
      markOutsideContent: () => undefined,
      dispatch: async ({ request }) => {
        const path = new URL(request.url).pathname;
        if (path === "/api/projects/bootstrap") {
          return Response.json({
            active: [
              {
                id: projectId,
                name: "Repo",
                type: "code",
                lifecycle: "active",
                pinned: false,
                rank: "1/2",
                version: 1,
                createdAt: at,
                updatedAt: at,
                binding: { canonicalRoot: "/tmp/repo" },
                bindingRevisionId: "30000000-0000-4000-8000-000000000001",
                codeAccessPersistence: "current-session",
              },
            ],
            archived: [],
            availability: [],
            memory: [],
          });
        }
        if (path === "/api/code/navigation") {
          const mkThread = (id: string, title: string) => ({
            id,
            projectId,
            bindingRevisionId: "30000000-0000-4000-8000-000000000001",
            repositoryId: `repo_${"a".repeat(64)}`,
            checkoutId: "30000000-0000-4000-8000-000000000002",
            title,
            lifecycle: "active",
            providerInstanceId: "30000000-0000-4000-8000-000000000003",
            modelId: "model",
            executionPolicy: "approval-gated",
            permissionPersistence: "current-session",
            deliveryTarget: {
              branchIntent: "feature/test",
              remoteName: "origin",
              proposedBaseRepository: "acme/repo",
              proposedBaseBranch: "main",
              outcomeKind: "local-implementation",
              confirmedAt: at,
            },
            version: 1,
            createdAt: at,
            updatedAt: at,
          });
          return Response.json({
            threads: [mkThread(threadA, "First"), mkThread(threadB, "Second")],
            activity: [],
            runtime: [
              { threadId: threadA, executing: true },
              {
                threadId: threadB,
                executing: false,
                awaitingInput: true,
                awaitingKind: "approval",
              },
            ],
          });
        }
        return Response.json({ message: "Not found" }, { status: 404 });
      },
    };
    const handler = createAgentAccessListenerRouteHandler({
      service,
      session,
      version: "0.0.0-test",
      cursorKey,
    });
    return { handler };
  }

  it("omits addProject from granted start_work, validates structuredContent against advertised outputSchema, and includes local deep links only on loopback", async () => {
    const richGrant = decodeAgentGrant({
      ...grant,
      scope: {
        ...grant.scope,
        tools: ["start_work", "list_projects", "list_threads", "read_thread"],
      },
    });
    const { handler } = makeGrantHandler(richGrant);
    const ajv = new Ajv({ strict: false });

    // 1. Granted tools/list omits addProject and advertises outputSchema.
    const listToolsRes = await handler(
      new Request("http://127.0.0.1:13773/api/agent-access/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer oak_test",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      { sourceClass: "loopback" },
    );
    const listedBody = (await listToolsRes?.json()) as {
      result: { tools: Array<Record<string, unknown>> };
    };
    const startTool = listedBody.result.tools.find((t) => t["name"] === "start_work");
    expect(
      Object.keys(
        (startTool?.["inputSchema"] as { properties: Record<string, unknown> }).properties,
      ),
    ).not.toContain("addProject");
    const validateStartWorkInput = ajv.compile(
      startTool?.["inputSchema"] as Record<string, unknown>,
    );
    expect(validateStartWorkInput({ prompt: "Go", idempotencyKey: "valid-key-1234" })).toBe(true);
    expect(validateStartWorkInput({ prompt: "Go", idempotencyKey: "short" })).toBe(false);
    expect(validateStartWorkInput({ prompt: "Go", idempotencyKey: "has space 1234" })).toBe(false);
    const listThreadsSchema = listedBody.result.tools.find((t) => t["name"] === "list_threads")?.[
      "outputSchema"
    ] as Record<string, unknown>;
    const validateListThreads = ajv.compile(listThreadsSchema);

    // 2. Loopback list_threads returns structuredContent matching text + outputSchema, with openInOctant and nextCursor.
    const page1Res = await handler(
      new Request("http://127.0.0.1:13773/api/agent-access/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer oak_test",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "list_threads", arguments: { limit: 1 } },
        }),
      }),
      { sourceClass: "loopback" },
    );
    const page1 = (await page1Res?.json()) as {
      result: {
        content: Array<{ text: string }>;
        structuredContent: {
          threads: Array<{ threadId: string; status: string; openInOctant?: string }>;
          nextCursor?: string;
        };
      };
    };
    expect(validateListThreads(page1.result.structuredContent)).toBe(true);
    expect(JSON.parse(page1.result.content[0]?.text ?? "{}")).toEqual(
      page1.result.structuredContent,
    );
    expect(page1.result.structuredContent.threads).toEqual([
      expect.objectContaining({
        threadId: threadA,
        status: "running",
        openInOctant: `octant://code/thread/${threadA}`,
      }),
    ]);
    expect(typeof page1.result.structuredContent.nextCursor).toBe("string");

    // 3. Page 2 via cursor returns threadB without gaps or duplicates.
    const page2Res = await handler(
      new Request("http://127.0.0.1:13773/api/agent-access/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer oak_test",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "list_threads",
            arguments: { limit: 1, cursor: page1.result.structuredContent.nextCursor },
          },
        }),
      }),
      { sourceClass: "loopback" },
    );
    const page2 = (await page2Res?.json()) as {
      result: {
        structuredContent: {
          threads: Array<{ threadId: string; status: string; openInOctant?: string }>;
          nextCursor?: string;
        };
      };
    };
    expect(validateListThreads(page2.result.structuredContent)).toBe(true);
    expect(page2.result.structuredContent.threads).toEqual([
      expect.objectContaining({
        threadId: threadB,
        status: "waiting-for-person",
        openInOctant: `octant://code/thread/${threadB}`,
      }),
    ]);
    expect(page2.result.structuredContent.nextCursor).toBeUndefined();

    // 4. Remote LAN caller does NOT receive local openInOctant links and signed proof works cleanly.
    const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const bodyText = JSON.stringify({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "list_threads", arguments: { limit: 5 } },
    });
    const proofPayload = agentProofPayload({
      method: "POST",
      pathWithQuery: "/api/agent-access/mcp",
      bodyDigest: createHash("sha256").update(bodyText, "utf8").digest("hex"),
      timestamp: String(Date.now()),
      nonce: "nonce-1",
      hostId,
      grantId: String(richGrant.grantId),
      fingerprint: "a".repeat(64),
    });
    const sig = sign("sha256", Buffer.from(proofPayload, "utf8"), {
      key: pair.privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    const lanRes = await handler(
      new Request("https://192.168.1.20:8443/api/agent-access/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [AGENT_PROOF_HEADER]: agentProofHeader({
            grantId: String(richGrant.grantId),
            fingerprint: "a".repeat(64),
            timestamp: String(Date.now()),
            nonce: "nonce-1",
            signature: sig,
          }),
        },
        body: bodyText,
      }),
      { sourceClass: "lan-private" },
    );
    const lanBody = (await lanRes?.json()) as {
      result: { structuredContent: { threads: Array<{ openInOctant?: string }> } };
    };
    expect(validateListThreads(lanBody.result.structuredContent)).toBe(true);
    expect(
      lanBody.result.structuredContent.threads.every((row) => row.openInOctant === undefined),
    ).toBe(true);

    // 5. Failed tool call returns matching text and structured error category.
    const failRes = await handler(
      new Request("http://127.0.0.1:13773/api/agent-access/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer oak_test",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: { name: "list_threads", arguments: { cursor: "bad-cursor" } },
        }),
      }),
      { sourceClass: "loopback" },
    );
    const failBody = (await failRes?.json()) as {
      result: {
        isError: boolean;
        content: Array<{ text: string }>;
        structuredContent: { error: { category: string; message: string } };
      };
    };
    expect(failBody.result.isError).toBe(true);
    expect(failBody.result.structuredContent.error.category).toBe("invalid-argument");
    expect(failBody.result.structuredContent.error.message).toBe(failBody.result.content[0]?.text);
  });
});
