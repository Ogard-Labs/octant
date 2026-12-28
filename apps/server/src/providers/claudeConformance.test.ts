import {
  decodeProviderInstanceId,
  decodeProviderSessionId,
  decodeProviderToolDefinition,
  type ProviderFailure,
  type ProviderModelId,
} from "@octant/contracts";
import {
  runProviderConformance,
  runSessionCompactionConformance,
} from "@octant/provider-sdk/conformance";
import { runProviderThreadConformance } from "@octant/provider-sdk/thread-conformance";
import { Effect, PubSub, Stream } from "effect";
import { describe, expect, it, vi } from "vitest";

import type {
  ClaudeAgentSdkPort,
  ClaudeDecodedMessage,
  ClaudeOpenQueryInput,
  ClaudeQueryPort,
  ClaudeSessionMetadata,
} from "./claudeAgentSdkPort";
import {
  makeClaudeDriver,
  type ClaudeResumeIdentity,
  type ClaudeResumeIdentityPort,
} from "./claudeDriver";
import {
  recordProviderThreadConformanceEvidence,
  recordProviderConformanceEvidence,
} from "./folderlessProviderMatrixEvidence.test-support";
import type { ClaudeEnvironmentScope } from "./claudeEnvironment";
import type { ClaudeProcessPort } from "./claudeProcess";
import {
  createProviderRuntimeLifecyclePort,
  ProviderRuntimeRegistry,
} from "./providerRuntimeRegistry";

const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000721");
const sessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000722");
const staleSessionId = decodeProviderSessionId("80000000-0000-4000-8000-000000000723");
const modelId = "claude-sonnet" as ProviderModelId;
const projectRoot = "/tmp/octant-claude-conformance";
const occurredAt = "2026-07-17T00:00:00.000Z";

// A runtime that claims server placement must start through the placement it
// is given; the stand-in SDK port counts each query opened with one.
let placedQueries = 0;
const conformancePlacement = {
  placement: {
    serverName: "devbox",
    start: () => ({ status: "unreachable" as const, message: "Not reached in this check." }),
    run: async () => ({ status: "unreachable" as const, message: "Not reached in this check." }),
  },
  used: () => placedQueries > 0,
};

function conformanceDriver(
  makeQuery: (input: ClaudeOpenQueryInput, sdkSessionId: string) => ConformanceQuery = (
    input,
    sdkSessionId,
  ) => new ConformanceQuery(input, sdkSessionId),
) {
  const opened: ConformanceQuery[] = [];
  const histories = new Map<string, ClaudeSessionMetadata>();
  let runtimeNumber = 0;
  const sdk: ClaudeAgentSdkPort = {
    openQuery: (input) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          if (input.serverPlacement !== undefined) placedQueries += 1;
          const query = makeQuery(
            input,
            input.resumeSessionId ?? `sdk-conformance-${++runtimeNumber}`,
          );
          opened.push(query);
          histories.set(query.sdkSessionId, {
            sessionId: query.sdkSessionId,
            projectRoot: input.projectRoot,
            lastModified: 1,
          });
          return query;
        }),
        (query) => query.close(),
      ),
    findSession: ({ sessionId: sdkSessionId, projectRoot: root }) =>
      Effect.succeed(
        histories.get(sdkSessionId)?.projectRoot === root ? histories.get(sdkSessionId) : undefined,
      ),
  };
  const identities = new Map<string, ClaudeResumeIdentity>();
  const resumeIdentityPort: ClaudeResumeIdentityPort = {
    lookup: async ({ sdkSessionId }, signal) => {
      if (signal.aborted) throw new Error("cancelled");
      return identities.get(sdkSessionId);
    },
    put: async (identity, signal) => {
      if (signal.aborted) throw new Error("cancelled");
      identities.set(identity.sdkSessionId, identity);
    },
    remove: async ({ sdkSessionId }, signal) => {
      if (signal.aborted) throw new Error("cancelled");
      identities.delete(sdkSessionId);
    },
  };
  const registry = new ProviderRuntimeRegistry();
  const driver = makeClaudeDriver({
    instanceId,
    binaryPath: "/opt/homebrew/bin/claude",
    authentication: "subscription",
    process: {
      probeVersion: () => Effect.succeed("2.1.211"),
      probeSubscription: () => Effect.succeed("authenticated" as const),
      forget: vi.fn(),
      spawn: vi.fn() as ClaudeProcessPort["spawn"],
    },
    sdk,
    runtimeRegistry: registry,
    runtimeLifecycle: createProviderRuntimeLifecyclePort(registry),
    resumeIdentityPort,
    permissionPersistence: () => "current-session",
    makeEnvironmentScope: () =>
      Effect.acquireRelease(
        Effect.succeed({
          environment: { PATH: "/usr/bin", CLAUDE_CONFIG_DIR: "/provider-native" },
        } satisfies ClaudeEnvironmentScope),
        () => Effect.void,
      ),
    isProjectConfinedPath: (root, path) => path.startsWith(`${root}/`),
    clock: () => occurredAt,
    correlationId: () => "80000000-0000-4000-8000-000000000724",
    requestId: (() => {
      let id = 0;
      return () => `request-${++id}`;
    })(),
    taskId: () => "task-1",
    toolCallId: () => "tool-1",
    startupTimeoutMs: 500,
    interruptTimeoutMs: 500,
  });
  return { driver, opened };
}

describe("Claude provider conformance", () => {
  it("holds Claude to its session-compaction claim", async () => {
    const hold = Promise.withResolvers<void>();
    const { driver, opened } = conformanceDriver(
      (input, sdkSessionId) => new CompletingQuery(input, sdkSessionId, hold.promise),
    );
    await expect(
      runSessionCompactionConformance({
        driver,
        probeInput: { instanceId },
        acquireInput: { instanceId, projectRoot, mode: "code" },
        sessionStart: { sessionId, modelId, executionPolicy: "approval-gated" },
        turns: [
          { sessionId, prompt: "remember the plan", attachments: [], tools: [] },
          { sessionId, prompt: "carry on", attachments: [], tools: [] },
        ],
        resume: (handle) => ({
          sessionId: handle.sessionId,
          resumeCursor: handle.resumeCursor ?? { driverKind: "claude", value: "missing" },
          executionPolicy: "approval-gated",
        }),
        compactionId: "80000000-0000-4000-8000-000000000725",
        releaseCompaction: () => hold.resolve(),
        isReleased: () => opened.length > 0 && opened.every((query) => query.closed),
      }),
    ).resolves.toEqual({
      claim: "supported",
      compacted: true,
      turnRefusedWhileCompacting: true,
      released: true,
    });
  });

  it("passes the real driver lifecycle, capabilities, resume, failure, and cleanup harness", async () => {
    const { driver, opened } = conformanceDriver();

    const evidence = await runProviderConformance({
      driver,
      probeInput: { instanceId },
      acquireInput: { instanceId, projectRoot },
      sessionStart: { sessionId, modelId, executionPolicy: "approval-gated" },
      turn: { sessionId, prompt: "conformance turn", attachments: [], tools: [] },
      resume: {
        sessionId,
        resumeCursor: { driverKind: "claude", value: "sdk-conformance-2" },
        executionPolicy: "approval-gated",
      },
      staleResume: {
        sessionId: staleSessionId,
        resumeCursor: { driverKind: "claude", value: "stale" },
        executionPolicy: "approval-gated",
      },
      unknownApproval: { sessionId, requestId: "unknown", approved: false },
      unknownUserInput: { sessionId, requestId: "unknown", answer: "none" },
      expectedEventKinds: [
        "text-delta",
        "reasoning-delta",
        "tool-start",
        "tool-call-content",
        "usage",
        "tool-progress",
        "file-change",
        "diff",
        "tool-success",
        "task-progress",
        "approval-request",
        "user-input-request",
        "usage",
        "interrupted",
      ],
      expectedFailureCategories: {
        staleResume: "stale-resume",
        unknownApproval: "protocol",
        unknownUserInput: "protocol",
      },
      isReleased: () => opened.length > 0 && opened.every((query) => query.closed),
      serverPlacement: conformancePlacement,
    });
    // The lifecycle runtime above leaves its turn waiting on an approval and a
    // question, so it never finishes. Claude takes images, so the chat turn is
    // sent rather than refused, and the harness then waits for its terminal
    // event and, as Claude takes app tools, for a call to the offered tool:
    // the chat runtime calls it and replies, as a real session does.
    const chat = conformanceDriver(
      (input, sdkSessionId) => new FolderlessReplyQuery(input, sdkSessionId),
    );
    const chatEvidence = await runProviderThreadConformance({
      driver: chat.driver,
      probeInput: { instanceId },
      acquireInput: { instanceId, projectRoot },
      sessionStart: { sessionId, modelId, executionPolicy: "approval-gated" },
      turn: {
        sessionId,
        prompt: "hello",
        attachments: [
          {
            attachmentId: "attachment-1",
            displayName: "diagram.png",
            mediaType: "image/png",
            bytes: new Uint8Array([1, 2, 3]),
          },
        ],
        tools: [
          decodeProviderToolDefinition({
            name: "search_notes",
            inputSchema: { type: "object", properties: {} },
          }),
        ],
      },
      isReleased: () => chat.opened.length > 0 && chat.opened.every((query) => query.closed),
    });
    recordProviderConformanceEvidence("claude", evidence);
    recordProviderThreadConformanceEvidence("claude", chatEvidence);

    expect(evidence).toEqual({
      probed: true,
      capabilityHonest: true,
      usageCapabilityHonest: true,
      researchCapabilityHonest: true,
      citationsCapabilityHonest: true,
      streamedInOrder: true,
      interrupted: true,
      resumed: true,
      staleResumeRejected: true,
      unknownApprovalRejected: true,
      unknownUserInputRejected: true,
      failureClassified: true,
      released: true,
    });
    expect(chatEvidence).toMatchObject({
      nativeAttachmentHonest: true,
      appManagedToolRoundTrip: true,
      released: true,
    });
    expect(chat.opened.flatMap((query) => query.sent)).toEqual([
      expect.objectContaining({
        text: "hello",
        images: [{ mediaType: "image/png", data: Buffer.from([1, 2, 3]).toString("base64") }],
      }),
    ]);
  });
});

class ConformanceQuery implements ClaudeQueryPort {
  readonly #pubsub = Effect.runSync(PubSub.unbounded<ClaudeDecodedMessage>());
  readonly messages: Stream.Stream<ClaudeDecodedMessage, ProviderFailure>;
  readonly sessionId: Effect.Effect<string, ProviderFailure>;
  readonly initialization = {
    models: [
      {
        id: modelId,
        displayName: "Claude Sonnet",
        description: "Conformance model",
        supportsEffort: true,
        supportedEffortLevels: ["low", "high"] as const,
      },
    ],
    account: { ready: true as const, apiProvider: "firstParty" as const },
    compactAnnounced: true,
  };
  readonly supportedModels = () => Effect.succeed(this.initialization.models);
  readonly forceKill = () => Effect.void;
  /** Released before `/compact` is answered; a subclass holds it open. */
  protected compactionHold: Promise<void> = Promise.resolve();
  /** `/compact` as the runtime answers it: the cut and its status. */
  readonly requestCompaction: ClaudeQueryPort["requestCompaction"] = () =>
    Effect.sync(() => {
      void this.answerCompaction();
    });

  private async answerCompaction(): Promise<void> {
    await this.compactionHold;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await this.emit({ kind: "status", sessionId: this.sdkSessionId, status: "compacting" });
    await this.emit({
      kind: "compaction",
      sessionId: this.sdkSessionId,
      trigger: "manual",
      preTokens: 48_000,
      postTokens: 6_000,
    });
    await this.emit({
      kind: "status",
      sessionId: this.sdkSessionId,
      status: null,
      compactResult: "success",
    });
  }
  readonly accountInfo = () => Effect.succeed(this.initialization.account);
  readonly readPlanUsage = () => Effect.succeed(undefined);
  readonly setPermissionMode = () => Effect.void;
  readonly close = () =>
    Effect.sync(() => {
      this.closed = true;
    });
  closed = false;

  constructor(
    readonly input: ClaudeOpenQueryInput,
    readonly sdkSessionId: string,
  ) {
    this.sessionId = Effect.succeed(sdkSessionId);
    this.messages = Stream.concat(
      Stream.succeed(initialized(input, sdkSessionId)),
      Stream.fromPubSub(this.#pubsub),
    );
  }

  /** Every message the driver sent, as the runtime received it. */
  readonly sent: Array<Parameters<ClaudeQueryPort["send"]>[0]> = [];

  readonly send: ClaudeQueryPort["send"] = (message) => {
    this.sent.push(message);
    return Effect.tryPromise({
      try: async () => {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        await this.emit({
          kind: "stream-event",
          sessionId: this.sdkSessionId,
          event: { kind: "text-delta", index: 0, text: "hello" },
        });
        await this.emit({
          kind: "stream-event",
          sessionId: this.sdkSessionId,
          event: { kind: "reasoning-delta", index: 1, text: "reason" },
        });
        await this.emit({
          kind: "assistant",
          sessionId: this.sdkSessionId,
          messageId: "message-1",
          content: [
            {
              kind: "tool-use",
              toolUseId: "edit-1",
              toolName: "Edit",
              input: {
                file_path: `${projectRoot}/src/app.ts`,
                old_string: "private-old",
                new_string: "private-new",
              },
            },
          ],
          usage: usage(),
        });
        await this.emit({
          kind: "tool-progress",
          sessionId: this.sdkSessionId,
          toolUseId: "edit-1",
          toolName: "Edit",
          elapsedSeconds: 1,
        });
        await this.emit({
          kind: "tool-results",
          sessionId: this.sdkSessionId,
          results: [{ toolUseId: "edit-1", isError: false }],
        });
        await this.emit({
          kind: "task",
          sessionId: this.sdkSessionId,
          subtype: "task_started",
          taskId: "provider-task-1",
          description: "Conformance task",
        });
        await Promise.resolve();
        await this.requestApproval();
        await this.requestQuestion();
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      },
      catch: () => ({ category: "provider-failed" as const, message: "Claude fixture failed." }),
    });
  };

  readonly stopTask = () => Effect.succeed("unsupported" as const);
  readonly backgroundTask = () => Effect.succeed("unsupported" as const);

  readonly interrupt = () =>
    Effect.promise(async () => {
      await this.emit({
        kind: "result",
        sessionId: this.sdkSessionId,
        outcome: "error",
        subtype: "error_during_execution",
        stopReason: null,
        terminalReason: "aborted_streaming",
        usage: usage(),
        permissionDenials: [],
      });
    });

  private async requestApproval(): Promise<void> {
    const input = { command: "pwd", cwd: projectRoot };
    const signal = new AbortController().signal;
    const request = {
      sessionId: this.sdkSessionId,
      projectRoot,
      toolName: "Bash",
      input,
      toolUseId: "approval-1",
      signal,
    } as const;
    // Claude Code consults the permission callback for a hook "ask", and for
    // a hook that answers nothing when no rule of the person's allows the
    // call; a hook "allow" runs the tool without it.
    const gate = await this.input.preToolUse(request);
    if (gate.behavior === "ask" || gate.behavior === "own-rules") {
      void this.input.canUseTool({
        toolName: request.toolName,
        input,
        toolUseId: request.toolUseId,
        signal,
      });
    }
  }

  private async requestQuestion(): Promise<void> {
    const input = {
      questions: [
        {
          question: "Continue?",
          options: [{ label: "Yes" }, { label: "No" }],
          multiSelect: false,
        },
      ],
    };
    const signal = new AbortController().signal;
    const request = {
      sessionId: this.sdkSessionId,
      projectRoot,
      toolName: "AskUserQuestion",
      input,
      toolUseId: "question-1",
      signal,
    } as const;
    // Claude Code consults the permission callback only for a hook "ask";
    // a hook "allow" runs the tool without it.
    const gate = await this.input.preToolUse(request);
    if (gate.behavior === "ask") {
      void this.input.canUseTool({
        toolName: request.toolName,
        input,
        toolUseId: request.toolUseId,
        signal,
      });
    }
  }

  protected emit(message: ClaudeDecodedMessage): Promise<boolean> {
    return Effect.runPromise(PubSub.publish(this.#pubsub, message));
  }
}

function initialized(input: ClaudeOpenQueryInput, sdkSessionId: string): ClaudeDecodedMessage {
  return {
    kind: "initialized",
    sessionId: sdkSessionId,
    projectRoot: input.projectRoot,
    model: input.model,
    requestedModel: input.model,
    permissionMode:
      input.executionPolicy === "full-access"
        ? "bypassPermissions"
        : input.executionPolicy === "plan"
          ? "plan"
          : "default",
    tools: [...input.tools],
    capabilities: ["interrupt_receipt_v1"],
    runtimeVersion: "2.1.211",
  };
}

function usage() {
  return {
    inputTokens: 2,
    outputTokens: 3,
    cacheCreationInputTokens: 0,
    cacheReadInputTokens: 0,
  };
}

/**
 * A runtime whose turns finish with a reply, so there is a session to compact,
 * and whose compaction is held open until the harness releases it.
 */
class CompletingQuery extends ConformanceQuery {
  constructor(input: ClaudeOpenQueryInput, sdkSessionId: string, hold: Promise<void>) {
    super(input, sdkSessionId);
    this.compactionHold = hold;
  }

  override readonly send: ClaudeQueryPort["send"] = (message) => {
    this.sent.push(message);
    return Effect.promise(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      await this.emit({
        kind: "stream-event",
        sessionId: this.sdkSessionId,
        event: { kind: "text-delta", index: 0, text: "noted" },
      });
      await this.emit({
        kind: "result",
        sessionId: this.sdkSessionId,
        outcome: "success",
        subtype: "success",
        stopReason: "end_turn",
        usage: usage(),
        permissionDenials: [],
      });
    });
  };
}

/**
 * A runtime that answers a chat message as Claude Code does when the turn
 * offers an app tool: it calls the tool, waits for Octant's answer, then
 * replies and finishes the turn. The call runs after `send` returns, as the
 * SDK's does, so the host can answer it.
 */
class FolderlessReplyQuery extends ConformanceQuery {
  override readonly send: ClaudeQueryPort["send"] = (message) => {
    this.sent.push(message);
    void this.reply(message);
    return Effect.void;
  };

  private async reply(message: Parameters<ClaudeQueryPort["send"]>[0]): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const tool = message.appManagedTools?.[0];
    if (tool !== undefined && message.onAppToolCall !== undefined) {
      await message.onAppToolCall(tool.name, "{}", new AbortController().signal);
    }
    await this.emit({
      kind: "stream-event",
      sessionId: this.sdkSessionId,
      event: { kind: "text-delta", index: 0, text: "a diagram" },
    });
    await this.emit({
      kind: "result",
      sessionId: this.sdkSessionId,
      outcome: "success",
      subtype: "success",
      stopReason: "end_turn",
      usage: usage(),
      permissionDenials: [],
    });
  }
}
