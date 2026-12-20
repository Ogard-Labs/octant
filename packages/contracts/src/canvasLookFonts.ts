import { Schema } from "effect";
import {
  CANVAS_MAX_DESIGN_RESOLVED_FONT_FACES,
  CanvasDesignFontFaceResolution,
  CanvasId,
  CanvasVersionId,
} from "./canvas";

// Its own module, so the window's start-up bundle, which reads Canvas
// contracts, does not carry an answer only a Canvas view asks for.

/**
 * The faces a Canvas's look declares, as the host resolved them for this
 * reader, now, so its typed blocks draw in them. Never stored: a reader asks
 * again for each version it draws. A design in the brand theme carries the
 * same faces as its own and resolves them with its images.
 */
export const CanvasLookFontsOutcome = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ready"),
    canvasId: CanvasId,
    versionId: CanvasVersionId,
    resolvedFonts: Schema.Array(CanvasDesignFontFaceResolution).check(
      Schema.isMaxLength(CANVAS_MAX_DESIGN_RESOLVED_FONT_FACES),
    ),
  }),
  Schema.Struct({ kind: Schema.Literal("unauthorized"), canvasId: CanvasId }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    canvasId: CanvasId,
    reason: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type CanvasLookFontsOutcome = typeof CanvasLookFontsOutcome.Type;
export const decodeCanvasLookFontsOutcome = Schema.decodeUnknownSync(CanvasLookFontsOutcome);
