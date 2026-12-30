import {
  decodeWorkRequestId,
  decodeThreadId,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderSessionId,
  CorrelationId,
  UtcTimestamp,
  type WorkRequestRecordInput,
  type ProviderRuntimeEvent,
} from "@octant/contracts";
import { Effect, Schema, Stream } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { ThreadPlanAggregate } from "@octant/domain";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { PlanService, type PlanStore } from "../plan/planService";
import { createPlanProposalTools, PROPOSE_PLAN_TOOL_NAME } from "../plan/planProposalTools";
import { WorkRequestProjection } from "./workRequestProjection";
import { WorkRequestService, type WorkRequestEventStorePort } from "./workRequestService";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import type { ShieldDecision } from "@octant/contracts";
import type { ShieldReviewPort } from "../shield/octantShield";
import { attachWorkRequestRuntime, WorkRequestRuntime } from "./workRequestRuntime";

const projectId = decodeProjectId("00000000-0000-4000-8000-000000000901");
const threadId = decodeThreadId("00000000-0000-4000-8000-000000000902");
const providerInstanceId = decodeProviderInstanceId("00000000-0000-4000-8000-000000000903");
const sessionId = decodeProviderSessionId("00000000-0000-4000-8000-000000000904");
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

describe("WorkRequestRuntime", () => {
  it("records approval and user-input events from the owning provider session, and marks only a provider runtime's tool-call ask", async () => {
    const record = vi.fn((_input: unknown) => ({ status: "ok" as const, request: {} as never }));
    let sequence = 904;
    const runtime = new WorkRequestRuntime({
      requests: { record } as never,
      uuid: () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`,
    });
    const connection = {
      subscribe: Effect.succeed(
        Stream.fromIterable<ProviderRuntimeEvent>([
          {
            instanceId: providerInstanceId,
            sequence: 1,
            correlationId: decodeCorrelationId(String(projectId)),
            occurredAt: decodeTimestamp("2026-08-10T08:00:00.000Z"),
            kind: "approval-request",
            sessionId,
            requestId: "approval-1",
            action: "run-terminal-command",
            description: "Run a command",
          },
          {
            instanceId: providerInstanceId,
            sequence: 2,
            correlationId: decodeCorrelationId(String(projectId)),
            occurredAt: decodeTimestamp("2026-08-10T08:00:01.000Z"),
            kind: "user-input-request",
            sessionId,
            requestId: "input-1",
            prompt: "Choose a format",
            options: [{ label: "PDF" }],
          },
        ]),
      ),
      answerApproval: () => Effect.void,
      answerUserInput: () => Effect.void,
      interrupt: () => Effect.void,
    };

    await Effect.runPromise(
      runtime.subscribe({
        connection,
        projectId,
        threadId,
        providerInstanceId,
        sessionId,
      }),
    );

    expect(record).toHaveBeenNthCalledWith(1, {
      requestId: decodeWorkRequestId("00000000-0000-4000-8000-000000000905"),
      projectId,
      threadId,
      providerInstanceId,
      providerSessionId: sessionId,
      providerCallbackId: "approval-1",
      detail: {
        kind: "approval",
        action: "run-terminal-command",
        description: "Run a command",
        answers: { reason: true },
      },
    });
    expect(record).toHaveBeenNthCalledWith(2, {
      requestId: decodeWorkRequestId("00000000-0000-4000-8000-000000000906"),
      projectId,
      threadId,
      providerInstanceId,
      providerSessionId: sessionId,
      providerCallbackId: "input-1",
      providerOptionValues: ["PDF"],
      detail: { kind: "user-input", prompt: "Choose a format", options: ["PDF"] },
    });
  });

  it.each([
    ["current-session", { reason: true, session: "only" }, "Run a command. A longer yes holds."],
    ["project-default", { reason: true }, "Run a command"],
  ] as const)(
    "says what the driver can keep only where the host keeps answers for the session (%s)",
    async (persistence, answers, description) => {
      const record = vi.fn((_input: unknown) => ({ status: "ok" as const, request: {} as never }));
      const runtime = new WorkRequestRuntime({
        requests: { record } as never,
        uuid: () => "00000000-0000-4000-8000-000000000907",
        readPermissionPersistence: () => persistence,
      });
      await Effect.runPromise(
        runtime.subscribe({
          connection: {
            subscribe: Effect.succeed(
              Stream.fromIterable<ProviderRuntimeEvent>([
                {
                  instanceId: providerInstanceId,
                  sequence: 1,
                  correlationId: decodeCorrelationId(String(projectId)),
                  occurredAt: decodeTimestamp("2026-08-10T08:00:00.000Z"),
                  kind: "approval-request",
                  sessionId,
                  requestId: "approval-1",
                  action: "run-terminal-command",
                  description: "Run a command",
                  sessionAnswer: "only",
                  sessionDescription: "Run a command. A longer yes holds.",
                },
              ]),
            ),
            answerApproval: () => Effect.void,
            answerUserInput: () => Effect.void,
            interrupt: () => Effect.void,
          },
          projectId,
          threadId,
          providerInstanceId,
          sessionId,
        }),
      );
      expect(record.mock.lastCall?.[0]).toMatchObject({ detail: { answers, description } });
      if (persistence === "project-default")
        expect(JSON.stringify(record.mock.lastCall?.[0])).not.toContain('"session"');
    },
  );

  it("sanitizes questionnaire text without changing selection identities or native callback values", async () => {
    const recorded: WorkRequestRecordInput[] = [];
    const runtime = new WorkRequestRuntime({
      requests: {
        record: (input: WorkRequestRecordInput) => {
          recorded.push(input);
          return { status: "ok", request: {} as never };
        },
      } as never,
      uuid: () => "00000000-0000-4000-8000-000000000905",
    });
    const connection = {
      subscribe: Effect.succeed(
        Stream.fromIterable<ProviderRuntimeEvent>([
          {
            instanceId: providerInstanceId,
            sessionId,
            sequence: 1,
            correlationId: decodeCorrelationId(String(projectId)),
            occurredAt: decodeTimestamp("2026-08-10T08:00:00.000Z"),
            kind: "user-input-request",
            requestId: "native-form",
            prompt: "Choose",
            options: [],
            questionnaire: {
              personOnly: true,
              allowComment: false,
              questions: [
                {
                  id: "q0",
                  prompt: "Open /private/secret?",
                  selection: "multiple",
                  options: [
                    { id: "o0", label: "https://private.example" },
                    { id: "o1", label: "PDF" },
                  ],
                },
              ],
            },
          },
        ]),
      ),
      answerApproval: () => Effect.void,
      answerUserInput: () => Effect.void,
      interrupt: () => Effect.void,
    };
    await Effect.runPromise(
      runtime.subscribe({ connection, projectId, threadId, providerInstanceId, sessionId }),
    );
    expect(recorded).toHaveLength(1);
    expect(JSON.stringify(recorded[0]?.detail)).not.toContain("/private");
    expect(JSON.stringify(recorded[0]?.detail)).not.toContain("https:");
    expect(recorded[0]?.detail).toMatchObject({
      questionnaire: {
        personOnly: true,
        allowComment: false,
        questions: [{ id: "q0", selection: "multiple", options: [{ id: "o0" }, { id: "o1" }] }],
      },
    });
  });

  it("records a long questionnaire choice whose length limit lands on whitespace", async () => {
    const recorded: WorkRequestRecordInput[] = [];
    const interruptSession = vi.fn(() => []);
    const runtime = new WorkRequestRuntime({
      requests: {
        record: (input: WorkRequestRecordInput) => {
          recorded.push(input);
          return { status: "ok", request: {} as never };
        },
        interruptSession,
      } as never,
      uuid: () => "00000000-0000-4000-8000-000000000905",
    });
    // The 256-character limit ends on this space.
    const longLabel = `${"a".repeat(255)} ${"b".repeat(10)}`;
    const connection = {
      subscribe: Effect.succeed(
        Stream.fromIterable<ProviderRuntimeEvent>([
          {
            instanceId: providerInstanceId,
            sessionId,
            sequence: 1,
            correlationId: decodeCorrelationId(String(projectId)),
            occurredAt: decodeTimestamp("2026-08-10T08:00:00.000Z"),
            kind: "user-input-request",
            requestId: "native-form",
            prompt: "Choose",
            options: [],
            questionnaire: {
              questions: [
                {
                  id: "q0",
                  prompt: "Pick one",
                  selection: "single",
                  options: [{ id: "o0", label: longLabel }],
                },
              ],
            },
          },
        ]),
      ),
      answerApproval: () => Effect.void,
      answerUserInput: () => Effect.void,
      interrupt: () => Effect.void,
    };
    await Effect.runPromise(
      runtime.subscribe({ connection, projectId, threadId, providerInstanceId, sessionId }),
    );
    expect(interruptSession).not.toHaveBeenCalled();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.detail).toMatchObject({
      questionnaire: {
        questions: [{ options: [{ id: "o0", label: "a".repeat(255) }] }],
      },
    });
  });

  it("forwards answers through the subscribed provider connection", async () => {
    const answerApproval = vi.fn(() => Effect.void);
    const answerUserInput = vi.fn(() => Effect.void);
    const runtime = new WorkRequestRuntime({
      requests: { record: vi.fn() } as never,
      uuid: () => "00000000-0000-4000-8000-000000000905",
    });
    const connection = {
      subscribe: Effect.succeed(Stream.empty),
      answerApproval,
      answerUserInput,
      interrupt: () => Effect.void,
    };
    const subscription = runtime.subscribe({
      connection,
      projectId,
      threadId,
      providerInstanceId,
      sessionId,
    });
    await Effect.runPromise(subscription);

    await runtime.answerApproval({ sessionId, requestId: "approval-1", approved: true });
    await runtime.answerUserInput({ sessionId, requestId: "input-1", answer: "PDF" });
    expect(answerApproval).toHaveBeenCalledWith({
      sessionId,
      requestId: "approval-1",
      approved: true,
    });
    expect(answerUserInput).toHaveBeenCalledWith({
      sessionId,
      requestId: "input-1",
      answer: "PDF",
    });
  });

  it("tells the turn what the person answered once the provider has it, and never for a secret", async () => {
    const onQuestionAnswered = vi.fn();
    const question = (requestId: string, secret: boolean) =>
      ({
        kind: "user-input-request",
        instanceId: providerInstanceId,
        sessionId,
        correlationId: "10000000-0000-4000-8000-000000000099",
        sequence: 1,
        occurredAt: "2026-07-31T12:00:00.000Z",
        requestId,
        prompt: "Which format?",
        options: [{ label: "PDF" }],
        ...(secret ? { secret: true } : {}),
      }) as never;
    const runtime = new WorkRequestRuntime({
      requests: {
        record: vi.fn(() => ({ status: "ok", request: { requestId: "x" } })),
        interruptSession: vi.fn(),
      } as never,
      uuid: () => "00000000-0000-4000-8000-000000000905",
    });
    await Effect.runPromise(
      runtime.subscribe({
        connection: {
          subscribe: Effect.succeed(
            Stream.fromIterable([question("input-1", false), question("input-2", true)]),
          ),
          answerApproval: () => Effect.void,
          answerUserInput: () => Effect.void,
          interrupt: () => Effect.void,
        },
        projectId,
        threadId,
        providerInstanceId,
        sessionId,
        onQuestionAnswered,
      } as never),
    );
    await runtime.answerUserInput({ sessionId, requestId: "input-1", answer: "PDF" });
    await runtime.answerUserInput({ sessionId, requestId: "input-2", answer: "hunter2" });
    expect(onQuestionAnswered.mock.calls).toEqual([
      [{ requestId: "input-1", text: "Which format?\tPDF" }],
    ]);
  });

  it.each([
    ["current-session", undefined, { scope: "once" }, undefined],
    ["current-session", true, { persistence: "current-session" }, "kept-for-session"],
    ["project-default", undefined, {}, undefined],
    ["project-default", true, {}, undefined],
  ] as const)(
    "holds a plain allow to one call and keeps an answer for the session only when the person chose it (host keeps %s, chosen %s)",
    async (persistence, keepForSession, sent, answered) => {
      const answerApproval = vi.fn(() => Effect.void);
      const runtime = new WorkRequestRuntime({
        requests: { record: vi.fn() } as never,
        uuid: () => "00000000-0000-4000-8000-000000000906",
        readPermissionPersistence: () => persistence,
      });
      await Effect.runPromise(
        runtime.subscribe({
          connection: {
            subscribe: Effect.succeed(Stream.empty),
            answerApproval,
            answerUserInput: () => Effect.void,
            interrupt: () => Effect.void,
          },
          projectId,
          threadId,
          providerInstanceId,
          sessionId,
        }),
      );
      const result = await runtime.answerApproval({
        sessionId,
        requestId: "approval-1",
        approved: true,
        ...(keepForSession === undefined ? {} : { keepForSession }),
      });
      // Under a Project-wide default an allow names neither, as before, so a
      // runtime that keeps its own answer there still does.
      expect(answerApproval).toHaveBeenCalledWith({
        sessionId,
        requestId: "approval-1",
        approved: true,
        ...sent,
      });
      expect(result).toEqual(answered === undefined ? undefined : { status: answered });
    },
  );

  it.each([
    {
      tool: "Edit",
      says: "a file in the Project",
      description: "Edit · docs/report.md",
      call: { file_path: "/work/docs/report.md" },
      shown: "Edit · report.md",
    },
    {
      tool: "Write",
      says: "a file outside it",
      description: "Claude requests permission to use Write.",
      call: { file_path: "/elsewhere/gen.py" },
      shown: "Write · gen.py",
    },
    {
      tool: "permissions",
      says: "Codex's folders for wider access, by name",
      description:
        "Codex asks for access outside the Project's folders until this turn ends: to read My Project, ssl; to change outside, the temporary folder. It is working in elsewhere.",
      call: { cwd: "/elsewhere", permissions: { fileSystem: { read: ["/x/My Project"] } } },
      shown:
        "Codex asks for access outside the Project's folders until this turn ends: to read My Project, ssl; to change outside, the temporary folder. It is working in elsewhere.",
    },
    {
      tool: "Bash",
      says: "a long command",
      description: "Bash · bun test && bun t…",
      call: { command: `${"bun test && ".repeat(20)}cat /work/secret.txt` },
      shown: `Bash · ${"bun test && ".repeat(20)}cat [redacted path]`,
    },
    {
      tool: "Bash",
      says: "line breaks kept",
      description: "Bash · # tidy up",
      call: { command: "# tidy up\ngit clean -fdx\n\n  open file:///work/a.txt" },
      shown: "Bash · # tidy up\ngit clean -fdx\nopen [redacted reference]",
    },
    {
      tool: "Bash",
      says: "a cut that says so",
      description: "Bash · bun test && bun t…",
      call: { command: `${"bun test && ".repeat(300)}git clean -fdx` },
      shown: `${`Bash · ${"bun test && ".repeat(300)}`.slice(0, 1_988).trimEnd()} [truncated]`,
    },
  ])("asks about the whole $tool call without a folder in it: $says", async (asked) => {
    const record = vi.fn(() => ({ status: "ok" as const, request: {} as never }));
    const runtime = new WorkRequestRuntime({
      requests: { record, interruptSession: vi.fn(() => []) } as never,
      uuid: () => "00000000-0000-4000-8000-000000000906",
    });
    const event: ProviderRuntimeEvent = {
      instanceId: providerInstanceId,
      sequence: 1,
      correlationId: decodeCorrelationId(String(projectId)),
      occurredAt: decodeTimestamp("2026-08-10T08:00:00.000Z"),
      kind: "approval-request",
      sessionId,
      requestId: "approval-1",
      action: asked.tool,
      description: asked.description,
    };
    const connection = {
      subscribe: Effect.succeed(Stream.succeed(event)),
      answerApproval: () => Effect.void,
      answerUserInput: () => Effect.void,
      interrupt: () => Effect.void,
      approvalCall: () => ({ tool: asked.tool, input: JSON.stringify(asked.call) }),
    };
    const driver = { acquire: () => Effect.succeed(connection) } as unknown as ProviderDriver;
    // The turn reads its events while it holds the session, so the call is there to name.
    await Effect.runPromise(
      Effect.scoped(
        attachWorkRequestRuntime(driver, () => runtime)
          .acquire({
            instanceId: providerInstanceId,
            projectRoot: "/work",
            mode: "work",
            workRequest: { projectId, threadId, sessionId },
          })
          .pipe(
            Effect.flatMap((acquired) => Stream.unwrap(acquired.subscribe).pipe(Stream.runDrain)),
          ),
      ),
    );
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: expect.objectContaining({ kind: "approval", description: asked.shown }),
      }),
    );
  });

  it("taps an acquired Work connection without consuming its turn event stream", async () => {
    const record = vi.fn(() => ({ status: "ok" as const, request: {} as never }));
    const runtime = new WorkRequestRuntime({
      requests: { record, interruptSession: vi.fn(() => []) } as never,
      uuid: () => "00000000-0000-4000-8000-000000000905",
    });
    const event: ProviderRuntimeEvent = {
      instanceId: providerInstanceId,
      sequence: 1,
      correlationId: decodeCorrelationId(String(projectId)),
      occurredAt: decodeTimestamp("2026-08-10T08:00:00.000Z"),
      kind: "approval-request",
      sessionId,
      requestId: "approval-1",
      action: "run-terminal-command",
      description: "Run a command",
    };
    const connection = {
      subscribe: Effect.succeed(Stream.succeed(event)),
      answerApproval: () => Effect.void,
      answerUserInput: () => Effect.void,
      interrupt: () => Effect.void,
    };
    const driver = {
      acquire: () => Effect.succeed(connection),
    } as unknown as ProviderDriver;
    const attached = attachWorkRequestRuntime(driver, () => runtime);
    const acquired = await Effect.runPromise(
      Effect.scoped(
        attached.acquire({
          instanceId: providerInstanceId,
          projectRoot: "/work",
          mode: "work",
          workRequest: { projectId, threadId, sessionId },
        }),
      ),
    );
    const received: ProviderRuntimeEvent[] = [];
    await Effect.runPromise(
      Stream.unwrap(acquired.subscribe).pipe(
        Stream.runForEach((next) => Effect.sync(() => received.push(next))),
      ),
    );
    expect(received).toEqual([event]);
    expect(record).toHaveBeenCalledOnce();
  });

  it("redacts and bounds provider request detail before strict Work decoding", async () => {
    const record = vi.fn((_input: unknown) => ({ status: "ok" as const, request: {} as never }));
    const runtime = new WorkRequestRuntime({
      requests: { record } as never,
      uuid: () => "00000000-0000-4000-8000-000000000905",
    });
    const connection = {
      subscribe: Effect.succeed(
        Stream.succeed<ProviderRuntimeEvent>({
          instanceId: providerInstanceId,
          sequence: 1,
          correlationId: decodeCorrelationId(String(projectId)),
          occurredAt: decodeTimestamp("2026-08-10T08:00:00.000Z"),
          kind: "user-input-request",
          sessionId,
          requestId: "input-1",
          prompt: `Choose ${"x".repeat(2_100)} from https://example.test/path`,
          options: [
            { label: "file:///Users/alice/secret" },
            ...Array.from({ length: 10 }, (_, i) => ({ label: `opt/${i}` })),
            // A real label that reads like a numbered repeat stays distinct.
            { label: "[redacted path] (2)" },
          ],
        }),
      ),
      answerApproval: () => Effect.void,
      answerUserInput: () => Effect.void,
      interrupt: () => Effect.void,
    };
    await Effect.runPromise(
      runtime.subscribe({ connection, projectId, threadId, providerInstanceId, sessionId }),
    );
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: {
          kind: "user-input",
          prompt: expect.not.stringMatching(/[\\/]|https?:|file:/i),
          options: [
            "[redacted reference]",
            "[redacted path]",
            ...Array.from({ length: 9 }, (_, i) => `[redacted path] (${String(i + 2)})`),
            "[redacted path] (2) (2)",
          ],
        },
      }),
    );
    const recorded = record.mock.calls[0]?.[0] as WorkRequestRecordInput | undefined;
    expect(recorded?.detail.kind).toBe("user-input");
    if (recorded?.detail.kind === "user-input") {
      expect(recorded.detail.prompt.length).toBeLessThanOrEqual(2_000);
    }
  });

  it("redacts each complete Unix and Windows path token before projection", async () => {
    const record = vi.fn((_input: unknown) => ({ status: "ok" as const, request: {} as never }));
    const runtime = new WorkRequestRuntime({
      requests: { record } as never,
      uuid: () => "00000000-0000-4000-8000-000000000905",
    });
    const connection = {
      subscribe: Effect.succeed(
        Stream.succeed<ProviderRuntimeEvent>({
          instanceId: providerInstanceId,
          sequence: 1,
          correlationId: decodeCorrelationId(String(projectId)),
          occurredAt: decodeTimestamp("2026-08-10T08:00:00.000Z"),
          kind: "approval-request",
          sessionId,
          requestId: "approval-1",
          action: "Read /Users/alice/.ssh/id_rsa then C:\\Users\\alice\\secret.txt",
          description: "Compare ./private/report.md with docs/guide.md",
        }),
      ),
      answerApproval: () => Effect.void,
      answerUserInput: () => Effect.void,
      interrupt: () => Effect.void,
    };

    await Effect.runPromise(
      runtime.subscribe({ connection, projectId, threadId, providerInstanceId, sessionId }),
    );

    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: {
          kind: "approval",
          action: "Read [redacted path] then [redacted path]",
          description: "Compare [redacted path] with [redacted path]",
          answers: { reason: true },
        },
      }),
    );
  });

  it("interrupts the provider and fails the owning turn when durable recording fails", async () => {
    const interrupt = vi.fn(() => Effect.void);
    const runtime = new WorkRequestRuntime({
      requests: {
        record: () => ({
          status: "failure" as const,
          failure: { code: "unavailable" as const, message: "journal unavailable" },
        }),
      } as never,
      uuid: () => "00000000-0000-4000-8000-000000000905",
    });
    const connection = {
      subscribe: Effect.succeed(
        Stream.succeed<ProviderRuntimeEvent>({
          instanceId: providerInstanceId,
          sequence: 1,
          correlationId: decodeCorrelationId(String(projectId)),
          occurredAt: decodeTimestamp("2026-08-10T08:00:00.000Z"),
          kind: "approval-request",
          sessionId,
          requestId: "approval-1",
          action: "Run report",
          description: "Generate the report",
        }),
      ),
      answerApproval: () => Effect.void,
      answerUserInput: () => Effect.void,
      interrupt,
    };
    await expect(
      Effect.runPromise(
        runtime.subscribe({ connection, projectId, threadId, providerInstanceId, sessionId }),
      ),
    ).rejects.toMatchObject({
      message: expect.stringContaining("Could not record the request"),
    });
    expect(interrupt).toHaveBeenCalledWith(sessionId);
  });

  it("rejects and interrupts an unbounded provider callback identifier", async () => {
    const record = vi.fn();
    const interrupt = vi.fn(() => Effect.void);
    const runtime = new WorkRequestRuntime({
      requests: { record } as never,
      uuid: () => "00000000-0000-4000-8000-000000000905",
    });
    const connection = {
      subscribe: Effect.succeed(
        Stream.succeed<ProviderRuntimeEvent>({
          instanceId: providerInstanceId,
          sequence: 1,
          correlationId: decodeCorrelationId(String(projectId)),
          occurredAt: decodeTimestamp("2026-08-10T08:00:00.000Z"),
          kind: "approval-request",
          sessionId,
          requestId: "x".repeat(16_385),
          action: "Run report",
          description: "Generate the report",
        }),
      ),
      answerApproval: () => Effect.void,
      answerUserInput: () => Effect.void,
      interrupt,
    };

    await expect(
      Effect.runPromise(
        runtime.subscribe({ connection, projectId, threadId, providerInstanceId, sessionId }),
      ),
    ).rejects.toMatchObject({
      message: expect.stringContaining("Could not record the request"),
    });
    expect(record).not.toHaveBeenCalled();
    expect(interrupt).toHaveBeenCalledWith(sessionId);
  });

  it("settles pending requests when the provider session reaches a terminal event", async () => {
    const interruptSession = vi.fn(() => []);
    const runtime = new WorkRequestRuntime({
      requests: { record: vi.fn(), interruptSession } as never,
      uuid: () => "00000000-0000-4000-8000-000000000905",
    });
    const connection = {
      subscribe: Effect.succeed(
        Stream.succeed<ProviderRuntimeEvent>({
          instanceId: providerInstanceId,
          sequence: 1,
          correlationId: decodeCorrelationId(String(projectId)),
          occurredAt: decodeTimestamp("2026-08-10T08:00:00.000Z"),
          kind: "completed",
          sessionId,
        }),
      ),
      answerApproval: () => Effect.void,
      answerUserInput: () => Effect.void,
      interrupt: () => Effect.void,
    };
    await Effect.runPromise(
      runtime.subscribe({ connection, projectId, threadId, providerInstanceId, sessionId }),
    );
    expect(interruptSession).toHaveBeenCalledWith(sessionId);
  });

  it("still answers a kept session's requests in the turn after one completed", async () => {
    const answerApproval = vi.fn(() => Effect.void);
    const runtime = new WorkRequestRuntime({
      requests: { record: vi.fn(), interruptSession: vi.fn(() => []) } as never,
      uuid: () => "00000000-0000-4000-8000-000000000905",
    });
    const connection = {
      subscribe: Effect.succeed(
        Stream.succeed<ProviderRuntimeEvent>({
          instanceId: providerInstanceId,
          sequence: 1,
          correlationId: decodeCorrelationId(String(projectId)),
          occurredAt: decodeTimestamp("2026-08-10T08:00:00.000Z"),
          kind: "completed",
          sessionId,
        }),
      ),
      answerApproval,
      answerUserInput: () => Effect.void,
      interrupt: () => Effect.void,
    };
    await Effect.runPromise(
      runtime.subscribe({ connection, projectId, threadId, providerInstanceId, sessionId }),
    );

    await runtime.answerApproval({ sessionId, requestId: "approval-2", approved: true });

    expect(answerApproval).toHaveBeenCalledWith({
      sessionId,
      requestId: "approval-2",
      approved: true,
    });
  });

  it("shows Shield's decision on the turn that holds a kept session when the call arrives", async () => {
    const approvalEvent: ProviderRuntimeEvent = {
      instanceId: providerInstanceId,
      sequence: 1,
      correlationId: decodeCorrelationId(String(projectId)),
      occurredAt: decodeTimestamp("2026-08-10T08:00:00.000Z"),
      kind: "approval-request",
      sessionId,
      requestId: "approval-1",
      action: "run-terminal-command",
      description: "Run a command",
    };
    const review = vi.fn(async (_input: { readonly signal?: AbortSignal | undefined }) => ({
      reviewer: "octant-shield" as const,
      verdict: "allow" as const,
      stage: "fast-allow" as const,
      rule: "read-only-git",
      reason: "A read-only Git command.",
      latencyMs: 1,
      decidedAt: decodeTimestamp("2026-10-31T10:00:00.000Z"),
    }));
    const runtime = new WorkRequestRuntime({
      requests: { record: vi.fn(), interruptSession: vi.fn(() => []) } as never,
      uuid: () => "00000000-0000-4000-8000-000000000905",
      shield: () => ({ review }),
    });
    const connection = {
      subscribe: Effect.succeed(Stream.succeed(approvalEvent)),
      answerApproval: () => Effect.void,
      answerUserInput: () => Effect.void,
      interrupt: () => Effect.void,
      approvalCall: () => ({ tool: "Bash", input: "{}" }),
    };
    // The connection is acquired once, by the first turn; a later turn holds
    // it when the call arrives, so the turn is read when the call is judged.
    const firstTurn = new AbortController();
    const laterTurn = new AbortController();
    const firstReviewed = vi.fn();
    const laterReviewed = vi.fn();
    let current = { signal: firstTurn.signal, reviewed: firstReviewed };
    const attached = attachWorkRequestRuntime(
      { acquire: () => Effect.succeed(connection) } as unknown as ProviderDriver,
      () => runtime,
    );
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const acquired = yield* attached.acquire({
            instanceId: providerInstanceId,
            projectRoot: "/work",
            mode: "work",
            workRequest: {
              projectId,
              threadId,
              sessionId,
              get signal() {
                return current.signal;
              },
              onApprovalReviewed: (reviewed) => current.reviewed(reviewed),
            },
          });
          current = { signal: laterTurn.signal, reviewed: laterReviewed };
          yield* Stream.unwrap(acquired.subscribe).pipe(Stream.runDrain);
        }),
      ),
    );

    expect(review.mock.calls[0]?.[0].signal).toBe(laterTurn.signal);
    expect(laterReviewed).toHaveBeenCalledOnce();
    expect(firstReviewed).not.toHaveBeenCalled();
  });

  it("interrupts pending requests when the provider connection detaches", () => {
    const interruptSession = vi.fn(() => []);
    const runtime = new WorkRequestRuntime({
      requests: { record: vi.fn(), interruptSession } as never,
      uuid: () => "00000000-0000-4000-8000-000000000905",
    });
    const connection = {
      subscribe: Effect.succeed(Stream.empty),
      answerApproval: () => Effect.void,
      answerUserInput: () => Effect.void,
      interrupt: () => Effect.void,
    };

    const detach = runtime.register({
      connection,
      projectId,
      threadId,
      providerInstanceId,
      sessionId,
    });
    detach();

    expect(interruptSession).toHaveBeenCalledWith(sessionId);
  });

  it("keeps a provider attachment alive across a transient waiting event", async () => {
    const interruptSession = vi.fn(() => []);
    const answerApproval = vi.fn(() => Effect.void);
    const runtime = new WorkRequestRuntime({
      requests: {
        record: vi.fn(() => ({ status: "ok" as const, request: {} as never })),
        interruptSession,
      } as never,
      uuid: () => "00000000-0000-4000-8000-000000000905",
    });
    const connection = {
      subscribe: Effect.succeed(
        Stream.fromIterable<ProviderRuntimeEvent>([
          {
            instanceId: providerInstanceId,
            sequence: 1,
            correlationId: decodeCorrelationId(String(projectId)),
            occurredAt: decodeTimestamp("2026-08-10T08:00:00.000Z"),
            kind: "waiting",
            sessionId,
            message: "retry",
          },
        ]),
      ),
      answerApproval,
      answerUserInput: () => Effect.void,
      interrupt: () => Effect.void,
    };

    await Effect.runPromise(
      runtime.subscribe({ connection, projectId, threadId, providerInstanceId, sessionId }),
    );
    await runtime.answerApproval({ sessionId, requestId: "approval-1", approved: true });

    expect(interruptSession).not.toHaveBeenCalled();
    expect(answerApproval).toHaveBeenCalledWith({
      sessionId,
      requestId: "approval-1",
      approved: true,
    });
  });

  describe("with Octant Shield answering a folder thread's approvals", () => {
    // Each runtime names its pending call its own way; Shield judges the
    // connection's call, never the event's text.
    const runtimes = [
      { runtime: "Claude Code", tool: "Bash", input: '{"command":"git status"}' },
      { runtime: "Codex", tool: "shell", input: '{"command":["git","status"]}' },
      { runtime: "OpenCode", tool: "bash", input: '{"command":"git status"}' },
      { runtime: "an ACP agent", tool: "execute", input: '{"command":"git status"}' },
      { runtime: "Pi", tool: "bash", input: '{"command":"git status"}' },
    ] as const;
    const decision = (verdict: ShieldDecision["verdict"]): ShieldDecision => ({
      reviewer: "octant-shield",
      verdict,
      stage: "fast-allow",
      rule: "read-only-git",
      reason: "A read-only Git command.",
      latencyMs: 1,
      decidedAt: decodeTimestamp("2026-10-31T10:00:00.000Z"),
    });
    const approval: ProviderRuntimeEvent = {
      instanceId: providerInstanceId,
      sequence: 1,
      correlationId: decodeCorrelationId(String(projectId)),
      occurredAt: decodeTimestamp("2026-10-31T10:00:00.000Z"),
      kind: "approval-request",
      sessionId,
      requestId: "approval-1",
      action: "run-terminal-command",
      description: "Run git status in [CHECKOUT]",
    };

    async function runTurn(input: {
      readonly tool: string;
      readonly input: string;
      readonly review: ShieldReviewPort["review"] | undefined;
      readonly answerFails?: boolean;
      readonly requiresUser?: boolean;
      readonly extraFolders?: ReadonlyArray<string>;
      readonly event?: ProviderRuntimeEvent;
      readonly readThread?: () => { readonly access: "plan"; readonly planReturnAccess: "auto" };
    }) {
      const record = vi.fn((_input: unknown) => ({ status: "ok" as const, request: {} as never }));
      const answerApproval = vi.fn((_answer: unknown) =>
        input.answerFails === true
          ? Effect.fail({ category: "provider-failed" as const, message: "gone" })
          : Effect.void,
      );
      const reviewed = vi.fn();
      const runtime = new WorkRequestRuntime({
        requests: { record, interruptSession: vi.fn(() => []) } as never,
        uuid: () => "00000000-0000-4000-8000-000000000905",
        shield: () => (input.review === undefined ? undefined : { review: input.review }),
        ...(input.readThread === undefined ? {} : { readThread: input.readThread }),
      });
      const connection = {
        subscribe: Effect.succeed(
          Stream.succeed({
            ...(input.event ?? approval),
            ...(input.requiresUser ? { requiresUser: true } : {}),
          }),
        ),
        answerApproval,
        answerUserInput: () => Effect.void,
        interrupt: () => Effect.void,
        approvalCall: () => ({ tool: input.tool, input: input.input }),
      };
      const attached = attachWorkRequestRuntime(
        { acquire: () => Effect.succeed(connection) } as unknown as ProviderDriver,
        () => runtime,
      );
      const received: ProviderRuntimeEvent[] = [];
      // The session's scope stays open for the whole turn, as in production.
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const acquired = yield* attached.acquire({
              instanceId: providerInstanceId,
              projectRoot: "/work",
              ...(input.extraFolders === undefined ? {} : { extraFolders: input.extraFolders }),
              mode: "work",
              workRequest: { projectId, threadId, sessionId, onApprovalReviewed: reviewed },
            });
            yield* Stream.unwrap(acquired.subscribe).pipe(
              Stream.runForEach((next) => Effect.sync(() => received.push(next))),
            );
          }),
        ),
      );
      return { record, answerApproval, reviewed, received };
    }

    it("keeps a Strict escape with the person even when Shield would approve it", async () => {
      const review = vi.fn(async () => decision("allow"));
      const turn = await runTurn({
        tool: "Bash",
        input: '{"command":"git status","dangerouslyDisableSandbox":true}',
        review,
        requiresUser: true,
      });
      expect(review).not.toHaveBeenCalled();
      expect(turn.answerApproval).not.toHaveBeenCalled();
      expect(turn.received).toContainEqual(
        expect.objectContaining({ kind: "approval-request", requiresUser: true }),
      );
    });

    for (const { runtime, tool, input } of runtimes) {
      it(`answers ${runtime}'s allowed call once without asking the person`, async () => {
        const review = vi.fn(async () => decision("allow"));
        const turn = await runTurn({ tool, input, review });
        expect(review).toHaveBeenCalledWith(
          expect.objectContaining({ threadId: String(threadId), boundRoot: "/work" }),
        );
        expect(turn.answerApproval).toHaveBeenCalledWith({
          sessionId,
          requestId: "approval-1",
          approved: true,
          scope: "once",
        });
        expect(turn.record).not.toHaveBeenCalled();
        expect(turn.received).toEqual([]);
        expect(turn.reviewed).toHaveBeenCalledWith(
          expect.objectContaining({ requestId: "approval-1", toolName: tool }),
        );
      });

      it(`refuses ${runtime}'s denied call once without asking the person`, async () => {
        const turn = await runTurn({ tool, input, review: async () => decision("deny") });
        expect(turn.answerApproval).toHaveBeenCalledWith({
          sessionId,
          requestId: "approval-1",
          approved: false,
          scope: "once",
        });
        expect(turn.record).not.toHaveBeenCalled();
      });

      it(`hands ${runtime}'s call to the person when Shield asks, and still shows the decision`, async () => {
        const turn = await runTurn({ tool, input, review: async () => decision("ask") });
        expect(turn.answerApproval).not.toHaveBeenCalled();
        expect(turn.record).toHaveBeenCalledOnce();
        expect(turn.received).toEqual([approval]);
        expect(turn.reviewed).toHaveBeenCalledWith(
          expect.objectContaining({ decision: expect.objectContaining({ verdict: "ask" }) }),
        );
      });
    }

    it("records a screened ask without backdating it to the provider's event stamp", async () => {
      // Screening runs before the record exists: the journal stamps the ask
      // when the host records it, and the provider's own stamp never rewrites
      // that boundary.
      const review = vi.fn(
        async () =>
          await new Promise<ShieldDecision>((resolve) =>
            setTimeout(() => resolve(decision("ask")), 25),
          ),
      );
      const turn = await runTurn({ tool: "Bash", input: "{}", review });
      expect(turn.record).toHaveBeenCalledOnce();
      expect(turn.record.mock.calls[0]?.[0]).not.toHaveProperty("requestedAt");
    });

    it("puts the agent's ask to leave Plan to the person whatever Shield would say, with its plan whole", async () => {
      const review = vi.fn(async () => decision("allow"));
      const turn = await runTurn({
        tool: "ExitPlanMode",
        input: "{}",
        review,
        readThread: () => ({ access: "plan", planReturnAccess: "auto" }),
        event: {
          ...approval,
          action: "ExitPlanMode",
          description: "Claude finished planning and asks to leave Plan.",
          levelChange: { kind: "exit-plan", plan: "1. Edit src/main.ts\n2. Run the tests" },
        },
      });

      expect(review).not.toHaveBeenCalled();
      expect(turn.answerApproval).not.toHaveBeenCalled();
      expect(turn.record).toHaveBeenCalledWith(
        expect.objectContaining({
          detail: expect.objectContaining({
            kind: "approval",
            levelChange: { to: "auto", plan: "1. Edit src/main.ts\n2. Run the tests" },
          }),
        }),
      );
      // A level change is answered with Approve or Deny alone.
      expect(JSON.stringify(turn.record.mock.lastCall)).not.toContain("answers");
    });

    it("judges a call in the Project's extra folders as it judges one in the root", async () => {
      const review = vi.fn(async () => decision("allow"));
      await runTurn({ tool: "Bash", input: "{}", review, extraFolders: ["/shared"] });
      expect(review).toHaveBeenCalledWith(
        expect.objectContaining({ boundRoot: "/work", extraRoots: ["/shared"] }),
      );
    });

    it("asks the person when Shield does not review the thread", async () => {
      const turn = await runTurn({
        tool: "Bash",
        input: "{}",
        review: async () => undefined,
      });
      expect(turn.answerApproval).not.toHaveBeenCalled();
      expect(turn.record).toHaveBeenCalledOnce();
      expect(turn.reviewed).not.toHaveBeenCalled();
    });

    it("asks the person when Shield fails or no Shield is wired", async () => {
      const failed = await runTurn({
        tool: "Bash",
        input: "{}",
        review: async () => {
          throw new Error("model unreachable");
        },
      });
      expect(failed.record).toHaveBeenCalledOnce();
      const unwired = await runTurn({ tool: "Bash", input: "{}", review: undefined });
      expect(unwired.record).toHaveBeenCalledOnce();
    });

    it("asks the person when the runtime cannot take Shield's answer", async () => {
      const turn = await runTurn({
        tool: "Bash",
        input: "{}",
        review: async () => decision("allow"),
        answerFails: true,
      });
      expect(turn.record).toHaveBeenCalledOnce();
      expect(turn.received).toEqual([approval]);
    });
  });

  describe("provider-proposed structured thread plans", () => {
    function createWorkPlanHarness() {
      const planRows = new Map<string, ThreadPlanAggregate>();
      const planStore: PlanStore = {
        read: (id) => planRows.get(id) ?? { plan: null, history: [] },
        write: (id, aggregate) => {
          planRows.set(id, aggregate);
        },
      };
      let tick = 0;
      const planService = new PlanService({
        store: planStore,
        clock: () => `2026-12-11T13:00:${String(tick++).padStart(2, "0")}.000Z`,
      });
      const projection = new WorkRequestProjection();
      const frames: Array<import("@octant/contracts").WorkRequestFrame> = [];
      const eventStore: WorkRequestEventStorePort = {
        append: ({ frame }) => {
          frames.push(frame);
          return frame;
        },
        replayAll: () => ({ status: "ok", frames }),
      };
      let currentAccess: import("@octant/contracts").FolderThreadAccess = "plan";
      const endTurn = vi.fn();
      const change = vi.fn(
        (input: {
          readonly threadId: import("@octant/contracts").ThreadId;
          readonly kind: "enter-plan" | "exit-plan";
        }) => {
          currentAccess = input.kind === "enter-plan" ? "plan" : "auto-accept-edits";
          return { status: "changed" as const };
        },
      );
      const runtimeHolder: { runtime?: WorkRequestRuntime } = {};
      const service = new WorkRequestService({
        projects: {
          projectType: () => "work",
          isActiveFolderProject: () => true,
          workCanonicalRoot: () => "/work",
          threadProjectId: () => projectId,
          threadProviderInstanceId: () => providerInstanceId,
          threadApprovalPosture: () => currentAccess,
        },
        projection,
        eventStore,
        providerSessions: {
          answerApproval: (input) => {
            if (runtimeHolder.runtime === undefined) throw new Error("runtime not ready");
            return runtimeHolder.runtime.answerApproval(input);
          },
          answerUserInput: (input) => {
            if (runtimeHolder.runtime === undefined) throw new Error("runtime not ready");
            return runtimeHolder.runtime.answerUserInput(input);
          },
          cancel: (input) => {
            if (runtimeHolder.runtime === undefined) throw new Error("runtime not ready");
            return runtimeHolder.runtime.cancel(input);
          },
        },
        levelChanges: {
          change,
          endTurn,
          verifyPlanApproval: (requestId) =>
            runtimeHolder.runtime?.verifyPlanApproval(requestId) ?? { status: "ok" },
          approvePlan: (requestId) =>
            runtimeHolder.runtime?.approvePlan(requestId) ??
            Promise.resolve({ status: "not-applicable" as const }),
        },
        actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        clock: () => `2026-12-11T13:00:${String(tick++).padStart(2, "0")}.000Z`,
      });
      let seq = 0;
      const runtime = new WorkRequestRuntime({
        requests: service,
        uuid: () => `60000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
        readThread: () => ({ access: currentAccess, planReturnAccess: "auto-accept-edits" }),
        planService,
      });
      runtimeHolder.runtime = runtime;
      const answerApproval = vi.fn(() => Effect.void);
      const detach = runtime.register({
        connection: {
          subscribe: Effect.succeed(Stream.empty),
          answerApproval,
          answerUserInput: () => Effect.void,
          interrupt: () => Effect.void,
        },
        projectId,
        threadId,
        providerInstanceId,
        sessionId,
      });
      return {
        planService,
        projection,
        service,
        runtime,
        answerApproval,
        change,
        endTurn,
        getAccess: () => currentAccess,
        detach,
      };
    }

    it("handles octant_propose_plan feedback while staying in Plan, then approves the revised ThreadPlan and leaves Plan", async () => {
      const h = createWorkPlanHarness();
      try {
        let seq = 0;
        const tools = createPlanProposalTools({
          threadId: String(threadId),
          readPosture: () => (h.getAccess() === "plan" ? "plan" : "auto-accept-edits"),
          planService: h.planService,
          askPlanApproval: (request, signal) =>
            h.runtime.askToolPlanApproval({
              projectId,
              threadId,
              providerInstanceId,
              title: request.title,
              formattedPlan: request.formattedPlan,
              planRef: request.planRef,
              ...(signal === undefined ? {} : { signal }),
            }),
          uuid: () => `70000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
        });

        const firstCall = tools.execute({
          name: PROPOSE_PLAN_TOOL_NAME,
          inputJson: JSON.stringify({
            title: "Audit docs",
            steps: [{ title: "Review release notes" }],
          }),
        });
        await vi.waitFor(() => expect(h.projection.listPending(projectId)).toHaveLength(1));
        const firstRequest = h.projection.listPending(projectId)[0];
        if (firstRequest === undefined) throw new Error("expected pending plan request");
        expect(firstRequest.detail).toMatchObject({
          kind: "approval",
          levelChange: { to: "auto-accept-edits" },
          answers: { reason: true },
        });
        expect(h.planService.read(String(threadId)).plan?.status).toBe("proposed");

        const declined = await h.service.resolve({
          kind: "resolve-work-request",
          requestId: firstRequest.requestId,
          expectedVersion: firstRequest.version,
          resolution: { kind: "approval", approved: false },
          declineReason: "Include broken link checks too.",
        });
        expect(declined).toMatchObject({ status: "ok", declineReason: "delivered" });
        expect(await firstCall).toMatchObject({
          result: {
            status: "changes-requested",
            feedback: "Include broken link checks too.",
          },
        });
        expect(h.getAccess()).toBe("plan");
        expect(h.change).not.toHaveBeenCalled();
        expect(h.planService.read(String(threadId)).plan?.status).toBe("proposed");

        const secondCall = tools.execute({
          name: PROPOSE_PLAN_TOOL_NAME,
          inputJson: JSON.stringify({
            title: "Audit docs (revised)",
            steps: [{ title: "Review release notes" }, { title: "Check links" }],
          }),
        });
        await vi.waitFor(() => expect(h.projection.listPending(projectId)).toHaveLength(1));
        const secondRequest = h.projection.listPending(projectId)[0];
        if (secondRequest === undefined) throw new Error("expected revised pending plan request");
        const approved = await h.service.resolve({
          kind: "resolve-work-request",
          requestId: secondRequest.requestId,
          expectedVersion: secondRequest.version,
          resolution: { kind: "approval", approved: true },
        });
        expect(approved).toMatchObject({ status: "ok" });
        expect(await secondCall).toMatchObject({
          result: { status: "approved", nextLevel: "auto-accept-edits" },
        });
        expect(h.getAccess()).toBe("auto-accept-edits");
        expect(h.endTurn).toHaveBeenCalledWith(threadId);
        expect(h.planService.read(String(threadId)).plan?.status).toBe("approved");
      } finally {
        h.detach();
      }
    });

    it("refuses approving a Work plan request when its ThreadPlan was revised before approval", async () => {
      const h = createWorkPlanHarness();
      try {
        await Effect.runPromise(
          h.runtime.observe(
            { projectId, threadId, providerInstanceId, sessionId },
            {
              kind: "approval-request",
              instanceId: providerInstanceId,
              sessionId,
              correlationId: decodeCorrelationId("50000000-0000-4000-8000-000000000009"),
              sequence: 1,
              occurredAt: decodeTimestamp("2026-12-11T13:00:00.000Z"),
              requestId: "structured-plan-1",
              action: "PlanProposal",
              description: "Review structured plan.",
              levelChange: {
                kind: "exit-plan",
                structuredPlan: {
                  title: "Original structured plan",
                  steps: [{ title: "Step A" }],
                },
              },
            },
          ),
        );
        const pending = h.projection.listPending(projectId)[0];
        if (pending === undefined) throw new Error("expected pending structured plan request");
        expect(pending.detail).toMatchObject({
          kind: "approval",
          levelChange: { to: "auto-accept-edits" },
          answers: { reason: true },
        });
        const originalPlan = h.planService.read(String(threadId)).plan;
        if (originalPlan === null) throw new Error("expected proposed plan");
        expect(originalPlan.status).toBe("proposed");

        // Revise the ThreadPlan out from under the pending card.
        await h.planService.execute({
          kind: "revise-thread-plan",
          threadId: String(threadId),
          expectedVersion: originalPlan.version,
          planId: originalPlan.id,
          revisionId: "80000000-0000-4000-8000-000000000001",
          title: "Changed plan text",
          steps: [{ stepId: "80000000-0000-4000-8000-000000000002", title: "Unreviewed step" }],
        });

        const refused = await h.service.resolve({
          kind: "resolve-work-request",
          requestId: pending.requestId,
          expectedVersion: pending.version,
          resolution: { kind: "approval", approved: true },
        });
        expect(refused).toMatchObject({ status: "failure", failure: { code: "conflict" } });
        expect(h.getAccess()).toBe("plan");
        expect(h.change).not.toHaveBeenCalled();
        expect(h.planService.read(String(threadId)).plan?.status).toBe("proposed");
      } finally {
        h.detach();
      }
    });

    it("declines a Work structured exit-plan request instead of opening an untracked card when recording the ThreadPlan fails", async () => {
      const h = createWorkPlanHarness();
      try {
        const oversizedSteps = Array.from({ length: 40 }, (_, index) => ({
          title: `Step ${String(index + 1)}`,
          rationale: "z".repeat(2_000),
        }));
        await Effect.runPromise(
          h.runtime.observe(
            { projectId, threadId, providerInstanceId, sessionId },
            {
              kind: "approval-request",
              instanceId: providerInstanceId,
              sessionId,
              correlationId: decodeCorrelationId("50000000-0000-4000-8000-000000000010"),
              sequence: 2,
              occurredAt: decodeTimestamp("2026-12-11T13:05:00.000Z"),
              requestId: "structured-plan-too-large",
              action: "PlanProposal",
              description: "Review oversized structured plan.",
              levelChange: {
                kind: "exit-plan",
                structuredPlan: {
                  title: "Oversized structured plan",
                  steps: oversizedSteps,
                },
              },
            },
          ),
        );
        expect(h.projection.listPending(projectId)).toHaveLength(0);
        expect(h.planService.read(String(threadId)).plan).toBeNull();
        expect(h.answerApproval).toHaveBeenCalledWith(
          expect.objectContaining({
            sessionId,
            requestId: "structured-plan-too-large",
            approved: false,
            scope: "once",
            reason: expect.stringContaining("review limit"),
          }),
        );
      } finally {
        h.detach();
      }
    });
  });
});
