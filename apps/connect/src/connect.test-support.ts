// Stand-ins the service's tests share: an app with its own key, and an OpenID
// Connect provider on loopback.

import {
  createHash,
  createHmac,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";
import type { ConnectPlatform, ConnectRole } from "@octant/contracts/octant-connect";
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

const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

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
