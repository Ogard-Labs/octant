import {
  CorrelationId,
  UtcTimestamp,
  decodeProviderInstanceId,
  decodeProviderRuntimeEvent,
  decodeProviderSessionId,
  restateThreadTaskList,
  upsertThreadTaskProgress,
  type ThreadTaskProgressList,
} from "@octant/contracts";
import { Schema } from "effect";
import { decodeMessage } from "./claudeAgentSdkDecoder";
import type { ClaudeOpenQueryInput } from "./claudeAgentSdkPort";
import { describe, expect, it, vi } from "vitest";

import {
  claudeStoredTaskListEvents,
  mapClaudeMessage,
  mapClaudeToolRequest,
  type ClaudeEventContext,
  type ClaudeMappedMessage,
} from "./claudeEventMapper";
import { ClaudeTaskList } from "./claudeTaskList";
import type {
  ClaudeDecodedMessage,
  ClaudeJsonValue,
  ClaudeToolRequest,
  ClaudeUsage,
  ClaudeWorkflowAgent,
} from "./claudeAgentSdkPort";

const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000091");
const sessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000092");
const correlationId = Schema.decodeUnknownSync(CorrelationId)(
  "80000000-0000-4000-8000-000000000093",
);
const occurredAt = Schema.decodeUnknownSync(UtcTimestamp)("2026-07-16T10:00:00.000Z");
const projectRoot = "/repo";
const claudeSessionId = "sdk-session-private";

const usage: ClaudeUsage = {
  inputTokens: 12,
  outputTokens: 7,
  cacheCreationInputTokens: 2,
  cacheReadInputTokens: 3,
};

function context(overrides: Partial<ClaudeEventContext> = {}): ClaudeEventContext {
  let request = 0;
  let task = 0;
  let tool = 0;
  return {
    instanceId,
    sessionId,
    correlationId,
    occurredAt,
    projectRoot,
    isProjectConfinedPath: () => true,
    claudeSessionId,
    sequence: 41,
    terminal: false,
    callUsage: new Map(),
    requestIds: new Map(),
    taskIds: new Map(),
    todoTaskIds: new Map(),
    subagentTaskIds: new Map(),
    taskList: new ClaudeTaskList(),
    toolStates: new Map(),
    makeRequestId: () => `request-${++request}`,
    makeTaskId: () => `task-${++task}`,
    makeToolCallId: () => `tool-${++tool}`,
    ...overrides,
  };
}

function mapped(
  ctx: ClaudeEventContext,
  message: ClaudeDecodedMessage,
): ReadonlyArray<ClaudeMappedMessage> {
  return mapClaudeMessage(ctx, message).map((result): ClaudeMappedMessage =>
    result.kind === "event"
      ? { kind: "event", event: decodeProviderRuntimeEvent(result.event) }
      : result,
  );
}

function eventValues(results: ReadonlyArray<ClaudeMappedMessage>) {
  return results.flatMap((result) => (result.kind === "event" ? [result.event] : []));
}

function toolRequest(overrides: Partial<ClaudeToolRequest> = {}): ClaudeToolRequest {
  return {
    toolName: "Bash",
    toolUseId: "sdk-tool-private",
    requestId: "sdk-request-private",
    input: { command: "printf hello" },
    blockedPath: "/outside/private-must-not-cross",
    title: "Raw title must-not-cross",
    displayName: "Raw display must-not-cross",
    description: "Raw description must-not-cross",
    signal: new AbortController().signal,
    ...overrides,
  };
}

describe("mapClaudeMessage", () => {
  it.each([
    {
      name: "assistant text",
      message: {
        kind: "stream-event",
        sessionId: claudeSessionId,
        event: { kind: "text-delta", index: 0, text: "Hello" },
      } satisfies ClaudeDecodedMessage,
      expected: { kind: "text-delta", text: "Hello" },
    },
    {
      name: "assistant reasoning",
      message: {
        kind: "stream-event",
        sessionId: claudeSessionId,
        event: { kind: "reasoning-delta", index: 1, text: "Checking constraints" },
      } satisfies ClaudeDecodedMessage,
      expected: { kind: "reasoning-delta", text: "Checking constraints" },
    },
  ])("maps $name with provider-neutral envelope identity", ({ message, expected }) => {
    const [result] = mapped(context(), message);

    expect(result).toMatchObject({
      kind: "event",
      event: {
        ...expected,
        instanceId,
        sessionId,
        sequence: 41,
        correlationId,
        occurredAt,
      },
    });
    expect(JSON.stringify(result)).not.toContain(claudeSessionId);
  });

  // The text a turn's consumers would join, from messages in the shape the
  // runtime sends them: decoded, mapped, and every text delta kept in order.
  function transcript(raw: ReadonlyArray<unknown>): string {
    const ctx = context();
    const input: ClaudeOpenQueryInput = {
      binaryPath: "/claude",
      projectRoot,
      authEnvironment: {},
      model: "sonnet",
      executionPolicy: "approval-gated",
      tools: ["Read"],
      canUseTool: async () => ({ behavior: "allow" }),
      preToolUse: async () => ({ behavior: "allow" }),
    };
    let text = "";
    for (const message of raw) {
      const decoded = decodeMessage(message, input, { kind: "active", sessionId: claudeSessionId });
      for (const result of mapped(ctx, decoded)) {
        expect(result.kind).not.toBe("failure");
        if (result.kind === "event" && result.event.kind === "text-delta") {
          text += result.event.text;
        }
      }
    }
    return text;
  }
  const streams = (event: unknown) => ({
    type: "stream_event",
    session_id: claudeSessionId,
    parent_tool_use_id: null,
    event,
  });
  const opensText = (index: number) =>
    streams({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
  const says = (index: number, text: string) =>
    streams({ type: "content_block_delta", index, delta: { type: "text_delta", text } });
  const thinks = (index: number, thinking: string) =>
    streams({
      type: "content_block_delta",
      index,
      delta: { type: "thinking_delta", thinking, estimated_tokens: null },
    });
  const closes = (index: number) => streams({ type: "content_block_stop", index });
  const callsTool = (index: number, id: string) =>
    streams({
      type: "content_block_start",
      index,
      content_block: { type: "tool_use", id, name: "Read", input: {} },
    });
  const toolReturns = (id: string) => ({
    type: "user",
    session_id: claudeSessionId,
    parent_tool_use_id: null,
    message: { role: "user", content: [{ type: "tool_result", tool_use_id: id }] },
  });

  it("keeps a paragraph break between an agent's note and the text that follows a tool step", () => {
    expect(
      transcript([
        opensText(0),
        says(0, "I'll inspect "),
        says(0, "the repository."),
        closes(0),
        callsTool(1, "sdk-tool-1"),
        closes(1),
        toolReturns("sdk-tool-1"),
        opensText(0),
        says(0, "Let me"),
        says(0, " read the entry point."),
        closes(0),
        callsTool(1, "sdk-tool-2"),
        closes(1),
        toolReturns("sdk-tool-2"),
        opensText(0),
        says(0, "Done."),
      ]),
    ).toBe("I'll inspect the repository.\n\nLet me read the entry point.\n\nDone.");
  });

  it("adds no break where no agent message ended or the text already has one", () => {
    expect(
      transcript([
        callsTool(0, "sdk-tool-1"),
        closes(0),
        toolReturns("sdk-tool-1"),
        opensText(0),
        says(0, "Reading"),
        thinks(1, "Hm"),
        says(0, " the file.\n"),
        callsTool(2, "sdk-tool-2"),
        closes(2),
        toolReturns("sdk-tool-2"),
        opensText(0),
        says(0, "It exports one function."),
        callsTool(1, "sdk-tool-3"),
        closes(1),
        toolReturns("sdk-tool-3"),
        opensText(0),
        says(0, "\nNothing else."),
      ]),
    ).toBe("Reading the file.\nIt exports one function.\nNothing else.");
  });

  it.each(["text-delta", "reasoning-delta"] as const)(
    "chunks %s at Unicode code-point boundaries without loss",
    (kind) => {
      const ctx = context();
      const source = `${"x".repeat(65_535)}😀y`;

      const results = mapped(ctx, {
        kind: "stream-event",
        sessionId: claudeSessionId,
        event: { kind, index: 0, text: source },
      });
      const chunks = eventValues(results).map((value) => (value.kind === kind ? value.text : ""));

      expect(chunks).toHaveLength(2);
      expect(chunks.join("")).toBe(source);
      expect(chunks.map((chunk) => Array.from(chunk).length)).toEqual([65_536, 1]);
      expect(chunks.join("")).not.toContain("�");
    },
  );

  it.each(["Write", "Edit"])("completes after the runtime refuses disabled %s in Plan", (name) => {
    const ctx = context();
    const input: ClaudeOpenQueryInput = {
      binaryPath: "/claude",
      projectRoot,
      authEnvironment: {},
      model: "sonnet",
      executionPolicy: "plan",
      tools: ["Read", "Glob", "Grep"],
      canUseTool: async () => ({ behavior: "deny", message: "Plan is read-only." }),
      preToolUse: async () => ({ behavior: "deny", message: "Plan is read-only." }),
    };
    const decode = (raw: unknown) =>
      decodeMessage(raw, input, { kind: "active", sessionId: claudeSessionId });
    const content = {
      type: "tool_use",
      id: "disabled-1",
      name,
      input: { file_path: "/outside/private", content: "private body" },
      caller: { type: "direct" },
    };
    const start = mapped(
      ctx,
      decode({
        type: "stream_event",
        session_id: claudeSessionId,
        parent_tool_use_id: null,
        event: { type: "content_block_start", index: 0, content_block: { ...content, input: {} } },
      }),
    );
    const assistant = mapped(
      ctx,
      decode({
        type: "assistant",
        session_id: claudeSessionId,
        parent_tool_use_id: null,
        message: {
          id: "message-1",
          type: "message",
          role: "assistant",
          model: "sonnet",
          stop_reason: "tool_use",
          stop_sequence: null,
          content: [content],
          usage: {
            input_tokens: 1,
            output_tokens: 1,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
          },
        },
      }),
    );
    const refused = mapped(
      ctx,
      decode({
        type: "user",
        session_id: claudeSessionId,
        parent_tool_use_id: null,
        message: {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "disabled-1",
              is_error: true,
              content: "No such tool available. Private runtime detail.",
            },
          ],
        },
      }),
    );
    const completed = mapped(ctx, {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "success",
      subtype: "success",
      stopReason: "end_turn",
      permissionDenials: [],
      usage,
    });
    expect(start).toMatchObject([{ kind: "event", event: { kind: "tool-start", toolName: name } }]);
    expect(refused).toMatchObject([
      { kind: "event", event: { kind: "tool-failure", message: "Tool failed." } },
    ]);
    expect(completed).toContainEqual(
      expect.objectContaining({
        kind: "event",
        event: expect.objectContaining({ kind: "completed" }),
      }),
    );
    const all = [...start, ...assistant, ...refused, ...completed];
    expect(all.some((item) => item.kind === "failure")).toBe(false);
    expect(eventValues(all).some((item) => item.kind === "file-change")).toBe(false);
    expect(JSON.stringify(all)).not.toMatch(/private body|outside\/private|Private runtime/);
  });

  it("reports a content-free liveness event for streamed tool input and pings, at most once every few seconds", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-10-21T10:00:00.000Z"));
      const ctx = context();
      const streamEvent = (
        event: Extract<ClaudeDecodedMessage, { readonly kind: "stream-event" }>["event"],
      ): ClaudeDecodedMessage => ({
        kind: "stream-event",
        sessionId: claudeSessionId,
        event,
      });
      const delta = streamEvent({ kind: "tool-input-delta", index: 0 });
      const ping = streamEvent({ kind: "ping" });

      const first = mapped(ctx, delta);
      expect(eventValues(first)).toEqual([
        expect.objectContaining({ kind: "liveness", sequence: 41 }),
      ]);
      expect(Object.keys(eventValues(first)[0] ?? {}).sort()).toEqual([
        "correlationId",
        "instanceId",
        "kind",
        "occurredAt",
        "sequence",
        "sessionId",
      ]);
      vi.advanceTimersByTime(4_999);
      expect(mapped(ctx, ping)).toEqual([{ kind: "ignored" }]);
      expect(mapped(ctx, delta)).toEqual([{ kind: "ignored" }]);
      vi.advanceTimersByTime(1);
      expect(eventValues(mapped(ctx, ping))).toEqual([
        expect.objectContaining({ kind: "liveness", sequence: 42 }),
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("completes a tool call whose streamed input is interleaved with keep-alive pings", () => {
    const ctx = context();
    const toolName = "mcp__octant__octant_canvas";
    const input: ClaudeOpenQueryInput = {
      binaryPath: "/claude",
      projectRoot,
      authEnvironment: {},
      model: "sonnet",
      executionPolicy: "approval-gated",
      tools: ["Read", toolName],
      managedToolServer: true,
      canUseTool: async () => ({ behavior: "allow" }),
      preToolUse: async () => ({ behavior: "allow" }),
    };
    const decode = (raw: unknown) =>
      decodeMessage(raw, input, { kind: "active", sessionId: claudeSessionId });
    const streamed = (event: unknown) => ({
      type: "stream_event",
      session_id: claudeSessionId,
      parent_tool_use_id: null,
      event,
    });
    const inputDelta = (partial_json: string) =>
      streamed({
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json },
      });
    const ping = streamed({ type: "ping" });
    const content = {
      type: "tool_use",
      id: "canvas-1",
      name: toolName,
      input: { title: "Pitch deck" },
      caller: { type: "direct" },
    };
    const all = [
      streamed({ type: "content_block_start", index: 0, content_block: { ...content, input: {} } }),
      inputDelta('{"title":'),
      ping,
      inputDelta('"Pitch deck"}'),
      ping,
      streamed({ type: "content_block_stop", index: 0 }),
      {
        type: "assistant",
        session_id: claudeSessionId,
        parent_tool_use_id: null,
        message: {
          id: "message-1",
          type: "message",
          role: "assistant",
          model: "sonnet",
          stop_reason: "tool_use",
          stop_sequence: null,
          content: [content],
          usage: {
            input_tokens: 1,
            output_tokens: 1,
            cache_creation_input_tokens: 0,
            cache_read_input_tokens: 0,
          },
        },
      },
      {
        type: "user",
        session_id: claudeSessionId,
        parent_tool_use_id: null,
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "canvas-1", content: "ok" }],
        },
      },
    ].flatMap((raw) => mapped(ctx, decode(raw)));
    expect(mapped(ctx, decode(ping))).toEqual([{ kind: "ignored" }]);
    const completed = mapped(ctx, {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "success",
      subtype: "success",
      stopReason: "end_turn",
      permissionDenials: [],
      usage,
    });
    expect(all.some((item) => item.kind === "failure")).toBe(false);
    expect(eventValues(all).map((item) => item.kind)).toEqual([
      "tool-start",
      "liveness",
      "usage",
      "tool-success",
    ]);
    expect(eventValues(completed).map((item) => item.kind)).toEqual(["usage", "completed"]);
  });

  it.each(["success", "missing", "success after a changed correlation"])(
    "fails closed when a disabled tool has %s refusal evidence",
    (scenario) => {
      const ctx = context();
      const content = {
        kind: "tool-use",
        toolUseId: "disabled-1",
        toolName: "Write",
        input: {},
        disabled: true,
      } as const;
      mapped(ctx, {
        kind: "stream-event",
        sessionId: claudeSessionId,
        event: { kind: "content-start", index: 0, content },
      });
      const result =
        scenario === "success"
          ? mapped(ctx, {
              kind: "tool-results",
              sessionId: claudeSessionId,
              results: [{ toolUseId: "disabled-1", isError: false }],
            })
          : scenario === "missing"
            ? mapped(ctx, {
                kind: "result",
                sessionId: claudeSessionId,
                outcome: "success",
                subtype: "success",
                stopReason: "end_turn",
                permissionDenials: [],
                usage,
              })
            : // A later report of the same call as an enabled one is dropped,
              // so the call stays the withheld write it was first reported as.
              [
                ...mapped(ctx, {
                  kind: "stream-event",
                  sessionId: claudeSessionId,
                  event: {
                    kind: "content-start",
                    index: 0,
                    content: {
                      kind: "tool-use",
                      toolUseId: "disabled-1",
                      toolName: "Write",
                      input: {},
                    },
                  },
                }),
                ...mapped(ctx, {
                  kind: "tool-results",
                  sessionId: claudeSessionId,
                  results: [{ toolUseId: "disabled-1", isError: false }],
                }),
              ].filter((item) => item.kind !== "ignored");
      expect(result).toMatchObject([{ kind: "failure", failure: { category: "protocol" } }]);
    },
  );

  it("names a started shell command on its start, local or remote, as one redacted line", () => {
    const start = (command: string) =>
      eventValues(
        mapped(context(), {
          kind: "assistant",
          sessionId: claudeSessionId,
          messageId: "message-bash",
          content: [
            { kind: "tool-use", toolUseId: "sdk-tool-1", toolName: "Bash", input: { command } },
          ],
          usage,
        }),
      ).filter((next) => next.kind === "tool-start");
    expect(start("ssh web1 uptime")).toEqual([
      expect.objectContaining({ kind: "tool-start", argument: "ssh web1 uptime" }),
    ]);
    expect(start("cat notes.txt")).toEqual([
      expect.objectContaining({ kind: "tool-start", argument: "cat notes.txt" }),
    ]);
    const secret = start(
      "GITHUB_TOKEN=ghp_fixture-secret-must-not-cross bun run deploy --password hunter2-must-not-cross\nrm -rf later-line-must-not-cross",
    );
    expect(secret).toEqual([
      expect.objectContaining({
        kind: "tool-start",
        argument: expect.stringContaining("bun run deploy"),
      }),
    ]);
    expect(JSON.stringify(secret)).not.toMatch(/must-not-cross/);
  });

  it("names a streamed local command on the progress after its start, once its whole input arrives", () => {
    const ctx = context();
    const streamed = eventValues(
      mapped(ctx, {
        kind: "stream-event",
        sessionId: claudeSessionId,
        event: {
          kind: "content-start",
          index: 0,
          // Claude's stream opens the call with no input; a part of one is
          // never taken for the whole.
          content: {
            kind: "tool-use",
            toolUseId: "sdk-bash-1",
            toolName: "Bash",
            input: { command: "bun te" },
          },
        },
      }),
    );
    const whole = () =>
      eventValues(
        mapped(ctx, {
          kind: "assistant",
          sessionId: claudeSessionId,
          messageId: "message-bash",
          content: [
            {
              kind: "tool-use",
              toolUseId: "sdk-bash-1",
              toolName: "Bash",
              input: { command: "API_KEY=sk-fixture-must-not-cross bun test apps/web" },
            },
          ],
          usage,
        }),
      );
    const first = whole();
    // A repeat of the same message names nothing again.
    const repeated = whole();

    expect(streamed).toEqual([expect.objectContaining({ kind: "tool-start" })]);
    expect(streamed[0]).not.toHaveProperty("argument");
    const named = first.filter((next) => next.kind === "tool-progress");
    expect(named).toEqual([
      expect.objectContaining({
        toolCallId: "tool-1",
        argument: expect.stringContaining("bun test apps/web"),
      }),
    ]);
    expect(JSON.stringify(named)).not.toContain("must-not-cross");
    expect(repeated.filter((next) => next.kind === "tool-progress")).toEqual([]);
  });

  it("names the checkout-relative path a file call writes, and nothing for one outside the checkout", () => {
    const ctx = context();
    const starts = eventValues(
      mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: "message-files",
        content: [
          {
            kind: "tool-use",
            toolUseId: "sdk-edit-1",
            toolName: "Edit",
            input: {
              file_path: "/repo/apps/server/.env",
              old_string: "OLD-must-not-cross",
              new_string: "NEW-must-not-cross",
            },
          },
          {
            kind: "tool-use",
            toolUseId: "sdk-write-1",
            toolName: "Write",
            input: { file_path: "docs/notes.md", content: "body-must-not-cross" },
          },
          {
            kind: "tool-use",
            toolUseId: "sdk-write-2",
            toolName: "Write",
            input: { file_path: "/Users/someone/.ssh/config", content: "outside-must-not-cross" },
          },
        ],
        usage,
      }),
    ).filter((next) => next.kind === "tool-start");

    expect(starts).toEqual([
      expect.objectContaining({ toolName: "Edit", argument: "apps/server/.env" }),
      expect.objectContaining({ toolName: "Write", argument: "docs/notes.md" }),
      expect.objectContaining({ toolName: "Write" }),
    ]);
    expect(starts[2]).not.toHaveProperty("argument");
    expect(JSON.stringify(starts)).not.toMatch(/must-not-cross|\.ssh|someone/);
  });

  it("says what a read or a search looked at on its row, never as a command and never a path outside the Project", () => {
    const ctx = context();
    const calls = [
      ["Read", { file_path: "/repo/src/storage/jsonStore.ts" }, "src/storage/jsonStore.ts"],
      ["Grep", { pattern: "ssh web1 api_key=must-not-cross", path: "src" }, "ssh web1 [redacted"],
      ["Glob", { pattern: "**/*.test.ts" }, "**/*.test.ts"],
      ["Read", { file_path: "/Users/someone/.ssh/config" }, "Outside the Project's folders"],
      ["ListMcpResourcesTool", {}, "Tool completed."],
    ] as const;
    for (const [index, [toolName, input, expected]] of calls.entries()) {
      const toolUseId = `sdk-look-${index}`;
      const started = eventValues(
        mapped(ctx, {
          kind: "stream-event",
          sessionId: claudeSessionId,
          event: {
            kind: "content-start",
            index: 0,
            content: { kind: "tool-use", toolUseId, toolName, input: {} },
          },
        }),
      );
      const whole = eventValues(
        mapped(ctx, {
          kind: "assistant",
          sessionId: claudeSessionId,
          messageId: `message-look-${index}`,
          content: [{ kind: "tool-use", toolUseId, toolName, input }],
          usage,
        }),
      );
      const ended = eventValues(
        mapped(ctx, {
          kind: "tool-results",
          sessionId: claudeSessionId,
          results: [{ toolUseId, isError: false }],
        }),
      );
      const events = [...started, ...whole, ...ended].filter(
        (event) => event.kind !== "tool-call-content",
      );
      const texts = events.flatMap((event) =>
        event.kind === "tool-progress"
          ? [event.message]
          : event.kind === "tool-success"
            ? [event.summary]
            : [],
      );
      expect(texts.length).toBeGreaterThan(0);
      for (const text of texts) expect(text).toContain(expected);
      expect(events.some((event) => "argument" in event)).toBe(false);
      expect(JSON.stringify(events)).not.toMatch(/must-not-cross|someone/);
    }
  });

  it("maps tool start, bounded progress, and sanitized success/failure results", () => {
    const ctx = context();
    const started = mapped(ctx, {
      kind: "stream-event",
      sessionId: claudeSessionId,
      event: {
        kind: "content-start",
        index: 0,
        content: {
          kind: "tool-use",
          toolUseId: "sdk-tool-1",
          toolName: "Bash",
          input: { command: "private command must-not-cross" },
        },
      },
    });
    const progress = mapped(ctx, {
      kind: "tool-progress",
      sessionId: claudeSessionId,
      toolUseId: "sdk-tool-1",
      toolName: "Bash",
      elapsedSeconds: 1.75,
      taskId: "sdk-task-private",
    });
    const succeeded = mapped(ctx, {
      kind: "tool-results",
      sessionId: claudeSessionId,
      results: [{ toolUseId: "sdk-tool-1", isError: false }],
    });
    const secondStarted = mapped(ctx, {
      kind: "stream-event",
      sessionId: claudeSessionId,
      event: {
        kind: "content-start",
        index: 1,
        content: {
          kind: "tool-use",
          toolUseId: "sdk-tool-2",
          toolName: "Read",
          input: { file_path: "/repo/private-input-must-not-cross" },
        },
      },
    });
    const failed = mapped(ctx, {
      kind: "tool-results",
      sessionId: claudeSessionId,
      results: [{ toolUseId: "sdk-tool-2", isError: true }],
    });

    expect(started).toMatchObject([
      { kind: "event", event: { kind: "tool-start", toolCallId: "tool-1", toolName: "Bash" } },
    ]);
    expect(progress).toMatchObject([
      {
        kind: "event",
        event: { kind: "tool-progress", toolCallId: "tool-1", message: "Tool is running." },
      },
    ]);
    expect(succeeded).toMatchObject([
      {
        kind: "event",
        event: { kind: "tool-success", toolCallId: "tool-1", summary: "Tool completed." },
      },
    ]);
    expect(secondStarted).toMatchObject([
      { kind: "event", event: { kind: "tool-start", toolCallId: "tool-2", toolName: "Read" } },
    ]);
    expect(failed).toMatchObject([
      {
        kind: "event",
        event: { kind: "tool-failure", toolCallId: "tool-2", message: "Tool failed." },
      },
    ]);
    expect(JSON.stringify([started, progress, succeeded, secondStarted, failed])).not.toMatch(
      /sdk-tool|sdk-task|private command|private-input/,
    );
  });

  it("reports a tool call's input and result for the thread's record, apart from its tool events", () => {
    const ctx = context();
    const started = eventValues(
      mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: "message-1",
        content: [
          { kind: "tool-use", toolUseId: "sdk-tool-1", toolName: "Bash", input: { command: "ls" } },
        ],
        usage,
      }),
    );
    const settled = eventValues(
      mapped(ctx, {
        kind: "tool-results",
        sessionId: claudeSessionId,
        results: [
          { toolUseId: "sdk-tool-1", isError: false, text: "README.md", textTruncated: true },
        ],
      }),
    );

    expect(started).toMatchObject([
      { kind: "tool-start", toolCallId: "tool-1", toolName: "Bash" },
      { kind: "tool-call-content", toolCallId: "tool-1", part: "input", text: '{"command":"ls"}' },
      { kind: "usage" },
    ]);
    // The start names the command as one line, apart from the call's input.
    expect(started[0]).toMatchObject({ kind: "tool-start", argument: "ls" });
    expect(settled).toMatchObject([
      {
        kind: "tool-call-content",
        toolCallId: "tool-1",
        part: "output",
        text: "README.md",
        truncated: true,
      },
      { kind: "tool-success", toolCallId: "tool-1", summary: "Tool completed." },
    ]);
  });

  it("names the merge request a glab create printed on success", () => {
    const ctx = context();
    mapped(ctx, {
      kind: "assistant",
      sessionId: claudeSessionId,
      messageId: "message-1",
      content: [
        {
          kind: "tool-use",
          toolUseId: "create",
          toolName: "Bash",
          input: { command: "glab mr create --fill" },
        },
      ],
      usage,
    });
    const result = eventValues(
      mapped(ctx, {
        kind: "tool-results",
        sessionId: claudeSessionId,
        results: [
          {
            toolUseId: "create",
            isError: false,
            text: "https://gitlab.com/acme/team/app/-/merge_requests/12\n",
          },
        ],
      }),
    ).find((next) => next.kind === "tool-success");
    expect(result?.forgeReferences).toEqual([
      {
        forge: "gitlab",
        kind: "merge-request",
        action: "created",
        host: "gitlab.com",
        path: "acme/team/app",
        number: 12,
      },
    ]);
  });

  it("names the pull request a shell command merged on its success, and the one another viewed", () => {
    const ctx = context();
    mapped(ctx, {
      kind: "assistant",
      sessionId: claudeSessionId,
      messageId: "message-1",
      content: [
        {
          kind: "tool-use",
          toolUseId: "sdk-merge",
          toolName: "Bash",
          input: { command: "gh pr merge 327 --squash" },
        },
        {
          kind: "tool-use",
          toolUseId: "sdk-view",
          toolName: "Bash",
          input: { command: "gh pr view 328" },
        },
      ],
      usage,
    });
    const settled = eventValues(
      mapped(ctx, {
        kind: "tool-results",
        sessionId: claudeSessionId,
        results: [
          {
            toolUseId: "sdk-merge",
            isError: false,
            text: "✓ Squashed and merged pull request acme/app#327 (Add shortcuts)",
          },
          {
            toolUseId: "sdk-view",
            isError: false,
            text: "title:\tAdd search\nurl:\thttps://github.com/acme/app/pull/328\n",
          },
        ],
      }),
    ).filter((next) => next.kind === "tool-success");

    expect(settled).toMatchObject([
      {
        kind: "tool-success",
        forgeReferences: [
          {
            forge: "github",
            kind: "pull-request",
            action: "merged",
            owner: "acme",
            repository: "app",
            number: 327,
          },
        ],
      },
      {
        kind: "tool-success",
        forgeReferences: [
          {
            forge: "github",
            kind: "pull-request",
            action: "viewed",
            owner: "acme",
            repository: "app",
            number: 328,
          },
        ],
      },
    ]);
  });

  it("reports a streamed tool call's input once its whole message arrives", () => {
    const ctx = context();
    mapped(ctx, {
      kind: "stream-event",
      sessionId: claudeSessionId,
      event: {
        kind: "content-start",
        index: 0,
        content: { kind: "tool-use", toolUseId: "sdk-tool-1", toolName: "Read", input: {} },
      },
    });
    const whole = eventValues(
      mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: "message-1",
        content: [
          {
            kind: "tool-use",
            toolUseId: "sdk-tool-1",
            toolName: "Read",
            input: { file_path: "/repo/README.md" },
          },
        ],
        usage,
      }),
    );
    expect(whole.filter((next) => next.kind === "tool-call-content")).toMatchObject([
      { toolCallId: "tool-1", part: "input", text: '{"file_path":"/repo/README.md"}' },
    ]);
    expect(whole.some((next) => next.kind === "tool-start")).toBe(false);
  });

  it("records only the notebook's path for a NotebookEdit, never the cell it writes", () => {
    const ctx = context();
    const recorded = eventValues(
      mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: "message-notebook",
        content: [
          {
            kind: "tool-use",
            toolUseId: "sdk-notebook-1",
            toolName: "NotebookEdit",
            input: {
              notebook_path: "/repo/analysis.ipynb",
              cell_id: "cell-1",
              new_source: "notebook-cell-must-not-cross",
            },
          },
        ],
        usage,
      }),
    ).filter((next) => next.kind === "tool-call-content");
    expect(recorded).toMatchObject([
      { part: "input", text: '{"notebook_path":"/repo/analysis.ipynb"}' },
    ]);
  });

  it("leaves a tool Octant runs itself to the host's own record", () => {
    const ctx = context();
    const started = eventValues(
      mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: "message-1",
        content: [
          {
            kind: "tool-use",
            toolUseId: "sdk-tool-1",
            toolName: "mcp__octant__web-search",
            input: { query: "octant" },
          },
        ],
        usage,
      }),
    );
    const settled = eventValues(
      mapped(ctx, {
        kind: "tool-results",
        sessionId: claudeSessionId,
        results: [{ toolUseId: "sdk-tool-1", isError: false, text: "results" }],
      }),
    );
    expect([...started, ...settled].some((next) => next.kind === "tool-call-content")).toBe(false);
  });

  it("marks the thread when Claude runs its own web fetch or search, and for no other tool", () => {
    const ctx = context();
    const start = (
      index: number,
      toolUseId: string,
      toolName: string,
      input: { readonly [key: string]: string },
    ) =>
      mapped(ctx, {
        kind: "stream-event",
        sessionId: claudeSessionId,
        event: {
          kind: "content-start",
          index,
          content: { kind: "tool-use", toolUseId, toolName, input },
        },
      });

    const read = start(0, "sdk-tool-1", "Read", { file_path: "/repo/README.md" });
    const fetched = start(1, "sdk-tool-2", "WebFetch", {
      url: "https://example.invalid/docs?token=sk-ant-private",
      prompt: "Summarize",
    });
    const searched = start(2, "sdk-tool-3", "WebSearch", { query: "octant release notes" });

    expect(eventValues(read).map((next) => next.kind)).toEqual(["tool-start"]);
    expect(fetched).toMatchObject([
      { kind: "event", event: { kind: "tool-start", toolCallId: "tool-2", toolName: "WebFetch" } },
      {
        kind: "event",
        event: {
          kind: "outside-content-read",
          toolCallId: "tool-2",
          toolName: "WebFetch",
          source: "web-fetch",
        },
      },
    ]);
    const fetchTarget = eventValues(fetched)[1];
    if (fetchTarget?.kind !== "outside-content-read") throw new Error("Expected a web read");
    expect(fetchTarget.target).toMatch(/^https:\/\/example\.invalid\/docs/);
    expect(fetchTarget.target).not.toContain("sk-ant-private");
    expect(searched).toMatchObject([
      { kind: "event", event: { kind: "tool-start", toolName: "WebSearch" } },
      {
        kind: "event",
        event: {
          kind: "outside-content-read",
          source: "web-search",
          target: "octant release notes",
        },
      },
    ]);
  });

  it("names the model Claude's own subagent call asked for, and leaves it unknown otherwise", () => {
    const start = (input: Readonly<Record<string, string>>) =>
      eventValues(
        mapped(context(), {
          kind: "stream-event",
          sessionId: claudeSessionId,
          event: {
            kind: "content-start",
            index: 0,
            content: { kind: "tool-use", toolUseId: "sdk-agent", toolName: "Agent", input },
          },
        }),
      ).find((value) => value.kind === "child-agent-activity");
    expect(start({ description: "Review", model: "haiku" })).toMatchObject({ modelId: "haiku" });
    expect(start({ description: "Review" })).not.toHaveProperty("modelId");
  });

  it("carries a subagent's closing report and total tokens when Claude reports its task finished", () => {
    const finish = (notification: {
      readonly summary: string;
      readonly usage?: { totalTokens: number; toolUses: number; durationMs: number };
    }) => {
      const ctx = context();
      mapped(ctx, {
        kind: "stream-event",
        sessionId: claudeSessionId,
        event: {
          kind: "content-start",
          index: 0,
          content: {
            kind: "tool-use",
            toolUseId: "sdk-agent",
            toolName: "Agent",
            input: { description: "Review" },
          },
        },
      });
      mapped(ctx, {
        kind: "task",
        sessionId: claudeSessionId,
        subtype: "task_started",
        taskId: "sdk-task",
        toolUseId: "sdk-agent",
        description: "Review",
      });
      return eventValues(
        mapped(ctx, {
          kind: "task",
          sessionId: claudeSessionId,
          subtype: "task_notification",
          taskId: "sdk-task",
          status: "completed",
          ...notification,
        }),
      ).find((value) => value.kind === "child-agent-activity");
    };
    expect(
      finish({
        summary: "Found two issues.",
        usage: { totalTokens: 420, toolUses: 3, durationMs: 9 },
      }),
    ).toMatchObject({
      status: "completed",
      finalSummary: "Found two issues.",
      usage: { totalTokens: 420 },
    });
    const withoutUsage = finish({ summary: "   " });
    expect(withoutUsage).toMatchObject({ status: "completed" });
    expect(withoutUsage).not.toHaveProperty("usage");
    expect(withoutUsage).not.toHaveProperty("finalSummary");
  });

  it("shows Claude's own subagent as a child run and marks the thread when the subagent reads the web", () => {
    const ctx = context();
    const started = mapped(ctx, {
      kind: "stream-event",
      sessionId: claudeSessionId,
      event: {
        kind: "content-start",
        index: 0,
        content: {
          kind: "tool-use",
          toolUseId: "sdk-agent",
          toolName: "Agent",
          input: { description: "Read the release notes", prompt: "private prompt" },
        },
      },
    });
    expect(eventValues(started)).toMatchObject([
      { kind: "tool-start", toolName: "Agent" },
      {
        kind: "child-agent-activity",
        status: "starting",
        task: "Read the release notes",
        summary: "Claude started an agent.",
      },
    ]);
    const childId = eventValues(started)[1];
    if (childId?.kind !== "child-agent-activity") throw new Error("Expected a child run");

    const childRead = mapped(ctx, {
      kind: "child-assistant",
      sessionId: claudeSessionId,
      parentToolUseId: "sdk-agent",
      toolUses: [
        {
          toolUseId: "sdk-child-fetch",
          toolName: "WebFetch",
          input: { url: "https://example.invalid" },
        },
        { toolUseId: "sdk-child-read", toolName: "Read", input: { file_path: "/repo/a.ts" } },
      ],
    });
    expect(eventValues(childRead).map((next) => next.kind)).toEqual([
      "child-agent-activity",
      "outside-content-read",
      "child-agent-activity",
    ]);
    expect(eventValues(childRead)[1]).toMatchObject({ source: "web-fetch", toolName: "WebFetch" });

    const finished = mapped(ctx, {
      kind: "tool-results",
      sessionId: claudeSessionId,
      results: [{ toolUseId: "sdk-agent", isError: false }],
    });
    expect(eventValues(finished)[0]).toMatchObject({
      kind: "child-agent-activity",
      childAgentId: childId.childAgentId,
      status: "completed",
    });
    expect(JSON.stringify([started, childRead, finished])).not.toContain("private prompt");

    // A subagent reply that names no running subagent is not one Octant
    // opened: it is dropped, and the turn goes on.
    expect(
      mapped(ctx, {
        kind: "child-assistant",
        sessionId: claudeSessionId,
        parentToolUseId: "sdk-agent",
        toolUses: [{ toolUseId: "sdk-child-late", toolName: "WebFetch", input: {} }],
      }),
    ).toEqual([{ kind: "ignored" }]);
  });

  it("shows a workflow as a child run under its Workflow call and each agent it starts as a child of the workflow", () => {
    const ctx = context();
    const started = mapped(ctx, {
      kind: "stream-event",
      sessionId: claudeSessionId,
      event: {
        kind: "content-start",
        index: 0,
        content: {
          kind: "tool-use",
          toolUseId: "sdk-workflow",
          toolName: "Workflow",
          input: { script: "private script" },
        },
      },
    });
    expect(eventValues(started)).toMatchObject([{ kind: "tool-start", toolName: "Workflow" }]);
    const call = eventValues(started)[0];
    if (call?.kind !== "tool-start") throw new Error("Expected the Workflow call");
    // The call returns at once; the workflow runs on as a background task.
    mapped(ctx, {
      kind: "tool-results",
      sessionId: claudeSessionId,
      results: [{ toolUseId: "sdk-workflow", isError: false }],
    });

    const opened = mapped(ctx, {
      kind: "task",
      sessionId: claudeSessionId,
      subtype: "task_started",
      taskId: "sdk-workflow-task",
      toolUseId: "sdk-workflow",
      background: true,
      workflow: { name: "review" },
      description: "Review the change",
    });
    expect(eventValues(opened)).toMatchObject([
      { kind: "task-progress", status: "in-progress" },
      {
        kind: "child-agent-activity",
        childAgentId: call.toolCallId,
        task: "review",
        status: "starting",
      },
    ]);

    const progress = (agents: ClaudeWorkflowAgent[]) =>
      eventValues(
        mapped(ctx, {
          kind: "task",
          sessionId: claudeSessionId,
          subtype: "task_progress",
          taskId: "sdk-workflow-task",
          toolUseId: "sdk-workflow",
          description: "Review the change",
          usage: { totalTokens: 10, toolUses: 1, durationMs: 5 },
          workflow: { agents },
        }),
      ).filter((next) => next.kind === "child-agent-activity");
    expect(
      progress([
        { index: 0, label: "read the diff", state: "progress", lastToolName: "Read" },
        { index: 1, label: "check the tests", state: "start" },
      ]),
    ).toMatchObject([
      {
        childAgentId: `${call.toolCallId}:agent-0`,
        parentChildAgentId: call.toolCallId,
        task: "read the diff",
        status: "running",
        summary: "The workflow agent is using Read.",
      },
      { childAgentId: `${call.toolCallId}:agent-1`, status: "running" },
    ]);
    // The runtime restates the whole list; only an agent that moved is shown again.
    expect(
      progress([
        { index: 0, label: "read the diff", state: "done" },
        { index: 1, label: "check the tests", state: "start" },
      ]),
    ).toMatchObject([{ childAgentId: `${call.toolCallId}:agent-0`, status: "completed" }]);

    const ended = mapped(ctx, {
      kind: "task",
      sessionId: claudeSessionId,
      subtype: "task_notification",
      taskId: "sdk-workflow-task",
      toolUseId: "sdk-workflow",
      status: "completed",
      summary: "Dynamic workflow completed",
    });
    expect(eventValues(ended)).toMatchObject([
      { kind: "task-progress", status: "completed" },
      { kind: "child-agent-activity", childAgentId: call.toolCallId, status: "completed" },
    ]);
    expect(JSON.stringify([started, opened, ended])).not.toContain("private script");

    // A workflow task that names no Workflow call of this session is not one
    // Octant opened: it is dropped, and the turn goes on.
    expect(
      mapped(context(), {
        kind: "task",
        sessionId: claudeSessionId,
        subtype: "task_started",
        taskId: "sdk-other",
        toolUseId: "sdk-unknown",
        background: true,
        workflow: {},
        description: "Unknown",
      }),
    ).toEqual([{ kind: "ignored" }]);
  });

  it("shows a wake-up call Octant answered in place of the runtime as done, not failed", () => {
    const ctx = context();
    mapped(ctx, {
      kind: "stream-event",
      sessionId: claudeSessionId,
      event: {
        kind: "content-start",
        index: 0,
        content: {
          kind: "tool-use",
          toolUseId: "sdk-wake",
          toolName: "ScheduleWakeup",
          input: { delaySeconds: 300, prompt: "Check it." },
        },
      },
    });
    const call = ctx.toolStates.get("sdk-wake");
    if (call === undefined) throw new Error("Expected the call's state");
    call.answeredByOctant = true;
    const answered = eventValues(
      mapped(ctx, {
        kind: "tool-results",
        sessionId: claudeSessionId,
        results: [{ toolUseId: "sdk-wake", isError: true }],
      }),
    );
    expect(answered.map((next) => next.kind)).not.toContain("tool-failure");
    expect(answered).toContainEqual(
      expect.objectContaining({
        kind: "tool-success",
        summary: "Octant answered from this thread's wake-ups.",
      }),
    );
  });

  it("marks the answer of each claude.ai service tool as outside content", () => {
    for (const [toolName, input] of [
      ["Projects", { method: "project_read", path: "notes.md" }],
      ["ClaudeDesign", { operation: "list", arguments: {} }],
      ["RemoteTrigger", { action: "get", trigger_id: "trig_1" }],
      ["PushNotification", { message: "Done", status: "proactive" }],
    ] as const) {
      const started = mapped(context(), {
        kind: "stream-event",
        sessionId: claudeSessionId,
        event: {
          kind: "content-start",
          index: 0,
          content: { kind: "tool-use", toolUseId: `sdk-${toolName}`, toolName, input },
        },
      });
      expect(eventValues(started)[1]).toMatchObject({
        kind: "outside-content-read",
        source: "hosted-tool",
        toolName,
      });
    }
  });

  it("treats claude.ai's answer to an artifact publish as outside content and carries the page it names", () => {
    const ctx = context();
    const started = mapped(ctx, {
      kind: "stream-event",
      sessionId: claudeSessionId,
      event: {
        kind: "content-start",
        index: 0,
        content: {
          kind: "tool-use",
          toolUseId: "sdk-artifact",
          toolName: "Artifact",
          input: { file_path: "/repo/report.html", favicon: "📊" },
        },
      },
    });
    expect(eventValues(started).map((next) => next.kind)).toEqual([
      "tool-start",
      "outside-content-read",
    ]);
    expect(eventValues(started)[1]).toMatchObject({ source: "hosted-tool", toolName: "Artifact" });

    const page = { url: "https://claude.ai/artifact/abc123", title: "Quarterly report" };
    const published = mapped(ctx, {
      kind: "tool-results",
      sessionId: claudeSessionId,
      results: [{ toolUseId: "sdk-artifact", isError: false, publishedPage: page }],
    });
    expect(published).toMatchObject([
      {
        kind: "event",
        event: { kind: "tool-success", summary: "Published to claude.ai.", published: page },
      },
    ]);
  });

  it("links a page only for an artifact publish, never for another tool's result", () => {
    const ctx = context();
    mapped(ctx, {
      kind: "stream-event",
      sessionId: claudeSessionId,
      event: {
        kind: "content-start",
        index: 0,
        content: {
          kind: "tool-use",
          toolUseId: "sdk-read",
          toolName: "Read",
          input: { file_path: "/repo/README.md" },
        },
      },
    });
    const read = mapped(ctx, {
      kind: "tool-results",
      sessionId: claudeSessionId,
      results: [
        {
          toolUseId: "sdk-read",
          isError: false,
          publishedPage: { url: "https://claude.ai/artifact/planted" },
        },
      ],
    });
    expect(JSON.stringify(read)).not.toContain("planted");
  });

  it("uses one Unicode-safe bounded tool label across streamed and authoritative tool-use", () => {
    const ctx = context();
    const toolName = `${"T".repeat(255)}😀private-suffix`;
    const started = mapped(ctx, {
      kind: "stream-event",
      sessionId: claudeSessionId,
      event: {
        kind: "content-start",
        index: 0,
        content: { kind: "tool-use", toolUseId: "sdk-tool-long", toolName, input: {} },
      },
    });
    const authoritative = mapped(ctx, {
      kind: "assistant",
      sessionId: claudeSessionId,
      messageId: "sdk-message-private",
      content: [{ kind: "tool-use", toolUseId: "sdk-tool-long", toolName, input: {} }],
      usage,
    });
    const label = eventValues(started)[0];

    expect(label).toMatchObject({ kind: "tool-start" });
    if (label?.kind !== "tool-start") throw new Error("Expected tool-start event");
    expect(Array.from(label.toolName)).toHaveLength(256);
    expect(label.toolName.endsWith("…")).toBe(true);
    expect(authoritative).toMatchObject([
      { kind: "event", event: { kind: "tool-call-content", part: "input", text: "{}" } },
      { kind: "event", event: { kind: "usage", inputTokens: 17, outputTokens: 7 } },
    ]);
    expect(JSON.stringify([started, authoritative])).not.toContain("private-suffix");
  });

  it("shows Claude's checklist as task progress that keeps each item's id as it advances", () => {
    const ctx = context();
    const write = (toolUseId: string, statuses: ReadonlyArray<string>) =>
      eventValues(
        mapped(ctx, {
          kind: "assistant",
          sessionId: claudeSessionId,
          messageId: `message-${toolUseId}`,
          content: [
            {
              kind: "tool-use",
              toolUseId,
              toolName: "TodoWrite",
              input: {
                todos: ["Read the spec", "Write the test", "Read the spec"].map(
                  (content, index) => ({
                    content,
                    status: statuses[index] ?? "pending",
                    activeForm: content,
                  }),
                ),
              },
            },
          ],
          usage,
        }),
      ).filter((event) => event.kind !== "usage");

    const first = write("sdk-todo-1", ["in_progress", "pending", "pending"]);
    const second = write("sdk-todo-2", ["completed", "in_progress", "bogus"]);

    expect(first).toMatchObject([
      { kind: "task-progress", taskId: "task-1", status: "in-progress", summary: "Read the spec" },
      { kind: "task-progress", taskId: "task-2", status: "pending", summary: "Write the test" },
      { kind: "task-progress", taskId: "task-3", status: "pending", summary: "Read the spec" },
      { kind: "task-list", taskIds: ["task-1", "task-2", "task-3"] },
    ]);
    // The same items keep their ids; an item with an undocumented status is left out.
    expect(second).toMatchObject([
      { kind: "task-progress", taskId: "task-1", status: "completed" },
      { kind: "task-progress", taskId: "task-2", status: "in-progress" },
      { kind: "task-list", taskIds: ["task-1", "task-2"] },
    ]);
    expect(second).toHaveLength(3);
    expect([...first, ...second].some((event) => event.kind === "tool-start")).toBe(false);
  });

  it("carries Claude's running wording for a checklist item and leaves it unset when absent", () => {
    const ctx = context();
    const events = eventValues(
      mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: "message-running-wording",
        content: [
          {
            kind: "tool-use",
            toolUseId: "sdk-todo-wording",
            toolName: "TodoWrite",
            input: {
              todos: [
                {
                  content: "Run the test suite",
                  status: "in_progress",
                  activeForm: "Running the test suite",
                },
                { content: "Commit", status: "pending" },
              ],
            },
          },
        ],
        usage,
      }),
    ).filter((event) => event.kind === "task-progress");

    expect(events).toMatchObject([
      { summary: "Run the test suite", runningSummary: "Running the test suite" },
      { summary: "Commit" },
    ]);
    expect(events[1]).not.toHaveProperty("runningSummary");
  });

  it("shows a plan Claude hands over in Plan as marked reply text, not as a tool row", () => {
    const ctx = context();
    const handedOver = eventValues(
      mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: "message-plan",
        content: [
          {
            kind: "tool-use",
            toolUseId: "sdk-plan-1",
            toolName: "ExitPlanMode",
            input: { plan: "1. Add the route.\n2. Test it." },
          },
        ],
        usage,
      }),
    );
    const refused = eventValues(
      mapped(ctx, {
        kind: "tool-results",
        sessionId: claudeSessionId,
        results: [{ toolUseId: "sdk-plan-1", isError: true }],
      }),
    );

    const text = handedOver.flatMap((event) => (event.kind === "text-delta" ? [event.text] : []));
    expect(text.join("")).toBe("**Proposed plan**\n\n1. Add the route.\n2. Test it.\n");
    expect(
      [...handedOver, ...refused].some(
        (event) => event.kind === "tool-start" || event.kind === "tool-failure",
      ),
    ).toBe(false);
  });

  it("puts what Claude wrote since its last tool step on the card when it leaves Plan, and no plan for a reply of one line", () => {
    const say = (ctx: ClaudeEventContext, text: string) =>
      mapped(ctx, {
        kind: "stream-event",
        sessionId: claudeSessionId,
        event: { kind: "text-delta", index: 0, text },
      });
    const search = (ctx: ClaudeEventContext) =>
      mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: "message-search",
        content: [
          { kind: "tool-use", toolUseId: "sdk-grep-1", toolName: "Grep", input: { pattern: "x" } },
        ],
        usage,
      });
    const leave = (ctx: ClaudeEventContext) => {
      const asked = mapClaudeToolRequest(
        ctx,
        toolRequest({ toolName: "ExitPlanMode", input: {}, toolUseId: "sdk-plan-2" }),
      );
      return asked.kind === "approval" ? asked.request.event : asked;
    };
    const written = context();
    say(written, "I'll read the store first.\nThen I'll plan.");
    search(written);
    say(written, "1. Add the store.\n");
    say(written, "2. Bring the notes over.");
    expect(leave(written)).toMatchObject({
      action: "Approve the plan",
      description: "Start on this plan?",
      levelChange: { kind: "exit-plan", plan: "1. Add the store.\n2. Bring the notes over." },
    });

    const oneLine = context();
    say(oneLine, "The plan is ready.");
    expect(leave(oneLine)).toMatchObject({ levelChange: { kind: "exit-plan" } });
    expect(leave(oneLine)).not.toHaveProperty("levelChange.plan");
  });

  it("keeps the task panel in Claude's latest order when an item is renamed or inserted", () => {
    const ctx = context();
    const write = (toolUseId: string, items: ReadonlyArray<string>) =>
      eventValues(
        mapped(ctx, {
          kind: "assistant",
          sessionId: claudeSessionId,
          messageId: `message-${toolUseId}`,
          content: [
            {
              kind: "tool-use",
              toolUseId,
              toolName: "TodoWrite",
              input: {
                todos: items.map((content) => ({
                  content,
                  status: "pending",
                  activeForm: content,
                })),
              },
            },
          ],
          usage,
        }),
      ).flatMap((event) =>
        event.kind === "task-progress" ? [`${event.taskId} ${event.summary}`] : [],
      );

    expect(write("sdk-todo-a", ["Read", "Test"])).toEqual(["task-1 Read", "task-2 Test"]);
    expect(write("sdk-todo-b", ["Read the spec", "Write code", "Test"])).toEqual([
      "task-1 Read the spec",
      "task-2 Write code",
      "task-3 Test",
    ]);
  });

  it("drops checklist rows Claude removes and follows its latest order and wording", () => {
    const ctx = context();
    let panel: ThreadTaskProgressList = [];
    const write = (toolUseId: string, items: ReadonlyArray<string>) => {
      for (const event of eventValues(
        mapped(ctx, {
          kind: "assistant",
          sessionId: claudeSessionId,
          messageId: `message-${toolUseId}`,
          content: [
            {
              kind: "tool-use",
              toolUseId,
              toolName: "TodoWrite",
              input: {
                todos: items.map((content) => ({
                  content,
                  status: "pending",
                  activeForm: content,
                })),
              },
            },
          ],
          usage,
        }),
      )) {
        if (event.kind === "task-progress")
          panel = upsertThreadTaskProgress(panel, {
            taskId: event.taskId,
            state: "pending",
            summary: event.summary,
          });
        if (event.kind === "task-list") panel = restateThreadTaskList(panel, event.taskIds);
      }
      return panel.map((task) => task.summary);
    };

    expect(write("sdk-todo-a", ["Read", "Write", "Test"])).toEqual(["Read", "Write", "Test"]);
    // Shrink: the dropped last row goes rather than lingering until the turn ends.
    expect(write("sdk-todo-b", ["Read", "Test"])).toEqual(["Read", "Test"]);
    // Rename and reorder.
    expect(write("sdk-todo-c", ["Test it", "Read the spec"])).toEqual(["Test it", "Read the spec"]);
    // An empty list clears the panel.
    expect(write("sdk-todo-d", [])).toEqual([]);
  });

  describe("Claude's task tools", () => {
    const decodingInput: ClaudeOpenQueryInput = {
      binaryPath: "/claude",
      projectRoot,
      authEnvironment: {},
      model: "sonnet",
      executionPolicy: "approval-gated",
      tools: ["TaskCreate", "TaskUpdate", "TaskList", "TaskGet"],
      canUseTool: async () => ({ behavior: "allow" }),
      preToolUse: async () => ({ behavior: "allow" }),
    };
    // One call as the runtime sends it: the tool use, then the user message
    // that settles it with the model's text and the structured result.
    const call = (
      ctx: ClaudeEventContext,
      toolUseId: string,
      toolName: string,
      input: { readonly [key: string]: ClaudeJsonValue },
      toolUseResult: unknown,
      isError = false,
    ) => {
      mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: `message-${toolUseId}`,
        content: [{ kind: "tool-use", toolUseId, toolName, input }],
        usage,
      });
      const decoded = decodeMessage(
        {
          type: "user",
          session_id: claudeSessionId,
          parent_tool_use_id: null,
          message: {
            role: "user",
            content: [
              {
                type: "tool_result",
                tool_use_id: toolUseId,
                content: "Task text the model reads",
                ...(isError ? { is_error: true } : {}),
              },
            ],
          },
          ...(toolUseResult === undefined ? {} : { tool_use_result: toolUseResult }),
        },
        decodingInput,
        { kind: "active", sessionId: claudeSessionId },
      );
      const results = mapped(ctx, decoded);
      expect(results.some((result) => result.kind === "failure")).toBe(false);
      return eventValues(results);
    };
    const panel = (events: ReturnType<typeof eventValues>) =>
      events.map((event) =>
        event.kind === "task-progress"
          ? `${event.taskId} ${event.status} ${event.summary}`
          : event.kind === "task-list"
            ? `list ${event.taskIds.join(",")}`
            : event.kind,
      );

    it("keeps the running wording a task was created with through later updates", () => {
      const ctx = context();
      call(
        ctx,
        "create-wording",
        "TaskCreate",
        { subject: "Run the test suite", description: "d", activeForm: "Running the test suite" },
        { task: { id: "1", subject: "Run the test suite" } },
      );
      const moved = call(
        ctx,
        "update-wording",
        "TaskUpdate",
        { taskId: "1", status: "in_progress" },
        {
          success: true,
          taskId: "1",
          updatedFields: ["status"],
          statusChange: { from: "pending", to: "in_progress" },
        },
      );
      expect(moved.find((event) => event.kind === "task-progress")).toMatchObject({
        status: "in-progress",
        summary: "Run the test suite",
        runningSummary: "Running the test suite",
      });
    });

    it("restates the whole task list after each create, update, and list", () => {
      const ctx = context();

      expect(
        panel(
          call(
            ctx,
            "create-1",
            "TaskCreate",
            { subject: "Read the spec", description: "d" },
            {
              task: { id: "1", subject: "Read the spec" },
            },
          ),
        ),
      ).toEqual(["task-1 pending Read the spec", "list task-1"]);
      expect(
        panel(
          call(
            ctx,
            "create-2",
            "TaskCreate",
            { subject: "Write the test", description: "d" },
            {
              task: { id: "2", subject: "Write the test" },
            },
          ),
        ),
      ).toEqual([
        "task-1 pending Read the spec",
        "task-2 pending Write the test",
        "list task-1,task-2",
      ]);
      expect(
        panel(
          call(
            ctx,
            "update-1",
            "TaskUpdate",
            { taskId: "1", status: "in_progress", subject: "Read it" },
            {
              success: true,
              taskId: "1",
              updatedFields: ["subject", "status"],
              statusChange: { from: "pending", to: "in_progress" },
            },
          ),
        ),
      ).toEqual([
        "task-1 in-progress Read it",
        "task-2 pending Write the test",
        "list task-1,task-2",
      ]);
      // The runtime's own list is the whole truth: a task it no longer holds
      // leaves the panel and one Octant never saw joins it.
      expect(
        panel(
          call(
            ctx,
            "list-1",
            "TaskList",
            {},
            {
              tasks: [
                { id: "1", subject: "Read it", status: "completed", blockedBy: [] },
                { id: "3", subject: "Ship it", status: "pending", blockedBy: ["1"] },
              ],
            },
          ),
        ),
      ).toEqual(["task-1 completed Read it", "task-3 pending Ship it", "list task-1,task-3"]);
      expect(
        panel(
          call(
            ctx,
            "update-3",
            "TaskUpdate",
            { taskId: "3", status: "deleted" },
            {
              success: true,
              taskId: "3",
              updatedFields: ["deleted"],
              statusChange: { from: "pending", to: "deleted" },
            },
          ),
        ),
      ).toEqual(["task-1 completed Read it", "list task-1"]);
    });

    it("never adds a task whose id did not come back in the call's result", () => {
      const ctx = context();

      // A refused create, and one whose structured result is missing, name no id.
      expect(
        call(
          ctx,
          "create-refused",
          "TaskCreate",
          { subject: "Read", description: "d" },
          undefined,
          true,
        ),
      ).toEqual([]);
      expect(
        call(ctx, "create-bare", "TaskCreate", { subject: "Read", description: "d" }, undefined),
      ).toEqual([]);
      // An update Claude refused, or to a task this session never saw, changes nothing.
      expect(
        call(
          ctx,
          "update-missing",
          "TaskUpdate",
          { taskId: "9", status: "completed" },
          {
            success: false,
            taskId: "9",
            updatedFields: [],
            error: "Task not found",
          },
        ),
      ).toEqual([]);
      expect(
        call(
          ctx,
          "update-unseen",
          "TaskUpdate",
          { taskId: "9", status: "completed" },
          {
            success: true,
            taskId: "9",
            updatedFields: ["status"],
            statusChange: { from: "pending", to: "completed" },
          },
        ),
      ).toEqual([]);
    });

    it("opens a resumed session's first turn with the whole stored list, once", () => {
      const ctx = context();
      ctx.taskList.seed([
        { id: "1", subject: "Read the spec", status: "completed" },
        { id: "2", subject: "Write the test", status: "in_progress" },
      ]);

      const stored = claudeStoredTaskListEvents(ctx);
      expect(stored.length).toBeGreaterThan(0);
      for (const mapped of stored) {
        // A restated stored list can never be timed by its emission stamp.
        expect(mapped.kind === "event" ? mapped.event.synthesized : undefined).toBe(true);
      }
      expect(panel(eventValues(stored))).toEqual([
        "task-1 completed Read the spec",
        "task-2 in-progress Write the test",
        "list task-1,task-2",
      ]);
      expect(claudeStoredTaskListEvents(ctx)).toEqual([]);
      // The next call builds on the stored list rather than starting over.
      expect(
        panel(
          call(
            ctx,
            "update-2",
            "TaskUpdate",
            { taskId: "2", status: "completed" },
            {
              success: true,
              taskId: "2",
              updatedFields: ["status"],
              statusChange: { from: "in_progress", to: "completed" },
            },
          ),
        ),
      ).toEqual([
        "task-1 completed Read the spec",
        "task-2 completed Write the test",
        "list task-1,task-2",
      ]);
    });

    it("still shows a checklist Claude writes with TodoWrite in a session that holds the task tools", () => {
      const ctx = context();
      ctx.taskList.seed([{ id: "1", subject: "Stored task", status: "pending" }]);
      const events = eventValues(
        mapped(ctx, {
          kind: "assistant",
          sessionId: claudeSessionId,
          messageId: "message-todo",
          content: [
            {
              kind: "tool-use",
              toolUseId: "todo-1",
              toolName: "TodoWrite",
              input: { todos: [{ content: "Read", status: "pending", activeForm: "Reading" }] },
            },
          ],
          usage,
        }),
      ).filter((event) => event.kind !== "usage");

      expect(panel(events)).toEqual(["task-1 pending Read", "list task-1"]);
    });
  });

  it("ignores raw provider tool summaries regardless of Unicode length", () => {
    const ctx = context();
    const rawSummary = `${"😀".repeat(1_025)}private-tool-output`;
    const sequenceBefore = ctx.sequence;

    const results = mapped(ctx, {
      kind: "tool-summary",
      sessionId: claudeSessionId,
      summary: rawSummary,
      toolUseIds: ["sdk-tool-private"],
    });

    expect(results).toEqual([{ kind: "ignored" }]);
    expect(ctx.sequence).toBe(sequenceBefore);
    expect(JSON.stringify(results)).not.toContain("private-tool-output");
  });

  it("journals the automatic-mode reviewer's refusal against the call's row", () => {
    const ctx = context();
    mapped(ctx, {
      kind: "stream-event",
      sessionId: claudeSessionId,
      event: {
        kind: "content-start",
        index: 0,
        content: { kind: "tool-use", toolUseId: "tool-use-1", toolName: "Bash", input: {} },
      },
    });
    const results = mapped(ctx, {
      kind: "review-denied",
      sessionId: claudeSessionId,
      toolUseId: "tool-use-1",
      toolName: "Bash",
      reason: "Deletes files outside the task.",
    });
    expect(results.some((item) => item.kind === "failure")).toBe(false);
    expect(eventValues(results)).toEqual([
      expect.objectContaining({
        kind: "review-verdict",
        verdict: "deny",
        toolCallId: expect.any(String),
        reason: "Deletes files outside the task.",
      }),
    ]);
  });

  it("correlates a managed heartbeat with its active parent tool", () => {
    const ctx = context();
    const toolName = "mcp__octant__octant_browser";
    mapped(ctx, {
      kind: "stream-event",
      sessionId: claudeSessionId,
      event: {
        kind: "content-start",
        index: 0,
        content: { kind: "tool-use", toolUseId: "parent-tool", toolName, input: {} },
      },
    });
    const progress = mapped(ctx, {
      kind: "tool-progress",
      sessionId: claudeSessionId,
      toolUseId: "heartbeat",
      parentToolUseId: "parent-tool",
      toolName,
      elapsedSeconds: 30,
    });
    expect(progress.some((item) => item.kind === "failure")).toBe(false);
    expect(eventValues(progress)).toContainEqual(
      expect.objectContaining({ kind: "tool-progress" }),
    );
    const unknown = mapped(ctx, {
      kind: "tool-progress",
      sessionId: claudeSessionId,
      toolUseId: "heartbeat",
      parentToolUseId: "unknown",
      toolName,
      elapsedSeconds: 30,
    });
    expect(unknown).toEqual([{ kind: "ignored" }]);
  });

  it("drops progress for a tool this turn never saw, without inventing its row", () => {
    const ctx = context();

    const results = mapped(ctx, {
      kind: "tool-progress",
      sessionId: claudeSessionId,
      toolUseId: "sdk-tool-unknown",
      toolName: "Bash",
      elapsedSeconds: 1,
    });

    expect(results).toEqual([{ kind: "ignored" }]);
    expect(ctx.toolStates).toHaveLength(0);
    expect(ctx.sequence).toBe(41);
  });

  it.each([
    {
      name: "duplicate successful entries",
      results: [
        { toolUseId: "sdk-tool-duplicate", isError: false },
        { toolUseId: "sdk-tool-duplicate", isError: false },
      ],
    },
    {
      name: "contradictory success and error entries",
      results: [
        { toolUseId: "sdk-tool-duplicate", isError: false },
        { toolUseId: "sdk-tool-duplicate", isError: true },
      ],
    },
  ])("settles a call once when one message holds $name", ({ results }) => {
    const ctx = context();
    mapped(ctx, {
      kind: "stream-event",
      sessionId: claudeSessionId,
      event: {
        kind: "content-start",
        index: 0,
        content: {
          kind: "tool-use",
          toolUseId: "sdk-tool-duplicate",
          toolName: "Read",
          input: {},
        },
      },
    });
    const mappedResults = mapped(ctx, {
      kind: "tool-results",
      sessionId: claudeSessionId,
      results,
    });

    // The first entry settles the call; the repeat settles nothing.
    expect(eventValues(mappedResults).map((item) => item.kind)).toEqual(["tool-success"]);
    expect(ctx.toolStates.get("sdk-tool-duplicate")?.lifecycle).toBe("terminal");
  });

  it("emits authoritative confined Edit and Write changes only after successful results", () => {
    const checkedPaths: string[] = [];
    const ctx = context({
      isProjectConfinedPath: (absolutePath) => {
        checkedPaths.push(absolutePath);
        return true;
      },
    });
    const started = mapped(ctx, {
      kind: "assistant",
      sessionId: claudeSessionId,
      messageId: "sdk-message-private",
      content: [
        {
          kind: "tool-use",
          toolUseId: "sdk-edit-private",
          toolName: "Edit",
          input: {
            file_path: "/repo/src/app.ts",
            old_string: "fixture-prompt-must-not-cross",
            new_string: "sk-ant-fixture-api-key-must-not-cross",
            rawSecret: "raw-tool-input-must-not-cross",
          },
        },
        {
          kind: "tool-use",
          toolUseId: "sdk-write-private",
          toolName: "Write",
          input: {
            file_path: "src/new.ts",
            content: "fixture-command-output-must-not-cross",
            rawSecret: "raw-write-input-must-not-cross",
          },
        },
      ],
      usage,
    });
    const completed = mapped(ctx, {
      kind: "tool-results",
      sessionId: claudeSessionId,
      results: [
        { toolUseId: "sdk-edit-private", isError: false },
        { toolUseId: "sdk-write-private", isError: false },
      ],
    });
    const events = eventValues(completed);

    expect(started).toMatchObject([
      { kind: "event", event: { kind: "tool-start", toolCallId: "tool-1", toolName: "Edit" } },
      {
        kind: "event",
        event: {
          kind: "tool-call-content",
          toolCallId: "tool-1",
          part: "input",
          text: '{"file_path":"/repo/src/app.ts"}',
        },
      },
      { kind: "event", event: { kind: "tool-start", toolCallId: "tool-2", toolName: "Write" } },
      {
        kind: "event",
        event: {
          kind: "tool-call-content",
          toolCallId: "tool-2",
          part: "input",
          text: '{"file_path":"src/new.ts"}',
        },
      },
      { kind: "event", event: { kind: "usage", inputTokens: 17, outputTokens: 7 } },
    ]);
    expect(events).toMatchObject([
      { kind: "file-change", path: "src/app.ts", change: "modified" },
      { kind: "diff", diff: expect.stringContaining("@@ Claude Edit (content redacted) @@") },
      { kind: "tool-success", toolCallId: "tool-1", summary: "File edit completed." },
      { kind: "file-change", path: "src/new.ts", change: "modified" },
      { kind: "diff", diff: expect.stringContaining("@@ Claude Write (content redacted) @@") },
      { kind: "tool-success", toolCallId: "tool-2", summary: "File write completed." },
    ]);
    expect(JSON.stringify([started, completed])).not.toMatch(
      /sdk-(message|edit|write)|raw-tool-input|raw-write-input|fixture-prompt|fixture-command-output|sk-ant-fixture/,
    );
    expect(checkedPaths).toEqual(["/repo/src/app.ts", "/repo/src/new.ts"]);
  });

  it.each([
    {
      name: "identical",
      repeatedInput: {
        file_path: "/repo/src/app.ts",
        old_string: "private old",
        new_string: "private new",
      },
    },
    {
      name: "changed",
      repeatedInput: {
        file_path: "/repo/src/changed.ts",
        old_string: "different private old",
        new_string: "different private new",
      },
    },
  ])(
    "keeps the first of $name duplicate file edits within one assistant message",
    ({ repeatedInput }) => {
      const checkedPaths: string[] = [];
      const ctx = context({
        isProjectConfinedPath: (absolutePath) => {
          checkedPaths.push(absolutePath);
          return true;
        },
      });

      const results = mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: "sdk-message-private",
        content: [
          {
            kind: "tool-use",
            toolUseId: "sdk-edit-duplicate",
            toolName: "Edit",
            input: {
              file_path: "/repo/src/app.ts",
              old_string: "private old",
              new_string: "private new",
            },
          },
          {
            kind: "tool-use",
            toolUseId: "sdk-edit-duplicate",
            toolName: "Edit",
            input: repeatedInput,
          },
        ],
        usage,
      });

      expect(eventValues(results).map((item) => item.kind)).toEqual([
        "tool-start",
        "tool-call-content",
        "usage",
      ]);
      expect(checkedPaths).toEqual(["/repo/src/app.ts"]);
      expect(ctx.toolStates).toHaveLength(1);
      expect(ctx.toolStates.get("sdk-edit-duplicate")?.fileChange).toMatchObject({
        path: "src/app.ts",
      });
    },
  );

  it.each([
    {
      name: "identical",
      repeatedInput: {
        file_path: "/repo/src/app.ts",
        old_string: "private old",
        new_string: "private new",
      },
    },
    {
      name: "changed",
      repeatedInput: {
        file_path: "/repo/src/changed.ts",
        old_string: "different private old",
        new_string: "different private new",
      },
    },
  ])(
    "keeps the first file edit when $name metadata is repeated across assistant messages",
    ({ repeatedInput }) => {
      const checkedPaths: string[] = [];
      const ctx = context({
        isProjectConfinedPath: (absolutePath) => {
          checkedPaths.push(absolutePath);
          return true;
        },
      });
      mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: "sdk-message-first",
        content: [
          {
            kind: "tool-use",
            toolUseId: "sdk-edit-repeated",
            toolName: "Edit",
            input: {
              file_path: "/repo/src/app.ts",
              old_string: "private old",
              new_string: "private new",
            },
          },
        ],
        usage,
      });
      const acceptedState = ctx.toolStates.get("sdk-edit-repeated");
      const acceptedMetadata = acceptedState?.fileChange;
      const results = mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: "sdk-message-repeated",
        content: [
          {
            kind: "tool-use",
            toolUseId: "sdk-edit-repeated",
            toolName: "Edit",
            input: repeatedInput,
          },
        ],
        usage,
      });

      // Only the message's usage is reported; the repeated call adds nothing.
      expect(eventValues(results).map((item) => item.kind)).toEqual(["usage"]);
      expect(checkedPaths).toEqual(["/repo/src/app.ts"]);
      expect(ctx.toolStates.get("sdk-edit-repeated")).toBe(acceptedState);
      expect(ctx.toolStates.get("sdk-edit-repeated")?.fileChange).toBe(acceptedMetadata);
      expect(ctx.toolStates.get("sdk-edit-repeated")?.lifecycle).toBe("active");
    },
  );

  it("journals a write outside the checkout as a tool step with no file change, leaving its authority to the gate", () => {
    // Below Full access the gate asks before such a write; the mapper only
    // records what ran, at every level.
    const ctx = context();
    const started = mapped(ctx, {
      kind: "assistant",
      sessionId: claudeSessionId,
      messageId: "sdk-message-outside",
      content: [
        {
          kind: "tool-use",
          toolUseId: "sdk-write-outside",
          toolName: "Write",
          input: { file_path: "/elsewhere/notes.md", content: "notes" },
        },
      ],
      usage,
    });
    expect(started.some((next) => next.kind === "failure")).toBe(false);
    const completed = eventValues(
      mapped(ctx, {
        kind: "tool-results",
        sessionId: claudeSessionId,
        results: [{ toolUseId: "sdk-write-outside", isError: false }],
      }),
    );
    expect(completed).toEqual([
      expect.objectContaining({
        kind: "tool-success",
        summary: "File write completed outside the checkout.",
      }),
    ]);
  });

  it("marks a streamed command unsandboxed once its whole input arrives, under its one start", () => {
    const ctx = context();
    const streamed = eventValues(
      mapped(ctx, {
        kind: "stream-event",
        sessionId: claudeSessionId,
        event: {
          kind: "content-start",
          index: 0,
          content: { kind: "tool-use", toolUseId: "sdk-bash-1", toolName: "Bash", input: {} },
        },
      }),
    );
    const whole = eventValues(
      mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: "message-bash",
        content: [
          {
            kind: "tool-use",
            toolUseId: "sdk-bash-1",
            toolName: "Bash",
            input: { command: "ls ~/Documents", dangerouslyDisableSandbox: true },
          },
        ],
        usage,
      }),
    );
    const events = [...streamed, ...whole];
    expect(events.filter((next) => next.kind === "tool-start")).toHaveLength(1);
    expect(events.filter((next) => next.kind === "tool-progress")).toEqual([
      expect.objectContaining({
        message: expect.stringMatching(/^Unsandboxed: this command runs outside/),
      }),
    ]);
  });

  it("journals a worktree switch with a notice that the thread's views stay on its checkout, and marks in-process code and an escaped command unsandboxed", () => {
    for (const [toolName, input, notice] of [
      [
        "EnterWorktree",
        { name: "feature" },
        /worktree \(feature\)\. The thread's file views and diffs stay on its original checkout/,
      ],
      ["ExitWorktree", { action: "keep" }, /back to the thread's checkout/],
      ["REPL", { code: "1 + 1" }, /^Unsandboxed: runs code in Claude's own process/],
      [
        "Bash",
        { command: "ls ~/Documents", dangerouslyDisableSandbox: true },
        /^Unsandboxed: this command runs outside Claude's command sandbox/,
      ],
    ] as const) {
      const started = eventValues(
        mapped(context(), {
          kind: "assistant",
          sessionId: claudeSessionId,
          messageId: `sdk-message-${toolName}`,
          content: [{ kind: "tool-use", toolUseId: `sdk-${toolName}`, toolName, input }],
          usage,
        }),
      );
      expect(started).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: "tool-start", toolName }),
          expect.objectContaining({
            kind: "tool-progress",
            message: expect.stringMatching(notice),
          }),
        ]),
      );
    }
  });

  it("reports no file change for a lexically confined path Project authority denies", () => {
    const checkedPaths: string[] = [];
    const ctx = context({
      isProjectConfinedPath: (absolutePath) => {
        checkedPaths.push(absolutePath);
        return false;
      },
    });
    const deniedPath = "src/symlink/private.ts";

    mapped(ctx, {
      kind: "assistant",
      sessionId: claudeSessionId,
      messageId: "sdk-message-private",
      content: [
        {
          kind: "tool-use",
          toolUseId: "sdk-write-private",
          toolName: "Write",
          input: { file_path: deniedPath, content: "private content" },
        },
      ],
      usage,
    });
    const completed = eventValues(
      mapped(ctx, {
        kind: "tool-results",
        sessionId: claudeSessionId,
        results: [{ toolUseId: "sdk-write-private", isError: false }],
      }),
    );

    expect(checkedPaths).toEqual(["/repo/src/symlink/private.ts"]);
    expect(completed.some((next) => next.kind === "file-change" || next.kind === "diff")).toBe(
      false,
    );
    expect(completed).toEqual([
      expect.objectContaining({
        kind: "tool-success",
        summary: "File write completed outside the checkout.",
      }),
    ]);
  });

  it("drops a call that contradicts the tool this turn knows under its id, without showing it", () => {
    const ctx = context();
    mapped(ctx, {
      kind: "stream-event",
      sessionId: claudeSessionId,
      event: {
        kind: "content-start",
        index: 0,
        content: {
          kind: "tool-use",
          toolUseId: "sdk-tool-conflict",
          toolName: "Read",
          input: {},
        },
      },
    });

    const results = mapped(ctx, {
      kind: "assistant",
      sessionId: claudeSessionId,
      messageId: "sdk-message-private",
      content: [
        {
          kind: "tool-use",
          toolUseId: "sdk-tool-conflict",
          toolName: "Bash",
          input: { command: "private command must-not-cross" },
        },
      ],
      usage,
    });

    expect(eventValues(results).map((item) => item.kind)).toEqual(["usage"]);
    expect(ctx.toolStates.get("sdk-tool-conflict")?.toolName).toBe("Read");
    expect(JSON.stringify(results)).not.toMatch(/private command|sdk-tool-conflict/);
  });

  it.each([
    {
      name: "overflowing total input",
      field: "inputTokens" as const,
      value: Number.MAX_SAFE_INTEGER,
    },
    { name: "negative input", field: "inputTokens" as const, value: -1 },
    { name: "fractional output", field: "outputTokens" as const, value: 1.5 },
    {
      name: "non-finite cache creation",
      field: "cacheCreationInputTokens" as const,
      value: Infinity,
    },
    {
      name: "unsafe cache read",
      field: "cacheReadInputTokens" as const,
      value: Number.MAX_SAFE_INTEGER + 1,
    },
  ])("shows an assistant message's tools and reports no usage for $name", ({ field, value }) => {
    const ctx = context();

    const results = mapped(ctx, {
      kind: "assistant",
      sessionId: claudeSessionId,
      messageId: "sdk-message-private",
      content: [
        {
          kind: "tool-use",
          toolUseId: "sdk-tool-unsafe-usage",
          toolName: "Read",
          input: {},
        },
      ],
      usage: { ...usage, [field]: value },
    });

    expect(results.some((item) => item.kind === "failure")).toBe(false);
    expect(eventValues(results).map((item) => item.kind)).not.toContain("usage");
    expect(ctx.toolStates.get("sdk-tool-unsafe-usage")?.lifecycle).toBe("active");
  });

  it("normalizes task progress with provider-neutral task IDs and bounded summaries", () => {
    const ctx = context();
    const started = mapped(ctx, {
      kind: "task",
      sessionId: claudeSessionId,
      subtype: "task_started",
      taskId: "sdk-task-private",
      description: "Implement the mapper",
    });
    const finished = mapped(ctx, {
      kind: "task",
      sessionId: claudeSessionId,
      subtype: "task_notification",
      taskId: "sdk-task-private",
      status: "completed",
      summary: "Mapper implemented",
      usage: { totalTokens: 19, toolUses: 2, durationMs: 25 },
    });

    expect([started, finished]).toMatchObject([
      [
        {
          kind: "event",
          event: {
            kind: "task-progress",
            taskId: "task-1",
            status: "in-progress",
            summary: "Implement the mapper",
          },
        },
      ],
      [
        {
          kind: "event",
          event: {
            kind: "task-progress",
            taskId: "task-1",
            status: "completed",
            summary: "Mapper implemented",
          },
        },
      ],
    ]);
    expect(JSON.stringify([started, finished])).not.toContain("sdk-task-private");
  });

  it("truncates task summaries at a Unicode code-point boundary", () => {
    const description = `${"x".repeat(1_023)}😀private-suffix`;
    const [result] = mapped(context(), {
      kind: "task",
      sessionId: claudeSessionId,
      subtype: "task_started",
      taskId: "sdk-task-private",
      description,
    });
    if (result?.kind !== "event" || result.event.kind !== "task-progress") {
      throw new Error("Expected task-progress event");
    }
    const summary = result.event.summary;

    expect(Array.from(summary)).toHaveLength(1_024);
    expect(summary.endsWith("…")).toBe(true);
    expect(summary).not.toContain("�");
    expect(summary).not.toContain("private-suffix");
  });

  it("tracks a valid task pause, resume, progress, and completion lifecycle", () => {
    const ctx = context();
    const messages: ClaudeDecodedMessage[] = [
      {
        kind: "task",
        sessionId: claudeSessionId,
        subtype: "task_started",
        taskId: "sdk-task-lifecycle",
        description: "Run lifecycle",
      },
      {
        kind: "task",
        sessionId: claudeSessionId,
        subtype: "task_updated",
        taskId: "sdk-task-lifecycle",
        status: "paused",
      },
      {
        kind: "task",
        sessionId: claudeSessionId,
        subtype: "task_updated",
        taskId: "sdk-task-lifecycle",
        status: "running",
      },
      {
        kind: "task",
        sessionId: claudeSessionId,
        subtype: "task_progress",
        taskId: "sdk-task-lifecycle",
        description: "Still running",
        usage: { totalTokens: 10, toolUses: 1, durationMs: 5 },
      },
      {
        kind: "task",
        sessionId: claudeSessionId,
        subtype: "task_notification",
        taskId: "sdk-task-lifecycle",
        status: "completed",
        summary: "Finished",
      },
    ];

    const results = messages.map((message) => mapped(ctx, message));

    expect(results).toMatchObject([
      [{ kind: "event", event: { taskId: "task-1", status: "in-progress" } }],
      [{ kind: "event", event: { taskId: "task-1", status: "pending" } }],
      [{ kind: "event", event: { taskId: "task-1", status: "in-progress" } }],
      [
        {
          kind: "event",
          event: { taskId: "task-1", status: "in-progress", summary: "Still running" },
        },
      ],
      [
        {
          kind: "event",
          event: { taskId: "task-1", status: "completed", summary: "Finished" },
        },
      ],
    ]);
  });

  it.each([
    {
      name: "progress before start",
      before: [] as ClaudeDecodedMessage[],
      invalid: {
        kind: "task",
        sessionId: claudeSessionId,
        subtype: "task_progress",
        taskId: "sdk-task-invalid",
        description: "not started",
        usage: { totalTokens: 1, toolUses: 0, durationMs: 1 },
      } satisfies ClaudeDecodedMessage,
    },
    {
      name: "duplicate start",
      before: [
        {
          kind: "task",
          sessionId: claudeSessionId,
          subtype: "task_started",
          taskId: "sdk-task-invalid",
          description: "started",
        } satisfies ClaudeDecodedMessage,
      ],
      invalid: {
        kind: "task",
        sessionId: claudeSessionId,
        subtype: "task_started",
        taskId: "sdk-task-invalid",
        description: "started twice",
      } satisfies ClaudeDecodedMessage,
    },
    {
      name: "running to pending regression",
      before: [
        {
          kind: "task",
          sessionId: claudeSessionId,
          subtype: "task_started",
          taskId: "sdk-task-invalid",
          description: "started",
        } satisfies ClaudeDecodedMessage,
      ],
      invalid: {
        kind: "task",
        sessionId: claudeSessionId,
        subtype: "task_updated",
        taskId: "sdk-task-invalid",
        status: "pending",
      } satisfies ClaudeDecodedMessage,
    },
    {
      name: "progress after completion",
      before: [
        {
          kind: "task",
          sessionId: claudeSessionId,
          subtype: "task_started",
          taskId: "sdk-task-invalid",
          description: "started",
        } satisfies ClaudeDecodedMessage,
        {
          kind: "task",
          sessionId: claudeSessionId,
          subtype: "task_notification",
          taskId: "sdk-task-invalid",
          status: "completed",
          summary: "done",
        } satisfies ClaudeDecodedMessage,
      ],
      invalid: {
        kind: "task",
        sessionId: claudeSessionId,
        subtype: "task_progress",
        taskId: "sdk-task-invalid",
        description: "late",
        usage: { totalTokens: 1, toolUses: 0, durationMs: 1 },
      } satisfies ClaudeDecodedMessage,
    },
    {
      name: "contradictory terminal notification",
      before: [
        {
          kind: "task",
          sessionId: claudeSessionId,
          subtype: "task_started",
          taskId: "sdk-task-invalid",
          description: "started",
        } satisfies ClaudeDecodedMessage,
        {
          kind: "task",
          sessionId: claudeSessionId,
          subtype: "task_updated",
          taskId: "sdk-task-invalid",
          status: "completed",
        } satisfies ClaudeDecodedMessage,
      ],
      invalid: {
        kind: "task",
        sessionId: claudeSessionId,
        subtype: "task_notification",
        taskId: "sdk-task-invalid",
        status: "failed",
        summary: "failed",
      } satisfies ClaudeDecodedMessage,
    },
    {
      name: "unknown subtype",
      before: [] as ClaudeDecodedMessage[],
      invalid: {
        kind: "task",
        sessionId: claudeSessionId,
        subtype: "task_future",
        taskId: "sdk-task-invalid",
        description: "future",
      } as unknown as ClaudeDecodedMessage,
    },
  ])(
    "drops a task frame that does not follow from the task's state: $name",
    ({ before, invalid }) => {
      const ctx = context();
      for (const message of before) mapped(ctx, message);
      const sequenceBefore = ctx.sequence;
      const stateBefore = ctx.taskIds.get("sdk-task-invalid");

      const results = mapped(ctx, invalid);

      expect(results).toEqual([{ kind: "ignored" }]);
      expect(ctx.sequence).toBe(sequenceBefore);
      expect(ctx.taskIds.get("sdk-task-invalid")).toEqual(stateBefore);
    },
  );

  it("keeps a task as it was when its update names a status this build does not know, and ends it on any notification", () => {
    const ctx = context();
    mapped(ctx, {
      kind: "task",
      sessionId: claudeSessionId,
      subtype: "task_started",
      taskId: "sdk-task-future",
      description: "started",
    });

    const updated = mapped(ctx, {
      kind: "task",
      sessionId: claudeSessionId,
      subtype: "task_updated",
      taskId: "sdk-task-future",
      status: "future",
    });
    expect(eventValues(updated)).toMatchObject([{ kind: "task-progress", status: "in-progress" }]);

    const ended = mapped(ctx, {
      kind: "task",
      sessionId: claudeSessionId,
      subtype: "task_notification",
      taskId: "sdk-task-future",
      status: "future_end",
      summary: "ended",
    });
    expect(eventValues(ended)).toMatchObject([{ kind: "task-progress", status: "failed" }]);
  });

  it("maps rejected rate limits with bounded retry timing and terminates once", () => {
    const ctx = context();
    const results = mapped(ctx, {
      kind: "rate-limit",
      sessionId: claudeSessionId,
      status: "rejected",
      resetsAt: Date.parse(occurredAt) + 120_000,
      rateLimitType: "five_hour",
      utilization: 1,
    });

    expect(results).toMatchObject([
      {
        kind: "event",
        event: { kind: "rate-limit-window", window: "five_hour", status: "exhausted" },
      },
      {
        kind: "event",
        event: {
          kind: "failed",
          failure: {
            category: "rate-limited",
            message: "Claude is temporarily rate limited.",
            retryAfterMs: 120_000,
          },
        },
      },
    ]);
    expect(ctx.terminal).toBe(true);
  });

  it("reports the first of ten retries as attempt 2 of 11", () => {
    const ctx = context();
    expect(
      mapped(ctx, {
        kind: "retry",
        sessionId: claudeSessionId,
        retryNumber: 1,
        maxRetries: 10,
        delayMs: 581.4,
        rateLimited: false,
      }),
    ).toMatchObject([
      {
        kind: "event",
        event: {
          kind: "retrying",
          attempt: 2,
          maxAttempts: 11,
          delayMs: 581,
          reason: "unavailable",
        },
      },
    ]);
    expect(ctx.terminal).toBe(false);
  });

  it("clamps a retry past the sixteenth to 16 of 16", () => {
    expect(
      mapped(context(), {
        kind: "retry",
        sessionId: claudeSessionId,
        retryNumber: 40,
        maxRetries: 20,
        delayMs: 7_200_000,
        rateLimited: true,
      }),
    ).toMatchObject([
      {
        kind: "event",
        event: {
          kind: "retrying",
          attempt: 16,
          maxAttempts: 16,
          delayMs: 3_600_000,
          reason: "rate-limited",
        },
      },
    ]);
  });

  it("reports a retry numbered past its own limit as the last attempt", () => {
    expect(
      mapped(context(), {
        kind: "retry",
        sessionId: claudeSessionId,
        retryNumber: 5,
        maxRetries: 3,
        delayMs: 0,
        rateLimited: false,
      }),
    ).toMatchObject([{ kind: "event", event: { kind: "retrying", attempt: 4, maxAttempts: 4 } }]);
  });

  it("carries the rejected window's reset time on the limited failure", () => {
    const ctx = context();
    const results = mapped(ctx, {
      kind: "rate-limit",
      sessionId: claudeSessionId,
      status: "rejected",
      resetsAt: Date.parse(occurredAt) + 120_000,
      rateLimitType: "five_hour",
      utilization: 1,
    });

    expect(results).toMatchObject([
      { kind: "event", event: { kind: "rate-limit-window" } },
      {
        kind: "event",
        event: {
          kind: "failed",
          failure: {
            category: "rate-limited",
            usageLimit: {
              kind: "temporary",
              resetsAt: new Date(Date.parse(occurredAt) + 120_000).toISOString(),
            },
          },
        },
      },
    ]);
  });

  it.each([
    {
      name: "billing error",
      error: "billing_error",
      failure: {
        category: "provider-failed",
        usageLimit: { kind: "billing" },
      },
    },
    {
      name: "rate limit error",
      error: "rate_limit",
      failure: {
        category: "rate-limited",
        usageLimit: { kind: "temporary" },
      },
    },
    {
      name: "overloaded error",
      error: "overloaded",
      failure: {
        category: "rate-limited",
        usageLimit: { kind: "temporary" },
      },
    },
  ])("classifies the assistant's own error signal: $name", ({ error, failure }) => {
    const results = mapped(context(), {
      kind: "assistant",
      sessionId: claudeSessionId,
      messageId: "sdk-message-limited",
      content: [],
      usage,
      error,
    });

    expect(results).toMatchObject([
      { kind: "event", event: { kind: "usage" } },
      { kind: "event", event: { kind: "failed", failure } },
    ]);
  });

  it("keeps an unlisted assistant error an honest provider failure", () => {
    const results = mapped(context(), {
      kind: "assistant",
      sessionId: claudeSessionId,
      messageId: "sdk-message-unknown",
      content: [],
      usage,
      error: "image_error",
    });

    expect(results).toMatchObject([
      { kind: "event", event: { kind: "usage" } },
      { kind: "event", event: { kind: "failed", failure: { category: "provider-failed" } } },
    ]);
    expect(results[1]).not.toHaveProperty("event.failure.usageLimit");
  });

  it.each([
    { name: "exhausted allowance", terminalReason: "blocking_limit", kind: "exhausted" },
    { name: "rapid refill breaker", terminalReason: "rapid_refill_breaker", kind: "temporary" },
  ])("classifies the result's declared limit reason: $name", ({ terminalReason, kind }) => {
    const results = mapped(context(), {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "error" as const,
      subtype: "error_during_execution",
      stopReason: null,
      terminalReason,
      usage,
      permissionDenials: [],
    });

    expect(results).toMatchObject([
      { kind: "event", event: { kind: "usage" } },
      {
        kind: "event",
        event: {
          kind: "failed",
          failure: { category: "rate-limited", usageLimit: { kind } },
        },
      },
    ]);
  });

  it("reports a usage window that is filling up without failing the turn", () => {
    const ctx = context();
    const resetsAt = Date.parse(occurredAt) + 3_600_000;
    const results = mapped(ctx, {
      kind: "rate-limit",
      sessionId: claudeSessionId,
      status: "allowed_warning",
      resetsAt,
      rateLimitType: "seven_day",
      utilization: 0.87,
    });

    // A warning is a fact about the account, not a turn outcome: the thread
    // must learn the window is closing in and keep running.
    expect(results).toMatchObject([
      {
        kind: "event",
        event: {
          kind: "rate-limit-window",
          window: "seven_day",
          status: "warning",
          utilization: 0.87,
          resetsAt: new Date(resetsAt).toISOString(),
        },
      },
    ]);
    expect(ctx.terminal).toBe(false);
  });

  it("carries overage posture on the same window the process reported", () => {
    const ctx = context();
    const results = mapped(ctx, {
      kind: "rate-limit",
      sessionId: claudeSessionId,
      status: "allowed",
      rateLimitType: "five_hour",
      utilization: 0.4,
      overageStatus: "allowed_warning",
      overageInUse: true,
    });

    expect(results).toMatchObject([
      {
        kind: "event",
        event: {
          kind: "rate-limit-window",
          window: "five_hour",
          overage: { status: "warning", inUse: true },
        },
      },
    ]);
  });

  it("ends the turn on a result whose usage it cannot count, reporting no usage for it", () => {
    const ctx = context();
    const results = mapped(ctx, {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "success",
      subtype: "success",
      stopReason: "end_turn",
      terminalReason: "completed",
      usage: { ...usage, outputTokens: Number.MAX_SAFE_INTEGER + 1 },
      permissionDenials: [],
    });
    expect(eventValues(results).map((item) => item.kind)).toEqual(["completed"]);
    expect(ctx.terminal).toBe(true);
  });

  it.each([
    {
      name: "stream-start usage",
      message: {
        kind: "stream-event",
        sessionId: claudeSessionId,
        event: {
          kind: "message-start",
          messageId: "sdk-message-private",
          model: "claude-sonnet",
          usage: { ...usage, inputTokens: 0.5 },
        },
      } satisfies ClaudeDecodedMessage,
    },
    {
      name: "stream-delta usage",
      message: {
        kind: "stream-event",
        sessionId: claudeSessionId,
        event: {
          kind: "message-delta",
          stopReason: null,
          usage: { ...usage, cacheReadInputTokens: -1 },
        },
      } satisfies ClaudeDecodedMessage,
    },
  ])("reads nothing from unsafe $name and keeps the turn running", ({ message }) => {
    const ctx = context();

    const results = mapped(ctx, message);

    expect(results).toEqual([{ kind: "ignored" }]);
    expect(ctx.sequence).toBe(41);
    expect(ctx.terminal).toBe(false);
  });

  it("shows a task's progress without the usage it cannot count", () => {
    const ctx = context();
    mapped(ctx, {
      kind: "task",
      sessionId: claudeSessionId,
      subtype: "task_started",
      taskId: "sdk-task-unsafe-usage",
      description: "Started",
    });
    const results = mapped(ctx, {
      kind: "task",
      sessionId: claudeSessionId,
      subtype: "task_progress",
      taskId: "sdk-task-unsafe-usage",
      description: "Unsafe",
      usage: { totalTokens: Number.MAX_SAFE_INTEGER + 1, toolUses: 1, durationMs: 1 },
    });

    expect(eventValues(results)).toMatchObject([
      { kind: "task-progress", status: "in-progress", summary: "Unsafe" },
    ]);
  });

  it("reports the turn's usage so far after each model call, counting a split call once", () => {
    const ctx = context();
    const assistant = (messageId: string, callUsage: ClaudeUsage) =>
      mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId,
        content: [],
        usage: callUsage,
      });
    const first: ClaudeUsage = {
      inputTokens: 90,
      outputTokens: 4,
      cacheCreationInputTokens: 6,
      cacheReadInputTokens: 4,
    };
    const second: ClaudeUsage = {
      inputTokens: 20,
      outputTokens: 8,
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 160,
    };

    expect(eventValues(assistant("call-1", first)).at(-1)).toMatchObject({
      kind: "usage",
      inputTokens: 100,
      outputTokens: 4,
    });
    // The second call's message arrives in two parts with the same id.
    assistant("call-2", second);
    const total = eventValues(assistant("call-2", second)).at(-1);
    expect(total).toMatchObject({
      kind: "usage",
      inputTokens: 280,
      outputTokens: 12,
      cacheReadInputTokens: 164,
      cacheWriteInputTokens: 6,
      contextTokens: 180,
    });
    expect(total).not.toHaveProperty("requestStartedAt");
  });

  it("carries Claude's own turn cost onto the usage event", () => {
    const ctx = context();

    const results = mapped(ctx, {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "success",
      subtype: "success",
      stopReason: "end_turn",
      usage,
      totalCostUsd: 0.5,
      costUsd: 0.0421,
      permissionDenials: [],
    });

    // Only the measured turn increment reaches the public usage event.
    expect(results[0]).toMatchObject({
      kind: "event",
      event: { kind: "usage", inputTokens: 17, outputTokens: 7, costUsd: 0.0421 },
    });
  });

  it("keeps Claude's own turn cost when the result's usage cannot be counted, on the figures the turn already reported", () => {
    for (const unreadable of [
      { usage: { ...usage, outputTokens: Number.MAX_SAFE_INTEGER + 1 } },
      {},
    ]) {
      const ctx = context();
      mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: "message-1",
        content: [{ kind: "text", text: "Done." }],
        usage,
      });
      const results = eventValues(
        mapped(ctx, {
          kind: "result",
          sessionId: claudeSessionId,
          outcome: "success",
          subtype: "success",
          stopReason: "end_turn",
          ...unreadable,
          durationMs: 1200,
          costUsd: 0.0421,
          permissionDenials: [],
        }),
      );
      expect(results.map((item) => item.kind)).toEqual(["usage", "completed"]);
      // The turn's own total as its calls reported it, never a zero.
      expect(results[0]).toMatchObject({
        kind: "usage",
        inputTokens: 17,
        outputTokens: 7,
        costUsd: 0.0421,
        providerExecutionDurationMs: 1200,
      });
    }
  });

  it("reports no usage for a result it cannot count when no cost came with it, or the cost is unreadable", () => {
    for (const costUsd of [undefined, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const ctx = context();
      mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: "message-1",
        content: [{ kind: "text", text: "Done." }],
        usage,
      });
      const results = eventValues(
        mapped(ctx, {
          kind: "result",
          sessionId: claudeSessionId,
          outcome: "success",
          subtype: "success",
          stopReason: "end_turn",
          ...(costUsd === undefined ? {} : { costUsd }),
          permissionDenials: [],
        }),
      );
      expect(results.map((item) => item.kind)).toEqual(["completed"]);
    }
  });

  it("does not expose a cumulative session total when the turn baseline is unknown", () => {
    const results = mapped(context(), {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "success",
      subtype: "success",
      stopReason: "end_turn",
      usage,
      totalCostUsd: 0.5,
      permissionDenials: [],
    });
    expect(results[0]).toMatchObject({ kind: "event", event: { kind: "usage" } });
    expect(results[0]).not.toHaveProperty("event.costUsd");
  });

  it("records a max_tokens stop on the completed event and leaves an ordinary finish unstated", () => {
    const limited = mapped(context(), {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "success",
      subtype: "success",
      stopReason: "max_tokens",
      usage,
      totalCostUsd: 0.01,
      permissionDenials: [],
    });
    const finished = mapped(context(), {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "success",
      subtype: "success",
      stopReason: "end_turn",
      usage,
      totalCostUsd: 0.01,
      permissionDenials: [],
    });

    expect(limited.at(-1)).toMatchObject({
      kind: "event",
      event: { kind: "completed", stopReason: "max-tokens" },
    });
    const finishedEvent = finished.at(-1);
    expect(finishedEvent?.kind === "event" ? finishedEvent.event : undefined).not.toHaveProperty(
      "stopReason",
    );
  });

  it("names the turn's last assistant message as the point a fork or rewind cuts the session at", () => {
    const ctx = context();
    for (const uuid of ["transcript-message-1", "transcript-message-2"]) {
      mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: `message-${uuid}`,
        uuid,
        content: [{ kind: "text", text: "Done." }],
        usage,
      });
    }
    const completed = mapped(ctx, {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "success",
      subtype: "success",
      stopReason: "end_turn",
      usage,
      totalCostUsd: 0.01,
      permissionDenials: [],
    });
    expect(completed.at(-1)).toMatchObject({
      kind: "event",
      event: { kind: "completed", nativeAnchor: "transcript-message-2" },
    });
  });

  it("reports how much of the window the last request filled, and where the runtime compacts", () => {
    const ctx = context({ autoCompactThreshold: 167_000 });
    const result = {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "success",
      subtype: "success",
      stopReason: "end_turn",
      usage: { ...usage, inputTokens: 60, cacheReadInputTokens: 130, cacheCreationInputTokens: 10 },
      permissionDenials: [],
    } satisfies ClaudeDecodedMessage;

    const assistant = mapped(ctx, {
      kind: "assistant",
      sessionId: claudeSessionId,
      messageId: "sdk-message-1",
      content: [{ kind: "text", text: "Done." }],
      usage: { ...usage, inputTokens: 40, cacheReadInputTokens: 100, cacheCreationInputTokens: 10 },
    });
    // The turn's usage sums every request, so the window's fill must come from
    // the request itself: the input the model read, cached or not.
    expect(assistant).toMatchObject([
      {
        kind: "event",
        event: { kind: "usage", contextTokens: 150, autoCompactThreshold: 167_000 },
      },
    ]);
    expect(mapped(ctx, result)[0]).toMatchObject({
      kind: "event",
      event: { kind: "usage", inputTokens: 200, contextTokens: 150, autoCompactThreshold: 167_000 },
    });
  });

  it.each([
    ["the size the runtime says survived", 18_000, 18_000],
    ["no fill when the runtime does not say", undefined, undefined],
  ] as const)(
    "reports a compacted window's fill as %s until the next request measures it",
    (_, postTokens, contextTokens) => {
      const ctx = context();
      mapped(ctx, {
        kind: "assistant",
        sessionId: claudeSessionId,
        messageId: "sdk-message-1",
        content: [{ kind: "text", text: "Working." }],
        usage: { ...usage, inputTokens: 160_000 },
      });
      mapped(ctx, {
        kind: "compaction",
        sessionId: claudeSessionId,
        trigger: "auto",
        preTokens: 160_000,
        ...(postTokens === undefined ? {} : { postTokens }),
      });
      const [settled] = eventValues(
        mapped(ctx, {
          kind: "result",
          sessionId: claudeSessionId,
          outcome: "success",
          subtype: "success",
          stopReason: "end_turn",
          usage,
          permissionDenials: [],
        }),
      );
      expect(settled).toMatchObject({ kind: "usage", promptRetention: "kept" });
      if (contextTokens === undefined) expect(settled).not.toHaveProperty("contextTokens");
      else expect(settled).toMatchObject({ contextTokens });
    },
  );

  it("carries the runtime's account of the window on the usage that settles the turn", () => {
    const ctx = context();
    const contextBreakdown = {
      parts: [{ kind: "messages", tokens: 900, accuracy: "provider-reported" }],
    } as const;

    const settled = mapped(ctx, {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "success",
      subtype: "success",
      stopReason: "end_turn",
      usage,
      permissionDenials: [],
      contextBreakdown,
    });
    const midTurn = mapped(context(), {
      kind: "assistant",
      sessionId: claudeSessionId,
      messageId: "sdk-message-1",
      content: [{ kind: "text", text: "Done." }],
      usage,
    });

    expect(eventValues(settled)[0]).toMatchObject({ kind: "usage", contextBreakdown });
    // The runtime is asked once per settled turn, so a request in the middle of
    // one claims no make-up of its own.
    expect(eventValues(midTurn)[0]).not.toHaveProperty("contextBreakdown");
  });

  it("names no compaction point when the runtime promised none", () => {
    const ctx = context();

    const results = mapped(ctx, {
      kind: "assistant",
      sessionId: claudeSessionId,
      messageId: "sdk-message-1",
      content: [{ kind: "text", text: "Done." }],
      usage,
    });

    const [usageEvent] = eventValues(results);
    expect(usageEvent).toMatchObject({ kind: "usage", contextTokens: 17 });
    expect(usageEvent).not.toHaveProperty("autoCompactThreshold");
  });

  it("maps interruption and successful completion as exactly one terminal transition", () => {
    const interruptedContext = context();
    const interrupted = mapped(interruptedContext, {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "error",
      subtype: "error_during_execution",
      stopReason: null,
      terminalReason: "aborted_streaming",
      usage,
      permissionDenials: [],
    });

    expect(interrupted).toMatchObject([
      { kind: "event", event: { kind: "usage", inputTokens: 17, outputTokens: 7 } },
      {
        kind: "event",
        event: { kind: "interrupted", message: "Claude execution was interrupted." },
      },
    ]);

    const completedContext = context();
    const completed = mapped(completedContext, {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "success",
      subtype: "success",
      stopReason: "end_turn",
      terminalReason: "completed",
      usage,
      permissionDenials: [],
    });
    const duplicate = mapped(completedContext, {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "success",
      subtype: "success",
      stopReason: "end_turn",
      terminalReason: "completed",
      usage,
      permissionDenials: [],
    });

    expect(completed).toMatchObject([
      { kind: "event", event: { kind: "usage", inputTokens: 17, outputTokens: 7 } },
      {
        kind: "event",
        event: {
          kind: "completed",
          resumeCursor: { driverKind: "claude", value: claudeSessionId },
        },
      },
    ]);
    // The first result ended the turn; a repeat ends nothing and fails nothing.
    expect(duplicate).toEqual([{ kind: "ignored" }]);
  });

  it("drops activity that follows the turn's end", () => {
    const ctx = context();
    mapped(ctx, {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "success",
      subtype: "success",
      stopReason: "end_turn",
      usage,
      permissionDenials: [],
    });
    const sequenceBefore = ctx.sequence;
    expect(
      mapped(ctx, {
        kind: "stream-event",
        sessionId: claudeSessionId,
        event: { kind: "text-delta", index: 0, text: "late" },
      }),
    ).toEqual([{ kind: "ignored" }]);
    expect(ctx.sequence).toBe(sequenceBefore);
  });

  it("completes a turn in which a tool was denied instead of calling it contradictory", () => {
    const ctx = context();
    const results = mapped(ctx, {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "success",
      subtype: "success",
      stopReason: null,
      terminalReason: "completed",
      usage,
      permissionDenials: [{ toolName: "Bash", toolUseId: "sdk-denied" }],
    });

    // The person said no at the approval and the model finished without the
    // tool; that is an ordinary end, not a protocol failure.
    expect(
      results.map((result) => (result.kind === "event" ? result.event.kind : result.kind)),
    ).toEqual(["usage", "completed"]);
  });

  it.each([
    {
      name: "success subtype with error outcome",
      outcome: "error" as const,
      subtype: "success" as const,
      terminalReason: "completed",
      permissionDenials: [],
    },
    {
      name: "success with interruption reason",
      outcome: "success" as const,
      subtype: "success" as const,
      terminalReason: "aborted_streaming",
      permissionDenials: [],
    },
    {
      name: "max-turn subtype with budget reason",
      outcome: "error" as const,
      subtype: "error_max_turns" as const,
      terminalReason: "budget_exhausted",
      permissionDenials: [],
    },
    {
      name: "execution error with completed reason",
      outcome: "error" as const,
      subtype: "error_during_execution" as const,
      terminalReason: "completed",
      permissionDenials: [],
    },
    {
      name: "specialized error with permission denial",
      outcome: "error" as const,
      subtype: "error_max_budget_usd" as const,
      terminalReason: "budget_exhausted",
      permissionDenials: [{ toolName: "Bash", toolUseId: "sdk-denied" }],
    },
  ])("ends the turn by the result's own outcome despite $name", (invalid) => {
    const ctx = context();

    const results = mapped(ctx, {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: invalid.outcome,
      subtype: invalid.subtype,
      stopReason: null,
      terminalReason: invalid.terminalReason,
      usage,
      permissionDenials: invalid.permissionDenials,
    });

    expect(eventValues(results).map((item) => item.kind)).toEqual([
      "usage",
      invalid.outcome === "success" ? "completed" : "failed",
    ]);
    expect(ctx.terminal).toBe(true);
  });

  it("preserves partial output but maps a later provider error to failed, never completed", () => {
    const ctx = context();
    const partial = mapped(ctx, {
      kind: "stream-event",
      sessionId: claudeSessionId,
      event: { kind: "text-delta", index: 0, text: "Partial answer" },
    });
    const failure = mapped(ctx, {
      kind: "result",
      sessionId: claudeSessionId,
      outcome: "error",
      subtype: "error_during_execution",
      stopReason: null,
      terminalReason: "model_error",
      usage,
      permissionDenials: [],
    });

    expect(partial).toMatchObject([
      { kind: "event", event: { kind: "text-delta", text: "Partial answer" } },
    ]);
    expect(failure).toMatchObject([
      { kind: "event", event: { kind: "usage" } },
      {
        kind: "event",
        event: {
          kind: "failed",
          failure: {
            category: "provider-failed",
            message: "Claude execution failed.",
          },
        },
      },
    ]);
    expect(eventValues(failure).some((event) => event.kind === "completed")).toBe(false);
  });

  it("keeps the turn running when the runtime sends a message type this build does not know, and never applies another session's message", () => {
    const mismatched = mapped(context(), {
      kind: "status",
      sessionId: "wrong-private-session",
      status: "requesting",
    });
    const unknown = mapped(context(), {
      kind: "future-active-message",
      rawMessage: { secret: "raw-sdk-object-must-not-cross" },
    } as unknown as ClaudeDecodedMessage);

    expect(mismatched).toEqual([{ kind: "ignored" }]);
    expect(unknown).toEqual([{ kind: "ignored" }]);
    expect(JSON.stringify([mismatched, unknown])).not.toMatch(/wrong-private|raw-sdk-object/);
  });

  it("still ends the turn when the runtime initialized in another folder than the Project", () => {
    const initialized = (projectRoot: string) =>
      mapped(context(), {
        kind: "initialized",
        sessionId: claudeSessionId,
        projectRoot,
        model: "claude-sonnet",
        requestedModel: "claude-sonnet",
        permissionMode: "default",
        tools: [],
        capabilities: [],
        runtimeVersion: "2.1.308",
      });
    expect(initialized("/elsewhere")).toEqual([
      {
        kind: "failure",
        failure: {
          category: "protocol",
          message: "Claude initialization did not match the active Project.",
        },
      },
    ]);
    expect(initialized("/repo")).toEqual([{ kind: "ignored" }]);
  });

  it("ignores only Task 4's validated ignored decoded message", () => {
    expect(mapped(context(), { kind: "ignored" })).toEqual([{ kind: "ignored" }]);
  });
});

describe("mapClaudeToolRequest", () => {
  it("bills an ask to the call's own step id, not the provider's toolUseId", () => {
    const ctx = context();
    mapped(ctx, {
      kind: "assistant",
      sessionId: claudeSessionId,
      messageId: "message-1",
      content: [
        { kind: "tool-use", toolUseId: "sdk-call-9", toolName: "Bash", input: { command: "ls" } },
      ],
      usage,
    });
    const result = mapClaudeToolRequest(
      ctx,
      toolRequest({ toolUseId: "sdk-call-9", toolName: "Bash" }),
    );
    expect(result).toMatchObject({
      kind: "approval",
      request: { event: { kind: "approval-request", toolCallId: "tool-1" } },
    });
  });

  it("omits the call id when no row carries the ask's toolUseId", () => {
    const result = mapClaudeToolRequest(context(), toolRequest());
    expect(result).toMatchObject({
      kind: "approval",
      request: { event: { kind: "approval-request" } },
    });
    if (result.kind !== "approval" || result.request.event.kind !== "approval-request") {
      throw new Error("expected an approval request");
    }
    expect("toolCallId" in result.request.event).toBe(false);
  });

  it("creates a provider-neutral approval event and sanitized pending correlation record", () => {
    const result = mapClaudeToolRequest(context(), toolRequest());

    expect(result).toMatchObject({
      kind: "approval",
      request: {
        requestId: "request-1",
        providerSessionId: claudeSessionId,
        providerToolUseId: "sdk-tool-private",
        inputDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
        event: {
          kind: "approval-request",
          requestId: "request-1",
          action: "Bash",
          description: "Bash · printf hello",
          instanceId,
          sessionId,
          sequence: 41,
          correlationId,
          occurredAt,
        },
      },
    });
    expect(JSON.stringify(result)).not.toMatch(
      /outside\/private|Raw title|Raw display|Raw description|sdk-request-private/,
    );
  });

  it("names the file a write is for, relative to the checkout, and nothing outside it", () => {
    const inside = mapClaudeToolRequest(
      context(),
      toolRequest({
        toolName: "Edit",
        input: { file_path: `${projectRoot}/src/app.ts`, old_string: "a", new_string: "b" },
      }),
    );
    expect(inside).toMatchObject({
      request: { event: { action: "Edit", description: "Edit · src/app.ts" } },
    });
    expect(JSON.stringify(inside)).not.toContain(projectRoot);

    const outside = mapClaudeToolRequest(
      context(),
      toolRequest({
        toolName: "Write",
        toolUseId: "sdk-tool-outside",
        input: { file_path: "/outside/private-must-not-cross.ts", content: "x" },
      }),
    );
    expect(outside).toMatchObject({
      request: { event: { description: "Claude requests permission to use Write." } },
    });
    expect(JSON.stringify(outside)).not.toContain("private-must-not-cross");
  });

  it("says an artifact publish leaves the computer, and names the page it would replace", () => {
    const fresh = mapClaudeToolRequest(
      context(),
      toolRequest({
        toolName: "Artifact",
        input: { file_path: `${projectRoot}/report.html`, favicon: "📊" },
      }),
    );
    expect(fresh).toMatchObject({
      request: {
        event: {
          description: "Publish report.html to your claude.ai account. It leaves this computer.",
        },
      },
    });
    const replacing = mapClaudeToolRequest(
      context(),
      toolRequest({
        toolName: "Artifact",
        toolUseId: "sdk-tool-replace",
        input: {
          file_path: `${projectRoot}/report.html`,
          favicon: "📊",
          url: "https://claude.ai/artifact/shared-team-page",
          force: true,
        },
      }),
    );
    expect(replacing).toMatchObject({
      request: {
        event: {
          description:
            "Publish report.html to your claude.ai account, replacing the page at https://claude.ai/artifact/shared-team-page even if it changed since. It leaves this computer.",
        },
      },
    });
  });

  it("keeps a token-shaped literal out of the prompt while still naming the command", () => {
    const result = mapClaudeToolRequest(
      context(),
      toolRequest({
        input: {
          command:
            "curl -H 'Authorization: Bearer sk-ant-fixture-api-key-must-not-cross' https://x",
        },
      }),
    );
    const description =
      result.kind === "approval" && result.request.event.kind === "approval-request"
        ? result.request.event.description
        : undefined;
    expect(description?.startsWith("Bash · curl -H '")).toBe(true);
    expect(description).toContain("[redacted]");
    expect(JSON.stringify(result)).not.toContain("sk-ant-fixture-api-key-must-not-cross");
  });

  it.each(["ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_"])(
    "keeps a GitHub credential with the %s prefix out of the prompt",
    (prefix) => {
      const token = `${prefix}${"A1b2C3d4".repeat(4)}`;
      const result = mapClaudeToolRequest(
        context(),
        toolRequest({ input: { command: `gh auth login --with-token <<< ${token}` } }),
      );
      const description =
        result.kind === "approval" && result.request.event.kind === "approval-request"
          ? result.request.event.description
          : undefined;
      expect(description).toContain("[redacted]");
      expect(JSON.stringify(result)).not.toContain(token);
    },
  );

  it("shows a shell command on one bounded line", () => {
    const long = `echo ${"x".repeat(200)}`;
    const result = mapClaudeToolRequest(
      context(),
      toolRequest({ input: { command: `git  status\n  --short ${long}` } }),
    );
    const description =
      result.kind === "approval" && result.request.event.kind === "approval-request"
        ? result.request.event.description
        : undefined;
    expect(description?.startsWith("Bash · git status --short echo xxx")).toBe(true);
    expect(description).not.toContain("\n");
    expect(Array.from(description ?? "").length).toBeLessThanOrEqual("Bash · ".length + 120);
    expect(description?.endsWith("…")).toBe(true);
  });

  it("maps one AskUserQuestion callback to a sanitized one-question questionnaire", () => {
    const result = mapClaudeToolRequest(
      context(),
      toolRequest({
        toolName: "AskUserQuestion",
        toolUseId: "sdk-question-private",
        input: {
          questions: [
            {
              header: "Choice",
              question: "Which safe option?",
              options: [
                { label: "One", description: "Use the first safe option" },
                { label: "Two", description: "Use the second safe option" },
              ],
              multiSelect: false,
              rawPrivate: "raw question input must-not-cross",
            },
          ],
        },
      }),
    );

    expect(result).toMatchObject({
      kind: "question",
      request: {
        requestId: "request-1",
        providerSessionId: claudeSessionId,
        providerToolUseId: "sdk-question-private",
        inputDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
        events: [
          {
            kind: "user-input-request",
            requestId: "request-1",
            prompt: "Which safe option?",
            options: [],
            questionnaire: {
              allowComment: false,
              questions: [
                {
                  id: "q0",
                  header: "Choice",
                  prompt: "Which safe option?",
                  selection: "single",
                  options: [
                    { id: "o0", label: "One", description: "Use the first safe option" },
                    { id: "o1", label: "Two", description: "Use the second safe option" },
                  ],
                  allowCustom: true,
                },
              ],
            },
          },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/raw question input|must-not-cross/);
  });

  it("maps a three-question AskUserQuestion with a multi-select question into one questionnaire", () => {
    const result = mapClaudeToolRequest(
      context(),
      toolRequest({
        toolName: "AskUserQuestion",
        toolUseId: "sdk-question-private",
        input: {
          questions: [
            {
              header: "Layout",
              question: "How should I proceed?",
              options: [
                { label: "Plan first (Recommended)", description: "Write the plan, then build" },
                { label: "Build now", description: "Skip the plan" },
              ],
              multiSelect: false,
            },
            {
              header: "Checks",
              question: "Which checks should run?",
              options: [
                { label: "Unit", description: "Fast tests" },
                { label: "Visual", description: "Rendered screenshots" },
                { label: "Smoke", description: "A real provider turn" },
              ],
              multiSelect: true,
            },
            {
              header: "Approval",
              question: "Mark it resolved?",
              options: [{ label: "Resolve" }, { label: "Leave open" }],
              multiSelect: false,
            },
          ],
        },
      }),
    );

    if (result.kind !== "question") throw new Error("expected a question");
    expect(result.request.events).toHaveLength(1);
    const [event] = result.request.events;
    expect(event).toMatchObject({
      kind: "user-input-request",
      requestId: "request-1",
      prompt: "Layout · Checks · Approval",
    });
    expect(event).not.toHaveProperty("questionIndex");
    const questions = event?.kind === "user-input-request" ? event.questionnaire?.questions : [];
    expect(questions?.map((question) => [question.header, question.selection])).toEqual([
      ["Layout", "single"],
      ["Checks", "multiple"],
      ["Approval", "single"],
    ]);
    expect(questions?.[0]?.options[0]).toEqual({
      id: "o0",
      label: "Plan first",
      description: "Write the plan, then build",
      recommended: true,
    });
    expect(questions?.[1]?.options.map((option) => option.description)).toEqual([
      "Fast tests",
      "Rendered screenshots",
      "A real provider turn",
    ]);
  });

  it("reuses one public request ID for an identical callback correlation tuple", () => {
    const ctx = context();
    const request = toolRequest();

    const first = mapClaudeToolRequest(ctx, request);
    const repeated = mapClaudeToolRequest(ctx, request);

    expect(first).toMatchObject({ kind: "approval", request: { requestId: "request-1" } });
    expect(repeated).toMatchObject({ kind: "approval", request: { requestId: "request-1" } });
    expect(ctx.requestIds).toHaveLength(1);
  });

  it("reuses one request ID when long Unicode callback tool names normalize identically", () => {
    const ctx = context();
    const firstToolName = `${"T".repeat(255)}😀first-private-suffix`;
    const repeatedToolName = `${"T".repeat(255)}😀second-private-suffix`;

    const first = mapClaudeToolRequest(ctx, toolRequest({ toolName: firstToolName }));
    const repeated = mapClaudeToolRequest(ctx, toolRequest({ toolName: repeatedToolName }));
    const correlation = ctx.requestIds.get("sdk-tool-private");

    expect(first).toMatchObject({ kind: "approval", request: { requestId: "request-1" } });
    expect(repeated).toMatchObject({ kind: "approval", request: { requestId: "request-1" } });
    expect(correlation?.toolName).toBe(`${"T".repeat(255)}…`);
    expect(Array.from(correlation?.toolName ?? "")).toHaveLength(256);
    expect(JSON.stringify([...ctx.requestIds.values()])).not.toMatch(
      /first-private|second-private/,
    );
  });

  it("protocol-fails a repeated callback with a changed normalized Unicode tool name", () => {
    const ctx = context();
    const firstToolName = `${"T".repeat(254)}😀first-private-suffix`;
    const changedToolName = `${"T".repeat(254)}🚀second-private-suffix`;
    mapClaudeToolRequest(ctx, toolRequest({ toolName: firstToolName }));
    const sequenceBefore = ctx.sequence;

    const result = mapClaudeToolRequest(ctx, toolRequest({ toolName: changedToolName }));
    const correlation = ctx.requestIds.get("sdk-tool-private");

    expect(result).toEqual({
      kind: "failure",
      failure: {
        category: "protocol",
        message: "Claude callback did not match its original correlation tuple.",
      },
    });
    expect(ctx.sequence).toBe(sequenceBefore);
    expect(correlation?.toolName).toBe(`${"T".repeat(254)}😀…`);
    expect(JSON.stringify([...ctx.requestIds.values()])).not.toMatch(
      /first-private|second-private/,
    );
  });

  it.each([
    {
      name: "input digest",
      changed: toolRequest({ input: { command: "different private command" } }),
    },
    {
      name: "tool name",
      changed: toolRequest({ toolName: "Edit" }),
    },
    {
      name: "request kind",
      changed: toolRequest({
        toolName: "AskUserQuestion",
        input: {
          questions: [
            {
              question: "Continue?",
              options: [{ label: "Yes" }, { label: "No" }],
              multiSelect: false,
            },
          ],
        },
      }),
    },
  ])("protocol-fails a repeated callback with changed $name", ({ changed }) => {
    const ctx = context();
    mapClaudeToolRequest(ctx, toolRequest());
    const sequenceBefore = ctx.sequence;

    const result = mapClaudeToolRequest(ctx, changed);

    expect(result).toEqual({
      kind: "failure",
      failure: {
        category: "protocol",
        message: "Claude callback did not match its original correlation tuple.",
      },
    });
    expect(ctx.sequence).toBe(sequenceBefore);
    expect(ctx.requestIds).toHaveLength(1);
  });

  it("protocol-fails reuse of a callback correlation record across provider sessions", () => {
    const requestIds = new Map();
    mapClaudeToolRequest(context({ requestIds }), toolRequest());
    const changedSession = context({ requestIds, claudeSessionId: "different-sdk-session" });

    const result = mapClaudeToolRequest(changedSession, toolRequest());

    expect(result).toEqual({
      kind: "failure",
      failure: {
        category: "protocol",
        message: "Claude callback did not match its original correlation tuple.",
      },
    });
    expect(changedSession.sequence).toBe(41);
    expect(requestIds).toHaveLength(1);
  });

  it("never serializes raw prompt, command output, account, API key, transcript, or SDK object", () => {
    const secrets = [
      "fixture-command-output-must-not-cross",
      "fixture-account-must-not-cross",
      "sk-ant-fixture-api-key-must-not-cross",
      "/private/transcript-must-not-cross.jsonl",
      "fixture-sdk-object-must-not-cross",
    ];
    // The command itself is what the prompt shows; every other field the
    // runtime attaches to the input still stays out.
    const request = toolRequest({
      input: {
        command: "printf ok",
        output: "fixture-command-output-must-not-cross",
        account: "fixture-account-must-not-cross",
        apiKey: "sk-ant-fixture-api-key-must-not-cross",
        transcriptPath: "/private/transcript-must-not-cross.jsonl",
        sdkObject: { value: "fixture-sdk-object-must-not-cross" },
      },
    });
    const result = mapClaudeToolRequest(context(), request);
    const serialized = JSON.stringify(result);

    for (const secret of secrets) expect(serialized).not.toContain(secret);
  });

  it("shows a bounded, secret-redacted preview of REPL code up to 1,024 chars in approval descriptions", () => {
    const longPrefix = "const step = 1; ".repeat(15);
    const result = mapClaudeToolRequest(
      context(),
      toolRequest({
        toolName: "REPL",
        input: {
          code: `${longPrefix}\nconst token = 'sk-ant-secretvalue1234567890';\nconst out = await $\`git status\`.text();\nreturn out;`,
        },
      }),
    );
    expect(result.kind).toBe("approval");
    if (result.kind !== "approval" || result.request.event.kind !== "approval-request") return;
    expect(result.request.event.action).toBe("REPL");
    expect(result.request.event.description).toContain("REPL ·");
    expect(result.request.event.description).toContain("git status");
    expect(result.request.event.description).toContain("[redacted]");
    expect(result.request.event.description).not.toContain("sk-ant-secretvalue1234567890");
    expect(result.request.event.description).not.toContain("\n");
    expect(result.request.event.description.length).toBeGreaterThan(200);
    expect(result.request.event.description.length).toBeLessThanOrEqual(1_040);
  });
});
