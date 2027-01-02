import {
  ProviderInstanceId,
  ProviderModelId,
  SPEECH_STREAM_MAX_FRAME_BYTES,
  type OpenAiCompatibleProviderInstance,
  type SpeechStreamEvent,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  startCloudSpeechStream,
  type SpeechWebSocket,
  type SpeechWebSocketFactory,
} from "./speechStreamAdapter";

class FakeSocket implements SpeechWebSocket {
  readyState = 0;
  bufferedAmount = 0;
  readonly sent: Array<string | Uint8Array> = [];
  closed = false;
  readonly listeners = new Map<string, Array<(arg: { readonly data?: unknown }) => void>>();

  addEventListener(event: string, listener: (arg: { readonly data?: unknown }) => void): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }
  send(data: string | Uint8Array): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
    this.readyState = 3;
  }
  emit(event: string, arg: { readonly data?: unknown } = {}): void {
    if (event === "open") this.readyState = 1;
    for (const listener of this.listeners.get(event) ?? []) listener(arg);
  }
}

function makeInstance(baseUrl: string, displayName: string): OpenAiCompatibleProviderInstance {
  return {
    id: ProviderInstanceId.make("22222222-2222-4222-8222-222222222222"),
    driverKind: "openai-compatible",
    displayName,
    enabled: true,
    createdAt: "2026-12-30T00:00:00.000Z",
    updatedAt: "2026-12-30T00:00:00.000Z",
    configuration: {
      baseUrl,
      authentication: "bearer",
      credentialId: "cred-live" as never,
      models: [],
    },
  } as unknown as OpenAiCompatibleProviderInstance;
}

describe("cloud streaming speech-to-text adapters", () => {
  it("establishes OpenAI gpt-live-transcribe with transcription intent only, accumulates deltas, and closes on finish", async () => {
    const socket = new FakeSocket();
    let seenUrl = "";
    let seenHeaders: Readonly<Record<string, string>> = {};
    const createWebSocket: SpeechWebSocketFactory = (url, headers) => {
      seenUrl = url;
      seenHeaders = headers;
      queueMicrotask(() => socket.emit("open"));
      return socket;
    };

    const started = await startCloudSpeechStream({
      provider: "openai-live-transcribe",
      instance: makeInstance("https://api.openai.com/v1", "OpenAI"),
      modelId: ProviderModelId.make("gpt-live-transcribe"),
      language: "no",
      dictionary: ["Octant" as never],
      credentialResolver: { has: async () => true, resolve: async () => "sk-test-secret" },
      createWebSocket,
    });

    expect(started.status).toBe("ready");
    if (started.status !== "ready") return;
    expect(seenUrl).toBe("wss://api.openai.com/v1/realtime?intent=transcription");
    expect(seenHeaders.Authorization).toBe("Bearer sk-test-secret");
    expect(seenHeaders["OpenAI-Beta"]).toBeUndefined();
    // Session setup configures OpenAI GA transcription session with turn_detection disabled.
    const setupFrame = JSON.parse(String(socket.sent[0])) as {
      readonly type?: string;
      readonly session?: {
        readonly type?: string;
        readonly audio?: {
          readonly input?: {
            readonly format?: { readonly type?: string; readonly rate?: number };
            readonly transcription?: {
              readonly model?: string;
              readonly languages?: ReadonlyArray<string>;
            };
          };
        };
      };
    };
    expect(setupFrame.type).toBe("session.update");
    expect(setupFrame.session?.type).toBe("transcription");
    expect(setupFrame.session?.audio?.input?.format).toEqual({ type: "audio/pcm", rate: 24_000 });
    expect(setupFrame.session?.audio?.input?.transcription?.model).toBe("gpt-live-transcribe");
    expect(setupFrame.session?.audio?.input?.transcription?.languages).toEqual(["no"]);

    const received: Array<SpeechStreamEvent> = [];
    started.session.subscribe((ev) => received.push(ev));

    expect(await started.session.sendFrame(new Uint8Array(320))).toEqual({ status: "accepted" });
    // OpenAI Realtime requires 24 kHz PCM16: 320 bytes @ 16 kHz resamples to 480 bytes @ 24 kHz.
    const audioPayload = JSON.parse(String(socket.sent[1])) as {
      readonly type: string;
      readonly audio: string;
    };
    expect(audioPayload.type).toBe("input_audio_buffer.append");
    expect(Buffer.from(audioPayload.audio, "base64").byteLength).toBe(480);

    expect(
      await started.session.sendFrame(new Uint8Array(SPEECH_STREAM_MAX_FRAME_BYTES + 2)),
    ).toMatchObject({ status: "rejected", category: "invalid" });

    socket.emit("message", {
      data: JSON.stringify({
        type: "conversation.item.input_audio_transcription.delta",
        item_id: "item-1",
        delta: "Sjekk ",
      }),
    });
    socket.emit("message", {
      data: JSON.stringify({
        type: "conversation.item.input_audio_transcription.delta",
        item_id: "item-1",
        delta: "Octant",
      }),
    });
    const finishPromise = started.session.finish();
    socket.emit("message", {
      data: JSON.stringify({
        type: "input_audio_buffer.committed",
        item_id: "item-1",
      }),
    });
    socket.emit("message", {
      data: JSON.stringify({
        type: "conversation.item.input_audio_transcription.completed",
        item_id: "item-1",
        transcript: "Sjekk Octant nå.",
      }),
    });

    expect(await finishPromise).toEqual({ status: "completed", text: "Sjekk Octant nå." });
    expect(received.filter((e) => e.kind === "partial").map((e) => e.text)).toEqual([
      "Sjekk ",
      "Sjekk Octant",
    ]);
    expect(socket.closed).toBe(true);
  });

  it("streams Mistral Voxtral 3 realtime, handles quota errors without retransmit, and closes on cancel", async () => {
    const socket = new FakeSocket();
    const factory = vi.fn<SpeechWebSocketFactory>((url) => {
      expect(url).toContain("wss://api.mistral.ai/v1/audio/transcriptions/realtime");
      expect(url).toContain("voxtral-mini-transcribe-realtime-3-0");
      queueMicrotask(() => socket.emit("open"));
      return socket;
    });

    const started = await startCloudSpeechStream({
      provider: "mistral-voxtral-realtime",
      instance: makeInstance("https://api.mistral.ai/v1", "Mistral"),
      modelId: ProviderModelId.make("voxtral-mini-transcribe-realtime-3-0"),
      credentialResolver: { has: async () => true, resolve: async () => "mistral-key" },
      createWebSocket: factory,
    });
    expect(started.status).toBe("ready");
    if (started.status !== "ready") return;

    const events: Array<SpeechStreamEvent> = [];
    started.session.subscribe((ev) => events.push(ev));

    // Mistral session.update nests configuration under `session`.
    const setupFrame = JSON.parse(String(socket.sent[0])) as {
      readonly type: string;
      readonly session?: {
        readonly model?: string;
        readonly audio_format?: { readonly sample_rate?: number };
      };
    };
    expect(setupFrame.type).toBe("session.update");
    expect(setupFrame.session?.model).toBe("voxtral-mini-transcribe-realtime-3-0");
    expect(setupFrame.session?.audio_format?.sample_rate).toBe(16_000);

    // Mistral text deltas append cumulatively rather than replacing prior text.
    socket.emit("message", {
      data: JSON.stringify({ type: "transcription.text.delta", text: "Hei " }),
    });
    socket.emit("message", {
      data: JSON.stringify({ type: "transcription.text.delta", text: "verden" }),
    });
    expect(events.filter((e) => e.kind === "partial").map((e) => e.text)).toEqual([
      "Hei ",
      "Hei verden",
    ]);

    socket.emit("message", {
      data: JSON.stringify({ error: { code: "rate_limit_exceeded", message: "quota reached" } }),
    });
    expect(events.at(-1)).toMatchObject({ kind: "failed", category: "rate-limited" });
    expect(socket.closed).toBe(true);
    // Single-shot: never opens a second socket or retransmits after failure.
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it("refuses non-HTTPS origins and custom ports before resolving credentials", async () => {
    const resolve = vi.fn(async () => "secret-token");
    const factory = vi.fn<SpeechWebSocketFactory>(() => new FakeSocket());

    const insecure = await startCloudSpeechStream({
      provider: "mistral-voxtral-realtime",
      instance: makeInstance("http://api.mistral.ai/v1", "Mistral"),
      modelId: ProviderModelId.make("voxtral-mini-transcribe-realtime-3-0"),
      credentialResolver: { has: async () => true, resolve },
      createWebSocket: factory,
    });
    expect(insecure).toMatchObject({
      status: "failed",
      providerFailure: { category: "unsupported" },
    });

    const customPort = await startCloudSpeechStream({
      provider: "mistral-voxtral-realtime",
      instance: makeInstance("https://api.mistral.ai:8443/v1", "Mistral"),
      modelId: ProviderModelId.make("voxtral-mini-transcribe-realtime-3-0"),
      credentialResolver: { has: async () => true, resolve },
      createWebSocket: factory,
    });
    expect(customPort).toMatchObject({
      status: "failed",
      providerFailure: { category: "unsupported" },
    });
    expect(resolve).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
  });

  it("enforces socket bufferedAmount backpressure and treats premature close during finish as interrupted", async () => {
    const socket = new FakeSocket();
    const started = await startCloudSpeechStream({
      provider: "mistral-voxtral-realtime",
      instance: makeInstance("https://api.mistral.ai/v1", "Mistral"),
      modelId: ProviderModelId.make("voxtral-mini-transcribe-realtime-3-0"),
      credentialResolver: { has: async () => true, resolve: async () => "mistral-key" },
      createWebSocket: () => {
        queueMicrotask(() => socket.emit("open"));
        return socket;
      },
    });
    expect(started.status).toBe("ready");
    if (started.status !== "ready") return;

    socket.bufferedAmount = SPEECH_STREAM_MAX_FRAME_BYTES * 8;
    expect(await started.session.sendFrame(new Uint8Array(640))).toMatchObject({
      status: "rejected",
      category: "rate-limited",
    });
    socket.bufferedAmount = 0;

    const events: Array<SpeechStreamEvent> = [];
    started.session.subscribe((ev) => events.push(ev));
    socket.emit("message", {
      data: JSON.stringify({ type: "transcription.text.delta", text: "Bare første del" }),
    });
    const finishPromise = started.session.finish();
    // Socket closes before sending transcription.done: must fail/interrupt, never claim completed.
    socket.emit("close");
    expect(await finishPromise).toMatchObject({
      status: "failed",
      providerFailure: { category: "unavailable" },
    });
    expect(events.at(-1)).toMatchObject({
      kind: "interrupted",
      confirmedText: "Bare første del",
    });
  });

  it("supports ElevenLabs scribe_v3_live multilang_mode and closes immediately on cancel", async () => {
    const socket = new FakeSocket();
    let urlSeen = "";
    const started = await startCloudSpeechStream({
      provider: "elevenlabs-scribe-live",
      instance: makeInstance("https://api.elevenlabs.io/v1", "ElevenLabs"),
      modelId: ProviderModelId.make("scribe_v3_live"),
      dictionary: ["Octant" as never],
      credentialResolver: { has: async () => true, resolve: async () => "xi-test" },
      createWebSocket: (url) => {
        urlSeen = url;
        queueMicrotask(() => socket.emit("open"));
        return socket;
      },
    });
    expect(started.status).toBe("ready");
    if (started.status !== "ready") return;
    expect(urlSeen).toContain("multilang_mode=true");

    const events: Array<SpeechStreamEvent> = [];
    started.session.subscribe((ev) => events.push(ev));
    socket.emit("message", {
      data: JSON.stringify({ message_type: "committed_transcript", text: "Vi kjører git status" }),
    });
    started.session.cancel("User cancelled.");
    expect(socket.closed).toBe(true);
    expect(events.at(-1)).toMatchObject({
      kind: "interrupted",
      confirmedText: "Vi kjører git status",
    });
  });

  it("buffers Gemini live dictation until setupComplete and waits for the post-finish settle window on late turnComplete and finished sentences", async () => {
    vi.useFakeTimers();
    try {
      const socket = new FakeSocket();
      const started = await startCloudSpeechStream({
        provider: "google-live-transcribe",
        instance: makeInstance("https://generativelanguage.googleapis.com/v1beta", "Google AI"),
        modelId: ProviderModelId.make("gemini-transcribe-live-1"),
        credentialResolver: { has: async () => true, resolve: async () => "goog-key" },
        createWebSocket: () => {
          queueMicrotask(() => socket.emit("open"));
          return socket;
        },
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(started.status).toBe("ready");
      if (started.status !== "ready") return;

      // Audio frame sent BEFORE setupComplete is buffered rather than sent early.
      expect(await started.session.sendFrame(new Uint8Array(320))).toEqual({ status: "accepted" });
      expect(socket.sent).toHaveLength(1);

      // setupComplete flushes buffered audio in order.
      socket.emit("message", { data: JSON.stringify({ setupComplete: {} }) });
      expect(socket.sent).toHaveLength(2);

      // Incremental inputTranscription chunks WITHOUT `finished: true` accumulate, and a late
      // turnComplete after finish() restarts the 1.5s settle window so trailing words 200ms later stay.
      socket.emit("message", {
        data: new TextEncoder().encode(
          JSON.stringify({ serverContent: { inputTranscription: { text: "Check " } } }),
        ),
      });
      socket.emit("message", {
        data: new TextEncoder().encode(
          JSON.stringify({ serverContent: { inputTranscription: { text: "the build" } } }),
        ),
      });
      const finishPromise = started.session.finish();
      socket.emit("message", {
        data: new TextEncoder().encode(JSON.stringify({ serverContent: { turnComplete: true } })),
      });
      await vi.advanceTimersByTimeAsync(200);
      socket.emit("message", {
        data: new TextEncoder().encode(
          JSON.stringify({ serverContent: { inputTranscription: { text: " right now" } } }),
        ),
      });
      await vi.advanceTimersByTimeAsync(1_500);
      expect(await finishPromise).toEqual({
        status: "completed",
        text: "Check the build right now",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("never duplicates multi-sentence Gemini finished transcripts and keeps late post-finish finished:true and partial chunks", async () => {
    vi.useFakeTimers();
    try {
      const socket = new FakeSocket();
      const started = await startCloudSpeechStream({
        provider: "google-live-transcribe",
        instance: makeInstance("https://generativelanguage.googleapis.com/v1beta", "Google AI"),
        modelId: ProviderModelId.make("gemini-transcribe-live-1"),
        credentialResolver: { has: async () => true, resolve: async () => "goog-key" },
        createWebSocket: () => {
          queueMicrotask(() => socket.emit("open"));
          return socket;
        },
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(started.status).toBe("ready");
      if (started.status !== "ready") return;

      socket.emit("message", { data: JSON.stringify({ setupComplete: {} }) });
      expect(await started.session.sendFrame(new Uint8Array(320))).toEqual({ status: "accepted" });

      // Multiple finished: true sentences MUST NOT duplicate earlier text.
      socket.emit("message", {
        data: JSON.stringify({
          serverContent: { inputTranscription: { text: "First sentence.", finished: true } },
        }),
      });
      const finishPromise = started.session.finish();
      // A finished: true sentence right after finish() restarts the 1.5s settle window
      // instead of closing early and dropping a sentence arriving 200ms later.
      socket.emit("message", {
        data: JSON.stringify({
          serverContent: { inputTranscription: { text: "Second sentence.", finished: true } },
        }),
      });
      await vi.advanceTimersByTimeAsync(200);
      socket.emit("message", {
        data: JSON.stringify({
          serverContent: { inputTranscription: { text: "run the tests" } },
        }),
      });
      await vi.advanceTimersByTimeAsync(500);
      socket.emit("message", {
        data: JSON.stringify({
          serverContent: { inputTranscription: { text: " but do not push" } },
        }),
      });
      await vi.advanceTimersByTimeAsync(1_500);
      expect(await finishPromise).toEqual({
        status: "completed",
        text: "First sentence. Second sentence. run the tests but do not push",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("finishes silent Gemini live dictation cleanly after the 1.5s settle window instead of timing out", async () => {
    vi.useFakeTimers();
    try {
      const socket = new FakeSocket();
      const started = await startCloudSpeechStream({
        provider: "google-live-transcribe",
        instance: makeInstance("https://generativelanguage.googleapis.com/v1beta", "Google AI"),
        modelId: ProviderModelId.make("gemini-transcribe-live-1"),
        credentialResolver: { has: async () => true, resolve: async () => "goog-key" },
        createWebSocket: () => {
          queueMicrotask(() => socket.emit("open"));
          return socket;
        },
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(started.status).toBe("ready");
      if (started.status !== "ready") return;

      socket.emit("message", { data: JSON.stringify({ setupComplete: {} }) });
      expect(await started.session.sendFrame(new Uint8Array(320))).toEqual({ status: "accepted" });

      const finishPromise = started.session.finish();
      // Gemini ends the turn with no recognized words; must settle cleanly at 1.5s rather than failing at 5s.
      socket.emit("message", {
        data: JSON.stringify({ serverContent: { turnComplete: true } }),
      });
      await vi.advanceTimersByTimeAsync(1_500);
      expect(await finishPromise).toEqual({
        status: "completed",
        text: "",
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
