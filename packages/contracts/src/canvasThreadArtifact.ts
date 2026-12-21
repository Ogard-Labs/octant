import { Schema } from "effect";
import { CanvasId } from "./canvasIdentity";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";

/**
 * Octant's own composer commands for artifacts: `/doc`, `/sheet`, `/deck` and
 * `/design`, each naming the kind of artifact it opens or asks for.
 */
export const ComposerArtifactCommandName = Schema.Literals(["doc", "sheet", "deck", "design"]);
export type ComposerArtifactCommandName = typeof ComposerArtifactCommandName.Type;

/**
 * The newest artifact of a command's kind among the Canvases a thread shows,
 * as the host reads them under the thread's own authority, or none: a thread
 * the reader may not open shows none, so `none` says nothing about it.
 */
export const CanvasThreadArtifact = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("found"),
    canvasId: CanvasId,
    title: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
  }),
  Schema.Struct({ kind: Schema.Literal("none") }),
]);
export type CanvasThreadArtifact = typeof CanvasThreadArtifact.Type;

export const decodeCanvasThreadArtifact = Schema.decodeUnknownSync(
  CanvasThreadArtifact,
  STRICT_DECODE_OPTIONS,
);
