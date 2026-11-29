import { describe, expect, it } from "vitest";
import { messageTime, turnElapsed, usageLimitWait } from "./turnTime";

const now = new Date(2026, 10, 25, 17, 47);
const at = (year: number, month: number, day: number, hour: number, minute: number) =>
  new Date(year, month, day, hour, minute).toISOString();

describe("a message's time", () => {
  it("is the clock alone today, and names the day before that", () => {
    const today = messageTime(at(2026, 10, 25, 16, 45), now);
    expect(today).toMatch(/45/);
    expect(today).not.toMatch(/25/);
    expect(messageTime(at(2026, 10, 24, 16, 45), now)).toMatch(/24.*45/);
    expect(messageTime(at(2025, 10, 24, 16, 45), now)).toMatch(/2025/);
  });

  it("says nothing of a time it cannot read", () => {
    expect(messageTime("soon", now)).toBe("");
    expect(turnElapsed("soon", now)).toBe("");
  });
});

describe("a running turn's time", () => {
  it("counts seconds, then minutes, then hours", () => {
    const since = (seconds: number) => new Date(now.getTime() - seconds * 1_000).toISOString();
    expect(turnElapsed(since(1), now)).toBe("1s");
    expect(turnElapsed(since(44 * 60), now)).toBe("44m");
    expect(turnElapsed(since(3_900), now)).toBe("1h 5m");
    // A computer whose clock runs ahead never shows a negative time.
    expect(turnElapsed(since(-30), now)).toBe("0s");
  });

  it("rolls minutes into hours and hours into days", () => {
    const since = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
    expect(turnElapsed(since(59), now)).toBe("59m");
    expect(turnElapsed(since(2 * 60), now)).toBe("2h");
    expect(turnElapsed(since(25 * 60), now)).toBe("1d 1h");
    expect(turnElapsed(since(3 * 24 * 60), now)).toBe("3d");
    expect(turnElapsed(since((3 * 24 + 2) * 60 + 57), now)).toBe("3d 2h");
  });
});

describe("a turn held at its usage limit", () => {
  const minutesFromNow = (minutes: number) =>
    new Date(now.getTime() + minutes * 60_000).toISOString();

  it("names the reset when the provider gave one, and does not tick", () => {
    const wait = usageLimitWait(minutesFromNow(42), minutesFromNow(-3 * 24 * 60), now);
    expect(wait.since).toBeUndefined();
    expect(wait.label).toBe(`Usage limit resets ${messageTime(minutesFromNow(42), now)}`);
  });

  it("says how long it has waited when the reset is unknown or already past", () => {
    const stopped = minutesFromNow(-(3 * 24 + 2) * 60);
    for (const resetsAt of [undefined, minutesFromNow(-5)]) {
      const wait = usageLimitWait(resetsAt, stopped, now);
      expect(wait.label).toBe("Waiting on the usage limit for");
      expect(wait.spoken).toBe("Waiting on the usage limit");
      expect(wait.since).toBe(stopped);
      expect(`${wait.label} ${turnElapsed(stopped, now)}`).toBe(
        "Waiting on the usage limit for 3d 2h",
      );
    }
  });
});
