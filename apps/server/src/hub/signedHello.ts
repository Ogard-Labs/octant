import { createHash, createPublicKey, verify } from "node:crypto";
import type { HostHelloV1 } from "@octant/contracts/remote-access";
import { buildHostHelloSignaturePayload } from "@octant/domain";

/** How far past its stated expiry a hello is still accepted, for a clock a little behind. */
const HELLO_CLOCK_SKEW_MS = 2 * 60 * 1_000;

/** Whether the hello is signed by the key it names, for the nonce this request carried. */
export function helloIsProven(hello: HostHelloV1, clientNonce: string, now: number): boolean {
  if (hello.hostPublicKey === undefined || hello.clientNonce !== clientNonce) return false;
  if (Date.parse(hello.expiresAt) + HELLO_CLOCK_SKEW_MS <= now) return false;
  try {
    const spki = Buffer.from(hello.hostPublicKey, "base64url");
    if (createHash("sha256").update(spki).digest("hex") !== hello.hostKeyFingerprint) return false;
    return verify(
      "sha256",
      Buffer.from(buildHostHelloSignaturePayload(hello), "utf8"),
      {
        key: createPublicKey({ key: spki, format: "der", type: "spki" }),
        dsaEncoding: "ieee-p1363",
      },
      Buffer.from(hello.signature, "base64url"),
    );
  } catch {
    return false;
  }
}
