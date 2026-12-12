// The crypto behind the hub's public entrance: visitor-link grants a spoke signs
// with its host identity key, webhook signatures checked on raw bytes, and
// webhook secrets sealed to a hub or standby. The order and meaning of the
// checks live in the pure policy; this file only answers whether bytes match.

import {
  createCipheriv,
  createDecipheriv,
  createECDH,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { ml_kem768_x25519 } from "@noble/post-quantum/hybrid.js";
import type {
  HubMemberId,
  SealedWebhookSecret,
  SignedVisitorLinkGrant,
  WebhookDeliveryEnvelope,
  WebhookSignatureFormat,
  WebhookSignatureScheme,
} from "@octant/contracts";
import {
  decideVisitorLink,
  readWebhookHeaders,
  stripeEventId,
  visitorLinkSecretHashInput,
  visitorLinkSigningPayload,
  webhookDedupeKeys,
  type VisitorLinkDecision,
  type WebhookHeaderReading,
} from "@octant/domain";
import { publicKeyFingerprint, verifySignature } from "./hubCrypto";

/** Thirty-two random bytes for a link's URL fragment. */
export function mintVisitorLinkSecret(): string {
  return randomBytes(32).toString("base64url");
}

/** Sixteen random bytes: a link id, an endpoint id, or a visitor comment id. */
export function mintPublicId(): string {
  // An id that began with "-" would read as a flag to `octant hub`.
  for (;;) {
    const id = randomBytes(16).toString("base64url");
    if (!id.startsWith("-")) return id;
  }
}

export function visitorLinkSecretHash(linkId: string, secret: string): string {
  return createHash("sha256")
    .update(visitorLinkSecretHashInput(linkId, secret))
    .digest("base64url");
}

/** Whether `secret` opens the link whose grant carries `secretHash`, compared in constant time. */
export function visitorLinkSecretMatches(input: {
  readonly linkId: string;
  readonly secret: string;
  readonly secretHash: string;
}): boolean {
  return sameBytes(
    Buffer.from(visitorLinkSecretHash(input.linkId, input.secret)),
    Buffer.from(input.secretHash),
  );
}

function sameBytes(left: Buffer, right: Buffer): boolean {
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Whether the hub may carry a visitor's request for this grant. The signer's
 * key must be the one the roster lists for the spoke the grant names, so a
 * grant signed by any other key, however valid its signature, is refused.
 */
export function checkVisitorLinkGrant(input: {
  readonly signed: SignedVisitorLinkGrant;
  /**
   * The link's secret, on the request that opens it. A later request carries
   * no secret: the spoke holds it to the browser that opened the link instead.
   */
  readonly secret?: string;
  readonly nowMs: number;
  readonly rosterFingerprintFor: (memberId: HubMemberId) => string | undefined;
}): VisitorLinkDecision {
  const { grant, signerPublicKey, signature } = input.signed;
  const listed = input.rosterFingerprintFor(grant.spokeMemberId);
  const signerListed = listed !== undefined && listed === publicKeyFingerprint(signerPublicKey);
  const signatureValid =
    signerListed &&
    verifySignature({
      payload: visitorLinkSigningPayload(grant),
      signature,
      publicKey: signerPublicKey,
    });
  const secretMatches =
    input.secret === undefined ||
    sameBytes(
      Buffer.from(visitorLinkSecretHash(grant.linkId, input.secret)),
      Buffer.from(grant.secretHash),
    );
  return decideVisitorLink({
    grant,
    nowMs: input.nowMs,
    signerListed,
    signatureValid,
    secretMatches,
  });
}

const STANDARD_WEBHOOKS_PREFIX = "whsec_";

/**
 * A new endpoint secret. Standard Webhooks senders expect `whsec_` and base64;
 * GitHub takes any text, so one form serves both. Stripe mints its own.
 */
export function mintWebhookSecret(): string {
  return `${STANDARD_WEBHOOKS_PREFIX}${randomBytes(32).toString("base64")}`;
}

function standardWebhooksKey(secret: string): Buffer {
  return Buffer.from(
    secret.startsWith(STANDARD_WEBHOOKS_PREFIX)
      ? secret.slice(STANDARD_WEBHOOKS_PREFIX.length)
      : secret,
    "base64",
  );
}

/** Whether any signature a delivery lists is the secret's HMAC-SHA256 over its signed bytes. */
export function verifyWebhookSignature(input: {
  readonly scheme: WebhookSignatureScheme;
  readonly secret: string;
  readonly reading: Extract<WebhookHeaderReading, { status: "read" }>;
  readonly body: Uint8Array;
}): boolean {
  if (input.scheme === "standard-webhooks") {
    const seconds = Math.floor((input.reading.timestampMs ?? 0) / 1000);
    const expected = createHmac("sha256", standardWebhooksKey(input.secret))
      .update(`${input.reading.deliveryId ?? ""}.${seconds}.`)
      .update(input.body)
      .digest();
    return input.reading.signatures.some((presented) =>
      sameBytes(Buffer.from(presented, "base64"), expected),
    );
  }
  if (input.scheme === "hmac-sha256") {
    // The raw body alone, keyed by the secret's text, compared in the
    // encoding the endpoint names.
    const expected = createHmac("sha256", input.secret).update(input.body).digest();
    const encoding = input.reading.encoding ?? "hex";
    return input.reading.signatures.some((presented) =>
      sameBytes(Buffer.from(presented, encoding), expected),
    );
  }
  // Stripe signs `<t>.<raw body>` with its whole `whsec_` secret as the key.
  const hmac = createHmac("sha256", input.secret);
  if (input.scheme === "stripe") {
    hmac.update(`${Math.floor((input.reading.timestampMs ?? 0) / 1000)}.`);
  }
  const expected = hmac.update(input.body).digest();
  return input.reading.signatures.some((presented) =>
    sameBytes(Buffer.from(presented, "hex"), expected),
  );
}

/**
 * A delivery whose signature passed, with the sender's id for it and the
 * keys a duplicate is judged by; undefined when the signature does not pass.
 * Stripe's id is read from the body only here, after its signature passed,
 * and a signed Stripe body with no event id is no Stripe event.
 */
export function verifiedWebhookDelivery(input: {
  readonly scheme: WebhookSignatureScheme;
  readonly secret: string;
  readonly reading: Extract<WebhookHeaderReading, { status: "read" }>;
  readonly body: Uint8Array;
  /** The id the hub minted for an `hmac-sha256` delivery, whose sender names none. */
  readonly mintedId?: string;
}): { readonly deliveryId: string; readonly keys: ReadonlyArray<string> } | undefined {
  if (!verifyWebhookSignature(input)) return undefined;
  if (input.scheme === "hmac-sha256") {
    const deliveryId = input.mintedId;
    if (deliveryId === undefined) return undefined;
    return { deliveryId, keys: webhookDedupeKeys({ scheme: "hmac-sha256", deliveryId }) };
  }
  if (input.scheme === "stripe") {
    const deliveryId = stripeEventId(Buffer.from(input.body).toString("utf8"));
    if (deliveryId === undefined) return undefined;
    return { deliveryId, keys: webhookDedupeKeys({ scheme: "stripe", deliveryId }) };
  }
  const deliveryId = input.reading.deliveryId;
  if (deliveryId === undefined) return undefined;
  return {
    deliveryId,
    keys:
      input.scheme === "github"
        ? webhookDedupeKeys({
            scheme: "github",
            deliveryId,
            bodyDigest: webhookBodyDigest(input.body),
          })
        : webhookDedupeKeys({ scheme: "standard-webhooks", deliveryId }),
  };
}

/** SHA-256 of a body as lowercase hex: GitHub's second dedupe key. */
export function webhookBodyDigest(body: Uint8Array): string {
  return createHash("sha256").update(body).digest("hex");
}

/** A P-256 key pair a hub or standby keeps only for opening legacy v1 sealed webhook secrets. */
export function makeSealingKeyPair(): { readonly publicKey: string; readonly privateKey: string } {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    publicKey: ecdh.getPublicKey().toString("base64url"),
    privateKey: ecdh.getPrivateKey().toString("base64url"),
  };
}

/**
 * A hybrid X-Wing (X25519 + ML-KEM-768) key pair a hub or standby keeps for
 * opening v2 sealed webhook secrets. Uses `@noble/post-quantum`'s fixed
 * `ml_kem768_x25519` X-Wing construction (pure JS so Bun and Node hubs open
 * seals identically).
 */
export function makeHybridSealingKeyPair(): {
  readonly algorithm: "xwing";
  readonly publicKey: string;
  readonly privateKey: string;
} {
  const { publicKey, secretKey } = ml_kem768_x25519.keygen();
  return {
    algorithm: "xwing",
    publicKey: Buffer.from(publicKey).toString("base64url"),
    privateKey: Buffer.from(secretKey).toString("base64url"),
  };
}

function sealingKey(
  shared: Uint8Array,
  version: 1 | 2,
  endpointId: string,
  recipientMemberId: string,
): Buffer {
  return Buffer.from(
    hkdfSync(
      "sha256",
      shared,
      Buffer.alloc(0),
      `octant/webhook-secret/v${version}|${endpointId}|${recipientMemberId}`,
      32,
    ),
  );
}

const GCM_NONCE_BYTES = 12;
const GCM_TAG_BYTES = 16;

export type SealWebhookSecretInput =
  | {
      readonly secret: string;
      readonly endpointId: string;
      readonly recipientMemberId: HubMemberId;
      /** Legacy v1 P-256 recipient sealing public key (base64url). */
      readonly recipientPublicKey: string;
      readonly recipientHybridPublicKey?: undefined;
    }
  | {
      readonly secret: string;
      readonly endpointId: string;
      readonly recipientMemberId: HubMemberId;
      /** Hybrid v2 X-Wing recipient sealing public key (base64url). */
      readonly recipientHybridPublicKey: string;
      readonly recipientPublicKey?: undefined;
    };

/**
 * Seals a secret to one recipient: hybrid X-Wing (X25519 + ML-KEM-768) with
 * HKDF-SHA256 (`octant/webhook-secret/v2|...`) and AES-256-GCM when
 * `recipientHybridPublicKey` is given, or legacy v1 ephemeral P-256 ECDH
 * (`octant/webhook-secret/v1|...`) otherwise.
 */
export function sealWebhookSecret(input: SealWebhookSecretInput): SealedWebhookSecret {
  const nonce = randomBytes(GCM_NONCE_BYTES);
  if (input.recipientHybridPublicKey !== undefined) {
    const publicKey = Uint8Array.from(Buffer.from(input.recipientHybridPublicKey, "base64url"));
    if (publicKey.byteLength !== ml_kem768_x25519.lengths.publicKey) {
      throw new Error("Invalid hybrid sealing public key length.");
    }
    const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(publicKey);
    const key = sealingKey(sharedSecret, 2, input.endpointId, input.recipientMemberId);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    const ciphertext = Buffer.concat([
      cipher.update(input.secret, "utf8"),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    return {
      v: 2,
      algorithm: "xwing",
      recipientMemberId: input.recipientMemberId,
      encapsulatedKey: Buffer.from(cipherText).toString("base64url"),
      nonce: nonce.toString("base64url"),
      ciphertext: ciphertext.toString("base64url"),
    };
  }
  const ephemeral = createECDH("prime256v1");
  ephemeral.generateKeys();
  const shared = ephemeral.computeSecret(Buffer.from(input.recipientPublicKey, "base64url"));
  const key = sealingKey(shared, 1, input.endpointId, input.recipientMemberId);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(input.secret, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return {
    recipientMemberId: input.recipientMemberId,
    ephemeralPublicKey: ephemeral.getPublicKey().toString("base64url"),
    nonce: nonce.toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
  };
}

/**
 * A Stripe secret an endpoint's person replaced, sealed like the current one
 * and sent after it for the same recipient, with the time new deliveries
 * signed with it stop being taken inside the seal. Stripe has already been
 * answered for a delivery the hub holds, and will not send it again, so the
 * old secret keeps verifying what was received before that time; a hub that
 * reads only the first copy for its member id never sees it.
 */
export function sealPreviousWebhookSecret(
  input: SealWebhookSecretInput & { readonly until: number },
): SealedWebhookSecret {
  return sealWebhookSecret({ ...input, secret: `previous|${input.until}|${input.secret}` });
}

/** Opens a copy {@link sealPreviousWebhookSecret} made, or undefined for any other seal. */
export function openPreviousWebhookSecret(
  input: Parameters<typeof openWebhookSecret>[0],
): { readonly secret: string; readonly until: number } | undefined {
  const match = /^previous\|(\d{1,15})\|(.+)$/s.exec(openWebhookSecret(input) ?? "");
  const until = match?.[1];
  const secret = match?.[2];
  return until === undefined || secret === undefined ? undefined : { secret, until: Number(until) };
}

/**
 * Reads a queued delivery's headers as its endpoint's scheme does, with an
 * `hmac-sha256` endpoint's signature restored to its named header.
 */
export function readEnvelopeHeaders(
  endpoint: {
    readonly scheme: WebhookSignatureScheme;
    readonly signature?: WebhookSignatureFormat;
  },
  envelope: WebhookDeliveryEnvelope,
): WebhookHeaderReading {
  const format = endpoint.signature;
  return readWebhookHeaders(
    endpoint.scheme,
    format === undefined || envelope.signature === undefined
      ? envelope.headers
      : { ...envelope.headers, [format.header]: envelope.signature },
    format,
  );
}

/** The first of these secrets that verifies the delivery, as {@link verifiedWebhookDelivery} reads it. */
export function verifiedWebhookDeliveryByAny(input: {
  readonly scheme: WebhookSignatureScheme;
  readonly secrets: ReadonlyArray<string>;
  readonly reading: Extract<WebhookHeaderReading, { status: "read" }>;
  readonly body: Uint8Array;
  readonly mintedId?: string;
}): ReturnType<typeof verifiedWebhookDelivery> {
  for (const secret of input.secrets) {
    const verified = verifiedWebhookDelivery({ ...input, secret });
    if (verified !== undefined) return verified;
  }
  return undefined;
}

/** Opens a v2 hybrid X-Wing or legacy v1 P-256 sealed secret, or undefined for any other key, endpoint, recipient, or tampered seal. */
export function openWebhookSecret(input: {
  readonly sealed: SealedWebhookSecret;
  readonly endpointId: string;
  /** Expected recipient member id when checked explicitly by the caller. */
  readonly recipientMemberId?: string;
  /** Legacy v1 P-256 private key (base64url). */
  readonly privateKey?: string;
  /** Hybrid v2 X-Wing secret seed (base64url). */
  readonly hybridPrivateKey?: string;
}): string | undefined {
  try {
    if (
      input.recipientMemberId !== undefined &&
      String(input.sealed.recipientMemberId) !== input.recipientMemberId
    ) {
      return undefined;
    }
    const nonce = Buffer.from(input.sealed.nonce, "base64url");
    if (nonce.length !== GCM_NONCE_BYTES) return undefined;
    const bytes = Buffer.from(input.sealed.ciphertext, "base64url");
    // Node accepts a GCM tag as short as 4 bytes unless told its length, so a
    // seal shorter than a full tag would be checked against 32 bits, not 128.
    if (bytes.length <= GCM_TAG_BYTES) return undefined;
    let key: Buffer;
    if ("v" in input.sealed) {
      if (input.hybridPrivateKey === undefined) return undefined;
      const secretKey = Uint8Array.from(Buffer.from(input.hybridPrivateKey, "base64url"));
      const cipherText = Uint8Array.from(Buffer.from(input.sealed.encapsulatedKey, "base64url"));
      if (
        secretKey.byteLength !== ml_kem768_x25519.lengths.secretKey ||
        cipherText.byteLength !== ml_kem768_x25519.lengths.cipherText
      ) {
        return undefined;
      }
      const sharedSecret = ml_kem768_x25519.decapsulate(cipherText, secretKey);
      key = sealingKey(sharedSecret, 2, input.endpointId, String(input.sealed.recipientMemberId));
    } else {
      if (input.privateKey === undefined) return undefined;
      const ecdh = createECDH("prime256v1");
      ecdh.setPrivateKey(Buffer.from(input.privateKey, "base64url"));
      const shared = ecdh.computeSecret(Buffer.from(input.sealed.ephemeralPublicKey, "base64url"));
      key = sealingKey(shared, 1, input.endpointId, String(input.sealed.recipientMemberId));
    }
    const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: GCM_TAG_BYTES });
    decipher.setAuthTag(bytes.subarray(bytes.length - GCM_TAG_BYTES));
    return Buffer.concat([
      decipher.update(bytes.subarray(0, bytes.length - GCM_TAG_BYTES)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return undefined;
  }
}
