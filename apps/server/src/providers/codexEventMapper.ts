import type {
  CorrelationId,
  ProviderFailure,
  ProviderChildUsage,
  ProviderInstanceId,
  ProviderRuntimeEvent,
  ProviderSessionId,
  UtcTimestamp,
} from "@octant/contracts";
import { forgeReferencesFromToolCall } from "@octant/provider-sdk/forge-references";
import {
  MAX_QUESTION_OPTIONS,
  MAX_QUESTIONNAIRE_QUESTIONS,
  OUTSIDE_CONTENT_RESULT_MAX_CHARACTERS,
  decodeProviderModelId,
} from "@octant/contracts";
import { boundedChildFinalSummary } from "@octant/provider-sdk/child-observations";
import { summarizeStepArgument, unwrapShellInvocation } from "@octant/domain/live-turn-policy";
import { remoteHostsNamedBy } from "@octant/domain/shield-server-policy";
import { watchedTextOf } from "@octant/domain/shield-watcher-policy";
import { createHash } from "node:crypto";
import { isAbsolute, relative, resolve, sep } from "node:path";
import {
  isUnmodeledThreadItem,
  type CodexRpcId,
  type CodexServerMessage,
  type CodexServerRequest,
  type CodexTurnReference,
  type RateLimitSnapshot,
  type UnmodeledThreadItem,
} from "./codexProtocol";
import { exitCodeReason, octantToolReason, TOOL_FAILED } from "./failedToolReason";
import { outsideContentTarget } from "./outsideContentRead";
import { providerQuestionnaire, type ProviderQuestionnaire } from "./providerQuestionnaire";
import { proposedPlanText } from "./proposedPlan";
import { rateLimitWindowId } from "./rateLimitWindowIdentity";
import { asksForSecret, SECRET_QUESTION_REFUSAL } from "./secretQuestion";

const STREAM_CHUNK_CHARACTERS = 65_536;
const DIFF_MAX_CHARACTERS = 65_536;
const LABEL_MAX_CHARACTERS = 256;
const SUMMARY_MAX_CHARACTERS = 1_024;
const PATH_MAX_CHARACTERS = 4_096;
/** How many changes outside the Project one finished step names before counting the rest. */
const OUTSIDE_CHANGES_NAMED = 8;
const LIVENESS_INTERVAL_MS = 5_000;

export interface CodexEventContext {
  readonly instanceId: ProviderInstanceId;
  readonly sessionId: ProviderSessionId;
  readonly correlationId: CorrelationId;
  readonly occurredAt: UtcTimestamp;
  readonly projectRoot: string;
  readonly threadId: string;
  readonly turnId: string;
  /**
   * Set while Codex's own review runs on a thread of its own: the session's
   * thread, which a completed turn names in its resume cursor in place of the
   * review's. The review's turn is no anchor in the session's thread.
   */
  readonly sessionThreadId?: string;
  sequence: number;
  terminal: boolean;
  usage?: {
    readonly previous: CodexUsage;
    readonly turn: CodexUsage;
  };
  /**
   * Reset instant of the most recently reported exhausted account window in
   * this turn. Telemetry alone never classifies a stop — it only supplies the
   * `resetsAt` timing for a usage-limit failure the turn itself reports.
   */
  exhaustedWindowReset?: UtcTimestamp;
  /** When the last liveness event went out, in epoch milliseconds. */
  lastLivenessAt?: number;
  /**
   * This run is the compaction the connection's `compact` asked for, so the
   * compaction it carries is `requested` rather than the runtime's own.
   */
  readonly compactionRequested?: boolean;
  /**
   * A secret question is shown, masked, rather than refused: set only for a
   * session outside Strict, whose answer reaches Codex unrecorded.
   */
  readonly asksSecretQuestions?: true;
  /**
   * A file change outside the Project root is a finished step rather than
   * the end of the turn: set only for a session outside Strict, where Codex
   * writes anywhere at Full access and, below it, only where the person
   * approved the write.
   */
  readonly recordsOutsideChanges?: true;
  readonly requestIds: Map<CodexRpcId, string>;
  readonly agentMessages: Map<string, CodexAgentMessageState>;
  readonly taskIds: Map<string, string>;
  readonly toolStates: Map<string, CodexToolState>;
  /**
   * The files each started file change names: the approval that gates the
   * change names none itself. A change of one of Codex's own subagents stands
   * here too, since this session answers for it.
   */
  readonly fileChanges: Map<string, ReadonlyArray<string>>;
  /**
   * The latest thread-total usage Codex reported on each of its own subagent
   * threads, shared by the driver's connections. Absent, usage stays unknown.
   */
  readonly subagentUsage?: ReadonlyMap<string, ProviderChildUsage>;
  readonly makeRequestId: () => string;
  readonly makeTaskId: () => string;
  readonly makeToolCallId: () => string;
}

interface CodexUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
  readonly reasoningOutputTokens: number;
}

export interface CodexToolState {
  readonly toolCallId: string;
  lifecycle: "active" | "terminal";
}

export interface CodexPendingTool {
  readonly kind: "tool";
  readonly requestId: string;
  readonly providerRequestId: CodexRpcId;
  readonly threadId: string;
  readonly turnId: string;
  readonly toolName: string;
  readonly inputJson: string;
  readonly event: ProviderRuntimeEvent;
}

/**
 * One `request_user_input` set waiting on the person. Each question is its
 * own questionnaire request, in order; Codex is answered once, by question
 * id, when every one of them is answered.
 */
export interface CodexPendingQuestion {
  readonly providerRequestId: CodexRpcId;
  readonly threadId: string;
  readonly turnId: string;
  readonly questionIds: ReadonlyArray<string>;
  readonly requestIds: ReadonlyArray<string>;
  readonly events: ReadonlyArray<ProviderRuntimeEvent>;
  /**
   * The whole set as one questionnaire, when it can be one: then there is one
   * request identity and its one answer carries every question's answer.
   */
  readonly questionnaire?: ProviderQuestionnaire;
  readonly appApproval?: true;
}

/** What Codex reads when Octant answers a question set without the person. */
export type CodexUserInputResult = {
  readonly answers: Readonly<Record<string, { readonly answers: ReadonlyArray<string> }>>;
};

interface CodexAgentMessageState {
  lifecycle: "active" | "terminal";
  text: string;
}

type RequestFor<Method extends CodexServerRequest["method"]> = Extract<
  CodexServerRequest,
  { readonly method: Method }
>;

interface PendingApprovalBase {
  readonly requestId: string;
  readonly providerRequestId: CodexRpcId;
  readonly threadId: string;
  readonly turnId: string;
  readonly itemId: string;
  readonly event: ProviderRuntimeEvent;
}

export type CodexPendingApproval =
  | (PendingApprovalBase & {
      readonly kind: "command";
      readonly requestedCwd: RequestFor<"item/commandExecution/requestApproval">["params"]["cwd"];
      readonly networkApprovalContext: RequestFor<"item/commandExecution/requestApproval">["params"]["networkApprovalContext"];
    })
  | (PendingApprovalBase & {
      readonly kind: "file-change";
      readonly grantRoot: RequestFor<"item/fileChange/requestApproval">["params"]["grantRoot"];
      /** Every file it would change, as Codex named them; empty where it named none. */
      readonly files: ReadonlyArray<string>;
    })
  | (PendingApprovalBase & {
      readonly kind: "permissions";
      readonly requestedCwd: string;
      readonly permissions: RequestFor<"item/permissions/requestApproval">["params"]["permissions"];
    });

export type CodexMappedMessage =
  | { readonly kind: "event"; readonly event: ProviderRuntimeEvent }
  | { readonly kind: "approval"; readonly approval: CodexPendingApproval }
  | { readonly kind: "tool"; readonly tool: CodexPendingTool }
  | { readonly kind: "question"; readonly question: CodexPendingQuestion }
  | {
      readonly kind: "question-refused";
      readonly providerRequestId: CodexRpcId;
      readonly result: CodexUserInputResult | typeof APP_DECLINED;
    }
  | { readonly kind: "ignored" }
  | { readonly kind: "protocol-failure"; readonly failure: ProviderFailure };

type RuntimeEventWithoutEnvelope = ProviderRuntimeEvent extends infer RuntimeEvent
  ? RuntimeEvent extends ProviderRuntimeEvent
    ? Omit<RuntimeEvent, "instanceId" | "sessionId" | "sequence" | "correlationId" | "occurredAt">
    : never
  : never;

type ItemLifecycleMessage = Extract<
  CodexServerMessage,
  { readonly kind: "notification"; readonly method: "item/started" | "item/completed" }
>;
type ThreadItem = Exclude<ItemLifecycleMessage["params"]["item"], UnmodeledThreadItem>;
type ToolItem = Extract<
  ThreadItem,
  { readonly type: "commandExecution" | "fileChange" | "mcpToolCall" | "dynamicToolCall" }
>;

/**
 * Ends the turn. Kept for what guards authority: a request (approval,
 * question, app tool) that cannot be tied to this turn or read safely, and,
 * under Strict, a file change outside the Project root. A notification that
 * merely surprises this mapper (a repeat, one for a tool it never saw, one
 * for another turn, one after the turn ended) is dropped instead, because
 * each Codex release reorders or adds some and every one of them used to fail
 * the turn.
 */
function protocolFailure(message: string, category: ProviderFailure["category"] = "protocol") {
  return [{ kind: "protocol-failure", failure: { category, message } }] as const;
}

function mappedEvent(
  context: CodexEventContext,
  event: RuntimeEventWithoutEnvelope,
): ProviderRuntimeEvent {
  const mapped = {
    ...event,
    instanceId: context.instanceId,
    sessionId: context.sessionId,
    sequence: context.sequence,
    correlationId: context.correlationId,
    occurredAt: context.occurredAt,
  } as ProviderRuntimeEvent;
  context.sequence += 1;
  return mapped;
}

function event(context: CodexEventContext, value: RuntimeEventWithoutEnvelope): CodexMappedMessage {
  return { kind: "event", event: mappedEvent(context, value) };
}

/** At most one liveness event per interval, however fast the output streams. */
function livenessEvents(context: CodexEventContext): ReadonlyArray<CodexMappedMessage> {
  const now = Date.now();
  if (context.lastLivenessAt !== undefined && now - context.lastLivenessAt < LIVENESS_INTERVAL_MS) {
    return [{ kind: "ignored" }];
  }
  context.lastLivenessAt = now;
  return [event(context, { kind: "liveness" })];
}

function truncate(value: string, maximum: number): string {
  const characters = Array.from(value);
  return characters.length <= maximum ? value : `${characters.slice(0, maximum - 1).join("")}…`;
}

function normalized(value: string, maximum: number): string | undefined {
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : truncate(trimmed, maximum);
}

function semanticTaskKey(summary: string, occurrence: number): string {
  const digest = createHash("sha256").update(summary).digest("hex");
  return `${digest}:${occurrence}`;
}

function streamedEvents(
  context: CodexEventContext,
  kind: "text-delta" | "reasoning-delta",
  text: string,
): ReadonlyArray<CodexMappedMessage> {
  if (text.length === 0) return [{ kind: "ignored" }];
  const characters = Array.from(text);
  const results: CodexMappedMessage[] = [];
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

function agentMessageSeparator(context: CodexEventContext, itemId: string): string {
  if ((context.agentMessages.get(itemId)?.text.length ?? 0) > 0) return "";
  // The normalized stream has no provider item IDs. Preserve paragraph boundaries
  // between commentary and later answers before those items become one transcript.
  return [...context.agentMessages.values()].some((item) => item.text.length > 0) ? "\n\n" : "";
}

function mapAgentMessageDelta(
  context: CodexEventContext,
  itemId: string,
  delta: string,
): ReadonlyArray<CodexMappedMessage> {
  const state = context.agentMessages.get(itemId);
  if (state?.lifecycle === "terminal" || delta.length === 0) return [{ kind: "ignored" }];
  const separator = agentMessageSeparator(context, itemId);
  context.agentMessages.set(itemId, {
    lifecycle: "active",
    text: `${state?.text ?? ""}${delta}`,
  });
  return streamedEvents(context, "text-delta", `${separator}${delta}`);
}

function mapAgentMessageCompletion(
  context: CodexEventContext,
  item: Extract<ThreadItem, { readonly type: "agentMessage" }>,
): ReadonlyArray<CodexMappedMessage> {
  const state = context.agentMessages.get(item.id);
  if (state?.lifecycle === "terminal") return [{ kind: "ignored" }];
  const streamed = state?.text ?? "";
  // Text that does not continue what was streamed cannot be appended to it;
  // the streamed text stands as what the person was shown.
  const suffix = item.text.startsWith(streamed) ? item.text.slice(streamed.length) : "";
  const separator = suffix.length === 0 ? "" : agentMessageSeparator(context, item.id);
  context.agentMessages.set(item.id, { lifecycle: "terminal", text: item.text });
  const text = streamedEvents(context, "text-delta", `${separator}${suffix}`);
  // Async items already contain a readable copy. Leave it in the transcript,
  // even for an unsupported set. No RPC awaits a reply or an approval here.
  if (
    item.delivery !== "async" ||
    !item.questions?.length ||
    item.questions.length > MAX_QUESTIONNAIRE_QUESTIONS ||
    context.sessionThreadId !== undefined ||
    !item.text.startsWith(streamed)
  )
    return text;
  const questions = [];
  for (const question of item.questions) {
    const prompt = question.title.trim();
    if (
      !prompt ||
      prompt.length > SUMMARY_MAX_CHARACTERS ||
      asksForSecret(prompt) ||
      (question.options?.length ?? 0) > MAX_QUESTION_OPTIONS
    )
      return text;
    const options = (question.options ?? []).map((label) => label.trim());
    if (
      new Set(options).size !== options.length ||
      options.some((label) => !label || label.length > LABEL_MAX_CHARACTERS || asksForSecret(label))
    )
      return text;
    questions.push({ prompt, options });
  }
  return [...text, event(context, { kind: "user-input-offer", questions })];
}

/**
 * The plan Codex's Plan collaboration mode proposes in a `<proposed_plan>`
 * block, which Codex reports as a plan item (`ProposedPlanSegment` in codex-rs
 * `core/src/session/turn.rs` at `rust-v0.169.0`). It becomes the reply's own
 * paragraph under the proposed-plan heading; its deltas are not shown, so the
 * plan reads once, whole.
 */
function mapProposedPlan(
  context: CodexEventContext,
  item: Extract<ThreadItem, { readonly type: "plan" }>,
): ReadonlyArray<CodexMappedMessage> {
  if (context.agentMessages.get(item.id)?.lifecycle === "terminal") return [{ kind: "ignored" }];
  const text = proposedPlanText(item.text);
  if (text === undefined) return [{ kind: "ignored" }];
  const separator = agentMessageSeparator(context, item.id);
  context.agentMessages.set(item.id, { lifecycle: "terminal", text });
  return streamedEvents(context, "text-delta", `${separator}${text}`);
}

/** The heading a Codex review's findings read under in the thread. */
export const CODEX_REVIEW_HEADING = "**Codex review**";

/**
 * The findings Codex's own review reports when it leaves review mode, as the
 * reply's own paragraph under the review heading: a review result, not edits
 * or a plan. A review that found nothing still says so.
 */
function mapReviewFindings(
  context: CodexEventContext,
  item: Extract<ThreadItem, { readonly review: string }>,
): ReadonlyArray<CodexMappedMessage> {
  if (context.agentMessages.get(item.id)?.lifecycle === "terminal") return [{ kind: "ignored" }];
  const findings = item.review.trim();
  const text = `${CODEX_REVIEW_HEADING}\n\n${findings.length === 0 ? "No findings." : findings}\n`;
  const separator = agentMessageSeparator(context, item.id);
  context.agentMessages.set(item.id, { lifecycle: "terminal", text });
  return streamedEvents(context, "text-delta", `${separator}${text}`);
}

/**
 * Octant's own note on a review turn, such as what the review could not take
 * along, as a paragraph of the reply apart from Codex's text. `id` names the
 * note among the turn's messages; Codex's item ids never start with `octant-`.
 */
export function mapCodexReviewNote(
  context: CodexEventContext,
  id: string,
  note: string,
): ReadonlyArray<ProviderRuntimeEvent> {
  const key = `octant-${id}`;
  const text = `_${note}_`;
  const separator = agentMessageSeparator(context, key);
  context.agentMessages.set(key, { lifecycle: "terminal", text });
  return streamedEvents(context, "text-delta", `${separator}${text}`).flatMap((mapped) =>
    mapped.kind === "event" ? [mapped.event] : [],
  );
}

/** A request for another thread or turn is never answered from this one. */
function correlationFailure(): ReadonlyArray<CodexMappedMessage> {
  return protocolFailure("Provider message did not match the active thread and turn.");
}

/**
 * A notification for another thread or turn (a late one from the turn before,
 * say) is dropped, never applied to this turn.
 */
function otherTurnNotification(): ReadonlyArray<CodexMappedMessage> {
  return [{ kind: "ignored" }];
}

function matchesCorrelation(context: CodexEventContext, threadId: string, turnId: string): boolean {
  return threadId === context.threadId && turnId === context.turnId;
}

function toolCallId(context: CodexEventContext, itemId: string): string {
  const existing = context.toolStates.get(itemId);
  if (existing !== undefined) return existing.toolCallId;
  const created = context.makeToolCallId();
  context.toolStates.set(itemId, { toolCallId: created, lifecycle: "active" });
  return created;
}

function toolName(item: ToolItem): string {
  switch (item.type) {
    case "commandExecution":
      return "Command";
    case "fileChange":
      return "File change";
    case "mcpToolCall":
      return truncate(`MCP ${item.server}/${item.tool}`, LABEL_MAX_CHARACTERS);
    case "dynamicToolCall":
      return truncate(
        item.namespace === null ? item.tool : `${item.namespace}/${item.tool}`,
        LABEL_MAX_CHARACTERS,
      );
  }
}

/**
 * Why a call failed, in Octant's own words: a command's exit code, or the
 * answer one of Octant's own tools gave. A command's output and another
 * server's answer are never repeated here.
 */
function toolFailure(item: Exclude<ToolItem, { readonly type: "fileChange" }>): string {
  if (item.type === "commandExecution") {
    return typeof item.exitCode === "number" && item.exitCode !== 0
      ? exitCodeReason(item.exitCode)
      : TOOL_FAILED;
  }
  if (item.type !== "dynamicToolCall" || item.namespace !== null) return TOOL_FAILED;
  const answer = item.contentItems?.[0];
  return typeof answer === "object" &&
    answer !== null &&
    "text" in answer &&
    typeof answer.text === "string"
    ? (octantToolReason(item.tool, answer.text) ?? TOOL_FAILED)
    : TOOL_FAILED;
}

function mapToolStart(
  context: CodexEventContext,
  item: ToolItem,
): ReadonlyArray<CodexMappedMessage> {
  const id = toolCallId(context, item.id);
  const argument = toolArgument(context, item);
  return [
    event(context, {
      kind: "tool-start",
      toolCallId: id,
      toolName: toolName(item),
      ...(argument === undefined ? {} : { argument }),
    }),
    event(context, { kind: "tool-progress", toolCallId: id, message: "Tool is running." }),
  ];
}

/**
 * What a started tool was asked to do, for display: the command a shell item
 * runs and the Project-relative path a file change names. The command is
 * reduced to one redacted, bounded line here, at the adapter, so the provider's
 * raw command text never crosses into the normalized event; a file change names
 * its path and never its contents.
 */
function toolArgument(context: CodexEventContext, item: ToolItem): string | undefined {
  if (item.type === "commandExecution") return summarizeStepArgument(item.command);

  if (item.type === "fileChange") {
    const first = item.changes[0];
    return first === undefined ? undefined : confinedRelativePath(context, first.path);
  }
  return undefined;
}

/**
 * Keeps the files a started change names, both ends of a move, for the
 * approval that follows it.
 */
export function noteCodexFileChange(
  context: CodexEventContext,
  threadId: string,
  item: ThreadItem,
): void {
  if (item.type !== "fileChange") return;
  const files = item.changes.flatMap((change) =>
    change.kind.type === "update" && change.kind.move_path !== null
      ? [change.path, change.kind.move_path]
      : [change.path],
  );
  context.fileChanges.set(fileChangeKey(threadId, item.id), [...new Set(files)]);
}

function fileChangeKey(threadId: string, itemId: string): string {
  return `${threadId}/${itemId}`;
}

function confinedRelativePath(context: CodexEventContext, value: string): string | undefined {
  const root = resolve(context.projectRoot);
  const target = resolve(root, value);
  const confined = relative(root, target);
  if (
    confined.length === 0 ||
    isAbsolute(confined) ||
    confined === ".." ||
    confined.startsWith(`..${sep}`)
  ) {
    return undefined;
  }
  const portable = confined.split(sep).join("/");
  return portable.length <= PATH_MAX_CHARACTERS ? portable : undefined;
}

function fileChangePathsAreConfined(
  context: CodexEventContext,
  item: Extract<ToolItem, { readonly type: "fileChange" }>,
): boolean {
  return item.changes.every((change) => {
    if (confinedRelativePath(context, change.path) === undefined) return false;
    const movePath = change.kind.type === "update" ? change.kind.move_path : null;
    return movePath === null || confinedRelativePath(context, movePath) !== undefined;
  });
}

/**
 * What a finished file change did outside the Project, one entry per change:
 * the file edited, created or deleted, and both ends of a move when either is
 * outside. Paths are absolute, as Codex reported them; contents never cross.
 */
function outsideChangeEntries(
  context: CodexEventContext,
  item: Extract<ToolItem, { readonly type: "fileChange" }>,
): ReadonlyArray<string> {
  const shown = (path: string) =>
    truncate(resolve(context.projectRoot, path), LABEL_MAX_CHARACTERS);
  return item.changes.flatMap((change) => {
    const inside = confinedRelativePath(context, change.path) !== undefined;
    const movePath = change.kind.type === "update" ? change.kind.move_path : null;
    if (movePath !== null) {
      return inside && confinedRelativePath(context, movePath) !== undefined
        ? []
        : [`moved ${shown(change.path)} to ${shown(movePath)}`];
    }
    if (inside) return [];
    const verb =
      change.kind.type === "add"
        ? "created"
        : change.kind.type === "delete"
          ? "deleted"
          : "modified";
    return [`${verb} ${shown(change.path)}`];
  });
}

/**
 * The finished step's summary for a change that reached outside the Project.
 * The journal has no file-change record for such a file, so this text is the
 * only place the thread says which files were written: it names up to
 * `OUTSIDE_CHANGES_NAMED` of them within the summary bound and counts the rest.
 */
function outsideChangeSummary(entries: ReadonlyArray<string>): string {
  const counted = (rest: number) => `; and ${rest} more outside the Project.`;
  const room = SUMMARY_MAX_CHARACTERS - counted(entries.length).length;
  let summary = "File change completed, including files outside the Project";
  let named = 0;
  for (const entry of entries.slice(0, OUTSIDE_CHANGES_NAMED)) {
    const next = `${summary}${named === 0 ? ": " : "; "}${entry}`;
    if (Array.from(next).length > room) break;
    summary = next;
    named += 1;
  }
  return named === entries.length ? `${summary}.` : `${summary}${counted(entries.length - named)}`;
}

function mapFileChangeCompletion(
  context: CodexEventContext,
  item: Extract<ToolItem, { readonly type: "fileChange" }>,
): ReadonlyArray<CodexMappedMessage> {
  const id = toolCallId(context, item.id);
  if (item.status === "inProgress") {
    return [event(context, { kind: "tool-progress", toolCallId: id, message: "Tool is running." })];
  }
  // Only `completed` credits the files as changed; a status this build does
  // not know reads as not done.
  if (item.status !== "completed") {
    return [
      event(context, {
        kind: "tool-failure",
        toolCallId: id,
        message: item.status === "declined" ? "Tool was declined." : TOOL_FAILED,
      }),
    ];
  }

  const changes = item.changes.map((change) => ({
    path: confinedRelativePath(context, change.path),
    change:
      change.kind.type === "add"
        ? ("created" as const)
        : change.kind.type === "delete"
          ? ("deleted" as const)
          : ("modified" as const),
  }));
  // A file-change record names a Project-relative path, which a file outside
  // the Project does not have. Such a file gets no record, as the thread's
  // views of changed files stay on the Project, and the step names it instead:
  // "including files outside the Project" alone left the journal unable to say
  // which files were written, and a move out of the Project left no trace.
  const inside = changes.flatMap(({ path, change }) =>
    path === undefined ? [] : [event(context, { kind: "file-change", path, change })],
  );
  const outside = outsideChangeEntries(context, item);
  return [
    ...inside,
    event(context, {
      kind: "tool-success",
      toolCallId: id,
      summary: outside.length === 0 ? "File change completed." : outsideChangeSummary(outside),
    }),
  ];
}

function mapToolCompletion(
  context: CodexEventContext,
  item: ToolItem,
): ReadonlyArray<CodexMappedMessage> {
  if (item.type === "fileChange") return mapFileChangeCompletion(context, item);
  const id = toolCallId(context, item.id);
  if (item.status === "inProgress") {
    return [event(context, { kind: "tool-progress", toolCallId: id, message: "Tool is running." })];
  }
  const command = item.type === "commandExecution" ? item : undefined;
  const exitCode =
    command?.exitCode === undefined || command.exitCode === null
      ? {}
      : { exitCode: command.exitCode };
  // What a server printed reaches the model, so the Watcher reads it as it
  // reads a fetched page; it is never journaled or shown from here.
  const remoteOutput =
    command !== undefined &&
    remoteHostsNamedBy(unwrapShellInvocation(command.command)).length > 0 &&
    typeof command.aggregatedOutput === "string" &&
    command.aggregatedOutput.trim() !== ""
      ? [
          event(context, {
            kind: "outside-content-result",
            toolCallId: id,
            toolName: toolName(item),
            source: "remote-command",
            text: command.aggregatedOutput.slice(0, OUTSIDE_CONTENT_RESULT_MAX_CHARACTERS),
          }),
        ]
      : [];
  // The pull requests and issues a command wrote to or read, from the command,
  // what it printed and how it exited. Codex's MCP items reach this mapper
  // without their arguments or result, so only commands can report them. A
  // failed command keeps only a read gh documents as ending that way (a
  // `gh pr checks` of pending checks exits 8); one that failed without an
  // exit status (declined, stopped) keeps nothing.
  const forgeReferences =
    command === undefined ||
    (item.status !== "completed" &&
      (typeof command.exitCode !== "number" || command.exitCode === 0))
      ? undefined
      : forgeReferencesFromToolCall({
          toolName: "Command",
          command: unwrapShellInvocation(command.command),
          ...(typeof command.aggregatedOutput === "string"
            ? { output: command.aggregatedOutput }
            : {}),
          ...(typeof command.exitCode === "number" ? { exitCode: command.exitCode } : {}),
        });
  // An app tool that says both `completed` and unsuccessful reads as failed.
  if (item.status === "completed" && !(item.type === "dynamicToolCall" && item.success === false)) {
    return [
      ...remoteOutput,
      event(context, {
        kind: "tool-success",
        toolCallId: id,
        summary: "Tool completed.",
        ...exitCode,
        ...(forgeReferences === undefined ? {} : { forgeReferences }),
      }),
    ];
  }
  return [
    ...remoteOutput,
    event(context, {
      kind: "tool-failure",
      toolCallId: id,
      message: item.status === "declined" ? "Tool was declined." : toolFailure(item),
      ...exitCode,
      ...(forgeReferences === undefined ? {} : { forgeReferences }),
    }),
  ];
}

export type CodexSubagentCall = Extract<ThreadItem, { readonly type: "collabAgentToolCall" }>;

const CODEX_SUBAGENT_STATUS: Readonly<
  Record<string, "starting" | "running" | "completed" | "failed">
> = {
  pendingInit: "starting",
  running: "running",
  completed: "completed",
  // `closeAgent` ends a subagent with this; it is how a finished one stops.
  shutdown: "completed",
  interrupted: "failed",
  errored: "failed",
  notFound: "failed",
};

/**
 * One of Codex's own subagent calls, finished: each agent thread it names is
 * shown as a child run of this thread, by the thread id Codex gave it. A
 * started subagent is `running`; a wait or close reports how each stands.
 * The prompt is shown as the run's task, cut to one line; nothing a subagent
 * said is read. A call one subagent made names that subagent's thread as the
 * runs' parent (`parentChildAgentId`), so nested runs keep their lineage.
 */
export function mapCodexSubagentCall(
  context: CodexEventContext,
  item: CodexSubagentCall,
  parentChildAgentId?: string,
): ReadonlyArray<CodexMappedMessage> {
  const results: CodexMappedMessage[] = [];
  const task =
    item.tool === "spawnAgent" && typeof item.prompt === "string"
      ? truncate(item.prompt.split("\n")[0]?.trim() ?? "", 200)
      : "";
  const parent = parentChildAgentId?.trim();
  const lineage =
    parent === undefined || parent.length === 0 || parent.length > 255
      ? {}
      : { parentChildAgentId: parent };
  const threads = [
    ...new Set([...item.receiverThreadIds, ...Object.keys(item.agentsStates ?? {})]),
  ];
  const requestedModel = item.tool === "spawnAgent" ? (item.model?.trim() ?? "") : "";
  const modelId =
    requestedModel.length === 0 || requestedModel.length > 128
      ? undefined
      : decodeProviderModelId(requestedModel);
  for (const threadId of threads) {
    const childAgentId = threadId.trim();
    if (childAgentId.length === 0 || childAgentId.length > 255) continue;
    const reported = item.agentsStates?.[threadId]?.status;
    const status =
      item.status === "failed" || item.status === "interrupted"
        ? "failed"
        : reported === undefined
          ? item.tool === "spawnAgent"
            ? "running"
            : undefined
          : CODEX_SUBAGENT_STATUS[reported];
    if (status === undefined) continue;
    // A finished agent's last answer is shown to the person only; the parent
    // model already received it from Codex's own wait call.
    const finalSummary =
      status === "completed"
        ? boundedChildFinalSummary(item.agentsStates?.[threadId]?.message ?? undefined)
        : undefined;
    const usage =
      status === "completed" || status === "failed"
        ? context.subagentUsage?.get(threadId)
        : undefined;
    results.push(
      event(context, {
        kind: "child-agent-activity",
        childAgentId,
        ...lineage,
        ...(task.length === 0 ? {} : { task }),
        ...(modelId === undefined ? {} : { modelId }),
        ...(finalSummary === undefined ? {} : { finalSummary }),
        ...(usage === undefined ? {} : { usage }),
        status,
        summary:
          status === "running" || status === "starting"
            ? "Codex is running an agent."
            : status === "completed"
              ? "The agent finished."
              : "The agent stopped before it finished.",
      }),
    );
  }
  return results.length === 0 ? [{ kind: "ignored" }] : results;
}

/**
 * A web search one of Codex's own subagents ran on its own thread. It reached
 * that subagent's model, whose answer comes back to this thread's, so it
 * marks this thread as the parent's own search would.
 */
export function mapCodexSubagentWebSearch(
  context: CodexEventContext,
  query: string,
): CodexMappedMessage {
  const target = outsideContentTarget(query);
  return event(context, {
    kind: "outside-content-read",
    toolCallId: context.makeToolCallId(),
    toolName: "webSearch",
    source: "web-search",
    ...(target === undefined ? {} : { target }),
  });
}

function mapLifecycle(
  context: CodexEventContext,
  message: ItemLifecycleMessage,
): ReadonlyArray<CodexMappedMessage> {
  const { threadId, turnId, item } = message.params;
  if (!matchesCorrelation(context, threadId, turnId)) return otherTurnNotification();
  if (isUnmodeledThreadItem(item)) {
    // An item kind Octant does not model. Authority is enforced through the
    // separate approval requests, not through item rendering, so an unknown
    // item is safe to skip rather than failing the turn.
    return [{ kind: "ignored" }];
  }
  switch (item.type) {
    case "commandExecution":
    case "fileChange":
    case "mcpToolCall":
    case "dynamicToolCall": {
      // Under Strict nothing may write outside the Project, so a report of
      // it ends the turn. Outside Strict the write was Codex's to make (Full
      // access) or the person's to approve, and failing the turn after the
      // fact undid nothing and lost the rest of the work.
      if (
        item.type === "fileChange" &&
        context.recordsOutsideChanges !== true &&
        !fileChangePathsAreConfined(context, item)
      ) {
        return protocolFailure(
          "Provider reported a file change outside the authorized Project root.",
        );
      }
      const state = context.toolStates.get(item.id);
      // A start for a tool already started, and a completion for one never
      // started, already finished, or still reported as running, each settle
      // nothing and are dropped. A start is a start whatever status it names.
      if (message.method === "item/started") {
        if (state !== undefined) return [{ kind: "ignored" }];
        noteCodexFileChange(context, threadId, item);
        return mapToolStart(context, item);
      }
      if (item.status === "inProgress" || state === undefined || state.lifecycle === "terminal") {
        return [{ kind: "ignored" }];
      }
      const mapped = mapToolCompletion(context, item);
      state.lifecycle = "terminal";
      return mapped;
    }
    case "webSearch": {
      const state = context.toolStates.get(item.id);
      if (message.method === "item/started") {
        if (state !== undefined) return [{ kind: "ignored" }];
        const id = toolCallId(context, item.id);
        // Codex runs the search itself and hands the model what it found, so
        // the start is the last point at which the thread can be marked
        // before the results can steer anything. A start may carry an empty
        // query; the completion carries the one Codex ran.
        const target = outsideContentTarget(item.query);
        return [
          event(context, { kind: "tool-start", toolCallId: id, toolName: "Web search" }),
          event(context, {
            kind: "outside-content-read",
            toolCallId: id,
            toolName: "webSearch",
            source: "web-search",
            ...(target === undefined ? {} : { target }),
          }),
          event(context, { kind: "tool-progress", toolCallId: id, message: "Searching the web." }),
        ];
      }
      if (state === undefined || state.lifecycle === "terminal") return [{ kind: "ignored" }];
      state.lifecycle = "terminal";
      const query = item.query.trim();
      // The model already has the results; reading them now still labels the
      // thread for every later call the Judge reviews.
      const found =
        item.results === undefined || item.results === null
          ? ""
          : watchedTextOf(item.results).slice(0, OUTSIDE_CONTENT_RESULT_MAX_CHARACTERS);
      return [
        ...(found.trim() === ""
          ? []
          : [
              event(context, {
                kind: "outside-content-result",
                toolCallId: state.toolCallId,
                toolName: "webSearch",
                source: "web-search",
                text: found,
              }),
            ]),
        event(context, {
          kind: "tool-success",
          toolCallId: state.toolCallId,
          summary:
            query === ""
              ? "Web search completed."
              : truncate(`Searched: ${query}`, LABEL_MAX_CHARACTERS),
        }),
      ];
    }
    case "collabAgentToolCall":
      return message.method === "item/completed"
        ? mapCodexSubagentCall(context, item)
        : [{ kind: "ignored" }];
    case "contextCompaction":
      // Codex rebuilds a compacted thread from a summary and as many recent
      // user messages as fit in 20,000 tokens (`build_compacted_history` in
      // codex-rs `core/src/compact.rs`), so how much of the earlier prompts
      // survives is Codex's own choice. The turn runner that sees this event
      // says so for the rest of the turn.
      // Codex replaces the thread's history before it completes the item, and
      // every failure returns before that replacement (`compact.rs`,
      // `compact_remote_v2.rs` and `compact_token_budget.rs` at
      // `rust-v0.162.1`), so a completed item is the compaction having
      // happened. A started item has changed nothing yet.
      return message.method === "item/completed"
        ? [
            event(context, {
              kind: "context-compacted",
              trigger: context.compactionRequested === true ? "requested" : "automatic",
            }),
          ]
        : [{ kind: "ignored" }];
    case "plan":
      return message.method === "item/completed"
        ? mapProposedPlan(context, item)
        : [{ kind: "ignored" }];
    case "enteredReviewMode":
      return [{ kind: "ignored" }];
    case "exitedReviewMode":
      return message.method === "item/completed"
        ? mapReviewFindings(context, item)
        : [{ kind: "ignored" }];
    case "userMessage":
    case "reasoning":
      return [{ kind: "ignored" }];
    case "agentMessage":
      return message.method === "item/completed"
        ? mapAgentMessageCompletion(context, item)
        : [{ kind: "ignored" }];
  }
}

type CodexApprovalRequest = Exclude<
  Extract<CodexServerMessage, { readonly kind: "request" }>,
  {
    readonly method:
      | "item/tool/call"
      | "item/tool/requestUserInput"
      | "mcpServer/elicitation/request";
  }
>;

export const APP_DECLINED = { action: "decline", content: null, _meta: null } as const;

const appGrants = {
  once: "Allow once",
  session: "Allow for this session",
  always: "Always allow",
} as const;

export function appApprovalResult(choice: string | undefined) {
  if (choice === appGrants.once) return { action: "accept", content: {}, _meta: null };
  if (choice === appGrants.session || choice === appGrants.always)
    return {
      action: "accept",
      content: {},
      _meta: { persist: choice === appGrants.session ? "session" : "always" },
    };
  return APP_DECLINED;
}

function appApprovalRequest(
  context: CodexEventContext,
  message: RequestFor<"mcpServer/elicitation/request">,
): ReadonlyArray<CodexMappedMessage> {
  const { _meta, threadId, turnId } = message.params;
  if (turnId === null || !matchesCorrelation(context, threadId, turnId))
    return correlationFailure();
  if (context.requestIds.has(message.id))
    return protocolFailure("Provider repeated an app request ID.");
  const granted = new Set(typeof _meta.persist === "string" ? [_meta.persist] : _meta.persist);
  const app = _meta.connector_name?.trim() || _meta.connector_id?.trim();
  const tool = _meta.tool_name.trim();
  const prompt = `${app} · ${tool}\n${message.params.message.trim()}`;
  // Never shorten an authorization prompt or turn an arbitrary written answer into a grant.
  const form =
    app && tool && prompt.length <= SUMMARY_MAX_CHARACTERS && message.params.message.trim()
      ? providerQuestionnaire([
          {
            header: "App access",
            prompt,
            multiple: false,
            allowCustom: false,
            options: [
              { label: "Decline" },
              { label: appGrants.once },
              ...(granted.has("session") ? [{ label: appGrants.session }] : []),
              ...(granted.has("always")
                ? [
                    {
                      label: appGrants.always,
                      description: "Codex remembers this permission for future sessions.",
                    },
                  ]
                : []),
            ],
          },
        ])
      : undefined;
  if (!form)
    return [{ kind: "question-refused", providerRequestId: message.id, result: APP_DECLINED }];
  const requestId = context.makeRequestId();
  context.requestIds.set(message.id, requestId);
  return [
    {
      kind: "question",
      question: {
        appApproval: true,
        providerRequestId: message.id,
        threadId,
        turnId,
        questionIds: ["app"],
        requestIds: [requestId],
        questionnaire: form,
        events: [
          mappedEvent(context, {
            kind: "user-input-request",
            requestId,
            prompt: form.prompt,
            options: [],
            questionnaire: { ...form.questionnaire, personOnly: true },
          }),
        ],
      },
    },
  ];
}

/**
 * Codex's question set as the thread's questionnaire: the whole set as one
 * card answered once, with each question's header, choices and descriptions.
 * Codex adds a free answer to every question itself (`isOther`), so a typed
 * answer is passed through as written. A set with a secret question (Codex's
 * `isSecret`, or wording that asks for a password or key) is refused unseen
 * unless the session asks secret questions; then, as for a set a
 * questionnaire cannot hold (a question with no choices, or more than four
 * questions), each question is its own request, so the secret one alone is
 * typed into a masked field and kept out of every record.
 */
function userInputRequest(
  context: CodexEventContext,
  message: RequestFor<"item/tool/requestUserInput">,
): ReadonlyArray<CodexMappedMessage> {
  if (!matchesCorrelation(context, message.params.threadId, message.params.turnId)) {
    return correlationFailure();
  }
  if (context.requestIds.has(message.id)) {
    return protocolFailure("Provider repeated a question request ID.");
  }
  const { questions } = message.params;
  if (
    questions.length === 0 ||
    new Set(questions.map((question) => question.id)).size !== questions.length
  ) {
    return protocolFailure("Provider question set was malformed.");
  }
  const secret = (question: (typeof questions)[number]) =>
    question.isSecret === true ||
    asksForSecret(question.question) ||
    asksForSecret(question.header);
  if (context.asksSecretQuestions !== true && questions.some(secret)) {
    context.requestIds.set(message.id, context.makeRequestId());
    return [
      {
        kind: "question-refused",
        providerRequestId: message.id,
        result: {
          answers: Object.fromEntries(
            questions.map((question) => [question.id, { answers: [SECRET_QUESTION_REFUSAL] }]),
          ),
        },
      },
    ];
  }
  const prompts = questions.flatMap((question) => {
    const prompt = normalized(question.question, SUMMARY_MAX_CHARACTERS);
    if (prompt === undefined) return [];
    const options = (question.options ?? []).flatMap((option) => {
      const label = normalized(option.label, LABEL_MAX_CHARACTERS);
      if (label === undefined) return [];
      const description = normalized(option.description, SUMMARY_MAX_CHARACTERS);
      return [{ label, ...(description === undefined ? {} : { description }) }];
    });
    return [{ prompt, options, secret: secret(question) }];
  });
  if (
    prompts.length !== questions.length ||
    prompts.some((prompt) => prompt.options.length > MAX_QUESTION_OPTIONS)
  ) {
    return protocolFailure("Provider question set was malformed.");
  }
  const asSet = questions.some(secret)
    ? undefined
    : providerQuestionnaire(
        questions.map((question) => ({
          header: question.header,
          prompt: question.question,
          options: (question.options ?? []).map((option) => ({
            label: option.label,
            description: option.description,
          })),
          multiple: false,
          allowCustom: true,
        })),
      );
  if (asSet !== undefined) {
    const requestId = context.makeRequestId();
    context.requestIds.set(message.id, requestId);
    return [
      {
        kind: "question",
        question: {
          providerRequestId: message.id,
          threadId: message.params.threadId,
          turnId: message.params.turnId,
          questionIds: questions.map((question) => question.id),
          requestIds: [requestId],
          events: [
            mappedEvent(context, {
              kind: "user-input-request",
              requestId,
              prompt: asSet.prompt,
              options: [],
              questionnaire: asSet.questionnaire,
            }),
          ],
          questionnaire: asSet,
        },
      },
    ];
  }
  const count = prompts.length;
  const asked = prompts.map(({ prompt, options, secret }, index) => {
    const requestId = context.makeRequestId();
    return {
      requestId,
      event: mappedEvent(context, {
        kind: "user-input-request",
        requestId,
        prompt,
        options,
        ...(count > 1 ? { questionIndex: index + 1, questionCount: count } : {}),
        ...(secret ? { secret: true } : {}),
      }),
    };
  });
  const first = asked[0];
  if (first === undefined) return protocolFailure("Provider question set was malformed.");
  context.requestIds.set(message.id, first.requestId);
  return [
    {
      kind: "question",
      question: {
        providerRequestId: message.id,
        threadId: message.params.threadId,
        turnId: message.params.turnId,
        questionIds: questions.map((question) => question.id),
        requestIds: asked.map(({ requestId }) => requestId),
        events: asked.map(({ event }) => event),
      },
    },
  ];
}

function approval(
  context: CodexEventContext,
  message: CodexApprovalRequest,
  correlation: "parent" | "subagent" = "parent",
): ReadonlyArray<CodexMappedMessage> {
  if (
    correlation === "parent" &&
    !matchesCorrelation(context, message.params.threadId, message.params.turnId)
  ) {
    return correlationFailure();
  }
  if (context.requestIds.has(message.id)) {
    return protocolFailure("Provider repeated an approval request ID.");
  }
  const requestId = context.makeRequestId();
  context.requestIds.set(message.id, requestId);
  const action =
    message.method === "item/commandExecution/requestApproval"
      ? "command"
      : message.method === "item/fileChange/requestApproval"
        ? "file change"
        : "permissions";
  // The row's own normalized id, from the parent call the ask names; an ask
  // with no known call bills nobody's wait.
  const approvalCall =
    typeof message.params.itemId === "string"
      ? context.toolStates.get(message.params.itemId)?.toolCallId
      : undefined;
  const approvalEvent = mappedEvent(context, {
    kind: "approval-request",
    requestId,
    action,
    description: "Approval is required for this action.",
    ...(approvalCall === undefined ? {} : { toolCallId: approvalCall }),
  });
  const base = {
    requestId,
    providerRequestId: message.id,
    threadId: message.params.threadId,
    turnId: message.params.turnId,
    itemId: message.params.itemId,
    event: approvalEvent,
  } as const;

  switch (message.method) {
    case "item/commandExecution/requestApproval":
      return [
        {
          kind: "approval",
          approval: {
            ...base,
            kind: "command",
            requestedCwd: message.params.cwd,
            networkApprovalContext: message.params.networkApprovalContext,
          },
        },
      ];
    case "item/fileChange/requestApproval":
      return [
        {
          kind: "approval",
          approval: {
            ...base,
            kind: "file-change",
            grantRoot: message.params.grantRoot,
            files:
              context.fileChanges.get(
                fileChangeKey(message.params.threadId, message.params.itemId),
              ) ?? [],
          },
        },
      ];
    case "item/permissions/requestApproval":
      return [
        {
          kind: "approval",
          approval: {
            ...base,
            kind: "permissions",
            requestedCwd: message.params.cwd,
            permissions: message.params.permissions,
          },
        },
      ];
  }
  return protocolFailure("Provider approval method is unsupported.");
}

function dynamicTool(
  context: CodexEventContext,
  message: Extract<
    CodexServerMessage,
    { readonly kind: "request"; readonly method: "item/tool/call" }
  >,
  correlation: "parent" | "subagent" = "parent",
): ReadonlyArray<CodexMappedMessage> {
  if (
    correlation === "parent" &&
    !matchesCorrelation(context, message.params.threadId, message.params.turnId)
  ) {
    return correlationFailure();
  }
  if (context.requestIds.has(message.id)) {
    return protocolFailure("Provider repeated an app-tool request ID.");
  }
  const toolName =
    message.params.namespace === null || message.params.namespace === undefined
      ? message.params.tool.trim()
      : `${message.params.namespace.trim()}/${message.params.tool.trim()}`;
  if (toolName.length === 0 || toolName.length > 128) {
    return protocolFailure("Provider app-tool name exceeded the supported size.");
  }
  let inputJson: string | undefined;
  try {
    const encoded = JSON.stringify(message.params.arguments);
    if (encoded !== undefined && Buffer.byteLength(encoded, "utf8") <= 65_536) {
      inputJson = encoded;
    }
  } catch {
    inputJson = undefined;
  }
  if (inputJson === undefined) {
    return protocolFailure("Provider app-tool arguments exceeded the supported size.");
  }
  const requestId = context.makeRequestId();
  context.requestIds.set(message.id, requestId);
  const event = mappedEvent(context, { kind: "tool-request", requestId, toolName, inputJson });
  return [
    {
      kind: "tool",
      tool: {
        kind: "tool",
        requestId,
        providerRequestId: message.id,
        threadId: message.params.threadId,
        turnId: message.params.turnId,
        toolName,
        inputJson,
        event,
      },
    },
  ];
}

/**
 * The classified `codexErrorInfo` values that name a usage-limit stop. A stop
 * whose signal is absent or unrecognized keeps the honest generic failure.
 */
function usageLimitFailure(
  context: CodexEventContext,
  codexErrorInfo: string,
  message: string,
): ProviderFailure {
  const limitBase =
    context.exhaustedWindowReset === undefined ? {} : { resetsAt: context.exhaustedWindowReset };
  switch (codexErrorInfo) {
    case "usageLimitExceeded":
      return {
        category: "rate-limited",
        message,
        usageLimit: { kind: "exhausted", ...limitBase },
      };
    case "rateLimitExceeded":
    case "serverOverloaded":
      return {
        category: "rate-limited",
        message,
        usageLimit: { kind: "temporary", ...limitBase },
      };
    default:
      return { category: "provider-failed", message };
  }
}

function mapTerminal(
  context: CodexEventContext,
  turn: CodexTurnReference,
): ReadonlyArray<CodexMappedMessage> {
  // The first completion ended the turn; a repeat ends nothing.
  if (context.terminal) return [{ kind: "ignored" }];
  // `turn/completed` is Codex saying the turn is over, so it always ends it:
  // dropped, the turn would wait for an end that never comes. Tools Codex
  // never reported finishing end with the turn.
  const activeTools = [...context.toolStates.values()].filter(
    ({ lifecycle }) => lifecycle === "active",
  );
  context.terminal = true;
  activeTools.forEach((tool) => {
    tool.lifecycle = "terminal";
  });
  if (turn.status === "interrupted") {
    return [
      event(context, { kind: "interrupted", message: "Provider execution was interrupted." }),
    ];
  }
  // A status this build does not know is a failure when Codex attached an
  // error to it, and a plain completion otherwise.
  if (turn.status === "failed" || (turn.status !== "completed" && turn.error !== undefined)) {
    const message =
      turn.error !== undefined && turn.error.message.trim() !== ""
        ? turn.error.message
        : "Provider execution failed.";
    const codexErrorInfo =
      typeof turn.error?.codexErrorInfo === "string" ? turn.error.codexErrorInfo : undefined;
    const failure =
      codexErrorInfo === undefined
        ? { category: "provider-failed" as const, message }
        : codexErrorInfo === "unauthorized"
          ? { category: "unauthenticated" as const, message }
          : usageLimitFailure(context, codexErrorInfo, message);
    return [event(context, { kind: "failed", failure })];
  }
  return [
    event(context, {
      kind: "completed",
      resumeCursor: { driverKind: "codex", value: context.sessionThreadId ?? context.threadId },
      // `thread/fork` takes it as `lastTurnId` (app-server v2, rust-v0.162.1).
      ...(turn.id.trim().length === 0 || context.sessionThreadId !== undefined
        ? {}
        : { nativeAnchor: turn.id }),
    }),
  ];
}

function mapNotification(
  context: CodexEventContext,
  message: Extract<CodexServerMessage, { readonly kind: "notification" }>,
): ReadonlyArray<CodexMappedMessage> {
  switch (message.method) {
    case "thread/prediction/updated":
    case "turn/started":
      return [{ kind: "ignored" }];
    case "turn/completed":
      // A completion whose turn could not be read ends the turn this thread
      // is running: it names no other, and left alone that turn never ends.
      if (
        message.turnUnreadable === true
          ? message.params.threadId !== context.threadId
          : !matchesCorrelation(context, message.params.threadId, message.params.turn.id)
      ) {
        return otherTurnNotification();
      }
      return mapTerminal(context, message.params.turn);
    case "item/started":
    case "item/completed":
      return mapLifecycle(context, message);
    case "item/autoApprovalReview/started":
      return matchesCorrelation(context, message.params.threadId, message.params.turnId)
        ? [{ kind: "ignored" }]
        : otherTurnNotification();
    case "item/autoApprovalReview/completed":
      if (!matchesCorrelation(context, message.params.threadId, message.params.turnId)) {
        return otherTurnNotification();
      }
      return reviewVerdictEvents(context, message.params);
    case "item/agentMessage/delta": {
      if (!matchesCorrelation(context, message.params.threadId, message.params.turnId)) {
        return otherTurnNotification();
      }
      return mapAgentMessageDelta(context, message.params.itemId, message.params.delta);
    }
    case "item/reasoning/summaryTextDelta":
    case "item/reasoning/textDelta": {
      if (!matchesCorrelation(context, message.params.threadId, message.params.turnId)) {
        return otherTurnNotification();
      }
      return streamedEvents(context, "reasoning-delta", message.params.delta);
    }
    // A long command or MCP call shows nothing while it runs; the runner's
    // idle clock would read that as a dead session. The output stays out.
    // A proposed plan's deltas likewise: its completed item is the reply.
    case "item/plan/delta":
    case "item/commandExecution/outputDelta":
    case "item/mcpToolCall/progress":
    case "item/fileChange/patchUpdated": {
      if (!matchesCorrelation(context, message.params.threadId, message.params.turnId)) {
        return otherTurnNotification();
      }
      return livenessEvents(context);
    }
    case "turn/diff/updated": {
      if (!matchesCorrelation(context, message.params.threadId, message.params.turnId)) {
        return otherTurnNotification();
      }
      if (message.params.diff.length === 0) return [{ kind: "ignored" }];
      // A diff past the bound is not shown; the next update replaces it.
      if (Array.from(message.params.diff).length > DIFF_MAX_CHARACTERS) {
        return [{ kind: "ignored" }];
      }
      return [event(context, { kind: "diff", diff: message.params.diff })];
    }
    case "turn/plan/updated": {
      if (!matchesCorrelation(context, message.params.threadId, message.params.turnId)) {
        return otherTurnNotification();
      }
      const results: CodexMappedMessage[] = [];
      const taskIds: string[] = [];
      const occurrences = new Map<string, number>();
      message.params.plan.forEach((step) => {
        const summary = normalized(step.step, SUMMARY_MAX_CHARACTERS);
        if (summary === undefined) return;
        const occurrence = occurrences.get(summary) ?? 0;
        occurrences.set(summary, occurrence + 1);
        const key = semanticTaskKey(summary, occurrence);
        let taskId = context.taskIds.get(key);
        if (taskId === undefined) {
          taskId = context.makeTaskId();
          context.taskIds.set(key, taskId);
        }
        taskIds.push(taskId);
        results.push(
          event(context, {
            kind: "task-progress",
            taskId,
            // A step status this build does not know reads as not started.
            status:
              step.status === "inProgress"
                ? "in-progress"
                : step.status === "completed"
                  ? "completed"
                  : "pending",
            summary,
          }),
        );
      });
      // Codex restates the whole plan, so the steps it left out are gone.
      results.push(event(context, { kind: "task-list", taskIds }));
      return results;
    }
    case "thread/tokenUsage/updated": {
      // The turn's terminal event has gone out, and the ledger keeps the last
      // report the turn sent before it; a later one has no turn to join.
      if (context.terminal) return [{ kind: "ignored" }];
      if (message.params.threadId !== context.threadId) return otherTurnNotification();
      // Usage can arrive after a resumed thread has advanced to its next turn.
      // Stale telemetry neither belongs in the new totals nor fails that turn.
      if (message.params.turnId !== context.turnId) return [{ kind: "ignored" }];
      const { total, last } = message.params.tokenUsage;
      const previous = context.usage?.previous;
      // A resumed thread already contains usage from older turns. The first
      // observation contributes only its last request; later observations
      // contribute their increments. A provider reset starts a new baseline.
      const reset =
        previous === undefined ||
        total.inputTokens < previous.inputTokens ||
        total.outputTokens < previous.outputTokens ||
        total.cachedInputTokens < previous.cachedInputTokens ||
        total.reasoningOutputTokens < previous.reasoningOutputTokens;
      const accumulated = context.usage?.turn;
      const increment = (field: keyof CodexUsage) =>
        (accumulated?.[field] ?? 0) + (reset ? last[field] : total[field] - previous[field]);
      const turn: CodexUsage = {
        inputTokens: increment("inputTokens"),
        outputTokens: increment("outputTokens"),
        cachedInputTokens: increment("cachedInputTokens"),
        reasoningOutputTokens: increment("reasoningOutputTokens"),
      };
      context.usage = { previous: total, turn };
      return [
        event(context, {
          kind: "usage",
          inputTokens: turn.inputTokens,
          outputTokens: turn.outputTokens,
          reasoningTokens: turn.reasoningOutputTokens,
          cacheReadInputTokens: turn.cachedInputTokens,
          // What sits in the window is the last request less its reasoning
          // output, which the model does not keep between turns. The figure
          // stands even when the app-server cannot name the window — a model
          // routed through another account reports null there — because a
          // declared limit can still give it a denominator downstream.
          contextTokens: Math.max(
            0,
            message.params.tokenUsage.last.totalTokens -
              message.params.tokenUsage.last.reasoningOutputTokens,
          ),
          ...(message.params.tokenUsage.modelContextWindow === null ||
          message.params.tokenUsage.modelContextWindow === 0
            ? {}
            : { contextWindow: message.params.tokenUsage.modelContextWindow }),
          // Each turn's input is recorded in the thread as a user message and
          // sent with every later request until Codex compacts the thread;
          // the compaction is its own event, which the turn runner follows.
          promptRetention: "kept",
        }),
      ];
    }
    case "account/rateLimits/updated":
      return rateLimitWindowEvents(context, message.params.rateLimits);
  }
}

/**
 * Codex's own reviewer answered one approval. Only a finished review that
 * approved or denied is a verdict; one that timed out, was aborted, or is
 * still running said nothing about the call, so nothing is journaled for it.
 * The call is named by the reviewed item when Codex gave one, and described
 * by the same reduced line a tool start carries, never the raw action.
 */
function reviewVerdictEvents(
  context: CodexEventContext,
  params: Extract<
    CodexServerMessage,
    { readonly kind: "notification"; readonly method: "item/autoApprovalReview/completed" }
  >["params"],
): ReadonlyArray<CodexMappedMessage> {
  const verdict =
    params.review.status === "approved"
      ? "allow"
      : params.review.status === "denied"
        ? "deny"
        : undefined;
  if (verdict === undefined) return [{ kind: "ignored" }];
  const action = params.action;
  const first = action?.files?.[0];
  const argument =
    action === undefined
      ? undefined
      : action.type === "command"
        ? action.command == null
          ? undefined
          : summarizeStepArgument(action.command)
        : action.type === "execve"
          ? action.program == null
            ? undefined
            : summarizeStepArgument(action.program)
          : action.type === "applyPatch"
            ? first === undefined
              ? undefined
              : confinedRelativePath(context, first)
            : action.type === "networkAccess"
              ? action.host == null
                ? undefined
                : summarizeStepArgument(action.host)
              : undefined;
  const riskLevel = ["low", "medium", "high", "critical"].find(
    (level) => level === params.review.riskLevel,
  ) as "low" | "medium" | "high" | "critical" | undefined;
  const reason = params.review.rationale?.trim();
  // Only a call this turn already started has a row to point at. A review
  // that lands first must not create the tool's state ahead of its start.
  const reviewed =
    params.targetItemId == null ? undefined : context.toolStates.get(params.targetItemId);
  return [
    event(context, {
      kind: "review-verdict",
      verdict,
      ...(reviewed === undefined ? {} : { toolCallId: reviewed.toolCallId }),
      ...(argument === undefined ? {} : { argument }),
      ...(riskLevel === undefined ? {} : { riskLevel }),
      ...(reason === undefined || reason.length === 0 ? {} : { reason: truncate(reason, 280) }),
    }),
  ];
}

/**
 * Codex's account windows, normalized. The app-server names them only by
 * slot (`primary`, `secondary`) and length, so the window name carries both;
 * a percent outside 0–100 is left out rather than clamped, and a window that
 * reports nothing usable is skipped rather than invented.
 */
function rateLimitWindowEvents(
  context: CodexEventContext,
  snapshot: RateLimitSnapshot,
): ReadonlyArray<CodexMappedMessage> {
  const results: CodexMappedMessage[] = [];
  for (const slot of ["primary", "secondary"] as const) {
    const window = snapshot[slot];
    if (window === undefined || window === null || !Number.isFinite(window.usedPercent)) continue;
    const utilization = window.usedPercent / 100;
    if (window.usedPercent < 0 || window.usedPercent > 100) continue;
    const resetsAt = resetTimestamp(window.resetsAt ?? undefined);
    // The reached flag does not say which window ran out, so only a window
    // that is itself full supplies the reset a usage-limit stop reports.
    if (utilization >= 1 && resetsAt !== undefined) {
      context.exhaustedWindowReset = resetsAt;
    }
    results.push(
      event(context, {
        kind: "rate-limit-window",
        window: rateLimitWindowId(
          snapshot.limitId ?? snapshot.normalModelSlug ?? snapshot.limitName ?? undefined,
          slot,
          window.windowDurationMins ?? undefined,
        ),
        status: codexAccountWindowStatus(snapshot, utilization),
        ...(utilization < 0 || utilization > 1 ? {} : { utilization }),
        ...(resetsAt === undefined ? {} : { resetsAt }),
      }),
    );
  }
  return results.length === 0 ? [{ kind: "ignored" }] : results;
}

/**
 * One status rule for a Codex account window, whether it arrives in a mid-turn
 * `account/rateLimits/updated` or from `account/rateLimits/read`. Codex can
 * name the account limit reached (`rateLimitReachedType`) while a window still
 * reads below 100%; the flag outranks the percentage so both paths agree.
 */
export function codexAccountWindowStatus(
  snapshot: RateLimitSnapshot,
  utilization: number,
): "exhausted" | "warning" | "allowed" {
  if (snapshot.rateLimitReachedType !== undefined && snapshot.rateLimitReachedType !== null) {
    return "exhausted";
  }
  return utilization >= 1 ? "exhausted" : utilization >= 0.8 ? "warning" : "allowed";
}

/** Codex reports a reset instant in Unix seconds; milliseconds are accepted too. */
function resetTimestamp(resetsAt: number | undefined): UtcTimestamp | undefined {
  if (resetsAt === undefined || !Number.isFinite(resetsAt) || resetsAt <= 0) return undefined;
  const absolute = resetsAt < 10_000_000_000 ? resetsAt * 1_000 : resetsAt;
  const at = new Date(absolute);
  return Number.isNaN(at.getTime()) ? undefined : (at.toISOString() as UtcTimestamp);
}

/**
 * A request one of Codex's own subagents sent on its own thread, mapped into
 * the turn of the parent session that owns it. The caller has already found
 * that owner through the subagent lineage, so the request is not held to the
 * parent's thread and turn ids; everything else is checked as for the
 * parent's own requests, and the answer goes back by the request's own id.
 */
export function mapCodexSubagentRequest(
  context: CodexEventContext,
  message: CodexServerRequest,
): ReadonlyArray<CodexMappedMessage> {
  if (context.terminal) {
    return protocolFailure("Provider emitted runtime activity after the terminal event.");
  }
  // Codex offers its question form to the root thread only, so a subagent
  // asking is a request no released Codex sends.
  if (
    message.method === "item/tool/requestUserInput" ||
    message.method === "mcpServer/elicitation/request"
  ) {
    return protocolFailure("An agent Codex started asked a question.");
  }
  return message.method === "item/tool/call"
    ? dynamicTool(context, message, "subagent")
    : approval(context, message, "subagent");
}

export function mapCodexMessage(
  context: CodexEventContext,
  message: CodexServerMessage,
): ReadonlyArray<CodexMappedMessage> {
  // A request after the turn ended has no turn to be answered in, so it is
  // never mapped into one.
  if (context.terminal && message.kind === "request") {
    return protocolFailure("Provider emitted runtime activity after the terminal event.");
  }
  // A notification that lands after the turn ended is dropped. Account usage
  // is not turn activity and still describes the account truthfully, so it
  // is read whenever it lands.
  if (
    context.terminal &&
    message.kind === "notification" &&
    message.method !== "account/rateLimits/updated"
  ) {
    return [{ kind: "ignored" }];
  }
  switch (message.kind) {
    case "notification":
      return mapNotification(context, message);
    case "request":
      if (message.method === "mcpServer/elicitation/request")
        return appApprovalRequest(context, message);
      if (message.method === "item/tool/call") return dynamicTool(context, message);
      if (message.method === "item/tool/requestUserInput") {
        return userInputRequest(context, message);
      }
      return approval(context, message);
    // A notification this build does not know, or cannot read, changes
    // nothing it shows.
    case "unknown-notification":
      return [{ kind: "ignored" }];
    case "response":
    case "unsupported-request":
      return protocolFailure(
        "Provider message is not supported by the stable Codex adapter.",
        "unsupported",
      );
  }
}
