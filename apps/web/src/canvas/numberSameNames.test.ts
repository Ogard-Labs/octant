import { describe, expect, it } from "vitest";
import { numberSameNames } from "./numberSameNames";

describe("numberSameNames", () => {
  it("counts the names that repeat, in their order, and leaves the others alone", () => {
    expect(numberSameNames(["Table", "Notes", "Table", "Table", "Notes"])).toEqual([
      "Table",
      "Notes",
      "Table (2)",
      "Table (3)",
      "Notes (2)",
    ]);
  });

  it("never gives a repeat a name that another one already has", () => {
    expect(numberSameNames(["Table", "Table", "Table (2)"])).toEqual([
      "Table",
      "Table (3)",
      "Table (2)",
    ]);
  });
});
