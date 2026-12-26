import type { MobileSynthesisResult } from "@octant/client-runtime";
import { readAloudPieces } from "@octant/domain";
import { spokenMessage } from "../ui/messageSpeech";
import type { ReadAloudPlayerPort } from "./readAloudPlayerPort";

export type ReadAloudView =
  | { readonly kind: "hidden" }
  | { readonly kind: "idle" }
  | { readonly kind: "loading" | "speaking"; readonly messageKey: string };

export interface ReadAloudOptions {
  readonly player: ReadAloudPlayerPort;
  readonly synthesize: (text: string, signal: AbortSignal) => Promise<MobileSynthesisResult>;
  /** How fast to read, asked as each piece starts so a change is heard at the next one. */
  readonly speed: () => number;
  readonly onChange: (view: ReadAloudView, notice: string | undefined) => void;
}

/**
 * One reply read aloud at a time, on the paired computer's voice. The reply's
 * spoken words go in pieces one request accepts; the next piece is asked for
 * only once the previous one is playing, so a Stop never leaves a stack of
 * requests behind. Stop, or the host no longer being ready, aborts the request
 * in flight and ends the sound.
 */
export class ReadAloud {
  readonly #options: ReadAloudOptions;
  #ready = false;
  #held = false;
  // Bumped by every stop and every new reply, so a late answer for an
  // earlier one is dropped instead of played.
  #run = 0;
  #controller: AbortController | undefined;
  #active: { readonly messageKey: string; phase: "loading" | "speaking" } | undefined;
  #notice: string | undefined;
  #shown: { readonly view: ReadAloudView; readonly notice: string | undefined } = {
    view: { kind: "hidden" },
    notice: undefined,
  };

  constructor(options: ReadAloudOptions) {
    this.#options = options;
  }

  view(): ReadAloudView {
    if (this.#active !== undefined) {
      return { kind: this.#active.phase, messageKey: this.#active.messageKey };
    }
    return this.#ready && !this.#held && this.#options.player.available
      ? { kind: "idle" }
      : { kind: "hidden" };
  }

  setReady(ready: boolean): void {
    this.#ready = ready;
    if (!ready) void this.stop();
    else this.#emit();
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
    if (!this.#ready || this.#held || !this.#options.player.available) return;
    const pieces = readAloudPieces(spokenMessage(text));
    const first = pieces[0];
    if (first === undefined) return;
    await this.stop();
    // A hold or the host going not-ready during that stop already stopped
    // this reply before it had a run to check.
    if (!this.#ready || this.#held) return;
    const run = this.#run;
    const controller = new AbortController();
    this.#controller = controller;
    this.#active = { messageKey, phase: "loading" };
    this.#emit();
    const ask = (piece: string) => this.#options.synthesize(piece, controller.signal);
    try {
      let pending = ask(first);
      for (let index = 0; index < pieces.length; index += 1) {
        const result = await pending;
        if (run !== this.#run) return;
        if (result.status === "refused") {
          this.#finish(run, refusalNotice(result));
          return;
        }
        const following = pieces[index + 1];
        let next: ReturnType<typeof ask> | undefined;
        const outcome = await this.#options.player.play(
          result.audio,
          result.mediaType,
          () => {
            if (run !== this.#run) return;
            if (this.#active !== undefined) this.#active.phase = "speaking";
            this.#emit();
            if (following !== undefined) next = ask(following);
          },
          this.#options.speed(),
        );
        if (run !== this.#run) return;
        if (outcome === "failed") {
          this.#finish(run, "The audio could not be played.");
          return;
        }
        if (outcome === "stopped") {
          this.#finish(run, undefined);
          return;
        }
        if (following !== undefined) pending = next ?? ask(following);
      }
      this.#finish(run, undefined);
    } catch {
      this.#finish(run, "The reply could not be read aloud.");
    }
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
      await this.#options.player.stop();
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
  if (refusal.category === "interrupted") return "Reading was interrupted.";
  if (refusal.retryAfterMs === undefined) return refusal.message;
  const minutes = Math.ceil(refusal.retryAfterMs / 60_000);
  const wait = minutes <= 1 ? "a minute" : `${minutes} minutes`;
  return `${refusal.message} You can listen again in about ${wait}.`;
}
