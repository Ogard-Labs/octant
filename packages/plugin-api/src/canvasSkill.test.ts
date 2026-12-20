import { CANVAS_SCHEMA_VERSION } from "@octant/contracts/canvas-identity";
import { describe, expect, it } from "vitest";
import { CANVAS_SCHEMA_VERSION } from "@octant/contracts/canvas-identity";
import {
  decodeCanvasSkillContribution,
  decodeCanvasSkillLook,
  decodeCanvasSkillTemplate,
} from "./canvasSkill";

const digest = `sha256:${"0".repeat(64)}`;
const look = {
  id: "harbour",
  name: "Harbour",
  brand: { "color-scheme": "dark", "color-background": "#0b1220" },
};
const template = {
  id: "brief",
  title: "Launch brief",
  schemaVersion: 36,
  blocks: [{ blockId: "title", schemaVersion: 1, kind: "heading", level: 1, text: "Launch" }],
  look: { name: "Harbour", brand: look.brand },
};
const misspelt = { ...look, id: "typo", brand: { ...look.brand, "colour-primary": "#000000" } };

describe("the Canvas skill authoring surface", () => {
  it("checks each look and template as the host reads it, so a misspelt token fails for the author", () => {
    expect(decodeCanvasSkillLook(look).name).toBe("Harbour");
    expect(decodeCanvasSkillTemplate(template).title).toBe("Launch brief");
    expect(() => decodeCanvasSkillLook(misspelt)).toThrow();
    expect(() =>
      decodeCanvasSkillTemplate({ ...template, look: { name: "Typo", brand: misspelt.brand } }),
    ).toThrow();
    expect(() =>
      decodeCanvasSkillTemplate({ ...template, schemaVersion: CANVAS_SCHEMA_VERSION + 1 }),
    ).toThrow();
    expect(() =>
      decodeCanvasSkillTemplate({
        ...template,
        blocks: [{ blockId: "x", schemaVersion: 1, kind: "hologram" }],
      }),
    ).toThrow();
    // The whole contribution still reads: the host leaves out only the entry.
    const contribution = decodeCanvasSkillContribution({
      schemaVersion: 1,
      kind: "canvas-skill-contribution",
      qualifiedId: `bundled:octant.bundled:report:${digest}`,
      digest,
      sourceKind: "bundled",
      supportedSources: ["artifact"],
      layouts: [],
      presentationRules: [],
      looks: [misspelt, look],
    });
    expect(contribution.looks).toHaveLength(2);
  });
});
