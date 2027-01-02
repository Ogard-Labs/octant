import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isSpeechUsable,
  presetVoiceHintFor,
  suggestedSynthesisModelsFor,
  suggestedTranscriptionModelsFor,
  transcriptionChoices,
  voiceModelsOf,
} from "./voiceModels";

const ids = (...list: string[]) => list.map((id) => ({ id: id as never }));

function compatibleInstance(options: {
  readonly id?: string;
  readonly displayName?: string;
  readonly baseUrl: string;
  readonly enabled?: boolean;
  readonly authentication?: "bearer" | "none";
  readonly oauthDescriptorId?: string;
}) {
  return {
    id: (options.id ?? "00000000-0000-4000-8000-00000000c001") as never,
    displayName: options.displayName ?? "Endpoint",
    enabled: options.enabled ?? true,
    driverKind: "openai-compatible" as const,
    configuration: {
      kind: "openai-compatible-http" as const,
      baseUrl: options.baseUrl,
      authentication: options.authentication ?? "bearer",
      ...(options.oauthDescriptorId === undefined
        ? {}
        : { oauthDescriptorId: options.oauthDescriptorId }),
      protocol: "auto" as const,
      manualModelIds: [],
    },
  } as never;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the voice models an endpoint offers", () => {
  it("takes a preset's hint when the endpoint lists that model, or lists nothing yet", () => {
    const hint = { transcription: "voxtral-mini-latest", speech: "voxtral-mini-tts-2603" };
    expect(
      voiceModelsOf(ids("mistral-small", "voxtral-mini-latest", "voxtral-mini-tts-2603"), hint),
    ).toEqual(hint);
    expect(voiceModelsOf([], hint)).toEqual(hint);
    expect(voiceModelsOf(undefined, hint)).toEqual(hint);
  });

  it("reads the model ids when there is no hint, and never names the same model twice", () => {
    expect(voiceModelsOf(ids("gpt-4.1", "whisper-1", "gpt-4o-mini-tts"))).toEqual({
      transcription: "whisper-1",
      speech: "gpt-4o-mini-tts",
    });
    expect(voiceModelsOf(ids("llama-3", "qwen-coder"))).toEqual({});
    expect(voiceModelsOf(ids("voxtral-small-latest"))).toEqual({
      transcription: "voxtral-small-latest",
    });
  });

  it("falls back to the listed ids when the hinted model is not served", () => {
    expect(voiceModelsOf(ids("whisper-large"), { transcription: "voxtral-mini-latest" })).toEqual({
      transcription: "whisper-large",
    });
  });
});

describe("which endpoints Voice can use", () => {
  const instance = (driverKind: string, enabled: boolean) =>
    ({
      driverKind,
      enabled,
      configuration: {
        kind: "openai-compatible-http",
        baseUrl: "https://api.openai.com/v1",
        authentication: "bearer",
      },
    }) as unknown as Parameters<typeof isSpeechUsable>[0];

  it("accepts only an enabled OpenAI-compatible endpoint with compatible authentication", () => {
    expect(isSpeechUsable(instance("openai-compatible", true))).toBe(true);
    expect(isSpeechUsable(instance("openai-compatible", false))).toBe(false);
    expect(isSpeechUsable(instance("ollama", true))).toBe(false);
    expect(isSpeechUsable(instance("azure-foundry", true))).toBe(false);
    expect(isSpeechUsable(instance("anthropic-compatible", true))).toBe(false);
    expect(
      isSpeechUsable(
        compatibleInstance({
          baseUrl: "https://api.openai.com/v1",
          oauthDescriptorId: "chatgpt-plan",
        }),
      ),
    ).toBe(false);
  });

  it("omits retiring OpenAI TTS models on OpenAI's API while preserving custom hosts and Mistral across the January 6 cutoff", () => {
    const openAi = compatibleInstance({
      displayName: "OpenAI",
      baseUrl: "https://api.openai.com/v1",
    });
    const disabledOpenAi = compatibleInstance({
      id: "00000000-0000-4000-8000-00000000c002",
      displayName: "OpenAI (disabled)",
      baseUrl: "https://api.openai.com/v1",
      enabled: false,
    });
    const chatGptPlan = compatibleInstance({
      id: "00000000-0000-4000-8000-00000000c003",
      displayName: "ChatGPT plan",
      baseUrl: "https://api.openai.com/v1",
      oauthDescriptorId: "chatgpt-plan",
    });
    const customHost = compatibleInstance({
      id: "00000000-0000-4000-8000-00000000c004",
      displayName: "Local speech",
      baseUrl: "http://127.0.0.1:8080/v1",
      authentication: "none",
    });
    const mistral = compatibleInstance({
      id: "00000000-0000-4000-8000-00000000c005",
      displayName: "Mistral",
      baseUrl: "https://api.mistral.ai/v1",
    });

    vi.useFakeTimers();
    for (const stamp of ["2027-01-05T23:59:59.000Z", "2027-01-06T00:00:00.000Z"]) {
      vi.setSystemTime(Date.parse(stamp));

      expect(presetVoiceHintFor(openAi)).toEqual({ transcription: "gpt-transcribe" });
      const euOpenAi = compatibleInstance({
        id: "00000000-0000-4000-8000-00000000c015",
        displayName: "OpenAI EU",
        baseUrl: "https://eu.api.openai.com/v1",
      });
      expect(presetVoiceHintFor(euOpenAi)).toEqual({ transcription: "gpt-transcribe" });
      expect(presetVoiceHintFor(chatGptPlan)).toBeUndefined();
      expect(presetVoiceHintFor(customHost)).toBeUndefined();
      expect(presetVoiceHintFor(mistral)).toEqual({
        transcription: "voxtral-mini-transcribe-3-0",
        speech: "voxtral-mini-tts-3-0",
      });

      // Even when OpenAI's /models response lists retired TTS, legacy transcription,
      // or live-only realtime transcription models, only the `gpt-transcribe`
      // recorded-clip family is offered on OpenAI's API.
      expect(
        voiceModelsOf(
          ids(
            "gpt-4.1",
            "whisper-1",
            "gpt-4o-mini-transcribe-2025-03-20",
            "gpt-4o-transcribe-diarize",
            "gpt-live-transcribe",
            "gpt-realtime-whisper",
            "tts-1",
            "tts-1-hd-1106",
            "gpt-4o-mini-tts-2025-12-15",
          ),
          presetVoiceHintFor(openAi),
          { instance: openAi },
        ),
      ).toEqual({});
      expect(
        voiceModelsOf(
          ids(
            "gpt-4.1",
            "whisper-1",
            "gpt-live-transcribe",
            "gpt-realtime-whisper",
            "gpt-transcribe",
            "tts-1",
          ),
          presetVoiceHintFor(openAi),
          { instance: openAi },
        ),
      ).toEqual({ transcription: "gpt-transcribe" });
      expect(
        voiceModelsOf(
          ids(
            "gpt-4.1",
            "gpt-live-transcribe",
            "gpt-realtime-whisper",
            "gpt-transcribe-2026-10-01",
          ),
          presetVoiceHintFor(openAi),
          { instance: openAi },
        ),
      ).toEqual({ transcription: "gpt-transcribe-2026-10-01" });
      expect(
        suggestedTranscriptionModelsFor(openAi, [
          {
            instanceId: "00000000-0000-4000-8000-00000000c001",
            models: ids(
              "whisper-1",
              "gpt-4o-mini-transcribe",
              "gpt-4o-mini-transcribe-2025-03-20",
              "gpt-4o-transcribe-diarize",
              "gpt-live-transcribe",
              "gpt-realtime-whisper",
              "gpt-transcribe",
              "gpt-transcribe-2026-10-01",
            ),
          } as never,
        ]),
      ).toEqual(["gpt-transcribe", "gpt-transcribe-2026-10-01"]);
      expect(
        suggestedSynthesisModelsFor(openAi, [
          {
            instanceId: "00000000-0000-4000-8000-00000000c001",
            models: ids("tts-1", "tts-1-hd", "gpt-4o-mini-tts", "gpt-4o-mini-tts-2025-12-15"),
          } as never,
        ]),
      ).toEqual([]);

      // Disabled OpenAI instance availability is verified independently of the date.
      expect(isSpeechUsable(disabledOpenAi)).toBe(false);

      // ChatGPT plan sign-in on api.openai.com gets no speech or transcription offers.
      expect(
        voiceModelsOf(ids("whisper-1", "gpt-4o-mini-tts"), undefined, { instance: chatGptPlan }),
      ).toEqual({});
      expect(suggestedSynthesisModelsFor(chatGptPlan)).toEqual([]);
      expect(suggestedTranscriptionModelsFor(chatGptPlan)).toEqual([]);
      expect(
        transcriptionChoices([openAi, disabledOpenAi, chatGptPlan, mistral], []).map(
          (choice) => `${choice.modelId} on ${choice.instanceName}`,
        ),
      ).toEqual(["gpt-transcribe on OpenAI", "voxtral-mini-transcribe-3-0 on Mistral"]);

      // A custom/private compatible host reusing the same model IDs still suggests them.
      expect(
        voiceModelsOf(
          ids("whisper-1", "gpt-4o-mini-tts", "tts-1"),
          presetVoiceHintFor(customHost),
          {
            instance: customHost,
          },
        ),
      ).toEqual({ transcription: "whisper-1", speech: "gpt-4o-mini-tts" });
      expect(suggestedTranscriptionModelsFor(customHost)).toEqual([
        "gpt-transcribe",
        "gpt-4o-mini-transcribe",
        "gpt-4o-transcribe",
        "whisper-1",
      ]);
      expect(suggestedSynthesisModelsFor(customHost)).toEqual([
        "gpt-4o-mini-tts",
        "tts-1",
        "tts-1-hd",
      ]);

      // Working third-party provider (Mistral) retains its Voxtral 3 speech suggestion.
      expect(suggestedSynthesisModelsFor(mistral)).toEqual(["voxtral-mini-tts-3-0"]);
    }
  });
});
