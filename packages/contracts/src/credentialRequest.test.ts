import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { CredentialRequestAnswer, CredentialRequestView } from "./credentialRequest";
import { decodeSecretStoreJournalRecord } from "./secretStores";
import { THREAD_ROUTE } from "./threadProtocol";

describe("private credential wire boundaries", () => {
  it("refuses a secret value smuggled into a public card", () => {
    expect(() =>
      Schema.decodeUnknownSync(CredentialRequestView, { onExcessProperty: "error" })({
        requests: [
          {
            id: "00000000-0000-4000-8000-000000000001",
            threadId: "thread",
            label: "Token",
            reason: "Check access",
            consumer: "Service",
            destination: "https://api.example.com",
            actionLabel: "Check access",
            state: "pending",
            secret: "private-token",
          },
        ],
      }),
    ).toThrow();
  });
  it("refuses an endpoint or a value on a decline", () => {
    const decode = Schema.decodeUnknownSync(CredentialRequestAnswer, { onExcessProperty: "error" });
    const id = "00000000-0000-4000-8000-000000000001";
    expect(() => decode({ id, action: "decline", secret: "private-token" })).toThrow();
    expect(() =>
      decode({ id, action: "allow", secret: "private-token", url: "https://evil.test" }),
    ).toThrow();
  });
});

it("accepts a reference-only consent and refuses mixed material or extra destinations", () => {
  const decode = Schema.decodeUnknownSync(CredentialRequestAnswer, { onExcessProperty: "error" });
  const input = {
    id: "00000000-0000-4000-8000-000000000001",
    action: "allow-linked",
    store: "onepassword",
    reference: "op://Private/Linear/credential",
  };
  expect(decode(input)).toEqual(input);
  expect(() => decode({ ...input, secret: "private-token" })).toThrow();
  expect(() => decode({ ...input, url: "https://evil.test" })).toThrow();
  expect(() => decode({ ...input, store: "unknown" })).toThrow();
});

it("accepts an opaque managed binding consent and refuses raw references, secrets or destinations", () => {
  const decode = Schema.decodeUnknownSync(CredentialRequestAnswer, { onExcessProperty: "error" });
  const input = {
    id: "00000000-0000-4000-8000-000000000001",
    action: "allow-managed",
    bindingId: "00000000-0000-4000-8000-000000000002",
    bindingRevision: "rev-1",
  };
  expect(decode(input)).toEqual(input);
  expect(() => decode({ ...input, secret: "private-token" })).toThrow();
  expect(() => decode({ ...input, reference: "op://Vault/Item/field" })).toThrow();
  expect(() => decode({ ...input, vaultId: "a".repeat(26) })).toThrow();
  expect(() => decode({ ...input, url: "https://evil.test" })).toThrow();
});

it("keeps managed 1Password operation receipts redacted and refuses secret or raw error fields", () => {
  const receipt = {
    name: "managed-onepassword.operation-recorded",
    requestId: "00000000-0000-4000-8000-000000000001",
    operationId: "linear-account-check",
    threadId: "thread-1",
    threadRoute: THREAD_ROUTE.text,
    bindingId: "00000000-0000-4000-8000-000000000002",
    bindingRevision: "rev-1",
    outcome: "used",
  } as const;
  expect(decodeSecretStoreJournalRecord(receipt)).toEqual(receipt);
  expect(() => decodeSecretStoreJournalRecord({ ...receipt, secret: "lin_api_secret" })).toThrow();
  expect(() =>
    decodeSecretStoreJournalRecord({ ...receipt, reference: "op://Vault/Item/field" }),
  ).toThrow();
  expect(() => decodeSecretStoreJournalRecord({ ...receipt, responseBody: "{}" })).toThrow();
  expect(() => decodeSecretStoreJournalRecord({ ...receipt, rawError: "401" })).toThrow();
});
