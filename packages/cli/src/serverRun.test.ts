import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { isAbsolute } from "node:path";
import {
  CONFIGURATION_FAILURE_EXIT_CODE,
  SUPERVISED_RESTART_EXIT_CODE,
} from "@octant/host-runtime";
import { describe, expect, it, vi } from "vitest";
import {
  resolveServerRunOptions,
  runServerRunCommand,
  defaultCredentialBrokerFactory,
  startSecretServiceCredentialBroker,
  type ServerRunSpawnSpec,
} from "./serverRun";

function makeSignalSource(platform: NodeJS.Platform = "linux") {
  return Object.assign(new EventEmitter(), { platform });
}

describe("runServerRunCommand", () => {
  it("starts the checkout server with the absolute runtime, no PATH lookup of the runtime, and the system certificate store trusted", async () => {
    let captured: { readonly command: string; readonly args: readonly string[] } | undefined;
    await runServerRunCommand({
      env: {},
      spawn: (spec) => {
        captured = spec;
        return { exited: Promise.resolve(0), kill: vi.fn() };
      },
      instanceId: () => "11111111-1111-4111-8111-111111111111",
      bridgeSecret: () => "foreground-bridge-secret",
      credentialBrokerFactory: async () => undefined,
      signalSource: makeSignalSource(),
    });

    expect(captured).toBeDefined();
    expect(isAbsolute(captured!.command)).toBe(true);
    expect(captured!.command).toBe(process.execPath);
    expect(captured!.args).toEqual([
      "--use-system-ca",
      "run",
      "--cwd",
      expect.stringMatching(/\/apps\/server$/),
      "src/main.ts",
    ]);
  });

  it("runs the shared server in the foreground with canonical ownership metadata", async () => {
    let captured:
      | {
          readonly command: string;
          readonly args: readonly string[];
          readonly env: NodeJS.ProcessEnv;
        }
      | undefined;
    const child = {
      exited: Promise.resolve(0),
      kill: vi.fn(),
    };
    const result = await runServerRunCommand({
      env: { OCTANT_DATA_DIR: "/tmp/octant-test", OCTANT_HOST_SUPERVISOR_PID: "123" },
      serverStartCommand: () => ({ command: "server-bin", args: ["serve"] }),
      spawn: (spec) => {
        captured = spec;
        return child;
      },
      instanceId: () => "11111111-1111-4111-8111-111111111111",
      bridgeSecret: () => "foreground-bridge-secret",
      credentialBrokerFactory: async () => undefined,
      signalSource: makeSignalSource(),
    });

    expect(result).toBe(0);
    expect(captured?.env.OCTANT_HOST_SUPERVISOR_PID).toBeUndefined();
    expect(captured).toMatchObject({
      command: "server-bin",
      args: ["serve"],
      env: {
        OCTANT_DATA_DIR: "/tmp/octant-test",
        OCTANT_HOST_SERVICE_MODE: "foreground",
        OCTANT_SERVER_INSTANCE_ID: "11111111-1111-4111-8111-111111111111",
        OCTANT_DESKTOP_BRIDGE_SECRET: "foreground-bridge-secret",
      },
    });
  });

  it("accepts only the documented server-run argument shape", () => {
    expect(resolveServerRunOptions({ port: "14780" }, ["run"])).toEqual({ port: 14780 });
    expect(resolveServerRunOptions({}, ["run"])).toEqual({});
    expect(resolveServerRunOptions({ prot: "14780" }, ["run"])).toBeUndefined();
    expect(resolveServerRunOptions({ port: true }, ["run"])).toBeUndefined();
    expect(resolveServerRunOptions({ port: "not-a-port" }, ["run"])).toBeUndefined();
    expect(resolveServerRunOptions({ port: "0" }, ["run"])).toBeUndefined();
    expect(resolveServerRunOptions({ port: "65536" }, ["run"])).toBeUndefined();
    expect(resolveServerRunOptions({}, ["run", "extra"])).toBeUndefined();
  });

  it.each([
    ["linux", "foreground", 7, false],
    ["linux", "service", 143, true],
    ["linux", "service", 11, true],
    ["darwin", "service", 11, false],
  ] as const)(
    "forwards SIGTERM once and preserves %s %s child exit %i",
    async (platform, mode, code, handlesRepeat) => {
      const signals = makeSignalSource(platform);
      const kill = vi.fn();
      const result = await runServerRunCommand({
        env: { OCTANT_HOST_SERVICE_MODE: mode },
        spawn: () => ({ exited: Promise.resolve(code), kill }),
        serverStartCommand: () => ({ command: "server-bin", args: [] }),
        instanceId: () => "11111111-1111-4111-8111-111111111111",
        credentialBrokerFactory: async () => undefined,
        signalSource: signals,
        afterSpawn: () => {
          expect(signals.emit("SIGTERM")).toBe(true);
          expect(signals.emit("SIGTERM")).toBe(handlesRepeat);
        },
      });

      expect(kill).toHaveBeenCalledOnce();
      expect(kill).toHaveBeenCalledWith("SIGTERM");
      expect(result).toBe(code);
    },
  );

  it.each([
    { firstStop: "before child exit", exitCode: 143 },
    { firstStop: "during broker cleanup", exitCode: 0 },
  ])(
    "handles repeated Linux service stops starting $firstStop",
    async ({ firstStop, exitCode }) => {
      const signals = makeSignalSource();
      const kill = vi.fn();
      const result = await runServerRunCommand({
        env: { OCTANT_HOST_SERVICE_MODE: "service" },
        signalSource: signals,
        spawn: () => ({ exited: Promise.resolve(exitCode), kill }),
        afterSpawn: () => {
          if (firstStop === "before child exit") expect(signals.emit("SIGTERM")).toBe(true);
        },
        credentialBrokerFactory: async () => ({
          url: "http://127.0.0.1:41234/",
          token: "broker-token",
          fetchForTest: async () => new Response(),
          close: async () => {
            if (firstStop === "during broker cleanup") expect(signals.emit("SIGTERM")).toBe(true);
            await Promise.resolve();
            expect(signals.emit("SIGTERM")).toBe(true);
          },
        }),
      });

      expect(result).toBe(exitCode);
      expect(kill).toHaveBeenCalledTimes(firstStop === "before child exit" ? 1 : 0);
      expect(signals.listenerCount("SIGTERM")).toBe(0);
      expect(signals.listenerCount("SIGINT")).toBe(0);
    },
  );

  it("removes service stop listeners even if closing the broker fails", async () => {
    const signals = makeSignalSource();
    const failure = new Error("broker close failed");
    const running = runServerRunCommand({
      env: { OCTANT_HOST_SERVICE_MODE: "service" },
      signalSource: signals,
      spawn: () => ({ exited: Promise.resolve(0), kill: vi.fn() }),
      credentialBrokerFactory: async () => ({
        url: "http://127.0.0.1:41234/",
        token: "broker-token",
        fetchForTest: async () => new Response(),
        close: async () => {
          throw failure;
        },
      }),
    });

    await expect(running).rejects.toBe(failure);
    expect(signals.listenerCount("SIGTERM")).toBe(0);
    expect(signals.listenerCount("SIGINT")).toBe(0);
  });

  it("restarts a crashed foreground server after the calculated backoff", async () => {
    const children = [
      { exited: Promise.resolve(9), kill: vi.fn() },
      { exited: Promise.resolve(0), kill: vi.fn() },
    ];
    const specs: ServerRunSpawnSpec[] = [];
    const spawn = vi.fn((spec: ServerRunSpawnSpec) => {
      specs.push(spec);
      return children.shift() ?? { exited: Promise.resolve(0), kill: vi.fn() };
    });
    const sleep = vi.fn(async () => undefined);
    const writeNotice = vi.fn();
    const result = await runServerRunCommand({
      env: {},
      spawn,
      sleep,
      writeNotice,
      credentialBrokerFactory: async () => undefined,
      signalSource: makeSignalSource(),
      instanceId: vi
        .fn()
        .mockReturnValueOnce("11111111-1111-4111-8111-111111111111")
        .mockReturnValueOnce("22222222-2222-4222-8222-222222222222"),
      bridgeSecret: vi
        .fn()
        .mockReturnValueOnce("first-secret")
        .mockReturnValueOnce("second-secret"),
    });

    expect(result).toBe(0);
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(1_000);
    expect(writeNotice).toHaveBeenCalledWith(
      "Octant server exited with code 9; restarting in 1000ms.",
    );
    expect(specs[0]?.env.OCTANT_SERVER_INSTANCE_ID).not.toBe(
      specs[1]?.env.OCTANT_SERVER_INSTANCE_ID,
    );
    expect(specs[0]?.env.OCTANT_DESKTOP_BRIDGE_SECRET).not.toBe(
      specs[1]?.env.OCTANT_DESKTOP_BRIDGE_SECRET,
    );
  });

  it("stops instead of retrying when host path validation fails", async () => {
    const spawn = vi.fn(() => ({
      exited: Promise.resolve(CONFIGURATION_FAILURE_EXIT_CODE),
      kill: vi.fn(),
    }));
    const sleep = vi.fn(async () => undefined);
    const writeNotice = vi.fn();
    const result = await runServerRunCommand({
      env: { OCTANT_DATA_DIR: "/tmp/octant-unsafe" },
      spawn,
      sleep,
      writeNotice,
      credentialBrokerFactory: async () => undefined,
      signalSource: makeSignalSource(),
      instanceId: () => "11111111-1111-4111-8111-111111111111",
    });

    expect(result).toBe(CONFIGURATION_FAILURE_EXIT_CODE);
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(writeNotice).toHaveBeenCalledTimes(1);
    const notice = String(writeNotice.mock.calls[0]?.[0]);
    expect(notice).toContain("/tmp/octant-unsafe");
    expect(notice).toContain("0700");
    expect(notice).not.toContain("restarting");
  });

  it("settles backoff delay when shutdown is requested after the child has exited", async () => {
    const signals = makeSignalSource();
    let signalSleep: (() => void) | undefined;
    const inSleep = new Promise<void>((resolve) => {
      signalSleep = resolve;
    });
    const spawn = vi.fn(() => ({ exited: Promise.resolve(9), kill: vi.fn() }));
    const sleep = vi.fn(
      () =>
        new Promise<void>(() => {
          signalSleep?.();
        }),
    );
    const running = runServerRunCommand({
      env: {},
      spawn,
      sleep,
      writeNotice: vi.fn(),
      credentialBrokerFactory: async () => undefined,
      signalSource: signals,
    });

    await inSleep;
    signals.emit("SIGTERM");
    await expect(running).resolves.toBe(9);
    expect(spawn).toHaveBeenCalledOnce();
  });

  it("does not restart a foreground server that exits cleanly", async () => {
    const spawn = vi.fn(() => ({ exited: Promise.resolve(0), kill: vi.fn() }));
    const result = await runServerRunCommand({
      env: {},
      spawn,
      credentialBrokerFactory: async () => undefined,
      signalSource: makeSignalSource(),
    });

    expect(result).toBe(0);
    expect(spawn).toHaveBeenCalledOnce();
  });

  it("replaces a service child once on a requested restart and stops on its clean exit", async () => {
    const launches: string[] = [];
    const sleep = vi.fn(async () => undefined);
    const notice = vi.fn();
    const result = await runServerRunCommand({
      env: { OCTANT_HOST_SERVICE_MODE: "service" },
      credentialBrokerFactory: async () => undefined,
      signalSource: makeSignalSource(),
      sleep,
      writeNotice: notice,
      spawn: ({ env }) => {
        if (launches.length > 1) throw new Error("unexpected additional restart");
        launches.push(String(env.OCTANT_SERVER_INSTANCE_ID));
        const code = launches.length === 1 ? SUPERVISED_RESTART_EXIT_CODE : 0;
        const child = spawn(
          process.execPath,
          [
            "-e",
            `process.exit(process.env.OCTANT_HOST_SUPERVISOR_PID === String(process.ppid) ? ${code} : 1)`,
          ],
          {
            env,
            stdio: "ignore",
            timeout: 5000,
          },
        );
        return {
          exited: once(child, "exit").then(([exit]) => exit ?? 1),
          kill: (signal) => child.kill(signal),
        };
      },
    });
    expect(result).toBe(0);
    expect(launches).toHaveLength(2);
    expect(new Set(launches).size).toBe(2);
    expect(sleep).not.toHaveBeenCalled();
    expect(notice).not.toHaveBeenCalled();
  });

  it("honors supervisor shutdown even if the child concurrently requested restart", async () => {
    const signals = makeSignalSource();
    const spawn = vi.fn(() => ({
      exited: Promise.resolve(SUPERVISED_RESTART_EXIT_CODE),
      kill: vi.fn(),
    }));
    const result = await runServerRunCommand({
      env: { OCTANT_HOST_SERVICE_MODE: "service" },
      spawn,
      credentialBrokerFactory: async () => undefined,
      signalSource: signals,
      afterSpawn: () => void signals.emit("SIGTERM"),
    });
    expect(result).toBe(0);
    expect(spawn).toHaveBeenCalledOnce();
  });

  it("does not restart a foreground server after Ctrl-C requests shutdown", async () => {
    const signals = makeSignalSource();
    const spawn = vi.fn(() => ({ exited: Promise.resolve(7), kill: vi.fn() }));
    const result = await runServerRunCommand({
      env: {},
      spawn,
      credentialBrokerFactory: async () => undefined,
      signalSource: signals,
      afterSpawn: () => void signals.emit("SIGINT"),
    });

    expect(result).toBe(7);
    expect(spawn).toHaveBeenCalledOnce();
  });

  it.each([
    ["foreground", 11],
    ["service", 143],
  ] as const)("returns %s exit %i after repeated crashes reach the cap", async (mode, code) => {
    const spawn = vi.fn(() => ({ exited: Promise.resolve(code), kill: vi.fn() }));
    const sleep = vi.fn(async () => undefined);
    const result = await runServerRunCommand({
      env: { OCTANT_HOST_SERVICE_MODE: mode },
      spawn,
      sleep,
      writeNotice: vi.fn(),
      credentialBrokerFactory: async () => undefined,
      signalSource: makeSignalSource(),
    });

    expect(result).toBe(code);
    expect(spawn).toHaveBeenCalledTimes(6);
  });

  it("passes a Linux broker pair to the child and closes it after exit", async () => {
    if (process.platform !== "linux") return;
    let captured: ServerRunSpawnSpec | undefined;
    const close = vi.fn(async () => undefined);
    const result = await runServerRunCommand({
      env: {
        OCTANT_CREDENTIAL_BROKER_URL: "stale",
        OCTANT_CREDENTIAL_BROKER_TOKEN: "stale",
      },
      spawn: (spec) => {
        captured = spec;
        return { exited: Promise.resolve(0), kill: vi.fn() };
      },
      credentialBrokerFactory: async () => ({
        url: "http://127.0.0.1:41234/",
        token: "broker-token",
        close,
        fetchForTest: async () => new Response(),
      }),
      signalSource: makeSignalSource(),
    });

    expect(result).toBe(0);
    expect(captured?.env.OCTANT_CREDENTIAL_BROKER_URL).toBe("http://127.0.0.1:41234/");
    expect(captured?.env.OCTANT_CREDENTIAL_BROKER_TOKEN).toBe("broker-token");
    expect(close).toHaveBeenCalledOnce();
  });

  it("passes no broker environment when Linux has no usable secret store", async () => {
    if (process.platform !== "linux") return;
    let captured: ServerRunSpawnSpec | undefined;
    await runServerRunCommand({
      env: {
        OCTANT_CREDENTIAL_BROKER_URL: "stale",
        OCTANT_CREDENTIAL_BROKER_TOKEN: "stale",
      },
      spawn: (spec) => {
        captured = spec;
        return { exited: Promise.resolve(0), kill: vi.fn() };
      },
      credentialBrokerFactory: async () => undefined,
      signalSource: makeSignalSource(),
    });

    expect(captured?.env).not.toHaveProperty("OCTANT_CREDENTIAL_BROKER_URL");
    expect(captured?.env).not.toHaveProperty("OCTANT_CREDENTIAL_BROKER_TOKEN");
  });

  it("starts the Linux broker even when no keyring is running yet, and none elsewhere", async () => {
    const broker = await defaultCredentialBrokerFactory("linux");
    try {
      expect(broker?.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+/);
    } finally {
      await broker?.close();
    }
    await expect(defaultCredentialBrokerFactory("darwin")).resolves.toBeUndefined();
  });

  it("keeps public links' owner secrets in the Linux broker it starts", async () => {
    const namespaces: string[] = [];
    const broker = await startSecretServiceCredentialBroker(
      (options = {}) => {
        namespaces.push(options.namespace ?? "provider");
        const values = new Map<string, string>();
        return {
          set: async (id, value) => void values.set(id, value),
          has: async (id) => values.has(id),
          resolve: async (id) => values.get(id) ?? "",
          delete: async (id) => void values.delete(id),
        };
      },
      undefined,
      randomUUID(),
    );
    try {
      const response = await broker.fetchForTest(
        new Request(new URL("/v1/canvas-public-share-secrets/set", broker.url), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-credential-broker-token": broker.token,
          },
          body: JSON.stringify({ credentialRef: randomUUID(), credential: "owner-secret" }),
        }),
      );
      expect(response.status).toBe(200);
      expect(namespaces).toContain("canvas-public-share-secret");
      expect(namespaces).toContain("push-platform-credential");
      expect(namespaces).toContain("connect-key");
      expect(namespaces).toContain("cloud-document");
      expect(namespaces).toContain("storage-vault-key");
      expect(namespaces).toContain("storage-account-credential");
    } finally {
      await broker.close();
    }
  });
});
