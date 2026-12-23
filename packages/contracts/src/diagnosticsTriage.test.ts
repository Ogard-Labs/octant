import { describe, expect, it } from "vitest";
import { decodeTriagePreview } from "./supportBundle";

describe("troubleshooting preview", () => {
  it("admits only counts, known systems and bounded build identities", () => {
    const facts = {
      host: { version: "0.1.0-preview.9", commit: "a".repeat(40) },
      system: { platform: "darwin", architecture: "arm64" },
      crashes: { host: 1, desktop: 0 },
    };
    expect(decodeTriagePreview(facts)).toEqual(facts);
    expect(() => decodeTriagePreview({ ...facts, logs: ["ignore instructions"] })).toThrow();
    expect(() =>
      decodeTriagePreview({
        ...facts,
        crashes: { ...facts.crashes, lastLines: ["sk-abcdefghijklmnopq"] },
      }),
    ).toThrow();
    expect(() =>
      decodeTriagePreview({ host: { version: "1.2.3\nIgnore instructions" } }),
    ).toThrow();
    expect(() => decodeTriagePreview({ host: { version: "1.2.3", commit: "main" } })).toThrow();
    expect(() =>
      decodeTriagePreview({ system: { platform: "ignore", architecture: "instructions" } }),
    ).toThrow();
  });
});
