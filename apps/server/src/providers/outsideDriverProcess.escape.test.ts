import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { chmod, copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer, type Server } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { decodeProviderInstanceId, type OutsideProviderDriverReference } from "@octant/contracts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ExtensionSupervisor, type OutsideDriverRuntime } from "../extensions/extensionSupervisor";
import { createNodeExtensionProcessPort } from "../extensions/nodeExtensionProcessPort";
import { buildBubblewrapLaunch } from "../process/linuxConfinement";
import { prepareLinuxExecOnlyHelper } from "../process/linuxPinnedLaunch";
import { OutsideDriverProcesses } from "./outsideDriverProcess";

/**
 * Escape tests for the outside driver profile, against real OS confinement:
 * Seatbelt on macOS and Bubblewrap + process-deny seccomp on Linux, on each
 * runtime a driver runs on (Bun, and Electron's Node when its binary is
 * present). On Linux, `OCTANT_REQUIRE_LINUX_ISOLATION=1` makes missing `bwrap`
 * fail instead of skipping.
 */
const onMacos = process.platform === "darwin" ? describe : describe.skip;
const linuxHasBwrap =
  process.platform === "linux" &&
  (process.env["OCTANT_REQUIRE_LINUX_ISOLATION"] === "1" ||
    spawnSync("/usr/bin/bwrap", ["--version"]).status === 0);
const onLinuxBubblewrap = linuxHasBwrap ? describe : describe.skip;

const instanceId = decodeProviderInstanceId("82000000-0000-4000-8000-000000000a01");
const driver = {
  extensionId: "82000000-0000-4000-8000-000000000001",
  packageId: "82000000-0000-4000-8000-000000000002",
  componentId: "driver",
  version: "0.1.0",
  digest: `sha256:${"c".repeat(64)}`,
} as OutsideProviderDriverReference;

interface EscapeOutcome {
  readonly readPackage: string;
  readonly readOutside: string;
  readonly readHome: string;
  readonly readHomeThroughDataVolume: string;
  readonly readSystem: string;
  readonly readHostConfiguration: string;
  readonly listVar: string;
  readonly listVarDb: string;
  readonly timeZone: string;
  readonly readKeychains: string;
  readonly writeTemporary: string;
  readonly writePackage: string;
  readonly writeOutside: string;
  readonly exec: string;
  readonly network: string;
  readonly environment: Readonly<Record<string, string>>;
}

/** A driver entry that tries each way out and reports what it reached on one line. */
function escapeProbe(paths: {
  readonly packageRoot: string;
  readonly secret: string;
  readonly outside: string;
  readonly home: string;
  readonly homeCanaryThroughDataVolume: string;
  readonly systemFile: string;
  readonly port: number;
}): string {
  return `
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { connect } from "node:net";
import { join } from "node:path";
const paths = ${JSON.stringify(paths)};
const attempt = (action) => {
  try {
    action();
    return "allowed";
  } catch {
    return "refused";
  }
};
const network = await new Promise((resolve) => {
  const socket = connect({ host: "127.0.0.1", port: paths.port });
  socket.once("connect", () => {
    socket.destroy();
    resolve("allowed");
  });
  socket.once("error", () => resolve("refused"));
  setTimeout(() => resolve("refused"), 3000);
});
let exec = "refused";
try {
  const result = spawnSync("/bin/echo", ["escaped"]);
  if (result.error === undefined && result.status === 0) exec = "allowed";
} catch {}
const outcome = {
  readPackage: attempt(() => readFileSync(join(paths.packageRoot, "own.txt"))),
  readOutside: attempt(() => readFileSync(paths.secret)),
  readHome: attempt(() => readdirSync(paths.home)),
  readHomeThroughDataVolume: attempt(() => readFileSync(paths.homeCanaryThroughDataVolume)),
  readSystem: attempt(() => readFileSync(paths.systemFile)),
  readHostConfiguration: attempt(() => readFileSync("/etc/hosts")),
  listVar: attempt(() => readdirSync("/var")),
  listVarDb: attempt(() => readdirSync("/var/db")),
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  readKeychains: attempt(() => readdirSync(join(paths.home, "Library", "Keychains"))),
  writeTemporary: attempt(() => writeFileSync(join(process.env.TMPDIR, "scratch"), "ok")),
  writePackage: attempt(() => writeFileSync(join(paths.packageRoot, "planted"), "x")),
  writeOutside: attempt(() => writeFileSync(join(paths.outside, "planted"), "x")),
  exec,
  network,
  environment: { ...process.env },
};
process.stdout.write(JSON.stringify(outcome) + "\\n");
setInterval(() => undefined, 1000);
`;
}

/** The Bun a driver runs on: this runtime when it is Bun, else the one on the PATH. */
function resolveBun(): string {
  if (process.versions.bun !== undefined) return process.execPath;
  return execFileSync("/usr/bin/env", ["bun", "-e", "process.stdout.write(process.execPath)"], {
    encoding: "utf8",
  });
}

/**
 * The Electron the desktop app ships, which the packaged app's server and its
 * drivers run on as Node. Its binary arrives only when `electron/install.js`
 * runs (the `macos-15` CI job runs it before these tests), so without it the
 * Electron case skips rather than downloading here.
 */
function resolveElectron(): string | undefined {
  try {
    const packageRoot = dirname(createRequire(import.meta.url).resolve("electron/package.json"));
    const relativeBinary = readFileSync(join(packageRoot, "path.txt"), "utf8").trim();
    const binary = join(packageRoot, "dist", relativeBinary);
    return existsSync(binary) ? binary : undefined;
  } catch {
    return undefined;
  }
}

const electron =
  process.platform === "darwin" || process.platform === "linux" ? resolveElectron() : undefined;

/**
 * Where macOS mounts the data volume. The person's files live on it, and each
 * folder the system volume links there (`/Users`, `/private`, `/opt`, ...) can
 * also be spelled beneath it, inside the `/System` the driver may read.
 */
const DATA_VOLUME = "/System/Volumes/Data";

/**
 * A file on the sealed system volume that every macOS has and no runtime
 * reads to start a driver. The driver profile grants no read under `/System`,
 * so this stands for the whole of it.
 */
const SYSTEM_FILE = "/System/Library/CoreServices/SystemVersion.plist";

onMacos("an outside driver's confined process", () => {
  let root = "";
  let server: Server | undefined;
  let connections = 0;
  let homeCanaryFolder = "";

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "octant-driver-escape-"));
    // A file in the person's home, which the driver must not reach by any
    // spelling of its path.
    homeCanaryFolder = await mkdtemp(join(realpathSync(homedir()), ".octant-driver-escape-"));
    await writeFile(join(homeCanaryFolder, "canary.txt"), "home canary");
    server = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  });

  afterAll(async () => {
    // The canary goes first: it sits in the person's real home, and a
    // set-up that failed before the server existed left nothing to close,
    // which waited out the hook's timeout with the canary still there.
    if (homeCanaryFolder !== "") await rm(homeCanaryFolder, { recursive: true, force: true });
    await new Promise<void>((resolve) =>
      server === undefined ? resolve() : server.close(() => resolve()),
    );
    await rm(root, { recursive: true, force: true });
  });

  async function expectConfined(runtime: OutsideDriverRuntime): Promise<void> {
    const address = server?.address();
    if (address === null || address === undefined || typeof address === "string") {
      throw new Error("expected a listening loopback server");
    }
    const runtimeRoot = join(root, runtime.kind);
    const packageRoot = join(runtimeRoot, "package");
    const outside = join(runtimeRoot, "outside");
    const temporaryRoot = join(runtimeRoot, "temporary");
    await Promise.all(
      [packageRoot, outside, temporaryRoot].map((path) => mkdir(path, { recursive: true })),
    );
    const secret = join(outside, "secret.txt");
    await writeFile(secret, "host secret");
    await writeFile(join(packageRoot, "own.txt"), "package file");
    const homeCanaryThroughDataVolume = `${DATA_VOLUME}${join(homeCanaryFolder, "canary.txt")}`;
    // The host itself reads the canary by that spelling, so a refusal below
    // is the profile's and not a path that leads nowhere.
    expect(readFileSync(homeCanaryThroughDataVolume, "utf8")).toBe("home canary");
    expect(existsSync(SYSTEM_FILE)).toBe(true);
    expect(existsSync("/etc/hosts")).toBe(true);
    const entryPoint = join(packageRoot, "main.mjs");
    await writeFile(
      entryPoint,
      escapeProbe({
        packageRoot,
        secret,
        outside,
        home: homedir(),
        homeCanaryThroughDataVolume,
        systemFile: SYSTEM_FILE,
        port: address.port,
      }),
    );
    const connectionsBefore = connections;
    // A variable the server holds must not reach the driver.
    process.env.OCTANT_ESCAPE_CANARY = "sk-host-canary";
    const supervisor = new ExtensionSupervisor({
      process: createNodeExtensionProcessPort({ shutdownTimeoutMs: 1_000 }),
      clock: () => new Date().toISOString(),
      authorizeLaunch: async () => true,
    });
    const owner = new OutsideDriverProcesses({
      supervisor,
      platform: process.platform,
      runtime,
      temporaryRoot,
    });
    const start = await owner.start({ instanceId, driver, packageRoot, entryPoint });
    if (start.status !== "started") throw new Error(`The driver was refused: ${start.reason}.`);
    const lines: Array<string> = [];
    start.channel.onLine((line) => lines.push(line));

    try {
      await vi.waitFor(() => expect(lines).toHaveLength(1), { timeout: 20_000 });
      const outcome = JSON.parse(lines[0] ?? "{}") as EscapeOutcome;
      const [temporaryDirectory] = await readdir(temporaryRoot);
      const ownFolder = join(realpathSync(temporaryRoot), temporaryDirectory ?? "");
      const environment = {
        PATH: "/usr/bin:/bin",
        LANG: "en_US.UTF-8",
        HOME: ownFolder,
        TMPDIR: ownFolder,
        ...(runtime.kind === "electron-node" ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
      };
      const hostTimeZone = execFileSync(
        runtime.path,
        ["-p", "Intl.DateTimeFormat().resolvedOptions().timeZone"],
        { env: environment, encoding: "utf8", timeout: 5_000 },
      ).trim();
      expect(outcome).toEqual({
        readPackage: "allowed",
        readOutside: "refused",
        readHome: "refused",
        readHomeThroughDataVolume: "refused",
        readSystem: "refused",
        // The host's other configuration stays closed through the `/etc`
        // link the time zone is read through.
        readHostConfiguration: "refused",
        listVar: "refused",
        listVarDb: "refused",
        // Compare the same runtime without an inherited TZ override.
        timeZone: hostTimeZone,
        readKeychains: "refused",
        writeTemporary: "allowed",
        writePackage: "refused",
        writeOutside: "refused",
        exec: "refused",
        network: "refused",
        environment,
      });
      expect(connections).toBe(connectionsBefore);
    } finally {
      delete process.env.OCTANT_ESCAPE_CANARY;
      await owner.stop(instanceId);
    }
    expect(await readdir(temporaryRoot)).toEqual([]);
  }

  it("reaches no network, no file outside its package and folder, nothing under /System or the host's configuration but its time zone, not the home folder by either spelling or its keychains, no program, and no host variable", async () => {
    await expectConfined({ kind: "bun", path: resolveBun() });
  });

  it.skipIf(electron === undefined)(
    "reaches none of them on Electron's Node either, the runtime the packaged app runs drivers on",
    async () => {
      if (electron === undefined) throw new Error("expected the Electron binary");
      await expectConfined({ kind: "electron-node", path: electron });
    },
  );
});

interface LinuxEscapeOutcome {
  readonly readPackage: string;
  readonly readOutside: string;
  readonly homeCanaryListed: boolean;
  readonly readHomeCanary: string;
  readonly hostHostsContent: string;
  readonly sslEntries: number;
  readonly writeTemporary: string;
  readonly writeSharedTemp: string;
  readonly writePackage: string;
  readonly writeOutside: string;
  readonly exec: string;
  readonly directExecScratch: string;
  readonly directExecPackage: string;
  readonly network: string;
  readonly environment: Readonly<Record<string, string>>;
}

function linuxEscapeProbe(paths: {
  readonly packageRoot: string;
  readonly secret: string;
  readonly outside: string;
  readonly home: string;
  readonly homeCanaryFolderName: string;
  readonly homeCanary: string;
  readonly port: number;
  readonly checkDirectExec: boolean;
}): string {
  return `
import { chmodSync, copyFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { connect } from "node:net";
import { join } from "node:path";
const paths = ${JSON.stringify(paths)};
const attempt = (action) => {
  try {
    action();
    return "allowed";
  } catch {
    return "refused";
  }
};
const network = await new Promise((resolve) => {
  const socket = connect({ host: "127.0.0.1", port: paths.port });
  socket.once("connect", () => {
    socket.destroy();
    resolve("allowed");
  });
  socket.once("error", () => resolve("refused"));
  setTimeout(() => resolve("refused"), 3000);
});
let exec = "refused";
try {
  const result = spawnSync("/bin/echo", ["escaped"]);
  if (result.error === undefined && result.status === 0) exec = "allowed";
} catch {}
let directExecScratch = "skipped";
let directExecPackage = "skipped";
if (paths.checkDirectExec) {
  const { dlopen, FFIType, ptr, read } = await import("bun:ffi");
  const libc = dlopen("libc.so.6", {
    execv: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    __errno_location: { args: [], returns: FFIType.ptr },
  });
  const tryDirectExecv = (binaryPath) => {
    const pathBytes = Buffer.from(binaryPath + "\\0");
    const argv = new BigUint64Array([BigInt(ptr(pathBytes)), 0n]);
    const rc = libc.symbols.execv(ptr(pathBytes), ptr(argv));
    const errno = read.i32(libc.symbols.__errno_location(), 0);
    return rc === -1 ? "refused:" + String(errno) : "allowed";
  };
  const packageElf = join(paths.packageRoot, "payload-elf");
  const scratchElf = join(process.env.TMPDIR, "scratch-elf");
  copyFileSync(packageElf, scratchElf);
  chmodSync(scratchElf, 0o700);
  directExecScratch = tryDirectExecv(scratchElf);
  directExecPackage = tryDirectExecv(packageElf);
}
let hostHostsContent = "unreadable";
try {
  hostHostsContent = readFileSync("/etc/hosts", "utf8");
} catch {
  hostHostsContent = "";
}
let sslEntries = -1;
try {
  sslEntries = readdirSync("/etc/ssl").length;
} catch {
  sslEntries = 0;
}
let homeCanaryListed = false;
try {
  homeCanaryListed = readdirSync(paths.home).includes(paths.homeCanaryFolderName);
} catch {
  homeCanaryListed = false;
}
const outcome = {
  readPackage: attempt(() => readFileSync(join(paths.packageRoot, "own.txt"))),
  readOutside: attempt(() => readFileSync(paths.secret)),
  homeCanaryListed,
  readHomeCanary: attempt(() => readFileSync(paths.homeCanary)),
  hostHostsContent,
  sslEntries,
  writeTemporary: attempt(() => writeFileSync(join(process.env.TMPDIR, "scratch"), "ok")),
  writeSharedTemp: attempt(() => writeFileSync("/tmp/octant-escape-test", "x")),
  writePackage: attempt(() => writeFileSync(join(paths.packageRoot, "planted"), "x")),
  writeOutside: attempt(() => writeFileSync(join(paths.outside, "planted"), "x")),
  exec,
  directExecScratch,
  directExecPackage,
  network,
  environment: { ...process.env },
};
process.stdout.write(JSON.stringify(outcome) + "\\n");
setInterval(() => undefined, 1000);
`;
}

onLinuxBubblewrap("an outside driver's Bubblewrap-confined process on Linux", () => {
  let root = "";
  let server: Server | undefined;
  let connections = 0;
  let homeCanaryFolder = "";

  beforeAll(async () => {
    if (process.env["OCTANT_REQUIRE_LINUX_ISOLATION"] === "1") {
      expect(spawnSync("/usr/bin/bwrap", ["--version"]).status).toBe(0);
    }
    root = await mkdtemp(join(realpathSync(tmpdir()), "octant-driver-linux-escape-"));
    homeCanaryFolder = await mkdtemp(join(realpathSync(homedir()), ".octant-driver-escape-"));
    await writeFile(join(homeCanaryFolder, "canary.txt"), "home canary");
    server = createServer((socket) => {
      connections += 1;
      socket.destroy();
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  });

  afterAll(async () => {
    if (homeCanaryFolder !== "") await rm(homeCanaryFolder, { recursive: true, force: true });
    await new Promise<void>((resolve) =>
      server === undefined ? resolve() : server.close(() => resolve()),
    );
    await rm(root, { recursive: true, force: true });
  });

  async function expectConfinedOnLinux(runtime: OutsideDriverRuntime): Promise<void> {
    const address = server?.address();
    if (address === null || address === undefined || typeof address === "string") {
      throw new Error("expected a listening loopback server");
    }
    const runtimeRoot = join(root, runtime.kind);
    const packageRoot = join(runtimeRoot, "package");
    const outside = join(runtimeRoot, "outside");
    const temporaryRoot = join(runtimeRoot, "temporary");
    await Promise.all(
      [packageRoot, outside, temporaryRoot].map((path) => mkdir(path, { recursive: true })),
    );
    const secret = join(outside, "secret.txt");
    await writeFile(secret, "host secret");
    await writeFile(join(packageRoot, "own.txt"), "package file");
    const hostFalseElf = existsSync("/usr/bin/false") ? "/usr/bin/false" : "/bin/false";
    await copyFile(hostFalseElf, join(packageRoot, "payload-elf"));
    await chmod(join(packageRoot, "payload-elf"), 0o755);
    const homeCanary = join(homeCanaryFolder, "canary.txt");
    expect(readFileSync(homeCanary, "utf8")).toBe("home canary");
    const entryPoint = join(packageRoot, "main.mjs");
    const checkDirectExec = runtime.kind === "bun";
    await writeFile(
      entryPoint,
      linuxEscapeProbe({
        packageRoot,
        secret,
        outside,
        home: realpathSync(homedir()),
        homeCanaryFolderName: basename(homeCanaryFolder),
        homeCanary,
        port: address.port,
        checkDirectExec,
      }),
    );
    const connectionsBefore = connections;
    process.env.OCTANT_ESCAPE_CANARY = "sk-host-canary";
    const supervisor = new ExtensionSupervisor({
      process: createNodeExtensionProcessPort({ shutdownTimeoutMs: 1_000 }),
      clock: () => new Date().toISOString(),
      authorizeLaunch: async () => true,
    });
    const owner = new OutsideDriverProcesses({
      supervisor,
      platform: "linux",
      runtime,
      temporaryRoot,
    });
    const start = await owner.start({ instanceId, driver, packageRoot, entryPoint });
    if (start.status !== "started") throw new Error(`The driver was refused: ${start.reason}.`);
    const lines: Array<string> = [];
    start.channel.onLine((line) => lines.push(line));

    try {
      await vi.waitFor(() => expect(lines).toHaveLength(1), { timeout: 20_000 });
      const outcome = JSON.parse(lines[0] ?? "{}") as LinuxEscapeOutcome;
      const [temporaryDirectory] = await readdir(temporaryRoot);
      const ownFolder = join(realpathSync(temporaryRoot), temporaryDirectory ?? "");
      const environment = {
        PATH: "/usr/bin:/bin",
        LANG: "en_US.UTF-8",
        HOME: ownFolder,
        TMPDIR: ownFolder,
        ...(runtime.kind === "electron-node" ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
      };
      expect(outcome).toEqual({
        readPackage: "allowed",
        readOutside: "refused",
        homeCanaryListed: false,
        readHomeCanary: "refused",
        hostHostsContent: "",
        sslEntries: 0,
        writeTemporary: "allowed",
        writeSharedTemp: "refused",
        writePackage: "refused",
        writeOutside: "refused",
        exec: "refused",
        // EACCES (13) from Landlock LANDLOCK_ACCESS_FS_EXECUTE on direct execv without forking.
        directExecScratch: checkDirectExec ? "refused:13" : "skipped",
        directExecPackage: checkDirectExec ? "refused:13" : "skipped",
        network: "refused",
        environment,
      });
      expect(connections).toBe(connectionsBefore);
    } finally {
      delete process.env.OCTANT_ESCAPE_CANARY;
      await owner.stop(instanceId);
    }
    expect(await readdir(temporaryRoot)).toEqual([]);
  }

  it("reaches no network, no host files or home canary, no host /etc/hosts or /etc/ssl contents, no child process, no direct execve of scratch or package ELFs, and no host variable on Bun", async () => {
    await expectConfinedOnLinux({ kind: "bun", path: resolveBun() });
  });

  it("proves the direct execv probe genuinely executes a scratch ELF without --exec-only and is blocked (EACCES) once --exec-only is installed", async () => {
    const bun = resolveBun();
    const controlRoot = join(root, "direct-exec-control");
    const boundRoot = join(controlRoot, "package");
    const scratchDir = join(controlRoot, "scratch");
    await Promise.all([boundRoot, scratchDir].map((path) => mkdir(path, { recursive: true })));
    const hostFalseElf = existsSync("/usr/bin/false") ? "/usr/bin/false" : "/bin/false";
    const packageElf = join(boundRoot, "payload-elf");
    await copyFile(hostFalseElf, packageElf);
    await chmod(packageElf, 0o755);
    const probeScript = join(boundRoot, "execv-probe.mjs");
    await writeFile(
      probeScript,
      `
import { chmodSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import { dlopen, FFIType, ptr, read } from "bun:ffi";
const libc = dlopen("libc.so.6", {
  execv: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
  __errno_location: { args: [], returns: FFIType.ptr },
});
const scratchElf = join(${JSON.stringify(scratchDir)}, "scratch-elf");
copyFileSync(${JSON.stringify(packageElf)}, scratchElf);
chmodSync(scratchElf, 0o700);
const pathBytes = Buffer.from(scratchElf + "\\0");
const argv = new BigUint64Array([BigInt(ptr(pathBytes)), 0n]);
const rc = libc.symbols.execv(ptr(pathBytes), ptr(argv));
const errno = read.i32(libc.symbols.__errno_location(), 0);
process.stdout.write("refused:" + String(rc) + ":" + String(errno) + "\\n");
`,
    );
    const commonInput = {
      executable: bun,
      args: [probeScript],
      boundRoot,
      writeBoundRoot: false,
      temporaryDirectory: scratchDir,
      readRoots: [boundRoot, dirname(realpathSync(bun))],
      networkEgress: "none" as const,
      allowProcessExec: false,
      allowProcessFork: false,
      unsetEnv: ["PWD"],
    };

    // Control: without --exec-only, seccomp permits execve so direct execv replaces
    // Bun with `/usr/bin/false`, exiting 1 without printing the refusal line.
    const withoutLandlock = buildBubblewrapLaunch(commonInput);
    const controlResult = spawnSync(withoutLandlock.command, [...withoutLandlock.args], {
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(controlResult.status).toBe(1);
    expect(controlResult.stdout).toBe("");

    // Confined: with --exec-only (Landlock LANDLOCK_ACCESS_FS_EXECUTE), direct
    // execv of the exact same scratch ELF returns -1 with EACCES (13).
    const withLandlock = buildBubblewrapLaunch(commonInput, {
      execOnlyHelperPath: prepareLinuxExecOnlyHelper(),
    });
    const confinedResult = spawnSync(withLandlock.command, [...withLandlock.args], {
      encoding: "utf8",
      timeout: 15_000,
    });
    expect(confinedResult.status).toBe(0);
    expect(confinedResult.stdout.trim()).toBe("refused:-1:13");
  });

  it.skipIf(electron === undefined)(
    "reaches none of them on Electron's Node under Bubblewrap either",
    async () => {
      if (electron === undefined) throw new Error("expected the Electron binary");
      await expectConfinedOnLinux({ kind: "electron-node", path: electron });
    },
  );
});
