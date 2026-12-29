import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import sansFace from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2" with { type: "file" };
import monoFace from "@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2" with { type: "file" };
import {
  CONNECT_CODE_LIFETIME_MS,
  type ConnectRefusalKind,
} from "@octant/contracts/octant-connect";
import {
  type ConnectPendingCode,
  readConnectTypedCode,
  tryConnectCode,
} from "@octant/domain/octant-connect-policy";
import { Schema } from "effect";
import { addressKey, readAddress } from "./address.ts";
import { SIGN_UP_MODES, SIGN_UP_NUMBERS } from "./admissions.ts";
import { ALLOWANCE_NUMBERS, type OwnNumber, readDay, readMost, typeMost } from "./allowances.ts";
import { answer, PRIVATE_HEADERS, refusal } from "./answers.ts";
import { authenticatorSetup, authenticatorStep, mintAuthenticatorSecret } from "./authenticator.ts";
import type { PanelConfig } from "./config.ts";
import { hmacBase64Url, mintDigits, mintToken, sameText, sha256Hex } from "./keys.ts";
import { type Clock, WindowCounter } from "./limits.ts";
import { panelCodeMail, panelWaysMail, type PanelWayChange, time } from "./mail.ts";
import {
  Assertion,
  Creation,
  passkeyHost,
  makePasskeyOptions,
  read,
  usePasskeyOptions,
} from "./passkeys.ts";
import type { Pulse } from "./pulse.ts";
import type { ConnectRelay } from "./relay.ts";
import type { SignIn } from "./signIn.ts";
import type { ConnectStore } from "./store.ts";
import type { Tally } from "./tally.ts";
import { CertificateWatch, readVitals } from "./vitals.ts";
import { checkAssertion, readNewPasskey } from "./webauthn.ts";

const MAX_BODY_BYTES = 16 * 1024;
const ASKED_LIFETIME_MS = 2 * 60 * 1000;
const ASKED_MOST = 100;
const HOUR_MS = 60 * 60 * 1000;
/** Left alone this long, or after this long whatever happens, the passkey is asked for again. */
const IDLE_MS = 15 * 60 * 1000;
const SESSION_MS = 8 * 60 * 60 * 1000;
const PEOPLE_SHOWN = 200;
const LOG_SHOWN = 100;
const BUSIEST_SHOWN = 10;
/** Speeds are told over at least this long, so two open panels do not make them jump. */
const SAMPLE_MS = 5_000;
/** Every operator's passkeys say they are for the same one, which is no account. */
const OPERATOR = "octant-connect-operator";

const strict = { onExcessProperty: "error" } as const;
const text = (most: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(most));
const Name = Schema.String.check(Schema.isPattern(/^(?=.*\S)[^\p{Cc}\p{Cf}]{1,40}$/u));
const People = Schema.Int.check(
  Schema.isBetween({ minimum: SIGN_UP_NUMBERS.least, maximum: SIGN_UP_NUMBERS.most }),
);

const decodeCode = Schema.decodeUnknownSync(
  Schema.Struct({
    askedId: text(64),
    code: text(64),
    authenticator: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
  }),
  strict,
);
const decodeAppCode = Schema.decodeUnknownSync(Schema.Struct({ code: text(64) }), strict);
const decodeName = Schema.decodeUnknownSync(Schema.Struct({ name: Name }), strict);
const decodePasskey = Schema.decodeUnknownSync(
  Schema.Struct({ name: Name, askedId: text(64), credential: Creation }),
  strict,
);
const decodeSignIn = Schema.decodeUnknownSync(
  Schema.Struct({ askedId: text(64), credential: Assertion }),
  strict,
);
const ABOUT_AN_ADDRESS = [
  "add",
  "let-in",
  "decline",
  "remove",
  "block",
  "unblock",
  "sign-out",
  "delete-account",
] as const;
const decodeAct = Schema.decodeUnknownSync(
  Schema.Union([
    Schema.Struct({ act: Schema.Literals(ABOUT_AN_ADDRESS), email: text(320) }),
    Schema.Struct({
      act: Schema.Literal("sign-up"),
      mode: Schema.Literals(SIGN_UP_MODES),
      perDay: People,
      mostPeople: People,
    }),
    Schema.Struct({
      act: Schema.Literal("allowance"),
      /** Of one account, or else the standard, which holds for those without numbers of their own. */
      email: Schema.optional(text(320)),
      /** As they are typed, like on the server. An empty one is the standard. */
      numbers: Schema.Array(
        Schema.Struct({
          number: Schema.Literals(ALLOWANCE_NUMBERS),
          most: Schema.String.check(Schema.isMaxLength(20)),
          lastDay: Schema.String.check(Schema.isMaxLength(10)),
        }),
      ).check(Schema.isMinLength(1), Schema.isMaxLength(ALLOWANCE_NUMBERS.length)),
    }),
    Schema.Struct({ act: Schema.Literal("remove-passkey"), name: Name }),
    Schema.Struct({ act: Schema.Literal("remove-authenticator") }),
  ]),
  strict,
);
type Act = ReturnType<typeof decodeAct>;

/** What answers somebody who has not opened it yet. */
const OPENS: ReadonlySet<string> = new Set([
  "/panel/code/send",
  "/panel/code/use",
  "/panel/passkey/ask",
  "/panel/passkey/use",
]);

const asset = (name: string) => readFileSync(join(import.meta.dirname, "page", name), "utf8");
const HTML = "text/html; charset=utf-8";
const SCRIPT = "text/javascript; charset=utf-8";
const CSS = "text/css; charset=utf-8";
const ASSETS: ReadonlyMap<string, { readonly type: string; readonly text: string }> = new Map([
  ["/", { type: HTML, text: asset("panel.html") }],
  ["/panel.css", { type: CSS, text: asset("panel.css") }],
  ["/panel.js", { type: SCRIPT, text: asset("panel.js") }],
  ["/chart.js", { type: SCRIPT, text: asset("chart.js") }],
  ["/ground.js", { type: SCRIPT, text: asset("ground.js") }],
  ["/credentials.js", { type: SCRIPT, text: asset("credentials.js") }],
]);
/** Where a face lies: in its package here, and beside the program once that is built. */
const face = (file: string) => new Uint8Array(readFileSync(resolve(import.meta.dirname, file)));
const FACES: ReadonlyMap<string, Uint8Array<ArrayBuffer>> = new Map([
  ["/fonts/geist.woff2", face(sansFace)],
  ["/fonts/geist-mono.woff2", face(monoFace)],
]);
const POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

type OpenedBy =
  | { readonly kind: "passkey"; readonly credentialId: string }
  | { readonly kind: "app"; readonly addedAt: number }
  /** A code alone, from before anything was added. */
  | { readonly kind: "code" };

interface Session {
  readonly by: OpenedBy;
  /** What the log calls whoever did something with it. */
  readonly name: string;
  readonly resets: number;
  readonly until: number;
  idleAt: number;
  /** What an authenticator app is being given, until a code from it shows that it has it. */
  adding: string | undefined;
}

interface SentCode extends ConnectPendingCode {
  /** Keyed with this process's own key. */
  readonly digest: string;
  /** One from before everybody was put out on the server works no more. */
  readonly resets: number;
}

export interface PanelDependencies {
  readonly config: PanelConfig;
  /** Where the service itself is. */
  readonly address: () => string;
  readonly dataDir: string;
  readonly store: ConnectStore;
  readonly signIn: SignIn;
  /** Whether there is a mail server. Without one, codes go to the service's own output. */
  readonly mails: boolean;
  readonly relay: ConnectRelay;
  readonly tally: Tally;
  readonly pulse: Pulse;
  readonly clock: Clock;
  readonly say: (line: string) => void;
}

/**
 * The page for whoever runs the service: who may sign in, how much is used and
 * what went wrong. It has a listener of its own, so the service's address never
 * answers for it. A code sent to the operator's address opens it the first time;
 * a passkey or an authenticator app can be added then. It shows nothing of what
 * the relay carries, which the service cannot read.
 */
export class Panel {
  readonly #on: PanelDependencies;
  readonly #host: string;
  readonly #rpId: string;
  readonly #cookie: string;
  readonly #secure: boolean;
  readonly #startedAt: number;
  readonly #certificate: CertificateWatch;
  readonly #tries: WindowCounter;
  readonly #codesSent: WindowCounter;
  /** Wrong codes from the app beside a right one that was sent: somebody reads the operator's mail. */
  readonly #appMissed: WindowCounter;
  readonly #codeKey = randomBytes(32);
  readonly #codes = new Map<string, SentCode>();
  /** What a browser was asked to sign, once each. */
  readonly #asked = new Map<string, { readonly challenge: string; readonly until: number }>();
  /** By the digest of what the browser holds. In memory alone, so a restart signs everyone out. */
  readonly #sessions = new Map<string, Session>();
  #sample: { readonly at: number; readonly carried: ReadonlyMap<string, number> } | undefined;
  #speeds: ReadonlyMap<string, number> = new Map();

  constructor(dependencies: PanelDependencies) {
    this.#on = dependencies;
    const { address } = dependencies.config;
    this.#host = new URL(address).host;
    this.#rpId = passkeyHost(address) ?? "";
    this.#secure = address.startsWith("https:");
    this.#cookie = `${this.#secure ? "__Host-" : ""}octant-connect-panel`;
    this.#startedAt = dependencies.clock();
    this.#certificate = new CertificateWatch(dependencies.address());
    // For everyone together: it is a private address, and a few people use it.
    const { clock } = dependencies;
    this.#tries = new WindowCounter({ clock, windowMs: 60_000, limit: 30, capacity: 1 });
    this.#codesSent = new WindowCounter({ clock, windowMs: HOUR_MS, limit: 5, capacity: 1 });
    this.#appMissed = new WindowCounter({ clock, windowMs: 24 * HOUR_MS, limit: 10, capacity: 1 });
  }

  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // Another name that leads here is another site's, and no page of it may ask.
    if (request.headers.get("host") !== this.#host) return refusal("not-found");
    if (request.method === "GET") {
      const held = ASSETS.get(url.pathname);
      if (held !== undefined) {
        return new Response(held.text, {
          headers: {
            ...PRIVATE_HEADERS,
            "content-security-policy": POLICY,
            "content-type": held.type,
          },
        });
      }
      const letters = FACES.get(url.pathname);
      if (letters !== undefined) {
        return new Response(letters, {
          headers: {
            ...PRIVATE_HEADERS,
            "cache-control": "private, max-age=86400",
            "content-type": "font/woff2",
          },
        });
      }
      if (url.pathname === "/panel/ways") return answer(this.#ways());
      const session = this.#session(request);
      if (session === undefined) return refusal("not-signed-in");
      if (url.pathname === "/panel/state") return answer(await this.#state(session));
      if (url.pathname === "/panel/people") {
        return answer(this.#people(url.searchParams.get("find") ?? ""));
      }
      return refusal("not-found");
    }
    if (request.method !== "POST") return refusal("not-found");
    if (request.headers.get("origin") !== this.#on.config.address) return refusal("not-allowed");
    if (request.headers.get("content-type") !== "application/json") return refusal("invalid");
    const body = await request.text();
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) return refusal("invalid");
    const open = await this.#open(url.pathname, body);
    if (open !== undefined) return open;
    const session = this.#session(request);
    if (session === undefined) return refusal("not-signed-in");
    if (url.pathname === "/panel/sign-out") {
      for (const [digest, each] of this.#sessions) {
        if (each === session) this.#sessions.delete(digest);
      }
      return this.#withCookie(answer({ status: "ok" }), "", 0);
    }
    const added = this.#add(url.pathname, body, session);
    if (added !== undefined) return added;
    if (url.pathname !== "/panel/act") return refusal("not-found");
    const act = read(decodeAct, body);
    return act === undefined ? refusal("invalid") : this.#do(act, session);
  }

  // Opening it: a passkey, or a code that was sent and, once there is an app for it, one from there.

  /** Before anything is added a code alone opens it. Afterwards that takes the app's code too. */
  #takesCodes(): boolean {
    const { operators } = this.#on.store;
    return operators.authenticator() !== undefined || operators.passkeys().length === 0;
  }

  #ways(): object {
    const { mails, store } = this.#on;
    return {
      status: "ok",
      passkey: store.operators.passkeys().length > 0,
      code: this.#takesCodes(),
      authenticator: store.operators.authenticator() !== undefined,
      mails,
    };
  }

  async #open(path: string, body: string): Promise<Response | undefined> {
    if (!OPENS.has(path)) return undefined;
    const wait = this.#tries.take("all");
    if (wait > 0) return refusal("too-many", wait);
    switch (path) {
      case "/panel/code/send":
        return await this.#sendCode();
      case "/panel/code/use":
        return this.#useCode(read(decodeCode, body));
      case "/panel/passkey/ask": {
        const { askedId, challenge } = this.#ask();
        return answer({ status: "ok", askedId, options: usePasskeyOptions(challenge, this.#rpId) });
      }
      default:
        return this.#usePasskey(read(decodeSignIn, body));
    }
  }

  /** To the operator's address and no other, so the page asks for none. */
  async #sendCode(): Promise<Response> {
    const { clock, config, say, signIn, store } = this.#on;
    if (!this.#takesCodes()) return refusal("not-offered");
    // Counted anew after a reset, so nobody who kept asking holds the operator up.
    const resets = store.operators.resets();
    const wait = this.#codesSent.take(String(resets));
    if (wait > 0) return refusal("too-many", wait);
    const now = clock();
    for (const [id, { expiresAt }] of this.#codes) if (expiresAt <= now) this.#codes.delete(id);
    const askedId = randomUUID();
    const code = mintDigits();
    const expiresAt = now + CONNECT_CODE_LIFETIME_MS;
    const digest = this.#digest(askedId, code);
    this.#codes.set(askedId, { digest, resets, expiresAt, triesUsed: 0, used: false });
    const about = { to: config.email, code, address: config.address, at: now };
    const mailed = await signIn.mail("a code for the panel", panelCodeMail(about));
    // Whoever reads this output runs the service already.
    if (!mailed) {
      say(
        `octant-connect: code for the panel: ${code.slice(0, 4)} ${code.slice(4)}. It works once, until ${time(expiresAt)}.`,
      );
    }
    return answer({ status: "ok", askedId, sentTo: mailed ? "mail" : "log" });
  }

  #digest(askedId: string, code: string): string {
    return hmacBase64Url(this.#codeKey, `${askedId}|${code}`);
  }

  #useCode(said: ReturnType<typeof decodeCode> | undefined): Response {
    const { clock, store, tally } = this.#on;
    const held = said === undefined ? undefined : this.#codes.get(said.askedId);
    if (
      said === undefined ||
      held === undefined ||
      held.resets !== store.operators.resets() ||
      !this.#takesCodes()
    ) {
      return refusal("code-refused");
    }
    const now = clock();
    const typed = readConnectTypedCode(said.code);
    const isCode =
      typed.kind === "digits" && sameText(this.#digest(said.askedId, typed.code), held.digest);
    const app = store.operators.authenticator();
    const step =
      app === undefined ? undefined : authenticatorStep(app.secret, said.authenticator ?? "", now);
    const isApp = app === undefined || (step !== undefined && step > app.lastStep);
    if (isCode && app !== undefined) {
      const wait = this.#appMissed.take("all");
      if (wait > 0) return refusal("too-many", wait);
      if (isApp) this.#appMissed.giveBack("all");
      else
        tally.problem(
          "A right code for the panel came with a wrong one from the authenticator app.",
        );
    }
    // One answer for both, so nobody learns which of the two was right.
    const { accepted, next } = tryConnectCode(held, isCode && isApp, now);
    this.#codes.set(said.askedId, next);
    if (!accepted) return refusal("code-refused");
    if (step !== undefined && !store.operators.usedAuthenticator(step)) {
      return refusal("code-refused");
    }
    return this.#start(
      app === undefined ? "Code" : "Code and authenticator app",
      app === undefined ? { kind: "code" } : { kind: "app", addedAt: app.addedAt },
    );
  }

  #usePasskey(said: ReturnType<typeof decodeSignIn> | undefined): Response {
    const { operators } = this.#on.store;
    const challenge = said === undefined ? undefined : this.#spend(said.askedId);
    const held = said === undefined ? undefined : operators.passkey(said.credential.id);
    if (said === undefined || challenge === undefined || held === undefined) {
      return refusal("code-refused");
    }
    const { credential } = said;
    const asked = { ...this.#site(), challenge };
    if (checkAssertion({ ...asked, credential, held, accountId: OPERATOR }) === undefined) {
      return refusal("code-refused");
    }
    operators.usedPasskey(held.credentialId);
    return this.#start(held.name, { kind: "passkey", credentialId: held.credentialId });
  }

  // Adding what opens it from then on, once it is open.

  #add(path: string, body: string, session: Session): Response | undefined {
    const { clock, config, store } = this.#on;
    const { operators } = store;
    switch (path) {
      case "/panel/passkey/new": {
        const said = read(decodeName, body);
        if (said === undefined) return refusal("invalid");
        // Said before the browser makes one that could not be kept.
        const kind = operators.refuses(said.name.trim());
        if (kind !== undefined) return answer({ status: "refused", kind }, 409);
        const { askedId, challenge } = this.#ask();
        const options = makePasskeyOptions({
          challenge,
          rpId: this.#rpId,
          user: { id: OPERATOR, name: "Octant Connect panel" },
          held: operators.passkeys().map(({ credentialId }) => credentialId),
        });
        return answer({ status: "ok", askedId, options });
      }
      case "/panel/passkey/add": {
        const said = read(decodePasskey, body);
        const challenge = said === undefined ? undefined : this.#spend(said.askedId);
        if (said === undefined || challenge === undefined) return refusal("code-refused");
        const { credential } = said;
        const passkey = readNewPasskey({ ...this.#site(), challenge, credential });
        const name = said.name.trim();
        if (passkey === undefined || !operators.addPasskey({ ...passkey, name })) {
          return refusal("code-refused");
        }
        return this.#added(session, "add-passkey", name);
      }
      case "/panel/authenticator/new": {
        if (operators.authenticator() !== undefined) return refusal("not-allowed");
        const secret = mintAuthenticatorSecret();
        session.adding = secret;
        return answer({
          status: "ok",
          secret,
          ...authenticatorSetup(secret, new URL(config.address).host),
        });
      }
      case "/panel/authenticator/add": {
        const said = read(decodeAppCode, body);
        const secret = session.adding;
        if (said === undefined || secret === undefined) return refusal("code-refused");
        const step = authenticatorStep(secret, said.code, clock());
        if (step === undefined || !operators.addAuthenticator(secret, step)) {
          return refusal("code-refused");
        }
        session.adding = undefined;
        return this.#added(session, "add-authenticator", "");
      }
      default:
        return undefined;
    }
  }

  #added(session: Session, what: PanelWayChange, about: string): Response {
    // A code alone opens it no more, so whoever came in by one elsewhere is out.
    for (const [digest, each] of this.#sessions) {
      if (each !== session && each.by.kind === "code") this.#sessions.delete(digest);
    }
    this.#on.store.operators.log({ by: session.name, what, about });
    this.#tellWays(what);
    return answer({ status: "ok" });
  }

  #tellWays(what: PanelWayChange): void {
    const { clock, config, signIn } = this.#on;
    const about = { to: config.email, what, address: config.address, at: clock() };
    void signIn.mail("a notice", panelWaysMail(about));
  }

  #site(): { readonly origin: string; readonly rpId: string } {
    return { origin: this.#on.config.address, rpId: this.#rpId };
  }

  #ask(): { readonly askedId: string; readonly challenge: string } {
    const now = this.#on.clock();
    for (const [id, { until }] of this.#asked) {
      if (until <= now || this.#asked.size >= ASKED_MOST) this.#asked.delete(id);
    }
    const asked = { askedId: randomUUID(), challenge: mintToken() };
    this.#asked.set(asked.askedId, {
      challenge: asked.challenge,
      until: now + ASKED_LIFETIME_MS,
    });
    return asked;
  }

  #spend(askedId: string): string | undefined {
    const asked = this.#asked.get(askedId);
    this.#asked.delete(askedId);
    return asked !== undefined && asked.until > this.#on.clock() ? asked.challenge : undefined;
  }

  #start(name: string, by: OpenedBy): Response {
    const token = mintToken();
    const now = this.#on.clock();
    this.#sessions.set(sha256Hex(token), {
      by,
      name,
      resets: this.#on.store.operators.resets(),
      until: now + SESSION_MS,
      idleAt: now + IDLE_MS,
      adding: undefined,
    });
    return this.#withCookie(answer({ status: "ok" }), token, SESSION_MS / 1000);
  }

  #withCookie(response: Response, token: string, seconds: number): Response {
    response.headers.set(
      "set-cookie",
      `${this.#cookie}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${String(seconds)}${this.#secure ? "; Secure" : ""}`,
    );
    return response;
  }

  /** Whether what opened it still would, and nobody put everybody out on the server. */
  #stands({ by, resets }: Session): boolean {
    const { operators } = this.#on.store;
    if (resets !== operators.resets()) return false;
    switch (by.kind) {
      case "passkey":
        return operators.passkey(by.credentialId) !== undefined;
      case "app":
        return operators.authenticator()?.addedAt === by.addedAt;
      case "code":
        return true;
    }
  }

  #session(request: Request): Session | undefined {
    const now = this.#on.clock();
    for (const [digest, { idleAt, until }] of this.#sessions) {
      if (idleAt <= now || until <= now) this.#sessions.delete(digest);
    }
    const token = request.headers
      .get("cookie")
      ?.split(";")
      .map((pair) => pair.trim().split("="))
      .find(([name]) => name === this.#cookie)?.[1];
    if (token === undefined || token === "") return undefined;
    const session = this.#sessions.get(sha256Hex(token));
    if (session === undefined || !this.#stands(session)) return undefined;
    // The page asks for news by itself, and that is nobody being there.
    if (request.headers.get("octant-panel-news") !== "1") session.idleAt = now + IDLE_MS;
    return session;
  }

  // What it shows.

  #speedOf(carried: ReadonlyMap<string, number>): ReadonlyMap<string, number> {
    const at = performance.now();
    if (this.#sample === undefined) this.#sample = { at, carried };
    const since = at - this.#sample.at;
    if (since < SAMPLE_MS) return this.#speeds;
    const { carried: before } = this.#sample;
    this.#speeds = new Map(
      [...carried].map(([id, bytes]) => {
        // An account that was forgotten between two samples starts from nothing again.
        const more = Math.max(0, bytes - (before.get(id) ?? 0));
        return [id, (more * 1000) / since];
      }),
    );
    this.#sample = { at, carried };
    return this.#speeds;
  }

  async #state(session: Session): Promise<object> {
    const { clock, dataDir, pulse, relay, store, tally } = this.#on;
    const used = relay.use();
    pulse.beat(used);
    const { accounts, ...use } = used;
    const speeds = this.#speedOf(
      new Map(accounts.map((each) => [each.accountId, each.carriedBytes])),
    );
    const using = new Map(accounts.map((each) => [each.accountId, each]));
    const met = tally.byAccount();
    const busiest = [...new Set([...using.keys(), ...met.keys()])]
      .map((accountId) => {
        const held = using.get(accountId);
        return {
          accountId,
          sockets: held?.sockets ?? 0,
          computers: held?.computers ?? 0,
          connections: held?.connections ?? 0,
          bytesPerSecond: Math.round(speeds.get(accountId) ?? 0),
          limitsMet: met.get(accountId) ?? 0,
        };
      })
      .sort(
        (one, other) =>
          other.bytesPerSecond - one.bytesPerSecond ||
          other.sockets - one.sockets ||
          other.limitsMet - one.limitsMet,
      )
      .slice(0, BUSIEST_SHOWN);
    const emails = store.emailsOf(busiest.map(({ accountId }) => accountId));
    const { admissions, allowances, library, operators } = store;
    const app = operators.authenticator();
    const { allBytes, takes } = library.rules();
    const standard = allowances.standard();
    return {
      status: "ok",
      at: clock(),
      startedAt: this.#startedAt,
      address: this.#on.address(),
      you: session.name,
      signUp: { ...admissions.rules(), today: admissions.today() },
      people: store.addresses().length,
      waiting: admissions.waiting(),
      blocked: admissions.blocked(),
      use: {
        ...use,
        bytesPerSecond: Math.round([...speeds.values()].reduce((sum, each) => sum + each, 0)),
      },
      busiest: busiest.map(({ accountId, ...each }) => ({
        ...each,
        email: emails.get(accountId) ?? "",
      })),
      day: pulse.day(),
      met: tally.counts(),
      problems: tally.problems(),
      server: await readVitals(dataDir),
      certificateEndsAt: await this.#certificate.end(clock()),
      backedUpAt: store.backedUpAt(),
      library: { takes, used: library.spaceOfAll().bytes, total: allBytes },
      standard: Object.fromEntries(
        ALLOWANCE_NUMBERS.map((number) => [number, typeMost(number, standard[number])]),
      ),
      passkeys: operators.passkeys().map(({ addedAt, lastUsedAt, name }) => ({
        name,
        addedAt,
        lastUsedAt,
        current: session.by.kind === "passkey" && name === session.name,
      })),
      authenticator:
        app === undefined ? undefined : { addedAt: app.addedAt, lastUsedAt: app.lastUsedAt },
      mails: this.#on.mails,
      log: operators.logged(LOG_SHOWN),
    };
  }

  #people(find: string): object {
    const { relay, store } = this.#on;
    const online = new Map(relay.use().accounts.map((each) => [each.accountId, each.connections]));
    const kept = new Map(store.library.accounts().map((each) => [each.accountId, each.bytes]));
    // One more than is shown, to say that there are more.
    const people = store.people(find.trim().toLowerCase().slice(0, 320), PEOPLE_SHOWN + 1);
    const { room } = store.allowances.standard();
    const own = store.allowances.ownOfAll(people.flatMap(({ accountId }) => accountId ?? []));
    return {
      status: "ok",
      more: people.length > PEOPLE_SHOWN,
      people: people.slice(0, PEOPLE_SHOWN).map(({ accountId, ...person }) => {
        const its = own.get(accountId ?? "") ?? new Map<never, never>();
        const most = its.get("room")?.most ?? room;
        return {
          ...person,
          hasAccount: accountId !== undefined,
          connected: accountId !== undefined && online.has(accountId),
          libraryBytes: kept.get(accountId ?? "") ?? 0,
          ...(Number.isFinite(most) ? { mostBytes: most } : {}),
          numbers: Object.fromEntries(
            [...its].map(([number, { lastDay, most: typed }]) => [
              number,
              { most: typeMost(number, typed), lastDay },
            ]),
          ),
        };
      }),
    };
  }

  // What it does.

  /** Keeps all of the numbers that were typed or none of them, and says what to write down of it. */
  #changeNumbers({
    email: typed,
    numbers,
  }: Extract<Act, { readonly act: "allowance" }>): string | { readonly kind: ConnectRefusalKind } {
    const { store } = this.#on;
    const { allowances } = store;
    const email = typed === undefined ? undefined : addressKey(typed);
    const accountId = email === undefined ? undefined : store.accountId(email);
    if (typed !== undefined && accountId === undefined) return { kind: "not-found" };
    const standard = allowances.standard();
    const before = accountId === undefined ? undefined : allowances.own(accountId);
    const said: string[] = [];
    const changes: Array<() => void> = [];
    for (const { lastDay: day, most: amount, number } of numbers) {
      const isEmpty = amount.trim() === "";
      const held: Partial<OwnNumber> | undefined =
        before === undefined ? { most: standard[number] } : before.get(number);
      // It is shown with three decimals at most, so what says the same as before is the same.
      const isSame = held?.most !== undefined && typeMost(number, held.most) === amount.trim();
      const most = isSame ? held.most : readMost(number, amount);
      const lastDay = readDay(day);
      const isDay = day === "" || (lastDay !== undefined && !allowances.isOver(lastDay));
      // The standard is always a number and has no last day. An empty one of an account has none either.
      const fits = before === undefined ? !isEmpty && day === "" : !isEmpty || day === "";
      if (!fits || !isDay || (!isEmpty && most === undefined)) return { kind: "invalid" };
      if (held?.most === most && held?.lastDay === lastDay) continue;
      const until = lastDay === undefined ? "" : ` until ${lastDay}`;
      said.push(`${number} ${most === undefined ? "standard" : typeMost(number, most)}${until}`);
      changes.push(() => {
        if (accountId !== undefined) {
          allowances.setOwn(accountId, number, most === undefined ? undefined : { most, lastDay });
        } else if (most !== undefined) allowances.setStandard({ [number]: most });
      });
    }
    if (changes.length === 0) return { kind: "not-found" };
    for (const change of changes) change();
    return `${email ?? "everybody"}: ${said.join(", ")}`;
  }

  #do(act: Act, session: Session): Response {
    const { relay, signIn, store } = this.#on;
    const { admissions, operators } = store;
    const done = (what: string, about: string, did: boolean): Response => {
      if (!did) return refusal("not-found");
      operators.log({ by: session.name, what, about });
      signIn.tellLetIn();
      // Whoever lost the right to be here is out at once.
      relay.sweep();
      return answer({ status: "ok" });
    };
    if (act.act === "sign-up") {
      const { mode, mostPeople, perDay } = act;
      admissions.setRules({ mode, mostPeople, perDay });
      const about = `${mode}, ${String(perDay)} a day, ${String(mostPeople)} in all`;
      return done("sign-up", about, true);
    }
    if (act.act === "allowance") {
      const about = this.#changeNumbers(act);
      return typeof about === "string" ? done(act.act, about, true) : refusal(about.kind);
    }
    if (act.act === "remove-passkey" || act.act === "remove-authenticator") {
      const about = act.act === "remove-passkey" ? act.name : "";
      const did =
        act.act === "remove-passkey"
          ? operators.removePasskey(act.name)
          : operators.removeAuthenticator();
      if (did) this.#tellWays(act.act);
      return done(act.act, about, did);
    }
    // One that is here already can be taken off, however it is written.
    const email = act.act === "add" ? readAddress(act.email) : addressKey(act.email);
    if (email === undefined) return refusal("invalid");
    switch (act.act) {
      case "add":
        return done(act.act, email, store.addAddress(email));
      case "let-in": {
        if (!admissions.isWaiting(email)) return refusal("not-found");
        store.addAddress(email);
        return done(act.act, email, true);
      }
      case "decline":
        return done(act.act, email, admissions.stopWaiting(email));
      case "remove":
        return done(act.act, email, store.removeAddress(email));
      case "block":
        return done(act.act, email, store.blockAddress(email));
      case "unblock":
        return done(act.act, email, admissions.unblock(email));
      case "sign-out":
        return done(act.act, email, store.signOutAddress(email) > 0);
      case "delete-account":
        return done(act.act, email, store.deleteAccount(email));
    }
  }
}
