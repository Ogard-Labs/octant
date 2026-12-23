import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  encodeOwnerReceipt,
  HostRuntimeOwnershipError,
  type HostRuntimeOwnerReceipt,
  type WindowsHostProfileNative,
} from "@octant/host-runtime";
import { HeadlessInstallError } from "./artifactInstall";
import { runServerLifecycleCommand } from "./serverLifecycle";
import type { UserServiceManager, UserServiceStatus } from "./serviceManager";
import {
  createWindowsHeadlessUpgradePorts,
  createWindowsHostOwnerPort,
  defaultWindowsHeadlessInstallRootFromProfile,
  openWindowsCliHost,
  openWindowsUpdateSession,
  runWindowsMaintenanceHold,
  runWindowsWebCommand,
  spawnWindowsMaintenanceHoldProcess,
  windowsLogonEntryPolicy,
  windowsNativeHostOwnerPath,
  type WindowsCliHost,
} from "./windowsHost";

const profileId = "11111111-1111-4111-8111-111111111111";
const root = "C:\\Users\\fixture\\AppData\\Local\\Octant\\hosts\\octant";

function native(lookup: unknown = { status: "missing" }): WindowsHostProfileNative {
  return {
    apiVersion: 1,
    frameBytes: 16384,
    openProfile: () => ({
      status: "ready",
      profile: "octant",
      profileId,
      rootDirectory: root,
      dataDirectory: win32.join(root, "data"),
      configDirectory: win32.join(root, "config"),
      stateDirectory: win32.join(root, "state"),
      logsDirectory: win32.join(root, "logs"),
    }),
    prepare: () => ({ status: "refused" }),
    claim: () => ({ status: "refused" }),
    poll: () => ({ status: "idle" }),
    reply: () => ({ status: "refused" }),
    close: () => ({ status: "closed" }),
    lookup: () => lookup,
    beginRequest: () => ({ status: "refused" }),
    pollRequest: () => ({ status: "refused" }),
    closeRequest: () => ({ status: "closed" }),
  };
}

const paths = {
  platform: "win32",
  profile: "octant",
  profileId,
  rootDirectory: root,
  dataDirectory: win32.join(root, "data"),
  configDirectory: win32.join(root, "config"),
  stateDirectory: win32.join(root, "state"),
  logsDirectory: win32.join(root, "logs"),
} as const;

describe("the CLI's Windows host", () => {
  it("loads the same native binding as the server it starts, from source or a staged layout", () => {
    for (const app of ["C:\\Users\\Ada\\src", "C:\\Program Files\\Octant\\resources"]) {
      const checkout = app.endsWith("resources")
        ? win32.join(app, "app")
        : win32.join(app, "octant");
      const cli = windowsNativeHostOwnerPath(win32.join(checkout, "packages", "cli", "src"));
      const server = windowsNativeHostOwnerPath(win32.join(checkout, "apps", "server", "src"));
      expect(cli).toBe(server);
      expect(cli).toBe(win32.join(app, "native", "octant-windows-host-owner.node"));
    }
  });

  it("refuses data and log folder overrides instead of choosing another store", () => {
    for (const env of [{ OCTANT_DATA_DIR: "C:\\elsewhere" }, { OCTANT_LOGS_DIR: "C:\\logs" }]) {
      const opened = openWindowsCliHost({ env, native: native() });
      expect(opened).toMatchObject({ status: "refused" });
      expect(opened.status === "refused" && opened.message).toContain("not supported on Windows");
    }
  });

  it("refuses a native profile outside Octant's hosts folder", () => {
    const binding = native();
    const opened = openWindowsCliHost({
      env: {},
      native: {
        ...binding,
        openProfile: () => ({
          ...(binding.openProfile("octant") as Record<string, unknown>),
          rootDirectory: "C:\\Users\\fixture\\AppData\\Local\\Other\\octant",
        }),
      },
    });
    expect(opened).toMatchObject({ status: "refused" });
    expect(opened.status === "refused" && opened.message).toContain(
      "could not open its private Windows profile",
    );
  });

  it("refuses when the native binding is not installed beside the command", () => {
    // Off Windows the loader never admits a binding, as on a Windows install without one.
    expect(openWindowsCliHost({ env: {} })).toMatchObject({ status: "refused" });
  });

  it("observes no host when the native lookup proves the owner is gone", async () => {
    for (const status of ["missing", "dead"]) {
      const owner = createWindowsHostOwnerPort({ native: native({ status }), paths });
      await expect(owner.observe()).resolves.toEqual({ status: "absent" });
      await expect(owner.requestStop()).resolves.toBe(false);
    }
  });

  it("never treats an unreadable owner record as a host it may stop", async () => {
    const owner = createWindowsHostOwnerPort({ native: native({ status: "corrupt" }), paths });
    await expect(owner.observe()).resolves.toEqual({ status: "unanswered" });
  });
});

describe("automatic startup on Windows", () => {
  function logonEntry() {
    let installed = false;
    const status = async (): Promise<UserServiceStatus> => ({
      kind: "run-key",
      installed,
      enabled: installed,
      active: false,
      session: "active",
      lingering: "unknown",
    });
    const manager: UserServiceManager = {
      kind: "run-key",
      install: async () => void (installed = true),
      uninstall: async () => void (installed = false),
      start: async () => undefined,
      stop: async () => undefined,
      enable: async () => void (installed = true),
      disable: async () => void (installed = false),
      status,
      logs: async () => ({ entries: [], follow: false }),
    };
    return { manager, installed: () => installed };
  }
  const noOwner = { request: async () => undefined, proveNoOwner: async () => true };

  it("follows the logon entry, so disable and enable never need the owner's policy record", async () => {
    const entry = logonEntry();
    const run = (action: "status" | "enable" | "disable") =>
      runServerLifecycleCommand({
        action,
        serviceManager: entry.manager,
        policyStore: windowsLogonEntryPolicy(entry.manager),
        control: noOwner,
        sleep: async () => undefined,
      });

    await expect(run("status")).resolves.toMatchObject({ state: "disabled" });
    await expect(run("enable")).resolves.toMatchObject({ policy: { enabled: true } });
    expect(entry.installed()).toBe(true);
    await expect(run("disable")).resolves.toMatchObject({ state: "disabled" });
    expect(entry.installed()).toBe(false);
    await expect(run("status")).resolves.toMatchObject({ policy: { enabled: false } });
  });

  it("reports a start as enabled once it has written the logon entry", async () => {
    const entry = logonEntry();
    vi.useFakeTimers({ toFake: ["performance"] });
    try {
      const report = await runServerLifecycleCommand({
        action: "start",
        serviceManager: entry.manager,
        policyStore: windowsLogonEntryPolicy(entry.manager),
        control: noOwner,
        sleep: async (ms) => {
          vi.advanceTimersByTime(ms);
        },
      });
      expect(report.policy.enabled).toBe(true);
      expect(report.state).toBe("stopped");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("opening the web client on Windows", () => {
  function attachedWindowsHost(): Pick<WindowsCliHost, "native" | "paths"> & {
    readonly startup: Pick<WindowsCliHost["startup"], "readHostInfo" | "readBridgeSecret">;
  } {
    const endpoint = `\\\\.\\pipe\\Octant-host-${"a".repeat(64)}`;
    const secretBytes = Buffer.alloc(32, 7);
    const secret = secretBytes.toString("base64url");
    const receipt: HostRuntimeOwnerReceipt = {
      schemaVersion: 1,
      hostId: profileId,
      instanceId: "22222222-2222-4222-8222-222222222222",
      endpoint,
      pid: 4242,
      processStart: "win32:0123456789abcdef",
      serverVersion: "1.0.0",
      wireVersion: "1",
      serviceMode: "service",
      nonceDigest: createHash("sha256").update(secret).digest("hex"),
      createdAt: "2026-08-09T10:00:00.000Z",
    };
    const lookupRecord = {
      status: "existing",
      endpoint,
      pid: receipt.pid,
      processStart: receipt.processStart,
      receipt: Buffer.from(encodeOwnerReceipt(receipt), "utf8"),
      secret: secretBytes,
    };
    const hostNative: WindowsHostProfileNative = {
      ...native(lookupRecord),
      beginRequest: () => ({ status: "pending", id: 1 }),
      pollRequest: () => ({
        status: "response",
        bytes: Buffer.from(JSON.stringify({ ok: true, owner: receipt }), "utf8"),
      }),
    };
    return {
      native: hostNative,
      paths,
      startup: {
        readHostInfo: async () => ({
          schemaVersion: 1,
          hostId: profileId,
          instanceId: receipt.instanceId,
          url: "http://127.0.0.1:13773/",
          controlEndpoint: endpoint,
          serviceMode: "service",
          serverVersion: "1.0.0",
          wireVersion: "1",
          updatedAt: "2026-08-09T10:00:00.000Z",
        }),
        readBridgeSecret: async () => "windows-bridge-secret",
      },
    };
  }

  it("registers an update session against the owner authenticated by the native Windows pipe", async () => {
    const host = attachedWindowsHost();
    const request = vi.fn(async (input: string | Request | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.origin).toBe("http://127.0.0.1:13773");
      if (url.pathname === "/api/desktop/window-authorities")
        return new Response(null, { status: 204 });
      expect(new Headers(init?.headers).has("x-octant-window-capability")).toBe(true);
      return Response.json({ ok: true });
    });
    const call = Object.assign(request, { preconnect: globalThis.fetch.preconnect });
    const session = await openWindowsUpdateSession(host, call);
    if (session.kind !== "opened") throw new Error("No Windows session");
    await expect(
      session.send({
        path: "/api/host-control/update",
        method: "POST",
        body: { action: "inspect" },
      }),
    ).resolves.toEqual({ status: 200, body: { ok: true } });
    await session.close();
    expect(request.mock.calls.map(([, init]) => init?.method)).toEqual(["POST", "POST", "DELETE"]);
    request.mockClear();
    const receipt = await host.startup.readHostInfo();
    if (!receipt) throw new Error("Missing fixture receipt");
    const changed = {
      ...host,
      startup: {
        ...host.startup,
        readHostInfo: async () => ({ ...receipt, instanceId: profileId }),
      },
    };
    expect(await openWindowsUpdateSession(changed, call)).toMatchObject({ kind: "refuses" });
    expect(request).not.toHaveBeenCalled();
    expect(await openWindowsUpdateSession({ ...host, native: native() }, call)).toMatchObject({
      kind: "refuses",
      missingEndpoint: true,
    });
    expect(request).not.toHaveBeenCalled();
  });

  it("prints only the manual launch URL and not an opened confirmation when the browser opener fails", async () => {
    const chunks: string[] = [];
    const stderrChunks: string[] = [];
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ launchToken: "win-launch-token" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
    );

    const outcome = await runWindowsWebCommand({
      host: attachedWindowsHost(),
      noOpen: false,
      openBrowser: async () => {
        throw new Error("rundll32 exited with code 1");
      },
      stdout: { write: (chunk) => void chunks.push(chunk) },
      stderr: { write: (chunk) => void stderrChunks.push(chunk) },
      fetch,
    });

    expect(outcome.kind).toBe("opened");
    expect(stderrChunks.join("")).toBe("");
    const output = chunks.join("");
    expect(output).toContain("Open this URL manually:");
    expect(output).toContain("#launchToken=win-launch-token");
    expect(output).not.toContain("Octant web client opened at");
  });

  it("prints the opened confirmation when the browser opener succeeds", async () => {
    const chunks: string[] = [];
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ launchToken: "win-launch-token" }), {
          status: 201,
          headers: { "content-type": "application/json" },
        }),
    );

    const outcome = await runWindowsWebCommand({
      host: attachedWindowsHost(),
      noOpen: false,
      openBrowser: async () => undefined,
      stdout: { write: (chunk) => void chunks.push(chunk) },
      stderr: { write: () => undefined },
      fetch,
    });

    expect(outcome.kind).toBe("opened");
    expect(chunks.join("")).toContain("Octant web client opened at http://127.0.0.1:13773/");
  });
});

describe("Windows headless install root and upgrade ports", () => {
  it("derives the headless install root from LOCALAPPDATA or the native profile ancestor", () => {
    expect(
      defaultWindowsHeadlessInstallRootFromProfile(paths, {
        LOCALAPPDATA: "C:\\Users\\fixture\\AppData\\Local",
      }),
    ).toBe("C:\\Users\\fixture\\AppData\\Local\\Octant\\headless\\install");
    expect(defaultWindowsHeadlessInstallRootFromProfile(paths, {})).toBe(
      "C:\\Users\\fixture\\AppData\\Local\\Octant\\headless\\install",
    );
  });

  it("holds native maintenance ownership in the helper process until stdin closes and then releases it", async () => {
    let closedHandle = false;
    let claimedReceipt: { readonly serviceMode?: unknown } | undefined;
    const binding: WindowsHostProfileNative = {
      ...native({ status: "missing" }),
      prepare: () => ({
        status: "prepared",
        pid: 4242,
        processStart: "win32:0000000100000002",
        endpoint: `\\\\.\\pipe\\Octant-host-${"a".repeat(64)}`,
      }),
      claim: (raw) => {
        claimedReceipt = JSON.parse(raw.toString("utf8")) as { readonly serviceMode?: unknown };
        return { status: "owned" };
      },
      close: () => {
        closedHandle = true;
        return { status: "closed" };
      },
    };
    const stdin = new PassThrough();
    const chunks: string[] = [];
    const run = runWindowsMaintenanceHold({
      env: {},
      stdin,
      stdout: { write: (chunk) => void chunks.push(chunk) },
      host: { status: "ready", native: binding },
    });

    await vi.waitFor(() => {
      expect(chunks.join("")).toBe('{"status":"owned"}\n');
    });
    expect(claimedReceipt?.serviceMode).toBe("maintenance");
    expect(closedHandle).toBe(false);

    stdin.end();
    await expect(run).resolves.toBe(0);
    expect(closedHandle).toBe(true);
  });

  it("distinguishes transient draining-owner unavailability from permanent profile refusals in the helper", async () => {
    const host = { status: "ready" as const, native: native() };

    const unavailableChunks: string[] = [];
    await expect(
      runWindowsMaintenanceHold({
        env: {},
        stdin: new PassThrough(),
        stdout: { write: (chunk) => void unavailableChunks.push(chunk) },
        host,
        acquireOwner: async () => ({ status: "refused", reason: "owner-unavailable" }),
      }),
    ).resolves.toBe(1);
    expect(unavailableChunks.join("")).toBe('{"status":"owner-unavailable"}\n');

    const refusedChunks: string[] = [];
    await expect(
      runWindowsMaintenanceHold({
        env: {},
        stdin: new PassThrough(),
        stdout: { write: (chunk) => void refusedChunks.push(chunk) },
        host: { status: "refused", message: "elevated prompt" },
      }),
    ).resolves.toBe(1);
    expect(refusedChunks.join("")).toBe('{"status":"refused"}\n');
  });

  it("waits for the maintenance helper OS process to exit before resolving release", async () => {
    const sandbox = await mkdtemp(join(tmpdir(), "octant-win-maint-"));
    const markerPath = join(sandbox, "exited.txt");
    try {
      const childScript = [
        'const fs = require("node:fs");',
        'process.stdout.write(JSON.stringify({ status: "owned" }) + "\\n");',
        "process.stdin.resume();",
        'process.stdin.once("end", () => {',
        "  setTimeout(() => {",
        "    fs.writeFileSync(process.env.MARKER_PATH, String(process.pid));",
        "    process.exit(0);",
        "  }, 40);",
        "});",
      ].join("\n");

      const acquisition = await spawnWindowsMaintenanceHoldProcess({
        env: { ...process.env, MARKER_PATH: markerPath },
        executable: process.execPath,
        args: ["-e", childScript],
      });
      expect(acquisition.kind).toBe("owner");
      if (acquisition.kind !== "owner") return;

      await acquisition.release();
      const childPid = Number((await readFile(markerPath, "utf8")).trim());
      expect(Number.isSafeInteger(childPid)).toBe(true);
      expect(() => process.kill(childPid, 0)).toThrow();
    } finally {
      await rm(sandbox, { recursive: true, force: true });
    }
  });

  it("maps helper statuses to retryable owner-unhealthy, attached, and fatal refusals", async () => {
    await expect(
      spawnWindowsMaintenanceHoldProcess({
        env: process.env,
        executable: process.execPath,
        args: ["-e", 'process.stdout.write(JSON.stringify({ status: "attached" }) + "\\n");'],
      }),
    ).resolves.toEqual({ kind: "attached" });

    let unavailableError: unknown;
    try {
      await spawnWindowsMaintenanceHoldProcess({
        env: process.env,
        executable: process.execPath,
        args: [
          "-e",
          'process.stdout.write(JSON.stringify({ status: "owner-unavailable" }) + "\\n"); process.exit(1);',
        ],
      });
    } catch (error) {
      unavailableError = error;
    }
    expect(unavailableError).toBeInstanceOf(HostRuntimeOwnershipError);
    expect(unavailableError instanceof HostRuntimeOwnershipError && unavailableError.code).toBe(
      "owner-unhealthy",
    );

    let refusedError: unknown;
    try {
      await spawnWindowsMaintenanceHoldProcess({
        env: process.env,
        executable: process.execPath,
        args: [
          "-e",
          'process.stdout.write(JSON.stringify({ status: "refused" }) + "\\n"); process.exit(1);',
        ],
      });
    } catch (error) {
      refusedError = error;
    }
    expect(refusedError).toBeInstanceOf(HeadlessInstallError);
    expect(refusedError instanceof HeadlessInstallError && refusedError.code).toBe(
      "owner-stop-refused",
    );
  });

  it("retries transient maintenance unavailability, releases the child before restarting, and refuses permanent failures", async () => {
    const events: string[] = [];
    let attempts = 0;
    const serviceManager = {
      status: vi.fn(async () => ({
        kind: "task-scheduler" as const,
        installed: true,
        enabled: true,
        active: true,
        session: "active" as const,
        lingering: "disabled" as const,
      })),
      install: vi.fn(async () => {
        events.push("install");
      }),
      start: vi.fn(async () => {
        events.push("start");
      }),
      stop: vi.fn(async () => {
        events.push("stop");
      }),
    };
    const ports = createWindowsHeadlessUpgradePorts({
      host: { native: native({ status: "missing" }), paths },
      env: { SystemRoot: "C:\\Windows", USERDOMAIN: "DEVBOX" },
      installRoot: "C:\\Users\\fixture\\AppData\\Local\\Octant\\headless\\install",
      username: "fixture",
      serviceManager,
      acquireMaintenance: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new HostRuntimeOwnershipError("owner-unhealthy", "previous owner exiting");
        }
        events.push("acquire");
        return {
          kind: "owner",
          release: async () => {
            events.push("release-exited");
          },
        };
      },
    });

    await expect(ports.requestOwnerStop()).resolves.toBe("already-stopped");
    const maintenance = await ports.acquireMaintenanceOwner();
    await maintenance.release();
    await ports.startService();
    expect(attempts).toBe(2);
    expect(events).toEqual(["acquire", "release-exited", "stop", "install", "start"]);

    const refusingPorts = createWindowsHeadlessUpgradePorts({
      host: { native: native({ status: "missing" }), paths },
      env: {},
      installRoot: "C:\\Users\\fixture\\AppData\\Local\\Octant\\headless\\install",
      username: "fixture",
      serviceManager,
      acquireMaintenance: async () => {
        throw new HeadlessInstallError(
          "owner-stop-refused",
          "Octant could not acquire Windows maintenance ownership.",
        );
      },
    });
    await expect(refusingPorts.acquireMaintenanceOwner()).rejects.toThrow(
      /Windows maintenance ownership/,
    );
  });
});
