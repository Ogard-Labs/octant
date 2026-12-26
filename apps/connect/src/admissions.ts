import type { Database } from "bun:sqlite";
import { mailboxOf, siteOf } from "./address.ts";
import { AddressLimits, WindowCounter, type Clock } from "./limits.ts";
import type { Tallied } from "./tally.ts";

const DAY = 24 * 60 * 60 * 1000;
/** An address that waited this long without an answer is forgotten. */
const WAITING_LIFETIME_MS = 90 * DAY;
/** Room for those who wait. A flood fills it and no more, and takes nothing from anyone listed. */
const WAITING_MOST = 1_000;
/** Mails to addresses that are not listed: a stranger types those, and somebody else may read them. */
const MAILS_PER_NETWORK = 10;
const MAILS_PER_MAILBOX = 3;
const MAILS_PER_PLACE = 4;
const NETWORKS_REMEMBERED = 10_000;

export const ADMISSION_TABLES = `
  CREATE TABLE IF NOT EXISTS signed_up (email TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS waiting_addresses (
    email TEXT PRIMARY KEY, asked_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS blocked_addresses (
    email TEXT PRIMARY KEY, blocked_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS let_in (email TEXT PRIMARY KEY) STRICT;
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

/** What becomes of an address that asked for a code and is not listed. */
export type Outcome =
  /** It gets a code, and an account when it is typed. */
  | "code"
  /** It is written down, for the first time, and is told so. */
  | "waits"
  /** Nothing more than what is so already, and nobody is told. */
  | "nothing";
export interface Admission {
  readonly does: Outcome;
  /** The limit it met, for whoever runs this. */
  readonly met?: Tallied;
}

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
  readonly #byMailbox: AddressLimits;
  /** When each of the last day was asked for, as far as they count. */
  #mailed: number[] = [];
  /** The places held for those who asked and did not type a code yet, by request. */
  readonly #reserved = new Map<
    string,
    { readonly email: string; readonly until: number; readonly round: number }
  >();

  constructor(db: Database, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
    this.#byNetwork = new WindowCounter({
      clock,
      windowMs: DAY,
      limit: MAILS_PER_NETWORK,
      capacity: NETWORKS_REMEMBERED,
    });
    this.#byMailbox = new AddressLimits(clock, [{ windowMs: DAY, limit: MAILS_PER_MAILBOX }]);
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
      if (mode !== undefined && mode !== "open") write("sign-up-round", this.#round() + 1);
    })();
  }

  /**
   * How often sign-up was closed. It is written down, since a command may close
   * and open it again before the service looks, and a code from before then
   * must not come back.
   */
  #round(): number {
    const kept = this.#db
      .query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'sign-up-round'")
      .get();
    return Number(kept?.value ?? 0);
  }

  /** Gives back the places of codes that ended, or that sign-up was closed after. */
  #giveBack(): void {
    const now = this.#clock();
    const current = this.#round();
    for (const [requestId, { round, until }] of this.#reserved) {
      if (until <= now || round !== current) this.#reserved.delete(requestId);
    }
  }

  // One address that asks.

  /**
   * Decides for an address that asked for a code. One that is listed or
   * blocked goes through it too, takes from every limit and holds a place: a
   * stranger who then asks with an address of their own would otherwise see
   * by what is left whether the one before is on the list. It is asked only
   * once the answer to the caller has left.
   */
  ask(input: {
    readonly requestId: string;
    readonly email: string;
    readonly network: string;
    readonly until: number;
    /** It gets its code whatever comes of this. */
    readonly listed: boolean;
  }): Admission {
    const { email, listed, network, requestId, until } = input;
    const rules = this.rules();
    if (rules.mode === "closed") return { does: "nothing" };
    return this.#db.transaction((): Admission => {
      // One write for everybody, so the service is no slower after an address that is new.
      this.#db.query("INSERT OR REPLACE INTO meta (key, value) VALUES ('asked', '1')").run();
      const hasPlace = this.#hasPlaceFor(email, rules);
      const mayMail = this.#mayMail(email, network, rules.perDay);
      if (hasPlace && mayMail) {
        this.#reserved.set(requestId, { email, until, round: this.#round() });
      }
      if (listed || this.isBlocked(email)) return { does: "nothing" };
      // Told once that it waits; asking again changes nothing.
      if (!hasPlace && this.isWaiting(email)) return { does: "nothing" };
      if (!mayMail) return { does: "nothing", met: "sign-up-mail-held" };
      if (hasPlace) return { does: "code" };
      return {
        does: this.#wait(email) ? "waits" : "nothing",
        ...(rules.mode === "open" ? { met: "no-place-to-sign-up" } : {}),
      };
    })();
  }

  #listedCount(): number {
    return (
      this.#db.query<{ count: number }, []>("SELECT count(*) AS count FROM listed_addresses").get()
        ?.count ?? 0
    );
  }

  #hasPlaceFor(email: string, { mode, mostPeople, perDay }: SignUpRules): boolean {
    if (mode !== "open") return false;
    this.#giveBack();
    const held = new Set([...this.#reserved.values()].map((each) => each.email));
    // One that asks again has its place already.
    if (held.has(email)) return true;
    const taken = [...this.#signedUpSince(this.#clock() - DAY), ...held];
    const site = siteOf(email);
    return (
      taken.length < perDay &&
      taken.filter((each) => siteOf(each) === site).length < Math.ceil(perDay / 2) &&
      this.#listedCount() + held.size < mostPeople
    );
  }

  /** Counts one mail, unless there were too many. Those to listed addresses count, and always leave. */
  #mayMail(email: string, network: string, perDay: number): boolean {
    const now = this.#clock();
    this.#mailed = this.#mailed.filter((at) => at > now - DAY);
    const may =
      this.#byNetwork.take(network) === 0 &&
      this.#mailed.length < perDay * MAILS_PER_PLACE + this.#listedCount() &&
      this.#byMailbox.take(mailboxOf(email));
    if (may) this.#mailed.push(now);
    return may;
  }

  /** Its code was typed, so it needs no place held any more. */
  release(email: string): void {
    for (const [requestId, held] of this.#reserved) {
      if (held.email === email) this.#reserved.delete(requestId);
    }
  }

  /**
   * The code was typed. Whether the address may be listed still stands: the
   * place was held for it, but sign-up may have been closed meanwhile.
   */
  admit(requestId: string): boolean {
    this.#giveBack();
    const held = this.#reserved.get(requestId);
    if (held === undefined || this.rules().mode !== "open" || this.isBlocked(held.email)) {
      return false;
    }
    this.release(held.email);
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

  /** Remembers that one who waited was let in, until somebody can tell it. */
  letIn(email: string): void {
    this.#db.query("INSERT OR IGNORE INTO let_in (email) VALUES (?)").run(email);
  }

  /** Those let in since this was last asked who may still sign in. */
  takeLetIn(): ReadonlyArray<string> {
    return this.#db.transaction(() => {
      const emails = this.#db
        .query<{ email: string }, []>(
          "SELECT email FROM let_in JOIN listed_addresses USING (email)",
        )
        .all()
        .map((row) => row.email);
      if (emails.length > 0) this.#db.query("DELETE FROM let_in").run();
      return emails;
    })();
  }

  sweep(): void {
    this.#giveBack();
    this.#db
      .query("DELETE FROM waiting_addresses WHERE asked_at <= ?")
      .run(this.#clock() - WAITING_LIFETIME_MS);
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
