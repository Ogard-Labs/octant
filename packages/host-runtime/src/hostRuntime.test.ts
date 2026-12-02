import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import {
  chmod,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

const openMock = vi.hoisted(() => vi.fn());
const renameMock = vi.hoisted(() => vi.fn());

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  openMock.mockImplementation(actual.open);
  renameMock.mockImplementation(actual.rename);
  return { ...actual, open: openMock, rename: renameMock };
});

import {
  clearHostRuntimeProjections,
  HostRuntimePathError,
  makeHostRuntimeDirectoryPrivate,
  acquireHostRuntimeOwner,
  HostRuntimeOwnershipError,
  decodeOwnerReceipt,
  decodeHostInfoReceipt,
  encodeOwnerReceipt,
  encodeHostInfoReceipt,
  formatHostRuntimeError,
  CONFIGURATION_FAILURE_EXIT_CODE,
  prepareHostRuntimePaths,
  readHostInfoReceipt,
  readHostRuntimeProcessStart,
  redactHostRuntimeText,
  resolveHostRuntimePaths,
  startupFailureExitCode,
  writeHostInfoReceipt,
  type HostRuntimeOwner,
} from "./index";

const owners: HostRuntimeOwner[] = [];
const temporaryRoots: string[] = [];
const filesystemTestPlatform: NodeJS.Platform = process.platform === "darwin" ? "darwin" : "linux";

afterEach(async () => {
  renameMock.mockImplementation(
    (await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises")).rename,
  );
  await Promise.all(owners.splice(0).map((owner) => owner.release()));
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("host runtime paths", () => {
  it("preserves the canonical macOS desktop data directory", () => {
    const paths = resolveHostRuntimePaths({
      env: {},
      platform: "darwin",
      home: "/Users/example",
      temporaryDirectory: "/private/var/folders/runtime",
      uid: 501,
    });

    expect(paths.dataDirectory).toBe("/Users/example/Library/Application Support/Octant");
    expect(paths.configDirectory).toBe("/Users/example/Library/Application Support/Octant/config");
    expect(paths.stateDirectory).toBe("/Users/example/Library/Application Support/Octant");
    expect(paths.logsDirectory).toBe("/Users/example/Library/Logs/Octant");
    expect(paths.ownerReceiptPath).toBe(
      "/Users/example/Library/Application Support/Octant/run/owner.json",
    );
    expect(paths.runtimeDirectory).toBe("/private/tmp/octant-501");
    expect(paths.socketPath.startsWith("/private/tmp/octant-501/")).toBe(true);
    expect(Buffer.byteLength(paths.socketPath)).toBeLessThanOrEqual(103);
  });

  it("writes the service log to its own folder when OCTANT_LOGS_DIR names one", () => {
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_LOGS_DIR: "/Users/example/Library/Logs/Octant Nightly" },
      platform: "darwin",
      home: "/Users/example",
      temporaryDirectory: "/private/var/folders/runtime",
      uid: 501,
    });
    expect(paths.logsDirectory).toBe("/Users/example/Library/Logs/Octant Nightly");
    expect(paths.serviceLogPath).toBe("/Users/example/Library/Logs/Octant Nightly/service.log");
    expect(() =>
      resolveHostRuntimePaths({
        env: { OCTANT_LOGS_DIR: "relative/logs" },
        platform: "darwin",
        home: "/Users/example",
        temporaryDirectory: "/private/var/folders/runtime",
        uid: 501,
      }),
    ).toThrow();
  });

  it("uses safe Linux XDG defaults without requiring OCTANT_DATA_DIR", () => {
    const paths = resolveHostRuntimePaths({
      env: {},
      platform: "linux",
      home: "/home/example",
      temporaryDirectory: "/tmp",
      uid: 1000,
    });

    expect(paths.dataDirectory).toBe("/home/example/.local/share/octant");
    expect(paths.configDirectory).toBe("/home/example/.config/octant");
    expect(paths.stateDirectory).toBe("/home/example/.local/state/octant");
    expect(paths.logsDirectory).toBe("/home/example/.local/state/octant/logs");
    expect(paths.runtimeDirectory).toBe("/tmp/octant-1000");
    expect(paths.ownerReceiptPath).toBe("/home/example/.local/share/octant/run/owner.json");
  });

  it("keeps owner identity and receipt placement stable for the same implicit or explicit data directory", () => {
    const implicit = resolveHostRuntimePaths({
      env: { XDG_DATA_HOME: "/home/example/.local/share" },
      platform: "linux",
      home: "/home/example",
      temporaryDirectory: "/tmp",
      uid: 1000,
    });
    const explicit = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: implicit.dataDirectory },
      platform: "linux",
      home: "/home/example",
      temporaryDirectory: "/tmp",
      uid: 1000,
    });

    expect(explicit.socketPath).toBe(implicit.socketPath);
    expect(explicit.ownerReceiptPath).toBe(implicit.ownerReceiptPath);
  });

  it.runIf(process.platform === "darwin")(
    "creates and canonicalizes a missing macOS data directory before deriving owner identity",
    async () => {
      const runtimeBase = await realpath(tmpdir());
      const root = await mkdtemp(join(runtimeBase, "Octant-Path-Case-"));
      temporaryRoots.push(root);
      const canonicalData = join(root, "CanonicalData");
      const aliasData = join(root, "canonicaldata");
      const canonical = resolveHostRuntimePaths({
        env: { OCTANT_DATA_DIR: canonicalData },
        platform: "darwin",
        home: "/Users/example",
        temporaryDirectory: runtimeBase,
        uid: process.getuid?.() ?? 501,
      });
      const aliased = resolveHostRuntimePaths({
        env: { OCTANT_DATA_DIR: aliasData },
        platform: "darwin",
        home: "/Users/example",
        temporaryDirectory: runtimeBase,
        uid: process.getuid?.() ?? 501,
      });

      expect(aliased.dataDirectory).toBe(canonical.dataDirectory);
      expect(aliased.socketPath).toBe(canonical.socketPath);
    },
  );

  it("uses a stable per-user Linux runtime root instead of caller XDG state", () => {
    const paths = resolveHostRuntimePaths({
      env: { XDG_RUNTIME_DIR: "/run/user/1000" },
      platform: "linux",
      home: "/home/example",
      temporaryDirectory: "/tmp",
      uid: 1000,
    });
    expect(paths.runtimeBaseDirectory).toBe("/tmp");
    expect(paths.runtimeDirectory).toBe("/tmp/octant-1000");
    expect(paths.runtimeBaseIsExternal).toBe(false);
  });

  it("derives one per-user runtime root across different caller environments", () => {
    const shared = {
      platform: "linux" as const,
      home: "/home/example",
      uid: 1000,
    };
    const desktop = resolveHostRuntimePaths({
      ...shared,
      env: { OCTANT_DATA_DIR: "/home/example/octant-data" },
      temporaryDirectory: "/tmp/desktop-environment",
    });
    const foregroundServer = resolveHostRuntimePaths({
      ...shared,
      env: {
        OCTANT_DATA_DIR: "/home/example/octant-data",
        XDG_RUNTIME_DIR: "/run/user/1000",
      },
      temporaryDirectory: "/tmp/server-environment",
    });

    expect(foregroundServer.runtimeDirectory).toBe(desktop.runtimeDirectory);
    expect(foregroundServer.socketPath).toBe(desktop.socketPath);
    expect(foregroundServer.controlSecretPath).toBe(desktop.controlSecretPath);
  });

  it.each([
    ["OCTANT_DATA_DIR", "relative/data"],
    ["XDG_DATA_HOME", "relative/data"],
    ["XDG_CONFIG_HOME", " /home/example/.config"],
    ["XDG_STATE_HOME", ""],
  ])("rejects an unsafe %s path", (name, value) => {
    expect(() =>
      resolveHostRuntimePaths({
        env: { [name]: value },
        platform: "linux",
        home: "/home/example",
        temporaryDirectory: "/tmp",
        uid: 1000,
      }),
    ).toThrow(HostRuntimePathError);
  });

  it.runIf(process.platform === "darwin")(
    "accepts existing Octant state in the canonical macOS directory",
    async () => {
      const runtimeBase = await realpath(tmpdir());
      const root = await mkdtemp(join(runtimeBase, ".octant-host-paths-"));
      temporaryRoots.push(root);
      const home = join(root, "home");
      const canonical = join(home, "Library", "Application Support", "Octant");
      await mkdir(canonical, { recursive: true, mode: 0o700 });
      await writeFile(join(canonical, "octant.sqlite3"), "octant");
      const paths = resolveHostRuntimePaths({
        env: {},
        platform: "darwin",
        home,
        temporaryDirectory: runtimeBase,
        uid: process.getuid?.() ?? 501,
      });

      await expect(prepareHostRuntimePaths(paths)).resolves.toBeUndefined();
    },
  );

  it("creates user-private directories and rejects symlink components", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-host-safe-"));
    temporaryRoots.push(root);
    const realData = join(root, "real-data");
    const linkedData = join(root, "linked-data");
    await mkdir(realData, { mode: 0o700 });
    await symlink(realData, linkedData);
    const unsafe = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: linkedData },
      platform: "linux",
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await expect(prepareHostRuntimePaths(unsafe)).rejects.toMatchObject({
      code: "unsafe-symlink",
    });

    const safe = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "safe-data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(safe);
    expect((await lstat(safe.dataDirectory)).mode & 0o777).toBe(0o700);
    expect((await lstat(safe.runtimeDirectory)).mode & 0o777).toBe(0o700);
  });

  it("rejects an existing data directory that is accessible to group or other users", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-host-mode-"));
    temporaryRoots.push(root);
    const dataDirectory = join(root, "data");
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: dataDirectory },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    await chmod(dataDirectory, 0o755);
    await expect(prepareHostRuntimePaths(paths)).rejects.toMatchObject({
      name: "HostRuntimePathError",
      code: "unsafe-mode",
      path: paths.dataDirectory,
      message: "Octant runtime paths must not be accessible to group or other users.",
    });
  });

  it("makes the person's own too-open data folder private, after which the unchanged check passes", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-host-private-"));
    temporaryRoots.push(root);
    const dataDirectory = join(root, "data");
    const uid = process.getuid?.() ?? 1000;
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: dataDirectory },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid,
    });
    await prepareHostRuntimePaths(paths);
    await chmod(dataDirectory, 0o755);

    await expect(makeHostRuntimeDirectoryPrivate(paths.dataDirectory, uid)).resolves.toEqual({
      status: "made-private",
      path: paths.dataDirectory,
    });
    expect((await lstat(paths.dataDirectory)).mode & 0o777).toBe(0o700);
    await expect(prepareHostRuntimePaths(paths)).resolves.toBeUndefined();
  });

  it("refuses to change a folder that is another account's or reached through a symbolic link", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-host-private-refused-"));
    temporaryRoots.push(root);
    const realData = join(root, "real-data");
    const linkedData = join(root, "linked-data");
    await mkdir(realData, { mode: 0o755 });
    await chmod(realData, 0o755);
    await symlink(realData, linkedData);
    const uid = process.getuid?.() ?? 1000;

    await expect(makeHostRuntimeDirectoryPrivate(linkedData, uid)).resolves.toMatchObject({
      status: "refused",
      reason: "symbolic-link",
    });
    await expect(makeHostRuntimeDirectoryPrivate(realData, uid + 1)).resolves.toMatchObject({
      status: "refused",
      reason: "not-yours",
    });
    expect((await lstat(realData)).mode & 0o777).toBe(0o755);
  });
});

describe("owner receipts and redaction", () => {
  const receipt = {
    schemaVersion: 1 as const,
    hostId: "11111111-1111-4111-8111-111111111111",
    instanceId: "22222222-2222-4222-8222-222222222222",
    endpoint: "/tmp/octant-1000/owner.sock",
    pid: 1234,
    processStart: "987654",
    serverVersion: "1.2.3",
    wireVersion: "1",
    serviceMode: "foreground" as const,
    nonceDigest: "a".repeat(64),
    createdAt: "2026-08-09T10:00:00.000Z",
  };

  it("round-trips the bounded versioned owner receipt", () => {
    expect(decodeOwnerReceipt(encodeOwnerReceipt(receipt))).toEqual(receipt);
  });

  it("rejects unknown versions and unbounded or malformed fields", () => {
    expect(() => decodeOwnerReceipt(JSON.stringify({ ...receipt, schemaVersion: 2 }))).toThrow();
    expect(() => decodeOwnerReceipt(JSON.stringify({ ...receipt, pid: 0 }))).toThrow();
    expect(() =>
      decodeOwnerReceipt(JSON.stringify({ ...receipt, endpoint: "x".repeat(500) })),
    ).toThrow();
  });

  it("redacts authority secrets and sensitive structured values", () => {
    const text = redactHostRuntimeText(
      "authorization=Bearer abc bridgeSecret=hunter2 controlNonce=private api_key=sk-secret",
    );
    expect(text).not.toContain("abc");
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("private");
    expect(text).not.toContain("sk-secret");
    expect(text.match(/\[REDACTED\]/g)?.length).toBe(4);
  });

  it("redacts quoted JSON secret values before startup errors reach service logs", () => {
    const text = formatHostRuntimeError(
      new Error(
        'startup failed: {"token":"sk-live-secret","password":"hunter2","nested":{"api_key":"nested-secret"}}',
      ),
    );

    expect(text).not.toContain("sk-live-secret");
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("nested-secret");
  });

  it("formats typed path failures without exposing the private path", () => {
    const privatePath = "/Users/private/Library/Application Support/Octant";
    const output = formatHostRuntimeError(
      new HostRuntimePathError(
        "invalid-path",
        `Octant could not canonicalize its data directory: EACCES: ${privatePath}`,
        privatePath,
      ),
    );

    expect(output).toBe("Octant host path validation failed (invalid-path).");
    expect(output).not.toContain(privatePath);
  });

  it("names the artifact path and next step when ownership fails", () => {
    const output = formatHostRuntimeError(
      new HostRuntimeOwnershipError(
        "owner-unhealthy",
        "Octant found an unreachable owner socket without a valid receipt.",
        "/tmp/octant-501/abc.sock",
      ),
    );

    expect(output).toContain("owner-unhealthy");
    expect(output).toContain("/tmp/octant-501/abc.sock");
    expect(output).toContain("Start Octant again");
  });

  it("reports a path validation failure as a configuration failure, not a crash", () => {
    expect(
      startupFailureExitCode(
        new HostRuntimePathError("unsafe-mode", "Octant requires mode 0700", "/tmp/octant"),
      ),
    ).toBe(CONFIGURATION_FAILURE_EXIT_CODE);
    expect(startupFailureExitCode(new Error("the store could not be opened"))).toBe(1);
    expect(startupFailureExitCode("not an error")).toBe(1);
  });

  it("reads a stable process-start fact for the current supported host", async () => {
    const first = await readHostRuntimeProcessStart(process.pid);
    expect(first).toMatch(/^(darwin|linux):/);
    expect(await readHostRuntimeProcessStart(process.pid)).toBe(first);
  });

  it("keeps process-start identity stable across timezone changes", async () => {
    const previousTimezone = process.env.TZ;
    try {
      process.env.TZ = "UTC";
      const utc = await readHostRuntimeProcessStart(process.pid);
      process.env.TZ = "America/Los_Angeles";
      expect(await readHostRuntimeProcessStart(process.pid)).toBe(utc);
    } finally {
      if (previousTimezone === undefined) delete process.env.TZ;
      else process.env.TZ = previousTimezone;
    }
  });
});

describe("host-info projection", () => {
  const receipt = {
    schemaVersion: 1 as const,
    hostId: "11111111-1111-4111-8111-111111111111",
    instanceId: "22222222-2222-4222-8222-222222222222",
    url: "http://127.0.0.1:13773/",
    controlEndpoint: "/tmp/octant-1000/owner.sock",
    serviceMode: "foreground" as const,
    serverVersion: "1.2.3",
    wireVersion: "1",
    updatedAt: "2026-08-09T10:00:00.000Z",
  };

  it("round-trips a strict versioned host-info receipt", () => {
    expect(decodeHostInfoReceipt(encodeHostInfoReceipt(receipt))).toEqual(receipt);
    expect(() => decodeHostInfoReceipt(JSON.stringify({ ...receipt, schemaVersion: 2 }))).toThrow();
  });

  it("writes host-info atomically with owner-only permissions", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-host-info-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    await writeHostInfoReceipt(paths, { ...receipt, controlEndpoint: paths.socketPath });
    expect(await readHostInfoReceipt(paths)).toEqual({
      ...receipt,
      controlEndpoint: paths.socketPath,
    });
    expect((await lstat(paths.hostInfoPath)).mode & 0o777).toBe(0o600);
  });

  it("clears only the projections published by the releasing owner", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-projection-cleanup-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: process.platform === "win32" ? "linux" : process.platform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    const bridgeSecret = "owner-bridge-secret";
    const instanceId = "22222222-2222-4222-8222-222222222222";
    await writeFile(paths.bridgeSecretPath, `${bridgeSecret}\n`, { mode: 0o600 });
    await writeHostInfoReceipt(paths, {
      schemaVersion: 1,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId,
      url: "http://127.0.0.1:13773/",
      controlEndpoint: paths.socketPath,
      serviceMode: "foreground",
      serverVersion: "1.2.3",
      wireVersion: "1",
      updatedAt: "2026-08-09T10:00:00.000Z",
    });

    await clearHostRuntimeProjections(paths, {
      instanceId: "33333333-3333-4333-8333-333333333333",
      bridgeSecret: "replacement-secret",
    });
    expect(await readFile(paths.bridgeSecretPath, "utf8")).toBe(`${bridgeSecret}\n`);
    expect((await lstat(paths.hostInfoPath)).isFile()).toBe(true);

    await clearHostRuntimeProjections(paths, { instanceId, bridgeSecret });
    await expect(lstat(paths.bridgeSecretPath)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(lstat(paths.hostInfoPath)).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("single owner control socket", () => {
  it("uses the bound socket as the fresh-start arbiter before publishing authority", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-owner-race-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: process.platform === "win32" ? "linux" : process.platform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);

    const first = await acquireHostRuntimeOwner({
      paths,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "22222222-2222-4222-8222-222222222222",
      serverVersion: "1.2.3",
      wireVersion: "1",
      serviceMode: "foreground",
      processStart: "123456",
      afterSocketBound: async () => {
        expect((await lstat(paths.socketPath)).isSocket()).toBe(true);
        await expect(lstat(paths.controlSecretPath)).rejects.toMatchObject({ code: "ENOENT" });
      },
    });
    expect(first.kind).toBe("owner");
    if (first.kind === "owner") owners.push(first);
  });

  it("makes a simultaneous fresh-start competitor attach to the socket winner", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-owner-simultaneous-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: process.platform === "win32" ? "linux" : process.platform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);

    let announceBound!: () => void;
    let releaseWinner!: () => void;
    const bound = new Promise<void>((resolve) => {
      announceBound = resolve;
    });
    const holdWinner = new Promise<void>((resolve) => {
      releaseWinner = resolve;
    });
    const firstPromise = acquireHostRuntimeOwner({
      paths,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "22222222-2222-4222-8222-222222222222",
      serverVersion: "1.2.3",
      wireVersion: "1",
      serviceMode: "foreground",
      processStart: "123456",
      afterSocketBound: async () => {
        announceBound();
        await holdWinner;
      },
    });
    await bound;
    const secondPromise = acquireHostRuntimeOwner({
      paths,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "33333333-3333-4333-8333-333333333333",
      serverVersion: "1.2.3",
      wireVersion: "1",
      serviceMode: "foreground",
      processStart: "123457",
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    releaseWinner();

    const [first, second] = await Promise.all([firstPromise, secondPromise]);
    expect(first.kind).toBe("owner");
    if (first.kind === "owner") owners.push(first);
    expect(second).toMatchObject({
      kind: "attached",
      owner: { instanceId: "22222222-2222-4222-8222-222222222222" },
    });
  });

  it("never quarantines an initializing owner that rejects a stale receipt secret", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-owner-stale-authority-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: process.platform === "win32" ? "linux" : process.platform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    const staleSecret = "stale-owner-secret";
    await writeFile(paths.controlSecretPath, staleSecret, { mode: 0o600 });
    await writeFile(
      paths.ownerReceiptPath,
      encodeOwnerReceipt({
        schemaVersion: 1,
        hostId: "11111111-1111-4111-8111-111111111111",
        instanceId: "22222222-2222-4222-8222-222222222222",
        endpoint: paths.socketPath,
        pid: 999_999,
        processStart: "dead-owner",
        serverVersion: "1.2.2",
        wireVersion: "1",
        serviceMode: "foreground",
        nonceDigest: createHash("sha256").update(staleSecret).digest("hex"),
        createdAt: "2026-08-09T10:00:00.000Z",
      }),
      { mode: 0o600 },
    );
    let announceBound!: () => void;
    let continueOwner!: () => void;
    const bound = new Promise<void>((resolve) => {
      announceBound = resolve;
    });
    const holdOwner = new Promise<void>((resolve) => {
      continueOwner = resolve;
    });
    const ownerPromise = acquireHostRuntimeOwner({
      paths,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "33333333-3333-4333-8333-333333333333",
      serverVersion: "1.2.3",
      wireVersion: "1",
      serviceMode: "foreground",
      processStart: "new-owner",
      afterSocketBound: async () => {
        announceBound();
        await holdOwner;
      },
    });
    await bound;

    await expect(
      acquireHostRuntimeOwner({
        paths,
        hostId: "11111111-1111-4111-8111-111111111111",
        instanceId: "44444444-4444-4444-8444-444444444444",
        serverVersion: "1.2.3",
        wireVersion: "1",
        serviceMode: "foreground",
        processStart: "competitor",
        processAlive: () => false,
      }),
    ).rejects.toMatchObject({ code: "owner-unhealthy" });

    continueOwner();
    const owner = await ownerPromise;
    expect(owner.kind).toBe("owner");
    if (owner.kind === "owner") owners.push(owner);
  });

  it("binds before persistence and makes a competitor attach", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-owner-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: process.platform === "win32" ? "linux" : process.platform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    let persistenceOpened = false;
    let stopRequested = false;
    const first = await acquireHostRuntimeOwner({
      paths,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "22222222-2222-4222-8222-222222222222",
      serverVersion: "1.2.3",
      wireVersion: "1",
      serviceMode: "foreground",
      processStart: "123456",
      beforePersistence: () => {
        expect(persistenceOpened).toBe(false);
        persistenceOpened = true;
      },
      onStopRequested: () => {
        stopRequested = true;
      },
    });
    expect(first.kind).toBe("owner");
    if (first.kind !== "owner") throw new Error("expected owner");
    owners.push(first);
    expect(persistenceOpened).toBe(true);

    const second = await acquireHostRuntimeOwner({
      paths,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "33333333-3333-4333-8333-333333333333",
      serverVersion: "1.2.3",
      wireVersion: "1",
      serviceMode: "foreground",
      processStart: "123457",
    });
    expect(second).toMatchObject({
      kind: "attached",
      owner: {
        instanceId: "22222222-2222-4222-8222-222222222222",
        serviceMode: "foreground",
      },
    });
    if (second.kind !== "attached") throw new Error("expected attachment");
    expect(await second.requestStop()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(stopRequested).toBe(true);
  });

  it.each([
    ["host identity", "99999999-9999-4999-8999-999999999999", "1"],
    ["wire version", "11111111-1111-4111-8111-111111111111", "2"],
  ])("rejects attachment to an incompatible %s", async (_fact, hostId, wireVersion) => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-owner-incompatible-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: process.platform === "win32" ? "linux" : process.platform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    const first = await acquireHostRuntimeOwner({
      paths,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "22222222-2222-4222-8222-222222222222",
      serverVersion: "1.2.3",
      wireVersion: "1",
      serviceMode: "foreground",
      processStart: "123456",
    });
    if (first.kind !== "owner") throw new Error("expected owner");
    owners.push(first);

    await expect(
      acquireHostRuntimeOwner({
        paths,
        hostId,
        instanceId: "33333333-3333-4333-8333-333333333333",
        serverVersion: "1.2.3",
        wireVersion,
        serviceMode: "foreground",
        processStart: "123457",
      }),
    ).rejects.toMatchObject({ code: "owner-incompatible" });
  });

  it("preserves a changed control secret when the old owner releases", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-owner-release-race-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: process.platform === "win32" ? "linux" : process.platform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    const first = await acquireHostRuntimeOwner({
      paths,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "22222222-2222-4222-8222-222222222222",
      serverVersion: "1.2.3",
      wireVersion: "1",
      serviceMode: "foreground",
      processStart: "123456",
    });
    if (first.kind !== "owner") throw new Error("expected owner");
    owners.push(first);

    // A replacement can reuse the same pathname and inode. Cleanup must only
    // remove the exact authority artifact that this owner published.
    await writeFile(paths.controlSecretPath, "replacement-secret\n", { mode: 0o600 });
    await chmod(paths.controlSecretPath, 0o600);

    await first.release();
    expect((await lstat(paths.controlSecretPath)).isFile()).toBe(true);
    expect(await readFile(paths.controlSecretPath, "utf8")).toBe("replacement-secret\n");
    await unlink(paths.controlSecretPath);
  });

  it("removes newly created authority artifacts when writing the secret fails", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-owner-secret-write-failure-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: process.platform === "win32" ? "linux" : process.platform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);

    const defaultOpen = openMock.getMockImplementation();
    if (defaultOpen === undefined) throw new Error("expected the open mock implementation");
    openMock.mockImplementation(async (...args) => {
      const handle = await defaultOpen(...args);
      if (args[0] !== paths.controlSecretPath) return handle;
      return {
        close: handle.close.bind(handle),
        stat: handle.stat.bind(handle),
        writeFile: async (...writeArgs: unknown[]) => {
          await handle.writeFile(...(writeArgs as Parameters<typeof handle.writeFile>));
          throw new Error("simulated secret write failure");
        },
      } as unknown as typeof handle;
    });
    try {
      await expect(
        acquireHostRuntimeOwner({
          paths,
          hostId: "11111111-1111-4111-8111-111111111111",
          instanceId: "22222222-2222-4222-8222-222222222222",
          serverVersion: "1.2.3",
          wireVersion: "1",
          serviceMode: "foreground",
          processStart: "123456",
        }),
      ).rejects.toMatchObject({ code: "unsafe-owner-artifact" });
    } finally {
      openMock.mockImplementation(defaultOpen);
    }

    await expect(lstat(paths.socketPath)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(lstat(paths.controlSecretPath)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("never replaces an ambiguous non-socket owner path", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-owner-node-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    await writeFile(paths.socketPath, "not a socket", { mode: 0o600 });
    await chmod(paths.socketPath, 0o600);

    await expect(
      acquireHostRuntimeOwner({
        paths,
        hostId: "11111111-1111-4111-8111-111111111111",
        instanceId: "22222222-2222-4222-8222-222222222222",
        serverVersion: "1.2.3",
        wireVersion: "1",
        serviceMode: "foreground",
        processStart: "123456",
      }),
    ).rejects.toMatchObject({ code: "ambiguous-owner-node" });
    expect(await readFile(paths.socketPath, "utf8")).toBe("not a socket");
  });

  it("quarantines a proven stale socket before binding a replacement owner", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-stale-owner-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    const stalePid = await leaveStaleSocket(paths.socketPath);
    const secret = "stale-control-secret";
    const staleReceipt = {
      schemaVersion: 1 as const,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "22222222-2222-4222-8222-222222222222",
      endpoint: paths.socketPath,
      pid: stalePid,
      processStart: "stale-start",
      serverVersion: "1.2.2",
      wireVersion: "1",
      serviceMode: "foreground" as const,
      nonceDigest: createHash("sha256").update(secret).digest("hex"),
      createdAt: "2026-08-09T10:00:00.000Z",
    };
    await writeFile(paths.controlSecretPath, secret, { mode: 0o600 });
    await writeFile(paths.ownerReceiptPath, encodeOwnerReceipt(staleReceipt), { mode: 0o600 });

    const replacement = await acquireHostRuntimeOwner({
      paths,
      hostId: staleReceipt.hostId,
      instanceId: "33333333-3333-4333-8333-333333333333",
      serverVersion: "1.2.3",
      wireVersion: "1",
      serviceMode: "foreground",
      processStart: "replacement-start",
      processAlive: () => false,
    });
    expect(replacement.kind).toBe("owner");
    if (replacement.kind === "owner") owners.push(replacement);
  });

  it("recovers a socket left by a dead owner without the attachment grace period", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-stale-owner-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    // A child bound the socket and exited: a real socket file with nothing
    // listening and a pid the live-process check reports dead.
    const stalePid = await leaveStaleSocket(paths.socketPath);
    const secret = "stale-control-secret";
    const staleReceipt = {
      schemaVersion: 1 as const,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "22222222-2222-4222-8222-222222222222",
      endpoint: paths.socketPath,
      pid: stalePid,
      processStart: "stale-start",
      serverVersion: "1.2.2",
      wireVersion: "1",
      serviceMode: "foreground" as const,
      nonceDigest: createHash("sha256").update(secret).digest("hex"),
      createdAt: "2026-08-09T10:00:00.000Z",
    };
    await writeFile(paths.controlSecretPath, secret, { mode: 0o600 });
    await writeFile(paths.ownerReceiptPath, encodeOwnerReceipt(staleReceipt), { mode: 0o600 });

    const started = performance.now();
    const replacement = await acquireHostRuntimeOwner({
      paths,
      hostId: staleReceipt.hostId,
      instanceId: "33333333-3333-4333-8333-333333333333",
      serverVersion: "1.2.3",
      wireVersion: "1",
      serviceMode: "foreground",
      processStart: "replacement-start",
    });
    const elapsed = performance.now() - started;
    expect(replacement.kind).toBe("owner");
    if (replacement.kind === "owner") owners.push(replacement);
    // The wait this path used to pay is fifty attach tries a heartbeat apart;
    // a provably dead socket answers in single-digit milliseconds.
    expect(elapsed).toBeLessThan(500);
  });

  it("recovers stale authority when data and runtime directories are on different filesystems", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-stale-owner-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    const stalePid = await leaveStaleSocket(paths.socketPath);
    const secret = "stale-control-secret";
    const staleReceipt = {
      schemaVersion: 1 as const,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "22222222-2222-4222-8222-222222222222",
      endpoint: paths.socketPath,
      pid: stalePid,
      processStart: "stale-start",
      serverVersion: "1.2.2",
      wireVersion: "1",
      serviceMode: "foreground" as const,
      nonceDigest: createHash("sha256").update(secret).digest("hex"),
      createdAt: "2026-08-09T10:00:00.000Z",
    };
    await writeFile(paths.controlSecretPath, secret, { mode: 0o600 });
    await writeFile(paths.ownerReceiptPath, encodeOwnerReceipt(staleReceipt), { mode: 0o600 });

    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    renameMock.mockImplementation(async (from: string, to: string) => {
      if (from.startsWith(paths.dataDirectory) !== to.startsWith(paths.dataDirectory)) {
        throw Object.assign(new Error("cross-device link"), { code: "EXDEV" });
      }
      return actual.rename(from, to);
    });
    const replacement = await acquireHostRuntimeOwner({
      paths,
      hostId: staleReceipt.hostId,
      instanceId: "33333333-3333-4333-8333-333333333333",
      serverVersion: "1.2.3",
      wireVersion: "1",
      serviceMode: "foreground",
      processStart: "replacement-start",
      processAlive: () => false,
    });
    expect(replacement.kind).toBe("owner");
    const receipts = await readdir(join(paths.dataDirectory, "run", "quarantine"));
    expect(receipts.some((name) => name.endsWith(".json"))).toBe(true);
    renameMock.mockImplementation(actual.rename);
    if (replacement.kind === "owner") owners.push(replacement);
  });

  it("refuses a redirected receipt quarantine without moving authority", async () => {
    const paths = await plantAbortedOwner("octant-quarantine-link-", 99999999, "gone");
    const receipt = await readFile(paths.ownerReceiptPath, "utf8");
    const outside = join(paths.dataDirectory, "outside");
    await mkdir(outside, { mode: 0o700 });
    await symlink(outside, join(paths.dataDirectory, "run", "quarantine"));
    try {
      await expect(acquireAfterAbort(paths)).rejects.toMatchObject({
        code: "unsafe-owner-artifact",
      });
      expect(await readFile(paths.ownerReceiptPath, "utf8")).toBe(receipt);
      expect(await readdir(outside)).toEqual([]);
    } finally {
      await rm(paths.socketPath, { force: true });
      await rm(paths.controlSecretPath, { force: true });
    }
  });

  it("quarantines stale authority artifacts before exposing the socket path", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-stale-owner-order-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    const stalePid = await leaveStaleSocket(paths.socketPath);
    const secret = "stale-control-secret";
    const staleReceipt = {
      schemaVersion: 1 as const,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "22222222-2222-4222-8222-222222222222",
      endpoint: paths.socketPath,
      pid: stalePid,
      processStart: "stale-start",
      serverVersion: "1.2.2",
      wireVersion: "1",
      serviceMode: "foreground" as const,
      nonceDigest: createHash("sha256").update(secret).digest("hex"),
      createdAt: "2026-08-09T10:00:00.000Z",
    };
    await writeFile(paths.controlSecretPath, secret, { mode: 0o600 });
    await writeFile(paths.ownerReceiptPath, encodeOwnerReceipt(staleReceipt), { mode: 0o600 });
    let observedSafeOrder = false;

    const replacement = await acquireHostRuntimeOwner({
      paths,
      hostId: staleReceipt.hostId,
      instanceId: "33333333-3333-4333-8333-333333333333",
      serverVersion: "1.2.3",
      wireVersion: "1",
      serviceMode: "foreground",
      processStart: "replacement-start",
      processAlive: () => false,
      afterStaleArtifactsQuarantined: async () => {
        expect((await lstat(paths.socketPath)).isSocket()).toBe(true);
        await expect(lstat(paths.ownerReceiptPath)).rejects.toMatchObject({ code: "ENOENT" });
        await expect(lstat(paths.controlSecretPath)).rejects.toMatchObject({ code: "ENOENT" });
        observedSafeOrder = true;
      },
    });
    expect(observedSafeOrder).toBe(true);
    if (replacement.kind === "owner") owners.push(replacement);
  });

  it("refuses to replace a live owner whose socket pathname is missing", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-socketless-live-owner-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    const secret = "live-control-secret";
    const receipt = {
      schemaVersion: 1 as const,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "22222222-2222-4222-8222-222222222222",
      endpoint: paths.socketPath,
      pid: process.pid,
      processStart: "live-start",
      serverVersion: "1.2.2",
      wireVersion: "1",
      serviceMode: "foreground" as const,
      nonceDigest: createHash("sha256").update(secret).digest("hex"),
      createdAt: "2026-08-09T10:00:00.000Z",
    };
    await writeFile(paths.controlSecretPath, secret, { mode: 0o600 });
    await writeFile(paths.ownerReceiptPath, encodeOwnerReceipt(receipt), { mode: 0o600 });

    await expect(
      acquireHostRuntimeOwner({
        paths,
        hostId: receipt.hostId,
        instanceId: "33333333-3333-4333-8333-333333333333",
        serverVersion: "1.2.3",
        wireVersion: "1",
        serviceMode: "foreground",
        processStart: "replacement-start",
        processAlive: () => true,
      }),
    ).rejects.toMatchObject({ code: "owner-unhealthy" });
    await expect(lstat(paths.socketPath)).rejects.toMatchObject({ code: "ENOENT" });
    expect(decodeOwnerReceipt(await readFile(paths.ownerReceiptPath, "utf8"))).toEqual(receipt);
  });

  it("recovers when runtime cleanup leaves only a durable dead-owner receipt", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-receipt-only-owner-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    const staleReceipt = {
      schemaVersion: 1 as const,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "22222222-2222-4222-8222-222222222222",
      endpoint: paths.socketPath,
      pid: 999_999,
      processStart: "dead-before-runtime-cleanup",
      serverVersion: "1.2.2",
      wireVersion: "1",
      serviceMode: "foreground" as const,
      nonceDigest: createHash("sha256").update("removed-with-runtime-directory").digest("hex"),
      createdAt: "2026-08-09T10:00:00.000Z",
    };
    await writeFile(paths.ownerReceiptPath, encodeOwnerReceipt(staleReceipt), {
      mode: 0o600,
    });
    const processAlive = vi.fn(() => false);

    const replacement = await acquireHostRuntimeOwner({
      paths,
      hostId: staleReceipt.hostId,
      instanceId: "33333333-3333-4333-8333-333333333333",
      serverVersion: "1.2.3",
      wireVersion: "1",
      serviceMode: "foreground",
      processStart: "replacement-start",
      processAlive,
    });

    expect(replacement.kind).toBe("owner");
    if (replacement.kind === "owner") owners.push(replacement);
    expect(processAlive).toHaveBeenCalledWith(staleReceipt.pid, staleReceipt.processStart);
    expect(decodeOwnerReceipt(await readFile(paths.ownerReceiptPath, "utf8"))).toMatchObject({
      instanceId: "33333333-3333-4333-8333-333333333333",
    });
    expect((await lstat(paths.controlSecretPath)).isFile()).toBe(true);
  });

  it("quarantines a socket-less owner secret with no receipt and takes ownership", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-orphan-secret-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    // What a killed shutdown leaves behind: the control secret without the
    // receipt that could verify it and without the socket a live owner
    // would hold.
    await writeFile(paths.controlSecretPath, "orphaned-control-secret", { mode: 0o600 });
    // The quarantine directory is shared per-user, so compare against what
    // was already there rather than counting.
    const quarantineBefore = await readdir(join(paths.runtimeDirectory, "quarantine")).catch(
      () => [] as string[],
    );

    const owner = await acquireHostRuntimeOwner({
      paths,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "33333333-3333-4333-8333-333333333333",
      serverVersion: "1.2.3",
      wireVersion: "1",
      serviceMode: "foreground",
      processStart: "replacement-start",
      processAlive: () => false,
    });

    expect(owner.kind).toBe("owner");
    if (owner.kind === "owner") owners.push(owner);
    const quarantined = await readdir(join(paths.runtimeDirectory, "quarantine"));
    const moved = quarantined.filter(
      (name) => name.endsWith(".secret") && !quarantineBefore.includes(name),
    );
    expect(moved).toHaveLength(1);
    // The replacement owner wrote its own secret, not the orphaned bytes.
    expect(await readFile(paths.controlSecretPath, "utf8")).not.toBe("orphaned-control-secret");
  });

  it.each(["before verification", "during the move"])(
    "takes ownership when a stopping owner removes its last control secret %s",
    async (removal) => {
      const runtimeBase = await realpath(tmpdir());
      const root = await mkdtemp(join(runtimeBase, "octant-removing-secret-"));
      temporaryRoots.push(root);
      const paths = resolveHostRuntimePaths({
        env: { OCTANT_DATA_DIR: join(root, "data") },
        platform: filesystemTestPlatform,
        home: join(root, "home"),
        temporaryDirectory: runtimeBase,
        uid: process.getuid?.() ?? 1000,
      });
      await prepareHostRuntimePaths(paths);
      await writeFile(paths.controlSecretPath, "exiting-owner-secret", { mode: 0o600 });

      const owner = await acquireHostRuntimeOwner({
        paths,
        hostId: "11111111-1111-4111-8111-111111111111",
        instanceId: "33333333-3333-4333-8333-333333333333",
        serverVersion: "1.2.3",
        wireVersion: "1",
        serviceMode: "maintenance",
        processStart: "replacement-start",
        beforeSocketlessSecretQuarantine: async () => {
          if (removal === "before verification") {
            await unlink(paths.controlSecretPath);
            return;
          }
          const { rename } =
            await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
          renameMock.mockImplementationOnce(async (from, to) => {
            await unlink(paths.controlSecretPath);
            await rename(from, to);
          });
        },
      });

      if (owner.kind === "owner") owners.push(owner);
      expect(owner.kind).toBe("owner");
      expect(await readFile(paths.controlSecretPath, "utf8")).not.toBe("exiting-owner-secret");
    },
  );

  it("leaves a control secret in place when a socket appears before quarantine", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-orphan-secret-race-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    await writeFile(paths.controlSecretPath, "live-control-secret", { mode: 0o600 });
    let server: Server | undefined;
    try {
      await expect(
        acquireHostRuntimeOwner({
          paths,
          hostId: "11111111-1111-4111-8111-111111111111",
          instanceId: "33333333-3333-4333-8333-333333333333",
          serverVersion: "1.2.3",
          wireVersion: "1",
          serviceMode: "foreground",
          processStart: "competitor",
          processAlive: () => false,
          beforeSocketlessSecretQuarantine: async () => {
            server = createServer((socket) => socket.destroy());
            await new Promise<void>((resolve, reject) => {
              server?.once("error", reject);
              server?.listen(paths.socketPath, () => resolve());
            });
          },
        }),
      ).rejects.toMatchObject({ code: "owner-unhealthy" });
      expect(await readFile(paths.controlSecretPath, "utf8")).toBe("live-control-secret");
    } finally {
      await new Promise<void>((resolve) => {
        if (server === undefined) {
          resolve();
          return;
        }
        server.close(() => resolve());
      });
    }
  });

  it("takes ownership when a shutting-down owner removes its socket while a contender waits", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-owner-shutdown-race-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    // Simulate a shutting-down owner whose socket stopped answering connections
    // before it finished unlinking its socket, receipt, and secret.
    const server = createServer((socket) => socket.destroy());
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(paths.socketPath, () => resolve());
    });
    const secret = "exiting-owner-secret";
    await writeFile(paths.controlSecretPath, secret, { mode: 0o600 });
    await writeFile(
      paths.ownerReceiptPath,
      encodeOwnerReceipt({
        schemaVersion: 1,
        hostId: "11111111-1111-4111-8111-111111111111",
        instanceId: "22222222-2222-4222-8222-222222222222",
        endpoint: paths.socketPath,
        pid: process.pid,
        processStart: "exiting-start",
        serverVersion: "1.2.2",
        wireVersion: "1",
        serviceMode: "service",
        nonceDigest: createHash("sha256").update(secret).digest("hex"),
        createdAt: "2026-08-09T10:00:00.000Z",
      }),
      { mode: 0o600 },
    );
    const releaseTimer = setTimeout(() => {
      server.close();
      void rm(paths.socketPath, { force: true });
      void rm(paths.ownerReceiptPath, { force: true });
      void rm(paths.controlSecretPath, { force: true });
    }, 100);
    try {
      const replacement = await acquireHostRuntimeOwner({
        paths,
        hostId: "11111111-1111-4111-8111-111111111111",
        instanceId: "33333333-3333-4333-8333-333333333333",
        serverVersion: "1.2.3",
        wireVersion: "1",
        serviceMode: "maintenance",
        processStart: "replacement-start",
        processAlive: () => true,
      });
      expect(replacement.kind).toBe("owner");
      if (replacement.kind === "owner") owners.push(replacement);
    } finally {
      clearTimeout(releaseTimer);
      server.close();
    }
  });

  it("refuses and names a receipt copied in from another data folder instead of taking over", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-copied-receipt-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    const copied = {
      schemaVersion: 1 as const,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "22222222-2222-4222-8222-222222222222",
      endpoint: join(root, "original-folder", "owner.sock"),
      pid: 999_999,
      processStart: "owner-of-the-original-folder",
      serverVersion: "1.2.2",
      wireVersion: "1",
      serviceMode: "foreground" as const,
      nonceDigest: createHash("sha256").update("original-folder").digest("hex"),
      createdAt: "2026-08-09T10:00:00.000Z",
    };
    await writeFile(paths.ownerReceiptPath, encodeOwnerReceipt(copied), { mode: 0o600 });

    await expect(
      acquireHostRuntimeOwner({
        paths,
        hostId: copied.hostId,
        instanceId: "33333333-3333-4333-8333-333333333333",
        serverVersion: "1.2.3",
        wireVersion: "1",
        serviceMode: "foreground",
        processStart: "replacement-start",
        processAlive: () => false,
      }),
    ).rejects.toMatchObject({ code: "owner-unhealthy", path: paths.ownerReceiptPath });

    expect(decodeOwnerReceipt(await readFile(paths.ownerReceiptPath, "utf8"))).toEqual(copied);
  });

  it("preserves a receipt-only owner when its process identity is still live", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-receipt-only-live-owner-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    const receipt = {
      schemaVersion: 1 as const,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "22222222-2222-4222-8222-222222222222",
      endpoint: paths.socketPath,
      pid: process.pid,
      processStart: "still-live-after-runtime-cleanup",
      serverVersion: "1.2.2",
      wireVersion: "1",
      serviceMode: "foreground" as const,
      nonceDigest: createHash("sha256").update("removed-with-runtime-directory").digest("hex"),
      createdAt: "2026-08-09T10:00:00.000Z",
    };
    await writeFile(paths.ownerReceiptPath, encodeOwnerReceipt(receipt), {
      mode: 0o600,
    });

    await expect(
      acquireHostRuntimeOwner({
        paths,
        hostId: receipt.hostId,
        instanceId: "33333333-3333-4333-8333-333333333333",
        serverVersion: "1.2.3",
        wireVersion: "1",
        serviceMode: "foreground",
        processStart: "replacement-start",
        processAlive: () => true,
      }),
    ).rejects.toMatchObject({ code: "owner-unhealthy" });

    expect(decodeOwnerReceipt(await readFile(paths.ownerReceiptPath, "utf8"))).toEqual(receipt);
    await expect(lstat(paths.controlSecretPath)).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(lstat(paths.socketPath)).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("fails closed when the socket identity changes during stale-owner liveness inspection", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-stale-owner-toctou-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    const stalePid = await leaveStaleSocket(paths.socketPath);
    const secret = "stale-control-secret";
    await writeFile(paths.controlSecretPath, secret, { mode: 0o600 });
    await writeFile(
      paths.ownerReceiptPath,
      encodeOwnerReceipt({
        schemaVersion: 1,
        hostId: "11111111-1111-4111-8111-111111111111",
        instanceId: "22222222-2222-4222-8222-222222222222",
        endpoint: paths.socketPath,
        pid: stalePid,
        processStart: "stale-start",
        serverVersion: "1.2.2",
        wireVersion: "1",
        serviceMode: "foreground",
        nonceDigest: createHash("sha256").update(secret).digest("hex"),
        createdAt: "2026-08-09T10:00:00.000Z",
      }),
      { mode: 0o600 },
    );
    let replacementSocket: Server | undefined;
    let result: Awaited<ReturnType<typeof acquireHostRuntimeOwner>> | undefined;
    let thrown: unknown;
    try {
      result = await acquireHostRuntimeOwner({
        paths,
        hostId: "11111111-1111-4111-8111-111111111111",
        instanceId: "33333333-3333-4333-8333-333333333333",
        serverVersion: "1.2.3",
        wireVersion: "1",
        serviceMode: "foreground",
        processStart: "replacement-start",
        processAlive: async () => {
          await unlink(paths.socketPath);
          replacementSocket = createServer();
          await new Promise<void>((resolve, reject) => {
            replacementSocket?.once("error", reject);
            replacementSocket?.listen(paths.socketPath, resolve);
          });
          return false;
        },
      });
    } catch (error) {
      thrown = error;
    }
    if (result?.kind === "owner") owners.push(result);

    expect(thrown).toMatchObject({ code: "ambiguous-owner-node" });
    expect((await lstat(paths.socketPath)).isSocket()).toBe(true);
    await closeFixtureServer(replacementSocket);
    await rm(paths.socketPath, { force: true });
  });

  it("fails closed before quarantine when the stale receipt does not match the socket owner", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-inconsistent-owner-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    const stalePid = await leaveStaleSocket(paths.socketPath);
    const secret = "inconsistent-control-secret";
    await writeFile(paths.controlSecretPath, secret, { mode: 0o600 });
    await writeFile(
      paths.ownerReceiptPath,
      encodeOwnerReceipt({
        schemaVersion: 1,
        hostId: "99999999-9999-4999-8999-999999999999",
        instanceId: "22222222-2222-4222-8222-222222222222",
        endpoint: paths.socketPath,
        pid: stalePid,
        processStart: "copied-receipt",
        serverVersion: "1.2.2",
        wireVersion: "1",
        serviceMode: "foreground",
        nonceDigest: createHash("sha256").update(secret).digest("hex"),
        createdAt: "2026-08-09T10:00:00.000Z",
      }),
      { mode: 0o600 },
    );
    const processAlive = vi.fn(() => false);

    await expect(
      acquireHostRuntimeOwner({
        paths,
        hostId: "11111111-1111-4111-8111-111111111111",
        instanceId: "33333333-3333-4333-8333-333333333333",
        serverVersion: "1.2.3",
        wireVersion: "1",
        serviceMode: "foreground",
        processStart: "replacement-start",
        processAlive,
      }),
    ).rejects.toMatchObject({ code: "owner-unhealthy" });
    expect(processAlive).not.toHaveBeenCalled();
    expect((await lstat(paths.socketPath)).isSocket()).toBe(true);
  });

  it("fails closed when an unreachable socket may still have a live owner", async () => {
    const runtimeBase = await realpath(tmpdir());
    const root = await mkdtemp(join(runtimeBase, "octant-live-owner-"));
    temporaryRoots.push(root);
    const paths = resolveHostRuntimePaths({
      env: { OCTANT_DATA_DIR: join(root, "data") },
      platform: filesystemTestPlatform,
      home: join(root, "home"),
      temporaryDirectory: runtimeBase,
      uid: process.getuid?.() ?? 1000,
    });
    await prepareHostRuntimePaths(paths);
    const stalePid = await leaveStaleSocket(paths.socketPath);
    const secret = "unreachable-control-secret";
    await writeFile(paths.controlSecretPath, secret, { mode: 0o600 });
    await writeFile(
      paths.ownerReceiptPath,
      encodeOwnerReceipt({
        schemaVersion: 1,
        hostId: "11111111-1111-4111-8111-111111111111",
        instanceId: "22222222-2222-4222-8222-222222222222",
        endpoint: paths.socketPath,
        pid: stalePid,
        processStart: "possible-pid-reuse",
        serverVersion: "1.2.2",
        wireVersion: "1",
        serviceMode: "foreground",
        nonceDigest: createHash("sha256").update(secret).digest("hex"),
        createdAt: "2026-08-09T10:00:00.000Z",
      }),
      { mode: 0o600 },
    );

    await expect(
      acquireHostRuntimeOwner({
        paths,
        hostId: "11111111-1111-4111-8111-111111111111",
        instanceId: "33333333-3333-4333-8333-333333333333",
        serverVersion: "1.2.3",
        wireVersion: "1",
        serviceMode: "foreground",
        processStart: "replacement-start",
        processAlive: () => true,
      }),
    ).rejects.toMatchObject({ code: "owner-unhealthy" });
    expect((await lstat(paths.socketPath)).isSocket()).toBe(true);
    await unlink(paths.socketPath);
  });
});

describe("start after an aborted host", () => {
  // These run the real process-identity check: the leftovers are a socket file
  // nobody listens on plus the dead owner's receipt and control secret.
  const unrelatedStart = `${filesystemTestPlatform}:Thu Jan 1 00:00:00 2026`;

  it("takes over when the dead owner's pid now belongs to another user's process", async () => {
    // pid 1 is the init process, owned by root; the probe signal reports EPERM.
    const paths = await plantAbortedOwner("octant-aborted-root-reuse-", 1, unrelatedStart);

    const replacement = await acquireAfterAbort(paths);

    expect(replacement.kind).toBe("owner");
    if (replacement.kind === "owner") owners.push(replacement);
  });

  it("takes over when the dead owner's pid now belongs to an unrelated process of this user", async () => {
    const paths = await plantAbortedOwner("octant-aborted-own-reuse-", process.pid, unrelatedStart);

    const replacement = await acquireAfterAbort(paths);

    expect(replacement.kind).toBe("owner");
    if (replacement.kind === "owner") owners.push(replacement);
  });

  it("takes over when the aborted owner is a zombie its parent has not reaped", async () => {
    const zombie = await spawnZombie();
    try {
      const paths = await plantAbortedOwner(
        "octant-aborted-zombie-",
        zombie.pid,
        await readHostRuntimeProcessStart(zombie.pid),
      );

      const replacement = await acquireAfterAbort(paths);

      expect(replacement.kind).toBe("owner");
      if (replacement.kind === "owner") owners.push(replacement);
    } finally {
      zombie.release();
    }
  }, 20_000);

  it("still refuses when the recorded owner process is alive", async () => {
    const paths = await plantAbortedOwner(
      "octant-aborted-live-",
      process.pid,
      await readHostRuntimeProcessStart(process.pid),
    );

    await expect(acquireAfterAbort(paths)).rejects.toMatchObject({ code: "owner-unhealthy" });
    expect((await lstat(paths.socketPath)).isSocket()).toBe(true);
    await unlink(paths.socketPath);
    await unlink(paths.controlSecretPath);
  });
});

async function plantAbortedOwner(
  prefix: string,
  pid: number,
  processStart: string,
): Promise<ReturnType<typeof resolveHostRuntimePaths>> {
  const runtimeBase = await realpath(tmpdir());
  const root = await mkdtemp(join(runtimeBase, prefix));
  temporaryRoots.push(root);
  const paths = resolveHostRuntimePaths({
    env: { OCTANT_DATA_DIR: join(root, "data") },
    platform: filesystemTestPlatform,
    home: join(root, "home"),
    temporaryDirectory: runtimeBase,
    uid: process.getuid?.() ?? 1000,
  });
  await prepareHostRuntimePaths(paths);
  await leaveStaleSocket(paths.socketPath);
  const secret = "aborted-owner-secret";
  await writeFile(paths.controlSecretPath, secret, { mode: 0o600 });
  await writeFile(
    paths.ownerReceiptPath,
    encodeOwnerReceipt({
      schemaVersion: 1,
      hostId: "11111111-1111-4111-8111-111111111111",
      instanceId: "22222222-2222-4222-8222-222222222222",
      endpoint: paths.socketPath,
      pid,
      processStart,
      serverVersion: "1.2.2",
      wireVersion: "1",
      serviceMode: "desktop",
      nonceDigest: createHash("sha256").update(secret).digest("hex"),
      createdAt: "2026-08-09T10:00:00.000Z",
    }),
    { mode: 0o600 },
  );
  return paths;
}

function acquireAfterAbort(paths: ReturnType<typeof resolveHostRuntimePaths>) {
  return acquireHostRuntimeOwner({
    paths,
    hostId: "11111111-1111-4111-8111-111111111111",
    instanceId: "33333333-3333-4333-8333-333333333333",
    serverVersion: "1.2.3",
    wireVersion: "1",
    serviceMode: "desktop",
    processStart: "replacement-start",
  });
}

/** Ask ps for one field of a pid; empty when the process is gone. */
async function psField(field: "stat" | "args", pid: number): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const ps = spawn("/bin/ps", ["-o", `${field}=`, "-p", String(pid)], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    let output = "";
    ps.stdout?.on("data", (chunk) => (output += String(chunk)));
    ps.once("error", reject);
    ps.once("close", () => resolve(output.trim()));
  });
}

async function waitFor(description: string, observe: () => Promise<boolean>): Promise<void> {
  // A loaded runner can take seconds to schedule a process, so wait on the
  // observable state against a wall-clock deadline rather than a fixed poll count.
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (await observe()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`zombie fixture never ${description}`);
}

/**
 * A child that was killed but stays unreaped because its parent is now a plain
 * sleep. Before the exec the parent's arguments are the whole shell command line,
 * which also contains "sleep 60"; only the exec'd process has exactly "sleep 60". The child must die only after the shell has exec'd: a shell reaps any
 * background job that already exited, so a child that exits on its own races the
 * exec and, on a loaded runner, is reaped instead of left a zombie.
 */
async function spawnZombie(): Promise<{ readonly pid: number; readonly release: () => void }> {
  const parent = spawn("/bin/sh", ["-c", "sleep 600 & echo $!; exec sleep 60"], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  const release = () => {
    parent.kill("SIGKILL");
  };
  try {
    const pid = await new Promise<number>((resolve, reject) => {
      let stdout = "";
      parent.stdout?.on("data", (chunk) => {
        stdout += String(chunk);
        const line = stdout.split("\n")[0];
        if (stdout.includes("\n") && line !== undefined) resolve(Number(line.trim()));
      });
      parent.once("error", reject);
      parent.once("exit", () => reject(new Error("zombie fixture parent exited early")));
    });
    const parentPid = parent.pid;
    if (parentPid === undefined) throw new Error("zombie fixture parent did not start");
    await waitFor(
      "exec'd into its parent sleep",
      async () => (await psField("args", parentPid)) === "sleep 60",
    );
    process.kill(pid, "SIGKILL");
    await waitFor("became a zombie", async () => (await psField("stat", pid)).startsWith("Z"));
    return { pid, release };
  } catch (error) {
    release();
    throw error;
  }
}

async function leaveStaleSocket(path: string): Promise<number> {
  const source = `const {createServer}=require("node:net");const server=createServer();server.listen(${JSON.stringify(path)},()=>{process.stdout.write("ready\\n");process.exit(0)});`;
  const child = spawn(process.execPath, ["-e", source], { stdio: ["ignore", "pipe", "pipe"] });
  const output = await new Promise<string>((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => (stdout += String(chunk)));
    child.stderr?.on("data", (chunk) => (stderr += String(chunk)));
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0 && stdout.includes("ready")) resolve(stdout);
      else reject(new Error(`stale socket fixture failed: ${stderr}`));
    });
  });
  expect(output).toContain("ready");
  if (child.pid === undefined) throw new Error("stale socket fixture has no pid");
  return child.pid;
}

async function closeFixtureServer(server: Server | undefined): Promise<void> {
  if (server === undefined) return;
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
