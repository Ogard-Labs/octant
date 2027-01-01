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

  it("takes a model with its account, and a program with its arguments", () => {
    const model = (providerInstanceId: string, modelId: string) => ({
      defaultModel: { providerInstanceId, modelId },
    });
    expect(reapplyChange(model("a", "one"), model("a", "two"), model("b", "three"))).toEqual(
      model("a", "two"),
    );
    const editor = (executable: string, ...args: ReadonlyArray<string>) => ({
      editor: { executable, arguments: args },
    });
    expect(
      reapplyChange(editor("vi", "-R"), editor("vi", "-R", "-n"), editor("code", "--wait")),
    ).toEqual(editor("vi", "-R", "-n"));
  });

  it("takes the engine and the endpoint that transcribe as one choice", () => {
    const endpoint = (modelId: string) => ({ providerInstanceId: "a", modelId });
    expect(
      reapplyChange<{ voice: object }>(
        { voice: { transcription: endpoint("one") } },
        { voice: { transcription: endpoint("two") } },
        { voice: { transcriptionEngine: "local", transcription: endpoint("one"), language: "nb" } },
      ),
    ).toEqual({ voice: { transcription: endpoint("two"), language: "nb" } });
  });

  it("keeps primary dictation language and additional languages together across concurrent saves", () => {
    expect(
      reapplyChange<{ voice: object }>(
        { voice: { language: "no" } },
        { voice: {} },
        { voice: { language: "no", languages: ["no", "en"], dictionary: ["Octant"] } },
      ),
    ).toEqual({ voice: { dictionary: ["Octant"] } });
    expect(
      reapplyChange<{ voice: object }>(
        { voice: { language: "no" } },
        { voice: { language: "no", languages: ["no", "en"] } },
        { voice: { dictionary: ["Octant"] } },
      ),
    ).toEqual({ voice: { language: "no", languages: ["no", "en"], dictionary: ["Octant"] } });
  });

  it("merges a list by the id of its entries, and brings back none another window removed", () => {
    const list = (...cards: ReadonlyArray<readonly [string, boolean]>) => ({
      cards: cards.map(([id, visible]) => ({ id, visible })),
    });
    expect(
      reapplyChange(
        list(["a", true], ["b", true], ["c", true]),
        list(["a", false], ["b", true], ["c", false]),
        list(["a", true], ["b", false], ["d", true]),
      ),
    ).toEqual(list(["a", false], ["b", false], ["d", true]));
  });

  it("keeps a permission out that either window took away", () => {
    const grants = (...apps: ReadonlyArray<string>) => ({ grants: apps.map((app) => ({ app })) });
    expect(
      reapplyChange(grants("mail", "notes", "maps"), grants("mail", "maps"), grants("maps", "new")),
    ).toEqual(grants("maps", "new"));
    // Changed any other way, a list without ids is the person's own.
    expect(reapplyChange(grants("mail"), grants("notes"), grants("mail", "maps"))).toEqual(
      grants("notes"),
    );
  });

  it("takes the lines of a row together, so a fact stands on one line only", () => {
    const row = (top: ReadonlyArray<string>, bottom: ReadonlyArray<string>) => ({
      lines: {
        top: top.map((field) => ({ field })),
        middle: [],
        bottom: bottom.map((field) => ({ field })),
      },
    });
    const wanted = row(["title"], ["age", "branch"]);
    expect(reapplyChange(row(["title", "age"], ["branch"]), wanted, row(["title"], []))).toEqual(
      wanted,
    );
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
