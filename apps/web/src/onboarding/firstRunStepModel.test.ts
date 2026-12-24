import { describe, expect, it } from "vitest";
import { buildFirstRunSteps, firstRunStep } from "./firstRunStepModel";

describe("first-run navigation", () => {
  it("opens a ready draft directly and keeps setup choices available", () => {
    expect(firstRunStep(undefined, true)).toBe("first-thread");
    expect(buildFirstRunSteps("linux", true).map((step) => step.id)).toEqual([
      "first-thread",
      "providers",
      "project",
      "model",
    ]);
  });

  it("opens Providers without a usable model and never offers an empty model picker", () => {
    expect(firstRunStep(undefined, false)).toBe("providers");
    expect(firstRunStep("model", false)).toBe("providers");
    expect(buildFirstRunSteps("linux", false).map((step) => step.id)).toEqual([
      "first-thread",
      "providers",
      "project",
    ]);
  });

  it("keeps an explicit destination when provider readiness changes", () => {
    expect(firstRunStep("project", true)).toBe("project");
    expect(firstRunStep("providers", true)).toBe("providers");
    expect(firstRunStep("first-thread", false)).toBe("first-thread");
  });

  it.each([
    { hostPlatform: "linux", summary: "What this computer can actually reach." },
    { hostPlatform: "darwin", summary: "What this Mac can actually reach." },
  ] as const)("names the $hostPlatform host's computer in the providers step", (host) => {
    const step = buildFirstRunSteps(host.hostPlatform, false).find(
      (item) => item.id === "providers",
    );
    expect(step?.summary).toBe(host.summary);
  });
});
