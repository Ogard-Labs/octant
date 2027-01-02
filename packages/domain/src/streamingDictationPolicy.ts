import {
  SPEECH_STREAM_MAX_SEGMENTS,
  SPEECH_TRANSCRIPT_MAX_CHARACTERS,
  type OpenAiCompatibleProviderInstance,
  type ProviderInstance,
  type ProviderModelId,
  type SpeechLocalEngineStatus,
  type SpeechStreamEvent,
  type VoiceSettings,
} from "@octant/contracts";
import { isOpenAiApiSpeechEndpoint, resolveTranscriptionEndpoint } from "./speechPolicy";

export type AuthorizedStreamingProvider =
  | "openai-live-transcribe"
  | "mistral-voxtral-realtime"
  | "elevenlabs-scribe-live"
  | "google-live-transcribe";

export type StreamingTranscriptionRoute =
  | {
      readonly supported: true;
      readonly route: "local";
      readonly engine: "apple-speech";
      readonly language?: string | undefined;
      readonly disclosure: string;
    }
  | {
      readonly supported: true;
      readonly route: "cloud";
      readonly provider: AuthorizedStreamingProvider;
      readonly instance: OpenAiCompatibleProviderInstance;
      readonly modelId: ProviderModelId;
      readonly disclosure: string;
    }
  | {
      readonly supported: false;
      readonly fallback: "clip";
      readonly reason: string;
    };

const OPENAI_LIVE_TRANSCRIBE_MODEL = /^gpt-live-transcribe(?:-[a-z0-9._-]+)?$/i;
const MISTRAL_LIVE_TRANSCRIBE_MODEL = /^voxtral-mini-transcribe-realtime-3-0(?:-[a-z0-9._-]+)?$/i;
const ELEVENLABS_LIVE_TRANSCRIBE_MODEL = /^scribe_v3_live(?:-[a-z0-9._-]+)?$/i;
const GOOGLE_LIVE_TRANSCRIBE_MODEL = /^gemini-transcribe-live-1(?:-[a-z0-9._-]+)?$/i;

function approvedHttpsOriginHost(baseUrl: string): string | undefined {
  try {
    const parsed = new URL(baseUrl.trim());
    if (parsed.protocol !== "https:") return undefined;
    if (parsed.port !== "" && parsed.port !== "443") return undefined;
    if (parsed.username !== "" || parsed.password !== "") return undefined;
    return parsed.hostname.toLowerCase().replace(/\.+$/, "");
  } catch {
    return undefined;
  }
}

/**
 * Classifies whether a cloud transcription endpoint + model ID is an authorized
 * dedicated live speech-to-text route (never a conversational agent). Enforces
 * strict HTTPS default-port origin and bearer authentication before credentials
 * can ever be resolved for a WebSocket connection.
 */
export function authorizedCloudStreamingProviderFor(
  instance: OpenAiCompatibleProviderInstance,
  modelId: string,
): AuthorizedStreamingProvider | undefined {
  const normalizedModel = modelId.trim().toLowerCase();
  if (isOpenAiApiSpeechEndpoint(instance) && OPENAI_LIVE_TRANSCRIBE_MODEL.test(normalizedModel)) {
    return "openai-live-transcribe";
  }
  if (instance.configuration.authentication !== "bearer") return undefined;
  const host = approvedHttpsOriginHost(instance.configuration.baseUrl);
  if (host === undefined) return undefined;
  if (host === "api.mistral.ai" && MISTRAL_LIVE_TRANSCRIBE_MODEL.test(normalizedModel)) {
    return "mistral-voxtral-realtime";
  }
  if (
    (host === "api.elevenlabs.io" ||
      host === "api.eu.residency.elevenlabs.io" ||
      host === "api.us.elevenlabs.io") &&
    ELEVENLABS_LIVE_TRANSCRIBE_MODEL.test(normalizedModel)
  ) {
    return "elevenlabs-scribe-live";
  }
  if (
    host === "generativelanguage.googleapis.com" &&
    GOOGLE_LIVE_TRANSCRIBE_MODEL.test(normalizedModel)
  ) {
    return "google-live-transcribe";
  }
  return undefined;
}

/**
 * Determines whether the currently active transcription route supports live
 * streaming dictation or should use bounded completed-clip transcription before
 * capture begins. Local Apple Speech stays strictly on-device; cloud live
 * streaming is enabled only for explicitly authorized dedicated STT models.
 */
export function streamingTranscriptionRouteOf(
  settings: VoiceSettings,
  instances: ReadonlyArray<ProviderInstance>,
  localStatus?: SpeechLocalEngineStatus,
): StreamingTranscriptionRoute {
  if (settings.transcriptionEngine === "apple-speech") {
    if (localStatus?.status === "ready") {
      return {
        supported: true,
        route: "local",
        engine: "apple-speech",
        language: localStatus.language,
        disclosure: "Live dictation runs on this Mac; no audio leaves your computer.",
      };
    }
    return {
      supported: false,
      fallback: "clip",
      reason: "On-device live dictation is not ready on this Mac.",
    };
  }

  const resolution = resolveTranscriptionEndpoint(settings, instances);
  if (resolution.status !== "ready") {
    return {
      supported: false,
      fallback: "clip",
      reason:
        resolution.status === "unavailable"
          ? resolution.reason
          : "No streaming transcription endpoint is configured.",
    };
  }

  const provider = authorizedCloudStreamingProviderFor(
    resolution.instance,
    String(resolution.modelId),
  );
  if (provider === undefined) {
    return {
      supported: false,
      fallback: "clip",
      reason: `${String(resolution.modelId)} uses completed-clip transcription rather than live streaming.`,
    };
  }

  return {
    supported: true,
    route: "cloud",
    provider,
    instance: resolution.instance,
    modelId: resolution.modelId,
    disclosure: `Audio streams to ${resolution.instance.displayName} (${String(resolution.modelId)}) for live dictation only.`,
  };
}

export interface StreamingSegmentRecord {
  readonly segmentId: string;
  readonly revision: number;
  readonly text: string;
  readonly finalized: boolean;
}

export interface StreamingTranscriptState {
  readonly scope: string;
  readonly captureRevision: number;
  readonly segments: ReadonlyArray<StreamingSegmentRecord>;
  readonly closed: boolean;
  readonly interruptedReason: string | undefined;
}

export function createStreamingTranscriptState(
  scope: string,
  captureRevision: number,
): StreamingTranscriptState {
  return {
    scope,
    captureRevision,
    segments: [],
    closed: false,
    interruptedReason: undefined,
  };
}

/**
 * Applies one streaming dictation event cleanly without duplicating words or
 * letting stale/out-of-order revisions overwrite newer or finalized spans.
 */
export function applyStreamingTranscriptEvent(
  state: StreamingTranscriptState,
  event: SpeechStreamEvent,
): StreamingTranscriptState {
  if (state.closed) return state;

  switch (event.kind) {
    case "ready":
      return state;

    case "partial":
    case "final": {
      const text = event.text.trim();
      const index = state.segments.findIndex((item) => item.segmentId === event.segmentId);
      if (index === -1) {
        if (state.segments.length >= SPEECH_STREAM_MAX_SEGMENTS) return state;
        return {
          ...state,
          segments: [
            ...state.segments,
            {
              segmentId: event.segmentId,
              revision: event.revision,
              text,
              finalized: event.kind === "final",
            },
          ],
        };
      }
      const existing = state.segments[index];
      if (existing === undefined) return state;
      // Ignore stale revisions and never regress a finalized segment back to a partial.
      if (event.revision < existing.revision) return state;
      if (existing.finalized && event.kind === "partial") return state;
      if (existing.finalized && event.revision === existing.revision) return state;
      const updated = state.segments.slice();
      updated[index] = {
        segmentId: existing.segmentId,
        revision: event.revision,
        text,
        finalized: existing.finalized || event.kind === "final",
      };
      return { ...state, segments: updated };
    }

    case "completed": {
      const completed = event.text.trim();
      if (completed.length === 0) {
        return { ...state, closed: true };
      }
      // Reconcile against confirmed segments so completion never doubles words.
      const existingConfirmed = streamingConfirmedText(state);
      if (existingConfirmed.length > 0 && completed === existingConfirmed) {
        return {
          ...state,
          segments: state.segments.filter((segment) => segment.finalized),
          closed: true,
        };
      }
      return {
        ...state,
        segments: [
          {
            segmentId: "__completed__",
            revision: 1,
            text: completed.slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS),
            finalized: true,
          },
        ],
        closed: true,
      };
    }

    case "interrupted": {
      const confirmed = event.confirmedText.trim();
      const kept =
        confirmed.length > 0 && streamingConfirmedText(state).length === 0
          ? [
              {
                segmentId: "__confirmed__",
                revision: 1,
                text: confirmed.slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS),
                finalized: true,
              },
            ]
          : state.segments.filter((segment) => segment.finalized);
      return {
        ...state,
        segments: kept,
        closed: true,
        interruptedReason: event.reason,
      };
    }

    case "failed":
      return {
        ...state,
        segments: state.segments.filter((segment) => segment.finalized),
        closed: true,
        interruptedReason: event.error,
      };
  }
}

/** Joins only finalized segments cleanly without trailing or duplicate spaces. */
export function streamingConfirmedText(state: StreamingTranscriptState): string {
  return joinSegmentTexts(state.segments.filter((segment) => segment.finalized));
}

/** Returns only the non-finalized provisional span(s), kept separate from the draft. */
export function streamingProvisionalText(state: StreamingTranscriptState): string {
  if (state.closed) return "";
  return joinSegmentTexts(state.segments.filter((segment) => !segment.finalized));
}

/**
 * Returns the final stable text to append ONCE to the matching draft scope on
 * completion. Returns empty string if the destination scope no longer matches.
 */
export function finalizeStreamingTranscript(
  state: StreamingTranscriptState,
  activeScope: string,
): string {
  if (state.scope !== activeScope) return "";
  return streamingConfirmedText(state);
}

/**
 * Returns confirmed text retained after an interrupted stream so the person can
 * explicitly choose to keep those confirmed words in the same draft only.
 */
export function recoverableConfirmedTranscript(
  state: StreamingTranscriptState,
  activeScope: string,
): string {
  if (state.scope !== activeScope) return "";
  return streamingConfirmedText(state);
}

function joinSegmentTexts(segments: ReadonlyArray<StreamingSegmentRecord>): string {
  const parts: Array<string> = [];
  for (const segment of segments) {
    const cleaned = segment.text.trim();
    if (cleaned.length > 0) parts.push(cleaned);
  }
  return parts.join(" ").slice(0, SPEECH_TRANSCRIPT_MAX_CHARACTERS);
}
