import { INDEFINITE_SNOOZE_UNTIL } from "@octant/domain/thread-completion-policy";
import { describe, expect, it } from "vitest";
import { snoozedUntilWords } from "./snoozedUntil";

const now = new Date(2026, 9, 6, 18, 0).getTime();
const at = (day: number, hour: number) => new Date(2026, 9, day, hour, 32, 15).toISOString();

describe("snoozedUntilWords", () => {
  it("says the clock alone for today, without seconds", () => {
    expect(snoozedUntilWords(at(6, 19), now, "24h")).toBe("Snoozed until 19:32");
    expect(snoozedUntilWords(at(6, 19), now, "12h")).toMatch(/^Snoozed until 7:32\sPM$/i);
  });

  it("says the day for any other", () => {
    expect(snoozedUntilWords(at(7, 9), now, "24h")).toMatch(/^Snoozed until Wed,.*Oct.*09:32$/);
  });

  it("says no time where there is none", () => {
    expect(snoozedUntilWords(INDEFINITE_SNOOZE_UNTIL, now, null)).toBe("Snoozed indefinitely");
  });
});
