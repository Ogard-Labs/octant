import type { Clock } from "./limits.ts";
import type { RelayLoad } from "./relay.ts";

/** How much time one point tells about, and how many are kept: a day. */
const SPAN_MS = 30 * 60 * 1000;
const SPANS = 48;

export interface PulsePoint {
  /** When the half hour began. */
  readonly at: number;
  readonly carriedBytes: number;
  /** The most there were at once. */
  readonly computers: number;
  readonly connections: number;
}

/**
 * How busy the service was in the last day, for the panel to draw. It holds
 * totals for everybody together and in memory alone, so it says nothing about
 * anyone and starts over with the service.
 */
export class Pulse {
  readonly #clock: Clock;
  #points: PulsePoint[] = [];
  #carried = 0;

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  beat({ carriedBytes, computers, connections }: RelayLoad): void {
    const now = this.#clock();
    const at = now - (now % SPAN_MS);
    const more = Math.max(0, carriedBytes - this.#carried);
    this.#carried = carriedBytes;
    const last = this.#points.at(-1);
    const held = last?.at === at ? last : undefined;
    const point = {
      at,
      carriedBytes: (held?.carriedBytes ?? 0) + more,
      computers: Math.max(held?.computers ?? 0, computers),
      connections: Math.max(held?.connections ?? 0, connections),
    };
    if (held !== undefined) this.#points.pop();
    this.#points.push(point);
    this.#points = this.#points.filter((each) => each.at > at - SPANS * SPAN_MS);
  }

  day(): {
    readonly spanMs: number;
    readonly spans: number;
    readonly points: ReadonlyArray<PulsePoint>;
  } {
    return { spanMs: SPAN_MS, spans: SPANS, points: this.#points };
  }
}
