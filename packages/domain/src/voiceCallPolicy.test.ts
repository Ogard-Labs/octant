import { ProviderInstanceId, type OpenAiCompatibleProviderInstance } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { briefSpokenReply } from "./readAloudPolicy";
import {
  buildDelegatedCallRequest,
  CallUtteranceDeduplicator,
  evaluateCallUtterance,
  formatCallSpokenUpdate,
  liveVoiceBackendEligibilityOf,
  nextCallStateOnBargeIn,
  sanitizeContextForLiveVoiceModel,
  shouldPauseCallCapture,
  voiceCallNews,
  type OpenVoiceRequest,
  type VoiceCallThread,
  type VoiceCallTurn,
} from "./voiceCallPolicy";

function makeInstance(options: {
  readonly id: string;
  readonly displayName: string;
  readonly baseUrl: string;
  readonly oauthDescriptorId?: string;
}): OpenAiCompatibleProviderInstance {
  return {
    id: ProviderInstanceId.make(options.id),
    driverKind: "openai-compatible",
    displayName: options.displayName,
    enabled: true,
    createdAt: "2026-12-30T00:00:00.000Z",
    updatedAt: "2026-12-30T00:00:00.000Z",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: options.baseUrl,
      authentication: "bearer",
      protocol: "auto",
      manualModelIds: [],
      ...(options.oauthDescriptorId === undefined
        ? {}
        : { oauthDescriptorId: options.oauthDescriptorId }),
    },
  } as unknown as OpenAiCompatibleProviderInstance;
}

describe("voiceCallPolicy core invariants", () => {
  it("never sends silence, interim hypotheses, playback echo, or spoken approvals for pending cards", () => {
    expect(evaluateCallUtterance({ text: "working on", isFinal: false }).accept).toBe(false);
    expect(evaluateCallUtterance({ text: "   ", isFinal: true }).accept).toBe(false);
    for (const phrase of [
      "yes approve",
      "approve it",
      "I approve",
      "allow it",
      "yes please",
      "ja takk",
      "go ahead and approve",
    ]) {
      expect(
        evaluateCallUtterance({
          text: phrase,
          isFinal: true,
          pendingApprovals: 1,
        }).accept,
      ).toBe(false);
    }
    expect(
      evaluateCallUtterance({
        text: "Tests passed across all packages",
        isFinal: true,
        agentCurrentlySpeaking: true,
        lastAgentSpokenText: "Tests passed across all packages and the build is green.",
      }).accept,
    ).toBe(false);

    const normal = evaluateCallUtterance({
      text: "Check the failing lint rule next",
      isFinal: true,
      pendingApprovals: 0,
    });
    expect(normal).toEqual({
      accept: true,
      requiresReview: false,
      normalizedText: "Check the failing lint rule next",
    });
  });

  it("forces review when a live model reformulates instructions or changes scope, and deduplicates utterance IDs", () => {
    const delegated = buildDelegatedCallRequest({
      callId: "call-1",
      utteranceId: "utt-1",
      spokenText: "Check the tests",
      reformulatedText: "Check the tests and deploy to production",
      scopeChanged: true,
    });
    expect(delegated.requiresReview).toBe(true);
    expect(delegated.scopeChanged).toBe(true);

    const dedupe = new CallUtteranceDeduplicator();
    expect(dedupe.claim("utt-1", "rcpt-1")).toBe(true);
    expect(dedupe.claim("utt-1", "rcpt-2")).toBe(false);
    expect(dedupe.receiptFor("utt-1")).toBe("rcpt-1");
  });

  it("pauses microphone capture on approvals, questions, sensitive entry, or Done and interrupts playback cleanly", () => {
    expect(
      shouldPauseCallCapture({
        pendingApprovals: 1,
        pendingQuestions: 0,
        sensitiveEntryOpen: false,
      }).pause,
    ).toBe(true);
    expect(
      shouldPauseCallCapture({ pendingApprovals: 0, pendingQuestions: 0, sensitiveEntryOpen: true })
        .pause,
    ).toBe(true);
    expect(
      shouldPauseCallCapture({
        pendingApprovals: 0,
        pendingQuestions: 0,
        sensitiveEntryOpen: false,
        threadDone: true,
      }).pause,
    ).toBe(true);
    expect(nextCallStateOnBargeIn("speaking")).toBe("listening");
    expect(nextCallStateOnBargeIn("working")).toBe("working");
  });

  it("gates GPT-Live and Gemini Live explicitly without inferring credits from ChatGPT login or chat accounts", () => {
    const chatGptPlan = makeInstance({
      id: "11111111-1111-4111-8111-111111111111",
      displayName: "ChatGPT plan",
      baseUrl: "https://api.openai.com/v1",
      oauthDescriptorId: "chatgpt-plan",
    });
    const openAiKey = makeInstance({
      id: "22222222-2222-4222-8222-222222222222",
      displayName: "OpenAI API",
      baseUrl: "https://api.openai.com/v1",
    });
    const geminiKey = makeInstance({
      id: "33333333-3333-4333-8333-333333333333",
      displayName: "Google AI",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    });

    expect(
      liveVoiceBackendEligibilityOf({
        backend: "gpt-live",
        instances: [chatGptPlan],
        providerInstanceId: String(chatGptPlan.id),
      }).eligible,
    ).toBe(false);

    const gptEligible = liveVoiceBackendEligibilityOf({
      backend: "gpt-live",
      instances: [openAiKey],
      providerInstanceId: String(openAiKey.id),
    });
    expect(gptEligible.eligible).toBe(true);
    expect(gptEligible.muteMeterDisclosure).toContain("connected session time");

    const geminiEligible = liveVoiceBackendEligibilityOf({
      backend: "gemini-live",
      instances: [geminiKey],
      providerInstanceId: String(geminiKey.id),
    });
    expect(geminiEligible.eligible).toBe(true);
    expect(geminiEligible.billingDisclosure).toContain("Google API project");
  });

  it("sanitizes context passed to live voice models so secrets and raw diffs never leak", () => {
    const sanitized = sanitizeContextForLiveVoiceModel({
      target: {
        mode: "checkout" as never,
        threadId: "t-1",
        title: "Fix voice CI with sk-proj-titlesecret123456789012345678",
        agentLabel: "Claude Code Bearer sk-agentsecret123456789012345678",
        hostLabel: "This Mac",
      },
      recentCommittedSummaries: [
        "Tests passed. Token=sk-proj-secret12345678901234567890\n```ts\nconst x = 1;\n```",
      ],
    });
    expect(sanitized).toContain("Fix voice CI");
    expect(sanitized).toContain("Claude Code");
    expect(sanitized).not.toContain("sk-proj-secret");
    expect(sanitized).not.toContain("sk-proj-titlesecret");
    expect(sanitized).not.toContain("sk-agentsecret");
    expect(sanitized).not.toContain("const x = 1");

    // Non-HTTPS or custom-port endpoints are refused for live voice backends.
    expect(
      liveVoiceBackendEligibilityOf({
        backend: "gemini-live",
        instances: [
          makeInstance({
            id: "55555555-5555-4555-8555-555555555555",
            displayName: "Bad Gemini",
            baseUrl: "http://generativelanguage.googleapis.com:8080/v1beta",
          }),
        ],
      }).eligible,
    ).toBe(false);

    const update = formatCallSpokenUpdate(
      "Build succeeded in 2 seconds.\n```diff\n+secret\n```\nhttps://example.com/logs",
    );
    expect(update).toContain("Build succeeded");
    expect(update).not.toContain("https://example.com");
  });
});

describe("what a call hears of its thread's turns", () => {
  const failed = "That turn failed, and the thread says why.";

  /** A turn that began with the message of its name. */
  const turn = (name: string, reply?: string, joined: ReadonlyArray<string> = []) => ({
    messageIds: [name, ...joined],
    ended: { key: name, ...(reply === undefined ? { failed: true } : { reply }) },
  });
  const running = (name: string): VoiceCallTurn => ({ messageIds: [name] });
  const asked = (...names: ReadonlyArray<string>) =>
    names.map((name) => ({ utteranceId: `said-${name}`, messageId: name }));
  /** What a call hears that knows of no end yet. */
  const hear = (requests: ReadonlyArray<OpenVoiceRequest>, thread: VoiceCallThread) =>
    voiceCallNews({ requests, heard: new Set() }, thread);

  it("answers each request by the turn that took its message, however many ended unseen", () => {
    const turns = [turn("one", "First."), turn("two", "Second.", ["three"]), turn("typed")];
    expect(hear(asked("one", "two", "three"), { turns })).toEqual({
      answers: [
        { utteranceId: "said-one", text: "First." },
        { utteranceId: "said-two", text: "Second." },
        { utteranceId: "said-three", text: "This request was part of the same turn." },
      ],
      open: [],
      update: `First. Second. ${failed}`,
      heard: new Set(["one", "two", "typed"]),
    });
  });

  it("keeps a request open while its message waits or its turn runs, and until the queue is read", () => {
    const requests = asked("one");
    const seen = requests.map((request) => ({ ...request, awaited: true }));
    const typed = turn("typed", "Typed.");
    const awaitedMessageIds = ["one"];
    expect(hear(requests, { turns: [typed] }).open).toEqual(requests);
    expect(hear(requests, { turns: [typed], awaitedMessageIds }).open).toEqual(seen);
    const turns = [typed, running("one")];
    expect(hear(requests, { turns, awaitedMessageIds }).open).toEqual(seen);
    // Sent at once, the message was never in the queue, which says nothing of it.
    expect(hear(requests, { turns, awaitedMessageIds: [] }).open).toEqual(requests);
  });

  it("says that no answer comes once a message is neither in the queue nor with a turn", () => {
    const requests = asked("one").map((request) => ({ ...request, awaited: true as const }));
    const turns = [running("typed")];
    expect(hear(requests, { turns, awaitedMessageIds: [] })).toMatchObject({
      answers: [
        {
          utteranceId: "said-one",
          text: "No answer to that request reached this call. The thread has the latest.",
        },
      ],
      open: [],
      update: undefined,
    });
    // Back in the thread, its queue may be read after its turns, and a turn's end after its queue.
    expect(hear(requests, { turns })).toMatchObject({ answers: [], open: requests });
    expect(hear(requests, { turns: [running("one")], awaitedMessageIds: [] }).open).toEqual(
      requests,
    );
  });

  it("tells nothing before the queue is read, which may say that an end is an answer", () => {
    const requests = asked("waited");
    const turns = [turn("one", "First."), turn("two", "Second.")];
    expect(hear(requests, { turns })).toEqual({ answers: [], open: requests, heard: new Set() });

    // This one was read before the first of the turns took the message.
    const awaitedMessageIds = ["waited"];
    const { update, open, heard } = hear(requests, { turns, awaitedMessageIds });
    expect(update).toBe("Second.");
    const known = [turn("one", "First.", ["waited"]), turn("two", "Second.")];
    expect(
      voiceCallNews({ requests: open, heard }, { turns: known, awaitedMessageIds }),
    ).toMatchObject({
      answers: [{ utteranceId: "said-waited", text: "First." }],
      open: [],
      update: "First.",
    });
  });

  it("tells of a turn that the thread has gone on without only to the request it took", () => {
    const ended = { key: "stopped", failed: true, givenUp: true };
    const turns = [turn("old", "Old."), { messageIds: ["stopped"], ended }, running("next")];
    const heard = new Set(["old"]);
    expect(voiceCallNews({ requests: [], heard }, { turns }).update).toBeUndefined();
    expect(voiceCallNews({ requests: asked("stopped"), heard }, { turns })).toMatchObject({
      answers: [{ utteranceId: "said-stopped", text: failed }],
      update: failed,
    });
    // It does not hide the answer before it either.
    expect(hear([], { turns }).update).toBe("Old.");
  });

  it("reads out an end once, and of those that no request waits for only the newest", () => {
    const typed = turn("typed", "Typed.");
    const { update, heard } = hear([], { turns: [typed, turn("next", "Next.")] });
    expect(update).toBe("Next.");
    const later = (next: VoiceCallTurn) =>
      voiceCallNews({ requests: [], heard }, { turns: [typed, next] }).update;
    expect(later(turn("next", "Next."))).toBeUndefined();
    // Tried again, the newest turn runs, and the one before it is old news.
    expect(later(running("next"))).toBeUndefined();
  });

  it("gives each of several turns a part of what one update may say", () => {
    const details = "It took a while to check all of it. ".repeat(9);
    const turns = ["One", "Two"].map((name) => turn(name, `${name} is done. ${details}`));
    const { answers, update = "" } = hear(asked("One", "Two"), { turns });
    expect(update).toBe("One is done. Two is done.");
    // What reads it aloud has limits of its own, which would cut a longer one.
    expect(briefSpokenReply(update)).toBe(update);
    expect(answers[1]?.text).toMatch(/^Two is done\. It took a while/);
  });

  it("reads the newest of more turns than one update can tell of", () => {
    const read = (...replies: ReadonlyArray<string>) => {
      const turns = replies.map((reply, index) => turn(`turn-${index}`, reply));
      return hear(asked(...turns.map(({ ended }) => ended.key)), { turns }).update;
    };
    expect(read("One.", "Two.", "Three.", "Four.", "Five.")).toBe("Two. Three. Four. Five.");
    // A reply that is all code takes two sentences to say so.
    const code = "```ts\nrun();\n```";
    expect(read(code, code, "Done.")).toBe(`${read(code)} Done.`);
    // A command it names reads like a program's output where it stands alone.
    expect(read("All good.", "`$ npm test`")).toBe("All good. $ npm test");
  });

  it("takes the next turn that ends for the answer where the message is not known", () => {
    const requests = [{ utteranceId: "said" }];
    const heard = new Set(["old"]);
    const turns = [turn("old", "Old.")];
    expect(voiceCallNews({ requests, heard }, { turns }).open).toEqual(requests);
    turns.push(turn("next", "Next."));
    expect(voiceCallNews({ requests, heard }, { turns }).answers).toEqual([
      { utteranceId: "said", text: "Next." },
    ]);
  });
});
