import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PlanUsageLine } from "./PlanUsageLine";

const NOW = Date.parse("2026-08-18T09:00:00.000Z");

describe("the plan usage line", () => {
  it("names each window, keeps its reset and says when one is spent", () => {
    render(
      <PlanUsageLine
        now={NOW}
        resetsAt={new Map([["five_hour", "2026-08-18T11:30:00.000Z"]])}
        windows={[
          { window: "seven_day", short: "Week", name: "7-day limit", percent: 0, level: "spent" },
          { window: "five_hour", short: "5h", name: "5-hour limit", percent: 60, level: "ok" },
        ]}
      />,
    );
    const pills = screen.getAllByRole("img");
    expect(pills.map((pill) => pill.textContent)).toEqual([
      "5h · 60% left · resets in 2h 30m",
      "Week · limit reached",
    ]);
    expect(pills[0]).toHaveAttribute("data-level", "ok");
    expect(pills[1]).toHaveAttribute("data-level", "spent");
  });

  it("tells two windows of the same length apart by their full names", () => {
    render(
      <PlanUsageLine
        now={NOW}
        resetsAt={new Map()}
        windows={[
          { window: "seven_day", short: "Week", name: "7-day limit", percent: 80, level: "ok" },
          {
            window: "opus:seven_day",
            short: "Week",
            name: "7-day limit, opus",
            percent: 40,
            level: "ok",
          },
        ]}
      />,
    );
    expect(screen.getAllByRole("img").map((pill) => pill.textContent)).toEqual([
      "7-day window · 80% left",
      "7-day window, opus · 40% left",
    ]);
  });
});
