import { describe, expect, it } from "vitest";
import { blockedToolRefusal, withheldHarnessTools } from "./blockedToolsPolicy";

describe("blocking Octant Harness's tools", () => {
  it("leaves out the tools the person named and nothing else", () => {
    expect([...withheldHarnessTools(["web-search", "edit"])].sort()).toEqual([
      "edit",
      "web-search",
    ]);
    expect(withheldHarnessTools([]).size).toBe(0);
  });

  it("takes the tools that run a command along when commands are blocked", () => {
    expect([...withheldHarnessTools(["bash"])].sort()).toEqual([
      "bash",
      "diagnostics",
      "goal-check",
    ]);
  });

  it("refuses a name the harness has no tool for, so the list never names one that would still run", () => {
    expect(blockedToolRefusal("octant-harness", "bash")).toBeUndefined();
    expect(blockedToolRefusal("octant-harness", "WebFetch")).toMatch(
      /no built-in tool named WebFetch/,
    );
    expect(blockedToolRefusal("claude", "WebFetch")).toBeUndefined();
    expect(blockedToolRefusal("codex", "read")).toMatch(/Codex can block only/);
  });
});
