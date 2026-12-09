import { describe, expect, it } from "vitest";
import {
  PUBLIC_ENTRANCE_MAX_HEADER_BYTES,
  PUBLIC_FORWARD_MAX_BODY_BYTES,
  PUBLIC_FORWARD_MAX_ENVELOPE_BYTES,
  PUBLIC_FORWARD_MAX_PATH_CHARS,
  PUBLIC_FORWARD_MAX_WIRE_BYTES,
  WEBHOOK_QUERY_MAX_CHARS,
  type PublicForwardEnvelope,
  decodeHubRelayDevicesReceipt,
  decodeRelayAddress,
  decodeWebhookDeliveryEnvelope,
  webhookNameMarksCredential,
} from "./hubPublic";

const HUB = "11111111-1111-4111-8111-111111111111";

describe("the relay address a hub names", () => {
  it("is read only as a wss route, so no device or spoke dials the hub unencrypted", () => {
    const named = (relayUrl: string) => ({ hubMemberId: HUB, relayUrl });
    expect(decodeRelayAddress(named("wss://hub.example.com/relay/v1")).relayUrl).toBe(
      "wss://hub.example.com/relay/v1",
    );
    for (const relayUrl of [
      "ws://127.0.0.1:8443/relay/v1",
      "ws://hub.example.com/relay/v1",
      "https://hub.example.com/relay/v1",
    ]) {
      expect(() => decodeRelayAddress(named(relayUrl)), relayUrl).toThrow();
      expect(
        () =>
          decodeHubRelayDevicesReceipt({ status: "recorded", count: 0, relay: named(relayUrl) }),
        relayUrl,
      ).toThrow();
    }
  });
});

describe("a public request forwarded over the private link", () => {
  it("fits the link's own bound at its largest, so the transport never cuts one the route read", () => {
    expect(PUBLIC_FORWARD_MAX_ENVELOPE_BYTES).toBeLessThanOrEqual(PUBLIC_FORWARD_MAX_WIRE_BYTES);
  });

  it("reads the largest request an entrance takes, its text all characters that escape", () => {
    const quotes = (length: number) => '"'.repeat(length);
    const largest: PublicForwardEnvelope = {
      method: "POST",
      path: `/${quotes(PUBLIC_FORWARD_MAX_PATH_CHARS - 1)}`,
      query: quotes(WEBHOOK_QUERY_MAX_CHARS),
      headers: { "x-a": quotes(PUBLIC_ENTRANCE_MAX_HEADER_BYTES) },
      body: Buffer.alloc(PUBLIC_FORWARD_MAX_BODY_BYTES).toString("base64"),
    };
    expect(Buffer.byteLength(JSON.stringify(largest))).toBeLessThanOrEqual(
      PUBLIC_FORWARD_MAX_ENVELOPE_BYTES,
    );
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

describe("a webhook delivery on its way to the spoke", () => {
  it("decodes an envelope with a query and ordinary headers and refuses a credential-named header", () => {
    const envelope = {
      endpointId: "AAAAAAAAAAAAAAAAAAAAAA",
      deliveryId: "msg_1",
      receivedAt: 1,
      headers: {
        "webhook-signature": "v1,abc",
        "x-hub-signature-256": "sha256=abc",
        "content-type": "application/json",
        "x-github-event": "push",
        "user-agent": "GitHub-Hookshot/1",
      },
      query: "source=ci&run=7",
      body: Buffer.from("{}").toString("base64"),
    };
    expect(decodeWebhookDeliveryEnvelope(envelope)).toMatchObject({
      query: "source=ci&run=7",
      headers: { "user-agent": "GitHub-Hookshot/1" },
    });
    for (const name of ["x-api-key", "x-auth-token", "authorization", "x-signature", "cookie"]) {
      expect(
        () => decodeWebhookDeliveryEnvelope({ ...envelope, headers: { [name]: "secret" } }),
        name,
      ).toThrow();
    }
    const many = Object.fromEntries(
      Array.from({ length: 65 }, (_, index) => [`x-extra-${index}`, "1"]),
    );
    expect(() => decodeWebhookDeliveryEnvelope({ ...envelope, headers: many })).toThrow();
  });
});
