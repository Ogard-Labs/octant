import { describe, expect, it } from "vitest";
import { reapplyChange } from "./reapplyChange";

describe("reapplyChange", () => {
  it("takes the changed part and leaves the rest as it is saved now", () => {
    expect(
      reapplyChange(
        { type: { size: 14, weight: 400 }, mode: "dark" },
        { type: { size: 16, weight: 400 }, mode: "dark" },
        { type: { size: 14, weight: 500 }, mode: "light", other: true },
      ),
    ).toEqual({ type: { size: 16, weight: 500 }, mode: "light" });
  });

  it("does not bring back a name another window took out of a list", () => {
    const list = (names: ReadonlyArray<string>) => ({ names: { codex: names } });
    expect(
      reapplyChange(list(["A", "B"]), list(["A", "B", "C"]), list(["A", "D"])).names.codex,
    ).toEqual(["A", "C", "D"]);
  });

  it("does not mix the fields of two different kinds", () => {
    expect(
      reapplyChange(
        { ground: { kind: "photo", id: "one", opacity: 40 } },
        { ground: { kind: "photo", id: "one", opacity: 60 } },
        { ground: { kind: "none" } },
      ),
    ).toEqual({ ground: { kind: "photo", id: "one", opacity: 60 } });
  });

  it("removes a part the person removed and keeps one the other window added", () => {
    const before: { rules: Record<string, number> } = { rules: { a: 1, b: 2 } };
    expect(reapplyChange(before, { rules: { b: 2 } }, { rules: { a: 1, b: 3, c: 4 } })).toEqual({
      rules: { b: 3, c: 4 },
    });
  });
});
