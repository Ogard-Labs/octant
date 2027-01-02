import { decodeProviderInstance, type ProviderInstance } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  addVoiceDictionaryTerms,
  admitRemoteSynthesis,
  admitRemoteTranscription,
  analyzeTranscriptionDictionary,
  applyTranscriptionLanguages,
  effectiveTranscriptionLanguages,
  EXPRESSIVE_PLAYBACK_PAIRED_REASON,
  expressivePlaybackStatusOf,
  isOpenAiApiBaseUrl,
  isOpenAiApiSpeechEndpoint,
  isOpenAiExpressiveRealtimeModelId,
  isOpenAiGptTranscribeModelId,
  isRetiredOpenAiTranscriptionModelId,
  isRetiredOpenAiTtsModelId,
  listExpressivePlaybackEligibleInstances,
  listSpeechEligibleInstances,
  LOCAL_SPEECH_PAIRED_REASON,
  normalizeOpenAiTranscriptionLanguage,
  normalizeOpenAiTranscriptionLanguages,
  OPENAI_TRANSCRIPTION_RETIREMENT_AT_MS,
  OPENAI_TRANSCRIPTION_SNAPSHOT_RETIREMENT_AT_MS,
  OPENAI_TTS_RETIREMENT_AT_MS,
  openAiExpressivePricingDisclosure,
  openAiSpeechAuthenticationProblem,
  openAiTranscriptionPricingDisclosure,
  openAiTranscriptionRetirementCutoffForModel,
  openAiTranscriptionRetirementFor,
  openAiTtsRetirementFor,
  PAIRED_READ_ALOUD_REASON,
  pairedDeviceSpeechStatusOf,
  readAloudPieces,
  REMOTE_SYNTHESIS_BUDGET,
  REMOTE_TRANSCRIPTION_BUDGET,
  resolveExpressivePlaybackEndpoint,
  resolveSpeechEndpoint,
  resolveTranscriptionEndpoint,
  speechStatusOf,
  transcriptionPromptOf,
  VOICE_EXPRESSIVE_PLAYBACK_TARGET,
  VOICE_SYNTHESIS_TARGET,
  VOICE_TRANSCRIPTION_TARGET,
} from "./speechPolicy";

const now = "2026-09-05T10:00:00.000Z";
const beforeCutoff = Date.parse("2027-01-05T23:59:59.000Z");
const atCutoff = OPENAI_TTS_RETIREMENT_AT_MS;
const afterCutoff = Date.parse("2027-01-06T00:00:01.000Z");
const compatibleId = "00000000-0000-4000-8000-00000000c001";
const disabledId = "00000000-0000-4000-8000-00000000c002";
const imageId = "00000000-0000-4000-8000-00000000c003";
const chatGptPlanId = "00000000-0000-4000-8000-00000000c004";
const customHostId = "00000000-0000-4000-8000-00000000c005";
const mistralId = "00000000-0000-4000-8000-00000000c006";

function compatible(
  id: string,
  enabled = true,
  options: {
    readonly displayName?: string;
    readonly baseUrl?: string;
    readonly authentication?: "bearer" | "none";
    readonly oauthDescriptorId?: string;
  } = {},
): ProviderInstance {
  return decodeProviderInstance({
    id,
    displayName: options.displayName ?? (enabled ? "OpenAI" : "Groq (off)"),
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: options.baseUrl ?? "https://api.openai.com/v1",
      authentication: options.authentication ?? "bearer",
      ...(options.oauthDescriptorId === undefined
        ? {}
        : { oauthDescriptorId: options.oauthDescriptorId }),
      protocol: "auto",
      manualModelIds: [],
    },
    enabled,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

function imageProfile(): ProviderInstance {
  return decodeProviderInstance({
    id: imageId,
    displayName: "OpenAI Image",
    driverKind: "openai-image",
    configuration: {
      kind: "openai-image-http",
      modelAllowlist: ["gpt-image-2"],
      defaultModel: "gpt-image-2",
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}

const instances = [compatible(compatibleId), compatible(disabledId, false), imageProfile()];

describe("speech endpoint policy", () => {
  it("offers only enabled OpenAI-compatible instances for voice", () => {
    expect(listSpeechEligibleInstances(instances).map((instance) => String(instance.id))).toEqual([
      compatibleId,
    ]);
  });

  it("resolves a configured endpoint to the instance and model it names", () => {
    const resolution = resolveSpeechEndpoint(
      { providerInstanceId: compatibleId as never, modelId: "whisper-1" as never },
      instances,
      { now: Date.parse("2027-01-01T00:00:00.000Z") },
    );
    expect(resolution.status).toBe("ready");
    if (resolution.status !== "ready") throw new Error("expected ready");
    expect(String(resolution.instance.id)).toBe(compatibleId);
    expect(resolution.modelId).toBe("whisper-1");
    expect(resolution.voice).toBeUndefined();
  });

  it("never substitutes another instance when the chosen one cannot serve", () => {
    expect(resolveSpeechEndpoint(undefined, instances)).toEqual({ status: "unconfigured" });
    expect(
      resolveSpeechEndpoint(
        { providerInstanceId: disabledId as never, modelId: "whisper-1" as never },
        instances,
      ),
    ).toEqual({ status: "unavailable", reason: "The chosen provider is disabled." });
    expect(
      resolveSpeechEndpoint(
        { providerInstanceId: imageId as never, modelId: "whisper-1" as never },
        instances,
      ),
    ).toEqual({ status: "unavailable", reason: "Voice needs an OpenAI-compatible HTTP provider." });
    expect(
      resolveSpeechEndpoint(
        {
          providerInstanceId: "00000000-0000-4000-8000-00000000cfff" as never,
          modelId: "whisper-1" as never,
        },
        instances,
      ),
    ).toEqual({ status: "unavailable", reason: "The chosen provider no longer exists." });
  });

  it("refuses to call synthesis ready when no voice is chosen", () => {
    expect(
      resolveSpeechEndpoint(
        {
          providerInstanceId: compatibleId as never,
          modelId: "gpt-4o-mini-tts" as never,
          voice: undefined,
        },
        instances,
      ),
    ).toEqual({ status: "unavailable", reason: "No voice is chosen." });
  });

  it("reports each direction with the Settings link that fixes it", () => {
    const status = speechStatusOf(
      {
        synthesis: {
          providerInstanceId: compatibleId as never,
          modelId: "gpt-4o-mini-tts" as never,
          voice: "alloy" as never,
        },
      },
      instances,
      undefined,
      { now: beforeCutoff },
    );
    expect(status.transcription).toEqual({
      status: "unconfigured",
      settingsTarget: VOICE_TRANSCRIPTION_TARGET,
    });
    expect(status.synthesis).toEqual({
      status: "ready",
      providerInstanceId: compatibleId,
      modelId: "gpt-4o-mini-tts",
      voice: "alloy",
    });
    expect(VOICE_SYNTHESIS_TARGET).toEqual({ section: "voice", setting: "synthesis" });
  });

  it("tells a device the person paired at Full that read-aloud is ready when the computer's is, and every other device that it needs Full access", () => {
    const configured = {
      transcription: { providerInstanceId: compatibleId as never, modelId: "whisper-1" as never },
      synthesis: {
        providerInstanceId: compatibleId as never,
        modelId: "gpt-4o-mini-tts" as never,
        voice: "alloy" as never,
      },
    };
    const clock = { now: beforeCutoff };
    const person = pairedDeviceSpeechStatusOf(
      configured,
      instances,
      { actsAsHostPerson: true },
      clock,
    );
    expect(person.transcription).toEqual(
      speechStatusOf(configured, instances, undefined, clock).transcription,
    );
    expect(person.synthesis).toEqual(
      speechStatusOf(configured, instances, undefined, clock).synthesis,
    );
    expect(person.synthesis.status).toBe("ready");
    const other = pairedDeviceSpeechStatusOf(
      configured,
      instances,
      { actsAsHostPerson: false },
      clock,
    );
    expect(other.transcription).toEqual(person.transcription);
    expect(other.synthesis).toEqual({
      status: "unavailable",
      reason: PAIRED_READ_ALOUD_REASON,
      settingsTarget: VOICE_SYNTHESIS_TARGET,
    });
    expect(PAIRED_READ_ALOUD_REASON).toBe(
      "Read-aloud needs a device this computer's person paired at Full access.",
    );
    expect(
      pairedDeviceSpeechStatusOf({}, instances, { actsAsHostPerson: true }, clock).synthesis,
    ).toEqual({ status: "unconfigured", settingsTarget: VOICE_SYNTHESIS_TARGET });
    expect(
      pairedDeviceSpeechStatusOf({}, instances, { actsAsHostPerson: true }, clock).transcription,
    ).toEqual({ status: "unconfigured", settingsTarget: VOICE_TRANSCRIPTION_TARGET });
  });
});

describe("OpenAI text-to-speech retirement policy", () => {
  const openAiApi = compatible(compatibleId, true, {
    displayName: "OpenAI",
    baseUrl: "https://api.openai.com/v1/",
  });
  const disabledOpenAi = compatible(disabledId, false, {
    displayName: "OpenAI (disabled)",
    baseUrl: "https://api.openai.com/v1",
  });
  const chatGptPlan = compatible(chatGptPlanId, true, {
    displayName: "ChatGPT plan",
    baseUrl: "https://api.openai.com/v1",
    oauthDescriptorId: "chatgpt-plan",
  });
  const customHost = compatible(customHostId, true, {
    displayName: "Local TTS",
    baseUrl: "http://127.0.0.1:7401/v1",
    authentication: "none",
  });
  const mistral = compatible(mistralId, true, {
    displayName: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
  });
  const all = [openAiApi, disabledOpenAi, chatGptPlan, customHost, mistral];

  it("matches only OpenAI's actual API host, API-key authentication, and retired TTS models including snapshots", () => {
    expect(isOpenAiApiBaseUrl("https://api.openai.com/v1")).toBe(true);
    expect(isOpenAiApiBaseUrl("https://API.OPENAI.COM:443/v1/")).toBe(true);
    expect(isOpenAiApiBaseUrl("https://api.openai.com")).toBe(true);
    expect(isOpenAiApiBaseUrl("https://api.openai.com./v1")).toBe(true);
    expect(isOpenAiApiBaseUrl("https://api.openai.com//v1")).toBe(true);
    expect(isOpenAiApiBaseUrl("https://us.api.openai.com/v1")).toBe(true);
    expect(isOpenAiApiBaseUrl("https://eu.api.openai.com./v1")).toBe(true);
    for (const region of ["au", "ca", "jp", "in", "sg", "kr", "gb", "ae"]) {
      const regionalUrl = `https://${region}.api.openai.com/v1`;
      expect(isOpenAiApiBaseUrl(regionalUrl)).toBe(true);
      const regionalInstance = compatible(compatibleId, true, {
        displayName: `OpenAI (${region.toUpperCase()})`,
        baseUrl: regionalUrl,
      });
      expect(
        resolveSpeechEndpoint(
          {
            providerInstanceId: compatibleId as never,
            modelId: "tts-1" as never,
            voice: "alloy" as never,
          },
          [regionalInstance],
          { now: OPENAI_TTS_RETIREMENT_AT_MS },
        ).status,
      ).toBe("unavailable");
      const regionalChatGpt = compatible(chatGptPlanId, true, {
        displayName: `ChatGPT plan (${region.toUpperCase()})`,
        baseUrl: regionalUrl,
        oauthDescriptorId: "chatgpt-plan",
      });
      const regionalChatGptResolution = resolveSpeechEndpoint(
        {
          providerInstanceId: chatGptPlanId as never,
          modelId: "whisper-1" as never,
        },
        [regionalChatGpt],
        { now: beforeCutoff },
      );
      expect(regionalChatGptResolution.status).toBe("unavailable");
      if (regionalChatGptResolution.status === "unavailable") {
        expect(regionalChatGptResolution.reason).toMatch(/ChatGPT plan/i);
      }
    }
    expect(isOpenAiApiBaseUrl("http://api.openai.com/v1")).toBe(false);
    expect(isOpenAiApiBaseUrl("https://api.openai.com:8443/v1")).toBe(false);
    expect(isOpenAiApiBaseUrl("https://api.openai.com.evil.invalid/v1")).toBe(false);
    expect(isOpenAiApiBaseUrl("https://evil.api.openai.com/v1")).toBe(false);
    expect(isOpenAiApiBaseUrl("http://127.0.0.1:7401/v1")).toBe(false);
    expect(isOpenAiApiBaseUrl("https://api.mistral.ai/v1")).toBe(false);

    for (const variantUrl of [
      "https://api.openai.com./v1",
      "https://api.openai.com//v1",
      "https://us.api.openai.com/v1",
      "https://eu.api.openai.com/v1",
    ]) {
      const variant = compatible(compatibleId, true, { baseUrl: variantUrl });
      expect(
        resolveSpeechEndpoint(
          {
            providerInstanceId: compatibleId as never,
            modelId: "gpt-4o-mini-tts" as never,
            voice: "alloy" as never,
          },
          [variant],
          { now: atCutoff },
        ),
      ).toEqual({
        status: "unavailable",
        reason: expect.stringMatching(/January 6, 2027/),
      });
      const planVariant = compatible(chatGptPlanId, true, {
        baseUrl: variantUrl,
        oauthDescriptorId: "chatgpt-plan",
      });
      expect(
        resolveSpeechEndpoint(
          {
            providerInstanceId: chatGptPlanId as never,
            modelId: "gpt-4o-mini-tts" as never,
            voice: "alloy" as never,
          },
          [planVariant],
          { now: beforeCutoff },
        ),
      ).toEqual({
        status: "unavailable",
        reason: expect.stringMatching(/ChatGPT plan/),
      });
    }

    expect(isOpenAiApiSpeechEndpoint(openAiApi)).toBe(true);
    expect(isOpenAiApiSpeechEndpoint(disabledOpenAi)).toBe(true);
    expect(isOpenAiApiSpeechEndpoint(chatGptPlan)).toBe(false);
    expect(isOpenAiApiSpeechEndpoint(customHost)).toBe(false);
    expect(isOpenAiApiSpeechEndpoint(mistral)).toBe(false);
    expect(openAiSpeechAuthenticationProblem(chatGptPlan as never)).toMatch(/ChatGPT plan/i);
    expect(listSpeechEligibleInstances(all).map((instance) => String(instance.id))).toEqual([
      compatibleId,
      customHostId,
      mistralId,
    ]);

    for (const retired of [
      "tts-1",
      "tts-1-1106",
      "tts-1-hd",
      "tts-1-hd-1106",
      "gpt-4o-mini-tts",
      "gpt-4o-mini-tts-2025-03-20",
      "gpt-4o-mini-tts-2025-12-15",
      "GPT-4O-MINI-TTS-2025-12-15",
    ]) {
      expect(isRetiredOpenAiTtsModelId(retired)).toBe(true);
    }
    for (const unaffected of [
      "tts-2",
      "tts-10",
      "gpt-realtime-2.1-mini",
      "voxtral-mini-tts-2603",
      "whisper-1",
      "gpt-4o-mini-transcribe",
      "custom-tts-1",
    ]) {
      expect(isRetiredOpenAiTtsModelId(unaffected)).toBe(false);
    }
  });

  it("warns before January 6, 2027 and fails closed locally at and after the cutoff for OpenAI TTS models", () => {
    const saved = {
      providerInstanceId: compatibleId as never,
      modelId: "gpt-4o-mini-tts-2025-12-15" as never,
      voice: "coral" as never,
    };

    expect(resolveSpeechEndpoint(saved, all, { now: beforeCutoff }).status).toBe("ready");
    expect(openAiTtsRetirementFor(saved, all, beforeCutoff)).toMatchObject({
      status: "retiring",
      modelId: "gpt-4o-mini-tts-2025-12-15",
    });

    for (const cutoffNow of [atCutoff, afterCutoff]) {
      const resolved = resolveSpeechEndpoint(saved, all, { now: cutoffNow });
      expect(resolved).toEqual({
        status: "unavailable",
        reason: expect.stringMatching(
          /OpenAI retired gpt-4o-mini-tts-2025-12-15 on January 6, 2027/,
        ),
      });
      expect(openAiTtsRetirementFor(saved, all, cutoffNow)?.status).toBe("retired");
      expect(
        pairedDeviceSpeechStatusOf(
          { synthesis: saved },
          all,
          { actsAsHostPerson: true },
          { now: cutoffNow },
        ).synthesis,
      ).toEqual({
        status: "unavailable",
        reason: expect.stringMatching(/January 6, 2027/),
        settingsTarget: VOICE_SYNTHESIS_TARGET,
      });
    }
  });

  it("checks provider availability and auth independently of the date while preserving custom hosts and third-party voices", () => {
    const disabledSaved = {
      providerInstanceId: disabledId as never,
      modelId: "tts-1-hd-1106" as never,
      voice: "alloy" as never,
    };
    expect(resolveSpeechEndpoint(disabledSaved, all, { now: beforeCutoff })).toEqual({
      status: "unavailable",
      reason: "The chosen provider is disabled.",
    });
    expect(resolveSpeechEndpoint(disabledSaved, all, { now: afterCutoff })).toEqual({
      status: "unavailable",
      reason: "The chosen provider is disabled.",
    });
    expect(openAiTtsRetirementFor(disabledSaved, all, beforeCutoff)?.status).toBe("retiring");
    expect(openAiTtsRetirementFor(disabledSaved, all, afterCutoff)?.status).toBe("retired");

    const planSaved = {
      providerInstanceId: chatGptPlanId as never,
      modelId: "gpt-4o-mini-tts" as never,
      voice: "alloy" as never,
    };
    expect(resolveSpeechEndpoint(planSaved, all, { now: beforeCutoff })).toEqual({
      status: "unavailable",
      reason: expect.stringMatching(/ChatGPT plan/),
    });
    expect(openAiTtsRetirementFor(planSaved, all, afterCutoff)).toBeUndefined();

    const customSaved = {
      providerInstanceId: customHostId as never,
      modelId: "gpt-4o-mini-tts" as never,
      voice: "alloy" as never,
    };
    expect(resolveSpeechEndpoint(customSaved, all, { now: afterCutoff }).status).toBe("ready");
    expect(openAiTtsRetirementFor(customSaved, all, afterCutoff)).toBeUndefined();

    const mistralSaved = {
      providerInstanceId: mistralId as never,
      modelId: "voxtral-mini-tts-2603" as never,
      voice: "lars" as never,
    };
    expect(resolveSpeechEndpoint(mistralSaved, all, { now: afterCutoff }).status).toBe("ready");
    expect(openAiTtsRetirementFor(mistralSaved, all, afterCutoff)).toBeUndefined();
  });
});

describe("on-device transcription", () => {
  const endpoint = { providerInstanceId: compatibleId as never, modelId: "whisper-1" as never };
  const local = { transcriptionEngine: "apple-speech" as const, transcription: endpoint };

  it("keeps the endpoint for everyone who has not chosen the on-device engine", () => {
    expect(
      resolveTranscriptionEndpoint({ transcription: endpoint }, instances, { now: beforeCutoff }),
    ).toMatchObject({
      status: "ready",
      modelId: "whisper-1",
    });
    expect(
      speechStatusOf(
        { transcription: endpoint },
        instances,
        {
          status: "ready",
          language: "nb-NO" as never,
        },
        { now: beforeCutoff },
      ).transcription,
    ).toEqual({ status: "ready", providerInstanceId: compatibleId, modelId: "whisper-1" });
  });

  it("offers no endpoint while the on-device engine is chosen, though one is still saved", () => {
    expect(resolveTranscriptionEndpoint(local, instances).status).toBe("unavailable");
    for (const status of [
      { status: "unsupported", reason: "Apple Speech needs macOS 26." },
      { status: "unsupported-language" },
      { status: "not-downloaded", language: "nb-NO" as never },
      { status: "downloading", language: "nb-NO" as never, fraction: 0.5 },
      { status: "download-failed", language: "nb-NO" as never },
      { status: "failed" },
    ] as const) {
      expect(speechStatusOf(local, instances, status).transcription).toEqual({
        status: "unavailable",
        reason: expect.stringMatching(/Apple/),
        settingsTarget: VOICE_TRANSCRIPTION_TARGET,
      });
    }
    expect(speechStatusOf(local, instances).transcription.status).toBe("unavailable");
  });

  it("is ready once the model is on the computer, and never for a paired device", () => {
    expect(
      speechStatusOf(local, instances, { status: "ready", language: "nb-NO" as never })
        .transcription,
    ).toEqual({ status: "ready", engine: "apple-speech" });
    expect(
      pairedDeviceSpeechStatusOf(local, instances, { actsAsHostPerson: true }).transcription,
    ).toEqual({
      status: "unavailable",
      reason: LOCAL_SPEECH_PAIRED_REASON,
      settingsTarget: VOICE_TRANSCRIPTION_TARGET,
    });
  });
});

describe("paired device transcription budget", () => {
  const start = Date.parse("2026-10-26T09:00:00.000Z");

  it("admits a device's clips up to the budget and refuses the next until the oldest ages out", () => {
    let recent: ReadonlyArray<number> = [];
    for (let index = 0; index < REMOTE_TRANSCRIPTION_BUDGET.maximum; index += 1) {
      const admission = admitRemoteTranscription({ recent, now: start + index * 1_000 });
      expect(admission.kind).toBe("admit");
      recent = admission.recent;
    }
    const refused = admitRemoteTranscription({ recent, now: start + 60_000 });
    expect(refused).toEqual({
      kind: "over-budget",
      recent,
      retryAfterMs: REMOTE_TRANSCRIPTION_BUDGET.windowMs - 60_000,
    });

    const later = admitRemoteTranscription({
      recent,
      now: start + REMOTE_TRANSCRIPTION_BUDGET.windowMs,
    });
    expect(later.kind).toBe("admit");
    expect(later.recent).toHaveLength(REMOTE_TRANSCRIPTION_BUDGET.maximum);
  });
});

describe("paired device read-aloud budget", () => {
  const start = Date.parse("2026-12-13T09:00:00.000Z");
  const { maxCharacters, windowMs } = REMOTE_SYNTHESIS_BUDGET;

  it("holds a paired device to 120,000 characters of read-aloud in any rolling hour and says when enough room frees", () => {
    expect(maxCharacters).toBe(120_000);
    const first = admitRemoteSynthesis({ recent: [], characters: 100_000, now: start });
    expect(first).toEqual({ kind: "admit", recent: [{ at: start, characters: 100_000 }] });
    const second = admitRemoteSynthesis({
      recent: first.recent,
      characters: 20_000,
      now: start + 60_000,
    });
    expect(second.kind).toBe("admit");

    const refused = admitRemoteSynthesis({
      recent: second.recent,
      characters: 5_000,
      now: start + 120_000,
    });
    // Only the first entry's 100,000 leaving makes room for 5,000 more.
    expect(refused).toEqual({
      kind: "over-budget",
      recent: second.recent,
      retryAfterMs: windowMs - 120_000,
    });

    // The first entry ages out; the second alone leaves room.
    const later = admitRemoteSynthesis({
      recent: second.recent,
      characters: 5_000,
      now: start + windowMs,
    });
    expect(later).toEqual({
      kind: "admit",
      recent: [
        { at: start + 60_000, characters: 20_000 },
        { at: start + windowMs, characters: 5_000 },
      ],
    });
  });
});

describe("read-aloud pieces", () => {
  it("cuts text for read-aloud at paragraph and sentence ends into pieces the endpoint accepts, never inside a character", () => {
    const paragraph = `${"Word ".repeat(400).trim()}. ${"More words here. ".repeat(40).trim()}`;
    const text = Array.from({ length: 6 }, () => paragraph).join("\n\n");
    const pieces = readAloudPieces(text);
    expect(text.length).toBeGreaterThan(8_192);
    expect(pieces.length).toBeGreaterThanOrEqual(3);
    for (const piece of pieces) {
      expect(piece.length).toBeLessThanOrEqual(4_096);
      expect(piece).toBe(piece.trim());
      expect(piece.length).toBeGreaterThan(0);
    }
    expect(pieces.join(" ").replace(/\s+/g, " ")).toBe(text.replace(/\s+/g, " "));
    expect(pieces[0]?.endsWith(".")).toBe(true);

    const surrogates = `${"a".repeat(4_095)}😀${"b".repeat(10)}`;
    const cut = readAloudPieces(surrogates);
    expect(cut.join("")).toBe(surrogates);
    for (const piece of cut) {
      expect(piece).not.toMatch(/(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/);
      expect(piece).not.toMatch(/[\uD800-\uDBFF]$/);
    }

    expect(readAloudPieces("  \n\n  ")).toEqual([]);
    expect(readAloudPieces("Short.")).toEqual(["Short."]);
  });
});

describe("voice dictionary", () => {
  it("adds comma-separated terms once each, keeping the first spelling", () => {
    const result = addVoiceDictionaryTerms(["Octant"], " OAuth, octant ,\nKubernetes, oauth ");
    expect(result).toEqual({ status: "added", dictionary: ["Octant", "OAuth", "Kubernetes"] });
  });

  it("refuses a paste that is empty, repeated, too long or over the limit, changing nothing", () => {
    expect(addVoiceDictionaryTerms([], " , ")).toEqual({
      status: "refused",
      reason: "Enter a word or phrase.",
    });
    expect(addVoiceDictionaryTerms(["Octant"], "OCTANT").status).toBe("refused");
    expect(addVoiceDictionaryTerms([], `ok, ${"x".repeat(65)}`).status).toBe("refused");
    const full = Array.from({ length: 100 }, (_, index) => `term${String(index)}`);
    expect(addVoiceDictionaryTerms(full, "one more")).toEqual({
      status: "refused",
      reason: "Your dictionary holds at most 100 terms.",
    });
  });

  it("sends the dictionary as one prompt that keeps the first terms when it is long", () => {
    expect(transcriptionPromptOf(undefined)).toBeUndefined();
    expect(transcriptionPromptOf([])).toBeUndefined();
    expect(transcriptionPromptOf(["Octant", "OAuth"])).toBe("Octant, OAuth");
    const long = Array.from({ length: 100 }, (_, index) => `term-number-${String(index)}`);
    const prompt = transcriptionPromptOf(long) ?? "";
    expect(prompt.length).toBeLessThanOrEqual(800);
    expect(prompt.startsWith("term-number-0, term-number-1,")).toBe(true);
    expect(prompt).not.toContain("term-number-99");
  });

  it("scopes angle-bracket and line-break rejection to OpenAI gpt-transcribe keywords while preserving other destinations", () => {
    expect(addVoiceDictionaryTerms([], "Octant, <component>")).toEqual({
      status: "added",
      dictionary: ["Octant", "<component>"],
    });
    expect(addVoiceDictionaryTerms([], "<component>", { mode: "local" })).toEqual({
      status: "added",
      dictionary: ["<component>"],
    });
    expect(addVoiceDictionaryTerms([], "<component>", { mode: "mistral-context-bias" })).toEqual({
      status: "added",
      dictionary: ["<component>"],
    });
    expect(addVoiceDictionaryTerms([], "<component>", { mode: "prompt" })).toEqual({
      status: "added",
      dictionary: ["<component>"],
    });
    expect(
      addVoiceDictionaryTerms([], "Octant, <script>", { mode: "openai-keywords" }),
    ).toMatchObject({
      status: "refused",
      reason: expect.stringMatching(/OpenAI gpt-transcribe keywords.*<, >/),
    });
    expect(addVoiceDictionaryTerms([], "foo>bar", { mode: "openai-keywords" })).toMatchObject({
      status: "refused",
      reason: expect.stringMatching(/<, >/),
    });
    expect(addVoiceDictionaryTerms([], "safe\rterm", { mode: "openai-keywords" })).toMatchObject({
      status: "refused",
      reason: expect.stringMatching(/<, >/),
    });

    const kwAnalysis = analyzeTranscriptionDictionary(
      ["Octant", "OAuth 2.0", "<bad>", "also>bad", "C++"],
      "openai-keywords",
    );
    expect(kwAnalysis).toEqual({
      sent: ["Octant", "OAuth 2.0", "C++"],
      skippedUnsupported: ["<bad>", "also>bad"],
      skippedOverLimit: [],
    });

    const long = Array.from({ length: 100 }, (_, i) => `term-number-${String(i)}`);
    const promptAnalysis = analyzeTranscriptionDictionary(long, "prompt");
    expect(promptAnalysis.sent.length).toBeGreaterThan(0);
    expect(promptAnalysis.skippedOverLimit.length).toBeGreaterThan(0);
    expect(promptAnalysis.sent.length + promptAnalysis.skippedOverLimit.length).toBe(100);
  });
});

describe("OpenAI transcription retirement, bilingual languages, and pricing policy", () => {
  const openAiApi = compatible(compatibleId, true, {
    displayName: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
  });
  const euOpenAi = compatible("00000000-0000-4000-8000-00000000c019", true, {
    displayName: "OpenAI EU",
    baseUrl: "https://eu.api.openai.com/v1",
  });
  const customHost = compatible(customHostId, true, {
    displayName: "Local Whisper",
    baseUrl: "http://127.0.0.1:7401/v1",
    authentication: "none",
  });
  const mistral = compatible(mistralId, true, {
    displayName: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
  });
  const all = [openAiApi, euOpenAi, customHost, mistral];

  it("applies January 20 cutoff to gpt-4o-mini-transcribe-2025-03-20 and February 26 to remaining legacy models across OpenAI API hosts", () => {
    expect(isOpenAiGptTranscribeModelId("gpt-transcribe")).toBe(true);
    expect(isOpenAiGptTranscribeModelId("gpt-transcribe-2027-01-01")).toBe(true);
    expect(isOpenAiGptTranscribeModelId("gpt-4o-mini-transcribe")).toBe(false);

    expect(
      openAiTranscriptionRetirementCutoffForModel("gpt-4o-mini-transcribe-2025-03-20"),
    ).toEqual({
      retiresAtMs: OPENAI_TRANSCRIPTION_SNAPSHOT_RETIREMENT_AT_MS,
      dateLabel: "January 20, 2027",
    });
    for (const model of [
      "whisper-1",
      "gpt-4o-transcribe",
      "gpt-4o-mini-transcribe",
      "gpt-4o-mini-transcribe-2025-12-15",
      "gpt-4o-transcribe-diarize",
    ]) {
      expect(isRetiredOpenAiTranscriptionModelId(model)).toBe(true);
      expect(openAiTranscriptionRetirementCutoffForModel(model)).toEqual({
        retiresAtMs: OPENAI_TRANSCRIPTION_RETIREMENT_AT_MS,
        dateLabel: "February 26, 2027",
      });
    }
    expect(isRetiredOpenAiTranscriptionModelId("gpt-transcribe")).toBe(false);

    const snapshotRef = {
      providerInstanceId: euOpenAi.id,
      modelId: "gpt-4o-mini-transcribe-2025-03-20" as never,
    };
    expect(
      openAiTranscriptionRetirementFor(
        snapshotRef,
        all,
        OPENAI_TRANSCRIPTION_SNAPSHOT_RETIREMENT_AT_MS - 1,
      )?.status,
    ).toBe("retiring");
    expect(
      resolveTranscriptionEndpoint({ transcription: snapshotRef }, all, {
        now: OPENAI_TRANSCRIPTION_SNAPSHOT_RETIREMENT_AT_MS - 1,
      }).status,
    ).toBe("ready");
    expect(
      openAiTranscriptionRetirementFor(
        snapshotRef,
        all,
        OPENAI_TRANSCRIPTION_SNAPSHOT_RETIREMENT_AT_MS,
      )?.status,
    ).toBe("retired");
    expect(
      resolveTranscriptionEndpoint({ transcription: snapshotRef }, all, {
        now: OPENAI_TRANSCRIPTION_SNAPSHOT_RETIREMENT_AT_MS,
      }),
    ).toMatchObject({ status: "unavailable", reason: expect.stringMatching(/January 20, 2027/) });

    const whisperRef = {
      providerInstanceId: openAiApi.id,
      modelId: "whisper-1" as never,
    };
    expect(
      resolveTranscriptionEndpoint({ transcription: whisperRef }, all, {
        now: OPENAI_TRANSCRIPTION_RETIREMENT_AT_MS - 1,
      }).status,
    ).toBe("ready");
    expect(
      resolveTranscriptionEndpoint({ transcription: whisperRef }, all, {
        now: OPENAI_TRANSCRIPTION_RETIREMENT_AT_MS,
      }),
    ).toMatchObject({ status: "unavailable", reason: expect.stringMatching(/February 26, 2027/) });

    const gptTranscribeRef = {
      providerInstanceId: openAiApi.id,
      modelId: "gpt-transcribe" as never,
    };
    expect(
      openAiTranscriptionRetirementFor(
        gptTranscribeRef,
        all,
        OPENAI_TRANSCRIPTION_RETIREMENT_AT_MS + 86_400_000,
      ),
    ).toBeUndefined();
    expect(
      resolveTranscriptionEndpoint({ transcription: gptTranscribeRef }, all, {
        now: OPENAI_TRANSCRIPTION_RETIREMENT_AT_MS + 86_400_000,
      }).status,
    ).toBe("ready");

    const customWhisperRef = {
      providerInstanceId: customHost.id,
      modelId: "whisper-1" as never,
    };
    expect(
      openAiTranscriptionRetirementFor(
        customWhisperRef,
        all,
        OPENAI_TRANSCRIPTION_RETIREMENT_AT_MS + 86_400_000,
      ),
    ).toBeUndefined();
    expect(
      resolveTranscriptionEndpoint({ transcription: customWhisperRef }, all, {
        now: OPENAI_TRANSCRIPTION_RETIREMENT_AT_MS + 86_400_000,
      }).status,
    ).toBe("ready");
  });

  it("normalizes BCP-47 tags for OpenAI languages[] and keeps primary language populated in VoiceSettings", () => {
    expect(normalizeOpenAiTranscriptionLanguage("nb-NO")).toBe("no");
    expect(normalizeOpenAiTranscriptionLanguage("nn-NO")).toBe("no");
    expect(normalizeOpenAiTranscriptionLanguage("en-US")).toBe("en");
    expect(normalizeOpenAiTranscriptionLanguage("zh-CN")).toBe("zh-cn");
    expect(normalizeOpenAiTranscriptionLanguages(["nb-NO", "no", "en-US", "EN"])).toEqual([
      "no",
      "en",
    ]);

    const single = applyTranscriptionLanguages({}, ["no"]);
    expect(single).toEqual({ language: "no" });
    expect("languages" in single).toBe(false);

    const bilingual = applyTranscriptionLanguages(single, ["no", "en"]);
    expect(bilingual).toEqual({ language: "no", languages: ["no", "en"] });
    expect(effectiveTranscriptionLanguages(bilingual)).toEqual(["no", "en"]);

    const backToSingle = applyTranscriptionLanguages(bilingual, ["no"]);
    expect(backToSingle).toEqual({ language: "no" });
    expect("languages" in backToSingle).toBe(false);

    const automatic = applyTranscriptionLanguages(bilingual, []);
    expect(automatic).toEqual({});
  });

  it("reports concrete OpenAI gpt-transcribe pricing consequences", () => {
    expect(
      openAiTranscriptionPricingDisclosure({
        accountName: "OpenAI",
        targetModelId: "gpt-transcribe",
        previousModelId: "gpt-4o-mini-transcribe",
      }),
    ).toContain("50% more");
    expect(
      openAiTranscriptionPricingDisclosure({
        accountName: "OpenAI",
        targetModelId: "gpt-transcribe",
        previousModelId: "whisper-1",
      }),
    ).toContain("25% less");
    expect(
      openAiTranscriptionPricingDisclosure({
        accountName: "OpenAI",
        targetModelId: "gpt-transcribe",
      }),
    ).toContain("$0.0045/min");
  });
});

describe("OpenAI expressive Realtime playback policy", () => {
  const openAiApi = compatible(compatibleId, true, {
    displayName: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
  });
  const jpOpenAi = compatible("00000000-0000-4000-8000-00000000c021", true, {
    displayName: "OpenAI Japan",
    baseUrl: "https://jp.api.openai.com/v1",
  });
  const chatGptPlan = compatible(chatGptPlanId, true, {
    displayName: "ChatGPT plan",
    baseUrl: "https://api.openai.com/v1",
    oauthDescriptorId: "chatgpt-plan",
  });
  const customHost = compatible(customHostId, true, {
    displayName: "Private endpoint",
    baseUrl: "http://127.0.0.1:7401/v1",
    authentication: "none",
  });
  const disabledOpenAi = compatible(disabledId, false, {
    displayName: "OpenAI (off)",
    baseUrl: "https://api.openai.com/v1",
  });
  const all = [openAiApi, jpOpenAi, chatGptPlan, customHost, disabledOpenAi, imageProfile()];

  it("matches only gpt-realtime-2.1-mini models and lists only official OpenAI API key endpoints", () => {
    expect(isOpenAiExpressiveRealtimeModelId("gpt-realtime-2.1-mini")).toBe(true);
    expect(isOpenAiExpressiveRealtimeModelId("gpt-realtime-2.1-mini-2026-12-01")).toBe(true);
    expect(isOpenAiExpressiveRealtimeModelId("gpt-4o-mini-tts")).toBe(false);
    expect(isOpenAiExpressiveRealtimeModelId("gpt-realtime")).toBe(false);

    expect(listExpressivePlaybackEligibleInstances(all).map((item) => item.id)).toEqual([
      openAiApi.id,
      jpOpenAi.id,
    ]);
  });

  it("resolves ready on official OpenAI API hosts, refuses ChatGPT plan/custom/wrong-model, and stays unavailable on paired devices", () => {
    expect(resolveExpressivePlaybackEndpoint(undefined, all)).toEqual({
      status: "unconfigured",
    });
    expect(expressivePlaybackStatusOf({}, all)).toEqual({
      status: "unconfigured",
      settingsTarget: VOICE_EXPRESSIVE_PLAYBACK_TARGET,
    });
    expect(speechStatusOf({}, all).expressivePlayback).toBeUndefined();
    expect(
      pairedDeviceSpeechStatusOf({}, all, { actsAsHostPerson: true }).expressivePlayback,
    ).toBeUndefined();

    const readyRef = {
      providerInstanceId: jpOpenAi.id,
      modelId: "gpt-realtime-2.1-mini" as never,
      voice: "marin" as never,
    };
    const readySettings = { expressivePlayback: readyRef };
    expect(resolveExpressivePlaybackEndpoint(readyRef, all)).toMatchObject({
      status: "ready",
      instance: jpOpenAi,
      modelId: "gpt-realtime-2.1-mini",
      voice: "marin",
    });
    expect(expressivePlaybackStatusOf(readySettings, all)).toEqual({
      status: "ready",
      providerInstanceId: jpOpenAi.id,
      modelId: "gpt-realtime-2.1-mini",
      voice: "marin",
    });
    expect(speechStatusOf(readySettings, all).expressivePlayback).toEqual({
      status: "ready",
      providerInstanceId: jpOpenAi.id,
      modelId: "gpt-realtime-2.1-mini",
      voice: "marin",
    });
    expect(
      pairedDeviceSpeechStatusOf(readySettings, all, { actsAsHostPerson: true }).expressivePlayback,
    ).toEqual({
      status: "unavailable",
      reason: EXPRESSIVE_PLAYBACK_PAIRED_REASON,
      settingsTarget: VOICE_EXPRESSIVE_PLAYBACK_TARGET,
    });

    expect(
      resolveExpressivePlaybackEndpoint(
        {
          providerInstanceId: chatGptPlan.id,
          modelId: "gpt-realtime-2.1-mini" as never,
          voice: "marin" as never,
        },
        all,
      ),
    ).toMatchObject({
      status: "unavailable",
      reason: expect.stringMatching(/ChatGPT plan/),
    });

    expect(
      resolveExpressivePlaybackEndpoint(
        {
          providerInstanceId: customHost.id,
          modelId: "gpt-realtime-2.1-mini" as never,
          voice: "marin" as never,
        },
        all,
      ),
    ).toMatchObject({
      status: "unavailable",
      reason: expect.stringMatching(/OpenAI API key endpoint/),
    });

    expect(
      resolveExpressivePlaybackEndpoint(
        {
          providerInstanceId: openAiApi.id,
          modelId: "tts-1" as never,
          voice: "marin" as never,
        },
        all,
      ),
    ).toMatchObject({
      status: "unavailable",
      reason: expect.stringMatching(/gpt-realtime-2\.1-mini/),
    });

    expect(
      resolveExpressivePlaybackEndpoint(
        {
          providerInstanceId: disabledOpenAi.id,
          modelId: "gpt-realtime-2.1-mini" as never,
          voice: "marin" as never,
        },
        all,
      ),
    ).toMatchObject({
      status: "unavailable",
      reason: "The chosen provider is disabled.",
    });

    const disclosure = openAiExpressivePricingDisclosure({
      accountName: "OpenAI",
      modelId: "gpt-realtime-2.1-mini",
    });
    expect(disclosure).toContain("$20.00/1M");
    expect(disclosure).toContain("$0.60/1M");
    expect(disclosure).toContain("paraphrase");
  });
});
