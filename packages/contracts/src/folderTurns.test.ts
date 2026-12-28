import { THREAD_COMMAND } from "./threadProtocol";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { decodeHostAnswer } from "./hostAnswer";
import {
  FOLDER_TURN_CAPABILITIES,
  FOLDER_TURN_EVENT_NAMES,
  decodeCancelFolderTurnCommand,
  MAX_FOLDER_TRANSCRIPT_TURNS,
  decodeFolderThreadTranscript,
  decodeFolderThreadTranscriptWindow,
  decodeFolderThreadTranscriptWindowRequest,
  decodeFolderTurnAccepted,
  decodeFolderTurnAuthority,
  decodeFolderTurnLookupResult,
  decodeFolderTurnState,
  decodeFolderTurnUpdated,
  decodeStartFolderThreadTurnCommand,
  decodeFolderExternalInputReceipt,
  FolderTurnStreamFrame,
} from "./folderTurns";

const ids = {
  request: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  turn: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  thread: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  project: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  binding: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  provider: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  session: "11111111-1111-4111-8111-111111111111",
} as const;

const now = "2026-08-11T12:00:00.000Z";

const authority = {
  hostId: "local",
  projectId: ids.project,
  bindingRevisionId: ids.binding,
  workingDirectory: ".",
  confinementPosture: "project-root-confined",
  providerInstanceId: ids.provider,
  modelId: "gpt-5",
} as const;

describe("work turn handoff", () => {
  const handoff = {
    reason: "provider-switch",
    previousProviderInstanceId: ids.provider,
    previousModelId: "gpt-5",
    messages: 3,
    omissions: {
      earlierMessages: 2,
      unfinishedReplies: 0,
      missingBodies: 0,
      oversizedBodies: 0,
      emptyBodies: 0,
      attachments: 1,
      truncatedMessages: 0,
      truncatedCharacters: 0,
      sourceTruncatedMessages: 0,
    },
    externalContentIngested: false,
    nativeSessionTransferred: false,
    hiddenReasoningTransferred: false,
  } as const;
  const accepted = {
    kind: "turn-accepted",
    requestId: ids.request,
    threadId: ids.thread,
    turnId: ids.turn,
    projectId: ids.project,
    authority,
    providerSessionId: ids.session,
    prompt: "Continue",
    capabilities: FOLDER_TURN_CAPABILITIES,
    acceptedAt: now,
  } as const;

  it("replays an older turn without the fresh-session field as continuing", () => {
    expect(decodeFolderTurnAccepted(accepted).freshContext).toBeUndefined();
    expect(decodeFolderTurnAccepted({ ...accepted, freshContext: true }).freshContext).toBe(true);
  });

  it("journals the handoff with the acceptance of the turn that carried it", () => {
    expect(decodeFolderTurnAccepted({ ...accepted, handoff }).handoff).toEqual(handoff);
    expect(decodeFolderTurnAccepted(accepted).handoff).toBeUndefined();
  });

  it("keeps the handoff on the turn state and refuses a record claiming a native session moved", () => {
    const { kind: _kind, ...acceptedFields } = accepted;
    const withoutKind = {
      ...acceptedFields,
      status: "accepted",
      transcript: [{ role: "user", text: "Continue" }],
      version: 1,
      updatedAt: now,
    };
    expect(decodeFolderTurnState({ ...withoutKind, handoff }).handoff).toEqual(handoff);
    expect(() =>
      decodeFolderTurnState({
        ...withoutKind,
        handoff: { ...handoff, nativeSessionTransferred: true },
      }),
    ).toThrow();
    expect(() =>
      decodeFolderTurnAccepted({ ...accepted, handoff: { ...handoff, reason: "branch" } }),
    ).toThrow();
  });
});

describe("work turn contracts", () => {
  it("decodes an exact Project-backed start-turn command", () => {
    const command = decodeStartFolderThreadTurnCommand({
      kind: THREAD_COMMAND.folder.startTurn,
      requestId: ids.request,
      threadId: ids.thread,
      turnId: ids.turn,
      prompt: "Summarize the brief",
      authority,
    });
    expect(command.authority.confinementPosture).toBe("project-root-confined");
    expect(command.authority.workingDirectory).toBe(".");
  });

  it("decodes a start-turn command that names staged image ids", () => {
    const command = decodeStartFolderThreadTurnCommand({
      kind: THREAD_COMMAND.folder.startTurn,
      requestId: ids.request,
      threadId: ids.thread,
      turnId: ids.turn,
      prompt: "Match this mockup",
      authority,
      attachmentIds: ["22222222-2222-4222-8222-222222222222"],
    });
    expect(command.attachmentIds).toEqual(["22222222-2222-4222-8222-222222222222"]);
  });

  it("carries a folder turn's `#thread` mentions as ids the host resolves itself", () => {
    const command = decodeStartFolderThreadTurnCommand({
      kind: THREAD_COMMAND.folder.startTurn,
      requestId: ids.request,
      threadId: ids.thread,
      turnId: ids.turn,
      prompt: "Does this still hold?",
      authority,
      threadMentionIds: [ids.thread],
    });
    expect(command.threadMentionIds).toEqual([ids.thread]);
  });

  it("carries a folder turn's `@file` mentions as paths the host re-checks itself", () => {
    const command = decodeStartFolderThreadTurnCommand({
      kind: THREAD_COMMAND.folder.startTurn,
      requestId: ids.request,
      threadId: ids.thread,
      turnId: ids.turn,
      prompt: "Summarize @notes.md",
      authority,
      fileMentionPaths: ["notes.md", "../secret"],
    });
    // The contract accepts the raw string so the host can refuse out-of-root
    // itself rather than failing decode and looking like a malformed command.
    expect(command.fileMentionPaths).toEqual(["notes.md", "../secret"]);
  });

  it("rejects a start-turn command that names more images than a turn may carry", () => {
    expect(() =>
      decodeStartFolderThreadTurnCommand({
        kind: THREAD_COMMAND.folder.startTurn,
        requestId: ids.request,
        threadId: ids.thread,
        turnId: ids.turn,
        prompt: "Match this mockup",
        authority,
        attachmentIds: Array.from(
          { length: 21 },
          (_, index) => `22222222-2222-4222-8222-${String(index).padStart(12, "0")}`,
        ),
      }),
    ).toThrow();
  });

  it("rejects Code, shell, Git, worktree, or PR authority on the turn snapshot", () => {
    for (const excess of [
      { shell: true },
      { git: true },
      { worktree: true },
      { pullRequest: true },
      { code: true },
      { checkoutId: ids.binding },
      { executionPolicy: "full-access" },
    ]) {
      expect(() =>
        decodeFolderTurnAuthority({
          ...authority,
          ...excess,
        }),
      ).toThrow();
    }
  });

  it("rejects an unbound confinement posture", () => {
    expect(() =>
      decodeFolderTurnAuthority({
        ...authority,
        confinementPosture: "unconfined",
      }),
    ).toThrow();
  });

  it("decodes accepted turn state with a durable user/assistant transcript", () => {
    const turn = decodeFolderTurnState({
      requestId: ids.request,
      threadId: ids.thread,
      turnId: ids.turn,
      projectId: ids.project,
      authority,
      providerSessionId: ids.session,
      status: "running",
      prompt: "Summarize the brief",
      response: "Working…",
      transcript: [
        { role: "user", text: "Summarize the brief" },
        { role: "assistant", text: "Working…", status: "running" },
      ],
      capabilities: FOLDER_TURN_CAPABILITIES,
      version: 1,
      acceptedAt: now,
      updatedAt: now,
    });
    expect(turn.transcript).toHaveLength(2);
    expect(turn.capabilities.code).toBe("denied");
  });

  it("decodes cancel, lookup, transcript bootstrap, and journal frames", () => {
    expect(
      decodeCancelFolderTurnCommand({
        kind: THREAD_COMMAND.folder.cancelTurn,
        requestId: ids.request,
        threadId: ids.thread,
        turnId: ids.turn,
      }).kind,
    ).toBe(THREAD_COMMAND.folder.cancelTurn);

    expect(
      decodeFolderTurnLookupResult({
        kind: "accepted",
        turn: {
          requestId: ids.request,
          threadId: ids.thread,
          turnId: ids.turn,
          projectId: ids.project,
          authority,
          status: "accepted",
          prompt: "Summarize the brief",
          transcript: [{ role: "user", text: "Summarize the brief" }],
          capabilities: FOLDER_TURN_CAPABILITIES,
          version: 1,
          acceptedAt: now,
          updatedAt: now,
        },
      }).kind,
    ).toBe("accepted");

    expect(
      decodeFolderThreadTranscript({
        threadId: ids.thread,
        turns: [],
      }).threadId,
    ).toBe(ids.thread);

    expect(
      decodeFolderTurnAccepted({
        kind: "turn-accepted",
        requestId: ids.request,
        threadId: ids.thread,
        turnId: ids.turn,
        projectId: ids.project,
        authority,
        providerSessionId: ids.session,
        prompt: "Summarize the brief",
        capabilities: FOLDER_TURN_CAPABILITIES,
        acceptedAt: now,
      }).kind,
    ).toBe("turn-accepted");

    const acceptedWithImage = decodeFolderTurnAccepted({
      kind: "turn-accepted",
      requestId: ids.request,
      threadId: ids.thread,
      turnId: ids.turn,
      projectId: ids.project,
      authority,
      providerSessionId: ids.session,
      prompt: "Match this mockup",
      attachments: [
        {
          attachmentId: "22222222-2222-4222-8222-222222222222",
          displayName: "mockup.png",
          mediaType: "image/png",
          byteLength: 3,
          digest: "a".repeat(64),
        },
      ],
      capabilities: FOLDER_TURN_CAPABILITIES,
      acceptedAt: now,
    });
    expect(acceptedWithImage.attachments?.[0]?.displayName).toBe("mockup.png");

    expect(
      decodeFolderTurnUpdated({
        kind: "turn-updated",
        requestId: ids.request,
        threadId: ids.thread,
        turnId: ids.turn,
        status: "completed",
        response: "Done",
        transcript: [
          { role: "user", text: "Summarize the brief" },
          { role: "assistant", text: "Done", status: "completed" },
        ],
        updatedAt: now,
      }).status,
    ).toBe("completed");

    expect(FOLDER_TURN_EVENT_NAMES).toEqual([
      "thread.folder.turn-accepted@1",
      "thread.folder.turn-updated@1",
      "thread.folder.turn-loop-noticed@1",
      "thread.folder.turn-loop-stopped@1",
      "thread.folder.turn-stall-noticed@1",
      "thread.folder-rewound@1",
    ]);
  });

  it("decodes a transcript window with its bounds and refuses a field it does not name", () => {
    const window = decodeFolderThreadTranscriptWindow({
      version: 1,
      threadId: ids.thread,
      turns: [],
      liveCursor: 3,
      hasEarlier: true,
      hasLater: false,
    });
    expect(window.hasEarlier).toBe(true);
    expect(window.hasLater).toBe(false);
    // The newest page says when the thread was rewound with no turn since.
    expect(window.rewoundSinceLatestTurn).toBeUndefined();
    expect(
      decodeFolderThreadTranscriptWindow({ ...window, rewoundSinceLatestTurn: true })
        .rewoundSinceLatestTurn,
    ).toBe(true);
    expect(() =>
      decodeFolderThreadTranscriptWindow({ ...window, rewoundSinceLatestTurn: false }),
    ).toThrow();
    for (const excess of [{ cursor: "next" }, { supersededTurnCount: 0 }]) {
      expect(() =>
        decodeFolderThreadTranscriptWindow({
          version: 1,
          threadId: ids.thread,
          turns: [],
          liveCursor: 0,
          hasEarlier: false,
          hasLater: false,
          ...excess,
        }),
      ).toThrow();
    }
  });

  it("bounds a transcript window request to one page and at most one anchor", () => {
    expect(decodeFolderThreadTranscriptWindowRequest({ limit: 30 }).limit).toBe(30);
    expect(
      decodeFolderThreadTranscriptWindowRequest({
        limit: MAX_FOLDER_TRANSCRIPT_TURNS,
        before: ids.request,
      }).before,
    ).toBe(ids.request);
    for (const invalid of [
      { limit: 0 },
      { limit: MAX_FOLDER_TRANSCRIPT_TURNS + 1 },
      { limit: 1.5 },
      { limit: 30, before: "not-a-turn" },
      { limit: 30, after: ids.request },
    ]) {
      expect(() => decodeFolderThreadTranscriptWindowRequest(invalid)).toThrow();
    }
  });
});

describe("a folder turn's Shield rows on an older client", () => {
  // A client built before tool steps carried Shield's decision or the
  // Watcher's mark: its step has only these fields, and refuses any other.
  const OlderToolStep = Schema.Struct({
    toolCallId: Schema.String,
    toolName: Schema.String,
    state: Schema.Literals(["started", "running", "completed", "failed"]),
    summary: Schema.optional(Schema.String),
  });
  const OlderTurnToolsFrame = Schema.Struct({
    kind: Schema.Literal("turn-tools"),
    sequence: Schema.Int,
    threadId: Schema.String,
    requestId: Schema.String,
    toolSteps: Schema.Array(OlderToolStep),
    toolStepsTruncated: Schema.Boolean,
  });

  it("keeps the row and drops the decision it cannot show instead of refusing the turn", () => {
    const frame = Schema.encodeSync(FolderTurnStreamFrame)(
      decodeHostAnswer(FolderTurnStreamFrame)({
        kind: "turn-tools",
        sequence: 3,
        threadId: ids.thread,
        requestId: ids.request,
        toolSteps: [
          {
            toolCallId: "shield:call-1",
            toolName: "bash",
            state: "completed",
            summary: "git status",
            shield: {
              reviewer: "octant-shield",
              verdict: "allow",
              stage: "fast-allow",
              rule: "read-only-git",
              reason: "A read-only Git command.",
              latencyMs: 1,
              decidedAt: now,
            },
            outsideContent: { labels: ["secret-path-read"], recordedOnly: true },
          },
        ],
        toolStepsTruncated: false,
      }),
    );

    expect(() =>
      Schema.decodeUnknownSync(OlderTurnToolsFrame, { onExcessProperty: "error" })(frame),
    ).toThrow();
    expect(decodeHostAnswer(OlderTurnToolsFrame)(frame).toolSteps).toEqual([
      { toolCallId: "shield:call-1", toolName: "bash", state: "completed", summary: "git status" },
    ]);
  });
});

describe("host-owned Work external input receipt", () => {
  const receipt = { referenceId: "owned-workflow:input-1", digest: "a".repeat(64) };
  it("strictly decodes only the bounded reference and digest", () => {
    expect(decodeFolderExternalInputReceipt(receipt)).toEqual(receipt);
    for (const invalid of [
      { ...receipt, referenceId: "" },
      { ...receipt, digest: "not-a-digest" },
      { ...receipt, token: "not-accepted" },
    ])
      expect(() => decodeFolderExternalInputReceipt(invalid)).toThrow();
  });
  it.each(["externalInput", "externalData"])(
    "does not let a public start command claim %s",
    (field) => {
      expect(() =>
        decodeStartFolderThreadTurnCommand({
          kind: THREAD_COMMAND.folder.startTurn,
          requestId: ids.request,
          threadId: ids.thread,
          turnId: ids.turn,
          prompt: "Review",
          authority,
          [field]: receipt,
        }),
      ).toThrow();
    },
  );
});
