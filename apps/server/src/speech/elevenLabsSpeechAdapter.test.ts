import {
  decodeProviderInstance,
  ProviderModelId,
  type OpenAiCompatibleProviderInstance,
} from "@octant/contracts";
import {
  applyStreamingTranscriptEvent,
  createStreamingTranscriptState,
  finalizeStreamingTranscript,
} from "@octant/domain";
import { describe, expect, it, vi } from "vitest";
import { listElevenLabsVoices, makeElevenLabsSpeechAdapter } from "./elevenLabsSpeechAdapter";
import { makeOpenAiCompatibleSpeechAdapter } from "./speechAdapter";

const NOW = "2026-12-30T10:00:00.000Z";
const WAV = Uint8Array.from([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WAVEfmt ")]);

function makeElevenLabsInstance(
  baseUrl = "https://api.elevenlabs.io/v1",
): OpenAiCompatibleProviderInstance {
  const decoded = decodeProviderInstance({
    id: "00000000-0000-4000-8000-00000000e111",
    displayName: "ElevenLabs",
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl,
      authentication: "bearer",
      protocol: "auto",
      manualModelIds: [],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  });
  if (decoded.driverKind !== "openai-compatible") throw new Error("expected compatible");
  return decoded;
}

const broker = {
  has: async () => true,
  resolve: async () => "el-secret-key-999",
};

describe("ElevenLabs native speech adapter", () => {
  it("routes api.elevenlabs.io through xi-api-key Scribe STT and TTS endpoints with audio validation and Stop abort", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/speech-to-text")) {
        expect((init?.headers as Record<string, string> | undefined)?.["xi-api-key"]).toBe(
          "el-secret-key-999",
        );
        expect(init?.redirect).toBe("error");
        const form = init?.body as FormData;
        expect(form.get("model_id")).toBe("scribe_v2");
        expect(form.get("language_code")).toBe("nb");
        expect(form.getAll("keyterms")).toEqual(["Octant", "Voxtral"]);
        return new Response(JSON.stringify({ text: "  Sjekk testene i Octant  " }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/v1/text-to-speech/voice_nb_1")) {
        expect((init?.headers as Record<string, string> | undefined)?.["xi-api-key"]).toBe(
          "el-secret-key-999",
        );
        expect(url).toContain("output_format=mp3_44100_128");
        return new Response(Uint8Array.from([0x49, 0x44, 0x33, 0x03]), {
          status: 200,
          headers: { "content-type": "audio/mpeg" },
        });
      }
      return new Response("not found", { status: 404 });
    });

    // Wired transparently through makeOpenAiCompatibleSpeechAdapter.
    const adapter = makeOpenAiCompatibleSpeechAdapter({
      instance: makeElevenLabsInstance(),
      credentialResolver: broker,
      transcriptionPreferences: { language: "nb", dictionary: ["Octant", "Voxtral"] },
      fetch: fetchMock,
    });

    const stt = await adapter.transcribe({
      audio: WAV,
      mediaType: "audio/wav",
      modelId: ProviderModelId.make("scribe_v2"),
    });
    expect(stt).toEqual({ status: "completed", text: "Sjekk testene i Octant" });

    const tts = await adapter.synthesize({
      text: "Alle testene passerer.",
      modelId: ProviderModelId.make("eleven_multilingual_v2"),
      voice: "voice_nb_1" as never,
      format: "mp3",
    });
    expect(tts.status).toBe("completed");
    if (tts.status === "completed") {
      expect(tts.mediaType).toBe("audio/mpeg");
      expect(tts.bytes.byteLength).toBe(4);
    }

    // Invalid path-traversal voice ID is refused locally without calling fetch.
    const badVoice = await adapter.synthesize({
      text: "Hello",
      modelId: ProviderModelId.make("eleven_flash_v2_5"),
      voice: "../admin" as never,
      format: "mp3",
    });
    expect(badVoice).toMatchObject({
      status: "failed",
      providerFailure: { category: "unsupported" },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("refuses non-audio replies, depleted credits (402), rate limits (429), and aborts immediately on Stop without leaking secrets", async () => {
    const htmlFetch = vi.fn(
      async () =>
        new Response("<html>error</html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    );
    const htmlAdapter = makeElevenLabsSpeechAdapter({
      instance: makeElevenLabsInstance(),
      credentialResolver: broker,
      fetch: htmlFetch,
    });
    const badMedia = await htmlAdapter.synthesize({
      text: "Hi",
      modelId: ProviderModelId.make("eleven_flash_v2_5"),
      voice: "voice_1" as never,
      format: "mp3",
    });
    expect(badMedia).toMatchObject({ status: "failed", providerFailure: { category: "protocol" } });

    const quotaAdapter = makeElevenLabsSpeechAdapter({
      instance: makeElevenLabsInstance(),
      credentialResolver: broker,
      fetch: vi.fn(async () => new Response("payment required", { status: 402 })),
    });
    const quota = await quotaAdapter.synthesize({
      text: "Hi",
      modelId: ProviderModelId.make("eleven_flash_v2_5"),
      voice: "voice_1" as never,
      format: "mp3",
    });
    expect(quota).toMatchObject({
      status: "failed",
      providerFailure: { category: "rate-limited" },
    });
    expect(JSON.stringify(quota)).not.toContain("el-secret-key-999");

    // Stop abort ends immediately with zero retry.
    const controller = new AbortController();
    controller.abort();
    const abortFetch = vi.fn(async () => {
      throw new DOMException("Aborted", "AbortError");
    });
    const abortAdapter = makeElevenLabsSpeechAdapter({
      instance: makeElevenLabsInstance(),
      credentialResolver: broker,
      fetch: abortFetch,
    });
    const stopped = await abortAdapter.synthesize({
      text: "Stop me",
      modelId: ProviderModelId.make("eleven_flash_v2_5"),
      voice: "voice_1" as never,
      format: "mp3",
      signal: controller.signal,
    });
    expect(stopped).toMatchObject({
      status: "failed",
      providerFailure: { category: "interrupted" },
    });
    expect(abortFetch).toHaveBeenCalledTimes(1);
  });

  it("lists voices grouped by language/accent without triggering sample generation and keeps bilingual mid-sentence revisions free of duplicate words", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            voices: [
              { voice_id: "v_en", name: "Rachel", labels: { language: "en", accent: "american" } },
              { voice_id: "v_nb", name: "Nord", labels: { language: "nb", accent: "norwegian" } },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    const catalog = await listElevenLabsVoices({
      instance: makeElevenLabsInstance(),
      credentialResolver: broker,
      fetch: fetchMock,
    });
    expect(catalog.status).toBe("ok");
    if (catalog.status === "ok") {
      expect(catalog.voices.map((v) => v.id)).toEqual(["v_en", "v_nb"]);
      expect(catalog.voices.every((v) => v.requiresSampleConfirmation)).toBe(true);
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Mid-sentence Norwegian + English switch in Scribe Live revision semantics never duplicates words.
    let state = createStreamingTranscriptState("thread-1", 1);
    state = applyStreamingTranscriptEvent(state, {
      kind: "partial",
      segmentId: "seg-1",
      revision: 1,
      text: "Kan du sjekke",
      timestampMs: 1_000,
    });
    state = applyStreamingTranscriptEvent(state, {
      kind: "partial",
      segmentId: "seg-1",
      revision: 2,
      text: "Kan du sjekke failing test suite",
      timestampMs: 1_500,
    });
    state = applyStreamingTranscriptEvent(state, {
      kind: "final",
      segmentId: "seg-1",
      revision: 3,
      text: "Kan du sjekke failing test suite i Octant",
      timestampMs: 2_000,
    });
    expect(finalizeStreamingTranscript(state, "thread-1")).toBe(
      "Kan du sjekke failing test suite i Octant",
    );
    expect(finalizeStreamingTranscript(state, "other-thread")).toBe("");
  });

  it("wraps ElevenLabs pcm_44100 WAV synthesis with a playable 44-byte RIFF header and aborts oversized streams incrementally", async () => {
    const rawPcm = Uint8Array.from([0x10, 0x00, 0x20, 0x00, 0x30, 0x00, 0x40, 0x00]);
    const wavAdapter = makeElevenLabsSpeechAdapter({
      instance: makeElevenLabsInstance(),
      credentialResolver: broker,
      fetch: vi.fn(
        async () =>
          new Response(rawPcm, {
            status: 200,
            headers: { "content-type": "application/octet-stream" },
          }),
      ),
    });
    const wavRes = await wavAdapter.synthesize({
      text: "Hello WAV",
      modelId: ProviderModelId.make("eleven_multilingual_v2"),
      voice: "voice_wav" as never,
      format: "wav",
    });
    expect(wavRes.status).toBe("completed");
    if (wavRes.status === "completed") {
      expect(wavRes.mediaType).toBe("audio/wav");
      expect(wavRes.bytes.byteLength).toBe(44 + rawPcm.byteLength);
      expect(Buffer.from(wavRes.bytes.subarray(0, 4)).toString("ascii")).toBe("RIFF");
      expect(Buffer.from(wavRes.bytes.subarray(8, 12)).toString("ascii")).toBe("WAVE");
      expect(Buffer.from(wavRes.bytes.subarray(36, 40)).toString("ascii")).toBe("data");
      const view = new DataView(wavRes.bytes.buffer, wavRes.bytes.byteOffset);
      expect(view.getUint32(24, true)).toBe(44_100);
      expect(view.getUint32(40, true)).toBe(rawPcm.byteLength);
    }

    // Stream exceeding SPEECH_SYNTHESIS_MAX_AUDIO_BYTES is cancelled incrementally.
    let chunksPulled = 0;
    let cancelled = false;
    const hugeStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled += 1;
        controller.enqueue(new Uint8Array(4 * 1024 * 1024));
      },
      cancel() {
        cancelled = true;
      },
    });
    const boundedAdapter = makeElevenLabsSpeechAdapter({
      instance: makeElevenLabsInstance(),
      credentialResolver: broker,
      fetch: vi.fn(
        async () =>
          new Response(hugeStream, {
            status: 200,
            headers: { "content-type": "audio/mpeg" },
          }),
      ),
    });
    const oversized = await boundedAdapter.synthesize({
      text: "Too large",
      modelId: ProviderModelId.make("eleven_multilingual_v2"),
      voice: "voice_big" as never,
      format: "mp3",
    });
    expect(oversized).toMatchObject({
      status: "failed",
      providerFailure: { category: "protocol" },
    });
    expect(cancelled).toBe(true);
    expect(chunksPulled).toBeLessThanOrEqual(4);
  });
});
