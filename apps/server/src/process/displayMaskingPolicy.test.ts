import { describe, expect, it } from "vitest";
import {
  displayMaskSpans,
  hostDisplayMaskSpans,
  maskedHostDisplayText,
} from "@octant/domain/display-masking-policy";
import { noteIssuedSecret, readInMemoryHostSecrets, secretForms } from "./secretRedaction";

describe("display matching where the host already has a secret", () => {
  const value = 'synthetic "a/b" + \\ ~?';
  const hostSecretForms = secretForms(value);
  const options = { enabled: true };
  const hex = Buffer.from(value).toString("hex");

  it("produces only a masked display copy for broker values and their encodings", () => {
    noteIssuedSecret(value);
    const text = `result ${value} / ${hex} / ${encodeURIComponent(value)} ready`;
    // None of these strings has a shape the renderer could recognize.
    expect(displayMaskSpans(text, options)).toEqual([]);
    const copy = maskedHostDisplayText(text, readInMemoryHostSecrets());
    expect(copy).toBe("result •••• / •••• / •••• ready");
  });

  it.each([
    value,
    hex,
    hex.toUpperCase(),
    JSON.stringify(value).slice(1, -1),
    encodeURIComponent(value),
    encodeURIComponent(value).replaceAll("%20", "+"),
  ])("returns only offsets for a known plain or encoded form (%#)", (form) => {
    const text = `-> ${form} <-`;
    expect(hostDisplayMaskSpans(text, hostSecretForms, options)).toEqual([[3, 3 + form.length]]);
    expect(hostDisplayMaskSpans(text, hostSecretForms, { enabled: false })).toEqual([]);
  });

  it.each([0, 1, 2])("covers the secret inside base64 after %i prefix bytes", (alignment) => {
    const bytes = Buffer.from("x".repeat(alignment) + value);
    const start = Math.ceil((alignment * 8) / 6);
    const end = Math.floor((bytes.length * 8) / 6);
    for (const encoding of ["base64", "base64url"] as const) {
      expect(hostDisplayMaskSpans(bytes.toString(encoding), hostSecretForms, options)).toEqual([
        [start, end],
      ]);
    }
  });

  it("does not retain the host's values between calls", () => {
    expect(hostDisplayMaskSpans(hex, hostSecretForms, options)).toEqual([[0, hex.length]]);
    expect(displayMaskSpans(hex, { enabled: true })).toEqual([]);
  });
});
