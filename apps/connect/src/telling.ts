import { type AccountAt, monthsFrom, UNUSED_TOLD_MS } from "./departures.ts";
import type { Clock } from "./limits.ts";
import { accountUnusedMail, type Mail, termsMail } from "./mail.ts";
import type { SignIn } from "./signIn.ts";
import type { ConnectStore } from "./store.ts";

/** So that somebody who set the wrong link or day can put it right before anybody reads it. */
export const TERMS_TOLD_AFTER_MS = 10 * 60 * 1000;
/** Each minute, which a mail server for a few people takes too. */
const MOST_AT_ONCE = 20;
const REST_MS = 10 * 60 * 1000;
/** An address that takes no mail is tried again this much later, and keeps nobody else waiting. */
const TRY_AGAIN_MS = 24 * 60 * 60 * 1000;

interface ToTell extends AccountAt {
  readonly mail: Mail;
  readonly maySend?: () => boolean;
  readonly told: () => void;
}

/**
 * Mails that go to many accounts, a few at a time: that there are new terms,
 * and that an account nobody uses is about to go. Who was told is written
 * down, so nobody hears of the same thing twice.
 */
export class Telling {
  readonly #store: ConnectStore;
  readonly #signIn: Pick<SignIn, "mail">;
  readonly #address: () => string;
  readonly #mails: boolean;
  readonly #clock: Clock;
  /** Those that a mail could not be sent to, and when they are tried again. */
  readonly #failed = new Map<string, number>();
  #restUntil = 0;
  #isBusy = false;

  constructor(options: {
    readonly store: ConnectStore;
    readonly signIn: Pick<SignIn, "mail">;
    readonly address: () => string;
    /** Whether it can send any at all. */
    readonly mails: boolean;
    readonly clock: Clock;
  }) {
    this.#store = options.store;
    this.#signIn = options.signIn;
    this.#address = options.address;
    this.#mails = options.mails;
    this.#clock = options.clock;
  }

  async sweep(): Promise<void> {
    if (!this.#mails || this.#isBusy || this.#clock() < this.#restUntil) return;
    this.#isBusy = true;
    try {
      for (const { accountId, mail, maySend, told } of this.#toTell()) {
        if (maySend !== undefined && !maySend()) continue;
        if (await this.#signIn.mail("a notice", mail)) {
          told();
          continue;
        }
        this.#failed.set(accountId, this.#clock() + TRY_AGAIN_MS);
        this.#restUntil = this.#clock() + REST_MS;
        return;
      }
    } finally {
      this.#isBusy = false;
    }
  }

  #toTell(): ReadonlyArray<ToTell> {
    const now = this.#clock();
    for (const [accountId, until] of this.#failed) {
      if (until <= now) this.#failed.delete(accountId);
    }
    const most = MOST_AT_ONCE + this.#failed.size;
    return [...this.#ofTerms(most), ...this.#ofUnused(most)]
      .filter(({ accountId }) => !this.#failed.has(accountId))
      .slice(0, MOST_AT_ONCE);
  }

  #ofTerms(most: number): ReadonlyArray<ToTell> {
    const { departures, terms } = this.#store;
    const current = terms.current();
    if (current === undefined || terms.setAt() + TERMS_TOLD_AFTER_MS > this.#clock()) return [];
    return departures.termsToTell(current.from, most).map((account) => ({
      ...account,
      mail: termsMail({
        to: account.email,
        address: this.#address(),
        terms: current,
        areNew: account.acceptedBefore,
      }),
      told: () => departures.toldTerms(account.accountId, current.from),
    }));
  }

  #ofUnused(most: number): ReadonlyArray<ToTell> {
    const { departures } = this.#store;
    const months = departures.unusedMonths();
    if (months === undefined) return [];
    const now = this.#clock();
    const setAt = departures.unusedSetAt();
    const since = monthsFrom(now + UNUSED_TOLD_MS, -months);
    if (setAt > since) return [];
    return departures.unusedToTell(since, most).map((account) => ({
      ...account,
      mail: accountUnusedMail({
        to: account.email,
        address: this.#address(),
        usedAt: account.usedAt,
        goesAt: Math.max(now + UNUSED_TOLD_MS, monthsFrom(Math.max(account.usedAt, setAt), months)),
      }),
      maySend: () => departures.mayWarnUnused(account, setAt),
      told: () => departures.toldUnused(account, setAt),
    }));
  }
}
