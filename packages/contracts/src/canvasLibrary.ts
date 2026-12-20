import { Schema } from "effect";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { UtcTimestamp } from "./events";
import {
  CANVAS_MAX_BLOCKS,
  CANVAS_MAX_DESIGN_FONTS,
  CanvasBlock,
  CanvasBlockId,
  CanvasDesignBrand,
  CanvasDesignFont,
  CanvasDesignSystem,
  CanvasId,
  CanvasLibraryLookId,
  CanvasLibraryTemplateId,
  CanvasPresentation,
  CanvasSchemaVersion,
} from "./canvas";

// The host-wide library of the person's own looks and templates. It stays on
// this computer: nothing here is synced, shared, or sent anywhere, and only
// the person changes it. An agent can make a look or a template in a Canvas,
// but saving one here is the person's act.

export const CANVAS_LIBRARY_MAX_LOOKS = 64;
export const CANVAS_LIBRARY_MAX_TEMPLATES = 64;
/** The most text a look file may hold; a look is a few dozen short tokens. */
export const CANVAS_LOOK_FILE_MAX_CHARS = 64 * 1024;

const boundedNonEmptyText = (maxLength: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));

/** A look the person saved: a design system whose brand names its scheme. */
export const CanvasLibraryLook = Schema.Struct({
  lookId: CanvasLibraryLookId,
  savedAt: UtcTimestamp,
  designSystem: CanvasDesignSystem,
});
export type CanvasLibraryLook = typeof CanvasLibraryLook.Type;

/**
 * What a template left out because it resolves only under its own Project or
 * thread: a Project file, a browser capture, a generated or kept picture, a
 * generated video, a Project source a block cites, or a Project face the
 * look names. The person
 * is told each one when they save.
 */
export const CanvasTemplateOmission = Schema.Struct({
  /** The block it came from; absent for a face of the Canvas's look. */
  blockId: Schema.optional(CanvasBlockId),
  what: Schema.Literals([
    "project-file",
    "browser-capture",
    "generated-image",
    "generated-video",
    "kept-image",
    "project-source",
    "project-face",
    "thread-link",
  ]),
  /** The block's own title, the picture's description, or the face's family. */
  label: boundedNonEmptyText(256),
});
export type CanvasTemplateOmission = typeof CanvasTemplateOmission.Type;

/**
 * A Canvas saved as a starting point: its blocks, slide designs, and look,
 * never its comments, versions, or thread. A Canvas created from it carries
 * the outside-content mark when the Canvas it was saved from did.
 */
export const CanvasLibraryTemplate = Schema.Struct({
  templateId: CanvasLibraryTemplateId,
  title: boundedNonEmptyText(256),
  savedAt: UtcTimestamp,
  /** The Canvas schema version the blocks were written in. */
  schemaVersion: CanvasSchemaVersion,
  blocks: Schema.Array(CanvasBlock).check(Schema.isMaxLength(CANVAS_MAX_BLOCKS)),
  presentation: Schema.optional(CanvasPresentation),
  designSystem: Schema.optional(CanvasDesignSystem),
  outsideContent: Schema.optional(Schema.Literal(true)),
  omitted: Schema.Array(CanvasTemplateOmission).check(Schema.isMaxLength(CANVAS_MAX_BLOCKS)),
});
export type CanvasLibraryTemplate = typeof CanvasLibraryTemplate.Type;

/** A template as the chooser lists it, without its blocks. */
export const CanvasLibraryTemplateSummary = Schema.Struct({
  templateId: CanvasLibraryTemplateId,
  title: boundedNonEmptyText(256),
  savedAt: UtcTimestamp,
  blockCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  lookName: Schema.optional(boundedNonEmptyText(128)),
  outsideContent: Schema.optional(Schema.Literal(true)),
  omitted: Schema.Array(CanvasTemplateOmission).check(Schema.isMaxLength(CANVAS_MAX_BLOCKS)),
});
export type CanvasLibraryTemplateSummary = typeof CanvasLibraryTemplateSummary.Type;

/** The most looks, and the most templates, every skill together may offer. */
export const CANVAS_CONTRIBUTED_MAX_LOOKS = 32;
export const CANVAS_CONTRIBUTED_MAX_TEMPLATES = 32;

/**
 * A look a trusted, enabled skill offers. It is the skill's, not the
 * person's: it is listed beside their own while the skill stays on, can be
 * worn and saved as a look file, and leaves when the skill is turned off. Its
 * id is the host's, derived from the skill's identity and the look's own id.
 */
export const CanvasContributedLook = Schema.Struct({
  lookId: CanvasLibraryLookId,
  /** The skill's name, as the person knows it. */
  skill: boundedNonEmptyText(128),
  designSystem: CanvasDesignSystem,
});
export type CanvasContributedLook = typeof CanvasContributedLook.Type;

/** A template a trusted, enabled skill offers, as the chooser lists it. */
export const CanvasContributedTemplateSummary = Schema.Struct({
  templateId: CanvasLibraryTemplateId,
  skill: boundedNonEmptyText(128),
  title: boundedNonEmptyText(256),
  summary: Schema.optional(boundedNonEmptyText(256)),
  blockCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  lookName: Schema.optional(boundedNonEmptyText(128)),
  omitted: Schema.Array(CanvasTemplateOmission).check(Schema.isMaxLength(CANVAS_MAX_BLOCKS)),
});
export type CanvasContributedTemplateSummary = typeof CanvasContributedTemplateSummary.Type;

export const CanvasLibraryListing = Schema.Struct({
  looks: Schema.Array(CanvasLibraryLook).check(Schema.isMaxLength(CANVAS_LIBRARY_MAX_LOOKS)),
  templates: Schema.Array(CanvasLibraryTemplateSummary).check(
    Schema.isMaxLength(CANVAS_LIBRARY_MAX_TEMPLATES),
  ),
  /** What trusted, enabled skills offer beside the person's own; absent when none do. */
  contributed: Schema.optional(
    Schema.Struct({
      looks: Schema.Array(CanvasContributedLook).check(
        Schema.isMaxLength(CANVAS_CONTRIBUTED_MAX_LOOKS),
      ),
      templates: Schema.Array(CanvasContributedTemplateSummary).check(
        Schema.isMaxLength(CANVAS_CONTRIBUTED_MAX_TEMPLATES),
      ),
    }),
  ),
});
export type CanvasLibraryListing = typeof CanvasLibraryListing.Type;

/**
 * A person's change to the library. Saving reads the Canvas's newest version
 * on the host, so a window names a Canvas, never tokens or blocks; an
 * imported look is a look file's text, which the host decodes and checks.
 * Keeping a chosen option names the saved answer, and the host keeps the
 * Canvas, at the version, it pinned when it admitted that answer.
 */
export const CanvasLibraryCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("save-look"),
    canvasId: CanvasId,
    name: Schema.optional(boundedNonEmptyText(128)),
  }),
  Schema.Struct({
    kind: Schema.Literal("save-template"),
    canvasId: CanvasId,
    title: Schema.optional(boundedNonEmptyText(256)),
  }),
  Schema.Struct({
    kind: Schema.Literal("keep-chosen"),
    /** The Canvas whose choice block the person answered. */
    canvasId: CanvasId,
    blockId: CanvasBlockId,
    questionId: boundedNonEmptyText(64),
    optionId: boundedNonEmptyText(64),
    keep: Schema.Literals(["look", "template"]),
  }),
  Schema.Struct({
    kind: Schema.Literal("import-look"),
    text: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(CANVAS_LOOK_FILE_MAX_CHARS)),
  }),
  Schema.Struct({ kind: Schema.Literal("remove-look"), lookId: CanvasLibraryLookId }),
  Schema.Struct({
    kind: Schema.Literal("remove-template"),
    templateId: CanvasLibraryTemplateId,
  }),
]);
export type CanvasLibraryCommand = typeof CanvasLibraryCommand.Type;

export const CanvasLibraryRefusalReason = Schema.Literals([
  "malformed",
  "unauthorized",
  "unavailable",
  "not-found",
  "not-a-look",
  "check-failed",
  "full",
]);
export type CanvasLibraryRefusalReason = typeof CanvasLibraryRefusalReason.Type;

export const CanvasLibraryResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("canvas-library"),
    library: CanvasLibraryListing,
    /** What a template just saved left out, so the window can say so. */
    omitted: Schema.optional(
      Schema.Array(CanvasTemplateOmission).check(Schema.isMaxLength(CANVAS_MAX_BLOCKS)),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("canvas-library-refused"),
    reason: CanvasLibraryRefusalReason,
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1024)),
  }),
]);
export type CanvasLibraryResult = typeof CanvasLibraryResult.Type;

/**
 * A look file: a look passed between people as a small JSON document. Its
 * tokens pass the same checks as a saved look before the host keeps it.
 */
export const CanvasLookFile = Schema.Struct({
  kind: Schema.Literal("octant-look"),
  version: Schema.Literal(1),
  name: boundedNonEmptyText(128),
  brand: CanvasDesignBrand,
  fonts: Schema.optional(
    Schema.Array(CanvasDesignFont).check(Schema.isMaxLength(CANVAS_MAX_DESIGN_FONTS)),
  ),
});
export type CanvasLookFile = typeof CanvasLookFile.Type;

export const CANVAS_LIBRARY_AGGREGATE_TYPE = "canvas-library";
export const CANVAS_LIBRARY_LOOK_SAVED = "canvas-library.look-saved@1";
export const CANVAS_LIBRARY_LOOK_REMOVED = "canvas-library.look-removed@1";
export const CANVAS_LIBRARY_TEMPLATE_SAVED = "canvas-library.template-saved@1";
export const CANVAS_LIBRARY_TEMPLATE_REMOVED = "canvas-library.template-removed@1";

export const CanvasLibraryLookSaved = Schema.Struct({ look: CanvasLibraryLook });
export const CanvasLibraryLookRemoved = Schema.Struct({ lookId: CanvasLibraryLookId });
export const CanvasLibraryTemplateSaved = Schema.Struct({ template: CanvasLibraryTemplate });
export const CanvasLibraryTemplateRemoved = Schema.Struct({
  templateId: CanvasLibraryTemplateId,
});

export const decodeCanvasLibraryCommand = Schema.decodeUnknownSync(
  CanvasLibraryCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasLibraryResult = Schema.decodeUnknownSync(
  CanvasLibraryResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasLibraryListing = Schema.decodeUnknownSync(
  CanvasLibraryListing,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasLibraryTemplate = Schema.decodeUnknownSync(
  CanvasLibraryTemplate,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasLookFile = Schema.decodeUnknownSync(CanvasLookFile, STRICT_DECODE_OPTIONS);
