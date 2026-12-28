import { decodeThreadId } from "@octant/contracts/thread-id";
import {
  decodeFolderlessAttempt,
  decodeFolderlessContentBody,
  decodeFolderlessThreadEventFrame,
  decodeFolderlessThreadView,
  type FolderlessAttempt,
  type FolderlessContentBody,
  type FolderlessThreadEventFrame,
  type FolderlessThreadView,
} from "@octant/contracts/folderless-threads";
import { describe, expect, it } from "vitest";
import { applyFolderlessAttemptFrame } from "./folderlessThreadStreamFrames";

const threadId = decodeThreadId("00000000-0000-4000-8000-000000000802");
const now = "2026-07-19T12:00:00.000Z";
const turnId = "00000000-0000-4000-8000-000000000901";

function body(contentId: string, text: string): FolderlessContentBody {
  return decodeFolderlessContentBody({
    contentId,
    role: "assistant",
    body: text,
    digest: "b".repeat(64),
    byteLength: text.length,
  });
}

function reference(content: FolderlessContentBody) {
  return { contentId: content.contentId, digest: content.digest, byteLength: content.byteLength };
}

function attempt(
  outcome: FolderlessAttempt["outcome"],
  responses: ReadonlyArray<FolderlessContentBody>,
  turn = turnId,
): FolderlessAttempt {
  return decodeFolderlessAttempt({
    id: "00000000-0000-4000-8000-000000000903",
    turnId: turn,
    threadId,
    providerInstanceId: "10000000-0000-4000-8000-000000000001",
    providerSessionId: "00000000-0000-4000-8000-000000000904",
    modelId: "model-a",
    contextManifestId: "00000000-0000-4000-8000-000000000905",
    outcome,
    responseRefs: responses.map(reference),
    citationIds: [],
    createdAt: now,
    updatedAt: now,
  });
}

const prompt = body("00000000-0000-4000-8000-000000000902", "?");

function view(
  attempts: ReadonlyArray<FolderlessAttempt>,
  contents: ReadonlyArray<FolderlessContentBody>,
  lastSequence = 4,
): FolderlessThreadView {
  return decodeFolderlessThreadView({
    thread: {
      id: threadId,
      title: "Planning",
      lifecycle: "active",
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      researchEnabled: false,
      researchRouting: "automatic",
      personalityInstructions: "Be calm.",
      version: 1,
      createdAt: now,
      updatedAt: now,
    },
    turns: [
      {
        id: turnId,
        threadId,
        sequence: 1,
        userMessageRef: reference(prompt),
        attachmentIds: [],
        attempts,
        createdAt: now,
      },
    ],
    lastSequence,
    contents: [prompt, ...contents],
    attachments: [],
    citations: [],
    workItems: [],
    workListVersion: 0,
    followUpVersion: 0,
  });
}

function frame(
  sequence: number,
  updated: FolderlessAttempt,
  contents?: ReadonlyArray<FolderlessContentBody>,
): FolderlessThreadEventFrame {
  return decodeFolderlessThreadEventFrame({
    threadId,
    sequence,
    event: { kind: "attempt-updated", attempt: updated },
    ...(contents === undefined ? {} : { contents }),
  });
}

const first = body("00000000-0000-4000-8000-000000000911", "Hello");
const second = body("00000000-0000-4000-8000-000000000912", ", world");

function appendedFrame(
  sequence: number,
  response: FolderlessContentBody,
  contents?: ReadonlyArray<FolderlessContentBody>,
): FolderlessThreadEventFrame {
  return decodeFolderlessThreadEventFrame({
    threadId,
    sequence,
    event: {
      kind: "attempt-response-appended",
      threadId,
      turnId,
      attemptId: "00000000-0000-4000-8000-000000000903",
      responseRef: reference(response),
      updatedAt: "2026-07-19T12:00:01.000Z",
    },
    ...(contents === undefined ? {} : { contents }),
  });
}

function toolStepFrame(
  sequence: number,
  change: {
    readonly toolStep?: Record<string, unknown>;
    readonly toolStepsTruncated?: true;
    readonly reasoningMs?: number;
  },
): FolderlessThreadEventFrame {
  return decodeFolderlessThreadEventFrame({
    threadId,
    sequence,
    event: {
      kind: "attempt-tool-step",
      threadId,
      turnId,
      attemptId: "00000000-0000-4000-8000-000000000903",
      ...change,
      updatedAt: "2026-07-19T12:00:02.000Z",
    },
  });
}

describe("applyFolderlessAttemptFrame", () => {
  it("restates the attempt's reasoning total and keeps a step's measured bounds", () => {
    const current = view([attempt("streaming", [first])], [first]);
    const next = applyFolderlessAttemptFrame(
      current,
      toolStepFrame(5, {
        toolStep: {
          toolCallId: "call-1",
          toolName: "Web search",
          state: "completed",
          timing: {
            startedAt: "2026-07-19T12:00:00.000Z",
            endedAt: "2026-07-19T12:00:02.000Z",
            approvalWaitMs: 500,
          },
        },
        reasoningMs: 4_000,
      }),
    );
    const nextAttempt = next?.turns[0]?.attempts[0];
    expect(nextAttempt?.reasoningMs).toBe(4_000);
    expect(nextAttempt?.toolSteps).toEqual([
      {
        toolCallId: "call-1",
        toolName: "Web search",
        state: "completed",
        timing: {
          startedAt: "2026-07-19T12:00:00.000Z",
          endedAt: "2026-07-19T12:00:02.000Z",
          approvalWaitMs: 500,
        },
      },
    ]);
    // A later frame without the field leaves the measured total alone.
    const later = applyFolderlessAttemptFrame(
      next ?? current,
      toolStepFrame(6, {
        toolStep: { toolCallId: "call-2", toolName: "Fetch", state: "started" },
      }),
    );
    expect(later?.turns[0]?.attempts[0]?.reasoningMs).toBe(4_000);
  });

  it("puts a streamed tool step on its attempt by tool call id, without asking for the thread", () => {
    const current = view([attempt("streaming", [first])], [first]);
    const started = applyFolderlessAttemptFrame(
      current,
      toolStepFrame(5, {
        toolStep: { toolCallId: "call-1", toolName: "Web search", state: "started" },
      }),
    );
    expect(started?.lastSequence).toBe(5);
    expect(started?.turns[0]?.attempts[0]?.toolSteps).toEqual([
      { toolCallId: "call-1", toolName: "Web search", state: "started" },
    ]);
    const second = applyFolderlessAttemptFrame(
      started,
      toolStepFrame(6, {
        toolStep: { toolCallId: "call-2", toolName: "Fetch page", state: "started" },
      }),
    );
    const done = applyFolderlessAttemptFrame(
      second,
      toolStepFrame(7, {
        toolStep: {
          toolCallId: "call-1",
          toolName: "Web search",
          state: "completed",
          summary: "3 results",
        },
        toolStepsTruncated: true,
      }),
    );
    expect(done?.turns[0]?.attempts[0]?.toolSteps?.map((step) => step.state)).toEqual([
      "completed",
      "started",
    ]);
    expect(done?.turns[0]?.attempts[0]?.toolStepsTruncated).toBe(true);
    expect(done?.turns[0]?.attempts[0]?.responseRefs).toHaveLength(1);
    // A frame the view already covers changes nothing.
    expect(
      applyFolderlessAttemptFrame(
        done,
        toolStepFrame(6, {
          toolStep: { toolCallId: "call-2", toolName: "Fetch page", state: "started" },
        }),
      ),
    ).toBe(done);
  });

  it("grows a streaming reply from the body its frame carries", () => {
    const current = view([attempt("streaming", [first])], [first]);
    const grown = applyFolderlessAttemptFrame(
      current,
      frame(5, attempt("streaming", [first, second]), [second]),
    );
    expect(grown?.lastSequence).toBe(5);
    expect(grown?.turns[0]?.attempts[0]?.responseRefs).toHaveLength(2);
    expect(grown?.contents.map((content) => content.body)).toEqual(["?", "Hello", ", world"]);
  });

  it("asks for the thread when a frame lacks a body the attempt now references", () => {
    const current = view([attempt("streaming", [first])], [first]);
    expect(
      applyFolderlessAttemptFrame(current, frame(5, attempt("streaming", [first, second]))),
    ).toBeUndefined();
  });

  it("asks for the thread once the attempt settles, and for a turn it has not seen", () => {
    const current = view([attempt("streaming", [first])], [first]);
    expect(
      applyFolderlessAttemptFrame(
        current,
        frame(5, attempt("completed", [first, second]), [second]),
      ),
    ).toBeUndefined();
    const elsewhere = attempt("streaming", [first, second], "00000000-0000-4000-8000-000000000999");
    expect(applyFolderlessAttemptFrame(current, frame(5, elsewhere, [second]))).toBeUndefined();
  });

  it("grows a streaming reply from the reference an appended frame carries", () => {
    const current = view([attempt("streaming", [first])], [first]);
    const grown = applyFolderlessAttemptFrame(current, appendedFrame(5, second, [second]));
    expect(grown?.lastSequence).toBe(5);
    const streamed = grown?.turns[0]?.attempts[0];
    expect(streamed?.responseRefs.map((entry) => String(entry.contentId))).toEqual([
      String(first.contentId),
      String(second.contentId),
    ]);
    expect(streamed?.updatedAt).toBe("2026-07-19T12:00:01.000Z");
    expect(grown?.contents.map((content) => content.body)).toEqual(["?", "Hello", ", world"]);
  });

  it("asks for the thread when an appended frame does not carry the appended body", () => {
    const current = view([attempt("streaming", [first])], [first]);
    expect(applyFolderlessAttemptFrame(current, appendedFrame(5, second))).toBeUndefined();
  });

  it("replays an appended frame without duplicating its reference", () => {
    const current = view([attempt("streaming", [first, second])], [first, second]);
    expect(applyFolderlessAttemptFrame(current, appendedFrame(5, second, [second]))).toBe(current);
  });

  it("leaves a reply alone when an appended frame names a reference a refreshed snapshot already holds", () => {
    const third = body("00000000-0000-4000-8000-000000000913", "!");
    const refreshed = view(
      [attempt("streaming", [first, second, third])],
      [first, second, third],
      30,
    );
    expect(applyFolderlessAttemptFrame(refreshed, appendedFrame(20, second, [second]))).toBe(
      refreshed,
    );
    expect(applyFolderlessAttemptFrame(refreshed, appendedFrame(40, second, [second]))).toBe(
      refreshed,
    );
  });
});
