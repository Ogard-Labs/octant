import { describe, expect, it } from "vitest";
import { CANVAS_SCHEMA_VERSION } from "./canvasIdentity";
import {
  CANVAS_SKILL_MAX_LOOKS,
  CANVAS_SKILL_MAX_TEMPLATES,
  CANVAS_SKILL_MAX_LAYOUTS,
  CANVAS_SKILL_MAX_PRESENTATION_RULES,
  CANVAS_SKILL_MAX_SLOTS,
  CANVAS_DOCUMENT_RECIPE_SUMMARY_MAX_CHARS,
  decodeCanvasDocumentRecipeCatalog,
  decodeCanvasSkillContribution,
  decodeCanvasSkillContributionResolution,
  decodeCanvasSkillLook,
  decodeCanvasSkillTemplate,
} from "./canvasSkill";

const digest = "sha256:0000000000000000000000000000000000000000000000000000000000000000";
const qualifiedId = `bundled:octant.bundled:report:${digest}`;

const contribution = {
  schemaVersion: 1,
  kind: "canvas-skill-contribution",
  qualifiedId,
  version: "1.2.0",
  digest,
  sourceKind: "bundled",
  supportedSources: ["artifact", "thread"],
  layouts: [
    {
      layoutId: "audit-summary",
      title: "Audit summary",
      slots: [
        { blockKind: "heading", label: "Title" },
        { blockKind: "artifact-reference", sourceKind: "artifact" },
        { blockKind: "summary" },
      ],
    },
  ],
  presentationRules: [
    {
      ruleId: "emphasize-status",
      kind: "emphasis",
      target: "status",
      directive: "highlight-danger",
    },
    {
      ruleId: "order-metrics",
      kind: "ordering",
      target: "metric",
      directive: "descending-by-value",
    },
  ],
} as const;

describe("CanvasSkillContribution contract", () => {
  it("round-trips a valid trusted skill contribution", () => {
    const decoded = decodeCanvasSkillContribution(contribution);
    expect(decoded.qualifiedId).toBe(qualifiedId);
    expect(decoded.supportedSources).toEqual(["artifact", "thread"]);
    expect(decoded.layouts).toHaveLength(1);
    expect(decoded.presentationRules).toHaveLength(2);
  });

  it("accepts a contribution without an explicit package version", () => {
    const { version: _version, ...withoutVersion } = contribution;
    const decoded = decodeCanvasSkillContribution(withoutVersion);
    expect(decoded.version).toBeUndefined();
  });

  it("rejects an unknown schema version so a future contribution fails closed", () => {
    expect(() => decodeCanvasSkillContribution({ ...contribution, schemaVersion: 2 })).toThrow();
  });

  it("rejects excess properties that could smuggle authority into a contribution", () => {
    expect(() =>
      decodeCanvasSkillContribution({
        ...contribution,
        // A skill contribution must never carry authority, capabilities, or
        // concrete source references. Excess fields fail closed.
        grantedAuthority: { filesystem: true },
      }),
    ).toThrow();
  });

  it("rejects a presentation rule with an excess field", () => {
    expect(() =>
      decodeCanvasSkillContribution({
        ...contribution,
        presentationRules: [
          {
            ruleId: "rogue",
            kind: "emphasis",
            target: "status",
            directive: "x",
            execute: "rm -rf /",
          },
        ],
      }),
    ).toThrow();
  });

  it("rejects a contribution whose sourceKind disagrees with the qualified identity", () => {
    expect(() =>
      // qualifiedId encodes `bundled`, but the standalone field claims another
      // source kind, which would spoof audit provenance.
      decodeCanvasSkillContribution({ ...contribution, sourceKind: "catalog" }),
    ).toThrow();
  });

  it("rejects a contribution whose digest disagrees with the qualified identity", () => {
    expect(() =>
      decodeCanvasSkillContribution({
        ...contribution,
        digest: "sha256:1111111111111111111111111111111111111111111111111111111111111111",
      }),
    ).toThrow();
  });

  it("rejects a contribution with no supported sources", () => {
    expect(() =>
      decodeCanvasSkillContribution({ ...contribution, supportedSources: [] }),
    ).toThrow();
  });

  it("rejects duplicate supported source kinds", () => {
    expect(() =>
      decodeCanvasSkillContribution({
        ...contribution,
        supportedSources: ["artifact", "artifact"],
      }),
    ).toThrow();
  });

  it("rejects a layout slot referencing an unknown block kind", () => {
    expect(() =>
      decodeCanvasSkillContribution({
        ...contribution,
        layouts: [{ layoutId: "bad", title: "Bad", slots: [{ blockKind: "iframe" }] }],
      }),
    ).toThrow();
  });

  it("keeps layout and rule counts within bounded budgets", () => {
    expect(CANVAS_SKILL_MAX_LAYOUTS).toBeGreaterThan(0);
    expect(CANVAS_SKILL_MAX_PRESENTATION_RULES).toBeGreaterThan(0);
    expect(CANVAS_SKILL_MAX_SLOTS).toBeGreaterThan(0);
  });

  it("decodes an admitted resolution", () => {
    const resolution = decodeCanvasSkillContributionResolution({
      kind: "admitted",
      contribution,
    });
    expect(resolution.kind).toBe("admitted");
  });

  it("decodes a denied resolution with a typed code", () => {
    const resolution = decodeCanvasSkillContributionResolution({
      kind: "denied",
      denialCode: "untrusted",
      message: "Skill is not trusted.",
    });
    expect(resolution).toMatchObject({ kind: "denied", denialCode: "untrusted" });
  });

  it("round-trips a document recipe and rejects a skeleton that names an unknown block", () => {
    const decoded = decodeCanvasSkillContribution({
      ...contribution,
      recipes: [
        {
          id: "field-notes",
          title: "Field notes",
          whenToUse: "When a trusted skill offers a note.",
          skeleton: [{ kind: "rich-text", role: "The note." }],
        },
      ],
    });
    expect(decoded.recipes?.[0]?.id).toBe("field-notes");
    expect(decoded.recipes?.[0]?.skeleton[0]?.kind).toBe("rich-text");
    expect(() =>
      decodeCanvasSkillContribution({
        ...contribution,
        recipes: [
          {
            id: "wireframe",
            title: "Wireframe",
            whenToUse: "Should not decode.",
            skeleton: [{ kind: "sankey", role: "A screen." }],
          },
        ],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasSkillContribution({
        ...contribution,
        recipes: [
          {
            id: "field-notes",
            title: "Field notes",
            whenToUse: "When a trusted skill offers a note.",
            skeleton: [{ kind: "rich-text", role: "The note.", sourceId: "secret" }],
          },
        ],
      }),
    ).toThrow();
  });

  it("carries a one-line summary a person reads when choosing a recipe, within its bound", () => {
    const recipe = {
      id: "field-notes",
      title: "Field notes",
      summary: "Notes from a visit, with what to follow up.",
      whenToUse: "When a trusted skill offers a note.",
      skeleton: [{ kind: "rich-text", role: "The note." }],
    };
    const catalog = decodeCanvasDocumentRecipeCatalog({ recipes: [recipe] });
    expect(catalog.recipes[0]?.summary).toBe("Notes from a visit, with what to follow up.");
    expect(() =>
      decodeCanvasDocumentRecipeCatalog({
        recipes: [{ ...recipe, summary: "x".repeat(CANVAS_DOCUMENT_RECIPE_SUMMARY_MAX_CHARS + 1) }],
      }),
    ).toThrow();
    expect(() => decodeCanvasDocumentRecipeCatalog({ recipes: [], hostPath: "/" })).toThrow();
  });

  it("lets a design slot name the size it is drawn at, and no other slot", () => {
    const recipe = {
      id: "essay",
      title: "Essay",
      whenToUse: "When a trusted skill offers an essay.",
      skeleton: [{ kind: "design", size: "document", role: "The essay as one document." }],
    };
    const catalog = decodeCanvasDocumentRecipeCatalog({ recipes: [recipe] });
    expect(catalog.recipes[0]?.skeleton[0]).toMatchObject({ kind: "design", size: "document" });
    expect(() =>
      decodeCanvasDocumentRecipeCatalog({
        recipes: [
          { ...recipe, skeleton: [{ kind: "rich-text", size: "document", role: "Text." }] },
        ],
      }),
    ).toThrow();
    expect(() =>
      decodeCanvasDocumentRecipeCatalog({
        recipes: [{ ...recipe, skeleton: [{ kind: "design", size: "poster", role: "A poster." }] }],
      }),
    ).toThrow();
  });

  it("carries looks and templates as data, each read on its own, so one bad entry withholds nothing else", () => {
    const look = {
      id: "harbour",
      name: "Harbour",
      brand: { "color-scheme": "dark", "color-background": "#0b1220" },
    };
    const template = {
      id: "brief",
      title: "Launch brief",
      summary: "A one-page brief.",
      schemaVersion: 36,
      blocks: [{ blockId: "title", schemaVersion: 1, kind: "heading", level: 1, text: "Launch" }],
      look: { name: "Harbour", brand: look.brand },
    };
    expect(decodeCanvasSkillLook(look).name).toBe("Harbour");
    expect(decodeCanvasSkillTemplate(template).blocks).toHaveLength(1);
    // Repeated, too many, or unreadable entries leave the contribution whole;
    // the host reads each entry on its own and leaves out only the bad one.
    const whole = decodeCanvasSkillContribution(contribution);
    for (const extra of [
      { looks: [look, look] },
      { templates: [template, template] },
      {
        looks: Array.from({ length: CANVAS_SKILL_MAX_LOOKS + 1 }, (_, i) => ({
          ...look,
          id: `l${String(i)}`,
        })),
      },
      {
        templates: Array.from({ length: CANVAS_SKILL_MAX_TEMPLATES + 1 }, (_, i) => ({
          ...template,
          id: `t${String(i)}`,
        })),
      },
      { looks: [{ ...look, brand: { ...look.brand, "colour-primary": "#000000" } }, look] },
      { templates: [{ ...template, schemaVersion: CANVAS_SCHEMA_VERSION + 1 }, template] },
    ]) {
      const decoded = decodeCanvasSkillContribution({ ...contribution, ...extra });
      expect(decoded.layouts).toEqual(whole.layouts);
      expect(decoded.presentationRules).toEqual(whole.presentationRules);
      expect([...(decoded.looks ?? []), ...(decoded.templates ?? [])]).toEqual([
        ...(extra.looks ?? []),
        ...(extra.templates ?? []),
      ]);
    }
    // A template names no source, path, or code, and holds at least one block.
    for (const entry of [
      { ...template, blocks: [] },
      { ...template, sourceManifest: [] },
      { ...template, schemaVersion: CANVAS_SCHEMA_VERSION + 1 },
      { ...template, blocks: [{ blockId: "x", schemaVersion: 1, kind: "hologram" }] },
    ]) {
      expect(() => decodeCanvasSkillTemplate(entry)).toThrow();
    }
    for (const entry of [
      { ...look, source: "/Users/someone/look.json" },
      { ...look, id: "Not A Token" },
      { ...look, brand: { ...look.brand, "colour-primary": "#000000" } },
    ]) {
      expect(() => decodeCanvasSkillLook(entry)).toThrow();
    }
  });
});
