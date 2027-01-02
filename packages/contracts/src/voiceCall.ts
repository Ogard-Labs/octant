import { Schema } from "effect";
import { PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ProviderInstanceId, ProviderModelId } from "./providers";
import { ThreadRoute } from "./threadRoute";

export const VOICE_CALL_STATES = [
  "connecting",
  "listening",
  "transcribing",
  "working",
  "speaking",
  "muted",
  "needs-you",
  "reconnecting",
  "ended",
] as const;
export const VoiceCallState = Schema.Literals(VOICE_CALL_STATES);
export type VoiceCallState = typeof VoiceCallState.Type;

export const VOICE_CALL_BACKENDS = ["turn-by-turn", "gpt-live", "gemini-live"] as const;
export const VoiceCallBackendKind = Schema.Literals(VOICE_CALL_BACKENDS);
export type VoiceCallBackendKind = typeof VoiceCallBackendKind.Type;

export const VOICE_CALL_DEFAULT_END_OF_SPEECH_MS = 1_400;
export const VOICE_CALL_MIN_END_OF_SPEECH_MS = 600;
export const VOICE_CALL_MAX_END_OF_SPEECH_MS = 4_000;
export const VOICE_CALL_MAX_LIVE_SESSION_MS = 30 * 60_000;
export const VOICE_CALL_MAX_CAPTION_CHARS = 8_000;
export const VOICE_CALL_MAX_CONTEXT_CHARS = 4_000;

export const VoiceCallTarget = Schema.Struct({
  mode: ThreadRoute,
  threadId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  title: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200)),
  projectId: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128))),
  agentLabel: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  hostLabel: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
});
export type VoiceCallTarget = typeof VoiceCallTarget.Type;

export const VoiceCallCaption = Schema.Struct({
  id: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  speaker: Schema.Literals(["person", "agent", "system"]),
  text: Schema.String.check(Schema.isMaxLength(VOICE_CALL_MAX_CAPTION_CHARS)),
  provisional: Schema.optional(Schema.Boolean),
  timestampMs: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
  turnId: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128))),
});
export type VoiceCallCaption = typeof VoiceCallCaption.Type;

export const VoiceCallDelegatedRequest = Schema.Struct({
  callId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  utteranceId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  spokenText: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(VOICE_CALL_MAX_CAPTION_CHARS),
  ),
  reformulatedText: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(VOICE_CALL_MAX_CAPTION_CHARS)),
  ),
  scopeChanged: Schema.Boolean,
  requiresReview: Schema.Boolean,
});
export type VoiceCallDelegatedRequest = typeof VoiceCallDelegatedRequest.Type;

export const LiveVoiceSessionStartRequest = Schema.Struct({
  backend: Schema.Literals(["gpt-live", "gemini-live"]),
  providerInstanceId: ProviderInstanceId,
  modelId: ProviderModelId,
  target: VoiceCallTarget,
  billingConsentAccepted: Schema.Literal(true),
  language: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(32))),
  holdToTalk: Schema.optional(Schema.Boolean),
  maxDurationMs: Schema.optional(PositiveInt),
});
export type LiveVoiceSessionStartRequest = typeof LiveVoiceSessionStartRequest.Type;

export const LiveVoiceSessionStartResponse = Schema.Struct({
  sessionId: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  backend: Schema.Literals(["gpt-live", "gemini-live"]),
  modelId: ProviderModelId,
  expiresAtMs: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
  billingDisclosure: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
});
export type LiveVoiceSessionStartResponse = typeof LiveVoiceSessionStartResponse.Type;

export const decodeVoiceCallTarget = Schema.decodeUnknownSync(
  VoiceCallTarget,
  STRICT_DECODE_OPTIONS,
);
export const decodeVoiceCallDelegatedRequest = Schema.decodeUnknownSync(
  VoiceCallDelegatedRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeLiveVoiceSessionStartRequest = Schema.decodeUnknownSync(
  LiveVoiceSessionStartRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeLiveVoiceSessionStartResponse = Schema.decodeUnknownSync(
  LiveVoiceSessionStartResponse,
  STRICT_DECODE_OPTIONS,
);
