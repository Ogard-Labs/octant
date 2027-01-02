import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { type FolderBoundRoute, type ThreadStream } from "@octant/contracts/thread-route";
import { isDeepStrictEqual } from "node:util";
import { activeSandboxPolicy } from "../process/sandboxRuntimePolicy";
import {
  decodeNativeHarnessContextRemaining,
  WEB_SEARCH_TOOL_DEFINITION,
  OCTANT_ASK_USER_TOOL,
  type AgentRun,
  type AgentRunAuthority,
  type ThreadWithoutFolder,
  type Thread,
  type ThreadWithCheckout,
  type ContextSubjectRef,
  type NativeHarnessCommandHost,
  type NativeHarnessContextRemaining,
  type NativeHarnessSlotCandidate,
  type ThreadRoute,
  type ProjectId,
  type ProviderExecutionPolicy,
  type ProviderInstanceId,
  type ToolActionAuthority,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import { decideHarnessProviderSearch, type ProviderOwnSearchOrigin } from "@octant/domain";
import { hasKnownContextWindow } from "@octant/domain/context-policy";
import {
  type ForgeShellChange,
  forgeShellChanges,
  type ForgeShellChangeAllowedBy,
  type ForgeShellHardLine,
} from "@octant/domain/forge-shell-change-policy";
import { attributeProjectPush, type ThreadProjectForge } from "../shield/runtimeForgeChanges";
import { admitNativeHarnessForgeCommand } from "./nativeHarnessForgeCommand";
import { admitNativeHarnessTool, approvalShowsWhole } from "./nativeHarnessToolAdmission";
import { shieldCallFromHarness } from "@octant/domain/shield-judge-policy";
import { remoteHostsNamedBy, type ShieldServerRule } from "@octant/domain/shield-server-policy";
import {
  nativeHarnessResultTaintsThread,
  outsideContentRefusesDelegation,
} from "@octant/domain/untrusted-content-policy";
import type { ShieldReviewPort } from "../shield/octantShield";
import {
  clampChildThreadEgressPolicy,
  materializeHarnessToolNetwork,
  resolveDefaultThreadEgressPolicy,
} from "../process/threadEgressPolicy";
import { ToolCallAuthorityService } from "../toolCallAuthorityService";
import type { ContextHarnessService } from "../context/contextHarnessService";
import type {
  ExternalContentIngestionResult,
  RecordExternalContentIngestionInput,
} from "../context/externalContentIngestionStore";
import type { GoalService } from "../goal/goalService";
import type { AppManagedToolSet, QuestionFileSupport } from "../providers/appManagedToolSet";
import { isProtectedPathOnServer } from "../process/secretGuard";
import { taintAppManagedToolResults } from "../providers/appManagedToolTaint";
import type { NativeHarnessAuthority } from "./nativeHarnessAuthority";
import {
  NativeHarnessFileSystem,
  type NativeHarnessFileSystemPort,
} from "./nativeHarnessFileSystem";
import { createNativeHarnessGoalPort } from "./nativeHarnessGoal";
import {
  createThreadJournalLookup,
  type NativeHarnessJournaledSession,
} from "./nativeHarnessJournalLookup";
import type { NativeHarnessTranscriptStore } from "./nativeHarnessTranscriptStore";
import type {
  NativeHarnessApprovalAsk,
  NativeHarnessApprovalStore,
  NativeHarnessCommandApprovalOutcome,
} from "./nativeHarnessApprovals";
import type { ToolEgressCallConfirmation } from "./nativeHarnessEgressRules";
import type { NativeHarnessQuestionStore } from "./nativeHarnessQuestions";
import type { NativeHarnessSessionStore } from "./nativeHarnessSessionStore";
import { createNativeHarnessTodoPort } from "./nativeHarnessTodo";
import {
  createNativeHarnessTools,
  shellRunNeverStarted,
  withheldShellRun,
  type NativeHarnessShellPort,
  type NativeHarnessShellRun,
  type NativeHarnessSkillPort,
  type NativeHarnessCommandLimits,
  type NativeHarnessToolPorts,
} from "./nativeHarnessTools";
import type { NativeHarnessProviderSearchGrants } from "./nativeHarnessEndpointRegistry";

/** Where a Full access tag is journaled, and whose earlier reads count toward it. */
interface SecretEgressTagScope {
  readonly threadId: string;
  readonly readerThreadIds: ReadonlyArray<string>;
}

export interface NativeHarnessCompositionOptions {
  readonly authority: NativeHarnessAuthority;
  /** External leads receive the question tool alone, through their own managed transport. */
  readonly externalQuestionSupport?: (thread: Thread) => QuestionFileSupport | undefined;
  readonly isHarnessProvider: (providerInstanceId: ProviderInstanceId) => boolean;
  /**
   * Whether a model takes image input, as its provider reports it. Absent, or
   * false for the session's model, `read` refuses an image.
   */
  readonly readsImages?: (model: {
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: string;
  }) => boolean;
  /** Where the lead's task list is kept; absent, the lead has no `todo-write`. */
  readonly tasks?: Pick<NativeHarnessSessionStore, "replaceTasks">;
  /** The thread goal a lead reads and checks; absent on a host without goals. */
  readonly goals?: Pick<GoalService, "read" | "execute" | "codeFileChangeSequence">;
  /** Work and Code: the sandboxed shell. */
  readonly shell?: NativeHarnessShellPort;
  /**
   * Work and Code: the same sandboxed shell with the network closed at the OS, for
   * a child that holds no network authority. Without it such a child gets no
   * shell, because the ordinary one can reach the network.
   */
  readonly offlineShell?: NativeHarnessShellPort;
  /**
   * Work and Code: the sandboxed shell on `proxied` network, whose commands reach
   * only the hosts the scope's egress rules name. With it, each command runs
   * on the network its thread's live posture resolves: approval-gated and
   * auto-accept-edits on `proxied`, Full access on `shell`, anything else on
   * `offlineShell`. Without it every networked command runs on `shell`, as it
   * did before the rules existed.
   */
  readonly proxiedShell?: (scope: HarnessEgressScope) => NativeHarnessShellPort;
  /**
   * Work and Code: the shell a Full access command runs on, outside Octant's OS
   * sandbox with the network open, as Full access runs in the providers' own
   * apps. Chosen per command with `proxiedShell`, so a posture lowered
   * mid-turn puts the next command back in the sandbox. Without it Full
   * access runs on `shell`.
   */
  readonly fullAccessShell?: NativeHarnessShellPort;
  /** Uses the authorized Project, never a command's working directory. */
  readonly fullAccessCodeShell?: (projectId: string) => NativeHarnessShellPort;
  /**
   * Why this host refuses a folder or checkout thread's command at the level it
   * runs at, read for each command, or undefined when it may run: on a host
   * whose shell runs with no Octant sandbox, a command under Strict or with
   * the sandbox kept. Absent, nothing is refused here.
   */
  readonly hostCommandRefusal?: (input: {
    readonly threadId: string;
    readonly executionPolicy: ProviderExecutionPolicy | undefined;
  }) => string | undefined;
  /**
   * Journals a command that reached a server over `ssh`, with its host and
   * how it ended, at every level. `unavailable` means the record could not
   * be kept, and the command's output is withheld as an unmarked result is.
   */
  readonly recordRemoteCommand?: (input: {
    readonly threadId: string;
    readonly command: string;
    readonly status: NativeHarnessShellRun["status"];
    readonly exitCode?: number | undefined;
  }) => "recorded" | "not-remote" | "unavailable";
  /**
   * Pushes and pull-request changes a command makes. Every one the shell
   * runs is journaled under the thread. Below Full access recognizable
   * writes use the structured tools; at Full access a force-push, with or
   * without a lease, a push to another thread's branch, and a merge
   * where the person turned the Project's Agents may merge switch off are
   * refused before they run and journaled as refused. `record`
   * answering `unavailable` withholds the output, as an unmarked result is.
   */
  readonly forgeChanges?: {
    readonly projectForge?: ThreadProjectForge;
    /**
     * The thread's own delivery branch, the branches other threads of its
     * repository work on, and whether its Project lets agents merge (absent
     * reads as off).
     */
    readonly branches: (threadId: string) => {
      readonly ownBranch?: string | undefined;
      readonly otherThreadBranches: ReadonlyArray<string>;
      readonly agentsMayMerge?: boolean | undefined;
      /** Whether it is a checkout thread, whose Project has the Agents may merge switch. */
      readonly checkoutThread?: boolean | undefined;
    };
    readonly record: (input: {
      readonly threadId: string;
      readonly changes: ReadonlyArray<ForgeShellChange>;
      readonly outcome: "refused" | "ran";
      readonly hardLine?: ForgeShellHardLine | undefined;
      /** Who let a change that ran through: absent on a refusal. */
      readonly allowedBy?: ForgeShellChangeAllowedBy | undefined;
      readonly command: string;
      readonly exitCode?: number | undefined;
    }) => "recorded" | "no-change" | "unavailable";
  };
  /**
   * The secret guard's list in force: whether a path the agent wrote is one it
   * protects. With it the Watcher flags a call that names a protected path,
   * at every level, as a journaled label that never blocks.
   */
  readonly protectedSecretPath?: (path: string) => boolean;
  /**
   * Tags a Full access command Shield does not judge when it sends something
   * off the computer after reaching for a secret. `unavailable` means the tag
   * could not be kept, and the command's output is withheld as an unmarked
   * result is; the command itself is never stopped.
   */
  readonly tagSecretEgress?: (input: {
    /** Where the tag is journaled: the thread the person reviews. */
    readonly threadId: string;
    /** Whose earlier reads count: the thread, and a child run that ran the command. */
    readonly readerThreadIds: ReadonlyArray<string>;
    readonly command: string;
    readonly workingDirectory: string;
  }) => "recorded" | "not-tagged" | "unavailable";
  /**
   * A checkout thread's access posture now, as the window running it holds it and
   * clamped to its running turn's, or nothing for a thread that is not one.
   * Without a window it is the stored posture clamped to the running turn's.
   */
  readonly readCodeExecutionPolicy?: (
    threadId: string,
    windowId?: string,
  ) => ProviderExecutionPolicy | undefined;
  /**
   * A folder thread's posture now: its running turn's level, or nothing when no
   * turn runs. A folder thread's commands run on the network it resolves, as a
   * checkout thread's do; without a turn they run offline.
   */
  readonly readWorkExecutionPolicy?: (threadId: string) => ProviderExecutionPolicy | undefined;
  /**
   * Whether a thread opted into the sandbox at Full access: with it, a Full
   * access thread's egress stays proxied, so its commands run on the confined
   * shell while approvals stay answered allow.
   */
  readonly readFullAccessSandbox?: (threadId: string) => boolean;
  /**
   * Whether Strict is on for a thread now (`createStrictResolver`), read each
   * time a decision is made. Absent reads as Strict.
   */
  readonly readStrict?: (threadId: string) => boolean;
  /**
   * The web search a turn may use, resolved each time a turn's tools are
   * composed: its backing endpoint is a live setting, not a startup fact.
   */
  readonly resolveWebSearch?: () => NativeHarnessToolPorts["webSearch"];
  readonly webFetch?: NativeHarnessToolPorts["webFetch"];
  readonly contextHarness?: Pick<ContextHarnessService, "inspect">;
  /**
   * Where a thread's harness conversation is journaled, read back by
   * `journal-lookup`. Each mode continues one harness session across turns,
   * so each resolves the session its running turn uses from the thread's own
   * journal: a text thread's attempts, a folder thread's turns, a checkout thread's
   * `provider-session-ready`.
   */
  readonly journal?: {
    readonly transcripts: Pick<NativeHarnessTranscriptStore, "load">;
    readonly latestFolderlessSession: (
      threadId: Thread["id"],
    ) => NativeHarnessJournaledSession | undefined;
    readonly latestWorkSession: (
      threadId: Thread["id"],
    ) => NativeHarnessJournaledSession | undefined;
    readonly latestCodeSession: (
      threadId: Thread["id"],
    ) => NativeHarnessJournaledSession | undefined;
  };
  /**
   * The advisor behind `second-opinion` for a lead thread; absent on a host
   * that cannot reach one, where the tool is simply not offered.
   */
  readonly secondOpinion?: (scope: {
    readonly threadId: string;
    readonly mode: ThreadRoute;
    readonly projectId?: ProjectId | undefined;
    readonly lead: NativeHarnessSlotCandidate;
  }) => NonNullable<NativeHarnessToolPorts["secondOpinion"]>;
  /**
   * The skills effective for a lead thread, behind `skill`; absent on a host
   * that cannot resolve them, where the tool is not offered.
   */
  readonly skills?: (scope: {
    readonly mode: ThreadRoute;
    readonly threadId: string;
    readonly projectId: ProjectId | null;
    readonly threadVersion: number;
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: Thread["modelId"];
  }) => NativeHarnessSkillPort;
  readonly hostId: ToolActionAuthority["hostId"];
  readonly readThreadTaint: (threadId: string) => boolean;
  /**
   * What decides whether a turn may offer the provider's own web search: the
   * endpoint's search origin and whether Octant's own search has an eligible
   * backend. The web search data policy is not among them: it governs only
   * Octant's own backends. Absent offers none.
   */
  readonly providerWebSearchFacts?: (providerInstanceId: ProviderInstanceId) =>
    | {
        readonly origin: ProviderOwnSearchOrigin | undefined;
        readonly webSearchReady: boolean;
      }
    | undefined;
  /**
   * Where a turn's grant is kept decidable for the session it is sent on, so
   * the session's loop can ask again before each request, for whichever
   * endpoint the request goes to. Absent, the grant sent with the turn stands.
   */
  readonly providerSearchGrants?: Pick<NativeHarnessProviderSearchGrants, "track">;
  /** A command's time and output limits as Settings has them, read as each command starts. */
  readonly commandLimits?: (() => NativeHarnessCommandLimits) | undefined;
  /** Questions to the person; absent on a host with no surface to answer them. */
  readonly questions?: Pick<NativeHarnessQuestionStore, "ask">;
  /** Where each lead tool call is noted while its turn runs. */
  readonly activity?: Pick<NativeHarnessSessionStore, "noteToolCall" | "deliverSteering">;
  readonly approvals?: Pick<NativeHarnessApprovalStore, "ask"> &
    Partial<Pick<NativeHarnessApprovalStore, "askCommand" | "recordReviewed" | "remembers">>;
  /**
   * Octant Shield, which answers a folder or checkout thread's prompts at Auto when it is
   * the thread's reviewer. Absent, or answering nothing for a thread, the
   * person is asked as before.
   */
  readonly shield?: ShieldReviewPort;
  /**
   * The hosts a marked checkout thread's command confirmation lists: its thread
   * and Project rules, and its open proposals. Absent, a marked thread's
   * proxied command reaches no host.
   */
  readonly commandHosts?: (threadId: string) => ReadonlyArray<NativeHarnessCommandHost>;
  readonly childInteractions?: (run: AgentRun) => NativeHarnessChildInteractions;
  readonly isChildAuthorityCurrent: (run: AgentRun) => boolean;
  readonly recordExternalContentIngestion: (
    input: RecordExternalContentIngestionInput,
  ) => ExternalContentIngestionResult;
  readonly uuid: () => string;
  readonly clock: () => string;
}

/**
 * How a child asks its parent's person. `approveCommand` asks for a command
 * that runs through the parent's egress rules while they are suspended, and
 * lists the hosts it may reach; the outcome carries the hosts the person
 * ticked.
 */
export type NativeHarnessChildInteractions = Pick<
  NativeHarnessToolPorts,
  "approvals" | "askUser"
> & {
  readonly approveCommand?: (
    input: Parameters<NonNullable<NativeHarnessToolPorts["approvals"]>>[0] & {
      readonly commandHosts: ReadonlyArray<NativeHarnessCommandHost>;
    },
  ) => Promise<NativeHarnessCommandApprovalOutcome>;
  /** Asks for one act of an Octant tool the child was offered; nothing is remembered. */
  readonly askTool?: (input: {
    readonly summary: string;
    readonly approvalClass: string;
    readonly signal?: AbortSignal | undefined;
  }) => Promise<"approved" | "denied" | "cancelled">;
};
/** Whose egress rules a proxied command runs under: a child runs under its parent's. */
export interface HarnessEgressScope {
  readonly threadId: string;
  readonly projectId: string;
  readonly parentThreadId?: string;
}

/**
 * Makes a server Project's file tools for one thread. `fullAccess` reads
 * whether the thread is at Full access at the time of each call.
 */
export type ServerFileTools = (level: {
  readonly fullAccess: () => boolean;
}) => NativeHarnessFileSystemPort;

/**
 * Whether two authorities say the same. Decoding a request puts its fields in
 * the schema's order, so their text differed while nothing had changed.
 */
function sameAuthority(left: ToolActionAuthority, right: ToolActionAuthority): boolean {
  const plain = (authority: ToolActionAuthority): unknown => JSON.parse(JSON.stringify(authority));
  return isDeepStrictEqual(plain(left), plain(right));
}

/** A command the thread's own rules let through, or why they did not. */
export type PreparedThreadCommand =
  | { readonly status: "refused"; readonly reason: string; readonly message?: string }
  | {
      readonly status: "admitted";
      readonly callId: string;
      readonly confirmedHosts?: ToolEgressCallConfirmation;
      readonly admitStart: () => boolean;
      readonly finish: (input: {
        readonly started: boolean;
        readonly exitCode?: number;
      }) => "recorded" | "no-change" | "unavailable" | undefined;
    };

export interface NativeHarnessComposition {
  /** Ordinary admission for a fixed Code command; does not execute it or return credentials. */
  readonly prepareCheckoutCommand: (input: {
    readonly thread: ThreadWithCheckout;
    readonly checkoutRoot: string;
    readonly extraFolders?: ReadonlyArray<string>;
    readonly windowId: string;
    readonly command: string;
    /** What the host adds to the command, in its own words, for whoever approves it. */
    readonly hostNote?: string;
    readonly signal?: AbortSignal;
  }) => Promise<PreparedThreadCommand>;
  /** The same for a folder thread's running turn. */
  readonly prepareFolderCommand: (input: {
    readonly thread: ThreadWithFolderGrant;
    readonly projectRoot: string;
    readonly extraFolders?: ReadonlyArray<string>;
    readonly command: string;
    readonly hostNote?: string;
    readonly signal?: AbortSignal;
  }) => Promise<PreparedThreadCommand>;
  /** The same for an attended Code child run's host-run command (such as `run-with-secret`). */
  readonly prepareChildCommand?: (input: {
    readonly run: AgentRun;
    readonly authority: AgentRunAuthority;
    readonly command: string;
    readonly hostNote?: string;
    readonly signal?: AbortSignal;
  }) => Promise<PreparedThreadCommand>;
  readonly forFolderlessThread: (input: {
    readonly thread: ThreadWithoutFolder;
    readonly windowId: string;
    /**
     * The thread is a Side Chat sidecar. It is a side conversation about one
     * source thread, so it gets no task list, goal, or question: those belong
     * to the lead of a thread the person is steering. Its Chat wiring withholds
     * `octant_agents` for the same reason.
     */
    readonly sideChat?: boolean;
  }) => AppManagedToolSet | undefined;
  readonly forWork: (input: {
    readonly thread: ThreadWithFolderGrant;
    readonly projectRoot: string;
    /** The Project's extra folders, which the file tools treat as the root. */
    readonly extraFolders?: ReadonlyArray<string>;
    readonly windowId: string;
  }) => AppManagedToolSet | undefined;
  /** A runtime running on the server gets only the managed question, with no local file tools. */
  readonly forPlacedCode: (thread: ThreadWithCheckout) => AppManagedToolSet | undefined;
  readonly forCode: (input: {
    readonly thread: ThreadWithCheckout;
    readonly checkoutRoot: string;
    /** The Project's extra folders, which the file tools treat as the checkout. */
    readonly extraFolders?: ReadonlyArray<string>;
    readonly windowId: string;
    /**
     * The credential values the turn resolved. A lookup redacts them from
     * what it returns; without them the lead is not offered `journal-lookup`.
     */
    readonly secrets?: ReadonlyArray<string>;
    /** Language-server errors checked after a successful `write`, `edit`, or `editFiles`. */
    readonly editDiagnostics?: NativeHarnessToolPorts["editDiagnostics"];
  }) => AppManagedToolSet | undefined;
  /**
   * A checkout thread's tools in a server Project: the same tools as `forCode`,
   * with the file tools and shell on the server and no delegation. Every
   * command there asks the level's approver, with no remembered approval.
   */
  readonly forServerCode: (input: {
    readonly thread: ThreadWithCheckout;
    /**
     * The file tools on the server, made with the thread's Full access
     * reader so they follow the level on every call, as `forCode`'s do.
     */
    readonly filesystem: ServerFileTools;
    readonly shell: NativeHarnessShellPort;
    readonly windowId: string;
    readonly secrets?: ReadonlyArray<string>;
    /** The server's registered record now, whose profile caps Shield there. */
    readonly server: () => ShieldServerRule | undefined;
  }) => AppManagedToolSet | undefined;
  /**
   * A folder thread's tools in a server Project: the same tools as `forWork`,
   * with the file tools and shell on the server and no delegation. Every
   * command there asks the level's approver, with no remembered approval.
   */
  readonly forServerWork: (input: {
    readonly thread: ThreadWithFolderGrant;
    /** As `forServerCode`'s, with the folder thread's Full access reader. */
    readonly filesystem: ServerFileTools;
    readonly shell: NativeHarnessShellPort;
    /** The server's registered record now, whose profile caps Shield there. */
    readonly server: () => ShieldServerRule | undefined;
  }) => AppManagedToolSet | undefined;
  readonly forAgentRun: (input: {
    readonly run: AgentRun;
    readonly authority: AgentRunAuthority;
    readonly projectRoot: string;
  }) => AppManagedToolSet | undefined;
  /**
   * Posture-, sandbox-, Strict-, and egress-aware shell for a checkout thread's
   * host-run commands (such as `octant_report_finished` proof checks).
   */
  readonly shellForCode: (input: {
    readonly windowId: string;
    readonly threadId: string;
    readonly projectId: string;
  }) => NativeHarnessShellPort | undefined;
  /**
   * Posture-, sandbox-, Strict-, and egress-aware shell for a folder thread's
   * host-run commands (such as `octant_report_finished` proof checks).
   */
  readonly shellForWork: (input: {
    readonly threadId: string;
    readonly projectId: string;
  }) => NativeHarnessShellPort | undefined;
  /**
   * Clamped, egress-, Strict-, and forge-guarded shell for a Code child run's
   * host-run commands (such as `octant_credential run-with-secret`).
   */
  readonly shellForChild?: (input: {
    readonly run: AgentRun;
    readonly authority: AgentRunAuthority;
  }) => NativeHarnessShellPort | undefined;
}

/**
 * Composes the harness tool set for one thread in one mode. The mode decides
 * the root and the ports; the catalog decides which tools exist in that mode;
 * the authority service decides each call. A result that brings in outside
 * content taints the thread before it reaches the next model turn; local
 * reads, searches, edits, and commands do not.
 */
export function createNativeHarnessComposition(
  options: NativeHarnessCompositionOptions,
): NativeHarnessComposition {
  const resultTaintsThread = (call: { readonly name: string }) =>
    nativeHarnessResultTaintsThread({ toolName: call.name });
  const contextRemaining =
    options.contextHarness === undefined
      ? undefined
      : (subject: ContextSubjectRef) => (): NativeHarnessContextRemaining | undefined => {
          try {
            const snapshot = options.contextHarness!.inspect(subject);
            // The planner's emergency estimate is not the model's window.
            // Telling the lead how little of it is left would make it wrap up
            // work the model has room for, so it gets no figure at all.
            if (!hasKnownContextWindow(snapshot.modelLimits)) return undefined;
            const plan = snapshot.next.plan;
            const used = Math.min(plan.plannedInputTokens, plan.safeInputBudget);
            return decodeNativeHarnessContextRemaining({
              safeInputBudgetTokens: plan.safeInputBudget,
              usedTokens: used,
              remainingTokens: plan.safeInputBudget - used,
              confidence: snapshot.modelLimits.confidence,
              source: "capacity-planner",
              measuredAt: snapshot.snapshotAt,
            });
          } catch {
            return undefined;
          }
        };
  /**
   * The advisor sees only the question the lead writes, so under Strict below
   * Full access a thread that has taken in outside content cannot send it: the
   * page's own words would reach another model with nothing to mark them, the
   * rule delegation follows. At Full access and outside Strict, outside
   * content never refuses it.
   */
  const secondOpinion = (scope: {
    readonly threadId: string;
    readonly mode: ThreadRoute;
    readonly projectId?: ProjectId | undefined;
    readonly lead: NativeHarnessSlotCandidate;
    readonly fullAccess: () => boolean;
  }): Pick<NativeHarnessToolPorts, "secondOpinion"> => {
    const advisor = options.secondOpinion?.({
      threadId: scope.threadId,
      mode: scope.mode,
      projectId: scope.projectId,
      lead: scope.lead,
    });
    return advisor === undefined
      ? {}
      : {
          secondOpinion: async (input) =>
            outsideContentRefusesDelegation({
              externalContentIngested: options.readThreadTaint(scope.threadId),
              fullAccessThread: scope.fullAccess(),
              strict: options.readStrict?.(scope.threadId) ?? true,
            })
              ? {
                  refused: "second-opinion-tainted",
                  message:
                    "This thread has read outside content, so it cannot send a question to another model.",
                }
              : advisor(input),
        };
  };
  /** The lead's room left, read from its own thread in whichever mode it runs. */
  const contextRemainingFor = (
    aggregateType: ThreadStream,
    threadId: string,
  ): Pick<NativeHarnessToolPorts, "contextRemaining"> =>
    contextRemaining === undefined
      ? {}
      : {
          contextRemaining: contextRemaining({
            aggregateType: aggregateType as never,
            aggregateId: threadId as never,
          }),
        };
  const webPorts = (): Pick<NativeHarnessToolPorts, "webFetch" | "webSearch"> => {
    const webSearch = options.resolveWebSearch?.();
    return {
      ...(options.webFetch === undefined ? {} : { webFetch: options.webFetch }),
      ...(webSearch === undefined ? {} : { webSearch }),
    };
  };
  const shared = (threadId: string): NativeHarnessToolPorts => ({
    ...(options.tasks === undefined
      ? {}
      : { todo: createNativeHarnessTodoPort({ sessions: options.tasks, threadId }) }),
    ...(options.goals === undefined
      ? {}
      : {
          goal: createNativeHarnessGoalPort({ goals: options.goals, threadId, uuid: options.uuid }),
        }),
  });
  /**
   * The turn's grant of the provider's own search, decided each time it is
   * read: the turn runner reads it when it sends the turn, after the turn's
   * context is prepared and any owed outside-content mark is settled, so the
   * taint and level it is decided on are the ones the first request carries.
   * Reading it also tracks the session, so its loop asks again before each
   * later request: the endpoint's origin, the thread's taint, and its level
   * are read again then, for the endpoint that request goes to.
   */
  const withProviderSearch = (
    tools: AppManagedToolSet,
    input: {
      readonly providerInstanceId: ProviderInstanceId;
      readonly threadId: string;
      readonly research: boolean;
      readonly routing: ThreadWithoutFolder["researchRouting"];
      /** Read with the grant, since a turn's level can change before it is sent. */
      readonly fullAccess: () => boolean;
    },
  ): AppManagedToolSet => {
    if (options.providerWebSearchFacts === undefined) return tools;
    const readFacts = options.providerWebSearchFacts;
    const decideFor = (providerInstanceId: ProviderInstanceId) => {
      const facts = readFacts(providerInstanceId);
      return facts === undefined
        ? undefined
        : decideHarnessProviderSearch({
            research: input.research,
            routing: input.routing,
            ...facts,
            tainted: options.readThreadTaint(input.threadId),
            fullAccess: input.fullAccess(),
            strict: options.readStrict?.(input.threadId) ?? true,
          });
    };
    return {
      ...tools,
      providerWebSearch: (sessionId) => {
        options.providerSearchGrants?.track(
          sessionId,
          decideFor,
          tools.definitions.find((tool) => tool.name === WEB_SEARCH_TOOL_DEFINITION.name),
        );
        return decideFor(input.providerInstanceId);
      },
    };
  };
  const compose = (input: {
    readonly threadId: string;
    readonly mode: ThreadRoute;
    readonly ports: NativeHarnessToolPorts;
    readonly executionPolicy?: ProviderExecutionPolicy;
    readonly turnExecutionPolicy?: () => ProviderExecutionPolicy | undefined;
    /** The Watcher's reading of the list, for a thread whose paths are a server's. */
    readonly protectedSecretPath?: (path: string) => boolean;
  }): AppManagedToolSet =>
    taintAppManagedToolResults({
      tools: createNativeHarnessTools({
        threadId: input.threadId,
        mode: input.mode,
        ...(input.executionPolicy === undefined ? {} : { executionPolicy: input.executionPolicy }),
        ...(input.turnExecutionPolicy === undefined
          ? {}
          : { resolveTurnExecutionPolicy: input.turnExecutionPolicy }),
        authority: options.authority.service,
        resolveAuthority: () => options.authority.resolve(input.threadId, input.mode),
        ports: input.ports,
        uuid: options.uuid,
        commandLimits: options.commandLimits,
        ...(options.activity === undefined
          ? {}
          : { observe: (call) => options.activity?.noteToolCall(input.threadId, call) }),
      }),
      threadId: input.threadId,
      recordExternalContentIngestion: options.recordExternalContentIngestion,
      uuid: options.uuid,
      resultTaintsThread,
      ...(input.protectedSecretPath !== undefined
        ? { protectedSecretPath: input.protectedSecretPath }
        : options.protectedSecretPath === undefined
          ? {}
          : { protectedSecretPath: options.protectedSecretPath }),
    });
  const leadOf = (thread: {
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: string;
  }): NativeHarnessSlotCandidate => ({
    hostId: options.hostId as never,
    providerInstanceId: thread.providerInstanceId,
    modelId: thread.modelId as never,
  });
  /**
   * Hosts a person confirmed for one command, held from the answer until the
   * shell starts that command's launch, which takes them out, or until the
   * call ends without running one (a check that stopped first). They are
   * keyed by the call's own id, which no other call has.
   */
  const confirmedCommandHosts = new Map<string, ToolEgressCallConfirmation>();
  /**
   * The servers the person let each thread connect to, held for the host's
   * lifetime. A remembered approval never covers the first connection to a
   * host: that one asks, naming the host, so the person sees each new server
   * a thread reaches. A restart forgets them, which only asks again.
   */
  const connectedHosts = new Map<string, Set<string>>();
  const approvalStore = options.approvals;
  // Reuse the same admitted ask, without exposing any of the harness's other
  // tools. The external name also lets a resumed session keep its starting catalog.
  const externalQuestion = (thread: Thread, mode: ThreadRoute): AppManagedToolSet | undefined => {
    const questions = options.questions;
    const support = () => options.externalQuestionSupport?.(thread);
    if (!questions || !support()) return undefined;
    const tools = compose({
      mode,
      threadId: String(thread.id),
      ports: {
        askUser: (input) => {
          const current = support();
          if (current === undefined) return Promise.resolve({ status: "cancelled" as const });
          return questions.ask({
            ...input,
            threadId: String(thread.id),
            projectId: thread.projectId,
            mode,
            lead: leadOf(thread),
            filesCurrent: () => support() !== undefined,
            readsImages: () => support()?.readsImages === true,
            ...(current.imageMediaTypes === undefined
              ? {}
              : { imageMediaTypes: current.imageMediaTypes }),
          });
        },
      },
    });
    const ask = tools.definitions.find((tool) => tool.name === "ask-user");
    if (ask === undefined) return undefined;
    return {
      definitions: [{ ...ask, name: OCTANT_ASK_USER_TOOL }],
      questionFileSupport: support,
      execute: (call) =>
        call.name === OCTANT_ASK_USER_TOOL && support() !== undefined
          ? tools.execute({ ...call, name: "ask-user" })
          : Promise.resolve({ result: { error: "tool-unavailable" }, isError: true }),
    };
  };
  const askUserFor = (scope: {
    readonly parentThreadId: string;
    readonly mode: ThreadRoute;
    readonly projectId?: ProjectId | undefined;
    readonly lead: NativeHarnessSlotCandidate;
    /** The window a checkout turn runs in, whose grant its commands' network follows. */
    readonly windowId?: string;
    /**
     * A folder thread's Project folder or a checkout thread's checkout, the root
     * Octant Shield judges its calls against.
     */
    readonly boundRoot?: string;
    /** The Project's extra folders, which Shield judges as it judges the root. */
    readonly extraRoots?: ReadonlyArray<string> | undefined;
    /**
     * Commands run with no sandbox, on a server: a remembered approval for
     * commands was given for ones inside this host's sandbox, so each one
     * asks again. The bound root is then the server's, so Shield reads
     * nothing at that path on this host, and judges the call by that server's
     * profile, read each call. What it read there counts as outside content
     * for Shield from the start: a file on a server is not this host's.
     */
    readonly onServer?: () => ShieldServerRule | undefined;
  }): Pick<NativeHarnessToolPorts, "askUser" | "approvals" | "steering" | "callEnded"> => ({
    callEnded: (callId) => {
      confirmedCommandHosts.delete(callId);
    },
    ...(options.questions === undefined
      ? {}
      : {
          askUser: (input) =>
            options.questions!.ask({
              threadId: scope.parentThreadId,
              mode: scope.mode,
              projectId: scope.projectId,
              lead: scope.lead,
              prompt: input.prompt,
              ...(input.questionnaire === undefined ? {} : { questionnaire: input.questionnaire }),
              ...(scope.mode === THREAD_ROUTE.text
                ? {}
                : { readsImages: () => options.readsImages?.(scope.lead) === true }),
              options: input.options,
              signal: input.signal,
            }),
        }),
    ...(approvalStore === undefined
      ? {}
      : {
          approvals: async (input) => {
            const singleUse =
              input.freshConfirmation ||
              (scope.onServer !== undefined && input.approvalClass === "shell-commands");
            let ask: NativeHarnessApprovalAsk = {
              threadId: scope.parentThreadId,
              mode: scope.mode,
              projectId: scope.projectId,
              lead: scope.lead,
              toolName: input.toolName,
              summary: input.summary,
              approvalClass: input.approvalClass,
              singleUse,
              signal: input.signal,
            };
            // At Auto with Shield reviewing, Shield answers before anyone is
            // asked. A class the person already allowed for the session goes
            // through on their word, so Shield never overrules the person.
            const shieldReviews =
              scope.mode !== THREAD_ROUTE.text &&
              scope.boundRoot !== undefined &&
              options.shield !== undefined &&
              approvalStore.remembers?.(scope.parentThreadId, input.approvalClass, singleUse) !==
                true;
            if (shieldReviews && scope.boundRoot !== undefined && options.shield !== undefined) {
              const decision = await options.shield.review({
                threadId: scope.parentThreadId,
                call: shieldCallFromHarness({
                  toolName: input.toolName,
                  arguments: input.arguments,
                  approvalClass: input.approvalClass,
                  workingDirectory: scope.boundRoot,
                  freshConfirmation: input.freshConfirmation,
                  command: input.command,
                }),
                boundRoot: scope.boundRoot,
                ...(scope.extraRoots === undefined ? {} : { extraRoots: scope.extraRoots }),
                ...(scope.onServer === undefined
                  ? {}
                  : {
                      rootOnServer: {
                        server: scope.onServer(),
                        protectedPath: isProtectedPathOnServer,
                      },
                      alsoTainted: true,
                    }),
                signal: input.signal,
              });
              if (decision !== undefined) {
                options.shield.recordOnTranscript?.({
                  threadId: scope.parentThreadId,
                  summary: input.summary,
                  decision,
                  requestId: input.callId,
                  toolName: input.toolName,
                });
                if (decision.verdict === "allow" || decision.verdict === "deny") {
                  approvalStore.recordReviewed?.(ask, { ...decision, verdict: decision.verdict });
                  return decision.verdict === "allow" ? "approved" : "shield-denied";
                }
                ask = { ...ask, shield: decision };
              }
            }
            const command =
              input.toolName === "bash" &&
              typeof input.arguments === "object" &&
              input.arguments !== null
                ? (input.arguments as { readonly command?: unknown }).command
                : undefined;
            const connected = connectedHosts.get(scope.parentThreadId) ?? new Set<string>();
            const newHosts =
              typeof command === "string"
                ? remoteHostsNamedBy(command).filter((host) => !connected.has(host.toLowerCase()))
                : [];
            if (newHosts.length > 0) {
              ask = {
                ...ask,
                singleUse: true,
                summary: `First connection to ${newHosts.join(", ")} in this thread: ${ask.summary}`,
              };
              const outcome = await approvalStore.ask(ask);
              if (outcome === "approved") {
                for (const host of newHosts) connected.add(host.toLowerCase());
                connectedHosts.set(scope.parentThreadId, connected);
              }
              return outcome;
            }
            // A marked thread's command that will run through the egress
            // rules lists the hosts it may reach, so the person picks them
            // for this one command.
            const askCommand = approvalStore.askCommand;
            if (
              !input.freshConfirmation ||
              scope.mode === THREAD_ROUTE.text ||
              (input.toolName !== "bash" && input.toolName !== "goal-check") ||
              askCommand === undefined ||
              options.commandHosts === undefined ||
              options.proxiedShell === undefined ||
              materializeHarnessToolNetwork(
                scope.mode === THREAD_ROUTE.checkout
                  ? codeEgress(scope.parentThreadId, scope.windowId)
                  : workEgress(scope.parentThreadId),
              ) !== "proxied"
            ) {
              return approvalStore.ask(ask);
            }
            const answered = await askCommand.call(approvalStore, {
              ...ask,
              commandHosts: options.commandHosts(scope.parentThreadId),
            });
            if (answered.outcome === "approved" && answered.confirmed !== undefined) {
              confirmedCommandHosts.set(input.callId, answered.confirmed);
            }
            return answered.outcome;
          },
        }),
    ...(options.activity === undefined
      ? {}
      : {
          steering: (roomBytes) =>
            options.activity!.deliverSteering(scope.parentThreadId, roomBytes),
        }),
  });
  const unavailableShell: NativeHarnessShellPort = {
    run: async () => ({ status: "unavailable", output: "", truncated: false, launched: false }),
  };
  const projectCommandShell = (projectId: string | undefined) =>
    projectId === undefined ? undefined : options.fullAccessCodeShell?.(projectId);
  /**
   * The shell a command runs on, chosen when it runs from the egress the
   * posture resolves then, so a posture changed mid-turn applies to the next
   * command. A posture that cannot be read runs offline; `proxied` never
   * falls back to open network.
   */
  const postureShell = (
    tagScope: SecretEgressTagScope,
    proxied: NativeHarnessShellPort,
    resolveEgress: () => ReturnType<typeof resolveDefaultThreadEgressPolicy>,
    checkoutProjectId?: string,
  ): NativeHarnessShellPort => ({
    run: (input) => {
      const network = materializeHarnessToolNetwork(resolveEgress());
      // Taken whatever network the command runs on, so a confirmation is
      // used by its own command or by none.
      const confirmed =
        input.callId === undefined ? undefined : confirmedCommandHosts.get(input.callId);
      if (input.callId !== undefined) confirmedCommandHosts.delete(input.callId);
      if (network === "proxied" || activeSandboxPolicy(tagScope.threadId) !== undefined) {
        return proxied.run(
          confirmed === undefined ? input : { ...input, confirmedHosts: confirmed },
        );
      }
      // Open network is resolved only at Full access, so it is also the
      // command that runs outside the sandbox.
      const shell =
        network === "allow"
          ? taggingSecretEgress(
              tagScope,
              projectCommandShell(checkoutProjectId) ?? options.fullAccessShell ?? options.shell,
            )
          : options.offlineShell;
      return (shell ?? unavailableShell).run(input);
    },
  });
  /**
   * The Full access shell with each command that sends something off the
   * computer after reaching for a secret tagged under the thread. Nothing
   * else judges a command there, so the tag is the record; it never stops one.
   */
  const taggingSecretEgress = (
    scope: SecretEgressTagScope,
    shell: NativeHarnessShellPort | undefined,
  ): NativeHarnessShellPort | undefined => {
    const tag = options.tagSecretEgress;
    if (shell === undefined || tag === undefined) return shell;
    return {
      run: async (input) => {
        const run = await shell.run(input);
        let tagged: ReturnType<typeof tag>;
        try {
          tagged = tag({
            threadId: scope.threadId,
            readerThreadIds: scope.readerThreadIds,
            command: input.command,
            workingDirectory: input.cwd,
          });
        } catch {
          tagged = "unavailable";
        }
        return tagged === "unavailable" ? withheldShellRun(run) : run;
      },
    };
  };
  /** The shell with every `ssh` command it ran journaled under the thread. */
  const recordingRemoteCommands = (
    threadId: string,
    shell: NativeHarnessShellPort | undefined,
  ): NativeHarnessShellPort | undefined => {
    const record = options.recordRemoteCommand;
    if (shell === undefined || record === undefined) return shell;
    return {
      run: async (input) => {
        const run = await shell.run(input);
        let recorded: ReturnType<typeof record>;
        try {
          recorded = record({
            threadId,
            command: input.command,
            status: run.status,
            ...(run.exitCode === undefined ? {} : { exitCode: run.exitCode }),
          });
        } catch {
          recorded = "unavailable";
        }
        return recorded === "unavailable" ? withheldShellRun(run) : run;
      },
    };
  };
  /**
   * Recognizable forge writes use the scoped tools below Full access.
   * Full access keeps its hard lines; every observed change is journaled.
   */
  const guardingForgeChanges = (
    threadId: string,
    shell: NativeHarnessShellPort | undefined,
    atFullAccess: () => boolean,
  ): NativeHarnessShellPort | undefined => {
    const forge = options.forgeChanges;
    if (shell === undefined) return shell;
    const withheld = { status: "unavailable", output: "", truncated: false } as const;
    return {
      run: async (input) => {
        const changes = await attributeProjectPush(
          forgeShellChanges(input.command),
          threadId,
          forge?.projectForge,
        );
        const admission = admitNativeHarnessForgeCommand({
          changes,
          threadId,
          command: input.command,
          fullAccess: atFullAccess(),
          forge,
        });
        if (admission.status === "refused") return { ...withheld, refusal: admission.refusal };
        const { recordRan } = admission;
        let run: NativeHarnessShellRun;
        try {
          run = await shell.run(input);
        } catch (error) {
          // The command may have pushed before the shell failed.
          recordRan(undefined);
          throw error;
        }
        // A shell that never started the command made no change to record.
        if (shellRunNeverStarted(run)) return run;
        // One with no exit status read may have pushed, so it is journaled
        // as the thrown case is, with no exit code.
        if (run.status === "unavailable")
          return recordRan(undefined) === "unavailable" ? withheld : run;
        return recordRan(run.exitCode) === "unavailable" ? withheld : run;
      },
    };
  };
  /**
   * Without the egress rules every command runs on `shell`; the ones a Full
   * access posture runs are still tagged, since Shield judges none of them.
   */
  const taggingAtFullAccess = (
    threadId: string,
    shell: NativeHarnessShellPort | undefined,
    resolveEgress: () => ReturnType<typeof resolveDefaultThreadEgressPolicy>,
  ): NativeHarnessShellPort | undefined => {
    const tagged = taggingSecretEgress({ threadId, readerThreadIds: [threadId] }, shell);
    if (shell === undefined || tagged === undefined || tagged === shell) return shell;
    return {
      run: (input) =>
        materializeHarnessToolNetwork(resolveEgress()) === "allow"
          ? tagged.run(input)
          : shell.run(input),
    };
  };
  /**
   * The shell with each command the host refuses at its level answered as
   * never run, with the reason the lead reads. The level is read when the
   * command runs, so Strict turned on mid-turn holds the next command.
   */
  const refusingOnHost = (
    threadId: string,
    executionPolicy: () => ProviderExecutionPolicy | undefined,
    shell: NativeHarnessShellPort | undefined,
  ): NativeHarnessShellPort | undefined => {
    const refusalOf = options.hostCommandRefusal;
    if (refusalOf === undefined || shell === undefined) return shell;
    return {
      run: async (input) => {
        const message = refusalOf({ threadId, executionPolicy: executionPolicy() });
        return message === undefined
          ? shell.run(input)
          : {
              status: "unavailable",
              output: "",
              truncated: false,
              refusal: { reason: "host-sandbox-missing", message },
            };
      },
    };
  };
  const codeEgress = (threadId: string, windowId?: string) => {
    const executionPolicy = options.readCodeExecutionPolicy?.(threadId, windowId);
    return executionPolicy === undefined
      ? "none"
      : resolveDefaultThreadEgressPolicy({
          mode: THREAD_ROUTE.checkout,
          executionPolicy,
          fullAccessSandbox:
            activeSandboxPolicy(threadId) !== undefined ||
            options.readFullAccessSandbox?.(threadId) ||
            options.readStrict?.(threadId) === true,
        });
  };
  const codeShell = (
    scope: HarnessEgressScope,
    windowId: string,
  ): NativeHarnessShellPort | undefined =>
    guardingForgeChanges(
      scope.threadId,
      recordingRemoteCommands(
        scope.threadId,
        refusingOnHost(
          scope.threadId,
          () => options.readCodeExecutionPolicy?.(scope.threadId, windowId),
          options.proxiedShell === undefined
            ? taggingAtFullAccess(
                scope.threadId,
                projectCommandShell(scope.projectId) ?? options.shell,
                () => codeEgress(scope.threadId, windowId),
              )
            : postureShell(
                { threadId: scope.threadId, readerThreadIds: [scope.threadId] },
                options.proxiedShell(scope),
                () => codeEgress(scope.threadId, windowId),
                scope.projectId,
              ),
        ),
      ),
      () => options.readCodeExecutionPolicy?.(scope.threadId, windowId) === "full-access",
    );
  const workEgress = (threadId: string) => {
    const executionPolicy = options.readWorkExecutionPolicy?.(threadId);
    return executionPolicy === undefined
      ? "none"
      : resolveDefaultThreadEgressPolicy({
          mode: THREAD_ROUTE.folder,
          executionPolicy,
          fullAccessSandbox:
            activeSandboxPolicy(threadId) !== undefined ||
            options.readFullAccessSandbox?.(threadId) ||
            options.readStrict?.(threadId) === true,
        });
  };
  // Work and Code share the shell at the thread's level, so a folder thread's
  // commands run on the shell a checkout thread at that level gets.
  const workShell = (scope: HarnessEgressScope): NativeHarnessShellPort | undefined =>
    guardingForgeChanges(
      scope.threadId,
      recordingRemoteCommands(
        scope.threadId,
        refusingOnHost(
          scope.threadId,
          () => options.readWorkExecutionPolicy?.(scope.threadId),
          options.proxiedShell === undefined
            ? taggingAtFullAccess(scope.threadId, options.shell, () => workEgress(scope.threadId))
            : postureShell(
                { threadId: scope.threadId, readerThreadIds: [scope.threadId] },
                options.proxiedShell(scope),
                () => workEgress(scope.threadId),
              ),
        ),
      ),
      () => options.readWorkExecutionPolicy?.(scope.threadId) === "full-access",
    );
  /**
   * `journal-lookup` for a lead, reading the session `latestSession` names
   * when a call runs. Folderless and folder turns resolve no credential values, so
   * nothing of theirs needs redacting; a checkout turn passes the values it
   * resolved, and without them its lead is not offered the tool.
   */
  const journalLookupFor = (input: {
    readonly mode: ThreadRoute;
    readonly providerInstanceId: ProviderInstanceId;
    readonly latestSession: () => NativeHarnessJournaledSession | undefined;
    readonly secrets: ReadonlyArray<string>;
  }): Pick<NativeHarnessToolPorts, "journalLookup"> =>
    options.journal === undefined
      ? {}
      : {
          journalLookup: createThreadJournalLookup({
            ...input,
            transcripts: options.journal.transcripts,
          }),
        };
  const skillsFor = (mode: ThreadRoute, thread: Thread): Pick<NativeHarnessToolPorts, "skills"> =>
    options.skills === undefined
      ? {}
      : {
          skills: options.skills({
            mode,
            threadId: String(thread.id),
            projectId: thread.projectId ?? null,
            threadVersion: Number(thread.version),
            providerInstanceId: thread.providerInstanceId,
            modelId: thread.modelId,
          }),
        };
  /** One command through the running turn's own authority, approvals, Shield and forge rules. */
  const prepareCommand = async (input: {
    readonly threadId: string;
    readonly mode: FolderBoundRoute;
    readonly ports: ReturnType<typeof askUserFor>;
    readonly readPosture: () => ProviderExecutionPolicy | undefined;
    readonly command: string;
    readonly hostNote: string | undefined;
    readonly signal: AbortSignal | undefined;
  }): Promise<PreparedThreadCommand> => {
    const { threadId, mode, ports, readPosture, command, signal } = input;
    const posture = readPosture();
    if (posture === undefined || signal?.aborted)
      return { status: "refused", reason: "tool-authority-stale" };
    const intent = `bash: ${input.hostNote === undefined ? "" : `(${input.hostNote}) `}${command}`;
    // A command given something of the person's is approved whole or not at all.
    if (input.hostNote !== undefined && !approvalShowsWhole(intent))
      return {
        status: "refused",
        reason: "command-too-long",
        message: "The command is too long to show whole for approval. Put it in a script.",
      };
    const admission = await admitNativeHarnessTool(
      {
        threadId,
        authority: options.authority.service,
        resolveAuthority: () => options.authority.resolve(threadId, mode),
        resolveTurnExecutionPolicy: readPosture,
        ports,
        uuid: options.uuid,
      },
      {
        name: "bash",
        args: { command },
        intent,
        ...(signal === undefined ? {} : { signal }),
      },
    );
    if (admission.status === "refused")
      return {
        status: "refused",
        reason: admission.outcome.result.error,
        ...(admission.outcome.result.message === undefined
          ? {}
          : { message: admission.outcome.result.message }),
      };
    const callId = String(admission.request.actionId);
    const changes = await attributeProjectPush(
      forgeShellChanges(command),
      threadId,
      options.forgeChanges?.projectForge,
    );
    const admitForge = () =>
      admitNativeHarnessForgeCommand({
        changes,
        threadId,
        command,
        fullAccess: readPosture() === "full-access",
        forge: options.forgeChanges,
      });
    const forge = admitForge();
    if (forge.status === "refused") {
      ports.callEnded?.(callId);
      return { status: "refused", ...forge.refusal };
    }
    const confirmedHosts = confirmedCommandHosts.get(callId);
    confirmedCommandHosts.delete(callId);
    let finished = false;
    let recordRan = forge.recordRan;
    let recorded: ReturnType<typeof recordRan>;
    return {
      status: "admitted",
      callId,
      ...(confirmedHosts === undefined ? {} : { confirmedHosts }),
      admitStart: () => {
        if (finished || signal?.aborted || readPosture() !== posture) return false;
        const currentAuthority = options.authority.resolve(threadId, mode);
        if (
          currentAuthority === undefined ||
          !sameAuthority(currentAuthority, admission.request.authority)
        )
          return false;
        const currentForge = admitForge();
        if (currentForge.status === "refused") return false;
        recordRan = currentForge.recordRan;
        return true;
      },
      finish: ({ started, exitCode }) => {
        if (!finished) {
          finished = true;
          ports.callEnded?.(callId);
          if (started) recorded = recordRan(exitCode);
        }
        return recorded;
      },
    };
  };
  /** Child run authority, clamped shell, and approvals shared by `forAgentRun` and `run-with-secret`. */
  const childCommandContext = (run: AgentRun, authority: AgentRunAuthority) => {
    const target = run.routingReceipt.selectedFallback ?? {
      providerInstanceId: run.routingReceipt.selectedProviderInstanceId,
      modelId: run.routingReceipt.selectedModelId,
    };
    const mode = run.routingReceipt.mode;
    const runId = String(run.id);
    const parentThreadId = String(run.parentThreadId);
    const projectId =
      run.workspaceReceipt.kind === THREAD_WORKSPACE.text
        ? undefined
        : run.workspaceReceipt.projectId;
    // A child's authority is the run's own clamped grant, not a thread's
    // posture: the run record is what admission decided, so it is what
    // every tool call is judged against.
    const granted: ToolActionAuthority = {
      hostId: options.hostId,
      mode,
      ...(projectId === undefined ? {} : { projectId }),
      providerInstanceId: target.providerInstanceId,
      extension: { kind: "core" },
    } as ToolActionAuthority;
    const service = new ToolCallAuthorityService({
      resolveGrantedAuthority: () => (options.isChildAuthorityCurrent(run) ? granted : undefined),
      resolveLiveFacts: () => ({
        providerAppManagedTools: "supported",
        host: { computerUseEnabled: false },
        executionPolicy: authority.executionPolicy,
        approvalSatisfied: authority.executionPolicy === "full-access",
        externalContentIngested: options.readThreadTaint(runId),
        // A child is held to its parent's Strict value.
        strict: options.readStrict?.(parentThreadId) ?? true,
      }),
    });
    // A child without network authority must not reach it through a command
    // either, so its shell is the one whose sandbox closes the network. A
    // child with it is never wider than its parent's posture now, and on
    // `proxied` it runs under its parent's rules.
    const childEgress = () =>
      clampChildThreadEgressPolicy({
        parent: codeEgress(parentThreadId),
        childNetworkAuthority: true,
        requested: resolveDefaultThreadEgressPolicy({
          mode: THREAD_ROUTE.checkout,
          executionPolicy: authority.executionPolicy,
        }),
      });
    const checkoutProjectId =
      mode === THREAD_ROUTE.checkout && projectId !== undefined ? String(projectId) : undefined;
    const commandsProxied =
      authority.network && options.proxiedShell !== undefined && projectId !== undefined;
    // A child's remote commands, forge changes, and Shield's tags are
    // recorded under the parent thread the person reviews.
    const shell = guardingForgeChanges(
      parentThreadId,
      recordingRemoteCommands(
        parentThreadId,
        // A child's commands are held to its parent's Strict value and
        // kept sandbox, read at its own level.
        refusingOnHost(
          parentThreadId,
          () => authority.executionPolicy,
          !authority.network
            ? options.offlineShell
            : options.proxiedShell === undefined
              ? (projectCommandShell(checkoutProjectId) ?? options.shell)
              : projectId === undefined
                ? unavailableShell
                : postureShell(
                    // A child's own reads count beside its parent's.
                    { threadId: parentThreadId, readerThreadIds: [parentThreadId, runId] },
                    options.proxiedShell({
                      threadId: runId,
                      projectId: String(projectId),
                      parentThreadId,
                    }),
                    childEgress,
                    checkoutProjectId,
                  ),
        ),
      ),
      () => authority.executionPolicy === "full-access",
    );
    const {
      approveCommand,
      askTool: _askTool,
      ...interactions
    } = options.childInteractions?.(run) ?? {};
    const askApproval = interactions.approvals;
    const approvals: NativeHarnessToolPorts["approvals"] =
      askApproval === undefined
        ? undefined
        : async (input) => {
            // A command that will run through its parent's rules while they
            // are suspended (the parent or the child is marked) lists the
            // parent's hosts, so the person picks them for this one command.
            // The list is the parent's; the child adds nothing to it.
            if (
              approveCommand === undefined ||
              options.commandHosts === undefined ||
              !commandsProxied ||
              mode !== THREAD_ROUTE.checkout ||
              (input.toolName !== "bash" && input.toolName !== "goal-check") ||
              !(input.freshConfirmation || options.readThreadTaint(parentThreadId)) ||
              materializeHarnessToolNetwork(childEgress()) !== "proxied"
            ) {
              return askApproval(input);
            }
            const answered = await approveCommand({
              ...input,
              commandHosts: options.commandHosts(parentThreadId),
            });
            if (answered.outcome === "approved" && answered.confirmed !== undefined) {
              confirmedCommandHosts.set(input.callId, answered.confirmed);
            }
            return answered.outcome;
          };
    return {
      target,
      mode,
      runId,
      parentThreadId,
      granted,
      service,
      shell,
      interactions,
      approvals,
    };
  };

  return {
    prepareCheckoutCommand: ({
      thread,
      checkoutRoot,
      extraFolders,
      windowId,
      command,
      hostNote,
      signal,
    }) => {
      const threadId = String(thread.id);
      return prepareCommand({
        threadId,
        mode: THREAD_ROUTE.checkout,
        ports: askUserFor({
          parentThreadId: threadId,
          mode: THREAD_ROUTE.checkout,
          projectId: thread.projectId,
          lead: leadOf(thread),
          windowId,
          boundRoot: checkoutRoot,
          ...(extraFolders === undefined ? {} : { extraRoots: extraFolders }),
        }),
        readPosture: () => options.readCodeExecutionPolicy?.(threadId, windowId),
        command,
        hostNote,
        signal,
      });
    },
    prepareFolderCommand: ({ thread, projectRoot, extraFolders, command, hostNote, signal }) => {
      const threadId = String(thread.id);
      return prepareCommand({
        threadId,
        mode: THREAD_ROUTE.folder,
        ports: askUserFor({
          parentThreadId: threadId,
          mode: THREAD_ROUTE.folder,
          projectId: thread.projectId,
          lead: leadOf(thread),
          boundRoot: projectRoot,
          ...(extraFolders === undefined ? {} : { extraRoots: extraFolders }),
        }),
        readPosture: () => options.readWorkExecutionPolicy?.(threadId),
        command,
        hostNote,
        signal,
      });
    },
    prepareChildCommand: async ({ run, authority, command, hostNote, signal }) => {
      if (
        !authority.shell ||
        run.routingReceipt.mode !== THREAD_ROUTE.checkout ||
        !options.isChildAuthorityCurrent(run) ||
        signal?.aborted
      ) {
        return { status: "refused", reason: "tool-authority-stale" };
      }
      const child = childCommandContext(run, authority);
      const intent = `bash: ${hostNote === undefined ? "" : `(${hostNote}) `}${command}`;
      if (hostNote !== undefined && !approvalShowsWhole(intent)) {
        return {
          status: "refused",
          reason: "command-too-long",
          message: "The command is too long to show whole for approval. Put it in a script.",
        };
      }
      const readPosture = (): ProviderExecutionPolicy | undefined =>
        options.isChildAuthorityCurrent(run) ? authority.executionPolicy : undefined;
      const ports: NativeHarnessToolPorts = {
        ...child.interactions,
        ...(child.approvals === undefined ? {} : { approvals: child.approvals }),
        callEnded: (callId) => {
          confirmedCommandHosts.delete(callId);
        },
      };
      const admission = await admitNativeHarnessTool(
        {
          threadId: child.runId,
          authority: child.service,
          resolveAuthority: () =>
            options.isChildAuthorityCurrent(run) ? child.granted : undefined,
          resolveTurnExecutionPolicy: readPosture,
          ports,
          uuid: options.uuid,
        },
        {
          name: "bash",
          args: { command },
          intent,
          ...(signal === undefined ? {} : { signal }),
        },
      );
      if (admission.status === "refused") {
        return {
          status: "refused",
          reason: admission.outcome.result.error,
          ...(admission.outcome.result.message === undefined
            ? {}
            : { message: admission.outcome.result.message }),
        };
      }
      const callId = String(admission.request.actionId);
      const changes = await attributeProjectPush(
        forgeShellChanges(command),
        child.parentThreadId,
        options.forgeChanges?.projectForge,
      );
      const admitForge = () =>
        admitNativeHarnessForgeCommand({
          changes,
          threadId: child.parentThreadId,
          command,
          fullAccess: authority.executionPolicy === "full-access",
          forge: options.forgeChanges,
        });
      const forge = admitForge();
      if (forge.status === "refused") {
        confirmedCommandHosts.delete(callId);
        return { status: "refused", ...forge.refusal };
      }
      const confirmedHosts = confirmedCommandHosts.get(callId);
      confirmedCommandHosts.delete(callId);
      let finished = false;
      let recordRan = forge.recordRan;
      let recorded: ReturnType<typeof recordRan>;
      return {
        status: "admitted",
        callId,
        ...(confirmedHosts === undefined ? {} : { confirmedHosts }),
        admitStart: () => {
          if (
            finished ||
            signal?.aborted ||
            !options.isChildAuthorityCurrent(run) ||
            readPosture() !== authority.executionPolicy
          ) {
            return false;
          }
          const currentForge = admitForge();
          if (currentForge.status === "refused") return false;
          recordRan = currentForge.recordRan;
          return true;
        },
        finish: ({ started, exitCode }) => {
          if (!finished) {
            finished = true;
            confirmedCommandHosts.delete(callId);
            if (started) recorded = recordRan(exitCode);
          }
          return recorded;
        },
      };
    },
    forFolderlessThread: ({ thread, sideChat = false }) => {
      if (!options.isHarnessProvider(thread.providerInstanceId))
        return sideChat ? undefined : externalQuestion(thread, THREAD_ROUTE.text);
      const threadId = String(thread.id);
      const { askUser, ...approvalPorts } = askUserFor({
        parentThreadId: threadId,
        mode: THREAD_ROUTE.text,
        projectId: thread.projectId,
        lead: leadOf(thread),
      });
      const composed = compose({
        threadId,
        mode: THREAD_ROUTE.text,
        ports: {
          ...(sideChat ? {} : shared(threadId)),
          ...approvalPorts,
          ...(sideChat || askUser === undefined ? {} : { askUser }),
          // Research is the user's grant for a text thread to reach the web,
          // whether by fetching a page or by searching.
          ...(thread.researchEnabled ? webPorts() : {}),
          ...contextRemainingFor("thread.text", threadId),
          // A Side Chat is not a lead, so it is not handed its journal either.
          ...(sideChat
            ? {}
            : journalLookupFor({
                mode: THREAD_ROUTE.text,
                providerInstanceId: thread.providerInstanceId,
                latestSession: () => options.journal?.latestFolderlessSession(thread.id),
                secrets: [],
              })),
          ...secondOpinion({
            threadId,
            mode: THREAD_ROUTE.text,
            projectId: thread.projectId,
            lead: leadOf(thread),
            fullAccess: () => false,
          }),
          ...(sideChat ? {} : skillsFor(THREAD_ROUTE.text, thread)),
        },
      });
      // A Side Chat is not a lead and searches only as its source allows.
      return sideChat
        ? composed
        : withProviderSearch(
            {
              ...composed,
              questionFileSupport: () => ({ readsImages: options.readsImages?.(thread) === true }),
            },
            {
              providerInstanceId: thread.providerInstanceId,
              threadId,
              research: thread.researchEnabled,
              routing: thread.researchRouting,
              fullAccess: () => false,
            },
          );
    },
    forWork: ({ thread, projectRoot, extraFolders }) => {
      if (!options.isHarnessProvider(thread.providerInstanceId))
        return externalQuestion(thread, THREAD_ROUTE.folder);
      const threadId = String(thread.id);
      const shell = workShell({ threadId, projectId: String(thread.projectId) });
      const composed = compose({
        threadId,
        mode: THREAD_ROUTE.folder,
        ports: {
          ...shared(threadId),
          ...askUserFor({
            parentThreadId: threadId,
            mode: THREAD_ROUTE.folder,
            projectId: thread.projectId,
            lead: leadOf(thread),
            boundRoot: projectRoot,
          }),
          filesystem: new NativeHarnessFileSystem({
            threadId,
            sandboxPolicy: () => activeSandboxPolicy(threadId),
            root: projectRoot,
            ...(extraFolders === undefined ? {} : { extraRoots: extraFolders }),
            fullAccess: () => options.readWorkExecutionPolicy?.(threadId) === "full-access",
          }),
          readsImages: () => options.readsImages?.(thread) === true,
          ...(shell === undefined ? {} : { shell }),
          ...webPorts(),
          ...contextRemainingFor("thread.folder", threadId),
          ...journalLookupFor({
            mode: THREAD_ROUTE.folder,
            providerInstanceId: thread.providerInstanceId,
            latestSession: () => options.journal?.latestWorkSession(thread.id),
            secrets: [],
          }),
          ...secondOpinion({
            threadId,
            mode: THREAD_ROUTE.folder,
            projectId: thread.projectId,
            lead: leadOf(thread),
            fullAccess: () => options.readWorkExecutionPolicy?.(threadId) === "full-access",
          }),
          ...skillsFor(THREAD_ROUTE.folder, thread),
        },
      });
      // Work and Code follow the automatic research route.
      return withProviderSearch(composed, {
        providerInstanceId: thread.providerInstanceId,
        threadId,
        research: true,
        routing: "automatic",
        fullAccess: () => options.readWorkExecutionPolicy?.(threadId) === "full-access",
      });
    },
    forPlacedCode: (thread) =>
      options.isHarnessProvider(thread.providerInstanceId)
        ? undefined
        : externalQuestion(thread, THREAD_ROUTE.checkout),
    forCode: ({ thread, checkoutRoot, extraFolders, windowId, secrets, editDiagnostics }) => {
      if (!options.isHarnessProvider(thread.providerInstanceId))
        return externalQuestion(thread, THREAD_ROUTE.checkout);
      const threadId = String(thread.id);
      const shell = codeShell({ threadId, projectId: String(thread.projectId) }, windowId);
      // Plan is the floor: a thread stored as Plan, or a turn narrowed to it,
      // is offered only the tools Plan allows.
      const planned =
        thread.executionPolicy === "plan" ||
        options.readCodeExecutionPolicy?.(threadId, windowId) === "plan";
      const composed = compose({
        threadId,
        mode: THREAD_ROUTE.checkout,
        ...(planned ? { executionPolicy: "plan" as const } : {}),
        // Read on every call, not once here: a turn can be narrowed after its
        // tools were composed, and the stored posture alone would not know.
        turnExecutionPolicy: () => options.readCodeExecutionPolicy?.(threadId, windowId),
        ports: {
          ...shared(threadId),
          ...askUserFor({
            parentThreadId: threadId,
            mode: THREAD_ROUTE.checkout,
            projectId: thread.projectId,
            lead: leadOf(thread),
            windowId,
            boundRoot: checkoutRoot,
            ...(extraFolders === undefined ? {} : { extraRoots: extraFolders }),
          }),
          filesystem: new NativeHarnessFileSystem({
            threadId,
            sandboxPolicy: () => activeSandboxPolicy(threadId),
            root: checkoutRoot,
            ...(extraFolders === undefined ? {} : { extraRoots: extraFolders }),
            fullAccess: () =>
              options.readCodeExecutionPolicy?.(threadId, windowId) === "full-access",
          }),
          ...(editDiagnostics === undefined ? {} : { editDiagnostics }),
          readsImages: () => options.readsImages?.(thread) === true,
          ...(shell === undefined ? {} : { shell }),
          ...webPorts(),
          ...contextRemainingFor("thread.checkout", threadId),
          ...(secrets === undefined
            ? {}
            : journalLookupFor({
                mode: THREAD_ROUTE.checkout,
                providerInstanceId: thread.providerInstanceId,
                latestSession: () => options.journal?.latestCodeSession(thread.id),
                secrets,
              })),
          ...secondOpinion({
            threadId,
            mode: THREAD_ROUTE.checkout,
            projectId: thread.projectId,
            lead: leadOf(thread),
            fullAccess: () =>
              options.readCodeExecutionPolicy?.(threadId, windowId) === "full-access",
          }),
          ...skillsFor(THREAD_ROUTE.checkout, thread),
        },
      });
      return withProviderSearch(composed, {
        providerInstanceId: thread.providerInstanceId,
        threadId,
        research: true,
        routing: "automatic",
        fullAccess: () => options.readCodeExecutionPolicy?.(threadId, windowId) === "full-access",
      });
    },
    forServerCode: ({ thread, filesystem: serverFiles, shell, windowId, secrets, server }) => {
      if (!options.isHarnessProvider(thread.providerInstanceId)) return undefined;
      const threadId = String(thread.id);
      const filesystem = serverFiles({
        fullAccess: () => options.readCodeExecutionPolicy?.(threadId, windowId) === "full-access",
      });
      const planned =
        thread.executionPolicy === "plan" ||
        options.readCodeExecutionPolicy?.(threadId, windowId) === "plan";
      const composed = compose({
        threadId,
        mode: THREAD_ROUTE.checkout,
        ...(planned ? { executionPolicy: "plan" as const } : {}),
        turnExecutionPolicy: () => options.readCodeExecutionPolicy?.(threadId, windowId),
        protectedSecretPath: isProtectedPathOnServer,
        ports: {
          ...shared(threadId),
          // No delegation: a child would run on this host, not on the server.
          ...askUserFor({
            parentThreadId: threadId,
            mode: THREAD_ROUTE.checkout,
            projectId: thread.projectId,
            lead: leadOf(thread),
            windowId,
            boundRoot: filesystem.root,
            onServer: server,
          }),
          filesystem,
          readsImages: () => options.readsImages?.(thread) === true,
          shell,
          ...webPorts(),
          ...contextRemainingFor("thread.checkout", threadId),
          ...(secrets === undefined
            ? {}
            : journalLookupFor({
                mode: THREAD_ROUTE.checkout,
                providerInstanceId: thread.providerInstanceId,
                latestSession: () => options.journal?.latestCodeSession(thread.id),
                secrets,
              })),
          ...secondOpinion({
            threadId,
            mode: THREAD_ROUTE.checkout,
            projectId: thread.projectId,
            lead: leadOf(thread),
            fullAccess: () =>
              options.readCodeExecutionPolicy?.(threadId, windowId) === "full-access",
          }),
          ...skillsFor(THREAD_ROUTE.checkout, thread),
        },
      });
      // The same grant as a checkout thread on this host: the server changes
      // where the tools act, not which search the lead is offered.
      return withProviderSearch(composed, {
        providerInstanceId: thread.providerInstanceId,
        threadId,
        research: true,
        routing: "automatic",
        fullAccess: () => options.readCodeExecutionPolicy?.(threadId, windowId) === "full-access",
      });
    },
    forServerWork: ({ thread, filesystem: serverFiles, shell, server }) => {
      if (!options.isHarnessProvider(thread.providerInstanceId)) return undefined;
      const threadId = String(thread.id);
      const filesystem = serverFiles({
        fullAccess: () => options.readWorkExecutionPolicy?.(threadId) === "full-access",
      });
      const composed = compose({
        threadId,
        mode: THREAD_ROUTE.folder,
        protectedSecretPath: isProtectedPathOnServer,
        ports: {
          ...shared(threadId),
          // No delegation: a child would run on this host, not on the server.
          ...askUserFor({
            parentThreadId: threadId,
            mode: THREAD_ROUTE.folder,
            projectId: thread.projectId,
            lead: leadOf(thread),
            boundRoot: filesystem.root,
            onServer: server,
          }),
          filesystem,
          readsImages: () => options.readsImages?.(thread) === true,
          shell,
          ...webPorts(),
          ...contextRemainingFor("thread.folder", threadId),
          ...journalLookupFor({
            mode: THREAD_ROUTE.folder,
            providerInstanceId: thread.providerInstanceId,
            latestSession: () => options.journal?.latestWorkSession(thread.id),
            secrets: [],
          }),
          ...secondOpinion({
            threadId,
            mode: THREAD_ROUTE.folder,
            projectId: thread.projectId,
            lead: leadOf(thread),
            fullAccess: () => options.readWorkExecutionPolicy?.(threadId) === "full-access",
          }),
          ...skillsFor(THREAD_ROUTE.folder, thread),
        },
      });
      // The same grant as a folder thread on this host.
      return withProviderSearch(composed, {
        providerInstanceId: thread.providerInstanceId,
        threadId,
        research: true,
        routing: "automatic",
        fullAccess: () => options.readWorkExecutionPolicy?.(threadId) === "full-access",
      });
    },
    forAgentRun: ({ run, authority, projectRoot }) => {
      const { target, mode, runId, granted, service, shell, interactions, approvals } =
        childCommandContext(run, authority);
      const tools = createNativeHarnessTools({
        threadId: runId,
        mode,
        executionPolicy: authority.executionPolicy,
        authority: service,
        resolveAuthority: () => granted,
        ports: {
          ...interactions,
          ...(approvals === undefined ? {} : { approvals }),
          callEnded: (callId) => {
            confirmedCommandHosts.delete(callId);
          },
          ...(authority.filesystem && mode !== THREAD_ROUTE.text
            ? {
                filesystem: new NativeHarnessFileSystem({
                  root: projectRoot,
                  threadId: runId,
                  sandboxPolicy: () => activeSandboxPolicy(runId),
                  fullAccess: () =>
                    authority.executionPolicy === "full-access" &&
                    activeSandboxPolicy(runId) === undefined,
                }),
                readsImages: () => options.readsImages?.(target) === true,
              }
            : {}),
          ...(authority.shell && mode === THREAD_ROUTE.checkout && shell !== undefined
            ? { shell }
            : {}),
          ...(authority.network ? webPorts() : {}),
        },
        uuid: options.uuid,
        commandLimits: options.commandLimits,
      });
      // A child is never granted the provider's own search. Its network reach
      // is the run's clamped grant, enforced per call and by its shell's
      // egress rules; a built-in search runs inside the provider, where
      // neither can see or refuse its query, so a child with network
      // authority searches through `web-search` only.
      return taintAppManagedToolResults({
        tools,
        threadId: runId,
        recordExternalContentIngestion: options.recordExternalContentIngestion,
        uuid: options.uuid,
        resultTaintsThread,
        ...(options.protectedSecretPath === undefined
          ? {}
          : { protectedSecretPath: options.protectedSecretPath }),
      });
    },
    shellForCode: ({ windowId, threadId, projectId }) =>
      codeShell({ threadId, projectId }, windowId),
    shellForWork: ({ threadId, projectId }) => workShell({ threadId, projectId }),
    shellForChild: ({ run, authority }) =>
      authority.shell && run.routingReceipt.mode === THREAD_ROUTE.checkout
        ? childCommandContext(run, authority).shell
        : undefined,
  };
}
