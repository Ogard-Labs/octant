import type { ProviderServerPlacement } from "@octant/provider-sdk/driver";

/**
 * What a provider's own status command said about its sign-in on a server
 * Project's server, run there as the server login: the provider signs in as
 * that login, and no credential of this host goes there.
 */
export type ServerSignIn =
  | { readonly status: "signed-in" }
  | { readonly status: "signed-out" }
  /** The command could not answer: the server was unreachable, or its output said nothing readable. */
  | { readonly status: "refused"; readonly message: string };

/** How long a "signed in" is trusted before the status command runs again. */
export const SIGNED_IN_HOLD_MS = 5 * 60_000;

/**
 * "Signed in" answers, held briefly per key so a status command does not run
 * before every turn. Only "signed in" is ever held: anything else drops the
 * key, so signing in takes effect at the next turn and a sign-out is never
 * remembered.
 */
export class SignedInHold<K extends string> {
  readonly #now: () => number;
  readonly #until = new Map<K, number>();
  #forgets = 0;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** Whether `key` holds a "signed in" that has not yet expired. */
  holds(key: K): boolean {
    const until = this.#until.get(key);
    if (until === undefined) return false;
    if (until > this.#now()) return true;
    this.#until.delete(key);
    return false;
  }

  /** Records a check's answer: "signed in" is held for {@link SIGNED_IN_HOLD_MS}; anything else is dropped. */
  record(key: K, signedIn: boolean): void {
    if (signedIn) this.#until.set(key, this.#now() + SIGNED_IN_HOLD_MS);
    else this.#until.delete(key);
  }

  /**
   * Starts a check of `key` and returns how to record its answer. Its "signed
   * in" is held only if nothing was forgotten while it ran: a turn that failed
   * as signed out meanwhile means the credentials it read may be gone.
   */
  checkStarted(key: K): (signedIn: boolean) => void {
    const forgets = this.#forgets;
    return (signedIn) => this.record(key, signedIn && forgets === this.#forgets);
  }

  /** Drops every held answer whose key `matches`, and voids the checks still running. */
  forget(matches: (key: K) => boolean): void {
    this.#forgets += 1;
    for (const key of this.#until.keys()) if (matches(key)) this.#until.delete(key);
  }
}

/** One provider's sign-in answers per server, held by {@link SignedInHold}. */
export class ServerSignIns {
  readonly #read: (placement: ProviderServerPlacement) => Promise<ServerSignIn>;
  readonly #hold: SignedInHold<string>;

  constructor(
    read: (placement: ProviderServerPlacement) => Promise<ServerSignIn>,
    now: () => number = Date.now,
  ) {
    this.#read = read;
    this.#hold = new SignedInHold(now);
  }

  async read(placement: ProviderServerPlacement): Promise<ServerSignIn> {
    if (this.#hold.holds(placement.serverName)) return { status: "signed-in" };
    const answer = await this.#read(placement);
    this.#hold.record(placement.serverName, answer.status === "signed-in");
    return answer;
  }
}
