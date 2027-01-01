import { agentStoppedEarly } from "@octant/domain/turn-outcome-words";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { managedToolAnswer } from "./managedToolAnswer";
import { claudeSandboxToolchainReads } from "./claudeSandboxToolchain";
import type { SandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import type { ManagedToolAnswer } from "./managedMcpTools";
import { readClaudeInstructionFiles } from "./claudeInstructionFiles";
import { discoverClaudeNativeSkills } from "./providerNativeSkills";
import { copyClaudeAccountSession } from "./claudeAccountSessionCopy";
import { providerApprovalCall } from "./providerApprovalCall";
import { claudeGitIdentityEnvironment, type ClaudeGitIdentity } from "./claudeGitIdentity";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, resolve } from "node:path";

import {
  MAX_QUESTIONNAIRE_ANSWER_LENGTH,
  DEFAULT_RUNTIME_TURNS_PER_TURN,
  decodeProviderFailure,
  decodeProviderProbeResult,
  type ClaudeAuthentication,
  type CorrelationId,
  type PermissionPersistence,
  type ProviderCapabilities,
  type ProviderExecutionPolicy,
  type ProviderNativeSetup,
  type ProviderFailure,
  type ProviderInstanceId,
  type ProviderMention,
  type ProviderModel,
  type ProviderModelId,
  type ProviderModelOptionValues,
  type ProviderResumeCursor,
  type ProviderRuntimeEvent,
  type ProviderSessionId,
  type ProviderSlashCommand,
  type ThreadPublishedSnapshot,
  type UtcTimestamp,
  type ProviderApprovalCall,
  type ProviderContextBlock,
  type ProviderTurnInput,
} from "@octant/contracts";
import { answerProviderQuestionnaire } from "./providerQuestionnaire";
import type {
  ProviderAcquireInput,
  ProviderApprovalAnswered,
  ProviderCompactionPoint,
  ProviderConnection,
  ProviderDriver,
  ProviderSessionCompaction,
  ProviderInPlaceLevelChange,
  ProviderSessionForkRequest,
  ProviderWakeupSchedule,
  ProviderBackgroundWork,
  ProviderNativeSession,
  ProviderNativeSessionMessage,
  ProviderNativeSessionCarry,
  ProviderNativeSessions,
  ProviderOwnChannels,
  ProviderRuntimeScratch,
  ProviderServerPlacement,
} from "@octant/provider-sdk/driver";
import { launchOwnChannels } from "./providerOwnChannels";
import type {
  ProviderActiveSessionHandle,
  ProviderRuntimeLifecyclePort,
} from "@octant/provider-sdk/runtime-lifecycle";
import type { ProviderContextFactsSource } from "@octant/provider-sdk/context-facts";
import {
  isOctantInstructionContext,
  renderContextBesideRequest,
  renderOctantInstructions,
  renderProviderTurnPrompt,
  unsupportedThreadCapabilities,
  validateFolderlessTurnInput,
} from "@octant/provider-sdk/thread-conformance";
import { Cause, Effect, Exit, Fiber, Option, PubSub, Scope, Stream } from "effect";
import {
  CLAUDE_SESSION_CHANGED_MESSAGE,
  claudeOffersTool,
  isSanitizedFailure,
  permissionMode,
} from "./claudeAgentSdkDecoder";

import type { ProviderCredentialResolver } from "./credentialBrokerClient";
import { claudeAuthorityInputDigest, waitForClaudeAuthorityValue } from "./claudeAuthority";
import {
  claudeNativeQueryOptions,
  claudeReadsPersonSettings,
  isClaudeEffortLevel,
  CLAUDE_IMAGE_MEDIA_TYPES,
  type ClaudeAgentSdkPort,
  type ClaudeImageInput,
  type ClaudeDecodedMessage,
  type ClaudeEffortLevel,
  type ClaudeModelInfo,
  type ClaudeOpenQueryInput,
  type ClaudePermissionMode,
  type ClaudeQueryPort,
  type ClaudePreToolDecision,
  type ClaudeSandboxSettings,
  type ClaudeSessionPermissionUpdate,
  type ClaudeToolDecision,
  claudeSandboxLetsCommandsOut,
} from "./claudeAgentSdkPort";
import {
  CLAUDE_CHECKLIST_TOOL,
  CLAUDE_PLAN_EXIT_TOOL,
  CLAUDE_SUBAGENT_TOOL,
  claudeStoredTaskListEvents,
  CLAUDE_WORKFLOW_TOOL,
  mapClaudeMessage,
  mapClaudeToolRequest,
  redactClaudeSecrets,
  claudeToolUseStepId,
  claudeHandedOverPlan,
  type ClaudeEventContext,
  type ClaudePendingApproval,
  type ClaudePendingQuestion,
} from "./claudeEventMapper";
import { CLAUDE_TASK_TOOLS, ClaudeTaskList, readClaudeStoredTaskList } from "./claudeTaskList";
import {
  claudeAccountUsesStoredKey,
  mcpServerTool,
  planReadOnlyToolServers,
  providerHoldsLevelWithoutSandbox,
  providerOwnMemoryLaunches,
  windowsProviderLaunch,
} from "@octant/domain";
import {
  canonicalClaudeAccountDirectory,
  claudeArtifactLaunchEnvironment,
  claudeOwnMemoryLaunchEnvironment,
  disablesNonessentialTraffic,
} from "./claudeAccountIsolation";
import {
  makeClaudeEnvironmentScope,
  type ClaudeEnvironmentScope,
  type ClaudeEnvironmentScopeOptions,
} from "./claudeEnvironment";
import {
  claudeLoginKeychainPath,
  claudePlanRunsCommands,
  CONFINED_CLAUDE_EXECUTION_POLICIES,
  type ClaudeProcessPort,
} from "./claudeProcess";
import { claudeProcessPlanUsageLimits, decodeClaudeProcessPlanUsage } from "./claudeProcessUsage";
import { claudeNativeArtifactsSupport } from "./claudeNativeArtifacts";
import { readClaudePublishedSnapshot } from "./claudePublishedSnapshot";
import {
  isProtectedPathOnServer,
  secretGuardRefusal,
  secretGuardSearchRefusal,
  secretGuardNativeReadOverlap,
} from "../process/secretGuard";
import {
  CLAUDE_SERVER_STRICT_REFUSAL,
  claudeServerSignInRefusal,
  claudeSessionOnServer,
  readClaudeInstructionsOnServer,
} from "./claudeServerProcess";
import type { ProviderDriverRuntimeRegistry } from "./providerRuntimeRegistry";
import { providerResumeBinding, resumeBindingRefuses } from "./resumeBinding";
import { isAtLeastRelease } from "./releaseVersion";
import {
  acquireProviderRuntimeNetwork,
  type ProviderRuntimeNetworkPort,
  acquireProviderServerAccess,
  withServerAccess,
  type ProviderServerAccessPort,
} from "../network/providerRuntimeNetwork";
import { compareNativeSessionsNewestFirst, isNativeSessionAfterBound } from "./nativeSessionPaging";

/**
 * The releases measured to pass `UserPromptSubmit` hook context to the model
 * as its own reminder beside the message, record it apart from the message,
 * and keep it across resume without changing the request prefix (2.1.211 and
 * 2.1.318 against a local stand-in endpoint). An older install keeps the
 * context framed inside the message.
 */
const CLAUDE_PROMPT_HOOK_RELEASE = [2, 1, 211] as const;
/** Earliest Claude Code release supporting `onFailure: "block"` on `PreToolUse` hooks. */
const CLAUDE_HOOK_BLOCK_ON_FAILURE_RELEASE = [2, 1, 317] as const;

/**
 * The earliest Claude Code release that runs Code Mode for `sdk-ts` sessions
 * when `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` is passed in `--settings` `env`
 * (also past 2.1.329's telemetry-independent Code Mode and 2.1.317's
 * `onFailure: "block"` hook support).
 */
export const CLAUDE_CODE_MODE_RELEASE = [2, 1, 330] as const;
/**
 * First Claude Code release whose resume path usually falls back to ordinary
 * tools when a Code Mode session is resumed with Code Mode off. Earlier
 * releases (2.1.330–2.1.338) refuse that resume outright.
 */
const CLAUDE_CODE_MODE_ORDINARY_RESUME_RELEASE = [2, 1, 339] as const;
/** Said when the conversation Claude Code kept for this thread cannot be found or matched. */
const CLAUDE_HISTORY_GONE_MESSAGE =
  "Claude Code no longer has its copy of this thread, so it cannot go on with it. Switch to another provider to carry the history over, or start a new thread.";
const CLAUDE_CODE_MODE_STALE_RESUME_MESSAGE =
  "This Claude Code Mode session cannot be resumed while Code Mode is off (with Plan access, under Strict, or with Code Mode disabled). Return to a posture with Code Mode on, switch providers to hand over history, or start a new thread.";
/**
 * Said when Claude Code itself refuses the resume (its result names a closed
 * `code_mode_refusal`): a session adopted from a terminal that ran in Code
 * Mode carries no recorded flag, and a later release may refuse where 2.1.339
 * fell back to ordinary tools.
 */
const CLAUDE_CODE_MODE_RUNTIME_REFUSED_RESUME_MESSAGE =
  "Claude Code refused to resume this session because it ran in Code Mode and Code Mode is off or cannot start here (with Plan access, under Strict, with Code Mode disabled, or on an unsupported model or account). Return to a posture with Code Mode on, switch providers to hand over history, or start a new thread.";

/**
 * Claude Code saves hook context longer than 10,000 characters to a file and
 * shows the model only a 2 KB preview (both releases above). Counted in UTF-8
 * bytes, which are never fewer than characters, so context under the limit
 * always arrives whole.
 */
const CLAUDE_PROMPT_HOOK_CONTEXT_BYTES = 10_000;

/**
 * The first release after those measured to run Octant's prompt hook while the
 * person's own hooks are off. Turning them off sets `disableAllHooks` in the
 * session's flag settings; on 2.1.211 that drops the hooks of settings files
 * (a shell `UserPromptSubmit` hook in the home settings did not run) and still
 * runs a hook passed through the SDK (its context reached the request), both
 * measured against a local stand-in endpoint. The source agrees: only a managed
 * policy's `disableAllHooks` skips every hook. A later release is not trusted
 * to keep that split, so its context stays inside the message.
 */
const CLAUDE_PROMPT_HOOK_UNMEASURED_WITH_HOOKS_OFF = [2, 1, 212] as const;

/**
 * Whether Octant's prompt hook is known to run in a session. A session that
 * turns the person's hooks off runs it only on a release measured to; any hook
 * can still be skipped by a policy Octant cannot see, which the delivery check
 * on each message catches.
 */
export function claudePromptHookRuns(
  setup: ProviderNativeSetup | undefined,
  runtimeVersion: string,
): boolean {
  if (claudeNativeQueryOptions(setup).settings.disableAllHooks === undefined) return true;
  return !isAtLeastRelease(runtimeVersion, CLAUDE_PROMPT_HOOK_UNMEASURED_WITH_HOOKS_OFF);
}

/**
 * The message for one turn and the Octant context the prompt hook adds beside
 * it. The message is only what the person typed whenever the context fits the
 * hook; when it does not, Octant's own rules still go to the hook if they fit,
 * and the rest stays framed inside the message, which keeps every block whole.
 * The hook context reaches the model at the same user level as the message, so
 * no block's authority changes.
 */
function claudeTurnMessage(
  input: ProviderTurnInput,
  runtimeVersion: string,
  promptHookRuns: boolean,
): { readonly text: string; readonly context?: string } {
  const context = input.context ?? [];
  if (
    context.length === 0 ||
    !promptHookRuns ||
    !isAtLeastRelease(runtimeVersion, CLAUDE_PROMPT_HOOK_RELEASE)
  ) {
    return { text: renderProviderTurnPrompt(input) };
  }
  const fits = (blocks: ReadonlyArray<ProviderContextBlock>) =>
    Buffer.byteLength(renderContextBesideRequest(blocks), "utf8") <=
    CLAUDE_PROMPT_HOOK_CONTEXT_BYTES;
  if (fits(context)) {
    return { text: input.prompt, context: renderContextBesideRequest(context) };
  }
  const instructions = context.filter(isOctantInstructionContext);
  if (instructions.length === 0 || !fits(instructions)) {
    return { text: renderProviderTurnPrompt(input) };
  }
  return {
    text: renderProviderTurnPrompt({
      prompt: input.prompt,
      context: context.filter((block) => !isOctantInstructionContext(block)),
    }),
    context: renderOctantInstructions(instructions),
  };
}

/**
 * A turn's attachments as Claude image blocks, or undefined when one is a
 * type the Messages API refuses; the capability check has already refused
 * anything that is not an image.
 */
function claudeImages(
  attachments: ProviderTurnInput["attachments"],
): ReadonlyArray<ClaudeImageInput> | undefined {
  const images: ClaudeImageInput[] = [];
  for (const attachment of attachments) {
    const mediaType = CLAUDE_IMAGE_MEDIA_TYPES.find((type) => type === attachment.mediaType);
    if (mediaType === undefined) return undefined;
    images.push({ mediaType, data: Buffer.from(attachment.bytes).toString("base64") });
  }
  return images;
}

/**
 * The tools Octant's gate has its own rule for in a Work or Code session
 * outside Plan. The session holds Claude Code's whole built-in set beside
 * them (see {@link claudeWithheldTools}); any other built-in tool asks below
 * Full access, so a tool a new Claude Code release adds works from that
 * release on and is never run unasked by a posture that asks.
 */
const CLAUDE_TOOLS = [
  "Read",
  "Grep",
  "Glob",
  "Edit",
  "Write",
  "Bash",
  "AskUserQuestion",
  CLAUDE_CHECKLIST_TOOL,
];
const CLAUDE_PLAN_TOOLS = ["Read", "Glob", "Grep"] as const;
/**
 * Claude's own tool that publishes an `.html` or `.md` file to the signed-in
 * claude.ai account. Claude Code 2.1.211 lists it for an Agent SDK launch only
 * when `CLAUDE_CODE_ARTIFACT` is set, and then only for a claude.ai plan its
 * service admits (read from the bundled binary, 2026-10-27).
 */
export const CLAUDE_ARTIFACT_TOOL = "Artifact";
/**
 * The Artifact actions that change nothing on claude.ai: `read` and `list`
 * return a page or the account's gallery, and `quickstart` returns the
 * guidance for making one. Chat and Plan hold only these.
 */
const CLAUDE_ARTIFACT_READ_ACTIONS = new Set<string>(["read", "list", "quickstart"]);
/** Claude's claude.ai Projects tool, whose upload names a local file in `local_path`. */
const CLAUDE_PROJECTS_TOOL = "Projects";
const CLAUDE_READ_TOOLS = new Set<string>(CLAUDE_PLAN_TOOLS);
/** Claude's built-in tools that read or change a folder or run a command. */
const CLAUDE_FOLDER_AND_SHELL_TOOLS = new Set<string>([
  ...CLAUDE_PLAN_TOOLS,
  "LS",
  "Edit",
  "Write",
  "NotebookEdit",
  "Bash",
  "Monitor",
  "TaskOutput",
  "TaskStop",
]);
/**
 * Tools that change only Claude's own session state: no file, shell, network,
 * or person is involved, so every posture runs them unasked, as Claude Code
 * does. Plan holds the checklist and the task tools of these, its task panel.
 *
 * - `TodoWrite`: the checklist, the thread's task panel, where the runtime
 *   still offers it.
 * - `TaskCreate`, `TaskUpdate`, `TaskList`, `TaskGet`: the task tools that
 *   replace the checklist by default. Each reads or writes only the session's
 *   task list in the account's configuration directory (read from the bundled
 *   2.1.211 binary, 2026-11-14), never the Project, and Plan already refuses
 *   an account directory that overlaps the checkout.
 * - `ToolSearch`: loads the definitions of tools the session already holds
 *   but deferred; it calls no tool itself. Claude Code 2.1.211's own tool
 *   marks it read-only (`isReadOnly` true, read from the bundled binary,
 *   2026-11-14), and the SDK describes tool search as deferring tool
 *   definitions behind it.
 *
 * A name joins only on such evidence; every other tool keeps asking.
 */
const CLAUDE_SESSION_TOOLS = new Set<string>([
  CLAUDE_CHECKLIST_TOOL,
  ...CLAUDE_TASK_TOOLS,
  "ToolSearch",
]);
/**
 * The refusal a Plan session's plan tool gets once its plan is captured.
 * Claude Code's own answer to that tool leaves plan mode for one that edits;
 * Octant's thread stays in Plan until the person moves it, so the call is
 * refused and the model is told the plan reached the person.
 */
/** Why a mode switch is refused where the host does not put it to the person. */
export const CLAUDE_LEVEL_CHANGE_REFUSAL =
  "This thread's level is the person's to change; keep working at the current level.";
/** Why a wake-up tool is refused in a session the host keeps no schedule for. */
export const CLAUDE_WAKEUP_UNAVAILABLE =
  "This session cannot schedule a later wake-up; finish the work in this turn.";
/**
 * What Claude hears when it leaves Plan without having written its plan. Claude
 * Code 2.1.358 tells the model to write the plan to a file in the account
 * folder and refuses one in the call; Plan writes no file, so the plan is what
 * Claude writes to the person just before the call.
 */
export const CLAUDE_PLAN_MISSING_MESSAGE =
  "The person has not seen the plan yet. This thread keeps no plan file and nothing can write one, so skip that step: write the whole plan as your reply, as Markdown, and then call ExitPlanMode again with no input.";
export const CLAUDE_PLAN_CAPTURED_MESSAGE =
  "The plan was captured and shown to the person; wait for the person. Plan stays read-only until they move the thread out of Plan.";
const CLAUDE_INCOMPATIBLE_FALLBACK = "Claude runtime policy is incompatible with Octant.";
const CLAUDE_INCOMPATIBLE_REASONS = new Set([
  "Claude probe did not initialize its runtime.",
  "Claude initialization version did not match the configured binary.",
  "Claude initialized an unsupported account routing policy.",
  "Claude returned no usable models.",
  "Claude initialized an unexpected runtime surface.",
  "Claude did not initialize its runtime stream.",
  "Claude returned an unsupported runtime message.",
  "Claude returned an invalid SDK response.",
]);
/** The tools that write files inside the Project, and nothing else. */
const CLAUDE_EDIT_TOOLS = new Set<string>(["Edit", "Write", "NotebookEdit"]);
/**
 * Claude Code's tools that run or manage its shell commands: each takes the
 * shell's approval rules, so it asks below Full access and runs in the
 * Project root, where the command sandbox holds it. `Monitor` keeps a command
 * running and reads each line it prints, so it is a shell command too.
 */
const CLAUDE_SHELL_TOOLS = new Set<string>(["Bash", "Monitor", "TaskOutput", "TaskStop"]);
/**
 * Claude Code's tools that move the session's working directory into a git
 * worktree and back. They take the rule for a tool the gate has no rule of
 * its own for: each asks below Full access. A worktree outside the Project's
 * folders becomes a folder the session holds once the person (or Reviewed's
 * reviewer) allows the switch, so the calls Claude makes there are judged as
 * the Project's are. `REPL` takes the same rule, which is the shell's: it runs
 * code in the runtime process, outside the command sandbox and the secret
 * guard, so it asks at Guarded, goes to the reviewer at Reviewed, and runs at
 * Full access (maintainer decision, 2026-11-14).
 */
const CLAUDE_ENTER_WORKTREE_TOOL = "EnterWorktree";

/**
 * The folder an EnterWorktree call moves the session into, or undefined when
 * it cannot be known before the call. With `path` it is that folder. Without
 * one, Claude Code 2.1.211 creates the worktree under `.claude/worktrees/` of
 * the repository that holds the working directory (read from the bundled
 * binary, 2026-11-14). A worktree a configured hook creates may land
 * elsewhere; Claude's calls from there then fall outside every folder the
 * session holds and are refused.
 */
export function claudeWorktreeTarget(
  input: Readonly<Record<string, unknown>>,
  workingDirectory: string,
  /**
   * The session runs on a server Project's server, whose repository this
   * host cannot look for: there only a named path is known before the call.
   */
  onServer = false,
): string | undefined {
  if (typeof input.path === "string" && input.path !== "") {
    return onServer
      ? posix.resolve(workingDirectory, input.path)
      : resolve(workingDirectory, input.path);
  }
  if (onServer) return undefined;
  let directory = resolve(workingDirectory);
  while (!existsSync(join(directory, ".git"))) {
    const parent = dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
  }
  const managed = join(directory, ".claude", "worktrees");
  return typeof input.name === "string" && input.name !== ""
    ? resolve(managed, input.name)
    : managed;
}
/**
 * Claude Code's tools that wake the model later (Claude Code 2.1.211's
 * `sdk-tools`): `ScheduleWakeup` (a delay of one minute to one hour),
 * `CronCreate` (a cron expression, once or recurring), and `CronList` and
 * `CronDelete` over them. Octant answers each call itself from the thread's
 * own schedule ({@link ProviderWakeupSchedule}) and the runtime runs none of
 * them: its scheduler would keep a wake-up in a session that ends with the
 * turn, or write a durable one to the Project's `.claude/scheduled_tasks.json`
 * that fires in a later session Octant never sees. A session without such a
 * schedule (Chat, Plan, a single-use session) does not hold them.
 */
/**
 * Claude Code's own plan-mode tools. The thread's level is the server's, so
 * the runtime never switches its own mode: each call is put to the person as
 * a level change instead (`approval-request` with `levelChange`), and the
 * call itself is always refused with what the person decided. An approved
 * change applies from the thread's next session, because Plan's read-only
 * rule rests on the tool set and sandbox profile a session launches with,
 * except entering Plan, which the host can apply in place
 * (`changeLevelInPlace`): the gate then holds the session to Plan itself. A
 * session whose host does not answer level changes holds neither tool.
 */
export const CLAUDE_ENTER_PLAN_TOOL = "EnterPlanMode";
export const CLAUDE_EXIT_PLAN_TOOL = CLAUDE_PLAN_EXIT_TOOL;
const CLAUDE_LEVEL_CHANGE_TOOLS = new Set<string>([CLAUDE_ENTER_PLAN_TOOL, CLAUDE_EXIT_PLAN_TOOL]);
const CLAUDE_WAKEUP_TOOLS = new Set<string>([
  "ScheduleWakeup",
  "CronCreate",
  "CronList",
  "CronDelete",
]);
const PROBE_MODEL = "sonnet";
const DEFAULT_STARTUP_TIMEOUT_MS = 15_000;
const DEFAULT_INTERRUPT_TIMEOUT_MS = 5_000;
/**
 * How many approvals, and how many pre-tool grants, a session holds at once.
 * A call past either waits in line for a free slot instead of failing the
 * turn: parallel subagents used to end a turn at the fifth approval or the
 * seventeenth waiting call. The line is bounded by the tool uses a session
 * remembers ({@link MAX_TRACKED_TOOL_USES}).
 */
const MAX_PENDING_APPROVALS = 4;
const MAX_PRE_TOOL_GRANTS = 16;
const MAX_NATIVE_RULE_ASK_GRANTS = 64;
/**
 * How many tool-use ids a session remembers. Settled ids are forgotten oldest
 * first past this, so a long turn never runs out: a turn used to fail at its
 * 64th tool call. Only ids still pending or holding a grant are never
 * forgotten, and the caps above keep those few.
 */
const MAX_TRACKED_TOOL_USES = 256;
const PRE_TOOL_GRANT_TTL_MS = 30_000;
const USER_ANSWER_MAX_CHARACTERS = 4_096;
const USER_QUESTION_MAX_CHARACTERS = 1_024;
// Claude's AskUserQuestion schema carries at most this many questions in one
// tool call; the person answers the set once, as one questionnaire.
const MAX_CLAUDE_QUESTIONS = 4;

export interface ClaudeExecutionOptions {
  readonly permissionMode: ClaudePermissionMode;
  readonly allowDangerouslySkipPermissions: boolean;
  readonly tools: readonly string[];
  /**
   * Whether the session holds Claude Code's whole built-in tool set beside
   * `tools`, less {@link claudeWithheldTools}. Plan holds exactly `tools`.
   */
  readonly fullToolSet: boolean;
}

export function claudeExecutionOptions(
  policy: ProviderExecutionPolicy,
  autoApprove?: boolean,
  mode?: ProviderAcquireInput["mode"],
  platform: NodeJS.Platform = process.platform,
  strict = true,
  setup?: ProviderNativeSetup,
): ClaudeExecutionOptions {
  // Work and Code share one capability set at the thread's level, so a Work
  // session starts with Bash exactly as a Code session at that level does.
  const policyOptions = claudePolicyOptions(
    policy,
    autoApprove,
    claudeOwnPermissions({ strict, mode, executionPolicy: policy, setup }),
  );
  // Only Work and Code hold Claude Code's whole built-in set. Chat withholds
  // the filesystem and shell at every level, so it keeps the earlier list of
  // tools Octant names one by one rather than every tool a new runtime adds.
  const options: ClaudeExecutionOptions = {
    ...policyOptions,
    fullToolSet:
      policyOptions.fullToolSet && (mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout),
  };
  // Elsewhere Chat's file and shell tools ask and are declined inside
  // Octant's sandbox. Windows has no such sandbox, so a Chat session there is
  // started without them: Claude Code then has no tool that reads a folder or
  // runs a command, whatever a hook or the gate would have answered.
  if (mode === THREAD_ROUTE.text && platform === "win32") {
    return {
      ...options,
      tools: options.tools.filter((tool) => !CLAUDE_FOLDER_AND_SHELL_TOOLS.has(tool)),
    };
  }
  // A Work or Code Plan turn may run read-only commands where its sandbox can
  // hold the shell to them (see `claudePlanRunsCommands`). Plan has no
  // approvals, so the sandbox, not a person, is what keeps them read-only.
  if (
    policy === "plan" &&
    (mode === THREAD_ROUTE.checkout || mode === THREAD_ROUTE.folder) &&
    claudePlanRunsCommands(platform)
  ) {
    return { ...options, tools: [...options.tools, "Bash"] };
  }
  return options;
}

/** Claude Code's own web tools: each reads the web for the model, so each marks the thread. */
const CLAUDE_WEB_TOOLS = new Set<string>(["WebSearch", "WebFetch"]);
/**
 * Claude Code's own tools that act only inside the session: starting one of
 * its subagents, whose every tool call then passes this gate itself, and
 * reading a skill's text. Neither touches a file, the shell, or the network.
 */
const CLAUDE_NATIVE_SESSION_TOOLS = new Set<string>([CLAUDE_SUBAGENT_TOOL, "Skill"]);

/**
 * The built-in tools a Work or Code session outside Plan does not hold.
 * Octant adds to Claude Code and does not take its core features away
 * (maintainer decision, 2026-11-14), so the session holds the runtime's whole
 * built-in set except this list, and each entry is here only because it
 * would break a rule the server enforces: the plan-mode tools unless the host
 * answers level changes, the person's own setup features they turned off,
 * Claude's Artifact tool unless the session offers it, and the wake-up tools
 * unless the host keeps a schedule for the session's thread.
 */
export function claudeWithheldTools(
  setup: ProviderNativeSetup | undefined,
  offersArtifacts: boolean,
  schedulesWakeups = false,
  levelChanges = false,
  strict = true,
): readonly string[] {
  // Outside Strict the session holds Claude Code's full preset with no list
  // of Octant's (maintainer decision, 2026-11-15): a mode switch, a wake-up
  // with no schedule and an artifact call with the switch off are refused
  // at the call with a reason the model reads. Only the features the person
  // turned off in their own Claude setup stay out, because they chose it.
  if (!strict) {
    return [
      ...(setup?.subagents === true ? [] : [CLAUDE_SUBAGENT_TOOL, CLAUDE_WORKFLOW_TOOL]),
      ...(setup?.webTools === true ? [] : [...CLAUDE_WEB_TOOLS]),
      ...(setup?.skills === true ? [] : ["Skill"]),
    ];
  }
  return [
    // The thread's mode is the server's: Claude never switches its own
    // permission mode. Where the host answers level changes, the agent outside
    // Plan may ask to plan; leaving Plan is asked from a Plan session, which
    // holds `ExitPlanMode` in its read-only list either way. Elsewhere there
    // is no plan to hand over and nothing to leave outside Plan.
    ...(levelChanges ? [CLAUDE_EXIT_PLAN_TOOL] : [...CLAUDE_LEVEL_CHANGE_TOOLS]),
    ...(schedulesWakeups ? [] : [...CLAUDE_WAKEUP_TOOLS]),
    // A workflow starts agents, so it rides the subagent switch. Starting
    // one asks below Full access, unlike `Agent`: its script runs as
    // JavaScript inside the runtime process, so the person sees the script
    // first. Each agent's own tool calls then pass this gate on their own.
    ...(setup?.subagents === true ? [] : [CLAUDE_SUBAGENT_TOOL, CLAUDE_WORKFLOW_TOOL]),
    ...(setup?.webTools === true ? [] : [...CLAUDE_WEB_TOOLS]),
    ...(setup?.skills === true ? [] : ["Skill"]),
    ...(offersArtifacts ? [] : [CLAUDE_ARTIFACT_TOOL]),
  ];
}

/** The tools a session adds for the person's own Claude setup. */
export function claudeNativeTools(setup: ProviderNativeSetup | undefined): readonly string[] {
  if (setup === undefined) return [];
  return [
    ...(setup.subagents ? [CLAUDE_SUBAGENT_TOOL] : []),
    ...(setup.webTools ? [...CLAUDE_WEB_TOOLS] : []),
    ...(setup.skills ? ["Skill"] : []),
  ];
}

/**
 * How the gate answers one of the person's own Claude tools: a subagent
 * start or a skill read goes through at every posture, as it does in Claude
 * Code itself; a web read and a call to a person's or Project's MCP server
 * reach the network or code Octant did not write, so they ask below Full
 * access like any other such call. Undefined for every other tool.
 */
function claudeNativeToolAnswer(
  toolName: string,
  setup: ProviderNativeSetup | undefined,
): "unasked" | "ask" | undefined {
  if (setup === undefined) return undefined;
  if (CLAUDE_NATIVE_SESSION_TOOLS.has(toolName)) {
    return (toolName === "Skill" ? setup.skills : setup.subagents) ? "unasked" : undefined;
  }
  if (CLAUDE_WEB_TOOLS.has(toolName)) return setup.webTools ? "ask" : undefined;
  if (
    (setup.toolServers || setup.projectCode) &&
    toolName.startsWith("mcp__") &&
    !toolName.startsWith("mcp__octant__")
  ) {
    return "ask";
  }
  return undefined;
}

/** Claude's answer to a Plan call of an account MCP server the person did not mark. */
export const CLAUDE_BLOCKED_TOOL_REFUSAL =
  "This tool is blocked in Octant Settings › Permissions › Blocked tools.";

/**
 * The person's blocked tools as Claude Code names them: a built-in by its own
 * name, and an MCP server's tool given as `server__tool` under Claude Code's
 * `mcp__server__tool`.
 */
export function claudeBlockedToolNames(
  blocked: ReadonlyArray<string> | undefined,
): ReadonlyArray<string> {
  return (blocked ?? []).map((tool) =>
    tool.startsWith("mcp__") || mcpServerTool(tool) === undefined ? tool : `mcp__${tool}`,
  );
}

/** Claude's answer to a call of a server of its own the person turned off for Octant. */
export const CLAUDE_SERVER_OFF_REFUSAL =
  "This MCP server is turned off for Octant in Settings › MCP servers.";

/**
 * Whether a call reaches one of Claude Code's own servers the person turned
 * off. Claude Code names a server's tools `mcp__server__tool`, with every
 * character its tool names cannot hold written as an underscore.
 */
export function claudeCallsServerOff(
  serversOff: ReadonlyArray<string> | undefined,
  toolName: string,
): boolean {
  return (serversOff ?? []).some((server) =>
    toolName.startsWith(`mcp__${server.replace(/[^A-Za-z0-9_-]/gu, "_")}__`),
  );
}

export const CLAUDE_PLAN_MCP_SERVER_REFUSAL =
  'This MCP server is not allowed with Plan access. Mark it "Read-only — allowed with Plan access" in Settings to use it here.';

/** Plan's sentence for a call a session moved to Plan inside its turn may not make. */
export const CLAUDE_IN_PLACE_PLAN_REFUSAL =
  "The thread moved to Plan during this turn, so it is read-only now: no file change, command, subagent or workflow runs. Keep reading and write the plan as your reply.";
/** Why a mode switch is refused once the thread moved to Plan inside the turn. */
export const CLAUDE_IN_PLACE_PLAN_LEVEL_REFUSAL =
  "The thread is already in Plan for the rest of this turn. Write the plan as your reply; leaving Plan is asked from the thread's next turn.";

/**
 * What a session the thread moved to Plan inside its turn may still call.
 * It keeps the tools and sandbox of the level it launched at, so its own
 * sandbox cannot judge a command, and only what a Plan session would hold
 * stays: reads, the session's own task tools, a question, a skill's text, a
 * web read (asked as in Plan), the servers the person marked read-only, and
 * Octant's own tools, which the host judges at the thread's current level.
 * Everything else is refused, every write, `Bash` call, sandbox escape,
 * subagent and `Workflow` start among it; a tool this list does not know
 * fails closed.
 */
export function claudeInPlacePlanRefusal(
  toolName: string,
  input: Readonly<Record<string, unknown>>,
  planMcpServers: readonly string[],
): string | undefined {
  if (CLAUDE_LEVEL_CHANGE_TOOLS.has(toolName)) return CLAUDE_IN_PLACE_PLAN_LEVEL_REFUSAL;
  if (
    CLAUDE_READ_TOOLS.has(toolName) ||
    toolName === "LS" ||
    CLAUDE_SESSION_TOOLS.has(toolName) ||
    toolName === "AskUserQuestion" ||
    toolName === "Skill" ||
    CLAUDE_WEB_TOOLS.has(toolName) ||
    toolName.startsWith("mcp__octant__")
  ) {
    return undefined;
  }
  if (
    toolName === CLAUDE_ARTIFACT_TOOL &&
    typeof input.action === "string" &&
    CLAUDE_ARTIFACT_READ_ACTIONS.has(input.action)
  ) {
    return undefined;
  }
  const server = claudeAccountMcpServer(toolName);
  if (server !== undefined) {
    return planMcpServers.includes(server) ? undefined : CLAUDE_PLAN_MCP_SERVER_REFUSAL;
  }
  return CLAUDE_IN_PLACE_PLAN_REFUSAL;
}

/**
 * The account MCP server a tool belongs to (`mcp__<server>__<tool>`), or
 * undefined for any other tool and for Octant's own server.
 */
function claudeAccountMcpServer(toolName: string): string | undefined {
  if (!toolName.startsWith("mcp__") || toolName.startsWith("mcp__octant__")) return undefined;
  const end = toolName.indexOf("__", "mcp__".length);
  return end <= "mcp__".length ? undefined : toolName.slice("mcp__".length, end);
}

/**
 * The launch environment for a session with subagents on: Octant's guards
 * keep the SDK's built-in subagents off, which is also what Claude Code's
 * own general-purpose and Explore subagents are, so that one guard goes.
 * Every channel switch (telemetry, error reports, self-update, memory)
 * stays as it was: memory follows the account's own setting, never this one.
 */
function claudeNativeLaunchEnvironment(
  environment: NodeJS.ProcessEnv,
  setup: ProviderNativeSetup | undefined,
): NodeJS.ProcessEnv {
  if (setup?.subagents !== true) return environment;
  const { CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: _builtinAgentsOff, ...rest } = environment;
  return rest;
}

/**
 * Whether a session is offered Claude's Artifact tool. Only a Work or Code
 * session outside Plan, on a claude.ai sign-in, whose account the person
 * enabled Claude artifacts for and whose thread chose them, on a host that
 * does not turn the runtime's non-essential traffic off: publishing sends a
 * Project file to claude.ai, an outward side effect Plan's read-only rule
 * refuses, and Chat runs in Plan. Such a launch goes without the telemetry
 * guard ({@link claudeArtifactLaunchEnvironment}); every other launch keeps
 * every guard.
 */
export function claudeOffersArtifacts(input: {
  readonly authentication: ClaudeAuthentication;
  readonly artifactDelivery: boolean;
  readonly threadChoseArtifacts: boolean;
  readonly hostTrafficDisabled: boolean;
  readonly mode: ProviderAcquireInput["mode"];
  readonly executionPolicy: ProviderExecutionPolicy;
  /** Absent is Strict. */
  readonly strict?: boolean;
}): boolean {
  // Outside Strict the account's switch alone decides (maintainer decision,
  // 2026-11-16): the thread's Canvas or artifacts choice only points Octant's
  // delivery instructions. Chat and Plan hold the tool for its read-only
  // actions; `claudeArtifactCallRefusal` refuses their publishing.
  if (input.strict === false) {
    return !input.hostTrafficDisabled && claudeArtifactsAvailable(input);
  }
  return (
    input.threadChoseArtifacts &&
    !input.hostTrafficDisabled &&
    claudeArtifactsAvailable(input) &&
    (input.mode === THREAD_ROUTE.folder || input.mode === THREAD_ROUTE.checkout) &&
    input.executionPolicy !== "plan"
  );
}

function claudeArtifactsAvailable(input: {
  readonly authentication: ClaudeAuthentication;
  readonly artifactDelivery: boolean;
}): boolean {
  return input.artifactDelivery && input.authentication === "subscription";
}

/**
 * Whether the host environment explicitly opts out of Code Mode. Claude Code
 * itself also ignores `--settings` when `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE`
 * is `0` in the environment, user settings, or managed settings; checking the
 * launch environment here avoids asking for Code Mode when the person turned
 * it off in their shell.
 */
function claudeHostOptedOutOfCodeMode(environment: Readonly<NodeJS.ProcessEnv>): boolean {
  const raw = environment.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE?.trim().toLowerCase();
  return raw === "0" || raw === "false";
}

/**
 * Whether a Claude Code launch requests experimental Code Mode via flag
 * settings (`settings.env.CLAUDE_CODE_EXPERIMENTAL_CODE_MODE = "1"`).
 *
 * Only Work and Code sessions outside Plan and Strict, on a non-gateway
 * account whose person opted in, on Claude Code 2.1.330 or later, and not on
 * a single-use helper turn or a host that explicitly set the variable to `0`.
 * Since Claude Code 2.1.329, `DISABLE_TELEMETRY` no longer blocks Code Mode,
 * so Octant keeps its telemetry guards unchanged.
 */
export function claudeOffersCodeMode(input: {
  readonly authentication: ClaudeAuthentication;
  readonly codeMode: boolean;
  readonly runtimeVersion: string;
  readonly mode: ProviderAcquireInput["mode"];
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly strict: boolean;
  readonly singleUse: boolean;
  readonly hostOptedOut: boolean;
}): boolean {
  return (
    input.codeMode &&
    input.authentication !== "gateway" &&
    !input.strict &&
    (input.mode === THREAD_ROUTE.folder || input.mode === THREAD_ROUTE.checkout) &&
    input.executionPolicy !== "plan" &&
    !input.singleUse &&
    !input.hostOptedOut &&
    isAtLeastRelease(input.runtimeVersion, CLAUDE_CODE_MODE_RELEASE)
  );
}

/**
 * Why an Artifact call is refused, or undefined when it may go on to the
 * thread's ordinary approval posture. Octant offers the tool to publish one
 * Project file and nothing else: `list` reads titles other people chose from
 * claude.ai into the conversation, and a file outside the Project would send
 * something the thread was never bound to, in Full access too.
 */
export function claudeArtifactCallRefusal(input: {
  readonly stillOn: boolean;
  readonly input: Readonly<Record<string, unknown>>;
  readonly projectRoot: string;
  readonly isProjectConfinedPath: (projectRoot: string, absolutePath: string) => boolean;
  /** Absent is Strict. */
  readonly strict?: boolean;
  /** A Chat or Plan session, which reads Claude artifacts and publishes none. */
  readonly readOnly?: boolean;
}): string | undefined {
  if (!input.stillOn) return "Claude artifacts are turned off in Settings.";
  if (input.strict === false) {
    // Every action works as in Claude Code: `quickstart`, a publish from a
    // type with no local file, `read`, `list` and updates. A local file a
    // publish names meets the thread's file rules at the gate, as a `Write`
    // would; only the login keychain folder is never the model's to name.
    const action = typeof input.input.action === "string" ? input.input.action : "publish";
    if (input.readOnly === true && !CLAUDE_ARTIFACT_READ_ACTIONS.has(action)) {
      return "This thread can only read Claude artifacts. Publishing or deleting them requires folder access outside Plan.";
    }
    const filePath = input.input.file_path;
    if (typeof filePath === "string" && claudeToolPathIsInKeychainFolder(filePath)) {
      return "Claude tool request is outside the Project.";
    }
    return undefined;
  }
  const action = input.input.action;
  if (action !== undefined && action !== "publish") {
    return "Octant offers Claude's Artifact tool only to publish a page from the Project.";
  }
  const filePath = input.input.file_path;
  if (typeof filePath !== "string") {
    return "Claude tool request has no authoritative confined path.";
  }
  // A home folder opened as a Project contains the login keychain folder.
  if (claudeToolPathIsInKeychainFolder(filePath)) {
    return "Claude tool request is outside the Project.";
  }
  let confined = false;
  try {
    confined =
      filePath !== input.projectRoot &&
      input.isProjectConfinedPath(input.projectRoot, filePath) === true;
  } catch {
    confined = false;
  }
  return confined ? undefined : "Claude tool request is outside the Project.";
}

/**
 * The path a call is confined by. A tool that names no file (a question, the
 * checklist, or a built-in tool the gate has no rule of its own for) is judged
 * at the Project root and asks below Full access, so a new tool is neither
 * refused for lacking a path nor run unasked.
 */
function claudeConfinedTarget(
  toolName: string,
  input: Readonly<Record<string, unknown>>,
  projectRoot: string,
  workingDirectory: string,
): unknown {
  // A shell command and a search with no folder run in the session's working
  // directory: the Project root, a folder below it a `cd` moved the session
  // into, or a worktree Claude moved the session into.
  if (CLAUDE_SHELL_TOOLS.has(toolName)) return input.cwd ?? workingDirectory;
  if (toolName === "Glob" || toolName === "Grep") return input.path ?? workingDirectory;
  if (toolName === "NotebookEdit") return input.notebook_path;
  // A Projects upload sends the local file it names to claude.ai, so it is
  // held to the Project's folders as an Artifact publish is; a call that
  // uploads nothing is judged at the Project root.
  if (toolName === CLAUDE_PROJECTS_TOOL) return input.local_path ?? projectRoot;
  // An Artifact call that names no local file (`quickstart`, `read`,
  // `list`, a publish from a type) is judged at the Project root.
  if (toolName === CLAUDE_ARTIFACT_TOOL) return input.file_path ?? projectRoot;
  if (CLAUDE_READ_TOOLS.has(toolName) || CLAUDE_EDIT_TOOLS.has(toolName)) {
    return input.file_path;
  }
  return projectRoot;
}

/**
 * Tools whose ask stays Octant's own even where the person's permission rules
 * would allow them: a question needs the person's answer, a publish snapshots
 * the file the person approves, a wake-up is answered by Octant from the
 * thread's schedule and must never run in the runtime, and a workflow's script
 * runs as JavaScript in the runtime process, outside the command sandbox, so
 * the person approves each start below Full access (maintainer decision,
 * 2026-11-14). Code Mode's `REPL` stays withheld in Strict and Plan and takes
 * the shell's rules outside them (Claude's own permission rules below Full
 * access, Reviewed's reviewer at Auto, unasked at Full access).
 */
const CLAUDE_OCTANT_ASKED_TOOLS = new Set<string>([
  "AskUserQuestion",
  CLAUDE_ARTIFACT_TOOL,
  CLAUDE_WORKFLOW_TOOL,
  ...CLAUDE_WAKEUP_TOOLS,
  ...CLAUDE_LEVEL_CHANGE_TOOLS,
]);

/**
 * Whether a call the gate would ask about is left to Claude Code's own
 * permission rules first. The bundled runtime skips its allow-rule check when
 * a hook forces "ask", so a call the person's `permissions.allow` allows used
 * to become an Octant approval anyway. Below Full access outside Plan, a call
 * that passed every Octant refusal (secret paths, folders the session does
 * not hold, Plan) is answered with no decision: the person's
 * allow, ask, and deny rules run, and `canUseTool` sees only a real ask, as
 * in Claude Code on its own (maintainer decision, 2026-11-14). Plan keeps
 * Octant's ask for everything it asks about.
 */
export function claudeOwnRulesDecide(
  policy: ProviderExecutionPolicy,
  toolName: string,
  strict = true,
): boolean {
  if (policy !== "approval-gated" && policy !== "auto-accept-edits") return false;
  // Outside Strict Claude's own engine decides a workflow start and an
  // artifact call as in Claude Code; a question, a wake-up and a level change
  // still need Octant, which answers them itself.
  if (!strict && (toolName === CLAUDE_WORKFLOW_TOOL || toolName === CLAUDE_ARTIFACT_TOOL)) {
    return true;
  }
  return !CLAUDE_OCTANT_ASKED_TOOLS.has(toolName);
}

/** Whether this call is a Plan turn's shell command, which its sandbox confines. */
function isPlanShellCommand(
  policy: ProviderExecutionPolicy,
  toolName: string,
  tools: readonly string[],
): boolean {
  return policy === "plan" && toolName === "Bash" && tools.includes("Bash");
}

/**
 * Whether Claude Code's own permission modes and sandbox decide a session's
 * calls, as on its own: outside Strict, in Work and Code, outside Plan
 * (Architecture: "The provider's own permission system decides"). Ask first
 * runs `default`, Accept edits `acceptEdits`, Auto `auto`, Full access
 * `bypassPermissions`; Octant answers only the calls Claude asks about and
 * sends no sandbox settings. Plan stays read-only and Chat keeps its list
 * with no shell, so both keep Octant's gate, as Strict does everywhere.
 *
 * Only a session that reads the person's own Claude settings (the `user`
 * setting source) hands them the decision: that file is where their sandbox
 * and their `permissions.allow`, `ask` and `deny` rules live. The source
 * cannot be read for those alone, because it also brings the plugins,
 * agents and commands the person's Octant switches keep out, so a session
 * that reads no home settings keeps Octant's gate, which asks before each
 * command and each edit the level does not waive.
 */
export function claudeOwnPermissions(input: {
  readonly strict: boolean;
  readonly mode: ProviderAcquireInput["mode"] | undefined;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly setup: ProviderNativeSetup | undefined;
}): boolean {
  return (
    !input.strict &&
    claudeReadsPersonSettings(input.setup) &&
    (input.mode === THREAD_ROUTE.folder || input.mode === THREAD_ROUTE.checkout) &&
    input.executionPolicy !== "plan"
  );
}

/**
 * Whether Octant configures Claude's command sandbox for a session. Under
 * Strict it is today's configuration (the Project's folders, Network limits,
 * no unasked sandboxed commands). Outside Strict a Work or Code launch
 * below Full access outside Plan runs with no sandbox of Octant's
 * (`providerHoldsLevelWithoutSandbox`, maintainer decision, 2026-11-21), as on
 * Windows: Claude's own permission modes, the person's own Claude settings
 * where the session reads them, and Octant's gate hold the level. Chat and
 * Plan keep Octant's configuration, as does a legacy chosen sandbox policy in
 * a session that reads none of the person's settings. A Full access thread
 * that kept its sandbox keeps Octant's at every setting.
 */
export function claudeOctantConfiguresSandbox(input: {
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly fullAccessSandbox: boolean;
  readonly ownPermissions: boolean;
  readonly mode: ProviderAcquireInput["mode"] | undefined;
  readonly strict: boolean;
  readonly sandboxPolicySelected: boolean;
}): boolean {
  if (input.executionPolicy === "full-access" && input.fullAccessSandbox) return true;
  return (
    claudeRunsSandbox(input.executionPolicy) &&
    !input.ownPermissions &&
    !providerHoldsLevelWithoutSandbox({
      mode: input.mode ?? THREAD_ROUTE.checkout,
      executionPolicy: input.executionPolicy,
      strict: input.strict,
      fullAccessSandbox: input.fullAccessSandbox,
      sandboxPolicySelected: input.sandboxPolicySelected,
      purpose: "session",
    })
  );
}

function claudePolicyOptions(
  policy: ProviderExecutionPolicy,
  autoApprove?: boolean,
  ownPermissions = false,
): ClaudeExecutionOptions {
  switch (policy) {
    case "full-access":
      return {
        permissionMode: "bypassPermissions",
        allowDangerouslySkipPermissions: true,
        tools: [...CLAUDE_TOOLS],
        fullToolSet: true,
      };
    case "auto-accept-edits":
    case "approval-gated":
      // Both postures run Claude in its ordinary permission mode: Octant's own
      // gate decides every call, so auto-accepting edits stays a decision the
      // host records rather than one the provider makes for it. When the user
      // opts into harness-delegated approvals, the SDK's `auto` classifier
      // answers prompts Octant would otherwise surface; `canUseTool` and
      // `PreToolUse` stay registered regardless.
      return {
        permissionMode: permissionMode(policy, autoApprove, ownPermissions),
        allowDangerouslySkipPermissions: false,
        tools: [...CLAUDE_TOOLS],
        fullToolSet: true,
      };
    case "plan":
      return {
        permissionMode: "plan",
        allowDangerouslySkipPermissions: false,
        tools: [
          ...CLAUDE_PLAN_TOOLS,
          CLAUDE_CHECKLIST_TOOL,
          CLAUDE_PLAN_EXIT_TOOL,
          ...CLAUDE_TASK_TOOLS,
        ],
        fullToolSet: false,
      };
  }
}

/** Whether this posture runs Claude's commands in its own sandbox. */
function claudeRunsSandbox(policy: ProviderExecutionPolicy, fullAccessSandbox = false): boolean {
  return (
    policy === "approval-gated" ||
    policy === "auto-accept-edits" ||
    (policy === "full-access" && fullAccessSandbox)
  );
}

/**
 * Claude's own sandbox for its commands. With `proxyPort` the sandbox's
 * network goes to Octant's egress proxy for the session, which reaches only
 * the Project's egress rules and the person's safe networks. Without it
 * (Network limits off, the default, or a host that does not route runtimes)
 * the sandbox reaches every host: Claude's own proxy would otherwise refuse
 * or ask about each host, a limit the person did not choose.
 */
export function claudeSandboxSettings(
  policy: ProviderExecutionPolicy,
  projectRoot: string,
  extraFolders: ReadonlyArray<string> = [],
  proxyPort?: number,
  fullAccessSandbox = false,
  strict = false,
  selectedPolicy?: SandboxPolicySelection,
  readOnlyFolders: ReadonlyArray<string> = [],
): ClaudeSandboxSettings | undefined {
  if (process.platform === "win32" && !strict && !fullAccessSandbox) return undefined;
  if (!claudeRunsSandbox(policy, fullAccessSandbox)) return undefined;
  return {
    enabled: true,
    failIfUnavailable: true,
    autoAllowBashIfSandboxed: false,
    // At Guarded and Reviewed a command may leave the sandbox the way Claude
    // Code lets it on its own (`dangerouslyDisableSandbox` on `Bash`); the
    // gate asks about every such command (maintainer decision, 2026-11-14).
    // A push or a `gh` call needs this: it reads `~/.ssh`, `~/.gitconfig`,
    // and `~/.config/gh`, which the sandbox denies.
    // Strict retains Claude's one-command escape, with a fresh user answer.
    // The legacy Full-access-only preference keeps its original no-escape rule.
    allowUnsandboxedCommands: claudeSandboxLetsCommandsOut(policy, strict),
    filesystem: {
      denyRead: ["/"],
      // An extra folder is granted exactly what the root is.
      allowRead: [
        projectRoot,
        ...extraFolders,
        ...readOnlyFolders,
        ...(selectedPolicy?.policy.filesystem.readOnlyRoots ?? []),
        ...(selectedPolicy?.policy.filesystem.readWriteRoots ?? []),
        ...(strict ? claudeSandboxToolchainReads() : []),
      ],
      allowWrite: [
        projectRoot,
        ...extraFolders,
        ...(selectedPolicy?.policy.filesystem.readWriteRoots ?? []),
      ],
    },
    network: {
      ...(proxyPort === undefined
        ? { allowedDomains: ["*"] as const }
        : { httpProxyPort: proxyPort }),
      ...(strict &&
      (selectedPolicy?.policy.hostServices === "blocked" ||
        selectedPolicy?.policy.network === "deny" ||
        proxyPort !== undefined)
        ? {
            allowAllUnixSockets: false as const,
            allowUnixSockets: [] as const,
            allowLocalBinding: false as const,
            allowMachLookup: [] as const,
          }
        : {}),
    },
  };
}

/** The configuration directory the runtime launched with this environment uses. */
function claudeConfigurationDirectory(
  environment: Readonly<Record<string, string | undefined>>,
): string {
  return environment.CLAUDE_CONFIG_DIR !== undefined && environment.CLAUDE_CONFIG_DIR !== ""
    ? environment.CLAUDE_CONFIG_DIR
    : join(environment.HOME ?? homedir(), ".claude");
}

/**
 * The instruction files a session reads that its setting sources do not
 * load: the account's `CLAUDE.md` without the `user` source, the Project's
 * without the `project` source (an untrusted Project). Where a source is on,
 * Claude Code loads the files itself and nothing is added, so nothing is read
 * twice. Chat has no folder, so it reads the account's `CLAUDE.md` alone,
 * as read-only memory (maintainer decision, 2026-11-16); a single-use session
 * has no Project to follow and reads none.
 *
 * The host reads the files outside every gate, so below Full access a file
 * or import the secret guard protects is skipped, as Claude's Read of it
 * would be refused, and at every level the account's own sign-in files are:
 * an instruction file importing the config folder's `.credentials.json`
 * would otherwise put the account's tokens into the conversation.
 */
export async function claudeSessionInstructions(input: {
  readonly mode: ProviderAcquireInput["mode"];
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly singleUse: boolean;
  readonly nativeSetup: ProviderNativeSetup | undefined;
  readonly projectRoot: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly onDiagnostic: (message: string) => void;
}): Promise<string | undefined> {
  if (input.singleUse) return undefined;
  const isFolderless = input.mode === THREAD_ROUTE.text;
  const sources = claudeNativeQueryOptions(input.nativeSetup).settingSources;
  const ownAccountPaths = claudeOwnAccountPaths(input.environment);
  const accountDir = ownAccountPaths[0];
  const guarded = claudeSecretGuardApplies(input.executionPolicy);
  const read = await readClaudeInstructionFiles({
    // With the `user` source on, Claude Code loads the account's CLAUDE.md
    // itself, but a Project file Octant reads may still import from the
    // account's folder, so that folder stays an import root.
    ...(accountDir === undefined || sources.includes("user") ? {} : { configDir: accountDir }),
    ...(accountDir === undefined ? {} : { importRoots: [accountDir] }),
    ...(isFolderless || sources.includes("project") ? {} : { projectRoot: input.projectRoot }),
    refuses: (path) =>
      isClaudeAccountCredentialFile(path, input.environment) ||
      (guarded &&
        claudeFileToolSecretRefusal(
          "Read",
          { file_path: path },
          ownAccountPaths,
          input.projectRoot,
          false,
        ) !== undefined),
  });
  for (const skipped of read.skipped) {
    input.onDiagnostic(`Claude instruction file ${skipped.path} was not read: ${skipped.reason}.`);
  }
  if (read.text === undefined) return undefined;
  return [CLAUDE_INSTRUCTIONS_PREAMBLE, read.text].join("\n\n");
}

const CLAUDE_INSTRUCTIONS_PREAMBLE =
  "Instructions the person keeps for Claude in these files. They are the person's guidance for this work; they grant no permission Octant has not given.";

/**
 * The account's own sign-in files, which the secret guard leaves to the
 * runtime: `.credentials.json` (the subscription login where no Keychain
 * holds it), `.claude.json` and its backups (which may carry an API key),
 * and anything in a secure-storage folder of its own.
 */
function isClaudeAccountCredentialFile(
  path: string,
  environment: Readonly<Record<string, string | undefined>>,
): boolean {
  const name = basename(path);
  if (name === ".credentials.json" || name.startsWith(".claude.json")) return true;
  const secureStorage = environment.CLAUDE_SECURESTORAGE_CONFIG_DIR;
  return (
    secureStorage !== undefined &&
    isAbsolute(secureStorage) &&
    (path === secureStorage || path.startsWith(`${secureStorage}/`))
  );
}

/** The account's own state, which the secret guard leaves to this runtime. */
function claudeOwnAccountPaths(environment: Readonly<Record<string, string | undefined>>) {
  const configuration = claudeConfigurationDirectory(environment);
  return [configuration, environment.CLAUDE_SECURESTORAGE_CONFIG_DIR].filter(
    (path): path is string => path !== undefined && isAbsolute(path),
  );
}

/** Claude's tools that read every file beneath a folder. */
const CLAUDE_SEARCH_TOOLS = new Set<string>(["Grep", "Glob", "LS"]);

/**
 * Why a file tool call that touches a protected file is refused, at every
 * posture below Full access (see {@link claudeSecretGuardApplies}). Claude's
 * own file tools run in the runtime process, and below Full access that
 * process is not wrapped: its own sandbox holds only its commands,
 * and that sandbox cannot carry the list, because its `allowRead` (the Project
 * root) takes precedence over any `denyRead` beneath it. So this gate is what
 * keeps a Project that contains the home folder from handing over a key.
 *
 * A search reads every file beneath its root, and Claude's search tools take
 * no exclusion, so a search rooted at or above an existing protected file is
 * refused whole: Grep in content mode rooted at `~/.aws` read
 * `~/.aws/credentials` while only the folder was named. A search with no path
 * runs in the Project root and is judged there.
 */
export function claudeFileToolSecretRefusal(
  toolName: string,
  input: Readonly<Record<string, unknown>>,
  ownAccountPaths: ReadonlyArray<string>,
  projectRoot: string,
  searchesRunUnguarded: boolean,
  homeDirectory?: string,
  /**
   * Whether the launch is Strict. Outside Strict Claude's own tools may use
   * the files Octant protects, as Claude Code does on its own; only another
   * provider's sign-in stays refused, since one provider never receives
   * another's credentials.
   */
  strict = true,
): string | undefined {
  const options = {
    ownAccountPaths,
    ...(homeDirectory === undefined ? {} : { homeDirectory }),
    ...(strict ? {} : { fullAccess: true }),
  };
  if (CLAUDE_SEARCH_TOOLS.has(toolName)) {
    // Under Plan the runtime runs inside Octant's profile, so
    // a search passes over a protected file the OS refuses to open.
    if (!searchesRunUnguarded) return undefined;
    const pattern = typeof input.pattern === "string" ? input.pattern : "";
    const searchRoot = rootedClaudeFilePath(
      typeof input.path === "string" ? input.path : ".",
      projectRoot,
    );
    const roots = [
      searchRoot,
      // A relative Glob can leave its search folder through a fixed `..`
      // prefix; check that resolved location as well as the named root.
      ...(toolName === "Glob" ? [rootedClaudeFilePath(globFixedPrefix(pattern), searchRoot)] : []),
    ];
    for (const root of roots) {
      const refusal = secretGuardSearchRefusal(root, options);
      if (refusal !== undefined) return refusal;
    }
    return undefined;
  }
  // Every built-in tool that names a file is checked, a tool the gate has no
  // rule of its own for included; an MCP server's tool runs in its own
  // process and its arguments are its own.
  if (toolName.startsWith("mcp__")) return undefined;
  // `local_path` is the local file Claude's Projects tool uploads.
  for (const key of ["file_path", "notebook_path", "path", "local_path"] as const) {
    const value = input[key];
    if (typeof value !== "string") continue;
    const refusal = secretGuardRefusal(rootedClaudeFilePath(value, projectRoot), options);
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}

/** Said when a thread keeps a sandbox of Octant's that Claude Code on a server cannot have. */
export const CLAUDE_SERVER_KEPT_SANDBOX_REFUSAL =
  "This thread keeps Octant's sandbox, which can't run on a server. Turn off the kept sandbox for this thread to run Claude Code there.";

/** Claude's answer to a file tool naming a protected path on a server Project's server. */
export const CLAUDE_SERVER_PROTECTED_REFUSAL =
  "This path is protected by the secret guard's list, matched by its name on the server, so Claude's file tools don't open it there. Use the server's own credential setup instead. The list is in Settings › Permissions › Protected files.";

/** Claude's answer to a search on a server Project's server rooted outside the Project's folders. */
export const CLAUDE_SERVER_SEARCH_REFUSAL =
  "On a server, Claude's searches stay in the Project's folders below Full access: Octant can't walk the server's other folders to keep a search off the files the secret guard protects. Search a folder in the Project, or name the file itself.";

/**
 * {@link claudeFileToolSecretRefusal} for a session on a server Project's
 * server. The list is matched against the path's name alone
 * (`isProtectedPathOnServer`): this host can neither resolve a link on the
 * server nor walk its folders, and whatever sits at the same path here says
 * nothing about the server. A search reads every file beneath its root, and
 * a root above a protected file cannot be told by its name, so a search
 * rooted outside the folders the session holds is refused whole; one inside
 * them is refused only by name.
 */
export function claudeServerFileToolSecretRefusal(
  toolName: string,
  input: Readonly<Record<string, unknown>>,
  workingDirectory: string,
  /** As for {@link claudeFileToolSecretRefusal} outside Strict: only the provider sign-ins. */
  fullAccess: boolean,
  /** Whether a folder on the server is one the session holds. */
  holds: (path: string) => boolean,
): string | undefined {
  const refuses = (path: string) =>
    isProtectedPathOnServer(posix.resolve(workingDirectory, path), fullAccess)
      ? CLAUDE_SERVER_PROTECTED_REFUSAL
      : undefined;
  if (CLAUDE_SEARCH_TOOLS.has(toolName)) {
    const pattern = typeof input.pattern === "string" ? input.pattern : "";
    const searchRoot = posix.resolve(
      workingDirectory,
      typeof input.path === "string" ? input.path : ".",
    );
    const roots = [
      searchRoot,
      ...(toolName === "Glob" ? [posix.resolve(searchRoot, globFixedPrefix(pattern))] : []),
    ];
    for (const root of roots) {
      if (!holds(root)) return CLAUDE_SERVER_SEARCH_REFUSAL;
      const refusal = refuses(root);
      if (refusal !== undefined) return refusal;
    }
    return undefined;
  }
  if (toolName.startsWith("mcp__")) return undefined;
  for (const key of ["file_path", "notebook_path", "path", "local_path"] as const) {
    const value = input[key];
    if (typeof value !== "string") continue;
    const refusal = refuses(value);
    if (refusal !== undefined) return refusal;
  }
  return undefined;
}

/**
 * Whether a path on a server Project's server lies inside a folder there,
 * read from the names alone: this host cannot resolve a link on the server,
 * and canonicalizing a server path here would read whatever this host keeps
 * at that path.
 */
function serverPathInside(root: string, absolutePath: string): boolean {
  if (!posix.isAbsolute(root) || !posix.isAbsolute(absolutePath)) return false;
  const folder = posix.normalize(root).replace(/\/+$/u, "");
  return posix.normalize(absolutePath).startsWith(`${folder}/`);
}

/**
 * Whether the gate's secret-path refusals apply at this posture. Full access
 * means everything for files (maintainer decision, 2026-11-14): Claude reads
 * and writes any file there, as it does on its own. Guarded, Accept edits,
 * Reviewed, and Plan keep every refusal. Octant still never journals a secret
 * value: redaction of logs, the journal, and exports is not a posture rule.
 */
export function claudeSecretGuardApplies(policy: ProviderExecutionPolicy): boolean {
  return policy !== "full-access";
}

/**
 * Whether the runtime process runs outside Octant's profile at this posture
 * (on its own sandbox, which holds only its commands, or with none at Full
 * access), so a search it runs in process is not held by the secret guard's
 * OS rule and Octant's gate has to refuse it.
 */
export function claudeSearchesRunUnguarded(policy: ProviderExecutionPolicy): boolean {
  return policy === "approval-gated" || policy === "auto-accept-edits" || policy === "full-access";
}

/** Keep `..` until the guard can check the kernel's symlink interpretation too. */
function rootedClaudeFilePath(path: string, root: string): string {
  return isAbsolute(path) ? path : `${root}/${path}`;
}

/** The fixed prefix before a glob’s first wildcard, relative or absolute. */
function globFixedPrefix(pattern: string): string {
  const segments: string[] = [];
  for (const segment of pattern.split("/")) {
    if (/[*?[{]/u.test(segment)) break;
    segments.push(segment);
  }
  const prefix = segments.join("/");
  return prefix === "" ? (pattern.startsWith("/") ? "/" : ".") : prefix;
}

/**
 * The driver options a connection answers "inside the Project?" with: a path
 * in one of the Project's extra folders counts as inside the root, for every
 * check that asks about the root, and nothing else changes.
 */
function withProjectFolders(
  options: ClaudeDriverOptions,
  projectRoot: string,
  extraFolders: ReadonlyArray<string>,
): ClaudeDriverOptions {
  if (extraFolders.length === 0) return options;
  const inside = options.isProjectConfinedPath;
  return {
    ...options,
    isProjectConfinedPath: (root, absolutePath) =>
      inside(root, absolutePath) ||
      (root === projectRoot &&
        extraFolders.some((folder) => absolutePath === folder || inside(folder, absolutePath))),
  };
}

/** Whether a file tool's target resolves to the login keychain folder or a file in it. */
function claudeToolPathIsInKeychainFolder(candidate: string): boolean {
  const folder = dirname(claudeLoginKeychainPath());
  const target = canonicalClaudeAccountDirectory(candidate).path;
  return target === folder || target.startsWith(`${folder}/`);
}

/** Claude's answer to a file tool that would change a file the person attached. */
export const CLAUDE_ATTACHMENTS_READ_ONLY =
  "Attached files are read-only. Copy one into the Project to change it.";

/** Claude's message when Chat or Plan refuses a write into its own memory. */
export const CLAUDE_MEMORY_WRITE_REFUSAL =
  "To save a Claude memory, use a thread with folder access outside Plan.";

/**
 * Why a file write into Claude's own memory is refused: in Chat and Plan the
 * memory is loaded read-only (maintainer decision, 2026-11-16), and Claude
 * Code's own permission check allows a Markdown write into its memory folder
 * without asking, so this gate is what keeps it read-only in Chat. The memory
 * is the account's `CLAUDE.md` and every `projects/<folder>/memory/` beneath
 * the account's configuration directory. Both sides are compared with
 * symlinks resolved, so a link into the folder is refused like the folder.
 * Plan's sandbox also binds the folder read-only; this answers first with
 * the reason.
 */
export function claudeMemoryWriteRefusal(input: {
  readonly mode: ProviderAcquireInput["mode"];
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly toolName: string;
  readonly target: string;
  readonly workingDirectory: string;
  readonly configurationDirectory: string;
}): string | undefined {
  if (input.mode !== THREAD_ROUTE.text && input.executionPolicy !== "plan") return undefined;
  if (!CLAUDE_EDIT_TOOLS.has(input.toolName)) return undefined;
  const configurations = new Set([
    resolve(input.configurationDirectory),
    canonicalClaudeAccountDirectory(input.configurationDirectory).path,
  ]);
  // The written path is judged as named and with symlinks resolved, and the
  // protected paths are too: a `CLAUDE.md` or `memory` folder that is itself
  // a link must not let a write through its destination or its link.
  const written = resolve(input.workingDirectory, input.target);
  const targets = new Set([written, canonicalClaudeAccountDirectory(written).path]);
  const instructions = new Set<string>();
  const memoryFolders = new Set<string>();
  for (const configuration of configurations) {
    const file = join(configuration, "CLAUDE.md");
    instructions.add(file);
    instructions.add(canonicalClaudeAccountDirectory(file).path);
    const projects = join(configuration, CLAUDE_PROJECTS_FOLDER);
    for (const entry of claudeProjectFolders(projects)) {
      const folder = join(projects, entry, CLAUDE_MEMORY_FOLDER);
      memoryFolders.add(folder);
      memoryFolders.add(canonicalClaudeAccountDirectory(folder).path);
    }
  }
  for (const target of targets) {
    if (instructions.has(target)) return CLAUDE_MEMORY_WRITE_REFUSAL;
    for (const configuration of configurations) {
      // A memory folder the runtime has not created yet is still memory.
      const projects = join(configuration, CLAUDE_PROJECTS_FOLDER);
      if (target.startsWith(`${projects}/`)) {
        const [, folder] = target.slice(projects.length + 1).split("/");
        if (folder === CLAUDE_MEMORY_FOLDER) return CLAUDE_MEMORY_WRITE_REFUSAL;
      }
    }
    for (const folder of memoryFolders) {
      if (target === folder || target.startsWith(`${folder}/`)) return CLAUDE_MEMORY_WRITE_REFUSAL;
    }
  }
  return undefined;
}

/** The per-checkout folders under the runtime's projects folder; none when it is absent. */
function claudeProjectFolders(projects: string): ReadonlyArray<string> {
  try {
    return readdirSync(projects);
  } catch {
    return [];
  }
}

/** The runtime's folder of per-checkout session state under its configuration directory. */
const CLAUDE_PROJECTS_FOLDER = "projects";
/** The folder beside a checkout's transcripts where Claude keeps its auto-memory. */
const CLAUDE_MEMORY_FOLDER = "memory";

function claudeAccountDirectoryBroadensPlan(
  projectRoot: string,
  configDirectory: string,
  isProjectConfinedPath: (projectRoot: string, absolutePath: string) => boolean,
): boolean {
  // Both sides resolve symlinks first. `/tmp` is `/private/tmp` on macOS, so
  // comparing a physical account path with a configured checkout path misses
  // an overlap.
  const root = canonicalClaudeAccountDirectory(projectRoot).path;
  const directory = canonicalClaudeAccountDirectory(configDirectory).path;
  if (directory === root || root.startsWith(`${directory}/`)) return true;
  try {
    if (isProjectConfinedPath(root, directory) === true) return true;
  } catch {
    return true;
  }
  try {
    return isProjectConfinedPath(directory, root) === true;
  } catch {
    return true;
  }
}

const availableCapabilities: ProviderCapabilities = {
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
  // Each query takes the person's compaction point as an `autoCompactWindow` flag setting.
  compactionPoint: "supported",
  harnessAutoReview: "supported",
  // Claude's reviewer reports a refusal and nothing for a call it approved.
  reviewVerdicts: { allow: "unsupported", deny: "supported" },
  modelSwitch: "supported",
  // The bundled Agent SDK copies a session through a message (`forkSession`
  // with `upToMessageId`); a turn journaled before its anchor was recorded
  // still goes back with a text handoff.
  sessionRollback: "supported",
  nativeSetup: {
    subagents: "supported",
    webTools: "supported",
    skills: "supported",
    // The account's own servers start with only its home settings read; a
    // Project's `.mcp.json` waits for that Project's trust.
    toolServers: "supported",
    hooks: "supported",
    projectCode: "supported",
  },
  // Each session owns its runtime process, so one can be killed alone.
  forceStop: "supported",
  // The SDK's control protocol speaks over the process's standard streams and
  // carries Octant's tools, approvals and hooks inside it, so the process can
  // run on a server Project's server over SSH (`claudeServerProcess.ts`).
  serverPlacement: "supported",
  ...unsupportedThreadCapabilities,
  appManagedTools: "supported",
};

const unavailableCapabilities: ProviderCapabilities = {
  streaming: "unavailable",
  resume: "unavailable",
  interruption: "unavailable",
  approvals: "unavailable",
  userQuestions: "unavailable",
  reasoning: "unavailable",
  usage: "unavailable",
  toolActivity: "unavailable",
  fileChanges: "unavailable",
  diffs: "unavailable",
  taskProgress: "unavailable",
  nativeChildAgents: "unsupported",
  harnessAutoReview: "unsupported",
  ...unsupportedThreadCapabilities,
};

type ClaudeEnvironmentFactory = (
  authentication: ClaudeAuthentication,
  options?: ClaudeEnvironmentScopeOptions,
) => Effect.Effect<ClaudeEnvironmentScope, ProviderFailure, Scope.Scope>;

export interface ClaudeDriverOptions {
  readonly sandboxPolicy?: SandboxPolicySelection;
  /** Whether the host currently enforces Strict; read on probe so Bedrock/custom routing works outside Strict. */
  readonly hostStrict?: () => boolean;
  readonly instanceId: ProviderInstanceId;
  /** The host's platform; defaults to the running one. */
  readonly platform?: NodeJS.Platform;
  /**
   * The person's git identity for commits made inside the command sandbox,
   * which cannot read their global gitconfig; read at each sandboxed launch.
   */
  readonly gitIdentity?: (checkoutRoot: string) => Promise<ClaudeGitIdentity>;
  readonly binaryPath: string;
  readonly authentication: ClaudeAuthentication;
  /** A gateway account's address; its token comes from the credential broker. */
  readonly gatewayBaseUrl?: string;
  /** Claude-owned directory for this account. */
  readonly configDirectory?: string;
  /**
   * The directory any Claude account of this host keeps its sessions in, by
   * instance, as its launch resolves it; absent for an instance that is not a
   * Claude account. Absent altogether, the driver carries no session between
   * accounts.
   */
  readonly accountDirectory?: (instanceId: ProviderInstanceId) => string | undefined;
  /**
   * The person's current "Deliver documents as Claude artifacts" switch for
   * this account, read when a session opens and again at every Artifact call
   * so turning it off holds for a session already running. Absent is off.
   */
  readonly artifactDelivery?: () => boolean;
  /**
   * The person's current "Enable Claude Code Mode" switch for this account,
   * read when a session opens. Absent is off.
   */
  readonly codeMode?: () => boolean;
  /** Reads the person's opt-in and checks the extension only on an eligible launch. */
  readonly chromeAvailable?: () => Promise<boolean>;
  /**
   * The person's current switch for this account's own memory, read at each
   * launch. Absent is off.
   */
  readonly ownMemory?: () => boolean;
  /**
   * The account's own MCP servers the person marked "Read-only — allowed in
   * Plan" on this host, read at each launch. Absent starts none in Plan.
   */
  readonly planMcpServers?: () => ReadonlyArray<string>;
  readonly process: ClaudeProcessPort;
  readonly sdk: ClaudeAgentSdkPort;
  /** Where the command sandbox sends its network below Full access; absent keeps the sandbox's own rules. */
  readonly runtimeNetwork?: ProviderRuntimeNetworkPort;
  /**
   * The Project's registered servers, for the commands Claude runs outside
   * its own sandbox below Full access. Its sandbox reads only the Project and
   * reaches the network only through its proxy, so `ssh` stays out of reach
   * there, as in Claude's own app.
   */
  readonly serverAccess?: ProviderServerAccessPort;
  readonly credentialResolver?: ProviderCredentialResolver;
  readonly runtimeRegistry: ProviderDriverRuntimeRegistry;
  readonly runtimeLifecycle?: ProviderRuntimeLifecyclePort;
  readonly resumeIdentityPort: ClaudeResumeIdentityPort;
  readonly permissionPersistence?: () => PermissionPersistence;
  readonly makeEnvironmentScope?: ClaudeEnvironmentFactory;
  readonly isProjectConfinedPath: (projectRoot: string, absolutePath: string) => boolean;
  readonly clock?: () => string;
  /**
   * The host's process authority clock, in milliseconds. A pre-tool grant
   * expires from it, so a wall clock set back cannot extend one. The host
   * always passes it; a standalone driver falls back to wall time.
   */
  readonly authorityNow?: () => number;
  /**
   * How many tool-use ids a session remembers; {@link MAX_TRACKED_TOOL_USES}
   * unless a test needs to reach the bound with a few calls.
   */
  readonly maxTrackedToolUses?: number;
  readonly correlationId?: () => string;
  readonly requestId?: () => string;
  readonly taskId?: () => string;
  readonly toolCallId?: () => string;
  readonly startupTimeoutMs?: number;
  readonly interruptTimeoutMs?: number;
  /**
   * How many turns the runtime may start by itself inside one person's turn
   * below Full access, from Settings; read each time the runtime starts one.
   * A watch that keeps printing wakes the model on every line; past this the
   * person's turn completes and its session, with the watch, is stopped. At
   * Full access there is no such count. Absent uses the default.
   */
  readonly runtimeTurnsPerTurn?: () => number;
  /** Told why an instruction file was not read; absent logs a warning. */
  readonly onDiagnostic?: (message: string) => void;
}

export interface ClaudeResumeIdentity {
  readonly providerInstanceId: ProviderInstanceId;
  readonly octantSessionId: ProviderSessionId;
  readonly sdkSessionId: string;
  readonly projectRoot: string;
  readonly modelId: ProviderModelId;
  readonly authentication: ClaudeAuthentication;
  readonly codeMode?: true | undefined;
}

export interface ClaudeResumeIdentityPort {
  /** Implementations must observe abort before mutation and must not complete a mutation afterward. */
  readonly lookup: (
    input: {
      readonly providerInstanceId: ProviderInstanceId;
      readonly sdkSessionId: string;
    },
    signal: AbortSignal,
  ) => Promise<ClaudeResumeIdentity | undefined>;
  readonly put: (identity: ClaudeResumeIdentity, signal: AbortSignal) => Promise<void>;
  readonly remove: (
    input: {
      readonly providerInstanceId: ProviderInstanceId;
      readonly sdkSessionId: string;
    },
    signal: AbortSignal,
  ) => Promise<void>;
}

interface DeferredValue<A> {
  readonly promise: Promise<A>;
  readonly resolve: (value: A) => void;
  readonly reject: (error: unknown) => void;
}

interface InFlightSetup {
  readonly controller: AbortController;
  readonly done: Promise<void>;
}

interface ClaudePreToolGrant {
  readonly workingDirectory: string;
  readonly toolName: string;
  readonly inputDigest: string;
  readonly expiresAt: number;
  /** The call names a path outside the Project's folders, so it always asks. */
  readonly outsideProject?: true;
  /** A command that leaves the sandbox, asked about every time, never reused. */
  readonly unsandboxed?: true;
  /**
   * The call came from a working directory outside the folders the session
   * holds. It always asks, and an allow adds that directory to what the
   * session holds.
   */
  readonly outsideWorkingDirectory?: true;
}

interface ClaudePendingApprovalState extends ClaudePendingApproval {
  readonly decision: DeferredValue<ClaudeToolDecision>;
  readonly reuseKey: string;
  readonly unsandboxed?: true;
  /**
   * The runtime's own session rules for this call, handed back when the person
   * keeps the approval for the session. Absent for every ask Octant keeps
   * per call.
   */
  readonly sessionPermissions?: ReadonlyArray<ClaudeSessionPermissionUpdate>;
  /** The pending call for an automatic reviewer; never published. */
  readonly call?: ProviderApprovalCall | undefined;
  /**
   * Set when the allow was the person's and not for this one call only. An
   * automatic reviewer's answer and one given for a helper cover one call
   * (`ProviderApprovalAnswer.scope`), so they never set it.
   */
  keptByPerson?: true;
}

interface ClaudePendingQuestionState extends ClaudePendingQuestion {
  readonly answer: DeferredValue<Record<string, string> | undefined>;
  /** The raw question texts, so the callback's answer map keys them verbatim. */
  readonly providerPrompts: ReadonlyArray<string>;
}

/**
 * A turn's usage says its prompts are kept only if they arrived whole: when
 * its context went to the prompt hook and the hook never handed it over, the
 * context is missing from the session, so the report says nothing about
 * retention and the session stops relying on the hook.
 */
function withHookDelivery(state: SessionState, event: ProviderRuntimeEvent): ProviderRuntimeEvent {
  if (event.kind !== "usage" || event.promptRetention !== "kept") return event;
  const turn = state.hookDeliveries[0];
  if (turn === undefined || !turn.viaHook || turn.delivered) return event;
  state.promptHookRuns = false;
  const { promptRetention: _undelivered, ...withoutRetention } = event;
  return withoutRetention;
}

interface SessionState {
  readonly sessionId: ProviderSessionId;
  readonly projectRoot: string;
  readonly modelId: ProviderModelId;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly authentication: ClaudeAuthentication;
  readonly expectedClaudeSessionId?: string;
  readonly expectedRuntimeVersion: string;
  readonly correlationId: CorrelationId;
  readonly scope: Scope.Closeable;
  readonly query: ClaudeQueryPort;
  readonly initialized: DeferredValue<string>;
  terminalResult: DeferredValue<void>;
  readonly pendingApprovals: Map<string, ClaudePendingApprovalState>;
  readonly pendingAppTools: Map<
    string,
    { readonly answer: DeferredValue<ManagedToolAnswer>; readonly signal: AbortSignal }
  >;
  readonly pendingQuestions: Map<string, ClaudePendingQuestionState>;
  readonly preToolRequests: Map<string, ClaudePreToolGrant>;
  /**
   * One-shot grants preserved for calls that `PreToolUse` allowed unasked
   * outside Strict (for example at Full access), in case a native
   * `permissions.ask` rule (such as `ask: ["REPL"]`) still invokes
   * `canUseTool`. Evicts oldest first so fast unasked calls never stall.
   */
  readonly nativeRuleAskGrants: Map<string, ClaudePreToolGrant>;
  readonly singleUse: boolean;
  readonly codeModeOffered: boolean;
  /** Entering Plan must relaunch without the native browser connection. */
  readonly chrome: boolean;
  codeModeRefused: boolean;
  /**
   * True while resuming a previously recorded Code Mode session with Code Mode
   * off on Claude Code 2.1.339+. Kept until Claude confirms ordinary-tools
   * initialization (`system/init`), so an interrupted or refused resume never
   * clears `codeMode: true` prematurely.
   */
  pendingOrdinaryToolsResume: boolean;
  initialIdentityRecorded: boolean;
  readonly backgroundWorkAbort: AbortController;
  terminalFailure?: ProviderFailure | undefined;
  /**
   * Calls waiting for a free approval, question, or grant slot. Each is woken
   * whenever a slot frees and checks again; every waiter is an admitted tool
   * use, so the list is bounded by {@link MAX_TRACKED_TOOL_USES}.
   */
  readonly authorityWaiters: Array<() => void>;
  readonly approvalReuse: Set<string>;
  /** What each approved publish sent, by tool use, until its result arrives. */
  readonly publishedSnapshots: Map<string, ThreadPublishedSnapshot>;
  /**
   * Each Artifact call's action and type, by tool use, read at its
   * `PreToolUse` (which every call passes) until its result arrives: only a
   * publish journals a page, with the type it named.
   */
  readonly artifactCalls: Map<string, ClaudeArtifactCall>;
  /**
   * The person's messages for a running subagent, by the runtime's task id,
   * until its next tool call takes them ({@link MAX_SUBAGENT_MESSAGES} each).
   */
  readonly subagentMessages: Map<string, string[]>;
  /**
   * Worktrees outside the Project's folders this session was let into: the
   * switch was allowed, so calls in them are judged as the Project's are.
   */
  readonly worktrees: Set<string>;
  /** A Stop was asked for, so a runtime that exits now was stopped and did not fail. */
  interruptAsked?: boolean;
  /** The turn already asked once to hand its plan over with the plan's text. */
  planAskedFor?: ClaudeEventContext;
  /** Whether the runtime may stand in a folder, by the rule every tool call passes. */
  readonly mayWorkIn: (folder: string) => boolean;
  /** The tool uses the gate has seen, oldest first; settled ones are forgotten past a bound. */
  readonly observedToolUseIds: Set<string>;
  readonly settledToolUseIds: Set<string>;
  /** The task list from Claude's task tools, kept across the session's turns. */
  readonly taskList: ClaudeTaskList;
  /** Whether the host answers this session's level-change asks. */
  readonly levelChanges: boolean;
  /**
   * The account directory overlaps the checkout, so the task tools Plan keeps
   * would write inside the Project: the session cannot enter Plan in place.
   */
  readonly accountDirectoryBroadensPlan: boolean;
  /** The account MCP servers the person marked read-only, which Plan still starts. */
  readonly planMcpServers: readonly string[];
  /**
   * The thread moved to Plan inside this session's turn
   * ({@link ProviderConnection.changeLevelInPlace}). The session keeps the
   * tools and sandbox of the level it launched at, so from then on the gate
   * judges every call at Plan and refuses whatever a Plan session would not
   * hold ({@link claudeInPlacePlanRefusal}). It never turns back, even when
   * the runtime refused to switch and the host ends the turn.
   */
  inPlacePlan: boolean;
  /** The runtime accepted the switch to plan mode, so the turn goes on in Plan. */
  planModeSwitched: boolean;
  claudeSessionId?: string;
  context?: ClaudeEventContext;
  collector?: Fiber.Fiber<void, never>;
  outputAccepted: boolean;
  pendingTurns: number;
  /**
   * Whether this session's prompt hook can carry Octant's context. It turns
   * false for good once a message's context went undelivered, so later turns
   * frame their context inside the message instead.
   */
  promptHookRuns: boolean;
  /** Whether this Work/Code session loaded trusted Project commands/skills. */
  readonly projectCommandsScoped: boolean;
  /**
   * One entry per turn sent and not yet ended, in order: whether its context
   * went to the prompt hook, and whether the hook confirmed handing it over.
   * A turn whose hook context never arrived does not report its prompts as
   * kept, so the held record sends that context again.
   */
  readonly hookDeliveries: Array<{ readonly viaHook: boolean; delivered: boolean }>;
  appToolsEnabled: boolean;
  terminal: boolean;
  active: boolean;
  activeSession?: ProviderActiveSessionHandle | undefined;
  releasing: boolean;
  released: boolean;
  releasePromise?: Promise<void>;
  /** The compaction `compact` asked for, until the runtime reports how it ended. */
  compaction?: ClaudePendingCompaction | undefined;
  /** The runtime's background tasks still running, by its own task id, with what each does. */
  readonly backgroundTasks: Map<string, string | undefined>;
  /** Whether the person's current turn started any background task. */
  startedBackgroundWork: boolean;
  /** Whether this runtime reports when it goes idle (`session_state_changed`). */
  reportsSessionState: boolean;
  /** Active-turn steers sent since the last held completion, waiting to fold or start a follow-on turn. */
  pendingMidTurnSteers: number;
  /**
   * Monotonic counter incremented whenever the driver opens a new turn (`send`,
   * `openRuntimeTurn`, or `openIdleRuntimeTurn`), so a late `UserPromptSubmit`
   * hook arriving after its turn already opened is ignored instead of holding
   * the turn after it.
   */
  turnGeneration: number;
  /**
   * Mid-turn steers whose `UserPromptSubmit` hook already fired (proving they
   * started a follow-on turn rather than folding) before the driver opened
   * that turn.
   */
  startedSteerTurns: number;
  heldTurn?: ClaudeHeldTurn | undefined;
  /** The person's turn's latest usage report as published, for a held turn to build on. */
  turnUsage?: ClaudeUsageEvent | undefined;
  /**
   * The host keeps this session past its turn (`outlivesTurn`): a turn is not
   * held for background work, and a turn the runtime starts by itself waits
   * in {@link runtimeTurn} for the host to attach one.
   */
  readonly outlivesTurn: boolean;
  /** Whether the runtime last said it was idle; true until it says otherwise. */
  runtimeIdle: boolean;
  /** A turn the runtime started by itself while no host turn was open. */
  runtimeTurn?: ClaudeRuntimeTurn | undefined;
  readonly backgroundWatchers: Set<(work: ProviderBackgroundWork) => void>;
  /** The value last told to the watchers, so a repeat is not told again. */
  reportedBackgroundWork?: string;
}

/**
 * A turn the runtime started by itself in a session the host keeps past its
 * turn (maintainer decision, 2026-11-14). Its events wait here until the
 * host opens a turn for it and attaches, so the host's turn reads them from
 * the first; the runtime's own approvals wait on the same gate meanwhile.
 */
interface ClaudeRuntimeTurn {
  attached: boolean;
  /**
   * The runtime finished the turn before the host attached one. It still
   * waits, its events held, until the host attaches and reads it whole or
   * the session is stopped; dropping it lost the turn and stranded the
   * host's attach.
   */
  completed: boolean;
  readonly waiting: Array<ProviderRuntimeEvent>;
  /** More events arrived before the host attached than are held. */
  overflowed: boolean;
  /** Settles true when the host attaches, false when the session ends first. */
  readonly opened: DeferredValue<boolean>;
}

/** The level a session's gate judges its calls at now. */
function claudeGateLevel(
  state: SessionState,
  launched: ProviderExecutionPolicy,
): ProviderExecutionPolicy {
  return state.inPlacePlan ? "plan" : launched;
}

/** What the runtime is told after the person answered its ask to change the thread's level. */
function claudeLevelChangeAnswer(toolName: string, approved: boolean, inPlace: boolean): string {
  if (!approved) {
    return toolName === CLAUDE_ENTER_PLAN_TOOL
      ? "The person kept this thread at its level. Continue without planning mode."
      : "The person kept this thread in Plan. Keep planning read-only, or revise the plan.";
  }
  if (inPlace && toolName === CLAUDE_ENTER_PLAN_TOOL) {
    return "The person approved planning first. The thread is in Plan now, read-only, for the rest of this turn: read what you need and write the plan as your reply.";
  }
  return toolName === CLAUDE_ENTER_PLAN_TOOL
    ? "The person approved planning first. Octant ends this turn now; the thread's next turn runs in Plan, read-only. Stop here."
    : "The person approved the plan. Octant ends this turn now; the thread's next turn runs at its earlier level to carry the plan out. Stop here.";
}

/** Whether the runtime reports that one of its tasks ended. */
function endsBackgroundTask(
  message: ClaudeDecodedMessage,
): message is Extract<ClaudeDecodedMessage, { readonly kind: "task" }> {
  return (
    message.kind === "task" &&
    (message.subtype === "task_notification" ||
      (message.subtype === "task_updated" &&
        (message.status === "completed" ||
          message.status === "failed" ||
          message.status === "killed")))
  );
}

/**
 * How many events a turn the runtime started by itself may hold before the
 * host attaches a turn to it; past it the turn cannot be shown whole, so the
 * attach fails and the session is stopped.
 */
const MAX_WAITING_RUNTIME_TURN_EVENTS = 1_024;

/**
 * A person's turn the runtime finished while background work it started
 * still runs (maintainer decision, 2026-11-14). A background command or a
 * `Monitor` watch wakes the model when it ends or reports, and the runtime
 * then starts a turn by itself. A session lasts one turn, so that turn would
 * otherwise start with nothing to journal it, after the runner had stopped the
 * session. Instead the completion is held: the runtime's turns are folded into
 * the person's turn, each opened by a `runtime-turn-started` event, and pass
 * the same gate at the same level. The completion goes out once no background
 * task runs and the runtime has gone idle; the stalled-turn limit, the
 * person's stop, and the runtime-turn setting below Full access end it
 * sooner. A message the person sends meanwhile is steered into it.
 */
interface ClaudeHeldTurn {
  /** The completion the runtime's last result made, without its envelope. */
  completion: Omit<
    Extract<ProviderRuntimeEvent, { readonly kind: "completed" }>,
    "sequence" | "occurredAt"
  >;
  /**
   * Nothing queued can wake the model: the runtime said it went idle after
   * that result, and no background task ended since.
   */
  idle: boolean;
  /** The runtime is running a turn it started itself. */
  runtimeTurnOpen: boolean;
  runtimeTurns: number;
  /** The person steered a message in while idle, so the next turn the runtime runs answers it. */
  steered: boolean;
  /**
   * A steer was delivered while a turn was running, so a follow-on turn that
   * starts before the runtime goes `idle` answers it as `person-message`; once
   * the runtime goes `idle` without a pending `UserPromptSubmit` match, the
   * steer folded into the finished turn and this flag clears so later
   * background wakes still count as background work.
   */
  midTurnSteer: boolean;
  /**
   * `UserPromptSubmit` already matched a mid-turn steer, so a follow-on turn
   * is guaranteed to arrive even if a stale `session-state: idle` from the
   * previous result reaches the driver first.
   */
  awaitingSteerTurn: boolean;
  /**
   * What the person's turn used up to the last result, the runtime's earlier
   * turns included. Each runtime turn counts only its own requests and cost,
   * so its reports are added to this: a usage report covers the whole turn.
   */
  usageBase?: ClaudeUsageEvent | undefined;
}

type ClaudeUsageEvent = Extract<ProviderRuntimeEvent, { readonly kind: "usage" }>;

/** A runtime turn's own usage report, carried on from what the person's turn used before it. */
function foldedUsage(base: ClaudeUsageEvent, own: ClaudeUsageEvent): ClaudeUsageEvent {
  const sum = (first: number | undefined, second: number | undefined) =>
    first === undefined && second === undefined ? undefined : (first ?? 0) + (second ?? 0);
  const reasoningTokens = sum(base.reasoningTokens, own.reasoningTokens);
  const cacheReadInputTokens = sum(base.cacheReadInputTokens, own.cacheReadInputTokens);
  const cacheWriteInputTokens = sum(base.cacheWriteInputTokens, own.cacheWriteInputTokens);
  const providerExecutionDurationMs = sum(
    base.providerExecutionDurationMs,
    own.providerExecutionDurationMs,
  );
  const costUsd = sum(base.costUsd, own.costUsd);
  const {
    reasoningTokens: _reasoning,
    cacheReadInputTokens: _cacheRead,
    cacheWriteInputTokens: _cacheWrite,
    providerExecutionDurationMs: _duration,
    costUsd: _cost,
    ...rest
  } = own;
  return {
    ...rest,
    inputTokens: base.inputTokens + own.inputTokens,
    outputTokens: base.outputTokens + own.outputTokens,
    ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
    ...(cacheReadInputTokens === undefined ? {} : { cacheReadInputTokens }),
    ...(cacheWriteInputTokens === undefined ? {} : { cacheWriteInputTokens }),
    ...(providerExecutionDurationMs === undefined ? {} : { providerExecutionDurationMs }),
    ...(costUsd === undefined ? {} : { costUsd }),
  };
}

/** What the runtime sends while running a turn, which opens one when a turn is held. */
const CLAUDE_TURN_MESSAGE_KINDS: ReadonlySet<ClaudeDecodedMessage["kind"]> = new Set([
  "assistant",
  "stream-event",
  "tool-results",
  "tool-progress",
  "tool-summary",
  "child-assistant",
  "result",
]);

interface ClaudePendingCompaction {
  /** The runtime marked the cut, so the session holds the summary now. */
  boundary?: { readonly tokensBefore: number; readonly tokensAfter?: number } | undefined;
  /** The runtime's status said the compaction succeeded. */
  succeeded: boolean;
  readonly settle: (outcome: ProviderSessionCompaction) => void;
}

/**
 * Claude reports a compaction that did not finish only as `failed`, with no
 * word on whether the session was already rewritten, so a failure is always
 * one that may have changed it.
 */
const CLAUDE_COMPACTION_UNCERTAIN = {
  kind: "failed",
  message: "Claude did not finish compacting the session.",
  sessionMayHaveChanged: true,
} as const satisfies ProviderSessionCompaction;

interface ConnectionFactories {
  readonly clock: () => string;
  readonly authorityNow: () => number;
  readonly maxTrackedToolUses: number;
  readonly makeCorrelation: () => string;
  readonly makeRequestId: () => string;
  readonly makeTaskId: () => string;
  readonly makeToolCallId: () => string;
}

function failure(category: ProviderFailure["category"], message: string): ProviderFailure {
  return { category, message };
}

function connectionClosingFailure(): ProviderFailure {
  return failure("unavailable", "Claude connection is closing.");
}

function throwIfSetupCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw connectionClosingFailure();
}

function awaitSetupPromise<A>(promise: PromiseLike<A>, signal: AbortSignal): Promise<A> {
  throwIfSetupCancelled(signal);
  return new Promise<A>((resolvePromise, rejectPromise) => {
    let settled = false;
    const finish = (complete: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      complete();
    };
    const onAbort = () => finish(() => rejectPromise(connectionClosingFailure()));
    signal.addEventListener("abort", onAbort, { once: true });
    void Promise.resolve(promise).then(
      (value) =>
        finish(() => {
          if (signal.aborted) rejectPromise(connectionClosingFailure());
          else resolvePromise(value);
        }),
      (error) => finish(() => rejectPromise(error)),
    );
  });
}

async function runSetupEffect<A>(
  effect: Effect.Effect<A, ProviderFailure>,
  signal: AbortSignal,
): Promise<A> {
  throwIfSetupCancelled(signal);
  const fiber = Effect.runFork(effect);
  const interrupt = () => {
    Effect.runFork(Fiber.interrupt(fiber));
  };
  signal.addEventListener("abort", interrupt, { once: true });
  if (signal.aborted) interrupt();
  try {
    const exit = await Effect.runPromise(Fiber.await(fiber));
    if (Exit.isSuccess(exit)) {
      throwIfSetupCancelled(signal);
      return exit.value;
    }
    if (signal.aborted) throw connectionClosingFailure();
    throw (
      Option.getOrUndefined(Cause.findErrorOption(exit.cause)) ??
      failure("provider-failed", "Claude request failed.")
    );
  } finally {
    signal.removeEventListener("abort", interrupt);
  }
}

function sanitizeFailure(
  error: unknown,
  fallbackCategory: ProviderFailure["category"] = "provider-failed",
  fallbackMessage = "Claude request failed.",
): ProviderFailure {
  try {
    const decoded = decodeProviderFailure(error);
    return {
      category: decoded.category,
      message: decoded.message,
      ...(decoded.retryAfterMs === undefined ? {} : { retryAfterMs: decoded.retryAfterMs }),
    };
  } catch {
    return failure(fallbackCategory, fallbackMessage);
  }
}

function deferred<A>(): DeferredValue<A> {
  let resolve!: (value: A) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<A>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function approvalReuseKey(toolName: string, digest: string): string {
  return `${toolName}:${digest}`;
}

/** A wake-up call Octant answers without asking: it reads or removes this thread's own. */
function isUnaskedClaudeWakeupCall(
  toolName: string,
  input: Readonly<Record<string, unknown>>,
): boolean {
  return (
    toolName === "CronList" ||
    toolName === "CronDelete" ||
    (toolName === "ScheduleWakeup" && input.stop === true)
  );
}

const claudeWakeupPrompt = (input: Readonly<Record<string, unknown>>): string =>
  typeof input.prompt === "string" ? input.prompt : "";

/**
 * Octant's answer to one of Claude's wake-up calls, from the thread's own
 * schedule, carrying the fields the runtime's own result would. The runtime's
 * permission callback and pre-tool hook can only allow or refuse a call, so
 * the answer reaches the model as the refusal's text: the runtime runs none
 * of these calls and its scheduler never holds a wake-up. `answered` is false
 * when Octant refused the request itself.
 */
async function answerClaudeWakeupCall(
  wakeups: ProviderWakeupSchedule,
  toolName: string,
  input: Readonly<Record<string, unknown>>,
): Promise<{ readonly answered: boolean; readonly message: string }> {
  const answer = (sentence: string, result: unknown) => ({
    answered: true,
    message: `${sentence} Octant holds this thread's wake-ups, not this session: one that comes due starts a turn in this thread, the person sees each one and can cancel it, and one missed while Octant was closed waits for the person instead of firing late. Result: ${JSON.stringify(result)}`,
  });
  const refused = (reason: string) => ({
    answered: false,
    message: `Octant did not do this: ${reason}`,
  });
  if (toolName === "CronList") {
    const jobs = (await wakeups.list()).map((wakeup) => ({
      id: wakeup.id,
      cron: wakeup.schedule.kind === "cron" ? wakeup.schedule.cron : "",
      humanSchedule:
        wakeup.status === "missed"
          ? `${wakeup.humanSchedule} (missed at ${wakeup.nextFireAt}; waiting for the person)`
          : wakeup.humanSchedule,
      prompt: wakeup.prompt,
      recurring: wakeup.schedule.kind === "cron" && wakeup.schedule.recurring,
      durable: true,
    }));
    return answer(`This thread has ${jobs.length} wake-up(s) waiting.`, { jobs });
  }
  if (toolName === "CronDelete") {
    const id = typeof input.id === "string" ? input.id : "";
    const cancelled = await wakeups.cancel(id);
    return cancelled.status === "cancelled"
      ? answer(`Cancelled wake-up ${id}.`, { id })
      : refused(cancelled.reason);
  }
  if (toolName === "ScheduleWakeup" && input.stop === true) {
    const cancelledWakeups = await wakeups.cancelDelayed();
    return answer(`Ended the loop; cancelled ${cancelledWakeups} pending wake-up(s).`, {
      stopped: true,
      cancelledWakeups,
    });
  }
  const scheduled =
    toolName === "ScheduleWakeup"
      ? await wakeups.schedule({
          kind: "delay",
          providerToolName: toolName,
          delaySeconds: input.delaySeconds,
          prompt: claudeWakeupPrompt(input),
          ...(typeof input.reason === "string" ? { reason: input.reason } : {}),
        })
      : await wakeups.schedule({
          kind: "cron",
          providerToolName: toolName,
          cron: typeof input.cron === "string" ? input.cron : "",
          recurring: input.recurring !== false,
          prompt: claudeWakeupPrompt(input),
        });
  if (scheduled.status === "refused") return refused(scheduled.reason);
  const { wakeup } = scheduled;
  if (toolName === "ScheduleWakeup") {
    return answer(`Scheduled wake-up ${wakeup.id} for ${wakeup.nextFireAt}.`, {
      scheduledFor: Date.parse(wakeup.nextFireAt),
      clampedDelaySeconds: scheduled.clampedDelaySeconds ?? 0,
      wasClamped: scheduled.wasClamped === true,
    });
  }
  const recurring = wakeup.schedule.kind === "cron" && wakeup.schedule.recurring;
  return answer(
    `Scheduled ${recurring ? "recurring job" : "one-shot task"} ${wakeup.id} (${wakeup.humanSchedule}); its next fire is ${wakeup.nextFireAt}.`,
    { id: wakeup.id, humanSchedule: wakeup.humanSchedule, recurring, durable: true },
  );
}

function denyClaudeToolRequest(
  state: SessionState | undefined,
  toolUseId: string,
  message: string,
): ClaudeToolDecision {
  if (state !== undefined) {
    if (state.preToolRequests.delete(toolUseId)) freeAuthoritySlot(state);
    state.nativeRuleAskGrants.delete(toolUseId);
    if (state.observedToolUseIds.has(toolUseId)) state.settledToolUseIds.add(toolUseId);
  }
  return { behavior: "deny", message };
}

/** Whether a call that waited for a slot may still be put to the person. */
function gateStillOpen(state: SessionState): boolean {
  return !(
    state.terminal ||
    state.releasing ||
    state.released ||
    state.context === undefined ||
    state.context.terminal
  );
}

/** Wakes every call waiting for a slot; each checks again whether one is free. */
function freeAuthoritySlot(state: SessionState): void {
  for (const wake of state.authorityWaiters.splice(0)) wake();
}

/**
 * The plan a hand-over carries. The hook can run a moment before the reply's
 * last words are read off the same stream, so it waits briefly for the call's
 * own transcript block, which follows them.
 */
async function claudePlanWritten(
  context: ClaudeEventContext,
  request: { readonly toolUseId: string; readonly signal: AbortSignal },
  toolInput: Readonly<Record<string, unknown>>,
): Promise<string | undefined> {
  for (let waited = 0; waited < 500; waited += 25) {
    if (context.toolStates.has(request.toolUseId) || request.signal.aborted) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return claudeHandedOverPlan(context, toolInput);
}

/**
 * Waits until a slot may have freed, the call is cancelled, or `wakeAfterMs`
 * passes (when a held grant expires and so frees a slot by itself).
 */
function waitForAuthoritySlot(
  state: SessionState,
  signal: AbortSignal,
  wakeAfterMs?: number,
): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wake = () => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      signal.removeEventListener("abort", wake);
      const index = state.authorityWaiters.indexOf(wake);
      if (index >= 0) state.authorityWaiters.splice(index, 1);
      resolve();
    };
    if (signal.aborted) {
      wake();
      return;
    }
    if (wakeAfterMs !== undefined) timer = setTimeout(wake, Math.max(0, wakeAfterMs));
    signal.addEventListener("abort", wake, { once: true });
    state.authorityWaiters.push(wake);
  });
}

function expireClaudePreToolGrants(state: SessionState, now: number): void {
  let freed = false;
  for (const [toolUseId, grant] of state.preToolRequests) {
    if (grant.expiresAt > now) continue;
    state.preToolRequests.delete(toolUseId);
    state.settledToolUseIds.add(toolUseId);
    freed = true;
  }
  for (const [toolUseId, grant] of state.nativeRuleAskGrants) {
    if (grant.expiresAt > now) continue;
    state.nativeRuleAskGrants.delete(toolUseId);
    state.settledToolUseIds.add(toolUseId);
  }
  if (freed) freeAuthoritySlot(state);
}

/**
 * Forgets the oldest settled tool-use ids once the session remembers as many
 * as it may. A settled id's decision is already made, so forgetting it gives
 * nothing new: a repeat of it passes the whole gate again, and `canUseTool`
 * still needs the grant `PreToolUse` records. An id still pending or holding
 * a grant is never settled, so it is never forgotten.
 */
function forgetSettledToolUses(state: SessionState, limit: number): void {
  if (state.observedToolUseIds.size < limit) return;
  for (const toolUseId of state.observedToolUseIds) {
    if (state.observedToolUseIds.size < limit) return;
    if (!state.settledToolUseIds.has(toolUseId)) continue;
    state.observedToolUseIds.delete(toolUseId);
    state.settledToolUseIds.delete(toolUseId);
  }
  // Unconsumed native-rule fallback grants can also be reclaimed oldest-first
  // if a tight tracking cap is reached during a burst of unasked calls.
  for (const toolUseId of state.nativeRuleAskGrants.keys()) {
    if (state.observedToolUseIds.size < limit) return;
    if (!state.observedToolUseIds.has(toolUseId)) continue;
    state.nativeRuleAskGrants.delete(toolUseId);
    state.observedToolUseIds.delete(toolUseId);
    state.settledToolUseIds.delete(toolUseId);
  }
}

function exceedsCodePointLimit(value: string, maximum: number): boolean {
  let count = 0;
  for (const _codePoint of value) {
    count += 1;
    if (count > maximum) return true;
  }
  return false;
}

function validatedClaudeQuestionPrompts(
  input: Readonly<Record<string, unknown>>,
): ReadonlyArray<string> | undefined {
  const questions = input.questions;
  if (
    !Array.isArray(questions) ||
    questions.length === 0 ||
    questions.length > MAX_CLAUDE_QUESTIONS
  ) {
    return undefined;
  }
  const prompts: string[] = [];
  for (const question of questions) {
    if (typeof question !== "object" || question === null || Array.isArray(question)) {
      return undefined;
    }
    const prompt = (question as Readonly<Record<string, unknown>>).question;
    if (
      typeof prompt !== "string" ||
      exceedsCodePointLimit(prompt, USER_QUESTION_MAX_CHARACTERS) ||
      prompt.trim().length === 0 ||
      prompts.includes(prompt)
    ) {
      return undefined;
    }
    prompts.push(prompt);
  }
  return prompts;
}

function isTerminalEvent(event: ProviderRuntimeEvent): boolean {
  return (
    event.kind === "completed" ||
    event.kind === "failed" ||
    event.kind === "interrupted" ||
    event.kind === "waiting"
  );
}

/**
 * The runtime names a model by its family alias ("Sonnet", "Opus", "Default
 * (recommended)") and keeps the versioned name for the first clause of the
 * description ("Sonnet 5 · Efficient for routine tasks"; Claude Code 2.1.234).
 * A picker that says only "Sonnet" hides which generation a thread runs on,
 * so the versioned clause is the display name when it extends the alias, and
 * the default entry says what it resolves to.
 */
function versionedClaudeModelName(displayName: string, description: string): string {
  const versioned = description.split("·")[0]?.trim() ?? "";
  if (versioned.length === 0) return displayName;
  if (versioned.toLowerCase().startsWith(displayName.toLowerCase())) return versioned;
  if (displayName.toLowerCase().startsWith("default")) {
    // Newer runtimes describe the default as "Use the default model
    // (currently Opus 5.5)", so the model is the part after "currently".
    const resolved = /\(currently ([^)]+)\)/i.exec(versioned)?.[1]?.trim();
    return `Default (${resolved ?? versioned})`;
  }
  return displayName;
}

function modelFromClaude(source: ClaudeModelInfo): ProviderModel | undefined {
  const id = source.id.trim();
  const displayName = versionedClaudeModelName(source.displayName.trim(), source.description);
  if (id.length === 0 || displayName.length === 0) return undefined;
  const effort = source.supportsEffort
    ? [...new Set(source.supportedEffortLevels.map((value) => value.trim()))].filter(Boolean)
    : [];
  return {
    id: id as ProviderModelId,
    displayName,
    source: "discovered",
    verification: "verified",
    reasoning: source.supportsEffort ? "supported" : "unavailable",
    // Every model Claude Code offers takes images. Reporting text only made
    // the composer refuse a pasted screenshot on Sonnet with "does not
    // support images", which was Octant's claim, not the model's.
    inputModalities: ["text", "image"],
    options:
      effort.length === 0
        ? []
        : [
            {
              id: "effort",
              displayName: "Effort",
              kind: "selection",
              values: effort as [string, ...string[]],
            },
          ],
  };
}

/**
 * The `effort` value to hand the Agent SDK: only a level the verified model
 * observation declared for this model. Anything else (unknown option ids, a
 * level this model does not support) is dropped so the SDK default applies.
 */
function selectedEffort(
  model: ProviderModel,
  values: ProviderModelOptionValues | undefined,
): ClaudeEffortLevel | undefined {
  const requested = values?.["effort"];
  if (requested === undefined || !isClaudeEffortLevel(requested)) return undefined;
  const option = model.options.find((candidate) => candidate.id === "effort");
  return option?.kind === "selection" && option.values.includes(requested) ? requested : undefined;
}

function claudeIncompatibleMessage(message: string): string {
  return CLAUDE_INCOMPATIBLE_REASONS.has(message) ? message : CLAUDE_INCOMPATIBLE_FALLBACK;
}

function observation(
  options: ClaudeDriverOptions,
  input: {
    readonly readiness: "ready" | "unauthenticated" | "incompatible" | "unavailable";
    readonly version: string;
    readonly models?: readonly ProviderModel[];
    /** The runtime announced `compact` when the probe opened it. */
    readonly compactAnnounced?: boolean;
    /** The runtime's own slash commands, as it announced them when the probe opened it. */
    readonly commands?: ReadonlyArray<ProviderSlashCommand>;
    /** The account's own skills and commands discovered from its Claude config folder. */
    readonly mentions?: ReadonlyArray<ProviderMention>;
    /** The probe's launch carried the host's own non-essential traffic switch. */
    readonly hostTrafficDisabled?: boolean;
    readonly credentialStatus?: "stored" | "missing" | "unavailable";
    readonly message?: string;
  },
  clock: () => string,
) {
  const observedAt = clock() as UtcTimestamp;
  // Claude Code keeps every mode's session, so `/compact` reaches all of them
  // alike; an install that does not announce the command cannot be asked.
  const sessionCompaction = input.compactAnnounced === true ? "supported" : "unavailable";
  // Whether the runtime then lists the tool rests on claude.ai's own plan
  // checks, which no probe can read without a turn. The provider service
  // reports a change of the person's setting at once, without a probe.
  const nativeArtifacts = claudeNativeArtifactsSupport({
    authentication: options.authentication,
    artifactDelivery: options.artifactDelivery?.() === true,
    hostTrafficDisabled: input.hostTrafficDisabled === true,
  });
  const result = decodeProviderProbeResult({
    instanceId: options.instanceId,
    readiness: input.readiness,
    // The runtime's `auth status` only says logged in, so the account kind is
    // the one this instance is configured to sign in with.
    ...(input.readiness === "ready" ? { accountAuthentication: options.authentication } : {}),
    processState: "stopped",
    detectedVersion: input.version,
    ...(input.credentialStatus === undefined ? {} : { credentialStatus: input.credentialStatus }),
    models: input.models ?? [],
    ...(input.readiness !== "ready" || input.commands === undefined || input.commands.length === 0
      ? {}
      : { commands: input.commands }),
    ...(input.readiness !== "ready" || input.mentions === undefined || input.mentions.length === 0
      ? {}
      : { mentions: input.mentions }),
    capabilities:
      input.readiness === "ready"
        ? {
            ...availableCapabilities,
            // Claude Code takes images as content blocks beside the message.
            nativeAttachments: (input.models ?? []).some((model) =>
              model.inputModalities.includes("image"),
            )
              ? "supported"
              : "unsupported",
            sessionCompaction: {
              [THREAD_ROUTE.text]: sessionCompaction,
              [THREAD_ROUTE.folder]: sessionCompaction,
              [THREAD_ROUTE.checkout]: sessionCompaction,
            },
            nativeArtifacts,
          }
        : unavailableCapabilities,
    ...(input.message === undefined ? {} : { message: input.message }),
    ...(input.readiness === "ready" ? { lastSuccessfulProbeAt: observedAt } : {}),
    observedAt,
  });
  const stored = options.runtimeRegistry.setObservedState(result);
  return stored.processState === result.processState
    ? result
    : { ...result, processState: stored.processState };
}

function brokerHas(options: ClaudeDriverOptions): Effect.Effect<boolean, ProviderFailure> {
  if (options.credentialResolver === undefined) {
    return Effect.fail(failure("provider-failed", "Claude credential broker is unavailable."));
  }
  return Effect.tryPromise({
    try: () => options.credentialResolver!.has(options.instanceId),
    catch: () => failure("provider-failed", "Claude credential broker is unavailable."),
  });
}

function brokerResolve(options: ClaudeDriverOptions): Effect.Effect<string, ProviderFailure> {
  if (options.credentialResolver === undefined) {
    return Effect.fail(failure("provider-failed", "Claude credential broker is unavailable."));
  }
  return Effect.tryPromise({
    try: async () => {
      const value = await options.credentialResolver!.resolve(options.instanceId);
      if (value.trim().length === 0 || looksLikeRetiredClaudeHelperToken(value)) {
        throw failure("unauthenticated", "Claude API-key credential is missing.");
      }
      return value;
    },
    catch: (error) => {
      const sanitized = sanitizeFailure(error);
      return sanitized.category === "unauthenticated"
        ? sanitized
        : failure("provider-failed", "Claude credential broker is unavailable.");
    },
  });
}

function looksLikeRetiredClaudeHelperToken(value: string): boolean {
  try {
    const parsed: unknown = JSON.parse(value);
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      (parsed as { readonly kind?: unknown }).kind === "claude-helper-sign-in"
    );
  } catch {
    return false;
  }
}

/**
 * The folder a readiness probe binds as its project root.
 *
 * A probe is not a thread and has no project. It used to bind the server's
 * working directory, which a Plan launch now confines: started from `/`, the
 * shared builder refuses that root as an ancestor of the sensitive paths it
 * denies, so Claude readiness failed before authentication or model discovery,
 * and any other directory the server happened to be standing in became the
 * probe's readable root. An empty folder only this probe can name binds
 * nothing it did not create.
 */
const privateProbeRoot = Effect.acquireRelease(
  Effect.tryPromise({
    try: async () => realpath(await mkdtemp(join(tmpdir(), "octant-claude-probe-"))),
    catch: () =>
      failure("provider-failed", "Claude probe could not create a private working folder."),
  }),
  (directory) =>
    Effect.promise(() => rm(directory, { recursive: true, force: true }).catch(() => undefined)),
);

function probeSdk(
  options: ClaudeDriverOptions,
  environmentFactory: ClaudeEnvironmentFactory,
  environmentOptions: ClaudeEnvironmentScopeOptions,
): Effect.Effect<
  {
    readonly models: readonly ProviderModel[];
    readonly compactAnnounced: boolean;
    readonly commands: ReadonlyArray<ProviderSlashCommand>;
    readonly mentions: ReadonlyArray<ProviderMention>;
  },
  ProviderFailure,
  Scope.Scope
> {
  return Effect.gen(function* () {
    const environment = yield* environmentFactory(options.authentication, environmentOptions);
    // Acquired before the query, so it is released after the query closes.
    const probeRoot = yield* privateProbeRoot;
    // A probe is a Plan launch of its own, on a listener of its own.
    const network = yield* acquireProviderRuntimeNetwork(options.runtimeNetwork, {
      runtime: "claude",
      root: probeRoot,
      executionPolicy: "plan",
      environment: environment.environment,
    });
    const strict = environmentOptions.strict !== false;
    const query = yield* options.sdk.openQuery({
      binaryPath: options.binaryPath,
      projectRoot: probeRoot,
      authEnvironment: environment.environment,
      ...(strict ? {} : { strict: false }),
      ...(network === undefined ? {} : { network }),
      model: PROBE_MODEL,
      executionPolicy: "plan",
      tools: CLAUDE_PLAN_TOOLS,
      canUseTool: async () => ({ behavior: "deny", message: "Probe cannot use tools." }),
      preToolUse: async () => ({ behavior: "deny", message: "Probe cannot use tools." }),
    });
    // The runtime initializes only once a user message arrives, so the probe
    // reads the catalogue and account through the SDK's control requests
    // and never consumes the message stream.
    const account = yield* query.accountInfo();
    if (!account.ready) {
      return yield* Effect.fail(failure("unauthenticated", "Claude authentication is required."));
    }
    if (strict && account.apiProvider !== undefined && account.apiProvider !== "firstParty") {
      return yield* Effect.fail(
        failure("protocol", "Claude initialized an unsupported account routing policy."),
      );
    }
    const models = (yield* query.supportedModels()).flatMap((model) => {
      const normalized = modelFromClaude(model);
      return normalized === undefined ? [] : [normalized];
    });
    if (models.length === 0) {
      return yield* Effect.fail(failure("protocol", "Claude returned no usable models."));
    }
    const configDirectory =
      environment.environment.CLAUDE_CONFIG_DIR !== undefined &&
      environment.environment.CLAUDE_CONFIG_DIR !== ""
        ? environment.environment.CLAUDE_CONFIG_DIR
        : environment.environment.HOME !== undefined && environment.environment.HOME !== ""
          ? join(environment.environment.HOME, ".claude")
          : undefined;
    const mentions =
      configDirectory === undefined
        ? []
        : yield* Effect.promise(() =>
            discoverClaudeNativeSkills({ configDirectory }).catch(() => []),
          );
    return {
      models,
      compactAnnounced: query.initialization.compactAnnounced,
      commands: query.initialization.commands ?? [],
      mentions,
    };
  });
}

const CLAUDE_RUNTIME_VERSION_CHANGED_MESSAGE =
  "Claude Code changed version while this turn started. Send the message again.";

/**
 * Why a session that ended during startup failed. A refused resume and a
 * runtime that changed version under the launch keep their own words, since
 * each tells the person what to do; anything else is reduced to one sentence.
 */
function startupFailure(state: {
  readonly terminalFailure?: ProviderFailure | undefined;
}): ProviderFailure {
  const ended = state.terminalFailure;
  return ended !== undefined &&
    (ended.category === "stale-resume" || ended.message === CLAUDE_RUNTIME_VERSION_CHANGED_MESSAGE)
    ? ended
    : failure("protocol", "Claude session failed during startup.");
}

function storedKeyMissingMessage(options: ClaudeDriverOptions): string {
  return options.authentication === "gateway"
    ? "Store the gateway token for this Claude account."
    : "Store an Anthropic API key for this Claude provider.";
}

function makeProbe(
  options: ClaudeDriverOptions,
  environmentFactory: ClaudeEnvironmentFactory,
  clock: () => string,
) {
  return ({ instanceId }: { readonly instanceId: ProviderInstanceId }) => {
    if (instanceId !== options.instanceId) {
      return Effect.fail(
        failure("invalid-configuration", "Provider instance does not match driver."),
      );
    }
    return Effect.gen(function* () {
      // A check of the account (from Settings, after a sign-in, or before a
      // send that found no reading) reads both answers afresh.
      options.process.forget(options.binaryPath, String(options.instanceId));
      const version = yield* options.process.probeVersion(options.binaryPath);
      const strict = options.hostStrict?.() ?? true;
      let apiKey: string | undefined;
      let hostTrafficDisabled = false;
      if (options.authentication === "subscription") {
        const environment = yield* environmentFactory("subscription", {
          ...(options.configDirectory === undefined
            ? {}
            : { configDirectory: options.configDirectory }),
          ...(strict ? {} : { strict: false }),
        });
        hostTrafficDisabled = disablesNonessentialTraffic(environment.environment, strict);
        const status = yield* options.process.probeSubscription(
          options.binaryPath,
          environment.environment,
        );
        if (status === "unauthenticated") {
          return observation(
            options,
            {
              readiness: "unauthenticated",
              version,
              message: "Authenticate Claude with the official Claude Code application.",
            },
            clock,
          );
        }
      } else {
        const presence = yield* Effect.result(brokerHas(options));
        if (presence._tag === "Failure") {
          return observation(
            options,
            {
              readiness: "unavailable",
              version,
              credentialStatus: "unavailable",
              message: "Claude credential broker is unavailable. Restart Octant and try again.",
            },
            clock,
          );
        }
        if (!presence.success) {
          return observation(
            options,
            {
              readiness: "unauthenticated",
              version,
              credentialStatus: "missing",
              message: storedKeyMissingMessage(options),
            },
            clock,
          );
        }
        const resolved = yield* Effect.result(brokerResolve(options));
        if (resolved._tag === "Failure") {
          return observation(
            options,
            resolved.failure.category === "unauthenticated"
              ? {
                  readiness: "unauthenticated",
                  version,
                  credentialStatus: "missing",
                  message: storedKeyMissingMessage(options),
                }
              : {
                  readiness: "unavailable",
                  version,
                  credentialStatus: "unavailable",
                  message: "Claude credential broker is unavailable. Restart Octant and try again.",
                },
            clock,
          );
        }
        apiKey = resolved.success;
      }
      const sdkResult = yield* probeSdk(options, environmentFactory, {
        ...(apiKey === undefined ? {} : { apiKey }),
        ...(options.gatewayBaseUrl === undefined ? {} : { gatewayBaseUrl: options.gatewayBaseUrl }),
        ...(options.configDirectory === undefined
          ? {}
          : { configDirectory: options.configDirectory }),
        ...(strict ? {} : { strict: false }),
      }).pipe(
        Effect.map((probed) => ({ kind: "ready" as const, ...probed })),
        Effect.catch((providerFailure) =>
          providerFailure.category === "protocol" || providerFailure.category === "unsupported"
            ? Effect.succeed({
                kind: "incompatible" as const,
                message: claudeIncompatibleMessage(providerFailure.message),
              })
            : Effect.fail(providerFailure),
        ),
        Effect.ensuring(Effect.sync(() => (apiKey = undefined))),
      );
      if (sdkResult.kind === "incompatible") {
        return observation(
          options,
          {
            readiness: "incompatible",
            version,
            ...(claudeAccountUsesStoredKey(options.authentication)
              ? { credentialStatus: "stored" as const }
              : {}),
            message: sdkResult.message,
          },
          clock,
        );
      }
      return observation(
        options,
        {
          readiness: "ready",
          version,
          models: sdkResult.models,
          compactAnnounced: sdkResult.compactAnnounced,
          commands: sdkResult.commands,
          mentions: sdkResult.mentions,
          hostTrafficDisabled,
          ...(claudeAccountUsesStoredKey(options.authentication)
            ? { credentialStatus: "stored" as const }
            : {}),
        },
        clock,
      );
    });
  };
}

function makeClaudeContextFacts(
  options: ClaudeDriverOptions,
  environmentFactory: ClaudeEnvironmentFactory,
  clock: () => string,
): ProviderContextFactsSource {
  return {
    observeModelLimits: () => Effect.succeed([]),
    observeServiceLimits: ({ instanceId, onDemand }) =>
      Effect.gen(function* () {
        if (instanceId !== options.instanceId) {
          return yield* Effect.fail(
            failure("invalid-configuration", "Provider instance does not match driver."),
          );
        }
        if (claudeAccountUsesStoredKey(options.authentication)) {
          return yield* Effect.fail(failure("unsupported", "Plan limits do not apply."));
        }
        // This reading starts a `claude` process. That is worth it when a
        // person asks for it. On the five-minute schedule and before a Chat
        // turn it is not: the host keeps what a session or an earlier
        // request last reported.
        if (onDemand !== true) {
          return yield* Effect.fail(
            failure("unavailable", "Claude plan usage is read on request."),
          );
        }
        const environment = yield* environmentFactory(
          "subscription",
          options.configDirectory === undefined ? {} : { configDirectory: options.configDirectory },
        );
        const probeRoot = yield* privateProbeRoot;
        const network = yield* acquireProviderRuntimeNetwork(options.runtimeNetwork, {
          runtime: "claude",
          root: probeRoot,
          executionPolicy: "plan",
          environment: environment.environment,
        });
        const query = yield* options.sdk.openQuery({
          binaryPath: options.binaryPath,
          projectRoot: probeRoot,
          authEnvironment: environment.environment,
          ...(network === undefined ? {} : { network }),
          model: PROBE_MODEL,
          executionPolicy: "plan",
          tools: CLAUDE_PLAN_TOOLS,
          canUseTool: async () => ({ behavior: "deny", message: "Plan usage cannot use tools." }),
          preToolUse: async () => ({ behavior: "deny", message: "Plan usage cannot use tools." }),
        });
        const payload = yield* query.readPlanUsage();
        const observedAt = clock() as UtcTimestamp;
        const decoded = decodeClaudeProcessPlanUsage(payload, observedAt);
        // A cold subscription process can report no limits before its first turn.
        // Only the configured API-key authentication above establishes no plan.
        if (decoded === undefined || !decoded.available) {
          return yield* Effect.fail(failure("unavailable", "Claude plan usage is unavailable."));
        }
        return claudeProcessPlanUsageLimits(instanceId, decoded, observedAt);
      }),
  };
}

/**
 * Copies a Claude session through a turn's last assistant message with the
 * SDK's own `forkSession`, records the copy's identity for the session that
 * resumes it, and returns its cursor. The SDK keeps a session under its
 * Project's folder in the account's directory and resume looks for it there,
 * so a copy is made only for the source's own folder, mode and sign-in; any
 * other fork reads its source as text. The source session is not touched.
 */
function forkClaudeSession(
  options: ClaudeDriverOptions,
  input: ProviderSessionForkRequest,
): Effect.Effect<ProviderResumeCursor | undefined, ProviderFailure> {
  const copySession = options.sdk.forkSession;
  const binding = input.source.binding;
  if (
    copySession === undefined ||
    String(input.instanceId) !== String(options.instanceId) ||
    input.source.driverKind !== "claude" ||
    binding === undefined ||
    String(binding.instanceId) !== String(options.instanceId) ||
    binding.projectRoot !== input.projectRoot ||
    binding.mode !== input.mode
  ) {
    return Effect.succeed(undefined);
  }
  const signal = new AbortController().signal;
  return Effect.gen(function* () {
    const source = yield* Effect.tryPromise({
      try: () =>
        options.resumeIdentityPort.lookup(
          { providerInstanceId: options.instanceId, sdkSessionId: input.source.value },
          signal,
        ),
      catch: () => failure("stale-resume", "Claude session identity is unavailable for a copy."),
    });
    if (
      source === undefined ||
      source.projectRoot !== input.projectRoot ||
      source.authentication !== options.authentication
    ) {
      return undefined;
    }
    const copied = yield* copySession({
      sessionId: input.source.value,
      projectRoot: input.projectRoot,
      upToMessageId: input.anchor,
      ...(options.configDirectory === undefined
        ? {}
        : { configDirectory: options.configDirectory }),
    });
    yield* Effect.tryPromise({
      try: () =>
        options.resumeIdentityPort.put(
          {
            providerInstanceId: options.instanceId,
            octantSessionId: input.sessionId,
            sdkSessionId: copied,
            projectRoot: input.projectRoot,
            modelId: input.modelId,
            authentication: options.authentication,
            ...(source.codeMode === true ? { codeMode: true as const } : {}),
          },
          signal,
        ),
      catch: () => failure("provider-failed", "The copied Claude session could not be recorded."),
    });
    return {
      driverKind: "claude" as const,
      value: copied,
      binding: providerResumeBinding({
        instanceId: options.instanceId,
        sessionId: input.sessionId,
        projectRoot: input.projectRoot,
        mode: input.mode,
        modelId: input.modelId,
      }),
    };
  });
}

/** How many of the account's sessions in a folder a thread is offered to start from. */
const MAX_OFFERED_NATIVE_SESSIONS = 50;

/**
 * The account's own Claude Code sessions a thread may be started from
 * (maintainer decision, 2026-11-14). Only a session whose folder is the
 * thread's is listed, and one an Octant session already resumes is left out:
 * adopting it would point its resume record at another thread and strand the
 * first. Adopting writes the same resume record a session Octant started
 * writes, so the thread's next turn resumes it through the ordinary checks.
 */
function makeClaudeNativeSessions(
  options: ClaudeDriverOptions,
  listSessions: NonNullable<ClaudeAgentSdkPort["listSessions"]>,
): NonNullable<ProviderDriver["nativeSessions"]> {
  const controller = () => new AbortController().signal;
  const accountDirectory = options.accountDirectory;
  const configDirectory =
    options.configDirectory === undefined ? {} : { configDirectory: options.configDirectory };
  // Only these sentences reach the person; anything else thrown on the way
  // is reduced to one generic sentence.
  const refusals = new WeakSet<ProviderFailure>();
  const refuse = (category: ProviderFailure["category"], message: string) => {
    const refusal = failure(category, message);
    refusals.add(refusal);
    return refusal;
  };
  const heldByOctant = (sdkSessionId: string) =>
    options.resumeIdentityPort
      .lookup({ providerInstanceId: options.instanceId, sdkSessionId }, controller())
      .then((identity) => identity !== undefined);
  return {
    list: ({ instanceId, projectRoot, before }) =>
      instanceId !== options.instanceId
        ? Effect.fail(failure("invalid-configuration", "Provider instance does not match driver."))
        : listSessions({ projectRoot, ...configDirectory }).pipe(
            Effect.flatMap((sessions) =>
              Effect.tryPromise({
                try: async () => {
                  const newest = sessions
                    .map((session) => ({ ...session, nativeSessionId: session.sessionId }))
                    .filter((session) => isNativeSessionAfterBound(session, before))
                    .sort(compareNativeSessionsNewestFirst);
                  const offered: ProviderNativeSession[] = [];
                  for (const session of newest) {
                    if (await heldByOctant(session.sessionId)) continue;
                    // One more session the person may import is what `more` promises.
                    if (offered.length >= MAX_OFFERED_NATIVE_SESSIONS)
                      return { sessions: offered, more: true };
                    offered.push({
                      nativeSessionId: session.sessionId,
                      lastModified: session.lastModified,
                      ...(session.title === undefined ? {} : { title: session.title }),
                      ...(session.gitBranch === undefined ? {} : { gitBranch: session.gitBranch }),
                      ...(session.sizeBytes === undefined ? {} : { sizeBytes: session.sizeBytes }),
                    });
                  }
                  return { sessions: offered, more: false };
                },
                catch: () => failure("unavailable", "Claude's sessions could not be read."),
              }),
            ),
          ),
    adopt: (input) =>
      Effect.tryPromise({
        try: () =>
          adoptingOneAtATime(`${String(options.instanceId)}\u0000${input.nativeSessionId}`, () =>
            adoptOnce(input),
          ),
        catch: (error) =>
          typeof error === "object" && error !== null && refusals.has(error as ProviderFailure)
            ? (error as ProviderFailure)
            : failure("unavailable", "The Claude session could not be taken up."),
      }),
    ...(options.sdk.sessionMessages === undefined
      ? {}
      : { history: readHistory(options.sdk.sessionMessages) }),
    // Taken in turn with adoptions of the same session, so a release never
    // removes a record a later adoption wrote.
    release: (input) =>
      input.instanceId !== options.instanceId
        ? Effect.fail(failure("invalid-configuration", "Provider instance does not match driver."))
        : Effect.tryPromise({
            try: () =>
              adoptingOneAtATime(
                `${String(options.instanceId)}\u0000${input.nativeSessionId}`,
                async () => {
                  const held = await options.resumeIdentityPort.lookup(
                    { providerInstanceId: options.instanceId, sdkSessionId: input.nativeSessionId },
                    controller(),
                  );
                  if (
                    held === undefined ||
                    String(held.octantSessionId) !== String(input.sessionId)
                  )
                    return;
                  await options.resumeIdentityPort.remove(
                    { providerInstanceId: options.instanceId, sdkSessionId: input.nativeSessionId },
                    controller(),
                  );
                },
              ),
            catch: () => failure("unavailable", "The Claude session could not be released."),
          }),
    ...(accountDirectory === undefined
      ? {}
      : { carry: (input) => carryFromAccount(input, accountDirectory) }),
  };
  /**
   * Copies the one session from the other account's directory into this
   * one's (maintainer decision, 2026-11-17); the copy's own checks decide
   * what may come, and `adopt` then decides the resume as for any session.
   */
  function carryFromAccount(
    input: Parameters<NonNullable<ProviderNativeSessions["carry"]>>[0],
    accountDirectory: (instanceId: ProviderInstanceId) => string | undefined,
  ): Effect.Effect<ProviderNativeSessionCarry, ProviderFailure> {
    if (String(input.instanceId) !== String(options.instanceId))
      return Effect.fail(
        failure("invalid-configuration", "Provider instance does not match driver."),
      );
    const fromDirectory = accountDirectory(input.fromInstanceId);
    const toDirectory = accountDirectory(input.instanceId);
    if (fromDirectory === undefined || toDirectory === undefined)
      return Effect.succeed({ status: "refused" });
    return Effect.tryPromise({
      try: () =>
        copyClaudeAccountSession({
          fromDirectory,
          toDirectory,
          projectRoot: input.projectRoot,
          sessionId: input.nativeSessionId,
        }),
      catch: () => failure("unavailable", "The Claude session could not be copied."),
    }).pipe(
      Effect.map((copied): ProviderNativeSessionCarry =>
        copied.status === "refused"
          ? { status: "refused" }
          : {
              status: "carried",
              discard: () =>
                Effect.promise(() => copied.discard()).pipe(Effect.catchDefect(() => Effect.void)),
            },
      ),
    );
  }
  /**
   * The adopted session's transcript, which the resume record points at, read
   * through the SDK from this account's own directory.
   */
  function readHistory(
    sessionMessages: NonNullable<ClaudeAgentSdkPort["sessionMessages"]>,
  ): NonNullable<ProviderNativeSessions["history"]> {
    return (input) =>
      input.instanceId !== options.instanceId
        ? Effect.fail(failure("invalid-configuration", "Provider instance does not match driver."))
        : sessionMessages({
            sessionId: input.nativeSessionId,
            projectRoot: input.projectRoot,
            ...configDirectory,
          }).pipe(
            Effect.map((messages) => ({
              status: "read" as const,
              messages: claudeSessionMessages(messages),
            })),
          );
  }
  async function adoptOnce(
    input: Parameters<NonNullable<ProviderDriver["nativeSessions"]>["adopt"]>[0],
  ) {
    if (input.instanceId !== options.instanceId) {
      throw refuse("invalid-configuration", "Provider instance does not match driver.");
    }
    if (await heldByOctant(input.nativeSessionId)) {
      throw refuse("unavailable", "That Claude session already belongs to an Octant thread.");
    }
    const found = await Effect.runPromise(
      options.sdk.findSession({
        sessionId: input.nativeSessionId,
        projectRoot: input.projectRoot,
        ...configDirectory,
      }),
    );
    if (found === undefined || found.projectRoot !== input.projectRoot) {
      throw refuse(
        "stale-resume",
        "That Claude session is not one of this folder's on this account.",
      );
    }
    await options.resumeIdentityPort.put(
      {
        providerInstanceId: options.instanceId,
        octantSessionId: input.sessionId,
        sdkSessionId: input.nativeSessionId,
        projectRoot: input.projectRoot,
        modelId: input.modelId,
        authentication: options.authentication,
      },
      controller(),
    );
    return {
      driverKind: "claude" as const,
      value: input.nativeSessionId,
      binding: providerResumeBinding({
        instanceId: options.instanceId,
        sessionId: input.sessionId,
        projectRoot: input.projectRoot,
        mode: input.mode,
        modelId: input.modelId,
      }),
    };
  }
}

/**
 * A Claude transcript's messages as imported messages. A user message is the
 * person's text; one that only returns tool results is the runtime's, not the
 * person's, and is left out. An assistant message keeps its text and names its
 * `tool_use` calls; thinking is left out.
 */
export function claudeSessionMessages(
  messages: ReadonlyArray<{ readonly type: string; readonly message: unknown }>,
): ReadonlyArray<ProviderNativeSessionMessage> {
  const imported: ProviderNativeSessionMessage[] = [];
  for (const entry of messages) {
    if (entry.type !== "user" && entry.type !== "assistant") continue;
    const message =
      typeof entry.message === "object" && entry.message !== null
        ? (entry.message as Readonly<Record<string, unknown>>)
        : undefined;
    const content = message?.content;
    const texts: string[] = [];
    const tools: string[] = [];
    if (typeof content === "string") texts.push(content);
    else if (Array.isArray(content))
      for (const candidate of content as ReadonlyArray<unknown>) {
        if (typeof candidate !== "object" || candidate === null) continue;
        const part = candidate as Readonly<Record<string, unknown>>;
        if (part.type === "text" && typeof part.text === "string") texts.push(part.text);
        else if (
          entry.type === "assistant" &&
          part.type === "tool_use" &&
          typeof part.name === "string"
        )
          tools.push(part.name);
      }
    if (texts.length === 0 && tools.length === 0) continue;
    imported.push({
      role: entry.type === "user" ? "person" : "agent",
      text: texts.join("\n"),
      ...(tools.length === 0 ? {} : { tools }),
    });
  }
  return imported;
}

/**
 * Adoptions of one native session waiting their turn, by instance and session
 * id. The check that no Octant thread holds the session and the resume record
 * that then claims it are one step: two threads adopting the same session at
 * once both passed the check before either wrote, and the second record left
 * the first thread resuming a session it no longer owned.
 */
const adoptionsInFlight = new Map<string, Promise<unknown>>();

async function adoptingOneAtATime<A>(key: string, adopt: () => Promise<A>): Promise<A> {
  const before = adoptionsInFlight.get(key) ?? Promise.resolve();
  const mine = before.catch(() => undefined).then(adopt);
  adoptionsInFlight.set(key, mine);
  try {
    return await mine;
  } finally {
    if (adoptionsInFlight.get(key) === mine) adoptionsInFlight.delete(key);
  }
}

export function makeClaudeDriver(options: ClaudeDriverOptions): ProviderDriver {
  const environmentFactory = options.makeEnvironmentScope ?? makeClaudeEnvironmentScope;
  const factories: ConnectionFactories = {
    clock: options.clock ?? (() => new Date().toISOString()),
    authorityNow: options.authorityNow ?? Date.now,
    maxTrackedToolUses: options.maxTrackedToolUses ?? MAX_TRACKED_TOOL_USES,
    makeCorrelation: options.correlationId ?? randomUUID,
    makeRequestId: options.requestId ?? randomUUID,
    makeTaskId: options.taskId ?? randomUUID,
    makeToolCallId: options.toolCallId ?? randomUUID,
  };
  return {
    kind: "claude",
    conversationOwnership: "provider",
    // The host switch is the one the last probe's launch carried; the
    // session's own launch reads it again before offering the tool.
    nativeArtifactTool: ({ mode, executionPolicy }) =>
      claudeOffersArtifacts({
        authentication: options.authentication,
        artifactDelivery: options.artifactDelivery?.() === true,
        threadChoseArtifacts: true,
        hostTrafficDisabled:
          options.runtimeRegistry.observedState(options.instanceId)?.capabilities.nativeArtifacts
            ?.unsupportedReason === "host-traffic-disabled",
        mode,
        executionPolicy,
      })
        ? CLAUDE_ARTIFACT_TOOL
        : undefined,
    ...(options.sdk.listSessions === undefined
      ? {}
      : { nativeSessions: makeClaudeNativeSessions(options, options.sdk.listSessions) }),
    probe: makeProbe(options, environmentFactory, factories.clock),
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
      if (input.nativeSetup?.skills !== true) return Effect.succeed([]);
      const configDirectory = options.configDirectory ?? claudeConfigurationDirectory(process.env);
      const includeProject =
        input.nativeSetup.projectCode === true && input.projectRoot !== undefined;
      return Effect.promise(() =>
        discoverClaudeNativeSkills({
          configDirectory,
          ...(includeProject && input.projectRoot !== undefined
            ? { projectRoot: input.projectRoot }
            : {}),
        }),
      );
    },
    contextFacts: makeClaudeContextFacts(options, environmentFactory, factories.clock),
    forkSession: (input) => forkClaudeSession(options, input),
    acquire: ({
      instanceId,
      projectRoot,
      mode,
      extraFolders = [],
      attachmentsFolder,
      workRequest,
      sandboxPolicy,
      serverPlacement,
      runtimeScratch,
    }) => {
      if (instanceId !== options.instanceId) {
        return Effect.fail(
          failure("invalid-configuration", "Provider instance does not match driver."),
        );
      }
      // A server's folders are POSIX paths there, whatever this host is.
      const normalized = (root: string) =>
        serverPlacement === undefined
          ? isAbsolute(root) && resolve(root) === root
          : posix.isAbsolute(root) && posix.resolve(root) === root;
      if (
        [
          projectRoot,
          ...extraFolders,
          ...(attachmentsFolder === undefined ? [] : [attachmentsFolder]),
        ].some((root) => !normalized(root))
      ) {
        return Effect.fail(
          failure(
            "invalid-configuration",
            "Provider Project root must be an absolute normalized path.",
          ),
        );
      }
      // Every "inside the Project?" a placed session asks is about the
      // server's folders, so it is answered from the names there.
      const confined =
        serverPlacement === undefined
          ? options
          : { ...options, isProjectConfinedPath: serverPathInside };
      return makeConnection(
        {
          ...withProjectFolders(confined, projectRoot, extraFolders),
          ...(sandboxPolicy === undefined ? {} : { sandboxPolicy }),
        },
        environmentFactory,
        projectRoot,
        extraFolders,
        mode,
        factories,
        workRequest === undefined ? undefined : String(workRequest.threadId),
        attachmentsFolder,
        serverPlacement,
        // A folder on this host means nothing to a session on a server. A
        // durable scratch folder protects no hard line, so one that is not an
        // absolute normalized path leaves the runtime on its default instead
        // of refusing the turn.
        serverPlacement === undefined &&
          (runtimeScratch?.kind !== "thread" || normalized(runtimeScratch.folder))
          ? runtimeScratch
          : undefined,
      );
    },
  };
}

function makeConnection(
  options: ClaudeDriverOptions,
  environmentFactory: ClaudeEnvironmentFactory,
  projectRoot: string,
  extraFolders: ReadonlyArray<string>,
  mode: ProviderAcquireInput["mode"],
  factories: ConnectionFactories,
  /** The folder thread this connection serves, which names it to the network reviewer. */
  folderThreadId?: string,
  /** The thread's attachments folder, which the session reads and never writes. */
  attachmentsFolder?: string,
  /**
   * The server a server Project's sessions run on. Each then starts there,
   * and nothing in this connection reads this host's Claude account, its
   * instruction files or its folders for a path that names the server.
   */
  serverPlacement?: ProviderServerPlacement,
  /** Where each session's runtime keeps its own scratch. */
  runtimeScratch?: ProviderRuntimeScratch,
): Effect.Effect<ProviderConnection, never, Scope.Scope> {
  return Effect.gen(function* () {
    const events = yield* PubSub.unbounded<ProviderRuntimeEvent>();
    const sessions = new Map<ProviderSessionId, SessionState>();
    const reportDiagnostic = (message: string, level: "info" | "warning" = "warning") => {
      if (options.onDiagnostic !== undefined) {
        options.onDiagnostic(message);
      } else {
        Effect.runSync(level === "info" ? Effect.logInfo(message) : Effect.logWarning(message));
      }
    };
    const clearStoredCodeMode = (state: SessionState, sdkSessionId: string) => {
      if (
        !state.initialIdentityRecorded ||
        state.singleUse ||
        state.backgroundWorkAbort.signal.aborted
      ) {
        return;
      }
      void options.resumeIdentityPort
        .put(
          {
            providerInstanceId: options.instanceId,
            octantSessionId: state.sessionId,
            sdkSessionId,
            projectRoot: state.projectRoot,
            modelId: state.modelId,
            authentication: state.authentication,
          },
          state.backgroundWorkAbort.signal,
        )
        .catch(() => {
          if (state.backgroundWorkAbort.signal.aborted) return;
          reportDiagnostic("Failed to clear stored Claude Code Mode flag on resume identity.");
        });
    };
    const reservedSessionIds = new Set<ProviderSessionId>();
    const inFlightSetups = new Set<InFlightSetup>();
    let closing = false;

    const withSessionReservation = <A>(
      sessionId: ProviderSessionId,
      operation: (signal: AbortSignal) => Promise<A>,
    ): Effect.Effect<A, ProviderFailure> =>
      Effect.tryPromise({
        try: async (effectSignal) => {
          if (closing) throw connectionClosingFailure();
          if (sessions.has(sessionId) || reservedSessionIds.has(sessionId)) {
            throw failure("protocol", "Claude session is already active.");
          }
          reservedSessionIds.add(sessionId);
          const controller = new AbortController();
          const completed = deferred<void>();
          const setup: InFlightSetup = {
            controller,
            done: completed.promise,
          };
          const cancelForCaller = () => controller.abort();
          effectSignal.addEventListener("abort", cancelForCaller, { once: true });
          inFlightSetups.add(setup);
          try {
            return await operation(controller.signal);
          } finally {
            effectSignal.removeEventListener("abort", cancelForCaller);
            reservedSessionIds.delete(sessionId);
            inFlightSetups.delete(setup);
            completed.resolve(undefined);
          }
        },
        catch: (error) => sanitizeFailure(error),
      });

    /** Drops the remembered runtime version and this account's remembered "signed in". */
    const forgetLaunchChecks = () =>
      options.process.forget(options.binaryPath, String(options.instanceId));
    const publish = (event: ProviderRuntimeEvent) => {
      // The runtime found the account signed out. The remembered "signed in"
      // and the account's reading both go, so the next send checks the
      // account before anything starts and is refused there.
      if (event.kind === "failed" && event.failure.category === "unauthenticated") {
        forgetLaunchChecks();
        options.runtimeRegistry.clearObservedState(options.instanceId);
      }
      // A turn the runtime started by itself is read from its first event
      // once the host has opened a turn for it.
      const state = sessions.get(event.sessionId);
      const waiting = state?.runtimeTurn;
      if (state !== undefined && waiting !== undefined && !waiting.attached) {
        if (waiting.waiting.length < MAX_WAITING_RUNTIME_TURN_EVENTS) {
          waiting.waiting.push(event);
          return;
        }
        // A turn that cannot be shown whole never runs on unseen: the
        // session ends here, and the host's attach is refused.
        if (!waiting.overflowed) {
          waiting.overflowed = true;
          closeAfterPublishedTerminal(state);
        }
        return;
      }
      Effect.runFork(PubSub.publish(events, event));
    };
    const backgroundWorkOf = (state: SessionState): ProviderBackgroundWork => ({
      tasks: [...state.backgroundTasks].map(([taskId, description]) =>
        description === undefined ? { taskId } : { taskId, description },
      ),
      turnRunning: state.pendingTurns > 0 || (state.reportsSessionState && !state.runtimeIdle),
      runtimeTurnWaiting: state.runtimeTurn !== undefined && !state.runtimeTurn.attached,
      ended: state.terminal || state.releasing || state.released,
    });
    /** Tells the host what a kept session runs now, when that changed. */
    const reportBackgroundWork = (state: SessionState) => {
      if (!state.outlivesTurn || state.backgroundWatchers.size === 0) return;
      const work = backgroundWorkOf(state);
      const key = JSON.stringify(work);
      if (key === state.reportedBackgroundWork) return;
      state.reportedBackgroundWork = key;
      for (const watcher of [...state.backgroundWatchers]) {
        try {
          watcher(work);
        } catch {
          // A watcher that throws cannot change how the session runs.
        }
      }
    };
    const deactivate = (state: SessionState) => {
      if (!state.active) return;
      state.active = false;
      state.activeSession?.end();
    };
    const clearAuthorityState = (state: SessionState) => {
      for (const pending of state.pendingAppTools.values()) {
        pending.answer.resolve({ resultJson: '{"error":"tool-interrupted"}', isError: true });
      }
      state.pendingAppTools.clear();
      const denial = {
        behavior: "deny",
        message: "Claude tool request is no longer active.",
      } as const;
      for (const pending of state.pendingApprovals.values()) {
        state.settledToolUseIds.add(pending.providerToolUseId);
        pending.decision.resolve(denial);
      }
      for (const pending of state.pendingQuestions.values()) {
        state.settledToolUseIds.add(pending.providerToolUseId);
        pending.answer.resolve(undefined);
      }
      for (const toolUseId of state.preToolRequests.keys()) {
        state.settledToolUseIds.add(toolUseId);
      }
      for (const toolUseId of state.nativeRuleAskGrants.keys()) {
        state.settledToolUseIds.add(toolUseId);
      }
      state.pendingApprovals.clear();
      state.pendingQuestions.clear();
      state.preToolRequests.clear();
      state.nativeRuleAskGrants.clear();
      state.approvalReuse.clear();
      freeAuthoritySlot(state);
    };
    const release = async (state: SessionState): Promise<void> => {
      if (state.releasePromise !== undefined) {
        await state.releasePromise;
        return;
      }
      if (state.released) return;
      state.releasePromise ??= (async () => {
        state.releasing = true;
        state.backgroundWorkAbort.abort();
        // A tool call held for the host's attach is refused, never left waiting.
        state.runtimeTurn?.opened.resolve(false);
        // A stop or teardown mid-compaction ends the request with it; the
        // runtime may already have rewritten the session.
        settleCompaction(state);
        clearAuthorityState(state);
        let releaseFailure: unknown;
        try {
          await Effect.runPromise(Scope.close(state.scope, Exit.void));
        } catch (error) {
          releaseFailure = error;
        }
        try {
          if (state.collector !== undefined) {
            await Effect.runPromise(Fiber.interrupt(state.collector));
          }
        } catch (error) {
          releaseFailure ??= error;
        } finally {
          state.released = true;
          state.releasing = false;
          deactivate(state);
          if (state.terminal && sessions.get(state.sessionId) === state) {
            sessions.delete(state.sessionId);
          }
          reportBackgroundWork(state);
          state.backgroundWatchers.clear();
        }
        if (releaseFailure !== undefined) throw releaseFailure;
      })();
      await state.releasePromise;
    };
    const scheduleRelease = (state: SessionState) => {
      queueMicrotask(() => {
        void release(state).catch(() => undefined);
      });
    };
    const settleCompaction = (state: SessionState) => {
      const pending = state.compaction;
      if (pending === undefined) return;
      state.compaction = undefined;
      if (state.context !== undefined) state.context.compactionRequested = false;
      pending.settle(
        pending.boundary !== undefined
          ? { kind: "compacted", ...pending.boundary }
          : pending.succeeded
            ? { kind: "compacted" }
            : CLAUDE_COMPACTION_UNCERTAIN,
      );
    };
    const terminal = (
      state: SessionState,
      value:
        | {
            readonly kind: "completed";
            readonly resumeCursor?: { readonly driverKind: "claude"; readonly value: string };
          }
        | { readonly kind: "failed"; readonly failure: ProviderFailure }
        | { readonly kind: "interrupted"; readonly message: string }
        | { readonly kind: "waiting"; readonly message: string },
    ) => {
      if (state.terminal) return;
      settleCompaction(state);
      state.terminal = true;
      if (value.kind === "failed") {
        state.terminalFailure = value.failure;
      }
      if (state.context !== undefined) state.context.terminal = true;
      const sequence = state.context?.sequence ?? 1;
      if (state.context !== undefined) state.context.sequence += 1;
      publish({
        ...value,
        instanceId: options.instanceId,
        sessionId: state.sessionId,
        sequence,
        correlationId: state.correlationId,
        occurredAt: factories.clock() as UtcTimestamp,
      } as ProviderRuntimeEvent);
      clearAuthorityState(state);
      state.terminalResult.resolve(undefined);
      deactivate(state);
      scheduleRelease(state);
    };
    const makeEventContext = (
      state: SessionState,
      claudeSessionId: string,
      sequence: number,
    ): ClaudeEventContext => ({
      instanceId: options.instanceId,
      sessionId: state.sessionId,
      correlationId: state.correlationId,
      occurredAt: factories.clock() as UtcTimestamp,
      projectRoot: state.projectRoot,
      isProjectConfinedPath: (absolutePath) => {
        try {
          return options.isProjectConfinedPath(state.projectRoot, absolutePath) === true;
        } catch {
          return false;
        }
      },
      claudeSessionId,
      sequence,
      terminal: false,
      ...(state.compaction === undefined ? {} : { compactionRequested: true }),
      ...(state.query.initialization.autoCompactThreshold === undefined
        ? {}
        : { autoCompactThreshold: state.query.initialization.autoCompactThreshold }),
      ...(state.query.initialization.contextWindow === undefined
        ? {}
        : { contextWindow: state.query.initialization.contextWindow }),
      callUsage: new Map(),
      requestIds: new Map(),
      taskIds: new Map(),
      todoTaskIds: new Map(),
      subagentTaskIds: new Map(),
      taskList: state.taskList,
      toolStates: new Map(),
      makeRequestId: factories.makeRequestId,
      makeTaskId: factories.makeTaskId,
      makeToolCallId: factories.makeToolCallId,
    });
    /**
     * The next turn's event context on the same runtime session, numbered on
     * from `previous`. Background tasks a turn started outlive it (a dev
     * server, a watch, a workflow), so their lifecycle carries over: a task's
     * progress and end must find the row its start opened, or the mapper
     * reads them as an invalid transition and fails the turn. Everything
     * else in the context is the turn's own; approvals, questions, pre-tool
     * grants and the task list live on the session.
     */
    const continueEventContext = (
      state: SessionState,
      previous: ClaudeEventContext,
      claudeSessionId: string,
      sequence: number,
    ): ClaudeEventContext => {
      const next = makeEventContext(state, claudeSessionId, sequence);
      for (const [taskId, task] of previous.taskIds) next.taskIds.set(taskId, task);
      return next;
    };
    const admitToolUse = (state: SessionState, toolUseId: string): boolean => {
      if (state.observedToolUseIds.has(toolUseId)) return true;
      forgetSettledToolUses(state, factories.maxTrackedToolUses);
      if (state.observedToolUseIds.size >= factories.maxTrackedToolUses) {
        terminal(state, {
          kind: "failed",
          failure: failure("protocol", "Claude exceeded its bounded tool authority state."),
        });
        return false;
      }
      state.observedToolUseIds.add(toolUseId);
      return true;
    };
    const closeAfterPublishedTerminal = (state: SessionState) => {
      if (state.terminal) return;
      settleCompaction(state);
      state.terminal = true;
      clearAuthorityState(state);
      state.terminalResult.resolve(undefined);
      deactivate(state);
      scheduleRelease(state);
    };
    /**
     * Holds the person's turn the runtime just finished while its background
     * work runs. The next events are numbered from the completion's own
     * number, which never went out, and the runtime's task ids carry over so
     * a background task's end still names the row its start opened.
     */
    const holdTurn = (
      state: SessionState,
      completed: Extract<ProviderRuntimeEvent, { readonly kind: "completed" }>,
      midTurnSteer = false,
    ) => {
      const previous = state.context;
      if (previous === undefined) return;
      const awaitingSteerTurn = state.startedSteerTurns > 0;
      if (awaitingSteerTurn) state.startedSteerTurns -= 1;
      const { sequence, occurredAt: _unsent, ...completion } = completed;
      state.heldTurn = {
        completion,
        // A runtime that never reports its state is taken as idle after each
        // result; only a background task's end then makes it wait again.
        idle: !state.reportsSessionState,
        runtimeTurnOpen: false,
        runtimeTurns: state.heldTurn?.runtimeTurns ?? 0,
        steered: false,
        midTurnSteer: midTurnSteer || awaitingSteerTurn,
        awaitingSteerTurn,
        usageBase: state.turnUsage,
      };
      state.context = continueEventContext(state, previous, previous.claudeSessionId, sequence);
      settleHeldTurn(state);
    };
    const releaseHeldTurn = (state: SessionState, held: ClaudeHeldTurn) => {
      state.heldTurn = undefined;
      state.turnUsage = undefined;
      state.startedBackgroundWork = false;
      state.pendingMidTurnSteers = 0;
      state.startedSteerTurns = 0;
      state.runtimeTurn = undefined;
      const context = state.context;
      if (context === undefined) return;
      context.terminal = true;
      publish({
        ...held.completion,
        sequence: context.sequence++,
        occurredAt: factories.clock() as UtcTimestamp,
      });
      state.terminalResult.resolve(undefined);
      clearAuthorityState(state);
      state.pendingTurns = Math.max(0, state.pendingTurns - 1);
      state.hookDeliveries.shift();
      if (state.pendingTurns > 0 && state.claudeSessionId !== undefined) {
        state.context = continueEventContext(
          state,
          context,
          state.claudeSessionId,
          context.sequence,
        );
        state.terminalResult = deferred<void>();
      } else {
        state.outputAccepted = false;
      }
    };
    /** Sends the held completion once nothing the runtime runs can wake it again. */
    const settleHeldTurn = (state: SessionState) => {
      const held = state.heldTurn;
      if (
        held === undefined ||
        held.runtimeTurnOpen ||
        held.awaitingSteerTurn ||
        (!state.outlivesTurn && state.backgroundTasks.size > 0) ||
        !held.idle
      ) {
        return;
      }
      releaseHeldTurn(state, held);
    };
    const noteSteerStartedTurn = (state: SessionState, steerGeneration: number) => {
      if (state.terminal || state.released) return;
      // Once the driver has already opened a subsequent turn (e.g. a kept or
      // held runtime turn opened on `session-state: running` before the CLI
      // dequeued the prompt and fired `UserPromptSubmit`), this hook belongs
      // to that open turn and must not hold the completion that follows it.
      if (state.turnGeneration !== steerGeneration) return;
      if (state.heldTurn !== undefined && !state.heldTurn.runtimeTurnOpen) {
        state.heldTurn.midTurnSteer = true;
        state.heldTurn.awaitingSteerTurn = true;
        state.heldTurn.idle = false;
        return;
      }
      if (state.pendingTurns === 0 && !state.outlivesTurn) return;
      state.startedSteerTurns += 1;
    };
    /**
     * Delivers a person's message into a held turn (maintainer decision,
     * 2026-11-14: a held turn takes messages rather than refusing them). When
     * the held turn is idle, the runtime answers it in a turn opened as
     * `person-message` (never counted) and the held completion waits for that
     * answer. When a runtime turn is already open and the runtime reports
     * `session-state`, the message is tracked as a mid-turn steer: if it runs
     * as a follow-on turn before `idle` (or matches `UserPromptSubmit`), that
     * turn opens as `person-message`; if it folds into the open turn and the
     * runtime goes `idle`, the steer flag clears so later background wakes
     * remain labelled and counted as `background-task`.
     */
    const steerHeldTurn = (state: SessionState, held: ClaudeHeldTurn, text: string) => {
      const midTurn = held.runtimeTurnOpen;
      const trackedMidTurn = midTurn && state.reportsSessionState;
      const steerGeneration = state.turnGeneration;
      if (trackedMidTurn) {
        state.pendingMidTurnSteers += 1;
      } else if (!midTurn) {
        held.steered = true;
      }
      held.idle = false;
      return state.query
        .send({
          text,
          keepAppTools: true,
          ...(midTurn
            ? {
                midTurnSteer: true,
                onSteerStartedTurn: () => noteSteerStartedTurn(state, steerGeneration),
              }
            : {}),
        })
        .pipe(
          Effect.as("steered" as const),
          Effect.tapError(() =>
            Effect.sync(() => {
              if (trackedMidTurn) {
                state.pendingMidTurnSteers = Math.max(0, state.pendingMidTurnSteers - 1);
              } else if (!midTurn) {
                held.steered = false;
              }
              settleHeldTurn(state);
            }),
          ),
        );
    };
    const openRuntimeTurn = (state: SessionState, held: ClaudeHeldTurn) => {
      const context = state.context;
      if (context === undefined) return;
      const trigger = held.steered || held.midTurnSteer ? "person-message" : "background-task";
      held.steered = false;
      held.midTurnSteer = false;
      held.awaitingSteerTurn = false;
      // A runtime that keeps waking itself ends with the person's turn: the
      // completion goes out, and the session, with its background work, is
      // stopped rather than left running turns nobody reads. The count is
      // the person's setting below Full access, and none at Full access; a
      // turn the person's own message started is never counted.
      if (trigger === "background-task") {
        const limit =
          state.executionPolicy === "full-access"
            ? undefined
            : (options.runtimeTurnsPerTurn?.() ?? DEFAULT_RUNTIME_TURNS_PER_TURN);
        if (limit !== undefined && held.runtimeTurns >= limit) {
          releaseHeldTurn(state, held);
          closeAfterPublishedTerminal(state);
          return;
        }
        held.runtimeTurns += 1;
      }
      held.runtimeTurnOpen = true;
      held.idle = false;
      state.turnGeneration += 1;
      publish({
        kind: "runtime-turn-started",
        trigger,
        instanceId: options.instanceId,
        sessionId: state.sessionId,
        correlationId: state.correlationId,
        sequence: context.sequence++,
        occurredAt: factories.clock() as UtcTimestamp,
      });
    };
    /**
     * The runtime started a turn by itself in a kept session with no host
     * turn open: a background task ended or a watch reported. Its events are
     * numbered on from the last turn's and wait for the host's turn, and it
     * passes the same gate at the same level as a turn the host sent.
     */
    const openIdleRuntimeTurn = (state: SessionState) => {
      const previous = state.context;
      if (previous === undefined || state.claudeSessionId === undefined) return;
      // The runtime started another turn while the last one it finished by
      // itself still waits for the host. The host reads one runtime turn per
      // attach, so the session ends rather than run a turn nobody can read.
      if (state.runtimeTurn !== undefined && !state.runtimeTurn.attached) {
        closeAfterPublishedTerminal(state);
        return;
      }
      state.context = continueEventContext(
        state,
        previous,
        state.claudeSessionId,
        previous.sequence,
      );
      state.terminalResult = deferred<void>();
      state.pendingTurns = 1;
      state.turnGeneration += 1;
      state.hookDeliveries.push({ viaHook: false, delivered: false });
      state.appToolsEnabled = false;
      state.outputAccepted = true;
      state.runtimeTurn = {
        attached: false,
        completed: false,
        waiting: [],
        overflowed: false,
        opened: deferred<boolean>(),
      };
      const trigger = state.startedSteerTurns > 0 ? "person-message" : "background-task";
      if (state.startedSteerTurns > 0) state.startedSteerTurns -= 1;
      publish({
        kind: "runtime-turn-started",
        trigger,
        instanceId: options.instanceId,
        sessionId: state.sessionId,
        correlationId: state.correlationId,
        sequence: state.context.sequence++,
        occurredAt: factories.clock() as UtcTimestamp,
      });
    };
    const handleMessage = (state: SessionState, message: ClaudeDecodedMessage) => {
      handleSessionMessage(state, message);
      reportBackgroundWork(state);
    };
    const handleSessionMessage = (state: SessionState, message: ClaudeDecodedMessage) => {
      if (state.terminal) return;
      // Claude Code's own refusal, before or after it initialized: the stored
      // identity is kept, so a posture with Code Mode on still resumes.
      if (message.kind === "code-mode-resume-refused") {
        const failed = failure("stale-resume", CLAUDE_CODE_MODE_RUNTIME_REFUSED_RESUME_MESSAGE);
        state.initialized.reject(failed);
        terminal(state, { kind: "failed", failure: failed });
        return;
      }
      if (state.context === undefined) {
        if (
          message.kind !== "initialized" ||
          message.projectRoot !== state.projectRoot ||
          message.requestedModel !== state.modelId ||
          message.runtimeVersion !== state.expectedRuntimeVersion ||
          (state.expectedClaudeSessionId !== undefined &&
            message.sessionId !== state.expectedClaudeSessionId) ||
          (state.claudeSessionId !== undefined && message.sessionId !== state.claudeSessionId)
        ) {
          const resumedWrongSession =
            message.kind === "initialized" &&
            state.expectedClaudeSessionId !== undefined &&
            message.sessionId !== state.expectedClaudeSessionId;
          const changedVersion =
            message.kind === "initialized" &&
            message.runtimeVersion !== state.expectedRuntimeVersion;
          // The version checked before the launch is no longer the file's.
          if (changedVersion) forgetLaunchChecks();
          const failed =
            state.pendingOrdinaryToolsResume && resumedWrongSession
              ? failure("stale-resume", CLAUDE_CODE_MODE_STALE_RESUME_MESSAGE)
              : changedVersion
                ? failure("protocol", CLAUDE_RUNTIME_VERSION_CHANGED_MESSAGE)
                : failure("protocol", "Claude initialization did not match the session.");
          state.initialized.reject(failed);
          terminal(state, { kind: "failed", failure: failed });
          return;
        }
        state.claudeSessionId = message.sessionId;
        state.context = makeEventContext(state, message.sessionId, 1);
        state.initialized.resolve(message.sessionId);
        if (state.pendingOrdinaryToolsResume) {
          state.pendingOrdinaryToolsResume = false;
          clearStoredCodeMode(state, message.sessionId);
        }
        return;
      }
      // Claude announces itself again in a session that goes on: after a
      // steer, a task that wakes it, or a change of level. The decoder has
      // held its tools, connections, model and access to what was granted;
      // the rest of its identity is held here.
      if (message.kind === "initialized") {
        if (
          message.sessionId !== state.claudeSessionId ||
          message.runtimeVersion !== state.expectedRuntimeVersion ||
          !state.mayWorkIn(message.projectRoot)
        ) {
          terminal(state, {
            kind: "failed",
            failure: failure("protocol", CLAUDE_SESSION_CHANGED_MESSAGE),
          });
        }
        return;
      }
      const pendingCompaction = state.compaction;
      if (pendingCompaction !== undefined) {
        // `/compact` is answered by a boundary marking the cut and a status
        // saying how it went, and closed by a result. It is settled once both
        // the boundary and a successful status are in, on a failed status, or
        // at the latest by that result, so the boundary's event always goes
        // out before the answer does.
        if (message.kind === "status" && message.compactResult === "failed") {
          pendingCompaction.boundary = undefined;
          pendingCompaction.succeeded = false;
          settleCompaction(state);
          return;
        }
        if (message.kind === "status" && message.compactResult === "success") {
          pendingCompaction.succeeded = true;
          if (pendingCompaction.boundary !== undefined) settleCompaction(state);
          return;
        }
        if (message.kind === "compaction" && message.trigger === "manual") {
          pendingCompaction.boundary = {
            tokensBefore: message.preTokens,
            ...(message.postTokens === undefined ? {} : { tokensAfter: message.postTokens }),
          };
        }
      }
      if (message.kind === "commands-changed") {
        if (mode === THREAD_ROUTE.text) {
          options.runtimeRegistry.setObservedCommands(options.instanceId, message.commands);
        } else if (state.projectCommandsScoped) {
          options.runtimeRegistry.setObservedProjectCommands(
            options.instanceId,
            projectRoot,
            message.commands,
          );
        }
      }
      if (message.kind === "notification") {
        const sanitized = redactClaudeSecrets(message.text)
          .replace(/[\r\n\p{Cc}]+/gu, " ")
          .trim()
          .slice(0, 240);
        // The closed refusal value decides; the wording is read only when a
        // runtime sends none (2.1.341 says "is on" when Code Mode started).
        const activated =
          message.key === "code-mode-opt-in" &&
          message.refused !== true &&
          /\bis on\b/i.test(message.text);
        reportDiagnostic(`Claude Code Mode: ${sanitized}`, activated ? "info" : "warning");
        // If Claude Code reports Code Mode did not activate on this session,
        // clear the recorded Code Mode flag on the resume identity so a later
        // switch to Plan or Strict can still resume natively.
        if (
          message.key === "code-mode-opt-in" &&
          !activated &&
          state.codeModeOffered &&
          !state.codeModeRefused
        ) {
          state.codeModeRefused = true;
          if (state.claudeSessionId !== undefined) {
            clearStoredCodeMode(state, state.claudeSessionId);
          }
        }
        return;
      }
      if (message.kind === "session-state") {
        state.reportsSessionState = true;
        state.runtimeIdle = message.state === "idle";
        const held = state.heldTurn;
        if (held !== undefined) {
          if (message.state === "idle") {
            held.idle = true;
            if (!held.awaitingSteerTurn) held.midTurnSteer = false;
            settleHeldTurn(state);
          } else if (!held.runtimeTurnOpen) {
            openRuntimeTurn(state, held);
          }
          return;
        }
        if (state.outlivesTurn) {
          if (message.state !== "idle" && state.pendingTurns === 0) openIdleRuntimeTurn(state);
        }
        return;
      }
      if (
        state.outlivesTurn &&
        state.pendingTurns === 0 &&
        state.compaction === undefined &&
        CLAUDE_TURN_MESSAGE_KINDS.has(message.kind)
      ) {
        openIdleRuntimeTurn(state);
      }
      // Between turns of a kept session no turn shows what the runtime
      // reports; a task's end only changes what runs, which the host reads
      // from the session's background work.
      if (state.outlivesTurn && state.context.terminal) {
        if (endsBackgroundTask(message)) state.backgroundTasks.delete(message.taskId);
        return;
      }
      if (state.heldTurn !== undefined && CLAUDE_TURN_MESSAGE_KINDS.has(message.kind)) {
        if (!state.heldTurn.runtimeTurnOpen) openRuntimeTurn(state, state.heldTurn);
        if (state.terminal) return;
      }
      if (message.kind === "result" && state.pendingTurns === 0) {
        closeAfterPublishedTerminal(state);
        return;
      }
      // A call Claude's own rules allowed runs without `canUseTool`, so its
      // grant is released when its result arrives rather than held to expiry.
      if (message.kind === "tool-results") {
        for (const result of message.results) {
          if (state.preToolRequests.delete(result.toolUseId)) {
            state.settledToolUseIds.add(result.toolUseId);
            freeAuthoritySlot(state);
          }
          if (state.nativeRuleAskGrants.delete(result.toolUseId)) {
            state.settledToolUseIds.add(result.toolUseId);
          }
        }
      }
      if (message.kind === "task" && message.background === true && state.pendingTurns > 0) {
        state.backgroundTasks.set(
          message.taskId,
          message.description ?? state.backgroundTasks.get(message.taskId),
        );
        state.startedBackgroundWork = true;
      }
      // A resumed session's stored task list opens its first turn.
      const storedTaskList =
        state.pendingTurns > 0 && state.compaction === undefined
          ? claudeStoredTaskListEvents(state.context)
          : [];
      for (const mapped of [
        ...storedTaskList,
        ...mapClaudeMessage(
          state.context,
          withPublishedSnapshots(state, message, String(options.instanceId)),
        ),
      ]) {
        if (mapped.kind === "ignored") continue;
        if (mapped.kind === "failure") {
          terminal(state, { kind: "failed", failure: mapped.failure });
          return;
        }
        if (mapped.kind === "approval" || mapped.kind === "question") {
          terminal(state, {
            kind: "failed",
            failure: failure("protocol", "Claude input callback bypassed its authority gate."),
          });
          return;
        }
        const holdForSteer = state.pendingMidTurnSteers > 0 || state.startedSteerTurns > 0;
        const holdForBackground =
          !state.outlivesTurn &&
          (state.heldTurn !== undefined ||
            (state.startedBackgroundWork &&
              (state.backgroundTasks.size > 0 || state.reportsSessionState)));
        if (
          mapped.event.kind === "completed" &&
          state.pendingTurns > 0 &&
          (holdForSteer || holdForBackground)
        ) {
          const wasSteered = state.pendingMidTurnSteers > 0 || state.startedSteerTurns > 0;
          state.pendingMidTurnSteers = 0;
          holdTurn(state, mapped.event, wasSteered);
          continue;
        }
        let next = mapped.event;
        if (next.kind === "usage") {
          const base = state.heldTurn?.usageBase;
          if (base !== undefined) next = foldedUsage(base, next);
          state.turnUsage = next;
        }
        publish(withHookDelivery(state, next));
        if (isTerminalEvent(mapped.event)) {
          state.heldTurn = undefined;
          state.turnUsage = undefined;
          state.pendingMidTurnSteers = 0;
          // A runtime turn the host has not attached yet keeps waiting, with
          // its terminal event held, until the host attaches and reads it.
          if (state.runtimeTurn !== undefined && !state.runtimeTurn.attached) {
            state.runtimeTurn.completed = true;
          } else {
            state.runtimeTurn = undefined;
          }
          state.startedBackgroundWork = false;
          state.terminalResult.resolve(undefined);
          clearAuthorityState(state);
          state.pendingTurns = Math.max(0, state.pendingTurns - 1);
          state.hookDeliveries.shift();
          if (mapped.event.kind === "completed") {
            if (state.pendingTurns > 0) {
              state.context = continueEventContext(
                state,
                state.context,
                state.claudeSessionId!,
                state.context.sequence,
              );
              state.terminalResult = deferred<void>();
            } else {
              state.outputAccepted = false;
            }
            return;
          }
          state.terminal = true;
          deactivate(state);
          scheduleRelease(state);
          return;
        }
        state.outputAccepted = true;
      }
      if (endsBackgroundTask(message)) {
        // A task that ended hands the model a notice, so the runtime starts
        // a turn for it unless the turn running now takes it in.
        if (
          state.backgroundTasks.delete(message.taskId) &&
          state.heldTurn !== undefined &&
          !state.outlivesTurn
        ) {
          state.heldTurn.idle = false;
        }
        settleHeldTurn(state);
      }
      // The boundary's event is out now; a status that already said the
      // compaction succeeded was only waiting for it.
      if (
        message.kind === "compaction" &&
        pendingCompaction !== undefined &&
        state.compaction === pendingCompaction &&
        pendingCompaction.succeeded &&
        pendingCompaction.boundary !== undefined
      ) {
        settleCompaction(state);
      }
    };
    const collectorFinished = (state: SessionState, exit: Exit.Exit<void, ProviderFailure>) => {
      if (state.terminal || state.releasing || state.released) return;
      state.activeSession?.markProcessStopped();
      // The version and the sign-in are checked again before the next launch.
      // The reading itself is the account's, not this session's: every other
      // session on it, and the next turn, takes its tools from it.
      forgetLaunchChecks();
      if (state.context === undefined) {
        // A runtime that exits before it initializes may have been replaced
        // since the account was read, so with nobody else running on it the
        // whole reading is taken again.
        const others = [...sessions.values()].some(
          (other) => other !== state && other.context !== undefined && !other.terminal,
        );
        if (!others) options.runtimeRegistry.clearObservedState(options.instanceId);
        const failed = failure("unavailable", "Claude session did not initialize.");
        state.initialized.reject(failed);
        terminal(state, { kind: "failed", failure: failed });
        return;
      }
      if (Exit.isFailure(exit)) {
        // A failure the port's sanitizer wrote already names the cause in safe
        // words and is forwarded; a raw payload that arrived on the stream is
        // reduced to the sentence for a program that went away, so none of it leaks.
        terminal(state, {
          kind: "failed",
          failure: Option.getOrElse(
            Option.filter(Cause.findErrorOption(exit.cause), isSanitizedFailure),
            () => failure("provider-failed", agentStoppedEarly("Claude Code")),
          ),
        });
      } else if (state.pendingTurns > 0) {
        terminal(
          state,
          state.interruptAsked === true
            ? { kind: "interrupted", message: "Claude execution was interrupted." }
            : {
                kind: "failed",
                failure: failure("provider-failed", agentStoppedEarly("Claude Code")),
              },
        );
      } else {
        terminal(state, {
          kind: "waiting",
          message: agentStoppedEarly("Claude Code"),
        });
      }
    };

    const startCollector = (state: SessionState) => {
      state.collector = Effect.runFork(
        Stream.runForEach(state.query.messages, (message) =>
          Effect.sync(() => handleMessage(state, message)),
        ).pipe(
          Effect.exit,
          Effect.tap((exit) => Effect.sync(() => collectorFinished(state, exit))),
          Effect.asVoid,
        ),
      );
    };

    const open = async (
      input: {
        readonly sessionId: ProviderSessionId;
        readonly modelId: ProviderModelId;
        readonly executionPolicy: ProviderExecutionPolicy;
        readonly fullAccessSandbox?: boolean;
        readonly strict?: boolean;
        readonly ownChannels?: ProviderOwnChannels;
        readonly autoApprove?: boolean;
        readonly modelOptionValues?: ProviderModelOptionValues;
        readonly singleUse?: boolean;
        readonly nativePromptPrediction?: true;
        readonly nativeArtifacts?: boolean;
        readonly nativeSetup?: ProviderNativeSetup;
        readonly compactionPoint?: ProviderCompactionPoint;
        readonly wakeups?: ProviderWakeupSchedule;
        readonly outlivesTurn?: boolean;
        readonly levelChanges?: boolean;
        readonly blockedTools?: ReadonlyArray<string>;
        readonly ownServersOff?: ReadonlyArray<string>;
      },
      signal: AbortSignal,
      resumeSessionId?: string,
      resumedCodeMode = false,
    ): Promise<SessionState> => {
      // Windows has no Octant sandbox, so each launch there is decided from
      // its own mode, level and Strict value before anything runs: below Full
      // access Claude's own permission modes hold it outside Strict, and
      // Strict and a kept sandbox are refused by name. A Chat session there
      // starts with no file or shell tool (`claudeExecutionOptions`).
      if ((options.platform ?? process.platform) === "win32") {
        const windows = windowsProviderLaunch({
          mode: mode ?? THREAD_ROUTE.checkout,
          executionPolicy: input.executionPolicy,
          fullAccessSandbox: input.fullAccessSandbox,
          strict: input.strict,
          driverKind: "claude",
        });
        if (windows.status === "refused") throw failure("incompatible", windows.reason);
      }
      // An account nobody has checked yet (a fresh start, or a runtime exit that
      // cleared the reading) shows "Not checked". The turn runs that check
      // itself instead of failing on the missing reading.
      const observed =
        options.runtimeRegistry.observedState(options.instanceId) ??
        (await runSetupEffect(
          Effect.scoped(
            makeProbe(
              options,
              environmentFactory,
              factories.clock,
            )({ instanceId: options.instanceId }),
          ),
          signal,
        ));
      if (observed.readiness === "unauthenticated") {
        throw failure(
          "unauthenticated",
          "Claude is not signed in. Open Settings › Providers & Models, sign in to this account and try again.",
        );
      }
      if (observed.readiness !== "ready") {
        throw failure(
          "unavailable",
          "Octant could not check this Claude account. Open Settings › Providers & Models, check the account and try again.",
        );
      }
      const selectedModel = observed.models.find((model) => model.id === input.modelId);
      if (selectedModel?.source !== "discovered" || selectedModel.verification !== "verified") {
        throw failure(
          "unsupported",
          "This Claude account does not offer the selected model. Pick another model and try again.",
        );
      }
      const effort = selectedEffort(selectedModel, input.modelOptionValues);
      if (sessions.has(input.sessionId)) {
        throw failure("protocol", "Claude session is already active.");
      }
      // On a server Octant's own sandbox cannot run, so Strict, a selected
      // sandbox policy and a Full access thread that keeps its sandbox are
      // refused there rather than run without the sandbox each promises.
      if (serverPlacement !== undefined) {
        if (input.strict !== false) throw failure("unsupported", CLAUDE_SERVER_STRICT_REFUSAL);
        if (
          options.sandboxPolicy !== undefined ||
          (input.executionPolicy === "full-access" && input.fullAccessSandbox === true)
        ) {
          throw failure("unsupported", CLAUDE_SERVER_KEPT_SANDBOX_REFUSAL);
        }
      }

      let apiKey: string | undefined;
      let scope: Scope.Closeable | undefined;
      let state: SessionState | undefined;
      let resumingCodeModeWithoutCodeMode = false;
      try {
        // On a server Claude Code signs in as that server's login; no
        // credential of this host goes there.
        if (serverPlacement === undefined && claudeAccountUsesStoredKey(options.authentication)) {
          if (!(await runSetupEffect(brokerHas(options), signal))) {
            throw failure(
              "unauthenticated",
              options.authentication === "gateway"
                ? "Claude gateway token is missing."
                : "Claude API-key credential is missing.",
            );
          }
          apiKey = await runSetupEffect(brokerResolve(options), signal);
        }
        // This host's account directory is no folder of the server's, so
        // neither overlap check below applies to a placed session.
        if (
          serverPlacement === undefined &&
          options.configDirectory !== undefined &&
          CONFINED_CLAUDE_EXECUTION_POLICIES.has(input.executionPolicy) &&
          claudeAccountDirectoryBroadensPlan(
            projectRoot,
            options.configDirectory,
            options.isProjectConfinedPath,
          )
        ) {
          throw failure(
            "invalid-configuration",
            "Claude Plan confinement cannot use an account directory that overlaps the checkout.",
          );
        }
        // Plan refuses an account directory that overlaps the checkout, since
        // the session's own task tools write there. A session launched at
        // another level over such a folder cannot be held to Plan in place.
        const accountDirectoryBroadensPlan =
          serverPlacement === undefined &&
          options.configDirectory !== undefined &&
          claudeAccountDirectoryBroadensPlan(
            projectRoot,
            options.configDirectory,
            options.isProjectConfinedPath,
          );
        scope = await runSetupEffect(Scope.make(), signal);
        const initialized = deferred<string>();
        // Startup no longer waits on this: the runtime initializes with the
        // first turn, and a rejected initialization fails that turn instead.
        void initialized.promise.catch(() => undefined);
        const terminalResult = deferred<void>();
        // Read at each launch, like every other choice here: outside Strict the
        // runtime gets the host's environment, and its telemetry and
        // self-update follow the person's provider switches. Under Strict it
        // gets the fixed list plus the names the person let through.
        const strict = input.strict !== false;
        // A thread that keeps or chose a sandbox keeps the provider's own
        // channels closed as Strict does, as an ACP agent's launch does: the
        // person's switches open them only where Octant adds nothing of its own.
        const ownChannels = launchOwnChannels(
          strict || input.fullAccessSandbox === true || options.sandboxPolicy !== undefined,
          input.ownChannels,
        );
        // Whether the launch carries Octant's telemetry guards, which decides
        // how the host's own opt-outs are read and what Claude artifacts lift.
        const telemetryGuarded = !ownChannels.telemetry;
        // A placed launch takes none of this host's environment: the server
        // login's own applies there, and the SDK's spawn passes on only its
        // fixed switches (`claudeServerProgram`).
        const environment: ClaudeEnvironmentScope =
          serverPlacement !== undefined
            ? { environment: {} }
            : await runSetupEffect(
                environmentFactory(options.authentication, {
                  ...(apiKey !== undefined ? { apiKey } : {}),
                  ...(options.gatewayBaseUrl === undefined
                    ? {}
                    : { gatewayBaseUrl: options.gatewayBaseUrl }),
                  ...(options.configDirectory === undefined
                    ? {}
                    : { configDirectory: options.configDirectory }),
                  ...(strict ? {} : { strict: false }),
                  ownChannels,
                }).pipe(Effect.provideService(Scope.Scope, scope)),
                signal,
              );
        // This host's account folders name nothing on the server.
        const ownClaudeAccountPaths =
          serverPlacement === undefined ? claudeOwnAccountPaths(environment.environment) : [];
        if (
          input.strict === true &&
          input.executionPolicy !== "plan" &&
          secretGuardNativeReadOverlap([
            projectRoot,
            ...extraFolders,
            ...(options.sandboxPolicy?.policy.filesystem.readOnlyRoots ?? []),
            ...(options.sandboxPolicy?.policy.filesystem.readWriteRoots ?? []),
            ...claudeSandboxToolchainReads(),
          ]) !== undefined
        )
          throw failure(
            "unsupported",
            "Claude Strict cannot enforce the required protected-file rule inside an allowed command-read folder. Use a provider with a supported outer sandbox or review that folder grant; the protected rule has not been disabled.",
          );
        const sandboxedFullAccess =
          input.executionPolicy === "full-access" &&
          (input.fullAccessSandbox === true || input.strict === true);
        // Read at each launch with Strict: outside it, in Work and Code
        // outside Plan, Claude's own permission modes and sandbox decide.
        const ownPermissions = claudeOwnPermissions({
          strict,
          mode,
          executionPolicy: input.executionPolicy,
          setup: input.nativeSetup,
        });
        // The gate judges each call with the session's current level, which
        // can narrow to Plan inside a turn, and Plan never leaves a call to
        // the person's own rules.
        const ownLaunchPermissions = ownPermissions;
        const octantSandbox = claudeOctantConfiguresSandbox({
          executionPolicy: input.executionPolicy,
          fullAccessSandbox: sandboxedFullAccess,
          ownPermissions,
          mode,
          strict,
          sandboxPolicySelected: options.sandboxPolicy !== undefined,
        });
        const networkPolicy = sandboxedFullAccess ? "auto-accept-edits" : input.executionPolicy;
        // Claude's own process: its inference and in-process web fetch. It
        // runs at Auto under the same reviewer as its command sandbox.
        const ownNetwork =
          input.strict === false
            ? undefined
            : await runSetupEffect(
                acquireProviderRuntimeNetwork(options.runtimeNetwork, {
                  ...(options.sandboxPolicy === undefined
                    ? {}
                    : { sandboxPolicy: options.sandboxPolicy }),
                  runtime: "claude",
                  root: projectRoot,
                  executionPolicy: networkPolicy,
                  environment: environment.environment,
                  autoReview: input.autoApprove === true,
                  // A selected policy also wraps the process, so its proxy must
                  // use the backend's confined transport instead of host loopback.
                  ...(CONFINED_CLAUDE_EXECUTION_POLICIES.has(input.executionPolicy) ||
                  (options.sandboxPolicy !== undefined && input.strict !== true)
                    ? {}
                    : { listener: "loopback" as const }),
                  sessionId: String(input.sessionId),
                  ...(folderThreadId === undefined ? {} : { threadId: folderThreadId }),
                }).pipe(Effect.provideService(Scope.Scope, scope)),
                signal,
              );
        // The registered servers' wrappers live on this host, so a placed
        // session gets none; it reaches what the server login reaches.
        const servers =
          serverPlacement !== undefined
            ? undefined
            : await runSetupEffect(
                acquireProviderServerAccess(
                  options.sandboxPolicy?.policy.hostServices === "blocked"
                    ? undefined
                    : options.serverAccess,
                  {
                    root: projectRoot,
                    executionPolicy: input.executionPolicy,
                  },
                ).pipe(Effect.provideService(Scope.Scope, scope)),
                signal,
              );
        // The version a placed session is held to is the server's `claude`.
        const runtimeVersion = await runSetupEffect(
          options.process.probeVersion(options.binaryPath, serverPlacement),
          signal,
        );
        // A placed session signs in as the server login, whatever this
        // host's account is, so Claude Code's own status command answers for
        // it there, before anything starts.
        if (serverPlacement !== undefined) {
          const status = await runSetupEffect(
            options.process.probeSubscription(
              options.binaryPath,
              {},
              {
                projectRoot,
                executionPolicy: input.executionPolicy,
                strict: false,
                server: serverPlacement,
              },
            ),
            signal,
          );
          if (status === "unauthenticated") {
            throw failure("unauthenticated", claudeServerSignInRefusal(serverPlacement.serverName));
          }
        } else if (options.authentication === "subscription") {
          // A confined launch reads its sign-in from inside the sandbox, so the
          // check runs there too. An unconfined check said "signed in" while
          // the confined runtime could not reach the Keychain, and the turn
          // then failed after it had started.
          const confined = CONFINED_CLAUDE_EXECUTION_POLICIES.has(input.executionPolicy);
          const status = await runSetupEffect(
            options.process.probeSubscription(
              options.binaryPath,
              environment.environment,
              confined
                ? {
                    projectRoot,
                    executionPolicy: input.executionPolicy,
                    ...(strict ? {} : { strict: false }),
                    ...(ownNetwork === undefined ? {} : { network: ownNetwork }),
                  }
                : undefined,
              // A standalone check's "signed in" is remembered for this
              // account; a Plan check attests its own sandbox every turn.
              confined ? undefined : String(options.instanceId),
            ),
            signal,
          );
          if (status === "unauthenticated") {
            if (!confined) options.runtimeRegistry.clearObservedState(options.instanceId);
            throw failure(
              "unauthenticated",
              confined
                ? "Claude could not read this account's sign-in inside the Plan sandbox. Sign in with the account's command in Settings › Providers & Models, then try again."
                : "Claude authentication is required.",
            );
          }
        }
        // The person's own Claude setup, as the host resolved it for this
        // session; absent on every session before the person turned it on.
        // Native startup hooks and MCP servers run outside Claude's command
        // sandbox. Withhold those features under Strict instead of rejecting
        // its baseline boundary or silently treating them as confined.
        const nativeSetup =
          input.strict === true && input.nativeSetup !== undefined
            ? {
                ...input.nativeSetup,
                hooks: false,
                toolServers: false,
                projectCode: false,
                ...(ownNetwork !== undefined || options.sandboxPolicy?.policy.network === "deny"
                  ? { webTools: false }
                  : {}),
              }
            : input.nativeSetup;
        // The account's own MCP servers a Plan session starts: the person's
        // marks, read at each launch, and no other.
        const planMcpServers = planReadOnlyToolServers({
          executionPolicy: input.executionPolicy,
          setup: nativeSetup,
          marked: options.planMcpServers?.() ?? [],
        });
        // The servers a Plan session of this setup would start, which a
        // session moved to Plan inside its turn still calls.
        const inPlacePlanMcpServers =
          input.executionPolicy === "plan"
            ? planMcpServers
            : planReadOnlyToolServers({
                executionPolicy: "plan",
                setup: nativeSetup,
                marked: options.planMcpServers?.() ?? [],
              });
        const levelExecutionOptions = claudeExecutionOptions(
          input.executionPolicy,
          input.autoApprove,
          mode,
          options.platform ?? process.platform,
          strict,
          nativeSetup,
        );
        // Plan's shell runs unasked only because Octant's sandbox holds it to
        // read-only programs, and no such sandbox runs on a server: a placed
        // Plan session has no shell, and Claude's own plan mode holds it there.
        const policyExecutionOptions: ClaudeExecutionOptions =
          serverPlacement !== undefined && input.executionPolicy === "plan"
            ? {
                ...levelExecutionOptions,
                tools: levelExecutionOptions.tools.filter((tool) => !CLAUDE_SHELL_TOOLS.has(tool)),
              }
            : levelExecutionOptions;
        const baseExecutionOptions: ClaudeExecutionOptions = {
          ...policyExecutionOptions,
          // An explicit list under Strict excludes in-process JavaScript,
          // worktree startup code and future unreviewed native effects outside
          // the command sandbox. Managed tools are appended by the SDK port.
          ...(input.strict === true ? { fullToolSet: false } : {}),
          tools: [
            ...new Set([
              ...policyExecutionOptions.tools,
              ...claudeNativeTools(nativeSetup),
              ...(input.strict === true && input.executionPolicy !== "plan"
                ? [
                    "NotebookEdit",
                    ...CLAUDE_SHELL_TOOLS,
                    ...CLAUDE_TASK_TOOLS,
                    "ToolSearch",
                    ...(input.levelChanges === true ? [CLAUDE_ENTER_PLAN_TOOL] : []),
                    ...(input.singleUse !== true && input.wakeups !== undefined
                      ? [...CLAUDE_WAKEUP_TOOLS]
                      : []),
                  ]
                : []),
            ]),
          ],
        };
        // Read at each launch: one launch per turn means the next turn after
        // the person turns the setting or the thread's choice off launches
        // with every guard again.
        // A placed session is offered no Artifact tool: a publish snapshots
        // the named file on this host, where a server path names nothing.
        const offersArtifacts =
          serverPlacement === undefined &&
          claudeOffersArtifacts({
            authentication: options.authentication,
            artifactDelivery: options.artifactDelivery?.() === true,
            threadChoseArtifacts: input.nativeArtifacts === true,
            hostTrafficDisabled: disablesNonessentialTraffic(
              environment.environment,
              telemetryGuarded,
            ),
            mode,
            executionPolicy: input.executionPolicy,
            strict,
          });
        const offersCodeMode = claudeOffersCodeMode({
          authentication: options.authentication,
          codeMode: options.codeMode?.() === true,
          runtimeVersion,
          mode,
          executionPolicy: input.executionPolicy,
          strict,
          singleUse: input.singleUse === true,
          hostOptedOut: claudeHostOptedOutOfCodeMode(environment.environment),
        });
        // Claude Code 2.1.330–2.1.338 refuses to resume a Code Mode session
        // without CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1. Starting in 2.1.339,
        // resuming with Code Mode off usually moves the session to ordinary
        // tools instead of refusing, so 2.1.339+ is allowed to resume under
        // the narrower posture (with CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=0)
        // and any runtime startup refusal still maps to stale-resume below.
        resumingCodeModeWithoutCodeMode =
          resumeSessionId !== undefined && resumedCodeMode && !offersCodeMode;
        if (
          resumingCodeModeWithoutCodeMode &&
          !isAtLeastRelease(runtimeVersion, CLAUDE_CODE_MODE_ORDINARY_RESUME_RELEASE)
        ) {
          throw failure("stale-resume", CLAUDE_CODE_MODE_STALE_RESUME_MESSAGE);
        }
        // A session whose host answers level changes puts Claude's own
        // `EnterPlanMode` and, from Plan, `ExitPlanMode` to the person as level
        // changes; asking changes nothing in this session. Plan holds
        // `ExitPlanMode` in its read-only list either way.
        const levelChanges =
          input.levelChanges === true && input.singleUse !== true && mode !== THREAD_ROUTE.text;
        const executionOptions: ClaudeExecutionOptions = offersArtifacts
          ? {
              ...baseExecutionOptions,
              tools: [...baseExecutionOptions.tools, CLAUDE_ARTIFACT_TOOL],
            }
          : baseExecutionOptions;
        // Outside Plan the session holds Claude Code's whole built-in set
        // less what Octant withholds, so the gate below sees every tool.
        // A single-use session starts no later turn, so it schedules none.
        const wakeups = input.singleUse === true ? undefined : input.wakeups;
        // The person's blocked tools, refused by Claude Code's own
        // `disallowedTools` and again at the gate below.
        const blockedTools = claudeBlockedToolNames(input.blockedTools);
        const withheldTools = executionOptions.fullToolSet
          ? claudeWithheldTools(
              nativeSetup,
              offersArtifacts,
              wakeups !== undefined,
              levelChanges,
              !ownPermissions,
            )
          : undefined;
        // The switch is read again at every call: a session opened while it
        // was on keeps the tool in its list after the person turns it off.
        const artifactCallRefusal = (toolInput: Readonly<Record<string, unknown>>) =>
          claudeArtifactCallRefusal({
            stillOn: options.artifactDelivery?.() === true,
            input: toolInput,
            projectRoot,
            isProjectConfinedPath: options.isProjectConfinedPath,
            strict,
            readOnly: mode === THREAD_ROUTE.text || input.executionPolicy === "plan",
          });
        // Claude Code has no command sandbox on Windows; an admitted turn
        // there runs on Claude's own permission modes alone.
        // On a server Octant configures no sandbox: its settings name this
        // host's egress proxy and toolchain, and Octant claims none there.
        const configuresSandbox =
          serverPlacement === undefined &&
          octantSandbox &&
          (options.platform ?? process.platform) !== "win32";
        const sandboxNetwork = configuresSandbox
          ? await runSetupEffect(
              acquireProviderRuntimeNetwork(options.runtimeNetwork, {
                ...(options.sandboxPolicy === undefined
                  ? {}
                  : { sandboxPolicy: options.sandboxPolicy }),
                runtime: "claude-sandbox",
                root: projectRoot,
                executionPolicy: networkPolicy,
                autoReview: input.autoApprove === true,
                sessionId: String(input.sessionId),
                ...(folderThreadId === undefined ? {} : { threadId: folderThreadId }),
                // The sandbox points its commands at a bare port on the
                // host's loopback and sends no proxy credentials.
                authentication: "none",
                listener: "loopback",
              }).pipe(Effect.provideService(Scope.Scope, scope)),
              signal,
            )
          : undefined;
        if (sandboxNetwork !== undefined && sandboxNetwork.endpoint.kind !== "loopback") {
          throw failure("incompatible", "Claude's sandbox needs its egress proxy on loopback.");
        }
        const sandbox = configuresSandbox
          ? claudeSandboxSettings(
              input.executionPolicy,
              projectRoot,
              extraFolders,
              sandboxNetwork?.endpoint.kind === "loopback"
                ? sandboxNetwork.endpoint.port
                : undefined,
              sandboxedFullAccess,
              input.strict === true,
              input.strict === true ? options.sandboxPolicy : undefined,
              attachmentsFolder === undefined ? [] : [attachmentsFolder],
            )
          : undefined;
        let callbackState: SessionState | undefined;
        const insideFolder = (root: string, candidate: string): boolean => {
          try {
            return candidate === root || options.isProjectConfinedPath(root, candidate) === true;
          } catch {
            return false;
          }
        };
        // The Project's folders, and each worktree outside them the session
        // was let into.
        const sessionHolds = (state: SessionState, candidate: string): boolean =>
          insideFolder(projectRoot, candidate) ||
          [...state.worktrees].some((worktree) => insideFolder(worktree, candidate));
        // A switch into a worktree outside the Project's folders, once
        // allowed, adds that worktree to what the session holds.
        const holdWorktree = (
          state: SessionState,
          toolName: string,
          toolInput: Readonly<Record<string, unknown>>,
          workingDirectory: string,
        ) => {
          if (toolName !== CLAUDE_ENTER_WORKTREE_TOOL) return;
          const target = claudeWorktreeTarget(
            toolInput,
            workingDirectory,
            serverPlacement !== undefined,
          );
          if (target !== undefined && !sessionHolds(state, target)) state.worktrees.add(target);
        };
        const gateToolUse: ClaudeOpenQueryInput["canUseTool"] = async (request) => {
          const activeState = callbackState;
          const deny = (message: string) =>
            denyClaudeToolRequest(activeState, request.toolUseId, message);
          if (
            activeState === undefined ||
            activeState.terminal ||
            activeState.context === undefined ||
            activeState.context.terminal ||
            activeState.releasing ||
            activeState.released
          ) {
            return deny("Claude tool request did not pass the Octant authority gate.");
          }
          const context = activeState.context;
          if (!admitToolUse(activeState, request.toolUseId)) {
            return deny("Claude tool authority state was exhausted.");
          }
          expireClaudePreToolGrants(activeState, factories.authorityNow());
          if (blockedTools.includes(request.toolName)) return deny(CLAUDE_BLOCKED_TOOL_REFUSAL);
          if (claudeCallsServerOff(input.ownServersOff, request.toolName)) {
            return deny(CLAUDE_SERVER_OFF_REFUSAL);
          }
          // The level this call is judged at: Plan once the thread moved
          // there inside the turn, whatever the session launched at. A call
          // whose grant the hook gave before that is refused here too.
          const executionPolicy = claudeGateLevel(activeState, input.executionPolicy);
          const ownPermissions = ownLaunchPermissions && !activeState.inPlacePlan;
          const inPlaceRefusal = activeState.inPlacePlan
            ? claudeInPlacePlanRefusal(request.toolName, request.input, activeState.planMcpServers)
            : undefined;
          if (inPlaceRefusal !== undefined) return deny(inPlaceRefusal);
          const digest = claudeAuthorityInputDigest(request.input);
          const preGrant = activeState?.preToolRequests.get(request.toolUseId);
          const nativeRuleGrant =
            preGrant === undefined && ownPermissions
              ? activeState?.nativeRuleAskGrants.get(request.toolUseId)
              : undefined;
          const grant = preGrant ?? nativeRuleGrant;
          if (
            digest === undefined ||
            grant?.toolName !== request.toolName ||
            grant.inputDigest !== digest ||
            activeState.settledToolUseIds.has(request.toolUseId)
          ) {
            return deny("Claude tool request did not pass the Octant authority gate.");
          }
          if (preGrant !== undefined) {
            activeState.preToolRequests.delete(request.toolUseId);
            freeAuthoritySlot(activeState);
          } else {
            activeState.nativeRuleAskGrants.delete(request.toolUseId);
          }
          if (request.toolName === CLAUDE_ARTIFACT_TOOL) {
            const refusal = artifactCallRefusal(request.input);
            if (refusal !== undefined) return deny(refusal);
          }
          // What an allowed call lets the session into: the worktree it
          // switches to, which is what that call does, and the outside
          // working directory it was asked from, only when the person kept
          // the answer. An automatic reviewer's allow of one command from
          // that directory used to add the whole directory, so no later call
          // from it reached the outside-path ask again, though nobody had
          // reviewed those calls.
          const holdAllowed = (keptByPerson: boolean) => {
            holdWorktree(activeState, request.toolName, request.input, grant.workingDirectory);
            if (keptByPerson && grant.outsideWorkingDirectory === true) {
              activeState.worktrees.add(grant.workingDirectory);
            }
          };
          // Outside Strict this runs only for a call Claude Code's own engine
          // asked about (or one Octant keeps asking), so Octant waives
          // nothing here: the ask reaches the person, or Reviewed's reviewer.
          // In particular, when a native `permissions.ask` rule (such as
          // `ask: ["REPL"]`) invokes `canUseTool` even after `PreToolUse`
          // returned allow (`nativeRuleGrant !== undefined`), keep the ask
          // instead of silently waiving it at Full access.
          if (
            (nativeRuleGrant === undefined &&
              executionPolicy === "full-access" &&
              grant.unsandboxed !== true &&
              request.toolName !== "AskUserQuestion" &&
              !CLAUDE_LEVEL_CHANGE_TOOLS.has(request.toolName)) ||
            (!ownPermissions &&
              grant.outsideWorkingDirectory !== true &&
              // Accept edits covers exactly the file writes the gate above
              // already proved to be inside the Project. Shell, network, and
              // every other tool still ask, and so does a read or an edit
              // outside the Project's folders.
              ((grant.outsideProject !== true &&
                executionPolicy === "auto-accept-edits" &&
                CLAUDE_EDIT_TOOLS.has(request.toolName)) ||
                (grant.outsideProject !== true && CLAUDE_READ_TOOLS.has(request.toolName)) ||
                CLAUDE_SESSION_TOOLS.has(request.toolName) ||
                isPlanShellCommand(executionPolicy, request.toolName, executionOptions.tools)))
          ) {
            holdAllowed(false);
            activeState.settledToolUseIds.add(request.toolUseId);
            return { behavior: "allow" };
          }
          // One question set is put to the person at a time; another waits
          // its turn, as a subagent's does while its parent's is open.
          while (request.toolName === "AskUserQuestion" && activeState.pendingQuestions.size > 0) {
            await waitForAuthoritySlot(activeState, request.signal);
            if (request.signal.aborted || !gateStillOpen(activeState)) {
              return deny("Claude user question was cancelled.");
            }
          }
          if (request.toolName === "AskUserQuestion" && Object.hasOwn(request.input, "answers")) {
            return deny("Claude user question input was invalid.");
          }
          const providerPrompts =
            request.toolName === "AskUserQuestion"
              ? validatedClaudeQuestionPrompts(request.input)
              : undefined;
          if (request.toolName === "AskUserQuestion" && providerPrompts === undefined) {
            return deny("Claude user question input was invalid.");
          }
          const reusableApprovalKey = approvalReuseKey(request.toolName, digest);
          const reusesEarlierAnswer = () =>
            request.toolName !== "AskUserQuestion" &&
            grant.unsandboxed !== true &&
            grant.outsideWorkingDirectory !== true &&
            activeState.approvalReuse.has(reusableApprovalKey);
          const allowUnderEarlierAnswer = (): ClaudeToolDecision => {
            holdAllowed(false);
            activeState.settledToolUseIds.add(request.toolUseId);
            return { behavior: "allow" };
          };
          if (reusesEarlierAnswer()) return allowUnderEarlierAnswer();
          while (
            request.toolName !== "AskUserQuestion" &&
            activeState.pendingApprovals.size >= MAX_PENDING_APPROVALS
          ) {
            await waitForAuthoritySlot(activeState, request.signal);
            if (request.signal.aborted || !gateStillOpen(activeState)) {
              return deny("Claude tool request was cancelled.");
            }
          }
          // The approval this call waited behind may have been answered for
          // the whole session meanwhile: asking again would put the same call
          // to the person twice.
          if (reusesEarlierAnswer()) return allowUnderEarlierAnswer();
          const mapped = mapClaudeToolRequest(context, request);
          if (mapped.kind === "question") {
            if (providerPrompts === undefined) {
              return deny("Claude user question input was invalid.");
            }
            const pending: ClaudePendingQuestionState = {
              ...mapped.request,
              answer: deferred<Record<string, string> | undefined>(),
              providerPrompts,
            };
            activeState.pendingQuestions.set(pending.requestId, pending);
            for (const event of pending.events) publish(event);
            activeState.outputAccepted = true;
            const answers = await waitForClaudeAuthorityValue({
              promise: pending.answer.promise,
              signal: request.signal,
              cancelledValue: undefined,
              cancel: () => {
                if (activeState.pendingQuestions.get(pending.requestId) === pending) {
                  activeState.pendingQuestions.delete(pending.requestId);
                  freeAuthoritySlot(activeState);
                }
                activeState.settledToolUseIds.add(pending.providerToolUseId);
              },
            });
            if (answers === undefined) {
              return { behavior: "deny", message: "Claude user question was cancelled." };
            }
            return {
              behavior: "allow",
              updatedInput: { ...request.input, answers },
            };
          }
          if (mapped.kind !== "approval") {
            for (const [requestId, pending] of activeState.pendingApprovals) {
              if (pending.providerToolUseId !== request.toolUseId) continue;
              activeState.pendingApprovals.delete(requestId);
              freeAuthoritySlot(activeState);
              activeState.settledToolUseIds.add(pending.providerToolUseId);
              pending.decision.resolve({
                behavior: "deny",
                message: "Claude approval correlation changed.",
              });
            }
            return deny("Claude tool request was denied by Octant.");
          }
          const reuseKey = approvalReuseKey(mapped.request.toolName, mapped.request.inputDigest);
          const existingApproval = activeState.pendingApprovals.get(mapped.request.requestId);
          if (existingApproval !== undefined) {
            activeState.pendingApprovals.delete(mapped.request.requestId);
            freeAuthoritySlot(activeState);
            existingApproval.decision.resolve({
              behavior: "deny",
              message: "Claude approval correlation was duplicated.",
            });
            return deny("Claude approval request was duplicated.");
          }
          const fromOutside =
            grant.outsideWorkingDirectory === true
              ? // No path reaches a Work window, so there the folder goes by its name.
                `Claude is working in ${mode === THREAD_ROUTE.folder ? basename(grant.workingDirectory) : grant.workingDirectory}, outside the Project's folders. Allowing once covers this call only.`
              : undefined;
          const asked: ClaudePendingApprovalState = {
            ...mapped.request,
            ...(fromOutside !== undefined && mapped.request.event.kind === "approval-request"
              ? {
                  event: {
                    ...mapped.request.event,
                    description: `${fromOutside} ${mapped.request.event.description}`,
                    sessionDescription: `${fromOutside} Allowing for the session, where the card offers it, lets Claude keep working there. ${mapped.request.event.description}`,
                  },
                }
              : {}),
            ...(grant.unsandboxed === true
              ? {
                  unsandboxed: true as const,
                  ...(input.strict === true && mapped.request.event.kind === "approval-request"
                    ? {
                        event: {
                          ...mapped.request.event,
                          requiresUser: true,
                          description: `This command leaves Strict's command sandbox and can access personal files and host services. Approval applies to this command only. ${mapped.request.event.description}`,
                        },
                      }
                    : {}),
                }
              : {}),
            // Outside Strict, in Work and Code outside Plan, a kept approval
            // goes back as Claude's own session rule, so it stops asking for
            // that kind of call as it does on its own: a bare allow made it
            // ask again for every new command. The asks Octant keeps per call
            // carry none.
            ...(!strict &&
            (mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout) &&
            executionPolicy !== "plan" &&
            request.sessionPermissions !== undefined &&
            grant.unsandboxed !== true &&
            grant.outsideProject !== true &&
            grant.outsideWorkingDirectory !== true &&
            request.toolName !== CLAUDE_ARTIFACT_TOOL &&
            request.toolName !== CLAUDE_ENTER_WORKTREE_TOOL &&
            !CLAUDE_WAKEUP_TOOLS.has(request.toolName)
              ? { sessionPermissions: request.sessionPermissions }
              : {}),
            decision: deferred<ClaudeToolDecision>(),
            reuseKey,
            call: providerApprovalCall({
              tool: mapped.request.toolName,
              arguments: request.input,
              workingDirectory: grant.workingDirectory,
            }),
          };
          // A kept allow changes a later ask only where the session reuses it
          // for the same call (never a publish or a command that leaves the
          // sandbox), hands back Claude Code's own session rules, or holds the
          // outside folder it was asked from; only there does the card offer
          // Allow for this session. A level change is answered for the turn.
          const keepable =
            asked.event.kind === "approval-request" &&
            asked.event.levelChange === undefined &&
            ((asked.toolName !== CLAUDE_ARTIFACT_TOOL && asked.unsandboxed !== true) ||
              asked.sessionPermissions !== undefined ||
              grant.outsideWorkingDirectory === true);
          const pending: ClaudePendingApprovalState =
            keepable && asked.event.kind === "approval-request"
              ? { ...asked, event: { ...asked.event, sessionAnswer: "offered" } }
              : asked;
          activeState.pendingApprovals.set(pending.requestId, pending);
          publish(pending.event);
          activeState.outputAccepted = true;
          const decision = await waitForClaudeAuthorityValue({
            promise: pending.decision.promise,
            signal: request.signal,
            cancelledValue: {
              behavior: "deny",
              message: "Claude tool request was cancelled.",
            },
            cancel: () => {
              if (activeState.pendingApprovals.get(pending.requestId) === pending) {
                activeState.pendingApprovals.delete(pending.requestId);
                freeAuthoritySlot(activeState);
              }
              activeState.settledToolUseIds.add(pending.providerToolUseId);
            },
          });
          // The snapshot is read the moment the person approves, just before
          // the runtime reads the same file to publish it, so the thread
          // shows what they approved sending. The answer can come long after
          // the gate read the setting and the path, so both are read again
          // first: a setting turned off, or a folder swapped for a link out of
          // the Project, while the person decided refuses the publish.
          if (
            decision.behavior === "allow" &&
            request.toolName === CLAUDE_ARTIFACT_TOOL &&
            typeof request.input.file_path === "string"
          ) {
            const refusal = artifactCallRefusal(request.input);
            if (refusal !== undefined) return { behavior: "deny", message: refusal };
            const snapshot = await readClaudePublishedSnapshot(request.input.file_path);
            if (snapshot !== undefined) {
              activeState.publishedSnapshots.set(request.toolUseId, snapshot);
            }
          }
          if (decision.behavior === "allow") holdAllowed(pending.keptByPerson === true);
          return decision;
        };
        // The session's working directory is normally the Project root, a
        // folder of the Project's a `cd` moved the session into, or a
        // worktree it holds. Outside Strict, in Work and Code, Claude may
        // work elsewhere as it does on its own (maintainer decision,
        // 2026-11-25): refusing here left every call after a `cd` out of
        // the Project refused for the rest of the session. Full access
        // allows it as it allows any path; below it the first call asks and
        // an allow the person keeps adds the directory to what the session
        // holds; one that covers a single call leaves the next asking. Plan,
        // Strict, Chat and a Full access thread that keeps its sandbox
        // still refuse.
        const refusesWorkingDirectory = (activeState: SessionState, folder: string): boolean =>
          !sessionHolds(activeState, folder) &&
          (strict ||
            sandboxedFullAccess ||
            (mode !== THREAD_ROUTE.folder && mode !== THREAD_ROUTE.checkout) ||
            claudeGateLevel(activeState, input.executionPolicy) === "plan");
        const gatePreToolUse: ClaudeOpenQueryInput["preToolUse"] = async (request) => {
          const activeState = callbackState;
          const deny = (message: string) =>
            denyClaudeToolRequest(activeState, request.toolUseId, message);
          if (
            activeState === undefined ||
            activeState.terminal ||
            activeState.context === undefined ||
            activeState.context.terminal ||
            activeState.releasing ||
            activeState.released ||
            request.sessionId !== activeState.claudeSessionId
          ) {
            return deny("Claude tool request is outside the Project.");
          }
          const outsideWorkingDirectory = !sessionHolds(activeState, request.projectRoot);
          if (refusesWorkingDirectory(activeState, request.projectRoot)) {
            return deny("Claude tool request is outside the Project.");
          }
          if (!admitToolUse(activeState, request.toolUseId)) {
            return deny("Claude tool authority state was exhausted.");
          }
          expireClaudePreToolGrants(activeState, factories.authorityNow());
          if (blockedTools.includes(request.toolName)) return deny(CLAUDE_BLOCKED_TOOL_REFUSAL);
          if (claudeCallsServerOff(input.ownServersOff, request.toolName)) {
            return deny(CLAUDE_SERVER_OFF_REFUSAL);
          }
          // Plan once the thread moved there inside the turn, whatever the
          // session launched at.
          const executionPolicy = claudeGateLevel(activeState, input.executionPolicy);
          const ownPermissions = ownLaunchPermissions && !activeState.inPlacePlan;
          // In Plan only the account's servers the person marked start. A call
          // to any other is refused with what to do about it.
          const planServer = claudeAccountMcpServer(request.toolName);
          if (
            executionPolicy === "plan" &&
            planServer !== undefined &&
            !activeState.planMcpServers.includes(planServer)
          ) {
            return deny(CLAUDE_PLAN_MCP_SERVER_REFUSAL);
          }
          if (
            !claudeOffersTool(
              {
                tools: executionOptions.tools,
                ...(withheldTools === undefined ? {} : { withheldTools }),
                ...(nativeSetup === undefined ? {} : { nativeSetup }),
                planMcpServers,
              },
              request.toolName,
            ) ||
            activeState.settledToolUseIds.has(request.toolUseId)
          ) {
            return deny("Claude tool request is outside the Project.");
          }
          const requestInput =
            typeof request.input === "object" &&
            request.input !== null &&
            !Array.isArray(request.input)
              ? (request.input as Readonly<Record<string, unknown>>)
              : undefined;
          if (requestInput === undefined) {
            return deny("Claude tool request has invalid input.");
          }
          if (request.toolName === CLAUDE_ARTIFACT_TOOL) {
            activeState.artifactCalls.set(request.toolUseId, claudeArtifactCall(requestInput));
          }
          if (activeState.inPlacePlan) {
            const refusal = claudeInPlacePlanRefusal(
              request.toolName,
              requestInput,
              activeState.planMcpServers,
            );
            if (refusal !== undefined) return deny(refusal);
          }
          // Without its text there is no plan to put to the person. Asked for
          // it once a turn, so a runtime that never gives it still ends.
          if (
            request.toolName === CLAUDE_PLAN_EXIT_TOOL &&
            executionPolicy === "plan" &&
            activeState.planAskedFor !== activeState.context &&
            (await claudePlanWritten(activeState.context, request, requestInput)) === undefined
          ) {
            activeState.planAskedFor = activeState.context;
            return deny(CLAUDE_PLAN_MISSING_MESSAGE);
          }
          // The plan already reached the thread as the reply's text from the
          // call's transcript block. Granting the call would let Claude Code
          // leave plan mode for one that edits, so it is always refused; where
          // the host answers level changes, the person is asked first whether
          // to leave Plan, and the call is refused with their answer below.
          if (request.toolName === CLAUDE_PLAN_EXIT_TOOL && !levelChanges) {
            return deny(
              executionPolicy === "plan"
                ? CLAUDE_PLAN_CAPTURED_MESSAGE
                : CLAUDE_LEVEL_CHANGE_REFUSAL,
            );
          }
          // Outside Strict the full preset holds the mode switches and the
          // wake-up tools in every session, so the server's rules answer them
          // here instead of a withheld list: the thread's level is the
          // person's, leaving Plan is asked only from Plan, and a wake-up
          // never runs in the runtime.
          if (
            CLAUDE_LEVEL_CHANGE_TOOLS.has(request.toolName) &&
            (!levelChanges ||
              (request.toolName === CLAUDE_EXIT_PLAN_TOOL && executionPolicy !== "plan"))
          ) {
            return deny(CLAUDE_LEVEL_CHANGE_REFUSAL);
          }
          if (CLAUDE_WAKEUP_TOOLS.has(request.toolName) && wakeups === undefined) {
            return deny(CLAUDE_WAKEUP_UNAVAILABLE);
          }
          // Checked here, before any posture: Full access answers "allow" in
          // this hook and Claude Code then never calls `canUseTool`.
          if (request.toolName === CLAUDE_ARTIFACT_TOOL) {
            const refusal = artifactCallRefusal(requestInput);
            if (refusal !== undefined) return deny(refusal);
          }
          if (request.toolName === "AskUserQuestion" && Object.hasOwn(requestInput, "answers")) {
            return deny("Claude user question input was invalid.");
          }
          if (
            request.toolName === "AskUserQuestion" &&
            validatedClaudeQuestionPrompts(requestInput) === undefined
          ) {
            return deny("Claude user question input was invalid.");
          }
          const digest = claudeAuthorityInputDigest(requestInput);
          if (digest === undefined) {
            return deny("Claude tool request has invalid input.");
          }
          // The secret guard answers before every posture below Full access,
          // and says which rule refused and which channel to use. The
          // runtime's own account state is its own to read.
          const guarded =
            sandboxedFullAccess ||
            input.strict === true ||
            claudeSecretGuardApplies(executionPolicy);
          // On a server the list is matched by name: this host cannot
          // canonicalize or walk a server path, and must not read what it
          // keeps at the same path. A placed session is never Strict, so the
          // list outside Strict applies.
          const secretRefusal = !guarded
            ? undefined
            : serverPlacement !== undefined
              ? claudeServerFileToolSecretRefusal(
                  request.toolName,
                  requestInput,
                  request.projectRoot,
                  true,
                  (path) => sessionHolds(activeState, path),
                )
              : claudeFileToolSecretRefusal(
                  request.toolName,
                  requestInput,
                  ownClaudeAccountPaths,
                  request.projectRoot,
                  claudeSearchesRunUnguarded(executionPolicy),
                  undefined,
                  sandboxedFullAccess || strict,
                );
          if (secretRefusal !== undefined) return deny(secretRefusal);
          // Answered before any posture, Full access's unasked allow included.
          const memoryTarget = claudeConfinedTarget(
            request.toolName,
            requestInput,
            projectRoot,
            request.projectRoot,
          );
          // The memory folders are read from this host's account directory,
          // which names nothing on a server. A placed session never runs in
          // Chat, and its Plan holds no file tool that writes (Plan's own
          // list, and `claudeInPlacePlanRefusal` once moved to Plan), so
          // nothing it could write there is left for this check.
          const memoryRefusal =
            serverPlacement === undefined && typeof memoryTarget === "string"
              ? claudeMemoryWriteRefusal({
                  mode,
                  executionPolicy,
                  toolName: request.toolName,
                  target: memoryTarget,
                  workingDirectory: request.projectRoot,
                  configurationDirectory: claudeConfigurationDirectory(environment.environment),
                })
              : undefined;
          if (memoryRefusal !== undefined) return deny(memoryRefusal);
          // The thread's attached files are the person's, kept by Octant: a
          // file tool reads them at every level and writes them at none.
          const inAttachments =
            attachmentsFolder !== undefined &&
            typeof memoryTarget === "string" &&
            insideFolder(attachmentsFolder, memoryTarget);
          if (inAttachments && !CLAUDE_READ_TOOLS.has(request.toolName)) {
            return deny(CLAUDE_ATTACHMENTS_READ_ONLY);
          }
          // Full access with its sandbox keeps the Project's folders, where
          // the sandbox holds every command, so a worktree outside them is
          // refused there rather than held.
          if (sandboxedFullAccess && request.toolName === CLAUDE_ENTER_WORKTREE_TOOL) {
            const target = claudeWorktreeTarget(
              requestInput,
              request.projectRoot,
              serverPlacement !== undefined,
            );
            if (target === undefined || !sessionHolds(activeState, target)) {
              return deny("Claude tool request is outside the Project.");
            }
          }
          // A native command escape always asks under Strict, including Full
          // access. Each answer covers one command. Legacy Full-access-only
          // protection keeps its former no-escape behavior; Plan never escapes.
          const escapesSandbox =
            CLAUDE_SHELL_TOOLS.has(request.toolName) &&
            requestInput.dangerouslyDisableSandbox === true;
          if (escapesSandbox && executionPolicy === "plan") {
            return deny("Plan runs every command inside its sandbox.");
          }
          const asksUnsandboxed =
            escapesSandbox && (input.strict === true || executionPolicy !== "full-access");
          // Claude Code takes a hook "allow" as the final word and runs the
          // tool without calling `canUseTool`. Observed 2026-09-06: an
          // approval-gated thread answered "allow" here for a Project-confined
          // Edit, the file changed 1.2 s later, and no approval was ever
          // raised. So the hook may only allow what `canUseTool` would let
          // through unasked; every call that needs an approval or a question
          // is answered "ask", which routes it to `canUseTool` with the grant
          // recorded here, or left to Claude Code's own permission rules (see
          // `claudeOwnRulesDecide`), which reach `canUseTool` the same way
          // when they ask. An allowed call holds no grant: nothing will come
          // to consume it, and sixteen unconsumed grants used to end the turn.
          const settledUnasked = (): ClaudePreToolDecision => {
            holdWorktree(activeState, request.toolName, requestInput, request.projectRoot);
            if (ownPermissions) {
              // Outside Strict with the person's Claude settings loaded,
              // `permissions.ask` rules (such as `ask: ["REPL"]` or
              // `ask: ["Bash(git push *)"]`) can still invoke `canUseTool` even
              // after a PreToolUse allow. Hold a bounded, oldest-evicting
              // one-shot grant so that ask opens one Octant approval instead of
              // being denied as ungated.
              const grantLimit = Math.min(
                MAX_NATIVE_RULE_ASK_GRANTS,
                Math.max(1, Math.floor(factories.maxTrackedToolUses / 2)),
              );
              while (
                !activeState.nativeRuleAskGrants.has(request.toolUseId) &&
                activeState.nativeRuleAskGrants.size >= grantLimit
              ) {
                const oldest = activeState.nativeRuleAskGrants.keys().next();
                if (oldest.done) break;
                activeState.nativeRuleAskGrants.delete(oldest.value);
                activeState.settledToolUseIds.add(oldest.value);
              }
              activeState.nativeRuleAskGrants.set(request.toolUseId, {
                workingDirectory: request.projectRoot,
                toolName: request.toolName,
                inputDigest: digest,
                expiresAt: factories.authorityNow() + PRE_TOOL_GRANT_TTL_MS,
              });
            } else {
              activeState.settledToolUseIds.add(request.toolUseId);
            }
            return { behavior: "allow" };
          };
          const askThroughGrant = async (
            outsideProject = false,
            fromOutsideWorkingDirectory = false,
          ): Promise<ClaudePreToolDecision> => {
            // Past the grant cap a call waits for a slot: a grant frees when
            // its call reaches `canUseTool`, its result arrives, or it expires.
            while (
              !activeState.preToolRequests.has(request.toolUseId) &&
              activeState.preToolRequests.size >= MAX_PRE_TOOL_GRANTS
            ) {
              const oldest = Math.min(
                ...[...activeState.preToolRequests.values()].map((grant) => grant.expiresAt),
              );
              await waitForAuthoritySlot(
                activeState,
                request.signal,
                oldest - factories.authorityNow(),
              );
              if (request.signal.aborted || !gateStillOpen(activeState)) {
                return deny("Claude tool request was cancelled.");
              }
              expireClaudePreToolGrants(activeState, factories.authorityNow());
            }
            activeState.preToolRequests.set(request.toolUseId, {
              workingDirectory: request.projectRoot,
              toolName: request.toolName,
              inputDigest: digest,
              expiresAt: factories.authorityNow() + PRE_TOOL_GRANT_TTL_MS,
              ...(outsideProject ? { outsideProject: true as const } : {}),
              ...(asksUnsandboxed ? { unsandboxed: true as const } : {}),
              ...(fromOutsideWorkingDirectory ? { outsideWorkingDirectory: true as const } : {}),
            });
            // Octant keeps its own ask, whatever the person's rules allow, for
            // a command leaving the sandbox (it runs with the person's whole
            // access to their files and credentials), a path outside the
            // folders the session holds (asked as Claude Code asks on its own,
            // and Reviewed's reviewer decides it), and a switch into a
            // worktree outside them, which the session holds only once
            // `canUseTool` sees the switch allowed: a rule answering it inside
            // the runtime would leave every later call there refused.
            const worktreeTarget =
              request.toolName === CLAUDE_ENTER_WORKTREE_TOOL
                ? claudeWorktreeTarget(
                    requestInput,
                    request.projectRoot,
                    serverPlacement !== undefined,
                  )
                : undefined;
            const entersUnheldWorktree =
              worktreeTarget !== undefined && !sessionHolds(activeState, worktreeTarget);
            return claudeOwnRulesDecide(executionPolicy, request.toolName, !ownPermissions) &&
              !asksUnsandboxed &&
              !outsideProject &&
              !entersUnheldWorktree
              ? { behavior: "own-rules" }
              : { behavior: "ask" };
          };
          // A publish asks under every posture below Full access, which asks
          // nobody; the path checks above still refuse a file outside the Project.
          // A level change is the person's at every level, Full access and
          // Plan included; the call reaches `canUseTool` and is put to them.
          if (CLAUDE_LEVEL_CHANGE_TOOLS.has(request.toolName) || asksUnsandboxed)
            return askThroughGrant();
          // Below Full access a call from a working directory the session does
          // not hold goes through the outside-path ask, whatever the tool; a
          // question to the person changes nothing and is put as it is.
          if (
            outsideWorkingDirectory &&
            executionPolicy !== "full-access" &&
            request.toolName !== "AskUserQuestion"
          ) {
            return askThroughGrant(true, true);
          }
          const decide = (): ClaudePreToolDecision | Promise<ClaudePreToolDecision> => {
            if (executionPolicy === "full-access" && request.toolName !== "AskUserQuestion") {
              return settledUnasked();
            }
            // Outside Strict Claude's own engine and the person's rules decide
            // every call Octant does not keep (`askThroughGrant` answers
            // "own-rules"), reads and edits included, so a person's `deny`
            // rule still refuses an in-Project read.
            if (ownPermissions) return askThroughGrant();
            return (executionPolicy === "auto-accept-edits" &&
              CLAUDE_EDIT_TOOLS.has(request.toolName)) ||
              (request.toolName !== "AskUserQuestion" && CLAUDE_READ_TOOLS.has(request.toolName)) ||
              CLAUDE_SESSION_TOOLS.has(request.toolName) ||
              isPlanShellCommand(executionPolicy, request.toolName, executionOptions.tools)
              ? settledUnasked()
              : askThroughGrant();
          };
          // A marked server's call in Plan is put to the person, whatever
          // their own rules allow: Plan runs nothing that writes unasked.
          if (executionPolicy === "plan" && planServer !== undefined) {
            return askThroughGrant();
          }
          // The person's own Claude tools name no file to confine: a subagent
          // start and a skill read act inside the session, and a web read or
          // an MCP server call asks below Full access.
          const nativeAnswer = claudeNativeToolAnswer(request.toolName, nativeSetup);
          if (nativeAnswer !== undefined) {
            if (executionPolicy === "full-access") return settledUnasked();
            if (ownPermissions) return askThroughGrant();
            return nativeAnswer === "unasked" ? settledUnasked() : askThroughGrant();
          }
          if (executionPolicy === "full-access" || ownPermissions) {
            // Nothing may ask here (Full access, or Claude's own rules allow
            // the publish), so nothing would read the snapshot at approval:
            // the host keeps what was sent from this hook instead. An approval
            // reads it again when the person allows the publish.
            if (
              request.toolName === CLAUDE_ARTIFACT_TOOL &&
              typeof requestInput.file_path === "string"
            ) {
              const snapshot = await readClaudePublishedSnapshot(requestInput.file_path);
              if (snapshot !== undefined) {
                activeState.publishedSnapshots.set(request.toolUseId, snapshot);
              }
            }
            if (executionPolicy === "full-access" && !sandboxedFullAccess) return decide();
          }
          // A shell call carries no cwd of its own: Claude Code runs it in the
          // session's working directory, which is the Project root, and the
          // sandbox confines it there. Requiring a cwd field denied every
          // shell call before it could be asked about (observed 2026-09-06:
          // "git status" refused four times, then the turn failed).
          const candidate = claudeConfinedTarget(
            request.toolName,
            requestInput,
            projectRoot,
            request.projectRoot,
          );
          if (typeof candidate !== "string") {
            return deny("Claude tool request has no authoritative confined path.");
          }
          // A confined subscription launch may read the login keychain file so
          // the runtime can sign in. That grant is not the model's: a Project
          // that contains the folder (a home directory opened as a Project)
          // would otherwise let a file tool name it. That folder is this
          // host's, so a server path is not resolved against it.
          if (
            serverPlacement === undefined &&
            CLAUDE_READ_TOOLS.has(request.toolName) &&
            claudeToolPathIsInKeychainFolder(candidate)
          ) {
            return deny("Claude tool request is outside the Project.");
          }
          // A read of the thread's attached files runs unasked at every
          // level, Plan included: the person attached them for this thread.
          if (inAttachments && candidate === memoryTarget) return settledUnasked();
          const configuredFolders =
            input.strict === true ? options.sandboxPolicy?.policy.filesystem : undefined;
          if (
            configuredFolders !== undefined &&
            CLAUDE_EDIT_TOOLS.has(request.toolName) &&
            configuredFolders.readOnlyRoots.some((root) => insideFolder(root, candidate))
          )
            return deny("Strict refuses writes to this read-only folder.");
          const configuredHolds =
            configuredFolders !== undefined &&
            [
              ...configuredFolders.readWriteRoots,
              ...(CLAUDE_READ_TOOLS.has(request.toolName) ? configuredFolders.readOnlyRoots : []),
            ].some((root) => insideFolder(root, candidate));
          if (!sessionHolds(activeState, candidate) && !configuredHolds) {
            // A file tool naming a folder outside the Project's folders asks
            // below Full access, as Claude Code does on its own (maintainer
            // decision, 2026-11-14); the secret guard above has already
            // refused a protected path. Plan cannot approve anything, a shell
            // command's folder is held by the command sandbox, a publish stays
            // held to the Project, and a sandboxed Full access keeps the
            // Project's folders, so each of those is still refused.
            // Outside Strict a publish naming a local file follows the
            // thread's file rules, as a `Write` does, so it asks too.
            if (
              executionPolicy === "plan" ||
              input.strict === true ||
              sandboxedFullAccess ||
              CLAUDE_SHELL_TOOLS.has(request.toolName) ||
              (request.toolName === CLAUDE_ARTIFACT_TOOL && !ownPermissions)
            ) {
              return deny("Claude tool request is outside the Project.");
            }
            return askThroughGrant(true);
          }
          return decide();
        };
        // A wake-up call passes the gate like any other tool, asking below
        // Full access, and then Octant answers it from the thread's schedule
        // in place of the runtime. Reading or removing one of the thread's
        // own wake-ups answers without asking.
        const answerWakeupCall = async (
          toolUseId: string,
          toolName: string,
          toolInput: Readonly<Record<string, unknown>>,
          schedule: ProviderWakeupSchedule,
        ) => {
          const activeState = callbackState;
          const answer = await answerClaudeWakeupCall(schedule, toolName, toolInput);
          const call = activeState?.context?.toolStates.get(toolUseId);
          if (answer.answered && call !== undefined) call.answeredByOctant = true;
          return denyClaudeToolRequest(activeState, toolUseId, answer.message);
        };
        // A turn the runtime started by itself runs at the level the host
        // admits it at, so none of its calls is answered, Full access's
        // unasked allow included, until the host has opened a turn for it at
        // the thread's current level and attached. A session the host stops
        // first refuses the call.
        // Undefined when nothing holds the call, so an ordinary call reaches
        // its gate in the same tick as before.
        const heldForRuntimeTurn = (signal: AbortSignal): Promise<boolean> | undefined => {
          const activeState = callbackState;
          const runtimeTurn = activeState?.runtimeTurn;
          if (activeState === undefined || runtimeTurn === undefined || runtimeTurn.attached) {
            return undefined;
          }
          const aborted = new Promise<false>((resolve) => {
            if (signal.aborted) resolve(false);
            else signal.addEventListener("abort", () => resolve(false), { once: true });
          });
          return Promise.race([runtimeTurn.opened.promise, aborted]).then(
            (opened) => !opened || signal.aborted || !gateStillOpen(activeState),
          );
        };
        const canUseTool: ClaudeOpenQueryInput["canUseTool"] = async (request) => {
          const held = heldForRuntimeTurn(request.signal);
          if (held !== undefined && (await held)) {
            return denyClaudeToolRequest(
              callbackState,
              request.toolUseId,
              "Claude's own turn ended before Octant opened it.",
            );
          }
          const decision = await gateToolUse(request);
          if (
            decision.behavior !== "allow" ||
            wakeups === undefined ||
            !CLAUDE_WAKEUP_TOOLS.has(request.toolName)
          ) {
            return decision;
          }
          return answerWakeupCall(request.toolUseId, request.toolName, request.input, wakeups);
        };
        const preToolUse: ClaudeOpenQueryInput["preToolUse"] = async (request) => {
          const held = heldForRuntimeTurn(request.signal);
          if (held !== undefined && (await held)) {
            return denyClaudeToolRequest(
              callbackState,
              request.toolUseId,
              "Claude's own turn ended before Octant opened it.",
            );
          }
          const decision = await gatePreToolUse(request);
          if (
            decision.behavior === "deny" ||
            wakeups === undefined ||
            !CLAUDE_WAKEUP_TOOLS.has(request.toolName) ||
            typeof request.input !== "object" ||
            request.input === null ||
            Array.isArray(request.input)
          ) {
            return decision;
          }
          const toolInput = request.input as Readonly<Record<string, unknown>>;
          if (
            decision.behavior === "ask" &&
            !isUnaskedClaudeWakeupCall(request.toolName, toolInput)
          ) {
            return decision;
          }
          return answerWakeupCall(request.toolUseId, request.toolName, toolInput, wakeups);
        };
        // A placed session's commits take the server's own Git identity.
        const gitIdentity =
          serverPlacement !== undefined ||
          sandbox === undefined ||
          options.gitIdentity === undefined
            ? {}
            : await options.gitIdentity(projectRoot).catch((): ClaudeGitIdentity => ({}));
        const launchEnvironment = {
          ...environment.environment,
          ...claudeGitIdentityEnvironment(gitIdentity),
        };
        const artifactEnvironment = offersArtifacts
          ? claudeArtifactLaunchEnvironment(launchEnvironment, telemetryGuarded)
          : launchEnvironment;
        // Read at each launch, like the artifact switch: the next turn after
        // the person turns the account's memory off launches guarded again.
        // Claude loads its memory when the session starts, and only its own
        // file tools write it: Plan holds none and its sandbox binds the
        // account folder read-only, and Chat's gate refuses a write into the
        // memory folder (`claudeMemoryWriteRefusal`).
        const keepsOwnMemory = providerOwnMemoryLaunches({
          accountAllows: options.ownMemory?.() === true,
          mode,
          executionPolicy: input.executionPolicy,
          memoryWrites: "session-tools",
        });
        // The runtime initializes with the first turn, so a new session's id
        // is assigned here and the initialized message is later held to it.
        const assignedSessionId = resumeSessionId === undefined ? randomUUID() : undefined;
        // The task tools keep their list outside the session's transcript, so
        // a resumed session's panel starts from the list Claude stored.
        // A placed session's list is stored on the server, so its panel starts
        // empty and follows the task tools' results from there.
        const taskList = new ClaudeTaskList();
        const storedTaskList =
          serverPlacement === undefined
            ? await readClaudeStoredTaskList(
                claudeConfigurationDirectory(environment.environment),
                resumeSessionId ?? assignedSessionId ?? "",
              )
            : undefined;
        throwIfSetupCancelled(signal);
        if (storedTaskList?.status === "read") {
          taskList.seed(storedTaskList.tasks);
        } else if (storedTaskList !== undefined) {
          console.warn(
            `[provider] Claude's stored task list was refused: ${storedTaskList.reason}`,
          );
        }
        // Claude Code on a server reads the instruction files its setting
        // sources name there itself; this host's files are not the server's.
        // A source left off (a Project whose code is not trusted, or the
        // account's) still has its instruction files read there as text.
        const serverSources =
          serverPlacement === undefined || input.singleUse === true
            ? undefined
            : claudeNativeQueryOptions(nativeSetup).settingSources;
        const serverInstructionText =
          serverPlacement === undefined || serverSources === undefined
            ? undefined
            : await readClaudeInstructionsOnServer(serverPlacement, {
                project: mode !== THREAD_ROUTE.text && !serverSources.includes("project"),
                account: !serverSources.includes("user"),
              });
        const instructions =
          serverPlacement !== undefined
            ? serverInstructionText === undefined
              ? undefined
              : [CLAUDE_INSTRUCTIONS_PREAMBLE, serverInstructionText].join("\n\n")
            : serverPlacement === undefined
              ? await claudeSessionInstructions({
                  mode,
                  executionPolicy: input.executionPolicy,
                  singleUse: input.singleUse === true,
                  nativeSetup,
                  projectRoot,
                  environment: environment.environment,
                  onDiagnostic:
                    options.onDiagnostic ??
                    ((message) => Effect.runSync(Effect.logWarning(message))),
                })
              : undefined;
        throwIfSetupCancelled(signal);
        const chrome =
          serverPlacement === undefined &&
          options.authentication === "subscription" &&
          !strict &&
          (mode === THREAD_ROUTE.folder || mode === THREAD_ROUTE.checkout) &&
          input.executionPolicy !== "plan" &&
          input.singleUse !== true &&
          nativeSetup?.toolServers === true &&
          !octantSandbox &&
          options.sandboxPolicy === undefined &&
          (await options.chromeAvailable?.()) === true;
        throwIfSetupCancelled(signal);
        const query = await runSetupEffect(
          options.sdk
            .openQuery({
              binaryPath: options.binaryPath,
              projectRoot,
              ...(extraFolders.length === 0 ? {} : { additionalDirectories: extraFolders }),
              ...(attachmentsFolder === undefined ? {} : { attachmentsFolder }),
              // Nothing resumes a single-use session, so nothing of its
              // scratch is worth keeping.
              ...(runtimeScratch === undefined || input.singleUse === true
                ? {}
                : { runtimeScratch }),
              authEnvironment: withServerAccess(
                claudeNativeLaunchEnvironment(
                  keepsOwnMemory
                    ? claudeOwnMemoryLaunchEnvironment(artifactEnvironment)
                    : artifactEnvironment,
                  nativeSetup,
                ),
                servers,
              ),
              ...(ownNetwork === undefined ? {} : { network: ownNetwork }),
              ...(serverPlacement === undefined ? {} : { serverPlacement }),
              ...(keepsOwnMemory ? { ownMemory: true as const } : {}),
              ...(planMcpServers.length === 0 ? {} : { planMcpServers }),
              model: input.modelId,
              ...(input.nativePromptPrediction === true &&
              input.singleUse !== true &&
              input.executionPolicy !== "plan" &&
              resumeSessionId !== undefined
                ? { promptSuggestions: true as const }
                : {}),
              ...(effort === undefined ? {} : { effort }),
              executionPolicy: input.executionPolicy,
              ...(mode === undefined ? {} : { mode }),
              ...(sandboxedFullAccess ? { fullAccessSandbox: true } : {}),
              ...(input.strict === undefined ? {} : { strict: input.strict }),
              ...(options.sandboxPolicy === undefined
                ? {}
                : { sandboxPolicy: options.sandboxPolicy }),
              ...(input.autoApprove === undefined ? {} : { autoApprove: input.autoApprove }),
              ...(resumeSessionId === undefined ? {} : { resumeSessionId }),
              ...(assignedSessionId === undefined ? {} : { sessionId: assignedSessionId }),
              // Nothing resumes a single-use session, so the runtime's own
              // transcript of it would only be a copy of the request left in
              // the account's configuration directory.
              ...(input.singleUse === true ? { persistSession: false as const } : {}),
              tools: executionOptions.tools,
              ...(withheldTools === undefined ? {} : { withheldTools }),
              ...(blockedTools.length === 0 ? {} : { blockedTools }),
              ...(input.ownServersOff === undefined || input.ownServersOff.length === 0
                ? {}
                : { ownServersOff: input.ownServersOff }),
              ...(nativeSetup === undefined ? {} : { nativeSetup }),
              ...(instructions === undefined ? {} : { instructions }),
              ...claudeAutoCompactWindow(input.compactionPoint),
              ...(sandbox === undefined ? {} : { sandbox }),
              ...(ownPermissions ? { ownPermissions: true as const } : {}),
              ...(offersCodeMode ? { codeMode: true as const } : {}),
              ...(chrome ? { chrome: true as const } : {}),
              ...(isAtLeastRelease(runtimeVersion, CLAUDE_HOOK_BLOCK_ON_FAILURE_RELEASE)
                ? { blockOnHookFailure: true as const }
                : {}),
              subagentMessages: (agentId) => takeSubagentMessages(callbackState, agentId),
              canUseTool,
              preToolUse,
            })
            .pipe(
              Effect.timeoutOrElse({
                duration: options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS,
                orElse: () =>
                  Effect.fail(failure("unavailable", "Claude session startup timed out.")),
              }),
              Effect.provideService(Scope.Scope, scope),
            ),
          signal,
        );
        apiKey = undefined;
        throwIfSetupCancelled(signal);
        const account = query.initialization.account;
        if (
          account.ready !== true ||
          (strict && account.apiProvider !== undefined && account.apiProvider !== "firstParty")
        ) {
          throw failure("protocol", "Claude initialized an unsupported account routing policy.");
        }
        state = {
          sessionId: input.sessionId,
          projectRoot,
          modelId: input.modelId,
          executionPolicy: input.executionPolicy,
          authentication: options.authentication,
          ...(resumeSessionId === undefined ? {} : { expectedClaudeSessionId: resumeSessionId }),
          expectedRuntimeVersion: runtimeVersion,
          correlationId: factories.makeCorrelation() as CorrelationId,
          scope,
          query,
          initialized,
          terminalResult,
          pendingApprovals: new Map(),
          pendingAppTools: new Map(),
          pendingQuestions: new Map(),
          preToolRequests: new Map(),
          nativeRuleAskGrants: new Map(),
          singleUse: input.singleUse === true,
          codeModeOffered: offersCodeMode,
          chrome,
          codeModeRefused: false,
          pendingOrdinaryToolsResume: resumingCodeModeWithoutCodeMode,
          initialIdentityRecorded: false,
          backgroundWorkAbort: new AbortController(),
          authorityWaiters: [],
          approvalReuse: new Set(),
          publishedSnapshots: new Map(),
          artifactCalls: new Map(),
          subagentMessages: new Map(),
          worktrees: new Set(),
          mayWorkIn: (folder) =>
            callbackState !== undefined && !refusesWorkingDirectory(callbackState, folder),
          observedToolUseIds: new Set(),
          settledToolUseIds: new Set(),
          taskList,
          levelChanges,
          accountDirectoryBroadensPlan,
          planMcpServers: inPlacePlanMcpServers,
          inPlacePlan: false,
          planModeSwitched: false,
          outputAccepted: false,
          pendingTurns: 0,
          promptHookRuns: claudePromptHookRuns(nativeSetup, runtimeVersion),
          projectCommandsScoped:
            mode !== THREAD_ROUTE.text &&
            nativeSetup?.skills === true &&
            nativeSetup?.projectCode === true,
          hookDeliveries: [],
          appToolsEnabled: false,
          terminal: false,
          active: true,
          releasing: false,
          released: false,
          backgroundTasks: new Map(),
          startedBackgroundWork: false,
          reportsSessionState: false,
          pendingMidTurnSteers: 0,
          turnGeneration: 0,
          startedSteerTurns: 0,
          outlivesTurn: input.outlivesTurn === true && input.singleUse !== true,
          runtimeIdle: true,
          backgroundWatchers: new Set(),
        };
        callbackState = state;
        sessions.set(input.sessionId, state);
        // A trusted Work or Code session opens in its Project, so its list
        // holds the Project's own commands and skills. Record them scoped to
        // this Project root (including an explicitly empty list to clear stale
        // entries) so they never overwrite account-level commands for other
        // Projects or Chat.
        const announced = query.initialization.commands;
        if (state.projectCommandsScoped && announced !== undefined) {
          options.runtimeRegistry.setObservedProjectCommands(
            options.instanceId,
            projectRoot,
            announced,
          );
        }
        state.activeSession = options.runtimeLifecycle?.beginActiveSession(options.instanceId);
        startCollector(state);
        const claudeSessionId = await runSetupEffect(
          query.sessionId.pipe(
            Effect.timeoutOrElse({
              duration: options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS,
              orElse: () =>
                Effect.fail(failure("unavailable", "Claude session startup timed out.")),
            }),
          ),
          signal,
        );
        throwIfSetupCancelled(signal);
        state.claudeSessionId ??= claudeSessionId;
        if (state.terminal && !state.outputAccepted) {
          throw startupFailure(state);
        }
        // A single-use session is never resumed, and its random session id is
        // named by no thread's journal, so a recorded identity (with the
        // thread's scratch folder in it) would outlive every purge.
        if (input.singleUse === true) return state;
        const recordsCodeMode =
          (offersCodeMode && !state.codeModeRefused) ||
          (resumeSessionId !== undefined && resumedCodeMode && state.pendingOrdinaryToolsResume);
        const baseIdentity = {
          providerInstanceId: options.instanceId,
          octantSessionId: input.sessionId,
          sdkSessionId: claudeSessionId,
          projectRoot,
          modelId: input.modelId,
          authentication: options.authentication,
        };
        const identity = {
          ...baseIdentity,
          ...(recordsCodeMode ? { codeMode: true as const } : {}),
        } satisfies ClaudeResumeIdentity;
        await awaitSetupPromise(options.resumeIdentityPort.put(identity, signal), signal);
        throwIfSetupCancelled(signal);
        state.initialIdentityRecorded = true;
        // If system/init or code-mode-opt-in settled while the initial write
        // was in flight, reconcile the stored identity immediately.
        if (
          recordsCodeMode &&
          (state.codeModeRefused ||
            (resumingCodeModeWithoutCodeMode && !state.pendingOrdinaryToolsResume))
        ) {
          await awaitSetupPromise(options.resumeIdentityPort.put(baseIdentity, signal), signal);
          throwIfSetupCancelled(signal);
        }
        if (state.terminal && !state.outputAccepted) {
          throw startupFailure(state);
        }
        return state;
      } catch (error) {
        apiKey = undefined;
        if (state !== undefined) {
          sessions.delete(input.sessionId);
          await release(state);
        } else if (scope !== undefined) {
          await Effect.runPromise(Scope.close(scope, Exit.void));
        }
        throw error;
      }
    };

    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        closing = true;
        const setups = [...inFlightSetups];
        for (const setup of setups) setup.controller.abort();
        await Promise.all(setups.map(({ done }) => done));
        await Promise.all([...sessions.values()].map(release));
        sessions.clear();
        await Effect.runPromise(PubSub.shutdown(events));
      }),
    );

    return {
      subscribe: Effect.map(PubSub.subscribe(events), Stream.fromSubscription),
      predictNextMessage: async (sessionId, signal) => {
        const state = sessions.get(sessionId);
        if (state === undefined || state.terminal || state.pendingTurns > 0 || state.released)
          return;
        return state.query.predictNextMessage?.(signal);
      },
      start: (input) =>
        withSessionReservation(input.sessionId, (signal) => open(input, signal)).pipe(
          Effect.map((state) =>
            input.singleUse === true
              ? { sessionId: state.sessionId }
              : {
                  sessionId: state.sessionId,
                  resumeCursor: {
                    driverKind: "claude" as const,
                    value: state.claudeSessionId!,
                    binding: providerResumeBinding({
                      instanceId: options.instanceId,
                      sessionId: state.sessionId,
                      projectRoot,
                      mode,
                      modelId: input.modelId,
                    }),
                  },
                },
          ),
        ),
      resume: (input) => {
        if (input.resumeCursor.driverKind !== "claude") {
          return Effect.fail(
            failure("stale-resume", "Provider resume cursor does not belong to Claude."),
          );
        }
        // The recorded identity names the instance, session, folder, and
        // sign-in but not the mode; the cursor's binding does, so a Work
        // session is never reopened under Code's posture or the other way.
        // The SDK resumes onto another model, so the model is not checked.
        if (
          resumeBindingRefuses(input.resumeCursor, {
            instanceId: options.instanceId,
            sessionId: input.sessionId,
            projectRoot,
            mode,
          })
        ) {
          return Effect.fail(
            failure("stale-resume", "The saved Claude session belongs to another task or Project."),
          );
        }
        return withSessionReservation(input.sessionId, async (signal) => {
          let identity: ClaudeResumeIdentity | undefined;
          try {
            identity = await awaitSetupPromise(
              options.resumeIdentityPort.lookup(
                {
                  providerInstanceId: options.instanceId,
                  sdkSessionId: input.resumeCursor.value,
                },
                signal,
              ),
              signal,
            );
          } catch {
            if (signal.aborted) throw connectionClosingFailure();
            throw failure("stale-resume", CLAUDE_HISTORY_GONE_MESSAGE);
          }
          if (
            identity === undefined ||
            identity.providerInstanceId !== options.instanceId ||
            identity.octantSessionId !== input.sessionId ||
            identity.sdkSessionId !== input.resumeCursor.value ||
            identity.projectRoot !== projectRoot ||
            identity.authentication !== options.authentication
          ) {
            throw failure("stale-resume", CLAUDE_HISTORY_GONE_MESSAGE);
          }

          let historyFound: boolean;
          if (serverPlacement !== undefined) {
            // A placed session's transcript is on the server, so it is looked
            // for there; this host's account directory holds none of it. A
            // server that does not answer leaves the session as it was.
            const found = await claudeSessionOnServer(
              serverPlacement,
              input.resumeCursor.value,
            ).catch(() => ({
              status: "unreachable" as const,
              message: `Octant could not reach ${serverPlacement.serverName}.`,
            }));
            throwIfSetupCancelled(signal);
            if (found.status === "unreachable") throw failure("unavailable", found.message);
            historyFound = found.status === "found";
          } else {
            let metadata;
            let unlistedHistory = false;
            const lookup = {
              sessionId: input.resumeCursor.value,
              projectRoot,
              ...(options.configDirectory === undefined
                ? {}
                : { configDirectory: options.configDirectory }),
            };
            try {
              metadata = await runSetupEffect(options.sdk.findSession(lookup), signal);
              // The runtime's list leaves out a conversation it finds no title
              // for, and one whose first message opens with Octant's own
              // context, as a thread begun in Plan does, has none. Its
              // messages are there all the same.
              if (metadata === undefined && options.sdk.sessionMessages !== undefined) {
                unlistedHistory =
                  (await runSetupEffect(options.sdk.sessionMessages(lookup), signal)).length > 0;
              }
            } catch {
              if (signal.aborted) throw connectionClosingFailure();
              throw failure("stale-resume", CLAUDE_HISTORY_GONE_MESSAGE);
            }
            historyFound =
              metadata === undefined
                ? unlistedHistory
                : metadata.sessionId === input.resumeCursor.value &&
                  metadata.projectRoot === projectRoot;
          }
          if (!historyFound) {
            try {
              await awaitSetupPromise(
                options.resumeIdentityPort.remove(
                  {
                    providerInstanceId: options.instanceId,
                    sdkSessionId: input.resumeCursor.value,
                  },
                  signal,
                ),
                signal,
              );
            } catch {
              if (signal.aborted) throw connectionClosingFailure();
              // Missing history remains the authoritative resume failure.
            }
            throw failure("stale-resume", CLAUDE_HISTORY_GONE_MESSAGE);
          }
          return open(
            {
              sessionId: input.sessionId,
              // The SDK resumes a session under whichever model it is given,
              // and opening re-records the identity with that model, so a
              // thread switched to another model carries its conversation on.
              modelId: input.modelId ?? identity.modelId,
              executionPolicy: input.executionPolicy,
              ...(input.strict === undefined ? {} : { strict: input.strict }),
              ...(input.fullAccessSandbox === undefined
                ? {}
                : { fullAccessSandbox: input.fullAccessSandbox }),
              ...(input.strict === false ? { strict: false } : {}),
              ...(input.ownChannels === undefined ? {} : { ownChannels: input.ownChannels }),
              ...(input.autoApprove === undefined ? {} : { autoApprove: input.autoApprove }),
              ...(input.modelOptionValues === undefined
                ? {}
                : { modelOptionValues: input.modelOptionValues }),
              ...(input.nativePromptPrediction === true ? { nativePromptPrediction: true } : {}),
              ...(input.nativeArtifacts === true ? { nativeArtifacts: true } : {}),
              ...(input.nativeSetup === undefined ? {} : { nativeSetup: input.nativeSetup }),
              ...(input.compactionPoint === undefined
                ? {}
                : { compactionPoint: input.compactionPoint }),
              ...(input.wakeups === undefined ? {} : { wakeups: input.wakeups }),
              ...(input.outlivesTurn === true ? { outlivesTurn: true } : {}),
              ...(input.levelChanges === true ? { levelChanges: true } : {}),
              ...(input.blockedTools === undefined ? {} : { blockedTools: input.blockedTools }),
              ...(input.ownServersOff === undefined ? {} : { ownServersOff: input.ownServersOff }),
            },
            signal,
            input.resumeCursor.value,
            identity.codeMode === true,
          );
        }).pipe(
          Effect.map((state) => ({
            sessionId: state.sessionId,
            resumeCursor: input.resumeCursor,
          })),
        );
      },
      steer: ({ sessionId, message }) => {
        const state = sessions.get(sessionId);
        if (state === undefined || state.terminal || state.released) {
          return Effect.fail(failure("protocol", "Claude session is not active."));
        }
        if (state.compaction !== undefined) {
          return Effect.succeed("unsupported" as const);
        }
        if (state.heldTurn !== undefined) {
          if (
            state.heldTurn.runtimeTurnOpen &&
            (state.outlivesTurn || state.backgroundTasks.size === 0) &&
            state.query.isResultSettling?.() === true
          ) {
            return Effect.succeed("unsupported" as const);
          }
          return steerHeldTurn(state, state.heldTurn, message);
        }
        // Only an active turn whose runtime reports `session-state` accepts a
        // mid-turn steer: if the steer lands after the final tool boundary and
        // starts a follow-on turn instead of folding into result #1, `holdTurn`
        // holds completion until `session-state: idle` confirms the follow-on
        // turn finished. Without `session-state`, returning `unsupported` lets
        // the host queue send it cleanly as the next turn.
        if (
          state.pendingTurns === 0 ||
          !state.reportsSessionState ||
          state.query.isResultSettling?.() === true ||
          (state.runtimeTurn !== undefined && !state.runtimeTurn.attached)
        ) {
          return Effect.succeed("unsupported" as const);
        }
        const steerGeneration = state.turnGeneration;
        state.pendingMidTurnSteers += 1;
        return state.query
          .send({
            text: message,
            keepAppTools: true,
            midTurnSteer: true,
            onSteerStartedTurn: () => noteSteerStartedTurn(state, steerGeneration),
          })
          .pipe(
            Effect.as("steered" as const),
            Effect.tapError(() =>
              Effect.sync(() => {
                state.pendingMidTurnSteers = Math.max(0, state.pendingMidTurnSteers - 1);
                settleHeldTurn(state);
              }),
            ),
          );
      },
      send: (input) => {
        const state = sessions.get(input.sessionId);
        if (state === undefined || state.terminal || state.released) {
          return Effect.fail(failure("protocol", "Claude session is not active."));
        }
        // The runtime answers `/compact` with a result of its own, which a
        // turn sent meanwhile would take as its reply.
        if (state.compaction !== undefined) {
          return Effect.fail(failure("unavailable", "Claude is compacting this session."));
        }
        // A message steered into a held turn goes in as text alone, so one
        // that carries images is refused rather than sent without them.
        if (state.heldTurn !== undefined && input.attachments.length > 0) {
          const heldForBackground = state.backgroundTasks.size > 0 || state.startedBackgroundWork;
          return Effect.fail(
            failure(
              "unavailable",
              heldForBackground
                ? "Claude is still finishing background work in this turn. Send the images once the turn ends."
                : "Claude is still finishing the steered message in this turn. Send the images once the turn ends.",
            ),
          );
        }
        const observed = options.runtimeRegistry.observedState(options.instanceId);
        const model = observed?.models.find((candidate) => candidate.id === state.modelId);
        const rejected = validateFolderlessTurnInput(
          input,
          observed?.capabilities ?? unavailableCapabilities,
          model,
        );
        if (rejected !== undefined) return Effect.fail(rejected);
        const images = claudeImages(input.attachments);
        if (images === undefined) {
          return Effect.fail(
            failure("unsupported", "Claude takes JPEG, PNG, GIF and WebP images only."),
          );
        }
        // The runtime's own turn is the host's to open first.
        if (state.runtimeTurn !== undefined && !state.runtimeTurn.attached) {
          return Effect.fail(
            failure("unavailable", "Claude started a turn of its own after its background work."),
          );
        }
        // The runtime may still start turns of its own inside the held one,
        // so the message is steered into it rather than refused. The turn's
        // context goes inline in the steered text, as on a runtime too old
        // for the prompt hook, since a steered message passes no hook.
        if (state.heldTurn !== undefined) {
          if (
            state.heldTurn.runtimeTurnOpen &&
            (state.outlivesTurn || state.backgroundTasks.size === 0) &&
            state.query.isResultSettling?.() === true
          ) {
            return Effect.fail(
              failure("unavailable", "Claude is finishing the current turn. Retry once it ends."),
            );
          }
          return steerHeldTurn(state, state.heldTurn, renderProviderTurnPrompt(input)).pipe(
            Effect.asVoid,
          );
        }
        if ((input.tools.length > 0 || state.appToolsEnabled) && state.pendingTurns > 0) {
          return Effect.fail(
            failure("unavailable", "The previous tool-enabled turn is still active."),
          );
        }
        const message = claudeTurnMessage(
          input,
          state.expectedRuntimeVersion,
          state.promptHookRuns,
        );
        const delivery = { viaHook: message.context !== undefined, delivered: false };
        const withImages = images.length === 0 ? message : { ...message, images };
        return Effect.sync(() => {
          // A session kept past its turn may still run background tasks the
          // last turn started; their progress and end arrive in this turn.
          if (state.context?.terminal === true && state.pendingTurns === 0) {
            state.context = continueEventContext(
              state,
              state.context,
              state.claudeSessionId!,
              state.context.sequence,
            );
          }
          if (state.pendingTurns === 0) {
            state.terminalResult = deferred<void>();
            state.outputAccepted = false;
          }
          state.appToolsEnabled = input.tools.length > 0;
          state.pendingTurns += 1;
          state.turnGeneration += 1;
          state.hookDeliveries.push(delivery);
          reportBackgroundWork(state);
        }).pipe(
          Effect.andThen(
            state.query.send({
              ...withImages,
              ...(delivery.viaHook
                ? {
                    onContextDelivered: () => {
                      delivery.delivered = true;
                    },
                  }
                : {}),
              ...(input.tools.length === 0
                ? {}
                : {
                    appManagedTools: input.tools,
                    onAppToolCall: async (
                      name: string,
                      inputJson: string,
                      signal: AbortSignal,
                      toolUseId?: string,
                    ): Promise<ManagedToolAnswer> => {
                      const denied = { resultJson: '{"error":"tool-unavailable"}', isError: true };
                      if (
                        signal.aborted ||
                        state.terminal ||
                        state.releasing ||
                        state.released ||
                        state.context === undefined ||
                        state.context.terminal ||
                        !input.tools.some((tool) => tool.name === name) ||
                        inputJson.length > 262_144 ||
                        state.pendingAppTools.size >= MAX_PENDING_APPROVALS
                      )
                        return denied;
                      // Asked under the step id of the row the tool use
                      // opened, so the call's record opens from that row.
                      const requestId =
                        (toolUseId === undefined
                          ? undefined
                          : claudeToolUseStepId(
                              state.context,
                              toolUseId,
                              `mcp__octant__${name}`,
                            )) ?? factories.makeRequestId();
                      if (state.pendingAppTools.has(requestId)) return denied;
                      const pending = deferred<ManagedToolAnswer>();
                      state.pendingAppTools.set(requestId, { answer: pending, signal });
                      publish({
                        kind: "tool-request",
                        requestId,
                        toolName: name,
                        inputJson,
                        instanceId: options.instanceId,
                        sessionId: state.sessionId,
                        correlationId: state.correlationId,
                        sequence: state.context.sequence++,
                        occurredAt: factories.clock() as UtcTimestamp,
                      });
                      return waitForClaudeAuthorityValue({
                        promise: pending.promise,
                        signal,
                        cancelledValue: {
                          resultJson: '{"error":"tool-interrupted"}',
                          isError: true,
                        },
                        cancel: () => {
                          state.pendingAppTools.delete(requestId);
                        },
                      });
                    },
                  }),
            }),
          ),
          Effect.tap(() => Effect.sync(() => (state.outputAccepted = true))),
          Effect.catch((providerFailure) => {
            if (state.outputAccepted) {
              terminal(state, {
                kind: "failed",
                failure: failure("provider-failed", "Claude input failed after work was accepted."),
              });
            } else {
              state.pendingTurns = Math.max(0, state.pendingTurns - 1);
              const index = state.hookDeliveries.indexOf(delivery);
              if (index !== -1) state.hookDeliveries.splice(index, 1);
            }
            return Effect.fail(sanitizeFailure(providerFailure));
          }),
        );
      },
      compact: ({ sessionId }) => {
        const state = sessions.get(sessionId);
        if (state === undefined || state.terminal || state.released) {
          return Effect.fail(failure("protocol", "Claude session is not active."));
        }
        if (state.pendingTurns > 0 || state.compaction !== undefined) {
          return Effect.succeed<ProviderSessionCompaction>({
            kind: "refused",
            reason: "turn-running",
          });
        }
        if (!state.query.initialization.compactAnnounced) {
          return Effect.succeed<ProviderSessionCompaction>({
            kind: "refused",
            reason: "runtime-version-unsupported",
          });
        }
        return Effect.callback<ProviderSessionCompaction>((resume) => {
          const pending: ClaudePendingCompaction = {
            succeeded: false,
            settle: (outcome) => resume(Effect.succeed(outcome)),
          };
          state.compaction = pending;
          // A finished turn closed its event context; the compaction's own
          // events are numbered on from it, as the next turn's would be.
          if (state.context?.terminal === true && state.claudeSessionId !== undefined) {
            state.context = continueEventContext(
              state,
              state.context,
              state.claudeSessionId,
              state.context.sequence,
            );
          } else if (state.context !== undefined) {
            state.context.compactionRequested = true;
          }
          Effect.runFork(
            state.query.requestCompaction().pipe(
              // The command never reached the runtime's input, so nothing ran.
              Effect.catch(() =>
                Effect.sync(() => {
                  if (state.compaction !== pending) return;
                  state.compaction = undefined;
                  pending.settle({
                    kind: "failed",
                    message: "Claude did not accept the compaction request.",
                    sessionMayHaveChanged: false,
                  });
                }),
              ),
            ),
          );
          return Effect.sync(() => {
            if (state.compaction === pending) state.compaction = undefined;
          });
        });
      },
      // Entering Plan inside the running turn: the gate judges every later
      // call at Plan before the runtime is asked to switch, so a call racing
      // the switch is never let through at the old level, and a switch the
      // runtime does not accept still leaves the gate at Plan while the host
      // ends the turn.
      changeLevelInPlace: ({ sessionId, change }) =>
        Effect.suspend((): Effect.Effect<ProviderInPlaceLevelChange> => {
          const state = sessions.get(sessionId);
          if (
            change !== "enter-plan" ||
            state === undefined ||
            state.terminal ||
            state.releasing ||
            state.released ||
            state.pendingTurns === 0
          ) {
            return Effect.succeed({
              status: "refused" as const,
              reason: "Claude session has no running turn.",
            });
          }
          if (
            !state.levelChanges ||
            state.executionPolicy === "plan" ||
            state.accountDirectoryBroadensPlan ||
            state.chrome ||
            (state.codeModeOffered && !state.codeModeRefused)
          ) {
            return Effect.succeed({
              status: "refused" as const,
              reason: "Claude session does not take a level change in place.",
            });
          }
          state.inPlacePlan = true;
          return state.query.setPermissionMode("plan").pipe(
            Effect.map(() => {
              state.planModeSwitched = true;
              return { status: "applied" as const };
            }),
            Effect.catch(() =>
              Effect.succeed({
                status: "failed" as const,
                reason: "Claude did not switch to plan mode.",
              }),
            ),
          );
        }),
      backgroundChildAgent: ({ sessionId, childAgentId }) => {
        const state = sessions.get(sessionId);
        const context = state?.context;
        if (state === undefined || state.terminal || state.released || context === undefined) {
          return Effect.succeed("not-found" as const);
        }
        // The runtime backgrounds a task by the tool call that started it:
        // the `Agent` call whose step id is the child's id.
        const call = [...context.toolStates].find(
          ([, tool]) => tool.toolCallId === childAgentId && tool.toolName === CLAUDE_SUBAGENT_TOOL,
        );
        if (call === undefined || runningSubagentTask(context, childAgentId) === undefined) {
          return Effect.succeed("not-found" as const);
        }
        return state.query
          .backgroundTask(call[0])
          .pipe(Effect.mapError((providerFailure) => sanitizeFailure(providerFailure)));
      },
      messageChildAgent: ({ sessionId, childAgentId, message }) => {
        const state = sessions.get(sessionId);
        const context = state?.context;
        if (state === undefined || state.terminal || state.released || context === undefined) {
          return Effect.succeed("not-found" as const);
        }
        const taskId = runningSubagentTask(context, childAgentId);
        if (taskId === undefined) return Effect.succeed("not-found" as const);
        const waiting = state.subagentMessages.get(taskId) ?? [];
        if (waiting.length >= MAX_SUBAGENT_MESSAGES) return Effect.succeed("unsupported" as const);
        state.subagentMessages.set(taskId, [...waiting, message]);
        return Effect.succeed("queued" as const);
      },
      stopChildAgent: ({ sessionId, childAgentId }) => {
        const state = sessions.get(sessionId);
        const context = state?.context;
        if (state === undefined || state.terminal || state.released || context === undefined) {
          return Effect.succeed("not-found" as const);
        }
        // The child id is Octant's id for the subagent's tool call; the
        // runtime stops a task by its own id, recorded when the task started.
        const taskId = context.subagentTaskIds.get(childAgentId);
        const task = taskId === undefined ? undefined : context.taskIds.get(taskId);
        if (
          taskId === undefined ||
          task === undefined ||
          task.lifecycle === "completed" ||
          task.lifecycle === "failed"
        ) {
          return Effect.succeed("not-found" as const);
        }
        return state.query.stopTask(taskId).pipe(
          Effect.map((outcome) => (outcome === "requested" ? "stopped" : "unsupported")),
          Effect.mapError((providerFailure) => sanitizeFailure(providerFailure)),
        );
      },
      interrupt: (sessionId) => {
        const state = sessions.get(sessionId);
        if (state === undefined || state.terminal || state.released || state.pendingTurns === 0) {
          return Effect.fail(failure("protocol", "Claude session is not active."));
        }
        // An idle runtime has no turn to abort. Stopping the held turn ends
        // the session, and with it every background task it still runs.
        if (state.heldTurn !== undefined && !state.heldTurn.runtimeTurnOpen) {
          return Effect.tryPromise({
            try: async () => {
              terminal(state, {
                kind: "interrupted",
                message: "Claude's background work was stopped.",
              });
              await release(state);
            },
            catch: () => failure("interrupted", "Claude interruption cleanup did not complete."),
          });
        }
        state.interruptAsked = true;
        return state.query.interrupt().pipe(
          Effect.flatMap(() =>
            Effect.tryPromise({
              try: () =>
                promiseWithTimeout(
                  state.terminalResult.promise,
                  options.interruptTimeoutMs ?? DEFAULT_INTERRUPT_TIMEOUT_MS,
                  failure("interrupted", "Claude interruption did not return a terminal outcome."),
                ),
              catch: () => failure("interrupted", "Claude interruption did not complete."),
            }),
          ),
          Effect.flatMap(() =>
            Effect.tryPromise({
              try: () => release(state),
              catch: () => failure("interrupted", "Claude interruption cleanup did not complete."),
            }),
          ),
          Effect.catch((providerFailure) => {
            terminal(state, {
              kind: "interrupted",
              message: "Claude execution was interrupted.",
            });
            return Effect.fail(sanitizeFailure(providerFailure, "interrupted"));
          }),
        );
      },
      forceStop: (sessionId) => {
        const state = sessions.get(sessionId);
        if (state === undefined || state.terminal || state.released) {
          return Effect.fail(failure("protocol", "Claude session is not active."));
        }
        // The kill comes first: the graceful release that follows waits on the
        // very runtime that stopped answering.
        return state.query.forceKill().pipe(
          Effect.tap(() =>
            Effect.sync(() =>
              terminal(state, {
                kind: "interrupted",
                message: "Claude execution was stopped by force.",
              }),
            ),
          ),
          Effect.mapError((providerFailure) => sanitizeFailure(providerFailure, "interrupted")),
        );
      },
      stop: (sessionId) =>
        Effect.promise(async () => {
          const state = sessions.get(sessionId);
          if (state === undefined) return;
          sessions.delete(sessionId);
          if (!state.terminal) {
            state.terminal = true;
            if (state.context !== undefined) state.context.terminal = true;
            state.terminalResult.resolve(undefined);
          }
          await release(state);
        }),
      backgroundWork: (sessionId) => {
        const state = sessions.get(sessionId);
        if (state === undefined || !state.outlivesTurn) return undefined;
        return {
          current: () => backgroundWorkOf(state),
          watch: (listener) => {
            if (state.released) {
              listener(backgroundWorkOf(state));
              return () => undefined;
            }
            state.backgroundWatchers.add(listener);
            return () => {
              state.backgroundWatchers.delete(listener);
            };
          },
        };
      },
      attachRuntimeTurn: (sessionId) =>
        Effect.suspend(() => {
          const state = sessions.get(sessionId);
          const waiting = state?.runtimeTurn;
          if (state !== undefined && waiting?.overflowed === true) {
            return Effect.promise(async () => {
              state.runtimeTurn = undefined;
              closeAfterPublishedTerminal(state);
              await release(state);
            }).pipe(
              Effect.andThen(
                Effect.fail(
                  failure(
                    "protocol",
                    "Claude's own turn sent more than Octant holds before it opened.",
                  ),
                ),
              ),
            );
          }
          if (state === undefined || state.terminal || waiting === undefined || waiting.attached) {
            return Effect.fail(
              failure(
                "protocol",
                "What Claude started by itself had ended before Octant could show it. Send a message to go on.",
              ),
            );
          }
          return Effect.sync(() => {
            waiting.attached = true;
            for (const event of waiting.waiting.splice(0)) {
              Effect.runFork(PubSub.publish(events, event));
            }
            // A turn the runtime already finished is over once it is read.
            if (waiting.completed && state.runtimeTurn === waiting) state.runtimeTurn = undefined;
            waiting.opened.resolve(true);
            reportBackgroundWork(state);
          });
        }),
      approvalCall: ({ sessionId, requestId }) =>
        sessions.get(sessionId)?.pendingApprovals.get(requestId)?.call,
      answerApproval: (answer) =>
        Effect.suspend(() => {
          const state = sessions.get(answer.sessionId);
          const pending = state?.pendingApprovals.get(answer.requestId);
          if (
            state === undefined ||
            state.terminal ||
            state.releasing ||
            state.released ||
            pending === undefined
          ) {
            return Effect.fail(failure("protocol", "Claude approval request is not active."));
          }
          return Effect.sync((): ProviderApprovalAnswered => {
            state.pendingApprovals.delete(answer.requestId);
            freeAuthoritySlot(state);
            state.settledToolUseIds.add(pending.providerToolUseId);
            // The runtime never switches its own mode: the call is refused
            // with what the person decided, and the host changes the level.
            if (CLAUDE_LEVEL_CHANGE_TOOLS.has(pending.toolName)) {
              pending.decision.resolve({
                behavior: "deny",
                message: claudeLevelChangeAnswer(
                  pending.toolName,
                  answer.approved,
                  state.planModeSwitched,
                ),
              });
              return;
            }
            // A call asked about before the thread moved to Plan inside the
            // turn is judged at Plan when it is answered: an allow given now
            // must not run a write the session's level no longer permits.
            const inPlaceRefusal = state.inPlacePlan
              ? claudeInPlacePlanRefusal(pending.toolName, {}, state.planMcpServers)
              : undefined;
            if (answer.approved && inPlaceRefusal !== undefined) {
              pending.decision.resolve({ behavior: "deny", message: inPlaceRefusal });
              return;
            }
            if (answer.approved) {
              let persistence: PermissionPersistence = "project-default";
              try {
                persistence =
                  answer.persistence ?? options.permissionPersistence?.() ?? "current-session";
              } catch {
                // An unreadable setting cannot broaden a one-shot answer into reuse.
              }
              // A publish is never reused: the same input republishes the
              // file as it is now, which the person has not seen.
              const keptForSession = answer.scope !== "once" && persistence === "current-session";
              // An outside folder joins what the session holds on the same
              // decision as rule reuse: a person who keeps no approvals for
              // the session has approved this one call, not the folder.
              if (keptForSession) pending.keptByPerson = true;
              if (
                keptForSession &&
                pending.toolName !== CLAUDE_ARTIFACT_TOOL &&
                pending.unsandboxed !== true
              ) {
                state.approvalReuse.add(pending.reuseKey);
              }
              pending.decision.resolve({
                behavior: "allow",
                ...(keptForSession && pending.sessionPermissions !== undefined
                  ? { updatedPermissions: pending.sessionPermissions }
                  : {}),
              });
            } else {
              // Claude reads the refusal's message, so the person's reason
              // reaches the model with the denial itself.
              const reason = answer.reason?.trim();
              pending.decision.resolve({
                behavior: "deny",
                message:
                  reason === undefined || reason.length === 0
                    ? "Claude tool request was denied by the user."
                    : `Claude tool request was denied by the user.\n${reason}`,
              });
              if (reason !== undefined && reason.length > 0) return { reasonDelivered: true };
            }
            return undefined;
          });
        }),
      answerUserInput: (answer) =>
        Effect.suspend(() => {
          const state = sessions.get(answer.sessionId);
          const pending = [...(state?.pendingQuestions.values() ?? [])].find((candidate) =>
            candidate.events.some(
              (event) =>
                event.kind === "user-input-request" && event.requestId === answer.requestId,
            ),
          );
          if (
            state === undefined ||
            state.terminal ||
            state.releasing ||
            state.released ||
            pending === undefined
          ) {
            return Effect.fail(failure("protocol", "Claude user question is not active."));
          }
          if (answer.answer.length > MAX_QUESTIONNAIRE_ANSWER_LENGTH) {
            return Effect.fail(failure("invalid-configuration", "Claude user answer is invalid."));
          }
          const answered = answerProviderQuestionnaire(pending.questionnaire, answer.answer);
          if (
            answered.status === "invalid" ||
            answered.answers.some((values) =>
              exceedsCodePointLimit(values.join(", "), USER_ANSWER_MAX_CHARACTERS),
            )
          ) {
            return Effect.fail(failure("invalid-configuration", "Claude user answer is invalid."));
          }
          return Effect.sync(() => {
            state.pendingQuestions.delete(pending.requestId);
            freeAuthoritySlot(state);
            state.settledToolUseIds.add(pending.providerToolUseId);
            // Claude Code reads every question's answer by its question text,
            // and several chosen options as one comma-separated answer.
            const answers = Object.fromEntries(
              pending.providerPrompts.map((prompt, position) => [
                prompt,
                (answered.answers[position] ?? []).join(", "),
              ]),
            );
            pending.answer.resolve(answers);
          });
        }),
      toolRequestSignal: (input) =>
        sessions.get(input.sessionId)?.pendingAppTools.get(input.requestId)?.signal ??
        AbortSignal.abort(),
      answerTool: (input) =>
        Effect.suspend(() => {
          const state = sessions.get(input.sessionId);
          const pending = state?.pendingAppTools.get(input.requestId);
          if (
            state === undefined ||
            pending === undefined ||
            state.terminal ||
            state.releasing ||
            state.released
          ) {
            return Effect.fail(failure("protocol", "App tool answer is no longer active."));
          }
          state.pendingAppTools.delete(input.requestId);
          pending.answer.resolve(managedToolAnswer(input));
          return Effect.void;
        }),
    };
  });
}

function promiseWithTimeout<A>(
  promise: Promise<A>,
  milliseconds: number,
  timeoutFailure: ProviderFailure,
): Promise<A> {
  return new Promise<A>((resolvePromise, rejectPromise) => {
    const timeout = setTimeout(() => rejectPromise(timeoutFailure), milliseconds);
    void promise.then(
      (value) => {
        clearTimeout(timeout);
        resolvePromise(value);
      },
      (error) => {
        clearTimeout(timeout);
        rejectPromise(error);
      },
    );
  });
}

/** Puts each approved publish's snapshot beside the page its result names. */
/** How many of the person's messages wait for one subagent at once. */
const MAX_SUBAGENT_MESSAGES = 8;

/** The runtime's task id of a subagent still running, by Octant's child id. */
function runningSubagentTask(
  context: NonNullable<SessionState["context"]>,
  childAgentId: string,
): string | undefined {
  const taskId = context.subagentTaskIds.get(childAgentId);
  const task = taskId === undefined ? undefined : context.taskIds.get(taskId);
  return task === undefined || task.lifecycle === "completed" || task.lifecycle === "failed"
    ? undefined
    : taskId;
}

/**
 * Takes the person's messages waiting for the subagent making a tool call.
 * Claude Code names a subagent's task by its agent id, so the hook's
 * `agent_id` is the task the messages were queued under. They reach the
 * subagent once, framed as the person's, and a subagent that finished
 * leaves nothing waiting.
 */
function takeSubagentMessages(
  state: SessionState | undefined,
  agentId: string,
): string | undefined {
  if (state === undefined) return undefined;
  const waiting = state.subagentMessages.get(agentId);
  if (waiting === undefined || waiting.length === 0) return undefined;
  state.subagentMessages.delete(agentId);
  const task = state.context?.taskIds.get(agentId);
  if (task === undefined || task.lifecycle === "completed" || task.lifecycle === "failed") {
    return undefined;
  }
  return waiting
    .map((message) => `The person sent you this message while you work:\n${message}`)
    .join("\n\n");
}

function withPublishedSnapshots(
  state: SessionState,
  message: ClaudeDecodedMessage,
  account: string,
): ClaudeDecodedMessage {
  if (message.kind !== "tool-results") return message;
  if (state.publishedSnapshots.size === 0 && state.artifactCalls.size === 0) return message;
  return {
    ...message,
    results: message.results.map((result) => {
      const snapshot = state.publishedSnapshots.get(result.toolUseId);
      state.publishedSnapshots.delete(result.toolUseId);
      const call = state.artifactCalls.get(result.toolUseId);
      state.artifactCalls.delete(result.toolUseId);
      if (result.publishedPage === undefined) return result;
      // A `read` or `list` answer can carry a page's address too; only a
      // publish journals a page the thread made.
      if (call !== undefined && !call.publishes) {
        const { publishedPage: _read, ...rest } = result;
        return rest;
      }
      return {
        ...result,
        publishedPage: {
          ...result.publishedPage,
          ...(snapshot === undefined ? {} : { snapshot }),
          account,
          ...(call?.artifactType === undefined ? {} : { artifactType: call.artifactType }),
        },
      };
    }),
  };
}

interface ClaudeArtifactCall {
  readonly publishes: boolean;
  readonly artifactType?: string;
}

/**
 * What one Artifact call is, read from its input: a publish (the default
 * action) or another action, and the Claude artifact type a publish from a
 * type names. claude.ai sets the types per account, so the type is read as
 * the last segment of the call's `type_url` (`.../types/design` is Design);
 * a call with none is a plain page.
 */
export function claudeArtifactCall(input: Readonly<Record<string, unknown>>): ClaudeArtifactCall {
  const action = typeof input.action === "string" ? input.action : "publish";
  const publishes = action === "publish";
  if (!publishes || typeof input.type_url !== "string") return { publishes };
  let segment = "";
  try {
    const last = new URL(input.type_url).pathname
      .split("/")
      .filter((part) => part !== "")
      .at(-1);
    segment = last === undefined ? "" : decodeURIComponent(last);
  } catch {
    segment = "";
  }
  const words = segment
    .replace(/[-_]+/g, " ")
    .replace(/[^\p{L}\p{N} ]+/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64)
    .trim();
  if (words === "") return { publishes };
  return { publishes, artifactType: words.charAt(0).toUpperCase() + words.slice(1) };
}

/**
 * Claude Code compacts once a session holds its auto-compact window less a
 * fixed 33,000-token reserve, the window being the smaller of the model's and
 * the `autoCompactWindow` setting, which it clamps to 100,000 to 1,000,000
 * (the 2.1.287 runtime that the agent SDK 0.3.211 bundles; measured live on
 * 2026-11-08: a 1,000,000 window reports its threshold at 967,000). So the
 * person's point is the setting at point plus the reserve, passed as a flag
 * setting on this query alone, never written to their settings files. A point
 * at or past the runtime's own, or below what the clamp allows, leaves the
 * runtime its own point.
 */
export function claudeAutoCompactWindow(point: ProviderCompactionPoint | undefined): {
  readonly autoCompactWindow?: number;
} {
  if (point === undefined) return {};
  const window = point.tokens + CLAUDE_AUTO_COMPACT_RESERVE_TOKENS;
  if (window >= point.contextWindow || window < 100_000 || window > 1_000_000) return {};
  return { autoCompactWindow: window };
}

const CLAUDE_AUTO_COMPACT_RESERVE_TOKENS = 33_000;
