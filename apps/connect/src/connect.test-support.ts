// Stand-ins the tests of the service, and of the host that signs in to it,
// share: an app with its own key, a computer's signed list, an authenticator
// with a passkey, and an OpenID Connect provider on loopback.

import {
  createHash,
  createHmac,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";
import type { ConnectPlatform, ConnectRole } from "@octant/contracts/octant-connect";
import type { ConnectCircleEntry } from "@octant/contracts/octant-connect-circle";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import {
  connectCircleEntryText,
  connectComputerClaimText,
  nextConnectCircleEntry,
} from "@octant/domain/octant-connect-circle";
import { connectProofPayload, formatConnectProof } from "@octant/domain/octant-connect-policy";

export interface TestKey {
  readonly privateKey: KeyObject;
  readonly spki: string;
  readonly fingerprint: string;
}

export function testKey(): TestKey {
  const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const der = pair.publicKey.export({ type: "spki", format: "der" });
  return {
    privateKey: pair.privateKey,
    spki: der.toString("base64url"),
    fingerprint: createHash("sha256").update(der).digest("hex"),
  };
}

export function signText(key: TestKey, text: string): string {
  return sign("sha256", Buffer.from(text), {
    key: key.privateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
}

export interface ProofOptions {
  readonly address: string;
  readonly at: number;
  readonly nonce?: string;
}

export function proofFor(
  key: TestKey,
  request: { readonly method: string; readonly path: string; readonly body: string },
  options: ProofOptions,
): string {
  const nonce = options.nonce ?? randomBytes(16).toString("base64url");
  const signature = signText(
    key,
    connectProofPayload({
      address: options.address,
      method: request.method,
      path: request.path,
      bodyDigest: createHash("sha256").update(request.body).digest("base64url"),
      at: options.at,
      nonce,
    }),
  );
  return formatConnectProof({ keyFingerprint: key.fingerprint, at: options.at, nonce, signature });
}

export function registration(
  key: TestKey,
  role: ConnectRole = "device",
  name = "Phone",
  platform: ConnectPlatform = "ios",
) {
  return { publicKey: key.spki, name, platform, role };
}

/** A computer on the list, by the key it is known by. */
export const computerMember = (identity: TestKey, hostId: string) =>
  ({ role: "computer", publicKey: identity.spki, hostId: decodeStableHostId(hostId) }) as const;

/** What shows that the sign-in made with `connectKey` is that computer's own. */
export function computerClaim(connectKey: TestKey, identity: TestKey, hostId: string) {
  const member = computerMember(identity, hostId);
  const text = connectComputerClaimText({ connectKeyFingerprint: connectKey.fingerprint, member });
  return { member, signature: signText(identity, text) };
}

type CircleChange = Parameters<typeof nextConnectCircleEntry>[0]["change"];

/** A list from its first entry on, all of it signed by one computer. */
export function signedList(
  signer: TestKey,
  changes: ReadonlyArray<CircleChange>,
  at: number,
): ReadonlyArray<ConnectCircleEntry> {
  const digests: string[] = [];
  return changes.map((change) => {
    const entry = nextConnectCircleEntry({
      circle: { digests },
      by: signer.fingerprint,
      change,
      at: decodeUtcTimestamp(new Date(at).toISOString()),
    });
    const text = connectCircleEntryText(entry);
    digests.push(createHash("sha256").update(text).digest("hex"));
    return { ...entry, signature: signText(signer, text) } as ConnectCircleEntry;
  });
}

const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** Changes one thing in what the authenticator would have said. */
export interface PasskeyChange {
  /** Laid over what the browser says about the page. */
  readonly client?: Readonly<Record<string, unknown>>;
  readonly rpId?: string;
  readonly flags?: number;
}

const digestOf = (data: string | Uint8Array) => createHash("sha256").update(data).digest();
/** The person is there and unlocked it, and it follows them between their devices. */
export const SYNCED_PASSKEY = 0x01 | 0x04 | 0x08 | 0x10;

/**
 * A browser and an authenticator with one P-256 passkey, in software. It takes
 * the options the service sends a page, and answers what that page posts back.
 */
export class TestAuthenticator {
  readonly id = randomBytes(16).toString("base64url");
  readonly #key = generateKeyPairSync("ec", { namedCurve: "P-256" });
  /** The page's own origin, which the browser fills in. */
  readonly #origin: string;
  #userHandle = "";

  constructor(origin: string) {
    this.#origin = origin;
  }

  #said(type: string, challenge: string, rpId: string, change: PasskeyChange, made?: Buffer) {
    const client = { type, challenge, origin: this.#origin, crossOrigin: false, ...change.client };
    const flags = change.flags ?? (made === undefined ? SYNCED_PASSKEY : SYNCED_PASSKEY | 0x40);
    return {
      id: this.id,
      clientDataJSON: segment(client),
      authenticatorData: Buffer.concat([
        digestOf(change.rpId ?? rpId),
        Buffer.from([flags]),
        Buffer.alloc(4),
        made ?? Buffer.alloc(0),
      ]).toString("base64url"),
    };
  }

  /** What `navigator.credentials.create` comes to. */
  create(
    options: {
      readonly challenge: string;
      readonly rp: { readonly id: string };
      readonly user: { readonly id: string };
    },
    change: PasskeyChange = {},
  ) {
    this.#userHandle = options.user.id;
    const id = Buffer.from(this.id, "base64url");
    // The model and the id. The key follows in a real one; the service does not read it there.
    const made = Buffer.concat([Buffer.alloc(16), Buffer.from([0, id.length]), id]);
    return {
      ...this.#said("webauthn.create", options.challenge, options.rp.id, change, made),
      publicKey: this.#key.publicKey.export({ type: "spki", format: "der" }).toString("base64url"),
      algorithm: -7,
    };
  }

  /** What `navigator.credentials.get` comes to. */
  get(options: { readonly challenge: string; readonly rpId: string }, change: PasskeyChange = {}) {
    const said = this.#said("webauthn.get", options.challenge, options.rpId, change);
    const signed = Buffer.concat([
      Buffer.from(said.authenticatorData, "base64url"),
      digestOf(Buffer.from(said.clientDataJSON, "base64url")),
    ]);
    const signature = sign("sha256", signed, this.#key.privateKey).toString("base64url");
    return { ...said, signature, userHandle: this.#userHandle };
  }
}

/** One element of a page, with only what this service's own scripts use of it. */
export class PageElement {
  id = "";
  hidden = false;
  href = "";
  value = "";
  onclick: (() => unknown) | undefined;
  #label = "";
  #parent: PageElement | undefined;
  children: ReadonlyArray<PageElement | string> = [];

  /** What a person reads there, line by line. */
  get textContent(): string {
    return this.children
      .map((node) => (typeof node === "string" ? node : node.hidden ? "" : node.textContent))
      .filter((line) => line !== "")
      .join("\n");
  }
  set textContent(text: string) {
    this.children = [text];
  }

  append(...nodes: ReadonlyArray<PageElement | string>): void {
    this.replaceChildren(...this.children, ...nodes);
  }
  replaceChildren(...nodes: ReadonlyArray<PageElement | string>): void {
    this.children = nodes;
    for (const node of nodes) if (typeof node !== "string") node.#parent = this;
  }
  replaceWith(...nodes: ReadonlyArray<PageElement>): void {
    const parent = this.#parent;
    if (parent === undefined) return;
    const at = parent.children.indexOf(this);
    parent.replaceChildren(...parent.children.toSpliced(at, 1, ...nodes));
  }
  remove(): void {
    this.replaceWith();
  }
  setAttribute(_name: string, label: string): void {
    this.#label = label;
  }
  submit(): void {}

  find(name: string): PageElement | undefined {
    if (this.id === name || this.#label === name) return this;
    for (const node of this.children) {
      const found = typeof node === "string" ? undefined : node.find(name);
      if (found !== undefined) return found;
    }
    return undefined;
  }
}

/**
 * A browser with one of this service's pages open, as far as the page's own
 * script goes: enough to run that, and to read and press what it shows.
 */
export class TestBrowser {
  readonly #body = new PageElement();
  readonly #before = new Map<string, PropertyDescriptor | undefined>();

  constructor(options: {
    readonly html: string;
    readonly url: string;
    readonly fetch: (path: string, init?: RequestInit) => Promise<Response>;
    readonly credentials: unknown;
  }) {
    for (const [tag, id = ""] of options.html.matchAll(/<[^>]*\bid="(\w+)"[^>]*>/g)) {
      this.#body.append(Object.assign(new PageElement(), { id, hidden: / hidden/.test(tag) }));
    }
    const kept = new Map<string, unknown>();
    const later = (result: unknown) => {
      const asked: { readonly result: unknown; onsuccess?: () => void } = { result };
      queueMicrotask(() => asked.onsuccess?.());
      return asked;
    };
    const objectStore = () => ({
      get: (key: string) => later(kept.get(key)),
      put: (value: unknown, key: string) => later(kept.set(key, value)),
    });
    const { hostname, origin, search } = new URL(options.url);
    const globals = {
      document: {
        getElementById: (id: string) => this.#body.find(id) ?? null,
        createElement: () => new PageElement(),
      },
      HTMLFormElement: PageElement,
      location: { hostname, origin, search },
      navigator: { credentials: options.credentials },
      indexedDB: { open: () => later({ transaction: () => ({ objectStore }) }) },
      fetch: options.fetch,
    };
    for (const [name, value] of Object.entries(globals)) {
      this.#before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    }
  }

  get text(): string {
    return this.#body.textContent;
  }

  /** By its id, or by what it is called for somebody who cannot see it. */
  at(name: string): PageElement {
    const found = this.#body.find(name);
    if (found === undefined) throw new Error(`Nothing here is ${name}.`);
    return found;
  }

  close(): void {
    for (const [name, held] of this.#before) {
      if (held === undefined) Reflect.deleteProperty(globalThis, name);
      else Object.defineProperty(globalThis, name, held);
    }
  }
}

/** A provider that answers whatever `claims` says, so a test can make it lie. */
export class FakeProvider {
  claims: Record<string, unknown> = {};
  /** Replaces the signature or the header, for a token that should be refused. */
  tamper: ((token: string) => string) | undefined;
  readonly tokenRequests: URLSearchParams[] = [];
  readonly #key = generateKeyPairSync("rsa", { modulusLength: 2048 });
  readonly #server;

  constructor() {
    this.#server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        const url = new URL(request.url);
        if (url.pathname === "/.well-known/openid-configuration") {
          return Response.json({
            issuer: this.issuer,
            authorization_endpoint: `${this.issuer}/authorize`,
            token_endpoint: `${this.issuer}/token`,
            jwks_uri: `${this.issuer}/keys`,
          });
        }
        if (url.pathname === "/keys") {
          const jwk = this.#key.publicKey.export({ format: "jwk" });
          return Response.json({ keys: [{ ...jwk, kid: "one", use: "sig", alg: "RS256" }] });
        }
        if (url.pathname === "/token") {
          this.tokenRequests.push(new URLSearchParams(await request.text()));
          return Response.json({ id_token: this.#token(), access_token: "unused" });
        }
        return new Response(null, { status: 404 });
      },
    });
  }

  get issuer(): string {
    return `http://127.0.0.1:${String(this.#server.port)}`;
  }

  #token(): string {
    const body = `${segment({ alg: "RS256", kid: "one" })}.${segment(this.claims)}`;
    const signature = sign("sha256", Buffer.from(body), this.#key.privateKey);
    const token = `${body}.${signature.toString("base64url")}`;
    return this.tamper === undefined ? token : this.tamper(token);
  }

  stop(): void {
    void this.#server.stop(true);
  }
}

/** A token signed with a key anyone could name, to show the algorithm is not taken from the token. */
export function symmetricToken(claims: Record<string, unknown>, key: string): string {
  const body = `${segment({ alg: "HS256", kid: "one" })}.${segment(claims)}`;
  return `${body}.${createHmac("sha256", key).update(body).digest("base64url")}`;
}
