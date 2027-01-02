import {
  SPEECH_STREAM_MAX_FRAME_BYTES,
  VOICE_CALL_MAX_LIVE_SESSION_MS,
  type OpenAiCompatibleProviderInstance,
  type ProviderFailure,
  type ProviderModelId,
  type VoiceCallDelegatedRequest,
  type VoiceCallTarget,
} from "@octant/contracts";
import {
  buildDelegatedCallRequest,
  CallUtteranceDeduplicator,
  liveVoiceBackendEligibilityOf,
  sanitizeContextForLiveVoiceModel,
} from "@octant/domain";
import type { ProviderCredentialResolver } from "../providers/credentialBrokerClient";
import {
  resamplePcm16kTo24k,
  type SpeechWebSocket,
  type SpeechWebSocketFactory,
} from "./speechStreamAdapter";

export type LiveVoiceBackend = "gpt-live" | "gemini-live";

export type LiveVoiceSessionEvent =
  | {
      readonly kind: "caption";
      readonly speaker: "person" | "agent";
      readonly text: string;
      readonly final: boolean;
    }
  | { readonly kind: "audio-out"; readonly pcmBase64: string; readonly sampleRate: number }
  | { readonly kind: "delegated-request"; readonly request: VoiceCallDelegatedRequest }
  | { readonly kind: "barge-in-acknowledged" }
  | {
      readonly kind: "ended";
      readonly reason: string;
      readonly connectedSeconds: number;
      readonly mediaUsageKnown: boolean;
    }
  | { readonly kind: "failed"; readonly failure: ProviderFailure };

export interface LiveVoiceSession {
  readonly callId: string;
  readonly backend: LiveVoiceBackend;
  readonly modelId: ProviderModelId;
  readonly expiresAtMs: number;
  readonly billingDisclosure: string;
  readonly subscribe: (listener: (event: LiveVoiceSessionEvent) => void) => () => void;
  readonly sendAudioPcm: (pcm: Uint8Array) => {
    readonly accepted: boolean;
    readonly reason?: string;
  };
  readonly setHoldToTalk: (enabled: boolean) => void;
  readonly commitTurn: () => void;
  readonly bargeIn: () => void;
  readonly reportAgentProgress: (callUtteranceId: string, summary: string) => void;
  readonly end: (reason?: string) => void;
}

export type LiveVoiceStartResult =
  | { readonly status: "ready"; readonly session: LiveVoiceSession }
  | { readonly status: "failed"; readonly providerFailure: ProviderFailure };

export interface LiveVoiceSessionOptions {
  readonly callId: string;
  readonly backend: LiveVoiceBackend;
  readonly instance: OpenAiCompatibleProviderInstance;
  readonly modelId: ProviderModelId;
  readonly target: VoiceCallTarget;
  readonly billingConsentAccepted: boolean;
  readonly holdToTalk?: boolean | undefined;
  readonly recentCommittedSummaries?: ReadonlyArray<string> | undefined;
  readonly language?: string | undefined;
  readonly maxDurationMs?: number | undefined;
  readonly credentialResolver?: ProviderCredentialResolver | undefined;
  readonly createWebSocket?: SpeechWebSocketFactory | undefined;
  readonly now?: (() => number) | undefined;
}

const WS_OPEN = 1;
const MAX_BUFFERED_AUDIO_FRAMES = 64;

/**
 * Provider-neutral host adapter for optional low-latency GPT-Live and Gemini
 * Live voice calls. Credentials stay strictly on the host, context is stripped
 * of raw files and secrets, only Octant's single delegation function is
 * exposed (never direct provider tool execution), utterance IDs are
 * deduplicated, and teardown closes media immediately without cancelling
 * accepted agent work.
 */
export async function startLiveVoiceSession(
  options: LiveVoiceSessionOptions,
): Promise<LiveVoiceStartResult> {
  if (!options.billingConsentAccepted) {
    return {
      status: "failed",
      providerFailure: {
        category: "unauthorized",
        message:
          "Explicit billing acknowledgement is required before opening a live voice session.",
      },
    };
  }

  const eligibility = liveVoiceBackendEligibilityOf({
    backend: options.backend,
    instances: [options.instance],
    providerInstanceId: String(options.instance.id),
    modelId: String(options.modelId),
  });
  if (!eligibility.eligible) {
    return {
      status: "failed",
      providerFailure: { category: "unsupported", message: eligibility.reason },
    };
  }

  const wsUrl = liveSocketUrlFor(
    options.backend,
    options.instance.configuration.baseUrl,
    String(options.modelId),
  );
  if (wsUrl === undefined) {
    return {
      status: "failed",
      providerFailure: {
        category: "unsupported",
        message: `${options.backend} requires the official HTTPS provider origin.`,
      },
    };
  }

  if (options.credentialResolver === undefined) {
    return {
      status: "failed",
      providerFailure: {
        category: "unauthenticated",
        message: `Missing credential broker for ${options.instance.displayName}.`,
      },
    };
  }

  let secret: string;
  try {
    secret = (await options.credentialResolver.resolve(String(options.instance.id))).trim();
    if (secret.length === 0) throw new Error("empty");
  } catch {
    return {
      status: "failed",
      providerFailure: {
        category: "unauthenticated",
        message: `Credential for ${options.instance.displayName} is unavailable.`,
      },
    };
  }

  const now = options.now ?? Date.now;
  const startedAtMs = now();
  const boundedDurationMs = Math.min(
    VOICE_CALL_MAX_LIVE_SESSION_MS,
    Math.max(10_000, options.maxDurationMs ?? VOICE_CALL_MAX_LIVE_SESSION_MS),
  );
  const expiresAtMs = startedAtMs + boundedDurationMs;
  const sanitizedContext = sanitizeContextForLiveVoiceModel({
    target: options.target,
    recentCommittedSummaries: options.recentCommittedSummaries ?? [],
  });

  const headers = liveSocketHeadersFor(options.backend, secret);
  const createWebSocket = options.createWebSocket ?? defaultLiveWebSocketFactory;

  let socket: SpeechWebSocket;
  try {
    socket = createWebSocket(wsUrl, headers);
  } catch {
    return {
      status: "failed",
      providerFailure: {
        category: "unavailable",
        message: `Could not open ${options.backend} live voice connection.`,
      },
    };
  }

  const opened = await new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), 10_000);
    socket.addEventListener("open", () => finish(true));
    socket.addEventListener("error", () => finish(false));
    socket.addEventListener("close", () => finish(false));
  });

  if (!opened) {
    try {
      socket.close(1000, "connect-failed");
    } catch {
      // Ignore.
    }
    return {
      status: "failed",
      providerFailure: {
        category: "unavailable",
        message: `Could not connect to ${options.instance.displayName} live voice.`,
      },
    };
  }

  const listeners = new Set<(event: LiveVoiceSessionEvent) => void>();
  const dedupe = new CallUtteranceDeduplicator();
  let closed = false;
  let audioGeneration = 0;
  let framesSentInBurst = 0;
  let lastSpokenCaption = "";
  let mediaUsageKnown = false;
  let holdToTalkMode = options.holdToTalk === true;
  const geminiManualActivity = options.backend === "gemini-live" && options.holdToTalk === true;
  let activeResponseInFlight = false;
  let pendingResponseCreate = false;
  let hasBufferedAudioForCommit = false;
  let awaitingCommitBeforeResponse = false;
  let currentOpenAiUserItemId: string | undefined;
  const staleOpenAiUserItemIds = new Set<string>();
  let geminiSetupReady = options.backend !== "gemini-live";
  let geminiActivityOpen = false;
  const pendingBeforeSetup: Array<string> = [];
  const pendingGeminiControlFrames: Array<string> = [];
  let pendingGeminiCommit: "activityEnd" | "audioStreamEnd" | undefined;

  const emit = (event: LiveVoiceSessionEvent) => {
    for (const listener of listeners) listener(event);
  };

  const closeSession = (reason: string, failure?: ProviderFailure) => {
    if (closed) return;
    closed = true;
    clearTimeout(expiryTimer);
    try {
      socket.close(1000, "call-ended");
    } catch {
      // Ignore.
    }
    if (failure !== undefined) {
      emit({ kind: "failed", failure });
    }
    emit({
      kind: "ended",
      reason,
      connectedSeconds: Math.max(0, Math.round((now() - startedAtMs) / 1_000)),
      mediaUsageKnown,
    });
  };

  const expiryTimer = setTimeout(() => {
    closeSession("Live voice session reached its time limit.", {
      category: "rate-limited",
      message: "Live voice session reached its time limit and closed cleanly.",
    });
  }, boundedDurationMs);

  // Send initial session configuration exposing ONLY Octant's delegation tool.
  socket.send(
    JSON.stringify(
      initialLiveSetupPayload(
        options.backend,
        String(options.modelId),
        sanitizedContext,
        options.language,
        holdToTalkMode,
      ),
    ),
  );

  const flushGeminiPending = () => {
    geminiSetupReady = true;
    for (const frame of pendingBeforeSetup.splice(0)) {
      try {
        if (!closed && socket.readyState === WS_OPEN) socket.send(frame);
      } catch {
        // Handled by error/close listeners.
      }
    }
    for (const control of pendingGeminiControlFrames.splice(0)) {
      try {
        if (!closed && socket.readyState === WS_OPEN) socket.send(control);
      } catch {
        // Handled by error/close listeners.
      }
    }
    if (pendingGeminiCommit !== undefined) {
      const commitKind = pendingGeminiCommit;
      pendingGeminiCommit = undefined;
      try {
        if (!closed && socket.readyState === WS_OPEN) {
          socket.send(
            JSON.stringify(
              commitKind === "activityEnd"
                ? { realtimeInput: { activityEnd: {} } }
                : { realtimeInput: { audioStreamEnd: true } },
            ),
          );
        }
      } catch {
        // Handled by error/close listeners.
      }
    }
  };

  const sendGeminiControl = (payload: Record<string, unknown>) => {
    const encoded = JSON.stringify(payload);
    if (!geminiSetupReady) {
      pendingGeminiControlFrames.push(encoded);
      return;
    }
    socket.send(encoded);
  };

  const retireOpenAiUserItem = () => {
    if (currentOpenAiUserItemId !== undefined) {
      staleOpenAiUserItemIds.add(currentOpenAiUserItemId);
      currentOpenAiUserItemId = undefined;
    }
    lastSpokenCaption = "";
  };

  const handleRawMessage = (rawText: string) => {
    if (closed || rawText.length === 0) return;
    let payload: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(rawText);
      if (typeof parsed !== "object" || parsed === null) return;
      payload = parsed as Record<string, unknown>;
    } catch {
      return;
    }

    if (options.backend === "gemini-live" && payload.setupComplete !== undefined) {
      flushGeminiPending();
      return;
    }

    if (options.backend === "gpt-live") {
      const msgType = typeof payload.type === "string" ? payload.type : "";
      if (msgType === "response.created") {
        activeResponseInFlight = true;
      } else if (msgType === "response.done" || msgType === "response.cancelled") {
        activeResponseInFlight = false;
        // Retire the completed turn's user item & caption so neither can satisfy a later turn.
        retireOpenAiUserItem();
        if (pendingResponseCreate && !closed && socket.readyState === WS_OPEN) {
          pendingResponseCreate = false;
          try {
            socket.send(JSON.stringify({ type: "response.create" }));
          } catch {
            // Ignore on closing socket.
          }
        }
      } else if (msgType === "input_audio_buffer.speech_started") {
        retireOpenAiUserItem();
      } else if (msgType === "input_audio_buffer.committed") {
        hasBufferedAudioForCommit = false;
        const committedId = typeof payload.item_id === "string" ? payload.item_id : undefined;
        if (committedId !== undefined) {
          if (currentOpenAiUserItemId !== undefined && currentOpenAiUserItemId !== committedId) {
            staleOpenAiUserItemIds.add(currentOpenAiUserItemId);
            // Clear the previous item's spoken caption too so Hold-to-Talk turns
            // (where server VAD speech_started is off) cannot carry turn A's words to turn B.
            lastSpokenCaption = "";
          }
          currentOpenAiUserItemId = committedId;
        }
        if (awaitingCommitBeforeResponse) {
          awaitingCommitBeforeResponse = false;
          if (activeResponseInFlight) {
            pendingResponseCreate = true;
          } else if (!closed && socket.readyState === WS_OPEN) {
            try {
              socket.send(JSON.stringify({ type: "response.create" }));
            } catch {
              // Ignore on closing socket.
            }
          }
        }
      }
    }

    const handled = parseLiveProviderEvent({
      backend: options.backend,
      callId: options.callId,
      payload,
      audioGeneration,
      lastSpokenCaption,
      currentOpenAiUserItemId,
      staleOpenAiUserItemIds,
      dedupe,
    });

    if (handled.usageReported) mediaUsageKnown = true;
    if (handled.acceptedOpenAiItemId !== undefined && currentOpenAiUserItemId === undefined) {
      currentOpenAiUserItemId = handled.acceptedOpenAiItemId;
    }
    if (handled.spokenCaption !== undefined) {
      lastSpokenCaption = handled.spokenCaption;
    }
    if (handled.consumedSpokenCaption || handled.clearSpokenCaption) {
      if (options.backend === "gpt-live") {
        retireOpenAiUserItem();
      } else {
        lastSpokenCaption = "";
      }
    }
    if (handled.clearPendingCommitResponse) {
      awaitingCommitBeforeResponse = false;
    }
    if (handled.deferResponseCreate) {
      pendingResponseCreate = true;
    }

    for (const event of handled.events) {
      if (event.kind === "failed") {
        closeSession(event.failure.message, event.failure);
        return;
      }
      emit(event);
    }
  };

  socket.addEventListener("message", ({ data }) => {
    if (closed) return;
    if (typeof data === "string") {
      handleRawMessage(data);
      return;
    }
    if (data instanceof Uint8Array) {
      handleRawMessage(new TextDecoder().decode(data));
      return;
    }
    if (data instanceof ArrayBuffer) {
      handleRawMessage(new TextDecoder().decode(new Uint8Array(data)));
      return;
    }
    if (ArrayBuffer.isView(data)) {
      handleRawMessage(
        new TextDecoder().decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength)),
      );
      return;
    }
    if (typeof Blob !== "undefined" && data instanceof Blob) {
      void data
        .text()
        .then((text) => handleRawMessage(text))
        .catch(() => undefined);
    }
  });

  socket.addEventListener("error", () => {
    closeSession("Live voice connection encountered a transport error.", {
      category: "unavailable",
      message: "Live voice connection encountered a transport error.",
    });
  });

  socket.addEventListener("close", () => {
    if (!closed) {
      closeSession("Live voice connection closed.");
    }
  });

  const session: LiveVoiceSession = {
    callId: options.callId,
    backend: options.backend,
    modelId: options.modelId,
    expiresAtMs,
    billingDisclosure: eligibility.billingDisclosure,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sendAudioPcm(pcm) {
      if (closed || socket.readyState !== WS_OPEN) {
        return { accepted: false, reason: "Live voice session is closed." };
      }
      if (
        pcm.byteLength === 0 ||
        pcm.byteLength % 2 !== 0 ||
        pcm.byteLength > SPEECH_STREAM_MAX_FRAME_BYTES
      ) {
        return { accepted: false, reason: "Malformed PCM audio frame." };
      }
      const buffered = typeof socket.bufferedAmount === "number" ? socket.bufferedAmount : 0;
      if (buffered + pcm.byteLength > SPEECH_STREAM_MAX_FRAME_BYTES * 8) {
        return { accepted: false, reason: "Live audio upload buffer is full." };
      }
      if (framesSentInBurst >= MAX_BUFFERED_AUDIO_FRAMES) {
        framesSentInBurst = 0;
      }
      framesSentInBurst += 1;
      try {
        if (options.backend === "gpt-live") {
          const pcm24k = resamplePcm16kTo24k(pcm);
          socket.send(
            JSON.stringify({
              type: "input_audio_buffer.append",
              audio: Buffer.from(pcm24k).toString("base64"),
            }),
          );
          hasBufferedAudioForCommit = true;
        } else {
          const audioBase64 = Buffer.from(pcm).toString("base64");
          const encodedAudio = JSON.stringify({
            realtimeInput: {
              audio: { mimeType: "audio/pcm;rate=16000", data: audioBase64 },
            },
          });
          if (!geminiSetupReady) {
            // Reject overflow explicitly instead of silently dropping audio or commits.
            if (pendingBeforeSetup.length >= MAX_BUFFERED_AUDIO_FRAMES) {
              return {
                accepted: false,
                reason: "Audio buffer filled before Gemini Live setup completed.",
              };
            }
            if (geminiManualActivity && !geminiActivityOpen) {
              geminiActivityOpen = true;
              pendingBeforeSetup.push(JSON.stringify({ realtimeInput: { activityStart: {} } }));
            }
            pendingBeforeSetup.push(encodedAudio);
          } else {
            if (geminiManualActivity && !geminiActivityOpen) {
              geminiActivityOpen = true;
              socket.send(JSON.stringify({ realtimeInput: { activityStart: {} } }));
            }
            socket.send(encodedAudio);
          }
          hasBufferedAudioForCommit = true;
        }
        return { accepted: true };
      } catch {
        return { accepted: false, reason: "Failed to transmit audio frame." };
      }
    },
    setHoldToTalk(enabled) {
      if (options.backend === "gemini-live") {
        // Gemini Live locks automaticActivityDetection in its initial setup message;
        // do not mutate local activityStart/activityEnd framing mid-session.
        return;
      }
      holdToTalkMode = enabled;
      if (closed || socket.readyState !== WS_OPEN) return;
      try {
        socket.send(
          JSON.stringify({
            type: "session.update",
            session: {
              type: "realtime",
              audio: {
                input: {
                  turn_detection: enabled ? null : { type: "server_vad" },
                },
              },
            },
          }),
        );
      } catch {
        // Best-effort mode update.
      }
    },
    commitTurn() {
      if (closed || socket.readyState !== WS_OPEN) return;
      try {
        if (options.backend === "gpt-live") {
          // Never send an empty commit or ask for a duplicate response if no fresh audio was buffered.
          if (!hasBufferedAudioForCommit) return;
          hasBufferedAudioForCommit = false;
          awaitingCommitBeforeResponse = true;
          socket.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
        } else {
          // Never send an empty audioStreamEnd / activityEnd when no fresh audio was buffered.
          if (!hasBufferedAudioForCommit) return;
          const commitKind =
            geminiManualActivity && geminiActivityOpen ? "activityEnd" : "audioStreamEnd";
          geminiActivityOpen = false;
          hasBufferedAudioForCommit = false;
          if (!geminiSetupReady) {
            // Preserve the commit in its own dedicated slot so audio backpressure never drops it.
            pendingGeminiCommit = commitKind;
          } else {
            socket.send(
              JSON.stringify(
                commitKind === "activityEnd"
                  ? { realtimeInput: { activityEnd: {} } }
                  : { realtimeInput: { audioStreamEnd: true } },
              ),
            );
          }
        }
      } catch {
        // Best-effort turn commit.
      }
    },
    bargeIn() {
      if (closed) return;
      audioGeneration += 1;
      pendingResponseCreate = false;
      awaitingCommitBeforeResponse = false;
      try {
        if (options.backend === "gpt-live") {
          // Only send response.cancel when a response is actually in flight so OpenAI
          // does not emit a harmless response_cancel_not_active error.
          if (activeResponseInFlight) {
            socket.send(JSON.stringify({ type: "response.cancel" }));
          }
        } else {
          sendGeminiControl({ clientContent: { turnComplete: false } });
        }
      } catch {
        // Best-effort cancel.
      }
      emit({ kind: "barge-in-acknowledged" });
    },
    reportAgentProgress(callUtteranceId, summary) {
      if (closed || socket.readyState !== WS_OPEN) return;
      const safe = sanitizeContextForLiveVoiceModel({
        target: options.target,
        recentCommittedSummaries: [summary],
      });
      try {
        if (options.backend === "gpt-live") {
          socket.send(
            JSON.stringify({
              type: "conversation.item.create",
              item: {
                type: "function_call_output",
                call_id: callUtteranceId,
                output: JSON.stringify({ status: "committed", summary: safe }),
              },
            }),
          );
          if (activeResponseInFlight) {
            pendingResponseCreate = true;
          } else {
            socket.send(JSON.stringify({ type: "response.create" }));
          }
        } else {
          sendGeminiControl({
            toolResponse: {
              functionResponses: [
                {
                  id: callUtteranceId,
                  name: "delegate_to_octant_agent",
                  response: { status: "committed", summary: safe },
                },
              ],
            },
          });
        }
      } catch {
        // Ignore progress send failures on closing sockets.
      }
    },
    end(reason) {
      closeSession(reason ?? "Call ended by user.");
    },
  };

  return { status: "ready", session };
}

function liveSocketUrlFor(
  backend: LiveVoiceBackend,
  baseUrl: string,
  modelId: string,
): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:") return undefined;
  if (parsed.username !== "" || parsed.password !== "") return undefined;
  if (parsed.port !== "" && parsed.port !== "443") return undefined;
  const host = parsed.hostname.toLowerCase();
  if (backend === "gpt-live") {
    if (host !== "api.openai.com") return undefined;
    return `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(modelId)}`;
  }
  if (host !== "generativelanguage.googleapis.com") return undefined;
  return "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
}

function liveSocketHeadersFor(backend: LiveVoiceBackend, secret: string): Record<string, string> {
  if (backend === "gpt-live") {
    return { Authorization: `Bearer ${secret}` };
  }
  return { "x-goog-api-key": secret };
}

function initialLiveSetupPayload(
  backend: LiveVoiceBackend,
  modelId: string,
  sanitizedContext: string,
  language: string | undefined,
  holdToTalk: boolean,
): Record<string, unknown> {
  const instructions = [
    "You are the voice interface for Octant. Handle natural listening, turn-taking, and concise spoken progress.",
    "Never execute code, edit files, or claim an action succeeded unless Octant reports it in tool output.",
    "Never approve on-screen cards by voice.",
    "Delegate every user instruction for the active thread through delegate_to_octant_agent.",
    language === undefined ? "" : `Preferred spoken language: ${language}.`,
    sanitizedContext,
  ]
    .filter((line) => line.length > 0)
    .join("\n");

  if (backend === "gpt-live") {
    return {
      type: "session.update",
      session: {
        type: "realtime",
        instructions,
        audio: {
          input: {
            format: { type: "audio/pcm", rate: 24_000 },
            transcription: {
              model: "gpt-transcribe",
              ...(language === undefined ? {} : { languages: [language] }),
            },
            turn_detection: holdToTalk ? null : { type: "server_vad" },
          },
          output: {
            format: { type: "audio/pcm", rate: 24_000 },
          },
        },
        tool_choice: "auto",
        tools: [
          {
            type: "function",
            name: "delegate_to_octant_agent",
            description:
              "Hand the person's accepted instruction to Octant's selected agent for this thread.",
            parameters: {
              type: "object",
              properties: {
                instruction: { type: "string" },
                scope_changed: { type: "boolean" },
              },
              required: ["instruction"],
            },
          },
        ],
      },
    };
  }

  return {
    setup: {
      model: `models/${modelId}`,
      systemInstruction: { parts: [{ text: instructions }] },
      generationConfig: { responseModalities: ["AUDIO"] },
      ...(holdToTalk
        ? { realtimeInputConfig: { automaticActivityDetection: { disabled: true } } }
        : {}),
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      tools: [
        {
          functionDeclarations: [
            {
              name: "delegate_to_octant_agent",
              description:
                "Hand the person's accepted instruction to Octant's selected agent for this thread.",
              parameters: {
                type: "OBJECT",
                properties: {
                  instruction: { type: "STRING" },
                  scope_changed: { type: "BOOLEAN" },
                },
                required: ["instruction"],
              },
            },
          ],
        },
      ],
    },
  };
}

function parseLiveProviderEvent(input: {
  readonly backend: LiveVoiceBackend;
  readonly callId: string;
  readonly payload: Record<string, unknown>;
  readonly audioGeneration: number;
  readonly lastSpokenCaption: string;
  readonly currentOpenAiUserItemId: string | undefined;
  readonly staleOpenAiUserItemIds: ReadonlySet<string>;
  readonly dedupe: CallUtteranceDeduplicator;
}): {
  readonly events: ReadonlyArray<LiveVoiceSessionEvent>;
  readonly usageReported: boolean;
  readonly spokenCaption?: string | undefined;
  readonly acceptedOpenAiItemId?: string | undefined;
  readonly consumedSpokenCaption?: boolean | undefined;
  readonly clearSpokenCaption?: boolean | undefined;
  readonly clearPendingCommitResponse?: boolean | undefined;
  readonly deferResponseCreate?: boolean | undefined;
} {
  const events: Array<LiveVoiceSessionEvent> = [];
  let usageReported = false;
  let spokenCaption: string | undefined;
  let acceptedOpenAiItemId: string | undefined;
  let consumedSpokenCaption = false;
  let clearSpokenCaption = false;
  let clearPendingCommitResponse = false;
  let deferResponseCreate = false;

  if (input.payload.error !== undefined || input.payload.type === "error") {
    const err = input.payload.error as
      | { readonly code?: unknown; readonly message?: unknown }
      | undefined;
    const code = typeof err?.code === "string" ? err.code.toLowerCase() : "";
    const rawMsg = typeof err?.message === "string" ? err.message.toLowerCase() : "";
    // Harmless OpenAI Realtime race errors must NOT tear down an otherwise healthy call.
    if (
      code === "response_cancel_not_active" ||
      code === "input_audio_buffer_commit_empty" ||
      rawMsg.includes("no active response") ||
      rawMsg.includes("buffer too small")
    ) {
      if (code === "input_audio_buffer_commit_empty" || rawMsg.includes("buffer too small")) {
        clearPendingCommitResponse = true;
      }
      return { events, usageReported, clearPendingCommitResponse };
    }
    if (
      code === "conversation_already_has_active_response" ||
      rawMsg.includes("already has an active response")
    ) {
      deferResponseCreate = true;
      return { events, usageReported, deferResponseCreate };
    }
    const category: ProviderFailure["category"] =
      code.includes("rate") || code.includes("quota")
        ? "rate-limited"
        : code.includes("auth") || code.includes("key")
          ? "unauthenticated"
          : "provider-failed";
    events.push({
      kind: "failed",
      failure: {
        category,
        message: `Live voice provider (${input.backend}) refused or failed the session.`,
      },
    });
    return { events, usageReported };
  }

  if (input.backend === "gpt-live") {
    const type = typeof input.payload.type === "string" ? input.payload.type : "";
    if (type === "response.done") {
      const resp = input.payload.response as { readonly usage?: unknown } | undefined;
      if (resp?.usage !== undefined) usageReported = true;
    } else if (type === "conversation.item.input_audio_transcription.completed") {
      const text =
        typeof input.payload.transcript === "string" ? input.payload.transcript.trim() : "";
      const itemId = typeof input.payload.item_id === "string" ? input.payload.item_id : undefined;
      const itemMatchesCurrentTurn =
        itemId !== undefined
          ? !input.staleOpenAiUserItemIds.has(itemId) &&
            (input.currentOpenAiUserItemId === undefined ||
              itemId === input.currentOpenAiUserItemId)
          : input.currentOpenAiUserItemId === undefined && input.staleOpenAiUserItemIds.size === 0;
      if (text.length > 0 && itemMatchesCurrentTurn) {
        spokenCaption = text;
        if (itemId !== undefined) acceptedOpenAiItemId = itemId;
        events.push({ kind: "caption", speaker: "person", text, final: true });
      }
    } else if (
      type === "response.output_audio_transcript.delta" ||
      type === "response.audio_transcript.delta"
    ) {
      const delta = typeof input.payload.delta === "string" ? input.payload.delta : "";
      if (delta.length > 0)
        events.push({ kind: "caption", speaker: "agent", text: delta, final: false });
    } else if (
      type === "response.output_audio_transcript.done" ||
      type === "response.audio_transcript.done"
    ) {
      const text =
        typeof input.payload.transcript === "string" ? input.payload.transcript.trim() : "";
      if (text.length > 0) events.push({ kind: "caption", speaker: "agent", text, final: true });
    } else if (type === "response.output_audio.delta" || type === "response.audio.delta") {
      const pcmBase64 = typeof input.payload.delta === "string" ? input.payload.delta : "";
      if (pcmBase64.length > 0) {
        events.push({ kind: "audio-out", pcmBase64, sampleRate: 24_000 });
      }
    } else if (type === "response.function_call_arguments.done") {
      const name = typeof input.payload.name === "string" ? input.payload.name : "";
      const callId = typeof input.payload.call_id === "string" ? input.payload.call_id : "";
      const rawArgs = typeof input.payload.arguments === "string" ? input.payload.arguments : "{}";
      if (
        name === "delegate_to_octant_agent" &&
        callId.length > 0 &&
        input.dedupe.claim(callId, callId)
      ) {
        try {
          const parsedArgs = JSON.parse(rawArgs) as {
            readonly instruction?: unknown;
            readonly scope_changed?: unknown;
          };
          const instruction =
            typeof parsedArgs.instruction === "string" ? parsedArgs.instruction.trim() : "";
          if (instruction.length > 0) {
            // Never manufacture spokenText from the model's generated instruction when
            // no correlated user transcript arrived; empty spokenText forces review.
            consumedSpokenCaption = true;
            events.push({
              kind: "delegated-request",
              request: buildDelegatedCallRequest({
                callId: input.callId,
                utteranceId: callId,
                spokenText: input.lastSpokenCaption.trim(),
                reformulatedText: instruction,
                scopeChanged: parsedArgs.scope_changed === true,
              }),
            });
          }
        } catch {
          // Ignore malformed model arguments.
        }
      }
    }
    return {
      events,
      usageReported,
      spokenCaption,
      acceptedOpenAiItemId,
      consumedSpokenCaption,
    };
  }

  // Gemini Live events
  if (input.payload.usageMetadata !== undefined) usageReported = true;
  const serverContent = input.payload.serverContent as
    | {
        readonly inputTranscription?: { readonly text?: unknown; readonly finished?: unknown };
        readonly outputTranscription?: { readonly text?: unknown; readonly finished?: unknown };
        readonly turnComplete?: unknown;
        readonly generationComplete?: unknown;
        readonly modelTurn?: {
          readonly parts?: ReadonlyArray<{
            readonly inlineData?: { readonly mimeType?: unknown; readonly data?: unknown };
          }>;
        };
      }
    | undefined;

  if (
    serverContent?.inputTranscription !== undefined &&
    typeof serverContent.inputTranscription.text === "string"
  ) {
    const piece = serverContent.inputTranscription.text;
    const prev = input.lastSpokenCaption;
    // Preserve raw whitespace between incremental chunks (e.g. "Run " + "tests")
    // and trim only when surfacing captions or delegating requests.
    const accumulated =
      prev.length === 0 ? piece : piece.startsWith(prev) ? piece : `${prev}${piece}`;
    if (accumulated.trim().length > 0) {
      spokenCaption = accumulated;
      const final =
        serverContent.inputTranscription.finished === true || serverContent.turnComplete === true;
      events.push({ kind: "caption", speaker: "person", text: accumulated.trim(), final });
    }
  }
  if (serverContent?.turnComplete === true || serverContent?.generationComplete === true) {
    clearSpokenCaption = true;
  }
  if (
    serverContent?.outputTranscription !== undefined &&
    typeof serverContent.outputTranscription.text === "string"
  ) {
    const text = serverContent.outputTranscription.text.trim();
    if (text.length > 0) {
      events.push({
        kind: "caption",
        speaker: "agent",
        text,
        final: serverContent.outputTranscription.finished === true,
      });
    }
  }
  for (const part of serverContent?.modelTurn?.parts ?? []) {
    const inline = part.inlineData;
    if (
      inline !== undefined &&
      typeof inline.mimeType === "string" &&
      inline.mimeType.startsWith("audio/pcm") &&
      typeof inline.data === "string" &&
      inline.data.length > 0
    ) {
      events.push({ kind: "audio-out", pcmBase64: inline.data, sampleRate: 24_000 });
    }
  }

  const toolCall = input.payload.toolCall as
    | {
        readonly functionCalls?: ReadonlyArray<{
          readonly id?: unknown;
          readonly name?: unknown;
          readonly args?: { readonly instruction?: unknown; readonly scope_changed?: unknown };
        }>;
      }
    | undefined;
  for (const call of toolCall?.functionCalls ?? []) {
    const id = typeof call.id === "string" ? call.id : "";
    const name = typeof call.name === "string" ? call.name : "";
    const instruction =
      typeof call.args?.instruction === "string" ? call.args.instruction.trim() : "";
    if (
      name === "delegate_to_octant_agent" &&
      id.length > 0 &&
      instruction.length > 0 &&
      input.dedupe.claim(id, id)
    ) {
      consumedSpokenCaption = true;
      events.push({
        kind: "delegated-request",
        request: buildDelegatedCallRequest({
          callId: input.callId,
          utteranceId: id,
          spokenText: input.lastSpokenCaption.trim(),
          reformulatedText: instruction,
          scopeChanged: call.args?.scope_changed === true,
        }),
      });
    }
  }

  return {
    events,
    usageReported,
    spokenCaption,
    consumedSpokenCaption,
    clearSpokenCaption,
    deferResponseCreate,
  };
}

interface LiveWebSocketCtor {
  new (
    url: string,
    options?: { readonly headers?: Readonly<Record<string, string>> },
  ): SpeechWebSocket;
}

function defaultLiveWebSocketFactory(
  url: string,
  headers: Readonly<Record<string, string>>,
): SpeechWebSocket {
  const ctor: unknown = Reflect.get(globalThis, "WebSocket");
  if (typeof ctor !== "function") {
    throw new Error("WebSocket is not available in this runtime.");
  }
  const SocketClass = ctor as LiveWebSocketCtor;
  return new SocketClass(url, { headers });
}
