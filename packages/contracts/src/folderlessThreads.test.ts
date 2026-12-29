import { THREAD_COMMAND } from "./threadProtocol";
import { describe, expect, expectTypeOf, it } from "vitest";
import { Schema } from "effect";
import type { ProviderSessionId } from "./providers";
import { decodeThreadId } from "./threadId";
import {
  FOLDERLESS_EVENT_NAMES,
  FOLDERLESS_ATTACHMENT_MEDIA_TYPES,
  MAX_FOLDERLESS_TURN_ATTACHMENTS,
  decodeFolderlessAttachmentMediaType,
  decodeFolderlessAttempt,
  decodeFolderlessAttemptOutcome,
  decodeFolderlessThreadCommand,
  decodeFolderlessRouteCommand,
  decodeFolderlessThreadCommandResult,
  decodeFolderlessContentBody,
  decodeFolderlessContentReference,
  decodeFolderlessThreadEventFrame,
  decodeFolderlessThreadFailure,
  decodeFolderlessThreadPublicEvent,
  decodeFolderlessResearchRouting,
  decodeFolderlessArchivedThreads,
  decodeFolderlessThreadBootstrap,
  decodeFolderlessThreadNavigation,
  FolderlessSettings,
  decodeFolderlessSettings,
  decodeThreadWithoutFolder,
  decodeFolderlessThreadView,
  decodeFolderlessThreadWindow,
  decodeFolderlessThreadWindowRequest,
  MAX_FOLDERLESS_THREAD_WINDOW_TURNS,
  decodeFolderlessTranscriptSearch,
  decodeFolderlessTurn,
  decodeFolderlessTurnRouteDecision,
  MAX_FOLDERLESS_TRANSCRIPT_SEARCH_HITS,
  MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH,
  MAX_FOLDERLESS_TRANSCRIPT_SEARCH_SNIPPET_LENGTH,
  decodeToolsOffThreadCreation,
  decodeToolsOffMessage,
} from "./folderlessThreads";
import { MAX_THREAD_MENTIONS_PER_TURN } from "./threadMention";

const now = "2026-07-19T12:00:00.000Z";

const ids = {
  thread: "00000000-0000-4000-8000-000000000001",
  turn: "00000000-0000-4000-8000-000000000002",
  attempt: "00000000-0000-4000-8000-000000000003",
  content: "00000000-0000-4000-8000-000000000004",
  attachment: "00000000-0000-4000-8000-000000000005",
  citation: "00000000-0000-4000-8000-000000000006",
  workItem: "00000000-0000-4000-8000-000000000007",
  provider: "10000000-0000-4000-8000-000000000001",
  project: "20000000-0000-4000-8000-000000000001",
  manifest: "80000000-0000-4000-8000-000000000001",
} as const;

const contentRef = {
  contentId: ids.content,
  digest: "a".repeat(64),
  byteLength: 12,
} as const;

const extensionSelection = {
  kind: "plugin",
  extensionId: "30000000-0000-4000-8000-000000000001",
  packageId: "31000000-0000-4000-8000-000000000001",
  componentId: "instructions",
  packageVersion: "1.2.3",
  packageDigest: `sha256:${"a".repeat(64)}`,
  catalogEpoch: `sha256:${"c".repeat(64)}`,
  origin: { kind: "turn", reference: ids.turn },
} as const;

const threadFixture = {
  id: ids.thread,
  title: "Provider-neutral Chat",
  lifecycle: "active",
  providerInstanceId: ids.provider,
  modelId: "model-a",
  researchEnabled: false,
  researchRouting: "automatic",
  personalityInstructions: "Be calm, direct, and useful.",
  version: 1,
  createdAt: now,
  updatedAt: now,
} as const;

const attemptFixture = {
  id: ids.attempt,
  turnId: ids.turn,
  threadId: ids.thread,
  providerInstanceId: ids.provider,
  providerSessionId: ids.provider,
  modelId: "model-a",
  contextManifestId: ids.manifest,
  outcome: "completed",
  responseRefs: [contentRef],
  citationIds: [ids.citation],
  createdAt: now,
  updatedAt: now,
} as const;

const turnFixture = {
  id: ids.turn,
  threadId: ids.thread,
  sequence: 1,
  userMessageRef: contentRef,
  attachmentIds: [ids.attachment],
  extensionSelections: [extensionSelection],
  attempts: [attemptFixture],
  createdAt: now,
} as const;

const settingsFixture = {
  defaultProviderInstanceId: ids.provider,
  defaultModelId: "model-a",
  defaultResearchEnabled: false,
  defaultResearchRouting: "automatic",
  defaultPersonalityInstructions: "Be calm, direct, and useful.",
  version: 1,
  updatedAt: now,
} as const;

describe("chat contracts", () => {
  it("decodes the exact FolderlessResearchRouting values and rejects unknown routing", () => {
    expect(decodeFolderlessResearchRouting("automatic")).toBe("automatic");
    expect(decodeFolderlessResearchRouting("searxng")).toBe("searxng");
    expect(decodeFolderlessResearchRouting("provider-native")).toBe("provider-native");
    expect(() => decodeFolderlessResearchRouting("default")).toThrow();
  });

  it("keeps searxng as the research route on the wire, so an older client decodes it unchanged", () => {
    expect(() => decodeFolderlessResearchRouting("octant")).toThrow();
    const stored = decodeFolderlessSettings({
      ...settingsFixture,
      defaultResearchRouting: "searxng",
    });
    expect(stored.defaultResearchRouting).toBe("searxng");
    expect(Schema.encodeSync(FolderlessSettings)(stored).defaultResearchRouting).toBe("searxng");
  });

  it("decodes the exact FolderlessAttemptOutcome values and rejects unknown outcomes", () => {
    const outcomes = [
      "queued",
      "streaming",
      "waiting",
      "interrupted",
      "failed",
      "cancelled",
      "completed",
    ] as const;
    for (const outcome of outcomes) {
      expect(decodeFolderlessAttemptOutcome(outcome)).toBe(outcome);
    }
    expect(() => decodeFolderlessAttemptOutcome("success")).toThrow();
  });

  it("decodes one immutable thread and rejects unknown fields", () => {
    const thread = decodeThreadWithoutFolder(threadFixture);
    expect(thread.researchRouting).toBe("automatic");
    expect(() => decodeThreadWithoutFolder({ ...thread, extra: true })).toThrow();
    expect(() => decodeThreadWithoutFolder({ ...thread, lifecycle: "unknown" })).toThrow();
  });

  it("keeps Tools off creation and text inputs separate from ordinary Chat commands", () => {
    const { providerInstanceId, modelId, title } = threadFixture;
    const creation = { providerInstanceId, modelId, title, toolsOff: true };
    expect(decodeToolsOffThreadCreation(creation)).toEqual(creation);
    for (const extra of [
      { toolsOff: undefined },
      { toolsOffEndpointDigest: "a".repeat(64) },
      { toolsOff: false },
      { projectId: ids.project },
      { issueContext: {} },
      { threadId: ids.thread },
      { kind: THREAD_COMMAND.text.create },
    ]) {
      expect(() => decodeToolsOffThreadCreation({ ...creation, ...extra })).toThrow();
    }
    const text = {
      threadId: ids.thread,
      expectedVersion: 1,
      submissionId: ids.turn,
      prompt: "Hello",
    };
    expect(decodeToolsOffMessage(text)).toEqual(text);
    const create = { kind: THREAD_COMMAND.text.createToolsOff, ...creation };
    for (const reviewedEndpointDigest of [null, "a".repeat(64)]) {
      const reviewed = { ...create, reviewedEndpointDigest };
      expect(decodeFolderlessRouteCommand(reviewed)).toEqual(reviewed);
    }
    expect(() =>
      decodeFolderlessRouteCommand({ ...create, reviewedEndpointDigest: "invalid" }),
    ).toThrow();
    const send = { kind: THREAD_COMMAND.text.sendToolsOffTurn, ...text };
    for (const command of [create, send]) {
      expect(decodeFolderlessRouteCommand(command)).toEqual(command);
      expect(() => decodeFolderlessThreadCommand(command)).toThrow();
      expect(() => decodeFolderlessRouteCommand({ ...command, hostRun: true })).toThrow();
    }
    expect(() => decodeFolderlessRouteCommand({ ...create, toolsOff: false })).toThrow();
    expect(() => decodeFolderlessRouteCommand({ ...create, projectId: ids.project })).toThrow();
    expect(() => decodeFolderlessRouteCommand({ ...send, attachmentIds: [] })).toThrow();
    expect(() => decodeFolderlessRouteCommand({ ...send, submissionId: undefined })).toThrow();
    expect(() =>
      decodeFolderlessRouteCommand({ ...create, kind: THREAD_COMMAND.text.create }),
    ).toThrow();
    expect(() =>
      decodeFolderlessRouteCommand({ ...text, kind: THREAD_COMMAND.text.sendTurn, toolsOff: true }),
    ).toThrow();
    for (const extra of [
      { toolsOff: false },
      { submissionId: undefined },
      { attachmentIds: [ids.attachment] },
      { extensionSelections: [extensionSelection] },
      { previewSelections: [] },
      { canvasSelections: [] },
      { threadMentionIds: [ids.thread] },
      { sideChatReturns: [] },
      { toolCatalogHandoff: true },
      { modelId },
    ]) {
      expect(() => decodeToolsOffMessage({ ...text, ...extra })).toThrow();
    }
    expect(() =>
      decodeFolderlessThreadCommand({ kind: THREAD_COMMAND.text.create, title, toolsOff: true }),
    ).toThrow();
    expect(() =>
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.sendTurn,
        ...text,
        toolsOff: false,
      }),
    ).toThrow();
    expect(() => decodeFolderlessThreadCommand(creation)).toThrow();
    expect(() => decodeFolderlessThreadCommand(text)).toThrow();
  });

  it("refuses a restricted thread snapshot that carries broader authority", () => {
    const restricted = { ...threadFixture, toolsOff: true, restartContinuationOff: true };
    expect(decodeThreadWithoutFolder(restricted)).toEqual(restricted);
    const toolsOffEndpointDigest = "a".repeat(64);
    expect(decodeThreadWithoutFolder({ ...restricted, toolsOffEndpointDigest })).toMatchObject({
      toolsOffEndpointDigest,
    });
    expect(() => decodeThreadWithoutFolder({ ...threadFixture, toolsOffEndpointDigest })).toThrow();
    expect(() =>
      decodeThreadWithoutFolder({ ...restricted, toolsOffEndpointDigest: "https://example.org" }),
    ).toThrow();
    expect(decodeThreadWithoutFolder(threadFixture)).not.toHaveProperty("toolsOff");
    for (const extra of [
      { toolsOff: false },
      { restartContinuationOff: undefined },
      { researchEnabled: true },
      { researchRouting: "provider-native" },
      { offeredExtensionIds: [extensionSelection.extensionId] },
      { projectId: ids.project },
      { modelOptionValues: { effort: "low" } },
    ]) {
      expect(() => decodeThreadWithoutFolder({ ...restricted, ...extra })).toThrow();
    }
  });

  it("decodes a normalized historical attachment handoff warning without provider payloads", () => {
    const thread = decodeThreadWithoutFolder({
      ...threadFixture,
      handoffWarning: {
        targetProviderInstanceId: ids.provider,
        targetModelId: "model-a",
        omittedAttachments: [
          {
            attachmentId: ids.attachment,
            displayName: "diagram.png",
            mediaType: "image/png",
            reason: "native-attachments-unsupported",
          },
        ],
        createdAt: now,
      },
    });

    expect(thread.handoffWarning?.omittedAttachments).toEqual([
      expect.objectContaining({ attachmentId: ids.attachment, displayName: "diagram.png" }),
    ]);
    expect(() =>
      decodeThreadWithoutFolder({
        ...thread,
        handoffWarning: { ...thread.handoffWarning, providerPayload: { legacy: true } },
      }),
    ).toThrow();
  });

  it("decodes FolderlessSettings and rejects unbounded or excess values", () => {
    expect(decodeFolderlessSettings(settingsFixture)).toEqual(settingsFixture);
    expect(
      decodeFolderlessSettings({
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        defaultPersonalityInstructions: "Be calm, direct, and useful.",
        version: 0,
        updatedAt: now,
      }),
    ).toMatchObject({ version: 0 });
    expect(() =>
      decodeFolderlessSettings({ ...settingsFixture, defaultModelId: undefined }),
    ).toThrow();
    expect(() =>
      decodeFolderlessSettings({ ...settingsFixture, defaultProviderInstanceId: undefined }),
    ).toThrow();
    expect(() =>
      decodeFolderlessSettings({ ...settingsFixture, defaultResearchRouting: "auto" }),
    ).toThrow();
    expect(() => decodeFolderlessSettings({ ...settingsFixture, secretToken: "token" })).toThrow();
  });

  it("exports the native attachment types and takes a file of any type", () => {
    expect(FOLDERLESS_ATTACHMENT_MEDIA_TYPES).toEqual([
      "text/plain",
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/gif",
      "application/pdf",
    ]);
    for (const mediaType of FOLDERLESS_ATTACHMENT_MEDIA_TYPES) {
      expect(decodeFolderlessAttachmentMediaType(mediaType)).toBe(mediaType);
    }
    // Chat takes a file of any type; only a malformed media type is refused.
    expect(
      decodeFolderlessAttachmentMediaType(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(() => decodeFolderlessAttachmentMediaType("not a type")).toThrow();
  });

  it("decodes bounded FolderlessContentReference values and rejects raw or unbounded bodies", () => {
    expect(decodeFolderlessContentReference(contentRef)).toEqual(contentRef);
    expect(() =>
      decodeFolderlessContentReference({
        contentId: ids.content,
        digest: "not-a-sha256-digest",
        byteLength: 12,
      }),
    ).toThrow();
    expect(() =>
      decodeFolderlessContentReference({
        contentId: ids.content,
        digest: "a".repeat(257),
        byteLength: 0,
      }),
    ).toThrow();
    expect(() =>
      decodeFolderlessContentReference({
        contentId: ids.content,
        digest: "a".repeat(64),
        byteLength: -1,
      }),
    ).toThrow();
    expect(() =>
      decodeFolderlessContentReference({
        contentId: ids.content,
        digest: "a".repeat(64),
        byteLength: 12,
        rawBody: "secret text",
      }),
    ).toThrow();
  });

  it("replays an older turn without the fresh-session field as continuing", () => {
    expect(decodeFolderlessTurn(turnFixture).freshContext).toBeUndefined();
    expect(decodeFolderlessTurn({ ...turnFixture, freshContext: true }).freshContext).toBe(true);
  });

  it("decodes FolderlessTurn and FolderlessAttempt without accepting raw response bodies", () => {
    expect(decodeFolderlessTurn(turnFixture)).toEqual(turnFixture);
    expect(() =>
      decodeFolderlessTurn({
        ...turnFixture,
        userMessage: "raw prompt",
      }),
    ).toThrow();

    const attempt = decodeFolderlessAttempt(attemptFixture);
    expect(attempt).toEqual(attemptFixture);
    expectTypeOf(attempt.providerSessionId).toEqualTypeOf<ProviderSessionId>();
    expect(() =>
      decodeFolderlessAttempt({
        ...attemptFixture,
        rawResponse: "raw assistant text",
      }),
    ).toThrow();
  });

  it("decodes FolderlessContentBody with bounded transcript text and rejects managed paths", () => {
    expect(
      decodeFolderlessContentBody({
        contentId: ids.content,
        role: "user",
        body: "Hello",
        digest: "a".repeat(64),
        byteLength: 5,
      }),
    ).toEqual({
      contentId: ids.content,
      role: "user",
      body: "Hello",
      digest: "a".repeat(64),
      byteLength: 5,
    });
    expect(
      decodeFolderlessContentBody({
        contentId: ids.content,
        role: "assistant",
        body: "Hello",
        digest: "a".repeat(64),
        byteLength: 5,
        parts: [
          { kind: "reasoning", text: "think" },
          { kind: "tool", name: "web_search", status: "done", summary: "ok" },
          { kind: "markdown", text: "Hello" },
        ],
      }).parts,
    ).toEqual([
      { kind: "reasoning", text: "think" },
      { kind: "tool", name: "web_search", status: "done", summary: "ok" },
      { kind: "markdown", text: "Hello" },
    ]);
    expect(() =>
      decodeFolderlessContentBody({
        contentId: ids.content,
        role: "user",
        body: "Hello",
        digest: "a".repeat(64),
        byteLength: 5,
        managedPath: "/tmp/secret",
      }),
    ).toThrow();
  });

  it("decodes FolderlessThreadBootstrap with settings and thread summaries", () => {
    expect(
      decodeFolderlessThreadBootstrap({
        settings: settingsFixture,
        threads: [threadFixture],
      }),
    ).toEqual({
      settings: settingsFixture,
      threads: [threadFixture],
    });
  });

  it("decodes a page of archived threads, with a cursor only while older ones remain", () => {
    const archived = { ...threadFixture, lifecycle: "archived" };
    expect(
      decodeFolderlessArchivedThreads({ threads: [archived], nextCursor: `${now}|${ids.thread}` }),
    ).toEqual({ threads: [archived], nextCursor: `${now}|${ids.thread}` });
    expect(decodeFolderlessArchivedThreads({ threads: [] })).toEqual({ threads: [] });
    expect(() =>
      decodeFolderlessArchivedThreads({ threads: Array.from({ length: 101 }, () => archived) }),
    ).toThrow();
    expect(() =>
      decodeFolderlessArchivedThreads({ threads: [], nextCursor: "c".repeat(301) }),
    ).toThrow();
    expect(() =>
      decodeFolderlessArchivedThreads({ threads: [{ ...archived, turns: [] }] }),
    ).toThrow();
  });

  it("decodes navigation rows without admitting transcript-shaped fields", () => {
    expect(
      decodeFolderlessThreadNavigation({
        threads: [
          {
            id: ids.thread,
            title: "Planning",
            providerInstanceId: ids.provider,
            updatedAt: now,
            lastSequence: 7,
            followUpOpen: true,
            executing: true,
          },
        ],
      }),
    ).toMatchObject({
      threads: [{ id: ids.thread, lastSequence: 7, followUpOpen: true, executing: true }],
    });
    // An older host that omits executing still decodes; the row is not working.
    expect(
      decodeFolderlessThreadNavigation({
        threads: [
          {
            id: ids.thread,
            title: "Planning",
            providerInstanceId: ids.provider,
            updatedAt: now,
            lastSequence: 7,
            followUpOpen: false,
          },
        ],
      }).threads[0]?.executing,
    ).toBe(false);
    expect(() =>
      decodeFolderlessThreadNavigation({
        threads: [
          {
            id: ids.thread,
            title: "Planning",
            providerInstanceId: ids.provider,
            updatedAt: now,
            lastSequence: 7,
            followUpOpen: true,
            turns: [],
          },
        ],
      }),
    ).toThrow();
  });

  it("decodes FolderlessThreadView with decoded transcript content, attachments, citations, work, and follow-up", () => {
    const view = {
      thread: threadFixture,
      turns: [turnFixture],
      lastSequence: 7,
      contents: [
        {
          contentId: ids.content,
          role: "user",
          body: "Hello",
          digest: "a".repeat(64),
          byteLength: 5,
        },
      ],
      attachments: [
        {
          id: ids.attachment,
          threadId: ids.thread,
          displayName: "diagram.png",
          mediaType: "image/png",
          byteLength: 128,
          digest: "b".repeat(64),
          status: "finalized",
          createdAt: now,
        },
      ],
      citations: [
        {
          citationId: ids.citation,
          threadId: ids.thread,
          turnId: ids.turn,
          attemptId: ids.attempt,
          sourceTitle: "Source",
          sourceUrl: "https://example.test/source",
          backend: "searxng",
          retrievedAt: now,
        },
      ],
      workItems: [
        {
          id: ids.workItem,
          threadId: ids.thread,
          title: "Follow up",
          status: "pending",
          position: 0,
          origin: "user",
          version: 1,
          createdAt: now,
          updatedAt: now,
        },
      ],
      workListVersion: 3,
      followUpVersion: 2,
      followUp: {
        threadId: ids.thread,
        state: "open",
        origin: "manual",
        reason: "Needs review",
        triggerSequence: 5,
        acknowledgedThroughSequence: 0,
        createdAt: now,
      },
    } as const;
    expect(decodeFolderlessThreadView(view)).toEqual(view);
    expect(() =>
      decodeFolderlessThreadView({
        ...view,
        turns: [{ ...turnFixture, attempts: [{ ...attemptFixture, outcome: "unknown" }] }],
      }),
    ).toThrow();
  });

  it("decodes a structurally valid retry for domain policy evaluation", () => {
    expect(() =>
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.retryTurn,
        threadId: ids.thread,
        turnId: ids.turn,
        attemptId: ids.attempt,
        expectedVersion: 4,
      }),
    ).not.toThrow();
  });

  it("decodes a structurally valid resume-chat-turn command", () => {
    const decoded = decodeFolderlessThreadCommand({
      kind: THREAD_COMMAND.text.resumeTurn,
      threadId: ids.thread,
      turnId: ids.turn,
      attemptId: ids.attempt,
      expectedVersion: 4,
    });
    expect(decoded.kind).toBe(THREAD_COMMAND.text.resumeTurn);
    expect(() =>
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.resumeTurn,
        threadId: ids.thread,
        turnId: ids.turn,
        attemptId: ids.attempt,
        expectedVersion: 4,
        prompt: "extra",
      }),
    ).toThrow();
  });

  it("decodes a structurally valid answer-chat-turn-question command", () => {
    const decoded = decodeFolderlessThreadCommand({
      kind: THREAD_COMMAND.text.answerTurnQuestion,
      threadId: ids.thread,
      turnId: ids.turn,
      attemptId: ids.attempt,
      requestId: "q-1",
      answer: "Approve",
      expectedVersion: 4,
    });
    expect(decoded.kind).toBe(THREAD_COMMAND.text.answerTurnQuestion);
    expect(() =>
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.answerTurnQuestion,
        threadId: ids.thread,
        turnId: ids.turn,
        attemptId: ids.attempt,
        requestId: "q-1",
        answer: "   ",
        expectedVersion: 4,
      }),
    ).toThrow();
  });

  it("decodes FolderlessAttempt with an optional provider resume cursor and rejects invalid cursors", () => {
    const withCursor = decodeFolderlessAttempt({
      ...attemptFixture,
      resumeCursor: { driverKind: "openai-compatible", value: "opaque-session-ref" },
    });
    expect(withCursor.resumeCursor).toEqual({
      driverKind: "openai-compatible",
      value: "opaque-session-ref",
    });
    expect(decodeFolderlessAttempt(attemptFixture).resumeCursor).toBeUndefined();
    expect(() =>
      decodeFolderlessAttempt({
        ...attemptFixture,
        resumeCursor: { driverKind: "openai-compatible", value: "" },
      }),
    ).toThrow();
  });

  describe("a FolderlessAttempt's handoff", () => {
    const omissions = {
      earlierMessages: 0,
      unfinishedReplies: 1,
      missingBodies: 0,
      oversizedBodies: 0,
      emptyBodies: 0,
      attachments: 0,
      truncatedMessages: 0,
      truncatedCharacters: 0,
      sourceTruncatedMessages: 0,
    };
    const switched = {
      reason: "provider-switch",
      previousProviderInstanceId: ids.provider,
      previousModelId: "model-a",
      messages: 4,
      omissions,
      externalContentIngested: true,
      nativeSessionTransferred: false,
      hiddenReasoningTransferred: false,
    } as const;
    const branched = {
      reason: "branch",
      messages: 2,
      omissions,
      externalContentIngested: false,
      nativeSessionTransferred: false,
      hiddenReasoningTransferred: false,
    } as const;

    it("decodes a provider switch and a branch, and leaves an ordinary attempt without one", () => {
      expect(decodeFolderlessAttempt({ ...attemptFixture, handoff: switched }).handoff).toEqual(
        switched,
      );
      expect(decodeFolderlessAttempt({ ...attemptFixture, handoff: branched }).handoff).toEqual(
        branched,
      );
      expect(decodeFolderlessAttempt(attemptFixture).handoff).toBeUndefined();
    });

    it("never records that a native session or hidden reasoning moved", () => {
      for (const handoff of [switched, branched]) {
        expect(() =>
          decodeFolderlessAttempt({
            ...attemptFixture,
            handoff: { ...handoff, nativeSessionTransferred: true },
          }),
        ).toThrow();
        expect(() =>
          decodeFolderlessAttempt({
            ...attemptFixture,
            handoff: { ...handoff, hiddenReasoningTransferred: true },
          }),
        ).toThrow();
      }
    });

    it("bounds the messages carried and refuses an uncounted omission or a stray field", () => {
      expect(() =>
        decodeFolderlessAttempt({ ...attemptFixture, handoff: { ...switched, messages: 0 } }),
      ).toThrow();
      expect(() =>
        decodeFolderlessAttempt({ ...attemptFixture, handoff: { ...switched, messages: 24 } }),
      ).toThrow();
      const { missingBodies: _missing, ...uncounted } = omissions;
      expect(() =>
        decodeFolderlessAttempt({
          ...attemptFixture,
          handoff: { ...switched, omissions: uncounted },
        }),
      ).toThrow();
      expect(() =>
        decodeFolderlessAttempt({
          ...attemptFixture,
          handoff: { ...switched, text: "the conversation" },
        }),
      ).toThrow();
    });
  });

  it("decodes a FolderlessAttempt failure as a bounded code, never free-form text", () => {
    const withFailure = decodeFolderlessAttempt({
      ...attemptFixture,
      outcome: "failed",
      failure: { code: "timed-out" },
    });
    expect(withFailure.failure).toEqual({ code: "timed-out" });

    const withDiagnostic = decodeFolderlessAttempt({
      ...attemptFixture,
      outcome: "failed",
      failure: {
        code: "unavailable",
        diagnostic: { stage: "launch", kind: "timed-out" },
      },
    });
    expect(withDiagnostic.failure).toEqual({
      code: "unavailable",
      diagnostic: { stage: "launch", kind: "timed-out" },
    });

    expect(decodeFolderlessAttempt(attemptFixture).failure).toBeUndefined();
    // A provider's free-form message is not a valid failure code.
    expect(() =>
      decodeFolderlessAttempt({
        ...attemptFixture,
        outcome: "failed",
        failure: { code: "The model said no because the quota hit 429" },
      }),
    ).toThrow();
    expect(() =>
      decodeFolderlessAttempt({
        ...attemptFixture,
        outcome: "failed",
        failure: {
          code: "timed-out",
          diagnostic: { stage: "launch", kind: "timed-out", stderr: "raw output" },
        },
      }),
    ).toThrow();
    expect(() =>
      decodeFolderlessAttempt({
        ...attemptFixture,
        outcome: "completed",
        failure: { code: "timed-out" },
      }),
    ).toThrow();
  });

  it("decodes FolderlessAttempt with a pending provider question and rejects an oversized one", () => {
    const withQuestion = decodeFolderlessAttempt({
      ...attemptFixture,
      pendingQuestion: {
        requestId: "q-1",
        prompt: "Which file?",
        options: [{ label: "A" }, { label: "B", description: "The second" }],
      },
    });
    expect(withQuestion.pendingQuestion).toEqual({
      requestId: "q-1",
      prompt: "Which file?",
      options: [{ label: "A" }, { label: "B", description: "The second" }],
    });
    expect(decodeFolderlessAttempt(attemptFixture).pendingQuestion).toBeUndefined();
    expect(() =>
      decodeFolderlessAttempt({
        ...attemptFixture,
        pendingQuestion: { requestId: "q-1", prompt: "", options: [] },
      }),
    ).toThrow();
    expect(() =>
      decodeFolderlessAttempt({
        ...attemptFixture,
        pendingQuestion: {
          requestId: "q-1",
          prompt: "Which file?",
          options: Array.from({ length: 21 }, (_, i) => ({ label: `o${String(i)}` })),
        },
      }),
    ).toThrow();
    // A place in a set only travels with the set's size.
    expect(() =>
      decodeFolderlessAttempt({
        ...attemptFixture,
        pendingQuestion: {
          requestId: "q-1",
          prompt: "Which file?",
          options: [],
          questionIndex: 1,
        },
      }),
    ).toThrow();
    const inSet = decodeFolderlessAttempt({
      ...attemptFixture,
      pendingQuestion: {
        requestId: "q-1",
        prompt: "Which file?",
        options: [],
        questionIndex: 1,
        questionCount: 2,
      },
    });
    expect(inSet.pendingQuestion?.questionIndex).toBe(1);
    expect(inSet.pendingQuestion?.questionCount).toBe(2);
  });

  it("decodes create-chat-thread with title and optional project only", () => {
    expect(
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.create,
        title: "New thread",
      }).kind,
    ).toBe(THREAD_COMMAND.text.create);
    expect(
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.create,
        title: "Host-compatible internal thread",
        hostId: "local",
      }).kind,
    ).toBe(THREAD_COMMAND.text.create);
    expect(() =>
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.create,
        title: "New thread",
        hostId: "local",
        providerInstanceId: ids.provider,
      }),
    ).toThrow();
    expect(
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.create,
        title: "From an issue",
        issueContext: { owner: "octant", name: "octant", number: 7 },
      }),
    ).toMatchObject({
      kind: THREAD_COMMAND.text.create,
      issueContext: { owner: "octant", name: "octant", number: 7 },
    });
    expect(
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.create,
        title: "From a Linear issue",
        linearIssueContext: { id: "11111111-1111-4111-8111-111111111111" },
      }),
    ).toMatchObject({
      kind: THREAD_COMMAND.text.create,
      linearIssueContext: { id: "11111111-1111-4111-8111-111111111111" },
    });
    expect(() =>
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.create,
        title: "From an issue",
        issueContext: { owner: "octant", name: "octant", number: 7, body: "assembled" },
      }),
    ).toThrow();
    expect(() =>
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.create,
        title: "From a Linear issue",
        linearIssueContext: {
          id: "11111111-1111-4111-8111-111111111111",
          title: "assembled",
        },
      }),
    ).toThrow();
  });

  it("reserves deleting and deleted lifecycle states for the purge workflow", () => {
    for (const lifecycle of ["active", "archived"] as const) {
      expect(
        decodeFolderlessThreadCommand({
          kind: THREAD_COMMAND.text.changeLifecycle,
          threadId: ids.thread,
          expectedVersion: 1,
          lifecycle,
        }).kind,
      ).toBe(THREAD_COMMAND.text.changeLifecycle);
    }
    for (const lifecycle of ["deleting", "deleted"] as const) {
      expect(() =>
        decodeFolderlessThreadCommand({
          kind: THREAD_COMMAND.text.changeLifecycle,
          threadId: ids.thread,
          expectedVersion: 1,
          lifecycle,
        }),
      ).toThrow();
    }
  });

  it("decodes FolderlessThreadCommand variants and rejects unknown kinds or fields", () => {
    expect(
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: ids.thread,
        expectedVersion: 3,
        prompt: "Hello",
        attachmentIds: [ids.attachment],
        extensionSelections: [extensionSelection],
      }).kind,
    ).toBe(THREAD_COMMAND.text.sendTurn);

    expect(() =>
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: ids.thread,
        expectedVersion: 3,
        prompt: "Too many attachments",
        attachmentIds: Array.from(
          { length: MAX_FOLDERLESS_TURN_ATTACHMENTS + 1 },
          () => ids.attachment,
        ),
      }),
    ).toThrow();

    // A `#thread` mention travels as the id of a thread the server re-checks
    // at turn time, never as transcript text the browser resolved.
    expect(
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: ids.thread,
        expectedVersion: 3,
        prompt: "Compare this with that thread",
        threadMentionIds: [ids.thread],
      }).kind,
    ).toBe(THREAD_COMMAND.text.sendTurn);

    expect(() =>
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: ids.thread,
        expectedVersion: 3,
        prompt: "Too many mentions",
        threadMentionIds: Array.from(
          { length: MAX_THREAD_MENTIONS_PER_TURN + 1 },
          () => ids.thread,
        ),
      }),
    ).toThrow();

    expect(
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.updateSettings,
        expectedVersion: 2,
        defaultProviderInstanceId: ids.provider,
        defaultModelId: "model-a",
        defaultResearchEnabled: true,
        defaultResearchRouting: "searxng",
        defaultPersonalityInstructions: "Be helpful.",
      }).kind,
    ).toBe(THREAD_COMMAND.text.updateSettings);

    expect(
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.addWorkItem,
        threadId: ids.thread,
        expectedVersion: 1,
        itemId: ids.workItem,
        title: "Follow up",
        status: "pending",
        position: 0,
        origin: "user",
      }).kind,
    ).toBe(THREAD_COMMAND.text.addWorkItem);

    expect(
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.openFollowUp,
        threadId: ids.thread,
        expectedVersion: 1,
        reason: "Needs review",
        origin: "manual",
        triggerSequence: 5,
      }).kind,
    ).toBe(THREAD_COMMAND.text.openFollowUp);

    expect(() =>
      decodeFolderlessThreadCommand({
        kind: "unknown-command",
        threadId: ids.thread,
        expectedVersion: 1,
      }),
    ).toThrow();
  });

  it("carries bounded model option values on the thread and the provider command", () => {
    const thread = decodeThreadWithoutFolder({
      ...threadFixture,
      modelOptionValues: { effort: "high", "service-tier": "fast" },
    });
    expect(thread.modelOptionValues).toEqual({ effort: "high", "service-tier": "fast" });
    expect(decodeThreadWithoutFolder(threadFixture).modelOptionValues).toBeUndefined();
    expect(() =>
      decodeThreadWithoutFolder({ ...threadFixture, modelOptionValues: { effort: " " } }),
    ).toThrow();

    const command = decodeFolderlessThreadCommand({
      kind: THREAD_COMMAND.text.changeProvider,
      threadId: ids.thread,
      expectedVersion: 1,
      providerInstanceId: ids.provider,
      modelId: "model-a",
      modelOptionValues: { effort: "low" },
    });
    expect(
      command.kind === THREAD_COMMAND.text.changeProvider && command.modelOptionValues,
    ).toEqual({
      effort: "low",
    });
    expect(() =>
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.changeProvider,
        threadId: ids.thread,
        expectedVersion: 1,
        providerInstanceId: ids.provider,
        modelId: "model-a",
        modelOptionValues: { effort: "x".repeat(65) },
      }),
    ).toThrow();
  });

  it("keeps raw message bodies out of public events and uses bounded FolderlessContentReference", () => {
    const turnCreated = {
      kind: "turn-created",
      turn: turnFixture,
    } as const;
    expect(decodeFolderlessThreadPublicEvent(turnCreated).kind).toBe("turn-created");
    expect(() =>
      decodeFolderlessThreadPublicEvent({
        kind: "turn-created",
        turn: { ...turnFixture, userMessage: "raw" },
      }),
    ).toThrow();

    const attemptUpdated = {
      kind: "attempt-updated",
      attempt: attemptFixture,
    } as const;
    expect(decodeFolderlessThreadPublicEvent(attemptUpdated).kind).toBe("attempt-updated");
    expect(() =>
      decodeFolderlessThreadPublicEvent({
        kind: "attempt-updated",
        attempt: { ...attemptFixture, rawResearchQuery: "q" },
      }),
    ).toThrow();
  });

  it("decodes FolderlessThreadEventFrame with a public event and rejects unknown fields", () => {
    const frame = {
      threadId: ids.thread,
      sequence: 1,
      event: {
        kind: "thread-created",
        thread: threadFixture,
      },
    } as const;
    expect(decodeFolderlessThreadEventFrame(frame)).toEqual(frame);
    expect(() =>
      decodeFolderlessThreadEventFrame({
        ...frame,
        rawEventPayload: "secret",
      }),
    ).toThrow();
  });

  it("streams an ended compaction, never a running one, and never as a command result", () => {
    const failed = {
      status: "failed",
      compactionId: "00000000-0000-4000-8000-0000000008c1",
      executor: { kind: "host", providerInstanceId: ids.provider, modelId: "model-a" },
      reason: "summary-failed",
      sessionMayHaveChanged: false,
      failedAt: "2026-07-19T12:00:00.000Z",
    } as const;
    const frame = {
      threadId: ids.thread,
      sequence: 2,
      event: { kind: "compaction-settled", threadId: ids.thread, compaction: failed },
    } as const;
    expect(decodeFolderlessThreadEventFrame(frame)).toEqual(frame);
    expect(() =>
      decodeFolderlessThreadEventFrame({
        ...frame,
        event: {
          ...frame.event,
          compaction: {
            status: "running",
            compactionId: failed.compactionId,
            executor: failed.executor,
            requestedAt: failed.failedAt,
          },
        },
      }),
    ).toThrow();
    expect(() => decodeFolderlessThreadCommandResult(frame.event)).toThrow();
  });

  it("keeps web search readiness on the save response and out of the settings event", () => {
    const event = { kind: "settings-updated", settings: settingsFixture };
    const result = { ...event, webSearchReady: false };
    expect(decodeFolderlessThreadCommandResult(event)).toEqual(event);
    expect(decodeFolderlessThreadCommandResult(result)).toEqual(result);
    expect(() =>
      decodeFolderlessThreadCommandResult({ ...event, webSearchReady: "false" }),
    ).toThrow();
    expect(decodeFolderlessThreadPublicEvent(event)).toEqual(event);
    expect(() => decodeFolderlessThreadPublicEvent(result)).toThrow();
  });

  it("decodes FolderlessThreadCommandResult and FolderlessThreadFailure with strict categories", () => {
    const result = {
      kind: "thread-created",
      thread: threadFixture,
    } as const;
    expect(decodeFolderlessThreadCommandResult(result).kind).toBe("thread-created");

    expect(
      decodeFolderlessThreadFailure({ category: "unavailable", message: "Service down" }),
    ).toEqual({
      category: "unavailable",
      message: "Service down",
    });
    expect(() =>
      decodeFolderlessThreadFailure({
        category: "unknown-category",
        message: "Something",
      }),
    ).toThrow();
    expect(() =>
      decodeFolderlessThreadFailure({
        category: "unavailable",
        message: "Service down",
        raw: "diagnostic",
      }),
    ).toThrow();
  });

  it("publishes the versioned chat event vocabulary", () => {
    expect(FOLDERLESS_EVENT_NAMES).toEqual([
      "text.settings-updated@1",
      "thread.created@1",
      "thread.updated@1",
      "thread.transcript-rewound@1",
      "thread.text.turn-created@1",
      "thread.text.attempt-updated@1",
      "thread.text.attempt-response-appended@1",
      "thread.text.attempt-tool-step@1",
      "thread.text.turn-loop-noticed@1",
      "thread.text.turn-loop-stopped@1",
      "thread.text.turn-stall-noticed@1",
      "thread.text.turn-route-decided@1",
      "thread.text.attachment-updated@1",
      "thread.text.citation-recorded@1",
      "thread.work-updated@1",
      "thread.follow-up-updated@1",
      "thread.text.deletion-requested@1",
      "thread.text.deleted@1",
    ]);
  });

  describe("multi-model pool routing", () => {
    const poolFixture = {
      candidates: [
        { hostId: "local", providerInstanceId: ids.provider, modelId: "model-a" },
        { hostId: "local", providerInstanceId: ids.provider, modelId: "model-b" },
      ],
      mixedVendorEnabled: false,
      fallbackAllowed: true,
      higherCostFallbackAllowed: false,
    } as const;

    const eligibilityFixture = [
      {
        candidate: poolFixture.candidates[0],
        eligible: true,
        reasons: [],
      },
      {
        candidate: poolFixture.candidates[1],
        eligible: false,
        reasons: ["provider-not-ready"],
      },
    ] as const;

    const selectionRequestFixture = {
      pool: poolFixture,
      requiredCapabilities: [],
    } as const;

    const selectedDecisionFixture = {
      kind: "selected",
      request: selectionRequestFixture,
      mode: "chat",
      activeHostId: "local",
      parentCandidate: poolFixture.candidates[0],
      eligibility: eligibilityFixture,
      selectedCandidate: poolFixture.candidates[0],
      selectionKind: "requested",
      reason: "The requested model is selected and eligible for this execution unit.",
    } as const;

    it("decodes a thread carrying an optional multi-model pool and rejects an invalid one", () => {
      const thread = decodeThreadWithoutFolder({ ...threadFixture, multiModelPool: poolFixture });
      expect(thread.multiModelPool).toEqual(poolFixture);
      expect(decodeThreadWithoutFolder(threadFixture).multiModelPool).toBeUndefined();
      expect(() =>
        decodeThreadWithoutFolder({
          ...threadFixture,
          multiModelPool: { ...poolFixture, candidates: [poolFixture.candidates[0]] },
        }),
      ).toThrow();
    });

    it("decodes select-chat-multi-model-pool to set or clear the thread's pool", () => {
      const select = decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId: ids.thread,
        expectedVersion: 4,
        pool: poolFixture,
      });
      expect(select.kind).toBe(THREAD_COMMAND.text.selectMultiModelPool);
      const clear = decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.selectMultiModelPool,
        threadId: ids.thread,
        expectedVersion: 4,
      });
      expect(clear.kind).toBe(THREAD_COMMAND.text.selectMultiModelPool);
      expect(() =>
        decodeFolderlessThreadCommand({
          kind: THREAD_COMMAND.text.selectMultiModelPool,
          threadId: ids.thread,
          expectedVersion: 4,
          pool: poolFixture,
          extra: true,
        }),
      ).toThrow();
    });

    it("decodes a durable FolderlessTurnRouteDecision and rejects unknown fields", () => {
      const decision = {
        threadId: ids.thread,
        turnId: ids.turn,
        decision: selectedDecisionFixture,
        decidedAt: now,
      } as const;
      expect(decodeFolderlessTurnRouteDecision(decision)).toEqual(decision);
      expect(() => decodeFolderlessTurnRouteDecision({ ...decision, extra: true })).toThrow();
    });

    it("decodes a turn-route-decided public event scoped to its thread", () => {
      const event = decodeFolderlessThreadPublicEvent({
        kind: "turn-route-decided",
        decision: {
          threadId: ids.thread,
          turnId: ids.turn,
          decision: selectedDecisionFixture,
          decidedAt: now,
        },
      });
      expect(event.kind).toBe("turn-route-decided");
    });

    it("decodes FolderlessThreadView with an optional array of route decisions", () => {
      const withDecisions = {
        thread: threadFixture,
        turns: [turnFixture],
        lastSequence: 7,
        contents: [],
        attachments: [],
        citations: [],
        workItems: [],
        workListVersion: 0,
        followUpVersion: 0,
        routeDecisions: [
          {
            threadId: ids.thread,
            turnId: ids.turn,
            decision: selectedDecisionFixture,
            decidedAt: now,
          },
        ],
      } as const;
      expect(decodeFolderlessThreadView(withDecisions)).toEqual(withDecisions);
      const withoutDecisions = { ...withDecisions, routeDecisions: undefined };
      delete (withoutDecisions as { routeDecisions?: unknown }).routeDecisions;
      expect(decodeFolderlessThreadView(withoutDecisions).routeDecisions).toBeUndefined();
    });
  });

  describe("revising and branching a conversation", () => {
    const revisedTurnId = "00000000-0000-4000-8000-0000000000a1";
    const branchThreadId = "00000000-0000-4000-8000-0000000000a2";

    it("carries a revision marker on a turn without letting it name itself", () => {
      const revised = { ...turnFixture, id: revisedTurnId, supersedes: ids.turn };
      expect(decodeFolderlessTurn(revised).supersedes).toBe(ids.turn);
      expect(decodeFolderlessTurn(turnFixture).supersedes).toBeUndefined();
      expect(() => decodeFolderlessTurn({ ...turnFixture, supersedes: ids.turn })).toThrow();
    });

    it("records branch provenance on the branch, never on the source", () => {
      const branchedFrom = {
        threadId: ids.thread,
        turnId: ids.turn,
        sourceVersion: 4,
        carriedTurnCount: 2,
        omittedAttachmentCount: 1,
        branchedAt: now,
      } as const;
      expect(
        decodeThreadWithoutFolder({ ...threadFixture, id: branchThreadId, branchedFrom })
          .branchedFrom,
      ).toEqual(branchedFrom);
      expect(decodeThreadWithoutFolder(threadFixture).branchedFrom).toBeUndefined();
      // A thread cannot claim to be branched from itself.
      expect(() => decodeThreadWithoutFolder({ ...threadFixture, branchedFrom })).toThrow();
    });

    it("carries a rewind marker on a turn and refuses the retired edit command", () => {
      const rewound = {
        rewindId: "00000000-0000-4000-8000-0000000000b1",
        rewoundAt: now,
      } as const;
      expect(decodeFolderlessTurn({ ...turnFixture, rewound }).rewound).toEqual(rewound);
      expect(decodeFolderlessTurn(turnFixture).rewound).toBeUndefined();
      expect(() =>
        decodeFolderlessThreadCommand({
          kind: "edit-chat-turn",
          threadId: ids.thread,
          expectedVersion: 3,
          turnId: ids.turn,
          prompt: "Revised",
        }),
      ).toThrow();
    });

    it("requires an expected version on rewind and branch and refuses extra authority fields", () => {
      const rewind = {
        kind: THREAD_COMMAND.text.rewind,
        threadId: ids.thread,
        expectedVersion: 3,
        turnId: ids.turn,
      } as const;
      expect(decodeFolderlessThreadCommand(rewind)).toEqual(rewind);
      expect(() =>
        decodeFolderlessThreadCommand({ ...rewind, expectedVersion: undefined }),
      ).toThrow();
      expect(() => decodeFolderlessThreadCommand({ ...rewind, providerInstanceId: "x" })).toThrow();

      const branch = {
        kind: THREAD_COMMAND.text.branch,
        threadId: ids.thread,
        expectedVersion: 3,
        turnId: ids.turn,
        title: "Second direction",
        branchThreadId,
      } as const;
      expect(decodeFolderlessThreadCommand(branch)).toEqual(branch);
      expect(() =>
        decodeFolderlessThreadCommand({ ...branch, expectedVersion: undefined }),
      ).toThrow();
      // Neither command may carry a provider, model, or Project of its own:
      // those stay server-owned so a branch cannot widen or re-route scope.
      expect(() => decodeFolderlessThreadCommand({ ...branch, projectId: ids.project })).toThrow();
      expect(() => decodeFolderlessThreadCommand({ ...branch, modelId: "model-b" })).toThrow();
    });
  });

  describe("transcript search", () => {
    it("decodes a bounded message-body hit with optional match ranges", () => {
      const search = {
        query: "migration",
        truncated: false,
        hits: [
          {
            threadId: ids.thread,
            title: "Release notes",
            lifecycle: "archived" as const,
            projectId: ids.project,
            turnId: ids.turn,
            snippet: "…explained that migration…",
            matchRanges: [{ start: 14, end: 23 }],
          },
        ],
      };
      expect(decodeFolderlessTranscriptSearch(search)).toEqual(search);
      expect(MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH).toBe(200);
      expect(MAX_FOLDERLESS_TRANSCRIPT_SEARCH_HITS).toBe(50);
      expect(MAX_FOLDERLESS_TRANSCRIPT_SEARCH_SNIPPET_LENGTH).toBe(160);
      expect(() =>
        decodeFolderlessTranscriptSearch({
          ...search,
          query: "x".repeat(MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH + 1),
        }),
      ).toThrow();
    });
  });
});

describe("Text thread windows", () => {
  const view = {
    thread: threadFixture,
    turns: [turnFixture],
    lastSequence: 4,
    contents: [],
    attachments: [],
    citations: [],
    workItems: [],
    workListVersion: 0,
    followUpVersion: 0,
  };

  it("decodes a window with its bounds and refuses a field it does not name", () => {
    const window = decodeFolderlessThreadWindow({
      version: 1,
      view,
      hasEarlier: true,
      hasLater: false,
      supersededTurnCount: 2,
    });
    expect(window.hasEarlier).toBe(true);
    expect(window.supersededTurnCount).toBe(2);
    for (const excess of [{ cursor: "next" }, { activeTurnCount: 1 }]) {
      expect(() =>
        decodeFolderlessThreadWindow({
          version: 1,
          view,
          hasEarlier: false,
          hasLater: false,
          supersededTurnCount: 0,
          ...excess,
        }),
      ).toThrow();
    }
  });

  it("refuses a window that carries more turns than one page holds", () => {
    expect(() =>
      decodeFolderlessThreadWindow({
        version: 1,
        view: {
          ...view,
          turns: Array.from({ length: MAX_FOLDERLESS_THREAD_WINDOW_TURNS + 1 }, () => turnFixture),
        },
        hasEarlier: false,
        hasLater: false,
        supersededTurnCount: 0,
      }),
    ).toThrow();
  });

  it("bounds a window request to one page and at most one anchor", () => {
    expect(decodeFolderlessThreadWindowRequest({ limit: 30 }).limit).toBe(30);
    for (const anchor of ["before", "after", "through"] as const) {
      expect(
        decodeFolderlessThreadWindowRequest({
          limit: MAX_FOLDERLESS_THREAD_WINDOW_TURNS,
          [anchor]: ids.turn,
        })[anchor],
      ).toBe(ids.turn);
    }
    for (const invalid of [
      { limit: 0 },
      { limit: MAX_FOLDERLESS_THREAD_WINDOW_TURNS + 1 },
      { limit: 1.5 },
      { limit: 30, before: "not-a-turn" },
      { limit: 30, before: ids.turn, through: ids.turn },
      { limit: 30, cursor: ids.turn },
    ]) {
      expect(() => decodeFolderlessThreadWindowRequest(invalid)).toThrow();
    }
  });
});

describe("Text thread rest commands", () => {
  const threadId = decodeThreadId("00000000-0000-4000-8000-0000000000aa");

  it("decodes complete, reopen, snooze, and wake, and refuses a snooze with no wake time", () => {
    for (const kind of [
      THREAD_COMMAND.text.complete,
      THREAD_COMMAND.text.reopen,
      THREAD_COMMAND.text.wake,
    ] as const) {
      expect(decodeFolderlessThreadCommand({ kind, threadId, expectedVersion: 1 })).toEqual({
        kind,
        threadId,
        expectedVersion: 1,
      });
    }
    expect(
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.snooze,
        threadId,
        expectedVersion: 1,
        until: "2026-01-02T09:00:00.000Z",
      }),
    ).toMatchObject({ kind: THREAD_COMMAND.text.snooze, until: "2026-01-02T09:00:00.000Z" });
    expect(() =>
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.snooze,
        threadId,
        expectedVersion: 1,
      }),
    ).toThrow();
  });

  it("decodes a pin and an unpin, and refuses a pin that does not say which", () => {
    for (const pinned of [true, false]) {
      expect(
        decodeFolderlessThreadCommand({
          kind: THREAD_COMMAND.text.pin,
          threadId,
          expectedVersion: 1,
          pinned,
        }),
      ).toEqual({ kind: THREAD_COMMAND.text.pin, threadId, expectedVersion: 1, pinned });
    }
    expect(() =>
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.pin,
        threadId,
        expectedVersion: 1,
      }),
    ).toThrow();
    expect(() =>
      decodeFolderlessThreadCommand({
        kind: THREAD_COMMAND.text.pin,
        threadId,
        expectedVersion: 1,
        pinned: "yes",
      }),
    ).toThrow();
  });

  it("carries a pin on the thread, and reads a thread journaled before pins as not pinned", () => {
    expect(decodeThreadWithoutFolder({ ...threadFixture, pinned: true }).pinned).toBe(true);
    expect(decodeThreadWithoutFolder(threadFixture).pinned).toBeUndefined();
  });

  it("carries a pin on a navigation row only when the thread is pinned", () => {
    const row = {
      id: ids.thread,
      title: "Planning",
      providerInstanceId: ids.provider,
      updatedAt: now,
      lastSequence: 7,
      followUpOpen: false,
    };
    expect(
      decodeFolderlessThreadNavigation({ threads: [{ ...row, pinned: true }] }).threads[0]?.pinned,
    ).toBe(true);
    // An older host sends no pin; the row reads as not pinned.
    expect(decodeFolderlessThreadNavigation({ threads: [row] }).threads[0]?.pinned).toBeUndefined();
    expect(() =>
      decodeFolderlessThreadNavigation({ threads: [{ ...row, pinned: false }] }),
    ).toThrow();
  });
});
