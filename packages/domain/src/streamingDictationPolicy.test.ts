import {
  ProviderInstanceId,
  ProviderModelId,
  type OpenAiCompatibleProviderInstance,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  applyStreamingTranscriptEvent,
  authorizedCloudStreamingProviderFor,
  createStreamingTranscriptState,
  finalizeStreamingTranscript,
  recoverableConfirmedTranscript,
  streamingConfirmedText,
  streamingProvisionalText,
  streamingTranscriptionRouteOf,
} from "./streamingDictationPolicy";

function makeInstance(baseUrl: string, displayName = "Speech"): OpenAiCompatibleProviderInstance {
  return {
    id: ProviderInstanceId.make("11111111-1111-4111-8111-111111111111"),
    driverKind: "openai-compatible",
    displayName,
    enabled: true,
    createdAt: "2026-12-30T00:00:00.000Z",
    updatedAt: "2026-12-30T00:00:00.000Z",
    configuration: {
      baseUrl,
      authentication: "bearer",
      credentialId: "cred-1" as never,
      models: [],
    },
  } as unknown as OpenAiCompatibleProviderInstance;
}

describe("streamingDictationPolicy revision handling", () => {
  it("replaces provisional hypotheses in place, ignores out-of-order and late finals, and preserves bilingual technical words", () => {
    let state = createStreamingTranscriptState("thread:code-1", 1);

    state = applyStreamingTranscriptEvent(state, {
      kind: "partial",
      segmentId: "seg-1",
      revision: 1,
      text: "Sjekk git status i",
      timestampMs: 120,
    });
    expect(streamingConfirmedText(state)).toBe("");
    expect(streamingProvisionalText(state)).toBe("Sjekk git status i");

    // Newer revision replaces the interim span instead of appending.
    state = applyStreamingTranscriptEvent(state, {
      kind: "partial",
      segmentId: "seg-1",
      revision: 3,
      text: "Sjekk git status i Octant og åpne readAloudPolicy.ts",
      timestampMs: 280,
    });
    expect(streamingProvisionalText(state)).toBe(
      "Sjekk git status i Octant og åpne readAloudPolicy.ts",
    );

    // Out-of-order older revision must be ignored.
    state = applyStreamingTranscriptEvent(state, {
      kind: "partial",
      segmentId: "seg-1",
      revision: 2,
      text: "stale hypothesis",
      timestampMs: 200,
    });
    expect(streamingProvisionalText(state)).toBe(
      "Sjekk git status i Octant og åpne readAloudPolicy.ts",
    );

    // Finalizing segment 1 moves it out of provisional into confirmed.
    state = applyStreamingTranscriptEvent(state, {
      kind: "final",
      segmentId: "seg-1",
      revision: 4,
      text: "Sjekk git status i Octant og åpne readAloudPolicy.ts.",
      timestampMs: 450,
    });
    expect(streamingConfirmedText(state)).toBe(
      "Sjekk git status i Octant og åpne readAloudPolicy.ts.",
    );
    expect(streamingProvisionalText(state)).toBe("");

    // Late partial for an already finalized segment must not regress it.
    state = applyStreamingTranscriptEvent(state, {
      kind: "partial",
      segmentId: "seg-1",
      revision: 5,
      text: "regressed partial",
      timestampMs: 460,
    });
    expect(streamingConfirmedText(state)).toBe(
      "Sjekk git status i Octant og åpne readAloudPolicy.ts.",
    );

    // Second segment finalizes and completion matching confirmed text never doubles words.
    state = applyStreamingTranscriptEvent(state, {
      kind: "final",
      segmentId: "seg-2",
      revision: 1,
      text: "Then run bun run test.",
      timestampMs: 900,
    });
    state = applyStreamingTranscriptEvent(state, {
      kind: "completed",
      text: "Sjekk git status i Octant og åpne readAloudPolicy.ts. Then run bun run test.",
    });

    // Late final after close is discarded completely.
    state = applyStreamingTranscriptEvent(state, {
      kind: "final",
      segmentId: "seg-3",
      revision: 1,
      text: "Late ghost words.",
      timestampMs: 1200,
    });

    expect(finalizeStreamingTranscript(state, "thread:code-1")).toBe(
      "Sjekk git status i Octant og åpne readAloudPolicy.ts. Then run bun run test.",
    );
    // Changing draft scope discards the transcript.
    expect(finalizeStreamingTranscript(state, "thread:other")).toBe("");
  });

  it("keeps confirmed words recoverable in the captured draft only after an interruption", () => {
    let state = createStreamingTranscriptState("draft:work-7", 2);
    state = applyStreamingTranscriptEvent(state, {
      kind: "final",
      segmentId: "seg-1",
      revision: 1,
      text: "Fix the failing CI check.",
      timestampMs: 300,
    });
    state = applyStreamingTranscriptEvent(state, {
      kind: "partial",
      segmentId: "seg-2",
      revision: 1,
      text: "and then",
      timestampMs: 450,
    });
    state = applyStreamingTranscriptEvent(state, {
      kind: "interrupted",
      reason: "Connection lost before finish.",
      confirmedText: "Fix the failing CI check.",
    });

    expect(streamingProvisionalText(state)).toBe("");
    expect(recoverableConfirmedTranscript(state, "draft:work-7")).toBe("Fix the failing CI check.");
    expect(recoverableConfirmedTranscript(state, "draft:other")).toBe("");
  });
});

describe("streamingTranscriptionRouteOf authorization", () => {
  it("keeps Apple Speech strictly local and authorizes only dedicated live STT cloud models", () => {
    const localRoute = streamingTranscriptionRouteOf({ transcriptionEngine: "apple-speech" }, [], {
      status: "ready",
      language: "nb-NO" as never,
    });
    expect(localRoute.supported).toBe(true);
    if (localRoute.supported) {
      expect(localRoute.route).toBe("local");
      expect(localRoute.disclosure).toContain("no audio leaves your computer");
    }

    const openai = makeInstance("https://api.openai.com/v1", "OpenAI");
    expect(authorizedCloudStreamingProviderFor(openai, "gpt-live-transcribe")).toBe(
      "openai-live-transcribe",
    );
    // Conversational models or clip-only models are never authorized for streaming dictation.
    expect(authorizedCloudStreamingProviderFor(openai, "gpt-realtime-2.1-mini")).toBeUndefined();
    expect(authorizedCloudStreamingProviderFor(openai, "gpt-transcribe")).toBeUndefined();

    const mistral = makeInstance("https://api.mistral.ai/v1", "Mistral");
    expect(
      authorizedCloudStreamingProviderFor(mistral, "voxtral-mini-transcribe-realtime-3-0"),
    ).toBe("mistral-voxtral-realtime");

    const clipFallback = streamingTranscriptionRouteOf(
      {
        transcription: {
          providerInstanceId: mistral.id,
          modelId: ProviderModelId.make("voxtral-mini-transcribe-3-0"),
        },
      },
      [mistral],
    );
    expect(clipFallback).toMatchObject({ supported: false, fallback: "clip" });

    const mistralLive = streamingTranscriptionRouteOf(
      {
        transcription: {
          providerInstanceId: mistral.id,
          modelId: ProviderModelId.make("voxtral-mini-transcribe-realtime-3-0"),
        },
      },
      [mistral],
    );
    expect(mistralLive).toMatchObject({
      supported: true,
      route: "cloud",
      provider: "mistral-voxtral-realtime",
    });
  });
});
