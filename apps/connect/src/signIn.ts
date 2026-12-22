import { randomBytes, randomUUID } from "node:crypto";
import {
  CONNECT_CODE_LIFETIME_MS,
  type ConnectCodeDelivery,
  type ConnectRefusalKind,
  type ConnectRegistration,
} from "@octant/contracts/octant-connect";
import { UserDisplayName } from "@octant/contracts/user-profile";
import {
  connectEmailKey,
  decideConnectProviderSignIn,
  readConnectTypedCode,
  tryConnectCode,
} from "@octant/domain/octant-connect-policy";
import { Schema } from "effect";
import { hmacBase64Url, mintDigits, mintToken, sameText } from "./keys.ts";
import { AddressLimits, type Clock } from "./limits.ts";
import { codeMail, signedInMail, type SendMail } from "./mail.ts";
import type { SignInProvider } from "./provider.ts";
import type { ConnectStore, StoredEntry } from "./store.ts";

/** How many sign-ins by strangers wait at once. A listed address's own are kept apart from them. */
const STRANGERS_WAITING = 10_000;
const LISTED_WAITING = 10_000;

interface ProviderOutcome {
  readonly issuer: string;
  readonly subject: string;
  readonly email: string;
  readonly suggestedName: string | undefined;
}

interface Waiting {
  readonly requestId: string;
  readonly registration: ConnectRegistration;
  readonly expiresAt: number;
  readonly triesUsed: number;
  readonly used: boolean;
  /** Keyed with this process's own key; absent until there is a code to match. */
  readonly codeDigest: string | undefined;
  readonly email: string | undefined;
  readonly outcome: ProviderOutcome | undefined;
  /** The entry linking a provider to its account, instead of signing in. */
  readonly linkFor: { readonly entryId: string; readonly accountId: string } | undefined;
}

/** One trip to the provider, held to the browser that started it by a cookie. */
interface Trip {
  readonly requestId: string;
  readonly nonce: string;
  readonly verifier: string;
  readonly cookie: string;
}

class WaitingRoom {
  readonly #capacity: number;
  readonly #held = new Map<string, Waiting>();

  constructor(capacity: number) {
    this.#capacity = capacity;
  }

  get(requestId: string): Waiting | undefined {
    return this.#held.get(requestId);
  }

  put(waiting: Waiting, now: number): void {
    if (!this.#held.has(waiting.requestId) && this.#held.size >= this.#capacity) {
      for (const [id, held] of this.#held) {
        if (held.expiresAt <= now) this.#held.delete(id);
      }
      const oldest = this.#held.keys().next().value;
      if (this.#held.size >= this.#capacity && oldest !== undefined) this.#held.delete(oldest);
    }
    this.#held.set(waiting.requestId, waiting);
  }

  sweep(now: number): void {
    for (const [id, held] of this.#held) if (held.expiresAt <= now) this.#held.delete(id);
  }
}

export type SignInResult =
  | {
      readonly status: "signed-in";
      readonly entry: StoredEntry;
      readonly suggestedName: string | undefined;
    }
  | { readonly status: "refused"; readonly kind: ConnectRefusalKind };

export type ProviderReturn =
  | { readonly status: "code"; readonly code: string }
  | { readonly status: "refused"; readonly kind: "provider-refused" | "provider-not-linked" };

const isDisplayName = Schema.is(UserDisplayName);

/**
 * Turns a mailed, printed or provider-page code into a signed-in key. The
 * waiting sign-ins live in memory only: a restart ends them and the person
 * asks again.
 */
export class SignIn {
  readonly #store: ConnectStore;
  readonly #clock: Clock;
  readonly #address: () => string;
  readonly #sendMail: SendMail | undefined;
  readonly #provider: SignInProvider | undefined;
  readonly #limits: AddressLimits;
  readonly #codeKey = randomBytes(32);
  readonly #listed = new WaitingRoom(LISTED_WAITING);
  readonly #strangers = new WaitingRoom(STRANGERS_WAITING);
  /** By `state`. Only as many as wait in the rooms above. */
  readonly #trips = new Map<string, Trip>();

  constructor(options: {
    readonly store: ConnectStore;
    readonly clock: Clock;
    readonly address: () => string;
    readonly sendMail: SendMail | undefined;
    readonly provider: SignInProvider | undefined;
  }) {
    this.#store = options.store;
    this.#clock = options.clock;
    this.#address = options.address;
    this.#sendMail = options.sendMail;
    this.#provider = options.provider;
    this.#limits = new AddressLimits(options.clock);
  }

  get providerName(): string | undefined {
    return this.#provider?.name;
  }

  sweep(): void {
    const now = this.#clock();
    this.#listed.sweep(now);
    this.#strangers.sweep(now);
    for (const [state, trip] of this.#trips) {
      if (this.#waiting(trip.requestId) === undefined) this.#trips.delete(state);
    }
  }

  #waiting(requestId: string): Waiting | undefined {
    return this.#listed.get(requestId) ?? this.#strangers.get(requestId);
  }

  #update(waiting: Waiting): void {
    const room = this.#listed.get(waiting.requestId) === undefined ? this.#strangers : this.#listed;
    room.put(waiting, this.#clock());
  }

  #digest(requestId: string, code: string): string {
    return hmacBase64Url(this.#codeKey, `${requestId}|${code}`);
  }

  #begin(registration: ConnectRegistration, rest: Partial<Waiting> = {}): Waiting {
    return {
      requestId: randomUUID(),
      registration,
      expiresAt: this.#clock() + CONNECT_CODE_LIFETIME_MS,
      triesUsed: 0,
      used: false,
      codeDigest: undefined,
      email: undefined,
      outcome: undefined,
      linkFor: undefined,
      ...rest,
    };
  }

  /**
   * Starts a sign-in by email. A listed and an unlisted address go through the
   * same steps and get the same answer; whether a mail follows is settled only
   * after the caller has it.
   */
  startEmail(
    registration: ConnectRegistration,
    email: string,
  ): {
    readonly requestId: string;
    readonly expiresAt: number;
    readonly delivery: ConnectCodeDelivery;
    /** Run once the answer is on its way. */
    readonly after: () => void;
  } {
    const key = connectEmailKey(email);
    const listed = this.#store.isListed(key);
    const send = this.#sendMail;
    const delivery: ConnectCodeDelivery =
      send === undefined ? "not-set-up" : this.#limits.take(key, listed) ? "mail" : "too-many";
    const started = this.#begin(registration, { email: key });
    const code = mintDigits();
    const waiting: Waiting =
      delivery === "mail"
        ? { ...started, codeDigest: this.#digest(started.requestId, code) }
        : started;
    // Asking past the limit waits with the strangers, so it cannot crowd out one that got a code.
    (listed && delivery === "mail" ? this.#listed : this.#strangers).put(waiting, this.#clock());
    return {
      requestId: waiting.requestId,
      expiresAt: waiting.expiresAt,
      delivery,
      after: () => {
        if (!listed || delivery !== "mail" || send === undefined) return;
        const mail = codeMail({ to: key, code, address: this.#address(), at: this.#clock() });
        void send(mail).catch((error: unknown) => {
          console.error(`octant-connect: a code could not be mailed. ${reasonOf(error)}`);
        });
      },
    };
  }

  startProvider(
    registration: ConnectRegistration,
    linkFor?: { readonly entryId: string; readonly accountId: string },
  ): { readonly requestId: string; readonly expiresAt: number; readonly openUrl: string } {
    const waiting = this.#begin(registration, { linkFor });
    (linkFor === undefined ? this.#strangers : this.#listed).put(waiting, this.#clock());
    return {
      requestId: waiting.requestId,
      expiresAt: waiting.expiresAt,
      openUrl: `${this.#address()}/sign-in/provider?request=${waiting.requestId}`,
    };
  }

  get #redirectUri(): string {
    return `${this.#address()}/sign-in/provider/return`;
  }

  /** The browser opened the sign-in: sends it on to the provider, with a cookie only it holds. */
  async leaveForProvider(
    requestId: string,
  ): Promise<{ readonly url: string; readonly cookie: string } | undefined> {
    const waiting = this.#waiting(requestId);
    if (this.#provider === undefined || waiting === undefined) return undefined;
    if (waiting.email !== undefined || waiting.outcome !== undefined) return undefined;
    if (waiting.expiresAt <= this.#clock()) return undefined;
    const state = mintToken();
    const trip: Trip = {
      requestId,
      nonce: mintToken(),
      verifier: mintToken(),
      cookie: mintToken(),
    };
    const url = await this.#provider.authorizationUrl({
      redirectUri: this.#redirectUri,
      state,
      nonce: trip.nonce,
      verifier: trip.verifier,
    });
    // One trip for one request: opening the page again starts over.
    for (const [held, other] of this.#trips) {
      if (other.requestId === requestId) this.#trips.delete(held);
    }
    this.#trips.set(state, trip);
    return { url, cookie: trip.cookie };
  }

  /**
   * The browser came back. When the provider's word is enough, answers the
   * code to show on the page, which works only in the app that asked: a
   * sign-in address sent to someone else signs its sender in to nothing unless
   * they also hand over the code.
   */
  async returnFromProvider(input: {
    readonly state: string | null;
    readonly code: string | null;
    readonly cookie: string | undefined;
  }): Promise<ProviderReturn> {
    const refused = { status: "refused", kind: "provider-refused" } as const;
    const provider = this.#provider;
    const trip = this.#trips.get(input.state ?? "");
    if (provider === undefined || trip === undefined) return refused;
    if (input.cookie === undefined || !sameText(input.cookie, trip.cookie)) return refused;
    this.#trips.delete(input.state ?? "");
    const waiting = this.#waiting(trip.requestId);
    if (waiting === undefined || waiting.expiresAt <= this.#clock() || input.code === null) {
      return refused;
    }
    let identity;
    try {
      identity = await provider.identify({
        code: input.code,
        redirectUri: this.#redirectUri,
        nonce: trip.nonce,
        verifier: trip.verifier,
      });
    } catch (error) {
      console.error(`octant-connect: a provider sign-in was refused. ${reasonOf(error)}`);
      return refused;
    }
    const link = this.#store.providerLink(identity.issuer, identity.subject);
    const email = identity.email === undefined ? "" : connectEmailKey(identity.email);
    let accountEmail: string;
    if (waiting.linkFor !== undefined) {
      if (link !== undefined) return refused;
      accountEmail = "";
    } else {
      const decision = decideConnectProviderSignIn({
        identity,
        linked:
          link === undefined
            ? undefined
            : { accountId: link.accountId, addressListed: this.#store.isListed(link.email) },
        emailListed: this.#store.isListed(email),
        emailHasAccount: this.#store.hasAccount(email),
      });
      if (decision.status === "refused") return decision;
      accountEmail = decision.status === "sign-in" ? (link?.email ?? email) : email;
    }
    const code = mintDigits();
    const name = identity.name?.trim();
    this.#update({
      ...waiting,
      codeDigest: this.#digest(waiting.requestId, code),
      outcome: {
        issuer: identity.issuer,
        subject: identity.subject,
        email: accountEmail,
        suggestedName: isDisplayName(name) ? name : undefined,
      },
    });
    return { status: "code", code };
  }

  /** The key a waiting sign-in belongs to, which must sign its completion. */
  keyOf(requestId: string): string | undefined {
    return this.#waiting(requestId)?.registration.publicKey;
  }

  /** One try at the code. Every way it can fail answers the same. */
  complete(requestId: string, typed: string): SignInResult {
    const refused = { status: "refused", kind: "code-refused" } as const;
    const waiting = this.#waiting(requestId);
    if (waiting === undefined || waiting.linkFor !== undefined) return refused;
    const by = this.#tryCode(waiting, typed);
    if (by === undefined) return refused;
    const email = waiting.outcome?.email ?? waiting.email;
    if (email === undefined) return refused;
    const { outcome } = waiting;
    const entry = this.#store.signIn({
      email,
      registration: waiting.registration,
      by: by === "server" ? "server" : outcome === undefined ? "email" : "provider",
      ...(outcome === undefined
        ? {}
        : {
            provider: {
              issuer: outcome.issuer,
              subject: outcome.subject,
              name: this.#provider?.name ?? "",
            },
          }),
    });
    if (entry === undefined) return refused;
    this.#tell(entry);
    return { status: "signed-in", entry, suggestedName: outcome?.suggestedName };
  }

  /** The same for a provider being linked to the account that is signed in already. */
  completeLink(requestId: string, typed: string, entry: StoredEntry): boolean {
    const waiting = this.#waiting(requestId);
    if (waiting?.linkFor?.entryId !== entry.entryId) return false;
    if (this.#tryCode(waiting, typed) !== "code" || waiting.outcome === undefined) return false;
    return this.#store.linkProvider(entry.accountId, {
      issuer: waiting.outcome.issuer,
      subject: waiting.outcome.subject,
      name: this.#provider?.name ?? "",
    });
  }

  #tryCode(waiting: Waiting, typed: string): "code" | "server" | undefined {
    const read = readConnectTypedCode(typed);
    if (read.kind === "server") {
      const live = !waiting.used && waiting.expiresAt > this.#clock();
      if (!live || waiting.email === undefined) return undefined;
      if (!this.#store.takeServerCode(waiting.email, read.code)) return undefined;
      this.#update({ ...waiting, used: true });
      return "server";
    }
    const offered = this.#digest(waiting.requestId, read.kind === "digits" ? read.code : "");
    const matches = waiting.codeDigest !== undefined && sameText(offered, waiting.codeDigest);
    const tried = tryConnectCode(waiting, matches, this.#clock());
    this.#update(tried.next);
    return tried.accepted ? "code" : undefined;
  }

  #tell(entry: StoredEntry): void {
    const send = this.#sendMail;
    if (send === undefined) return;
    void send(
      signedInMail({
        to: entry.email,
        platform: PLATFORM_NAMES[entry.platform],
        address: this.#address(),
        at: entry.signedInAt,
      }),
    ).catch((error: unknown) => {
      console.error(`octant-connect: a sign-in notice could not be mailed. ${reasonOf(error)}`);
    });
  }
}

const PLATFORM_NAMES = {
  macos: "macOS",
  windows: "Windows",
  linux: "Linux",
  ios: "iPhone or iPad",
  android: "Android",
  browser: "a web browser",
} as const;

/** Only sentences this service wrote itself reach its output; anything else may quote an address. */
function reasonOf(error: unknown): string {
  return error instanceof Error && /^(The|Too) [^@]{1,120}\.$/.test(error.message)
    ? error.message
    : "";
}
