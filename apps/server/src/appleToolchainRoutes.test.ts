import type { AppleExecutionContext } from "./apple/appleToolchainService";
import { WindowAuthorityStore } from "./windowAuthorityStore";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { createRemoteDevicePrincipal } from "./clientPrincipal";
import { beforeAll, describe, expect, it, vi } from "vitest";

let createAppleToolchainRouteHandler: (
  options: Record<string, unknown>,
) => (request: Request) => Promise<Response | undefined>;

beforeAll(async () => {
  const path = "./appleToolchainRoutes";
  const loaded = await import(path).catch(() => undefined);
  expect(loaded).toBeDefined();
  expect(loaded?.createAppleToolchainRouteHandler).toBeTypeOf("function");
  createAppleToolchainRouteHandler = loaded!.createAppleToolchainRouteHandler;
});

const capability = "A".repeat(43);
const windowId = "60000000-0000-4000-8000-000000000001" as never;
const authority = {
  hostId: "60000000-0000-4000-8000-000000000002",
  mode: "code",
  projectId: "60000000-0000-4000-8000-000000000003",
  providerInstanceId: "60000000-0000-4000-8000-000000000004",
  extension: { kind: "core" },
} as const;
const scope = {
  threadId: "60000000-0000-4000-8000-000000000005",
  checkoutId: "60000000-0000-4000-8000-000000000006",
} as const;
const context: AppleExecutionContext = {
  authority: authority as never,
  threadId: scope.threadId as never,
  checkoutId: scope.checkoutId as never,
  checkoutRoot: "/private/project",
  artifactRoot: "/private/artifacts",
  sourceRevision: "a".repeat(40),
  executionPolicy: "full-access",
  approvalValid: true,
};

function runtimeSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    sequence: 4,
    snapshotAt: "2026-09-19T20:00:03.000Z",
    toolchain: {
      toolchainId: "60000000-0000-4000-8000-000000000007",
      available: true,
      sdks: [],
      discoveredAt: "2026-09-19T20:00:00.000Z",
    },
    simulators: [],
    active: [],
    recentEvidence: [],
    ...overrides,
  };
}

function authorityStore() {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 1 });
  return store;
}

function request(body: unknown, token = capability) {
  return new Request("http://127.0.0.1:13773/api/apple/toolchain", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-octant-window-capability": token,
      origin: "http://127.0.0.1:5173",
    },
    body: JSON.stringify(body),
  });
}

describe("Apple toolchain routes", () => {
  it("authenticates the window and returns a normalized discovery snapshot", async () => {
    const discovery = {
      toolchain: {
        toolchainId: "60000000-0000-4000-8000-000000000007",
        available: true,
        sdks: [],
        discoveredAt: "2026-07-27T20:00:00.000Z",
      },
      workspace: {
        actionId: "60000000-0000-4000-8000-000000000008",
        correlationId: "60000000-0000-4000-8000-000000000009",
        authority,
        projectPath: "Fixture.xcodeproj",
        projectKind: "xcode-project",
        schemes: ["Fixture"],
        configurations: ["Debug"],
        targets: ["Fixture"],
        sourceRevision: "a".repeat(40),
        discoveredAt: "2026-07-27T20:00:00.000Z",
      },
      simulators: [],
    } as const;
    const service = {
      discover: vi.fn(async () => ({ kind: "discovered", ...discovery })),
      execute: vi.fn(),
      cancel: vi.fn(),
      refreshedSnapshot: vi.fn(),
      readScreenshotArtifact: vi.fn(),
    };
    const resolveContext = vi.fn(async () => context);
    const handler = createAppleToolchainRouteHandler({
      windowAuthorityStore: authorityStore(),
      resolveContext,
      service,
      now: () => 2,
    });
    const response = await handler(
      request({
        kind: "apple-discovery-request",
        request: {
          actionId: discovery.workspace.actionId,
          correlationId: discovery.workspace.correlationId,
          authority,
          ...scope,
          projectPath: "Fixture.xcodeproj",
        },
      }),
    );
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toMatchObject({
      kind: "apple-discovery-snapshot",
      snapshot: { workspace: { schemes: ["Fixture"] } },
    });
    expect(resolveContext).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining(scope),
      expect.objectContaining({ kind: "apple-discovery-request" }),
    );
    expect(service.discover).toHaveBeenCalledWith(expect.any(Object), context);
  });

  it("tells the pane which Simulators the thread may send input to without a new approval", async () => {
    const snapshot = {
      sequence: 4,
      snapshotAt: "2026-09-19T20:00:03.000Z",
      toolchain: {
        toolchainId: "60000000-0000-4000-8000-000000000007",
        available: true,
        sdks: [],
        discoveredAt: "2026-09-19T20:00:00.000Z",
      },
      simulators: [],
      active: [],
      recentEvidence: [],
    };
    const service = {
      discover: vi.fn(),
      execute: vi.fn(),
      cancel: vi.fn(),
      refreshedSnapshot: vi.fn(async () => snapshot),
      readScreenshotArtifact: vi.fn(),
    };
    const grants = [
      {
        simulatorId: "60000000-0000-4000-8000-00000000000a",
        expiresAt: "2026-09-19T20:15:00.000Z",
      },
    ];
    const inputGrants = vi.fn(() => grants);
    const handler = createAppleToolchainRouteHandler({
      windowAuthorityStore: authorityStore(),
      resolveContext: async () => context,
      service,
      inputGrants,
      now: () => 2,
    });
    const body = { kind: "apple-snapshot-request", authority, ...scope };

    const granted = await handler(request(body));
    expect(granted?.status).toBe(200);
    await expect(granted?.json()).resolves.toMatchObject({
      kind: "apple-runtime-snapshot",
      snapshot: { sequence: 4, inputGrants: grants },
    });
    expect(inputGrants).toHaveBeenCalledWith(windowId, scope.threadId);

    // No grant, no field: the pane asks as it always did.
    inputGrants.mockReturnValue([]);
    const ungranted = await (await handler(request(body)))?.json();
    expect(ungranted.snapshot.inputGrants).toBeUndefined();
  });

  it("tells the pane to stop asking only when the host settles what its reader does", async () => {
    const service = {
      discover: vi.fn(),
      execute: vi.fn(),
      cancel: vi.fn(),
      refreshedSnapshot: vi.fn(async () => runtimeSnapshot({ capabilities: { rotate: true } })),
      readScreenshotArtifact: vi.fn(),
    };
    let settled: boolean | undefined = true;
    const handler = createAppleToolchainRouteHandler({
      windowAuthorityStore: authorityStore(),
      resolveContext: async () => ({ ...context, ...(settled === undefined ? {} : { settled }) }),
      service,
      now: () => 2,
    });
    const read = async () =>
      (
        await (
          await handler(request({ kind: "apple-snapshot-request", authority, ...scope }))
        )?.json()
      ).snapshot.capabilities;

    await expect(read()).resolves.toEqual({ rotate: true, actsWithoutAsking: true });
    settled = undefined;
    await expect(read()).resolves.toEqual({ rotate: true });
  });

  it("leaves the action kinds an older phone cannot read out of a paired device's snapshot, and keeps them for a window", async () => {
    const evidence = (kind: string, actionId: string) => ({
      actionId,
      correlationId: "60000000-0000-4000-8000-000000000009",
      authority,
      kind,
      outcome: "succeeded",
      simulatorId: "60000000-0000-4000-8000-00000000000a",
      requestedBy: { kind: "local-user", actorId: "60000000-0000-4000-8000-000000000099" },
      diagnostics: [],
      artifacts: [],
      cleanup: "complete",
      durationMs: 5,
      completedAt: "2026-09-19T20:00:01.000Z",
    });
    const service = {
      discover: vi.fn(),
      execute: vi.fn(),
      cancel: vi.fn(),
      refreshedSnapshot: vi.fn(async () =>
        runtimeSnapshot({
          recentEvidence: [
            evidence("tap", "60000000-0000-4000-8000-000000000011"),
            evidence("pinch", "60000000-0000-4000-8000-000000000012"),
            evidence("install", "60000000-0000-4000-8000-000000000013"),
          ],
        }),
      ),
      readScreenshotArtifact: vi.fn(),
    };
    const handler = createAppleToolchainRouteHandler({
      windowAuthorityStore: authorityStore(),
      resolveContext: async () => context,
      service,
      now: () => 2,
    });
    const body = { kind: "apple-snapshot-request", authority, ...scope };
    const kinds = async (asked: Request) =>
      (await (await handler(asked))?.json()).snapshot.recentEvidence.map(
        (entry: { kind: string }) => entry.kind,
      );

    await expect(kinds(request(body))).resolves.toEqual(["tap", "pinch", "install"]);
    const remote = request(body);
    const deviceId = "60000000-0000-4000-8000-0000000000d3";
    bindPrincipalRouteContext(remote, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: deviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        admittedBy: "host-person",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "60000000-0000-4000-8000-0000000000d4" as never,
      }),
      scopeId: deviceId as never,
    });
    await expect(kinds(remote)).resolves.toEqual(["tap"]);
  });

  it("tells the host what an action came to, so a grant follows what was delivered rather than what was asked", async () => {
    const evidence = {
      actionId: "60000000-0000-4000-8000-000000000008",
      correlationId: "60000000-0000-4000-8000-000000000009",
      authority,
      kind: "tap",
      outcome: "failed",
      simulatorId: "60000000-0000-4000-8000-00000000000a",
      requestedBy: { kind: "local-user", actorId: "60000000-0000-4000-8000-000000000099" },
      diagnostics: [{ severity: "note", message: "tap failed" }],
      artifacts: [],
      cleanup: "not-required",
      durationMs: 5,
      completedAt: "2026-09-19T20:00:01.000Z",
    };
    const service = {
      discover: vi.fn(),
      execute: vi.fn(async () => evidence),
      cancel: vi.fn(),
      refreshedSnapshot: vi.fn(),
      readScreenshotArtifact: vi.fn(),
    };
    const afterAction = vi.fn();
    const handler = createAppleToolchainRouteHandler({
      windowAuthorityStore: authorityStore(),
      resolveContext: async () => context,
      service,
      afterAction,
      now: () => 2,
      nowIso: () => "2026-09-19T20:00:00.000Z",
    });
    const action = {
      actionId: "60000000-0000-4000-8000-000000000008",
      correlationId: "60000000-0000-4000-8000-000000000009",
      authority,
      ...scope,
      kind: "tap",
      simulatorId: "60000000-0000-4000-8000-00000000000a",
      point: { x: 1, y: 2 },
      requestedBy: { kind: "local-user", actorId: "60000000-0000-4000-8000-000000000099" },
      timeoutMs: 30_000,
      approval: { kind: "not-required" },
    };

    const response = await handler(request({ kind: "apple-action-request", request: action }));

    expect(response?.status).toBe(200);
    expect(afterAction).toHaveBeenCalledTimes(1);
    expect(afterAction).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({ kind: "tap" }),
      evidence,
      context,
    );
  });

  it("records a paired device's Simulator action as that device, whatever its body names", async () => {
    const execute = vi.fn(async () => ({}));
    const handler = createAppleToolchainRouteHandler({
      windowAuthorityStore: authorityStore(),
      resolveContext: async () => context,
      service: {
        discover: vi.fn(),
        execute,
        cancel: vi.fn(),
        refreshedSnapshot: vi.fn(),
        readScreenshotArtifact: vi.fn(),
      },
      now: () => 2,
      nowIso: () => "2026-11-30T10:00:00.000Z",
    });
    const deviceId = "60000000-0000-4000-8000-0000000000d1";
    const remote = request({
      kind: "apple-action-request",
      request: {
        actionId: "60000000-0000-4000-8000-0000000000d2",
        correlationId: "60000000-0000-4000-8000-0000000000d3",
        authority,
        ...scope,
        kind: "tap",
        simulatorId: "60000000-0000-4000-8000-00000000000a",
        point: { x: 1, y: 2 },
        requestedBy: { kind: "local-user", actorId: "60000000-0000-4000-8000-000000000099" },
        timeoutMs: 30_000,
        approval: { kind: "not-required" },
      },
    });
    bindPrincipalRouteContext(remote, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: deviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        admittedBy: "host-person",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "60000000-0000-4000-8000-0000000000d4" as never,
      }),
      scopeId: deviceId as never,
    });

    await handler(remote);

    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "tap",
        requestedBy: expect.objectContaining({ kind: "remote-device", deviceId }),
      }),
      context,
    );
  });

  describe("Volume keys", () => {
    const volume = {
      actionId: "60000000-0000-4000-8000-000000000018",
      correlationId: "60000000-0000-4000-8000-000000000019",
      authority,
      ...scope,
      kind: "key-press",
      simulatorId: "60000000-0000-4000-8000-00000000000a",
      key: "volume-up",
      requestedBy: { kind: "local-user", actorId: "60000000-0000-4000-8000-000000000099" },
      timeoutMs: 30_000,
      approval: { kind: "approved", approvalId: "60000000-0000-4000-8000-00000000001b" },
    };
    function routes(resolveContext: ReturnType<typeof vi.fn>) {
      const service = {
        discover: vi.fn(),
        execute: vi.fn(async () => ({
          actionId: volume.actionId,
          correlationId: volume.correlationId,
          authority,
          kind: "key-press",
          outcome: "succeeded",
          simulatorId: volume.simulatorId,
          requestedBy: volume.requestedBy,
          diagnostics: [],
          artifacts: [],
          cleanup: "complete",
          durationMs: 5,
          completedAt: "2026-10-14T20:00:01.000Z",
        })),
        cancel: vi.fn(),
        refreshedSnapshot: vi.fn(),
        readScreenshotArtifact: vi.fn(),
      };
      const handler = createAppleToolchainRouteHandler({
        windowAuthorityStore: authorityStore(),
        resolveContext,
        service,
        now: () => 2,
      });
      return { handler, service };
    }

    it("hands a volume key to the host with the window's authority", async () => {
      const { handler, service } = routes(vi.fn(async () => context));

      const response = await handler(request({ kind: "apple-action-request", request: volume }));

      expect(response?.status).toBe(200);
      expect(service.execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "key-press", key: "volume-up" }),
        context,
      );
    });

    it("refuses a volume key for a thread the window has no authority over", async () => {
      const { handler, service } = routes(vi.fn(async () => undefined));

      const response = await handler(request({ kind: "apple-action-request", request: volume }));

      expect(response?.status).toBe(403);
      expect(service.execute).not.toHaveBeenCalled();
    });
  });

  describe("Open URL", () => {
    const openUrl = {
      actionId: "60000000-0000-4000-8000-000000000008",
      correlationId: "60000000-0000-4000-8000-000000000009",
      authority,
      ...scope,
      kind: "open-url",
      simulatorId: "60000000-0000-4000-8000-00000000000a",
      url: "https://example.com/welcome",
      requestedBy: { kind: "local-user", actorId: "60000000-0000-4000-8000-000000000099" },
      timeoutMs: 30_000,
      approval: { kind: "approved", approvalId: "60000000-0000-4000-8000-00000000000b" },
    };
    const evidence = {
      actionId: openUrl.actionId,
      correlationId: openUrl.correlationId,
      authority,
      kind: "open-url",
      outcome: "succeeded",
      simulatorId: openUrl.simulatorId,
      requestedBy: openUrl.requestedBy,
      diagnostics: [{ severity: "note", message: "open-url completed (https://example.com)" }],
      artifacts: [],
      cleanup: "complete",
      durationMs: 5,
      completedAt: "2026-10-14T20:00:01.000Z",
    };
    function routes(resolveContext: ReturnType<typeof vi.fn>) {
      const service = {
        discover: vi.fn(),
        execute: vi.fn(async () => evidence),
        cancel: vi.fn(),
        refreshedSnapshot: vi.fn(),
        readScreenshotArtifact: vi.fn(),
      };
      const handler = createAppleToolchainRouteHandler({
        windowAuthorityStore: authorityStore(),
        resolveContext,
        service,
        now: () => 2,
      });
      return { handler, service };
    }

    it("hands an address the window may open to the host with that window's authority", async () => {
      const resolveContext = vi.fn(async () => context);
      const { handler, service } = routes(resolveContext);

      const response = await handler(request({ kind: "apple-action-request", request: openUrl }));

      expect(response?.status).toBe(200);
      expect(resolveContext).toHaveBeenCalledWith(
        windowId,
        expect.objectContaining(scope),
        expect.objectContaining({ kind: "apple-action-request" }),
      );
      expect(service.execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "open-url", url: "https://example.com/welcome" }),
        context,
      );
    });

    it("refuses a script, file, or data address before authority is checked or the host is reached", async () => {
      for (const url of ["javascript:alert(1)", "file:///etc/hosts", "data:text/plain,hi"]) {
        const resolveContext = vi.fn(async () => context);
        const { handler, service } = routes(resolveContext);

        const response = await handler(
          request({ kind: "apple-action-request", request: { ...openUrl, url } }),
        );

        expect(response?.status, url).toBe(400);
        expect(resolveContext).not.toHaveBeenCalled();
        expect(service.execute).not.toHaveBeenCalled();
      }
    });

    it("refuses an Open URL for a thread the window has no authority over", async () => {
      const { handler, service } = routes(vi.fn(async () => undefined));

      const response = await handler(request({ kind: "apple-action-request", request: openUrl }));

      expect(response?.status).toBe(403);
      expect(service.execute).not.toHaveBeenCalled();
    });
  });

  describe("Rotate", () => {
    const rotate = {
      actionId: "60000000-0000-4000-8000-000000000008",
      correlationId: "60000000-0000-4000-8000-000000000009",
      authority,
      ...scope,
      kind: "rotate",
      simulatorId: "60000000-0000-4000-8000-00000000000a",
      orientation: "landscape",
      requestedBy: { kind: "local-user", actorId: "60000000-0000-4000-8000-000000000099" },
      timeoutMs: 30_000,
      approval: { kind: "approved", approvalId: "60000000-0000-4000-8000-00000000000b" },
    };
    function routes(resolveContext: ReturnType<typeof vi.fn>) {
      const service = {
        discover: vi.fn(),
        execute: vi.fn(async () => ({
          actionId: rotate.actionId,
          correlationId: rotate.correlationId,
          authority,
          kind: "rotate",
          outcome: "succeeded",
          simulatorId: rotate.simulatorId,
          requestedBy: rotate.requestedBy,
          diagnostics: [],
          artifacts: [],
          cleanup: "complete",
          durationMs: 5,
          completedAt: "2026-10-14T20:00:01.000Z",
        })),
        cancel: vi.fn(),
        refreshedSnapshot: vi.fn(),
        readScreenshotArtifact: vi.fn(),
      };
      const handler = createAppleToolchainRouteHandler({
        windowAuthorityStore: authorityStore(),
        resolveContext,
        service,
        now: () => 2,
      });
      return { handler, service };
    }

    it("hands a rotation the window may make to the host with that window's authority", async () => {
      const resolveContext = vi.fn(async () => context);
      const { handler, service } = routes(resolveContext);

      const response = await handler(request({ kind: "apple-action-request", request: rotate }));

      expect(response?.status).toBe(200);
      expect(resolveContext).toHaveBeenCalledWith(
        windowId,
        expect.objectContaining(scope),
        expect.objectContaining({ kind: "apple-action-request" }),
      );
      expect(service.execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "rotate", orientation: "landscape" }),
        context,
      );
    });

    it("refuses a rotation to an orientation it does not know before authority is checked", async () => {
      for (const orientation of ["upside-down"]) {
        const resolveContext = vi.fn(async () => context);
        const { handler, service } = routes(resolveContext);

        const response = await handler(
          request({ kind: "apple-action-request", request: { ...rotate, orientation } }),
        );

        expect(response?.status, String(orientation)).toBe(400);
        expect(resolveContext).not.toHaveBeenCalled();
        expect(service.execute).not.toHaveBeenCalled();
      }
    });

    it("refuses a rotation for a thread the window has no authority over", async () => {
      const { handler, service } = routes(vi.fn(async () => undefined));

      const response = await handler(request({ kind: "apple-action-request", request: rotate }));

      expect(response?.status).toBe(403);
      expect(service.execute).not.toHaveBeenCalled();
    });
  });

  describe("Screen recording", () => {
    const recording = {
      actionId: "60000000-0000-4000-8000-000000000018",
      correlationId: "60000000-0000-4000-8000-000000000019",
      authority,
      ...scope,
      kind: "start-recording",
      simulatorId: "60000000-0000-4000-8000-00000000000a",
      requestedBy: { kind: "local-user", actorId: "60000000-0000-4000-8000-000000000099" },
      timeoutMs: 30_000,
      approval: { kind: "approved", approvalId: "60000000-0000-4000-8000-00000000001b" },
    };
    function routes(resolveContext: ReturnType<typeof vi.fn>) {
      const service = {
        discover: vi.fn(),
        execute: vi.fn(async () => ({
          actionId: recording.actionId,
          correlationId: recording.correlationId,
          authority,
          kind: "start-recording",
          outcome: "succeeded",
          simulatorId: recording.simulatorId,
          requestedBy: recording.requestedBy,
          diagnostics: [],
          artifacts: [],
          cleanup: "complete",
          durationMs: 5,
          completedAt: "2026-10-14T20:00:01.000Z",
        })),
        cancel: vi.fn(),
        refreshedSnapshot: vi.fn(),
        readScreenshotArtifact: vi.fn(),
      };
      const handler = createAppleToolchainRouteHandler({
        windowAuthorityStore: authorityStore(),
        resolveContext,
        service,
        now: () => 2,
      });
      return { handler, service };
    }

    it("hands start and stop to the host with the window's authority", async () => {
      const { handler, service } = routes(vi.fn(async () => context));

      for (const kind of ["start-recording", "stop-recording"]) {
        const response = await handler(
          request({ kind: "apple-action-request", request: { ...recording, kind } }),
        );
        expect(response?.status, kind).toBe(200);
        expect(service.execute).toHaveBeenLastCalledWith(
          expect.objectContaining({ kind }),
          context,
        );
      }
    });

    it("refuses a recording nobody asked for before authority is checked or the host is reached", async () => {
      const resolveContext = vi.fn(async () => context);
      const { handler, service } = routes(resolveContext);

      const response = await handler(
        request({
          kind: "apple-action-request",
          request: { ...recording, requestedBy: undefined },
        }),
      );

      expect(response?.status).toBe(400);
      expect(resolveContext).not.toHaveBeenCalled();
      expect(service.execute).not.toHaveBeenCalled();
    });

    it("refuses a recording for a thread the window has no authority over", async () => {
      const { handler, service } = routes(vi.fn(async () => undefined));

      const response = await handler(request({ kind: "apple-action-request", request: recording }));

      expect(response?.status).toBe(403);
      expect(service.execute).not.toHaveBeenCalled();
    });
  });

  it("fails closed before service access for invalid window authority", async () => {
    const service = {
      discover: vi.fn(),
      execute: vi.fn(),
      cancel: vi.fn(),
      refreshedSnapshot: vi.fn(),
      readScreenshotArtifact: vi.fn(),
    };
    const handler = createAppleToolchainRouteHandler({
      windowAuthorityStore: authorityStore(),
      resolveContext: vi.fn(),
      service,
      now: () => 2,
    });
    const response = await handler(
      request({ kind: "apple-snapshot-request", authority, ...scope }, "invalid"),
    );
    expect(response?.status).toBe(401);
    expect(service.refreshedSnapshot).not.toHaveBeenCalled();
  });

  it("does not leak a denied root or unrelated log detail", async () => {
    const privatePath = "/private/other-project/secret";
    const service = {
      discover: vi.fn(),
      execute: vi.fn(),
      cancel: vi.fn(),
      refreshedSnapshot: vi.fn(),
      readScreenshotArtifact: vi.fn(),
    };
    const handler = createAppleToolchainRouteHandler({
      windowAuthorityStore: authorityStore(),
      resolveContext: vi.fn(async () => undefined),
      service,
      now: () => 2,
    });
    const response = await handler(
      request({ kind: "apple-snapshot-request", authority, ...scope, privatePath }),
    );
    expect(response?.status).toBe(400);
    expect(await response?.text()).not.toContain(privatePath);
    expect(service.refreshedSnapshot).not.toHaveBeenCalled();
  });

  it("refuses screenshot bytes outside the window's authorized thread scope", async () => {
    const service = {
      discover: vi.fn(),
      execute: vi.fn(),
      cancel: vi.fn(),
      refreshedSnapshot: vi.fn(),
      readScreenshotArtifact: vi.fn(),
    };
    const resolveContext = vi.fn(async () => undefined);
    const handler = createAppleToolchainRouteHandler({
      windowAuthorityStore: authorityStore(),
      resolveContext,
      service,
      now: () => 2,
    });
    const response = await handler(
      new Request("http://127.0.0.1:13773/api/apple/artifacts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
          origin: "http://127.0.0.1:5173",
        },
        body: JSON.stringify({
          kind: "apple-artifact-request",
          authority,
          ...scope,
          reference: "apple-screenshot-other-thread",
        }),
      }),
    );
    expect(response?.status).toBe(403);
    expect(resolveContext).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining(scope),
      expect.any(Object),
    );
    expect(service.readScreenshotArtifact).not.toHaveBeenCalled();
  });

  it("returns host-held screenshot bytes without putting them in the JSON envelope", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const service = {
      discover: vi.fn(),
      execute: vi.fn(),
      cancel: vi.fn(),
      refreshedSnapshot: vi.fn(),
      readScreenshotArtifact: vi.fn(async () => ({ kind: "found" as const, bytes: png })),
    };
    const handler = createAppleToolchainRouteHandler({
      windowAuthorityStore: authorityStore(),
      resolveContext: vi.fn(async () => context),
      service,
      now: () => 2,
    });
    const response = await handler(
      new Request("http://127.0.0.1:13773/api/apple/artifacts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
          origin: "http://127.0.0.1:5173",
        },
        body: JSON.stringify({
          kind: "apple-artifact-request",
          authority,
          ...scope,
          reference: "apple-screenshot-1",
        }),
      }),
    );
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await response!.arrayBuffer())).toEqual(png);
    expect(service.readScreenshotArtifact).toHaveBeenCalledWith("apple-screenshot-1", context);
  });

  describe("the live Simulator screen", () => {
    const simulatorId = "7E29846E-F920-438E-8AB2-930C1A0F7FB7";
    const streamRequest = (body: unknown, token = capability) =>
      new Request("http://127.0.0.1:13773/api/apple/screen-stream", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": token,
          origin: "http://127.0.0.1:5173",
        },
        body: JSON.stringify(body),
      });
    const body = { kind: "apple-screen-stream-request", authority, ...scope, simulatorId };
    const service = {
      discover: vi.fn(),
      execute: vi.fn(),
      cancel: vi.fn(),
      refreshedSnapshot: vi.fn(),
      readScreenshotArtifact: vi.fn(),
    };

    it("streams the desktop's frames to an authorized window and names the screen's size", async () => {
      const frames = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(Uint8Array.from([0, 0, 0, 2, 0xff, 0xd8]));
          controller.close();
        },
      });
      const watchSimulator = vi.fn(async (_simulatorId: string, _signal: AbortSignal) => ({
        kind: "watching" as const,
        screen: { width: 1206, height: 2622 },
        orientation: "landscape" as const,
        frames,
      }));
      const handler = createAppleToolchainRouteHandler({
        windowAuthorityStore: authorityStore(),
        service,
        resolveContext: vi.fn(async () => context),
        now: () => 2,
        watchSimulator,
      });

      const response = await handler(streamRequest(body));

      expect(response?.status).toBe(200);
      expect(response?.headers.get("x-octant-simulator-screen")).toBe("1206x2622");
      expect(response?.headers.get("access-control-expose-headers")).toContain(
        "x-octant-simulator-screen",
      );
      // The pane is not told by a snapshot poll when it opens on a turned Simulator.
      expect(response?.headers.get("x-octant-simulator-orientation")).toBe("landscape");
      expect(response?.headers.get("access-control-expose-headers")).toContain(
        "x-octant-simulator-orientation",
      );
      expect([...new Uint8Array(await response!.arrayBuffer())]).toEqual([0, 0, 0, 2, 0xff, 0xd8]);
      expect(watchSimulator.mock.calls[0]?.[0]).toBe(simulatorId);
    });

    it("refuses a window with no authority over the thread before the desktop is asked", async () => {
      const watchSimulator = vi.fn();
      const handler = createAppleToolchainRouteHandler({
        windowAuthorityStore: authorityStore(),
        service,
        resolveContext: vi.fn(async () => undefined),
        now: () => 2,
        watchSimulator,
      });

      expect((await handler(streamRequest(body)))?.status).toBe(403);
      expect((await handler(streamRequest(body, "B".repeat(43))))?.status).toBe(401);
      expect(watchSimulator).not.toHaveBeenCalled();
    });

    it("says a host without the desktop app has no live view, and passes on the helper's refusal", async () => {
      const headless = createAppleToolchainRouteHandler({
        windowAuthorityStore: authorityStore(),
        service,
        resolveContext: vi.fn(async () => context),
        now: () => 2,
      });
      const unavailable = await headless(streamRequest(body));
      expect(unavailable?.status).toBe(404);
      expect(JSON.stringify(await unavailable?.json())).toContain("desktop app");

      const refusing = createAppleToolchainRouteHandler({
        windowAuthorityStore: authorityStore(),
        service,
        resolveContext: vi.fn(async () => context),
        now: () => 2,
        watchSimulator: vi.fn(async () => ({
          kind: "refused" as const,
          reason: "not-booted",
          message: "the Simulator is Shutdown",
        })),
      });
      const refused = await refusing(streamRequest(body));
      expect(refused?.status).toBe(409);
      expect(JSON.stringify(await refused?.json())).toContain("the Simulator is Shutdown");
    });
  });
});
