import { describe, expect, it, vi } from "vitest";
import {
  decodeHostBackupOutcome,
  decodeHostControlStatus,
  decodeHostDrainStatus,
  decodeHostLifecycleOutcome,
  decodeHostRestoreOutcome,
  decodeSetHostMemoryLimitsOutcome,
  type SetHostMemoryLimitsRequest,
} from "@octant/contracts/host-control";
import {
  decodeSetWebSearchSettingsOutcome,
  decodeWebSearchSettingsView,
  type SetWebSearchSettingsRequest,
} from "@octant/contracts/web-search";
import {
  decideHostMemoryLimits,
  decideWebSearchSettings,
  type PrincipalKind,
} from "@octant/domain";
import { decodeHostDataMap } from "@octant/contracts/host-data-map";
import { desktopCredentialStore } from "./hostDataMap";
import { createWindowsLogonEntryPolicy, type HostRuntimeDiagnostics } from "@octant/host-runtime";
import { createWindowsUserServiceManager } from "@octant/cli/service-manager";
import { WindowAuthorityStore } from "./windowAuthorityStore";
import { decodeUtcTimestamp, decodeWindowId } from "@octant/contracts";
import {
  createHostControlRouteHandler,
  type HostControlRouteDependencies,
} from "./hostControlRoutes";
import { HostDrain } from "./hostDrain";

const nowMs = new Date("2026-08-11T12:00:00.000Z").getTime();
const windowId = "70000000-0000-4000-8000-000000000002";
const capability = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0";
const CONTROL_SOCKET = "/private/tmp/octant-501/abc123.sock";

function makeDiagnostics(serviceMode = "web"): HostRuntimeDiagnostics {
  return {
    identity: {
      hostId: "host-under-test",
      instanceId: "instance-7",
      endpoint: CONTROL_SOCKET,
      serviceMode,
    },
    version: { server: "0.4.0", wire: "1" },
    store: { state: "current", integrity: "ok" },
    replay: { journalHead: 21, projections: 4 },
    clients: { connected: 2 },
    capabilities: ["local-loopback", "provider:ollama"],
    work: { active: 1, attentionRequired: false },
    uptimeSeconds: 120,
  };
}

function setup(overrides: Partial<HostControlRouteDependencies> = {}) {
  const windowAuthorityStore = new WindowAuthorityStore();
  windowAuthorityStore.register({ windowId: windowId as never, capability, now: nowMs });
  const requestOwnerStop = vi.fn();
  const setEnabled = vi.fn(async (enabled: boolean) => ({
    enabled,
    updatedAt: "2026-08-11T12:00:01.000Z",
  }));
  const read = vi.fn(async () => ({
    enabled: true,
    updatedAt: "2026-08-11T11:59:00.000Z",
  }));
  const backup = vi.fn((label: string) => ({
    label,
    migrationVersion: 6,
    journalHead: 21,
    byteLength: 8_192,
  }));
  const handler = createHostControlRouteHandler({
    windowAuthorityStore,
    diagnostics: () => makeDiagnostics(),
    servicePolicy: { read, setEnabled },
    requestOwnerStop,
    backup,
    now: () => nowMs,
    scheduleStop: (callback) => callback(),
    ...overrides,
  });
  return { handler, requestOwnerStop, setEnabled, read, backup };
}

function makeRequest(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    capability?: string;
    hostname?: string;
    origin?: string;
  } = {},
): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.capability !== undefined) {
    headers["x-octant-window-capability"] = options.capability;
  }
  if (options.origin !== undefined) headers.origin = options.origin;
  const host = options.hostname ?? "127.0.0.1";
  return new Request(`http://${host}:3100${path}`, {
    method: options.method ?? "POST",
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

describe("host control routes", () => {
  it("returns undefined for non-host-control paths", async () => {
    const { handler } = setup();
    expect(await handler(makeRequest("/api/hosts", { method: "GET" }))).toBeUndefined();
    expect(await handler(makeRequest("/api/other"))).toBeUndefined();
  });

  it("says when the last backup was made, and omits it while there is none", async () => {
    const status = async (overrides: Partial<HostControlRouteDependencies>) => {
      const response = await setup(overrides).handler(
        makeRequest("/api/host-control/status", { method: "GET", capability }),
      );
      return decodeHostControlStatus(await response!.json());
    };
    const lastBackup = {
      at: decodeUtcTimestamp("2026-08-10T08:00:00.000Z"),
      byteLength: 8_192,
    };

    expect((await status({ lastBackup: () => lastBackup })).lastBackup).toEqual(lastBackup);
    expect(await status({ lastBackup: () => undefined })).not.toHaveProperty("lastBackup");
  });

  it("adds the host's memory report to status when a guard is wired, and omits it otherwise", async () => {
    const memory = {
      pressure: "elevated" as const,
      processMegabytes: 2300,
      limits: { kind: "automatic" as const },
      effectiveLimits: { pressuredMegabytes: 2048, criticalMegabytes: 4096 },
      previousStop: {
        lastSeenAt: "2026-08-11T11:00:00.000Z",
        pressure: "critical" as const,
        processMegabytes: 4100,
      },
    };
    const wired = setup({ memory: () => memory });
    const withMemory = decodeHostControlStatus(
      await (await wired.handler(
        makeRequest("/api/host-control/status", { method: "GET", capability }),
      ))!.json(),
    );
    expect(withMemory.memory).toEqual(memory);

    const bare = setup();
    const withoutMemory = decodeHostControlStatus(
      await (await bare.handler(
        makeRequest("/api/host-control/status", { method: "GET", capability }),
      ))!.json(),
    );
    expect(withoutMemory.memory).toBeUndefined();
  });

  it("reports compact identity, policy, readiness, capabilities, and lifecycle to a local window", async () => {
    const { handler } = setup();
    const response = await handler(
      makeRequest("/api/host-control/status", { method: "GET", capability }),
    );
    expect(response?.status).toBe(200);
    const text = await response!.text();
    // The control-socket path never leaves the host on this wire.
    expect(text).not.toContain(CONTROL_SOCKET);
    const status = decodeHostControlStatus(JSON.parse(text));
    expect(status.identity).toEqual({
      hostId: "host-under-test",
      instanceId: "instance-7",
      serviceMode: "web",
    });
    expect(status.versions).toEqual({ server: "0.4.0", wire: "1" });
    expect(status.policy).toEqual({
      kind: "known",
      enabled: true,
      updatedAt: "2026-08-11T11:59:00.000Z",
    });
    expect(status.readiness).toEqual({
      store: { state: "current", integrity: "ok" },
      replay: { journalHead: 21, projections: 4 },
      clientsConnected: 2,
      uptimeSeconds: 120,
    });
    expect(status.capabilities).toEqual(["local-loopback", "provider:ollama"]);
    expect(status.lifecycle.stop).toEqual({ kind: "available" });
    expect(status.lifecycle.restart.kind).toBe("unavailable");
  });

  it("reports an unwired service policy store as unavailable and withholds policy mutations", async () => {
    const windowAuthorityStore = new WindowAuthorityStore();
    windowAuthorityStore.register({ windowId: windowId as never, capability, now: nowMs });
    const handler = createHostControlRouteHandler({
      windowAuthorityStore,
      diagnostics: () => makeDiagnostics(),
      now: () => nowMs,
      scheduleStop: (callback) => callback(),
    });
    const statusResponse = await handler(
      makeRequest("/api/host-control/status", { method: "GET", capability }),
    );
    const status = decodeHostControlStatus(await statusResponse!.json());
    expect(status.policy).toEqual({
      kind: "unavailable",
      reason: "The service policy store is not wired on this host.",
    });
    expect(status.lifecycle.enable).toEqual({
      kind: "unavailable",
      reason: "The service policy store is not wired on this host.",
    });
    expect(status.lifecycle.disable).toEqual({
      kind: "unavailable",
      reason: "The service policy store is not wired on this host.",
    });

    const enable = await handler(
      makeRequest("/api/host-control/lifecycle", { capability, body: { action: "enable" } }),
    );
    expect(decodeHostLifecycleOutcome(await enable!.json())).toMatchObject({
      kind: "refused",
      code: "policy-unavailable",
    });
  });

  it("reports an unavailable policy honestly and withholds policy mutations", async () => {
    const { handler } = setup({
      servicePolicy: {
        read: async () => {
          throw new Error("unsafe-file");
        },
        setEnabled: async () => {
          throw new Error("unsafe-file");
        },
      },
    });
    const response = await handler(
      makeRequest("/api/host-control/status", { method: "GET", capability }),
    );
    const status = decodeHostControlStatus(await response!.json());
    expect(status.policy.kind).toBe("unavailable");
    expect(status.lifecycle.enable.kind).toBe("unavailable");
    expect(status.lifecycle.disable.kind).toBe("unavailable");
  });

  it("keeps Settings and `octant server` on one Windows logon entry, and refuses a restart nothing would undo", async () => {
    // One fake Run key serves both the host's reader and the CLI's reg.exe calls.
    let entry = true;
    const valueLine = `\r\n    Octant    REG_SZ    "C:\\bun.exe" "server" "start"\r\n`;
    const cli = createWindowsUserServiceManager({
      systemRoot: "C:\\Windows",
      logonCommand: ["C:\\bun.exe", "C:\\octant\\bin.ts", "server", "start"],
      host: () => ({ command: "C:\\bun.exe", args: [], env: {} }),
      owner: { observe: async () => ({ status: "absent" }), requestStop: async () => false },
      logs: async () => ({ entries: [], follow: false }),
      sleep: async () => undefined,
      runner: {
        run: async (_command, args) => {
          const missing = Object.assign(new Error("value not found"), { code: 1 });
          if (args[0] === "add") entry = true;
          if (args[0] === "delete") {
            const existed = entry;
            entry = false;
            if (!existed) throw missing;
          }
          if (args[0] === "query" && !entry) throw missing;
          return { stdout: args[0] === "query" ? valueLine : "", stderr: "" };
        },
      },
    });
    const { handler, requestOwnerStop } = setup({
      diagnostics: () => makeDiagnostics("service"),
      servicePolicy: createWindowsLogonEntryPolicy({
        systemRoot: "C:\\Windows",
        query: async () => ({ status: entry ? "present" : "absent" }),
      }),
    });
    const settings = async () =>
      decodeHostControlStatus(
        await (await handler(
          makeRequest("/api/host-control/status", { method: "GET", capability }),
        ))!.json(),
      );
    const toggle = async (action: "enable" | "disable" | "restart") =>
      decodeHostLifecycleOutcome(
        await (await handler(
          makeRequest("/api/host-control/lifecycle", { capability, body: { action } }),
        ))!.json(),
      );
    const agree = async () => {
      const policy = (await settings()).policy;
      const installed = (await cli.status()).installed;
      expect(policy).toMatchObject({ kind: "known", enabled: installed });
      return installed;
    };

    expect(await agree()).toBe(true);
    // A Settings toggle changes nothing, so the two can never drift apart.
    await expect(toggle("disable")).resolves.toMatchObject({
      kind: "refused",
      code: "policy-unavailable",
      guidance: expect.stringContaining("octant server disable"),
    });
    expect(await agree()).toBe(true);
    await cli.disable();
    expect(await agree()).toBe(false);
    await expect(toggle("enable")).resolves.toMatchObject({ kind: "refused" });
    expect(await agree()).toBe(false);
    await cli.enable();
    expect(await agree()).toBe(true);

    await expect(toggle("restart")).resolves.toMatchObject({
      kind: "refused",
      code: "restart-unavailable",
      guidance: expect.stringContaining("octant server restart"),
    });
    expect(requestOwnerStop).not.toHaveBeenCalled();
  });

  it("fails closed without a window capability, off loopback, or with a query string", async () => {
    const { handler, requestOwnerStop } = setup();
    const unauthenticated = await handler(
      makeRequest("/api/host-control/status", { method: "GET" }),
    );
    expect(unauthenticated?.status).toBe(401);

    const remote = await handler(
      makeRequest("/api/host-control/lifecycle", {
        capability,
        hostname: "192.168.1.20",
        body: { action: "stop" },
      }),
    );
    expect(remote?.status).toBe(400);

    const withQuery = await handler(
      makeRequest("/api/host-control/status?verbose=1", { method: "GET", capability }),
    );
    expect(withQuery?.status).toBe(400);
    expect(requestOwnerStop).not.toHaveBeenCalled();
  });

  it("rejects a disallowed renderer origin", async () => {
    const { handler } = setup();
    const response = await handler(
      makeRequest("/api/host-control/status", {
        method: "GET",
        capability,
        origin: "https://evil.example",
      }),
    );
    expect(response?.status).toBe(400);
  });

  it("accepts an authenticated stop and requests one graceful owner drain", async () => {
    const { handler, requestOwnerStop } = setup();
    const response = await handler(
      makeRequest("/api/host-control/lifecycle", { capability, body: { action: "stop" } }),
    );
    expect(response?.status).toBe(200);
    const outcome = decodeHostLifecycleOutcome(await response!.json());
    expect(outcome).toMatchObject({ kind: "accepted", action: "stop" });
    expect(requestOwnerStop).toHaveBeenCalledTimes(1);
  });

  it("refuses restart without a service manager and never signals the owner", async () => {
    const { handler, requestOwnerStop } = setup();
    const response = await handler(
      makeRequest("/api/host-control/lifecycle", { capability, body: { action: "restart" } }),
    );
    expect(response?.status).toBe(200);
    const outcome = decodeHostLifecycleOutcome(await response!.json());
    expect(outcome).toMatchObject({ kind: "refused", code: "restart-unavailable" });
    expect(requestOwnerStop).not.toHaveBeenCalled();
  });

  it("refuses restart on a service without a restart handoff instead of stopping it", async () => {
    const { handler, requestOwnerStop } = setup({
      diagnostics: () => makeDiagnostics("service"),
    });
    const response = await handler(
      makeRequest("/api/host-control/lifecycle", { capability, body: { action: "restart" } }),
    );
    const outcome = decodeHostLifecycleOutcome(await response!.json());
    expect(outcome).toMatchObject({
      kind: "refused",
      code: "restart-unavailable",
      guidance: expect.stringContaining("octant server restart"),
    });
    expect(requestOwnerStop).not.toHaveBeenCalled();
  });

  it("persists enable and disable through the service policy store", async () => {
    const { handler, setEnabled } = setup();
    const enable = await handler(
      makeRequest("/api/host-control/lifecycle", { capability, body: { action: "enable" } }),
    );
    expect(decodeHostLifecycleOutcome(await enable!.json())).toMatchObject({
      kind: "accepted",
      action: "enable",
    });
    const disable = await handler(
      makeRequest("/api/host-control/lifecycle", { capability, body: { action: "disable" } }),
    );
    expect(decodeHostLifecycleOutcome(await disable!.json())).toMatchObject({
      kind: "accepted",
      action: "disable",
    });
    expect(setEnabled.mock.calls.map(([enabled]) => enabled)).toEqual([true, false]);
  });

  it("refuses policy mutations when the policy store fails", async () => {
    const { handler } = setup({
      servicePolicy: {
        read: async () => ({ enabled: true, updatedAt: "2026-08-11T11:59:00.000Z" }),
        setEnabled: async () => {
          throw new Error("write-failed");
        },
      },
    });
    const response = await handler(
      makeRequest("/api/host-control/lifecycle", { capability, body: { action: "disable" } }),
    );
    const outcome = decodeHostLifecycleOutcome(await response!.json());
    expect(outcome).toMatchObject({ kind: "refused", code: "policy-unavailable" });
  });

  it("rejects unknown lifecycle actions and wrong methods without effects", async () => {
    const { handler, requestOwnerStop, setEnabled } = setup();
    const unknown = await handler(
      makeRequest("/api/host-control/lifecycle", { capability, body: { action: "start" } }),
    );
    expect(unknown?.status).toBe(400);
    const wrongMethod = await handler(
      makeRequest("/api/host-control/lifecycle", { capability, method: "GET" }),
    );
    expect(wrongMethod?.status).toBe(405);
    expect(requestOwnerStop).not.toHaveBeenCalled();
    expect(setEnabled).not.toHaveBeenCalled();
  });

  it("creates a path-free verified backup receipt for a local window", async () => {
    const { handler, backup } = setup();
    const response = await handler(
      makeRequest("/api/host-control/backup", { capability, body: { label: "before-upgrade" } }),
    );
    expect(response?.status).toBe(200);
    const text = await response!.text();
    expect(text).not.toContain("/");
    const outcome = decodeHostBackupOutcome(JSON.parse(text));
    expect(outcome).toMatchObject({
      kind: "created",
      label: "before-upgrade",
      journalHead: 21,
    });
    expect(backup).toHaveBeenCalledWith("before-upgrade");
  });

  it("reports a failed backup with a typed code", async () => {
    const { handler } = setup({
      backup: () => {
        throw new Error("disk full at /var/data");
      },
    });
    const response = await handler(
      makeRequest("/api/host-control/backup", { capability, body: {} }),
    );
    expect(response?.status).toBe(503);
    const text = await response!.text();
    expect(text).not.toContain("/var/data");
    expect(decodeHostBackupOutcome(JSON.parse(text))).toEqual({
      kind: "failed",
      code: "backup-failed",
    });
  });

  it("refuses online restore with offline recovery guidance and no side effects", async () => {
    const { handler, requestOwnerStop, backup } = setup();
    const response = await handler(
      makeRequest("/api/host-control/restore", { capability, body: {} }),
    );
    expect(response?.status).toBe(200);
    const outcome = decodeHostRestoreOutcome(await response!.json());
    expect(outcome.kind).toBe("refused-online");
    expect(outcome.guidance).toContain("offline");
    expect(requestOwnerStop).not.toHaveBeenCalled();
    expect(backup).not.toHaveBeenCalled();
  });

  it("reports unavailable when the owner diagnostics are not ready", async () => {
    const { handler } = setup({ diagnostics: () => undefined });
    const response = await handler(
      makeRequest("/api/host-control/status", { method: "GET", capability }),
    );
    expect(response?.status).toBe(503);
  });

  it("fails closed for thread purge without a window capability or confirmation", async () => {
    const { handler } = setup();
    const unauthenticated = await handler(
      makeRequest("/api/host-control/thread-purge", {
        body: {
          scope: { kind: "thread", mode: "chat", threadId: "c1000000-0000-4000-8000-000000000010" },
          confirm: true,
        },
      }),
    );
    expect(unauthenticated?.status).toBe(401);

    const unconfirmed = await handler(
      makeRequest("/api/host-control/thread-purge", {
        capability,
        body: {
          scope: { kind: "thread", mode: "chat", threadId: "c1000000-0000-4000-8000-000000000010" },
          confirm: false,
        },
      }),
    );
    expect(unconfirmed?.status).toBe(400);
  });

  it("answers OPTIONS preflight for the renderer", async () => {
    const { handler } = setup();
    const response = await handler(
      makeRequest("/api/host-control/status", {
        method: "OPTIONS",
        origin: "http://127.0.0.1:5173",
      }),
    );
    expect(response?.status).toBe(204);
  });

  it("returns a populated data map to an authorized local window", async () => {
    const dataDirectory = "/Users/ada/Library/Application Support/Octant";
    const { handler } = setup({
      diagnostics: () => makeDiagnostics("desktop"),
      dataMap: {
        dataDirectory,
        platform: "darwin",
        credentialStore: desktopCredentialStore(),
        listProjects: () => [
          { id: "11111111-1111-4111-8111-111111111111", name: "Notes", type: "chat" },
          {
            id: "22222222-2222-4222-8222-222222222222",
            name: "Studio",
            type: "code",
            boundRoot: "/Users/ada/src/studio",
          },
        ],
      },
    });
    const response = await handler(
      makeRequest("/api/host-control/data-map", { method: "GET", capability }),
    );
    expect(response?.status).toBe(200);
    const report = decodeHostDataMap(await response!.json());
    expect(report.host.kind).toBe("desktop");
    expect(report.host.journal).toEqual({
      kind: "known",
      path: `${dataDirectory}/octant.sqlite3`,
    });
    expect(report.host.credentials.kind).toBe("known");
    expect(report.projects.kind).toBe("known");
    expect(JSON.stringify(report)).not.toContain(CONTROL_SOCKET);
  });

  it("reports unknown categories when the host cannot verify locations", async () => {
    const { handler } = setup({ diagnostics: () => makeDiagnostics("service") });
    const response = await handler(
      makeRequest("/api/host-control/data-map", { method: "GET", capability }),
    );
    const report = decodeHostDataMap(await response!.json());
    expect(report.host.kind).toBe("headless");
    expect(report.host.journal).toEqual({ kind: "unknown" });
    expect(report.host.credentials).toEqual({ kind: "unknown" });
    expect(report.projects).toEqual({ kind: "unknown" });
  });

  it("refuses the data map without a window capability, off loopback, or with a query string", async () => {
    const { handler } = setup();
    const unauthenticated = await handler(
      makeRequest("/api/host-control/data-map", { method: "GET" }),
    );
    expect(unauthenticated?.status).toBe(401);

    const remote = await handler(
      makeRequest("/api/host-control/data-map", {
        method: "GET",
        capability,
        hostname: "192.168.1.20",
      }),
    );
    expect(remote?.status).toBe(400);

    const withQuery = await handler(
      makeRequest("/api/host-control/data-map?verbose=1", { method: "GET", capability }),
    );
    expect(withQuery?.status).toBe(400);
  });

  it("rejects POST on the data map", async () => {
    const { handler } = setup();
    const response = await handler(
      makeRequest("/api/host-control/data-map", { capability, body: {} }),
    );
    expect(response?.status).toBe(405);
  });
});

describe("host memory limits route", () => {
  const path = "/api/host-control/memory-limits";
  const custom = { kind: "custom", pressuredGb: 3, criticalGb: 6 } as const;

  function limitsSetup() {
    const set = vi.fn((request: SetHostMemoryLimitsRequest, principalKind: PrincipalKind) => {
      const decision = decideHostMemoryLimits({ principalKind, limits: request.limits });
      return decision.kind === "allow"
        ? ({ kind: "saved", limits: decision.limits } as const)
        : ({ kind: "refused", code: decision.code, message: decision.message } as const);
    });
    return { set, ...setup({ memoryLimits: { set } }) };
  }

  it("saves limits for a local window and reports them back", async () => {
    const { handler, set } = limitsSetup();
    const response = await handler(makeRequest(path, { capability, body: { limits: custom } }));
    expect(response?.status).toBe(200);
    expect(decodeSetHostMemoryLimitsOutcome(await response?.json())).toEqual({
      kind: "saved",
      limits: custom,
    });
    expect(set).toHaveBeenCalledWith({ limits: custom }, "local-window");
  });

  it("answers invalid limits with a refusal and a plain message, not an error status", async () => {
    const { handler } = limitsSetup();
    const response = await handler(
      makeRequest(path, {
        capability,
        body: { limits: { kind: "custom", pressuredGb: 8, criticalGb: 2 } },
      }),
    );
    expect(response?.status).toBe(200);
    expect(decodeSetHostMemoryLimitsOutcome(await response?.json())).toEqual({
      kind: "refused",
      code: "critical-not-above-pressured",
      message: "The critical limit must be above the pressured limit.",
    });
  });

  it("rejects a malformed body, a wrong method, and a missing capability without effects", async () => {
    const { handler, set } = limitsSetup();
    const malformed = await handler(
      makeRequest(path, {
        capability,
        body: { limits: { kind: "custom", pressuredGb: "3", criticalGb: 6 } },
      }),
    );
    expect(malformed?.status).toBe(400);
    const wrongMethod = await handler(makeRequest(path, { method: "GET", capability }));
    expect(wrongMethod?.status).toBe(405);
    const unauthenticated = await handler(makeRequest(path, { body: { limits: custom } }));
    expect(unauthenticated?.status).toBe(401);
    expect(set).not.toHaveBeenCalled();
  });

  it("refuses a paired remote device with a 403 and leaves the limits alone", async () => {
    const { bindPrincipalRouteContext } = await import("./principalRouteContext");
    const { Schema } = await import("effect");
    const { DeviceId, StableHostId, RemoteSessionId } =
      await import("@octant/contracts/remote-access");
    const { handler } = limitsSetup();
    const request = makeRequest(path, { capability, body: { limits: custom } });
    bindPrincipalRouteContext(request, {
      principal: {
        kind: "remote-device",
        deviceId: Schema.decodeUnknownSync(DeviceId)("00000000-0000-4000-8000-00000000c001"),
        hostId: Schema.decodeUnknownSync(StableHostId)("00000000-0000-4000-8000-00000000c002"),
        credentialGeneration: 1,
        origin: "https://octant.example",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: Schema.decodeUnknownSync(RemoteSessionId)(
          "00000000-0000-4000-8000-00000000c003",
        ),
      },
      scopeId: decodeWindowId("00000000-0000-4000-8000-00000000c001"),
    });
    const response = await handler(request);
    expect(response?.status).toBe(403);
    expect(decodeSetHostMemoryLimitsOutcome(await response?.json())).toMatchObject({
      kind: "refused",
      code: "unauthorized",
    });
  });

  it("is not a product route and reports unavailable when no limits store is wired", async () => {
    const { classifyProductAction } = await import("./authenticatedProductRoutes");
    expect(
      classifyProductAction(new Request(`http://127.0.0.1:3100${path}`, { method: "POST" })),
    ).toBeUndefined();
    const { handler } = setup();
    const response = await handler(makeRequest(path, { capability, body: { limits: custom } }));
    expect(response?.status).toBe(503);
  });
});

describe("host export route", () => {
  it("is not a product route", async () => {
    const { classifyProductAction } = await import("./authenticatedProductRoutes");
    expect(
      classifyProductAction(new Request("http://127.0.0.1:3100/api/host-control/export")),
    ).toBeUndefined();
  });

  it("refuses a paired remote device", async () => {
    const { bindPrincipalRouteContext } = await import("./principalRouteContext");
    const { Schema } = await import("effect");
    const { DeviceId, StableHostId, RemoteSessionId } =
      await import("@octant/contracts/remote-access");
    const seen: { principal?: string } = {};
    const exportPages = vi.fn(async function* (input: { readonly principal: string }) {
      seen.principal = input.principal;
      yield { kind: "refused" as const, reason: "local-owner-only" as const };
    });
    const { handler } = setup({ hostExport: { exportPages } });
    const request = makeRequest("/api/host-control/export", { method: "GET", capability });
    bindPrincipalRouteContext(request, {
      principal: {
        kind: "remote-device",
        deviceId: Schema.decodeUnknownSync(DeviceId)("00000000-0000-4000-8000-00000000c001"),
        hostId: Schema.decodeUnknownSync(StableHostId)("00000000-0000-4000-8000-00000000c002"),
        credentialGeneration: 1,
        origin: "https://octant.example",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: Schema.decodeUnknownSync(RemoteSessionId)(
          "00000000-0000-4000-8000-00000000c003",
        ),
      },
      scopeId: decodeWindowId("00000000-0000-4000-8000-00000000c001"),
    });
    const response = await handler(request);
    expect(response?.status).toBe(403);
    const body = await response?.json();
    expect(body).toEqual({ kind: "refused", reason: "local-owner-only" });
    expect(exportPages).toHaveBeenCalled();
    expect(seen.principal).toBe("remote-device");
  });
});

describe("host control from a paired device", () => {
  const deviceId = "00000000-0000-4000-8000-00000000c101";
  const actor = { kind: "remote-device", actorId: deviceId, deviceId };
  const custom = { kind: "custom", pressuredGb: 3, criticalGb: 6 } as const;
  const purgeBody = {
    scope: { kind: "thread", mode: "chat", threadId: "c1000000-0000-4000-8000-000000000010" },
    confirm: true,
  };

  /** The request as the product dispatch hands it on: loopback-shaped, with the device bound. */
  async function fromDevice(
    path: string,
    admittedBy: "host-person" | "hub-roster" | undefined,
    options: { method?: string; body?: unknown } = {},
  ): Promise<Request> {
    const { bindPrincipalRouteContext } = await import("./principalRouteContext");
    const { createRemoteDevicePrincipal } = await import("./clientPrincipal");
    const request = makeRequest(path, { ...options, origin: "http://127.0.0.1" });
    bindPrincipalRouteContext(request, {
      principal: createRemoteDevicePrincipal({
        hostId: "00000000-0000-4000-8000-00000000c102" as never,
        deviceId: deviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.example",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-00000000c103" as never,
        ...(admittedBy === undefined ? {} : { admittedBy }),
      }),
      scopeId: decodeWindowId(deviceId),
    });
    return request;
  }

  it("hands a supervised restart only to the service for a directly paired person", async () => {
    const path = "/api/host-control/lifecycle";
    const body = { action: "restart", requireSupervisedRestart: true };
    const requestOwnerRestart = vi.fn();
    const { handler, requestOwnerStop } = setup({
      diagnostics: () => makeDiagnostics("service"),
      requestOwnerRestart,
    });
    for (const admission of ["hub-roster", undefined] as const) {
      const denied = await handler(await fromDevice(path, admission, { body }));
      expect(denied?.status).toBe(403);
    }
    expect(requestOwnerRestart).not.toHaveBeenCalled();
    const accepted = await handler(await fromDevice(path, "host-person", { body }));
    expect(decodeHostLifecycleOutcome(await accepted?.json())).toMatchObject({
      kind: "accepted",
      action: "restart",
    });
    expect(requestOwnerRestart).toHaveBeenCalledOnce();
    expect(requestOwnerStop).not.toHaveBeenCalled();
  });

  function deviceSetup() {
    const set = vi.fn(() => ({ kind: "saved", limits: custom }) as const);
    const setWindow = vi.fn(() => ({ windows: [] }));
    const purge = vi.fn(async () => ({ purged: [] }));
    const readState = vi.fn(() => ({ windows: [] }));
    return {
      set,
      setWindow,
      purge,
      ...setup({
        memoryLimits: { set },
        threadRetention: { setWindow, purge, readState } as never,
      }),
    };
  }

  it("lets a device the host's own person paired read status, set memory limits and retention, purge, back up and stop, with its changes journaled as that device", async () => {
    const { handler, set, setWindow, purge, backup, requestOwnerStop } = deviceSetup();
    const person = "host-person" as const;

    const status = await handler(
      await fromDevice("/api/host-control/status", person, { method: "GET" }),
    );
    expect(status?.status).toBe(200);

    const limits = await handler(
      await fromDevice("/api/host-control/memory-limits", person, { body: { limits: custom } }),
    );
    expect(limits?.status).toBe(200);
    expect(set).toHaveBeenCalledWith({ limits: custom }, "person-paired-device", actor);

    const retention = { scope: { kind: "host" }, window: { kind: "duration-days", days: 30 } };
    const saved = await handler(
      await fromDevice("/api/host-control/thread-retention", person, { body: retention }),
    );
    expect(saved?.status).toBe(200);
    expect(setWindow).toHaveBeenCalledWith(
      expect.objectContaining({ scope: { kind: "host" } }),
      "person-paired-device",
      actor,
    );

    const purged = await handler(
      await fromDevice("/api/host-control/thread-purge", person, { body: purgeBody }),
    );
    expect(purged?.status).toBe(200);
    expect(purge).toHaveBeenCalledWith(
      expect.objectContaining({ confirm: true }),
      "person-paired-device",
      actor,
    );

    const backedUp = await handler(
      await fromDevice("/api/host-control/backup", person, { body: {} }),
    );
    expect(backedUp?.status).toBe(200);
    expect(backup).toHaveBeenCalledOnce();

    const stopped = await handler(
      await fromDevice("/api/host-control/lifecycle", person, { body: { action: "stop" } }),
    );
    expect(decodeHostLifecycleOutcome(await stopped?.json())).toMatchObject({ kind: "accepted" });
    expect(requestOwnerStop).toHaveBeenCalledOnce();
  });

  it("drains only for the host's person: a window drains, reads and lifts, and a hub-introduced device changes nothing", async () => {
    const drain = new HostDrain({ now: () => nowMs });
    const { handler } = setup({ drain });
    const path = "/api/host-control/drain";
    drain.turnStarted({ mode: "work", threadId: "w1" });

    const introduced = await handler(
      await fromDevice(path, "hub-roster", { body: { action: "drain", minutes: 10 } }),
    );
    expect(introduced?.status).toBe(403);
    const withoutCapability = await handler(
      makeRequest(path, { body: { action: "drain", minutes: 10 } }),
    );
    expect(withoutCapability?.status).toBe(401);
    const tooLong = await handler(
      makeRequest(path, { capability, body: { action: "drain", minutes: 61 } }),
    );
    expect(tooLong?.status).toBe(400);
    expect(drain.refusal()).toBeUndefined();

    const entered = await handler(
      makeRequest(path, { capability, body: { action: "drain", minutes: 10 } }),
    );
    expect(decodeHostDrainStatus(await entered?.json())).toEqual({
      state: "draining",
      running: 1,
    });
    drain.turnEnded({ mode: "work", threadId: "w1" });
    const read = await handler(makeRequest(path, { capability, body: { action: "read" } }));
    expect(decodeHostDrainStatus(await read?.json())).toEqual({ state: "drained" });
    const lifted = await handler(makeRequest(path, { capability, body: { action: "lift" } }));
    expect(decodeHostDrainStatus(await lifted?.json())).toEqual({ state: "not-draining" });
    expect(drain.refusal()).toBeUndefined();
  });

  it("refuses a hub-introduced device and an unproved pairing every read and change, with no effect", async () => {
    const { handler, setWindow, purge, backup, requestOwnerStop, setEnabled } = deviceSetup();
    for (const admittedBy of ["hub-roster", undefined] as const) {
      for (const [path, options] of [
        ["/api/host-control/status", { method: "GET" }],
        ["/api/host-control/data-map", { method: "GET" }],
        ["/api/host-control/thread-retention", { method: "GET" }],
        ["/api/host-control/backup", { body: {} }],
        ["/api/host-control/lifecycle", { body: { action: "stop" } }],
        ["/api/host-control/lifecycle", { body: { action: "disable" } }],
        ["/api/host-control/restore", { body: {} }],
      ] as const) {
        const refused = await handler(await fromDevice(path, admittedBy, options));
        expect(refused?.status).toBe(403);
      }
    }
    expect(backup).not.toHaveBeenCalled();
    expect(requestOwnerStop).not.toHaveBeenCalled();
    expect(setEnabled).not.toHaveBeenCalled();
    // Retention and purge are judged by their service, which refuses by the
    // same catalogue; the route names the device's real standing to it.
    await handler(
      await fromDevice("/api/host-control/thread-purge", "hub-roster", { body: purgeBody }),
    );
    expect(purge).toHaveBeenCalledWith(expect.anything(), "remote-device", actor);
    expect(setWindow).not.toHaveBeenCalled();
  });
});

describe("a purge a step stopped", () => {
  const purgeBody = {
    scope: { kind: "thread", mode: "chat", threadId: "c1000000-0000-4000-8000-000000000010" },
    confirm: true,
  };
  const stopped =
    "Octant cannot read its delegation state at /Users/ada/Octant/hub/delegations.json, so it left the file as it is. Repair or restore that file, or move it aside to forget the remote helpers it records, then try again.";

  it("tells the local person what stopped it, naming the file, and tells a paired device where to look without the path", async () => {
    const purge = vi.fn(async () => {
      throw new Error(stopped);
    });
    const { handler } = setup({
      threadRetention: { purge, setWindow: vi.fn(), readState: vi.fn() } as never,
    });
    const local = await handler(
      makeRequest("/api/host-control/thread-purge", { capability, body: purgeBody }),
    );
    expect(local?.status).toBe(500);
    expect(await local?.json()).toEqual({ error: stopped });

    const { bindPrincipalRouteContext } = await import("./principalRouteContext");
    const { createRemoteDevicePrincipal } = await import("./clientPrincipal");
    const deviceId = "00000000-0000-4000-8000-00000000c101";
    const fromDevice = makeRequest("/api/host-control/thread-purge", {
      body: purgeBody,
      origin: "http://127.0.0.1",
    });
    bindPrincipalRouteContext(fromDevice, {
      principal: createRemoteDevicePrincipal({
        hostId: "00000000-0000-4000-8000-00000000c102" as never,
        deviceId: deviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.example",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-00000000c103" as never,
        admittedBy: "host-person",
      }),
      scopeId: decodeWindowId(deviceId),
    });
    const device = await handler(fromDevice);
    expect(device?.status).toBe(500);
    const said = ((await device?.json()) as { error: string }).error;
    expect(said).toMatch(/Run it again on that computer to see why/);
    expect(said).not.toContain("/Users/ada");
  });
});

describe("web search settings route", () => {
  const path = "/api/host-control/web-search";
  const settings = {
    policy: "zdr-only",
    backends: [
      {
        id: "00000000-0000-4000-8000-0000000000b1",
        kind: "searxng",
        address: "https://search.example/",
        enabled: true,
        statesZdr: true,
        statesEuProcessing: false,
      },
    ],
  } as const;

  function webSearchSetup() {
    const view = vi.fn(() => ({
      settings,
      source: "saved" as const,
      states: [{ id: settings.backends[0].id, state: { kind: "ready" as const } }],
    }));
    const set = vi.fn((request: SetWebSearchSettingsRequest, principalKind: PrincipalKind) => {
      const decision = decideWebSearchSettings({ principalKind, settings: request.settings });
      return decision.kind === "allow"
        ? ({ kind: "saved", view: view() } as const)
        : ({ kind: "refused", code: decision.code, message: decision.message } as const);
    });
    const setKey = vi.fn(async () => ({ kind: "saved" as const, view: view() }));
    return { view, set, setKey, ...setup({ webSearch: { view, set, setKey } as never }) };
  }

  async function asDevice(request: Request, admittedBy: "host-person" | "hub-roster") {
    const { bindPrincipalRouteContext } = await import("./principalRouteContext");
    const { createRemoteDevicePrincipal } = await import("./clientPrincipal");
    const deviceId = "00000000-0000-4000-8000-00000000c201";
    bindPrincipalRouteContext(request, {
      principal: createRemoteDevicePrincipal({
        hostId: "00000000-0000-4000-8000-00000000c202" as never,
        deviceId: deviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.example",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-00000000c203" as never,
        admittedBy,
      }),
      scopeId: decodeWindowId(deviceId),
    });
    return request;
  }

  it("reads and saves the backend list for a local window", async () => {
    const { handler, set } = webSearchSetup();
    const read = await handler(makeRequest(path, { method: "GET", capability }));
    expect(read?.status).toBe(200);
    expect(decodeWebSearchSettingsView(await read?.json()).settings).toEqual(settings);

    const saved = await handler(makeRequest(path, { capability, body: { settings } }));
    expect(saved?.status).toBe(200);
    expect(decodeSetWebSearchSettingsOutcome(await saved?.json())).toMatchObject({
      kind: "saved",
    });
    expect(set).toHaveBeenCalledWith({ settings }, "local-window");
  });

  it("refuses a missing capability and a malformed body without saving anything", async () => {
    const { handler, set, view } = webSearchSetup();
    expect((await handler(makeRequest(path, { method: "GET" })))?.status).toBe(401);
    expect((await handler(makeRequest(path, { body: { settings } })))?.status).toBe(401);
    const malformed = await handler(
      makeRequest(path, { capability, body: { settings: { ...settings, policy: "anything" } } }),
    );
    expect(malformed?.status).toBe(400);
    const keyInSettings = await handler(
      makeRequest(path, {
        capability,
        body: { settings: { ...settings, backends: [{ ...settings.backends[0], key: "k" }] } },
      }),
    );
    expect(keyInSettings?.status).toBe(400);
    expect(set).not.toHaveBeenCalled();
    expect(view).not.toHaveBeenCalled();
  });

  it("lets a device the host's own person paired read and change where queries go", async () => {
    const { handler, set } = webSearchSetup();
    const read = await handler(
      await asDevice(
        makeRequest(path, { method: "GET", origin: "http://127.0.0.1" }),
        "host-person",
      ),
    );
    expect(read?.status).toBe(200);
    const saved = await handler(
      await asDevice(
        makeRequest(path, { body: { settings }, origin: "http://127.0.0.1" }),
        "host-person",
      ),
    );
    expect(saved?.status).toBe(200);
    expect(set).toHaveBeenCalledWith({ settings }, "person-paired-device", expect.anything());
  });

  it("refuses a device another person introduced both the list and any change to it", async () => {
    const { handler, view } = webSearchSetup();
    const read = await handler(
      await asDevice(
        makeRequest(path, { method: "GET", origin: "http://127.0.0.1" }),
        "hub-roster",
      ),
    );
    expect(read?.status).toBe(403);
    expect(view).not.toHaveBeenCalled();
    const change = await handler(
      await asDevice(
        makeRequest(path, { body: { settings }, origin: "http://127.0.0.1" }),
        "hub-roster",
      ),
    );
    expect(change?.status).toBe(403);
    expect(decodeSetWebSearchSettingsOutcome(await change?.json())).toMatchObject({
      kind: "refused",
      code: "unauthorized",
    });
  });
});

describe("web search key route", () => {
  const path = "/api/host-control/web-search/key";
  const entryId = "00000000-0000-4000-8000-0000000000b1";

  function keySetup() {
    const view = {
      settings: { policy: "any" as const, backends: [] },
      source: "saved" as const,
      states: [],
    };
    const setKey = vi.fn(async (_request: unknown, principalKind: PrincipalKind) =>
      principalKind === "remote-device"
        ? ({ kind: "refused", code: "unauthorized", message: "No." } as const)
        : ({ kind: "saved", view } as const),
    );
    return {
      setKey,
      ...setup({ webSearch: { view: async () => view, set: vi.fn(), setKey } as never }),
    };
  }

  it("hands a key to the store for a local window and never answers with it", async () => {
    const { handler, setKey } = keySetup();
    const response = await handler(
      makeRequest(path, { capability, body: { entryId, key: "search-secret" } }),
    );
    expect(response?.status).toBe(200);
    expect(await response?.text()).not.toContain("search-secret");
    expect(setKey).toHaveBeenCalledWith({ entryId, key: "search-secret" }, "local-window");
  });

  it("refuses a missing capability, a malformed body, and a GET without touching the store", async () => {
    const { handler, setKey } = keySetup();
    expect((await handler(makeRequest(path, { body: { entryId, key: "k" } })))?.status).toBe(401);
    expect(
      (await handler(makeRequest(path, { capability, body: { entryId: "nope", key: "k" } })))
        ?.status,
    ).toBe(400);
    expect((await handler(makeRequest(path, { method: "GET", capability })))?.status).toBe(405);
    expect(setKey).not.toHaveBeenCalled();
  });

  it("answers a refusal for a device another person introduced with 403", async () => {
    const { bindPrincipalRouteContext } = await import("./principalRouteContext");
    const { createRemoteDevicePrincipal } = await import("./clientPrincipal");
    const { handler } = keySetup();
    const request = makeRequest(path, { body: { entryId, key: "k" }, origin: "http://127.0.0.1" });
    bindPrincipalRouteContext(request, {
      principal: createRemoteDevicePrincipal({
        hostId: "00000000-0000-4000-8000-00000000c302" as never,
        deviceId: "00000000-0000-4000-8000-00000000c301" as never,
        credentialGeneration: 1,
        origin: "https://octant.example",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-00000000c303" as never,
        admittedBy: "hub-roster",
      }),
      scopeId: decodeWindowId("00000000-0000-4000-8000-00000000c301"),
    });
    expect((await handler(request))?.status).toBe(403);
  });
});
