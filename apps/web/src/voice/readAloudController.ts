import { SpeechClientFailure, type SpeechClient } from "@octant/client-runtime/speech-client";
import {
  briefSpokenReply,
  clampReadAloudSpeed,
  readAloudPieces,
  readAloudSentences,
  resolveSystemVoice,
  type ReadAloudMode,
  type ReadAloudTurnOutcome,
  type SavedSystemVoice,
} from "@octant/domain";
import {
  broadcastReadAloudForegroundClaim,
  createReadAloudWindowId,
  READ_ALOUD_BROADCAST_CHANNEL,
  READ_ALOUD_CLAIM_STORAGE_KEY,
  readReadAloudPreferences,
  subscribeReadAloudPreferences,
  writeReadAloudPreferences,
} from "./readAloudPreferences";
import { readSystemVoiceCatalog } from "./systemVoices";

export type ReadAloudVoice = "provider" | "system" | "unavailable" | "none";
export type ReadAloudExpressiveVoice = "ready" | "unavailable" | "unconfigured";
export type ReadAloudTransport = "synthesis" | "expressive";
export type ReadAloudPhase = "idle" | "loading" | "speaking" | "paused";

const EXPRESSIVE_PARAPHRASE_NOTICE = "Expressive playback (may paraphrase)";

export interface ReadAloudCapabilitySnapshot {
  readonly voice: ReadAloudVoice;
  readonly unavailableReason: string | undefined;
  readonly expressiveVoice?: ReadAloudExpressiveVoice | undefined;
  readonly expressiveUnavailableReason?: string | undefined;
  readonly client: SpeechClient | undefined;
  readonly preferredLocale: string | undefined;
}

export interface ReadAloudSpeakRequest {
  readonly sourceId: string;
  readonly originLabel: string;
  readonly text: string;
  readonly outcome?: ReadAloudTurnOutcome | undefined;
  readonly mode?: ReadAloudMode | undefined;
  readonly transport?: ReadAloudTransport | undefined;
  readonly canSwitchMode?: boolean | undefined;
  readonly voiceOverride?: SavedSystemVoice | undefined;
  readonly onReturn?: (() => void) | undefined;
  readonly capability: ReadAloudCapabilitySnapshot;
}

export interface ReadAloudSnapshot {
  readonly phase: ReadAloudPhase;
  readonly sourceId: string | undefined;
  readonly originLabel: string | undefined;
  readonly canReturn: boolean;
  readonly engine: "provider" | "expressive" | "system" | undefined;
  readonly mode: ReadAloudMode;
  readonly canSwitchMode: boolean;
  readonly speed: number;
  readonly segmentIndex: number;
  readonly segmentCount: number;
  readonly notice: string | undefined;
  readonly error: string | undefined;
  readonly errorSourceId: string | undefined;
}

interface ProviderSession {
  readonly engine: "provider";
  readonly transport: ReadAloudTransport;
  readonly runId: number;
  readonly sourceId: string;
  readonly originLabel: string;
  readonly rawText: string;
  readonly outcome: ReadAloudTurnOutcome | undefined;
  readonly mode: ReadAloudMode;
  readonly canSwitchMode: boolean;
  readonly onReturn: (() => void) | undefined;
  readonly capability: ReadAloudCapabilitySnapshot;
  readonly client: SpeechClient;
  readonly pieces: ReadonlyArray<string>;
  readonly abortController: AbortController;
  readonly buffered: Map<number, Blob>;
  readonly inFlight: Map<number, Promise<Blob>>;
  index: number;
  pausedWhileLoading: boolean;
  currentAudio: { readonly element: HTMLAudioElement; readonly url: string } | undefined;
}

interface SystemSession {
  readonly engine: "system";
  readonly runId: number;
  readonly sourceId: string;
  readonly originLabel: string;
  readonly rawText: string;
  readonly outcome: ReadAloudTurnOutcome | undefined;
  readonly mode: ReadAloudMode;
  readonly canSwitchMode: boolean;
  readonly voiceOverride: SavedSystemVoice | undefined;
  readonly onReturn: (() => void) | undefined;
  readonly capability: ReadAloudCapabilitySnapshot;
  readonly sentences: ReadonlyArray<string>;
  index: number;
  utteranceToken: number;
}

type ActiveSession = ProviderSession | SystemSession;

/**
 * Single foreground playback owner for one Octant window, coordinated across
 * windows so two speakers never talk over each other.
 *
 * - Provider playback fetches piece 0 immediately, prefetches at most one
 *   piece ahead while speaking, pauses and resumes the buffered audio with
 *   zero extra synthesis calls, and aborts all in-flight fetches plus revokes
 *   every blob URL on Stop.
 * - System speech speaks sentence-by-sentence using verified local voices when
 *   available, never labelling a network voice as local, and resumes cleanly
 *   from the current sentence boundary with explicit disclosure when paused.
 * - Dictation, a new selection, or another window taking ownership immediately
 *   silences active playback.
 */
export class ReadAloudController {
  readonly #windowId: string;
  readonly #listeners = new Set<() => void>();
  readonly #objectUrls = new Set<string>();
  #channel: BroadcastChannel | undefined;
  #unsubscribePrefs: (() => void) | undefined;
  #onStorageClaim: ((event: StorageEvent) => void) | undefined;
  #runId = 0;
  #session: ActiveSession | undefined;
  #snapshot: ReadAloudSnapshot;

  constructor(windowId: string = createReadAloudWindowId()) {
    this.#windowId = windowId;
    const prefs = readReadAloudPreferences();
    this.#snapshot = {
      phase: "idle",
      sourceId: undefined,
      originLabel: undefined,
      canReturn: false,
      engine: undefined,
      mode: prefs.mode,
      canSwitchMode: false,
      speed: prefs.speed,
      segmentIndex: 0,
      segmentCount: 0,
      notice: undefined,
      error: undefined,
      errorSourceId: undefined,
    };

    if (typeof window !== "undefined") {
      this.#unsubscribePrefs = subscribeReadAloudPreferences(() => {
        const next = readReadAloudPreferences();
        if (
          next.speed !== this.#snapshot.speed ||
          (this.#session === undefined && next.mode !== this.#snapshot.mode)
        ) {
          this.#applyExternalPreferences(next.speed, next.mode);
        }
      });

      if (typeof BroadcastChannel === "function") {
        try {
          const channel = new BroadcastChannel(READ_ALOUD_BROADCAST_CHANNEL);
          channel.onmessage = (event: MessageEvent<unknown>) => {
            const data = event.data as {
              readonly type?: string;
              readonly windowId?: string;
            } | null;
            if (data?.type === "claim" && data.windowId !== this.#windowId) {
              this.stop();
            }
          };
          this.#channel = channel;
        } catch {
          this.#channel = undefined;
        }
      }

      this.#onStorageClaim = (event: StorageEvent) => {
        if (event.key !== READ_ALOUD_CLAIM_STORAGE_KEY || event.newValue === null) return;
        const owner = event.newValue.split(":")[0];
        if (owner !== undefined && owner.length > 0 && owner !== this.#windowId) {
          this.stop();
        }
      };
      window.addEventListener("storage", this.#onStorageClaim);
    }
  }

  snapshot = (): ReadAloudSnapshot => this.#snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  dispose(): void {
    this.stop();
    this.#unsubscribePrefs?.();
    this.#unsubscribePrefs = undefined;
    if (this.#channel !== undefined) {
      try {
        this.#channel.close();
      } catch {
        // Ignore channel close errors on teardown.
      }
      this.#channel = undefined;
    }
    if (this.#onStorageClaim !== undefined && typeof window !== "undefined") {
      window.removeEventListener("storage", this.#onStorageClaim);
      this.#onStorageClaim = undefined;
    }
  }

  /** Silences active playback when dictation, a call, or another foreground source takes over. */
  silenceForTakeover(): void {
    this.stop();
    this.#claimForegroundAcrossWindows();
  }

  /** Returns to the thread or panel that started the active playback, when provided. */
  returnToOrigin(): void {
    this.#session?.onReturn?.();
  }

  /** Clears a visible playback failure for the given reply source (or any source). */
  clearError(sourceId?: string): void {
    if (this.#snapshot.error === undefined) return;
    if (sourceId !== undefined && this.#snapshot.errorSourceId !== sourceId) return;
    this.#setSnapshot({
      ...this.#snapshot,
      error: undefined,
      errorSourceId: undefined,
    });
  }

  /** Stops playback, cancels in-flight synthesis/prefetch, and revokes every blob URL. */
  stop(): void {
    const hadSession = this.#session !== undefined;
    const hadSystem = this.#session?.engine === "system";
    this.#runId += 1;
    this.#teardownSession(this.#session, hadSystem);
    this.#session = undefined;
    if (hadSession || this.#snapshot.phase !== "idle" || this.#snapshot.notice !== undefined) {
      this.#setSnapshot({
        ...this.#snapshot,
        phase: "idle",
        sourceId: undefined,
        originLabel: undefined,
        canReturn: false,
        engine: undefined,
        canSwitchMode: false,
        segmentIndex: 0,
        segmentCount: 0,
        notice: undefined,
      });
    }
  }

  pause(): void {
    const session = this.#session;
    if (session === undefined) return;
    if (this.#snapshot.phase !== "speaking" && this.#snapshot.phase !== "loading") return;

    if (session.engine === "provider") {
      if (this.#snapshot.phase === "loading") {
        session.pausedWhileLoading = true;
      } else if (session.currentAudio !== undefined) {
        session.currentAudio.element.pause();
      }
      this.#setSnapshot({ ...this.#snapshot, phase: "paused" });
      return;
    }

    // Native speech engines lack reliable cross-platform pause/resume; cancel
    // cleanly while preserving the current sentence index for clean restart.
    session.utteranceToken += 1;
    cancelSystemSpeech();
    this.#setSnapshot({ ...this.#snapshot, phase: "paused" });
  }

  resume(): void {
    const session = this.#session;
    if (session === undefined || this.#snapshot.phase !== "paused") return;
    this.#claimForegroundAcrossWindows();

    if (session.engine === "provider") {
      if (session.pausedWhileLoading) {
        session.pausedWhileLoading = false;
        const ready = session.buffered.get(session.index);
        if (ready !== undefined) {
          this.#playProviderPiece(session, session.index, ready);
        } else {
          this.#setSnapshot({ ...this.#snapshot, phase: "loading" });
        }
        return;
      }
      const active = session.currentAudio;
      if (active !== undefined) {
        active.element.playbackRate = this.#snapshot.speed;
        this.#setSnapshot({
          ...this.#snapshot,
          phase: "speaking",
          error: undefined,
          errorSourceId: undefined,
        });
        this.#prefetchNextProviderPiece(session);
        active.element.play().catch(() => {
          if (session.runId !== this.#runId) return;
          this.#failSession(
            session.sourceId,
            "Couldn't resume the audio. Check this computer's sound output.",
          );
        });
        return;
      }
      const ready = session.buffered.get(session.index);
      if (ready !== undefined) {
        this.#playProviderPiece(session, session.index, ready);
      } else {
        this.#setSnapshot({ ...this.#snapshot, phase: "loading" });
        void this.#loadAndPlayProviderPiece(session, session.index);
      }
      return;
    }

    // System speech resumes cleanly from the start of the current sentence and
    // discloses that boundary so the person knows why the sentence restarted.
    const sentenceRestartNotice = "Resumed from the start of the current sentence.";
    this.#setSnapshot({
      ...this.#snapshot,
      phase: "speaking",
      notice: sentenceRestartNotice,
      error: undefined,
      errorSourceId: undefined,
    });
    this.#speakSystemSentence(session, session.index);
  }

  setSpeed(speed: number): void {
    const clamped = clampReadAloudSpeed(speed);
    writeReadAloudPreferences({ speed: clamped });
    this.#applySpeed(clamped);
  }

  setMode(mode: ReadAloudMode): void {
    const normalized: ReadAloudMode = mode === "brief" ? "brief" : "full";
    writeReadAloudPreferences({ mode: normalized });
    const session = this.#session;
    if (session === undefined || !session.canSwitchMode) {
      if (this.#snapshot.mode !== normalized) {
        this.#setSnapshot({ ...this.#snapshot, mode: normalized });
      }
      return;
    }
    if (session.mode === normalized) return;
    void this.speak({
      sourceId: session.sourceId,
      originLabel: session.originLabel,
      text: session.rawText,
      outcome: session.outcome,
      mode: normalized,
      ...(session.engine === "provider" ? { transport: session.transport } : {}),
      canSwitchMode: session.canSwitchMode,
      ...(session.engine === "system" && session.voiceOverride !== undefined
        ? { voiceOverride: session.voiceOverride }
        : {}),
      onReturn: session.onReturn,
      capability: session.capability,
    });
  }

  async speak(request: ReadAloudSpeakRequest): Promise<void> {
    const rawText = request.text.trim();
    if (rawText.length === 0) return;

    const wasSystem = this.#session?.engine === "system";
    const runId = ++this.#runId;
    this.#teardownSession(this.#session, wasSystem);
    this.#session = undefined;

    const prefs = readReadAloudPreferences();
    const speed = prefs.speed;
    const mode: ReadAloudMode = request.mode ?? prefs.mode;
    const canSwitchMode = request.canSwitchMode !== false;

    if (request.transport === "expressive") {
      if (request.capability.expressiveVoice === "unavailable") {
        this.#setSnapshot({
          ...this.#snapshot,
          phase: "idle",
          sourceId: undefined,
          originLabel: undefined,
          canReturn: false,
          engine: undefined,
          mode,
          canSwitchMode: false,
          speed,
          segmentIndex: 0,
          segmentCount: 0,
          notice: undefined,
          error:
            request.capability.expressiveUnavailableReason ??
            "Expressive playback is unavailable. Check Settings › Voice, images & video.",
          errorSourceId: request.sourceId,
        });
        return;
      }
      if (
        request.capability.expressiveVoice !== "ready" ||
        request.capability.client?.synthesizeExpressive === undefined
      ) {
        this.#setSnapshot({
          ...this.#snapshot,
          phase: "idle",
          sourceId: undefined,
          originLabel: undefined,
          canReturn: false,
          engine: undefined,
          mode,
          canSwitchMode: false,
          speed,
          segmentIndex: 0,
          segmentCount: 0,
          notice: undefined,
          error: undefined,
          errorSourceId: undefined,
        });
        return;
      }
      const spokenText =
        mode === "brief" ? briefSpokenReply(rawText, { outcome: request.outcome }) : rawText;
      if (spokenText.trim().length === 0) return;
      const pieces = readAloudPieces(spokenText);
      if (pieces.length === 0) return;
      this.#claimForegroundAcrossWindows();
      const session: ProviderSession = {
        engine: "provider",
        transport: "expressive",
        runId,
        sourceId: request.sourceId,
        originLabel: request.originLabel,
        rawText,
        outcome: request.outcome,
        mode,
        canSwitchMode,
        onReturn: request.onReturn,
        capability: request.capability,
        client: request.capability.client,
        pieces,
        abortController: new AbortController(),
        buffered: new Map(),
        inFlight: new Map(),
        index: 0,
        pausedWhileLoading: false,
        currentAudio: undefined,
      };
      this.#session = session;
      this.#setSnapshot({
        phase: "loading",
        sourceId: session.sourceId,
        originLabel: session.originLabel,
        canReturn: session.onReturn !== undefined,
        engine: "expressive",
        mode,
        canSwitchMode,
        speed,
        segmentIndex: 0,
        segmentCount: pieces.length,
        notice: EXPRESSIVE_PARAPHRASE_NOTICE,
        error: undefined,
        errorSourceId: undefined,
      });
      await this.#loadAndPlayProviderPiece(session, 0);
      return;
    }

    if (request.capability.voice === "unavailable") {
      this.#setSnapshot({
        ...this.#snapshot,
        phase: "idle",
        sourceId: undefined,
        originLabel: undefined,
        canReturn: false,
        engine: undefined,
        mode,
        canSwitchMode: false,
        speed,
        segmentIndex: 0,
        segmentCount: 0,
        notice: undefined,
        error:
          request.capability.unavailableReason ??
          "The saved voice is unavailable. Choose another voice in Settings › Voice, images & video.",
        errorSourceId: request.sourceId,
      });
      return;
    }

    if (request.capability.voice === "none") {
      this.#setSnapshot({
        ...this.#snapshot,
        phase: "idle",
        sourceId: undefined,
        originLabel: undefined,
        canReturn: false,
        engine: undefined,
        mode,
        canSwitchMode: false,
        speed,
        segmentIndex: 0,
        segmentCount: 0,
        notice: undefined,
        error: undefined,
        errorSourceId: undefined,
      });
      return;
    }

    const spokenText =
      mode === "brief" ? briefSpokenReply(rawText, { outcome: request.outcome }) : rawText;
    if (spokenText.trim().length === 0) return;

    this.#claimForegroundAcrossWindows();

    if (request.capability.voice === "provider" && request.capability.client !== undefined) {
      const pieces = readAloudPieces(spokenText);
      if (pieces.length === 0) return;
      const session: ProviderSession = {
        engine: "provider",
        transport: "synthesis",
        runId,
        sourceId: request.sourceId,
        originLabel: request.originLabel,
        rawText,
        outcome: request.outcome,
        mode,
        canSwitchMode,
        onReturn: request.onReturn,
        capability: request.capability,
        client: request.capability.client,
        pieces,
        abortController: new AbortController(),
        buffered: new Map(),
        inFlight: new Map(),
        index: 0,
        pausedWhileLoading: false,
        currentAudio: undefined,
      };
      this.#session = session;
      this.#setSnapshot({
        phase: "loading",
        sourceId: session.sourceId,
        originLabel: session.originLabel,
        canReturn: session.onReturn !== undefined,
        engine: "provider",
        mode,
        canSwitchMode,
        speed,
        segmentIndex: 0,
        segmentCount: pieces.length,
        notice: undefined,
        error: undefined,
        errorSourceId: undefined,
      });
      await this.#loadAndPlayProviderPiece(session, 0);
      return;
    }

    if (request.capability.voice === "system") {
      const sentences = readAloudSentences(spokenText);
      if (sentences.length === 0) return;
      const catalog = readSystemVoiceCatalog();
      const locale =
        request.capability.preferredLocale ??
        (typeof navigator === "undefined" ? undefined : navigator.language);
      const savedVoice = request.voiceOverride ?? prefs.systemVoice;
      const resolution = resolveSystemVoice(catalog.descriptors, savedVoice, locale);
      const notice =
        resolution.status === "missing" && catalog.loaded ? resolution.notice : undefined;

      const session: SystemSession = {
        engine: "system",
        runId,
        sourceId: request.sourceId,
        originLabel: request.originLabel,
        rawText,
        outcome: request.outcome,
        mode,
        canSwitchMode,
        voiceOverride: request.voiceOverride,
        onReturn: request.onReturn,
        capability: request.capability,
        sentences,
        index: 0,
        utteranceToken: 0,
      };
      this.#session = session;
      this.#setSnapshot({
        phase: "speaking",
        sourceId: session.sourceId,
        originLabel: session.originLabel,
        canReturn: session.onReturn !== undefined,
        engine: "system",
        mode,
        canSwitchMode,
        speed,
        segmentIndex: 0,
        segmentCount: sentences.length,
        notice,
        error: undefined,
        errorSourceId: undefined,
      });
      this.#speakSystemSentence(session, 0);
    }
  }

  #applyExternalPreferences(speed: number, mode: ReadAloudMode): void {
    this.#applySpeed(speed);
    if (this.#session === undefined && this.#snapshot.mode !== mode) {
      this.#setSnapshot({ ...this.#snapshot, mode });
    }
  }

  #applySpeed(speed: number): void {
    const session = this.#session;
    const prevSpeed = this.#snapshot.speed;
    if (session === undefined) {
      if (prevSpeed !== speed) this.#setSnapshot({ ...this.#snapshot, speed });
      return;
    }
    this.#setSnapshot({ ...this.#snapshot, speed });
    if (session.engine === "provider") {
      if (session.currentAudio !== undefined) {
        session.currentAudio.element.playbackRate = speed;
      }
      return;
    }
    if (this.#snapshot.phase === "speaking" && prevSpeed !== speed) {
      session.utteranceToken += 1;
      cancelSystemSpeech();
      this.#speakSystemSentence(session, session.index);
    }
  }

  #fetchProviderPiece(session: ProviderSession, index: number): Promise<Blob> {
    const cached = session.buffered.get(index);
    if (cached !== undefined) return Promise.resolve(cached);
    const existing = session.inFlight.get(index);
    if (existing !== undefined) return existing;
    const piece = session.pieces[index] ?? "";
    const requestPromise =
      session.transport === "expressive"
        ? session.client.synthesizeExpressive !== undefined
          ? session.client.synthesizeExpressive({
              text: piece,
              signal: session.abortController.signal,
            })
          : Promise.reject(
              new SpeechClientFailure({
                message: "Expressive playback is unavailable.",
                status: 0,
                category: "unavailable",
              }),
            )
        : session.client.synthesize({ text: piece, signal: session.abortController.signal });
    const promise = requestPromise
      .then((result) => {
        session.inFlight.delete(index);
        if (session.runId === this.#runId) {
          session.buffered.set(index, result.bytes);
        }
        return result.bytes;
      })
      .catch((error: unknown) => {
        session.inFlight.delete(index);
        throw error;
      });
    // Prevent unhandled rejections if Stop aborts a prefetched piece.
    promise.catch(() => undefined);
    session.inFlight.set(index, promise);
    return promise;
  }

  #prefetchNextProviderPiece(session: ProviderSession): void {
    // Expressive Realtime playback stays strictly one piece at a time so Stop
    // never pays for an unplayed prefetched response.
    if (session.transport === "expressive") return;
    if (session.runId !== this.#runId || this.#snapshot.phase !== "speaking") return;
    const nextIndex = session.index + 1;
    if (nextIndex >= session.pieces.length) return;
    if (session.buffered.has(nextIndex) || session.inFlight.has(nextIndex)) return;
    void this.#fetchProviderPiece(session, nextIndex);
  }

  async #loadAndPlayProviderPiece(session: ProviderSession, index: number): Promise<void> {
    try {
      const bytes = await this.#fetchProviderPiece(session, index);
      if (session.runId !== this.#runId) return;
      if (session.pausedWhileLoading) {
        // Stay paused with the first piece buffered so Resume makes zero extra requests.
        this.#setSnapshot({ ...this.#snapshot, phase: "paused", segmentIndex: index });
        return;
      }
      this.#playProviderPiece(session, index, bytes);
    } catch (failure) {
      if (session.runId !== this.#runId || session.abortController.signal.aborted) return;
      const message =
        failure instanceof SpeechClientFailure ? failure.message : "Couldn't read the reply aloud.";
      this.#failSession(session.sourceId, message);
    }
  }

  #playProviderPiece(session: ProviderSession, index: number, bytes: Blob): void {
    if (session.runId !== this.#runId) return;
    if (typeof Audio === "undefined") {
      this.#failSession(
        session.sourceId,
        "Couldn't play the audio. Audio playback is unavailable in this window.",
      );
      return;
    }

    const url = URL.createObjectURL(bytes);
    this.#objectUrls.add(url);
    const element = new Audio(url);
    element.playbackRate = this.#snapshot.speed;
    const entry = { element, url };
    session.currentAudio = entry;
    session.index = index;

    const releaseAudio = () => {
      if (session.currentAudio === entry) session.currentAudio = undefined;
      this.#revokeUrl(url);
    };

    element.addEventListener("ended", () => {
      releaseAudio();
      session.buffered.delete(index);
      if (session.runId !== this.#runId) return;
      const nextIndex = index + 1;
      if (nextIndex >= session.pieces.length) {
        this.#finishSession(session);
        return;
      }
      session.index = nextIndex;
      const nextBuffered = session.buffered.get(nextIndex);
      if (nextBuffered !== undefined) {
        this.#playProviderPiece(session, nextIndex, nextBuffered);
      } else {
        this.#setSnapshot({ ...this.#snapshot, phase: "loading", segmentIndex: nextIndex });
        void this.#loadAndPlayProviderPiece(session, nextIndex);
      }
    });

    element.addEventListener("error", () => {
      releaseAudio();
      if (session.runId !== this.#runId) return;
      this.#failSession(
        session.sourceId,
        "Couldn't play the audio. Check this computer's sound output.",
      );
    });

    this.#setSnapshot({
      ...this.#snapshot,
      phase: "speaking",
      segmentIndex: index,
      error: undefined,
      errorSourceId: undefined,
    });
    this.#prefetchNextProviderPiece(session);

    element.play().catch(() => {
      releaseAudio();
      if (session.runId !== this.#runId) return;
      this.#failSession(
        session.sourceId,
        "Couldn't play the audio. Check this computer's sound output.",
      );
    });
  }

  #speakSystemSentence(session: SystemSession, index: number): void {
    if (session.runId !== this.#runId) return;
    if (
      typeof window === "undefined" ||
      !("speechSynthesis" in window) ||
      typeof SpeechSynthesisUtterance === "undefined"
    ) {
      this.#failSession(session.sourceId, "This computer's voice is unavailable.");
      return;
    }
    const sentence = session.sentences[index];
    if (sentence === undefined) {
      this.#finishSession(session);
      return;
    }

    session.index = index;
    const token = ++session.utteranceToken;
    const utterance = new SpeechSynthesisUtterance(sentence);
    utterance.rate = this.#snapshot.speed;

    const catalog = readSystemVoiceCatalog();
    const prefs = readReadAloudPreferences();
    const locale =
      session.capability.preferredLocale ??
      (typeof navigator === "undefined" ? undefined : navigator.language);
    const resolution = resolveSystemVoice(
      catalog.descriptors,
      session.voiceOverride ?? prefs.systemVoice,
      locale,
    );
    const resolvedDescriptor =
      resolution.status === "matched"
        ? resolution.voice
        : resolution.status === "missing"
          ? resolution.fallback
          : resolution.voice;
    if (resolvedDescriptor !== undefined) {
      const nativeVoice = catalog.nativeByUri.get(resolvedDescriptor.voiceURI);
      if (nativeVoice !== undefined) {
        utterance.voice = nativeVoice;
      }
      if (resolvedDescriptor.lang.length > 0) {
        utterance.lang = resolvedDescriptor.lang;
      }
    }

    utterance.addEventListener("end", () => {
      if (session.runId !== this.#runId || session.utteranceToken !== token) return;
      if (this.#snapshot.phase !== "speaking") return;
      const nextIndex = index + 1;
      if (nextIndex >= session.sentences.length) {
        this.#finishSession(session);
        return;
      }
      this.#setSnapshot({ ...this.#snapshot, segmentIndex: nextIndex });
      this.#speakSystemSentence(session, nextIndex);
    });

    utterance.addEventListener("error", () => {
      if (session.runId !== this.#runId || session.utteranceToken !== token) return;
      this.#failSession(session.sourceId, "This computer's voice could not read the reply.");
    });

    this.#setSnapshot({ ...this.#snapshot, phase: "speaking", segmentIndex: index });
    window.speechSynthesis.speak(utterance);
  }

  #finishSession(session: ActiveSession): void {
    if (session.runId !== this.#runId) return;
    this.#teardownSession(session, false);
    this.#session = undefined;
    this.#setSnapshot({
      ...this.#snapshot,
      phase: "idle",
      sourceId: undefined,
      originLabel: undefined,
      canReturn: false,
      engine: undefined,
      canSwitchMode: false,
      segmentIndex: 0,
      segmentCount: 0,
      notice: undefined,
    });
  }

  #failSession(sourceId: string, message: string): void {
    const wasSystem = this.#session?.engine === "system";
    this.#runId += 1;
    this.#teardownSession(this.#session, wasSystem);
    this.#session = undefined;
    this.#setSnapshot({
      ...this.#snapshot,
      phase: "idle",
      sourceId: undefined,
      originLabel: undefined,
      canReturn: false,
      engine: undefined,
      canSwitchMode: false,
      segmentIndex: 0,
      segmentCount: 0,
      notice: undefined,
      error: message,
      errorSourceId: sourceId,
    });
  }

  #teardownSession(session: ActiveSession | undefined, cancelSystem: boolean): void {
    if (session !== undefined) {
      if (session.engine === "provider") {
        session.abortController.abort();
        if (session.currentAudio !== undefined) {
          session.currentAudio.element.pause();
          this.#revokeUrl(session.currentAudio.url);
          session.currentAudio = undefined;
        }
        session.buffered.clear();
        session.inFlight.clear();
      } else {
        session.utteranceToken += 1;
      }
    }
    for (const url of this.#objectUrls) {
      this.#revokeUrl(url);
    }
    if (cancelSystem) cancelSystemSpeech();
  }

  #revokeUrl(url: string): void {
    if (!this.#objectUrls.has(url)) return;
    this.#objectUrls.delete(url);
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore revoke errors in stripped test environments.
    }
  }

  #claimForegroundAcrossWindows(): void {
    broadcastReadAloudForegroundClaim(this.#windowId, this.#channel);
  }

  #setSnapshot(next: ReadAloudSnapshot): void {
    this.#snapshot = next;
    for (const listener of this.#listeners) listener();
  }
}

function cancelSystemSpeech(): void {
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore cancel errors if speech synthesis is unavailable.
    }
  }
}
