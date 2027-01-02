import { decodeThreadId } from "@octant/contracts/thread-id";
import {
  decodeFolderlessAttempt,
  decodeThreadWithoutFolder,
  decodeFolderlessTurnId,
  decodeFolderlessAttemptId,
  decodeFolderlessContentId,
  decodeFolderlessSubmissionId,
  decodeFolderlessAttachmentId,
  type ThreadWithoutFolder,
  type FolderlessAttempt,
  type FolderlessTurn,
  type FolderlessContentReference,
} from "@octant/contracts/folderless-threads";
import { decodeContextManifestId } from "@octant/contracts/context";
import type { AggregateVersion, UtcTimestamp } from "@octant/contracts/events";
import {
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeProviderResumeCursor,
  decodeProviderSessionId,
} from "@octant/contracts/providers";
import { describe, expect, it } from "vitest";
import {
  FolderlessThreadPolicyRejected,
  activeFolderlessTurns,
  folderlessAttemptAnswered,
  folderlessTurnAnsweredAttempt,
  answerFolderlessTurnQuestion,
  archiveFolderlessThread,
  beginFolderlessTurn,
  beginToolsOffThreadTurn,
  canonicalizeModelOptionValues,
  changeFolderlessProvider,
  selectedModelOptionValue,
  changeFolderlessResearch,
  folderlessTurnsRemovedByRewind,
  folderlessTurnMessageWithSteered,
  folderlessTurnRunning,
  folderlessTurnsThrough,
  createFolderlessThread,
  requestFolderlessThreadDeletion,
  resumeFolderlessTurn,
  retryFolderlessTurn,
  standingAttemptOutcome,
  transitionFolderlessAttempt,
  unsupportedModelOptionValues,
  withModelOptionValue,
} from "./folderlessThreadPolicy";

const ids = {
  thread: decodeThreadId("11111111-1111-4111-8111-111111111111"),
  turn: decodeFolderlessTurnId("22222222-2222-4222-8222-222222222222"),
  attempt: decodeFolderlessAttemptId("33333333-3333-4333-8333-333333333333"),
  newAttempt: decodeFolderlessAttemptId("44444444-4444-4444-8444-444444444444"),
  content: decodeFolderlessContentId("55555555-5555-4555-8555-555555555555"),
  attachment: decodeFolderlessAttachmentId("66666666-6666-4666-8666-666666666666"),
  provider: decodeProviderInstanceId("77777777-7777-4777-8777-777777777777"),
  newProvider: decodeProviderInstanceId("88888888-8888-4888-8888-888888888888"),
  model: decodeProviderModelId("model-a"),
  newModel: decodeProviderModelId("model-b"),
  session: decodeProviderSessionId("99999999-9999-4999-8999-999999999999"),
  newSession: decodeProviderSessionId("00000000-0000-4000-8000-000000000000"),
  context: decodeContextManifestId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
  newContext: decodeContextManifestId("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
  question: "question-1",
  resumeCursor: decodeProviderResumeCursor({
    driverKind: "openai-compatible",
    value: "opaque-session-reference",
  }),
} as const;

const now = "2026-07-19T10:00:00.000Z" as UtcTimestamp;
const later = "2026-07-19T11:00:00.000Z" as UtcTimestamp;

const userMessageRef: FolderlessContentReference = {
  contentId: ids.content,
  digest: "a".repeat(64),
  byteLength: 12,
};

function makeThread(overrides: Partial<ThreadWithoutFolder> = {}): ThreadWithoutFolder {
  return decodeThreadWithoutFolder({
    id: ids.thread,
    title: "Test thread",
    lifecycle: "active",
    providerInstanceId: ids.provider,
    modelId: ids.model,
    researchEnabled: false,
    researchRouting: "automatic",
    personalityInstructions: "Be calm.",
    version: 1 as AggregateVersion,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

function makeAttempt(
  outcome: FolderlessAttempt["outcome"],
  options: {
    readonly resumeCursor?: FolderlessAttempt["resumeCursor"];
    readonly pendingQuestion?: FolderlessAttempt["pendingQuestion"];
    readonly usageLimit?: FolderlessAttempt["usageLimit"];
  } = {},
): FolderlessAttempt {
  return decodeFolderlessAttempt({
    id: ids.attempt,
    turnId: ids.turn,
    threadId: ids.thread,
    providerInstanceId: ids.provider,
    providerSessionId: ids.session,
    modelId: ids.model,
    contextManifestId: ids.context,
    outcome,
    responseRefs: [],
    citationIds: [],
    ...(options.resumeCursor === undefined ? {} : { resumeCursor: options.resumeCursor }),
    ...(options.pendingQuestion === undefined ? {} : { pendingQuestion: options.pendingQuestion }),
    ...(options.usageLimit === undefined ? {} : { usageLimit: options.usageLimit }),
    createdAt: now,
    updatedAt: now,
  });
}

describe("text thread lifecycle", () => {
  it("keeps restricted turns out of provider changes, retries, resume and ordinary Chat", () => {
    const thread = makeThread({ toolsOff: true, restartContinuationOff: true });
    const input = {
      turnId: ids.turn,
      attemptId: ids.attempt,
      providerSessionId: ids.session,
      contextManifestId: ids.context,
      userMessageRef,
      submissionId: decodeFolderlessSubmissionId(ids.turn),
      sequence: 1,
      expectedVersion: thread.version,
      createdAt: now,
      attachmentIds: [ids.attachment],
      resumeCursor: ids.resumeCursor,
    };
    expect(() => beginFolderlessTurn(thread, input)).toThrow(FolderlessThreadPolicyRejected);
    expect(() => beginToolsOffThreadTurn(makeThread(), input)).toThrow(
      FolderlessThreadPolicyRejected,
    );
    const turn = beginToolsOffThreadTurn(thread, input);
    expect(turn.attachmentIds).toEqual([]);
    expect(turn.attempts[0]).not.toHaveProperty("resumeCursor");
    const change = { expectedVersion: thread.version, updatedAt: later };
    expect(() =>
      changeFolderlessProvider(thread, {
        ...change,
        providerInstanceId: ids.newProvider,
        modelId: ids.newModel,
      }),
    ).toThrow(FolderlessThreadPolicyRejected);
    expect(() =>
      changeFolderlessResearch(thread, {
        ...change,
        researchEnabled: true,
        researchRouting: "automatic",
      }),
    ).toThrow(FolderlessThreadPolicyRejected);
    const attempt = makeAttempt("interrupted", { resumeCursor: ids.resumeCursor });
    const retry = {
      ...input,
      newAttemptId: ids.newAttempt,
      newProviderSessionId: ids.newSession,
      newContextManifestId: ids.newContext,
    };
    expect(() => retryFolderlessTurn(thread, attempt, retry)).toThrow(
      FolderlessThreadPolicyRejected,
    );
    expect(() => resumeFolderlessTurn(thread, attempt, retry)).toThrow(
      FolderlessThreadPolicyRejected,
    );
  });

  it("creates an immutable active thread with version 1", () => {
    const thread = createFolderlessThread({
      id: ids.thread,
      title: "  New Chat  ",
      providerInstanceId: ids.provider,
      modelId: ids.model,
      researchEnabled: true,
      researchRouting: "automatic",
      personalityInstructions: "  Be helpful.  ",
      createdAt: now,
    });

    expect(thread).toMatchObject({
      id: ids.thread,
      title: "New Chat",
      lifecycle: "active",
      providerInstanceId: ids.provider,
      modelId: ids.model,
      researchEnabled: true,
      researchRouting: "automatic",
      personalityInstructions: "Be helpful.",
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
  });

  it("rejects empty titles and instructions when creating a thread", () => {
    expect(() =>
      createFolderlessThread({
        id: ids.thread,
        title: "   ",
        providerInstanceId: ids.provider,
        modelId: ids.model,
        researchEnabled: false,
        researchRouting: "automatic",
        personalityInstructions: "Be calm.",
        createdAt: now,
      }),
    ).toThrow(FolderlessThreadPolicyRejected);
  });

  it("rejects stale expected versions on mutating commands", () => {
    const thread = makeThread();
    const stale = { expectedVersion: 2 as AggregateVersion, updatedAt: later };
    expect(() =>
      changeFolderlessProvider(thread, {
        ...stale,
        providerInstanceId: ids.newProvider,
        modelId: ids.newModel,
      }),
    ).toThrow(FolderlessThreadPolicyRejected);
    expect(() =>
      changeFolderlessResearch(thread, {
        ...stale,
        researchEnabled: true,
        researchRouting: "searxng",
      }),
    ).toThrow(FolderlessThreadPolicyRejected);
    expect(() => archiveFolderlessThread(thread, stale)).toThrow(FolderlessThreadPolicyRejected);
    expect(() => requestFolderlessThreadDeletion(thread, stale)).toThrow(
      FolderlessThreadPolicyRejected,
    );
  });

  it("changes provider and model with a fresh version", () => {
    const original = makeThread();
    const updated = changeFolderlessProvider(original, {
      providerInstanceId: ids.newProvider,
      modelId: ids.newModel,
      expectedVersion: 1 as AggregateVersion,
      updatedAt: later,
    });

    expect(updated).toMatchObject({
      providerInstanceId: ids.newProvider,
      modelId: ids.newModel,
      version: 2,
      updatedAt: later,
    });
    expect(original).toMatchObject({
      providerInstanceId: ids.provider,
      modelId: ids.model,
      version: 1,
    });
  });

  it("keeps only model option values the selected model declares and rejects undeclared ones", () => {
    const original = makeThread();
    const effortOptions = [
      { id: "effort", displayName: "Effort", kind: "selection" as const, values: ["low", "high"] },
    ] as const;
    const withEffort = changeFolderlessProvider(original, {
      providerInstanceId: ids.provider,
      modelId: ids.model,
      expectedVersion: 1 as AggregateVersion,
      updatedAt: later,
      modelOptions: effortOptions,
      modelOptionValues: { effort: "high" },
    });
    expect(withEffort.modelOptionValues).toEqual({ effort: "high" });

    // Switching models without an explicit payload carries over only values
    // the new model still declares.
    const switched = changeFolderlessProvider(withEffort, {
      providerInstanceId: ids.newProvider,
      modelId: ids.newModel,
      expectedVersion: 2 as AggregateVersion,
      updatedAt: later,
      modelOptions: [
        { id: "reasoning", displayName: "Reasoning", kind: "selection", values: ["low"] },
      ],
    });
    expect(switched.modelOptionValues).toBeUndefined();
    const kept = changeFolderlessProvider(withEffort, {
      providerInstanceId: ids.provider,
      modelId: ids.newModel,
      expectedVersion: 2 as AggregateVersion,
      updatedAt: later,
      modelOptions: effortOptions,
    });
    expect(kept.modelOptionValues).toEqual({ effort: "high" });

    // Explicit empty clears; explicit undeclared option or value is rejected.
    const cleared = changeFolderlessProvider(withEffort, {
      providerInstanceId: ids.provider,
      modelId: ids.model,
      expectedVersion: 2 as AggregateVersion,
      updatedAt: later,
      modelOptions: effortOptions,
      modelOptionValues: {},
    });
    expect(cleared.modelOptionValues).toBeUndefined();
    for (const modelOptionValues of [{ effort: "max" }, { speed: "fast" }]) {
      expect(() =>
        changeFolderlessProvider(original, {
          providerInstanceId: ids.provider,
          modelId: ids.model,
          expectedVersion: 1 as AggregateVersion,
          updatedAt: later,
          modelOptions: effortOptions,
          modelOptionValues,
        }),
      ).toThrow(FolderlessThreadPolicyRejected);
    }
  });

  it("changes research settings with a fresh version", () => {
    const original = makeThread();
    const updated = changeFolderlessResearch(original, {
      researchEnabled: true,
      researchRouting: "searxng",
      expectedVersion: 1 as AggregateVersion,
      updatedAt: later,
    });

    expect(updated).toMatchObject({
      researchEnabled: true,
      researchRouting: "searxng",
      version: 2,
      updatedAt: later,
    });
    expect(original.researchRouting).toBe("automatic");
  });

  it("archives an active thread and rejects re-archiving", () => {
    const active = makeThread();
    const archived = archiveFolderlessThread(active, {
      expectedVersion: 1 as AggregateVersion,
      updatedAt: later,
    });
    expect(archived.lifecycle).toBe("archived");
    expect(archived.version).toBe(2);

    expect(() =>
      archiveFolderlessThread(archived, {
        expectedVersion: 2 as AggregateVersion,
        updatedAt: later,
      }),
    ).toThrow(FolderlessThreadPolicyRejected);
  });

  it("requests explicit deletion and rejects repeated deletion requests", () => {
    const active = makeThread();
    const deleting = requestFolderlessThreadDeletion(active, {
      expectedVersion: 1 as AggregateVersion,
      updatedAt: later,
    });
    expect(deleting.lifecycle).toBe("deleting");
    expect(deleting.version).toBe(2);

    expect(() =>
      requestFolderlessThreadDeletion(deleting, {
        expectedVersion: 2 as AggregateVersion,
        updatedAt: later,
      }),
    ).toThrow(FolderlessThreadPolicyRejected);
  });
});

describe("chat turn and attempt policy", () => {
  it("begins a turn using the sticky thread provider and a queued attempt", () => {
    const thread = makeThread();
    const turn = beginFolderlessTurn(thread, {
      turnId: ids.turn,
      attemptId: ids.attempt,
      providerSessionId: ids.session,
      contextManifestId: ids.context,
      userMessageRef,
      attachmentIds: [ids.attachment],
      sequence: 1 as FolderlessTurn["sequence"],
      expectedVersion: 1 as AggregateVersion,
      createdAt: now,
    });

    expect(turn).toMatchObject({
      id: ids.turn,
      threadId: ids.thread,
      sequence: 1,
      userMessageRef,
    });
    expect(turn.attachmentIds).toEqual([ids.attachment]);
    expect(turn.attempts).toHaveLength(1);
    expect(turn.attempts[0]).toMatchObject({
      id: ids.attempt,
      providerInstanceId: ids.provider,
      modelId: ids.model,
      providerSessionId: ids.session,
      contextManifestId: ids.context,
      outcome: "queued",
      responseRefs: [],
      citationIds: [],
    });
    expect(turn.attempts[0]!.usage).toBeUndefined();
  });

  it("rejects beginning a turn on a non-active or deleting thread", () => {
    const archived = makeThread({ lifecycle: "archived" });
    const deleting = makeThread({ lifecycle: "deleting" });
    const input = {
      turnId: ids.turn,
      attemptId: ids.attempt,
      providerSessionId: ids.session,
      contextManifestId: ids.context,
      userMessageRef,
      sequence: 1 as FolderlessTurn["sequence"],
      expectedVersion: 1 as AggregateVersion,
      createdAt: now,
    };
    expect(() => beginFolderlessTurn(archived, input)).toThrow(FolderlessThreadPolicyRejected);
    expect(() => beginFolderlessTurn(deleting, input)).toThrow(FolderlessThreadPolicyRejected);
  });

  it("rejects retry for cancelled, queued, and streaming attempts", () => {
    const thread = makeThread();
    const baseRetryInput = {
      turnId: ids.turn,
      attemptId: ids.attempt,
      newAttemptId: ids.newAttempt,
      newProviderSessionId: ids.newSession,
      newContextManifestId: ids.newContext,
      expectedVersion: 1 as AggregateVersion,
      createdAt: now,
    };

    for (const outcome of ["cancelled", "queued", "streaming"] as const) {
      const attempt = makeAttempt(outcome);
      expect(() => retryFolderlessTurn(thread, attempt, baseRetryInput)).toThrow(
        FolderlessThreadPolicyRejected,
      );
    }
  });

  it("allows retry for failed, interrupted, and completed attempts", () => {
    const thread = makeThread();
    const retryInput = {
      turnId: ids.turn,
      attemptId: ids.attempt,
      newAttemptId: ids.newAttempt,
      newProviderSessionId: ids.newSession,
      newContextManifestId: ids.newContext,
      expectedVersion: 1 as AggregateVersion,
      createdAt: now,
    };

    for (const outcome of ["failed", "interrupted", "completed"] as const) {
      const attempt = makeAttempt(outcome);
      const retried = retryFolderlessTurn(thread, attempt, retryInput);
      expect(retried.outcome).toBe("queued");
      expect(retried.id).toBe(ids.newAttempt);
      expect(retried.providerInstanceId).toBe(ids.provider);
      expect(retried.modelId).toBe(ids.model);
      expect(retried.providerSessionId).toBe(ids.newSession);
      expect(retried.contextManifestId).toBe(ids.newContext);
      expect(retried.responseRefs).toEqual([]);
      expect(retried.citationIds).toEqual([]);
      expect(retried.usage).toBeUndefined();
    }
  });

  it("allows retry for a waiting attempt parked on a provider-reported limit", () => {
    const thread = makeThread();
    const retryInput = {
      turnId: ids.turn,
      attemptId: ids.attempt,
      newAttemptId: ids.newAttempt,
      newProviderSessionId: ids.newSession,
      newContextManifestId: ids.newContext,
      expectedVersion: 1 as AggregateVersion,
      createdAt: now,
    };

    const parked = makeAttempt("waiting", { usageLimit: { kind: "exhausted" } });
    const retried = retryFolderlessTurn(thread, parked, retryInput);
    expect(retried.outcome).toBe("queued");
    expect(retried.id).toBe(ids.newAttempt);
    expect(retried.providerSessionId).toBe(ids.newSession);
    expect(retried.usageLimit).toBeUndefined();
  });

  it("reads a reply that waits on nothing as failed, and lets it run again", () => {
    const abandoned = makeAttempt("waiting");
    const asking = makeAttempt("waiting", {
      pendingQuestion: { requestId: ids.question, prompt: "Proceed?", options: [] },
    });
    const limited = makeAttempt("waiting", { usageLimit: { kind: "exhausted" } });
    expect([abandoned, asking, limited].map(standingAttemptOutcome)).toEqual([
      "failed",
      "waiting",
      "waiting",
    ]);
    const retryInput = {
      turnId: ids.turn,
      attemptId: ids.attempt,
      newAttemptId: ids.newAttempt,
      newProviderSessionId: ids.newSession,
      newContextManifestId: ids.newContext,
      expectedVersion: 1 as AggregateVersion,
      createdAt: now,
    };
    expect(retryFolderlessTurn(makeThread(), abandoned, retryInput).outcome).toBe("queued");
    expect(() => retryFolderlessTurn(makeThread(), asking, retryInput)).toThrow("waiting");
  });

  it("keeps the newest completed attempt as the answer a turn carries onward", () => {
    const completed: { readonly outcome: string } = { outcome: "completed" };
    const replaced: { readonly outcome: string } = { outcome: "completed" };
    const failed: { readonly outcome: string } = { outcome: "failed" };
    expect(folderlessTurnAnsweredAttempt({ attempts: [failed, completed] })).toBe(completed);
    expect(folderlessTurnAnsweredAttempt({ attempts: [replaced, completed] })).toBe(completed);
    expect(folderlessTurnAnsweredAttempt({ attempts: [completed, replaced] })).toBe(replaced);
    expect(folderlessTurnAnsweredAttempt({ attempts: [failed] })).toBeUndefined();
    expect(folderlessTurnAnsweredAttempt({ attempts: [] })).toBeUndefined();
  });

  it("answers an open question and puts the attempt back to work", () => {
    const attempt = makeAttempt("waiting", {
      pendingQuestion: {
        requestId: ids.question,
        prompt: "Proceed?",
        options: [{ label: "Yes" }, { label: "No" }],
        questionIndex: 2,
        questionCount: 2,
      },
    });
    const answered = answerFolderlessTurnQuestion(attempt, {
      turnId: ids.turn,
      attemptId: ids.attempt,
      requestId: ids.question,
      answer: "Yes",
      answeredAt: later,
    });
    expect(answered.outcome).toBe("streaming");
    expect(answered.pendingQuestion).toBeUndefined();
    expect(answered.answeredQuestions).toEqual([
      {
        requestId: ids.question,
        prompt: "Proceed?",
        options: [{ label: "Yes" }, { label: "No" }],
        questionIndex: 2,
        questionCount: 2,
        answer: "Yes",
        answeredAt: later,
      },
    ]);
  });

  it("refuses an answer that names no open question", () => {
    const waiting = makeAttempt("waiting", {
      pendingQuestion: {
        requestId: ids.question,
        prompt: "Proceed?",
        options: [{ label: "Yes" }],
      },
    });
    const silent = makeAttempt("waiting");
    const completed = makeAttempt("completed", {
      pendingQuestion: {
        requestId: ids.question,
        prompt: "Proceed?",
        options: [{ label: "Yes" }],
      },
    });
    for (const attempt of [waiting, completed, silent]) {
      expect(() =>
        answerFolderlessTurnQuestion(attempt, {
          turnId: ids.turn,
          attemptId: ids.attempt,
          requestId: "another-question",
          answer: "Yes",
          answeredAt: later,
        }),
      ).toThrow(FolderlessThreadPolicyRejected);
    }
  });

  it("rejects invalid attempt transitions", () => {
    const terminal = ["completed", "failed", "cancelled"] as const;
    const invalidTargets = ["queued", "streaming", "waiting", "completed"] as const;
    for (const from of terminal) {
      for (const to of invalidTargets) {
        expect(() =>
          transitionFolderlessAttempt(makeAttempt(from), {
            outcome: to,
            updatedAt: later,
          }),
        ).toThrow(FolderlessThreadPolicyRejected);
      }
    }

    expect(() =>
      transitionFolderlessAttempt(makeAttempt("queued"), { outcome: "queued", updatedAt: later }),
    ).toThrow(FolderlessThreadPolicyRejected);
    expect(() =>
      transitionFolderlessAttempt(makeAttempt("streaming"), {
        outcome: "queued",
        updatedAt: later,
      }),
    ).toThrow(FolderlessThreadPolicyRejected);
    expect(() =>
      transitionFolderlessAttempt(makeAttempt("interrupted"), {
        outcome: "completed",
        updatedAt: later,
      }),
    ).toThrow(FolderlessThreadPolicyRejected);
  });

  it("allows valid attempt transitions", () => {
    const queued = makeAttempt("queued");
    const streaming = transitionFolderlessAttempt(queued, {
      outcome: "streaming",
      updatedAt: later,
    });
    expect(streaming.outcome).toBe("streaming");
    expect(streaming.updatedAt).toBe(later);

    const completed = transitionFolderlessAttempt(streaming, {
      outcome: "completed",
      updatedAt: later,
    });
    expect(completed.outcome).toBe("completed");

    const streaming2 = transitionFolderlessAttempt(makeAttempt("queued"), {
      outcome: "streaming",
      updatedAt: later,
    });
    const failed = transitionFolderlessAttempt(streaming2, { outcome: "failed", updatedAt: later });
    expect(failed.outcome).toBe("failed");

    const waiting = transitionFolderlessAttempt(makeAttempt("queued"), {
      outcome: "waiting",
      updatedAt: later,
    });
    const resumed = transitionFolderlessAttempt(waiting, {
      outcome: "streaming",
      updatedAt: later,
    });
    expect(resumed.outcome).toBe("streaming");
    const interrupted = transitionFolderlessAttempt(waiting, {
      outcome: "interrupted",
      updatedAt: later,
    });
    expect(interrupted.outcome).toBe("interrupted");
  });

  it("drops an open question when the attempt reaches a terminal outcome", () => {
    const waiting = makeAttempt("waiting", {
      pendingQuestion: { requestId: "q-1", prompt: "Proceed?", options: [] },
    });
    const resumed = transitionFolderlessAttempt(waiting, {
      outcome: "streaming",
      updatedAt: later,
    });
    expect(resumed.pendingQuestion?.requestId).toBe("q-1");

    const interrupted = transitionFolderlessAttempt(waiting, {
      outcome: "interrupted",
      updatedAt: later,
      failure: { code: "unavailable" as never },
    });
    expect(interrupted.pendingQuestion).toBeUndefined();

    const cancelled = transitionFolderlessAttempt(waiting, {
      outcome: "cancelled",
      updatedAt: later,
    });
    expect(cancelled.pendingQuestion).toBeUndefined();
  });

  it("drops a retry wait when the attempt fails, is cancelled, or completes", () => {
    const retrying = decodeFolderlessAttempt({
      ...makeAttempt("streaming"),
      harnessRetry: {
        attempt: 5,
        maxAttempts: 5,
        delayMs: 4_000,
        reason: "unavailable",
        announcedAt: now,
      },
    });
    const failed = transitionFolderlessAttempt(retrying, {
      outcome: "failed",
      updatedAt: later,
      failure: { code: "unavailable" as never },
    });
    const cancelled = transitionFolderlessAttempt(retrying, {
      outcome: "cancelled",
      updatedAt: later,
    });
    const completed = transitionFolderlessAttempt(retrying, {
      outcome: "completed",
      updatedAt: later,
    });

    expect(failed.harnessRetry).toBeUndefined();
    expect(cancelled.harnessRetry).toBeUndefined();
    expect(completed.harnessRetry).toBeUndefined();
  });

  it("carries a usage-limit fact onto the parked attempt and drops it when the turn resumes", () => {
    const limited = transitionFolderlessAttempt(makeAttempt("streaming"), {
      outcome: "waiting",
      updatedAt: later,
      usageLimit: { kind: "exhausted" },
    });
    expect(limited.usageLimit).toEqual({ kind: "exhausted" });

    const resumed = transitionFolderlessAttempt(limited, {
      outcome: "streaming",
      updatedAt: later,
    });
    expect(resumed.usageLimit).toBeUndefined();
  });

  it("lets a later failure supersede a parked limit fact", () => {
    const limited = transitionFolderlessAttempt(makeAttempt("streaming"), {
      outcome: "waiting",
      updatedAt: later,
      usageLimit: { kind: "temporary", resetsAt: "2026-07-15T12:00:00.000Z" as UtcTimestamp },
    });
    const failed = transitionFolderlessAttempt(limited, {
      outcome: "failed",
      updatedAt: later,
      failure: { code: "protocol" as never },
    });
    expect(failed.usageLimit).toBeUndefined();
    expect(failed.failure).toEqual({ code: "protocol" });
  });

  it("carries a typed failure onto terminal attempts and refuses one on live outcomes", () => {
    const failed = transitionFolderlessAttempt(makeAttempt("streaming"), {
      outcome: "failed",
      updatedAt: later,
      failure: { code: "timed-out" as never },
    });
    expect(failed.failure).toEqual({ code: "timed-out" });

    expect(() =>
      transitionFolderlessAttempt(makeAttempt("queued"), {
        outcome: "streaming",
        updatedAt: later,
        failure: { code: "timed-out" as never },
      }),
    ).toThrow(FolderlessThreadPolicyRejected);
    expect(() =>
      transitionFolderlessAttempt(makeAttempt("streaming"), {
        outcome: "completed",
        updatedAt: later,
        failure: { code: "timed-out" as never },
      }),
    ).toThrow(FolderlessThreadPolicyRejected);
    expect(() =>
      transitionFolderlessAttempt(makeAttempt("streaming"), {
        outcome: "cancelled",
        updatedAt: later,
        failure: { code: "timed-out" as never },
      }),
    ).toThrow(FolderlessThreadPolicyRejected);
  });

  it("rejects resume for non-resumable outcomes and preserves session identity for resumable ones", () => {
    const thread = makeThread();
    const baseResumeInput = {
      turnId: ids.turn,
      attemptId: ids.attempt,
      newAttemptId: ids.newAttempt,
      newContextManifestId: ids.newContext,
      expectedVersion: 1 as AggregateVersion,
      createdAt: now,
    };

    for (const outcome of ["completed", "failed", "cancelled", "queued", "streaming"] as const) {
      const attempt = makeAttempt(outcome, { resumeCursor: ids.resumeCursor });
      expect(() => resumeFolderlessTurn(thread, attempt, baseResumeInput)).toThrow(
        FolderlessThreadPolicyRejected,
      );
    }
  });

  it("rejects resume when the attempt has no provider resume cursor", () => {
    const thread = makeThread();
    for (const outcome of ["waiting", "interrupted"] as const) {
      const attempt = makeAttempt(outcome);
      expect(() =>
        resumeFolderlessTurn(thread, attempt, {
          turnId: ids.turn,
          attemptId: ids.attempt,
          newAttemptId: ids.newAttempt,
          newContextManifestId: ids.newContext,
          expectedVersion: 1 as AggregateVersion,
          createdAt: now,
        }),
      ).toThrow(FolderlessThreadPolicyRejected);
    }
  });

  it("resumes waiting and interrupted attempts preserving the exact provider session id and resume cursor", () => {
    const thread = makeThread();
    const resumeInput = {
      turnId: ids.turn,
      attemptId: ids.attempt,
      newAttemptId: ids.newAttempt,
      newContextManifestId: ids.newContext,
      expectedVersion: 1 as AggregateVersion,
      createdAt: now,
    };

    for (const outcome of ["waiting", "interrupted"] as const) {
      const attempt = makeAttempt(outcome, { resumeCursor: ids.resumeCursor });
      const resumed = resumeFolderlessTurn(thread, attempt, resumeInput);
      expect(resumed.outcome).toBe("queued");
      expect(resumed.id).toBe(ids.newAttempt);
      expect(resumed.providerInstanceId).toBe(ids.provider);
      expect(resumed.modelId).toBe(ids.model);
      expect(resumed.providerSessionId).toBe(ids.session);
      expect(resumed.resumeCursor).toEqual(ids.resumeCursor);
      expect(resumed.contextManifestId).toBe(ids.newContext);
      expect(resumed.responseRefs).toEqual([]);
      expect(resumed.citationIds).toEqual([]);
      expect(resumed.usage).toBeUndefined();
    }
  });

  it("rejects resume with stale thread version or mismatched attempt identity", () => {
    const thread = makeThread();
    const attempt = makeAttempt("interrupted", { resumeCursor: ids.resumeCursor });
    expect(() =>
      resumeFolderlessTurn(thread, attempt, {
        turnId: ids.turn,
        attemptId: ids.attempt,
        newAttemptId: ids.newAttempt,
        newContextManifestId: ids.newContext,
        expectedVersion: 2 as AggregateVersion,
        createdAt: now,
      }),
    ).toThrow(FolderlessThreadPolicyRejected);
    expect(() =>
      resumeFolderlessTurn(thread, attempt, {
        turnId: ids.turn,
        attemptId: ids.newAttempt,
        newAttemptId: ids.newAttempt,
        newContextManifestId: ids.newContext,
        expectedVersion: 1 as AggregateVersion,
        createdAt: now,
      }),
    ).toThrow(FolderlessThreadPolicyRejected);
  });
});

describe("activeFolderlessTurns", () => {
  const turn = (id: string, supersedes?: string, rewound?: true) => ({
    id,
    ...(supersedes === undefined ? {} : { supersedes }),
    ...(rewound === undefined ? {} : { rewound }),
  });

  it("leaves out rewound turns, and a rewound edit does not bring back the turn it replaced", () => {
    expect(
      activeFolderlessTurns([
        turn("a"),
        turn("b", undefined, true),
        turn("c", undefined, true),
      ]).map((entry) => entry.id),
    ).toEqual(["a"]);
    const edited = [turn("a"), turn("b"), turn("c", "b", true)];
    expect(activeFolderlessTurns(edited).map((entry) => entry.id)).toEqual(["a"]);
    // A turn sent after the rewind is the thread's own again.
    expect(activeFolderlessTurns([...edited, turn("d")]).map((entry) => entry.id)).toEqual([
      "a",
      "d",
    ]);
  });

  it("names the turns a rewind removes, or nothing for a turn outside the conversation", () => {
    const turns = [turn("a"), turn("b"), turn("c", "b"), turn("d")];
    expect(folderlessTurnsRemovedByRewind(turns, "c" as never)?.map((entry) => entry.id)).toEqual([
      "c",
      "d",
    ]);
    expect(folderlessTurnsRemovedByRewind(turns, "b" as never)).toBeUndefined();
    expect(
      folderlessTurnsRemovedByRewind([turn("a"), turn("b", undefined, true)], "b" as never),
    ).toBeUndefined();
  });

  it("drops a superseded turn and everything that followed it", () => {
    const turns = [turn("a"), turn("b"), turn("c"), turn("d", "b")];
    expect(activeFolderlessTurns(turns).map((entry) => entry.id)).toEqual(["a", "d"]);
    expect(folderlessTurnsThrough(turns, decodeFolderlessTurnId(ids.turn))).toBeUndefined();
  });

  it("keeps chained revisions consistent and ignores a marker naming an inactive turn", () => {
    // Revising the same message twice, then revising the revision.
    const turns = [turn("a"), turn("b"), turn("c", "b"), turn("d", "c")];
    expect(activeFolderlessTurns(turns).map((entry) => entry.id)).toEqual(["a", "d"]);
    // "b" is already inactive, so replaying its marker changes nothing.
    expect(activeFolderlessTurns([...turns, turn("e", "b")]).map((entry) => entry.id)).toEqual([
      "a",
      "d",
      "e",
    ]);
  });

  it("returns the active conversation through a turn, or nothing for a superseded one", () => {
    const turns = [turn("a"), turn("b"), turn("c", "b")];
    expect(folderlessTurnsThrough(turns, "a" as never)?.map((entry) => entry.id)).toEqual(["a"]);
    expect(folderlessTurnsThrough(turns, "c" as never)?.map((entry) => entry.id)).toEqual([
      "a",
      "c",
    ]);
    expect(folderlessTurnsThrough(turns, "b" as never)).toBeUndefined();
  });
});

describe("folderlessAttemptAnswered", () => {
  it("admits only the attempt that finished writing an answer", () => {
    expect(folderlessAttemptAnswered({ outcome: "completed" })).toBe(true);
    for (const outcome of [
      "queued",
      "streaming",
      "waiting",
      "interrupted",
      "failed",
      "cancelled",
    ]) {
      expect(folderlessAttemptAnswered({ outcome })).toBe(false);
    }
  });
});

describe("folderlessTurnMessageWithSteered", () => {
  it("joins a folderless turn's message and its steered messages as paragraphs in the order they were said", () => {
    const steered = ["second", "third"].map((body, index) => ({
      messageId: `00000000-0000-4000-8000-00000000000${index}`,
      body,
      steeredAt: "2026-12-13T10:00:00.000Z" as UtcTimestamp,
    }));
    expect(folderlessTurnMessageWithSteered("first", steered)).toBe("first\n\nsecond\n\nthird");
    expect(folderlessTurnMessageWithSteered("first", [])).toBe("first");
    expect(folderlessTurnMessageWithSteered("first", undefined)).toBe("first");
  });
});

describe("folderlessTurnRunning", () => {
  const turn = (id: string, outcomes: ReadonlyArray<string>, supersedes?: string) => ({
    id,
    ...(supersedes === undefined ? {} : { supersedes }),
    attempts: outcomes.map((outcome) => ({ outcome })),
  });

  it("finds the older turn whose retry is running, not the newest turn", () => {
    const turns = [
      turn("a", ["completed"]),
      turn("b", ["completed", "streaming"]),
      turn("c", ["completed"]),
    ];
    expect(folderlessTurnRunning(turns)?.id).toBe("b");
  });

  it("falls back to the newest active turn when no attempt is running", () => {
    const turns = [turn("a", ["completed"]), turn("b", ["failed"]), turn("c", ["completed"], "b")];
    expect(folderlessTurnRunning(turns)?.id).toBe("c");
    expect(folderlessTurnRunning([])).toBeUndefined();
  });
});

describe("unsupportedModelOptionValues", () => {
  it("scopes legacy thinking <-> reasoning_effort compatibility strictly to Grok and canonicalizes updates", () => {
    const options = [
      {
        id: "reasoning_effort",
        displayName: "Reasoning Effort",
        kind: "selection" as const,
        values: ["low", "medium", "high"] as [string, ...string[]],
      },
    ];
    // Accepted for Grok, rejected for every other provider.
    expect(unsupportedModelOptionValues({ thinking: "high" }, options, "grok")).toEqual([]);
    expect(unsupportedModelOptionValues({ thinking: "high" }, options, "claude")).toEqual([
      { optionId: "thinking", value: "high" },
    ]);
    expect(unsupportedModelOptionValues({ thinking: "high" }, options)).toEqual([
      { optionId: "thinking", value: "high" },
    ]);
    expect(unsupportedModelOptionValues({ thinking: "ultra" }, options, "grok")).toEqual([
      { optionId: "reasoning_effort", value: "ultra" },
    ]);
    expect(unsupportedModelOptionValues({ thinking: "high" }, [], "grok")).toEqual([
      { optionId: "thinking", value: "high" },
    ]);

    // Changing or clearing effort on an upgraded Grok thread drops the obsolete key.
    expect(withModelOptionValue({ thinking: "high" }, "reasoning_effort", "low", "grok")).toEqual({
      reasoning_effort: "low",
    });
    expect(
      withModelOptionValue({ thinking: "high" }, "reasoning_effort", undefined, "grok"),
    ).toEqual({});
    // Non-Grok providers keep exact key semantics.
    expect(withModelOptionValue({ thinking: "high" }, "reasoning_effort", "low", "claude")).toEqual(
      { thinking: "high", reasoning_effort: "low" },
    );

    // Canonicalizing dual keys prefers the explicit active option value.
    expect(
      canonicalizeModelOptionValues({ thinking: "high", reasoning_effort: "low" }, options, "grok"),
    ).toEqual({ reasoning_effort: "low" });

    // Reading the selected value falls back to legacy `thinking` only for Grok.
    expect(selectedModelOptionValue({ thinking: "high" }, "reasoning_effort", "grok")).toBe("high");
    expect(
      selectedModelOptionValue(
        { thinking: "high", reasoning_effort: "low" },
        "reasoning_effort",
        "grok",
      ),
    ).toBe("low");
    expect(
      selectedModelOptionValue({ thinking: "high" }, "reasoning_effort", "claude"),
    ).toBeUndefined();
  });
});
