import { describe, expect, it } from "vitest";
import {
  CANVAS_DOCUMENT_RECIPE_SUMMARY_MAX_CHARS,
  decodeCanvasDocumentRecipeCatalog,
} from "./canvasDocumentRecipe";

describe("Canvas document recipes", () => {
  it("round-trips a document recipe and rejects a skeleton that names an unknown block", () => {
    const decoded = decodeCanvasDocumentRecipeCatalog({
      recipes: [
        {
          id: "field-notes",
          title: "Field notes",
          whenToUse: "For field notes.",
          skeleton: [{ kind: "rich-text", role: "The note." }],
        },
      ],
    });
    expect(decoded.recipes[0]?.id).toBe("field-notes");
    expect(decoded.recipes[0]?.skeleton[0]?.kind).toBe("rich-text");
    expect(() =>
      decodeCanvasDocumentRecipeCatalog({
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
      decodeCanvasDocumentRecipeCatalog({
        recipes: [
          {
            id: "field-notes",
            title: "Field notes",
            whenToUse: "For field notes.",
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
      whenToUse: "For field notes.",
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
      whenToUse: "For an essay.",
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
});
