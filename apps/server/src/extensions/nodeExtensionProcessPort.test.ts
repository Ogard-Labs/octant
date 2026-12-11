import { existsSync, realpathSync, statSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { spawn as nodeSpawn, type SpawnOptions } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readProcessGroupWitnesses } from "../process/nodeOwnedProcessReceipt";
import { ExtensionSupervisor } from "./extensionSupervisor";
import { createNodeExtensionProcessPort } from "./nodeExtensionProcessPort";

const receiptDirectories: string[] = [];
const macosOnly = process.platform === "darwin" ? it : it.skip;

/** The folders a Seatbelt profile lets its process read, each once. */
function subpathReads(profile: string): ReadonlyArray<string> {
  const reads = profile
    .split("\n")
    .flatMap((rule) => /^\(allow file-read\* \(subpath "(.*)"\)\)$/.exec(rule)?.[1] ?? []);
  return [...new Set(reads)].sort();
}

/**
 * The read grants after a profile's denial of `denied` that open it again.
 * Seatbelt applies the last matching rule, so a grant of the folder, of
 * anything inside it, or of a folder above it, emitted after the denial,
 * undoes it; a grant of `/private/etc` restored below the TLS denial would.
 */
function readsReopeningAfterDeny(profile: string, denied: string): ReadonlyArray<string> {
  const rules = profile.split("\n");
  const deny = rules.indexOf(`(deny file-read* (subpath "${denied}"))`);
  expect(deny).toBeGreaterThan(-1);
  return rules.slice(deny + 1).filter((rule) => {
    const grant = /^\(allow file-read\S* \((subpath|literal) "(.*)"\)\)$/.exec(rule);
    if (grant === null) return false;
    const [, kind, path = ""] = grant;
    const inside = path === denied || path.startsWith(`${denied}/`);
    const above = kind === "subpath" && (path === "/" || denied.startsWith(`${path}/`));
    return inside || above;
  });
}

const startInput = {
  extensionId: "42700000-0000-4000-8000-000000000001",
  packageId: "42700000-0000-4000-8000-000000000002",
  componentId: "server",
  version: "1.0.0",
  digest: `sha256:${"a".repeat(64)}`,
  command: process.execPath,
  args: [
    "-e",
    "process.stdout.write('OCTANT_EXTENSION_READY\\n'); setInterval(() => undefined, 1000)",
  ],
  cwd: process.cwd(),
  env: { OCTANT_EXTENSION_ID: "42700000-0000-4000-8000-000000000001" },
  maxOutputBytes: 1024,
  signal: new AbortController().signal,
};

afterEach(async () => {
  await Promise.all(
    receiptDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("node extension process port", () => {
  it("refuses Windows execution even when a runtime package omitted its sandbox request", async () => {
    const spawn = vi.fn();
    const port = createNodeExtensionProcessPort({
      platform: "win32",
      spawn: () => {
        spawn();
        throw Error("A Windows process may not start.");
      },
    });
    await expect(port.start(startInput)).rejects.toThrow();
    expect(spawn).not.toHaveBeenCalled();
  });

  it("preserves an owned receipt when process identity cannot be observed", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-extension-receipts-"));
    receiptDirectories.push(receiptDirectory);
    const port = createNodeExtensionProcessPort({ receiptDirectory, shutdownTimeoutMs: 100 });
    const child = await port.start(startInput);
    try {
      const fresh = createNodeExtensionProcessPort({
        receiptDirectory,
        processIdentity: async () => {
          throw new Error("identity lookup unavailable");
        },
      });
      await expect(fresh.receipts()).rejects.toThrow("identity lookup unavailable");
      expect(await readdir(receiptDirectory)).toHaveLength(1);
    } finally {
      await child.stop();
    }
  });

  it("shares one stop completion for repeated requests to a recovered owned group", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-extension-receipts-"));
    receiptDirectories.push(receiptDirectory);
    const port = createNodeExtensionProcessPort({ receiptDirectory, shutdownTimeoutMs: 100 });
    const child = await port.start(startInput);
    try {
      const [receipt] = await port.receipts();
      if (receipt?.stop === undefined) throw new Error("Missing owned process receipt");
      const stopped = receipt.stop();
      expect(receipt.stop()).toBe(stopped);
      await stopped;
    } finally {
      await child.stop();
    }
  });
  macosOnly.each(["during TERM", "before stop"])(
    "reaps verified surviving descendants when the launch leader exits %s",
    async (when) => {
      const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-extension-receipts-"));
      receiptDirectories.push(receiptDirectory);
      const descendant =
        "process.on('SIGTERM', () => {}); process.stdout.write('ready\\n'); setInterval(() => {}, 1000)";
      const script = `const { spawn } = require('node:child_process'); const child = spawn(process.execPath, ['-e', ${JSON.stringify(descendant)}], { stdio: ['ignore', 'pipe', 'ignore'] }); child.stdout.once('data', () => process.stdout.write('OCTANT_EXTENSION_READY\\n')); process.stdin.once('data', () => process.exit(0)); setInterval(() => {}, 1000);`;
      const port = createNodeExtensionProcessPort({ receiptDirectory, shutdownTimeoutMs: 100 });
      const child = await port.start({ ...startInput, args: ["-e", script] });
      try {
        await child.ready;
        const members = await readProcessGroupWitnesses(child.pid);
        expect(members.filter((member) => member.pid !== child.pid)).toHaveLength(1);
        if (when === "before stop") {
          if (child.stdin === undefined) throw new Error("Missing fixture input");
          child.stdin.write("exit");
          await child.wait;
          await expect(
            createNodeExtensionProcessPort({ receiptDirectory }).receipts(),
          ).rejects.toThrow("ownership is uncertain");
          expect(await readdir(receiptDirectory)).toHaveLength(1);
        }
        const stopped = child.stop();
        expect(child.stop()).toBe(stopped);
        await stopped;
        expect(await readProcessGroupWitnesses(child.pid)).toEqual([]);
        expect(await readdir(receiptDirectory)).toHaveLength(0);
      } finally {
        await child.stop().catch(() => undefined);
        // Only this disposable fixture's group, after its members were observed.
        for (const member of await readProcessGroupWitnesses(child.pid)) {
          try {
            process.kill(member.pid, "SIGKILL");
          } catch {
            /* Already reaped. */
          }
        }
      }
    },
  );

  it("escalates a real owned leader that ignores TERM and removes its receipt only after exit", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-extension-receipts-"));
    receiptDirectories.push(receiptDirectory);
    const port = createNodeExtensionProcessPort({ receiptDirectory, shutdownTimeoutMs: 30 });
    const child = await port.start({
      ...startInput,
      args: [
        "-e",
        "process.on('SIGTERM', () => {}); process.stdout.write('OCTANT_EXTENSION_READY\\n'); setInterval(() => {}, 1000)",
      ],
    });
    try {
      await child.ready;
      await child.stop();
      await expect(child.wait).resolves.toMatchObject({ signal: "SIGKILL" });
      expect(await readdir(receiptDirectory)).toHaveLength(0);
    } finally {
      await child.stop().catch(() => undefined);
    }
  });

  it("cleans up only its direct launch when initial identity observation fails", async () => {
    let launched: ReturnType<typeof nodeSpawn> | undefined;
    const spawn = ((...args: Parameters<typeof nodeSpawn>) => {
      launched = nodeSpawn(...args);
      return launched;
    }) as typeof nodeSpawn;
    const port = createNodeExtensionProcessPort({
      spawn,
      shutdownTimeoutMs: 100,
      processIdentity: async () => {
        throw new Error("identity unavailable");
      },
    });
    await expect(port.start(startInput)).rejects.toThrow("identity unavailable");
    expect(launched?.signalCode).toBe("SIGKILL");
  });

  it("preserves malformed receipts and reports a receipt-directory failure", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-extension-receipts-"));
    receiptDirectories.push(receiptDirectory);
    const file = join(receiptDirectory, `receipt-${"a".repeat(64)}.json`);
    await writeFile(file, '{"truncated":');
    await expect(createNodeExtensionProcessPort({ receiptDirectory }).receipts()).rejects.toThrow();
    expect(await readdir(receiptDirectory)).toHaveLength(1);
    await expect(
      createNodeExtensionProcessPort({ receiptDirectory: file }).receipts(),
    ).rejects.toMatchObject({ code: expect.stringMatching(/ENOTDIR|EISDIR/) });
  });

  it("grants a loopback port, and no other network, to a proxied macOS sandbox launch", async () => {
    let profile = "";
    const spawn = ((...input: Parameters<typeof nodeSpawn>) => {
      profile = String(input[1]?.[1] ?? "");
      return nodeSpawn(...input);
    }) as typeof nodeSpawn;
    const port = createNodeExtensionProcessPort({
      spawn,
      shutdownTimeoutMs: 100,
      platform: "darwin",
      sandboxPath: process.execPath,
    });
    const child = await port
      .start({
        ...startInput,
        readiness: "spawn",
        sandbox: {
          kind: "macos-seatbelt",
          scope: {
            hostId: "local",
            mode: "chat",
            projectId: null,
            threadId: "thread-1",
            providerFamily: "openai-compatible",
          },
          allowRead: [process.cwd()],
          allowWrite: [tmpdir()],
          allowNetwork: false,
          allowLoopbackPorts: [48123, 0, 70000],
        },
      })
      .catch(() => undefined);
    await child?.stop().catch(() => undefined);
    expect(profile).toContain('(allow network-outbound (remote ip "localhost:48123"))');
    expect(profile).not.toContain("(allow network*)");
    expect(profile).not.toContain("localhost:0");
    expect(profile).not.toContain("localhost:70000");
  });

  it("constructs a network-denied macOS sandbox launch", async () => {
    let observed: { command: string; args: ReadonlyArray<string> } | undefined;
    const spawn = ((...input: Parameters<typeof nodeSpawn>) => {
      const [command, args] = input;
      observed = { command, args };
      return nodeSpawn(...input);
    }) as typeof nodeSpawn;
    const port = createNodeExtensionProcessPort({
      spawn,
      shutdownTimeoutMs: 100,
      platform: "darwin",
      sandboxPath: process.execPath,
    });
    const child = await port.start({
      ...startInput,
      readiness: "spawn",
      sandbox: {
        kind: "macos-seatbelt",
        scope: {
          hostId: "local",
          mode: "chat",
          projectId: null,
          threadId: "thread-1",
          providerFamily: "openai-compatible",
        },
        allowRead: [process.cwd()],
        allowWrite: [tmpdir()],
        allowNetwork: false,
      },
    });
    try {
      await child.ready;
      expect(observed?.command).toBe(process.execPath);
      expect(observed?.args).toEqual(expect.arrayContaining(["--", process.execPath]));
      expect(observed?.args[1]).toContain("(deny default)");
      expect(observed?.args[1]).not.toContain("(allow network");
    } finally {
      await child.stop().catch(() => undefined);
    }
  });

  it("launches an outside driver with no network, exec, or fork, a read-only package, and only its fixed environment", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-driver-profile-"));
    receiptDirectories.push(root);
    const home = join(root, "home");
    const packageRoot = join(root, "package");
    const temporaryDirectory = join(root, "driver-tmp");
    await Promise.all([home, packageRoot].map((path) => mkdir(path)));
    // As the driver process owner makes it: fresh, empty, and private.
    await mkdir(temporaryDirectory, { mode: 0o700 });
    let observed:
      | { command: string; args: ReadonlyArray<string>; env: NodeJS.ProcessEnv | undefined }
      | undefined;
    const spawn = ((...input: Parameters<typeof nodeSpawn>) => {
      const [command, args, options] = input;
      observed = { command, args, env: options.env };
      return nodeSpawn(...input);
    }) as typeof nodeSpawn;
    const port = createNodeExtensionProcessPort({
      spawn,
      shutdownTimeoutMs: 100,
      platform: "darwin",
      sandboxPath: process.execPath,
      homeDirectory: home,
    });
    const child = await port.start({
      ...startInput,
      command: process.execPath,
      args: [join(packageRoot, "main.mjs")],
      cwd: packageRoot,
      env: { OCTANT_EXTENSION_ID: startInput.extensionId, ANTHROPIC_API_KEY: "sk-host-secret" },
      readiness: "spawn",
      sandbox: {
        kind: "outside-driver",
        runtime: "bun",
        instanceId: "instance-a",
        packageRoot,
        temporaryDirectory,
      },
    });
    await child.stop().catch(() => undefined);

    const profile = observed?.args[1] ?? "";
    expect(observed?.args.slice(2)).toEqual([
      "--",
      process.execPath,
      join(packageRoot, "main.mjs"),
    ]);
    expect(profile).toContain("(deny default)");
    expect(profile).not.toContain("(allow network");
    expect(profile).not.toContain("(allow process-fork)");
    expect(profile).not.toContain("(allow process-exec)");
    // The runtime itself is the only program it may exec, by its own path and
    // the path that resolves to; `sandbox-exec` judges the launch exec too.
    const runtimePaths = [...new Set([process.execPath, realpathSync(process.execPath)])].sort();
    expect(
      profile
        .split("\n")
        .filter((rule) => rule.startsWith("(allow process-exec"))
        .sort(),
    ).toEqual(runtimePaths.map((path) => `(allow process-exec (literal "${path}"))`));
    expect(profile).not.toContain('(allow file-read* (subpath "/dev"))');
    expect(profile).toContain('(allow file-read* (literal "/dev/urandom"))');
    // Of the host's configuration, only the link naming its time zone.
    expect(profile).toContain('(allow file-read* (literal "/private/etc/localtime"))');
    // The root link `/etc` itself, which the runtime opens that link through,
    // and nothing beneath it.
    expect(profile).toContain('(allow file-read* (literal "/etc"))');
    expect(profile).not.toContain('(subpath "/etc")');
    // The builder gives every launch the public TLS files; a driver has no
    // network, so its profile takes them away again, after that grant.
    const rules = profile.split("\n");
    const tlsDenied = rules.indexOf('(deny file-read* (subpath "/private/etc/ssl"))');
    expect(tlsDenied).toBeGreaterThan(
      rules.indexOf('(allow file-read* (subpath "/private/etc/ssl/certs"))'),
    );
    expect(readsReopeningAfterDeny(profile, "/private/etc/ssl")).toEqual([]);
    // The data volume spells the person's files a second way
    // (`/System/Volumes/Data/Users/...`), so it is denied after every grant.
    expect(readsReopeningAfterDeny(profile, "/System/Volumes/Data")).toEqual([]);
    expect(profile).not.toContain('(subpath "/System")');
    // Every folder the driver may read, and nothing more: its package, its
    // runtime's own folder, the system roots a runtime reads to start, and
    // its temporary folder. The macOS escape tests measure that a driver
    // still starts on each runtime with no more than this.
    const runtimeFolder = dirname(realpathSync(process.execPath));
    expect(subpathReads(profile)).toEqual(
      [
        ...new Set([
          ...[packageRoot, temporaryDirectory].flatMap((path) => [path, realpathSync(path)]),
          runtimeFolder,
          "/usr/lib",
          "/usr/share",
          "/private/var/db/timezone",
          // Granted by the builder to every launch, and denied again above.
          "/private/etc/ssl/certs",
        ]),
      ].sort(),
    );
    expect(profile).toContain(`(allow file-read* (subpath "${packageRoot}"))`);
    expect(profile).toContain(`(deny file-write* (subpath "${packageRoot}"))`);
    expect(profile).toContain(`(allow file-write* (subpath "${temporaryDirectory}"))`);
    expect(
      profile.split("\n").filter((rule) => rule.startsWith("(allow file-write* (subpath")),
    ).toEqual(
      [...new Set([temporaryDirectory, realpathSync(temporaryDirectory)])].map(
        (path) => `(allow file-write* (subpath "${path}"))`,
      ),
    );
    expect(observed?.env).toEqual({
      PATH: "/usr/bin:/bin",
      LANG: "en_US.UTF-8",
      HOME: temporaryDirectory,
      TMPDIR: temporaryDirectory,
    });
  });

  it("runs an outside driver on Electron's Node with only that runtime's switch added, reading the app bundle that holds it", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-driver-electron-"));
    receiptDirectories.push(root);
    const home = join(root, "home");
    const packageRoot = join(root, "package");
    const temporaryDirectory = join(root, "driver-tmp");
    await Promise.all([home, packageRoot].map((path) => mkdir(path)));
    // As the driver process owner makes it: fresh, empty, and private.
    await mkdir(temporaryDirectory, { mode: 0o700 });
    const electron = "/Applications/Octant.app/Contents/MacOS/Octant";
    let observed: { args: ReadonlyArray<string>; env: NodeJS.ProcessEnv | undefined } | undefined;
    const spawn = ((...input: Parameters<typeof nodeSpawn>) => {
      const [, args, options] = input;
      observed = { args, env: options.env };
      return nodeSpawn(process.execPath, ["-e", ""], options);
    }) as typeof nodeSpawn;
    const port = createNodeExtensionProcessPort({
      spawn,
      shutdownTimeoutMs: 100,
      platform: "darwin",
      sandboxPath: process.execPath,
      homeDirectory: home,
    });
    const child = await port.start({
      ...startInput,
      command: electron,
      args: [join(packageRoot, "main.mjs")],
      cwd: packageRoot,
      env: { NODE_OPTIONS: "--inspect=0.0.0.0:9229", ELECTRON_RUN_AS_NODE: "0" },
      readiness: "spawn",
      sandbox: {
        kind: "outside-driver",
        runtime: "electron-node",
        instanceId: "instance-a",
        packageRoot,
        temporaryDirectory,
      },
    });
    await child.stop().catch(() => undefined);

    const profile = observed?.args[1] ?? "";
    // No flag reaches the runtime: the entry is its one argument.
    expect(observed?.args.slice(2)).toEqual(["--", electron, join(packageRoot, "main.mjs")]);
    // The bundle holds the executable, Electron's Frameworks, and its Resources.
    expect(profile).toContain('(allow file-read* (subpath "/Applications/Octant.app"))');
    expect(profile).not.toContain('(allow file-read* (subpath "/Applications"))');
    expect(subpathReads(profile)).toEqual(
      [
        ...new Set([
          ...[packageRoot, temporaryDirectory].flatMap((path) => [path, realpathSync(path)]),
          "/Applications/Octant.app",
          "/usr/lib",
          "/usr/share",
          "/private/var/db/timezone",
          "/private/etc/ssl/certs",
        ]),
      ].sort(),
    );
    expect(readsReopeningAfterDeny(profile, "/private/etc/ssl")).toEqual([]);
    expect(readsReopeningAfterDeny(profile, "/System/Volumes/Data")).toEqual([]);
    expect(profile).not.toContain("(allow network");
    expect(profile).not.toContain("(allow process-fork)");
    expect(profile.split("\n").filter((rule) => rule.startsWith("(allow process-exec"))).toEqual([
      `(allow process-exec (literal "${electron}"))`,
    ]);
    expect(
      profile.split("\n").filter((rule) => rule.startsWith("(allow file-write* (subpath")),
    ).toEqual(
      [...new Set([temporaryDirectory, realpathSync(temporaryDirectory)])].map(
        (path) => `(allow file-write* (subpath "${path}"))`,
      ),
    );
    expect(observed?.env).toEqual({
      PATH: "/usr/bin:/bin",
      LANG: "en_US.UTF-8",
      HOME: temporaryDirectory,
      TMPDIR: temporaryDirectory,
      ELECTRON_RUN_AS_NODE: "1",
    });
  });

  it("lets a driver on a Homebrew Bun read that Bun's own folder and none of the prefix's other formulae", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-driver-homebrew-"));
    receiptDirectories.push(root);
    const packageRoot = join(root, "package");
    const temporaryDirectory = join(root, "driver-tmp");
    await mkdir(packageRoot);
    await mkdir(temporaryDirectory, { mode: 0o700 });
    const bun = "/opt/homebrew/Cellar/bun/1.3.0/bin/bun";
    let profile = "";
    const spawn = ((...input: Parameters<typeof nodeSpawn>) => {
      const [, args, options] = input;
      profile = String(args?.[1]);
      return nodeSpawn(process.execPath, ["-e", ""], options);
    }) as typeof nodeSpawn;
    const port = createNodeExtensionProcessPort({
      spawn,
      shutdownTimeoutMs: 100,
      platform: "darwin",
      sandboxPath: process.execPath,
    });
    const child = await port.start({
      ...startInput,
      command: bun,
      args: [join(packageRoot, "main.mjs")],
      cwd: packageRoot,
      readiness: "spawn",
      sandbox: {
        kind: "outside-driver",
        runtime: "bun",
        instanceId: "instance-a",
        packageRoot,
        temporaryDirectory,
      },
    });
    await child.stop().catch(() => undefined);

    // Bun links only the system's libraries, so the formulae and OpenSSL
    // config a Homebrew Node needs are not the driver's to read.
    expect(subpathReads(profile).filter((path) => path.startsWith("/opt/homebrew"))).toEqual([
      "/opt/homebrew/Cellar/bun/1.3.0/bin",
    ]);
  });

  it("refuses an Electron runtime that is not inside an app bundle, since only the bundle was measured", async () => {
    let spawned = false;
    const spawn = ((...input: Parameters<typeof nodeSpawn>) => {
      spawned = true;
      return nodeSpawn(...input);
    }) as typeof nodeSpawn;
    const port = createNodeExtensionProcessPort({
      spawn,
      shutdownTimeoutMs: 100,
      platform: "darwin",
      sandboxPath: process.execPath,
    });
    await expect(
      port.start({
        ...startInput,
        command: "/opt/electron/electron",
        args: [join(tmpdir(), "main.mjs")],
        cwd: tmpdir(),
        readiness: "spawn",
        sandbox: {
          kind: "outside-driver",
          runtime: "electron-node",
          instanceId: "instance-a",
          packageRoot: tmpdir(),
          temporaryDirectory: tmpdir(),
        },
      }),
    ).rejects.toThrow("could not be started");
    expect(spawned).toBe(false);
  });

  it("refuses an outside driver whose temporary folder is not a fresh, private, empty folder of its own", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-driver-temporary-"));
    receiptDirectories.push(root);
    const home = join(root, "home");
    const packageRoot = join(root, "package");
    await Promise.all([home, packageRoot].map((path) => mkdir(path)));
    const shared = join(root, "shared");
    await mkdir(shared, { mode: 0o755 });
    const holding = join(root, "holding");
    await mkdir(holding, { mode: 0o700 });
    await writeFile(join(holding, "left-behind"), "");
    const target = join(root, "target");
    await mkdir(target, { mode: 0o700 });
    const linked = join(root, "linked");
    await symlink(target, linked);
    const insidePackage = join(packageRoot, "tmp");
    await mkdir(insidePackage, { mode: 0o700 });
    let spawned = false;
    const spawn = ((...input: Parameters<typeof nodeSpawn>) => {
      spawned = true;
      return nodeSpawn(...input);
    }) as typeof nodeSpawn;
    const port = createNodeExtensionProcessPort({
      spawn,
      shutdownTimeoutMs: 100,
      platform: "darwin",
      sandboxPath: process.execPath,
      homeDirectory: home,
    });
    // Each would widen the one folder the driver may write: one others can
    // read, one holding someone's files, one that leads elsewhere, the
    // package it may only read, a missing one, and one holding the home folder.
    for (const temporaryDirectory of [
      shared,
      holding,
      linked,
      insidePackage,
      join(root, "missing"),
      root,
    ]) {
      await expect(
        port.start({
          ...startInput,
          command: process.execPath,
          args: [join(packageRoot, "main.mjs")],
          cwd: packageRoot,
          readiness: "spawn",
          sandbox: {
            kind: "outside-driver",
            runtime: "bun",
            instanceId: "instance-a",
            packageRoot,
            temporaryDirectory,
          },
        }),
      ).rejects.toThrow("could not be started");
    }
    expect(spawned).toBe(false);
  });

  it("runs an outside driver on Linux without confinement, with its fixed environment, and fails closed for a Canvas export worker when bwrap is missing", async () => {
    const root = realpathSync(await mkdtemp(join(tmpdir(), "octant-driver-linux-")));
    receiptDirectories.push(root);
    const packageRoot = join(root, "package");
    await mkdir(packageRoot);
    const temporaryDirectory = join(root, "tmp");
    await mkdir(temporaryDirectory, { mode: 0o700 });
    const launches: Array<{
      readonly command: string;
      readonly args: ReadonlyArray<string>;
      readonly env: SpawnOptions["env"];
    }> = [];
    const spawn = ((...input: Parameters<typeof nodeSpawn>) => {
      const [command, args, options] = input;
      launches.push({ command: String(command), args: [...(args ?? [])], env: options?.env });
      return nodeSpawn(process.execPath, ["-e", ""], options);
    }) as typeof nodeSpawn;
    const port = createNodeExtensionProcessPort({
      spawn,
      shutdownTimeoutMs: 100,
      platform: "linux",
      sandboxPath: join(root, "missing-bwrap"),
      homeDirectory: join(root, "home"),
    });
    const child = await port.start({
      ...startInput,
      args: [join(packageRoot, "main.mjs")],
      cwd: packageRoot,
      readiness: "spawn",
      sandbox: {
        kind: "outside-driver",
        runtime: "bun",
        instanceId: "instance-a",
        packageRoot,
        temporaryDirectory,
      },
    });
    await child.stop();
    expect(launches).toHaveLength(1);
    expect(launches[0]?.command).toBe(process.execPath);
    expect(launches[0]?.args).toEqual([join(packageRoot, "main.mjs")]);
    // No inherited variable and no key reaches it; only the fixed set.
    expect(launches[0]?.env).toMatchObject({
      HOME: temporaryDirectory,
      TMPDIR: temporaryDirectory,
    });
    expect(launches[0]?.env).not.toHaveProperty("OCTANT_EXTENSION_ID");

    const exportFolder = join(root, "export-tmp");
    await mkdir(exportFolder, { mode: 0o700 });
    const worker = join(root, "worker.mjs");
    await writeFile(worker, "// export worker\n");
    await expect(
      port.start({
        ...startInput,
        args: [worker, join(packageRoot, "export.mjs")],
        cwd: packageRoot,
        readiness: "spawn",
        sandbox: {
          kind: "canvas-export",
          runtime: "bun",
          instanceId: "instance-a",
          packageRoot,
          temporaryDirectory: exportFolder,
          workerEntryPoint: worker,
        },
      }),
    ).rejects.toThrow("could not be started");
    expect(launches).toHaveLength(1);
  });

  it("lets a Homebrew runtime read its own libraries and OpenSSL config, not the rest of the prefix", async () => {
    let profile: string | undefined;
    const spawn = ((...input: Parameters<typeof nodeSpawn>) => {
      const [command, args, options] = input;
      profile = String(args?.[1]);
      return nodeSpawn(command, ["-e", ""], options);
    }) as typeof nodeSpawn;
    const port = createNodeExtensionProcessPort({
      spawn,
      shutdownTimeoutMs: 100,
      platform: "darwin",
      sandboxPath: process.execPath,
    });
    const child = await port
      .start({
        ...startInput,
        command: "/opt/homebrew/Cellar/node/26.7.0/bin/node",
        readiness: "spawn",
        sandbox: {
          kind: "macos-seatbelt",
          scope: {
            hostId: "local",
            mode: "work",
            projectId: null,
            threadId: "thread-1",
            providerFamily: "openai-compatible",
          },
          allowRead: ["/Users/example/plugin"],
          allowWrite: ["/Users/example/plugin-data"],
          allowNetwork: false,
        },
      } as never)
      .catch(() => undefined);
    await child?.stop().catch(() => undefined);

    expect(profile).toContain('(allow file-read* (subpath "/opt/homebrew/Cellar"))');
    expect(profile).toContain('(allow file-read* (subpath "/opt/homebrew/opt"))');
    expect(profile).toContain('(allow file-read* (subpath "/opt/homebrew/etc/openssl@3"))');
    expect(profile).not.toContain('(subpath "/opt/homebrew")');
    expect(profile).not.toContain("/opt/homebrew/var");
    expect(profile).toContain('(allow file-read-metadata (literal "/Users/example"))');
    expect(profile).not.toContain('(allow file-read* (subpath "/Users/example"))');
  });

  macosOnly("starts a runtime script from a plugin folder under the home directory", async () => {
    const pluginRoot = await mkdtemp(join(homedir(), ".octant-extension-sandbox-plugin-"));
    receiptDirectories.push(pluginRoot);
    const script = join(pluginRoot, "server.mjs");
    await writeFile(
      script,
      "process.stdout.write('OCTANT_EXTENSION_READY\\n'); setInterval(() => undefined, 1000);\n",
    );
    const port = createNodeExtensionProcessPort({ shutdownTimeoutMs: 100 });
    const child = await port.start({
      ...startInput,
      args: [script],
      cwd: pluginRoot,
      sandbox: {
        kind: "macos-seatbelt",
        scope: {
          hostId: "local",
          mode: "work",
          projectId: null,
          threadId: "thread-1",
          providerFamily: "openai-compatible",
        },
        allowRead: [pluginRoot],
        allowWrite: [pluginRoot],
        allowNetwork: false,
      },
    } as never);
    try {
      await expect(child.ready).resolves.toBeUndefined();
    } finally {
      await child.stop().catch(() => undefined);
    }
  });

  macosOnly("denies sandboxed extension reads outside the declared roots", async () => {
    const secretDirectory = await mkdtemp(join(homedir(), ".octant-extension-sandbox-test-"));
    const allowedDirectory = await mkdtemp(join(homedir(), ".octant-extension-sandbox-allowed-"));
    receiptDirectories.push(secretDirectory, allowedDirectory);
    const secretPath = join(secretDirectory, "private.txt");
    const allowedPath = join(allowedDirectory, "public.txt");
    await writeFile(secretPath, "private");
    await writeFile(allowedPath, "public");
    const port = createNodeExtensionProcessPort({ shutdownTimeoutMs: 100 });
    const readUnderSandbox = async (path: string) => {
      const child = await port.start({
        ...startInput,
        args: ["-e", `require("node:fs").readFileSync(${JSON.stringify(path)})`],
        readiness: "spawn",
        sandbox: {
          kind: "macos-seatbelt",
          scope: {
            hostId: "local",
            mode: "chat",
            projectId: null,
            threadId: "thread-1",
            providerFamily: "openai-compatible",
          },
          allowRead: [process.cwd(), allowedDirectory],
          allowWrite: [tmpdir()],
          allowNetwork: false,
        },
      } as never);
      return (await child.wait).code;
    };

    // The allowed read succeeding is what shows the refusal below is the
    // sandbox at work, not a runtime that could not start at all.
    expect(await readUnderSandbox(allowedPath)).toBe(0);
    expect(await readUnderSandbox(secretPath)).not.toBe(0);
  });

  it("owns a detached child process and reaps its process group on stop", async () => {
    const port = createNodeExtensionProcessPort({ shutdownTimeoutMs: 100 });
    const child = await port.start(startInput);
    expect(child.pid).toBeGreaterThan(0);
    await child.ready;
    await child.stop();
    await vi.waitFor(() => expect(() => process.kill(child.pid, 0)).toThrow(), { timeout: 2_000 });
  });

  it("cancels a started child when its signal is aborted", async () => {
    const controller = new AbortController();
    const port = createNodeExtensionProcessPort({ shutdownTimeoutMs: 100 });
    const child = await port.start({ ...startInput, signal: controller.signal });
    controller.abort();
    await expect(child.wait).resolves.toMatchObject({ signal: expect.any(String) });
  });

  it("does not report ready when a spawned child exits before the handshake", async () => {
    const port = createNodeExtensionProcessPort({ shutdownTimeoutMs: 100 });
    const child = await port.start({
      ...startInput,
      args: ["-e", "process.exit(0)"],
    });

    await expect(child.ready).rejects.toThrow("readiness handshake");
    await expect(child.wait).resolves.toMatchObject({ code: 0 });
  });

  it("keeps a spawned child unavailable until the bounded supervisor timeout", async () => {
    const port = createNodeExtensionProcessPort({ shutdownTimeoutMs: 100 });
    const evidence: unknown[] = [];
    const runtime = new ExtensionSupervisor({
      process: port,
      clock: () => "2026-07-29T12:00:00.000Z",
      authorizeLaunch: async () => true,
      evidence: (event) => evidence.push(event),
      limits: { startupTimeoutMs: 25, drainTimeoutMs: 100 },
    });

    await expect(
      runtime.start({
        extensionId: startInput.extensionId,
        packageId: startInput.packageId,
        componentId: startInput.componentId,
        version: startInput.version,
        digest: startInput.digest,
        entryPoint: process.execPath,
        command: process.execPath,
        args: ["-e", "setInterval(() => undefined, 1000)"],
        cwd: process.cwd(),
        env: startInput.env,
        effective: true,
        approved: true,
        authority: { kind: "trusted-extension", extensionId: startInput.extensionId },
      }),
    ).rejects.toMatchObject({ category: "waiting" });
    expect(evidence).not.toContainEqual(expect.objectContaining({ state: "ready" }));
  });

  it("terminates a child that exceeds the bounded output budget", async () => {
    const port = createNodeExtensionProcessPort({ shutdownTimeoutMs: 100 });
    const child = await port.start({
      ...startInput,
      args: ["-e", "process.stdout.write('x'.repeat(2048)); setInterval(() => undefined, 1000)"],
      maxOutputBytes: 1024,
    });

    await expect(child.wait).resolves.toMatchObject({ signal: expect.any(String) });
  });

  it("does not count interactive MCP protocol stdout against the diagnostic budget", async () => {
    const port = createNodeExtensionProcessPort({ shutdownTimeoutMs: 100 });
    const child = await port.start({
      ...startInput,
      args: ["-e", "process.stdout.write('x'.repeat(2048)); setInterval(() => undefined, 1000)"],
      maxOutputBytes: 1024,
      readiness: "spawn",
    });

    await child.ready;
    const state = await Promise.race([
      child.wait.then(() => "exited" as const),
      new Promise<"running">((resolve) => setTimeout(() => resolve("running"), 50)),
    ]);
    expect(state).toBe("running");
    await child.stop();
  });

  it("persists redacted ownership receipts and lets a fresh port reconcile an orphan", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-extension-receipts-"));
    receiptDirectories.push(receiptDirectory);
    const firstPort = createNodeExtensionProcessPort({ receiptDirectory, shutdownTimeoutMs: 100 });
    const child = await firstPort.start(startInput);
    const receiptFile = (await readdir(receiptDirectory))[0];
    expect(receiptFile).toMatch(/^receipt-[a-f0-9]{64}\.json$/);
    const stored = await readFile(join(receiptDirectory, receiptFile!), "utf8");
    expect(stored).not.toContain(process.cwd());
    expect(stored).not.toContain("setInterval");

    const freshPort = createNodeExtensionProcessPort({ receiptDirectory, shutdownTimeoutMs: 100 });
    await expect(freshPort.receipts()).resolves.toMatchObject([
      { extensionId: startInput.extensionId, packageId: startInput.packageId, state: "running" },
    ]);
    const runtime = new ExtensionSupervisor({
      process: freshPort,
      clock: () => "2026-07-29T12:00:00.000Z",
      authorizeLaunch: async () => true,
      limits: { drainTimeoutMs: 100 },
    });
    await runtime.reconcile();
    await vi.waitFor(async () => expect(await freshPort.receipts()).toHaveLength(0));
    await vi.waitFor(() => expect(() => process.kill(child.pid, 0)).toThrow());
  });

  it("persists a strong process identity in the durable ownership receipt", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-extension-receipts-"));
    receiptDirectories.push(receiptDirectory);
    const processIdentity = `sha256:${"b".repeat(64)}`;
    const port = createNodeExtensionProcessPort({
      receiptDirectory,
      shutdownTimeoutMs: 100,
      processIdentity: async () => processIdentity,
    });
    const child = await port.start(startInput);

    try {
      const receiptFile = (await readdir(receiptDirectory))[0];
      const stored = JSON.parse(await readFile(join(receiptDirectory, receiptFile!), "utf8"));
      expect(stored).toMatchObject({ schemaVersion: 2, processIdentity });
    } finally {
      await child.stop().catch(() => undefined);
    }
  });

  it("deletes a stale receipt without killing a reused pid with a different process identity", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-extension-receipts-"));
    receiptDirectories.push(receiptDirectory);
    const originalIdentity = `sha256:${"c".repeat(64)}`;
    const reusedIdentity = `sha256:${"d".repeat(64)}`;
    let observedIdentity = originalIdentity;
    const processIdentity = vi.fn(async () => observedIdentity);
    const firstPort = createNodeExtensionProcessPort({
      receiptDirectory,
      shutdownTimeoutMs: 100,
      processIdentity,
    });
    const child = await firstPort.start(startInput);

    try {
      observedIdentity = reusedIdentity;
      const freshPort = createNodeExtensionProcessPort({
        receiptDirectory,
        shutdownTimeoutMs: 100,
        processIdentity,
      });
      const runtime = new ExtensionSupervisor({
        process: freshPort,
        clock: () => "2026-07-29T12:00:00.000Z",
        authorizeLaunch: async () => true,
        limits: { drainTimeoutMs: 100 },
      });

      await runtime.reconcile();

      expect(() => process.kill(child.pid, 0)).not.toThrow();
      await expect(freshPort.receipts()).resolves.toEqual([]);
    } finally {
      observedIdentity = originalIdentity;
      await child.stop().catch(() => undefined);
    }
  });

  it("rechecks process identity immediately before stopping a discovered orphan", async () => {
    const receiptDirectory = await mkdtemp(join(tmpdir(), "octant-extension-receipts-"));
    receiptDirectories.push(receiptDirectory);
    const originalIdentity = `sha256:${"e".repeat(64)}`;
    const reusedIdentity = `sha256:${"f".repeat(64)}`;
    let observedIdentity = originalIdentity;
    const processIdentity = vi.fn(async () => observedIdentity);
    const firstPort = createNodeExtensionProcessPort({
      receiptDirectory,
      shutdownTimeoutMs: 100,
      processIdentity,
    });
    const child = await firstPort.start(startInput);

    try {
      const freshPort = createNodeExtensionProcessPort({
        receiptDirectory,
        shutdownTimeoutMs: 100,
        processIdentity,
      });
      const [receipt] = await freshPort.receipts();
      expect(receipt).toBeDefined();

      observedIdentity = reusedIdentity;
      await receipt?.stop?.();

      expect(() => process.kill(child.pid, 0)).not.toThrow();
    } finally {
      observedIdentity = originalIdentity;
      await child.stop().catch(() => undefined);
    }
  });
});

it("stages only the trusted Canvas bootstrap without exposing its host directory", async () => {
  const root = await mkdtemp(join(tmpdir(), "octant-export-profile-"));
  receiptDirectories.push(root);
  const packageRoot = join(root, "package");
  const temporaryDirectory = join(root, "worker-tmp");
  const home = join(root, "home");
  await Promise.all([packageRoot, home].map((path) => mkdir(path)));
  await mkdir(temporaryDirectory, { mode: 0o700 });
  let observed: ReadonlyArray<string> = [];
  const spawn: typeof nodeSpawn = (
    _command: string,
    args?: ReadonlyArray<string> | SpawnOptions,
  ) => {
    if (Array.isArray(args)) observed = args;
    throw new Error("Profile inspection only.");
  };
  const worker = join(root, "host-worker.mjs");
  await writeFile(worker, "// trusted bootstrap\n");
  const port = createNodeExtensionProcessPort({
    platform: "darwin",
    sandboxPath: process.execPath,
    homeDirectory: home,
    spawn,
  });
  await expect(
    port.start({
      ...startInput,
      args: [worker, join(packageRoot, "export.mjs")],
      cwd: packageRoot,
      readiness: "spawn",
      env: { SECRET_TEST_VALUE: "host-only" },
      sandbox: {
        kind: "canvas-export",
        runtime: "bun",
        instanceId: "review",
        packageRoot,
        temporaryDirectory,
        workerEntryPoint: worker,
      },
    }),
  ).rejects.toThrow();
  const profile = observed[1] ?? "";
  expect(profile).toContain("(deny default)");
  expect(profile).not.toContain(`(allow file-read* (literal "${worker}"))`);
  const staged = join(temporaryDirectory, "canvas-export-bootstrap.mjs");
  expect(observed).toContain(staged);
  expect(await readFile(staged, "utf8")).toBe("// trusted bootstrap\n");
  expect(profile).not.toContain(`(allow file-read* (subpath "${root}"))`);
  expect(profile).not.toContain("(allow network");
  expect(profile).not.toContain("(allow process-fork)");
  expect(profile).not.toContain("(allow process-exec)");
});

describe("Linux Bubblewrap confinement for plugin MCP servers and Canvas export workers", () => {
  function mountPairs(
    args: ReadonlyArray<string>,
    flag: "--bind" | "--ro-bind",
  ): ReadonlyArray<readonly [string, string]> {
    const pairs: Array<readonly [string, string]> = [];
    for (let index = 0; index < args.length; index += 1) {
      if (args[index] === "--") break;
      if (args[index] === flag) {
        pairs.push([args[index + 1] ?? "", args[index + 2] ?? ""]);
        index += 2;
      }
    }
    return pairs;
  }

  function tmpfsTargets(args: ReadonlyArray<string>): ReadonlyArray<string> {
    const targets: string[] = [];
    for (let index = 0; index < args.length; index += 1) {
      if (args[index] === "--") break;
      if (args[index] === "--tmpfs") {
        targets.push(args[index + 1] ?? "");
        index += 1;
      }
    }
    return targets;
  }

  async function linuxFixture() {
    const root = realpathSync(await mkdtemp(join(tmpdir(), "octant-linux-ext-bwrap-")));
    receiptDirectories.push(root);
    const home = join(root, "home");
    const pluginRoot = join(root, "plugin");
    const pluginData = join(root, "plugin-data");
    const temporaryDirectory = join(root, "tmp");
    const bwrapPath = join(root, "bwrap");
    await Promise.all([
      mkdir(home),
      mkdir(pluginRoot),
      mkdir(pluginData, { mode: 0o700 }),
      mkdir(temporaryDirectory, { mode: 0o700 }),
    ]);
    await writeFile(bwrapPath, '#!/bin/sh\nexec "$@"\n', { mode: 0o700 });
    await chmod(bwrapPath, 0o700);
    return { root, home, pluginRoot, pluginData, temporaryDirectory, bwrapPath };
  }

  const mcpScope = {
    hostId: "local",
    mode: "work" as const,
    projectId: null,
    threadId: "thread-1",
    providerFamily: "openai-compatible",
  };

  it("confines a network-denied Linux plugin MCP server with isolated namespaces, read-only plugin root, private temp, and stripped secrets", async () => {
    const f = await linuxFixture();
    const serverScript = join(f.pluginRoot, "server.mjs");
    await writeFile(serverScript, "// mcp\n");
    let observed:
      | {
          readonly command: string;
          readonly args: ReadonlyArray<string>;
          readonly env: NodeJS.ProcessEnv | undefined;
        }
      | undefined;
    const spawn = ((...input: Parameters<typeof nodeSpawn>) => {
      const [command, args, options] = input;
      observed = { command: String(command), args: [...(args ?? [])], env: options?.env };
      return nodeSpawn(process.execPath, ["-e", ""], options);
    }) as typeof nodeSpawn;
    const previousCanary = process.env.OCTANT_HOST_CANARY;
    process.env.OCTANT_HOST_CANARY = "host-ambient-secret";
    try {
      const port = createNodeExtensionProcessPort({
        spawn,
        shutdownTimeoutMs: 100,
        platform: "linux",
        sandboxPath: f.bwrapPath,
        homeDirectory: f.home,
      });
      const child = await port.start({
        ...startInput,
        command: process.execPath,
        args: [serverScript],
        cwd: f.pluginRoot,
        readiness: "spawn",
        env: {
          PATH: dirname(process.execPath),
          HOME: f.home,
          TMPDIR: "/tmp",
          PLUGIN_ROOT: f.pluginRoot,
          PLUGIN_DATA: f.pluginData,
          CUSTOM_PLUGIN_FLAG: "keep-me",
          OCTANT_CREDENTIAL: "host-credential",
          OCTANT_SERVER_TOKEN: "host-token",
          ANTHROPIC_API_KEY: "sk-ant-host",
          OPENAI_API_KEY: "sk-openai-host",
          AWS_SECRET_ACCESS_KEY: "aws-secret",
          GH_TOKEN: "gh-secret",
          LD_PRELOAD: "/tmp/evil.so",
          NODE_OPTIONS: "--inspect=0.0.0.0:9229",
          SSH_AUTH_SOCK: "/tmp/ssh-agent.sock",
          XDG_CONFIG_HOME: join(f.home, ".config"),
        },
        sandbox: {
          kind: "linux-bubblewrap",
          scope: mcpScope,
          allowRead: [f.pluginRoot, f.pluginData],
          allowWrite: [f.pluginData],
          allowNetwork: false,
          temporaryDirectory: f.temporaryDirectory,
        },
      });
      await child.stop().catch(() => undefined);
    } finally {
      if (previousCanary === undefined) delete process.env.OCTANT_HOST_CANARY;
      else process.env.OCTANT_HOST_CANARY = previousCanary;
    }

    expect(observed?.command).toBe(f.bwrapPath);
    const args = observed?.args ?? [];
    expect(args).toContain("--unshare-all");
    expect(args).not.toContain("--share-net");
    expect(args).toContain("--new-session");
    expect(args).toContain("--die-with-parent");
    expect(args).toContain("--cap-drop");
    expect(args[args.indexOf("--cap-drop") + 1]).toBe("ALL");
    expect(args).toContain("--remount-ro");
    expect(tmpfsTargets(args)).toContain("/tmp");
    expect(mountPairs(args, "--ro-bind")).toContainEqual(["/proc/sys", "/proc/sys"]);
    expect(mountPairs(args, "--ro-bind")).toContainEqual([f.pluginRoot, f.pluginRoot]);
    expect(mountPairs(args, "--bind")).not.toContainEqual([f.pluginRoot, f.pluginRoot]);
    expect(mountPairs(args, "--bind")).toContainEqual([f.pluginData, f.pluginData]);
    expect(mountPairs(args, "--bind")).toContainEqual([f.temporaryDirectory, f.temporaryDirectory]);
    expect(mountPairs(args, "--ro-bind").some(([, target]) => target === f.home)).toBe(false);
    expect(mountPairs(args, "--bind").some(([, target]) => target === f.home)).toBe(false);
    expect(args.slice(-5)).toEqual(["--chdir", f.pluginRoot, "--", process.execPath, serverScript]);

    const env = observed?.env ?? {};
    expect(env.HOME).toBe(f.temporaryDirectory);
    expect(env.TMPDIR).toBe(f.temporaryDirectory);
    expect(env.PLUGIN_ROOT).toBe(f.pluginRoot);
    expect(env.PLUGIN_DATA).toBe(f.pluginData);
    expect(env.CUSTOM_PLUGIN_FLAG).toBe("keep-me");
    for (const stripped of [
      "OCTANT_HOST_CANARY",
      "OCTANT_CREDENTIAL",
      "OCTANT_SERVER_TOKEN",
      "ANTHROPIC_API_KEY",
      "OPENAI_API_KEY",
      "AWS_SECRET_ACCESS_KEY",
      "GH_TOKEN",
      "LD_PRELOAD",
      "NODE_OPTIONS",
      "SSH_AUTH_SOCK",
      "XDG_CONFIG_HOME",
    ]) {
      expect(env).not.toHaveProperty(stripped);
    }
  });

  it("routes a proxied Linux plugin MCP server through the Unix-socket forwarder without sharing host network", async () => {
    const f = await linuxFixture();
    const socketDir = join(f.root, "egress");
    await mkdir(socketDir, { mode: 0o700 });
    const socketPath = join(socketDir, "proxy.sock");
    let observed:
      | {
          readonly command: string;
          readonly args: ReadonlyArray<string>;
          readonly env: SpawnOptions["env"];
        }
      | undefined;
    const spawn = ((...input: Parameters<typeof nodeSpawn>) => {
      const [command, args, options] = input;
      observed = { command: String(command), args: [...(args ?? [])], env: options?.env };
      return nodeSpawn(process.execPath, ["-e", ""], options);
    }) as typeof nodeSpawn;
    const port = createNodeExtensionProcessPort({
      spawn,
      shutdownTimeoutMs: 100,
      platform: "linux",
      sandboxPath: f.bwrapPath,
      homeDirectory: f.home,
    });
    const child = await port.start({
      ...startInput,
      command: process.execPath,
      args: [join(f.pluginRoot, "server.mjs")],
      cwd: f.pluginRoot,
      readiness: "spawn",
      env: {
        HOME: f.pluginData,
        HTTPS_PROXY: "http://127.0.0.1:3128",
        NODE_USE_ENV_PROXY: "1",
      },
      sandbox: {
        kind: "linux-bubblewrap",
        scope: mcpScope,
        allowRead: [f.pluginRoot, f.pluginData],
        allowWrite: [f.pluginData],
        allowNetwork: false,
        egressProxySocketPath: socketPath,
      },
    });
    const autoTempDir = observed?.env?.TMPDIR;
    expect(typeof autoTempDir).toBe("string");
    expect(statSync(autoTempDir ?? "").mode & 0o777).toBe(0o700);
    await child.stop().catch(() => undefined);

    const args = observed?.args ?? [];
    expect(observed?.command).toBe(f.bwrapPath);
    expect(args).toContain("--unshare-all");
    expect(args).not.toContain("--share-net");
    expect(mountPairs(args, "--ro-bind")).toContainEqual([socketDir, socketDir]);
    expect(args).toContain(join(socketDir, "forwarder.cjs"));
    expect(args).toContain(socketPath);
    expect(args).toContain("3128");
    // HOME stays pluginData since it is inside allowWrite and not host HOME.
    expect(observed?.env?.HOME).toBe(f.pluginData);
    expect(observed?.env?.HTTPS_PROXY).toBe("http://127.0.0.1:3128");
    expect(existsSync(autoTempDir ?? "")).toBe(false);
  });

  it("adds --share-net only when a Linux plugin MCP server explicitly declares network access", async () => {
    const f = await linuxFixture();
    let observedArgs: ReadonlyArray<string> = [];
    const spawn = ((...input: Parameters<typeof nodeSpawn>) => {
      observedArgs = [...(input[1] ?? [])];
      return nodeSpawn(process.execPath, ["-e", ""], input[2]);
    }) as typeof nodeSpawn;
    const port = createNodeExtensionProcessPort({
      spawn,
      shutdownTimeoutMs: 100,
      platform: "linux",
      sandboxPath: f.bwrapPath,
      homeDirectory: f.home,
    });
    const child = await port.start({
      ...startInput,
      command: process.execPath,
      args: [join(f.pluginRoot, "server.mjs")],
      cwd: f.pluginRoot,
      readiness: "spawn",
      sandbox: {
        kind: "linux-bubblewrap",
        scope: mcpScope,
        allowRead: [f.pluginRoot, f.pluginData],
        allowWrite: [f.pluginData],
        allowNetwork: true,
        temporaryDirectory: f.temporaryDirectory,
      },
    });
    await child.stop().catch(() => undefined);
    expect(observedArgs).toContain("--unshare-all");
    expect(observedArgs).toContain("--share-net");
  });

  it("fails closed for Linux plugin MCP servers when bwrap is missing, network policy conflicts, or roots widen host access", async () => {
    const f = await linuxFixture();
    const sharedTemp = join(f.root, "shared-tmp");
    await mkdir(sharedTemp, { mode: 0o755 });
    let spawned = false;
    const spawn = ((...input: Parameters<typeof nodeSpawn>) => {
      spawned = true;
      return nodeSpawn(...input);
    }) as typeof nodeSpawn;
    const missingPort = createNodeExtensionProcessPort({
      spawn,
      shutdownTimeoutMs: 100,
      platform: "linux",
      sandboxPath: join(f.root, "missing-bwrap"),
      homeDirectory: f.home,
    });
    await expect(
      missingPort.start({
        ...startInput,
        command: process.execPath,
        args: [join(f.pluginRoot, "server.mjs")],
        cwd: f.pluginRoot,
        readiness: "spawn",
        sandbox: {
          kind: "linux-bubblewrap",
          scope: mcpScope,
          allowRead: [f.pluginRoot],
          allowWrite: [f.pluginData],
          allowNetwork: false,
          temporaryDirectory: f.temporaryDirectory,
        },
      }),
    ).rejects.toThrow("could not be started");

    const port = createNodeExtensionProcessPort({
      spawn,
      shutdownTimeoutMs: 100,
      platform: "linux",
      sandboxPath: f.bwrapPath,
      homeDirectory: f.home,
    });
    for (const badSandbox of [
      {
        kind: "linux-bubblewrap" as const,
        scope: mcpScope,
        allowRead: [f.home],
        allowWrite: [f.pluginData],
        allowNetwork: false,
        temporaryDirectory: f.temporaryDirectory,
      },
      {
        kind: "linux-bubblewrap" as const,
        scope: mcpScope,
        allowRead: ["/"],
        allowWrite: [f.pluginData],
        allowNetwork: false,
        temporaryDirectory: f.temporaryDirectory,
      },
      {
        kind: "linux-bubblewrap" as const,
        scope: mcpScope,
        allowRead: [f.pluginRoot],
        allowWrite: ["/etc"],
        allowNetwork: false,
        temporaryDirectory: f.temporaryDirectory,
      },
      {
        kind: "linux-bubblewrap" as const,
        scope: mcpScope,
        allowRead: [f.pluginRoot],
        allowWrite: [f.pluginData],
        allowNetwork: false,
        temporaryDirectory: sharedTemp,
      },
      {
        kind: "linux-bubblewrap" as const,
        scope: mcpScope,
        allowRead: [f.pluginRoot],
        allowWrite: [f.pluginData],
        allowNetwork: true,
        egressProxySocketPath: join(f.root, "proxy.sock"),
        temporaryDirectory: f.temporaryDirectory,
      },
    ]) {
      await expect(
        port.start({
          ...startInput,
          command: process.execPath,
          args: [join(f.pluginRoot, "server.mjs")],
          cwd: f.pluginRoot,
          readiness: "spawn",
          sandbox: badSandbox,
        }),
      ).rejects.toThrow("could not be started");
    }
    expect(spawned).toBe(false);
  });

  it("confines a Linux Canvas export worker with Bubblewrap, seccomp fork/exec denial, staged bootstrap, and fixed environment", async () => {
    const f = await linuxFixture();
    const workerHostDir = join(f.root, "host-worker");
    await mkdir(workerHostDir);
    const worker = join(workerHostDir, "canvasExportWorker.mjs");
    await writeFile(worker, "// trusted linux export bootstrap\n");
    const entryPoint = join(f.pluginRoot, "export.mjs");
    await writeFile(entryPoint, "export const canvasExport = {};\n");
    let observed:
      | {
          readonly command: string;
          readonly args: ReadonlyArray<string>;
          readonly env: NodeJS.ProcessEnv | undefined;
        }
      | undefined;
    const spawn = ((...input: Parameters<typeof nodeSpawn>) => {
      const [command, args, options] = input;
      observed = { command: String(command), args: [...(args ?? [])], env: options?.env };
      return nodeSpawn(process.execPath, ["-e", ""], options);
    }) as typeof nodeSpawn;
    const port = createNodeExtensionProcessPort({
      spawn,
      shutdownTimeoutMs: 100,
      platform: "linux",
      sandboxPath: f.bwrapPath,
      homeDirectory: f.home,
    });
    const child = await port.start({
      ...startInput,
      command: process.execPath,
      args: [worker, entryPoint],
      cwd: f.pluginRoot,
      readiness: "spawn",
      env: {
        ANTHROPIC_API_KEY: "sk-host-secret",
        OCTANT_EXTENSION_ID: startInput.extensionId,
      },
      sandbox: {
        kind: "canvas-export",
        runtime: "bun",
        instanceId: "export-linux-1",
        packageRoot: f.pluginRoot,
        temporaryDirectory: f.temporaryDirectory,
        workerEntryPoint: worker,
      },
    });
    await child.stop().catch(() => undefined);

    // Seccomp-wrapped bwrap launch via /bin/sh -c 'exec "$bwrap" --seccomp 3 ...'
    expect(observed?.command).toBe("/bin/sh");
    const wrapperArgs = observed?.args ?? [];
    expect(wrapperArgs[2]).toBe("octant-bwrap");
    expect(wrapperArgs[3]).toBe(f.bwrapPath);
    const bwrapArgs = wrapperArgs.slice(5);
    expect(bwrapArgs).toContain("--unshare-all");
    expect(bwrapArgs).not.toContain("--share-net");
    expect(bwrapArgs).toContain("--new-session");
    expect(bwrapArgs).toContain("--die-with-parent");
    expect(bwrapArgs).toContain("--cap-drop");
    expect(bwrapArgs[bwrapArgs.indexOf("--cap-drop") + 1]).toBe("ALL");
    expect(tmpfsTargets(bwrapArgs)).toContain("/tmp");
    expect(tmpfsTargets(bwrapArgs)).toContain("/bin");
    expect(tmpfsTargets(bwrapArgs)).toContain("/usr/bin");
    expect(mountPairs(bwrapArgs, "--ro-bind")).toContainEqual([f.pluginRoot, f.pluginRoot]);
    expect(mountPairs(bwrapArgs, "--bind")).toEqual([[f.temporaryDirectory, f.temporaryDirectory]]);
    // Host directory holding canvasExportWorker.mjs must never be bound into the capsule.
    expect(mountPairs(bwrapArgs, "--ro-bind").some(([, target]) => target === workerHostDir)).toBe(
      false,
    );
    const staged = join(f.temporaryDirectory, "canvas-export-bootstrap.mjs");
    expect(await readFile(staged, "utf8")).toBe("// trusted linux export bootstrap\n");
    expect(statSync(staged).mode & 0o777).toBe(0o400);
    expect(bwrapArgs.slice(-6)).toEqual([
      "--chdir",
      f.pluginRoot,
      "--",
      process.execPath,
      staged,
      entryPoint,
    ]);
    expect(observed?.env).toEqual({
      PATH: "/usr/bin:/bin",
      LANG: "en_US.UTF-8",
      HOME: f.temporaryDirectory,
      TMPDIR: f.temporaryDirectory,
    });
  });

  it("confines a Linux Canvas export worker on Electron's Node and refuses system-dir Electron paths", async () => {
    const f = await linuxFixture();
    const electronDir = join(f.root, "opt-octant");
    await mkdir(electronDir);
    const electron = join(electronDir, "octant");
    await writeFile(electron, "#!/bin/sh\n", { mode: 0o755 });
    const worker = join(f.root, "worker.mjs");
    await writeFile(worker, "// worker\n");
    const entryPoint = join(f.pluginRoot, "export.mjs");
    await writeFile(entryPoint, "export const canvasExport = {};\n");
    let observed:
      | { readonly args: ReadonlyArray<string>; readonly env: SpawnOptions["env"] }
      | undefined;
    const spawn = ((...input: Parameters<typeof nodeSpawn>) => {
      observed = { args: [...(input[1] ?? [])], env: input[2]?.env };
      return nodeSpawn(process.execPath, ["-e", ""], input[2]);
    }) as typeof nodeSpawn;
    const port = createNodeExtensionProcessPort({
      spawn,
      shutdownTimeoutMs: 100,
      platform: "linux",
      sandboxPath: f.bwrapPath,
      homeDirectory: f.home,
    });
    const child = await port.start({
      ...startInput,
      command: electron,
      args: [worker, entryPoint],
      cwd: f.pluginRoot,
      readiness: "spawn",
      sandbox: {
        kind: "canvas-export",
        runtime: "electron-node",
        instanceId: "export-electron-linux",
        packageRoot: f.pluginRoot,
        temporaryDirectory: f.temporaryDirectory,
        workerEntryPoint: worker,
      },
    });
    await child.stop().catch(() => undefined);

    const bwrapArgs = observed?.args.slice(5) ?? [];
    expect(mountPairs(bwrapArgs, "--ro-bind")).toContainEqual([electronDir, electronDir]);
    expect(observed?.env).toEqual({
      PATH: "/usr/bin:/bin",
      LANG: "en_US.UTF-8",
      HOME: f.temporaryDirectory,
      TMPDIR: f.temporaryDirectory,
      ELECTRON_RUN_AS_NODE: "1",
    });

    const freshTmp = join(f.root, "tmp-bad-electron");
    await mkdir(freshTmp, { mode: 0o700 });
    await expect(
      port.start({
        ...startInput,
        command: "/usr/bin/electron",
        args: [worker, entryPoint],
        cwd: f.pluginRoot,
        readiness: "spawn",
        sandbox: {
          kind: "canvas-export",
          runtime: "electron-node",
          instanceId: "export-electron-bad",
          packageRoot: f.pluginRoot,
          temporaryDirectory: freshTmp,
          workerEntryPoint: worker,
        },
      }),
    ).rejects.toThrow("could not be started");
  });
});
