import { createHash } from "node:crypto";
import { win32 } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  encodeOwnerReceipt,
  type HostRuntimeOwnerReceipt,
  type WindowsHostProfileNative,
} from "@octant/host-runtime";
import { runServerLifecycleCommand } from "./serverLifecycle";
import type { UserServiceManager, UserServiceStatus } from "./serviceManager";
import {
  createWindowsHeadlessUpgradePorts,
  createWindowsHostOwnerPort,
  defaultWindowsHeadlessInstallRootFromProfile,
  openWindowsCliHost,
  runWindowsWebCommand,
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
    const report = await runServerLifecycleCommand({
      action: "start",
      serviceManager: entry.manager,
      policyStore: windowsLogonEntryPolicy(entry.manager),
      control: noOwner,
      sleep: async () => undefined,
    });
    expect(report.policy.enabled).toBe(true);
    expect(report.state).not.toBe("disabled");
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

  it("wires upgrade stop, maintenance ownership, service restart, and health to the native Windows owner", async () => {
    let closedHandle = false;
    let claimedReceipt: { readonly serviceMode?: unknown } | undefined;
    const stopCalls: string[] = [];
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
        stopCalls.push("install");
      }),
      start: vi.fn(async () => {
        stopCalls.push("start");
      }),
      stop: vi.fn(async () => {
        stopCalls.push("stop");
      }),
    };
    const ports = createWindowsHeadlessUpgradePorts({
      host: { native: binding, paths },
      env: { SystemRoot: "C:\\Windows", USERDOMAIN: "DEVBOX" },
      installRoot: "C:\\Users\\fixture\\AppData\\Local\\Octant\\headless\\install",
      username: "fixture",
      serviceManager,
    });

    await expect(ports.requestOwnerStop()).resolves.toBe(true);
    const maintenance = await ports.acquireMaintenanceOwner();
    expect(claimedReceipt?.serviceMode).toBe("maintenance");
    await maintenance.release();
    expect(closedHandle).toBe(true);

    await ports.startService();
    expect(stopCalls).toEqual(["stop", "install", "start"]);
  });

  it("refuses Windows maintenance ownership cleanly when the native profile cannot be opened", async () => {
    const refusedBinding: WindowsHostProfileNative = {
      ...native({ status: "missing" }),
      openProfile: () => ({ status: "refused" }),
    };
    const ports = createWindowsHeadlessUpgradePorts({
      host: { native: refusedBinding, paths },
      env: {},
      installRoot: "C:\\Users\\fixture\\AppData\\Local\\Octant\\headless\\install",
      username: "fixture",
      serviceManager: {
        status: async () => ({
          kind: "task-scheduler",
          installed: false,
          enabled: false,
          active: false,
          session: "active",
          lingering: "disabled",
        }),
        install: async () => undefined,
        start: async () => undefined,
        stop: async () => undefined,
      },
    });
    await expect(ports.acquireMaintenanceOwner()).rejects.toThrow(/Windows maintenance ownership/);
  });
});
