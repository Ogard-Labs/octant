import { describe, expect, it } from "vitest";
import {
  decodePlatformSelectedDocumentReadOutcome as decodeRead,
  decodePlatformSelectedDocumentReplaceInput as decodeChange,
  decodePlatformSelectedDocumentReplaceOutcome as decodeReceipt,
} from "./platformTools";

describe("selected native document region", () => {
  const change = { opaqueRef: "region_1", revision: "version-1", text: "updated" };
  const read = { ...change, status: "read", kind: "paragraph" };

  it("accepts one bounded paragraph, formula or shape, including an empty replacement", () => {
    const limit = {
      opaqueRef: "a".repeat(256),
      revision: "b".repeat(256),
      text: "🟢".repeat(32_768),
    };
    for (const kind of ["paragraph", "formula", "shape"]) {
      const region = { ...limit, status: "read", kind };
      expect(decodeRead(region)).toMatchObject({ success: region });
    }
    expect(decodeChange(limit)).toMatchObject({ success: limit });
    expect(decodeChange({ ...change, text: "" })._tag).toBe("Success");
  });

  it("requires both opaque handles and bounded text in both directions", () => {
    for (const fields of [
      { opaqueRef: "" },
      { opaqueRef: "https://example.invalid/item" },
      { opaqueRef: "a".repeat(257) },
      { revision: undefined },
      { revision: "another item" },
      { revision: "b".repeat(257) },
      { text: ["many", "regions"] },
      { text: "a".repeat(65_537) },
    ]) {
      expect(decodeRead({ ...read, ...fields })._tag).toBe("Failure");
      expect(decodeChange({ ...change, ...fields })._tag).toBe("Failure");
    }
  });

  it("rejects caller-selected targets, provider payloads and content on a refusal", () => {
    for (const key of ["anchor", "account", "url", "tool", "token", "approved", "operationId"]) {
      expect(decodeChange({ ...change, [key]: "extra" })._tag).toBe("Failure");
      expect(decodeRead({ ...read, [key]: "extra" })._tag).toBe("Failure");
    }
    expect(decodeChange(read)._tag).toBe("Failure");
    expect(decodeRead({ ...read, kind: "bytes" })._tag).toBe("Failure");
    expect(decodeRead({ status: "refused" })._tag).toBe("Success");
    expect(decodeRead({ ...read, status: "refused" })._tag).toBe("Failure");
  });

  it("only reports a new revision on confirmed replacement", () => {
    const replaced = { status: "replaced", revision: "version-2" };
    expect(decodeReceipt(replaced)).toMatchObject({
      success: replaced,
    });
    expect(decodeReceipt({ status: "replaced" })._tag).toBe("Failure");
    for (const status of ["refused", "conflict", "unconfirmed"]) {
      expect(decodeReceipt({ status })._tag).toBe("Success");
      expect(decodeReceipt({ ...replaced, status })._tag).toBe("Failure");
    }
  });
});
