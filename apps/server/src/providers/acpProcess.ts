import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { githubLaunchEnvironment } from "../github/ghProfileEnvironment";
import { personProtectsPath } from "../process/secretGuard";
import { trackSandboxChild } from "../process/sandboxRuntimePolicy";
import type { SandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import { spawn, type ChildProcess } from "node:child_process";
import { stopWindowsProcessTree } from "../process/windowsProcessTree";
import { nothingLeftToSignal } from "../process/processGroupRunningMember";
import {
  accessSync,
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type {
  AcpAgentGoogleCloud,
  ProviderExecutionPolicy,
  ProviderFailure,
  ProviderNativeSetup,
} from "@octant/contracts";
import { Effect, Schema, type Scope } from "effect";
import { supportsIsolatedAcpSignIn, type IsolatedAcpSignInKind } from "@octant/domain";
import {
  GROK_ACCOUNT_VARIABLE_PATTERN,
  HOST_PASSTHROUGH_VARIABLES,
  PROTOCOL_STREAM_GUARDS,
  accountAcpProfile,
  acpLoadsAllOwnSetup,
  acpReleaseClaim,
  acpSubagentsRun,
  releaseAtLeast,
  type AcpProviderProfile,
  type AcpSessionMode,
} from "./acpProfiles";
import { awsProfileReadPaths, providerHostEnvironment } from "./providerHostEnvironment";
import {
  guardsForOwnChannels,
  launchOwnChannels,
  strictLetThroughNames,
} from "./providerOwnChannels";
import type { ProviderOwnChannels } from "@octant/provider-sdk";
import { AcpFailure, makeAcpClient, type AcpClient, type AcpInitializeResult } from "./acpProtocol";
import type { ProviderProcessStartedListener } from "./providerRuntimeRegistry";
import {
  interpreterInstallTrees,
  prepareConfinedVersionProbe,
} from "../process/confinedVersionProbe";
import {
  resolveWindowsProviderProgram,
  windowsUnconfinedLaunch,
} from "../process/windowsProviderProgram";
import {
  WINDOWS_SANDBOX_MISSING_REASON,
  providerHoldsLevelWithoutSandbox,
  windowsProviderLaunch,
  type WindowsProviderLaunch,
} from "@octant/domain/guardrail-policy";
import {
  escapeSeatbeltPath,
  makeProcessConfinementLive,
  ProcessConfinementError,
  seatbeltAllowLiteralReadRule,
  seatbeltDenyRule,
  seatbeltExecRule,
  type ProcessConfinementPort,
} from "../process/seatbeltProfile";
import {
  materializeOsNetworkEgress,
  resolveProviderRuntimeEgressPolicy,
  resolveProbeEgressPolicy,
} from "../process/threadEgressPolicy";
import type { AcpClientCapabilities } from "./acpProtocol";
import { makeBoundedProviderStderr } from "./providerProcessDiagnostic";
import {
  acquireProviderRuntimeNetwork,
  type ProviderRuntimeNetworkPort,
  type ProviderRuntimeProxiedNetwork,
  acquireProviderServerAccess,
  serverAccessSeatbeltRules,
  withServerAccess,
  type ProviderServerAccess,
  type ProviderServerAccessPort,
} from "../network/providerRuntimeNetwork";

export type { AcpSessionMode } from "./acpProfiles";

/** See {@link AcpProviderProfile} `process.readsSystemKeychain`. */
const SYSTEM_KEYCHAIN_PATH = "/Library/Keychains/System.keychain";

const GROK_UNIFIED_DAEMON_FLOOR = "2.0.0";
const GROK_RUNTIME_HASH_PATTERN = /^[0-9a-f]{16,128}$/u;
const GROK_RUNTIME_UNPACK_TIMEOUT_MS = 5_000;
const unpackedGrokRuntimes = new Map<string, ReadonlyArray<string>>();

interface VerifiedGrokRuntimeNode {
  readonly path: string;
  readonly mtimeMs: number;
}

/**
 * Resolves `target` through its longest existing canonical ancestor so a
 * not-yet-created isolated profile home under a symlinked parent (such as
 * `/tmp` -> `/private/tmp` on macOS) still produces exact canonical paths.
 */
function canonicalizePathWithAncestors(target: string): string {
  const absolute = resolve(target);
  const trailing: string[] = [];
  let current = absolute;
  for (;;) {
    try {
      const canonical = realpathSync(current);
      return trailing.length === 0 ? canonical : join(canonical, ...trailing.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) return absolute;
      trailing.push(basename(current));
      current = parent;
    }
  }
}

/**
 * Enumerates verified, non-symlink bundled Node executables unpacked under
 * `<GROK_HOME>/runtime/<hex>/node/bin/node`. Any symlink along the path,
 * non-hex directory, or non-regular file is ignored so mutable profile state
 * cannot redirect execution outside the immutable runtime tree.
 */
function discoverVerifiedGrokRuntimeNodes(
  profileHome: string,
): ReadonlyArray<VerifiedGrokRuntimeNode> {
  const canonicalHome = canonicalizePathWithAncestors(profileHome);
  const runtimeRoot = join(canonicalHome, "runtime");
  try {
    const rootStat = lstatSync(runtimeRoot);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return [];
    if (realpathSync(runtimeRoot) !== runtimeRoot) return [];
  } catch {
    return [];
  }
  let entries: ReadonlyArray<string>;
  try {
    entries = readdirSync(runtimeRoot);
  } catch {
    return [];
  }
  const verified: VerifiedGrokRuntimeNode[] = [];
  for (const entry of entries) {
    if (!GROK_RUNTIME_HASH_PATTERN.test(entry)) continue;
    const hashDir = join(runtimeRoot, entry);
    const nodeDir = join(hashDir, "node");
    const binDir = join(nodeDir, "bin");
    const nodeBinary = join(binDir, "node");
    try {
      const hashStat = lstatSync(hashDir);
      if (hashStat.isSymbolicLink() || !hashStat.isDirectory()) continue;
      const nodeDirStat = lstatSync(nodeDir);
      if (nodeDirStat.isSymbolicLink() || !nodeDirStat.isDirectory()) continue;
      const binDirStat = lstatSync(binDir);
      if (binDirStat.isSymbolicLink() || !binDirStat.isDirectory()) continue;
      const binaryStat = lstatSync(nodeBinary);
      if (binaryStat.isSymbolicLink() || !binaryStat.isFile()) continue;
      accessSync(nodeBinary, constants.X_OK);
      if (realpathSync(nodeBinary) !== nodeBinary) continue;
      verified.push({
        path: nodeBinary,
        mtimeMs: Math.max(hashStat.mtimeMs, binaryStat.mtimeMs),
      });
    } catch {
      continue;
    }
  }
  verified.sort((left, right) => left.path.localeCompare(right.path));
  return verified;
}

/**
 * Lists pre-existing peer daemon (`agent-host/daemon-*.sock*`) and leader
 * (`leader*.sock*`) sockets in `profileHome` so a confined launch cannot
 * connect to another Grok process's control socket.
 */
function discoverExistingGrokSockets(profileHome: string): ReadonlyArray<string> {
  const canonicalHome = canonicalizePathWithAncestors(profileHome);
  const sockets: string[] = [];
  const collect = (directory: string, predicate: (name: string) => boolean) => {
    try {
      for (const entry of readdirSync(directory)) {
        if (!predicate(entry)) continue;
        sockets.push(join(directory, entry));
      }
    } catch {
      // Directory absent or unreadable; no peer socket exists there yet.
    }
  };
  collect(
    join(canonicalHome, "agent-host"),
    (name) => name.startsWith("daemon-") && (name.endsWith(".sock") || name.endsWith(".sock.ho")),
  );
  collect(
    canonicalHome,
    (name) =>
      name.startsWith("leader") && (name.endsWith(".sock") || name.endsWith(".sock.daemon")),
  );
  sockets.sort();
  return sockets;
}

/**
 * Collects the directory of every symlink hop from `executable` to its real
 * target so Seatbelt can traverse multi-hop installs (such as
 * `~/.local/bin/grok` -> `~/.grok/bin/grok` -> `~/.grok/downloads/...`)
 * without granting read access to unrelated sibling files in `~/.grok`.
 */
function symlinkChainDirectories(executable: string): ReadonlyArray<string> {
  const dirs = new Set<string>();
  const addDir = (target: string) => {
    const dir = dirname(target);
    dirs.add(dir);
    try {
      dirs.add(realpathSync(dir));
    } catch {
      // Keep raw directory when canonicalization fails.
    }
  };
  let current = resolve(executable);
  const seen = new Set<string>();
  for (let hop = 0; hop < 32; hop += 1) {
    addDir(current);
    if (seen.has(current)) break;
    seen.add(current);
    let target: string;
    try {
      target = readlinkSync(current);
    } catch {
      break;
    }
    current = isAbsolute(target) ? resolve(target) : resolve(dirname(current), target);
  }
  try {
    addDir(realpathSync(executable));
  } catch {
    // Keep already-collected hop directories.
  }
  return [...dirs];
}

/**
 * See {@link AcpProviderProfile} `process.spawnsBundledNodeDaemon`. Measured
 * live on macOS with Grok Build 2.0.31: `grok agent --no-leader stdio` and
 * `grok usage --json` launch their bundled `<GROK_HOME>/runtime/<sha256>/node/bin/node`
 * service through `/bin/sh` (which macOS dispatches to `/bin/bash` or `/bin/dash`)
 * and communicate over a per-process Unix socket under `<GROK_HOME>/agent-host/`.
 *
 * Security boundaries preserved:
 * - `<GROK_HOME>/runtime`, `<GROK_HOME>/bin`, and `<GROK_HOME>/downloads` are
 *   denied `file-write*` after the `<GROK_HOME>` write grant so a confined
 *   launch cannot plant binaries or poison `~/.grok`.
 * - `<GROK_HOME>`, `<GROK_HOME>/agent-host`, and any isolated `managedHome`
 *   are denied `file-write-unlink` so directory renames cannot bypass the
 *   literal socket or subtree denials.
 * - Execution in read-only/probe launches (`allowDaemonExec`) grants exact
 *   canonical literal paths only (never a wildcard regex over mutable dirs).
 * - Pre-existing peer `daemon-*.sock*` and `leader*.sock*` sockets are denied
 *   read, write, and network access.
 * - Under proxied network egress, Unix sockets open strictly under
 *   `<GROK_HOME>/agent-host` (preceding the peer socket denials).
 */
function bundledNodeDaemonSeatbeltRules(
  profileHome: string,
  options: {
    readonly allowDaemonExec: boolean;
    readonly proxiedNetwork: boolean;
    readonly isolatedManagedHome?: string;
  },
): ReadonlyArray<string> {
  const canonicalHome = canonicalizePathWithAncestors(profileHome);
  const rawHome = resolve(profileHome);
  const agentHostDir = escapeSeatbeltPath(join(canonicalHome, "agent-host"));
  const rules: string[] = [];
  if (options.allowDaemonExec) {
    rules.push(
      seatbeltExecRule("/bin/sh"),
      seatbeltExecRule("/bin/bash"),
      seatbeltExecRule("/bin/dash"),
      ...discoverVerifiedGrokRuntimeNodes(canonicalHome).map((node) => seatbeltExecRule(node.path)),
    );
  }
  // Lock executable/distribution trees read-only after the `<GROK_HOME>` write
  // grant so a confined launch cannot plant binaries or poison `~/.grok`.
  for (const subdir of ["runtime", "bin", "downloads"] as const) {
    for (const dir of new Set([join(canonicalHome, subdir), join(rawHome, subdir)])) {
      rules.push(seatbeltDenyRule("file-write*", dir));
    }
  }
  // Prevent renaming `<GROK_HOME>`, `<GROK_HOME>/agent-host`, or an isolated
  // account's managed home to walk around the socket or subtree locks below
  // while still allowing new files inside.
  const pinnedDirs = [
    join(canonicalHome, "agent-host"),
    join(rawHome, "agent-host"),
    canonicalHome,
    rawHome,
    ...(options.isolatedManagedHome === undefined
      ? []
      : [
          canonicalizePathWithAncestors(options.isolatedManagedHome),
          resolve(options.isolatedManagedHome),
        ]),
  ];
  for (const dir of new Set(pinnedDirs)) {
    rules.push(`(deny file-write-unlink (literal "${escapeSeatbeltPath(dir)}"))`);
  }
  if (options.proxiedNetwork) {
    rules.push(
      `(allow network-bind (local unix-socket (subpath "${agentHostDir}")))`,
      `(allow network-inbound (local unix-socket (subpath "${agentHostDir}")))`,
      `(allow network-outbound (remote unix-socket (subpath "${agentHostDir}")))`,
    );
  }
  for (const socketPath of discoverExistingGrokSockets(canonicalHome)) {
    const escaped = escapeSeatbeltPath(socketPath);
    rules.push(
      `(deny network* (literal "${escaped}"))`,
      `(deny file-read* (literal "${escaped}"))`,
      `(deny file-write* (literal "${escaped}"))`,
    );
  }
  return rules;
}

function needsGrokRuntimePreUnpack(
  binaryMtimeMs: number,
  verified: ReadonlyArray<VerifiedGrokRuntimeNode>,
): boolean {
  if (verified.length === 0) return true;
  const newestRuntime = Math.max(...verified.map((node) => node.mtimeMs));
  return binaryMtimeMs > newestRuntime;
}

function parseGrokUnpackInitializeResponse(rawLine: string): "result" | "error" | undefined {
  const line = rawLine.trim();
  if (line.length === 0) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  if (!("id" in parsed) || parsed.id !== 1) return undefined;
  if ("error" in parsed && parsed.error !== undefined) return "error";
  if ("result" in parsed && parsed.result !== undefined) return "result";
  return undefined;
}

/**
 * Ensures Grok Build 2.0+'s embedded Node runtime is unpacked under
 * `<GROK_HOME>/runtime/<sha256>/` before the confined session locks `runtime/`
 * read-only. Runs the installed binary inside an offline, fork-free, exec-free
 * Seatbelt sandbox sending only `initialize` so the runtime archive unpacks
 * without ever spawning `/bin/sh`, `node`, or contacting the network. Reports
 * launch/sandbox errors instead of silently locking an empty runtime folder.
 */
export function ensureGrokRuntimeUnpacked(input: {
  readonly binaryPath: string;
  readonly profileHome: string;
  readonly sandboxPath?: string;
  readonly inheritedEnvironment: NodeJS.ProcessEnv;
  readonly createProfileHome: boolean;
  readonly timeoutMs?: number;
}): Effect.Effect<void, ProviderFailure> {
  return Effect.tryPromise({
    try: async () => {
      const canonicalHome = canonicalizePathWithAncestors(input.profileHome);
      if (input.createProfileHome) {
        mkdirSync(canonicalHome, { recursive: true, mode: 0o700 });
      }
      if (!existsSync(canonicalHome)) return;
      const verifiedBefore = discoverVerifiedGrokRuntimeNodes(canonicalHome);
      const realBinary = realpathSync(input.binaryPath);
      const binaryStat = statSync(realBinary);
      const cacheKey = `${realBinary}:${String(binaryStat.mtimeMs)}:${String(binaryStat.size)}:${canonicalHome}`;
      const cachedPaths = unpackedGrokRuntimes.get(cacheKey);
      if (cachedPaths !== undefined) {
        const verifiedPaths = new Set(verifiedBefore.map((node) => node.path));
        if (cachedPaths.length > 0 && cachedPaths.every((path) => verifiedPaths.has(path))) {
          return;
        }
        unpackedGrokRuntimes.delete(cacheKey);
      } else if (!needsGrokRuntimePreUnpack(binaryStat.mtimeMs, verifiedBefore)) {
        return;
      }

      const binaryChainDirs = symlinkChainDirectories(input.binaryPath);
      const scratch = realpathSync(mkdtempSync(join(tmpdir(), "octant-grok-unpack-")));
      try {
        const confinement = makeProcessConfinementLive({
          platform: "darwin",
          ...(input.sandboxPath === undefined ? {} : { sandboxPath: input.sandboxPath }),
        });
        const launch = confinement.prepare({
          executable: input.binaryPath,
          args: ["agent", "--no-leader", "stdio"],
          boundRoot: scratch,
          temporaryDirectory: scratch,
          networkEgress: "none",
          writeBoundRoot: false,
          allowProcessExec: false,
          allowProcessFork: false,
          allowFileReadStar: true,
          additionalWriteRoots: [canonicalHome],
          ownAccountPaths: [canonicalHome],
          readRoots: [scratch, canonicalHome, ...binaryChainDirs],
          privateHomeAllowPaths: [scratch, canonicalHome, ...binaryChainDirs],
        });
        const outcome = await new Promise<{
          readonly answeredInitialize: boolean;
          readonly spawnError: boolean;
        }>((resolveUnpack) => {
          const child = spawn(launch.command, [...launch.args], {
            cwd: scratch,
            detached: true,
            stdio: ["pipe", "pipe", "pipe"],
            env: {
              HOME: dirname(canonicalHome),
              PATH: input.inheritedEnvironment.PATH ?? "/usr/bin:/bin",
              TMPDIR: scratch,
              GROK_HOME: canonicalHome,
              GROK_DISABLE_AUTOUPDATER: "1",
              GROK_TELEMETRY_ENABLED: "0",
              GROK_FEEDBACK_ENABLED: "0",
              GROK_DISABLE_EXPERIMENTS: "1",
              GROK_CAMPAIGNS: "0",
              GROK_SHARED_DAEMON: "0",
              NO_COLOR: "1",
            },
          });
          child.stderr?.resume();
          const terminator = makeTerminator("Grok Build", child, 500);
          let settled = false;
          let answeredInitialize = false;
          let spawnError = false;
          let buffer = "";
          const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            void terminator().finally(() => resolveUnpack({ answeredInitialize, spawnError }));
          };
          const timer = setTimeout(finish, input.timeoutMs ?? GROK_RUNTIME_UNPACK_TIMEOUT_MS);
          timer.unref?.();
          const handleLine = (rawLine: string) => {
            const response = parseGrokUnpackInitializeResponse(rawLine);
            if (response === "result") {
              answeredInitialize = true;
              finish();
            } else if (response === "error") {
              finish();
            }
          };
          child.stdout?.on("data", (chunk: Buffer) => {
            buffer += chunk.toString("utf8");
            for (;;) {
              const newline = buffer.indexOf("\n");
              if (newline === -1) break;
              const line = buffer.slice(0, newline);
              buffer = buffer.slice(newline + 1);
              handleLine(line);
              if (settled) break;
            }
          });
          child.once("error", () => {
            spawnError = true;
            finish();
          });
          child.once("close", () => {
            if (!settled && buffer.length > 0) {
              handleLine(buffer);
            }
            finish();
          });
          try {
            child.stdin?.write(
              `${JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "initialize",
                params: { protocolVersion: 1, clientCapabilities: {} },
              })}\n`,
            );
            child.stdin?.end();
          } catch {
            finish();
          }
        });
        if (outcome.spawnError || !outcome.answeredInitialize) {
          throw new Error("Grok Build runtime unpack failed before completing initialize.");
        }
        const unpackedNodes = discoverVerifiedGrokRuntimeNodes(canonicalHome);
        if (unpackedNodes.length === 0) {
          throw new Error(
            "Grok Build runtime unpack finished without producing a verified Node runtime.",
          );
        }
        const unpackedPaths = unpackedNodes.map((node) => node.path);
        unpackedGrokRuntimes.set(cacheKey, unpackedPaths);
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    },
    catch: (error) =>
      error instanceof ProcessConfinementError
        ? failure(error.reason, error.message)
        : failure("unavailable", "Grok Build runtime could not be unpacked for this account."),
  });
}

/**
 * See {@link AcpProviderProfile} `process.readsLoginKeychain`. The same grant
 * Claude Code's runtime measured as the least that reads a keychain sign-in
 * (exec of `security`, the two security-server lookups, and the one file);
 * caller rules follow the secret-file denials, so a path the person protects
 * in Settings still wins, and nothing grants a write.
 */
function loginKeychainSeatbeltRules(): ReadonlyArray<string> {
  return [
    seatbeltExecRule("/usr/bin/security"),
    '(allow mach-lookup (global-name "com.apple.SecurityServer"))',
    '(allow mach-lookup (global-name "com.apple.securityd.xpc"))',
    seatbeltAllowLiteralReadRule(loginKeychainPath()),
  ];
}

function loginKeychainPath(): string {
  let home = homedir();
  try {
    home = realpathSync(home);
  } catch {
    // A home that cannot be resolved names no file the profile could open.
  }
  return join(home, "Library", "Keychains", "login.keychain-db");
}

export interface AcpLaunchSpec {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly environment: NodeJS.ProcessEnv;
}

export interface AcpConfinementInput {
  readonly profile: AcpProviderProfile;
  readonly binaryPath: string;
  readonly root: string;
  /** The Project's extra folders, granted what `root` is granted. */
  readonly extraFolders?: ReadonlyArray<string>;
  /**
   * Folders the agent reads at every level and never writes: the thread's
   * attachments folder, under the host's data directory.
   */
  readonly readOnlyFolders?: ReadonlyArray<string>;
  readonly managedHome: string;
  readonly mode: AcpSessionMode;
  readonly executionPolicy: ProviderExecutionPolicy;
  /**
   * A Full access thread that keeps the sandbox: the agent's own mode and
   * managed files stay Full access's, but the launch takes the wall,
   * protected-file denials, network and server access Accept edits has.
   * Absent, Full access launches unwrapped.
   */
  readonly fullAccessSandbox?: boolean;
  readonly sandboxPolicy?: SandboxPolicySelection;
  /** Whether the launch is Strict; absent is Strict. */
  readonly strict?: boolean;
  /**
   * The provider's own channels this launch opens, already resolved against
   * Strict; absent opens none. Read for a profile whose telemetry switch is a
   * command-line argument.
   */
  readonly ownChannels?: ProviderOwnChannels;
  /**
   * The release the launch read from the binary, for a profile whose
   * command-line switch only some releases accept.
   */
  readonly version?: string;
  /** Standalone Settings operations, including sign-in, use the probe's
   * confinement and provider network access without a thread. */
  readonly purpose?: "probe" | "session";
  readonly environment: NodeJS.ProcessEnv;
  /** Exact loopback ports owned by app-managed ACP tool bridges for this process. */
  readonly loopbackPorts?: ReadonlyArray<number>;
  /**
   * The launch's own egress proxy. Present, the runtime's OS rules reach
   * only that listener (and the bridge ports above); absent, a runtime below
   * Full access keeps open network, as on a host that does not route
   * runtimes through the proxy.
   */
  readonly network?: ProviderRuntimeProxiedNetwork;
  /** The folder through which the agent's own `ssh` reaches the Project's registered servers. */
  readonly servers?: ProviderServerAccess;
  /** The person's own setup this session carries; absent keeps every deny. */
  readonly nativeSetup?: ProviderNativeSetup;
  /**
   * The launch signs in with a credential Octant passes itself (an API key or
   * a Cloud project), so a profile's missing data directory is created rather
   * than refused as a missing personal sign-in.
   */
  readonly octantSignIn?: boolean;
  /**
   * The launch signs in to Agent Platform with the host's Application Default
   * Credentials. A sandboxed launch outside Strict, and a readiness check,
   * may then read that one file (maintainer decision, 2026-11-22); Strict and
   * a sandbox the thread keeps refuse the launch by name.
   */
  readonly agentPlatformSignIn?: boolean;
}

export interface AcpConfinementPort {
  readonly prepare: (input: AcpConfinementInput) => Effect.Effect<AcpLaunchSpec, ProviderFailure>;
}

/** An ACP agent the driver speaks to, on this host or placed on a remote target. */
export interface AcpAgentConnection {
  readonly version: string;
  readonly root: string;
  readonly initialized: AcpInitializeResult;
  readonly acp: AcpClient;
  readonly exited: Promise<void>;
}

/** An ACP agent running on this host, whose process the runtime registry tracks. */
export interface AcpConnection extends AcpAgentConnection {
  readonly pid: number;
}

export interface AcpProcessStartInput {
  readonly profile: AcpProviderProfile;
  readonly binaryPath: string;
  readonly root: string;
  /** The Project's extra folders, granted what `root` is granted. */
  readonly extraFolders?: ReadonlyArray<string>;
  /**
   * Folders the agent reads at every level and never writes: the thread's
   * attachments folder, under the host's data directory.
   */
  readonly readOnlyFolders?: ReadonlyArray<string>;
  readonly managedHome: string;
  readonly mode: AcpSessionMode;
  readonly executionPolicy: ProviderExecutionPolicy;
  /**
   * A Full access thread that keeps the sandbox: the agent's own mode and
   * managed files stay Full access's, but the launch takes the wall,
   * protected-file denials, network and server access Accept edits has.
   * Absent, Full access launches unwrapped.
   */
  readonly fullAccessSandbox?: boolean;
  readonly sandboxPolicy?: SandboxPolicySelection;
  /**
   * Whether the launch is Strict; absent is Strict. Off, the agent gets the
   * host's environment less Octant's variables and the key of its own Octant
   * account, and its telemetry and self-update guards follow
   * {@link ownChannels}.
   */
  readonly strict?: boolean;
  /**
   * The person's provider telemetry and self-update switches, read only
   * outside Strict, and the host variables they let through, read only under
   * it.
   */
  readonly ownChannels?: ProviderOwnChannels;
  /** A non-mutating readiness check may contact the provider without a thread. */
  readonly purpose?: "probe" | "session";
  readonly apiKey?: string;
  /** The Google Cloud project an `agent-platform` instance signs in to. */
  readonly googleCloud?: AcpAgentGoogleCloud;
  /** Exact loopback ports owned by app-managed ACP tool bridges for this process. */
  readonly loopbackPorts?: ReadonlyArray<number>;
  /** The person's own setup this session carries, applied through the profile's `nativeSetup`. */
  readonly nativeSetup?: ProviderNativeSetup;
  readonly clientCapabilities?: AcpClientCapabilities;
  readonly onProcessStarted?: ProviderProcessStartedListener;
}

interface VibeRelocation {
  readonly sourceRoot: string;
  readonly sourceSessionId: string;
  readonly childSessionId: string;
  readonly version: string;
  readonly current: () => boolean;
}

export type AcpAccountSignInKind = "antigravity" | IsolatedAcpSignInKind;

export interface AcpProcessPort {
  /** The local adapter chooses the sign-in command and confines it to its own account. */
  readonly prepareAccountSignIn?: (input: {
    readonly kind: AcpAccountSignInKind;
    readonly binaryPath: string;
    readonly managedHome: string;
  }) => Effect.Effect<AcpLaunchSpec, ProviderFailure, Scope.Scope>;
  /** Prepares a confined, sanitized `grok usage --json` launch for the selected account. */
  readonly prepareGrokPlanUsage?: (input: {
    readonly binaryPath: string;
    readonly managedHome: string;
    readonly isolated: boolean;
  }) => Effect.Effect<AcpLaunchSpec, ProviderFailure, Scope.Scope>;
  /** Only a local Vibe installation can offer the sibling app server. */
  readonly relocateVibeSession?: (
    input: AcpProcessStartInput & { readonly move: VibeRelocation },
  ) => Effect.Effect<boolean, ProviderFailure>;
  readonly start: (
    input: AcpProcessStartInput,
  ) => Effect.Effect<AcpConnection, ProviderFailure, Scope.Scope>;
}

export interface AcpProcessOptions {
  readonly confinement?: AcpConfinementPort;
  /** Confinement for the version read, which the runtime's port does not cover. */
  readonly versionProbeConfinement?: ProcessConfinementPort;
  readonly inheritedEnvironment?: NodeJS.ProcessEnv;
  readonly onDiagnostic?: (message: string) => void;
  readonly shutdownTimeoutMs?: number;
  readonly startupTimeoutMs?: number;
  readonly stderrBytes?: number;
  /** Routes the runtime through its own egress proxy below Full access. */
  readonly runtimeNetwork?: ProviderRuntimeNetworkPort;
  /** The Project's registered servers, for the runtime's own `ssh` below Full access. */
  readonly serverAccess?: ProviderServerAccessPort;
  /** The host's platform; defaults to the running one. */
  readonly platform?: NodeJS.Platform;
  /**
   * Whether a readiness check on a Windows host runs unconfined, because the
   * host's new threads run with no Octant sandbox; read as each check starts.
   * Absent, a Windows readiness check refuses.
   */
  readonly windowsCatalogUnconfined?: () => boolean;
}

/**
 * Why a Windows launch below Full access of an agent that holds its own setup
 * back refuses while the person has that setup turned off.
 */
/** Folderless turns always run at Ask first, so the refusal offers Full access only to Work and Code. */
export function acpWindowsSetupOffRefusal(
  profile: AcpProviderProfile,
  mode: AcpSessionMode,
): string {
  const ways =
    mode === THREAD_ROUTE.text
      ? "Turn the agent's own setup on for this thread, or run it on a Mac or Linux host."
      : "Turn the agent's own setup on for this thread, switch to Full access, or run it on a Mac or Linux host.";
  return `${profile.displayName} cannot keep its own setup turned off on Windows, where Octant has no sandbox to hold it back. ${ways}`;
}

/**
 * How one ACP launch runs on Windows, from that launch's own authority. A
 * readiness check serves no one thread, so it runs only for a host whose new
 * threads run with no Octant sandbox. Below Full access a launch whose person
 * turned the agent's own setup off refuses wherever the profile holds setup
 * back: on macOS and Linux the sandbox's deny rules are that hold-back, and
 * unconfined Kimi Code 0.38.0 started a trusted Project's `.mcp.json` server
 * at `session/new` with no approval asked (maintainer decision, 2026-11-22).
 */
function acpWindowsLaunch(
  input: {
    readonly profile: AcpProviderProfile;
    readonly mode: AcpSessionMode;
    readonly executionPolicy: ProviderExecutionPolicy;
    readonly fullAccessSandbox?: boolean;
    readonly strict?: boolean;
    readonly sandboxPolicy?: SandboxPolicySelection;
    readonly purpose?: "probe" | "session";
    readonly nativeSetup?: ProviderNativeSetup;
  },
  catalogUnconfined: boolean,
): WindowsProviderLaunch {
  if (input.purpose === "probe") {
    return catalogUnconfined
      ? { status: "unconfined", approvals: "none" }
      : { status: "refused", reason: WINDOWS_SANDBOX_MISSING_REASON };
  }
  const launch = windowsProviderLaunch({
    mode: input.mode,
    executionPolicy: input.executionPolicy,
    fullAccessSandbox: input.fullAccessSandbox,
    strict: input.sandboxPolicy === undefined ? input.strict : true,
    driverKind: "acp-agent",
  });
  if (
    launch.status === "unconfined" &&
    input.executionPolicy !== "full-access" &&
    !acpLoadsAllOwnSetup({ strict: input.strict, setup: input.nativeSetup }) &&
    acpHoldsSetupBack(input.profile, input.mode)
  ) {
    return { status: "refused", reason: acpWindowsSetupOffRefusal(input.profile, input.mode) };
  }
  return launch;
}

export interface AcpConfinementOptions {
  readonly platform?: NodeJS.Platform;
  readonly sandboxPath?: string;
  readonly temporaryDirectory?: string;
  /** Overrides the profile's provider-owned authentication path (tests). */
  readonly hostAuthenticationPath?: string;
  /** Overrides where gcloud keeps Application Default Credentials (tests). */
  readonly applicationDefaultCredentialsPath?: string;
}

/**
 * Where `gcloud auth application-default login` writes the credentials an
 * Agent Platform sign-in reads. Octant's provider launches do not honour
 * `CLOUDSDK_CONFIG` anywhere else, so neither does this grant.
 */
function applicationDefaultCredentialsPath(): string {
  return join(homedir(), ".config", "gcloud", "application_default_credentials.json");
}

/** The literal and resolved forms of one file, for rules that match either. */
function fileForms(path: string): ReadonlyArray<string> {
  try {
    const resolved = realpathSync(path);
    return resolved === path ? [path] : [path, resolved];
  } catch {
    return [path];
  }
}

export interface AcpProbeOptions {
  readonly inheritedEnvironment?: NodeJS.ProcessEnv;
  readonly onProcessStarted?: ProviderProcessStartedListener;
  readonly outputBytes?: number;
  readonly shutdownTimeoutMs?: number;
  readonly timeoutMs?: number;
  readonly confinement?: ProcessConfinementPort;
}

export interface AcpBinaryProbe {
  readonly binaryPath: string;
  readonly version: string;
}

const DEFAULT_OUTPUT_BYTES = 4_096;
const DEFAULT_PROBE_TIMEOUT_MS = 5_000;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 2_000;
const DEFAULT_STARTUP_TIMEOUT_MS = 10_000;

function failure(
  category: ProviderFailure["category"],
  message: string,
  extras?: {
    readonly reason?: ProviderFailure["reason"];
    readonly diagnostic?: ProviderFailure["diagnostic"];
  },
): ProviderFailure {
  return {
    category,
    message,
    ...(extras?.reason === undefined ? {} : { reason: extras.reason }),
    ...(extras?.diagnostic === undefined ? {} : { diagnostic: extras.diagnostic }),
  };
}

function canonicalExistingDirectory(
  path: string,
  label: string,
): Effect.Effect<string, ProviderFailure> {
  if (!isAbsolute(path) || resolve(path) !== path) {
    return Effect.fail(
      failure("invalid-configuration", `${label} must be an absolute normalized path.`),
    );
  }
  return Effect.try({
    try: () => {
      const canonical = realpathSync(path);
      if (canonical !== path || !statSync(canonical).isDirectory()) throw new Error();
      return canonical;
    },
    catch: () => failure("invalid-configuration", `${label} must be a canonical directory.`),
  });
}

function canonicalExistingReadPaths(
  profile: AcpProviderProfile,
): Effect.Effect<ReadonlyArray<string>, ProviderFailure> {
  return Effect.try({
    try: () => {
      const paths: string[] = [];
      for (const path of profile.process.hostReadPaths ?? []) {
        if (!isAbsolute(path) || resolve(path) !== path) throw new Error();
        if (!existsSync(path)) continue;
        const canonical = realpathSync(path);
        const metadata = statSync(canonical);
        if (!metadata.isFile() && !metadata.isDirectory()) throw new Error();
        paths.push(canonical);
      }
      return [...new Set(paths)];
    },
    catch: () =>
      failure(
        "invalid-configuration",
        `${profile.displayName} user-owned configuration path is not safe to read.`,
      ),
  });
}

function canonicalManagedDirectory(
  path: string,
  label: string,
): Effect.Effect<string, ProviderFailure> {
  if (!isAbsolute(path) || resolve(path) !== path) {
    return Effect.fail(
      failure("invalid-configuration", `${label} must be an absolute normalized path.`),
    );
  }
  return Effect.try({
    try: () => {
      mkdirSync(path, { recursive: true, mode: 0o700 });
      if (lstatSync(path).isSymbolicLink()) throw new Error();
      chmodSync(path, 0o700);
      const canonical = realpathSync(path);
      if (canonical !== path || !statSync(canonical).isDirectory()) throw new Error();
      return canonical;
    },
    catch: () => failure("invalid-configuration", `${label} must be a canonical directory.`),
  });
}

function canonicalTemporaryDirectory(
  path: string,
  displayName: string,
): Effect.Effect<string, ProviderFailure> {
  if (!isAbsolute(path)) {
    return Effect.fail(
      failure(
        "invalid-configuration",
        `${displayName} temporary directory must be an absolute path.`,
      ),
    );
  }
  return Effect.try({
    try: () => {
      mkdirSync(path, { recursive: true, mode: 0o700 });
      const canonical = realpathSync(path);
      if (!statSync(canonical).isDirectory()) throw new Error();
      return canonical;
    },
    catch: () =>
      failure("invalid-configuration", `${displayName} temporary directory must be a directory.`),
  });
}

function writeManagedFiles(
  profile: AcpProviderProfile,
  input: {
    readonly managedHome: string;
    readonly executionPolicy: ProviderExecutionPolicy;
    readonly ownSubagents?: boolean;
    readonly selfUpdate?: boolean;
  },
): Effect.Effect<void, ProviderFailure> {
  return Effect.try({
    try: () => {
      for (const file of profile.process.managedFiles(input)) {
        mkdirSync(dirname(file.path), { recursive: true, mode: 0o700 });
        writeFileSync(file.path, file.content, { mode: 0o600 });
        chmodSync(file.path, 0o600);
      }
    },
    catch: () =>
      failure(
        "invalid-configuration",
        `${profile.displayName} managed configuration could not be prepared.`,
      ),
  });
}

interface HostAuthenticationPaths {
  readonly readPaths: ReadonlyArray<string>;
  readonly writePaths: ReadonlyArray<string>;
  readonly forbiddenPaths: ReadonlyArray<string>;
  readonly environment: Readonly<Record<string, string>>;
}

function prepareHostAuthentication(
  profile: AcpProviderProfile,
  managedHome: string,
  overridePath: string | undefined,
  releasedEntries: ReadonlySet<string> = new Set(),
  octantSignIn = false,
): Effect.Effect<HostAuthenticationPaths, ProviderFailure> {
  const hostAuthentication = profile.process.hostAuthentication;
  if (hostAuthentication === undefined)
    return Effect.succeed({ readPaths: [], writePaths: [], forbiddenPaths: [], environment: {} });
  const path = overridePath ?? hostAuthentication.defaultPath;
  const label = `${profile.displayName} provider data directory`;
  if (hostAuthentication.kind === "directory") {
    // A missing directory means no personal sign-in was ever made. A launch
    // on a key or Cloud project Octant passes needs none, and the CLI would
    // create its own data directory there on first run, so Octant creates it
    // (owner-only) instead of asking for a login the run will not use: a
    // fresh host otherwise refused a Gemini API key it held (review finding,
    // 2026-11-22).
    const directory =
      overridePath !== undefined
        ? canonicalManagedDirectory(path, label)
        : octantSignIn && !existsSync(path)
          ? canonicalManagedDirectory(path, label)
          : canonicalExistingDirectory(path, label).pipe(
              Effect.mapError(() =>
                failure(
                  "unauthenticated",
                  `${profile.displayName} provider-owned authentication is unavailable. ${hostAuthentication.loginHint}`,
                ),
              ),
            );
    return directory.pipe(
      Effect.map((canonical) => ({
        readPaths: [canonical],
        writePaths: [canonical],
        forbiddenPaths: (hostAuthentication.forbiddenEntries ?? [])
          .filter((entry) => !releasedEntries.has(entry))
          .map((entry) => join(canonical, entry)),
        environment: hostAuthentication.environment?.(canonical) ?? {},
      })),
    );
  }
  const managedCredential = join(managedHome, hostAuthentication.managedRelativePath);
  return Effect.try({
    try: () => {
      mkdirSync(dirname(managedCredential), { recursive: true, mode: 0o700 });
      if (existsSync(path) && !existsSync(managedCredential)) symlinkSync(path, managedCredential);
      return {
        readPaths: existsSync(path) ? [path] : [],
        writePaths: [],
        forbiddenPaths: [],
        environment: {},
      };
    },
    catch: () =>
      failure(
        "invalid-configuration",
        `${profile.displayName} managed configuration could not be prepared.`,
      ),
  });
}

/**
 * What a session with the person's own setup releases of the profile's guards
 * and denies. Outside Strict such a session holds back none of the profile's
 * denied entries (`acpLoadsAllOwnSetup`); its guards still follow the profile.
 */
function releasedByNativeSetup(
  profile: AcpProviderProfile,
  setup: ProviderNativeSetup | undefined,
  launch: {
    readonly executionPolicy: ProviderExecutionPolicy;
    readonly mode?: AcpSessionMode;
    readonly strict?: boolean;
  },
): {
  readonly guards: ReadonlySet<string>;
  readonly rootEntries: ReadonlySet<string>;
  readonly hostEntries: ReadonlySet<string>;
} {
  const released =
    setup === undefined || profile.process.nativeSetup === undefined
      ? undefined
      : profile.process.nativeSetup(setup, launch);
  const guards = new Set(released?.releasedGuards ?? []);
  if (acpLoadsAllOwnSetup({ strict: launch.strict, setup })) {
    const hostAuthentication = profile.process.hostAuthentication;
    return {
      guards,
      rootEntries: new Set(profile.process.forbiddenRootEntries ?? []),
      hostEntries: new Set([
        ...(profile.process.hostDeniedEntries ?? []),
        ...(hostAuthentication?.kind === "directory"
          ? (hostAuthentication.forbiddenEntries ?? [])
          : []),
      ]),
    };
  }
  return {
    guards,
    rootEntries: new Set(released?.releasedRootEntries ?? []),
    hostEntries: new Set(released?.releasedHostEntries ?? []),
  };
}

function hostExtensionDenyPaths(
  profile: AcpProviderProfile,
  hostDirectory: string | undefined,
  root: string,
  launch: {
    readonly executionPolicy: ProviderExecutionPolicy;
    readonly mode: AcpSessionMode;
    readonly strict?: boolean;
  },
  nativeSetup?: ProviderNativeSetup,
): ReadonlyArray<string> {
  const released = releasedByNativeSetup(profile, nativeSetup, launch);
  const hostEntries = (profile.process.hostDeniedEntries ?? []).filter(
    (entry) => !released.hostEntries.has(entry),
  );
  // A probe can run in the separate account's home. Its own setup folder
  // (e.g. .kimi-code) is then the credential root, not a Project override.
  // Keep the host entry denials inside it, and the whole-folder denial
  // whenever the working directory is a real Project.
  const rootEntries = (profile.process.forbiddenRootEntries ?? []).filter(
    (entry) =>
      !released.rootEntries.has(entry) &&
      !(profile.process.isolatedSetupDirectory === entry && join(root, entry) === hostDirectory),
  );
  return [
    ...(hostDirectory === undefined ? [] : hostEntries.map((entry) => join(hostDirectory, entry))),
    ...rootEntries.map((entry) => join(root, entry)),
  ];
}

/**
 * The posture an ACP agent's wall is built for. A Full access thread that
 * keeps the sandbox is confined as Accept edits is (writes held to the
 * Project, shell allowed, protected files denied, guarded network); the
 * agent's own mode stays Full access's, so it asks nothing it would not.
 */
function acpWallPolicy(input: {
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly fullAccessSandbox?: boolean;
  readonly sandboxPolicy?: SandboxPolicySelection;
}): ProviderExecutionPolicy {
  return input.executionPolicy === "full-access" && input.fullAccessSandbox === true
    ? "auto-accept-edits"
    : input.executionPolicy;
}

/**
 * Work and Code outside Strict start as Full access does, at every level: the
 * agent's own mode asks Octant before each side effect
 * (`providerHoldsLevelWithoutSandbox`). An agent whose shell runs without
 * asking cannot hold a level that way, so it keeps the sandbox; an added agent
 * the person has not trusted is started under Strict, so it does too. So does
 * a session whose person turned the agent's own setup off while the profile
 * holds entries back: the sandbox's deny rules are the only hold-back, and
 * without them Kimi Code 0.38.0 started the stdio server a trusted Project's
 * `.mcp.json` declares at `session/new`, with no approval asked.
 */
function acpStartsUnconfinedBelowFullAccess(input: {
  readonly profile: AcpProviderProfile;
  readonly mode: AcpSessionMode;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly strict?: boolean;
  readonly purpose?: "probe" | "session";
  readonly fullAccessSandbox?: boolean;
  readonly sandboxPolicy?: SandboxPolicySelection;
  readonly nativeSetup?: ProviderNativeSetup;
}): boolean {
  return (
    input.profile.shellWithoutRequest !== true &&
    (acpLoadsAllOwnSetup({ strict: input.strict, setup: input.nativeSetup }) ||
      !acpHoldsSetupBack(input.profile)) &&
    providerHoldsLevelWithoutSandbox({
      mode: input.mode,
      executionPolicy: input.executionPolicy,
      strict: input.strict,
      fullAccessSandbox: input.fullAccessSandbox,
      sandboxPolicySelected: input.sandboxPolicy !== undefined,
      purpose: input.purpose,
    })
  );
}

/**
 * Whether the profile's launch denies any of the agent's own setup. A Chat
 * launch runs in the managed home, which holds no Project entry, so there only
 * the host's own entries count.
 */
function acpHoldsSetupBack(profile: AcpProviderProfile, mode?: AcpSessionMode): boolean {
  const hostAuthentication = profile.process.hostAuthentication;
  return (
    (mode !== THREAD_ROUTE.text && (profile.process.forbiddenRootEntries?.length ?? 0) > 0) ||
    (profile.process.hostDeniedEntries?.length ?? 0) > 0 ||
    (hostAuthentication?.kind === "directory" &&
      (hostAuthentication.forbiddenEntries?.length ?? 0) > 0)
  );
}

export function makeAcpConfinementLive(options: AcpConfinementOptions = {}): AcpConfinementPort {
  const platform = options.platform ?? process.platform;
  const sandboxPath =
    options.sandboxPath ?? (platform === "darwin" ? "/usr/bin/sandbox-exec" : "/usr/bin/bwrap");
  return {
    prepare: (input) =>
      Effect.gen(function* () {
        const { profile } = input;
        const name = profile.displayName;
        const invalidBinary = validateBinaryPath(profile, input.binaryPath);
        if (invalidBinary !== undefined) return yield* Effect.fail(invalidBinary);
        if (
          profile.process.requiresChildServer === true &&
          (input.mode === THREAD_ROUTE.text || input.executionPolicy === "plan")
        ) {
          return yield* Effect.fail(
            failure(
              "incompatible",
              `${profile.displayName} needs to start a child server. Use a thread with folder access outside Plan.`,
            ),
          );
        }
        const managedHome = yield* canonicalManagedDirectory(
          input.managedHome,
          `${name} managed home`,
        );
        const loopbackPorts = input.loopbackPorts ?? [];
        if (loopbackPorts.some((port) => !Number.isInteger(port) || port < 1 || port > 65_535)) {
          return yield* Effect.fail(
            failure("invalid-configuration", `${name} app-managed tool bridge port is invalid.`),
          );
        }
        const hostAuthentication = yield* prepareHostAuthentication(
          profile,
          managedHome,
          options.hostAuthenticationPath,
          releasedByNativeSetup(profile, input.nativeSetup, {
            executionPolicy: input.executionPolicy,
            mode: input.mode,
            ...(input.strict === false ? { strict: false } : {}),
          }).hostEntries,
          input.octantSignIn === true,
        );
        const hostReadPaths = yield* canonicalExistingReadPaths(profile);
        yield* writeManagedFiles(profile, {
          managedHome,
          executionPolicy: input.executionPolicy,
          ownSubagents: acpSubagentsRun(input.mode, input.executionPolicy, input.nativeSetup),
          selfUpdate: input.ownChannels?.selfUpdate === true,
        });
        const root =
          input.root === input.managedHome
            ? managedHome
            : yield* canonicalExistingDirectory(input.root, `${name} Project root`);
        const temporaryDirectory = yield* canonicalTemporaryDirectory(
          options.temporaryDirectory ?? input.environment.TMPDIR ?? "/tmp",
          name,
        );
        const args = profile.process.args({
          root,
          managedHome,
          ...(input.ownChannels === undefined ? {} : { ownChannels: input.ownChannels }),
          ...(input.version === undefined ? {} : { version: input.version }),
        });
        const denyPaths = [
          ...hostAuthentication.forbiddenPaths,
          ...hostExtensionDenyPaths(
            profile,
            profile.process.isolatedSetupDirectory
              ? join(managedHome, profile.process.isolatedSetupDirectory)
              : (hostAuthentication.writePaths[0] ?? hostAuthentication.readPaths[0]),
            root,
            {
              executionPolicy: input.executionPolicy,
              mode: input.mode,
              ...(input.strict === false ? { strict: false } : {}),
            },
            input.nativeSetup,
          ),
        ];
        // Full access runs the agent as its own app does: no sandbox, no
        // credential-file or extension denials. Octant's own file tools still
        // refuse protected paths, and secrets are redacted from what it records.
        // A thread that keeps the sandbox takes the Accept edits wall instead.
        const wall = acpWallPolicy(input);
        if (platform === "win32") {
          // Windows has no Octant sandbox: Full access, a level below it
          // outside Strict (where the agent's own mode asks Octant before each
          // side effect and Plan keeps the agent's read-only mode), or Chat
          // outside Strict (on the agent's own permission handling) starts
          // unconfined; Strict and a kept sandbox are refused by name. The
          // process port admitted a readiness check already.
          const form =
            input.purpose === "probe"
              ? ({ status: "unconfined", approvals: "none" } as const)
              : acpWindowsLaunch(input, false);
          if (form.status === "refused") {
            return yield* Effect.fail(failure("incompatible", form.reason));
          }
          const environment = { ...input.environment, ...hostAuthentication.environment };
          const program = resolveWindowsProviderProgram({
            displayName: name,
            executable: input.binaryPath,
            args,
            environment,
          });
          if (program.status === "refused") {
            return yield* Effect.fail(failure("invalid-configuration", program.message));
          }
          return { command: program.command, args: [...program.args], cwd: root, environment };
        }
        if (
          input.sandboxPolicy === undefined &&
          input.fullAccessSandbox !== true &&
          (wall === "full-access" || acpStartsUnconfinedBelowFullAccess(input))
        ) {
          return {
            command: input.binaryPath,
            args,
            cwd: root,
            environment: { ...input.environment, ...hostAuthentication.environment },
          };
        }
        // Agent Platform reads the host's Application Default Credentials,
        // which sit under the protected `~/.config/gcloud`. Outside Strict,
        // where the AWS profile is readable too, and in a readiness check,
        // which must reach Ready, the launch may read that one file and
        // nothing else there; Strict and a sandbox the thread keeps withhold
        // it, so the launch is refused by name rather than failing as not
        // signed in (maintainer decision, 2026-11-22).
        // A protection the person added over the file still wins: then nothing
        // is granted, and the CLI fails to sign in as it would on its own.
        const credentialCandidates =
          input.agentPlatformSignIn === true
            ? fileForms(
                options.applicationDefaultCredentialsPath ?? applicationDefaultCredentialsPath(),
              )
            : [];
        const credentialFiles = credentialCandidates.some((path) =>
          personProtectsPath(path, platform),
        )
          ? []
          : credentialCandidates;
        if (
          input.agentPlatformSignIn === true &&
          input.purpose !== "probe" &&
          !(
            input.strict === false &&
            input.fullAccessSandbox !== true &&
            input.sandboxPolicy === undefined
          )
        ) {
          return yield* Effect.fail(
            failure(
              "unauthorized",
              input.strict === false
                ? `${name} can't sign in to Agent Platform inside the sandbox this thread keeps, because it doesn't let it read your Application Default Credentials. Run without the sandbox, or switch this provider to a Gemini API key.`
                : `${name} can't sign in to Agent Platform under Strict, because Strict doesn't let it read your Application Default Credentials. Turn Strict off for this thread, or switch this provider to a Gemini API key.`,
            ),
          );
        }
        const binaryDirectory = dirname(realpathSync(input.binaryPath));
        const binaryRuntimeDirectory = dirname(binaryDirectory);
        const binaryChainDirectories = symlinkChainDirectories(input.binaryPath);
        // For an isolated Grok Build account (`hostAuthentication === undefined`),
        // `binaryRuntimeDirectory` points at the shared `~/.grok` directory (which
        // holds the host account's `auth.json`). `binaryDirectory` and
        // `binaryChainDirectories` already cover `~/.local/bin`, `~/.grok/bin`,
        // and `~/.grok/downloads`, so skip `binaryRuntimeDirectory` there.
        const includeBinaryRuntimeDirectory = !(
          profile.kind === "grok" && profile.process.hostAuthentication === undefined
        );
        // A script's interpreter installed elsewhere reads its own tree: a
        // uv tool's Python sits outside the tool's virtualenv.
        const interpreterTrees = interpreterInstallTrees(
          realpathSync(input.binaryPath),
          input.environment.PATH,
          homedir(),
        );
        const configuredBinaryDirectory = dirname(input.binaryPath);
        // Connection checks are not text threads. They must reach the
        // provider's own control plane to authenticate and discover models,
        // while remaining read-only and rooted in the managed home.
        const networkEgress =
          input.network === undefined
            ? materializeOsNetworkEgress(
                input.purpose === "probe"
                  ? resolveProbeEgressPolicy()
                  : resolveProviderRuntimeEgressPolicy({
                      mode: input.mode,
                      executionPolicy: wall,
                    }),
              )
            : ({ kind: "proxied", endpoint: input.network.endpoint } as const);
        const confinement = makeProcessConfinementLive({
          platform,
          sandboxPath,
        });
        const loopbackRules =
          platform !== "darwin" ||
          input.loopbackPorts === undefined ||
          input.loopbackPorts.length === 0
            ? []
            : input.loopbackPorts.map(
                (port) => `(allow network-outbound (remote ip "localhost:${port}"))`,
              );
        // Bubblewrap mounts a tmpfs over each deny path and creates a missing
        // one as its mount point: an empty `.claude/skills` in a writable
        // Project, or a failed start on a read-only one. A missing path holds
        // nothing to load at start, so it is skipped here; a folder created
        // mid-session is masked from the next launch. Seatbelt denies a
        // missing path without creating it, so macOS keeps every entry. This
        // stays here rather than in the shared Linux confinement, whose other
        // callers deny paths that must stay hidden even if created later.
        const confinedDenyPaths =
          platform === "linux" ? denyPaths.filter((path) => pathExists(path)) : denyPaths;
        const readsLoginKeychain =
          platform === "darwin" && profile.process.readsLoginKeychain === true;
        const usesBundledNodeDaemon =
          platform === "darwin" &&
          profile.process.spawnsBundledNodeDaemon === true &&
          input.version !== undefined &&
          releaseAtLeast(input.version, GROK_UNIFIED_DAEMON_FLOOR);
        const spawnsBundledNodeDaemon =
          usesBundledNodeDaemon &&
          (input.executionPolicy === "plan" || input.mode === THREAD_ROUTE.text);
        const bundledDaemonHome =
          hostAuthentication.environment.GROK_HOME ?? input.environment.GROK_HOME;
        const extraRules = [
          ...loopbackRules,
          ...(platform === "darwin" ? serverAccessSeatbeltRules(input.servers) : []),
          ...(platform === "darwin"
            ? denyPaths.flatMap((path) => [
                seatbeltDenyRule("file-read*", path),
                seatbeltDenyRule("file-write*", path),
              ])
            : []),
          // Caller rules follow the Keychain and built-in secret-file denials,
          // so neither overrides this one literal read; a path the person
          // protects in Settings still does. Nothing grants a write there.
          ...(platform === "darwin" && profile.process.readsSystemKeychain === true
            ? [seatbeltAllowLiteralReadRule(SYSTEM_KEYCHAIN_PATH)]
            : []),
          ...(readsLoginKeychain ? loginKeychainSeatbeltRules() : []),
          ...(usesBundledNodeDaemon && bundledDaemonHome !== undefined
            ? bundledNodeDaemonSeatbeltRules(bundledDaemonHome, {
                allowDaemonExec: spawnsBundledNodeDaemon,
                proxiedNetwork: typeof networkEgress === "object",
                ...(profile.process.hostAuthentication === undefined
                  ? { isolatedManagedHome: managedHome }
                  : {}),
              })
            : []),
          ...(platform === "darwin" ? credentialFiles.map(seatbeltAllowLiteralReadRule) : []),
        ];
        const launch = yield* Effect.try({
          try: () =>
            confinement.prepare({
              executable: input.binaryPath,
              args,
              boundRoot: root,
              sandboxProviderChannel: true,
              ...(input.sandboxPolicy === undefined ? {} : { sandboxPolicy: input.sandboxPolicy }),
              // Chat runs in the managed home and has no Project folders.
              ...(input.mode === THREAD_ROUTE.text || input.extraFolders === undefined
                ? {}
                : { extraBoundRoots: input.extraFolders }),
              temporaryDirectory,
              networkEgress,
              // Outside Strict the agent's own tools may use the protected
              // files inside its folders, other providers' sign-ins excepted.
              ...(input.strict === false &&
              input.fullAccessSandbox !== true &&
              input.sandboxPolicy === undefined
                ? { protectedFiles: "provider-sign-ins" as const }
                : {}),
              // On Linux the capsule reaches the tool bridges through the
              // forwarder's loopback relay; Seatbelt opens them above.
              ...(platform === "linux" &&
              typeof networkEgress === "object" &&
              (input.loopbackPorts?.length ?? 0) > 0
                ? { loopbackRelayPorts: input.loopbackPorts }
                : {}),
              writeBoundRoot: !(
                input.executionPolicy === "plan" || input.mode === THREAD_ROUTE.text
              ),
              // Folderless and Plan keep general `process-exec` denied so an
              // in-process shell cannot run arbitrary host programs; Grok
              // Build 2.0+ on macOS narrows exec to `/bin/sh` (required by its
              // launcher) and its verified read-only bundled `node` path while
              // bound-root writes, secret-guard files, and other binaries stay
              // denied. Work launches exactly as Code does at the same level.
              allowProcessExec: !(
                input.executionPolicy === "plan" || input.mode === THREAD_ROUTE.text
              ),
              // A profile whose entrypoint spawns its own stdio server keeps
              // fork: the child re-execs the provider's own binary, which the
              // exec literals and binds already permit, and fork without a
              // second exec target cannot reach a shell. Chat and Plan never
              // get here — such profiles are refused above.
              // Reading the keychain sign-in forks `/usr/bin/security`, the
              // one program the keychain rules let it exec in Plan/folderless;
              // Grok Build 2.0+ on macOS forks its bundled Node daemon through
              // the narrowed literal rules above.
              allowProcessFork:
                !(input.executionPolicy === "plan" || input.mode === THREAD_ROUTE.text) ||
                profile.process.requiresChildServer === true ||
                readsLoginKeychain ||
                spawnsBundledNodeDaemon,
              additionalWriteRoots: [managedHome, ...hostAuthentication.writePaths],
              // The managed home is this agent's account home under Octant's
              // provider data, which every launch is denied but for its own.
              // Named here, it is reopened even when it is also the bound root,
              // as the connection check binds it: Mistral Vibe 3.1.5 otherwise
              // died reading its own working folder ("PermissionError: [Errno
              // 1] Operation not permitted").
              ownAccountPaths: [managedHome],
              ...(platform === "linux" && credentialFiles.length > 0
                ? { guardedReadFiles: credentialFiles }
                : {}),
              additionalDenyReadPaths: confinedDenyPaths,
              additionalDenyWritePaths: confinedDenyPaths,
              allowFileReadStar: true,
              readRoots: [
                root,
                managedHome,
                ...hostAuthentication.readPaths,
                ...hostReadPaths,
                ...(input.strict === false &&
                input.fullAccessSandbox !== true &&
                input.sandboxPolicy === undefined
                  ? awsProfileReadPaths(input.environment)
                  : []),
                binaryDirectory,
                ...(includeBinaryRuntimeDirectory ? [binaryRuntimeDirectory] : []),
                ...binaryChainDirectories,
                ...interpreterTrees,
                configuredBinaryDirectory,
                temporaryDirectory,
                ...(input.servers === undefined ? [] : [input.servers.folder]),
                ...(input.readOnlyFolders ?? []),
              ],
              privateHomeAllowPaths: [
                root,
                managedHome,
                ...hostAuthentication.readPaths,
                ...hostReadPaths,
                ...(input.strict === false &&
                input.fullAccessSandbox !== true &&
                input.sandboxPolicy === undefined
                  ? awsProfileReadPaths(input.environment)
                  : []),
                ...(includeBinaryRuntimeDirectory ? [binaryRuntimeDirectory] : []),
                ...binaryChainDirectories,
                ...interpreterTrees,
                configuredBinaryDirectory,
                ...(input.servers === undefined ? [] : [input.servers.folder]),
                ...(input.readOnlyFolders ?? []),
              ],
              ...(extraRules.length === 0 ? {} : { extraRules }),
            }),
          catch: (error) =>
            failure(
              error instanceof ProcessConfinementError && error.reason === "invalid-configuration"
                ? "invalid-configuration"
                : "incompatible",
              error instanceof ProcessConfinementError
                ? error.message
                : `${name} private-path confinement could not be prepared.`,
            ),
        });
        return {
          command: launch.command,
          args: launch.args,
          cwd: root,
          environment: withServerAccess(
            {
              ...input.environment,
              ...hostAuthentication.environment,
              ...input.network?.environment,
              ...launch.environment,
            },
            input.servers,
          ),
        };
      }),
  };
}

function validateBinaryPath(
  profile: AcpProviderProfile,
  binaryPath: string,
): ProviderFailure | undefined {
  if (!isAbsolute(binaryPath)) {
    return failure("invalid-configuration", `${profile.displayName} binary path must be absolute.`);
  }
  try {
    const metadata = statSync(binaryPath);
    accessSync(binaryPath, constants.X_OK);
    if (!metadata.isFile()) throw new Error();
  } catch {
    return failure(
      "invalid-configuration",
      `${profile.displayName} binary path must reference an executable file.`,
    );
  }
  return undefined;
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function processGroupExists(child: ChildProcess): boolean {
  if (child.pid === undefined) return false;
  try {
    process.kill(process.platform === "win32" ? child.pid : -child.pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (nothingLeftToSignal(error, child.pid)) return false;
    if (code === "EPERM" && (child.exitCode !== null || child.signalCode !== null)) return false;
    return true;
  }
}

function signalProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    // Windows has no process groups; the tree stop ends the runtime and every
    // program it started, where `child.kill` ended only the runtime.
    if (process.platform === "win32") void stopWindowsProcessTree(child.pid);
    else process.kill(-child.pid, signal);
  } catch (error) {
    if (!nothingLeftToSignal(error, child.pid)) throw error;
  }
}

async function waitForGroupExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (processGroupExists(child) && Date.now() < deadline) await wait(10);
  return !processGroupExists(child);
}

function makeTerminator(
  displayName: string,
  child: ChildProcess,
  timeoutMs: number,
): () => Promise<void> {
  let termination: Promise<void> | undefined;
  return () => {
    termination ??= (async () => {
      if (!processGroupExists(child)) return;
      signalProcessGroup(child, "SIGTERM");
      if (await waitForGroupExit(child, timeoutMs)) return;
      signalProcessGroup(child, "SIGKILL");
      if (!(await waitForGroupExit(child, timeoutMs))) {
        throw new Error(`${displayName} process group did not terminate after SIGKILL.`);
      }
    })();
    return termination;
  };
}

function cleanupEffect(displayName: string, cleanup: () => Promise<void>): Effect.Effect<void> {
  return Effect.tryPromise({
    try: cleanup,
    catch: () => new Error(`${displayName} process cleanup failed.`),
  }).pipe(Effect.orDie);
}

/** What an added agent's version reads as until its `initialize` reply names one. */
export const UNKNOWN_ACP_VERSION = "unknown";

function parseVersion(
  profile: AcpProviderProfile,
  output: string,
): { readonly version: string; readonly supported: boolean } | undefined {
  const match = profile.process.versionPattern.exec(output);
  if (match === null) return undefined;
  const current = [Number(match[1]), Number(match[2]), Number(match[3])] as const;
  return {
    version: `${match[1]}.${match[2]}.${match[3]}`,
    supported: versionAtLeast(current, profile.process.minimumVersion),
  };
}

/**
 * A launch on a release the profile lists as known to break with Octant is
 * refused by name; every other release at or above the minimum runs
 * (maintainer decision, 2026-11-21).
 */
function knownBrokenRelease(
  profile: AcpProviderProfile,
  version: string,
): ProviderFailure | undefined {
  if (profile.process.brokenVersions?.includes(version) !== true) return undefined;
  return failure(
    "incompatible",
    `${profile.displayName} ${version} is known to break with Octant. Install another release.`,
    {
      reason: "runtime-incompatible",
      diagnostic: { stage: "version-check", kind: "version-mismatch", detectedVersion: version },
    },
  );
}

/** Whether a major, minor, patch version is at least the minimum. */
export function versionAtLeast(
  current: readonly [number, number, number],
  minimum: readonly [number, number, number],
): boolean {
  const [major, minor, patch] = current;
  const [minimumMajor, minimumMinor, minimumPatch] = minimum;
  if (major !== minimumMajor) return major > minimumMajor;
  if (minor !== minimumMinor) return minor > minimumMinor;
  return patch >= minimumPatch;
}

/**
 * The variables an agent's Octant account signs it in with: the names its
 * profile sets when the account holds a key. Read off the profile's own
 * `environment`, so the list cannot drift from what a launch sets. A launch
 * outside Strict never takes these from the host: the account chosen in
 * Octant decides which account a turn runs as and is billed to, so a browser
 * sign-in is not replaced by a key the host happens to export. A profile
 * whose agent keeps its own sign-in and holds no key in Octant names none.
 */
function acpAccountCredentials(
  profile: AcpProviderProfile,
  launch: { readonly managedHome: string; readonly executionPolicy: ProviderExecutionPolicy },
): ReadonlySet<string> {
  const without = profile.process.environment(launch);
  const withKey = profile.process.environment({ ...launch, apiKey: "account" });
  return new Set(
    Object.keys(withKey)
      .filter((name) => withKey[name] !== without[name])
      .map((name) => name.toUpperCase()),
  );
}

/** Whether an agent's `initialize` answer is the ACP version and agent the profile names. */
export function acpNegotiationAccepted(
  profile: AcpProviderProfile,
  initialized: AcpInitializeResult,
): boolean {
  const identityMatches = profile.process.verifyAgentInfo
    ? profile.process.verifyAgentInfo(initialized)
    : initialized.agentInfo?.name === profile.process.agentName;
  const protocolVersions = profile.process.protocolVersions ?? [1];
  return protocolVersions.includes(initialized.protocolVersion) && identityMatches;
}

function resolveNpmPackageVersion(
  profile: AcpProviderProfile,
  binaryPath: string,
): string | undefined {
  const npmPackageName = profile.process.npmPackageName;
  if (npmPackageName === undefined) return undefined;
  let directory: string;
  try {
    directory = dirname(realpathSync(binaryPath));
  } catch {
    return undefined;
  }
  let current = directory;
  while (true) {
    const packageJsonPath = join(current, "package.json");
    if (existsSync(packageJsonPath)) {
      try {
        const content = JSON.parse(readFileSync(packageJsonPath, "utf8")) as {
          readonly name?: string;
          readonly version?: string;
        };
        if (content.name === npmPackageName && typeof content.version === "string") {
          return content.version;
        }
      } catch {
        // Keep walking for a matching package manifest.
      }
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

function probeNpmPackageVersion(
  profile: AcpProviderProfile,
  binaryPath: string,
): Effect.Effect<AcpBinaryProbe, ProviderFailure> {
  const name = profile.displayName;
  const invalid = validateBinaryPath(profile, binaryPath);
  if (invalid !== undefined) return Effect.fail(invalid);
  const resolved = resolveNpmPackageVersion(profile, binaryPath);
  if (resolved === undefined) {
    return Effect.fail(
      failure("protocol", `${name} package version could not be resolved from its install tree.`),
    );
  }
  const parsed = parseVersion(profile, resolved);
  if (parsed === undefined) {
    return Effect.fail(
      failure("protocol", `${name} returned an unrecognized package version response.`),
    );
  }
  if (!parsed.supported) {
    const minimum = profile.process.minimumVersion.join(".");
    return Effect.fail(
      failure("incompatible", `${name} ${minimum} or later is required.`, {
        reason: "runtime-incompatible",
        diagnostic: {
          stage: "version-check",
          kind: "version-mismatch",
          detectedVersion: parsed.version,
          supportedVersion: minimum,
        },
      }),
    );
  }
  const broken = knownBrokenRelease(profile, parsed.version);
  if (broken !== undefined) return Effect.fail(broken);
  return Effect.succeed({ binaryPath, version: parsed.version });
}

export function probeAcpBinary(
  profile: AcpProviderProfile,
  binaryPath: string,
  options: AcpProbeOptions = {},
): Effect.Effect<AcpBinaryProbe, ProviderFailure> {
  if (profile.process.npmPackageName !== undefined) {
    return probeNpmPackageVersion(profile, binaryPath);
  }
  const name = profile.displayName;
  const invalid = validateBinaryPath(profile, binaryPath);
  if (invalid !== undefined) return Effect.fail(invalid);
  const outputBytes = options.outputBytes ?? DEFAULT_OUTPUT_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;

  // Preparing inside the suspend keeps one scratch directory per run: an
  // Effect a caller holds and never runs leaves nothing behind, and one it runs
  // twice does not hand the second run a directory the first already released.
  return Effect.suspend(() => {
    const probe = prepareConfinedVersionProbe({
      binaryPath,
      displayName: name,
      // The managed home this launch declares is the scratch directory, which
      // is the only path it may write.
      environment: (scratchDirectory) =>
        sanitizeAcpEnvironment(profile, options.inheritedEnvironment ?? process.env, {
          managedHome: scratchDirectory,
        }),
      guards: profile.process.guards,
      ...(options.confinement === undefined ? {} : { confinement: options.confinement }),
    });
    if (probe.status === "refused") return Effect.fail(failure(probe.reason, probe.message));
    const { launch } = probe;

    return Effect.callback<AcpBinaryProbe, ProviderFailure>((resume) => {
      const child = spawn(launch.command, [...launch.args], {
        cwd: launch.workingDirectory,
        detached: process.platform !== "win32",
        env: launch.environment,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let childExitedObserved = false;
      const childExited = new Promise<void>((resolveExit) =>
        child.once("exit", () => {
          childExitedObserved = true;
          resolveExit();
        }),
      );
      let ownershipReady: Promise<void> = Promise.resolve();
      if (child.pid !== undefined && options.onProcessStarted !== undefined) {
        ownershipReady = options
          .onProcessStarted({ pid: child.pid, exited: childExited })
          .then(() => undefined);
        void ownershipReady.catch(() => undefined);
      }
      const terminateProcess = makeTerminator(name, child, shutdownTimeoutMs);
      // The scratch directory outlives the process it was granted to unless it
      // goes away with it, and every settle path here runs the terminator.
      const terminate = () => terminateProcess().finally(launch.release);
      // The version is on stdout. Stderr is bounded separately and read only
      // when stdout carries none, so a warning the program prints given a
      // throwaway home cannot turn a working install into an unrecognised one.
      let output = Buffer.alloc(0);
      let diagnostics = Buffer.alloc(0);
      let overflow = false;
      let settled = false;
      const cleanupListeners = () => {
        clearTimeout(timeout);
        child.stdout.off("data", onOutput);
        child.stderr.off("data", onDiagnostics);
        child.off("error", onError);
        child.off("close", onClose);
      };
      const finish = (result: Effect.Effect<AcpBinaryProbe, ProviderFailure>) => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        void terminate().then(
          async () => {
            try {
              await ownershipReady;
              resume(result);
            } catch {
              if (childExitedObserved) resume(result);
              else
                resume(
                  Effect.fail(
                    failure("provider-failed", `${name} process receipt is unavailable.`),
                  ),
                );
            }
          },
          () => resume(Effect.fail(failure("provider-failed", `${name} probe cleanup failed.`))),
        );
      };
      const onOutput = (chunk: Buffer | string) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const remaining = outputBytes - output.length;
        if (bytes.length > remaining) overflow = true;
        if (remaining > 0) output = Buffer.concat([output, bytes.subarray(0, remaining)]);
      };
      const onDiagnostics = (chunk: Buffer | string) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const remaining = outputBytes - diagnostics.length;
        if (bytes.length > remaining) overflow = true;
        if (remaining > 0) diagnostics = Buffer.concat([diagnostics, bytes.subarray(0, remaining)]);
      };
      const onError = () =>
        finish(
          Effect.fail(
            failure("unavailable", `${name} binary could not be started.`, {
              reason: "runtime-unavailable",
            }),
          ),
        );
      // An added agent's version is read where it answers; otherwise it is
      // unknown here and its `initialize` reply names it.
      const unknownVersion =
        profile.process.versionProbe === "best-effort"
          ? Effect.succeed({ binaryPath, version: UNKNOWN_ACP_VERSION })
          : undefined;
      const onClose = (code: number | null) => {
        if (overflow) {
          finish(Effect.fail(failure("protocol", `${name} version output exceeded the limit.`)));
          return;
        }
        if (code !== 0) {
          finish(
            unknownVersion ??
              Effect.fail(
                failure("unavailable", `${name} version probe did not succeed.`, {
                  reason: "runtime-unavailable",
                }),
              ),
          );
          return;
        }
        const parsed =
          parseVersion(profile, output.toString("utf8").trimEnd()) ??
          parseVersion(profile, diagnostics.toString("utf8").trimEnd());
        if (parsed === undefined) {
          finish(
            unknownVersion ??
              Effect.fail(
                failure("protocol", `${name} returned an unrecognized version response.`),
              ),
          );
          return;
        }
        if (!parsed.supported) {
          const minimum = profile.process.minimumVersion.join(".");
          finish(
            Effect.fail(
              failure("incompatible", `${name} ${minimum} or later is required.`, {
                reason: "runtime-incompatible",
                diagnostic: {
                  stage: "version-check",
                  kind: "version-mismatch",
                  detectedVersion: parsed.version,
                  supportedVersion: minimum,
                },
              }),
            ),
          );
          return;
        }
        const broken = knownBrokenRelease(profile, parsed.version);
        finish(
          broken === undefined
            ? Effect.succeed({ binaryPath, version: parsed.version })
            : Effect.fail(broken),
        );
      };
      const timeout = setTimeout(
        () =>
          finish(
            unknownVersion ??
              Effect.fail(
                failure("unavailable", `${name} version probe timed out.`, {
                  reason: "runtime-unavailable",
                }),
              ),
          ),
        timeoutMs,
      );
      child.stdout.on("data", onOutput);
      child.stderr.on("data", onDiagnostics);
      child.once("error", onError);
      child.once("close", onClose);
      return cleanupEffect(name, async () => {
        if (!settled) {
          settled = true;
          cleanupListeners();
        }
        await terminate();
      });
    });
  });
}

export function sanitizeAcpEnvironment(
  profile: AcpProviderProfile,
  inherited: NodeJS.ProcessEnv,
  input: {
    readonly managedHome: string;
    readonly executionPolicy?: ProviderExecutionPolicy;
    readonly mode?: AcpSessionMode;
    readonly apiKey?: string;
    readonly googleCloud?: AcpAgentGoogleCloud;
    readonly nativeSetup?: ProviderNativeSetup;
    /**
     * Absent is Strict: the profile's fixed passthrough list, the names the
     * person let through to this agent, and every guard.
     */
    readonly strict?: boolean;
    /**
     * For a person's interactive provider terminal, never an ACP launch: the
     * protocol-stream guards are left out, so the host's own value of such a
     * variable, where the environment passes one, stays.
     */
    readonly interactive?: boolean;
    /**
     * The person's provider telemetry and self-update switches, read only
     * outside Strict, and the host variables they let through, read only
     * under it.
     */
    readonly ownChannels?: ProviderOwnChannels;
    /**
     * The launch runs on the person's own home (`acpRunsOnOwnHome`): the
     * host's `HOME` and XDG folders stay, and the profile's managed ones are
     * left out. Read only outside Strict.
     */
    readonly ownHome?: boolean;
    /** Detected binary release, when available, for version-aware overlays. */
    readonly version?: string;
  },
): NodeJS.ProcessEnv {
  const strict = input.strict !== false;
  const ownHome = !strict && input.ownHome === true;
  const streamGuards = new Set(input.interactive === true ? PROTOCOL_STREAM_GUARDS : []);
  const released = releasedByNativeSetup(profile, input.nativeSetup, {
    executionPolicy: input.executionPolicy ?? "approval-gated",
    ...(input.mode === undefined ? {} : { mode: input.mode }),
  }).guards;
  const guards = Object.fromEntries(
    Object.entries(
      guardsForOwnChannels(
        profile.process.guards,
        {
          ...(profile.process.channelGuards === undefined
            ? {}
            : { telemetry: profile.process.channelGuards }),
          ...(profile.process.selfUpdateGuards === undefined
            ? {}
            : { selfUpdate: profile.process.selfUpdateGuards }),
        },
        launchOwnChannels(strict, input.ownChannels),
      ),
    ).filter(([name]) => !released.has(name) && !streamGuards.has(name)),
  );
  const passthrough = new Set(profile.process.passthroughVariables);
  // Outside Strict the agent gets the host's environment as in the person's
  // own shell, less Octant's variables; a standard host variable the profile
  // deliberately leaves out (Kimi's HOME) stays out unless the launch runs
  // on the person's own home. The key of the agent's Octant account comes
  // from that account below, never from the host.
  const withheld = new Set(
    HOST_PASSTHROUGH_VARIABLES.filter(
      (name) => !passthrough.has(name) && !(ownHome && name === "HOME"),
    ),
  );
  // Under Strict the names the person let through to this agent (Settings ›
  // Providers & Models) join the profile's list, so a person who runs Strict
  // can still hand an agent their `GH_TOKEN`.
  const letThrough = strictLetThroughNames(input.ownChannels?.credentialPassThrough);
  const environment = strict
    ? Object.fromEntries(
        Object.entries(inherited).filter(
          ([key, value]) =>
            value !== undefined &&
            (passthrough.has(key) || letThrough.has(key) || key.startsWith("LC_")),
        ),
      )
    : Object.fromEntries(
        Object.entries(
          providerHostEnvironment(
            githubLaunchEnvironment(inherited, input.ownChannels?.github),
            acpAccountCredentials(profile, {
              managedHome: input.managedHome,
              executionPolicy: input.executionPolicy ?? "approval-gated",
            }),
          ),
        ).filter(([key]) => !withheld.has(key)),
      );
  // A host credential must never change which account a person selected.
  const excludes = profile.process.excludesAccountVariable;
  if (excludes)
    for (const key of Object.keys(environment)) if (excludes(key)) delete environment[key];
  const profileEnvironment = profile.process.environment({
    managedHome: input.managedHome,
    executionPolicy: input.executionPolicy ?? "approval-gated",
    ...(input.apiKey === undefined ? {} : { apiKey: input.apiKey }),
    ...(input.googleCloud === undefined ? {} : { googleCloud: input.googleCloud }),
    ownChannels: launchOwnChannels(strict, input.ownChannels),
    ...(input.version === undefined ? {} : { version: input.version }),
  });
  return {
    ...environment,
    ...(ownHome
      ? Object.fromEntries(
          Object.entries(profileEnvironment).filter(([name]) => !HOME_VARIABLES.has(name)),
        )
      : profileEnvironment),
    ...guards,
  };
}

/**
 * The variables a profile points at its managed home. A launch on the
 * person's own home leaves them as the host has them, so the agent's shell
 * commands find `~/.gitconfig`, `~/.ssh` and `~/.npmrc` as the person's do; a
 * profile's own variable for the agent's data folder (`GEMINI_CLI_HOME`,
 * `COPILOT_HOME`, `VIBE_HOME` and the like) still applies, and is what keeps
 * the agent's sessions in one place on either home.
 */
const HOME_VARIABLES: ReadonlySet<string> = new Set([
  "HOME",
  "XDG_CACHE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
]);

/**
 * Whether a launch keeps the person's own home instead of the profile's
 * managed one: outside Strict, where the session carries the person's own
 * setup (`acpLoadsAllOwnSetup`) and starts with no Octant sandbox (maintainer
 * decision, 2026-11-25). The managed home holds an agent's own configuration
 * back and is the one home folder Octant's sandbox opens for writing, so
 * Strict, a session whose person turned its setup off, and every confined
 * launch (Chat, Plan, a kept or chosen sandbox, a readiness check) keep it.
 *
 * One thread therefore alternates between the two homes (Plan then act, a
 * level that adds a sandbox, a thread older than this rule), and an agent
 * whose sessions follow `HOME` or an XDG folder cannot load on one home the
 * session it wrote on the other: the turn parks as a stale resume and the
 * thread can only be replaced. So a profile whose sessions follow the home
 * (`sessionsFollowHome`) keeps the managed home on every launch.
 *
 * A provider terminal has no sandbox policy object to pass, only whether
 * the thread chose one (`sandboxPolicySelected`).
 */
export function acpRunsOnOwnHome(input: {
  readonly profile: AcpProviderProfile;
  readonly mode: AcpSessionMode;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly strict?: boolean;
  readonly purpose?: "probe" | "session";
  readonly fullAccessSandbox?: boolean;
  readonly sandboxPolicy?: SandboxPolicySelection;
  readonly sandboxPolicySelected?: boolean;
  readonly nativeSetup?: ProviderNativeSetup;
}): boolean {
  return (
    input.profile.process.sessionsFollowHome !== true &&
    input.sandboxPolicy === undefined &&
    input.sandboxPolicySelected !== true &&
    input.fullAccessSandbox !== true &&
    input.purpose !== "probe" &&
    acpLoadsAllOwnSetup({ strict: input.strict, setup: input.nativeSetup }) &&
    (input.executionPolicy === "full-access" || acpStartsUnconfinedBelowFullAccess(input))
  );
}

// This entry point belongs to the same resolved installation. Never search
// PATH or a checkout for a program to receive the provider's environment.
function vibeCompanion(binaryPath: string): string | undefined {
  try {
    const entry = realpathSync(binaryPath);
    const ext = process.platform === "win32" ? ".exe" : "";
    if (basename(entry) !== "vibe-acp" + ext) return;
    const companion = join(dirname(entry), "vibe-app-server" + ext);
    const file = lstatSync(companion);
    if (!file.isFile() || file.uid !== statSync(entry).uid) return;
    return companion;
  } catch {
    return;
  }
}

// session/relocate belongs to Vibe's local app server. It shares the
// bounded JSON-RPC transport and the Plan launch, never an ACP session.
async function moveVibeChild(
  client: AcpClient,
  move: VibeRelocation,
  cwd: string,
): Promise<boolean> {
  if (!move.current() || move.childSessionId === move.sourceSessionId) return false;
  const initialized = await client.call("initialize", {
    clientInfo: { name: "octant", version: "1" },
  });
  if (
    !Schema.is(
      Schema.Struct({
        serverInfo: Schema.Struct({
          name: Schema.Literal("vibe-app-server"),
          version: Schema.Literal(move.version),
        }),
      }),
    )(initialized)
  )
    return false;
  await client.notify("initialized", {});
  const sessionId = move.childSessionId;
  const matches = (root: string, value: unknown) =>
    Schema.is(
      Schema.Struct({
        state: Schema.Struct({
          session: Schema.Struct({
            id: Schema.Literal(sessionId),
            parentSessionId: Schema.Literal(move.sourceSessionId),
            cwd: Schema.Literal(root),
            status: Schema.Struct({ type: Schema.Literal("idle") }),
            workspaceRoots: Schema.Array(Schema.String).check(Schema.isMaxLength(0)),
          }),
        }),
      }),
    )(value);
  const saved = await client.call("session/read", { sessionId, history: null, turns: null });
  if (!matches(move.sourceRoot, saved) || !move.current()) return false;
  const relocated = await client.call("session/relocate", { sessionId, cwd });
  return matches(cwd, relocated) && move.current();
}

interface ManagedConnection {
  readonly connection: AcpConnection | boolean;
  readonly terminate: () => Promise<void>;
}

function acquireConnection(
  profile: AcpProviderProfile,
  launch: AcpLaunchSpec,
  version: string,
  executionPolicy: ProviderExecutionPolicy,
  options: Required<Pick<AcpProcessOptions, "shutdownTimeoutMs" | "startupTimeoutMs">> &
    Pick<AcpProcessOptions, "onDiagnostic" | "stderrBytes">,
  clientCapabilities: AcpClientCapabilities | undefined,
  ownCleanup: (cleanup: () => Promise<void>) => void,
  onProcessStarted?: ProviderProcessStartedListener,
  sandboxPolicy?: SandboxPolicySelection,
  move?: VibeRelocation,
): Effect.Effect<ManagedConnection, ProviderFailure> {
  const name = profile.displayName;
  return Effect.callback<ManagedConnection, ProviderFailure>((resume) => {
    const child = spawn(launch.command, launch.args, {
      cwd: launch.cwd,
      detached: process.platform !== "win32",
      env: launch.environment,
      stdio: ["pipe", "pipe", "pipe"],
    });
    trackSandboxChild(sandboxPolicy, child);
    const boundedStderr = makeBoundedProviderStderr(options.stderrBytes);
    child.stderr.on("data", boundedStderr.append);
    const terminateGroup = makeTerminator(name, child, options.shutdownTimeoutMs);
    const acp = makeAcpClient({
      stdin: child.stdin,
      stdout: child.stdout,
      stderr: child.stderr,
      limits: {
        requestTimeoutMs: options.startupTimeoutMs,
        ...(options.stderrBytes === undefined ? {} : { stderrBytes: options.stderrBytes }),
      },
      onStderr: ({ capturedBytes, truncated }) => {
        if (capturedBytes === 0) return;
        try {
          options.onDiagnostic?.(
            `${name} runtime stderr captured (${capturedBytes} bytes${truncated ? ", truncated" : ""}).`,
          );
        } catch {
          // Diagnostic consumers cannot affect lifecycle.
        }
      },
    });
    const childExited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    let ownershipReady: Promise<void> = Promise.resolve();
    if (child.pid !== undefined && onProcessStarted !== undefined) {
      ownershipReady = onProcessStarted({ pid: child.pid, exited: childExited }).then(
        () => undefined,
      );
      void ownershipReady.catch(() => undefined);
    }
    let cleanupPromise: Promise<void> | undefined;
    let settled = false;
    const cleanup = () => {
      cleanupPromise ??= (async () => {
        const suppressStdinError = () => undefined;
        const removeStdinErrorSuppression = () => child.stdin.off("error", suppressStdinError);
        child.stdin.on("error", suppressStdinError);
        child.stdin.once("close", removeStdinErrorSuppression);
        try {
          await acp.close().catch(() => undefined);
          await Promise.race([childExited, wait(25)]);
          await terminateGroup();
        } finally {
          child.stdin.destroy();
        }
      })();
      return cleanupPromise;
    };
    ownCleanup(cleanup);
    const exited = Promise.race([
      childExited,
      acp.exited.catch((error: unknown) => Promise.reject(error)),
    ]).then(() => undefined);
    void exited.catch(() => undefined);
    const finishFailure = (providerFailure: ProviderFailure) => {
      if (settled) return;
      settled = true;
      child.off("error", onError);
      child.off("close", onEarlyExit);
      void cleanup().then(
        () => resume(Effect.fail(providerFailure)),
        () => resume(Effect.fail(failure("provider-failed", `${name} cleanup failed.`))),
      );
    };
    const onError = () =>
      finishFailure({
        ...failure("unavailable", `${name} ACP process could not be started.`),
        diagnostic: { stage: "launch", kind: "spawn-failed", detectedVersion: version },
      });
    const onEarlyExit = (exitCode: number | null, signal: NodeJS.Signals | null) =>
      finishFailure({
        ...failure("unavailable", `${name} ACP process exited during startup.`),
        diagnostic: {
          stage: "initialization",
          kind: exitCode === null ? "signaled" : "exited",
          ...(exitCode === null ? {} : { exitCode }),
          ...(signal === null ? {} : { signal }),
          detectedVersion: version,
          ...(boundedStderr.context() === undefined
            ? {}
            : { stderrContext: boundedStderr.context() }),
        },
      });
    child.once("error", onError);
    child.once("close", onEarlyExit);
    const initialize = () =>
      move
        ? moveVibeChild(acp, move, launch.cwd)
        : acp.initialize(
            {
              ...(clientCapabilities ?? {
                readTextFile: false,
                writeTextFile: false,
                terminal: false,
              }),
              ...(profile.kind === "mistral-vibe" &&
              acpReleaseClaim(profile.elicitationVersions, version) !== "absent"
                ? { elicitationForm: true }
                : {}),
            },
            profile.authentication.kind === "delegated-browser"
              ? { "browser-auth-delegated": true, "terminal-auth": false }
              : undefined,
          );
    void ownershipReady.then(
      () =>
        initialize().then(
          (initialized) => {
            if (settled || child.pid === undefined) return;
            if (typeof initialized !== "boolean" && !acpNegotiationAccepted(profile, initialized)) {
              finishFailure({
                ...failure("incompatible", `${name} ACP negotiation was incompatible.`),
                diagnostic: {
                  stage: "initialization",
                  kind: "protocol-failed",
                  detectedVersion: version,
                },
              });
              return;
            }
            settled = true;
            child.off("error", onError);
            child.off("close", onEarlyExit);
            resume(
              Effect.succeed({
                connection:
                  typeof initialized === "boolean"
                    ? initialized
                    : {
                        version:
                          version === UNKNOWN_ACP_VERSION
                            ? (initialized.agentInfo?.version ?? version)
                            : version,
                        pid: child.pid,
                        root: launch.cwd,
                        initialized,
                        acp,
                        exited,
                      },
                terminate: cleanup,
              }),
            );
          },
          (error: unknown) => {
            if (!(error instanceof AcpFailure) || error.kind !== "timeout") {
              void Promise.race([childExited, wait(25)]).then(() => {
                if (child.exitCode !== null || child.signalCode !== null) {
                  onEarlyExit(child.exitCode, child.signalCode);
                  return;
                }
                finishFailure({
                  ...failure("protocol", `${name} ACP initialization failed.`),
                  diagnostic: {
                    stage: "initialization",
                    kind: "protocol-failed",
                    detectedVersion: version,
                    ...(boundedStderr.context() === undefined
                      ? {}
                      : { stderrContext: boundedStderr.context() }),
                  },
                });
              });
              return;
            }
            finishFailure({
              ...failure("unavailable", `${name} ACP initialization timed out.`),
              diagnostic: {
                stage: "initialization",
                kind: "timed-out",
                detectedVersion: version,
                ...(boundedStderr.context() === undefined
                  ? {}
                  : { stderrContext: boundedStderr.context() }),
              },
            });
          },
        ),
      () => finishFailure(failure("unavailable", `${name} process receipt is unavailable.`)),
    );
    return cleanupEffect(name, async () => {
      if (!settled) settled = true;
      child.off("error", onError);
      child.off("close", onEarlyExit);
      await cleanup();
    });
  });
}

/**
 * Vibe 3.2.0 writes both ACP selectors (model and thinking) to the user's
 * config.toml. Its session-only setter isn't exposed over ACP, and a session
 * pin wins over VIBE_ACTIVE_MODEL. Give each process its own writable config
 * while keeping the same sign-in, native setup and logs/session store. The
 * process scope follows a retained session and closes after the child exits.
 */
function isolateVibeSettings(launch: AcpLaunchSpec, managedHome: string) {
  const unavailable = () =>
    failure("invalid-configuration", "Mistral Vibe could not isolate this session's settings.");
  return Effect.gen(function* () {
    const profile = launch.environment.VIBE_HOME;
    if (!profile || !isAbsolute(profile)) return yield* Effect.fail(unavailable());
    const home = yield* Effect.acquireRelease(
      Effect.try({
        try: () => mkdtempSync(join(managedHome, ".vibe-settings-")),
        catch: unavailable,
      }),
      (directory) => Effect.sync(() => rmSync(directory, { recursive: true, force: true })),
    );
    return yield* Effect.try({
      try: () => {
        // A first session must survive this temporary directory too.
        mkdirSync(join(profile, "logs"), { recursive: true, mode: 0o700 });
        for (const entry of readdirSync(profile, { withFileTypes: true })) {
          const name = entry.name;
          const source = join(profile, name);
          const destination = join(home, name);
          // Its file locks are keyed by the resolved config path. A shared
          // lock directory would leak one lock per process into the profile.
          if (name === "locks" || name.startsWith(".vibe-settings-")) continue;
          if (name.toLowerCase() === "config.toml") {
            // The host must not copy a protected or redirected file into
            // the process's account. Vibe resolves symlinks before writing.
            if (!entry.isFile() || personProtectsPath(source, process.platform)) throw new Error();
            const fd = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW);
            try {
              if (!fstatSync(fd).isFile()) throw new Error();
              writeFileSync(destination, readFileSync(fd), { flag: "wx", mode: 0o600 });
            } finally {
              closeSync(fd);
            }
          } else if (process.platform === "win32" && !entry.isDirectory()) {
            // A file symlink needs elevation on a standard Windows account.
            linkSync(source, destination);
          } else {
            symlinkSync(source, destination, entry.isDirectory() ? "junction" : "file");
          }
        }
        return { ...launch, environment: { ...launch.environment, VIBE_HOME: home } };
      },
      catch: unavailable,
    });
  });
}

export function makeAcpProcessLive(options: AcpProcessOptions = {}): AcpProcessPort {
  const platform = options.platform ?? process.platform;
  const confinement = options.confinement ?? makeAcpConfinementLive({ platform });
  const inheritedEnvironment = options.inheritedEnvironment ?? process.env;
  const startupTimeoutMs = options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
  const local = {
    start: (input: AcpProcessStartInput, move?: VibeRelocation) =>
      Effect.gen(function* () {
        const { profile } = input;
        // On Windows the launch is decided from its own authority before
        // anything runs; an admitted one reads its version unconfined, as it
        // then runs, and takes no proxy or server folder, having no Octant
        // wall to hold them to.
        const windows =
          platform === "win32"
            ? acpWindowsLaunch(input, options.windowsCatalogUnconfined?.() === true)
            : undefined;
        if (windows?.status === "refused") {
          return yield* Effect.fail(failure("incompatible", windows.reason));
        }
        const probe = yield* probeAcpBinary(profile, input.binaryPath, {
          inheritedEnvironment,
          shutdownTimeoutMs,
          ...(input.onProcessStarted === undefined
            ? {}
            : { onProcessStarted: input.onProcessStarted }),
          ...(windows === undefined
            ? options.versionProbeConfinement === undefined
              ? {}
              : { confinement: options.versionProbeConfinement }
            : {
                confinement: windowsUnconfinedLaunch({
                  displayName: profile.displayName,
                  environment: inheritedEnvironment,
                }),
              }),
        });
        const environmentStrict = !(
          input.strict === false &&
          input.fullAccessSandbox !== true &&
          input.sandboxPolicy === undefined
        );
        // A sandboxed launch outside Strict takes the fixed list and closed
        // channels, but the let-through names are Strict's alone, so the
        // thread's own Strict value decides the list first.
        const ownChannels = launchOwnChannels(
          environmentStrict,
          launchOwnChannels(input.strict !== false, input.ownChannels),
        );
        const environment = sanitizeAcpEnvironment(profile, inheritedEnvironment, {
          managedHome: input.managedHome,
          executionPolicy: input.executionPolicy,
          mode: input.mode,
          ...(input.apiKey === undefined ? {} : { apiKey: input.apiKey }),
          ...(input.googleCloud === undefined ? {} : { googleCloud: input.googleCloud }),
          ...(input.nativeSetup === undefined ? {} : { nativeSetup: input.nativeSetup }),
          ...(environmentStrict ? {} : { strict: false }),
          ownChannels,
          ...(acpRunsOnOwnHome({ ...input, profile }) ? { ownHome: true } : {}),
          version: probe.version,
        });
        const wall = acpWallPolicy(input);
        const profileHosts = profile.runtimeHosts?.(input);
        const network =
          wall === "full-access" ||
          windows !== undefined ||
          acpStartsUnconfinedBelowFullAccess({ ...input, profile })
            ? undefined
            : yield* acquireProviderRuntimeNetwork(options.runtimeNetwork, {
                ...(input.sandboxPolicy === undefined
                  ? {}
                  : { sandboxPolicy: input.sandboxPolicy }),
                runtime: "acp",
                profileId: profile.kind,
                root: input.root,
                executionPolicy: wall,
                loopbackPorts: input.loopbackPorts ?? [],
                environment,
                ...(profileHosts === undefined || profileHosts.length === 0
                  ? {}
                  : { profileHosts }),
              });
        const servers =
          input.purpose === "probe" || windows !== undefined
            ? undefined
            : yield* acquireProviderServerAccess(
                input.sandboxPolicy?.policy.hostServices === "blocked"
                  ? undefined
                  : options.serverAccess,
                {
                  root: input.root,
                  executionPolicy: wall,
                },
              );
        const binaryPath = move === undefined ? input.binaryPath : vibeCompanion(input.binaryPath);
        if (
          binaryPath === undefined ||
          (move &&
            (profile.kind !== "mistral-vibe" ||
              input.mode !== THREAD_ROUTE.checkout ||
              input.executionPolicy !== "plan" ||
              input.purpose !== "session" ||
              probe.version !== move.version ||
              acpReleaseClaim(profile.forkVersions, probe.version) !== "reviewed" ||
              !move.current()))
        )
          return false;
        if (
          platform === "darwin" &&
          profile.process.spawnsBundledNodeDaemon === true &&
          releaseAtLeast(probe.version, GROK_UNIFIED_DAEMON_FLOOR) &&
          (input.executionPolicy === "plan" ||
            input.mode === THREAD_ROUTE.text ||
            wall !== "full-access")
        ) {
          const grokHome =
            environment.GROK_HOME ??
            (profile.process.hostAuthentication?.kind === "directory"
              ? profile.process.hostAuthentication.defaultPath
              : undefined);
          if (grokHome !== undefined) {
            yield* ensureGrokRuntimeUnpacked({
              binaryPath,
              profileHome: grokHome,
              inheritedEnvironment,
              createProfileHome: environment.GROK_HOME !== undefined,
            });
          }
        }
        const launch = yield* confinement.prepare({
          profile,
          binaryPath,
          root: input.root,
          ...(input.extraFolders === undefined ? {} : { extraFolders: input.extraFolders }),
          ...(input.readOnlyFolders === undefined
            ? {}
            : { readOnlyFolders: input.readOnlyFolders }),
          managedHome: input.managedHome,
          mode: input.mode,
          executionPolicy: input.executionPolicy,
          ...(input.fullAccessSandbox === true ? { fullAccessSandbox: true } : {}),
          ...(input.sandboxPolicy === undefined ? {} : { sandboxPolicy: input.sandboxPolicy }),
          ...(input.strict === false ? { strict: false } : {}),
          ownChannels,
          version: probe.version,
          ...(input.purpose === undefined ? {} : { purpose: input.purpose }),
          ...(input.apiKey === undefined && input.googleCloud === undefined
            ? {}
            : { octantSignIn: true }),
          ...(input.googleCloud === undefined ? {} : { agentPlatformSignIn: true }),
          environment,
          ...(input.loopbackPorts === undefined ? {} : { loopbackPorts: input.loopbackPorts }),
          ...(network === undefined ? {} : { network }),
          ...(servers === undefined ? {} : { servers }),
          ...(input.nativeSetup === undefined ? {} : { nativeSetup: input.nativeSetup }),
        });
        const sessionLaunch =
          profile.kind === "mistral-vibe" &&
          acpReleaseClaim(profile.modelSwitchVersions, probe.version) !== "absent"
            ? yield* isolateVibeSettings(launch, input.managedHome)
            : launch;
        let terminate: (() => Promise<void>) | undefined;
        const managed = yield* Effect.acquireRelease(
          acquireConnection(
            profile,
            sessionLaunch,
            probe.version,
            input.executionPolicy,
            {
              shutdownTimeoutMs,
              startupTimeoutMs,
              ...(options.onDiagnostic === undefined ? {} : { onDiagnostic: options.onDiagnostic }),
              ...(options.stderrBytes === undefined ? {} : { stderrBytes: options.stderrBytes }),
            },
            input.clientCapabilities,
            (cleanup) => {
              terminate = cleanup;
            },
            input.onProcessStarted,
            input.sandboxPolicy,
            move,
          ),
          () =>
            terminate === undefined ? Effect.void : cleanupEffect(profile.displayName, terminate),
          { interruptible: true },
        );
        return managed.connection;
      }),
  };
  return {
    start: (input) =>
      local
        .start(input)
        .pipe(
          Effect.flatMap((result) =>
            typeof result === "boolean"
              ? Effect.fail(failure("incompatible", "Expected an ACP connection."))
              : Effect.succeed(result),
          ),
        ),
    prepareAccountSignIn: ({ kind, binaryPath, managedHome }) =>
      Effect.gen(function* () {
        if (platform === "win32" && !options.windowsCatalogUnconfined?.()) {
          return yield* Effect.fail(failure("incompatible", WINDOWS_SANDBOX_MISSING_REASON));
        }
        // Use the same account, filesystem and network boundary as a connection
        // check. The login process speaks only to the user, never JSON-RPC.
        if (kind !== "antigravity" && !supportsIsolatedAcpSignIn(kind, platform)) {
          return yield* Effect.fail(
            failure(
              "unsupported",
              "This computer cannot sign in to this separate account in Octant.",
            ),
          );
        }
        const account = accountAcpProfile(
          kind,
          kind === "antigravity" ? "isolated-google" : "isolated-account",
        );
        const profile = {
          ...account,
          process: {
            ...account.process,
            args: () => accountSignInArgs(kind, managedHome),
          },
        };
        const environment = {
          ...sanitizeAcpEnvironment(profile, inheritedEnvironment, {
            managedHome,
            executionPolicy: "plan",
          }),
          // Kilo pins the storage backend on first sign-in. Later launches
          // follow that choice in the account's own XDG data directory.
          ...(kind === "kilo" ? { KILO_ACCOUNT_BACKEND: "file" } : {}),
          ...(kind === "kimi-code" ? { COLUMNS: "512", NO_COLOR: "1" } : {}),
        };
        const profileHosts = profile.runtimeHosts?.({});
        const network =
          platform === "win32"
            ? undefined
            : yield* acquireProviderRuntimeNetwork(options.runtimeNetwork, {
                runtime: "acp",
                profileId: profile.kind,
                ...(profileHosts?.length ? { profileHosts } : {}),
                root: managedHome,
                executionPolicy: "plan",
                loopbackPorts: [],
                environment,
              });
        return yield* confinement.prepare({
          profile,
          binaryPath,
          managedHome,
          root: managedHome,
          mode: THREAD_ROUTE.checkout,
          executionPolicy: "plan",
          purpose: "probe",
          environment,
          ...(network === undefined ? {} : { network }),
        });
      }),
    prepareGrokPlanUsage: ({ binaryPath, managedHome, isolated }) =>
      Effect.gen(function* () {
        const account = accountAcpProfile("grok", isolated ? "isolated-account" : "subscription");
        const usageProfile: AcpProviderProfile = {
          ...account,
          process: {
            ...account.process,
            args: () => ["usage", "--json"],
          },
        };
        const buildUsageEnvironment = (version?: string): NodeJS.ProcessEnv => {
          const sanitized = sanitizeAcpEnvironment(usageProfile, inheritedEnvironment, {
            managedHome,
            executionPolicy: "plan",
            ...(version === undefined ? {} : { version }),
          });
          for (const key of Object.keys(sanitized)) {
            if (GROK_ACCOUNT_VARIABLE_PATTERN.test(key)) delete sanitized[key];
          }
          return {
            ...sanitized,
            NO_COLOR: "1",
            TERM: "dumb",
            ...(isolated ? { GROK_HOME: join(managedHome, ".grok") } : {}),
          };
        };
        if (platform === "win32") {
          const grokHome = isolated
            ? join(managedHome, ".grok")
            : account.process.hostAuthentication?.kind === "directory"
              ? account.process.hostAuthentication.defaultPath
              : join(homedir(), ".grok");
          const environment: NodeJS.ProcessEnv = {
            ...buildUsageEnvironment(),
            GROK_HOME: grokHome,
          };
          const program = resolveWindowsProviderProgram({
            displayName: account.displayName,
            executable: binaryPath,
            args: ["usage", "--json"],
            environment,
          });
          if (program.status === "refused") {
            return yield* Effect.fail(failure("invalid-configuration", program.message));
          }
          return {
            command: program.command,
            args: program.args,
            cwd: tmpdir(),
            environment,
          };
        }
        const probe = yield* probeAcpBinary(account, binaryPath, {
          inheritedEnvironment,
          shutdownTimeoutMs,
          ...(options.versionProbeConfinement === undefined
            ? {}
            : { confinement: options.versionProbeConfinement }),
        });
        if (!releaseAtLeast(probe.version, GROK_UNIFIED_DAEMON_FLOOR)) {
          return yield* Effect.fail(
            failure("unavailable", "Grok Build plan usage requires Grok Build 2.0 or newer."),
          );
        }
        const environment = buildUsageEnvironment(probe.version);
        if (platform === "darwin") {
          const grokHome = isolated
            ? join(managedHome, ".grok")
            : account.process.hostAuthentication?.kind === "directory"
              ? account.process.hostAuthentication.defaultPath
              : undefined;
          if (grokHome !== undefined) {
            yield* ensureGrokRuntimeUnpacked({
              binaryPath,
              profileHome: grokHome,
              inheritedEnvironment,
              createProfileHome: isolated,
            });
          }
        }
        const profileHosts = usageProfile.runtimeHosts?.({});
        const network = yield* acquireProviderRuntimeNetwork(options.runtimeNetwork, {
          runtime: "acp",
          profileId: usageProfile.kind,
          ...(profileHosts?.length ? { profileHosts } : {}),
          root: managedHome,
          executionPolicy: "plan",
          loopbackPorts: [],
          environment,
        });
        return yield* confinement.prepare({
          profile: usageProfile,
          binaryPath,
          managedHome,
          root: managedHome,
          mode: THREAD_ROUTE.checkout,
          executionPolicy: "plan",
          purpose: "probe",
          version: probe.version,
          environment,
          ...(network === undefined ? {} : { network }),
        });
      }),
    relocateVibeSession: (input) =>
      Effect.scoped(local.start(input, input.move)).pipe(
        Effect.map((result) => result === true),
        Effect.catch(() => Effect.succeed(false)),
      ),
  };
}

function accountSignInArgs(kind: AcpAccountSignInKind, home: string): readonly string[] {
  switch (kind) {
    case "antigravity":
      return ["acp", "--login", "--disable-telemetry", "--gemini-dir", join(home, ".gemini")];
    case "grok":
      return ["login", "--device-auth"];
    case "kimi-code":
      return ["login"];
    case "kilo":
      return ["account", "login", "--device"];
    case "devin":
      return ["auth", "login", "--force-manual-token-flow", "--process-model", "in-process"];
  }
}

function pathExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}
