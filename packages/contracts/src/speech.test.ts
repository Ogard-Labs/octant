import { describe, expect, it } from "vitest";
import {
  decodeSpeechCapabilityStatus,
  decodeSpeechExpressiveRequest,
  decodeSpeechFailureResponse,
  decodeSpeechStatusResponse,
  decodeSpeechSynthesisRequest,
  decodeSpeechTranscript,
  decodeSpeechTranscriptionLanguage,
  decodeVoiceSettings,
  OPENAI_EXPRESSIVE_REALTIME_MODEL_ID,
  SPEECH_SYNTHESIS_MAX_TEXT_CHARACTERS,
} from "./speech";

const endpoint = {
  providerInstanceId: "00000000-0000-4000-8000-00000000c001",
  modelId: "whisper-1",
} as const;

describe("VoiceSettings", () => {
  it("decodes the empty section with both directions absent", () => {
    const settings = decodeVoiceSettings({});
    expect(settings.transcription).toBeUndefined();
    expect(settings.synthesis).toBeUndefined();
    expect(settings.expressivePlayback).toBeUndefined();
  });

  it("keeps opt-in expressivePlayback distinct from synthesis and requires a voice", () => {
    const withExpressive = decodeVoiceSettings({
      expressivePlayback: {
        providerInstanceId: endpoint.providerInstanceId,
        modelId: OPENAI_EXPRESSIVE_REALTIME_MODEL_ID,
        voice: "coral",
      },
    });
    expect(withExpressive.synthesis).toBeUndefined();
    expect(withExpressive.expressivePlayback).toEqual({
      providerInstanceId: endpoint.providerInstanceId,
      modelId: OPENAI_EXPRESSIVE_REALTIME_MODEL_ID,
      voice: "coral",
    });
    expect(() => decodeVoiceSettings({ expressivePlayback: endpoint })).toThrow();
    expect(decodeSpeechExpressiveRequest({ text: "Read this expressively." }).text).toBe(
      "Read this expressively.",
    );
    expect(() => decodeSpeechExpressiveRequest({ text: "   " })).toThrow();
    expect(() =>
      decodeSpeechExpressiveRequest({
        text: "a".repeat(SPEECH_SYNTHESIS_MAX_TEXT_CHARACTERS + 1),
      }),
    ).toThrow();
    expect(
      decodeSpeechStatusResponse({
        transcription: {
          status: "unconfigured",
          settingsTarget: { section: "voice", setting: "transcription" },
        },
        synthesis: {
          status: "unconfigured",
          settingsTarget: { section: "voice", setting: "synthesis" },
        },
        expressivePlayback: {
          status: "ready",
          providerInstanceId: endpoint.providerInstanceId,
          modelId: OPENAI_EXPRESSIVE_REALTIME_MODEL_ID,
          voice: "coral",
        },
      }).expressivePlayback?.status,
    ).toBe("ready");
  });

  it("requires a voice for synthesis but not for transcription", () => {
    expect(
      decodeVoiceSettings({
        transcription: endpoint,
        synthesis: { ...endpoint, modelId: "gpt-4o-mini-tts", voice: "alloy" },
      }).synthesis?.voice,
    ).toBe("alloy");
    expect(() => decodeVoiceSettings({ synthesis: endpoint })).toThrow();
    expect(() => decodeVoiceSettings({ transcription: { ...endpoint, voice: "alloy" } })).toThrow();
    expect(() => decodeVoiceSettings({ transcription: { modelId: "whisper-1" } })).toThrow();
    expect(() => decodeVoiceSettings({ fallback: "system" })).toThrow();
  });

  it("a settings record without language or dictionary still decodes", () => {
    const settings = decodeVoiceSettings({ transcription: endpoint });
    expect(settings.language).toBeUndefined();
    expect(settings.dictionary).toBeUndefined();
  });

  it("keeps the endpoint beside an on-device engine, and knows no other engine", () => {
    expect(decodeVoiceSettings({ transcriptionEngine: "apple-speech" })).toEqual({
      transcriptionEngine: "apple-speech",
    });
    expect(() => decodeVoiceSettings({ transcriptionEngine: "server" })).toThrow();
  });

  it("keeps a language tag, optional multi-language hints, and a bounded dictionary of trimmed terms", () => {
    const legacy = decodeVoiceSettings({
      transcription: endpoint,
      language: "sv-SE",
      dictionary: ["Octant", "OAuth"],
    });
    expect(legacy.language).toBe("sv-SE");
    expect(legacy.languages).toBeUndefined();
    expect(legacy.dictionary).toEqual(["Octant", "OAuth"]);

    const bilingual = decodeVoiceSettings({
      transcription: endpoint,
      language: "no",
      languages: ["no", "en"],
    });
    expect(bilingual.language).toBe("no");
    expect(bilingual.languages).toEqual(["no", "en"]);

    expect(() => decodeVoiceSettings({ language: "Swedish" })).toThrow();
    expect(() => decodeVoiceSettings({ languages: [] })).toThrow();
    expect(() => decodeVoiceSettings({ languages: ["no", "en", "sv", "da", "de"] })).toThrow();
    expect(() => decodeVoiceSettings({ languages: ["no", "not a tag"] })).toThrow();
    expect(() => decodeVoiceSettings({ dictionary: [""] })).toThrow();
    expect(() => decodeVoiceSettings({ dictionary: [" Octant "] })).toThrow();
    expect(() => decodeVoiceSettings({ dictionary: ["x".repeat(65)] })).toThrow();
    expect(() =>
      decodeVoiceSettings({ dictionary: Array.from({ length: 101 }, (_, i) => `term${i}`) }),
    ).toThrow();
  });
});

describe("speech requests and responses", () => {
  it("accepts a silent clip's empty transcript and bounds spoken text", () => {
    expect(decodeSpeechTranscript({ text: "" }).text).toBe("");
    expect(decodeSpeechSynthesisRequest({ text: "Hello there" }).format).toBeUndefined();
    expect(decodeSpeechSynthesisRequest({ text: "Hello", format: "wav" }).format).toBe("wav");
    expect(() => decodeSpeechSynthesisRequest({ text: "   " })).toThrow();
    expect(() =>
      decodeSpeechSynthesisRequest({ text: "a".repeat(SPEECH_SYNTHESIS_MAX_TEXT_CHARACTERS + 1) }),
    ).toThrow();
    expect(() => decodeSpeechSynthesisRequest({ text: "Hello", format: "aac" })).toThrow();
  });

  it("accepts BCP-47-shaped language hints and rejects free text", () => {
    expect(decodeSpeechTranscriptionLanguage("en")).toBe("en");
    expect(decodeSpeechTranscriptionLanguage("nb-NO")).toBe("nb-NO");
    expect(() => decodeSpeechTranscriptionLanguage("english please")).toThrow();
  });

  it("carries the Settings destination on every non-ready status and refusal", () => {
    const target = { section: "voice", setting: "transcription" } as const;
    expect(decodeSpeechCapabilityStatus({ status: "ready", ...endpoint }).status).toBe("ready");
    expect(
      decodeSpeechCapabilityStatus({ status: "unconfigured", settingsTarget: target }).status,
    ).toBe("unconfigured");
    expect(() => decodeSpeechCapabilityStatus({ status: "unconfigured" })).toThrow();
    expect(() =>
      decodeSpeechCapabilityStatus({ status: "unavailable", settingsTarget: target }),
    ).toThrow();
    expect(
      decodeSpeechFailureResponse({
        error: "Voice transcription is not configured.",
        category: "unconfigured",
        settingsTarget: target,
      }).category,
    ).toBe("unconfigured");
    expect(
      decodeSpeechFailureResponse({ error: "Rate limited.", category: "rate-limited" }).category,
    ).toBe("rate-limited");
    expect(() => decodeSpeechFailureResponse({ error: "x", category: "busy" })).toThrow();
  });
});
