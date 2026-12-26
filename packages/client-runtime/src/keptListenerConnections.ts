// Connections to one paired computer that finished an answer and wait for the
// next request. A connection through a relay costs several round trips before
// it carries anything, so an app that opened one per request waited for them
// each time. What this holds are open, already judged connections: every
// request on one still carries its own proof, and the computer still decides
// each. Rules: docs/design/octant-connect.md.

/** One connection between two requests. */
export interface KeepableConnection {
  /** The pin of the key its handshake accepted. */
  readonly servedPin: string;
  /** When the computer last said something on it, in milliseconds since 1970. */
  readonly heardAt: number;
  /** Waits for the computer to close it, and says so once; a connection that says anything else unasked is closed too. */
  readonly rest: (gone: () => void) => void;
  /** Ends the rest: what arrives next belongs to a request. False when it is gone. */
  readonly wake: () => boolean;
  readonly close: () => void;
}

/** Unused connections kept for one computer: as many requests as it takes at once from one device. */
export const KEPT_CONNECTIONS = 8;
/**
 * How long after the computer was last heard on a connection it is used
 * without asking anything on it first. A phone that left Wi-Fi may not be told
 * that its connections died, and a message written into one is lost. Another
 * connection that answers says nothing about this one: it may be a new one.
 *
 * The computer ends a waiting connection to make room only after longer than
 * this (`RELAYED_ROOM_AFTER_MS` in the server's relayedConnection.ts), so no
 * request that was sent without asking crosses the closing.
 */
export const KEPT_SURE_MS = 3_000;

interface Resting<Connection> {
  readonly connection: Connection;
  readonly timer: ReturnType<typeof setTimeout>;
}

export class KeptListenerConnections<Connection extends KeepableConnection = KeepableConnection> {
  readonly #now: () => number;
  readonly #most: number;
  /** Longest unused first. */
  #resting: Resting<Connection>[] = [];
  #generation = 0;
  #stopped = false;
  /** Opened ahead and not there yet. */
  #coming = 0;

  constructor(options: { readonly now?: () => number; readonly most?: number } = {}) {
    this.#now = options.now ?? Date.now;
    this.#most = options.most ?? KEPT_CONNECTIONS;
  }

  /** Changes when everything was dropped; a connection is kept only in the generation it was opened in. */
  get generation(): number {
    return this.#generation;
  }

  /** How many wait for a request now. */
  get waiting(): number {
    return this.#resting.length;
  }

  /**
   * The connection used last under one of `pins`, which is the caller's from
   * here on. `sure` is false when the computer has been quiet on it, and the
   * caller then asks something harmless there before it sends a request.
   */
  take(
    pins: ReadonlyArray<string>,
  ): { readonly connection: Connection; readonly sure: boolean } | undefined {
    for (;;) {
      const last = this.#resting.pop();
      if (last === undefined) return undefined;
      clearTimeout(last.timer);
      // A key that is no longer accepted reaches nothing, also when its
      // connection was opened while it was.
      if (!last.connection.wake() || !pins.includes(last.connection.servedPin)) {
        last.connection.close();
        continue;
      }
      const quietMs = this.#now() - last.connection.heardAt;
      // A clock set back says nothing about how long it was.
      return { connection: last.connection, sure: quietMs >= 0 && quietMs < KEPT_SURE_MS };
    }
  }

  /** Keeps a connection whose answer was read to its end, for at most `forMs`. */
  keep(connection: Connection, forMs: number, generation: number): void {
    if (this.#stopped || generation !== this.#generation || forMs <= 0) return connection.close();
    const timer = setTimeout(() => this.#close(connection), forMs);
    // Under Node a waiting connection must not hold the process open.
    if (typeof timer === "object") timer.unref();
    this.#resting.push({ connection, timer });
    connection.rest(() => this.#close(connection));
    const extra = this.#resting.length > this.#most ? this.#resting[0] : undefined;
    if (extra !== undefined) this.#close(extra.connection);
  }

  /**
   * Opens connections until `wanted` wait or are on their way, for requests
   * that are about to be made. A computer has only so many places, so those on
   * their way count. One that does not open is missed by nobody.
   */
  openAhead(wanted: number, forMs: number, open: () => Promise<Connection | undefined>): void {
    const generation = this.#generation;
    while (!this.#stopped && this.#resting.length + this.#coming < wanted) {
      this.#coming += 1;
      void open()
        .then(
          (connection) => {
            if (connection !== undefined) this.keep(connection, forMs, generation);
          },
          () => undefined,
        )
        .finally(() => {
          this.#coming -= 1;
        });
    }
  }

  /** Closes what is unused, and lets nothing in use come back. */
  drop(): void {
    this.#generation += 1;
    const resting = this.#resting;
    this.#resting = [];
    for (const { connection, timer } of resting) {
      clearTimeout(timer);
      connection.close();
    }
  }

  /** Drops everything and keeps nothing more; a request still under way closes its connection when it ends. */
  stop(): void {
    this.#stopped = true;
    this.drop();
  }

  #close(connection: Connection): void {
    const at = this.#resting.findIndex((resting) => resting.connection === connection);
    const found = this.#resting[at];
    if (found === undefined) return;
    this.#resting.splice(at, 1);
    clearTimeout(found.timer);
    connection.close();
  }
}

interface ComputerConnections<Connection extends KeepableConnection> {
  readonly basis: string;
  readonly signIn: string;
  readonly kept: KeptListenerConnections<Connection>;
}

/**
 * The connections an app keeps to all its computers through Octant Connect.
 * Whoever opens and closes the app's sessions owns one: a connection stays only
 * while the pairing, the sign-in and the unlocked app it was opened under do.
 */
export class KeptComputerConnections<Connection extends KeepableConnection = KeepableConnection> {
  readonly #byOrigin = new Map<string, ComputerConnections<Connection>>();
  #stopped = false;

  /**
   * The connections to one computer under one sign-in. `basis` is everything
   * else they were opened under, as the pairing and its trust: a change of
   * either ends the ones there are.
   */
  to(origin: string, basis: string, signIn: string): KeptListenerConnections<Connection> {
    const held = this.#byOrigin.get(origin);
    if (held?.basis === basis && held.signIn === signIn) return held.kept;
    this.forget(origin);
    const kept = new KeptListenerConnections<Connection>();
    this.#byOrigin.set(origin, { basis, signIn, kept });
    if (this.#stopped) kept.stop();
    return kept;
  }

  /** Ends every connection that this sign-in did not open; all of them without one. */
  signedInAs(signIn: string | undefined): void {
    for (const [origin, held] of Array.from(this.#byOrigin)) {
      if (held.signIn !== signIn) this.forget(origin);
    }
  }

  forget(origin: string): void {
    this.#byOrigin.get(origin)?.kept.stop();
    this.#byOrigin.delete(origin);
  }

  /** The app was locked or put away: nothing stays open, and nothing is kept until `resume`. */
  stop(): void {
    this.#stopped = true;
    for (const origin of Array.from(this.#byOrigin.keys())) this.forget(origin);
  }

  resume(): void {
    // Whoever asked meanwhile was given one that keeps nothing.
    this.stop();
    this.#stopped = false;
  }
}
