import type { MobileSynthesisResult, MobileTranscriptionResult } from "@octant/client-runtime";
import {
  CallUtteranceDeduplicator,
  evaluateCallUtterance,
  formatCallSpokenUpdate,
  readAloudPieces,
  REMOTE_TRANSCRIPTION_BUDGET,
  REMOTE_TRANSCRIPTION_MAX_AUDIO_BYTES,
  REMOTE_TRANSCRIPTION_MAX_CLIP_MS,
} from "@octant/domain";
import type { ReadAloudPlayerPort } from "./readAloudPlayerPort";
import type {
  MobileVoiceRecorderPort,
  RecordedVoiceClip,
  VoiceRecorderStart,
} from "./voiceRecorderPort";

export type MobileVoiceCallPhase =
  | "hidden"
  | "idle"
  | "listening"
  | "transcribing"
  | "working"
  | "speaking"
  | "muted"
  | "needs-you";

export type MobileVoiceCallInterruptionKind =
  | "background"
  | "locked"
  | "left-screen"
  | "phone-call"
  | "bluetooth-route-changed"
  | "host-changed"
  | "access-revoked"
  | "proof-lost";

export interface MobileVoiceCallCaption {
  readonly id: string;
  readonly speaker: "person" | "agent" | "system";
  readonly text: string;
}

export interface MobileVoiceCallEligibility {
  readonly eligible: boolean;
  readonly subsetNote?: string | undefined;
  readonly repairHint?: string | undefined;
}

export interface MobileVoiceCallView {
  readonly kind: MobileVoiceCallPhase;
  readonly active: boolean;
  readonly muted: boolean;
  readonly holdToTalk: boolean;
  readonly remainingClipsThisHour: number;
  readonly allowanceWarning: string | undefined;
  readonly captions: ReadonlyArray<MobileVoiceCallCaption>;
  readonly notice: string | undefined;
  readonly subsetNote: string | undefined;
}

export type MobileVoiceCallSubmitResult =
  | { readonly status: "queued" }
  | { readonly status: "refused"; readonly message: string }
  | { readonly status: "unreachable"; readonly message?: string | undefined }
  | { readonly status: "withdrawn"; readonly message?: string | undefined };

export interface MobileVoiceCallOptions {
  readonly recorder: MobileVoiceRecorderPort;
  readonly player: ReadAloudPlayerPort;
  readonly transcribe: (
    clip: RecordedVoiceClip,
    signal: AbortSignal,
  ) => Promise<MobileTranscriptionResult>;
  readonly synthesize: (text: string, signal: AbortSignal) => Promise<MobileSynthesisResult>;
  readonly submitTurn: (
    utteranceId: string,
    text: string,
  ) => Promise<MobileVoiceCallSubmitResult | void> | MobileVoiceCallSubmitResult | void;
  readonly onChange: (view: MobileVoiceCallView) => void;
  readonly now?: () => number;
  readonly startTimer?: (ms: number, fire: () => void) => () => void;
  readonly createUtteranceId?: () => string;
}

const LOW_ALLOWANCE_THRESHOLD = 5;

/**
 * Evaluates whether a paired phone or tablet may offer foreground two-way voice
 * calls on the current thread. Requires host-person Full pairing AND verified
 * paired transcription + synthesis routes (excluding Mac-local STT, limited
 * devices, and revoked or disconnected hosts).
 */
export function mobileVoiceCallEligibility(input: {
  readonly actsAsHostPerson: boolean;
  readonly transcriptionReady: boolean;
  readonly synthesisReady: boolean;
  readonly recorderAvailable: boolean;
  readonly playerAvailable: boolean;
  readonly permittedThread: boolean;
  readonly hostConnected: boolean;
}): MobileVoiceCallEligibility {
  if (!input.hostConnected) {
    return {
      eligible: false,
      repairHint: "Reconnect to your paired computer to start a voice call.",
    };
  }
  if (!input.permittedThread) {
    return {
      eligible: false,
      repairHint: "Voice calls are only available on active, permitted threads.",
    };
  }
  if (!input.actsAsHostPerson) {
    return {
      eligible: false,
      subsetNote: input.transcriptionReady ? "Dictation only on this device" : undefined,
      repairHint: "Two-way calls require a device paired at Full access by the host person.",
    };
  }
  if (!input.recorderAvailable || !input.playerAvailable) {
    return {
      eligible: false,
      repairHint: "Microphone and audio playback are required on this device.",
    };
  }
  if (!input.transcriptionReady && !input.synthesisReady) {
    return {
      eligible: false,
      repairHint:
        "Configure paired transcription and read-aloud in Settings › Voice, images & video on your computer (Mac-local speech stays on the Mac).",
    };
  }
  if (!input.transcriptionReady) {
    return {
      eligible: false,
      subsetNote: "Read-aloud only (paired dictation unavailable)",
      repairHint:
        "Configure a cloud or paired-eligible transcription provider on your computer to enable calls.",
    };
  }
  if (!input.synthesisReady) {
    return {
      eligible: false,
      subsetNote: "Dictation only (paired read-aloud unavailable)",
      repairHint: "Configure a read-aloud voice on your computer to enable two-way calls.",
    };
  }
  return { eligible: true };
}

/**
 * Foreground-only bounded turn-by-turn voice call controller for paired phones
 * and tablets. Uses the host's existing authenticated clip transcription and
 * read-aloud routes within rolling hourly limits (30 clips/hr, 60s, 1 MB),
 * discards temporary media after every turn or interruption, never touches
 * unsent keyboard drafts, and requires a fresh user action after any exit.
 */
export class MobileVoiceCall {
  readonly #options: MobileVoiceCallOptions;
  readonly #now: () => number;
  readonly #dedupe = new CallUtteranceDeduplicator();
  #eligible = false;
  #subsetNote: string | undefined;
  #active = false;
  #phase: MobileVoiceCallPhase = "hidden";
  #muted = false;
  #holdToTalk = false;
  #pendingDecisions = 0;
  #captions: MobileVoiceCallCaption[] = [];
  #notice: string | undefined;
  #clipTimestamps: number[] = [];
  #sessionToken = 0;
  #turnAttempt = 0;
  #startingTurnAttempt: number | undefined;
  #earlyFinishAttempt: number | undefined;
  #utteranceCounter = 0;
  #recorderOwned = false;
  #cancelClipTimer: (() => void) | undefined;
  #abortController: AbortController | undefined;
  #lastAgentSpoken = "";
  #deferredReply: string | undefined;

  constructor(options: MobileVoiceCallOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  view(): MobileVoiceCallView {
    const remaining = this.#remainingClips();
    const allowanceWarning =
      this.#active && remaining <= LOW_ALLOWANCE_THRESHOLD
        ? remaining === 0
          ? "Hourly clip allowance reached (30/hour). Wait before recording another turn."
          : `${String(remaining)} voice ${remaining === 1 ? "turn" : "turns"} left in this hour's allowance.`
        : undefined;
    return {
      kind: this.#phase,
      active: this.#active,
      muted: this.#muted,
      holdToTalk: this.#holdToTalk,
      remainingClipsThisHour: remaining,
      allowanceWarning,
      captions: this.#captions,
      notice: this.#notice,
      subsetNote: this.#subsetNote,
    };
  }

  setEligibility(eligibility: MobileVoiceCallEligibility): void {
    this.#eligible = eligibility.eligible;
    this.#subsetNote = eligibility.subsetNote;
    if (!eligibility.eligible) {
      if (this.#active) {
        void this.handleInterruption("access-revoked", eligibility.repairHint);
      } else {
        this.#phase = "hidden";
        this.#emit();
      }
      return;
    }
    if (!this.#active) {
      this.#phase = "idle";
      this.#emit();
    }
  }

  setPendingDecisions(count: number): void {
    this.#pendingDecisions = Math.max(0, count);
    if (!this.#active) return;
    if (this.#pendingDecisions > 0) {
      void this.#releaseCaptureOnly();
      this.#phase = "needs-you";
      this.#notice =
        "An approval or question card is waiting on screen. Spoken words never approve cards.";
      this.#emit();
    } else if (this.#phase === "needs-you") {
      this.#phase = this.#muted ? "muted" : "idle";
      this.#notice = "Ready for your next turn.";
      this.#emit();
    }
  }

  /** Explicit user action to open a foreground call. Never runs automatically. */
  async startCall(): Promise<void> {
    if (!this.#eligible || this.#active) return;
    this.#sessionToken += 1;
    this.#active = true;
    this.#muted = false;
    this.#deferredReply = undefined;
    this.#captions = [];
    this.#notice = "Foreground call active. Tap Talk or Hold to talk for each turn.";
    this.#phase = this.#pendingDecisions > 0 ? "needs-you" : "idle";
    this.#emit();
  }

  /** Starts one bounded turn-by-turn clip (at most 60s / 1MB, one at a time). */
  async startTurn(): Promise<void> {
    if (!this.#active || !this.#eligible || this.#muted) return;
    if (this.#pendingDecisions > 0) {
      this.#phase = "needs-you";
      this.#notice = "Answer the on-screen decision card first.";
      this.#emit();
      return;
    }
    if (
      this.#phase === "listening" ||
      this.#phase === "transcribing" ||
      this.#startingTurnAttempt !== undefined
    ) {
      return;
    }
    if (this.#remainingClips() <= 0) {
      this.#notice = "Hourly voice turn limit reached (30 clips/hour). Try again later.";
      this.#emit();
      return;
    }

    // Barge-in: stop agent speech immediately before opening mic, never cancelling work.
    if (this.#phase === "speaking") {
      await this.interruptPlayback();
    }

    const token = this.#sessionToken;
    this.#turnAttempt += 1;
    const attempt = this.#turnAttempt;
    // Take ownership BEFORE awaiting recorder.start() so an endCall, mute,
    // interruption, or quick hold-to-talk release during startup always tears down capture.
    this.#startingTurnAttempt = attempt;
    this.#earlyFinishAttempt = undefined;
    this.#recorderOwned = true;
    this.#notice = undefined;

    let started: VoiceRecorderStart;
    try {
      started = await this.#options.recorder.start();
    } catch {
      started = { status: "failed" };
    }
    if (this.#startingTurnAttempt === attempt) {
      this.#startingTurnAttempt = undefined;
    }
    const earlyFinished = this.#earlyFinishAttempt === attempt;
    if (earlyFinished) {
      this.#earlyFinishAttempt = undefined;
    }

    if (
      token !== this.#sessionToken ||
      attempt !== this.#turnAttempt ||
      !this.#active ||
      this.#muted ||
      this.#pendingDecisions > 0
    ) {
      if (started.status === "recording") {
        await this.#forceDiscard();
      } else {
        this.#recorderOwned = false;
      }
      return;
    }
    if (started.status !== "recording") {
      this.#recorderOwned = false;
      this.#notice =
        started.status === "denied"
          ? "Allow microphone access in Settings to talk."
          : "Could not start the microphone.";
      this.#phase = "idle";
      this.#emit();
      return;
    }
    if (earlyFinished) {
      await this.#forceDiscard();
      this.#notice = "Hold a moment longer to record a turn.";
      this.#phase = "idle";
      this.#emit();
      this.#drainDeferredReply(token);
      return;
    }

    this.#recorderOwned = true;
    this.#phase = "listening";
    const startTimer = this.#options.startTimer ?? defaultStartTimer;
    this.#cancelClipTimer = startTimer(REMOTE_TRANSCRIPTION_MAX_CLIP_MS, () => {
      if (this.#phase === "listening") {
        void this.finishTurn();
      } else if (this.#recorderOwned) {
        void this.#releaseCaptureOnly();
      }
    });
    this.#emit();
  }

  /** Ends recording, uploads the bounded clip to the paired host, and submits once. */
  async finishTurn(): Promise<void> {
    if (!this.#active) return;
    if (this.#startingTurnAttempt !== undefined && this.#phase !== "listening") {
      this.#earlyFinishAttempt = this.#startingTurnAttempt;
      return;
    }
    if (this.#phase !== "listening") return;
    const token = this.#sessionToken;
    const attempt = this.#turnAttempt;
    this.#clearTimer();
    this.#phase = "transcribing";
    this.#emit();

    const controller = new AbortController();
    this.#abortController = controller;

    try {
      const stopped = await this.#options.recorder.stop();
      if (token !== this.#sessionToken || attempt !== this.#turnAttempt || !this.#active) return;
      if (stopped.status !== "recorded") {
        this.#notice = "Could not finish recording.";
        this.#phase = "idle";
        return;
      }
      if (stopped.clip.audio.byteLength > REMOTE_TRANSCRIPTION_MAX_AUDIO_BYTES) {
        this.#notice = "Clip exceeded the 1 MB paired-device limit. Keep turns shorter.";
        this.#phase = "idle";
        return;
      }

      const result = await this.#options.transcribe(stopped.clip, controller.signal);
      if (token !== this.#sessionToken || attempt !== this.#turnAttempt || !this.#active) return;

      if (result.status === "refused") {
        this.#notice =
          result.category === "rate-limited" && result.retryAfterMs !== undefined
            ? `${result.message} Try again in about ${String(Math.max(1, Math.ceil(result.retryAfterMs / 60_000)))} min.`
            : result.message;
        this.#phase = "idle";
        return;
      }

      this.#clipTimestamps.push(this.#now());
      const decision = evaluateCallUtterance({
        text: result.text,
        isFinal: true,
        lastAgentSpokenText: this.#lastAgentSpoken,
        agentCurrentlySpeaking: false,
        pendingApprovals: this.#pendingDecisions,
      });

      if (!decision.accept) {
        this.#notice = decision.reason ?? "Nothing was heard.";
        this.#phase = this.#pendingDecisions > 0 ? "needs-you" : "idle";
        return;
      }

      this.#utteranceCounter += 1;
      const utteranceId = this.#options.createUtteranceId
        ? this.#options.createUtteranceId()
        : defaultCreateUtteranceId(this.#utteranceCounter);
      if (!this.#dedupe.claim(utteranceId, utteranceId)) {
        this.#phase = "working";
        return;
      }

      this.#notice = "Sending to agent…";
      this.#emit();
      let submitResult: MobileVoiceCallSubmitResult | void;
      try {
        submitResult = await this.#options.submitTurn(utteranceId, decision.normalizedText);
      } catch {
        if (token !== this.#sessionToken || attempt !== this.#turnAttempt || !this.#active) return;
        this.#notice = "Could not send that spoken turn.";
        this.#phase = this.#muted ? "muted" : this.#pendingDecisions > 0 ? "needs-you" : "idle";
        return;
      }
      if (token !== this.#sessionToken || attempt !== this.#turnAttempt || !this.#active) return;

      if (submitResult !== undefined && submitResult.status !== "queued") {
        this.#notice =
          submitResult.message ??
          (submitResult.status === "unreachable"
            ? "Could not reach your paired computer to send that turn."
            : submitResult.status === "withdrawn"
              ? "Spoken turn was withdrawn before sending."
              : "Could not send that spoken turn.");
        this.#phase = this.#muted ? "muted" : this.#pendingDecisions > 0 ? "needs-you" : "idle";
        return;
      }

      this.#captions = [
        ...this.#captions.slice(-16),
        { id: utteranceId, speaker: "person", text: decision.normalizedText },
      ];
      this.#phase = "working";
      this.#notice = "Sent to agent…";
    } catch {
      if (token !== this.#sessionToken || attempt !== this.#turnAttempt) return;
      this.#notice = "Could not transcribe that turn.";
      this.#phase = "idle";
    } finally {
      if (this.#abortController === controller) this.#abortController = undefined;
      if (token === this.#sessionToken && attempt === this.#turnAttempt) {
        await this.#safeDiscard();
      }
      if (token === this.#sessionToken && this.#active) {
        this.#emit();
        this.#drainDeferredReply(token);
      }
    }
  }

  toggleMute(): void {
    if (!this.#active) return;
    this.#muted = !this.#muted;
    if (this.#muted) {
      void this.#releaseCaptureOnly();
      this.#phase = "muted";
      this.#notice = "Microphone muted.";
      this.#emit();
      this.#drainDeferredReply(this.#sessionToken);
      return;
    } else {
      this.#phase = this.#pendingDecisions > 0 ? "needs-you" : "idle";
      this.#notice = "Microphone unmuted. Tap Talk when ready.";
    }
    this.#emit();
  }

  toggleHoldToTalk(): void {
    this.#holdToTalk = !this.#holdToTalk;
    this.#emit();
  }

  /** Stops playback immediately without cancelling agent work on the host. */
  async interruptPlayback(): Promise<void> {
    this.#abortController?.abort();
    this.#abortController = undefined;
    try {
      await this.#options.player.stop();
    } catch {
      // Best-effort stop.
    }
    if (this.#active && this.#phase === "speaking") {
      this.#phase = this.#muted ? "muted" : "idle";
      this.#notice = "Playback stopped. Accepted agent work continues on the host.";
      this.#emit();
    }
  }

  /** Speaks a concise agent reply over the paired host's bounded read-aloud pieces. */
  async speakReply(rawText: string): Promise<void> {
    if (!this.#active || !this.#eligible) return;
    // Never clobber an active recording or in-flight transcription turn: defer until
    // the turn settles so the mic is never stranded open and spoken turns are never lost.
    if (
      this.#phase === "listening" ||
      this.#phase === "transcribing" ||
      this.#startingTurnAttempt !== undefined
    ) {
      this.#deferredReply = rawText;
      return;
    }
    if (this.#recorderOwned) {
      await this.#releaseCaptureOnly();
    }
    const concise = formatCallSpokenUpdate(rawText);
    const pieces = readAloudPieces(concise);
    if (pieces.length === 0) return;

    const token = this.#sessionToken;
    this.#lastAgentSpoken = concise;
    this.#captions = [
      ...this.#captions.slice(-16),
      { id: `mob-agent-${String(this.#now())}`, speaker: "agent", text: concise },
    ];
    this.#phase = "speaking";
    this.#notice = undefined;
    this.#emit();

    const controller = new AbortController();
    this.#abortController = controller;
    try {
      for (const piece of pieces) {
        if (token !== this.#sessionToken || !this.#active) return;
        const synth = await this.#options.synthesize(piece, controller.signal);
        if (token !== this.#sessionToken || !this.#active) return;
        if (synth.status === "refused") {
          this.#notice = synth.message;
          this.#phase = this.#muted ? "muted" : "idle";
          this.#emit();
          return;
        }
        const outcome = await this.#options.player.play(
          synth.audio,
          synth.mediaType,
          () => undefined,
          1,
          () => undefined,
        );
        if (token !== this.#sessionToken || !this.#active) return;
        if (outcome !== "ended") break;
      }
      if (token === this.#sessionToken && this.#active) {
        this.#phase = this.#muted ? "muted" : this.#pendingDecisions > 0 ? "needs-you" : "idle";
        this.#emit();
      }
    } finally {
      if (this.#abortController === controller) this.#abortController = undefined;
    }
  }

  /**
   * Immediately stops the call and releases microphone, audio playback, timers,
   * and temporary media on any foreground exit, lock, phone call, Bluetooth
   * route change, host change, lost proof, or revoked access. Requires a fresh
   * explicit user action to start again.
   */
  async handleInterruption(
    kind: MobileVoiceCallInterruptionKind,
    customReason?: string,
  ): Promise<void> {
    if (!this.#active) {
      await this.#safeDiscard();
      return;
    }
    const reason = customReason ?? interruptionMessage(kind);
    await this.endCall(reason);
  }

  async endCall(notice?: string): Promise<void> {
    this.#sessionToken += 1;
    this.#turnAttempt += 1;
    this.#startingTurnAttempt = undefined;
    this.#earlyFinishAttempt = undefined;
    this.#deferredReply = undefined;
    this.#active = false;
    this.#muted = false;
    this.#clearTimer();
    this.#abortController?.abort();
    this.#abortController = undefined;
    this.#notice = notice ?? "Call ended. Any accepted agent work continues on your computer.";
    this.#phase = this.#eligible ? "idle" : "hidden";
    this.#emit();
    await this.#safeDiscard();
    try {
      await this.#options.player.stop();
    } catch {
      // Best-effort cleanup.
    }
  }

  /** Clears any temporary recording on relaunch or screen unmount. */
  async cleanupOnRelaunch(): Promise<void> {
    this.#recorderOwned = true;
    await this.#safeDiscard();
  }

  #drainDeferredReply(token: number): void {
    const pending = this.#deferredReply;
    if (
      pending === undefined ||
      token !== this.#sessionToken ||
      !this.#active ||
      this.#phase === "listening" ||
      this.#startingTurnAttempt !== undefined
    ) {
      return;
    }
    this.#deferredReply = undefined;
    void this.speakReply(pending);
  }

  #remainingClips(): number {
    const cutoff = this.#now() - REMOTE_TRANSCRIPTION_BUDGET.windowMs;
    this.#clipTimestamps = this.#clipTimestamps.filter((ts) => ts > cutoff);
    return Math.max(0, REMOTE_TRANSCRIPTION_BUDGET.maximum - this.#clipTimestamps.length);
  }

  async #releaseCaptureOnly(): Promise<void> {
    this.#turnAttempt += 1;
    this.#startingTurnAttempt = undefined;
    this.#earlyFinishAttempt = undefined;
    this.#clearTimer();
    await this.#safeDiscard();
  }

  async #safeDiscard(): Promise<void> {
    if (!this.#recorderOwned) return;
    await this.#forceDiscard();
  }

  async #forceDiscard(): Promise<void> {
    this.#recorderOwned = false;
    try {
      await this.#options.recorder.discard();
    } catch {
      // Best-effort temp file cleanup.
    }
  }

  #clearTimer(): void {
    this.#cancelClipTimer?.();
    this.#cancelClipTimer = undefined;
  }

  #emit(): void {
    this.#options.onChange(this.view());
  }
}

function defaultCreateUtteranceId(counter: number): string {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (typeof randomUuid === "string" && randomUuid.length > 0) {
    return `mob-utt-${randomUuid}`;
  }
  const suffix = Math.random().toString(36).slice(2, 10);
  return `mob-utt-${Date.now().toString(36)}-${String(counter)}-${suffix}`;
}

function defaultStartTimer(ms: number, fire: () => void): () => void {
  const handle = setTimeout(fire, ms);
  return () => clearTimeout(handle);
}

function interruptionMessage(kind: MobileVoiceCallInterruptionKind): string {
  switch (kind) {
    case "background":
      return "Call ended because Octant left the foreground. Start a new call to resume.";
    case "locked":
      return "Call ended because the device locked. Start a new call to resume.";
    case "left-screen":
      return "Call ended when leaving this thread. Accepted work continues on your computer.";
    case "phone-call":
      return "Call ended for an incoming phone call. Start a new call when ready.";
    case "bluetooth-route-changed":
      return "Call stopped after an audio route change to prevent stale capture. Start again to continue.";
    case "host-changed":
      return "Call ended because the paired computer changed.";
    case "access-revoked":
      return "Call ended because paired voice access is no longer available.";
    case "proof-lost":
      return "Call ended because the host connection proof expired. Reconnect to start a new call.";
  }
}
