import { describe, expect, it } from "vitest";
import { providerLimitWindowName, providerLimitWindowShortLabel } from "./providerLimitWindow";

describe("provider limit window short names", () => {
  it("names a five-hour window by its length", () => {
    expect(providerLimitWindowShortLabel("five_hour")).toBe("5h");
    expect(providerLimitWindowShortLabel("primary_5h")).toBe("5h");
  });

  it("names a seven-day window as the week it meters", () => {
    expect(providerLimitWindowShortLabel("seven_day")).toBe("Week");
    expect(providerLimitWindowShortLabel("secondary_7d")).toBe("Week");
  });

  it("names a calendar-month plan window as the month it meters", () => {
    expect(providerLimitWindowShortLabel("monthly")).toBe("Month");
  });

  it("keeps the full label for a window whose length is not a plain duration", () => {
    expect(providerLimitWindowShortLabel("gpt-5:weekly-opus")).toBe("weekly-opus limit");
  });
});

describe("what a provider limit window meters", () => {
  it("names a model's own window, and leaves out a scope that is the whole plan", () => {
    expect(providerLimitWindowName("gpt-5:seven_day")).toEqual({
      label: "7-day limit",
      scope: "gpt-5",
    });
    expect(providerLimitWindowName("codex:secondary_7d")).toEqual({ label: "7-day limit" });
    expect(providerLimitWindowName("account:five_hour")).toEqual({ label: "5-hour limit" });
  });
});
