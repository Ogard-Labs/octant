import { describe, expect, it } from "vitest";
import { decodeStableHostId, SEALED_PUSH_TEXT_BYTES, type UtcTimestamp } from "@octant/contracts";
import { buildPushAlert } from "@octant/domain/push-notification-policy";
import { pushTextContent, sealPushText } from "./sealedPushText";
import {
  openSealedPushText,
  phoneTextKeys,
  referenceOpen,
  x25519PrivateFromRaw,
} from "./sealedPushText.test-support";

const hostId = "11111111-1111-4111-8111-111111111111";
const deviceId = "22222222-2222-4222-8222-222222222222";
const content = { v: 2, kind: "waiting", hostId, title: "Waiting for you: Acme", body: "On Mac" };

describe("an alert sealed to one phone", () => {
  it("is checked with an opener that opens the published RFC 9180 vector for this suite", () => {
    // CFRG test-vectors.json: mode 0, KEM 0x0020, KDF 0x0001, AEAD 0x0002, first encryption.
    const opened = referenceOpen({
      recipient: x25519PrivateFromRaw(
        Buffer.from("497b4502664cfea5d5af0b39934dac72242a74f8480451e1aee7d6a53320333d", "hex"),
      ),
      enc: Buffer.from("6c93e09869df3402d7bf231bf540fadd35cd56be14f97178f0954db94b7fc256", "hex"),
      info: Buffer.from("4f6465206f6e2061204772656369616e2055726e", "hex"),
      aad: Buffer.from("436f756e742d30", "hex"),
      ciphertext: Buffer.from(
        "e5d84cd531cfb583096e7cfa9641bd3079cf3a91cda813c52deb5f512be9931980a41de125a925cdad859d5b7a",
        "hex",
      ),
    });
    expect(opened.toString("hex")).toBe(
      "4265617574792069732074727574682c20747275746820626561757479",
    );
  });

  it("opens only with that phone's key, for that computer and device", () => {
    const phone = phoneTextKeys();
    const sealed = sealPushText({ hostId, deviceId, textKey: phone.textKey, content });
    if (sealed === undefined) throw new Error("expected a sealed text");
    const open = (recipient = phone.privateKey, at = { hostId, deviceId }) =>
      openSealedPushText({ sealed, recipient, ...at });
    expect(open()).toEqual(content);
    expect(() => open(phoneTextKeys().privateKey)).toThrow();
    const other = "33333333-3333-4333-8333-333333333333";
    expect(() => open(phone.privateKey, { hostId, deviceId: other })).toThrow();
    expect(() => open(phone.privateKey, { hostId: other, deviceId })).toThrow();
  });

  it("is one size whatever it says, and never the same bytes twice", () => {
    const { textKey } = phoneTextKeys();
    const seal = (title: string) =>
      sealPushText({ hostId, deviceId, textKey, content: { ...content, title } });
    const short = seal("Hi");
    const long = seal("x".repeat(80));
    expect(Buffer.from(short?.ciphertext ?? "", "base64url")).toHaveLength(
      SEALED_PUSH_TEXT_BYTES + 16,
    );
    expect(long?.ciphertext).toHaveLength(short?.ciphertext.length ?? 0);
    expect(seal("Hi")?.ciphertext).not.toBe(short?.ciphertext);
  });

  it("has room for the longest alert a computer can build", () => {
    const quotes = '"'.repeat(200);
    const built = buildPushAlert({
      source: "thread",
      kind: "approval-needed",
      hostId: decodeStableHostId(hostId),
      threadId: "t".repeat(64),
      mode: "code",
      computerLabel: quotes,
      threadTitle: quotes,
      projectName: quotes,
      threadTitles: true,
      collapseId: "q2HnS1wZcV0k3fA8uYt7Rg",
      sequence: 1,
      occurredAt: "2026-12-27T12:00:00.000Z" as UtcTimestamp,
      heldSecrets: { status: "ready", values: [] },
    });
    if (built.type !== "alert") throw new Error("expected an alert");
    const phone = phoneTextKeys();
    const sealed = sealPushText({
      hostId,
      deviceId,
      textKey: phone.textKey,
      content: pushTextContent(built.alert),
    });
    if (sealed === undefined) throw new Error("the longest alert did not fit");
    expect(
      openSealedPushText({ sealed, recipient: phone.privateKey, hostId, deviceId }),
    ).toMatchObject({ v: 2, kind: "approval-needed", title: built.alert.title });
  });

  it("refuses a key that is no usable one, and content over the bound", () => {
    const seal = (textKey: string, title = "Hi") =>
      sealPushText({ hostId, deviceId, textKey, content: { ...content, title } });
    // The all-zero point makes the same secret for everybody.
    expect(seal(Buffer.alloc(32).toString("base64url"))).toBeUndefined();
    expect(seal("short")).toBeUndefined();
    expect(seal(phoneTextKeys().textKey, "x".repeat(SEALED_PUSH_TEXT_BYTES))).toBeUndefined();
  });
});
