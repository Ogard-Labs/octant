import type { PickerGroup } from "@octant/domain";
import { describe, expect, it } from "vitest";
import {
  canvasGeneratorPickerGroups,
  canvasGeneratorPrompt,
  canvasGeneratorSelection,
  canvasGeneratorTitle,
} from "./canvasGenerator";

function group(
  id: string,
  models: ReadonlyArray<{ id: string; toolCapable: boolean; unavailableReason?: string }>,
  appManagedTools?: "supported" | "unsupported" | "unavailable",
): PickerGroup {
  return {
    instance: { id },
    ...(appManagedTools === undefined ? {} : { appManagedTools }),
    unavailableCurrent: { model: { id: "gone" }, toolCapable: true, badges: [] },
    sections: [
      {
        id: "tool-capable",
        label: "Models",
        models: models.map((model) => ({
          model: { id: model.id },
          toolCapable: model.toolCapable,
          badges: [],
          ...(model.unavailableReason === undefined
            ? {}
            : { unavailableReason: model.unavailableReason }),
        })),
      },
    ],
  } as unknown as PickerGroup;
}

describe("the look and template generator", () => {
  it("sends the agent to the guide, asks it to check with preview, and leaves the save to the person", () => {
    const look = canvasGeneratorPrompt("look", "  Calm and warm, dark  ");
    expect(look).toContain("What I want: Calm and warm, dark");
    expect(look).toContain('describe with guide "look"');
    expect(look).toContain("preview");
    expect(look).toContain("choose Save this look");
    const deck = canvasGeneratorPrompt("deck", "");
    expect(deck).toContain("Make a new deck template");
    expect(deck).toContain('describe with guide "template"');
    expect(deck).toContain("Save as template…");
    expect(canvasGeneratorTitle("look")).toBe("New look");
    expect(canvasGeneratorTitle("sheet")).toBe("New sheet template");
  });

  it("offers only models that can call the Canvas tool, from providers that carry it", () => {
    const offered = canvasGeneratorPickerGroups([
      group("a", [
        { id: "talker", toolCapable: false },
        { id: "maker", toolCapable: true },
        { id: "offline", toolCapable: true, unavailableReason: "Signed out" },
      ]),
      group("b", [{ id: "maker", toolCapable: true }], "unsupported"),
      group("c", [{ id: "talker", toolCapable: false }]),
    ]);
    expect(offered.map((entry) => String(entry.instance.id))).toEqual(["a"]);
    expect(offered[0]?.sections[0]?.models.map((picker) => String(picker.model.id))).toEqual([
      "maker",
    ]);
    expect(offered[0]).not.toHaveProperty("unavailableCurrent");
  });

  it("offers the person's Chat model first when it can make the work", () => {
    const groups = canvasGeneratorPickerGroups([
      group("a", [{ id: "first", toolCapable: true }]),
      group("b", [{ id: "chosen", toolCapable: true }]),
    ]);
    const chosen = { providerInstanceId: "b", modelId: "chosen" } as never;
    expect(canvasGeneratorSelection(groups, chosen)).toEqual(chosen);
    const talker = { providerInstanceId: "b", modelId: "talker" } as never;
    expect(canvasGeneratorSelection(groups, talker)).toEqual({
      providerInstanceId: "a",
      modelId: "first",
    });
    expect(canvasGeneratorSelection([], undefined)).toBeUndefined();
  });
});
