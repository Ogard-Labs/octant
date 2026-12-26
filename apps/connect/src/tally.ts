import type { Clock } from "./limits.ts";

const HOUR = 60 * 60 * 1000;
const HOURS = 24;
const ACCOUNTS_REMEMBERED = 2_000;
const PROBLEMS_REMEMBERED = 20;

/** Each thing somebody can run into here, by what they met. */
export const TALLIED = [
  "network-waits",
  "silent-ended",
  "gave-up-place",
  "too-many-connections",
  "asks-too-often",
  "slowed",
  "memory-full",
  "no-place-to-sign-up",
  "sign-up-mail-held",
  "mail-failed",
] as const;
export type Tallied = (typeof TALLIED)[number];

interface Hour {
  readonly hour: number;
  readonly counts: Map<Tallied, number>;
  readonly byAccount: Map<string, number>;
}

export interface TallyCount {
  readonly what: Tallied;
  readonly count: number;
  readonly lastAt: number;
}

/**
 * How often a limit was met in the last day, and what went wrong here. All of
 * it is in memory and none of it says from where: it is for whoever runs the
 * service to see that something is off, and whose account it is about.
 */
export class Tally {
  readonly #clock: Clock;
  #hours: Hour[] = [];
  readonly #lastAt = new Map<Tallied, number>();
  readonly #problems: Array<{ readonly at: number; readonly what: string }> = [];

  constructor(clock: Clock) {
    this.#clock = clock;
  }

  count(what: Tallied, accountId?: string): void {
    const now = this.#clock();
    const at = Math.floor(now / HOUR);
    let hour = this.#hours.at(-1);
    if (hour === undefined || hour.hour !== at) {
      hour = { hour: at, counts: new Map(), byAccount: new Map() };
      this.#hours = [...this.#hours.filter((each) => each.hour > at - HOURS), hour];
    }
    hour.counts.set(what, (hour.counts.get(what) ?? 0) + 1);
    this.#lastAt.set(what, now);
    if (accountId === undefined) return;
    const held = hour.byAccount.get(accountId);
    if (held === undefined && hour.byAccount.size >= ACCOUNTS_REMEMBERED) return;
    hour.byAccount.set(accountId, (held ?? 0) + 1);
  }

  /** A sentence of this service's own, with nobody's address in it. */
  problem(what: string): void {
    this.#problems.unshift({ at: this.#clock(), what });
    this.#problems.length = Math.min(this.#problems.length, PROBLEMS_REMEMBERED);
  }

  problems(): ReadonlyArray<{ readonly at: number; readonly what: string }> {
    return this.#problems;
  }

  #day(): ReadonlyArray<Hour> {
    const from = Math.floor(this.#clock() / HOUR) - HOURS;
    return this.#hours.filter(({ hour }) => hour > from);
  }

  /** Those met in the last day, the most often first. */
  counts(): ReadonlyArray<TallyCount> {
    const day = this.#day();
    return TALLIED.map((what) => ({
      what,
      count: day.reduce((sum, { counts }) => sum + (counts.get(what) ?? 0), 0),
      lastAt: this.#lastAt.get(what) ?? 0,
    }))
      .filter(({ count }) => count > 0)
      .sort((one, other) => other.count - one.count);
  }

  /** How often each account met a limit in the last day. */
  byAccount(): ReadonlyMap<string, number> {
    const all = new Map<string, number>();
    for (const { byAccount } of this.#day()) {
      for (const [id, count] of byAccount) all.set(id, (all.get(id) ?? 0) + count);
    }
    return all;
  }
}
