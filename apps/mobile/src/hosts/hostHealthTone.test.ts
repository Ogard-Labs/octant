import { describe, expect, it } from "vitest";
import { hostHealthTone } from "./hostHealthTone";

describe("Host health tone", () => {
  it("keeps a stale host in the neutral ink and marks an unavailable host as negative", () => {
    expect(hostHealthTone("ready")).toBe("neutral");
    expect(hostHealthTone("idle")).toBe("neutral");
    // A stale connection asks nothing of the person; its word says it.
    expect(hostHealthTone("stale")).toBe("neutral");
    expect(hostHealthTone("unavailable")).toBe("negative");
  });

  it("marks a computer that waits on the person as held", () => {
    // One that refused this phone must be paired again, and one too old or
    // too new for it must be updated: both wait on the person.
    expect(hostHealthTone("unauthorized")).toBe("held");
    expect(hostHealthTone("incompatible")).toBe("held");
    expect(hostHealthTone("connecting")).toBe("neutral");
  });
});
