import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { githubLaunchEnvironment } from "../github/ghProfileEnvironment";
import { sandboxAuthorityDirectory, trackSandboxChild } from "../process/sandboxRuntimePolicy";
import { startLinuxControlRelay, type LinuxControlRelay } from "../process/linuxControlRelay";
import type { SandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import { spawn, type ChildProcessByStdio } from "node:child_process";
import { stopWindowsProcessTree } from "../process/windowsProcessTree";
import {
  chmodSync,
  constants,
  accessSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { randomBytes } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { createServer } from "node:net";
import type { Readable } from "node:stream";
import type {
  ProviderExecutionPolicy,
  ProviderFailure,
  ProviderProcessDiagnostic,
} from "@octant/contracts";
import type { PermissionV2Rule } from "@opencode-ai/sdk/v2/types";
import { Cause, Effect, Exit, Option, type Scope } from "effect";
import { childProcessEnvironment } from "../childProcessEnvironment";
import { prepareConfinedVersionProbe } from "../process/confinedVersionProbe";
import { nothingLeftToSignal } from "../process/processGroupRunningMember";
import {
  resolveWindowsProviderProgram,
  windowsUnconfinedLaunch,
} from "../process/windowsProviderProgram";
import {
  providerHoldsLevelWithoutSandbox,
  WINDOWS_SANDBOX_MISSING_REASON,
  windowsProviderLaunch,
  type WindowsProviderLaunch,
} from "@octant/domain/guardrail-policy";
import {
  makeProcessConfinementLive,
  ProcessConfinementError,
  seatbeltAllowLiteralMetadataRule,
  seatbeltAllowLiteralReadRule,
  type ProcessConfinementPort,
} from "../process/seatbeltProfile";
import {
  materializeOsNetworkEgress,
  resolveProviderRuntimeEgressPolicy,
} from "../process/threadEgressPolicy";
import { secretGuardRefusal } from "../process/secretGuard";
import { makeBoundedProviderStderr } from "./providerProcessDiagnostic";
import { MODEL_PROVIDER_CREDENTIAL_VARIABLES } from "@octant/domain";
import { awsProfileReadPaths, providerHostEnvironment } from "./providerHostEnvironment";
import type { ProviderOwnChannels } from "@octant/provider-sdk";
import { HOST_PASSTHROUGH_VARIABLES } from "./acpProfiles";
import {
  guardsForOwnChannels,
  launchOwnChannels,
  strictLetThroughEnvironment,
} from "./providerOwnChannels";
import type { ProviderProcessStartedListener } from "./providerRuntimeRegistry";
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

export interface OpenCodeBinaryProbe {
  readonly binaryPath: string;
  readonly version: string;
}

export interface OpenCodeServerConnection {
  /** Attested only when user/project MCP, plugins, and skills cannot enter an OS-confined process. */
  readonly isolatedConfiguration?: true;
  /**
   * Attested when an outside-Strict launch with no Octant sandbox (any Windows
   * launch, or Work and Code elsewhere per `providerHoldsLevelWithoutSandbox`)
   * runs a verified release with Octant's private configuration (no Project
   * config loaded), admitting app-managed tools without claiming OS
   * confinement.
   */
  readonly privateConfiguration?: true;
  /**
   * The launch reads the person's own OpenCode configuration and data folders
   * as OpenCode does in a terminal, with Octant's rules layered on top
   * (`openCodeRunsOnOwnConfiguration`). Never set with either attestation
   * above: the person's plugins, agents and tool servers are in the process.
   */
  readonly ownConfiguration?: true;
  /**
   * A Work or Code launch outside Strict and outside Plan that started with
   * no Octant sandbox (`openCodeStartsUnconfined`), whichever configuration
   * it reads. Octant's tools are admitted there beside whatever the process
   * loaded, without claiming they are the only ones in it.
   */
  readonly unsandboxed?: true;
  readonly authorization: string;
  readonly pid: number;
  /** The release the binary's version read printed before startup. */
  readonly version?: string;
  /**
   * Owner-only scratch directory of this launch. The launch profile lets the
   * confined process read it, unlike the host temporary directory beneath the
   * denied `/private`, and it is removed with the process.
   */
  readonly temporaryDirectory?: string;
  readonly url: URL;
}

export interface OpenCodeProcessStartInput {
  readonly binaryPath: string;
  readonly cwd: string;
  /** The Project's extra folders, granted what `cwd` is granted. */
  readonly extraFolders?: ReadonlyArray<string>;
  /** Folders read at every level and written at none: the thread's attachments folder. */
  readonly readOnlyFolders?: ReadonlyArray<string>;
  /** Product mode used to derive the OS process policy before launch. */
  readonly mode?: ThreadRoute;
  /** Effective thread policy used to derive filesystem/process/network limits. */
  readonly executionPolicy?: ProviderExecutionPolicy;
  /**
   * A Full access thread that keeps the sandbox: its permission rules stay
   * Full access's (the caller passes them), but the server takes the wall,
   * network and server access Accept edits has. Absent, Full access runs
   * unwrapped.
   */
  readonly fullAccessSandbox?: boolean;
  readonly sandboxPolicy?: SandboxPolicySelection;
  /**
   * Whether the launch is Strict; absent is Strict. Outside Strict the wall
   * refuses only other providers' sign-ins among the protected files, so
   * OpenCode's own tools use the rest as they do on their own. Below Full
   * access, Work and Code outside Strict run with no Octant sandbox, held by
   * OpenCode's own permission rules (`openCodeStartsUnconfined`); on Windows
   * a launch below Full access runs only outside Strict, the same way.
   */
  readonly strict?: boolean;
  /**
   * The person's provider telemetry and self-update switches, read only
   * outside Strict (OpenCode has no telemetry guard of Octant's, so only its
   * self-update guard follows them), and the host variables they let through
   * to OpenCode, read only under Strict (`openCodeGuardedEnvironment`).
   */
  readonly ownChannels?: ProviderOwnChannels;
  /**
   * `probe` for the readiness check Settings runs, which serves no one thread
   * and carries no Strict value of its own. On Windows it runs only for a host
   * whose new threads run with no Octant sandbox (`windowsCatalogUnconfined`).
   */
  readonly purpose?: "probe";
  /** Exact loopback ports owned by this connection's app-managed tool bridges. */
  readonly loopbackPorts?: ReadonlyArray<number>;
  /**
   * The permission rules for every session this process serves, in last-match
   * order. Session create accepts no ruleset, so these are written into the
   * launch's configuration; a launch without them denies all.
   */
  readonly permissions?: ReadonlyArray<PermissionV2Rule>;
  /**
   * The launch's own egress proxy, set by this port below Full access when
   * the host routes runtimes through it. A caller's value is ignored.
   */
  readonly network?: ProviderRuntimeProxiedNetwork;
  /**
   * The folder through which OpenCode's own `ssh` reaches the Project's
   * registered servers, set by this port below Full access. A caller's value
   * is ignored.
   */
  readonly servers?: ProviderServerAccess;
  /**
   * The person let OpenCode load its own skills: the launch keeps the
   * `.claude/skills` and `.agents/skills` discovery OpenCode does by itself and
   * does not deny the `skill` permission. Its project configuration and
   * plugins stay off unless `projectConfig` is set.
   */
  readonly ownSkills?: true;
  /**
   * A Project the person trusted for OpenCode, outside Plan and Chat:
   * `OPENCODE_DISABLE_PROJECT_CONFIG` goes, so OpenCode loads the Project's
   * own `opencode.json(c)` and `.opencode` agents, plugins, and commands as it
   * does on its own (maintainer decision, 2026-11-14). Those files load after
   * the private configuration and may override Octant's rules, which the
   * person accepted by trusting the Project; the launch is then never
   * attested as isolated. Ignored in Plan and Chat, which keep it set.
   */
  readonly projectConfig?: true;
  /**
   * The person let OpenCode run as itself with its tool servers: these are the
   * MCP servers they added to their own configuration, written into the
   * private one, and namespaced tools are no longer denied outright (the
   * session's rules decide them). Absent keeps every tool server off. A
   * launch on the person's own configuration (`openCodeRunsOnOwnConfiguration`)
   * writes none of them: OpenCode starts the servers its configuration names.
   */
  readonly ownToolServers?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /**
   * The person let OpenCode run as itself with its tool servers off, and
   * nothing in their own configuration outranks the policy that holds those
   * servers off (`createOwnOpenCodeProfile`), so the launch may still read
   * that configuration. Never set with `ownToolServers`.
   */
  readonly ownToolServersOff?: true;
  /**
   * The person let OpenCode run as itself: a launch outside Strict also finds
   * their global `AGENTS.md` where OpenCode looks for it, as it does on its
   * own (see `openCodeGlobalAgentsInstructionFile`).
   */
  readonly runsAsItself?: true;
  /**
   * The person's Background compaction switch for the sessions this process
   * serves. Off or absent, a release that reads it starts with OpenCode's
   * background preparation off (`openCodeHoldsBackgroundCompactionOff`); on,
   * OpenCode's own setting stands. A running process keeps the value it
   * started with.
   */
  readonly backgroundCompaction?: boolean;
}

export interface OpenCodeProcessPort {
  readonly start: (
    input: OpenCodeProcessStartInput & {
      readonly onProcessStarted?: ProviderProcessStartedListener;
    },
  ) => Effect.Effect<OpenCodeServerConnection, ProviderFailure, Scope.Scope>;
}

export interface OpenCodeProcessOptions {
  readonly inheritedEnvironment?: NodeJS.ProcessEnv;
  readonly confinement?: ProcessConfinementPort;
  /**
   * The platform `confinement` confines for — the dialect launch-local rules
   * are written in, not necessarily the platform this process runs on.
   */
  readonly platform?: NodeJS.Platform;
  /** Optional host-owned routing projection; credentials remain provider-owned. */
  readonly runtimeConfigResolver?: OpenCodeConfigResolver;
  readonly onDiagnostic?: (message: string) => void;
  readonly shutdownTimeoutMs?: number;
  readonly startupTimeoutMs?: number;
  /** Routes the runtime through its own egress proxy below Full access. */
  readonly runtimeNetwork?: ProviderRuntimeNetworkPort;
  /** The Project's registered servers, for the runtime's own `ssh` below Full access. */
  readonly serverAccess?: ProviderServerAccessPort;
  /**
   * Whether a readiness check on a Windows host runs unconfined, because the
   * host's new threads run with no Octant sandbox; read as each check starts.
   * Absent, a Windows readiness check refuses.
   */
  readonly windowsCatalogUnconfined?: () => boolean;
}

export interface OpenCodeProbeOptions {
  readonly confinement?: ProcessConfinementPort;
}

export interface OpenCodeProcessDependencies {
  readonly terminateProcessGroup?: (pid: number) => Promise<void>;
  readonly reserveLoopbackPort?: () => Promise<number>;
}

/**
 * The switches an OpenCode launch sets unless something lifts one: no updater,
 * no model fetch, no `.claude` skills, no Project configuration
 * (`openCodeLaunchGuards`). The version read keeps them all, since a read with
 * no network and only a scratch home is exactly where an update or fetch
 * attempt can stall. Read from the installed opencode v2.4.1 binary, it reads
 * each of these four and has no switch for its default plugins or its
 * language-server download.
 *
 * `OPENCODE_DISABLE_CLAUDE_CODE` is not set: read from the installed opencode
 * v2.2.0 binary, the server reads `.claude` skills only when neither it nor
 * `OPENCODE_DISABLE_CLAUDE_CODE_SKILLS` is set, so the skills switch alone
 * keeps them off.
 */
const OPENCODE_GUARDS = {
  OPENCODE_DISABLE_AUTOUPDATE: "1",
  OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: "1",
  OPENCODE_DISABLE_MODELS_FETCH: "1",
  OPENCODE_DISABLE_PROJECT_CONFIG: "1",
} as const;

/**
 * The guards for a launch whose person let OpenCode load its own skills: the
 * switch that keeps OpenCode from reading `.claude/skills` goes, and every
 * other guard (updater, model fetch, project configuration) stays.
 */
function openCodeGuardsWithOwnSkills(): Readonly<Record<string, string>> {
  const { OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: _compatibilitySkillsOff, ...kept } = OPENCODE_GUARDS;
  return kept;
}

/**
 * The guards a launch keeps: `projectConfig` lifts only the Project
 * configuration switch, and `selfUpdate` only the updater switch. A launch on
 * the person's own configuration keeps the same ones: the model catalogue
 * fetch stays off there too, since it is neither telemetry nor a self-update
 * as those two switches are defined, and that launch reads the catalogue the
 * person's own OpenCode already cached.
 */
function openCodeLaunchGuards(
  ownSkills: boolean,
  projectConfig: boolean,
  selfUpdate: boolean,
): Readonly<Record<string, string>> {
  const guards = guardsForOwnChannels(
    ownSkills ? openCodeGuardsWithOwnSkills() : OPENCODE_GUARDS,
    { selfUpdate: ["OPENCODE_DISABLE_AUTOUPDATE"] },
    { telemetry: false, selfUpdate },
  );
  if (!projectConfig) return guards;
  const { OPENCODE_DISABLE_PROJECT_CONFIG: _projectConfigOff, ...kept } = guards;
  return kept;
}

/**
 * Whether a launch keeps Strict's guards: an explicit sandbox and a Full
 * access thread that keeps the sandbox keep them as Strict does, as every
 * other provider launch does.
 */
function launchIsStrict(input: OpenCodeProcessStartInput): boolean {
  return (
    input.strict !== false || input.fullAccessSandbox === true || input.sandboxPolicy !== undefined
  );
}

/**
 * Whether a launch reads the person's own OpenCode configuration instead of
 * Octant's private one: a session outside Strict, in Work or Code
 * outside Plan, started with no Octant sandbox, whose person let OpenCode run
 * as itself with its tool servers (maintainer decision, 2026-11-25). The
 * private configuration kept six routing keys of the person's file, so their
 * agents, commands, plugins, instructions, formatters and language servers
 * never loaded. Everything else keeps the private configuration: Strict,
 * Chat, Plan, a kept or chosen sandbox (whose wall opens only the private
 * folders), the readiness check, a session whose setup is off, one whose tool
 * servers are off where they cannot be held off in the person's own file
 * (`ownToolServersOff`), and a release older than the one read for how it
 * orders the inline configuration Octant's rules ride on
 * (`openCodeServesOwnConfiguration`).
 */
export function openCodeRunsOnOwnConfiguration(
  input: OpenCodeProcessStartInput,
  version: string | undefined,
): boolean {
  return (
    openCodeServesOwnConfiguration(version) &&
    input.runsAsItself === true &&
    (input.ownToolServers !== undefined || input.ownToolServersOff === true) &&
    input.purpose !== "probe" &&
    !launchIsStrict(input) &&
    (input.mode === THREAD_ROUTE.folder || input.mode === THREAD_ROUTE.checkout) &&
    input.executionPolicy !== undefined &&
    input.executionPolicy !== "plan" &&
    openCodeStartsUnconfined(input)
  );
}

/**
 * The host variables a Strict thread's launch receives, beside the model
 * providers' keys and the names the person let through: what any program
 * needs to start (the ACP agents' list), and where OpenCode keeps its own
 * sign-ins. Started with only these and a scratch home, opencode v2.4.1
 * served its provider and model routes (2026-11-25). OpenCode signs in to a
 * model provider from its own store under `XDG_DATA_HOME` or from that
 * provider's key, so both stay; a sign-in that rides on any other variable
 * (an AWS profile, a proxy, a key the person's configuration names through
 * `{env:NAME}`) reaches a Strict launch only once the person lets it through.
 */
const STRICT_PASSTHROUGH_VARIABLES: ReadonlySet<string> = new Set([
  ...HOST_PASSTHROUGH_VARIABLES,
  "XDG_DATA_HOME",
]);

/**
 * The environment a launch that keeps Strict's guards starts from. A Strict
 * thread gets the fixed list, every model provider's key (OpenCode signs in
 * to any of them itself), the locale, and the names the person let through to
 * OpenCode (Settings > Providers & Models), laid under the rest so the
 * launch's own variables win. It used to get the whole host environment less
 * Octant's broker variables, so a Strict agent's commands read the person's
 * `GH_TOKEN` and every other secret their shell held. A thread outside Strict
 * that kept or chose a sandbox, and the readiness check, which serves no one
 * thread and reads no let-through list, keep the host environment as before.
 */
function openCodeGuardedEnvironment(
  inherited: NodeJS.ProcessEnv,
  input: OpenCodeProcessStartInput,
): NodeJS.ProcessEnv {
  if (input.strict === false || input.purpose === "probe") return inherited;
  return {
    ...strictLetThroughEnvironment(inherited, input.ownChannels?.credentialPassThrough),
    ...Object.fromEntries(
      Object.entries(inherited).filter(
        ([key, value]) =>
          value !== undefined &&
          (STRICT_PASSTHROUGH_VARIABLES.has(key) ||
            MODEL_PROVIDER_CREDENTIAL_VARIABLES.has(key.toUpperCase()) ||
            key.startsWith("LC_")),
      ),
    ),
  };
}

/** Plan stays read-only and Chat keeps no folder, so neither loads a Project's own configuration. */
function launchLoadsProjectConfig(input: OpenCodeProcessStartInput): boolean {
  return (
    input.projectConfig === true &&
    input.executionPolicy !== undefined &&
    input.executionPolicy !== "plan" &&
    (input.mode === THREAD_ROUTE.folder || input.mode === THREAD_ROUTE.checkout)
  );
}

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 2_000;
const DEFAULT_STARTUP_TIMEOUT_MS = 10_000;
const VERSION_TIMEOUT_MS = 5_000;
const PROJECTED_CONFIG_LIMIT = 2 * 1024 * 1024;
const PROJECTED_CONFIG_DEPTH_LIMIT = 8;
/** The releases the hostile fixture was repeated against, as the version read prints them. */
const ISOLATED_OPEN_CODE_VERSIONS: ReadonlySet<string> = new Set([
  "opencode v2.0.22",
  "opencode v2.0.27",
]);
/**
 * What a version read prints: OpenCode 2 names itself (`opencode v2.4.1`; its
 * first builds printed `opencode2 v0.0.0-beta`), and OpenCode 1 printed the
 * bare number. Both are recognised so an old install is told to upgrade
 * rather than reported as a program Octant cannot identify.
 */
const VERSION_PATTERN = /^(?:opencode2? v)?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
/**
 * The oldest OpenCode release Octant runs, stated here and nowhere else: the
 * first one whose server routes, permission events and question forms were
 * read (opencode v2.0.22 source, 2026-11-14). OpenCode 1 and the first
 * OpenCode 2 builds speak another protocol and are reported incompatible. A
 * feature that needs a later release is switched off on an older one
 * (`openCodeServesNativeRoutes`, `openCodeServesOwnConfiguration`,
 * `openCodeServesSteering`) and never refuses the session.
 */
export const OPENCODE_MINIMUM_VERSION = [2, 0, 22] as const;
/** What a person whose installed OpenCode is older than the minimum is told. */
export const OPENCODE_UPGRADE_MESSAGE = `This OpenCode is too old for Octant. Upgrade to OpenCode 2 (${OPENCODE_MINIMUM_VERSION.join(".")} or later), then check the provider again.`;
const READINESS_PATTERN = /^(?:opencode )?server listening on (http:\/\/[^\s]+)$/;
/**
 * The always-failing `git` stand-in target. OpenCode 2 runs `git rev-parse`
 * at startup to resolve its project; under the Chat/Plan/Work jail (no fork,
 * no exec) that spawn fails with EPERM and the server answers 500 for every
 * route in a work tree. A private temp directory with a `bin/git` symlink to
 * `/usr/bin/false` put first on PATH makes the spawn succeed and git exit
 * non-zero, which OpenCode reads as "not a git project" and serves anyway.
 * On macOS the jail allows fork plus exec of exactly this one binary — no
 * real git, no shell, no other exec. Linux cannot grant one exec alone, so its
 * Chat and Plan jail admits processes inside a read-only view instead
 * (maintainer decision, 2026-11-16); the stand-in is still put first there, so
 * a repository's own Git configuration (`core.fsmonitor`, hooks) never runs
 * from a Chat or Plan launch on either platform.
 */
const GIT_STANDIN_TARGET = "/usr/bin/false";

/**
 * Why a 2.x Chat or Plan launch is refused on a host that is neither macOS nor
 * Linux. macOS grants the git stand-in its one exec, and Linux's Chat and Plan
 * jail admits processes inside a read-only view (maintainer decision,
 * 2026-11-16); elsewhere the jail those modes need can start no process, and
 * 2.x has to start `git` to serve a work tree.
 */
export const OPENCODE_FOLDERLESS_PLAN_REFUSAL =
  "OpenCode 2 needs to start a process to serve a Git working tree. Use a thread with folder access at Ask first or above, or choose another provider.";

/**
 * Whether this launch is one the host's confinement cannot give OpenCode:
 * Chat or Plan on a host whose jail can start no process. Work and Code
 * outside Plan launch as they always have.
 */
export function openCodeRefusesTurnHere(input: {
  readonly platform: NodeJS.Platform;
  readonly mode: ThreadRoute;
  readonly executionPolicy: ProviderExecutionPolicy;
}): boolean {
  return (
    !openCodeFolderlessPlanJailStartsProcesses(input.platform) &&
    (input.mode === THREAD_ROUTE.text || input.executionPolicy === "plan")
  );
}

/**
 * Whether a 2.x Chat or Plan launch can start the processes it needs here:
 * macOS through the git stand-in's single exec grant, Linux because its read-only
 * Chat and Plan jail admits processes.
 */
export function openCodeFolderlessPlanJailStartsProcesses(platform: NodeJS.Platform): boolean {
  return platform === "darwin" || platform === "linux";
}

/** A launch whose caller named no posture runs nothing without refusal. */
const DENY_ALL: ReadonlyArray<PermissionV2Rule> = [{ action: "*", resource: "*", effect: "deny" }];

type OpenCodeChild = ChildProcessByStdio<null, Readable, Readable>;

interface ResolvedOpenCodeProcessOptions {
  readonly inheritedEnvironment: NodeJS.ProcessEnv | undefined;
  readonly runtimeConfig: PrivateRuntimeConfig;
  readonly confinement: ProcessConfinementPort;
  readonly platform: NodeJS.Platform;
  readonly onDiagnostic: ((message: string) => void) | undefined;
  readonly shutdownTimeoutMs: number;
  readonly startupTimeoutMs: number;
  readonly terminateProcessGroup: ((pid: number) => Promise<void>) | undefined;
  readonly reserveLoopbackPort: () => Promise<number>;
}

interface ManagedOpenCodeServer {
  readonly connection: OpenCodeServerConnection;
  readonly terminate: () => Promise<void>;
}

export interface PrivateRuntimeConfig {
  readonly content: string;
}

export interface PrivateOpenCodeProfile {
  readonly environment: NodeJS.ProcessEnv;
  readonly cleanup: () => void;
}

export interface OpenCodeConfigResolverInput {
  readonly binaryPath: string;
  readonly cwd: string;
  /** Explicit environment used to locate routing config without touching auth data. */
  readonly environment?: NodeJS.ProcessEnv;
}

export type OpenCodeConfigResolver = (
  input: OpenCodeConfigResolverInput,
) => Promise<unknown | undefined>;

type JsonRecord = { readonly [key: string]: unknown };
const SAFE_ENV_REFERENCE = /^\{env:([A-Z][A-Z0-9_]{0,63})\}$/;
const SENSITIVE_ROUTING_KEY =
  /(?:api[_-]?key|access[_-]?token|auth(?:entication)?[_-]?(?:key|token)|token|secret|password|credential|authorization|bearer)/i;
const ROUTING_HEADER_KEY = /^headers?$/i;
const ROUTING_URL_KEY = /(?:url|uri|endpoint|base[_-]?url)$/i;
const SECRET_QUERY_KEY =
  /(?:api[_-]?key|access[_-]?token|auth(?:entication)?[_-]?(?:key|token)|token|secret|password|credential|authorization|bearer)/i;
const BUNDLED_PROVIDER_SDK_PACKAGES = new Set([
  "@ai-sdk/amazon-bedrock",
  "@ai-sdk/amazon-bedrock/mantle",
  "@ai-sdk/anthropic",
  "@ai-sdk/azure",
  "@ai-sdk/google",
  "@ai-sdk/google-vertex",
  "@ai-sdk/google-vertex/anthropic",
  "@ai-sdk/openai",
  "@ai-sdk/openai-compatible",
  "@openrouter/ai-sdk-provider",
  "@ai-sdk/xai",
  "@ai-sdk/mistral",
  "@ai-sdk/groq",
  "@ai-sdk/deepinfra",
  "@ai-sdk/cerebras",
  "@ai-sdk/cohere",
  "@ai-sdk/gateway",
  "@ai-sdk/togetherai",
  "@ai-sdk/perplexity",
  "@ai-sdk/vercel",
  "@ai-sdk/alibaba",
  "gitlab-ai-provider",
  "@ai-sdk/github-copilot",
  "venice-ai-sdk-provider",
]);

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function bundledProviderPackage(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !BUNDLED_PROVIDER_SDK_PACKAGES.has(value)) {
    throw new Error(`OpenCode ${label} must use a bundled provider SDK package.`);
  }
  return value;
}

function validateRoutingUrl(key: string | undefined, value: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return;
  }
  if (url.username !== "" || url.password !== "") {
    throw new Error("OpenCode routing URL contains URL credentials.");
  }
  if (key !== undefined && !ROUTING_URL_KEY.test(key) && url.search === "") return;
  for (const queryKey of url.searchParams.keys()) {
    if (SECRET_QUERY_KEY.test(queryKey)) {
      throw new Error("OpenCode routing URL contains a secret query parameter.");
    }
  }
}

function projectRoutingValue(value: unknown, depth = 0, key?: string): unknown {
  if (depth > PROJECTED_CONFIG_DEPTH_LIMIT) {
    throw new Error("OpenCode resolved configuration exceeds the private nesting limit.");
  }
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    if (typeof value === "string") {
      validateRoutingUrl(key, value);
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => projectRoutingValue(entry, depth + 1, key));
  }
  if (!isRecord(value)) return undefined;
  const projected: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    const next = projectRoutingValue(entry, depth + 1, key);
    if (next !== undefined) projected[key] = next;
  }
  return projected;
}

function projectProviderOptions(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return {};
  const projected: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    // Provider options are intentionally scalar. Nested objects and arrays are
    // where arbitrary headers, credentials, and executable configuration hide.
    if (entry !== null && typeof entry === "object") continue;
    const next = projectRoutingValue(entry, 0, key);
    if (next !== undefined) projected[key] = next;
  }
  return projected;
}

function projectModelProvider(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return {};
  const projected: Record<string, unknown> = {};
  const npm = bundledProviderPackage(value.npm, "model provider");
  if (npm !== undefined) projected.npm = npm;
  const api = projectRoutingValue(value.api, 0, "api");
  if (api !== undefined) projected.api = api;
  return projected;
}

function projectProviderModels(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return {};
  const modelKeys = new Set([
    "id",
    "name",
    "family",
    "release_date",
    "attachment",
    "reasoning",
    "temperature",
    "tool_call",
    "interleaved",
    "cost",
    "limit",
    "modalities",
    "experimental",
    "status",
    "provider",
  ]);
  const projected: Record<string, unknown> = {};
  for (const [modelId, model] of Object.entries(value)) {
    if (!isRecord(model)) continue;
    // Validate the complete model payload before dropping unsupported fields so
    // oversized or deeply nested resolver output cannot bypass the bounds.
    projectRoutingValue(model);
    const projectedModel: Record<string, unknown> = {};
    for (const key of modelKeys) {
      const next =
        key === "provider"
          ? projectModelProvider(model[key])
          : projectRoutingValue(model[key], 0, key);
      if (next !== undefined) projectedModel[key] = next;
    }
    projected[modelId] = projectedModel;
  }
  return projected;
}

function projectProviders(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return {};
  const projected: Record<string, unknown> = {};
  const allowedKeys = ["name", "npm", "options", "models"] as const;
  for (const [providerId, provider] of Object.entries(value)) {
    if (!isRecord(provider)) continue;
    const projectedProvider: Record<string, unknown> = {};
    const npm = bundledProviderPackage(provider.npm, "provider");
    for (const key of allowedKeys) {
      const entry =
        key === "npm"
          ? npm
          : key === "options"
            ? projectProviderOptions(provider[key])
            : key === "models"
              ? projectProviderModels(provider[key])
              : projectRoutingValue(provider[key], 0, key);
      if (entry !== undefined) projectedProvider[key] = entry;
    }
    projected[providerId] = projectedProvider;
  }
  return projected;
}

function removeRawRoutingSecrets(
  value: unknown,
  key: string | undefined,
  environmentNames?: ReadonlySet<string>,
): unknown {
  if (key !== undefined && ROUTING_HEADER_KEY.test(key)) return undefined;
  if (key !== undefined && SENSITIVE_ROUTING_KEY.test(key)) {
    if (typeof value !== "string") return undefined;
    const match = SAFE_ENV_REFERENCE.exec(value);
    const name = match?.[1];
    return name !== undefined && (environmentNames === undefined || environmentNames.has(name))
      ? value
      : undefined;
  }
  if (Array.isArray(value)) {
    return value
      .map((entry) => removeRawRoutingSecrets(entry, undefined, environmentNames))
      .filter((entry): entry is Exclude<typeof entry, undefined> => entry !== undefined);
  }
  if (!isRecord(value)) return value;
  const sanitized: Record<string, unknown> = {};
  for (const [entryKey, entry] of Object.entries(value)) {
    const next = removeRawRoutingSecrets(entry, entryKey, environmentNames);
    if (next !== undefined) sanitized[entryKey] = next;
  }
  return sanitized;
}

/** Projects resolver output to provider/model routing and no executable surfaces. */
export function projectOpenCodeRuntimeConfig(resolved: unknown): PrivateRuntimeConfig {
  const resolvedRecord = isRecord(resolved) ? resolved : {};
  const boundedInput = projectRoutingValue(resolvedRecord);
  const encodedInput = JSON.stringify(boundedInput);
  if (
    encodedInput === undefined ||
    Buffer.byteLength(encodedInput, "utf8") > PROJECTED_CONFIG_LIMIT
  ) {
    throw new Error("OpenCode resolved configuration exceeds the private routing limit.");
  }
  const allowedTopLevel = new Set([
    "$schema",
    "model",
    "small_model",
    "enabled_providers",
    "disabled_providers",
    "provider",
  ]);
  const sanitized: Record<string, unknown> = {};
  for (const key of allowedTopLevel) {
    const value = resolvedRecord[key];
    if (value === undefined) continue;
    sanitized[key] = key === "provider" ? projectProviders(value) : projectRoutingValue(value);
  }
  const scrubbed = removeRawRoutingSecrets(sanitized, undefined);
  const content = JSON.stringify(scrubbed);
  if (content === undefined || Buffer.byteLength(content, "utf8") > PROJECTED_CONFIG_LIMIT) {
    throw new Error("OpenCode resolved configuration exceeds the private routing limit.");
  }
  return { content };
}

/** Captures one explicitly supplied resolver result without forwarding its raw payload. */
export async function captureOpenCodeRuntimeConfig(
  input: OpenCodeConfigResolverInput,
  resolver: OpenCodeConfigResolver,
): Promise<PrivateRuntimeConfig | undefined> {
  const resolved = await resolver(input);
  if (resolved === undefined) return undefined;
  const projected = projectOpenCodeRuntimeConfig(resolved);
  const environmentNames = new Set(Object.keys(input.environment ?? process.env));
  const scrubbed = removeRawRoutingSecrets(
    JSON.parse(projected.content) as unknown,
    undefined,
    environmentNames,
  );
  return { content: JSON.stringify(scrubbed) };
}

function stripJsoncComments(content: string): string {
  let output = "";
  let inString = false;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < content.length; index += 1) {
    const character = content[index];
    const next = content[index + 1];
    if (lineComment) {
      if (character === "\n") {
        lineComment = false;
        output += character;
      }
      continue;
    }
    if (blockComment) {
      if (character === "*" && next === "/") {
        blockComment = false;
        index += 1;
      } else if (character === "\n") {
        output += character;
      }
      continue;
    }
    if (inString) {
      output += character;
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
      output += character;
    } else if (character === "/" && next === "/") {
      lineComment = true;
      index += 1;
    } else if (character === "/" && next === "*") {
      blockComment = true;
      index += 1;
    } else {
      output += character;
    }
  }
  return output.replace(/,\s*([}\]])/g, "$1");
}

export function parseRoutingConfig(content: string): unknown {
  if (Buffer.byteLength(content, "utf8") > PROJECTED_CONFIG_LIMIT) {
    throw new Error("OpenCode resolved configuration exceeds the private routing limit.");
  }
  try {
    return JSON.parse(content.replace(/^\uFEFF/, ""));
  } catch {
    try {
      return JSON.parse(stripJsoncComments(content.replace(/^\uFEFF/, "")));
    } catch {
      throw new Error("OpenCode routing configuration is not valid JSON.");
    }
  }
}

export function routingConfigCandidates(environment: NodeJS.ProcessEnv): ReadonlyArray<string> {
  const candidates: string[] = [];
  const explicit = environment.OPENCODE_CONFIG;
  if (explicit !== undefined && isAbsolute(explicit)) candidates.push(explicit);
  const configHome = environment.XDG_CONFIG_HOME;
  if (configHome !== undefined && isAbsolute(configHome)) {
    candidates.push(join(configHome, "opencode", "opencode.json"));
    candidates.push(join(configHome, "opencode", "opencode.jsonc"));
  }
  const home = environment.HOME;
  if (home !== undefined && isAbsolute(home)) {
    candidates.push(join(home, ".config", "opencode", "opencode.json"));
    candidates.push(join(home, ".config", "opencode", "opencode.jsonc"));
  }
  return [...new Set(candidates)];
}

/** Reads only the configured OpenCode routing files; auth data is never read. */
export async function resolveOpenCodeRuntimeConfig(
  input: OpenCodeConfigResolverInput,
): Promise<unknown | undefined> {
  for (const path of routingConfigCandidates(input.environment ?? process.env)) {
    let content: string;
    try {
      content = readFileSync(path, "utf8");
    } catch {
      continue;
    }
    return JSON.parse(projectOpenCodeRuntimeConfig(parseRoutingConfig(content)).content);
  }
  return undefined;
}

/**
 * The first 2.x release whose server was read for the routes Octant maps for
 * file changes (`file.edited`, `session.diff`) and for its own compaction
 * (`POST /api/session/{id}/compact` and the `session.compaction.*` events). An
 * older release stays unreported until read the same way.
 */
const OPEN_CODE_2_NATIVE_ROUTES_SINCE = [2, 2, 0] as const;

function openCodeVersionAtLeast(
  version: string | undefined,
  floor: readonly [number, number, number],
): boolean {
  const match = /^opencode2? v(\d+)\.(\d+)\.(\d+)/.exec(version ?? "");
  if (match === null) return false;
  const numbers = [Number(match[1]), Number(match[2]), Number(match[3])];
  for (const [index, minimum] of floor.entries()) {
    const value = numbers[index] ?? 0;
    if (value !== minimum) return value > minimum;
  }
  return true;
}

/** Whether a version read names a release Octant runs (`OPENCODE_MINIMUM_VERSION`). */
export function openCodeReleaseSupported(version: string | undefined): boolean {
  return openCodeVersionAtLeast(version, OPENCODE_MINIMUM_VERSION);
}

export function openCodeServesGoals(version: string | undefined): boolean {
  return openCodeVersionAtLeast(version, [2, 2, 5]);
}

/**
 * The first release that prepares a compaction's summary in the background by
 * default and reads `compaction.background` from each configuration document,
 * the last one setting it winning: 2.3.0 had the preparation as `precompute`,
 * off by default; 2.3.1 renamed it `background` and turned it on
 * (`packages/core/src/session/compaction.ts` and
 * `config/plugin/compaction.ts` at v2.3.1; the installed v2.5.1 binary reads
 * the same key, 2026-12-14).
 */
const OPEN_CODE_2_BACKGROUND_COMPACTION_SINCE = [2, 3, 1] as const;

/** Whether this release reads `compaction.background`. */
export function openCodeServesBackgroundCompaction(version: string | undefined): boolean {
  return openCodeVersionAtLeast(version, OPEN_CODE_2_BACKGROUND_COMPACTION_SINCE);
}

/**
 * Whether a launch of Octant's own server turns OpenCode's background
 * preparation off: while the person's switch is off, on a release that reads
 * the key. A summary prepared for a session that never compacts is spent for
 * nothing; with the switch on OpenCode's own setting stands.
 */
export function openCodeHoldsBackgroundCompactionOff(
  switchedOn: boolean | undefined,
  version: string | undefined,
): boolean {
  return switchedOn !== true && openCodeServesBackgroundCompaction(version);
}

/** A configuration document with OpenCode's background preparation off, its other compaction keys kept. */
function withBackgroundPreparationOff(config: JsonRecord): JsonRecord {
  const compaction = isRecord(config.compaction) ? config.compaction : {};
  return { ...config, compaction: { ...compaction, background: false } };
}

/** Whether this runtime version string names a release read for the routes above. */
export function openCodeServesNativeRoutes(version: string | undefined): boolean {
  return openCodeVersionAtLeast(version, OPEN_CODE_2_NATIVE_ROUTES_SINCE);
}

/**
 * The first 2.x release read for running on the person's own configuration:
 * where `OPENCODE_CONFIG_CONTENT` sits among the configuration documents
 * (`createOwnOpenCodeProfile`), and that a session's own `permissions`, set
 * through `PATCH /api/session/{id}`, are appended after its agent's rules
 * (installed opencode v2.4.1 binary, read 2026-11-25). An older 2.x release
 * keeps the private configuration.
 */
const OPEN_CODE_2_OWN_CONFIGURATION_SINCE = [2, 4, 1] as const;

/** Whether this runtime version string names a 2.x release read for the person's own configuration. */
export function openCodeServesOwnConfiguration(version: string | undefined): boolean {
  return openCodeVersionAtLeast(version, OPEN_CODE_2_OWN_CONFIGURATION_SINCE);
}

/**
 * The first 2.x release whose prompt route was read for steering a running
 * turn: `POST /api/session/{id}/prompt` with `delivery: "steer"` and
 * `resume: false`, the body its own ACP server sends (installed opencode
 * v2.4.1 binary, read 2026-11-25). An older release keeps its sessions and
 * has a note queued as a follow-up instead.
 */
const OPEN_CODE_2_STEERING_SINCE = [2, 4, 1] as const;

/** Whether this runtime version string names a 2.x release read for steering. */
export function openCodeServesSteering(version: string | undefined): boolean {
  return openCodeVersionAtLeast(version, OPEN_CODE_2_STEERING_SINCE);
}

/**
 * Isolation is attested only for the exact releases the hostile fixture was
 * run against: the private profile and guards kept the hostile Project,
 * global, and home plugins, MCP servers, and skills out of a confined launch
 * of each. Another patch or minor must repeat that evidence before it can
 * claim Octant's tools are the only ones entering it.
 */
export function supportsOpenCodeIsolation(version: string): boolean {
  return ISOLATED_OPEN_CODE_VERSIONS.has(version);
}

function scrubOpenCodeConfigEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const scrubbed = { ...environment };
  for (const name of [
    "OPENCODE_CONFIG",
    "OPENCODE_CONFIG_CONTENT",
    "OPENCODE_CONFIG_DIR",
    "OPENCODE_PLUGIN_META_FILE",
    "OPENCODE_TUI_CONFIG",
    "TMPDIR",
    "XDG_CACHE_HOME",
    "XDG_CONFIG_HOME",
    "XDG_STATE_HOME",
  ]) {
    delete scrubbed[name];
  }
  return scrubbed;
}

function privateDirectory(prefix: string, root: string): string {
  const directory = mkdtempSync(`${root}/octant-${prefix}-`);
  chmodSync(directory, 0o700);
  // macOS exposes /var/folders through a /private symlink. Keep the path in
  // the child environment identical to the path used in Seatbelt rules so an
  // allowed private directory is not denied through its alternate spelling.
  return realpathSync(directory);
}

/** Creates owner-only runtime paths without changing the provider's auth store. */
export function createPrivateOpenCodeProfile(
  config: PrivateRuntimeConfig,
  inheritedEnvironment: NodeJS.ProcessEnv,
  temporaryDirectory: () => string = tmpdir,
  permissions?: ReadonlyArray<PermissionV2Rule>,
  ownSkills = false,
  ownToolServers?: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
  projectConfig = false,
  folderlessDenyAll = false,
  selfUpdate = false,
  backgroundPreparationOff = false,
): PrivateOpenCodeProfile {
  const root = temporaryDirectory();
  const directories: string[] = [];
  try {
    const configHome = privateDirectory("config-home", root);
    directories.push(configHome);
    // OpenCode resolves its layered config beneath `$XDG_CONFIG_HOME/opencode`
    // even when OPENCODE_CONFIG points at the private root file. Create that
    // private directory up front so startup never needs an unlisted parent.
    const providerConfigDirectory = join(configHome, "opencode");
    mkdirSync(providerConfigDirectory, { mode: 0o700 });
    directories.push(providerConfigDirectory);
    const configDirectory = privateDirectory("config-dir", root);
    directories.push(configDirectory);
    const configPath = join(configHome, "opencode.json");
    let projected: JsonRecord = {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(config.content);
    } catch {
      throw new Error("OpenCode private routing configuration is not valid JSON.");
    }
    const cacheHome = privateDirectory("cache", root);
    directories.push(cacheHome);
    const stateHome = privateDirectory("state", root);
    directories.push(stateHome);
    const tempHome = privateDirectory("tmp", root);
    directories.push(tempHome);
    const environment = scrubOpenCodeConfigEnvironment(
      childProcessEnvironment(inheritedEnvironment),
    );
    // OpenCode defaults to `$HOME/.local/share` when XDG_DATA_HOME is absent.
    // Make that default explicit so the Seatbelt profile can grant only the
    // provider-owned `opencode` child instead of accidentally denying logs and
    // credentials or reopening the whole data directory.
    const dataHome =
      environment.XDG_DATA_HOME ?? join(environment.HOME ?? homedir(), ".local", "share");
    Object.assign(environment, {
      OPENCODE_CONFIG: configPath,
      OPENCODE_CONFIG_DIR: configDirectory,
      ...openCodeLaunchGuards(ownSkills, projectConfig, selfUpdate),
      TMPDIR: tempHome,
      XDG_CACHE_HOME: cacheHome,
      XDG_CONFIG_HOME: configHome,
      XDG_DATA_HOME: dataHome,
      XDG_STATE_HOME: stateHome,
    });
    const bounded = projectOpenCodeRuntimeConfig(parsed);
    const boundedParsed: unknown = JSON.parse(bounded.content);
    const scrubbed = removeRawRoutingSecrets(
      boundedParsed,
      undefined,
      new Set(Object.keys(environment)),
    );
    if (isRecord(scrubbed)) projected = scrubbed;
    // The inline document is the last one OpenCode reads, after this file and
    // after a Project's own configuration when the launch loads one, so a
    // Project's `compaction.background: true` cannot turn the preparation back
    // on while the person's switch is off.
    if (backgroundPreparationOff)
      environment.OPENCODE_CONFIG_CONTENT = JSON.stringify(withBackgroundPreparationOff({}));
    // These rules are owned by Octant and override any resolver output. The
    // provider can still read its auth data through XDG_DATA_HOME, while
    // executable extensions and compatibility tools stay denied. On Windows
    // Chat outside Strict, OpenCode runs unconfined with a deny-everything
    // permission ruleset of its own rather than an Octant sandbox.
    const ownedConfig: Record<string, unknown> = {
      ...projected,
      permission: folderlessDenyAll
        ? { "*": "deny" }
        : {
            ...(ownSkills ? {} : { skill: { "*": "deny" } }),
            ...(ownToolServers === undefined ? { "*_*": "deny" } : {}),
          },
    };
    if (
      !folderlessDenyAll &&
      ownToolServers !== undefined &&
      Object.keys(ownToolServers).length > 0
    ) {
      ownedConfig.mcp = ownToolServers;
    }
    // OpenCode appends configured `permissions` after every agent's built-in
    // rules, and its default agent allows `*`. Without these rules an
    // approval-gated edit or shell command would run without asking.
    if (permissions !== undefined) ownedConfig.permissions = permissions;
    writeFileSync(configPath, JSON.stringify(ownedConfig), { mode: 0o600 });
    chmodSync(configPath, 0o600);
    let closed = false;
    return {
      environment,
      cleanup: () => {
        if (closed) return;
        closed = true;
        for (const directory of directories) rmSync(directory, { recursive: true, force: true });
      },
    };
  } catch (error) {
    for (const directory of directories) rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

/**
 * The policies that hold every MCP server off but Octant's own bridge, in the
 * order OpenCode reads one document's policies: the last match decides.
 */
const OWN_TOOL_SERVERS_OFF_POLICIES = [
  { action: "mcp.use", resource: "*", effect: "deny" },
  { action: "mcp.use", resource: "octant-*", effect: "allow" },
] as const;

/**
 * The longest inline configuration a launch carries in one environment
 * variable: Linux caps a single variable at 128 KiB and Windows the whole
 * block at 32,767 characters. A longer one keeps the private configuration.
 */
function inlineConfigLimit(platform: NodeJS.Platform): number {
  return platform === "win32" ? 16_000 : 96_000;
}

/**
 * The environment of a launch that runs on the person's own OpenCode
 * configuration (`openCodeRunsOnOwnConfiguration`), or undefined when
 * Octant's rules do not fit an environment variable. The person's config,
 * cache, state and temporary locations are left as the host has them, so
 * OpenCode loads what it loads in a terminal. Octant adds only its permission
 * rules, through `OPENCODE_CONFIG_CONTENT`: read from the installed opencode
 * v2.4.1 binary (`Config.load`), that inline document is ordered after the
 * global, `OPENCODE_CONFIG` and Project documents, and every document's
 * `permissions` are appended to each agent's rules in that order, so under
 * last-match these win over the person's top-level rules. Rules the person
 * wrote for one agent come after those, so the driver also sets the same
 * rules on each session, which OpenCode applies last. The thread's model and
 * Octant's tool bridge go through the server's routes, not configuration.
 * An inline document the person's own environment already carries is kept,
 * with Octant's rules after its own.
 *
 * With the person's tool servers off (`toolServersOff`), the inline document
 * also carries a policy that denies every MCP server and allows Octant's own
 * bridge, which the driver registers by a name that starts `octant-`. Run
 * against opencode v2.4.1 with a scratch home (2026-11-25): servers named in
 * the global file, in either shape, were neither listed nor started under
 * that policy, and a server registered at runtime under the allowed name
 * still was. A policy in a document OpenCode ranks above the inline one wins
 * over it (`mcp.use` allow in the global file started that server in the same
 * run), so the driver asks for this only when the person's file has none.
 */
export function createOwnOpenCodeProfile(
  hostEnvironment: NodeJS.ProcessEnv,
  permissions: ReadonlyArray<PermissionV2Rule>,
  platform: NodeJS.Platform,
  ownSkills = false,
  projectConfig = false,
  selfUpdate = false,
  toolServersOff = false,
  backgroundPreparationOff = false,
): PrivateOpenCodeProfile | undefined {
  const environment = childProcessEnvironment(hostEnvironment);
  let inline: JsonRecord = {};
  if (environment.OPENCODE_CONFIG_CONTENT !== undefined) {
    try {
      const parsed = parseRoutingConfig(environment.OPENCODE_CONFIG_CONTENT);
      if (isRecord(parsed)) inline = parsed;
    } catch {
      // OpenCode would reject the same text; Octant's rules replace it.
    }
  }
  const content = JSON.stringify({
    ...(backgroundPreparationOff ? withBackgroundPreparationOff(inline) : inline),
    ...(toolServersOff
      ? {
          policies: [
            ...(Array.isArray(inline.policies) ? (inline.policies as ReadonlyArray<unknown>) : []),
            ...OWN_TOOL_SERVERS_OFF_POLICIES,
          ],
        }
      : {}),
    permissions: [
      ...(Array.isArray(inline.permissions) ? (inline.permissions as ReadonlyArray<unknown>) : []),
      ...permissions,
    ],
  });
  if (content.length > inlineConfigLimit(platform)) return undefined;
  Object.assign(environment, openCodeLaunchGuards(ownSkills, projectConfig, selfUpdate), {
    OPENCODE_CONFIG_CONTENT: content,
  });
  return { environment, cleanup: () => undefined };
}

function parseOpenCodeVersion(output: string): string | undefined {
  const firstLine = output.split(/\r?\n/)[0]?.trim();
  return firstLine !== undefined && VERSION_PATTERN.test(firstLine) ? firstLine : undefined;
}

/** The number in a version read, for the refusal that names it. */
function openCodeVersionNumber(version: string): string {
  return version.replace(/^opencode2? v/u, "");
}

function failure(
  category: ProviderFailure["category"],
  message: string,
  diagnostic?: ProviderProcessDiagnostic,
): ProviderFailure {
  return { category, message, ...(diagnostic === undefined ? {} : { diagnostic }) };
}

function validateBinaryPath(binaryPath: string): ProviderFailure | undefined {
  if (!isAbsolute(binaryPath)) {
    return failure("invalid-configuration", "OpenCode binary path must be absolute.");
  }

  try {
    const metadata = statSync(binaryPath);
    accessSync(binaryPath, constants.X_OK);
    if (!metadata.isFile()) throw new Error("not a file");
  } catch {
    return failure(
      "invalid-configuration",
      "OpenCode binary path must reference an executable file.",
    );
  }

  return undefined;
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function processGroupExists(child: OpenCodeChild): boolean {
  if (child.pid === undefined) return false;
  try {
    process.kill(process.platform === "win32" ? child.pid : -child.pid, 0);
    return true;
  } catch (error) {
    return !nothingLeftToSignal(error, child.pid);
  }
}

function signalProcessGroup(child: OpenCodeChild, signal: NodeJS.Signals): void {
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

async function waitForProcessGroupExit(child: OpenCodeChild, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (processGroupExists(child) && Date.now() < deadline) await wait(10);
  return !processGroupExists(child);
}

function makeProcessTerminator(
  child: OpenCodeChild,
  shutdownTimeoutMs: number,
  terminateProcessGroup?: (pid: number) => Promise<void>,
): () => Promise<void> {
  let termination: Promise<void> | undefined;
  return () => {
    termination ??= (async () => {
      if (terminateProcessGroup !== undefined && child.pid !== undefined) {
        await terminateProcessGroup(child.pid);
        return;
      }
      if (!processGroupExists(child)) return;
      signalProcessGroup(child, "SIGTERM");
      if (await waitForProcessGroupExit(child, shutdownTimeoutMs)) return;
      signalProcessGroup(child, "SIGKILL");
      if (!(await waitForProcessGroupExit(child, shutdownTimeoutMs))) {
        throw new Error("OpenCode process group did not terminate after SIGKILL.");
      }
    })();
    return termination;
  };
}

function cleanupFailure(): ProviderFailure {
  return failure("provider-failed", "OpenCode process cleanup failed.");
}

function cleanupDefect(terminate: () => Promise<void>): Effect.Effect<void> {
  return Effect.tryPromise({
    try: terminate,
    catch: () => new Error("OpenCode process cleanup failed."),
  }).pipe(Effect.orDie);
}

function existingAbsolutePaths(paths: ReadonlyArray<string | undefined>): ReadonlyArray<string> {
  const resolved = new Set<string>();
  for (const path of paths) {
    if (path === undefined || !isAbsolute(path) || !existsSync(path)) continue;
    try {
      resolved.add(realpathSync(path));
    } catch {
      // A path can disappear between the existence and realpath checks; omit
      // it so the confinement profile cannot grant a stale location.
    }
  }
  return [...resolved];
}

/**
 * OpenCode 2's config discovery resolves each bundled coding tool's home
 * directory and treats a refusal as fatal, so the confined server answers 500
 * for `/api/provider` and `/api/model` and the provider never appears.
 *
 * Resolution needs `file-read-data` on the directory vnode itself, not only
 * metadata: Bun's realpath fails with EPERM under a metadata-only grant where
 * Node's succeeds. These rules are literal, so they cover that node and leave
 * every entry inside unreadable. Measured with @opencode/cli 2.0.1 under this
 * profile: the confined listing matches the unconfined one, and
 * `~/.claude/settings.json` and `~/.claude.json` both still refuse to read.
 * A probed directory left out of the set fails the whole listing, so the set
 * stays closed rather than representative: `~/.codex` and the other bundled
 * tool homes exist on the measured host and are not probed, so they stay out.
 */
function openCodeDiscoveryRules(home: string | undefined): ReadonlyArray<string> {
  if (home === undefined) return [];
  const directories = existingAbsolutePaths([".claude", ".agents"].map((name) => join(home, name)));
  const files = existingAbsolutePaths([join(home, ".claude.json")]);
  return [
    ...directories.flatMap((path) => [
      `(allow file-read-metadata (literal "${path}"))`,
      `(allow file-read-data (literal "${path}"))`,
    ]),
    ...files.map((path) => `(allow file-read-metadata (literal "${path}"))`),
  ];
}

/**
 * The person's global OpenCode `AGENTS.md` when a launch may read it, or
 * undefined. Read from the opencode v2.0.22 and v2.2.0 source
 * (`core/src/config/plugin/instruction.ts` and `util/src/global.ts`),
 * OpenCode reads `<global config>/AGENTS.md`, where the global config folder
 * is `$OPENCODE_CONFIG_DIR`, else `$XDG_CONFIG_HOME/opencode`, else
 * `~/.config/opencode`. A launch sets `OPENCODE_CONFIG_DIR` to its private
 * folder, so this is the file the person's own environment names, and the
 * launch links it in there, outside Strict only; under Strict OpenCode finds
 * none.
 *
 * The rest of the folder (the person's `opencode.json`, plugins, agents)
 * stays out: the grant names this one file. A protected file stays denied,
 * and a link, or a file reached through a linked folder, is refused rather
 * than followed, so the grant cannot name another file.
 */
function openCodeGlobalAgentsInstructionFile(
  strict: boolean,
  environment: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): string | undefined {
  const home = environment.HOME;
  if (strict || home === undefined || !isAbsolute(home)) return undefined;
  const absolute = (value: string | undefined) =>
    value !== undefined && isAbsolute(value) ? value : undefined;
  try {
    const configDirectory = absolute(environment.OPENCODE_CONFIG_DIR);
    const configHome = absolute(environment.XDG_CONFIG_HOME);
    const configured =
      configDirectory !== undefined
        ? join(configDirectory, "AGENTS.md")
        : configHome !== undefined
          ? join(configHome, "opencode", "AGENTS.md")
          : join(home, ".config", "opencode", "AGENTS.md");
    // Only the home folder itself is canonicalized (macOS homes and temporary
    // folders sit behind /private links). Every folder below it, and a
    // configured folder outside it, is kept as named, so a linked
    // OPENCODE_CONFIG_DIR or a link inside XDG_CONFIG_HOME fails the check
    // below instead of being resolved away first.
    const homeDirectory = join(home);
    const file =
      configured === homeDirectory || configured.startsWith(`${homeDirectory}/`)
        ? join(realpathSync(homeDirectory), configured.slice(homeDirectory.length))
        : configured;
    if (!lstatSync(file).isFile() || realpathSync(file) !== file) return undefined;
    if (secretGuardRefusal(file, { platform, homeDirectory: home }) !== undefined) {
      return undefined;
    }
    return file;
  } catch {
    return undefined;
  }
}

/**
 * Links the person's global `AGENTS.md` into the launch's private config
 * folder, where OpenCode looks for it. Undefined when nothing was linked, so
 * the wall opens nothing for it.
 */
function linkOpenCodeGlobalAgentsInstructions(
  profile: PrivateOpenCodeProfile,
  file: string | undefined,
): string | undefined {
  const configDirectory = profile.environment.OPENCODE_CONFIG_DIR;
  if (file === undefined || configDirectory === undefined) return undefined;
  try {
    symlinkSync(file, join(configDirectory, "AGENTS.md"));
    return file;
  } catch {
    return undefined;
  }
}

interface OpenCodeLaunch {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly environment: NodeJS.ProcessEnv;
}

export function openCodeServerArgs(port: number): ReadonlyArray<string> {
  return ["serve", "--hostname", "127.0.0.1", "--port", String(port)];
}

function reserveLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    const fail = (error: Error) => {
      server.close(() => reject(error));
    };
    server.once("error", fail);
    server.listen({ host: "127.0.0.1", port: 0 }, () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : undefined;
      if (port === undefined || port < 1 || port > 65_535) {
        fail(new Error("OpenCode loopback port could not be reserved."));
        return;
      }
      server.close((error) => (error === undefined ? resolve(port) : reject(error)));
    });
  });
}

/**
 * Creates the private `git` stand-in directory under the profile's temp home
 * and returns its `bin` directory for PATH prepending. The directory lives
 * under `TMPDIR`, which the profile owns and removes on cleanup, so the
 * stand-in goes away with the process it was granted to.
 */
function prepareGitStandinDirectory(profile: PrivateOpenCodeProfile): string {
  const tempHome = profile.environment.TMPDIR;
  if (tempHome === undefined) {
    throw new Error("OpenCode private temp home is missing for the git stand-in.");
  }
  const standinRoot = realpathSync(mkdtempSync(join(tempHome, "git-standin-")));
  chmodSync(standinRoot, 0o700);
  const binDirectory = join(standinRoot, "bin");
  mkdirSync(binDirectory, { mode: 0o700 });
  symlinkSync(GIT_STANDIN_TARGET, join(binDirectory, "git"));
  return binDirectory;
}

/**
 * The posture OpenCode's wall is built for. A Full access thread that keeps
 * the sandbox is confined as Accept edits is (writes held to the Project,
 * shell allowed, guarded network); its permission rules stay Full access's.
 */
function openCodeWallPolicy(input: OpenCodeProcessStartInput): ProviderExecutionPolicy {
  const executionPolicy = input.executionPolicy ?? "approval-gated";
  return executionPolicy === "full-access" &&
    (input.fullAccessSandbox === true || input.sandboxPolicy !== undefined)
    ? "auto-accept-edits"
    : executionPolicy;
}

/**
 * Whether a macOS or Linux launch runs with no Octant sandbox: open Full
 * access, or Work and Code outside Strict at a level below it, where
 * OpenCode's permission rules ask Octant before each edit, shell command, and
 * folder outside the Project and so hold the level
 * (`providerHoldsLevelWithoutSandbox`, maintainer decision 2026-11-21). Chat,
 * Plan, Strict, a kept sandbox, a chosen sandbox policy, and the readiness
 * check stay confined.
 */
function openCodeStartsUnconfined(input: OpenCodeProcessStartInput): boolean {
  if (input.sandboxPolicy !== undefined || input.fullAccessSandbox === true) return false;
  return (
    input.executionPolicy === "full-access" ||
    providerHoldsLevelWithoutSandbox({
      mode: input.mode ?? THREAD_ROUTE.checkout,
      executionPolicy: input.executionPolicy ?? "approval-gated",
      strict: input.strict,
      purpose: input.purpose,
    })
  );
}

/**
 * How one OpenCode launch runs on Windows, from that launch's own authority. A
 * readiness check serves no one thread, so it runs only for a host whose new
 * threads run with no Octant sandbox.
 */
function openCodeWindowsLaunch(
  input: OpenCodeProcessStartInput,
  catalogUnconfined: boolean,
): WindowsProviderLaunch {
  if (input.purpose === "probe") {
    return catalogUnconfined
      ? { status: "unconfined", approvals: "none" }
      : { status: "refused", reason: WINDOWS_SANDBOX_MISSING_REASON };
  }
  return windowsProviderLaunch({
    mode: input.mode ?? THREAD_ROUTE.checkout,
    executionPolicy: input.executionPolicy ?? "approval-gated",
    fullAccessSandbox: input.fullAccessSandbox,
    strict: input.sandboxPolicy === undefined ? input.strict : true,
    driverKind: "opencode",
  });
}

/**
 * An OpenCode launch on Windows, which has no Octant sandbox: Full access, a
 * level below it outside Strict, or Chat outside Strict (where OpenCode's own
 * deny-everything permission ruleset keeps its file and shell tools off)
 * starts unconfined; Strict and a kept sandbox are refused by name. An npm
 * shim is resolved to the program it starts.
 */
function prepareWindowsOpenCodeLaunch(
  input: OpenCodeProcessStartInput,
  profile: PrivateOpenCodeProfile,
  args: ReadonlyArray<string>,
): Effect.Effect<OpenCodeLaunch, ProviderFailure> {
  // The process port admitted a readiness check already.
  const form = openCodeWindowsLaunch(input, true);
  if (form.status === "refused") return Effect.fail(failure("incompatible", form.reason));
  const program = resolveWindowsProviderProgram({
    displayName: "OpenCode",
    executable: input.binaryPath,
    args,
    environment: profile.environment,
  });
  if (program.status === "refused") {
    return Effect.fail(failure("invalid-configuration", program.message));
  }
  return Effect.succeed({
    command: program.command,
    args: [...program.args],
    cwd: input.cwd,
    environment: profile.environment,
  });
}

function prepareOpenCodeLaunch(
  input: OpenCodeProcessStartInput,
  profile: PrivateOpenCodeProfile,
  confinement: ProcessConfinementPort,
  port: number,
  platform: NodeJS.Platform,
  /** The person's global `AGENTS.md`, linked into the private config folder. */
  globalAgentsInstructions: string | undefined,
  controlSocket?: string,
): Effect.Effect<OpenCodeLaunch, ProviderFailure> {
  const mode = input.mode ?? THREAD_ROUTE.checkout;
  const executionPolicy = openCodeWallPolicy(input);
  const args = openCodeServerArgs(port);
  if (platform === "win32") return prepareWindowsOpenCodeLaunch(input, profile, args);
  if (openCodeRefusesTurnHere({ platform, mode, executionPolicy })) {
    return Effect.fail(failure("unsupported", OPENCODE_FOLDERLESS_PLAN_REFUSAL));
  }
  return Effect.try({
    try: () => {
      const root = realpathSync(input.cwd);
      if (!statSync(root).isDirectory()) throw new Error("project root is not a directory");
      const binaryPath = realpathSync(input.binaryPath);
      // The configured path can be a launcher link (a Homebrew shim or
      // `~/.local/bin/...`); the kernel needs read-metadata on that link
      // before it can resolve to the realpath the rules allow.
      const configuredBinaryDirectory = dirname(input.binaryPath);
      const temporaryDirectory = profile.environment.TMPDIR ?? "/tmp";
      const configDirectory = profile.environment.OPENCODE_CONFIG_DIR;
      const configHome = profile.environment.XDG_CONFIG_HOME;
      const cacheHome = profile.environment.XDG_CACHE_HOME;
      const stateHome = profile.environment.XDG_STATE_HOME;
      const dataHome = profile.environment.XDG_DATA_HOME;
      // OpenCode's provider-owned auth/state lives under this child; the
      // parent XDG data directory belongs to unrelated applications.
      const providerDataDirectory = dataHome === undefined ? undefined : join(dataHome, "opencode");
      const loopbackPorts = input.loopbackPorts ?? [];
      if (loopbackPorts.some((port) => !Number.isInteger(port) || port < 1 || port > 65_535)) {
        throw new Error("OpenCode app-managed tool bridge port is invalid.");
      }
      const openProfile =
        input.strict === false &&
        input.fullAccessSandbox !== true &&
        input.sandboxPolicy === undefined;
      const awsReadPaths = openProfile ? awsProfileReadPaths(profile.environment) : [];
      const readRoots = existingAbsolutePaths([
        root,
        temporaryDirectory,
        input.servers?.folder,
        configDirectory,
        configHome,
        cacheHome,
        stateHome,
        providerDataDirectory,
        ...awsReadPaths,
        ...(input.readOnlyFolders ?? []),
      ]);
      const privateHomeAllowPaths = existingAbsolutePaths([
        root,
        binaryPath,
        configuredBinaryDirectory,
        temporaryDirectory,
        input.servers?.folder,
        configDirectory,
        configHome,
        cacheHome,
        stateHome,
        providerDataDirectory,
        ...awsReadPaths,
        ...(input.readOnlyFolders ?? []),
        // Bubblewrap binds this one file read-only. Seatbelt reopens it by the
        // literal rule below instead, which opens nothing else in its folder.
        ...(platform === "darwin" ? [] : [globalAgentsInstructions]),
      ]);
      const writeRoots = existingAbsolutePaths([
        configDirectory,
        configHome,
        cacheHome,
        stateHome,
        providerDataDirectory,
      ]);
      if (openCodeStartsUnconfined(input)) {
        return {
          command: input.binaryPath,
          args,
          cwd: root,
          environment: profile.environment,
        };
      }
      // Chat and Plan have no shell; an in-process provider shell emits no
      // permission request, so the jail itself must refuse to spawn it. Work
      // launches exactly as Code does at the same level.
      const folderlessOrPlan = executionPolicy === "plan" || mode === THREAD_ROUTE.text;
      // OpenCode 2 runs `git rev-parse` at startup to resolve its project.
      // Under a jail that starts nothing that spawn fails with EPERM and the
      // server answers 500 for every route in a work tree, so a Chat or
      // Plan launch gets the always-failing `git` stand-in first on PATH,
      // which OpenCode reads as "not a git project". On macOS the jail allows
      // fork plus exec of exactly /usr/bin/false and nothing else. Linux
      // cannot express that one exec, so its Chat and Plan jail admits
      // processes inside the same read-only view: the checkout and every
      // other bound folder read-only, a private writable temp and the
      // runtime's own state folders, the launch's network rule, and
      // Bubblewrap's no-new-privileges (maintainer decision, 2026-11-16).
      // Its permission rules still deny the shell and delegation.
      const linuxReadOnlyJailStartsProcesses = folderlessOrPlan && platform === "linux";
      const jailDeniesProcess = folderlessOrPlan && !linuxReadOnlyJailStartsProcesses;
      const gitStandin = folderlessOrPlan && openCodeFolderlessPlanJailStartsProcesses(platform);
      if (gitStandin) {
        const standinBin = prepareGitStandinDirectory(profile);
        const existingPath = profile.environment.PATH;
        profile.environment.PATH =
          existingPath === undefined || existingPath === ""
            ? standinBin
            : `${standinBin}:${existingPath}`;
      }
      const networkEgress =
        input.network === undefined
          ? materializeOsNetworkEgress(
              resolveProviderRuntimeEgressPolicy({ mode, executionPolicy }),
            )
          : ({ kind: "proxied", endpoint: input.network.endpoint } as const);
      // OpenCode is a loopback server, and its OS rules open only its own
      // port and the tool bridge ports, so loopback stays off the proxy.
      const environment = withServerAccess(
        input.network === undefined
          ? profile.environment
          : {
              ...profile.environment,
              ...input.network.environment,
              NO_PROXY: "127.0.0.1,localhost,::1",
              no_proxy: "127.0.0.1,localhost,::1",
            },
        input.servers,
      );
      const launch = confinement.prepare({
        ...(controlSocket === undefined
          ? {}
          : { inboundRelay: { socketPath: controlSocket, port } }),
        executable: input.binaryPath,
        args,
        boundRoot: root,
        sandboxProviderChannel: true,
        ...(input.sandboxPolicy === undefined ? {} : { sandboxPolicy: input.sandboxPolicy }),
        ...(mode === THREAD_ROUTE.text || input.extraFolders === undefined
          ? {}
          : { extraBoundRoots: input.extraFolders }),
        temporaryDirectory,
        additionalWriteRoots: writeRoots,
        readRoots,
        privateHomeAllowPaths,
        networkEgress,
        // A proxied Linux launch reaches the tool bridges through the
        // forwarder's loopback relay; on the shared host network it reaches
        // them directly, and Seatbelt opens them below.
        ...(platform === "linux" && typeof networkEgress === "object" && loopbackPorts.length > 0
          ? { loopbackRelayPorts: loopbackPorts }
          : {}),
        writeBoundRoot: !folderlessOrPlan,
        // Outside Strict OpenCode's own tools may use the protected files
        // inside its folders, other providers' sign-ins excepted.
        ...(input.strict === false &&
        input.fullAccessSandbox !== true &&
        input.sandboxPolicy === undefined
          ? { protectedFiles: "provider-sign-ins" as const }
          : {}),
        allowProcessExec: !jailDeniesProcess,
        // On macOS the stand-in needs fork so OpenCode can spawn the failing
        // git; exec stays denied except for the single /usr/bin/false literal
        // grant.
        allowProcessFork: !jailDeniesProcess || gitStandin,
        allowFileReadStar: true,
        // The agent is a loopback HTTP server: the confinement has to let it
        // listen on the port this launch reserved, not only reach the bridge.
        // Without the bind it exits before readiness in Plan, whose runtime
        // egress stays none; Chat and Work now materialize as allow.
        // These spellings are Seatbelt-only: on Linux loopback rides the
        // launch's network-egress choice (bwrap shares the host net when it
        // allows, and cannot express per-port rules), and the discovery reads
        // are already covered by file-read-star.
        ...(platform === "darwin"
          ? {
              extraRules: [
                `(allow network-bind (local ip "localhost:${port}"))`,
                `(allow network-inbound (local ip "localhost:${port}"))`,
                ...loopbackPorts.map(
                  (bridgePort) => `(allow network-outbound (remote ip "localhost:${bridgePort}"))`,
                ),
                ...serverAccessSeatbeltRules(input.servers),
                // Its provider listing resolves the other coding tools' home
                // directories first, and a refusal there fails the listing.
                ...openCodeDiscoveryRules(profile.environment.HOME),
                // The person's global AGENTS.md, which the private config
                // folder links to; nothing else in its folder opens.
                ...(globalAgentsInstructions === undefined
                  ? []
                  : [
                      seatbeltAllowLiteralMetadataRule(dirname(globalAgentsInstructions)),
                      seatbeltAllowLiteralReadRule(globalAgentsInstructions),
                    ]),
                // The git stand-in's only exec: the always-failing binary the
                // PATH shim resolves `git` to. No other exec becomes possible.
                ...(gitStandin ? [`(allow process-exec (literal "${GIT_STANDIN_TARGET}"))`] : []),
              ],
            }
          : {}),
      });
      return { ...launch, cwd: root, environment: { ...environment, ...launch.environment } };
    },
    catch: (error) =>
      failure(
        error instanceof ProcessConfinementError && error.reason === "invalid-configuration"
          ? "invalid-configuration"
          : "incompatible",
        error instanceof ProcessConfinementError ||
          (error instanceof Error && error.message.includes("tool bridge port"))
          ? error.message
          : "OpenCode process confinement could not be prepared.",
      ),
  });
}

function safeDiagnostic(handler: OpenCodeProcessOptions["onDiagnostic"], message: string): void {
  try {
    handler?.(message);
  } catch {
    // Diagnostics cannot affect provider lifecycle or expose the suppressed process output.
  }
}

export function probeOpenCodeBinary(
  binaryPath: string,
  onProcessStarted?: ProviderProcessStartedListener,
  options: OpenCodeProbeOptions = {},
): Effect.Effect<OpenCodeBinaryProbe, ProviderFailure> {
  const invalid = validateBinaryPath(binaryPath);
  if (invalid !== undefined) return Effect.fail(invalid);

  // Preparing inside the suspend keeps one scratch directory per run: an
  // Effect a caller holds and never runs leaves nothing behind, and one it runs
  // twice does not hand the second run a directory the first already released.
  return Effect.suspend(() => {
    const probe = prepareConfinedVersionProbe({
      binaryPath,
      displayName: "OpenCode",
      environment: () => ({ ...childProcessEnvironment(process.env), ...OPENCODE_GUARDS }),
      guards: OPENCODE_GUARDS,
      ...(options.confinement === undefined ? {} : { confinement: options.confinement }),
    });
    if (probe.status === "refused") return Effect.fail(failure(probe.reason, probe.message));
    const { launch } = probe;

    return Effect.callback<OpenCodeBinaryProbe, ProviderFailure>((resume) => {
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
      if (child.pid !== undefined && onProcessStarted !== undefined) {
        ownershipReady = onProcessStarted({ pid: child.pid, exited: childExited }).then(
          () => undefined,
        );
        void ownershipReady.catch(() => undefined);
      }
      const terminateProcess = makeProcessTerminator(child, 250);
      // The scratch directory outlives the process it was granted to unless it
      // goes away with it, and every settle path here runs the terminator.
      const terminate = () => terminateProcess().finally(launch.release);
      // The version is on stdout. Stderr is kept apart and read only when
      // stdout carries none: given a throwaway home the program may warn there
      // before it answers, and a first line folded in from that warning made a
      // working install unrecognisable.
      let output = "";
      let diagnostics = "";
      let settled = false;

      const cleanup = () => {
        clearTimeout(timeout);
        child.stdout.off("data", onOutput);
        child.stderr.off("data", onDiagnostics);
        child.off("error", onError);
        child.off("exit", onExit);
      };
      const finish = (result: Effect.Effect<OpenCodeBinaryProbe, ProviderFailure>) => {
        if (settled) return;
        settled = true;
        cleanup();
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
                    failure("provider-failed", "OpenCode process receipt is unavailable."),
                  ),
                );
            }
          },
          () => resume(Effect.fail(cleanupFailure())),
        );
      };
      const onOutput = (chunk: Buffer) => {
        if (output.length < 4_096) output += chunk.toString("utf8", 0, 4_096 - output.length);
      };
      const onDiagnostics = (chunk: Buffer) => {
        if (diagnostics.length < 4_096) {
          diagnostics += chunk.toString("utf8", 0, 4_096 - diagnostics.length);
        }
      };
      const onError = () =>
        finish(
          Effect.fail(failure("unavailable", "OpenCode binary could not be started for probing.")),
        );
      const onExit = (code: number | null) => {
        if (code !== 0) {
          finish(Effect.fail(failure("unavailable", "OpenCode binary probe did not succeed.")));
          return;
        }
        const version = parseOpenCodeVersion(output) ?? parseOpenCodeVersion(diagnostics);
        finish(
          version === undefined
            ? Effect.fail(failure("protocol", "OpenCode binary returned an unrecognized version."))
            : Effect.succeed({ binaryPath, version }),
        );
      };
      const timeout = setTimeout(() => {
        if (settled) return;
        finish(Effect.fail(failure("unavailable", "OpenCode binary probe timed out.")));
      }, VERSION_TIMEOUT_MS);

      child.stdout.on("data", onOutput);
      child.stderr.on("data", onDiagnostics);
      child.once("error", onError);
      child.once("exit", onExit);

      return cleanupDefect(async () => {
        cleanup();
        await terminate();
      });
    });
  });
}

/**
 * A reserved loopback port is closed before the provider is launched, so
 * another process can claim it in the gap and the provider exits before
 * readiness. A second reservation is cheap next to reporting the provider
 * unavailable, so the server gets one retry on a fresh port.
 */
const MAXIMUM_PORT_ATTEMPTS = 2;

function acquireOpenCodeServer(
  input: OpenCodeProcessStartInput,
  options: ResolvedOpenCodeProcessOptions,
  version: string,
  isolationAttested: boolean,
  onProcessStarted?: ProviderProcessStartedListener,
): Effect.Effect<ManagedOpenCodeServer, ProviderFailure> {
  const invalid = validateBinaryPath(input.binaryPath);
  if (invalid !== undefined) return Effect.fail(invalid);

  const launchOnReservedPort = Effect.gen(function* () {
    // OpenCode rejects port 0. Reserve an ephemeral loopback port before
    // launch so every connection has its own without relying on the
    // provider's fixed default port.
    const isolatedControl =
      input.sandboxPolicy !== undefined &&
      options.platform === "linux" &&
      input.network?.endpoint.kind === "unix-socket";
    const port = yield* Effect.tryPromise({
      try: options.reserveLoopbackPort,
      catch: () => failure("unavailable", "OpenCode loopback port could not be reserved."),
    });
    return yield* Effect.callback<ManagedOpenCodeServer, ProviderFailure>((resume) => {
      const windowsFolderlessDenyAll =
        options.platform === "win32" &&
        input.mode === THREAD_ROUTE.text &&
        input.purpose !== "probe";
      // Outside Strict the launch takes the host environment less every
      // variable of Octant's own, not only the broker variables: the rest
      // name the host's ports and switches, which no provider should read.
      // OpenCode signs in to any model provider itself from the host's
      // variables, so it names no account credential to keep out.
      const inherited = options.inheritedEnvironment ?? process.env;
      const hostEnvironment = launchIsStrict(input)
        ? openCodeGuardedEnvironment(inherited, input)
        : githubLaunchEnvironment(providerHostEnvironment(inherited), input.ownChannels?.github);
      const selfUpdate = launchOwnChannels(launchIsStrict(input), input.ownChannels).selfUpdate;
      const backgroundPreparationOff = openCodeHoldsBackgroundCompactionOff(
        input.backgroundCompaction,
        version,
      );
      let profile: PrivateOpenCodeProfile;
      let ownConfiguration = false;
      try {
        const own = openCodeRunsOnOwnConfiguration(input, version)
          ? createOwnOpenCodeProfile(
              hostEnvironment,
              input.permissions ?? DENY_ALL,
              options.platform,
              input.ownSkills === true,
              launchLoadsProjectConfig(input),
              selfUpdate,
              input.ownToolServers === undefined,
              backgroundPreparationOff,
            )
          : undefined;
        ownConfiguration = own !== undefined;
        profile =
          own ??
          createPrivateOpenCodeProfile(
            options.runtimeConfig,
            hostEnvironment,
            tmpdir,
            input.permissions ?? DENY_ALL,
            windowsFolderlessDenyAll ? false : input.ownSkills === true,
            windowsFolderlessDenyAll ? undefined : input.ownToolServers,
            windowsFolderlessDenyAll ? false : launchLoadsProjectConfig(input),
            windowsFolderlessDenyAll,
            selfUpdate,
            backgroundPreparationOff,
          );
      } catch {
        resume(
          Effect.fail(
            failure(
              "invalid-configuration",
              "OpenCode private runtime profile could not be created.",
            ),
          ),
        );
        return cleanupDefect(async () => undefined);
      }
      const password = randomBytes(32).toString("base64url");
      const username = "opencode";
      const authorization = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
      // On the person's own configuration OpenCode finds their global
      // `AGENTS.md` itself, and there is no private folder to link it into.
      const globalAgentsInstructions =
        input.runsAsItself === true && !ownConfiguration
          ? linkOpenCodeGlobalAgentsInstructions(
              profile,
              openCodeGlobalAgentsInstructionFile(
                input.strict !== false,
                options.inheritedEnvironment ?? process.env,
                options.platform,
              ),
            )
          : undefined;
      const prepared = Effect.runSyncExit(
        prepareOpenCodeLaunch(
          input,
          profile,
          options.confinement,
          port,
          options.platform,
          globalAgentsInstructions,
          isolatedControl && profile.environment.TMPDIR !== undefined
            ? join(profile.environment.TMPDIR, "control.sock")
            : undefined,
        ),
      );
      if (Exit.isFailure(prepared)) {
        profile.cleanup();
        resume(
          Effect.fail(
            Option.getOrElse(Cause.findErrorOption(prepared.cause), () =>
              failure("incompatible", "OpenCode process confinement could not be prepared."),
            ),
          ),
        );
        return cleanupDefect(async () => undefined);
      }
      const launch = prepared.value;
      let child: OpenCodeChild;
      try {
        child = spawn(launch.command, launch.args, {
          cwd: launch.cwd,
          detached: process.platform !== "win32",
          env: {
            ...launch.environment,
            OPENCODE_SERVER_USERNAME: username,
            OPENCODE_SERVER_PASSWORD: password,
          },
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch {
        profile.cleanup();
        resume(Effect.fail(failure("unavailable", "OpenCode server could not be started.")));
        return cleanupDefect(async () => undefined);
      }
      trackSandboxChild(input.sandboxPolicy, child);
      const childExited = new Promise<void>((resolveExit) =>
        child.once("exit", () => resolveExit()),
      );
      let ownershipReady: Promise<void> = Promise.resolve();
      if (child.pid !== undefined && onProcessStarted !== undefined) {
        ownershipReady = onProcessStarted({ pid: child.pid, exited: childExited }).then(
          () => undefined,
        );
        void ownershipReady.catch(() => undefined);
      }
      const terminate = makeProcessTerminator(
        child,
        options.shutdownTimeoutMs,
        options.terminateProcessGroup,
      );
      let controlRelay: LinuxControlRelay | undefined;
      let relayStartupFailed = false;
      if (isolatedControl) {
        const authorityDirectory = sandboxAuthorityDirectory();
        const scratch = profile.environment.TMPDIR;
        if (authorityDirectory === undefined || scratch === undefined) {
          relayStartupFailed = true;
        } else {
          try {
            controlRelay = startLinuxControlRelay({
              socketPath: join(scratch, "control.sock"),
              ownerDirectory: join(authorityDirectory, "sandbox-control"),
              exited: childExited,
              launchReady: ownershipReady,
              timeoutMs: options.startupTimeoutMs,
              onLost: () => {
                child.kill("SIGKILL");
              },
            });
          } catch {
            relayStartupFailed = true;
          }
        }
      }
      let settled = false;
      let stdout = "";
      let stderr = "";
      const boundedStderr = makeBoundedProviderStderr();

      const cleanup = () => {
        clearTimeout(timeout);
        child.stdout.off("data", onStdout);
        child.stderr.off("data", onStderr);
        child.off("error", onError);
        child.off("exit", onExit);
      };
      const cleanupProfile = () => {
        try {
          profile.cleanup();
        } catch {
          // Profile cleanup is best effort after the owned process is gone.
        }
      };
      const terminateOwned = () =>
        terminate().finally(async () => {
          await controlRelay?.close();
          cleanupProfile();
        });
      const finishFailure = (providerFailure: ProviderFailure) => {
        if (settled) return;
        settled = true;
        cleanup();
        void terminateOwned().then(
          () => {
            cleanupProfile();
            resume(Effect.fail(providerFailure));
          },
          () => resume(Effect.fail(cleanupFailure())),
        );
      };
      const acceptLine = (line: string) => {
        const match = READINESS_PATTERN.exec(line);
        if (match === null) return;
        let url: URL;
        try {
          url = new URL(match[1]!);
        } catch {
          finishFailure(failure("protocol", "OpenCode server reported invalid readiness data."));
          return;
        }
        if (url.hostname !== "127.0.0.1") {
          finishFailure(
            failure("protocol", "OpenCode server reported a non-loopback readiness endpoint."),
          );
          return;
        }
        if (
          url.protocol !== "http:" ||
          url.username !== "" ||
          url.password !== "" ||
          url.pathname !== "/" ||
          url.search !== "" ||
          url.hash !== "" ||
          url.port === "" ||
          Number(url.port) < 1 ||
          Number(url.port) > 65_535
        ) {
          finishFailure(failure("protocol", "OpenCode server reported invalid readiness data."));
          return;
        }
        if (settled || child.pid === undefined) return;
        if (isolatedControl && Number(url.port) !== port) {
          finishFailure(
            failure("protocol", "OpenCode reported a different confined control port."),
          );
          return;
        }
        settled = true;
        cleanup();
        // Keep draining both pipes after readiness so long-lived server logs
        // never fill the OS pipe buffer and deadlock the child process.
        child.stdout.resume();
        child.stderr.resume();
        void Promise.all([ownershipReady, controlRelay?.ready]).then(
          ([, controlUrl]) =>
            resume(
              Effect.succeed({
                connection: {
                  authorization,
                  pid: child.pid!,
                  ...(options.platform !== "win32" &&
                  isolationAttested &&
                  launch.command !== input.binaryPath
                    ? { isolatedConfiguration: true as const }
                    : {}),
                  ...(ownConfiguration ? { ownConfiguration: true as const } : {}),
                  ...(input.purpose !== "probe" &&
                  !launchIsStrict(input) &&
                  (input.mode === THREAD_ROUTE.folder || input.mode === THREAD_ROUTE.checkout) &&
                  input.executionPolicy !== undefined &&
                  input.executionPolicy !== "plan" &&
                  openCodeStartsUnconfined(input)
                    ? { unsandboxed: true as const }
                    : {}),
                  ...(isolationAttested &&
                  !ownConfiguration &&
                  (options.platform === "win32"
                    ? input.purpose === "probe" || input.strict === false
                    : input.strict === false && openCodeStartsUnconfined(input))
                    ? { privateConfiguration: true as const }
                    : {}),
                  version,
                  // The person's own temporary folder is not this launch's scratch.
                  ...(ownConfiguration || profile.environment.TMPDIR === undefined
                    ? {}
                    : { temporaryDirectory: profile.environment.TMPDIR }),
                  url: controlUrl ?? url,
                },
                terminate: terminateOwned,
              }),
            ),
          () =>
            void terminateOwned().then(
              () => {
                cleanupProfile();
                resume(
                  Effect.fail(
                    failure("provider-failed", "OpenCode process receipt is unavailable."),
                  ),
                );
              },
              () => resume(Effect.fail(cleanupFailure())),
            ),
        );
      };
      const consumeLines = (source: "stdout" | "stderr", chunk: Buffer) => {
        let pending = source === "stdout" ? stdout : stderr;
        pending += chunk.toString("utf8");
        if (pending.length > 16_384) pending = pending.slice(-16_384);
        let newline = pending.indexOf("\n");
        while (newline !== -1) {
          const rawLine = pending.slice(0, newline);
          acceptLine(rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine);
          pending = pending.slice(newline + 1);
          newline = pending.indexOf("\n");
        }
        if (source === "stdout") stdout = pending;
        else stderr = pending;
      };
      const onStdout = (chunk: Buffer) => consumeLines("stdout", chunk);
      const onStderr = (chunk: Buffer) => {
        boundedStderr.append(chunk);
        consumeLines("stderr", chunk);
      };
      const onError = () => {
        safeDiagnostic(options.onDiagnostic, "OpenCode server failed to start.");
        finishFailure(failure("unavailable", "OpenCode server could not be started."));
      };
      const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
        safeDiagnostic(options.onDiagnostic, "OpenCode server exited before readiness.");
        const stderrContext = boundedStderr.context();
        finishFailure(
          failure("unavailable", "OpenCode server exited before becoming ready.", {
            stage: "launch",
            kind: signal === null ? "exited" : "signaled",
            ...(code === null || code < 0 || code > 255 ? {} : { exitCode: code }),
            ...(signal === null ? {} : { signal }),
            ...(stderrContext === undefined ? {} : { stderrContext }),
          }),
        );
      };
      const timeout = setTimeout(() => {
        safeDiagnostic(options.onDiagnostic, "OpenCode server readiness timed out.");
        const stderrContext = boundedStderr.context();
        finishFailure(
          failure(
            "unavailable",
            "OpenCode server did not become ready before the startup timeout.",
            {
              stage: "launch",
              kind: "timed-out",
              ...(stderrContext === undefined ? {} : { stderrContext }),
            },
          ),
        );
      }, options.startupTimeoutMs);

      child.stdout.on("data", onStdout);
      child.stderr.on("data", onStderr);
      child.once("error", onError);
      child.once("exit", onExit);
      if (relayStartupFailed) {
        finishFailure(failure("unavailable", "Sandbox control relay could not start."));
      } else {
        void controlRelay?.ready.catch(() => {
          finishFailure(failure("unavailable", "Sandbox control relay could not become ready."));
        });
      }

      return cleanupDefect(async () => {
        if (!settled) settled = true;
        cleanup();
        await terminateOwned();
      });
    });
  });

  return Effect.gen(function* () {
    for (let attempt = 1; ; attempt += 1) {
      const result = yield* Effect.exit(launchOnReservedPort);
      if (Exit.isSuccess(result)) return result.value;
      const providerFailure = Option.getOrElse(Cause.findErrorOption(result.cause), () =>
        failure("provider-failed", "OpenCode server could not be started."),
      );
      // The launch diagnostic names what happened; matching the message text
      // made every wording change a silent behaviour change.
      const lostReservedPort =
        providerFailure.category === "unavailable" &&
        providerFailure.diagnostic?.stage === "launch" &&
        providerFailure.diagnostic.kind === "exited";
      if (!lostReservedPort || attempt >= MAXIMUM_PORT_ATTEMPTS) {
        return yield* Effect.fail(providerFailure);
      }
    }
  });
}

export function makeOpenCodeProcessLive(
  options: OpenCodeProcessOptions = {},
  dependencies: OpenCodeProcessDependencies = {},
): OpenCodeProcessPort {
  const resolvedOptions = {
    inheritedEnvironment: options.inheritedEnvironment,
    onDiagnostic: options.onDiagnostic,
    shutdownTimeoutMs: options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS,
    startupTimeoutMs: options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS,
    terminateProcessGroup: dependencies.terminateProcessGroup,
    reserveLoopbackPort: dependencies.reserveLoopbackPort ?? reserveLoopbackPort,
    confinement: options.confinement ?? makeProcessConfinementLive(),
    platform: options.platform ?? process.platform,
  };

  return {
    start: (input) =>
      Effect.gen(function* () {
        // On Windows the launch is decided from its own authority before
        // anything runs, and an admitted one reads its version unconfined, as
        // it then runs; the confined read has no Windows form.
        const windows =
          resolvedOptions.platform === "win32"
            ? openCodeWindowsLaunch(input, options.windowsCatalogUnconfined?.() === true)
            : undefined;
        if (windows?.status === "refused") {
          return yield* Effect.fail(failure("incompatible", windows.reason));
        }
        // Read the version first: a release older than the minimum speaks
        // another protocol, so nothing more is started for it.
        const probe = yield* probeOpenCodeBinary(input.binaryPath, undefined, {
          confinement:
            windows === undefined
              ? resolvedOptions.confinement
              : windowsUnconfinedLaunch({
                  displayName: "OpenCode",
                  ...(options.inheritedEnvironment === undefined
                    ? {}
                    : { environment: options.inheritedEnvironment }),
                }),
        });
        if (!openCodeReleaseSupported(probe.version)) {
          return yield* Effect.fail({
            ...failure("incompatible", OPENCODE_UPGRADE_MESSAGE, {
              stage: "version-check",
              kind: "version-mismatch",
              detectedVersion: openCodeVersionNumber(probe.version),
              supportedVersion: OPENCODE_MINIMUM_VERSION.join("."),
            }),
            reason: "runtime-incompatible" as const,
          });
        }
        const resolver =
          options.runtimeConfigResolver ??
          ((resolverInput: OpenCodeConfigResolverInput) =>
            resolveOpenCodeRuntimeConfig({
              ...resolverInput,
              environment: options.inheritedEnvironment ?? process.env,
            }));
        const runtimeConfig = yield* Effect.tryPromise({
          try: async () =>
            (await captureOpenCodeRuntimeConfig(
              { binaryPath: input.binaryPath, cwd: input.cwd },
              resolver,
            )) ?? projectOpenCodeRuntimeConfig({}),
          catch: () =>
            failure("invalid-configuration", "OpenCode runtime routing could not be prepared."),
        });
        const executionPolicy = openCodeWallPolicy(input);
        // A launch with no Octant wall (Windows, or an unconfined one
        // elsewhere) has nothing to hold a proxy or a server folder to, so it
        // takes neither, as Full access does.
        const unwalled = windows !== undefined || openCodeStartsUnconfined(input);
        const network =
          executionPolicy === "full-access" || unwalled
            ? undefined
            : yield* acquireProviderRuntimeNetwork(options.runtimeNetwork, {
                ...(input.sandboxPolicy === undefined
                  ? {}
                  : { sandboxPolicy: input.sandboxPolicy }),
                runtime: "opencode",
                root: input.cwd,
                executionPolicy,
                loopbackPorts: input.loopbackPorts ?? [],
                environment: options.inheritedEnvironment ?? process.env,
              });
        const servers =
          windows === undefined && (!unwalled || executionPolicy === "full-access")
            ? yield* acquireProviderServerAccess(
                input.sandboxPolicy?.policy.hostServices === "blocked"
                  ? undefined
                  : options.serverAccess,
                {
                  root: input.cwd,
                  executionPolicy,
                },
              )
            : undefined;
        const { network: _ignored, servers: _ignoredServers, ...requested } = input;
        let terminate: (() => Promise<void>) | undefined;
        return yield* Effect.acquireRelease(
          acquireOpenCodeServer(
            {
              ...requested,
              ...(network === undefined ? {} : { network }),
              ...(servers === undefined ? {} : { servers }),
            },
            { ...resolvedOptions, runtimeConfig },
            probe.version,
            // A Project's own plugins and servers enter a launch that loads
            // its configuration, so that launch is never isolated.
            supportsOpenCodeIsolation(probe.version) && !launchLoadsProjectConfig(input),
            input.onProcessStarted,
          ).pipe(
            Effect.tap((managed) =>
              Effect.sync(() => {
                terminate = managed.terminate;
              }),
            ),
            Effect.map((managed) => managed.connection),
          ),
          () => (terminate === undefined ? Effect.void : cleanupDefect(terminate)),
          { interruptible: true },
        );
      }),
  };
}
