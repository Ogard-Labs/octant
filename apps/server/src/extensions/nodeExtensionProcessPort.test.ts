import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { spawn as nodeSpawn, type SpawnOptions } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readProcessGroupWitnesses } from "../process/nodeOwnedProcessReceipt";
import { WindowsConfinementLeaseStore } from "../process/windowsConfinementRecovery";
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

  it("runs an outside driver on Linux without confinement, with its fixed environment, and refuses a Canvas export target there", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-driver-linux-"));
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
    await expect(
      port.start({
        ...startInput,
        readiness: "spawn",
        sandbox: {
          kind: "canvas-export",
          runtime: "bun",
          instanceId: "instance-a",
          packageRoot,
          temporaryDirectory: exportFolder,
          workerEntryPoint: join(packageRoot, "worker.mjs"),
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

describe("Windows extension confinement in nodeExtensionProcessPort", () => {
  function windowsScope(threadId: string) {
    return {
      hostId: "local",
      mode: "code" as const,
      projectId: null,
      threadId,
      providerFamily: "openai-compatible",
    };
  }

  async function createWindowsFixture(prefix: string) {
    const scratch = await mkdtemp(join(tmpdir(), prefix));
    receiptDirectories.push(scratch);
    const leaseDirectory = join(scratch, "leases");
    if (process.platform !== "win32") {
      return {
        scratch,
        leaseDirectory,
        homeDirectory: "C:\\Users\\alice",
        launcherPath: "C:\\Program Files\\Octant\\resources\\native\\octant-windows-confine.exe",
        nodeExe: "C:\\Program Files\\nodejs\\node.exe",
        electronExe: "C:\\Program Files\\Octant\\Octant.exe",
        pluginRoot: "C:\\Plugins\\demo-mcp",
        pluginData: "C:\\OctantData\\plugin-data\\demo-mcp",
        temporaryDirectory: "C:\\OctantTemp\\mcp-scratch",
        exportPackageRoot: "C:\\Plugins\\export-target",
        exportTemporaryDirectory: "C:\\OctantTemp\\export-scratch",
        exportWorkerEntry: "C:\\Program Files\\Octant\\resources\\canvasExportWorker.mjs",
      };
    }
    const nativeRoot = realpathSync.native(scratch);
    const homeDirectory = join(nativeRoot, "home");
    const nativeDir = join(nativeRoot, "native");
    const launcherPath = join(nativeDir, "octant-windows-confine.exe");
    const pluginRoot = join(nativeRoot, "plugins", "demo-mcp");
    const pluginData = join(nativeRoot, "data", "demo-mcp");
    const temporaryDirectory = join(nativeRoot, "mcp-scratch");
    const exportPackageRoot = join(nativeRoot, "plugins", "export-target");
    const exportTemporaryDirectory = join(nativeRoot, "export-scratch");
    const exportWorkerEntry = join(nativeRoot, "canvasExportWorker.mjs");
    await Promise.all(
      [
        homeDirectory,
        nativeDir,
        pluginRoot,
        pluginData,
        temporaryDirectory,
        exportPackageRoot,
        exportTemporaryDirectory,
      ].map((directory) => mkdir(directory, { recursive: true })),
    );
    await writeFile(launcherPath, "");
    await writeFile(exportWorkerEntry, "// trusted bootstrap\n");
    const nodeExe = realpathSync.native(process.execPath);
    return {
      scratch,
      leaseDirectory: realpathSync.native(leaseDirectory),
      homeDirectory,
      launcherPath,
      nodeExe,
      electronExe: nodeExe,
      pluginRoot,
      pluginData,
      temporaryDirectory,
      exportPackageRoot,
      exportTemporaryDirectory,
      exportWorkerEntry,
    };
  }

  function makeDummySpawn(
    scratch: string,
    onSpawn: (command: string, args: ReadonlyArray<string>, options: SpawnOptions) => void,
  ): typeof nodeSpawn {
    return ((...call: Parameters<typeof nodeSpawn>) => {
      const [command, args, options] = call;
      onSpawn(command, Array.isArray(args) ? args : [], options ?? {});
      return nodeSpawn(process.execPath, ["-e", "setInterval(() => undefined, 1000)"], {
        cwd: scratch,
        detached: process.platform !== "win32",
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      });
    }) as typeof nodeSpawn;
  }

  it("confines a Windows stdio MCP server via octant-windows-confine.exe with minimal ACLs, no network by default, stripped env, and durable lease cleanup", async () => {
    const fixture = await createWindowsFixture("octant-win-mcp-port-");
    const runRecovery = vi.fn(async () => true);
    const leaseStore = new WindowsConfinementLeaseStore({
      leaseDirectory: fixture.leaseDirectory,
      runRecovery,
      isProcessAlive: () => false,
      readProcessIdentity: async () => undefined,
    });
    let observed:
      | {
          readonly command: string;
          readonly args: ReadonlyArray<string>;
          readonly options: SpawnOptions;
        }
      | undefined;
    const port = createNodeExtensionProcessPort({
      platform: "win32",
      homeDirectory: fixture.homeDirectory,
      shutdownTimeoutMs: 500,
      windowsConfinement: {
        launcherPath: fixture.launcherPath,
        launchId: "0123456789abcdef0123456789abcdef",
        readDirectory: () => [],
        leaseStore,
      },
      environment: {
        SystemRoot: "C:\\Windows",
        OPENAI_API_KEY: "sk-host-secret",
        GH_TOKEN: "ghp-host-secret",
        OCTANT_BRIDGE_SECRET: "bridge-secret",
      },
      spawn: makeDummySpawn(fixture.scratch, (command, args, options) => {
        observed = { command, args, options };
      }),
    });

    const child = await port.start({
      ...startInput,
      command: fixture.nodeExe,
      args: [`${fixture.pluginRoot}\\server.mjs`],
      cwd: fixture.pluginRoot,
      env: {
        PLUGIN_ROOT: fixture.pluginRoot,
        PLUGIN_DATA: fixture.pluginData,
        CUSTOM_PLUGIN_FLAG: "enabled",
        NODE_OPTIONS: "--inspect=0.0.0.0:9229",
        ELECTRON_RUN_AS_NODE: "1",
        OCTANT_INTERNAL_TOKEN: "must-be-stripped",
      },
      readiness: "spawn",
      sandbox: {
        kind: "windows-appcontainer",
        scope: windowsScope("thread-win-1"),
        allowRead: [fixture.pluginRoot],
        allowWrite: [fixture.pluginData],
        temporaryDirectory: fixture.temporaryDirectory,
        allowNetwork: false,
      },
    });

    const activeLeases = await readdir(fixture.leaseDirectory);
    expect(activeLeases).toEqual(["0123456789abcdef0123456789abcdef.json"]);
    const leaseRecord = JSON.parse(
      await readFile(join(fixture.leaseDirectory, "0123456789abcdef0123456789abcdef.json"), "utf8"),
    ) as { readonly launcherPid?: number };
    expect(leaseRecord.launcherPid).toBe(child.pid);
    await child.stop();

    expect(observed?.command).toBe(fixture.launcherPath);
    expect(observed?.options.windowsHide).toBe(true);
    expect(observed?.args).toEqual([
      "--container",
      "Octant.Confined.0123456789abcdef0123456789abcdef",
      "--grant-read",
      fixture.pluginRoot,
      "--grant-modify",
      fixture.temporaryDirectory,
      "--grant-modify",
      fixture.pluginData,
      "--grant-read",
      fixture.nodeExe.slice(0, fixture.nodeExe.lastIndexOf("\\")),
      "--cwd",
      fixture.pluginRoot,
      "--",
      fixture.nodeExe,
      "--preserve-symlinks",
      "--preserve-symlinks-main",
      `${fixture.pluginRoot}\\server.mjs`,
    ]);
    expect(observed?.args).not.toContain("--capability");
    expect(observed?.options.env).toEqual({
      PLUGIN_ROOT: fixture.pluginRoot,
      PLUGIN_DATA: fixture.pluginData,
      CUSTOM_PLUGIN_FLAG: "enabled",
      SYSTEMROOT: "C:\\Windows",
      WINDIR: "C:\\Windows",
      PATH: "C:\\Windows\\System32;C:\\Windows",
      TEMP: fixture.temporaryDirectory,
      TMP: fixture.temporaryDirectory,
      HOME: fixture.pluginData,
      USERPROFILE: fixture.pluginData,
    });
    expect(await readdir(fixture.leaseDirectory)).toEqual([]);
    expect(runRecovery).toHaveBeenCalledTimes(1);
  });

  it("grants AppContainer network capabilities to a Windows MCP server only when allowNetwork is true", async () => {
    const fixture = await createWindowsFixture("octant-win-mcp-net-");
    let observedArgs: ReadonlyArray<string> = [];
    const port = createNodeExtensionProcessPort({
      platform: "win32",
      homeDirectory: fixture.homeDirectory,
      shutdownTimeoutMs: 500,
      windowsConfinement: {
        launcherPath: fixture.launcherPath,
        launchId: "abcdef0123456789abcdef0123456789",
        readDirectory: () => [],
      },
      spawn: makeDummySpawn(fixture.scratch, (_command, args) => {
        observedArgs = args;
      }),
    });

    const child = await port.start({
      ...startInput,
      command: fixture.nodeExe,
      args: [`${fixture.pluginRoot}\\server.mjs`],
      cwd: fixture.pluginRoot,
      env: { PLUGIN_ROOT: fixture.pluginRoot, PLUGIN_DATA: fixture.pluginData },
      readiness: "spawn",
      sandbox: {
        kind: "windows-appcontainer",
        scope: windowsScope("thread-win-net"),
        allowRead: [fixture.pluginRoot],
        allowWrite: [fixture.pluginData],
        temporaryDirectory: fixture.temporaryDirectory,
        allowNetwork: true,
      },
    });
    await child.stop();

    expect(observedArgs).toContain("--capability");
    expect(observedArgs).toContain("internetClient");
    expect(observedArgs).toContain("privateNetworkClientServer");
  });

  it("confines a Windows Canvas export worker with active-process-limit 1, zero network, staged bootstrap, and stripped env", async () => {
    const fixture = await createWindowsFixture("octant-win-export-port-");
    const runRecovery = vi.fn(async () => true);
    const leaseStore = new WindowsConfinementLeaseStore({
      leaseDirectory: fixture.leaseDirectory,
      runRecovery,
      isProcessAlive: () => false,
      readProcessIdentity: async () => undefined,
    });
    let observed:
      | {
          readonly command: string;
          readonly args: ReadonlyArray<string>;
          readonly options: SpawnOptions;
        }
      | undefined;
    const port = createNodeExtensionProcessPort({
      platform: "win32",
      homeDirectory: fixture.homeDirectory,
      shutdownTimeoutMs: 500,
      windowsConfinement: {
        launcherPath: fixture.launcherPath,
        launchId: "11111111222222223333333344444444",
        readDirectory: () => [],
        leaseStore,
      },
      environment: {
        SystemRoot: "C:\\Windows",
        OPENAI_API_KEY: "sk-must-not-leak",
      },
      spawn: makeDummySpawn(fixture.scratch, (command, args, options) => {
        observed = { command, args, options };
      }),
    });

    const child = await port.start({
      ...startInput,
      command: fixture.electronExe,
      args: [fixture.exportWorkerEntry, `${fixture.exportPackageRoot}\\export.mjs`],
      cwd: fixture.exportPackageRoot,
      env: {
        SECRET_FROM_CALLER: "must-be-dropped",
        NODE_OPTIONS: "--inspect=0.0.0.0:9229",
      },
      readiness: "spawn",
      sandbox: {
        kind: "canvas-export",
        runtime: "electron-node",
        instanceId: "export-win-1",
        packageRoot: fixture.exportPackageRoot,
        temporaryDirectory: fixture.exportTemporaryDirectory,
        workerEntryPoint: fixture.exportWorkerEntry,
      },
    });
    await child.stop();

    const stagedBootstrap = `${fixture.exportTemporaryDirectory}\\canvas-export-bootstrap.mjs`;
    expect(observed?.command).toBe(fixture.launcherPath);
    expect(observed?.options.windowsHide).toBe(true);
    expect(observed?.args).toEqual([
      "--container",
      "Octant.Confined.11111111222222223333333344444444",
      "--grant-read",
      fixture.exportPackageRoot,
      "--grant-modify",
      fixture.exportTemporaryDirectory,
      "--grant-read",
      fixture.electronExe.slice(0, fixture.electronExe.lastIndexOf("\\")),
      "--active-process-limit",
      "1",
      "--cwd",
      fixture.exportPackageRoot,
      "--",
      fixture.electronExe,
      "--preserve-symlinks",
      "--preserve-symlinks-main",
      stagedBootstrap,
      `${fixture.exportPackageRoot}\\export.mjs`,
    ]);
    expect(observed?.args).not.toContain("--capability");
    expect(observed?.args).not.toContain(fixture.exportWorkerEntry);
    expect(observed?.options.env).toEqual({
      SYSTEMROOT: "C:\\Windows",
      WINDIR: "C:\\Windows",
      PATH: "C:\\Windows\\System32;C:\\Windows",
      TEMP: fixture.exportTemporaryDirectory,
      TMP: fixture.exportTemporaryDirectory,
      HOME: fixture.exportTemporaryDirectory,
      USERPROFILE: fixture.exportTemporaryDirectory,
      ELECTRON_RUN_AS_NODE: "1",
    });
    expect(await readdir(fixture.leaseDirectory)).toEqual([]);
    expect(runRecovery).toHaveBeenCalledTimes(1);
  });

  it("fails closed on Windows without calling spawn when confinement is missing, sandbox is omitted or unsupported, or grants violate boundaries", async () => {
    const fixture = await createWindowsFixture("octant-win-refusal-");
    let spawnCalls = 0;
    const spawn: typeof nodeSpawn = () => {
      spawnCalls += 1;
      throw new Error("spawn must never run on a refused Windows launch");
    };

    const noConfinementPort = createNodeExtensionProcessPort({
      platform: "win32",
      homeDirectory: fixture.homeDirectory,
      spawn,
    });
    await expect(
      noConfinementPort.start({
        ...startInput,
        command: fixture.nodeExe,
        args: [`${fixture.pluginRoot}\\server.mjs`],
        cwd: fixture.pluginRoot,
        readiness: "spawn",
        sandbox: {
          kind: "windows-appcontainer",
          scope: windowsScope("t-1"),
          allowRead: [fixture.pluginRoot],
          allowWrite: [fixture.pluginData],
          temporaryDirectory: fixture.temporaryDirectory,
          allowNetwork: false,
        },
      }),
    ).rejects.toThrow("could not be started");

    const confinedPort = createNodeExtensionProcessPort({
      platform: "win32",
      homeDirectory: fixture.homeDirectory,
      windowsConfinement: {
        launcherPath: fixture.launcherPath,
        readDirectory: () => [],
      },
      spawn,
    });

    // Omitted sandbox fails closed (never falls back to unwrapped spawn).
    await expect(
      confinedPort.start({
        ...startInput,
        command: fixture.nodeExe,
        args: [`${fixture.pluginRoot}\\server.mjs`],
        cwd: fixture.pluginRoot,
        readiness: "spawn",
      }),
    ).rejects.toThrow("could not be started");

    // macos-seatbelt and outside-driver are refused on Windows.
    await expect(
      confinedPort.start({
        ...startInput,
        command: fixture.nodeExe,
        args: [`${fixture.pluginRoot}\\server.mjs`],
        cwd: fixture.pluginRoot,
        readiness: "spawn",
        sandbox: {
          kind: "macos-seatbelt",
          scope: windowsScope("t-2"),
          allowRead: [fixture.pluginRoot],
          allowWrite: [fixture.pluginData],
          allowNetwork: false,
        },
      }),
    ).rejects.toThrow("could not be started");

    await expect(
      confinedPort.start({
        ...startInput,
        command: fixture.nodeExe,
        args: [`${fixture.exportPackageRoot}\\driver.mjs`],
        cwd: fixture.exportPackageRoot,
        readiness: "spawn",
        sandbox: {
          kind: "outside-driver",
          runtime: "bun",
          instanceId: "driver-1",
          packageRoot: fixture.exportPackageRoot,
          temporaryDirectory: fixture.exportTemporaryDirectory,
        },
      }),
    ).rejects.toThrow("could not be started");

    // .cmd shim is refused on Windows.
    await expect(
      confinedPort.start({
        ...startInput,
        command: "C:\\Plugins\\demo-mcp\\run.cmd",
        args: [],
        cwd: fixture.pluginRoot,
        readiness: "spawn",
        sandbox: {
          kind: "windows-appcontainer",
          scope: windowsScope("t-3"),
          allowRead: [fixture.pluginRoot],
          allowWrite: [fixture.pluginData],
          temporaryDirectory: fixture.temporaryDirectory,
          allowNetwork: false,
        },
      }),
    ).rejects.toThrow("could not be started");

    // Host loopback proxy ports are refused on Windows AppContainer.
    await expect(
      confinedPort.start({
        ...startInput,
        command: fixture.nodeExe,
        args: [`${fixture.pluginRoot}\\server.mjs`],
        cwd: fixture.pluginRoot,
        readiness: "spawn",
        sandbox: {
          kind: "windows-appcontainer",
          scope: windowsScope("t-4"),
          allowRead: [fixture.pluginRoot],
          allowWrite: [fixture.pluginData],
          temporaryDirectory: fixture.temporaryDirectory,
          allowNetwork: false,
          allowLoopbackPorts: [43123],
        },
      }),
    ).rejects.toThrow("could not be started");

    // Protected secret-guard location is refused.
    await expect(
      confinedPort.start({
        ...startInput,
        command: fixture.nodeExe,
        args: [`${fixture.pluginRoot}\\server.mjs`],
        cwd: fixture.pluginRoot,
        readiness: "spawn",
        sandbox: {
          kind: "windows-appcontainer",
          scope: windowsScope("t-5"),
          allowRead: [fixture.pluginRoot, `${fixture.homeDirectory}\\.ssh`],
          allowWrite: [fixture.pluginData],
          temporaryDirectory: fixture.temporaryDirectory,
          allowNetwork: false,
        },
      }),
    ).rejects.toThrow("could not be started");

    // Writable grant overlapping read-only plugin bundle is refused.
    await expect(
      confinedPort.start({
        ...startInput,
        command: fixture.nodeExe,
        args: [`${fixture.pluginRoot}\\server.mjs`],
        cwd: fixture.pluginRoot,
        readiness: "spawn",
        sandbox: {
          kind: "windows-appcontainer",
          scope: windowsScope("t-6"),
          allowRead: [fixture.pluginRoot],
          allowWrite: [fixture.pluginRoot],
          temporaryDirectory: fixture.temporaryDirectory,
          allowNetwork: false,
        },
      }),
    ).rejects.toThrow("could not be started");

    expect(spawnCalls).toBe(0);
  });

  it("releases a recorded Windows confinement lease when spawning the launcher throws", async () => {
    const fixture = await createWindowsFixture("octant-win-spawn-fail-");
    const runRecovery = vi.fn(async () => true);
    const leaseStore = new WindowsConfinementLeaseStore({
      leaseDirectory: fixture.leaseDirectory,
      runRecovery,
      isProcessAlive: () => false,
      readProcessIdentity: async () => undefined,
    });
    const throwingSpawn = (() => {
      throw new Error("ENOENT");
    }) as typeof nodeSpawn;
    const port = createNodeExtensionProcessPort({
      platform: "win32",
      homeDirectory: fixture.homeDirectory,
      windowsConfinement: {
        launcherPath: fixture.launcherPath,
        launchId: "fedcba9876543210fedcba9876543210",
        readDirectory: () => [],
        leaseStore,
      },
      spawn: throwingSpawn,
    });

    await expect(
      port.start({
        ...startInput,
        command: fixture.nodeExe,
        args: [`${fixture.pluginRoot}\\server.mjs`],
        cwd: fixture.pluginRoot,
        readiness: "spawn",
        sandbox: {
          kind: "windows-appcontainer",
          scope: windowsScope("t-spawn-fail"),
          allowRead: [fixture.pluginRoot],
          allowWrite: [fixture.pluginData],
          temporaryDirectory: fixture.temporaryDirectory,
          allowNetwork: false,
        },
      }),
    ).rejects.toThrow("could not be started");

    expect(await readdir(fixture.leaseDirectory)).toEqual([]);
    expect(runRecovery).toHaveBeenCalledTimes(1);
  });
});
