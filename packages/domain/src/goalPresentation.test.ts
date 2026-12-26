import { describe, expect, it } from "vitest";
import {
  goalBudgetDraftFrom,
  goalBudgetFromDraft,
  goalBudgetReading,
  goalCriteriaSummary,
} from "./goalPresentation";

describe("a goal's budget as a person writes it", () => {
  const stored = { turnBudget: 12, timeBudgetMs: 90_500 };

  it("reads the limits that are set, none, or that a field needs a fix", () => {
    expect(goalBudgetReading(goalBudgetDraftFrom(stored))).toBe("12 turns · 2 min");
    expect(goalBudgetReading(goalBudgetDraftFrom({}))).toBe("None");
    expect(goalBudgetReading({ turns: "0", minutes: "", tokens: "" })).toBe("Needs a fix");
  });

  it("sends no budget while nothing was changed, and keeps an exact time left as shown", () => {
    const draft = goalBudgetDraftFrom(stored);
    expect(goalBudgetFromDraft(draft, stored)).toEqual({ kind: "unchanged" });
    expect(goalBudgetFromDraft({ ...draft, turns: "20" }, stored)).toEqual({
      kind: "valid",
      budget: { turnBudget: 20, timeBudgetMs: 90_500 },
    });
    expect(goalBudgetFromDraft({ ...draft, minutes: "", tokens: "1.5" }, stored)).toEqual({
      kind: "invalid",
    });
  });

  it("counts the criteria that are met", () => {
    expect(
      goalCriteriaSummary([
        { id: "c1", text: "One", status: "met" },
        { id: "c2", text: "Two", status: "unmet" },
      ]),
    ).toBe("1 of 2 met");
  });
});
