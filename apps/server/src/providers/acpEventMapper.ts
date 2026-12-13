import { createHash } from "node:crypto";
import type {
  CorrelationId,
  ProviderFailure,
  ProviderInstanceId,
  ProviderRuntimeEvent,
  ProviderSessionId,
  UtcTimestamp,
  ProviderApprovalCall,
} from "@octant/contracts";
import { OUTSIDE_CONTENT_RESULT_MAX_CHARACTERS } from "@octant/contracts";
import type { AcpServerNotification, AcpServerRequest } from "./acpProtocol";
import { outsideContentTarget, outsideContentToolName } from "./outsideContentRead";
import { boundedChildFinalSummary } from "@octant/provider-sdk/child-observations";
import { providerApprovalCall } from "./providerApprovalCall";

const STREAM_CHUNK_CHARACTERS = 65_536;
const LABEL_MAX_CHARACTERS = 256;
const SUMMARY_MAX_CHARACTERS = 1_024;

interface AcpToolState {
  readonly toolCallId: string;
  terminal: boolean;
  title?: string;
  kind?: string;
  /** Set once the call has marked the thread as reading outside content. */
  outsideContentReported?: true;
  /** The source the read was reported under, so its result is handed to the Watcher under it. */
  outsideContentSource?: "web-search" | "web-fetch";
  /** The subagent this call started, once the agent named its session. */
  childAgentId?: string;
  /** The agent that subagent runs as, when the agent named it. */
  childAgentName?: string;
  /** Paired with a request the agent then made for one of the host's tools. */
  handedToHost?: true;
}

/** Where the agent's own text stands in this turn, once it has written any. */
interface AcpAgentTextState {
  /** A tool call or tool call update arrived after the last text. */
  toolStepSince: boolean;
  endsWithNewline: boolean;
}

export interface AcpEventContext {
  readonly instanceId: ProviderInstanceId;
  readonly sessionId: ProviderSessionId;
  readonly correlationId: CorrelationId;
  readonly occurredAt: UtcTimestamp;
  readonly sourceSessionId: string;
  /** Human-readable provider name used in protocol failure messages. */
  readonly displayName: string;
  sequence: number;
  terminal: boolean;
  readonly tools: Map<string, AcpToolState>;
  readonly requestIds: Map<string | number, string>;
  readonly makeRequestId: () => string;
  /** The profile's `childRunMetaKey`: where a call names the subagent it started. */
  readonly childRunMetaKey?: string;
  /** Native launch calls that can delegate to several agents in one batch. */
  readonly observesSubagentBatches?: true;
  /** A command stays visible alongside the provider's changing plan. */
  goalCommand?: { readonly taskId: string; readonly summary: string };
  /** The profile's `unnamedPermissionDescription`. */
  readonly unnamedPermissionDescription?: string;
  /** The profile's `unseenChildCalls`. */
  readonly unseenChildCalls?: { readonly readOnlyAgents: ReadonlyArray<string> };
  /**
   * The profile's `toleratesStrayUpdates`. Session updates are read
   * tolerantly for every agent; the flag now only decides how a permission
   * request with no plain allow option is read.
   */
  readonly toleratesStrayUpdates?: true;
  /**
   * The calls Octant never saw that an agent without child sessions asked
   * permission for, each already journaled as a subagent run.
   */
  unattributedSubagentRuns?: Set<string>;
  /** Unset until the agent writes its first text of the turn. */
  agentText?: AcpAgentTextState;
}

export type AcpMappedNotification =
  | { readonly kind: "event"; readonly event: ProviderRuntimeEvent }
  | { readonly kind: "ignored" }
  | { readonly kind: "protocol-failure"; readonly failure: ProviderFailure };

export type AcpMappedPermission =
  | {
      readonly kind: "approval";
      readonly requestId: string;
      readonly providerRequestId: string | number;
      /** The ACP tool kind the agent declared, or `tool` when it named none. */
      readonly toolKind: string;
      /** Absent where the agent offers only its remember-this option. */
      readonly allowOptionId?: string;
      /** The agent's own remember-this option, where it offers one. */
      readonly allowAlwaysOptionId?: string;
      readonly rejectOptionId: string;
      readonly event: ProviderRuntimeEvent;
      /** Events journaled before the approval, in order. */
      readonly preceding?: ReadonlyArray<ProviderRuntimeEvent>;
      /** The pending call, for an automatic reviewer; never on the event. */
      readonly call?: ProviderApprovalCall;
    }
  | {
      readonly kind: "question";
      readonly requestId: string;
      readonly providerRequestId: string | number;
      readonly optionIds: ReadonlyMap<string, string>;
      readonly skipOptionId?: string;
      readonly event: ProviderRuntimeEvent;
    }
  | { readonly kind: "protocol-failure"; readonly failure: ProviderFailure };

type RuntimeEventWithoutEnvelope = ProviderRuntimeEvent extends infer RuntimeEvent
  ? RuntimeEvent extends ProviderRuntimeEvent
    ? Omit<RuntimeEvent, "instanceId" | "sessionId" | "sequence" | "correlationId" | "occurredAt">
    : never
  : never;

function mappedEvent(
  context: AcpEventContext,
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
  return event;
}

function event(
  context: AcpEventContext,
  value: RuntimeEventWithoutEnvelope,
): AcpMappedNotification {
  const mapped = mappedEvent(context, value);
  context.sequence += 1;
  return { kind: "event", event: mapped };
}

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function string(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function normalized(value: unknown, maximum: number): string | undefined {
  const raw = string(value)?.trim();
  if (raw === undefined || raw.length === 0) return undefined;
  const characters = Array.from(raw);
  return characters.length <= maximum ? raw : `${characters.slice(0, maximum - 1).join("")}…`;
}

function streamed(
  context: AcpEventContext,
  kind: "text-delta" | "reasoning-delta",
  value: unknown,
): ReadonlyArray<AcpMappedNotification> {
  const text = string(value);
  if (text === undefined || text.length === 0) return [{ kind: "ignored" }];
  const characters = Array.from(text);
  const results: AcpMappedNotification[] = [];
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

// ACP gives an agent message no ID and no end, and a turn's deltas are joined
// into one transcript. A tool step is the one sign that a message ended: an
// agent's note before a tool and its text after it otherwise read as one
// sentence ("…the repository.Let me…"). Thought, plan, and usage updates
// arrive inside a message, so they end nothing.
function agentText(context: AcpEventContext, value: unknown): ReadonlyArray<AcpMappedNotification> {
  const text = string(value);
  if (text === undefined || text.length === 0) return [{ kind: "ignored" }];
  const previous = context.agentText;
  const separator =
    previous?.toolStepSince === true && !previous.endsWithNewline && !text.startsWith("\n")
      ? "\n\n"
      : "";
  context.agentText = { toolStepSince: false, endsWithNewline: text.endsWith("\n") };
  return streamed(context, "text-delta", `${separator}${text}`);
}

function taskId(summary: string): string {
  return `task-${createHash("sha256").update(summary).digest("hex").slice(0, 16)}`;
}

// A failed ACP tool call carries its reason as a text content item, not in the
// title; a provider that sends none still renders the honest generic sentence.
// `rawOutput` is deliberately not a fallback: it is an opaque provider payload
// that can hold stdout, file contents, or credentials, and this text is
// journaled and exported, where raw provider payloads must never appear.
function toolFailureReason(update: Readonly<Record<string, unknown>>): string | undefined {
  const items = Array.isArray(update.content) ? update.content : [];
  for (const item of items) {
    const entry = record(item);
    if (entry?.type !== "content") continue;
    const text = normalized(record(entry.content)?.text, SUMMARY_MAX_CHARACTERS);
    if (text !== undefined) return text;
  }
  return undefined;
}

function mapTool(
  context: AcpEventContext,
  update: Readonly<Record<string, unknown>>,
): ReadonlyArray<AcpMappedNotification> {
  const providerId = normalized(update.toolCallId, LABEL_MAX_CHARACTERS);
  // An update that names no call has no row to land on.
  if (providerId === undefined) return [{ kind: "ignored" }];
  const state = context.tools.get(providerId);
  if (update.sessionUpdate === "tool_call") {
    if (state !== undefined) {
      // A repeated start restates the call: it is read as an update.
      return mapTool(context, { ...update, sessionUpdate: "tool_call_update" });
    }
    // A tool_call may carry its kind but no title; the kind is still the
    // provider's own bounded word for the call and reads better than a bare
    // fallback. The provider's call ID never doubles as the display name.
    const toolKind = normalized(update.kind, LABEL_MAX_CHARACTERS);
    const title = normalized(update.title, LABEL_MAX_CHARACTERS) ?? toolKind ?? "Tool";
    const created = {
      toolCallId: `tool-${context.tools.size + 1}`,
      terminal: false,
      title,
      ...(toolKind === undefined ? {} : { kind: toolKind }),
    };
    context.tools.set(providerId, created);
    return [
      event(context, { kind: "tool-start", toolCallId: created.toolCallId, toolName: title }),
      ...outsideContentRead(context, created, update),
      ...childRun(context, created, update),
    ];
  }
  if (state === undefined) {
    // An update for a call never started (a subagent's call) starts it first.
    return [
      ...mapTool(context, { ...update, sessionUpdate: "tool_call" }),
      ...mapTool(context, update),
    ];
  }
  // A finished call stays finished.
  if (state.terminal) return [{ kind: "ignored" }];
  const title = normalized(update.title, SUMMARY_MAX_CHARACTERS);
  const toolKind = normalized(update.kind, LABEL_MAX_CHARACTERS);
  if (title !== undefined) state.title = title;
  if (toolKind !== undefined) state.kind = toolKind;
  // An agent may name the kind only once the call is under way.
  const read = [
    ...outsideContentRead(context, state, update),
    ...outsideContentResult(context, state, update),
  ];
  const status = string(update.status);
  if (status === "completed") {
    state.terminal = true;
    return [
      ...read,
      event(context, {
        kind: "tool-success",
        toolCallId: state.toolCallId,
        summary: "Tool completed.",
      }),
      ...childRun(context, state, update, "completed"),
    ];
  }
  if (status === "failed") {
    state.terminal = true;
    return [
      ...read,
      event(context, {
        kind: "tool-failure",
        toolCallId: state.toolCallId,
        message: toolFailureReason(update) ?? "Tool failed.",
      }),
      ...childRun(context, state, update, "failed"),
    ];
  }
  return [
    ...read,
    event(context, {
      kind: "tool-progress",
      toolCallId: state.toolCallId,
      message: normalized(update.title, SUMMARY_MAX_CHARACTERS) ?? "Tool is running.",
    }),
    ...childRun(context, state, update),
  ];
}

// The CLI reports a single launch even when several subagents run in
// parallel. Only the parent call is observable. Never infer individual
// children, transcript access, or a completed task from a launch receipt.
function subagentBatch(
  context: AcpEventContext,
  state: AcpToolState,
  update: Readonly<Record<string, unknown>>,
  ended?: "completed" | "failed",
): ReadonlyArray<AcpMappedNotification> {
  const meta = record(update._meta);
  const swarm = record(record(meta?.antigravity)?.swarm);
  const input = record(update.rawInput);
  const launch =
    swarm?.tool === "swarm"
      ? swarm.action === "add"
      : /^Run(?:ning)? (?:invoke_subagent|start_subagent)\??$/u.test(state.title ?? "");
  const first = state.childAgentId === undefined;
  if (
    first &&
    (update.sessionUpdate !== "tool_call" ||
      !launch ||
      meta?.is_mcp_tool_call === true ||
      (state.kind !== undefined && state.kind !== "other"))
  )
    return [];
  if (!first && ended === undefined) return [];
  const calls = Array.isArray(input?.Subagents) ? input.Subagents : [input];
  const task = normalized(
    calls
      .slice(0, 8)
      .flatMap((item) => {
        const member = record(item);
        const role = normalized(member?.Role ?? member?.role, 64);
        const prompt = normalized(member?.Prompt ?? member?.prompt, 140)?.split("\n")[0];
        return [role, prompt].filter(Boolean).join(" · ");
      })
      .filter(Boolean)
      .join(", "),
    200,
  );
  const childAgentId = state.childAgentId ?? `batch-${context.correlationId}-${state.toolCallId}`;
  state.childAgentId = childAgentId;
  return [
    event(context, {
      kind: "child-agent-activity",
      childAgentId,
      ...(task === undefined ? {} : { task }),
      status: ended ?? "running",
      summary:
        ended === undefined
          ? "Antigravity started a subagent batch."
          : ended === "failed"
            ? "The subagent call failed."
            : "The subagent call returned.",
    }),
  ];
}

/**
 * A call that started one of the agent's own subagents, shown as a child run
 * once the agent names the child's session under the profile's
 * `childRunMetaKey`: running when first named, then finished or failed with
 * the call. The task is the first line of what the agent sent the child.
 * The child's closing answer, which Mistral Vibe's source puts under
 * `response` once the call finished, is carried for the person to read and
 * never sent to a model. The agent names no model or token counts for its
 * child, so those stay unknown.
 */
function childRun(
  context: AcpEventContext,
  state: AcpToolState,
  update: Readonly<Record<string, unknown>>,
  ended?: "completed" | "failed",
): ReadonlyArray<AcpMappedNotification> {
  if (context.observesSubagentBatches) return subagentBatch(context, state, update, ended);
  if (context.childRunMetaKey === undefined) return [];
  const meta = record(update._meta);
  // The agent is named on the call's start, before the child exists.
  const agent = normalized(string(meta?.agent), 64);
  if (agent !== undefined) state.childAgentName = agent;
  const reported = string(meta?.[context.childRunMetaKey])?.trim();
  const named =
    reported !== undefined && reported.length > 0 && reported.length <= 255 ? reported : undefined;
  const firstSeen = state.childAgentId === undefined && named !== undefined;
  if (firstSeen) state.childAgentId = named;
  const childAgentId = state.childAgentId;
  if (childAgentId === undefined || (!firstSeen && ended === undefined)) return [];
  const task = normalized(string(meta?.task)?.split("\n")[0], 200);
  const status = ended ?? "running";
  const finalSummary =
    status === "completed" ? boundedChildFinalSummary(string(meta?.response)) : undefined;
  const unseen = context.unseenChildCalls;
  if (unseen === undefined) {
    return [
      event(context, {
        kind: "child-agent-activity",
        childAgentId,
        ...(task === undefined ? {} : { task }),
        ...(finalSummary === undefined ? {} : { finalSummary }),
        status,
        summary:
          status === "running"
            ? `${context.displayName} is running a subagent.`
            : status === "completed"
              ? "The subagent finished."
              : "The subagent stopped before it finished.",
      }),
    ];
  }
  // The agent's child calls never reach Octant, so the record names the
  // agent the subagent ran as and says plainly what Octant could not see.
  const runsAs =
    state.childAgentName === undefined ? "a subagent" : `its "${state.childAgentName}" subagent`;
  const readsOnly =
    state.childAgentName !== undefined && unseen.readOnlyAgents.includes(state.childAgentName);
  const results: AcpMappedNotification[] = [
    event(context, {
      kind: "child-agent-activity",
      childAgentId,
      ...(task === undefined ? {} : { task }),
      ...(finalSummary === undefined ? {} : { finalSummary }),
      status,
      summary:
        status === "running"
          ? `${context.displayName} is running ${runsAs}. Octant cannot see its tool calls${
              readsOnly ? "" : ", and that agent may approve them itself"
            }.`
          : status === "completed"
            ? "The subagent finished."
            : "The subagent stopped before it finished.",
    }),
  ];
  // An agent that may read outside content does so where Octant cannot see
  // it, so its run marks the thread as one would; Vibe's read-only built-in
  // reads only the Project.
  if (firstSeen && !readsOnly && state.outsideContentReported !== true) {
    state.outsideContentReported = true;
    results.push(
      event(context, {
        kind: "outside-content-read",
        toolCallId: state.toolCallId,
        toolName: outsideContentToolName(`subagent ${state.childAgentName ?? "unnamed"}`),
        source: "hosted-tool",
      }),
    );
  }
  return results;
}

/**
 * ACP's `fetch` kind is a tool "retrieving external data", which the agent
 * runs itself and hands to the model, so the thread is marked the first time
 * a call is seen with it. Its `search` kind covers local file searches too, so
 * only a search that names a query and no place to look is taken for a web
 * search; one that names a path, pattern, or glob is a file search.
 */
function outsideContentRead(
  context: AcpEventContext,
  state: AcpToolState,
  update: Readonly<Record<string, unknown>>,
): ReadonlyArray<AcpMappedNotification> {
  if (state.outsideContentReported === true) return [];
  const input = record(update.rawInput);
  const query = string(input?.query);
  const source =
    state.kind === "fetch"
      ? ("web-fetch" as const)
      : state.kind === "search" &&
          query !== undefined &&
          input !== undefined &&
          !Object.keys(input).some((key) => FILE_SEARCH_INPUT_KEYS.has(key))
        ? ("web-search" as const)
        : undefined;
  if (source === undefined) return [];
  state.outsideContentReported = true;
  state.outsideContentSource = source;
  const target = outsideContentTarget(
    source === "web-fetch" ? (string(input?.url) ?? state.title) : query,
  );
  return [
    event(context, {
      kind: "outside-content-read",
      toolCallId: state.toolCallId,
      // A late title is bounded for a summary, not a label, and an agent may
      // name the address it fetches in it.
      toolName: outsideContentToolName(state.title),
      source,
      ...(target === undefined ? {} : { target }),
    }),
  ];
}

/**
 * The text an outside-content call returned, when the agent put it in the
 * call's content items. Only the Watcher reads it: `rawOutput` stays unread
 * for the reason `toolFailureReason` gives, and nothing here is journaled.
 */
function outsideContentResult(
  context: AcpEventContext,
  state: AcpToolState,
  update: Readonly<Record<string, unknown>>,
): ReadonlyArray<AcpMappedNotification> {
  if (state.outsideContentSource === undefined || !Array.isArray(update.content)) return [];
  let text = "";
  for (const item of update.content) {
    const entry = record(item);
    if (entry?.type !== "content") continue;
    const part = string(record(entry.content)?.text);
    if (part !== undefined) text += `${text === "" ? "" : "\n"}${part}`;
  }
  if (text.trim() === "") return [];
  return [
    event(context, {
      kind: "outside-content-result",
      toolCallId: state.toolCallId,
      toolName: outsideContentToolName(state.title),
      source: state.outsideContentSource,
      text: text.slice(0, OUTSIDE_CONTENT_RESULT_MAX_CHARACTERS),
    }),
  ];
}

// Inputs a file search names where to look with. A search carrying any of
// them is never taken for a web search.
const FILE_SEARCH_INPUT_KEYS: ReadonlySet<string> = new Set([
  "path",
  "paths",
  "pattern",
  "patterns",
  "glob",
  "include",
  "exclude",
  "file",
  "files",
  "file_path",
  "filePath",
  "dir",
  "directory",
  "cwd",
  "root",
]);

/**
 * The agent's own report of a call it is now handing to the host as a request
 * for the host tool `toolName`, when exactly one report can be it: an open
 * call, not already paired, whose title names Octant and the tool (agents
 * spell an MCP call `mcp__octant-browser__read`, `read (octant-browser MCP
 * Server)` or `Tool: octant-browser/read`). An agent titles its calls freely,
 * so anything less certain names nothing, and the report stays recorded as
 * the agent's own call.
 */
export function acpReportOfHostTool(
  context: AcpEventContext,
  toolName: string,
): string | undefined {
  const wanted = toolName.toLowerCase();
  const candidates = [...context.tools.values()].filter((state) => {
    if (state.terminal || state.handedToHost === true || state.title === undefined) return false;
    const title = state.title.toLowerCase();
    return title.includes("octant") && title.split(/[^a-z0-9_]+|__/).includes(wanted);
  });
  const only = candidates.length === 1 ? candidates[0] : undefined;
  if (only === undefined) return undefined;
  only.handedToHost = true;
  return only.toolCallId;
}

/**
 * No session update ends the turn. One this mapper cannot place (a repeated
 * start, a call it never saw, another session's, one after the turn ended, a
 * plan status it does not know) is read as the nearest thing it knows or
 * dropped, because every agent release sends some and each used to fail the
 * turn for all agents but one. Permission requests keep their own fail-closed
 * checks.
 */
export function mapAcpNotification(
  context: AcpEventContext,
  notification: AcpServerNotification,
): ReadonlyArray<AcpMappedNotification> {
  if (notification.params.sessionId !== context.sourceSessionId) {
    // A subagent's own session reports under its id. Such an update is
    // dropped, never applied to this session.
    return [{ kind: "ignored" }];
  }
  if (context.terminal) {
    // Usage, background-command replies and scheduled wakes arrive after the
    // prompt answered; they change nothing about the finished turn.
    return [{ kind: "ignored" }];
  }
  const update = notification.params.update;
  switch (update.sessionUpdate) {
    case "agent_message_chunk":
      return agentText(context, record(update.content)?.text);
    case "agent_thought_chunk":
      return streamed(context, "reasoning-delta", record(update.content)?.text);
    case "tool_call":
    case "tool_call_update":
      if (context.agentText !== undefined) context.agentText.toolStepSince = true;
      return mapTool(context, update);
    case "plan": {
      const entries = Array.isArray(update.entries) ? update.entries : undefined;
      if (entries === undefined) return [{ kind: "ignored" }];
      const results: AcpMappedNotification[] = [];
      const taskIds: string[] = context.goalCommand ? [context.goalCommand.taskId] : [];
      for (const candidate of entries) {
        const item = record(candidate);
        const summary = normalized(item?.content, SUMMARY_MAX_CHARACTERS);
        // An entry with no text has nothing to show and is left out.
        if (summary === undefined) continue;
        const status = item?.status;
        // A status this build does not know reads as not started.
        const normalizedStatus =
          status === "in_progress"
            ? "in-progress"
            : status === "completed"
              ? "completed"
              : status === "failed"
                ? "failed"
                : "pending";
        const id = taskId(summary);
        taskIds.push(id);
        results.push(
          event(context, {
            kind: "task-progress",
            taskId: id,
            status: normalizedStatus,
            summary,
          }),
        );
      }
      // Each plan update is the complete list, so an entry it omits is gone.
      results.push(event(context, { kind: "task-list", taskIds }));
      return results;
    }
    case "config_option_update":
    case "available_commands_update":
      return [{ kind: "ignored" }];
    default:
      return [{ kind: "ignored" }];
  }
}

/**
 * The record of a subagent run Octant learns of only through a permission
 * request naming a call it never saw, from an agent that names no child
 * session (every ACP agent but Mistral Vibe, whose child runs carry their own
 * record). The first such request for a call journals a child run that says
 * Octant cannot see its tool calls or when it ends, as a Vibe custom-agent
 * run does, and marks the thread as having read outside content, since the
 * subagent may have done so unseen.
 */
function unattributedSubagentRun(
  context: AcpEventContext,
  toolCallId: string,
  requestId: string,
): ReadonlyArray<ProviderRuntimeEvent> {
  if (context.unnamedPermissionDescription === undefined || context.childRunMetaKey !== undefined) {
    return [];
  }
  const trimmed = toolCallId.trim();
  const childAgentId = trimmed.length > 0 && trimmed.length <= 255 ? trimmed : requestId;
  const runs = (context.unattributedSubagentRuns ??= new Set());
  if (runs.has(childAgentId)) return [];
  runs.add(childAgentId);
  const results: ProviderRuntimeEvent[] = [];
  for (const value of [
    {
      kind: "child-agent-activity",
      childAgentId,
      status: "running",
      summary: `${context.displayName} is running a subagent. Octant cannot see its tool calls or when it ends, only the approvals it asks for.`,
    },
    {
      kind: "outside-content-read",
      toolCallId: childAgentId,
      toolName: outsideContentToolName("subagent unnamed"),
      source: "hosted-tool",
    },
  ] as const satisfies ReadonlyArray<RuntimeEventWithoutEnvelope>) {
    results.push(mappedEvent(context, value));
    context.sequence += 1;
  }
  return results;
}

export function mapAcpPermissionRequest(
  context: AcpEventContext,
  request: AcpServerRequest,
): AcpMappedPermission {
  if (request.params.sessionId !== context.sourceSessionId) {
    return {
      kind: "protocol-failure",
      failure: {
        category: "protocol",
        message: `${context.displayName} request did not match the active session.`,
      },
    };
  }
  if (context.requestIds.has(request.id)) {
    return {
      kind: "protocol-failure",
      failure: {
        category: "protocol",
        message: `${context.displayName} repeated a permission request ID.`,
      },
    };
  }
  const tool = context.tools.get(request.params.toolCall.toolCallId);
  if (
    tool === undefined &&
    normalized(request.params.toolCall.title, SUMMARY_MAX_CHARACTERS) === undefined &&
    context.unnamedPermissionDescription === undefined
  ) {
    return {
      kind: "protocol-failure",
      failure: {
        category: "protocol",
        message: `${context.displayName} permission request did not identify a known tool.`,
      },
    };
  }
  const title =
    normalized(request.params.toolCall.title, SUMMARY_MAX_CHARACTERS) ??
    tool?.title ??
    context.unnamedPermissionDescription ??
    "Tool requires permission";
  const toolKind = request.params.toolCall.kind ?? tool?.kind ?? "tool";
  const requestId = context.makeRequestId();
  context.requestIds.set(request.id, requestId);
  const questionOptions = request.params.options.filter((option) =>
    /^q0_opt_\d+$/.test(option.optionId),
  );
  if (questionOptions.length > 0) {
    const options = questionOptions.map((option) => ({ label: option.name }));
    const optionIds = new Map(questionOptions.map((option) => [option.name, option.optionId]));
    const skipOptionId = request.params.options.find(
      (option) => option.optionId === "q0_skip",
    )?.optionId;
    return {
      kind: "question",
      requestId,
      providerRequestId: request.id,
      optionIds,
      ...(skipOptionId === undefined ? {} : { skipOptionId }),
      event: mappedEvent(context, {
        kind: "user-input-request",
        requestId,
        prompt: title,
        options,
      }),
    };
  }
  const allow = request.params.options.find((option) => option.kind === "allow_once");
  const allowAlways = request.params.options.find((option) => option.kind === "allow_always");
  const reject = request.params.options.find((option) => option.kind.startsWith("reject"));
  // A request with no allow option is a question the agent asks through its
  // permission channel: each other option is an answer, and a reject option
  // is what skipping the question sends. An allow
  // option is never an answer: offered `allow_always` and a reject, the
  // chosen allow went back through the question path, so Plan and one-call
  // approvals never saw it.
  if (
    context.toleratesStrayUpdates === true &&
    request.params.options.length > 0 &&
    !request.params.options.some((option) => option.kind.startsWith("allow"))
  ) {
    const answers = request.params.options.filter((option) => !option.kind.startsWith("reject"));
    return {
      kind: "question",
      requestId,
      providerRequestId: request.id,
      optionIds: new Map(answers.map((option) => [option.name, option.optionId])),
      ...(reject === undefined ? {} : { skipOptionId: reject.optionId }),
      event: mappedEvent(context, {
        kind: "user-input-request",
        requestId,
        prompt: title,
        options: answers.map((option) => ({ label: option.name })),
      }),
    };
  }
  // Such an agent may offer only `allow_always` beside its reject; that is
  // still an approval, which the driver answers with allow-always only where
  // approvals hold for the session.
  const approvable =
    allow !== undefined || (context.toleratesStrayUpdates === true && allowAlways !== undefined);
  if (!approvable || reject === undefined) {
    return {
      kind: "protocol-failure",
      failure: {
        category: "protocol",
        message: `${context.displayName} permission options were invalid.`,
      },
    };
  }
  const preceding =
    tool === undefined &&
    normalized(request.params.toolCall.title, SUMMARY_MAX_CHARACTERS) === undefined
      ? unattributedSubagentRun(context, request.params.toolCall.toolCallId, requestId)
      : [];
  return {
    kind: "approval",
    requestId,
    providerRequestId: request.id,
    toolKind,
    ...(allow === undefined ? {} : { allowOptionId: allow.optionId }),
    ...(allowAlways === undefined ? {} : { allowAlwaysOptionId: allowAlways.optionId }),
    rejectOptionId: reject.optionId,
    ...(preceding.length === 0 ? {} : { preceding }),
    event: mappedEvent(context, {
      kind: "approval-request",
      requestId,
      action: toolKind,
      description: title,
      // The row's own normalized id, not the agent's provider id — the wait is
      // billed to that call alone; an unattributed ask gets none.
      ...(tool === undefined ? {} : { toolCallId: tool.toolCallId }),
      // A kept answer is the agent's own `allow_always`; offered only, it is
      // the one allow there is.
      ...(allowAlways === undefined
        ? {}
        : { sessionAnswer: allow === undefined ? ("only" as const) : ("offered" as const) }),
    }),
    ...withCall(
      providerApprovalCall({
        tool: toolKind,
        arguments: {
          ...(typeof request.params.toolCall.rawInput === "object" &&
          request.params.toolCall.rawInput !== null
            ? request.params.toolCall.rawInput
            : request.params.toolCall.rawInput === undefined
              ? {}
              : { input: request.params.toolCall.rawInput }),
          ...(request.params.toolCall.locations == null
            ? {}
            : { locations: request.params.toolCall.locations }),
        },
      }),
    ),
  };
}

function withCall(call: ProviderApprovalCall | undefined): {
  readonly call?: ProviderApprovalCall;
} {
  return call === undefined ? {} : { call };
}
