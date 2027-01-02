import {
  VOICE_CALL_DEFAULT_END_OF_SPEECH_MS,
  VOICE_CALL_MAX_CONTEXT_CHARS,
  VOICE_CALL_MAX_END_OF_SPEECH_MS,
  VOICE_CALL_MIN_END_OF_SPEECH_MS,
  type OpenAiCompatibleProviderInstance,
  type ProviderInstance,
  type VoiceCallBackendKind,
  type VoiceCallDelegatedRequest,
  type VoiceCallState,
  type VoiceCallTarget,
} from "@octant/contracts";
import { briefSpokenReply } from "./readAloudPolicy";
import { redactSecretsAndPrivateKeys } from "./secretShapedTextPolicy";
import {
  isOpenAiApiBaseUrl,
  isSpeechEligibleInstance,
  openAiSpeechAuthenticationProblem,
} from "./speechPolicy";

export interface VoiceCallConsentDisclosure {
  readonly audioDestination: string;
  readonly transcriptRecipient: string;
  readonly agentLabel: string;
  readonly submissionBehavior: string;
  readonly billingDisclosure: string;
  readonly mayIncurCharges: boolean;
}

export interface LiveVoiceBackendEligibility {
  readonly backend: VoiceCallBackendKind;
  readonly eligible: boolean;
  readonly modelId?: string | undefined;
  readonly billingDisclosure: string;
  readonly reason: string;
  readonly muteMeterDisclosure?: string | undefined;
}

export interface UtteranceAcceptanceDecision {
  readonly accept: boolean;
  readonly requiresReview: boolean;
  readonly reason?: string | undefined;
  readonly normalizedText: string;
}

const GPT_LIVE_MODEL_PATTERN = /^(?:gpt-live|gpt-realtime(?:-2\.1(?:-mini)?)?)(?:-[a-z0-9._-]+)?$/i;
const GEMINI_LIVE_MODEL_PATTERN =
  /^(?:gemini-live|gemini-2\.5-flash-native-audio|gemini-2\.0-flash-live)(?:-[a-z0-9._-]+)?$/i;
const SPOKEN_APPROVAL_CORE_WORDS = new Set([
  "yes",
  "yeah",
  "yep",
  "yup",
  "ja",
  "approve",
  "approved",
  "allow",
  "godkjenn",
  "confirm",
  "confirmed",
  "ok",
  "okay",
  "sure",
  "accept",
  "grant",
]);

const SPOKEN_APPROVAL_FILLER_WORDS = new Set([
  "i",
  "it",
  "that",
  "this",
  "please",
  "takk",
  "and",
  "go",
  "ahead",
  "do",
  "den",
  "det",
  "vaer",
  "saa",
  "snill",
]);

function isSpokenApprovalOnly(text: string): boolean {
  const tokens = text
    .toLowerCase()
    .replaceAll(/[.,!?;:'"’]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 0);
  if (tokens.length === 0 || tokens.length > 6) return false;
  let hasCore = false;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === undefined) return false;
    if (SPOKEN_APPROVAL_CORE_WORDS.has(token)) {
      hasCore = true;
      continue;
    }
    if (SPOKEN_APPROVAL_FILLER_WORDS.has(token)) {
      continue;
    }
    return false;
  }
  if (hasCore) return true;
  // Also catch standalone "go ahead" / "do it" without an explicit approval verb.
  const joined = tokens.join(" ");
  return joined === "go ahead" || joined === "do it" || joined === "go ahead please";
}

function strictHttpsOriginMatches(baseUrl: string, expectedHost: string): boolean {
  try {
    const parsed = new URL(baseUrl);
    return (
      parsed.protocol === "https:" &&
      parsed.username === "" &&
      parsed.password === "" &&
      (parsed.port === "" || parsed.port === "443") &&
      parsed.hostname.toLowerCase().replace(/\.+$/, "") === expectedHost
    );
  } catch {
    return false;
  }
}

export function clampEndOfSpeechPauseMs(ms: number): number {
  if (!Number.isFinite(ms)) return VOICE_CALL_DEFAULT_END_OF_SPEECH_MS;
  return Math.max(
    VOICE_CALL_MIN_END_OF_SPEECH_MS,
    Math.min(VOICE_CALL_MAX_END_OF_SPEECH_MS, Math.round(ms)),
  );
}

/**
 * Evaluates whether a live call backend (`turn-by-turn`, `gpt-live`, or
 * `gemini-live`) is eligible and returns honest billing and mute disclosures.
 * Never infers live media credits from a ChatGPT login or chat-only Google sign-in.
 */
export function liveVoiceBackendEligibilityOf(input: {
  readonly backend: VoiceCallBackendKind;
  readonly instances: ReadonlyArray<ProviderInstance>;
  readonly providerInstanceId?: string | undefined;
  readonly modelId?: string | undefined;
  readonly turnByTurnReady?: boolean | undefined;
}): LiveVoiceBackendEligibility {
  if (input.backend === "turn-by-turn") {
    return {
      backend: "turn-by-turn",
      eligible: input.turnByTurnReady === true,
      billingDisclosure:
        "Uses your configured speech-to-text and read-aloud routes plus ordinary agent turns. No separate live-audio connection charge.",
      reason:
        input.turnByTurnReady === true
          ? "Ready with any coding or chat agent."
          : "Configure both dictation and read-aloud first.",
    };
  }

  const liveBackend = input.backend;
  const instance = input.instances.find((candidate) =>
    input.providerInstanceId === undefined
      ? isMatchingLiveHost(candidate, liveBackend)
      : String(candidate.id) === input.providerInstanceId,
  );

  if (instance === undefined || !isSpeechEligibleInstance(instance) || !instance.enabled) {
    return {
      backend: input.backend,
      eligible: false,
      billingDisclosure:
        input.backend === "gpt-live"
          ? "Requires an enabled OpenAI API key (eligible Pro/Business API credits must be activated on your OpenAI organization; overage uses purchased credits)."
          : "Requires an enabled Google AI API key with a linked project (eligible Google AI Pro/Ultra developer credits require activation; overage bills your Google Cloud project).",
      reason:
        input.backend === "gpt-live"
          ? "Add an enabled OpenAI API key endpoint to use GPT-Live."
          : "Add an enabled Google Gemini API key endpoint to use Gemini Live.",
    };
  }

  if (input.backend === "gpt-live") {
    const authProblem = openAiSpeechAuthenticationProblem(instance);
    if (
      !strictHttpsOriginMatches(instance.configuration.baseUrl, "api.openai.com") ||
      !isOpenAiApiBaseUrl(instance.configuration.baseUrl) ||
      instance.configuration.authentication !== "bearer" ||
      authProblem !== undefined
    ) {
      return {
        backend: "gpt-live",
        eligible: false,
        billingDisclosure:
          "ChatGPT sign-in cannot open GPT-Live. Use an OpenAI API key (with any activated Pro/Business API credits).",
        reason:
          authProblem ?? "GPT-Live requires an OpenAI API key targeting https://api.openai.com.",
      };
    }
    const modelId = input.modelId ?? "gpt-realtime-2.1-mini";
    if (!GPT_LIVE_MODEL_PATTERN.test(modelId.trim())) {
      return {
        backend: "gpt-live",
        eligible: false,
        billingDisclosure: "Unsupported GPT-Live model.",
        reason: `${modelId} is not a supported GPT-Live model.`,
      };
    }
    return {
      backend: "gpt-live",
      eligible: true,
      modelId,
      billingDisclosure:
        "Billed separately from your coding agent: OpenAI Realtime charges for live audio/connected time on your OpenAI API organization (activated Pro/Business credits may apply; unknown remaining balance or overage can use purchased credits).",
      muteMeterDisclosure:
        "Microphone is muted, but an open GPT-Live session may still meter connected session time. End the call to stop billing.",
      reason: `GPT-Live (${modelId}) delegates accepted tasks to your selected Octant agent.`,
    };
  }

  // Gemini Live
  if (
    !strictHttpsOriginMatches(
      instance.configuration.baseUrl,
      "generativelanguage.googleapis.com",
    ) ||
    instance.configuration.authentication !== "bearer"
  ) {
    return {
      backend: "gemini-live",
      eligible: false,
      billingDisclosure:
        "Requires a Google AI API key targeting https://generativelanguage.googleapis.com (chat sign-in and image/video endpoints do not grant live speech access).",
      reason: "Gemini Live requires a configured Google AI API key with explicit billing linkage.",
    };
  }
  const modelId = input.modelId ?? "gemini-2.5-flash-native-audio";
  if (!GEMINI_LIVE_MODEL_PATTERN.test(modelId.trim())) {
    return {
      backend: "gemini-live",
      eligible: false,
      billingDisclosure: "Unsupported Gemini Live model.",
      reason: `${modelId} is not a supported Gemini Live model.`,
    };
  }
  return {
    backend: "gemini-live",
    eligible: true,
    modelId,
    billingDisclosure:
      "Billed to your linked Google API project (eligible Google AI Pro/Ultra developer credits require activation; unknown balance or overage bills the project) separately from your coding agent.",
    muteMeterDisclosure:
      "Microphone is muted, but an open Gemini Live session may continue metering connected time. End the call to close it.",
    reason: `Gemini Live (${modelId}) delegates accepted tasks to your selected Octant agent.`,
  };
}

function isMatchingLiveHost(
  instance: ProviderInstance,
  backend: "gpt-live" | "gemini-live",
): instance is OpenAiCompatibleProviderInstance {
  if (!isSpeechEligibleInstance(instance) || !instance.enabled) return false;
  if (backend === "gpt-live") {
    return (
      strictHttpsOriginMatches(instance.configuration.baseUrl, "api.openai.com") &&
      isOpenAiApiBaseUrl(instance.configuration.baseUrl) &&
      instance.configuration.authentication === "bearer" &&
      openAiSpeechAuthenticationProblem(instance) === undefined
    );
  }
  return (
    strictHttpsOriginMatches(instance.configuration.baseUrl, "generativelanguage.googleapis.com") &&
    instance.configuration.authentication === "bearer"
  );
}

/**
 * Decides whether the call must pause microphone capture because an on-screen
 * approval card, blocking question, or secret entry is waiting.
 */
export function shouldPauseCallCapture(state: {
  readonly pendingApprovals: number;
  readonly pendingQuestions: number;
  readonly sensitiveEntryOpen: boolean;
  readonly threadDone?: boolean | undefined;
}): { readonly pause: boolean; readonly reason?: string | undefined } {
  if (state.threadDone === true) {
    return { pause: true, reason: "This thread is marked Done." };
  }
  if (state.sensitiveEntryOpen) {
    return { pause: true, reason: "Microphone paused during sensitive or secret input." };
  }
  if (state.pendingApprovals > 0) {
    return {
      pause: true,
      reason: "An approval card is waiting on screen. Spoken words never approve cards.",
    };
  }
  if (state.pendingQuestions > 0) {
    return { pause: true, reason: "A question card is waiting on screen." };
  }
  return { pause: false };
}

/**
 * Evaluates a finalized utterance before dispatching it to the thread's normal
 * send/queue path. Rejects silence, interim hypotheses, playback echo, and
 * spoken attempts to approve a pending card.
 */
export function evaluateCallUtterance(input: {
  readonly text: string;
  readonly isFinal: boolean;
  readonly lastAgentSpokenText?: string | undefined;
  readonly agentCurrentlySpeaking?: boolean | undefined;
  readonly pendingApprovals?: number | undefined;
  readonly reviewBeforeSend?: boolean | undefined;
  readonly reformulatedText?: string | undefined;
  readonly scopeChanged?: boolean | undefined;
}): UtteranceAcceptanceDecision {
  const normalized = input.text.trim();
  if (!input.isFinal) {
    return {
      accept: false,
      requiresReview: false,
      reason: "Interim hypothesis ignored.",
      normalizedText: "",
    };
  }
  if (normalized.length === 0) {
    return { accept: false, requiresReview: false, reason: "Silence ignored.", normalizedText: "" };
  }
  if ((input.pendingApprovals ?? 0) > 0 && isSpokenApprovalOnly(normalized)) {
    return {
      accept: false,
      requiresReview: false,
      reason: "Approvals must be confirmed on the on-screen card; spoken approval is ignored.",
      normalizedText: "",
    };
  }
  if (
    input.lastAgentSpokenText !== undefined &&
    looksLikeAgentPlaybackEcho(
      normalized,
      input.lastAgentSpokenText,
      input.agentCurrentlySpeaking === true,
    )
  ) {
    return {
      accept: false,
      requiresReview: false,
      reason: "Ignored agent playback echo.",
      normalizedText: "",
    };
  }
  const reformulated =
    input.reformulatedText !== undefined &&
    input.reformulatedText.trim().length > 0 &&
    input.reformulatedText.trim().toLowerCase() !== normalized.toLowerCase();
  const requiresReview =
    input.reviewBeforeSend === true || input.scopeChanged === true || reformulated;
  return {
    accept: true,
    requiresReview,
    normalizedText:
      reformulated && input.reformulatedText !== undefined
        ? input.reformulatedText.trim()
        : normalized,
  };
}

/**
 * Simple echo guard: rejects transcripts that substantially duplicate the
 * agent's own recent spoken output (especially while playback was active).
 */
export function looksLikeAgentPlaybackEcho(
  heard: string,
  lastSpoken: string,
  whileSpeaking: boolean,
): boolean {
  const cleanHeard = heard
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .trim();
  const cleanSpoken = lastSpoken
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .trim();
  if (cleanHeard.length < 6 || cleanSpoken.length < 6) return false;
  if (cleanSpoken.includes(cleanHeard) && (whileSpeaking || cleanHeard.length >= 20)) {
    return true;
  }
  return false;
}

/**
 * Tracks submitted utterance IDs -> command receipts so disconnects, retries,
 * or duplicate function calls from a live voice model never submit the same
 * user instruction twice.
 */
export class CallUtteranceDeduplicator {
  readonly #receipts = new Map<string, string>();
  readonly #maxEntries: number;

  constructor(maxEntries = 250) {
    this.#maxEntries = maxEntries;
  }

  has(utteranceId: string): boolean {
    return this.#receipts.has(utteranceId);
  }

  receiptFor(utteranceId: string): string | undefined {
    return this.#receipts.get(utteranceId);
  }

  claim(utteranceId: string, receiptId: string): boolean {
    if (this.#receipts.has(utteranceId)) return false;
    if (this.#receipts.size >= this.#maxEntries) {
      const oldest = this.#receipts.keys().next().value;
      if (oldest !== undefined) this.#receipts.delete(oldest);
    }
    this.#receipts.set(utteranceId, receiptId);
    return true;
  }
}

/**
 * Sanitizes minimal approved conversation context before passing it to an
 * external live voice model (GPT-Live / Gemini Live). Never includes raw files,
 * hidden reasoning, journal internals, or secret-shaped text.
 */
export function sanitizeContextForLiveVoiceModel(input: {
  readonly target: VoiceCallTarget;
  readonly recentCommittedSummaries: ReadonlyArray<string>;
}): string {
  const safeTitle = redactSecretsAndPrivateKeys(input.target.title)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
  const safeAgent = redactSecretsAndPrivateKeys(input.target.agentLabel)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  const header = `Active thread: ${safeTitle} (${input.target.mode}) handled by ${safeAgent}.`;
  const cleanedSummaries = input.recentCommittedSummaries
    .slice(-4)
    .map((entry) => redactSecretsAndPrivateKeys(briefSpokenReply(entry)))
    .filter((entry) => entry.length > 0);
  const combined = [header, ...cleanedSummaries].join("\n");
  return combined.slice(0, VOICE_CALL_MAX_CONTEXT_CHARS);
}

/**
 * Formats a concise spoken update from committed agent output during a call,
 * stripping code/diffs/URLs/secrets so long technical output stays on screen.
 * An update that tells of several turns has room for a part of each.
 */
export function formatCallSpokenUpdate(committedReplyText: string, turns = 1): string {
  return briefSpokenReply(committedReplyText, {
    maxCharacters: 360 / turns,
    maxSentences: 3 / turns,
  });
}

/** What a call follows of the thread it goes to. */
export interface VoiceCallThread {
  /** Oldest first. */
  readonly turns: ReadonlyArray<VoiceCallTurn>;
  /**
   * The messages that wait in the thread's queue, and those a turn has taken
   * from it. Undefined until the queue has been read.
   */
  readonly awaitedMessageIds?: ReadonlyArray<string> | undefined;
}

export interface VoiceCallTurn {
  /** The messages it took: the one it began with, and those that joined it. */
  readonly messageIds: ReadonlyArray<string>;
  /** Without it the turn still runs, or waits for something. */
  readonly ended?: VoiceCallTurnEnd | undefined;
}

export interface VoiceCallTurnEnd {
  /** Another one each time: a turn that is tried again ends again. */
  readonly key: string;
  /** What the turn answered. Without it the turn ended before it gave an answer. */
  readonly reply?: string | undefined;
  readonly failed?: boolean | undefined;
  /**
   * The thread has gone on without what the turn waited for, perhaps since
   * before the call, so it is news only to a request that the turn took.
   */
  readonly givenUp?: boolean | undefined;
}

/** What was said in a call and sent to its thread, while the answer is still to come. */
export interface OpenVoiceRequest {
  readonly utteranceId: string;
  /** What the thread knows the message by. Without it the next turn that ends is its answer. */
  readonly messageId?: string | undefined;
  /** The message has been seen among those its thread awaits. */
  readonly awaited?: true | undefined;
}

export interface VoiceCallNews {
  /** In the order the requests were said. */
  readonly answers: ReadonlyArray<{ readonly utteranceId: string; readonly text: string }>;
  readonly open: ReadonlyArray<OpenVoiceRequest>;
  /** What a call reads out itself: the turns that answered a request, and the newest. */
  readonly update?: string | undefined;
  /** The ends the call knows from now on. */
  readonly heard: ReadonlySet<string>;
}

// Why a turn failed stays in the thread: the reason may quote a path or a
// program's output, which no voice service was meant to get.
const FAILED_TURN = "That turn failed, and the thread says why.";
const UNANSWERED_TURN = "That turn ended without an answer.";
const SHARED_TURN = "This request was part of the same turn.";
const LOST_REQUEST = "No answer to that request reached this call. The thread has the latest.";

function wordsOfEnd({ reply = "", failed }: VoiceCallTurnEnd, turns = 1): string {
  if (reply.trim().length > 0) return formatCallSpokenUpdate(reply, turns);
  return failed === true ? FAILED_TURN : UNANSWERED_TURN;
}

/**
 * What a call reads out of several turns. A brief reading stops after a few
 * sentences, so where there are too many, the oldest turns make room.
 */
function wordsOfEnds(ends: ReadonlyArray<VoiceCallTurnEnd>): string | undefined {
  const words = ends.map((end) => wordsOfEnd(end, ends.length));
  const newest = words.at(-1);
  if (newest === undefined) return undefined;
  const spoken = briefSpokenReply(newest);
  while (!briefSpokenReply(words.join(" ")).endsWith(spoken)) words.shift();
  return words.join(" ");
}

/**
 * What a call learns when it looks at its thread. Several turns can have ended
 * since it last did, as while the person was in another thread, so a request is
 * answered by the turn that took its message, never by whichever ended last.
 */
export function voiceCallNews(
  call: {
    readonly requests: ReadonlyArray<OpenVoiceRequest>;
    readonly heard: ReadonlySet<string>;
  },
  { turns, awaitedMessageIds }: VoiceCallThread,
): VoiceCallNews {
  const ended = turns.flatMap(({ messageIds, ended: end }) =>
    end === undefined ? [] : [{ messageIds, end }],
  );
  const unheard = ended.filter(({ end }) => !call.heard.has(end.key));
  const latest = ended.findLast(({ end }) => end.givenUp !== true);
  const newest = unheard.find((turn) => turn === latest);
  const answering = new Set<(typeof ended)[number]>();
  const answers: Array<VoiceCallNews["answers"][number]> = [];
  const open: Array<OpenVoiceRequest> = [];
  for (const request of call.requests) {
    const { utteranceId, messageId } = request;
    const isAmong = (messageIds: ReadonlyArray<string> = []) =>
      messageId !== undefined && messageIds.includes(messageId);
    const turn =
      messageId === undefined ? newest : ended.findLast(({ messageIds }) => isAmong(messageIds));
    if (turn !== undefined) {
      answers.push({ utteranceId, text: answering.has(turn) ? SHARED_TURN : wordsOfEnd(turn.end) });
      answering.add(turn);
    } else if (isAmong(awaitedMessageIds)) {
      open.push({ ...request, awaited: true });
    } else if (
      request.awaited === true &&
      awaitedMessageIds !== undefined &&
      !turns.some(({ messageIds }) => isAmong(messageIds))
    ) {
      // Removed from the queue, or taken by a turn that an older computer does not name.
      answers.push({ utteranceId, text: LOST_REQUEST });
    } else {
      open.push(request);
    }
  }
  const turnUnknown = open.some(
    ({ messageId }) =>
      messageId !== undefined && !turns.some(({ messageIds }) => messageIds.includes(messageId)),
  );
  // In Code only the queue says which turn took a message that waited in it, so
  // nothing is told until it has been read, and no end that may still prove to
  // be an answer is passed over.
  if (turnUnknown && awaitedMessageIds === undefined) {
    return { answers: [], open: call.requests, heard: call.heard };
  }
  const told = unheard.filter((turn) => turn === newest || answering.has(turn));
  return {
    answers,
    open,
    update: wordsOfEnds(told.map(({ end }) => end)),
    heard: new Set([...call.heard, ...(turnUnknown ? told : unheard).map(({ end }) => end.key)]),
  };
}

/**
 * Pure transition guard confirming whether a live call state transition keeps
 * single-owner and barge-in semantics intact.
 */
export function nextCallStateOnBargeIn(current: VoiceCallState): VoiceCallState {
  if (current === "speaking") return "listening";
  return current;
}

/**
 * Builds a delegated request record, forcing explicit review if the voice model
 * reformulated the spoken text or altered thread/Project scope.
 */
export function buildDelegatedCallRequest(input: {
  readonly callId: string;
  readonly utteranceId: string;
  readonly spokenText: string;
  readonly reformulatedText?: string | undefined;
  readonly scopeChanged?: boolean | undefined;
  readonly reviewBeforeSend?: boolean | undefined;
}): VoiceCallDelegatedRequest {
  const spoken = input.spokenText.trim();
  const reformulated = input.reformulatedText?.trim();
  const missingOriginalTranscript = spoken.length === 0;
  const altered =
    reformulated !== undefined &&
    reformulated.length > 0 &&
    reformulated.toLowerCase() !== spoken.toLowerCase();
  const scopeChanged = input.scopeChanged === true;
  return {
    callId: input.callId,
    utteranceId: input.utteranceId,
    spokenText: spoken,
    ...(altered && reformulated !== undefined ? { reformulatedText: reformulated } : {}),
    scopeChanged,
    requiresReview:
      input.reviewBeforeSend === true || missingOriginalTranscript || altered || scopeChanged,
  };
}
