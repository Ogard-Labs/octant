import { Schema } from "effect";
import { CANVAS_FILE_REFERENCE_MAX_PATH } from "./canvasInlineReference";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

/** The most files one search of a Canvas's Project offers. */
export const CANVAS_PROJECT_FILE_MATCHES = 12;
/** The longest words a search of a Canvas's Project takes. */
export const CANVAS_PROJECT_FILE_QUERY_MAX = 128;

/**
 * The files of a Canvas's own Project whose path holds the words asked for,
 * each by its path relative to the Project's folder, as `@` in the editor
 * offers them. The host refuses, with the reason, before it reads anything
 * when the Canvas is in no Project with a folder, when the reader may not
 * reach the Canvas or open the Project's files, or when the folder cannot be
 * read. `truncated` says the walk stopped at its bound.
 */
export const CanvasProjectFileList = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("listed"),
    paths: Schema.Array(
      Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(CANVAS_FILE_REFERENCE_MAX_PATH)),
    ).check(Schema.isMaxLength(CANVAS_PROJECT_FILE_MATCHES)),
    truncated: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    reason: Schema.Literals(["no-project", "unauthorized", "unavailable"]),
    message: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  }),
]);
export type CanvasProjectFileList = typeof CanvasProjectFileList.Type;

export const decodeCanvasProjectFileList = Schema.decodeUnknownSync(
  CanvasProjectFileList,
  STRICT_DECODE_OPTIONS,
);
