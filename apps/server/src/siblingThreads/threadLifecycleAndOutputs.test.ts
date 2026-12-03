import { describe, expect, it, vi } from "vitest";
import {
  decodeAggregateVersion,
  decodeCodeCheckoutId,
  decodeCodeThreadId,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeWindowId,
  SIBLING_THREADS_TOOL_NAME,
  type CodeThread,
} from "@octant/contracts";
import {
  StructuredOutputStore,
  SUBMIT_OUTPUT_TOOL_NAME,
  createSubmitOutputTools,
  validateJsonAgainstSchema,
} from "../structuredOutput/structuredOutputService";
import { SEND_TO_USER_TOOL_NAME, createSendToUserTools } from "../midTurnMessage/sendToUserTools";
import { createThreadsTools } from "./siblingThreadTools";
import { createCodeThreadLifecyclePort } from "./threadLifecycleService";
import { runAllowedWorktreeMove } from "../code/agentWorktreeMove";

const windowId = decodeWindowId("10000000-0000-4000-8000-000000000001");
const threadId = decodeCodeThreadId("20000000-0000-4000-8000-000000000001");
const projectId = decodeProjectId("30000000-0000-4000-8000-000000000001");
const checkoutId = decodeCodeCheckoutId("40000000-0000-4000-8000-000000000001");

function makeThread(overrides: Partial<CodeThread> = {}): CodeThread {
  return {
    id: threadId,
    projectId,
    checkoutId,
    repositoryId: "repo-1" as CodeThread["repositoryId"],
    providerInstanceId: decodeProviderInstanceId("50000000-0000-4000-8000-000000000001"),
    modelId: "gpt-5" as CodeThread["modelId"],
    bindingRevisionId: "60000000-0000-4000-8000-000000000001" as CodeThread["bindingRevisionId"],
    title: "Auth migration",
    lifecycle: "active",
    executionPolicy: "full-access",
    permissionPersistence: "current-session",
    deliveryTarget: {
      proposedBaseRepository: "octant/core",
      proposedBaseBranch: "main",
      branchIntent: "feat/auth",
      remoteName: "origin",
      outcomeKind: "opened-pr",
      confirmedAt: "2026-11-01T00:00:00.000Z" as CodeThread["createdAt"],
    },
    version: decodeAggregateVersion(3),
    createdAt: "2026-11-01T00:00:00.000Z" as CodeThread["createdAt"],
    updatedAt: "2026-11-01T00:00:00.000Z" as CodeThread["updatedAt"],
    ...overrides,
  };
}

describe("structured output validation and octant_submit_output", () => {
  it("validates JSON against outputSchema, rejects mismatches with field paths, and resolves waiters on acceptance", async () => {
    const schema = {
      type: "object",
      required: ["status", "count"],
      additionalProperties: false,
      properties: {
        status: { type: "string", enum: ["ok", "failed"] },
        count: { type: "integer", minimum: 0 },
      },
    };
    expect(validateJsonAgainstSchema({ status: "ok", count: 2 }, schema)).toEqual({ ok: true });
    const bad = validateJsonAgainstSchema({ status: "unknown", extra: true }, schema);
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.join(" ")).toContain('missing required property "count"');
      expect(bad.errors.join(" ")).toContain('unexpected property "extra"');
    }

    const store = new StructuredOutputStore();
    expect(createSubmitOutputTools({ targetId: "run-1", store }).definitions).toHaveLength(0);

    store.expect("run-1", schema);
    const tools = createSubmitOutputTools({ targetId: "run-1", store });
    expect(tools.definitions).toHaveLength(1);

    const rejected = await tools.execute({
      name: SUBMIT_OUTPUT_TOOL_NAME,
      inputJson: JSON.stringify({ json: JSON.stringify({ status: "ok" }) }),
    });
    expect(rejected.isError).toBe(true);

    const waitPromise = store.waitForOutput("run-1", 2_000);
    const accepted = await tools.execute({
      name: SUBMIT_OUTPUT_TOOL_NAME,
      inputJson: JSON.stringify({ json: JSON.stringify({ status: "ok", count: 5 }) }),
    });
    expect(accepted).toEqual({
      result: { status: "accepted", output: { status: "ok", count: 5 } },
      isError: false,
    });
    expect(await waitPromise).toEqual({ submitted: true, output: { status: "ok", count: 5 } });
  });
});

describe("octant_send_to_user mid-turn verbatim messaging", () => {
  it("delivers sanitized Markdown mid-turn and refuses empty messages", async () => {
    const delivered: string[] = [];
    const tools = createSendToUserTools({
      deliver: (msg) => {
        delivered.push(msg);
      },
    });
    const sent = await tools.execute({
      name: SEND_TO_USER_TOOL_NAME,
      inputJson: JSON.stringify({ message: "## Draft\n- Step 1" }),
    });
    expect(sent).toMatchObject({ isError: false, result: { status: "sent" } });
    expect(delivered).toEqual(["## Draft\n- Step 1"]);

    const empty = await tools.execute({
      name: SEND_TO_USER_TOOL_NAME,
      inputJson: JSON.stringify({ message: "   " }),
    });
    expect(empty.isError).toBe(true);
  });
});

describe("extended octant_threads lifecycle, queue, pending requests, and worktree operations", () => {
  it("supports search, paginated read, launch, direct send modes, organize, configure, queue, pending-requests (questions only), and worktree status", async () => {
    const t = makeThread();
    const commands: unknown[] = [];
    const ops: unknown[] = [];
    const queueCmds: unknown[] = [];
    const store = new StructuredOutputStore();
    const lifecycle = createCodeThreadLifecyclePort({
      uuid: () => "80000000-0000-4000-8000-000000000001",
      clock: () => "2026-11-01T00:00:00.000Z",
      readThread: (id) => (String(id) === String(threadId) ? t : undefined),
      listThreads: () => [t],
      readProjectRoot: () => "/repo/root",
      readCheckoutPath: () => ({ path: "/repo/worktrees/feat-auth", branch: "feat/auth" }),
      executeCodeCommand: async (_w, cmd) => {
        commands.push(cmd);
        if (cmd.kind === "create-code-thread" || cmd.kind === "create-managed-code-thread") {
          return { kind: "thread-created", thread: makeThread({ title: "New task" }) } as never;
        }
        return { kind: "thread-updated", thread: t } as never;
      },
      executeCodeOperation: async (_w, cmd) => {
        ops.push(cmd);
        return { kind: "provider-turn-state", state: "running" } as never;
      },
      stagePrompt: async (_w, _t, text) => ({ text }) as never,
      readTranscript: () => [
        { id: "m1", role: "user", text: "Please migrate OAuth tokens" },
        { id: "m2", role: "assistant", text: "Working on OAuth migration now" },
        { id: "a1", role: "tool", kind: "tool-call", text: "ran tests" },
      ],
      queue: {
        read: async () =>
          ({
            version: 2,
            paused: false,
            items: [
              {
                messageId: "90000000-0000-4000-8000-000000000001" as never,
                status: "queued",
                revision: 1,
                payload: { mode: "code", prompt: "Follow up on tests" },
                createdAt: "2026-11-01T00:00:00.000Z" as never,
              },
            ],
          }) as never,
        execute: async (cmd) => {
          queueCmds.push(cmd);
          return { ok: true };
        },
      },
      pendingRequests: {
        listForWindow: async () => [
          {
            kind: "approval",
            threadId,
            text: "Run rm -rf",
            requestedAt: "2026-11-01T00:00:00.000Z",
            answer: { approvalId: "req-approval" },
          } as never,
          {
            kind: "decision",
            threadId,
            text: "Which database driver?",
            requestedAt: "2026-11-01T00:00:00.000Z",
            answer: { operationId: "req-question" },
          } as never,
        ],
        answerQuestion: async (_w, _t, id) => ({ status: "answered", requestId: id }),
      },
      structuredOutputs: store,
      onUnreadMarked: vi.fn(),
    });

    const tools = createThreadsTools({
      mode: "code",
      windowId,
      service: { answer: vi.fn() },
      source: {
        thread: () => undefined,
        projectThreads: () => [],
        readTranscript: async () => [],
      },
      callerThreadId: String(threadId),
      toolConstraints: [],
      profileDisplayName: "Default",
      readPosture: () => "full-access",
      lifecycle,
    });
    const run = (input: Record<string, unknown>) =>
      tools.execute({ name: SIBLING_THREADS_TOOL_NAME, inputJson: JSON.stringify(input) });

    // Search
    expect(await run({ operation: "search", query: "OAuth" })).toMatchObject({
      isError: false,
      result: { status: "searched", total: 1 },
    });

    // Worktree status
    expect(await run({ operation: "worktree-status" })).toMatchObject({
      isError: false,
      result: { status: "read", attached: true, branch: "feat/auth" },
    });

    // Paginated read with view: "activity"
    expect(await run({ operation: "read", view: "activity", limit: 10 })).toMatchObject({
      isError: false,
      result: { status: "read", totalItems: 3 },
    });

    // Launch top-level thread
    expect(
      await run({
        operation: "launch",
        title: "New task",
        message: "Start work",
        workspaceStrategy: { type: "worktree", branch: "feat/new" },
      }),
    ).toMatchObject({ isError: false, result: { status: "launched" } });

    // Direct send with steer mode
    expect(
      await run({
        operation: "send",
        reference: `${String(threadId)}@${String(projectId)}`,
        message: "Focus on unit tests first",
        mode: "steer",
      }),
    ).toMatchObject({ isError: false, result: { status: "steered" } });
    expect(queueCmds).toHaveLength(1);

    // Organize pin & mark-unread
    expect(await run({ operation: "organize", action: "pin" })).toMatchObject({ isError: false });
    expect(await run({ operation: "organize", action: "mark-unread" })).toMatchObject({
      isError: false,
    });

    // Configure read
    expect(await run({ operation: "configure" })).toMatchObject({
      isError: false,
      result: { status: "read", modelId: "gpt-5" },
    });

    // Queue list & edit
    expect(await run({ operation: "queue", action: "list" })).toMatchObject({
      isError: false,
      result: { status: "listed", version: 2 },
    });
    expect(
      await run({
        operation: "queue",
        action: "edit",
        queuedId: "90000000-0000-4000-8000-000000000001",
        text: "Updated queued note",
      }),
    ).toMatchObject({ isError: false, result: { status: "edited" } });

    // Pending requests: strictly hides approvals and only allows responding to questions
    expect(await run({ operation: "pending-requests", action: "list" })).toMatchObject({
      isError: false,
      result: { requests: [{ requestId: "req-question" }] },
    });
    expect(
      await run({
        operation: "pending-requests",
        action: "respond",
        requestId: "req-approval",
        answers: { ok: true },
      }),
    ).toMatchObject({ isError: true });
    expect(
      await run({
        operation: "pending-requests",
        action: "respond",
        requestId: "req-question",
        answers: { driver: "sqlite" },
      }),
    ).toMatchObject({ isError: false, result: { status: "responded" } });
    expect(commands.length).toBeGreaterThan(0);
    expect(ops.length).toBeGreaterThan(0);
  });

  it("resumes work automatically in the new worktree when continuationPrompt is provided", async () => {
    const resumed: string[] = [];
    await runAllowedWorktreeMove(
      {
        windowId,
        threadId,
        branchName: "feat/isolated",
        continuationPrompt: "Run the migration tests in the new worktree.",
        turnCompleted: true,
      },
      {
        readThread: () => makeThread(),
        execute: async () =>
          ({
            kind: "thread-moved-to-worktree",
            outcome: { status: "moved", branch: "feat/isolated" },
          }) as never,
        notify: async () => undefined,
        startContinuationTurn: async (_w, _t, prompt) => {
          resumed.push(prompt);
        },
      },
    );
    expect(resumed).toEqual(["Run the migration tests in the new worktree."]);
  });
});
