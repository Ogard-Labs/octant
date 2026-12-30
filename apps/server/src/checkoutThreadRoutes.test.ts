import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { Schema } from "effect";
import { DeviceId, RemoteSessionId, decodeStableHostId } from "@octant/contracts/remote-access";
import { AGENT_ACCESS_ORIGIN } from "./clientPrincipal";
import { codeLanguageReferencesFixture } from "./checkout/codeLanguageReferencesTestFixtures";
import {
  HELD_STREAM_MEDIA_TYPE,
  decodeCodeCheckoutIdentity,
  decodeCodeEvidenceContentId,
  decodeThreadWithCheckout,
  decodeThreadId,
  decodeCodeOperationId,
  MAX_CODE_EVIDENCE_BATCH_ITEMS,
  decodeProject,
  decodeWindowId,
  type CheckoutThreadEventFrame,
  type CodeOperationEventFrame,
  type MessageSender,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { createRemoteDevicePrincipal, resolveLocalWindowPrincipal } from "./clientPrincipal";
import type { HubGrant } from "@octant/contracts";
import { MAX_HELD_STREAM_BLANK_LINES } from "./heldStream";
import { hubActScopeFromSpokeLink } from "./hub/hubActScope";
import type { ThreadReadState } from "@octant/domain/thread-read-policy";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { WindowAuthorityStore, WINDOW_AUTHORITY_TTL_MS } from "./windowAuthorityStore";
import {
  MAX_CODE_FILE_BODY_SIZE,
  MAX_CODE_NDJSON_LINE_BYTES,
  createCheckoutThreadRouteHandler,
} from "./checkoutThreadRoutes";
import { CodeOperationSnapshotRequiredError } from "./checkout/codeOperationService";
import { ProjectTerminalService } from "./checkout/projectTerminalService";
import type { CheckoutThreadRouteService } from "./checkoutThreadRoutes";

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const threadId = decodeThreadId("00000000-0000-4000-8000-000000000902");
const operationId = decodeCodeOperationId("00000000-0000-4000-8000-000000000909");
const checkoutId = "00000000-0000-4000-8000-000000000903";
const contentId = decodeCodeEvidenceContentId("00000000-0000-4000-8000-000000000904");
const projectId = "00000000-0000-4000-8000-000000000906";
const bindingRevisionId = "00000000-0000-4000-8000-000000000907";
const providerInstanceId = "00000000-0000-4000-8000-000000000908";
const now = "2026-07-20T22:00:00.000Z";
const digest = "a".repeat(64);
const repositoryId = `repo_${"b".repeat(64)}`;

const checkout = decodeCodeCheckoutIdentity({
  id: checkoutId,
  repositoryId,
  kind: "existing-worktree",
  availability: "available",
  head: { kind: "branch", name: "feature/phase-7", oid: "c".repeat(40) },
  observedAt: now,
});

const thread = decodeThreadWithCheckout({
  id: threadId,
  projectId,
  bindingRevisionId,
  repositoryId,
  checkoutId,
  title: "Authority foundation",
  lifecycle: "active",
  providerInstanceId,
  modelId: "model-a",
  executionPolicy: "full-access",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "feature/phase-7",
    remoteName: "origin",
    proposedBaseRepository: "octant/octant",
    proposedBaseBranch: "development",
    outcomeKind: "opened-pr",
    confirmedAt: now,
  },
  version: 1,
  createdAt: now,
  updatedAt: now,
});

const frame = {
  threadId,
  sequence: 42,
  event: { kind: "thread-updated" as const, thread: { ...thread, version: 2 } },
} as CheckoutThreadEventFrame;

describe("Code routes", () => {
  it("authenticates before invoking bootstrap or reading a command body", async () => {
    const bootstrap = vi.fn();
    const route = routeFixture({ bootstrap });

    const response = await route(new Request("http://127.0.0.1/api/code/bootstrap"));
    expect(response?.status).toBe(401);
    expect(bootstrap).not.toHaveBeenCalled();

    const command = new Request("http://127.0.0.1/api/code/commands", {
      method: "POST",
      body: "{}",
    });
    const bodyRead = vi.spyOn(command, "arrayBuffer");
    expect((await route(command))?.status).toBe(401);
    expect(bodyRead).not.toHaveBeenCalled();
  });

  it("keeps the paired forge account read closed to local windows, agents and other device sessions", async () => {
    const path = "/api/code/forge-accounts";
    const route = routeFixture();
    expect((await route(new Request("http://127.0.0.1" + path)))?.status).toBe(401);
    expect((await route(request(path)))?.status).toBe(403);
    const deviceId = "00000000-0000-4000-8000-000000000915";
    for (const access of [
      { admittedBy: "host-person", origin: AGENT_ACCESS_ORIGIN },
      { admittedBy: "host-person", accessLevel: "read-only" },
      { admittedBy: "host-person", accessLevel: "approve-and-steer" },
      { admittedBy: "hub-roster" },
      {},
    ] as const) {
      const remote = request(path);
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: decodeStableHostId("00000000-0000-4000-8000-000000000914"),
          deviceId: Schema.decodeUnknownSync(DeviceId)(deviceId),
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: digest,
          sessionId: Schema.decodeUnknownSync(RemoteSessionId)(
            "00000000-0000-4000-8000-000000000916",
          ),
          ...access,
        }),
        scopeId: decodeWindowId(deviceId),
        abortSignal: new AbortController().signal,
      });
      expect((await route(remote))?.status).toBe(403);
    }
  });

  it("compares only a named Code message for a live person and refuses supplied trees", async () => {
    const query = { threadId, checkoutId, turnOperationId: operationId };
    const post = (fields = {}) =>
      request("/api/code/git/changes-since-message", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...query, ...fields }),
      });
    const answer = { status: "unavailable", explanation: "No checkpoint." };
    const readChangesSinceMessage = vi.fn(async () => answer);
    const route = routeFixture({ readChangesSinceMessage });
    for (const extra of [
      { windowId },
      { baseline: "a".repeat(40) },
      { checkoutRoot: "/elsewhere" },
    ])
      expect((await route(post(extra)))?.status).toBe(400);
    const deviceId = "00000000-0000-4000-8000-000000000915";
    for (const [admittedBy, accessLevel, origin] of [
      ["host-person", "read-only", "https://octant.invalid"],
      ["host-person", "full", AGENT_ACCESS_ORIGIN],
      ["hub-roster", "full", "https://octant.invalid"],
    ] as const) {
      const remote = post();
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: deviceId as never,
          credentialGeneration: 1,
          origin,
          admittedBy,
          accessLevel,
          protocolVersion: 1,
          capabilityDigest: digest,
          sessionId: "00000000-0000-4000-8000-000000000916" as never,
        }),
        scopeId: decodeWindowId(deviceId),
        abortSignal: new AbortController().signal,
      });
      expect((await route(remote))?.status).toBe(403);
    }
    expect(readChangesSinceMessage).not.toHaveBeenCalled();
    const response = await route(post());
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual(answer);
    expect(readChangesSinceMessage).toHaveBeenCalledWith(windowId, query, {
      signal: expect.any(AbortSignal),
      admissionCurrent: expect.any(Function),
    });
  });

  it("admits windows and directly paired readers to line attribution and refuses hub and agent sessions", async () => {
    const readLineAttribution = vi.fn(async () => ({
      status: "attributed",
      ranges: [],
      turns: [],
    }));
    const route = routeFixture({ readLineAttribution });
    const query = { threadId, checkoutId, path: "src/example.ts", startLine: 1, endLine: 3 };
    const path =
      "/api/code/files/line-attribution?query=" + encodeURIComponent(JSON.stringify(query));
    expect((await route(new Request("http://127.0.0.1" + path)))?.status).toBe(401);
    expect((await route(request(path)))?.status).toBe(200);
    expect(readLineAttribution).toHaveBeenLastCalledWith(
      windowId,
      query,
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    const deviceId = "00000000-0000-4000-8000-000000000915";
    function fromDevice(
      admittedBy: "host-person" | "hub-roster",
      origin = "https://octant.invalid",
    ) {
      const remote = request(path);
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: deviceId as never,
          credentialGeneration: 1,
          origin,
          admittedBy,
          accessLevel: "read-only",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000916" as never,
        }),
        scopeId: deviceId as never,
        abortSignal: new AbortController().signal,
      });
      return remote;
    }
    expect((await route(fromDevice("host-person")))?.status).toBe(200);
    expect(readLineAttribution).toHaveBeenLastCalledWith(deviceId, query, expect.anything());

    readLineAttribution.mockClear();
    expect((await route(fromDevice("hub-roster")))?.status).toBe(403);
    expect((await route(fromDevice("host-person", AGENT_ACCESS_ORIGIN)))?.status).toBe(403);
    expect((await route(request(path + "&windowId=" + windowId)))?.status).toBe(400);
    expect(
      (
        await route(
          request(
            "/api/code/files/line-attribution?query=" +
              encodeURIComponent(JSON.stringify({ ...query, path: "../elsewhere" })),
          ),
        )
      )?.status,
    ).toBe(400);
    expect(readLineAttribution).not.toHaveBeenCalled();
  });

  it("adds the host person's read position to Code bootstrap activity for their own window and gives a hub guest neither field", async () => {
    const threadId = "00000000-0000-4000-8000-000000000321";
    const bootstrap = vi.fn(async () => ({
      settings: settings(),
      threads: [],
      checkouts: [],
      activity: [{ threadId, lastSequence: 9 }],
    }));
    const route = routeFixture(
      { bootstrap },
      undefined,
      undefined,
      [],
      undefined,
      undefined,
      undefined,
      () => new Map([[threadId, { readThrough: 5, markedUnread: true }]]),
    );

    const own = await route(request("/api/code/bootstrap"));
    expect(await own?.json()).toMatchObject({
      activity: [{ threadId, lastSequence: 9, readThrough: 5, markedUnread: true }],
    });

    const guest = request("/api/code/bootstrap");
    bindPrincipalRouteContext(guest, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: "00000000-0000-4000-8000-000000000322" as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        admittedBy: "hub-roster",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000323" as never,
      }),
      scopeId: "00000000-0000-4000-8000-000000000322" as never,
      abortSignal: new AbortController().signal,
    });
    const refused = await (await route(guest))?.json();
    expect(refused.activity[0]).not.toHaveProperty("readThrough");
    expect(refused.activity[0]).not.toHaveProperty("markedUnread");
  });

  it("passes only the authenticated window identity to bootstrap", async () => {
    const bootstrap = vi.fn(async () => ({ settings: settings(), threads: [], checkouts: [] }));
    const route = routeFixture({ bootstrap });

    const response = await route(request("/api/code/bootstrap"));

    expect(response?.status).toBe(200);
    expect(bootstrap).toHaveBeenCalledWith(windowId);
  });

  it("answers Code settings to a window and a paired device without the thread list, and refuses a query", async () => {
    const readSettings = vi.fn(() => settings());
    const bootstrap = vi.fn();
    const route = routeFixture({ settings: readSettings, bootstrap });
    const deviceId = "00000000-0000-4000-8000-000000000915";
    const remote = request("/api/code/settings");
    bindPrincipalRouteContext(remote, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: deviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        admittedBy: "host-person",
        accessLevel: "read-only",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000916" as never,
      }),
      scopeId: deviceId as never,
      abortSignal: new AbortController().signal,
    });

    for (const asked of [request("/api/code/settings"), remote]) {
      const response = await route(asked);
      expect(response?.status).toBe(200);
      expect(await response?.json()).toEqual(settings());
    }
    expect((await route(request("/api/code/settings?include=threads")))?.status).toBe(400);
    expect((await route(new Request("http://127.0.0.1/api/code/settings")))?.status).toBe(401);
    expect(readSettings).toHaveBeenCalledTimes(2);
    expect(bootstrap).not.toHaveBeenCalled();
  });

  it("sends only the activity row advanced by an append and replaces planner metadata", async () => {
    const other = "00000000-0000-4000-8000-000000000903";
    let sequence = 1;
    const route = routeFixture({
      navigation: async () => ({
        threads: [thread, { ...thread, id: other }],
        runtime: [],
        activity: [
          { threadId, lastSequence: sequence },
          { threadId: other, lastSequence: 1 },
        ],
        plannerThreadIds: sequence === 1 ? [threadId] : [],
      }),
    });
    const start = await route(request("/api/code/navigation?changes=start"));
    const first = (await start?.json()) as { readonly cursor: string };
    expect(first).toMatchObject({ kind: "full", value: { plannerThreadIds: [threadId] } });
    sequence++;
    const next = await route(request(`/api/code/navigation?changes=${first.cursor}`));
    expect(await next?.json()).toMatchObject({
      kind: "delta",
      base: first.cursor,
      value: {
        threads: [],
        runtime: [],
        activity: [{ threadId, lastSequence: 2 }],
        plannerThreadIds: [],
      },
      removed: {},
      order: {},
    });
    expect((await route(request("/api/code/navigation?changes=start&other=1")))?.status).toBe(400);
  });

  it("passes only the authenticated window identity to navigation", async () => {
    const navigation = vi.fn(async () => ({ threads: [], activity: [], runtime: [] }));
    const bootstrap = vi.fn();
    const route = routeFixture({ bootstrap, navigation });

    const response = await route(request("/api/code/navigation"));

    expect(response?.status).toBe(200);
    expect(navigation).toHaveBeenCalledWith(windowId);
    expect(bootstrap).not.toHaveBeenCalled();
  });

  it("pages archived threads through the archive read and refuses a limit above 100 or a stray query", async () => {
    const archivedThreads = vi.fn(async () => ({ threads: [thread], nextCursor: "next" }));
    const route = routeFixture({ archivedThreads });

    const page = await route(request("/api/code/archived?limit=100&before=cursor-1"));
    const defaulted = await route(request("/api/code/archived"));

    expect(page?.status).toBe(200);
    expect(await page?.json()).toMatchObject({ nextCursor: "next" });
    expect(archivedThreads).toHaveBeenNthCalledWith(1, windowId, {
      limit: 100,
      before: "cursor-1",
    });
    expect(defaulted?.status).toBe(200);
    expect(archivedThreads).toHaveBeenNthCalledWith(2, windowId, { limit: 50 });
    for (const refused of [
      "/api/code/archived?limit=101",
      "/api/code/archived?limit=0",
      "/api/code/archived?limit=x",
      "/api/code/archived?extra=1",
    ]) {
      expect((await route(request(refused)))?.status).toBe(400);
    }
    expect(archivedThreads).toHaveBeenCalledTimes(2);
  });

  it("answers branches-to-push only for an authenticated local window and refuses remote, paired, and agent callers", async () => {
    const view = {
      branches: [
        {
          checkoutId,
          projectId,
          projectName: "Octant",
          branch: "feature/widgets",
          upstream: "origin/feature/widgets",
          commitsAhead: 2,
          threadId,
          threadTitle: "Authority foundation",
          observedAt: now,
        },
      ],
      observedAt: now,
    };
    const readBranchesToPush = vi.fn(async () => ({ status: "ready" as const, view }));
    const route = routeFixture({ branchesToPush: { read: readBranchesToPush } });

    expect((await route(new Request("http://127.0.0.1/api/code/branches-to-push")))?.status).toBe(
      401,
    );
    expect((await route(request("/api/code/branches-to-push", { method: "POST" })))?.status).toBe(
      400,
    );
    expect((await route(request("/api/code/branches-to-push?project=1")))?.status).toBe(400);

    const deviceId = "00000000-0000-4000-8000-000000000915";
    for (const [admittedBy, origin] of [
      ["host-person", "https://octant.invalid"],
      ["hub-roster", "https://octant.invalid"],
      ["host-person", AGENT_ACCESS_ORIGIN],
    ] as const) {
      const remote = request("/api/code/branches-to-push");
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: deviceId as never,
          credentialGeneration: 1,
          origin,
          admittedBy,
          accessLevel: "full",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000916" as never,
        }),
        scopeId: deviceId as never,
        abortSignal: new AbortController().signal,
      });
      expect((await route(remote))?.status).toBe(403);
    }
    expect(readBranchesToPush).not.toHaveBeenCalled();

    const response = await route(request("/api/code/branches-to-push"));
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual(view);
    expect(readBranchesToPush).toHaveBeenCalledWith(windowId, expect.any(AbortSignal));

    expect((await routeFixture()(request("/api/code/branches-to-push")))?.status).toBe(503);

    const failedRoute = routeFixture({
      branchesToPush: {
        read: async () => ({
          status: "failed",
          reason: "timeout",
          message: "Checking local branches timed out.",
        }),
      },
    });
    expect((await failedRoute(request("/api/code/branches-to-push")))?.status).toBe(504);
  });

  it("answers Code message search for the authenticated window and refuses any other query key, method, or a missing capability", async () => {
    const payload = {
      query: "parser",
      hits: [
        {
          threadId,
          operationId,
          title: "Parser fix",
          lifecycle: "archived",
          projectId,
          snippet: "fix the parser",
          matchRanges: [{ start: 8, end: 14 }],
        },
      ],
      truncated: true,
    };
    const searchTranscript = vi.fn(async () => payload);
    const route = routeFixture({ searchTranscript });

    const response = await route(request("/api/code/transcript-search?q=parser"));
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual(payload);
    expect(searchTranscript).toHaveBeenCalledWith(windowId, "parser");

    expect((await route(request("/api/code/transcript-search?q=a&limit=5")))?.status).toBe(400);
    expect(
      (await route(request("/api/code/transcript-search?q=a", { method: "POST" })))?.status,
    ).toBe(400);
    expect(
      (await route(new Request("http://127.0.0.1/api/code/transcript-search?q=a")))?.status,
    ).toBe(401);
    expect(searchTranscript).toHaveBeenCalledOnce();
    expect((await routeFixture()(request("/api/code/transcript-search?q=a")))?.status).toBe(503);
  });

  it("rejects malformed and oversized JSON commands within the one MiB envelope", async () => {
    const execute = vi.fn();
    const route = routeFixture({ execute }, 16);

    const malformed = await route(
      request("/api/code/commands", { method: "POST", body: "not-json" }),
    );
    const oversized = await route(
      request("/api/code/commands", {
        method: "POST",
        headers: { "content-length": "17", "content-type": "application/json" },
        body: "x".repeat(17),
      }),
    );

    expect(malformed?.status).toBe(400);
    expect(oversized?.status).toBe(413);
    expect(execute).not.toHaveBeenCalled();
  });

  it("streams managed checkout stages from the authenticated command while creation is pending", async () => {
    const gate = Promise.withResolvers<void>();
    const failure = { category: "waiting", message: "Worktree is pending recovery." };
    const execute = vi.fn<CheckoutThreadRouteService["execute"]>(
      async (_window, _command, _signal, context) => {
        context?.onWorktreeProgress?.({ phase: "source" });
        context?.onWorktreeProgress?.({ phase: "checkout", sourceMs: 420 });
        await gate.promise;
        throw { failure };
      },
    );
    const command = {
      kind: THREAD_COMMAND.checkout.createManaged,
      threadId,
      projectId,
      bindingRevisionId,
      title: thread.title,
      providerInstanceId,
      modelId: thread.modelId,
      executionPolicy: "approval-gated",
      permissionPersistence: thread.permissionPersistence,
      deliveryTarget: thread.deliveryTarget,
      sourceBranch: "development",
      startFromOrigin: true,
      remoteName: "origin",
    };
    const route = routeFixture({ execute });
    const post = (headers: Record<string, string>) =>
      request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(command),
      });
    const response = await route(post({ accept: "application/x-ndjson" }));
    expect(response?.headers.get("content-type")).toBe("application/x-ndjson");
    const reader = response?.body?.getReader();
    if (reader === undefined) throw new Error("Missing response stream");
    const read = async () => JSON.parse(new TextDecoder().decode((await reader.read()).value));
    await expect(read()).resolves.toEqual({ kind: "progress", progress: { phase: "source" } });
    await expect(read()).resolves.toEqual({
      kind: "progress",
      progress: { phase: "checkout", sourceMs: 420 },
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0]).toBe(windowId);
    gate.resolve();
    await expect(read()).resolves.toEqual({ kind: "failure", failure });
    await expect(reader.read()).resolves.toMatchObject({ done: true });

    const ordinary = await route(post({}));
    expect(ordinary?.status).toBe(503);
    await expect(ordinary?.json()).resolves.toEqual(failure);
    expect(execute.mock.calls[1]?.[3]?.onWorktreeProgress).toBeUndefined();
  });

  it("routes strict Code operations through the authenticated command boundary", async () => {
    const execute = vi.fn();
    const executeOperation = vi.fn(async (authenticatedWindowId, command) => ({
      kind: "operation-accepted",
      operationId: command.operationId,
    }));
    const route = routeFixture({ execute, executeOperation });
    const operation = {
      kind: "start-terminal",
      operationId: "00000000-0000-4000-8000-000000000910",
      threadId,
      checkoutId,
      terminalId: "00000000-0000-4000-8000-000000000911",
      columns: 100,
      rows: 30,
      credentialRefs: [],
    } as const;

    const response = await route(
      request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(operation),
      }),
    );

    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({
      kind: "operation-accepted",
      operationId: operation.operationId,
    });
    // The route speaks for the person at the window, never for an agent.
    expect(executeOperation).toHaveBeenCalledWith(windowId, operation, {
      initiator: "user",
      actor: expect.objectContaining({ kind: "local-user" }),
    });
    expect(execute).not.toHaveBeenCalled();

    // The same chain serves the authenticated remote gateway. A paired device
    // is never the person at the window, so it stays gated as an agent.
    executeOperation.mockClear();
    const remoteDeviceId = "00000000-0000-4000-8000-000000000912";
    const remoteRequest = request("/api/code/commands", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...operation,
        operationId: "00000000-0000-4000-8000-000000000913",
      }),
    });
    bindPrincipalRouteContext(remoteRequest, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000914" as never,
      }),
      scopeId: remoteDeviceId as never,
    });

    expect((await route(remoteRequest))?.status).toBe(200);
    expect(executeOperation).toHaveBeenCalledWith(
      remoteDeviceId,
      expect.objectContaining({ kind: "start-terminal" }),
      {
        initiator: "agent",
        actor: { kind: "remote-device", actorId: remoteDeviceId, deviceId: remoteDeviceId },
      },
    );

    const forged = await route(
      request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...operation, checkoutRoot: "/private/repository" }),
      }),
    );
    expect(forged?.status).toBe(400);
    expect(executeOperation).toHaveBeenCalledOnce();
  });

  it("limits repository selection and check snoozes to the owner and keeps the paired device's request lifetime", async () => {
    const execute = vi.fn(async (..._args: Parameters<CheckoutThreadRouteService["execute"]>) => ({
      kind: "thread-repositories",
    }));
    const route = routeFixture({ execute });
    const deviceId = "00000000-0000-4000-8000-000000000940";
    const controller = new AbortController();
    const fromDevice = (
      admittedBy: "host-person" | "hub-roster",
      accessLevel: "full" | "read-only",
      origin = "https://octant.invalid",
      fields: Record<string, unknown> = {},
    ) => {
      const remote = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: THREAD_COMMAND.checkout.readRepositories,
          threadId,
          expectedVersion: 1,
          ...fields,
        }),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: deviceId as never,
          credentialGeneration: 1,
          origin,
          admittedBy,
          accessLevel,
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000941" as never,
        }),
        scopeId: deviceId as never,
        abortSignal: controller.signal,
      });
      return remote;
    };
    expect((await route(fromDevice("hub-roster", "full")))?.status).toBe(403);
    expect((await route(fromDevice("host-person", "read-only")))?.status).toBe(403);
    expect((await route(fromDevice("host-person", "full", AGENT_ACCESS_ORIGIN)))?.status).toBe(403);
    for (const operation of [
      { kind: THREAD_COMMAND.checkout.setRepositoryAccess, fileAccess: "edit" },
      { kind: THREAD_COMMAND.checkout.openRepositoryFile, relativePath: "file.txt" },
      {
        kind: THREAD_COMMAND.checkout.saveRepositoryFile,
        relativePath: "file.txt",
        text: "updated",
        expectedIdentity: { device: "1", inode: "2" },
        expectedDigest: "a".repeat(64),
      },
      { kind: THREAD_COMMAND.checkout.readRepositoryDiff, scope: "unstaged" },
      { kind: THREAD_COMMAND.checkout.setRepositoryAgentAccess, agentAccess: "read" },
      {
        kind: THREAD_COMMAND.checkout.updateRepositoryIndex,
        scope: "unstaged",
        indexReceipt: "A".repeat(43),
      },
    ]) {
      const fields = { ...operation, checkoutId, expectedSelectionVersion: 1 };
      expect(
        (await route(fromDevice("host-person", "full", AGENT_ACCESS_ORIGIN, fields)))?.status,
      ).toBe(403);
      expect((await route(fromDevice("hub-roster", "full", undefined, fields)))?.status).toBe(403);
      expect((await route(fromDevice("host-person", "read-only", undefined, fields)))?.status).toBe(
        403,
      );
    }
    const checkCommand = {
      kind: THREAD_COMMAND.checkout.snoozeUntilChecks,
      target: {
        projectId,
        forge: "github",
        host: "github.com",
        repositoryOwner: "octant",
        repositoryName: "app",
        number: 1,
        headSha: "a".repeat(40),
      },
    };
    expect((await route(fromDevice("hub-roster", "full", undefined, checkCommand)))?.status).toBe(
      403,
    );
    expect(
      (await route(fromDevice("host-person", "read-only", undefined, checkCommand)))?.status,
    ).toBe(403);
    expect(
      (await route(fromDevice("host-person", "full", AGENT_ACCESS_ORIGIN, checkCommand)))?.status,
    ).toBe(403);
    expect(execute).not.toHaveBeenCalled();
    expect((await route(fromDevice("host-person", "full")))?.status).toBe(200);
    expect((await route(fromDevice("host-person", "full", undefined, checkCommand)))?.status).toBe(
      200,
    );
    expect(execute.mock.calls[1]?.[3]?.ownerAdmissionCurrent?.()).toBe(true);
    const invocation = execute.mock.calls[0];
    expect(invocation?.[3]?.actor).toMatchObject({ kind: "remote-device", deviceId });
    expect(invocation?.[3]?.ownerAdmissionCurrent?.()).toBe(true);
    controller.abort();
    expect(invocation?.[3]?.ownerAdmissionCurrent?.()).toBe(false);
    expect(invocation?.[2]?.aborted).toBe(true);
  });

  it("marks an outside agent's archive as one no person was asked about, and a paired device's as the person's", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated" }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000950";
    const archiveFrom = (principal: {
      readonly origin: string;
      readonly admittedBy?: "host-person";
    }) => {
      const remote = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: THREAD_COMMAND.checkout.changeLifecycle,
          threadId,
          expectedVersion: 1,
          lifecycle: "archived",
        }),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000951" as never,
          ...principal,
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };

    // The grant's tick lets the agent archive. The host still says nobody was
    // asked about this thread, so the service can keep approved work.
    expect(
      (await route(archiveFrom({ origin: AGENT_ACCESS_ORIGIN, admittedBy: "host-person" })))
        ?.status,
    ).toBe(200);
    expect(execute).toHaveBeenLastCalledWith(
      remoteDeviceId,
      expect.objectContaining({ lifecycle: "archived" }),
      expect.anything(),
      expect.objectContaining({ agentUnasked: true }),
    );

    expect(
      (await route(archiveFrom({ origin: "https://octant.invalid", admittedBy: "host-person" })))
        ?.status,
    ).toBe(200);
    expect(execute).toHaveBeenLastCalledWith(
      remoteDeviceId,
      expect.objectContaining({ lifecycle: "archived" }),
      expect.anything(),
      expect.not.objectContaining({ agentUnasked: true }),
    );
  });

  it("lets a device the host's own person paired raise a thread and the default to Full access, and an agent grant's session only what its own guard admitted", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated" }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000940";
    const from = (
      command: Record<string, unknown>,
      principal: { readonly origin: string; readonly admittedBy?: "host-person" | "hub-roster" },
    ) => {
      const remote = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000941" as never,
          ...principal,
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    const raiseThread = {
      kind: THREAD_COMMAND.checkout.changeAccess,
      threadId,
      expectedVersion: 1,
      executionPolicy: "full-access",
      permissionPersistence: "project-default",
    };
    const raiseDefault = {
      kind: THREAD_COMMAND.checkout.updateSettings,
      expectedVersion: 1,
      defaultExecutionPolicy: "full-access",
      defaultPermissionPersistence: "current-session",
    };
    const paired = { origin: "https://octant.invalid", admittedBy: "host-person" } as const;

    expect((await route(from(raiseThread, paired)))?.status).toBe(200);
    expect((await route(from(raiseDefault, paired)))?.status).toBe(200);
    expect(execute).toHaveBeenCalledTimes(2);
    // The device is who the journal names for both changes.
    for (const call of [1, 2]) {
      expect(execute).toHaveBeenNthCalledWith(
        call,
        remoteDeviceId,
        expect.anything(),
        expect.anything(),
        { actor: { kind: "remote-device", actorId: remoteDeviceId, deviceId: remoteDeviceId } },
      );
    }

    // The grant's guard runs before this route and holds the agent to the
    // level the person chose; the route only stops refusing what it admitted.
    expect((await route(from(raiseThread, { origin: AGENT_ACCESS_ORIGIN })))?.status).toBe(200);
    expect(execute).toHaveBeenCalledTimes(3);
    // An agent's Full-access grant never authorizes changing protection.
    for (const strict of [true, false]) {
      expect(
        (await route(from({ ...raiseThread, strict }, { origin: AGENT_ACCESS_ORIGIN })))?.status,
      ).toBe(403);
    }
    expect(execute).toHaveBeenCalledTimes(3);

    for (const introduced of [
      { origin: "https://octant.invalid", admittedBy: "hub-roster" },
      { origin: "https://octant.invalid" },
    ] as const) {
      for (const raise of [raiseThread, raiseDefault]) {
        expect((await route(from(raise, introduced)))?.status).toBe(403);
      }
    }
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it("believes that a Code message was typed only from the person's own window or a device they paired", async () => {
    const executeOperation = vi.fn(
      async (_window: unknown, command: { readonly operationId: string }, _options?: unknown) => ({
        kind: "operation-accepted",
        operationId: command.operationId,
      }),
    );
    const route = routeFixture({ execute: vi.fn(), executeOperation });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000960";
    const turn = (typedByPerson: boolean) => ({
      kind: "start-provider-turn",
      operationId: crypto.randomUUID(),
      threadId,
      checkoutId,
      sessionId: "00000000-0000-4000-8000-000000000961",
      prompt: {
        contentId: "00000000-0000-4000-8000-000000000962",
        digest: "d".repeat(64),
        byteLength: 42,
      },
      ...(typedByPerson ? { typedByPerson: true } : {}),
    });
    const post = (command: Record<string, unknown>) =>
      request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
    const from = (
      command: Record<string, unknown>,
      {
        agentName,
        ...principal
      }: {
        readonly origin: string;
        readonly admittedBy?: "host-person" | "hub-roster";
        readonly agentName?: string;
      },
    ) => {
      const remote = post(command);
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000963" as never,
          ...principal,
        }),
        scopeId: remoteDeviceId as never,
        ...(agentName === undefined ? {} : { agentName }),
      });
      return remote;
    };
    const sent = async (request: Request) => {
      expect((await route(request))?.status).toBe(200);
      return executeOperation.mock.lastCall?.[2] as
        | { readonly typedByPerson?: true; readonly sender?: MessageSender }
        | undefined;
    };
    const paired = { origin: "https://octant.invalid", admittedBy: "host-person" } as const;

    expect((await sent(post(turn(true))))?.typedByPerson).toBe(true);
    expect((await sent(from(turn(true), paired)))?.typedByPerson).toBe(true);
    for (const outsider of [
      { origin: "https://octant.invalid", admittedBy: "hub-roster" },
      { origin: "https://octant.invalid" },
      { origin: AGENT_ACCESS_ORIGIN, admittedBy: "host-person" },
    ] as const) {
      expect((await sent(from(turn(true), outsider)))?.typedByPerson).toBeUndefined();
    }
    expect((await sent(post(turn(false))))?.typedByPerson).toBeUndefined();

    // Only an outside agent's message is named: the person's own window and
    // device send their words.
    expect((await sent(post(turn(false))))?.sender).toBeUndefined();
    expect((await sent(from(turn(false), paired)))?.sender).toBeUndefined();
    const agent = { origin: AGENT_ACCESS_ORIGIN, agentName: "Release bot" } as const;
    expect((await sent(from(turn(false), agent)))?.sender).toEqual({
      kind: "outside-agent",
      name: "Release bot",
    });
  });

  it("refuses a hub-introduced device raising a thread to Full access, and lets it lower one", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated" }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000940";
    const fromDevice = (executionPolicy: "full-access" | "approval-gated") => {
      const remote = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: THREAD_COMMAND.checkout.changeAccess,
          threadId,
          expectedVersion: 1,
          executionPolicy,
          permissionPersistence: "project-default",
        }),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000941" as never,
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };

    const refused = await route(fromDevice("full-access"));
    expect(refused?.status).toBe(403);
    expect(await refused?.json()).toMatchObject({ category: "unauthorized" });
    expect(execute).not.toHaveBeenCalled();

    expect((await route(fromDevice("approval-gated")))?.status).toBe(200);
    expect(execute).toHaveBeenCalledOnce();
  });

  it("lets a local window or a device the host's own person paired make a coordinator, set its limits and workers' level and set the wake switches, as that device, and refuses any other device", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated" }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000940";
    const commands = [
      { kind: THREAD_COMMAND.checkout.openProjectConversation, projectId },
      { kind: "read-code-project-report-page", projectId },
      {
        kind: THREAD_COMMAND.checkout.setCoordinator,
        threadId,
        expectedVersion: 1,
        coordinator: true,
      },
      {
        kind: THREAD_COMMAND.checkout.setCoordinator,
        threadId,
        expectedVersion: 1,
        coordinator: true,
        workerLevel: "full-access",
      },
      {
        kind: THREAD_COMMAND.checkout.setCoordinatorBounds,
        threadId,
        expectedVersion: 1,
        bounds: { wakesPerHour: 600, rounds: 100, startsPerHour: 600 },
      },
      { kind: THREAD_COMMAND.checkout.setMessageWake, threadId, expectedVersion: 1, wake: true },
      {
        kind: THREAD_COMMAND.checkout.setCoordinatorWake,
        threadId,
        expectedVersion: 1,
        wake: false,
      },
    ];
    const from = (command: unknown, admittedBy?: "host-person" | "hub-roster") => {
      const remote = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000942" as never,
          ...(admittedBy === undefined ? {} : { admittedBy }),
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    for (const command of commands) {
      for (const restricted of [undefined, "hub-roster"] as const) {
        const refused = await route(from(command, restricted));
        expect(refused?.status).toBe(403);
        const action =
          command.kind === THREAD_COMMAND.checkout.openProjectConversation
            ? "open the Project conversation"
            : command.kind === "read-code-project-report-page"
              ? "read Project reports"
              : "set coordinators and wake switches";
        expect(await refused?.json()).toMatchObject({
          category: "unauthorized",
          message: expect.stringContaining(action),
        });
      }
    }
    expect(execute).not.toHaveBeenCalled();
    for (const command of commands) {
      expect((await route(from(command, "host-person")))?.status).toBe(200);
      expect(JSON.stringify(execute.mock.lastCall)).toContain(
        JSON.stringify({
          kind: "remote-device",
          actorId: remoteDeviceId,
          deviceId: remoteDeviceId,
        }),
      );
    }
    execute.mockClear();
    const local = await route(
      request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(commands[0]),
      }),
    );
    expect(local?.status).toBe(200);
    expect(execute).toHaveBeenCalledOnce();
  });

  it("lets only a local window or a device the host's own person paired change a coordinator's own choices, and refuses an agent's grant and any other device", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated" }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000940";
    const change = (
      device?: Pick<Parameters<typeof createRemoteDevicePrincipal>[0], "admittedBy"> & {
        readonly origin?: string;
      },
    ) => {
      const sent = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: THREAD_COMMAND.checkout.setCoordinatorChoices,
          threadId,
          expectedVersion: 1,
          choices: { reviewFlows: "off", defaultFlow: "Security" },
        }),
      });
      if (device === undefined) return sent;
      bindPrincipalRouteContext(sent, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000942" as never,
          ...device,
        }),
        scopeId: remoteDeviceId as never,
      });
      return sent;
    };

    for (const device of [
      {},
      { admittedBy: "hub-roster" as const },
      // An agent's grant acts for an agent, whoever paired the device it rides on.
      { admittedBy: "host-person" as const, origin: AGENT_ACCESS_ORIGIN },
    ]) {
      const refused = await route(change(device));
      expect(refused?.status).toBe(403);
      expect(await refused?.json()).toMatchObject({
        category: "unauthorized",
        message:
          "Only you, from a window or a device you paired, can change a coordinator's model routing.",
      });
    }
    expect(execute).not.toHaveBeenCalled();

    expect((await route(change()))?.status).toBe(200);
    expect((await route(change({ admittedBy: "host-person" })))?.status).toBe(200);
    expect(JSON.stringify(execute.mock.lastCall)).toContain(
      JSON.stringify({ kind: "remote-device", actorId: remoteDeviceId, deviceId: remoteDeviceId }),
    );
  });

  it("lets only a local window or a device its person paired at Full unlink a pull request from a thread", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated" }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000940";
    const unlink = (
      device?: Pick<
        Parameters<typeof createRemoteDevicePrincipal>[0],
        "admittedBy" | "accessLevel"
      > & { readonly origin?: string },
    ) => {
      const sent = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: THREAD_COMMAND.checkout.unlinkPullRequest,
          threadId,
          expectedVersion: 1,
          owner: "acme",
          repository: "app",
          number: 917,
        }),
      });
      if (device === undefined) return sent;
      bindPrincipalRouteContext(sent, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000942" as never,
          ...device,
        }),
        scopeId: remoteDeviceId as never,
      });
      return sent;
    };

    for (const device of [
      {},
      { admittedBy: "hub-roster" as const },
      { admittedBy: "host-person" as const, accessLevel: "approve-and-steer" as const },
      { admittedBy: "host-person" as const, accessLevel: "read-only" as const },
      { admittedBy: "host-person" as const, origin: AGENT_ACCESS_ORIGIN },
    ]) {
      const refused = await route(unlink(device));
      expect(refused?.status).toBe(403);
      expect(await refused?.json()).toMatchObject({
        category: "unauthorized",
        message:
          "Only you, from a window or a device you paired, can unlink a pull request from a thread.",
      });
    }
    expect(execute).not.toHaveBeenCalled();

    expect((await route(unlink()))?.status).toBe(200);
    expect((await route(unlink({ admittedBy: "host-person" })))?.status).toBe(200);
    expect(JSON.stringify(execute.mock.lastCall)).toContain(
      JSON.stringify({ kind: "remote-device", actorId: remoteDeviceId, deviceId: remoteDeviceId }),
    );
  });

  it("sends a new branch and a switch on as the person's only from a window or a device paired at Full", async () => {
    const executeOperation = vi.fn(
      async (
        _window: unknown,
        operation: { readonly operationId: string },
        _options?: unknown,
      ) => ({
        kind: "operation-accepted" as const,
        operationId: operation.operationId as never,
      }),
    );
    const route = routeFixture({ executeOperation });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000951";
    const git = {
      operationId: "00000000-0000-4000-8000-000000000952",
      gitOperationId: "00000000-0000-4000-8000-000000000953",
      threadId,
      checkoutId,
      branch: "feature/new",
      expectedStateToken: "f".repeat(64),
    };
    const commands = [
      { kind: "create-git-branch", ...git },
      { kind: "switch-git-branch", ...git, dirty: "refuse" },
    ];
    const authority = new AbortController();
    const askedAs = async (
      command: Record<string, unknown>,
      device?: Pick<
        Parameters<typeof createRemoteDevicePrincipal>[0],
        "admittedBy" | "accessLevel"
      > & { readonly origin?: string },
    ) => {
      const sent = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      if (device !== undefined)
        bindPrincipalRouteContext(sent, {
          principal: createRemoteDevicePrincipal({
            hostId: "local" as never,
            deviceId: remoteDeviceId as never,
            credentialGeneration: 1,
            origin: "https://octant.invalid",
            protocolVersion: 1,
            capabilityDigest: "b".repeat(64),
            sessionId: "00000000-0000-4000-8000-000000000954" as never,
            ...device,
          }),
          scopeId: remoteDeviceId as never,
          authorityEnded: authority.signal,
        });
      executeOperation.mockClear();
      expect((await route(sent))?.status).toBe(200);
      return executeOperation.mock.lastCall?.[2];
    };

    for (const command of commands) {
      for (const device of [undefined, { admittedBy: "host-person" as const }])
        expect(await askedAs(command, device)).toMatchObject({
          initiator: "user",
          // Asked again when the queued Git work starts.
          admissionCurrent: expect.any(Function),
        });
      for (const device of [
        {},
        { admittedBy: "hub-roster" as const },
        { admittedBy: "host-person" as const, accessLevel: "approve-and-steer" as const },
        { admittedBy: "host-person" as const, accessLevel: "read-only" as const },
        { admittedBy: "host-person" as const, origin: AGENT_ACCESS_ORIGIN },
      ])
        expect(await askedAs(command, device)).toMatchObject({ initiator: "agent" });
    }

    // Queued work a dropped connection does not stop, and a revoked phone's
    // access does. The host's own window has none to lose.
    const staging = {
      kind: "stage-git",
      operationId: git.operationId,
      gitOperationId: git.gitOperationId,
      threadId,
      checkoutId,
      paths: ["file.txt"],
      expectedStateToken: git.expectedStateToken,
    };
    expect(await askedAs(staging)).not.toHaveProperty("admissionCurrent");
    const asked = (await askedAs(staging, { admittedBy: "host-person" })) as {
      readonly admissionCurrent: () => boolean;
    };
    expect(asked.admissionCurrent()).toBe(true);
    authority.abort();
    expect(asked.admissionCurrent()).toBe(false);
  });

  it("takes the model a thread's agents run on only from the person, at a change and at a start", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated" }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000945";
    const send = (
      command: Record<string, unknown>,
      device?: Pick<
        Parameters<typeof createRemoteDevicePrincipal>[0],
        "admittedBy" | "accessLevel"
      > & { readonly origin?: string },
    ) => {
      const sent = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      if (device === undefined) return sent;
      bindPrincipalRouteContext(sent, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000946" as never,
          ...device,
        }),
        scopeId: remoteDeviceId as never,
      });
      return sent;
    };
    const commands = [
      {
        kind: THREAD_COMMAND.checkout.setHelperModel,
        threadId,
        expectedVersion: 1,
        helperModel: { kind: "thread-model" },
      },
      // Returning to Use Settings is the person's change too.
      { kind: THREAD_COMMAND.checkout.setHelperModel, threadId, expectedVersion: 1 },
      {
        kind: THREAD_COMMAND.checkout.create,
        thread: { ...thread, helperModel: { kind: "thread-model" } },
      },
    ];
    for (const command of commands) {
      for (const device of [
        {},
        { admittedBy: "hub-roster" as const },
        // An agent's grant acts for an agent, whoever paired the device it rides on.
        { admittedBy: "host-person" as const, origin: AGENT_ACCESS_ORIGIN },
      ]) {
        const refused = await route(send(command, device));
        expect(refused?.status).toBe(403);
        expect(await refused?.json()).toMatchObject({
          category: "unauthorized",
          message:
            "Only you, from a window or a device you paired, can choose the model a thread's agents run on.",
        });
      }
    }
    expect(execute).not.toHaveBeenCalled();

    for (const command of commands) {
      for (const device of [undefined, { admittedBy: "host-person" as const }]) {
        expect((await route(send(command, device)))?.status).toBe(200);
        expect(execute.mock.lastCall?.at(3)).toMatchObject({ fromPerson: true });
      }
    }
    // Only a command that sets the choice carries the mark.
    const renamed = await route(
      send({
        kind: THREAD_COMMAND.checkout.rename,
        threadId,
        expectedVersion: 1,
        title: "Renamed",
      }),
    );
    expect(renamed?.status).toBe(200);
    expect(execute.mock.lastCall?.at(3)).not.toHaveProperty("fromPerson");
  });

  it("lets only a local window or a device its person paired link or unlink a thread's issue", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-issue-links" }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000950";
    const link = (admittedBy?: "hub-roster" | "host-person") => {
      const sent = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: THREAD_COMMAND.checkout.linkIssue,
          threadId,
          reference: "ENG-12",
        }),
      });
      if (admittedBy === undefined) return sent;
      bindPrincipalRouteContext(sent, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000952" as never,
          admittedBy,
        }),
        scopeId: remoteDeviceId as never,
      });
      return sent;
    };
    const refused = await route(link("hub-roster"));
    expect(refused?.status).toBe(403);
    expect(await refused?.json()).toMatchObject({
      category: "unauthorized",
      message:
        "Only you, from a window or a device you paired, can link or unlink a thread's issues.",
    });
    expect(execute).not.toHaveBeenCalled();
    expect((await route(link()))?.status).toBe(200);
    expect((await route(link("host-person")))?.status).toBe(200);
  });

  it("refuses setting or clearing a coordinator done-when condition from a non-person principal", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated" }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000940";
    const commands = [
      {
        kind: THREAD_COMMAND.checkout.setCoordinatorDoneWhen,
        threadId,
        expectedVersion: 1,
        doneWhen: {
          items: [
            {
              kind: "pull-request-merged",
              repositoryOwner: "Ogard-Labs",
              repositoryName: "octant",
              number: 42,
            },
          ],
        },
      },
      {
        kind: THREAD_COMMAND.checkout.setCoordinatorDoneWhen,
        threadId,
        expectedVersion: 2,
      },
    ];
    const from = (
      command: unknown,
      options: {
        readonly admittedBy?: "host-person" | "hub-roster";
        readonly origin?: string;
      } = {},
    ) => {
      const remote = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: options.origin ?? "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000942" as never,
          ...(options.admittedBy === undefined ? {} : { admittedBy: options.admittedBy }),
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };

    for (const command of commands) {
      for (const nonPerson of [
        {},
        { admittedBy: "hub-roster" as const },
        { origin: AGENT_ACCESS_ORIGIN },
        { admittedBy: "host-person" as const, origin: AGENT_ACCESS_ORIGIN },
      ]) {
        const refused = await route(from(command, nonPerson));
        expect(refused?.status).toBe(403);
        expect(await refused?.json()).toMatchObject({ category: "unauthorized" });
      }
    }
    expect(execute).not.toHaveBeenCalled();

    // Person-paired device and local window are permitted to set and clear.
    for (const command of commands) {
      expect((await route(from(command, { admittedBy: "host-person" })))?.status).toBe(200);
      const local = await route(
        request("/api/code/commands", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(command),
        }),
      );
      expect(local?.status).toBe(200);
    }
    expect(execute).toHaveBeenCalledTimes(4);
  });

  it("lets a device the host's own person paired change Strict, restart continuation, worktree naming and cleanup, branch suggestions and account choices, and move a thread into a worktree, as that device, and refuses any other device", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated" }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000940";
    const commands = [
      {
        kind: THREAD_COMMAND.checkout.changeAccess,
        threadId,
        expectedVersion: 1,
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
        strict: false,
      },
      {
        kind: THREAD_COMMAND.checkout.updateSettings,
        expectedVersion: 1,
        defaultExecutionPolicy: "approval-gated",
        defaultPermissionPersistence: "current-session",
        defaultStrict: false,
      },
      {
        kind: THREAD_COMMAND.checkout.setRestartContinuation,
        threadId,
        expectedVersion: 1,
        continueAfterRestart: false,
      },
      {
        kind: THREAD_COMMAND.checkout.updateSettings,
        expectedVersion: 1,
        defaultExecutionPolicy: "approval-gated",
        defaultPermissionPersistence: "current-session",
        restartContinuation: true,
      },
      {
        kind: THREAD_COMMAND.checkout.updateSettings,
        expectedVersion: 1,
        defaultExecutionPolicy: "approval-gated",
        defaultPermissionPersistence: "current-session",
        worktrees: { branchPrefix: "henrik/", cleanup: { inactivityDays: 30 } },
      },
      {
        kind: "suggest-code-worktree-branch",
        projectId: "00000000-0000-4000-8000-0000000000a1",
        providerInstanceId: "00000000-0000-4000-8000-0000000000a2",
        modelId: "model-a",
        draft: "Fix the login redirect",
      },
      {
        kind: "check-code-worktree-location",
        location: "~/worktrees",
      },
      {
        kind: "run-code-worktree-cleanup-sweep",
      },
      {
        kind: THREAD_COMMAND.checkout.moveAccount,
        threadId,
        expectedVersion: 1,
        providerInstanceId: "00000000-0000-4000-8000-000000000943",
      },
      {
        kind: THREAD_COMMAND.checkout.setUsageLimitHandoff,
        threadId,
        expectedVersion: 1,
        providerInstanceId: "00000000-0000-4000-8000-000000000943",
      },
      { kind: THREAD_COMMAND.checkout.moveToWorktree, threadId, expectedVersion: 1 },
    ];
    const from = (command: unknown, admittedBy?: "host-person" | "hub-roster") => {
      const remote = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000942" as never,
          ...(admittedBy === undefined ? {} : { admittedBy }),
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    for (const command of commands) {
      for (const restricted of [undefined, "hub-roster"] as const) {
        const refused = await route(from(command, restricted));
        expect(refused?.status).toBe(403);
        expect(await refused?.json()).toMatchObject({ category: "unauthorized" });
      }
    }
    expect(execute).not.toHaveBeenCalled();

    for (const command of commands) {
      expect((await route(from(command, "host-person")))?.status).toBe(200);
      expect(JSON.stringify(execute.mock.lastCall)).toContain(
        JSON.stringify({
          kind: "remote-device",
          actorId: remoteDeviceId,
          deviceId: remoteDeviceId,
        }),
      );
    }
    expect(execute).toHaveBeenCalledTimes(commands.length);
  });

  it("refuses a paired device choosing the model for automatic calls, and lets a local window", async () => {
    const execute = vi.fn(async () => ({ kind: "settings-updated" }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000940";
    const body = JSON.stringify({
      kind: THREAD_COMMAND.checkout.updateSettings,
      expectedVersion: 1,
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      shieldModel: {
        providerInstanceId: "00000000-0000-4000-8000-0000000000a1",
        modelId: "small",
      },
    });
    const send = () =>
      request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
    const remote = send();
    bindPrincipalRouteContext(remote, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000941" as never,
      }),
      scopeId: remoteDeviceId as never,
    });
    expect((await route(remote))?.status).toBe(403);
    expect(execute).not.toHaveBeenCalled();
    expect((await route(send()))?.status).toBe(200);
    expect(execute).toHaveBeenCalledOnce();
  });

  it("lets only a local window or a device its person paired change a Project's review flows choice, and refuses an agent's session and any other device", async () => {
    const execute = vi.fn(async () => ({ kind: "settings-updated" }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000940";
    const send = (reviewFlowsByProject: object) =>
      request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: THREAD_COMMAND.checkout.updateSettings,
          expectedVersion: 1,
          defaultExecutionPolicy: "approval-gated",
          defaultPermissionPersistence: "current-session",
          reviewFlowsByProject,
        }),
      });
    const from = (
      reviewFlowsByProject: object,
      device: Pick<Parameters<typeof createRemoteDevicePrincipal>[0], "admittedBy"> & {
        readonly origin?: string;
      },
    ) => {
      const remote = send(reviewFlowsByProject);
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000941" as never,
          ...device,
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    // Turning it off and turning it back on are the same choice.
    for (const choice of [{ [projectId]: "off" }, {}]) {
      for (const device of [
        {},
        { admittedBy: "hub-roster" as const },
        // An agent's tool and a routine's turn reach the host through a grant session.
        { origin: AGENT_ACCESS_ORIGIN },
        { admittedBy: "host-person" as const, origin: AGENT_ACCESS_ORIGIN },
      ]) {
        const refused = await route(from(choice, device));
        expect(refused?.status).toBe(403);
        expect(await refused?.json()).toMatchObject({
          category: "unauthorized",
          message:
            "Only you, from a window or a device you paired, can change a Project's review flows choice.",
        });
      }
    }
    expect(execute).not.toHaveBeenCalled();

    expect((await route(send({ [projectId]: "off" })))?.status).toBe(200);
    expect((await route(from({ [projectId]: "off" }, { admittedBy: "host-person" })))?.status).toBe(
      200,
    );
    expect(JSON.stringify(execute.mock.lastCall)).toContain(
      JSON.stringify({ kind: "remote-device", actorId: remoteDeviceId, deviceId: remoteDeviceId }),
    );
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("lets only a window on this computer change Also clone .env files", async () => {
    const execute = vi.fn(async () => ({ kind: "settings-updated" }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000940";
    const command = {
      kind: THREAD_COMMAND.checkout.updateSettings,
      expectedVersion: 1,
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
    };
    const send = (change: object) =>
      request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...command, ...change }),
      });
    const paired = { admittedBy: "host-person", origin: "https://octant.invalid" } as const;
    const from = (
      change: object,
      principal: {
        readonly origin: string;
        readonly admittedBy: "host-person" | "hub-roster";
      },
    ) => {
      const remote = send(change);
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000941" as never,
          ...principal,
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    for (const principal of [
      paired,
      { ...paired, admittedBy: "hub-roster" },
      { ...paired, origin: AGENT_ACCESS_ORIGIN },
    ] as const) {
      for (const cloneEnvFilesProjectIds of [[projectId], []]) {
        const response = await route(from({ cloneEnvFilesProjectIds }, principal));
        expect(response?.status).toBe(403);
        expect(await response?.json()).toMatchObject({
          message: "Also clone .env files is set at a window on this computer.",
        });
      }
    }
    expect(execute).not.toHaveBeenCalled();
    expect((await route(send({ cloneEnvFilesProjectIds: [projectId] })))?.status).toBe(200);
    expect((await route(from({ worktrees: { cloneDependencies: false } }, paired)))?.status).toBe(
      200,
    );
    expect(execute).toHaveBeenCalledTimes(2);

    // Paired devices, hub-introduced devices, and agent-access sessions cannot configure local Code toolchains.
    for (const principal of [
      paired,
      { ...paired, admittedBy: "hub-roster" },
      { ...paired, origin: AGENT_ACCESS_ORIGIN },
    ] as const) {
      const response = await route(
        from({ codeToolchains: { disabledPresetIds: ["pyright"] } }, principal),
      );
      expect(response?.status).toBe(403);
      expect(await response?.json()).toMatchObject({
        message: "Configure language servers and debug adapters from a window on this computer.",
      });
    }
    expect(
      (await route(send({ codeToolchains: { disabledPresetIds: ["pyright"] } })))?.status,
    ).toBe(200);
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it("refuses a paired device turning on Claude artifacts for a thread, and lets it choose Canvas", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated" }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000930";
    const fromDevice = (documentDelivery: "canvas" | "native-artifacts") => {
      const remote = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: THREAD_COMMAND.checkout.changeDocumentDelivery,
          threadId,
          expectedVersion: 1,
          documentDelivery,
        }),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000931" as never,
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };

    const refused = await route(fromDevice("native-artifacts"));
    expect(refused?.status).toBe(403);
    expect(await refused?.json()).toMatchObject({ category: "unauthorized" });
    expect(execute).not.toHaveBeenCalled();

    expect((await route(fromDevice("canvas")))?.status).toBe(200);
    expect(execute).toHaveBeenCalledOnce();
  });

  it("refuses a paired device starting a thread from a terminal session on this host", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-created" }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000950";
    const create = (terminalSession?: { provider: "claude"; sessionId: string }) =>
      JSON.stringify({
        kind: THREAD_COMMAND.checkout.create,
        thread: { ...thread, executionPolicy: "approval-gated" },
        ...(terminalSession === undefined ? {} : { terminalSession }),
      });
    const fromDevice = (
      body: string,
      options?: {
        readonly admittedBy?: "host-person" | "hub-roster";
        readonly accessLevel?: "approve-and-steer" | "read-only";
      },
    ) => {
      const remote = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000951" as never,
          ...(options?.admittedBy === undefined ? {} : { admittedBy: options.admittedBy }),
          ...(options?.accessLevel === undefined ? {} : { accessLevel: options.accessLevel }),
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };

    const withSession = create({
      provider: "claude",
      sessionId: "0b4c1f2e-1111-4111-8111-111111111111",
    });
    for (const denied of [
      fromDevice(withSession),
      fromDevice(withSession, { admittedBy: "hub-roster" }),
      fromDevice(withSession, { admittedBy: "host-person", accessLevel: "approve-and-steer" }),
      fromDevice(withSession, { admittedBy: "host-person", accessLevel: "read-only" }),
    ]) {
      const refused = await route(denied);
      expect(refused?.status).toBe(403);
      expect(await refused?.json()).toMatchObject({ category: "unauthorized" });
    }
    expect(execute).not.toHaveBeenCalled();

    expect((await route(fromDevice(withSession, { admittedBy: "host-person" })))?.status).toBe(200);
    expect((await route(fromDevice(create())))?.status).toBe(200);
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("lets a hub-introduced device start a checkout thread only in a Project the member's Act item names, and refuses the next once Act is unticked", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-created" }));
    const grant: { current: HubGrant } = {
      current: { items: ["roster", "introduce", "act"], actProjects: [thread.projectId] },
    };
    const route = routeFixture({
      execute,
      hubActScope: hubActScopeFromSpokeLink({
        status: () => ({ membership: "member", grant: grant.current }) as never,
      }),
    });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000960";
    const create = (projectId: string) =>
      JSON.stringify({
        kind: THREAD_COMMAND.checkout.create,
        thread: { ...thread, projectId, executionPolicy: "approval-gated" },
      });
    const from = (body: string, admittedBy?: "host-person") => {
      const remote = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000961" as never,
          admittedBy: admittedBy ?? "hub-roster",
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    const otherProject = "30000000-0000-4000-8000-0000000000aa";

    expect((await route(from(create(String(thread.projectId)))))?.status).toBe(200);
    const unnamed = await route(from(create(otherProject)));
    expect(unnamed?.status).toBe(403);
    expect(await unnamed?.json()).toMatchObject({
      message:
        "This computer's Act item for its hub does not name this Project, so a device the hub introduced cannot start threads in it here.",
    });
    // A fork's Project is its source's, which the route does not read.
    const fork = await route(
      from(
        JSON.stringify({
          kind: THREAD_COMMAND.checkout.fork,
          threadId: "21000000-0000-4000-8000-0000000000aa",
          sourceThreadId: threadId,
          throughOperationId: "22000000-0000-4000-8000-0000000000aa",
          title: "A fork",
        }),
      ),
    );
    expect(fork?.status).toBe(403);
    expect(execute).toHaveBeenCalledOnce();

    // The start's checkout and remote reads are held to the same item.
    for (const kind of ["prepare-code-project-checkout", "get-worktree-remote-facts"]) {
      const refused = await route(from(JSON.stringify({ kind, projectId: otherProject })));
      expect(refused?.status).toBe(403);
      expect(await refused?.json()).toMatchObject({
        message:
          "This computer's Act item for its hub does not name this Project, so a device the hub introduced cannot start threads in it here.",
      });
      expect(
        (await route(from(JSON.stringify({ kind, projectId: String(thread.projectId) }))))?.status,
      ).toBe(200);
    }
    expect(execute).toHaveBeenCalledTimes(3);
    execute.mockClear();
    expect((await route(from(create(String(thread.projectId)))))?.status).toBe(200);
    expect(execute).toHaveBeenCalledOnce();

    grant.current = { items: ["roster", "introduce"], actProjects: [] };
    expect((await route(from(create(String(thread.projectId)))))?.status).toBe(403);
    // A device the member's own person paired is that person and never reads the Act item.
    expect((await route(from(create(otherProject), "host-person")))?.status).toBe(200);
    expect(execute).toHaveBeenCalledTimes(2);
  });

  describe("answering and Stop from a hub-introduced device", () => {
    const otherProjectId = "30000000-0000-4000-8000-0000000000bb";
    const otherThreadId = "00000000-0000-4000-8000-0000000009b2";
    const remoteDeviceId = "00000000-0000-4000-8000-0000000009b0";
    // Each thread lives in its own Project: this file's thread in the named one.
    const read = vi.fn((_windowId: unknown, id: unknown) => ({
      thread: String(id) === otherThreadId ? { ...thread, projectId: otherProjectId } : thread,
      checkout,
      lastSequence: 0,
    }));
    const fixture = (grant: { current: HubGrant }) => {
      const executeOperation = vi.fn(async (_windowId, command) => ({
        kind: "operation-accepted",
        operationId: command.operationId,
      }));
      const route = routeFixture({
        read,
        executeOperation,
        hubActScope: hubActScopeFromSpokeLink({
          status: () => ({ membership: "member", grant: grant.current }) as never,
        }),
      });
      return { route, executeOperation };
    };
    const approve = (target: string) =>
      JSON.stringify({
        kind: "answer-provider-approval",
        operationId: crypto.randomUUID(),
        threadId: target,
        checkoutId,
        approvalId: "00000000-0000-4000-8000-0000000009b3",
        decision: "approved",
      });
    const stop = (target: string) =>
      JSON.stringify({
        kind: "cancel-provider-turn",
        operationId: crypto.randomUUID(),
        threadId: target,
        checkoutId,
      });
    const from = (body: string, admittedBy: "host-person" | "hub-roster" = "hub-roster") => {
      const remote = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-0000000009b1" as never,
          admittedBy,
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    const actOnThisProject = (): { current: HubGrant } => ({
      current: { items: ["roster", "introduce", "act"], actProjects: [thread.projectId] },
    });

    it("a hub-introduced device answers an approval only in a Project the member's Act item names", async () => {
      const { route, executeOperation } = fixture(actOnThisProject());

      expect((await route(from(approve(threadId))))?.status).toBe(200);
      const unnamed = await route(from(approve(otherThreadId)));

      expect(unnamed?.status).toBe(403);
      expect(await unnamed?.json()).toMatchObject({
        message:
          "This computer's Act item for its hub does not name this Project, so a device the hub introduced cannot answer approvals or questions in it here.",
      });
      expect(executeOperation).toHaveBeenCalledOnce();
      expect(executeOperation).toHaveBeenCalledWith(
        remoteDeviceId,
        expect.objectContaining({ kind: "answer-provider-approval", threadId }),
        expect.anything(),
      );
    });

    it("hands on a reason from a device paired at Full or at Approve and steer, and from a hub-introduced device within its Act item", async () => {
      const { route, executeOperation } = fixture(actOnThisProject());
      const deny = JSON.stringify({
        ...(JSON.parse(approve(threadId)) as Record<string, unknown>),
        decision: "denied",
        reason: "Use the staging bucket.",
      });
      for (const admittedBy of ["host-person", "hub-roster"] as const) {
        expect((await route(from(deny, admittedBy)))?.status).toBe(200);
        expect(executeOperation).toHaveBeenLastCalledWith(
          remoteDeviceId,
          expect.objectContaining({ decision: "denied", reason: "Use the staging bucket." }),
          expect.anything(),
        );
      }
    });

    it("a hub-introduced device stops a turn only in a Project the member's Act item names", async () => {
      const { route, executeOperation } = fixture(actOnThisProject());

      expect((await route(from(stop(threadId))))?.status).toBe(200);
      const unnamed = await route(from(stop(otherThreadId)));

      expect(unnamed?.status).toBe(403);
      expect(await unnamed?.json()).toMatchObject({
        message:
          "This computer's Act item for its hub does not name this Project, so a device the hub introduced cannot stop turns in it here.",
      });
      expect(executeOperation).toHaveBeenCalledOnce();
      expect(executeOperation).toHaveBeenCalledWith(
        remoteDeviceId,
        expect.objectContaining({ kind: "cancel-provider-turn", threadId }),
        expect.anything(),
      );
    });

    it("a hub-introduced device sends a turn only in a Project the member's Act item names", async () => {
      const { route, executeOperation } = fixture(actOnThisProject());
      const turn = (target: string) =>
        JSON.stringify({
          kind: "start-provider-turn",
          operationId: crypto.randomUUID(),
          threadId: target,
          checkoutId,
          sessionId: "00000000-0000-4000-8000-0000000009b4",
          prompt: {
            contentId: "00000000-0000-4000-8000-0000000009b5",
            digest: "d".repeat(64),
            byteLength: 42,
          },
        });

      expect((await route(from(turn(threadId))))?.status).toBe(200);
      const unnamed = await route(from(turn(otherThreadId)));

      expect(unnamed?.status).toBe(403);
      expect(await unnamed?.json()).toMatchObject({
        message:
          "This computer's Act item for its hub does not name this Project, so a device the hub introduced cannot send turns in it here.",
      });
      expect(executeOperation).toHaveBeenCalledOnce();
    });

    it("unticking Act refuses the next approval answer and Stop", async () => {
      const grant = actOnThisProject();
      const { route, executeOperation } = fixture(grant);
      expect((await route(from(approve(threadId))))?.status).toBe(200);

      grant.current = { items: ["roster", "introduce"], actProjects: [] };
      const answered = await route(from(approve(threadId)));
      const stopped = await route(from(stop(threadId)));

      expect(answered?.status).toBe(403);
      expect(await answered?.json()).toMatchObject({
        message:
          "This computer has not ticked Act for its hub, so a device the hub introduced cannot answer approvals or questions here.",
      });
      expect(stopped?.status).toBe(403);
      expect(await stopped?.json()).toMatchObject({
        message:
          "This computer has not ticked Act for its hub, so a device the hub introduced cannot stop turns here.",
      });
      expect(executeOperation).toHaveBeenCalledOnce();
    });

    it("a device the member's own person paired answers and stops anywhere, as before", async () => {
      const grant = actOnThisProject();
      grant.current = { items: ["roster", "introduce"], actProjects: [] };
      const { route, executeOperation } = fixture(grant);

      expect((await route(from(approve(otherThreadId), "host-person")))?.status).toBe(200);
      expect((await route(from(stop(otherThreadId), "host-person")))?.status).toBe(200);
      // A local window never reads the Act item either.
      const local = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: stop(otherThreadId),
      });
      expect((await route(local))?.status).toBe(200);
      expect(executeOperation).toHaveBeenCalledTimes(3);
    });

    it("leaves a hub-introduced device to its own rules on a host in no hub", async () => {
      const executeOperation = vi.fn(async (_windowId, command) => ({
        kind: "operation-accepted",
        operationId: command.operationId,
      }));
      const route = routeFixture({
        read,
        executeOperation,
        hubActScope: hubActScopeFromSpokeLink({ status: () => ({ membership: "none" }) as never }),
      });

      expect((await route(from(approve(otherThreadId))))?.status).toBe(200);
      expect((await route(from(stop(otherThreadId))))?.status).toBe(200);
      expect(executeOperation).toHaveBeenCalledTimes(2);
    });
  });

  it("refuses the per-run Full access flag from any caller but a window on this host", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-created" }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000952";
    const body = JSON.stringify({
      kind: THREAD_COMMAND.checkout.create,
      thread: { ...thread, executionPolicy: "full-access", fullAccessRunFlag: true },
    });
    const fromDevice = (origin: string) => {
      const remote = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin,
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000953" as never,
          admittedBy: "host-person",
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    for (const origin of [AGENT_ACCESS_ORIGIN, "https://octant.invalid"]) {
      const refused = await route(fromDevice(origin));
      expect(refused?.status).toBe(403);
      expect(await refused?.json()).toMatchObject({ category: "unauthorized" });
    }
    expect(execute).not.toHaveBeenCalled();
    const local = await route(
      request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      }),
    );
    expect(local?.status).toBe(200);
    expect(execute).toHaveBeenCalledOnce();
  });

  it("never lets a paired device ask for a terminal Browser grant as the person", async () => {
    // The host mints a grant only for the person at a local window; a request
    // that reaches it as anything else is refused and starts no terminal.
    const executeOperation = vi.fn(async (_windowId, command) => ({
      kind: "operation-accepted",
      operationId: command.operationId,
    }));
    const route = routeFixture({ execute: vi.fn(), executeOperation });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000915";
    const remoteRequest = request("/api/code/commands", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "start-terminal",
        operationId: "00000000-0000-4000-8000-000000000916",
        threadId,
        checkoutId,
        terminalId: "00000000-0000-4000-8000-000000000917",
        columns: 100,
        rows: 30,
        credentialRefs: [],
        browserGrant: "on",
      }),
    });
    bindPrincipalRouteContext(remoteRequest, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000918" as never,
      }),
      scopeId: remoteDeviceId as never,
    });

    expect((await route(remoteRequest))?.status).toBe(200);
    expect(executeOperation).toHaveBeenCalledOnce();
    expect(executeOperation).toHaveBeenCalledWith(
      remoteDeviceId,
      expect.objectContaining({ kind: "start-terminal", browserGrant: "on" }),
      {
        initiator: "agent",
        actor: { kind: "remote-device", actorId: remoteDeviceId, deviceId: remoteDeviceId },
      },
    );
  });

  it("admits terminal Browser grant start and switch-off for a Full person-paired device and refuses switch-off for restricted devices", async () => {
    const executeOperation = vi.fn(async (_windowId, command) => ({
      kind: "operation-accepted",
      operationId: command.operationId,
    }));
    const route = routeFixture({ execute: vi.fn(), executeOperation });
    const fullDeviceId = "00000000-0000-4000-8000-000000000922";
    const terminalId = "00000000-0000-4000-8000-000000000923";

    const fullStart = request("/api/code/commands", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "start-terminal",
        operationId: "00000000-0000-4000-8000-000000000924",
        threadId,
        checkoutId,
        terminalId,
        columns: 100,
        rows: 30,
        credentialRefs: [],
        browserGrant: "on",
      }),
    });
    bindPrincipalRouteContext(fullStart, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: fullDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000925" as never,
        admittedBy: "host-person",
      }),
      scopeId: fullDeviceId as never,
    });
    expect((await route(fullStart))?.status).toBe(200);
    expect(executeOperation).toHaveBeenCalledWith(
      fullDeviceId,
      expect.objectContaining({ kind: "start-terminal", browserGrant: "on" }),
      {
        initiator: "user",
        actor: { kind: "remote-device", actorId: fullDeviceId, deviceId: fullDeviceId },
      },
    );

    const revokeBody = JSON.stringify({
      kind: "revoke-terminal-browser-grant",
      operationId: "00000000-0000-4000-8000-000000000926",
      threadId,
      checkoutId,
      terminalId,
    });
    for (const principal of [
      createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: fullDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000927" as never,
        admittedBy: "hub-roster",
      }),
      createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: fullDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000928" as never,
        admittedBy: "host-person",
        accessLevel: "approve-and-steer",
      }),
      createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: fullDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000929" as never,
        admittedBy: "host-person",
        accessLevel: "read-only",
      }),
    ]) {
      const restrictedRevoke = request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: revokeBody,
      });
      bindPrincipalRouteContext(restrictedRevoke, { principal, scopeId: fullDeviceId as never });
      expect((await route(restrictedRevoke))?.status).toBe(403);
    }
    expect(executeOperation).toHaveBeenCalledTimes(1);

    const fullRevoke = request("/api/code/commands", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: revokeBody,
    });
    bindPrincipalRouteContext(fullRevoke, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: fullDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000930" as never,
        admittedBy: "host-person",
      }),
      scopeId: fullDeviceId as never,
    });
    expect((await route(fullRevoke))?.status).toBe(200);
    expect(executeOperation).toHaveBeenLastCalledWith(
      fullDeviceId,
      expect.objectContaining({ kind: "revoke-terminal-browser-grant", terminalId }),
      {
        initiator: "user",
        actor: { kind: "remote-device", actorId: fullDeviceId, deviceId: fullDeviceId },
      },
    );
  });

  it("carries a Project terminal command with the window and caller the host proved", async () => {
    const execute = vi.fn(async (_windowId, _caller, command) => ({
      kind: "project-terminal-refused",
      reason: "unavailable",
      message: `No ${command.kind}.`,
    }));
    const route = routeFixture({}, undefined, { execute });
    const command = {
      kind: "start",
      projectId: "00000000-0000-4000-8000-000000000920",
      terminalId: "00000000-0000-4000-8000-000000000921",
      columns: 100,
      rows: 30,
    } as const;
    const post = (body: unknown, init: RequestInit = {}) =>
      request("/api/code/project-terminals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        ...init,
      });

    const response = await route(post(command));
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({
      kind: "project-terminal-refused",
      reason: "unavailable",
      message: "No start.",
    });
    expect(execute).toHaveBeenCalledWith(
      windowId,
      "local-window",
      command,
      expect.objectContaining({ kind: "local-user" }),
    );

    // A caller cannot name the window or point the shell at a folder.
    expect((await route(post({ ...command, windowId })))?.status).toBe(400);
    expect((await route(post({ ...command, cwd: "/private/repository" })))?.status).toBe(400);
    expect(execute).toHaveBeenCalledOnce();

    // A window that cannot prove itself never reaches the owner.
    const unproven = await route(
      new Request("http://127.0.0.1/api/code/project-terminals", {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": "wrong" },
        body: JSON.stringify(command),
      }),
    );
    expect(unproven?.status).toBe(401);
    expect(execute).toHaveBeenCalledOnce();

    // The remote gateway shares this chain; the owner is told who is asking.
    const remoteDeviceId = "00000000-0000-4000-8000-000000000922";
    const remoteRequest = post(command);
    bindPrincipalRouteContext(remoteRequest, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000923" as never,
      }),
      scopeId: remoteDeviceId as never,
    });
    await route(remoteRequest);
    expect(execute).toHaveBeenLastCalledWith(
      remoteDeviceId,
      "remote-device",
      command,
      expect.objectContaining({ kind: "remote-device" }),
    );

    // A device the host's own person paired is judged as the person, and its
    // shell is journaled as that device.
    const pairedRequest = post(command);
    bindPrincipalRouteContext(pairedRequest, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000924" as never,
        admittedBy: "host-person",
      }),
      scopeId: remoteDeviceId as never,
    });
    await route(pairedRequest);
    expect(execute).toHaveBeenLastCalledWith(
      remoteDeviceId,
      "local-window",
      command,
      {
        kind: "remote-device",
        actorId: remoteDeviceId,
        deviceId: remoteDeviceId,
      },
      {
        deviceId: remoteDeviceId,
        sessionId: "00000000-0000-4000-8000-000000000924",
        credentialGeneration: 1,
      },
    );
  });

  it("tells a window or device that acts as the person which shells a Project is running and where each was opened, and refuses a device below Full, a hub member and an agent grant", async () => {
    const terminalProjectId = "00000000-0000-4000-8000-000000000960";
    const phoneId = "00000000-0000-4000-8000-000000000961";
    const guestId = "00000000-0000-4000-8000-000000000962";
    const windowShell = "00000000-0000-4000-8000-000000000963";
    const phoneShell = "00000000-0000-4000-8000-000000000964";
    const person = { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000965" } as const;
    const typed: string[] = [];
    const running = (terminalId: string) => ({
      terminalId,
      status: "running" as const,
      canRerun: false,
      transcript: { chunks: [], byteLength: 0, truncated: false, characters: 0 },
    });
    let sequence = 0;
    const projectTerminals = new ProjectTerminalService({
      terminals: {
        launch: async (launch) => running(launch.terminalId),
        observe: () => () => undefined,
        readSince: (terminalId) => ({
          text: "",
          replace: false,
          characters: 0,
          snapshot: running(terminalId),
        }),
        write: (_terminalId, data) => void typed.push(data),
        resize: () => undefined,
        terminate: async (terminalId) => ({ ...running(terminalId), status: "interrupted" }),
      },
      readProject: () =>
        decodeProject({
          id: terminalProjectId,
          name: "Octant",
          lifecycle: "active",
          pinned: false,
          rank: "1/1",
          version: 1,
          createdAt: now,
          updatedAt: now,
          type: "code",
          binding: { canonicalRoot: "/Users/person/code/octant" },
          bindingHistory: [
            {
              revisionId: bindingRevisionId,
              revision: 1,
              currentBinding: { canonicalRoot: "/Users/person/code/octant" },
              actor: person,
              changedAt: now,
            },
          ],
          codeAccessPersistence: "current-session",
        }),
      // As the host wires it: the window holds the Project, and a device
      // reaches it only while it acts as the person.
      canAccessProject: (scope) => String(scope) === String(windowId) || String(scope) === phoneId,
      personPairedDevice: (scope) => String(scope) === phoneId,
      isPersonPairedDeviceCurrent: (deviceId) => deviceId === phoneId,
      deviceName: (deviceId) => (deviceId === phoneId ? "Pocket phone" : undefined),
      resolveRoot: async () => "/Users/person/code/octant",
      suggestActions: async () => [],
      readRunning: () => [],
      journal: { append: vi.fn() },
      actor: person as never,
      uuid: () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`,
      clock: () => now,
      strict: () => false,
    });
    const route = routeFixture({}, undefined, projectTerminals);
    const send = (
      body: unknown,
      device?: Pick<
        Parameters<typeof createRemoteDevicePrincipal>[0],
        "admittedBy" | "accessLevel"
      > & { readonly origin?: string; readonly deviceId: string },
    ) => {
      const sent = request("/api/code/project-terminals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (device !== undefined) {
        const { deviceId, ...principal } = device;
        bindPrincipalRouteContext(sent, {
          principal: createRemoteDevicePrincipal({
            hostId: "local" as never,
            deviceId: deviceId as never,
            credentialGeneration: 1,
            origin: "https://octant.invalid",
            protocolVersion: 1,
            capabilityDigest: "b".repeat(64),
            sessionId: "00000000-0000-4000-8000-000000000966" as never,
            ...principal,
          }),
          scopeId: deviceId as never,
        });
      }
      return route(sent).then((response) => response?.json());
    };
    const phone = { deviceId: phoneId, admittedBy: "host-person" as const };
    const start = (terminalId: string) => ({
      kind: "start",
      projectId: terminalProjectId,
      terminalId,
      columns: 100,
      rows: 30,
    });
    const listRunning = { kind: "list-running", projectId: terminalProjectId };

    expect(await send(start(windowShell))).toMatchObject({ kind: "project-terminal" });
    expect(await send(start(phoneShell), phone)).toMatchObject({ kind: "project-terminal" });

    expect(await send(listRunning)).toEqual({
      kind: "project-shells-running",
      projectId: terminalProjectId,
      shells: [
        { terminalId: windowShell, openedFrom: { kind: "here" } },
        { terminalId: phoneShell, openedFrom: { kind: "device", name: "Pocket phone" } },
      ],
    });
    expect(await send(listRunning, phone)).toEqual({
      kind: "project-shells-running",
      projectId: terminalProjectId,
      shells: [
        { terminalId: windowShell, openedFrom: { kind: "window" } },
        { terminalId: phoneShell, openedFrom: { kind: "here" } },
      ],
    });
    // The phone picks up the shell the window opened and types into it.
    expect(
      await send(
        { kind: "write", projectId: terminalProjectId, terminalId: windowShell, data: "ls\r" },
        phone,
      ),
    ).toMatchObject({ kind: "project-terminal", terminal: { state: "running" } });
    expect(typed).toEqual(["ls\r"]);

    for (const device of [
      { deviceId: guestId },
      { deviceId: guestId, admittedBy: "hub-roster" as const },
      {
        deviceId: guestId,
        admittedBy: "host-person" as const,
        accessLevel: "approve-and-steer" as const,
      },
      { deviceId: guestId, admittedBy: "host-person" as const, accessLevel: "read-only" as const },
      { deviceId: guestId, admittedBy: "host-person" as const, origin: AGENT_ACCESS_ORIGIN },
      // The same holds when such a session carries the phone's own scope.
      { deviceId: phoneId, admittedBy: "hub-roster" as const },
      { deviceId: phoneId, admittedBy: "host-person" as const, accessLevel: "read-only" as const },
    ]) {
      for (const command of [
        listRunning,
        { kind: "attach", projectId: terminalProjectId, terminalId: windowShell },
        { kind: "write", projectId: terminalProjectId, terminalId: phoneShell, data: "id\r" },
        { kind: "stop", projectId: terminalProjectId, terminalId: windowShell },
      ]) {
        expect(await send(command, device)).toMatchObject({
          kind: "project-terminal-refused",
          reason: "unauthorized",
        });
      }
    }
    expect(typed).toEqual(["ls\r"]);
    expect(await send(listRunning)).toMatchObject({
      shells: [{ terminalId: windowShell }, { terminalId: phoneShell }],
    });
  });

  it("reports Project terminals unavailable on a host without them", async () => {
    const response = await routeFixture()(
      request("/api/code/project-terminals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "attach",
          projectId: "00000000-0000-4000-8000-000000000920",
          terminalId: "00000000-0000-4000-8000-000000000921",
        }),
      }),
    );
    expect(response?.status).toBe(503);
  });

  it("carries language documents and reads with the window and caller the host proved", async () => {
    const fileId = "00000000-0000-4000-8000-000000000931";
    const syncDocument = vi.fn(async () => ({ status: "refused", reason: "no-reach" }));
    const read = vi.fn(async () => ({ status: "unavailable", reason: "starting" }));
    const route = routeFixture({}, undefined, undefined, [], { syncDocument, read });
    const post = (path: string, body: unknown) =>
      request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const open = {
      kind: "open",
      threadId,
      checkoutId,
      path: "src/file.ts",
      text: "export const a = 1;\n",
    };
    const diagnostics = { kind: "diagnostics", threadId, checkoutId, fileId };

    const opened = await route(post("/api/code/language/documents", open));
    expect(opened?.status).toBe(200);
    await expect(opened?.json()).resolves.toEqual({ status: "refused", reason: "no-reach" });
    expect(syncDocument).toHaveBeenCalledWith(
      { scopeId: windowId, principal: "local-window" },
      open,
    );
    const answered = await route(post("/api/code/language/read", diagnostics));
    await expect(answered?.json()).resolves.toEqual({ status: "unavailable", reason: "starting" });
    expect(read).toHaveBeenCalledWith(
      { scopeId: windowId, principal: "local-window" },
      diagnostics,
    );

    // A caller cannot name the window, open by a traversing host path, or read by
    // path. An absolute path passes the schema and the host places it in one of
    // the Project's extra folders or refuses it (see the language service tests).
    expect((await route(post("/api/code/language/documents", { ...open, windowId })))?.status).toBe(
      400,
    );
    expect(
      (await route(post("/api/code/language/documents", { ...open, path: "/etc/../passwd" })))
        ?.status,
    ).toBe(400);
    expect(
      (await route(post("/api/code/language/read", { ...diagnostics, path: "src/file.ts" })))
        ?.status,
    ).toBe(400);
    expect(syncDocument).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledOnce();

    // The remote gateway shares this chain; the service is told a device asks.
    const remoteDeviceId = "00000000-0000-4000-8000-000000000932";
    const remoteRequest = post("/api/code/language/read", diagnostics);
    bindPrincipalRouteContext(remoteRequest, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000933" as never,
      }),
      scopeId: remoteDeviceId as never,
    });
    await route(remoteRequest);
    expect(read).toHaveBeenLastCalledWith(
      { scopeId: remoteDeviceId, principal: "remote-device" },
      diagnostics,
    );
  });

  it.each(["revoked", "expired", "rotated", "rotated-with-header"] as const)(
    "revalidates bound local reference admission after a held Request body becomes %s",
    async (change) => {
      const store = new WindowAuthorityStore();
      let clock = 0;
      store.register({ windowId, capability, now: clock });
      const fileId = "00000000-0000-4000-8000-000000000931";
      const read = vi.fn(async () => ({
        status: "references",
        threadId,
        checkoutId,
        fileId,
        documentVersion: 1,
        documentRevision: "90000000-0000-4000-8000-000000000001",
        targets: [],
        truncated: false,
      }));
      const route = routeFixture(
        {},
        undefined,
        undefined,
        [],
        { syncDocument: vi.fn(), read },
        undefined,
        { store, now: () => clock },
      );
      const payload = {
        kind: "references",
        threadId,
        checkoutId,
        fileId,
        position: { line: 0, character: 0 },
        includeDeclaration: true,
        expectedVersion: 1,
        expectedRevision: "90000000-0000-4000-8000-000000000001",
      };
      let finish: () => void = () => undefined;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          finish = () => {
            controller.enqueue(new TextEncoder().encode(JSON.stringify(payload)));
            controller.close();
          };
        },
      });
      const init: RequestInit & { duplex: "half" } = {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        duplex: "half",
      };
      const pendingRequest = request("/api/code/language/read", init);
      bindPrincipalRouteContext(pendingRequest, {
        principal: resolveLocalWindowPrincipal({ request: pendingRequest, store, now: clock }),
        scopeId: windowId,
      });
      const answer = route(pendingRequest);
      expect(read).not.toHaveBeenCalled();
      if (change === "expired") clock = WINDOW_AUTHORITY_TTL_MS + 1;
      else {
        store.revoke(windowId);
        if (change === "rotated" || change === "rotated-with-header")
          store.register({ windowId, capability: "B".repeat(42) + "A", now: clock });
        if (change === "rotated-with-header")
          pendingRequest.headers.set("x-octant-window-capability", "B".repeat(42) + "A");
      }
      finish();
      expect((await answer)?.status).toBe(401);
      expect(read).not.toHaveBeenCalled();
    },
  );

  it.each(["local", "local-expired", "local-rotated", "local-replaced-header", "remote"] as const)(
    "answers current %s capability reads and suppresses a held answer after authority is lost",
    async (kind) => {
      const store = new WindowAuthorityStore();
      let clock = 1;
      store.register({ windowId, capability, now: 0 });
      const local = kind !== "remote";
      const fileId = "00000000-0000-4000-8000-000000000931";
      const deviceId = decodeWindowId("00000000-0000-4000-8000-000000000932");
      const scope = local ? windowId : deviceId;
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let block = false;
      const read = vi.fn(async () => {
        if (block) await held;
        return { status: "capabilities", threadId, checkoutId, fileId, references: "supported" };
      });
      const route = routeFixture(
        {},
        undefined,
        undefined,
        [],
        { syncDocument: vi.fn(), read },
        undefined,
        { store, now: () => clock },
      );
      const controller = new AbortController();
      const build = () => {
        const incoming = request("/api/code/language/read", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "capabilities", threadId, checkoutId, fileId }),
        });
        const principal = local
          ? resolveLocalWindowPrincipal({ request: incoming, store, now: 1 })
          : createRemoteDevicePrincipal({
              hostId: "local" as never,
              deviceId: deviceId as never,
              credentialGeneration: 1,
              origin: "https://octant.invalid",
              protocolVersion: 1,
              capabilityDigest: "b".repeat(64),
              sessionId: "00000000-0000-4000-8000-000000000933" as never,
            });
        bindPrincipalRouteContext(incoming, {
          principal,
          scopeId: scope,
          abortSignal: controller.signal,
        });
        return incoming;
      };
      const first = await route(build());
      expect(first?.status).toBe(200);
      await expect(first?.json()).resolves.toMatchObject({
        status: "capabilities",
        references: "supported",
      });
      expect(read).toHaveBeenLastCalledWith(
        expect.objectContaining({
          scopeId: scope,
          principal: local ? "local-window" : "remote-device",
          isCurrent: expect.any(Function),
        }),
        expect.objectContaining({ kind: "capabilities" }),
      );
      block = true;
      const incoming = build();
      const pending = route(incoming);
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
      if (!local) controller.abort();
      else if (kind === "local-expired") clock = WINDOW_AUTHORITY_TTL_MS + 1;
      else {
        store.revoke(windowId);
        if (kind !== "local") {
          store.register({ windowId, capability: "B".repeat(42) + "A", now: clock });
          if (kind === "local-replaced-header")
            incoming.headers.set("x-octant-window-capability", "B".repeat(42) + "A");
        }
      }
      release();
      const denied = await pending;
      expect(denied?.status).toBe(401);
      const body = await denied?.text();
      expect(body).toContain("unauthorized");
      expect(body).not.toContain(fileId);
      expect(body).not.toContain("supported");
    },
  );

  it.each(["revoked", "expired", "replaced-header"] as const)(
    "blocks the actual foreground sync before didChange after held root admission becomes %s",
    async (change) => {
      const f = codeLanguageReferencesFixture();
      const opened = await f.open();
      if (opened.status !== "synced" || opened.documentRevision === undefined)
        throw new Error("No acknowledged document");
      const store = new WindowAuthorityStore();
      let clock = 0;
      store.register({ windowId: f.caller.scopeId, capability, now: clock });
      const route = routeFixture({}, undefined, undefined, [], f.service, undefined, {
        store,
        now: () => clock,
      });
      const incoming = request("/api/code/language/documents", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "change",
          threadId: f.state.thread.id,
          checkoutId: f.state.checkout.id,
          fileId: f.fileId,
          text: "must not forward this draft",
          expectedRevision: opened.documentRevision,
        }),
      });
      bindPrincipalRouteContext(incoming, {
        principal: resolveLocalWindowPrincipal({ request: incoming, store, now: clock }),
        scopeId: f.caller.scopeId,
      });
      let release: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let waiting = false;
      f.state.controls.beforeRoot = async () => {
        waiting = true;
        await held;
      };
      const pending = route(incoming);
      try {
        await vi.waitFor(() => expect(waiting).toBe(true));
        if (change === "expired") clock = WINDOW_AUTHORITY_TTL_MS + 1;
        else {
          store.revoke(f.caller.scopeId);
          if (change === "replaced-header") {
            store.register({
              windowId: f.caller.scopeId,
              capability: "B".repeat(42) + "A",
              now: clock,
            });
            incoming.headers.set("x-octant-window-capability", "B".repeat(42) + "A");
          }
        }
        release();
        const answer = await pending;
        expect(answer?.status).toBe(401);
        expect(f.received.some((message) => message.method === "textDocument/didChange")).toBe(
          false,
        );
        expect(f.launches).toEqual([f.checkout]);
        const body = await answer?.text();
        expect(body).not.toContain(f.fileId);
        expect(body).not.toContain("must not forward");
      } finally {
        release();
        await pending;
      }
    },
  );
  it("retires the host-owned foreground sync proof when its route has settled", async () => {
    const f = codeLanguageReferencesFixture();
    const opened = await f.open();
    if (opened.status !== "synced" || opened.documentRevision === undefined)
      throw new Error("No acknowledged document");
    const store = new WindowAuthorityStore();
    store.register({ windowId: f.caller.scopeId, capability, now: 0 });
    const sync = vi.spyOn(f.service, "syncDocument");
    const route = routeFixture({}, undefined, undefined, [], f.service, undefined, {
      store,
      now: () => 1,
    });
    const incoming = request("/api/code/language/documents", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "change",
        threadId: f.state.thread.id,
        checkoutId: f.state.checkout.id,
        fileId: f.fileId,
        text: "current draft",
        expectedRevision: opened.documentRevision,
      }),
    });
    const response = await route(incoming);
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toMatchObject({ status: "synced", documentVersion: 2 });
    const caller = sync.mock.calls[0]?.[0];
    expect(caller?.isCurrent?.()).toBe(false);
    const result = await f.service.syncDocument(caller ?? f.caller, {
      kind: "change",
      threadId: f.state.thread.id,
      checkoutId: f.state.checkout.id,
      fileId: f.fileId,
      text: "late draft",
      expectedRevision: opened.documentRevision,
    });
    expect(result).toEqual({ status: "refused", reason: "no-reach" });
    expect(
      f.received.filter((message) => message.method === "textDocument/didChange"),
    ).toHaveLength(1);
    expect(f.launches).toEqual([f.checkout]);
  });

  it("carries a language server approval from a local window only, and refuses a paired device before the service", async () => {
    const approve = vi.fn(async () => ({
      status: "approved",
      threadId,
      checkoutId,
      scope: "checkout",
    }));
    const route = routeFixture({}, undefined, undefined, [], {
      syncDocument: vi.fn(),
      read: vi.fn(),
      approve,
    });
    const post = (body: unknown) =>
      request("/api/code/language/approvals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const approval = { threadId, checkoutId, path: "src/main.go", scope: "checkout" };

    const approved = await route(post(approval));
    expect(approved?.status).toBe(200);
    await expect(approved?.json()).resolves.toEqual({
      status: "approved",
      threadId,
      checkoutId,
      scope: "checkout",
    });
    expect(approve).toHaveBeenCalledWith(
      {
        scopeId: windowId,
        principal: "local-window",
        actor: expect.objectContaining({ kind: "local-user" }),
      },
      approval,
    );

    // A caller cannot name the window, the server, or a host path.
    for (const body of [
      { ...approval, windowId },
      { ...approval, component: "any" },
      { ...approval, path: "/etc/../passwd" },
      { ...approval, scope: "host" },
    ]) {
      expect((await route(post(body)))?.status).toBe(400);
    }
    expect(approve).toHaveBeenCalledOnce();

    const remoteDeviceId = "00000000-0000-4000-8000-000000000942";
    const remoteRequest = post(approval);
    bindPrincipalRouteContext(remoteRequest, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000943" as never,
      }),
      scopeId: remoteDeviceId as never,
    });
    expect((await route(remoteRequest))?.status).toBe(403);
    expect(approve).toHaveBeenCalledOnce();
  });

  it("serves debugging to the host's own person, and refuses any other device session before reading its request", async () => {
    const session = vi.fn(async () => ({ status: "refused", reason: "no-session" }));
    const attach = vi.fn(async () => ({ status: "refused", reason: "full-access-required" }));
    const debug = {
      configurations: vi.fn(),
      approve: vi.fn(),
      start: vi.fn(),
      attach,
      session,
    };
    const route = routeFixture({}, undefined, undefined, [], undefined, debug);
    const post = (path: string, body: unknown) =>
      request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const call = {
      threadId,
      checkoutId,
      sessionId: "00000000-0000-4000-8000-000000000951",
      request: { kind: "state" },
    };
    const answered = await route(post("/api/code/debug/session", call));
    expect(answered?.status).toBe(200);
    await expect(answered?.json()).resolves.toEqual({ status: "refused", reason: "no-session" });
    expect(session).toHaveBeenCalledWith(
      {
        scopeId: windowId,
        principal: "local-window",
        actor: expect.objectContaining({ kind: "local-user" }),
      },
      call,
    );

    // No request outside the closed list decodes: `attach`, a memory read, or
    // a window named by the caller.
    for (const body of [
      { ...call, request: { kind: "attach", processId: 1 } },
      { ...call, request: { kind: "read-memory", memoryReference: "0x0" } },
      { ...call, windowId },
    ]) {
      expect((await route(post("/api/code/debug/session", body)))?.status).toBe(400);
    }
    expect(session).toHaveBeenCalledOnce();

    for (const path of [
      "/api/code/debug/configurations",
      "/api/code/debug/approvals",
      "/api/code/debug/start",
      "/api/code/debug/attach",
      "/api/code/debug/session",
    ]) {
      const remoteDeviceId = "00000000-0000-4000-8000-000000000952";
      const remoteRequest = post(path, call);
      bindPrincipalRouteContext(remoteRequest, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000953" as never,
        }),
        scopeId: remoteDeviceId as never,
      });
      expect((await route(remoteRequest))?.status).toBe(403);
    }
    expect(debug.configurations).not.toHaveBeenCalled();
    expect(debug.approve).not.toHaveBeenCalled();
    expect(debug.start).not.toHaveBeenCalled();
    expect(debug.attach).not.toHaveBeenCalled();
    expect(session).toHaveBeenCalledOnce();

    // Local attach reaches the service and decodes its refusal/answer cleanly.
    const attachRequest = {
      threadId,
      checkoutId,
      adapter: "10000000-0000-4000-8000-000000000001/adapter",
      target: { kind: "process", processId: 4242 },
      breakpoints: [],
    };
    const attachAnswered = await route(post("/api/code/debug/attach", attachRequest));
    expect(attachAnswered?.status).toBe(200);
    await expect(attachAnswered?.json()).resolves.toEqual({
      status: "refused",
      reason: "full-access-required",
    });
    expect(attach).toHaveBeenCalledWith(
      {
        scopeId: windowId,
        principal: "local-window",
        actor: expect.objectContaining({ kind: "local-user" }),
      },
      attachRequest,
    );
    expect(
      (await route(post("/api/code/debug/attach", { ...attachRequest, windowId })))?.status,
    ).toBe(400);

    // A device the host's own person paired is that person: its request
    // reaches the service, judged as a local window's and named as the device's.
    const pairedDeviceId = "00000000-0000-4000-8000-000000000954";
    const pairedRequest = post("/api/code/debug/session", call);
    bindPrincipalRouteContext(pairedRequest, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: pairedDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000955" as never,
        admittedBy: "host-person",
      }),
      scopeId: pairedDeviceId as never,
    });
    expect((await route(pairedRequest))?.status).toBe(200);
    expect(session).toHaveBeenLastCalledWith(
      {
        scopeId: pairedDeviceId,
        principal: "local-window",
        actor: { kind: "remote-device", actorId: pairedDeviceId, deviceId: pairedDeviceId },
      },
      expect.anything(),
    );

    expect((await routeFixture()(post("/api/code/debug/session", call)))?.status).toBe(503);
  });

  it("reports language services unavailable on a host without them", async () => {
    const response = await routeFixture()(
      request("/api/code/language/read", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "diagnostics",
          threadId,
          checkoutId,
          fileId: "00000000-0000-4000-8000-000000000931",
        }),
      }),
    );
    expect(response?.status).toBe(503);
  });

  it("inspects a terminal through a non-journaling authenticated route", async () => {
    const inspectTerminal = vi.fn(async () => ({
      terminalId: "00000000-0000-4000-8000-000000000911",
      state: "running" as const,
    }));
    const executeOperation = vi.fn();
    const route = routeFixture({ inspectTerminal, executeOperation });
    const input = {
      threadId,
      checkoutId,
      terminalId: "00000000-0000-4000-8000-000000000911",
    };

    const response = await route(
      request("/api/code/terminals/inspect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      }),
    );

    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({
      terminalId: input.terminalId,
      state: "running",
    });
    expect(inspectTerminal).toHaveBeenCalledWith(windowId, input);
    expect(executeOperation).not.toHaveBeenCalled();
  });

  it("streams a terminal's output as lines under the authenticated window, without the journal", async () => {
    const terminalId = "00000000-0000-4000-8000-000000000911";
    const watchTerminal = vi.fn(async (..._args: unknown[]) =>
      (async function* () {
        yield { terminalId, text: "hello\n", replace: true, characters: 6, state: "running" };
        yield { terminalId, text: "", replace: false, characters: 6, state: "exited", exitCode: 0 };
      })(),
    );
    const executeOperation = vi.fn();
    const route = routeFixture({ watchTerminal, executeOperation });

    const response = await route(
      request(
        `/api/code/terminals/live?threadId=${threadId}&checkoutId=${checkoutId}&terminalId=${terminalId}&afterCharacters=3&operationId=00000000-0000-4000-8000-000000000912`,
      ),
    );

    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("application/x-ndjson");
    const lines = (await response!.text()).trim().split("\n");
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      { terminalId, text: "hello\n", replace: true, characters: 6, state: "running" },
      { terminalId, text: "", replace: false, characters: 6, state: "exited", exitCode: 0 },
    ]);
    expect(watchTerminal).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({
        threadId,
        checkoutId,
        terminalId,
        afterCharacters: 3,
        operationId: "00000000-0000-4000-8000-000000000912",
      }),
    );
    expect(executeOperation).not.toHaveBeenCalled();
  });

  it("lets go of the frame source when the client leaves or the stream breaks", async () => {
    const terminalId = "00000000-0000-4000-8000-000000000911";
    const query = `threadId=${threadId}&checkoutId=${checkoutId}&terminalId=${terminalId}`;
    const source = (frames: () => Promise<IteratorResult<unknown>>) => {
      const returned = vi.fn(async () => ({ done: true as const, value: undefined }));
      const iterable = {
        [Symbol.asyncIterator]: () => ({ next: frames, return: returned }),
      };
      return { iterable, returned };
    };

    // The client has gone before the first pull.
    const gone = source(async () => ({ done: true, value: undefined }));
    const controller = new AbortController();
    controller.abort();
    const left = await routeFixture({ watchTerminal: vi.fn(async () => gone.iterable) })(
      request(`/api/code/terminals/live?${query}`, { signal: controller.signal }),
    );
    await left!.text();
    expect(gone.returned).toHaveBeenCalled();

    // A frame that cannot be encoded breaks the stream.
    const broken = source(async () => ({ done: false, value: { not: "a frame" } }));
    const failed = await routeFixture({ watchTerminal: vi.fn(async () => broken.iterable) })(
      request(`/api/code/terminals/live?${query}`),
    );
    await failed!.text();
    expect(broken.returned).toHaveBeenCalled();
  });

  it("answers a refused terminal stream with a status, never an empty stream", async () => {
    const terminalId = "00000000-0000-4000-8000-000000000911";
    const unauthorized = Object.assign(new Error("refused"), {
      failure: { category: "unauthorized", message: "Terminal output is unauthorized." },
    });
    const refused = routeFixture({
      watchTerminal: vi.fn(async () => {
        throw unauthorized;
      }),
    });
    const query = `threadId=${threadId}&checkoutId=${checkoutId}&terminalId=${terminalId}`;

    expect((await refused(request(`/api/code/terminals/live?${query}`)))?.status).toBe(401);
    // A host without the stream says so, so the window reads the journal instead.
    expect((await routeFixture()(request(`/api/code/terminals/live?${query}`)))?.status).toBe(503);
    // Window identity comes from the capability, never from the query.
    const forged = await routeFixture({ watchTerminal: vi.fn() })(
      request(`/api/code/terminals/live?${query}&windowId=${windowId}`),
    );
    expect(forged?.status).toBe(400);
    const missing = await routeFixture({ watchTerminal: vi.fn() })(
      request(`/api/code/terminals/live?threadId=${threadId}&checkoutId=${checkoutId}`),
    );
    expect(missing?.status).toBe(400);
  });

  it("rejects a crossed Code operation response identity", async () => {
    const route = routeFixture({
      executeOperation: vi.fn(async () => ({
        kind: "operation-accepted",
        operationId: "00000000-0000-4000-8000-000000000999",
      })),
    });

    const response = await route(
      request("/api/code/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "stop-terminal",
          operationId: "00000000-0000-4000-8000-000000000910",
          threadId,
          checkoutId,
          terminalId: "00000000-0000-4000-8000-000000000911",
        }),
      }),
    );

    expect(response?.status).toBe(503);
  });

  it("reads a strict thread identity without accepting caller window identity", async () => {
    const read = vi.fn(() => ({ thread, checkout, lastSequence: 0 }));
    const route = routeFixture({ read });

    expect((await route(request(`/api/code/threads/${threadId}`)))?.status).toBe(200);
    expect(read).toHaveBeenCalledWith(windowId, threadId, { worktreeCleanup: false });
    // Only a client that says it reads the cleaned-up worktree field is sent it.
    await route(request(`/api/code/threads/${threadId}?reads=worktree-cleanup`));
    expect(read).toHaveBeenLastCalledWith(windowId, threadId, { worktreeCleanup: true });
    expect(
      (
        await route(
          request(`/api/code/threads/${threadId}?windowId=00000000-0000-4000-8000-000000000999`),
        )
      )?.status,
    ).toBe(400);
  });

  it("returns at most 100 bounded NDJSON frames after a strict cursor", async () => {
    const subscribe = vi.fn(async function* () {
      for (let index = 0; index < 101; index += 1) {
        yield { ...frame, sequence: 42 + index } as CheckoutThreadEventFrame;
      }
    });
    const route = routeFixture({ subscribe });

    const response = await route(request(`/api/code/threads/${threadId}/events?afterSequence=41`));
    const lines = (await response?.text())?.trim().split("\n") ?? [];

    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("application/x-ndjson");
    expect(lines).toHaveLength(100);
    expect(
      lines.every((line) => Buffer.byteLength(`${line}\n`) <= MAX_CODE_NDJSON_LINE_BYTES),
    ).toBe(true);
    expect(subscribe).toHaveBeenCalledWith(windowId, threadId, 41, expect.any(AbortSignal));
  });

  it("answers thread events at once with wait=0 instead of waiting for the next change", async () => {
    const subscribe = vi.fn(async function* () {
      yield { ...frame, sequence: 42 } as CheckoutThreadEventFrame;
    });
    const route = routeFixture({ subscribe });

    const response = await route(
      request(`/api/code/threads/${threadId}/events?afterSequence=41&wait=0`),
    );

    expect(response?.status).toBe(200);
    expect((await response?.text())?.trim().split("\n")).toHaveLength(1);
    // No signal tells the service to stop once caught up rather than park on
    // the next change, which a paired computer's bounded channel cannot hold.
    expect(subscribe).toHaveBeenCalledWith(windowId, threadId, 41, undefined);
  });

  it("refuses a thread events wait other than 0 and any other extra query", async () => {
    const route = routeFixture({ subscribe: vi.fn(async function* () {}) });

    for (const query of ["afterSequence=41&wait=1", "afterSequence=41&wait=0&x=1"]) {
      expect((await route(request(`/api/code/threads/${threadId}/events?${query}`)))?.status).toBe(
        400,
      );
    }
  });

  it("replays strict operation frames through the authenticated thread scope", async () => {
    const operationFrame = {
      threadId,
      operationId,
      cursor: 1,
      occurredAt: now,
      event: { kind: "operation-state", state: "completed" },
    } as CodeOperationEventFrame;
    const subscribeOperation = vi.fn(async function* () {
      yield operationFrame;
    });
    const route = routeFixture({ subscribeOperation });

    const response = await route(
      request(`/api/code/threads/${threadId}/operations/${operationId}/events?afterCursor=0`),
    );

    expect(response?.status).toBe(200);
    await expect(response?.text()).resolves.toBe(`${JSON.stringify(operationFrame)}\n`);
    expect(subscribeOperation).toHaveBeenCalledWith(
      windowId,
      threadId,
      operationId,
      0,
      expect.any(AbortSignal),
    );
  });

  // One read carries both marks: the reason (Decline with a reason) and the
  // session answer (Allow for this session).
  it.each([
    "says what an ask can be answered with only to a reader that asked for it, and never to an agent",
    "offers Allow for this session to every reader that asked for it, and never to an agent",
  ])("%s", async () => {
    const approvalFrame = {
      threadId,
      operationId,
      cursor: 1,
      occurredAt: now,
      event: {
        kind: "approval-requested",
        approvalId: "00000000-0000-4000-8000-0000000009e1",
        action: "provider-tool",
        summary: "Edit src/a.ts",
        answers: { reason: true, session: "offered" },
      },
    } as CodeOperationEventFrame;
    const subscribeOperation = vi.fn(async function* () {
      yield approvalFrame;
    });
    const route = routeFixture({ subscribeOperation });
    const remoteDeviceId = "00000000-0000-4000-8000-0000000009e3";
    const read = async (query: string, agent = false) => {
      const sent = request(
        `/api/code/threads/${threadId}/operations/${operationId}/events?afterCursor=0${query}`,
      );
      if (agent)
        bindPrincipalRouteContext(sent, {
          principal: createRemoteDevicePrincipal({
            hostId: "local" as never,
            deviceId: remoteDeviceId as never,
            credentialGeneration: 1,
            origin: "octant-agent-access",
            protocolVersion: 1,
            capabilityDigest: "b".repeat(64),
            sessionId: "00000000-0000-4000-8000-0000000009e2" as never,
            admittedBy: "host-person",
          }),
          scopeId: remoteDeviceId as never,
        });
      const response = await route(sent);
      expect(response?.status).toBe(200);
      return JSON.parse((await response?.text()) ?? "{}") as { event: Record<string, unknown> };
    };
    expect((await read("")).event).not.toHaveProperty("answers");
    expect((await read("&reads=approval-answers")).event).toMatchObject({
      answers: { reason: true, session: "offered" },
    });
    expect((await read("&reads=approval-answers", true)).event).not.toHaveProperty("answers");
  });

  it("reads an answered approval and its answer's result as before to a reader that did not ask for approval answers", async () => {
    // A client built before Allow for this session and Decline with a reason
    // decodes these frames strictly; a field it does not know stops the read.
    const frames: ReadonlyArray<CodeOperationEventFrame> = [
      {
        threadId,
        operationId,
        cursor: 1,
        occurredAt: now,
        event: {
          kind: "approval-answered",
          approvalId: "00000000-0000-4000-8000-0000000009e4",
          decision: "approved",
          kept: "session",
        },
      },
      {
        threadId,
        operationId,
        cursor: 2,
        occurredAt: now,
        event: {
          kind: "operation-result",
          result: {
            kind: "provider-turn-state",
            operationId,
            state: "running",
            declineReason: "delivered",
          },
        },
      },
    ] as never;
    const route = routeFixture({
      subscribeOperation: vi.fn(async function* () {
        yield* frames;
      }),
    });
    const read = async (query: string) => {
      const response = await route(
        request(
          `/api/code/threads/${threadId}/operations/${operationId}/events?afterCursor=0${query}`,
        ),
      );
      expect(response?.status).toBe(200);
      return ((await response?.text()) ?? "")
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as { event: Record<string, unknown> });
    };
    const [answered, result] = await read("");
    expect(answered?.event).toMatchObject({ kind: "approval-answered", decision: "approved" });
    expect(answered?.event).not.toHaveProperty("kept");
    expect(result?.event["result"]).toMatchObject({ kind: "provider-turn-state" });
    expect(result?.event["result"]).not.toHaveProperty("declineReason");
    const [keptAnswer, keptResult] = await read("&reads=approval-answers");
    expect(keptAnswer?.event).toMatchObject({ kept: "session" });
    expect(keptResult?.event["result"]).toMatchObject({ declineReason: "delivered" });
  });

  it("streams a turn another thread started without its sender, and the messages it sent only to a reader that asked", async () => {
    // A phone built before message senders decodes these frames strictly; a
    // field it does not know stops it following the turn.
    const receipt = { threadId: "00000000-0000-4000-8000-0000000009e5", state: "delivered" };
    const frames = [
      {
        kind: "conversation-turn-started",
        prompt: { contentId, digest: "a".repeat(64), byteLength: 5 },
        providerInstanceId: "00000000-0000-4000-8000-0000000009e6",
        modelId: "model",
        sessionId: "00000000-0000-4000-8000-0000000009e8",
        sender: {
          kind: "thread",
          threadId: "00000000-0000-4000-8000-0000000009e5",
          textAt: { start: 0, end: 5 },
        },
      },
      {
        kind: "tool-activity",
        toolCallId: "00000000-0000-4000-8000-0000000009e7",
        toolName: "octant_threads",
        state: "completed",
        summary: "Sent a message.",
        sentMessages: [receipt],
      },
    ].map((event, index) => ({
      threadId,
      operationId,
      cursor: index + 1,
      occurredAt: now,
      event,
    })) as unknown as ReadonlyArray<CodeOperationEventFrame>;
    const route = routeFixture({
      subscribeOperation: vi.fn(async function* () {
        yield* frames;
      }),
      holdsOperationRead: () => false,
    });
    const read = async (query: string, held: boolean) => {
      const asking = request(
        `/api/code/threads/${threadId}/operations/${operationId}/events?afterCursor=0${query}`,
      );
      if (held) asking.headers.set("accept", HELD_STREAM_MEDIA_TYPE);
      const response = await route(asking);
      expect(response?.status).toBe(200);
      return ((await response?.text()) ?? "")
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line) => (JSON.parse(line) as { event: Record<string, unknown> }).event);
    };

    for (const held of [false, true]) {
      const before = await read("", held);
      expect(before.map((event) => event["kind"])).toEqual([
        "conversation-turn-started",
        "tool-activity",
      ]);
      expect(before[0]).not.toHaveProperty("sender");
      expect(before[1]).not.toHaveProperty("sentMessages");
      const asked = await read("&reads=approval-answers", held);
      expect(asked[0]).not.toHaveProperty("sender");
      expect(asked[1]).toMatchObject({ sentMessages: [receipt] });
    }
  });

  it("enriches provider text frames in one authorized batch", async () => {
    const operationFrame = {
      threadId,
      operationId,
      cursor: 1,
      occurredAt: now,
      event: {
        kind: "provider-content" as const,
        channel: "message" as const,
        content: { contentId, digest, byteLength: 12 },
      },
    };
    const subscribeOperation = vi.fn(async function* () {
      yield operationFrame;
    });
    const readOperationContents = vi.fn(async () => ({
      threadId,
      items: [{ operationId, contentId, text: "Immediate text" }],
    }));
    const route = routeFixture({ subscribeOperation, readOperationContents });

    const response = await route(
      request(`/api/code/threads/${threadId}/operations/${operationId}/events?afterCursor=0`),
    );

    expect(response?.status).toBe(200);
    await expect(response?.text()).resolves.toBe(
      `${JSON.stringify({ ...operationFrame, displayText: "Immediate text" })}\n`,
    );
    expect(readOperationContents).toHaveBeenCalledWith(windowId, {
      threadId,
      items: [{ operationId, contentId }],
    });
  });

  it("inlines terminal output text so the renderer needs no second read per chunk", async () => {
    const operationFrame = {
      threadId,
      operationId,
      cursor: 1,
      occurredAt: now,
      event: {
        kind: "terminal-output" as const,
        terminalId: "00000000-0000-4000-8000-000000000911",
        content: { contentId, digest, byteLength: 12 },
        replace: false,
      },
    };
    const subscribeOperation = vi.fn(async function* () {
      yield operationFrame;
    });
    const readOperationContents = vi.fn(async () => ({
      threadId,
      items: [{ operationId, contentId, text: "$ bun test\n" }],
    }));
    const route = routeFixture({ subscribeOperation, readOperationContents });

    const response = await route(
      request(`/api/code/threads/${threadId}/operations/${operationId}/events?afterCursor=0`),
    );

    expect(response?.status).toBe(200);
    await expect(response?.text()).resolves.toBe(
      `${JSON.stringify({ ...operationFrame, displayText: "$ bun test\n" })}\n`,
    );
  });

  it("chunks operation stream enrichment within the evidence batch contract", async () => {
    const frames = Array.from({ length: 65 }, (_, index) => {
      const frameContentId = `10000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
      return {
        threadId,
        operationId,
        cursor: index + 1,
        occurredAt: now,
        event: {
          kind: "provider-content" as const,
          channel: "message" as const,
          content: { contentId: frameContentId, digest, byteLength: 1 },
        },
      };
    });
    const subscribeOperation = vi.fn(async function* () {
      yield* frames;
    });
    const readOperationContents = vi.fn(
      async (
        _windowId: unknown,
        input: {
          readonly items: ReadonlyArray<{
            readonly operationId: string;
            readonly contentId: string;
          }>;
        },
      ) => {
        expect(input.items.length).toBeLessThanOrEqual(MAX_CODE_EVIDENCE_BATCH_ITEMS);
        return {
          threadId,
          items: input.items.map((item) => ({ ...item, text: "x" })),
        };
      },
    );
    const route = routeFixture({ subscribeOperation, readOperationContents });

    const response = await route(
      request(`/api/code/threads/${threadId}/operations/${operationId}/events?afterCursor=0`),
    );
    const lines = (await response?.text())?.trim().split("\n") ?? [];

    expect(response?.status).toBe(200);
    expect(readOperationContents).toHaveBeenCalledTimes(2);
    expect(lines).toHaveLength(65);
    expect(lines.every((line) => JSON.parse(line).displayText === "x")).toBe(true);
  });

  describe("live operation events", () => {
    const eventsPath = `/api/code/threads/${threadId}/operations/${operationId}/events`;
    const live = (query = "afterCursor=0", init: RequestInit = {}) =>
      request(`${eventsPath}?${query}`, {
        ...init,
        headers: { accept: HELD_STREAM_MEDIA_TYPE },
      });
    const frame = (cursor: number, event: Record<string, unknown>) =>
      ({ threadId, operationId, cursor, occurredAt: now, event }) as CodeOperationEventFrame;
    const words = (cursor: number) =>
      frame(cursor, {
        kind: "provider-content",
        channel: "message",
        content: { contentId, digest, byteLength: 4 },
      });

    /** A journal the test writes to, read the way the operation service reads it. */
    function runningOperation() {
      const journal: CodeOperationEventFrame[] = [];
      const waiting = new Set<() => void>();
      const state = { held: true, refuses: undefined as unknown, waits: 0 };
      const subscribeOperation = vi.fn(async function* (
        _windowId: unknown,
        _threadId: unknown,
        _operationId: unknown,
        afterCursor: number,
        signal?: AbortSignal,
      ) {
        const after = () => journal.filter((each) => each.cursor > afterCursor).slice(0, 100);
        if (state.refuses !== undefined) throw state.refuses;
        if (after().length === 0 && signal !== undefined && state.held && !signal.aborted) {
          state.waits += 1;
          await new Promise<void>((resolve) => {
            const end = () => {
              waiting.delete(end);
              signal.removeEventListener("abort", end);
              resolve();
            };
            waiting.add(end);
            signal.addEventListener("abort", end, { once: true });
          });
        }
        yield* after();
      });
      const wake = () => {
        for (const end of waiting) end();
      };
      return {
        state,
        waiting,
        write(...frames: ReadonlyArray<CodeOperationEventFrame>) {
          journal.push(...frames);
          wake();
        },
        /** The host's own wait ran out with nothing journaled. */
        quietFor5Seconds: wake,
        overrides: {
          subscribeOperation,
          holdsOperationRead: () => state.held,
          readOperationContents: async (
            _windowId: unknown,
            input: { readonly items: ReadonlyArray<Record<string, unknown>> },
          ) => ({ threadId, items: input.items.map((item) => ({ ...item, text: "word" })) }),
        },
      };
    }

    function reader(response: Response | undefined) {
      const chunks = response!.body!.getReader();
      const decoder = new TextDecoder();
      return {
        next: async () => {
          const { done, value } = await chunks.read();
          return done ? undefined : decoder.decode(value);
        },
        cancel: () => chunks.cancel(),
      };
    }
    const lines = (chunk: string | undefined) =>
      (chunk ?? "")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as { cursor: number; displayText?: string });

    it("sends each frame as it is journaled, with its text, while the turn runs", async () => {
      const operation = runningOperation();
      operation.write(words(1));
      const response = await routeFixture(operation.overrides)(live());
      expect(response?.status).toBe(200);
      expect(response?.headers.get("content-type")).toBe("application/x-ndjson");
      const body = reader(response);

      expect(lines(await body.next())).toEqual([
        expect.objectContaining({ cursor: 1, displayText: "word" }),
      ]);
      const next = body.next();
      await vi.waitFor(() => expect(operation.waiting.size).toBe(1));
      operation.write(words(2));
      expect(lines(await next)).toEqual([
        expect.objectContaining({ cursor: 2, displayText: "word" }),
      ]);
      await body.cancel();
    });

    it("goes on past the running result a turn's start journals, and ends after the frame that ended it", async () => {
      const operation = runningOperation();
      operation.write(
        frame(1, {
          kind: "operation-result",
          result: {
            kind: "provider-turn-state",
            operationId,
            state: "running",
          },
        }),
      );
      const body = reader(await routeFixture(operation.overrides)(live()));
      expect(lines(await body.next())).toHaveLength(1);

      const next = body.next();
      await vi.waitFor(() => expect(operation.waiting.size).toBe(1));
      operation.write(words(2), frame(3, { kind: "operation-state", state: "completed" }));
      expect(lines(await next).map(({ cursor }) => cursor)).toEqual([2, 3]);
      await expect(body.next()).resolves.toBeUndefined();
      expect(operation.waiting.size).toBe(0);
    });

    it("sends a blank line for a wait that brought nothing, and opens at once on a quiet turn", async () => {
      const operation = runningOperation();
      const body = reader(await routeFixture(operation.overrides)(live()));
      await expect(body.next()).resolves.toBe("\n");

      const beat = body.next();
      await vi.waitFor(() => expect(operation.waiting.size).toBe(1));
      operation.quietFor5Seconds();
      await expect(beat).resolves.toBe("\n");

      const next = body.next();
      await vi.waitFor(() => expect(operation.waiting.size).toBe(1));
      operation.write(words(1));
      expect(lines(await next)).toHaveLength(1);
      await body.cancel();
    });

    it("ends after five quiet minutes, and lets a reader's newer streams replace its oldest", async () => {
      const operation = runningOperation();
      const route = routeFixture(operation.overrides);
      const body = reader(await route(live()));
      // The opening line counts among them.
      for (let line = 1; line < MAX_HELD_STREAM_BLANK_LINES; line += 1) {
        await body.next();
        await vi.waitFor(() => expect(operation.waiting.size).toBe(1));
        operation.quietFor5Seconds();
      }
      await expect(body.next()).resolves.toBe("\n");
      await expect(body.next()).resolves.toBeUndefined();
      expect(operation.waiting.size).toBe(0);

      const streams = [];
      for (let attempt = 0; attempt < 3; attempt += 1) streams.push(reader(await route(live())));
      for (const each of streams.slice(1)) await expect(each.next()).resolves.toBe("\n");
      await streams[0]?.next();
      await expect(streams[0]?.next()).resolves.toBeUndefined();
      await vi.waitFor(() => expect(operation.waiting.size).toBe(2));
      for (const each of streams) await each.cancel();
    });

    it("ends when no turn holds the operation any more, after what was journaled last", async () => {
      const operation = runningOperation();
      const body = reader(await routeFixture(operation.overrides)(live()));
      await body.next();
      const next = body.next();
      await vi.waitFor(() => expect(operation.waiting.size).toBe(1));
      operation.state.held = false;
      operation.write(words(1));
      expect(lines(await next)).toHaveLength(1);
      await expect(body.next()).resolves.toBeUndefined();
    });

    it("ends after 1,000 frames, so the reader opens it again from its cursor", async () => {
      const operation = runningOperation();
      operation.write(...Array.from({ length: 1_050 }, (_, index) => words(index + 1)));
      const response = await routeFixture(operation.overrides)(live());
      const all = lines(await response?.text());
      expect(all).toHaveLength(1_000);
      expect(all.at(-1)?.cursor).toBe(1_000);
      expect(operation.waiting.size).toBe(0);
    });

    it("answers a refusal and a cursor gap with their status, before any stream", async () => {
      const refused = runningOperation();
      refused.state.refuses = Object.assign(new Error("refused"), {
        failure: { category: "unauthorized", message: "Thread request is unauthorized." },
      });
      expect((await routeFixture(refused.overrides)(live()))?.status).toBe(401);

      const gap = runningOperation();
      gap.write(words(3));
      expect((await routeFixture(gap.overrides)(live()))?.status).toBe(409);
      expect((await routeFixture(gap.overrides)(live("afterCursor=x")))?.status).toBe(400);
    });

    it("ends when a read refuses in the middle of the stream", async () => {
      const operation = runningOperation();
      operation.write(words(1));
      const body = reader(await routeFixture(operation.overrides)(live()));
      await body.next();
      const next = body.next();
      await vi.waitFor(() => expect(operation.waiting.size).toBe(1));
      operation.state.refuses = new Error("no longer allowed");
      operation.quietFor5Seconds();
      // The wait that was under way still answers; the read after it is refused.
      await expect(next).resolves.toBe("\n");
      await expect(body.next()).resolves.toBeUndefined();
    });

    it("stops when the window that asked no longer holds its authority", async () => {
      const store = new WindowAuthorityStore();
      store.register({ windowId, capability, now: 0 });
      const operation = runningOperation();
      operation.write(words(1));
      const route = routeFixture(
        operation.overrides,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { store, now: () => 1 },
      );
      const body = reader(await route(live()));
      await body.next();
      const next = body.next();
      await vi.waitFor(() => expect(operation.waiting.size).toBe(1));
      store.revoke(windowId);
      // The read that was waiting finds the frame, and its reader may not have it.
      operation.write(words(2));
      await expect(next).resolves.toBeUndefined();
    });

    it.each(["the reader cancels the body", "the request is aborted"])(
      "leaves nothing waiting when %s",
      async (how) => {
        const operation = runningOperation();
        const abort = new AbortController();
        const asked = live("afterCursor=0", { signal: abort.signal });
        const body = reader(await routeFixture(operation.overrides)(asked));
        await body.next();
        const next = body.next();
        await vi.waitFor(() => expect(operation.waiting.size).toBe(1));

        if (how === "the request is aborted") abort.abort();
        else await body.cancel();

        await expect(next).resolves.toBeUndefined();
        await vi.waitFor(() => expect(operation.waiting.size).toBe(0));
        const waits = operation.state.waits;
        operation.write(words(1));
        await Promise.resolve();
        expect(operation.state.waits).toBe(waits);
      },
    );

    it("answers a reader that does not ask for the stream as before, in one batch", async () => {
      const operation = runningOperation();
      operation.write(words(1), words(2));
      const route = routeFixture(operation.overrides);
      for (const accept of [undefined, "application/x-ndjson", `${HELD_STREAM_MEDIA_TYPE};q=0`]) {
        const response = await route(
          request(`${eventsPath}?afterCursor=0`, {
            headers: accept === undefined ? {} : { accept },
          }),
        );
        expect(lines(await response?.text())).toHaveLength(2);
      }
      expect(operation.state.waits).toBe(0);
    });

    it("answers one batch when the service cannot say whether a turn still runs", async () => {
      const operation = runningOperation();
      operation.write(words(1));
      const { holdsOperationRead: _held, ...overrides } = operation.overrides;
      const response = await routeFixture(overrides)(live());
      expect(lines(await response?.text())).toHaveLength(1);
    });

    it("takes its name beside another type, and keeps approval answers to who asked for them", async () => {
      const operation = runningOperation();
      operation.state.held = false;
      operation.write(
        frame(1, {
          kind: "approval-requested",
          approvalId: "00000000-0000-4000-8000-0000000009e1",
          action: "provider-tool",
          summary: "Edit src/a.ts",
          answers: { reason: true, session: "offered" },
        }),
      );
      const route = routeFixture(operation.overrides);
      const read = async (query: string) => {
        const response = await route(
          request(`${eventsPath}?afterCursor=0${query}`, {
            headers: {
              accept: `application/x-ndjson, ${HELD_STREAM_MEDIA_TYPE}`,
            },
          }),
        );
        // Only the live answer is marked so.
        expect(response?.headers.get("cache-control")).toBe("no-store");
        return JSON.parse((await response?.text()) ?? "") as { event: Record<string, unknown> };
      };
      expect((await read("")).event).not.toHaveProperty("answers");
      expect((await read("&reads=approval-answers")).event).toHaveProperty("answers");
    });
  });

  it("reads a versioned paginated conversation through authenticated thread authority", async () => {
    const conversation = vi.fn(async () => ({
      version: 3,
      threadId,
      turns: [],
      nextCursor: 41,
      hasMore: false,
    }));
    const route = routeFixture({ conversation });

    const response = await route(
      request(`/api/code/threads/${threadId}/conversation?afterCursor=40&limit=25`),
    );

    expect(response?.status).toBe(200);
    expect(response?.headers.get("cache-control")).toBe("no-store");
    await expect(response?.json()).resolves.toEqual({
      version: 3,
      threadId,
      turns: [],
      nextCursor: 41,
      hasMore: false,
    });
    expect(conversation).toHaveBeenCalledWith(windowId, threadId, 40, 25);
    expect(
      (await route(request(`/api/code/threads/${threadId}/conversation?afterCursor=-1&limit=25`)))
        ?.status,
    ).toBe(400);
  });

  it("reads a conversation window with a strict query, unstored, and refuses a foreign anchor as stale", async () => {
    const window = {
      version: 1 as const,
      threadId,
      turns: [],
      hasEarlier: true,
      hasLater: true,
    };
    const conversationWindow = vi.fn(
      async (_windowId: unknown, _threadId: unknown, request: { readonly before?: string }) =>
        request.before === anchor
          ? ({ status: "anchor-not-found" } as const)
          : ({ status: "ok", window } as const),
    );
    const anchor = "10000000-0000-4000-8000-0000000000aa";
    const known = "10000000-0000-4000-8000-0000000000bb";
    const route = routeFixture({ conversationWindow });
    const path = `/api/code/threads/${threadId}/conversation/window`;

    const response = await route(request(`${path}?limit=20&through=${known}`));
    expect(response?.status).toBe(200);
    expect(response?.headers.get("cache-control")).toBe("no-store");
    await expect(response?.json()).resolves.toEqual(window);
    expect(conversationWindow).toHaveBeenCalledWith(windowId, threadId, {
      limit: 20,
      through: known,
    });

    const stale = await route(request(`${path}?limit=20&before=${anchor}`));
    expect(stale?.status).toBe(409);
    await expect(stale?.json()).resolves.toMatchObject({ category: "stale" });

    conversationWindow.mockClear();
    for (const query of [
      "",
      "?limit=0",
      "?limit=101",
      "?limit=20&limit=20",
      "?limit=20&afterCursor=0",
      `?limit=20&before=${known}&through=${known}`,
      `?limit=20&before=${known}&before=${known}`,
      "?limit=20&before=not-a-turn",
    ]) {
      expect((await route(request(`${path}${query}`)))?.status, query).toBe(400);
    }
    expect(conversationWindow).not.toHaveBeenCalled();
    expect((await routeFixture({})(request(`${path}?limit=20`)))?.status).toBe(503);
  });

  it("reads a turn's steps a page at a time, refuses a foreign operation as stale, and rejects a loose query", async () => {
    const steps = {
      steps: [
        {
          kind: "tool" as const,
          toolCallId: "10000000-0000-4000-8000-0000000000c1",
          toolName: "Read",
          state: "completed" as const,
        },
      ],
      nextCursor: 1,
      truncated: false,
    };
    const foreign = "10000000-0000-4000-8000-0000000000aa";
    const turnSteps = vi.fn(async (_windowId: unknown, _threadId: unknown, operation: unknown) =>
      operation === foreign
        ? ({ status: "not-found" } as const)
        : ({ status: "ok", steps } as const),
    );
    const route = routeFixture({ turnSteps });
    const path = `/api/code/threads/${threadId}/operations/${operationId}/steps`;

    const response = await route(request(`${path}?after=256&limit=10`));
    expect(response?.status).toBe(200);
    expect(response?.headers.get("cache-control")).toBe("no-store");
    await expect(response?.json()).resolves.toEqual(steps);
    expect(turnSteps).toHaveBeenCalledWith(windowId, threadId, operationId, {
      after: 256,
      limit: 10,
    });

    const stale = await route(request(`/api/code/threads/${threadId}/operations/${foreign}/steps`));
    expect(stale?.status).toBe(409);
    await expect(stale?.json()).resolves.toMatchObject({ category: "stale" });

    turnSteps.mockClear();
    for (const query of ["?limit=0", "?limit=257", "?after=-1", "?after=1&after=2", "?cursor=1"]) {
      expect((await route(request(`${path}${query}`)))?.status, query).toBe(400);
    }
    expect(turnSteps).not.toHaveBeenCalled();
    expect((await routeFixture({})(request(path)))?.status).toBe(503);
  });

  it("rejects cursor gaps and overlong replay lines instead of skipping them", async () => {
    const gapRoute = routeFixture({
      subscribe: vi.fn(async function* () {
        yield* [];
        throw Object.assign(new Error("snapshot required"), {
          failure: { category: "stale", message: "Thread replay requires a snapshot." },
        });
      }),
    });
    const gap = await gapRoute(request(`/api/code/threads/${threadId}/events?afterSequence=41`));
    expect(gap?.status).toBe(409);

    const oversizedRoute = routeFixture({
      subscribe: vi.fn(async function* () {
        yield {
          ...frame,
          event: {
            kind: "thread-updated",
            thread: { ...thread, title: "x".repeat(MAX_CODE_NDJSON_LINE_BYTES) },
          },
        } as CheckoutThreadEventFrame;
      }),
    });
    expect(
      (await oversizedRoute(request(`/api/code/threads/${threadId}/events?afterSequence=41`)))
        ?.status,
    ).toBe(400);
  });

  it("returns snapshot-required conflict for a cursor ahead of the thread head", async () => {
    const subscribe = vi.fn(async function* () {
      yield* [];
      throw Object.assign(new Error("snapshot required"), {
        failure: { category: "stale", message: "Thread replay requires a snapshot." },
      });
    });
    const route = routeFixture({ subscribe });

    const response = await route(request(`/api/code/threads/${threadId}/events?afterSequence=999`));

    expect(response?.status).toBe(409);
    await expect(response?.json()).resolves.toEqual({
      category: "stale",
      message: "Thread replay requires a snapshot.",
    });
    expect(subscribe).toHaveBeenCalledWith(windowId, threadId, 999, expect.any(AbortSignal));
  });

  it("returns a snapshot-required conflict when operation replay retention has a gap", async () => {
    const route = routeFixture({
      subscribeOperation: vi.fn(async function* () {
        throw new CodeOperationSnapshotRequiredError("gap");
      }),
    });

    const response = await route(
      request(`/api/code/threads/${threadId}/operations/${operationId}/events?afterCursor=7`),
    );

    expect(response?.status).toBe(409);
    await expect(response?.json()).resolves.toEqual({
      category: "stale",
      message: "Operation replay requires a snapshot.",
    });
  });

  it("returns authorized content as raw bytes with digest and length metadata", async () => {
    const bytes = new Uint8Array([0, 1, 2, 255]);
    const readContent = vi.fn(() => ({ bytes, digest, byteLength: bytes.byteLength }));
    const route = routeFixture({ readContent });

    const response = await route(
      request(`/api/code/content/${contentId}`, {
        headers: { origin: "http://127.0.0.1:5181" },
      }),
    );

    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("application/octet-stream");
    expect(response?.headers.get("content-length")).toBe("4");
    expect(response?.headers.get("x-octant-content-length")).toBe("4");
    expect(response?.headers.get("x-octant-content-digest")).toBe(digest);
    expect(response?.headers.get("access-control-expose-headers")).toBe(
      "x-octant-content-length, x-octant-content-digest",
    );
    expect(new Uint8Array(await response!.arrayBuffer())).toEqual(bytes);
    expect(readContent).toHaveBeenCalledWith(windowId, contentId);
  });

  it("discards a pending attachment by thread and attachment identity alone", async () => {
    const discardAttachment = vi.fn(async () => undefined);
    const route = routeFixture({
      discardAttachment,
      readAttachment: vi.fn(),
      stageAttachment: vi.fn(),
    });
    const attachmentId = "00000000-0000-4000-8000-000000000910";

    const response = await route(
      request(`/api/code/attachments?thread=${threadId}&attachment=${attachmentId}`, {
        method: "DELETE",
        headers: { origin: "http://127.0.0.1:5181" },
      }),
    );

    expect(response?.status).toBe(200);
    expect(discardAttachment).toHaveBeenCalledWith(windowId, threadId, attachmentId);
    // Reads still require the digest-pinned identity.
    const read = await route(
      request(`/api/code/attachments?thread=${threadId}&attachment=${attachmentId}`, {
        headers: { origin: "http://127.0.0.1:5181" },
      }),
    );
    expect(read?.status).toBe(400);
  });

  it("never serves an attachment as an active type, whatever type the caller names", async () => {
    const stored = new TextEncoder().encode("<svg onload=alert(1)>");
    const readAttachment = vi.fn(async () => stored);
    const route = routeFixture({
      readAttachment,
      discardAttachment: vi.fn(),
      stageAttachment: vi.fn(),
    });
    const attachmentId = "00000000-0000-4000-8000-000000000910";
    const read = (mediaType: string) =>
      route(
        request(
          `/api/code/attachments?thread=${threadId}&attachment=${attachmentId}&mediaType=${encodeURIComponent(mediaType)}&byteLength=${String(stored.byteLength)}&digest=${digest}`,
        ),
      );

    for (const active of ["text/html", "image/svg+xml", "application/javascript"]) {
      const response = await read(active);
      expect(response?.status).toBe(200);
      expect(response?.headers.get("content-type")).toBe("application/octet-stream");
      expect(response?.headers.get("content-disposition")).toBe("attachment");
      expect(response?.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response?.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
      expect(response?.headers.get("cache-control")).toBe("private, no-store");
      expect(new Uint8Array(await response!.arrayBuffer())).toEqual(stored);
    }

    // A picture or a video the renderer shows keeps its type and its cache:
    // the address names its digest.
    const picture = await read("image/png");
    expect(picture?.headers.get("content-type")).toBe("image/png");
    expect(picture?.headers.get("content-disposition")).toBeNull();
    expect(picture?.headers.get("x-content-type-options")).toBe("nosniff");
    expect(picture?.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(picture?.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect((await read("video/mp4"))?.headers.get("content-type")).toBe("video/mp4");
    const pdf = await read("application/pdf");
    expect(pdf?.headers.get("content-type")).toBe("application/pdf");
    expect(pdf?.headers.get("cache-control")).toBe("private, no-store");
    expect(readAttachment).toHaveBeenCalledWith(windowId, threadId, {
      attachmentId,
      byteLength: stored.byteLength,
      digest,
    });
  });

  it("answers a smaller picture of an attachment only through the read its thread allows", async () => {
    const stored = new Uint8Array([1, 2, 3]);
    const readAttachment = vi.fn(async () => stored);
    const picture = { mediaType: "image/jpeg", bytes: new Uint8Array([9, 9]), width: 2, height: 1 };
    const read = vi.fn(async (): Promise<typeof picture | undefined> => picture);
    const route = routeFixture({ readAttachment, attachmentPictures: { read } });
    const attachmentId = "00000000-0000-4000-8000-000000000910";
    const path = `/api/code/attachments/picture?thread=${threadId}&attachment=${attachmentId}&mediaType=image%2Fpng&byteLength=3&digest=${digest}`;

    const response = await route(request(`${path}&size=small`));
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("image/jpeg");
    expect(response?.headers.get("x-content-type-options")).toBe("nosniff");
    expect(new Uint8Array(await response!.arrayBuffer())).toEqual(picture.bytes);
    // The caller's access and the stored bytes are checked by the attachment's own read.
    expect(readAttachment).toHaveBeenCalledWith(windowId, threadId, {
      attachmentId,
      byteLength: 3,
      digest,
    });
    expect(read).toHaveBeenCalledWith({
      bytes: stored,
      digest,
      mediaType: "image/png",
      size: "small",
    });

    readAttachment.mockClear();
    expect((await route(request(`${path}&size=original`)))?.status).toBe(400);
    expect((await route(request(path)))?.status).toBe(400);
    expect((await route(request(`${path}&size=small`, { method: "PUT" })))?.status).toBe(400);
    expect(readAttachment).not.toHaveBeenCalled();

    read.mockClear();
    readAttachment.mockRejectedValueOnce(
      Object.assign(new Error("refused"), {
        failure: { category: "unauthorized", message: "Code thread is not available." },
      }),
    );
    expect((await route(request(`${path}&size=small`)))?.status).toBe(401);
    expect(read).not.toHaveBeenCalled();

    read.mockResolvedValueOnce(undefined);
    expect((await route(request(`${path}&size=large`)))?.status).toBe(404);
    expect((await routeFixture({ readAttachment })(request(`${path}&size=small`)))?.status).toBe(
      503,
    );
  });

  it("returns operation evidence only through its thread and operation authority scope", async () => {
    const bytes = new TextEncoder().encode("diff evidence");
    const readOperationContent = vi.fn<
      NonNullable<
        Parameters<typeof createCheckoutThreadRouteHandler>[0]["service"]["readOperationContent"]
      >
    >(() => ({
      bytes,
      digest: "ccca685709aa9e68d44defdeaa97fcd6da17e124ec1b1e7e0e83e85b8b45cc9a",
      byteLength: bytes.byteLength,
    }));
    const route = routeFixture({ readOperationContent });

    const response = await route(
      request(`/api/code/threads/${threadId}/operations/${operationId}/evidence/${contentId}`),
    );

    expect(response?.status).toBe(200);
    expect(new TextDecoder().decode(await response!.arrayBuffer())).toBe("diff evidence");
    expect(readOperationContent).toHaveBeenCalledWith(
      windowId,
      threadId,
      operationId,
      contentId,
      expect.any(Function),
    );
    expect(readOperationContent.mock.calls[0]?.[4]?.()).toBe(true);
  });

  it("hydrates one conversation page through a single authorized evidence batch", async () => {
    const readOperationContents = vi.fn<
      NonNullable<
        Parameters<typeof createCheckoutThreadRouteHandler>[0]["service"]["readOperationContents"]
      >
    >(async () => ({
      threadId,
      items: [{ operationId, contentId, text: "display text" }],
    }));
    const route = routeFixture({ readOperationContents });

    const response = await route(
      request("/api/code/evidence/batch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId, items: [{ operationId, contentId }] }),
      }),
    );

    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual({
      threadId,
      items: [{ operationId, contentId, text: "display text" }],
    });
    expect(readOperationContents).toHaveBeenCalledWith(
      windowId,
      {
        threadId,
        items: [{ operationId, contentId }],
      },
      expect.any(Function),
    );
    expect(readOperationContents.mock.calls[0]?.[2]?.()).toBe(true);
  });

  it("accepts canonical raw UTF-8 save metadata without exposing a root path", async () => {
    const saveFile = vi.fn(async () => ({
      kind: "code-file-save-result",
      result: {
        status: "completed",
        metadata: {
          identity: { device: "1", inode: "3" },
          digest,
          byteLength: 5,
          modifiedNanoseconds: "4",
        },
      },
    }));
    const route = routeFixture({ saveFile });

    const response = await route(
      request("/api/code/files/content", {
        method: "PUT",
        headers: saveHeaders({ "content-length": "5" }),
        body: "hello",
      }),
    );

    expect(response?.status).toBe(200);
    expect(saveFile).toHaveBeenCalledWith(
      windowId,
      {
        threadId,
        checkoutId,
        relativePath: "src/file.ts",
        expectedIdentity: { device: "1", inode: "2" },
        expectedDigest: digest,
        text: "hello",
      },
      expect.objectContaining({ kind: "local-user" }),
    );
    expect(JSON.stringify(saveFile.mock.calls[0])).not.toContain("rootPath");
  });

  it("opens a confined file through the authenticated read query", async () => {
    const envelope = {
      kind: "code-file-open-result",
      result: {
        status: "editable",
        fileId: "00000000-0000-4000-8000-000000000905",
        metadata: {
          identity: { device: "1", inode: "2" },
          byteLength: 5,
          modifiedNanoseconds: "4",
          digest,
        },
        content: { contentId, digest, byteLength: 5 },
      },
    };
    const openFile = vi.fn(async () => envelope);
    const route = routeFixture({ openFile });

    const response = await route(
      request(
        `/api/code/files/open?threadId=${threadId}&checkoutId=${checkoutId}&path=${encodeURIComponent("src/file.ts")}`,
      ),
    );

    expect(response?.status).toBe(200);
    expect(await response!.json()).toEqual(envelope);
    expect(openFile).toHaveBeenCalledWith(windowId, {
      threadId,
      checkoutId,
      relativePath: "src/file.ts",
      signal: expect.any(AbortSignal),
    });
    expect(JSON.stringify(openFile.mock.calls[0]?.slice(0, 2))).not.toContain("rootPath");
  });

  it("opens a cited path as the person at a window or a device they paired, and as no one else", async () => {
    const envelope = {
      kind: "code-cited-file-result",
      result: { status: "checkout", relativePath: "src/file.ts" },
    };
    const openCitedFile = vi.fn(async () => envelope);
    const route = routeFixture({ openCitedFile });
    const cited = (path: string) =>
      request(
        `/api/code/files/cited?threadId=${threadId}&checkoutId=${checkoutId}&path=${encodeURIComponent(path)}`,
      );

    const response = await route(cited("/private/tmp/scratch/concepts.html"));
    expect(response?.status).toBe(200);
    expect(await response!.json()).toEqual(envelope);
    expect(openCitedFile).toHaveBeenLastCalledWith(windowId, {
      threadId,
      checkoutId,
      path: "/private/tmp/scratch/concepts.html",
      actsAsHostPerson: true,
      signal: expect.any(AbortSignal),
    });

    const remoteDeviceId = "00000000-0000-4000-8000-000000000915";
    const fromDevice = (admittedBy: "host-person" | "hub-roster") => {
      const remote = cited("~/notes/plan.md");
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          admittedBy,
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000916" as never,
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    expect((await route(fromDevice("host-person")))?.status).toBe(200);
    expect(openCitedFile).toHaveBeenLastCalledWith(
      remoteDeviceId,
      expect.objectContaining({ path: "~/notes/plan.md", actsAsHostPerson: true }),
    );
    expect((await route(fromDevice("hub-roster")))?.status).toBe(200);
    expect(openCitedFile).toHaveBeenLastCalledWith(
      remoteDeviceId,
      expect.objectContaining({ actsAsHostPerson: false }),
    );

    openCitedFile.mockClear();
    expect((await route(cited("")))?.status).toBe(400);
    expect((await route(cited("x".repeat(4_097))))?.status).toBe(400);
    expect(
      (
        await route(
          request(
            `/api/code/files/cited?threadId=${threadId}&checkoutId=${checkoutId}&path=a.ts&rootPath=%2F`,
          ),
        )
      )?.status,
    ).toBe(400);
    expect(openCitedFile).not.toHaveBeenCalled();
  });

  it("passes an absolute path in an extra folder to the service and still rejects an escape from it", async () => {
    const openFile = vi.fn(async () => {
      throw Object.assign(new Error("unavailable"), {
        failure: { category: "unavailable", message: "File authority is unavailable." },
      });
    });
    const route = routeFixture({ openFile });
    const open = (path: string) =>
      route(
        request(
          `/api/code/files/open?threadId=${threadId}&checkoutId=${checkoutId}&path=${encodeURIComponent(path)}`,
        ),
      );

    await open("/Users/me/notes/plan.md");
    expect(openFile).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({ relativePath: "/Users/me/notes/plan.md" }),
    );

    openFile.mockClear();
    expect((await open("/Users/me/notes/../secret"))?.status).toBe(400);
    expect((await open("//server/share"))?.status).toBe(400);
    expect(openFile).not.toHaveBeenCalled();
  });

  it("maps an unauthorized open to the shared failure envelope", async () => {
    const openFile = vi.fn(async () => {
      throw Object.assign(new Error("unauthorized"), {
        failure: { category: "unauthorized", message: "File open is unauthorized." },
      });
    });
    const route = routeFixture({ openFile });

    const response = await route(
      request(
        `/api/code/files/open?threadId=${threadId}&checkoutId=${checkoutId}&path=${encodeURIComponent("src/file.ts")}`,
      ),
    );

    expect(response?.status).toBe(401);
    expect(await response!.json()).toEqual({
      category: "unauthorized",
      message: "File open is unauthorized.",
    });
  });

  it("rejects a wrong-method, malformed, and unauthenticated open before the service", async () => {
    const openFile = vi.fn();
    const route = routeFixture({ openFile });

    const wrongMethod = await route(
      request(
        `/api/code/files/open?threadId=${threadId}&checkoutId=${checkoutId}&path=src%2Ffile.ts`,
        { method: "PUT", body: "x" },
      ),
    );
    const traversal = await route(
      request(
        `/api/code/files/open?threadId=${threadId}&checkoutId=${checkoutId}&path=${encodeURIComponent("../secret")}`,
      ),
    );
    const missingPath = await route(
      request(`/api/code/files/open?threadId=${threadId}&checkoutId=${checkoutId}`),
    );
    const unauthenticated = await route(
      new Request(
        `http://127.0.0.1/api/code/files/open?threadId=${threadId}&checkoutId=${checkoutId}&path=src%2Ffile.ts`,
      ),
    );

    expect(wrongMethod?.status).toBe(400);
    expect(traversal?.status).toBe(400);
    expect(missingPath?.status).toBe(400);
    expect(unauthenticated?.status).toBe(401);
    expect(openFile).not.toHaveBeenCalled();
  });

  it("stages provider-turn prompt evidence for an authorized checkout thread", async () => {
    const stageEvidence = vi.fn(async () => ({
      contentId,
      digest,
      byteLength: 3,
    }));
    const route = routeFixture({ stageEvidence });

    const response = await route(
      request("/api/code/evidence", {
        method: "PUT",
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "x-octant-code-thread-id": String(threadId),
        },
        body: "hei",
      }),
    );

    expect(response?.status).toBe(200);
    expect(await response!.json()).toEqual({ contentId, digest, byteLength: 3 });
    expect(stageEvidence).toHaveBeenCalledWith(windowId, threadId, "hei");
  });

  it("rejects invalid UTF-8, metadata, media type, and bodies above the inclusive 5 MiB limit", async () => {
    const saveFile = vi.fn();
    const route = routeFixture({ saveFile });
    const invalidUtf8 = await route(
      request("/api/code/files/content", {
        method: "PUT",
        headers: saveHeaders({ "content-length": "2" }),
        body: new Uint8Array([0x61, 0x80]),
      }),
    );
    const badPath = await route(
      request("/api/code/files/content", {
        method: "PUT",
        headers: saveHeaders({
          "content-length": "1",
          "x-octant-code-relative-path": "../secret",
        }),
        body: "x",
      }),
    );
    const badType = await route(
      request("/api/code/files/content", {
        method: "PUT",
        headers: saveHeaders({ "content-length": "1", "content-type": "text/plain" }),
        body: "x",
      }),
    );
    const tooLarge = await route(
      request("/api/code/files/content", {
        method: "PUT",
        headers: saveHeaders({ "content-length": String(MAX_CODE_FILE_BODY_SIZE + 1) }),
        body: "x",
      }),
    );

    expect(invalidUtf8?.status).toBe(400);
    expect(badPath?.status).toBe(400);
    expect(badType?.status).toBe(400);
    expect(tooLarge?.status).toBe(413);
    expect(saveFile).not.toHaveBeenCalled();
  });

  it("does not pass request cancellation into accepted file mutations", async () => {
    let release: (() => void) | undefined;
    const accepted = new Promise<void>((resolve) => {
      release = resolve;
    });
    const saveFile = vi.fn(async () => {
      await accepted;
      return {
        kind: "code-file-save-result",
        result: {
          status: "completed",
          metadata: {
            identity: { device: "1", inode: "3" },
            digest,
            byteLength: 1,
            modifiedNanoseconds: "4",
          },
        },
      };
    });
    const route = routeFixture({ saveFile });
    const controller = new AbortController();
    const responsePromise = route(
      request("/api/code/files/content", {
        method: "PUT",
        headers: saveHeaders({ "content-length": "1" }),
        body: "x",
        signal: controller.signal,
      }),
    );
    await vi.waitFor(() => expect(saveFile).toHaveBeenCalledOnce());
    controller.abort();
    release?.();

    expect((await responsePromise)?.status).toBe(200);
    // The window, the save and who saved: no signal travels with them.
    expect(saveFile.mock.calls[0]).toHaveLength(3);
    expect((saveFile.mock.calls[0] as ReadonlyArray<unknown> | undefined)?.[2]).toMatchObject({
      kind: "local-user",
    });
  });
});

describe("Code board route", () => {
  it.each(["branch-preview", "branch-conflicts"])(
    "keeps %s with the host person, rechecks admission and rejects execution fields",
    async (kind) => {
      const warnings = kind === "branch-conflicts";
      const answer = warnings
        ? [
            {
              baseBranch: "main",
              threads: [threadId, "00000000-0000-4000-8000-000000000912"],
              paths: ["src/shared.ts"],
            },
          ]
        : { kind: "refused", step: 1, message: "Source changed." };
      const previewBranches = vi.fn(async () => answer);
      const route = routeFixture({
        [warnings ? "branchConflicts" : "previewBranches"]: previewBranches,
      });
      const selection = {
        projectId,
        ...(warnings ? {} : { baseBranch: "main", acceptanceCriteria: "Tests pass" }),
        sources: [
          { threadId, checkoutId, branch: "feature/one" },
          {
            threadId: "00000000-0000-4000-8000-000000000912",
            checkoutId: "00000000-0000-4000-8000-000000000913",
            branch: "feature/two",
          },
        ],
      };
      const post = (fields = {}) =>
        request(`/api/code/board/${kind}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...selection, ...fields }),
        });
      for (const fields of [
        { windowId },
        { execute: true },
        { resolution: { threadId, parent: "a".repeat(40), attempt: 2, favor: "ours" } },
        { authorization: { kind: "full-access" } },
        { sources: selection.sources.slice(1) },
        { sources: Array(7).fill(selection.sources[0]) },
        { baseBranch: warnings ? "main" : "main~1" },
      ]) {
        expect((await route(post(fields)))?.status).toBe(400);
      }
      const deviceId = "00000000-0000-4000-8000-000000000915";
      for (const [admittedBy, accessLevel, origin, status] of [
        ["host-person", "read-only", "https://octant.invalid", 403],
        ["host-person", "approve-and-steer", "https://octant.invalid", 403],
        ["host-person", "full", AGENT_ACCESS_ORIGIN, 403],
        ["hub-roster", "full", "https://octant.invalid", 403],
        ["host-person", "full", "https://octant.invalid", 200],
      ] as const) {
        const remote = post();
        bindPrincipalRouteContext(remote, {
          principal: createRemoteDevicePrincipal({
            hostId: "local" as never,
            deviceId: deviceId as never,
            credentialGeneration: 1,
            origin,
            admittedBy,
            accessLevel,
            protocolVersion: 1,
            capabilityDigest: "b".repeat(64),
            sessionId: "00000000-0000-4000-8000-000000000916" as never,
          }),
          scopeId: deviceId as never,
          abortSignal: new AbortController().signal,
        });
        expect((await route(remote))?.status).toBe(status);
      }
      expect(previewBranches).toHaveBeenCalledTimes(1);
      const response = await route(post());
      expect(response?.status).toBe(200);
      expect(await response?.json()).toEqual(answer);
      expect(previewBranches).toHaveBeenLastCalledWith(
        windowId,
        selection,
        expect.any(AbortSignal),
        expect.any(Function),
      );
      const revoked = new AbortController();
      previewBranches.mockImplementationOnce(async () => {
        revoked.abort();
        return answer;
      });
      const reply = await route(new Request(post(), { signal: revoked.signal }));
      expect(reply?.status).toBe(403);
      expect(await reply?.text()).not.toContain("shared.ts");
    },
  );

  const boardView = {
    version: 1 as const,
    query: { version: 1 as const, statuses: ["ready", "in-progress", "waiting", "done"] as const },
    cards: [],
    generatedAt: now,
  };

  it("authenticates a board query against the window and never accepts a spoofed window identity", async () => {
    const queryBoard = vi.fn(() => boardView);
    const route = routeFixture({ queryBoard });

    const unauthenticated = await route(
      new Request("http://127.0.0.1/api/code/board", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: 1 }),
      }),
    );
    expect(unauthenticated?.status).toBe(401);
    expect(queryBoard).not.toHaveBeenCalled();

    const authorized = await route(
      request("/api/code/board", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: 1 }),
      }),
    );
    expect(authorized?.status).toBe(200);
    expect(queryBoard).toHaveBeenCalledWith(windowId, { version: 1 });
  });

  it("decodes a board query and returns the resolved board view", async () => {
    const queryBoard = vi.fn(() => boardView);
    const route = routeFixture({ queryBoard });

    const response = await route(
      request("/api/code/board", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: 1, statuses: ["waiting"] }),
      }),
    );

    expect(response?.status).toBe(200);
    expect(await response!.json()).toEqual(boardView);
    expect(queryBoard).toHaveBeenCalledWith(windowId, { version: 1, statuses: ["waiting"] });
  });

  it("rejects an invalid board query and a query that supplies window identity", async () => {
    const queryBoard = vi.fn(() => boardView);
    const route = routeFixture({ queryBoard });

    const invalid = await route(
      request("/api/code/board", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: 1, statuses: ["blocked"] }),
      }),
    );
    const spoofed = await route(
      request("/api/code/board", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: 1, windowId }),
      }),
    );

    expect(invalid?.status).toBe(400);
    expect(spoofed?.status).toBe(400);
    expect(queryBoard).not.toHaveBeenCalled();
  });

  it("reports the board unavailable when no board service is mounted", async () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const route = createCheckoutThreadRouteHandler({
      service: {
        bootstrap: vi.fn(),
        read: vi.fn(),
        execute: vi.fn(),
        subscribe: vi.fn(async function* () {}),
        readContent: vi.fn(),
        saveFile: vi.fn(),
      } as never,
      windowAuthorityStore: store,
      now: () => 1,
    });

    const response = await route(
      request("/api/code/board", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: 1 }),
      }),
    );

    expect(response?.status).toBe(503);
  });
});

describe("Code planner routes", () => {
  it("returns the authoritative stale refusal for the submitted proposal version", async () => {
    const proposalId = "00000000-0000-4000-8000-000000000910";
    const executePlannerProposal = vi.fn(async () => ({
      status: "refused" as const,
      reason: "proposal-changed" as const,
      message: "The proposal changed; reload and retry.",
    }));
    const route = routeFixture({ executePlannerProposal });
    const response = await route(
      request("/api/code/planner/proposals/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "decline-planner-work-proposal",
          proposalId,
          expectedVersion: 7,
        }),
      }),
    );
    expect(response?.status).toBe(200);
    const result = await response?.json();
    expect(result).toEqual({
      status: "refused",
      reason: "proposal-changed",
      message: "The proposal changed; reload and retry.",
    });
    expect(executePlannerProposal).toHaveBeenCalledExactlyOnceWith(
      windowId,
      { kind: "decline-planner-work-proposal", proposalId, expectedVersion: 7 },
      expect.anything(),
      expect.objectContaining({ kind: "local-user" }),
    );
  });

  const plannerView = {
    designation: { kind: "none" as const, projectId, updatedAt: now },
    designationVersion: 0,
    proposals: [],
  };

  it("authenticates the planner view and hands the Project to the planner service", async () => {
    const readPlanner = vi.fn(() => plannerView);
    const route = routeFixture({ readPlanner });

    const unauthenticated = await route(
      new Request(`http://127.0.0.1/api/code/planner/${projectId}`),
    );
    expect(unauthenticated?.status).toBe(401);
    expect(readPlanner).not.toHaveBeenCalled();

    const authorized = await route(request(`/api/code/planner/${projectId}`));
    expect(authorized?.status).toBe(200);
    expect(await authorized!.json()).toEqual(plannerView);
    expect(readPlanner).toHaveBeenCalledWith(windowId, projectId);
  });

  it("returns a designation refusal as an ordinary answer, not an error", async () => {
    const executePlanner = vi.fn(() => ({
      status: "refused" as const,
      reason: "thread-in-another-project" as const,
      message: "The thread that surveys the board must belong to this Project.",
    }));
    const route = routeFixture({ executePlanner });

    const response = await route(
      request("/api/code/planner/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "designate-code-planner-thread",
          projectId,
          threadId,
          expectedVersion: 0,
        }),
      }),
    );

    expect(response?.status).toBe(200);
    expect(await response!.json()).toMatchObject({
      status: "refused",
      reason: "thread-in-another-project",
    });
  });

  it("rejects a malformed planner command and one that supplies window identity", async () => {
    const executePlanner = vi.fn();
    const route = routeFixture({ executePlanner });

    const invalid = await route(
      request("/api/code/planner/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "designate-code-planner-thread", projectId }),
      }),
    );
    const spoofed = await route(
      request("/api/code/planner/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "undesignate-code-planner-thread",
          projectId,
          expectedVersion: 0,
          windowId,
        }),
      }),
    );

    expect(invalid?.status).toBe(400);
    expect(spoofed?.status).toBe(400);
    expect(executePlanner).not.toHaveBeenCalled();
  });

  it("routes a proposal decline through the planner proposal command", async () => {
    const proposalId = "00000000-0000-4000-8000-000000000910";
    const executePlannerProposal = vi.fn(() => ({
      status: "declined" as const,
      proposal: {
        id: proposalId,
        projectId,
        plannerThreadId: threadId,
        title: "Harden the replay path",
        intent: "Investigate the out-of-order checkout observation.",
        status: "declined" as const,
        proposedAt: now,
        resolvedAt: now,
      },
    }));
    const route = routeFixture({ executePlannerProposal });

    const response = await route(
      request("/api/code/planner/proposals/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "decline-planner-work-proposal",
          proposalId,
          expectedVersion: 1,
        }),
      }),
    );

    expect(response?.status).toBe(200);
    expect(await response!.json()).toMatchObject({ status: "declined" });
    expect(executePlannerProposal).toHaveBeenCalledWith(
      windowId,
      { kind: "decline-planner-work-proposal", proposalId, expectedVersion: 1 },
      expect.anything(),
      expect.objectContaining({ kind: "local-user" }),
    );
  });

  it("lets a paired device read a coordinator's proposals but refuses its designation and resolution", async () => {
    const executePlanner = vi.fn();
    const executePlannerProposal = vi.fn();
    const readPlanner = vi.fn(() => plannerView);
    const route = routeFixture({ executePlanner, executePlannerProposal, readPlanner });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000915";
    const asRemote = (path: string, body?: Record<string, unknown>) => {
      const remoteRequest = request(
        path,
        body === undefined
          ? {}
          : {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
            },
      );
      bindPrincipalRouteContext(remoteRequest, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000916" as never,
        }),
        scopeId: remoteDeviceId as never,
      });
      return remoteRequest;
    };

    const designation = await route(
      asRemote("/api/code/planner/commands", {
        kind: "designate-code-planner-thread",
        projectId,
        threadId,
        expectedVersion: 0,
      }),
    );
    const resolution = await route(
      asRemote("/api/code/planner/proposals/commands", {
        kind: "decline-planner-work-proposal",
        proposalId: "00000000-0000-4000-8000-000000000910",
        expectedVersion: 1,
      }),
    );

    const view = await route(asRemote(`/api/code/planner/${projectId}`));

    expect(view?.status).toBe(200);
    expect(readPlanner).toHaveBeenCalledTimes(1);
    expect(designation?.status).toBe(401);
    expect(await designation!.text()).toContain("can choose which thread surveys the board.");
    expect(resolution?.status).toBe(401);
    expect(executePlanner).not.toHaveBeenCalled();
    expect(executePlannerProposal).not.toHaveBeenCalled();
  });

  it("lets a device the person paired approve and decline a coordinator's proposal, journaled as the device", async () => {
    const proposalId = "00000000-0000-4000-8000-000000000910";
    const executePlannerProposal = vi.fn(async () => ({
      status: "declined",
      proposal: {
        id: proposalId,
        projectId,
        plannerThreadId: threadId,
        fromCoordinator: true,
        title: "Worker",
        intent: "Do the work.",
        status: "declined",
        proposedAt: "2026-11-10T00:00:00.000Z",
        resolvedAt: "2026-11-10T00:00:01.000Z",
      },
    }));
    const route = routeFixture({ executePlannerProposal });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000917";
    const remoteRequest = request("/api/code/planner/proposals/commands", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "decline-planner-work-proposal",
        proposalId,
        expectedVersion: 1,
      }),
    });
    bindPrincipalRouteContext(remoteRequest, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000918" as never,
        admittedBy: "host-person",
      }),
      scopeId: remoteDeviceId as never,
    });

    const response = await route(remoteRequest);

    expect(response?.status).toBe(200);
    expect(executePlannerProposal).toHaveBeenCalledWith(
      remoteDeviceId,
      { kind: "decline-planner-work-proposal", proposalId, expectedVersion: 1 },
      expect.anything(),
      { kind: "remote-device", actorId: remoteDeviceId, deviceId: remoteDeviceId },
    );
  });

  it("refuses a coordinator proposal decision from a caller with no session", async () => {
    const executePlannerProposal = vi.fn();
    const route = routeFixture({ executePlannerProposal });

    const response = await route(
      new Request("http://127.0.0.1/api/code/planner/proposals/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "decline-planner-work-proposal",
          proposalId: "00000000-0000-4000-8000-000000000910",
          expectedVersion: 1,
        }),
      }),
    );

    expect(response?.status).toBe(401);
    expect(executePlannerProposal).not.toHaveBeenCalled();
  });

  it("refuses planner commands and proposal decisions from an agent-grant session", async () => {
    const executePlanner = vi.fn();
    const executePlannerProposal = vi.fn();
    const route = routeFixture({ executePlanner, executePlannerProposal });
    const deviceId = "00000000-0000-4000-8000-000000000919";
    const asAgentGrant = (path: string, body: unknown) => {
      const req = new Request(`http://127.0.0.1${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      bindPrincipalRouteContext(req, {
        principal: {
          kind: "remote-device",
          hostId: "local",
          deviceId,
          credentialGeneration: 1,
          origin: "octant-agent-access",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000920",
          admittedBy: "host-person",
        } as never,
        scopeId: deviceId as never,
      });
      return req;
    };

    const designation = await route(
      asAgentGrant("/api/code/planner/commands", {
        kind: "designate-code-planner-thread",
        projectId,
        threadId,
        expectedVersion: 0,
      }),
    );
    const resolution = await route(
      asAgentGrant("/api/code/planner/proposals/commands", {
        kind: "decline-planner-work-proposal",
        proposalId: "00000000-0000-4000-8000-000000000910",
        expectedVersion: 1,
      }),
    );

    expect(designation?.status).toBe(401);
    expect(resolution?.status).toBe(401);
    expect(executePlanner).not.toHaveBeenCalled();
    expect(executePlannerProposal).not.toHaveBeenCalled();
  });

  it("reports the planner unavailable on a host without the planner capability", async () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const route = createCheckoutThreadRouteHandler({
      service: {
        bootstrap: vi.fn(),
        read: vi.fn(),
        execute: vi.fn(),
        subscribe: vi.fn(async function* () {}),
        readContent: vi.fn(),
        saveFile: vi.fn(),
      } as never,
      windowAuthorityStore: store,
      now: () => 1,
    });

    const view = await route(request(`/api/code/planner/${projectId}`));
    const command = await route(
      request("/api/code/planner/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "undesignate-code-planner-thread",
          projectId,
          expectedVersion: 0,
        }),
      }),
    );

    expect(view?.status).toBe(503);
    expect(command?.status).toBe(503);
  });
});

describe("Code project pull-request routes", () => {
  const view = {
    version: 1 as const,
    query: { version: 1 as const },
    projects: [],
    rows: [],
    repositoriesTruncated: false,
    pullRequestsTruncated: false,
    freshness: { status: "empty" as const },
    generatedAt: now,
  };

  it("queries the cached snapshot without invoking a refresh", async () => {
    const queryProjectPullRequests = vi.fn(() => view);
    const refreshProjectPullRequests = vi.fn(() => view);
    const route = routeFixture({ queryProjectPullRequests, refreshProjectPullRequests });

    const response = await route(
      request("/api/code/project-pull-requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: 1 }),
      }),
    );

    expect(response?.status).toBe(200);
    expect(await response!.json()).toEqual(view);
    expect(queryProjectPullRequests).toHaveBeenCalledWith(windowId, { version: 1 });
    expect(refreshProjectPullRequests).not.toHaveBeenCalled();
  });

  it("refreshes all connected projects or one Project through the explicit refresh route", async () => {
    const queryProjectPullRequests = vi.fn(() => view);
    const refreshProjectPullRequests = vi.fn(() => view);
    const route = routeFixture({ queryProjectPullRequests, refreshProjectPullRequests });
    const projectId = "10000000-0000-4000-8000-000000000001";

    const all = await route(
      request("/api/code/project-pull-requests/refresh", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "refresh-all" }),
      }),
    );
    const one = await route(
      request("/api/code/project-pull-requests/refresh", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "refresh-project", projectId }),
      }),
    );

    expect(all?.status).toBe(200);
    expect(one?.status).toBe(200);
    expect(refreshProjectPullRequests).toHaveBeenNthCalledWith(
      1,
      windowId,
      { kind: "refresh-all" },
      expect.any(AbortSignal),
    );
    expect(refreshProjectPullRequests).toHaveBeenNthCalledWith(
      2,
      windowId,
      { kind: "refresh-project", projectId },
      expect.any(AbortSignal),
    );
    expect(queryProjectPullRequests).not.toHaveBeenCalled();
  });

  it("passes a client's request for GitLab on to the list and both refreshes", async () => {
    const queryProjectPullRequests = vi.fn(() => view);
    const refreshProjectPullRequests = vi.fn(() => view);
    const route = routeFixture({ queryProjectPullRequests, refreshProjectPullRequests });
    const projectId = "10000000-0000-4000-8000-000000000001";
    const post = (path: string, body: unknown) =>
      route(
        request(path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );

    const responses = [
      await post("/api/code/project-pull-requests", { version: 1, forges: ["gitlab"] }),
      await post("/api/code/project-pull-requests/refresh", {
        kind: "refresh-all",
        forges: ["gitlab"],
      }),
      await post("/api/code/project-pull-requests/refresh", {
        kind: "refresh-project",
        projectId,
        forges: ["gitlab"],
      }),
    ];

    expect(responses.map((response) => response?.status)).toEqual([200, 200, 200]);
    expect(queryProjectPullRequests).toHaveBeenCalledWith(windowId, {
      version: 1,
      forges: ["gitlab"],
    });
    expect(refreshProjectPullRequests).toHaveBeenNthCalledWith(
      1,
      windowId,
      { kind: "refresh-all", forges: ["gitlab"] },
      expect.any(AbortSignal),
    );
    expect(refreshProjectPullRequests).toHaveBeenNthCalledWith(
      2,
      windowId,
      { kind: "refresh-project", projectId, forges: ["gitlab"] },
      expect.any(AbortSignal),
    );
  });

  it("refuses renderer-authored window, owner, repository, root, or credentials", async () => {
    const queryProjectPullRequests = vi.fn(() => view);
    const refreshProjectPullRequests = vi.fn(() => view);
    const route = routeFixture({ queryProjectPullRequests, refreshProjectPullRequests });

    const bodies = [
      { version: 1, windowId },
      { version: 1, owner: "octant", name: "octant" },
      { kind: "refresh-all", owner: "octant" },
      { kind: "refresh-all", credentials: "secret" },
      { kind: "refresh-project", projectId: "10000000-0000-4000-8000-000000000001", root: "/tmp" },
    ];
    for (const body of bodies) {
      const path =
        "kind" in body
          ? "/api/code/project-pull-requests/refresh"
          : "/api/code/project-pull-requests";
      const response = await route(
        request(path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
      expect(response?.status).toBe(400);
    }
    expect(queryProjectPullRequests).not.toHaveBeenCalled();
    expect(refreshProjectPullRequests).not.toHaveBeenCalled();
  });

  it("refuses an unauthorized window", async () => {
    const queryProjectPullRequests = vi.fn(() => view);
    const route = routeFixture({ queryProjectPullRequests });

    const response = await route(
      new Request("http://127.0.0.1/api/code/project-pull-requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: 1 }),
      }),
    );

    expect(response?.status).toBe(401);
    expect(queryProjectPullRequests).not.toHaveBeenCalled();
  });

  it("returns a remote window only the projects that window was granted", async () => {
    const remoteWindow = decodeWindowId("00000000-0000-4000-8000-000000000990");
    const remoteCapability = `${"B".repeat(42)}A`;
    const granted = {
      ...view,
      projects: [
        {
          kind: "connected" as const,
          projectId: "10000000-0000-4000-8000-000000000001",
          projectName: "Granted",
          repositoryOwner: "octant",
          repositoryName: "granted",
        },
      ],
    };
    const other = {
      ...view,
      projects: [
        {
          kind: "connected" as const,
          projectId: "10000000-0000-4000-8000-000000000002",
          projectName: "Other",
          repositoryOwner: "octant",
          repositoryName: "other",
        },
      ],
    };
    const queryProjectPullRequests = vi.fn((id: { toString(): string }) =>
      String(id) === String(remoteWindow) ? granted : other,
    );
    const route = routeFixture({ queryProjectPullRequests }, undefined, undefined, [
      { windowId: remoteWindow, capability: remoteCapability },
    ]);

    const response = await route(
      request("/api/code/project-pull-requests", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": remoteCapability,
        },
        body: JSON.stringify({ version: 1 }),
      }),
    );

    expect(response?.status).toBe(200);
    if (response === undefined) {
      throw new Error("The pull-request route returned no response.");
    }
    const body: { projects: typeof granted.projects } = await response.json();
    expect(body.projects).toEqual(granted.projects);
    expect(JSON.stringify(body)).not.toContain("Other");
    expect(queryProjectPullRequests).toHaveBeenCalledWith(remoteWindow, { version: 1 });
  });
});

describe("Code project pull-request detail routes", () => {
  const projectId = "10000000-0000-4000-8000-000000000001";
  const detailQuery = {
    projectId,
    repositoryOwner: "octant",
    repositoryName: "octant",
    number: 12,
  };
  const mergeHeadSha = "a".repeat(40);
  const detailView = {
    version: 1 as const,
    query: detailQuery,
    detail: { state: "empty" as const },
    freshness: { status: "empty" as const },
    linkedThreads: [],
    generatedAt: now,
  };

  it("queries cached detail without invoking a refresh", async () => {
    const queryProjectPullRequestDetail = vi.fn(() => detailView);
    const refreshProjectPullRequestDetail = vi.fn(() => detailView);
    const route = routeFixture({ queryProjectPullRequestDetail, refreshProjectPullRequestDetail });

    const response = await route(
      request("/api/code/project-pull-requests/detail", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(detailQuery),
      }),
    );

    expect(response?.status).toBe(200);
    expect(await response!.json()).toEqual(detailView);
    expect(queryProjectPullRequestDetail).toHaveBeenCalledWith(windowId, detailQuery);
    expect(refreshProjectPullRequestDetail).not.toHaveBeenCalled();
  });

  it("refreshes detail through the explicit refresh route", async () => {
    const queryProjectPullRequestDetail = vi.fn(() => detailView);
    const refreshProjectPullRequestDetail = vi.fn(() => detailView);
    const route = routeFixture({ queryProjectPullRequestDetail, refreshProjectPullRequestDetail });

    const response = await route(
      request("/api/code/project-pull-requests/detail/refresh", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(detailQuery),
      }),
    );

    expect(response?.status).toBe(200);
    expect(refreshProjectPullRequestDetail).toHaveBeenCalledWith(
      windowId,
      detailQuery,
      expect.any(AbortSignal),
    );
    expect(queryProjectPullRequestDetail).not.toHaveBeenCalled();
  });

  it("refuses renderer-authored window, owner, repository, root, or credentials", async () => {
    const queryProjectPullRequestDetail = vi.fn(() => detailView);
    const refreshProjectPullRequestDetail = vi.fn(() => detailView);
    const route = routeFixture({ queryProjectPullRequestDetail, refreshProjectPullRequestDetail });

    const bodies = [
      { ...detailQuery, windowId },
      { ...detailQuery, owner: "octant", credentials: "secret" },
      { ...detailQuery, root: "/tmp" },
    ];
    for (const body of bodies) {
      const response = await route(
        request("/api/code/project-pull-requests/detail/refresh", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
      expect(response?.status).toBe(400);
    }
    expect(queryProjectPullRequestDetail).not.toHaveBeenCalled();
    expect(refreshProjectPullRequestDetail).not.toHaveBeenCalled();
  });

  it("merges through the explicit local-user route and forwards the pinned command", async () => {
    const outcome = {
      status: "merged" as const,
      number: detailQuery.number,
      method: "squash" as const,
      mergedAt: now,
    };
    const mergeProjectPullRequest = vi.fn(() => outcome);
    const route = routeFixture({ mergeProjectPullRequest });

    const response = await route(
      request("/api/code/project-pull-requests/merge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...detailQuery, method: "squash", headSha: mergeHeadSha }),
      }),
    );

    expect(response?.status).toBe(200);
    expect(await response!.json()).toEqual(outcome);
    expect(mergeProjectPullRequest).toHaveBeenCalledWith(
      windowId,
      { ...detailQuery, method: "squash", headSha: mergeHeadSha },
      expect.any(AbortSignal),
      "local-window",
      { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
    );
  });

  it("refuses forged merge identities before invoking the merge service", async () => {
    const mergeProjectPullRequest = vi.fn();
    const route = routeFixture({ mergeProjectPullRequest });
    const response = await route(
      request("/api/code/project-pull-requests/merge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...detailQuery, method: "squash", credentials: "secret" }),
      }),
    );

    expect(response?.status).toBe(400);
    expect(mergeProjectPullRequest).not.toHaveBeenCalled();
  });

  function remoteDeviceRequest(
    path: string,
    body: unknown,
    device?: Pick<
      Parameters<typeof createRemoteDevicePrincipal>[0],
      "admittedBy" | "accessLevel"
    > & { readonly origin?: string },
  ) {
    const remoteDeviceId = "00000000-0000-4000-8000-000000000917";
    const remoteRequest = request(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    bindPrincipalRouteContext(remoteRequest, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: remoteDeviceId as never,
        credentialGeneration: 1,
        origin: device?.origin ?? "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000918" as never,
        ...(device?.admittedBy === undefined ? {} : { admittedBy: device.admittedBy }),
        ...(device?.accessLevel === undefined ? {} : { accessLevel: device.accessLevel }),
      }),
      scopeId: remoteDeviceId as never,
    });
    return remoteRequest;
  }

  it("hands a paired remote device's merge to the service as a remote caller, with its confirmation", async () => {
    const outcome = { status: "refused" as const, reason: "not-confirmed" as const };
    const mergeProjectPullRequest = vi.fn(() => outcome);
    const route = routeFixture({ mergeProjectPullRequest });

    const response = await route(
      remoteDeviceRequest("/api/code/project-pull-requests/merge", {
        ...detailQuery,
        method: "squash",
        headSha: mergeHeadSha,
        confirmed: true,
      }),
    );

    expect(response?.status).toBe(200);
    // A paired device acts under its own scope, never a desktop window's.
    expect(mergeProjectPullRequest).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000917",
      { ...detailQuery, method: "squash", headSha: mergeHeadSha, confirmed: true },
      expect.any(AbortSignal),
      "remote-device",
      // The journal names the device.
      {
        kind: "remote-device",
        actorId: "00000000-0000-4000-8000-000000000917",
        deviceId: "00000000-0000-4000-8000-000000000917",
      },
    );
  });

  describe("an owner unlock before a paired client's merge", () => {
    const mergeBody = { ...detailQuery, method: "squash", headSha: mergeHeadSha, confirmed: true };
    const missing = {
      status: "owner-unlock-required" as const,
      reason: "missing" as const,
      hostMemberId: "11111111-1111-4111-8111-111111111111",
    };
    const unlockPort = (required: boolean, answer: unknown) => ({
      required: vi.fn(() => required),
      verify: vi.fn(() => answer),
    });
    const withProof = (path: string, body: unknown, proof: string) => {
      const sent = remoteDeviceRequest(path, body);
      sent.headers.set("x-octant-owner-unlock", proof);
      return sent;
    };

    it("checks a hub client's unlock against the GitLab request without giving it the host person's authority", async () => {
      const mergeProjectPullRequest = vi.fn(
        () => ({ status: "refused", reason: "not-authorized" }) as const,
      );
      const pairedMergeUnlock = unlockPort(true, missing);
      const route = routeFixture({ mergeProjectPullRequest, pairedMergeUnlock });
      const path = "/api/code/project-pull-requests/merge";
      const body = { ...mergeBody, forge: "gitlab", repositoryOwner: "group/sub" };
      const ask = () => remoteDeviceRequest(path, body, { admittedBy: "hub-roster" });
      expect(await (await route(ask()))?.json()).toEqual(missing);
      expect(mergeProjectPullRequest).not.toHaveBeenCalled();
      pairedMergeUnlock.verify.mockReturnValue({
        status: "unlocked",
        ownerMemberId: missing.hostMemberId,
      });
      const unlocked = ask();
      unlocked.headers.set("x-octant-owner-unlock", "cHJvb2Y");
      expect(await (await route(unlocked))?.json()).toEqual({
        status: "refused",
        reason: "not-authorized",
      });
      expect(pairedMergeUnlock.verify).toHaveBeenLastCalledWith({
        path,
        body: JSON.stringify(body),
        proof: "cHJvb2Y",
      });
      expect(mergeProjectPullRequest).toHaveBeenCalledWith(
        expect.any(String),
        body,
        expect.any(AbortSignal),
        "remote-device",
        expect.objectContaining({ kind: "remote-device" }),
      );
    });

    it("refuses a grant's GitLab merge and switches even if it carries a host pairing claim", async () => {
      const mergeProjectPullRequest = vi.fn();
      const mergeProjectPullRequestStack = vi.fn();
      const setProjectPullRequestMergeWhenReady = vi.fn();
      const setProjectPullRequestAutoFix = vi.fn();
      const route = routeFixture({
        mergeProjectPullRequest,
        mergeProjectPullRequestStack,
        setProjectPullRequestMergeWhenReady,
        setProjectPullRequestAutoFix,
      });
      const target = { ...detailQuery, forge: "gitlab", repositoryOwner: "group/sub" };
      const { number, ...repository } = target;
      for (const [path, body] of [
        ["merge", { ...mergeBody, ...target }],
        [
          "merge-stack",
          {
            ...repository,
            method: "squash",
            confirmed: true,
            items: [{ number, headSha: mergeHeadSha }],
          },
        ],
        ["merge-when-ready", { kind: "enable", target, headSha: mergeHeadSha, confirmed: true }],
        ["auto-fix", { kind: "disable", target }],
      ] as const) {
        const response = await route(
          remoteDeviceRequest("/api/code/project-pull-requests/" + path, body, {
            admittedBy: "host-person",
            origin: AGENT_ACCESS_ORIGIN,
          }),
        );
        expect(response?.status, path).toBe(403);
      }
      expect(mergeProjectPullRequest).not.toHaveBeenCalled();
      expect(mergeProjectPullRequestStack).not.toHaveBeenCalled();
      expect(setProjectPullRequestMergeWhenReady).not.toHaveBeenCalled();
      expect(setProjectPullRequestAutoFix).not.toHaveBeenCalled();
    });

    it("refuses a paired client's merge without an unlock when the host asks for one, and merges nothing", async () => {
      const mergeProjectPullRequest = vi.fn();
      const pairedMergeUnlock = unlockPort(true, missing);
      const route = routeFixture({ mergeProjectPullRequest, pairedMergeUnlock });

      const response = await route(
        remoteDeviceRequest("/api/code/project-pull-requests/merge", mergeBody),
      );

      expect(response?.status).toBe(200);
      expect(await response!.json()).toEqual(missing);
      expect(mergeProjectPullRequest).not.toHaveBeenCalled();
      expect(pairedMergeUnlock.verify).toHaveBeenCalledWith({
        path: "/api/code/project-pull-requests/merge",
        body: JSON.stringify(mergeBody),
        proof: null,
      });
    });

    it("hands the unlock and the exact body to the host's check and merges once it holds", async () => {
      const outcome = {
        status: "merged" as const,
        number: 1,
        method: "squash" as const,
        mergedAt: now,
      };
      const mergeProjectPullRequest = vi.fn(() => outcome);
      const pairedMergeUnlock = unlockPort(true, {
        status: "unlocked",
        ownerMemberId: "22222222-2222-4222-8222-222222222222",
      });
      const route = routeFixture({ mergeProjectPullRequest, pairedMergeUnlock });

      const response = await route(
        withProof("/api/code/project-pull-requests/merge", mergeBody, "cHJvb2Y"),
      );

      expect(await response!.json()).toEqual(outcome);
      expect(pairedMergeUnlock.verify).toHaveBeenCalledWith({
        path: "/api/code/project-pull-requests/merge",
        body: JSON.stringify(mergeBody),
        proof: "cHJvb2Y",
      });
      expect(mergeProjectPullRequest).toHaveBeenCalledTimes(1);
    });

    it("leaves a paired client's merge as it was while the switch is off, and never asks a local window", async () => {
      const outcome = { status: "refused" as const, reason: "not-confirmed" as const };
      const mergeProjectPullRequest = vi.fn(() => outcome);
      const off = unlockPort(false, missing);
      const remote = await routeFixture({ mergeProjectPullRequest, pairedMergeUnlock: off })(
        remoteDeviceRequest("/api/code/project-pull-requests/merge", mergeBody),
      );
      const on = unlockPort(true, missing);
      const local = await routeFixture({ mergeProjectPullRequest, pairedMergeUnlock: on })(
        request("/api/code/project-pull-requests/merge", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(mergeBody),
        }),
      );

      expect(await remote!.json()).toEqual(outcome);
      expect(await local!.json()).toEqual(outcome);
      expect(off.verify).not.toHaveBeenCalled();
      expect(on.required).not.toHaveBeenCalled();
      expect(mergeProjectPullRequest).toHaveBeenCalledTimes(2);
    });

    it("asks a stack merge and turning Merge when ready on, but not turning it off", async () => {
      const mergeProjectPullRequestStack = vi.fn();
      const setProjectPullRequestMergeWhenReady = vi.fn(async () => ({
        status: "unavailable" as const,
        reason: "unavailable" as const,
      }));
      const pairedMergeUnlock = unlockPort(true, missing);
      const route = routeFixture({
        mergeProjectPullRequestStack,
        setProjectPullRequestMergeWhenReady,
        pairedMergeUnlock,
      });

      const stack = await route(
        remoteDeviceRequest("/api/code/project-pull-requests/merge-stack", {
          projectId: detailQuery.projectId,
          repositoryOwner: detailQuery.repositoryOwner,
          repositoryName: detailQuery.repositoryName,
          method: "squash",
          confirmed: true,
          items: [{ number: 1, headSha: mergeHeadSha }],
        }),
      );
      const enable = await route(
        remoteDeviceRequest("/api/code/project-pull-requests/merge-when-ready", {
          kind: "enable",
          target: detailQuery,
          headSha: mergeHeadSha,
          confirmed: true,
        }),
      );
      const disable = await route(
        remoteDeviceRequest("/api/code/project-pull-requests/merge-when-ready", {
          kind: "disable",
          target: detailQuery,
        }),
      );

      expect(await stack!.json()).toEqual(missing);
      expect(await enable!.json()).toEqual(missing);
      expect(disable?.status).toBe(200);
      expect(mergeProjectPullRequestStack).not.toHaveBeenCalled();
      expect(setProjectPullRequestMergeWhenReady).toHaveBeenCalledTimes(1);
      expect(pairedMergeUnlock.verify).toHaveBeenCalledTimes(2);
    });
  });

  it("merges a stack for the local user and for a paired device, answering what landed", async () => {
    const outcome = { status: "merged" as const, merged: [1, 2] };
    const mergeProjectPullRequestStack = vi.fn(
      async (..._arguments: ReadonlyArray<unknown>) => outcome,
    );
    const route = routeFixture({ mergeProjectPullRequestStack });
    const body = {
      projectId: detailQuery.projectId,
      repositoryOwner: detailQuery.repositoryOwner,
      repositoryName: detailQuery.repositoryName,
      method: "squash",
      confirmed: true,
      items: [
        { number: 1, headSha: mergeHeadSha },
        { number: 2, headSha: mergeHeadSha },
      ],
    };

    const local = await route(
      request("/api/code/project-pull-requests/merge-stack", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
    const remote = await route(
      remoteDeviceRequest("/api/code/project-pull-requests/merge-stack", body),
    );

    expect(await local!.json()).toEqual(outcome);
    expect(remote?.status).toBe(200);
    expect(mergeProjectPullRequestStack.mock.calls.map((call) => call[3])).toEqual([
      "local-window",
      "remote-device",
    ]);
  });

  it("refuses an unconfirmed, empty, over-long, or identity-forging stack merge before the service", async () => {
    const mergeProjectPullRequestStack = vi.fn();
    const route = routeFixture({ mergeProjectPullRequestStack });
    const base = {
      projectId: detailQuery.projectId,
      repositoryOwner: detailQuery.repositoryOwner,
      repositoryName: detailQuery.repositoryName,
      method: "squash",
      confirmed: true,
    };
    const item = (number: number) => ({ number, headSha: mergeHeadSha });
    for (const body of [
      { ...base, confirmed: undefined, items: [item(1)] },
      { ...base, items: [] },
      { ...base, items: Array.from({ length: 11 }, (_, index) => item(index + 1)) },
      { ...base, items: [item(1)], windowId: "forged" },
    ]) {
      const response = await route(
        request("/api/code/project-pull-requests/merge-stack", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
      expect(response?.status).toBe(400);
    }
    expect(mergeProjectPullRequestStack).not.toHaveBeenCalled();
  });

  it("serves the person's pull-request actions to the local user only", async () => {
    const actOnProjectPullRequest = vi.fn(async () => ({ status: "done" as const }));
    const route = routeFixture({ actOnProjectPullRequest });
    const comment = { kind: "comment", ...detailQuery, body: "Thanks." };

    const local = await route(
      request("/api/code/project-pull-requests/actions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(comment),
      }),
    );
    const remote = await route(
      remoteDeviceRequest("/api/code/project-pull-requests/actions", comment),
    );

    expect(await local!.json()).toEqual({ status: "done" });
    expect(remote?.status).toBe(403);
    expect(actOnProjectPullRequest).toHaveBeenCalledTimes(1);
    expect(actOnProjectPullRequest).toHaveBeenCalledWith(
      windowId,
      comment,
      expect.any(AbortSignal),
      "local-window",
      { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
    );
  });

  it("serves the labels and review threads the controls name to the local user only", async () => {
    const context = {
      status: "read" as const,
      labels: ["bug"],
      repositoryLabels: ["bug", "p1"],
      reviewThreads: [],
    };
    const readProjectPullRequestActionContext = vi.fn(async () => context);
    const route = routeFixture({ readProjectPullRequestActionContext });
    const local = await route(
      request("/api/code/project-pull-requests/action-context", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(detailQuery),
      }),
    );
    const remote = await route(
      remoteDeviceRequest("/api/code/project-pull-requests/action-context", detailQuery),
    );
    expect(await local!.json()).toEqual(context);
    expect(remote?.status).toBe(403);
    expect(readProjectPullRequestActionContext).toHaveBeenCalledTimes(1);
    expect(readProjectPullRequestActionContext).toHaveBeenCalledWith(
      windowId,
      detailQuery,
      expect.any(AbortSignal),
      "local-window",
    );
  });

  it("takes a merge sent as an operation only from the person's window or a device paired at Full access", async () => {
    const executeOperation = vi.fn(async (_windowId, command) => ({
      kind: "operation-accepted",
      operationId: command.operationId,
    }));
    const route = routeFixture({ executeOperation });
    // "Agents may merge" is on for the Project, so nothing further in asks.
    const merge = {
      kind: "merge-pull-request",
      operationId: "00000000-0000-4000-8000-000000000918",
      threadId,
      checkoutId,
      method: "squash",
      headSha: "a".repeat(40),
      authorization: { kind: "standing", allowedBy: "project" },
    };

    for (const refusedDevice of [
      {},
      { admittedBy: "hub-roster" as const },
      { admittedBy: "host-person" as const, accessLevel: "approve-and-steer" as const },
      { admittedBy: "host-person" as const, accessLevel: "read-only" as const },
      { admittedBy: "host-person" as const, origin: AGENT_ACCESS_ORIGIN },
    ]) {
      const refused = await route(remoteDeviceRequest("/api/code/commands", merge, refusedDevice));
      expect(refused?.status).toBe(403);
      expect(await refused?.json()).toMatchObject({
        message:
          "Only you, from a window or a device paired at Full access, can merge a pull request.",
      });
    }
    expect(executeOperation).not.toHaveBeenCalled();

    const paired = remoteDeviceRequest("/api/code/commands", merge, { admittedBy: "host-person" });
    expect((await route(paired))?.status).toBe(200);
    expect(executeOperation).toHaveBeenCalledOnce();
  });

  it("serves pull-request actions and action-context to a Full-access device paired by the host's person as that device, and refuses restricted or hub-introduced devices", async () => {
    const actOnProjectPullRequest = vi.fn(async () => ({ status: "done" as const }));
    const context = {
      status: "read" as const,
      labels: ["bug"],
      repositoryLabels: ["bug", "p1"],
      reviewThreads: [],
    };
    const readProjectPullRequestActionContext = vi.fn(async () => context);
    const route = routeFixture({
      actOnProjectPullRequest,
      readProjectPullRequestActionContext,
    });
    const comment = { kind: "comment", ...detailQuery, body: "Looks good from phone." };
    const remoteDeviceId = "00000000-0000-4000-8000-000000000917";

    const contextResponse = await route(
      remoteDeviceRequest("/api/code/project-pull-requests/action-context", detailQuery, {
        admittedBy: "host-person",
      }),
    );
    const actionResponse = await route(
      remoteDeviceRequest("/api/code/project-pull-requests/actions", comment, {
        admittedBy: "host-person",
      }),
    );

    expect(contextResponse?.status).toBe(200);
    expect(await contextResponse!.json()).toEqual(context);
    expect(readProjectPullRequestActionContext).toHaveBeenCalledWith(
      remoteDeviceId,
      detailQuery,
      expect.any(AbortSignal),
      "local-window",
    );

    expect(actionResponse?.status).toBe(200);
    expect(await actionResponse!.json()).toEqual({ status: "done" });
    expect(actOnProjectPullRequest).toHaveBeenCalledWith(
      remoteDeviceId,
      comment,
      expect.any(AbortSignal),
      "local-window",
      {
        kind: "remote-device",
        actorId: remoteDeviceId,
        deviceId: remoteDeviceId,
      },
    );

    for (const refusedDevice of [
      {},
      { admittedBy: "hub-roster" as const },
      { admittedBy: "host-person" as const, accessLevel: "approve-and-steer" as const },
      { admittedBy: "host-person" as const, accessLevel: "read-only" as const },
      { admittedBy: "host-person" as const, origin: AGENT_ACCESS_ORIGIN },
    ]) {
      const refusedContext = await route(
        remoteDeviceRequest(
          "/api/code/project-pull-requests/action-context",
          detailQuery,
          refusedDevice,
        ),
      );
      const refusedAction = await route(
        remoteDeviceRequest("/api/code/project-pull-requests/actions", comment, refusedDevice),
      );
      expect(refusedContext?.status).toBe(403);
      expect(refusedAction?.status).toBe(403);
    }

    expect(readProjectPullRequestActionContext).toHaveBeenCalledTimes(1);
    expect(actOnProjectPullRequest).toHaveBeenCalledTimes(1);
  });

  it("rebases a stack for the local window and a Full-access device paired as the person only", async () => {
    const rebaseProjectPullRequestStack = vi.fn(async () => ({ status: "up-to-date" as const }));
    const route = routeFixture({ rebaseProjectPullRequestStack });
    const body = {
      projectId: detailQuery.projectId,
      repositoryOwner: "octant",
      repositoryName: "octant",
      confirmed: true,
      baseBranch: "main",
      items: [{ number: 12, headSha: mergeHeadSha }],
    };
    const remoteDeviceId = "00000000-0000-4000-8000-000000000917";

    const local = await route(
      request("/api/code/project-pull-requests/rebase-stack", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
    const paired = await route(
      remoteDeviceRequest("/api/code/project-pull-requests/rebase-stack", body, {
        admittedBy: "host-person",
      }),
    );
    expect(await local!.json()).toEqual({ status: "up-to-date" });
    expect(paired?.status).toBe(200);
    expect(rebaseProjectPullRequestStack).toHaveBeenLastCalledWith(
      remoteDeviceId,
      body,
      expect.any(AbortSignal),
      "local-window",
      { kind: "remote-device", actorId: remoteDeviceId, deviceId: remoteDeviceId },
    );

    for (const refusedDevice of [
      {},
      { admittedBy: "hub-roster" as const },
      { admittedBy: "host-person" as const, accessLevel: "approve-and-steer" as const },
      { admittedBy: "host-person" as const, origin: AGENT_ACCESS_ORIGIN },
    ]) {
      const refused = await route(
        remoteDeviceRequest("/api/code/project-pull-requests/rebase-stack", body, refusedDevice),
      );
      expect(refused?.status).toBe(403);
    }
    const unconfirmed = await route(
      request("/api/code/project-pull-requests/rebase-stack", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, confirmed: false }),
      }),
    );
    expect(unconfirmed?.status).toBe(400);
    expect(rebaseProjectPullRequestStack).toHaveBeenCalledTimes(2);
  });

  it("enforces host-person standing on /api/code/project-pull-requests/work-thread and records the paired device actor", async () => {
    const createdThreadId = "60000000-0000-4000-8000-000000000042";
    const startProjectPullRequestImplementationThread = vi.fn(async () => ({
      status: "created" as const,
      threadId: createdThreadId as never,
      projectId: detailQuery.projectId as never,
      title: "PR #12: Work from phone",
      branch: "pr/12/feature",
      crossRepository: false,
    }));
    const route = routeFixture({ startProjectPullRequestImplementationThread });
    const remoteDeviceId = "00000000-0000-4000-8000-000000000917";

    const okResponse = await route(
      remoteDeviceRequest("/api/code/project-pull-requests/work-thread", detailQuery, {
        admittedBy: "host-person",
      }),
    );
    expect(okResponse?.status).toBe(200);
    expect(await okResponse!.json()).toMatchObject({
      status: "created",
      threadId: createdThreadId,
      branch: "pr/12/feature",
    });
    expect(startProjectPullRequestImplementationThread).toHaveBeenCalledWith(
      remoteDeviceId,
      detailQuery,
      expect.any(AbortSignal),
      "local-window",
      {
        kind: "remote-device",
        actorId: remoteDeviceId,
        deviceId: remoteDeviceId,
      },
    );

    for (const refusedDevice of [
      {},
      { admittedBy: "hub-roster" as const },
      { admittedBy: "host-person" as const, accessLevel: "approve-and-steer" as const },
      { admittedBy: "host-person" as const, accessLevel: "read-only" as const },
      { admittedBy: "host-person" as const, origin: AGENT_ACCESS_ORIGIN },
    ]) {
      const refused = await route(
        remoteDeviceRequest(
          "/api/code/project-pull-requests/work-thread",
          detailQuery,
          refusedDevice,
        ),
      );
      expect(refused?.status).toBe(403);
    }
    expect(startProjectPullRequestImplementationThread).toHaveBeenCalledTimes(1);
  });

  it("rejects an invalid pull-request action before the service", async () => {
    const actOnProjectPullRequest = vi.fn();
    const route = routeFixture({ actOnProjectPullRequest });
    for (const body of [
      { kind: "labels", ...detailQuery, add: [], remove: [] },
      { kind: "labels", ...detailQuery, add: ["a,b"], remove: [] },
      { kind: "comment", ...detailQuery, body: "" },
      { kind: "reply", ...detailQuery, reviewThreadId: "not valid!", body: "x" },
      { kind: "approve", ...detailQuery },
      { kind: "close", ...detailQuery, deleteBranch: true },
    ]) {
      const response = await route(
        request("/api/code/project-pull-requests/actions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
      expect(response?.status).toBe(400);
    }
    expect(actOnProjectPullRequest).not.toHaveBeenCalled();
  });

  it("binds babysitting to the authenticated host-paired session on both start and reconnect", async () => {
    const view = {
      version: 1 as const,
      target: detailQuery,
      mergeWhenReady: { status: "off" as const },
      autoFix: { status: "off" as const },
      generatedAt: now,
    };
    const setProjectPullRequestAutoFix = vi.fn(async () => ({ status: "applied" as const, view }));
    const queryProjectPullRequestSwitches = vi.fn(async () => view);
    const route = routeFixture({ setProjectPullRequestAutoFix, queryProjectPullRequestSwitches });
    const deviceId = "00000000-0000-4000-8000-000000000917";
    const sessionId = "00000000-0000-4000-8000-000000000918";
    const command = { kind: "enable", target: detailQuery, threadId, babysit: { checks: "all" } };
    for (const [suffix, body] of [
      ["auto-fix", command],
      ["switches", detailQuery],
    ] as const) {
      const message = request("/api/code/project-pull-requests/" + suffix, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      bindPrincipalRouteContext(message, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: deviceId as never,
          sessionId: sessionId as never,
          credentialGeneration: 2,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          admittedBy: "host-person",
        }),
        scopeId: deviceId as never,
      });
      expect((await route(message))?.status).toBe(200);
    }
    const binding = { deviceId, sessionId, credentialGeneration: 2 };
    expect(setProjectPullRequestAutoFix).toHaveBeenCalledWith(
      deviceId,
      command,
      "user",
      expect.objectContaining({ deviceId }),
      binding,
    );
    expect(queryProjectPullRequestSwitches).toHaveBeenCalledWith(deviceId, detailQuery, binding);
  });

  it("reads a GitLab merge request's switches by its whole path, and a GitHub query still refuses a nested owner", async () => {
    const gitlabTarget = {
      projectId,
      forge: "gitlab",
      repositoryOwner: "group/sub",
      repositoryName: "app",
      number: 12,
    } as const;
    const view = {
      version: 1 as const,
      target: gitlabTarget,
      mergeWhenReady: { status: "off" as const },
      autoFix: { status: "off" as const },
      generatedAt: now,
    };
    const queryProjectPullRequestSwitches = vi.fn(async () => view);
    const route = routeFixture({ queryProjectPullRequestSwitches });
    const ask = (body: unknown) =>
      route(
        request("/api/code/project-pull-requests/switches", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );

    const response = await ask(gitlabTarget);
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toEqual(view);
    expect(queryProjectPullRequestSwitches).toHaveBeenCalledWith(expect.anything(), gitlabTarget);

    for (const body of [
      { ...gitlabTarget, forge: undefined, repositoryOwner: "group/sub" },
      { ...gitlabTarget, forge: "github" },
      { ...gitlabTarget, extra: true },
    ]) {
      expect((await ask(body))?.status).toBe(400);
    }
    expect(queryProjectPullRequestSwitches).toHaveBeenCalledTimes(1);
  });

  it.each(["github", "gitlab"] as const)("denies hub Auto-fix on %s", async (forge) => {
    const view = {
      version: 1 as const,
      target: detailQuery,
      mergeWhenReady: { status: "off" as const },
      autoFix: { status: "off" as const },
      generatedAt: now,
    };
    const setProjectPullRequestMergeWhenReady = vi.fn(async () => ({
      status: "applied" as const,
      view,
    }));
    const setProjectPullRequestAutoFix = vi.fn(async () => ({
      status: "applied" as const,
      view,
    }));
    const route = routeFixture({
      setProjectPullRequestMergeWhenReady,
      setProjectPullRequestAutoFix,
    });
    const bodies = {
      "/api/code/project-pull-requests/merge-when-ready": {
        kind: "enable",
        target: detailQuery,
        headSha: mergeHeadSha,
      },
      "/api/code/project-pull-requests/auto-fix": {
        kind: "enable",
        target:
          forge === "gitlab" ? { ...detailQuery, forge, repositoryOwner: "team/sub" } : detailQuery,
        threadId,
      },
    };

    for (const [path, body] of Object.entries(bodies)) {
      const local = await route(
        request(path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
      expect(local?.status).toBe(200);

      const remoteDeviceId = "00000000-0000-4000-8000-000000000917";
      const remoteRequest = request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      bindPrincipalRouteContext(remoteRequest, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000918" as never,
        }),
        scopeId: remoteDeviceId as never,
      });
      expect((await route(remoteRequest))?.status).toBe(
        path.endsWith("/merge-when-ready") ? 200 : 403,
      );
    }
    expect(setProjectPullRequestMergeWhenReady).toHaveBeenCalledTimes(2);
    expect(setProjectPullRequestMergeWhenReady).toHaveBeenNthCalledWith(
      1,
      windowId,
      bodies["/api/code/project-pull-requests/merge-when-ready"],
      expect.any(AbortSignal),
      "local-window",
      expect.objectContaining({ kind: "local-user" }),
    );
    expect(setProjectPullRequestMergeWhenReady).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      bodies["/api/code/project-pull-requests/merge-when-ready"],
      expect.any(AbortSignal),
      "remote-device",
      expect.objectContaining({
        kind: "remote-device",
        deviceId: "00000000-0000-4000-8000-000000000917",
      }),
    );
    expect(setProjectPullRequestAutoFix).toHaveBeenCalledTimes(1);
    expect(setProjectPullRequestAutoFix).toHaveBeenCalledWith(
      windowId,
      bodies["/api/code/project-pull-requests/auto-fix"],
      "user",
      expect.objectContaining({ kind: "local-user" }),
    );
  });
});

describe("Git history routes", () => {
  it("authenticates and strictly decodes provider file reads without client session authority", async () => {
    const providerFileReview = vi.fn(async () => ({ status: "refused", reason: "no-session" }));
    const route = routeFixture({ providerFileReview });
    const input = { kind: "file", threadId, checkoutId, path: "sample.txt" };
    const post = (body: unknown) =>
      request("/api/code/provider-file-review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect(
      (
        await route(
          new Request("http://127.0.0.1/api/code/provider-file-review", {
            method: "POST",
            body: JSON.stringify(input),
          }),
        )
      )?.status,
    ).toBe(401);
    expect((await route(post({ ...input, sessionId: "native-session" })))?.status).toBe(400);
    expect(providerFileReview).not.toHaveBeenCalled();
    const answer = await route(post(input));
    expect(answer?.status).toBe(200);
    expect(await answer?.json()).toEqual({ status: "refused", reason: "no-session" });
    expect(providerFileReview).toHaveBeenCalledWith(
      windowId,
      input,
      expect.any(Function),
      expect.any(AbortSignal),
    );
  });
  it("requires a human window to decide a provider edit and rejects missing revisions", async () => {
    const providerFileReview = vi.fn(async () => ({ status: "applied" }));
    const route = routeFixture({ providerFileReview });
    const input = {
      kind: "decide",
      threadId,
      checkoutId,
      path: "sample.txt",
      scopeId: "native-turn:1",
      revision: digest,
      decision: "approve",
    };
    const post = (body: unknown) =>
      request("/api/code/provider-file-review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    expect((await route(post({ ...input, revision: undefined })))?.status).toBe(400);
    const remote = post(input);
    bindPrincipalRouteContext(remote, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: "00000000-0000-4000-8000-000000000912" as never,
        credentialGeneration: 1,
        origin: AGENT_ACCESS_ORIGIN,
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000914" as never,
      }),
      scopeId: windowId,
    });
    expect((await route(remote))?.status).toBe(403);
    expect(providerFileReview).not.toHaveBeenCalled();
    expect(await (await route(post(input)))?.json()).toEqual({ status: "applied" });
    expect(providerFileReview).toHaveBeenCalledWith(
      windowId,
      input,
      expect.any(Function),
      expect.any(AbortSignal),
    );
  });
  it("withholds provider file content after its window capability is revoked", async () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const providerFileReview = vi.fn(async () => {
      store.revoke(windowId);
      return {
        status: "ready",
        file: { path: "sample.txt", checkpoint: "private", scopes: [], anchors: [] },
      };
    });
    const route = routeFixture(
      { providerFileReview },
      undefined,
      undefined,
      [],
      undefined,
      undefined,
      { store, now: () => 1 },
    );
    const answer = await route(
      request("/api/code/provider-file-review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "file", threadId, checkoutId, path: "sample.txt" }),
      }),
    );
    expect(answer?.status).toBe(401);
    expect(await answer?.text()).not.toContain("private");
  });
  it("passes only the authenticated identity and decoded query to Git history", async () => {
    const readGitHistory = vi.fn(async () => ({ status: "unavailable", message: "No Git" }));
    const route = routeFixture({ readGitHistory });
    const query = { kind: "history", threadId, checkoutId };
    const response = await route(
      request(`/api/code/git/history?query=${encodeURIComponent(JSON.stringify(query))}`),
    );
    expect(response?.status).toBe(200);
    expect(readGitHistory).toHaveBeenCalledWith(windowId, query, expect.any(AbortSignal));
  });
  it("refuses missing authentication and renderer-supplied roots before running Git", async () => {
    const readGitHistory = vi.fn();
    const route = routeFixture({ readGitHistory });
    const url = `/api/code/git/history?query=${encodeURIComponent(JSON.stringify({ kind: "history", threadId, checkoutId }))}`;
    expect((await route(new Request(`http://127.0.0.1${url}`)))?.status).toBe(401);
    expect(
      (
        await route(
          request(
            `/api/code/git/history?query=${encodeURIComponent(JSON.stringify({ kind: "history", threadId, checkoutId, root: "/private" }))}`,
          ),
        )
      )?.status,
    ).toBe(400);
    expect((await route(request(url, { method: "POST" })))?.status).toBe(400);
    expect(readGitHistory).not.toHaveBeenCalled();
  });
});

function settings() {
  return {
    defaultExecutionPolicy: "approval-gated" as const,
    defaultPermissionPersistence: "current-session" as const,
    version: 0,
    updatedAt: now,
  };
}

function saveHeaders(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    "content-type": "text/plain; charset=utf-8",
    "x-octant-code-thread-id": String(threadId),
    "x-octant-code-checkout-id": checkoutId,
    "x-octant-code-relative-path": encodeURIComponent("src/file.ts"),
    "x-octant-code-file-device": "1",
    "x-octant-code-file-inode": "2",
    "x-octant-code-expected-digest": digest,
    ...overrides,
  };
}

function request(path: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  if (!headers.has("x-octant-window-capability")) {
    headers.set("x-octant-window-capability", capability);
  }
  return new Request(`http://127.0.0.1${path}`, { ...init, headers });
}

function routeFixture(
  overrides: Record<string, unknown> = {},
  maxJsonBodySize?: number,
  projectTerminals?: { readonly execute: (...args: never[]) => unknown },
  extraWindows: ReadonlyArray<{
    readonly windowId: ReturnType<typeof decodeWindowId>;
    readonly capability: string;
  }> = [],
  language?: {
    readonly syncDocument: (...args: never[]) => unknown;
    readonly read: (...args: never[]) => unknown;
    readonly approve?: (...args: never[]) => unknown;
  },
  debug?: Readonly<Record<"configurations" | "approve" | "start" | "session", unknown>>,
  authority?: { readonly store: WindowAuthorityStore; readonly now: () => number },
  readPositions?: (mode: string) => ReadonlyMap<string, ThreadReadState>,
) {
  const store = authority?.store ?? new WindowAuthorityStore();
  if (authority === undefined) store.register({ windowId, capability, now: 0 });
  for (const extra of extraWindows) {
    store.register({ windowId: extra.windowId, capability: extra.capability, now: 0 });
  }
  const {
    pairedMergeUnlock,
    hubActScope,
    attachmentPictures,
    branchesToPush,
    ...serviceOverrides
  } = overrides;
  const service = {
    bootstrap: vi.fn(async () => ({ settings: settings(), threads: [], checkouts: [] })),
    navigation: vi.fn(async () => ({ threads: [], activity: [], runtime: [] })),
    archivedThreads: vi.fn(async () => ({ threads: [] })),
    read: vi.fn(() => ({ thread, checkout, lastSequence: 0 })),
    execute: vi.fn(),
    executeOperation: vi.fn(),
    subscribeOperation: vi.fn(async function* () {}),
    subscribe: vi.fn(async function* () {}),
    readContent: vi.fn(),
    readOperationContent: vi.fn(),
    saveFile: vi.fn(),
    openFile: vi.fn(),
    ...serviceOverrides,
  };
  return createCheckoutThreadRouteHandler({
    service: service as never,
    windowAuthorityStore: store,
    now: authority?.now ?? (() => 1),
    ...(branchesToPush === undefined ? {} : { branchesToPush: branchesToPush as never }),
    ...(hubActScope === undefined ? {} : { hubActScope: () => hubActScope as never }),
    ...(pairedMergeUnlock === undefined
      ? {}
      : { pairedMergeUnlock: () => pairedMergeUnlock as never }),
    ...(attachmentPictures === undefined
      ? {}
      : { attachmentPictures: attachmentPictures as never }),
    ...(maxJsonBodySize === undefined ? {} : { maxJsonBodySize }),
    ...(projectTerminals === undefined ? {} : { projectTerminals: projectTerminals as never }),
    ...(language === undefined ? {} : { language: language as never }),
    ...(debug === undefined ? {} : { debug: debug as never }),
    ...(readPositions === undefined ? {} : { readPositions: readPositions as never }),
  });
}
