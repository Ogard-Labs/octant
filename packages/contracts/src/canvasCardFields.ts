import { Schema } from "effect";
import { CanvasSourceId } from "./canvasIdentity";
import { UtcTimestamp } from "./events";
import { HostId } from "./host";
import { ProjectId } from "./projects";

/**
 * The Canvas fields a thread's Canvas card carries as well as the definition:
 * the source manifest a Canvas was made from and the presentation its author
 * asked for.
 *
 * These live apart from `canvas.ts` so the card contract, which the window
 * decodes at start-up, can carry them without loading the block catalog and
 * definition schemas: the bundler keeps a module whole. `canvas.ts`
 * re-exports everything here, so existing importers are unaffected.
 */

export const CANVAS_MAX_SOURCE_ENTRIES = 128;

const boundedNonEmptyText = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));

const CanvasDisplayName = boundedNonEmptyText(256).check(
  Schema.makeFilter((value) => !/[\\/]/.test(value), {
    message: "Artifact display names must not contain path separators.",
  }),
);
const CanvasOpaqueRef = Schema.Trimmed.pipe(
  Schema.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(256),
    Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
    Schema.makeFilter((value) => !value.toLowerCase().startsWith("file:"), {
      message: "Artifact source references must be opaque tokens, not file URLs.",
    }),
  ),
  Schema.brand("CanvasOpaqueRef"),
);
export type CanvasOpaqueRef = typeof CanvasOpaqueRef.Type;

// ── Source manifest ─────────────────────────────────────────────────────────

export const CanvasSourceKind = Schema.Literals([
  "attachment",
  "file",
  "artifact",
  "preview",
  "browser",
  "evidence",
  "image",
  "thread",
]);
export type CanvasSourceKind = typeof CanvasSourceKind.Type;

export const CanvasSourceVersion = Schema.Struct({
  contentSha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  observedAt: UtcTimestamp,
});
export type CanvasSourceVersion = typeof CanvasSourceVersion.Type;

export const CanvasSourceManifestEntry = Schema.Struct({
  sourceId: CanvasSourceId,
  kind: CanvasSourceKind,
  hostId: HostId,
  projectId: ProjectId,
  opaqueRef: CanvasOpaqueRef,
  displayName: CanvasDisplayName,
  sourceVersion: Schema.optional(CanvasSourceVersion),
});
export type CanvasSourceManifestEntry = typeof CanvasSourceManifestEntry.Type;

export const CanvasSourceManifest = Schema.Array(CanvasSourceManifestEntry).check(
  Schema.isMaxLength(CANVAS_MAX_SOURCE_ENTRIES),
);
export type CanvasSourceManifest = typeof CanvasSourceManifest.Type;

// Where the author asked the originating thread to show a Canvas. `inline`
// asks for the document in the conversation; `sidebar` shows a card that opens
// it beside the thread. On a definition this is the request as asked, not
// where the thread shows it: a Canvas asked for inline that holds a block the
// thread does not draw is a sidebar Canvas, so a reader places it by the
// effective value (the thread reference card's `presentation`), never by this
// field alone. Either way the Canvas is one journaled object: the hint never
// copies it.
export const CanvasPresentation = Schema.Literals(["inline", "sidebar"]);
export type CanvasPresentation = typeof CanvasPresentation.Type;
