import { decodeProviderInstance, type ProviderInstance } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  addVoiceDictionaryTerms,
  admitRemoteSynthesis,
  admitRemoteTranscription,
  listSpeechEligibleInstances,
  LOCAL_SPEECH_PAIRED_REASON,
  PAIRED_READ_ALOUD_REASON,
  pairedDeviceSpeechStatusOf,
  readAloudPieces,
  REMOTE_SYNTHESIS_BUDGET,
  REMOTE_TRANSCRIPTION_BUDGET,
  resolveSpeechEndpoint,
  resolveTranscriptionEndpoint,
  speechStatusOf,
  transcriptionPromptOf,
  VOICE_SYNTHESIS_TARGET,
  VOICE_TRANSCRIPTION_TARGET,
} from "./speechPolicy";

const now = "2026-09-05T10:00:00.000Z";
const compatibleId = "00000000-0000-4000-8000-00000000c001";
const disabledId = "00000000-0000-4000-8000-00000000c002";
const imageId = "00000000-0000-4000-8000-00000000c003";

function compatible(id: string, enabled = true): ProviderInstance {
  return decodeProviderInstance({
    id,
    displayName: enabled ? "OpenAI" : "Groq (off)",
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "https://api.openai.com/v1",
      authentication: "bearer",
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
    const person = pairedDeviceSpeechStatusOf(configured, instances, { actsAsHostPerson: true });
    expect(person.transcription).toEqual(speechStatusOf(configured, instances).transcription);
    expect(person.synthesis).toEqual(speechStatusOf(configured, instances).synthesis);
    expect(person.synthesis.status).toBe("ready");
    const other = pairedDeviceSpeechStatusOf(configured, instances, { actsAsHostPerson: false });
    expect(other.transcription).toEqual(person.transcription);
    expect(other.synthesis).toEqual({
      status: "unavailable",
      reason: PAIRED_READ_ALOUD_REASON,
      settingsTarget: VOICE_SYNTHESIS_TARGET,
    });
    expect(PAIRED_READ_ALOUD_REASON).toBe(
      "Read-aloud needs a device this computer's person paired at Full access.",
    );
    expect(pairedDeviceSpeechStatusOf({}, instances, { actsAsHostPerson: true }).synthesis).toEqual(
      { status: "unconfigured", settingsTarget: VOICE_SYNTHESIS_TARGET },
    );
    expect(
      pairedDeviceSpeechStatusOf({}, instances, { actsAsHostPerson: true }).transcription,
    ).toEqual({ status: "unconfigured", settingsTarget: VOICE_TRANSCRIPTION_TARGET });
  });
});

describe("on-device transcription", () => {
  const endpoint = { providerInstanceId: compatibleId as never, modelId: "whisper-1" as never };
  const local = { transcriptionEngine: "apple-speech" as const, transcription: endpoint };

  it("keeps the endpoint for everyone who has not chosen the on-device engine", () => {
    expect(resolveTranscriptionEndpoint({ transcription: endpoint }, instances)).toMatchObject({
      status: "ready",
      modelId: "whisper-1",
    });
    expect(
      speechStatusOf({ transcription: endpoint }, instances, {
        status: "ready",
        language: "nb-NO" as never,
      }).transcription,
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
});
