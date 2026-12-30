import { registerSandboxCleanup, sandboxToolPolicy } from "../process/sandboxRuntimePolicy";
import type { SandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import type { HostResourceBudget } from "../process/hostResourceBudget";
import { spawn as nodeSpawn, type SpawnOptions } from "node:child_process";
import { constants } from "node:fs";
import { access, lstat, open, realpath, stat } from "node:fs/promises";
import {
  basename,
  delimiter,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
  win32,
} from "node:path";
import {
  MAX_REPOSITORY_TEST_ARTIFACT_BYTES,
  MAX_REPOSITORY_TEST_OUTPUT_BYTES,
  decodeProjectAction,
  type CodeRepositoryTestWait,
  type ProjectAction,
  type ProviderExecutionPolicy,
} from "@octant/contracts";
import type { RepositoryTestProcessResult } from "./repositoryTestRunner";
import {
  persistProcessReceipt,
  reconcileProcessReceipts,
  reconcileWindowsProcessReceipts,
  type OwnedProcessReceiptHandle,
} from "../process/nodeOwnedProcessReceipt";
import { WINDOWS_PROCESS_ENVIRONMENT_NAMES } from "../process/windowsEnvironment";
import { stopWindowsProcessTree, type WindowsProcessTreeStop } from "../process/windowsProcessTree";
import { resolveWindowsProviderProgram } from "../process/windowsProviderProgram";
import {
  escapeSeatbeltPath,
  makeProcessConfinementLive,
  ProcessConfinementError,
  seatbeltAllowLiteralMetadataRule,
  seatbeltAllowLiteralReadRule,
  seatbeltAllowMachLookupRule,
  seatbeltAllowRegexReadWriteRule,
  seatbeltAllowRule,
  seatbeltDenyRule,
  type ProcessConfinementPort,
} from "../process/seatbeltProfile";
import { proxiedLaunchEnvironment } from "../process/proxiedNetworkEgress";
import type { EgressProxyEndpoint, OsNetworkEgress } from "../process/threadEgressPolicy";
import { defaultTerminalShell } from "./terminalShell";

interface ProcessStream {
  on(event: "data", listener: (chunk: unknown) => void): unknown;
}

interface SpawnedProcess {
  readonly pid?: number;
  readonly stdout: ProcessStream;
  readonly stderr: ProcessStream;
  once(event: "error", listener: (error: Error) => void): unknown;
  once(
    event: "close" | "exit",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
}

/**
 * The temporary directory a confined launch may write when none is named.
 * Callers that hand a confined command a path to write share this resolution
 * so the path is inside the launch's writable temporary root.
 */
export function defaultTemporaryDirectory(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): string {
  // An empty or relative TMPDIR is set often enough (stripped environments,
  // launchers) and a confined launch refuses a temporary root that is not
  // absolute, so the first usable value wins rather than the first one set.
  for (const name of ["TMPDIR", "TMP", "TEMP"] as const) {
    const value = environment[name];
    if (value !== undefined && isAbsolute(value)) return value;
  }
  return "/tmp";
}

interface RepositoryTestProcessPortOptions {
  readonly resourceBudget?: HostResourceBudget;
  readonly platform?: NodeJS.Platform;
  readonly spawn?: (
    executable: string,
    args: readonly string[],
    options: SpawnOptions,
  ) => SpawnedProcess;
  readonly killProcessGroup?: (groupId: number, signal: NodeJS.Signals) => void;
  /** Ends a Windows launch and every process it started; Windows has no process groups. */
  readonly stopWindowsTree?: (pid: number) => Promise<WindowsProcessTreeStop>;
  readonly gracefulTimeoutMs?: number;
  /** How long an interrupt-first launch gets to finish its output after SIGINT. */
  readonly interruptTimeoutMs?: number;
  readonly maxOutputBytes?: number;
  readonly receiptDirectory?: string;
  readonly processIdentity?: (pid: number) => Promise<string | undefined>;
  readonly processGroupExists?: (pid: number) => boolean;
  readonly confinement?: ProcessConfinementPort;
  readonly sandboxPath?: string;
  readonly temporaryDirectory?: string;
  readonly networkEgress?: OsNetworkEgress;
  readonly seatbeltHomeDirectory?: string;
  readonly seatbeltUsersDirectory?: string;
  /**
   * Exact host paths a confined child must read even though they sit beneath a
   * denied ancestor. The Apple toolchain is the caller: `xcode-select` reads
   * the developer-directory links under `/private/var`, and without them every
   * Apple command reports "Xcode is unavailable on this host".
   */
  readonly literalReadPaths?: ReadonlyArray<string>;
  /**
   * Directories a confined child may read and write even though they sit
   * beneath the private-home deny. The Android toolchain is the caller: the
   * AVD store, adb keys, and emulator locks all live under `~/.android`, and
   * without the grant `emulator -list-avds` exits 0 with an empty list on a
   * host that has devices.
   */
  readonly additionalWritePaths?: ReadonlyArray<string>;
  /**
   * Whether confined commands may drive the iOS Simulator. Only the Apple
   * toolchain port turns this on; the repository-test runner does not need it.
   */
  readonly allowSimulatorControl?: boolean;
  /**
   * Where `executeShellScript` takes the scripts it runs with `/bin/sh`. Only
   * the harness `bash` ports name one: a repository test, Apple, or Android
   * launch never needs a shell. It must lie outside every root a confined
   * launch may write, so no command can rewrite a script waiting to run.
   */
  readonly harnessShellScriptDirectory?: string;
  /**
   * Refuses `setsid()` in every launch of this port (macOS), so a descendant
   * stays in the process group a timeout or an abort ends. `posix_spawn` with
   * `POSIX_SPAWN_SETSID` is a separate call this does not stop.
   */
  readonly refuseNewSession?: boolean;
}

interface OwnedCommandLaunch {
  /** Workflow ownership survives in the process receipt. The run clock starts at spawn. */
  readonly operationId?: string;
  /** Rechecks named-command authority after launch preparation, immediately before spawn. */
  readonly admitStart?: () => boolean | Promise<boolean>;
  readonly onStarted?: () => void;
  /** Only an OS spawn error or a child with no pid proves the admitted launch never ran. */
  readonly onSpawnRefused?: () => void;
  /** Called before separating the bounded streams, so the caller can redact across writes. */
  readonly onCombinedOutput?: (bytes: Uint8Array) => void;
}

/**
 * One harness shell command: a script file the harness wrote in its own
 * subdirectory of the port's script directory, run as `/bin/sh <script>` and
 * nothing else.
 */
export interface HarnessShellScriptInput extends OwnedCommandLaunch {
  readonly sandboxPolicy?: SandboxPolicySelection;
  readonly script: string;
  readonly beforeLaunch?: () => boolean;
  readonly cloudCliConfigurationDirectory?: string;
  readonly cwd: string;
  /**
   * The Project's extra folders: the command reads and writes each as it does
   * `cwd`, and the script directory must lie outside them too.
   */
  readonly extraRoots?: ReadonlyArray<string>;
  readonly environment: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  /**
   * Which end of combined output to keep if output exceeds the port's byte
   * ceiling; defaults to `"first"`.
   */
  readonly outputRetention?: "first" | "newest";
  /**
   * Runs this command on `proxied` network: the OS opens only this launch's
   * egress proxy and the launch carries the proxy variables. A port whose own
   * network is `none` refuses it, so an offline port never gains a route out.
   */
  readonly egressProxy?: {
    readonly endpoint: EgressProxyEndpoint;
    readonly token: string;
  };
  /**
   * Opens this command's way to the person's registered servers on top of
   * `proxied` network: on macOS the loopback relay ports and the
   * user-database lookup `ssh` makes for the person's own account, on Linux
   * the forwarder's server relays and the host's socket folder, read-only;
   * and the host-owned agent socket. Its wrappers go first on `PATH`. A
   * launch without the egress proxy refuses it.
   */
  readonly serverAccess?: {
    readonly binDirectory: string;
    readonly relayPorts: ReadonlyArray<number>;
    readonly relaySockets?: ReadonlyArray<{ readonly port: number; readonly socketPath: string }>;
    readonly socketDirectory?: string | undefined;
    readonly agentSocket?: string | undefined;
    /** Agent sockets for servers that sign in with a key Octant keeps, in the same folder. */
    readonly keySockets?: ReadonlyArray<string>;
    /**
     * Set on unconfined Full access launches: prepends `binDirectory` to `PATH`
     * without overwriting `SSH_AUTH_SOCK` so unregistered hosts still reach the
     * person's own SSH agent.
     */
    readonly preservePersonAuthSock?: boolean | undefined;
  };
}

export interface RepositoryTestProcessInput extends OwnedCommandLaunch {
  readonly sandboxPolicy?: SandboxPolicySelection;
  readonly networkAccess?: "none";
  readonly executionPolicy?: ProviderExecutionPolicy;
  /**
   * The thread's resolved Strict value. A Windows host has no Octant sandbox,
   * so a launch there runs unconfined only when this is `false`, as a thread
   * terminal does; one that does not say counts as Strict and is refused.
   * Elsewhere the launch is confined at every setting and this is not read.
   */
  readonly strict?: boolean;
  readonly checkoutRoot?: string;
  readonly beforeLaunch?: () => boolean;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  /**
   * Exact host paths this launch must read even though they sit beneath a
   * denied ancestor, unioned with the port-wide set. A launch that needs a
   * node names it here so a launch that does not never receives the grant.
   * macOS only.
   */
  readonly literalReadPaths?: ReadonlyArray<string>;
  /**
   * Exact host nodes this launch may stat even though they sit beneath a
   * denied ancestor. Traversal into a re-allowed subpath asks the kernel for
   * each ancestor's metadata first, and a launch that needs it names the
   * nodes here rather than gaining read of their siblings. macOS only.
   */
  readonly literalMetadataPaths?: ReadonlyArray<string>;
  /**
   * POSIX regexes over resolved absolute paths this launch may read and
   * write, for host state minted per boot whose name no literal can name
   * ahead of time. `xcodebuild test` is the caller: the test runner's unix
   * socket lands under `/private/var/tmp/com.apple.launchd.<session>/`.
   * macOS only.
   */
  readonly regexReadWritePaths?: ReadonlyArray<string>;
  /**
   * Named Mach services this launch may look up. `xcodebuild test` is the
   * caller: it keeps a no-idle-sleep assertion over XPC and aborts without
   * the lookup. macOS only.
   */
  readonly machLookupNames?: ReadonlyArray<string>;
  /**
   * Whether this launch may allocate a pseudo-terminal. `xcodebuild test`
   * runs the test bundle behind a PTY for output capture; denied, the run
   * dies with "Pseudo Terminal Setup Error". Unlike a terminal launch,
   * which inherits its slave descriptor, this process allocates the pair
   * itself, so the grant covers the master node and the numbered slaves.
   * macOS only.
   */
  readonly allowPseudoTty?: boolean;
  /**
   * Whether this launch may spawn processes into a new session job.
   * `xcodebuild test` installs and launches the test runner as its own job;
   * denied `job-creation`, the launch reports it could not launch the runner.
   * macOS only.
   */
  readonly allowJobCreation?: boolean;
  /**
   * Whether this launch may signal processes outside its own group.
   * `xcodebuild test` terminates a stale copy of the target app before
   * installing and stops it again at teardown; denied `signal`, the old
   * instance survives and the session hangs waiting on the runner. macOS
   * only.
   */
  readonly allowSignal?: boolean;
  /**
   * End this launch with SIGINT first when it is cancelled or times out, and
   * wait for it to exit before escalating to SIGTERM then SIGKILL. A recorder
   * writes its file only on SIGINT; SIGTERM leaves it empty and the device
   * refusing any new recorder.
   */
  readonly interruptFirst?: boolean;
  /**
   * Directories this launch may read and write on top of the port-wide set,
   * for host state only one kind of launch should reach. The Apple screenshot
   * is the caller: its raw capture lands in a host-private directory no other
   * confined launch is granted, and only this launch may write it there.
   */
  readonly additionalWriteRoots?: ReadonlyArray<string>;
  /** Read-only directories needed by this launch outside its checkout. */
  readonly additionalReadRoots?: ReadonlyArray<string>;
  /**
   * Host-private directories this launch is denied outright, after its broad
   * grants: a checkout bound to an ancestor of one would otherwise re-allow
   * it through the `cwd` read root. The launch that owns the directory still
   * reaches it when it also carries the path in `additionalWriteRoots`.
   */
  readonly isolatedRoots?: ReadonlyArray<string>;
  /**
   * Each chunk of stdout and stderr as it arrives, on top of the result's
   * bounded capture, for a caller that reads output while the command runs.
   */
  readonly onOutput?: (chunk: Uint8Array) => void;
  /**
   * Told what holds this launch while it waits for room on the computer, and
   * `undefined` once it has its place. A caller that names one shows the wait
   * and can cancel it, so `timeoutMs` counts from the start of the command and
   * the wait takes nothing from it.
   */
  readonly onWaiting?: (waitingFor: CodeRepositoryTestWait | undefined) => void;
  /**
   * Which end of an output over the port's bound the result keeps: the first
   * bytes (the default), or the newest. A log read is the caller for
   * `newest`: the line an agent is looking for is the last one the app
   * wrote, and a prefix cannot give it back.
   */
  readonly outputRetention?: "first" | "newest";
}

export interface RepositoryTestArtifactReadInput {
  readonly checkoutRoot: string;
  readonly relativePath: string;
  readonly maximumBytes: number;
}

const SAFE_INHERITED_ENVIRONMENT = [
  "PATH",
  "HOME",
  "TMPDIR",
  "TEMP",
  "TMP",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
] as const;
const MAX_ARGUMENTS = 64;
const MAX_ARGUMENT_BYTES = 1_024;
export const MAX_REPOSITORY_TEST_TIMEOUT_MS = 60 * 60 * 1_000;
const HARNESS_SHELL = "/bin/sh";
/** How long a Windows launch may take to close once its tree is stopped. */
const WINDOWS_STOP_WAIT_MS = 10_000;
/**
 * `ssh` looks up the person's own account before it connects and stops with
 * "No user exists for uid" when the user database is out of reach.
 */
const SSH_ACCOUNT_LOOKUP = "com.apple.system.opendirectoryd.libinfo";

export class RepositoryTestProcessPort {
  readonly #resourceBudget: HostResourceBudget | undefined;
  readonly #platform: NodeJS.Platform;
  readonly #spawn: NonNullable<RepositoryTestProcessPortOptions["spawn"]>;
  readonly #killProcessGroup: NonNullable<RepositoryTestProcessPortOptions["killProcessGroup"]>;
  readonly #stopWindowsTree: (pid: number) => Promise<WindowsProcessTreeStop>;
  readonly #gracefulTimeoutMs: number;
  readonly #interruptTimeoutMs: number;
  readonly #maxOutputBytes: number;
  readonly #receiptDirectory: string | undefined;
  readonly #processIdentity: ((pid: number) => Promise<string | undefined>) | undefined;
  readonly #processGroupExists: (pid: number) => boolean;
  readonly #confinement: ProcessConfinementPort;
  readonly #temporaryDirectory: string;
  readonly #networkEgress: OsNetworkEgress;
  readonly #literalReadPaths: ReadonlyArray<string>;
  readonly #additionalWritePaths: ReadonlyArray<string>;
  readonly #allowSimulatorControl: boolean;
  readonly #harnessShellScriptDirectory: string | undefined;
  readonly #refuseNewSession: boolean;
  /** Each launched child's own exit, from the `exit` event, as soon as it is reaped. */
  readonly #leaders = new WeakMap<SpawnedProcess, LeaderExit>();

  constructor(options: RepositoryTestProcessPortOptions = {}) {
    this.#resourceBudget = options.resourceBudget;
    this.#platform = options.platform ?? process.platform;
    this.#spawn =
      options.spawn ??
      ((executable, args, spawnOptions) =>
        nodeSpawn(executable, [...args], spawnOptions) as unknown as SpawnedProcess);
    this.#killProcessGroup =
      options.killProcessGroup ?? ((groupId, signal) => process.kill(groupId, signal));
    this.#stopWindowsTree = options.stopWindowsTree ?? ((pid) => stopWindowsProcessTree(pid));
    this.#gracefulTimeoutMs = options.gracefulTimeoutMs ?? 1_000;
    this.#interruptTimeoutMs = options.interruptTimeoutMs ?? 10_000;
    this.#maxOutputBytes = options.maxOutputBytes ?? MAX_REPOSITORY_TEST_OUTPUT_BYTES;
    this.#receiptDirectory = options.receiptDirectory;
    this.#processIdentity = options.processIdentity;
    this.#processGroupExists = options.processGroupExists ?? defaultProcessGroupExists;
    this.#temporaryDirectory = options.temporaryDirectory ?? defaultTemporaryDirectory();
    this.#networkEgress = options.networkEgress ?? "allow";
    this.#literalReadPaths = options.literalReadPaths ?? [];
    this.#additionalWritePaths = options.additionalWritePaths ?? [];
    this.#allowSimulatorControl = options.allowSimulatorControl === true;
    this.#harnessShellScriptDirectory = options.harnessShellScriptDirectory;
    this.#refuseNewSession = options.refuseNewSession === true;
    this.#confinement =
      options.confinement ??
      makeProcessConfinementLive({
        platform: this.#platform,
        ...(options.sandboxPath === undefined ? {} : { sandboxPath: options.sandboxPath }),
        ...(options.seatbeltHomeDirectory === undefined
          ? {}
          : { homeDirectory: options.seatbeltHomeDirectory }),
        ...(options.seatbeltUsersDirectory === undefined
          ? {}
          : { usersDirectory: options.seatbeltUsersDirectory }),
      });
  }

  async execute(
    input: RepositoryTestProcessInput,
    signal?: AbortSignal,
  ): Promise<RepositoryTestProcessResult> {
    if (!supportsOwnedProcessGroups(this.#platform) && !this.#runsUnconfinedOnWindows(input))
      return unavailable(false);
    if (signal?.aborted) return cancelledBeforeSpawn();
    let validated: ReturnType<typeof validateProcessInput>;
    try {
      validated = validateProcessInput(input, this.#maxOutputBytes);
    } catch {
      return unavailable(false);
    }
    return this.#launch(input, validated, signal);
  }

  /**
   * Whether this launch runs on a Windows host with no confinement: outside
   * Strict, with no sandbox policy and no network refusal, which only Octant's
   * sandbox could hold it to. Windows has no process groups, so the launch is
   * owned through its process tree and ended with the tree stop instead.
   */
  #runsUnconfinedOnWindows(input: RepositoryTestProcessInput): boolean {
    return (
      this.#platform === "win32" &&
      input.strict === false &&
      input.sandboxPolicy === undefined &&
      sandboxToolPolicy() === undefined &&
      input.networkAccess === undefined
    );
  }

  /** Only the reviewed Project recipe path uses a shell. Structured repository
   * tests keep their argv-only refusal; both share process ownership and cleanup. */
  async executeReviewedAction(
    input: Omit<RepositoryTestProcessInput, "argv"> & { readonly action: ProjectAction },
    signal?: AbortSignal,
  ): Promise<RepositoryTestProcessResult> {
    if (!supportsOwnedProcessGroups(this.#platform)) return unavailable(false);
    if (signal?.aborted) return cancelledBeforeSpawn();
    try {
      const action = decodeProjectAction(input.action);
      const executable = defaultTerminalShell();
      const launch = { ...input, argv: [executable, "-lc", action.command] };
      validateLaunchInput(launch, this.#maxOutputBytes);
      return this.#launch(launch, { executable, args: launch.argv.slice(1) }, signal);
    } catch {
      return unavailable(false);
    }
  }

  /**
   * The harness `bash` entry point. `execute` refuses a shell as argv[0] so a
   * test command stays one structured argv nothing reinterprets; this is the
   * one place a shell runs, and only what the harness shell needs: the fixed
   * `/bin/sh`, one regular-file script in its own subdirectory of the port's
   * script directory, no other argument, and every other check `execute`
   * makes. The launch may read that one subdirectory and write none of it, so
   * neither this command nor a concurrent one can swap the script another
   * call is about to run. A port without a script directory refuses it.
   */
  async executeShellScript(
    input: HarnessShellScriptInput,
    signal?: AbortSignal,
  ): Promise<RepositoryTestProcessResult> {
    const scriptDirectory = this.#harnessShellScriptDirectory;
    if (scriptDirectory === undefined || !supportsOwnedProcessGroups(this.#platform))
      return unavailable(false);
    if (input.egressProxy !== undefined && this.#networkEgress === "none")
      return unavailable(false);
    const fullAccessServers =
      input.serverAccess !== undefined &&
      input.egressProxy === undefined &&
      input.sandboxPolicy === undefined &&
      this.#networkEgress === "allow" &&
      input.serverAccess.preservePersonAuthSock === true &&
      input.serverAccess.relayPorts.length === 0 &&
      (input.serverAccess.relaySockets?.length ?? 0) === 0;
    if (
      input.serverAccess !== undefined &&
      ((!fullAccessServers && input.egressProxy === undefined) ||
        (this.#platform !== "darwin" && this.#platform !== "linux"))
    )
      return unavailable(false);
    if (signal?.aborted) return cancelledBeforeSpawn();
    let launchInput: RepositoryTestProcessInput;
    let cloudCli: {
      readonly root: string;
      readonly owned?: { readonly resource: string; readonly configuration: string };
    };
    try {
      validateLaunchInput({ ...input, argv: [HARNESS_SHELL, input.script] }, this.#maxOutputBytes);
      const writableRoots = [
        input.cwd,
        ...(input.extraRoots ?? []),
        this.#temporaryDirectory,
        ...this.#additionalWritePaths,
      ];
      const script = await resolveHarnessScript(scriptDirectory, input.script, writableRoots);
      const resourceRoot = join(dirname(await realpath(scriptDirectory)), "cloud-cli");
      for (const writable of writableRoots) {
        const canonical = await realpath(writable);
        if (contained(canonical, resourceRoot) || contained(resourceRoot, canonical))
          return unavailable(false);
      }
      cloudCli = { root: resourceRoot };
      const configurationDirectory = input.cloudCliConfigurationDirectory;
      if (configurationDirectory !== undefined) {
        const configurationRootPath = join(dirname(scriptDirectory), "cloud-cli");
        const rootMetadata = await lstat(configurationRootPath);
        if (!rootMetadata.isDirectory() || rootMetadata.isSymbolicLink()) return unavailable(false);
        const configurationRoot = await realpath(configurationRootPath);
        const scriptRoot = await realpath(scriptDirectory);
        if (contained(configurationRoot, scriptRoot) || contained(scriptRoot, configurationRoot))
          return unavailable(false);
        const resource = dirname(configurationDirectory);
        const resourceMetadata = await lstat(resource);
        const resourceRoot = await realpath(resource);
        const metadata = await lstat(configurationDirectory);
        const configured = await realpath(configurationDirectory);
        if (
          !resourceMetadata.isDirectory() ||
          resourceMetadata.isSymbolicLink() ||
          dirname(resourceRoot) !== configurationRoot ||
          !basename(resourceRoot).startsWith(`google-${basename(dirname(script))}-`) ||
          !metadata.isDirectory() ||
          metadata.isSymbolicLink() ||
          dirname(configured) !== resourceRoot ||
          basename(configured) !== "configuration"
        )
          return unavailable(false);
        cloudCli = {
          root: configurationRoot,
          owned: { resource: resourceRoot, configuration: configured },
        };
      }
      launchInput = {
        ...(input.operationId === undefined ? {} : { operationId: input.operationId }),
        ...(input.admitStart === undefined ? {} : { admitStart: input.admitStart }),
        ...(input.onStarted === undefined ? {} : { onStarted: input.onStarted }),
        ...(input.onSpawnRefused === undefined ? {} : { onSpawnRefused: input.onSpawnRefused }),
        ...(input.onCombinedOutput === undefined
          ? {}
          : { onCombinedOutput: input.onCombinedOutput }),
        ...(input.sandboxPolicy === undefined ? {} : { sandboxPolicy: input.sandboxPolicy }),
        ...(input.beforeLaunch === undefined ? {} : { beforeLaunch: input.beforeLaunch }),
        ...(input.outputRetention === undefined ? {} : { outputRetention: input.outputRetention }),
        argv: [HARNESS_SHELL, script],
        cwd: input.cwd,
        environment: input.environment,
        timeoutMs: input.timeoutMs,
        additionalReadRoots: [
          dirname(script),
          ...(input.extraRoots ?? []),
          ...(configurationDirectory === undefined ? [] : [dirname(configurationDirectory)]),
        ],
        ...((input.extraRoots?.length ?? 0) === 0 && configurationDirectory === undefined
          ? {}
          : {
              additionalWriteRoots: [
                ...(input.extraRoots ?? []),
                ...(configurationDirectory === undefined ? [] : [configurationDirectory]),
              ],
            }),
      };
      validateLaunchInput(launchInput, this.#maxOutputBytes);
    } catch {
      return unavailable(false);
    }
    if (signal?.aborted) return cancelledBeforeSpawn();
    const proxy = input.egressProxy;
    const servers = input.serverAccess;
    if (servers !== undefined) {
      try {
        if (fullAccessServers) {
          if (
            !isAbsolute(servers.binDirectory) ||
            (servers.agentSocket !== undefined && !isAbsolute(servers.agentSocket))
          )
            throw new Error("Server access is invalid.");
        } else {
          const relaySockets = servers.relaySockets ?? [];
          const socketDirectory = servers.socketDirectory;
          // Each platform carries its own kind of relay: a host port Seatbelt
          // opens, or a socket in the bound folder the Linux forwarder dials.
          const linux = this.#platform === "linux";
          if (
            !isAbsolute(servers.binDirectory) ||
            !servers.relayPorts.every(
              (port) => Number.isSafeInteger(port) && port > 0 && port <= 65_535,
            ) ||
            (servers.agentSocket !== undefined && !isAbsolute(servers.agentSocket)) ||
            !(servers.keySockets ?? []).every(
              (path) => socketDirectory !== undefined && dirname(path) === socketDirectory,
            ) ||
            (linux
              ? servers.relayPorts.length > 0 ||
                socketDirectory === undefined ||
                !isAbsolute(socketDirectory) ||
                ![
                  ...relaySockets.map((relay) => relay.socketPath),
                  ...(servers.keySockets ?? []),
                  servers.agentSocket,
                ].every((path) => path === undefined || dirname(path) === socketDirectory)
              : relaySockets.length > 0)
          )
            throw new Error("Server access is invalid.");
          launchInput = {
            ...(input.sandboxPolicy === undefined ? {} : { sandboxPolicy: input.sandboxPolicy }),
            ...launchInput,
            additionalReadRoots: [
              ...(launchInput.additionalReadRoots ?? []),
              servers.binDirectory,
              ...(linux && socketDirectory !== undefined ? [socketDirectory] : []),
            ],
            ...(linux ? {} : { machLookupNames: [SSH_ACCOUNT_LOOKUP] }),
          };
        }
      } catch {
        return unavailable(false);
      }
    }
    return this.#launch(
      launchInput,
      { executable: HARNESS_SHELL, args: launchInput.argv.slice(1) },
      signal,
      proxy === undefined
        ? servers === undefined
          ? undefined
          : {
              environment: {
                PATH: `${servers.binDirectory}${delimiter}${process.env.PATH ?? "/usr/bin:/bin"}`,
              },
            }
        : {
            networkEgress: { kind: "proxied", endpoint: proxy.endpoint },
            // Added after validation: the lowercase forms are names a caller
            // may not set, and only these values may fill them.
            environment: {
              ...proxiedLaunchEnvironment(proxy.endpoint, proxy.token),
              ...(servers === undefined
                ? {}
                : {
                    PATH: `${servers.binDirectory}${delimiter}${process.env.PATH ?? "/usr/bin:/bin"}`,
                    ...(servers.agentSocket === undefined || servers.preservePersonAuthSock === true
                      ? {}
                      : { SSH_AUTH_SOCK: servers.agentSocket }),
                  }),
            },
            ...(servers === undefined
              ? {}
              : this.#platform === "linux"
                ? { serverRelays: servers.relaySockets ?? [] }
                : {
                    extraRules: [
                      ...servers.relayPorts.map(
                        (port) =>
                          `(allow network-outbound (remote ip "localhost:${String(port)}"))`,
                      ),
                      ...[
                        ...(servers.agentSocket === undefined ? [] : [servers.agentSocket]),
                        ...(servers.keySockets ?? []),
                      ].map(
                        (socket) =>
                          `(allow network-outbound (remote unix-socket (path-literal "${escapeSeatbeltPath(socket)}")))`,
                      ),
                    ],
                  }),
          },
      cloudCli,
    );
  }

  async #launch(
    input: RepositoryTestProcessInput,
    validated: { readonly executable: string; readonly args: readonly string[] },
    signal: AbortSignal | undefined,
    proxied?: {
      readonly networkEgress?: OsNetworkEgress;
      readonly environment: Readonly<Record<string, string>>;
      /** Seatbelt rules a harness command's server access adds. */
      readonly extraRules?: ReadonlyArray<string>;
      /** The Linux forwarder's relays to a harness command's registered servers. */
      readonly serverRelays?: ReadonlyArray<{ readonly port: number; readonly socketPath: string }>;
    },
    cloudCli?: {
      readonly root: string;
      readonly owned?: { readonly resource: string; readonly configuration: string };
    },
  ): Promise<RepositoryTestProcessResult> {
    if (this.#resourceBudget === undefined)
      return this.#launchAdmitted(input, validated, signal, proxied, cloudCli);
    const started = Date.now();
    const timedFromSpawn = input.operationId !== undefined || input.onWaiting !== undefined;
    const lease = await this.#resourceBudget.acquire(
      signal,
      timedFromSpawn ? Infinity : input.timeoutMs,
      input.onWaiting,
    );
    if (lease === undefined) return signal?.aborted ? cancelledBeforeSpawn() : unavailable(false);
    input.onWaiting?.(undefined);
    let released = false;
    try {
      const result = await this.#launchAdmitted(
        {
          ...input,
          timeoutMs: timedFromSpawn
            ? input.timeoutMs
            : Math.max(1, input.timeoutMs - (Date.now() - started)),
          environment: {
            ...input.environment,
            VITEST_MAX_WORKERS: String(lease.workers),
            VITEST_MAX_THREADS: String(lease.workers),
            VITEST_MIN_THREADS: "1",
            CMAKE_BUILD_PARALLEL_LEVEL: String(lease.workers),
          },
        },
        validated,
        signal,
        proxied,
        cloudCli,
      );
      // An unconfirmed descendant still consumes host capacity. Its durable receipt
      // is reconciled at restart; do not admit replacement work on a guessed exit.
      released = !result.cleanupUncertain;
      return result;
    } finally {
      if (released) lease.release();
    }
  }

  async #launchAdmitted(
    input: RepositoryTestProcessInput,
    validated: { readonly executable: string; readonly args: readonly string[] },
    signal: AbortSignal | undefined,
    proxied?: {
      readonly networkEgress?: OsNetworkEgress;
      readonly environment: Readonly<Record<string, string>>;
      /** Seatbelt rules a harness command's server access adds. */
      readonly extraRules?: ReadonlyArray<string>;
      /** The Linux forwarder's relays to a harness command's registered servers. */
      readonly serverRelays?: ReadonlyArray<{ readonly port: number; readonly socketPath: string }>;
    },
    cloudCli?: {
      readonly root: string;
      readonly owned?: { readonly resource: string; readonly configuration: string };
    },
  ): Promise<RepositoryTestProcessResult> {
    let launch: {
      readonly command: string;
      readonly args: readonly string[];
      readonly environment?: Readonly<Record<string, string>>;
    };
    try {
      if (input.executionPolicy === "plan") return unavailable(false);
      if (this.#platform === "win32") {
        // Only `execute` admits a Windows launch, and only an unconfined one;
        // a harness command or a proxied launch has its own Windows form.
        if (
          !this.#runsUnconfinedOnWindows(input) ||
          proxied !== undefined ||
          cloudCli !== undefined
        )
          return unavailable(false);
        const program = await windowsTestProgram(validated);
        if (program === undefined) return unavailable(false);
        launch = program;
      } else {
        let checkoutRoot = input.cwd;
        if (input.checkoutRoot !== undefined) {
          checkoutRoot = await realpath(input.checkoutRoot);
          const cwd = await realpath(input.cwd);
          if (!contained(checkoutRoot, cwd)) return unavailable(false);
        }
        const executable = isAbsolute(validated.executable)
          ? validated.executable
          : await resolveTestExecutable(validated.executable);
        if (executable === undefined) return unavailable(false);
        const binaryDirectory = dirname(executable);
        const binaryParentDirectory = dirname(binaryDirectory);
        const launchReadRules =
          this.#platform === "darwin"
            ? [...this.#literalReadPaths, ...(input.literalReadPaths ?? [])].map(
                seatbeltAllowLiteralReadRule,
              )
            : [];
        if (this.#platform === "darwin") {
          for (const path of input.literalMetadataPaths ?? []) {
            launchReadRules.push(seatbeltAllowLiteralMetadataRule(path));
          }
          for (const pattern of input.regexReadWritePaths ?? []) {
            launchReadRules.push(seatbeltAllowRegexReadWriteRule(pattern));
          }
          for (const name of input.machLookupNames ?? []) {
            launchReadRules.push(seatbeltAllowMachLookupRule(name));
          }
          if (input.allowPseudoTty === true) {
            launchReadRules.push(
              "(allow pseudo-tty)",
              '(allow file-write* file-ioctl (literal "/dev/ptmx"))',
              '(allow file-write* file-ioctl (regex #"^/dev/ttys[0-9]+$"))',
            );
          }
          if (input.allowJobCreation === true) {
            launchReadRules.push("(allow job-creation)");
          }
          if (input.allowSignal === true) {
            launchReadRules.push("(allow signal)");
          }
          launchReadRules.push(...(proxied?.extraRules ?? []));
          if (cloudCli !== undefined) {
            // Broad reads and ancestor grants must not expose another command's
            // token, or make this command's read-only token writable.
            launchReadRules.push(
              seatbeltDenyRule("file-read*", cloudCli.root),
              seatbeltDenyRule("file-write*", cloudCli.root),
              seatbeltAllowLiteralMetadataRule(cloudCli.root),
              ...(cloudCli.owned === undefined
                ? []
                : [
                    seatbeltAllowRule("file-read*", cloudCli.owned.resource),
                    seatbeltAllowRule("file-write*", cloudCli.owned.configuration),
                  ]),
            );
          }
        }
        const additionalWriteRoots = [
          ...this.#additionalWritePaths,
          ...(input.additionalWriteRoots ?? []),
        ];
        launch = this.#confinement.prepare({
          executable,
          args: validated.args,
          boundRoot: checkoutRoot,
          ...(input.sandboxPolicy === undefined ? {} : { sandboxPolicy: input.sandboxPolicy }),
          temporaryDirectory: this.#temporaryDirectory,
          networkEgress:
            input.networkAccess === "none"
              ? "none"
              : (proxied?.networkEgress ?? this.#networkEgress),
          allowFileReadStar: true,
          allowSimulatorControl: this.#allowSimulatorControl,
          ...(this.#refuseNewSession ? { refuseNewSession: true } : {}),
          readRoots: [
            input.cwd,
            this.#temporaryDirectory,
            binaryDirectory,
            ...(dirname(binaryParentDirectory) === binaryParentDirectory
              ? []
              : [binaryParentDirectory]),
            ...(input.additionalReadRoots ?? []),
          ],
          ...(additionalWriteRoots.length === 0 ? {} : { additionalWriteRoots }),
          ...(input.isolatedRoots === undefined ? {} : { isolatedRoots: input.isolatedRoots }),
          ...(cloudCli === undefined || this.#platform !== "linux"
            ? {}
            : {
                additionalDenyReadPaths: [cloudCli.root],
                additionalDenyWritePaths: [cloudCli.root],
              }),
          ...(proxied?.serverRelays === undefined || proxied.serverRelays.length === 0
            ? {}
            : { serverRelays: proxied.serverRelays }),
          ...(this.#platform === "darwin" && launchReadRules.length > 0
            ? { extraRules: launchReadRules }
            : {}),
        });
      }
    } catch (error) {
      if (error instanceof ProcessConfinementError) return unavailable(false);
      return unavailable(false);
    }

    if (signal?.aborted) return cancelledBeforeSpawn();

    try {
      if (input.admitStart !== undefined) {
        const admission = input.admitStart();
        if ((typeof admission === "boolean" ? admission : await admission) === false)
          return cancelledBeforeSpawn();
      }
      if (signal?.aborted) return cancelledBeforeSpawn();
      if (input.beforeLaunch !== undefined && !input.beforeLaunch()) return unavailable(false);
    } catch {
      return cancelledBeforeSpawn();
    }
    let child: SpawnedProcess;
    try {
      child = this.#spawn(launch.command, launch.args, {
        cwd: input.cwd,
        env: sanitizedEnvironment(
          { ...input.environment, ...proxied?.environment, ...launch.environment },
          this.#temporaryDirectory,
          this.#platform,
        ),
        shell: false,
        // A process group exists only off Windows; there the tree stop owns it.
        detached: this.#platform !== "win32",
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      input.onSpawnRefused?.();
      return unavailable(false);
    }

    const output = new CombinedOutputCapture(
      this.#maxOutputBytes,
      input.outputRetention,
      input.onCombinedOutput,
    );
    const forward = (chunk: unknown) => {
      if (input.onOutput === undefined) return;
      input.onOutput(chunk instanceof Uint8Array ? chunk : new TextEncoder().encode(String(chunk)));
    };
    child.stdout.on("data", (chunk) => {
      output.append("stdout", chunk);
      forward(chunk);
    });
    child.stderr.on("data", (chunk) => {
      output.append("stderr", chunk);
      forward(chunk);
    });
    const closed = observeClose(child);
    const leader = observeLeaderExit(child);
    this.#leaders.set(child, leader);
    const removeSandboxOwner = registerSandboxCleanup(
      input.sandboxPolicy ?? sandboxToolPolicy(),
      async () => {
        const stopped = await this.#terminate(child, closed);
        if (stopped.uncertain) throw new Error("Sandbox command cleanup is incomplete.");
      },
    );
    void closed.then(removeSandboxOwner, removeSandboxOwner);
    let notificationFailed = false;
    try {
      if (child.pid !== undefined) input.onStarted?.();
    } catch {
      notificationFailed = true;
    }

    const receiptAttempt = persistProcessReceipt(
      {
        supervisor: "repository-test-runner",
        ...(this.#receiptDirectory === undefined
          ? {}
          : { receiptDirectory: this.#receiptDirectory }),
        ...(this.#processIdentity === undefined ? {} : { processIdentity: this.#processIdentity }),
      },
      `${input.operationId === undefined ? "" : input.operationId + ":"}${input.cwd}:${JSON.stringify(input.argv)}:${child.pid ?? "unknown"}`,
      child.pid ?? -1,
    ).then(async (value) => {
      await value.ready;
      return value;
    });
    const settlement = firstSettlement(
      closed,
      input.timeoutMs,
      notificationFailed ? AbortSignal.abort() : signal,
    );
    const receiptOutcome = await Promise.race([
      receiptAttempt.then(
        (value) => ({ kind: "receipt" as const, value }),
        (error) => ({ kind: "receipt-error" as const, error }),
      ),
      closed.then((value) => ({ kind: "closed" as const, value })),
      settlement.then((value) => ({ kind: "settlement" as const, value })),
    ]);
    const settledProcess =
      receiptOutcome.kind === "closed" || receiptOutcome.kind === "settlement"
        ? receiptOutcome.value
        : undefined;
    if (settledProcess?.kind === "closed" || settledProcess?.kind === "error") {
      const receipt = await receiptAttempt.then(
        (value) => value,
        () => undefined,
      );
      const groupReleased = await this.#waitForProcessGroupExit(child.pid ?? -1);
      if (groupReleased) {
        // A clean result must not race a late durable receipt.  Returning
        // before this removal leaves a stale receipt that can be reconciled
        // against an unrelated future process after a restart.
        await receipt?.remove();
      } else if (receipt === undefined) {
        // Receipt persistence failed while the detached group may still be
        // live.  There is no durable owner to reconcile later, so attempt
        // cleanup before reporting the uncertain outcome.
        await this.#terminate(child, closed).catch(() => undefined);
      } else {
        // Retain the receipt while a descendant group survives so restart
        // reconciliation continues to own it.  The background cleanup only
        // removes the receipt after it can prove the group has exited.
        void this.#removeReceiptAfterProcessExit(receipt, child, closed).catch(() => undefined);
      }
      if (settledProcess.kind === "error" && child.pid === undefined)
        return neverStarted(output, input);
      return settledProcess.kind === "closed"
        ? exited(settledProcess.code, output, !groupReleased)
        : unreadExit(!groupReleased, output);
    }
    if (settledProcess?.kind === "timed-out" || settledProcess?.kind === "cancelled") {
      const cleanup = await this.#terminate(child, closed, input.interruptFirst === true);
      // A group that survived cleanup can only be reaped by restart
      // reconciliation, which needs its receipt on disk.  The write starts
      // after spawn and can still be in flight when a short timeout expires,
      // so an uncertain result waits for it to settle; a failed write leaves
      // the result uncertain with no durable owner, as the receipt-error path
      // below reports it.
      if (cleanup.uncertain) await receiptAttempt.catch(() => undefined);
      void receiptAttempt
        .then(async (value) => {
          if (await this.#waitForProcessGroupExit(child.pid ?? -1)) {
            await value.remove();
            return;
          }
          const receiptCleanup = await this.#terminate(
            child,
            closed,
            input.interruptFirst === true,
          );
          if (!receiptCleanup.uncertain) await value.remove();
        })
        .catch(() => undefined);
      return {
        termination: settledProcess.kind,
        exitCode: cleanup.code,
        ...output.result(),
        cleanupUncertain: cleanup.uncertain,
      };
    }
    if (receiptOutcome.kind === "receipt-error") {
      // A child without a pid never started; its spawn error follows.
      if (child.pid === undefined) return neverStarted(output, input);
      return this.#settleWithoutReceipt(
        child,
        leader,
        closed,
        settlement,
        input.interruptFirst === true,
        output,
      );
    }
    if (receiptOutcome.kind !== "receipt") return unreadExit(true, output);
    const receipt: OwnedProcessReceiptHandle = receiptOutcome.value;

    const first = await settlement;
    if (first.kind === "error") {
      if (child.pid === undefined) return neverStarted(output, input);
      const groupReleased = await this.#removeReceiptWhenReleased(receipt, child.pid);
      return unreadExit(!groupReleased, output);
    }
    if (first.kind === "closed") {
      const groupReleased = await this.#removeReceiptWhenReleased(receipt, child.pid);
      return exited(first.code, output, !groupReleased);
    }

    const cleanup = await this.#terminate(child, closed, input.interruptFirst === true);
    if (!cleanup.uncertain) await receipt.remove();
    return {
      termination: first.kind === "cancelled" ? "cancelled" : "timed-out",
      exitCode: cleanup.code,
      ...output.result(),
      cleanupUncertain: cleanup.uncertain,
    };
  }

  async reconcile(): Promise<void> {
    if (this.#platform === "win32") {
      await reconcileWindowsProcessReceipts({
        supervisor: "repository-test-runner",
        ...(this.#receiptDirectory === undefined
          ? {}
          : { receiptDirectory: this.#receiptDirectory }),
        ...(this.#processIdentity === undefined ? {} : { processIdentity: this.#processIdentity }),
        stopTree: this.#stopWindowsTree,
      });
      return;
    }
    await reconcileProcessReceipts({
      supervisor: "repository-test-runner",
      ...(this.#receiptDirectory === undefined ? {} : { receiptDirectory: this.#receiptDirectory }),
      ...(this.#processIdentity === undefined ? {} : { processIdentity: this.#processIdentity }),
      processGroupExists: this.#processGroupExists,
      killProcessGroup: (pid, signal) => this.#killProcessGroup(-Math.abs(pid), signal),
      shutdownTimeoutMs: this.#gracefulTimeoutMs,
    });
  }

  async readArtifact(input: RepositoryTestArtifactReadInput): Promise<Uint8Array | undefined> {
    try {
      validateArtifactInput(input);
      const canonicalRoot = await realpath(input.checkoutRoot);
      const candidate = resolve(canonicalRoot, input.relativePath);
      if (!contained(canonicalRoot, candidate)) throw new Error("Artifact path escapes checkout.");
      await rejectSymlinkComponents(canonicalRoot, input.relativePath);
      const canonicalCandidate = await realpath(candidate);
      if (!contained(canonicalRoot, canonicalCandidate))
        throw new Error("Artifact symlink escapes checkout.");

      const readLimit = Math.min(input.maximumBytes + 1, MAX_REPOSITORY_TEST_ARTIFACT_BYTES + 1);
      // O_NONBLOCK keeps a FIFO under the artifact name from holding the open
      // until a writer appears; the isFile check below then refuses it.
      const handle = await open(
        candidate,
        constants.O_RDONLY |
          (this.#platform === "win32" ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK),
      );
      try {
        const metadata = await handle.stat();
        if (!metadata.isFile()) throw new Error("Artifact is not a regular file.");
        const allocation = Math.min(readLimit, metadata.size);
        const bytes = Buffer.allocUnsafe(allocation);
        let offset = 0;
        while (offset < allocation) {
          const result = await handle.read(bytes, offset, allocation - offset, offset);
          if (result.bytesRead === 0) break;
          offset += result.bytesRead;
        }
        return new Uint8Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + offset));
      } finally {
        await handle.close();
      }
    } catch (error) {
      if (isErrorCode(error, "ENOENT")) return undefined;
      throw error;
    }
  }

  async #terminate(
    child: SpawnedProcess,
    closed: Promise<ProcessClose>,
    interruptFirst = false,
  ): Promise<{ readonly code: number | null; readonly uncertain: boolean }> {
    if (!Number.isSafeInteger(child.pid) || (child.pid ?? 0) <= 0)
      return { code: null, uncertain: true };
    const pid = child.pid ?? -1;
    if (this.#platform === "win32") {
      // Once its leader exited, the pid may name another process: never stop a tree by it.
      if (this.#leaders.get(child)?.ended() !== undefined) {
        const drained = await closeWithin(closed, WINDOWS_STOP_WAIT_MS);
        return {
          code: drained?.kind === "closed" ? drained.code : null,
          uncertain: drained === undefined,
        };
      }
      return this.#terminateWindowsTree(pid, closed);
    }
    const groupId = -Math.abs(pid);
    // A group that is gone when signalled is stopped, not uncertain; its close
    // still comes, so its last lines drain before the result returns.
    const gone = async () => {
      const drained = await closeWithin(closed, Math.max(this.#gracefulTimeoutMs, GONE_DRAIN_MS));
      return { code: drained?.kind === "closed" ? drained.code : null, uncertain: false };
    };
    if (interruptFirst) {
      try {
        this.#killProcessGroup(groupId, "SIGINT");
        const interrupted = await closeWithin(closed, this.#interruptTimeoutMs);
        if (interrupted?.kind === "closed" && (await this.#waitForProcessGroupExit(pid))) {
          return { code: interrupted.code, uncertain: false };
        }
      } catch (error) {
        if (isErrorCode(error, "ESRCH")) return gone();
        return { code: null, uncertain: true };
      }
    }
    try {
      this.#killProcessGroup(groupId, "SIGTERM");
    } catch (error) {
      if (isErrorCode(error, "ESRCH")) return gone();
      return { code: null, uncertain: true };
    }
    const graceful = await closeWithin(closed, this.#gracefulTimeoutMs);
    if (graceful !== undefined) {
      if (graceful.kind !== "closed") return { code: null, uncertain: true };
      if (await this.#waitForProcessGroupExit(child.pid!)) {
        return { code: graceful.code, uncertain: false };
      }
    }
    try {
      this.#killProcessGroup(groupId, "SIGKILL");
    } catch (error) {
      if (isErrorCode(error, "ESRCH")) return gone();
      return { code: null, uncertain: true };
    }
    const forced = await closeWithin(closed, this.#gracefulTimeoutMs);
    if (forced?.kind !== "closed") return { code: null, uncertain: true };
    return (await this.#waitForProcessGroupExit(child.pid!))
      ? { code: forced.code, uncertain: false }
      : { code: null, uncertain: true };
  }

  /**
   * Windows has no signal to ask a tree to finish, and `ChildProcess.kill`
   * there ends only the root, so a timed-out or cancelled test ends its whole
   * tree at once through the tree stop. A stop that failed, or a root that has
   * not closed after it, leaves the result uncertain and its receipt kept.
   */
  async #terminateWindowsTree(
    pid: number,
    closed: Promise<ProcessClose>,
  ): Promise<{ readonly code: number | null; readonly uncertain: boolean }> {
    const stopped = await this.#stopWindowsTree(pid).catch(() => "failed" as const);
    if (stopped === "failed") return { code: null, uncertain: true };
    const forced = await closeWithin(closed, WINDOWS_STOP_WAIT_MS);
    if (forced?.kind !== "closed") return { code: null, uncertain: true };
    return (await this.#waitForProcessGroupExit(pid))
      ? { code: forced.code, uncertain: false }
      : { code: null, uncertain: true };
  }

  /**
   * A command whose receipt failed has nothing a restart could find it by,
   * so nothing it started is left running; but a receipt failure says nothing
   * about the command's result, which still comes from the command itself.
   * The race that motivated this: a short check exited and was reaped before
   * its identity was read, while its close waited for 12 KiB of output, and
   * reporting that as unavailable let a finished report pass a check that
   * exited 1 (hosted Linux CI).
   *
   * The leader's status is the result only when the whole command ended within
   * the grace. When something it started remains, the same command with a
   * receipt would time out; holding an unowned process for the whole timeout
   * to say so is worse than stopping it now, so it is stopped and reported as a
   * started command whose exit status was not read, which fails a check. The
   * leader's own exit code is never the result then: `sh -c 'server & exit 0'`
   * passed without a receipt and failed with one.
   */
  async #settleWithoutReceipt(
    child: SpawnedProcess,
    leader: LeaderExit,
    closed: Promise<ProcessClose>,
    settlement: Promise<ProcessClose | { readonly kind: "timed-out" | "cancelled" }>,
    interruptFirst: boolean,
    output: CombinedOutputCapture,
  ): Promise<RepositoryTestProcessResult> {
    const pid = child.pid ?? -1;
    const windows = this.#platform === "win32";
    if (!windows && !this.#groupMayRemain(pid)) {
      const first = await settlement;
      if (first.kind === "closed") return exited(first.code, output, false);
      if (first.kind === "error") return unreadExit(false, output);
      const cleanup = await this.#terminate(child, closed, interruptFirst);
      return {
        termination: first.kind,
        exitCode: cleanup.code,
        ...output.result(),
        cleanupUncertain: cleanup.uncertain,
      };
    }
    // A Windows tree can be stopped only through its live leader's pid, which
    // Windows may hand to another process once the leader exits; what an
    // exited leader started is then left as it is, and the result says so.
    const stop = () =>
      windows && leader.ended() !== undefined
        ? { code: null, uncertain: true }
        : this.#terminate(child, closed, interruptFirst);
    // The grace a closing command gets to finish and drain its last lines. A
    // cancel or the check's own timeout ends it, as it would with a receipt.
    const first = await within(settlement, this.#gracefulTimeoutMs);
    if (first?.kind === "timed-out" || first?.kind === "cancelled") {
      const cleanup = await stop();
      return {
        termination: first.kind,
        exitCode: cleanup.code,
        ...output.result(),
        cleanupUncertain: cleanup.uncertain,
      };
    }
    // A Windows close means the pipes are free, and an exited leader's pid is
    // not asked about; off Windows the group must be empty as well.
    if (first?.kind === "closed" && (windows || (await this.#waitForProcessGroupExit(pid))))
      return exited(first.code, output, false);
    const cleanup = await stop();
    return unreadExit(cleanup.uncertain, output);
  }

  /** Whether the process group may still hold something; an unreadable answer counts as yes. */
  #groupMayRemain(pid: number): boolean {
    try {
      return this.#processGroupExists(pid);
    } catch {
      return true;
    }
  }

  async #waitForProcessGroupExit(pid: number): Promise<boolean> {
    if (this.#receiptDirectory === undefined) return true;
    if (!Number.isSafeInteger(pid) || pid < 1) return false;
    const deadline = Date.now() + this.#gracefulTimeoutMs;
    while (this.#processGroupExists(pid)) {
      if (Date.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return true;
  }

  async #removeReceiptWhenReleased(
    receipt: OwnedProcessReceiptHandle,
    pid: number | undefined,
  ): Promise<boolean> {
    const groupReleased = await this.#waitForProcessGroupExit(pid ?? -1);
    if (groupReleased) await receipt.remove();
    return groupReleased;
  }

  async #removeReceiptAfterProcessExit(
    receipt: OwnedProcessReceiptHandle,
    child: SpawnedProcess,
    closed: Promise<ProcessClose>,
  ): Promise<void> {
    if (await this.#waitForProcessGroupExit(child.pid ?? -1)) {
      await receipt.remove();
      return;
    }
    const cleanup = await this.#terminate(child, closed);
    if (!cleanup.uncertain) await receipt.remove();
  }
}

class CombinedOutputCapture {
  readonly #maximum: number;
  readonly #retention: "first" | "newest";
  readonly #onCombinedOutput: OwnedCommandLaunch["onCombinedOutput"];
  readonly #chunks: Array<{ readonly target: "stdout" | "stderr"; bytes: Buffer }> = [];
  #retained = 0;
  #cut = false;

  constructor(
    maximum: number,
    retention: "first" | "newest" = "first",
    onCombinedOutput?: OwnedCommandLaunch["onCombinedOutput"],
  ) {
    this.#maximum = maximum + 1;
    this.#retention = retention;
    this.#onCombinedOutput = onCombinedOutput;
  }

  append(target: "stdout" | "stderr", chunk: unknown): void {
    if (this.#retention === "first" && this.#retained >= this.#maximum) {
      this.#cut = true;
      return;
    }
    const bytes = Buffer.isBuffer(chunk)
      ? chunk
      : chunk instanceof Uint8Array
        ? Buffer.from(chunk)
        : Buffer.from(String(chunk), "utf8");
    const retained =
      this.#retention === "first" ? bytes.subarray(0, this.#maximum - this.#retained) : bytes;
    if (retained.byteLength === 0) return;
    this.#chunks.push({ target, bytes: Buffer.from(retained) });
    this.#retained += retained.byteLength;
    if (this.#retention === "newest") this.#dropOldest();
  }

  /**
   * Drops the oldest bytes over the bound, then the continuation bytes of a
   * character the cut split, so a valid UTF-8 tail does not read as a parser
   * failure.
   */
  #dropOldest(): void {
    if (this.#retained <= this.#maximum) return;
    this.#cut = true;
    const cut = new Set<"stdout" | "stderr">();
    let oldest = this.#chunks[0];
    while (oldest !== undefined && this.#retained > this.#maximum) {
      const excess = this.#retained - this.#maximum;
      cut.add(oldest.target);
      if (oldest.bytes.byteLength <= excess) {
        this.#chunks.shift();
        this.#retained -= oldest.bytes.byteLength;
        oldest = this.#chunks[0];
        continue;
      }
      oldest.bytes = oldest.bytes.subarray(excess);
      this.#retained -= excess;
    }
    // A dropped whole chunk can end inside a character as well as a partial
    // cut can, and stdout and stderr interleave, so each stream that lost
    // bytes has its first retained bytes checked, oldest chunk overall or not.
    for (const target of cut) {
      for (let index = 0; index < this.#chunks.length;) {
        const chunk = this.#chunks[index];
        if (chunk === undefined) break;
        if (chunk.target !== target) {
          index += 1;
          continue;
        }
        let start = 0;
        while (start < chunk.bytes.byteLength && ((chunk.bytes[start] ?? 0) & 0xc0) === 0x80) {
          start += 1;
        }
        chunk.bytes = chunk.bytes.subarray(start);
        this.#retained -= start;
        if (chunk.bytes.byteLength > 0) break;
        this.#chunks.splice(index, 1);
      }
    }
  }

  result(): Pick<
    RepositoryTestProcessResult,
    "stdout" | "stderr" | "parserFailed" | "outputTruncated"
  > {
    this.#onCombinedOutput?.(Buffer.concat(this.#chunks.map((chunk) => chunk.bytes)));
    const stream = (target: "stdout" | "stderr") =>
      Buffer.concat(
        this.#chunks.filter((chunk) => chunk.target === target).map((chunk) => chunk.bytes),
      );
    const stdout = stream("stdout");
    const stderr = stream("stderr");
    return {
      stdout: new Uint8Array(stdout),
      stderr: new Uint8Array(stderr),
      parserFailed: !validUtf8(stdout) || !validUtf8(stderr),
      // Kept only when set, so a result that lost nothing reads as before.
      ...(this.#cut || this.#retained >= this.#maximum ? { outputTruncated: true } : {}),
    };
  }
}

type ProcessClose =
  | {
      readonly kind: "closed";
      readonly code: number | null;
      readonly signal: NodeJS.Signals | null;
    }
  | { readonly kind: "error" };

/** How long a group already gone when signalled gets for its output to drain. */
const GONE_DRAIN_MS = 1_000;

interface LeaderExit {
  /** The leader's own status, once it has exited; `code` is null when a signal ended it. */
  readonly ended: () => { readonly code: number | null } | undefined;
}

/**
 * The leader's own exit, taken from the event rather than `child.exitCode`, so
 * it holds on every runtime the server runs on (Electron as Node packaged,
 * Bun in development).
 */
function observeLeaderExit(child: SpawnedProcess): LeaderExit {
  let status: { readonly code: number | null } | undefined;
  child.once("exit", (code) => {
    status = { code };
  });
  return { ended: () => status };
}

function observeClose(child: SpawnedProcess): Promise<ProcessClose> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: ProcessClose) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    child.once("error", () => finish({ kind: "error" }));
    child.once("close", (code, signal) => finish({ kind: "closed", code, signal }));
  });
}

async function firstSettlement(
  closed: Promise<ProcessClose>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<ProcessClose | { readonly kind: "timed-out" } | { readonly kind: "cancelled" }> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    const timedOut = new Promise<{ readonly kind: "timed-out" }>((resolveTimeout) => {
      timeout = setTimeout(() => resolveTimeout({ kind: "timed-out" }), timeoutMs);
    });
    const cancelled = new Promise<{ readonly kind: "cancelled" }>((resolveCancel) => {
      abort = () => resolveCancel({ kind: "cancelled" });
      if (signal?.aborted) abort();
      else signal?.addEventListener("abort", abort, { once: true });
    });
    return await Promise.race([closed, timedOut, cancelled]);
  } finally {
    if (timeout) clearTimeout(timeout);
    if (abort) signal?.removeEventListener("abort", abort);
  }
}

function closeWithin(
  closed: Promise<ProcessClose>,
  timeoutMs: number,
): Promise<ProcessClose | undefined> {
  return within(closed, timeoutMs);
}

/** What `settled` gives within `timeoutMs`, or undefined. */
async function within<T>(settled: Promise<T>, timeoutMs: number): Promise<T | undefined> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      settled,
      new Promise<undefined>((resolveTimeout) => {
        timeout = setTimeout(() => resolveTimeout(undefined), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function validateProcessInput(
  input: RepositoryTestProcessInput,
  maximumOutputBytes: number,
): { readonly executable: string; readonly args: readonly string[] } {
  validateLaunchInput(input, maximumOutputBytes);
  // A test command is one structured argv run without a shell, so an argument
  // such as `; touch x` stays a literal. A shell or `-c` here would turn that
  // argv back into a string something reinterprets.
  const executableName = basename(input.argv[0]!).toLowerCase();
  if (
    ["sh", "bash", "zsh", "fish", "cmd", "cmd.exe", "powershell", "powershell.exe"].includes(
      executableName,
    ) ||
    input.argv.slice(1).includes("-c")
  )
    throw new Error("Repository test shell argv is unavailable.");
  return { executable: input.argv[0]!, args: input.argv.slice(1) };
}

function validateLaunchInput(input: RepositoryTestProcessInput, maximumOutputBytes: number): void {
  if (
    input.argv.length === 0 ||
    input.argv.length > MAX_ARGUMENTS ||
    !isAbsolute(input.cwd) ||
    !Number.isSafeInteger(input.timeoutMs) ||
    input.timeoutMs < 1 ||
    input.timeoutMs > MAX_REPOSITORY_TEST_TIMEOUT_MS ||
    !Number.isSafeInteger(maximumOutputBytes) ||
    maximumOutputBytes < 1 ||
    maximumOutputBytes > MAX_REPOSITORY_TEST_OUTPUT_BYTES
  )
    throw new Error("Repository test process input is invalid.");
  for (const argument of input.argv) {
    if (
      argument.length === 0 ||
      argument.includes("\0") ||
      Buffer.byteLength(argument, "utf8") > MAX_ARGUMENT_BYTES
    )
      throw new Error("Repository test argv is invalid.");
  }
  for (const [name, value] of Object.entries(input.environment)) {
    if (!isRepositoryTestEnvironmentName(name) || value.includes("\0"))
      throw new Error("Repository test environment is invalid.");
  }
}

/**
 * The script must be a regular file in its own subdirectory of the script
 * directory, judged by resolved paths so neither a symlink nor `..` can point
 * the shell elsewhere, and that directory must not sit inside a root the
 * launch may write.
 */
async function resolveHarnessScript(
  directory: string,
  script: string,
  writableRoots: ReadonlyArray<string>,
): Promise<string> {
  if (!isAbsolute(script)) throw new Error("Harness shell script is not absolute.");
  const root = await realpath(directory);
  for (const writable of writableRoots) {
    const resolvedWritable = await realpath(writable);
    if (contained(resolvedWritable, root) || contained(root, resolvedWritable))
      throw new Error("Harness shell scripts overlap a writable root.");
  }
  const metadata = await lstat(script);
  if (!metadata.isFile()) throw new Error("Harness shell script is not a regular file.");
  const resolved = await realpath(script);
  const owner = dirname(resolved);
  if (owner === root || !contained(root, owner))
    throw new Error("Harness shell script is not in its own script subdirectory.");
  return resolved;
}

export function isRepositoryTestEnvironmentName(name: string): boolean {
  return (
    /^[A-Z_][A-Z0-9_]{0,127}$/.test(name) &&
    !(
      name === "PATH" ||
      name === "NODE_OPTIONS" ||
      name === "BUN_OPTIONS" ||
      name === "GIT_ASKPASS" ||
      name === "SSH_ASKPASS" ||
      name === "GIT_SSH_COMMAND" ||
      name.startsWith("LD_") ||
      name.startsWith("DYLD_")
    )
  );
}

const TEMPORARY_VARIABLES: ReadonlySet<string> = new Set(["TMPDIR", "TMP", "TEMP"]);

function sanitizedEnvironment(
  explicit: Readonly<Record<string, string>>,
  temporaryDirectory: string,
  platform: NodeJS.Platform,
): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  if (platform === "win32") {
    // A Windows program needs its system folder and profile names, which the
    // POSIX list leaves out; they are matched whatever case the host uses.
    for (const [key, value] of Object.entries(process.env)) {
      const name = key.toUpperCase();
      if (value !== undefined && WINDOWS_PROCESS_ENVIRONMENT_NAMES.has(name))
        environment[name] = value;
    }
    return { ...environment, ...explicit };
  }
  for (const name of SAFE_INHERITED_ENVIRONMENT) {
    const value = process.env[name];
    if (value === undefined) continue;
    // An empty or relative temporary variable resolves beneath the checkout
    // inside the child and meets the sandbox's write denial there, although
    // the launch was given a usable temporary root.
    if (TEMPORARY_VARIABLES.has(name) && !isAbsolute(value)) continue;
    environment[name] = value;
  }
  if (environment.TMPDIR === undefined) environment.TMPDIR = temporaryDirectory;
  return { ...environment, ...explicit };
}

function validateArtifactInput(input: RepositoryTestArtifactReadInput): void {
  if (
    !isAbsolute(input.checkoutRoot) ||
    input.relativePath.length === 0 ||
    isAbsolute(input.relativePath) ||
    input.relativePath.includes("\0") ||
    input.relativePath.includes("\\") ||
    input.relativePath
      .split("/")
      .some((component) => component === "" || component === "." || component === "..") ||
    !Number.isSafeInteger(input.maximumBytes) ||
    input.maximumBytes < 0 ||
    input.maximumBytes > MAX_REPOSITORY_TEST_ARTIFACT_BYTES + 1
  )
    throw new Error("Repository test artifact input is invalid.");
}

async function rejectSymlinkComponents(root: string, relativePath: string): Promise<void> {
  let current = root;
  for (const component of relativePath.split("/")) {
    current = resolve(current, component);
    if ((await lstat(current)).isSymbolicLink())
      throw new Error("Artifact symlinks are unavailable.");
  }
}

function contained(root: string, candidate: string): boolean {
  const relation = relative(root, candidate);
  return (
    relation === "" ||
    (!relation.startsWith(`..${sep}`) && relation !== ".." && !isAbsolute(relation))
  );
}

function validUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

function supportsOwnedProcessGroups(platform: NodeJS.Platform): boolean {
  return ["aix", "android", "darwin", "freebsd", "linux", "openbsd", "sunos"].includes(platform);
}

function defaultProcessGroupExists(pid: number): boolean {
  try {
    process.kill(process.platform === "win32" ? pid : -pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return false;
    if (code === "EPERM") return true;
    throw error;
  }
}

function exited(
  code: number | null,
  output: CombinedOutputCapture,
  cleanupUncertain = false,
): RepositoryTestProcessResult {
  return {
    termination: "exited",
    exitCode: code,
    ...output.result(),
    cleanupUncertain,
  };
}

/** A spawn that failed after it returned: no process ran, so there is nothing to clean up. */
function neverStarted(
  output: CombinedOutputCapture,
  input: OwnedCommandLaunch,
): RepositoryTestProcessResult {
  input.onSpawnRefused?.();
  return unavailable(false, output);
}

/** A process that started and whose exit status was not read. */
function unreadExit(
  cleanupUncertain: boolean,
  output: CombinedOutputCapture,
): RepositoryTestProcessResult {
  return { ...unavailable(cleanupUncertain, output), launched: true };
}

function unavailable(
  cleanupUncertain: boolean,
  output = new CombinedOutputCapture(MAX_REPOSITORY_TEST_OUTPUT_BYTES),
): RepositoryTestProcessResult {
  return {
    termination: "unavailable",
    exitCode: null,
    ...output.result(),
    cleanupUncertain,
  };
}

function cancelledBeforeSpawn(): RepositoryTestProcessResult {
  return {
    termination: "cancelled",
    exitCode: null,
    stdout: new Uint8Array(),
    stderr: new Uint8Array(),
    parserFailed: false,
    cleanupUncertain: false,
  };
}

function isErrorCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

/**
 * The program a test or scaffold command starts on Windows, with no shell. A
 * bare name is looked up on `Path` with `PATHEXT`'s extensions, as Windows
 * itself does; an npm `.cmd` shim (`npm`, `npx`, `pnpm`) is read for the
 * program it starts, since Windows runs a shim only through `cmd.exe`, which
 * would re-read the arguments. A shim Octant cannot read a program from runs
 * nothing.
 */
async function windowsTestProgram(validated: {
  readonly executable: string;
  readonly args: readonly string[];
}): Promise<{ readonly command: string; readonly args: readonly string[] } | undefined> {
  const executable = isAbsolute(validated.executable)
    ? validated.executable
    : await resolveWindowsTestExecutable(validated.executable);
  if (executable === undefined) return undefined;
  const program = resolveWindowsProviderProgram({
    displayName: "This command",
    executable,
    args: validated.args,
    environment: process.env,
  });
  return program.status === "resolved"
    ? { command: program.command, args: program.args }
    : undefined;
}

async function resolveWindowsTestExecutable(command: string): Promise<string | undefined> {
  if (win32.basename(command) !== command) return undefined;
  const extensions = (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
    .split(";")
    .filter((extension) => extension.startsWith("."));
  const candidates = win32.extname(command) === "" ? extensions.map((e) => command + e) : [command];
  for (const directory of (process.env.PATH ?? "").split(win32.delimiter)) {
    if (!win32.isAbsolute(directory)) continue;
    for (const candidate of candidates) {
      try {
        const executable = win32.join(directory, candidate);
        if ((await stat(executable)).isFile()) return executable;
      } catch {
        // Missing candidates are normal while searching the host's Path.
      }
    }
  }
  return undefined;
}

async function resolveTestExecutable(command: string): Promise<string | undefined> {
  if (basename(command) !== command) return undefined;
  for (const directory of (process.env.PATH ?? "").split(delimiter)) {
    if (!isAbsolute(directory)) continue;
    try {
      const executable = await realpath(resolve(directory, command));
      if (!(await stat(executable)).isFile()) continue;
      await access(executable, constants.X_OK);
      return executable;
    } catch {
      // Missing candidates are normal while searching the host's executable path.
    }
  }
  return undefined;
}
