import { describe, expect, it } from "vitest";
import { buildFirstRunSteps, firstRunStep, readyFirstRunSteps } from "./firstRunStepModel";

describe("first-run navigation", () => {
  it("opens a ready draft directly and lists the steps in the order they are taken", () => {
    expect(firstRunStep(undefined, true)).toBe("first-thread");
    expect(buildFirstRunSteps("linux", true).map((step) => step.id)).toEqual([
      "providers",
      "project",
      "model",
      "first-thread",
    ]);
  });

  it("opens Providers without a usable model and never offers an empty model picker", () => {
    expect(firstRunStep(undefined, false)).toBe("providers");
    expect(firstRunStep("model", false)).toBe("providers");
    expect(buildFirstRunSteps("linux", false).map((step) => step.id)).toEqual([
      "providers",
      "project",
      "first-thread",
    ]);
  });

  it("ticks only what a first thread can already use, and never the thread itself", () => {
    expect([
      ...readyFirstRunSteps([
        { id: "provider", ready: true },
        { id: "project", ready: false },
        { id: "model", ready: true },
      ]),
    ]).toEqual(["providers", "model"]);
    expect(readyFirstRunSteps([{ id: "provider", ready: false }]).size).toBe(0);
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
