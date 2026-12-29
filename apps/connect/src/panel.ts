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
import {
  type Allowance,
  ALLOWANCE_NUMBERS,
  type AllowanceChange,
  type AllowanceNumber,
  type OwnNumber,
  readDay,
  readMost,
  readPlanName,
  STANDARD_PLAN,
  typeMost,
} from "./allowances.ts";
import { answer, PRIVATE_HEADERS, refusal } from "./answers.ts";
import { authenticatorSetup, authenticatorStep, mintAuthenticatorSecret } from "./authenticator.ts";
import type { PanelConfig } from "./config.ts";
import { UNUSED_MONTHS } from "./departures.ts";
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
import { FORGOTTEN } from "./operators.ts";
import type { Pulse } from "./pulse.ts";
import type { ConnectRelay } from "./relay.ts";
import type { SignIn } from "./signIn.ts";
import type { ConnectStore } from "./store.ts";
import type { Tally } from "./tally.ts";
import { readTerms } from "./terms.ts";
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
  "forget",
] as const;
const Most = Schema.String.check(Schema.isMaxLength(20));
const LastDay = Schema.String.check(Schema.isMaxLength(10));
/** As they are typed, like on the server. An empty one is the standard. */
const PlanNumbers = Schema.Array(
  Schema.Struct({ number: Schema.Literals(ALLOWANCE_NUMBERS), most: Most }),
).check(Schema.isMaxLength(ALLOWANCE_NUMBERS.length));
const decodeAct = Schema.decodeUnknownSync(
  Schema.Union([
    Schema.Struct({ act: Schema.Literals(ABOUT_AN_ADDRESS), email: text(320) }),
    Schema.Struct({
      act: Schema.Literal("sign-up"),
      mode: Schema.Literals(SIGN_UP_MODES),
      perDay: People,
      mostPeople: People,
    }),
    Schema.Struct({ act: Schema.Literal("add-plan"), name: text(80), numbers: PlanNumbers }),
    Schema.Struct({
      act: Schema.Literal("change-plan"),
      plan: text(64),
      /** Only a new one, so that a form from before takes no other change back. */
      name: Schema.optional(text(80)),
      numbers: PlanNumbers,
    }),
    Schema.Struct({ act: Schema.Literal("remove-plan"), plan: text(64) }),
    /** Which plan one account has. */
    Schema.Struct({
      act: Schema.Literal("plan"),
      email: text(320),
      plan: text(64),
      lastDay: LastDay,
    }),
    /** What one account has of its own. An empty one goes by its plan. */
    Schema.Struct({
      act: Schema.Literal("allowance"),
      email: text(320),
      numbers: Schema.Array(
        Schema.Struct({
          number: Schema.Literals(ALLOWANCE_NUMBERS),
          most: Most,
          lastDay: LastDay,
        }),
      ).check(Schema.isMinLength(1), Schema.isMaxLength(ALLOWANCE_NUMBERS.length)),
    }),
    /**
     * The two pages, and the day that the terms on the first of them hold from.
     * What is left out stays as it is.
     */
    Schema.Struct({
      act: Schema.Literal("terms"),
      terms: Schema.optional(text(500)),
      privacy: Schema.optional(text(500)),
      from: Schema.optional(LastDay),
    }),
    Schema.Struct({ act: Schema.Literal("no-terms") }),
    /** Without a number no account is deleted for not being used. */
    Schema.Struct({
      act: Schema.Literal("unused"),
      months: Schema.optional(
        Schema.Int.check(
          Schema.isBetween({ minimum: UNUSED_MONTHS.least, maximum: UNUSED_MONTHS.most }),
        ),
      ),
    }),
    Schema.Struct({ act: Schema.Literal("remove-passkey"), name: Name }),
    Schema.Struct({ act: Schema.Literal("remove-authenticator") }),
  ]),
  strict,
);
type Act = ReturnType<typeof decodeAct>;
type ActOf<Name extends Act["act"]> = Extract<Act, { readonly act: Name }>;
/** What to write down of a change, or why there was none. */
type Changed =
  | string
  | { readonly kind: ConnectRefusalKind }
  /** The panel's page alone knows this one. */
  | { readonly kind: "plan-name-taken" };

/** Numbers as somebody would type them. */
const typed = (numbers: Partial<Allowance>): Partial<Record<AllowanceNumber, string>> =>
  Object.fromEntries(
    ALLOWANCE_NUMBERS.flatMap((number) => {
      const most = numbers[number];
      return most === undefined ? [] : [[number, typeMost(number, most)]];
    }),
  );

/** A plan and what is new about its numbers, for the log. */
const named = (name: string, change: AllowanceChange): string => {
  const said = [...change].map(
    ([number, most]) => `${number} ${most === undefined ? "standard" : typeMost(number, most)}`,
  );
  return said.length === 0 ? name : `${name}: ${said.join(", ")}`;
};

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
        return answer(
          this.#people(url.searchParams.get("find") ?? "", url.searchParams.get("plan") ?? ""),
        );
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
    const { admissions, allowances, departures, library, operators, terms } = store;
    const current = terms.current();
    const app = operators.authenticator();
    const { allBytes, takes } = library.rules();
    const having = allowances.accountsByPlan();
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
      /** The standard is the first of them. */
      plans: allowances.plans().map(({ name, numbers, planId }) => ({
        plan: planId,
        name,
        accounts: having.get(planId) ?? 0,
        numbers: typed(numbers),
      })),
      ...(current === undefined ? {} : { terms: { ...current, ...terms.progress(current.from) } }),
      unusedMonths: departures.unusedMonths(),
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

  #people(find: string, plan: string): object {
    const { relay, store } = this.#on;
    const { allowances, departures, terms } = store;
    const online = new Map(relay.use().accounts.map((each) => [each.accountId, each.connections]));
    const kept = new Map(store.library.accounts().map((each) => [each.accountId, each.bytes]));
    // One more than is shown, to say that there are more.
    const people = store.people(
      find.trim().toLowerCase().slice(0, 320),
      PEOPLE_SHOWN + 1,
      plan === "" ? undefined : plan,
    );
    return {
      status: "ok",
      more: people.length > PEOPLE_SHOWN,
      people: people.slice(0, PEOPLE_SHOWN).map(({ accountId, ...person }) => {
        if (accountId === undefined) {
          return { ...person, hasAccount: false, connected: false, libraryBytes: 0, numbers: {} };
        }
        const { room } = allowances.of(accountId);
        const held = allowances.heldPlan(accountId);
        return {
          ...person,
          hasAccount: true,
          connected: online.has(accountId),
          libraryBytes: kept.get(accountId) ?? 0,
          ...(Number.isFinite(room) ? { mostBytes: room } : {}),
          plan: { plan: held?.planId ?? STANDARD_PLAN, lastDay: held?.lastDay },
          numbers: Object.fromEntries(
            [...allowances.own(accountId)].map(([number, { lastDay, most }]) => [
              number,
              { most: typeMost(number, most), lastDay },
            ]),
          ),
          accepted: terms.accepted(accountId),
          goesAt: departures.order(accountId)?.dueAt,
        };
      }),
    };
  }

  // What it does.

  /** A day that was typed and is still to come. Undefined when it is neither that nor empty. */
  #dayTyped(day: string): { readonly lastDay: string | undefined } | undefined {
    const lastDay = readDay(day);
    const fits = lastDay !== undefined && !this.#on.store.allowances.isOver(lastDay);
    return day === "" || fits ? { lastDay } : undefined;
  }

  /**
   * What is new among the numbers that were typed for a plan, all of them or
   * none. An empty one goes by the standard, which itself has every number.
   */
  #numbersTyped(
    numbers: ActOf<"add-plan">["numbers"],
    before: Partial<Allowance>,
    isStandard: boolean,
  ): AllowanceChange | undefined {
    const change = new Map<AllowanceNumber, number | undefined>();
    for (const { most: amount, number } of numbers) {
      const isEmpty = amount.trim() === "";
      const held = before[number];
      // It is shown with three decimals at most, so what says the same as before is the same.
      const isSame = held === undefined ? isEmpty : typeMost(number, held) === amount.trim();
      const most = isSame ? held : readMost(number, amount);
      if (isEmpty ? isStandard : !isSame && most === undefined) return undefined;
      if (most !== held) change.set(number, most);
    }
    return change;
  }

  #addPlan({ name: typedName, numbers }: ActOf<"add-plan">): Changed {
    const { allowances } = this.#on.store;
    const name = readPlanName(typedName);
    const change = this.#numbersTyped(numbers, {}, false);
    if (name === undefined || change === undefined) return { kind: "invalid" };
    const plan = allowances.makePlan(name, change);
    return plan === undefined ? { kind: "plan-name-taken" } : named(name, change);
  }

  #changePlan({ name: typedName, numbers, plan: planId }: ActOf<"change-plan">): Changed {
    const { allowances } = this.#on.store;
    const plan = allowances.plan(planId);
    if (plan === undefined) return { kind: "not-found" };
    const name = typedName === undefined ? plan.name : readPlanName(typedName);
    const change = this.#numbersTyped(numbers, plan.numbers, planId === STANDARD_PLAN);
    if (name === undefined || change === undefined) return { kind: "invalid" };
    if (name === plan.name && change.size === 0) return { kind: "not-found" };
    const did = allowances.changePlan(planId, { name, numbers: change });
    if (did === "name-taken") return { kind: "plan-name-taken" };
    if (did === "not-found") return { kind: did };
    return named(name === plan.name ? name : `${plan.name}, now ${name}`, change);
  }

  #removePlan({ plan: planId }: ActOf<"remove-plan">): Changed {
    const { allowances } = this.#on.store;
    const plan = allowances.plan(planId);
    if (planId === STANDARD_PLAN) return { kind: "invalid" };
    const had = allowances.removePlan(planId);
    if (plan === undefined || had === undefined) return { kind: "not-found" };
    return `${plan.name}, which ${String(had.length)} had`;
  }

  /** Which plan one account has from now on. */
  #givePlan({ email: typedEmail, lastDay: day, plan: planId }: ActOf<"plan">): Changed {
    const { store } = this.#on;
    const { allowances } = store;
    const email = addressKey(typedEmail) ?? "";
    const accountId = store.accountId(email);
    const plan = allowances.plan(planId);
    if (accountId === undefined || plan === undefined) return { kind: "not-found" };
    const last = this.#dayTyped(day);
    if (last === undefined || (planId === STANDARD_PLAN && day !== "")) return { kind: "invalid" };
    const held = allowances.heldPlan(accountId);
    if ((held?.planId ?? STANDARD_PLAN) === planId && held?.lastDay === last.lastDay) {
      return { kind: "not-found" };
    }
    allowances.givePlan(accountId, { planId, lastDay: last.lastDay });
    return `${email}: ${plan.name}${last.lastDay === undefined ? "" : ` until ${last.lastDay}`}`;
  }

  /** Keeps all of the numbers that were typed for one account or none of them. */
  #changeNumbers({ email: typedEmail, numbers }: ActOf<"allowance">): Changed {
    const { store } = this.#on;
    const { allowances } = store;
    const email = addressKey(typedEmail) ?? "";
    const accountId = store.accountId(email);
    if (accountId === undefined) return { kind: "not-found" };
    const before = allowances.own(accountId);
    const said: string[] = [];
    const changes: Array<readonly [AllowanceNumber, OwnNumber | undefined]> = [];
    for (const { lastDay: day, most: amount, number } of numbers) {
      const isEmpty = amount.trim() === "";
      const held = before.get(number);
      const isSame = held !== undefined && typeMost(number, held.most) === amount.trim();
      const most = isSame ? held.most : readMost(number, amount);
      const last = this.#dayTyped(day);
      // Without a number there is nothing that a last day could be of.
      if (last === undefined || (isEmpty ? day !== "" : most === undefined)) {
        return { kind: "invalid" };
      }
      const { lastDay } = last;
      if (held?.most === most && held?.lastDay === lastDay) continue;
      const until = lastDay === undefined ? "" : ` until ${lastDay}`;
      said.push(`${number} ${most === undefined ? "by the plan" : typeMost(number, most)}${until}`);
      changes.push([number, most === undefined ? undefined : { most, lastDay }]);
    }
    if (changes.length === 0) return { kind: "not-found" };
    for (const [number, own] of changes) allowances.setOwn(accountId, number, own);
    return `${email}: ${said.join(", ")}`;
  }

  #setTerms({ from, privacy, terms: page }: ActOf<"terms">): Changed {
    const { terms } = this.#on.store;
    const held = terms.current();
    const next = readTerms({
      terms: page ?? held?.terms ?? "",
      privacy: privacy ?? held?.privacy ?? "",
      from: from ?? held?.from ?? "",
    });
    if (typeof next === "string") return { kind: "invalid" };
    if (held?.from === next.from && held.terms === next.terms && held.privacy === next.privacy) {
      return { kind: "not-found" };
    }
    terms.set(next);
    return `that hold from ${next.from}: ${next.terms} and ${next.privacy}`;
  }

  #setUnused({ months }: ActOf<"unused">): Changed {
    const { departures } = this.#on.store;
    if (departures.unusedMonths() === months) return { kind: "not-found" };
    departures.setUnusedMonths(months);
    return months === undefined ? "are kept" : `are deleted after ${String(months)} months`;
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
    const changed = (what: Changed): Response => {
      if (typeof what === "string") return done(act.act, what, true);
      return what.kind === "plan-name-taken"
        ? answer({ status: "refused", ...what }, 409)
        : refusal(what.kind);
    };
    switch (act.act) {
      case "add-plan":
        return changed(this.#addPlan(act));
      case "change-plan":
        return changed(this.#changePlan(act));
      case "remove-plan":
        return changed(this.#removePlan(act));
      case "plan":
        return changed(this.#givePlan(act));
      case "allowance":
        return changed(this.#changeNumbers(act));
      case "terms":
        return changed(this.#setTerms(act));
      case "no-terms": {
        const had = store.terms.current() !== undefined;
        store.terms.set(undefined);
        return done(act.act, "", had);
      }
      case "unused":
        return changed(this.#setUnused(act));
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
      case "forget":
        return done(act.act, FORGOTTEN, store.forget(email));
    }
  }
}
