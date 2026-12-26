import type { MobileSynthesisResult } from "@octant/client-runtime";
import { readAloudPieces } from "@octant/domain";
import { spokenMessage } from "../ui/messageSpeech";
import { READ_ALOUD_COPY } from "./readAloudCopy";
import { PiecesAhead } from "./readAloudPieces";
import type { ReadAloudPlayerPort } from "./readAloudPlayerPort";
import { t, tShared } from "../language/translate";

export type ReadAloudView =
  | { readonly kind: "hidden" }
  | { readonly kind: "idle" }
  | { readonly kind: "loading" | "speaking" | "paused"; readonly messageKey: string };

export interface ReadAloudOptions {
  readonly player: ReadAloudPlayerPort;
  readonly synthesize: (text: string, signal: AbortSignal) => Promise<MobileSynthesisResult>;
  /** What the lock screen may call the thread; asked for as a reply starts. */
  readonly title?: () => Promise<string>;
  /** How fast to read, asked as each piece starts so a change is heard at the next one. */
  readonly speed: () => number;
  readonly onChange: (view: ReadAloudView, notice: string | undefined) => void;
}

interface Reading {
  readonly messageKey: string;
  readonly audio: PiecesAhead;
  phase: "loading" | "speaking" | "paused";
  /** The piece being read, once it is heard; -1 until the first is. */
  at: number;
}

/**
 * How many pieces are held beyond the one being read. A piece is some four
 * minutes of speech, so a phone that locks has about a quarter of an hour to
 * read on without its computer, and a Stop leaves little asked for in vain.
 */
const PIECES_AHEAD = 3;

/**
 * One reply read aloud at a time, on the paired computer's voice. The reply's
 * spoken words go in pieces one request accepts, one request at a time, and
 * those after the first only once it is playing. Stop ends the sound and the
 * request in flight. A computer that can no longer be asked does not: what
 * the phone holds is read, and then a notice says why it ended.
 */
export class ReadAloud {
  readonly #player: ReadAloudPlayerPort;
  #options: Omit<ReadAloudOptions, "player">;
  #ready = false;
  #held = false;
  #away = false;
  // Bumped by every stop and every new reply, so a late answer for an
  // earlier one is dropped instead of played.
  #run = 0;
  #controller: AbortController | undefined;
  #active: Reading | undefined;
  #notice: string | undefined;
  #shown: { readonly view: ReadAloudView; readonly notice: string | undefined } = {
    view: { kind: "hidden" },
    notice: undefined,
  };

  constructor(options: ReadAloudOptions) {
    this.#player = options.player;
    this.#options = options;
  }

  /** The screen that shows it now. A reply outlives the one it was started on. */
  bind(options: Omit<ReadAloudOptions, "player">): void {
    this.#options = options;
    options.onChange(this.view(), this.#notice);
  }

  get reading(): boolean {
    return this.#active !== undefined;
  }

  view(): ReadAloudView {
    if (this.#active !== undefined) {
      return { kind: this.#active.phase, messageKey: this.#active.messageKey };
    }
    return this.#ready && !this.#held && this.#player.available
      ? { kind: "idle" }
      : { kind: "hidden" };
  }

  /**
   * Whether the computer reads aloud for this phone. Not being ready takes the
   * offer away; a reply under way goes on with the audio the phone holds, and
   * asks for the rest when the computer is ready again.
   */
  setReady(ready: boolean): void {
    this.#ready = ready;
    const active = this.#active;
    if (ready && active !== undefined && active.at >= 0) {
      active.audio.retryRefused();
      active.audio.reach(active.at, PIECES_AHEAD);
    }
    this.#emit();
  }

  /** The app has left the front, where its lock ends every connection. */
  setAway(away: boolean): void {
    this.#away = away;
  }

  pause(): void {
    if (this.#active?.phase === "speaking") this.#player.pause();
  }

  resume(): void {
    if (this.#active?.phase === "paused") this.#player.resume();
  }

  /**
   * Held while the microphone records, since the speaker shares its one audio
   * session, and while a page covers the thread, which leaves no Stop in
   * sight. A hold stops the reply and offers nothing until it lifts.
   */
  setHeld(held: boolean): void {
    this.#held = held;
    if (held) void this.stop();
    else this.#emit();
  }

  async speak(messageKey: string, text: string): Promise<void> {
    if (!this.#ready || this.#held || !this.#player.available) return;
    const pieces = readAloudPieces(spokenMessage(text));
    if (pieces.length === 0) return;
    await this.stop();
    // A hold or the host going not-ready during that stop already stopped
    // this reply before it had a run to check.
    if (!this.#ready || this.#held) return;
    const run = this.#run;
    const controller = new AbortController();
    this.#controller = controller;
    const audio = new PiecesAhead(pieces, (piece) =>
      this.#options.synthesize(piece, controller.signal),
    );
    const active: Reading = {
      messageKey,
      audio,
      phase: "loading",
      at: -1,
    };
    this.#active = active;
    this.#emit();
    this.#name(run);
    const show = (phase: Reading["phase"]) => {
      if (run !== this.#run) return;
      active.phase = phase;
      this.#emit();
    };
    try {
      for (let index = 0; index < pieces.length; index += 1) {
        const result = await this.#piece(audio, index, () => show("loading"));
        if (run !== this.#run) return;
        if (result.status === "refused") {
          this.#finish(
            run,
            this.#away && result.category !== "rate-limited"
              ? READ_ALOUD_COPY.ranOut
              : refusalNotice(result),
          );
          return;
        }
        const outcome = await this.#player.play(
          result.audio,
          result.mediaType,
          () => {
            if (run !== this.#run) return;
            active.at = index;
            show("speaking");
            audio.reach(index, PIECES_AHEAD);
          },
          this.#options.speed(),
          (paused) => show(paused ? "paused" : "speaking"),
        );
        audio.drop(index);
        if (run !== this.#run) return;
        if (outcome === "failed") {
          this.#finish(run, READ_ALOUD_COPY.notPlayed);
          return;
        }
        if (outcome === "stopped") {
          this.#finish(run, undefined);
          return;
        }
      }
      this.#finish(run, undefined);
    } catch {
      this.#finish(run, READ_ALOUD_COPY.failed);
    }
  }

  /**
   * One piece's audio. One that was refused while it was fetched ahead is asked
   * for once more now that it is needed: the computer may be back.
   */
  async #piece(
    audio: PiecesAhead,
    index: number,
    onWait: () => void,
  ): Promise<MobileSynthesisResult> {
    if (index === 0) return audio.want(index);
    let arrived = false;
    const wanted = audio.want(index).then((result) => {
      arrived = true;
      return result;
    });
    // Said only where there is a wait, so the row does not flicker at each piece.
    await Promise.resolve().then(() => undefined);
    if (!arrived) onWait();
    const result = await wanted;
    if (result.status !== "refused" || result.category === "rate-limited") return result;
    audio.retryRefused();
    return audio.want(index);
  }

  /** The generic name until, and unless, the thread's own may be shown. */
  #name(run: number): void {
    this.#player.name(READ_ALOUD_COPY.lockScreenReply);
    void this.#options.title?.().then(
      (title) => {
        if (run === this.#run) this.#player.name(title);
      },
      () => undefined,
    );
  }

  /** Ends the sound and aborts any request still on its way. */
  async stop(): Promise<void> {
    this.#run += 1;
    this.#controller?.abort();
    this.#controller = undefined;
    this.#active = undefined;
    this.#notice = undefined;
    this.#emit();
    try {
      await this.#player.stop();
    } catch {
      // The player deletes its own file; a failed stop is retried by the next one.
    }
  }

  #finish(run: number, notice: string | undefined): void {
    if (run !== this.#run) return;
    // A request already sent for the next piece would still be admitted and
    // counted against the device's allowance, and would hold its one slot.
    this.#controller?.abort();
    this.#controller = undefined;
    this.#active = undefined;
    this.#notice = notice;
    this.#emit();
    // The lock screen lets go of a reading that has ended.
    void this.#player.stop().catch(() => undefined);
  }

  #emit(): void {
    const view = this.view();
    const shown = this.#shown;
    if (
      view.kind === shown.view.kind &&
      ("messageKey" in view ? view.messageKey : undefined) ===
        ("messageKey" in shown.view ? shown.view.messageKey : undefined) &&
      this.#notice === shown.notice
    ) {
      return;
    }
    this.#shown = { view, notice: this.#notice };
    this.#options.onChange(view, this.#notice);
  }
}

/** The host's refusal, with when to try again if the host said. */
function refusalNotice(refusal: Extract<MobileSynthesisResult, { status: "refused" }>): string {
  if (refusal.category === "interrupted") return READ_ALOUD_COPY.interrupted;
  if (refusal.retryAfterMs === undefined) return refusal.message;
  const minutes = Math.ceil(refusal.retryAfterMs / 60_000);
  const wait = minutes <= 1 ? t("a minute") : t`${minutes} minutes`;
  return t`${tShared(refusal.message)} You can listen again in about ${wait}.`;
}
