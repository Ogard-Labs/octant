import {
  ProviderInstanceId,
  ProviderModelId,
  type OpenAiCompatibleProviderInstance,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { startLiveVoiceSession, type LiveVoiceSessionEvent } from "./liveVoiceSessionAdapter";
import type { SpeechWebSocket, SpeechWebSocketFactory } from "./speechStreamAdapter";

class FakeLiveSocket implements SpeechWebSocket {
  readyState = 0;
  readonly sent: Array<string> = [];
  closed = false;
  readonly listeners = new Map<string, Array<(event: { readonly data?: unknown }) => void>>();

  addEventListener(event: string, listener: (event: { readonly data?: unknown }) => void): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }
  send(data: string | Uint8Array): void {
    this.sent.push(typeof data === "string" ? data : Buffer.from(data).toString("utf8"));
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
    id: ProviderInstanceId.make("44444444-4444-4444-8444-444444444444"),
    driverKind: "openai-compatible",
    displayName,
    enabled: true,
    createdAt: "2026-12-30T00:00:00.000Z",
    updatedAt: "2026-12-30T00:00:00.000Z",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl,
      authentication: "bearer",
      protocol: "auto",
      manualModelIds: [],
    },
  } as unknown as OpenAiCompatibleProviderInstance;
}

describe("liveVoiceSessionAdapter (GPT-Live and Gemini Live)", () => {
  it("delegates GPT-Live tasks to Octant's chosen agent without direct tool execution, deduplicates calls, and stops cleanly on barge-in and end", async () => {
    const socket = new FakeLiveSocket();
    const factory: SpeechWebSocketFactory = (url, headers) => {
      expect(url).toContain("wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini");
      expect(headers.Authorization).toBe("Bearer sk-live-secret");
      queueMicrotask(() => socket.emit("open"));
      return socket;
    };

    const started = await startLiveVoiceSession({
      callId: "call-gpt-1",
      backend: "gpt-live",
      instance: makeInstance("https://api.openai.com/v1", "OpenAI API"),
      modelId: ProviderModelId.make("gpt-realtime-2.1-mini"),
      target: {
        mode: "checkout" as never,
        threadId: "code-9",
        title: "Refactor voice pipeline",
        agentLabel: "Claude Code",
        hostLabel: "This Mac",
      },
      billingConsentAccepted: true,
      recentCommittedSummaries: [
        "Previous step finished. Secret sk-proj-abcdef12345678901234567890",
      ],
      credentialResolver: { has: async () => true, resolve: async () => "sk-live-secret" },
      createWebSocket: factory,
    });

    expect(started.status).toBe("ready");
    if (started.status !== "ready") return;

    // Context sent to voice model exposes ONLY delegate_to_octant_agent and redacts secrets.
    expect(socket.sent[0]).toContain("delegate_to_octant_agent");
    expect(socket.sent[0]).not.toContain("sk-proj-abcdef");

    const events: Array<LiveVoiceSessionEvent> = [];
    started.session.subscribe((event) => events.push(event));

    // Malformed odd-length PCM is rejected cleanly.
    expect(started.session.sendAudioPcm(new Uint8Array(5)).accepted).toBe(false);
    expect(started.session.sendAudioPcm(new Uint8Array(640)).accepted).toBe(true);
    // GPT-Live resamples 16 kHz PCM (640 bytes) to 24 kHz PCM (960 bytes) for OpenAI Realtime.
    const audioMsg = JSON.parse(socket.sent[1]!) as {
      readonly type: string;
      readonly audio: string;
    };
    expect(audioMsg.type).toBe("input_audio_buffer.append");
    expect(Buffer.from(audioMsg.audio, "base64").byteLength).toBe(960);

    socket.emit("message", {
      data: JSON.stringify({
        type: "conversation.item.input_audio_transcription.completed",
        transcript: "Run the failing tests.",
      }),
    });
    // Duplicate function calls with the same call_id emit only ONE delegated request.
    const fnCall = JSON.stringify({
      type: "response.function_call_arguments.done",
      name: "delegate_to_octant_agent",
      call_id: "fn-1",
      arguments: JSON.stringify({ instruction: "Run the failing tests." }),
    });
    socket.emit("message", { data: fnCall });
    socket.emit("message", { data: fnCall });

    const delegated = events.filter((e) => e.kind === "delegated-request");
    expect(delegated).toHaveLength(1);

    started.session.reportAgentProgress("fn-1", "All 27 tests passed.");
    expect(socket.sent.some((frame) => frame.includes("function_call_output"))).toBe(true);

    // Only emit response.cancel when a response is actively in flight; harmless cancel
    // or active-response errors never tear down the call.
    socket.emit("message", { data: JSON.stringify({ type: "response.created" }) });
    started.session.bargeIn();
    expect(socket.sent.some((frame) => frame.includes("response.cancel"))).toBe(true);

    socket.emit("message", {
      data: JSON.stringify({
        type: "error",
        error: {
          code: "response_cancel_not_active",
          message: "Cancellation failed: no active response found",
        },
      }),
    });
    expect(socket.closed).toBe(false);
    expect(events.some((e) => e.kind === "failed")).toBe(false);

    // Hold-to-Talk commitTurn sends input_audio_buffer.commit + response.create cleanly.
    socket.emit("message", { data: JSON.stringify({ type: "response.done" }) });
    started.session.commitTurn();
    expect(socket.sent.some((frame) => frame.includes("input_audio_buffer.commit"))).toBe(true);

    // Previous turn's user caption is cleared on response.done so an unprompted turn-2
    // tool call cannot silently reuse turn 1's transcript.
    socket.emit("message", {
      data: JSON.stringify({
        type: "response.function_call_arguments.done",
        name: "delegate_to_octant_agent",
        call_id: "fn-turn2",
        arguments: JSON.stringify({ instruction: "Delete the branch" }),
      }),
    });
    const turn2 = events.find(
      (e) => e.kind === "delegated-request" && e.request.utteranceId === "fn-turn2",
    );
    expect(turn2?.kind).toBe("delegated-request");
    if (turn2?.kind === "delegated-request") {
      expect(turn2.request.spokenText).toBe("");
      expect(turn2.request.requiresReview).toBe(true);
    }

    started.session.end("User hung up");
    expect(socket.closed).toBe(true);
    expect(events.at(-1)).toMatchObject({ kind: "ended", mediaUsageKnown: false });
  });

  it("runs Gemini Live behind the same contract, refuses without billing consent, and enforces expiry", async () => {
    const refused = await startLiveVoiceSession({
      callId: "call-gem-0",
      backend: "gemini-live",
      instance: makeInstance("https://generativelanguage.googleapis.com/v1beta", "Google AI"),
      modelId: ProviderModelId.make("gemini-2.5-flash-native-audio"),
      target: {
        mode: "folder" as never,
        threadId: "work-2",
        title: "Draft roadmap",
        agentLabel: "Codex",
        hostLabel: "This Mac",
      },
      billingConsentAccepted: false,
      credentialResolver: { has: async () => true, resolve: async () => "goog-secret" },
    });
    expect(refused).toMatchObject({
      status: "failed",
      providerFailure: { category: "unauthorized" },
    });

    vi.useFakeTimers();
    try {
      const socket = new FakeLiveSocket();
      const started = await startLiveVoiceSession({
        callId: "call-gem-1",
        backend: "gemini-live",
        instance: makeInstance("https://generativelanguage.googleapis.com/v1beta", "Google AI"),
        modelId: ProviderModelId.make("gemini-2.5-flash-native-audio"),
        target: {
          mode: "folder" as never,
          threadId: "work-2",
          title: "Draft roadmap",
          agentLabel: "Codex",
          hostLabel: "This Mac",
        },
        billingConsentAccepted: true,
        maxDurationMs: 10_000,
        credentialResolver: { has: async () => true, resolve: async () => "goog-secret" },
        createWebSocket: (_url, headers) => {
          expect(headers["x-goog-api-key"]).toBe("goog-secret");
          queueMicrotask(() => socket.emit("open"));
          return socket;
        },
      });
      expect(started.status).toBe("ready");
      if (started.status !== "ready") return;

      const events: Array<LiveVoiceSessionEvent> = [];
      started.session.subscribe((ev) => events.push(ev));

      // Audio queued BEFORE Gemini setupComplete stays buffered and flushes in order after setupComplete.
      expect(started.session.sendAudioPcm(new Uint8Array(320))).toEqual({ accepted: true });
      expect(socket.sent).toHaveLength(1);
      socket.emit("message", { data: JSON.stringify({ setupComplete: {} }) });
      expect(socket.sent).toHaveLength(2);
      const sentAudio = JSON.parse(String(socket.sent[1])) as {
        readonly realtimeInput?: {
          readonly audio?: { readonly mimeType?: string; readonly data?: string };
          readonly mediaChunks?: unknown;
        };
      };
      expect(sentAudio.realtimeInput?.audio?.mimeType).toBe("audio/pcm;rate=16000");
      expect(sentAudio.realtimeInput?.mediaChunks).toBeUndefined();

      // Hold-to-Talk commitTurn sends Gemini audioStreamEnd.
      started.session.commitTurn();
      expect(socket.sent.some((frame) => frame.includes('"audioStreamEnd":true'))).toBe(true);

      // Incremental Gemini inputTranscription chunks (without undocumented `finished: true`)
      // correlate cleanly with a same-turn delegated request.
      socket.emit("message", {
        data: new TextEncoder().encode(
          JSON.stringify({
            serverContent: { inputTranscription: { text: "Summarize milestone 2" } },
          }),
        ),
      });
      socket.emit("message", {
        data: new TextEncoder().encode(
          JSON.stringify({
            toolCall: {
              functionCalls: [
                {
                  id: "gem-fn-correlated",
                  name: "delegate_to_octant_agent",
                  args: { instruction: "Summarize milestone 2", scope_changed: false },
                },
              ],
            },
          }),
        ),
      });
      const correlated = events.find(
        (e) => e.kind === "delegated-request" && e.request.utteranceId === "gem-fn-correlated",
      );
      expect(correlated?.kind).toBe("delegated-request");
      if (correlated?.kind === "delegated-request") {
        expect(correlated.request.spokenText).toBe("Summarize milestone 2");
        expect(correlated.request.requiresReview).toBe(false);
      }

      // Subsequent toolCall with NO fresh user transcript MUST still force review.
      socket.emit("message", {
        data: new TextEncoder().encode(
          JSON.stringify({
            toolCall: {
              functionCalls: [
                {
                  id: "gem-fn-1",
                  name: "delegate_to_octant_agent",
                  args: { instruction: "Summarize milestone 2", scope_changed: false },
                },
              ],
            },
          }),
        ),
      });
      const delegated = events.find(
        (e) => e.kind === "delegated-request" && e.request.utteranceId === "gem-fn-1",
      );
      expect(delegated?.kind).toBe("delegated-request");
      if (delegated?.kind === "delegated-request") {
        // Missing correlated user caption MUST force explicit on-screen review.
        expect(delegated.request.spokenText).toBe("");
        expect(delegated.request.reformulatedText).toBe("Summarize milestone 2");
        expect(delegated.request.requiresReview).toBe(true);
      }

      // Expiry closes socket cleanly with zero background audio or second session.
      vi.advanceTimersByTime(10_000);
      expect(socket.closed).toBe(true);
      expect(events.some((e) => e.kind === "ended")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("disables OpenAI server VAD in Hold-to-Talk, skips empty commits, waits for committed before response.create, and rejects late prior-turn item_id transcripts", async () => {
    const socket = new FakeLiveSocket();
    const started = await startLiveVoiceSession({
      callId: "call-gpt-htt",
      backend: "gpt-live",
      instance: makeInstance("https://api.openai.com/v1", "OpenAI API"),
      modelId: ProviderModelId.make("gpt-realtime-2.1-mini"),
      target: {
        mode: "checkout" as never,
        threadId: "code-htt",
        title: "Hold to talk test",
        agentLabel: "Claude Code",
        hostLabel: "This Mac",
      },
      billingConsentAccepted: true,
      holdToTalk: true,
      credentialResolver: { has: async () => true, resolve: async () => "sk-live-secret" },
      createWebSocket: () => {
        queueMicrotask(() => socket.emit("open"));
        return socket;
      },
    });
    expect(started.status).toBe("ready");
    if (started.status !== "ready") return;

    const events: Array<LiveVoiceSessionEvent> = [];
    started.session.subscribe((ev) => events.push(ev));

    // 1. Initial setup with holdToTalk: true explicitly disables server VAD.
    const setup = JSON.parse(socket.sent[0]!) as {
      readonly session?: {
        readonly audio?: { readonly input?: { readonly turn_detection?: unknown } };
      };
    };
    expect(setup.session?.audio?.input?.turn_detection).toBeNull();

    // 2. Empty commitTurn (before any audio sent) emits zero commits or response.create frames.
    const sentBeforeEmpty = socket.sent.length;
    started.session.commitTurn();
    expect(socket.sent.length).toBe(sentBeforeEmpty);

    // 3. After audio arrives, commitTurn sends commit ONLY and waits for input_audio_buffer.committed
    //    before sending response.create.
    expect(started.session.sendAudioPcm(new Uint8Array(640))).toEqual({ accepted: true });
    started.session.commitTurn();
    expect(socket.sent.at(-1)).toContain("input_audio_buffer.commit");
    expect(socket.sent.some((m) => m.includes("response.create"))).toBe(false);
    socket.emit("message", {
      data: JSON.stringify({ type: "input_audio_buffer.committed", item_id: "item-a" }),
    });
    expect(socket.sent.at(-1)).toContain("response.create");

    // 4. Switching back to hands-free re-enables server_vad.
    started.session.setHoldToTalk(false);
    expect(socket.sent.at(-1)).toContain("server_vad");

    // 5. Hold-to-Talk turn A transcript arrives, then turn B commits item-b WITHOUT
    //    speech_started: committing item-b MUST clear turn A's caption AND mark item-a stale!
    socket.emit("message", {
      data: JSON.stringify({
        type: "conversation.item.input_audio_transcription.completed",
        item_id: "item-a",
        transcript: "Run the unit tests",
      }),
    });
    socket.emit("message", {
      data: JSON.stringify({ type: "input_audio_buffer.committed", item_id: "item-b" }),
    });
    socket.emit("message", {
      data: JSON.stringify({
        type: "response.function_call_arguments.done",
        name: "delegate_to_octant_agent",
        call_id: "fn-late-a",
        arguments: JSON.stringify({ instruction: "Run the unit tests" }),
      }),
    });
    const turnB = events.find(
      (e) => e.kind === "delegated-request" && e.request.utteranceId === "fn-late-a",
    );
    expect(turnB?.kind).toBe("delegated-request");
    if (turnB?.kind === "delegated-request") {
      expect(turnB.request.spokenText).toBe("");
      expect(turnB.request.requiresReview).toBe(true);
    }

    // 6. Delayed item-a transcription arriving AFTER item-b was committed is also ignored.
    socket.emit("message", {
      data: JSON.stringify({ type: "input_audio_buffer.committed", item_id: "item-c" }),
    });
    socket.emit("message", {
      data: JSON.stringify({
        type: "conversation.item.input_audio_transcription.completed",
        item_id: "item-a",
        transcript: "Stale item A words",
      }),
    });
    socket.emit("message", {
      data: JSON.stringify({
        type: "response.function_call_arguments.done",
        name: "delegate_to_octant_agent",
        call_id: "fn-late-c",
        arguments: JSON.stringify({ instruction: "Stale item A words" }),
      }),
    });
    const turnC = events.find(
      (e) => e.kind === "delegated-request" && e.request.utteranceId === "fn-late-c",
    );
    expect(turnC?.kind).toBe("delegated-request");
    if (turnC?.kind === "delegated-request") {
      expect(turnC.request.spokenText).toBe("");
      expect(turnC.request.requiresReview).toBe(true);
    }
    started.session.end();
  });

  it("rejects Gemini pre-setup buffer overflow explicitly, preserves commitTurn ordering, and preserves spaces across incremental chunks", async () => {
    const socket = new FakeLiveSocket();
    const started = await startLiveVoiceSession({
      callId: "call-gem-overflow",
      backend: "gemini-live",
      instance: makeInstance("https://generativelanguage.googleapis.com/v1beta", "Google AI"),
      modelId: ProviderModelId.make("gemini-2.5-flash-native-audio"),
      target: {
        mode: "folder" as never,
        threadId: "work-gem",
        title: "Gemini overflow",
        agentLabel: "Codex",
        hostLabel: "This Mac",
      },
      billingConsentAccepted: true,
      holdToTalk: true,
      credentialResolver: { has: async () => true, resolve: async () => "goog-secret" },
      createWebSocket: () => {
        queueMicrotask(() => socket.emit("open"));
        return socket;
      },
    });
    expect(started.status).toBe("ready");
    if (started.status !== "ready") return;

    const events: Array<LiveVoiceSessionEvent> = [];
    started.session.subscribe((ev) => events.push(ev));

    // Setup disables automaticActivityDetection when holdToTalk is true.
    expect(socket.sent[0]).toContain("automaticActivityDetection");

    // Frame 1 queues activityStart + audio (2 entries); fill up to 64 buffered frames cleanly,
    // and verify the next frame is rejected explicitly (never silently dropped).
    let acceptedCount = 0;
    let rejectedCount = 0;
    for (let i = 0; i < 65; i += 1) {
      const res = started.session.sendAudioPcm(new Uint8Array(320));
      if (res.accepted) acceptedCount += 1;
      else rejectedCount += 1;
    }
    expect(acceptedCount).toBe(63);
    expect(rejectedCount).toBe(2);

    // commitTurn before setupComplete MUST still be delivered after setupComplete flushes frames.
    started.session.commitTurn();
    socket.emit("message", { data: JSON.stringify({ setupComplete: {} }) });
    expect(socket.sent.at(-1)).toContain("activityEnd");

    // Empty commitTurn (with no new audio buffered) MUST NOT send audioStreamEnd or activityEnd.
    const sentBeforeEmptyCommit = socket.sent.length;
    started.session.commitTurn();
    expect(socket.sent.length).toBe(sentBeforeEmptyCommit);

    // Mid-session setHoldToTalk(false) on Gemini leaves manual activity framing intact
    // (does not break activityStart/activityEnd protocol consistency).
    started.session.setHoldToTalk(false);
    expect(started.session.sendAudioPcm(new Uint8Array(320))).toEqual({ accepted: true });
    expect(socket.sent.at(-2)).toContain("activityStart");
    started.session.commitTurn();
    expect(socket.sent.at(-1)).toContain("activityEnd");

    // Incremental chunks "Run " + "tests" preserve the space -> "Run tests", matching tool call cleanly.
    socket.emit("message", {
      data: new TextEncoder().encode(
        JSON.stringify({ serverContent: { inputTranscription: { text: "Run " } } }),
      ),
    });
    socket.emit("message", {
      data: new TextEncoder().encode(
        JSON.stringify({ serverContent: { inputTranscription: { text: "tests" } } }),
      ),
    });
    socket.emit("message", {
      data: new TextEncoder().encode(
        JSON.stringify({
          toolCall: {
            functionCalls: [
              {
                id: "gem-space-1",
                name: "delegate_to_octant_agent",
                args: { instruction: "Run tests", scope_changed: false },
              },
            ],
          },
        }),
      ),
    });
    const delegated = events.find(
      (e) => e.kind === "delegated-request" && e.request.utteranceId === "gem-space-1",
    );
    expect(delegated?.kind).toBe("delegated-request");
    if (delegated?.kind === "delegated-request") {
      expect(delegated.request.spokenText).toBe("Run tests");
      expect(delegated.request.requiresReview).toBe(false);
    }
    started.session.end();
  });
});
