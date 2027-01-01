/**
 * Runtime profiles for ACP-speaking coding agents that share one driver,
 * process, protocol, and event-mapper stack (`acpDriver.ts`, `acpProcess.ts`,
 * `acpProtocol.ts`, `acpEventMapper.ts`).
 *
 * A profile is data plus a few small pure functions describing where the
 * agents genuinely differ: binary version contract, launch argv, environment
 * guards, managed-home layout, Seatbelt strategy, ACP mode mapping, and
 * capability quirks. Everything else is shared behavior. Each agent's other
 * half, what the rest of Octant knows about it before it runs, is its row in
 * `@octant/contracts/acp-agent-profiles`; the record below must hold a runtime
 * profile for every row there.
 */
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { providerRunsAsItself, supportsIsolatedAcpSignIn } from "@octant/domain";
import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join } from "node:path";
import {
  type AcpAgentAuthentication,
  type AcpAgentGoogleCloud,
  type AcpAgentKind,
  type ProviderModel,
  type ProviderDriverKind,
  type ProviderCapabilities,
  type ProviderExecutionPolicy,
  type ProviderNativeSetup,
} from "@octant/contracts";
import type { ProviderOwnChannels } from "@octant/provider-sdk";
import type { AcpInitializeResult } from "./acpProtocol";
import type { AcpTurnUsageWithoutTotal } from "./acpUsage";

/**
 * Every ACP agent, plus OpenCode, whose 2.x turns run on this stack, and any
 * agent the person added (`acp-agent`), whose profile is built per instance.
 */
export type AcpProviderKind = AcpAgentKind | "opencode" | "acp-agent";
export type AcpSessionMode = ThreadRoute;

export interface AcpManagedFile {
  readonly path: string;
  readonly content: string;
}

/**
 * Provider-owned authentication state that lives outside the managed home.
 * A directory gets read+write authority only for the provider's documented
 * profile root; a credential file (Devin) is symlinked into the managed home
 * and gets read authority when present.
 */
export type AcpHostAuthentication =
  | {
      readonly kind: "directory";
      readonly defaultPath: string;
      readonly loginHint: string;
      /** Environment variables that point the real CLI at this host profile. */
      readonly environment?: (path: string) => Readonly<Record<string, string>>;
      /** Provider-owned entries that must remain outside the ACP process authority. */
      readonly forbiddenEntries?: ReadonlyArray<string>;
    }
  | {
      readonly kind: "credential-file";
      readonly defaultPath: string;
      readonly managedRelativePath: string;
    };

export type AcpConfinementStrategy =
  /**
   * Shared deny-default Seatbelt profile where Octant's sandbox applies: Chat,
   * Plan, Strict, a chosen sandbox, a kept sandbox and readiness checks. Full
   * access and Work and Code outside Strict run unconfined
   * (`providerHoldsLevelWithoutSandbox`).
   */
  { readonly kind: "deny-default-seatbelt" };

export interface AcpProcessProfile {
  /** `agentInfo.name` the ACP `initialize` response must report. */
  readonly agentName: string;
  /** Overrides the default `agentInfo.name` equality check when the agent's `initialize` response identifies itself differently (e.g. via `_meta`). */
  readonly verifyAgentInfo?: (initialized: AcpInitializeResult) => boolean;
  /** `--version` output contract; groups 1-3 are major, minor, patch. */
  readonly versionPattern: RegExp;
  /**
   * An added agent's `--version` is read where it answers and is otherwise
   * "unknown", and its `initialize` reply's `agentInfo.version` then names
   * it. A reviewed profile fails closed on a version it cannot read.
   */
  readonly versionProbe?: "best-effort";
  /**
   * The earliest release this profile was probed on; an older one is refused,
   * since nothing shows it speaks the wire the profile reads (Mistral Vibe's
   * is also a protocol requirement: its mode ids moved in 2.23.3 and 2.24.1).
   * Every later release runs unless `brokenVersions` lists it.
   */
  readonly minimumVersion: readonly [number, number, number];
  /**
   * Releases known to break with Octant, each `major.minor.patch`. A launch
   * on one is refused with a sentence that names it; every other release at
   * or above `minimumVersion` runs. Empty for every profile until a release
   * is found broken.
   */
  readonly brokenVersions?: ReadonlyArray<string>;
  /** When set, version is read from the matching npm `package.json` instead of `--version`. */
  readonly npmPackageName?: string;
  readonly passthroughVariables: ReadonlyArray<string>;
  readonly guards: Readonly<Record<string, string>>;
  /**
   * The guards that close one of the agent's own telemetry channels to its
   * vendor (usage metrics, trace uploads, feedback). Under Strict they are
   * set; outside Strict they are set unless the person lets providers send
   * their own telemetry.
   */
  readonly channelGuards?: ReadonlyArray<string>;
  /**
   * The guards that keep the agent from checking for or installing a newer
   * version of itself. Under Strict they are set; outside Strict they are set
   * unless the person lets providers update themselves.
   */
  readonly selfUpdateGuards?: ReadonlyArray<string>;
  /** User-owned configuration files the provider needs to read, never write. */
  readonly hostReadPaths?: ReadonlyArray<string>;
  /** The CLI starts a same-binary stdio server before serving ACP messages. */
  readonly requiresChildServer?: boolean;
  /**
   * The CLI reads `/Library/Keychains/System.keychain` to load TLS roots and
   * aborts when the read is denied. On macOS a sandboxed launch below Full
   * access may then read that one file, never write it or reach any other
   * keychain path.
   */
  readonly readsSystemKeychain?: boolean;
  /**
   * The CLI keeps the person's own sign-in in the macOS login keychain and
   * reads it by running `/usr/bin/security`. On macOS a sandboxed launch
   * below Full access may then fork, run that one program, reach the two
   * security-server services and read `login.keychain-db`; nothing grants a
   * Keychain write or any other file in that folder. Octant never reads the
   * item itself.
   */
  readonly readsLoginKeychain?: boolean;
  /**
   * The CLI's Rust entrypoint (2.0+) spawns a bundled Node background service
   * under `<GROK_HOME>/runtime/<sha256>/node/bin/node` via `/bin/sh` on every
   * session, including probes, folderless threads, and Plan. On macOS, a
   * confined 2.0+ launch below Work/Code keeps general `process-exec` off and
   * opens only `process-fork`, the POSIX shell shim (`/bin/sh`, `/bin/bash`,
   * `/bin/dash`), and exact verified literal `node` paths while locking
   * `<GROK_HOME>/runtime` read-only and denying pre-existing peer daemon and
   * leader sockets. Legacy 1.x releases keep fork and exec fully denied.
   */
  readonly spawnsBundledNodeDaemon?: boolean;
  /**
   * ACP protocol versions the `initialize` reply may report. Absent means
   * exactly 1, the version every other profile speaks.
   */
  readonly protocolVersions?: ReadonlyArray<number>;
  /**
   * The agent keeps its sessions under `HOME` or an XDG folder and nothing
   * confirmed pins them elsewhere, or where it keeps them was never
   * confirmed. Every launch then keeps the managed home
   * (`acpRunsOnOwnHome`): a thread's launches alternate between a confined
   * one, which must use the managed home, and an unconfined one, and an
   * agent started on the other home answers `session/load` as if the session
   * never existed, which parks the thread for good. A profile without this
   * states the opposite as a confirmed fact: its sessions sit in one place
   * whichever home the launch uses, and a confined launch may write there.
   */
  readonly sessionsFollowHome?: true;
  /** Host overrides that could select another account even at Full access. */
  readonly excludesAccountVariable?: (name: string) => boolean;
  readonly environment: (input: {
    readonly managedHome: string;
    readonly executionPolicy: ProviderExecutionPolicy;
    readonly apiKey?: string;
    /** The Google Cloud project an `agent-platform` instance signs in to. */
    readonly googleCloud?: AcpAgentGoogleCloud;
    /**
     * The provider's own channels this launch opens; absent opens none. For a
     * profile whose telemetry switch is part of a variable that carries other
     * settings too, so no guard name can stand for it.
     */
    readonly ownChannels?: ProviderOwnChannels;
    /**
     * The release read from the binary, when available, so per-version config
     * overlays can preserve legacy behavior on older release lines.
     */
    readonly version?: string;
  }) => Readonly<Record<string, string>>;
  readonly args: (input: {
    readonly root: string;
    readonly managedHome: string;
    /** The provider's own channels this launch opens; absent opens none. */
    readonly ownChannels?: ProviderOwnChannels;
    /**
     * The release the launch read from the binary, for a switch that only
     * some releases accept; absent where no release was read.
     */
    readonly version?: string;
  }) => ReadonlyArray<string>;
  readonly managedFiles: (input: {
    readonly managedHome: string;
    readonly executionPolicy: ProviderExecutionPolicy;
    /** The agent's own subagents run in this launch (`acpSubagentsRun`). */
    readonly ownSubagents?: boolean;
    /**
     * The launch lets the agent update itself (the person's switch, outside
     * Strict), for a profile whose self-update guard is a managed setting.
     */
    readonly selfUpdate?: boolean;
  }) => ReadonlyArray<AcpManagedFile>;
  readonly hostAuthentication?: AcpHostAuthentication;
  /**
   * Host-profile entries the process may neither read nor write. Used for
   * executable extension surfaces that a reused native profile would otherwise
   * load (MCP, skills, plugins, hooks).
   */
  readonly hostDeniedEntries?: ReadonlyArray<string>;
  /** The separate account's own setup directory, relative to its assigned home. */
  readonly isolatedSetupDirectory?: string;
  /** Project-root entries the agent may neither read nor write. */
  readonly forbiddenRootEntries?: ReadonlyArray<string>;
  /**
   * The agent's own setup, for a session that carries it: the guards that
   * launch leaves out, the host-profile entries it may read again, and the
   * Project-root entries it may read again. Every ACP agent is a key provider
   * (maintainer decision, 2026-11-14); an agent without one keeps every
   * guard and every deny.
   */
  readonly nativeSetup?: (
    setup: ProviderNativeSetup,
    launch: { readonly executionPolicy: ProviderExecutionPolicy; readonly mode?: AcpSessionMode },
  ) => {
    readonly releasedGuards: ReadonlyArray<string>;
    readonly releasedRootEntries: ReadonlyArray<string>;
    readonly releasedHostEntries?: ReadonlyArray<string>;
  };
  readonly confinement: AcpConfinementStrategy;
}

/**
 * A reasoning control the agent publishes and takes outside a session config
 * option.
 *
 * Grok Build is the known case: session/new returns no configOptions at all,
 * each model states its own levels in its own session-metadata entry
 * (availableModels[]._meta.reasoningEfforts), and the level is applied by
 * sending _meta.reasoningEffort with session/new or session/load. The agent's
 * own model call resets a level it did not set, so a level declared here
 * travels with the session that selects the model.
 */
export interface AcpSessionMetaReasoning {
  /** Levels this model advertises for itself, in the agent's own order. */
  readonly levelsOf: (modelMeta: Readonly<Record<string, unknown>>) => ReadonlyArray<string>;
  /** Session metadata that carries a thread's model and chosen level. */
  readonly meta: (input: {
    readonly modelId: string;
    readonly level: string | undefined;
  }) => Readonly<Record<string, unknown>>;
}

export interface AcpProviderProfile {
  /**
   * Releases whose cumulative usage/context update semantics were reviewed.
   * A profile that names them is read only by that rule, from the earliest of
   * them on (`acpReleaseClaim`); every other agent's usage is read by ACP's
   * standard schema (`acpTurnUsage`, `finishAcpReportedTurn`).
   */
  readonly usageVersions?: ReadonlyArray<string>;
  /** Releases reviewed for native checkpoints in a retained, idle session. */
  readonly fileReviewVersions?: ReadonlyArray<string>;
  /** Releases reviewed for nonempty compaction and its completion receipt. */
  readonly compactionVersions?: ReadonlyArray<string>;
  /** Releases with a session model selector isolated from personal defaults. */
  readonly modelSwitchVersions?: ReadonlyArray<string>;
  /** Releases whose native session lifecycle has passed warm-reuse evidence. */
  readonly retainedSessionVersions?: ReadonlyArray<string>;
  /** Releases reviewed for an exact native fork at an earlier turn. */
  readonly forkVersions?: ReadonlyArray<string>;
  /**
   * The process stays open between turns on every release, as other ACP
   * clients of the agent keep it, without a pinned one.
   */
  readonly retainsSessions?: true;
  /** Reviewed HTTP MCP implementations that omit, rather than deny, negotiation. */
  readonly unadvertisedHttpMcpVersions?: ReadonlyArray<string>;
  readonly kind: AcpProviderKind;
  readonly displayName: string;
  /** Session config option that toggles reasoning, when the agent exposes one. */
  readonly reasoningOptionId: "effort" | "thinking" | "thought_level";
  /** The runtime exposes model-specific settings only after selecting each model. */
  readonly discoverModelOptions?: boolean;
  /** Normalize provider-owned variant labels before they cross to the renderer. */
  readonly modelConfiguration?: (model: {
    readonly value: string;
    readonly name: string;
  }) => ProviderModel["configuration"];
  /** Reasoning the agent publishes and takes in the session metadata instead. */
  readonly sessionMetaReasoning?: AcpSessionMetaReasoning;
  /**
   * Optional session `_meta` attached to `session/new`, `session/load`, and
   * `session/resume` for agents whose per-session permission mode or model
   * metadata travels outside `session/set_mode` (Grok Build 2.0+ carries
   * `yoloMode`, `autoMode`, `modelId`, and `reasoningEffort` here).
   */
  readonly sessionMeta?: (input: {
    readonly modelId: string;
    readonly level: string | undefined;
    readonly mode: AcpSessionMode;
    readonly executionPolicy: ProviderExecutionPolicy;
    readonly autoReview: boolean;
    readonly version: string;
  }) => Readonly<Record<string, unknown>> | undefined;
  /**
   * ACP `mode` config value for a product mode and execution policy, and
   * whether the thread chose the agent's own reviewer (`autoReview`), which
   * only a profile with `ownReviewer` honours.
   */
  readonly sessionMode: (
    mode: AcpSessionMode,
    policy: ProviderExecutionPolicy,
    autoReview?: boolean,
    version?: string,
  ) => string;
  /**
   * No mode is selected: the session keeps the mode it opens with and
   * Octant's sandbox and approvals hold the thread's level. An added agent's
   * own modes were never mapped onto Chat, Work, Code and Plan; Google
   * Antigravity refuses every mode but its asking `default` from a client.
   */
  readonly selectsNoMode?: true;
  /**
   * The agent has a mode of its own that answers its approval prompts, which
   * Reviewed may use as its reviewer in Code (`harnessAutoReview`).
   */
  readonly ownReviewer?: true;
  /** Releases reviewed for `ownReviewer`; absent means every release on the profile. */
  readonly ownReviewerVersions?: ReadonlyArray<string>;
  /** Which of its own features a key provider on this bridge can load (`nativeSetup`). */
  readonly nativeSetupSupport?: NonNullable<ProviderCapabilities["nativeSetup"]>;
  /**
   * The tool-call `_meta` key under which the agent names the session of a
   * subagent it started, so that call is shown as a child run.
   */
  readonly childRunMetaKey?: string;
  /**
   * What an approval says when the agent's permission request names no tool
   * Octant has seen and carries no title. Absent, such a request fails the
   * turn; present, it is shown with this text and Allow and Deny.
   */
  readonly unnamedPermissionDescription?: string;
  /**
   * Set where a subagent's own tool calls never reach Octant: each child run
   * then names the agent it ran as and says Octant could not see its calls,
   * and one run as any agent but `readOnlyAgents` marks the thread as having
   * read outside content, since that agent may have done so unseen.
   */
  readonly unseenChildCalls?: { readonly readOnlyAgents: ReadonlyArray<string> };
  /**
   * The agent sends updates the strict mapper would fail a turn on, as other
   * ACP clients of it accept: updates after the prompt answered (usage,
   * background replies), a subagent's updates under its own session id, a
   * tool update for a call never started or already finished. They are
   * ignored or read as the start they imply, a call left running is done
   * when its turn is, an update reaching a process parked between turns
   * leaves it warm, and a permission request with neither allow nor reject
   * options is asked as a question. An allow option is never a question's
   * answer: `allow_always` beside a reject, with no `allow_once`, is an
   * approval that chooses allow-always only where approvals hold for the
   * session and otherwise rejects.
   */
  readonly toleratesStrayUpdates?: true;
  /**
   * The agent takes a second `session/prompt` while one is open and folds it
   * into the running turn instead of starting another, so the connection
   * offers `steer`. Without it a prompt sent mid-turn is refused.
   */
  readonly steersMidTurn?: true;
  /** What a turn the agent ends with `refusal` says. */
  readonly refusalMessage?: string;
  /** What a `refusal` says once the provider's own quota reading confirms a spent quota. */
  readonly usageLimitMessage?: string;
  /**
   * A prompt that opens with `/` is the agent's own command, which it runs
   * only from the start of the prompt: the command goes first and Octant's
   * context in the following text block.
   */
  readonly commandLeadsPrompt?: true;
  /**
   * Octant does not offer the agent its `fs/write_text_file`: offered it, the
   * agent rewrites whole files through it instead of making its own edits,
   * which its own edit approvals already ask for.
   */
  readonly withholdsClientWrites?: true;
  /**
   * How to read a `session/prompt` reply whose usage leaves out ACP's
   * required `totalTokens`, as reviewed on the agent (`acpTurnUsage`).
   */
  readonly turnUsageWithoutTotal?: AcpTurnUsageWithoutTotal;
  /**
   * A thread may start from one of the agent's own sessions, which it lists
   * through `session/list` when its `initialize` advertises it.
   */
  readonly importsSessions?: true;
  /**
   * The agent answers a mode it does not offer with success and keeps its
   * previous mode, so a renamed or dropped mode would leave a turn running
   * under whatever mode the session already had. Octant then refuses a mode
   * the session's `mode` option does not list before selecting it.
   */
  readonly acceptsUnknownModeIds?: true;
  /**
   * Product modes and execution policies this agent refuses before a session
   * process starts, with the sentence the refusal shows. An agent that always
   * advertises runtime tools cannot be offered a read-only mode: fx reports
   * `ask` and `code`, and Octant never maps an approval-gated turn onto the
   * auto-reviewing `code` mode.
   */
  readonly refuses?: (mode: AcpSessionMode, policy: ProviderExecutionPolicy) => string | undefined;
  /**
   * The agent runs its shell in-process and sends no `session/request_permission`
   * or `terminal/*` request first, so no command reaches Octant to ask about.
   * Guarded and Reviewed then cannot hold in Work or Code and are refused as
   * `unsupported`; Full access runs, and Chat and Plan have no shell.
   */
  readonly shellWithoutRequest?: true;
  /**
   * The sentence a Project root earns a refusal with, before a session process
   * starts, when it holds files the agent loads by itself and that start tools
   * (MCP servers, hooks, extensions). Used where the entry cannot be denied
   * because the agent fails to start without being able to read it. A session
   * whose setup carries the Project's code (`projectCode`, a Project trusted
   * for the agent, outside Plan) is not refused, nor is any session outside
   * Strict that carries the person's setup (`acpLoadsAllOwnSetup`): the files
   * then load as the agent loads them on its own.
   */
  readonly refusesProject?: (root: string) => string | undefined;
  /**
   * `follow-session`: the model is set the way the session reported its
   * models, a `model` config option or else `session/set_model`, for an added
   * agent whose spelling no probe pinned.
   */
  readonly modelSelection?: "follow-session";
  /** Overrides the default `session/set_config_option` call for setting the model. */
  readonly setModelCall?: (
    sessionId: string,
    modelId: string,
    version?: string,
  ) => { readonly method: string; readonly params: Readonly<Record<string, unknown>> } | undefined;
  /** Overrides the default `session/set_config_option` call for setting the session mode. */
  readonly setModeCall?: (
    sessionId: string,
    mode: string,
  ) => { readonly method: string; readonly params: Readonly<Record<string, unknown>> };
  /** Chat sessions run in the managed home unless the agent needs a real Project root. */
  readonly folderlessSessionRoot: "managed-home" | "project-root";
  readonly userQuestions: "supported" | "unsupported";
  /** Native releases accepted by signed-in session-form verification. */
  readonly elicitationVersions?: ReadonlyArray<string>;
  /** ACP method used to reattach to a prior session. */
  readonly resumeMethod: "session/load" | "session/resume";
  /** Whether `session/close` is issued when a session ends. */
  readonly closesSessions: boolean;
  /** Whether the probe calls `authenticate` before opening a scratch session. */
  readonly authenticateOnProbe: boolean;
  /**
   * A prompt starting with `/` runs only a command the agent listed (its
   * session's `available_commands_update`, or the readiness check's until the
   * session lists any), whatever the release lists (maintainer decisions,
   * 2026-11-14 and 2026-11-21); an unlisted one is refused before it reaches
   * the agent. The level's tool rules decide what a command does.
   */
  readonly listedCommandsOnly?: true;
  /**
   * The ACP `authenticate` method each posture Octant passes itself selects,
   * called after `initialize` on every launch: the agent's `initialize` must
   * list it, or the launch is refused as not signed in. A posture with no
   * entry calls nothing and leaves the agent's own cached login in charge.
   */
  readonly signInMethods?: Partial<Readonly<Record<AcpAgentAuthentication, string>>>;
  /**
   * Named hosts the launch may reach beyond the profile's listed endpoints,
   * derived from the instance's own launch input. Never patterns or
   * wildcards: the runtime's network allowlist merges them like every listed
   * endpoint (the host and its subdomains), so a host no instance configured
   * is never reachable.
   */
  readonly runtimeHosts?: (launch: {
    readonly googleCloud?: AcpAgentGoogleCloud;
  }) => ReadonlyArray<string>;
  /** Provider-owned CLI login, with delegated browser auth reserved for legacy profiles. */
  readonly authentication:
    | { readonly kind: "provider-owned" }
    | { readonly kind: "delegated-browser"; readonly apiKeyVariable: string };
  readonly unauthenticatedMessage: string;
  readonly process: AcpProcessProfile;
}

/**
 * What a feature reviewed on named releases (`usageVersions`,
 * `compactionVersions` and the like) may do on the release that runs, at
 * every level alike (maintainer decision, 2026-11-21). `reviewed`: the
 * release is one of them. `unverified`: a release at or above the earliest
 * of them keeps the feature, and the runtime card says so. `absent`: an
 * older or unreadable release never inherits newer evidence. A release known
 * to break is refused at launch (`brokenVersions`), not here.
 */
export type AcpReleaseClaim = "reviewed" | "unverified" | "absent";

export function acpReleaseClaim(
  reviewed: ReadonlyArray<string> | undefined,
  version: string | undefined,
): AcpReleaseClaim {
  if (reviewed === undefined || reviewed.length === 0 || version === undefined) return "absent";
  if (reviewed.includes(version)) return "reviewed";
  return reviewed.some((release) => releaseAtLeast(version, release)) ? "unverified" : "absent";
}

/** Whether `candidate` is the same major.minor.patch release as `floor` or a later one. */
export function releaseAtLeast(candidate: string, floor: string): boolean {
  const parse = (text: string) => /^(\d+)\.(\d+)\.(\d+)$/.exec(text)?.slice(1, 4).map(Number);
  const left = parse(candidate);
  const right = parse(floor);
  if (left === undefined || right === undefined) return false;
  for (let index = 0; index < 3; index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
}

/**
 * The guards that exist only to keep the piped ACP JSON-RPC stream clean, left
 * out of a person's interactive provider terminal, which is a TTY. `NO_COLOR`
 * is the only one: every other guard a profile sets closes a vendor channel,
 * a self-update, or a source of configuration and holds there too; no profile
 * sets `TERM`, `CI` or another TTY guard; and the terminal sets its own `TERM`.
 */
export const PROTOCOL_STREAM_GUARDS: ReadonlyArray<string> = ["NO_COLOR"];

export const HOST_PASSTHROUGH_VARIABLES: ReadonlyArray<string> = [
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
  "TMP",
  "TMPDIR",
  "TZ",
  "USER",
];

function opencodeConfiguration(executionPolicy: ProviderExecutionPolicy) {
  const sideEffects = executionPolicy === "full-access" ? "allow" : "ask";
  return {
    permissions: [
      { action: "read", resource: "*", effect: "allow" },
      { action: "edit", resource: "*", effect: sideEffects },
      { action: "shell", resource: "*", effect: sideEffects },
      // Outside folders ask below Full access and are allowed at it; Plan,
      // which cannot approve anything, refuses them (maintainer decision,
      // 2026-11-14).
      {
        action: "external_directory",
        resource: "*",
        effect:
          executionPolicy === "full-access" ? "allow" : executionPolicy === "plan" ? "deny" : "ask",
      },
      { action: "skill", resource: "*", effect: "deny" },
      { action: "question", resource: "*", effect: "deny" },
    ],
  } as const;
}

/**
 * Whether an ACP agent's own subagents run in a launch: wherever the person's
 * setup carries them, in Work and Code outside Plan, at every level there
 * (maintainer decision, 2026-11-14). Plan stays read-only and Chat keeps no
 * folder or shell, so neither runs them.
 */
export function acpSubagentsRun(
  mode: AcpSessionMode | undefined,
  executionPolicy: ProviderExecutionPolicy,
  setup: ProviderNativeSetup | undefined,
): boolean {
  return (
    setup?.subagents === true &&
    executionPolicy !== "plan" &&
    (mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout)
  );
}

/**
 * Whether a launch loads all of the agent's own setup, holding back none of
 * the profile's denied Project and home entries and refusing no Project at
 * start: outside Strict, wherever the session carries the person's setup, in
 * every mode, as the agent loads it on its own (maintainer decision,
 * 2026-11-21). Plan stays read-only through its OS wall, not through these
 * entries. Strict keeps the hold-backs until the person allows the Project's
 * code, and a person who turned the setup off for the account or thread
 * (no setup on the session) keeps them too.
 */
export function acpLoadsAllOwnSetup(input: {
  readonly strict: boolean | undefined;
  readonly setup: ProviderNativeSetup | undefined;
}): boolean {
  return input.strict === false && input.setup !== undefined;
}

/**
 * The default own setup of an ACP agent: what the launch holds back of a
 * Project, its `forbiddenRootEntries`, becomes readable once the Project is
 * trusted for the agent, which `projectCode` carries only in Work and Code
 * outside Plan (maintainer decision, 2026-11-14). The agent's own folder
 * trust, where it keeps one, still decides on top. A Project's instruction
 * text is never among the entries held back: every runtime reads it in every
 * mode (maintainer decision, 2026-11-18).
 */
function releasesTrustedProject(
  rootEntries: ReadonlyArray<string>,
  options: {
    readonly guards?: (setup: ProviderNativeSetup) => ReadonlyArray<string>;
    readonly hostEntries?: (setup: ProviderNativeSetup) => ReadonlyArray<string>;
    /** The guard that keeps the agent's own subagents off. */
    readonly subagentGuard?: string;
  } = {},
): NonNullable<AcpProcessProfile["nativeSetup"]> {
  return (setup, launch) => ({
    releasedGuards: [
      ...(options.guards?.(setup) ?? []),
      ...(options.subagentGuard !== undefined &&
      acpSubagentsRun(launch.mode, launch.executionPolicy, setup)
        ? [options.subagentGuard]
        : []),
    ],
    releasedRootEntries: setup.projectCode ? rootEntries : [],
    releasedHostEntries: options.hostEntries?.(setup) ?? [],
  });
}

/**
 * What an ACP agent reports it loads through its own setup: a trusted
 * Project's code, and whichever features its launch otherwise holds back.
 * `subagents` is reported where Octant holds a switch for them (Grok Build's
 * guard, Devin's managed configuration); the web tools are those the agent
 * never had switched off. What an agent reads from its own profile folder
 * by itself (Goose's, Gemini CLI's, GitHub Copilot's, Cline's, Qwen Code's,
 * GLM Agent's and Grok Build's own configuration) is loaded as before and is
 * not counted here, because the switch cannot hold it back.
 */
function acpOwnSetupSupport(
  supported: ReadonlyArray<"subagents" | "skills" | "toolServers" | "hooks">,
): NonNullable<ProviderCapabilities["nativeSetup"]> {
  const support = (feature: "subagents" | "skills" | "toolServers" | "hooks") =>
    supported.includes(feature) ? ("supported" as const) : ("unsupported" as const);
  return {
    subagents: support("subagents"),
    webTools: "unsupported",
    skills: support("skills"),
    toolServers: support("toolServers"),
    hooks: support("hooks"),
    projectCode: "supported",
  };
}

const opencodeGlobalConfigPaths = [
  join(homedir(), ".config/opencode/opencode.jsonc"),
  join(homedir(), ".config/opencode/opencode.json"),
] as const;

function opencodeGlobalConfigPath(): string {
  return opencodeGlobalConfigPaths.find((path) => existsSync(path)) ?? opencodeGlobalConfigPaths[0];
}

const opencodeProfile: AcpProviderProfile = {
  kind: "opencode",
  displayName: "OpenCode 2",
  reasoningOptionId: "effort",
  sessionMode: (_mode, policy) => (policy === "plan" ? "plan" : "build"),
  folderlessSessionRoot: "project-root",
  userQuestions: "unsupported",
  resumeMethod: "session/resume",
  closesSessions: true,
  authenticateOnProbe: false,
  authentication: { kind: "provider-owned" },
  unauthenticatedMessage: "OpenCode 2 is not authenticated. Run opencode auth login, then retry.",
  process: {
    agentName: "OpenCode",
    // 2.0.x declares both `opencode` and `opencode2` in its package and prints
    // the bare name where older builds printed `opencode2`; the ACP handshake
    // still identifies the agent, and that is what decides compatibility.
    versionPattern:
      /^opencode2? v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?\r?\n?$/,
    minimumVersion: [0, 0, 0],
    passthroughVariables: HOST_PASSTHROUGH_VARIABLES,
    requiresChildServer: true,
    hostReadPaths: opencodeGlobalConfigPaths,
    selfUpdateGuards: ["OPENCODE_DISABLE_AUTOUPDATE"],
    guards: {
      NO_COLOR: "1",
      OPENCODE_DISABLE_AUTOUPDATE: "1",
      OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: "1",
      // OPENCODE_PURE does not cover the Project: `opencode acp` 2.0.27 still
      // started an `mcp` server from <project>/opencode.json and imported a
      // plugin from <project>/.opencode/plugin. With this switch it did
      // neither, and the session's own MCP servers still connected.
      OPENCODE_DISABLE_PROJECT_CONFIG: "1",
      OPENCODE_DISABLE_TERMINAL_TITLE: "1",
      OPENCODE_PURE: "1",
    },
    environment: ({ executionPolicy, managedHome }) => ({
      OPENCODE_CONFIG_CONTENT: JSON.stringify(opencodeConfiguration(executionPolicy)),
      OPENCODE_CONFIG: opencodeGlobalConfigPath(),
      OPENCODE_CONFIG_DIR: join(managedHome, "config"),
      XDG_CACHE_HOME: join(managedHome, "cache"),
      XDG_CONFIG_HOME: join(managedHome, "config"),
      XDG_STATE_HOME: join(managedHome, "state"),
      TMPDIR: join(managedHome, "tmp"),
    }),
    args: () => ["acp"],
    managedFiles: () => [],
    hostAuthentication: {
      kind: "directory",
      defaultPath: join(homedir(), ".local/share/opencode"),
      loginHint: "Run opencode auth login, then retry.",
      environment: (path) => ({ OPENCODE_DATA_DIR: path }),
    },
    confinement: { kind: "deny-default-seatbelt" },
  },
};

function kiloConfiguration(executionPolicy: ProviderExecutionPolicy) {
  const permission =
    executionPolicy === "full-access" ? "allow" : executionPolicy === "plan" ? "deny" : "ask";
  return {
    permission,
    plugin: [],
    mcp: {},
    instructions: [],
    agent: {
      octant: {
        description: "Octant managed session",
        mode: "primary",
        permission,
      },
    },
  } as const;
}

const kiloProfile: AcpProviderProfile = {
  kind: "kilo",
  displayName: "Kilo",
  reasoningOptionId: "effort",
  sessionMode: () => "octant",
  folderlessSessionRoot: "managed-home",
  userQuestions: "supported",
  resumeMethod: "session/load",
  closesSessions: true,
  authenticateOnProbe: false,
  authentication: { kind: "provider-owned" },
  unauthenticatedMessage: "Kilo is not authenticated. Run kilo auth login, then retry.",
  nativeSetupSupport: acpOwnSetupSupport(["skills"]),
  process: {
    agentName: "Kilo",
    versionPattern:
      /^(?:kilo )?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:[-+][0-9A-Za-z.-]+)?\r?\n?$/,
    minimumVersion: [1, 0, 0],
    passthroughVariables: HOST_PASSTHROUGH_VARIABLES,
    channelGuards: ["KILO_TELEMETRY_LEVEL"],
    selfUpdateGuards: ["KILO_DISABLE_AUTOUPDATE"],
    guards: {
      KILO_DISABLE_AUTOUPDATE: "1",
      KILO_DISABLE_AUTOCOMPACT: "1",
      KILO_DISABLE_CHANNEL_DB: "1",
      KILO_DISABLE_CODEBASE_INDEXING: "1",
      KILO_DISABLE_DEFAULT_PLUGINS: "1",
      KILO_DISABLE_EMBEDDED_WEB_UI: "1",
      KILO_DISABLE_EXTERNAL_SKILLS: "1",
      KILO_DISABLE_LSP_DOWNLOAD: "1",
      KILO_DISABLE_PRESENCE: "1",
      KILO_DISABLE_PROJECT_CONFIG: "1",
      KILO_DISABLE_SESSION_INGEST: "1",
      KILO_DISABLE_SHARE: "1",
      KILO_PURE: "1",
      KILO_TELEMETRY_LEVEL: "off",
      NO_COLOR: "1",
    },
    environment: ({ managedHome, executionPolicy }) => ({
      KILO_CONFIG_DIR: join(managedHome, "config"),
      KILO_CONFIG_CONTENT: JSON.stringify(kiloConfiguration(executionPolicy)),
    }),
    args: ({ root }) => ["acp", "--cwd", root],
    managedFiles: ({ managedHome, executionPolicy }) => [
      {
        path: join(managedHome, "config", "kilo.json"),
        content: `${JSON.stringify(kiloConfiguration(executionPolicy), null, 2)}\n`,
      },
    ],
    hostAuthentication: {
      kind: "directory",
      defaultPath: join(homedir(), ".local/share/kilo"),
      loginHint: "Run kilo auth login, then retry.",
      environment: (path) => ({ KILO_CONFIG_DIR: path }),
    },
    // KILO_DISABLE_PROJECT_CONFIG does not reach Kilo's import of its older
    // MCP files: its source on `main` reads <project>/.kilocode/mcp.json and
    // .kilo/mcp.json on every start and skips one it cannot read.
    forbiddenRootEntries: [".kilo/mcp.json", ".kilocode/mcp.json"],
    // The person's own skills, and a trusted Project's MCP files. The managed
    // configuration above stays: it carries the level's permission and the
    // agent Octant selects, which the person's own Kilo configuration would
    // replace, and Kilo's other Project configuration stays off because no
    // Kilo release was read for the files it would load.
    nativeSetup: releasesTrustedProject([".kilo/mcp.json", ".kilocode/mcp.json"], {
      guards: (setup) => (setup.skills ? ["KILO_DISABLE_EXTERNAL_SKILLS"] : []),
    }),
    confinement: { kind: "deny-default-seatbelt" },
  },
};

const DEVIN_CONFIGURATION = {
  permissions: { allow: [], deny: [], ask: [] },
  mcpServers: {},
  hooks: {},
  read_config_from: {
    cursor: false,
    windsurf: false,
    claude: false,
    opencode: false,
    zed: false,
    // `copilot` is the source behind <project>/.github/skills. With it unset,
    // `devin skills list` on 3000.10.27 and 3000.11.3 listed a package there.
    copilot: false,
    agents_standard: false,
  },
  plugin_dirs: [],
  // Devin enables native subagents by default. A launch without the
  // person's subagents keeps its run_subagent and read_subagent tools absent;
  // one with them sets this true (`managedFiles` below).
  subagents_enabled: false,
  auto_update: false,
  notify: "never",
  attribution: false,
} as const;

function devinConfigurationWithoutUpdateGuard() {
  const { auto_update: _guard, ...configuration } = DEVIN_CONFIGURATION;
  return configuration;
}

function devinConfigPath(managedHome: string): string {
  return join(managedHome, ".config/devin/config.json");
}
function devinMcpConfigPath(managedHome: string): string {
  return join(managedHome, ".config/devin/mcp_config.json");
}

const DEVIN_PROJECT_ENTRIES: ReadonlyArray<string> = [
  ".agents/skills",
  ".cognition/skills",
  ".devin/config.json",
  ".devin/config.local.json",
  ".devin/hooks.json",
  ".devin/hooks.v1.json",
  ".devin/mcp_config.json",
  ".devin/mcp_config.local.json",
  ".devin/skills",
];

const devinProfile: AcpProviderProfile = {
  kind: "devin",
  displayName: "Devin",
  discoverModelOptions: true,
  modelConfiguration: (model) => {
    if (!model.value.startsWith("fusion-")) return undefined;
    const labels = /^Fusion \((.+) \+ (.+)\)$/.exec(model.name);
    const lead = labels?.[1]?.replace(
      / (?:Low|Medium|High|XHigh|Max)(?: Thinking)?(?: Fast)?$/,
      "",
    );
    const sidekick = labels?.[2];
    if (lead === undefined || sidekick === undefined) return undefined;
    return {
      family: "Fusion",
      choices: [
        { id: "lead", displayName: "Lead", value: lead },
        { id: "sidekick", displayName: "Sidekick", value: sidekick },
      ],
    };
  },
  reasoningOptionId: "thinking",
  sessionMode: (mode, policy) => {
    if (mode === THREAD_ROUTE.text) return "ask";
    if (policy === "plan") return "plan";
    if (policy === "full-access") return "bypass";
    return "ask";
  },
  folderlessSessionRoot: "managed-home",
  userQuestions: "supported",
  resumeMethod: "session/load",
  // Devin 3000.10.27 accepts session/new but refuses the optional
  // session/close RPC. Process-scope cleanup still tears down the scratch
  // session without making an otherwise healthy probe fail.
  closesSessions: false,
  authenticateOnProbe: false,
  authentication: { kind: "provider-owned" },
  unauthenticatedMessage:
    "Devin is not authenticated. Run the provider-owned Devin login, then retry.",
  nativeSetupSupport: acpOwnSetupSupport(["subagents"]),
  process: {
    agentName: "affogato",
    versionPattern: /^devin (0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*) \([0-9a-f]+\)\r?\n?$/,
    minimumVersion: [3000, 1, 27],
    passthroughVariables: HOST_PASSTHROUGH_VARIABLES,
    guards: { DEVIN_PERMISSION_MODE: "auto", NO_COLOR: "1" },
    // Devin keeps its session history under `$XDG_DATA_HOME/devin/cli`, by
    // default `~/.local/share/devin/cli/sessions.db` (its `acp --help` and
    // the installed data folder, 3000.14.30821), so it follows `HOME`. Its
    // changelog adds `DEVIN_SESSIONS_DIR`, which "moves the session history
    // database to another directory", in 3000.11.92, later than this
    // profile's minimum release, and no vendor page says how the folder is
    // laid out under it, so nothing confirmed pins the store yet.
    sessionsFollowHome: true,
    environment: ({ managedHome }) => ({ HOME: managedHome }),
    // Devin 3000.4.x removed the standalone --agent-config flag. Passing it
    // makes the CLI exit with usage status before writing an ACP response.
    args: ({ managedHome }) => [
      "--config",
      devinConfigPath(managedHome),
      "--respect-workspace-trust",
      "true",
      "--permission-mode",
      "auto",
      "acp",
    ],
    // Its own subagents follow the person's setup in Work and Code outside
    // Plan (`acpSubagentsRun`); everywhere else the managed configuration
    // keeps `subagents_enabled` false.
    // `auto_update: false` is Devin's self-update guard. A launch that lets
    // providers update themselves leaves the key out, so Devin's own default
    // decides, as the other agents' guards are left out.
    managedFiles: ({ managedHome, ownSubagents, selfUpdate }) => [
      {
        path: devinConfigPath(managedHome),
        content: `${JSON.stringify(
          {
            ...(selfUpdate === true ? devinConfigurationWithoutUpdateGuard() : DEVIN_CONFIGURATION),
            subagents_enabled: ownSubagents === true,
          },
          null,
          2,
        )}\n`,
      },
      {
        // Devin 3000.3 moved MCP configuration out of config.json. Keep the
        // dedicated managed file empty alongside the ACP session's empty
        // client-provided server list.
        path: devinMcpConfigPath(managedHome),
        content: "{}\n",
      },
    ],
    hostAuthentication: {
      kind: "credential-file",
      defaultPath: join(homedir(), ".local/share/devin/credentials.toml"),
      managedRelativePath: ".local/share/devin/credentials.toml",
    },
    // Devin loads these Project skill folders by itself, and no
    // `read_config_from` source turns them off: `devin skills list` on
    // 3000.10.27 and 3000.11.3 listed packages from all three with every
    // source false, and none with the folders unreadable.
    // The `.devin` files are its Project config. With the managed config
    // above, `devin acp` 3000.11.3 started the MCP servers in config.json and
    // both mcp_config files and ran the hooks in config.json and hooks.json;
    // the empty `mcpServers` and `hooks` here do not override them and no
    // workspace-trust setting stops them. With these files unreadable the
    // session opened, started none of them, and still reached its own MCP
    // servers.
    forbiddenRootEntries: DEVIN_PROJECT_ENTRIES,
    // A trusted Project's skills and `.devin` files, under Devin's own
    // workspace trust (`--respect-workspace-trust`). The managed configuration
    // stays, so its own subagents stay off and the person's home configuration
    // is not read.
    nativeSetup: releasesTrustedProject(DEVIN_PROJECT_ENTRIES),
    confinement: { kind: "deny-default-seatbelt" },
  },
};

const vibeProfile: AcpProviderProfile = {
  kind: "mistral-vibe",
  usageVersions: ["3.0.3"],
  retainedSessionVersions: ["2.25.0"],
  forkVersions: ["3.2.0"],
  modelSwitchVersions: ["3.2.0"],
  compactionVersions: ["3.2.0"],
  fileReviewVersions: ["3.2.0"],
  // This release handles HTTP MCP but omits it from initialize. Native evidence
  // covers tool calls across warm turns and a cold native-session resume.
  unadvertisedHttpMcpVersions: ["2.25.0"],
  displayName: "Mistral Vibe",
  reasoningOptionId: "thinking",
  // Vibe's ACP mode ids are its agent profile names, and those names moved:
  // `chat` was removed in 2.23.3 and `default` became `ask` in 2.24.1, so the
  // names below and the version floor have to agree. `accept-edits` approves
  // Vibe's own file writes and edits and asks for everything else, which is
  // Octant's Accept edits level, so a folder or checkout thread at that level runs
  // in it inside the Accept edits wall, which holds writes to the Project
  // (maintainer decision, 2026-11-14). `auto-approve` is Vibe's own answer to
  // its prompts, so a checkout thread at Reviewed that chose it runs in that mode
  // inside the same confined launch as Guarded; the host withdraws it on a
  // thread marked by outside content.
  sessionMode: (mode, policy, autoReview) => {
    if (mode === THREAD_ROUTE.text) return "ask";
    if (policy === "plan") return "plan";
    if (policy === "full-access") return "auto-approve";
    if (autoReview === true && mode === THREAD_ROUTE.checkout) return "auto-approve";
    if (policy === "auto-accept-edits") return "accept-edits";
    return "ask";
  },
  ownReviewer: true,
  // Read from the 3.0.3 source: a subagent call carries its child's session
  // id here once the child exists.
  childRunMetaKey: "child_session_id",
  // A subagent's request names only an entry Octant never saw; see
  // `VIBE_ENABLE_SUBAGENTS`.
  unnamedPermissionDescription:
    "An agent Mistral Vibe started asks to run a tool. Vibe doesn't say which.",
  // A subagent's own calls stay in its own history; `explore` is Vibe's
  // built-in that reads the Project only (grep, read_file, skill in 3.0.3).
  unseenChildCalls: { readOnlyAgents: ["explore"] },
  nativeSetupSupport: {
    // In Work and Code outside Plan; see `VIBE_ENABLE_SUBAGENTS`.
    subagents: "supported",
    // Its own web search and fetch are off unless the setup has them on;
    // each fetch marks the thread.
    webTools: "supported",
    skills: "supported",
    toolServers: "supported",
    hooks: "supported",
    projectCode: "supported",
  },
  folderlessSessionRoot: "managed-home",
  userQuestions: "unsupported",
  // Vibe 3.0.3 asks its questions as an ACP form elicitation, which the
  // shared questionnaire carries (maintainer decision, 2026-11-14). The
  // `session/request_permission` question shape above stays unsupported:
  // this release never sends it.
  elicitationVersions: ["3.0.3"],
  resumeMethod: "session/load",
  closesSessions: true,
  authenticateOnProbe: false,
  authentication: { kind: "provider-owned" },
  unauthenticatedMessage:
    "Mistral Vibe is not authenticated. Octant cannot read the key Vibe keeps in the macOS Keychain; switch this provider to API key authentication in Settings › Providers & Models and enter a Mistral API key.",
  process: {
    agentName: "@mistralai/mistral-vibe",
    versionPattern:
      /^vibe-acp (0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?\r?\n?$/,
    minimumVersion: [2, 24, 1],
    passthroughVariables: HOST_PASSTHROUGH_VARIABLES,
    channelGuards: ["VIBE_ENABLE_TELEMETRY"],
    selfUpdateGuards: ["VIBE_ENABLE_UPDATE_CHECKS"],
    guards: {
      VIBE_ENABLE_TELEMETRY: "false",
      VIBE_ENABLE_UPDATE_CHECKS: "false",
      VIBE_ENABLE_NOTIFICATIONS: "false",
      VIBE_ENABLE_CONNECTORS: "false",
      VIBE_ENABLE_EXPERIMENTAL_HOOKS: "false",
      VIBE_EXPERIMENTAL_ENABLE_REGISTRY_SKILLS: "false",
      VIBE_VIBE_CODE_ENABLED: "false",
      VIBE_VOICE_MODE_ENABLED: "false",
      VIBE_NARRATOR_ENABLED: "false",
      VIBE_MCP_SERVERS: "[]",
      VIBE_TOOL_PATHS: "[]",
      VIBE_AGENT_PATHS: "[]",
      VIBE_SKILL_PATHS: "[]",
      VIBE_INSTALLED_AGENTS: "[]",
      // Vibe 3.0.3 offers its own subagents by default (`enable_subagents`).
      // A subagent's permission request reaches `session/request_permission`
      // on the parent's session naming only the subagent's own history entry,
      // which the parent's updates never announced, so Octant cannot show
      // what it asks or hold it to a tool kind's rule. Read again from the
      // 3.0.3 source on 2026-11-14: `_answer_callback` sends only
      // `ToolCallUpdate(tool_call_id=related_entry_id)`, with no title, kind,
      // or input, and the child's entries never reach the parent's updates,
      // so there is nothing to name or route through the parent's approval
      // path. The maintainer accepted that (2026-11-14): subagents follow the
      // person's setup in Work and Code outside Plan, and such a request is
      // shown with `unnamedPermissionDescription`, saying plainly that Vibe
      // names no tool, with Allow and Deny under the thread's level. A
      // release without the setting ignores the variable.
      VIBE_ENABLE_SUBAGENTS: "false",
      // Vibe's Keychain lookup spawns /usr/bin/security, but the confined
      // launch forbids exec; disable it so Vibe reports a missing key instead
      // of dying during model discovery with an unclassified PermissionError.
      // API-key authentication brokers MISTRAL_API_KEY into the environment,
      // which Vibe reads before attempting its keyring.
      VIBE_TEST_DISABLE_KEYRING: "1",
      // An allowlist, not `disabled_agents: ["*"]`: Vibe resolves `default_agent`
      // against the disable list before a session exists, so disabling every
      // agent makes `session/new` fail outright (-31002). `enabled_agents` takes
      // precedence over `disabled_agents` and still excludes every discovered
      // third-party agent, and pinning the default to the approval-gated agent
      // keeps a session from opening on an edit-approving one; `accept-edits`
      // is listed only so an Accept edits thread can select it.
      VIBE_ENABLED_AGENTS: '["ask","plan","accept-edits","auto-approve"]',
      VIBE_DEFAULT_AGENT: "ask",
      // Skills have no `default_skill` to resolve, so the deny-all form is safe here.
      VIBE_DISABLED_SKILLS: '["*"]',
      // Vibe's own web search and fetch stay off unless the setup has web
      // tools on, so turning "Run as itself" off really removes them rather
      // than leaving Vibe's defaults in place. Read from the 3.0.3 source: the
      // tools are named `web_search` and `web_fetch`, `disabled_tools` is
      // applied after `enabled_tools`, and the environment layer's list is
      // added to the person's own rather than replacing it.
      VIBE_DISABLED_TOOLS: '["web_search","web_fetch"]',
    },
    environment: ({ managedHome, apiKey }) => ({
      HOME: managedHome,
      VIBE_HOME: managedHome,
      ...(apiKey === undefined ? {} : { MISTRAL_API_KEY: apiKey }),
    }),
    args: () => [],
    managedFiles: () => [],
    hostAuthentication: {
      kind: "directory",
      defaultPath: join(homedir(), ".vibe"),
      loginHint:
        "Mistral Vibe is not authenticated. Octant cannot read the key Vibe keeps in the macOS Keychain; switch this provider to API key authentication in Settings › Providers & Models and enter a Mistral API key.",
      environment: (path) => ({ VIBE_HOME: path }),
    },
    // In a folder the person trusted in Vibe's own profile, `vibe-acp` 2.26.0
    // started an MCP server from <project>/.vibe/config.toml and imported a
    // Python tool from .vibe/tools despite VIBE_MCP_SERVERS and
    // VIBE_TOOL_PATHS above. The trust list cannot be hidden instead: Vibe
    // rewrites it when it cannot read it and exits when that fails. With
    // these entries unreadable the session opened, loaded none of them, and
    // still reached its own MCP servers.
    forbiddenRootEntries: [
      ".vibe/agents",
      ".vibe/config.toml",
      ".vibe/hooks.toml",
      ".vibe/plugins",
      ".vibe/tools",
    ],
    // The person's own Vibe setup, for a session that carries it. Project
    // context is the Project's instruction text, which every runtime reads in
    // every mode, so no guard holds it back. A trusted Project's `.vibe` entries become
    // readable again, and Vibe's own folder-trust list still decides whether
    // it loads them. Telemetry, update checks, notifications, the voice and
    // narrator features, and the keyring stay as above. Skills include the
    // registry skills the person's own configuration opts into. Its own
    // subagents follow the person's setup in Work and Code outside Plan, and
    // with them the person's custom and installed agents and their own agent
    // lists, since a subagent runs as one of those agents. A person whose own
    // lists leave out a mode Octant selects gets a refused start, not another
    // mode. In Plan and Chat the agent allowlist above holds, so a session
    // opens and switches only on the modes Octant selects (maintainer
    // decisions, 2026-11-14).
    nativeSetup: (setup, launch) => {
      const workOrCode =
        launch.mode === THREAD_ROUTE.folder || launch.mode === THREAD_ROUTE.checkout;
      // The person's own agents come with the subagents: a custom agent may
      // approve its own tools, as it does in Vibe itself (maintainer decision,
      // 2026-11-14), and each child run says so. Plan and Chat get none.
      const subagents = setup.subagents && launch.executionPolicy !== "plan" && workOrCode;
      return {
        releasedGuards: [
          ...(setup.skills
            ? [
                "VIBE_SKILL_PATHS",
                "VIBE_DISABLED_SKILLS",
                "VIBE_EXPERIMENTAL_ENABLE_REGISTRY_SKILLS",
              ]
            : []),
          ...(setup.toolServers ? ["VIBE_MCP_SERVERS", "VIBE_ENABLE_CONNECTORS"] : []),
          ...(setup.hooks ? ["VIBE_ENABLE_EXPERIMENTAL_HOOKS"] : []),
          ...(setup.projectCode ? ["VIBE_TOOL_PATHS"] : []),
          ...(setup.webTools ? ["VIBE_DISABLED_TOOLS"] : []),
          ...(subagents
            ? [
                "VIBE_ENABLE_SUBAGENTS",
                "VIBE_AGENT_PATHS",
                "VIBE_INSTALLED_AGENTS",
                "VIBE_ENABLED_AGENTS",
              ]
            : []),
        ],
        releasedRootEntries: setup.projectCode
          ? [
              ".vibe/agents",
              ".vibe/config.toml",
              ".vibe/hooks.toml",
              ".vibe/plugins",
              ".vibe/tools",
            ]
          : [],
      };
    },
    confinement: { kind: "deny-default-seatbelt" },
  },
};

/**
 * Allowlisted `GROK_CONFIG` overlay. `grok inspect --json` accepts a
 * `features` section and ignores `cli` / `session` overlays. Auto-update is
 * suppressed with `GROK_DISABLE_AUTOUPDATER`, experiments with
 * `GROK_DISABLE_EXPERIMENTS`, remote campaign patches with `GROK_CAMPAIGNS`,
 * shared leader daemons with `GROK_SHARED_DAEMON`, and background catalog
 * polling with `GROK_MODEL_LIST_REFRESH`. `remote_fetch` stays false on legacy
 * 1.x releases, and is left enabled on Grok Build 2.0+ because 2.0 skips
 * fetching its hosted model catalog (leaving a single fallback model with no
 * reasoning or context metadata) when `remote_fetch` is false.
 *
 * The overlay outranks the person's `config.toml` (Grok's bundled
 * configuration guide, 1.0.92: environment variables, then the overlay, then
 * `config.toml`). With `telemetry` and `feedback` forced off here, a launch
 * that left the four telemetry variables out still ran with both off whatever
 * the person's own Grok settings said, so the person's telemetry switch
 * opened nothing. A launch that opens the telemetry channel therefore leaves
 * both keys out of the overlay as well, and the person's own settings decide.
 */
function grokFeatureOverlay(ownChannels: ProviderOwnChannels | undefined, version?: string) {
  const suppressRemoteFetch =
    version !== undefined && !releaseAtLeast(version, GROK_UNIFIED_RELEASE);
  return {
    features: {
      ...(ownChannels?.telemetry === true ? {} : { telemetry: false, feedback: false }),
      codebase_indexing: false,
      ...(suppressRemoteFetch ? { remote_fetch: false } : {}),
    },
  } as const;
}

/**
 * Grok Build publishes each model's reasoning levels in the session metadata
 * and takes the chosen one back as _meta.reasoningEffort when a session is
 * created or loaded. Measured on grok 1.0.5 and 1.0.30: session/new reports no
 * configOptions, the reply's model state confirms the level, session/set_mode
 * leaves it alone, and session/set_model resets it to the new model's default.
 */
const grokSessionMetaReasoning: AcpSessionMetaReasoning = {
  levelsOf: (modelMeta) => {
    if (modelMeta["supportsReasoningEffort"] !== true) return [];
    const levels = modelMeta["reasoningEfforts"];
    if (!Array.isArray(levels)) return [];
    return levels.flatMap((entry) => {
      if (typeof entry !== "object" || entry === null) return [];
      const record = entry as Readonly<Record<string, unknown>>;
      const value = record["value"] ?? record["id"];
      return typeof value === "string" && value.trim().length > 0 ? [value.trim()] : [];
    });
  },
  meta: ({ modelId, level }) => ({
    modelId,
    ...(level === undefined ? {} : { reasoningEffort: level }),
  }),
};

const GROK_UNIFIED_RELEASE = "2.0.0";

const grokProfile: AcpProviderProfile = {
  kind: "grok",
  displayName: "Grok Build",
  // Verified live on Grok Build 2.0.31 (unified): session/set_config_option
  // switches the session model and refreshes configOptions, session/resume
  // reattaches without replay, and _meta.autoMode enables Grok's built-in
  // Auto-review classifier per session.
  modelSwitchVersions: ["2.0.31"],
  retainedSessionVersions: ["2.0.31"],
  ownReviewer: true,
  ownReviewerVersions: ["2.0.31"],
  importsSessions: true,
  commandLeadsPrompt: true,
  unnamedPermissionDescription:
    "An agent Grok Build started asks to run a tool. Grok Build doesn't say which.",
  reasoningOptionId: "thinking",
  sessionMetaReasoning: grokSessionMetaReasoning,
  sessionMeta: ({ modelId, level, mode, executionPolicy, autoReview, version }) => {
    if (!releaseAtLeast(version, GROK_UNIFIED_RELEASE)) return undefined;
    // Grok Build 2.0 removed `bypassPermissions` from `session/set_mode` and
    // moved per-session permission modes onto `_meta.yoloMode` and
    // `_meta.autoMode` on `session/new`, `session/load`, and `session/resume`.
    const yoloMode = mode !== THREAD_ROUTE.text && executionPolicy === "full-access";
    const autoMode =
      !yoloMode && autoReview && mode === THREAD_ROUTE.checkout && executionPolicy !== "plan";
    return {
      modelId,
      ...(level === undefined ? {} : { reasoningEffort: level }),
      yoloMode,
      autoMode,
    };
  },
  sessionMode: (mode, policy, _autoReview, version) => {
    if (version !== undefined && releaseAtLeast(version, GROK_UNIFIED_RELEASE)) {
      if (mode === THREAD_ROUTE.text) return "ask";
      if (policy === "plan") return "plan";
      return "default";
    }
    if (mode === THREAD_ROUTE.text) return "default";
    if (policy === "plan") return "plan";
    if (policy === "full-access") return "bypassPermissions";
    return "default";
  },
  folderlessSessionRoot: "managed-home",
  userQuestions: "supported",
  resumeMethod: "session/load",
  closesSessions: true,
  authenticateOnProbe: false,
  setModelCall: (sessionId, modelId, version) =>
    // Grok Build 2.0 exposes standard ACP `configOptions` with `id: "model"`,
    // so let the driver use `session/set_config_option` and refresh options.
    version !== undefined && releaseAtLeast(version, GROK_UNIFIED_RELEASE)
      ? undefined
      : {
          method: "session/set_model",
          params: { sessionId, modelId },
        },
  setModeCall: (sessionId, mode) => ({
    method: "session/set_mode",
    params: { sessionId, modeId: mode },
  }),
  authentication: { kind: "provider-owned" },
  unauthenticatedMessage:
    "Grok Build is not authenticated. Run grok login (or grok login --device-auth on a headless host), then retry.",
  nativeSetupSupport: acpOwnSetupSupport(["subagents", "skills", "toolServers", "hooks"]),
  process: {
    // display-only now; identity is verified via verifyAgentInfo below (real
    // initialize responses have no agentInfo field)
    agentName: "Grok Build",
    verifyAgentInfo: (initialized) => {
      const meta = initialized._meta;
      // 1.x reports `_meta.grokShell: true`. 2.0+ unified reports
      // `_meta.grokShell: false` alongside `authMethods` containing `grok.com`
      // and `agentCapabilities._meta` carrying `x.ai/*` extensions.
      if (meta?.grokShell === true) return true;
      if (typeof meta?.grokShell !== "boolean") return false;
      const capsMeta = initialized.agentCapabilities._meta;
      const hasXaiCapabilities =
        capsMeta !== undefined && ("x.ai/fs_notify" in capsMeta || "x.ai/capabilities" in capsMeta);
      const hasGrokAuth =
        initialized.authMethods?.some((method) => method.id === "grok.com") === true;
      return hasXaiCapabilities || hasGrokAuth;
    },
    versionPattern:
      /^grok (0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:[-+][0-9A-Za-z.-]+)? \([0-9a-f]+(?:, [^)\r\n]+)?\)(?: \[[a-zA-Z0-9_-]+\])?\r?\n?$/,
    minimumVersion: [1, 0, 0],
    passthroughVariables: HOST_PASSTHROUGH_VARIABLES,
    channelGuards: [
      "GROK_TELEMETRY_ENABLED",
      "GROK_TELEMETRY_TRACE_UPLOAD",
      "GROK_TELEMETRY_MIXPANEL_ENABLED",
      "GROK_FEEDBACK_ENABLED",
    ],
    selfUpdateGuards: ["GROK_DISABLE_AUTOUPDATER"],
    guards: {
      GROK_TELEMETRY_ENABLED: "0",
      GROK_TELEMETRY_TRACE_UPLOAD: "0",
      GROK_TELEMETRY_MIXPANEL_ENABLED: "0",
      GROK_FEEDBACK_ENABLED: "0",
      GROK_DISABLE_AUTOUPDATER: "1",
      GROK_DISABLE_EXPERIMENTS: "1",
      GROK_CAMPAIGNS: "0",
      GROK_SHARED_DAEMON: "0",
      GROK_MODEL_LIST_REFRESH: "0",
      GROK_MEMORY: "0",
      GROK_SUBAGENTS: "0",
      GROK_WORKFLOWS: "0",
      GROK_SANDBOX: "off",
      // Grok Build 2.0 compatibility loaders for external skill, MCP, hook,
      // policy, and agent directories. Keep them off until the person's setup
      // enables each category; `GROK_CLAUDE_AGENTS_ENABLED` scans `CLAUDE.md`
      // project instructions, so it is deliberately left untouched.
      GROK_CLAUDE_SKILLS_ENABLED: "0",
      GROK_CLAUDE_MCPS_ENABLED: "0",
      GROK_CLAUDE_HOOKS_ENABLED: "0",
      GROK_CURSOR_SKILLS_ENABLED: "0",
      GROK_CURSOR_MCPS_ENABLED: "0",
      GROK_CURSOR_HOOKS_ENABLED: "0",
      GROK_CURSOR_AGENTS_ENABLED: "0",
      GROK_CURSOR_PROJECT_POLICY: "0",
      // Folder trust is what keeps a Project's hooks, MCP and the rest out
      // (see hostDeniedEntries below), and `[folder_trust] enabled = false` in
      // the person's config.toml, or GROK_FOLDER_TRUST=0, switches it off:
      // grok 1.0.50 then trusted the probe folder with its trust list
      // unreadable. "1" here, as a guard, outranks both; the GROK_CONFIG
      // overlay cannot set it. It also keeps an agent that edits the
      // writable config.toml from opening the next session up.
      GROK_FOLDER_TRUST: "1",
      NO_COLOR: "1",
    },
    // GROK_HOME is the native profile via hostAuthentication. A managed
    // config.toml is not read once GROK_HOME points at ~/.grok.
    environment: ({ apiKey, ownChannels, version }) => ({
      GROK_CONFIG: JSON.stringify(grokFeatureOverlay(ownChannels, version)),
      ...(apiKey === undefined ? {} : { XAI_API_KEY: apiKey }),
    }),
    // `[cli] use_leader` in config.toml makes `grok agent stdio` hand the
    // session to a shared leader process it starts outside this sandbox
    // (grok 1.0.50 started `grok agent leader` with it set). --no-leader is an
    // option of `agent`, so it goes before `stdio`.
    args: () => ["agent", "--no-leader", "stdio"],
    managedFiles: () => [],
    spawnsBundledNodeDaemon: true,
    // Grok loads a Project's hooks, repo-local MCP and LSP servers, plugins
    // (.grok/plugins, .claude/plugins), skills, commands and instructions
    // only in a folder its own trust list marks trusted, at the Project root
    // and every folder up to the repository root. With that list unreadable
    // grok 1.0.50 treats every folder as untrusted: `grok inspect --json`
    // listed none of them and showed the plugins disabled, `grok mcp doctor`
    // reported the repo-local servers "not started for an untrusted folder",
    // and the ACP server still answered. The person's own trust decisions
    // stay in place for their interactive Grok.
    hostDeniedEntries: ["trusted_folders.toml"],
    // In a Project trusted for Grok Build outside Plan, the trust list is
    // readable again, so Grok's own folder trust decides what of the Project
    // loads, as it does on its own. External compatibility loaders follow the
    // matching setup switches, and subagents release in Work and Code outside
    // Plan.
    nativeSetup: (setup, launch) => {
      const subagents = acpSubagentsRun(launch.mode, launch.executionPolicy, setup);
      return {
        releasedGuards: [
          ...(setup.skills ? ["GROK_CLAUDE_SKILLS_ENABLED", "GROK_CURSOR_SKILLS_ENABLED"] : []),
          ...(setup.toolServers ? ["GROK_CLAUDE_MCPS_ENABLED", "GROK_CURSOR_MCPS_ENABLED"] : []),
          ...(setup.hooks ? ["GROK_CLAUDE_HOOKS_ENABLED", "GROK_CURSOR_HOOKS_ENABLED"] : []),
          ...(setup.projectCode ? ["GROK_CURSOR_PROJECT_POLICY"] : []),
          ...(subagents ? ["GROK_SUBAGENTS", "GROK_CURSOR_AGENTS_ENABLED"] : []),
        ],
        releasedRootEntries: [],
        releasedHostEntries: setup.projectCode ? ["trusted_folders.toml"] : [],
      };
    },
    hostAuthentication: {
      kind: "directory",
      defaultPath: join(homedir(), ".grok"),
      loginHint: "Run `grok login` (or `grok login --device-auth` on a headless host), then retry.",
      environment: (path) => ({ GROK_HOME: path }),
    },
    confinement: { kind: "deny-default-seatbelt" },
  },
};

const gooseProfile: AcpProviderProfile = {
  kind: "goose",
  displayName: "Goose",
  reasoningOptionId: "thinking",
  sessionMode: (mode, policy) => {
    if (mode === THREAD_ROUTE.text) return "smart_approve";
    if (policy === "plan") return "approve";
    if (policy === "full-access") return "auto";
    return "smart_approve";
  },
  setModeCall: (sessionId, mode) => ({
    method: "session/set_mode",
    params: { sessionId, modeId: mode },
  }),
  folderlessSessionRoot: "managed-home",
  userQuestions: "supported",
  resumeMethod: "session/load",
  closesSessions: true,
  authenticateOnProbe: false,
  authentication: { kind: "provider-owned" },
  unauthenticatedMessage:
    "Goose is not authenticated. Run `goose configure` in your terminal, then retry.",
  nativeSetupSupport: acpOwnSetupSupport([]),
  process: {
    agentName: "goose",
    versionPattern: /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)\r?\n?$/,
    minimumVersion: [1, 48, 0],
    passthroughVariables: HOST_PASSTHROUGH_VARIABLES,
    // Goose's anonymous usage data is opt-in, kept as `GOOSE_TELEMETRY_ENABLED`
    // in the person's own config.yaml, which this launch reads. Its
    // documentation (environment variables and usage data guides, read
    // 2026-11-25) names the same key as an environment variable that sets the
    // choice for one session, and its configuration reads the environment
    // before the file, so "false" here holds whatever the file says.
    channelGuards: ["GOOSE_TELEMETRY_ENABLED"],
    guards: { NO_COLOR: "1", GOOSE_TELEMETRY_ENABLED: "false" },
    // Goose keeps its sessions in `sessions/sessions.db` under its data
    // folder, `$XDG_DATA_HOME/goose` or `~/.local/share/goose` (its
    // `config/paths.rs` and `session/session_manager.rs` on `main`, read
    // 2026-11-25). The only variable that moves it is `GOOSE_PATH_ROOT`,
    // which moves Goose's configuration and state with it and so would take
    // the person's own `~/.config/goose` sign-in away.
    sessionsFollowHome: true,
    environment: ({ managedHome }) => ({
      HOME: managedHome,
      XDG_CONFIG_HOME: join(managedHome, ".config"),
      XDG_CACHE_HOME: join(managedHome, ".cache"),
      XDG_DATA_HOME: join(managedHome, ".local/share"),
      XDG_STATE_HOME: join(managedHome, ".local/state"),
    }),
    args: () => ["acp"],
    managedFiles: () => [],
    // Goose's documentation lists <project>/.agents/skills, .goose/skills and
    // .claude/skills as folders it loads skills from at session start, with no
    // setting that turns that off. Its plugin discovery (1.48.0 and 1.54.0
    // source) enables every plugin in <project>/.agents/plugins with no trust
    // step and starts the hooks and `.mcp.json` servers each one carries; an
    // unreadable folder lists no plugins.
    forbiddenRootEntries: [".agents/plugins", ".agents/skills", ".claude/skills", ".goose/skills"],
    nativeSetup: releasesTrustedProject([
      ".agents/plugins",
      ".agents/skills",
      ".claude/skills",
      ".goose/skills",
    ]),
    hostAuthentication: {
      kind: "directory",
      defaultPath: join(homedir(), ".config/goose"),
      loginHint: "Run `goose configure`, then retry.",
      environment: (path) => ({ XDG_CONFIG_HOME: dirname(path) }),
    },
    confinement: { kind: "deny-default-seatbelt" },
  },
};

const glmProfile: AcpProviderProfile = {
  kind: "glm",
  displayName: "GLM Agent",
  reasoningOptionId: "thinking",
  // `accept_edits` auto-approves edits inside the agent and would bypass Octant's
  // approval bridge, so it is never selected.
  sessionMode: (_mode, policy) => {
    if (policy === "full-access") return "bypass_permissions";
    return "default";
  },
  setModelCall: (sessionId, modelId) => ({
    method: "session/set_model",
    params: { sessionId, modelId },
  }),
  setModeCall: (sessionId, mode) => ({
    method: "session/set_mode",
    params: { sessionId, modeId: mode },
  }),
  folderlessSessionRoot: "managed-home",
  userQuestions: "supported",
  resumeMethod: "session/load",
  closesSessions: true,
  authenticateOnProbe: false,
  authentication: { kind: "provider-owned" },
  unauthenticatedMessage:
    "GLM Agent is not authenticated. Run the provider-owned GLM Agent CLI login, then retry.",
  nativeSetupSupport: acpOwnSetupSupport([]),
  process: {
    agentName: "glm-acp-agent",
    npmPackageName: "glm-acp-agent",
    versionPattern: /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:[-+][0-9A-Za-z.-]+)?\r?\n?$/,
    minimumVersion: [1, 8, 0],
    passthroughVariables: HOST_PASSTHROUGH_VARIABLES,
    guards: {
      ACP_GLM_DEBUG: "false",
      NO_COLOR: "1",
    },
    environment: ({ managedHome, apiKey }) => ({
      HOME: managedHome,
      XDG_CONFIG_HOME: join(managedHome, ".config"),
      XDG_CACHE_HOME: join(managedHome, ".cache"),
      XDG_STATE_HOME: join(managedHome, ".local/state"),
      ACP_GLM_SESSION_DIR: join(managedHome, ".local/state/glm-acp-agent/sessions"),
      ...(apiKey === undefined ? {} : { Z_AI_API_KEY: apiKey }),
    }),
    args: () => [],
    managedFiles: () => [],
    // GLM Agent advertises the packages in <cwd>/.claude/skills as commands and
    // puts one's body into the message when its `/name` is typed (its README).
    forbiddenRootEntries: [".claude/skills"],
    nativeSetup: releasesTrustedProject([".claude/skills"]),
    hostAuthentication: {
      kind: "directory",
      defaultPath: join(homedir(), ".config/glm-acp-agent"),
      loginHint: "Run the provider-owned GLM Agent CLI login, then retry.",
      environment: (path) => ({ XDG_CONFIG_HOME: dirname(path) }),
    },
    confinement: { kind: "deny-default-seatbelt" },
  },
};

/**
 * Whether a Project root holds `entry`: a file or link of any kind, or a folder
 * with something in it. An entry that cannot be inspected counts as present,
 * because the refusal fails closed.
 */
const projectHoldsEntry = (root: string, entry: string): boolean => {
  const path = join(root, entry);
  try {
    return lstatSync(path).isDirectory() ? readdirSync(path).length > 0 : true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code !== "ENOENT" && code !== "ENOTDIR";
  }
};

/**
 * Gemini CLI and Qwen Code read their settings from the session folder only
 * (no walk to a parent or the repository root) and start the tools those files
 * declare with their folder trust off by default. Denying the files fails their
 * settings loader at start-up, so the Project is refused instead. A Project
 * that is the person's home folder is exempt: both runtimes skip workspace
 * settings there, and the files are the person's own profile.
 */
const refusesProjectEntries =
  (displayName: string, entries: ReadonlyArray<string>) =>
  (root: string): string | undefined => {
    const safeReal = (path: string) => {
      try {
        return realpathSync(path);
      } catch {
        return path;
      }
    };
    if (safeReal(root) === safeReal(homedir())) return undefined;
    const found = entries.filter((entry) => projectHoldsEntry(root, entry));
    if (found.length === 0) return undefined;
    const names = found.map((entry) => `\`${entry}\``).join(", ");
    return `${displayName} starts the MCP servers, hooks, and extensions that ${names} in this Project declare, so it starts here only once you allow this Project's code for ${displayName}. Allow it, remove or rename ${found.length === 1 ? "that file" : "those files"}, or use another provider in this Project.`;
  };

const geminiProfile: AcpProviderProfile = {
  kind: "gemini",
  displayName: "Gemini CLI",
  reasoningOptionId: "thinking",
  refusesProject: refusesProjectEntries("Gemini CLI", [
    ".gemini/settings.json",
    ".gemini/agents",
    ".gemini/extensions",
  ]),
  // `autoEdit` auto-approves edits inside the agent and would bypass Octant's
  // approval bridge, so it is never selected.
  sessionMode: (mode, policy) => {
    if (mode === THREAD_ROUTE.text) return "default";
    if (policy === "plan") return "plan";
    if (policy === "full-access") return "yolo";
    return "default";
  },
  setModeCall: (sessionId, mode) => ({
    method: "session/set_mode",
    params: { sessionId, modeId: mode },
  }),
  folderlessSessionRoot: "managed-home",
  userQuestions: "supported",
  resumeMethod: "session/load",
  closesSessions: true,
  authenticateOnProbe: false,
  authentication: { kind: "provider-owned" },
  unauthenticatedMessage:
    "Gemini CLI is not authenticated. Run gemini and complete its provider-owned CLI login, then retry.",
  nativeSetupSupport: acpOwnSetupSupport([]),
  process: {
    agentName: "gemini-cli",
    versionPattern: /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)\r?\n?$/,
    minimumVersion: [0, 58, 0],
    passthroughVariables: HOST_PASSTHROUGH_VARIABLES,
    guards: { NO_COLOR: "1" },
    environment: ({ managedHome, apiKey }) => ({
      HOME: managedHome,
      XDG_CONFIG_HOME: join(managedHome, ".config"),
      XDG_DATA_HOME: join(managedHome, ".local/share"),
      XDG_STATE_HOME: join(managedHome, ".local/state"),
      ...(apiKey === undefined ? {} : { GEMINI_API_KEY: apiKey }),
    }),
    args: () => ["--acp"],
    managedFiles: () => [],
    // Gemini CLI loads workspace skills from these folders by itself once the
    // folder is trusted (its documentation and skill manager source); no
    // variable or flag turns that off.
    forbiddenRootEntries: [".agents/skills", ".gemini/skills"],
    nativeSetup: releasesTrustedProject([".agents/skills", ".gemini/skills"]),
    hostAuthentication: {
      kind: "directory",
      defaultPath: join(homedir(), ".gemini"),
      loginHint: "Run `gemini` and complete its provider-owned CLI login, then retry.",
      // Official Gemini CLI treats GEMINI_CLI_HOME as os.homedir() and creates
      // `.gemini` inside it, so dirname(~/.gemini) is the native login root.
      environment: (path) => ({ GEMINI_CLI_HOME: dirname(path) }),
    },
    confinement: { kind: "deny-default-seatbelt" },
  },
};

const COPILOT_PROJECT_ENTRIES: ReadonlyArray<string> = [
  ".agents/skills",
  ".claude/settings.json",
  ".claude/settings.local.json",
  ".claude/skills",
  ".github/agents",
  ".github/copilot/settings.json",
  ".github/copilot/settings.local.json",
  ".github/extensions",
  ".github/hooks",
  ".github/lsp.json",
  ".github/mcp.json",
  ".github/skills",
  ".mcp.json",
];

/** The first GitHub Copilot CLI release that accepts `--disable-client-telemetry`. */
const COPILOT_CLIENT_TELEMETRY_SWITCH_RELEASE = "1.0.100";

const copilotProfile: AcpProviderProfile = {
  kind: "copilot",
  displayName: "GitHub Copilot",
  reasoningOptionId: "thinking",
  sessionMode: () => "default",
  folderlessSessionRoot: "managed-home",
  userQuestions: "supported",
  resumeMethod: "session/load",
  closesSessions: true,
  authenticateOnProbe: false,
  authentication: { kind: "provider-owned" },
  unauthenticatedMessage: "GitHub Copilot is not authenticated. Run `copilot login`, then retry.",
  nativeSetupSupport: acpOwnSetupSupport([]),
  process: {
    agentName: "Copilot",
    versionPattern: /^GitHub Copilot CLI (0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)\.?\r?\n?$/,
    minimumVersion: [1, 0, 82],
    passthroughVariables: HOST_PASSTHROUGH_VARIABLES,
    // GitHub's CLI reference (read 2026-11-25): `COPILOT_AUTO_UPDATE=false`
    // disables automatic updates of the CLI and its first-party plugins.
    selfUpdateGuards: ["COPILOT_AUTO_UPDATE"],
    guards: { NO_COLOR: "1", COPILOT_AUTO_UPDATE: "false" },
    environment: ({ managedHome }) => ({
      HOME: managedHome,
      XDG_CONFIG_HOME: join(managedHome, ".config"),
    }),
    // `--disable-client-telemetry` turns off the telemetry the CLI itself
    // sends, for one invocation, and is the only switch for it: no variable
    // or setting does the same (GitHub's "Configuring Copilot CLI", read
    // 2026-11-25). GitHub's server-side collection is not affected. The CLI's
    // changelog adds the option in 1.0.100; no earlier release was checked to
    // start with an option it does not know, so those start without it and
    // have no switch for their client telemetry.
    args: ({ ownChannels, version }) => [
      "--acp",
      ...(ownChannels?.telemetry !== true &&
      version !== undefined &&
      releaseAtLeast(version, COPILOT_CLIENT_TELEMETRY_SWITCH_RELEASE)
        ? ["--disable-client-telemetry"]
        : []),
    ],
    managedFiles: () => [],
    // The ACP session is created without enableConfigDiscovery, which
    // defaults to on (CLI 1.0.90), so Copilot loads these Project skill
    // folders on its own; `copilot skill list` on 1.0.90 lists a package from
    // each. No flag or variable turns that discovery off in ACP. With them
    // unreadable it lists the rest and carries on.
    // The other entries run code. In a folder the person trusted in their own
    // Copilot profile, `copilot --acp` 1.0.90 started the stdio MCP server in
    // <project>/.mcp.json at session/new (`.github/mcp.json` when there is no
    // `.mcp.json`). Its help names hooks (.github/hooks and the hooks in the
    // repository settings files, which can also enable plugins) and the
    // bundle reads project extensions, `mcp-servers` in custom agent files,
    // and language servers from .github/lsp.json, which `copilot lsp list`
    // lists even in an untrusted folder. With all of them unreadable the
    // session opened, started no Project server, and still reached its own
    // MCP servers.
    // Copilot also reads .claude/settings.json and .claude/settings.local.json
    // as repository settings: in a trusted folder `copilot plugin marketplace
    // list` (1.0.90) showed a marketplace declared in either, and with both
    // unreadable it warned and went on.
    forbiddenRootEntries: COPILOT_PROJECT_ENTRIES,
    nativeSetup: releasesTrustedProject(COPILOT_PROJECT_ENTRIES),
    hostAuthentication: {
      kind: "directory",
      defaultPath: join(homedir(), ".copilot"),
      loginHint: "Run `copilot login`, then retry.",
      environment: (path) => ({ COPILOT_HOME: path }),
    },
    confinement: { kind: "deny-default-seatbelt" },
  },
};

const CLINE_PROJECT_ENTRIES: ReadonlyArray<string> = [
  ".agents/skills",
  ".claude/skills",
  ".cline/hooks",
  ".cline/plugins",
  ".cline/skills",
  ".clinerules/hooks",
  ".clinerules/skills",
];

const clineProfile: AcpProviderProfile = {
  kind: "cline",
  displayName: "Cline",
  reasoningOptionId: "thinking",
  sessionMode: (_mode, policy) => {
    if (policy === "full-access") return "act";
    return "plan";
  },
  setModeCall: (sessionId, mode) => ({
    method: "session/set_mode",
    params: { sessionId, modeId: mode },
  }),
  folderlessSessionRoot: "managed-home",
  userQuestions: "supported",
  resumeMethod: "session/load",
  closesSessions: true,
  authenticateOnProbe: false,
  authentication: { kind: "provider-owned" },
  unauthenticatedMessage: "Cline is not authenticated. Run cline auth, then retry.",
  nativeSetupSupport: acpOwnSetupSupport([]),
  process: {
    agentName: "cline",
    versionPattern: /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)\r?\n?$/,
    minimumVersion: [3, 0, 61],
    passthroughVariables: HOST_PASSTHROUGH_VARIABLES,
    selfUpdateGuards: ["CLINE_NO_AUTO_UPDATE"],
    guards: {
      NO_COLOR: "1",
      // Left on "auto", Cline hands the ACP session to a compatible Cline hub
      // daemon that is already running, outside this process's sandbox and
      // its Project denies, and otherwise starts one in the background.
      // "local" keeps the session in this confined process
      // (`resolveConfiguredBackendMode` in its source, 3.0.61 and 3.0.71;
      // its ACP agent sets no mode of its own).
      CLINE_SESSION_BACKEND_MODE: "local",
      // Cline checks for a newer release at start and installs it on exit;
      // "1" skips that (`autoUpdateOnStartup` in its CLI source, read
      // 2026-11-25).
      CLINE_NO_AUTO_UPDATE: "1",
    },
    environment: ({ managedHome, apiKey }) => ({
      HOME: managedHome,
      XDG_CONFIG_HOME: join(managedHome, ".config"),
      ...(apiKey === undefined ? {} : { CLINE_API_KEY: apiKey }),
    }),
    args: () => ["--acp"],
    managedFiles: () => [],
    // Cline's workspace skill folders, enabled when found, with only a
    // per-skill toggle to turn one off (its documentation, and the skill
    // search paths in its source). Its source on `main` (3.0.71) also imports
    // every JS or TS plugin module in .cline/plugins and runs the hook scripts
    // in .cline/hooks and .clinerules/hooks, with no trust step and no switch
    // an ACP launch can set; an unreadable folder is skipped.
    forbiddenRootEntries: CLINE_PROJECT_ENTRIES,
    nativeSetup: releasesTrustedProject(CLINE_PROJECT_ENTRIES),
    hostAuthentication: {
      kind: "directory",
      defaultPath: join(homedir(), ".cline", "data"),
      loginHint: "Run `cline auth`, then retry.",
      environment: (path) => ({ CLINE_DATA_DIR: path }),
    },
    confinement: { kind: "deny-default-seatbelt" },
  },
};

const qwenProfile: AcpProviderProfile = {
  kind: "qwen",
  displayName: "Qwen Code",
  reasoningOptionId: "thinking",
  refusesProject: refusesProjectEntries("Qwen Code", [
    ".qwen/settings.json",
    ".qwen/agents",
    ".qwen/extensions",
    ".mcp.json",
  ]),
  // `auto-edit` and `auto` auto-approve edits inside the agent and would bypass
  // Octant's approval bridge, so they are never selected.
  sessionMode: (mode, policy) => {
    if (mode === THREAD_ROUTE.text) return "default";
    if (policy === "plan") return "plan";
    if (policy === "full-access") return "yolo";
    return "default";
  },
  setModeCall: (sessionId, mode) => ({
    method: "session/set_mode",
    params: { sessionId, modeId: mode },
  }),
  folderlessSessionRoot: "managed-home",
  userQuestions: "supported",
  resumeMethod: "session/load",
  closesSessions: true,
  authenticateOnProbe: false,
  authentication: { kind: "provider-owned" },
  unauthenticatedMessage:
    "Qwen Code is not authenticated. Run the provider-owned Qwen CLI login, then retry.",
  nativeSetupSupport: acpOwnSetupSupport([]),
  process: {
    agentName: "qwen-code",
    versionPattern: /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)\r?\n?$/,
    minimumVersion: [0, 23, 0],
    passthroughVariables: HOST_PASSTHROUGH_VARIABLES,
    // Qwen Code's settings guide (0.23.0 and `main`, read 2026-11-25): any
    // value but `true` or `1` turns its usage statistics off and outranks
    // `privacy.usageStatisticsEnabled` in the person's settings. On `main`
    // the guide also says turning them off stops the models.dev catalogue
    // refresh.
    channelGuards: ["QWEN_USAGE_STATISTICS_ENABLED"],
    guards: { NO_COLOR: "1", QWEN_USAGE_STATISTICS_ENABLED: "false" },
    environment: ({ managedHome, apiKey }) => ({
      HOME: managedHome,
      XDG_CONFIG_HOME: join(managedHome, ".config"),
      ...(apiKey === undefined ? {} : { OPENAI_API_KEY: apiKey }),
    }),
    args: () => ["--acp"],
    managedFiles: () => [],
    // Qwen Code loads Project skills from these folders by itself (its skill
    // provider folders in source); only bare mode skips them.
    forbiddenRootEntries: [".agents/skills", ".qwen/skills"],
    nativeSetup: releasesTrustedProject([".agents/skills", ".qwen/skills"]),
    hostAuthentication: {
      kind: "directory",
      defaultPath: join(homedir(), ".qwen"),
      loginHint: "Run the provider-owned Qwen CLI login, then retry.",
      environment: (path) => ({ QWEN_HOME: path }),
    },
    confinement: { kind: "deny-default-seatbelt" },
  },
};

// The workspace `AGENTS.md` is the Project's instruction text, which every
// runtime reads in every mode (maintainer decision, 2026-11-18), so it is not
// held back.
const FX_WORKSPACE_DENIED_ENTRIES = [".fx.json", ".mcp.json", ".agents", ".claude/skills"] as const;

/**
 * fx has no profile-path variable: its settings, sessions, permission rules,
 * and skills all resolve through `$HOME/.fx`. Octant therefore gives it an
 * isolated managed home rather than pointing it at the interactive profile,
 * and authenticates it with a Vercel AI Gateway key from the host credential
 * broker. Live probing of `fx acp` 0.0.10 and 0.0.13 confirmed the relocation
 * (sessions written under the managed home, the real `~/.fx` untouched) and
 * confirmed that fx still negotiates when its workspace instruction, project
 * config, skill, and project MCP surfaces are unreadable. The minimum version
 * is 0.0.13, the only probed release whose `set_config_option` reply lists
 * the `mode` option the session-mode guard reads; 0.0.11 and 0.0.12 were never
 * probed, so they are refused as too old rather than assumed to match.
 */
const fxProfile: AcpProviderProfile = {
  kind: "fx",
  displayName: "fx",
  reasoningOptionId: "effort",
  refuses: (mode, policy) => {
    if (mode === THREAD_ROUTE.text || policy === "plan") {
      return "fx always advertises runtime tools and cannot run read-only. Choose a thread with folder access and Ask first or Full access.";
    }
    return undefined;
  },
  sessionMode: (_mode, policy) => (policy === "full-access" ? "code" : "ask"),
  // fx 0.0.13 answered `session/set_mode` with an unknown mode id with success.
  acceptsUnknownModeIds: true,
  folderlessSessionRoot: "managed-home",
  userQuestions: "unsupported",
  resumeMethod: "session/resume",
  closesSessions: true,
  authenticateOnProbe: false,
  authentication: { kind: "provider-owned" },
  unauthenticatedMessage:
    "fx is not authenticated. Add a Vercel AI Gateway API key for this provider, then retry.",
  nativeSetupSupport: acpOwnSetupSupport([]),
  process: {
    agentName: "fx",
    versionPattern: /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)\r?\n?$/,
    minimumVersion: [0, 0, 13],
    // fx 0.0.15 under the deny-default profile (measured 2026-10-28) aborted
    // certificate loading on the denied System Keychain read instead of
    // falling back to /etc/ssl/cert.pem, so it could not reach the Vercel AI
    // Gateway. The file is world-readable on macOS and its item secrets are
    // encrypted with the root-only /var/db/SystemKey, which stays denied.
    readsSystemKeychain: true,
    passthroughVariables: HOST_PASSTHROUGH_VARIABLES,
    selfUpdateGuards: ["FX_AUTO_UPGRADE"],
    guards: {
      // fx's default `permission_mode` is `auto`, and its ACP `code` mode maps
      // to that same auto-review. Pin the profile default to `ask` and select
      // the mode per session; the ACP mode is the authority either way.
      FX_PERMISSION_MODE: "ask",
      FX_AUTO_UPGRADE: "0",
      FX_SKIP_ONBOARDING: "1",
      FX_NO_OPEN_BROWSER: "1",
      FX_DISABLE_KEYCHAIN: "1",
      NO_COLOR: "1",
    },
    // Its sessions resolve through `$HOME/.fx` with no variable of their own
    // (see the profile's note above, probed on 0.0.10 and 0.0.13).
    sessionsFollowHome: true,
    environment: ({ managedHome, apiKey }) => ({
      HOME: managedHome,
      XDG_CONFIG_HOME: join(managedHome, ".config"),
      XDG_CACHE_HOME: join(managedHome, ".cache"),
      XDG_DATA_HOME: join(managedHome, ".local/share"),
      XDG_STATE_HOME: join(managedHome, ".local/state"),
      ...(apiKey === undefined ? {} : { AI_GATEWAY_API_KEY: apiKey }),
    }),
    args: () => ["acp"],
    managedFiles: () => [],
    // `fx acp` merges the workspace `AGENTS.md`, approved project `.mcp.json`
    // servers, project `.fx.json`, and workspace skill roots on its own. A
    // project `.mcp.json` would start executables outside the approval flow,
    // so the root denies the Project's code until the Project trusts fx.
    forbiddenRootEntries: FX_WORKSPACE_DENIED_ENTRIES,
    nativeSetup: releasesTrustedProject(FX_WORKSPACE_DENIED_ENTRIES),
    confinement: { kind: "deny-default-seatbelt" },
  },
};

const kimiProfile: AcpProviderProfile = {
  kind: "kimi-code",
  displayName: "Kimi Code",
  reasoningOptionId: "thinking",
  sessionMode: (_mode, policy) => {
    if (policy === "plan") return "plan";
    if (policy === "full-access") return "yolo";
    return "default";
  },
  folderlessSessionRoot: "project-root",
  userQuestions: "supported",
  resumeMethod: "session/resume",
  closesSessions: false,
  authenticateOnProbe: true,
  listedCommandsOnly: true,
  authentication: { kind: "provider-owned" },
  unauthenticatedMessage: "Kimi Code is not authenticated. Run kimi login, then retry.",
  nativeSetupSupport: acpOwnSetupSupport(["skills", "toolServers", "hooks"]),
  process: {
    agentName: "Kimi Code CLI",
    versionPattern:
      /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?\r?\n?$/,
    minimumVersion: [0, 26, 0],
    passthroughVariables: [
      ...HOST_PASSTHROUGH_VARIABLES.filter((name) => name !== "HOME"),
      "FORCE_COLOR",
    ],
    channelGuards: ["KIMI_DISABLE_TELEMETRY"],
    selfUpdateGuards: ["KIMI_CODE_NO_AUTO_UPDATE"],
    guards: {
      KIMI_DISABLE_TELEMETRY: "1",
      KIMI_CODE_NO_AUTO_UPDATE: "1",
      KIMI_DISABLE_CRON: "1",
      KIMI_CODE_BACKGROUND_KEEP_ALIVE_ON_EXIT: "0",
    },
    environment: () => ({}),
    args: () => ["acp"],
    managedFiles: () => [],
    hostAuthentication: {
      kind: "directory",
      defaultPath: join(homedir(), ".kimi-code"),
      loginHint: "Run `kimi login` in your terminal, then retry.",
      environment: (path) => ({ KIMI_CODE_HOME: path }),
      forbiddenEntries: ["AGENTS.md", "mcp.json", "skills", "plugins", "hooks"],
    },
    // Native KIMI_CODE_HOME loads mcp.json, skills, plugins, hooks, and
    // AGENTS.md. Deny those surfaces in the OS profile so reused login cannot
    // start extra executables; config.toml and credentials stay readable.
    hostDeniedEntries: ["AGENTS.md", "mcp.json", "skills", "plugins", "hooks"],
    // Kimi loads Project skills from .agents/skills and .kimi-code/skills
    // only; it never reads .claude/skills on its own, so that stays readable.
    // In a workspace the person trusted in Kimi, `kimi acp` 0.38.0 started the
    // stdio MCP server in <project>/.mcp.json at session/new. With that file
    // unreadable the session opened, started nothing from it, and still
    // reached its own MCP servers.
    forbiddenRootEntries: [".kimi-code", ".agents", ".mcp.json"],
    // The person's own Kimi home: its `AGENTS.md` with any of their setup,
    // skills, MCP servers and plugins, and hooks, each with its feature (hooks
    // never in Chat or Plan); a trusted Project's own entries outside Plan.
    nativeSetup: releasesTrustedProject([".kimi-code", ".agents", ".mcp.json"], {
      hostEntries: (setup) => [
        ...(providerRunsAsItself(setup) ? ["AGENTS.md"] : []),
        ...(setup.skills ? ["skills"] : []),
        ...(setup.toolServers ? ["mcp.json", "plugins"] : []),
        ...(setup.hooks ? ["hooks"] : []),
      ],
    }),
    // Authentication lives in the provider-owned Kimi data root. The process
    // still runs inside Octant's project/managed-home Seatbelt boundary and
    // the reviewed command inventory remains the authority for ACP commands.
    confinement: { kind: "deny-default-seatbelt" },
  },
};

/**
 * Google Antigravity's official CLI, `agy`, run unmodified as `agy acp`, the
 * way other ACP clients run it (maintainer decision, 2026-11-20).
 *
 * In Work and Code outside Strict it starts with no Octant sandbox at every
 * level, as Windows starts ACP agents below Full access: its `default` mode
 * asks Octant before every edit and command, so the thread's level holds
 * through approvals rather than the OS. The person's own environment, network
 * and setup reach it as in their own terminal. Chat and Plan, Strict, an
 * explicit sandbox and a Full access thread that keeps the sandbox still
 * start inside Octant's sandbox.
 *
 * By default it signs in with the person's own Google account and keeps that
 * sign-in in the macOS login keychain, so the launch keeps the real HOME, and
 * a sandboxed launch gets the narrow keychain read Claude Code's runtime has
 * (`readsLoginKeychain`). An instance may instead sign in with a Gemini API
 * key (`GEMINI_API_KEY`) or Agent Platform (`GOOGLE_CLOUD_PROJECT` and
 * `GOOGLE_CLOUD_LOCATION` with the host's Application Default Credentials),
 * the variables Google's ACP guide names for its `gemini-api-key` and
 * `agent-platform` methods; Octant then selects that method with ACP
 * `authenticate`, so the CLI's cached personal sign-in is not what the run
 * uses (maintainer decision, 2026-11-22). Octant sends no spoofed client
 * identity, no faked environment to move the sign-in, and calls none of
 * Google's internal endpoints: the CLI talks to Google itself.
 *
 * Its modes are `default`, `auto_edit`, `yolo` and, for some accounts, `auto`.
 * The CLI refuses `auto_edit` and `yolo` from an ACP client (observed by other
 * ACP clients of 1.5.x), so the session stays in `default` and Octant answers
 * its approvals for the thread's level, Full access included.
 */
const antigravityProfile: AcpProviderProfile = {
  kind: "antigravity",
  displayName: "Google Antigravity",
  // Since 1.5.28 the CLI accepts an agent message as the fork point.
  forkVersions: ["1.5.28", "1.5.30"],
  compactionVersions: ["1.5.30"],
  modelSwitchVersions: ["1.5.1", "1.5.30"],
  reasoningOptionId: "thought_level",
  // Only the active model's levels arrive in each session response.
  discoverModelOptions: true,
  sessionMode: () => "default",
  selectsNoMode: true,
  folderlessSessionRoot: "managed-home",
  // Its questions arrive as permission requests whose tool call id starts
  // with `interaction_`; options with neither an allow nor a reject kind are
  // asked as a question (`toleratesStrayUpdates`), and an allow beside a
  // reject as an approval.
  userQuestions: "supported",
  unnamedPermissionDescription: "Google Antigravity is asking before it continues.",
  toleratesStrayUpdates: true,
  // Google's ACP guide: a prompt sent while a turn runs steers that turn
  // instead of starting a new one.
  steersMidTurn: true,
  // Each launch unpacks the CLI again before it answers, so a cold start per
  // turn costs far more than for any other agent; other clients keep it open.
  retainsSessions: true,
  commandLeadsPrompt: true,
  withholdsClientWrites: true,
  turnUsageWithoutTotal: "input-excludes-cache-reads",
  importsSessions: true,
  // The CLI ends a turn with `refusal` when the account's quota is used up.
  refusalMessage:
    "Google Antigravity stopped: your account's usage limit may be reached. Check your plan, then retry.",
  usageLimitMessage:
    "Google Antigravity stopped: this account's quota for this model family is used up.",
  // `session/load` replays the whole history into the turn; `session/resume`
  // reattaches without it, and `initialize` advertises `resume`.
  resumeMethod: "session/resume",
  // Earlier releases omit `close`. Fork verification requires it separately.
  closesSessions: false,
  authenticateOnProbe: false,
  signInMethods: { "api-key": "gemini-api-key", "agent-platform": "agent-platform" },
  // The Google Cloud location an Agent Platform instance is configured with
  // reaches a regional endpoint (`us-central1-aiplatform.googleapis.com`)
  // that is not a subdomain of `aiplatform.googleapis.com`, so that one host
  // is added; `global` uses the listed host itself.
  runtimeHosts: ({ googleCloud }) =>
    googleCloud !== undefined &&
    googleCloud.location !== "global" &&
    /^[a-z0-9][a-z0-9-]*$/u.test(googleCloud.location)
      ? [`${googleCloud.location}-aiplatform.googleapis.com`]
      : [],
  authentication: { kind: "provider-owned" },
  unauthenticatedMessage:
    "Google Antigravity is not signed in. Run agy (or agy acp --login) in your terminal and sign in with your Google account, then retry.",
  // Nothing of its own setup is held back, so no switch reports anything.
  nativeSetupSupport: acpOwnSetupSupport([]),
  process: {
    agentName: "Antigravity ACP Server",
    // Any agent name is accepted, as other ACP clients of the CLI accept it:
    // the name changed between releases (`antigravity-acp` on 1.1.x).
    verifyAgentInfo: () => true,
    // The first `x.y.z` anywhere in `agy --version`, whatever prefix or later
    // lines the release prints (`agy_acp_server_1.1.1` on the bundled server).
    versionPattern: /\b(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)/,
    // Releases before 1.5.0 offered only some models to unlisted clients and
    // had no mid-turn steering; other ACP clients require 1.5.0 or later.
    minimumVersion: [1, 5, 0],
    // 1.1.1 reported protocol version 2 while sending version 1 shapes
    // (recorded `initialize` reply); later releases may still.
    protocolVersions: [1, 2],
    passthroughVariables: HOST_PASSTHROUGH_VARIABLES,
    selfUpdateGuards: ["AGY_CLI_DISABLE_AUTO_UPDATE"],
    guards: { NO_COLOR: "1", AGY_CLI_DISABLE_AUTO_UPDATE: "1" },
    environment: ({ apiKey, googleCloud }) => ({
      ...(apiKey === undefined ? {} : { GEMINI_API_KEY: apiKey }),
      ...(googleCloud === undefined
        ? {}
        : {
            GOOGLE_CLOUD_PROJECT: googleCloud.project,
            GOOGLE_CLOUD_LOCATION: googleCloud.location,
          }),
    }),
    // Google's ACP guide: `--process-per-session` serves each session from an
    // isolated worker and is required for HTTP MCP servers the client
    // configures, which is how Octant offers its tools; `--disable-telemetry`
    // is the CLI's own telemetry switch, so it follows the launch's telemetry
    // channel as other agents' telemetry guards do.
    args: ({ ownChannels }) => [
      "acp",
      "--process-per-session",
      ...(ownChannels?.telemetry === true ? [] : ["--disable-telemetry"]),
    ],
    managedFiles: () => [],
    readsLoginKeychain: true,
    // The CLI keeps its settings, conversations, instructions and skills
    // under ~/.gemini and loads all of them, as it does on its own.
    hostAuthentication: {
      kind: "directory",
      defaultPath: join(homedir(), ".gemini"),
      loginHint:
        "Run agy (or agy acp --login) in your terminal and sign in with your Google account, then retry.",
      environment: (path) => ({ GEMINI_HOME: path }),
    },
    confinement: { kind: "deny-default-seatbelt" },
  },
};

/**
 * Per-agent environment variables that relocate configuration, state, or
 * session history or supply ambient account credentials, and must therefore
 * never leak from the host environment into a `"isolated-account"` launch.
 */
const ISOLATED_ACP_ACCOUNT_VARIABLE_PATTERNS: Readonly<Record<AcpAgentKind, RegExp>> = {
  kilo: /^(?:KILO_CONFIG|KILO_CONFIG_DIR|KILO_CONFIG_CONTENT|KILO_DATA_DIR|KILO_ACCOUNT_BACKEND|KILO_ACCOUNT_DIR|KILO_TEST_HOME|KILO_CLI_UTS_ENVIRONMENT|KILO_API_KEY|KILOCODE_TOKEN)$/iu,
  devin: /^(?:DEVIN_SESSIONS_DIR|DEVIN_CONFIG_DIR|DEVIN_API_KEY|DEVIN_TOKEN|WINDSURF_API_KEY)$/iu,
  "mistral-vibe": /^(?:VIBE_HOME|MISTRAL_API_KEY)$/iu,
  "kimi-code":
    /^(?:KIMI_CODE_HOME|KIMI_SHARE_DIR|KIMI_CODE_OAUTH_HOST|KIMI_OAUTH_HOST|KIMI_MODEL_NAME|KIMI_MODEL_API_KEY|KIMI_CODE_BASE_URL|KIMI_API_KEY|MOONSHOT_API_KEY)$/iu,
  grok: /^(?:GROK_HOME|GROK_AUTH|GROK_AUTH_PATH|GROK_AUTH_PROVIDER_COMMAND|GROK_OIDC_ISSUER|GROK_OIDC_CLIENT_ID|XAI_API_KEY|GROK_API_KEY|GROK_CODE_XAI_API_KEY|CURSOR_API_KEY|CURSOR_AUTH_TOKEN)$/iu,
  goose: /^(?:GOOSE_PATH_ROOT)$/iu,
  glm: /^(?:ACP_GLM_SESSION_DIR|Z_AI_API_KEY|ZAI_API_KEY|GLM_API_KEY)$/iu,
  gemini:
    /^(?:GEMINI_CLI_HOME|GEMINI_API_KEY|GEMINI_CLI_SYSTEM_SETTINGS_PATH|GEMINI_CLI_SYSTEM_DEFAULTS_PATH|GOOGLE_API_KEY|GOOGLE_APPLICATION_CREDENTIALS|GOOGLE_CLOUD_PROJECT|GOOGLE_CLOUD_LOCATION|GOOGLE_GENAI_USE_VERTEXAI|GOOGLE_GENAI_USE_GCA|CLOUDSDK_CONFIG)$/iu,
  copilot: /^(?:COPILOT_HOME|COPILOT_GITHUB_TOKEN)$/iu,
  cline: /^(?:CLINE_DATA_DIR|CLINE_DIR|CLINE_API_KEY)$/iu,
  qwen: /^(?:QWEN_HOME|QWEN_RUNTIME_DIR|OPENAI_API_KEY|DASHSCOPE_API_KEY|QWEN_API_KEY)$/iu,
  fx: /^(?:AI_GATEWAY_API_KEY)$/iu,
  antigravity: /^(?:AGY_|GEMINI_|GOOGLE_|CLOUDSDK_|GCLOUD_|GCP_)/iu,
};

/** Shared Grok Build account-selection and credential variable pattern. */
export const GROK_ACCOUNT_VARIABLE_PATTERN = ISOLATED_ACP_ACCOUNT_VARIABLE_PATTERNS.grok;

/** The same sign-in, settings and conversation store for the terminal,
 * discovery, session imports, forks and turns. No host keychain grant. */
export function accountAcpProfile(
  kind: AcpAgentKind,
  authentication: AcpAgentAuthentication | undefined,
): AcpProviderProfile {
  const profile = acpProviderProfiles[kind];
  if (kind === "antigravity" && authentication === "isolated-google") {
    const { hostAuthentication: _host, ...process } = profile.process;
    return {
      ...profile,
      unauthenticatedMessage:
        "Sign in to this separate Google account in Providers, then check the connection.",
      process: {
        ...process,
        readsLoginKeychain: false,
        sessionsFollowHome: true,
        excludesAccountVariable: (name) =>
          /^(?:AGY_|GEMINI_|GOOGLE_|CLOUDSDK_|GCLOUD_|GCP_|HOME$|USERPROFILE$|XDG_(?:CONFIG|DATA|CACHE|STATE)_HOME$)/iu.test(
            name,
          ),
        environment: ({ managedHome }) => ({
          HOME: managedHome,
          USERPROFILE: managedHome,
          GEMINI_HOME: join(managedHome, ".gemini"),
          // Current releases use the CLI-wide switch. Older ACP servers
          // use their own switch. Never let this profile use a shared login.
          AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true",
          AGY_ACP_FORCE_FILE_STORAGE: "1",
        }),
        args: (input) => [
          ...process.args(input),
          "--gemini-dir",
          join(input.managedHome, ".gemini"),
        ],
      },
    };
  }
  if (authentication !== "isolated-account") return profile;
  const { hostAuthentication, ...process } = profile.process;
  const inheritedExcluded = process.excludesAccountVariable;
  const kindAccountVariablePattern = ISOLATED_ACP_ACCOUNT_VARIABLE_PATTERNS[kind];
  const withoutKey = process.environment({
    managedHome: "/octant-probe",
    executionPolicy: "plan",
  });
  const withKey = process.environment({
    managedHome: "/octant-probe",
    executionPolicy: "plan",
    apiKey: "octant-probe",
  });
  const hostAuthEnvVars = new Set<string>(
    [
      ...(hostAuthentication?.kind === "directory" && hostAuthentication.environment !== undefined
        ? Object.keys(hostAuthentication.environment(hostAuthentication.defaultPath))
        : []),
      ...Object.keys(withKey).filter((key) => !(key in withoutKey)),
    ].map((key) => key.toUpperCase()),
  );
  return {
    ...profile,
    // Login and later token refresh must reach the same service. These additions
    // apply only to the separate account, never to unrelated agents or Projects.
    ...(kind === "kilo" ? { runtimeHosts: () => ["uts.kiloapps.io"] } : {}),
    ...(kind === "devin" ? { runtimeHosts: () => ["server.codeium.com"] } : {}),
    ...(kind === "kimi-code" ? { runtimeHosts: () => ["auth.kimi.ai", "api.kimi.ai"] } : {}),
    unauthenticatedMessage: supportsIsolatedAcpSignIn(kind, platform())
      ? "Sign in to this separate account in Providers, then check the connection."
      : "Use the sign-in command for this separate account in Providers, then check the connection.",
    process: {
      ...process,
      readsLoginKeychain: false,
      sessionsFollowHome: true,
      ...(kind === "kimi-code" ? { isolatedSetupDirectory: ".kimi-code" } : {}),
      ...(kind === "grok" ? { isolatedSetupDirectory: ".grok" } : {}),
      excludesAccountVariable: (name) =>
        hostAuthEnvVars.has(name.toUpperCase()) ||
        inheritedExcluded?.(name) === true ||
        kindAccountVariablePattern.test(name) ||
        /^(?:HOME|USERPROFILE|XDG_(?:CONFIG|DATA|CACHE|STATE)_HOME)$/iu.test(name),
      environment: (input) => ({
        ...process.environment(input),
        HOME: input.managedHome,
        USERPROFILE: input.managedHome,
        XDG_CONFIG_HOME: join(input.managedHome, ".config"),
        XDG_DATA_HOME: join(input.managedHome, ".local", "share"),
        XDG_STATE_HOME: join(input.managedHome, ".local", "state"),
        XDG_CACHE_HOME: join(input.managedHome, ".cache"),
        ...(kind === "gemini" ? { GEMINI_CLI_HOME: input.managedHome } : {}),
        ...(kind === "copilot" ? { COPILOT_HOME: join(input.managedHome, ".copilot") } : {}),
        ...(kind === "kimi-code" ? { KIMI_CODE_HOME: join(input.managedHome, ".kimi-code") } : {}),
        ...(kind === "grok" ? { GROK_HOME: join(input.managedHome, ".grok") } : {}),
        ...(kind === "cline" ? { CLINE_DATA_DIR: join(input.managedHome, ".cline", "data") } : {}),
        ...(kind === "qwen" ? { QWEN_HOME: join(input.managedHome, ".qwen") } : {}),
      }),
    },
  };
}

export const acpProviderProfiles: Readonly<
  Record<Exclude<AcpProviderKind, "acp-agent">, AcpProviderProfile>
> = {
  opencode: opencodeProfile,
  kilo: kiloProfile,
  devin: devinProfile,
  "mistral-vibe": vibeProfile,
  "kimi-code": kimiProfile,
  grok: grokProfile,
  goose: gooseProfile,
  glm: glmProfile,
  gemini: geminiProfile,
  copilot: copilotProfile,
  cline: clineProfile,
  qwen: qwenProfile,
  fx: fxProfile,
  antigravity: antigravityProfile,
};

/**
 * Whether a runtime's release keeps its pinned usage reading unverified: a
 * release newer than the one Octant reviewed it on. The spend ceiling reads
 * it for unreported turns run below Full access while such a release still
 * read usage at Full access only.
 */
export function acpUsageUnverified(
  driverKind: ProviderDriverKind,
  version: string | undefined,
): boolean {
  const profiles: Readonly<Partial<Record<ProviderDriverKind, AcpProviderProfile>>> =
    acpProviderProfiles;
  return acpReleaseClaim(profiles[driverKind]?.usageVersions, version) === "unverified";
}

export function isAcpProviderKind(kind: ProviderDriverKind): kind is AcpProviderKind {
  return kind === "acp-agent" || kind in acpProviderProfiles;
}
