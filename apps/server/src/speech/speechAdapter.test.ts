import { decodeProviderInstance, type OpenAiCompatibleProviderInstance } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  makeOpenAiCompatibleSpeechAdapter,
  transcriptionPreferencesOf,
  transcriptionRequestIdentity,
} from "./speechAdapter";

const now = "2026-09-05T10:00:00.000Z";
const beforeRetirements = () => Date.parse(now);

function instance(
  overrides: Partial<OpenAiCompatibleProviderInstance["configuration"]> = {},
): OpenAiCompatibleProviderInstance {
  const decoded = decodeProviderInstance({
    id: "00000000-0000-4000-8000-00000000c001",
    displayName: "OpenAI",
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "https://api.openai.com/v1/",
      authentication: "bearer",
      protocol: "auto",
      manualModelIds: [],
      ...overrides,
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
  if (decoded.driverKind !== "openai-compatible") throw new Error("expected compatible");
  return decoded;
}

const credentialResolver = {
  has: async () => true,
  resolve: async () => "sk-test",
};

const wav = Uint8Array.from([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WAVEfmt ")]);

type FetchMock = ReturnType<
  typeof vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>
>;

function firstCall(fetch: FetchMock): { readonly url: string; readonly init: RequestInit } {
  const call = fetch.mock.calls[0];
  if (call === undefined || call[1] === undefined) throw new Error("fetch was not called");
  return { url: String(call[0]), init: call[1] };
}

describe("OpenAI-compatible speech adapter", () => {
  it("posts the clip as multipart to the instance's own audio path with its credential", async () => {
    const fetch: FetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ text: "  hello there  " }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const adapter = makeOpenAiCompatibleSpeechAdapter({
      instance: instance(),
      credentialResolver,
      fetch,
      now: beforeRetirements,
    });

    const result = await adapter.transcribe({
      audio: wav,
      mediaType: "audio/wav",
      modelId: "whisper-1" as never,
      language: "nb",
    });

    expect(result).toEqual({ status: "completed", text: "hello there" });
    const { url, init } = firstCall(fetch);
    expect(url).toBe("https://api.openai.com/v1/audio/transcriptions");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer sk-test");
    const form = init.body as FormData;
    expect(form.get("model")).toBe("whisper-1");
    expect(form.get("language")).toBe("nb");
    expect(form.get("response_format")).toBe("json");
    const file = form.get("file");
    expect(file).toBeInstanceOf(Blob);
    expect((file as File).name).toBe("recording.wav");
    expect((file as Blob).type).toBe("audio/wav");
  });

  it("applies the configured language when the request names none, and sends the dictionary as the transcription prompt", async () => {
    const fetch: FetchMock = vi.fn(
      async () => new Response(JSON.stringify({ text: "ok" }), { status: 200 }),
    );
    const adapter = makeOpenAiCompatibleSpeechAdapter({
      instance: instance(),
      credentialResolver,
      fetch,
      now: beforeRetirements,
      transcriptionPreferences: transcriptionPreferencesOf({
        language: "sv",
        dictionary: ["Octant", "OAuth"],
      }),
    });

    await adapter.transcribe({ audio: wav, mediaType: "audio/wav", modelId: "whisper-1" as never });

    const form = firstCall(fetch).init.body as FormData;
    expect(form.get("language")).toBe("sv");
    expect(form.get("prompt")).toBe("Octant, OAuth");
    expect(form.getAll("context_bias")).toEqual([]);
  });

  it("an explicit request language wins over the setting", async () => {
    const fetch: FetchMock = vi.fn(
      async () => new Response(JSON.stringify({ text: "ok" }), { status: 200 }),
    );
    const adapter = makeOpenAiCompatibleSpeechAdapter({
      instance: instance(),
      credentialResolver,
      fetch,
      now: beforeRetirements,
      transcriptionPreferences: { language: "sv" },
    });

    await adapter.transcribe({
      audio: wav,
      mediaType: "audio/wav",
      modelId: "whisper-1" as never,
      language: "de",
    });

    const form = firstCall(fetch).init.body as FormData;
    expect(form.get("language")).toBe("de");
    expect(form.get("prompt")).toBeNull();
  });

  it("gives Mistral the dictionary as one context_bias field per term, with no prompt", async () => {
    const fetch: FetchMock = vi.fn(
      async () => new Response(JSON.stringify({ text: "ok" }), { status: 200 }),
    );
    const adapter = makeOpenAiCompatibleSpeechAdapter({
      instance: instance({ baseUrl: "https://api.mistral.ai/v1" }),
      credentialResolver,
      fetch,
      transcriptionPreferences: { dictionary: ["Octant", "OAuth"] },
    });

    await adapter.transcribe({
      audio: wav,
      mediaType: "audio/wav",
      modelId: "voxtral-mini-latest" as never,
    });

    const form = firstCall(fetch).init.body as FormData;
    expect(form.getAll("context_bias")).toEqual(["Octant", "OAuth"]);
    expect(form.get("prompt")).toBeNull();
    expect(form.get("language")).toBeNull();
  });

  it("speaks to an unauthenticated loopback instance without inventing a credential", async () => {
    const fetch: FetchMock = vi.fn(
      async () => new Response(JSON.stringify({ text: "local" }), { status: 200 }),
    );
    const adapter = makeOpenAiCompatibleSpeechAdapter({
      instance: instance({ baseUrl: "http://127.0.0.1:8000/v1", authentication: "none" }),
      fetch,
    });

    const result = await adapter.transcribe({
      audio: wav,
      mediaType: "audio/wav",
      modelId: "whisper-large-v3" as never,
    });

    expect(result).toEqual({ status: "completed", text: "local" });
    const { url, init } = firstCall(fetch);
    expect(url).toBe("http://127.0.0.1:8000/v1/audio/transcriptions");
    expect((init.headers as Record<string, string>).authorization).toBeUndefined();
  });

  it("classifies an endpoint that has no audio route as unsupported, and a bad body as protocol", async () => {
    const missing = makeOpenAiCompatibleSpeechAdapter({
      instance: instance(),
      credentialResolver,
      fetch: async () => new Response("not found", { status: 404 }),
    });
    expect(
      await missing.transcribe({ audio: wav, mediaType: "audio/wav", modelId: "x" as never }),
    ).toMatchObject({ status: "failed", providerFailure: { category: "unsupported" } });

    const garbage = makeOpenAiCompatibleSpeechAdapter({
      instance: instance(),
      credentialResolver,
      fetch: async () => new Response(JSON.stringify({ transcript: 42 }), { status: 200 }),
    });
    expect(
      await garbage.transcribe({ audio: wav, mediaType: "audio/wav", modelId: "x" as never }),
    ).toMatchObject({ status: "failed", providerFailure: { category: "protocol" } });

    const missingKey = makeOpenAiCompatibleSpeechAdapter({
      instance: instance(),
      credentialResolver: { has: async () => false, resolve: async () => "" },
      fetch: async () => new Response("{}", { status: 200 }),
    });
    expect(
      await missingKey.transcribe({ audio: wav, mediaType: "audio/wav", modelId: "x" as never }),
    ).toMatchObject({ status: "failed", providerFailure: { category: "unauthenticated" } });
  });

  it("speaks Mistral's dialect: voice_id in the body and base64 audio_data in the reply", async () => {
    const audio = Uint8Array.from([9, 8, 7]);
    const fetch: FetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ audio_data: Buffer.from(audio).toString("base64") }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const adapter = makeOpenAiCompatibleSpeechAdapter({
      instance: instance({ baseUrl: "https://api.mistral.ai/v1" }),
      credentialResolver,
      fetch,
    });
    const result = await adapter.synthesize({
      text: "Hei",
      modelId: "voxtral-mini-tts-2603" as never,
      voice: "f1c2a3d4-0000-4000-8000-000000000001" as never,
      format: "mp3",
    });
    expect(result.status).toBe("completed");
    if (result.status !== "completed") throw new Error("expected completed");
    expect([...result.bytes]).toEqual([9, 8, 7]);
    expect(result.mediaType).toBe("audio/mpeg");
    const { url, init } = firstCall(fetch);
    expect(url).toBe("https://api.mistral.ai/v1/audio/speech");
    expect(JSON.parse(String(init.body))).toEqual({
      model: "voxtral-mini-tts-2603",
      input: "Hei",
      voice_id: "f1c2a3d4-0000-4000-8000-000000000001",
      response_format: "mp3",
    });

    const noAudio = makeOpenAiCompatibleSpeechAdapter({
      instance: instance({ baseUrl: "https://api.mistral.ai/v1" }),
      credentialResolver,
      fetch: async () => new Response(JSON.stringify({ unexpected: true }), { status: 200 }),
    });
    const refused = await noAudio.synthesize({
      text: "Hei",
      modelId: "voxtral-mini-tts-2603" as never,
      voice: "x" as never,
      format: "mp3",
    });
    expect(refused.status).toBe("failed");

    const malformed = makeOpenAiCompatibleSpeechAdapter({
      instance: instance({ baseUrl: "https://api.mistral.ai/v1" }),
      credentialResolver,
      fetch: async () => new Response(JSON.stringify({ audio_data: "CQgH!!" }), { status: 200 }),
    });
    expect(
      await malformed.synthesize({
        text: "Hei",
        modelId: "voxtral-mini-tts-2603" as never,
        voice: "x" as never,
        format: "mp3",
      }),
    ).toMatchObject({ status: "failed", providerFailure: { category: "protocol" } });
  });

  it("returns synthesized bytes in the requested format and refuses an empty body", async () => {
    const beforeCutoff = () => Date.parse("2027-01-05T23:59:59.000Z");
    const audio = Uint8Array.from([1, 2, 3, 4]);
    const fetch: FetchMock = vi.fn(
      async () => new Response(audio, { status: 200, headers: { "content-type": "audio/mpeg" } }),
    );
    const adapter = makeOpenAiCompatibleSpeechAdapter({
      instance: instance(),
      credentialResolver,
      fetch,
      now: beforeCutoff,
    });

    const result = await adapter.synthesize({
      text: "Hello",
      modelId: "gpt-4o-mini-tts" as never,
      voice: "alloy" as never,
      format: "mp3",
    });

    expect(result.status).toBe("completed");
    if (result.status !== "completed") throw new Error("expected completed");
    expect(result.mediaType).toBe("audio/mpeg");
    expect([...result.bytes]).toEqual([1, 2, 3, 4]);
    const { url, init } = firstCall(fetch);
    expect(url).toBe("https://api.openai.com/v1/audio/speech");
    expect(JSON.parse(String(init.body))).toEqual({
      model: "gpt-4o-mini-tts",
      input: "Hello",
      voice: "alloy",
      response_format: "mp3",
    });

    const empty = makeOpenAiCompatibleSpeechAdapter({
      instance: instance(),
      credentialResolver,
      fetch: async () => new Response(new Uint8Array(0), { status: 200 }),
      now: beforeCutoff,
    });
    expect(
      await empty.synthesize({
        text: "Hello",
        modelId: "tts-1" as never,
        voice: "alloy" as never,
        format: "wav",
      }),
    ).toMatchObject({ status: "failed", providerFailure: { category: "protocol" } });
  });

  it("refuses retired OpenAI TTS models and ChatGPT plan sign-in locally with zero outbound calls while keeping custom hosts working", async () => {
    const afterCutoff = () => Date.parse("2027-01-06T00:00:00.000Z");
    const fetch: FetchMock = vi.fn(
      async () =>
        new Response(Uint8Array.from([1, 2, 3, 4]), {
          status: 200,
          headers: { "content-type": "audio/mpeg" },
        }),
    );

    const openAi = makeOpenAiCompatibleSpeechAdapter({
      instance: instance(),
      credentialResolver,
      fetch,
      now: afterCutoff,
    });
    expect(
      await openAi.synthesize({
        text: "Hello",
        modelId: "gpt-4o-mini-tts-2025-12-15" as never,
        voice: "alloy" as never,
        format: "mp3",
      }),
    ).toMatchObject({
      status: "failed",
      providerFailure: {
        category: "unsupported",
        message: expect.stringMatching(/January 6, 2027/),
      },
    });
    expect(fetch).not.toHaveBeenCalled();

    const chatGptPlan = makeOpenAiCompatibleSpeechAdapter({
      instance: instance({ oauthDescriptorId: "chatgpt-plan" }),
      credentialResolver,
      fetch,
      now: () => Date.parse("2027-01-05T12:00:00.000Z"),
    });
    expect(
      await chatGptPlan.synthesize({
        text: "Hello",
        modelId: "gpt-4o-mini-tts" as never,
        voice: "alloy" as never,
        format: "mp3",
      }),
    ).toMatchObject({
      status: "failed",
      providerFailure: { category: "unsupported", message: expect.stringMatching(/ChatGPT plan/) },
    });
    expect(fetch).not.toHaveBeenCalled();

    const custom = makeOpenAiCompatibleSpeechAdapter({
      instance: instance({ baseUrl: "http://127.0.0.1:7401/v1", authentication: "none" }),
      credentialResolver,
      fetch,
      now: afterCutoff,
    });
    expect(
      await custom.synthesize({
        text: "Hello",
        modelId: "gpt-4o-mini-tts" as never,
        voice: "alloy" as never,
        format: "mp3",
      }),
    ).toMatchObject({ status: "completed", mediaType: "audio/mpeg" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("enforces Hugging Face OAuth inference-api scope and router origin, and keeps OpenRouter distinct", async () => {
    const fetch: FetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ text: "routed ok" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );

    // Identity-only Hugging Face grant (no inference-api scope) fails locally with zero network calls.
    const identityOnly = makeOpenAiCompatibleSpeechAdapter({
      instance: instance({
        baseUrl: "https://router.huggingface.co/v1",
        oauthDescriptorId: "huggingface" as never,
      }),
      credentialResolver,
      grantedOAuthScopes: ["openid", "profile"],
      fetch,
    });
    const refused = await identityOnly.transcribe({
      audio: wav,
      mediaType: "audio/wav",
      modelId: "openai/whisper-large-v3" as never,
    });
    expect(refused).toMatchObject({
      status: "failed",
      providerFailure: { category: "unsupported" },
    });
    expect(fetch).not.toHaveBeenCalled();

    // Valid Hugging Face grant with inference-api scope routes strictly to router.huggingface.co/v1.
    const validHf = makeOpenAiCompatibleSpeechAdapter({
      instance: instance({
        baseUrl: "https://router.huggingface.co/v1",
        oauthDescriptorId: "huggingface" as never,
      }),
      credentialResolver,
      grantedOAuthScopes: ["openid", "profile", "inference-api"],
      fetch,
    });
    expect(
      await validHf.transcribe({
        audio: wav,
        mediaType: "audio/wav",
        modelId: "openai/whisper-large-v3" as never,
      }),
    ).toEqual({ status: "completed", text: "routed ok" });
    expect(firstCall(fetch).url).toBe("https://router.huggingface.co/v1/audio/transcriptions");

    // Credit exhaustion (402) fails cleanly with zero paid replay.
    const depletedFetch: FetchMock = vi.fn(
      async () => new Response("credits depleted", { status: 402 }),
    );
    const depletedHf = makeOpenAiCompatibleSpeechAdapter({
      instance: instance({ baseUrl: "https://router.huggingface.co/v1" }),
      credentialResolver,
      fetch: depletedFetch,
    });
    expect(
      await depletedHf.synthesize({
        text: "Hello",
        modelId: "hexgrad/Kokoro-82M" as never,
        voice: "af_heart" as never,
        format: "mp3",
      }),
    ).toMatchObject({ status: "failed" });
    expect(depletedFetch).toHaveBeenCalledTimes(1);

    // OpenRouter regression control: routes only to openrouter.ai/api/v1 under its own key.
    const orFetch: FetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ text: "openrouter ok" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const openRouter = makeOpenAiCompatibleSpeechAdapter({
      instance: instance({ baseUrl: "https://openrouter.ai/api/v1" }),
      credentialResolver,
      fetch: orFetch,
    });
    expect(
      await openRouter.transcribe({
        audio: wav,
        mediaType: "audio/wav",
        modelId: "whisper-1" as never,
      }),
    ).toEqual({ status: "completed", text: "openrouter ok" });
    expect(firstCall(orFetch).url).toBe("https://openrouter.ai/api/v1/audio/transcriptions");
  });
});

describe("transcription request identity", () => {
  const long = Array.from({ length: 100 }, (_, index) => `term-number-${String(index)}`);

  it("ignores dictionary terms past the prompt cut on OpenAI-shaped endpoints but not on Mistral", () => {
    const openai = "https://api.openai.com/v1";
    const mistral = "https://api.mistral.ai/v1";
    const changedPastCut = [...long.slice(0, 99), "a-new-last-term"];

    expect(transcriptionRequestIdentity(openai, "nb", { dictionary: long })).toBe(
      transcriptionRequestIdentity(openai, "nb", { dictionary: changedPastCut }),
    );
    expect(transcriptionRequestIdentity(mistral, "nb", { dictionary: long })).not.toBe(
      transcriptionRequestIdentity(mistral, "nb", { dictionary: changedPastCut }),
    );
  });

  it("lets the request's own language decide, falling back to Voice settings' language", () => {
    const openai = "https://api.openai.com/v1";
    expect(transcriptionRequestIdentity(openai, "nb", { language: "en" })).toBe(
      transcriptionRequestIdentity(openai, "nb", {}),
    );
    expect(transcriptionRequestIdentity(openai, undefined, { language: "en" })).not.toBe(
      transcriptionRequestIdentity(openai, undefined, {}),
    );
  });

  it("keys OpenAI gpt-transcribe cache identity on normalized languages[] and valid keywords[]", () => {
    const openai = "https://api.openai.com/v1";
    const single = transcriptionRequestIdentity(
      openai,
      undefined,
      { language: "no", dictionary: ["Octant", "<skip>"] },
      "gpt-transcribe",
    );
    const normalizedSame = transcriptionRequestIdentity(
      openai,
      undefined,
      { language: "nb-NO", dictionary: ["Octant", "other>skip"] },
      "gpt-transcribe",
    );
    const bilingual = transcriptionRequestIdentity(
      openai,
      undefined,
      { language: "no", languages: ["no", "en"], dictionary: ["Octant"] },
      "gpt-transcribe",
    );
    const withOverride = transcriptionRequestIdentity(
      openai,
      "sv-SE",
      { language: "no", languages: ["no", "en"], dictionary: ["Octant"] },
      "gpt-transcribe",
    );
    const withOverrideNoSaved = transcriptionRequestIdentity(
      openai,
      "sv",
      { dictionary: ["Octant"] },
      "gpt-transcribe",
    );
    expect(single).toBe(normalizedSame);
    expect(bilingual).not.toBe(single);
    expect(withOverride).toBe(withOverrideNoSaved);
  });
});

describe("OpenAI gpt-transcribe wire contract and retirement enforcement", () => {
  it("encodes auto, Norwegian, bilingual, override, and keywords[] without ever mixing legacy language or prompt", async () => {
    const fetch: FetchMock = vi.fn(
      async () => new Response(JSON.stringify({ text: "ok" }), { status: 200 }),
    );

    // 1. Automatic (no language/languages, no dictionary)
    const autoAdapter = makeOpenAiCompatibleSpeechAdapter({
      instance: instance(),
      credentialResolver,
      fetch,
      now: () => Date.parse("2027-03-01T00:00:00.000Z"),
    });
    await autoAdapter.transcribe({
      audio: wav,
      mediaType: "audio/wav",
      modelId: "gpt-transcribe" as never,
    });
    let form = fetch.mock.calls[0]?.[1]?.body as FormData;
    expect(form.get("model")).toBe("gpt-transcribe");
    expect(form.get("language")).toBeNull();
    expect(form.getAll("languages[]")).toEqual([]);
    expect(form.get("prompt")).toBeNull();
    expect(form.getAll("keywords[]")).toEqual([]);

    // 2. Single Norwegian BCP-47 tag + technical terms + disallowed punctuation skipped
    const nbAdapter = makeOpenAiCompatibleSpeechAdapter({
      instance: instance({ baseUrl: "https://eu.api.openai.com/v1" }),
      credentialResolver,
      fetch,
      now: () => Date.parse("2027-03-01T00:00:00.000Z"),
      transcriptionPreferences: {
        language: "nb-NO",
        dictionary: ["Octant", "OAuth 2.0", "C++", "<bad>", "line\nbreak"],
      },
    });
    await nbAdapter.transcribe({
      audio: wav,
      mediaType: "audio/wav",
      modelId: "gpt-transcribe" as never,
    });
    form = fetch.mock.calls[1]?.[1]?.body as FormData;
    expect(form.get("language")).toBeNull();
    expect(form.getAll("languages[]")).toEqual(["no"]);
    expect(form.get("prompt")).toBeNull();
    expect(form.getAll("keywords[]")).toEqual(["Octant", "OAuth 2.0", "C++"]);

    // 3. Bilingual Norwegian + English
    const bilingualAdapter = makeOpenAiCompatibleSpeechAdapter({
      instance: instance(),
      credentialResolver,
      fetch,
      now: () => Date.parse("2027-03-01T00:00:00.000Z"),
      transcriptionPreferences: transcriptionPreferencesOf({
        language: "nb-NO",
        languages: ["nb-NO", "en-US"],
      }),
    });
    await bilingualAdapter.transcribe({
      audio: wav,
      mediaType: "audio/wav",
      modelId: "gpt-transcribe" as never,
    });
    form = fetch.mock.calls[2]?.[1]?.body as FormData;
    expect(form.get("language")).toBeNull();
    expect(form.getAll("languages[]")).toEqual(["no", "en"]);

    // 4. Explicit tool override replaces saved bilingual languages without mutating settings
    await bilingualAdapter.transcribe({
      audio: wav,
      mediaType: "audio/wav",
      modelId: "gpt-transcribe" as never,
      language: "sv-SE",
    });
    form = fetch.mock.calls[3]?.[1]?.body as FormData;
    expect(form.get("language")).toBeNull();
    expect(form.getAll("languages[]")).toEqual(["sv"]);

    // 5. Private compatible server keeps legacy language + prompt (never languages[] / keywords[])
    const legacyCompatible = makeOpenAiCompatibleSpeechAdapter({
      instance: instance({ baseUrl: "http://127.0.0.1:7401/v1", authentication: "none" }),
      credentialResolver,
      fetch,
      now: () => Date.parse("2027-03-01T00:00:00.000Z"),
      transcriptionPreferences: {
        language: "no",
        languages: ["no", "en"],
        dictionary: ["Octant", "OAuth"],
      },
    });
    await legacyCompatible.transcribe({
      audio: wav,
      mediaType: "audio/wav",
      modelId: "whisper-1" as never,
    });
    form = fetch.mock.calls[4]?.[1]?.body as FormData;
    expect(form.get("language")).toBe("no");
    expect(form.getAll("languages[]")).toEqual([]);
    expect(form.get("prompt")).toBe("Octant, OAuth");
    expect(form.getAll("keywords[]")).toEqual([]);
  });

  it("blocks retired OpenAI transcription models locally at Jan 20 and Feb 26 cutoffs with zero network calls", async () => {
    const fetch: FetchMock = vi.fn(async () => {
      throw new Error("should never reach OpenAI after cutoff");
    });

    const jan20Adapter = makeOpenAiCompatibleSpeechAdapter({
      instance: instance(),
      credentialResolver,
      fetch,
      now: () => Date.parse("2027-01-20T00:00:00.000Z"),
    });
    expect(
      await jan20Adapter.transcribe({
        audio: wav,
        mediaType: "audio/wav",
        modelId: "gpt-4o-mini-transcribe-2025-03-20" as never,
      }),
    ).toMatchObject({
      status: "failed",
      providerFailure: {
        category: "unsupported",
        message: expect.stringMatching(/January 20, 2027/),
      },
    });

    const feb26Adapter = makeOpenAiCompatibleSpeechAdapter({
      instance: instance({ baseUrl: "https://jp.api.openai.com/v1" }),
      credentialResolver,
      fetch,
      now: () => Date.parse("2027-02-26T00:00:00.000Z"),
    });
    for (const modelId of ["whisper-1", "gpt-4o-mini-transcribe", "gpt-4o-transcribe-diarize"]) {
      expect(
        await feb26Adapter.transcribe({
          audio: wav,
          mediaType: "audio/wav",
          modelId: modelId as never,
        }),
      ).toMatchObject({
        status: "failed",
        providerFailure: {
          category: "unsupported",
          message: expect.stringMatching(/February 26, 2027/),
        },
      });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("enforces Hugging Face inference-api scope via real subscriptionOAuthHostFromBroker and refuses even when subscriptionUsageGranted is true", async () => {
    const { subscriptionOAuthHostFromBroker } =
      await import("../providers/oauth/subscriptionOAuthHost");
    let brokerScopes: ReadonlyArray<string> = ["openid", "profile"];
    const subscriptionOAuthHost = subscriptionOAuthHostFromBroker({
      access: async () => ({
        kind: "granted",
        accessToken: "hf_oauth_token",
        subscriptionUsageGranted: true,
        grantedScopes: brokerScopes,
      }),
      refresh: async () => ({ kind: "refreshed" }),
    });
    const fetch = vi.fn(
      async () => new Response(JSON.stringify({ text: "hello" }), { status: 200 }),
    );
    const hfInstance = instance({
      baseUrl: "https://router.huggingface.co/v1",
      oauthDescriptorId: "huggingface",
    });
    const pointer = JSON.stringify({
      kind: "subscription-oauth",
      credentialRef: "00000000-0000-4000-8000-000000000099",
      descriptorId: "huggingface",
      accountLabel: "Hugging Face account",
    });

    const adapter = makeOpenAiCompatibleSpeechAdapter({
      instance: hfInstance,
      credentialResolver: { has: async () => true, resolve: async () => pointer },
      subscriptionOAuthHost,
      fetch,
    });

    // Without inference-api scope: MUST fail closed even with subscriptionUsageGranted: true.
    const refused = await adapter.transcribe({
      audio: wav,
      mediaType: "audio/wav",
      modelId: "whisper-large-v3" as never,
    });
    expect(refused.status).toBe("failed");
    expect(fetch).not.toHaveBeenCalled();

    // With inference-api scope returned by broker: succeeds!
    brokerScopes = ["openid", "profile", "inference-api"];
    const allowed = await adapter.transcribe({
      audio: wav,
      mediaType: "audio/wav",
      modelId: "whisper-large-v3" as never,
    });
    expect(allowed).toEqual({ status: "completed", text: "hello" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
