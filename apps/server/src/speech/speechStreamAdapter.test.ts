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
    // Session setup configures dedicated transcription with turn_detection disabled (no conversational agent).
    const setupFrame = JSON.parse(String(socket.sent[0])) as Record<string, unknown>;
    expect(setupFrame.type).toBe("transcription_session.update");

    const received: Array<SpeechStreamEvent> = [];
    started.session.subscribe((ev) => received.push(ev));

    expect(await started.session.sendFrame(new Uint8Array(320))).toEqual({ status: "accepted" });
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

    socket.emit("message", {
      data: JSON.stringify({ error: { code: "rate_limit_exceeded", message: "quota reached" } }),
    });
    expect(events.at(-1)).toMatchObject({ kind: "failed", category: "rate-limited" });
    expect(socket.closed).toBe(true);
    // Single-shot: never opens a second socket or retransmits after failure.
    expect(factory).toHaveBeenCalledTimes(1);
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
});
