import { agentStoppedEarly } from "@octant/domain/turn-outcome-words";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { managedToolAnswer } from "./managedToolAnswer";
import type { SandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import {
  mcpServerTool,
  planReadOnlyToolServers,
  providerCommandOf,
  providerRunsAsItself,
} from "@octant/domain";
import { appToolBridgeReachesLaunchOn } from "./appToolBridgeHost";
import { PREDICT_NEXT_MESSAGE } from "../followUps/nativePromptPrediction";
import { readBoundedResponseBody } from "../extensions/boundedResponseBody";
import { advertisedSlashCommands } from "./providerSlashCommands";
import { OpenCodeChildSessions } from "./openCodeChildSessions";
import {
  OpenCodeRetainedSessions,
  RememberedOpenCodeEdits,
  openCodeRetainedPostureKey,
  openCodeRetainedRuntimeKey,
} from "./openCodeRetainedSessions";
import { openCodeDataDirectory } from "./openCodeUsageHistory";
import {
  openCodeOwnRulesAllow,
  readOpenCodeOwnSetup,
  type OpenCodeOwnSetup,
} from "./openCodeOwnSetup";
import { openCodeProjectModels } from "./openCodeProjectModels";
import { OpenCodeMessageParts } from "./openCodeMessageParts";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import {
  type CorrelationId,
  type PermissionPersistence,
  type ProviderExecutionPolicy,
  type ProviderNativeSetup,
  type ProviderFailure,
  type ProviderCapabilities,
  type ProviderInstanceId,
  type ProviderInputModality,
  type ProviderOutputStopReason,
  type ProviderProbeResult,
  type ProviderRuntimeEvent,
  type TurnUsage,
  type ProviderSessionId,
  type ProviderSlashCommand,
  type ProviderToolDefinition,
  type ProviderTurnInput,
  type UtcTimestamp,
  decodeProviderFailure,
  decodeProviderProbeResult,
  type ProviderApprovalCall,
} from "@octant/contracts";
import type {
  ProviderConnection,
  ProviderDriver,
  ProviderOwnChannels,
  ProviderSessionCompaction,
  ProviderSessionOwnership,
} from "@octant/provider-sdk/driver";
import {
  renderProviderContextSections,
  renderProviderTurnPrompt,
  unsupportedThreadCapabilities,
  validateFolderlessTurnInput,
} from "@octant/provider-sdk/thread-conformance";
import type { createOpencodeClient } from "@opencode-ai/sdk/v2/client";
import type { PermissionV2Rule, PermissionV2Ruleset, Provider } from "@opencode-ai/sdk/v2/types";
import { Cause, Effect, Exit, Option, PubSub, Scope, Stream } from "effect";
import {
  mapOpenCodeEvent,
  openCodeUsage,
  openCodeApprovalCall,
  type OpenCodeGoal,
  type OpenCodeEvent,
  type OutsideContentCall,
} from "./openCodeEventMapper";
import type { ManagedToolAnswer, ManagedToolCallContext } from "./managedMcpTools";
import {
  adaptOpenCodeSessionMessage,
  forkOpenCodeSession,
  makeOpenCodeNativeSessions,
  type OpenCodeSessionClient,
} from "./openCodeNativeSessions";
import type { OpenCodeManagedToolsBridge } from "./openCodeManagedTools";
import {
  openCodeFolderlessPlanJailStartsProcesses,
  openCodeServesGoals,
  openCodeServesBackgroundCompaction,
  openCodeServesNativeRoutes,
  openCodeServesOwnConfiguration,
  openCodeServesSteering,
  type OpenCodeProcessPort,
  type OpenCodeServerConnection,
} from "./openCodeProcess";
import type {
  ProviderDriverRuntimeRegistry,
  ProviderRuntimeRegistry,
} from "./providerRuntimeRegistry";
import { launchOwnChannels } from "./providerOwnChannels";
import { providerResumeBinding, resumeBindingRefuses } from "./resumeBinding";
import { asksForSecret, SECRET_QUESTION_REFUSAL } from "./secretQuestion";
import { answerProviderQuestionnaire, type ProviderQuestionnaire } from "./providerQuestionnaire";

/** A question set put to the person as one questionnaire, and how each field takes its answer. */
interface ProviderQuestionnaireAsked extends Pick<
  ProviderQuestionnaire,
  "questionnaire" | "providerValues"
> {
  /** By question position: the form field takes a list of answers. */
  readonly multiple: ReadonlyArray<boolean>;
}

export interface OpenCodeSessionRecord {
  readonly id: string;
  readonly directory: string;
  readonly model?: {
    readonly id: string;
    readonly providerID: string;
  };
}

/** One of the sessions OpenCode lists for a directory. */
export interface OpenCodeListedSession {
  readonly id: string;
  readonly directory: string;
  readonly title?: string;
  /** When OpenCode last changed it, in milliseconds since the epoch. */
  readonly updated: number;
  /** Set on a session OpenCode started inside another, for a subagent or a fork. */
  readonly parentId?: string;
}

export interface OpenCodeClientPort {
  readonly predictNextMessage?: (
    sessionId: string,
    signal: AbortSignal,
    onUsage?: (usage?: TurnUsage) => void,
  ) => Promise<string | undefined>;
  readonly health: () => Promise<{ readonly healthy: true; readonly version: string }>;
  readonly providers: () => Promise<{
    readonly all: ReadonlyArray<Provider>;
    readonly connected: ReadonlyArray<string>;
  }>;
  readonly subscribe: (signal: AbortSignal) => Promise<AsyncIterable<OpenCodeEvent>>;
  readonly createSession: (input: {
    readonly model?: { readonly providerId: string; readonly modelId: string };
  }) => Promise<OpenCodeSessionRecord>;
  readonly readGoal?: (sessionId: string) => Promise<OpenCodeGoal | null | undefined>;
  readonly getSession: (sessionId: string) => Promise<OpenCodeSessionRecord>;
  /** Removes a session and its history from the provider's own store. */
  readonly deleteSession: (sessionId: string) => Promise<void>;
  /**
   * The sessions OpenCode keeps for this client's directory, the person's own
   * and Octant's alike (they share OpenCode's store), newest first.
   */
  readonly listSessions?:
    | (() => Promise<{
        readonly sessions: ReadonlyArray<OpenCodeListedSession>;
        /** False when the list went on past the pages read. */
        readonly complete: boolean;
      }>)
    | undefined;
  /**
   * The message that follows `messageId` in the session: `next` is absent when
   * it is the newest. `missing` when the session holds no such message.
   */
  readonly messageAfter?:
    | ((
        sessionId: string,
        messageId: string,
      ) => Promise<
        { readonly status: "found"; readonly next?: string } | { readonly status: "missing" }
      >)
    | undefined;
  /**
   * A session's messages, oldest first, each with its role and its parts as
   * OpenCode keeps them, plus any count of earlier messages omitted by the
   * read bound.
   */
  readonly sessionMessages?:
    | ((sessionId: string) => Promise<{
        readonly messages: ReadonlyArray<{
          readonly role: string;
          readonly parts: ReadonlyArray<unknown>;
        }>;
        readonly omitted?: number;
      }>)
    | undefined;
  /**
   * OpenCode's own fork: a new session holding the source's history before
   * `before`, or all of it when `before` is absent. The source is not changed.
   */
  readonly forkSession?:
    | ((sessionId: string, before: string | undefined) => Promise<OpenCodeSessionRecord>)
    | undefined;
  readonly prompt: (input: {
    readonly sessionId: string;
    readonly providerId: string;
    readonly modelId: string;
    readonly prompt: string;
    readonly attachments?: ProviderTurnInput["attachments"];
  }) => Promise<void>;
  readonly addMcpServer: (input: { readonly name: string; readonly url: string }) => Promise<void>;
  readonly disconnectMcpServer: (name: string) => Promise<void>;
  readonly abort: (sessionId: string) => Promise<void>;
  /**
   * Queues OpenCode's own compaction of the session; the result arrives as
   * events. Asked only of a release whose route was read
   * (`openCodeServesNativeRoutes`).
   */
  readonly compact?: ((sessionId: string) => Promise<void>) | undefined;
  /** OpenCode's own commands for this client's directory. */
  readonly commands?: (() => Promise<ReadonlyArray<ProviderSlashCommand>>) | undefined;
  /**
   * Runs one of OpenCode's own commands as the session's next turn, after
   * admitting the turn's Octant context as input that starts no run. Offered
   * with `commands`. A command that did not run throws
   * {@link OpenCodeCommandNotRun}.
   */
  readonly command?:
    | ((input: {
        readonly sessionId: string;
        readonly providerId: string;
        readonly modelId: string;
        readonly name: string;
        readonly arguments: string;
        readonly context?: string;
        readonly attachments?: ProviderTurnInput["attachments"];
      }) => Promise<void>)
    | undefined;
  readonly replyPermission: (
    sessionId: string,
    requestId: string,
    reply: "once" | "always" | "reject",
  ) => Promise<void>;
  readonly replyQuestion: (
    sessionId: string,
    requestId: string,
    answers: ReadonlyArray<string | ReadonlyArray<string>>,
  ) => Promise<void>;
  /**
   * Sets a session's own permission rules, which OpenCode applies after its
   * agent's. Only a release read for it offers it
   * (`openCodeServesOwnConfiguration`).
   */
  readonly setSessionPermissions?:
    | ((sessionId: string, rules: ReadonlyArray<PermissionV2Rule>) => Promise<void>)
    | undefined;
  /**
   * The sessions OpenCode holds as children of a session, with the rules
   * each carries: the subagent sessions a resumed session delegated to before
   * this process started. `complete` is false when OpenCode holds more than
   * were read. Offered with `setSessionPermissions`.
   */
  readonly childSessions?:
    | ((sessionId: string) => Promise<{
        readonly sessions: ReadonlyArray<{ readonly id: string; readonly permissions: unknown }>;
        readonly complete: boolean;
      }>)
    | undefined;
  /** Cancels a pending form, telling the asker why it was not answered. */
  readonly cancelForm?:
    | ((sessionId: string, formId: string, message: string) => Promise<void>)
    | undefined;
  /**
   * Delivers a note into the session's running turn without starting a run.
   * Only a runtime whose prompt route was read for it offers it
   * (`openCodeServesSteering`).
   */
  readonly steer?: ((sessionId: string, message: string) => Promise<void>) | undefined;
}

/**
 * The host's protected files in force, as absolute paths, at each level: the
 * full list below Full access, and the narrower list Octant's own file tools
 * still refuse at Full access. The host picks both lists; the driver only
 * chooses between them by the session's execution policy.
 */
export interface OpenCodeProtectedPaths {
  readonly belowFullAccess: ReadonlyArray<string>;
  readonly atFullAccess: ReadonlyArray<string>;
}

const NO_PROTECTED_PATHS: OpenCodeProtectedPaths = { belowFullAccess: [], atFullAccess: [] };

/**
 * The protected files a session refuses, by Strict. Outside Strict OpenCode's
 * own tools may read and write the files Octant protects at every level, as
 * OpenCode does on its own, so only the provider sign-ins (the Full access
 * list) stay refused; one provider never reads another's credentials. Strict
 * keeps the full list below Full access (Architecture: "Octant adds no
 * restrictions of its own unless Strict is on").
 */
export function openCodeProtectedPathsFor(
  paths: OpenCodeProtectedPaths,
  strict: boolean,
): OpenCodeProtectedPaths {
  return strict ? paths : { belowFullAccess: paths.atFullAccess, atFullAccess: paths.atFullAccess };
}

export interface OpenCodeDriverOptions {
  readonly sandboxPolicy?: SandboxPolicySelection;
  readonly instanceId: ProviderInstanceId;
  readonly binaryPath: string;
  readonly external?: boolean;
  readonly process: OpenCodeProcessPort;
  readonly runtimeRegistry: ProviderDriverRuntimeRegistry;
  readonly clientFactory?: (
    server: OpenCodeServerConnection,
    projectRoot: string,
  ) => OpenCodeClientPort;
  readonly permissionPersistence?: () => PermissionPersistence;
  /** The person's own OpenCode rules and MCP servers; read from their configuration by default. */
  readonly readOwnSetup?: () => OpenCodeOwnSetup;
  /**
   * The person's own MCP servers they marked "Read-only — allowed with Plan access" on
   * this host, read at each Plan session start. Absent starts none in Plan.
   */
  readonly planMcpServers?: () => ReadonlyArray<string>;
  /**
   * The host's protected files and folders in force, as absolute paths, which
   * a session refuses to read or list: one list below Full access, one at it.
   * The host resolves both, so the driver never reads its protected-file
   * configuration or policy itself. Absent refuses none beyond OpenCode's own
   * `.env` rule.
   */
  readonly protectedPaths?: () => OpenCodeProtectedPaths;
  readonly idleLeaseMs?: number;
  /** The host's platform; defaults to the running one. */
  readonly platform?: NodeJS.Platform;
  readonly clock?: () => string;
  readonly correlationId?: () => string;
  /**
   * Which runtime sessions an Octant thread holds, the provider SDK's port
   * the host hands every driver, read at each call. Absent, the driver offers
   * none of OpenCode's own sessions to start a thread from: without that
   * record it could not keep two threads off one session.
   */
  readonly sessionOwnership?: ProviderSessionOwnership;
  /** OpenCode's local data directory, used read-only for prior history import fallback. */
  readonly dataDirectory?: string;
}

interface SessionState {
  readonly sessionId: ProviderSessionId;
  readonly correlationId: CorrelationId;
  nextSequence: number;
  terminal: boolean;
  active: boolean;
  readonly taskIds: Map<string, string>;
  currentTodos: ReadonlyArray<string>;
  goal: OpenCodeGoal | null | undefined;
  goalRevision: number;
  goalIdle: boolean;
  readonly messageParts: OpenCodeMessageParts;
  readonly outsideContentCalls: Map<string, OutsideContentCall>;
  modelId: string;
  sourceId: string | undefined;
  readonly executionPolicy: ProviderExecutionPolicy;
  /** The person's own OpenCode setup this session carries; absent keeps it off. */
  readonly nativeSetup: ProviderNativeSetup | undefined;
  /** The person's own permission rules this session applies, empty when none. */
  readonly own: OwnPermissions;
  /** The host's protected paths when the session started, refused last in its rules. */
  readonly protectedPaths: OpenCodeProtectedPaths;
  /** Whether the session runs under Strict; absent on the start is Strict. */
  readonly strict: boolean;
  readonly approvals: Set<string>;
  /**
   * The delegated session each pending approval or question came from, when it
   * was not this session's own; the reply goes back to that session.
   */
  readonly requestSources: Map<string, string>;
  /** Each pending approval's call, for an automatic reviewer; never published. */
  readonly approvalCalls: Map<string, ProviderApprovalCall>;
  /** Files each pending edit request would let change if the user approves it. */
  readonly pendingEditGrants: Map<string, ReadonlyArray<string>>;
  /**
   * Files that allowed or approved edit requests may still report as
   * changed, as resolved paths (or `*` for a request that named any file).
   * Each reported change spends the grant for its own path, so an approval
   * never admits a write to another file, and rejecting one request never
   * withdraws another's.
   */
  readonly unreportedEditGrants: string[];
  /**
   * Files an approval answered `always` admits for this native process's
   * lifetime: OpenCode saves the grant in its own store and makes later
   * matching edits without asking, so each such change is admitted without
   * spending anything. The saved grant itself stays in OpenCode's store;
   * what dies with the process is Octant's admission of it, so no new
   * generation's sessions inherit it.
   */
  rememberedEdits: RememberedOpenCodeEdits;
  /** Requests Octant itself answered, whose grants it already admitted. */
  readonly answeredRequests: Set<string>;
  readonly questions: Map<
    string,
    {
      readonly providerRequestId: string;
      readonly index: number;
      readonly count: number;
      /** The whole set as one questionnaire, answered in one form reply. */
      readonly questionnaire?: ProviderQuestionnaireAsked;
    }
  >;
  readonly questionAnswers: Map<string, Map<number, string>>;
  readonly toolNames: Set<string>;
  readonly pendingToolAnswers: Map<string, PendingToolAnswer>;
  usageTotals: OpenCodeUsageTotals | undefined;
  /** A compaction was reported since the prompt's latest usage report. */
  compactionReported: boolean;
  /** The compaction Octant asked OpenCode for, until the run that carries it ends. */
  compaction?: PendingCompaction | undefined;
  /** A prompt was sent and its run has not ended; the session ends it by retiring. */
  turnSent?: boolean;
  /** True only after a turn reached clean idle completion (`completed`). */
  completedCleanly?: boolean;
  canPredict?: boolean;
  managedTools: ManagedToolsLease | undefined;
  readonly stopMemory: { current: ProviderOutputStopReason | undefined };
  /**
   * The newest assistant message of this session OpenCode reported, the
   * anchor a completed turn names for a later fork or rewind.
   */
  lastAssistantMessageId?: string | undefined;
}

/**
 * The person's own OpenCode permission rules, and whether their tool servers
 * are on, as a session applies them over the level's rules.
 */
export interface OwnPermissions {
  readonly rules: ReadonlyArray<PermissionV2Rule>;
  /**
   * The person's own rules for loading skills, which an OpenCode 2 session
   * outside Strict applies where its skills are on: a skill they allow loads
   * without asking and one they deny stays denied, as a person's own allow
   * rule runs any other call unasked below Full access. They were dropped,
   * so every skill asked whatever the person had written. Absent under
   * Strict, where the level's ask for every skill stays.
   */
  readonly skillRules?: ReadonlyArray<PermissionV2Rule>;
  /**
   * The person's own rules for folders outside the Project, present when one
   * of them denies (`OpenCodeOwnSetup.outsideFolderRules`). Their denials are
   * restated after the level's outside-folder rules at every level, Full
   * access included (`ownOutsideFolderDenials`).
   */
  readonly outsideFolderRules?: ReadonlyArray<PermissionV2Rule>;
  readonly toolServers: boolean;
  /**
   * The servers a Plan session starts although `toolServers` is off: the
   * person's marks. Their tools ask, and in Plan the person may answer them.
   */
  readonly planServers?: ReadonlyArray<string>;
  /**
   * OpenCode's own `webfetch` and `websearch`. Off, both are denied at every
   * level, Full access included, and after the person's own rules, so a
   * session whose setup has web tools off cannot reach them through a rule.
   */
  readonly webTools: boolean;
  /**
   * The person's blocked tools, as OpenCode names them (`server_tool` for an
   * MCP server's). Denied last, after every allow, at every level.
   */
  readonly blockedTools?: ReadonlyArray<string>;
}

const NO_OWN_PERMISSIONS: OwnPermissions = { rules: [], toolServers: false, webTools: false };

/**
 * The person's blocked tools as OpenCode names them: a built-in by its own
 * name, and an MCP server's tool given as `server__tool` under OpenCode's
 * `server_tool`.
 */
export function openCodeBlockedToolNames(
  blocked: ReadonlyArray<string> | undefined,
): ReadonlyArray<string> {
  return (blocked ?? []).map((tool) => {
    const named = mcpServerTool(tool);
    return named === undefined ? tool : `${named.server}_${named.tool}`;
  });
}

function blockedToolDenials(own: OwnPermissions): ReadonlyArray<PermissionV2Rule> {
  return (own.blockedTools ?? []).map((action) => ({ action, resource: "*", effect: "deny" }));
}

/** What a session with the setup on carries of the person's configuration. */
interface ResolvedOwnSetup extends OpenCodeOwnSetup {
  readonly toolServers: boolean;
  /** The person's servers marked for Plan that this Plan session starts. */
  readonly planServers: ReadonlyArray<string>;
  readonly webTools: boolean;
  /** The launch loads the trusted Project's own OpenCode configuration. */
  readonly projectConfig: boolean;
}

function ownPermissions(
  setup: ResolvedOwnSetup | undefined,
  blockedTools: ReadonlyArray<string> | undefined,
  strict: boolean,
): OwnPermissions {
  const blocked = openCodeBlockedToolNames(blockedTools);
  const base =
    setup === undefined
      ? NO_OWN_PERMISSIONS
      : {
          rules: setup.rules,
          ...(strict || setup.skillRules === undefined ? {} : { skillRules: setup.skillRules }),
          ...(setup.outsideFolderRules === undefined
            ? {}
            : { outsideFolderRules: setup.outsideFolderRules }),
          toolServers: setup.toolServers,
          planServers: setup.planServers,
          webTools: setup.webTools,
        };
  return blocked.length === 0 ? base : { ...base, blockedTools: blocked };
}

/**
 * Plan's rules for the person's marked servers: after the deny every other
 * server's namespaced tools get, each marked server's tools (`<server>_*`)
 * ask, so the person answers each call.
 */
function planServerAsks(own: OwnPermissions): ReadonlyArray<PermissionV2Rule> {
  return own.toolServers
    ? []
    : (own.planServers ?? []).map((server) => ({
        action: `${server}_*`,
        resource: "*",
        effect: "ask" as const,
      }));
}

/** Whether a pending approval is a call to a server the person marked for Plan. */
function isPlanServerCall(own: OwnPermissions, tool: string | undefined): boolean {
  return (
    tool !== undefined &&
    !own.toolServers &&
    (own.planServers ?? []).some((server) => tool.startsWith(`${server}_`))
  );
}

const WEB_TOOLS = ["webfetch", "websearch"] as const;

function ownSetupKey(setup: ResolvedOwnSetup | undefined): string {
  return JSON.stringify(setup ?? null);
}

interface OpenCodeUsageTotals {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadInputTokens: number;
  cacheWriteInputTokens: number;
  costUsd: number;
}

interface PendingCompaction {
  /** What OpenCode reported for the compaction; the run's end settles with it. */
  outcome: ProviderSessionCompaction | undefined;
  readonly settle: (outcome: ProviderSessionCompaction) => void;
}

/** A route answer that was not a success, with the status OpenCode gave. */
export class OpenCodeRouteError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * A command OpenCode did not run. `contextAdmitted` says the turn's Octant
 * context was already queued in the session, where the next run would read
 * it, stale, beside the next turn's own copy.
 */
export class OpenCodeCommandNotRun extends Error {
  constructor(
    message: string,
    readonly contextAdmitted: boolean,
  ) {
    super(message);
  }
}

const OPENCODE_STALE_CONTEXT_MESSAGE =
  "OpenCode kept this turn's context but did not run its command, so this session would carry that context into the next turn. Start the thread again on a new session.";

interface PendingToolAnswer {
  readonly controller: AbortController;
  readonly resolve: (answer: ManagedToolAnswer) => void;
}

type ManagedToolDispatcher = (
  name: string,
  inputJson: string,
  signal: AbortSignal,
  context?: ManagedToolCallContext,
) => Promise<ManagedToolAnswer>;

interface ManagedToolsLease {
  readonly bridge: OpenCodeManagedToolsBridge;
  readonly serverName: string;
  readonly catalogKey: string;
  /**
   * The bridge survives a retained-server resume across turns; rebind dispatch
   * to the live connection's session and disarm while parked idle.
   */
  readonly owner: { dispatch: ManagedToolDispatcher | undefined };
  /**
   * The launch did not admit Octant's tools, so the bridge was never
   * registered with OpenCode and no turn offers them. The lease is kept so
   * the process's bridge port stays the one it was launched with.
   */
  withheld: boolean;
}

interface RetainedOpenCodeRuntime {
  readonly scope: Scope.Closeable;
  readonly server: OpenCodeServerConnection;
  readonly monitor: { readonly exited: Promise<void>; readonly cancel: () => void };
  readonly client: OpenCodeClientPort;
  readonly rememberedEdits: RememberedOpenCodeEdits;
  readonly managedTools: ManagedToolsLease | undefined;
  readonly version: string | undefined;
  readonly isolated: boolean;
  readonly privateConfig: boolean;
  readonly projectConfig: boolean;
  readonly ownConfig: boolean;
  readonly unsandboxed: boolean;
  readonly loopbackPorts: ReadonlyArray<number>;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly fullAccessSandbox: boolean;
  readonly strict: boolean;
  readonly ownSkills: boolean;
  readonly ownSetupKey: string;
  readonly blockedToolsKey: string;
  readonly compatibility: string;
  readonly isExited: () => boolean;
  readonly setOnExit: (listener: (() => void) | undefined) => void;
}

const capabilities = {
  streaming: "supported",
  resume: "supported",
  interruption: "supported",
  approvals: "supported",
  userQuestions: "supported",
  reasoning: "supported",
  usage: "supported",
  toolActivity: "supported",
  fileChanges: "unsupported",
  diffs: "supported",
  taskProgress: "supported",
  nativeChildAgents: "unsupported",
  harnessAutoReview: "unsupported",
  // OpenCode compacts its own sessions only on a release whose route was
  // read (`openCodeCapabilities`); on an older release the session runs and
  // only a request to compact it is refused as too old.
  sessionCompaction: {
    [THREAD_ROUTE.text]: "unavailable",
    [THREAD_ROUTE.folder]: "unavailable",
    [THREAD_ROUTE.checkout]: "unavailable",
  },
  // Claimed once the probe reads a release that takes `compaction.background`
  // (`openCodeCapabilities`); an external server never claims it.
  backgroundCompaction: "unavailable",
  // A follow-up on another model of this instance resumes the same native
  // session: the driver resolves the resumed prompt's model from the thread's
  // current model first (then the cursor's binding, then the session record),
  // and every prompt names it, so the session never silently runs the old one.
  modelSwitch: "supported",
  // A rewound checkout thread continues OpenCode's own fork of its session cut
  // at the last kept turn's anchor (`forkOpenCodeSession`), which leaves the
  // source and the files alone. OpenCode's revert route is not used: it also
  // puts files back from OpenCode's own snapshots, which Octant's checkpoints
  // already do when the person asks for files, and it changes the source.
  sessionRollback: "supported",
  // One server process serves every thread, so killing it ends them all.
  forceStop: "unsupported",
  ...unsupportedThreadCapabilities,
  appManagedTools: "unsupported",
  nativeSetup: {
    // Its `task` children run as sessions of their own; the driver follows
    // each as a child run, sends its permission requests through the
    // parent's approval path, and marks the thread for its web reads.
    subagents: "supported",
    // OpenCode's own web fetch and search are denied unless the setup has
    // them on; each call marks the thread.
    webTools: "supported",
    skills: "supported",
    // The MCP servers in the person's own OpenCode configuration load, and
    // their tools follow the level: from that configuration itself where a
    // launch reads it (`openCodeRunsOnOwnConfiguration`), with the
    // person's plugins, and otherwise copied into the launch's private one,
    // where plugins stay out.
    toolServers: "supported",
    hooks: "unsupported",
    // A trusted Project outside Plan loads its own `opencode.json(c)` and
    // `.opencode` agents, plugins, and commands as OpenCode does on its own
    // (`projectConfig` on the launch).
    projectCode: "supported",
  },
} as const;

function openCodeInputModalities(model: Provider["models"][string]): ProviderInputModality[] {
  const input = model.capabilities.input;
  const modalities: ProviderInputModality[] = [];
  if (input.text) modalities.push("text");
  if (input.image) modalities.push("image");
  if (input.audio) modalities.push("audio");
  if (input.pdf) modalities.push("document");
  return modalities.length > 0 ? modalities : ["text"];
}

/**
 * What the probe learned about carrying Octant's tools: whether the runtime
 * accepted the tool endpoint's declaration, and whether the launch proved
 * that nothing else (the person's or the Project's MCP, plugins, skills) can
 * enter the process beside it.
 */
export interface OpenCodeToolProof {
  readonly accepted: boolean;
  readonly exclusive: boolean;
  /**
   * True when a Windows outside-Strict probe ran a verified release with
   * Octant's private configuration (no Project config loaded), admitting
   * app-managed tools without claiming OS confinement.
   */
  readonly privateConfiguration?: boolean;
}

function openCodeThreadCapabilities(
  models: ReadonlyArray<{ readonly inputModalities: readonly ProviderInputModality[] }>,
  tools: OpenCodeToolProof,
): ProviderCapabilities {
  return {
    ...capabilities,
    nativeAttachments: models.some((model) =>
      model.inputModalities.some((modality) => modality !== "text"),
    )
      ? "supported"
      : "unsupported",
    appManagedTools:
      tools.accepted && (tools.exclusive || tools.privateConfiguration === true)
        ? "supported"
        : "unsupported",
    // Full access launches this runtime outside the sandbox the exclusivity
    // proof rests on, so even a proved release is mixed there. So is a Work
    // or Code launch outside Strict below Full access: it runs with no Octant
    // sandbox, beside the person's own configuration or a release not proved
    // exclusive, and the driver admits Octant's tools there
    // (`runtimeAdmitsAppTools`). The static report said unsupported, so the
    // host never offered them. Reported only when the runtime accepted the
    // declaration: a runtime that rejects it could not carry the tools.
    ...(tools.accepted
      ? {
          appManagedToolsAtFullAccess: "mixed" as const,
          appManagedToolsOutsideStrict: "mixed" as const,
          appManagedToolsInTrustedProject: "mixed" as const,
        }
      : {}),
  };
}

/**
 * Whether OpenCode 2 can run Chat and Plan turns on this host: macOS and Linux
 * admit the git stand-in inside their Chat/Plan jails, and Windows runs both
 * unconfined outside Strict with OpenCode's own permission rules.
 */
function openCodeFolderlessPlanAdmitted(platform: NodeJS.Platform): boolean {
  return openCodeFolderlessPlanJailStartsProcesses(platform) || platform === "win32";
}

/**
 * What the probed release serves. Approvals go through the permission event
 * and reply route, and questions through OpenCode's question forms, on every
 * supported release. Under Strict a reported file change is held to the
 * grants the person gave (`failClosedEvent`); file changes and compaction are
 * claimed from the first release read for them.
 */
function openCodeCapabilities(
  reported: ProviderCapabilities,
  version: string | undefined,
  platform: NodeJS.Platform,
): ProviderCapabilities {
  // File changes and compaction are claimed only for a release whose events
  // and routes were read (`openCodeServesNativeRoutes`); an older one keeps
  // both off, and asks for a compaction are refused as too old.
  const native = openCodeServesNativeRoutes(version);
  const compaction = native ? ("supported" as const) : ("unavailable" as const);
  return {
    ...reported,
    resume: "supported",
    interruption: "supported",
    toolActivity: "supported",
    approvals: "supported",
    userQuestions: "supported",
    fileChanges: native ? "supported" : "unsupported",
    sessionCompaction: {
      [THREAD_ROUTE.text]: compaction,
      [THREAD_ROUTE.folder]: compaction,
      [THREAD_ROUTE.checkout]: compaction,
    },
    // A server Octant starts takes the Background compaction switch from the
    // release that reads `compaction.background`; an external one overrides
    // this as unsupported.
    backgroundCompaction: openCodeServesBackgroundCompaction(version) ? "supported" : "unavailable",
    appManagedTools: reported.appManagedTools,
    // On a host whose Chat and Plan jail starts no process the launch refuses
    // both (`openCodeRefusesTurnHere`).
    ...(openCodeFolderlessPlanAdmitted(platform)
      ? {}
      : {
          turnModes: {
            [THREAD_ROUTE.text]: "unsupported",
            plan: "unsupported",
            [THREAD_ROUTE.folder]: "supported",
            [THREAD_ROUTE.checkout]: "supported",
            unsupportedReason: "host-confinement",
          },
        }),
  };
}

/**
 * A runtime whose confined jail cannot serve a Git work tree even with
 * the always-failing `git` stand-in. Models stay visible; no turn is offered.
 * The probe attests at a directory with a `.git` marker under the Chat/Plan
 * confinement on macOS (under Code at Ask first elsewhere); if a future
 * OpenCode treats the failing `git` as fatal, the probe fails closed here.
 */
const GIT_WORKTREE_REFUSAL_MESSAGE =
  "OpenCode cannot resolve a Git project without folder access or in the Plan sandbox, so turns are unavailable.";

const LISTING_ONLY_CAPABILITIES = {
  streaming: "unsupported",
  resume: "unsupported",
  interruption: "unsupported",
  approvals: "unsupported",
  userQuestions: "unsupported",
  reasoning: "unsupported",
  // Not "unsupported": the same instance may hold turns from a runtime that
  // reported usage, and a spend ceiling reads that as "never reports" and
  // would stop counting their unreported turns.
  usage: "unavailable",
  toolActivity: "unsupported",
  fileChanges: "unsupported",
  diffs: "unsupported",
  taskProgress: "unsupported",
  nativeChildAgents: "unsupported",
  harnessAutoReview: "unsupported",
  modelSwitch: "unsupported",
  ...unsupportedThreadCapabilities,
} as const satisfies ProviderCapabilities;

/**
 * Project resolution spawns the Git binary for any directory inside a
 * work tree. The Chat and Plan jail allows fork plus exec of exactly one
 * binary — `/usr/bin/false`, reached through a private `git` symlink on PATH
 * — so the spawn succeeds and git exits non-zero, which OpenCode reads as
 * "not a git project". A `.git` marker is enough to take the Git path, so
 * the probe can attest the jail without a real repository or a Git binary.
 * If a future OpenCode treats the failing `git` as fatal, the probe fails
 * closed and the runtime stays listing-only.
 *
 * The marker lives in the launch's own scratch directory: every launch profile
 * denies reading `/private`, where the host temporary directory resolves, so
 * a marker there was refused for being unreadable, not for being a work tree.
 */
function makeWorktreeMarker(parent: string): string {
  const root = realpathSync(mkdtempSync(join(parent, "octant-opencode-probe-")));
  try {
    mkdirSync(join(root, ".git", "objects"), { recursive: true });
    mkdirSync(join(root, ".git", "refs"));
    writeFileSync(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
    return root;
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

function fail(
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

function request<A>(operation: () => Promise<A>): Effect.Effect<A, ProviderFailure> {
  return Effect.tryPromise({ try: operation, catch: providerFailure });
}

function resultData<A>(result: { readonly data: A | undefined }): A {
  if (result.data === undefined) throw new Error("OpenCode returned no response data.");
  return result.data;
}

const API_TIMEOUT_MS = 5_000;
const MUTATION_TIMEOUT_MS = 10_000;
const MCP_PROBE_TIMEOUT_MS = 5_000;
const MCP_POLL_MS = 100;
/** What a child run says when its subagent session was stopped for running outside the level. */
const UNHELD_SUBAGENT_SUMMARY =
  "The agent was stopped because OpenCode could not hold it to the thread's level.";
const UNHELD_RESUME_MESSAGE =
  "The saved session has more agents than Octant can hold to the thread's level.";
/** The subagent sessions of one resumed session Octant holds and follows; the child tracker's own bound. */
const MAX_RESUMED_CHILDREN = 256;

/** A subagent session a resumed session already had, and the session that delegated to it. */
interface ResumedChildSession {
  readonly id: string;
  readonly parent: string;
}

/** One rule's identity, whatever order its record's keys came in. */
function ruleKey(rule: unknown): unknown {
  const record = asRecord(rule);
  return [record?.action, record?.resource, record?.effect];
}

/** What OpenCode's asker is told when Octant cancels a form it cannot show the person. */
const UNSHOWN_FORM_MESSAGE = "This client cannot show this form, so it was not answered.";
const WRITE_REFUSAL_MESSAGE =
  "OpenCode 2 reported a file change that no approval or setting allowed, so the turn was stopped.";

/**
 * OpenCode applies the last matching rule. An allow on edit or the wildcard
 * would write without an approval if the rules were dropped, so that ruleset
 * is refused even when the caller did not also name the mode.
 */
function readOptions() {
  return { throwOnError: true as const, signal: AbortSignal.timeout(API_TIMEOUT_MS) };
}

function mutationOptions() {
  return { throwOnError: true as const, signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS) };
}

interface ProviderRecord {
  readonly id?: string;
  readonly name?: string;
  readonly disabled?: boolean;
  readonly activation?: string;
}

interface ModelRecord {
  readonly id?: string;
  readonly providerID?: string;
  readonly name?: string;
  readonly enabled?: boolean;
  readonly status?: "alpha" | "beta" | "deprecated" | "active";
  readonly capabilities?: {
    readonly tools?: boolean;
    readonly input?: ReadonlyArray<string>;
    readonly output?: ReadonlyArray<string>;
  };
  readonly limit?: {
    readonly context?: number;
    readonly output?: number;
  };
}

function dataRecords(value: unknown): ReadonlyArray<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || !("data" in value)) return [];
  const data = value.data;
  return Array.isArray(data)
    ? data.filter(
        (item): item is Record<string, unknown> => typeof item === "object" && item !== null,
      )
    : [];
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * The catalogue is split across provider and model routes. Fold both into
 * the SDK's provider shape, which the probe normalizes.
 */
export function adaptOpenCodeCatalogue(
  providersBody: unknown,
  modelsBody: unknown,
): { readonly all: ReadonlyArray<Provider>; readonly connected: ReadonlyArray<string> } {
  const providers = dataRecords(providersBody).flatMap((provider) => {
    const id = nonEmptyString(provider.id);
    if (id === undefined) return [];
    const record: ProviderRecord = {
      id,
      disabled: provider.disabled === true,
    };
    const name = nonEmptyString(provider.name);
    const activation = nonEmptyString(provider.activation);
    return [
      {
        ...record,
        ...(name === undefined ? {} : { name }),
        ...(activation === undefined ? {} : { activation }),
      },
    ];
  });
  const disabled = new Set(
    providers
      .filter(
        (provider) =>
          provider.id !== undefined &&
          (provider.disabled === true || provider.activation === "disabled"),
      )
      .map((provider) => provider.id ?? ""),
  );
  const names = new Map(
    providers
      .filter((provider) => provider.id !== undefined)
      .map((provider) => [provider.id ?? "", provider.name ?? provider.id ?? ""]),
  );
  const grouped = new Map<string, Provider["models"]>();
  for (const record of dataRecords(modelsBody)) {
    const model = record as ModelRecord;
    const id = nonEmptyString(model.id);
    const providerID = nonEmptyString(model.providerID);
    if (id === undefined || providerID === undefined || model.enabled === false) continue;
    if (disabled.has(providerID)) continue;
    const input = new Set(model.capabilities?.input ?? []);
    const output = new Set(model.capabilities?.output ?? []);
    const folded: Provider["models"][string] = {
      id,
      providerID,
      name: nonEmptyString(model.name) ?? id,
      api: { id, url: "", npm: "" },
      capabilities: {
        temperature: false,
        reasoning: output.has("reasoning"),
        attachment: input.has("image") || input.has("pdf") || input.has("audio"),
        toolcall: model.capabilities?.tools === true,
        input: {
          text: input.has("text"),
          audio: input.has("audio"),
          image: input.has("image"),
          video: input.has("video"),
          pdf: input.has("pdf"),
        },
        output: {
          text: output.has("text"),
          audio: output.has("audio"),
          image: output.has("image"),
          video: output.has("video"),
          pdf: output.has("pdf"),
        },
        interleaved: false,
      },
      cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
      limit: {
        context: model.limit?.context ?? 0,
        output: model.limit?.output ?? 0,
      },
      status: model.status ?? "active",
      options: {},
      headers: {},
      release_date: "",
    };
    grouped.set(providerID, { ...grouped.get(providerID), [id]: folded });
  }
  const all = [...grouped.entries()].map(([id, models]) => ({
    id,
    name: names.get(id) ?? id,
    source: "api" as const,
    env: [],
    options: {},
    models,
  }));
  return { all, connected: all.map((provider) => provider.id) };
}

async function readCatalogue(client: ReturnType<typeof createOpencodeClient>) {
  const providers = resultData(await client.v2.provider.list({}, readOptions()));
  const models = resultData(await client.v2.model.list({}, readOptions()));
  return adaptOpenCodeCatalogue(providers, models);
}

/**
 * The commands a client lists, or none when its runtime offers no command
 * route or the listing fails: the list only labels a menu and grants nothing.
 */
async function listedCommands(
  client: OpenCodeClientPort,
): Promise<ReadonlyArray<ProviderSlashCommand>> {
  if (client.commands === undefined) return [];
  return client.commands().catch(() => []);
}

/** A prompt that opens with `/name`, which may name one of the runtime's commands. */
const COMMAND_PROMPT = /^\s*\/[^\s/]+(?:\s|$)/u;

/**
 * Why a prompt naming a command the observation lists, but this session's
 * Project does not, is refused; sent as text the model would only read the
 * slash.
 */
function commandNotListedHere(
  prompt: string,
  observed: ReadonlyArray<ProviderSlashCommand> | undefined,
): string | undefined {
  const name = providerCommandOf(prompt, observed);
  return name === undefined
    ? undefined
    : `/${name} is not one of OpenCode's commands in this Project, so nothing was sent.`;
}

/** A command's arguments: the prompt after its leading `/name`. */
function commandArguments(prompt: string): string {
  return prompt.replace(/^\s*\/[^\s/]+/u, "").trim();
}

function missingHealthRoute(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("cause" in error)) return false;
  const cause = error.cause;
  return typeof cause === "object" && cause !== null && "status" in cause && cause.status === 404;
}

/**
 * The OpenCode session a bridge call names: 2.0.22 sends
 * `ai.opencode/sessionID` in the MCP request metadata, and a bare `sessionID`
 * is read too. A call naming another session is refused rather than answered
 * for the owner.
 */
function managedToolCallerSession(context: ManagedToolCallContext | undefined): unknown {
  return context?.metadata.sessionID ?? context?.metadata["ai.opencode/sessionID"];
}

function awaitOpenCodeMcpAttestation(bridge: OpenCodeManagedToolsBridge): Promise<boolean> {
  return new Promise((resolve) => {
    const timeout = setTimeout(() => resolve(false), MCP_PROBE_TIMEOUT_MS);
    timeout.unref?.();
    void bridge.attested.then(
      () => {
        clearTimeout(timeout);
        resolve(true);
      },
      () => {
        clearTimeout(timeout);
        resolve(false);
      },
    );
  });
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  return Object.fromEntries(Object.entries(value));
}

function adaptSession(body: unknown): OpenCodeSessionRecord {
  const envelope = asRecord(body);
  const record = envelope === undefined ? undefined : (asRecord(envelope.data) ?? envelope);
  const id = record === undefined ? undefined : nonEmptyString(record.id);
  const location = record === undefined ? undefined : asRecord(record.location);
  const directory = location === undefined ? undefined : nonEmptyString(location.directory);
  if (record === undefined || id === undefined || directory === undefined) {
    throw fail("protocol", "OpenCode returned an invalid session.");
  }
  const model = asRecord(record.model);
  const modelId = model === undefined ? undefined : nonEmptyString(model.id);
  const providerID = model === undefined ? undefined : nonEmptyString(model.providerID);
  return {
    id,
    directory,
    ...(modelId === undefined || providerID === undefined
      ? {}
      : { model: { id: modelId, providerID } }),
  };
}

/**
 * Events carry the payload on `data`. The mapper reads `properties`, so the
 * stream is folded into that shape before it is mapped.
 */
function nonEmptyRecord(value: unknown): Record<string, unknown> | undefined {
  const record = asRecord(value);
  if (record === undefined || Object.keys(record).length === 0) return undefined;
  return record;
}

/**
 * 2.0.22 session events that carry nothing a runtime event reports: queueing,
 * lifecycle markers, the start and end of parts whose deltas are reported,
 * and running totals that each step's own usage already covers. Every other
 * unrecognised event reaches the mapper, which reports nothing for it.
 */
const OPENCODE_2022_BOOKKEEPING_EVENTS: ReadonlySet<string> = new Set([
  "session.inbox.enqueued",
  "session.inbox.delivered",
  "session.inbox.cancelled",
  "session.inbox.delivery.changed",
  "session.execution.started",
  "session.instructions.updated",
  "session.usage.updated",
  "session.usage.recorded",
  "session.renamed",
  "session.agent.selected",
  "session.model.selected",
  "session.step.started",
  "session.step.streamed",
  "session.text.started",
  "session.text.ended",
  "session.reasoning.started",
  "session.reasoning.ended",
  "session.tool.input.delta",
  "session.tool.input.ended",
  "session.compaction.started",
  "session.compaction.delta",
]);

/**
 * 2.0.22 drops the `session.next.` prefix earlier 2.x builds used, names a
 * tool call `id` rather than `callID`, and announces the tool's name only on
 * `session.tool.input.started`; `calls` remembers that name for the call's
 * later events. The result uses the earlier names the mapper reads, so the
 * first 2.x builds and 2.0.22 share one mapping.
 */
function adaptOpenCode2022Event(
  type: string,
  properties: Record<string, unknown>,
  calls: Map<string, string> | undefined,
): { readonly type: string; readonly properties: Record<string, unknown> } | undefined {
  if (OPENCODE_2022_BOOKKEEPING_EVENTS.has(type)) return undefined;
  const sessionID = properties.sessionID;
  const callID = nonEmptyString(properties.id);
  switch (type) {
    case "session.text.delta":
    case "session.reasoning.delta":
      return { type: type.replace("session.", "session.next."), properties };
    case "session.tool.input.started": {
      const name = nonEmptyString(properties.name);
      // Bounded: a call past the bound keeps no name.
      if (callID !== undefined && name !== undefined && (calls?.size ?? 0) < 1024) {
        calls?.set(callID, name);
      }
      return undefined;
    }
    case "session.tool.called": {
      // A call with no id names nothing its later events could update.
      if (callID === undefined) return undefined;
      // A call whose name was never announced (or fell past the bound above)
      // is still a call the runtime made, so it is reported under a name that
      // says so rather than ending the turn.
      const tool = calls?.get(callID) ?? "unknown";
      return { type: "session.next.tool.called", properties: { ...properties, callID, tool } };
    }
    case "session.tool.progress":
      // A tool event with no call ID names no call to update, so it is dropped.
      if (callID === undefined) return undefined;
      return { type: "session.next.tool.progress", properties: { ...properties, callID } };
    case "session.tool.success":
    case "session.tool.failed":
      if (callID === undefined) return undefined;
      calls?.delete(callID);
      return {
        type: type.replace("session.", "session.next."),
        properties: { ...properties, callID },
      };
    case "session.step.ended":
    case "session.step.failed":
    case "session.compaction.ended":
      return { type: type.replace("session.", "session.next."), properties };
    case "session.execution.succeeded":
      return { type: "session.idle", properties: { sessionID } };
    case "session.execution.failed":
      return { type: "session.next.step.failed", properties };
    case "session.execution.interrupted":
      // A shutdown keeps its own name so the turn is held for recovery; every
      // other reason is an ordinary interruption.
      if (properties.reason === "shutdown") {
        return { type, properties: { sessionID, reason: "shutdown" } };
      }
      return {
        type: "session.error",
        properties: {
          sessionID,
          error: { name: "MessageAbortedError", data: { message: "interrupted" } },
        },
      };
    case "session.retry.scheduled":
      return {
        type: "session.status",
        properties: {
          sessionID,
          status: { type: "retry", attempt: properties.attempt, message: "", next: properties.at },
        },
      };
    default:
      return { type, properties };
  }
}

function readOpenCodeGoal(value: unknown): OpenCodeGoal | null | undefined {
  if (value === null) return null;
  const goal = asRecord(value);
  const id = nonEmptyString(goal?.id);
  const objective = nonEmptyString(goal?.objective);
  const status = goal?.status;
  const rounds = goal?.rounds;
  const maxRounds = goal?.maxRounds;
  if (
    id === undefined ||
    objective === undefined ||
    (status !== "active" && status !== "paused" && status !== "complete") ||
    typeof rounds !== "number" ||
    !Number.isSafeInteger(rounds) ||
    rounds < 0 ||
    typeof maxRounds !== "number" ||
    !Number.isSafeInteger(maxRounds) ||
    maxRounds <= 0
  )
    return undefined;
  const reason = nonEmptyString(goal?.reason);
  return { id, objective, status, rounds, maxRounds, ...(reason === undefined ? {} : { reason }) };
}

export function adaptOpenCodeEvent(
  value: unknown,
  calls?: Map<string, string>,
): OpenCodeEvent | undefined {
  const record = asRecord(value);
  const type = record === undefined ? undefined : nonEmptyString(record.type);
  if (record === undefined || type === undefined) return undefined;
  const properties = nonEmptyRecord(record.properties) ?? asRecord(record.data);
  if (properties === undefined && record.properties !== undefined && record.data !== undefined) {
    return undefined;
  }
  if (type === "rpc.opencode.goal.changed") {
    const sessionID = nonEmptyString(properties?.sessionID);
    const goal = readOpenCodeGoal(properties?.goal);
    return sessionID === undefined || goal === undefined
      ? undefined
      : { type, properties: { sessionID, goal } };
  }
  if (type === "session.execution.started") {
    const sessionID = nonEmptyString(properties?.sessionID);
    return sessionID === undefined
      ? undefined
      : {
          id: nonEmptyString(record.id) ?? sessionID,
          type: "session.status",
          properties: { sessionID, status: { type: "busy" } },
        };
  }
  // 2.0.22 publishes its permission events as `permission.asked` and
  // `permission.replied` with the 2.x payload (`action`, `resources`), not
  // the `permission.v2.*` names the pinned SDK types declare.
  const named =
    type === "permission.asked"
      ? "permission.v2.asked"
      : type === "permission.replied"
        ? "permission.v2.replied"
        : type;
  const adapted = adaptOpenCode2022Event(named, properties ?? {}, calls);
  return adapted === undefined ? undefined : (adapted as OpenCodeEvent);
}

async function* adaptEventStream(stream: AsyncIterable<unknown>): AsyncGenerator<OpenCodeEvent> {
  const calls = new Map<string, string>();
  for await (const event of stream) {
    const adapted = adaptOpenCodeEvent(event, calls);
    if (adapted !== undefined) yield adapted;
  }
}

function openCodePromptFiles(attachments: ProviderTurnInput["attachments"]) {
  return attachments.map((attachment) => ({
    uri: `data:${attachment.mediaType};base64,${Buffer.from(attachment.bytes).toString("base64")}`,
    name: attachment.displayName,
  }));
}

function serverHeaders(server: OpenCodeServerConnection, projectRoot: string) {
  return {
    authorization: server.authorization,
    "x-opencode-directory": encodeURIComponent(projectRoot),
  };
}

function mcpRoute(server: OpenCodeServerConnection, projectRoot: string, name?: string): string {
  // OpenCode's own routes, not Octant endpoints: the list is `/api/mcp` and
  // each server is managed under `/api/experimental/mcp/{server}`.
  const route = name === undefined ? "mcp" : `experimental/mcp/${encodeURIComponent(name)}`;
  const url = new URL(`/api/${route}`, server.url);
  url.searchParams.set("location[directory]", projectRoot);
  return url.toString();
}

/**
 * 2.0.22 registers runtime MCP servers through
 * `PUT /api/experimental/mcp/{server}`. The add
 * answers 204 while the server is still pending, and its tools join a
 * session only once OpenCode reports it connected, so registration waits for
 * that status and fails closed on any other outcome.
 */
async function registerMcpServer(
  server: OpenCodeServerConnection,
  projectRoot: string,
  name: string,
  url: string,
): Promise<void> {
  const added = await fetch(mcpRoute(server, projectRoot, name), {
    method: "PUT",
    headers: { ...serverHeaders(server, projectRoot), "content-type": "application/json" },
    // Code Mode (the 2.x default) would expose the bridge only through
    // OpenCode's own `execute` tool; direct tools keep each call an action
    // named for this bridge, which the written posture allows by name.
    body: JSON.stringify({ config: { type: "remote", url, oauth: false, codemode: false } }),
    redirect: "error",
    signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
  });
  if (!added.ok) {
    throw new Error(`OpenCode 2 MCP registration failed with status ${added.status}.`);
  }
  const deadline = Date.now() + MUTATION_TIMEOUT_MS;
  for (;;) {
    const listed = await fetch(mcpRoute(server, projectRoot), {
      headers: serverHeaders(server, projectRoot),
      redirect: "error",
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (!listed.ok) {
      throw new Error(`OpenCode 2 MCP listing failed with status ${listed.status}.`);
    }
    const status = mcpStatus(await listed.json(), name);
    if (status === "connected") return;
    if (status !== "pending" || Date.now() >= deadline) {
      throw new Error("OpenCode 2 app-managed tool server did not connect.");
    }
    await new Promise((resolve) => setTimeout(resolve, MCP_POLL_MS));
  }
}

/** The most a command list may weigh; a larger answer is refused and lists none. */
const MAX_COMMAND_LIST_BYTES = 256 * 1_024;

/**
 * OpenCode's own commands at the Project root. 2.x answers `GET /api/command`
 * with `{location, data: [{name, description?}]}`; the answer is read as
 * untrusted, so an entry Octant cannot send as `/name` is dropped.
 */
async function listOwnCommands(
  server: OpenCodeServerConnection,
  projectRoot: string,
): Promise<ReadonlyArray<ProviderSlashCommand>> {
  const url = new URL("/api/command", server.url);
  url.searchParams.set("location[directory]", projectRoot);
  const response = await fetch(url.toString(), {
    headers: serverHeaders(server, projectRoot),
    redirect: "error",
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new OpenCodeRouteError(
      `OpenCode 2 command listing failed with status ${response.status}.`,
      response.status,
    );
  }
  const body = await readBoundedResponseBody(
    response,
    MAX_COMMAND_LIST_BYTES,
    "OpenCode 2 listed more commands than Octant reads.",
  );
  const parsed: unknown = JSON.parse(new TextDecoder().decode(body));
  return advertisedSlashCommands(asRecord(parsed)?.data);
}

/**
 * Runs a command through `POST /api/session/{id}/command`, whose body is
 * `{name, text, files?}` and whose answer is 204 once the command's input is
 * admitted. The turn's Octant context goes first as a prompt with
 * `resume: false`, which OpenCode admits without starting a run, so the
 * command's own text stays only its arguments.
 */
async function runSessionCommand(
  server: OpenCodeServerConnection,
  projectRoot: string,
  input: {
    readonly sessionId: string;
    readonly name: string;
    readonly arguments: string;
    readonly context?: string;
    readonly attachments?: ProviderTurnInput["attachments"];
  },
): Promise<void> {
  const headers = { ...serverHeaders(server, projectRoot), "content-type": "application/json" };
  const route = (path: "prompt" | "command") =>
    new URL(`/api/session/${encodeURIComponent(input.sessionId)}/${path}`, server.url).toString();
  const contextAdmitted = input.context !== undefined;
  if (input.context !== undefined) {
    let admitted: Response;
    try {
      admitted = await fetch(route("prompt"), {
        method: "POST",
        headers,
        body: JSON.stringify({ text: input.context, resume: false }),
        redirect: "error",
        signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
      });
    } catch {
      // Unanswered, the context may have been queued all the same.
      throw new OpenCodeCommandNotRun("OpenCode 2 did not answer the turn's context.", true);
    }
    if (!admitted.ok) {
      // A refused admission queued nothing.
      throw new OpenCodeCommandNotRun(
        `OpenCode 2 prompt failed with status ${admitted.status}.`,
        false,
      );
    }
  }
  const files = openCodePromptFiles(input.attachments ?? []);
  let response: Response;
  try {
    response = await fetch(route("command"), {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: input.name,
        text: input.arguments,
        ...(files.length === 0 ? {} : { files }),
      }),
      redirect: "error",
      signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
    });
  } catch {
    throw new OpenCodeCommandNotRun("OpenCode 2 did not answer the command.", contextAdmitted);
  }
  if (!response.ok) {
    throw new OpenCodeCommandNotRun(
      `OpenCode 2 command failed with status ${response.status}.`,
      contextAdmitted,
    );
  }
}

function mcpStatus(body: unknown, name: string): string | undefined {
  const servers = asRecord(body)?.data;
  if (!Array.isArray(servers)) return undefined;
  for (const entry of servers) {
    const record = asRecord(entry);
    if (record === undefined || record.name !== name) continue;
    const status = asRecord(record.status)?.status;
    return typeof status === "string" ? status : undefined;
  }
  return undefined;
}

/** How many of a directory's sessions are read to offer a thread. */
const OPENCODE_LISTED_SESSIONS = 100;
/** Pages of the person's sessions read for one list: 2,000 sessions. */
const OPENCODE_LISTED_SESSION_PAGES = 20;
/** The pages of one session's subagent sessions a resume reads before it gives up on holding them. */
const OPENCODE_CHILD_SESSION_PAGES = 3;
/** 2.x serves at most 200 messages a page; a fork's anchor is looked for this far back. */
const OPENCODE_MESSAGE_PAGE_SIZE = 200;
const OPENCODE_MESSAGE_PAGES = 50;
/** Bounded page cap when importing prior messages of an existing OpenCode session. */
const OPENCODE_HISTORY_MESSAGE_PAGES = 5;

function adaptListedSession(
  record: Readonly<Record<string, unknown>>,
): OpenCodeListedSession | undefined {
  const id = nonEmptyString(record.id);
  const directory = nonEmptyString(asRecord(record.location)?.directory);
  const updatedValue = asRecord(record.time)?.updated;
  const updated =
    typeof updatedValue === "number"
      ? updatedValue
      : typeof updatedValue === "string"
        ? Date.parse(updatedValue)
        : Number.NaN;
  if (id === undefined || directory === undefined || !Number.isFinite(updated)) return undefined;
  const title = nonEmptyString(record.title);
  const parentId = nonEmptyString(record.parentID);
  return {
    id,
    directory,
    updated,
    ...(title === undefined ? {} : { title }),
    ...(parentId === undefined ? {} : { parentId }),
  };
}

/**
 * Abort the request only while the stream is opening. Once it opens, the
 * SDK calls reader.cancel() on abort without handling its returned promise.
 * Aborting Bun's fetch at the same time errors the body, so that promise can
 * reject and end the host as a turn releases its session.
 */
function eventStreamFetch(signal: AbortSignal): typeof fetch {
  const open = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const opening = new AbortController();
    const stop = () => opening.abort(signal.reason);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
    try {
      return await fetch(
        new Request(input, { ...init, signal: opening.signal, redirect: "error" }),
      );
    } finally {
      signal.removeEventListener("abort", stop);
    }
  };
  return Object.assign(open, { preconnect: fetch.preconnect });
}

export function makeOfficialOpenCodeClient(
  server: OpenCodeServerConnection,
  projectRoot: string,
): OpenCodeClientPort {
  // Resolving the SDK's modules weighed on every start; only a session that
  // actually talks to this server pays for it now.
  let sdkClient: Promise<ReturnType<typeof createOpencodeClient>> | undefined;
  const client = () =>
    (sdkClient ??= import("@opencode-ai/sdk/v2/client").then((sdk) =>
      sdk.createOpencodeClient({
        baseUrl: server.url.toString(),
        redirect: "error",
        directory: projectRoot,
        headers: { authorization: server.authorization },
      }),
    ));
  const readRoute = async (path: string): Promise<unknown> => {
    const response = await fetch(new URL(path, server.url).toString(), {
      headers: {
        authorization: server.authorization,
        "x-opencode-directory": encodeURIComponent(projectRoot),
      },
      redirect: "error",
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`OpenCode 2 read failed with status ${response.status}.`);
    return response.json();
  };
  return {
    health: async () => {
      try {
        return {
          ...resultData(await (await client()).v2.health.get(readOptions())),
          version: server.version ?? "unknown",
        };
      } catch (error) {
        // 2.0.22 no longer serves /api/health. The process already attested
        // readiness and version before this client was constructed.
        if (!missingHealthRoute(error)) throw error;
        return { healthy: true as const, version: server.version ?? "unknown" };
      }
    },
    providers: async () => {
      // The server answers 200 with an empty catalogue until it finishes
      // loading providers. A single read at readiness is the empty result.
      const deadline = Date.now() + API_TIMEOUT_MS;
      let catalogue = await readCatalogue(await client());
      while (catalogue.all.length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        catalogue = await readCatalogue(await client());
      }
      return catalogue;
    },
    subscribe: async (signal) =>
      adaptEventStream(
        (
          await (
            await client()
          ).v2.event.subscribe({
            throwOnError: true,
            signal,
            fetch: eventStreamFetch(signal),
          })
        ).stream,
      ),
    createSession: async ({ model }) =>
      adaptSession(
        resultData(
          await (
            await client()
          ).v2.session.create(
            {
              location: { directory: projectRoot },
              ...(model === undefined
                ? {}
                : { model: { providerID: model.providerId, id: model.modelId } }),
            },
            mutationOptions(),
          ),
        ),
      ),
    getSession: async (sessionId) =>
      adaptSession(
        resultData(
          await (await client()).v2.session.get({ sessionID: sessionId }, mutationOptions()),
        ),
      ),
    deleteSession: async (sessionId) => {
      // The SDK's v2.session has no delete method. OpenCode 2.0.22 serves
      // `DELETE /api/session/{sessionID}` and answers 204.
      const response = await fetch(
        new URL(`/api/session/${encodeURIComponent(sessionId)}`, server.url).toString(),
        {
          method: "DELETE",
          headers: {
            authorization: server.authorization,
            "x-opencode-directory": encodeURIComponent(projectRoot),
          },
          redirect: "error",
          signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
        },
      );
      if (!response.ok) {
        throw new Error(`OpenCode 2 session delete failed with status ${response.status}.`);
      }
    },
    // The SDK's v2.session.list and messages attach directory and
    // location[directory] to both URLs. Direct reads keep the directory
    // filter on the session list and send x-opencode-directory on both.
    // The SDK has no v2.session.fork.
    // Follow `cursor.next` on pages of at most 100 sessions. Report the
    // list as incomplete if the next page would exceed the read limit.
    listSessions: async () => {
      const sessions: OpenCodeListedSession[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < OPENCODE_LISTED_SESSION_PAGES; page += 1) {
        const query = new URLSearchParams({
          directory: projectRoot,
          limit: String(OPENCODE_LISTED_SESSIONS),
        });
        if (cursor === undefined) query.set("order", "desc");
        else query.set("cursor", cursor);
        const body = await readRoute(`/api/session?${query}`);
        for (const record of dataRecords(body)) {
          const listed = adaptListedSession(record);
          if (listed !== undefined) sessions.push(listed);
        }
        cursor = nonEmptyString(asRecord(asRecord(body)?.cursor)?.next);
        if (cursor === undefined) return { sessions, complete: true };
      }
      return { sessions, complete: false };
    },
    messageAfter: async (sessionId, messageId) => {
      // Newest first, so the message read just before the anchor is the one
      // after it in the session.
      let newer: string | undefined;
      let cursor: string | undefined;
      for (let page = 0; page < OPENCODE_MESSAGE_PAGES; page += 1) {
        const query = new URLSearchParams({ limit: String(OPENCODE_MESSAGE_PAGE_SIZE) });
        if (cursor === undefined) query.set("order", "desc");
        else query.set("cursor", cursor);
        const body = asRecord(
          await readRoute(`/api/session/${encodeURIComponent(sessionId)}/message?${query}`),
        );
        for (const message of dataRecords(body)) {
          const id = nonEmptyString(message.id);
          if (id === undefined) continue;
          if (id === messageId)
            return newer === undefined
              ? { status: "found" as const }
              : { status: "found" as const, next: newer };
          newer = id;
        }
        cursor = nonEmptyString(asRecord(body?.cursor)?.next);
        if (cursor === undefined) break;
      }
      return { status: "missing" as const };
    },
    sessionMessages: async (sessionId) => {
      // Newest first, bounded to a recent window, then reversed to chronological order.
      const newestFirst: Array<{
        readonly role: "user" | "assistant";
        readonly parts: ReadonlyArray<unknown>;
      }> = [];
      let cursor: string | undefined;
      for (let page = 0; page < OPENCODE_HISTORY_MESSAGE_PAGES; page += 1) {
        const query = new URLSearchParams({ limit: String(OPENCODE_MESSAGE_PAGE_SIZE) });
        if (cursor === undefined) query.set("order", "desc");
        else query.set("cursor", cursor);
        const body = asRecord(
          await readRoute(`/api/session/${encodeURIComponent(sessionId)}/message?${query}`),
        );
        for (const record of dataRecords(body)) {
          const adapted = adaptOpenCodeSessionMessage(record);
          if (adapted !== undefined) newestFirst.push(adapted);
        }
        cursor = nonEmptyString(asRecord(body?.cursor)?.next);
        if (cursor === undefined) break;
      }
      const messages = newestFirst.reverse();
      return {
        messages,
        ...(cursor === undefined ? {} : { omitted: 1 }),
      };
    },
    forkSession: async (sessionId, before) => {
      const response = await fetch(
        new URL(`/api/session/${encodeURIComponent(sessionId)}/fork`, server.url).toString(),
        {
          method: "POST",
          headers: {
            authorization: server.authorization,
            "content-type": "application/json",
            "x-opencode-directory": encodeURIComponent(projectRoot),
          },
          body: JSON.stringify(before === undefined ? {} : { before }),
          redirect: "error",
          signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
        },
      );
      if (!response.ok) {
        throw new Error(`OpenCode 2 session fork failed with status ${response.status}.`);
      }
      return adaptSession(await response.json());
    },
    predictNextMessage: async (sessionId, signal, onUsage) => {
      // session.generate uses this session's context and model without appending a turn.
      const url = new URL(`/api/session/${encodeURIComponent(sessionId)}/generate`, server.url);
      let usage: TurnUsage | undefined;
      try {
        const response = await fetch(url.toString(), {
          method: "POST",
          headers: {
            authorization: server.authorization,
            "content-type": "application/json",
            "x-opencode-directory": encodeURIComponent(projectRoot),
          },
          redirect: "error",
          body: JSON.stringify({ prompt: PREDICT_NEXT_MESSAGE }),
          signal,
        });
        if (!response.ok) {
          await response.body?.cancel();
          return;
        }
        const bytes = await readBoundedResponseBody(
          response,
          16 * 1024,
          "OpenCode returned an oversized prediction.",
        );
        const result: unknown = JSON.parse(new TextDecoder().decode(bytes));
        const data = asRecord(asRecord(result)?.data);
        const tokens = asRecord(data?.tokens);
        if (tokens !== undefined)
          usage = openCodeUsage({ ...tokens, cache: asRecord(tokens.cache) }, data?.cost);
        return typeof data?.text === "string" ? data.text : undefined;
      } finally {
        onUsage?.(usage);
      }
    },
    prompt: async ({ sessionId, providerId, modelId, prompt, attachments = [] }) => {
      await (
        await client()
      ).v2.session.switchModel(
        { sessionID: sessionId, model: { providerID: providerId, id: modelId } },
        mutationOptions(),
      );
      const files = openCodePromptFiles(attachments);
      // The SDK's v2.session.prompt nests text and files under `prompt`.
      // OpenCode 2.0.22 requires `{text,files,resume}` and answers 400
      // "Missing key at [text]" for the nested shape.
      const promptUrl = new URL(`/api/session/${encodeURIComponent(sessionId)}/prompt`, server.url);
      const response = await fetch(promptUrl.toString(), {
        method: "POST",
        headers: {
          authorization: server.authorization,
          "content-type": "application/json",
          "x-opencode-directory": encodeURIComponent(projectRoot),
        },
        body: JSON.stringify({
          text: prompt,
          ...(files.length === 0 ? {} : { files }),
          resume: true,
        }),
        redirect: "error",
        signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`OpenCode 2 prompt failed with status ${response.status}.`);
      }
    },
    addMcpServer: ({ name, url }) => registerMcpServer(server, projectRoot, name, url),
    disconnectMcpServer: async (name) => {
      const response = await fetch(mcpRoute(server, projectRoot, name), {
        method: "DELETE",
        headers: serverHeaders(server, projectRoot),
        redirect: "error",
        signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`OpenCode 2 MCP removal failed with status ${response.status}.`);
      }
    },
    abort: async (sessionId) => {
      await (await client()).v2.session.interrupt({ sessionID: sessionId }, mutationOptions());
    },
    compact: async (sessionId) => {
      // `queue` waits behind running work instead of steering it.
      const response = await fetch(
        new URL(`/api/session/${encodeURIComponent(sessionId)}/compact`, server.url).toString(),
        {
          method: "POST",
          headers: {
            authorization: server.authorization,
            "content-type": "application/json",
            "x-opencode-directory": encodeURIComponent(projectRoot),
          },
          body: JSON.stringify({ delivery: "queue" }),
          redirect: "error",
          signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
        },
      );
      if (!response.ok) {
        throw new OpenCodeRouteError(
          `OpenCode 2 compaction failed with status ${response.status}.`,
          response.status,
        );
      }
    },
    commands: () => listOwnCommands(server, projectRoot),
    command: async ({ sessionId, providerId, modelId, ...command }) => {
      await (
        await client()
      ).v2.session.switchModel(
        { sessionID: sessionId, model: { providerID: providerId, id: modelId } },
        mutationOptions(),
      );
      await runSessionCommand(server, projectRoot, { sessionId, ...command });
    },
    replyPermission: async (sessionId, requestId, reply) => {
      // The SDK sends `{reply}`. OpenCode 2.0.22 requires `{decision}`
      // and answers 400 for the SDK body.
      const response = await fetch(
        new URL(
          `/api/session/${encodeURIComponent(sessionId)}/permission/${encodeURIComponent(requestId)}/reply`,
          server.url,
        ).toString(),
        {
          method: "POST",
          headers: {
            authorization: server.authorization,
            "content-type": "application/json",
            "x-opencode-directory": encodeURIComponent(projectRoot),
          },
          body: JSON.stringify({ decision: reply }),
          redirect: "error",
          signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
        },
      );
      if (!response.ok) {
        throw new Error(`OpenCode 2 permission reply failed with status ${response.status}.`);
      }
    },
    replyQuestion: async (sessionId, requestId, answers) => {
      // 2.0.22 serves no question routes; its question tool asks through a
      // form whose field for the nth question is `q<n>` (see
      // `openCodeQuestionForm`), answered at the form's reply route.
      const response = await fetch(
        new URL(
          `/api/session/${encodeURIComponent(sessionId)}/form/${encodeURIComponent(requestId)}/reply`,
          server.url,
        ).toString(),
        {
          method: "POST",
          headers: {
            authorization: server.authorization,
            "content-type": "application/json",
            "x-opencode-directory": encodeURIComponent(projectRoot),
          },
          body: JSON.stringify({
            answer: Object.fromEntries(answers.map((answer, index) => [`q${index}`, answer])),
          }),
          redirect: "error",
          signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
        },
      );
      if (!response.ok) {
        throw new Error(`OpenCode 2 question reply failed with status ${response.status}.`);
      }
    },
    // `DELETE /api/session/{id}/form/{form}` with an optional `message` query
    // cancels a pending form (`session.form.cancel`, read from the opencode
    // v2.4.1 route table). A release without the route answers an error,
    // which the caller treats as a form it could not decline.
    cancelForm: async (sessionId: string, formId: string, message: string) => {
      const url = new URL(
        `/api/session/${encodeURIComponent(sessionId)}/form/${encodeURIComponent(formId)}`,
        server.url,
      );
      url.searchParams.set("message", message);
      const response = await fetch(url.toString(), {
        method: "DELETE",
        headers: {
          authorization: server.authorization,
          "x-opencode-directory": encodeURIComponent(projectRoot),
        },
        redirect: "error",
        signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`OpenCode 2 form cancel failed with status ${response.status}.`);
      }
    },
    ...(openCodeServesOwnConfiguration(server.version)
      ? {
          // `PATCH /api/session/{id}` takes `permissions`, a ruleset in the
          // configuration's own shape; a session's rules are joined after
          // its agent's, so under last-match they win (opencode v2.4.1,
          // `session.update` payload and `SessionContext.select`).
          setSessionPermissions: async (
            sessionId: string,
            rules: ReadonlyArray<PermissionV2Rule>,
          ) => {
            const response = await fetch(
              new URL(`/api/session/${encodeURIComponent(sessionId)}`, server.url).toString(),
              {
                method: "PATCH",
                headers: {
                  authorization: server.authorization,
                  "content-type": "application/json",
                  "x-opencode-directory": encodeURIComponent(projectRoot),
                },
                body: JSON.stringify({ permissions: rules }),
                redirect: "error",
                signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
              },
            );
            if (!response.ok) {
              throw new Error(
                `OpenCode 2 session permissions failed with status ${response.status}.`,
              );
            }
          },
          // `GET /api/session` filters by `parentID` and pages through
          // `cursor.next`; each record carries the session's `permissions`
          // (opencode v2.4.1, `Session.ListFilter` and `Session.Info`).
          childSessions: async (sessionId: string) => {
            const sessions: { readonly id: string; readonly permissions: unknown }[] = [];
            let cursor: string | undefined;
            for (let page = 0; page < OPENCODE_CHILD_SESSION_PAGES; page += 1) {
              const query = new URLSearchParams({
                parentID: sessionId,
                limit: String(OPENCODE_LISTED_SESSIONS),
              });
              if (cursor !== undefined) query.set("cursor", cursor);
              const body = await readRoute(`/api/session?${query}`);
              for (const record of dataRecords(body)) {
                const id = nonEmptyString(record.id);
                if (id !== undefined) sessions.push({ id, permissions: record.permissions });
              }
              cursor = nonEmptyString(asRecord(asRecord(body)?.cursor)?.next);
              if (cursor === undefined) return { sessions, complete: true };
            }
            return { sessions, complete: false };
          },
        }
      : {}),
    ...(openCodeServesGoals(server.version)
      ? {
          readGoal: async (sessionID: string) => {
            const url = new URL("/api/rpc/opencode.goal/get", server.url);
            url.searchParams.set("location[directory]", projectRoot);
            const response = await fetch(url.toString(), {
              method: "POST",
              redirect: "error",
              headers: {
                ...serverHeaders(server, projectRoot),
                "content-type": "application/json",
              },
              body: JSON.stringify({ input: { sessionID } }),
              signal: AbortSignal.timeout(API_TIMEOUT_MS),
            });
            if (!response.ok) return undefined;
            const bytes = await readBoundedResponseBody(
              response,
              64 * 1024,
              "OpenCode returned an oversized goal.",
            );
            return readOpenCodeGoal(asRecord(JSON.parse(new TextDecoder().decode(bytes)))?.output);
          },
        }
      : {}),
    ...(openCodeServesSteering(server.version)
      ? {
          // The prompt route takes `delivery: "steer"`, which hands the text
          // to the running turn at its next step, and `resume: false`, which
          // admits it without scheduling a run of its own. This is the body
          // OpenCode's own ACP server sends to inject into a running turn
          // (opencode v2.4.1, `session.prompt` payload and `cli.acp.turn`).
          steer: async (sessionId: string, message: string) => {
            const response = await fetch(
              new URL(
                `/api/session/${encodeURIComponent(sessionId)}/prompt`,
                server.url,
              ).toString(),
              {
                method: "POST",
                headers: {
                  authorization: server.authorization,
                  "content-type": "application/json",
                  "x-opencode-directory": encodeURIComponent(projectRoot),
                },
                body: JSON.stringify({ text: message, delivery: "steer", resume: false }),
                redirect: "error",
                signal: AbortSignal.timeout(MUTATION_TIMEOUT_MS),
              },
            );
            if (!response.ok) {
              throw new Error(`OpenCode 2 steering failed with status ${response.status}.`);
            }
          },
        }
      : {}),
  };
}

/** A Full access session that keeps the sandbox, which its server must be launched inside. */
function keepsFullAccessSandbox(input: {
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly fullAccessSandbox?: boolean;
}): boolean {
  return input.executionPolicy === "full-access" && input.fullAccessSandbox === true;
}

export function makeOpenCodeDriver(options: OpenCodeDriverOptions): ProviderDriver {
  const clientFactory = options.clientFactory ?? makeOfficialOpenCodeClient;
  const platform = options.platform ?? process.platform;
  const clock = options.clock ?? (() => new Date().toISOString());
  const makeCorrelation = options.correlationId ?? (() => crypto.randomUUID());
  // What outlives a connection or a turn is kept here, bounded: the tool
  // catalogues a resume may reuse, and the sessions that must never be
  // resumed because they hold a turn's context no command ran.
  const retained = new OpenCodeRetainedSessions();
  // A server for a folder outside any thread, for listing, taking up and
  // forking OpenCode's own sessions there: the readiness check's launch,
  // leased per folder so its confinement binds that folder.
  const withSessionClient: OpenCodeSessionClient = async (projectRoot, use) => {
    const probesTurnJail = !openCodeFolderlessPlanAdmitted(platform);
    const result = await Effect.runPromise(
      Effect.result(
        Effect.scoped(
          acquireRuntime(
            options,
            projectRoot,
            [],
            probesTurnJail ? THREAD_ROUTE.checkout : THREAD_ROUTE.text,
            probesTurnJail ? "approval-gated" : "plan",
            `sessions\u0000${projectRoot}`,
          ).pipe(
            Effect.flatMap((runtime) =>
              Effect.tryPromise({
                try: () => use(clientFactory(runtime, projectRoot)),
                catch: (error) => error,
              }),
            ),
          ),
        ),
      ),
    );
    if (result._tag === "Failure") throw result.failure;
    return result.success;
  };
  const sessionOwnership = options.sessionOwnership;
  return {
    kind: "opencode",
    conversationOwnership: "provider",
    ...(options.external === true
      ? {}
      : {
          listProjectModels: ({ projectRoot, nativeSetup, verifyModelId, strict }) =>
            Effect.scoped(
              Effect.gen(function* () {
                if (!nativeSetup.projectCode) return [];
                const listed = yield* Effect.promise(() => openCodeProjectModels(projectRoot));
                if (verifyModelId === undefined) return listed;
                if (!listed.some((model) => model.id === verifyModelId)) return [];
                // First use requires a live model, separate from the static picker read.
                // Run a scoped, deny-all server in the already trusted folder. Never
                // save its catalogue as an account-wide observation.
                const server = yield* options.process.start({
                  binaryPath: options.binaryPath,
                  cwd: projectRoot,
                  mode: THREAD_ROUTE.folder,
                  executionPolicy: "approval-gated",
                  // Windows cannot start a Strict Work process. Only use its
                  // regular launch for a non-Strict selection. No session is
                  // opened and the default deny-all permissions still apply.
                  strict: platform !== "win32" || strict !== false,
                  projectConfig: true,
                  onProcessStarted: (process) =>
                    options.runtimeRegistry.trackProcess(options.instanceId, process),
                });
                const catalogue = yield* request(clientFactory(server, projectRoot).providers);
                return normalizeOpenCodeProbe(
                  options.instanceId,
                  { version: server.version ?? "unknown" },
                  catalogue,
                  clock(),
                ).models.filter((model) => model.id === verifyModelId);
              }),
            ),
        }),
    ...(sessionOwnership === undefined
      ? {}
      : {
          nativeSessions: makeOpenCodeNativeSessions({
            instanceId: options.instanceId,
            heldSessions: () => sessionOwnership.held("opencode"),
            withClient: withSessionClient,
            dataDirectory: options.dataDirectory ?? openCodeDataDirectory(),
          }),
        }),
    ...(options.external === true
      ? {}
      : {
          forkSession: (input) =>
            forkOpenCodeSession(
              { instanceId: options.instanceId, withClient: withSessionClient },
              input,
            ),
        }),
    probe: ({ instanceId }) =>
      instanceId !== options.instanceId
        ? Effect.fail(fail("invalid-configuration", "Provider instance does not match driver."))
        : Effect.gen(function* () {
            if (options.external === true) {
              // No host directory, local MCP bridge, marker session or CLI account is
              // involved in a remote readiness check.
              const server = yield* options.process.start({
                binaryPath: "",
                cwd: "",
                purpose: "probe",
              });
              const client = clientFactory(server, "");
              const version = server.version ?? "unknown";
              const normalized = normalizeOpenCodeProbe(
                instanceId,
                { version },
                yield* request(client.providers),
                clock(),
              );
              const available = openCodeCapabilities(normalized.capabilities, version, platform);
              return decodeProviderProbeResult({
                ...normalized,
                commands: yield* Effect.promise(() => listedCommands(client)),
                capabilities: {
                  ...available,
                  sessionRollback: "unsupported",
                  backgroundCompaction: "unsupported",
                  sessionCompaction: {
                    ...available.sessionCompaction,
                    [THREAD_ROUTE.text]: "unavailable",
                  },
                  turnModes: {
                    [THREAD_ROUTE.text]: "unsupported",
                    plan: "unsupported",
                    [THREAD_ROUTE.folder]: "supported",
                    [THREAD_ROUTE.checkout]: "supported",
                    unsupportedReason: "host-confinement",
                  },
                },
              });
            }
            const projectRoot = resolve(process.cwd());
            // Probe the app-owned transport with an empty, private catalogue.
            // This is a non-generating declaration check: it does not send a
            // model prompt and its bridge is closed before the probe scope
            // returns. It runs wherever the launch can reach the bridge (macOS,
            // Linux, and Windows, whose launches have no Octant sandbox).
            const bridge = appToolBridgeReachesLaunchOn(platform)
              ? yield* Effect.acquireRelease(
                  Effect.tryPromise({
                    try: async () => {
                      const { createOpenCodeManagedToolsBridge } =
                        await import("./openCodeManagedTools");
                      return createOpenCodeManagedToolsBridge([], async () => ({
                        resultJson: '{"error":"probe-only"}',
                        isError: true,
                      }));
                    },
                    catch: () => fail("unavailable", "OpenCode MCP probe bridge is unavailable."),
                  }),
                  (ownedBridge) => Effect.promise(() => ownedBridge.close()),
                )
              : undefined;
            // Probe under the Chat/Plan jail, not the Code jail, wherever
            // Chat and Plan are admitted (macOS's single exec, Linux's
            // read-only capsule, Windows unconfined): it is what makes the
            // runtime serve a Git work tree in Chat and Plan, and attesting
            // under Code confinement would pass even without it. Elsewhere a
            // Chat or Plan launch is refused, so the probe attests the
            // jail turns do run in there: Work and Code at Ask first.
            const probesTurnJail = !openCodeFolderlessPlanAdmitted(platform);
            const runtime = yield* acquireRuntime(
              options,
              projectRoot,
              bridge === undefined ? [] : [bridge.port],
              probesTurnJail ? THREAD_ROUTE.checkout : THREAD_ROUTE.text,
              probesTurnJail ? "approval-gated" : "plan",
            );
            const client = clientFactory(runtime, projectRoot);
            const health = yield* request(client.health);
            const providers = yield* request(client.providers);
            const mcpAccepted =
              bridge === undefined
                ? false
                : yield* Effect.tryPromise({
                    try: async () => {
                      const name = `octant-probe-${crypto.randomUUID().replaceAll("-", "")}`;
                      try {
                        await client.addMcpServer({ name, url: bridge.url });
                        const attested = await awaitOpenCodeMcpAttestation(bridge);
                        await client.disconnectMcpServer(name);
                        return attested;
                      } catch {
                        return false;
                      }
                    },
                    catch: () => false,
                  }).pipe(Effect.orDie);
            const normalized = normalizeOpenCodeProbe(instanceId, health, providers, clock(), {
              accepted: mcpAccepted,
              exclusive: runtime.isolatedConfiguration === true,
              ...(platform === "win32" && runtime.privateConfiguration === true
                ? { privateConfiguration: true }
                : {}),
            });
            if (normalized.models.length > 0) {
              // A launch that reports no scratch directory cannot be attested.
              // Otherwise attest that the Chat/Plan jail serves a Git work
              // tree: a session create in the marker directory triggers git
              // project resolution, which the stand-in makes fail gracefully.
              // If a future OpenCode treats the failing git as fatal, this
              // fails closed and the runtime stays listing-only.
              const scratch = runtime.temporaryDirectory;
              const servesWorktree =
                scratch === undefined
                  ? false
                  : yield* Effect.acquireRelease(
                      Effect.try({
                        try: () => makeWorktreeMarker(scratch),
                        catch: () =>
                          fail("unavailable", "OpenCode probe workspace is unavailable."),
                      }),
                      (owned) => Effect.sync(() => rmSync(owned, { recursive: true, force: true })),
                    ).pipe(
                      Effect.flatMap((marker) => {
                        const markerClient = clientFactory(runtime, marker);
                        return request(() => markerClient.createSession({})).pipe(
                          // OpenCode keeps sessions in the data directory it
                          // shares with the person's own use, where its auth
                          // lives too. Remove the attestation session; a
                          // failed delete leaves one empty session behind and
                          // does not change what the create attested.
                          Effect.tap((session) =>
                            Effect.promise(() =>
                              markerClient.deleteSession(session.id).catch(() => undefined),
                            ),
                          ),
                          Effect.as(true),
                          Effect.orElseSucceed(() => false),
                        );
                      }),
                    );
              if (!servesWorktree) {
                return decodeProviderProbeResult({
                  ...normalized,
                  readiness: "incompatible",
                  reason: "runtime-incompatible",
                  message: GIT_WORKTREE_REFUSAL_MESSAGE,
                  capabilities: LISTING_ONLY_CAPABILITIES,
                });
              }
              const commands = yield* Effect.promise(() => listedCommands(client));
              return {
                ...normalized,
                ...(commands.length === 0 ? {} : { commands }),
                capabilities: openCodeCapabilities(
                  normalized.capabilities,
                  health.version,
                  platform,
                ),
              };
            }
            return normalized;
          }),
    acquire: ({
      instanceId,
      projectRoot,
      mode,
      extraFolders = [],
      attachmentsFolder,
      sandboxPolicy,
      permissionPersistence: threadPersistence,
    }) =>
      instanceId !== options.instanceId
        ? Effect.fail(fail("invalid-configuration", "Provider instance does not match driver."))
        : Effect.gen(function* () {
            const readOnlyFolders = attachmentsFolder === undefined ? [] : [attachmentsFolder];
            if (
              [projectRoot, ...extraFolders, ...readOnlyFolders].some(
                (root) => !isAbsolute(root) || resolve(root) !== root,
              )
            ) {
              return yield* Effect.fail(
                fail(
                  "invalid-configuration",
                  "Provider Project root must be an absolute normalized path.",
                ),
              );
            }
            return yield* makeConnection(
              { ...options, ...(sandboxPolicy === undefined ? {} : { sandboxPolicy }) },
              clientFactory,
              projectRoot,
              mode === THREAD_ROUTE.text ? [] : extraFolders,
              mode ?? THREAD_ROUTE.checkout,
              clock,
              makeCorrelation,
              retained,
              readOnlyFolders,
              threadPersistence !== undefined,
            );
          }),
  };
}

function acquireRuntime(
  options: OpenCodeDriverOptions,
  projectRoot: string,
  loopbackPorts: ReadonlyArray<number> = [],
  probeMode: ThreadRoute = THREAD_ROUTE.text,
  probePolicy: ProviderExecutionPolicy = "plan",
  lease?: string,
) {
  const permissions = sessionPermissionRules(
    probePolicy,
    probeMode,
    undefined,
    [],
    false,
    NO_OWN_PERMISSIONS,
    options.protectedPaths?.() ?? NO_PROTECTED_PATHS,
    [],
    options.platform ?? process.platform,
  );
  return options.runtimeRegistry.acquireRuntime(options.instanceId, {
    ...(lease === undefined ? {} : { lease }),
    idleMs: options.idleLeaseMs ?? 30_000,
    start: async () => {
      const scope = await Effect.runPromise(Scope.make());
      let receipt: Awaited<ReturnType<ProviderRuntimeRegistry["trackProcess"]>> | undefined;
      try {
        const serverExit = await Effect.runPromiseExit(
          options.process
            .start({
              binaryPath: options.binaryPath,
              cwd: projectRoot,
              mode: probeMode,
              executionPolicy: probePolicy,
              purpose: "probe",
              permissions,
              ...(loopbackPorts.length === 0 ? {} : { loopbackPorts }),
              onProcessStarted: async (process) => {
                receipt = await options.runtimeRegistry.trackProcess(options.instanceId, process);
                return receipt;
              },
            })
            .pipe(Effect.provideService(Scope.Scope, scope)),
        );
        if (Exit.isFailure(serverExit)) {
          const typedFailure = Option.getOrUndefined(Cause.findErrorOption(serverExit.cause));
          throw (
            typedFailure ??
            fail("provider-failed", "OpenCode process failed without a typed provider failure.")
          );
        }
        const server = serverExit.value;
        const monitor = monitorProcessExit(server.pid);
        return {
          value: server,
          pid: server.pid,
          ...(receipt === undefined ? {} : { receipt }),
          exited: monitor.exited,
          close: async () => {
            monitor.cancel();
            await Effect.runPromise(Scope.close(scope, Exit.void));
          },
        };
      } catch (error) {
        await Effect.runPromise(Scope.close(scope, Exit.void));
        throw error;
      }
    },
  });
}

function monitorProcessExit(pid: number): {
  readonly exited: Promise<void>;
  readonly cancel: () => void;
  readonly isExited: () => boolean;
  readonly setOnExit: (listener: (() => void) | undefined) => void;
} {
  let cancel = () => undefined;
  let hasExited = false;
  let cancelled = false;
  let onExit: (() => void) | undefined;
  const exited = new Promise<void>((resolveExit) => {
    const timer = setInterval(() => {
      try {
        process.kill(pid, 0);
      } catch {
        clearInterval(timer);
        if (!cancelled) {
          hasExited = true;
          onExit?.();
        }
        resolveExit();
      }
    }, 250);
    timer.unref();
    cancel = () => {
      cancelled = true;
      onExit = undefined;
      clearInterval(timer);
      resolveExit();
    };
  });
  return {
    exited,
    cancel,
    isExited: () => hasExited,
    setOnExit: (listener) => {
      onExit = listener;
    },
  };
}

function makeConnection(
  options: OpenCodeDriverOptions,
  clientFactory: NonNullable<OpenCodeDriverOptions["clientFactory"]>,
  projectRoot: string,
  extraFolders: ReadonlyArray<string>,
  mode: ThreadRoute,
  clock: () => string,
  makeCorrelation: () => string,
  retained: OpenCodeRetainedSessions,
  /** The thread's attachments folder, read at every level and written at none. */
  readOnlyFolders: ReadonlyArray<string> = [],
  /** The host answers on the thread's own setting, under which no approval saves a grant. */
  threadDecidesPersistence = false,
): Effect.Effect<ProviderConnection, never, Scope.Scope> {
  return Effect.gen(function* () {
    const platform = options.platform ?? process.platform;
    const windowsFolderlessDenyAll = mode === THREAD_ROUTE.text && platform === "win32";
    const events = yield* PubSub.unbounded<ProviderRuntimeEvent>();
    const sessionsBySource = new Map<string, SessionState>();
    /**
     * The person's own rules, and their tool servers where those are on,
     * read from their OpenCode configuration when a session starts, and a
     * trusted Project's own configuration where its code is on (never in
     * Plan), which OpenCode itself loads. Nothing loads unless the setup is
     * on for the session.
     */
    const ownSetupFor = (
      setup: ProviderNativeSetup | undefined,
      executionPolicy: ProviderExecutionPolicy,
    ): ResolvedOwnSetup | undefined => {
      if (!providerRunsAsItself(setup) || setup === undefined) return undefined;
      const own: OpenCodeOwnSetup =
        options.external === true
          ? { rules: [], mcp: {} }
          : (options.readOwnSetup ?? readOpenCodeOwnSetup)();
      // Plan starts only the servers the person marked, and only those the
      // person's configuration still names.
      const planServers = setup.toolServers
        ? []
        : planReadOnlyToolServers({
            executionPolicy,
            setup,
            marked: options.planMcpServers?.() ?? [],
          }).filter((name) => Object.hasOwn(own.mcp, name));
      return {
        rules: own.rules,
        ...(own.skillRules === undefined ? {} : { skillRules: own.skillRules }),
        ...(own.outsideFolderRules === undefined
          ? {}
          : { outsideFolderRules: own.outsideFolderRules }),
        mcp: setup.toolServers
          ? own.mcp
          : Object.fromEntries(
              Object.entries(own.mcp).filter(([name]) => planServers.includes(name)),
            ),
        toolServers: setup.toolServers,
        planServers,
        webTools: setup.webTools,
        projectConfig: setup.projectCode,
        ...(own.allowsToolServerByPolicy === true
          ? { allowsToolServerByPolicy: true as const }
          : {}),
      };
    };
    const childSessions = new OpenCodeChildSessions();
    /**
     * Subagent sessions the thread's level could not be set on, by the session
     * that owns each: stopped, and whatever they still ask is declined.
     */
    const unheldChildren = new Map<string, string>();
    const sourceBySession = new Map<ProviderSessionId, string>();
    const pendingBySource = new Map<string, OpenCodeEvent[]>();
    let subscriptionAbort = new AbortController();
    let subscriptionReady: Promise<void> | undefined;
    let streamFailure: ProviderFailure | undefined;
    let runtimeGeneration = 0;
    // What OpenCode remembers from an `always` answer lives in its own store
    // but is admitted here only for the native process that earned it: the
    // ledger belongs to the running process generation, travels with it across
    // warm reuse, and is retired the moment that process ends so no later
    // generation inherits a grant.
    let rememberedEdits = new RememberedOpenCodeEdits();
    let sessionSetupInFlight = false;
    let closing = false;
    let runtimeInvalidated = false;
    let explicitlyStopped = false;
    let client: OpenCodeClientPort | undefined;
    const rememberedSessionCommands = new Map<string, ProviderSlashCommand>();
    const rememberSessionCommands = (commands: ReadonlyArray<ProviderSlashCommand>) => {
      for (const command of commands) {
        const key = command.name.toLowerCase();
        rememberedSessionCommands.delete(key);
        rememberedSessionCommands.set(key, command);
        if (rememberedSessionCommands.size > 512) {
          const oldest = rememberedSessionCommands.keys().next();
          if (!oldest.done) rememberedSessionCommands.delete(oldest.value);
        }
      }
    };
    /**
     * A Work or Code session opens at its Project root, so when it loaded
     * Project config its list is kept scoped to that Project root rather than
     * overwriting the account-wide commands seen by other Projects or Chat.
     */
    const observeSessionCommands = (): Effect.Effect<void> => {
      const list = client?.commands;
      if (mode === THREAD_ROUTE.text || list === undefined) return Effect.void;
      return Effect.promise(() =>
        list().then(
          (commands) => {
            rememberSessionCommands(commands);
            if (runtimeProjectConfig) {
              options.runtimeRegistry.setObservedProjectCommands(
                options.instanceId,
                projectRoot,
                commands,
              );
            } else {
              options.runtimeRegistry.rememberObservedCommands(options.instanceId, commands);
            }
          },
          () => undefined,
        ),
      );
    };
    let runtimeScope: Scope.Closeable | undefined;
    let runtimeServer: OpenCodeServerConnection | undefined;
    let processMonitor:
      | {
          readonly exited: Promise<void>;
          readonly cancel: () => void;
          readonly isExited: () => boolean;
          readonly setOnExit: (listener: (() => void) | undefined) => void;
        }
      | undefined;
    let runtimeCompatibility: string | undefined;
    let runtimePolicy: ProviderExecutionPolicy | undefined;
    // Whether the running server was launched inside the Full access sandbox.
    let runtimeFullAccessSandbox = false;
    let runtimeStrict = true;
    let runtimeOwnSkills = false;
    let runtimeOwnSetupKey = ownSetupKey(undefined);
    let runtimeBlockedToolsKey = "[]";
    let runtimeVersion: string | undefined;
    let runtimeIsolated = false;
    // The running outside-Strict launch has no Octant sandbox (Windows, or
    // Work and Code elsewhere) and uses a verified release with Octant's
    // private configuration (no Project config loaded), admitting app-managed
    // tools without claiming OS confinement.
    let runtimePrivateConfig = false;
    // The running launch loads a trusted Project's own OpenCode configuration.
    let runtimeProjectConfig = false;
    // The running launch reads the person's own OpenCode configuration, so
    // Octant's tools are offered beside whatever it loaded, as in a trusted
    // Project.
    let runtimeOwnConfig = false;
    // The running launch is a Work or Code one outside Strict and outside
    // Plan with no Octant sandbox, whichever configuration it reads.
    let runtimeUnsandboxed = false;
    let runtimeLoopbackPorts: ReadonlyArray<number> = [];

    /**
     * Whether the running launch carries Octant's tools. Below Full access
     * they reach a runtime that proved nothing else can enter it, a trusted
     * Project's launch, and, outside Strict, a Work or Code launch with no
     * Octant sandbox: on the person's own configuration, or on the private
     * one, where the tools sit beside no more than they do on the person's.
     * That last case used to need a release proved exclusive, so a launch
     * that fell back to the private configuration (rules too long for the
     * inline document, or a tool-server policy of the person's) refused the
     * session the host had offered tools to.
     */
    const runtimeAdmitsAppTools = (
      executionPolicy: ProviderExecutionPolicy,
      strict: boolean,
    ): boolean =>
      options.external !== true &&
      (runtimeIsolated ||
        (!strict && (runtimePrivateConfig || runtimeUnsandboxed)) ||
        runtimeProjectConfig ||
        runtimeOwnConfig ||
        executionPolicy === "full-access");
    /**
     * Keeps a session's tool bridge unregistered when the launch does not
     * admit Octant's tools (a chosen sandbox on a release not proved
     * exclusive, say). The session starts and runs without them: the host
     * decides the offer from the provider's report and the thread's level,
     * which cannot see every launch, and a session it offered tools to used
     * to fail with "OpenCode app tools require a confined provider process".
     */
    const withholdUnadmittedTools = (state: SessionState, strict: boolean): void => {
      const lease = state.managedTools;
      if (lease === undefined || runtimeAdmitsAppTools(state.executionPolicy, strict)) return;
      lease.withheld = true;
      state.toolNames.clear();
    };

    const offer = (event: ProviderRuntimeEvent) => {
      Effect.runFork(PubSub.publish(events, event));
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
      if (!state.active) return;
      state.active = false;
      options.runtimeRegistry.setActiveSessionCount(
        options.instanceId,
        Math.max(0, options.runtimeRegistry.activeSessionCount(options.instanceId) - 1),
      );
    };
    const managedToolReleases = new Map<SessionState, Promise<void>>();
    const releaseManagedTools = async (state: SessionState): Promise<void> => {
      const inFlight = managedToolReleases.get(state);
      if (inFlight !== undefined) return inFlight;
      const lease = state.managedTools;
      if (lease === undefined) return;
      state.managedTools = undefined;
      lease.owner.dispatch = undefined;
      const release = (async () => {
        await lease.bridge.close();
        await client?.disconnectMcpServer(lease.serverName).catch(() => undefined);
      })();
      managedToolReleases.set(state, release);
      try {
        await release;
      } finally {
        if (managedToolReleases.get(state) === release) managedToolReleases.delete(state);
      }
    };
    const cancelPendingTools = (state: SessionState): void => {
      for (const pending of state.pendingToolAnswers.values()) {
        pending.controller.abort();
        pending.resolve({ resultJson: '{"error":"tool-interrupted"}', isError: true });
      }
      state.pendingToolAnswers.clear();
    };
    const retireState = (
      state: SessionState,
      retireOptions?: { readonly keepManagedTools?: boolean },
    ): void => {
      state.terminal = true;
      // A compaction the run did not finish may have replaced the history.
      state.compaction?.settle(
        state.compaction.outcome ?? {
          kind: "failed",
          message: "OpenCode stopped before the compaction finished.",
          sessionMayHaveChanged: true,
        },
      );
      if (state.sourceId !== undefined) {
        childSessions.forget(state.sourceId);
        for (const [child, root] of unheldChildren) {
          if (root === state.sourceId) unheldChildren.delete(child);
        }
      }
      state.requestSources.clear();
      cancelPendingTools(state);
      state.approvals.clear();
      state.pendingEditGrants.clear();
      state.questions.clear();
      state.questionAnswers.clear();
      deactivate(state);
      if (retireOptions?.keepManagedTools === true) {
        if (state.managedTools !== undefined) state.managedTools.owner.dispatch = undefined;
      } else {
        void releaseManagedTools(state).catch(() => undefined);
      }
    };
    const enforcementFor = (state: SessionState, replySource?: string) => ({
      mode,
      platform,
      projectRoot,
      extraFolders,
      readOnlyFolders,
      remembersInOpenCode:
        !threadDecidesPersistence &&
        opencodeRemembersApproval(state, options.permissionPersistence?.() ?? "current-session"),
      reply: (requestId: string, reply: "once" | "reject") => {
        const active = client;
        const source = replySource ?? state.sourceId;
        if (active === undefined || source === undefined) {
          if (state.terminal) return;
          offer(
            unmappedFailure(
              state,
              options.instanceId,
              clock,
              "OpenCode 2 permission reply failed.",
            ),
          );
          retireState(state);
          return;
        }
        void active.replyPermission(source, requestId, reply).catch(() => {
          if (state.terminal) return;
          offer(
            unmappedFailure(
              state,
              options.instanceId,
              clock,
              "OpenCode 2 permission reply failed.",
            ),
          );
          retireState(state);
        });
      },
      cancelForm: (formId: string) => {
        const cancel = client?.cancelForm;
        const source = replySource ?? state.sourceId;
        // A form nobody answers or cancels would hold the turn forever,
        // so a cancel that did not go through still ends it.
        const failed = () => {
          if (state.terminal) return;
          offer(
            unmappedFailure(
              state,
              options.instanceId,
              clock,
              "OpenCode 2 asked through a form Octant cannot show, and the form could not be declined.",
            ),
          );
          retireState(state);
        };
        if (cancel === undefined || source === undefined) {
          failed();
          return;
        }
        void cancel(source, formId, UNSHOWN_FORM_MESSAGE).catch(failed);
      },
      refuseQuestion: (formId: string, count: number) => {
        const active = client;
        const source = replySource ?? state.sourceId;
        const failed = () => {
          if (state.terminal) return;
          offer(
            unmappedFailure(state, options.instanceId, clock, "OpenCode 2 question reply failed."),
          );
          retireState(state);
        };
        if (active === undefined || source === undefined) {
          failed();
          return;
        }
        void active
          .replyQuestion(
            source,
            formId,
            Array.from({ length: count }, () => SECRET_QUESTION_REFUSAL),
          )
          .catch(failed);
      },
    });
    /** The thread's level as the rules a session of it carries. */
    const levelRulesFor = (state: SessionState): PermissionV2Ruleset =>
      sessionPermissionRules(
        state.executionPolicy,
        mode,
        state.managedTools?.serverName,
        extraFolders,
        state.nativeSetup?.skills === true,
        state.own,
        state.protectedPaths,
        readOnlyFolders,
        platform,
        state.strict,
      );
    /**
     * Holds a subagent session OpenCode just created to the thread's level,
     * as its owning session is held (`holdSessionToLevel`): on a launch that
     * reads the person's own configuration, a rule they wrote for the
     * subagent's agent would otherwise decide before the level does. Read from
     * the opencode v2.4.1 binary (`Session.create`), a child created without
     * rules of its own takes its parent's, so it is already held when this
     * runs; setting them again keeps that true on a release that stops
     * copying them. At Full access the level allows everything and nothing is
     * set. A child whose rules cannot be set is stopped, and whatever it
     * still asks is declined: left running, a rule of the person's could let
     * it edit or run a command the thread's level asks about.
     */
    const holdChildToLevel = (state: SessionState, childSource: string): void => {
      if (!runtimeOwnConfig || state.executionPolicy === "full-access") return;
      const root = state.sourceId;
      const active = client;
      if (root === undefined || active === undefined) return;
      const unheld = () => {
        if (state.terminal || unheldChildren.has(childSource)) return;
        unheldChildren.set(childSource, root);
        void active.abort(childSource).catch(() => undefined);
        offer({
          kind: "child-agent-activity",
          instanceId: options.instanceId,
          sessionId: state.sessionId,
          sequence: state.nextSequence++,
          correlationId: state.correlationId,
          occurredAt: clock() as UtcTimestamp,
          childAgentId: childSource,
          status: "failed",
          summary: UNHELD_SUBAGENT_SUMMARY,
        });
      };
      const setPermissions = active.setSessionPermissions;
      if (setPermissions === undefined) {
        unheld();
        return;
      }
      void setPermissions(childSource, levelRulesFor(state)).catch(unheld);
    };
    /** Declines what a subagent session that could not be held to the level asks. */
    const declineUnheldChild = (
      state: SessionState,
      childSource: string,
      asked: OpenCodeEvent,
    ): void => {
      const type = String(asked.type);
      const enforcement = enforcementFor(state, childSource);
      if (type === "permission.v2.asked") {
        const requestId = textProperty(asked.properties, "id");
        if (requestId !== "") enforcement?.reply(requestId, "reject");
      } else if (type === "form.created") {
        const formId = textProperty(Reflect.get(asked.properties, "form"), "id");
        if (formId !== "") enforcement?.cancelForm(formId);
      }
    };
    /**
     * An event of a session OpenCode delegated to. Its activity is reported as
     * a child run of the owning session; its permission and question requests
     * are handled as that session's own, so the person answers them through the
     * same path and the same level decides them; a web read marks the thread.
     */
    const handleChildRoute = (
      child: Extract<ReturnType<OpenCodeChildSessions["route"]>, { kind: "child" }>,
    ): void => {
      const state = sessionsBySource.get(child.rootSource);
      if (state === undefined || state.terminal) return;
      if (child.activity !== undefined) {
        offer({
          kind: "child-agent-activity",
          instanceId: options.instanceId,
          sessionId: state.sessionId,
          sequence: state.nextSequence++,
          correlationId: state.correlationId,
          occurredAt: clock() as UtcTimestamp,
          ...child.activity,
        });
      }
      if (child.created === true) holdChildToLevel(state, child.childSource);
      const forwarded = child.forward;
      if (forwarded === undefined) return;
      if (unheldChildren.has(child.childSource)) {
        declineUnheldChild(state, child.childSource, forwarded);
        return;
      }
      if (String(forwarded.type) === "session.next.tool.called") {
        const reads = mapOpenCodeEvent(
          {
            instanceId: options.instanceId,
            sessionId: state.sessionId,
            sequenceStart: state.nextSequence,
            correlationId: state.correlationId,
            occurredAt: clock() as UtcTimestamp,
          },
          forwarded,
        ).filter((event) => event.kind === "outside-content-read");
        for (const read of reads) {
          offer({ ...read, sequence: state.nextSequence++ });
        }
        return;
      }
      const forwardedType = String(forwarded.type);
      // A form carries its id inside the form; the answer goes back to the
      // child's session.
      const requestId =
        forwardedType === "form.created"
          ? (openCodeQuestionForm(forwarded.properties)?.properties.id ?? "")
          : textProperty(forwarded.properties, "id");
      if (
        requestId !== "" &&
        (forwardedType.endsWith(".asked") || forwardedType === "form.created") &&
        state.requestSources.size < 256
      ) {
        state.requestSources.set(requestId, child.childSource);
      }
      mapAndOffer(
        state,
        forwarded,
        options.instanceId,
        clock,
        offer,
        retireState,
        enforcementFor(state, child.childSource),
      );
    };
    /**
     * The OpenCode process went away under a running turn without anyone
     * asking it to stop: it died, or the host is shutting it down. What the
     * turn did up to that point is unknown, so it is held for a person to
     * check, never reported as a Stop and never sent again on its own.
     */
    const holdForRecovery = (state: SessionState) => {
      if (state.terminal) return;
      retireState(state);
      offer({
        kind: "waiting",
        instanceId: options.instanceId,
        sessionId: state.sessionId,
        sequence: state.nextSequence++,
        correlationId: state.correlationId,
        occurredAt: clock() as UtcTimestamp,
        message: OPENCODE_PROCESS_LOST_MESSAGE,
      });
    };
    const postureKeyFor = (input: {
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly fullAccessSandbox: boolean;
      readonly strict: boolean;
      readonly ownSkills: boolean;
      readonly ownSetup: ResolvedOwnSetup | undefined;
      readonly blockedTools: ReadonlyArray<string> | undefined;
      readonly ownChannels: ProviderOwnChannels | undefined;
      readonly tools: ReadonlyArray<ProviderToolDefinition>;
      readonly backgroundCompaction: boolean | undefined;
    }): string => {
      const protectedForLaunch = openCodeProtectedPathsFor(
        options.protectedPaths?.() ?? NO_PROTECTED_PATHS,
        input.strict,
      );
      return openCodeRetainedPostureKey({
        binaryPath: options.binaryPath,
        projectRoot,
        extraFolders,
        readOnlyFolders,
        mode,
        executionPolicy: input.executionPolicy,
        fullAccessSandbox: input.fullAccessSandbox,
        sandboxPolicy: options.sandboxPolicy,
        strict: input.strict,
        ownSkills: input.ownSkills,
        ownSetupKey: ownSetupKey(input.ownSetup),
        blockedTools: input.blockedTools ?? [],
        ownChannelsKey: JSON.stringify(
          input.ownChannels === undefined
            ? null
            : launchOwnChannels(input.strict, input.ownChannels),
        ),
        protectedPaths: [
          ...protectedForLaunch.belowFullAccess,
          "---",
          ...protectedForLaunch.atFullAccess,
        ],
        platform,
        threadDecidesPersistence,
        toolsCatalogKey: JSON.stringify(input.tools),
        backgroundCompaction: input.backgroundCompaction === true,
      });
    };
    const closeParkedRuntime = async (parked: RetainedOpenCodeRuntime): Promise<void> => {
      parked.setOnExit(undefined);
      parked.rememberedEdits.retire();
      if (parked.managedTools !== undefined) {
        parked.managedTools.owner.dispatch = undefined;
        await parked.managedTools.bridge.close().catch(() => undefined);
        await parked.client
          .disconnectMcpServer(parked.managedTools.serverName)
          .catch(() => undefined);
      }
      parked.monitor.cancel();
      await Effect.runPromise(Scope.close(parked.scope, Exit.void)).catch(() => undefined);
    };
    const evictParkedSession = (nativeSessionId: string): void => {
      void options.runtimeRegistry
        .takeNativeSessionRuntime(
          options.instanceId,
          openCodeRetainedRuntimeKey(nativeSessionId),
          "",
        )
        .catch(() => undefined);
    };
    const attachExitHandler = (generation: number) => {
      processMonitor?.setOnExit(() => {
        if (closing || generation !== runtimeGeneration) return;
        rememberedEdits.retire();
        streamFailure = fail("provider-failed", "Provider runtime exited unexpectedly.");
        subscriptionAbort.abort();
        for (const state of sessionsBySource.values()) {
          holdForRecovery(state);
        }
      });
    };
    const adoptParkedRuntime = (parked: RetainedOpenCodeRuntime): void => {
      runtimeGeneration += 1;
      const generation = runtimeGeneration;
      runtimeScope = parked.scope;
      runtimeServer = parked.server;
      processMonitor = {
        exited: parked.monitor.exited,
        cancel: parked.monitor.cancel,
        isExited: parked.isExited,
        setOnExit: parked.setOnExit,
      };
      client = parked.client;
      rememberedEdits = parked.rememberedEdits;
      runtimePolicy = parked.executionPolicy;
      runtimeFullAccessSandbox = parked.fullAccessSandbox;
      runtimeStrict = parked.strict;
      runtimeOwnSkills = parked.ownSkills;
      runtimeOwnSetupKey = parked.ownSetupKey;
      runtimeBlockedToolsKey = parked.blockedToolsKey;
      runtimeVersion = parked.version;
      runtimeIsolated = parked.isolated;
      runtimePrivateConfig = parked.privateConfig;
      runtimeProjectConfig = parked.projectConfig;
      runtimeOwnConfig = parked.ownConfig;
      runtimeUnsandboxed = parked.unsandboxed;
      runtimeLoopbackPorts = parked.loopbackPorts;
      runtimeCompatibility = parked.compatibility;
      subscriptionReady = undefined;
      attachExitHandler(generation);
    };
    const samePorts = (left: ReadonlyArray<number>, right: ReadonlyArray<number>): boolean =>
      left.length === right.length && left.every((port, index) => port === right[index]);
    const closeRuntime = async (): Promise<void> => {
      // A deliberate close is not a runtime failure. Fence off the cancelled
      // monitor and event stream before releasing the process.
      runtimeGeneration += 1;
      rememberedEdits.retire();
      const outgoingSubscription = subscriptionAbort;
      subscriptionAbort = new AbortController();
      outgoingSubscription.abort();
      processMonitor?.cancel();
      if (runtimeScope !== undefined) {
        await Effect.runPromise(Scope.close(runtimeScope, Exit.void));
      }
      runtimeScope = undefined;
      runtimeServer = undefined;
      processMonitor = undefined;
      runtimeCompatibility = undefined;
      client = undefined;
      runtimePolicy = undefined;
      runtimeOwnSkills = false;
      runtimeFullAccessSandbox = false;
      runtimeStrict = true;
      runtimeOwnSetupKey = ownSetupKey(undefined);
      runtimeBlockedToolsKey = "[]";
      runtimeVersion = undefined;
      runtimeIsolated = false;
      runtimePrivateConfig = false;
      runtimeProjectConfig = false;
      runtimeOwnConfig = false;
      runtimeUnsandboxed = false;
      runtimeLoopbackPorts = [];
      subscriptionReady = undefined;
    };
    const ensureRuntime = (
      executionPolicy: ProviderExecutionPolicy,
      fullAccessSandbox: boolean,
      strict: boolean,
      loopbackPorts: ReadonlyArray<number>,
      managedToolServerName: string | undefined,
      ownSkills: boolean,
      ownSetup: ResolvedOwnSetup | undefined,
      blockedTools: ReadonlyArray<string> | undefined,
      ownChannels: ProviderOwnChannels | undefined,
      compatibility: string,
      backgroundCompaction: boolean | undefined,
    ): Effect.Effect<OpenCodeClientPort, ProviderFailure> =>
      Effect.tryPromise({
        try: async () => {
          if (client !== undefined && runtimePolicy !== undefined) {
            // The person's own skills ride on the process's environment and
            // private configuration, which cannot change once it runs.
            if (
              runtimePolicy !== executionPolicy ||
              runtimeFullAccessSandbox !== fullAccessSandbox ||
              // Strict is fixed when the process starts: its wall and its
              // permission rules both refuse the protected files under it.
              runtimeStrict !== strict ||
              runtimeOwnSkills !== ownSkills ||
              runtimeOwnSetupKey !== ownSetupKey(ownSetup) ||
              // The person's blocked tools are in the process's private
              // configuration, which a running process never rereads.
              runtimeBlockedToolsKey !== JSON.stringify(blockedTools ?? [])
            ) {
              throw fail(
                "unauthorized",
                "OpenCode process authority cannot be widened on an active connection.",
              );
            }
            if (!samePorts(runtimeLoopbackPorts, loopbackPorts)) {
              throw fail(
                "unauthorized",
                "OpenCode process tool bridges cannot change on an active connection.",
              );
            }
            return client;
          }
          const scope = await Effect.runPromise(Scope.make());
          try {
            const startedExit = await Effect.runPromiseExit(
              options.process
                .start({
                  ...(options.sandboxPolicy === undefined
                    ? {}
                    : { sandboxPolicy: options.sandboxPolicy }),
                  binaryPath: options.binaryPath,
                  cwd: projectRoot,
                  ...(extraFolders.length === 0 ? {} : { extraFolders }),
                  mode,
                  executionPolicy,
                  ...(fullAccessSandbox ? { fullAccessSandbox: true } : {}),
                  ...(strict ? {} : { strict: false }),
                  // A running process keeps the self-update guard and the
                  // let-through variables it started with; a changed switch
                  // or list reaches the next process. Under Strict only the
                  // let-through list is read.
                  ...(ownChannels === undefined
                    ? {}
                    : { ownChannels: launchOwnChannels(strict, ownChannels) }),
                  ...(!windowsFolderlessDenyAll && ownSkills ? { ownSkills: true as const } : {}),
                  ...(windowsFolderlessDenyAll ||
                  ownSetup === undefined ||
                  (!ownSetup.toolServers && ownSetup.planServers.length === 0)
                    ? {}
                    : { ownToolServers: ownSetup.mcp }),
                  // With the person's tool servers off, the launch still
                  // reads their own configuration where a policy can hold
                  // those servers off; a policy of theirs that allows one
                  // outranks it, and that launch keeps the private
                  // configuration, which names no server of theirs.
                  ...(!windowsFolderlessDenyAll &&
                  ownSetup !== undefined &&
                  !ownSetup.toolServers &&
                  ownSetup.planServers.length === 0 &&
                  ownSetup.allowsToolServerByPolicy !== true
                    ? { ownToolServersOff: true as const }
                    : {}),
                  ...(!windowsFolderlessDenyAll && ownSetup?.projectConfig === true
                    ? { projectConfig: true as const }
                    : {}),
                  ...(!windowsFolderlessDenyAll && ownSetup !== undefined
                    ? { runsAsItself: true as const }
                    : {}),
                  permissions: sessionPermissionRules(
                    executionPolicy,
                    mode,
                    managedToolServerName,
                    extraFolders,
                    ownSkills,
                    ownPermissions(ownSetup, blockedTools, strict),
                    openCodeProtectedPathsFor(
                      options.protectedPaths?.() ?? NO_PROTECTED_PATHS,
                      strict,
                    ),
                    readOnlyFolders,
                    platform,
                    strict,
                  ),
                  ...(readOnlyFolders.length === 0 ? {} : { readOnlyFolders }),
                  ...(loopbackPorts.length === 0 ? {} : { loopbackPorts }),
                  // Only a server Octant starts takes the switch; an external
                  // one compacts as its owner configured it.
                  ...(options.external === true
                    ? {}
                    : { backgroundCompaction: backgroundCompaction === true }),
                  onProcessStarted: (process) =>
                    options.runtimeRegistry.trackProcess(options.instanceId, process),
                })
                .pipe(Effect.provideService(Scope.Scope, scope)),
            );
            if (Exit.isFailure(startedExit)) {
              throw Option.getOrElse(Cause.findErrorOption(startedExit.cause), () =>
                fail("provider-failed", "OpenCode process failed without a typed failure."),
              );
            }
            const started = startedExit.value;
            const monitor = options.external === true ? undefined : monitorProcessExit(started.pid);
            const nextClient = clientFactory(started, projectRoot);
            const generation = runtimeGeneration;
            runtimeScope = scope;
            runtimeServer = started;
            processMonitor = monitor;
            runtimeCompatibility = compatibility;
            runtimePolicy = executionPolicy;
            runtimeFullAccessSandbox = fullAccessSandbox;
            runtimeStrict = strict;
            runtimeOwnSkills = ownSkills;
            runtimeOwnSetupKey = ownSetupKey(ownSetup);
            runtimeBlockedToolsKey = JSON.stringify(blockedTools ?? []);
            runtimeVersion = started.version;
            runtimeIsolated = started.isolatedConfiguration === true;
            runtimePrivateConfig = started.privateConfiguration === true;
            runtimeProjectConfig = ownSetup?.projectConfig === true;
            runtimeOwnConfig = started.ownConfiguration === true;
            runtimeUnsandboxed = started.unsandboxed === true;
            runtimeLoopbackPorts = loopbackPorts;
            client = nextClient;
            attachExitHandler(generation);
            return nextClient;
          } catch (error) {
            await Effect.runPromise(Scope.close(scope, Exit.void));
            throw error;
          }
        },
        catch: (error) => {
          if (
            typeof error === "object" &&
            error !== null &&
            "category" in error &&
            "message" in error
          ) {
            try {
              return decodeProviderFailure(error);
            } catch {
              return fail("protocol", "OpenCode returned an invalid process failure.");
            }
          }
          return providerFailure(error);
        },
      });
    const removeInvalidation = options.runtimeRegistry.onRuntimeInvalidated(
      options.instanceId,
      () => {
        runtimeInvalidated = true;
        rememberedEdits.retire();
        for (const state of sessionsBySource.values()) {
          holdForRecovery(state);
        }
      },
    );
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        closing = true;
        const entries = [...sessionsBySource.entries()];
        const single = entries.length === 1 ? entries[0] : undefined;
        const retainedScope = runtimeScope;
        const retainedServer = runtimeServer;
        const retainedMonitor = processMonitor;
        const retainedClient = client;
        const retainedPolicy = runtimePolicy;
        const retainedCompatibility = runtimeCompatibility;
        if (
          single !== undefined &&
          retainedScope !== undefined &&
          retainedServer !== undefined &&
          retainedMonitor !== undefined &&
          retainedClient !== undefined &&
          retainedPolicy !== undefined &&
          retainedCompatibility !== undefined &&
          !retainedMonitor.isExited() &&
          !runtimeInvalidated &&
          !explicitlyStopped &&
          streamFailure === undefined &&
          single[1].sourceId === single[0] &&
          single[1].completedCleanly === true &&
          !retained.refusesResume(single[0]) &&
          single[1].approvals.size === 0 &&
          single[1].questions.size === 0 &&
          single[1].pendingToolAnswers.size === 0 &&
          single[1].compaction === undefined
        ) {
          const [sourceId, state] = single;
          const retainedRememberedEdits = rememberedEdits;
          const retainedManagedTools = state.managedTools;
          if (retainedManagedTools !== undefined) {
            retainedManagedTools.owner.dispatch = undefined;
            state.managedTools = undefined;
          }
          retireState(state, { keepManagedTools: true });
          runtimeGeneration += 1;
          subscriptionAbort.abort();
          runtimeScope = undefined;
          runtimeServer = undefined;
          processMonitor = undefined;
          runtimeCompatibility = undefined;
          client = undefined;
          runtimePolicy = undefined;
          const parked: RetainedOpenCodeRuntime = {
            scope: retainedScope,
            server: retainedServer,
            monitor: { exited: retainedMonitor.exited, cancel: retainedMonitor.cancel },
            client: retainedClient,
            rememberedEdits: retainedRememberedEdits,
            managedTools: retainedManagedTools,
            version: runtimeVersion,
            isolated: runtimeIsolated,
            privateConfig: runtimePrivateConfig,
            projectConfig: runtimeProjectConfig,
            ownConfig: runtimeOwnConfig,
            unsandboxed: runtimeUnsandboxed,
            loopbackPorts: runtimeLoopbackPorts,
            executionPolicy: retainedPolicy,
            fullAccessSandbox: runtimeFullAccessSandbox,
            strict: runtimeStrict,
            ownSkills: runtimeOwnSkills,
            ownSetupKey: runtimeOwnSetupKey,
            blockedToolsKey: runtimeBlockedToolsKey,
            compatibility: retainedCompatibility,
            isExited: retainedMonitor.isExited,
            setOnExit: retainedMonitor.setOnExit,
          };
          let parkedClosed = false;
          const closeParked = async (): Promise<void> => {
            if (parkedClosed) return;
            parkedClosed = true;
            await closeParkedRuntime(parked);
          };
          const retainKey = openCodeRetainedRuntimeKey(sourceId);
          retainedMonitor.setOnExit(() => {
            void options.runtimeRegistry
              .takeNativeSessionRuntime(options.instanceId, retainKey, "")
              .catch(() => undefined);
            void closeParked().catch(() => undefined);
          });
          await options.runtimeRegistry.retainNativeSessionRuntime(options.instanceId, retainKey, {
            value: parked,
            compatibility: retainedCompatibility,
            close: closeParked,
          });
          removeInvalidation();
          await Effect.runPromise(PubSub.shutdown(events));
          return;
        }
        for (const state of sessionsBySource.values()) {
          retireState(state);
        }
        subscriptionAbort.abort();
        for (const state of sessionsBySource.values()) {
          await releaseManagedTools(state);
        }
        await closeRuntime();
        removeInvalidation();
        await Effect.runPromise(PubSub.shutdown(events));
      }),
    );

    const failStream = (generation: number) => {
      if (closing || generation !== runtimeGeneration || streamFailure !== undefined) return;
      rememberedEdits.retire();
      streamFailure = fail("protocol", "Provider event stream ended unexpectedly.");
      for (const state of sessionsBySource.values()) {
        if (state.terminal) continue;
        retireState(state);
        offer({
          kind: "failed",
          instanceId: options.instanceId,
          sessionId: state.sessionId,
          sequence: state.nextSequence++,
          correlationId: state.correlationId,
          occurredAt: clock() as UtcTimestamp,
          failure: streamFailure,
        });
      }
    };

    /**
     * Reads the events of a compaction Octant asked for. OpenCode reports how
     * it went (`ended` or `failed`) and then ends the run it queued it on, so
     * the request settles with the run: the trailing idle must not reach the
     * turn mapper as a completed turn. Only a failure OpenCode names as
     * "nothing to compact" attests the history was left alone; a run that
     * stops without a report may have landed after the replacement.
     */
    const readCompactionEvent = (state: SessionState, event: OpenCodeEvent): boolean => {
      const pending = state.compaction;
      if (pending === undefined) return false;
      const type = String(event.type);
      const properties: unknown = Reflect.get(event, "properties");
      const settleRun = () => {
        pending.settle(
          pending.outcome ?? {
            kind: "failed",
            message: "OpenCode stopped before the compaction finished.",
            sessionMayHaveChanged: true,
          },
        );
      };
      switch (type) {
        case "session.next.compaction.ended":
          pending.outcome = { kind: "compacted" };
          offer({
            kind: "context-compacted",
            trigger: "requested",
            instanceId: options.instanceId,
            sessionId: state.sessionId,
            sequence: state.nextSequence++,
            correlationId: state.correlationId,
            occurredAt: clock() as UtcTimestamp,
          });
          return true;
        case "session.compaction.failed": {
          const error: unknown =
            typeof properties === "object" && properties !== null
              ? Reflect.get(properties, "error")
              : undefined;
          const kind =
            typeof error === "object" && error !== null ? Reflect.get(error, "type") : undefined;
          pending.outcome =
            kind === "compaction.unavailable"
              ? { kind: "refused", reason: "nothing-to-compact" }
              : {
                  kind: "failed",
                  message: "OpenCode could not compact the session.",
                  sessionMayHaveChanged: kind === "compaction.interrupted",
                };
          return true;
        }
        case "session.idle":
        case "session.next.step.failed":
        case "session.error":
        case "session.execution.interrupted":
          settleRun();
          return true;
        default:
          return false;
      }
    };

    const ensureSubscription = (runtimeClient: OpenCodeClientPort) =>
      request(async () => {
        if (streamFailure !== undefined) throw streamFailure;
        if (subscriptionReady === undefined) {
          const generation = runtimeGeneration;
          const subscriptionSignal = subscriptionAbort.signal;
          subscriptionReady = runtimeClient.subscribe(subscriptionSignal).then((events) => {
            void (async () => {
              try {
                for await (const event of events) {
                  if (closing || generation !== runtimeGeneration || subscriptionSignal.aborted)
                    break;
                  // A session OpenCode deleted is gone for good: drop its
                  // remembered catalogue and any tombstone before the event
                  // can be queued for a session state or routed to a child.
                  if (event.type === "session.deleted") {
                    const removed = removedSessionId(event);
                    if (removed !== undefined) {
                      retained.sessionRemoved(removed);
                      evictParkedSession(removed);
                    }
                  }
                  const sourceId = sourceSessionId(event);
                  if (sourceId === undefined) continue;
                  const child = childSessions.route(event, sourceId, (source) =>
                    sessionsBySource.has(source),
                  );
                  if (child.kind === "child") {
                    handleChildRoute(child);
                    continue;
                  }
                  const state = sessionsBySource.get(sourceId);
                  if (state === undefined) {
                    const pending = pendingBySource.get(sourceId) ?? [];
                    if (
                      pending.length < 64 &&
                      (pendingBySource.has(sourceId) || pendingBySource.size < 64)
                    ) {
                      pending.push(event);
                      pendingBySource.set(sourceId, pending);
                    }
                  } else if (!readCompactionEvent(state, event)) {
                    mapAndOffer(
                      state,
                      event,
                      options.instanceId,
                      clock,
                      offer,
                      retireState,
                      enforcementFor(state),
                    );
                  }
                }
              } finally {
                failStream(generation);
              }
            })().catch(() => undefined);
          });
        }
        await subscriptionReady;
      });

    const stateFor = (
      sessionId: ProviderSessionId,
    ): Effect.Effect<[string, SessionState], ProviderFailure> => {
      const source = sourceBySession.get(sessionId);
      const state = source === undefined ? undefined : sessionsBySource.get(source);
      return source === undefined || state === undefined || state.sessionId !== sessionId
        ? Effect.fail(fail("protocol", "Provider session is not active."))
        : Effect.succeed([source, state]);
    };
    const usableStateFor = (
      sessionId: ProviderSessionId,
    ): Effect.Effect<[string, SessionState], ProviderFailure> =>
      streamFailure === undefined ? stateFor(sessionId) : Effect.fail(streamFailure);

    const requestManagedTool = async (
      state: SessionState,
      name: string,
      inputJson: string,
      signal: AbortSignal,
      context?: ManagedToolCallContext,
    ): Promise<ManagedToolAnswer> => {
      const callerSession = managedToolCallerSession(context);
      if (
        !state.toolNames.has(name) ||
        state.terminal ||
        state.sourceId === undefined ||
        (callerSession !== undefined && callerSession !== state.sourceId)
      ) {
        return { resultJson: '{"error":"tool-unavailable"}', isError: true };
      }
      if (signal.aborted) return { resultJson: '{"error":"tool-interrupted"}', isError: true };
      const requestId = `opencode-tool-${crypto.randomUUID()}`;
      return new Promise((resolve) => {
        const controller = new AbortController();
        const finish = (answer: ManagedToolAnswer) => {
          signal.removeEventListener("abort", cancel);
          resolve(answer);
        };
        const cancel = () => {
          if (!state.pendingToolAnswers.delete(requestId)) return;
          controller.abort();
          finish({ resultJson: '{"error":"tool-interrupted"}', isError: true });
        };
        state.pendingToolAnswers.set(requestId, { controller, resolve: finish });
        signal.addEventListener("abort", cancel, { once: true });
        offer({
          kind: "tool-request",
          instanceId: options.instanceId,
          sessionId: state.sessionId,
          sequence: state.nextSequence++,
          correlationId: state.correlationId,
          occurredAt: clock() as UtcTimestamp,
          requestId,
          toolName: name,
          inputJson,
        });
      });
    };

    const prepareManagedTools = (
      state: SessionState,
      definitions: ReadonlyArray<ProviderToolDefinition>,
    ) =>
      definitions.length === 0
        ? Effect.void
        : Effect.tryPromise({
            try: async (startupSignal) => {
              const catalogNames = definitions.map((definition) =>
                definition.name.replace(/[^a-zA-Z0-9_-]/g, "_"),
              );
              if (new Set(catalogNames).size !== definitions.length) {
                throw fail(
                  "invalid-configuration",
                  "App tool names collide in the provider catalogue.",
                );
              }
              const catalogKey = JSON.stringify(definitions);
              if (
                state.managedTools !== undefined &&
                state.managedTools.catalogKey !== catalogKey
              ) {
                throw fail(
                  "invalid-configuration",
                  "OpenCode cannot change app-managed tools while its session is active.",
                );
              }
              if (state.managedTools === undefined) {
                const serverName = `octant-${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
                const owner: { dispatch: ManagedToolDispatcher | undefined } = {
                  dispatch: (name, inputJson, signal, context) =>
                    requestManagedTool(state, name, inputJson, signal, context),
                };
                const { createOpenCodeManagedToolsBridge } = await import("./openCodeManagedTools");
                if (startupSignal.aborted) return;
                const bridge = await createOpenCodeManagedToolsBridge(
                  definitions,
                  (name, inputJson, signal, context) =>
                    owner.dispatch === undefined
                      ? Promise.resolve({
                          resultJson: '{"error":"tool-unavailable"}',
                          isError: true,
                        })
                      : owner.dispatch(name, inputJson, signal, context),
                );
                // Interruption can release the session while a listener is starting.
                if (startupSignal.aborted) {
                  owner.dispatch = undefined;
                  await bridge.close();
                  return;
                }
                state.managedTools = { bridge, serverName, catalogKey, owner, withheld: false };
                state.toolNames.clear();
                for (const definition of definitions) state.toolNames.add(definition.name);
              }
            },
            catch: (error) =>
              error && typeof error === "object" && "category" in error
                ? (error as ProviderFailure)
                : fail("unsupported", "OpenCode could not register app-managed tools."),
          });

    /**
     * On a launch that reads the person's own configuration, a rule they
     * wrote for one agent comes after the rules Octant configured, and would
     * decide before the level does. A session's own rules come after every
     * agent rule, so the level is set there as well; a session whose rules
     * could not be set does not start.
     */
    const holdSessionToLevel = (
      runtimeClient: OpenCodeClientPort,
      state: SessionState,
      providerSessionId: string,
    ): Effect.Effect<void, ProviderFailure> => {
      if (!runtimeOwnConfig) return Effect.void;
      const setPermissions = runtimeClient.setSessionPermissions;
      if (setPermissions === undefined) {
        return Effect.fail(
          fail("unsupported", "OpenCode cannot hold this session to the thread's level."),
        );
      }
      return request(() => setPermissions(providerSessionId, levelRulesFor(state)));
    };

    /**
     * Holds the subagent sessions a resumed session already has to the
     * thread's level. Each keeps the rules it was created with, and OpenCode
     * runs one again when the model names it (the subagent tool's
     * `sessionID`, opencode v2.4.1), so a child created while the thread was
     * at Full access would otherwise still run unasked after the person
     * lowered the level. Every level sets them, so a child never stays
     * stricter or looser than its thread; one that already carries the rules
     * is left alone. A session whose children cannot be held is not resumed;
     * one with more of them than Octant follows starts the thread on a new
     * session. Returns each child with its parent, for the caller to follow
     * once the session is live.
     */
    const holdResumedChildren = (
      runtimeClient: OpenCodeClientPort,
      state: SessionState,
      rootSessionId: string,
    ): Effect.Effect<ReadonlyArray<ResumedChildSession>, ProviderFailure> => {
      if (!runtimeOwnConfig) return Effect.succeed([]);
      const setPermissions = runtimeClient.setSessionPermissions;
      const list = runtimeClient.childSessions;
      if (setPermissions === undefined || list === undefined) {
        return Effect.fail(
          fail("unsupported", "OpenCode cannot hold this session to the thread's level."),
        );
      }
      const unheld = fail("stale-resume", UNHELD_RESUME_MESSAGE);
      const rules = levelRulesFor(state);
      const carried = JSON.stringify(rules.map(ruleKey));
      return Effect.tryPromise({
        try: async () => {
          const held: ResumedChildSession[] = [];
          const parents = [rootSessionId];
          for (let parent = parents.shift(); parent !== undefined; parent = parents.shift()) {
            const listed = await list(parent);
            if (!listed.complete || held.length + listed.sessions.length > MAX_RESUMED_CHILDREN) {
              throw unheld;
            }
            for (const child of listed.sessions) {
              const current = Array.isArray(child.permissions)
                ? JSON.stringify(child.permissions.map(ruleKey))
                : undefined;
              if (current !== carried) await setPermissions(child.id, rules);
              held.push({ id: child.id, parent });
              parents.push(child.id);
            }
          }
          return held;
        },
        catch: (error) => (error === unheld ? unheld : providerFailure(error)),
      });
    };

    const discardUnregisteredState = (
      state: SessionState,
      providerSessionId: string,
      failure: ProviderFailure,
    ): Effect.Effect<never, ProviderFailure> =>
      request(() => client?.abort(providerSessionId) ?? Promise.resolve()).pipe(
        Effect.ignore,
        Effect.tap(() =>
          Effect.promise(async () => {
            retireState(state);
            await releaseManagedTools(state);
          }),
        ),
        Effect.andThen(Effect.fail(failure)),
      );

    return {
      predictNextMessage: async (sessionId, signal, onUsage) => {
        const source = sourceBySession.get(sessionId);
        if (source === undefined || signal.aborted || streamFailure !== undefined) return;
        const state = sessionsBySource.get(source);
        if (state?.sessionId !== sessionId || !state.canPredict || !state.completedCleanly) return;
        state.canPredict = false;
        const text = await client?.predictNextMessage?.(source, signal, onUsage);
        return !signal.aborted && sessionsBySource.get(source) === state ? text : undefined;
      },
      toolRequestSignal: ({ sessionId, requestId }) => {
        const source = sourceBySession.get(sessionId);
        const state = source === undefined ? undefined : sessionsBySource.get(source);
        return state?.pendingToolAnswers.get(requestId)?.controller.signal ?? AbortSignal.abort();
      },
      subscribe: Effect.map(PubSub.subscribe(events), Stream.fromSubscription),
      start: (input) =>
        Effect.suspend(() => {
          if (sourceBySession.has(input.sessionId)) {
            return Effect.fail(fail("protocol", "Provider session is already active."));
          }
          if (
            sessionSetupInFlight ||
            [...sessionsBySource.values()].some((state) => !state.terminal)
          ) {
            return Effect.fail(fail("protocol", "A provider session is already active."));
          }
          sessionSetupInFlight = true;
          const ownSetup = ownSetupFor(input.nativeSetup, input.executionPolicy);
          const state = newSessionState(
            input.sessionId,
            input.modelId,
            input.executionPolicy,
            makeCorrelation,
            input.tools ?? [],
            input.nativeSetup,
            rememberedEdits,
            ownPermissions(ownSetup, input.blockedTools, input.strict !== false),
            openCodeProtectedPathsFor(
              options.protectedPaths?.() ?? NO_PROTECTED_PATHS,
              input.strict !== false,
            ),
            input.strict !== false,
          );
          state.canPredict =
            input.nativePromptPrediction === true &&
            input.singleUse !== true &&
            input.executionPolicy !== "plan";
          return prepareManagedTools(state, input.tools ?? []).pipe(
            Effect.flatMap(() =>
              ensureRuntime(
                input.executionPolicy,
                keepsFullAccessSandbox(input),
                input.strict !== false,
                state.managedTools === undefined ? [] : [state.managedTools.bridge.port],
                state.managedTools?.serverName,
                state.nativeSetup?.skills === true,
                ownSetup,
                input.blockedTools,
                input.ownChannels,
                postureKeyFor({
                  executionPolicy: input.executionPolicy,
                  fullAccessSandbox: keepsFullAccessSandbox(input),
                  strict: input.strict !== false,
                  ownSkills: state.nativeSetup?.skills === true,
                  ownSetup,
                  blockedTools: input.blockedTools,
                  ownChannels: input.ownChannels,
                  tools: input.tools ?? [],
                  backgroundCompaction: input.backgroundCompaction,
                }),
                input.backgroundCompaction,
              ),
            ),
            Effect.flatMap((runtimeClient) => {
              withholdUnadmittedTools(state, input.strict !== false);
              const attachManagedTools =
                state.managedTools === undefined || state.managedTools.withheld
                  ? Promise.resolve()
                  : runtimeClient.addMcpServer({
                      name: state.managedTools.serverName,
                      url: state.managedTools.bridge.url,
                    });
              return request(() => attachManagedTools).pipe(
                Effect.andThen(ensureSubscription(runtimeClient)),
                Effect.andThen(
                  request(() =>
                    runtimeClient.createSession({ model: splitModelId(input.modelId) }),
                  ),
                ),
                Effect.tap((session) => holdSessionToLevel(runtimeClient, state, session.id)),
                Effect.tapError(() => Effect.promise(() => releaseManagedTools(state))),
                Effect.map((session) => ({ session, state })),
              );
            }),
            Effect.flatMap(({ session, state }) => {
              if (!isAbsolute(session.directory) || resolve(session.directory) !== projectRoot) {
                return discardUnregisteredState(
                  state,
                  session.id,
                  fail("unauthorized", "Provider session belongs to a different Project root."),
                );
              }
              if (streamFailure !== undefined) {
                return discardUnregisteredState(state, session.id, streamFailure);
              }
              state.sourceId = session.id;
              sessionsBySource.set(session.id, state);
              sourceBySession.set(input.sessionId, session.id);
              retained.rememberCatalog(session.id, input.tools ?? []);
              activate(state);
              for (const event of pendingBySource.get(session.id) ?? []) {
                mapAndOffer(
                  state,
                  event,
                  options.instanceId,
                  clock,
                  offer,
                  retireState,
                  enforcementFor(state),
                );
              }
              pendingBySource.delete(session.id);
              return Effect.succeed({
                sessionId: input.sessionId,
                resumeCursor: {
                  driverKind: "opencode" as const,
                  value: session.id,
                  binding: providerResumeBinding({
                    instanceId: options.instanceId,
                    sessionId: input.sessionId,
                    projectRoot,
                    mode,
                    modelId: input.modelId,
                  }),
                },
              });
            }),
            Effect.tap(observeSessionCommands),
            Effect.tapError(() => Effect.promise(() => releaseManagedTools(state))),
            Effect.ensuring(
              Effect.sync(() => {
                sessionSetupInFlight = false;
              }),
            ),
          );
        }),
      resume: (input) =>
        input.resumeCursor.driverKind !== "opencode"
          ? Effect.fail(fail("stale-resume", "Provider resume cursor does not belong to OpenCode."))
          : Effect.suspend(() => {
              // The session id alone names no Octant session, folder, or mode;
              // the binding recorded at start decides those. The binding's
              // model is not a refusal: this driver carries the session onto
              // another of the instance's models (modelSwitch), and the
              // resumed prompt below names the thread's current model, so the
              // session never silently runs the model it was opened with.
              if (
                resumeBindingRefuses(input.resumeCursor, {
                  instanceId: options.instanceId,
                  sessionId: input.sessionId,
                  projectRoot,
                  mode,
                })
              ) {
                return Effect.fail(
                  fail("stale-resume", "The saved session belongs to another task or Project."),
                );
              }
              // Its next run would read a turn's context that no command ran,
              // stale, beside the next turn's own; the thread starts again on
              // a new session instead.
              if (retained.refusesResume(input.resumeCursor.value)) {
                return Effect.fail(fail("stale-resume", OPENCODE_STALE_CONTEXT_MESSAGE));
              }
              if (
                sessionSetupInFlight ||
                [...sessionsBySource.values()].some(
                  (state) => !state.terminal && state.sessionId !== input.sessionId,
                )
              ) {
                return Effect.fail(fail("protocol", "A provider session is already active."));
              }
              sessionSetupInFlight = true;
              const tools = input.tools ?? retained.catalog(input.resumeCursor.value) ?? [];
              const priorSource = sourceBySession.get(input.sessionId);
              const priorState =
                priorSource === undefined ? undefined : sessionsBySource.get(priorSource);
              const inheritedTools = priorState?.managedTools;
              if (priorState !== undefined && inheritedTools !== undefined) {
                priorState.managedTools = undefined;
              }
              const ownSetup = ownSetupFor(input.nativeSetup, input.executionPolicy);
              const resumeStrict = input.strict !== false;
              const resumeFullAccessSandbox = keepsFullAccessSandbox(input);
              const resumeOwnSkills = input.nativeSetup?.skills === true;
              const resumeCompatibility = postureKeyFor({
                executionPolicy: input.executionPolicy,
                fullAccessSandbox: resumeFullAccessSandbox,
                strict: resumeStrict,
                ownSkills: resumeOwnSkills,
                ownSetup,
                blockedTools: input.blockedTools,
                ownChannels: input.ownChannels,
                tools,
                backgroundCompaction: input.backgroundCompaction,
              });
              const state = newSessionState(
                input.sessionId,
                "unknown/unknown",
                input.executionPolicy,
                makeCorrelation,
                tools,
                input.nativeSetup,
                rememberedEdits,
                ownPermissions(ownSetup, input.blockedTools, resumeStrict),
                openCodeProtectedPathsFor(
                  options.protectedPaths?.() ?? NO_PROTECTED_PATHS,
                  resumeStrict,
                ),
                resumeStrict,
              );
              state.canPredict =
                input.nativePromptPrediction === true && input.executionPolicy !== "plan";
              let reusedManagedTools = false;
              if (inheritedTools !== undefined) {
                inheritedTools.owner.dispatch = (name, inputJson, signal, context) =>
                  requestManagedTool(state, name, inputJson, signal, context);
                state.managedTools = inheritedTools;
                reusedManagedTools = true;
              }
              return Effect.promise(async () => {
                if (priorState !== undefined) {
                  retireState(priorState);
                  await releaseManagedTools(priorState);
                }
                if (client === undefined && state.managedTools === undefined) {
                  const taken =
                    await options.runtimeRegistry.takeNativeSessionRuntime<RetainedOpenCodeRuntime>(
                      options.instanceId,
                      openCodeRetainedRuntimeKey(input.resumeCursor.value),
                      resumeCompatibility,
                    );
                  const parked = taken?.value;
                  if (parked !== undefined) {
                    if (parked.isExited()) {
                      await closeParkedRuntime(parked);
                    } else {
                      adoptParkedRuntime(parked);
                      state.rememberedEdits = rememberedEdits;
                      if (parked.managedTools !== undefined) {
                        parked.managedTools.owner.dispatch = (name, inputJson, signal, context) =>
                          requestManagedTool(state, name, inputJson, signal, context);
                        state.managedTools = parked.managedTools;
                        state.toolNames.clear();
                        for (const definition of tools) state.toolNames.add(definition.name);
                        reusedManagedTools = true;
                      }
                    }
                  }
                }
              }).pipe(
                Effect.andThen(prepareManagedTools(state, tools)),
                Effect.flatMap(() =>
                  ensureRuntime(
                    input.executionPolicy,
                    resumeFullAccessSandbox,
                    resumeStrict,
                    state.managedTools === undefined ? [] : [state.managedTools.bridge.port],
                    state.managedTools?.serverName,
                    resumeOwnSkills,
                    ownSetup,
                    input.blockedTools,
                    input.ownChannels,
                    resumeCompatibility,
                    input.backgroundCompaction,
                  ),
                ),
                Effect.flatMap((runtimeClient) => {
                  withholdUnadmittedTools(state, resumeStrict);
                  const attachManagedTools =
                    state.managedTools === undefined ||
                    reusedManagedTools ||
                    state.managedTools.withheld
                      ? Promise.resolve()
                      : runtimeClient.addMcpServer({
                          name: state.managedTools.serverName,
                          url: state.managedTools.bridge.url,
                        });
                  return request(() => attachManagedTools).pipe(
                    Effect.andThen(ensureSubscription(runtimeClient)),
                    Effect.andThen(
                      request(() => runtimeClient.getSession(input.resumeCursor.value)).pipe(
                        Effect.mapError(() =>
                          fail("stale-resume", "Provider resume session is no longer available."),
                        ),
                      ),
                    ),
                    Effect.flatMap((session) =>
                      session.id === input.resumeCursor.value
                        ? holdSessionToLevel(runtimeClient, state, session.id).pipe(
                            Effect.andThen(holdResumedChildren(runtimeClient, state, session.id)),
                            Effect.map((children) => ({ runtimeClient, session, children })),
                          )
                        : Effect.succeed({ runtimeClient, session, children: [] }),
                    ),
                  );
                }),
                Effect.flatMap(({ session, children }) => {
                  if (session.id !== input.resumeCursor.value) {
                    return Effect.fail(
                      fail("stale-resume", "Provider returned a different native session."),
                    );
                  }
                  if (
                    !isAbsolute(session.directory) ||
                    resolve(session.directory) !== projectRoot
                  ) {
                    return Effect.fail(
                      fail("stale-resume", "Provider session belongs to a different Project root."),
                    );
                  }
                  // Every prompt names its model, so the resumed session runs
                  // on the thread's. The session's own record is only a
                  // fallback, and a placeholder would send each prompt to a
                  // model that does not exist.
                  const resumedModel =
                    input.modelId ??
                    input.resumeCursor.binding?.modelId ??
                    (session.model === undefined
                      ? undefined
                      : `${session.model.providerID}/${session.model.id}`);
                  if (resumedModel === undefined) {
                    return Effect.fail(
                      fail("stale-resume", "Provider session does not say which model it runs."),
                    );
                  }
                  state.modelId = resumedModel;
                  state.sourceId = session.id;
                  sessionsBySource.set(session.id, state);
                  sourceBySession.set(input.sessionId, session.id);
                  retained.rememberCatalog(session.id, tools);
                  activate(state);
                  // A subagent session held above raises no `session.created`
                  // here, so it is claimed now: what it asks reaches the
                  // person through this session, as a new child's does.
                  for (const child of children) {
                    childSessions.adopt(child.id, child.parent, session.id);
                  }
                  for (const event of pendingBySource.get(session.id) ?? []) {
                    mapAndOffer(
                      state,
                      event,
                      options.instanceId,
                      clock,
                      offer,
                      retireState,
                      enforcementFor(state),
                    );
                  }
                  pendingBySource.delete(session.id);
                  return Effect.succeed({
                    sessionId: input.sessionId,
                    resumeCursor: input.resumeCursor,
                  });
                }),
                Effect.tap(observeSessionCommands),
                Effect.tapError((failure) =>
                  Effect.gen(function* () {
                    // A stale-resume refusal means the native session is gone
                    // or no longer what the cursor names, so its remembered
                    // catalogue goes too. This runs only after the cursor's
                    // binding was honored, never for a refusal that named
                    // another task or Project's session.
                    if (failure.category === "stale-resume") {
                      retained.forgetCatalog(input.resumeCursor.value);
                    }
                    yield* Effect.promise(() => releaseManagedTools(state));
                  }),
                ),
                Effect.ensuring(
                  Effect.sync(() => {
                    sessionSetupInFlight = false;
                  }),
                ),
              );
            }),
      send: (input) =>
        usableStateFor(input.sessionId).pipe(
          Effect.flatMap(([source]) => {
            const state = sessionsBySource.get(source)!;
            if (state.terminal) {
              return Effect.fail(fail("protocol", "Provider session is already terminal."));
            }
            // A turn queued behind a compaction would be planned over it, or
            // take the compaction's end as its own.
            if (state.compaction !== undefined) {
              return Effect.fail(fail("unavailable", "OpenCode is compacting this session."));
            }
            const observed = options.runtimeRegistry.observedState(options.instanceId);
            const model = observed?.models.find((candidate) => candidate.id === state.modelId);
            const runtimeClient = client;
            if (runtimeClient === undefined) {
              return Effect.fail(fail("protocol", "OpenCode provider process is not active."));
            }
            // A session whose launch did not admit Octant's tools runs its
            // turns without them, whatever the host still offers.
            const turn = state.managedTools?.withheld === true ? { ...input, tools: [] } : input;
            if (turn.tools.length > 0 && state.managedTools === undefined) {
              return Effect.fail(
                fail(
                  "unsupported",
                  "OpenCode app-managed tools must be registered when the session starts.",
                ),
              );
            }
            const reportedCapabilities = {
              ...(observed?.capabilities ?? capabilities),
              // This gates the turn's own tool offer, so a mixed Full access
              // session or a Windows outside-Strict verified private-config
              // session carries tools here; the probe is what reports mixed.
              appManagedTools: runtimeAdmitsAppTools(state.executionPolicy, runtimeStrict)
                ? ("supported" as const)
                : ("unsupported" as const),
            };
            const rejected = validateFolderlessTurnInput(
              turn,
              openCodeCapabilities(reportedCapabilities, runtimeVersion, platform),
              model,
            );
            if (rejected !== undefined) return Effect.fail(rejected);
            // A prompt that opens with one of OpenCode's listed commands runs
            // through its command route, as OpenCode's own client sends it;
            // as plain text the model would only read the slash. It runs in
            // every mode; the session's own permissions, set for the level,
            // decide what it may do.
            const runCommand = runtimeClient.command;
            const listCommands = runtimeClient.commands;
            // The observation holds the list of whichever Project's session
            // started last, and a command may have been removed since; a
            // `/name` is routed by this session's own root, read now, before
            // anything is queued in the session.
            const commandsHere: Effect.Effect<
              ReadonlyArray<ProviderSlashCommand>,
              ProviderFailure
            > = runCommand === undefined ||
            listCommands === undefined ||
            !COMMAND_PROMPT.test(input.prompt)
              ? Effect.succeed([])
              : Effect.tryPromise({
                  try: listCommands,
                  catch: () =>
                    fail("unavailable", "OpenCode's commands could not be read. Nothing was sent."),
                });
            return commandsHere.pipe(
              Effect.flatMap((listed) => {
                if (listed.length > 0) {
                  rememberSessionCommands(listed);
                  options.runtimeRegistry.rememberObservedCommands(options.instanceId, listed);
                }
                const command =
                  runCommand === undefined ? undefined : providerCommandOf(input.prompt, listed);
                // A command another Project lists, or one OpenCode no longer
                // lists here, is refused rather than sent to the model as text.
                const knownCommands = [
                  ...(options.runtimeRegistry.observedAllCommands(options.instanceId) ?? []),
                  ...rememberedSessionCommands.values(),
                ];
                const commandRefusal =
                  command === undefined && runCommand !== undefined
                    ? commandNotListedHere(
                        input.prompt,
                        knownCommands.length === 0 ? undefined : knownCommands,
                      )
                    : undefined;
                if (commandRefusal !== undefined) {
                  return Effect.fail(fail("unauthorized", commandRefusal));
                }
                return Effect.try({
                  try: () => splitModelId(state.modelId),
                  catch: providerFailure,
                }).pipe(
                  Effect.flatMap((modelSelection) =>
                    prepareManagedTools(state, turn.tools).pipe(
                      Effect.flatMap(() =>
                        Effect.gen(function* () {
                          if (
                            model === undefined &&
                            observed !== undefined &&
                            runtimeProjectConfig
                          ) {
                            const available = yield* request(runtimeClient.providers);
                            if (
                              !available.connected.includes(modelSelection.providerId) ||
                              !available.all.some(
                                (provider) =>
                                  provider.id === modelSelection.providerId &&
                                  Object.hasOwn(provider.models, modelSelection.modelId),
                              )
                            ) {
                              return yield* Effect.fail(
                                fail(
                                  "unavailable",
                                  "OpenCode no longer offers this model in this Project. Choose another model.",
                                ),
                              );
                            }
                          }
                          if (state.turnSent === true) state.usageTotals = undefined;
                          state.turnSent = true;
                          if (!state.terminal) state.completedCleanly = false;
                          const syncGoal = async () => {
                            const revision = state.goalRevision;
                            const goal = await runtimeClient
                              .readGoal?.(source)
                              .catch(() => undefined);
                            if (
                              state.terminal ||
                              state.goalRevision !== revision ||
                              goal === undefined
                            )
                              return;
                            mapAndOffer(
                              state,
                              {
                                type: "rpc.opencode.goal.changed",
                                properties: { sessionID: source, goal },
                              },
                              options.instanceId,
                              clock,
                              offer,
                              retireState,
                              enforcementFor(state),
                            );
                          };
                          // Read after subscription so a newer changed event wins a race with get.
                          if (runtimeClient.readGoal !== undefined) yield* Effect.promise(syncGoal);
                          if (command !== undefined && runCommand !== undefined) {
                            const goalControl =
                              command === "goal" && runtimeClient.readGoal !== undefined
                                ? commandArguments(input.prompt).trim().toLowerCase()
                                : undefined;
                            // Status, pause and clear do not start an execution. Do not leave
                            // Octant context queued for a later, unrelated prompt.
                            const statusOnly =
                              goalControl === "" ||
                              goalControl === "pause" ||
                              goalControl === "clear";
                            if (statusOnly && turn.attachments.length > 0)
                              return yield* Effect.fail(
                                fail("unsupported", "OpenCode goal controls do not accept files."),
                              );
                            const context =
                              statusOnly ||
                              input.context === undefined ||
                              input.context.length === 0
                                ? undefined
                                : renderProviderContextSections(input.context);
                            if (goalControl === "" && state.goal === undefined)
                              return yield* Effect.fail(
                                fail("unavailable", "OpenCode did not return this session’s goal."),
                              );
                            if (goalControl !== "")
                              yield* Effect.tryPromise({
                                try: () =>
                                  runCommand({
                                    sessionId: source,
                                    providerId: modelSelection.providerId,
                                    modelId: modelSelection.modelId,
                                    name: command,
                                    arguments: commandArguments(input.prompt),
                                    ...(context === undefined ? {} : { context }),
                                    attachments: input.attachments,
                                  }),
                                catch: (error) => {
                                  if (!(error instanceof OpenCodeCommandNotRun)) {
                                    return providerFailure(error);
                                  }
                                  if (!error.contextAdmitted) {
                                    return fail(
                                      "unavailable",
                                      `/${command} did not run. ${error.message}`,
                                    );
                                  }
                                  // The context is queued with no run to read it. The
                                  // session is retired and never resumed, so the next
                                  // turn does not carry it stale.
                                  retained.markStale(source);
                                  evictParkedSession(source);
                                  retireState(state);
                                  return fail("stale-resume", OPENCODE_STALE_CONTEXT_MESSAGE);
                                },
                              });
                            if (statusOnly && !state.terminal) {
                              if (goalControl !== "") yield* Effect.promise(syncGoal);
                              if (goalControl === "" && state.goal === null) {
                                offer({
                                  kind: "text-delta",
                                  text: "No OpenCode goal is set.",
                                  instanceId: options.instanceId,
                                  sessionId: state.sessionId,
                                  correlationId: state.correlationId,
                                  occurredAt: clock() as UtcTimestamp,
                                  sequence: state.nextSequence++,
                                });
                              }
                              if (!state.terminal) {
                                // A status query has no execution of its own to wait for.
                                state.goal = undefined;
                                mapAndOffer(
                                  state,
                                  {
                                    id: source,
                                    type: "session.idle",
                                    properties: { sessionID: source },
                                  },
                                  options.instanceId,
                                  clock,
                                  offer,
                                  retireState,
                                  enforcementFor(state),
                                );
                              }
                            }
                            return;
                          }
                          return yield* request(() =>
                            runtimeClient.prompt({
                              sessionId: source,
                              providerId: modelSelection.providerId,
                              modelId: modelSelection.modelId,
                              prompt: renderProviderTurnPrompt(turn),
                              attachments: input.attachments,
                            }),
                          );
                        }),
                      ),
                    ),
                  ),
                );
              }),
            );
          }),
        ),
      // A note reaches the running turn through OpenCode's own steering
      // delivery. With no turn running the same request would sit in the
      // session unread until the next run, so it is refused here and the host
      // queues the note as a follow-up instead.
      steer: ({ sessionId, message }) =>
        usableStateFor(sessionId).pipe(
          Effect.flatMap(([source, state]) => {
            const deliver = client?.steer;
            if (
              deliver === undefined ||
              state.terminal ||
              state.turnSent !== true ||
              state.compaction !== undefined
            ) {
              return Effect.succeed("unsupported" as const);
            }
            return request(() => deliver(source, message)).pipe(Effect.as("steered" as const));
          }),
        ),
      compact: ({ sessionId }) =>
        usableStateFor(sessionId).pipe(
          Effect.flatMap(
            ([source, state]): Effect.Effect<ProviderSessionCompaction, ProviderFailure> => {
              if (state.terminal) {
                return Effect.fail(fail("protocol", "Provider session is already terminal."));
              }
              if (state.turnSent === true || state.compaction !== undefined) {
                return Effect.succeed({
                  kind: "refused",
                  reason: "turn-running",
                });
              }
              const activeClient = client;
              if (activeClient === undefined) {
                return Effect.fail(fail("protocol", "OpenCode provider process is not active."));
              }
              const compact = activeClient.compact;
              if (!openCodeServesNativeRoutes(runtimeVersion) || compact === undefined) {
                return Effect.succeed({
                  kind: "refused",
                  reason: "runtime-version-unsupported",
                });
              }
              return Effect.callback<ProviderSessionCompaction>((resume) => {
                const pending: PendingCompaction = {
                  outcome: undefined,
                  settle: (outcome) => {
                    if (state.compaction !== pending) return;
                    state.compaction = undefined;
                    resume(Effect.succeed(outcome));
                  },
                };
                state.compaction = pending;
                compact(source).catch((error: unknown) => {
                  // An answered refusal queued nothing, so the history is
                  // untouched; a request that timed out or lost its runtime
                  // may still have started.
                  const status = error instanceof OpenCodeRouteError ? error.status : undefined;
                  pending.settle(
                    status === 404 || status === 405
                      ? {
                          kind: "refused",
                          reason: "runtime-version-unsupported",
                        }
                      : status === 409
                        ? { kind: "refused", reason: "turn-running" }
                        : status !== undefined && status < 500
                          ? {
                              kind: "failed",
                              message: "OpenCode refused to compact the session.",
                              sessionMayHaveChanged: false,
                            }
                          : {
                              kind: "failed",
                              message: "OpenCode did not confirm the compaction request.",
                              sessionMayHaveChanged: true,
                            },
                  );
                });
                return Effect.sync(() => {
                  if (state.compaction === pending) state.compaction = undefined;
                });
              });
            },
          ),
        ),
      stopChildAgent: ({ sessionId, childAgentId }) =>
        usableStateFor(sessionId).pipe(
          Effect.flatMap(([source]) => {
            const activeClient = client;
            // OpenCode runs a subagent as its own session, so aborting that
            // session stops the child and leaves the parent's turn running.
            if (activeClient === undefined || !childSessions.runsUnder(childAgentId, source)) {
              return Effect.succeed("not-found" as const);
            }
            return request(() => activeClient.abort(childAgentId)).pipe(
              Effect.as("stopped" as const),
            );
          }),
          Effect.catchIf(
            (providerFailure) => providerFailure.category === "protocol",
            () => Effect.succeed("not-found" as const),
          ),
        ),
      interrupt: (sessionId) =>
        usableStateFor(sessionId).pipe(
          Effect.flatMap(([source, state]) => {
            const activeClient = client;
            return Effect.sync(() => {
              cancelPendingTools(state);
              state.questions.clear();
              state.questionAnswers.clear();
            }).pipe(
              Effect.andThen(
                activeClient === undefined
                  ? Effect.fail(fail("protocol", "OpenCode provider process is not active."))
                  : request(() => activeClient.abort(source)),
              ),
            );
          }),
        ),
      stop: (sessionId) =>
        stateFor(sessionId).pipe(
          Effect.flatMap(([source, state]) => {
            const activeClient = client;
            explicitlyStopped = true;
            evictParkedSession(source);
            return Effect.sync(() => retireState(state)).pipe(
              Effect.andThen(
                activeClient === undefined
                  ? Effect.void
                  : request(() => activeClient.abort(source)),
              ),
              Effect.ensuring(Effect.promise(() => releaseManagedTools(state))),
            );
          }),
        ),
      approvalCall: ({ sessionId, requestId }) => {
        const source = sourceBySession.get(sessionId);
        const state = source === undefined ? undefined : sessionsBySource.get(source);
        return state?.sessionId === sessionId && state.approvals.has(requestId)
          ? state.approvalCalls.get(requestId)
          : undefined;
      },
      answerApproval: (input) =>
        usableStateFor(input.sessionId).pipe(
          Effect.flatMap(([source, state]) => {
            const activeClient = client;
            if (activeClient === undefined) {
              return Effect.fail(fail("protocol", "OpenCode provider process is not active."));
            }
            return state.terminal
              ? Effect.fail(fail("protocol", "Provider session is already terminal."))
              : state.executionPolicy === "plan" &&
                  !isPlanServerCall(state.own, state.approvalCalls.get(input.requestId)?.tool)
                ? Effect.fail(fail("unauthorized", "Plan access cannot approve provider actions."))
                : !state.approvals.has(input.requestId)
                  ? Effect.fail(fail("protocol", "Provider approval request is not pending."))
                  : Effect.suspend(() => {
                      // Grant the edit before replying: OpenCode runs the
                      // approved edit, and announces the request as settled, on
                      // its event stream, which can arrive before this reply's
                      // response. A failed reply takes the grant back.
                      const grant = input.approved
                        ? (state.pendingEditGrants.get(input.requestId) ?? [])
                        : [];
                      // `always` saves a project grant in OpenCode's own
                      // data directory, shared with the person's OpenCode use,
                      // outside Octant's revocation; OpenCode then makes later
                      // matching edits without asking and settles other
                      // pending requests it covers. It is answered only where
                      // the person let OpenCode run as itself, and its files
                      // stay admitted while this native process runs.
                      // A Plan answer approves that one call.
                      // An answer that names its thread's own setting is
                      // `once`: an `always` covers a pattern wider than the
                      // approved call, and beyond the session too, so it
                      // could only remember more than the answer allows.
                      const wantsAlways =
                        input.approved &&
                        input.scope !== "once" &&
                        input.persistence === undefined &&
                        state.executionPolicy !== "plan" &&
                        opencodeRemembersApproval(
                          state,
                          options.permissionPersistence?.() ?? "current-session",
                        );
                      // The grant is reserved before the reply is sent:
                      // OpenCode runs the approved edit and announces the
                      // request settled on its event stream, which can reach
                      // here before this reply's response. The reservation is
                      // atomic, so a ledger that cannot hold this request's
                      // new names (full, or retired with its process) answers
                      // `once` instead — the grant then covers this approved
                      // call alone, never half a batch for good. A failed
                      // reply releases only the names this reservation still
                      // owns: a name another pending or saved grant shares
                      // stays admitted.
                      const settleRemembered = wantsAlways
                        ? state.rememberedEdits.reserve(grant)
                        : undefined;
                      const always = wantsAlways && settleRemembered !== undefined;
                      state.answeredRequests.add(input.requestId);
                      state.unreportedEditGrants.push(...grant);
                      return request(() =>
                        activeClient.replyPermission(
                          state.requestSources.get(input.requestId) ?? source,
                          input.requestId,
                          input.approved ? (always ? "always" : "once") : "reject",
                        ),
                      ).pipe(
                        Effect.tapError(() =>
                          Effect.sync(() => {
                            for (const file of grant) spendEditGrant(state, file);
                            settleRemembered?.(false);
                            state.answeredRequests.delete(input.requestId);
                          }),
                        ),
                        Effect.tap(() =>
                          Effect.sync(() => {
                            settleRemembered?.(true);
                            state.pendingEditGrants.delete(input.requestId);
                            state.approvals.delete(input.requestId);
                            state.requestSources.delete(input.requestId);
                          }),
                        ),
                      );
                    });
          }),
        ),
      // A question is pending only once its form was mapped, so the
      // pending check below refuses an answer to any other form.
      answerUserInput: (input) =>
        usableStateFor(input.sessionId).pipe(
          Effect.flatMap(([source, state]) => {
            const activeClient = client;
            if (activeClient === undefined) {
              return Effect.fail(fail("protocol", "OpenCode provider process is not active."));
            }
            return state.terminal
              ? Effect.fail(fail("protocol", "Provider session is already terminal."))
              : !state.questions.has(input.requestId)
                ? Effect.fail(fail("protocol", "Provider question request is not pending."))
                : Effect.suspend(() => {
                    const question = state.questions.get(input.requestId);
                    if (question === undefined)
                      return Effect.fail(
                        fail("protocol", "Provider question request is not pending."),
                      );
                    const answers =
                      state.questionAnswers.get(question.providerRequestId) ??
                      new Map<number, string>();
                    if (answers.has(question.index))
                      return Effect.fail(
                        fail("protocol", "Provider question was already answered."),
                      );
                    const asked = question.questionnaire;
                    let ordered: ReadonlyArray<string | ReadonlyArray<string>>;
                    if (asked === undefined) {
                      answers.set(question.index, input.answer);
                      state.questionAnswers.set(question.providerRequestId, answers);
                      if (answers.size < question.count) return Effect.void;
                      ordered = Array.from(
                        { length: question.count },
                        (_, index) => answers.get(index + 1) ?? "",
                      );
                    } else {
                      // The one questionnaire answers every field of the form
                      // at once: a list for a multiselect field, one value
                      // for any other.
                      const answered = answerProviderQuestionnaire(asked, input.answer);
                      if (answered.status === "invalid")
                        return Effect.fail(
                          fail("invalid-configuration", "Provider question answer is invalid."),
                        );
                      answers.set(question.index, input.answer);
                      state.questionAnswers.set(question.providerRequestId, answers);
                      ordered = answered.answers.map((values, position) =>
                        asked.multiple[position] === true ? values : (values[0] ?? ""),
                      );
                    }
                    const reply = request(() =>
                      activeClient.replyQuestion(
                        state.requestSources.get(question.providerRequestId) ?? source,
                        question.providerRequestId,
                        ordered,
                      ),
                    ).pipe(
                      Effect.tap(() =>
                        Effect.sync(() => {
                          for (const [id, pending] of state.questions) {
                            if (pending.providerRequestId === question.providerRequestId)
                              state.questions.delete(id);
                          }
                          state.questionAnswers.delete(question.providerRequestId);
                          state.requestSources.delete(question.providerRequestId);
                        }),
                      ),
                      Effect.tapError(() => Effect.sync(() => answers.delete(question.index))),
                    );
                    return reply;
                  });
          }),
        ),
      answerTool: (input) =>
        usableStateFor(input.sessionId).pipe(
          Effect.flatMap(([, state]) => {
            if (state.terminal) {
              return Effect.fail(fail("protocol", "Provider session is already terminal."));
            }
            const resolve = state.pendingToolAnswers.get(input.requestId);
            if (resolve === undefined) {
              return Effect.fail(fail("protocol", "Provider tool request is not pending."));
            }
            state.pendingToolAnswers.delete(input.requestId);
            resolve.resolve(managedToolAnswer(input));
            return Effect.void;
          }),
        ),
    };
  });
}

/**
 * Remembers the session's newest assistant message: OpenCode names it on each
 * step and output event (`assistantMessageID`, opencode
 * `schema/src/session-event.ts`), and on a `message.updated` record where it
 * sends one (`info`, with its role). A delegated session's messages are not
 * this session's.
 */
function noteAssistantMessage(state: SessionState, event: OpenCodeEvent): void {
  const properties = asRecord((event as { readonly properties?: unknown }).properties);
  if (properties === undefined) return;
  if (event.type === "message.updated") {
    const info = asRecord(properties.info);
    const id = nonEmptyString(info?.id);
    if (info?.role === "assistant" && info.sessionID === state.sourceId && id !== undefined)
      state.lastAssistantMessageId = id;
    return;
  }
  const id = nonEmptyString(properties.assistantMessageID);
  if (id !== undefined && properties.sessionID === state.sourceId)
    state.lastAssistantMessageId = id;
}

function newSessionState(
  sessionId: ProviderSessionId,
  modelId: string,
  executionPolicy: ProviderExecutionPolicy,
  makeCorrelation: () => string,
  tools: ReadonlyArray<ProviderToolDefinition>,
  nativeSetup: ProviderNativeSetup | undefined,
  rememberedEdits: RememberedOpenCodeEdits,
  own: OwnPermissions,
  protectedPaths: OpenCodeProtectedPaths,
  strict: boolean,
): SessionState {
  return {
    sessionId,
    correlationId: makeCorrelation() as CorrelationId,
    nextSequence: 1,
    terminal: false,
    active: false,
    taskIds: new Map(),
    currentTodos: [],
    goal: undefined,
    goalRevision: 0,
    goalIdle: false,
    messageParts: new OpenCodeMessageParts(),
    outsideContentCalls: new Map(),
    modelId,
    sourceId: undefined,
    executionPolicy,
    nativeSetup,
    own,
    protectedPaths,
    strict,
    approvals: new Set(),
    requestSources: new Map(),
    approvalCalls: new Map(),
    pendingEditGrants: new Map(),
    unreportedEditGrants: [],
    rememberedEdits,
    answeredRequests: new Set(),
    questions: new Map(),
    questionAnswers: new Map(),
    toolNames: new Set(tools.map((tool) => tool.name)),
    pendingToolAnswers: new Map(),
    usageTotals: undefined,
    compactionReported: false,
    managedTools: undefined,
    stopMemory: { current: undefined },
  };
}

function stableTaskIdentity(
  state: SessionState,
  event: ProviderRuntimeEvent,
  occurrence: number,
): ProviderRuntimeEvent {
  if (event.kind !== "task-progress") return event;
  const key = `${event.summary}\u0000${occurrence}`;
  let taskId = state.taskIds.get(key);
  if (taskId === undefined) {
    taskId = `task-${state.taskIds.size + 1}`;
    state.taskIds.set(key, taskId);
  }
  return { ...event, taskId };
}

function unmappedFailure(
  state: SessionState,
  instanceId: ProviderInstanceId,
  clock: () => string,
  message = "OpenCode 2 cannot map this provider event.",
): ProviderRuntimeEvent {
  return {
    kind: "failed",
    instanceId,
    sessionId: state.sessionId,
    sequence: state.nextSequence,
    correlationId: state.correlationId,
    occurredAt: clock() as UtcTimestamp,
    failure: {
      category: "unsupported",
      message,
    },
  };
}

function failClosedEvent(
  event: ProviderRuntimeEvent,
  state: SessionState,
  mode: ThreadRoute,
  projectRoot: string,
  fromQuestionForm: boolean,
  platform: NodeJS.Platform = process.platform,
): ProviderRuntimeEvent {
  // 2.0.22 answers questions only through a form's reply route, so a question
  // that came any other way could never be answered.
  if (event.kind === "user-input-request" && !fromQuestionForm) {
    return {
      kind: "failed",
      instanceId: event.instanceId,
      sessionId: event.sessionId,
      correlationId: event.correlationId,
      sequence: event.sequence,
      occurredAt: event.occurredAt,
      failure: { category: "unsupported", message: "OpenCode 2 questions are not mapped." },
    };
  }
  if (event.kind !== "file-change") {
    return event;
  }
  const edit = permissionEffect(
    agentPermissionRules(
      state.executionPolicy,
      mode,
      [],
      [],
      NO_PROTECTED_PATHS,
      platform,
      state.strict,
    ),
    "edit",
  );
  // An edit the posture allows, or one the user already approved, may be
  // reported. Under Strict any other file change ran without a grant, so the
  // turn fails.
  if (edit === "allow") return event;
  const file = resolve(projectRoot, event.path);
  // An edit the person's own rules allow for this file ran without asking,
  // as in OpenCode itself. Plan and Windows Chat never take it.
  if (
    state.executionPolicy !== "plan" &&
    !(mode === THREAD_ROUTE.text && platform === "win32") &&
    openCodeOwnRulesAllow(state.own.rules, "edit", [event.path, file])
  ) {
    return event;
  }
  if (spendEditGrant(state, file) || spendEditGrant(state, "*")) {
    return event;
  }
  // A grant OpenCode remembers from an `always` answer is never spent.
  if (state.rememberedEdits.has(file) || state.rememberedEdits.has("*")) return event;
  // Outside Strict the change is recorded as one the runtime made and the
  // turn goes on: OpenCode holds its own permission rules there, and a change
  // it made under one Octant does not see (a plugin's write, an agent's own
  // rule) is still what happened. Strict keeps refusing it.
  if (!state.strict) return event;
  return {
    kind: "failed",
    instanceId: event.instanceId,
    sessionId: event.sessionId,
    sequence: event.sequence,
    correlationId: event.correlationId,
    occurredAt: event.occurredAt,
    failure: {
      category: "unsupported",
      message: WRITE_REFUSAL_MESSAGE,
    },
  };
}

function mapAndOffer(
  state: SessionState,
  event: OpenCodeEvent,
  instanceId: ProviderInstanceId,
  clock: () => string,
  offer: (event: ProviderRuntimeEvent) => void,
  retire: (state: SessionState, options?: { readonly keepManagedTools?: boolean }) => void,
  enforcement: {
    readonly mode: ThreadRoute;
    readonly platform: NodeJS.Platform;
    readonly projectRoot: string;
    readonly extraFolders: ReadonlyArray<string>;
    readonly readOnlyFolders: ReadonlyArray<string>;
    /** An approval here is answered `always`, a grant kept in OpenCode's own store. */
    readonly remembersInOpenCode: boolean;
    readonly reply: (requestId: string, reply: "once" | "reject") => void;
    /** Cancels a form that is not a question Octant can show. */
    readonly cancelForm: (formId: string) => void;
    /** Answers every field of a question form with the secret refusal. */
    readonly refuseQuestion: (formId: string, count: number) => void;
  },
): void {
  if (state.terminal) return;
  // Native goals may have multiple executions. OpenCode goes idle while it waits
  // for background work and can pause or clear the goal without a final execution.
  if (event.type === "rpc.opencode.goal.changed") {
    const { goal, sessionID } = event.properties;
    const previous = state.goal;
    state.goal = goal;
    state.goalRevision += 1;
    const envelope = {
      instanceId,
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      occurredAt: clock() as UtcTimestamp,
    };
    if (goal !== null && JSON.stringify(goal) !== JSON.stringify(previous)) {
      const status =
        goal.status === "active"
          ? "in-progress"
          : goal.status === "complete"
            ? "completed"
            : "pending";
      const reason = goal.reason === undefined ? "" : ` — ${goal.reason}`;
      offer({
        ...envelope,
        sequence: state.nextSequence++,
        kind: "task-progress",
        taskId: "native-goal",
        status,
        summary: `OpenCode goal (${goal.status}, ${goal.rounds}/${goal.maxRounds}) · ${goal.objective}${reason}`,
      });
    } else if (goal === null && previous != null) {
      offer({
        ...envelope,
        sequence: state.nextSequence++,
        kind: "task-list",
        taskIds: state.currentTodos,
      });
    }
    if (!state.goalIdle || goal?.status === "active") return;
    event = { id: sessionID, type: "session.idle", properties: { sessionID } };
  }
  if (
    state.goal?.status === "active" &&
    (event.type === "session.idle" ||
      (event.type === "session.status" && event.properties.status.type === "idle"))
  ) {
    state.goalIdle = true;
    return;
  }
  if (event.type === "session.status" && event.properties.status.type === "busy")
    state.goalIdle = false;
  // OpenCode asks its questions through forms. A question form becomes the
  // thread's questionnaire. Any other form (a sign-in, a server's own
  // request) is one Octant cannot show, and a turn waiting on it would hang,
  // so it is cancelled back to OpenCode, which tells the asker it went
  // unanswered, and the turn goes on. A form that names no id cannot be
  // cancelled or waited on by anything Octant sends, so it is left alone.
  const questionForm =
    String(event.type) === "form.created" ? openCodeQuestionForm(event.properties) : undefined;
  if (String(event.type) === "form.created" && questionForm === undefined) {
    const formId = textProperty(Reflect.get(event.properties, "form"), "id");
    if (formId !== "") enforcement.cancelForm(formId);
    return;
  }
  // A form asking for a password or key is answered at once with a refusal,
  // as Codex's question set is, and never reaches the person or the journal:
  // a typed secret would sit in both and in OpenCode's own history.
  if (
    questionForm !== undefined &&
    questionForm.properties.questions.some(
      (question) => asksForSecret(question.question) || asksForSecret(question.header),
    )
  ) {
    enforcement.refuseQuestion(
      questionForm.properties.id,
      questionForm.properties.questions.length,
    );
    return;
  }
  // A reject settles every pending request in the session, observed with
  // 2.0.22, and each settled request is announced. Forget each one so a later
  // answer to it is refused as not pending instead of failing at the server.
  if (event.type === "permission.v2.replied") {
    const settled = textProperty(event.properties, "requestID");
    // A request OpenCode settled by itself, because an earlier `always`
    // covers it, lets its edit run as surely as one the person approved, so
    // its files are admitted (for good when the reply is `always`) before
    // the change is reported. A request Octant answered was admitted then.
    const reply = textProperty(event.properties, "reply");
    const grant = state.pendingEditGrants.get(settled);
    if (grant !== undefined && !state.answeredRequests.has(settled)) {
      // The grant is taken whole or not at all. OpenCode already settled
      // this request, so a batch the ledger cannot still remember keeps the
      // same one-use admission a `once` answer gives, rather than being lost.
      if (reply === "once" || (reply === "always" && !state.rememberedEdits.add(grant))) {
        state.unreportedEditGrants.push(...grant);
      }
    }
    state.approvals.delete(settled);
    state.pendingEditGrants.delete(settled);
    return;
  }
  // The event the mapper reads: the question a form carried, or a permission
  // request given the action name it lacked.
  let source: OpenCodeEvent = questionForm ?? event;
  if (event.type === "permission.v2.asked") {
    const requestId = textProperty(event.properties, "id");
    const action = textProperty(event.properties, "action");
    // A request with no id can be neither shown nor answered; the turn goes on.
    if (requestId === "") return;
    // A request Octant cannot classify (it names no action, or no rule
    // matches it) is put to the person like any other approval: never
    // allowed on its own, and never a reason to end the turn.
    const effect =
      action === ""
        ? "ask"
        : (permissionEffect(
            sessionPermissionRules(
              state.executionPolicy,
              enforcement.mode,
              state.managedTools?.serverName,
              enforcement.extraFolders,
              state.nativeSetup?.skills === true,
              // OpenCode asked, so its own evaluation of the person's rules,
              // which name resources Octant does not see, ended in `ask`; the
              // level decides what Octant does with it.
              {
                rules: [],
                toolServers: state.own.toolServers,
                ...(state.own.planServers === undefined
                  ? {}
                  : { planServers: state.own.planServers }),
                webTools: state.own.webTools,
                ...(state.own.blockedTools === undefined
                  ? {}
                  : { blockedTools: state.own.blockedTools }),
              },
              state.protectedPaths,
              enforcement.readOnlyFolders,
              enforcement.platform,
              state.strict,
            ),
            action,
          ) ?? "ask");
    if (action === "") {
      source = {
        ...event,
        properties: { ...event.properties, action: UNNAMED_PERMISSION_ACTION },
      };
    }
    if (effect === "deny") {
      enforcement.reply(requestId, "reject");
      return;
    }
    if (effect === "allow") {
      if (action === "edit") {
        state.unreportedEditGrants.push(
          ...editGrantFiles(event.properties, enforcement.projectRoot),
        );
      }
      enforcement.reply(requestId, "once");
      return;
    }
    if (action === "edit") {
      state.pendingEditGrants.set(
        requestId,
        editGrantFiles(event.properties, enforcement.projectRoot),
      );
    }
  }
  // A compacted session sends the model its summary and, at most, a recent tail
  // of messages (`filterCompacted` in opencode `session/message-v2.ts`), so
  // how much of the earlier prompts survives is OpenCode's own choice. The
  // turn runner that sees the event says so for the rest of the turn. One
  // compaction may be announced under more than one of these names (no
  // release has been probed for which it sends), so the first since the
  // latest usage report stands for it.
  if (
    (event.type === "session.compacted" || event.type === "session.next.compaction.ended") &&
    !state.compactionReported
  ) {
    state.compactionReported = true;
    offer({
      kind: "context-compacted",
      trigger: "automatic",
      instanceId,
      sessionId: state.sessionId,
      sequence: state.nextSequence,
      correlationId: state.correlationId,
      occurredAt: clock() as UtcTimestamp,
    });
    state.nextSequence += 1;
  }
  // What the compaction itself spent, its summary request and any summary
  // OpenCode prepared in the background for it, rides only on `ended`
  // (`session.usage.recorded`, which bills it internally, is bookkeeping
  // that never reaches clients). Counted here, once per compaction, into the
  // prompt's running totals; a background summary OpenCode discards is never
  // announced, so Octant cannot count it.
  if (event.type === "session.next.compaction.ended") {
    const properties = asRecord(Reflect.get(event, "properties"));
    const tokens = asRecord(properties?.tokens);
    const spent =
      tokens === undefined
        ? undefined
        : openCodeUsage(
            {
              input: tokens.input,
              output: tokens.output,
              reasoning: tokens.reasoning,
              cache: asRecord(tokens.cache),
            },
            properties?.cost,
          );
    if (spent !== undefined) {
      state.usageTotals = addedUsage(state.usageTotals, spent);
      offer({
        kind: "usage",
        ...state.usageTotals,
        promptRetention: "kept",
        instanceId,
        sessionId: state.sessionId,
        sequence: state.nextSequence,
        correlationId: state.correlationId,
        occurredAt: clock() as UtcTimestamp,
      });
      state.nextSequence += 1;
    }
  }
  noteAssistantMessage(state, event);
  let mapped: ReadonlyArray<ProviderRuntimeEvent>;
  try {
    mapped = mapOpenCodeEvent(
      {
        instanceId,
        sessionId: state.sessionId,
        sequenceStart: state.nextSequence,
        messageParts: state.messageParts,
        outsideContentCalls: state.outsideContentCalls,
        stopMemory: state.stopMemory,
        correlationId: state.correlationId,
        occurredAt: clock() as UtcTimestamp,
      },
      source,
    );
  } catch {
    // The mapper reports nothing for an event type it does not know, so a
    // throw means an event it does map arrived in a shape it cannot read.
    // That ends this turn alone: rethrown, it ended the
    // event loop and failed every session on the server. The type is
    // provider-controlled, so only a bounded event-name spelling is echoed.
    const type = String(event.type);
    const named = /^[a-z0-9][a-z0-9._-]{0,79}$/.test(type) ? type : "an unrecognised event";
    offer({
      kind: "failed",
      instanceId,
      sessionId: state.sessionId,
      sequence: state.nextSequence,
      correlationId: state.correlationId,
      occurredAt: clock() as UtcTimestamp,
      failure: {
        category: "protocol",
        message: `OpenCode sent an event Octant could not read: ${named}.`,
      },
    });
    retire(state);
    return;
  }
  const taskOccurrences = new Map<string, number>();
  const stableTaskIds = new Map<string, string>();
  for (const original of mapped) {
    const occurrence =
      original.kind === "task-progress" ? (taskOccurrences.get(original.summary) ?? 0) : 0;
    if (original.kind === "task-progress") {
      taskOccurrences.set(original.summary, occurrence + 1);
    }
    let normalized = stableTaskIdentity(state, original, occurrence);
    if (original.kind === "task-progress" && normalized.kind === "task-progress") {
      stableTaskIds.set(original.taskId, normalized.taskId);
    }
    // The list names the same tasks as the items before it in this batch.
    if (normalized.kind === "task-list") {
      state.currentTodos = normalized.taskIds.flatMap((taskId) => {
        const stable = stableTaskIds.get(taskId);
        return stable === undefined ? [] : [stable];
      });
      normalized = {
        ...normalized,
        taskIds: state.goal == null ? state.currentTodos : ["native-goal", ...state.currentTodos],
      };
    }
    normalized = failClosedEvent(
      normalized,
      state,
      enforcement.mode,
      enforcement.projectRoot,
      questionForm !== undefined,
      enforcement.platform,
    );
    // OpenCode settles usage once per model step. Consumers keep the latest
    // report as the logical turn's figure, so make each report cumulative
    // across the prompt's tool loop while keeping the same provider session.
    if (normalized.kind === "usage") {
      state.usageTotals = addedUsage(state.usageTotals, normalized);
      normalized = {
        ...normalized,
        ...state.usageTotals,
        // Each prompt is stored as a user message the session sends again with
        // every later request until OpenCode compacts it; the compaction is its
        // own event, which the turn runner follows.
        promptRetention: "kept",
      };
      state.compactionReported = false;
    }
    if (normalized.kind === "approval-request") {
      state.approvals.add(normalized.requestId);
      const call =
        event.type === "permission.v2.asked"
          ? openCodeApprovalCall(normalized.action, event.properties)
          : undefined;
      if (call !== undefined) state.approvalCalls.set(normalized.requestId, call);
      // The person is told where the grant lives before they approve it.
      if (enforcement.remembersInOpenCode) {
        normalized = {
          ...normalized,
          description: `${normalized.description} ${OPENCODE_REMEMBERED_APPROVAL_NOTE}`,
        };
      }
    }
    if (normalized.kind === "user-input-request") {
      const providerRequestId = normalized.requestId;
      const index = normalized.questionIndex ?? 1;
      const count = normalized.questionCount ?? 1;
      const existing = [...state.questions].find(
        ([, pending]) => pending.providerRequestId === providerRequestId && pending.index === index,
      );
      const requestId = existing?.[0] ?? (count === 1 ? providerRequestId : crypto.randomUUID());
      if (state.questionAnswers.get(providerRequestId)?.has(index)) continue;
      state.questions.set(requestId, {
        providerRequestId,
        index,
        count,
        ...(normalized.questionnaire === undefined
          ? {}
          : {
              questionnaire: {
                questionnaire: normalized.questionnaire,
                // OpenCode's own option words, "(Recommended)" and all, which
                // its form takes back as the answer.
                providerValues:
                  source.type === "question.v2.asked"
                    ? source.properties.questions.map((question) =>
                        question.options.map((option) => option.label),
                      )
                    : [],
                multiple: normalized.questionnaire.questions.map(
                  (question) => question.selection === "multiple",
                ),
              },
            }),
      });
      normalized = { ...normalized, requestId };
    }
    // Where the turn ends in OpenCode's own session, for a later fork or rewind.
    if (
      normalized.kind === "completed" &&
      normalized.nativeAnchor === undefined &&
      state.lastAssistantMessageId !== undefined
    ) {
      normalized = { ...normalized, nativeAnchor: state.lastAssistantMessageId };
    }
    // A shutdown's hold ends the turn, as every runner treats `waiting`.
    if (isTerminalEvent(normalized) || event.type === "session.execution.interrupted") {
      state.compactionReported = false;
      const completedCleanly =
        normalized.kind === "completed" && event.type !== "session.execution.interrupted";
      if (completedCleanly) state.completedCleanly = true;
      retire(state, completedCleanly ? { keepManagedTools: true } : undefined);
    }
    state.nextSequence = normalized.sequence + 1;
    offer(normalized);
  }
}

/**
 * A prompt's running usage with one more report added. OpenCode settles usage
 * once per model step and once per compaction; consumers keep the latest
 * report as the logical turn's figure, so each report Octant passes on is the
 * prompt's total so far.
 */
function addedUsage(
  prior: OpenCodeUsageTotals | undefined,
  report: TurnUsage,
): OpenCodeUsageTotals {
  const total = prior ?? {
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    cacheReadInputTokens: 0,
    cacheWriteInputTokens: 0,
    costUsd: 0,
  };
  return {
    inputTokens: total.inputTokens + report.inputTokens,
    outputTokens: total.outputTokens + report.outputTokens,
    reasoningTokens: total.reasoningTokens + (report.reasoningTokens ?? 0),
    cacheReadInputTokens: total.cacheReadInputTokens + (report.cacheReadInputTokens ?? 0),
    cacheWriteInputTokens: total.cacheWriteInputTokens + (report.cacheWriteInputTokens ?? 0),
    costUsd: total.costUsd + (report.costUsd ?? 0),
  };
}

/** The action an approval names when OpenCode's permission request named none. */
const UNNAMED_PERMISSION_ACTION = "unknown";

/** What an approval says when approving it saves a grant in OpenCode's own store. */
export const OPENCODE_REMEMBERED_APPROVAL_NOTE =
  "Approving saves the grant in OpenCode's own settings for this repository; clear it there to undo it.";

/**
 * Whether an approval is answered `always`, which OpenCode remembers itself.
 * The grant is saved in OpenCode's data directory, shared with the person's
 * own OpenCode use and outside Octant's revocation, so it is answered
 * `always` only where the host's default is `project-default` and the person
 * let OpenCode run as itself, and the approval says where the grant goes.
 */
function opencodeRemembersApproval(
  state: Pick<SessionState, "nativeSetup">,
  persistence: PermissionPersistence,
): boolean {
  return persistence === "project-default" && providerRunsAsItself(state.nativeSetup);
}

/**
 * OpenCode's own tools that only look, beyond file reads: its task list, code
 * and language-server lookups, and web reads. Plan cannot approve anything, so
 * a tool left under Plan's catch-all `ask` never ran there; Plan now runs these
 * without asking (maintainer decision, 2026-11-14: Octant
 * adds to a provider and does not take its core features away). The task list
 * is OpenCode's own session state, not a file. A web read still marks the
 * thread as outside content, as in Work and Code (`openCodeEventMapper.ts`).
 * Edits, the shell, child agents, and outside folders stay denied in Plan, and
 * the person's own deny rules still apply over these allows.
 */
const PLAN_READ_TOOLS = [
  "todowrite",
  "todoread",
  "codesearch",
  "lsp",
  "webfetch",
  "websearch",
] as const;

/**
 * OpenCode's file reads: reading, finding, searching, and listing. Under the
 * catch-all `ask` they asked at Guarded and never ran in Plan, which cannot
 * approve anything. They now run without asking inside the Project and its
 * extra folders at every level, Plan included, as Octant's own file-read gate
 * for Claude Code does (maintainer decision, 2026-11-14); `external_directory`
 * asks for every other folder below Full access, and Plan refuses one.
 */
const PROJECT_READ_TOOLS = ["read", "glob", "grep", "list"] as const;

/**
 * OpenCode's subagents (`subagent` in its permission events, `task` in the
 * rules a person wrote under the older name) start without
 * asking at every level outside Plan, as OpenCode's own default agent starts
 * them, instead of following the level's catch-all ask (maintainer decision,
 * 2026-11-15). Starting one changes nothing by itself: a child session runs
 * under the same rules, and every edit, command or outside folder it asks
 * for reaches the person through the parent's approval path. Plan still
 * denies both. The person's own rules apply after these, so their deny of
 * `task` still holds.
 */
const OPENCODE_SUBAGENT_ALLOWS = ["task", "subagent"] as const;

/**
 * What Ask first and Accept edits allow without asking beyond file reads:
 * subagents, and every read-only tool Plan allows unasked, so a guarded level
 * is never stricter than Plan for a tool that only looks. Under the catch-all
 * `ask` the task list, code and language-server lookups and web reads asked at
 * these levels while Plan ran them (maintainer decision, 2026-11-25). Edits,
 * the shell and outside folders still follow the level; the person's own
 * rules come after these, so their ask or deny of one still holds, and the
 * web tools stay denied where the setup has them off.
 */
const GUARDED_LEVEL_ALLOWS = [...PLAN_READ_TOOLS, ...OPENCODE_SUBAGENT_ALLOWS] as const;

/**
 * Under Strict a guarded level allows only what it allowed before the
 * read-only tools joined the list: subagents. The task list, code lookups and
 * web reads keep asking there, since Strict is where Octant's own asks stay.
 */
function guardedLevelAllows(strict: boolean): ReadonlyArray<string> {
  return strict ? OPENCODE_SUBAGENT_ALLOWS : GUARDED_LEVEL_ALLOWS;
}

/**
 * OpenCode's own default agent refuses `.env` files but not their examples;
 * its rules come before Octant's, so the read allow above would otherwise
 * take that protection away. These sit with the level's allows, under the
 * person's own rules: a person's explicit deny of `.env.example`, or allow of
 * a `.env` file, still wins, as it would over OpenCode's own default.
 */
const OPENCODE_ENV_READ_RULES: ReadonlyArray<PermissionV2Rule> = [
  { action: "read", resource: "*.env", effect: "deny" },
  { action: "read", resource: "*.env.*", effect: "deny" },
  { action: "read", resource: "*.env.example", effect: "allow" },
];

/**
 * The read refusals that come after everything else, so no allow reopens
 * them: the host's protected files in force, which the host resolves and
 * passes in, refused as Octant's own file tools refuse them at the same
 * level. At Full access the secret-path refusals do not apply, as OpenCode
 * reads any file on its own, and only the provider sign-ins stay refused
 * (maintainer decision, 2026-11-15). A name pattern in that list arrives as
 * its whole folder and is refused as `folder/*`, since OpenCode's wildcards
 * cannot say a regular expression: stricter, never wider.
 */
export function openCodeProtectedReadRefusals(
  policy: ProviderExecutionPolicy,
  protectedPaths: OpenCodeProtectedPaths,
): ReadonlyArray<PermissionV2Rule> {
  const patterns = new Set<string>();
  const inForce =
    policy === "full-access" ? protectedPaths.atFullAccess : protectedPaths.belowFullAccess;
  for (const path of inForce) {
    patterns.add(path);
    patterns.add(`${path}/*`);
  }
  return [...patterns].flatMap((resource) =>
    (["read", "list"] as const).map((action) => ({ action, resource, effect: "deny" as const })),
  );
}

function splitModelId(value: string): { providerId: string; modelId: string } {
  const separator = value.indexOf("/");
  if (separator < 1 || separator === value.length - 1) {
    throw fail("invalid-configuration", "Provider model identity is invalid.");
  }
  return { providerId: value.slice(0, separator), modelId: value.slice(separator + 1) };
}

const SHELL_AND_SUBAGENT_DENY: PermissionV2Ruleset = [
  { action: "bash", resource: "*", effect: "deny" },
  { action: "shell", resource: "*", effect: "deny" },
  { action: "task", resource: "*", effect: "deny" },
  { action: "subagent", resource: "*", effect: "deny" },
];

/**
 * Maps Octant's approval posture onto OpenCode's agent permission ruleset.
 * Session create accepts no ruleset, so the process writes these rules into
 * its launch configuration, where OpenCode appends them after every agent's
 * built-in rules. The host also applies the last matching rule when a
 * permission request arrives: deny is rejected without asking, allow is
 * replied once without asking, and ask is surfaced.
 *
 * 2.0.22 names the shell `shell` and child agents `subagent`; the older
 * names `bash` and `task` stay denied too so neither spelling reopens what
 * the posture refuses.
 */
export function agentPermissionRules(
  policy: ProviderExecutionPolicy,
  mode: ThreadRoute,
  extraFolders: ReadonlyArray<string> = [],
  ownRules: ReadonlyArray<PermissionV2Rule> = [],
  protectedPaths: OpenCodeProtectedPaths = NO_PROTECTED_PATHS,
  platform: NodeJS.Platform = process.platform,
  strict = true,
  ownOutsideFolderRules: ReadonlyArray<PermissionV2Rule> = [],
): PermissionV2Ruleset {
  if (mode === THREAD_ROUTE.text && platform === "win32") {
    return [{ action: "*", resource: "*", effect: "deny" }];
  }
  let rules: PermissionV2Ruleset;
  if (policy === "full-access") {
    // Outside folders too, at Full access (maintainer decision, 2026-11-14).
    rules = [{ action: "*", resource: "*", effect: "allow" }];
  } else if (policy === "auto-accept-edits") {
    rules = [
      { action: "*", resource: "*", effect: "ask" },
      { action: "edit", resource: "*", effect: "allow" },
      ...guardedLevelAllows(strict).map((action) => ({
        action,
        resource: "*",
        effect: "allow" as const,
      })),
    ];
  } else if (policy === "approval-gated") {
    rules = [
      { action: "*", resource: "*", effect: "ask" },
      ...guardedLevelAllows(strict).map((action) => ({
        action,
        resource: "*",
        effect: "allow" as const,
      })),
    ];
  } else {
    rules = [
      { action: "*", resource: "*", effect: "ask" },
      ...PLAN_READ_TOOLS.map((action) => ({ action, resource: "*", effect: "allow" as const })),
      { action: "edit", resource: "*", effect: "deny" },
      ...SHELL_AND_SUBAGENT_DENY,
      { action: "external_directory", resource: "*", effect: "deny" },
    ];
  }
  const [base, ...posture] = rules;
  rules = [
    ...(base === undefined ? [] : [base]),
    ...PROJECT_READ_TOOLS.map((action) => ({ action, resource: "*", effect: "allow" as const })),
    ...posture,
  ];
  rules = insertBeforeFirstDeny(
    rules,
    [...OPENCODE_ENV_READ_RULES, ...ownRules],
    (rule) => rule.effect === "deny",
  );
  // Work follows the posture as Code does; only Plan denies the shell.
  return [
    ...rules,
    ...outsideFolderAllows(policy, extraFolders),
    ...ownOutsideFolderDenials(policy, ownOutsideFolderRules),
    ...openCodeProtectedReadRefusals(policy, protectedPaths),
  ];
}

/**
 * The folders outside the Project a session may reach. A Project's extra
 * folder is no outside directory: reaching it is allowed, and the posture's
 * own rules then decide reads, edits and commands there exactly as they do in
 * the bound directory. Full access reaches every folder, as OpenCode does on
 * its own; below it any other folder asks, and Plan, which cannot approve
 * anything, keeps its deny (maintainer decision, 2026-11-14). These come after
 * the person's own rules and the namespaced tool deny, whose `*_*` also
 * matches `external_directory`, and before the protected-file refusals.
 */
function outsideFolderAllows(
  policy: ProviderExecutionPolicy,
  extraFolders: ReadonlyArray<string>,
): ReadonlyArray<PermissionV2Rule> {
  if (policy === "full-access") {
    return [{ action: "external_directory", resource: "*", effect: "allow" }];
  }
  return [
    ...(policy === "plan"
      ? []
      : [{ action: "external_directory", resource: "*", effect: "ask" as const }]),
    ...extraFolderPatterns(extraFolders).map((resource) => ({
      action: "external_directory",
      resource,
      effect: "allow" as const,
    })),
  ];
}

/**
 * The person's own refusals of folders outside the Project, restated after
 * the level's outside-folder rules so they hold at every level, Full access
 * included: a person's deny is their own choice and only narrows. They were
 * dropped, so someone whose OpenCode configuration refuses a folder, or
 * refuses everything it does not allow, had that folder asked about or
 * allowed in Octant.
 *
 * The rules are replayed in the person's order from their first deny, since
 * OpenCode applies the last match (`Permission.evaluate` in the opencode
 * v2.4.1 binary: the agent's rules, then the session's, `findLast`). A later
 * allow or ask of theirs carves a folder back out of an earlier deny, so it
 * is replayed as the level's own answer for that folder: it ends the
 * person's refusal there and never opens more than the level does.
 */
function ownOutsideFolderDenials(
  policy: ProviderExecutionPolicy,
  ownRules: ReadonlyArray<PermissionV2Rule>,
): ReadonlyArray<PermissionV2Rule> {
  const first = ownRules.findIndex((rule) => rule.effect === "deny");
  if (first === -1) return [];
  const level = policy === "full-access" ? "allow" : policy === "plan" ? "deny" : "ask";
  return ownRules
    .slice(first)
    .map((rule) => (rule.effect === "deny" ? rule : { ...rule, effect: level }));
}

/**
 * The thread's attachments folder: read at every level, Plan included, and
 * written at none. These come after every other folder rule, so neither the
 * level's outside-folder answer nor an edit allow reopens a write there.
 */
function attachmentsFolderRules(
  readOnlyFolders: ReadonlyArray<string>,
): ReadonlyArray<PermissionV2Rule> {
  return readOnlyFolders.flatMap((folder) => [
    { action: "external_directory", resource: folder, effect: "allow" as const },
    { action: "external_directory", resource: `${folder}/*`, effect: "allow" as const },
    { action: "edit", resource: `${folder}/*`, effect: "deny" as const },
  ]);
}

/**
 * Puts the person's rules ahead of the posture's first deny, so they override
 * the level's allows and asks while every deny the posture holds still wins.
 */
function insertBeforeFirstDeny<T>(
  posture: ReadonlyArray<T>,
  own: ReadonlyArray<T>,
  isDeny: (rule: T) => boolean,
): T[] {
  if (own.length === 0) return [...posture];
  const at = posture.findIndex(isDeny);
  return at === -1 ? [...posture, ...own] : [...posture.slice(0, at), ...own, ...posture.slice(at)];
}

/** The folder itself and everything beneath it, in OpenCode's wildcard form. */
function extraFolderPatterns(extraFolders: ReadonlyArray<string>): ReadonlyArray<string> {
  return extraFolders.flatMap((folder) => [folder, `${folder}/*`]);
}

/**
 * The whole ruleset a process serves: the posture, then every namespaced tool
 * and skill denied, OpenCode's question tool allowed, then only this
 * connection's app-managed tool bridge allowed. These come after the
 * posture's catch-all so they still apply.
 */
export function sessionPermissionRules(
  policy: ProviderExecutionPolicy,
  mode: ThreadRoute,
  managedToolServerName?: string,
  extraFolders: ReadonlyArray<string> = [],
  ownSkills = false,
  own: OwnPermissions = NO_OWN_PERMISSIONS,
  protectedPaths: OpenCodeProtectedPaths = NO_PROTECTED_PATHS,
  readOnlyFolders: ReadonlyArray<string> = [],
  platform: NodeJS.Platform = process.platform,
  strict = true,
): PermissionV2Ruleset {
  if (mode === THREAD_ROUTE.text && platform === "win32") {
    const folderlessRules: PermissionV2Ruleset = [
      { action: "*", resource: "*", effect: "deny" },
      { action: "question", resource: "*", effect: "allow" },
    ];
    if (managedToolServerName !== undefined) {
      folderlessRules.push({
        action: `${managedToolServerName}_*`,
        resource: "*",
        effect: "allow",
      });
    }
    folderlessRules.push(...blockedToolDenials(own));
    return folderlessRules;
  }
  const rules: PermissionV2Ruleset = [
    ...agentPermissionRules(
      policy,
      mode,
      extraFolders,
      own.rules,
      protectedPaths,
      platform,
      strict,
      own.outsideFolderRules,
    ),
    ...(own.toolServers
      ? []
      : [
          { action: "*_*", resource: "*", effect: "deny" } as const,
          ...planServerAsks(own),
          ...outsideFolderAllows(policy, extraFolders),
          ...ownOutsideFolderDenials(policy, own.outsideFolderRules ?? []),
        ]),
    ...(own.webTools
      ? []
      : WEB_TOOLS.map((action) => ({ action, resource: "*", effect: "deny" }) as const)),
    ...(ownSkills
      ? (own.skillRules ?? [])
      : [{ action: "skill", resource: "*", effect: "deny" } as const]),
    // The question tool asks for this permission and then publishes a form,
    // which reaches the person as the thread's questionnaire. A question
    // changes nothing, so every posture allows it, Plan included, as
    // OpenCode's own default agent does; without this the posture's
    // catch-all would ask for permission to ask.
    { action: "question", resource: "*", effect: "allow" },
    ...attachmentsFolderRules(readOnlyFolders),
  ];
  if (managedToolServerName !== undefined) {
    rules.push({ action: `${managedToolServerName}_*`, resource: "*", effect: "allow" });
  }
  rules.push(...blockedToolDenials(own));
  return rules;
}

/**
 * Last matching rule for an action, or undefined for an action that
 * matches nothing, which the caller puts to the person as an approval.
 */
export function permissionEffect(
  rules: PermissionV2Ruleset,
  action: string,
): "allow" | "deny" | "ask" | undefined {
  let effect: "allow" | "deny" | "ask" | undefined;
  for (const rule of rules) {
    if (rule.resource !== "*") continue;
    if (!actionMatches(rule.action, action)) continue;
    effect = rule.effect;
  }
  return effect;
}

function actionMatches(pattern: string, action: string): boolean {
  const source = `^${pattern
    .split("*")
    .map((part) => part.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"))
    .join(".*")}$`;
  return new RegExp(source).test(action);
}

/**
 * The files one edit request names, resolved against the project root so
 * a relative resource and an absolute reported path compare equal. `*` stays
 * as is and admits one change to any file. A request naming nothing grants
 * nothing, so a change it would have covered fails closed.
 */
function editGrantFiles(properties: unknown, projectRoot: string): ReadonlyArray<string> {
  if (typeof properties !== "object" || properties === null) return [];
  const resources: unknown = Reflect.get(properties, "resources");
  if (!Array.isArray(resources)) return [];
  return resources.flatMap((resource: unknown) => {
    if (typeof resource !== "string" || resource.trim() === "") return [];
    return [resource === "*" ? "*" : resolve(projectRoot, resource)];
  });
}

/** Spends one grant for exactly this file; false when none is left. */
function spendEditGrant(state: SessionState, file: string): boolean {
  const at = state.unreportedEditGrants.indexOf(file);
  if (at === -1) return false;
  state.unreportedEditGrants.splice(at, 1);
  return true;
}

function textProperty(value: unknown, key: string): string {
  if (typeof value !== "object" || value === null || !Object.hasOwn(value, key)) return "";
  const field = Reflect.get(value, key);
  return typeof field === "string" ? field.trim() : "";
}

export function normalizeOpenCodeProbe(
  instanceId: ProviderInstanceId,
  health: { readonly version: string },
  providers: { readonly all: ReadonlyArray<Provider>; readonly connected: ReadonlyArray<string> },
  observedAt: string,
  tools: OpenCodeToolProof = { accepted: false, exclusive: false },
): ProviderProbeResult {
  const connected = new Set(providers.connected);
  const models = providers.all
    .filter((provider) => connected.has(provider.id))
    .flatMap((provider) =>
      Object.values(provider.models).map((model) => ({
        id: `${provider.id}/${model.id}` as never,
        displayName: model.name,
        source: "discovered" as const,
        verification: "verified" as const,
        ...(model.limit.context > 0 ? { contextLimit: model.limit.context } : {}),
        reasoning: model.capabilities.reasoning ? ("supported" as const) : ("unsupported" as const),
        inputModalities: openCodeInputModalities(model),
        // OpenCode reports per-model input capabilities as booleans, so image
        // support and its absence are both observed facts.
        imageInput: model.capabilities.input.image
          ? ("supported" as const)
          : ("unsupported" as const),
        // Variants are reported by OpenCode but not selectable through it here:
        // this driver creates a session and prompts with provider and model ids
        // only, never `modelOptionValues`. A declared option would save the
        // user's choice and drop it on the next turn, so nothing is declared
        // until the value reaches the prompt.
        options: [],
      })),
    );
  return decodeProviderProbeResult({
    instanceId,
    readiness: models.length > 0 ? "ready" : "unauthenticated",
    processState: "running",
    detectedVersion: health.version,
    models,
    capabilities: openCodeThreadCapabilities(models, tools),
    ...(models.length === 0 ? { message: "Authenticate OpenCode with a provider." } : {}),
    ...(models.length > 0 ? { lastSuccessfulProbeAt: observedAt as UtcTimestamp } : {}),
    observedAt: observedAt as UtcTimestamp,
  });
}

export function providerFailure(error: unknown): ProviderFailure {
  if (typeof error === "object" && error !== null && "category" in error && "message" in error) {
    try {
      return decodeProviderFailure(error);
    } catch {
      return fail("protocol", "OpenCode returned an invalid failure.");
    }
  }
  if (typeof error === "object" && error !== null && "status" in error && error.status === 401) {
    return fail("unauthenticated", "OpenCode provider authentication is required.", {
      reason: "authentication-required",
    });
  }
  return fail("provider-failed", "OpenCode request failed.");
}

const OPENCODE_PROCESS_LOST_MESSAGE = agentStoppedEarly("OpenCode");

type OpenCodeQuestionEvent = Extract<OpenCodeEvent, { readonly type: "question.v2.asked" }>;

/**
 * The questions a `form.created` carries, in the shape OpenCode's own
 * question event has, or undefined for any other form. OpenCode 2.0.22's
 * question tool asks through a form marked `metadata.kind: "question"` with
 * one field per question, keyed `q0`, `q1`, ... in order: the question as
 * the field's description, its header as the title, its choices as options,
 * and a multiselect field for a question that takes several answers (opencode
 * `packages/core/src/tool/plugin/question.ts` at v2.0.22 and v2.0.27). A form
 * that departs from that shape is not a question Octant can answer.
 */
export function openCodeQuestionForm(properties: unknown): OpenCodeQuestionEvent | undefined {
  if (typeof properties !== "object" || properties === null) return undefined;
  const form = (properties as { readonly form?: unknown }).form;
  if (typeof form !== "object" || form === null) return undefined;
  const { id, sessionID, metadata, fields } = form as {
    readonly id?: unknown;
    readonly sessionID?: unknown;
    readonly metadata?: { readonly kind?: unknown } | null;
    readonly fields?: unknown;
  };
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    typeof sessionID !== "string" ||
    sessionID.length === 0 ||
    metadata?.kind !== "question" ||
    !Array.isArray(fields) ||
    fields.length === 0
  ) {
    return undefined;
  }
  const questions: OpenCodeQuestionEvent["properties"]["questions"] = [];
  for (const [index, value] of fields.entries()) {
    if (typeof value !== "object" || value === null) return undefined;
    const field = value as {
      readonly key?: unknown;
      readonly type?: unknown;
      readonly title?: unknown;
      readonly description?: unknown;
      readonly options?: unknown;
      readonly custom?: unknown;
    };
    if (
      field.key !== `q${index}` ||
      (field.type !== "string" && field.type !== "multiselect") ||
      typeof field.description !== "string" ||
      !Array.isArray(field.options)
    ) {
      return undefined;
    }
    const options: Array<{ label: string; description: string }> = [];
    for (const option of field.options as ReadonlyArray<unknown>) {
      if (typeof option !== "object" || option === null) return undefined;
      const { label, description } = option as {
        readonly label?: unknown;
        readonly description?: unknown;
      };
      if (typeof label !== "string") return undefined;
      options.push({ label, description: typeof description === "string" ? description : "" });
    }
    questions.push({
      question: field.description,
      header: typeof field.title === "string" ? field.title : "",
      options,
      ...(field.type === "multiselect" ? { multiple: true } : {}),
      // A field that refuses a written answer says so; one that is silent
      // takes one, as the question tool's own default does.
      ...(field.custom === false ? { custom: false } : {}),
    });
  }
  return { id, type: "question.v2.asked", properties: { id, sessionID, questions } };
}

/**
 * The session a `session.deleted` names. The SDK event carries it as
 * `properties.info.id`; the 2.0.22 wire shape also carries `sessionID`, read
 * when the record is absent so either spelling resolves to the same id.
 */
function removedSessionId(event: OpenCodeEvent): string | undefined {
  const properties = event.properties;
  const info =
    typeof properties === "object" && properties !== null
      ? Reflect.get(properties, "info")
      : undefined;
  const removed = textProperty(info, "id") || textProperty(properties, "sessionID");
  return removed === "" ? undefined : removed;
}

export function sourceSessionId(event: OpenCodeEvent): string | undefined {
  const properties = event.properties as {
    readonly sessionID?: unknown;
    readonly form?: { readonly sessionID?: unknown };
  };
  if (typeof properties.sessionID === "string" && properties.sessionID.length > 0)
    return properties.sessionID;
  // 2.0.22 publishes `form.created` with the session inside the form.
  const formSession = properties.form?.sessionID;
  if (typeof formSession === "string" && formSession.length > 0) return formSession;
  // Earlier runtimes put the session identity inside the message or part.
  const nested =
    event.type === "message.part.updated"
      ? event.properties.part?.sessionID
      : event.type === "message.updated"
        ? event.properties.info?.sessionID
        : undefined;
  return typeof nested === "string" && nested.length > 0 ? nested : undefined;
}

export function isTerminalEvent(event: ProviderRuntimeEvent): boolean {
  return event.kind === "completed" || event.kind === "interrupted" || event.kind === "failed";
}
