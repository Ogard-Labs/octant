import type { MobileSynthesisResult } from "@octant/client-runtime";

/**
 * A reply's audio, asked for a piece at a time and ahead of the voice. Each
 * piece is asked for once the one before it has arrived, so the computer never
 * holds more than one request, and the first refusal ends the asking.
 */
export class PiecesAhead {
  readonly #answers: Array<Promise<MobileSynthesisResult> | undefined> = [];
  readonly #refused = new Set<number>();

  constructor(
    readonly pieces: ReadonlyArray<string>,
    readonly ask: (text: string) => Promise<MobileSynthesisResult>,
  ) {}

  /** The piece's audio, or the refusal that kept it from this one or one before it. */
  want(index: number): Promise<MobileSynthesisResult> {
    const known = this.#answers[index];
    if (known !== undefined) return known;
    const piece = this.pieces[index] ?? "";
    const before = index === 0 ? undefined : this.#answers[index - 1];
    const answer = (async () => {
      const last = await before;
      const result = last?.status === "refused" ? last : await this.ask(piece);
      if (result.status === "refused") this.#refused.add(index);
      return result;
    })();
    // Whoever plays it hears of a failure; nobody may be waiting for it yet.
    answer.catch(() => undefined);
    this.#answers[index] = answer;
    return answer;
  }

  /** Asks for the pieces after this one, as far ahead as the phone holds them. */
  reach(index: number, ahead: number): void {
    const last = Math.min(this.pieces.length - 1, index + ahead);
    for (let next = index + 1; next <= last; next += 1) void this.want(next);
  }

  /** The computer can be asked again, so what it could not give is asked for afresh. */
  retryRefused(): void {
    for (const index of this.#refused) this.#answers[index] = undefined;
    this.#refused.clear();
  }

  /** Played, and not held on to. */
  drop(index: number): void {
    this.#answers[index] = undefined;
  }
}
