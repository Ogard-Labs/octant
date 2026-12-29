import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomBytes, randomUUID } from "node:crypto";
import {
  CONNECT_CODE_LIFETIME_MS,
  type ConnectBrowserSignInRequest,
  type ConnectCodeDelivery,
  type ConnectRefusalKind,
  type ConnectRegistration,
  type ConnectWayBack,
} from "@octant/contracts/octant-connect";
import { UserDisplayName } from "@octant/contracts/user-profile";
import {
  CONNECT_PROOF_OF_PERSON_MS,
  CONNECT_RETURN_CODE,
  connectEmailKey,
  decideConnectProviderSignIn,
  readConnectTypedCode,
  tryConnectCode,
} from "@octant/domain/octant-connect-policy";
import { Schema } from "effect";
import type { Admission } from "./admissions.ts";
import { hmacBase64Url, mintDigits, mintReturnCode, mintToken, sameText } from "./keys.ts";
import { AddressLimits, type Clock } from "./limits.ts";
import {
  codeMail,
  letInMail,
  type Mail,
  signedInMail,
  signUpMail,
  type SendMail,
  waitingMail,
  waysInMail,
  type WayInChange,
} from "./mail.ts";
import type { SignInProvider } from "./provider.ts";
import type { ConnectStore, StoredEntry } from "./store.ts";
import { Tally } from "./tally.ts";
import type { NewPasskey } from "./webauthn.ts";

/** How many sign-ins by strangers wait at once. A listed address's own are kept apart from them. */
const STRANGERS_WAITING = 10_000;
const LISTED_WAITING = 10_000;
/** How long the app has to come back once the browser is done. It is one step, and no person's. */
const RETURN_LIFETIME_MS = 60_000;

type BrowserWay = ConnectBrowserSignInRequest["with"];
/** To the app that asked, or to this service's own page, where the key is the page's. */
type WayBack = ConnectWayBack | { readonly kind: "page" };

interface ProviderOutcome {
  readonly issuer: string;
  readonly subject: string;
  readonly email: string;
  readonly suggestedName: string | undefined;
}

/** What came of asking for a passkey: one that signed in, or a new one to keep. */
export type PasskeyOutcome =
  | { readonly kind: "used"; readonly credentialId: string }
  | { readonly kind: "new"; readonly passkey: NewPasskey };

interface Waiting {
  readonly requestId: string;
  readonly by: "email" | BrowserWay;
  /** Where the browser takes its answer; absent when the person types a code. */
  readonly back: WayBack | undefined;
  readonly registration: ConnectRegistration;
  readonly expiresAt: number;
  readonly triesUsed: number;
  readonly used: boolean;
  /** Keyed with this process's own key; absent until there is a code to match. */
  readonly codeDigest: string | undefined;
  readonly email: string | undefined;
  readonly outcome: ProviderOutcome | undefined;
  /** What a passkey is to sign, for the page that asked last. */
  readonly challenge: string | undefined;
  readonly passkey: PasskeyOutcome | undefined;
  /** The entry adding a way to sign in to its account, instead of signing in. */
  readonly addFor: StoredEntry | undefined;
  /** The address is not listed, and a place is held for it until the code is typed. */
  readonly signsUp: boolean;
  /** The day of the terms that stood when it was asked for, which completing it accepts. */
  readonly accepts: string | undefined;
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

  drop(requestId: string): void {
    this.#held.delete(requestId);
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

/** The browser is done, and carries this to whoever asked. */
export interface HandedBack<Back extends WayBack = WayBack> {
  readonly back: Back;
  readonly requestId: string;
  readonly code: string;
}

export type ProviderReturn =
  | { readonly status: "code"; readonly code: string }
  | { readonly status: "back"; readonly to: HandedBack<ConnectWayBack>; readonly adds: boolean }
  | { readonly status: "refused"; readonly kind: "provider-refused" | "provider-not-linked" };

const isDisplayName = Schema.is(UserDisplayName);

interface StartedInBrowser {
  readonly requestId: string;
  readonly expiresAt: number;
  readonly openUrl: string;
}

/** That a sign-in was the person themselves, and with which passkey; none for a code from the server. */
interface ProofOfPerson {
  readonly until: number;
  readonly credentialId: string | undefined;
}

/**
 * Turns a mailed or printed code, a provider's answer or a passkey into a
 * signed-in key. The waiting sign-ins live in memory only: a restart ends them
 * and the person asks again.
 */
export class SignIn {
  readonly #store: ConnectStore;
  readonly #clock: Clock;
  readonly #address: () => string;
  readonly #sendMail: SendMail | undefined;
  readonly #provider: SignInProvider | undefined;
  readonly #limits: AddressLimits;
  readonly #tally: Tally;
  readonly #codeKey = randomBytes(32);
  readonly #listed = new WaitingRoom(LISTED_WAITING);
  readonly #strangers = new WaitingRoom(STRANGERS_WAITING);
  /** By `state`. Only as many as wait in the rooms above. */
  readonly #trips = new Map<string, Trip>();
  /** By entry. In memory alone: after a restart the person shows who they are again. */
  readonly #proofs = new Map<string, ProofOfPerson>();
  #stopped = false;

  constructor(options: {
    readonly store: ConnectStore;
    readonly clock: Clock;
    readonly address: () => string;
    readonly sendMail: SendMail | undefined;
    readonly provider: SignInProvider | undefined;
    readonly tally?: Tally;
  }) {
    this.#tally = options.tally ?? new Tally(options.clock);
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

  /** What was to follow an answer that is out already does not any more. */
  stop(): void {
    this.#stopped = true;
  }

  sweep(): void {
    const now = this.#clock();
    this.#listed.sweep(now);
    this.#strangers.sweep(now);
    for (const [state, trip] of this.#trips) {
      if (this.#waiting(trip.requestId) === undefined) this.#trips.delete(state);
    }
    for (const [entryId, { until }] of this.#proofs) {
      if (until <= now) this.#proofs.delete(entryId);
    }
  }

  /**
   * Whether this sign-in counts as the person themselves: made a short while
   * ago with the server's code, or with a passkey that is still there.
   */
  proves(entryId: string): boolean {
    return this.proofOf(entryId) !== undefined;
  }

  /** The same, with what showed it: the server's code, or a passkey and the computer that added it. */
  proofOf(entryId: string): "server" | { readonly passkeyAddedBy: string } | undefined {
    const proof = this.#proofs.get(entryId);
    if (proof === undefined || proof.until <= this.#clock()) return undefined;
    if (proof.credentialId === undefined) return "server";
    const passkey = this.#store.passkeyByCredential(proof.credentialId);
    return passkey === undefined ? undefined : { passkeyAddedBy: passkey.addedBy };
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

  #begin(
    by: Waiting["by"],
    registration: ConnectRegistration,
    rest: Partial<Waiting> = {},
  ): Waiting {
    return {
      requestId: randomUUID(),
      by,
      back: undefined,
      registration,
      expiresAt: this.#clock() + CONNECT_CODE_LIFETIME_MS,
      triesUsed: 0,
      used: false,
      codeDigest: undefined,
      email: undefined,
      outcome: undefined,
      challenge: undefined,
      passkey: undefined,
      addFor: undefined,
      signsUp: false,
      accepts: this.#store.terms.current()?.from,
      ...rest,
    };
  }

  /**
   * Starts a sign-in by email. A listed and an unlisted address go through the
   * same steps and get the same answer; whether a mail follows, and whether an
   * unlisted one may sign up, is settled only after the caller has it.
   */
  startEmail(
    registration: ConnectRegistration,
    email: string,
    network: string,
  ): {
    readonly requestId: string;
    readonly expiresAt: number;
    readonly delivery: ConnectCodeDelivery;
    /** Run once the answer is on its way. */
    readonly after: () => void;
  } {
    const key = connectEmailKey(email);
    const listed = this.#store.isListed(key);
    const mails = this.#sendMail !== undefined;
    const delivery: ConnectCodeDelivery = mails
      ? this.#limits.take(key)
        ? "mail"
        : "too-many"
      : "not-set-up";
    const started = this.#begin("email", registration, { email: key });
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
        if (delivery !== "mail" || this.#stopped) return;
        const terms = this.#store.terms.current();
        const about = { to: key, code, address: this.#address(), at: this.#clock(), terms };
        const { expiresAt: until, requestId } = waiting;
        let admission: Admission = { does: "nothing" };
        try {
          const asks = { requestId, email: key, network, until, listed };
          admission = this.#store.admissions.ask(asks);
        } catch {
          // A full disk keeps new people out, and nobody who is listed.
          this.#tally.problem("A sign-up could not be written down.");
        }
        if (listed) return this.#mail("a code", codeMail(about));
        const { does, met } = admission;
        if (met !== undefined) this.#tally.count(met);
        switch (does) {
          case "code":
            // It has a place of its own now, so no stranger's request ends it.
            this.#strangers.drop(requestId);
            this.#listed.put({ ...waiting, signsUp: true }, this.#clock());
            return this.#mail("a sign-up code", signUpMail(about));
          case "waits":
            return this.#mail("a waiting list notice", waitingMail(about));
          case "nothing":
        }
      },
    };
  }

  /** Tells those who waited and were let in, here or by a command, that they may sign in now. */
  tellLetIn(): void {
    for (const to of this.#store.admissions.takeLetIn()) {
      this.#mail("a notice", letInMail({ to, address: this.#address(), at: this.#clock() }));
    }
  }

  /** A provider sign-in whose page shows a code to type, for a computer without a window. */
  startProvider(registration: ConnectRegistration): StartedInBrowser {
    return this.#startInBrowser(this.#begin("provider", registration));
  }

  /** A sign-in whose browser hands the answer back by itself. */
  startBrowser(
    registration: ConnectRegistration,
    by: BrowserWay,
    back: ConnectWayBack,
  ): StartedInBrowser {
    return this.#startInBrowser(this.#begin(by, registration, { back }));
  }

  /** The same, to add a way to sign in to the account of an entry that is signed in. */
  startAdd(addFor: StoredEntry, by: BrowserWay, back: ConnectWayBack): StartedInBrowser {
    const { name, platform, publicKey, role } = addFor;
    return this.#startInBrowser(
      this.#begin(by, { name, platform, publicKey, role }, { addFor, back }),
    );
  }

  #startInBrowser(waiting: Waiting): StartedInBrowser {
    const { by, expiresAt, requestId } = waiting;
    (waiting.addFor === undefined ? this.#strangers : this.#listed).put(waiting, this.#clock());
    return {
      requestId,
      expiresAt,
      openUrl: `${this.#address()}/sign-in/${by}?request=${requestId}`,
    };
  }

  /** The live request a passkey is still asked for. */
  #forPasskey(requestId: string): Waiting | undefined {
    const waiting = this.#waiting(requestId);
    return waiting?.by === "passkey" &&
      waiting.passkey === undefined &&
      waiting.expiresAt > this.#clock()
      ? waiting
      : undefined;
  }

  /**
   * Where the page of a passkey sign-in will hand its answer. Only a request an
   * app made has such a page. One this service's own page started has none, so
   * no link to it can be sent to anyone.
   */
  passkeyTrip(requestId: string): ConnectWayBack | undefined {
    const back = this.#forPasskey(requestId)?.back;
    return back === undefined || back.kind === "page" ? undefined : back;
  }

  /** What a browser opened a request for, while an app waits for that. */
  opened(requestId: string): "signs-in" | "adds" | undefined {
    const waiting = this.#waiting(requestId);
    if (waiting === undefined || waiting.expiresAt <= this.#clock()) return undefined;
    return waiting.addFor === undefined ? "signs-in" : "adds";
  }

  /** A new challenge for that page, in place of any it had, and what the request is for. */
  askPasskey(requestId: string):
    | {
        readonly challenge: string;
        readonly registration: ConnectRegistration;
        readonly addFor: StoredEntry | undefined;
      }
    | undefined {
    const waiting = this.#forPasskey(requestId);
    if (waiting === undefined || this.passkeyTrip(requestId) === undefined) return undefined;
    const challenge = mintToken();
    this.#update({ ...waiting, challenge });
    return { challenge, registration: waiting.registration, addFor: waiting.addFor };
  }

  /** Signs this service's own page in, with a passkey and nothing else. */
  startPage(registration: ConnectRegistration): {
    readonly requestId: string;
    readonly challenge: string;
  } {
    const challenge = mintToken();
    const waiting = this.#begin("passkey", registration, { back: { kind: "page" }, challenge });
    this.#strangers.put(waiting, this.#clock());
    return { requestId: waiting.requestId, challenge };
  }

  /** What the browser answered to the challenge, which is spent whatever `read` makes of it. */
  answerPasskey(
    requestId: string,
    read: (asked: {
      readonly challenge: string;
      readonly adds: boolean;
    }) => PasskeyOutcome | undefined,
  ): HandedBack | undefined {
    const waiting = this.#forPasskey(requestId);
    if (waiting?.challenge === undefined || waiting.back === undefined) return undefined;
    const spent = { ...waiting, challenge: undefined };
    this.#update(spent);
    const passkey = read({ challenge: waiting.challenge, adds: waiting.addFor !== undefined });
    return passkey === undefined ? undefined : this.#handBack({ ...spent, passkey }, waiting.back);
  }

  /**
   * The browser's part is over. The code it carries works once, soon, and only
   * for the key that asked, so whoever else holds the port or claims the link
   * has nothing in it.
   */
  #handBack<Back extends WayBack>(waiting: Waiting, back: Back): HandedBack<Back> {
    const { requestId } = waiting;
    const code = mintReturnCode();
    this.#update({
      ...waiting,
      codeDigest: this.#digest(requestId, code),
      expiresAt: Math.min(waiting.expiresAt, this.#clock() + RETURN_LIFETIME_MS),
    });
    return { back, requestId, code };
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
    if (waiting.by !== "provider" || waiting.outcome !== undefined) return undefined;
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
   * code that works only in the app that asked: for the browser to hand back,
   * or to show on the page. A sign-in address sent to someone else then signs
   * its sender in to nothing unless they also hand over the code.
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
      const words = `a provider sign-in was refused. ${reasonOf(error)}`.trim();
      this.#tally.problem(`A${words.slice(1)}`);
      console.error(`octant-connect: ${words}`);
      return refused;
    }
    const link = this.#store.providerLink(identity.issuer, identity.subject);
    const email = identity.email === undefined ? "" : connectEmailKey(identity.email);
    let accountEmail: string;
    if (waiting.addFor !== undefined) {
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
    const name = identity.name?.trim();
    const known: Waiting = {
      ...waiting,
      outcome: {
        issuer: identity.issuer,
        subject: identity.subject,
        email: accountEmail,
        suggestedName: isDisplayName(name) ? name : undefined,
      },
    };
    const { back } = waiting;
    if (back !== undefined && back.kind !== "page") {
      const to = this.#handBack(known, back);
      return { status: "back", to, adds: waiting.addFor !== undefined };
    }
    const code = mintDigits();
    this.#update({ ...known, codeDigest: this.#digest(waiting.requestId, code) });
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
    if (waiting === undefined || waiting.addFor !== undefined) return refused;
    const by = this.#tryCode(waiting, typed);
    if (by === undefined) return refused;
    // Listed by hand meanwhile, it needs no place any more.
    if (waiting.signsUp && !this.#store.admissions.admit(requestId)) {
      if (!this.#store.isListed(waiting.email ?? "")) return refused;
    }
    if (waiting.email !== undefined) this.#store.admissions.release(waiting.email);
    const { outcome } = waiting;
    // Read again: it may have been removed while the browser was on its way back.
    const passkey =
      waiting.passkey?.kind === "used"
        ? this.#store.passkeyByCredential(waiting.passkey.credentialId)
        : undefined;
    const email = passkey?.email ?? outcome?.email ?? waiting.email;
    if (email === undefined) return refused;
    const entry = this.#store.signIn({
      email,
      registration: waiting.registration,
      // A passkey counts as email too: an older app refuses a list that names a way it does not know.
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
      accepts: waiting.accepts,
    });
    if (entry === undefined) return refused;
    if (passkey !== undefined) this.#store.usedPasskey(passkey.credentialId);
    if (passkey !== undefined || by === "server") {
      this.#proofs.set(entry.entryId, {
        until: this.#clock() + CONNECT_PROOF_OF_PERSON_MS,
        credentialId: passkey?.credentialId,
      });
    }
    this.#mail(
      "a sign-in notice",
      signedInMail({
        to: entry.email,
        platform: PLATFORM_NAMES[entry.platform],
        address: this.#address(),
        at: entry.signedInAt,
      }),
    );
    return { status: "signed-in", entry, suggestedName: outcome?.suggestedName };
  }

  /** The same for a way to sign in: kept only now, and only for the entry that asked to add it. */
  completeAdd(requestId: string, typed: string, entry: StoredEntry): boolean {
    const waiting = this.#waiting(requestId);
    const { accountId, email, memberKey, name } = entry;
    if (waiting?.addFor?.entryId !== entry.entryId || memberKey === undefined) return false;
    if (this.#tryCode(waiting, typed) === undefined) return false;
    const { outcome, passkey } = waiting;
    if (passkey?.kind === "new") {
      const added = { ...passkey.passkey, accountId, addedBy: memberKey, addedOn: name };
      if (!this.#store.addPasskey(added)) return false;
      this.tellWaysIn(email, "passkey-added");
      return true;
    }
    if (outcome === undefined) return false;
    const { issuer, subject } = outcome;
    const link = { issuer, subject, name: this.#provider?.name ?? "" };
    if (!this.#store.linkProvider(accountId, link)) return false;
    this.tellWaysIn(email, "provider-linked");
    return true;
  }

  #tryCode(waiting: Waiting, typed: string): typeof THREAD_ROUTE.checkout | "server" | undefined {
    let code = "";
    if (waiting.back !== undefined) {
      // Read as it stands: what a browser carries could look like a code from the server.
      if (CONNECT_RETURN_CODE.test(typed)) code = typed;
    } else {
      const read = readConnectTypedCode(typed);
      if (read.kind === "server") {
        const live = !waiting.used && waiting.expiresAt > this.#clock();
        if (!live || waiting.email === undefined) return undefined;
        if (!this.#store.takeServerCode(waiting.email, read.code)) return undefined;
        this.#update({ ...waiting, used: true });
        return "server";
      }
      if (read.kind === "digits") code = read.code;
    }
    const offered = this.#digest(waiting.requestId, code);
    const matches = waiting.codeDigest !== undefined && sameText(offered, waiting.codeDigest);
    const tried = tryConnectCode(waiting, matches, this.#clock());
    this.#update(tried.next);
    return tried.accepted ? "code" : undefined;
  }

  /** Mails a person that a way to sign in to their account was added or removed. */
  tellWaysIn(to: string, what: WayInChange): void {
    this.#mail("a notice", waysInMail({ to, what, address: this.#address(), at: this.#clock() }));
  }

  /** Nothing waits for it, and one that fails is only said in the service's own output. */
  #mail(what: string, mail: Mail): void {
    void this.mail(what, mail);
  }

  /** Whether it was sent. It never is without a mail server. */
  async mail(what: string, mail: Mail): Promise<boolean> {
    if (this.#sendMail === undefined) return false;
    try {
      await this.#sendMail(mail);
      return true;
    } catch (error) {
      const words = `${what} could not be mailed. ${reasonOf(error)}`.trim();
      this.#tally.count("mail-failed");
      this.#tally.problem(`${words.charAt(0).toUpperCase()}${words.slice(1)}`);
      console.error(`octant-connect: ${words}`);
      return false;
    }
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
