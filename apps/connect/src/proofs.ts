import { CONNECT_PROOF_WINDOW_MS } from "@octant/contracts/octant-connect";
import {
  connectProofIsTimely,
  connectProofPayload,
  parseConnectProof,
} from "@octant/domain/octant-connect-policy";
import { keyFingerprint, sha256Base64Url, signatureHolds } from "./keys.ts";
import type { Clock } from "./limits.ts";

export type ProofRefusal = "not-signed-in" | "bad-proof" | "clock-differs";

export interface ProvenRequest {
  readonly proof: string | null | undefined;
  readonly method: string;
  readonly path: string;
  /** What was sent, or its digest where who sends it is asked before it is read. */
  readonly body: string | Uint8Array | { readonly digest: string };
}

/**
 * Checks what a Connect key signed. A nonce is kept until its proof is too
 * old to be believed, and only once the signature held, so a stranger cannot
 * fill the memory of seen ones.
 */
export class Proofs {
  readonly #clock: Clock;
  readonly #address: () => string;
  readonly #seen = new Map<string, number>();

  constructor(clock: Clock, address: () => string) {
    this.#clock = clock;
    this.#address = address;
  }

  /** `keyFor` answers the public key for a fingerprint, or undefined for one that is not signed in. */
  check(
    request: ProvenRequest,
    keyFor: (fingerprint: string) => string | undefined,
  ):
    | { readonly status: "held"; readonly keyFingerprint: string }
    | { readonly status: "refused"; readonly kind: ProofRefusal } {
    const refuse = (kind: ProofRefusal) => ({ status: "refused", kind }) as const;
    const proof = parseConnectProof(request.proof);
    if (proof === undefined) return refuse("bad-proof");
    const now = this.#clock();
    if (!connectProofIsTimely(proof.at, now)) return refuse("clock-differs");
    const publicKey = keyFor(proof.keyFingerprint);
    if (publicKey === undefined) return refuse("not-signed-in");
    if (keyFingerprint(publicKey) !== proof.keyFingerprint) return refuse("bad-proof");
    const { body } = request;
    const isDigest = typeof body === "object" && "digest" in body;
    const holds = signatureHolds({
      payload: connectProofPayload({
        address: this.#address(),
        method: request.method,
        path: request.path,
        bodyDigest: isDigest ? body.digest : sha256Base64Url(body),
        at: proof.at,
        nonce: proof.nonce,
      }),
      signature: proof.signature,
      publicKey,
    });
    if (!holds) return refuse("bad-proof");
    const once = `${proof.keyFingerprint}.${proof.nonce}`;
    if (this.#seen.has(once)) return refuse("bad-proof");
    this.#seen.set(once, proof.at + CONNECT_PROOF_WINDOW_MS);
    return { status: "held", keyFingerprint: proof.keyFingerprint };
  }

  sweep(): void {
    const now = this.#clock();
    for (const [once, until] of this.#seen) if (until < now) this.#seen.delete(once);
  }
}
