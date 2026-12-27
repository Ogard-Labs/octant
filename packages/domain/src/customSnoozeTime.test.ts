import { afterEach, describe, expect, it } from "vitest";
import { customSnoozeTime, defaultCustomSnooze } from "./customSnoozeTime";

const zone = process.env.TZ;
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

describe("a custom snooze time", () => {
  it("starts at 09:00 tomorrow in the person's own calendar, over a month's end", () => {
    expect(defaultCustomSnooze(new Date(2026, 11, 31, 23, 30))).toEqual({
      date: "2027-01-01",
      time: "09:00",
    });
  });

  it("names the instant of a local date and time", () => {
    const now = new Date(2026, 11, 26, 10, 0).getTime();
    expect(customSnoozeTime({ date: "2026-12-27", time: "09:00" }, now)).toEqual({
      status: "ok",
      until: new Date(2026, 11, 27, 9, 0).toISOString(),
    });
  });

  it("refuses a time that is not ahead, the present minute included", () => {
    const now = new Date(2026, 11, 26, 10, 0).getTime();
    for (const time of ["09:59", "10:00"]) {
      expect(customSnoozeTime({ date: "2026-12-26", time }, now)).toEqual({
        status: "refused",
        reason: "not-in-future",
      });
    }
  });

  it("refuses words that are no time, and a year the host cannot keep", () => {
    for (const draft of [
      { date: "", time: "09:00" },
      { date: "2026-12-27", time: "" },
      { date: "+012026-12-27", time: "09:00" },
    ]) {
      expect(customSnoozeTime(draft, 0)).toEqual({ status: "refused", reason: "not-a-time" });
    }
  });

  it("refuses an hour the clocks skip instead of moving it", () => {
    process.env.TZ = "Europe/Oslo";
    const now = Date.parse("2027-03-01T00:00:00.000Z");
    expect(customSnoozeTime({ date: "2027-03-28", time: "02:30" }, now)).toEqual({
      status: "refused",
      reason: "not-a-time",
    });
    expect(customSnoozeTime({ date: "2027-03-28", time: "03:30" }, now)).toEqual({
      status: "ok",
      until: "2027-03-28T01:30:00.000Z",
    });
  });
});
