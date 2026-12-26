import type { Database } from "bun:sqlite";
import { WindowCounter, type Clock } from "./limits.ts";

const DAY = 24 * 60 * 60 * 1000;
/** An address that waited this long without an answer is forgotten. */
const WAITING_LIFETIME_MS = 90 * DAY;
/** Room for those who wait. A flood fills it and no more, and takes nothing from anyone listed. */
const WAITING_MOST = 1_000;
/** Mails to addresses that are not listed: a stranger types those, and somebody else may read them. */
const MAILS_PER_NETWORK = 5;
const MAILS_PER_ADDRESS = 3;
const MAILS_PER_PLACE = 4;
const REMEMBERED = 10_000;

export const ADMISSION_TABLES = `
  CREATE TABLE IF NOT EXISTS signed_up (email TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS waiting_addresses (
    email TEXT PRIMARY KEY, asked_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS blocked_addresses (
    email TEXT PRIMARY KEY, blocked_at INTEGER NOT NULL
  ) STRICT;
`;

/** Nobody new; they are written down for whoever runs this to decide; or they sign up themselves. */
export const SIGN_UP_MODES = ["closed", "waiting", "open"] as const;
export type SignUpMode = (typeof SIGN_UP_MODES)[number];

export interface SignUpRules {
  readonly mode: SignUpMode;
  /** How many may sign themselves up in 24 hours. Half of them at most from one mail domain. */
  readonly perDay: number;
  /** How many addresses may be listed before sign-up makes nobody new. */
  readonly mostPeople: number;
}
export const SIGN_UP_NUMBERS = { least: 1, most: 100_000 } as const;
const DEFAULT_RULES: SignUpRules = { mode: "closed", perDay: 50, mostPeople: 1_000 };

/** What becomes of an address that is not listed and asked for a code. */
export type Admission =
  /** It gets a code, and an account when it is typed. */
  | "code"
  /** It is written down, for the first time, and is told so. */
  | "waits"
  /** Nothing, and nobody is told. */
  | "nothing";

const domainOf = (email: string) => email.slice(email.lastIndexOf("@") + 1);
const isMode = (text: string): text is SignUpMode => SIGN_UP_MODES.some((mode) => mode === text);

/**
 * Who may get an account that nobody added by hand. It keeps the rules, those
 * who wait and those who are kept out, beside the list it adds to. What it
 * counts per network and address is in memory alone.
 */
export class Admissions {
  readonly #db: Database;
  readonly #clock: Clock;
  readonly #byNetwork: WindowCounter;
  readonly #byAddress: WindowCounter;
  /** When each mail to an address that was not listed went out, in the last day. */
  #mailed: number[] = [];
  /** The places of those who have a code and did not type it yet, by request. */
  readonly #reserved = new Map<string, { readonly email: string; readonly until: number }>();

  constructor(db: Database, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
    const counter = (limit: number) =>
      new WindowCounter({ clock, windowMs: DAY, limit, capacity: REMEMBERED });
    this.#byNetwork = counter(MAILS_PER_NETWORK);
    this.#byAddress = counter(MAILS_PER_ADDRESS);
  }

  // The rules.

  rules(): SignUpRules {
    const kept = new Map(
      this.#db
        .query<{ key: string; value: string }, []>(
          "SELECT key, value FROM meta WHERE key LIKE 'sign-up-%'",
        )
        .all()
        .map(({ key, value }) => [key, value]),
    );
    const mode = kept.get("sign-up-mode") ?? "";
    return {
      mode: isMode(mode) ? mode : DEFAULT_RULES.mode,
      perDay: Number(kept.get("sign-up-per-day") ?? DEFAULT_RULES.perDay),
      mostPeople: Number(kept.get("sign-up-most-people") ?? DEFAULT_RULES.mostPeople),
    };
  }

  setRules({ mode, mostPeople, perDay }: Partial<SignUpRules>): void {
    const write = (key: string, value: string | number | undefined) => {
      if (value === undefined) return;
      this.#db
        .query("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)")
        .run(key, String(value));
    };
    this.#db.transaction(() => {
      write("sign-up-mode", mode);
      write("sign-up-per-day", perDay);
      write("sign-up-most-people", mostPeople);
    })();
  }

  // One address that asks.

  /**
   * Decides for an address that is not listed, and holds a place for one that
   * gets a code until that code ends. It is asked only once the answer to the
   * caller has left, so neither the answer nor its time says what came of it.
   */
  ask(input: {
    readonly requestId: string;
    readonly email: string;
    readonly network: string;
    readonly until: number;
  }): Admission {
    const { email, network, requestId, until } = input;
    const { mode, perDay } = this.rules();
    if (mode === "closed" || this.isBlocked(email)) return "nothing";
    const hasPlace = this.#hasPlaceFor(email);
    // Told once that it waits; asking again changes nothing.
    if (!hasPlace && this.isWaiting(email)) return "nothing";
    if (!this.#mayMail(email, network, perDay)) return "nothing";
    if (!hasPlace) return this.#wait(email) ? "waits" : "nothing";
    this.#reserved.set(requestId, { email, until });
    return "code";
  }

  #hasPlaceFor(email: string): boolean {
    const { mode, mostPeople, perDay } = this.rules();
    if (mode !== "open") return false;
    const now = this.#clock();
    const domain = domainOf(email);
    const taken = new Set(this.#signedUpSince(now - DAY));
    for (const [requestId, held] of this.#reserved) {
      if (held.until <= now) this.#reserved.delete(requestId);
      else taken.add(held.email);
    }
    // One that asks again has its place already.
    if (taken.has(email)) return true;
    const sameDomain = [...taken].filter((each) => domainOf(each) === domain).length;
    const listed = this.#db
      .query<{ count: number }, []>("SELECT count(*) AS count FROM listed_addresses")
      .get();
    const reserved = new Set([...this.#reserved.values()].map((held) => held.email)).size;
    return (
      taken.size < perDay &&
      sameDomain < Math.ceil(perDay / 2) &&
      (listed?.count ?? 0) + reserved < mostPeople
    );
  }

  /** Counts one mail to an address that is not listed, unless there were too many. */
  #mayMail(email: string, network: string, perDay: number): boolean {
    const now = this.#clock();
    this.#mailed = this.#mailed.filter((at) => at > now - DAY);
    if (this.#mailed.length >= perDay * MAILS_PER_PLACE) return false;
    if (this.#byAddress.take(email) > 0 || this.#byNetwork.take(network) > 0) return false;
    this.#mailed.push(now);
    return true;
  }

  /**
   * The code was typed. Whether the address may be listed still stands: the
   * place was held for it, but sign-up may have been closed meanwhile.
   */
  admit(requestId: string): boolean {
    const held = this.#reserved.get(requestId);
    this.#reserved.delete(requestId);
    if (held === undefined || this.rules().mode !== "open" || this.isBlocked(held.email)) {
      return false;
    }
    const now = this.#clock();
    this.#db.transaction(() => {
      this.#db
        .query("INSERT OR IGNORE INTO listed_addresses (email, added_at) VALUES (?, ?)")
        .run(held.email, now);
      this.#db
        .query("INSERT OR REPLACE INTO signed_up (email, at) VALUES (?, ?)")
        .run(held.email, now);
      this.#db.query("DELETE FROM waiting_addresses WHERE email = ?").run(held.email);
    })();
    return true;
  }

  #signedUpSince(at: number): ReadonlyArray<string> {
    return this.#db
      .query<{ email: string }, [number]>("SELECT email FROM signed_up WHERE at > ?")
      .all(at)
      .map((row) => row.email);
  }

  /** How many signed themselves up in the last 24 hours. */
  today(): number {
    return this.#signedUpSince(this.#clock() - DAY).length;
  }

  // Those who wait.

  #wait(email: string): boolean {
    const count = this.#db
      .query<{ count: number }, []>("SELECT count(*) AS count FROM waiting_addresses")
      .get();
    if ((count?.count ?? 0) >= WAITING_MOST) return false;
    return (
      this.#db
        .query("INSERT OR IGNORE INTO waiting_addresses (email, asked_at) VALUES (?, ?)")
        .run(email, this.#clock()).changes > 0
    );
  }

  isWaiting(email: string): boolean {
    return this.#db.query("SELECT 1 FROM waiting_addresses WHERE email = ?").get(email) !== null;
  }

  /** Longest first. */
  waiting(): ReadonlyArray<{ readonly email: string; readonly askedAt: number }> {
    return this.#db
      .query<{ email: string; asked_at: number }, []>(
        "SELECT email, asked_at FROM waiting_addresses ORDER BY asked_at, email",
      )
      .all()
      .map((row) => ({ email: row.email, askedAt: row.asked_at }));
  }

  stopWaiting(email: string): boolean {
    return this.#db.query("DELETE FROM waiting_addresses WHERE email = ?").run(email).changes > 0;
  }

  sweep(): void {
    const now = this.#clock();
    this.#db
      .query("DELETE FROM waiting_addresses WHERE asked_at <= ?")
      .run(now - WAITING_LIFETIME_MS);
    for (const [requestId, { until }] of this.#reserved) {
      if (until <= now) this.#reserved.delete(requestId);
    }
  }

  // Those who are kept out.

  isBlocked(email: string): boolean {
    return this.#db.query("SELECT 1 FROM blocked_addresses WHERE email = ?").get(email) !== null;
  }

  blocked(): ReadonlyArray<{ readonly email: string; readonly blockedAt: number }> {
    return this.#db
      .query<{ email: string; blocked_at: number }, []>(
        "SELECT email, blocked_at FROM blocked_addresses ORDER BY blocked_at DESC, email",
      )
      .all()
      .map((row) => ({ email: row.email, blockedAt: row.blocked_at }));
  }

  /** Only that it stays off the list; taking it off is the store's. */
  block(email: string): boolean {
    this.stopWaiting(email);
    return (
      this.#db
        .query("INSERT OR IGNORE INTO blocked_addresses (email, blocked_at) VALUES (?, ?)")
        .run(email, this.#clock()).changes > 0
    );
  }

  unblock(email: string): boolean {
    return this.#db.query("DELETE FROM blocked_addresses WHERE email = ?").run(email).changes > 0;
  }
}
