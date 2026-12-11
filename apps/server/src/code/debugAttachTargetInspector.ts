import { execFile } from "node:child_process";
import { readdir, readFile, readlink } from "node:fs/promises";
import { basename, isAbsolute, resolve } from "node:path";
import { promisify } from "node:util";
import { answersOn, parseListenAddress } from "../localServers/localListenerPort";
import { readOwnedProcessReceipts } from "../process/nodeOwnedProcessReceipt";

/**
 * Host process and loopback-port inspection for attaching a debugger.
 * Canonical: docs/design/language-services.md § Attach to a running process.
 *
 * Every attach target must pass all server-side safety checks before an
 * unconfined adapter is spawned:
 * - Never PID <= 1.
 * - Never Octant's own processes (the server, desktop app, their children and
 *   descendants, provider runtimes, credential broker, or another debug or
 *   sandbox session's capsule).
 * - Never a process owned by another user (both effective and real UID must
 *   match the current user).
 * - Never a port Octant itself listens on, and never a non-loopback address.
 * - The process's program must resolve (with symlinks followed) to a regular
 *   file inside the thread's checkout or extra folders.
 *
 * Every unreadable or ambiguous OS answer fails closed.
 */

const execFileAsync = promisify(execFile);
const COMMAND_TIMEOUT_MS = 3_000;
const COMMAND_MAX_BUFFER = 2 * 1024 * 1024;
const MAX_ANCESTRY_DEPTH = 64;

export type LoopbackAttachHost = "127.0.0.1" | "::1" | "localhost";

export interface ObservedDebugAttachProcess {
  readonly pid: number;
  readonly parentPid: number;
  /** Effective owner UID of the target process. */
  readonly uid: number;
  /** Real owner UID when reported by the OS; must also match currentUid. */
  readonly realUid?: number;
  /** Executable path reported by the OS, when readable. */
  readonly executablePath: string | undefined;
  /**
   * Argument vector of the process when readable (`argv[0]` followed by
   * arguments). On Linux this comes NUL-separated from `/proc/<pid>/cmdline`.
   */
  readonly commandLine: ReadonlyArray<string> | undefined;
  /**
   * Raw space-joined command line from `ps -ww -o args=` on macOS, retained so
   * script paths containing spaces can still be matched against the checkout.
   */
  readonly rawCommandLine?: string;
  /** Process working directory when readable, used to resolve relative script paths. */
  readonly cwd: string | undefined;
}

export interface ObservedDebugAttachListener {
  readonly pid: number;
  readonly uid: number | undefined;
  readonly port: number;
  readonly bindAddress: string;
}

export interface DebugAttachInspectOptions {
  /** Active session adapter PIDs or other dynamic forbidden roots. */
  readonly extraForbiddenPids?: ReadonlySet<number>;
}

export type DebugAttachProcessInspection =
  | {
      readonly status: "inspected";
      readonly currentUid: number;
      readonly process: ObservedDebugAttachProcess;
      /** Snapshot of `pid -> parentPid` for ancestry checks. */
      readonly processTable: ReadonlyMap<number, number>;
      /** Roots whose PIDs and entire descendant subtrees may never be attached. */
      readonly octantRootPids: ReadonlySet<number>;
      /** Octant server PIDs whose ancestors (e.g. desktop parent) may never be attached. */
      readonly octantServerPids: ReadonlySet<number>;
      /** TCP ports Octant itself listens on. */
      readonly octantListeningPorts: ReadonlySet<number>;
    }
  | { readonly status: "not-found" }
  | { readonly status: "prohibited" }
  | { readonly status: "unavailable" };

export type DebugAttachPortInspection =
  | (Extract<DebugAttachProcessInspection, { readonly status: "inspected" }> & {
      readonly port: number;
      /** Concrete loopback address (`127.0.0.1` or `::1`) the listening socket answers on. */
      readonly resolvedHost: "127.0.0.1" | "::1";
      readonly listeners: ReadonlyArray<ObservedDebugAttachListener>;
    })
  | { readonly status: "not-found" }
  | { readonly status: "prohibited" }
  | { readonly status: "unavailable" };

export interface DebugAttachTargetInspector {
  inspectProcess(
    pid: number,
    options?: DebugAttachInspectOptions,
  ): Promise<DebugAttachProcessInspection>;
  inspectLoopbackPort(
    host: LoopbackAttachHost,
    port: number,
    options?: DebugAttachInspectOptions,
  ): Promise<DebugAttachPortInspection>;
}

export type AttachCommandExecutor = (
  command: string,
  args: ReadonlyArray<string>,
) => Promise<string>;

export interface LiveDebugAttachTargetInspectorOptions {
  readonly platform?: NodeJS.Platform;
  readonly currentUid?: number;
  readonly execute?: AttachCommandExecutor;
  /** Octant root PIDs (server, desktop parent, broker, runtimes, capsules) whose subtrees are off-limits. */
  readonly octantRootPids?: () => Promise<ReadonlySet<number>> | ReadonlySet<number>;
  /** Server PID(s) whose ancestors are also off-limits (protects parent desktop/launcher). */
  readonly octantServerPids?: () => ReadonlySet<number>;
  /** TCP ports Octant itself listens on (HTTP server, remote listener, credential broker). */
  readonly octantListeningPorts?: () => Promise<ReadonlySet<number>> | ReadonlySet<number>;
  /** Process receipt directories holding active Octant-owned capsules to forbid. */
  readonly receiptDirectories?: ReadonlyArray<{
    readonly directory: string;
    readonly supervisor: string;
  }>;
  readonly readFile?: (path: string, encoding: BufferEncoding) => Promise<string>;
  readonly readlink?: (path: string) => Promise<string>;
  readonly readdir?: (path: string) => Promise<ReadonlyArray<string>>;
  readonly probeProcess?: (pid: number) => "exists" | "eperm" | "absent";
}

/**
 * Only exact loopback addresses are accepted for port attach. Empty or
 * omitted defaults to `127.0.0.1`; any non-loopback host is refused.
 */
export function normalizeLoopbackAttachHost(
  raw: string | undefined,
): LoopbackAttachHost | undefined {
  if (raw === undefined) return "127.0.0.1";
  const normalized = raw.trim().toLowerCase();
  if (normalized === "127.0.0.1" || normalized === "::1" || normalized === "localhost") {
    return normalized;
  }
  return undefined;
}

/**
 * Pure policy check over one inspected process: rejects PID <= 1, mismatched
 * UID / real UID, any Octant root PID or descendant of one, and any ancestor
 * of an Octant server PID.
 */
export function isAttachProcessEligible(input: {
  readonly currentUid: number;
  readonly process: ObservedDebugAttachProcess;
  readonly processTable: ReadonlyMap<number, number>;
  readonly octantRootPids: ReadonlySet<number>;
  readonly octantServerPids: ReadonlySet<number>;
}): boolean {
  const { currentUid, process: target, processTable, octantRootPids, octantServerPids } = input;
  if (!Number.isSafeInteger(target.pid) || target.pid <= 1) return false;
  if (!Number.isSafeInteger(currentUid) || currentUid < 0) return false;
  if (target.uid !== currentUid) return false;
  if (target.realUid !== undefined && target.realUid !== currentUid) return false;
  if (octantRootPids.has(target.pid) || octantRootPids.has(target.parentPid)) return false;
  if (octantServerPids.has(target.pid)) return false;

  // Walk target's ancestry upward: refuse if any ancestor is an Octant root.
  const visited = new Set<number>([target.pid]);
  let current: number | undefined = target.parentPid;
  let steps = 0;
  while (
    current !== undefined &&
    current > 1 &&
    !visited.has(current) &&
    steps < MAX_ANCESTRY_DEPTH
  ) {
    if (octantRootPids.has(current)) return false;
    visited.add(current);
    current = processTable.get(current);
    steps += 1;
  }

  // Walk each Octant server PID's ancestry upward: refuse attaching to the
  // server's own parent (e.g. desktop app or launcher) even if unflagged.
  for (const serverPid of octantServerPids) {
    const seen = new Set<number>([serverPid]);
    let ancestor = processTable.get(serverPid);
    let depth = 0;
    while (
      ancestor !== undefined &&
      ancestor > 1 &&
      !seen.has(ancestor) &&
      depth < MAX_ANCESTRY_DEPTH
    ) {
      if (ancestor === target.pid) return false;
      seen.add(ancestor);
      ancestor = processTable.get(ancestor);
      depth += 1;
    }
  }
  return true;
}

/**
 * Pure check for port listeners: refuses Octant's own ports, listeners owned
 * by another user, listeners belonging to Octant processes, and ambiguous
 * multi-PID port bindings.
 */
export function isAttachPortEligible(input: {
  readonly port: number;
  readonly currentUid: number;
  readonly targetPid: number;
  readonly listeners: ReadonlyArray<ObservedDebugAttachListener>;
  readonly octantListeningPorts: ReadonlySet<number>;
}): boolean {
  if (input.octantListeningPorts.has(input.port)) return false;
  if (input.listeners.length === 0) return false;
  for (const listener of input.listeners) {
    if (listener.port !== input.port) return false;
    if (listener.uid !== input.currentUid) return false;
    if (listener.pid !== input.targetPid) return false;
  }
  return true;
}

/**
 * Known script runtimes whose executable lives outside the checkout (e.g.
 * `/usr/local/bin/node`, `/usr/bin/python3`) while the debugged program is
 * the script file passed in `argv`. Non-interpreters (such as `cat`, `sh`,
 * `vim`) are intentionally excluded so an arbitrary tool holding a checkout
 * file argument is never misidentified as running a checkout program.
 */
type RuntimeFamily = "js" | "python" | "script";

function runtimeFamilyOf(executableName: string): RuntimeFamily | undefined {
  const lower = executableName.toLowerCase();
  if (
    lower === "node" ||
    lower === "nodejs" ||
    lower === "bun" ||
    lower === "deno" ||
    lower === "tsx" ||
    lower === "ts-node"
  ) {
    return "js";
  }
  if (/^python(?:\d+(?:\.\d+)?)?$/.test(lower) || /^pypy(?:\d+(?:\.\d+)?)?$/.test(lower)) {
    return "python";
  }
  if (lower === "ruby" || lower === "perl" || lower === "php") {
    return "script";
  }
  return undefined;
}

const JS_INLINE_FLAGS: ReadonlySet<string> = new Set(["-e", "--eval", "-p", "--print"]);
const JS_VALUE_FLAGS: ReadonlySet<string> = new Set([
  "-r",
  "--require",
  "--import",
  "--loader",
  "--experimental-loader",
  "-C",
  "--conditions",
  "--env-file",
  "--env-file-if-exists",
  "--inspect-port",
  "--debug-port",
  "--title",
  "--redirect-warnings",
  "--diagnostic-dir",
  "--cpu-prof-dir",
  "--heap-prof-dir",
  "--config",
  "-c",
]);
const PYTHON_VALUE_FLAGS: ReadonlySet<string> = new Set(["-W", "-X"]);
const DEBUGPY_VALUE_FLAGS: ReadonlySet<string> = new Set([
  "--listen",
  "--connect",
  "--log-to",
  "--adapter-access-token",
]);

/**
 * Candidate absolute paths for the program this process is running.
 *
 * Returns the process's own executable first (covers compiled binaries and
 * checkout-local scripts). When the executable is a recognized language
 * runtime, also returns the resolved script file path from `argv` (refusing
 * inline `-e`/`-c` evaluation and relative paths with no known cwd). Every
 * returned path is still canonicalized and checked against the checkout and
 * extra folders by `CodeDebugService`.
 */
export function extractCandidateProgramPaths(
  target: ObservedDebugAttachProcess,
): ReadonlyArray<string> {
  const candidates: string[] = [];
  const push = (candidate: string | undefined) => {
    if (candidate === undefined || candidate.length === 0 || !isAbsolute(candidate)) return;
    if (!candidates.includes(candidate)) candidates.push(candidate);
  };

  push(target.executablePath);

  const runtimeName =
    target.executablePath !== undefined
      ? basename(target.executablePath)
      : target.commandLine?.[0] !== undefined
        ? basename(target.commandLine[0])
        : undefined;
  const family = runtimeName === undefined ? undefined : runtimeFamilyOf(runtimeName);
  if (family === undefined) return candidates;

  const argv = target.commandLine;
  if (argv !== undefined && argv.length >= 2) {
    const script = extractScriptFromArgv(family, runtimeName?.toLowerCase() ?? "", argv.slice(1));
    if (script !== undefined) {
      push(resolveProgramCandidate(script, target.cwd));
    }
  }

  // On macOS `ps -ww -o args=` joins arguments with spaces, so a checkout path
  // containing spaces splits across whitespace tokens in `commandLine`. Build
  // progressive space-joined prefixes of the leading non-flag tail so paths
  // with spaces still resolve cleanly (and still fail closed unless the exact
  // file exists inside the checkout or extra folders).
  if (target.rawCommandLine !== undefined && argv !== undefined && argv.length >= 2) {
    const joinedCandidates = extractSpaceJoinedScriptCandidates(
      family,
      runtimeName?.toLowerCase() ?? "",
      target.rawCommandLine,
      target.executablePath,
      target.cwd,
    );
    for (const candidate of joinedCandidates) push(candidate);
  }

  return candidates;
}

function resolveProgramCandidate(script: string, cwd: string | undefined): string | undefined {
  if (script.length === 0 || script.includes("\0")) return undefined;
  if (isAbsolute(script)) return script;
  if (cwd === undefined || !isAbsolute(cwd)) return undefined;
  return resolve(cwd, script);
}

function extractScriptFromArgv(
  family: RuntimeFamily,
  runtimeLower: string,
  args: ReadonlyArray<string>,
): string | undefined {
  let index = 0;
  // `bun run [flags] <file>` / `deno run [flags] <file>`
  if (family === "js" && (runtimeLower === "bun" || runtimeLower === "deno") && args[0] === "run") {
    index = 1;
  }
  while (index < args.length) {
    const token = args[index];
    if (token === undefined) break;
    if (token === "--") {
      return args[index + 1];
    }
    if (!token.startsWith("-") || token === "-") {
      return token === "-" ? undefined : token;
    }
    if (family === "js") {
      if (
        JS_INLINE_FLAGS.has(token) ||
        token.startsWith("--eval=") ||
        token.startsWith("--print=") ||
        (!token.startsWith("--") && /^-[A-Za-z]*[ep]/.test(token))
      ) {
        return undefined;
      }
      if (JS_VALUE_FLAGS.has(token)) {
        index += 2;
        continue;
      }
      index += 1;
      continue;
    }
    if (family === "python") {
      if (!token.startsWith("--") && /^-[A-Za-z]*c/.test(token)) return undefined;
      if (token === "-m") {
        const mod = args[index + 1];
        // Allow `python -m debugpy --listen ... <script>` only; refuse `-m http.server` etc.
        if (mod !== "debugpy") return undefined;
        index += 2;
        while (index < args.length) {
          const next = args[index];
          if (next === undefined) return undefined;
          if (!next.startsWith("-")) return next;
          if (DEBUGPY_VALUE_FLAGS.has(next)) {
            index += 2;
            continue;
          }
          index += 1;
        }
        return undefined;
      }
      if (PYTHON_VALUE_FLAGS.has(token)) {
        index += 2;
        continue;
      }
      index += 1;
      continue;
    }
    // ruby / perl / php
    if (token === "-e" || token === "-r" || token === "-E") return undefined;
    index += 1;
  }
  return undefined;
}

function extractSpaceJoinedScriptCandidates(
  family: RuntimeFamily,
  runtimeLower: string,
  rawCommandLine: string,
  executablePath: string | undefined,
  cwd: string | undefined,
): ReadonlyArray<string> {
  const trimmed = rawCommandLine.trim();
  let rest = trimmed;
  if (executablePath !== undefined && rest.startsWith(`${executablePath} `)) {
    rest = rest.slice(executablePath.length).trimStart();
  } else {
    const firstSpace = rest.indexOf(" ");
    if (firstSpace < 0) return [];
    rest = rest.slice(firstSpace + 1).trimStart();
  }
  const tokens = rest.split(/\s+/).filter((token) => token.length > 0);
  const firstScript = extractScriptFromArgv(family, runtimeLower, tokens);
  if (firstScript === undefined) return [];
  const startIndex = tokens.indexOf(firstScript);
  if (startIndex < 0) return [];
  const candidates: string[] = [];
  let combined = firstScript;
  // Combine up to 6 adjacent non-flag tokens to recover paths containing spaces.
  for (let offset = 1; offset <= 6 && startIndex + offset < tokens.length; offset += 1) {
    const next = tokens[startIndex + offset];
    if (next === undefined || next.startsWith("-")) break;
    combined = `${combined} ${next}`;
    const resolved = resolveProgramCandidate(combined, cwd);
    if (resolved !== undefined) candidates.push(resolved);
  }
  return candidates;
}

/**
 * Live macOS and Linux inspector backed by `/proc` (Linux), `ps`, and `lsof`.
 * Fails closed whenever host tools cannot establish UID, ancestry, or target
 * identity.
 */
export function createLiveDebugAttachTargetInspector(
  options: LiveDebugAttachTargetInspectorOptions = {},
): DebugAttachTargetInspector {
  const platform = options.platform ?? process.platform;
  const execute = options.execute ?? defaultExecute;
  const readFileText = options.readFile ?? readFile;
  const readLinkPath = options.readlink ?? readlink;
  const readDirNames = options.readdir ?? readdir;
  const probeProcess = options.probeProcess ?? defaultProbeProcess;
  const resolveUid = () => options.currentUid ?? process.getuid?.();

  const collectOctantRoots = async (
    extra?: ReadonlySet<number>,
  ): Promise<{
    readonly roots: ReadonlySet<number>;
    readonly servers: ReadonlySet<number>;
  }> => {
    const roots = new Set<number>(extra ?? []);
    const servers = new Set<number>(
      options.octantServerPids === undefined ? [process.pid] : options.octantServerPids(),
    );
    for (const pid of servers) roots.add(pid);
    if (options.octantRootPids !== undefined) {
      for (const pid of await options.octantRootPids()) {
        if (Number.isSafeInteger(pid) && pid > 1) roots.add(pid);
      }
    } else if (process.env.OCTANT_DESKTOP_PARENT_WATCH === "1" && process.ppid > 1) {
      roots.add(process.ppid);
    }
    for (const source of options.receiptDirectories ?? []) {
      const receipts = await readOwnedProcessReceipts({
        receiptDirectory: source.directory,
        supervisor: source.supervisor,
      }).catch(() => []);
      for (const entry of receipts) {
        if (Number.isSafeInteger(entry.receipt.pid) && entry.receipt.pid > 1) {
          roots.add(entry.receipt.pid);
        }
      }
    }
    return { roots, servers };
  };

  const collectOctantPorts = async (): Promise<ReadonlySet<number>> => {
    if (options.octantListeningPorts === undefined) return new Set();
    return new Set(await options.octantListeningPorts());
  };

  const readProcessTable = async (): Promise<ReadonlyMap<number, number> | undefined> => {
    try {
      const output = await execute("ps", ["-axo", "pid=,ppid="]);
      return parsePidParentTable(output);
    } catch {
      return undefined;
    }
  };

  const inspectProcess = async (
    pid: number,
    inspectOptions?: DebugAttachInspectOptions,
  ): Promise<DebugAttachProcessInspection> => {
    if (!Number.isSafeInteger(pid) || pid <= 1) return { status: "prohibited" };
    if (platform !== "darwin" && platform !== "linux") return { status: "unavailable" };
    const currentUid = resolveUid();
    if (currentUid === undefined) return { status: "unavailable" };

    const [{ roots, servers }, octantListeningPorts, processTable] = await Promise.all([
      collectOctantRoots(inspectOptions?.extraForbiddenPids),
      collectOctantPorts(),
      readProcessTable(),
    ]);
    if (processTable === undefined) return { status: "unavailable" };

    const observed =
      platform === "linux"
        ? await inspectLinuxProcess(pid, readFileText, readLinkPath, probeProcess)
        : await inspectDarwinProcess(pid, execute, probeProcess);
    if (observed.status !== "observed") return observed;

    return {
      status: "inspected",
      currentUid,
      process: observed.process,
      processTable,
      octantRootPids: roots,
      octantServerPids: servers,
      octantListeningPorts,
    };
  };

  const inspectLoopbackPort = async (
    host: LoopbackAttachHost,
    port: number,
    inspectOptions?: DebugAttachInspectOptions,
  ): Promise<DebugAttachPortInspection> => {
    if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
      return { status: "prohibited" };
    }
    if (platform !== "darwin" && platform !== "linux") return { status: "unavailable" };
    const currentUid = resolveUid();
    if (currentUid === undefined) return { status: "unavailable" };

    const octantListeningPorts = await collectOctantPorts();
    if (octantListeningPorts.has(port)) return { status: "prohibited" };

    const listenersResult = await readPortListeners({
      platform,
      port,
      host,
      currentUid,
      execute,
      readFile: readFileText,
      readlink: readLinkPath,
      readdir: readDirNames,
    });
    if (listenersResult.status !== "observed") return listenersResult;

    const matching = listenersResult.listeners.filter(
      (entry) => entry.port === port && answersLoopbackHost(entry.bindAddress, host),
    );
    if (matching.length === 0) return { status: "not-found" };

    // Refuse immediately if any matching listener belongs to another user or
    // if multiple distinct processes share the port on this loopback host.
    if (matching.some((entry) => entry.uid !== currentUid)) {
      return { status: "prohibited" };
    }
    const distinctPids = [...new Set(matching.map((entry) => entry.pid))];
    if (distinctPids.length !== 1 || distinctPids[0] === undefined) {
      return { status: "prohibited" };
    }
    const targetPid = distinctPids[0];

    const inspected = await inspectProcess(targetPid, inspectOptions);
    if (inspected.status !== "inspected") return inspected;

    const resolvedHost: "127.0.0.1" | "::1" =
      host === "::1"
        ? "::1"
        : host === "127.0.0.1"
          ? "127.0.0.1"
          : matching.some((entry) => answersOn(entry.bindAddress, "127.0.0.1"))
            ? "127.0.0.1"
            : "::1";

    return {
      ...inspected,
      port,
      resolvedHost,
      listeners: matching,
    };
  };

  return { inspectProcess, inspectLoopbackPort };
}

function answersLoopbackHost(bindAddress: string, host: LoopbackAttachHost): boolean {
  if (host === "127.0.0.1") return answersOn(bindAddress, "127.0.0.1");
  if (host === "::1") return answersOn(bindAddress, "::1");
  return answersOn(bindAddress, "127.0.0.1") || answersOn(bindAddress, "::1");
}

async function inspectLinuxProcess(
  pid: number,
  readFileText: (path: string, encoding: BufferEncoding) => Promise<string>,
  readLinkPath: (path: string) => Promise<string>,
  probeProcess: (pid: number) => "exists" | "eperm" | "absent",
): Promise<
  | { readonly status: "observed"; readonly process: ObservedDebugAttachProcess }
  | { readonly status: "not-found" }
  | { readonly status: "prohibited" }
  | { readonly status: "unavailable" }
> {
  let statusText: string;
  try {
    statusText = await readFileText(`/proc/${pid}/status`, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ESRCH") {
      const probe = probeProcess(pid);
      return probe === "eperm" ? { status: "prohibited" } : { status: "not-found" };
    }
    if (code === "EACCES" || code === "EPERM") return { status: "prohibited" };
    return { status: "unavailable" };
  }
  const parsedStatus = parseLinuxProcStatus(statusText);
  if (parsedStatus === undefined) return { status: "unavailable" };

  const [executablePath, cwd, cmdlineRaw] = await Promise.all([
    readLinkPath(`/proc/${pid}/exe`).catch(() => undefined),
    readLinkPath(`/proc/${pid}/cwd`).catch(() => undefined),
    readFileText(`/proc/${pid}/cmdline`, "utf8").catch(() => undefined),
  ]);
  const commandLine =
    cmdlineRaw === undefined
      ? undefined
      : cmdlineRaw.split("\0").filter((entry) => entry.length > 0);

  return {
    status: "observed",
    process: {
      pid,
      parentPid: parsedStatus.parentPid,
      uid: parsedStatus.effectiveUid,
      realUid: parsedStatus.realUid,
      executablePath:
        executablePath !== undefined && !executablePath.endsWith(" (deleted)")
          ? executablePath
          : undefined,
      commandLine: commandLine !== undefined && commandLine.length > 0 ? commandLine : undefined,
      cwd,
    },
  };
}

async function inspectDarwinProcess(
  pid: number,
  execute: AttachCommandExecutor,
  probeProcess: (pid: number) => "exists" | "eperm" | "absent",
): Promise<
  | { readonly status: "observed"; readonly process: ObservedDebugAttachProcess }
  | { readonly status: "not-found" }
  | { readonly status: "prohibited" }
  | { readonly status: "unavailable" }
> {
  let psMeta: string;
  try {
    psMeta = await execute("ps", ["-o", "pid=,ppid=,uid=,ruid=", "-p", String(pid)]);
  } catch (error) {
    if (exitCodeOf(error) === 1) {
      const probe = probeProcess(pid);
      return probe === "eperm" ? { status: "prohibited" } : { status: "not-found" };
    }
    return { status: "unavailable" };
  }
  const meta = parsePsProcessMeta(psMeta, pid);
  if (meta === undefined) {
    const probe = probeProcess(pid);
    return probe === "eperm" ? { status: "prohibited" } : { status: "not-found" };
  }

  const [argsRaw, commRaw, lsofPaths] = await Promise.all([
    execute("ps", ["-ww", "-o", "args=", "-p", String(pid)]).catch(() => undefined),
    execute("ps", ["-o", "comm=", "-p", String(pid)]).catch(() => undefined),
    execute("lsof", ["-nP", "-a", "-p", String(pid), "-d", "cwd,txt", "-Ffn"]).catch(
      () => undefined,
    ),
  ]);

  const parsedPaths = lsofPaths === undefined ? undefined : parseLsofCwdAndExecutable(lsofPaths);
  const comm = commRaw?.trim();
  const executablePath =
    parsedPaths?.executablePath ?? (comm !== undefined && comm.startsWith("/") ? comm : undefined);
  const rawCommandLine = argsRaw?.trim();
  const commandLine =
    rawCommandLine !== undefined && rawCommandLine.length > 0
      ? rawCommandLine.split(/\s+/).filter((token) => token.length > 0)
      : undefined;

  return {
    status: "observed",
    process: {
      pid,
      parentPid: meta.parentPid,
      uid: meta.uid,
      realUid: meta.realUid,
      executablePath,
      commandLine,
      ...(rawCommandLine === undefined || rawCommandLine.length === 0 ? {} : { rawCommandLine }),
      cwd: parsedPaths?.cwd,
    },
  };
}

async function readPortListeners(input: {
  readonly platform: NodeJS.Platform;
  readonly port: number;
  readonly host: LoopbackAttachHost;
  readonly currentUid: number;
  readonly execute: AttachCommandExecutor;
  readonly readFile: (path: string, encoding: BufferEncoding) => Promise<string>;
  readonly readlink: (path: string) => Promise<string>;
  readonly readdir: (path: string) => Promise<ReadonlyArray<string>>;
}): Promise<
  | { readonly status: "observed"; readonly listeners: ReadonlyArray<ObservedDebugAttachListener> }
  | { readonly status: "not-found" }
  | { readonly status: "prohibited" }
  | { readonly status: "unavailable" }
> {
  try {
    const output = await input.execute("lsof", [
      "-nP",
      "+c",
      "0",
      `-iTCP:${String(input.port)}`,
      "-sTCP:LISTEN",
      "-FpcnLu",
    ]);
    return { status: "observed", listeners: parseLsofAttachListeners(output) };
  } catch (error) {
    if (lsofFoundNothing(error)) {
      return { status: "not-found" };
    }
    // Minimal Linux containers may omit `lsof`; fall back to `/proc/net/tcp*`.
    if (input.platform === "linux" && isMissingBinaryError(error)) {
      return readLinuxProcPortListeners(
        input.port,
        input.host,
        input.currentUid,
        input.readFile,
        input.readlink,
        input.readdir,
      );
    }
    return { status: "unavailable" };
  }
}

async function readLinuxProcPortListeners(
  port: number,
  host: LoopbackAttachHost,
  currentUid: number,
  readFileText: (path: string, encoding: BufferEncoding) => Promise<string>,
  readLinkPath: (path: string) => Promise<string>,
  readDirNames: (path: string) => Promise<ReadonlyArray<string>>,
): Promise<
  | { readonly status: "observed"; readonly listeners: ReadonlyArray<ObservedDebugAttachListener> }
  | { readonly status: "not-found" }
  | { readonly status: "prohibited" }
  | { readonly status: "unavailable" }
> {
  const [tcp4, tcp6] = await Promise.all([
    readFileText("/proc/net/tcp", "utf8").catch(() => undefined),
    readFileText("/proc/net/tcp6", "utf8").catch(() => undefined),
  ]);
  if (tcp4 === undefined && tcp6 === undefined) return { status: "unavailable" };

  const sockets = [
    ...(tcp4 === undefined ? [] : parseLinuxProcNetTcp(tcp4, false, port)),
    ...(tcp6 === undefined ? [] : parseLinuxProcNetTcp(tcp6, true, port)),
  ].filter((socket) => answersLoopbackHost(socket.bindAddress, host));
  if (sockets.length === 0) return { status: "not-found" };
  if (sockets.some((socket) => socket.uid !== currentUid)) return { status: "prohibited" };

  const inodeMap = new Map<string, { readonly bindAddress: string; readonly uid: number }>();
  for (const socket of sockets) {
    inodeMap.set(socket.inode, { bindAddress: socket.bindAddress, uid: socket.uid });
  }

  const procEntries = await readDirNames("/proc").catch(() => undefined);
  if (procEntries === undefined) return { status: "unavailable" };

  const listeners: ObservedDebugAttachListener[] = [];
  for (const name of procEntries) {
    if (!/^[1-9]\d*$/.test(name)) continue;
    const pid = Number(name);
    const fds = await readDirNames(`/proc/${name}/fd`).catch(() => undefined);
    if (fds === undefined) continue;
    for (const fd of fds) {
      const target = await readLinkPath(`/proc/${name}/fd/${fd}`).catch(() => undefined);
      if (target === undefined) continue;
      const match = /^socket:\[(\d+)\]$/.exec(target);
      const inode = match?.[1];
      if (inode === undefined) continue;
      const matched = inodeMap.get(inode);
      if (matched === undefined) continue;
      listeners.push({
        pid,
        uid: matched.uid,
        port,
        bindAddress: matched.bindAddress,
      });
    }
  }
  return { status: "observed", listeners };
}

/** Parse `/proc/net/tcp` or `/proc/net/tcp6` LISTEN (`0A`) rows matching `port`. */
export function parseLinuxProcNetTcp(
  output: string,
  ipv6: boolean,
  port: number,
): ReadonlyArray<{ readonly bindAddress: string; readonly uid: number; readonly inode: string }> {
  const results: Array<{
    readonly bindAddress: string;
    readonly uid: number;
    readonly inode: string;
  }> = [];
  for (const rawLine of output.split("\n").slice(1)) {
    const fields = rawLine.trim().split(/\s+/);
    const localAddress = fields[1];
    const state = fields[3];
    const uidField = fields[7];
    const inode = fields[9];
    if (
      localAddress === undefined ||
      state !== "0A" ||
      uidField === undefined ||
      inode === undefined
    ) {
      continue;
    }
    const separator = localAddress.indexOf(":");
    if (separator < 0) continue;
    const parsedPort = Number.parseInt(localAddress.slice(separator + 1), 16);
    if (parsedPort !== port) continue;
    const hexIp = localAddress.slice(0, separator);
    const bindAddress = ipv6 ? decodeProcIpv6(hexIp) : decodeProcIpv4(hexIp);
    const uid = toNonNegativeInteger(uidField);
    if (bindAddress === undefined || uid === undefined) continue;
    results.push({ bindAddress, uid, inode });
  }
  return results;
}

function decodeProcIpv4(hex: string): string | undefined {
  if (!/^[0-9a-fA-F]{8}$/.test(hex)) return undefined;
  const bytes = [
    Number.parseInt(hex.slice(6, 8), 16),
    Number.parseInt(hex.slice(4, 6), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(0, 2), 16),
  ];
  return bytes.join(".");
}

function decodeProcIpv6(hex: string): string | undefined {
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) return undefined;
  const lower = hex.toLowerCase();
  if (lower === "00000000000000000000000000000000") return "::";
  if (
    lower === "00000000000000000000000001000000" ||
    lower === "00000000000000000000000000000001"
  ) {
    return "::1";
  }
  if (lower.startsWith("0000000000000000ffff0000")) {
    const v4 = decodeProcIpv4(lower.slice(24));
    return v4 === undefined ? undefined : `::ffff:${v4}`;
  }
  return lower;
}

export function parseLinuxProcStatus(output: string):
  | {
      readonly parentPid: number;
      readonly realUid: number;
      readonly effectiveUid: number;
    }
  | undefined {
  let parentPid: number | undefined;
  let realUid: number | undefined;
  let effectiveUid: number | undefined;
  for (const rawLine of output.split("\n")) {
    if (rawLine.startsWith("PPid:")) {
      parentPid = toNonNegativeInteger(rawLine.slice(5));
    } else if (rawLine.startsWith("Uid:")) {
      const parts = rawLine.slice(4).trim().split(/\s+/);
      realUid = parts[0] === undefined ? undefined : toNonNegativeInteger(parts[0]);
      effectiveUid = parts[1] === undefined ? undefined : toNonNegativeInteger(parts[1]);
    }
  }
  if (parentPid === undefined || realUid === undefined || effectiveUid === undefined) {
    return undefined;
  }
  return { parentPid, realUid, effectiveUid };
}

export function parsePsProcessMeta(
  output: string,
  expectedPid: number,
): { readonly parentPid: number; readonly uid: number; readonly realUid: number } | undefined {
  for (const rawLine of output.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$/.exec(rawLine);
    if (match === null) continue;
    const pid = toPositiveInteger(match[1] ?? "");
    const parentPid = toNonNegativeInteger(match[2] ?? "");
    const uid = toNonNegativeInteger(match[3] ?? "");
    const realUid = toNonNegativeInteger(match[4] ?? "");
    if (
      pid === expectedPid &&
      parentPid !== undefined &&
      uid !== undefined &&
      realUid !== undefined
    ) {
      return { parentPid, uid, realUid };
    }
  }
  return undefined;
}

export function parsePidParentTable(output: string): ReadonlyMap<number, number> {
  const table = new Map<number, number>();
  for (const rawLine of output.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(rawLine);
    if (match === null) continue;
    const pid = toPositiveInteger(match[1] ?? "");
    const parentPid = toNonNegativeInteger(match[2] ?? "");
    if (pid === undefined || parentPid === undefined) continue;
    table.set(pid, parentPid);
  }
  return table;
}

export function parseLsofCwdAndExecutable(output: string): {
  readonly cwd: string | undefined;
  readonly executablePath: string | undefined;
} {
  let descriptor: string | undefined;
  let cwd: string | undefined;
  let executablePath: string | undefined;
  for (const rawLine of output.split("\n")) {
    const line = rawLine.trimEnd();
    if (line.length === 0) continue;
    const tag = line[0];
    const value = line.slice(1);
    if (tag === "f") {
      descriptor = value;
      continue;
    }
    if (tag !== "n" || !value.startsWith("/")) continue;
    if (descriptor === "cwd" && cwd === undefined) {
      cwd = value;
    } else if (descriptor === "txt" && executablePath === undefined) {
      // The first `txt` mapping on macOS/Linux is the process's own executable
      // before shared libraries or the dynamic linker.
      executablePath = value;
    }
  }
  return { cwd, executablePath };
}

export function parseLsofAttachListeners(
  output: string,
): ReadonlyArray<ObservedDebugAttachListener> {
  const listeners: ObservedDebugAttachListener[] = [];
  let pid: number | undefined;
  let uid: number | undefined;
  for (const rawLine of output.split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    const tag = line[0];
    const value = line.slice(1);
    if (tag === "p") {
      pid = toPositiveInteger(value);
      uid = undefined;
      continue;
    }
    if (tag === "u") {
      uid = toNonNegativeInteger(value);
      continue;
    }
    if (tag !== "n") continue;
    const address = parseListenAddress(value);
    if (pid === undefined || address === undefined) continue;
    listeners.push({
      pid,
      uid,
      port: address.port,
      bindAddress: address.host,
    });
  }
  return listeners;
}

function defaultProbeProcess(pid: number): "exists" | "eperm" | "absent" {
  try {
    process.kill(pid, 0);
    return "exists";
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EPERM") return "eperm";
    return "absent";
  }
}

async function defaultExecute(command: string, args: ReadonlyArray<string>): Promise<string> {
  const { stdout } = await execFileAsync(command, [...args], {
    timeout: COMMAND_TIMEOUT_MS,
    maxBuffer: COMMAND_MAX_BUFFER,
  });
  return stdout;
}

function exitCodeOf(error: unknown): unknown {
  return typeof error === "object" && error !== null && "code" in error
    ? (error as { readonly code?: unknown }).code
    : undefined;
}

function lsofFoundNothing(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, stdout } = error as { readonly code?: unknown; readonly stdout?: unknown };
  return code === 1 && (stdout === undefined || stdout === "");
}

function isMissingBinaryError(error: unknown): boolean {
  return exitCodeOf(error) === "ENOENT";
}

function toPositiveInteger(value: string): number | undefined {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function toNonNegativeInteger(value: string): number | undefined {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
}
