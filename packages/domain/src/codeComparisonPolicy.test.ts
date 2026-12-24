import {
  decodeProviderInstance,
  decodeProviderModel,
  decodeProviderModelOptionValues,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import type { PickerGroup } from "./modelPickerPolicy";
import { codeComparisonChoices, previewCodeComparison } from "./codeComparisonPolicy";

function group(suffix: string): PickerGroup {
  const instance = decodeProviderInstance({
    id: `80000000-0000-4000-8000-0000000000${suffix}`,
    displayName: "Provider",
    driverKind: "codex",
    configuration: { kind: "codex-cli", binaryPath: "codex" },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: "2026-12-22T00:00:00.000Z",
    updatedAt: "2026-12-22T00:00:00.000Z",
  });
  return {
    instance,
    runtime: "provider",
    readiness: "ready",
    driverLabel: "Codex",
    endpointHost: undefined,
    executionHost: "This computer",
    sections: [
      {
        id: "tool-capable",
        label: "Models",
        models: ["one", "two", "three"].map((id) => ({
          model: decodeProviderModel({
            id,
            displayName: id,
            inputModalities: ["text"],
            reasoning: "unsupported",
            source: "discovered",
            verification: "verified",
            options: [],
          }),
          badges: [],
          toolCapable: true,
        })),
      },
    ],
  };
}

const first = group("a1");
const second = group("a2");
const choices = codeComparisonChoices([first, second], undefined, new Set());
const pair = choices.slice(0, 2);

describe("Code comparison setup", () => {
  it.each([0, 1, 5])("refuses %i choices without dropping any", (count) => {
    expect(previewCodeComparison(choices.slice(0, count), choices, "")).toEqual({
      kind: "refused",
      reason: "count",
    });
  });

  it.each([2, 3, 4])(
    "accepts %i distinct pairs, including one model on different accounts",
    (count) => {
      expect(previewCodeComparison(choices.slice(0, count), choices, "  ")).toEqual({
        kind: "valid",
        count,
        hasCheck: false,
      });
    },
  );

  it("does not count a different effort on the same provider and model twice", () => {
    const choice = choices[0];
    if (!choice) throw new Error("Expected a model");
    const attempts = ["low", "high"].map((effort) => ({
      ...choice,
      modelOptionValues: decodeProviderModelOptionValues({ effort }),
    }));
    expect(previewCodeComparison(attempts, choices, "")).toEqual({
      kind: "refused",
      reason: "duplicate",
      index: 1,
    });
  });

  it("keeps an unavailable or reconfigured choice invalid even when another account offers the same model", () => {
    expect(previewCodeComparison(pair, choices.slice(3), "")).toEqual({
      kind: "refused",
      reason: "unavailable",
      index: 0,
    });
    const changed = {
      ...first,
      instance: decodeProviderInstance({ ...first.instance, version: 2 }),
    };
    const current = codeComparisonChoices([changed, second], undefined, new Set());
    expect(previewCodeComparison(pair, current, "")).toEqual({
      kind: "refused",
      reason: "stale",
      index: 0,
    });
  });

  it("uses only visible, enabled, ready Code choices within the Project policy and known account limits", () => {
    const section = first.sections[0];
    if (!section) throw new Error("Expected a model section");
    const [one, two, three] = section.models;
    if (!one || !two || !three) throw new Error("Expected three models");
    const restricted = {
      ...first,
      sections: [
        {
          ...section,
          models: [
            { ...one, toolCapable: false },
            { ...two, unavailableReason: "Unavailable" },
          ],
        },
      ],
      hiddenCurrent: three,
    };
    for (const candidate of [
      restricted,
      { ...first, readiness: "degraded" as const },
      { ...first, readiness: "checking" as const },
      { ...first, unavailableNote: "Unavailable" },
      { ...first, instance: decodeProviderInstance({ ...first.instance, enabled: false }) },
    ]) {
      expect(codeComparisonChoices([candidate], undefined, new Set())).toEqual([]);
    }
    expect(
      codeComparisonChoices(
        [first, second],
        {
          mode: "whitelist",
          providerInstanceIds: [second.instance.id],
        },
        new Set([second.instance.id]),
      ),
    ).toEqual([]);
  });

  it("checks the exact text before treating whitespace as an omitted check", () => {
    expect(previewCodeComparison(pair, choices, "x".repeat(500))).toEqual({
      kind: "valid",
      count: 2,
      hasCheck: true,
    });
    expect(previewCodeComparison(pair, choices, "🔎".repeat(500)).kind).toBe("valid");
    expect(previewCodeComparison(pair, choices, "🔎".repeat(501)).kind).toBe("refused");
    expect(previewCodeComparison(pair, choices, "x".repeat(500) + " ")).toEqual({
      kind: "refused",
      reason: "too-long",
    });
    for (const separator of ["\n", "\r", "\r\n", "\v", "\f", "\u0085", "\u2028", "\u2029"]) {
      expect(previewCodeComparison(pair, choices, "test" + separator)).toEqual({
        kind: "refused",
        reason: "multiline",
      });
    }
  });
});
