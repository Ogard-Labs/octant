import { describe, expect, it } from "vitest";
import { dateTimeFromInput, dateTimeInputValue, withPickedPart } from "./dateTimeParts";

const value = new Date(2026, 11, 31, 9, 30);

describe("a picked date or time", () => {
  it("changes the day and keeps the time", () => {
    expect(withPickedPart(value, new Date(2027, 1, 3, 23, 59), "date")).toEqual(
      new Date(2027, 1, 3, 9, 30),
    );
  });

  it("changes the time and keeps the day", () => {
    expect(withPickedPart(value, new Date(2000, 0, 1, 18, 5), "time")).toEqual(
      new Date(2026, 11, 31, 18, 5),
    );
  });

  it("does not roll over when the shown day is past the end of the picked month", () => {
    expect(withPickedPart(value, new Date(2027, 1, 28), "date")).toEqual(
      new Date(2027, 1, 28, 9, 30),
    );
  });

  it("reads back what a browser input writes, and nothing half typed", () => {
    expect(dateTimeInputValue(value, "date")).toBe("2026-12-31");
    expect(dateTimeInputValue(value, "time")).toBe("09:30");
    expect(dateTimeFromInput(value, "2027-02-03", "date")).toEqual(new Date(2027, 1, 3, 9, 30));
    expect(dateTimeFromInput(value, "18:05", "time")).toEqual(new Date(2026, 11, 31, 18, 5));
    expect(dateTimeFromInput(value, "2027-02", "date")).toBeUndefined();
    expect(dateTimeFromInput(value, "", "time")).toBeUndefined();
  });
});
