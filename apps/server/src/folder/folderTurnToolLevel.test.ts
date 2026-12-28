import { describe, expect, it } from "vitest";
import { folderTurnToolLevel } from "./folderTurnToolLevel";

describe("a folder turn's own tools at its level", () => {
  it("refuses every write family in Plan and keeps the reads", () => {
    const plan = folderTurnToolLevel("plan");
    // Browser and Computer are composed at Plan, which admits only reads of
    // the page already open and refuses every Computer action; sibling
    // messages, routines and helpers read the Plan posture at each call.
    expect(plan).toMatchObject({ composed: "plan", posture: "plan", imageSave: "refuse" });
    expect(plan.imageRefusal).toMatch(/Plan access cannot generate images/);
    expect(plan.memoryRefusal).toMatch(/Plan access cannot change Project memory/);
  });

  it("leaves every other level to the families' own asks, as before Plan existed", () => {
    for (const access of ["ask-first", "auto"] as const) {
      expect(folderTurnToolLevel(access)).toEqual({
        posture: "approval-gated",
        composed: "approval-gated",
        imageSave: "ask",
      });
    }
    expect(folderTurnToolLevel("auto-accept-edits")).toMatchObject({ imageSave: "allow" });
    expect(folderTurnToolLevel("full-access")).toEqual({
      posture: "full-access",
      composed: "approval-gated",
      imageSave: "allow",
    });
    // No turn running asks for every effect.
    expect(folderTurnToolLevel(undefined)).toMatchObject({ imageSave: "ask" });
  });
});
