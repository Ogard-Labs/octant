import {
  type SettingsDeepLink,
  type SpeechFailureCategory,
  type LiveVoiceSessionStartRequest,
  type LiveVoiceSessionStartResponse,
  SpeechLocalEngineStatus,
  SpeechStatusResponse,
  type SpeechStreamEvent,
  type SpeechSynthesisFormat,
  SpeechTranscript,
  SpeechFailureResponse,
  decodeHostAnswer,
} from "@octant/contracts";
import type { startTranscriptionStreamImpl } from "./speechSessionClient";

type SpeechSessionStart = typeof startTranscriptionStreamImpl;

export interface SpeechClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface SpeechSynthesisAudio {
  readonly bytes: Blob;
  readonly mediaType: string;
}

export interface SpeechProviderVoiceEntry {
  readonly id: string;
  readonly name: string;
  readonly language: string;
  readonly accent: string;
  readonly requiresSampleConfirmation: boolean;
}

export type LiveVoiceClientEvent =
  | {
      readonly kind: "caption";
      readonly speaker: "person" | "agent";
      readonly text: string;
      readonly final: boolean;
    }
  | { readonly kind: "audio-out"; readonly pcmBase64: string; readonly sampleRate: number }
  | {
      readonly kind: "delegated-request";
      readonly request: {
        readonly callId: string;
        readonly utteranceId: string;
        readonly spokenText: string;
        readonly reformulatedText?: string | undefined;
        readonly scopeChanged: boolean;
        readonly requiresReview: boolean;
      };
    }
  | { readonly kind: "barge-in-acknowledged" }
  | {
      readonly kind: "ended";
      readonly reason: string;
      readonly connectedSeconds: number;
      readonly mediaUsageKnown: boolean;
    }
  | {
      readonly kind: "failed";
      readonly failure: { readonly category: string; readonly message: string };
    };

export interface CoordinatorVoiceBriefingSourceDto {
  readonly id: string;
  readonly mode: string;
  readonly threadId: string;
  readonly label: string;
  readonly projectName: string;
  readonly freshnessLabel: string;
  readonly needsCardAction: boolean;
  readonly evidenceKey: string;
}

export interface CoordinatorVoiceBriefingResult {
  readonly spokenText: string;
  readonly evidenceKeys: ReadonlyArray<string>;
  readonly sources: ReadonlyArray<CoordinatorVoiceBriefingSourceDto>;
}

export interface CoordinatorVoiceFollowUpResult {
  readonly status:
    | "dispatch"
    | "confirm-dispatch"
    | "duplicate-ignored"
    | "unknown-receipt"
    | "needs-on-screen-card"
    | "refused";
  readonly spokenReply: string;
  readonly receiptId?: string | undefined;
}

export interface LiveVoiceSessionHandle extends LiveVoiceSessionStartResponse {
  readonly sendAudio: (pcm: Uint8Array) => Promise<void>;
  readonly commitTurn?: () => Promise<void>;
  readonly setHoldToTalk?: (enabled: boolean) => Promise<void>;
  readonly interrupt: () => Promise<void>;
  readonly reportToolResult: (callUtteranceId: string, summary: string) => Promise<void>;
  readonly close: () => Promise<void>;
}

export interface SpeechTranscriptionStreamHandle {
  readonly sessionId: string;
  readonly route: "local" | "cloud";
  readonly captureRevision: number;
  readonly language?: string | undefined;
  readonly modelId?: string | undefined;
  readonly sendFrame: (pcm: Uint8Array) => Promise<void>;
  readonly finish: () => Promise<SpeechTranscript>;
  readonly cancel: () => Promise<void>;
}

export interface SpeechClient {
  status(): Promise<SpeechStatusResponse>;
  transcribe(input: {
    readonly audio: Blob;
    readonly language?: string;
    readonly signal?: AbortSignal;
  }): Promise<SpeechTranscript>;
  startTranscriptionStream?(input: {
    readonly captureRevision: number;
    readonly language?: string;
    readonly onEvent: (event: SpeechStreamEvent) => void;
    readonly signal?: AbortSignal;
  }): Promise<SpeechTranscriptionStreamHandle>;
  synthesize(input: {
    readonly text: string;
    readonly format?: SpeechSynthesisFormat;
    readonly signal?: AbortSignal;
  }): Promise<SpeechSynthesisAudio>;
  /** Opt-in, host-only expressive Realtime playback (`gpt-realtime-2.1-mini`). */
  synthesizeExpressive?(input: {
    readonly text: string;
    readonly signal?: AbortSignal;
  }): Promise<SpeechSynthesisAudio>;
  /** Whether the host's own engine can transcribe in `language` (absent: the Mac's own). */
  localEngine(language?: string): Promise<SpeechLocalEngineStatus>;
  /** Asks the host to fetch the engine's model; only a person's press calls this. */
  downloadLocalModel(language?: string): Promise<SpeechLocalEngineStatus>;
  /** Opens a host-brokered GPT-Live or Gemini Live session for an explicit call. */
  startLiveVoiceSession?(input: {
    readonly request: LiveVoiceSessionStartRequest;
    readonly onEvent?: (event: LiveVoiceClientEvent) => void;
    readonly signal?: AbortSignal;
  }): Promise<LiveVoiceSessionHandle>;
  /** Ends a previously opened live voice session on the host. */
  closeLiveVoiceSession?(sessionId: string): Promise<void>;
  /** Lists voices available on a connected speech provider without generating billable audio. */
  listProviderVoices?(
    providerInstanceId: string,
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<SpeechProviderVoiceEntry>>;
  /** Reads a live, authority-filtered coordinator voice briefing for a Code or Work coordinator thread. */
  coordinatorBriefing?(input: {
    readonly mode: "checkout" | "folder";
    readonly coordinatorThreadId: string;
    readonly announcedEvidenceKeys?: ReadonlyArray<string>;
    readonly signal?: AbortSignal;
  }): Promise<CoordinatorVoiceBriefingResult>;
  /** Routes a spoken coordinator follow-up through the server's idempotent coordinator dispatch boundary. */
  coordinatorFollowUp?(input: {
    readonly mode: "checkout" | "folder";
    readonly coordinatorThreadId: string;
    readonly utteranceId: string;
    readonly spokenTarget?: string;
    readonly spokenText: string;
    readonly confirmed?: boolean;
    readonly signal?: AbortSignal;
  }): Promise<CoordinatorVoiceFollowUpResult>;
}

/**
 * A speech request the host refused or could not complete. `settingsTarget`
 * is present exactly when Settings can fix it, so a surface can offer the
 * destination instead of a dead end.
 */
export class SpeechClientFailure extends Error {
  readonly status: number;
  readonly category: SpeechFailureCategory;
  readonly retryAfterMs: number | undefined;
  readonly settingsTarget: SettingsDeepLink | undefined;

  constructor(input: {
    readonly message: string;
    readonly status: number;
    readonly category: SpeechFailureCategory;
    readonly retryAfterMs?: number;
    readonly settingsTarget?: SettingsDeepLink;
  }) {
    super(input.message);
    this.name = "SpeechClientFailure";
    this.status = input.status;
    this.category = input.category;
    this.retryAfterMs = input.retryAfterMs;
    this.settingsTarget = input.settingsTarget;
  }
}

export function createSpeechClient(options: SpeechClientOptions): SpeechClient {
  const headers = { "x-octant-window-capability": options.windowCapability };
  return {
    async status() {
      const response = await sendSpeechRequest(options, "/api/speech/status", {
        method: "GET",
        headers,
      });
      return decodeSpeechOrFail(response, decodeHostAnswer(SpeechStatusResponse), undefined);
    },
    async transcribe(input) {
      const form = new FormData();
      form.set("audio", input.audio, "recording");
      if (input.language !== undefined) form.set("language", input.language);
      const response = await sendSpeechRequest(options, "/api/speech/transcriptions", {
        method: "POST",
        headers,
        body: form,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
      return decodeSpeechOrFail(response, decodeHostAnswer(SpeechTranscript), input.signal);
    },
    async startTranscriptionStream(input) {
      const mod = await import("./speechSessionClient");
      const start: SpeechSessionStart = mod.startTranscriptionStreamImpl;
      return start(options, headers, input);
    },
    async localEngine(language) {
      const response = await sendSpeechRequest(options, localEnginePath(language), {
        method: "GET",
        headers,
      });
      return decodeSpeechOrFail(response, decodeHostAnswer(SpeechLocalEngineStatus), undefined);
    },
    async downloadLocalModel(language) {
      const response = await sendSpeechRequest(options, localEnginePath(language), {
        method: "POST",
        headers,
      });
      return decodeSpeechOrFail(response, decodeHostAnswer(SpeechLocalEngineStatus), undefined);
    },
    async startLiveVoiceSession(input) {
      const mod = await import("./speechSessionClient");
      return mod.startLiveVoiceSessionImpl(options, headers, input);
    },
    async closeLiveVoiceSession(sessionId) {
      const mod = await import("./speechSessionClient");
      return mod.closeLiveVoiceSessionImpl(options, headers, sessionId);
    },
    async listProviderVoices(providerInstanceId, signal) {
      const mod = await import("./speechSessionClient");
      return mod.listProviderVoicesImpl(options, headers, providerInstanceId, signal);
    },
    async coordinatorBriefing(input) {
      const mod = await import("./speechSessionClient");
      return mod.coordinatorBriefingImpl(options, headers, input);
    },
    async coordinatorFollowUp(input) {
      const mod = await import("./speechSessionClient");
      return mod.coordinatorFollowUpImpl(options, headers, input);
    },
    async synthesize(input) {
      const response = await sendSpeechRequest(options, "/api/speech/synthesis", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          text: input.text,
          ...(input.format === undefined ? {} : { format: input.format }),
        }),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
      if (!response.ok) throw await speechFailureOf(response, input.signal);
      const mediaType = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
      if (!mediaType.startsWith("audio/")) {
        throw new SpeechClientFailure({
          message: "Speech synthesis returned something that is not audio.",
          status: response.status,
          category: "protocol",
        });
      }
      let bytes: Blob;
      try {
        bytes = await response.blob();
      } catch {
        throw (
          cancelled(input.signal) ??
          new SpeechClientFailure({
            message: "Voice returned an invalid response.",
            status: response.status,
            category: "protocol",
          })
        );
      }
      return { bytes, mediaType };
    },
    async synthesizeExpressive(input) {
      const response = await sendSpeechRequest(options, "/api/speech/expressive", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ text: input.text }),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
      if (!response.ok) throw await speechFailureOf(response, input.signal);
      const mediaType = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
      if (!mediaType.startsWith("audio/")) {
        throw new SpeechClientFailure({
          message: "Expressive playback returned something that is not audio.",
          status: response.status,
          category: "protocol",
        });
      }
      let bytes: Blob;
      try {
        bytes = await response.blob();
      } catch {
        throw (
          cancelled(input.signal) ??
          new SpeechClientFailure({
            message: "Voice returned an invalid response.",
            status: response.status,
            category: "protocol",
          })
        );
      }
      return { bytes, mediaType };
    },
  };
}

function localEnginePath(language: string | undefined): string {
  return language === undefined
    ? "/api/speech/local-engine"
    : `/api/speech/local-engine?${new URLSearchParams({ language }).toString()}`;
}

export async function sendSpeechRequest(
  options: SpeechClientOptions,
  path: string,
  init: RequestInit,
) {
  try {
    return await options.fetch(new URL(path, options.baseUrl).toString(), init);
  } catch {
    if (init.signal?.aborted === true) {
      throw new SpeechClientFailure({
        message: "The voice request was cancelled.",
        status: 0,
        category: "interrupted",
      });
    }
    throw new SpeechClientFailure({
      message: "Voice is unavailable.",
      status: 0,
      category: "unavailable",
    });
  }
}

/**
 * An abort that lands after the response headers surfaces from the body read
 * rather than from `fetch`, so every body path has to name it a cancellation
 * instead of a protocol or provider fault.
 */
function cancelled(signal: AbortSignal | undefined): SpeechClientFailure | undefined {
  if (signal?.aborted !== true) return undefined;
  return new SpeechClientFailure({
    message: "The voice request was cancelled.",
    status: 0,
    category: "interrupted",
  });
}

export async function decodeSpeechOrFail<T>(
  response: Response,
  decode: (value: unknown) => T,
  signal: AbortSignal | undefined,
): Promise<T> {
  if (!response.ok) throw await speechFailureOf(response, signal);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw (
      cancelled(signal) ??
      new SpeechClientFailure({
        message: "Voice returned an invalid response.",
        status: response.status,
        category: "protocol",
      })
    );
  }
  try {
    return decode(body);
  } catch {
    throw new SpeechClientFailure({
      message: "Voice response did not match the contract.",
      status: response.status,
      category: "protocol",
    });
  }
}

export async function speechFailureOf(
  response: Response,
  signal: AbortSignal | undefined,
): Promise<SpeechClientFailure> {
  try {
    const failure = decodeHostAnswer(SpeechFailureResponse)(await response.json());
    return new SpeechClientFailure({
      message: failure.error,
      status: response.status,
      category: failure.category,
      ...(failure.retryAfterMs === undefined ? {} : { retryAfterMs: failure.retryAfterMs }),
      ...(failure.settingsTarget === undefined ? {} : { settingsTarget: failure.settingsTarget }),
    });
  } catch {
    return (
      cancelled(signal) ??
      new SpeechClientFailure({
        message: "Voice request failed.",
        status: response.status,
        category: "provider-failed",
      })
    );
  }
}
