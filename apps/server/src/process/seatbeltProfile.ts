import { macosSandboxScopeLaunchArguments } from "./macosSandboxScope";
import { pinLinuxLaunch } from "./linuxPinnedLaunch";
import {
  linuxMediationProductionAvailable,
  prepareLinuxMediatedLaunch,
} from "./linuxMediationProduction";
import { prepareMacosSandboxScope } from "./macosSandboxScope";
import {
  recordSandboxLaunch,
  sandboxAuthorityDirectory,
  sandboxSelectionIsCurrent,
  sandboxNetworkSnapshot,
  sandboxToolPolicy,
  sandboxToolNetwork,
  sandboxNetworkLimitsOn,
} from "./sandboxRuntimePolicy";
/**
 * Shared confinement builder for Octant-spawned tool and provider subprocesses.
 *
 * Tool launchers that execute arbitrary code — Code terminal shells
 * (`terminalProcessPort`; design doc historically named `shellService`), the
 * project-confined test runner, and Git helpers — must prepare launches through
 * this module so policies cannot drift. On macOS this is the Seatbelt
 * `sandbox-exec` profile; on Linux it is a rootless Bubblewrap namespace.
 * Missing the platform runtime fails closed; there is no unconfined fallback.
 *
 * Network egress is materialized as OS `none`, `allow`, or `proxied`. Seatbelt
 * cannot name hosts, so `proxied` opens only the launch's own loopback proxy
 * port and the host's egress proxy holds the per-host rules.
 *
 * Native macOS sandbox-exec probes remain packaged/native validation evidence;
 * Linux CI covers profile string generation and Bubblewrap launch construction.
 */
import { createHash } from "node:crypto";
import type { SandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import {
  compileSandboxLaunchPolicy,
  type SandboxLaunchPolicyReceipt,
  type SandboxLaunchPolicyRefusal,
} from "./sandboxLaunchPolicy";
import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  openSync,
  readdirSync,
  readlinkSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { homedir, release } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { buildBubblewrapLaunch, DEFAULT_BWRAP_PATH } from "./linuxConfinement";
import { processConfinementAccountRoots } from "./processConfinementAccountRoots";
import {
  protectedAtLevel,
  threadSecretGuardEntries,
  threadSecretSeatbeltRules,
  secretGuardEntries,
  secretGuardPersonRules,
  secretGuardSeatbeltRules,
} from "./secretGuard";
import type { OsNetworkEgress } from "./threadEgressPolicy";
import { pinnedRecipientAdmission } from "./pinnedRecipientAdmission";
import {
  buildWindowsConfinedLaunch,
  type UnverifiedWindowsConfinementOptions,
  type WindowsConfinementOptions,
} from "./windowsConfinement";

export class ProcessConfinementError extends Error {
  override readonly name = "ProcessConfinementError";

  constructor(
    readonly reason: "incompatible" | "invalid-configuration",
    message: string,
    /**
     * Names the one refusal whose cause is safe to show a person and which they
     * can fix themselves. Every other message here may carry paths or launch
     * detail, so a caller that shows text must key on this, never on `message`.
     */
    readonly userFixable?: "linux-bubblewrap-missing",
    readonly policyRefusal?: SandboxLaunchPolicyRefusal,
  ) {
    super(message);
  }
}

export interface SeatbeltProfileInput {
  readonly sandboxProviderChannel?: boolean;
  readonly policyBlockHostServices?: boolean;
  readonly policyReadOnlyRoots?: ReadonlyArray<string>;
  /**
   * Read-only roots that must stay strictly read-only even without a compiled
   * `sandboxPolicy` (used by Windows Strict phase 1 to refuse a read-only grant
   * beneath a writable grant).
   */
  readonly explicitReadOnlyRoots?: ReadonlyArray<string>;
  /** Folder grants never become provider sign-in exemptions. */
  readonly policyFolderRoots?: ReadonlyArray<string>;
  /** The bound filesystem root the process starts in and may write (unless writeBoundRoot is false). */
  readonly boundRoot: string;
  /**
   * A Project's extra folders. Each gets exactly the bound root's grant: read,
   * write when `writeBoundRoot` allows it, and the same trailing write denial
   * when it does not, so a Plan or Chat launch cannot write one through an
   * ancestor grant either.
   */
  readonly extraBoundRoots?: ReadonlyArray<string>;
  /** Private temporary directory the process may write. */
  readonly temporaryDirectory: string;
  /** Extra write roots (provider managed homes). Bound root + temp remain the tool baseline. */
  readonly additionalWriteRoots?: ReadonlyArray<string>;
  readonly readRoots?: ReadonlyArray<string>;
  readonly networkEgress: OsNetworkEgress;
  readonly allowProcessExec?: boolean;
  readonly allowProcessFork?: boolean;
  /**
   * Programs that stay executable when `allowProcessExec` is false: the
   * confined program itself and its script interpreter. See
   * {@link confinedExecutableExecPaths}.
   */
  readonly execAllowPaths?: ReadonlyArray<string>;
  readonly allowFileReadStar?: boolean;
  readonly writeBoundRoot?: boolean;
  /**
   * Whether this process drives the iOS Simulator.
   *
   * `simctl` reaches CoreSimulatorService over XPC, and the service reaches
   * back into the caller for the device set. Under a deny-default profile the
   * connection is refused and every simulator command fails with "connection
   * became invalid" — measured on this host, see the comment at the rule.
   */
  readonly allowSimulatorControl?: boolean;
  /**
   * Whether the launch's processes may not call `setsid()`. Stopping a
   * terminal, language server, or debug adapter ends its process group, and a
   * child that started a session of its own left that group and outlived the
   * stop. Linux needs no rule: the capsule's PID namespace ends with it.
   */
  readonly refuseNewSession?: boolean;
  /**
   * Extra read denials kept alongside the defaults instead of replacing them.
   *
   * Use this for a shared parent whose siblings belong to other authority
   * scopes: the deny covers the whole subpath, including directories created
   * after this profile was generated, and the caller's own read/write roots
   * beneath it are re-allowed by the later allow rules.
   */
  readonly additionalDenyReadPaths?: ReadonlyArray<string>;
  /**
   * Extra write denials emitted after the bound-root and temporary-directory
   * grants and before `additionalWriteRoots`.
   *
   * A shared parent that happens to sit under the temporary directory is
   * otherwise writable through that ancestor grant, so denying the subpath here
   * and re-allowing this launch's own directory below keeps sibling scopes
   * unreachable for writes as well as reads.
   */
  readonly additionalDenyWritePaths?: ReadonlyArray<string>;
  /**
   * Directories denied read and write AFTER every shared grant — the bound
   * root, the launch's `cwd` read root, and the temporary directory.
   *
   * Use for a host-private directory a launch could otherwise reach through
   * an ancestor: a project bound to the data directory's parent re-allows
   * the whole subtree through its `cwd` read root, so a grant-level
   * omission is not enough. Only a directory this launch carries as an
   * `additionalWriteRoots` entry is re-allowed after the denial.
   */
  readonly isolatedRoots?: ReadonlyArray<string>;
  readonly privateHomeAllowPaths?: ReadonlyArray<string>;
  /**
   * The launching runtime's own account paths, whose sign-in the secret guard
   * leaves readable. The read and write roots other than the bound root and
   * the temporary directory count as own too: a launch is granted its own
   * account home by name.
   */
  readonly ownAccountPaths?: ReadonlyArray<string>;
  /** Fixed credential recipients never inherit a provider's own-account exemption. */
  readonly ownAccountAccess?: "none";
  /**
   * Which protected files the launch is refused. Absent is every one on the
   * list. `provider-sign-ins` refuses only other providers' sign-ins: a
   * provider runtime outside Strict reads and writes the rest with its own
   * tools, as it does on its own, and a confined launch never reads another
   * provider's stored sign-in (Architecture: "Octant adds no restrictions of
   * its own unless Strict is on").
   */
  readonly protectedFiles?: "provider-sign-ins";
  readonly extraRules?: ReadonlyArray<string>;
  readonly homeDirectory?: string;
  readonly usersDirectory?: string;
}

export interface WrapCommandInSandboxExecInput {
  readonly sandboxPath: string;
  readonly profile: string;
  readonly executable: string;
  readonly args: ReadonlyArray<string>;
}

export interface ConfinedProcessLaunch {
  readonly environment?: Readonly<Record<string, string>>;
  readonly policyReceipt?: SandboxLaunchPolicyReceipt;
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  /** Records the spawned launcher PID on a durable Windows pre-ACL lease. */
  readonly onSpawned?: (pid: number) => void;
  /** Runs verified post-exit cleanup for a Windows confined launch. */
  readonly verifyCleanup?: () => Promise<void>;
}

export interface ProcessConfinementPrepareInput {
  /** Host-planner selection only; no repository or model-controlled policy source. */
  readonly sandboxPolicy?: SandboxPolicySelection;
  /** Materialized by the policy compiler; denied writes follow every grant. */
  readonly sandboxProviderChannel?: boolean;
  readonly policyBlockHostServices?: boolean;
  readonly policyReadOnlyRoots?: ReadonlyArray<string>;
  /**
   * Read-only roots that must stay strictly read-only even without a compiled
   * `sandboxPolicy` (used by Windows Strict phase 1 to refuse a read-only grant
   * beneath a writable grant).
   */
  readonly explicitReadOnlyRoots?: ReadonlyArray<string>;
  /** Folder grants never become provider sign-in exemptions. */
  readonly policyFolderRoots?: ReadonlyArray<string>;
  readonly executable: string;
  readonly args: ReadonlyArray<string>;
  /** Fixed host code rechecks this recipient after credential-tool authentication. */
  readonly recipientAdmission?: Readonly<{ digest: string; identity: string }>;
  readonly boundRoot: string;
  /** See {@link SeatbeltProfileInput.extraBoundRoots}; Bubblewrap binds them as it binds the root. */
  readonly extraBoundRoots?: ReadonlyArray<string>;
  readonly temporaryDirectory: string;
  readonly networkEgress: OsNetworkEgress;
  readonly additionalWriteRoots?: ReadonlyArray<string>;
  readonly readRoots?: ReadonlyArray<string>;
  /**
   * Linux only: single files the capsule binds read-only although the secret
   * guard lists them, never their folder and never a write. macOS callers
   * grant the same with a literal read rule after the guard's denials.
   */
  readonly guardedReadFiles?: ReadonlyArray<string>;
  /** PATH-style string used to resolve `#!/usr/bin/env` interpreters for this launch. */
  readonly interpreterSearchPath?: string;
  readonly allowProcessExec?: boolean;
  readonly allowProcessFork?: boolean;
  /**
   * Linux only: keep the capsule's private `/tmp` and `/var/tmp` tmpfs mounts
   * read-only once child binds (such as a private `temporaryDirectory`) are
   * mounted beneath them, so writes stay strictly inside `temporaryDirectory`.
   * Ignored when `temporaryDirectory` itself is `/tmp` or `/var/tmp`, and on macOS.
   */
  readonly readOnlySharedTemporaryRoots?: boolean;
  /**
   * Linux only: environment variable names passed to Bubblewrap `--unsetenv`
   * before starting the payload (for example `PWD`, which `/bin/sh` injects
   * when opening a `--seccomp` filter descriptor). Ignored on macOS.
   */
  readonly unsetEnv?: ReadonlyArray<string>;
  /**
   * Linux only: the launch starts Bubblewrap capsules of its own (a Plan
   * turn's shell commands, see `linuxPlanShellCapsule`). The kernel refuses a
   * nested capsule's `/proc` while anything covers part of this one, so this
   * capsule leaves `/proc/sys` uncovered and each nested capsule covers its
   * own. Ignored on macOS.
   */
  readonly startsNestedCapsules?: boolean;
  readonly allowFileReadStar?: boolean;
  readonly writeBoundRoot?: boolean;
  /** See {@link SeatbeltProfileInput.allowSimulatorControl}. */
  readonly allowSimulatorControl?: boolean;
  /** See {@link SeatbeltProfileInput.refuseNewSession}. */
  readonly refuseNewSession?: boolean;
  /** See {@link SeatbeltProfileInput.additionalDenyReadPaths}. */
  readonly additionalDenyReadPaths?: ReadonlyArray<string>;
  /** See {@link SeatbeltProfileInput.additionalDenyWritePaths}. */
  readonly additionalDenyWritePaths?: ReadonlyArray<string>;
  /** See {@link SeatbeltProfileInput.isolatedRoots}. */
  readonly isolatedRoots?: ReadonlyArray<string>;
  readonly privateHomeAllowPaths?: ReadonlyArray<string>;
  /** See {@link SeatbeltProfileInput.ownAccountPaths}. */
  readonly ownAccountPaths?: ReadonlyArray<string>;
  /** See {@link SeatbeltProfileInput.ownAccountAccess}. */
  readonly ownAccountAccess?: "none";
  /** See {@link SeatbeltProfileInput.protectedFiles}. */
  readonly protectedFiles?: "provider-sign-ins";
  readonly extraRules?: ReadonlyArray<string>;
  /**
   * Whether this launch is an interactive shell on a pseudo-terminal, and where
   * its Octant-owned shell state lives. Each platform grants what its own
   * shell needs; callers never pass Seatbelt text for it.
   */
  readonly terminal?: Readonly<{ shellStateDirectory: string }>;
  /**
   * Linux `proxied` only: the forwarder also listens on this Unix socket,
   * which sits in a folder the launch writes, and relays each connection the
   * host opens there to `port` on loopback inside the capsule's own network
   * namespace, and nowhere else. A debug session's child connection uses it;
   * the private namespace otherwise hides that loopback from the host. macOS
   * refuses it: there the host reaches a port the profile opens on loopback.
   */
  readonly inboundRelay?: Readonly<{ socketPath: string; port: number }>;
  /**
   * Linux `proxied` only: loopback ports inside the capsule the forwarder
   * also listens on, each carried to the same port on the host's loopback
   * through the launch's proxy as a `CONNECT 127.0.0.1:<port>`, so the
   * proxy's decision and records cover it. A provider runtime's tool bridge
   * uses it. macOS refuses it: there the profile opens the host port itself.
   */
  readonly loopbackRelayPorts?: ReadonlyArray<number>;
  /**
   * Linux `proxied` only: loopback ports inside the capsule the forwarder
   * also listens on, each carried byte for byte to its host Unix socket, a
   * relay to one registered server's address. The socket's folder must be a
   * read root. A harness command's `ssh` uses it. macOS refuses it: there the
   * profile opens the host relay's port itself.
   */
  readonly serverRelays?: ReadonlyArray<Readonly<{ port: number; socketPath: string }>>;
}

export interface ProcessConfinementPort {
  readonly prepare: (input: ProcessConfinementPrepareInput) => ConfinedProcessLaunch;
}

export interface ProcessConfinementOptions {
  readonly platform?: NodeJS.Platform;
  /** Override the runtime path: `sandbox-exec` on macOS, `bwrap` on Linux. */
  readonly sandboxPath?: string;
  /**
   * Linux only: static `octant-sandbox-launch` helper mounted inside the
   * Bubblewrap capsule for `--exec-only` Landlock executable admission when
   * `allowProcessExec` is `false`.
   */
  readonly execOnlyHelperPath?: string;
  readonly homeDirectory?: string;
  readonly usersDirectory?: string;
  /** `PATH` used to resolve a `#!/usr/bin/env` interpreter; defaults to the host's. */
  readonly interpreterSearchPath?: string;
  /**
   * Opts a `win32` port into the Windows AppContainer launcher, which has not
   * been verified on real Windows with a real provider. Without it every
   * Windows launch is refused, as it was before the launcher existed.
   */
  readonly windowsConfinement?: WindowsConfinementOptions;
  readonly unverifiedWindowsConfinement?: UnverifiedWindowsConfinementOptions;
}

export interface RequireSandboxExecInput {
  readonly platform: NodeJS.Platform;
  readonly sandboxPath: string;
}

export interface PrivateHomeDenyReadRulesInput {
  readonly allowedPaths: ReadonlyArray<string>;
  readonly homeDirectory?: string;
  readonly usersDirectory?: string;
}

export const DEFAULT_SANDBOX_PATH = "/usr/bin/sandbox-exec";

/** Where a server Project's shared SSH connections keep their control sockets. */
export const SERVER_CONTROL_SOCKET_PREFIX = "/tmp/octant-ssh-";

/**
 * A control socket runs commands on a registered server with no Shield
 * decision, so no confined launch may open one, move it, or link it, network
 * or not. Measured on macOS 27 with `(allow network*)`: `nc -U` reached a
 * socket under a read- and write-denied subpath, so the connect itself is
 * denied; and a launch that could write `/tmp` renamed the socket out of the
 * folder and connected by its new name, so the folder's files are denied too.
 * These come last in a profile, so no later allow reopens them.
 */
export const SEATBELT_DENY_SERVER_CONTROL_SOCKETS: ReadonlyArray<string> = [
  `(deny network-outbound (remote unix-socket (path-regex #"^/private${SERVER_CONTROL_SOCKET_PREFIX}")))`,
  `(deny file-read* file-write* (regex #"^/private${SERVER_CONTROL_SOCKET_PREFIX}"))`,
];
/**
 * Paths that must remain unreadable even for toolchain launches that need the
 * broad `file-read*` rule. The latter is a compatibility escape hatch for
 * runtimes such as Git and provider CLIs, not authority to inspect credentials
 * or the host's private system state. Exact launch roots are re-allowed below
 * these denials, so legitimate project/runtime reads remain available.
 */
const DEFAULT_DENY_READ_PATHS = [
  "/Volumes",
  "/Network",
  "/etc/ssh",
  "/var/root",
  "/Library/Keychains",
  "/private",
] as const;
const SYSTEM_TLS_PUBLIC_FILES = [
  "/private/etc/ssl/openssl.cnf",
  "/private/etc/ssl/x509v3.cnf",
  "/private/etc/ssl/cert.pem",
] as const;
const SYSTEM_TLS_CA_DIRECTORY = "/private/etc/ssl/certs";
const MAX_PRIVATE_DENY_RULES = 4_096;

export function escapeSeatbeltPath(path: string): string {
  return path.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
}

export function seatbeltAllowRule(operation: "file-read*" | "file-write*", path: string): string {
  return `(allow ${operation} (subpath "${escapeSeatbeltPath(path)}"))`;
}

/**
 * One exact path, for host state a tool must read but that lives beneath a
 * denied ancestor. `xcode-select` resolves the developer directory through
 * `/private/var/select/developer_dir`, and the profile denies `/private`, so a
 * subject path allowance is the narrowest way to let it answer.
 */
export function seatbeltAllowLiteralReadRule(path: string): string {
  return `(allow file-read* (literal "${escapeSeatbeltPath(path)}"))`;
}

/**
 * Metadata for one directory, for a tool that canonicalises a path whose
 * ancestors sit beneath a denied subtree. It grants stat and nothing else:
 * neither the directory's listing nor the files inside become readable.
 */
export function seatbeltAllowLiteralMetadataRule(path: string): string {
  return `(allow file-read-metadata (literal "${escapeSeatbeltPath(path)}"))`;
}

export function seatbeltDenyRule(operation: "file-read*" | "file-write*", path: string): string {
  return `(deny ${operation} (subpath "${escapeSeatbeltPath(path)}"))`;
}

/**
 * One named Mach service, for a tool that must reach a daemon over XPC the
 * deny-default profile hides. `xcodebuild test` holds a no-idle-sleep
 * assertion through `com.apple.PowerManagement.control` for the whole run,
 * and without the lookup the call aborts the action outright.
 */
export function seatbeltAllowMachLookupRule(name: string): string {
  return `(allow mach-lookup (global-name "${escapeSeatbeltPath(name)}"))`;
}

/**
 * Every file matching one POSIX regex, read and written, for host state whose
 * name is minted per boot. `xcodebuild test` reaches the test runner over a
 * unix socket the simulator's launchd session materialises under
 * `/private/var/tmp/com.apple.launchd.<session>/`, a path no literal rule can
 * name ahead of time. The caller supplies the full pattern verbatim.
 */
export function seatbeltAllowRegexReadWriteRule(pattern: string): string {
  return `(allow file-read* file-write* (regex #"${pattern}"))`;
}

export function seatbeltExecRule(path: string): string {
  return `(allow process-exec (literal "${escapeSeatbeltPath(path)}"))`;
}

export function seatbeltExecRegexRule(pattern: string): string {
  return `(allow process-exec (regex #"${pattern}"))`;
}

const TERMINAL_TTY_RULES: ReadonlyArray<string> = [
  '(allow file-ioctl (regex #"^/dev/ttys[0-9]+$"))',
  "(allow pseudo-tty)",
];

function shellStateAncestorMetadataRules(directory: string): ReadonlyArray<string> {
  const rules: string[] = [];
  // mkdir -p checks each ancestor even when it already exists. Denying the
  // shared state's metadata made shell-framework cache setup try to create
  // that parent and print "Operation not permitted". Literal metadata reads
  // allow that walk without listing the base or reading sibling histories.
  for (let ancestor = dirname(realpathSync(directory)); ancestor !== dirname(ancestor);) {
    rules.push(`(allow file-read-metadata (literal "${escapeSeatbeltPath(ancestor)}"))`);
    ancestor = dirname(ancestor);
  }
  return rules;
}

/**
 * What an interactive shell launch needs on a pseudo-terminal: the shell
 * claims its pseudo-terminal's foreground process group through a tty ioctl.
 * With that denied, zsh printed "can't set tty pgrp: operation not
 * permitted", ran without job control, and echoed every command line twice.
 * Only the pty devices are opened up. The ancestor metadata rules let
 * `mkdir -p` walks into the shell state succeed without listing its shared
 * base or reading sibling histories.
 */
export function terminalSeatbeltRules(shellStateDirectory: string): ReadonlyArray<string> {
  return [...TERMINAL_TTY_RULES, ...shellStateAncestorMetadataRules(shellStateDirectory)];
}

const SHEBANG_BYTES = 512;

/**
 * The programs a launch has to exec before the confined process exists: the
 * program itself and, for a `#!` script, its interpreter. Seatbelt judges the
 * launch exec too, so a profile that denies `process-exec` outright made
 * `sandbox-exec` refuse to start the very program it was confining; every
 * Chat and Plan launch of a Seatbelt-confined provider died with "Operation
 * not permitted" before speaking a byte of protocol (observed with Pi 0.84.1
 * under `--no-tools`, whose entry point is `#!/usr/bin/env node`). Seatbelt
 * matches literals against the resolved path, so each entry is listed with its
 * real path as well. Listing these adds no reach: the confined process already
 * is that program, and every further exec is still judged against this list.
 */
export function confinedExecutableExecPaths(
  executable: string,
  searchPath: string | undefined,
): ReadonlyArray<string> {
  const paths = new Set<string>();
  const add = (path: string) => {
    paths.add(path);
    try {
      paths.add(realpathSync(path));
    } catch {
      // A missing program keeps its literal; the launch reports the failure.
    }
  };
  add(executable);
  const interpreter = shebangInterpreter(executable);
  if (interpreter !== undefined) {
    add(interpreter.command);
    if (interpreter.program !== undefined) {
      const resolved = resolveOnSearchPath(interpreter.program, searchPath);
      if (resolved !== undefined) {
        add(resolved);
        addPythonFrameworkCompanion(resolved, add);
      }
    } else {
      addPythonFrameworkCompanion(interpreter.command, add);
    }
  }
  return [...paths];
}

/**
 * Homebrew's Python framework launcher may hand off from `python3.x` to its
 * bundled `Python.app` executable. Keep that one exact sibling executable in
 * the allowlist without broadening process execution for other children.
 */
function addPythonFrameworkCompanion(interpreter: string, add: (path: string) => void): void {
  let resolved: string;
  try {
    resolved = realpathSync(interpreter);
  } catch {
    return;
  }
  const versionRoot = resolved.match(
    /^(.*\/Python\.framework\/Versions\/[^/]+)\/bin\/python[^/]*$/u,
  )?.[1];
  if (versionRoot === undefined) return;
  const companion = join(versionRoot, "Resources/Python.app/Contents/MacOS/Python");
  try {
    const metadata = statSync(companion);
    accessSync(companion, constants.X_OK);
    if (!metadata.isFile()) return;
  } catch {
    return;
  }
  add(companion);
}

/**
 * Whether `executable` starts with `#!`, so it runs through an interpreter the
 * kernel picks from that line (an npm install, a version-manager shim), or
 * cannot be read. Either way its own file says nothing about the program that
 * runs. `false` means a native executable.
 */
export function startsThroughInterpreter(executable: string): boolean {
  const header = readExecutableHeader(executable);
  return header === undefined || header.startsWith("#!");
}

function readExecutableHeader(executable: string): string | undefined {
  try {
    const descriptor = openSync(executable, "r");
    try {
      const buffer = Buffer.alloc(SHEBANG_BYTES);
      const read = readSync(descriptor, buffer, 0, SHEBANG_BYTES, 0);
      return buffer.subarray(0, read).toString("utf8");
    } finally {
      closeSync(descriptor);
    }
  } catch {
    return undefined;
  }
}

function shebangInterpreter(
  executable: string,
): { readonly command: string; readonly program?: string } | undefined {
  const header = readExecutableHeader(executable);
  if (header === undefined || !header.startsWith("#!")) return undefined;
  const [firstLine = ""] = header.slice(2).split(/\r?\n/, 1);
  const [command, ...rest] = firstLine.trim().split(/\s+/);
  if (command === undefined || !isAbsolute(command)) return undefined;
  if (basename(command) !== "env") return { command };
  const program = envInterpreterOperand(rest);
  return program === undefined ? { command } : { command, program };
}

// `env` names the interpreter after its own options and any `NAME=value`
// assignments, so `#!/usr/bin/env -u NODE_OPTIONS FORCE_COLOR=0 node` still
// resolves to `node`. Picking the first non-flag token instead selects an
// unset name or an assignment, and the generated allowlist then omits the
// interpreter and blocks the launch.
function envInterpreterOperand(tokens: ReadonlyArray<string>): string | undefined {
  // These carry a separate operand that is not the interpreter. `-S` and
  // `--split-string` are excluded on purpose: their operand opens the command.
  const optionsTakingOperand = new Set(["-u", "--unset", "-P", "-C", "--chdir"]);
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index]!;
    if (token === "--") {
      index += 1;
      break;
    }
    if (!token.startsWith("-")) break;
    index += optionsTakingOperand.has(token) ? 2 : 1;
  }
  // An assignment can only precede the interpreter, never follow it.
  while (index < tokens.length && /^[^=/\s]+=/.test(tokens[index]!)) index += 1;
  return tokens[index];
}

function resolveOnSearchPath(program: string, searchPath: string | undefined): string | undefined {
  if (program.includes("/")) return isAbsolute(program) ? program : undefined;
  for (const directory of (searchPath ?? "").split(delimiter)) {
    if (!isAbsolute(directory)) continue;
    const candidate = join(directory, program);
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not here; keep looking.
    }
  }
  return undefined;
}

/**
 * Whether the symlink at `link` is a step to an allowed path.
 *
 * The kernel resolves a configured binary path through every symlink on it
 * (a versioned launcher like `~/.local/bin/devin` resolves through
 * `.../_versions/current`), and resolving a link needs read-metadata on the
 * link itself. A deny rule on the link therefore made an allowed binary
 * unlaunchable. Only the link's own target text is read, never followed: a
 * link whose target is unrelated to the allowed set stays denied, and a
 * broken link that points onto an allowed path grants link metadata only.
 */
function symlinkReachesAllowed(link: string, allowed: ReadonlyArray<string>): boolean {
  let target: string;
  try {
    target = readlinkSync(link);
  } catch {
    return false;
  }
  const absolute = isAbsolute(target) ? resolve(target) : resolve(dirname(link), target);
  return allowed.some(
    (path) =>
      path === absolute ||
      path.startsWith(`${absolute}${sep}`) ||
      absolute.startsWith(`${path}${sep}`),
  );
}

/**
 * The deny rules change only when a directory the walk read does. A
 * directory's mtime moves whenever an entry is created, removed, renamed, or
 * replaced — including a symlink swap — so matching mtimes prove the deny set
 * is unchanged, and a cache hit costs one statSync per listed directory
 * instead of a readdir and readlink per entry. The walk ran on every confined
 * launch and measured near a third of server CPU samples during the git probe
 * storm. Thirty-two entries bound the map to recent (home, users, allowed)
 * shapes.
 *
 * Each directory's mtime is taken before its listing, and the rules are
 * cached only when every directory still shows that mtime after the walk.
 * An entry created between a directory's listing and its timestamp would
 * otherwise be cached away: the rules omit it while the stored mtime already
 * includes it, so every later launch reused a deny set missing that entry
 * until the directory changed again. A walk that saw a directory move, or
 * could not stat one, returns its rules for this launch only and the next
 * launch walks again.
 */
const privateDenyRulesCache = new Map<
  string,
  {
    readonly rules: ReadonlyArray<string>;
    readonly watched: ReadonlyArray<{
      readonly directory: string;
      readonly mtimeMs: number;
    }>;
  }
>();
const PRIVATE_DENY_RULES_CACHE_LIMIT = 32;

export function privateHomeDenyReadRules(
  input: PrivateHomeDenyReadRulesInput,
): ReadonlyArray<string> {
  const home = realpathSync(input.homeDirectory ?? homedir());
  const users = realpathSync(input.usersDirectory ?? dirname(home));
  const allowed = [
    ...new Set(
      input.allowedPaths
        .filter((path) => existsSync(path))
        .flatMap((path) => [path, realpathSync(path)]),
    ),
  ].sort();
  const key = JSON.stringify({ home, users, allowed });
  const cached = privateDenyRulesCache.get(key);
  if (cached !== undefined) {
    const unchanged = cached.watched.every((watch) => {
      try {
        return statSync(watch.directory).mtimeMs === watch.mtimeMs;
      } catch {
        return false;
      }
    });
    if (unchanged) {
      privateDenyRulesCache.delete(key);
      privateDenyRulesCache.set(key, cached);
      return cached.rules;
    }
    privateDenyRulesCache.delete(key);
  }
  const rules: string[] = [];
  const watched: Array<{
    readonly directory: string;
    readonly mtimeMs: number;
  }> = [];
  const visit = (directory: string) => {
    const descendants = allowed.filter(
      (path) => path === directory || path.startsWith(`${directory}${sep}`),
    );
    if (descendants.some((path) => path === directory)) return;
    const mtimeMs = directoryMtimeMs(directory);
    const entries = readdirSync(directory, { withFileTypes: true });
    watched.push({ directory, mtimeMs });
    for (const entry of entries) {
      const child = join(directory, entry.name);
      const childAllowed = descendants.some(
        (path) => path === child || path.startsWith(`${child}${sep}`),
      );
      if (!childAllowed) {
        // A symlink that resolves to an allowed path (or to an ancestor of
        // one) is itself a step the kernel must take to reach it. The
        // configured binary path is often a launcher link — Devin's
        // `~/.local/bin/devin` resolves through `_versions/current` — and
        // resolving a link needs read-metadata on the link. Denying the link
        // made an allowed binary unlaunchable. Only the link's own target text
        // is read (never followed), so a link whose target is unrelated to the
        // allowed set stays denied; a broken link that points onto an allowed
        // path grants link metadata only.
        if (!symlinkReachesAllowed(child, allowed)) {
          rules.push(seatbeltDenyRule("file-read*", child));
        }
      } else if (entry.isDirectory()) visit(child);
      if (rules.length > MAX_PRIVATE_DENY_RULES) {
        throw new ProcessConfinementError(
          "incompatible",
          "Seatbelt private-path confinement profile is too large.",
        );
      }
    }
  };
  visit(users);
  // NaN never equals itself, so a directory that could not be stat'd before
  // or after the walk also keeps these rules out of the cache.
  const settled = watched.every((watch) => directoryMtimeMs(watch.directory) === watch.mtimeMs);
  if (!settled) return rules;
  privateDenyRulesCache.set(key, { rules, watched });
  if (privateDenyRulesCache.size > PRIVATE_DENY_RULES_CACHE_LIMIT) {
    const oldest = privateDenyRulesCache.keys().next().value;
    if (oldest !== undefined) privateDenyRulesCache.delete(oldest);
  }
  return rules;
}

function directoryMtimeMs(directory: string): number {
  try {
    return statSync(directory).mtimeMs;
  } catch {
    return Number.NaN;
  }
}

/**
 * `proxied` replaces `(allow network*)` with one outbound rule to the launch's
 * proxy port. Seatbelt's remote filter takes only `*` or `localhost` as the
 * host, which is why the host allowlist cannot live here. No DNS service, no
 * other loopback port, no inbound rule, and no UDP: a client that ignores the
 * proxy variables, or asks the resolver for a name, reaches nothing.
 */
function seatbeltNetworkRules(networkEgress: OsNetworkEgress): ReadonlyArray<string> {
  if (networkEgress === "none") return [];
  if (networkEgress === "allow") return ["(allow network*)"];
  const endpoint = networkEgress.endpoint;
  if (
    endpoint.kind !== "loopback" ||
    !Number.isSafeInteger(endpoint.port) ||
    endpoint.port < 1 ||
    endpoint.port > 65_535
  ) {
    throw new ProcessConfinementError(
      "invalid-configuration",
      "A proxied Seatbelt launch needs its proxy's loopback port.",
    );
  }
  return [`(allow network-outbound (remote ip "localhost:${String(endpoint.port)}"))`];
}

export function buildDenyDefaultSeatbeltProfile(input: SeatbeltProfileInput): string {
  assertAbsolute(input.boundRoot, "bound root");
  assertAbsolute(input.temporaryDirectory, "temporary directory");
  const additionalWriteRoots = input.additionalWriteRoots ?? [];
  for (const path of additionalWriteRoots) assertAbsolute(path, "additional write root");
  const readRoots = input.readRoots ?? [];
  for (const path of readRoots) assertAbsolute(path, "read root");
  const extraBoundRoots = input.extraBoundRoots ?? [];
  for (const path of extraBoundRoots) assertAbsolute(path, "extra bound root");
  // The bound root and the Project's extra folders, which every grant and
  // denial below treats alike.
  const boundRoots = [input.boundRoot, ...extraBoundRoots];
  // Seatbelt is last-match-wins and the launch-root allow rules below are
  // emitted after the DEFAULT_DENY_READ_PATHS deny rules. A root equal to or
  // an ancestor of a denied path (e.g. /Library, /private, or /) would win
  // and reopen the whole denied subtree, including /Library/Keychains, so
  // every launch root must be refused before it reaches that allow list.
  // Descendants (the temporary directory always resolves under
  // /private/var) are unaffected and stay allowed.
  for (const path of [
    ...readRoots,
    ...boundRoots,
    input.temporaryDirectory,
    ...additionalWriteRoots,
  ]) {
    for (const form of resolvedRootForms(path)) assertNotAncestorOfDeniedPath(form, "launch root");
  }

  const writeBoundRoot = input.writeBoundRoot !== false;
  const allowProcessExec = input.allowProcessExec !== false;
  const allowProcessFork = input.allowProcessFork !== false;
  // The sensitive boundary is not a default a caller can swap out. It was
  // reachable as `denyReadPaths`, where an empty array replaced every entry and
  // left `allowFileReadStar` granting the Keychain and the rest of the private
  // system state. Callers extend the boundary through `additionalDenyReadPaths`
  // and never narrow it.
  const denyReadPaths = input.additionalDenyReadPaths ?? [];
  for (const path of input.additionalDenyReadPaths ?? [])
    assertAbsolute(path, "additional deny read path");
  const additionalDenyWritePaths = input.additionalDenyWritePaths ?? [];
  for (const path of additionalDenyWritePaths) assertAbsolute(path, "additional deny write path");
  const isolatedRoots = input.isolatedRoots ?? [];
  for (const path of isolatedRoots) assertAbsolute(path, "isolated root");
  const privateAllowPaths = [
    ...(input.privateHomeAllowPaths ?? [
      input.boundRoot,
      input.temporaryDirectory,
      ...additionalWriteRoots,
      ...readRoots,
    ]),
    ...extraBoundRoots,
  ];

  const privateRules =
    privateAllowPaths.length === 0
      ? []
      : privateHomeDenyReadRules({
          allowedPaths: privateAllowPaths,
          ...(input.homeDirectory === undefined ? {} : { homeDirectory: input.homeDirectory }),
          ...(input.usersDirectory === undefined ? {} : { usersDirectory: input.usersDirectory }),
        });

  const listedGuardEntries = secretGuardEntries({
    platform: "darwin",
    homeDirectory: input.homeDirectory,
  });
  const guardEntries = [
    ...(input.protectedFiles === "provider-sign-ins"
      ? protectedAtLevel(listedGuardEntries, true)
      : listedGuardEntries),
    ...threadSecretGuardEntries("darwin"),
  ];
  const lines = [
    "(version 1)",
    "(deny default)",
    ...(allowProcessExec
      ? ["(allow process-exec)"]
      : uniqueAbsolutePaths(input.execAllowPaths ?? []).map(seatbeltExecRule)),
    ...(allowProcessFork ? ["(allow process-fork)"] : []),
    "(allow signal (target self))",
    // A confined process may start children (process-fork above) and must be
    // able to end them: a pool that kills its own workers SIGTERMs them on the
    // way out, and with that refused the kill's close event re-enters the
    // teardown until the stack overflows. Observed as `bun run fmt:check`
    // exiting 1 through the confined port after its output said the check had
    // passed, with `RangeError: Maximum call stack size exceeded` repeating out
    // of tinypool's `WorkerInfo.destroy`. `target children` covers the
    // descendants this process started and nothing else.
    "(allow signal (target children))",
    // Deny-default leaves system calls open, so this names the one that
    // leaves the process group. Measured on macOS 27: a confined server's
    // child that called `setsid()` survived the server's stop, its terminal's
    // close, and a restarted host's receipt reap. `posix_spawn` with
    // POSIX_SPAWN_SETSID is its own call and still starts a new session; see
    // the language services design for that residual.
    ...(input.refuseNewSession === true ? ["(deny syscall-unix (syscall-number SYS_setsid))"] : []),
    "(allow sysctl-read)",
    ...seatbeltNetworkRules(input.networkEgress),
    // TLS clients that verify through Security.framework — Rust's
    // rustls-platform-verifier, which Devin's CLI uses — need the trust daemon
    // and the system root certificates. Deny-default otherwise leaves them
    // unable to evaluate any certificate: the provider starts and negotiates
    // ACP, then every backend call dies with `OSStatus -26276` and the probe
    // reports a remote failure. Only public trust material and the trustd XPC
    // services open; /Library/Keychains stays denied.
    ...(input.networkEgress !== "none"
      ? [
          '(allow mach-lookup (global-name "com.apple.trustd"))',
          '(allow mach-lookup (global-name "com.apple.trustd.agent"))',
          seatbeltAllowRule("file-read*", "/System/Library/Keychains"),
          seatbeltAllowRule("file-read*", "/System/Library/Security"),
        ]
      : []),
    // Driving the Simulator needs three things, and the failure without them is
    // silent rather than loud. Measured by bisection on macOS 27:
    //
    //   - `simctl` reaches CoreSimulatorService and the disk-image daemon over
    //     XPC. Denying mach-lookup gives "connection became invalid".
    //   - CoreSimulatorService resolves the caller through opendirectoryd.
    //   - The installed runtimes live on the cryptex mount under
    //     /private/var/run, which the profile denies wholesale. Without that
    //     read every runtime resolves as "runtime profile not found" and
    //     `simctl list devices available` prints an EMPTY device set and
    //     still exits 0 — so a caller that trusts the exit code reports "no
    //     Simulator available" on a host with fourteen of them.
    //
    // Each rule below is load-bearing: removing any one returns an empty device
    // set. The CoreSimulator prefix keeps this working across host
    // architectures, whose launch-host service name is arch-specific.
    ...(input.allowSimulatorControl === true
      ? [
          '(allow mach-lookup (global-name-prefix "com.apple.CoreSimulator."))',
          '(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo"))',
        ]
      : []),
    ...(input.allowFileReadStar === true ? ["(allow file-read*)"] : []),
    ...DEFAULT_DENY_READ_PATHS.map((path) => seatbeltDenyRule("file-read*", path)),
    // macOS /bin/sh resolves this system-owned selector before starting its
    // shell. Denying the link metadata prints an error on every npm test run.
    // Keep file contents and the rest of /private denied.
    '(allow file-read-metadata (literal "/private/var/select/sh"))',
    // LibreSSL, behind /usr/bin/curl and /usr/bin/openssl, reads
    // /private/etc/ssl/openssl.cnf at startup (x509v3.cnf when it issues
    // certificates). With it denied, curl printed "Auto configuration failed"
    // and exited before opening a socket. cert.pem and certs/ are the system
    // CA bundle a client without its own trust store verifies against. Only
    // these named public files are opened, not the directory:
    // /etc/ssl/private is OpenSSL's default key directory, and a subpath
    // grant on the parent would give it to every confined launch. Allowed in
    // both egress modes so that an offline launch fails at the socket, where
    // the policy is meant to stop it, not earlier. These rules follow the
    // `/private` denial, because Seatbelt applies the last matching rule.
    // They precede a caller's own denials, so a caller can still deny them.
    ...SYSTEM_TLS_PUBLIC_FILES.map(seatbeltAllowLiteralReadRule),
    seatbeltAllowRule("file-read*", SYSTEM_TLS_CA_DIRECTORY),
    ...denyReadPaths.map((path) => seatbeltDenyRule("file-read*", path)),
    ...privateRules,
    // The launch roots are re-allowed under every denial above, `file-read*`
    // included. Skipping them there left the `/private` denial covering the
    // temporary directory, which macOS resolves beneath `/private/var`, so the
    // broad-read escape hatch that exists for Git and provider CLIs took away
    // the one directory those runtimes always need.
    ...uniqueAbsolutePaths(
      [...readRoots, ...boundRoots, input.temporaryDirectory, ...additionalWriteRoots].flatMap(
        (path) => resolvedRootForms(path),
      ),
    ).map((path) => seatbeltAllowRule("file-read*", path)),
    ...launchRootAncestorMetadataRules([
      ...readRoots,
      ...boundRoots,
      input.temporaryDirectory,
      ...additionalWriteRoots,
    ]),
    ...(writeBoundRoot ? boundRoots.flatMap((root) => resolvedRootForms(root)) : []).map((path) =>
      seatbeltAllowRule("file-write*", path),
    ),
    ...resolvedRootForms(input.temporaryDirectory).map((path) =>
      seatbeltAllowRule("file-write*", path),
    ),
    // The installed Simulator runtimes live on the cryptex mount under
    // /private/var/run, which the /private denial above covers. This re-allow
    // must come after that denial: Seatbelt resolves by last matching rule, so
    // an allow emitted earlier is simply overwritten. Without it every runtime
    // resolves as "runtime profile not found" and `simctl list devices
    // available` prints an empty set while still exiting 0.
    ...(input.allowSimulatorControl === true
      ? [seatbeltAllowRule("file-read*", "/private/var/run/com.apple.security.cryptexd/mnt")]
      : []),
    // An isolated root is denied only here, after every broad grant above: a
    // launch bound to an ancestor re-allowed the whole subtree through its
    // `cwd` read root, so leaving it merely ungranted kept it reachable — a
    // project bound to the data directory's parent could read another
    // thread's raw screen capture for the capture's lifetime. The one
    // launch that carries the same directory in `additionalWriteRoots` is
    // re-allowed just below and stays the only writer.
    ...uniqueAbsolutePaths(isolatedRoots.flatMap((path) => resolvedRootForms(path))).flatMap(
      (path) => [seatbeltDenyRule("file-read*", path), seatbeltDenyRule("file-write*", path)],
    ),
    ...(isolatedRoots.length === 0
      ? []
      : uniqueAbsolutePaths(additionalWriteRoots.flatMap((path) => resolvedRootForms(path))).map(
          (path) => seatbeltAllowRule("file-read*", path),
        )),
    ...additionalDenyWritePaths.map((path) => seatbeltDenyRule("file-write*", path)),
    ...uniqueAbsolutePaths(additionalWriteRoots.flatMap((path) => resolvedRootForms(path))).map(
      (path) => seatbeltAllowRule("file-write*", path),
    ),
    // A bound root this launch may not write is denied outright, not merely
    // left ungranted. A grant that is an ancestor of it — the temporary
    // directory, or a provider's config directory — is a subpath rule, so a
    // checkout beneath one was writable through it: a scratch worktree under
    // `$TMPDIR` (where the provider smokes put theirs), or a repository under a
    // configured `CLAUDE_CONFIG_DIR`. Seatbelt resolves by last matching rule,
    // so the denial has to come after every write grant, the write roots
    // included; emitted before them it was overwritten by the ancestor's allow.
    ...(writeBoundRoot
      ? []
      : boundRoots
          .flatMap((root) => resolvedRootForms(root))
          .map((path) => seatbeltDenyRule("file-write*", path))),
    // A grant that is the bound root or lies beneath it was asked for by name,
    // and stays writable: Chat binds a provider's managed home as its root and
    // lists the same directory as a write root. Denying last would have taken
    // that away, so these are allowed again after the denial.
    ...writeGrantsBeneathBoundRoot(input, boundRoots, additionalWriteRoots, writeBoundRoot).map(
      (path) => seatbeltAllowRule("file-write*", path),
    ),
    // The secret guard follows every grant above, so a protected file inside
    // a granted root (a home folder opened as a Project) stays denied. Caller
    // rules come after it: the Plan launch's own Keychain sign-in read is one.
    // The paths the person added come after those too, so nothing reopens them.
    ...secretGuardSeatbeltRules({
      entries: guardEntries,
      ownAccountPaths: ownAccountRoots(input, readRoots, additionalWriteRoots),
      ownWriteRoots: additionalWriteRoots,
      readableRoots: [
        ...boundRoots,
        input.temporaryDirectory,
        ...readRoots,
        ...additionalWriteRoots,
      ],
      profile: "deny-default",
    }),
    '(allow file-write-data (literal "/dev/null"))',
    ...(input.extraRules ?? []),
    ...secretGuardPersonRules(guardEntries),
    ...threadSecretSeatbeltRules(),
    `(deny network-outbound (remote unix-socket (path-regex #"^(/private)?/tmp/octant-sandbox-control-")))`,
    `(deny file-read* file-write* (regex #"^(/private)?/tmp/octant-sandbox-control-"))`,
    ...SEATBELT_DENY_SERVER_CONTROL_SOCKETS,
    ...(input.policyReadOnlyRoots ?? []).map((path) => seatbeltDenyRule("file-write*", path)),
    ...(input.policyBlockHostServices === true
      ? ["(deny network-outbound (remote unix-socket))"]
      : []),
  ];
  return lines.join("\n");
}

/**
 * The paths whose sign-in the secret guard leaves to this launch: what the
 * caller named, and every root granted by name except the bound root and the
 * temporary directory, which a person or the host chose for other reasons.
 */
export function ownAccountRoots(
  input: Pick<
    SeatbeltProfileInput,
    | "boundRoot"
    | "temporaryDirectory"
    | "ownAccountPaths"
    | "ownAccountAccess"
    | "policyFolderRoots"
  >,
  readRoots: ReadonlyArray<string>,
  additionalWriteRoots: ReadonlyArray<string>,
): ReadonlyArray<string> {
  return processConfinementAccountRoots(input, readRoots, additionalWriteRoots);
}

export function wrapCommandInSandboxExec(
  input: WrapCommandInSandboxExecInput,
): ConfinedProcessLaunch {
  if (!isAbsolute(input.sandboxPath)) {
    throw new ProcessConfinementError(
      "invalid-configuration",
      "Seatbelt sandbox-exec path must be absolute.",
    );
  }
  if (!isAbsolute(input.executable)) {
    throw new ProcessConfinementError(
      "invalid-configuration",
      "Seatbelt-confined executable path must be absolute.",
    );
  }
  const profile = input.profile.endsWith("\n") ? input.profile : `${input.profile}\n`;
  return {
    command: input.sandboxPath,
    args: ["-p", profile, "--", input.executable, ...input.args],
  };
}

export function requireSandboxExec(input: RequireSandboxExecInput): void {
  if (input.platform !== "darwin") {
    throw new ProcessConfinementError(
      "incompatible",
      "Seatbelt confinement requires the macOS sandbox-exec runtime.",
    );
  }
  if (!isAbsolute(input.sandboxPath)) {
    throw new ProcessConfinementError(
      "invalid-configuration",
      "Seatbelt sandbox-exec path must be absolute.",
    );
  }
  try {
    accessSync(input.sandboxPath, constants.X_OK);
  } catch {
    throw new ProcessConfinementError(
      "incompatible",
      "Seatbelt confinement requires an executable sandbox-exec.",
    );
  }
}

export function makeProcessConfinementLive(
  options: ProcessConfinementOptions = {},
): ProcessConfinementPort {
  const platform = options.platform ?? process.platform;
  const sandboxPath =
    options.sandboxPath ?? (platform === "darwin" ? DEFAULT_SANDBOX_PATH : DEFAULT_BWRAP_PATH);
  return {
    prepare: (input) => {
      const selectedPolicy = input.sandboxPolicy ?? sandboxToolPolicy();
      if (selectedPolicy !== undefined && !sandboxSelectionIsCurrent(selectedPolicy))
        throw new ProcessConfinementError(
          "invalid-configuration",
          "This sandbox policy expired or its folder binding changed before launch. Start a new turn after reviewing the restrictions.",
        );
      // Route Windows before the POSIX-only sandbox compiler so admitted
      // Windows Strict phase 1 launches carrying a SandboxRestrictionsService
      // selection validate and materialize Windows-supported rules cleanly.
      if (platform === "win32") {
        const windowsConfinement =
          options.windowsConfinement ?? options.unverifiedWindowsConfinement;
        if (windowsConfinement === undefined) {
          throw new ProcessConfinementError(
            "incompatible",
            "Confinement is supported only on macOS and Linux.",
          );
        }
        return buildWindowsConfinedLaunch(
          selectedPolicy === undefined ? input : { ...input, sandboxPolicy: selectedPolicy },
          windowsConfinement,
        );
      }
      const toolNetwork = sandboxToolNetwork(selectedPolicy);
      const policyInput =
        selectedPolicy === undefined
          ? input
          : {
              ...input,
              sandboxPolicy: selectedPolicy,
              networkEgress:
                ((selectedPolicy.policy.approvedDestinations?.length ?? 0) > 0 ||
                  (selectedPolicy.policy.localServices?.length ?? 0) > 0 ||
                  (selectedPolicy.policy.network === "existing-policy" &&
                    ((sandboxNetworkSnapshot(selectedPolicy)?.limitsOn ??
                      sandboxNetworkLimitsOn()) ||
                      selectedPolicy.policy.hostServices === "blocked")) ||
                  (selectedPolicy.policy.network === "unrestricted" &&
                    selectedPolicy.policy.hostServices === "blocked")) &&
                input.networkEgress === "allow"
                  ? (toolNetwork?.networkEgress ?? input.networkEgress)
                  : input.networkEgress,
            };
      const authority = platform === "linux" ? sandboxAuthorityDirectory() : undefined;
      const accessTimeMediation = linuxMediationProductionAvailable(authority);
      const compilation = compileSandboxLaunchPolicy(policyInput, platform, {
        accessTimeMediation,
      });
      if (compilation.status === "refused") {
        throw new ProcessConfinementError(
          compilation.code === "sandbox-policy-unsupported"
            ? "incompatible"
            : "invalid-configuration",
          `Sandbox policy refused (${compilation.code}: ${compilation.rules.join(", ")}). Change the selected restrictions in the trusted host settings before retrying.`,
          undefined,
          compilation,
        );
      }
      const prepared = compilation.input;
      const withReceipt = (launch: ConfinedProcessLaunch): ConfinedProcessLaunch => {
        if (compilation.status !== "admitted") return launch;
        const backendPath = realpathSync(sandboxPath);
        const backend = statSync(backendPath);
        if (selectedPolicy !== undefined) {
          const paths = (values: ReadonlyArray<string>) =>
            [...new Set(values.map((path) => resolve(path)))]
              .filter((path) => path !== "/")
              .slice(0, 64);
          recordSandboxLaunch(selectedPolicy, {
            provider: selectedPolicy.context.provider,
            backend: `${platform === "linux" ? (accessTimeMediation ? "Linux mediation + Bubblewrap" : "Bubblewrap") : "Seatbelt"} · ${release()}`,
            reads: paths([
              ...(platform === "linux"
                ? ["/bin", "/sbin", "/usr", "/lib", "/lib64", "/etc", "/opt", "/sys"]
                : []),
              ...(prepared.readRoots ?? []),
            ]),
            writes: paths([prepared.temporaryDirectory, ...(prepared.additionalWriteRoots ?? [])]),
            authentication: paths([
              ...(prepared.ownAccountPaths ?? []),
              ...(prepared.privateHomeAllowPaths ?? []),
            ]),
          });
        }
        return {
          ...launch,
          ...(toolNetwork === undefined
            ? {}
            : { environment: { ...launch.environment, ...toolNetwork.environment } }),
          policyReceipt: Object.freeze({
            ...compilation.receipt,
            reuseKey: createHash("sha256")
              .update(
                JSON.stringify({
                  authority: compilation.receipt.reuseKey,
                  launch,
                  backend: {
                    path: backendPath,
                    device: backend.dev,
                    inode: backend.ino,
                    size: backend.size,
                    modifiedAt: backend.mtimeMs,
                  },
                  nativeScope:
                    platform === "darwin" && launch.command !== sandboxPath
                      ? (() => {
                          const path = realpathSync(launch.command);
                          const identity = statSync(path);
                          return {
                            path,
                            device: identity.dev,
                            inode: identity.ino,
                            size: identity.size,
                            modifiedAt: identity.mtimeMs,
                          };
                        })()
                      : undefined,
                  osVersion: release(),
                  architecture: process.arch,
                }),
              )
              .digest("hex"),
          }),
        };
      };
      if (platform === "darwin") {
        const launch = prepareSeatbeltLaunch(prepared, {
          ...options,
          sandboxPath,
        });
        const authorityDirectory = sandboxAuthorityDirectory();
        // Pure native profile probes have no host authority. Enrolled policy
        // launches always have private storage and receive a kernel scope.
        if (selectedPolicy !== undefined && authorityDirectory !== undefined) {
          const scope = prepareMacosSandboxScope(authorityDirectory, selectedPolicy);
          return withReceipt({
            ...launch,
            command: scope.executable,
            args: macosSandboxScopeLaunchArguments(
              scope,
              selectedPolicy,
              launch.command,
              launch.args,
            ),
          });
        }
        return withReceipt(launch);
      }
      if (platform === "linux") {
        if (
          selectedPolicy !== undefined &&
          (accessTimeMediation ||
            selectedPolicy.policy.filesystem.protectedPaths.length > 0 ||
            selectedPolicy.policy.credentials === "isolated")
        ) {
          if (authority === undefined)
            throw new ProcessConfinementError(
              "incompatible",
              "Linux access-time protections require private host storage.",
            );
          try {
            return withReceipt(prepareLinuxMediatedLaunch(prepared, selectedPolicy, authority));
          } catch (error) {
            throw new ProcessConfinementError(
              "incompatible",
              error instanceof Error
                ? error.message
                : "Linux access-time mediation is unavailable.",
            );
          }
        }
        const launch = buildBubblewrapLaunch(prepared, {
          bwrapPath: sandboxPath,
          ...(options.execOnlyHelperPath === undefined
            ? {}
            : { execOnlyHelperPath: options.execOnlyHelperPath }),
        });
        return withReceipt(
          selectedPolicy !== undefined && authority !== undefined
            ? pinLinuxLaunch(launch, authority, selectedPolicy)
            : launch,
        );
      }
      throw new ProcessConfinementError(
        "incompatible",
        "Confinement is supported only on macOS and Linux.",
      );
    },
  };
}

function prepareSeatbeltLaunch(
  input: ProcessConfinementPrepareInput,
  options: ProcessConfinementOptions,
): ConfinedProcessLaunch {
  const sandboxPath = options.sandboxPath ?? DEFAULT_SANDBOX_PATH;
  requireSandboxExec({ platform: "darwin", sandboxPath });
  if (input.serverRelays !== undefined && input.serverRelays.length > 0) {
    throw new ProcessConfinementError(
      "incompatible",
      "Seatbelt launches have no server relay; the profile opens the host relay's port.",
    );
  }
  if (input.inboundRelay !== undefined) {
    throw new ProcessConfinementError(
      "incompatible",
      "Seatbelt launches have no inbound relay; the host reaches an opened loopback port.",
    );
  }
  if (input.loopbackRelayPorts !== undefined && input.loopbackRelayPorts.length > 0) {
    throw new ProcessConfinementError(
      "incompatible",
      "Seatbelt launches have no loopback relay; the profile opens the host port itself.",
    );
  }
  const interpreterSearchPath =
    input.interpreterSearchPath ?? options.interpreterSearchPath ?? process.env.PATH;
  const admission = pinnedRecipientAdmission(input);
  const executablePaths = uniqueAbsolutePaths([
    ...confinedExecutableExecPaths(input.executable, interpreterSearchPath),
    ...(admission === undefined ? [] : [admission.runtime, "/usr/bin/env"]),
  ]);
  const readRoots = input.readRoots ?? [];
  const privateHomeAllowPaths = uniqueAbsolutePaths([
    ...(input.privateHomeAllowPaths ?? [
      input.boundRoot,
      input.temporaryDirectory,
      ...(input.additionalWriteRoots ?? []),
    ]),
    ...readRoots,
    ...executablePaths,
  ]);
  const profile = buildDenyDefaultSeatbeltProfile({
    boundRoot: input.boundRoot,
    ...(input.policyBlockHostServices === undefined
      ? {}
      : { policyBlockHostServices: input.policyBlockHostServices }),
    ...(input.policyReadOnlyRoots === undefined
      ? {}
      : { policyReadOnlyRoots: input.policyReadOnlyRoots }),
    ...(input.policyFolderRoots === undefined
      ? {}
      : { policyFolderRoots: input.policyFolderRoots }),
    ...(input.extraBoundRoots === undefined || input.extraBoundRoots.length === 0
      ? {}
      : { extraBoundRoots: input.extraBoundRoots }),
    temporaryDirectory: input.temporaryDirectory,
    networkEgress: input.networkEgress,
    ...(input.additionalWriteRoots === undefined
      ? {}
      : { additionalWriteRoots: input.additionalWriteRoots }),
    readRoots,
    ...(input.allowProcessExec === undefined ? {} : { allowProcessExec: input.allowProcessExec }),
    execAllowPaths: executablePaths,
    ...(input.allowProcessFork === undefined ? {} : { allowProcessFork: input.allowProcessFork }),
    ...(input.allowFileReadStar === undefined
      ? {}
      : { allowFileReadStar: input.allowFileReadStar }),
    ...(input.writeBoundRoot === undefined ? {} : { writeBoundRoot: input.writeBoundRoot }),
    ...(input.allowSimulatorControl === undefined
      ? {}
      : { allowSimulatorControl: input.allowSimulatorControl }),
    ...(input.refuseNewSession === undefined ? {} : { refuseNewSession: input.refuseNewSession }),
    ...(input.additionalDenyReadPaths === undefined
      ? {}
      : { additionalDenyReadPaths: input.additionalDenyReadPaths }),
    ...(input.additionalDenyWritePaths === undefined
      ? {}
      : { additionalDenyWritePaths: input.additionalDenyWritePaths }),
    ...(input.isolatedRoots === undefined ? {} : { isolatedRoots: input.isolatedRoots }),
    privateHomeAllowPaths,
    ...(input.ownAccountPaths === undefined ? {} : { ownAccountPaths: input.ownAccountPaths }),
    ...(input.ownAccountAccess === undefined ? {} : { ownAccountAccess: input.ownAccountAccess }),
    ...(input.protectedFiles === undefined ? {} : { protectedFiles: input.protectedFiles }),
    ...(input.extraRules === undefined && input.terminal === undefined
      ? {}
      : {
          extraRules: [
            ...(input.extraRules ?? []),
            ...(input.terminal === undefined
              ? []
              : terminalSeatbeltRules(input.terminal.shellStateDirectory)),
          ],
        }),
    ...(options.homeDirectory === undefined ? {} : { homeDirectory: options.homeDirectory }),
    ...(options.usersDirectory === undefined ? {} : { usersDirectory: options.usersDirectory }),
  });
  return wrapCommandInSandboxExec({
    sandboxPath,
    profile,
    executable: admission?.launch.command ?? input.executable,
    args: admission?.launch.args ?? input.args,
  });
}

/**
 * The write grants that sit at or beneath a bound root this launch may not
 * write, in every spelling the kernel might judge them by. A root is included
 * when any of its forms is at or beneath any form of the bound root.
 */
function writeGrantsBeneathBoundRoot(
  input: SeatbeltProfileInput,
  boundRoots: ReadonlyArray<string>,
  additionalWriteRoots: ReadonlyArray<string>,
  writeBoundRoot: boolean,
): ReadonlyArray<string> {
  if (writeBoundRoot) return [];
  const boundForms = boundRoots.flatMap((root) => resolvedRootForms(root));
  const beneath = (path: string) =>
    boundForms.some((bound) => path === bound || path.startsWith(`${bound}${sep}`));
  return uniqueAbsolutePaths(
    [input.temporaryDirectory, ...additionalWriteRoots]
      .map((root) => resolvedRootForms(root))
      .filter((forms) => forms.some(beneath))
      .flat(),
  );
}

function assertAbsolute(path: string, label: string): void {
  if (!isAbsolute(path)) {
    throw new ProcessConfinementError(
      "invalid-configuration",
      `Seatbelt ${label} must be an absolute path.`,
    );
  }
}

function assertNotAncestorOfDeniedPath(path: string, label: string): void {
  const prefix = path.endsWith(sep) ? path : `${path}${sep}`;
  for (const denied of DEFAULT_DENY_READ_PATHS) {
    if (path === denied || denied.startsWith(prefix)) {
      throw new ProcessConfinementError(
        "invalid-configuration",
        `Seatbelt ${label} "${path}" is equal to or an ancestor of the denied sensitive path "${denied}"; its read-allow rule would be emitted after that denial and reopen the whole subtree.`,
      );
    }
  }
}

function uniqueAbsolutePaths(paths: ReadonlyArray<string>): string[] {
  return [...new Set(paths)];
}

/**
 * Stat for the directories on the way into a launch root that themselves sit
 * beneath a denied subtree.
 *
 * Granting a root in full is not enough to reach it: the kernel judges every
 * component of the path, and macOS resolves the temporary directory beneath
 * `/private`, which this profile denies wholesale. A program that canonicalises
 * a path inside the directory it was just granted — Node's ESM resolver does,
 * on every import — then fails at the `/private` component with EPERM. Measured
 * on macOS 27 as GitHub Copilot's npm loader reporting no version at all after
 * unpacking its package into the launch's own home. Only stat opens here:
 * neither the listing nor the contents of those ancestors become readable, and
 * the ancestors are the ones of roots this profile already grants.
 */
function launchRootAncestorMetadataRules(roots: ReadonlyArray<string>): ReadonlyArray<string> {
  const ancestors = new Set<string>();
  for (const root of roots) {
    for (const form of resolvedRootForms(root)) {
      let current = dirname(form);
      while (current !== dirname(current)) {
        if (isBeneathDeniedPath(current)) ancestors.add(current);
        current = dirname(current);
      }
    }
  }
  return [...ancestors].map(seatbeltAllowLiteralMetadataRule);
}

function isBeneathDeniedPath(path: string): boolean {
  return DEFAULT_DENY_READ_PATHS.some(
    (denied) => path === denied || path.startsWith(`${denied}${sep}`),
  );
}

/**
 * Seatbelt matches the path the kernel resolves, not the one a caller handed
 * us. On macOS the temporary directory arrives as `/var/folders/...` while the
 * kernel evaluates rules against `/private/var/folders/...`, so a rule naming
 * only the link is never consulted and the directory the profile claims to
 * grant stays unwritable. Emit both forms: the lexical path for callers that
 * already resolve their roots, and the resolved path for the ones that do not.
 * A root that cannot be resolved yet keeps its lexical rule only.
 */
function resolvedRootForms(path: string): ReadonlyArray<string> {
  try {
    const resolved = realpathSync(path);
    return resolved === path ? [path] : [path, resolved];
  } catch {
    return [path];
  }
}
