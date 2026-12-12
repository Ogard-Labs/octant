import { describe, expect, it } from "vitest";
import type { PickerGroup, PickerModel } from "@octant/domain";
import { matchLinkedModel } from "./linkedModelSelection";

function picker(modelId: string, unavailableReason?: string): PickerModel {
  return {
    model: { id: modelId },
    ...(unavailableReason === undefined ? {} : { unavailableReason }),
  } as unknown as PickerModel;
}

function group(id: string, driverKind: string, models: ReadonlyArray<PickerModel>): PickerGroup {
  return { instance: { id, driverKind }, sections: [{ models }] } as unknown as PickerGroup;
}

const groups = [
  group("work-claude", "claude", [picker("opus"), picker("sonnet")]),
  group("home-codex", "codex", [picker("gpt-old", "Retired"), picker("gpt-5"), picker("gpt-mini")]),
];

describe("matchLinkedModel", () => {
  it("finds the link's provider and model, and the provider's first model when the model is not offered", () => {
    expect(matchLinkedModel(groups, "codex", "gpt-mini")).toEqual({
      status: "exact",
      selection: { providerInstanceId: "home-codex", modelId: "gpt-mini" },
    });
    expect(matchLinkedModel(groups, "codex", "gpt-old")).toEqual({
      status: "provider-first-model",
      selection: { providerInstanceId: "home-codex", modelId: "gpt-5" },
    });
    expect(matchLinkedModel(groups, "codex", undefined)).toEqual({
      status: "provider-first-model",
      selection: { providerInstanceId: "home-codex", modelId: "gpt-5" },
    });
    expect(matchLinkedModel(groups, undefined, "sonnet")).toEqual({
      status: "exact",
      selection: { providerInstanceId: "work-claude", modelId: "sonnet" },
    });
  });

  it("says when the provider or the model alone is not here", () => {
    expect(matchLinkedModel(groups, "gemini", "pro")).toEqual({ status: "no-provider" });
    expect(matchLinkedModel(groups, undefined, "pro")).toEqual({ status: "no-model" });
    expect(matchLinkedModel(groups, undefined, undefined)).toBeUndefined();
  });
});
