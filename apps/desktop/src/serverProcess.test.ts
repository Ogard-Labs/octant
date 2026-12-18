import { chmod, mkdtemp, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import {
  HostRuntimePathError,
  makeHostRuntimeDirectoryPrivate,
  prepareHostRuntimePaths,
  resolveHostRuntimePaths,
} from "@octant/host-runtime";
import {
  AutomaticHostStartupDisabled,
  DESKTOP_HOST_READY_MAX_WAIT_MS,
  DESKTOP_HOST_READY_TIMEOUT_MS,
  ServerExitedBeforeReady,
  ServerReadyTimeout,
  createStderrTail,
  forwardStderrWithTail,
  assertAutomaticHostStartupEnabled,
  formatDesktopStartupFailure,
  ManagedServerCleanupFailed,
  startupFailureRepair,
  createSingleFlight,
  managedServerNeedsStart,
  probeHostInfoReceipt,
  probeLocalHost,
  reserveLoopbackPort,
  resolveStableHostAttachment,
  resolveManagedServerUrl,
  resolvePackagedServerPath,
  serverSpawnSpec,
  shutdownManagedServer,
  waitForStorageReady,
} from "./serverProcess";
import { desktopStartupFailureByHand } from "./startupFailureCopy";

describe("automatic desktop host startup policy", () => {
  it("blocks the desktop launcher when the persisted policy is disabled", async () => {
    await expect(
      assertAutomaticHostStartupEnabled({
        read: vi.fn(async () => ({
          schemaVersion: 1 as const,
          enabled: false,
          updatedAt: "2026-08-10T10:00:00.000Z",
        })),
      }),
    ).rejects.toBeInstanceOf(AutomaticHostStartupDisabled);
  });

  it("permits the desktop launcher when the persisted policy is enabled", async () => {
    await expect(
      assertAutomaticHostStartupEnabled({
        read: vi.fn(async () => ({
          schemaVersion: 1 as const,
          enabled: true,
          updatedAt: "2026-08-10T10:00:00.000Z",
        })),
      }),
    ).resolves.toBeUndefined();
  });
});

describe("resolveManagedServerUrl", () => {
  it("uses the newly reserved port when restarting a dead managed server", () => {
    expect(
      resolveManagedServerUrl({
        needsServerStart: true,
        activeServerUrl: "http://127.0.0.1:13773/",
        reservedPort: 43123,
      }),
    ).toBe("http://127.0.0.1:43123/");
  });

  it("reuses the active URL while the managed server is still running", () => {
    expect(
      resolveManagedServerUrl({
        needsServerStart: false,
        activeServerUrl: "http://127.0.0.1:13773/",
        reservedPort: undefined,
      }),
    ).toBe("http://127.0.0.1:13773/");
  });

  it("fails closed when no running or reserved server URL exists", () => {
    expect(() =>
      resolveManagedServerUrl({
        needsServerStart: true,
        activeServerUrl: undefined,
        reservedPort: undefined,
      }),
    ).toThrow("Octant managed server URL is unavailable.");
  });
});

describe("probeLocalHost", () => {
  it("attaches only to a healthy Octant host and preserves activity facts", async () => {
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        product: "Octant",
        status: "ok",
        storage: "ready",
        version: "0.0.0-dev",
        instanceId: "headless-instance",
        activeAgentCount: 2,
        attentionRequired: true,
      }),
    );

    await expect(probeLocalHost({ url: "http://127.0.0.1:13773/", fetch })).resolves.toEqual({
      url: "http://127.0.0.1:13773/",
      instanceId: "headless-instance",
      version: "0.0.0-dev",
      activeAgentCount: 2,
      attentionRequired: true,
    });
    expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:13773/health", {
      signal: expect.any(AbortSignal),
    });
  });

  it("fails closed for a non-Octant health response", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ product: "OtherApp", status: "ok", storage: "ready" }));

    await expect(
      probeLocalHost({ url: "http://127.0.0.1:13773/", fetch }),
    ).resolves.toBeUndefined();
  });

  it("fails closed before fetching malformed or non-loopback URLs", async () => {
    const fetch = vi.fn();

    await expect(probeLocalHost({ url: "http://10.0.0.8:13773/", fetch })).resolves.toBeUndefined();
    await expect(probeLocalHost({ url: "not-a-url", fetch })).resolves.toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("probeHostInfoReceipt", () => {
  const receipt = {
    schemaVersion: 1 as const,
    hostId: "11111111-1111-4111-8111-111111111111",
    instanceId: "22222222-2222-4222-8222-222222222222",
    url: "http://127.0.0.1:43124/",
    controlEndpoint: "/tmp/octant-owner.sock",
    serviceMode: "foreground" as const,
    serverVersion: "1.2.3",
    wireVersion: "1",
    updatedAt: "2026-08-09T10:00:00.000Z",
  };

  it("accepts only a receipt whose host, wire, endpoint, and live instance agree", async () => {
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        product: "Octant",
        status: "ok",
        storage: "ready",
        version: "1.2.3",
        instanceId: receipt.instanceId,
      }),
    );

    await expect(
      probeHostInfoReceipt({
        receipt,
        expectedHostId: receipt.hostId,
        expectedWireVersion: "1",
        expectedControlEndpoint: receipt.controlEndpoint,
        fetch,
      }),
    ).resolves.toMatchObject({ instanceId: receipt.instanceId, url: receipt.url });

    await expect(
      probeHostInfoReceipt({
        receipt: { ...receipt, instanceId: "33333333-3333-4333-8333-333333333333" },
        expectedHostId: receipt.hostId,
        expectedWireVersion: "1",
        expectedControlEndpoint: receipt.controlEndpoint,
        fetch,
      }),
    ).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("rejects mismatched receipt authority before probing the URL", async () => {
    const fetch = vi.fn();

    await expect(
      probeHostInfoReceipt({
        receipt,
        expectedHostId: "44444444-4444-4444-8444-444444444444",
        expectedWireVersion: "1",
        expectedControlEndpoint: receipt.controlEndpoint,
        fetch,
      }),
    ).resolves.toBeUndefined();
    await expect(
      probeHostInfoReceipt({
        receipt,
        expectedHostId: receipt.hostId,
        expectedWireVersion: "2",
        expectedControlEndpoint: receipt.controlEndpoint,
        fetch,
      }),
    ).resolves.toBeUndefined();
    await expect(
      probeHostInfoReceipt({
        receipt,
        expectedHostId: receipt.hostId,
        expectedWireVersion: "1",
        expectedControlEndpoint: "/tmp/other-owner.sock",
        fetch,
      }),
    ).resolves.toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("resolveStableHostAttachment", () => {
  const receipt = {
    schemaVersion: 1 as const,
    hostId: "11111111-1111-4111-8111-111111111111",
    instanceId: "22222222-2222-4222-8222-222222222222",
    url: "http://127.0.0.1:43124/",
    controlEndpoint: "/tmp/octant-owner.sock",
    serviceMode: "foreground" as const,
    serverVersion: "1.2.3",
    wireVersion: "1",
    updatedAt: "2026-08-09T10:00:00.000Z",
  };

  it("returns one stable receipt, probe, and bridge-secret generation", async () => {
    const readReceipt = vi.fn().mockResolvedValue(receipt);
    const readBridgeSecret = vi.fn().mockReturnValue("stable-secret");

    await expect(
      resolveStableHostAttachment({
        readReceipt,
        readBridgeSecret,
        probeReceipt: vi.fn().mockResolvedValue({
          url: receipt.url,
          instanceId: receipt.instanceId,
          version: receipt.serverVersion,
        }),
      }),
    ).resolves.toEqual({
      bridgeSecret: "stable-secret",
      probe: {
        url: receipt.url,
        instanceId: receipt.instanceId,
        version: receipt.serverVersion,
      },
    });
    expect(readReceipt).toHaveBeenCalledTimes(2);
    expect(readBridgeSecret).toHaveBeenCalledTimes(2);
  });

  it("rejects a receipt or bridge-secret generation change during the probe", async () => {
    const replacement = {
      ...receipt,
      instanceId: "33333333-3333-4333-8333-333333333333",
      updatedAt: "2026-08-09T10:00:01.000Z",
    };
    await expect(
      resolveStableHostAttachment({
        readReceipt: vi.fn().mockResolvedValueOnce(receipt).mockResolvedValueOnce(replacement),
        readBridgeSecret: vi.fn().mockReturnValue("stable-secret"),
        probeReceipt: vi.fn().mockResolvedValue({
          url: receipt.url,
          instanceId: receipt.instanceId,
        }),
      }),
    ).resolves.toBeUndefined();
    await expect(
      resolveStableHostAttachment({
        readReceipt: vi.fn().mockResolvedValue(receipt),
        readBridgeSecret: vi
          .fn()
          .mockReturnValueOnce("old-secret")
          .mockReturnValueOnce("new-secret"),
        probeReceipt: vi.fn().mockResolvedValue({
          url: receipt.url,
          instanceId: receipt.instanceId,
        }),
      }),
    ).resolves.toBeUndefined();
  });

  it("awaits native bridge reads and refuses a changed asynchronous secret generation", async () => {
    const probe = { url: receipt.url, instanceId: receipt.instanceId };
    const readBridgeSecret = vi.fn().mockResolvedValue("native-secret");
    await expect(
      resolveStableHostAttachment({
        readReceipt: async () => receipt,
        readBridgeSecret,
        probeReceipt: async () => probe,
      }),
    ).resolves.toEqual({ probe, bridgeSecret: "native-secret" });
    expect(readBridgeSecret).toHaveBeenCalledTimes(2);
    await expect(
      resolveStableHostAttachment({
        readReceipt: async () => receipt,
        readBridgeSecret: vi.fn().mockResolvedValueOnce("first").mockResolvedValueOnce("second"),
        probeReceipt: async () => probe,
      }),
    ).resolves.toBeUndefined();
  });
});

describe("serverSpawnSpec", () => {
  it("omits credential broker and Code file helper env when unset", () => {
    const spec = serverSpawnSpec({
      browserBrokerToken: "browser-token",
      browserBrokerUrl: "http://127.0.0.1:42000/",
      desktopBridgeSecret: "desktop-secret",
      root: "/repo",
      port: 13_773,
      instanceId: "managed-instance",
      packaged: false,
      execPath: "/usr/bin/octant",
      env: {
        PATH: "/usr/bin",
        OCTANT_COMPUTER_USE_BROKER_URL: "http://127.0.0.1:49999/v1/computer-use",
        OCTANT_COMPUTER_USE_BROKER_TOKEN: "inherited-token",
        OCTANT_SIMULATOR_DEVICE_BROKER_URL: "http://127.0.0.1:49998/v1/simulator-device",
        OCTANT_SIMULATOR_DEVICE_BROKER_TOKEN: "inherited-token",
        OCTANT_SERVE_AVD_BROKER_URL: "http://127.0.0.1:49997/v1/managed-device/serve-avd",
        OCTANT_SERVE_AVD_BROKER_TOKEN: "inherited-token",
        OCTANT_CREDENTIAL_BROKER_URL: "http://127.0.0.1:49996/v1/credentials",
        OCTANT_CREDENTIAL_BROKER_TOKEN: "inherited-token",
      },
    });
    expect(spec.env.OCTANT_SIMULATOR_DEVICE_BROKER_URL).toBeUndefined();
    expect(spec.env.OCTANT_SIMULATOR_DEVICE_BROKER_TOKEN).toBeUndefined();
    expect(spec.env.OCTANT_SERVE_AVD_BROKER_URL).toBeUndefined();
    expect(spec.env.OCTANT_SERVE_AVD_BROKER_TOKEN).toBeUndefined();
    expect(spec.env.OCTANT_CREDENTIAL_BROKER_URL).toBeUndefined();
    expect(spec.env.OCTANT_CREDENTIAL_BROKER_TOKEN).toBeUndefined();
    expect(spec.env.OCTANT_CODE_FILE_HELPER_PATH).toBeUndefined();
    expect(spec.env.OCTANT_COMPUTER_USE_BROKER_URL).toBeUndefined();
    expect(spec.env.OCTANT_COMPUTER_USE_BROKER_TOKEN).toBeUndefined();
    expect(spec.env.OCTANT_BROWSER_BROKER_URL).toBe("http://127.0.0.1:42000/");
  });

  it("tells the server where the app keeps Browser profile stores, and never inherits a stale answer", () => {
    const base = {
      browserBrokerToken: "browser-token",
      browserBrokerUrl: "http://127.0.0.1:42000/",
      desktopBridgeSecret: "desktop-secret",
      root: "/repo",
      port: 13_773,
      instanceId: "managed-instance",
      packaged: false,
      execPath: "/usr/bin/octant",
    };
    const told = serverSpawnSpec({
      ...base,
      browserProfilesDirectory: "/Users/ada/Library/Application Support/Octant/Partitions",
      env: { PATH: "/usr/bin" },
    });
    expect(told.env.OCTANT_BROWSER_PROFILES_DIRECTORY).toBe(
      "/Users/ada/Library/Application Support/Octant/Partitions",
    );

    const inherited = serverSpawnSpec({
      ...base,
      env: { PATH: "/usr/bin", OCTANT_BROWSER_PROFILES_DIRECTORY: "/elsewhere" },
    });
    expect(inherited.env.OCTANT_BROWSER_PROFILES_DIRECTORY).toBeUndefined();
  });

  it("keeps macOS listener inspection tools reachable without admitting arbitrary paths", () => {
    expect(
      resolvePackagedServerPath(
        "/tmp/user-bin:/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin:/opt/homebrew/bin",
        "darwin",
      ),
    ).toBe("/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin:/usr/sbin");
    expect(resolvePackagedServerPath("/usr/bin:/bin", "linux")).toBe("/usr/bin:/bin");
  });

  it("uses Bun only for source development", () => {
    expect(
      serverSpawnSpec({
        browserBrokerToken: "browser-token",
        browserBrokerUrl: "http://127.0.0.1:42000/",
        codeFileHelperPath: "/repo/apps/desktop/dist/native/octant-code-file-helper",
        credentialBrokerToken: "broker-token",
        credentialBrokerUrl: "http://127.0.0.1:41000/",
        simulatorDeviceBrokerToken: "device-token",
        simulatorDeviceBrokerUrl: "http://127.0.0.1:43000/v1/simulator-device",
        serveAvdBrokerToken: "avd-token",
        serveAvdBrokerUrl: "http://127.0.0.1:44000/v1/managed-device/serve-avd",
        desktopBridgeSecret: "desktop-secret",
        root: "/repo",
        port: 13_773,
        instanceId: "managed-instance",
        packaged: false,
        execPath: "/Applications/Octant.app/Contents/MacOS/Octant",
        env: { PATH: "/development/bin" },
      }),
    ).toEqual({
      command: "bun",
      args: ["run", "--cwd", "/repo/apps/server", "start"],
      env: {
        PATH: "/development/bin",
        OCTANT_BROWSER_BROKER_TOKEN: "browser-token",
        OCTANT_BROWSER_BROKER_URL: "http://127.0.0.1:42000/",
        OCTANT_SIMULATOR_DEVICE_BROKER_TOKEN: "device-token",
        OCTANT_SIMULATOR_DEVICE_BROKER_URL: "http://127.0.0.1:43000/v1/simulator-device",
        OCTANT_SERVE_AVD_BROKER_TOKEN: "avd-token",
        OCTANT_SERVE_AVD_BROKER_URL: "http://127.0.0.1:44000/v1/managed-device/serve-avd",
        OCTANT_CODE_FILE_HELPER_PATH: "/repo/apps/desktop/dist/native/octant-code-file-helper",
        OCTANT_SERVER_INSTANCE_ID: "managed-instance",
        OCTANT_SERVER_PORT: "13773",
        OCTANT_DESKTOP_BRIDGE_SECRET: "desktop-secret",
        OCTANT_CREDENTIAL_BROKER_TOKEN: "broker-token",
        OCTANT_CREDENTIAL_BROKER_URL: "http://127.0.0.1:41000/",
        OCTANT_DESKTOP_PARENT_WATCH: "1",
        OCTANT_HOST_SERVICE_MODE: "desktop",
      },
      stdio: ["pipe", "inherit", "pipe"],
    });
  });

  it("starts the server trusting the system certificate store through a flag no child inherits", () => {
    const options = {
      browserBrokerToken: "browser-token",
      browserBrokerUrl: "http://127.0.0.1:42000/",
      desktopBridgeSecret: "desktop-secret",
      root: "/repo",
      port: 13_773,
      instanceId: "managed-instance",
      execPath: "/Applications/Octant.app/Contents/MacOS/Octant",
      env: { PATH: "/usr/bin:/bin" },
    } as const;
    const packaged = serverSpawnSpec({ ...options, packaged: true });
    expect(packaged.args).toEqual(["--use-system-ca", "/repo/apps/server/dist/main.mjs"]);
    // A flag, not an environment variable: provider and tool processes the
    // server starts inherit its environment, never its runtime flags.
    for (const spec of [packaged, serverSpawnSpec({ ...options, packaged: false })]) {
      expect(spec.env).not.toHaveProperty("NODE_USE_SYSTEM_CA");
      expect(JSON.stringify(spec.env)).not.toContain("use-system-ca");
    }
    // In development the server's own start script passes the flag to Bun.
    const serverPackage: unknown = JSON.parse(
      readFileSync(new URL("../../server/package.json", import.meta.url), "utf8"),
    );
    expect(serverPackage).toMatchObject({
      scripts: { start: "bun --use-system-ca src/main.ts" },
    });
  });

  it("uses the packaged Electron executable in Node mode without Bun", () => {
    const packagedPath =
      process.platform === "darwin"
        ? "/usr/bin:/bin:/usr/sbin:/opt/homebrew/bin:/usr/local/bin"
        : "/usr/bin:/bin";
    expect(
      serverSpawnSpec({
        browserBrokerToken: "browser-token",
        browserBrokerUrl: "http://127.0.0.1:42000/",
        codeFileHelperPath:
          "/Applications/Octant.app/Contents/Resources/native/octant-code-file-helper",
        credentialBrokerToken: "broker-token",
        credentialBrokerUrl: "http://127.0.0.1:41000/",
        desktopBridgeSecret: "desktop-secret",
        root: "/repo",
        port: 13_773,
        instanceId: "managed-instance",
        packaged: true,
        execPath: "/Applications/Octant.app/Contents/MacOS/Octant",
        env: { PATH: "/usr/bin:/bin" },
      }),
    ).toEqual({
      command: "/Applications/Octant.app/Contents/MacOS/Octant",
      args: ["--use-system-ca", "/repo/apps/server/dist/main.mjs"],
      env: {
        PATH: packagedPath,
        ELECTRON_RUN_AS_NODE: "1",
        OCTANT_BROWSER_BROKER_TOKEN: "browser-token",
        OCTANT_BROWSER_BROKER_URL: "http://127.0.0.1:42000/",
        OCTANT_CODE_FILE_HELPER_PATH:
          "/Applications/Octant.app/Contents/Resources/native/octant-code-file-helper",
        OCTANT_SERVER_INSTANCE_ID: "managed-instance",
        OCTANT_SERVER_PORT: "13773",
        OCTANT_DESKTOP_BRIDGE_SECRET: "desktop-secret",
        OCTANT_CREDENTIAL_BROKER_TOKEN: "broker-token",
        OCTANT_CREDENTIAL_BROKER_URL: "http://127.0.0.1:41000/",
        OCTANT_DESKTOP_PARENT_WATCH: "1",
        OCTANT_HOST_SERVICE_MODE: "desktop",
        OCTANT_PACKAGED_RUNTIME: "1",
      },
      stdio: ["pipe", "inherit", "pipe"],
    });
  });

  it("tells a packaged host where the terminal launcher is, and never a development host", () => {
    const options = {
      browserBrokerToken: "browser-token",
      browserBrokerUrl: "http://127.0.0.1:42000/",
      terminalLauncherDirectory: "/Applications/Octant.app/Contents/Resources/terminal-launcher",
      desktopBridgeSecret: "desktop-secret",
      root: "/repo",
      port: 13_773,
      instanceId: "managed-instance",
      execPath: "/Applications/Octant.app/Contents/MacOS/Octant",
      // A stale value from the parent never reaches the host.
      env: { PATH: "/usr/bin:/bin", OCTANT_TERMINAL_LAUNCHER_DIRECTORY: "/tmp/elsewhere" },
    };
    expect(serverSpawnSpec({ ...options, packaged: true }).env).toHaveProperty(
      "OCTANT_TERMINAL_LAUNCHER_DIRECTORY",
      "/Applications/Octant.app/Contents/Resources/terminal-launcher",
    );
    expect(serverSpawnSpec({ ...options, packaged: false }).env).not.toHaveProperty(
      "OCTANT_TERMINAL_LAUNCHER_DIRECTORY",
    );
  });

  it("passes the packaged app version to the host and drops a stale inherited value", () => {
    const spec = serverSpawnSpec({
      browserBrokerToken: "browser-token",
      browserBrokerUrl: "http://127.0.0.1:42000/",
      desktopBridgeSecret: "desktop-secret",
      root: "/repo",
      port: 13_773,
      instanceId: "managed-instance",
      packaged: true,
      appVersion: "0.1.1",
      execPath: "/Applications/Octant.app/Contents/MacOS/Octant",
      env: { PATH: "/usr/bin:/bin", OCTANT_ARTIFACT_VERSION: "9.9.9" },
    });

    expect((spec.env as NodeJS.ProcessEnv).OCTANT_ARTIFACT_VERSION).toBe("0.1.1");
  });

  it("does not give a development host an artifact version", () => {
    const spec = serverSpawnSpec({
      browserBrokerToken: "browser-token",
      browserBrokerUrl: "http://127.0.0.1:42000/",
      desktopBridgeSecret: "desktop-secret",
      root: "/repo",
      port: 13_773,
      instanceId: "managed-instance",
      packaged: false,
      appVersion: "0.1.1",
      execPath: "/Applications/Octant.app/Contents/MacOS/Octant",
      env: { PATH: "/usr/bin:/bin", OCTANT_ARTIFACT_VERSION: "9.9.9" },
    });

    expect((spec.env as NodeJS.ProcessEnv).OCTANT_ARTIFACT_VERSION).toBeUndefined();
  });

  it("marks the packaged server environment explicitly", () => {
    const spec = serverSpawnSpec({
      browserBrokerToken: "browser-token",
      browserBrokerUrl: "http://127.0.0.1:42000/",
      codeFileHelperPath:
        "/Applications/Octant.app/Contents/Resources/native/octant-code-file-helper",
      credentialBrokerToken: "broker-token",
      credentialBrokerUrl: "http://127.0.0.1:41000/",
      desktopBridgeSecret: "desktop-secret",
      root: "/repo",
      port: 13_773,
      instanceId: "managed-instance",
      packaged: true,
      execPath: "/Applications/Octant.app/Contents/MacOS/Octant",
      env: { PATH: "/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin" },
    });

    const env = spec.env as NodeJS.ProcessEnv;
    expect(env.OCTANT_PACKAGED_RUNTIME).toBe("1");
  });

  it("names the speech helper it was given and never one it inherited", () => {
    const options = {
      browserBrokerToken: "browser-token",
      browserBrokerUrl: "http://127.0.0.1:42000/",
      desktopBridgeSecret: "desktop-secret",
      root: "/repo",
      port: 13_773,
      instanceId: "managed-instance",
      packaged: false,
      execPath: "/Applications/Octant.app/Contents/MacOS/Octant",
      env: { OCTANT_SPEECH_HELPER_PATH: "/tmp/inherited" },
    };
    expect(serverSpawnSpec(options).env.OCTANT_SPEECH_HELPER_PATH).toBeUndefined();
    expect(
      serverSpawnSpec({ ...options, speechHelperPath: "/app/native/octant-speech-helper" }).env
        .OCTANT_SPEECH_HELPER_PATH,
    ).toBe("/app/native/octant-speech-helper");
  });

  it("keeps the bootstrap secret only in the child environment", () => {
    const parentEnv: NodeJS.ProcessEnv = {};
    const spec = serverSpawnSpec({
      browserBrokerToken: "browser-token",
      browserBrokerUrl: "http://127.0.0.1:42000/",
      codeFileHelperPath: "/repo/apps/desktop/dist/native/octant-code-file-helper",
      credentialBrokerToken: "process-private-broker-token",
      credentialBrokerUrl: "http://127.0.0.1:41000/",
      desktopBridgeSecret: "process-private-secret",
      root: "/repo",
      port: 13_773,
      instanceId: "managed-instance",
      packaged: false,
      execPath: "/Applications/Octant.app/Contents/MacOS/Octant",
      env: parentEnv,
    });

    expect(spec.env.OCTANT_DESKTOP_BRIDGE_SECRET).toBe("process-private-secret");
    expect(spec.env.OCTANT_CREDENTIAL_BROKER_TOKEN).toBe("process-private-broker-token");
    expect(spec.env.OCTANT_CODE_FILE_HELPER_PATH).toBe(
      "/repo/apps/desktop/dist/native/octant-code-file-helper",
    );
    expect(JSON.stringify(spec.args)).not.toContain("process-private-secret");
    expect(JSON.stringify(spec.args)).not.toContain("process-private-broker-token");
    expect(JSON.stringify(spec.args)).not.toContain("octant-code-file-helper");
    expect(parentEnv.OCTANT_CODE_FILE_HELPER_PATH).toBeUndefined();
    expect(parentEnv.OCTANT_CREDENTIAL_BROKER_TOKEN).toBeUndefined();
  });
});

describe("reserveLoopbackPort", () => {
  it("reserves an unused loopback port and releases it", async () => {
    const reservation = await reserveLoopbackPort();
    expect(reservation.port).toBeGreaterThan(0);
    expect(reservation.port).toBeLessThanOrEqual(65_535);
    await expect(reservation.close()).resolves.toBeUndefined();
  });

  it("releases the host port even when a health check arrives before startup", async () => {
    const reservation = await reserveLoopbackPort();
    const probe = createConnection({ host: "127.0.0.1", port: reservation.port });
    try {
      const refused = new Promise<void>((resolve, reject) => {
        // A connected probe may see EOF or a reset, depending on the platform.
        probe.on("error", (error: NodeJS.ErrnoException) => {
          if (error.code !== "ECONNRESET") reject(error);
        });
        probe.once("close", () => resolve());
        probe.write("GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n");
      });
      await expect(
        Promise.race([refused, delay(2_000, "still connected", { ref: false })]),
      ).resolves.toBeUndefined();
    } finally {
      probe.destroy();
      await reservation.close();
    }
    const host = await reserveLoopbackPort(reservation.port);
    await host.close();
  });
});

describe("waitForStorageReady", () => {
  it("stops waiting as soon as the managed child has exited and reports why", async () => {
    let now = 0;
    const tail = createStderrTail();
    tail.append("noise\nOctant refused to start: unsafe-mode\n");
    const sleep = vi.fn(async (milliseconds: number) => {
      now += milliseconds;
    });

    const failure = await waitForStorageReady({
      serverUrl: "http://127.0.0.1:43123/",
      instanceId: "desktop-child",
      fetch: vi.fn().mockRejectedValue(new Error("connection refused")),
      child: { exitCode: 1, signalCode: null, kill: vi.fn() },
      lastOutput: tail.text,
      timeoutMs: 15_000,
      pollIntervalMs: 100,
      now: () => now,
      sleep,
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ServerExitedBeforeReady);
    expect((failure as Error).message).toContain("exit code 1");
    expect((failure as Error).message).toContain("Octant refused to start: unsafe-mode");
    expect(now).toBeLessThan(1_000);
  });

  it("reports output the child wrote just before stderr finished draining", async () => {
    const tail = createStderrTail();
    const failure = waitForStorageReady({
      serverUrl: "http://127.0.0.1:43123/",
      instanceId: "desktop-child",
      fetch: vi.fn().mockRejectedValue(new Error("connection refused")),
      child: { exitCode: 1, signalCode: null, kill: vi.fn() },
      lastOutput: async () => {
        await tail.drained(5_000);
        return tail.text();
      },
    }).catch((error: unknown) => error);
    tail.append("Octant could not start the local server: the disk is full.\n");
    tail.end();

    expect(((await failure) as Error).message).toContain("the disk is full");
  });

  it("reports a child that exited during the last wait before the deadline", async () => {
    let now = 0;
    const child = { exitCode: null as number | null, signalCode: null, kill: vi.fn() };
    const failure = await waitForStorageReady({
      serverUrl: "http://127.0.0.1:43123/",
      instanceId: "desktop-child",
      fetch: vi.fn().mockRejectedValue(new Error("connection refused")),
      child,
      lastOutput: () => "the disk is full",
      timeoutMs: 100,
      pollIntervalMs: 100,
      now: () => now,
      sleep: async (milliseconds) => {
        now += milliseconds;
        child.exitCode = 1;
      },
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ServerExitedBeforeReady);
  });

  it("names the terminating signal when the child was killed", async () => {
    const failure = await waitForStorageReady({
      serverUrl: "http://127.0.0.1:43123/",
      instanceId: "desktop-child",
      fetch: vi.fn().mockRejectedValue(new Error("connection refused")),
      child: { exitCode: null, signalCode: "SIGKILL", kill: vi.fn() },
      lastOutput: () => "",
    }).catch((error: unknown) => error);

    expect((failure as Error).message).toContain("signal SIGKILL");
    expect((failure as Error).message).toContain("no error output");
  });

  it("still returns the attached winner when the losing child already exited", async () => {
    const attached = { url: "http://127.0.0.1:43124/", instanceId: "foreground-winner" };

    await expect(
      waitForStorageReady({
        serverUrl: "http://127.0.0.1:43123/",
        instanceId: "desktop-loser",
        fetch: vi.fn().mockRejectedValue(new Error("refused")),
        child: { exitCode: 0, signalCode: null, kill: vi.fn() },
        resolveAttachedHost: async () => attached,
      }),
    ).resolves.toEqual(attached);
  });

  it("returns a separately managed winner when the desktop child loses the owner race", async () => {
    const attached = {
      url: "http://127.0.0.1:43124/",
      instanceId: "foreground-winner",
      version: "1.2.3",
    };
    const resolveAttachedHost = vi
      .fn<() => Promise<typeof attached | undefined>>()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(attached);
    let now = 0;

    await expect(
      waitForStorageReady({
        serverUrl: "http://127.0.0.1:43123/",
        instanceId: "desktop-loser",
        fetch: vi.fn().mockRejectedValue(new Error("desktop child exited after attaching")),
        resolveAttachedHost,
        timeoutMs: 100,
        pollIntervalMs: 10,
        now: () => now,
        sleep: async (milliseconds) => {
          now += milliseconds;
        },
      }),
    ).resolves.toEqual(attached);
    expect(resolveAttachedHost).toHaveBeenCalledTimes(2);
  });

  it("rechecks storage when the host publishes its receipt between health probes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "octant-receipt-wake-"));
    const hostInfoPath = join(dir, "octant-host.json");
    let attempts = 0;
    // macOS reports nothing for a change made before its directory watch is
    // armed, which happens on another thread just after watch() returns: one
    // publication during the first probe went unseen in about 1 of 20 tries
    // under parallel load, and CI then timed out. Publishing again until the
    // woken probe arrives makes the outcome depend only on the wake.
    // The loop's failure is caught as soon as it starts, so a failed write
    // fails this test below instead of surfacing as an unhandled rejection.
    let publishing: Promise<void> = Promise.resolve();
    let publishFailure: unknown;
    let stopPublishing = false;
    try {
      const fetch = vi.fn(async () => {
        if (++attempts === 1) {
          publishing = (async () => {
            while (!stopPublishing && attempts === 1) {
              await writeFile(join(dir, "publishing"), "not proof of readiness");
              await rename(join(dir, "publishing"), hostInfoPath);
              await delay(20);
            }
          })().catch((error: unknown) => {
            publishFailure = error;
          });
          return new Response(null, { status: 503 });
        }
        return Response.json({
          product: "Octant",
          status: "ok",
          instanceId: "desktop-child",
          storage: "ready",
        });
      });
      await expect(
        waitForStorageReady({
          serverUrl: "http://127.0.0.1:43123/",
          instanceId: "desktop-child",
          hostInfoPath,
          fetch,
          timeoutMs: 2000,
          pollIntervalMs: 10000,
        }),
      ).resolves.toBeUndefined();
      expect(attempts).toBe(2);
    } finally {
      stopPublishing = true;
      await publishing;
      await rm(dir, { recursive: true, force: true });
      expect(publishFailure).toBeUndefined();
    }
  });

  it("keeps the total wait within the overall deadline when polling is slower", async () => {
    let now = 0;
    const sleep = vi.fn(async (milliseconds: number) => {
      now += milliseconds;
    });

    await expect(
      waitForStorageReady({
        serverUrl: "http://127.0.0.1:13773",
        instanceId: "managed-instance",
        fetch: vi.fn().mockResolvedValue(new Response("Not Found", { status: 404 })),
        timeoutMs: 20,
        pollIntervalMs: 100,
        now: () => now,
        sleep,
      }),
    ).rejects.toBeInstanceOf(ServerReadyTimeout);

    expect(sleep).toHaveBeenCalledOnce();
    expect(sleep).toHaveBeenCalledWith(20);
    expect(now).toBe(20);
  });

  it("keeps waiting for a live desktop host that is still replaying after 15 seconds", async () => {
    let now = 0;
    const listensAt = 40_000;
    const fetch = vi.fn(async () => {
      if (now < listensAt) throw new Error("connection refused");
      return Response.json({
        product: "Octant",
        status: "ok",
        instanceId: "desktop-child",
        storage: "ready",
      });
    });

    await expect(
      waitForStorageReady({
        serverUrl: "http://127.0.0.1:43123/",
        instanceId: "desktop-child",
        fetch,
        child: { exitCode: null, signalCode: null, kill: vi.fn() },
        timeoutMs: DESKTOP_HOST_READY_TIMEOUT_MS,
        now: () => now,
        sleep: async (milliseconds) => {
          now += milliseconds;
        },
      }),
    ).resolves.toBeUndefined();
    expect(now).toBeGreaterThanOrEqual(listensAt);
  });

  it("gives up on a live desktop host that never opens its store within the desktop bound", async () => {
    let now = 0;
    const failure = await waitForStorageReady({
      serverUrl: "http://127.0.0.1:43123/",
      instanceId: "desktop-child",
      fetch: vi.fn().mockRejectedValue(new Error("connection refused")),
      child: { exitCode: null, signalCode: null, kill: vi.fn() },
      timeoutMs: DESKTOP_HOST_READY_TIMEOUT_MS,
      now: () => now,
      sleep: async (milliseconds) => {
        now += milliseconds;
      },
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ServerReadyTimeout);
    expect((failure as Error).message).toContain(`within ${DESKTOP_HOST_READY_TIMEOUT_MS}ms`);
    expect(now).toBe(DESKTOP_HOST_READY_TIMEOUT_MS);
  });

  it("keeps waiting past the stall window while the host reports advancing start progress", async () => {
    let now = 0;
    const listensAt = 5 * 60_000;
    const fetch = vi.fn(async () => {
      if (now < listensAt) throw new Error("connection refused");
      return Response.json({
        product: "Octant",
        status: "ok",
        instanceId: "desktop-child",
        storage: "ready",
      });
    });

    await expect(
      waitForStorageReady({
        serverUrl: "http://127.0.0.1:43123/",
        instanceId: "desktop-child",
        fetch,
        child: { exitCode: null, signalCode: null, kill: vi.fn() },
        timeoutMs: DESKTOP_HOST_READY_TIMEOUT_MS,
        maxWaitMs: DESKTOP_HOST_READY_MAX_WAIT_MS,
        readProgress: () => `verifying:${Math.floor(now / 10_000)}`,
        now: () => now,
        sleep: async (milliseconds) => {
          now += milliseconds;
        },
      }),
    ).resolves.toBeUndefined();
    expect(now).toBeGreaterThanOrEqual(listensAt);
  });

  it("stops a host whose start progress has not advanced for the stall window", async () => {
    let now = 0;
    const failure = await waitForStorageReady({
      serverUrl: "http://127.0.0.1:43123/",
      instanceId: "desktop-child",
      fetch: vi.fn().mockRejectedValue(new Error("connection refused")),
      child: { exitCode: null, signalCode: null, kill: vi.fn() },
      timeoutMs: DESKTOP_HOST_READY_TIMEOUT_MS,
      maxWaitMs: DESKTOP_HOST_READY_MAX_WAIT_MS,
      readProgress: () => (now < 90_000 ? `verifying:${Math.floor(now / 10_000)}` : "verifying:8"),
      now: () => now,
      sleep: async (milliseconds) => {
        now += milliseconds;
      },
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ServerReadyTimeout);
    expect(now).toBeGreaterThanOrEqual(DESKTOP_HOST_READY_TIMEOUT_MS + 80_000);
    expect(now).toBeLessThan(DESKTOP_HOST_READY_TIMEOUT_MS + 100_000);
  });

  it("stops a host that keeps reporting progress once the hard cap is reached", async () => {
    let now = 0;
    const failure = await waitForStorageReady({
      serverUrl: "http://127.0.0.1:43123/",
      instanceId: "desktop-child",
      fetch: vi.fn().mockRejectedValue(new Error("connection refused")),
      child: { exitCode: null, signalCode: null, kill: vi.fn() },
      timeoutMs: DESKTOP_HOST_READY_TIMEOUT_MS,
      maxWaitMs: DESKTOP_HOST_READY_MAX_WAIT_MS,
      readProgress: () => `verifying:${Math.floor(now / 1_000)}`,
      now: () => now,
      sleep: async (milliseconds) => {
        now += milliseconds;
      },
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ServerReadyTimeout);
    expect(now).toBe(DESKTOP_HOST_READY_MAX_WAIT_MS);
  });

  it("ends the wait at once when the host exits while it was still reporting progress", async () => {
    let now = 0;
    const child = { exitCode: null as number | null, signalCode: null, kill: vi.fn() };
    const failure = await waitForStorageReady({
      serverUrl: "http://127.0.0.1:43123/",
      instanceId: "desktop-child",
      fetch: vi.fn().mockRejectedValue(new Error("connection refused")),
      child,
      lastOutput: () => "the disk is full",
      timeoutMs: DESKTOP_HOST_READY_TIMEOUT_MS,
      maxWaitMs: DESKTOP_HOST_READY_MAX_WAIT_MS,
      readProgress: () => `verifying:${Math.floor(now / 1_000)}`,
      now: () => now,
      sleep: async (milliseconds) => {
        now += milliseconds;
        if (now >= 30_000) child.exitCode = 1;
      },
    }).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ServerExitedBeforeReady);
    expect(now).toBeLessThan(31_000);
  });

  it("keeps the one-argument ServerReadyTimeout constructor compatible", () => {
    expect(new ServerReadyTimeout(20)).toMatchObject({
      attemptCount: 0,
      lastProbeOutcome: "not-attempted",
    });
  });

  it("retries after a stalled probe reaches the 500ms probe budget", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const signals: AbortSignal[] = [];
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const signal = init?.signal;
      if (!(signal instanceof AbortSignal)) throw new Error("missing abort signal");
      signals.push(signal);
      if (signals.length === 1) {
        return await new Promise<Response>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      }
      return Response.json({
        product: "Octant",
        status: "ok",
        storage: "ready",
        instanceId: "managed-instance",
      });
    });
    try {
      await expect(
        waitForStorageReady({
          serverUrl: "http://127.0.0.1:13773",
          instanceId: "managed-instance",
          fetch,
          timeoutMs: 2_000,
          pollIntervalMs: 0,
        }),
      ).resolves.toBeUndefined();

      expect(fetch).toHaveBeenCalledTimes(2);
      expect(timeoutSpy).toHaveBeenNthCalledWith(1, 500);
      expect(signals[0]?.aborted).toBe(true);
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it("caps a final probe to less than the 500ms probe budget", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    let now = 0;
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
      .mockResolvedValueOnce(
        Response.json({
          product: "Octant",
          status: "ok",
          storage: "ready",
          instanceId: "managed-instance",
        }),
      );

    try {
      await expect(
        waitForStorageReady({
          serverUrl: "http://127.0.0.1:13773",
          instanceId: "managed-instance",
          fetch,
          timeoutMs: 600,
          pollIntervalMs: 200,
          now: () => now,
          sleep: async (milliseconds) => {
            now += milliseconds;
          },
        }),
      ).resolves.toBeUndefined();

      expect(timeoutSpy).toHaveBeenNthCalledWith(1, 500);
      expect(timeoutSpy).toHaveBeenNthCalledWith(2, 400);
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it("waits through unavailable responses until health reports storage ready", async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error("not listening"))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "ok", storage: "starting" })))
      .mockResolvedValueOnce(
        Response.json({
          product: "Octant",
          status: "ok",
          storage: "ready",
          version: "test",
          instanceId: "managed-instance",
        }),
      );

    await expect(
      waitForStorageReady({
        serverUrl: "http://127.0.0.1:13773",
        instanceId: "managed-instance",
        fetch,
        timeoutMs: 100,
        pollIntervalMs: 10,
        now: (() => {
          let now = 0;
          return () => (now += 10);
        })(),
        sleep: async () => undefined,
      }),
    ).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch).toHaveBeenLastCalledWith("http://127.0.0.1:13773/health", {
      signal: expect.any(AbortSignal),
    });
  });

  it("fails with a bounded actionable timeout", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response("Not Found", { status: 404 }));

    await expect(
      waitForStorageReady({
        serverUrl: "http://127.0.0.1:13773",
        instanceId: "managed-instance",
        fetch,
        timeoutMs: 20,
        pollIntervalMs: 10,
        now: (() => {
          let now = 0;
          return () => (now += 10);
        })(),
        sleep: async () => undefined,
      }),
    ).rejects.toBeInstanceOf(ServerReadyTimeout);
  });

  it.each([
    [
      "request failure",
      vi.fn().mockRejectedValue(new Error("private request path")),
      "request-failed",
    ],
    [
      "request abort",
      vi.fn().mockRejectedValue(new DOMException("private abort reason", "AbortError")),
      "request-failed",
    ],
    [
      "HTTP error",
      vi.fn().mockResolvedValue(new Response("private response body", { status: 404 })),
      "http-not-ok",
    ],
    [
      "invalid JSON",
      vi.fn().mockResolvedValue(new Response("private invalid JSON")),
      "invalid-json",
    ],
    [
      "null health payload",
      vi.fn().mockResolvedValue(Response.json(null)),
      "invalid-health-payload",
    ],
    [
      "array health payload",
      vi.fn().mockResolvedValue(Response.json(["private array value"])),
      "invalid-health-payload",
    ],
    [
      "primitive health payload",
      vi.fn().mockResolvedValue(Response.json("private primitive value")),
      "invalid-health-payload",
    ],
    [
      "storage not ready",
      vi.fn().mockResolvedValue(
        Response.json({
          product: "Octant",
          status: "ok",
          storage: "private-starting-state",
          instanceId: "managed-instance",
        }),
      ),
      "storage-not-ready",
    ],
    [
      "instance mismatch",
      vi.fn().mockResolvedValue(
        Response.json({
          product: "Octant",
          status: "ok",
          storage: "ready",
          instanceId: "private-unrelated-instance",
        }),
      ),
      "instance-mismatch",
    ],
  ])("reports a sanitized final outcome for %s", async (_name, fetch, lastProbeOutcome) => {
    let now = 0;
    let thrown: unknown;
    try {
      await waitForStorageReady({
        serverUrl: "http://127.0.0.1:13773",
        instanceId: "managed-instance",
        fetch,
        timeoutMs: 20,
        pollIntervalMs: 10,
        now: () => now,
        sleep: async () => {
          now = 20;
        },
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toMatchObject({
      name: "ServerReadyTimeout",
      category: "server-unavailable",
      attemptCount: 1,
      lastProbeOutcome,
    });
    const exposed = `${String(thrown)} ${JSON.stringify(thrown)}`;
    expect(exposed).not.toMatch(/private|response body|request path|abort reason/i);
  });

  it("does not accept readiness from an unrelated Octant server", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          product: "Octant",
          status: "ok",
          storage: "ready",
          version: "test",
          instanceId: "unrelated-instance",
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          product: "Octant",
          status: "ok",
          storage: "ready",
          version: "test",
          instanceId: "managed-instance",
        }),
      );

    await expect(
      waitForStorageReady({
        serverUrl: "http://127.0.0.1:13773",
        instanceId: "managed-instance",
        fetch,
        timeoutMs: 100,
        pollIntervalMs: 10,
        now: (() => {
          let now = 0;
          return () => (now += 10);
        })(),
        sleep: async () => undefined,
      }),
    ).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("desktop startup failure copy", () => {
  it("reports an unsafe data-directory mode instead of a storage-ready timeout", async () => {
    const temporaryRoot = await mkdtemp(join(await realpath(tmpdir()), "octant-open-folder-"));
    const directory = join(temporaryRoot, "data");
    try {
      const paths = resolveHostRuntimePaths({
        env: { OCTANT_DATA_DIR: directory },
        platform: process.platform === "darwin" ? "darwin" : "linux",
        home: join(temporaryRoot, "home"),
        temporaryDirectory: temporaryRoot,
        uid: process.getuid?.() ?? 0,
      });
      await prepareHostRuntimePaths(paths);
      await chmod(paths.dataDirectory, 0o755);

      let thrown: unknown;
      try {
        await prepareHostRuntimePaths(paths);
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBeInstanceOf(HostRuntimePathError);
      expect(thrown).toMatchObject({
        code: "unsafe-mode",
        path: paths.dataDirectory,
      });

      const message = formatDesktopStartupFailure(thrown, "darwin");
      expect(message).toContain(paths.dataDirectory);
      expect(message).toContain("other accounts on this Mac");
      // The command is folded under the buttons, never in the running text.
      expect(message).not.toContain("chmod");
      expect(desktopStartupFailureByHand(thrown)?.command).toBe(
        `chmod 700 '${paths.dataDirectory}'`,
      );
      expect(message).not.toMatch(/unsafe-mode|validation|did not become ready|request-failed/i);

      // The window's second button makes the person's own folder private, starts
      // Octant again, and the unchanged check then passes.
      const relaunch = vi.fn();
      const quit = vi.fn();
      const repair = startupFailureRepair(thrown, {
        makePrivate: (path) => makeHostRuntimeDirectoryPrivate(path, process.getuid?.() ?? 0),
        relaunch,
        quit,
        log: vi.fn(),
      });
      expect(repair?.label).toBe("Make it private");
      repair?.run();
      await vi.waitFor(() => expect(quit).toHaveBeenCalledOnce());
      expect(relaunch).toHaveBeenCalledOnce();
      expect((await stat(paths.dataDirectory)).mode & 0o777).toBe(0o700);
      await expect(prepareHostRuntimePaths(paths)).resolves.toBeUndefined();
    } finally {
      await rm(temporaryRoot, { recursive: true, force: true });
    }
  });

  it("keeps the window and changes nothing when the folder is not the person's own", async () => {
    const relaunch = vi.fn();
    const quit = vi.fn();
    const log = vi.fn();
    const repair = startupFailureRepair(
      new HostRuntimePathError("unsafe-mode", "too open", "/Users/someone/data"),
      {
        makePrivate: async (path) => ({ status: "refused", reason: "not-yours", path }),
        relaunch,
        quit,
        log,
      },
    );
    await expect(repair?.run()).resolves.toBe(
      "Octant did not change the folder: it now belongs to another account.",
    );
    expect(log).toHaveBeenCalledOnce();
    expect(relaunch).not.toHaveBeenCalled();
    expect(quit).not.toHaveBeenCalled();
  });

  it("offers only Quit, with instructions and the path, for a folder owned by another account", () => {
    const refusal = new HostRuntimePathError("unsafe-owner", "not yours", "/srv/octant-data");
    const message = formatDesktopStartupFailure(refusal, "linux");
    expect(message).toContain("/srv/octant-data");
    expect(message).toContain("another account on this computer");
    expect(message).toMatch(/open Octant again/);
    expect(
      startupFailureRepair(refusal, {
        makePrivate: vi.fn(),
        relaunch: vi.fn(),
        quit: vi.fn(),
        log: vi.fn(),
      }),
    ).toBeUndefined();
  });

  it("says what to change, with the path, for a data folder reached through a symbolic link", () => {
    const refusal = new HostRuntimePathError("unsafe-symlink", "linked", "/Users/someone/QA");
    const message = formatDesktopStartupFailure(refusal, "darwin");
    expect(message).toContain("symbolic link: /Users/someone/QA.");
    expect(message).toContain("Point OCTANT_DATA_DIR at the real folder");
    expect(message).toContain("move the data to a path without links");
    expect(
      startupFailureRepair(refusal, {
        makePrivate: vi.fn(),
        relaunch: vi.fn(),
        quit: vi.fn(),
        log: vi.fn(),
      }),
    ).toBeUndefined();
  });

  it("keeps an unrelated startup error as its original message", () => {
    expect(formatDesktopStartupFailure(new ServerReadyTimeout(15_000, "request-failed", 147))).toBe(
      "Octant storage did not become ready within 15000ms (last probe: request-failed; attempts: 147).",
    );
  });
});

describe("createStderrTail", () => {
  it("keeps a bounded, redacted tail of the last lines", () => {
    const tail = createStderrTail();
    for (let line = 0; line < 50; line += 1) tail.append(`line ${line}\n`);
    tail.append("token=supersecretvalue123 failed\nAuthorization: Bearer abcdefghijklmnop\n");
    tail.append("x".repeat(5_000));

    const text = tail.text();

    expect(text.length).toBeLessThanOrEqual(1_000);
    expect(text).not.toContain("line 0");
    const secrets = createStderrTail();
    secrets.append("token=supersecretvalue123 failed\nAuthorization: Bearer abcdefghijklmnop\n");
    expect(secrets.text()).not.toContain("supersecretvalue123");
    expect(secrets.text()).not.toContain("abcdefghijklmnop");
    expect(secrets.text()).toContain("failed");
  });

  it("keeps a character whose bytes arrive in two chunks", () => {
    const tail = createStderrTail();
    const bytes = Buffer.from("Kunne ikke starte: ø\n", "utf8");
    const split = bytes.indexOf(0xc3) + 1;
    tail.append(bytes.subarray(0, split));
    tail.append(bytes.subarray(split));

    expect(tail.text()).toBe("Kunne ikke starte: ø");
  });

  it("never shows part of a secret from a line too long to keep", () => {
    const tail = createStderrTail();
    const secret = "s".repeat(6_000);
    tail.append(`token=${secret.slice(0, 3_000)}`);
    tail.append(`${secret.slice(3_000)} failed\nOctant refused to start\n`);

    expect(tail.text()).not.toContain("sss");
    expect(tail.text()).toContain("[long output line omitted]");
    expect(tail.text()).toContain("Octant refused to start");
  });
});

describe("shutdownManagedServer", () => {
  it.each([true, false])(
    "requests native graceful shutdown before choosing a signal fallback (%s)",
    async (accepted) => {
      const child = { exitCode: null, signalCode: null, kill: vi.fn() };
      const requestStop = vi.fn(async () => accepted);
      await shutdownManagedServer(child, { requestStop, waitForExit: async () => true });
      expect(requestStop).toHaveBeenCalledOnce();
      expect(child.kill.mock.calls).toEqual(accepted ? [] : [["SIGTERM"]]);
    },
  );

  it("joins its held child through signal fallback when native stop rejects", async () => {
    const child = { exitCode: null, signalCode: null, kill: vi.fn() };
    const waitForExit = vi.fn(async () => true);
    await shutdownManagedServer(child, {
      requestStop: async () => {
        throw Error("native transport failed");
      },
      waitForExit,
    });
    expect(child.kill.mock.calls).toEqual([["SIGTERM"]]);
    expect(waitForExit).toHaveBeenCalledOnce();
  });

  it("accepts a held child that exits while its native stop request is pending", async () => {
    const child = { exitCode: null as number | null, signalCode: null, kill: vi.fn() };
    const waitForExit = vi.fn(async () => true);
    await shutdownManagedServer(child, {
      requestStop: async () => {
        child.exitCode = 0;
        return false;
      },
      waitForExit,
    });
    expect(child.kill).not.toHaveBeenCalled();
    expect(waitForExit).not.toHaveBeenCalled();
  });

  it("requests graceful termination and does not force-kill an exited child", async () => {
    const child = {
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
      kill: vi.fn(),
    };

    await shutdownManagedServer(child, {
      gracePeriodMs: 100,
      waitForExit: async () => true,
    });

    expect(child.kill.mock.calls).toEqual([["SIGTERM"]]);
  });

  it("escalates from SIGTERM to SIGKILL after the termination window", async () => {
    const child = {
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
      kill: vi.fn(),
    };

    const waitForExit = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await shutdownManagedServer(child, {
      gracePeriodMs: 100,
      forceKillWaitMs: 25,
      waitForExit,
    });

    expect(child.kill.mock.calls).toEqual([["SIGTERM"], ["SIGKILL"]]);
    expect(waitForExit.mock.calls).toEqual([
      [child, 100],
      [child, 25],
    ]);
  });

  it.each([
    ["SIGTERM", vi.fn().mockReturnValue(false), vi.fn()],
    [
      "SIGKILL",
      vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false),
      vi.fn().mockResolvedValue(false),
    ],
  ])("reports typed cleanup failure when %s delivery fails", async (_signal, kill, waitForExit) => {
    const child = { exitCode: null, signalCode: null, kill };

    await expect(
      shutdownManagedServer(child, { gracePeriodMs: 10, forceKillWaitMs: 5, waitForExit }),
    ).rejects.toBeInstanceOf(ManagedServerCleanupFailed);
  });

  it("reports typed cleanup failure when forced exit is not observed", async () => {
    const child = { exitCode: null, signalCode: null, kill: vi.fn().mockReturnValue(true) };

    await expect(
      shutdownManagedServer(child, {
        gracePeriodMs: 10,
        forceKillWaitMs: 5,
        waitForExit: vi.fn().mockResolvedValue(false),
      }),
    ).rejects.toMatchObject({ name: "ManagedServerCleanupFailed", stage: "exit-timeout" });
  });

  it("does nothing when the child already exited", async () => {
    const child = { exitCode: 0, signalCode: null, kill: vi.fn() };

    await shutdownManagedServer(child, { gracePeriodMs: 100, waitForExit: vi.fn() });

    expect(child.kill).not.toHaveBeenCalled();
  });
});

describe("managedServerNeedsStart", () => {
  it("reuses a live managed server and restarts only an absent or exited child", () => {
    expect(managedServerNeedsStart(undefined)).toBe(true);
    expect(managedServerNeedsStart({ exitCode: null, signalCode: null, kill: vi.fn() })).toBe(
      false,
    );
    expect(managedServerNeedsStart({ exitCode: 0, signalCode: null, kill: vi.fn() })).toBe(true);
    expect(managedServerNeedsStart({ exitCode: null, signalCode: "SIGTERM", kill: vi.fn() })).toBe(
      true,
    );
  });
});

describe("createSingleFlight", () => {
  it("shares one deferred operation across concurrent callers and permits a later retry", async () => {
    let release: (() => void) | undefined;
    const deferred = new Promise<void>((resolve) => {
      release = resolve;
    });
    const operation = vi.fn(async () => {
      await deferred;
      return "created";
    });
    const run = createSingleFlight(operation);

    const first = run();
    const second = run();
    expect(operation).toHaveBeenCalledOnce();
    expect(second).toBe(first);

    release?.();
    await expect(Promise.all([first, second])).resolves.toEqual(["created", "created"]);
    await run();
    expect(operation).toHaveBeenCalledTimes(2);
  });
});

describe("forwardStderrWithTail", () => {
  it("keeps capturing host stderr into the tail after the forwarded stderr destination fails with EPIPE", async () => {
    const source = new PassThrough();
    const forwarded: string[] = [];
    let writes = 0;
    const destination = new Writable({
      write(chunk, _encoding, callback) {
        writes += 1;
        if (writes === 1) {
          forwarded.push(Buffer.from(chunk).toString("utf8"));
          callback();
          return;
        }
        callback(Object.assign(new Error("write EPIPE"), { code: "EPIPE", syscall: "write" }));
      },
    });
    // Mirror the process error net absorbing EPIPE on process.stderr.
    destination.on("error", () => undefined);
    const tail = createStderrTail();

    forwardStderrWithTail(source, destination, tail);

    source.write("first line\n");
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(forwarded.join("")).toBe("first line\n");

    // Second write breaks the destination with EPIPE; Node's pipe() unpipes and
    // pauses source, and forwardStderrWithTail must resume source in tail-only mode.
    source.write("line that hits epipe\n");
    await new Promise<void>((resolve) => setImmediate(resolve));

    source.write("fatal crash after parent stderr closed\n");
    source.end();
    await tail.drained(500);

    expect(tail.text()).toContain("first line");
    expect(tail.text()).toContain("line that hits epipe");
    expect(tail.text()).toContain("fatal crash after parent stderr closed");
    expect(destination.listenerCount("error")).toBe(1);
    expect(destination.listenerCount("close")).toBe(0);
  });
});
