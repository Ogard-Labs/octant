import { agentStoppedEarly } from "@octant/domain/turn-outcome-words";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { githubLaunchEnvironment } from "../github/ghProfileEnvironment";
import type { SandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep, win32 } from "node:path";
import {
  CODEX_BLOCKABLE_TOOLS,
  mcpServerTool,
  planReadOnlyToolServers,
  projectCodeEntries,
  providerOwnMemoryLaunches,
} from "@octant/domain";
import { maskAgentMentions } from "@octant/domain/agent-mentions";
import {
  decodeProviderFailure,
  decodeProviderProbeResult,
  decodeProviderServiceLimits,
  MAX_PROVIDER_ATTACHMENTS,
  MAX_PROVIDER_CONTEXT_BLOCKS,
  OCTANT_ASK_USER_TOOL,
  type CorrelationId,
  type PermissionPersistence,
  ProviderExecutionPolicy,
  type ProviderFailure,
  type ProviderAccountAuthentication,
  type ProviderCapabilities,
  type ProviderContextBlock,
  type ProviderInstanceId,
  type ProviderMention,
  type ProviderModel,
  type ProviderModelOptionValues,
  type ProviderNativeSetup,
  type ProviderProbeResult,
  type ProviderRuntimeEvent,
  type ProviderRateLimitWindow,
  type ProviderServiceLimits,
  type ProviderResumeCursor,
  type ProviderSessionId,
  type ProviderToolDefinition,
  type ProviderTurnInput,
  type UtcTimestamp,
  type ProviderApprovalCall,
  type ProviderChildUsage,
} from "@octant/contracts";
import { reportedChildUsage } from "@octant/provider-sdk/child-observations";
import type {
  ProviderAcquireInput,
  ProviderServerPlacement,
  ProviderCompactionPoint,
  ProviderConnection,
  ProviderDriver,
  ProviderOwnChannels,
  ProviderSessionCompaction,
  ProviderSessionForkRequest,
  ProviderSessionOwnership,
} from "@octant/provider-sdk/driver";
import type { ProviderContextFactsSource } from "@octant/provider-sdk/context-facts";
import {
  attachmentMediaTypeToModality,
  isOctantInstructionContext,
  isStandingProviderContext,
  PROVIDER_CONTEXT_RESTATED,
  providerContextIdentity,
  renderOctantInstructions,
  renderProviderContextSections,
  renderProviderTurnPrompt,
  unsupportedThreadCapabilities,
  validateFolderlessTurnInput,
} from "@octant/provider-sdk/thread-conformance";
import { Cause, Effect, Exit, Option, Queue, Scope, Stream } from "effect";
import {
  APP_DECLINED,
  appApprovalResult,
  codexAccountWindowStatus,
  mapCodexMessage,
  mapCodexReviewNote,
  mapCodexSubagentCall,
  mapCodexSubagentRequest,
  mapCodexSubagentWebSearch,
  noteCodexFileChange,
  type CodexSubagentCall,
  type CodexEventContext,
  type CodexMappedMessage,
  type CodexPendingApproval,
  type CodexPendingQuestion,
} from "./codexEventMapper";
import { answerProviderQuestionnaire } from "./providerQuestionnaire";
import { MAX_JUDGED_ENTRIES, providerApprovalCall } from "./providerApprovalCall";
import { launchOwnChannels } from "./providerOwnChannels";
import type { ProviderCredentialResolver } from "./credentialBrokerClient";
import { isAtLeastRelease } from "./releaseVersion";
import { secretGuardEntries, threadSecretGuardEntries } from "../process/secretGuard";
import {
  codexWindowsStrictProfile,
  WINDOWS_STRICT_CODEX_SANDBOX_SETUP_REFUSAL,
  WINDOWS_STRICT_CODEX_SANDBOX_UNSUPPORTED_REFUSAL,
} from "./codexWindowsStrictSandbox";
import { makeCodexNativeSessions } from "./codexNativeSessions";
import {
  codexRunsNativeSandbox,
  type CodexAppServerConnection,
  type CodexLaunchAuthority,
  type CodexProcessPort,
} from "./codexProcess";
import {
  codexBedrockSignIn,
  codexConfiguresBedrock,
  codexProviderCredential,
  codexSelectedProviderConfig,
  type CodexBedrockSignIn,
  type CodexProviderCredential,
} from "./codexProviderCredential";
import {
  decodeAccountRateLimitsReadResult,
  decodeAccountReadResult,
  decodeConfigReadResult,
  decodeModelListResult,
  decodePluginInstalledResult,
  decodeReviewStartResult,
  decodeSkillsListResult,
  decodeThreadForkResult,
  decodeThreadListResult,
  decodeThreadReadResult,
  decodeThreadTurnsReadResult,
  decodeWindowsSandboxReadinessResult,
  type CodexThreadTurnsReadResult,
  decodeThreadResumeResult,
  decodeThreadStartResult,
  decodeThreadCompactStartResult,
  decodeThreadInjectItemsResult,
  decodeTurnInterruptResult,
  decodeTurnStartResult,
  decodeTurnSteerResult,
  type CodexAccountReadResult,
  type CodexWindowsSandboxReadinessResult,
  type CodexConfigReadResult,
  type CodexDynamicToolSpec,
  type CodexModelListResult,
  type CodexPluginInstalledResult,
  type CodexRpcId,
  type CodexRateLimitsReadResult,
  type CodexReviewStartResult,
  type CodexServerMessage,
  type CodexSkillsListResult,
  type CodexStoredThread,
  type CodexThreadListResult,
  type CodexThreadResult,
  type CodexTurnResult,
  type CodexTurnSteerResult,
  isUnmodeledThreadItem,
} from "./codexProtocol";
import { CodexRpcClientFailure } from "./codexRpcClient";
import { codexPromptPrediction } from "./codexPromptPrediction";
import { modelEvidenceFromObservedState } from "./providerContextFacts";
import type {
  ProviderDriverRuntimeRegistry,
  ProviderRuntimeRegistry,
} from "./providerRuntimeRegistry";
import { rateLimitWindowId } from "./rateLimitWindowIdentity";
import { providerResumeBinding, resumeBindingRefuses } from "./resumeBinding";

export interface CodexThreadStartInput {
  readonly cwd: string;
  readonly model: string;
  readonly approvalPolicy: "never" | "on-request" | "untrusted";
  /** Codex's built-in sandbox mode; absent when `permissions` names a profile instead. */
  readonly sandbox?: "danger-full-access" | "workspace-write" | "read-only";
  /** A permissions profile the thread's `config` defines, in place of `sandbox`. */
  readonly permissions?: string;
  /**
   * Who answers approval requests: the host (`user`) or the harness's own
   * reviewer (`auto_review`). Always sent, never omitted — Codex
   * documents this as an override for "this thread and subsequent turns", so
   * leaving it out keeps whatever the thread was last told, and a thread that
   * once delegated would go on delegating after taint or after the user turned
   * it off.
   */
  readonly approvalsReviewer: "auto_review" | "user";
  /** app-server `thread/start` `serviceTier`: the model's declared speed tier. */
  readonly serviceTier?: string;
  /**
   * app-server config overrides: `model_reasoning_effort` carries the reasoning
   * selection, every thread carries its Project skills switched off, and a
   * folder or text thread carries its mode's overrides.
   */
  readonly config?: CodexThreadConfig;
  /** An empty list gives the thread no execution environment (Chat). */
  readonly environments?: readonly [];
  readonly dynamicTools?: readonly CodexDynamicToolSpec[];
  /** Kept out of Codex's saved threads; the thread a review runs on. */
  readonly ephemeral?: true;
}

/** What Codex's own review looks at (`ReviewTarget` in codex-rs `v2/review.rs`). */
export type CodexReviewTarget =
  | { readonly type: "uncommittedChanges" }
  | { readonly type: "custom"; readonly instructions: string };

/**
 * The review a prompt asks for, when it is Codex's `/review` command: with no
 * text after the name, the working tree's uncommitted changes, as Codex's own
 * default; otherwise the text as the review's instructions.
 */
export function codexReviewRequest(prompt: string): CodexReviewTarget | undefined {
  const match = /^\/review(?:\s+([\s\S]*))?$/u.exec(prompt.trim());
  if (match === null) return undefined;
  const instructions = match[1]?.trim() ?? "";
  return instructions.length === 0
    ? { type: "uncommittedChanges" }
    : { type: "custom", instructions };
}

/** Codex's `/review`, listed among the provider's commands in every composer. */
const CODEX_REVIEW_COMMAND = {
  name: "review",
  description: "Codex reviews this checkout and reports its findings",
  argumentHint: "[what to review]",
} as const;

export interface CodexThreadConfig {
  readonly model_reasoning_effort?: string;
  readonly "features.shell_tool"?: false;
  readonly "features.unified_exec"?: false;
  readonly "features.view_image"?: false;
  readonly "features.plugins"?: false;
  readonly "features.apps"?: false;
  /**
   * The person's compaction point for this thread, in tokens: Codex compacts
   * once the context passes it, mid-turn too. Passed in the thread's own
   * config, never written to the account's `config.toml`.
   */
  readonly model_auto_compact_token_limit?: number;
  /** Background compaction; see {@link codexBackgroundCompaction}. */
  readonly "features.async_compaction"?: true;
  readonly suppress_unstable_features_warning?: true;
  readonly mcp_servers?: Readonly<
    Record<string, { readonly enabled: false } | { readonly disabled_tools: ReadonlyArray<string> }>
  >;
  /** Codex's own web search, switched off unless the session's native setup has it on. */
  readonly web_search?: "disabled";
  readonly skills?: {
    readonly config: ReadonlyArray<{ readonly path: string; readonly enabled: false }>;
  };
  /**
   * The active permissions profile in `config`, paired with `permissions`:
   * codex-cli 0.172.0 reloads a thread's `config` overrides on their own during
   * workspace routing at turn time and rejects `[permissions]` without
   * `default_permissions` (`failed to load workspace requirements: invalid input
   * parameter`), even when `thread/start` and `turn/start` pass `permissions`.
   */
  readonly default_permissions?: string;
  /** Codex's permissions profiles, by name; see {@link codexNativePermissionProfile}. */
  readonly permissions?: Readonly<Record<string, CodexPermissionProfile>>;
  /** Codex's own trust record for a Project folder; see {@link codexProjectTrustConfig}. */
  readonly projects?: Readonly<Record<string, { readonly trust_level: "trusted" }>>;
}

/** A Codex permissions profile (`[permissions.<name>]` in codex-rs `permissions_toml.rs`). */
export interface CodexPermissionProfile {
  readonly extends: ":workspace";
  readonly filesystem: Readonly<Record<string, "write" | "deny">>;
  readonly network?: { readonly enabled: true };
}

export interface CodexThreadResumeInput {
  readonly threadId: string;
  readonly config?: CodexThreadConfig;
  /** The permissions profile the resumed thread runs under, which its `config` defines. */
  readonly permissions?: string;
  /** Leaves the thread's stored turns out of the answer; see {@link CODEX_RESUME_WITHOUT_TURNS_RELEASE}. */
  readonly excludeTurns?: true;
}

/**
 * Chat has no shell, so a text thread starts with Codex's shell tools
 * switched off rather than offered and asked about. Declining `command`
 * approvals alone is not enough: measured against codex-cli 0.155.1 under the
 * read-only sandbox, `echo` ran with no approval request at all, because a
 * command that only reads never escalates. With both features off the same
 * request answered that it had no shell, while a patch edit still raised
 * `item/fileChange/requestApproval`. A thread does not keep these overrides
 * across `thread/resume`, so they are sent there too. Work keeps the shell at
 * its level, as Code does.
 */
const CODEX_SHELL_OFF_CONFIG = {
  "features.shell_tool": false,
  "features.unified_exec": false,
} as const satisfies CodexThreadConfig;

/**
 * Chat has no filesystem or shell authority, but Codex's read-only sandbox
 * still reads the whole disk: measured against codex-cli 0.159.2, a folderless turn
 * in its scratch directory ran `ls` and `cat` on another repository and read
 * the user's Codex memories without asking, because reads never escalate. A
 * text thread therefore gets no execution environment at all (`environments:
 * []` on the thread and on every turn), which removes the shell, `apply_patch`,
 * and `view_image` together. The feature overrides say the same thing to a
 * CLI that ignores `environments`, and switching plugins and apps off removes
 * the user's own plugin tools, which on that host included a computer-use MCP
 * server. Like Work's, these overrides are forgotten on a plain resume.
 *
 * The user's own MCP servers are a separate door: in the same measurement the
 * model reached a `node_repl` server from `~/.codex/config.toml` through its
 * `exec` tool and read the other repository with `fs.readdir`, with no
 * environment and no approval. No setting switches every configured server
 * off, and `mcp_servers = {}` merges into the user's table rather than
 * replacing it, so each server the effective config names is switched off by
 * name (see `codexFolderlessThreadConfig`).
 */
const CODEX_FOLDERLESS_CONFIG = {
  ...CODEX_SHELL_OFF_CONFIG,
  "features.view_image": false,
  "features.plugins": false,
  "features.apps": false,
} as const satisfies CodexThreadConfig;

/**
 * A text thread whose person let Codex use their own tool servers: still no
 * execution environment, shell, or image view, but the person's MCP servers,
 * plugins, and apps stay as their Codex config has them. Those run with their
 * own reach, which Chat's no-filesystem rule does not cover, and the switch
 * says so.
 */
const CODEX_FOLDERLESS_OWN_TOOL_SERVERS_CONFIG = {
  ...CODEX_SHELL_OFF_CONFIG,
  "features.view_image": false,
} as const satisfies CodexThreadConfig;

/**
 * Codex's built-in web search runs only where the session's native setup has
 * `webTools` on: left unset, Codex searches by default, so a session whose
 * person or account turned web tools off would still search. Read from the codex-cli 0.169.0 source: the `web_search` config key
 * (disabled, cached, indexed, or live) wins over the legacy feature flags,
 * defaults to cached when unset, and `disabled` leaves out both the hosted
 * search tool and the standalone `web.run` tool; a managed requirement always
 * accepts `disabled`. Like the other overrides it is forgotten on a plain
 * resume, so it is sent on every start and resume.
 */
const CODEX_WEB_SEARCH_OFF_CONFIG = {
  web_search: "disabled",
} as const satisfies CodexThreadConfig;

/**
 * Codex's own subagents run once the person let Codex run them, at every
 * level. Read from the codex-cli 0.164.0 source: a spawned agent copies its
 * parent turn's approval policy, reviewer, working directory, and permission
 * profile, inherits its app tools, and the app-server attaches every new agent
 * thread to each connected client, so its approval and app-tool requests
 * reach Octant on the child's own thread id. The driver answers them as the
 * parent's own.
 */
function codexRunsOwnSubagents(input: {
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly nativeSetup?: ProviderNativeSetup;
}): boolean {
  return input.nativeSetup?.subagents === true;
}

/**
 * A text thread's overrides: `CODEX_FOLDERLESS_CONFIG` plus every MCP server in the
 * effective config at `cwd`, switched off by name. The names go in a nested
 * table rather than dotted keys, which would split a server named with a dot.
 * A text thread whose servers cannot be listed does not start.
 */
function codexFolderlessThreadConfig(
  client: CodexClientPort,
  cwd: string,
): Effect.Effect<CodexThreadConfig, ProviderFailure> {
  return request(() => client.configRead({ cwd })).pipe(
    Effect.map((result) => ({
      ...CODEX_FOLDERLESS_CONFIG,
      mcp_servers: Object.fromEntries(
        Object.keys(result.config.mcp_servers ?? {}).map((name) => [
          name,
          { enabled: false } as const,
        ]),
      ),
    })),
  );
}

/**
 * A Plan thread's overrides: every MCP server in the effective config at
 * `cwd` switched off by name, except the ones the person marked "Read-only —
 * allowed with Plan access" (`planReadOnlyToolServers`). Plan leaves the account's
 * tool servers off because their tools can write, and Codex has no setting
 * that switches every server off at once (see `CODEX_FOLDERLESS_CONFIG`). A Plan
 * thread whose servers cannot be listed does not start.
 */
function codexPlanThreadConfig(
  client: CodexClientPort,
  cwd: string,
  allowed: ReadonlyArray<string>,
): Effect.Effect<CodexThreadConfig, ProviderFailure> {
  return request(() => client.configRead({ cwd })).pipe(
    Effect.map((result) => {
      const withheld = Object.keys(result.config.mcp_servers ?? {}).filter(
        (name) => !allowed.includes(name),
      );
      return withheld.length === 0
        ? {}
        : {
            mcp_servers: Object.fromEntries(
              withheld.map((name) => [name, { enabled: false } as const]),
            ),
          };
    }),
  );
}

/**
 * The person's blocked tools laid over a thread's overrides. Codex's shell,
 * image view and web search each have a switch of their own; a blocked tool
 * of one of the person's MCP servers goes in that server's `disabled_tools`,
 * named only for a server the effective config at `cwd` has, because a
 * partial entry for a server it lacks would be read as a new, broken server.
 * A server the person turned off for Octant is switched off whole, by the same
 * rule. A server already switched off stays off. Any other name is refused rather
 * than run: Settings refuses it when added, so only an older list reaches
 * here with one.
 */
function codexBlockedToolsConfig(
  client: CodexClientPort,
  cwd: string,
  config: CodexThreadConfig,
  blocked: ReadonlyArray<string>,
  serversOff: ReadonlyArray<string>,
): Effect.Effect<CodexThreadConfig, ProviderFailure> {
  if (blocked.length === 0 && serversOff.length === 0) return Effect.succeed(config);
  let next: CodexThreadConfig = config;
  const serverTools = new Map<string, Array<string>>();
  for (const tool of blocked) {
    if (tool === "shell") next = { ...next, ...CODEX_SHELL_OFF_CONFIG };
    else if (tool === "view_image") next = { ...next, "features.view_image": false };
    else if (tool === "web_search") next = { ...next, ...CODEX_WEB_SEARCH_OFF_CONFIG };
    else {
      const named = mcpServerTool(tool);
      if (named === undefined) {
        return Effect.fail(
          failure(
            "unsupported",
            `Codex cannot block ${tool}; it blocks ${CODEX_BLOCKABLE_TOOLS.join(", ")} and MCP server tools. Remove it in Settings › Permissions › Blocked tools.`,
          ),
        );
      }
      serverTools.set(named.server, [...(serverTools.get(named.server) ?? []), named.tool]);
    }
  }
  if (serverTools.size === 0 && serversOff.length === 0) return Effect.succeed(next);
  const settled = next;
  return request(() => client.configRead({ cwd })).pipe(
    Effect.map((result) => {
      const configured = result.config.mcp_servers ?? {};
      const servers = { ...settled.mcp_servers };
      for (const server of serversOff) {
        if (Object.hasOwn(configured, server)) servers[server] = { enabled: false };
      }
      for (const [server, tools] of serverTools) {
        if (!Object.hasOwn(configured, server)) continue;
        const current = servers[server];
        if (current !== undefined && "enabled" in current) continue;
        // The override replaces the server's `disabled_tools`, so the
        // person's own list is kept beside Octant's blocks; a tool they
        // switched off in Codex never comes back on.
        const own = ownDisabledTools(configured[server]);
        servers[server] = { disabled_tools: [...new Set([...own, ...tools])] };
      }
      return Object.keys(servers).length === 0 ? settled : { ...settled, mcp_servers: servers };
    }),
  );
}

/** The tools a server's own Codex config switches off, read as untrusted input. */
function ownDisabledTools(server: unknown): ReadonlyArray<string> {
  if (typeof server !== "object" || server === null) return [];
  const listed: unknown = Reflect.get(server, "disabled_tools");
  return Array.isArray(listed)
    ? listed.filter((tool): tool is string => typeof tool === "string")
    : [];
}

/**
 * The `skills/list` scopes whose skills do not come from the Project: the
 * user's own (`$CODEX_HOME/skills`, `~/.agents/skills`), Codex's bundled ones,
 * and the administrator's. Any other scope, including one a later release
 * adds, is treated as the Project's and switched off.
 */
const CODEX_SKILL_SCOPES_OUTSIDE_THE_PROJECT = new Set(["user", "system", "admin"]);

/** The first release that loads a Project's skills by itself (see below). */
const CODEX_PROJECT_SKILLS_RELEASE = [0, 66, 0] as const;
/** The first release that reads `skills.config` rules from a thread's `config`. */
const CODEX_THREAD_SKILL_RULES_RELEASE = [0, 108, 0] as const;

/**
 * Codex loads every `.agents/skills` package in the folders from the
 * repository root down to `cwd` by itself, as `scope: "repo"`, enabled, so a
 * Project skill reached a turn without Octant's review, trust and enable
 * steps. Measured against codex-cli 0.162.1 with `skills/list`: no setting
 * stops that discovery. `features.skip_host_skill_discovery` is ignored by the
 * app-server, `project_root_markers = []` still scans `cwd`, and a
 * `skills.config` rule matches only one skill's exact name or `SKILL.md` path.
 * So each Project skill found at `cwd` is switched off by its path; a name
 * would also switch off a user skill of the same name. The listing bypasses
 * Codex's cache because a skill added since the last listing would otherwise
 * be missed. A package Codex could not load at listing time is switched off
 * too: it is reported only by path, with no scope, and a read that failed
 * once (codex-cli 0.162.1 reports a malformed `SKILL.md` the same way) could
 * succeed on the next turn. A thread whose skills cannot be listed does not
 * start.
 *
 * The rules hold for the thread as started or resumed: a skill created in the
 * Project later is enabled from the next turn until the thread is resumed.
 *
 * Older releases, read at their source tags: `rust-v0.66.0` is the first to
 * load a Project's skills by itself (`.codex/skills` at the repository root,
 * behind a `skills` feature that is on by default from 0.79.0 and always on
 * from 0.80.0; `.agents/skills` from 0.94.0). `skills/list` arrived in 0.73.0
 * and `skills.config` path rules in 0.88.0, but until 0.108.0 those rules were
 * read from the user's own config file only, never from a thread's `config`.
 * A release from 0.66.0 up to 0.108.0 therefore refuses every thread. One
 * older than 0.66.0 loads no Project skill and has no `skills/list`, so a
 * method-not-found answer there leaves nothing to switch off.
 */
function codexProjectSkillsConfig(
  client: CodexClientPort,
  version: string,
  cwd: string,
): Effect.Effect<CodexThreadConfig["skills"], ProviderFailure> {
  const projectSkillsOff = (result: CodexSkillsListResult) => ({
    config: result.data.flatMap((entry) =>
      [
        ...entry.skills.filter((skill) => !CODEX_SKILL_SCOPES_OUTSIDE_THE_PROJECT.has(skill.scope)),
        ...entry.errors,
      ].map((skill) => ({ path: skill.path, enabled: false as const })),
    ),
  });
  if (isAtLeastRelease(version, CODEX_THREAD_SKILL_RULES_RELEASE)) {
    return request(() => client.skillsList({ cwds: [cwd], forceReload: true })).pipe(
      Effect.map(projectSkillsOff),
    );
  }
  if (isAtLeastRelease(version, CODEX_PROJECT_SKILLS_RELEASE)) {
    return Effect.fail(
      failure(
        "incompatible",
        `Codex ${version} loads a Project's skills by itself and cannot switch them off for a thread. Update Codex to 0.108.0 or later.`,
      ),
    );
  }
  return Effect.tryPromise({
    try: () => client.skillsList({ cwds: [cwd], forceReload: true }),
    catch: (error) => error,
  }).pipe(
    Effect.map(projectSkillsOff),
    Effect.catch((error) =>
      error instanceof CodexRpcClientFailure &&
      error.kind === "remote" &&
      error.remoteCode === -32601
        ? Effect.succeed(undefined)
        : Effect.fail(providerFailure(error)),
    ),
  );
}

export type CodexTurnInputItem =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly url: string }
  /** One of Codex's skills, by the `SKILL.md` path its `skills/list` reported. */
  | { readonly type: "skill"; readonly name: string; readonly path: string }
  /** A plugin, as `plugin://<name>@<marketplace>`. */
  | { readonly type: "mention"; readonly name: string; readonly path: string };

/** One entry of `turn/start.additionalContext`, rendered by Codex under a tag named by its key. */
export interface CodexAdditionalContextEntry {
  /** `application` becomes a developer message; `untrusted` a user message tagged as external. */
  readonly kind: "application" | "untrusted";
  readonly value: string;
}

export interface CodexTurnStartInput {
  readonly threadId: string;
  readonly input: readonly CodexTurnInputItem[];
  /**
   * Octant's context for this turn, apart from the person's request. Codex
   * places each entry ahead of the request as its own message and records it
   * in the thread's history, so the request reads as typed in Codex's own
   * transcript and thread titles.
   */
  readonly additionalContext?: Readonly<Record<string, CodexAdditionalContextEntry>>;
  /** Restated per turn, because a turn without it falls back to the thread's. */
  readonly environments?: readonly [];
  readonly approvalPolicy: "never" | "on-request" | "untrusted";
  readonly sandboxPolicy?:
    | { readonly type: "dangerFullAccess" }
    | {
        readonly type: "workspaceWrite";
        readonly writableRoots?: ReadonlyArray<string>;
        readonly networkAccess?: boolean;
      }
    | { readonly type: "readOnly"; readonly networkAccess?: boolean }
    | { readonly type: "externalSandbox"; readonly networkAccess: "restricted" | "enabled" };
  /** A permissions profile the thread's config defines, in place of `sandboxPolicy`. */
  readonly permissions?: string;
  readonly approvalsReviewer: "auto_review" | "user";
  /**
   * The thread's current model and reasoning effort, restated per turn once a
   * resumed session has moved to a model other than the one Codex recorded.
   * `thread/resume` takes no model; `turn/start` documents `model` and
   * `effort` as overrides for this turn and subsequent ones.
   */
  readonly model?: string;
  readonly effort?: string;
  /** Codex's own collaboration mode (see {@link codexCollaborationMode}). */
  readonly collaborationMode?: CodexCollaborationMode;
}

/**
 * `turn/start.collaborationMode`, an experimental field the connection opts
 * into at `initialize`. It takes precedence over `model` and `effort`, so it
 * restates both; `developer_instructions: null` asks for the mode's built-in
 * instructions (`TurnStartParams` in codex-rs `app-server-protocol` at
 * `rust-v0.169.0`, present since `rust-v0.155.1`).
 */
export interface CodexCollaborationMode {
  readonly mode: "plan" | "default";
  readonly settings: {
    readonly model: string;
    readonly reasoning_effort: string | null;
    readonly developer_instructions: null;
  };
}

/**
 * The collaboration mode a session's turns carry. A Plan session runs in
 * Codex's own Plan mode: Codex plans as it does on its own, proposes its plan
 * as a plan item, and may ask the person through its question form. Plan's
 * read-only sandbox and declined approvals are unchanged by it, since Codex's
 * mode only instructs the model. Codex keeps a mode for the thread's later
 * turns, so a session outside Plan on a thread that recorded Plan names the
 * default mode; any other session sends none and runs as it did before.
 */
export function codexCollaborationMode(
  policy: ProviderExecutionPolicy,
  thread: Pick<CodexThreadResult, "reasoningEffort" | "collaborationMode">,
  model: string,
  turnOverrides?: Pick<CodexTurnStartInput, "model" | "effort">,
): CodexCollaborationMode | undefined {
  if (policy !== "plan" && thread.collaborationMode?.mode !== "plan") return undefined;
  return {
    mode: policy === "plan" ? "plan" : "default",
    settings: {
      model: turnOverrides?.model ?? model,
      reasoning_effort: turnOverrides?.effort ?? thread.reasoningEffort ?? null,
      developer_instructions: null,
    },
  };
}

export interface CodexApprovalResponse {
  readonly providerRequestId: CodexRpcId;
  readonly result: unknown;
}

export interface CodexClientPort {
  predictNextMessage?(
    source: { readonly threadId: string; readonly sourceTurnId: string },
    signal: AbortSignal,
  ): Promise<string | undefined>;
  accountRead(): Promise<CodexAccountReadResult>;
  /**
   * Whether Codex's own Windows sandbox is set up. Optional: a client without
   * it reads as not set up, so Windows Strict refuses rather than guessing.
   */
  windowsSandboxReadiness?(): Promise<CodexWindowsSandboxReadinessResult>;
  rateLimitsRead(): Promise<CodexRateLimitsReadResult>;
  modelList(cursor?: string): Promise<CodexModelListResult>;
  /** Without `cwd`, the effective config of every layer but a Project's. */
  configRead(input: { readonly cwd?: string }): Promise<CodexConfigReadResult>;
  /** With no folder, the account's own skills and Codex's bundled ones. */
  skillsList(input: {
    readonly cwds: readonly [string] | readonly [];
    readonly forceReload?: true;
  }): Promise<CodexSkillsListResult>;
  /** The plugins installed for the account (codex-cli 0.135.0 and later). */
  pluginInstalled?(input: {
    readonly cwds?: readonly [string];
  }): Promise<CodexPluginInstalledResult>;
  /** Stored threads in one folder, newest first; a listing loads none of them. */
  threadList?(input: {
    readonly cwd: string;
    readonly cursor?: string;
    readonly limit: number;
    readonly sortKey: "updated_at";
    readonly archived: false;
    readonly sourceKinds: ReadonlyArray<string>;
  }): Promise<CodexThreadListResult>;
  /** One stored thread, read without loading it. */
  threadRead?(input: {
    readonly threadId: string;
  }): Promise<{ readonly thread: CodexStoredThread }>;
  /** One stored thread with its turns and their items, read without loading it. */
  threadReadTurns?(input: { readonly threadId: string }): Promise<CodexThreadTurnsReadResult>;
  /**
   * Copies a stored thread into a new one through `lastTurnId` (codex-cli
   * 0.143.0 and later). The copy stays loaded in the app-server that made it.
   */
  threadFork?(input: {
    readonly threadId: string;
    readonly lastTurnId: string;
    readonly cwd: string;
    readonly excludeTurns: true;
  }): Promise<CodexThreadResult>;
  threadStart(input: CodexThreadStartInput): Promise<CodexThreadResult>;
  threadResume(input: CodexThreadResumeInput): Promise<CodexThreadResult>;
  turnStart(input: CodexTurnStartInput): Promise<CodexTurnResult>;
  turnSteer?(input: {
    readonly threadId: string;
    readonly expectedTurnId: string;
    readonly input: ReadonlyArray<{
      readonly type: "text";
      readonly text: string;
      readonly text_elements: readonly [];
    }>;
  }): Promise<CodexTurnSteerResult>;
  turnInterrupt(input: { readonly threadId: string; readonly turnId: string }): Promise<void>;
  /** Queues a compaction of the thread, which then runs as a turn of its own. */
  threadCompactStart?(input: { readonly threadId: string }): Promise<void>;
  /** Appends raw messages to a thread's history without starting a turn. */
  threadInjectItems?(input: {
    readonly threadId: string;
    readonly items: ReadonlyArray<CodexInjectedMessage>;
  }): Promise<void>;
  /** Starts Codex's own review on the thread it names, inline. */
  reviewStart?(input: {
    readonly threadId: string;
    readonly target: CodexReviewTarget;
    readonly delivery: "inline";
  }): Promise<CodexReviewStartResult>;
  respondApproval(input: CodexApprovalResponse): Promise<void>;
  respondTool(input: CodexApprovalResponse): Promise<void>;
  subscribe(listener: (message: CodexServerMessage) => void): () => void;
}

export interface CodexDriverOptions {
  readonly sandboxPolicy?: SandboxPolicySelection;
  readonly instanceId: ProviderInstanceId;
  /** The host's platform; defaults to the running one. */
  readonly platform?: NodeJS.Platform;
  readonly binaryPath: string;
  readonly process: CodexProcessPort;
  readonly runtimeRegistry: ProviderDriverRuntimeRegistry;
  readonly clientFactory?: (connection: CodexAppServerConnection) => CodexClientPort;
  readonly permissionPersistence?: () => PermissionPersistence;
  /**
   * The person's current switch for this account's own memory, read when a
   * process is leased. Absent is off.
   */
  readonly ownMemory?: () => boolean;
  /**
   * The account's own MCP servers the person marked "Read-only — allowed in
   * Plan" on this host, read at each Plan start and resume. Absent starts none.
   */
  readonly planMcpServers?: () => ReadonlyArray<string>;
  readonly idleLeaseMs?: number;
  /**
   * Which Codex threads an Octant thread holds, read from the host's journal.
   * Absent, the driver offers none of the person's own sessions.
   */
  readonly sessionOwnership?: ProviderSessionOwnership;
  readonly clock?: () => string;
  /**
   * The host environment the runtime's allowlist is applied to when the
   * active provider's credential is probed. Injectable so the check can be
   * exercised without mutating process.env.
   */
  readonly environment?: NodeJS.ProcessEnv;
  /**
   * The account's Strict launch environment with the host variables the
   * person let through to Codex (the names given) added to the fixed list.
   * Absent, a Strict lease takes `environment`.
   */
  readonly strictEnvironment?: (credentialPassThrough: ReadonlyArray<string>) => NodeJS.ProcessEnv;
  /**
   * The account's launch environment outside Strict: the host's, less
   * Octant's variables. Absent, a lease outside Strict takes `environment`.
   */
  readonly openEnvironment?: () => NodeJS.ProcessEnv;
  readonly credentialResolver?: ProviderCredentialResolver;
  readonly correlationId?: () => string;
  readonly requestId?: () => string;
  readonly taskId?: () => string;
  readonly toolCallId?: () => string;
  readonly jitter?: (baseDelayMs: number) => number;
  readonly sleep?: (milliseconds: number) => Promise<void>;
  /**
   * The protected paths that stay refused at every level on this host (the
   * provider sign-ins), resolved by the host and read at each start and
   * resume. Absent, Codex's own sandbox carries no deny rules.
   */
  readonly protectedSignIns?: () => ReadonlyArray<string>;
}

interface SessionState {
  readonly nativePromptPrediction: boolean;
  predictionSourceTurn?: string;
  readonly sessionId: ProviderSessionId;
  readonly projectRoot: string;
  readonly modelId: string;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly autoApprove: boolean | undefined;
  readonly fullAccessSandbox: boolean | undefined;
  readonly strict: boolean | undefined;
  readonly allowsAppApprovals: boolean;
  /**
   * Whether a secret question Codex asks is shown to the person: a session
   * outside Strict, whose surface (a checkout, folder or text thread, or a subagent
   * of one) answers it masked and keeps the typed value out of every record.
   * A Strict session, or one whose surface never said, refuses it unseen.
   */
  readonly asksSecretQuestions: boolean;
  /** A Stop was asked for, so a runtime that exits now was stopped and did not fail. */
  interruptAsked?: boolean;
  /** The sandbox this session's commands run in; see {@link CodexSessionSandbox}. */
  readonly sandbox: CodexSessionSandbox;
  /** Whether Codex's own sandbox runs under Octant's permissions profile. */
  readonly permissionProfile: boolean;
  readonly threadId: string;
  readonly correlationId: CorrelationId;
  readonly turnOverrides?: Pick<CodexTurnStartInput, "model" | "effort">;
  readonly collaborationMode?: CodexCollaborationMode;
  /**
   * The app tools the thread started with, which Codex keeps for good: a
   * resume that offers others is accepted and ignored (measured on 0.164.0).
   * Undefined when a resumed cursor predates the record.
   */
  readonly carriedTools: ReadonlySet<string> | undefined;
  /** The thread's own config overrides, restated on the thread a review runs on. */
  readonly threadConfig: CodexThreadConfig;
  /** The thread Codex's own review is running on, until that run ends. */
  reviewThreadId?: string | undefined;
  /** What the running review was asked to look at, recorded with its findings. */
  reviewTarget?: CodexReviewTarget | undefined;
  /** The findings the running review reported, once it left review mode. */
  reviewFindings?: string | undefined;
  /** Whether this runtime can add the running review's findings to the session's thread. */
  reviewRecordsFindings?: boolean | undefined;
  activeTurnId?: string;
  outputAccepted: boolean;
  terminal: boolean;
  active: boolean;
  context?: CodexEventContext;
  /**
   * `oneCall` marks an ask that reaches outside the Project's folders, or a
   * file change that names no file: it is answered for that one call, never
   * kept for the session.
   */
  readonly pendingApprovals: Map<string, CodexPendingApproval & { readonly oneCall?: true }>;
  readonly pendingTools: Map<
    string,
    {
      readonly providerRequestId: CodexRpcId;
      readonly controller: AbortController;
      readonly turnId: string;
      /** Sent by one of Codex's own subagents, whose turn outlives this one. */
      readonly fromSubagent?: true;
    }
  >;
  /** The compaction `compact` asked for, until the run that carries it ends. */
  compaction?: CodexPendingCompaction | undefined;
  /**
   * Codex's question set waiting on the person, and the answers given so far
   * by question position. Codex blocks its turn on one set at a time.
   */
  pendingQuestion?:
    | { readonly question: CodexPendingQuestion; readonly answers: Map<number, string> }
    | undefined;
}

interface CodexPendingCompaction {
  /** The run completed its compaction item, so the thread's history was replaced. */
  compacted: boolean;
  readonly settle: (outcome: ProviderSessionCompaction) => void;
}

/**
 * The first release whose `thread/compact/start` request, and the order in
 * which it replaces history and reports the item, were read at its source tag
 * (`rust-v0.162.1`). An older install is not claimed and is refused.
 */
const CODEX_COMPACTION_RELEASE = [0, 162, 1] as const;

export function codexCompactsSessions(version: string): boolean {
  return isAtLeastRelease(version, CODEX_COMPACTION_RELEASE);
}

/**
 * The first release read for background compaction: codex-cli 0.177.4 lists
 * `async_compaction` as an under-development feature (off by default) and
 * accepts it, with `suppress_unstable_features_warning`, as thread config
 * (`codex -c features.async_compaction=true features list` reads it on).
 * Its source (`core/src/session/async_compaction.rs`, rust-v0.177.4) prepares
 * the summary only where the backend offers remote compaction v2, so on any
 * other backend the flag changes nothing and Codex compacts as it always does.
 */
const CODEX_BACKGROUND_COMPACTION_RELEASE = [0, 177, 4] as const;

function codexPreparesCompaction(version: string): boolean {
  return isAtLeastRelease(version, CODEX_BACKGROUND_COMPACTION_RELEASE);
}

/** The first release whose `thread/fork` cuts the copy at a turn (`lastTurnId`). */
const CODEX_FORK_RELEASE = [0, 143, 0] as const;

function codexForksSessions(version: string): boolean {
  return isAtLeastRelease(version, CODEX_FORK_RELEASE);
}

/**
 * The oldest release measured to honor `excludeTurns` on `thread/resume`
 * (codex-cli 0.143.0 and 0.172.0). Without it the answer carries every stored
 * turn in one line, and Octant reads none of them: a thread whose history held
 * a 1.5 MB screenshot answered with 2 MB, past the transport's line bound, so
 * each later message ended as "no longer available for resume".
 */
const CODEX_RESUME_WITHOUT_TURNS_RELEASE = [0, 143, 0] as const;

const capabilities = {
  streaming: "supported",
  resume: "supported",
  interruption: "supported",
  approvals: "supported",
  userQuestions: "supported",
  reasoning: "supported",
  usage: "supported",
  toolActivity: "supported",
  fileChanges: "supported",
  diffs: "supported",
  taskProgress: "supported",
  nativeChildAgents: "unsupported",
  // A thread's config takes the point; probing a version lowers it with compaction.
  compactionPoint: "supported",
  // A thread's config takes the switch; probing a release before 0.177.4 lowers it.
  backgroundCompaction: "supported",
  harnessAutoReview: "supported",
  reviewVerdicts: { allow: "supported", deny: "supported" },
  modelSwitch: "supported",
  // A rewound checkout thread continues Codex's own `thread/fork` copy cut at the
  // last kept turn's anchor (`lastTurnId`, from 0.143.0), leaving the source
  // untouched; probing an older release lowers this to unsupported.
  sessionRollback: "supported",
  // One app-server process serves every thread, so killing it ends them all.
  forceStop: "unsupported",
  // Its app-server speaks over standard streams and carries Octant's tools in
  // its own protocol, so it runs on a server Project's server over SSH.
  serverPlacement: "supported",
  ...unsupportedThreadCapabilities,
  appManagedTools: "supported",
  nativeSetup: {
    // A subagent's requests reach the parent's approval path at every level.
    subagents: "supported",
    // Codex's own web search runs only where the setup has it on; each
    // search marks the thread.
    webTools: "supported",
    skills: "supported",
    toolServers: "supported",
    // The account home's hooks load as Codex loads them; Octant never
    // switched them off.
    hooks: "supported",
    // Every Project folder is trusted outside Plan (`codexProjectTrustConfig`),
    // so Codex loads its `.codex/config.toml`; Strict refuses one the person
    // has not allowed (`codexStrictProjectConfigRefusal`).
    projectCode: "supported",
  },
} as const;

function codexThreadCapabilities(
  models: ReadonlyArray<{ readonly inputModalities: ReadonlyArray<"text" | "image"> }>,
  version: string,
): ProviderCapabilities {
  // Codex keeps every mode's conversation, so it compacts all of them alike.
  const sessionCompaction = codexCompactsSessions(version) ? "supported" : "unavailable";
  return {
    ...capabilities,
    nativeAttachments: models.some((model) => model.inputModalities.includes("image"))
      ? "supported"
      : "unsupported",
    sessionRollback: codexForksSessions(version) ? "supported" : "unsupported",
    sessionCompaction: {
      [THREAD_ROUTE.text]: sessionCompaction,
      [THREAD_ROUTE.folder]: sessionCompaction,
      [THREAD_ROUTE.checkout]: sessionCompaction,
    },
    // A thread's config carries `model_auto_compact_token_limit` (Codex has
    // applied a thread's `config` since 0.56.0), so every version that can
    // compact can take the point.
    compactionPoint: sessionCompaction,
    backgroundCompaction: codexPreparesCompaction(version) ? "supported" : "unavailable",
  };
}

/**
 * Turns Codex's background compaction on for a thread whose session carries
 * the switch on, on a release read for it. Off, nothing is sent and the
 * feature keeps Codex's own default, which is off. Stated on start and on
 * every resume: an idle thread Codex still holds is reloaded with the config
 * a resume restates (`thread_processor.rs`, rust-v0.177.4).
 */
function codexBackgroundCompaction(
  switchedOn: boolean | undefined,
  version: string,
): Pick<CodexThreadConfig, "features.async_compaction" | "suppress_unstable_features_warning"> {
  return switchedOn === true && codexPreparesCompaction(version)
    ? { "features.async_compaction": true, suppress_unstable_features_warning: true }
    : {};
}

function codexCompactionLimit(
  point: ProviderCompactionPoint | undefined,
): Pick<CodexThreadConfig, "model_auto_compact_token_limit"> {
  return point === undefined ? {} : { model_auto_compact_token_limit: point.tokens };
}

/**
 * The turn without rules about app tools the thread cannot call. Octant builds
 * those rules from the tools each turn offers, but a Codex thread keeps the
 * tools it started with, so a tool first offered later would otherwise be
 * described to a model that cannot call it.
 */
function withCarriedToolRules(
  input: ProviderTurnInput,
  carried: ReadonlySet<string> | undefined,
): ProviderTurnInput {
  if (carried === undefined || input.context === undefined) return input;
  return {
    ...input,
    context: input.context.filter((block) => block.tool === undefined || carried.has(block.tool)),
  };
}

function carriedToolsOf(cursor: ProviderResumeCursor): ReadonlySet<string> | undefined {
  return cursor.tools === undefined ? undefined : new Set(cursor.tools);
}

/**
 * The first release measured to take `turn/start.additionalContext` and record
 * each entry as its own message (0.140.0, 0.150.0, 0.155.1, 0.159.3, 0.162.1
 * and 0.164.0 against a local stand-in endpoint). 0.130.0 accepted the field
 * and dropped it without a word, so an older install keeps the context framed
 * inside the request rather than losing it.
 */
const CODEX_TURN_CONTEXT_RELEASE = [0, 140, 0] as const;

/**
 * Keys name the tag Codex wraps each entry in, so they read as what they hold.
 * Codex sends an entry only when its value differs from the last one under its
 * key; Octant sends standing context only when the session lacks it, so a
 * skipped value is already the latest message of its kind in the thread. A
 * compaction drops both the entries and Codex's memory of them (measured on
 * 0.164.0), and Octant then sends them again.
 */
/** The longest list of skills and plugins one account offers in the `@` menu. */
const MAX_CODEX_MENTIONS = 256;
/** The most skill and plugin items one turn carries. */
const MAX_CODEX_TURN_MENTIONS = 16;
const CODEX_MENTION_NAME = /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,127}$/u;

function mentionDescription(...candidates: ReadonlyArray<string | null | undefined>) {
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed !== undefined && trimmed.length > 0)
      return Array.from(trimmed).slice(0, 512).join("");
  }
  return undefined;
}

/**
 * The skills and installed plugins Codex offers in the composer's `@` menu.
 *
 * When `includeProjectSkills` is true (the thread's launch actually loads
 * Project skills, `nativeSetup.skills === true`) and `projectRoot` is given,
 * `skills/list` runs for `projectRoot` bypassing Codex's cache and returns
 * Project skills (`scope: "project"`) ahead of account skills, with a Project
 * skill winning if both share a name. Otherwise `skills/list` runs with no
 * folder and only account skills (`user`, `system`, `admin`) and installed
 * plugins are returned — zero Project rows, no disabled entries.
 *
 * A release that lists neither, or answers either badly, offers what the other
 * listed: the menu grants nothing, so a failed read never fails.
 */
async function codexMentions(
  client: CodexClientPort,
  options?: { readonly projectRoot?: string; readonly includeProjectSkills?: boolean },
): Promise<ReadonlyArray<ProviderMention>> {
  const mentions = new Map<string, ProviderMention>();
  const add = (mention: ProviderMention) => {
    const key = `${mention.kind}:${mention.name}`;
    if (mentions.size < MAX_CODEX_MENTIONS && !mentions.has(key)) mentions.set(key, mention);
  };
  const includeProject =
    options?.includeProjectSkills === true && options.projectRoot !== undefined;
  const projectRoot = includeProject ? options.projectRoot : undefined;
  const skills = await client
    .skillsList(
      projectRoot === undefined ? { cwds: [] } : { cwds: [projectRoot], forceReload: true },
    )
    .catch(() => undefined);
  const allSkills = skills?.data.flatMap((entry) => entry.skills) ?? [];
  if (projectRoot !== undefined) {
    for (const skill of allSkills) {
      if (
        skill.name === undefined ||
        !CODEX_MENTION_NAME.test(skill.name) ||
        skill.enabled === false ||
        CODEX_SKILL_SCOPES_OUTSIDE_THE_PROJECT.has(skill.scope)
      )
        continue;
      const description = mentionDescription(skill.shortDescription, skill.description);
      add({
        kind: "skill",
        name: skill.name,
        scope: "project",
        ...(description === undefined ? {} : { description }),
      });
    }
  }
  for (const skill of allSkills) {
    if (
      skill.name === undefined ||
      !CODEX_MENTION_NAME.test(skill.name) ||
      skill.enabled === false ||
      !CODEX_SKILL_SCOPES_OUTSIDE_THE_PROJECT.has(skill.scope)
    )
      continue;
    const description = mentionDescription(skill.shortDescription, skill.description);
    add({ kind: "skill", name: skill.name, ...(description === undefined ? {} : { description }) });
  }
  const plugins = await client
    .pluginInstalled?.(projectRoot === undefined ? {} : { cwds: [projectRoot] })
    .catch(() => undefined);
  for (const plugin of plugins?.marketplaces.flatMap((entry) => entry.plugins) ?? []) {
    if (!plugin.installed || !plugin.enabled || !CODEX_MENTION_NAME.test(plugin.name)) continue;
    const description = mentionDescription(plugin.interface?.shortDescription);
    add({
      kind: "plugin",
      name: plugin.name,
      ...(description === undefined ? {} : { description }),
    });
  }
  return [...mentions.values()];
}

/** The names a prompt references with one sigil, as Codex's own composer writes them. */
function referencedNames(prompt: string, sigil: "$" | "@"): ReadonlyArray<string> {
  const names = new Set<string>();
  const pattern =
    sigil === "$"
      ? /(?:^|\s)\$([A-Za-z0-9][A-Za-z0-9:_.-]*)/gu
      : /(?:^|\s)@([A-Za-z0-9][A-Za-z0-9:_.-]*)/gu;
  for (const match of prompt.matchAll(pattern)) {
    const name = match[1];
    if (name === undefined) continue;
    names.add(name);
    // A sentence may end on the reference.
    const trimmed = name.replace(/[.:]+$/u, "");
    if (trimmed.length > 0) names.add(trimmed);
  }
  return [...names];
}

/**
 * The skills and plugins a turn's prompt names, as Codex input items beside
 * its text: `$name` for one of Codex's skills, `@name` for an installed
 * plugin. Each is resolved against Codex's own listing for the thread's
 * folder, never a path the client sent, so a reference grants nothing Codex
 * would not load for that thread anyway: a Project skill Octant switched off
 * for the thread, a disabled skill or plugin, and plugins on a thread whose
 * plugins are off are never sent. A name two skills or two plugins share is
 * left to Codex's own reading of the text. A listing that fails sends no
 * items; the text still carries the reference.
 */
async function codexReferencedMentions(
  client: CodexClientPort,
  input: {
    readonly prompt: string;
    readonly projectRoot: string;
    readonly threadConfig: CodexThreadConfig;
  },
): Promise<ReadonlyArray<CodexTurnInputItem>> {
  const items: CodexTurnInputItem[] = [];
  const skillNames = referencedNames(input.prompt, "$");
  if (skillNames.length > 0) {
    const switchedOff = new Set(input.threadConfig.skills?.config.map((rule) => rule.path) ?? []);
    const listed = await client.skillsList({ cwds: [input.projectRoot] }).catch(() => undefined);
    const byName = new Map<string, Array<string>>();
    for (const skill of listed?.data.flatMap((entry) => entry.skills) ?? []) {
      if (skill.name === undefined || skill.enabled === false || switchedOff.has(skill.path))
        continue;
      byName.set(skill.name, [...(byName.get(skill.name) ?? []), skill.path]);
    }
    for (const name of skillNames) {
      const paths = byName.get(name);
      if (paths?.length === 1 && paths[0] !== undefined)
        items.push({ type: "skill", name, path: paths[0] });
    }
  }
  // A helper tag must not attach a plugin that happens to be called "model",
  // "provider" or "computer". Keep bare plugin references and turn text intact.
  const pluginNames = referencedNames(maskAgentMentions(input.prompt), "@");
  if (pluginNames.length > 0 && input.threadConfig["features.plugins"] !== false) {
    const installed = await client
      .pluginInstalled?.({ cwds: [input.projectRoot] })
      .catch(() => undefined);
    const byName = new Map<string, Array<string>>();
    for (const plugin of installed?.marketplaces.flatMap((entry) => entry.plugins) ?? []) {
      if (!plugin.installed || !plugin.enabled) continue;
      byName.set(plugin.name, [...(byName.get(plugin.name) ?? []), plugin.id]);
    }
    for (const name of pluginNames) {
      const ids = byName.get(name);
      if (ids?.length === 1 && ids[0] !== undefined)
        items.push({ type: "mention", name, path: `plugin://${ids[0]}` });
    }
  }
  return items.slice(0, MAX_CODEX_TURN_MENTIONS);
}

const CODEX_INSTRUCTIONS_KEY = "octant_instructions";
const CODEX_MATERIAL_KEY = "octant_context";

/**
 * The turn's input and its Octant context. Octant's own rules go as developer
 * context; skills, memory, files, and earlier messages keep the user-level
 * authority they had inside the request, so third-party text is never lifted
 * into Codex's developer channel.
 */
function codexTurnRequest(
  input: ProviderTurnInput,
  version: string,
): Pick<CodexTurnStartInput, "input" | "additionalContext"> {
  const context = input.context ?? [];
  const separate = context.length > 0 && isAtLeastRelease(version, CODEX_TURN_CONTEXT_RELEASE);
  const text = separate ? input.prompt : renderProviderTurnPrompt(input);
  const items: CodexTurnInputItem[] = [{ type: "text", text }];
  for (const attachment of input.attachments) {
    const modality = attachmentMediaTypeToModality(attachment.mediaType);
    if (modality !== "image") continue;
    const base64 = Buffer.from(attachment.bytes).toString("base64");
    items.push({
      type: "image",
      url: `data:${attachment.mediaType};base64,${base64}`,
    });
  }
  if (!separate) return { input: items };
  return { input: items, additionalContext: codexContextEntries(context) };
}

/** Octant's context for a turn as `additionalContext` entries, keyed by what each holds. */
function codexContextEntries(
  context: ReadonlyArray<ProviderContextBlock>,
): Readonly<Record<string, CodexAdditionalContextEntry>> {
  const instructions = context.filter(isOctantInstructionContext);
  const material = context.filter((block) => !isOctantInstructionContext(block));
  const restated = context.some(
    (block) => block.kind === "instructions" && block.text === PROVIDER_CONTEXT_RESTATED,
  );
  const materialValue = restated
    ? codexRestatedMaterial(context, material)
    : material.length === 0
      ? undefined
      : renderProviderContextSections(material);
  return {
    ...(instructions.length === 0
      ? {}
      : {
          [CODEX_INSTRUCTIONS_KEY]: {
            kind: "application",
            value: renderOctantInstructions(instructions),
          },
        }),
    ...(materialValue === undefined
      ? {}
      : { [CODEX_MATERIAL_KEY]: { kind: "untrusted", value: materialValue } }),
  };
}

/**
 * One raw Responses API message for `thread/inject_items`, which appends it to
 * the thread's model-visible history without starting a turn (codex-rs
 * `ThreadInjectItemsParams`, rust-v0.169.0).
 */
export interface CodexInjectedMessage {
  readonly type: "message";
  readonly role: "developer" | "user" | "assistant";
  readonly content: ReadonlyArray<
    | { readonly type: "input_text"; readonly text: string }
    | { readonly type: "input_image"; readonly image_url: string }
    | { readonly type: "output_text"; readonly text: string }
  >;
}

/**
 * A `/review` turn's Octant context and images, as the messages `turn/start`
 * would have placed ahead of a request: Octant's own rules as a developer
 * message, the rest (pending messages, a handoff, skills, memory) as a user
 * message, each under the tag its key names, and the images the person
 * attached as a user message of their own. The review itself takes only a
 * target, so what the turn carries goes into the session's own thread instead
 * of being dropped, where the next turn sees it.
 */
export function codexInjectedContext(
  context: ReadonlyArray<ProviderContextBlock>,
  attachments: ProviderTurnInput["attachments"] = [],
): ReadonlyArray<CodexInjectedMessage> {
  const messages: CodexInjectedMessage[] = Object.entries(codexContextEntries(context)).map(
    ([key, entry]) => ({
      type: "message",
      role: entry.kind === "application" ? "developer" : "user",
      content: [{ type: "input_text", text: `<${key}>\n${entry.value}\n</${key}>` }],
    }),
  );
  // Codex takes images and nothing else, as `codexTurnRequest` sends them.
  const images = attachments.filter(
    (attachment) => attachmentMediaTypeToModality(attachment.mediaType) === "image",
  );
  if (images.length > 0) {
    messages.push({
      type: "message",
      role: "user",
      content: images.map((attachment) => ({
        type: "input_image",
        image_url: `data:${attachment.mediaType};base64,${Buffer.from(attachment.bytes).toString("base64")}`,
      })),
    });
  }
  return messages;
}

/**
 * What Codex's own review asked and reported, as the session's thread keeps
 * it: the request and Codex's findings as a user message, and the findings as
 * Codex's own reply, the two messages Codex records after an inline review
 * (`exit_review_mode` in codex-rs `core/src/tasks/review.rs`, rust-v0.169.0).
 * The review ran on a thread of its own, so without them a follow-up such as
 * "fix those findings" would reach a thread that never saw them.
 */
export function codexReviewRecord(
  target: CodexReviewTarget,
  findings: string,
): ReadonlyArray<CodexInjectedMessage> {
  const asked =
    target.type === "uncommittedChanges"
      ? "the uncommitted changes"
      : `these instructions: ${target.instructions}`;
  const reported = findings.trim().length === 0 ? "No findings." : findings.trim();
  return [
    {
      type: "message",
      role: "user",
      content: [
        {
          type: "input_text",
          text: `I ran /review on ${asked}. Codex's review, run on a thread of its own, reported:\n\n${reported}`,
        },
      ],
    },
    { type: "message", role: "assistant", content: [{ type: "output_text", text: reported }] },
  ];
}

/**
 * The material entry of a turn that restates Octant's context. Codex skips an
 * entry whose value matches the last one under its key, so a restatement that
 * left the entry out, or sent the same material again, left the earlier copy
 * as the latest; that copy came before the restatement, which withdrew it, so
 * a skill deselected and then selected again was never delivered a second
 * time. The entry is therefore always sent, and it names the revision of the
 * whole context, which differs between any two restatements because each one
 * withdraws something the previous held.
 */
function codexRestatedMaterial(
  context: ReadonlyArray<ProviderContextBlock>,
  material: ReadonlyArray<ProviderContextBlock>,
): string {
  const revision = createHash("sha256").update(JSON.stringify(context)).digest("hex").slice(0, 12);
  const heading = `Octant's context changed (revision ${revision}). This replaces every earlier ${CODEX_MATERIAL_KEY} entry in this conversation.`;
  return material.length === 0
    ? `${heading} No other Octant context applies.`
    : `${heading}\n\n${renderProviderContextSections(material)}`;
}

export function codexDynamicTools(
  tools: ReadonlyArray<ProviderToolDefinition> | undefined,
): readonly CodexDynamicToolSpec[] | undefined {
  if (tools === undefined || tools.length === 0) return undefined;
  return tools.map((tool) => ({
    type: "function" as const,
    name: tool.name,
    description: tool.description ?? `App-managed tool ${tool.name}`,
    inputSchema: tool.inputSchema,
  }));
}

const MAX_MODEL_PAGES = 10;
const SATURATION_DELAYS_MS = [50, 100, 200] as const;
const CODEX_RESUME_WRITER_CONFLICT_ATTEMPTS = 5;
const CODEX_RESUME_WRITER_CONFLICT_DELAY_MS = 400;

function failure(category: ProviderFailure["category"], message: string): ProviderFailure {
  return { category, message };
}

function providerFailure(error: unknown): ProviderFailure {
  if (typeof error === "object" && error !== null && "category" in error && "message" in error) {
    try {
      return decodeProviderFailure(error);
    } catch {
      return failure("protocol", "Codex returned an invalid failure.");
    }
  }
  if (error instanceof CodexRpcClientFailure) {
    if (error.kind === "timeout") {
      return failure("unavailable", "Codex request timed out.");
    }
    if (error.kind === "protocol") {
      return failure("protocol", "Codex returned an invalid protocol response.");
    }
    if (error.kind === "closed") {
      return failure("interrupted", "Codex runtime closed unexpectedly.");
    }
  }
  return failure("provider-failed", "Codex request failed.");
}

function isActiveWriterConflict(error: unknown): boolean {
  return (
    error instanceof CodexRpcClientFailure &&
    error.kind === "remote" &&
    error.remoteCode === -32600 &&
    /active writer/i.test(error.remoteMessage ?? "")
  );
}

function request<A>(operation: () => Promise<A>): Effect.Effect<A, ProviderFailure> {
  return Effect.tryPromise({ try: operation, catch: providerFailure });
}

/**
 * Which sandbox a session's commands run in below Full access: Octant's
 * profile, named to Codex as external (Strict, and every Plan or Chat
 * session), or Codex's own workspace-write sandbox (`codexRunsNativeSandbox`).
 */
export type CodexSessionSandbox =
  | { readonly kind: "octant" }
  | {
      readonly kind: "native";
      readonly writableRoots: readonly string[];
      /**
       * Windows Strict at Full access: Codex's own elevated sandbox holds the
       * level, with no approvals, in place of Octant's wall around the process.
       */
      readonly holdsStrict?: true;
    };

const OCTANT_SANDBOX: CodexSessionSandbox = { kind: "octant" };

export function codexExecutionSettings(
  policy: ProviderExecutionPolicy,
  autoApprove?: boolean,
  fullAccessSandbox?: boolean,
  sessionSandbox: CodexSessionSandbox = OCTANT_SANDBOX,
): Pick<CodexThreadStartInput, "approvalPolicy" | "approvalsReviewer"> & {
  readonly sandbox: NonNullable<CodexThreadStartInput["sandbox"]>;
} {
  if (
    sessionSandbox.kind === "native" &&
    fullAccessSandbox !== true &&
    (policy === "approval-gated" || policy === "auto-accept-edits")
  ) {
    // Outside Strict Codex runs in its own workspace-write sandbox, as it
    // does on its own. Auto's `on-request` runs a command unasked inside
    // Codex's own sandbox, as Codex's own Auto does, and a command that needs
    // to leave it raises Codex's escalation, which reaches the person or
    // Reviewed's reviewer as an approval. Accept edits is `on-request` too
    // (maintainer decision, 2026-11-21): Codex decides when to ask, as in its
    // own CLI, and its sandbox, not Octant's, refuses what leaves the
    // Project's folders. That is safe only here: under Octant's external
    // sandbox below, `on-request` would run every command unasked, so Accept
    // edits keeps `untrusted` there. Ask first keeps `untrusted` everywhere,
    // which asks for every command Codex does not know to be read-only and
    // escalates a command its sandbox refused.
    const { approvalPolicy, approvalsReviewer } = codexExecutionSettings(
      policy,
      autoApprove,
      fullAccessSandbox,
    );
    return {
      approvalPolicy: policy === "auto-accept-edits" ? "on-request" : approvalPolicy,
      sandbox: "workspace-write",
      approvalsReviewer,
    };
  }
  if (policy === "full-access" && sessionSandbox.kind === "native" && sessionSandbox.holdsStrict) {
    // Windows Strict: Codex's own elevated sandbox is the boundary, so its
    // commands run in the thread's folders without asking, and a command it
    // refuses fails rather than leaving the sandbox (`never` raises no
    // escalation).
    return { approvalPolicy: "never", sandbox: "workspace-write", approvalsReviewer: "user" };
  }
  if (policy === "full-access") {
    // The opt-in sandbox at Full access runs the process inside Octant's
    // profile, as the guarded levels do, and macOS refuses a second Seatbelt
    // inside the first (see below). So Codex is told the same thing they tell
    // it: the thread starts `read-only` and each turn names the sandbox as
    // external. Under an external sandbox with `never`, every command runs
    // without asking, inside Octant's wall.
    return {
      approvalPolicy: "never",
      sandbox: fullAccessSandbox === true ? "read-only" : "danger-full-access",
      approvalsReviewer: "user",
    };
  }
  if (sessionSandbox.kind === "native" && policy === "plan" && fullAccessSandbox !== true)
    return { approvalPolicy: "never", sandbox: "read-only", approvalsReviewer: "user" };
  if (policy === "approval-gated" && autoApprove === true) {
    // Auto runs as Codex's own Auto does: `on-request` with Codex's reviewer.
    // Codex's own Auto pairs that with its workspace-write sandbox; here the
    // sandbox is Octant's profile, named to Codex as external, because macOS
    // refuses a second Seatbelt inside the first (see below). Under an
    // external sandbox `on-request` runs a command without asking unless
    // Codex flags it as dangerous (codex-rs `exec_policy.rs`,
    // `render_decision_for_unmatched_command_for_platform`, rust-v0.169.0),
    // and applies an in-root patch without asking (`safety.rs`,
    // `assess_patch_safety`); whatever still prompts goes to the reviewer. So
    // a command runs unasked inside Octant's wall, as it runs unasked inside
    // Codex's own sandbox in Codex's own Auto (maintainer decision,
    // 2026-11-14).
    //
    // Codex raises no escalation here: the same function asks for a
    // `require_escalated` command only under a restricted sandbox and allows
    // it unasked under an external one, its bypass removes only Codex's own
    // sandbox, which is not running, and `orchestrator.rs` never retries a
    // denied command unsandboxed under `on-request`. A command that needs to
    // leave Octant's wall fails at the wall instead of asking; carrying that
    // ask is not built yet.
    //
    // Delegation is clamped off by taint and capability before it reaches
    // here (`harnessAutoReviewEffective`), so a withdrawn reviewer falls
    // through to Ask first's `untrusted` below.
    return { approvalPolicy: "on-request", sandbox: "read-only", approvalsReviewer: "auto_review" };
  }
  if (policy === "approval-gated" || policy === "auto-accept-edits") {
    // Ask first and Accept edits run inside Octant's profile, and macOS
    // refuses a second Seatbelt inside the first (`sandbox_apply: Operation not
    // permitted`, measured on macOS 27.0.1), so each turn tells Codex the
    // sandbox is external (`codexTurnExecutionSettings`). Under an external
    // sandbox `on-request` runs every command without asking (codex-rs
    // `exec_policy.rs`, rust-v0.164.0), which would waive the `shell-commands`
    // class the sandbox rules keep independent and the edit waiver keeps
    // prompting under both of these postures. `untrusted` asks for every command Codex does not itself know
    // to be read-only, and for every patch: a patch edit arrives as
    // `file-change` (Accept edits answers those itself) and a command as
    // `command`, which neither posture waives. What a command may touch once
    // approved is Octant's profile: the root, and nothing else under `HOME`.
    //
    // A `command` is never auto-accepted from its text: Codex reports
    // `commandActions` as `unknown` for a plain `> file` redirect, so "this
    // command only writes in-root" is not something either side can prove.
    //
    // Auto is `approval-gated` with `autoApprove` (`threadAccessOf`). A
    // posture that carries `auto-accept-edits` with `autoApprove` still reads
    // as Accept edits (`permissionModeOf`), so it keeps Accept edits'
    // `untrusted` and only hands its prompts to the reviewer (maintainer
    // decision, 2026-10-31, ending the approval-gated-only exception). Codex's
    // reviewer is thread-wide, so there it also answers the escalation an
    // in-root patch edit raises, and may deny one: the person asked for its
    // review there. `user` is sent rather than nothing whenever
    // delegation is off: omitting the field leaves a thread that once
    // delegated still routing to the reviewer after taint, after the user
    // turns it off, or on a resume under this posture.
    return {
      approvalPolicy: "untrusted",
      sandbox: "read-only",
      approvalsReviewer: autoApprove === true ? "auto_review" : "user",
    };
  }
  return { approvalPolicy: "never", sandbox: "read-only", approvalsReviewer: "user" };
}

/**
 * The sandbox Codex's own review thread starts with. Where Codex's own
 * sandbox can start (outside Octant's profile) it is `read-only`, as Codex's
 * review needs nothing more. Inside Octant's profile Codex's own sandbox
 * cannot start, so the thread runs none of its own and Octant's profile holds
 * the session's level, as every turn's external sandbox tells Codex (codex-rs
 * reads `danger-full-access` and an external sandbox as the same mode when it
 * matches a resume's overrides, `collect_resume_override_mismatches`).
 */
export function codexReviewThreadSandbox(state: {
  readonly sandbox: CodexSessionSandbox;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly fullAccessSandbox: boolean | undefined;
}): "read-only" | "danger-full-access" {
  const outsideOctantProfile =
    state.sandbox.kind === "native" ||
    (state.executionPolicy === "full-access" && state.fullAccessSandbox !== true);
  return outsideOctantProfile ? "read-only" : "danger-full-access";
}

/**
 * The same authority as `codexExecutionSettings`, in the shape `turn/start`
 * takes. It is re-sent every turn because `thread/start` settles a thread once:
 * a thread created under an earlier mapping keeps that mapping through
 * `thread/resume`, which accepts the fields and ignores them (measured against
 * codex-cli 0.154.0). `sandboxPolicy` is the tagged form of the same value and
 * is documented as overriding "this turn and subsequent turns", so a thread
 * created before this posture existed is brought under it on its next turn
 * rather than keeping a writable sandbox for the rest of its life.
 */
export function codexTurnExecutionSettings(
  policy: ProviderExecutionPolicy,
  autoApprove?: boolean,
  fullAccessSandbox?: boolean,
  networkOpen?: boolean,
  sessionSandbox: CodexSessionSandbox = OCTANT_SANDBOX,
): Pick<CodexTurnStartInput, "approvalPolicy" | "sandboxPolicy" | "approvalsReviewer"> {
  const { sandbox, ...rest } = codexExecutionSettings(
    policy,
    autoApprove,
    fullAccessSandbox,
    sessionSandbox,
  );
  if (sandbox === "workspace-write" && sessionSandbox.kind === "native") {
    // Codex's own sandbox: the Project's folders writable, and network as
    // Network limits leave it. Behind the egress proxy a command reaches no
    // network unless it is approved to leave the sandbox.
    return {
      ...rest,
      sandboxPolicy: {
        type: "workspaceWrite",
        writableRoots: sessionSandbox.writableRoots,
        networkAccess: networkOpen === true,
      },
    };
  }
  // Below Full access the process already runs in Octant's profile, which is
  // the boundary; Codex's own Seatbelt cannot start inside it. Auto's
  // `on-request` is what makes Codex run commands unasked inside it, and Ask
  // first's and Accept edits' `untrusted` is what keeps them asking. A
  // sandboxed Full access thread takes the same external sandbox, with
  // `never`. The
  // network claim follows the launch: `enabled` when the process launched
  // without Octant's egress proxy (Network limits off, the default), so
  // Codex tells the model what it really has; `restricted` behind the proxy.
  if (
    sessionSandbox.kind === "native" &&
    (sandbox === "read-only" || (policy === "plan" && fullAccessSandbox !== true))
  )
    return { ...rest, sandboxPolicy: { type: "readOnly", networkAccess: networkOpen === true } };
  const sandboxPolicy =
    sandbox === "danger-full-access"
      ? ({ type: "dangerFullAccess" } as const)
      : ({
          type: "externalSandbox",
          networkAccess: networkOpen === true ? "enabled" : "restricted",
        } as const);
  return { ...rest, sandboxPolicy };
}

/**
 * A turn's settings under Octant's permissions profile: the profile restated
 * by name in place of the built-in `sandboxPolicy`, which would replace it for
 * this turn and those after it.
 */
export function codexTurnPermissions(
  settings: ReturnType<typeof codexTurnExecutionSettings>,
  profile: boolean,
): Pick<
  CodexTurnStartInput,
  "approvalPolicy" | "sandboxPolicy" | "approvalsReviewer" | "permissions"
> {
  if (!profile) return settings;
  const { sandboxPolicy: _replaced, ...rest } = settings;
  return { ...rest, permissions: CODEX_OCTANT_PROFILE };
}

/** The permissions profile Octant names for Codex's own sandbox outside Strict. */
export const CODEX_OCTANT_PROFILE = "octant-workspace";

/**
 * The first release measured to take a named permissions profile from a
 * thread's `config` with `permissions` selecting it, and to refuse a profile's
 * `deny` paths inside its own sandbox (codex-cli 0.169.0 on Linux: a `cat` of
 * a denied file failed with `Permission denied` while the workspace stayed
 * writable).
 */
const CODEX_PERMISSION_PROFILES_RELEASE = [0, 169, 0] as const;

/**
 * Codex's own workspace sandbox as a named permissions profile, so it can
 * carry what Octant keeps out of reach outside Strict: other providers'
 * sign-ins, as `deny` paths Codex's own sandbox refuses to read or write.
 * Codex's built-in `workspace-write` (thread `sandbox`, turn `sandboxPolicy`)
 * has no deny field (`SandboxWorkspaceWrite` in codex-rs `config/src/types.rs`
 * holds writable roots, network and temp exclusions only), so the profile
 * replaces it: `:workspace` with the session's folders writable, and the
 * network open only where Octant's egress proxy is not in the way. Each
 * `allowed` path, the account's own Codex home, is writable again inside a
 * denied folder; a more specific path wins in Codex's policy (measured on
 * 0.169.0: a denied folder with one account home re-allowed read that home
 * and refused its sibling). `undefined` where the session does not run Codex's
 * own workspace sandbox, on Windows, or on a release before profiles.
 */
export function codexNativePermissionProfile(input: {
  readonly sessionSandbox: CodexSessionSandbox;
  readonly policy: ProviderExecutionPolicy;
  readonly fullAccessSandbox: boolean | undefined;
  readonly platform: NodeJS.Platform;
  readonly version: string;
  readonly networkOpen: boolean;
  readonly denied: ReadonlyArray<string>;
  readonly allowed: ReadonlyArray<string>;
}): CodexPermissionProfile | undefined {
  if (
    input.sessionSandbox.kind !== "native" ||
    input.fullAccessSandbox === true ||
    (input.policy !== "approval-gated" && input.policy !== "auto-accept-edits") ||
    input.platform === "win32" ||
    !isAtLeastRelease(input.version, CODEX_PERMISSION_PROFILES_RELEASE)
  ) {
    return undefined;
  }
  const filesystem: Record<string, "write" | "deny"> = {};
  for (const root of input.sessionSandbox.writableRoots) filesystem[root] = "write";
  for (const path of input.denied) filesystem[path] = "deny";
  for (const path of input.allowed) filesystem[path] = "write";
  return {
    extends: ":workspace",
    filesystem,
    ...(input.networkOpen ? { network: { enabled: true } as const } : {}),
  };
}

/**
 * The provider sign-ins Codex's own sandbox refuses outside Strict, as Octant's
 * profile refuses them (the host's Full access list, which is the sign-ins
 * alone), less the account's own Codex home and what lies in it; that home is
 * returned as `allowed` when it sits inside a denied folder (an Octant-managed
 * account home inside Octant's own provider folder).
 */
export function codexProtectedSignIns(
  signIns: ReadonlyArray<string>,
  codexHome: string,
): { readonly denied: ReadonlyArray<string>; readonly allowed: ReadonlyArray<string> } {
  const home = resolve(codexHome);
  const inside = (path: string, folder: string) =>
    path === folder || path.startsWith(`${folder}${sep}`);
  const paths = signIns.map((path) => resolve(path));
  const denied = [...new Set(paths.filter((path) => !inside(path, home)))];
  return { denied, allowed: denied.some((path) => inside(home, path)) ? [home] : [] };
}

/**
 * Codex's own trust record for a thread's Project folders, as the thread's
 * override: adding a Project, or an extra folder, in Octant is the person's
 * trust decision for every agent on its threads (maintainer decision,
 * 2026-11-18), so each folder is recorded as trusted in the thread's own
 * config. Codex reads it before it loads Project layers
 * (`project_trust_context` in codex-rs `config/src/loader/mod.rs`), so it
 * reads the Project's `AGENTS.md` and `.codex/config.toml` and never trusts
 * the folder by itself. Measured on 0.169.0: a `read-only` thread loaded the
 * Project's `model` with this override and not without it, nothing was
 * written to the account's `config.toml`, and without it a thread started
 * with a sandbox that can write the folder (`workspace-write` or
 * `danger-full-access`) recorded the folder as trusted there itself
 * (`thread_processor.rs` `thread_start`). No folder is ever recorded
 * `untrusted`: Codex then skips the Project's `AGENTS.md`
 * (`load_project_instructions`).
 *
 * Plan records nothing: its thread starts `read-only`, so Codex trusts no
 * folder by itself and reads `AGENTS.md` of a folder with no decision, and
 * Plan loads no Project code. Chat has no Project folder.
 */
export function codexProjectTrustConfig(input: {
  readonly projectFolders: ReadonlyArray<string>;
  readonly mode: ThreadRoute;
  readonly executionPolicy: ProviderExecutionPolicy;
}): Pick<CodexThreadConfig, "projects"> {
  if (input.mode === THREAD_ROUTE.text || input.executionPolicy === "plan") return {};
  return {
    projects: Object.fromEntries(
      input.projectFolders.map((folder) => [folder, { trust_level: "trusted" as const }]),
    ),
  };
}

/**
 * Why a Strict Codex thread may not start: its Project holds Codex's own
 * Project configuration, which Codex loads in every folder it trusts, and the
 * person has not confirmed the Project's code (`projectCode`). Strict keeps
 * Project configuration that can run code (MCP servers, hooks) out until
 * then, and the trust Octant records cannot leave the file out without
 * marking the folder untrusted, which would also hide `AGENTS.md`. Plan
 * records no trust and loads no Project code, so it is not refused.
 */
export function codexStrictProjectConfigRefusal(input: {
  readonly projectRoot: string;
  readonly mode: ThreadRoute;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly strict: boolean | undefined;
  readonly nativeSetup: ProviderNativeSetup | undefined;
  readonly exists?: (path: string) => boolean;
}): string | undefined {
  if (input.mode === THREAD_ROUTE.text || input.executionPolicy === "plan") return undefined;
  if (input.strict === false || input.nativeSetup?.projectCode === true) return undefined;
  const exists = input.exists ?? entryExists;
  const found = projectCodeEntries("codex").filter((entry) =>
    exists(join(input.projectRoot, ...entry.path.split("/"))),
  );
  if (found.length === 0) return undefined;
  return `Strict holds this Project's own Codex configuration (${found.map((entry) => entry.path).join(", ")}) until you allow this Project's code, because Codex loads it in every Project folder. Choose Allow Project code above the composer, or turn Strict off for this thread.`;
}

function entryExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Maps Octant option values onto Codex thread settings. Only values the
 * observed model declares are forwarded (`reasoning` -> config
 * `model_reasoning_effort`, `service-tier` -> `serviceTier`); anything else is
 * dropped so the Codex default applies. The caller supplies the model from the
 * observed catalog: a value is only ever dropped against a known catalog, never
 * because none was available.
 */
export function codexModelOptionSettings(
  model: ProviderModel,
  values: ProviderModelOptionValues,
): Pick<CodexThreadStartInput, "serviceTier" | "config"> {
  const declared = (optionId: string): string | undefined => {
    const value = values[optionId];
    const option = model.options.find((candidate) => candidate.id === optionId);
    return value !== undefined && option?.kind === "selection" && option.values.includes(value)
      ? value
      : undefined;
  };
  const reasoning = declared("reasoning");
  const serviceTier = declared("service-tier");
  return {
    ...(serviceTier === undefined ? {} : { serviceTier }),
    ...(reasoning === undefined ? {} : { config: { model_reasoning_effort: reasoning } }),
  };
}

function codexResetTimestamp(resetsAt: number | null | undefined): UtcTimestamp | undefined {
  if (resetsAt === undefined || resetsAt === null || !Number.isFinite(resetsAt) || resetsAt <= 0) {
    return undefined;
  }
  const absolute = resetsAt < 10_000_000_000 ? resetsAt * 1_000 : resetsAt;
  const date = new Date(absolute);
  return Number.isNaN(date.getTime()) ? undefined : (date.toISOString() as UtcTimestamp);
}

function codexRateLimitSnapshots(result: CodexRateLimitsReadResult): ReadonlyArray<{
  readonly scope: string | undefined;
  readonly snapshot: CodexRateLimitsReadResult["rateLimits"];
}> {
  const byLimitId = result.rateLimitsByLimitId;
  if (byLimitId !== undefined && byLimitId !== null) {
    const entries = Object.entries(byLimitId);
    if (entries.length > 0) {
      return entries.map(([key, snapshot]) => ({
        scope: snapshot.limitId ?? key,
        snapshot,
      }));
    }
  }
  return [
    {
      scope:
        result.rateLimits.limitId ??
        result.rateLimits.normalModelSlug ??
        result.rateLimits.limitName ??
        undefined,
      snapshot: result.rateLimits,
    },
  ];
}

function normalizeCodexServiceLimits(
  providerInstanceId: ProviderInstanceId,
  result: CodexRateLimitsReadResult,
  updatedAt: UtcTimestamp,
): ProviderServiceLimits {
  const windows: ProviderRateLimitWindow[] = [];
  let reached = false;
  for (const { scope, snapshot } of codexRateLimitSnapshots(result)) {
    reached ||=
      snapshot.rateLimitReachedType !== undefined && snapshot.rateLimitReachedType !== null;
    for (const slot of ["primary", "secondary"] as const) {
      const window = snapshot[slot];
      if (window === undefined || window === null) continue;
      if (
        !Number.isFinite(window.usedPercent) ||
        window.usedPercent < 0 ||
        window.usedPercent > 100
      ) {
        continue;
      }
      const utilization = window.usedPercent / 100;
      const resetsAt = codexResetTimestamp(window.resetsAt);
      windows.push({
        window: rateLimitWindowId(scope, slot, window.windowDurationMins),
        status: codexAccountWindowStatus(snapshot, utilization),
        utilization,
        ...(resetsAt === undefined ? {} : { resetsAt }),
        observedAt: updatedAt,
      });
    }
  }
  if (windows.length > 32) {
    throw new Error("Codex returned more rate-limit windows than Octant can retain.");
  }
  const confidence =
    windows.length > 0 || result.ordinaryUsageAllowed !== undefined
      ? ("high" as const)
      : ("unknown" as const);
  const quota =
    result.ordinaryUsageAllowed === false
      ? "exhausted"
      : result.ordinaryUsageAllowed === true
        ? "available"
        : reached
          ? "exhausted"
          : windows.length === 0
            ? "unknown"
            : "available";
  return decodeProviderServiceLimits({
    providerInstanceId,
    scope: "account",
    requests: { status: "unavailable" },
    tokens: { status: "unavailable" },
    concurrency: { status: "unavailable" },
    retry: { status: "inactive" },
    quota,
    source: "runtime-reported",
    confidence,
    updatedAt,
    ...(windows.length === 0 ? {} : { rateLimitWindows: windows }),
  });
}

function makeCodexContextFacts(
  options: CodexDriverOptions,
  clientFactory: (connection: CodexAppServerConnection) => CodexClientPort,
  clock: () => string,
): ProviderContextFactsSource {
  return {
    // Codex's model/list payload does not carry context bounds. Reuse any
    // probe-derived evidence already published by this driver; an empty result
    // before the first probe remains honest and lets the host's reviewed
    // catalog fallback decide whether a model can be admitted.
    observeModelLimits: ({ instanceId }) =>
      Effect.sync(() => {
        const observed = options.runtimeRegistry.observedState(instanceId);
        return observed === undefined ? [] : modelEvidenceFromObservedState(observed);
      }),
    observeServiceLimits: ({ instanceId }) =>
      Effect.gen(function* () {
        const runtime = yield* acquireRuntime(options, clientFactory, CATALOG_AUTHORITY);
        const result = yield* request(runtime.client.rateLimitsRead);
        const observedAt = clock() as UtcTimestamp;
        return yield* Effect.try({
          try: () => normalizeCodexServiceLimits(instanceId, result, observedAt),
          catch: () => failure("protocol", "Codex account rate-limit data was invalid."),
        });
      }),
  };
}

export function makeCodexClient(connection: CodexAppServerConnection): CodexClientPort {
  const { rpc } = connection;
  return {
    predictNextMessage: (source, signal) => codexPromptPrediction(rpc, source, signal),
    accountRead: () =>
      rpc.request("account/read", { refreshToken: false }, decodeAccountReadResult),
    windowsSandboxReadiness: () =>
      rpc.request("windowsSandbox/readiness", undefined, decodeWindowsSandboxReadinessResult),
    rateLimitsRead: () =>
      rpc.request("account/rateLimits/read", undefined, decodeAccountRateLimitsReadResult),
    modelList: (cursor) =>
      rpc.request(
        "model/list",
        { limit: 100, ...(cursor === undefined ? {} : { cursor }) },
        decodeModelListResult,
      ),
    configRead: (input) => rpc.request("config/read", input, decodeConfigReadResult),
    skillsList: (input) => rpc.request("skills/list", input, decodeSkillsListResult),
    pluginInstalled: (input) => rpc.request("plugin/installed", input, decodePluginInstalledResult),
    threadList: (input) => rpc.request("thread/list", input, decodeThreadListResult),
    threadRead: (input) => rpc.request("thread/read", input, decodeThreadReadResult),
    threadReadTurns: (input) =>
      rpc.request(
        "thread/read",
        { threadId: input.threadId, includeTurns: true },
        decodeThreadTurnsReadResult,
      ),
    threadFork: (input) => rpc.request("thread/fork", input, decodeThreadForkResult),
    threadStart: (input) => rpc.request("thread/start", input, decodeThreadStartResult),
    threadResume: (input) => rpc.request("thread/resume", input, decodeThreadResumeResult),
    turnStart: (input) => rpc.request("turn/start", input, decodeTurnStartResult),
    turnSteer: (input) => rpc.request("turn/steer", input, decodeTurnSteerResult),
    turnInterrupt: async (input) => {
      await rpc.request("turn/interrupt", input, decodeTurnInterruptResult);
    },
    threadCompactStart: async (input) => {
      await rpc.request("thread/compact/start", input, decodeThreadCompactStartResult);
    },
    reviewStart: (input) => rpc.request("review/start", input, decodeReviewStartResult),
    threadInjectItems: async (input) => {
      await rpc.request("thread/inject_items", input, decodeThreadInjectItemsResult);
    },
    respondApproval: async ({ providerRequestId, result }) => {
      await rpc.respond(providerRequestId, result);
    },
    respondTool: async ({ providerRequestId, result }) => {
      await rpc.respond(providerRequestId, result);
    },
    subscribe: (listener) => {
      const removeNotification = rpc.onNotification(listener);
      const removeRequest = rpc.onRequest(listener);
      return () => {
        removeNotification();
        removeRequest();
      };
    },
  };
}

function canonicalToolValue(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalToolValue).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalToolValue(entry)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function toolDefinitionDigest(tool: ProviderToolDefinition): string {
  return createHash("sha256").update(canonicalToolValue(tool)).digest("hex");
}

/**
 * First-party Octant tools (`octant_*`, excluding plugin-contributed tools
 * named `octant_plugin_*`) change across app updates and narrow or widen their
 * operation enums when a thread changes posture (such as Plan to Auto).
 * Blocking Codex resume on them interrupts every saved thread after an update,
 * even though the resumed session continues safely on the tools it started with
 * (`withCarriedToolRules` withholds host lines for tools it lacks, and the
 * host's executor enforces current policy and schema validation on every call).
 *
 * External/connector tools (`ext_*`), plugin-contributed tools
 * (`octant_plugin_*`), and explicitly toggled non-built-in tools (such as
 * Chat's `web-search`) still require an explicit fresh-session handoff when
 * added or changed, so Octant never pretends a resumed session gained a
 * connector or plugin tool Codex cannot attach on resume.
 */
function isBuiltInOctantTool(name: string): boolean {
  return name.startsWith("octant_") && !name.startsWith("octant_plugin_");
}

export function toolCatalogContinuation(input: {
  readonly resumeCursor: ProviderResumeCursor;
  readonly tools: ReadonlyArray<ProviderToolDefinition>;
}): "unchanged" | "handoff-required" {
  // A session begun outside Octant never had Octant's tools and cannot gain
  // them, so it runs with the runtime's own: handing it over as text would
  // lose the session the person chose to continue.
  if (input.resumeCursor.adopted === true) return "unchanged";
  // Withdrawing a tool keeps the cached native session; the host refuses its
  // later calls. Built-in Octant tools keep the saved native session on what it
  // started with; new or changed external/connector definitions cannot reach
  // that saved session and still require an explicit handoff.
  const recorded = new Map(
    input.resumeCursor.toolDefinitions?.map((tool) => [tool.name, tool.digest]),
  );
  return input.tools.every(
    (tool) =>
      isBuiltInOctantTool(tool.name) || recorded.get(tool.name) === toolDefinitionDigest(tool),
  )
    ? "unchanged"
    : "handoff-required";
}

export function makeCodexDriver(options: CodexDriverOptions): ProviderDriver {
  const clientFactory = options.clientFactory ?? makeCodexClient;
  // Codex's own subagent threads outlive the turn and connection that started them.
  const subagentLineage = new Map<string, string>();
  const subagentUsage = new Map<string, ProviderChildUsage>();
  // What a review turn could not hand its thread outlives the session it ran in.
  const heldForNextTurn = new Map<string, CodexHeldTurnInput>();
  const clock = options.clock ?? (() => new Date().toISOString());
  const makeCorrelation = options.correlationId ?? (() => crypto.randomUUID());
  const contextFacts = makeCodexContextFacts(options, clientFactory, clock);
  const makeRequestId = options.requestId ?? (() => crypto.randomUUID());
  const makeTaskId = options.taskId ?? (() => crypto.randomUUID());
  const makeToolCallId = options.toolCallId ?? (() => crypto.randomUUID());

  const sessionOwnership = options.sessionOwnership;
  const sessionCatalog = <A>(use: (client: CodexClientPort) => Promise<A>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const runtime = yield* acquireRuntime(options, clientFactory, CATALOG_AUTHORITY);
        return yield* Effect.tryPromise({
          try: () => use(runtime.client),
          catch: (error) => error,
        });
      }),
    );
  /**
   * Copies a session Octant holds through a turn with Codex's own
   * `thread/fork`, for a fork or a rewind, and returns the cursor that
   * resumes the copy. The copy stays loaded in the app-server that made it,
   * and another app-server's resume is refused while it does (measured with
   * codex-cli 0.170.0), so it is made on a process of its own that closes as
   * soon as the copy exists; the thread's next turn then resumes it on its
   * own lease. A copy is made only for the source's own folder and mode, and
   * only by a release that cuts at a turn (`lastTurnId`, 0.143.0); anything
   * else goes back as the text handoff.
   */
  const forkSession = (
    input: ProviderSessionForkRequest,
  ): Effect.Effect<ProviderResumeCursor | undefined, ProviderFailure> => {
    const source = input.source;
    const binding = source.binding;
    if (
      String(input.instanceId) !== String(options.instanceId) ||
      source.driverKind !== "codex" ||
      binding === undefined ||
      String(binding.instanceId) !== String(options.instanceId) ||
      binding.projectRoot !== input.projectRoot ||
      binding.mode !== input.mode ||
      input.anchor.trim().length === 0
    )
      return Effect.succeed(undefined);
    return Effect.scoped(
      Effect.gen(function* () {
        const runtime = yield* acquireRuntime(
          options,
          clientFactory,
          CATALOG_AUTHORITY,
          // One process per copy: a process shared by two copies closes only
          // after the second, so the first copy would stay loaded there and
          // its resume would meet the writer conflict.
          `${CODEX_SESSION_COPY_LEASE}:${String(input.sessionId)}`,
          0,
        );
        const threadFork = runtime.client.threadFork;
        if (threadFork === undefined || !codexForksSessions(runtime.version)) return undefined;
        const copy = yield* request(() =>
          threadFork({
            threadId: source.value,
            lastTurnId: input.anchor,
            cwd: input.projectRoot,
            excludeTurns: true,
          }),
        );
        if (copy.cwd !== input.projectRoot)
          return yield* Effect.fail(
            failure("unauthorized", "Codex copied the thread into a different Project root."),
          );
        return {
          driverKind: "codex" as const,
          value: copy.thread.id,
          // A copy keeps the source's app tools (measured with codex-cli 0.170.0).
          ...(source.tools === undefined ? {} : { tools: source.tools }),
          ...(source.toolDefinitions === undefined
            ? {}
            : { toolDefinitions: source.toolDefinitions }),
          ...(source.adopted === true ? { adopted: true as const } : {}),
          binding: providerResumeBinding({
            instanceId: options.instanceId,
            sessionId: input.sessionId,
            projectRoot: input.projectRoot,
            mode: input.mode,
            modelId: input.modelId,
          }),
        };
      }),
    );
  };

  return {
    kind: "codex",
    conversationOwnership: "provider",
    toolCatalogContinuation,
    contextFacts,
    forkSession,
    ...(sessionOwnership === undefined
      ? {}
      : {
          nativeSessions: makeCodexNativeSessions({
            instanceId: options.instanceId,
            heldSessions: () => sessionOwnership.held("codex"),
            catalog: sessionCatalog,
          }),
        }),
    probe: ({ instanceId }) =>
      instanceId !== options.instanceId
        ? Effect.fail(failure("invalid-configuration", "Provider instance does not match driver."))
        : Effect.gen(function* () {
            const runtime = yield* acquireRuntime(options, clientFactory, CATALOG_AUTHORITY);
            const accountResult = yield* request(runtime.client.accountRead);
            const models = yield* readModels(runtime.client);
            const mentions = yield* Effect.promise(() => codexMentions(runtime.client));
            const environment = yield* Effect.promise(() => resolveCodexLaunchEnvironment(options));
            // A Bedrock sign-in through an AWS profile or exported credentials
            // is refused only for a Strict session, when its lease starts;
            // the account itself stays ready for every other thread.
            const probed = normalizeProbe(
              instanceId,
              runtime.version,
              accountResult,
              models,
              clock(),
              codexProviderCredential(environment ?? process.env),
            );
            const result = mentions.length === 0 ? probed : { ...probed, mentions };
            // Publish the fresh catalog like the other drivers do, so a caller
            // that probes before opening a session (Chat probes before every
            // turn) validates model options and turn input against it even
            // when no Settings check ran on this server yet.
            options.runtimeRegistry.setObservedState(result);
            return result;
          }),
    listMentions: (input) => {
      if (String(input.instanceId) !== String(options.instanceId)) {
        return Effect.fail(
          failure("invalid-configuration", "Provider instance does not match driver."),
        );
      }
      if (
        input.projectRoot !== undefined &&
        (!isAbsolute(input.projectRoot) || resolve(input.projectRoot) !== input.projectRoot)
      ) {
        return Effect.fail(
          failure(
            "invalid-configuration",
            "Provider Project root must be an absolute normalized path.",
          ),
        );
      }
      const includeProject = input.nativeSetup?.skills === true && input.projectRoot !== undefined;
      return Effect.scoped(
        Effect.gen(function* () {
          // On macOS/Linux the account-only catalog lease runs in a scratch
          // sandbox with no read grant to the Project folder; listing a
          // Project's skills uses a short-lived folder-scoped read-only grant.
          const runtime =
            includeProject && input.projectRoot !== undefined
              ? yield* acquireRuntime(
                  options,
                  clientFactory,
                  { kind: "catalog", readOnlyFolders: [input.projectRoot] },
                  JSON.stringify([CODEX_MENTIONS_LEASE, input.projectRoot]),
                  0,
                )
              : yield* acquireRuntime(options, clientFactory, CATALOG_AUTHORITY);
          return yield* Effect.promise(() =>
            codexMentions(runtime.client, {
              ...(input.projectRoot === undefined ? {} : { projectRoot: input.projectRoot }),
              includeProjectSkills: includeProject,
            }),
          );
        }),
      );
    },
    acquire: ({
      instanceId,
      projectRoot,
      mode,
      extraFolders = [],
      attachmentsFolder,
      sandboxPolicy,
      serverPlacement,
      permissionPersistence: threadPersistence,
    }) => {
      if (instanceId !== options.instanceId) {
        return Effect.fail(
          failure("invalid-configuration", "Provider instance does not match driver."),
        );
      }
      const readOnlyFolders = attachmentsFolder === undefined ? [] : [attachmentsFolder];
      if (
        [projectRoot, ...extraFolders, ...readOnlyFolders].some(
          (root) => !isAbsolute(root) || resolve(root) !== root,
        )
      ) {
        return Effect.fail(
          failure(
            "invalid-configuration",
            "Provider Project root must be an absolute normalized path.",
          ),
        );
      }
      const threadMode = mode ?? THREAD_ROUTE.checkout;
      // The process is leased when the first session names its posture, so
      // one lease is one root under one mode and posture and Octant's profile
      // can be exact for it.
      // A lease that runs Codex's own subagents is its own process: the flag
      // rides on the command line and cannot change on a running process, so
      // it is part of the posture the key names. So is the account's own
      // memory, which rides there too: it is read from the person's switch
      // here, so a lease started after they change it is a new process.
      const keepsOwnMemory = (executionPolicy: ProviderExecutionPolicy, strict: boolean) =>
        providerOwnMemoryLaunches({
          accountAllows: options.ownMemory?.() === true,
          mode,
          executionPolicy,
          // Codex writes memories by itself after a turn, into
          // `~/.codex/memories`, outside any tool call Octant's gate sees, so
          // under Strict its memory stays off in Plan and Chat; outside
          // Strict the person's setting decides there too.
          memoryWrites: "background",
          strict,
        });
      const platform = options.platform ?? process.platform;
      const isWindowsStrictConfined = (posture: CodexLeasePosture): boolean =>
        platform === "win32" &&
        posture.executionPolicy === "full-access" &&
        (posture.explicitStrict || sandboxPolicy !== undefined);
      // Every Windows Strict confined session or resume gets its own fresh
      // confined process, never sharing across threads or adopting an earlier
      // process.
      const windowsStrictNonce = randomUUID();
      // Strict is part of the key too: a lease outside Strict gets the host's
      // environment, and below Full access Codex's own sandbox in place of
      // Octant's profile, so a Strict and a non-Strict session never share a
      // process. So is the person's telemetry switch, whose analytics
      // override rides on the command line: a lease started after they
      // change it is a new process, and an idle one from before is not
      // reused with the old value.
      const leaseKey = (posture: CodexLeasePosture) => {
        const { executionPolicy, ownSubagents, fullAccessSandbox, strict, ownTelemetry } = posture;
        const windowsConfined = isWindowsStrictConfined(posture);
        return JSON.stringify([
          // A folder on a server is not the folder of the same path here.
          ...(serverPlacement === undefined ? [] : [`server:${serverPlacement.serverName}`]),
          projectRoot,
          // The read-only folders ride with the extra folders, so a lease's
          // shape (root, folders, mode, posture) stays what idle-lease
          // matching reads.
          [...extraFolders, ...readOnlyFolders.map((folder) => `read-only:${folder}`)],
          threadMode,
          `${executionPolicy}${ownSubagents ? "+own-subagents" : ""}${
            keepsOwnMemory(executionPolicy, strict) ? "+own-memory" : ""
          }${ownTelemetry ? "+own-telemetry" : ""}${strict ? "" : "+not-strict"}${
            // A command accepted for the session stays accepted in the process
            // that holds its thread, so a thread whose approvals now hold for
            // one call each never resumes there.
            threadPersistence === "project-default" ? "+one-call-approvals" : ""
          }`,
          ...(fullAccessSandbox ? ["+sandbox"] : []),
          // A Strict process launched with other host variables let through
          // is not reused for this list.
          ...(posture.github ? [posture.github] : []),
          ...(posture.credentialPassThrough.length === 0
            ? []
            : [{ credentialPassThrough: posture.credentialPassThrough }]),
          {
            strict: strict ?? "legacy",
            ...(windowsConfined ? { windowsStrictNonce } : {}),
          },
          ...(sandboxPolicy === undefined ? [] : [sandboxPolicy]),
        ]);
      };
      const leaseFor = (posture: CodexLeasePosture) =>
        Effect.gen(function* () {
          const { executionPolicy, ownSubagents, fullAccessSandbox, strict, explicitStrict } =
            posture;
          const windowsConfined = isWindowsStrictConfined(posture);
          const runtime = yield* acquireRuntime(
            options,
            clientFactory,
            {
              kind: "thread",
              ...(sandboxPolicy === undefined ? {} : { sandboxPolicy }),
              root: projectRoot,
              ...(extraFolders.length === 0 ? {} : { extraFolders }),
              ...(readOnlyFolders.length === 0 ? {} : { readOnlyFolders }),
              mode: threadMode,
              executionPolicy,
              ...(ownSubagents ? { ownSubagents: true as const } : {}),
              ...(keepsOwnMemory(executionPolicy, strict) ? { ownMemory: true as const } : {}),
              ...(posture.ownTelemetry ? { ownTelemetry: true as const } : {}),
              ...(fullAccessSandbox ? { fullAccessSandbox: true as const } : {}),
              ...(explicitStrict && executionPolicy === "full-access"
                ? { strict: true as const }
                : strict
                  ? {}
                  : { strict: false as const }),
            },
            leaseKey(posture),
            windowsConfined || posture.github ? 0 : undefined,
            serverPlacement,
            posture.credentialPassThrough,
            posture.github,
          );
          // Turn starts probe first, but not every caller does (compaction,
          // summaries, agent runs), so the session itself refuses too. Only
          // Strict refuses a Bedrock sign-in through an AWS profile or
          // exported credentials; outside it Codex signs in as on its own.
          if (!strict) return runtime;
          const accountResult = yield* request(runtime.client.accountRead);
          const bedrockSignIn = yield* readCodexBedrockSignIn(
            runtime.client,
            accountResult,
            options.environment ?? process.env,
          );
          if (bedrockSignIn?.status === "refused") {
            return yield* Effect.fail(failure("incompatible", codexBedrockRefusal(bedrockSignIn)));
          }
          return runtime;
        });
      // Measured with codex-cli 0.164.0: a thread stays loaded in the
      // app-server that last ran it, `thread/unsubscribe` does not unload it,
      // and another app-server's resume is refused ("already has an active
      // writer") until that process ends. A thread whose posture changed
      // between turns, whose own subagents were turned on or off, or whose
      // Project gained or lost an extra folder, last ran under another lease
      // of this root and mode, idle for up to its delay, so every idle lease of
      // this root and mode other than the one this resume uses closes now. The
      // folder set is matched loosely on purpose: the old set is gone from the
      // Project by the time the thread resumes. One a connection still holds
      // keeps running and the resume reports the conflict.
      const closeIdleOtherLeases = (posture: CodexLeasePosture) =>
        Effect.promise(() =>
          options.runtimeRegistry.closeIdleLeasesWhere(options.instanceId, (lease) => {
            if (lease === leaseKey(posture)) return false;
            const parsed = codexThreadLease(lease);
            return (
              parsed?.server === serverPlacement?.serverName &&
              parsed?.root === projectRoot &&
              parsed.mode === threadMode
            );
          }),
        );
      return Effect.gen(function* () {
        return yield* makeConnection(
          options,
          leaseFor,
          closeIdleOtherLeases,
          projectRoot,
          extraFolders,
          mode,
          serverPlacement,
          sandboxPolicy !== undefined,
          sandboxPolicy?.policy.filesystem.readWriteRoots ?? [],
          {
            instanceId: options.instanceId,
            clock,
            makeCorrelation,
            makeRequestId,
            makeTaskId,
            makeToolCallId,
            subagentLineage,
            subagentUsage,
            heldForNextTurn,
          },
        );
      });
    },
  };
}

const CATALOG_AUTHORITY: CodexLaunchAuthority = { kind: "catalog" };
/** The lease prefix of the short-lived process each session copy is made on. */
const CODEX_SESSION_COPY_LEASE = "codex-session-copy";
/** The lease prefix of the short-lived read-only process used to list a Project's Codex skills. */
const CODEX_MENTIONS_LEASE = "codex-project-mentions";

/**
 * Everything one thread lease's process is launched for. None of it can
 * change on a running process, so a connection keeps the posture its first
 * session named.
 */
interface CodexLeasePosture {
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly ownSubagents: boolean;
  readonly fullAccessSandbox: boolean;
  /** Absent from a session start or resume reads as Strict. */
  readonly strict: boolean;
  /** True only when the caller explicitly requested canonical Strict. */
  readonly explicitStrict: boolean;
  /**
   * The person lets providers send their own telemetry and the lease is
   * outside Strict and outside Octant's sandbox, so Codex's analytics follow
   * the person's own `config.toml`; under Strict, and in a thread that keeps
   * or chose a sandbox, the channel is closed whatever they chose.
   */
  readonly ownTelemetry: boolean;
  /**
   * The host variables the person lets through to Codex under Strict,
   * sorted; empty outside Strict, where the list changes nothing a launch
   * receives. A process keeps the list it launched with.
   */
  readonly github: ProviderOwnChannels["github"];
  readonly credentialPassThrough: ReadonlyArray<string>;
}

function codexLeasePosture(
  input: {
    readonly executionPolicy: ProviderExecutionPolicy;
    readonly nativeSetup?: ProviderNativeSetup;
    readonly fullAccessSandbox?: boolean;
    readonly strict?: boolean;
    readonly ownChannels?: ProviderOwnChannels;
  },
  /** The thread chose a sandbox policy, which may be saved without Strict. */
  sandboxPolicySelected: boolean,
): CodexLeasePosture {
  const strict = input.strict !== false;
  return {
    executionPolicy: input.executionPolicy,
    ownSubagents: codexRunsOwnSubagents(input),
    fullAccessSandbox: input.fullAccessSandbox === true,
    strict,
    explicitStrict: input.strict === true,
    ownTelemetry: launchOwnChannels(
      strict || input.fullAccessSandbox === true || sandboxPolicySelected,
      input.ownChannels,
    ).telemetry,
    github: strict ? undefined : input.ownChannels?.github,
    credentialPassThrough: strict
      ? [...new Set(input.ownChannels?.credentialPassThrough ?? [])].sort()
      : [],
  };
}

interface CodexLeasedRuntime {
  readonly client: CodexClientPort;
  readonly version: string;
  readonly exited: Promise<void>;
  /** Whether the process launched without Octant's egress proxy, so its commands reach every host. */
  readonly networkOpen: boolean;
  /** Codex on a server: the server login's sign-ins its own sandbox refuses. */
  readonly protectedSignIns?: CodexAppServerConnection["protectedSignIns"];
}

/**
 * The server, root and mode a thread lease key names, or undefined for any
 * other lease. A server lease leads with `server:<name>`; a local root is an
 * absolute path, so the two never read as each other.
 */
function codexThreadLease(
  lease: string,
):
  | { readonly server: string | undefined; readonly root: string; readonly mode: string }
  | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(lease);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  const head: unknown = parsed[0];
  const server =
    typeof head === "string" && head.startsWith("server:")
      ? head.slice("server:".length)
      : undefined;
  const fields: ReadonlyArray<unknown> = server === undefined ? parsed : parsed.slice(1);
  if (fields.length < 4 || fields.length > 7 || typeof fields[3] !== "string") return undefined;
  const [root, , mode] = fields;
  return typeof root === "string" && typeof mode === "string" ? { server, root, mode } : undefined;
}

function acquireRuntime(
  options: CodexDriverOptions,
  clientFactory: (connection: CodexAppServerConnection) => CodexClientPort,
  authority: CodexLaunchAuthority,
  lease?: string,
  idleMs?: number,
  server?: ProviderServerPlacement,
  credentialPassThrough: ReadonlyArray<string> = [],
  github?: ProviderOwnChannels["github"],
) {
  return options.runtimeRegistry.acquireRuntime<CodexLeasedRuntime>(options.instanceId, {
    idleMs:
      idleMs ??
      (authority.kind === "thread" && authority.sandboxPolicy !== undefined
        ? 0
        : (options.idleLeaseMs ?? 30_000)),
    ...(lease === undefined ? {} : { lease }),
    start: async () => {
      const scope = await Effect.runPromise(Scope.make());
      let receipt: Awaited<ReturnType<ProviderRuntimeRegistry["trackProcess"]>> | undefined;
      try {
        // Codex on a server signs in as that server's login; no environment
        // or credential of this host goes there.
        const environment =
          server === undefined
            ? await resolveCodexLaunchEnvironment(
                options,
                !(authority.kind === "thread" && authority.strict === false),
                credentialPassThrough,
              )
            : undefined;
        const processExit = await Effect.runPromiseExit(
          options.process
            .start({
              binaryPath: options.binaryPath,
              authority,
              ...(server === undefined ? {} : { server }),
              ...(environment === undefined
                ? {}
                : { environment: githubLaunchEnvironment(environment, github) }),
              onProcessStarted: async (process) => {
                receipt = await options.runtimeRegistry.trackProcess(options.instanceId, process);
                return receipt;
              },
            })
            .pipe(Effect.provideService(Scope.Scope, scope)),
        );
        if (Exit.isFailure(processExit)) {
          const typed = Option.getOrUndefined(Cause.findErrorOption(processExit.cause));
          throw typed ?? failure("provider-failed", "Codex runtime failed to start.");
        }
        const connection = processExit.value;
        return {
          value: {
            client: clientFactory(connection),
            version: connection.version,
            exited: connection.exited,
            networkOpen: connection.networkOpen === true,
            ...(connection.protectedSignIns === undefined
              ? {}
              : { protectedSignIns: connection.protectedSignIns }),
          },
          pid: connection.pid,
          ...(receipt === undefined ? {} : { receipt }),
          exited: connection.exited,
          close: () => Effect.runPromise(Scope.close(scope, Exit.void)),
        };
      } catch (error) {
        await Effect.runPromise(Scope.close(scope, Exit.void));
        throw error;
      }
    },
  });
}

function readModels(
  client: CodexClientPort,
): Effect.Effect<ReadonlyArray<CodexModelListResult["data"][number]>, ProviderFailure> {
  return Effect.tryPromise({
    try: async () => {
      const models: CodexModelListResult["data"][number][] = [];
      const cursors = new Set<string>();
      let cursor: string | undefined;
      for (let page = 0; page < MAX_MODEL_PAGES; page += 1) {
        const result = await client.modelList(cursor);
        models.push(...result.data);
        if (result.nextCursor === null) return models;
        if (cursors.has(result.nextCursor)) {
          throw failure("protocol", "Codex model pagination repeated a cursor.");
        }
        cursors.add(result.nextCursor);
        cursor = result.nextCursor;
      }
      throw failure("protocol", "Codex model pagination exceeded the supported bound.");
    },
    catch: providerFailure,
  });
}

/**
 * Read only under Strict: outside it Codex signs in to Bedrock as it does on
 * its own, through an AWS profile or exported credentials too (Architecture:
 * "Octant adds no restrictions of its own unless Strict is on", Codex
 * sign-ins).
 *
 * The Bedrock sign-in the runtime would use, or `undefined` when its active
 * provider is not Bedrock. Codex reports a Bedrock account itself; an older
 * runtime that does not is recognised from the account's `config.toml`. The
 * provider table comes from the effective config without a `cwd`, which is
 * complete for this question: Codex ignores `model_provider` and
 * `model_providers` in a Project's own config (`PROJECT_LOCAL_CONFIG_DENYLIST`
 * in codex-rs `config/src/loader/mod.rs`, rust-v0.162.1).
 */
function readCodexBedrockSignIn(
  client: CodexClientPort,
  accountResult: CodexAccountReadResult,
  environment: NodeJS.ProcessEnv,
): Effect.Effect<CodexBedrockSignIn | undefined, ProviderFailure> {
  const reported = accountResult.account?.type === "amazonBedrock" ? accountResult.account : null;
  if (reported === null && !codexConfiguresBedrock(environment)) {
    return Effect.succeed(undefined);
  }
  return request(() => client.configRead({})).pipe(
    Effect.map(({ config }) =>
      codexBedrockSignIn({
        providerConfig: codexSelectedProviderConfig(config),
        usesCodexManagedCredentials: reported?.usesCodexManagedCredentials === true,
        environment,
      }),
    ),
  );
}

const CODEX_BEDROCK_RECOVERY =
  "Turn Strict off for this thread, or use a Bedrock API key for this account instead: sign this Codex account in to Bedrock with an API key, or, for the first Codex account, set AWS_BEARER_TOKEN_BEDROCK and AWS_REGION where Octant starts.";

function codexBedrockRefusal(
  signIn: Extract<CodexBedrockSignIn, { readonly status: "refused" }>,
): string {
  switch (signIn.source) {
    case "aws-profile":
      return `This Codex account signs in to Amazon Bedrock with the AWS profile its config names in aws.profile. Strict refuses it, because the Codex runtime's commands could read that profile's reusable keys in the AWS shared config. Remove aws.profile. ${CODEX_BEDROCK_RECOVERY}`;
    case "credential-export":
      return `This Codex account signs in to Amazon Bedrock through the aws.credential_export command in its config, which hands the runtime general-purpose AWS keys. Strict refuses it, because the Codex runtime's commands could use them. Remove aws.credential_export. ${CODEX_BEDROCK_RECOVERY}`;
    case "aws-default-chain":
      return `This Codex account has no Bedrock API key, so Codex would sign in to Amazon Bedrock from the AWS shared config, an AWS profile, SSO, or AWS IAM keys. Strict refuses it, because the Codex runtime's commands could read those reusable credentials. ${CODEX_BEDROCK_RECOVERY}`;
  }
}

/** `ready` also covers a custom model provider or an API key; only a ChatGPT account is a plan sign-in. */
function codexAccountAuthentication(
  accountResult: CodexAccountReadResult,
): ProviderAccountAuthentication {
  switch (accountResult.account?.type) {
    case "chatgpt":
      return "subscription";
    case "apiKey":
      return "api-key";
    case undefined:
      return "none";
    default:
      return "other";
  }
}

function normalizeProbe(
  instanceId: ProviderInstanceId,
  version: string,
  accountResult: CodexAccountReadResult,
  sourceModels: ReadonlyArray<CodexModelListResult["data"][number]>,
  observedAt: string,
  providerCredential?: CodexProviderCredential,
): ProviderProbeResult {
  const models = sourceModels
    .filter((source) => !source.hidden && source.id.trim().length > 0)
    .map((source) => {
      const reasoning = source.supportedReasoningEfforts
        .map(({ reasoningEffort }) => reasoningEffort.trim())
        .filter((value) => value.length > 0);
      const tiers = source.serviceTiers
        .map(({ id }) => id.trim())
        .filter((value) => value.length > 0);
      return {
        id: source.id as never,
        displayName: source.displayName.trim() || source.id,
        source: "discovered" as const,
        verification: "verified" as const,
        reasoning: reasoning.length > 0 ? ("supported" as const) : ("unsupported" as const),
        inputModalities:
          source.inputModalities.length > 0 ? [...source.inputModalities] : (["text"] as const),
        // The CLI reports a modality list per model; an empty list is no
        // report, so the capability stays absent (unknown) rather than
        // pretending text-only was observed.
        ...(source.inputModalities.length > 0
          ? {
              imageInput: source.inputModalities.includes("image")
                ? ("supported" as const)
                : ("unsupported" as const),
            }
          : {}),
        options: [
          ...(reasoning.length > 0
            ? [
                {
                  id: "reasoning",
                  displayName: "Reasoning",
                  kind: "selection" as const,
                  values: reasoning as [string, ...string[]],
                },
              ]
            : []),
          ...(tiers.length > 0
            ? [
                {
                  id: "service-tier",
                  displayName: "Service tier",
                  kind: "selection" as const,
                  values: tiers as [string, ...string[]],
                },
              ]
            : []),
        ],
      };
    });
  // account/read answers requiresOpenaiAuth: false for a provider that
  // authenticates outside the OpenAI login without checking whether that
  // credential exists. The provider's own env_key, absent from the runtime's
  // allowlisted environment, is the missing piece the probe has to name
  // itself.
  const missingCredential =
    !accountResult.requiresOpenaiAuth && providerCredential?.present === false
      ? providerCredential.envKey
      : undefined;
  const ready =
    models.length > 0 &&
    missingCredential === undefined &&
    (accountResult.account !== null || !accountResult.requiresOpenaiAuth);
  return decodeProviderProbeResult({
    instanceId,
    readiness: ready ? "ready" : "unauthenticated",
    accountAuthentication: codexAccountAuthentication(accountResult),
    processState: "running",
    detectedVersion: version,
    models,
    capabilities: codexThreadCapabilities(models, version),
    commands: [CODEX_REVIEW_COMMAND],
    ...(ready
      ? { lastSuccessfulProbeAt: observedAt as UtcTimestamp }
      : {
          message:
            missingCredential === undefined
              ? "Authenticate Codex and make at least one usable model available."
              : `The active model provider's credential variable ${missingCredential} is not available to the Codex runtime.`,
        }),
    observedAt: observedAt as UtcTimestamp,
  });
}

interface ConnectionFactories {
  readonly instanceId: ProviderInstanceId;
  readonly clock: () => string;
  readonly makeCorrelation: () => string;
  readonly makeRequestId: () => string;
  readonly makeTaskId: () => string;
  readonly makeToolCallId: () => string;
  /** Each of Codex's own subagent threads, by the thread that started it; shared by the driver's connections. */
  readonly subagentLineage: Map<string, string>;
  /** The latest usage Codex reported on each of its own subagent threads, bounded like the lineage. */
  readonly subagentUsage: Map<string, ProviderChildUsage>;
  /**
   * What a `/review` turn carried that a release without `thread/inject_items`
   * could not add to the session's thread, by that thread, for its next turn;
   * shared by the driver's connections, since each turn's session ends with it.
   */
  readonly heldForNextTurn: Map<string, CodexHeldTurnInput>;
}

/** A turn's context and attachments a review could not hand to its thread. */
export interface CodexHeldTurnInput {
  readonly context: ReadonlyArray<ProviderContextBlock>;
  readonly attachments: ProviderTurnInput["attachments"];
}

/** Threads whose held input is kept; the oldest goes first. */
const MAX_CODEX_HELD_THREADS = 64;

/**
 * The turn with what an earlier review held for its thread ahead of what it
 * carries itself, and what still waits after it. The turn's own context and
 * attachments always go; held ones fill what room the limits leave, oldest
 * first, and the rest stays held rather than being dropped. A held standing
 * block goes only while the turn neither restates Octant's context (a
 * restatement replaces every earlier block, so a withdrawn one must not come
 * back) nor carries a newer version of the same block; waiting messages and
 * other one-time blocks always go.
 */
export function withHeldTurnInput(
  input: ProviderTurnInput,
  held: CodexHeldTurnInput | undefined,
): { readonly input: ProviderTurnInput; readonly deferred: CodexHeldTurnInput | undefined } {
  if (held === undefined) return { input, deferred: undefined };
  const own = input.context ?? [];
  const restates = own.some(
    (block) => block.kind === "instructions" && block.text === PROVIDER_CONTEXT_RESTATED,
  );
  const ownIdentities = new Set(own.map(providerContextIdentity));
  const stillHeld = held.context.filter((block) =>
    block.kind === "instructions" && block.text === PROVIDER_CONTEXT_RESTATED
      ? !restates
      : isStandingProviderContext(block)
        ? !restates && !ownIdentities.has(providerContextIdentity(block))
        : true,
  );
  const contextRoom = Math.max(0, MAX_PROVIDER_CONTEXT_BLOCKS - own.length);
  const attachmentRoom = Math.max(0, MAX_PROVIDER_ATTACHMENTS - input.attachments.length);
  const context = [...stillHeld.slice(0, contextRoom), ...own];
  const deferredContext = stillHeld.slice(contextRoom);
  const deferredAttachments = held.attachments.slice(attachmentRoom);
  return {
    input: {
      ...input,
      ...(context.length === 0 ? {} : { context }),
      attachments: [...held.attachments.slice(0, attachmentRoom), ...input.attachments],
    },
    deferred:
      deferredContext.length === 0 && deferredAttachments.length === 0
        ? undefined
        : { context: deferredContext, attachments: deferredAttachments },
  };
}

/** What a file change's own places may take of the pending call that holds them (`MAX_PROVIDER_APPROVAL_CALL_INPUT_LENGTH`). */
const MAX_CODEX_LISTED_FILES_CHARACTERS = 7_000;
/** How far a subagent's subagents are followed back to the thread that owns them. */
const MAX_CODEX_SUBAGENT_DEPTH = 8;
/** Subagent threads a driver remembers; the oldest is forgotten first. */
const MAX_CODEX_SUBAGENT_LINEAGE = 1_024;

/** Every agent thread a subagent call names: the ones it started and the ones it reports on. */
function codexSubagentThreads(item: CodexSubagentCall): ReadonlyArray<string> {
  return [...new Set([...item.receiverThreadIds, ...Object.keys(item.agentsStates ?? {})])];
}

/**
 * The client a connection holds before its first session leases a process.
 * Every session operation runs after that lease, so a call here is a session
 * Octant never started.
 */
const UNLEASED_CODEX_CLIENT: CodexClientPort = (() => {
  const refused = () => Promise.reject(failure("protocol", "Codex session is not active."));
  return {
    accountRead: refused,
    rateLimitsRead: refused,
    modelList: refused,
    configRead: refused,
    skillsList: refused,
    threadStart: refused,
    threadResume: refused,
    turnStart: refused,
    turnInterrupt: refused,
    respondApproval: refused,
    respondTool: refused,
    subscribe: () => () => undefined,
  };
})();

function makeConnection(
  options: CodexDriverOptions,
  leaseFor: (
    posture: CodexLeasePosture,
  ) => Effect.Effect<CodexLeasedRuntime, ProviderFailure, Scope.Scope>,
  closeIdleOtherLeases: (posture: CodexLeasePosture) => Effect.Effect<void>,
  projectRoot: string,
  extraFolders: ReadonlyArray<string>,
  mode: ProviderAcquireInput["mode"],
  serverPlacement: ProviderServerPlacement | undefined,
  /** The thread chose a sandbox policy, which keeps Octant's profile. */
  sandboxPolicySelected: boolean,
  /** The chosen policy's writable folders, which Windows Strict hands Codex's own sandbox. */
  policyWritableRoots: ReadonlyArray<string>,
  factories: ConnectionFactories,
): Effect.Effect<ProviderConnection, never, Scope.Scope> {
  return Effect.gen(function* () {
    const connectionScope = yield* Effect.scope;
    let client = UNLEASED_CODEX_CLIENT;
    let version = "";
    let leased: CodexLeasePosture | undefined;
    let leasedNetworkOpen = false;
    let leasedServerSignIns: CodexAppServerConnection["protectedSignIns"];
    let closed = false;
    const queue = yield* Queue.unbounded<ProviderRuntimeEvent, Cause.Done>();
    const sessions = new Map<ProviderSessionId, SessionState>();
    const sessionsByThread = new Map<string, SessionState>();
    /**
     * The session that owns one of Codex's own subagent threads: its parent
     * thread, or the parent's parent for a subagent a subagent started. The
     * lineage lives with the driver, not this connection, because each turn
     * acquires a new connection and a subagent outlives the turn that started
     * it; the resumed session is found again by its Codex thread.
     */
    const subagentOwner = (threadId: string): SessionState | undefined => {
      let current = threadId;
      for (let depth = 0; depth < MAX_CODEX_SUBAGENT_DEPTH; depth += 1) {
        const parentThread = factories.subagentLineage.get(current);
        if (parentThread === undefined) return undefined;
        const owner = sessionsByThread.get(parentThread);
        if (owner !== undefined) return owner;
        current = parentThread;
      }
      return undefined;
    };
    const recordSubagent = (childThreadId: string, parentThreadId: string) => {
      const lineage = factories.subagentLineage;
      if (childThreadId === parentThreadId) return;
      lineage.delete(childThreadId);
      lineage.set(childThreadId, parentThreadId);
      // The oldest entry goes first once the driver has seen this many.
      if (lineage.size > MAX_CODEX_SUBAGENT_LINEAGE) {
        const oldest = lineage.keys().next().value;
        if (oldest !== undefined) lineage.delete(oldest);
      }
    };
    const pendingApprovalOwners = new Map<string, ProviderSessionId>();
    /** Each pending approval's call, for an automatic reviewer; never published. */
    const approvalCalls = new Map<string, ProviderApprovalCall>();
    const abortedToolSignal = (() => {
      const controller = new AbortController();
      controller.abort();
      return controller.signal;
    })();
    let unsubscribe: (() => void) | undefined;
    let pendingLifecycleRegistrations = 0;
    const modeThreadConfig = (
      nativeSetup: ProviderNativeSetup | undefined,
      executionPolicy: ProviderExecutionPolicy,
      blockedTools: ReadonlyArray<string> = [],
      serversOff: ReadonlyArray<string> = [],
    ): Effect.Effect<CodexThreadConfig, ProviderFailure> =>
      Effect.gen(function* () {
        // The person's own Project skills load as Codex loads them, so none
        // is switched off and none needs listing first.
        const skills =
          nativeSetup?.skills === true
            ? undefined
            : yield* codexProjectSkillsConfig(client, version, projectRoot);
        const modeConfig =
          mode === THREAD_ROUTE.text
            ? nativeSetup?.toolServers === true
              ? CODEX_FOLDERLESS_OWN_TOOL_SERVERS_CONFIG
              : yield* codexFolderlessThreadConfig(client, projectRoot)
            : executionPolicy === "plan"
              ? yield* codexPlanThreadConfig(
                  client,
                  projectRoot,
                  planReadOnlyToolServers({
                    executionPolicy,
                    setup: nativeSetup,
                    marked: options.planMcpServers?.() ?? [],
                  }),
                )
              : {};
        const webConfig =
          nativeSetup?.webTools === true
            ? modeConfig
            : { ...modeConfig, ...CODEX_WEB_SEARCH_OFF_CONFIG };
        const withSkills = skills === undefined ? webConfig : { ...webConfig, skills };
        return yield* codexBlockedToolsConfig(
          client,
          projectRoot,
          withSkills,
          blockedTools,
          serversOff,
        );
      });

    // Windows has no Octant profile to hold Plan read-only, so a Plan session
    // there outside Strict keeps Codex's own read-only sandbox; Strict is
    // refused there before the process starts.
    // A server has no Octant profile either: Octant's sandbox cannot run
    // there, so a server Plan session takes Codex's own read-only sandbox.
    const codexPlanRunsNativeSandbox = (input: {
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly strict?: boolean;
    }) =>
      ((options.platform ?? process.platform) === "win32" || serverPlacement !== undefined) &&
      mode !== THREAD_ROUTE.text &&
      input.executionPolicy === "plan" &&
      input.strict === false;
    const hostPlatform = options.platform ?? process.platform;
    /** Windows Strict at Full access, which runs Codex's commands in Codex's own sandbox. */
    const windowsStrictFullAccess = (input: {
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly strict?: boolean;
    }) =>
      hostPlatform === "win32" &&
      input.executionPolicy === "full-access" &&
      (input.strict === true || sandboxPolicySelected);
    const sessionSandbox = (input: {
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly fullAccessSandbox?: boolean;
      readonly strict?: boolean;
    }): CodexSessionSandbox =>
      windowsStrictFullAccess(input)
        ? {
            kind: "native",
            writableRoots: [...new Set([projectRoot, ...extraFolders, ...policyWritableRoots])],
            holdsStrict: true,
          }
        : (process.platform === "win32" && input.strict !== true) ||
            codexRunsNativeSandbox({
              mode: mode ?? THREAD_ROUTE.checkout,
              executionPolicy: input.executionPolicy,
              strict: input.strict,
              fullAccessSandbox: input.fullAccessSandbox,
              sandboxPolicySelected,
            }) ||
            codexPlanRunsNativeSandbox(input)
          ? { kind: "native", writableRoots: [projectRoot, ...extraFolders] }
          : OCTANT_SANDBOX;
    /**
     * Windows Strict's profile for Codex's own sandbox: the session's folders
     * writable and every store the secret guard protects denied.
     */
    /** The Windows Strict profile admitted by the last session start on this connection. */
    let windowsStrictPrepared: CodexPermissionProfile | undefined;
    const windowsStrictProfile = (launchEnvironment: NodeJS.ProcessEnv | undefined) => {
      const sandbox = sessionSandbox({ executionPolicy: "full-access", strict: true });
      return codexWindowsStrictProfile({
        writableRoots: sandbox.kind === "native" ? sandbox.writableRoots : [],
        protectedEntries: [
          ...secretGuardEntries({
            platform: "win32",
            homeDirectory: launchEnvironment?.USERPROFILE,
          }),
          ...threadSecretGuardEntries("win32"),
        ],
        codexHome:
          launchEnvironment?.CODEX_HOME ??
          win32.join(launchEnvironment?.USERPROFILE ?? homedir(), ".codex"),
        networkOpen: leasedNetworkOpen,
      });
    };
    /**
     * Fails a Windows Strict session before its thread starts when Codex's own
     * sandbox cannot hold it: the sandbox's one-time setup is not done, this
     * Codex cannot say, or the protected files cannot all be named to it.
     * Nothing is retried without the sandbox.
     */
    const refuseWindowsStrictSandbox = (input: {
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly strict?: boolean;
    }) =>
      Effect.gen(function* () {
        if (!windowsStrictFullAccess(input)) return;
        const readiness = client.windowsSandboxReadiness;
        const status =
          readiness === undefined
            ? undefined
            : yield* Effect.tryPromise(() => readiness()).pipe(
                Effect.map((result) => result.status),
                Effect.orElseSucceed(() => undefined),
              );
        if (status === undefined) {
          return yield* Effect.fail(
            failure("incompatible", WINDOWS_STRICT_CODEX_SANDBOX_UNSUPPORTED_REFUSAL),
          );
        }
        if (status !== "ready") {
          return yield* Effect.fail(
            failure("incompatible", WINDOWS_STRICT_CODEX_SANDBOX_SETUP_REFUSAL),
          );
        }
        if (!isAtLeastRelease(version, CODEX_PERMISSION_PROFILES_RELEASE)) {
          return yield* Effect.fail(
            failure(
              "incompatible",
              `Codex ${version} cannot take the list of protected files Windows Strict hands its sandbox. Update Codex to ${CODEX_PERMISSION_PROFILES_RELEASE.join(".")} or later, or turn Strict off for this thread.`,
            ),
          );
        }
        const prepared = windowsStrictProfile(options.environment);
        if (prepared.status === "refused") {
          windowsStrictPrepared = undefined;
          return yield* Effect.fail(failure("incompatible", prepared.reason));
        }
        windowsStrictPrepared = prepared.profile;
      });
    /**
     * The profile a session of this posture runs Codex's own sandbox under,
     * read once its process is leased (the network claim follows the lease).
     */
    const nativeProfile = (input: {
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly fullAccessSandbox?: boolean;
      readonly strict?: boolean;
    }): CodexPermissionProfile | undefined => {
      const launchEnvironment =
        input.strict === false
          ? (options.openEnvironment?.() ?? options.environment)
          : options.environment;
      // This host's sign-in paths name nothing on a server; there the list
      // was resolved for the server's login when Codex started on it.
      if (windowsStrictFullAccess(input)) {
        // The profile admitted just before this thread started, never one
        // rebuilt later: a rebuild that failed would leave Codex's built-in
        // sandbox without the denials.
        return windowsStrictPrepared;
      }
      const signIns =
        serverPlacement === undefined
          ? codexProtectedSignIns(
              options.protectedSignIns?.() ?? [],
              launchEnvironment?.CODEX_HOME ?? join(homedir(), ".codex"),
            )
          : (leasedServerSignIns ?? { denied: [], allowed: [] });
      return codexNativePermissionProfile({
        sessionSandbox: sessionSandbox(input),
        policy: input.executionPolicy,
        fullAccessSandbox: input.fullAccessSandbox,
        platform: hostPlatform,
        version,
        networkOpen: leasedNetworkOpen,
        ...signIns,
      });
    };
    /** A posture's thread config, less what each request adds. */
    const postureConfig = (input: {
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly fullAccessSandbox?: boolean;
      readonly strict?: boolean;
      readonly nativeSetup?: ProviderNativeSetup;
    }): Pick<CodexThreadConfig, "default_permissions" | "permissions" | "projects"> => {
      const profile = nativeProfile(input);
      return {
        ...codexProjectTrustConfig({
          projectFolders: [projectRoot, ...extraFolders],
          mode: mode ?? THREAD_ROUTE.checkout,
          executionPolicy: input.executionPolicy,
        }),
        ...(profile === undefined
          ? {}
          : {
              default_permissions: CODEX_OCTANT_PROFILE,
              permissions: { [CODEX_OCTANT_PROFILE]: profile },
            }),
      };
    };
    /**
     * Fails a session on a server whose Codex cannot carry the deny paths for
     * the server login's other provider sign-ins, rather than leave them
     * readable. At Guarded and Accept edits that is a release before
     * permission profiles: Codex's built-in workspace sandbox has no deny
     * field. Plan always: its built-in read-only sandbox has no deny field
     * either, and the only profile Octant has measured Codex taking extends
     * `:workspace`, which can write the folder, so no read-only profile can
     * carry the list.
     */
    const refuseServerUnprotectedSignIns = (input: {
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly fullAccessSandbox?: boolean;
      readonly strict?: boolean;
    }) => {
      if (
        serverPlacement === undefined ||
        // Full access on a server runs with no sandbox (its opt-in sandbox is
        // refused there), so it carries no list.
        input.executionPolicy === "full-access" ||
        sessionSandbox(input).kind !== "native" ||
        input.fullAccessSandbox === true
      ) {
        return Effect.void;
      }
      // Codex on a server always arrives with the list its launch read there;
      // without one the sign-ins cannot be kept out, so nothing runs.
      if (leasedServerSignIns === undefined) {
        return Effect.fail(
          failure(
            "unavailable",
            `Octant could not read the home folder of the login on ${serverPlacement.serverName}, so it cannot keep other providers' sign-ins there out of Codex's reach.`,
          ),
        );
      }
      // An empty list is the person's choice: they removed the Provider
      // sign-ins group from Protected files.
      if (leasedServerSignIns.denied.length === 0) return Effect.void;
      if (input.executionPolicy === "plan") {
        return Effect.fail(
          failure(
            "incompatible",
            `Plan access can't run Codex on ${serverPlacement.serverName}: Codex's read-only sandbox can't keep other providers' sign-ins there out of its reach. Use Guarded instead.`,
          ),
        );
      }
      return (input.executionPolicy === "approval-gated" ||
        input.executionPolicy === "auto-accept-edits") &&
        nativeProfile(input) === undefined
        ? Effect.fail(
            failure(
              "incompatible",
              `Codex ${version} on ${serverPlacement.serverName} cannot keep other providers' sign-ins there out of its reach at this level. Update Codex on the server to ${CODEX_PERMISSION_PROFILES_RELEASE.join(".")} or later, or use Full access.`,
            ),
          )
        : Effect.void;
    };
    /** Fails a Strict session whose Project holds Codex configuration the person has not allowed. */
    const refuseStrictProjectConfig = (input: {
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly strict?: boolean;
      readonly nativeSetup?: ProviderNativeSetup;
    }) => {
      const refusal = codexStrictProjectConfigRefusal({
        projectRoot,
        mode: mode ?? THREAD_ROUTE.checkout,
        executionPolicy: input.executionPolicy,
        strict: input.strict,
        nativeSetup: input.nativeSetup,
      });
      return refusal === undefined ? Effect.void : Effect.fail(failure("incompatible", refusal));
    };
    const offer = (event: ProviderRuntimeEvent) => Effect.runFork(Queue.offer(queue, event));
    /** Forgets the thread a review ran on once its run ends, so nothing more is read from it. */
    const endReview = (state: SessionState) => {
      const reviewThreadId = state.reviewThreadId;
      if (reviewThreadId === undefined) return;
      state.reviewThreadId = undefined;
      state.reviewTarget = undefined;
      state.reviewFindings = undefined;
      state.reviewRecordsFindings = undefined;
      if (sessionsByThread.get(reviewThreadId) === state) sessionsByThread.delete(reviewThreadId);
    };
    /**
     * Codex's own review of the thread's checkout, in every Work and Code
     * mode, as `/review` runs in Codex on its own. It runs inline on an
     * ephemeral thread of its own with no approvals, as Codex's review agent
     * always runs (`AskForApproval::Never`, codex-rs `core/src/tasks/review.rs`),
     * started at the level the session's thread holds. `thread/start` takes
     * that level at once, where the session's thread holds whatever its last
     * turn stated: a Strict thread before its first turn still holds the
     * `read-only` it was started with, which names Codex's own sandbox.
     * Outside Octant's profile Codex's own read-only sandbox starts, as
     * before. Inside it (Strict, Plan, Full access that keeps the sandbox)
     * Codex's own sandbox cannot start (macOS refuses a Seatbelt inside
     * another), so the review thread runs none of its own and Octant's
     * profile holds the level: read-only in Plan, the Project at the guarded
     * levels. Only Chat, which has no Project, never starts one.
     */
    const startReview = (
      state: SessionState,
      target: CodexReviewTarget,
      input: ProviderTurnInput,
      deferred: CodexHeldTurnInput | undefined,
    ): Effect.Effect<void, ProviderFailure> =>
      Effect.gen(function* () {
        if (mode === THREAD_ROUTE.text) {
          return yield* Effect.fail(
            failure("unsupported", "Choose a thread with a Project folder to run a Codex review."),
          );
        }
        const reviewStart = client.reviewStart;
        if (reviewStart === undefined) {
          return yield* Effect.fail(failure("unsupported", "This Codex runtime cannot review."));
        }
        ensureSubscribed();
        // What the turn carries (Octant's context, pending messages, a
        // handoff, the images the person attached) goes into the session's
        // own thread first, where the next turn sees it; the review itself
        // takes only a target. A release that cannot take it still reviews,
        // and the driver holds it for the thread's next turn instead.
        const carried = codexInjectedContext(
          withCarriedToolRules(input, state.carriedTools).context ?? [],
          input.attachments,
        );
        const injects = yield* injectItems(state.threadId, carried);
        const holdsStrict = state.sandbox.kind === "native" && state.sandbox.holdsStrict === true;
        const reviewProfile = holdsStrict ? windowsStrictPrepared : undefined;
        if (holdsStrict && reviewProfile === undefined) {
          return yield* Effect.fail(
            failure(
              "incompatible",
              "Codex cannot review under Windows Strict: its sandbox profile was not admitted.",
            ),
          );
        }
        const reviewThread = yield* request(() =>
          client.threadStart({
            cwd: projectRoot,
            model: state.modelId,
            approvalPolicy: "never",
            // Under Windows Strict the reviewer runs in the session's own
            // profile, so the protected files stay denied to it as well;
            // Codex's built-in read-only sandbox has no deny list.
            ...(reviewProfile === undefined
              ? { sandbox: codexReviewThreadSandbox(state) }
              : { permissions: CODEX_OCTANT_PROFILE }),
            approvalsReviewer: "user",
            config:
              reviewProfile === undefined
                ? state.threadConfig
                : {
                    ...state.threadConfig,
                    default_permissions: CODEX_OCTANT_PROFILE,
                    permissions: { [CODEX_OCTANT_PROFILE]: reviewProfile },
                  },
            ephemeral: true,
          }),
        );
        if (reviewThread.cwd !== projectRoot) {
          return yield* Effect.fail(
            failure("unauthorized", "Codex review thread belongs to a different Project root."),
          );
        }
        state.reviewThreadId = reviewThread.thread.id;
        state.reviewTarget = target;
        state.reviewFindings = undefined;
        state.reviewRecordsFindings = injects !== "unsupported";
        sessionsByThread.set(reviewThread.thread.id, state);
        const started = yield* Effect.tryPromise({
          try: () => reviewStart({ threadId: reviewThread.thread.id, target, delivery: "inline" }),
          catch: (error) =>
            error instanceof CodexRpcClientFailure &&
            error.kind === "remote" &&
            error.remoteCode === -32601
              ? failure("unsupported", "This Codex release cannot start a review.")
              : providerFailure(error),
        }).pipe(Effect.tapError(() => Effect.sync(() => endReview(state))));
        if (
          started.reviewThreadId !== reviewThread.thread.id ||
          (state.activeTurnId !== undefined && state.activeTurnId !== started.turn.id)
        ) {
          endReview(state);
          return yield* Effect.fail(
            failure("protocol", "Codex review response did not match its thread."),
          );
        }
        state.activeTurnId = started.turn.id;
        state.interruptAsked = false;
        state.context ??= makeEventContext(state, factories);
        if (injects === "added" || carried.length === 0) {
          holdForNextTurn(state.threadId, deferred);
          return;
        }
        holdForNextTurn(state.threadId, {
          context: [...(deferred?.context ?? []), ...(input.context ?? [])],
          attachments: [
            ...(deferred?.attachments ?? []),
            ...input.attachments.filter(
              (attachment) => attachmentMediaTypeToModality(attachment.mediaType) === "image",
            ),
          ],
        });
        for (const noted of mapCodexReviewNote(
          state.context,
          "review-carried",
          "This Codex release cannot add a message's context or attachments to its thread without a turn, so the review ran without them; they go with your next message on this thread.",
        ))
          offer(noted);
      });
    /** Keeps what still waits for the thread's next turn, or forgets the thread when nothing does. */
    const holdForNextTurn = (threadId: string, waiting: CodexHeldTurnInput | undefined) => {
      const held = factories.heldForNextTurn;
      held.delete(threadId);
      if (waiting === undefined) return;
      held.set(threadId, waiting);
      if (held.size > MAX_CODEX_HELD_THREADS) {
        const oldest = held.keys().next().value;
        if (oldest !== undefined) held.delete(oldest);
      }
    };
    /**
     * Appends messages to a thread without a turn; `unsupported` on a release
     * without `thread/inject_items`, which leaves the thread as it was.
     */
    const injectItems = (
      threadId: string,
      items: ReadonlyArray<CodexInjectedMessage>,
    ): Effect.Effect<"added" | "unsupported", ProviderFailure> => {
      const threadInjectItems = client.threadInjectItems;
      if (items.length === 0) return Effect.succeed("added");
      if (threadInjectItems === undefined) return Effect.succeed("unsupported");
      return Effect.tryPromise({
        try: () => threadInjectItems({ threadId, items }),
        catch: (error) => error,
      }).pipe(
        Effect.as("added" as const),
        Effect.catch((error) =>
          error instanceof CodexRpcClientFailure &&
          error.kind === "remote" &&
          error.remoteCode === -32601
            ? Effect.succeed("unsupported" as const)
            : Effect.fail(providerFailure(error)),
        ),
      );
    };
    const activate = (state: SessionState) => {
      if (state.active) return;
      state.active = true;
      options.runtimeRegistry.setActiveSessionCount(
        options.instanceId,
        options.runtimeRegistry.activeSessionCount(options.instanceId) + 1,
      );
    };
    const deactivate = (state: SessionState) => {
      endReview(state);
      if (!state.active) return;
      state.active = false;
      options.runtimeRegistry.setActiveSessionCount(
        options.instanceId,
        Math.max(0, options.runtimeRegistry.activeSessionCount(options.instanceId) - 1),
      );
    };
    /**
     * Refuses a request one of Codex's own subagents is still waiting on once
     * nobody can answer it. Its turn is its own, so the parent's ending does
     * not settle it; unanswered, the subagent would wait out of sight.
     */
    const refuseSubagentRequest = (
      providerRequestId: CodexRpcId,
      refusal:
        | { readonly kind: "tool"; readonly reason?: string }
        | { readonly kind: "approval"; readonly result: unknown },
    ) =>
      Effect.runFork(
        request(() =>
          refusal.kind === "tool"
            ? client.respondTool({
                providerRequestId,
                result: {
                  success: false,
                  contentItems: [
                    {
                      type: "inputText",
                      text: refusal.reason ?? "The parent turn has ended; nobody can answer.",
                    },
                  ],
                },
              })
            : client.respondApproval({ providerRequestId, result: refusal.result }),
        ).pipe(Effect.ignore),
      );
    const clearPendingApprovals = (state: SessionState) => {
      for (const [requestId, pending] of state.pendingApprovals) {
        if (pendingApprovalOwners.get(requestId) === state.sessionId) {
          pendingApprovalOwners.delete(requestId);
          if (pending.threadId !== state.threadId) {
            refuseSubagentRequest(pending.providerRequestId, {
              kind: "approval",
              result: declinedApprovalResult(pending),
            });
          }
        }
      }
      state.pendingApprovals.clear();
      // A question set waits on the person like an approval and goes with
      // the turn the same way; Codex drops its request at the turn's end.
      state.pendingQuestion = undefined;
    };
    const clearPendingTools = (state: SessionState) => {
      for (const pending of state.pendingTools.values()) {
        pending.controller.abort();
        if (pending.fromSubagent === true) {
          refuseSubagentRequest(pending.providerRequestId, { kind: "tool" });
        }
      }
      state.pendingTools.clear();
    };
    const unsubscribeWhenIdle = () => {
      if (
        pendingLifecycleRegistrations > 0 ||
        [...sessions.values()].some(({ active }) => active)
      ) {
        return;
      }
      unsubscribe?.();
      unsubscribe = undefined;
    };
    /**
     * Ends a pending compaction with the run that carried it. Only Codex's own
     * report of a failed or bare completed run attests that history was left
     * alone; an interruption, a lost runtime or a report Octant could not read
     * may have landed after the replacement.
     */
    const settleCompaction = (state: SessionState, attestedUnchanged: boolean) => {
      const pending = state.compaction;
      if (pending === undefined) return;
      pending.settle(
        pending.compacted
          ? { kind: "compacted" }
          : {
              kind: "failed",
              message: attestedUnchanged
                ? "Codex could not compact the session."
                : "Codex stopped before the compaction finished.",
              sessionMayHaveChanged: !attestedUnchanged,
            },
      );
    };
    const terminalEvent = (
      state: SessionState,
      value:
        | { readonly kind: "interrupted"; readonly message: string }
        | { readonly kind: "waiting"; readonly message: string }
        | { readonly kind: "failed"; readonly failure: ProviderFailure },
    ) => {
      if (state.terminal) return;
      settleCompaction(state, false);
      state.terminal = true;
      clearPendingApprovals(state);
      clearPendingTools(state);
      deactivate(state);
      const context = state.context ?? makeEventContext(state, factories);
      offer({
        ...value,
        instanceId: options.instanceId,
        sessionId: state.sessionId,
        sequence: context.sequence++,
        correlationId: state.correlationId,
        occurredAt: factories.clock() as UtcTimestamp,
      } as ProviderRuntimeEvent);
      unsubscribeWhenIdle();
    };
    /**
     * A message on one of Codex's own subagent threads. A request it sends
     * is answered through the owning session, below. Of its notifications three
     * things are read: a web search the subagent ran, which marks the owning
     * thread; the files a change of its names, which the approval of that
     * change is judged and worded by; and a subagent call it made, which shows
     * the agents it started, waited on, or closed as child runs under it.
     * Everything else on those threads is Codex's own.
     */
    const observeSubagentThread = (message: CodexServerMessage) => {
      if (message.kind === "request") {
        answerSubagentRequest(message);
        return;
      }
      if (
        message.kind === "notification" &&
        message.method === "thread/tokenUsage/updated" &&
        subagentOwner(message.params.threadId) !== undefined
      ) {
        // The thread's running total; read when the agent is seen finishing.
        const usage = reportedChildUsage(message.params.tokenUsage.total);
        if (usage === undefined) return;
        factories.subagentUsage.delete(message.params.threadId);
        factories.subagentUsage.set(message.params.threadId, usage);
        if (factories.subagentUsage.size > MAX_CODEX_SUBAGENT_LINEAGE) {
          const oldest = factories.subagentUsage.keys().next().value;
          if (oldest !== undefined) factories.subagentUsage.delete(oldest);
        }
        return;
      }
      if (
        message.kind !== "notification" ||
        (message.method !== "item/started" && message.method !== "item/completed")
      ) {
        return;
      }
      const subagentThread = message.params.threadId;
      const owner = subagentOwner(subagentThread);
      const item = message.params.item;
      if (owner === undefined || isUnmodeledThreadItem(item)) return;
      if (message.method === "item/completed" && item.type === "collabAgentToolCall") {
        for (const threadId of codexSubagentThreads(item)) {
          recordSubagent(threadId, subagentThread);
        }
        if (owner.terminal || owner.context === undefined) return;
        for (const mapped of mapCodexSubagentCall(owner.context, item, subagentThread)) {
          if (mapped.kind === "event") offer(mapped.event);
        }
        return;
      }
      if (message.method !== "item/started" || owner.terminal || owner.context === undefined)
        return;
      noteCodexFileChange(owner.context, subagentThread, item);
      if (item.type !== "webSearch") return;
      const mark = mapCodexSubagentWebSearch(owner.context, item.query);
      if (mark.kind === "event") offer(mark.event);
    };
    /**
     * Takes one approval or app-tool request into a session's turn: refused
     * outright where the session's level or mode allows nothing, waived where
     * the level waives it, and otherwise left pending for the person. A
     * request from one of Codex's own subagents comes here for the session
     * that owns it, so it meets exactly the rules the parent's own would.
     */
    const admitRequest = (
      state: SessionState,
      item: Extract<CodexMappedMessage, { readonly kind: "approval" | "tool" }>,
      message: CodexServerMessage,
    ): "admitted" | "stopped" => {
      if (item.kind === "tool") {
        if (state.pendingTools.has(item.tool.requestId)) {
          terminalEvent(state, {
            kind: "failed",
            failure: failure("protocol", "Codex app-tool request correlation was not unique."),
          });
          return "stopped";
        }
        state.pendingTools.set(item.tool.requestId, {
          providerRequestId: item.tool.providerRequestId,
          controller: new AbortController(),
          // The parent's turn, which a subagent's call is answered within.
          turnId: state.activeTurnId ?? item.tool.turnId,
          ...(item.tool.threadId === state.threadId ? {} : { fromSubagent: true as const }),
        });
        offer(item.tool.event);
        return "admitted";
      }
      if (state.executionPolicy === "full-access") {
        if (state.strict !== false) {
          terminalEvent(state, {
            kind: "failed",
            failure: failure("protocol", "Codex requested approval while Full access was active."),
          });
          return "stopped";
        }
        // Full access starts Codex with its approval policy at `never`, so a
        // request here means Codex asked anyway (the session's settings do
        // not bind every thread Codex runs for it). Full access asks nobody,
        // so outside Strict the request is accepted and the turn goes on;
        // failing the turn here ended work the person had already allowed.
        respondInBackground(state, item.approval.providerRequestId, () =>
          approvalResult(item.approval, true, "project-default"),
        );
        return "admitted";
      }
      // A server's links are not this computer's to follow.
      const followed = serverPlacement === undefined ? withLinksFollowed : undefined;
      const outsideProject = !approvalRequestIsProjectConfined(
        item.approval,
        state.projectRoot,
        extraFolders,
        followed,
      );
      if (
        state.executionPolicy === "plan" ||
        // Chat has no filesystem or shell authority at all, so nothing
        // Codex asks for is anyone's to approve.
        mode === THREAD_ROUTE.text ||
        // Strict holds the session to the Project's folders. Outside it the
        // person decides, as in Codex itself (maintainer decision,
        // 2026-11-25): declining here unseen left the agent refused with
        // nothing for the person to answer.
        (outsideProject && state.strict !== false)
      ) {
        respondInBackground(state, item.approval.providerRequestId, () =>
          declinedApprovalResult(item.approval),
        );
        return "admitted";
      }
      // A change Codex named no file for proves nothing about where it writes:
      // nothing waives it, and no answer to it is kept.
      const unnamedFiles =
        item.approval.kind === "file-change" && fileChangeReach(item.approval).length === 0;
      if (
        !outsideProject &&
        !unnamedFiles &&
        state.executionPolicy === "auto-accept-edits" &&
        item.approval.kind === "file-change"
      ) {
        // Accept edits waives exactly the project-confined file writes
        // proven above; commands and permission grants still ask.
        respondInBackground(state, item.approval.providerRequestId, () => ({
          decision: "accept",
        }));
        return "admitted";
      }
      if (pendingApprovalOwners.has(item.approval.requestId)) {
        terminalEvent(state, {
          kind: "failed",
          failure: failure("protocol", "Codex approval correlation was not unique."),
        });
        return "stopped";
      }
      // Codex keeps an allow for the session (`acceptForSession`) only on a
      // command or a file change inside the Project, and under Strict not in
      // its own sandbox; only there does the card offer Allow for this session.
      const oneCall = outsideProject || unnamedFiles;
      const keepable =
        !oneCall &&
        item.approval.kind !== "permissions" &&
        !(state.sandbox.kind === "native" && state.strict !== false);
      const description =
        item.approval.kind === "permissions"
          ? widerAccessAsk(item.approval, { projectRoot: state.projectRoot, extraFolders, mode })
          : item.approval.kind === "file-change"
            ? fileChangeAsk(item.approval, outsideProject)
            : outsideProject
              ? outsideCommandAsk(item.approval)
              : undefined;
      const files =
        item.approval.kind === "file-change"
          ? listedFiles(
              item.approval,
              (path) => changesInProject(path, state.projectRoot, extraFolders, followed),
              (path) =>
                followed !== undefined && changesInProject(path, state.projectRoot, extraFolders)
                  ? followed(resolve(state.projectRoot, path))
                  : path,
            )
          : undefined;
      const { event } = item.approval;
      const approval = {
        ...item.approval,
        ...(oneCall ? { oneCall: true as const } : {}),
        event:
          event.kind === "approval-request"
            ? {
                ...event,
                ...(files?.reviewable === false ? { requiresUser: true } : {}),
                ...(description === undefined ? {} : { description }),
                ...(keepable ? { sessionAnswer: "offered" as const } : {}),
              }
            : event,
      };
      state.pendingApprovals.set(approval.requestId, approval);
      pendingApprovalOwners.set(approval.requestId, state.sessionId);
      if (message.kind === "request") {
        const call = codexApprovalCall(approval.event, files?.arguments ?? message.params);
        if (call !== undefined) approvalCalls.set(approval.requestId, call);
      }
      offer(approval.event);
      return "admitted";
    };
    const respondInBackground = (
      state: SessionState,
      providerRequestId: CodexRpcId,
      result: () => unknown,
    ) =>
      Effect.runFork(
        request(() => client.respondApproval({ providerRequestId, result: result() })).pipe(
          Effect.catch((providerFailure) =>
            Effect.sync(() => terminalEvent(state, { kind: "failed", failure: providerFailure })),
          ),
        ),
      );
    /**
     * A request one of Codex's own subagents sent on its own thread. It goes
     * to the session that owns the subagent, within that session's turn. With
     * no turn of the owner's running nobody could answer it, so it is refused
     * rather than left waiting out of sight: an approval declined, an app-tool
     * call failed. A subagent whose owner is not on this connection is left
     * to the connection that holds it.
     */
    const answerSubagentRequest = (
      message: Extract<CodexServerMessage, { readonly kind: "request" }>,
    ) => {
      const owner = subagentOwner(message.params.threadId);
      if (owner === undefined) return;
      // Codex offers its question form to the root thread only; a subagent's
      // set is answered empty, as Codex reads a client that could not ask.
      if (message.method === "item/tool/requestUserInput") {
        refuseSubagentRequest(message.id, { kind: "approval", result: { answers: {} } });
        return;
      }
      if (
        message.method === "item/tool/call" &&
        message.params.tool.trim() === OCTANT_ASK_USER_TOOL
      ) {
        refuseSubagentRequest(message.id, {
          kind: "tool",
          reason: "Only the lead can ask for an answer with files.",
        });
        return;
      }
      if (owner.terminal || owner.context === undefined) {
        refuseSubagentRequest(
          message.id,
          message.method === "item/tool/call"
            ? { kind: "tool" }
            : {
                kind: "approval",
                result:
                  message.method === "item/permissions/requestApproval"
                    ? { permissions: {}, scope: "turn" }
                    : { decision: "decline" },
              },
        );
        return;
      }
      for (const item of mapCodexSubagentRequest(owner.context, message)) {
        if (item.kind === "protocol-failure") {
          terminalEvent(owner, { kind: "failed", failure: item.failure });
          return;
        }
        if (item.kind !== "approval" && item.kind !== "tool") continue;
        owner.outputAccepted = true;
        if (admitRequest(owner, item, message) === "stopped") return;
      }
    };
    const handleMessage = (message: CodexServerMessage) => {
      if (message.kind === "notification" && message.method === "account/rateLimits/updated") {
        // Account usage names no thread; every session mid-turn on this
        // connection is told, since each of them is spending that account.
        for (const state of sessions.values()) {
          if (state.terminal || state.context === undefined) continue;
          for (const item of mapCodexMessage(state.context, message)) {
            if (item.kind === "event") offer(item.event);
          }
        }
        return;
      }
      const state = stateForMessage(message, sessionsByThread, sessions);
      // Connector access always needs a live decision by the person, including
      // at Full access. Never transfer a child's request to a parent account.
      if (
        message.kind === "request" &&
        message.method === "mcpServer/elicitation/request" &&
        (!state?.allowsAppApprovals ||
          state.terminal ||
          state.context === undefined ||
          state.reviewThreadId !== undefined ||
          state.pendingQuestion !== undefined ||
          state.activeTurnId !== message.params.turnId ||
          state.threadId !== message.params.threadId)
      ) {
        refuseSubagentRequest(message.id, { kind: "approval", result: APP_DECLINED });
        return;
      }
      if (state === undefined) {
        observeSubagentThread(message);
        return;
      }
      if (state.terminal) return;
      if (
        message.kind === "notification" &&
        message.method === "turn/started" &&
        state.activeTurnId === undefined
      ) {
        state.activeTurnId = message.params.turn.id;
        state.outputAccepted = true;
        state.context = makeEventContext(state, factories);
      }
      if (state.context === undefined) return;
      if (
        message.kind === "notification" &&
        message.method === "item/completed" &&
        state.reviewThreadId !== undefined &&
        message.params.threadId === state.reviewThreadId &&
        message.params.item.type === "exitedReviewMode" &&
        "review" in message.params.item
      ) {
        state.reviewFindings = message.params.item.review;
      }
      const mapped = mapCodexMessage(state.context, message);
      for (const item of mapped) {
        if (item.kind === "ignored") continue;
        if (item.kind === "protocol-failure") {
          terminalEvent(state, { kind: "failed", failure: item.failure });
          return;
        }
        if (item.kind === "approval" || item.kind === "tool") {
          state.outputAccepted = true;
          if (admitRequest(state, item, message) === "stopped") return;
          continue;
        }
        // A question asks the person and changes nothing, so every posture
        // shows it, Plan and Full access included, as Codex itself does.
        if (item.kind === "question-refused") {
          state.outputAccepted = true;
          respondInBackground(state, item.providerRequestId, () => item.result);
          continue;
        }
        if (item.kind === "question") {
          state.outputAccepted = true;
          if (state.pendingQuestion !== undefined) {
            terminalEvent(state, {
              kind: "failed",
              failure: failure("protocol", "Codex asked a second question set while one waited."),
            });
            return;
          }
          state.pendingQuestion = { question: item.question, answers: new Map() };
          for (const asked of item.question.events) offer(asked);
          continue;
        }
        if (!isTerminal(item.event)) state.outputAccepted = true;
        if (item.event.kind === "context-compacted" && state.compaction !== undefined) {
          state.compaction.compacted = true;
        }
        // A subagent Codex started runs on a thread of its own; its web
        // searches and its own subagents are read from that thread on this
        // session's behalf, this turn and every later one.
        if (item.event.kind === "child-agent-activity") {
          recordSubagent(item.event.childAgentId, state.threadId);
        }
        const reviewTarget = state.reviewTarget;
        const reviewFindings = state.reviewFindings;
        if (
          item.event.kind === "completed" &&
          state.reviewThreadId !== undefined &&
          reviewTarget !== undefined &&
          reviewFindings !== undefined
        ) {
          recordReview(state, item.event, reviewTarget, reviewFindings);
          return;
        }
        if (
          state.nativePromptPrediction &&
          state.compaction === undefined &&
          state.reviewThreadId === undefined &&
          item.event.kind === "completed" &&
          item.event.nativeAnchor !== undefined &&
          message.kind === "notification" &&
          message.method === "turn/completed" &&
          message.params.turn.status === "completed"
        ) {
          state.predictionSourceTurn = item.event.nativeAnchor;
        }
        offer(item.event);
        if (isTerminal(item.event)) {
          settleCompaction(state, item.event.kind === "failed" || item.event.kind === "completed");
          state.terminal = true;
          clearPendingApprovals(state);
          clearPendingTools(state);
          deactivate(state);
          unsubscribeWhenIdle();
          return;
        }
      }
    };
    /**
     * Ends a review that reported its findings: they go into the session's
     * own thread (`codexReviewRecord`) before the turn reports completed, so
     * the next turn, which resumes that thread, sees what the review found.
     * Where they cannot go (a release without `thread/inject_items`, or one
     * that refused them) the review still completes, after a note saying a
     * follow-up turn will not see them.
     */
    const recordReview = (
      state: SessionState,
      completed: ProviderRuntimeEvent,
      target: CodexReviewTarget,
      findings: string,
    ) => {
      const records = state.reviewRecordsFindings === true;
      const context = state.context;
      state.terminal = true;
      clearPendingApprovals(state);
      clearPendingTools(state);
      deactivate(state);
      const recorded: Promise<"added" | "unsupported"> = records
        ? Effect.runPromise(injectItems(state.threadId, codexReviewRecord(target, findings)))
        : Promise.resolve("unsupported");
      void recorded
        .catch(() => "unsupported" as const)
        .then((outcome) => {
          if (outcome === "added" || context === undefined) {
            offer(completed);
            return;
          }
          // The note goes ahead of the completion, which keeps its place as
          // the turn's last event.
          const notes = mapCodexReviewNote(
            context,
            "review-unrecorded",
            "Codex's findings could not be added to this thread's conversation, so a follow-up turn will not see them; paste them into your next message to act on them.",
          );
          notes.forEach((noted, index) =>
            offer({ ...noted, sequence: completed.sequence + index } as ProviderRuntimeEvent),
          );
          offer({
            ...completed,
            sequence: completed.sequence + notes.length,
          } as ProviderRuntimeEvent);
        })
        .finally(unsubscribeWhenIdle);
    };
    const ensureSubscribed = () => {
      unsubscribe ??= client.subscribe(handleMessage);
    };
    const withPendingLifecycle = <A, E, R>(
      operation: () => Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E, R> =>
      Effect.suspend(() => {
        pendingLifecycleRegistrations += 1;
        let finished = false;
        const finish = Effect.sync(() => {
          if (finished) return;
          finished = true;
          if (pendingLifecycleRegistrations > 0) pendingLifecycleRegistrations -= 1;
        });
        return operation().pipe(
          Effect.ensuring(finish),
          Effect.onError(() => Effect.sync(unsubscribeWhenIdle)),
        );
      });
    const runtimeLost = () => {
      for (const state of sessions.values()) {
        if (state.terminal) continue;
        terminalEvent(
          state,
          state.activeTurnId === undefined
            ? { kind: "waiting", message: agentStoppedEarly("Codex") }
            : state.interruptAsked === true
              ? { kind: "interrupted", message: "Codex turn was interrupted." }
              : {
                  kind: "failed",
                  failure: failure("provider-failed", agentStoppedEarly("Codex")),
                },
        );
      }
    };
    const removeInvalidation = options.runtimeRegistry.onRuntimeInvalidated(
      options.instanceId,
      runtimeLost,
    );
    /**
     * Leases this connection's process for the posture its first session
     * names. A later session on the same connection must name the same one:
     * the process was confined for it, and the profile cannot change on a
     * running process.
     */
    const ensureRuntime = (posture: CodexLeasePosture): Effect.Effect<void, ProviderFailure> =>
      Effect.suspend(() => {
        const sameAuthority = () =>
          leased !== undefined &&
          leased.executionPolicy === posture.executionPolicy &&
          leased.ownSubagents === posture.ownSubagents &&
          leased.fullAccessSandbox === posture.fullAccessSandbox &&
          leased.strict === posture.strict &&
          leased.explicitStrict === posture.explicitStrict;
        if (leased !== undefined) {
          return sameAuthority()
            ? Effect.void
            : Effect.fail(
                failure(
                  "unauthorized",
                  "Codex process authority cannot change on an active connection.",
                ),
              );
        }
        return Scope.provide(leaseFor(posture), connectionScope).pipe(
          Effect.flatMap((runtime) => {
            if (leased !== undefined && !sameAuthority()) {
              return Effect.fail(
                failure(
                  "unauthorized",
                  "Codex process authority cannot change on an active connection.",
                ),
              );
            }
            if (leased === undefined) {
              client = runtime.client;
              version = runtime.version;
              leased = posture;
              leasedNetworkOpen = runtime.networkOpen;
              leasedServerSignIns = runtime.protectedSignIns;
              const lost = () => {
                if (!closed) runtimeLost();
              };
              void runtime.exited.then(lost, lost);
            }
            return Effect.void;
          }),
        );
      });

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        closed = true;
        removeInvalidation();
        unsubscribe?.();
        unsubscribe = undefined;
        for (const state of sessions.values()) {
          settleCompaction(state, false);
          deactivate(state);
        }
        sessions.clear();
        sessionsByThread.clear();
        pendingApprovalOwners.clear();
        Queue.endUnsafe(queue);
      }),
    );

    const stateFor = (
      sessionId: ProviderSessionId,
    ): Effect.Effect<SessionState, ProviderFailure> => {
      const state = sessions.get(sessionId);
      return state === undefined
        ? Effect.fail(failure("protocol", "Codex session is not active."))
        : Effect.succeed(state);
    };
    const register = (
      input: {
        readonly nativePromptPrediction?: true;
        readonly sessionId: ProviderSessionId;
        readonly executionPolicy: ProviderExecutionPolicy;
        readonly autoApprove?: boolean;
        readonly fullAccessSandbox?: boolean;
        readonly strict?: boolean;
        readonly asksSecretQuestions?: true;
        readonly nativeSetup?: ProviderNativeSetup;
      },
      thread: CodexThreadResult,
      modelId: string,
      carriedTools: ReadonlySet<string> | undefined,
      threadConfig: CodexThreadConfig,
      turnOverrides?: Pick<CodexTurnStartInput, "model" | "effort">,
    ) => {
      const previous = sessions.get(input.sessionId);
      if (previous !== undefined) {
        previous.terminal = true;
        clearPendingApprovals(previous);
        clearPendingTools(previous);
        deactivate(previous);
        sessionsByThread.delete(previous.threadId);
      }
      const collaborationMode = codexCollaborationMode(
        input.executionPolicy,
        thread,
        modelId,
        turnOverrides,
      );
      const state: SessionState = {
        nativePromptPrediction:
          input.nativePromptPrediction === true &&
          input.executionPolicy !== "plan" &&
          isAtLeastRelease(version, [0, 165, 0]),
        sessionId: input.sessionId,
        projectRoot,
        modelId,
        executionPolicy: input.executionPolicy,
        autoApprove: input.autoApprove,
        fullAccessSandbox: input.fullAccessSandbox,
        strict: input.strict,
        allowsAppApprovals:
          input.strict === false &&
          input.executionPolicy !== "plan" &&
          input.nativeSetup?.toolServers === true,
        asksSecretQuestions:
          input.strict === false ||
          (input.strict === undefined && input.asksSecretQuestions === true),
        sandbox: sessionSandbox(input),
        permissionProfile: nativeProfile(input) !== undefined,
        threadId: thread.thread.id,
        ...(turnOverrides === undefined ? {} : { turnOverrides }),
        ...(collaborationMode === undefined ? {} : { collaborationMode }),
        carriedTools,
        threadConfig,
        correlationId: factories.makeCorrelation() as CorrelationId,
        outputAccepted: false,
        terminal: false,
        active: false,
        pendingApprovals: new Map(),
        pendingTools: new Map(),
      };
      sessions.set(input.sessionId, state);
      sessionsByThread.set(state.threadId, state);
      activate(state);
      return state;
    };

    return {
      predictNextMessage: async (sessionId, signal) => {
        const state = sessions.get(sessionId);
        const sourceTurnId = state?.predictionSourceTurn;
        if (state === undefined || sourceTurnId === undefined || signal.aborted) return;
        delete state.predictionSourceTurn;
        return client.predictNextMessage?.({ threadId: state.threadId, sourceTurnId }, signal);
      },
      toolRequestSignal: ({ sessionId, requestId }) => {
        const state = sessions.get(sessionId);
        return state?.pendingTools.get(requestId)?.controller.signal ?? abortedToolSignal;
      },
      subscribe: Effect.succeed(Stream.fromQueue(queue).pipe(Stream.takeUntil(isTerminal))),
      start: (input) =>
        withPendingLifecycle(() =>
          Effect.gen(function* () {
            yield* ensureRuntime(codexLeasePosture(input, sandboxPolicySelected));
            ensureSubscribed();
            const settings = codexExecutionSettings(
              input.executionPolicy,
              input.autoApprove,
              input.fullAccessSandbox,
              sessionSandbox(input),
            );
            const requestedOptions = input.modelOptionValues;
            let optionSettings: Pick<CodexThreadStartInput, "serviceTier" | "config"> = {};
            if (requestedOptions !== undefined && Object.keys(requestedOptions).length > 0) {
              const observedModel = options.runtimeRegistry
                .observedState(options.instanceId)
                ?.models.find((candidate) => candidate.id === input.modelId);
              if (observedModel === undefined) {
                // Without the catalog the declared values can be neither
                // verified nor honestly dropped, so fail instead of quietly
                // running the turn on Codex defaults.
                return yield* Effect.fail(
                  failure(
                    "invalid-configuration",
                    "Codex model is not available in the observed provider catalog.",
                  ),
                );
              }
              optionSettings = codexModelOptionSettings(observedModel, requestedOptions);
            }
            const dynamicTools = codexDynamicTools(input.tools);
            yield* refuseStrictProjectConfig(input);
            yield* refuseServerUnprotectedSignIns(input);
            yield* refuseWindowsStrictSandbox(input);
            const modeConfig = yield* modeThreadConfig(
              input.nativeSetup,
              input.executionPolicy,
              input.blockedTools,
              input.ownServersOff,
            );
            const posture = postureConfig(input);
            if (windowsStrictFullAccess(input) && posture.permissions === undefined) {
              return yield* Effect.fail(
                failure(
                  "incompatible",
                  "Codex cannot run under Windows Strict: its sandbox profile was not admitted. No thread was started.",
                ),
              );
            }
            const config = {
              ...optionSettings.config,
              ...modeConfig,
              ...codexCompactionLimit(input.compactionPoint),
              ...codexBackgroundCompaction(input.backgroundCompaction, version),
              ...posture,
            };
            // A profile replaces Codex's built-in sandbox mode, which codex-rs
            // refuses alongside it.
            const { sandbox, ...unsandboxed } = settings;
            const thread = yield* request(() =>
              client.threadStart({
                cwd: projectRoot,
                model: input.modelId,
                ...(posture.permissions === undefined
                  ? { ...unsandboxed, sandbox }
                  : { ...unsandboxed, permissions: CODEX_OCTANT_PROFILE }),
                ...optionSettings,
                config,
                ...(mode === THREAD_ROUTE.text ? { environments: [] as const } : {}),
                ...(dynamicTools === undefined ? {} : { dynamicTools }),
              }),
            );
            if (
              !isAbsolute(thread.cwd) ||
              resolve(thread.cwd) !== thread.cwd ||
              thread.cwd !== projectRoot
            ) {
              return yield* Effect.fail(
                failure("unauthorized", "Codex thread belongs to a different Project root."),
              );
            }
            const toolNames = (input.tools ?? []).map((tool) => tool.name);
            register(input, thread, input.modelId, new Set(toolNames), modeConfig);
            return {
              sessionId: input.sessionId,
              resumeCursor: {
                driverKind: "codex" as const,
                value: thread.thread.id,
                tools: toolNames,
                toolDefinitions: (input.tools ?? []).map((tool) => ({
                  name: tool.name,
                  digest: toolDefinitionDigest(tool),
                })),
                binding: providerResumeBinding({
                  instanceId: options.instanceId,
                  sessionId: input.sessionId,
                  projectRoot,
                  mode,
                  modelId: input.modelId,
                }),
              },
            };
          }),
        ),
      resume: (input) => {
        if (input.resumeCursor.driverKind !== "codex") {
          return Effect.fail(
            failure("stale-resume", "Provider resume cursor does not belong to Codex."),
          );
        }
        // The thread id alone names no Octant session, folder, or mode; the
        // binding recorded at start does, so a cursor carried anywhere else is
        // refused before the app-server is asked. Codex carries a thread onto
        // another model, so the model is not part of the check.
        if (
          resumeBindingRefuses(input.resumeCursor, {
            instanceId: options.instanceId,
            sessionId: input.sessionId,
            projectRoot,
            mode,
          })
        ) {
          return Effect.fail(
            failure("stale-resume", "The saved Codex thread belongs to another task or Project."),
          );
        }
        if (
          input.tools !== undefined &&
          toolCatalogContinuation({ resumeCursor: input.resumeCursor, tools: input.tools }) ===
            "handoff-required"
        ) {
          return Effect.fail(
            decodeProviderFailure({
              category: "stale-resume",
              toolCatalogHandoffRequired: true,
              message:
                "The saved native session has a different tool catalogue. Choose Continue with updated tools to start a new session with the conversation handed over as text. The saved session and conversation have been preserved.",
            }),
          );
        }
        return withPendingLifecycle(() =>
          Effect.gen(function* () {
            yield* ensureRuntime(codexLeasePosture(input, sandboxPolicySelected));
            ensureSubscribed();
            yield* refuseStrictProjectConfig(input);
            yield* refuseServerUnprotectedSignIns(input);
            yield* refuseWindowsStrictSandbox(input);
            const modeConfig = yield* modeThreadConfig(
              input.nativeSetup,
              input.executionPolicy,
              input.blockedTools,
              input.ownServersOff,
            );
            const posture = postureConfig(input);
            if (windowsStrictFullAccess(input) && posture.permissions === undefined) {
              return yield* Effect.fail(
                failure(
                  "incompatible",
                  "Codex cannot run under Windows Strict: its sandbox profile was not admitted. No thread was started.",
                ),
              );
            }
            const resumeRequest = () =>
              Effect.tryPromise({
                try: () =>
                  // `ThreadResumeParams` also declares `approvalPolicy` and
                  // `sandbox`, but codex-cli 0.154.0 accepts them here and keeps
                  // the settings the thread was created with: a thread resumed with
                  // `read-only` still wrote in-root without asking. The posture is
                  // re-asserted per turn instead, where it does take effect.
                  // `config` is different: measured against codex-cli 0.155.1, a
                  // Folder thread started with its shell off had it back after a
                  // plain resume, and had it off again when the resume carried
                  // the same overrides, so they are stated on every resume.
                  client.threadResume({
                    threadId: input.resumeCursor.value,
                    config: {
                      ...modeConfig,
                      ...codexCompactionLimit(input.compactionPoint),
                      ...codexBackgroundCompaction(input.backgroundCompaction, version),
                      ...posture,
                    },
                    ...(posture.permissions === undefined
                      ? {}
                      : { permissions: CODEX_OCTANT_PROFILE }),
                    ...(isAtLeastRelease(version, CODEX_RESUME_WITHOUT_TURNS_RELEASE)
                      ? { excludeTurns: true as const }
                      : {}),
                  }),
                catch: (error) =>
                  error instanceof CodexRpcClientFailure ? error : providerFailure(error),
              });
            const resumeWithWriterRetry = (
              attempt: number,
            ): Effect.Effect<CodexThreadResult, CodexRpcClientFailure | ProviderFailure> =>
              resumeRequest().pipe(
                Effect.catch((error) =>
                  isActiveWriterConflict(error) && attempt < CODEX_RESUME_WRITER_CONFLICT_ATTEMPTS
                    ? (attempt === 1
                        ? closeIdleOtherLeases(codexLeasePosture(input, sandboxPolicySelected))
                        : Effect.void
                      ).pipe(
                        Effect.andThen(
                          Effect.tryPromise({
                            try: () =>
                              (options.sleep ?? defaultSleep)(
                                CODEX_RESUME_WRITER_CONFLICT_DELAY_MS,
                              ),
                            catch: providerFailure,
                          }),
                        ),
                        Effect.flatMap(() => resumeWithWriterRetry(attempt + 1)),
                      )
                    : Effect.fail(error),
                ),
              );
            const thread = yield* resumeWithWriterRetry(1).pipe(
              Effect.mapError((error) =>
                isActiveWriterConflict(error)
                  ? failure(
                      "unavailable",
                      "Another Codex process is still using this thread. Wait a moment and try again.",
                    )
                  : failure("stale-resume", "Codex thread is no longer available for resume."),
              ),
            );
            if (!isAbsolute(thread.cwd) || resolve(thread.cwd) !== projectRoot) {
              return yield* Effect.fail(
                failure("unauthorized", "Codex thread belongs to a different Project root."),
              );
            }
            // A thread whose model was switched resumes on what Codex recorded,
            // so the new model and its reasoning ride on every turn instead.
            const modelId = input.modelId === undefined ? thread.model : String(input.modelId);
            if (modelId === thread.model) {
              register(input, thread, thread.model, carriedToolsOf(input.resumeCursor), modeConfig);
              return { sessionId: input.sessionId, resumeCursor: input.resumeCursor };
            }
            const switchedModel = options.runtimeRegistry
              .observedState(options.instanceId)
              ?.models.find((candidate) => candidate.id === modelId);
            if (switchedModel === undefined) {
              return yield* Effect.fail(
                failure(
                  "invalid-configuration",
                  "Codex model is not available in the observed provider catalog.",
                ),
              );
            }
            const effort =
              input.modelOptionValues === undefined
                ? undefined
                : codexModelOptionSettings(switchedModel, input.modelOptionValues).config
                    ?.model_reasoning_effort;
            register(input, thread, modelId, carriedToolsOf(input.resumeCursor), modeConfig, {
              model: modelId,
              ...(effort === undefined ? {} : { effort }),
            });
            return { sessionId: input.sessionId, resumeCursor: input.resumeCursor };
          }),
        );
      },
      send: (input) =>
        stateFor(input.sessionId).pipe(
          Effect.flatMap((state) => {
            const observed = options.runtimeRegistry.observedState(options.instanceId);
            const model = observed?.models.find((candidate) => candidate.id === state.modelId);
            const rejected = validateFolderlessTurnInput(
              input,
              observed?.capabilities ?? capabilities,
              model,
            );
            if (rejected !== undefined) return Effect.fail(rejected);
            if (state.terminal) {
              return Effect.fail(failure("protocol", "Codex session is already terminal."));
            }
            // Codex queues a turn behind a compaction it is still running, so
            // the compaction's report would be read as this turn's.
            if (state.compaction !== undefined) {
              return Effect.fail(failure("unavailable", "Codex is compacting this session."));
            }
            const held = factories.heldForNextTurn.get(state.threadId);
            const { input: turnInput, deferred } = withHeldTurnInput(input, held);
            const review = codexReviewRequest(input.prompt);
            if (review !== undefined) return startReview(state, review, turnInput, deferred);
            ensureSubscribed();
            return Effect.tryPromise({
              try: async () => {
                const turnRequest = codexTurnRequest(
                  withCarriedToolRules(turnInput, state.carriedTools),
                  version,
                );
                const mentions = await codexReferencedMentions(client, {
                  prompt: input.prompt,
                  projectRoot: state.projectRoot,
                  threadConfig: state.threadConfig,
                });
                let lastError: unknown;
                for (let attempt = 0; attempt <= SATURATION_DELAYS_MS.length; attempt += 1) {
                  try {
                    const turn = await client.turnStart({
                      threadId: state.threadId,
                      ...turnRequest,
                      ...(mentions.length === 0
                        ? {}
                        : { input: [...turnRequest.input, ...mentions] }),
                      ...codexTurnPermissions(
                        codexTurnExecutionSettings(
                          state.executionPolicy,
                          state.autoApprove,
                          state.fullAccessSandbox,
                          leasedNetworkOpen,
                          state.sandbox,
                        ),
                        state.permissionProfile,
                      ),
                      ...state.turnOverrides,
                      ...(state.collaborationMode === undefined
                        ? {}
                        : { collaborationMode: state.collaborationMode }),
                      ...(mode === THREAD_ROUTE.text ? { environments: [] as const } : {}),
                    });
                    if (state.activeTurnId !== undefined && state.activeTurnId !== turn.turn.id) {
                      throw failure(
                        "protocol",
                        "Codex turn response did not match streamed output.",
                      );
                    }
                    state.activeTurnId = turn.turn.id;
                    state.interruptAsked = false;
                    state.context ??= makeEventContext(state, factories);
                    if (factories.heldForNextTurn.get(state.threadId) === held) {
                      holdForNextTurn(state.threadId, deferred);
                    }
                    return;
                  } catch (error) {
                    lastError = error;
                    const retryable =
                      error instanceof CodexRpcClientFailure &&
                      error.kind === "saturated" &&
                      !state.outputAccepted &&
                      attempt < SATURATION_DELAYS_MS.length;
                    if (!retryable) break;
                    const base = SATURATION_DELAYS_MS[attempt]!;
                    await (options.sleep ?? defaultSleep)(base + (options.jitter?.(base) ?? 0));
                  }
                }
                if (state.outputAccepted) {
                  terminalEvent(state, {
                    kind: "failed",
                    failure: failure("provider-failed", "Codex turn failed after output began."),
                  });
                }
                throw lastError;
              },
              catch: providerFailure,
            });
          }),
        ),
      steer: ({ sessionId, message }) =>
        stateFor(sessionId).pipe(
          Effect.flatMap((state) => {
            const expectedTurnId = state.activeTurnId;
            const turnSteer = client.turnSteer;
            if (
              state.terminal ||
              expectedTurnId === undefined ||
              turnSteer === undefined ||
              state.reviewThreadId !== undefined ||
              message.trim().length === 0 ||
              message.length > 4096
            )
              return Effect.succeed("unsupported" as const);
            return request(() =>
              turnSteer({
                threadId: state.threadId,
                expectedTurnId,
                input: [{ type: "text", text: message, text_elements: [] }],
              }),
            ).pipe(
              Effect.flatMap((result) =>
                result.turnId === expectedTurnId
                  ? Effect.succeed("steered" as const)
                  : Effect.fail(
                      failure("protocol", "Codex steering response did not match the active turn."),
                    ),
              ),
            );
          }),
        ),
      compact: ({ sessionId }) =>
        stateFor(sessionId).pipe(
          Effect.flatMap((state): Effect.Effect<ProviderSessionCompaction, ProviderFailure> => {
            if (state.terminal) {
              return Effect.fail(failure("protocol", "Codex session is already terminal."));
            }
            if (state.activeTurnId !== undefined || state.compaction !== undefined) {
              return Effect.succeed({ kind: "refused", reason: "turn-running" });
            }
            const threadCompactStart = client.threadCompactStart;
            if (!codexCompactsSessions(version) || threadCompactStart === undefined) {
              return Effect.succeed({ kind: "refused", reason: "runtime-version-unsupported" });
            }
            ensureSubscribed();
            return Effect.callback<ProviderSessionCompaction>((resume) => {
              const pending: CodexPendingCompaction = {
                compacted: false,
                settle: (outcome) => {
                  if (state.compaction !== pending) return;
                  state.compaction = undefined;
                  resume(Effect.succeed(outcome));
                },
              };
              state.compaction = pending;
              threadCompactStart({ threadId: state.threadId }).catch((error: unknown) => {
                // An error answer means the request was never queued, so the
                // thread is untouched; a request that timed out or lost its
                // runtime may still have started.
                if (error instanceof CodexRpcClientFailure && error.kind === "remote") {
                  pending.settle(
                    error.remoteCode === -32601
                      ? { kind: "refused", reason: "runtime-version-unsupported" }
                      : {
                          kind: "failed",
                          message: "Codex refused to compact the session.",
                          sessionMayHaveChanged: false,
                        },
                  );
                  return;
                }
                pending.settle({
                  kind: "failed",
                  message: "Codex did not confirm the compaction request.",
                  sessionMayHaveChanged: true,
                });
              });
              return Effect.sync(() => {
                if (state.compaction === pending) state.compaction = undefined;
              });
            });
          }),
        ),
      interrupt: (sessionId) =>
        stateFor(sessionId).pipe(
          Effect.flatMap((state) =>
            state.activeTurnId === undefined
              ? Effect.fail(failure("protocol", "Codex session has no active turn."))
              : request(() => {
                  state.interruptAsked = true;
                  return client.turnInterrupt({
                    threadId: state.reviewThreadId ?? state.threadId,
                    turnId: state.activeTurnId!,
                  });
                }),
          ),
        ),
      stop: (sessionId) =>
        stateFor(sessionId).pipe(
          Effect.tap((state) =>
            Effect.sync(() => {
              const activeTurnId = state.activeTurnId;
              const activeThreadId = state.reviewThreadId ?? state.threadId;
              settleCompaction(state, false);
              state.terminal = true;
              clearPendingApprovals(state);
              clearPendingTools(state);
              deactivate(state);
              sessions.delete(sessionId);
              sessionsByThread.delete(state.threadId);
              if (state.reviewThreadId !== undefined) {
                sessionsByThread.delete(state.reviewThreadId);
              }
              if (activeTurnId !== undefined) {
                void client
                  .turnInterrupt({ threadId: activeThreadId, turnId: activeTurnId })
                  .catch(() => undefined);
              }
              unsubscribeWhenIdle();
            }),
          ),
          Effect.asVoid,
        ),
      approvalCall: ({ sessionId, requestId }) =>
        pendingApprovalOwners.get(requestId) === sessionId
          ? approvalCalls.get(requestId)
          : undefined,
      answerApproval: (input) =>
        stateFor(input.sessionId).pipe(
          Effect.flatMap((state) => {
            if (state.executionPolicy === "plan") {
              return Effect.fail(
                failure("unauthorized", "Plan access cannot approve provider actions."),
              );
            }
            if (state.executionPolicy === "full-access") {
              return Effect.fail(
                failure("protocol", "Full access cannot have a pending approval request."),
              );
            }
            if (state.terminal) {
              return Effect.fail(failure("protocol", "Codex session is already terminal."));
            }
            const pending = state.pendingApprovals.get(input.requestId);
            approvalCalls.delete(input.requestId);
            if (
              pending === undefined ||
              pendingApprovalOwners.get(input.requestId) !== input.sessionId ||
              // One of Codex's own subagents asks on its own thread and turn;
              // the request ids below still tie it to this session's turn.
              (pending.threadId === state.threadId
                ? pending.turnId !== state.activeTurnId
                : subagentOwner(pending.threadId) !== state) ||
              state.context?.requestIds.get(pending.providerRequestId) !== input.requestId
            ) {
              return Effect.fail(
                failure("protocol", "Codex approval request is not pending for this turn."),
              );
            }
            state.pendingApprovals.delete(input.requestId);
            pendingApprovalOwners.delete(input.requestId);
            return request(() =>
              client.respondApproval({
                providerRequestId: pending.providerRequestId,
                result: approvalResult(
                  pending,
                  input.approved,
                  // A one-call answer is never accepted for the session, nor
                  // is an ask that reaches outside the Project's folders or
                  // names no file.
                  // Under Strict a command in Codex's own sandbox is not
                  // either: Codex would run a later matching command outside
                  // it unasked. Outside Strict the person's choice to keep the
                  // approval reaches Codex, as it does in Codex itself
                  // (maintainer decision, 2026-11-25): always answering
                  // `accept` made Codex ask again for every such command.
                  input.scope === "once" ||
                    pending.oneCall === true ||
                    (state.sandbox.kind === "native" && state.strict !== false)
                    ? "project-default"
                    : (input.persistence ?? permissionPersistence(options)),
                ),
              }),
            ).pipe(
              Effect.catch((providerFailure) =>
                Effect.sync(() =>
                  terminalEvent(state, {
                    kind: "waiting",
                    message:
                      "Codex did not get your answer, so it stopped. Send a message to go on.",
                  }),
                ).pipe(Effect.andThen(Effect.fail(providerFailure))),
              ),
            );
          }),
        ),
      answerUserInput: (input) =>
        stateFor(input.sessionId).pipe(
          Effect.flatMap((state) => {
            const pending = state.pendingQuestion;
            const index = pending?.question.requestIds.indexOf(input.requestId) ?? -1;
            if (
              state.terminal ||
              pending === undefined ||
              index === -1 ||
              pending.question.turnId !== state.activeTurnId ||
              pending.answers.has(index)
            ) {
              return Effect.fail(
                failure("protocol", "Codex question request is not pending for this turn."),
              );
            }
            const asked = pending.question.questionnaire;
            let answers: Record<string, { readonly answers: ReadonlyArray<string> }>;
            if (asked === undefined) {
              pending.answers.set(index, input.answer);
              if (pending.answers.size < pending.question.questionIds.length) return Effect.void;
              answers = Object.fromEntries(
                pending.question.questionIds.map((questionId, position) => [
                  questionId,
                  { answers: [pending.answers.get(position) ?? ""] },
                ]),
              );
            } else {
              // The one questionnaire answers the whole set in one reply.
              const answered = answerProviderQuestionnaire(asked, input.answer);
              if (answered.status === "invalid") {
                return Effect.fail(
                  failure("invalid-configuration", "Codex question set answer is invalid."),
                );
              }
              answers = Object.fromEntries(
                pending.question.questionIds.map((questionId, position) => [
                  questionId,
                  { answers: answered.answers[position] ?? [] },
                ]),
              );
            }
            state.pendingQuestion = undefined;
            // The JSON-RPC reply to Codex's question request, sent the way
            // an approval's reply is.
            return request(() =>
              client.respondApproval({
                providerRequestId: pending.question.providerRequestId,
                result: pending.question.appApproval
                  ? appApprovalResult(answers.app?.answers[0])
                  : { answers },
              }),
            ).pipe(
              Effect.catch((providerFailure) =>
                Effect.sync(() =>
                  terminalEvent(state, {
                    kind: "waiting",
                    message:
                      "Codex did not get your answer, so it stopped. Send a message to go on.",
                  }),
                ).pipe(Effect.andThen(Effect.fail(providerFailure))),
              ),
            );
          }),
        ),
      answerTool: (input) =>
        stateFor(input.sessionId).pipe(
          Effect.flatMap((state) => {
            if (state.terminal) {
              return Effect.fail(failure("protocol", "Codex session is already terminal."));
            }
            const pending = state.pendingTools.get(input.requestId);
            if (
              pending === undefined ||
              pending.turnId !== state.activeTurnId ||
              state.context?.requestIds.get(pending.providerRequestId) !== input.requestId
            ) {
              return Effect.fail(
                failure("protocol", "Codex app-tool request is not pending for this turn."),
              );
            }
            state.pendingTools.delete(input.requestId);
            pending.controller.abort();
            return request(() =>
              client.respondTool({
                providerRequestId: pending.providerRequestId,
                result: {
                  success: !input.isError,
                  contentItems: [
                    { type: "inputText", text: input.resultJson },
                    ...(input.questionFiles ?? []).map((file) => ({
                      type: "inputText" as const,
                      text: JSON.stringify(file),
                    })),
                    ...(input.images ?? []).map((image) => ({
                      type: "inputImage" as const,
                      imageUrl: `data:${image.mimeType};base64,${image.data}`,
                    })),
                  ],
                },
              }),
            ).pipe(
              Effect.catch((providerFailure) =>
                Effect.sync(() =>
                  terminalEvent(state, {
                    kind: "waiting",
                    message:
                      "Codex did not get the result of a tool it called, so it stopped. Send a message to go on.",
                  }),
                ).pipe(Effect.andThen(Effect.fail(providerFailure))),
              ),
            );
          }),
        ),
    };
  });
}

function permissionPersistence(options: CodexDriverOptions): PermissionPersistence {
  try {
    return options.permissionPersistence?.() ?? "current-session";
  } catch {
    return "project-default";
  }
}

function approvalResult(
  pending: CodexPendingApproval,
  approved: boolean,
  persistence: PermissionPersistence,
): unknown {
  if (!approved) return declinedApprovalResult(pending);
  if (pending.kind === "permissions") {
    return {
      permissions: {
        ...(pending.permissions.network === null ? {} : { network: pending.permissions.network }),
        ...(pending.permissions.fileSystem === null
          ? {}
          : { fileSystem: pending.permissions.fileSystem }),
      },
      scope: "turn",
    };
  }
  return {
    decision: persistence === "current-session" ? "acceptForSession" : "accept",
  };
}

function declinedApprovalResult(pending: CodexPendingApproval): unknown {
  return pending.kind === "permissions"
    ? { permissions: {}, scope: "turn" }
    : { decision: "decline" };
}

/** What an approval asks to reach, without the request bookkeeping around it. */
type CodexApprovalScope = CodexPendingApproval extends infer Approval
  ? Approval extends CodexPendingApproval
    ? Omit<Approval, "requestId" | "providerRequestId" | "threadId" | "turnId" | "itemId" | "event">
    : never
  : never;

export function approvalRequestIsProjectConfined(
  pending: CodexApprovalScope,
  projectRoot: string,
  extraFolders: ReadonlyArray<string> = [],
  /** Reads a changed file's path as the place it leads to, where the driver can. */
  followed?: (path: string) => string,
): boolean {
  // An extra folder is inside the Project exactly as the main folder is.
  const inProject = (path: string, cwd: string) =>
    [projectRoot, ...extraFolders].some((root) => pathIsProjectConfined(path, root, cwd));
  if (pending.kind === "command") {
    return typeof pending.requestedCwd === "string" && inProject(pending.requestedCwd, projectRoot);
  }
  if (pending.kind === "file-change") {
    return fileChangeReach(pending).every((path) =>
      changesInProject(path, projectRoot, extraFolders, followed),
    );
  }
  if (pending.requestedCwd !== projectRoot) return false;
  const fileSystem = pending.permissions.fileSystem;
  if (fileSystem === null) return true;
  const legacyPaths = [...(fileSystem.read ?? []), ...(fileSystem.write ?? [])];
  if (legacyPaths.some((path) => !inProject(path, pending.requestedCwd))) {
    return false;
  }
  return (fileSystem.entries ?? []).every(({ path }) => {
    if (path.type === "path") {
      return inProject(path.path, pending.requestedCwd);
    }
    if (path.type === "glob_pattern") return false;
    if (path.value.kind !== "project_roots") return false;
    return path.value.subpath === null || inProject(path.value.subpath, projectRoot);
  });
}

/** How long a yes to something outside the Project's folders lasts, as its card says. */
const ONE_CALL_ONLY = "Approval applies to this request only.";

/** The card's sentence on a command outside the Project's folders. */
function outsideCommandAsk(
  pending: Extract<CodexApprovalScope, { readonly kind: "command" }>,
): string {
  const where =
    typeof pending.requestedCwd === "string"
      ? `a command in ${pending.requestedCwd}`
      : "a command with no working directory";
  return `Codex asks to reach outside the Project's folders: ${where}. ${ONE_CALL_ONLY}`;
}

/** Whether a changed file is in one of the Project's folders, by the place its path leads to. */
function changesInProject(
  path: string,
  projectRoot: string,
  extraFolders: ReadonlyArray<string>,
  followed: (path: string) => string = (named) => named,
): boolean {
  const place = followed(resolve(projectRoot, path));
  return [projectRoot, ...extraFolders].some((root) =>
    pathIsProjectConfined(place, followed(root), projectRoot),
  );
}

/** How many links to files that are not there yet one path is followed through, so a circle ends. */
const MAX_MISSING_LINKS = 40;

/**
 * The place a path leads to: the links of its nearest folder that exists are
 * followed, and so is one to a file that is not there yet. A person may name a
 * file through another path to the same folder, and a link in the Project may
 * lead out of it.
 */
function withLinksFollowed(path: string): string {
  const missing: string[] = [];
  let at = resolve(path);
  let links = 0;
  for (;;) {
    try {
      return join(realpathSync.native(at), ...missing);
    } catch {
      const target = links === MAX_MISSING_LINKS ? undefined : linkTarget(at);
      if (target !== undefined) {
        links += 1;
        at = target;
        continue;
      }
      const parent = dirname(at);
      if (parent === at) return path;
      missing.unshift(basename(at));
      at = parent;
    }
  }
}

/** The path a link points to; none for anything that is not a link. */
function linkTarget(path: string): string | undefined {
  try {
    const target = readlinkSync(path);
    return resolve(realpathSync.native(dirname(path)), target);
  } catch {
    return undefined;
  }
}

type CodexFileChangeScope = Extract<CodexApprovalScope, { readonly kind: "file-change" }>;

/** Every place a file change would write to, as far as Codex named them; empty where it named none. */
function fileChangeReach(pending: CodexFileChangeScope): ReadonlyArray<string> {
  return pending.grantRoot == null ? pending.files : [pending.grantRoot, ...pending.files];
}

/**
 * What the pending call holds of a file change, for its card and for a
 * reviewer: the folder it asks for, and its files, those outside the Project's
 * folders first, with a count of the ones there was no room for. No reviewer
 * answers for what the call cannot show it: a whole folder, or a file left out.
 * `outsideName` names a file outside those folders, so that a link in the
 * Project that leads out of it stands as the file it leads to.
 */
function listedFiles(
  pending: CodexFileChangeScope,
  inProject: (path: string) => boolean,
  outsideName: (path: string) => string,
): { readonly arguments: object; readonly reviewable: boolean } {
  const { files, grantRoot } = pending;
  const outside = files.filter((path) => !inProject(path)).map(outsideName);
  const ordered = [...new Set([...outside, ...files.filter(inProject)])];
  let room = MAX_CODEX_LISTED_FILES_CHARACTERS;
  const over = ordered.findIndex(
    (path, index) => index === MAX_JUDGED_ENTRIES || (room -= JSON.stringify(path).length + 1) < 0,
  );
  const paths = over === -1 ? ordered : ordered.slice(0, over);
  const morePaths = ordered.length - paths.length;
  return {
    arguments: {
      ...(grantRoot == null ? {} : { grantRoot }),
      ...(paths.length === 0 ? {} : { paths }),
      ...(morePaths === 0 ? {} : { morePaths }),
    },
    reviewable: grantRoot == null && morePaths === 0,
  };
}

/**
 * The card's sentence on a file change, where the files it lists do not say
 * it all: one that reaches outside the Project's folders, one that asks for a
 * whole folder, and one whose files are unknown.
 */
function fileChangeAsk(pending: CodexFileChangeScope, outsideProject: boolean): string | undefined {
  const { files, grantRoot } = pending;
  if (outsideProject)
    return grantRoot == null
      ? `Codex asks to change files outside the Project's folders. ${ONE_CALL_ONLY}`
      : `Codex asks to reach outside the Project's folders: file changes under ${grantRoot}. ${ONE_CALL_ONLY}`;
  if (grantRoot != null) return `Codex asks to change files under ${grantRoot}.`;
  return files.length === 0 ? "Codex asks to change files and does not say which." : undefined;
}

type CodexPermissionsScope = Extract<CodexApprovalScope, { readonly kind: "permissions" }>;

/** Where a wider-access ask is read from: the thread's folders, and its mode. */
interface WiderAccessFrom {
  readonly projectRoot: string;
  readonly extraFolders: ReadonlyArray<string>;
  readonly mode: ThreadRoute | undefined;
}

/**
 * The card's sentence on an ask for wider access. Codex holds what it is
 * given for the rest of the turn, so the card says that and names each part.
 * How long comes first: a card that cuts a long list still shows it.
 */
function widerAccessAsk(pending: CodexPermissionsScope, from: WiderAccessFrom): string {
  const { network, fileSystem } = pending.permissions;
  const entries = fileSystem?.entries ?? [];
  const shown = widerAccessPlaces(from.mode, pending.requestedCwd);
  const named = (
    listed: ReadonlyArray<string> | null | undefined,
    access: "read" | "write",
  ): string =>
    [
      ...new Set([
        ...(listed ?? []).map((path) => resolve(pending.requestedCwd, path)),
        ...entries
          .filter((entry) => entry.access === access)
          .map(({ path }) =>
            path.type === "path" ? resolve(pending.requestedCwd, path.path) : path,
          ),
      ]),
    ]
      .map((place) => (typeof place === "string" ? shown.folder(place) : shown.special(place)))
      .join(", ");
  const read = named(fileSystem?.read, "read");
  const write = named(fileSystem?.write, "write");
  const parts = [
    ...(network?.enabled === true ? ["to use the network"] : []),
    ...(read === "" ? [] : [`to read ${read}`]),
    ...(write === "" ? [] : [`to change ${write}`]),
  ];
  const access = widerAccessReachesOutside(pending, from)
    ? "access outside the Project's folders"
    : "wider access";
  const asked = `Codex asks for ${access} until this turn ends${
    parts.length === 0 ? ", and does not say to what" : `: ${parts.join("; ")}`
  }.`;
  return pending.requestedCwd === from.projectRoot
    ? asked
    : `${asked} It is working in ${shown.folder(pending.requestedCwd)}.`;
}

type CodexWiderAccessPath = NonNullable<
  NonNullable<CodexPermissionsScope["permissions"]["fileSystem"]>["entries"]
>[number]["path"];

/**
 * Whether the folder Codex works in, or one it would read or change, lies
 * outside the Project's. An entry it must not touch opens nothing.
 */
function widerAccessReachesOutside(pending: CodexPermissionsScope, from: WiderAccessFrom): boolean {
  const inProject = (path: string, cwd = pending.requestedCwd) =>
    [from.projectRoot, ...from.extraFolders].some((root) => pathIsProjectConfined(path, root, cwd));
  const reachesOutside = (path: CodexWiderAccessPath): boolean => {
    if (path.type === "path") return !inProject(path.path);
    if (path.type === "glob_pattern")
      return path.pattern.split("/").includes("..") || !inProject(globFolder(path.pattern));
    return (
      path.value.kind !== "project_roots" ||
      (path.value.subpath !== null && !inProject(path.value.subpath, from.projectRoot))
    );
  };
  const fileSystem = pending.permissions.fileSystem;
  return (
    [pending.requestedCwd, ...(fileSystem?.read ?? []), ...(fileSystem?.write ?? [])].some(
      (path) => !inProject(path),
    ) ||
    (fileSystem?.entries ?? []).some(
      ({ access, path }) => access !== "deny" && reachesOutside(path),
    )
  );
}

/** The folder a pattern starts in: everything before its first wildcard segment. */
function globFolder(pattern: string): string {
  const segments = pattern.split("/");
  const wild = segments.findIndex((segment) => /[*?[{]/.test(segment));
  const folder = wild < 0 ? pattern : segments.slice(0, wild).join("/");
  return folder === "" && pattern.startsWith("/") ? "/" : folder;
}

/**
 * The places a wider-access ask names, as a person reads them. No path reaches
 * a Work window, so there a place goes by its own name, without its folders.
 */
function widerAccessPlaces(
  mode: ThreadRoute | undefined,
  cwd: string,
): {
  readonly folder: (path: string) => string;
  readonly special: (path: Exclude<CodexWiderAccessPath, { readonly type: "path" }>) => string;
} {
  const namesOnly = mode === THREAD_ROUTE.folder;
  const folder = (path: string) =>
    namesOnly ? basename(path) || "every folder on this computer" : path;
  return {
    folder,
    special: (path) => {
      if (path.type === "glob_pattern")
        return namesOnly
          ? `some files in ${folder(resolve(cwd, globFolder(path.pattern)))}`
          : path.pattern;
      switch (path.value.kind) {
        case "root":
          return "every folder on this computer";
        case "minimal":
          return "the system folders programs need";
        case "project_roots":
          return path.value.subpath === null
            ? "the Project's folders"
            : `${folder(path.value.subpath)} in the Project's folders`;
        case "tmpdir":
          return "the temporary folder";
        case "slash_tmp":
          return folder("/tmp");
        case "unknown":
          return folder(
            path.value.subpath === null
              ? path.value.path
              : `${path.value.path}/${path.value.subpath}`,
          );
      }
    },
  };
}

function pathIsProjectConfined(path: string, projectRoot: string, cwd: string): boolean {
  const candidate = isAbsolute(path) ? resolve(path) : resolve(cwd, path);
  const fromRoot = relative(projectRoot, candidate);
  return (
    fromRoot === "" ||
    (fromRoot !== ".." && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot))
  );
}

function stateForMessage(
  message: CodexServerMessage,
  sessionsByThread: ReadonlyMap<string, SessionState>,
  sessions: ReadonlyMap<ProviderSessionId, SessionState>,
): SessionState | undefined {
  if (message.kind === "notification" || message.kind === "request") {
    return "threadId" in message.params ? sessionsByThread.get(message.params.threadId) : undefined;
  }
  const active = [...sessions.values()].filter(
    (state) => !state.terminal && state.context !== undefined,
  );
  return active.length === 1 ? active[0] : undefined;
}

async function resolveCodexLaunchEnvironment(
  options: CodexDriverOptions,
  strict = true,
  credentialPassThrough: ReadonlyArray<string> = [],
): Promise<NodeJS.ProcessEnv | undefined> {
  const base = strict
    ? (options.strictEnvironment?.(credentialPassThrough) ?? options.environment)
    : (options.openEnvironment?.() ?? options.environment);
  if (options.credentialResolver === undefined) return base;
  try {
    if (!(await options.credentialResolver.has(String(options.instanceId)))) return base;
    const value = await options.credentialResolver.resolve(String(options.instanceId));
    if (value.trim().length === 0) return base;
    return { ...base, OPENAI_API_KEY: value };
  } catch {
    return base;
  }
}

function makeEventContext(state: SessionState, factories: ConnectionFactories): CodexEventContext {
  return {
    instanceId: factories.instanceId,
    sessionId: state.sessionId,
    correlationId: state.correlationId,
    occurredAt: factories.clock() as UtcTimestamp,
    projectRoot: state.projectRoot,
    threadId: state.reviewThreadId ?? state.threadId,
    ...(state.reviewThreadId === undefined ? {} : { sessionThreadId: state.threadId }),
    turnId: state.activeTurnId!,
    sequence: state.context?.sequence ?? 1,
    terminal: false,
    ...(state.compaction === undefined ? {} : { compactionRequested: true }),
    ...(state.asksSecretQuestions ? { asksSecretQuestions: true } : {}),
    ...(state.strict === false ? { recordsOutsideChanges: true as const } : {}),
    requestIds: new Map(),
    agentMessages: new Map(),
    taskIds: new Map(),
    toolStates: new Map(),
    fileChanges: new Map(),
    subagentUsage: factories.subagentUsage,
    makeRequestId: factories.makeRequestId,
    makeTaskId: factories.makeTaskId,
    makeToolCallId: factories.makeToolCallId,
  };
}

function isTerminal(event: ProviderRuntimeEvent): boolean {
  return (
    event.kind === "completed" ||
    event.kind === "interrupted" ||
    event.kind === "failed" ||
    event.kind === "waiting"
  );
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, milliseconds));
}

/**
 * The call a Codex approval request is about, without the identifiers that only
 * correlate it: a command and its working directory, the permissions a sandbox
 * widening asks for, or what a file change's item named (`listedFiles`).
 */
function codexApprovalCall(
  event: ProviderRuntimeEvent,
  asked: object,
): ProviderApprovalCall | undefined {
  if (event.kind !== "approval-request") return undefined;
  const { cwd } = asked as { readonly cwd?: unknown };
  return providerApprovalCall({
    tool: event.action,
    arguments: asked,
    workingDirectory: typeof cwd === "string" ? cwd : undefined,
  });
}
