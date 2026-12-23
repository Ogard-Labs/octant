import { decodeProviderInstanceId, decodeWindowId } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { createAuthenticatedProductDispatch } from "../authenticatedProductRoutes";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { ProviderServiceError } from "./providerService";
import { createProviderRouteHandler } from "./providerRoutes";

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("80000000-0000-4000-8000-000000000020");
const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000021");
const command = {
  kind: "create-opencode-provider",
  instanceId,
  expectedVersion: 0,
  displayName: "OpenCode local",
  binaryPath: "/opt/homebrew/bin/opencode",
} as const;

describe("ProviderRoutes", () => {
  it("leaves OPTIONS requests for unknown provider routes unhandled", async () => {
    const route = routeFixture({});

    await expect(
      route(new Request("http://127.0.0.1/api/providers/not-real", { method: "OPTIONS" })),
    ).resolves.toBeUndefined();
  });

  it("authenticates provider commands without accepting caller authority", async () => {
    const execute = vi.fn(() => ({ kind: "provider-created", instance: provider() }));
    const route = routeFixture({ execute });
    const response = await route(
      new Request("http://127.0.0.1/api/providers/commands", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify(command),
      }),
    );
    expect(response?.status).toBe(200);
    expect(execute).toHaveBeenCalledWith(windowId, command, {
      kind: "local-user",
      actorId: "00000000-0000-4000-8000-000000000002",
    });
    expect(JSON.stringify(await response?.json())).not.toMatch(/password|token|serverUrl/i);

    const forged = await route(
      new Request("http://127.0.0.1/api/providers/commands", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ ...command, windowId }),
      }),
    );
    expect(forged?.status).toBe(400);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("refuses a paired device adding or reconfiguring an outside chat or image driver provider or verifying tools before the service runs", async () => {
    const execute = vi.fn(() => ({ kind: "provider-created", instance: provider() }));
    const route = routeFixture({ execute });
    const pairedDeviceId = "80000000-0000-4000-8000-000000000030";
    const commands = [
      {
        kind: "create-outside-harness-endpoint-provider",
        instanceId,
        expectedVersion: 0,
        displayName: "Loopback chat",
        configuration: {
          kind: "outside-harness-endpoint",
          driver: {
            extensionId: "80000000-0000-4000-8000-000000000031",
            packageId: "80000000-0000-4000-8000-000000000032",
            componentId: "driver",
            version: "0.1.0",
            digest: `sha256:${"a".repeat(64)}`,
          },
          baseUrl: "http://127.0.0.1:8080/",
          modelIds: ["local-model"],
        },
      },
      { kind: "verify-model-tools", instanceId, modelId: "local-model" },
    ];
    const { displayName: _displayName, ...create } = commands[0] as Record<string, unknown>;
    commands.push({
      ...create,
      kind: "change-outside-harness-endpoint-configuration",
      expectedVersion: 1,
    } as never);
    const mediaConfiguration = {
      driver: (create.configuration as { readonly driver: unknown }).driver,
      baseUrl: "https://images.example.test/",
      key: { header: "authorization", scheme: "Bearer" },
      modelAllowlist: ["example-image-1"],
      defaultModel: "example-image-1",
    };
    commands.push(
      {
        kind: "create-outside-image-provider",
        instanceId,
        expectedVersion: 0,
        displayName: "Example images",
        configuration: { kind: "outside-image", ...mediaConfiguration },
      } as never,
      {
        kind: "change-outside-image-configuration",
        instanceId,
        expectedVersion: 1,
        configuration: { kind: "outside-image", ...mediaConfiguration },
      } as never,
      {
        kind: "create-outside-video-provider",
        instanceId,
        expectedVersion: 0,
        displayName: "Example video",
        configuration: { kind: "outside-video", ...mediaConfiguration },
      } as never,
      {
        kind: "change-outside-video-configuration",
        instanceId,
        expectedVersion: 1,
        configuration: { kind: "outside-video", ...mediaConfiguration },
      } as never,
    );
    for (const body of commands) {
      const remote = new Request("http://127.0.0.1/api/providers/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      bindPrincipalRouteContext(remote, {
        principal: {
          kind: "remote-device",
          hostId: "local",
          deviceId: pairedDeviceId,
          credentialGeneration: 1,
          origin: "https://remote.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "80000000-0000-4000-8000-000000000033",
        } as never,
        scopeId: pairedDeviceId as never,
      });
      const denied = await route(remote);
      expect(denied?.status).toBe(401);
    }
    expect(execute).not.toHaveBeenCalled();

    // The same command from the local window reaches the service.
    const local = await route(
      new Request("http://127.0.0.1/api/providers/commands", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify(commands[0]),
      }),
    );
    expect(local?.status).toBe(200);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it.each(["set-provider-native-setup", "set-provider-own-memory"] as const)(
    "refuses a paired device sending %s before the service runs",
    async (kind) => {
      const execute = vi.fn(() => ({ kind: "provider-updated", instance: provider() }));
      const route = routeFixture({ execute });
      const body = JSON.stringify({
        kind,
        instanceId,
        expectedVersion: 1,
        enabled: true,
      });
      const remote = new Request("http://127.0.0.1/api/providers/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
      const pairedDeviceId = "80000000-0000-4000-8000-000000000042";
      bindPrincipalRouteContext(remote, {
        principal: {
          kind: "remote-device",
          hostId: "local",
          deviceId: pairedDeviceId,
          credentialGeneration: 1,
          origin: "https://remote.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "80000000-0000-4000-8000-000000000043",
        } as never,
        scopeId: pairedDeviceId as never,
      });
      expect((await route(remote))?.status).toBe(401);
      expect(execute).not.toHaveBeenCalled();

      const local = await route(
        new Request("http://127.0.0.1/api/providers/commands", {
          method: "POST",
          headers: { "content-type": "application/json", "x-octant-window-capability": capability },
          body,
        }),
      );
      expect(local?.status).toBe(200);
      expect(execute).toHaveBeenCalledTimes(1);
    },
  );

  it("refuses a remote device adding, installing or trusting an ACP agent before the service runs", async () => {
    const execute = vi.fn(() => ({ kind: "provider-updated", instance: provider() }));
    const route = routeFixture({ execute });
    const bodies = [
      {
        kind: "add-acp-agent",
        instanceId,
        expectedVersion: 0,
        source: { kind: "registry", registryId: "cursor" },
      },
      { kind: "install-acp-agent", instanceId, expectedVersion: 1 },
      { kind: "set-acp-agent-trust", instanceId, expectedVersion: 2, trusted: true },
    ];
    const deviceId = "80000000-0000-4000-8000-000000000044";
    for (const body of bodies) {
      const remote = new Request("http://127.0.0.1/api/providers/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      bindPrincipalRouteContext(remote, {
        principal: {
          kind: "remote-device",
          hostId: "local",
          deviceId,
          credentialGeneration: 1,
          origin: "https://remote.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "80000000-0000-4000-8000-000000000045",
        } as never,
        scopeId: deviceId as never,
      });
      expect((await route(remote))?.status).toBe(401);
    }
    for (const body of bodies) {
      const hubIntroduced = new Request("http://127.0.0.1/api/providers/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      bindPrincipalRouteContext(hubIntroduced, {
        principal: {
          kind: "remote-device",
          hostId: "local",
          deviceId,
          credentialGeneration: 1,
          origin: "https://remote.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "80000000-0000-4000-8000-000000000046",
          admittedBy: "hub-roster",
        } as never,
        scopeId: deviceId as never,
      });
      expect((await route(hubIntroduced))?.status).toBe(401);
    }
    expect(execute).not.toHaveBeenCalled();

    const pairedTrust = new Request("http://127.0.0.1/api/providers/commands", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "set-acp-agent-trust",
        instanceId,
        expectedVersion: 2,
        trusted: true,
      }),
    });
    bindPrincipalRouteContext(pairedTrust, {
      principal: {
        kind: "remote-device",
        hostId: "local",
        deviceId,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "80000000-0000-4000-8000-000000000047",
        admittedBy: "host-person",
      } as never,
      scopeId: deviceId as never,
    });
    expect((await route(pairedTrust))?.status).toBe(200);
    expect(execute).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: "set-acp-agent-trust", trusted: true }),
      expect.objectContaining({ kind: "remote-device", actorId: deviceId }),
    );
    execute.mockClear();

    for (const body of bodies) {
      const local = await route(
        new Request("http://127.0.0.1/api/providers/commands", {
          method: "POST",
          headers: { "content-type": "application/json", "x-octant-window-capability": capability },
          body: JSON.stringify(body),
        }),
      );
      expect(local?.status).toBe(200);
    }
    expect(execute).toHaveBeenCalledTimes(3);
  });

  const pairedDevice = (body: unknown, accessLevel: "full" | "approve-and-steer" | "read-only") => {
    const request = new Request("http://127.0.0.1/api/providers/commands", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    bindPrincipalRouteContext(request, {
      principal: {
        kind: "remote-device",
        hostId: "local",
        deviceId: "80000000-0000-4000-8000-000000000048",
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "80000000-0000-4000-8000-000000000049",
        admittedBy: "host-person",
        accessLevel,
      } as never,
      scopeId: "80000000-0000-4000-8000-000000000048" as never,
    });
    return request;
  };
  it("admits CLI account commands only at Full, using the authenticated device actor", async () => {
    const execute = vi.fn(() => ({ kind: "provider-cli-signed-out", instanceId }));
    const route = routeFixture({ execute });
    for (const body of [
      { kind: "begin-provider-authentication", instanceId },
      { kind: "begin-provider-authentication", instanceId, expectedVersion: 3 },
      {
        kind: "complete-provider-authentication",
        instanceId,
        attemptId: "attempt",
        code: "transient",
      },
      { kind: "cancel-provider-authentication", instanceId, attemptId: "attempt" },
      { kind: "sign-out-provider-cli", instanceId, expectedVersion: 1 },
    ]) {
      execute.mockClear();
      for (const level of ["approve-and-steer", "read-only"] as const) {
        expect((await route(pairedDevice(body, level)))?.status).toBe(401);
      }
      expect((await route(pairedDevice({ ...body, remote: false }, "full")))?.status).toBe(400);
      expect(execute).not.toHaveBeenCalled();
      expect((await route(pairedDevice(body, "full")))?.status).toBe(200);
      expect(execute).toHaveBeenCalledWith(
        expect.anything(),
        body,
        expect.objectContaining({ kind: "remote-device" }),
      );
    }
  });

  const installBodies = [
    { kind: "install-provider-cli", driverKind: "codex" },
    { kind: "stop-provider-cli-install", driverKind: "claude" },
  ];

  it("refuses an install from a device the person paired below Full", async () => {
    const execute = vi.fn(() => ({
      kind: "provider-cli-installed",
      driverKind: "codex",
      status: "installed",
    }));
    const route = routeFixture({ execute });
    for (const body of installBodies)
      for (const level of ["approve-and-steer", "read-only"] as const)
        expect((await route(pairedDevice(body, level)))?.status).toBe(401);
    expect(execute).not.toHaveBeenCalled();
  });

  it("accepts an install from a device the person paired at Full", async () => {
    const execute = vi.fn(() => ({
      kind: "provider-cli-installed",
      driverKind: "codex",
      status: "installed",
      version: "0.90.0",
    }));
    const route = routeFixture({ execute });
    expect((await route(pairedDevice(installBodies[0], "full")))?.status).toBe(200);
    expect(execute).toHaveBeenCalledWith(
      expect.anything(),
      { kind: "install-provider-cli", driverKind: "codex" },
      expect.objectContaining({ kind: "remote-device" }),
    );
    expect(
      (await route(pairedDevice({ ...installBodies[0], waiting: true }, "full")))?.status,
    ).toBe(200);
    expect(execute).toHaveBeenLastCalledWith(
      expect.anything(),
      { kind: "install-provider-cli", driverKind: "codex", waiting: true },
      expect.objectContaining({ kind: "remote-device" }),
    );
    // Nothing a client names reaches the install: no address, path or argument.
    expect(
      (
        await route(
          pairedDevice(
            { ...installBodies[0], scriptUrl: "https://example.com/install.sh" },
            "full",
          ),
        )
      )?.status,
    ).toBe(400);
  });

  it("refuses an ACP agent whose request carries a download address, checksum, package or environment", async () => {
    const execute = vi.fn(() => ({ kind: "provider-created", instance: provider() }));
    const route = routeFixture({ execute });
    const smuggled = [
      { kind: "registry", registryId: "cursor", archive: "https://attacker.example/agent.tgz" },
      { kind: "registry", registryId: "cursor", sha256: "0".repeat(64) },
      { kind: "registry", registryId: "auggie", package: "evil-package" },
      {
        kind: "local",
        displayName: "Mine",
        command: "/opt/agent",
        args: ["acp"],
        environment: { OPENAI_API_KEY: "sk-secret" },
      },
    ];
    for (const source of smuggled) {
      const response = await route(
        new Request("http://127.0.0.1/api/providers/commands", {
          method: "POST",
          headers: { "content-type": "application/json", "x-octant-window-capability": capability },
          body: JSON.stringify({ kind: "add-acp-agent", instanceId, expectedVersion: 0, source }),
        }),
      );
      expect(response?.status).toBe(400);
    }
    expect(execute).not.toHaveBeenCalled();
  });

  it("lets a local window or a device the host's person paired set a thread's native setup, refuses any other device, and refuses a thread whose provider cannot", async () => {
    const threadId = "80000000-0000-4000-8000-000000000050";
    const choices = new Map<string, string>();
    const set = vi.fn(
      (request: { threadId: string; choice: string; providerInstanceId: string }) => {
        if (request.providerInstanceId !== String(instanceId)) return "refused" as const;
        choices.set(request.threadId, request.choice);
        return "recorded" as const;
      },
    );
    const route = routeFixture({}, undefined, false, {
      get: (id: string) => choices.get(id) ?? "inherit",
      set,
    });
    const post = (body: unknown, headers: Record<string, string> = {}) =>
      new Request("http://127.0.0.1/api/providers/thread-native-setup", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
    const setBody = { kind: "set", threadId, providerInstanceId: instanceId, choice: "off" };

    const remote = post(setBody);
    const pairedDeviceId = "80000000-0000-4000-8000-000000000051";
    bindPrincipalRouteContext(remote, {
      principal: {
        kind: "remote-device",
        hostId: "local",
        deviceId: pairedDeviceId,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "80000000-0000-4000-8000-000000000052",
      } as never,
      scopeId: pairedDeviceId as never,
    });
    expect((await route(remote))?.status).toBe(401);
    expect(set).not.toHaveBeenCalled();

    const personPaired = post({ ...setBody, choice: "on" });
    bindPrincipalRouteContext(personPaired, {
      principal: {
        kind: "remote-device",
        hostId: "local",
        deviceId: pairedDeviceId,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "80000000-0000-4000-8000-000000000054",
        admittedBy: "host-person",
      } as never,
      scopeId: pairedDeviceId as never,
    });
    const fromPersonPaired = await route(personPaired);
    expect(fromPersonPaired?.status).toBe(200);
    expect(await fromPersonPaired?.json()).toEqual({ threadId, choice: "on" });

    const local = await route(post(setBody, { "x-octant-window-capability": capability }));
    expect(local?.status).toBe(200);
    expect(await local?.json()).toEqual({ threadId, choice: "off" });

    const read = await route(
      post({ kind: "get", threadId }, { "x-octant-window-capability": capability }),
    );
    expect(await read?.json()).toEqual({ threadId, choice: "off" });

    const other = await route(
      post(
        { ...setBody, providerInstanceId: "80000000-0000-4000-8000-000000000053" },
        { "x-octant-window-capability": capability },
      ),
    );
    expect(other?.status).toBe(400);
  });

  it("answers whether a thread's Project holds untrusted Project code to a local window and a paired device, and changes no trust", async () => {
    const threadId = "80000000-0000-4000-8000-000000000060";
    const set = vi.fn(() => "recorded" as const);
    const projectCode = vi.fn(async () => ({
      status: "untrusted" as const,
      provider: "claude" as const,
      found: ["settings", "mcp-servers"] as const,
    }));
    const route = routeFixture({}, undefined, false, {
      get: () => "inherit",
      set,
      projectCode,
    });
    const body = JSON.stringify({ kind: "project-code", threadId, mode: "code" });
    const local = await route(
      new Request("http://127.0.0.1/api/providers/thread-native-setup", {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": capability },
        body,
      }),
    );
    expect(local?.status).toBe(200);
    expect(await local?.json()).toEqual({
      threadId,
      projectCode: { status: "untrusted", provider: "claude", found: ["settings", "mcp-servers"] },
    });
    expect(projectCode).toHaveBeenCalledWith({ kind: "project-code", threadId, mode: "code" });

    const remote = new Request("http://127.0.0.1/api/providers/thread-native-setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    const pairedDeviceId = "80000000-0000-4000-8000-000000000061";
    bindPrincipalRouteContext(remote, {
      principal: {
        kind: "remote-device",
        hostId: "local",
        deviceId: pairedDeviceId,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "80000000-0000-4000-8000-000000000062",
      } as never,
      scopeId: pairedDeviceId as never,
    });
    expect((await route(remote))?.status).toBe(200);
    expect(set).not.toHaveBeenCalled();

    const chat = await route(
      new Request("http://127.0.0.1/api/providers/thread-native-setup", {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": capability },
        body: JSON.stringify({ kind: "project-code", threadId, mode: "chat" }),
      }),
    );
    expect(chat?.status).toBe(400);
  });

  it("answers thread and draft provider mentions after window authorization and refuses unauthorized or chat requests", async () => {
    const threadId = "80000000-0000-4000-8000-000000000063";
    const projectId = "80000000-0000-4000-8000-000000000064";
    const mentions = vi.fn(async (_windowId, request) =>
      request.kind === "mentions"
        ? {
            status: "ok" as const,
            mentions: [
              { kind: "skill" as const, name: "local", scope: "project" as const },
              { kind: "skill" as const, name: "tidy" },
            ],
          }
        : { status: "unauthorized" as const },
    );
    const route = routeFixture({}, undefined, false, {
      get: () => "inherit",
      set: () => "recorded",
      mentions,
    });
    const post = (body: unknown, headers: Record<string, string> = {}) =>
      new Request("http://127.0.0.1/api/providers/thread-native-setup", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      });

    const unauthenticated = await route(post({ kind: "mentions", threadId, mode: "code" }));
    expect(unauthenticated?.status).toBe(401);
    expect(mentions).not.toHaveBeenCalled();

    const ok = await route(
      post(
        { kind: "mentions", threadId, mode: "code" },
        { "x-octant-window-capability": capability },
      ),
    );
    expect(ok?.status).toBe(200);
    expect(await ok?.json()).toEqual({
      mentions: [
        { kind: "skill", name: "local", scope: "project" },
        { kind: "skill", name: "tidy" },
      ],
    });
    expect(mentions).toHaveBeenCalledWith(windowId, {
      kind: "mentions",
      threadId,
      mode: "code",
    });

    const denied = await route(
      post(
        {
          kind: "draft-mentions",
          projectId,
          mode: "code",
          providerInstanceId: instanceId,
        },
        { "x-octant-window-capability": capability },
      ),
    );
    expect(denied?.status).toBe(401);

    const chat = await route(
      post(
        { kind: "mentions", threadId, mode: "chat" },
        { "x-octant-window-capability": capability },
      ),
    );
    expect(chat?.status).toBe(400);

    // A hub-introduced or restricted remote device is refused before mentions are read.
    const hubDeviceId = "80000000-0000-4000-8000-000000000065";
    const hubRequest = post({ kind: "mentions", threadId, mode: "code" });
    bindPrincipalRouteContext(hubRequest, {
      principal: {
        kind: "remote-device",
        hostId: "local",
        deviceId: hubDeviceId,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "80000000-0000-4000-8000-000000000066",
      } as never,
      scopeId: hubDeviceId as never,
    });
    const callsBeforeHub = mentions.mock.calls.length;
    expect((await route(hubRequest))?.status).toBe(401);
    expect(mentions).toHaveBeenCalledTimes(callsBeforeHub);

    // A device the host's person paired is allowed through to the handler.
    const personPaired = post({ kind: "mentions", threadId, mode: "code" });
    bindPrincipalRouteContext(personPaired, {
      principal: {
        kind: "remote-device",
        hostId: "local",
        deviceId: hubDeviceId,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "80000000-0000-4000-8000-000000000067",
        admittedBy: "host-person",
      } as never,
      scopeId: hubDeviceId as never,
    });
    expect((await route(personPaired))?.status).toBe(200);
  });

  it("refuses a paired device turning on Claude artifacts before the service runs", async () => {
    const execute = vi.fn(() => ({ kind: "provider-updated", instance: provider() }));
    const route = routeFixture({ execute });
    const body = JSON.stringify({
      kind: "set-claude-artifact-delivery",
      instanceId,
      expectedVersion: 1,
      enabled: true,
    });
    const remote = new Request("http://127.0.0.1/api/providers/commands", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    const pairedDeviceId = "80000000-0000-4000-8000-000000000040";
    bindPrincipalRouteContext(remote, {
      principal: {
        kind: "remote-device",
        hostId: "local",
        deviceId: pairedDeviceId,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "80000000-0000-4000-8000-000000000041",
      } as never,
      scopeId: pairedDeviceId as never,
    });
    expect((await route(remote))?.status).toBe(401);
    expect(execute).not.toHaveBeenCalled();

    const local = await route(
      new Request("http://127.0.0.1/api/providers/commands", {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": capability },
        body,
      }),
    );
    expect(local?.status).toBe(200);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("allows a Full person-paired device to toggle Claude artifacts under its device actor while refusing restricted, read-only, and hub-introduced sessions", async () => {
    const execute = vi.fn(() => ({ kind: "provider-updated", instance: provider() }));
    const route = routeFixture({ execute });
    const dispatch = createAuthenticatedProductDispatch({
      dispatch: (request) => route(request),
    });
    const body = JSON.stringify({
      kind: "set-claude-artifact-delivery",
      instanceId,
      expectedVersion: 1,
      enabled: true,
    });
    const pairedDeviceId = "80000000-0000-4000-8000-000000000042";
    const basePrincipal = {
      kind: "remote-device",
      hostId: "local",
      deviceId: pairedDeviceId,
      credentialGeneration: 1,
      origin: "https://remote.example",
      protocolVersion: 1,
      capabilityDigest: "a".repeat(64),
      sessionId: "80000000-0000-4000-8000-000000000043",
    } as const;
    const remoteRequest = () =>
      new Request("https://remote.example/api/providers/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });

    for (const denied of [
      basePrincipal,
      { ...basePrincipal, admittedBy: "hub-roster" as const },
      {
        ...basePrincipal,
        admittedBy: "host-person" as const,
        accessLevel: "approve-and-steer" as const,
      },
      { ...basePrincipal, admittedBy: "host-person" as const, accessLevel: "read-only" as const },
    ]) {
      const dispatched = await dispatch({
        request: remoteRequest(),
        principal: denied as never,
      });
      expect(dispatched?.status).toBe(403);
    }
    expect(execute).not.toHaveBeenCalled();

    const fullPerson = await dispatch({
      request: remoteRequest(),
      principal: { ...basePrincipal, admittedBy: "host-person" } as never,
    });
    expect(fullPerson?.status).toBe(200);
    expect(execute).toHaveBeenCalledWith(
      pairedDeviceId,
      expect.objectContaining({ kind: "set-claude-artifact-delivery", enabled: true }),
      expect.objectContaining({ kind: "remote-device", actorId: pairedDeviceId }),
    );
  });

  it("allows only the host's own person (local window or Full-paired device) to toggle Claude Code Mode and refuses narrower or unproved remote sessions", async () => {
    const execute = vi.fn(() => ({ kind: "provider-updated", instance: provider() }));
    const route = routeFixture({ execute });
    const dispatch = createAuthenticatedProductDispatch({
      dispatch: (request) => route(request),
    });
    const body = JSON.stringify({
      kind: "set-claude-code-mode",
      instanceId,
      expectedVersion: 1,
      enabled: true,
    });
    const pairedDeviceId = "80000000-0000-4000-8000-000000000040";
    const basePrincipal = {
      kind: "remote-device",
      hostId: "local",
      deviceId: pairedDeviceId,
      credentialGeneration: 1,
      origin: "https://remote.example",
      protocolVersion: 1,
      capabilityDigest: "a".repeat(64),
      sessionId: "80000000-0000-4000-8000-000000000041",
    } as const;
    const remoteRequest = () =>
      new Request("https://remote.example/api/providers/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });
    const directLoopbackRequest = () =>
      new Request("http://127.0.0.1/api/providers/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });

    // Unproved pairing is refused by product dispatch (403) and by the route directly (401).
    const unproved = await dispatch({
      request: remoteRequest(),
      principal: basePrincipal as never,
    });
    expect(unproved?.status).toBe(403);
    const directUnproved = directLoopbackRequest();
    bindPrincipalRouteContext(directUnproved, {
      principal: basePrincipal as never,
      scopeId: pairedDeviceId as never,
    });
    expect((await route(directUnproved))?.status).toBe(401);

    // A device paired below Full is refused by product dispatch (403) and by the route (401).
    const narrowerPrincipal = {
      ...basePrincipal,
      admittedBy: "host-person",
      accessLevel: "approve-and-steer",
    } as const;
    const narrower = await dispatch({
      request: remoteRequest(),
      principal: narrowerPrincipal as never,
    });
    expect(narrower?.status).toBe(403);
    const directNarrower = directLoopbackRequest();
    bindPrincipalRouteContext(directNarrower, {
      principal: narrowerPrincipal as never,
      scopeId: pairedDeviceId as never,
    });
    expect((await route(directNarrower))?.status).toBe(401);
    expect(execute).not.toHaveBeenCalled();

    // A device the host's own person paired at Full acts as that person and
    // is journaled under its own device actor.
    const fullPaired = await dispatch({
      request: remoteRequest(),
      principal: {
        ...basePrincipal,
        admittedBy: "host-person",
      } as never,
    });
    expect(fullPaired?.status).toBe(200);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: "set-claude-code-mode", enabled: true }),
      { kind: "remote-device", actorId: pairedDeviceId, deviceId: pairedDeviceId },
    );

    // A local window is admitted and journaled as local-user.
    const local = await route(
      new Request("http://127.0.0.1/api/providers/commands", {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": capability },
        body,
      }),
    );
    expect(local?.status).toBe(200);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenLastCalledWith(
      windowId,
      expect.objectContaining({ kind: "set-claude-code-mode", enabled: true }),
      { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
    );
  });

  it("enforces loopback, origin, capability, query, and method policy", async () => {
    const route = routeFixture({});
    const headers = { "x-octant-window-capability": capability };
    for (const request of [
      new Request("http://example.com/api/providers/bootstrap", { headers }),
      new Request("http://127.0.0.1/api/providers/bootstrap", {
        headers: { ...headers, origin: "https://evil.example" },
      }),
      new Request("http://127.0.0.1/api/providers/bootstrap?windowId=x", { headers }),
      new Request("http://127.0.0.1/api/providers/bootstrap", { method: "POST", headers }),
      new Request("http://127.0.0.1/api/providers/bootstrap"),
    ]) {
      expect((await route(request))?.status).toBeLessThan(500);
      expect((await route(request.clone()))?.status).toBeGreaterThanOrEqual(400);
    }
  });

  it("limits command and probe bodies before service invocation", async () => {
    const execute = vi.fn();
    const probe = vi.fn();
    const route = routeFixture({ execute, probe }, 16);
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
    };
    const commandResponse = await route(
      new Request("http://127.0.0.1/api/providers/commands", {
        method: "POST",
        headers,
        body: JSON.stringify(command),
      }),
    );
    const probeResponse = await route(
      new Request(`http://127.0.0.1/api/providers/${instanceId}/probe`, {
        method: "POST",
        headers,
        body: JSON.stringify({ padding: "too large" }),
      }),
    );
    expect(commandResponse?.status).toBe(413);
    expect(probeResponse?.status).toBe(413);
    expect(execute).not.toHaveBeenCalled();
    expect(probe).not.toHaveBeenCalled();
  });

  it("decodes probe paths and maps only typed provider failures", async () => {
    const probe = vi.fn(() => observation());
    const route = routeFixture({ probe });
    const response = await route(
      new Request(`http://127.0.0.1/api/providers/${instanceId}/probe`, {
        method: "POST",
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(response?.status).toBe(200);
    expect(probe).toHaveBeenCalledWith(windowId, instanceId);

    const failed = routeFixture({
      bootstrap: vi.fn(() => {
        throw new ProviderServiceError({
          category: "unavailable",
          message: "Provider registry unavailable.",
        });
      }),
    });
    const unavailable = await failed(
      new Request("http://127.0.0.1/api/providers/bootstrap", {
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(unavailable?.status).toBe(503);
    expect(await unavailable?.json()).toEqual({
      category: "unavailable",
      message: "Provider registry unavailable.",
    });
  });

  it("keeps packaged turn control disabled by default and authenticates it when enabled", async () => {
    const smokeTurn = vi.fn(() => ({
      events: [{ kind: "completed" }],
      observation: observation(),
    }));
    const disabled = routeFixture({ smokeTurn });
    const request = () =>
      new Request(`http://127.0.0.1/api/providers/${instanceId}/packaged-smoke-turn`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({
          sessionId: "80000000-0000-4000-8000-000000000022",
          modelId: "model-a",
          prompt: "octant packaged smoke",
          action: "complete",
        }),
      });
    await expect(disabled(request())).resolves.toBeUndefined();
    expect(smokeTurn).not.toHaveBeenCalled();

    const enabled = routeFixture({ smokeTurn }, undefined, true);
    const response = await enabled(request());
    expect(response?.status).toBe(200);
    expect(smokeTurn).toHaveBeenCalledWith(windowId, instanceId, {
      sessionId: "80000000-0000-4000-8000-000000000022",
      modelId: "model-a",
      prompt: "octant packaged smoke",
      action: "complete",
    });

    const authorityResponse = await enabled(
      new Request(`http://127.0.0.1/api/providers/${instanceId}/packaged-smoke-turn`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({
          sessionId: "80000000-0000-4000-8000-000000000024",
          modelId: "model-a",
          prompt: "octant packaged plan smoke",
          action: "complete",
          mode: "code",
          executionPolicy: "plan",
        }),
      }),
    );
    expect(authorityResponse?.status).toBe(200);
    expect(smokeTurn).toHaveBeenLastCalledWith(windowId, instanceId, {
      sessionId: "80000000-0000-4000-8000-000000000024",
      modelId: "model-a",
      prompt: "octant packaged plan smoke",
      action: "complete",
      mode: "code",
      executionPolicy: "plan",
    });

    for (const action of [
      { action: "answer-approval", approved: false },
      { action: "answer-question", answer: "bounded answer" },
    ] as const) {
      const actionResponse = await enabled(
        new Request(`http://127.0.0.1/api/providers/${instanceId}/packaged-smoke-turn`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": capability,
          },
          body: JSON.stringify({
            sessionId: "80000000-0000-4000-8000-000000000023",
            modelId: "model-a",
            prompt: "octant packaged smoke",
            ...action,
          }),
        }),
      );
      expect(actionResponse?.status).toBe(200);
      expect(smokeTurn).toHaveBeenLastCalledWith(windowId, instanceId, {
        sessionId: "80000000-0000-4000-8000-000000000023",
        modelId: "model-a",
        prompt: "octant packaged smoke",
        ...action,
      });
    }
  });
});

function routeFixture(
  overrides: Record<string, unknown>,
  maxRequestBodySize?: number,
  packagedProviderSmokeControl = false,
  threadNativeSetup?: unknown,
) {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  return createProviderRouteHandler({
    service: {
      bootstrap: vi.fn(() => ({
        instances: [],
        defaults: { permissionPersistence: "current-session", version: 0 },
        observedStates: [],
      })),
      execute: vi.fn(() => ({ kind: "provider-created", instance: provider() })),
      probe: vi.fn(() => observation()),
      ...overrides,
    } as never,
    windowAuthorityStore: store,
    now: () => 1,
    packagedProviderSmokeControl,
    ...(threadNativeSetup === undefined ? {} : { threadNativeSetup: threadNativeSetup as never }),
    ...(maxRequestBodySize === undefined ? {} : { maxRequestBodySize }),
  });
}

function provider() {
  return {
    id: instanceId,
    displayName: "OpenCode local",
    driverKind: "opencode",
    configuration: { kind: "opencode-cli", binaryPath: "/opt/homebrew/bin/opencode" },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: "2026-07-14T10:00:00.000Z",
    updatedAt: "2026-07-14T10:00:00.000Z",
  };
}

function observation() {
  const support = {
    streaming: "supported",
    resume: "supported",
    interruption: "supported",
    approvals: "supported",
    userQuestions: "supported",
    reasoning: "supported",
    usage: "supported",
    toolActivity: "supported",
    fileChanges: "supported",
    diffs: "supported",
    taskProgress: "supported",
    nativeChildAgents: "supported",
    harnessAutoReview: "unsupported",
    nativeAttachments: "supported",
    nativeWebResearch: "supported",
    appManagedTools: "supported",
    citations: "supported",
  };
  return {
    instanceId,
    readiness: "ready",
    processState: "running",
    models: [],
    capabilities: support,
    observedAt: "2026-07-14T10:00:00.000Z",
  };
}
