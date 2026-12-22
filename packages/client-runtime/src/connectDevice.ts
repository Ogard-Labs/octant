// The phone's own sign-in to a person's Octant Connect. The app makes a key
// for that one service, keeps it in the phone's protected storage and signs
// each request with it. A desktop app has a host that does this for it.
// Rules: docs/design/octant-connect.md.

import {
  CONNECT_CODE_TRIES,
  CONNECT_PROOF_HEADER,
  CONNECT_ROUTES,
  decodeConnectAbout,
  decodeConnectAccount,
  decodeConnectDeviceRecord,
  decodeConnectDone,
  decodeConnectEmailSignInStarted,
  decodeConnectProviderStarted,
  decodeConnectSignedIn,
  type ConnectAbout,
  type ConnectAccount,
  type ConnectDeviceKey,
  type ConnectDeviceRecord,
  type ConnectEntryId,
  type ConnectHostRefusalKind,
  type ConnectHostSignIn,
  type ConnectOpenRequest,
  type ConnectPlatform,
  type ConnectRegistration,
  type ConnectSignOutRequest,
  type ConnectSocketHello,
} from "@octant/contracts/octant-connect";
import type { UserEmailAddress } from "@octant/contracts/user-profile";
import {
  CONNECT_MAX_ANSWER_BYTES,
  connectPageIsOwn,
  connectProofPayload,
  formatConnectProof,
  readConnectAnswer,
  readConnectTypedCode,
  type ConnectReply,
} from "@octant/domain/octant-connect-policy";
import type { ConnectOpening } from "./connectTunnel";
import type { ExpoSecureStringStorage } from "./expoSecureDeviceKeyStore";
import { base64UrlDecode, base64UrlEncode, hex, sha256 } from "./hubLinkSigning";

const STORE_KEY = "octant.connect.device.v1";
const TIMEOUT_MS = 10_000;
const ALGORITHM: EcKeyGenParams = { name: "ECDSA", namedCurve: "P-256" };

export interface ConnectDeviceStatus {
  /** What this phone keeps could not be read, so whether it is signed in is not known. */
  readonly problem?: ConnectHostRefusalKind;
  /** A sign-in that waits for its code; gone once the code would be late. */
  readonly signIn?: ConnectHostSignIn;
  readonly signedIn?: {
    readonly address: string;
    readonly email: string;
    readonly entryId: ConnectEntryId;
    /** Connect ended it, so the person signs in again. */
    readonly ended: boolean;
  };
}

export interface ConnectDeviceOptions {
  readonly storage: ExpoSecureStringStorage;
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  readonly name: () => ConnectRegistration["name"];
  readonly platform: ConnectPlatform;
  readonly now?: () => number;
  readonly timeoutMs?: number;
}

interface Request<A> {
  readonly address: string;
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly body?: unknown;
  readonly key?: ConnectDeviceKey;
  readonly decode: (value: unknown) => A;
}

type Refusal = ConnectHostRefusalKind | undefined;
const refused = (kind: ConnectHostRefusalKind) => ({ status: "refused", kind }) as const;

/** One for the app: what it keeps is changed one step at a time. */
export class ConnectDevice {
  readonly #options: ConnectDeviceOptions;
  readonly #now: () => number;
  readonly #listeners = new Set<() => void>();
  #turn: Promise<unknown> = Promise.resolve();

  constructor(options: ConnectDeviceOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
  }

  async status(): Promise<ConnectDeviceStatus> {
    const record = await this.#read().catch(() => undefined);
    if (record === undefined) return { problem: "no-key-storage" };
    const { signIn, signedIn } = record;
    const waits = signIn !== undefined && this.#waits(signIn.asked);
    if (signIn !== undefined && !waits) void this.#dropLate(signIn.asked.requestId);
    return {
      ...(waits ? { signIn: signIn.asked } : {}),
      ...(signedIn === undefined
        ? {}
        : {
            signedIn: {
              address: signedIn.address,
              email: signedIn.email,
              entryId: signedIn.entryId,
              ended: signedIn.ended === true,
            },
          }),
    };
  }

  /** Hears of every change to the status. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** What answers at an address the person typed, asked without a key. */
  async look(address: string): Promise<ConnectReply<ConnectAbout>> {
    const reply = await this.#ask({
      address,
      method: "GET",
      path: CONNECT_ROUTES.about,
      decode: decodeConnectAbout,
    });
    // It checks signatures against the address it was set up with.
    if (reply.status === "ok" && reply.value.address !== address) return refused("other-address");
    return reply;
  }

  /** Asks for a mailed code; the answer never says whether the address may sign in. */
  askEmailCode(about: ConnectAbout, email: UserEmailAddress): Promise<Refusal> {
    return this.#begin(about, async (registration) => {
      const started = await this.#ask({
        address: about.address,
        method: "POST",
        path: CONNECT_ROUTES.signInEmail,
        body: { registration, email },
        decode: decodeConnectEmailSignInStarted,
      });
      if (started.status === "refused") return started;
      const { delivery, expiresAt, requestId } = started.value;
      return {
        status: "ok",
        value: { requestId, expiresAt, via: { kind: "email", email, delivery } },
      };
    });
  }

  askProvider(about: ConnectAbout): Promise<Refusal> {
    return this.#begin(about, async (registration) => {
      if (about.provider === undefined) return refused("not-offered");
      const started = await this.#ask({
        address: about.address,
        method: "POST",
        path: CONNECT_ROUTES.signInProvider,
        body: { registration },
        decode: decodeConnectProviderStarted,
      });
      if (started.status === "refused") return started;
      const { expiresAt, openUrl, requestId } = started.value;
      // It opens in the person's browser, so it must be the service's own page.
      if (!connectPageIsOwn(about.address, openUrl)) return refused("not-connect");
      return {
        status: "ok",
        value: {
          requestId,
          expiresAt,
          via: { kind: "provider", name: about.provider.name, openUrl },
        },
      };
    });
  }

  enterCode(code: string): Promise<Refusal> {
    return this.#command(async () => {
      const record = await this.#read();
      const { signIn, signedIn: before } = record;
      if (signIn === undefined || !this.#waits(signIn.asked)) return "no-sign-in";
      const { asked, key } = signIn;
      const reply = await this.#ask({
        address: asked.address,
        method: "POST",
        path: CONNECT_ROUTES.signInComplete,
        body: { requestId: asked.requestId, code },
        key,
        decode: decodeConnectSignedIn,
      });
      if (reply.status === "refused") {
        if (reply.kind === "code-refused" && readConnectTypedCode(code).kind !== "server") {
          const triesLeft = Math.max(0, asked.triesLeft - 1);
          await this.#write({ ...record, signIn: { asked: { ...asked, triesLeft }, key } });
        }
        return reply.kind;
      }
      const { email, entryId } = reply.value;
      await this.#write({ signedIn: { address: asked.address, email, entryId, key } });
      // The sign-in this one replaces would otherwise stay on the list, unused.
      if (before !== undefined && before.ended !== true) await this.#leave(before);
      return undefined;
    });
  }

  stopSignIn(): Promise<Refusal> {
    return this.#command(async () => {
      const { signedIn } = await this.#read();
      await this.#write(signedIn === undefined ? {} : { signedIn });
      return undefined;
    });
  }

  /** The key made for a sign-in goes once its code would be late, unless another began meanwhile. */
  #dropLate(requestId: string): Promise<Refusal> {
    return this.#command(async () => {
      const { signIn, signedIn } = await this.#read();
      if (signIn?.asked.requestId === requestId) {
        await this.#write(signedIn === undefined ? {} : { signedIn });
      }
      return undefined;
    });
  }

  /** The person's computers and devices. */
  account(): Promise<ConnectReply<ConnectAccount>> {
    return this.#next(() =>
      this.#signed({ method: "GET", path: CONNECT_ROUTES.account, decode: decodeConnectAccount }),
    ).catch(() => refused("no-key-storage"));
  }

  /** Signs another of the person's computers or devices out. */
  signOutEntry(entryId: ConnectEntryId): Promise<Refusal> {
    return this.#command(async () => {
      const reply = await this.#signed({
        method: "POST",
        path: CONNECT_ROUTES.signOut,
        body: { kind: "one", entryId } satisfies ConnectSignOutRequest,
        decode: decodeConnectDone,
      });
      return reply.status === "ok" ? undefined : reply.kind;
    });
  }

  /** Forgets the key here whether or not Connect hears of it; the answer says when it did not. */
  signOut(): Promise<Refusal> {
    return this.#command(async () => {
      const { signedIn } = await this.#read();
      await this.#write({});
      if (signedIn === undefined || signedIn.ended === true) return undefined;
      const refusal = await this.#leave(signedIn);
      return refusal === "not-signed-in" ? undefined : refusal;
    });
  }

  /** The start of one connection to a paired computer; undefined while not signed in. */
  async open(request: ConnectOpenRequest): Promise<ConnectOpening | undefined> {
    const { signedIn } = await this.#read();
    if (signedIn === undefined || signedIn.ended === true) return undefined;
    const { address, key } = signedIn;
    const body = JSON.stringify(request);
    const proof = await this.#proof(key, {
      address,
      method: "GET",
      path: CONNECT_ROUTES.open,
      body,
    });
    return { address, hello: JSON.stringify({ proof, body } satisfies ConnectSocketHello) };
  }

  #next<A>(run: () => Promise<A>): Promise<A> {
    const result = this.#turn.then(run);
    this.#turn = result.catch(() => undefined);
    return result;
  }

  /** Only protected storage or its key fails here; the network answers with a refusal. */
  #command(run: () => Promise<Refusal>): Promise<Refusal> {
    return this.#next(run).catch(() => "no-key-storage" as const);
  }

  #begin(
    about: ConnectAbout,
    ask: (
      registration: ConnectRegistration,
    ) => Promise<ConnectReply<Pick<ConnectHostSignIn, "requestId" | "expiresAt" | "via">>>,
  ): Promise<Refusal> {
    return this.#command(async () => {
      const key = await makeKey();
      const started = await ask({
        publicKey: key.publicKey,
        name: this.#options.name(),
        platform: this.#options.platform,
        role: "device",
      });
      if (started.status === "refused") return started.kind;
      const asked: ConnectHostSignIn = {
        address: about.address,
        ...started.value,
        triesLeft: CONNECT_CODE_TRIES,
      };
      await this.#write({ ...(await this.#read()), signIn: { asked, key } });
      return undefined;
    });
  }

  async #leave(entry: NonNullable<ConnectDeviceRecord["signedIn"]>): Promise<Refusal> {
    const reply = await this.#ask({
      address: entry.address,
      method: "POST",
      path: CONNECT_ROUTES.signOut,
      body: { kind: "one", entryId: entry.entryId } satisfies ConnectSignOutRequest,
      key: entry.key,
      decode: decodeConnectDone,
    });
    return reply.status === "ok" ? undefined : reply.kind;
  }

  async #signed<A>(request: Omit<Request<A>, "address" | "key">): Promise<ConnectReply<A>> {
    const record = await this.#read();
    const { signedIn } = record;
    if (signedIn === undefined || signedIn.ended === true) return refused("no-sign-in");
    const { address, key } = signedIn;
    const reply = await this.#ask({ ...request, address, key });
    if (reply.status === "refused" && reply.kind === "not-signed-in") {
      await this.#write({ ...record, signedIn: { ...signedIn, ended: true } });
    }
    return reply;
  }

  async #ask<A>(request: Request<A>): Promise<ConnectReply<A>> {
    const { address, key, method, path } = request;
    const body = request.body === undefined ? "" : JSON.stringify(request.body);
    const proof =
      key === undefined ? undefined : await this.#proof(key, { address, method, path, body });
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), this.#options.timeoutMs ?? TIMEOUT_MS);
    try {
      const response = await this.#options.fetch(`${address}${path}`, {
        method,
        signal: deadline.signal,
        headers: {
          accept: "application/json",
          ...(body === "" ? {} : { "content-type": "application/json" }),
          ...(proof === undefined ? {} : { [CONNECT_PROOF_HEADER]: proof }),
        },
        ...(body === "" ? {} : { body }),
      });
      const text = await response.text();
      if (text.length > CONNECT_MAX_ANSWER_BYTES) return refused("not-connect");
      return readConnectAnswer({ status: response.status, text }, request.decode);
    } catch {
      return refused("unreachable");
    } finally {
      clearTimeout(timer);
    }
  }

  async #proof(
    key: ConnectDeviceKey,
    request: {
      readonly address: string;
      readonly method: string;
      readonly path: string;
      readonly body: string;
    },
  ): Promise<string> {
    const at = this.#now();
    const nonce = base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));
    const payload = connectProofPayload({
      address: request.address,
      method: request.method,
      path: request.path,
      bodyDigest: base64UrlEncode(await sha256(request.body)),
      at,
      nonce,
    });
    const privateKey = await crypto.subtle.importKey(
      "pkcs8",
      base64UrlDecode(key.privateKey),
      ALGORITHM,
      false,
      ["sign"],
    );
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      new TextEncoder().encode(payload),
    );
    return formatConnectProof({
      keyFingerprint: hex(await sha256(base64UrlDecode(key.publicKey))),
      at,
      nonce,
      signature: base64UrlEncode(signature),
    });
  }

  #waits(asked: ConnectHostSignIn): boolean {
    return Date.parse(asked.expiresAt) > this.#now();
  }

  /** A record that does not read is no sign-in; the person signs in again. */
  async #read(): Promise<ConnectDeviceRecord> {
    const kept = await this.#options.storage.getItem(STORE_KEY);
    if (kept === null) return {};
    try {
      return decodeConnectDeviceRecord(kept);
    } catch {
      return {};
    }
  }

  async #write(record: ConnectDeviceRecord): Promise<void> {
    const { signIn, signedIn } = record;
    if (signIn === undefined && signedIn === undefined) {
      await this.#options.storage.deleteItem(STORE_KEY);
    } else {
      await this.#options.storage.setItem(STORE_KEY, JSON.stringify({ signIn, signedIn }));
    }
    for (const listener of this.#listeners) listener();
  }
}

async function makeKey(): Promise<ConnectDeviceKey> {
  // Extractable once, here: the phone's protected storage holds text alone.
  const pair = await crypto.subtle.generateKey(ALGORITHM, true, ["sign", "verify"]);
  return {
    privateKey: base64UrlEncode(await crypto.subtle.exportKey("pkcs8", pair.privateKey)),
    publicKey: base64UrlEncode(await crypto.subtle.exportKey("spki", pair.publicKey)),
  };
}
