// The key this computer made for one Octant Connect service. The credential
// broker keeps it; a request, a socket's first message and nothing else is
// signed with it.

import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";
import type { ConnectSocketHello } from "@octant/contracts/octant-connect";
import { connectProofPayload, formatConnectProof } from "@octant/domain";

export interface ConnectSignedRequest {
  readonly address: string;
  readonly method: string;
  readonly path: string;
  /** What is sent, or the digest of it, base64url. */
  readonly body: string | { readonly digest: string };
}

export const connectBodyDigest = (body: string | Uint8Array): string =>
  createHash("sha256").update(body).digest("base64url");

export class ConnectKey {
  readonly #privateKey: KeyObject;
  /** DER SubjectPublicKeyInfo, base64url. */
  readonly publicKey: string;
  /** SHA-256 of that key, hex. */
  readonly fingerprint: string;

  private constructor(privateKey: KeyObject) {
    this.#privateKey = privateKey;
    const der = createPublicKey(privateKey.export({ type: "pkcs8", format: "pem" })).export({
      type: "spki",
      format: "der",
    });
    this.publicKey = der.toString("base64url");
    this.fingerprint = createHash("sha256").update(der).digest("hex");
  }

  /** A new key, and the text the credential broker keeps it as. */
  static make(): { readonly key: ConnectKey; readonly secret: string } {
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const secret = privateKey.export({ type: "pkcs8", format: "der" }).toString("base64url");
    return { key: new ConnectKey(privateKey), secret };
  }

  static read(secret: string): ConnectKey {
    const privateKey = createPrivateKey({
      key: Buffer.from(secret, "base64url"),
      format: "der",
      type: "pkcs8",
    });
    if (privateKey.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
      throw new Error("The stored Octant Connect key cannot be used.");
    }
    return new ConnectKey(privateKey);
  }

  proof(request: ConnectSignedRequest, at: number): string {
    const { body } = request;
    const nonce = randomBytes(16).toString("base64url");
    const payload = connectProofPayload({
      address: request.address,
      method: request.method,
      path: request.path,
      bodyDigest: typeof body === "string" ? connectBodyDigest(body) : body.digest,
      at,
      nonce,
    });
    const signature = sign("sha256", Buffer.from(payload), {
      key: this.#privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    return formatConnectProof({ keyFingerprint: this.fingerprint, at, nonce, signature });
  }

  /** The first message on a WebSocket to Connect: `value` with this key's proof over it. */
  hello(address: string, path: string, value: unknown, at: number): string {
    const body = JSON.stringify(value);
    const proof = this.proof({ address, method: "GET", path, body }, at);
    return JSON.stringify({ proof, body } satisfies ConnectSocketHello);
  }
}
