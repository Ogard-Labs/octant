import { Schema } from "effect";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { CanvasBlockKind, CanvasDesignSize } from "./canvas";

export const CANVAS_DOCUMENT_RECIPE_SKELETON_MAX = 12;
export const CANVAS_DOCUMENT_RECIPE_WHEN_MAX_CHARS = 280;
export const CANVAS_DOCUMENT_RECIPE_ROLE_MAX_CHARS = 120;
export const CANVAS_DOCUMENT_RECIPE_SUMMARY_MAX_CHARS = 140;

const boundedText = (maximum: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maximum));

export const CanvasDocumentRecipeId = Schema.Trimmed.pipe(
  Schema.check(Schema.isNonEmpty(), Schema.isMaxLength(96), Schema.isPattern(/^[a-z][a-z0-9-]*$/)),
  Schema.brand("CanvasDocumentRecipeId"),
);
export type CanvasDocumentRecipeId = typeof CanvasDocumentRecipeId.Type;

/** A skeleton names existing block kinds and their roles. Only design slots take a size. */
export const CanvasDocumentRecipeSkeletonBlock = Schema.Struct({
  kind: CanvasBlockKind,
  role: boundedText(CANVAS_DOCUMENT_RECIPE_ROLE_MAX_CHARS),
  size: Schema.optional(CanvasDesignSize),
}).check(
  Schema.makeFilter((block) => block.size === undefined || block.kind === "design", {
    message: "Only a design slot names a size.",
  }),
);
export type CanvasDocumentRecipeSkeletonBlock = typeof CanvasDocumentRecipeSkeletonBlock.Type;

export const CanvasDocumentRecipe = Schema.Struct({
  id: CanvasDocumentRecipeId,
  title: boundedText(256),
  /**
   * One line a person reads when choosing where a Canvas starts. `whenToUse`
   * is written for an agent matching a request, so a chooser that showed it
   * would read "When someone asks…" beside every recipe. The chooser uses that
   * text only when there is no summary.
   */
  summary: Schema.optional(boundedText(CANVAS_DOCUMENT_RECIPE_SUMMARY_MAX_CHARS)),
  whenToUse: boundedText(CANVAS_DOCUMENT_RECIPE_WHEN_MAX_CHARS),
  skeleton: Schema.NonEmptyArray(CanvasDocumentRecipeSkeletonBlock).check(
    Schema.isMaxLength(CANVAS_DOCUMENT_RECIPE_SKELETON_MAX),
  ),
});
export type CanvasDocumentRecipe = typeof CanvasDocumentRecipe.Type;

/** The same built-in recipes are available in the chooser and to an agent. */
export const CanvasDocumentRecipeCatalog = Schema.Struct({
  recipes: Schema.Array(CanvasDocumentRecipe),
});
export type CanvasDocumentRecipeCatalog = typeof CanvasDocumentRecipeCatalog.Type;

export const decodeCanvasDocumentRecipe = Schema.decodeUnknownSync(
  CanvasDocumentRecipe,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasDocumentRecipeCatalog = Schema.decodeUnknownSync(
  CanvasDocumentRecipeCatalog,
  STRICT_DECODE_OPTIONS,
);
