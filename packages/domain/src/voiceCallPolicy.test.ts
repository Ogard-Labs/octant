import { ProviderInstanceId, type OpenAiCompatibleProviderInstance } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  buildDelegatedCallRequest,
  CallUtteranceDeduplicator,
  evaluateCallUtterance,
  formatCallSpokenUpdate,
  liveVoiceBackendEligibilityOf,
  nextCallStateOnBargeIn,
  sanitizeContextForLiveVoiceModel,
  shouldPauseCallCapture,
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
