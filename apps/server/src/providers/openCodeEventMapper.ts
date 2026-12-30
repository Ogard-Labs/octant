import { agentStoppedEarly } from "@octant/domain/turn-outcome-words";
import type { OpenCodeMessageParts } from "./openCodeMessageParts";
import type {
  CorrelationId,
  ProviderInstanceId,
  ProviderOutputStopReason,
  ProviderRuntimeEvent,
  ProviderSessionId,
  TurnUsage,
  UtcTimestamp,
} from "@octant/contracts";
import { MAX_QUESTION_OPTIONS, OUTSIDE_CONTENT_RESULT_MAX_CHARACTERS } from "@octant/contracts";
import type { Event } from "@opencode-ai/sdk/v2/types";
import { outputStopReason } from "./outputStopReason";
import { outsideContentTarget } from "./outsideContentRead";
import { providerApprovalCall } from "./providerApprovalCall";
import { providerQuestionnaire } from "./providerQuestionnaire";

export interface OpenCodeEventContext {
  readonly instanceId: ProviderInstanceId;
  readonly sessionId: ProviderSessionId;
  readonly correlationId: CorrelationId;
  readonly occurredAt: UtcTimestamp;
  readonly sequenceStart: number;
  readonly messageParts?: OpenCodeMessageParts;
  /**
   * The last step finish the session reported, kept across events so the
   * completed event can carry it. Absent in a one-shot map.
   */
  readonly stopMemory?: { current: ProviderOutputStopReason | undefined };
  /**
   * The calls of outside-content tools still running, by call id, so their
   * success can hand the Watcher what they returned. Absent in a one-shot map,
   * where a read is marked but not read.
   */
  readonly outsideContentCalls?: Map<string, OutsideContentCall>;
}

export interface OutsideContentCall {
  readonly toolName: string;
  readonly source: "web-search" | "web-fetch" | "hosted-tool";
}

/** Most outside-content calls a session remembers at once; a call past it is marked, not read. */
const MAX_OUTSIDE_CONTENT_CALLS = 1024;

/**
 * 2.0.22 ends a turn with `session.execution.interrupted` for a person's Stop
 * (`user`) and for its own reasons (`superseded`, `inactivity`), and also when
 * its server is going down (`shutdown`), which happens when Octant's host
 * stops it mid-turn. Only `shutdown` reaches the mapper under its own name;
 * the others are ordinary interruptions. The pinned SDK types predate it.
 */
export interface OpenCodeShutdownInterruption {
  readonly type: "session.execution.interrupted";
  readonly properties: { readonly sessionID: string; readonly reason: "shutdown" };
}

export interface OpenCodeGoal {
  readonly id: string;
  readonly objective: string;
  readonly status: "active" | "paused" | "complete";
  readonly rounds: number;
  readonly maxRounds: number;
  readonly reason?: string;
}

interface OpenCodeGoalChanged {
  readonly type: "rpc.opencode.goal.changed";
  readonly properties: { readonly sessionID: string; readonly goal: OpenCodeGoal | null };
}

/** The SDK predates shutdown reasons and plugin RPC events. */
export type OpenCodeEvent = Event | OpenCodeShutdownInterruption | OpenCodeGoalChanged;

/**
 * OpenCode's own tools that fetch from outside the machine and hand the model
 * what came back, with the input naming what. `codesearch` queries a hosted
 * code-documentation search, so it reads outside content like a web search.
 * A tool the model's provider runs on its own servers is marked as well (see
 * `providerExecuted`).
 */
const OUTSIDE_CONTENT_TOOLS: ReadonlyMap<
  string,
  { readonly source: "web-search" | "web-fetch" | "hosted-tool"; readonly targetKey: string }
> = new Map([
  ["webfetch", { source: "web-fetch", targetKey: "url" }],
  ["websearch", { source: "web-search", targetKey: "query" }],
  ["codesearch", { source: "web-search", targetKey: "query" }],
]);

const OPENCODE_SHUTDOWN_MESSAGE = agentStoppedEarly("OpenCode");

type RuntimeEventWithoutEnvelope = ProviderRuntimeEvent extends infer RuntimeEvent
  ? RuntimeEvent extends ProviderRuntimeEvent
    ? Omit<RuntimeEvent, "instanceId" | "sessionId" | "sequence" | "correlationId" | "occurredAt">
    : never
  : never;

function normalizeText(value: string): string | undefined {
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

function nonEmptyText(value: string): string | undefined {
  return value.length > 0 ? value : undefined;
}

function nonNegativeInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function nonNegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** A generation uses the same token and cost conventions as a normal session step. */
export function openCodeUsage(
  tokens: {
    readonly input?: unknown;
    readonly output?: unknown;
    readonly reasoning?: unknown;
    readonly cache?: { readonly read?: unknown; readonly write?: unknown } | undefined;
  },
  cost: unknown,
): TurnUsage | undefined {
  const inputTokens = nonNegativeInteger(tokens.input);
  const outputTokens = nonNegativeInteger(tokens.output);
  const reasoningTokens = nonNegativeInteger(tokens.reasoning);
  const cacheReadInputTokens = nonNegativeInteger(tokens.cache?.read);
  const cacheWriteInputTokens = nonNegativeInteger(tokens.cache?.write);
  const costUsd = nonNegativeNumber(cost);
  if (inputTokens === undefined || outputTokens === undefined) {
    // Tolerate malformed usage telemetry without failing a completed step.
    return undefined;
  }
  // OpenCode reports input apart from cache reads and writes. `inputTokens`
  // is all input, cached or not, so context math and the cache hit rate
  // never depend on whether a model caches.
  const allInputTokens = inputTokens + (cacheReadInputTokens ?? 0) + (cacheWriteInputTokens ?? 0);
  // OpenCode also reports output apart from reasoning (it prices the two
  // separately), while `outputTokens` counts thinking and `reasoningTokens`
  // is its part, as every other runtime reports them; a spend ceiling sums
  // input and output only.
  const allOutputTokens = outputTokens + (reasoningTokens ?? 0);
  if (!Number.isSafeInteger(allInputTokens) || !Number.isSafeInteger(allOutputTokens)) {
    return undefined;
  }
  return {
    inputTokens: allInputTokens,
    outputTokens: allOutputTokens,
    ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
    ...(cacheReadInputTokens === undefined ? {} : { cacheReadInputTokens }),
    ...(cacheWriteInputTokens === undefined ? {} : { cacheWriteInputTokens }),
    ...(costUsd === undefined ? {} : { costUsd }),
  };
}

function mappedEvent(
  context: OpenCodeEventContext,
  event: RuntimeEventWithoutEnvelope,
  offset = 0,
): ProviderRuntimeEvent {
  return {
    ...event,
    instanceId: context.instanceId,
    sessionId: context.sessionId,
    sequence: context.sequenceStart + offset,
    correlationId: context.correlationId,
    occurredAt: context.occurredAt,
  } as ProviderRuntimeEvent;
}

function completed(context: OpenCodeEventContext, providerSessionId: string): ProviderRuntimeEvent {
  const value = normalizeText(providerSessionId);
  const stop = context.stopMemory?.current;
  return mappedEvent(
    context,
    value === undefined
      ? { kind: "completed", ...(stop === undefined ? {} : { stopReason: stop }) }
      : {
          kind: "completed",
          resumeCursor: { driverKind: "opencode", value },
          ...(stop === undefined ? {} : { stopReason: stop }),
        },
  );
}

function mapProviderError(
  context: OpenCodeEventContext,
  error: Extract<Event, { type: "session.error" }>["properties"]["error"],
): ProviderRuntimeEvent {
  if (error?.name === "MessageAbortedError") {
    return mappedEvent(context, {
      kind: "interrupted",
      message: "Provider execution was interrupted.",
    });
  }
  if (
    error?.name === "ProviderAuthError" ||
    (error?.name === "APIError" && error.data.statusCode === 401)
  ) {
    return mappedEvent(context, {
      kind: "failed",
      failure: {
        category: "unauthenticated",
        message: "Provider authentication is required.",
      },
    });
  }
  if (error === undefined) {
    return mappedEvent(context, {
      kind: "failed",
      failure: { category: "protocol", message: "Provider returned an invalid error event." },
    });
  }
  return mappedEvent(context, {
    kind: "failed",
    failure: { category: "provider-failed", message: "Provider execution failed." },
  });
}

function mapQuestion(
  context: OpenCodeEventContext,
  requestId: string,
  questions: ReadonlyArray<{
    readonly question: string;
    readonly header?: string;
    readonly options: ReadonlyArray<{ readonly label: string; readonly description?: string }>;
    readonly multiple?: boolean;
    readonly custom?: boolean;
  }>,
): ReadonlyArray<ProviderRuntimeEvent> {
  if (questions.length === 0) return [];
  const normalizedRequestId = normalizeText(requestId);
  if (normalizedRequestId === undefined) return [];
  // The whole set as one questionnaire answered once, when it can be one;
  // OpenCode takes every question's answer, several for a multi-select
  // question, in one form reply.
  const asSet = questions.some((question) => normalizeText(question.question) === undefined)
    ? undefined
    : providerQuestionnaire(
        questions.map((question) => ({
          header: question.header,
          prompt: question.question,
          options: question.options,
          multiple: question.multiple === true,
          allowCustom: question.custom !== false,
        })),
      );
  if (asSet !== undefined) {
    return [
      mappedEvent(context, {
        kind: "user-input-request",
        requestId: normalizedRequestId,
        prompt: asSet.prompt,
        options: [],
        questionnaire: asSet.questionnaire,
      }),
    ];
  }
  // Every question path shares one ceiling of choices, and a question that
  // offers more is refused whole, as Claude and Codex are, rather than asked
  // one at a time with every choice.
  if (
    questions.some(
      (question) =>
        question.multiple === true ||
        normalizeText(question.question) === undefined ||
        question.options.length > MAX_QUESTION_OPTIONS,
    )
  ) {
    return [
      mappedEvent(context, {
        kind: "failed",
        failure: {
          category: "unsupported",
          message:
            "This provider question set is too large to show. Ask at most four questions with up to twenty choices each.",
        },
      }),
    ];
  }
  const count = questions.length;
  return questions.flatMap((question, index) => {
    const prompt = normalizeText(question.question);
    if (prompt === undefined) return [];
    const options = question.options.flatMap((option) => {
      const label = normalizeText(option.label);
      if (label === undefined) return [];
      const rawDescription = option.description;
      const description =
        typeof rawDescription === "string" ? normalizeText(rawDescription) : undefined;
      return [
        {
          label,
          ...(description === undefined ? {} : { description }),
        },
      ];
    });
    return [
      mappedEvent(
        context,
        {
          kind: "user-input-request",
          requestId: normalizedRequestId,
          prompt,
          options,
          // Keep the provider callback here; the connection assigns each
          // question its own answer identity before publishing it.
          ...(count > 1 ? { questionIndex: index + 1, questionCount: count } : {}),
        },
        index,
      ),
    ];
  });
}

/**
 * Whether the model's provider ran the tool itself, such as a hosted web
 * search, so its result reached the model without passing through OpenCode.
 * The SDK reports it as `provider.executed`; the 2.0.22 stream sends a bare
 * `executed`. Octant does not configure hosted tools, but a person's own
 * OpenCode configuration can, so the call is marked rather than assumed away.
 */
function providerExecuted(properties: object): boolean {
  if ("executed" in properties && properties.executed === true) return true;
  if (!("provider" in properties)) return false;
  const provider = properties.provider;
  return (
    typeof provider === "object" &&
    provider !== null &&
    "executed" in provider &&
    provider.executed === true
  );
}

/**
 * The text items of a tool's result, bounded, for the Watcher only: OpenCode
 * hands the model the same items (opencode 2.2.0 `Tool.Content`). A file item
 * names a file, not its contents, and is left out.
 */
function toolContentText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  let text = "";
  for (const item of content) {
    if (typeof item !== "object" || item === null) continue;
    if (!("type" in item) || item.type !== "text" || !("text" in item)) continue;
    if (typeof item.text !== "string") continue;
    text += `${text === "" ? "" : "\n"}${item.text}`;
    if (text.length >= OUTSIDE_CONTENT_RESULT_MAX_CHARACTERS) break;
  }
  return text.slice(0, OUTSIDE_CONTENT_RESULT_MAX_CHARACTERS);
}

/**
 * An event or status this mapping does not know reports nothing, and the turn
 * goes on. OpenCode adds event types between releases; throwing here ended the
 * event loop and failed every session on the server over an event none of
 * them needed. The `never` parameter keeps the switch exhaustive over the
 * pinned SDK's types.
 */
function unmapped(value: never): ReadonlyArray<ProviderRuntimeEvent> {
  void value;
  return [];
}

export function mapOpenCodeEvent(
  context: OpenCodeEventContext,
  event: OpenCodeEvent,
): ReadonlyArray<ProviderRuntimeEvent> {
  if (event.type === "session.execution.interrupted") {
    // Nobody asked for this stop, and the work the turn did up to it is
    // unknown, so the turn ends as failed rather than as a Stop; nothing sends
    // it again on its own.
    return [mappedEvent(context, { kind: "waiting", message: OPENCODE_SHUTDOWN_MESSAGE })];
  }
  // The session tracks the native goal across executions, including idle periods.
  if (event.type === "rpc.opencode.goal.changed") return [];
  const parts = context.messageParts?.accept(event);
  if (parts !== undefined) return parts.map((part, index) => mappedEvent(context, part, index));
  switch (event.type) {
    case "session.next.text.delta": {
      const delta = nonEmptyText(event.properties.delta);
      if (delta === undefined) return [];
      const text = context.messageParts?.withMessageBreak(delta) ?? delta;
      return [mappedEvent(context, { kind: "text-delta", text })];
    }
    case "session.next.reasoning.delta": {
      const text = nonEmptyText(event.properties.delta);
      return text === undefined ? [] : [mappedEvent(context, { kind: "reasoning-delta", text })];
    }
    case "session.next.tool.called": {
      const toolCallId = normalizeText(event.properties.callID);
      const toolName = normalizeText(event.properties.tool);
      if (toolCallId === undefined || toolName === undefined) return [];
      const start = mappedEvent(context, { kind: "tool-start", toolCallId, toolName });
      const outsideContent =
        OUTSIDE_CONTENT_TOOLS.get(toolName) ??
        (providerExecuted(event.properties)
          ? { source: "hosted-tool" as const, targetKey: "query" }
          : undefined);
      if (outsideContent === undefined) return [start];
      if ((context.outsideContentCalls?.size ?? 0) < MAX_OUTSIDE_CONTENT_CALLS) {
        context.outsideContentCalls?.set(toolCallId, { toolName, source: outsideContent.source });
      }
      const requested = event.properties.input[outsideContent.targetKey];
      const target = outsideContentTarget(typeof requested === "string" ? requested : undefined);
      return [
        start,
        mappedEvent(
          context,
          {
            kind: "outside-content-read",
            toolCallId,
            toolName,
            source: outsideContent.source,
            ...(target === undefined ? {} : { target }),
          },
          1,
        ),
      ];
    }
    case "session.next.tool.progress": {
      const toolCallId = normalizeText(event.properties.callID);
      return toolCallId === undefined
        ? []
        : [
            mappedEvent(context, {
              kind: "tool-progress",
              toolCallId,
              message: "Tool is running.",
            }),
          ];
    }
    case "session.next.tool.success": {
      const toolCallId = normalizeText(event.properties.callID);
      if (toolCallId === undefined) return [];
      const success = { kind: "tool-success" as const, toolCallId, summary: "Tool completed." };
      const call = context.outsideContentCalls?.get(toolCallId);
      context.outsideContentCalls?.delete(toolCallId);
      const text = call === undefined ? "" : toolContentText(event.properties.content);
      if (call === undefined || text.trim() === "") return [mappedEvent(context, success)];
      return [
        mappedEvent(context, {
          kind: "outside-content-result",
          toolCallId,
          toolName: call.toolName,
          source: call.source,
          text,
        }),
        mappedEvent(context, success, 1),
      ];
    }
    case "session.next.tool.failed": {
      const toolCallId = normalizeText(event.properties.callID);
      if (toolCallId !== undefined) context.outsideContentCalls?.delete(toolCallId);
      return toolCallId === undefined
        ? []
        : [
            mappedEvent(context, {
              kind: "tool-failure",
              toolCallId,
              message: "Tool failed.",
            }),
          ];
    }
    case "session.next.step.ended": {
      const stop = outputStopReason(event.properties.finish);
      if (context.stopMemory !== undefined && stop !== undefined) {
        context.stopMemory.current = stop;
      }
      const usage = openCodeUsage(event.properties.tokens, event.properties.cost);
      return usage ? [mappedEvent(context, { kind: "usage", ...usage })] : [];
    }
    case "session.next.step.failed":
      return [
        mappedEvent(context, {
          kind: "failed",
          failure: { category: "provider-failed", message: "Provider execution failed." },
        }),
      ];
    case "file.edited": {
      const path = normalizeText(event.properties.file);
      return path === undefined
        ? []
        : [mappedEvent(context, { kind: "file-change", path, change: "modified" })];
    }
    case "session.diff": {
      const diff = event.properties.diff
        .flatMap(({ file, patch }) => {
          const normalizedFile = file === undefined ? undefined : normalizeText(file);
          const normalizedPatch = patch === undefined ? undefined : nonEmptyText(patch);
          const value = [normalizedFile, normalizedPatch].filter(
            (part): part is string => part !== undefined,
          );
          return value.length === 0 ? [] : [value.join("\n")];
        })
        .join("\n\n");
      return diff.length === 0 ? [] : [mappedEvent(context, { kind: "diff", diff })];
    }
    case "todo.updated": {
      const events: ProviderRuntimeEvent[] = [];
      const taskIds: string[] = [];
      event.properties.todos.forEach((todo, index) => {
        const summary = normalizeText(todo.content);
        if (summary === undefined) return;
        const status =
          todo.status === "in_progress"
            ? "in-progress"
            : todo.status === "completed"
              ? "completed"
              : todo.status === "cancelled"
                ? "failed"
                : "pending";
        const taskId = `task-${index + 1}`;
        taskIds.push(taskId);
        events.push(
          mappedEvent(
            context,
            {
              kind: "task-progress",
              taskId,
              status,
              summary,
            },
            events.length,
          ),
        );
      });
      // OpenCode sends the whole list, so a todo it no longer lists is gone and
      // an empty list clears the panel. A list with no readable todo says nothing.
      if (events.length === 0 && event.properties.todos.length > 0) return events;
      events.push(mappedEvent(context, { kind: "task-list", taskIds }, events.length));
      return events;
    }
    // The driver renames OpenCode's `permission.asked` to this name before
    // mapping (`adaptOpenCodeEvent`), since the SDK types give the bare
    // name the shape OpenCode 1 sent.
    case "permission.v2.asked": {
      const requestId = normalizeText(event.properties.id);
      const action = normalizeText(event.properties.action);
      const toolCallId = normalizeText(event.properties.source?.callID ?? "");
      return requestId === undefined || action === undefined
        ? []
        : [
            mappedEvent(context, {
              kind: "approval-request",
              requestId,
              action,
              description: "Approval is required for this action.",
              ...(toolCallId === undefined ? {} : { toolCallId }),
            }),
          ];
    }
    // A question reaches the mapper only as the driver's reading of a
    // question form (`openCodeQuestionForm`).
    case "question.v2.asked":
      return mapQuestion(context, event.properties.id, event.properties.questions);
    case "session.status":
      switch (event.properties.status.type) {
        case "idle":
          return [completed(context, event.properties.sessionID)];
        case "retry":
          // OpenCode keeps working the turn after a retry. Every mode ends a
          // turn on `waiting`, so reporting the retry that way stopped the
          // turn while OpenCode still finished it.
          return [];
        case "busy":
          return [];
        default:
          return unmapped(event.properties.status);
      }
    case "session.idle":
      // A call the turn left without an outcome never reports one now.
      context.outsideContentCalls?.clear();
      return [completed(context, event.properties.sessionID)];
    case "session.error":
      return [mapProviderError(context, event.properties.error)];

    case "models-dev.refreshed":
    case "integration.updated":
    case "integration.connection.updated":
    case "catalog.updated":
    case "session.created":
    case "session.updated":
    case "session.deleted":
    case "message.updated":
    case "message.removed":
    case "message.part.updated":
    case "message.part.removed":
    case "session.next.agent.switched":
    case "session.next.model.switched":
    case "session.next.moved":
    case "session.next.prompted":
    case "session.next.prompt.admitted":
    case "session.next.context.updated":
    case "session.next.synthetic":
    case "session.next.shell.started":
    case "session.next.shell.ended":
    case "session.next.step.started":
    case "session.next.text.started":
    case "session.next.text.ended":
    case "session.next.reasoning.started":
    case "session.next.reasoning.ended":
    case "session.next.tool.input.started":
    case "session.next.tool.input.delta":
    case "session.next.tool.input.ended":
    case "session.next.retried":
    case "session.next.compaction.started":
    case "session.next.compaction.delta":
    case "session.next.compaction.ended":
    case "session.next.revert.staged":
    case "session.next.revert.cleared":
    case "session.next.revert.committed":
    case "message.part.delta":
    case "installation.updated":
    case "installation.update-available":
    case "reference.updated":
    case "permission.v2.replied":
    case "permission.asked":
    case "question.asked":
    case "plugin.added":
    case "project.directories.updated":
    case "file.watcher.updated":
    case "pty.created":
    case "pty.updated":
    case "pty.exited":
    case "pty.deleted":
    case "question.v2.replied":
    case "question.v2.rejected":
    case "lsp.updated":
    case "permission.replied":
    case "tui.prompt.append":
    case "tui.command.execute":
    case "tui.toast.show":
    case "tui.session.select":
    case "mcp.tools.changed":
    case "mcp.browser.open.failed":
    case "command.executed":
    case "project.updated":
    case "question.replied":
    case "question.rejected":
    case "session.compacted":
    case "vcs.branch.updated":
    case "workspace.ready":
    case "workspace.failed":
    case "workspace.status":
    case "worktree.ready":
    case "worktree.failed":
    case "server.connected":
    case "global.disposed":
    case "server.instance.disposed":
      return [];
    default:
      return unmapped(event);
  }
}

/**
 * The pending call an OpenCode permission names, for an automatic reviewer:
 * its patterns and the metadata it carries (a command, a path).
 */
export function openCodeApprovalCall(
  action: string,
  properties: object,
): ReturnType<typeof providerApprovalCall> {
  const record = properties as Record<string, unknown>;
  const metadata =
    typeof record.metadata === "object" && record.metadata !== null ? record.metadata : {};
  const call = providerApprovalCall({
    tool: action,
    arguments: {
      ...metadata,
      ...(record.patterns === undefined ? {} : { patterns: record.patterns }),
      ...openCodeV2Targets(action, record.resources),
    },
  });
  return call;
}

/**
 * A v2 permission names what it targets in `resources`: the files an edit or
 * read reaches, the command a shell call runs, or the address a fetch opens.
 * Several commands are not one command a rule could read, so they stay
 * patterns for the model.
 */
function openCodeV2Targets(action: string, resources: unknown): Record<string, unknown> {
  if (!Array.isArray(resources)) return {};
  const targets = resources.filter((entry): entry is string => typeof entry === "string");
  if (targets.length === 0) return {};
  const kind = action.toLowerCase();
  if (kind === "bash" || kind === "shell") {
    return targets.length === 1 ? { command: targets[0] } : { patterns: targets };
  }
  if (kind.includes("fetch") || kind.includes("web")) {
    return targets.length === 1 ? { url: targets[0] } : { patterns: targets };
  }
  return { paths: targets };
}
