import { LocalUsageHistoryClientFailure } from "@octant/client-runtime";
import { describe, expect, it, vi } from "vitest";
import { usageSeriesColors, usageSeriesOrder } from "./usageSeries";
import { dayAt } from "./UsageHistoryChart";
import { usageHistoryFailure } from "./useUsageHistory";

vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

const look = {
  scheme: "light",
  mono: false,
  ink: "#101010",
  quiet: "#777777",
  surface: "#ffffff",
} as const;

describe("a provider's place and colour on the usage chart", () => {
  it("keeps both whatever else is on the chart", () => {
    expect(usageSeriesOrder(["zeta", "pi", "claude-code", "opencode"])).toEqual([
      "opencode",
      "claude-code",
      "pi",
      "zeta",
    ]);
    const alone = usageSeriesColors(["claude-code"], look);
    const among = usageSeriesColors(["codex", "opencode", "claude-code"], look);
    expect(among.get("claude-code")).toBe(alone.get("claude-code"));
    expect(new Set(among.values()).size).toBe(3);
  });

  it("gives providers it does not know the quiet ink once the series run out", () => {
    const colors = usageSeriesColors(["alpha", "beta", "gamma"], look);
    expect(colors.get("alpha")).not.toBe(look.quiet);
    expect([colors.get("beta"), colors.get("gamma")]).toEqual([look.quiet, look.quiet]);
  });

  it("steps one ink where the theme has no colour", () => {
    const colors = usageSeriesColors(["codex", "opencode", "claude-code"], { ...look, mono: true });
    expect(new Set(colors.values()).size).toBe(3);
    expect(colors.get("opencode")?.toLowerCase()).toBe(look.ink);
  });

  it("finds the day under a finger, also past the plot's ends", () => {
    expect([-5, 0, 55, 99, 140].map((x) => dayAt(x, 100, 10))).toEqual([0, 0, 5, 9, 9]);
    expect(dayAt(10, 0, 10)).toBeUndefined();
  });
});

describe("why a computer's usage history could not be read", () => {
  it.each([
    [0, "unreachable"],
    [401, "refused"],
    [403, "refused"],
    [404, "outdated"],
    [405, "outdated"],
    [500, "failed"],
  ] as const)("reads %i as %s", (status, reason) => {
    expect(
      usageHistoryFailure(new LocalUsageHistoryClientFailure(status, "History could not load.")),
    ).toBe(reason);
  });

  it("does not guess at an answer it cannot read", () => {
    expect(usageHistoryFailure(new Error("decode"))).toBe("failed");
  });
});
