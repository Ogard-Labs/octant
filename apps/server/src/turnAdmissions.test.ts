import { describe, expect, it } from "vitest";
import { TurnAdmissions } from "./turnAdmissions";

describe("turn admission", () => {
  it("holds a thread before preparation starts and through a concurrent retry's refusal", async () => {
    const starts = new TurnAdmissions<string>();
    const first = Promise.withResolvers<string>();
    const retry = Promise.withResolvers<string>();
    const original = starts.track("a", () => {
      expect(starts.has("a")).toBe(true);
      return first.promise;
    });
    const repeated = starts.track("a", () => retry.promise);
    expect(starts.has("b")).toBe(false);

    const refusal = new Error("stale");
    retry.reject(refusal);
    await expect(repeated).rejects.toBe(refusal);
    expect(starts.has("a")).toBe(true);
    first.resolve("accepted");
    await expect(original).resolves.toBe("accepted");
    expect(starts.has("a")).toBe(false);
  });

  it("releases a synchronous refusal and ignores a late duplicate release", async () => {
    const starts = new TurnAdmissions<string>();
    await expect(
      starts.track("a", () => {
        throw new Error("moving");
      }),
    ).rejects.toThrow("moving");
    expect(starts.has("a")).toBe(false);
    const earlier = starts.hold("a");
    earlier();
    const later = starts.hold("a");
    earlier();
    expect(starts.has("a")).toBe(true);
    later();
    expect(starts.has("a")).toBe(false);
  });
});
