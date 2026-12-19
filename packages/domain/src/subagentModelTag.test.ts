import { describe, expect, it } from "vitest";
import {
  extractReasoningFromModelOptions,
  findSubagentModelTags,
  formatOrchestrationModelOptions,
  formatSubagentModelTag,
  resolveOrchestrationModelOptionValues,
  subagentReasoningValues,
} from "./subagentModelTag";

const instance = "6f1e0c52-2b7d-4c1a-9f3e-0a1b2c3d4e5f";

describe("subagent model tags", () => {
  it("reads back the tag it writes, with and without reasoning", () => {
    for (const tag of [
      { providerInstanceId: instance, modelId: "gpt-5" },
      { providerInstanceId: instance, modelId: "gpt-5", reasoning: "high" },
    ]) {
      const text = `Review this ${formatSubagentModelTag(tag)} please`;
      const [match] = findSubagentModelTags(text);
      expect(match?.tag).toEqual(tag);
      expect(text.slice(match?.start, match?.end)).toBe(formatSubagentModelTag(tag));
    }
  });

  it("keeps a router's vendor-qualified model id whole", () => {
    const [match] = findSubagentModelTags(`@model(${instance}/anthropic/claude-x:beta)`);
    expect(match?.tag).toEqual({
      providerInstanceId: instance,
      modelId: "anthropic/claude-x:beta",
    });
  });

  it("finds several tags and ignores malformed ones", () => {
    const text = [
      `@model(${instance}/a)`,
      "@model(no-slash)",
      `@model(${instance}/b, reasoning=)`,
      `email@model(${instance}/c)`,
      `@model(${instance}/d,reasoning=low)`,
    ].join(" ");
    expect(findSubagentModelTags(text).map((match) => match.tag.modelId)).toEqual(["a", "d"]);
  });

  it("offers only the reasoning values a model advertises", () => {
    expect(
      subagentReasoningValues({
        options: [
          { id: "effort", displayName: "Effort", kind: "selection", values: ["low", "high"] },
          { id: "service-tier", displayName: "Tier", kind: "selection", values: ["flex"] },
          { id: "fast", displayName: "Fast", kind: "boolean" },
        ],
      }),
    ).toEqual(["low", "high"]);
    expect(
      subagentReasoningValues({
        options: [
          {
            id: "thought_level",
            displayName: "Thought level",
            kind: "selection",
            values: ["medium", "high"],
          },
          { id: "thinking", displayName: "Thinking", kind: "selection", values: ["high", "max"] },
        ],
      }),
    ).toEqual(["medium", "high", "max"]);
  });

  it("formats declared model options and resolves selection, boolean, and clearing overrides", () => {
    const declared = [
      {
        id: "thought_level",
        displayName: "Thought level",
        kind: "selection" as const,
        values: ["low", "medium", "high"] as const,
      },
      {
        id: "fast",
        displayName: "Fast mode",
        kind: "boolean" as const,
      },
    ];
    expect(formatOrchestrationModelOptions(declared)).toEqual([
      {
        id: "thought_level",
        label: "Thought level",
        kind: "selection",
        values: ["low", "medium", "high"],
      },
      {
        id: "fast",
        label: "Fast mode",
        kind: "boolean",
        values: [false, true],
      },
    ]);

    const resolved = resolveOrchestrationModelOptionValues({
      declaredOptions: declared,
      modelId: "claude-opus-5-5",
      options: { thought_level: "high", fast: true },
    });
    expect(resolved).toEqual({
      ok: true,
      modelOptionValues: { thought_level: "high", fast: "true" },
      reasoning: "high",
    });
    expect(extractReasoningFromModelOptions({ thought_level: "high" })).toBe("high");

    const cleared = resolveOrchestrationModelOptionValues({
      declaredOptions: declared,
      modelId: "claude-opus-5-5",
      baseOptions: { thought_level: "low", fast: "true" },
      options: {},
    });
    expect(cleared).toEqual({
      ok: true,
      modelOptionValues: {},
    });

    const invalid = resolveOrchestrationModelOptionValues({
      declaredOptions: declared,
      modelId: "claude-opus-5-5",
      options: { thought_level: "extreme" },
    });
    expect(invalid).toMatchObject({
      ok: false,
      reason: "option-unsupported",
    });
  });
});
