import type {
  CorrelationId,
  ProviderContextBreakdown,
  ProviderFailure,
  ProviderInstanceId,
  ProviderRuntimeEvent,
  ProviderSessionId,
  UtcTimestamp,
  ProviderLevelChangeRequest,
  ThreadForgeReference,
} from "@octant/contracts";
import {
  MAX_PROVIDER_PLAN_CHARACTERS,
  MAX_TOOL_CALL_CONTENT_EVENT_CHARACTERS,
  decodeProviderModelId,
} from "@octant/contracts";
import { summarizeStepArgument } from "@octant/domain/live-turn-policy";
import { forgeReferencesFromToolCall } from "@octant/provider-sdk/forge-references";
import { createHash } from "node:crypto";
import { isAbsolute, relative, resolve, sep } from "node:path";

import type {
  ClaudeAssistantContent,
  ClaudeDecodedMessage,
  ClaudeJsonValue,
  ClaudeTaskUsage,
  ClaudeToolRequest,
  ClaudeWorkflowAgent,
  ClaudeUsage,
} from "./claudeAgentSdkPort";
import { isClaudeTaskTool, type ClaudeTaskList } from "./claudeTaskList";
import { outputStopReason } from "./outputStopReason";
import {
  boundedChildFinalSummary,
  reportedChildUsage,
} from "@octant/provider-sdk/child-observations";
import { claudeToolFailure, TOOL_FAILED } from "./failedToolReason";
import { outsideContentTarget } from "./outsideContentRead";
import { proposedPlanText } from "./proposedPlan";
import {
  providerQuestionnaire,
  type ProviderQuestion,
  type ProviderQuestionnaire,
} from "./providerQuestionnaire";

const STREAM_CHUNK_CHARACTERS = 65_536;
const DIFF_MAX_CHARACTERS = 65_536;
const LABEL_MAX_CHARACTERS = 256;
/** A prompt is read at a glance; a command longer than this is cut with an ellipsis. */
const APPROVAL_TARGET_MAX_CHARACTERS = 120;
/**
 * Code Mode's `REPL` tool blocks are not streamed on the assistant transcript,
 * so a `REPL` approval carries a larger bounded, redacted preview of the
 * script than a one-line shell command.
 */
const REPL_APPROVAL_TARGET_MAX_CHARACTERS = 1_024;
/**
 * Token shapes a shell command might carry as literals. The prompt still
 * shows that something is there; the journal never learns what. The issue
 * context services keep their own vendor-specific lists; this one is the
 * provider-neutral floor for text a provider composed.
 */
const SECRET_SHAPED =
  /(?:bearer\s+[A-Za-z0-9._-]{20,}|(?:refresh_token|access_token|api[_-]?key|token)\s*[=:]\s*\S+|authorization\s*:\s*[^\r\n]+|\b(?:sk-[A-Za-z0-9_-]{16,}|gh[opusr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|lin_api_[A-Za-z0-9_]+|xox[abp]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b)/gi;
const SUMMARY_MAX_CHARACTERS = 1_024;
/** Claude's own checklist tool: it rewrites the whole list on every call. */
export const CLAUDE_CHECKLIST_TOOL = "TodoWrite";
/** Claude Code's own subagent tool, offered only when the person turned subagents on. */
export const CLAUDE_SUBAGENT_TOOL = "Agent";
/**
 * Claude Code's own tool that hands a finished plan to the person. Offered in
 * Plan only: the gate captures the plan and refuses the call, so the session
 * never leaves Plan (see `claudeDriver.ts`).
 */
export const CLAUDE_PLAN_EXIT_TOOL = "ExitPlanMode";
/**
 * Claude Code's workflow tool: it runs a script that starts several agents,
 * offered on the same switch as `Agent`. The call returns at once and the
 * workflow runs as a background task, whose frames say where each agent is.
 */
export const CLAUDE_WORKFLOW_TOOL = "Workflow";
const PATH_MAX_CHARACTERS = 4_096;
/** Claude's own tools that bring outside content to the model, and the input naming what. */
const OUTSIDE_CONTENT_TOOLS: ReadonlyMap<
  string,
  { readonly source: "web-search" | "web-fetch" | "hosted-tool"; readonly targetKey: string }
> = new Map([
  ["WebSearch", { source: "web-search", targetKey: "query" }],
  ["WebFetch", { source: "web-fetch", targetKey: "url" }],
  // Publishing runs on claude.ai, and its answer (the page's address, title,
  // and any warnings) reaches the model as content Octant did not write.
  ["Artifact", { source: "hosted-tool", targetKey: "url" }],
  // The account's other claude.ai services answer the model the same way.
  ["Projects", { source: "hosted-tool", targetKey: "path" }],
  ["ClaudeDesign", { source: "hosted-tool", targetKey: "operation" }],
  ["RemoteTrigger", { source: "hosted-tool", targetKey: "trigger_id" }],
  ["PushNotification", { source: "hosted-tool", targetKey: "message" }],
]);
// Claude's AskUserQuestion schema itself carries at most this many questions
// in one tool call; more than that is not a shape the SDK can answer.
const MAX_QUESTIONS = 4;
const DIGEST_INPUT_MAX_CHARACTERS = 1_048_576;
const LIVENESS_INTERVAL_MS = 5_000;
const MAX_RETRY_AFTER_MS = 3_600_000;
/** The most attempts a `retrying` event can name, the runtime's own limit aside. */
const MAX_RETRY_ATTEMPTS = 16;
const DECODED_MESSAGE_KINDS = new Set([
  "initialized",
  "assistant",
  "stream-event",
  "tool-results",
  "result",
  "tool-progress",
  "tool-summary",
  "task",
  "child-assistant",
  "rate-limit",
  "authentication",
  "status",
  "compaction",
  "review-denied",
  "session-state",
  "notification",
  "code-mode-resume-refused",
  "retry",
  "ignored",
]);

/**
 * What an Edit or Write call changes. `outside` is a file outside the
 * thread's checkout, which the gate lets through only at Full access or in a
 * worktree the session was let into: it is journaled as the tool step it is,
 * with no file change or diff the checkout's views would show as theirs.
 */
type ClaudeFileChange =
  | {
      readonly kind: "checkout";
      readonly path: string;
      readonly change: "modified";
      readonly diff: string;
      readonly successSummary: string;
    }
  | { readonly kind: "outside"; readonly successSummary: string };

export interface ClaudeToolState {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly emitsActivity: boolean;
  readonly disabled?: true;
  lifecycle: "active" | "terminal";
  fileChange?: ClaudeFileChange;
  /** A task tool call's input, applied with its result once that arrives. */
  taskInput?: { readonly [key: string]: ClaudeJsonValue };
  /**
   * A shell, GitHub or Linear call's input, kept until its result arrives so
   * the pull requests and issues it wrote to can be read from both. It never
   * leaves the adapter; only the references derived from it do.
   */
  forgeInput?: { readonly [key: string]: ClaudeJsonValue };
  /** The start's journaled notice, once one went out. */
  noticed?: true;
  /** What the call was asked to do went out, on its start or on the progress after it. */
  argumentNamed?: true;
  /** What a read or a search looks at, once its whole input arrived. */
  looksAt?: string;
  /**
   * Octant answered this call itself in place of the runtime (a wake-up
   * call): the runtime reports the answer as a refused call, which is not a
   * failure.
   */
  answeredByOctant?: true;
}

export interface ClaudeRequestCorrelation {
  readonly kind: "approval" | "question";
  readonly toolName: string;
  readonly providerSessionId: string;
  readonly providerToolUseId: string;
  readonly inputDigest: string;
  readonly requestId: string;
}

export interface ClaudeTaskState {
  readonly taskId: string;
  readonly lifecycle: "pending" | "running" | "paused" | "completed" | "failed";
  readonly lastSubtype: "task_started" | "task_updated" | "task_progress" | "task_notification";
  readonly summary: string;
  /**
   * A workflow's task: the child run that stands for the workflow (its
   * `Workflow` call's id), and what was last shown for each of its agents, so
   * a progress frame that restates the whole list shows only what moved.
   */
  readonly workflow?: {
    readonly childAgentId: string;
    readonly shownAgents: Map<number, string>;
  };
}

export interface ClaudeEventContext {
  readonly instanceId: ProviderInstanceId;
  readonly sessionId: ProviderSessionId;
  readonly correlationId: CorrelationId;
  readonly occurredAt: UtcTimestamp;
  readonly projectRoot: string;
  readonly isProjectConfinedPath: (absolutePath: string) => boolean;
  readonly claudeSessionId: string;
  sequence: number;
  terminal: boolean;
  /**
   * Where the runtime compacts the session by itself, in tokens, as it
   * reported when the session opened. It is a property of the session, so the
   * driver carries it into each turn's context.
   */
  autoCompactThreshold?: number;
  /** The session's window in tokens, as the runtime reported it when it opened. */
  contextWindow?: number;
  /**
   * What the latest request put in the window: the input the model read,
   * cached or not. A turn's usage is a sum over its requests, so the window's
   * fill is this and nothing else.
   */
  contextTokens?: number;
  /**
   * The connection's `compact` sent `/compact` and is waiting on it, so the
   * `manual` boundary that answers it is the requested one; a `/compact` the
   * person typed into the session is not.
   */
  compactionRequested?: boolean;
  /** When the last liveness event went out, in epoch milliseconds. */
  lastLivenessAt?: number;
  /**
   * The transcript id of the newest assistant message this turn, which the
   * turn's completion reports as its native anchor so a fork or rewind can
   * cut the session there.
   */
  lastAssistantUuid?: string;
  /**
   * Where the agent's own text stands in this turn; unset until it writes any.
   * `latest` is what it wrote since its last tool step, bounded like a plan.
   */
  agentText?: { toolStepSince: boolean; endsWithNewline: boolean; latest: string };
  /**
   * Each model call's usage this turn, by Claude message id. An assistant
   * message reports only its own call, so the turn's usage so far is their
   * sum; a call split across several messages repeats its id and counts once.
   */
  readonly callUsage: Map<string, ClaudeUsage>;
  readonly requestIds: Map<string, ClaudeRequestCorrelation>;
  readonly taskIds: Map<string, ClaudeTaskState>;
  /**
   * The runtime's task id of each subagent, by the Octant child id its
   * activity is reported under. Stopping one subagent names the runtime's
   * task, while the person only ever sees the child id.
   */
  readonly subagentTaskIds: Map<string, string>;
  /**
   * The task id of each checklist position. Claude restates the whole list on
   * every `TodoWrite`, and the task panel keeps a task's first-seen place, so
   * keying by position keeps the panel in Claude's latest order and wording
   * when an item is renamed, reordered, or inserted.
   */
  readonly todoTaskIds: Map<number, string>;
  /**
   * The session's task list from Claude's task tools. It outlives the turn,
   * since each call changes one task and the panel shows the whole list.
   */
  readonly taskList: ClaudeTaskList;
  readonly toolStates: Map<string, ClaudeToolState>;
  readonly makeRequestId: () => string;
  readonly makeTaskId: () => string;
  readonly makeToolCallId: () => string;
}

interface ClaudePendingRequestBase {
  readonly requestId: string;
  readonly providerSessionId: string;
  readonly providerToolUseId: string;
  readonly inputDigest: string;
}

export interface ClaudePendingApproval extends ClaudePendingRequestBase {
  readonly kind: "approval";
  readonly toolName: string;
  readonly event: ProviderRuntimeEvent;
}

export interface ClaudePendingQuestion extends ClaudePendingRequestBase {
  readonly kind: "question";
  /**
   * The one questionnaire event for the whole set the tool call asked, under
   * this request identity. Its one answer rides back to the provider as one
   * callback decision carrying every question's answer.
   */
  readonly events: ReadonlyArray<ProviderRuntimeEvent>;
  /** The set as asked, so the answer maps back to Claude's own option labels. */
  readonly questionnaire: ProviderQuestionnaire;
}

export type ClaudeMappedMessage =
  | { readonly kind: "event"; readonly event: ProviderRuntimeEvent }
  | { readonly kind: "approval"; readonly request: ClaudePendingApproval }
  | { readonly kind: "question"; readonly request: ClaudePendingQuestion }
  | { readonly kind: "ignored" }
  | { readonly kind: "failure"; readonly failure: ProviderFailure };

type RuntimeEventWithoutEnvelope = ProviderRuntimeEvent extends infer RuntimeEvent
  ? RuntimeEvent extends ProviderRuntimeEvent
    ? Omit<RuntimeEvent, "instanceId" | "sessionId" | "sequence" | "correlationId" | "occurredAt">
    : never
  : never;

/**
 * Ends the turn. Kept for what guards authority: another Project root, a
 * write Plan disabled that the runtime says it made, an approval or question
 * that cannot be tied to its call. A frame that merely surprises this mapper
 * (a result for a call it never saw, a task it does not know, a frame after
 * the turn ended) is dropped instead, because each runtime release reorders
 * or adds some and every one of them used to fail the turn.
 */
function failure(message: string, category: ProviderFailure["category"] = "protocol") {
  return { kind: "failure", failure: { category, message } } as const;
}

function mappedEvent(
  context: ClaudeEventContext,
  value: RuntimeEventWithoutEnvelope,
): ProviderRuntimeEvent {
  const event = {
    ...value,
    instanceId: context.instanceId,
    sessionId: context.sessionId,
    sequence: context.sequence,
    correlationId: context.correlationId,
    occurredAt: context.occurredAt,
  } as ProviderRuntimeEvent;
  context.sequence += 1;
  return event;
}

function event(
  context: ClaudeEventContext,
  value: RuntimeEventWithoutEnvelope,
): ClaudeMappedMessage {
  return { kind: "event", event: mappedEvent(context, value) };
}

/**
 * Claude's tools whose input is a shell command: `Bash`, and `Monitor`, which
 * keeps a command running and reads each line it prints as an event. Both
 * name the command in a prompt, and both mark a command that reaches a server.
 */
const CLAUDE_COMMAND_TOOLS: ReadonlySet<string> = new Set(["Bash", "Monitor"]);

/** The runtime's own file tools: what one answers when it fails is the runtime's sentence. */
const CLAUDE_FILE_TOOLS: ReadonlySet<string> = new Set([
  "Read",
  "Edit",
  "Write",
  "NotebookEdit",
  "Glob",
]);

/** Octant's own tools reach Claude under this prefix; the host records those itself. */
const OCTANT_TOOL_PREFIX = "mcp__octant__";

/** A tool disabled in Plan ran nothing, so it has nothing to record. */
/** A call whose result can name a pull request or issue it wrote to. */
function mayTouchForge(toolName: string): boolean {
  const lower = toolName.toLowerCase();
  return CLAUDE_COMMAND_TOOLS.has(toolName) || lower.includes("github") || lower.includes("linear");
}

/** The pull requests and issues a finished call wrote to, by the shared SDK rules. */
function forgeReferencesOf(
  state: ClaudeToolState,
  output: string | undefined,
): ReadonlyArray<ThreadForgeReference> | undefined {
  const input = state.forgeInput;
  if (input === undefined) return undefined;
  const command = CLAUDE_COMMAND_TOOLS.has(state.toolName)
    ? jsonString(input, "command")
    : undefined;
  if (CLAUDE_COMMAND_TOOLS.has(state.toolName) && command === undefined) return undefined;
  return forgeReferencesFromToolCall({
    toolName: state.toolName,
    ...(command === undefined ? { input } : { command }),
    ...(output === undefined ? {} : { output }),
  });
}

function reportsToolCallContent(state: ClaudeToolState): boolean {
  return (
    state.emitsActivity && state.disabled !== true && !state.toolName.startsWith(OCTANT_TOOL_PREFIX)
  );
}

/**
 * The input a record keeps. A file or notebook edit, or a write, keeps the
 * path alone: what was written stays out of every event this adapter emits,
 * as it does for the change's diff, and the file itself holds it.
 */
function recordedInput(content: Extract<ClaudeAssistantContent, { readonly kind: "tool-use" }>): {
  readonly text: string;
  readonly partial: boolean;
} {
  if (content.toolName === "NotebookEdit") {
    const notebook = jsonString(content.input, "notebook_path");
    return {
      text: notebook === undefined ? "" : JSON.stringify({ notebook_path: notebook }),
      partial: true,
    };
  }
  if (content.toolName !== "Edit" && content.toolName !== "Write") {
    return { text: JSON.stringify(content.input), partial: false };
  }
  const path = jsonString(content.input, "file_path");
  return {
    text: path === undefined ? "" : JSON.stringify({ file_path: path }),
    partial: true,
  };
}

/**
 * A tool call's input or result for a text or folder thread's record, cut to
 * what one event carries. Never part of the tool's own events, which stay
 * free of both.
 */
function toolCallContent(
  context: ClaudeEventContext,
  toolCallId: string,
  part: "input" | "output",
  text: string,
  alreadyCut = false,
  partial = false,
): ReadonlyArray<ClaudeMappedMessage> {
  if (text.length === 0) return [];
  const cut = text.length > MAX_TOOL_CALL_CONTENT_EVENT_CHARACTERS;
  return [
    event(context, {
      kind: "tool-call-content",
      toolCallId,
      part,
      text: cut ? text.slice(0, MAX_TOOL_CALL_CONTENT_EVENT_CHARACTERS) : text,
      ...(cut || alreadyCut ? { truncated: true } : {}),
      ...(partial ? { partial: true } : {}),
    }),
  ];
}

function truncate(value: string, maximum: number): string {
  const characters = Array.from(value);
  return characters.length <= maximum ? value : `${characters.slice(0, maximum - 1).join("")}…`;
}

function normalized(value: string, maximum: number): string | undefined {
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : truncate(trimmed, maximum);
}

/** At most one liveness event per interval, however fast the stream moves. */
function livenessEvents(context: ClaudeEventContext): ReadonlyArray<ClaudeMappedMessage> {
  const now = Date.now();
  if (context.lastLivenessAt !== undefined && now - context.lastLivenessAt < LIVENESS_INTERVAL_MS) {
    return [{ kind: "ignored" }];
  }
  context.lastLivenessAt = now;
  return [event(context, { kind: "liveness" })];
}

function streamedEvents(
  context: ClaudeEventContext,
  kind: "text-delta" | "reasoning-delta",
  text: string,
): ReadonlyArray<ClaudeMappedMessage> {
  if (text.length === 0) return [{ kind: "ignored" }];
  const characters = Array.from(text);
  const results: ClaudeMappedMessage[] = [];
  for (let index = 0; index < characters.length; index += STREAM_CHUNK_CHARACTERS) {
    results.push(
      event(context, {
        kind,
        text: characters.slice(index, index + STREAM_CHUNK_CHARACTERS).join(""),
      }),
    );
  }
  return results;
}

// A text block carries no break at its edges, and a turn's deltas are joined
// into one transcript, so an agent's note before a tool call and its text
// after the result read as one sentence ("…the repository.Let me…"). The
// first text after a tool step therefore opens a new paragraph, unless a line
// break is already there. Reasoning and usage arrive inside a message and end
// nothing.
function agentText(context: ClaudeEventContext, text: string): ReadonlyArray<ClaudeMappedMessage> {
  if (text.length === 0) return [{ kind: "ignored" }];
  const previous = context.agentText;
  const separator =
    previous?.toolStepSince === true && !previous.endsWithNewline && !text.startsWith("\n")
      ? "\n\n"
      : "";
  context.agentText = {
    toolStepSince: false,
    endsWithNewline: text.endsWith("\n"),
    latest: `${previous?.toolStepSince === false ? previous.latest : ""}${text}`.slice(
      0,
      MAX_PROVIDER_PLAN_CHARACTERS * 2,
    ),
  };
  return streamedEvents(context, "text-delta", `${separator}${text}`);
}

function endAgentMessage(context: ClaudeEventContext): void {
  if (context.agentText !== undefined) context.agentText.toolStepSince = true;
}

function usageEvent(
  context: ClaudeEventContext,
  value: ClaudeUsage,
  providerExecutionDurationMs?: number,
  costUsd?: number,
  contextBreakdown?: ProviderContextBreakdown,
): ClaudeMappedMessage {
  return event(context, {
    kind: "usage",
    // Claude reports uncached input separately from cache reads and writes.
    inputTokens: value.inputTokens + value.cacheReadInputTokens + value.cacheCreationInputTokens,
    outputTokens: value.outputTokens,
    cacheReadInputTokens: value.cacheReadInputTokens,
    cacheWriteInputTokens: value.cacheCreationInputTokens,
    ...(providerExecutionDurationMs === undefined ? {} : { providerExecutionDurationMs }),
    ...(costUsd === undefined || !Number.isFinite(costUsd) || costUsd < 0 ? {} : { costUsd }),
    ...(context.contextTokens === undefined ? {} : { contextTokens: context.contextTokens }),
    ...(context.autoCompactThreshold === undefined
      ? {}
      : { autoCompactThreshold: context.autoCompactThreshold }),
    ...(context.contextWindow === undefined ? {} : { contextWindow: context.contextWindow }),
    ...(contextBreakdown === undefined ? {} : { contextBreakdown }),
    // Each prompt is a user message the session sends again with every later
    // request until Claude Code compacts it; the compaction is its own event,
    // which the turn runner follows.
    promptRetention: "kept",
  });
}

function turnUsageSoFar(calls: ReadonlyMap<string, ClaudeUsage>): ClaudeUsage {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheCreationInputTokens = 0;
  let cacheReadInputTokens = 0;
  for (const call of calls.values()) {
    inputTokens += call.inputTokens;
    outputTokens += call.outputTokens;
    cacheCreationInputTokens += call.cacheCreationInputTokens;
    cacheReadInputTokens += call.cacheReadInputTokens;
  }
  return { inputTokens, outputTokens, cacheCreationInputTokens, cacheReadInputTokens };
}

function isSafeUsageValue(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function usageIsSafe(value: ClaudeUsage): boolean {
  return (
    isSafeUsageValue(value.inputTokens) &&
    isSafeUsageValue(value.outputTokens) &&
    isSafeUsageValue(value.cacheCreationInputTokens) &&
    isSafeUsageValue(value.cacheReadInputTokens) &&
    isSafeUsageValue(
      value.inputTokens + value.cacheReadInputTokens + value.cacheCreationInputTokens,
    )
  );
}

function taskUsageIsSafe(value: ClaudeTaskUsage): boolean {
  return (
    isSafeUsageValue(value.totalTokens) &&
    isSafeUsageValue(value.toolUses) &&
    isSafeUsageValue(value.durationMs)
  );
}

function terminal(
  context: ClaudeEventContext,
  value: RuntimeEventWithoutEnvelope,
): ClaudeMappedMessage {
  context.terminal = true;
  return event(context, value);
}

function confinedRelativePath(context: ClaudeEventContext, value: string): string | undefined {
  const root = resolve(context.projectRoot);
  const target = isAbsolute(value) ? resolve(value) : resolve(root, value);
  const confined = relative(root, target);
  if (
    confined.length === 0 ||
    isAbsolute(confined) ||
    confined === ".." ||
    confined.startsWith(`..${sep}`)
  ) {
    return undefined;
  }
  try {
    if (!context.isProjectConfinedPath(target)) return undefined;
  } catch {
    return undefined;
  }
  const portable = confined.split(sep).join("/");
  return portable.length <= PATH_MAX_CHARACTERS ? portable : undefined;
}

function jsonString(
  input: { readonly [key: string]: ClaudeJsonValue },
  key: string,
): string | undefined {
  const value = input[key];
  return typeof value === "string" ? value : undefined;
}

/**
 * The note journaled on the start of a tool whose effect the thread's views
 * do not follow, so the record says so where the call is.
 *
 * - `REPL` runs code in Claude's own process: outside the command sandbox
 *   that holds every shell command below Full access, and outside the secret
 *   guard's file checks.
 * - A `Bash` call with `dangerouslyDisableSandbox` leaves that sandbox, which
 *   the gate asked about first.
 * - `EnterWorktree` and `ExitWorktree` move the session's working directory.
 *   A thread is bound to one checkout, and its file views and diffs stay on
 *   it; a worktree inside the Project still shows its files under the
 *   worktree's own folder there.
 */
function toolStartNotice(
  content: Extract<ClaudeAssistantContent, { readonly kind: "tool-use" }>,
): string | undefined {
  switch (content.toolName) {
    case "REPL":
      return "Unsandboxed: runs code in Claude's own process, outside the command sandbox and the secret guard.";
    case "Bash":
      return content.input.dangerouslyDisableSandbox === true
        ? "Unsandboxed: this command runs outside Claude's command sandbox."
        : undefined;
    case "EnterWorktree": {
      const named = jsonString(content.input, "path") ?? jsonString(content.input, "name");
      const target = named === undefined ? undefined : normalized(named, SUMMARY_MAX_CHARACTERS);
      return `This call moves Claude's session into a worktree${target === undefined ? "" : ` (${target})`}. The thread's file views and diffs stay on its original checkout.`;
    }
    case "ExitWorktree":
      return "This call moves Claude's session back to the thread's checkout.";
    default:
      return undefined;
  }
}

/** The input field naming the file each of Claude's file-writing tools writes. */
const CLAUDE_FILE_TOOL_PATH_KEYS: ReadonlyMap<string, string> = new Map([
  ["Edit", "file_path"],
  ["Write", "file_path"],
  ["NotebookEdit", "notebook_path"],
]);

/**
 * What a call was asked to do, as its start names it, the same as Codex names
 * its calls: a shell command's first line or the checkout-relative path a file
 * tool writes, reduced to one redacted, bounded line. The approval card shows
 * it, and Octant Shield's remote-command and forge records read the command.
 * Never file contents, and nothing for a path outside the checkout, which the
 * gate names in its own ask (maintainer decision, 2026-11-28).
 */
function toolCallArgument(
  context: ClaudeEventContext,
  content: Extract<ClaudeAssistantContent, { readonly kind: "tool-use" }>,
  fileChange: ClaudeFileChange | undefined,
): string | undefined {
  if (content.disabled === true) return undefined;
  if (CLAUDE_COMMAND_TOOLS.has(content.toolName)) {
    const command = jsonString(content.input, "command");
    return command === undefined ? undefined : summarizeStepArgument(command);
  }
  // The file change already asked the Project whether its path is confined.
  if (fileChange !== undefined) {
    return fileChange.kind === "checkout" ? summarizeStepArgument(fileChange.path) : undefined;
  }
  const pathKey = CLAUDE_FILE_TOOL_PATH_KEYS.get(content.toolName);
  const pathValue = pathKey === undefined ? undefined : jsonString(content.input, pathKey);
  const path = pathValue === undefined ? undefined : confinedRelativePath(context, pathValue);
  return path === undefined ? undefined : summarizeStepArgument(path);
}

/** Claude's own tools that only look, and the input that says at what. */
const CLAUDE_LOOKING_TOOLS: ReadonlyMap<string, { readonly key: string; readonly path: boolean }> =
  new Map([
    ["Read", { key: "file_path", path: true }],
    ["LS", { key: "path", path: true }],
    ["Glob", { key: "pattern", path: false }],
    ["Grep", { key: "pattern", path: false }],
    ["WebSearch", { key: "query", path: false }],
    ["WebFetch", { key: "url", path: false }],
    ["ToolSearch", { key: "query", path: false }],
    ["Skill", { key: "skill", path: false }],
  ]);

/**
 * What a read or a search looks at, for its row: a checkout-relative path, the
 * search's words or the page, reduced to one redacted, bounded line. It goes
 * out as the call's text and never as its `argument`, which Octant Shield
 * reads as a command: a search for `ssh web1` runs nothing on `web1`. A path
 * outside the Project's folders is not named.
 */
function lookedAt(
  context: ClaudeEventContext,
  content: Extract<ClaudeAssistantContent, { readonly kind: "tool-use" }>,
): string | undefined {
  const looking =
    content.disabled === true ? undefined : CLAUDE_LOOKING_TOOLS.get(content.toolName);
  const value = looking === undefined ? undefined : jsonString(content.input, looking.key);
  if (looking === undefined || value === undefined) return undefined;
  if (!looking.path) return summarizeStepArgument(value);
  const path = confinedRelativePath(context, value);
  if (path === undefined) return "Outside the Project's folders";
  return summarizeStepArgument(path);
}

function contentShape(value: string): string {
  const lines = value.split("\n").length;
  const characters = Array.from(value).length;
  return `${lines} ${lines === 1 ? "line" : "lines"}, ${characters} ${characters === 1 ? "character" : "characters"}`;
}

function fileChange(
  context: ClaudeEventContext,
  content: Extract<ClaudeAssistantContent, { readonly kind: "tool-use" }>,
): ClaudeFileChange | undefined {
  if (content.toolName !== "Edit" && content.toolName !== "Write") return undefined;
  const pathValue = jsonString(content.input, "file_path");
  if (pathValue === undefined) return undefined;
  // A path outside the checkout is the gate's to authorize: it asks there
  // below Full access, so one approved reaches here. It is journaled as a tool
  // step with no file change, since the thread's views stay on the checkout.
  const path = confinedRelativePath(context, pathValue);
  if (content.toolName === "Edit") {
    const previous = jsonString(content.input, "old_string");
    const replacement = jsonString(content.input, "new_string");
    if (previous === undefined || replacement === undefined) return undefined;
    if (path === undefined) {
      return { kind: "outside", successSummary: "File edit completed outside the checkout." };
    }
    return {
      kind: "checkout",
      path,
      change: "modified",
      diff: truncate(
        `--- a/${path}\n+++ b/${path}\n@@ Claude Edit (content redacted) @@\n- [previous content redacted: ${contentShape(previous)}]\n+ [replacement content redacted: ${contentShape(replacement)}]`,
        DIFF_MAX_CHARACTERS,
      ),
      successSummary: "File edit completed.",
    };
  }
  const replacement = jsonString(content.input, "content");
  if (replacement === undefined) return undefined;
  if (path === undefined) {
    return { kind: "outside", successSummary: "File write completed outside the checkout." };
  }
  return {
    kind: "checkout",
    path,
    change: "modified",
    diff: truncate(
      `--- a/${path}\n+++ b/${path}\n@@ Claude Write (content redacted) @@\n+ [written content redacted: ${contentShape(replacement)}]`,
      DIFF_MAX_CHARACTERS,
    ),
    successSummary: "File write completed.",
  };
}

function toolState(
  context: ClaudeEventContext,
  providerToolUseId: string,
  toolName: string,
  disabled?: true,
): { readonly state: ClaudeToolState; readonly created: boolean } | undefined {
  const existing = context.toolStates.get(providerToolUseId);
  if (existing !== undefined) {
    return existing.toolName === normalized(toolName, LABEL_MAX_CHARACTERS) &&
      existing.disabled === disabled
      ? { state: existing, created: false }
      : undefined;
  }
  const normalizedToolName = normalized(toolName, LABEL_MAX_CHARACTERS);
  if (normalizedToolName === undefined) return undefined;
  const state: ClaudeToolState = {
    toolCallId: context.makeToolCallId(),
    toolName: normalizedToolName,
    // The checklist and the task tools show as the thread's task panel and a
    // handed-over plan as the reply's text, not as tool rows.
    emitsActivity:
      toolName !== "AskUserQuestion" &&
      toolName !== CLAUDE_CHECKLIST_TOOL &&
      toolName !== CLAUDE_PLAN_EXIT_TOOL &&
      !isClaudeTaskTool(toolName),
    ...(disabled === true ? { disabled } : {}),
    lifecycle: "active",
  };
  context.toolStates.set(providerToolUseId, state);
  return { state, created: true };
}

/**
 * The step id of the row a tool use opened. Claude Code runs a tool only after
 * its transcript block, so the row is already there; `undefined` when it is
 * not, or when the id belongs to a different tool.
 */
export function claudeToolUseStepId(
  context: ClaudeEventContext,
  providerToolUseId: string,
  toolName: string,
): string | undefined {
  const state = context.toolStates.get(providerToolUseId);
  return state !== undefined && state.toolName === normalized(toolName, LABEL_MAX_CHARACTERS)
    ? state.toolCallId
    : undefined;
}

function mapToolUse(
  context: ClaudeEventContext,
  content: Extract<ClaudeAssistantContent, { readonly kind: "tool-use" }>,
  authoritativeInput: boolean,
  authoritativeFileChange?: ClaudeFileChange,
): ReadonlyArray<ClaudeMappedMessage> {
  endAgentMessage(context);
  const resolved = toolState(context, content.toolUseId, content.toolName, content.disabled);
  // A report that contradicts the call this turn already knows under the id,
  // or follows its result, is dropped; the first report stands.
  if (resolved === undefined || resolved.state.lifecycle === "terminal") {
    return [{ kind: "ignored" }];
  }
  // An edit whose input this build cannot read into a file change still shows
  // as a tool row; it ends as a plain completed call.
  if (authoritativeFileChange !== undefined && resolved.state.fileChange === undefined) {
    resolved.state.fileChange = authoritativeFileChange;
  }
  if (
    authoritativeInput &&
    content.disabled !== true &&
    content.toolName === CLAUDE_CHECKLIST_TOOL
  ) {
    return checklistEvents(context, content.input);
  }
  if (
    authoritativeInput &&
    content.disabled !== true &&
    content.toolName === CLAUDE_PLAN_EXIT_TOOL
  ) {
    const plan = proposedPlanText(jsonString(content.input, "plan") ?? "");
    if (plan === undefined) return [{ kind: "ignored" }];
    const results = agentText(context, plan);
    endAgentMessage(context);
    return results;
  }
  if (authoritativeInput && isClaudeTaskTool(content.toolName)) {
    resolved.state.taskInput = content.input;
  }
  const lateLook =
    authoritativeInput && resolved.state.looksAt === undefined
      ? lookedAt(context, content)
      : undefined;
  if (lateLook !== undefined) resolved.state.looksAt = lateLook;
  if (authoritativeInput && mayTouchForge(content.toolName)) {
    resolved.state.forgeInput = content.input;
  }
  // A streamed call's start carried no input; its whole message does. Octant
  // records a tool it runs itself from the request, so only the runtime's own
  // tools are reported here.
  // Made after the start below, so the events keep the order they are numbered in.
  const inputContent = () => {
    if (
      !authoritativeInput ||
      content.disabled === true ||
      !reportsToolCallContent(resolved.state)
    ) {
      return [];
    }
    const recorded = recordedInput(content);
    return toolCallContent(
      context,
      resolved.state.toolCallId,
      "input",
      recorded.text,
      false,
      recorded.partial,
    );
  };
  if (!resolved.state.emitsActivity) return [{ kind: "ignored" }];
  if (!resolved.created) {
    // A streamed start carried no input, so what depends on it (a command
    // leaving the sandbox, the command or path an approval shows) is
    // journaled when the whole input comes, under the start that already
    // went out, on one progress line.
    const late =
      authoritativeInput && resolved.state.noticed !== true ? toolStartNotice(content) : undefined;
    const lateArgument =
      authoritativeInput && resolved.state.argumentNamed !== true
        ? toolCallArgument(context, content, resolved.state.fileChange)
        : undefined;
    if (late === undefined && lateArgument === undefined && lateLook === undefined) {
      return withoutIgnored(inputContent());
    }
    if (late !== undefined) resolved.state.noticed = true;
    if (lateArgument !== undefined) resolved.state.argumentNamed = true;
    return [
      ...inputContent(),
      event(context, {
        kind: "tool-progress",
        toolCallId: resolved.state.toolCallId,
        message: late ?? lateLook ?? "Tool is ready to run.",
        ...(lateArgument === undefined ? {} : { argument: lateArgument }),
      }),
    ];
  }
  // A streamed start's input is not yet whole; its call is named once it is.
  const argument = authoritativeInput
    ? toolCallArgument(context, content, resolved.state.fileChange)
    : undefined;
  if (argument !== undefined) resolved.state.argumentNamed = true;
  const start = event(context, {
    kind: "tool-start",
    toolCallId: resolved.state.toolCallId,
    toolName: resolved.state.toolName,
    ...(argument === undefined ? {} : { argument }),
  });
  if (content.toolName === CLAUDE_SUBAGENT_TOOL) {
    // The runtime's own subagent: shown as a child run of this thread from
    // its start. Its own tool calls each pass Octant's gate on their own.
    const task = normalized(jsonString(content.input, "description") ?? "", SUMMARY_MAX_CHARACTERS);
    // The model the call asked for, as Claude names it (an alias such as
    // "haiku" or a full id). Without one the subagent's definition or the
    // parent decides, which Claude does not report, so it stays unknown.
    const requestedModel = jsonString(content.input, "model")?.trim() ?? "";
    const modelId =
      requestedModel.length === 0 || requestedModel.length > 128
        ? undefined
        : decodeProviderModelId(requestedModel);
    return [
      start,
      ...inputContent(),
      event(context, {
        kind: "child-agent-activity",
        childAgentId: resolved.state.toolCallId,
        ...(task === undefined ? {} : { task }),
        ...(modelId === undefined ? {} : { modelId }),
        status: "starting",
        summary: "Claude started an agent.",
      }),
    ];
  }
  const notice = toolStartNotice(content);
  if (notice !== undefined) {
    resolved.state.noticed = true;
    return [
      start,
      ...inputContent(),
      event(context, {
        kind: "tool-progress",
        toolCallId: resolved.state.toolCallId,
        message: notice,
      }),
    ];
  }
  const outsideContent = OUTSIDE_CONTENT_TOOLS.get(content.toolName);
  if (outsideContent === undefined) return [start, ...inputContent()];
  // Offered only to a session the person let use Claude's own web tools.
  // Claude runs each of these itself and hands the model what came back.
  const target = outsideContentTarget(jsonString(content.input, outsideContent.targetKey));
  return [
    start,
    ...inputContent(),
    event(context, {
      kind: "outside-content-read",
      toolCallId: resolved.state.toolCallId,
      toolName: resolved.state.toolName,
      source: outsideContent.source,
      ...(target === undefined ? {} : { target }),
    }),
  ];
}

/**
 * A subagent's reply, read for the tools it calls. A web read inside a
 * subagent reaches the model just as the parent's own does, so it marks the
 * thread the same way; the child run shows what it is doing. A reply that
 * names no running `Agent` call of this session is not one Octant opened.
 */
function mapChildAssistant(
  context: ClaudeEventContext,
  message: Extract<ClaudeDecodedMessage, { readonly kind: "child-assistant" }>,
): ReadonlyArray<ClaudeMappedMessage> {
  const parent = context.toolStates.get(message.parentToolUseId);
  if (
    parent === undefined ||
    parent.toolName !== CLAUDE_SUBAGENT_TOOL ||
    parent.lifecycle !== "active"
  ) {
    return [{ kind: "ignored" }];
  }
  const results: ClaudeMappedMessage[] = [];
  for (const use of message.toolUses) {
    const toolName = normalized(use.toolName, LABEL_MAX_CHARACTERS);
    if (toolName === undefined) continue;
    results.push(
      event(context, {
        kind: "child-agent-activity",
        childAgentId: parent.toolCallId,
        status: "running",
        summary: `The agent is using ${toolName}.`,
      }),
    );
    const outsideContent = OUTSIDE_CONTENT_TOOLS.get(use.toolName);
    if (outsideContent === undefined) continue;
    const target = outsideContentTarget(jsonString(use.input, outsideContent.targetKey));
    results.push(
      event(context, {
        kind: "outside-content-read",
        toolCallId: context.makeToolCallId(),
        toolName,
        source: outsideContent.source,
        ...(target === undefined ? {} : { target }),
      }),
    );
  }
  return results.length === 0 ? [{ kind: "ignored" }] : results;
}

const CHECKLIST_STATUSES: Readonly<Record<string, "pending" | "in-progress" | "completed">> = {
  pending: "pending",
  in_progress: "in-progress",
  completed: "completed",
};

/**
 * One `task-progress` event per item of a `TodoWrite` list, in its order. An
 * item without text or with a status Claude does not document is left out
 * rather than failing the turn: Claude validates the call itself and refuses
 * it, and the next list it writes replaces this one. A closing `task-list`
 * names the positions still in the list, so a shorter list drops its old
 * last rows; an empty list clears the panel.
 */
function checklistEvents(
  context: ClaudeEventContext,
  input: { readonly [key: string]: ClaudeJsonValue },
): ReadonlyArray<ClaudeMappedMessage> {
  const todos = input.todos;
  if (!Array.isArray(todos)) return [{ kind: "ignored" }];
  const results: ClaudeMappedMessage[] = [];
  const taskIds: string[] = [];
  let position = 0;
  for (const todo of todos) {
    if (typeof todo !== "object" || todo === null || Array.isArray(todo)) continue;
    const text = jsonString(todo, "content");
    const status = CHECKLIST_STATUSES[jsonString(todo, "status") ?? ""];
    const summary = text === undefined ? undefined : normalized(text, SUMMARY_MAX_CHARACTERS);
    if (summary === undefined || status === undefined) continue;
    let taskId = context.todoTaskIds.get(position);
    if (taskId === undefined) {
      taskId = context.makeTaskId();
      context.todoTaskIds.set(position, taskId);
    }
    position += 1;
    taskIds.push(taskId);
    const running = normalized(jsonString(todo, "activeForm") ?? "", SUMMARY_MAX_CHARACTERS);
    results.push(
      event(context, {
        kind: "task-progress",
        taskId,
        status,
        summary,
        ...(running === undefined ? {} : { runningSummary: running }),
      }),
    );
  }
  // A list with items but none readable is one Claude refuses; keep the panel.
  if (results.length === 0 && todos.length > 0) return [{ kind: "ignored" }];
  return [...results, event(context, { kind: "task-list", taskIds })];
}

/**
 * The session's whole task list, one `task-progress` per task in Claude's
 * order and a closing `task-list`, as a `TodoWrite` restatement reads. Each
 * task tool call changes one task, so the panel is restated whole after each.
 */
function taskListEvents(context: ClaudeEventContext): ReadonlyArray<ClaudeMappedMessage> {
  const results: ClaudeMappedMessage[] = [];
  const taskIds: string[] = [];
  for (const task of context.taskList.ordered()) {
    const summary = normalized(task.subject, SUMMARY_MAX_CHARACTERS);
    const status = CHECKLIST_STATUSES[task.status];
    if (summary === undefined || status === undefined) continue;
    const taskId = context.taskList.panelTaskId(task.id, context.makeTaskId);
    taskIds.push(taskId);
    const running =
      task.activeForm === undefined
        ? undefined
        : normalized(task.activeForm, SUMMARY_MAX_CHARACTERS);
    results.push(
      event(context, {
        kind: "task-progress",
        taskId,
        status,
        summary,
        ...(running === undefined ? {} : { runningSummary: running }),
      }),
    );
  }
  return [...results, event(context, { kind: "task-list", taskIds })];
}

/**
 * The list Claude stored for a resumed session, shown once at the start of
 * its first turn so the panel holds the whole list before any call changes it.
 */
export function claudeStoredTaskListEvents(
  context: ClaudeEventContext,
): ReadonlyArray<ClaudeMappedMessage> {
  if (!context.taskList.takeSeed()) return [];
  // Stored state restated at session start: every event carries this mapping's
  // stamp, not the instant the work happened, so nothing may be timed by it.
  return taskListEvents(context).map((mapped) =>
    mapped.kind === "event" ? { ...mapped, event: { ...mapped.event, synthesized: true } } : mapped,
  );
}

function withoutIgnored(
  results: ReadonlyArray<ClaudeMappedMessage>,
): ReadonlyArray<ClaudeMappedMessage> {
  const meaningful = results.filter((result) => result.kind !== "ignored");
  return meaningful.length === 0 ? [{ kind: "ignored" }] : meaningful;
}

function mapAssistant(
  context: ClaudeEventContext,
  message: Extract<ClaudeDecodedMessage, { readonly kind: "assistant" }>,
): ReadonlyArray<ClaudeMappedMessage> {
  if (message.uuid !== undefined) context.lastAssistantUuid = message.uuid;
  // A block that contradicts what this turn knows of its call (the id twice
  // in one message, another tool under the id, a call already settled, an
  // edit whose file change is already recorded) is dropped, and the first
  // report stands.
  const toolUses: Extract<ClaudeAssistantContent, { readonly kind: "tool-use" }>[] = [];
  const messageToolUseIds = new Set<string>();
  for (const content of message.content) {
    if (content.kind !== "tool-use" || messageToolUseIds.has(content.toolUseId)) continue;
    messageToolUseIds.add(content.toolUseId);
    const existing = context.toolStates.get(content.toolUseId);
    const normalizedToolName = normalized(content.toolName, LABEL_MAX_CHARACTERS);
    if (
      normalizedToolName === undefined ||
      (existing !== undefined &&
        (existing.toolName !== normalizedToolName ||
          existing.disabled !== content.disabled ||
          existing.lifecycle !== "active" ||
          existing.fileChange !== undefined))
    ) {
      continue;
    }
    toolUses.push(content);
  }
  const results: ClaudeMappedMessage[] = [];
  for (const content of toolUses) {
    const editsFile =
      content.disabled !== true && (content.toolName === "Edit" || content.toolName === "Write");
    results.push(
      ...mapToolUse(context, content, true, editsFile ? fileChange(context, content) : undefined),
    );
  }
  // Figures the runtime left out, or sent in a shape this build cannot count,
  // are not reported at all rather than reported as zero.
  if (message.usage !== undefined && usageIsSafe(message.usage)) {
    context.contextTokens =
      message.usage.inputTokens +
      message.usage.cacheReadInputTokens +
      message.usage.cacheCreationInputTokens;
    // A usage report without a request time covers the whole turn so far and
    // replaces the one before it. Reporting only this call's usage left a turn
    // that ended without its result (cancelled, crashed) charged for its last
    // call alone.
    context.callUsage.set(message.messageId, message.usage);
    results.push(usageEvent(context, turnUsageSoFar(context.callUsage)));
  }
  if (message.error !== undefined) {
    const classified = assistantErrorFailure(message.error);
    results.push(terminal(context, { kind: "failed", failure: classified }));
  }
  return withoutIgnored(results);
}

/**
 * Claude's structured assistant-error codes are the only signal allowed to
 * classify the stop: `rate_limit` and `overloaded` are temporary limits,
 * `billing_error` is an account credit or plan problem no waiting resolves.
 */
function assistantErrorFailure(error: string): ProviderFailure {
  switch (error) {
    case "authentication_failed":
    case "oauth_org_not_allowed":
      return { category: "unauthenticated", message: "Claude authentication is required." };
    case "billing_error":
      return {
        category: "provider-failed",
        message: "Claude reported a billing problem on this account.",
        usageLimit: { kind: "billing" },
      };
    case "rate_limit":
    case "overloaded":
      return {
        category: "rate-limited",
        message: "Claude is temporarily rate limited.",
        usageLimit: { kind: "temporary" },
      };
    default:
      return { category: "provider-failed", message: "Claude execution failed." };
  }
}

function mapToolResults(
  context: ClaudeEventContext,
  message: Extract<ClaudeDecodedMessage, { readonly kind: "tool-results" }>,
): ReadonlyArray<ClaudeMappedMessage> {
  endAgentMessage(context);
  // A result for a call this turn never saw, one already settled, or one named
  // twice in a message settles nothing and is dropped; the rest still land.
  const providerToolUseIds = new Set<string>();
  const states = message.results.flatMap((result) => {
    const state = context.toolStates.get(result.toolUseId);
    if (
      state === undefined ||
      state.lifecycle !== "active" ||
      providerToolUseIds.has(result.toolUseId)
    ) {
      return [];
    }
    providerToolUseIds.add(result.toolUseId);
    return [{ result, state }];
  });
  // Plan withheld the file tools, so a write the runtime says succeeded is a
  // change made in a read-only session. That is never passed over.
  if (states.some(({ state, result }) => state.disabled === true && !result.isError)) {
    return [failure("Claude reported success for a disabled tool.")];
  }
  const results: ClaudeMappedMessage[] = [];
  for (const pair of states) {
    const state = pair.state;
    state.lifecycle = "terminal";
    if (isClaudeTaskTool(state.toolName)) {
      if (
        !pair.result.isError &&
        context.taskList.apply(state.toolName, state.taskInput, pair.result.taskOutput)
      ) {
        results.push(...taskListEvents(context));
      }
      continue;
    }
    if (!state.emitsActivity) continue;
    if (pair.result.text !== undefined && reportsToolCallContent(state)) {
      results.push(
        ...toolCallContent(
          context,
          state.toolCallId,
          "output",
          pair.result.text,
          pair.result.textTruncated === true,
        ),
      );
    }
    if (state.toolName === CLAUDE_SUBAGENT_TOOL) {
      results.push(
        event(context, {
          kind: "child-agent-activity",
          childAgentId: state.toolCallId,
          status: pair.result.isError ? "failed" : "completed",
          summary: pair.result.isError ? "The agent failed." : "The agent finished.",
        }),
      );
    }
    if (pair.result.isError && state.answeredByOctant !== true) {
      results.push(
        event(context, {
          kind: "tool-failure",
          toolCallId: state.toolCallId,
          message:
            state.disabled === true
              ? TOOL_FAILED
              : claudeToolFailure({
                  toolName: state.toolName,
                  text: pair.result.text,
                  fileTool: CLAUDE_FILE_TOOLS.has(state.toolName),
                }),
        }),
      );
      continue;
    }
    if (state.fileChange?.kind === "outside") {
      results.push(
        event(context, {
          kind: "tool-success",
          toolCallId: state.toolCallId,
          summary: state.fileChange.successSummary,
        }),
      );
      continue;
    }
    if (state.fileChange !== undefined) {
      results.push(
        event(context, {
          kind: "file-change",
          path: state.fileChange.path,
          change: state.fileChange.change,
        }),
        event(context, { kind: "diff", diff: state.fileChange.diff }),
        event(context, {
          kind: "tool-success",
          toolCallId: state.toolCallId,
          summary: state.fileChange.successSummary,
        }),
      );
      continue;
    }
    const published = state.toolName === "Artifact" ? pair.result.publishedPage : undefined;
    const forgeReferences = forgeReferencesOf(state, pair.result.text);
    results.push(
      event(context, {
        kind: "tool-success",
        toolCallId: state.toolCallId,
        ...(forgeReferences === undefined ? {} : { forgeReferences }),
        summary:
          published !== undefined
            ? "Published to claude.ai."
            : state.answeredByOctant === true
              ? "Octant answered from this thread's wake-ups."
              : (state.looksAt ?? "Tool completed."),
        ...(published === undefined ? {} : { published }),
      }),
    );
  }
  return withoutIgnored(results);
}

function taskMessageShapeIsValid(
  message: Extract<ClaudeDecodedMessage, { readonly kind: "task" }>,
): boolean {
  switch (message.subtype) {
    case "task_started":
      return (
        message.status === undefined &&
        typeof message.description === "string" &&
        message.summary === undefined &&
        message.usage === undefined
      );
    case "task_progress":
      return message.status === undefined && typeof message.description === "string";
    case "task_notification":
      return (
        typeof message.status === "string" &&
        message.description === undefined &&
        typeof message.summary === "string"
      );
    case "task_updated":
      return message.summary === undefined && message.usage === undefined;
    default:
      return false;
  }
}

function normalizedTaskStatus(
  lifecycle: ClaudeTaskState["lifecycle"],
): "pending" | "in-progress" | "completed" | "failed" {
  if (lifecycle === "completed" || lifecycle === "failed") return lifecycle;
  return lifecycle === "running" ? "in-progress" : "pending";
}

function mapTask(
  context: ClaudeEventContext,
  message: Extract<ClaudeDecodedMessage, { readonly kind: "task" }>,
): ReadonlyArray<ClaudeMappedMessage> {
  // A task frame that does not follow from what this turn knows of the task
  // (an unknown task, a second start, an update after it ended) is dropped.
  if (!taskMessageShapeIsValid(message)) {
    return [{ kind: "ignored" }];
  }
  const existing = context.taskIds.get(message.taskId);
  const providedSummary = normalized(
    message.summary ?? message.description ?? "",
    SUMMARY_MAX_CHARACTERS,
  );
  let next: ClaudeTaskState | undefined;
  if (message.subtype === "task_started") {
    if (existing !== undefined || providedSummary === undefined) {
      return [{ kind: "ignored" }];
    }
    let workflow: ClaudeTaskState["workflow"];
    if (message.workflow !== undefined) {
      // A workflow's task names the `Workflow` call that started it; one that
      // names no such call of this session is not one Octant opened.
      const call =
        message.toolUseId === undefined ? undefined : context.toolStates.get(message.toolUseId);
      if (call === undefined || call.toolName !== CLAUDE_WORKFLOW_TOOL) {
        return [{ kind: "ignored" }];
      }
      workflow = { childAgentId: call.toolCallId, shownAgents: new Map() };
    }
    next = {
      taskId: context.makeTaskId(),
      lifecycle: "running",
      lastSubtype: message.subtype,
      summary: providedSummary,
      ...(workflow === undefined ? {} : { workflow }),
    };
  } else {
    if (existing === undefined) {
      return [{ kind: "ignored" }];
    }
    const summary = providedSummary ?? existing.summary;
    if (existing.lifecycle === "completed" || existing.lifecycle === "failed") {
      return [{ kind: "ignored" }];
    }
    if (message.subtype === "task_progress") {
      if (existing.lifecycle !== "running") {
        return [{ kind: "ignored" }];
      }
      next = { ...existing, lastSubtype: message.subtype, summary };
    } else if (message.subtype === "task_notification") {
      next = {
        ...existing,
        lifecycle: message.status === "completed" ? "completed" : "failed",
        lastSubtype: message.subtype,
        summary,
      };
    } else {
      let lifecycle: ClaudeTaskState["lifecycle"] = existing.lifecycle;
      switch (message.status) {
        case undefined:
          break;
        case "running":
          lifecycle = "running";
          break;
        case "paused":
          if (existing.lifecycle !== "running") {
            return [{ kind: "ignored" }];
          }
          lifecycle = "paused";
          break;
        case "pending":
          if (existing.lifecycle !== "pending") {
            return [{ kind: "ignored" }];
          }
          break;
        case "completed":
          lifecycle = "completed";
          break;
        case "failed":
        case "killed":
          lifecycle = "failed";
          break;
        // A status a newer runtime added says nothing this build can show;
        // the task keeps the state it had.
        default:
          break;
      }
      next = { ...existing, lifecycle, lastSubtype: message.subtype, summary };
    }
  }
  if (message.workflow?.agents !== undefined && next.workflow === undefined) {
    return [{ kind: "ignored" }];
  }
  context.taskIds.set(message.taskId, next);
  if (message.subtype === "task_started" && message.toolUseId !== undefined) {
    const parent = context.toolStates.get(message.toolUseId);
    if (parent?.toolName === CLAUDE_SUBAGENT_TOOL) {
      context.subagentTaskIds.set(parent.toolCallId, message.taskId);
    }
  }
  const progress = event(context, {
    kind: "task-progress",
    taskId: next.taskId,
    status: normalizedTaskStatus(next.lifecycle),
    summary: next.summary,
  });
  const childAgentId =
    message.subtype === "task_notification"
      ? [...context.subagentTaskIds].find(([, taskId]) => taskId === message.taskId)?.[0]
      : undefined;
  if (childAgentId === undefined) {
    return [progress, ...workflowChildActivity(context, message, existing, next)];
  }
  // The subagent's closing report and the total tokens Claude counted for it.
  // Claude reports no input/output split, so only the total is carried. The
  // report reaches the person only; the parent already holds it as the tool
  // result Claude itself returned.
  const finalSummary = boundedChildFinalSummary(message.summary);
  const usage =
    message.usage === undefined || !taskUsageIsSafe(message.usage)
      ? undefined
      : reportedChildUsage({ totalTokens: message.usage.totalTokens });
  return [
    progress,
    event(context, {
      kind: "child-agent-activity",
      childAgentId,
      status: next.lifecycle === "completed" ? "completed" : "failed",
      summary: next.lifecycle === "completed" ? "The agent finished." : "The agent failed.",
      ...(finalSummary === undefined ? {} : { finalSummary }),
      ...(usage === undefined ? {} : { usage }),
    }),
    ...workflowChildActivity(context, message, existing, next),
  ];
}

const WORKFLOW_AGENT_STATUS: Readonly<
  Record<ClaudeWorkflowAgent["state"], "running" | "completed" | "failed">
> = { start: "running", progress: "running", done: "completed", error: "failed" };

/**
 * A workflow shown as child runs under its `Workflow` call: the workflow
 * itself is the call's child, and each agent it starts is a child of the
 * workflow, through the same display a subagent `Agent` starts. Each agent's
 * tool calls reach Octant's gate on their own, at the thread's level.
 */
function workflowChildActivity(
  context: ClaudeEventContext,
  message: Extract<ClaudeDecodedMessage, { readonly kind: "task" }>,
  previous: ClaudeTaskState | undefined,
  next: ClaudeTaskState,
): ReadonlyArray<ClaudeMappedMessage> {
  const workflow = next.workflow;
  if (workflow === undefined) return [];
  const results: ClaudeMappedMessage[] = [];
  if (message.subtype === "task_started") {
    const task = normalized(message.workflow?.name ?? next.summary, SUMMARY_MAX_CHARACTERS);
    results.push(
      event(context, {
        kind: "child-agent-activity",
        childAgentId: workflow.childAgentId,
        ...(task === undefined ? {} : { task }),
        status: "starting",
        summary: "Claude started a workflow.",
      }),
    );
  }
  for (const agent of message.workflow?.agents ?? []) {
    const lastToolName =
      agent.lastToolName === undefined
        ? undefined
        : normalized(agent.lastToolName, LABEL_MAX_CHARACTERS);
    const shown = `${agent.state}\u0000${lastToolName ?? ""}`;
    if (workflow.shownAgents.get(agent.index) === shown) continue;
    workflow.shownAgents.set(agent.index, shown);
    const status = WORKFLOW_AGENT_STATUS[agent.state];
    const task = normalized(agent.label, SUMMARY_MAX_CHARACTERS);
    results.push(
      event(context, {
        kind: "child-agent-activity",
        childAgentId: `${workflow.childAgentId}:agent-${agent.index}`,
        parentChildAgentId: workflow.childAgentId,
        ...(task === undefined ? {} : { task }),
        status,
        summary:
          status === "completed"
            ? "The workflow agent finished."
            : status === "failed"
              ? "The workflow agent failed."
              : lastToolName === undefined
                ? "The workflow agent is working."
                : `The workflow agent is using ${lastToolName}.`,
      }),
    );
  }
  const ended =
    (next.lifecycle === "completed" || next.lifecycle === "failed") &&
    previous !== undefined &&
    previous.lifecycle !== "completed" &&
    previous.lifecycle !== "failed";
  if (ended) {
    results.push(
      event(context, {
        kind: "child-agent-activity",
        childAgentId: workflow.childAgentId,
        status: next.lifecycle === "completed" ? "completed" : "failed",
        summary:
          next.lifecycle === "completed"
            ? "The workflow finished."
            : "The workflow did not finish.",
      }),
    );
  }
  return results;
}

/**
 * Claude's own window facts, normalized. A message that names no window is
 * dropped rather than reported under an invented name: only the provider
 * decides what a window covers.
 */
function rateLimitWindowEvent(
  context: ClaudeEventContext,
  message: Extract<ClaudeDecodedMessage, { readonly kind: "rate-limit" }>,
): ClaudeMappedMessage | undefined {
  const window = normalized(message.rateLimitType ?? "", LABEL_MAX_CHARACTERS);
  if (window === undefined || window.length === 0) return undefined;
  const utilization = message.utilization;
  const resetsAt = resetTimestamp(message.resetsAt);
  const overage = rateLimitOverage(message);
  return event(context, {
    kind: "rate-limit-window",
    window,
    status:
      message.status === "rejected"
        ? "exhausted"
        : message.status === "allowed_warning"
          ? "warning"
          : "allowed",
    ...(utilization === undefined || !Number.isFinite(utilization) || utilization < 0
      ? {}
      : { utilization: Math.min(utilization, 1) }),
    ...(resetsAt === undefined ? {} : { resetsAt }),
    ...(overage === undefined ? {} : { overage }),
  });
}

function rateLimitOverage(message: Extract<ClaudeDecodedMessage, { readonly kind: "rate-limit" }>):
  | {
      readonly status: "allowed" | "warning" | "exhausted";
      readonly inUse?: boolean;
      readonly resetsAt?: UtcTimestamp;
      readonly disabledReason?: string;
    }
  | undefined {
  if (message.overageStatus === undefined) return undefined;
  const resetsAt = resetTimestamp(message.overageResetsAt);
  return {
    status:
      message.overageStatus === "rejected"
        ? "exhausted"
        : message.overageStatus === "allowed_warning"
          ? "warning"
          : "allowed",
    ...(message.overageInUse === true ? { inUse: true } : {}),
    ...(resetsAt === undefined ? {} : { resetsAt }),
    ...(message.overageDisabledReason === undefined
      ? {}
      : { disabledReason: message.overageDisabledReason.slice(0, 64) }),
  };
}

/** Claude reports a reset instant in seconds or milliseconds; both are accepted. */
function resetTimestamp(
  resetsAt: number | undefined,
): ProviderRuntimeEvent["occurredAt"] | undefined {
  if (resetsAt === undefined || !Number.isFinite(resetsAt) || resetsAt <= 0) return undefined;
  const absolute = resetsAt < 10_000_000_000 ? resetsAt * 1_000 : resetsAt;
  const at = new Date(absolute);
  return Number.isNaN(at.getTime())
    ? undefined
    : (at.toISOString() as ProviderRuntimeEvent["occurredAt"]);
}

function retryAfterMs(
  context: ClaudeEventContext,
  resetsAt: number | undefined,
): number | undefined {
  if (resetsAt === undefined || !Number.isFinite(resetsAt) || resetsAt < 0) return undefined;
  const occurredAt = Date.parse(context.occurredAt);
  if (!Number.isFinite(occurredAt)) return undefined;
  const absolute = resetsAt < 10_000_000_000 ? resetsAt * 1_000 : resetsAt;
  const remaining = Math.ceil(absolute - occurredAt);
  if (remaining <= 0) return undefined;
  return Math.min(remaining, MAX_RETRY_AFTER_MS);
}

function mapResult(
  context: ClaudeEventContext,
  message: Extract<ClaudeDecodedMessage, { readonly kind: "result" }>,
): ReadonlyArray<ClaudeMappedMessage> {
  // Plan withheld the file tools; a turn that ends well while a withheld write
  // was never refused is not passed over.
  if (
    message.outcome === "success" &&
    [...context.toolStates.values()].some(
      (state) => state.disabled === true && state.lifecycle === "active",
    )
  ) {
    return [failure("Claude did not report a refusal for a disabled tool.")];
  }
  // The result's figures replace the turn's running total, so ones this build
  // cannot count leave that total standing instead of zeroing it.
  //
  // Claude's price for the turn is read apart from those figures: a turn whose
  // cost went unreported was not counted towards the person's spend ceiling.
  // A usage event cannot state a cost without token counts, so the cost goes
  // out on the total the turn's own calls already reported, restated. With no
  // call counted there is no honest figure to put it on and it is left out.
  const costStands =
    message.costUsd !== undefined &&
    Number.isFinite(message.costUsd) &&
    message.costUsd >= 0 &&
    context.callUsage.size > 0;
  const results: ClaudeMappedMessage[] =
    message.usage !== undefined && usageIsSafe(message.usage)
      ? [
          usageEvent(
            context,
            message.usage,
            message.durationMs,
            message.costUsd,
            message.contextBreakdown,
          ),
        ]
      : costStands
        ? [
            usageEvent(
              context,
              turnUsageSoFar(context.callUsage),
              message.durationMs,
              message.costUsd,
            ),
          ]
        : [];
  if (message.outcome === "success") {
    const stop = outputStopReason(message.stopReason);
    results.push(
      terminal(context, {
        kind: "completed",
        resumeCursor: { driverKind: "claude", value: context.claudeSessionId },
        ...(stop === undefined ? {} : { stopReason: stop }),
        ...(context.lastAssistantUuid === undefined
          ? {}
          : { nativeAnchor: context.lastAssistantUuid }),
      }),
    );
    return results;
  }
  if (
    message.terminalReason === "aborted_streaming" ||
    message.terminalReason === "aborted_tools"
  ) {
    results.push(
      terminal(context, {
        kind: "interrupted",
        message: "Claude execution was interrupted.",
      }),
    );
    return results;
  }
  const providerFailure: ProviderFailure =
    message.permissionDenials.length > 0
      ? { category: "unauthorized", message: "Claude tool execution was denied." }
      : message.terminalReason === "blocking_limit"
        ? {
            category: "rate-limited",
            message: "Claude's usage allowance is exhausted.",
            usageLimit: { kind: "exhausted" },
          }
        : message.terminalReason === "rapid_refill_breaker"
          ? {
              category: "rate-limited",
              message: "Claude is temporarily rate limited.",
              usageLimit: { kind: "temporary" },
            }
          : { category: "provider-failed", message: "Claude execution failed." };
  results.push(terminal(context, { kind: "failed", failure: providerFailure }));
  return results;
}

function mapStreamEvent(
  context: ClaudeEventContext,
  message: Extract<ClaudeDecodedMessage, { readonly kind: "stream-event" }>,
): ReadonlyArray<ClaudeMappedMessage> {
  switch (message.event.kind) {
    case "text-delta":
      return agentText(context, message.event.text);
    case "reasoning-delta":
      return streamedEvents(context, "reasoning-delta", message.event.text);
    case "content-start":
      return message.event.content.kind === "tool-use"
        ? mapToolUse(context, message.event.content, false)
        : [{ kind: "ignored" }];
    case "message-start":
    case "message-delta":
      return [{ kind: "ignored" }];
    // A tool call's input streams for minutes with nothing to show; the
    // runner's idle clock would read that as a dead session.
    case "ping":
    case "tool-input-delta":
      return livenessEvents(context);
    case "message-stop":
    case "reasoning-signature":
    case "citation-delta":
    case "compaction-delta":
    case "content-stop":
      return [{ kind: "ignored" }];
  }
}

export function mapClaudeMessage(
  context: ClaudeEventContext,
  message: ClaudeDecodedMessage,
): ReadonlyArray<ClaudeMappedMessage> {
  const decoded = message as unknown as { readonly kind?: unknown; readonly sessionId?: unknown };
  if (decoded.kind === "ignored") return [{ kind: "ignored" }];
  // A message kind this mapper does not know, one for another session, and
  // one that follows the turn's end are each dropped: none is applied to this
  // turn, and none is a reason to end it.
  if (
    typeof decoded.kind !== "string" ||
    !DECODED_MESSAGE_KINDS.has(decoded.kind) ||
    typeof decoded.sessionId !== "string" ||
    decoded.sessionId !== context.claudeSessionId ||
    context.terminal
  ) {
    return [{ kind: "ignored" }];
  }
  switch (message.kind) {
    case "initialized":
      return message.projectRoot === context.projectRoot
        ? [{ kind: "ignored" }]
        : [failure("Claude initialization did not match the active Project.")];
    case "assistant":
      return mapAssistant(context, message);
    case "stream-event":
      return mapStreamEvent(context, message);
    case "tool-results":
      return mapToolResults(context, message);
    case "result":
      return mapResult(context, message);
    case "tool-progress": {
      const state =
        context.toolStates.get(message.toolUseId) ??
        (message.parentToolUseId === undefined
          ? undefined
          : context.toolStates.get(message.parentToolUseId));
      if (
        state === undefined ||
        state.toolName !== normalized(message.toolName, LABEL_MAX_CHARACTERS) ||
        state.lifecycle !== "active"
      ) {
        return [{ kind: "ignored" }];
      }
      const results: ClaudeMappedMessage[] = [];
      if (state.emitsActivity) {
        results.push(
          event(context, {
            kind: "tool-progress",
            toolCallId: state.toolCallId,
            message: state.looksAt ?? "Tool is running.",
          }),
        );
      }
      return withoutIgnored(results);
    }
    case "review-denied": {
      // The call's own row is the one this turn already opened for it; a
      // refusal for a call this turn never started names no row.
      const state = context.toolStates.get(message.toolUseId);
      const reason = message.reason === undefined ? undefined : normalized(message.reason, 280);
      return [
        event(context, {
          kind: "review-verdict",
          verdict: "deny",
          ...(state === undefined ? {} : { toolCallId: state.toolCallId }),
          ...(state === undefined ? {} : { argument: state.toolName }),
          ...(reason === undefined ? {} : { reason }),
        }),
      ];
    }
    case "tool-summary":
    // The driver reads the runtime's state itself; it carries nothing to show.
    case "session-state":
    case "notification":
    // The driver fails the session itself as a stale resume.
    case "code-mode-resume-refused":
      return [{ kind: "ignored" }];
    case "retry": {
      // The runtime counts retries after the first request; the row counts
      // attempts, the first request included. A runtime past the row's
      // bounds is clamped, never dropped: the turn is still waiting on it.
      const maxAttempts = Math.min(message.maxRetries + 1, MAX_RETRY_ATTEMPTS);
      return [
        event(context, {
          kind: "retrying",
          attempt: Math.min(message.retryNumber + 1, maxAttempts),
          maxAttempts,
          delayMs: Math.min(Math.round(message.delayMs), MAX_RETRY_AFTER_MS),
          reason: message.rateLimited ? "rate-limited" : "unavailable",
        }),
      ];
    }
    case "task":
      return mapTask(context, message);
    case "child-assistant":
      return mapChildAssistant(context, message);
    case "rate-limit": {
      // Every rate-limit message says how much of a window is spent, not only
      // the ones that reject a turn. Passing the window through is what lets a
      // thread warn before the limit lands instead of after.
      const results: ClaudeMappedMessage[] = [];
      const window = rateLimitWindowEvent(context, message);
      if (window !== undefined) results.push(window);
      if (message.status !== "rejected") return withoutIgnored(results);
      const retry = retryAfterMs(context, message.resetsAt);
      const resetsAt = resetTimestamp(message.resetsAt);
      results.push(
        terminal(context, {
          kind: "failed",
          failure: {
            category: "rate-limited",
            message: "Claude is temporarily rate limited.",
            ...(retry === undefined ? {} : { retryAfterMs: retry }),
            usageLimit: {
              kind: "temporary",
              ...(resetsAt === undefined ? {} : { resetsAt }),
            },
          },
        }),
      );
      return results;
    }
    case "authentication":
      return message.failed
        ? [
            terminal(context, {
              kind: "failed",
              failure: {
                category: "unauthenticated",
                message: "Claude authentication is required.",
              },
            }),
          ]
        : [{ kind: "ignored" }];
    case "status":
      return [{ kind: "ignored" }];
    // The driver records the list on the provider's observation.
    case "commands-changed":
      return [{ kind: "ignored" }];
    case "compaction":
      // A compacted session keeps a summary and, at most, the messages the
      // boundary lists as preserved (`compact_metadata.preserved_messages` on
      // `SDKCompactBoundaryMessage`), so how much of the earlier prompts
      // survives is Claude Code's own choice. The turn runner that sees this
      // event says so for the rest of the turn.
      // The last request's fill is the window before the cut. Until the next
      // request measures it, the window holds what the runtime says survived,
      // or an unknown amount; a stale pre-compaction figure would show it full.
      if (message.postTokens === undefined) delete context.contextTokens;
      else context.contextTokens = message.postTokens;
      return [
        event(context, {
          kind: "context-compacted",
          trigger:
            message.trigger === "manual" && context.compactionRequested === true
              ? "requested"
              : "automatic",
          tokensBefore: message.preTokens,
          ...(message.postTokens === undefined ? {} : { tokensAfter: message.postTokens }),
        }),
      ];
    case "ignored":
      return [{ kind: "ignored" }];
    default:
      return [{ kind: "ignored" }];
  }
}

function canonicalJson(value: unknown, seen: Set<object>, depth = 0): string | undefined {
  if (depth > 16) return undefined;
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : undefined;
  if (typeof value !== "object") return undefined;
  if (seen.has(value)) return undefined;
  seen.add(value);
  let result: string | undefined;
  if (Array.isArray(value)) {
    const items = value.map((entry) => canonicalJson(entry, seen, depth + 1));
    result = items.some((entry) => entry === undefined) ? undefined : `[${items.join(",")}]`;
  } else {
    const entries: string[] = [];
    for (const key of Object.keys(value).sort()) {
      const encoded = canonicalJson((value as Record<string, unknown>)[key], seen, depth + 1);
      if (encoded === undefined) {
        result = undefined;
        break;
      }
      entries.push(`${JSON.stringify(key)}:${encoded}`);
    }
    if (entries.length === Object.keys(value).length) result = `{${entries.join(",")}}`;
  }
  seen.delete(value);
  return result;
}

function inputDigest(input: Readonly<Record<string, unknown>>): string | undefined {
  const canonical = canonicalJson(input, new Set());
  if (canonical === undefined || canonical.length > DIGEST_INPUT_MAX_CHARACTERS) return undefined;
  return createHash("sha256").update(canonical).digest("hex");
}

function correlatedRequestId(
  context: ClaudeEventContext,
  correlation: Omit<ClaudeRequestCorrelation, "requestId">,
):
  | { readonly kind: "request-id"; readonly requestId: string }
  | Extract<ClaudeMappedMessage, { readonly kind: "failure" }> {
  const existing = context.requestIds.get(correlation.providerToolUseId);
  if (existing !== undefined) {
    if (
      existing.kind !== correlation.kind ||
      existing.toolName !== correlation.toolName ||
      existing.providerSessionId !== correlation.providerSessionId ||
      existing.providerToolUseId !== correlation.providerToolUseId ||
      existing.inputDigest !== correlation.inputDigest
    ) {
      return failure("Claude callback did not match its original correlation tuple.");
    }
    return { kind: "request-id", requestId: existing.requestId };
  }
  const requestId = context.makeRequestId();
  context.requestIds.set(correlation.providerToolUseId, { ...correlation, requestId });
  return { kind: "request-id", requestId };
}

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function mapQuestion(
  context: ClaudeEventContext,
  request: ClaudeToolRequest,
  digest: string,
  toolName: string,
): ClaudeMappedMessage {
  const questions = request.input.questions;
  if (!Array.isArray(questions) || questions.length === 0 || questions.length > MAX_QUESTIONS) {
    return failure("Claude returned an unsupported user question.", "unsupported");
  }
  const read = questions.flatMap((value): ReadonlyArray<ProviderQuestion> => {
    const question = record(value);
    const rawOptions = question?.options;
    if (typeof question?.question !== "string" || !Array.isArray(rawOptions)) return [];
    const options = rawOptions.flatMap((optionValue) => {
      const option = record(optionValue);
      if (typeof option?.label !== "string") return [];
      return [
        {
          label: option.label,
          ...(typeof option.description === "string" ? { description: option.description } : {}),
        },
      ];
    });
    if (options.length !== rawOptions.length) return [];
    return [
      {
        ...(typeof question.header === "string" ? { header: question.header } : {}),
        prompt: question.question,
        options,
        multiple: question.multiSelect === true,
        // Claude Code offers a written answer beside every question's choices.
        allowCustom: true,
      },
    ];
  });
  const asked = read.length === questions.length ? providerQuestionnaire(read) : undefined;
  if (asked === undefined) {
    return failure("Claude returned an unsupported user question.", "unsupported");
  }
  const correlated = correlatedRequestId(context, {
    kind: "question",
    toolName,
    providerSessionId: context.claudeSessionId,
    providerToolUseId: request.toolUseId,
    inputDigest: digest,
  });
  if (correlated.kind === "failure") return correlated;
  const normalizedRequestId = correlated.requestId;
  // The whole set is one questionnaire under the callback's own request
  // identity, answered once: Claude takes every answer in one decision.
  const events = [
    mappedEvent(context, {
      kind: "user-input-request",
      requestId: normalizedRequestId,
      prompt: asked.prompt,
      options: [],
      questionnaire: asked.questionnaire,
    }),
  ];
  return {
    kind: "question",
    request: {
      kind: "question",
      requestId: normalizedRequestId,
      providerSessionId: context.claudeSessionId,
      providerToolUseId: request.toolUseId,
      inputDigest: digest,
      events,
      questionnaire: asked,
    },
  };
}

/**
 * What the prompt is about, from the tool's own input and nothing else: the
 * checkout-relative path a file tool names, or the command a shell tool would
 * run, on one line and bounded. A path outside the checkout yields nothing
 * (the hook refuses it anyway), and the runtime's own title, display name,
 * blocked path, and request id never cross. The runtime still redacts
 * secrets and the checkout root from the text before it is journaled.
 */
/** Redacts secret-shaped literals in runtime-composed text before logging or display. */
export function redactClaudeSecrets(value: string): string {
  let redacted = value;
  for (let pass = 0; pass < 5; pass += 1) {
    SECRET_SHAPED.lastIndex = 0;
    if (!SECRET_SHAPED.test(redacted)) break;
    redacted = redacted.replaceAll(SECRET_SHAPED, "[redacted]");
  }
  return redacted;
}

function approvalTarget(
  context: ClaudeEventContext,
  request: ClaudeToolRequest,
): string | undefined {
  const input = request.input;
  if (CLAUDE_COMMAND_TOOLS.has(request.toolName) || request.toolName === "REPL") {
    const raw = request.toolName === "REPL" ? input.code : input.command;
    if (typeof raw !== "string") return undefined;
    const line = redactClaudeSecrets(raw.replace(/\s+/g, " "));
    return normalized(
      line,
      request.toolName === "REPL"
        ? REPL_APPROVAL_TARGET_MAX_CHARACTERS
        : APPROVAL_TARGET_MAX_CHARACTERS,
    );
  }
  const path =
    typeof input.file_path === "string"
      ? input.file_path
      : typeof input.path === "string"
        ? input.path
        : undefined;
  if (path === undefined) return undefined;
  const relativePath = confinedRelativePath(context, path);
  return relativePath === undefined
    ? undefined
    : normalized(relativePath, APPROVAL_TARGET_MAX_CHARACTERS);
}

/**
 * What approving a Claude artifact publish does. A `url` makes the publish
 * replace a page already on the account, which may be shared with other
 * people, so the prompt names that page rather than reading like a new one.
 */
function artifactApprovalDescription(
  target: string | undefined,
  input: ClaudeToolRequest["input"],
): string {
  const replaced =
    typeof input.url === "string"
      ? normalized(input.url, APPROVAL_TARGET_MAX_CHARACTERS)
      : undefined;
  const replacing =
    replaced === undefined
      ? ""
      : `, replacing the page at ${replaced}${input.force === true ? " even if it changed since" : ""}`;
  const action = typeof input.action === "string" ? input.action : "publish";
  if (action === "read" || action === "list" || action === "quickstart") {
    return `Claude asks to ${action} Claude artifacts on your claude.ai account.`;
  }
  if (action !== "publish") {
    return `Claude asks to ${normalized(action, LABEL_MAX_CHARACTERS)} a page on your claude.ai account${replaced === undefined ? "" : ` (${replaced})`}.`;
  }
  // A publish from a type with no local file sends what Claude made in the
  // turn, not a file from this computer.
  if (target === undefined && typeof input.file_path !== "string") {
    return `Publish a page Claude made to your claude.ai account${replacing}.`;
  }
  return `Publish ${target ?? "a Project file"} to your claude.ai account${replacing}. It leaves this computer.`;
}

/**
 * The plan an `ExitPlanMode` call hands over, bounded: the call's own text
 * where the runtime puts it there, else what Claude wrote just before the
 * call. A reply of one line ("The plan is ready.") names no steps, so it is
 * no plan.
 */
export function claudeHandedOverPlan(
  context: ClaudeEventContext,
  input: ClaudeToolRequest["input"],
): string | undefined {
  const given = typeof input.plan === "string" ? input.plan.trim() : "";
  const written = context.agentText?.latest.trim() ?? "";
  const plan = given.length > 0 ? given : written.includes("\n") ? written : "";
  return plan.length === 0
    ? undefined
    : Array.from(plan).slice(0, MAX_PROVIDER_PLAN_CHARACTERS).join("");
}

/** Claude Code's own plan-mode calls, read as the level change they ask for. */
function claudeLevelChangeRequest(
  context: ClaudeEventContext,
  request: ClaudeToolRequest,
): ProviderLevelChangeRequest | undefined {
  if (request.toolName === "EnterPlanMode") return { kind: "enter-plan" };
  if (request.toolName !== CLAUDE_PLAN_EXIT_TOOL) return undefined;
  const plan = claudeHandedOverPlan(context, request.input);
  return plan === undefined ? { kind: "exit-plan" } : { kind: "exit-plan", plan };
}

export function mapClaudeToolRequest(
  context: ClaudeEventContext,
  request: ClaudeToolRequest,
): ClaudeMappedMessage {
  if (context.terminal) return failure("Claude requested input after the terminal message.");
  const digest = inputDigest(request.input);
  if (digest === undefined) return failure("Claude returned invalid tool input metadata.");
  const toolName = normalized(request.toolName, LABEL_MAX_CHARACTERS);
  if (toolName === undefined) return failure("Claude returned invalid approval metadata.");
  if (request.toolName === "AskUserQuestion") {
    return mapQuestion(context, request, digest, toolName);
  }
  const correlated = correlatedRequestId(context, {
    kind: "approval",
    toolName,
    providerSessionId: context.claudeSessionId,
    providerToolUseId: request.toolUseId,
    inputDigest: digest,
  });
  if (correlated.kind === "failure") return correlated;
  const normalizedRequestId = correlated.requestId;
  const target = approvalTarget(context, request);
  // The same normalized id the tool's row carries, so the wait is billed to
  // that call alone; a request whose call never opened a row gets none.
  const stepId = claudeToolUseStepId(context, request.toolUseId, request.toolName);
  const levelChange = claudeLevelChangeRequest(context, request);
  if (levelChange !== undefined) {
    return {
      kind: "approval",
      request: {
        kind: "approval",
        requestId: normalizedRequestId,
        providerSessionId: context.claudeSessionId,
        providerToolUseId: request.toolUseId,
        inputDigest: digest,
        toolName,
        event: mappedEvent(context, {
          kind: "approval-request",
          requestId: normalizedRequestId,
          // The person's words for the ask, never the runtime's tool name: a
          // list that shows a request without its card shows these.
          action: levelChange.kind === "enter-plan" ? "Plan first" : "Approve the plan",
          ...(stepId === undefined ? {} : { toolCallId: stepId }),
          description:
            levelChange.kind === "enter-plan"
              ? "Claude wants to plan before it changes anything."
              : levelChange.plan === undefined
                ? "Claude is ready to start, but did not write its plan down. Keep planning to ask for it."
                : "Start on this plan?",
          levelChange,
        }),
      },
    };
  }
  const requestEvent = mappedEvent(context, {
    kind: "approval-request",
    requestId: normalizedRequestId,
    action: toolName,
    ...(stepId === undefined ? {} : { toolCallId: stepId }),
    // A person can only judge a prompt that says what it is for. "Claude
    // requests permission to use Edit." was approved blind every time.
    description:
      request.toolName === "Artifact"
        ? artifactApprovalDescription(target, request.input)
        : target === undefined
          ? `Claude requests permission to use ${toolName}.`
          : request.toolName === "Bash" && request.input.dangerouslyDisableSandbox === true
            ? // Claude retries a command its sandbox stopped (a push that
              // needs `~/.ssh`, a `gh` call that needs its config) outside
              // it; the person is told before it runs with their own access.
              `${toolName} outside the sandbox · ${target}`
            : `${toolName} · ${target}`,
  });
  return {
    kind: "approval",
    request: {
      kind: "approval",
      requestId: normalizedRequestId,
      providerSessionId: context.claudeSessionId,
      providerToolUseId: request.toolUseId,
      inputDigest: digest,
      toolName,
      event: requestEvent,
    },
  };
}
