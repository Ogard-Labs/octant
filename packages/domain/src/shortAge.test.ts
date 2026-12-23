import { describe, expect, it } from "vitest";
import { shortAge } from "./shortAge";

const NOW = Date.parse("2026-11-14T12:00:00.000Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ago = (ms: number) => shortAge(new Date(NOW - ms).toISOString(), NOW);

describe("A short age", () => {
  it("reads now under a minute and for a time ahead of the clock", () => {
    expect(ago(59_000)).toBe("now");
    expect(ago(-5 * MINUTE)).toBe("now");
  });

  it("floors every unit and never runs past three characters", () => {
    expect(ago(12 * MINUTE)).toBe("12m");
    expect(ago(59 * MINUTE + 40_000)).toBe("59m");
    expect(ago(5 * HOUR)).toBe("5h");
    expect(ago(3 * DAY)).toBe("3d");
    expect(ago(14 * DAY)).toBe("2w");
    expect(ago(364 * DAY)).toBe("52w");
    expect(ago(800 * DAY)).toBe("2y");
  });

  it("is absent for a time that is missing or not a date", () => {
    expect(shortAge(undefined, NOW)).toBeUndefined();
    expect(shortAge("yesterday", NOW)).toBeUndefined();
  });
});
