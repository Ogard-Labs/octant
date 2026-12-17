import { createHash, randomUUID } from "node:crypto";
import { constants, realpathSync } from "node:fs";
import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import {
  access,
  chmod,
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, win32 } from "node:path";
import { isSameOrInside, windowsGuardPath } from "@octant/domain/secret-guard-policy";
import { windowsNativePath } from "@octant/domain/windows-confinement-policy";
import { DEFAULT_BWRAP_PATH } from "../process/linuxConfinement";
import { prepareLinuxExecOnlyHelper } from "../process/linuxPinnedLaunch";
import { sandboxAuthorityDirectory } from "../process/sandboxRuntimePolicy";
import {
  makeProcessConfinementLive,
  ProcessConfinementError,
  SEATBELT_DENY_SERVER_CONTROL_SOCKETS,
  seatbeltAllowLiteralMetadataRule,
  seatbeltAllowLiteralReadRule,
  type ConfinedProcessLaunch,
  type ProcessConfinementPrepareInput,
} from "../process/seatbeltProfile";
import {
  resolvePackagedWindowsConfineLauncher,
  type WindowsConfinementOptions,
} from "../process/windowsConfinement";
import {
  buildWindowsExtensionBaseEnvironment,
  buildWindowsMcpEnvironment,
  prepareWindowsMcpConfinedLaunch,
} from "./agentPluginMcpRuntime";
import {
  captureProcessGroupWitnesses,
  ownsProcessGroup,
  readProcessIdentity,
  terminateOwnedProcess,
  type ProcessGroupWitness,
} from "../process/nodeOwnedProcessReceipt";
import type {
  ExtensionBubblewrapSandbox,
  ExtensionProcessExit,
  ExtensionProcessHandle,
  ExtensionProcessPort,
  ExtensionProcessReceipt,
  ExtensionProcessStartInput,
  ExtensionWindowsAppContainerSandbox,
  OutsideDriverProcessSandbox,
  CanvasExportProcessSandbox,
  CloudMachineProcessSandbox,
  MediaToolProcessSandbox,
  ScriptedWorkflowWorkerProcessSandbox,
} from "./extensionSupervisor";
import { SCRIPTED_WORKFLOW_WORKER_ARGS } from "./extensionSupervisor";

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 2_000;
const SAFE_PATH = "/usr/bin:/bin";
const READY_HANDSHAKE = "OCTANT_EXTENSION_READY";
const MAX_HANDSHAKE_BYTES = 1_024;
const MAX_RECEIPT_BYTES = 4_096;
const MAX_RECEIPTS = 256;

// Executable components become ready only after emitting this complete stdout line.

export interface NodeExtensionProcessPortOptions {
  readonly spawn?: typeof nodeSpawn;
  readonly shutdownTimeoutMs?: number;
  readonly receiptDirectory?: string;
  readonly processIdentity?: (pid: number) => Promise<string | undefined>;
  readonly platform?: NodeJS.Platform;
  readonly sandboxPath?: string;
  /**
   * Linux only: override the static `octant-sandbox-launch` helper mounted for
   * `--exec-only` Landlock executable admission on outside drivers and workers.
   */
  readonly execOnlyHelperPath?: string;
  /** The home folder whose private paths the driver profile denies; the host's by default. */
  readonly homeDirectory?: string;
  /**
   * Windows AppContainer + Job Object confinement options (`octant-windows-confine.exe`
   * and optional durable pre-ACL lease store). Absent on Windows fails closed
   * for every confined extension launch.
   */
  readonly windowsConfinement?: WindowsConfinementOptions;
  /** Host environment used only to locate Windows `SystemRoot`; never inherited wholesale. */
  readonly environment?: Readonly<Record<string, string | undefined>>;
}

interface PreparedExtensionLaunch {
  readonly command: string;
  readonly args: string[];
  readonly env: Readonly<Record<string, string>>;
  readonly onSpawned?: (pid: number) => void;
  readonly verifyCleanup?: () => Promise<void>;
}

interface DurableReceipt {
  readonly schemaVersion: 2;
  readonly extensionId: string;
  readonly packageId: string;
  readonly componentId: string;
  readonly version: string;
  readonly digest: string;
  readonly pid: number;
  readonly processIdentity: string;
  readonly startedAt: string;
}

export function createNodeExtensionProcessPort(
  options: NodeExtensionProcessPortOptions = {},
): ExtensionProcessPort {
  const spawn = options.spawn ?? nodeSpawn;
  const processIdentity = options.processIdentity ?? readProcessIdentity;
  const shutdownTimeoutMs = bounded(options.shutdownTimeoutMs, DEFAULT_SHUTDOWN_TIMEOUT_MS);
  const platform = options.platform ?? process.platform;
  const sandboxPath =
    options.sandboxPath ?? (platform === "linux" ? DEFAULT_BWRAP_PATH : "/usr/bin/sandbox-exec");
  const packagedWindowsLauncher =
    platform === "win32" && options.windowsConfinement === undefined
      ? resolvePackagedWindowsConfineLauncher()
      : undefined;
  const windowsConfinement: WindowsConfinementOptions | undefined =
    options.windowsConfinement ??
    (packagedWindowsLauncher === undefined
      ? undefined
      : {
          launcherPath: packagedWindowsLauncher,
          ...(options.homeDirectory === undefined ? {} : { homeDirectory: options.homeDirectory }),
        });
  const hostEnvironment = options.environment ?? process.env;
  if (options.receiptDirectory !== undefined && !isAbsolute(options.receiptDirectory)) {
    throw new Error("Extension receipt directory must be an absolute path.");
  }
  return {
    start: (input) =>
      startProcess(
        spawn,
        input,
        shutdownTimeoutMs,
        options.receiptDirectory,
        processIdentity,
        platform,
        sandboxPath,
        options.execOnlyHelperPath,
        options.homeDirectory,
        windowsConfinement,
        hostEnvironment,
      ),
    receipts: () => readReceipts(options.receiptDirectory, shutdownTimeoutMs, processIdentity),
  };
}

function isAbsoluteForPlatform(path: string, platform: NodeJS.Platform): boolean {
  return platform === "win32" ? windowsNativePath(path) !== undefined : isAbsolute(path);
}

async function startProcess(
  spawn: typeof nodeSpawn,
  input: ExtensionProcessStartInput,
  shutdownTimeoutMs: number,
  receiptDirectory: string | undefined,
  processIdentity: (pid: number) => Promise<string | undefined>,
  platform: NodeJS.Platform,
  sandboxPath: string,
  execOnlyHelperPath: string | undefined,
  homeDirectory: string | undefined,
  windowsConfinement: WindowsConfinementOptions | undefined,
  hostEnvironment: Readonly<Record<string, string | undefined>>,
): Promise<ExtensionProcessHandle> {
  if (
    !isAbsoluteForPlatform(input.command, platform) ||
    !isAbsoluteForPlatform(input.cwd, platform)
  ) {
    throw new Error("Extension process launch metadata must use absolute paths.");
  }
  if (input.signal.aborted)
    throw new DOMException("Extension process was interrupted.", "AbortError");

  let launch: PreparedExtensionLaunch | undefined;
  let child: ChildProcessWithoutNullStreams;
  try {
    launch = await prepareProcessLaunch(
      input,
      platform,
      sandboxPath,
      execOnlyHelperPath,
      homeDirectory,
      windowsConfinement,
      hostEnvironment,
    );
    child = spawn(launch.command, launch.args, {
      cwd: input.cwd,
      detached: process.platform !== "win32",
      env: launch.env,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      ...(platform === "win32" ? { windowsHide: true } : {}),
    });
  } catch {
    await launch?.verifyCleanup?.().catch(() => undefined);
    throw new Error("Extension process could not be started.");
  }

  let spawnedRecorded = false;
  const recordLauncherSpawned = (pid: number | undefined): void => {
    if (spawnedRecorded || pid === undefined) return;
    spawnedRecorded = true;
    launch?.onSpawned?.(pid);
  };
  recordLauncherSpawned(child.pid);

  let launchCleanup: Promise<void> | undefined;
  const verifyLaunchCleanup = (): Promise<void> =>
    (launchCleanup ??= launch?.verifyCleanup?.().catch(() => undefined) ?? Promise.resolve());

  const wait = new Promise<ExtensionProcessExit>((resolve) => {
    child.once("close", (code, signal) => resolve({ code, signal }));
    child.once("error", () => resolve({ code: null, signal: null }));
  });
  let readyResolve!: () => void;
  let readyReject!: (error: Error) => void;
  let readySettled = false;
  const readiness = new Promise<void>((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  let ownershipReadyResolve!: () => void;
  const ownershipReady = new Promise<void>((resolve) => {
    ownershipReadyResolve = resolve;
  });
  let witnesses: ReadonlyArray<ProcessGroupWitness> = [];
  const ready = Promise.all([readiness, ownershipReady]).then(async () => {
    if (child.pid !== undefined && ownedProcessIdentity !== undefined) {
      const observed = await captureProcessGroupWitnesses(
        child.pid,
        ownedProcessIdentity,
        processIdentity,
      );
      if (observed.length > 0) witnesses = observed;
    }
  });
  void ready.catch(() => undefined);
  let outputBytes = 0;
  let outputOverflowed = false;
  let handshakeBuffer = "";
  let stderrTail = "";
  let termination: Promise<void> | undefined;
  let receiptPath: string | undefined;
  let ownedProcessIdentity: string | undefined;
  const stop = (): Promise<void> => {
    termination ??= (async () => {
      if (child.pid === undefined) {
        await verifyLaunchCleanup();
        return;
      }
      if (ownedProcessIdentity === undefined) {
        // The ChildProcess handle still identifies the direct launch. Without
        // its stable group identity it cannot authorize a negative-PID signal.
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
        await waitForDirectChildExit(wait, shutdownTimeoutMs);
      } else {
        await terminateOwnedProcess(
          child.pid,
          ownedProcessIdentity,
          shutdownTimeoutMs,
          processIdentity,
          undefined,
          undefined,
          witnesses,
        );
      }
      if (receiptPath !== undefined) await unlink(receiptPath).catch(() => undefined);
      await verifyLaunchCleanup();
    })();
    return termination;
  };
  const capture = (chunk: Buffer | string) => {
    const bytes = Buffer.isBuffer(chunk) ? chunk.byteLength : Buffer.byteLength(chunk);
    outputBytes += bytes;
    if (outputBytes > input.maxOutputBytes && !outputOverflowed) {
      outputOverflowed = true;
      readyReject(new Error("Extension output budget was exceeded."));
      void stop().catch(() => undefined);
    }
  };
  const consumeReady = (chunk: Buffer | string) => {
    capture(chunk);
    if (readySettled || outputOverflowed) return;
    handshakeBuffer = `${handshakeBuffer}${chunk.toString()}`.slice(-MAX_HANDSHAKE_BYTES);
    const lines = handshakeBuffer.split(/\r?\n/);
    handshakeBuffer = lines.pop() ?? "";
    if (lines.some((line) => line === READY_HANDSHAKE)) {
      readySettled = true;
      readyResolve();
    }
  };
  // Interactive stdio stdout is the MCP JSON-RPC transport. Protocol framing
  // owns its per-message bound; only stderr remains diagnostic output.
  if (input.readiness !== "spawn") child.stdout.on("data", consumeReady);
  child.stderr.on("data", (chunk: Buffer | string) => {
    capture(chunk);
    if (stderrTail.length < MAX_HANDSHAKE_BYTES) {
      stderrTail = `${stderrTail}${chunk.toString()}`.slice(0, MAX_HANDSHAKE_BYTES);
    }
  });
  child.once("close", () => {
    if (!readySettled) {
      readySettled = true;
      readyReject(new Error("Extension process exited before readiness handshake."));
    }
  });
  child.once("error", () => {
    if (!readySettled) {
      readySettled = true;
      readyReject(new Error("Extension process could not be started."));
    }
  });

  const cancel = () => stop();
  const onAbort = () => void stop().catch(() => undefined);
  input.signal.addEventListener("abort", onAbort, { once: true });
  void wait
    .then(async () => {
      input.signal.removeEventListener("abort", onAbort);
      if (
        receiptPath !== undefined &&
        child.pid !== undefined &&
        ownedProcessIdentity !== undefined &&
        !(await ownsProcessGroup(
          child.pid,
          ownedProcessIdentity,
          processIdentity,
          undefined,
          witnesses,
        ))
      ) {
        await unlink(receiptPath).catch(() => undefined);
      }
      await verifyLaunchCleanup();
    })
    .catch(() => undefined);

  try {
    await waitForSpawn(child);
    if (child.pid === undefined) throw new Error("Extension process did not expose a valid pid.");
    recordLauncherSpawned(child.pid);
    ownedProcessIdentity = await processIdentity(child.pid);
    if (ownedProcessIdentity === undefined) {
      const detail = stderrTail.trim().replace(/\s+/gu, " ");
      throw new Error(
        detail.length > 0
          ? `Extension process identity is unavailable (${detail}).`
          : "Extension process identity is unavailable.",
      );
    }
    witnesses = await captureProcessGroupWitnesses(
      child.pid,
      ownedProcessIdentity,
      processIdentity,
    );
    if (receiptDirectory !== undefined) {
      await mkdir(receiptDirectory, { recursive: true, mode: 0o700 });
      await chmod(receiptDirectory, 0o700);
      receiptPath = join(receiptDirectory, receiptName(input));
      await writeReceipt(receiptPath, input, child.pid, ownedProcessIdentity);
    }
    if (input.readiness === "spawn" && !readySettled) {
      readySettled = true;
      readyResolve();
    }
  } catch (error) {
    await stop().catch(() => undefined);
    throw error;
  } finally {
    ownershipReadyResolve();
  }

  return {
    pid: child.pid ?? -1,
    ready,
    wait,
    stop,
    cancel,
    stdin: child.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
    once: child.once.bind(child),
  };
}

async function prepareProcessLaunch(
  input: ExtensionProcessStartInput,
  platform: NodeJS.Platform,
  sandboxPath: string,
  execOnlyHelperPath: string | undefined,
  homeDirectory: string | undefined,
  windowsConfinement: WindowsConfinementOptions | undefined,
  hostEnvironment: Readonly<Record<string, string | undefined>>,
): Promise<PreparedExtensionLaunch> {
  if (platform === "win32") {
    if (input.sandbox === undefined) {
      throw new Error("Extension processes require Windows host confinement.");
    }
    if (input.sandbox.kind === "windows-appcontainer") {
      return await prepareWindowsMcpLaunch(
        input,
        input.sandbox,
        homeDirectory,
        windowsConfinement,
        hostEnvironment,
      );
    }
    if (
      input.sandbox.kind === "outside-driver" ||
      input.sandbox.kind === "canvas-export" ||
      input.sandbox.kind === "cloud-machine"
    ) {
      return await prepareWindowsIsolatedWorkerLaunch(
        input,
        input.sandbox,
        homeDirectory,
        windowsConfinement,
        hostEnvironment,
      );
    }
    throw new Error("Extension process sandbox is unavailable on this host.");
  }
  if (input.sandbox === undefined) {
    return {
      command: input.command,
      args: [...input.args],
      env: { PATH: SAFE_PATH, ...input.env },
    };
  }
  if (
    input.sandbox.kind === "outside-driver" ||
    input.sandbox.kind === "canvas-export" ||
    input.sandbox.kind === "cloud-machine" ||
    input.sandbox.kind === "media-tool" ||
    input.sandbox.kind === "scripted-workflow-worker"
  ) {
    const launch = await prepareOutsideDriverLaunch(
      input,
      input.sandbox,
      platform,
      sandboxPath,
      execOnlyHelperPath,
      homeDirectory,
    );
    return { ...launch, env: outsideDriverEnvironment(input.sandbox) };
  }
  if (input.sandbox.kind === "linux-bubblewrap") {
    if (platform !== "linux") {
      throw new Error("Extension process sandbox is unavailable on this host.");
    }
    const launch = await prepareLinuxBubblewrapExtensionLaunch(
      input,
      input.sandbox,
      sandboxPath,
      homeDirectory,
    );
    return { ...launch, env: { PATH: SAFE_PATH, ...input.env } };
  }
  if (input.sandbox.kind !== "macos-seatbelt" || platform !== "darwin") {
    throw new Error("Extension process sandbox is unavailable on this host.");
  }
  if (!isAbsolute(sandboxPath)) {
    throw new Error("Extension process sandbox path must be absolute.");
  }
  try {
    await access(sandboxPath, constants.X_OK);
  } catch {
    throw new Error("Extension process sandbox is unavailable on this host.");
  }
  const executable = await realpath(input.command).catch(() => input.command);
  const executableDirectory = dirname(executable);
  const executableRuntime = dirname(executableDirectory);
  const readRoots = uniqueAbsolutePaths([
    "/System",
    "/usr",
    "/bin",
    "/sbin",
    "/dev",
    "/private/etc",
    "/private/var/db",
    "/Library/Apple",
    executableDirectory,
    executableRuntime,
    ...homebrewRuntimeRoots(executable),
    input.cwd,
    ...input.sandbox.allowRead,
  ]);
  // Measured on macOS with node 22 and 26: node aborts at start unless it can
  // read "/" itself, realpaths its entry script by lstat-ing every parent
  // folder, and is launched through the PATH symlink (`/opt/homebrew/bin/node`),
  // which must be readable before exec. These grant names and metadata only,
  // never the contents of a parent folder.
  const readLiterals = uniqueAbsolutePaths([
    "/",
    ...(executable === input.command ? [] : [input.command]),
  ]);
  const metadataLiterals = uniqueAbsolutePaths(
    [...readRoots, ...readLiterals].flatMap((path) => parentFolders(path)),
  );
  const writeRoots = uniqueAbsolutePaths(input.sandbox.allowWrite);
  const profile = [
    "(version 1)",
    "(deny default)",
    "(allow process-exec)",
    "(allow process-fork)",
    "(allow signal (target self))",
    "(allow sysctl-read)",
    ...readRoots.map((path) => seatbeltRule("file-read*", path)),
    ...readLiterals.map((path) => seatbeltLiteral("file-read*", path)),
    ...metadataLiterals.map((path) => seatbeltLiteral("file-read-metadata", path)),
    ...writeRoots.map((path) => seatbeltRule("file-write*", path)),
    '(allow file-write-data (literal "/dev/null"))',
    ...(input.sandbox.allowNetwork ? ["(allow network*)"] : []),
    ...(input.sandbox.allowLoopbackPorts ?? []).flatMap((port) =>
      Number.isInteger(port) && port > 0 && port < 65536
        ? [`(allow network-outbound (remote ip "localhost:${String(port)}"))`]
        : [],
    ),
    ...SEATBELT_DENY_SERVER_CONTROL_SOCKETS,
  ].join("\n");
  return {
    command: sandboxPath,
    args: ["-p", `${profile}\n`, "--", input.command, ...input.args],
    env: { PATH: SAFE_PATH, ...input.env },
  };
}

export interface WindowsIsolatedWorkerConfinementInput {
  readonly executable: string;
  readonly args: ReadonlyArray<string>;
  readonly packageRoot: string;
  readonly temporaryDirectory: string;
  readonly homeDirectory?: string;
}

function buildWindowsIsolatedWorkerConfinementInput(
  input: WindowsIsolatedWorkerConfinementInput,
  label: string,
): ProcessConfinementPrepareInput {
  const executable = windowsNativePath(input.executable);
  if (executable === undefined || !/\.exe$/iu.test(executable)) {
    throw new ProcessConfinementError(
      "incompatible",
      `Windows ${label} confinement starts only a .exe runtime.`,
    );
  }
  const packageRoot = windowsNativePath(input.packageRoot);
  const temporaryDirectory = windowsNativePath(input.temporaryDirectory);
  if (packageRoot === undefined || temporaryDirectory === undefined) {
    throw new ProcessConfinementError(
      "invalid-configuration",
      `Windows ${label} confinement requires drive-absolute paths.`,
    );
  }
  assertWindowsTemporaryPathDisjoint(temporaryDirectory, packageRoot, input.homeDirectory);
  return {
    executable,
    args: [...input.args],
    boundRoot: packageRoot,
    writeBoundRoot: false,
    temporaryDirectory,
    readRoots: [packageRoot, win32.dirname(executable)],
    explicitReadOnlyRoots: [packageRoot],
    networkEgress: "none",
    allowProcessExec: false,
    allowProcessFork: false,
    ownAccountAccess: "none",
  };
}

function prepareWindowsIsolatedWorkerConfinedLaunch(
  input: WindowsIsolatedWorkerConfinementInput,
  windowsConfinement: WindowsConfinementOptions | undefined,
  label: string,
): ConfinedProcessLaunch {
  if (windowsConfinement === undefined) {
    throw new ProcessConfinementError(
      "incompatible",
      `Windows ${label} confinement requires octant-windows-confine.exe.`,
    );
  }
  const preparedInput = buildWindowsIsolatedWorkerConfinementInput(input, label);
  return makeProcessConfinementLive({
    platform: "win32",
    windowsConfinement,
  }).prepare(preparedInput);
}

/**
 * Pure confinement plan input for a Windows Canvas export worker: read-only
 * plugin bundle and runtime folder, one fresh private temp folder for writes
 * and the staged bootstrap, zero network capabilities, and active-process
 * limit 1 (no child processes).
 */
export function buildWindowsCanvasExportConfinementInput(
  input: WindowsIsolatedWorkerConfinementInput,
): ProcessConfinementPrepareInput {
  return buildWindowsIsolatedWorkerConfinementInput(input, "Canvas export");
}

/**
 * Prepares a Windows AppContainer + kill-on-close Job Object launch for a
 * Canvas export worker. Fails closed when `windowsConfinement` is absent.
 */
export function prepareWindowsCanvasExportConfinedLaunch(
  input: WindowsIsolatedWorkerConfinementInput,
  windowsConfinement: WindowsConfinementOptions | undefined,
): ConfinedProcessLaunch {
  return prepareWindowsIsolatedWorkerConfinedLaunch(input, windowsConfinement, "Canvas export");
}

/**
 * Pure confinement plan input for a Windows outside provider driver: read-only
 * driver package and runtime folder, one fresh private temp folder for writes,
 * zero network capabilities, and active-process limit 1 (no child processes).
 */
export function buildWindowsOutsideDriverConfinementInput(
  input: WindowsIsolatedWorkerConfinementInput,
): ProcessConfinementPrepareInput {
  return buildWindowsIsolatedWorkerConfinementInput(input, "outside provider driver");
}

/**
 * Prepares a Windows AppContainer + kill-on-close Job Object launch for an
 * outside provider driver. Fails closed when `windowsConfinement` is absent.
 */
export function prepareWindowsOutsideDriverConfinedLaunch(
  input: WindowsIsolatedWorkerConfinementInput,
  windowsConfinement: WindowsConfinementOptions | undefined,
): ConfinedProcessLaunch {
  return prepareWindowsIsolatedWorkerConfinedLaunch(
    input,
    windowsConfinement,
    "outside provider driver",
  );
}

/**
 * Pure confinement plan input for a Windows third-party `cloud-machine-target`
 * worker: read-only plugin package and runtime folder, one fresh private temp
 * folder for writes and the staged bootstrap, zero network capabilities, and
 * active-process limit 1 (no child processes).
 */
export function buildWindowsCloudMachineConfinementInput(
  input: WindowsIsolatedWorkerConfinementInput,
): ProcessConfinementPrepareInput {
  return buildWindowsIsolatedWorkerConfinementInput(input, "cloud-machine worker");
}

/**
 * Prepares a Windows AppContainer + kill-on-close Job Object launch for a
 * third-party `cloud-machine-target` worker. Fails closed when
 * `windowsConfinement` is absent.
 */
export function prepareWindowsCloudMachineConfinedLaunch(
  input: WindowsIsolatedWorkerConfinementInput,
  windowsConfinement: WindowsConfinementOptions | undefined,
): ConfinedProcessLaunch {
  return prepareWindowsIsolatedWorkerConfinedLaunch(
    input,
    windowsConfinement,
    "cloud-machine worker",
  );
}

function assertWindowsTemporaryPathDisjoint(
  temporaryDirectory: string,
  packageRoot: string,
  homeDirectory: string | undefined,
): void {
  const tempForm = windowsGuardPath(temporaryDirectory);
  const packageForm = windowsGuardPath(packageRoot);
  if (
    tempForm === undefined ||
    packageForm === undefined ||
    isSameOrInside(tempForm, packageForm) ||
    isSameOrInside(packageForm, tempForm)
  ) {
    throw new ProcessConfinementError(
      "invalid-configuration",
      "Windows extension temporary folder must not overlap the package root.",
    );
  }
  if (homeDirectory !== undefined) {
    const homeForm = windowsGuardPath(homeDirectory);
    if (homeForm !== undefined && isSameOrInside(homeForm, tempForm)) {
      throw new ProcessConfinementError(
        "invalid-configuration",
        "Windows extension temporary folder must not contain the home directory.",
      );
    }
  }
}

function resolveWindowsNativePath(path: string): string {
  if (process.platform !== "win32") return path;
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

async function assertWindowsTemporaryDirectoryOnDisk(
  folder: string,
  options: { readonly mustBeEmpty: boolean },
): Promise<void> {
  if (process.platform !== "win32") return;
  const status = await lstat(folder).catch(() => undefined);
  if (status === undefined || !status.isDirectory() || status.isSymbolicLink()) {
    throw new Error("Windows extension temporary folder is not its own.");
  }
  if (options.mustBeEmpty && (await readdir(folder).catch(() => undefined))?.length !== 0) {
    throw new Error("Windows extension temporary folder is not empty.");
  }
}

/**
 * Node.js (and Electron under `ELECTRON_RUN_AS_NODE=1`) resolves its entry
 * script with `fs.realpathSync`, which calls `lstat("C:\\")` up to the drive
 * root and fails with `EPERM` inside a deny-by-default Windows AppContainer.
 * Paths have already been canonicalized and verified link-free on the host by
 * `octant-windows-confine.exe`, so prepending `--preserve-symlinks` and
 * `--preserve-symlinks-main` prevents the forbidden ancestor walk.
 */
function windowsNodeAppContainerArgs(
  executable: string,
  args: ReadonlyArray<string>,
  electronRunAsNode: boolean,
): ReadonlyArray<string> {
  const isNode = electronRunAsNode || win32.basename(executable).toLowerCase() === "node.exe";
  if (!isNode) return args;
  const prefix: string[] = [];
  if (!args.includes("--preserve-symlinks")) prefix.push("--preserve-symlinks");
  if (!args.includes("--preserve-symlinks-main")) prefix.push("--preserve-symlinks-main");
  return prefix.length === 0 ? args : [...prefix, ...args];
}

async function prepareWindowsMcpLaunch(
  input: ExtensionProcessStartInput,
  sandbox: ExtensionWindowsAppContainerSandbox,
  homeDirectory: string | undefined,
  windowsConfinement: WindowsConfinementOptions | undefined,
  hostEnvironment: Readonly<Record<string, string | undefined>>,
): Promise<PreparedExtensionLaunch> {
  if (windowsConfinement === undefined) {
    throw new Error("Windows confinement launcher octant-windows-confine.exe is unavailable.");
  }
  await assertWindowsTemporaryDirectoryOnDisk(sandbox.temporaryDirectory, { mustBeEmpty: false });
  const runtime = resolveWindowsNativePath(input.command);
  const effectiveConfinement: WindowsConfinementOptions =
    homeDirectory !== undefined && windowsConfinement.homeDirectory === undefined
      ? { ...windowsConfinement, homeDirectory }
      : windowsConfinement;
  const confined = prepareWindowsMcpConfinedLaunch(
    {
      executable: runtime,
      args: windowsNodeAppContainerArgs(runtime, input.args, false),
      cwd: input.cwd,
      allowRead: sandbox.allowRead,
      allowWrite: sandbox.allowWrite,
      temporaryDirectory: sandbox.temporaryDirectory,
      allowNetwork: sandbox.allowNetwork,
      ...(sandbox.allowLoopbackPorts === undefined
        ? {}
        : { allowLoopbackPorts: sandbox.allowLoopbackPorts }),
    },
    effectiveConfinement,
  );
  const pluginData = input.env.PLUGIN_DATA;
  return {
    command: confined.command,
    args: [...confined.args],
    env: buildWindowsMcpEnvironment({
      temporaryDirectory: sandbox.temporaryDirectory,
      ...(pluginData !== undefined && windowsNativePath(pluginData) !== undefined
        ? { pluginData }
        : {}),
      declaredEnv: input.env,
      hostEnvironment,
    }),
    ...(confined.onSpawned === undefined ? {} : { onSpawned: confined.onSpawned }),
    ...(confined.verifyCleanup === undefined ? {} : { verifyCleanup: confined.verifyCleanup }),
  };
}

async function prepareWindowsIsolatedWorkerLaunch(
  input: ExtensionProcessStartInput,
  sandbox: OutsideDriverProcessSandbox | CanvasExportProcessSandbox | CloudMachineProcessSandbox,
  homeDirectory: string | undefined,
  windowsConfinement: WindowsConfinementOptions | undefined,
  hostEnvironment: Readonly<Record<string, string | undefined>>,
): Promise<PreparedExtensionLaunch> {
  if (windowsConfinement === undefined) {
    throw new Error("Windows confinement launcher octant-windows-confine.exe is unavailable.");
  }
  const temporary = windowsNativePath(sandbox.temporaryDirectory);
  if (temporary === undefined) {
    throw new Error("Extension sandbox paths must be drive-absolute on Windows.");
  }
  await assertWindowsTemporaryDirectoryOnDisk(temporary, { mustBeEmpty: true });
  let launchArgs: ReadonlyArray<string>;
  if (sandbox.kind === "canvas-export" || sandbox.kind === "cloud-machine") {
    if (input.args[0] !== sandbox.workerEntryPoint) {
      throw new Error("Worker bootstrap does not match its launch.");
    }
    const stagedWorker = win32.join(
      temporary,
      sandbox.kind === "canvas-export"
        ? "canvas-export-bootstrap.mjs"
        : "cloud-machine-bootstrap.mjs",
    );
    if (process.platform === "win32") {
      // Stage only the trusted bootstrap in the private scratch folder so the
      // worker never needs a read grant to the host checkout/resources directory.
      // Do not set NTFS read-only (`chmod 0o400`) on Windows, which blocks temp
      // folder cleanup with EPERM.
      await copyFile(sandbox.workerEntryPoint, stagedWorker, constants.COPYFILE_EXCL);
    }
    launchArgs = [stagedWorker, ...input.args.slice(1)];
  } else {
    if (input.args.length === 0) {
      throw new Error("Outside provider driver launch requires an entry module.");
    }
    launchArgs = input.args;
  }
  const runtime = resolveWindowsNativePath(input.command);
  const effectiveConfinement: WindowsConfinementOptions =
    homeDirectory !== undefined && windowsConfinement.homeDirectory === undefined
      ? { ...windowsConfinement, homeDirectory }
      : windowsConfinement;
  const confinementInput: WindowsIsolatedWorkerConfinementInput = {
    executable: runtime,
    args: windowsNodeAppContainerArgs(runtime, launchArgs, sandbox.runtime === "electron-node"),
    packageRoot: sandbox.packageRoot,
    temporaryDirectory: temporary,
    ...(effectiveConfinement.homeDirectory === undefined
      ? {}
      : { homeDirectory: effectiveConfinement.homeDirectory }),
  };
  const confined =
    sandbox.kind === "canvas-export"
      ? prepareWindowsCanvasExportConfinedLaunch(confinementInput, effectiveConfinement)
      : sandbox.kind === "cloud-machine"
        ? prepareWindowsCloudMachineConfinedLaunch(confinementInput, effectiveConfinement)
        : prepareWindowsOutsideDriverConfinedLaunch(confinementInput, effectiveConfinement);
  return {
    command: confined.command,
    args: [...confined.args],
    env: buildWindowsExtensionBaseEnvironment({
      temporaryDirectory: temporary,
      hostEnvironment,
      electronRunAsNode: sandbox.runtime === "electron-node",
    }),
    ...(confined.onSpawned === undefined ? {} : { onSpawned: confined.onSpawned }),
    ...(confined.verifyCleanup === undefined ? {} : { verifyCleanup: confined.verifyCleanup }),
  };
}

/**
 * The system roots the extension profile above measured an interpreted
 * runtime reading to start, less what a driver has no use for: `/bin` and
 * `/sbin` hold only programs it may not exec, and `/dev` is narrowed to the
 * data devices, because the person's own terminals are devices there that
 * their user may read. `/Library/Apple` holds Apple's add-ons outside the
 * sealed system, Rosetta's translator among them, which only an Intel
 * runtime on Apple Silicon loads. `/usr` is narrowed to the loader and
 * libraries in `lib` and the ICU and zone data in `share`: the rest holds
 * programs it may not exec and, in `local`, whatever the person installed.
 * `/private/var/db` is narrowed to the zone data the time-zone link leads
 * to. `/System` is not read at all: Bun and Electron's Node started, served
 * a driver's handshake, probe, and streamed send, and gave the same Intl,
 * crypto, zlib, worker, and `os` answers with no read under it, since the
 * system frameworks they link come from the shared cache the loader maps
 * without a file read. Each narrowing is listed in the outside driver
 * specification, so a runtime that fails to start without one can have that
 * one restored.
 */
const OUTSIDE_DRIVER_SYSTEM_READ_ROOTS = [
  "/usr/lib",
  "/usr/share",
  "/private/var/db/timezone",
] as const;
/**
 * The data volume. Since macOS 10.15 the person's files live on a volume
 * mounted at `/System/Volumes/Data`, and every folder the sealed system volume
 * links there (`/Users`, `/private`, `/opt`, `/Applications`, `/Library`,
 * `/usr/local`) can be spelled beneath it too:
 * `/System/Volumes/Data/Users/<name>/...` is the file `/Users/<name>/...`. The
 * home and `/private` denials name only the short spelling. No grant reaches
 * `/System` now, but the volume stays denied whole after every grant, so a
 * `/System` grant restored for some runtime cannot reopen the home folder
 * by that spelling.
 */
const OUTSIDE_DRIVER_DENIED_SYSTEM_ROOTS = ["/System/Volumes/Data"];
const OUTSIDE_DRIVER_DEVICE_READS = ["/dev/null", "/dev/zero", "/dev/random", "/dev/urandom"];
/**
 * Of `/private/etc`, only the link naming the host's time zone, which a
 * runtime follows to give the driver local time. The rest (the host's user
 * and group lists, its hosts and name-service files, its SSH and sudo
 * configuration) is nothing a driver with no network or exec has a use for.
 * A runtime opens that link as `/etc/localtime`, through the root link `/etc`;
 * without a read of that link itself, Bun and Electron's Node both fell back
 * to UTC. The link is granted alone, never as a folder, so every other name
 * through it still resolves into the denied `/private/etc`.
 */
const OUTSIDE_DRIVER_SYSTEM_FILE_READS = ["/etc", "/private/etc/localtime"];

/**
 * The whole environment an outside driver gets, whatever the caller passed:
 * the system search path, a fixed locale, and its own temporary folder as both
 * `TMPDIR` and `HOME`, so a runtime that keeps a cache under its home writes
 * only into the folder removed at stop and learns no path of the person's.
 * Nothing is inherited: no provider or cloud key, no broker coordinates, no
 * Project or checkout path. Electron's executable runs as Node only with
 * `ELECTRON_RUN_AS_NODE=1`, so that runtime gets that one switch and nothing
 * else: no `NODE_OPTIONS`, which would reach its Node through the default
 * fuses, and no flag, since the entry is the command line's one argument.
 */
function outsideDriverEnvironment(
  sandbox:
    | OutsideDriverProcessSandbox
    | CanvasExportProcessSandbox
    | CloudMachineProcessSandbox
    | MediaToolProcessSandbox
    | ScriptedWorkflowWorkerProcessSandbox,
): Readonly<Record<string, string>> {
  return {
    PATH: SAFE_PATH,
    LANG: "en_US.UTF-8",
    HOME: sandbox.temporaryDirectory,
    TMPDIR: sandbox.temporaryDirectory,
    ...(sandbox.runtime === "electron-node" ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
  };
}

/**
 * Confines a plugin MCP server on Linux under the shared Bubblewrap builder:
 * private mount/PID/IPC/UTS/user/network namespaces (`--unshare-all`), read-only
 * system roots and plugin folder, writable plugin data folder only, private
 * `/tmp`, and either no network or a host allow-list CONNECT proxy bridged over
 * a private Unix socket into `127.0.0.1:3128` inside the capsule.
 */
async function prepareLinuxBubblewrapExtensionLaunch(
  input: ExtensionProcessStartInput,
  sandbox: ExtensionBubblewrapSandbox,
  sandboxPath: string,
  homeDirectory: string | undefined,
): Promise<{ readonly command: string; readonly args: string[] }> {
  if (!isAbsolute(sandboxPath)) {
    throw new Error("Extension process sandbox path must be absolute.");
  }
  if (sandbox.allowNetwork && sandbox.egressProxySocketPath !== undefined) {
    throw new Error("Extension process sandbox cannot combine open network with a proxy socket.");
  }
  if (sandbox.egressProxySocketPath !== undefined && !isAbsolute(sandbox.egressProxySocketPath)) {
    throw new Error("Extension process proxy socket path must be absolute.");
  }
  const executable = await realpath(input.command).catch(() => input.command);
  const executableDirectory = dirname(executable);
  const executableRuntime = dirname(executableDirectory);
  const effectiveHome = homeDirectory ?? homedir();
  const runtimeReadRoots = [executableDirectory, executableRuntime].filter((candidate) =>
    isSafeLinuxRuntimeRoot(candidate, effectiveHome),
  );
  const readRoots = uniqueAbsolutePaths([...runtimeReadRoots, input.cwd, ...sandbox.allowRead]);
  const writeRoots = uniqueAbsolutePaths(sandbox.allowWrite);
  const writeBoundRoot = writeRoots.some((root) => isInsideOrEqual(input.cwd, root));
  const launch = makeProcessConfinementLive({
    platform: "linux",
    sandboxPath,
    ...(homeDirectory === undefined ? {} : { homeDirectory }),
  }).prepare({
    executable: input.command,
    args: [...input.args],
    boundRoot: input.cwd,
    writeBoundRoot,
    // Keep `/tmp` and `/var/tmp` as private tmpfs mounts inside the capsule;
    // writable plugin folders arrive through `additionalWriteRoots`.
    temporaryDirectory: "/tmp",
    additionalWriteRoots: writeRoots,
    readRoots,
    networkEgress: sandbox.allowNetwork
      ? "allow"
      : sandbox.egressProxySocketPath !== undefined
        ? {
            kind: "proxied",
            endpoint: { kind: "unix-socket", path: sandbox.egressProxySocketPath },
          }
        : "none",
    allowProcessExec: true,
    allowProcessFork: true,
    interpreterSearchPath: SAFE_PATH,
  });
  return { command: launch.command, args: [...launch.args] };
}

function isSafeLinuxRuntimeRoot(candidate: string, effectiveHome: string): boolean {
  return candidate !== "/" && candidate !== "/home" && !isInsideOrEqual(effectiveHome, candidate);
}

/**
 * What a driver's runtime reads to start. Bun reads its own folder and
 * nothing beside it: it is one self-contained executable linking only the
 * system's libraries, so neither the folder above it (`~/.bun`, which holds
 * its install cache) nor, for a Homebrew Bun, the prefix's other formulae
 * and OpenSSL config are read. Those grants were the extension profile's,
 * whose Node loads modules from beside its folder and Homebrew libraries.
 * Electron's Node loads Electron's framework, ICU data, and V8 snapshot from
 * the app bundle that holds its executable (`<name>.app/Contents/MacOS/<name>`
 * on macOS, or the Electron install directory beside the executable on Linux),
 * so that folder is the read root, taken from the runtime's own path. An
 * unrecognized or overly broad layout is refused rather than guessed at.
 */
function outsideDriverRuntimeReadRoots(
  runtime: string,
  kind: OutsideDriverProcessSandbox["runtime"],
  platform: NodeJS.Platform,
  homeDirectory: string | undefined,
): ReadonlyArray<string> {
  if (platform === "linux") {
    const runtimeFolder = dirname(runtime);
    const effectiveHome = homeDirectory ?? homedir();
    if (!isSafeLinuxRuntimeRoot(runtimeFolder, effectiveHome)) {
      throw new Error("Extension process sandbox is unavailable on this host.");
    }
    return [runtimeFolder];
  }
  if (kind === "bun") {
    return [dirname(runtime)];
  }
  const executableFolder = dirname(runtime);
  const contents = dirname(executableFolder);
  const bundle = dirname(contents);
  if (
    basename(executableFolder) !== "MacOS" ||
    basename(contents) !== "Contents" ||
    !bundle.endsWith(".app")
  ) {
    throw new Error("Extension process sandbox is unavailable on this host.");
  }
  return [bundle];
}

/**
 * The temporary folder is the one place a driver may write, and the profile
 * grants it whole, so it is checked here rather than trusted to the caller:
 * a real folder (not a link to somewhere else), owned by this user and
 * closed to everyone else, empty, and apart from the package it may only
 * read and from the home folder whose private paths the profile denies. The
 * driver process owner makes exactly such a folder for every start.
 */
async function assertOwnTemporaryFolder(
  sandbox:
    | OutsideDriverProcessSandbox
    | CanvasExportProcessSandbox
    | CloudMachineProcessSandbox
    | MediaToolProcessSandbox
    | ScriptedWorkflowWorkerProcessSandbox,
  homeDirectory: string | undefined,
): Promise<void> {
  const folder = sandbox.temporaryDirectory;
  const overlaps = (left: string, right: string) =>
    isInsideOrEqual(left, right) || isInsideOrEqual(right, left);
  const status = await lstat(folder).catch(() => undefined);
  const owner = process.getuid?.();
  if (
    status === undefined ||
    !status.isDirectory() ||
    status.isSymbolicLink() ||
    (owner !== undefined && status.uid !== owner) ||
    (status.mode & 0o077) !== 0 ||
    (await readdir(folder).catch(() => undefined))?.length !== 0 ||
    overlaps(folder, sandbox.packageRoot) ||
    (homeDirectory !== undefined && isInsideOrEqual(homeDirectory, folder))
  ) {
    throw new Error("Outside driver temporary folder is not its own.");
  }
}

function isInsideOrEqual(path: string, root: string): boolean {
  const fromRoot = relative(root, path);
  return fromRoot === "" || (!isAbsolute(fromRoot) && !fromRoot.split(/[\\/]/).includes(".."));
}

/**
 * Outside provider drivers, Canvas export workers, and cloud-machine workers
 * run under the shared confinement builder's deny-default profile: macOS
 * Seatbelt on `darwin` or Linux Bubblewrap + Landlock (`LANDLOCK_ACCESS_FS_EXECUTE`)
 * + process-deny seccomp on `linux`. Both enforce no network, no exec beyond
 * the runtime itself, no fork, the package read-only, writes only into the
 * process's own temporary folder, and a fixed minimal environment. Any other
 * platform refuses before a process exists.
 */
async function prepareOutsideDriverLaunch(
  input: ExtensionProcessStartInput,
  sandbox:
    | OutsideDriverProcessSandbox
    | CanvasExportProcessSandbox
    | CloudMachineProcessSandbox
    | MediaToolProcessSandbox
    | ScriptedWorkflowWorkerProcessSandbox,
  platform: NodeJS.Platform,
  sandboxPath: string,
  execOnlyHelperPath: string | undefined,
  homeDirectory: string | undefined,
): Promise<{ readonly command: string; readonly args: string[] }> {
  if (!isAbsolute(sandbox.packageRoot) || !isAbsolute(sandbox.temporaryDirectory)) {
    throw new Error("Extension sandbox paths must be absolute.");
  }
  if (platform !== "darwin" && platform !== "linux") {
    throw new Error("Extension process sandbox is unavailable on this host.");
  }
  await assertOwnTemporaryFolder(sandbox, homeDirectory);
  let args = input.args;
  if (sandbox.kind === "scripted-workflow-worker") {
    // The workflow worker takes no argument of its own: its source and input
    // arrive over IPC, so anything else on the command line is refused.
    if (
      args.length !== SCRIPTED_WORKFLOW_WORKER_ARGS.length + 1 ||
      SCRIPTED_WORKFLOW_WORKER_ARGS.some((arg, index) => args[index] !== arg) ||
      args[SCRIPTED_WORKFLOW_WORKER_ARGS.length] !== sandbox.workerEntryPoint
    ) {
      throw new Error("Worker bootstrap does not match its launch.");
    }
    const stagedWorker = join(sandbox.temporaryDirectory, "scripted-workflow-bootstrap.mjs");
    await copyFile(sandbox.workerEntryPoint, stagedWorker, constants.COPYFILE_EXCL);
    await chmod(stagedWorker, 0o400);
    args = [...SCRIPTED_WORKFLOW_WORKER_ARGS, stagedWorker];
  } else if (
    sandbox.kind === "canvas-export" ||
    sandbox.kind === "cloud-machine" ||
    sandbox.kind === "media-tool"
  ) {
    if (args[0] !== sandbox.workerEntryPoint) {
      throw new Error("Worker bootstrap does not match its launch.");
    }
    // Bun enumerates the entry's directory before loading it. Stage only the
    // trusted bootstrap in the already-private scratch folder; never grant a
    // read of the host checkout to satisfy module discovery.
    const stagedWorker = join(
      sandbox.temporaryDirectory,
      sandbox.kind === "canvas-export"
        ? "canvas-export-bootstrap.mjs"
        : sandbox.kind === "cloud-machine"
          ? "cloud-machine-bootstrap.mjs"
          : "media-tool-bootstrap.mjs",
    );
    await copyFile(sandbox.workerEntryPoint, stagedWorker, constants.COPYFILE_EXCL);
    await chmod(stagedWorker, 0o400);
    args = [stagedWorker, ...args.slice(1)];
  }
  const runtime = await realpath(input.command).catch(() => input.command);
  const runtimeReadRoots = outsideDriverRuntimeReadRoots(
    runtime,
    sandbox.runtime,
    platform,
    homeDirectory,
  );
  if (platform === "linux") {
    const helperPath =
      execOnlyHelperPath ?? prepareLinuxExecOnlyHelper(sandboxAuthorityDirectory());
    const launch = makeProcessConfinementLive({
      platform,
      sandboxPath,
      execOnlyHelperPath: helperPath,
      ...(homeDirectory === undefined ? {} : { homeDirectory }),
    }).prepare({
      executable: input.command,
      args,
      boundRoot: sandbox.packageRoot,
      writeBoundRoot: false,
      temporaryDirectory: sandbox.temporaryDirectory,
      readOnlySharedTemporaryRoots: true,
      // `/bin/sh` opens the seccomp descriptor and injects `PWD` into the
      // environment it hands to Bubblewrap; clear it so the worker receives
      // only its fixed minimal environment.
      unsetEnv: ["PWD"],
      readRoots: uniqueAbsolutePaths([sandbox.packageRoot, ...runtimeReadRoots]),
      networkEgress: "none",
      // Offline workers never open sockets, so hide host network name tables
      // and TLS trust roots alongside the builder's built-in host secret masks.
      additionalDenyReadPaths: ["/etc/hosts", "/etc/ssl"],
      allowProcessExec: false,
      allowProcessFork: false,
      interpreterSearchPath: SAFE_PATH,
    });
    return { command: launch.command, args: [...launch.args] };
  }
  const readRoots = uniqueAbsolutePaths([
    sandbox.packageRoot,
    ...runtimeReadRoots,
    ...OUTSIDE_DRIVER_SYSTEM_READ_ROOTS,
  ]);
  // As for the extension profile: the runtime reads "/" and stats every parent
  // folder of what it loads, and starts through a PATH link that must itself
  // be readable. Names and metadata only, never a parent folder's contents.
  const readLiterals = uniqueAbsolutePaths([
    "/",
    ...OUTSIDE_DRIVER_DEVICE_READS,
    ...OUTSIDE_DRIVER_SYSTEM_FILE_READS,
    ...(runtime === input.command ? [] : [input.command]),
  ]);
  const metadataLiterals = uniqueAbsolutePaths([
    // Electron follows the host zone link through /var on macOS 27. It
    // only needs the link's metadata, not a read of the directory it names.
    "/var",
    ...[...readRoots, ...readLiterals, sandbox.temporaryDirectory].flatMap((path) =>
      parentFolders(path),
    ),
  ]);
  const launch = makeProcessConfinementLive({
    platform,
    sandboxPath,
    ...(homeDirectory === undefined ? {} : { homeDirectory }),
  }).prepare({
    executable: input.command,
    args,
    boundRoot: sandbox.packageRoot,
    writeBoundRoot: false,
    temporaryDirectory: sandbox.temporaryDirectory,
    readRoots,
    networkEgress: "none",
    // The builder lets every launch read the system's public TLS files so
    // that an offline one fails at the socket rather than before it. A
    // driver never opens a socket, so it reads none of them. The workflow
    // worker also names the hosts file, which the deny-default profile
    // already leaves unread, so its own profile says so on both platforms.
    additionalDenyReadPaths:
      sandbox.kind === "scripted-workflow-worker"
        ? ["/private/etc/ssl", "/private/etc/hosts"]
        : ["/private/etc/ssl"],
    // Denied after the read roots, not among the denials above: those come
    // before the roots, so a later `/System` grant would open the volume again.
    isolatedRoots: OUTSIDE_DRIVER_DENIED_SYSTEM_ROOTS,
    allowProcessExec: false,
    allowProcessFork: false,
    interpreterSearchPath: SAFE_PATH,
    extraRules: [
      ...readLiterals.map(seatbeltAllowLiteralReadRule),
      ...metadataLiterals.map(seatbeltAllowLiteralMetadataRule),
    ],
  });
  return { command: launch.command, args: [...launch.args] };
}

function uniqueAbsolutePaths(paths: ReadonlyArray<string>): string[] {
  const unique = new Set<string>();
  for (const path of paths) {
    if (!isAbsolute(path)) throw new Error("Extension sandbox paths must be absolute.");
    unique.add(path);
  }
  return [...unique].sort();
}

/**
 * A runtime installed by Homebrew (`<prefix>/Cellar/<formula>/<version>/...`)
 * loads its libraries through `<prefix>/opt/<dependency>` links into other
 * formulae, and OpenSSL reads `<prefix>/etc/openssl@3`. Without them node
 * aborted before running a line. These hold installed software only; the
 * prefix's `var` (service data) and the rest of `etc` stay unreadable.
 */
function homebrewRuntimeRoots(executable: string): ReadonlyArray<string> {
  const marker = "/Cellar/";
  const index = executable.indexOf(marker);
  if (index <= 0) return [];
  const prefix = executable.slice(0, index);
  return [join(prefix, "Cellar"), join(prefix, "opt"), join(prefix, "etc", "openssl@3")];
}

function parentFolders(path: string): ReadonlyArray<string> {
  const parents: string[] = [];
  for (let current = dirname(path); current !== dirname(current); current = dirname(current)) {
    parents.push(current);
  }
  return parents;
}

function seatbeltLiteral(operation: "file-read*" | "file-read-metadata", path: string): string {
  const escaped = path.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  return `(allow ${operation} (literal "${escaped}"))`;
}

function seatbeltRule(operation: "file-read*" | "file-write*", path: string): string {
  const escaped = path.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  return `(allow ${operation} (subpath "${escaped}"))`;
}

async function readReceipts(
  receiptDirectory: string | undefined,
  shutdownTimeoutMs: number,
  processIdentity: (pid: number) => Promise<string | undefined>,
): Promise<ReadonlyArray<ExtensionProcessReceipt>> {
  if (receiptDirectory === undefined) return [];
  let names: string[];
  try {
    names = (await readdir(receiptDirectory)).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  if (names.length > MAX_RECEIPTS) throw new Error("Too many extension ownership receipts.");
  const receipts: ExtensionProcessReceipt[] = [];
  for (const name of names) {
    if (!/^receipt-[a-f0-9]{64}\.json$/.test(name)) continue;
    const path = join(receiptDirectory, name);
    let receipt: DurableReceipt | undefined;
    try {
      const metadata = await stat(path);
      if (!metadata.isFile() || metadata.size > MAX_RECEIPT_BYTES)
        throw new Error("Invalid receipt size.");
      receipt = parseReceipt(JSON.parse(await readFile(path, "utf8")));
      if (!(await ownsProcessGroup(receipt.pid, receipt.processIdentity, processIdentity))) {
        await unlink(path).catch(() => undefined);
        continue;
      }
      const owned = receipt;
      let termination: Promise<void> | undefined;
      receipts.push({
        extensionId: owned.extensionId,
        packageId: owned.packageId,
        componentId: owned.componentId,
        version: owned.version,
        digest: owned.digest,
        state: "running",
        stop: () =>
          (termination ??= terminateOwnedProcess(
            owned.pid,
            owned.processIdentity,
            shutdownTimeoutMs,
            processIdentity,
          )),
        remove: () => unlink(path).catch(() => undefined),
      });
    } catch (error) {
      if (receipt === undefined && (error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
  }
  return receipts;
}

async function writeReceipt(
  path: string,
  input: ExtensionProcessStartInput,
  pid: number | undefined,
  processIdentity: string,
): Promise<void> {
  if (pid === undefined || !Number.isSafeInteger(pid) || pid < 1) {
    throw new Error("Extension process did not expose a valid pid.");
  }
  const receipt: DurableReceipt = {
    schemaVersion: 2,
    extensionId: input.extensionId,
    packageId: input.packageId,
    componentId: input.componentId,
    version: input.version,
    digest: input.digest,
    pid,
    processIdentity,
    startedAt: new Date().toISOString(),
  };
  const serialized = JSON.stringify(receipt);
  if (Buffer.byteLength(serialized) > MAX_RECEIPT_BYTES) {
    throw new Error("Extension ownership receipt exceeded its bound.");
  }
  // A host crash during a write must not leave a partial JSON receipt that
  // prevents the next host from reading the other workers' receipts.
  const temporary = `${path}.tmp-${randomUUID()}`;
  try {
    await writeFile(temporary, serialized, { mode: 0o600, flag: "wx" });
    await rename(temporary, path);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

function parseReceipt(value: unknown): DurableReceipt {
  if (typeof value !== "object" || value === null) throw new Error("Invalid receipt.");
  const receipt = value as Partial<DurableReceipt>;
  if (
    receipt.schemaVersion !== 2 ||
    typeof receipt.extensionId !== "string" ||
    typeof receipt.packageId !== "string" ||
    typeof receipt.componentId !== "string" ||
    typeof receipt.version !== "string" ||
    typeof receipt.digest !== "string" ||
    !Number.isSafeInteger(receipt.pid) ||
    (receipt.pid as number) < 1 ||
    typeof receipt.processIdentity !== "string" ||
    !/^sha256:[a-f0-9]{64}$/.test(receipt.processIdentity) ||
    typeof receipt.startedAt !== "string"
  ) {
    throw new Error("Invalid receipt.");
  }
  return receipt as DurableReceipt;
}

function receiptName(input: ExtensionProcessStartInput): string {
  const identity = [
    input.extensionId,
    input.packageId,
    input.componentId,
    input.version,
    input.digest,
  ];
  // Concurrent activations and describes share the same worker binary.
  if (input.sandbox?.kind === "scripted-workflow-worker") identity.push(input.sandbox.instanceId);
  return `receipt-${createHash("sha256").update(identity.join("\0")).digest("hex")}.json`;
}

async function waitForSpawn(child: ChildProcessWithoutNullStreams): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", () => reject(new Error("Extension process could not be started.")));
  });
}

async function waitForDirectChildExit(
  wait: Promise<ExtensionProcessExit>,
  timeoutMs: number,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      wait,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("Extension launch did not exit after SIGKILL.")),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function bounded(value: number | undefined, fallback: number): number {
  return value === undefined || !Number.isSafeInteger(value) || value < 1 ? fallback : value;
}
