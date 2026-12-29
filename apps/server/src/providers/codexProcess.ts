import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { trackSandboxChild } from "../process/sandboxRuntimePolicy";
import type { SandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import { spawn, type ChildProcess } from "node:child_process";
import { stopWindowsProcessTree } from "../process/windowsProcessTree";
import { isAtLeastRelease } from "./releaseVersion";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";

import type { ProviderExecutionPolicy, ProviderFailure } from "@octant/contracts";
import { Effect, type Scope } from "effect";

import {
  providerHoldsLevelWithoutSandbox,
  WINDOWS_SANDBOX_MISSING_REASON,
  WINDOWS_STRICT_NETWORK_REFUSAL,
  WINDOWS_STRICT_SHIM_REFUSAL,
  windowsProviderLaunch,
  type WindowsProviderLaunch,
} from "@octant/domain/guardrail-policy";
import { isSameOrInside, windowsGuardPath } from "@octant/domain/secret-guard-policy";
import { windowsNativePath } from "@octant/domain/windows-confinement-policy";
import { prepareConfinedVersionProbe } from "../process/confinedVersionProbe";
import { sandboxNetworkLimitsOn } from "../process/sandboxRuntimePolicy";
import {
  resolvePackagedWindowsConfineLauncher,
  type WindowsConfinementOptions,
} from "../process/windowsConfinement";
import { WINDOWS_PROCESS_ENVIRONMENT_NAMES } from "../process/windowsEnvironment";
import {
  resolveWindowsProviderProgram,
  windowsUnconfinedLaunch,
} from "../process/windowsProviderProgram";
import {
  nothingLeftToSignal,
  processGroupHasRunningMember,
} from "../process/processGroupRunningMember";
import {
  makeProcessConfinementLive,
  ProcessConfinementError,
  seatbeltDenyRule,
  type ProcessConfinementPort,
} from "../process/seatbeltProfile";
import {
  materializeOsNetworkEgress,
  resolveProbeEgressPolicy,
  resolveProviderRuntimeEgressPolicy,
} from "../process/threadEgressPolicy";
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
import type { ProviderServerPlacement } from "@octant/provider-sdk/driver";
import { decodeInitializeResult } from "./codexProtocol";
import { CODEX_WINDOWS_ELEVATED_SANDBOX_ARGS } from "./codexWindowsStrictSandbox";
import { readCodexSignInOnServer, startCodexOnServer } from "./codexServerProcess";
import { ServerSignIns } from "./serverSignIn";
import {
  CodexRpcClientFailure,
  makeCodexRpcClient,
  type CodexRpcClient,
  type CodexRpcStderrCapture,
} from "./codexRpcClient";
import { awsProfileReadPaths, providerHostEnvironment } from "./providerHostEnvironment";
import { strictLetThroughNames } from "./providerOwnChannels";
import type { ProviderProcessStartedListener } from "./providerRuntimeRegistry";

/** Said when Strict is on for a thread whose provider would run on its server. */
export const SERVER_STRICT_REFUSAL =
  "Strict needs Octant's own sandbox, which can't run on a server. Turn Strict off for this thread to run Codex there.";

export const SERVER_FULL_ACCESS_SANDBOX_REFUSAL =
  "Full access with a sandbox needs Octant's own sandbox, which can't run on a server. Turn the sandbox off or choose another level to run Codex there.";

export interface CodexBinaryProbe {
  readonly binaryPath: string;
  readonly version: string;
}

export interface CodexAppServerConnection {
  readonly version: string;
  readonly pid: number;
  readonly rpc: CodexRpcClient;
  readonly exited: Promise<void>;
  /** Set when the launch took no egress proxy, so the process keeps open network. */
  readonly networkOpen?: boolean;
  /**
   * Codex on a server: the other providers' sign-ins there, resolved for the
   * server login, that Codex's own sandbox refuses (see
   * `readCodexProtectedSignInsOnServer`). Absent for a local launch, whose
   * list comes from this host.
   */
  readonly protectedSignIns?: {
    readonly denied: ReadonlyArray<string>;
    readonly allowed: ReadonlyArray<string>;
  };
}

/**
 * What one app-server process carries. A thread lease is one root under one
 * mode and posture, so Octant's profile can be exact for it; a catalog lease
 * reads the account and models and runs no turn, so it gets a root of its own
 * with nothing in it.
 */
export type CodexLaunchAuthority =
  | {
      readonly kind: "catalog";
      /**
       * Folders granted read-only access for a short-lived catalog read (such
       * as listing a Project's Codex skills for the `@` menu). Never writable.
       */
      readonly readOnlyFolders?: ReadonlyArray<string>;
      /**
       * Read for a Windows host whose new threads run with no Octant sandbox
       * (`hostReadsProviderCatalogUnconfined`). There the catalog read runs
       * unconfined, as the turns it serves do; without it Windows refuses the
       * read, since its confined form needs a sandbox Windows lacks. Other
       * platforms ignore it.
       */
      readonly unconfinedOnWindows?: true;
      /**
       * Read for a Windows Strict host when the packaged Windows confinement
       * launcher is available: the catalog probe runs inside the AppContainer
       * and Job Object sandbox with read-only access to the account home and a
       * private scratch root, never unconfined. Other platforms ignore it.
       */
      readonly confinedOnWindows?: true;
    }
  | {
      readonly kind: "thread";
      readonly root: string;
      /** The Project's extra folders, granted what the root is granted. */
      readonly extraFolders?: ReadonlyArray<string>;
      /** Folders read and never written: the thread's attachments folder. */
      readonly readOnlyFolders?: ReadonlyArray<string>;
      readonly mode: ThreadRoute;
      readonly executionPolicy: ProviderExecutionPolicy;
      /**
       * Opt-in sandbox at Full access: the launch stays under Octant's
       * deny-default profile and proxied egress instead of running unwrapped.
       */
      readonly fullAccessSandbox?: boolean;
      readonly sandboxPolicy?: SandboxPolicySelection;
      /**
       * The person let Codex run its own subagents. Their requests reach the
       * parent's approval path on their own thread ids, at every level.
       */
      readonly ownSubagents?: true;
      /**
       * The person turned this account's own memory on, and this is a Work or
       * Code lease outside Plan, or any lease outside Strict. Codex then keeps
       * its memories as it does on its own.
       */
      readonly ownMemory?: true;
      /**
       * The person lets providers send their own telemetry and Strict is off
       * for this lease. Codex's analytics then follow the person's own
       * `config.toml`, as in Codex itself.
       */
      readonly ownTelemetry?: true;
      /**
       * Strict is off for this lease. Absent is Strict, so a caller that never
       * resolved it keeps Octant's profile and never loosens a launch.
       */
      readonly strict?: boolean;
    };

/**
 * Whether a thread lease runs in Codex's own sandbox instead of Octant's
 * profile: a folder or checkout thread below Full access outside Strict, outside
 * Plan, with no chosen sandbox policy (`providerHoldsLevelWithoutSandbox`,
 * maintainer decision, 2026-11-21). Codex's own `workspace-write` sandbox and
 * approval policy then hold the level (`codexExecutionSettings`). macOS
 * refuses a Seatbelt profile inside another, so the native sandbox replaces
 * Octant's rather than running in it. Plan and Chat keep Octant's read-only
 * profile, and Full access keeps no sandbox unless the thread keeps Octant's.
 */
export function codexRunsNativeSandbox(input: {
  readonly mode: ThreadRoute;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly strict?: boolean | undefined;
  readonly fullAccessSandbox?: boolean | undefined;
  readonly sandboxPolicySelected?: boolean | undefined;
}): boolean {
  return (
    input.executionPolicy !== "full-access" &&
    providerHoldsLevelWithoutSandbox({
      mode: input.mode,
      executionPolicy: input.executionPolicy,
      strict: input.strict,
      fullAccessSandbox: input.fullAccessSandbox,
      sandboxPolicySelected: input.sandboxPolicySelected,
      purpose: "session",
    })
  );
}

function threadRunsNativeSandbox(authority: CodexLaunchAuthority): boolean {
  return (
    authority.kind === "thread" &&
    codexRunsNativeSandbox({
      ...authority,
      sandboxPolicySelected: authority.sandboxPolicy !== undefined,
    })
  );
}

export interface CodexProcessPort {
  readonly start: (input: {
    readonly binaryPath: string;
    readonly authority: CodexLaunchAuthority;
    /**
     * The server a server Project's thread runs on. The app-server then
     * starts there through the host's connection, and nothing of this host's
     * launch (binary, sandbox, egress, account home) applies.
     */
    readonly server?: ProviderServerPlacement;
    readonly environment?: NodeJS.ProcessEnv;
    readonly onProcessStarted?: ProviderProcessStartedListener;
  }) => Effect.Effect<CodexAppServerConnection, ProviderFailure, Scope.Scope>;
}

export interface CodexProbeOptions {
  readonly inheritedEnvironment?: NodeJS.ProcessEnv;
  readonly shutdownTimeoutMs?: number;
  readonly timeoutMs?: number;
  readonly onProcessStarted?: ProviderProcessStartedListener;
  readonly confinement?: ProcessConfinementPort;
  readonly platform?: NodeJS.Platform;
}

export interface CodexProcessOptions {
  readonly inheritedEnvironment?: NodeJS.ProcessEnv;
  readonly onDiagnostic?: (message: string) => void;
  readonly octantVersion?: string;
  readonly shutdownTimeoutMs?: number;
  readonly startupTimeoutMs?: number;
  readonly stderrBytes?: number;
  readonly versionProbeConfinement?: ProcessConfinementPort;
  /** Confinement for the app-server below Full access; defaults to the platform's. */
  readonly confinement?: ProcessConfinementPort;
  readonly platform?: NodeJS.Platform;
  /**
   * Windows Strict phase 1 confinement configuration (packaged launcher path
   * and durable pre-ACL lease store). Defaults to the host-packaged launcher
   * when available on native Windows.
   */
  readonly windowsConfinement?: WindowsConfinementOptions;
  /**
   * Whether a catalog read on a Windows host runs unconfined, because the
   * host's new threads run with no Octant sandbox; read as each catalog read
   * starts.
   */
  readonly windowsCatalogUnconfined?: () => boolean;
  /** Routes the app-server through its own egress proxy below Full access. */
  readonly runtimeNetwork?: ProviderRuntimeNetworkPort;
  /** The Project's registered servers, for the runtime's own `ssh` below Full access. */
  readonly serverAccess?: ProviderServerAccessPort;
}

/**
 * Where the program to point Settings at sits when an npm install of Codex
 * cannot be started on Windows: the npm launcher is a Node script that starts
 * the native program the package carries.
 */
const CODEX_WINDOWS_PROGRAM_HINT =
  "the codex.exe the @openai/codex package carries in its vendor folder";

const UNCONFINED: ProcessConfinementPort = {
  prepare: ({ executable, args }) => ({ command: executable, args }),
};

/** Native provider execution and account metadata never attest a Strict boundary. */
function runsWithoutOctantConfinement(
  authority: CodexLaunchAuthority,
  platform: NodeJS.Platform,
): boolean {
  if (platform === "win32") return codexWindowsLaunch(authority).status === "unconfined";
  if (authority.kind === "catalog") return true;
  return (
    authority.strict !== true &&
    authority.fullAccessSandbox !== true &&
    authority.sandboxPolicy === undefined &&
    (authority.strict === false || authority.executionPolicy === "full-access")
  );
}

/**
 * How one launch runs on Windows, from that launch's own authority. Outside
 * Strict, launches run unconfined (Full access, or below Full access with
 * Codex's own sandbox and approvals, or a catalog read for such a host). Under
 * canonical Strict, phase 1 admits Full access on Work and Code inside the
 * Windows AppContainer + Job Object sandbox and refuses every other Strict
 * combination by name.
 */
function codexWindowsLaunch(authority: CodexLaunchAuthority): WindowsProviderLaunch {
  if (authority.kind === "catalog") {
    if (authority.unconfinedOnWindows === true) {
      return { status: "unconfined", approvals: "none" };
    }
    if (authority.confinedOnWindows === true) {
      return { status: "confined" };
    }
    return { status: "refused", reason: WINDOWS_SANDBOX_MISSING_REASON };
  }
  return windowsProviderLaunch({
    mode: authority.mode,
    executionPolicy: authority.executionPolicy,
    fullAccessSandbox: authority.fullAccessSandbox,
    strict: authority.sandboxPolicy !== undefined ? true : authority.strict,
    driverKind: "codex",
  });
}

/**
 * Windows Strict phase 1 admits only a native `.exe` Codex executable at a
 * drive-absolute path — never a `.cmd`/`.bat`/`.ps1` shim or script launcher.
 */
function windowsStrictCodexBinaryRefusal(binaryPath: string): string | undefined {
  const native = windowsNativePath(binaryPath);
  if (native === undefined || !/\.exe$/iu.test(native)) {
    return WINDOWS_STRICT_SHIM_REFUSAL;
  }
  return undefined;
}

const DEFAULT_OCTANT_VERSION = "0.0.0";
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 2_000;
const DEFAULT_STARTUP_TIMEOUT_MS = 10_000;
const DEFAULT_VERSION_TIMEOUT_MS = 5_000;
const VERSION_LINE_PATTERN = /^codex-cli ([^\r\n]+)\r?\n?$/;
const SEMVER_CORE_IDENTIFIER_PATTERN = /^(?:0|[1-9]\d*)$/;
const SEMVER_IDENTIFIER_PATTERN = /^[0-9A-Za-z-]+$/;
const SEMVER_NUMERIC_IDENTIFIER_PATTERN = /^\d+$/;
const PROBE_OUTPUT_BYTES = 4_096;

// The app-server spawned below is long-lived and runs model-generated shell
// commands without Octant confinement around it, so every inherited variable
// is readable by the model. A denylist here let a host `GITHUB_TOKEN` or
// `AWS_SECRET_ACCESS_KEY` cross with no OS boundary behind it; the allowlist
// below carries only what the Codex CLI itself reads, as `codex doctor`
// reports for auth, custom CA, and proxy configuration. A general-purpose
// credential — a GitHub token, AWS IAM access keys — is not on the list: it
// grants far more than model access, and everything on the list is readable by
// the model. A model provider's own credential is on it.
const SAFE_ENVIRONMENT = new Set([
  "VITEST_MAX_WORKERS",
  "VITEST_MAX_THREADS",
  "VITEST_MIN_THREADS",
  "CMAKE_BUILD_PARALLEL_LEVEL",
  "COLORTERM",
  "HOME",
  "LANG",
  "LANGUAGE",
  "LOGNAME",
  "NO_COLOR",
  "PATH",
  "SHELL",
  "SSL_CERT_DIR",
  "SSL_CERT_FILE",
  "TEMP",
  "TERM",
  "TERMINFO",
  "TERMINFO_DIRS",
  "TERM_PROGRAM",
  "TMP",
  "TMPDIR",
  "TZ",
  "USER",
]);
// Codex reads both spellings, and a host that sets only the lowercase form is
// the common case on Unix. Dropping one spelling silently removes a corporate
// proxy the CLI needs to reach the provider at all.
const PROXY_VARIABLES = new Set([
  "ALL_PROXY",
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "NO_PROXY",
  "all_proxy",
  "http_proxy",
  "https_proxy",
  "no_proxy",
]);
const CODEX_NATIVE_VARIABLES = new Set([
  "CODEX_CA_CERTIFICATE",
  "CODEX_HOME",
  "CODEX_OSS_BASE_URL",
  "CODEX_OSS_PORT",
  "CODEX_SQLITE_HOME",
  "OPENAI_BASE_URL",
  "OPENAI_ORGANIZATION",
  "OPENAI_PROJECT",
]);
// The auth variables the CLI itself names when no stored credential is found,
// plus the bearer token its built-in Bedrock provider takes: scoped to model
// access, so the same class as `OPENAI_API_KEY`. Without it, a Bedrock
// account signs in only through its token command or a sign-in stored in its
// own Codex home; every other route is refused (`codexBedrockSignIn`). A
// `config.toml` model provider may declare any other variable as its
// `env_key`; that variable does not cross, and `codex doctor` names the
// refusal ("active model provider auth env var is missing") rather than
// failing obscurely.
const CODEX_CREDENTIALS = new Set([
  "AWS_BEARER_TOKEN_BEDROCK",
  "CODEX_ACCESS_TOKEN",
  "CODEX_API_KEY",
  "OPENAI_API_KEY",
]);
// The region Bedrock bearer authentication requires, and nothing that leads
// to an AWS identity. A profile name or a shared-config location used to
// cross, but it only told the CLI, and every command the model runs under it,
// where to read reusable IAM keys; the files under `~/.aws` stay readable
// through `HOME` regardless, so the driver refuses a Bedrock sign-in that
// would rely on them (`codexBedrockSignIn`).
const AWS_REGION_VARIABLES = new Set(["AWS_DEFAULT_REGION", "AWS_REGION"]);

interface ManagedCodexConnection {
  readonly connection: CodexAppServerConnection;
  readonly terminate: () => Promise<void>;
}

interface ResolvedCodexProcessOptions {
  readonly inheritedEnvironment: NodeJS.ProcessEnv | undefined;
  readonly onDiagnostic: ((message: string) => void) | undefined;
  readonly octantVersion: string;
  readonly shutdownTimeoutMs: number;
  readonly startupTimeoutMs: number;
  readonly stderrBytes: number | undefined;
}

function failure(category: ProviderFailure["category"], message: string): ProviderFailure {
  return { category, message };
}

function validateBinaryPath(binaryPath: string): ProviderFailure | undefined {
  if (!isAbsolute(binaryPath)) {
    return failure("invalid-configuration", "Codex binary path must be absolute.");
  }
  try {
    const metadata = statSync(binaryPath);
    accessSync(binaryPath, constants.X_OK);
    if (!metadata.isFile()) throw new Error("not a file");
  } catch {
    return failure("invalid-configuration", "Codex binary path must reference an executable file.");
  }
  return undefined;
}

function parseSemVer(version: string): string | undefined {
  const buildSeparator = version.indexOf("+");
  const coreAndPrerelease = buildSeparator < 0 ? version : version.slice(0, buildSeparator);
  const build = buildSeparator < 0 ? undefined : version.slice(buildSeparator + 1);
  if (build !== undefined) {
    if (build.includes("+")) return undefined;
    const identifiers = build.split(".");
    if (
      identifiers.some(
        (identifier) => identifier === "" || !SEMVER_IDENTIFIER_PATTERN.test(identifier),
      )
    ) {
      return undefined;
    }
  }

  const prereleaseSeparator = coreAndPrerelease.indexOf("-");
  const core =
    prereleaseSeparator < 0 ? coreAndPrerelease : coreAndPrerelease.slice(0, prereleaseSeparator);
  const prerelease =
    prereleaseSeparator < 0 ? undefined : coreAndPrerelease.slice(prereleaseSeparator + 1);
  const coreIdentifiers = core.split(".");
  if (
    coreIdentifiers.length !== 3 ||
    coreIdentifiers.some((identifier) => !SEMVER_CORE_IDENTIFIER_PATTERN.test(identifier))
  ) {
    return undefined;
  }
  if (prerelease !== undefined) {
    const identifiers = prerelease.split(".");
    if (
      identifiers.some(
        (identifier) =>
          identifier === "" ||
          !SEMVER_IDENTIFIER_PATTERN.test(identifier) ||
          (SEMVER_NUMERIC_IDENTIFIER_PATTERN.test(identifier) &&
            identifier.length > 1 &&
            identifier.startsWith("0")),
      )
    ) {
      return undefined;
    }
  }
  return version;
}

function parseCodexVersion(output: string): string | undefined {
  const candidate = VERSION_LINE_PATTERN.exec(output)?.[1];
  return candidate === undefined ? undefined : parseSemVer(candidate);
}

/**
 * Codex's own subagents stay off unless the person let Codex run them: a
 * child is Codex's own delegation, not Octant's, so it waits for that choice
 * like the rest of the person's own setup. The overrides ride on the
 * command line so the user's `CODEX_HOME` and `config.toml` stay untouched and
 * every thread this process starts or resumes inherits them.
 *
 * Measured against codex-cli 0.155.1: the model catalog declares a
 * multi-agent version per model, and that turns the collaboration tools on
 * even with both feature flags off. Only `agents.enabled = false` outranks it,
 * and only while `multi_agent_v2` stays off, since that feature outranks
 * `agents.enabled` in turn. Before 0.145.0 the feature flags alone decided,
 * and `[agents]` was a table of role definitions there, so `agents.enabled`
 * would parse as a role and refuse the whole config.
 *
 * Codex's own memories stay off for the same reason Claude runs with no
 * setting sources: memory is Octant's, scoped to a Project. With the feature
 * on, codex-cli 0.159.2 put the user's global memory summary into every
 * thread's instructions, told the model to search `~/.codex/memories`, and
 * added that folder to the sandbox's readable roots, so a memory from any
 * other workspace reached every Octant thread in every mode. That is what a
 * person asks for when they turn the account's own memory on, so a lease for
 * such an account leaves the override out and Codex's own configuration
 * decides, as in Codex itself. Octant never forces the feature on.
 *
 * Codex's analytics (anonymous usage and health data sent to OpenAI, its
 * configuration guide, read 2026-11-25) stay off unless the launch opens the
 * person's telemetry switch. `codex app-server --help` on codex-cli 0.172.0
 * says analytics are off by default for the app-server and on once the
 * person's `config.toml` opts in with `[analytics] enabled = true`, so the
 * override is what keeps such a file from opening them; the same release
 * refuses a non-boolean `analytics.enabled`, which shows it reads the key from
 * the command line. With the switch on the override is left out and the
 * person's own configuration decides. Octant never turns analytics on.
 */
export function codexAppServerArgs(
  version: string,
  options: {
    readonly ownSubagents?: true;
    readonly ownMemory?: true;
    readonly ownTelemetry?: true;
  } = {},
): readonly string[] {
  const memories = options.ownMemory === true ? [] : ["-c", "features.memories=false"];
  const analytics = options.ownTelemetry === true ? [] : ["-c", "analytics.enabled=false"];
  // A lease for a thread whose person let Codex run its own subagents leaves
  // Codex's own defaults for them, as in Codex itself. Its memories follow
  // the account's own setting either way, and its analytics the person's
  // telemetry switch.
  if (options.ownSubagents === true) {
    return ["app-server", "--listen", "stdio://", ...memories, ...analytics];
  }
  return [
    "app-server",
    "--listen",
    "stdio://",
    "-c",
    "features.multi_agent=false",
    "-c",
    "features.multi_agent_v2=false",
    ...memories,
    ...analytics,
    ...(isAtLeastRelease(version, [0, 145, 0]) ? ["-c", "agents.enabled=false"] : []),
  ];
}

function hostOptedOutOfTelemetry(hostEnvironment: NodeJS.ProcessEnv | undefined): boolean {
  if (hostEnvironment === undefined) return false;
  for (const name of ["DO_NOT_TRACK", "DISABLE_TELEMETRY"] as const) {
    const raw = hostEnvironment[name]?.trim().toLowerCase();
    if (raw === "1" || raw === "true") return true;
  }
  return false;
}

/**
 * Per-launch configuration overrides for an interactive `codex` terminal.
 *
 * Strictly CLI arguments — Octant never writes `~/.codex/config.toml` or any
 * file in the person's home directory. Verified against codex-cli 0.175.0:
 * both `analytics.enabled` and `check_for_update_on_startup` are parsed as
 * boolean config keys from `-c`. Leaving an override out lets the person's own
 * configuration decide; a host-exported telemetry opt-out (`DO_NOT_TRACK` or
 * `DISABLE_TELEMETRY`) keeps analytics off either way.
 */
export function codexInteractiveTerminalArgs(
  channels: { readonly telemetry: boolean; readonly selfUpdate: boolean },
  hostEnvironment?: NodeJS.ProcessEnv,
): ReadonlyArray<string> {
  const telemetryAllowed = channels.telemetry && !hostOptedOutOfTelemetry(hostEnvironment);
  return [
    ...(telemetryAllowed ? [] : ["-c", "analytics.enabled=false"]),
    ...(channels.selfUpdate ? [] : ["-c", "check_for_update_on_startup=false"]),
  ];
}

export function sanitizeCodexEnvironment(
  environment: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
  /** The host variables the person let through to Codex under Strict, by name. */
  letThrough: ReadonlyArray<string> = [],
): NodeJS.ProcessEnv {
  // Windows names are matched upper-cased below, so the let-through names are too.
  const letThroughNames = new Set(
    [...strictLetThroughNames(letThrough)].map((name) =>
      platform === "win32" ? name.toUpperCase() : name,
    ),
  );
  const kept = (key: string) =>
    letThroughNames.has(key) ||
    SAFE_ENVIRONMENT.has(key) ||
    PROXY_VARIABLES.has(key) ||
    CODEX_NATIVE_VARIABLES.has(key) ||
    CODEX_CREDENTIALS.has(key) ||
    AWS_REGION_VARIABLES.has(key) ||
    key.startsWith("LC_");
  if (platform !== "win32")
    return Object.fromEntries(
      Object.entries(environment).filter(([key, value]) => value !== undefined && kept(key)),
    );
  // Windows spells its names in any case (`Path`), so they are matched and
  // passed on upper-cased, and the system and profile names a Windows program
  // needs come with them.
  return Object.fromEntries(
    Object.entries(environment).flatMap(([key, value]) => {
      const name = key.toUpperCase();
      return value !== undefined && (kept(name) || WINDOWS_PROCESS_ENVIRONMENT_NAMES.has(name))
        ? [[name, value]]
        : [];
    }),
  );
}

function openCodexEnvironment(
  environment: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  // Codex takes its sign-in from its own home and from the host's
  // variables, as in the person's shell, so it names no account credential
  // to keep out.
  const open = providerHostEnvironment(environment);
  // Windows spells its names in any case (`Path`); upper-cased as the Strict
  // list is, so the launch's own `PATH` below replaces the host's.
  return platform === "win32"
    ? Object.fromEntries(Object.entries(open).map(([key, value]) => [key.toUpperCase(), value]))
    : open;
}

/**
 * The app-server's environment. Under Strict, the fixed list above plus the
 * names the person let through to Codex (Settings › Providers & Models), so a
 * person who runs Strict can still hand an agent their `GH_TOKEN`. Outside
 * Strict, the host's environment less Octant's own variables, as Codex
 * receives it from the person's own shell (Architecture: "Octant adds no
 * restrictions of its own unless Strict is on"): proxies, certificate
 * authorities, the AWS profile or exported credentials a Bedrock sign-in
 * uses, and the credentials the person's other tools and other model
 * providers sign in with.
 */
export function codexProcessEnvironment(
  binaryPath: string,
  environment: NodeJS.ProcessEnv,
  strict = true,
  letThrough: ReadonlyArray<string> = [],
): NodeJS.ProcessEnv {
  const sanitized = strict
    ? sanitizeCodexEnvironment(environment, process.platform, letThrough)
    : openCodexEnvironment(environment);
  const binaryDirectory = dirname(binaryPath);
  const path = sanitized.PATH?.split(delimiter).filter(Boolean) ?? [];
  return {
    ...sanitized,
    PATH: [binaryDirectory, ...path.filter((entry) => entry !== binaryDirectory)].join(delimiter),
  };
}

const ACCOUNT_AUTH_VARIABLES = [
  "AWS_BEARER_TOKEN_BEDROCK",
  "CODEX_ACCESS_TOKEN",
  "CODEX_API_KEY",
  "OPENAI_API_KEY",
] as const;

/**
 * Per-account app-server environment. An extra account, on its assigned home,
 * loses the inherited auth variables so it cannot share the host's key, and
 * loses `CODEX_SQLITE_HOME`, which would point its thread state database at
 * the host's instead of at its own home. The first account, on the host
 * profile, keeps them: existing installs authenticate and store state that
 * way, and Settings has no Codex API-key field to populate the broker.
 *
 * Octant never reads `auth.json` or the keyring, and never writes
 * `cli_auth_credentials_store` into the user's config. Codex names its
 * keyring entry by a hash of the canonical `CODEX_HOME` path (read in the
 * Codex source at `rust-v0.162.1`, `login/src/auth/storage.rs`), so two homes
 * hold two logins without forcing file storage.
 */
export function codexAccountProcessEnvironment(input: {
  readonly binaryPath: string;
  readonly hostEnvironment: NodeJS.ProcessEnv;
  readonly codexHome: string;
  readonly inheritHostAuth?: boolean;
  readonly brokerApiKey?: string;
  /** Strict is off: the host's environment as `codexProcessEnvironment` opens it. */
  readonly strict?: false;
  /** The host variables the person let through to Codex; read only under Strict. */
  readonly credentialPassThrough?: ReadonlyArray<string>;
}): NodeJS.ProcessEnv {
  const environment = codexProcessEnvironment(
    input.binaryPath,
    input.hostEnvironment,
    input.strict !== false,
    input.credentialPassThrough,
  );
  if (input.inheritHostAuth !== true) {
    for (const name of ACCOUNT_AUTH_VARIABLES) {
      delete environment[name];
    }
    delete environment.CODEX_SQLITE_HOME;
  }
  environment.CODEX_HOME = input.codexHome;
  if (input.brokerApiKey !== undefined && input.brokerApiKey.trim() !== "") {
    environment.OPENAI_API_KEY = input.brokerApiKey;
  }
  return environment;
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
    if (code === "EPERM" && child.exitCode !== null) return false;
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

/**
 * A group whose members have all exited still answers a signal probe until
 * each zombie is reaped, and orphaned descendants are reaped by PID 1 on its
 * own schedule, so exit is judged by whether any member can still run.
 */
async function processGroupRunning(child: ChildProcess): Promise<boolean> {
  if (!processGroupExists(child) || child.pid === undefined) return false;
  return processGroupHasRunningMember(child.pid);
}

async function waitForProcessGroupExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while ((await processGroupRunning(child)) && Date.now() < deadline) await wait(10);
  return !(await processGroupRunning(child));
}

function makeProcessTerminator(
  child: ChildProcess,
  shutdownTimeoutMs: number,
): () => Promise<void> {
  let termination: Promise<void> | undefined;
  return () => {
    termination ??= (async () => {
      // Whether to signal is decided by the signal probe alone. The `/proc`
      // reading only judges when a signalled group has finished: a group of
      // zombies takes a signal harmlessly, while a reading that missed a live
      // member would leave it running.
      if (!processGroupExists(child)) return;
      signalProcessGroup(child, "SIGTERM");
      await waitForProcessGroupExit(child, shutdownTimeoutMs);
      if (!processGroupExists(child)) return;
      signalProcessGroup(child, "SIGKILL");
      const forcedShutdownTimeoutMs = Math.min(5_000, Math.max(250, shutdownTimeoutMs * 3));
      if (!(await waitForProcessGroupExit(child, forcedShutdownTimeoutMs))) {
        throw new Error("Codex process group did not terminate after SIGKILL.");
      }
    })();
    return termination;
  };
}

function cleanupEffect(cleanup: () => Promise<void>): Effect.Effect<void> {
  return Effect.tryPromise({
    try: cleanup,
    catch: () => new Error("Codex process cleanup failed."),
  }).pipe(Effect.orDie);
}

function safeDiagnostic(handler: CodexProcessOptions["onDiagnostic"], message: string): void {
  try {
    handler?.(message);
  } catch {
    // Diagnostics cannot affect lifecycle or reveal suppressed process output.
  }
}

export function probeCodexBinary(
  binaryPath: string,
  options: CodexProbeOptions = {},
): Effect.Effect<CodexBinaryProbe, ProviderFailure> {
  const invalid = validateBinaryPath(binaryPath);
  if (invalid !== undefined) return Effect.fail(invalid);

  const timeoutMs = options.timeoutMs ?? DEFAULT_VERSION_TIMEOUT_MS;
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
  // Preparing inside the suspend keeps one scratch directory per run: an
  // Effect a caller holds and never runs leaves nothing behind, and one it runs
  // twice does not hand the second run a directory the first already released.
  return Effect.suspend(() => {
    const probe = prepareConfinedVersionProbe({
      binaryPath,
      displayName: "Codex",
      environment: () =>
        codexProcessEnvironment(binaryPath, options.inheritedEnvironment ?? process.env),
      ...(options.confinement === undefined ? {} : { confinement: options.confinement }),
      ...(options.platform === undefined ? {} : { platform: options.platform }),
    });
    if (probe.status === "refused") return Effect.fail(failure(probe.reason, probe.message));
    const { launch } = probe;

    return Effect.callback<CodexBinaryProbe, ProviderFailure>((resume) => {
      const child = spawn(launch.command, [...launch.args], {
        cwd: launch.workingDirectory,
        detached: process.platform !== "win32",
        env: launch.environment,
        stdio: ["ignore", "pipe", "pipe"],
      });
      if (child.pid !== undefined) launch.onSpawned?.(child.pid);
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
      const terminateProcess = makeProcessTerminator(child, shutdownTimeoutMs);
      // The scratch directory outlives the process it was granted to unless it
      // goes away with it, and every settle path here runs the terminator.
      // Verified Windows lease cleanup runs before removing the scratch folder.
      const terminate = async () => {
        try {
          await terminateProcess();
          await launch.verifyCleanup?.();
        } finally {
          launch.release();
        }
      };
      // The version line is read from stdout alone. Codex writes the version
      // there and keeps stderr for advice: given a throwaway home it warns that
      // it cannot install its PATH aliases, which a version read does not need
      // and which folded into one buffer made the whole read unrecognizable.
      let output = Buffer.alloc(0);
      let outputOverflow = false;
      let settled = false;

      const cleanupListeners = () => {
        clearTimeout(timeout);
        child.stdout.off("data", onStdout);
        child.stderr.off("data", onStderr);
        child.off("error", onError);
        child.off("close", onClose);
      };
      const finish = (result: Effect.Effect<CodexBinaryProbe, ProviderFailure>) => {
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
                  Effect.fail(failure("provider-failed", "Codex process receipt is unavailable.")),
                );
            }
          },
          () =>
            resume(Effect.fail(failure("provider-failed", "Codex binary probe cleanup failed."))),
        );
      };
      const onStdout = (chunk: Buffer | string) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const remaining = PROBE_OUTPUT_BYTES - output.length;
        if (bytes.length > remaining) outputOverflow = true;
        if (remaining > 0) output = Buffer.concat([output, bytes.subarray(0, remaining)]);
      };
      // Stderr is still bounded, so a program that floods it is refused rather
      // than read forever; its bytes never reach the version line.
      let stderrBytes = 0;
      const onStderr = (chunk: Buffer | string) => {
        stderrBytes += Buffer.isBuffer(chunk) ? chunk.length : Buffer.from(chunk).length;
        if (stderrBytes > PROBE_OUTPUT_BYTES) outputOverflow = true;
      };
      const onError = () =>
        finish(
          Effect.fail(failure("unavailable", "Codex binary could not be started for probing.")),
        );
      const onClose = (code: number | null) => {
        if (outputOverflow) {
          finish(
            Effect.fail(failure("protocol", "Codex binary version output exceeded the limit.")),
          );
          return;
        }
        if (code !== 0) {
          finish(Effect.fail(failure("unavailable", "Codex binary probe did not succeed.")));
          return;
        }
        const version = parseCodexVersion(output.toString("utf8"));
        finish(
          version === undefined
            ? Effect.fail(failure("protocol", "Codex binary returned an unrecognized version."))
            : Effect.succeed({ binaryPath, version }),
        );
      };
      const timeout = setTimeout(
        () => finish(Effect.fail(failure("unavailable", "Codex binary probe timed out."))),
        timeoutMs,
      );

      child.stdout.on("data", onStdout);
      child.stderr.on("data", onStderr);
      child.once("error", onError);
      child.once("close", onClose);

      return cleanupEffect(async () => {
        if (settled) return;
        settled = true;
        cleanupListeners();
        await terminate();
      });
    });
  });
}

/**
 * Files in the account home that change what later threads may do: its
 * configuration (MCP servers, hooks, sandbox defaults), the variables Codex
 * loads from `.env`, its exec-policy rules, and the skills and instructions
 * every thread reads. The runtime writes its sessions, state databases, logs
 * and sign-in refresh under the same home, so the home is writable and these
 * are taken back out. A command under Codex's own `read-only` sandbox could
 * not write them, and a thread under Octant's must not gain that.
 */
const CODEX_HOME_AUTHORITY_ENTRIES = [
  ".env",
  "AGENTS.md",
  "AGENTS.override.md",
  "config.toml",
  "hooks.json",
  "plugins",
  "prompts",
  "rules",
  "skills",
] as const;

/**
 * The macOS services the runtime asks for beyond the shared builder's grants.
 * Measured with codex-cli 0.164.0 on macOS 27.0.1 against a ChatGPT sign-in:
 * without the preferences daemon (both names) and a read of its shared
 * memory, `account/read` failed with "failed to load workspace requirements"
 * (Codex reads its managed configuration through preferences); without
 * `com.apple.SecurityServer` it failed with "workspace routing discovery
 * failed" (its TLS client consults it). Each grant was bisected away alone
 * and the read failed again. None opens a file.
 */
const CODEX_SEATBELT_SERVICE_RULES = [
  '(allow mach-lookup (global-name "com.apple.cfprefsd.daemon") (global-name "com.apple.cfprefsd.agent"))',
  '(allow ipc-posix-shm-read-data (ipc-posix-name-prefix "apple.cfprefs."))',
  '(allow mach-lookup (global-name "com.apple.SecurityServer"))',
] as const;

interface CodexLaunch {
  readonly sandboxPolicy?: SandboxPolicySelection;
  readonly confined?: boolean;
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string | undefined;
  readonly environment: NodeJS.ProcessEnv;
  readonly release: () => void;
  readonly onSpawned?: (pid: number) => void;
  readonly verifyCleanup?: () => Promise<void>;
}

function existingRealPaths(paths: ReadonlyArray<string | undefined>): ReadonlyArray<string> {
  const resolved = new Set<string>();
  for (const path of paths) {
    if (path === undefined || !isAbsolute(path) || !existsSync(path)) continue;
    try {
      resolved.add(realpathSync(path));
    } catch {
      // A path that disappears between the checks is left out rather than
      // granted at a stale location.
    }
  }
  return [...resolved];
}

/**
 * Builds the app-server launch for one lease. Full access keeps the runtime
 * unwrapped, as the sandbox rules define it, and so does a level below it that
 * Codex's own sandbox holds (`codexRunsNativeSandbox`). Every other posture,
 * and the catalog lease, runs under Octant's deny-default profile: the thread's root (writable only
 * where the posture writes), the account home, a private temporary directory,
 * and the program itself. The rest of `HOME` is denied, which is what Codex's
 * own `read-only` sandbox never did: it reads the whole disk.
 */
export function prepareCodexLaunch(input: {
  readonly binaryPath: string;
  readonly args: ReadonlyArray<string>;
  readonly authority: CodexLaunchAuthority;
  readonly environment: NodeJS.ProcessEnv;
  readonly confinement: ProcessConfinementPort;
  readonly platform: NodeJS.Platform;
  /** The launch's own egress proxy; absent keeps open network below Full access. */
  readonly network?: ProviderRuntimeProxiedNetwork;
  /** The folder through which the runtime's own `ssh` reaches the Project's registered servers. */
  readonly servers?: ProviderServerAccess;
}):
  | { readonly status: "prepared"; readonly launch: CodexLaunch }
  | { readonly status: "refused"; readonly failure: ProviderFailure } {
  const { authority } = input;
  if (input.platform === "win32") return prepareWindowsCodexLaunch({ ...input, authority });
  if (
    authority.kind === "thread" &&
    authority.executionPolicy === "full-access" &&
    authority.strict !== true &&
    authority.fullAccessSandbox !== true &&
    authority.sandboxPolicy === undefined
  ) {
    return {
      status: "prepared",
      launch: {
        command: input.binaryPath,
        args: input.args,
        cwd: authority.root,
        environment: { ...input.environment, ...input.network?.environment },
        release: () => undefined,
      },
    };
  }
  if (authority.kind === "thread" && threadRunsNativeSandbox(authority)) {
    // Codex's own workspace-write sandbox holds each command it runs; each
    // turn names the Project's folders as its writable roots
    // (`codexTurnExecutionSettings`). The runtime itself runs as Codex does
    // on its own, so a command Codex asks to run outside its sandbox can be
    // approved, which it cannot raise under an external sandbox. A launch
    // behind the egress proxy keeps the proxy for the runtime's own traffic,
    // and its commands get no network unless one is approved to leave.
    return {
      status: "prepared",
      launch: {
        command: input.binaryPath,
        args: input.args,
        cwd: authority.root,
        environment: { ...input.environment, ...input.network?.environment },
        release: () => undefined,
      },
    };
  }
  let temporaryDirectory: string | undefined;
  const release = () => {
    if (temporaryDirectory !== undefined) {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  };
  try {
    temporaryDirectory = realpathSync(mkdtempSync(join(tmpdir(), "octant-codex-")));
    chmodSync(temporaryDirectory, 0o700);
    const root = authority.kind === "thread" ? realpathSync(authority.root) : temporaryDirectory;
    if (!statSync(root).isDirectory()) throw new Error("Codex root is not a directory.");
    // A folder removed from disk since it was added is left out rather than
    // failing the launch; the main folder above must still exist. A catalog
    // launch's read-only Project folders pass through `extraBoundRoots` (with
    // `writeBoundRoot: false`) rather than `readRoots`, because `readRoots`
    // feeds `processConfinementAccountRoots` as own-account credential exemptions.
    const extraFolders =
      authority.kind === "thread"
        ? existingRealPaths(authority.extraFolders ?? [])
        : existingRealPaths(authority.readOnlyFolders ?? []);
    const readOnlyFolders =
      authority.kind === "thread" ? existingRealPaths(authority.readOnlyFolders ?? []) : [];
    const mode = authority.kind === "thread" ? authority.mode : THREAD_ROUTE.text;
    const executionPolicy = authority.kind === "thread" ? authority.executionPolicy : "plan";
    const home = input.environment.HOME ?? homedir();
    const codexHome = input.environment.CODEX_HOME ?? join(home, ".codex");
    const accountRoots = existingRealPaths([codexHome, input.environment.CODEX_SQLITE_HOME]);
    const authorityEntries = existingRealPaths([codexHome]).flatMap((resolvedHome) =>
      CODEX_HOME_AUTHORITY_ENTRIES.map((entry) => join(resolvedHome, entry)),
    );
    const programPaths = existingRealPaths([
      input.binaryPath,
      dirname(input.binaryPath),
      codexPackageRoot(input.binaryPath),
    ]);
    const networkEgress =
      input.network === undefined
        ? materializeOsNetworkEgress(
            authority.kind === "thread"
              ? resolveProviderRuntimeEgressPolicy({
                  mode,
                  executionPolicy,
                  fullAccessSandbox: authority.fullAccessSandbox,
                })
              : resolveProbeEgressPolicy(),
          )
        : ({ kind: "proxied", endpoint: input.network.endpoint } as const);
    const environment: NodeJS.ProcessEnv = withServerAccess(
      { ...input.environment, ...input.network?.environment, TMPDIR: temporaryDirectory },
      input.servers,
    );
    const serverFolder = input.servers === undefined ? [] : [input.servers.folder];
    const openProfile =
      authority.kind === "thread" &&
      authority.strict === false &&
      authority.sandboxPolicy === undefined;
    const awsReadPaths = openProfile ? awsProfileReadPaths(input.environment) : [];
    const launch = input.confinement.prepare({
      executable: input.binaryPath,
      args: input.args,
      boundRoot: root,
      sandboxProviderChannel: true,
      ...(authority.kind === "thread" && authority.sandboxPolicy !== undefined
        ? { sandboxPolicy: authority.sandboxPolicy }
        : {}),
      extraBoundRoots: extraFolders,
      temporaryDirectory,
      networkEgress,
      writeBoundRoot: !(executionPolicy === "plan" || mode === THREAD_ROUTE.text),
      additionalWriteRoots: accountRoots,
      readRoots: [
        ...accountRoots,
        ...programPaths,
        ...serverFolder,
        ...readOnlyFolders,
        ...awsReadPaths,
      ],
      privateHomeAllowPaths: [
        root,
        ...extraFolders,
        temporaryDirectory,
        ...accountRoots,
        ...programPaths,
        ...serverFolder,
        ...readOnlyFolders,
        ...awsReadPaths,
      ],
      allowFileReadStar: true,
      // Outside Strict Codex's own tools may use the protected files inside
      // its folders, other providers' sign-ins excepted.
      ...(authority.kind === "thread" && authority.strict === false
        ? { protectedFiles: "provider-sign-ins" as const }
        : {}),
      ...(input.environment.PATH === undefined
        ? {}
        : { interpreterSearchPath: input.environment.PATH }),
      // Seatbelt applies the last matching rule, and the home's write grant is
      // emitted after the builder's own denials, so on macOS these follow it
      // as extra rules. Bubblewrap overlays each one read-only, and refuses a
      // path that does not exist, which Seatbelt simply denies creating.
      ...(input.platform === "darwin"
        ? {
            extraRules: [
              ...CODEX_SEATBELT_SERVICE_RULES,
              ...serverAccessSeatbeltRules(input.servers),
              ...authorityEntries.map((path) => seatbeltDenyRule("file-write*", path)),
            ],
          }
        : { additionalDenyWritePaths: authorityEntries.filter((path) => existsSync(path)) }),
    });
    return {
      status: "prepared",
      launch: {
        ...launch,
        cwd: root,
        environment: { ...environment, ...launch.environment },
        release,
        ...(authority.kind === "thread" && authority.sandboxPolicy !== undefined
          ? { sandboxPolicy: authority.sandboxPolicy }
          : {}),
      },
    };
  } catch (error) {
    release();
    return {
      status: "refused",
      failure: failure(
        error instanceof ProcessConfinementError && error.reason === "invalid-configuration"
          ? "invalid-configuration"
          : "incompatible",
        error instanceof ProcessConfinementError
          ? error.message
          : "Codex process confinement could not be prepared.",
      ),
    };
  }
}

const WINDOWS_STRICT_CODEX_SETUP_REFUSAL =
  "Codex cannot run under Strict with this Windows setup. No runtime was started.";

function windowsNativeRealpath(path: string): string {
  try {
    return process.platform === "win32" ? realpathSync.native(path) : path;
  } catch {
    return path;
  }
}

/** Drive-absolute paths that exist (on a Windows host), resolved natively. */
function existingWindowsNativePaths(
  paths: ReadonlyArray<string | undefined>,
): ReadonlyArray<string> {
  const resolved = new Set<string>();
  for (const path of paths) {
    if (path === undefined || windowsNativePath(path) === undefined) continue;
    if (process.platform === "win32" && !existsSync(path)) continue;
    const normalized = windowsNativePath(windowsNativeRealpath(path));
    if (normalized !== undefined) resolved.add(normalized);
  }
  return [...resolved];
}

/**
 * A Windows Strict Codex thread at Full access (maintainer decision,
 * 2026-11-22). The Codex process runs outside any Octant wall, with its own
 * home, sign-in and history, and is told to run every command in Codex's own
 * elevated Windows sandbox; the driver hands that sandbox the thread's
 * writable folders and the protected stores, and refuses the thread when the
 * sandbox's one-time setup is not done. Octant's AppContainer around the
 * whole process could not stay out of other threads' history: Codex writes
 * account-wide state under CODEX_HOME (rollouts in shared date folders, thread
 * writer locks, rollout compression), and anything the process may write its
 * commands could write too.
 *
 * What Codex's sandbox cannot express is refused here before anything runs,
 * as the AppContainer path refused it: proxy-only or blocked network, custom
 * protected-path rules and isolated credentials. A writable folder that
 * overlaps CODEX_HOME is refused too: Codex leaves its home out of its
 * commands' writable folders only when it is not itself granted.
 */
function prepareWindowsStrictCodexThread(input: {
  readonly binaryPath: string;
  readonly args: ReadonlyArray<string>;
  readonly authority: CodexLaunchAuthority & { readonly kind: "thread" };
  readonly environment: NodeJS.ProcessEnv;
  readonly network?: ProviderRuntimeProxiedNetwork;
}):
  | { readonly status: "prepared"; readonly launch: CodexLaunch }
  | { readonly status: "refused"; readonly failure: ProviderFailure } {
  const { authority } = input;
  const policy = authority.sandboxPolicy?.policy;
  if (
    input.network !== undefined ||
    policy?.network === "deny" ||
    policy?.hostServices === "blocked" ||
    (policy?.approvedDestinations?.length ?? 0) > 0 ||
    (policy?.localServices?.length ?? 0) > 0 ||
    (policy?.network === "existing-policy" && sandboxNetworkLimitsOn())
  ) {
    return { status: "refused", failure: failure("incompatible", WINDOWS_STRICT_NETWORK_REFUSAL) };
  }
  if ((policy?.filesystem.protectedPaths.length ?? 0) > 0 || policy?.credentials === "isolated") {
    return {
      status: "refused",
      failure: failure(
        "incompatible",
        "Windows Strict does not support custom protected-path rules or isolated credentials for Codex yet. No runtime was started.",
      ),
    };
  }
  const root = windowsNativeRealpath(authority.root);
  try {
    if (process.platform === "win32" && !statSync(root).isDirectory()) {
      throw new Error("Codex root is not a directory.");
    }
  } catch {
    return {
      status: "refused",
      failure: failure("incompatible", WINDOWS_STRICT_CODEX_SETUP_REFUSAL),
    };
  }
  const writableFolders = existingWindowsNativePaths([
    root,
    ...(authority.extraFolders ?? []),
    ...(policy?.filesystem.readWriteRoots ?? []),
  ]);
  // The profile handed to Codex's sandbox carries writable roots and denials
  // only, so a read-only folder beneath a writable one would be writable.
  // Such a layout is refused, as the AppContainer planner refused it.
  const writableForms = writableFolders
    .map((path) => windowsGuardPath(`${path}\\`))
    .filter((form): form is string => form !== undefined);
  const readOnlyBeneath = existingWindowsNativePaths([
    ...(authority.readOnlyFolders ?? []),
    ...(policy?.filesystem.readOnlyRoots ?? []),
  ]).find((path) => {
    const form = windowsGuardPath(`${path}\\`);
    return form !== undefined && writableForms.some((writable) => isSameOrInside(form, writable));
  });
  if (readOnlyBeneath !== undefined) {
    return {
      status: "refused",
      failure: failure(
        "incompatible",
        `Windows Strict cannot keep ${readOnlyBeneath} read-only beneath a writable folder. Choose a read-only folder outside the writable ones. No runtime was started.`,
      ),
    };
  }
  const home = input.environment.USERPROFILE ?? input.environment.HOME ?? homedir();
  const [codexHome] = existingWindowsNativePaths([
    input.environment.CODEX_HOME ?? `${home}\\.codex`,
  ]);
  if (codexHome !== undefined) {
    const codexHomeForm = windowsGuardPath(`${codexHome}\\`);
    const homeForm = windowsGuardPath(`${home}\\`);
    if (
      codexHomeForm !== undefined &&
      homeForm !== undefined &&
      isSameOrInside(homeForm, codexHomeForm)
    ) {
      return {
        status: "refused",
        failure: failure(
          "incompatible",
          "Windows Strict cannot use the user profile directory as CODEX_HOME.",
        ),
      };
    }
    const overlaps = writableFolders
      .map((path) => windowsGuardPath(`${path}\\`))
      .some(
        (writable) =>
          writable !== undefined &&
          codexHomeForm !== undefined &&
          (isSameOrInside(codexHomeForm, writable) || isSameOrInside(writable, codexHomeForm)),
      );
    if (overlaps) {
      return {
        status: "refused",
        failure: failure(
          "incompatible",
          "Windows Strict cannot grant a writable Project folder that overlaps CODEX_HOME.",
        ),
      };
    }
  }
  return {
    status: "prepared",
    launch: {
      command: windowsNativeRealpath(input.binaryPath),
      args: [...input.args, ...CODEX_WINDOWS_ELEVATED_SANDBOX_ARGS],
      cwd: root,
      environment: input.environment,
      release: () => undefined,
      ...(authority.sandboxPolicy === undefined ? {} : { sandboxPolicy: authority.sandboxPolicy }),
    },
  };
}

/**
 * A Codex catalog read for a Windows Strict host: inside the AppContainer and
 * Job Object launcher, with read-only access to the account home and a private
 * scratch root (including its own SQLite state), never unconfined.
 */
function prepareWindowsConfinedCatalog(input: {
  readonly binaryPath: string;
  readonly args: ReadonlyArray<string>;
  readonly authority: CodexLaunchAuthority;
  readonly environment: NodeJS.ProcessEnv;
  readonly confinement: ProcessConfinementPort;
}):
  | { readonly status: "prepared"; readonly launch: CodexLaunch }
  | { readonly status: "refused"; readonly failure: ProviderFailure } {
  let temporaryDirectory: string | undefined;
  const release = () => {
    if (temporaryDirectory !== undefined) releaseScratch(temporaryDirectory);
  };
  try {
    const createdScratch = mkdtempSync(join(tmpdir(), "octant-codex-"));
    temporaryDirectory =
      process.platform === "win32" ? realpathSync.native(createdScratch) : createdScratch;
    const scratchSqliteHome = join(temporaryDirectory, "codex-sqlite");
    mkdirSync(scratchSqliteHome, { recursive: true });
    const home = input.environment.USERPROFILE ?? input.environment.HOME ?? homedir();
    const accountReadRoots = existingWindowsNativePaths([
      input.environment.CODEX_HOME ?? `${home}\\.codex`,
    ]);
    const explicitReadOnly =
      input.authority.kind === "catalog"
        ? existingWindowsNativePaths(input.authority.readOnlyFolders ?? [])
        : [];
    const launch = input.confinement.prepare({
      executable: windowsNativeRealpath(input.binaryPath),
      args: input.args,
      boundRoot: temporaryDirectory,
      extraBoundRoots: [],
      writeBoundRoot: false,
      temporaryDirectory,
      readRoots: [...accountReadRoots],
      ...(explicitReadOnly.length === 0 ? {} : { explicitReadOnlyRoots: explicitReadOnly }),
      ownAccountPaths: [...accountReadRoots],
      networkEgress: "allow",
    });
    return {
      status: "prepared",
      launch: {
        ...launch,
        confined: true,
        cwd: temporaryDirectory,
        environment: {
          ...input.environment,
          ...launch.environment,
          CODEX_SQLITE_HOME: scratchSqliteHome,
          TMP: temporaryDirectory,
          TEMP: temporaryDirectory,
          TMPDIR: temporaryDirectory,
        },
        release,
      },
    };
  } catch (error) {
    release();
    return {
      status: "refused",
      failure: failure(
        error instanceof ProcessConfinementError && error.reason === "invalid-configuration"
          ? "invalid-configuration"
          : "incompatible",
        error instanceof ProcessConfinementError
          ? error.message
          : "Codex cannot run under Windows Strict with this setup. No runtime was started.",
      ),
    };
  }
}

/**
 * A Codex launch on Windows, decided from that launch's own authority.
 * Outside Strict, launches run unconfined (resolving npm shims without a
 * shell). Under canonical Strict, phase 1 admits verified native Codex `.exe`
 * at Full access inside the Windows AppContainer + Job Object sandbox; every
 * other Strict combination, shim, or proxy-only network policy is refused
 * before spawn without retrying unconfined.
 */
function prepareWindowsCodexLaunch(input: {
  readonly binaryPath: string;
  readonly args: ReadonlyArray<string>;
  readonly authority: CodexLaunchAuthority;
  readonly environment: NodeJS.ProcessEnv;
  readonly confinement: ProcessConfinementPort;
  readonly network?: ProviderRuntimeProxiedNetwork;
}):
  | { readonly status: "prepared"; readonly launch: CodexLaunch }
  | { readonly status: "refused"; readonly failure: ProviderFailure } {
  const { authority } = input;
  const form = codexWindowsLaunch(authority);
  if (form.status === "refused") {
    return { status: "refused", failure: failure("incompatible", form.reason) };
  }
  if (form.status === "confined") {
    const binaryRefusal = windowsStrictCodexBinaryRefusal(input.binaryPath);
    if (binaryRefusal !== undefined) {
      return { status: "refused", failure: failure("incompatible", binaryRefusal) };
    }
    return authority.kind === "thread"
      ? prepareWindowsStrictCodexThread({ ...input, authority })
      : prepareWindowsConfinedCatalog(input);
  }
  const program = resolveWindowsProviderProgram({
    displayName: "Codex",
    executable: input.binaryPath,
    args: input.args,
    environment: input.environment,
    programHint: CODEX_WINDOWS_PROGRAM_HINT,
  });
  if (program.status === "refused") {
    return { status: "refused", failure: failure("invalid-configuration", program.message) };
  }
  if (authority.kind === "thread") {
    return {
      status: "prepared",
      launch: {
        command: program.command,
        args: program.args,
        cwd: authority.root,
        environment: input.environment,
        release: () => undefined,
      },
    };
  }
  // A catalog read gets a scratch working directory of its own, removed when
  // the read ends.
  let scratch: string;
  try {
    scratch = mkdtempSync(join(tmpdir(), "octant-codex-catalog-"));
  } catch {
    return {
      status: "refused",
      failure: failure("unavailable", "Codex catalog folder could not be created."),
    };
  }
  return {
    status: "prepared",
    launch: {
      command: program.command,
      args: program.args,
      cwd: scratch,
      environment: input.environment,
      // Windows refuses to remove a folder that is still a process's working
      // directory (EBUSY), and a tree just stopped can hold it for longer than
      // a short retry covers: CI catalog reads failed their cleanup that way
      // even with Node's retries. The folder is an empty scratch directory, so
      // a late removal is retried in the background instead of failing a read
      // whose process has already stopped.
      release: () => releaseScratch(scratch),
    },
  };
}

function releaseScratch(scratch: string): void {
  try {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    const retry = setTimeout(() => {
      void rm(scratch, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }).catch(
        () => undefined,
      );
    }, 1_000);
    retry.unref();
  }
}

/**
 * The npm launcher (`bin/codex.js`) starts the platform binary vendored in the
 * package beside it, so the launch has to read and execute inside that package.
 * A native binary needs only itself.
 */
function codexPackageRoot(binaryPath: string): string | undefined {
  try {
    const program = realpathSync(binaryPath);
    if (!program.endsWith(".js")) return undefined;
    const packageRoot = dirname(dirname(program));
    return existsSync(join(packageRoot, "package.json")) ? packageRoot : undefined;
  } catch {
    return undefined;
  }
}

function acquireCodexAppServer(
  launch: CodexLaunch,
  version: string,
  options: ResolvedCodexProcessOptions,
  onProcessStarted?: ProviderProcessStartedListener,
): Effect.Effect<ManagedCodexConnection, ProviderFailure> {
  return Effect.callback<ManagedCodexConnection, ProviderFailure>((resume) => {
    const child = spawn(launch.command, [...launch.args], {
      ...(launch.cwd === undefined ? {} : { cwd: launch.cwd }),
      detached: process.platform !== "win32",
      env: launch.environment,
      stdio: ["pipe", "pipe", "pipe"],
    });
    if (child.pid !== undefined) launch.onSpawned?.(child.pid);
    trackSandboxChild(launch.sandboxPolicy, child);
    const terminateGroup = makeProcessTerminator(child, options.shutdownTimeoutMs);
    const rpc = makeCodexRpcClient({
      stdin: child.stdin,
      stdout: child.stdout,
      stderr: child.stderr,
      limits: {
        requestTimeoutMs: options.startupTimeoutMs,
        ...(options.stderrBytes === undefined ? {} : { stderrBytes: options.stderrBytes }),
      },
      onStderr: (capture) => reportStderr(options.onDiagnostic, capture),
    });
    let settled = false;

    const childExited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    let ownershipReady: Promise<void> = Promise.resolve();
    if (child.pid !== undefined && onProcessStarted !== undefined) {
      ownershipReady = onProcessStarted({ pid: child.pid, exited: childExited }).then(
        () => undefined,
      );
      void ownershipReady.catch(() => undefined);
    }
    let cleanupPromise: Promise<void> | undefined;
    const cleanup = () => {
      cleanupPromise ??= (async () => {
        const suppressStdinError = () => undefined;
        const removeStdinErrorSuppression = () => child.stdin.off("error", suppressStdinError);
        child.stdin.on("error", suppressStdinError);
        child.stdin.once("close", removeStdinErrorSuppression);
        const close = rpc.close();
        try {
          await Promise.race([childExited, wait(25)]);
          await terminateGroup();
          await launch.verifyCleanup?.();
        } finally {
          launch.release();
          child.stdin.destroy();
          await Promise.race([close.catch(() => undefined), wait(options.shutdownTimeoutMs)]);
        }
      })();
      return cleanupPromise;
    };
    const exited = Promise.race([
      childExited.then(() => ({ kind: "child" as const })),
      rpc.exited.then(
        () => ({ kind: "rpc" as const }),
        (error: unknown) => ({ kind: "rpc-failure" as const, error }),
      ),
    ]).then(async (result) => {
      if (result.kind === "child") return;
      await cleanup();
      if (result.kind === "rpc-failure") throw result.error;
    });
    void exited.catch(() => undefined);
    const finishFailure = (providerFailure: ProviderFailure) => {
      if (settled) return;
      settled = true;
      child.off("error", onError);
      child.off("exit", onEarlyExit);
      void cleanup().then(
        () => resume(Effect.fail(providerFailure)),
        () => resume(Effect.fail(failure("provider-failed", "Codex process cleanup failed."))),
      );
    };
    const onError = () =>
      finishFailure(
        failure(
          "unavailable",
          launch.confined === true
            ? "Confined Codex runtime did not start successfully."
            : "Codex app-server could not be started.",
        ),
      );
    const onEarlyExit = () =>
      finishFailure(
        failure(
          "unavailable",
          launch.confined === true
            ? "Confined Codex runtime did not start successfully and exited before initialization."
            : "Codex app-server exited before initialization.",
        ),
      );

    child.once("error", onError);
    child.once("exit", onEarlyExit);

    void (async () => {
      try {
        await ownershipReady;
        await rpc.request(
          "initialize",
          {
            clientInfo: {
              name: "Octant",
              title: "Octant",
              version: options.octantVersion,
            },
            // Dynamic tools are an experimental app-server field. Opt in at
            // connection startup so a later thread/start can carry the
            // app-owned catalogue through the structured protocol.
            capabilities: { experimentalApi: true, requestAttestation: false },
          },
          decodeInitializeResult,
        );
        await rpc.notify("initialized");
        if (settled || child.pid === undefined) return;
        settled = true;
        child.off("error", onError);
        child.off("exit", onEarlyExit);
        resume(
          Effect.succeed({
            connection: { version, pid: child.pid, rpc, exited },
            terminate: cleanup,
          }),
        );
      } catch (error) {
        finishFailure(initializationFailure(error));
      }
    })();

    return cleanupEffect(async () => {
      if (!settled) settled = true;
      child.off("error", onError);
      child.off("exit", onEarlyExit);
      await cleanup();
    });
  });
}

function reportStderr(
  handler: CodexProcessOptions["onDiagnostic"],
  capture: CodexRpcStderrCapture,
): void {
  if (capture.capturedBytes === 0) return;
  safeDiagnostic(
    handler,
    `Codex app-server stderr captured (${capture.capturedBytes} bytes${capture.truncated ? ", truncated" : ""}).`,
  );
}

function initializationFailure(error: unknown): ProviderFailure {
  if (error instanceof CodexRpcClientFailure && error.kind === "timeout") {
    return failure(
      "unavailable",
      "Codex app-server did not initialize before the startup timeout.",
    );
  }
  if (error instanceof CodexRpcClientFailure && error.kind === "protocol") {
    return failure("protocol", "Codex app-server initialization response was invalid.");
  }
  return failure("unavailable", "Codex app-server initialization failed.");
}

export function makeCodexProcessLive(options: CodexProcessOptions = {}): CodexProcessPort {
  const resolved = {
    inheritedEnvironment: options.inheritedEnvironment,
    onDiagnostic: options.onDiagnostic,
    octantVersion: options.octantVersion ?? DEFAULT_OCTANT_VERSION,
    shutdownTimeoutMs: options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS,
    startupTimeoutMs: options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS,
    stderrBytes: options.stderrBytes,
    versionProbeConfinement: options.versionProbeConfinement,
  };
  const platform = options.platform ?? process.platform;
  const packagedWindowsLauncher =
    platform === "win32" && options.windowsConfinement === undefined
      ? resolvePackagedWindowsConfineLauncher()
      : undefined;
  const windowsConfinement =
    options.windowsConfinement ??
    (packagedWindowsLauncher === undefined ? undefined : { launcherPath: packagedWindowsLauncher });
  const confinement =
    options.confinement ??
    makeProcessConfinementLive({
      platform,
      ...(windowsConfinement === undefined ? {} : { windowsConfinement }),
    });
  // One port serves every Codex instance, and on a server each signs in as
  // that server's login, so its answer is held per server alone.
  const serverSignIns = new ServerSignIns(readCodexSignInOnServer);

  return {
    start: ({ binaryPath, authority: requested, environment, onProcessStarted, server }) =>
      Effect.suspend(() => {
        if (server !== undefined) {
          // Octant's own sandbox cannot run on a server, so a Strict launch
          // there is refused rather than run without the sandbox it promises.
          if (requested.kind !== "thread" || requested.strict !== false) {
            return Effect.fail(failure("unsupported", SERVER_STRICT_REFUSAL));
          }
          // Full access's opt-in sandbox is Octant's profile too, so it is
          // refused there rather than run unconfined and unprompted.
          if (requested.fullAccessSandbox === true) {
            return Effect.fail(failure("unsupported", SERVER_FULL_ACCESS_SANDBOX_REFUSAL));
          }
          return startCodexOnServer({
            placement: server,
            octantVersion: resolved.octantVersion,
            signIns: serverSignIns,
            sandboxed: requested.executionPolicy !== "full-access",
            args: (version) =>
              codexAppServerArgs(version, {
                ...(requested.ownSubagents === true ? { ownSubagents: true } : {}),
                ...(requested.ownMemory === true ? { ownMemory: true } : {}),
                ...(requested.ownTelemetry === true ? { ownTelemetry: true } : {}),
              }),
          });
        }
        let terminate: (() => Promise<void>) | undefined;
        const authority: CodexLaunchAuthority =
          requested.kind === "catalog" && platform === "win32"
            ? options.windowsCatalogUnconfined?.() === true
              ? { ...requested, unconfinedOnWindows: true }
              : windowsConfinement !== undefined || options.confinement !== undefined
                ? { ...requested, confinedOnWindows: true }
                : requested
            : requested;
        // A native launch probes its executable natively. Metadata and version
        // results never authorize a restricted launch; Strict admits it afresh.
        const versionProbeConfinement = runsWithoutOctantConfinement(authority, platform)
          ? UNCONFINED
          : resolved.versionProbeConfinement;
        // On Windows a thread launch reads its version unconfined, outside Strict
        // and under it alike: under Strict only the commands Codex runs are
        // confined, by Codex's own sandbox, after a native `.exe` is verified.
        // A Strict catalog read probes inside the AppContainer sandbox (never
        // unconfined). Every other Windows Strict combination refuses before
        // probe or spawn.
        const windowsLaunch = platform === "win32" ? codexWindowsLaunch(authority) : undefined;
        if (windowsLaunch?.status === "refused") {
          return Effect.fail(failure("incompatible", windowsLaunch.reason));
        }
        if (windowsLaunch?.status === "confined") {
          const binaryRefusal = windowsStrictCodexBinaryRefusal(binaryPath);
          if (binaryRefusal !== undefined) {
            return Effect.fail(failure("incompatible", binaryRefusal));
          }
          if (
            authority.kind === "catalog" &&
            options.confinement === undefined &&
            windowsConfinement === undefined
          ) {
            return Effect.fail(
              failure(
                "incompatible",
                "Codex cannot run under Windows Strict with this installation: octant-windows-confine.exe is unavailable.",
              ),
            );
          }
        }
        const strict = !(authority.kind === "thread" && authority.strict === false);
        const launchEnvironment =
          environment ??
          (resolved.inheritedEnvironment === undefined
            ? undefined
            : codexProcessEnvironment(binaryPath, resolved.inheritedEnvironment, strict));
        // Codex never creates its home: it refuses one that is missing with
        // "CODEX_HOME points to …, but that path does not exist" (codex-cli
        // 0.162.1). An account's assigned home is new, so it has to exist
        // before the first start, and before the person runs the sign-in
        // command against it.
        const accountHome = environment?.CODEX_HOME;
        if (accountHome !== undefined && isAbsolute(accountHome)) {
          try {
            mkdirSync(accountHome, { recursive: true, mode: 0o700 });
          } catch {
            return Effect.fail(
              failure("invalid-configuration", "Codex account home could not be created."),
            );
          }
        }
        return Effect.acquireRelease(
          Effect.gen(function* () {
            const probe = yield* probeCodexBinary(binaryPath, {
              ...(launchEnvironment === undefined
                ? {}
                : { inheritedEnvironment: launchEnvironment }),
              shutdownTimeoutMs: resolved.shutdownTimeoutMs,
              ...(onProcessStarted === undefined ? {} : { onProcessStarted }),
              platform,
              ...(windowsLaunch === undefined
                ? versionProbeConfinement === undefined
                  ? {}
                  : { confinement: versionProbeConfinement }
                : windowsLaunch.status === "confined" && authority.kind === "catalog"
                  ? { confinement: resolved.versionProbeConfinement ?? confinement }
                  : {
                      confinement: windowsUnconfinedLaunch({
                        displayName: "Codex",
                        ...(launchEnvironment === undefined
                          ? {}
                          : { environment: launchEnvironment }),
                        programHint: CODEX_WINDOWS_PROGRAM_HINT,
                      }),
                    }),
            });
            const appServerEnvironment =
              launchEnvironment ?? codexProcessEnvironment(binaryPath, process.env, strict);
            const runtimePolicy = authority.kind === "thread" ? authority.executionPolicy : "plan";
            const keepsSandbox =
              runtimePolicy === "full-access" &&
              authority.kind === "thread" &&
              (authority.fullAccessSandbox === true || windowsLaunch?.status === "confined");
            // Full access that keeps the sandbox stays inside Octant's profile,
            // so its network is held as Accept edits' is, as Claude's sandbox
            // asks for it; open Full access gets no proxy, and neither does a
            // Windows launch (which refuses proxied network rather than running
            // a loopback proxy an AppContainer cannot reach).
            const network =
              (runtimePolicy === "full-access" && !keepsSandbox) || windowsLaunch !== undefined
                ? undefined
                : yield* acquireProviderRuntimeNetwork(options.runtimeNetwork, {
                    ...(authority.kind === "thread" && authority.sandboxPolicy !== undefined
                      ? { sandboxPolicy: authority.sandboxPolicy }
                      : {}),
                    runtime: "codex",
                    root: authority.kind === "thread" ? authority.root : "",
                    executionPolicy: keepsSandbox ? "auto-accept-edits" : runtimePolicy,
                    environment: appServerEnvironment,
                  });
            // Below Full access a native-sandbox launch uses the person's own
            // SSH setup; at Full access, registered aliases still route through
            // Octant's scoped signer while unregistered hosts keep ~/.ssh/config.
            const servers =
              authority.kind === "thread" &&
              (!threadRunsNativeSandbox(authority) || runtimePolicy === "full-access") &&
              windowsLaunch === undefined
                ? yield* acquireProviderServerAccess(
                    authority.kind === "thread" &&
                      authority.sandboxPolicy?.policy.hostServices === "blocked"
                      ? undefined
                      : options.serverAccess,
                    {
                      root: authority.root,
                      // Inside Octant's profile the person's own SSH setup is
                      // out of reach, so a sandboxed launch gets the server
                      // folder the guarded levels get.
                      executionPolicy: keepsSandbox ? "auto-accept-edits" : runtimePolicy,
                    },
                  )
                : undefined;
            const prepared = prepareCodexLaunch({
              binaryPath,
              args: codexAppServerArgs(
                probe.version,
                authority.kind === "thread"
                  ? {
                      ...(authority.ownSubagents === true ? { ownSubagents: true } : {}),
                      ...(authority.ownMemory === true ? { ownMemory: true } : {}),
                      ...(authority.ownTelemetry === true ? { ownTelemetry: true } : {}),
                    }
                  : {},
              ),
              authority,
              environment: appServerEnvironment,
              confinement,
              platform,
              ...(network === undefined ? {} : { network }),
              ...(servers === undefined ? {} : { servers }),
            });
            if (prepared.status === "refused") return yield* Effect.fail(prepared.failure);
            const managed = yield* acquireCodexAppServer(
              prepared.launch,
              probe.version,
              { ...resolved, inheritedEnvironment: launchEnvironment },
              onProcessStarted,
            );
            terminate = managed.terminate;
            const windowsDenyNetwork =
              windowsLaunch?.status === "confined" &&
              authority.kind === "thread" &&
              authority.sandboxPolicy?.policy.network === "deny";
            return network === undefined && !windowsDenyNetwork
              ? { ...managed.connection, networkOpen: true }
              : managed.connection;
          }),
          () => (terminate === undefined ? Effect.void : cleanupEffect(terminate)),
          { interruptible: true },
        );
      }),
  };
}
