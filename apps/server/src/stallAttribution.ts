/**
 * What the host was doing when its event loop stalled. A fixed-size ring holds
 * recent spans of work that runs synchronously (database statements,
 * projection applies, garbage collection) so the stall detector can split a
 * stall into categories. Routes are recorded too, but only to be named as in
 * flight: a route is asynchronous, so overlapping a stall does not mean it held
 * the loop, and it is never counted as the cause.
 */

export type StallSpanKind = "sql" | "projection" | "gc" | "route";

/** A shorter span cannot explain a stall, and recording it would churn the ring. */
export const MIN_STALL_SPAN_MS = 5;
const RING_SIZE = 512;
const MAX_ROUTES_NAMED = 3;

/** Category milliseconds since the previous host-health sample; numbers only. */
export interface StallWindow {
  readonly sqlMs: number;
  readonly projectionMs: number;
  readonly gcMs: number;
  readonly unattributedMs: number;
}

export interface StallSplit extends StallWindow {
  readonly topStatement: string | undefined;
  readonly topProjection: string | undefined;
  readonly routesInFlight: ReadonlyArray<string>;
}

// Sync categories in the order that wins an overlap, innermost first: a
// collection pause is set off by allocation inside a running statement or
// projection apply, so it nests in them, and a statement runs inside an apply.
const SYNC_KINDS: ReadonlyArray<StallSpanKind> = ["gc", "sql", "projection"];

export class StallAttribution {
  // Preallocated parallel arrays: recording a span assigns, never allocates.
  readonly #kinds: StallSpanKind[] = new Array<StallSpanKind>(RING_SIZE).fill("sql");
  readonly #starts = new Float64Array(RING_SIZE);
  readonly #ends = new Float64Array(RING_SIZE);
  readonly #labels: string[] = new Array<string>(RING_SIZE).fill("");
  #next = 0;
  #filled = 0;
  // Routes that started and have not answered: a route waiting on I/O when a
  // stall is detected has no finished span yet, and is still in flight.
  readonly #activeRoutes = new Map<
    number,
    { readonly startMs: number; readonly label: () => string }
  >();
  #nextRouteId = 0;
  #windowSqlMs = 0;
  #windowProjectionMs = 0;
  #windowGcMs = 0;
  #windowUnattributedMs = 0;

  recordSpan(kind: StallSpanKind, startMs: number, endMs: number, label: string): void {
    if (endMs - startMs < MIN_STALL_SPAN_MS) return;
    this.#kinds[this.#next] = kind;
    this.#starts[this.#next] = startMs;
    this.#ends[this.#next] = endMs;
    this.#labels[this.#next] = label;
    this.#next = (this.#next + 1) % RING_SIZE;
    if (this.#filled < RING_SIZE) this.#filled += 1;
  }

  /**
   * Names a route as in flight from `startMs` until the returned function runs
   * with its end, which records its span. The label is built only when a stall
   * or a long span needs it, since most requests are short.
   */
  routeStarted(startMs: number, label: () => string): (endMs: number) => void {
    const id = this.#nextRouteId;
    this.#nextRouteId += 1;
    this.#activeRoutes.set(id, { startMs, label });
    return (endMs) => {
      if (!this.#activeRoutes.delete(id)) return;
      if (endMs - startMs >= MIN_STALL_SPAN_MS) this.recordSpan("route", startMs, endMs, label());
    };
  }

  /**
   * Splits the stall between `fromMs` and `toMs` and adds it to the window the
   * next host-health sample takes. Where spans nest, the innermost named cause
   * wins and no millisecond is counted twice.
   */
  attribute(fromMs: number, toMs: number): StallSplit {
    const totalMs = Math.max(0, toMs - fromMs);
    const spans: Array<{ kind: StallSpanKind; start: number; end: number; label: string }> = [];
    for (let index = 0; index < this.#filled; index += 1) {
      const kind = this.#kinds[index];
      const start = Math.max(fromMs, this.#starts[index] ?? 0);
      const end = Math.min(toMs, this.#ends[index] ?? 0);
      if (kind === undefined || end <= start) continue;
      spans.push({ kind, start, end, label: this.#labels[index] ?? "" });
    }
    const sync = spans.filter((span) => span.kind !== "route");
    const points = [...new Set(sync.flatMap((span) => [span.start, span.end]))].sort(
      (left, right) => left - right,
    );
    const byKind = new Map<StallSpanKind, number>();
    const byLabel = new Map<string, number>();
    for (let index = 0; index + 1 < points.length; index += 1) {
      const start = points[index] ?? 0;
      const end = points[index + 1] ?? 0;
      const covering = sync.filter((span) => span.start <= start && span.end >= end);
      for (const kind of SYNC_KINDS) {
        // The shortest span of the winning kind is the innermost one.
        const winners = covering.filter((span) => span.kind === kind);
        const winner = winners.reduce<(typeof winners)[number] | undefined>(
          (best, span) =>
            best === undefined || span.end - span.start < best.end - best.start ? span : best,
          undefined,
        );
        if (winner === undefined) continue;
        byKind.set(kind, (byKind.get(kind) ?? 0) + (end - start));
        const key = `${kind}\u0000${winner.label}`;
        byLabel.set(key, (byLabel.get(key) ?? 0) + (end - start));
        break;
      }
    }
    const sqlMs = byKind.get("sql") ?? 0;
    const projectionMs = byKind.get("projection") ?? 0;
    const gcMs = byKind.get("gc") ?? 0;
    const unattributedMs = Math.max(0, totalMs - sqlMs - projectionMs - gcMs);
    this.#windowSqlMs += sqlMs;
    this.#windowProjectionMs += projectionMs;
    this.#windowGcMs += gcMs;
    this.#windowUnattributedMs += unattributedMs;
    const top = (kind: StallSpanKind): string | undefined => {
      let best: string | undefined;
      let bestMs = 0;
      for (const [key, ms] of byLabel) {
        if (key.startsWith(`${kind}\u0000`) && ms > bestMs) {
          best = key.slice(kind.length + 1);
          bestMs = ms;
        }
      }
      return best;
    };
    const activeRoutes = [...this.#activeRoutes.values()]
      .filter((route) => route.startMs < toMs)
      .map((route) => route.label());
    const routes = [
      ...new Set([
        ...activeRoutes,
        ...spans.filter((span) => span.kind === "route").map((span) => span.label),
      ]),
    ].slice(0, MAX_ROUTES_NAMED);
    return {
      sqlMs,
      projectionMs,
      gcMs,
      unattributedMs,
      topStatement: top("sql"),
      topProjection: top("projection"),
      routesInFlight: routes,
    };
  }

  /** The split since the previous call, then starts a new window. */
  takeWindow(): StallWindow {
    const window = {
      sqlMs: Math.round(this.#windowSqlMs),
      projectionMs: Math.round(this.#windowProjectionMs),
      gcMs: Math.round(this.#windowGcMs),
      unattributedMs: Math.round(this.#windowUnattributedMs),
    };
    this.#windowSqlMs = 0;
    this.#windowProjectionMs = 0;
    this.#windowGcMs = 0;
    this.#windowUnattributedMs = 0;
    return window;
  }
}

export function createStallAttribution(): StallAttribution {
  return new StallAttribution();
}

/** The host's one ring, written by the database, journal and route wiring. */
export const stallAttribution = createStallAttribution();

/**
 * Records collection pauses where the runtime reports them. Node's performance
 * timeline carries `gc` entries; Bun does not, so there a collection pause stays
 * unattributed. Returns a function that stops observing.
 */
export function observeGarbageCollection(target: StallAttribution): () => void {
  try {
    if (!PerformanceObserver.supportedEntryTypes.includes("gc")) return () => undefined;
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        target.recordSpan("gc", entry.startTime, entry.startTime + entry.duration, "gc");
      }
    });
    observer.observe({ entryTypes: ["gc"] });
    return () => observer.disconnect();
  } catch {
    return () => undefined;
  }
}
