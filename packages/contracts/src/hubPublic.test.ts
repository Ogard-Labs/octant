import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import { decodeRelayAddress, SealedWebhookSecret, webhookNameMarksCredential } from "./hubPublic";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

const HUB = "11111111-1111-4111-8111-111111111111";

describe("the relay address a computer names", () => {
  it("is read only as a wss route, so no device dials it unencrypted", () => {
    const named = (relayUrl: string) => ({ hubMemberId: HUB, relayUrl });
    expect(decodeRelayAddress(named("wss://studio.example.com/relay/v1")).relayUrl).toBe(
      "wss://studio.example.com/relay/v1",
    );
    for (const relayUrl of [
      "ws://127.0.0.1:8443/relay/v1",
      "ws://studio.example.com/relay/v1",
      "https://studio.example.com/relay/v1",
    ])
      expect(() => decodeRelayAddress(named(relayUrl)), relayUrl).toThrow();
  });
});

describe("a webhook secret sealed to a public entrance", () => {
  it("reads both sealed shapes and refuses a cut one", () => {
    const decode = Schema.decodeUnknownSync(SealedWebhookSecret, STRICT_DECODE_OPTIONS);
    const v2 = {
      v: 2,
      algorithm: "xwing",
      recipientMemberId: HUB,
      encapsulatedKey: "F".repeat(1494),
      nonce: "G".repeat(16),
      ciphertext: "H".repeat(384),
    };
    const v1 = {
      recipientMemberId: HUB,
      ephemeralPublicKey: "I".repeat(87),
      nonce: "G".repeat(16),
      ciphertext: "H".repeat(384),
    };
    expect(decode(v2)).toEqual(v2);
    expect(decode(v1)).toEqual(v1);
    expect(() => decode({ ...v2, encapsulatedKey: "F".repeat(1493) })).toThrow();
  });
});

describe("a header or query name that marks a credential", () => {
  it("catches the common carriers of a signed URL, a password and a session, by name", () => {
    for (const name of [
      "sig",
      "signature",
      "X-Amz-Signature",
      "pass",
      "passwd",
      "pwd",
      "db_pwd",
      "x-bearer",
      "x-session",
      "session_id",
      "access_token",
    ])
      expect(webhookNameMarksCredential(name), name).toBe(true);
  });

  it("leaves ordinary names alone, code among them", () => {
    for (const name of ["code", "assignee", "design", "passenger", "compass", "x-github-event"])
      expect(webhookNameMarksCredential(name), name).toBe(false);
  });
});
