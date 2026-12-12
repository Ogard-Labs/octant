import { createHash, createHmac, generateKeyPairSync, sign } from "node:crypto";
import type { HubMemberId, VisitorLinkGrant, VisitorLinkId } from "@octant/contracts";
import { readWebhookHeaders, visitorLinkSigningPayload } from "@octant/domain";
import { describe, expect, it } from "vitest";
import {
  checkVisitorLinkGrant,
  makeHybridSealingKeyPair,
  makeSealingKeyPair,
  mintVisitorLinkSecret,
  mintWebhookSecret,
  openPreviousWebhookSecret,
  openWebhookSecret,
  sealPreviousWebhookSecret,
  sealWebhookSecret,
  verifiedWebhookDelivery,
  verifyWebhookSignature,
  visitorLinkSecretHash,
} from "./publicEntranceCrypto";

const NOW = 1_800_000_000_000;
const SPOKE = "11111111-1111-4111-8111-111111111111" as HubMemberId;
const HUB = "22222222-2222-4222-8222-222222222222" as HubMemberId;

function hostKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = publicKey.export({ format: "der", type: "spki" }).toString("base64url");
  return {
    publicKey: spki,
    fingerprint: createHash("sha256").update(Buffer.from(spki, "base64url")).digest("hex"),
    sign: (payload: string) =>
      sign("sha256", Buffer.from(payload), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString(
        "base64url",
      ),
  };
}

function signedLink(key = hostKey()) {
  const secret = mintVisitorLinkSecret();
  const grant: VisitorLinkGrant = {
    v: 1,
    kind: "visitor-link",
    linkId: "AAAAAAAAAAAAAAAAAAAAAA" as VisitorLinkId,
    spokeMemberId: SPOKE,
    scope: "read",
    issuedAt: NOW - 1_000,
    expiresAt: NOW + 3_600_000,
    revision: 1,
    secretHash: visitorLinkSecretHash("AAAAAAAAAAAAAAAAAAAAAA", secret),
  };
  return {
    key,
    secret,
    signed: {
      grant,
      signerPublicKey: key.publicKey,
      signature: key.sign(visitorLinkSigningPayload(grant)),
    },
  };
}

describe("visitor link grants", () => {
  it("opens a grant the listed spoke signed, with its secret", () => {
    const { key, secret, signed } = signedLink();
    expect(
      checkVisitorLinkGrant({
        signed,
        secret,
        nowMs: NOW,
        rosterFingerprintFor: (memberId) => (memberId === SPOKE ? key.fingerprint : undefined),
      }),
    ).toEqual({ status: "valid" });
  });

  it("a link signed by a key the roster does not list is refused", () => {
    const listed = hostKey();
    const { secret, signed } = signedLink();
    expect(
      checkVisitorLinkGrant({
        signed,
        secret,
        nowMs: NOW,
        rosterFingerprintFor: () => listed.fingerprint,
      }),
    ).toEqual({ status: "refused", kind: "unknown-signer" });
  });

  it("refuses a grant whose scope was widened after signing", () => {
    const { key, secret, signed } = signedLink();
    const widened = { ...signed, grant: { ...signed.grant, scope: "read" as const } };
    expect(
      checkVisitorLinkGrant({
        signed: { ...widened, grant: { ...widened.grant, expiresAt: NOW + 7_000_000 } },
        secret,
        nowMs: NOW,
        rosterFingerprintFor: () => key.fingerprint,
      }),
    ).toEqual({ status: "refused", kind: "bad-signature" });
  });

  it("a link whose secret does not match its hash is refused", () => {
    const { key, signed } = signedLink();
    expect(
      checkVisitorLinkGrant({
        signed,
        secret: mintVisitorLinkSecret(),
        nowMs: NOW,
        rosterFingerprintFor: () => key.fingerprint,
      }),
    ).toEqual({ status: "refused", kind: "secret-mismatch" });
  });
});

describe("webhook signatures", () => {
  const body = Buffer.from('{"action":"opened"}');

  it("verifies a Standard Webhooks signature over the id, timestamp and raw bytes", () => {
    const secret = mintWebhookSecret();
    const key = Buffer.from(secret.slice("whsec_".length), "base64");
    const signature = createHmac("sha256", key)
      .update(`msg_1.1800000000.`)
      .update(body)
      .digest("base64");
    const reading = {
      status: "read",
      deliveryId: "msg_1",
      timestampMs: 1_800_000_000_000,
      signatures: ["bm9wZQ==", signature],
    } as const;
    expect(verifyWebhookSignature({ scheme: "standard-webhooks", secret, reading, body })).toBe(
      true,
    );
    expect(
      verifyWebhookSignature({
        scheme: "standard-webhooks",
        secret,
        reading,
        body: Buffer.from('{"action":"closed"}'),
      }),
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        scheme: "standard-webhooks",
        secret,
        reading: { ...reading, deliveryId: "msg_2" },
        body,
      }),
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        scheme: "standard-webhooks",
        secret,
        reading: { ...reading, timestampMs: 1_800_000_001_000 },
        body,
      }),
    ).toBe(false);
  });

  it("verifies GitHub's sha256 signature over the body alone", () => {
    const secret = mintWebhookSecret();
    const hex = createHmac("sha256", secret).update(body).digest("hex");
    const reading = { status: "read", deliveryId: "guid", signatures: [hex] } as const;
    expect(verifyWebhookSignature({ scheme: "github", secret, reading, body })).toBe(true);
    expect(
      verifyWebhookSignature({ scheme: "github", secret: mintWebhookSecret(), reading, body }),
    ).toBe(false);
  });
});

describe("signed-body webhook signatures", () => {
  it("verifies a body signed with the endpoint's header, encoding and prefix, and refuses a wrong one", () => {
    const secret = "a-pasted-secret-of-enough-length";
    const raw = Buffer.from('{"event":"paid"}');
    const digest = createHmac("sha256", secret).update(raw).digest();
    const check = (
      format: { header: string; encoding: "hex" | "base64"; prefix: string },
      value: string,
      body: Buffer = raw,
      key: string = secret,
    ) => {
      const reading = readWebhookHeaders("hmac-sha256", { [format.header]: value }, format);
      if (reading.status !== "read") return false;
      return (
        verifiedWebhookDelivery({
          scheme: "hmac-sha256",
          secret: key,
          reading,
          body,
          mintedId: "minted",
        })?.deliveryId === "minted"
      );
    };
    const hex = { header: "x-signature", encoding: "hex", prefix: "sha256=" } as const;
    const base64 = { header: "x-payload-digest", encoding: "base64", prefix: "" } as const;
    expect(check(hex, `sha256=${digest.toString("hex")}`)).toBe(true);
    expect(check(hex, `sha256=${digest.toString("hex").toUpperCase()}`)).toBe(true);
    expect(check(base64, digest.toString("base64"))).toBe(true);
    // A missing prefix, another encoding, another body or another secret is refused.
    expect(check(hex, digest.toString("hex"))).toBe(false);
    expect(check(hex, `sha256=${digest.toString("base64")}`)).toBe(false);
    expect(check(hex, `sha256=${digest.toString("hex")}`, Buffer.from("{}"))).toBe(false);
    expect(check(base64, digest.toString("base64"), raw, "another-secret-of-enough-len")).toBe(
      false,
    );
    expect(readWebhookHeaders("hmac-sha256", { "x-signature": "x" })).toEqual({
      status: "refused",
      kind: "missing-signature",
    });
  });
});

describe("Stripe webhook signatures", () => {
  const secret = "whsec_test0123456789abcdefABCDEF";
  const body = Buffer.from('{"id":"evt_1","type":"invoice.paid"}');
  const sign = (text: Buffer, t = "1800000000") =>
    createHmac("sha256", secret).update(`${t}.`).update(text).digest("hex");
  const reading = (signatures: ReadonlyArray<string>) =>
    ({ status: "read", timestampMs: 1_800_000_000_000, signatures }) as const;

  it("passes a delivery when any v1 signature matches, and names it by the event id in its body", () => {
    expect(
      verifiedWebhookDelivery({
        scheme: "stripe",
        secret,
        reading: reading(["0".repeat(64), sign(body)]),
        body,
      }),
    ).toEqual({ deliveryId: "evt_1", keys: ["id:evt_1"] });
  });

  it("refuses a mismatched signature, one over another timestamp, and a signed body with no event id", () => {
    expect(
      verifiedWebhookDelivery({
        scheme: "stripe",
        secret,
        reading: reading(["0".repeat(64)]),
        body,
      }),
    ).toBeUndefined();
    expect(
      verifiedWebhookDelivery({
        scheme: "stripe",
        secret,
        reading: reading([sign(body, "1800000001")]),
        body,
      }),
    ).toBeUndefined();
    const noId = Buffer.from('{"type":"invoice.paid"}');
    expect(
      verifiedWebhookDelivery({
        scheme: "stripe",
        secret,
        reading: reading([sign(noId)]),
        body: noId,
      }),
    ).toBeUndefined();
  });
});

describe("sealed webhook secrets", () => {
  it("opens only with the recipient's sealing key and for the endpoint it was sealed for", () => {
    const recipient = makeSealingKeyPair();
    const other = makeSealingKeyPair();
    const secret = mintWebhookSecret();
    const sealed = sealWebhookSecret({
      secret,
      endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
      recipientMemberId: HUB,
      recipientPublicKey: recipient.publicKey,
    });
    expect(sealed.ciphertext).not.toContain(secret);
    expect(
      openWebhookSecret({
        sealed,
        endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
        privateKey: recipient.privateKey,
      }),
    ).toBe(secret);
    expect(
      openWebhookSecret({
        sealed,
        endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
        privateKey: other.privateKey,
      }),
    ).toBeUndefined();
    expect(
      openWebhookSecret({
        sealed,
        endpointId: "CCCCCCCCCCCCCCCCCCCCCC",
        privateKey: recipient.privateKey,
      }),
    ).toBeUndefined();
  });

  it("refuses a sealed secret whose tag was cut short", () => {
    const recipient = makeSealingKeyPair();
    const sealed = sealWebhookSecret({
      secret: "abcdefgh",
      endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
      recipientMemberId: HUB,
      recipientPublicKey: recipient.publicKey,
    });
    const bytes = Buffer.from(sealed.ciphertext, "base64url");
    // Eight bytes of ciphertext and the first four bytes of its real tag: a
    // GCM tag truncated to 32 bits, which still authenticates if its length is
    // not pinned.
    const truncated = Buffer.concat([bytes.subarray(0, 8), bytes.subarray(8, 12)]);
    expect(
      openWebhookSecret({
        sealed: { ...sealed, ciphertext: truncated.toString("base64url") },
        endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
        privateKey: recipient.privateKey,
      }),
    ).toBeUndefined();
  });

  it("opens a v2 hybrid X-Wing seal only for the right key, endpoint, and recipient, and refuses any modified byte", () => {
    const recipient = makeHybridSealingKeyPair();
    const other = makeHybridSealingKeyPair();
    const legacy = makeSealingKeyPair();
    const secret = mintWebhookSecret();
    const sealed = sealWebhookSecret({
      secret,
      endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
      recipientMemberId: HUB,
      recipientHybridPublicKey: recipient.publicKey,
    });
    expect("v" in sealed && sealed.v === 2).toBe(true);
    if (!("v" in sealed) || sealed.v !== 2) throw new Error("expected v2 seal");
    expect(sealed.algorithm).toBe("xwing");
    expect(sealed.ciphertext).not.toContain(secret);

    expect(
      openWebhookSecret({
        sealed,
        endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
        recipientMemberId: HUB,
        privateKey: legacy.privateKey,
        hybridPrivateKey: recipient.privateKey,
      }),
    ).toBe(secret);

    // Wrong key, missing hybrid key, wrong endpoint, wrong recipient (both via
    // caller expectation and by mutating the sealed envelope's recipient id).
    expect(
      openWebhookSecret({
        sealed,
        endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
        hybridPrivateKey: other.privateKey,
      }),
    ).toBeUndefined();
    expect(
      openWebhookSecret({
        sealed,
        endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
        privateKey: legacy.privateKey,
      }),
    ).toBeUndefined();
    expect(
      openWebhookSecret({
        sealed,
        endpointId: "CCCCCCCCCCCCCCCCCCCCCC",
        hybridPrivateKey: recipient.privateKey,
      }),
    ).toBeUndefined();
    expect(
      openWebhookSecret({
        sealed,
        endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
        recipientMemberId: SPOKE,
        hybridPrivateKey: recipient.privateKey,
      }),
    ).toBeUndefined();
    expect(
      openWebhookSecret({
        sealed: { ...sealed, recipientMemberId: SPOKE },
        endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
        hybridPrivateKey: recipient.privateKey,
      }),
    ).toBeUndefined();

    // Flip a byte in the ML-KEM-768 ciphertext part (bytes 0..1087), the X25519
    // ephemeral key part (bytes 1088..1119), the AES-GCM nonce, and the AES-GCM ciphertext/tag.
    const flipByte = (encoded: string, offset: number): string => {
      const bytes = Buffer.from(encoded, "base64url");
      const current = bytes[offset];
      if (current === undefined) throw new Error(`offset ${offset} out of range`);
      bytes[offset] = current ^ 0x01;
      return bytes.toString("base64url");
    };
    for (const tampered of [
      { ...sealed, encapsulatedKey: flipByte(sealed.encapsulatedKey, 0) },
      { ...sealed, encapsulatedKey: flipByte(sealed.encapsulatedKey, 1087) },
      { ...sealed, encapsulatedKey: flipByte(sealed.encapsulatedKey, 1088) },
      { ...sealed, encapsulatedKey: flipByte(sealed.encapsulatedKey, 1119) },
      { ...sealed, nonce: flipByte(sealed.nonce, 0) },
      { ...sealed, ciphertext: flipByte(sealed.ciphertext, 0) },
      {
        ...sealed,
        ciphertext: flipByte(
          sealed.ciphertext,
          Buffer.from(sealed.ciphertext, "base64url").length - 1,
        ),
      },
    ]) {
      expect(
        openWebhookSecret({
          sealed: tampered,
          endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
          hybridPrivateKey: recipient.privateKey,
        }),
      ).toBeUndefined();
    }
  });

  it("opens previous replaced secrets for both v2 hybrid X-Wing and legacy v1 P-256 seals", () => {
    const legacy = makeSealingKeyPair();
    const hybrid = makeHybridSealingKeyPair();
    const until = NOW + 86_400_000;
    const v1Previous = sealPreviousWebhookSecret({
      secret: "whsec_old_v1_secret",
      endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
      recipientMemberId: HUB,
      recipientPublicKey: legacy.publicKey,
      until,
    });
    const v2Previous = sealPreviousWebhookSecret({
      secret: "whsec_old_v2_secret",
      endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
      recipientMemberId: HUB,
      recipientHybridPublicKey: hybrid.publicKey,
      until,
    });
    expect(
      openPreviousWebhookSecret({
        sealed: v1Previous,
        endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
        recipientMemberId: HUB,
        privateKey: legacy.privateKey,
        hybridPrivateKey: hybrid.privateKey,
      }),
    ).toEqual({ secret: "whsec_old_v1_secret", until });
    expect(
      openPreviousWebhookSecret({
        sealed: v2Previous,
        endpointId: "BBBBBBBBBBBBBBBBBBBBBB",
        recipientMemberId: HUB,
        privateKey: legacy.privateKey,
        hybridPrivateKey: hybrid.privateKey,
      }),
    ).toEqual({ secret: "whsec_old_v2_secret", until });
  });
});
