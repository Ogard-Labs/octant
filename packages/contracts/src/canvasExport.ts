import {
  CanvasExportSchemaVersion,
  CANVAS_EXPORT_LABEL_MAX_CHARS,
  CANVAS_EXPORT_MESSAGE_MAX_CHARS,
  CanvasExportFormat,
  CanvasExportTargetId,
  CanvasExportContribution,
  canvasExportSafeBounded,
  canvasExportUniqueFormats,
} from "./canvasExportContribution";
import { NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
export {
  CANVAS_EXPORT_SCHEMA_VERSION,
  CanvasExportSchemaVersion,
  CANVAS_EXPORT_LABEL_MAX_CHARS,
  CANVAS_EXPORT_MESSAGE_MAX_CHARS,
  CanvasExportFormat,
  CanvasExportTargetId,
  CanvasExportContribution,
  canvasExportSafeBounded,
  canvasExportUniqueFormats,
} from "./canvasExportContribution";
import { personDecides } from "./hostAnswer";
import { Schema } from "effect";
import {
  CANVAS_MAX_BLOCKS,
  CANVAS_MAX_DECK_SLIDES,
  CanvasBlockId,
  CanvasFrameTheme,
  CanvasId,
  CanvasNodeId,
  CanvasSpreadsheetSheet,
  CanvasVersionId,
} from "./canvas";
import { CanvasDesignFrameId } from "./canvasIdentity";
import { isCanvasShareSafeText, isExportCredentialFreeText } from "./canvasExportText";
import { CANVAS_SHARE_MAX_IMAGES, CanvasShareImage } from "./canvasShare";
import { UtcTimestamp } from "./events";

// A destination plugin receives a rendered Canvas and returns a receipt or a
// typed refusal. The server renders, shows the payload and destination on an
// approval card, and calls the plugin only after approval. Markdown and HTML
// are text; PNG and PDF are pictures the host draws in its own browser, and a
// destination that declares them receives files rather than a body.
const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.String.pipe(Schema.check(Schema.isGUID()), Schema.brand<B>(brand));
const boundedText = (maximum: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maximum));

export const CANVAS_EXPORT_BODY_MAX_BYTES = 262_144;
/** A held approval is answered or forgotten. This is how long it waits. */
export const CANVAS_EXPORT_APPROVAL_TTL_MS = 10 * 60_000;

/**
 * Per-canvas bound on held approvals. The oldest is evicted as expired when a
 * prepare would exceed it, so a closed dialog cannot pin a payload forever.
 */
export const CANVAS_EXPORT_MAX_PENDING_PER_CANVAS = 8;

const bodyEncoder = new TextEncoder();

/** UTF-8 byte length of a rendered body; the budget is bytes, not code units. */
export function canvasExportBodyByteLength(body: string): number {
  return bodyEncoder.encode(body).length;
}

const exportBody = Schema.String.check(
  Schema.isMinLength(1),
  Schema.makeFilter((value) => canvasExportBodyByteLength(value) <= CANVAS_EXPORT_BODY_MAX_BYTES, {
    message: "An artifact export body must fit the UTF-8 byte budget.",
  }),
);

/**
 * Formats a destination may declare. Every one is rendered by this host.
 * `share-document` is the Canvas's shared blocks as JSON, for a destination
 * that draws them itself (a public link).
 */
/** The forms rendered as one text body. */
export const CanvasExportTextFormat = Schema.Literals(["markdown", "html", "share-document"]);
export type CanvasExportTextFormat = typeof CanvasExportTextFormat.Type;

/**
 * The destination's file-based forms. Plugins receive slide pictures for
 * PPTX. The built-in folder can also hold the selected editable deck.
 */
export const CanvasExportPictureFormat = Schema.Literals(["png", "pdf", "pptx"]);
export type CanvasExportPictureFormat = typeof CanvasExportPictureFormat.Type;

export const CanvasExportImplementedFormat = Schema.Literals([
  "markdown",
  "html",
  "share-document",
  "png",
  "pdf",
  "pptx",
]);
export type CanvasExportImplementedFormat = typeof CanvasExportImplementedFormat.Type;

export const CANVAS_EXPORT_IMPLEMENTED_FORMATS = [
  "markdown",
  "html",
  "share-document",
  "png",
  "pdf",
  "pptx",
] as const;

export function isCanvasExportImplementedFormat(
  format: string,
): format is CanvasExportImplementedFormat {
  return (CANVAS_EXPORT_IMPLEMENTED_FORMATS as ReadonlyArray<string>).includes(format);
}

export function isCanvasExportPictureFormat(format: string): format is CanvasExportPictureFormat {
  return format === "png" || format === "pdf" || format === "pptx";
}

/**
 * How much a picture export may weigh in all, and how many files it may be.
 * A pending approval holds the bytes until it is answered or expires, so the
 * bound is what a handful of held decks may pin in memory, not disk.
 */
export const CANVAS_EXPORT_PICTURES_MAX_BYTES = 32 * 1024 * 1024;
export const CANVAS_EXPORT_PICTURE_FILES_MAX = 96;

/**
 * The name of one file a picture export writes: a bare name with no separator
 * and no leading dot, scanned for credential-shaped text like every other
 * exported string, because it is shown on the card and written to disk.
 */
export const CanvasExportFileName = Schema.Trimmed.pipe(
  Schema.check(Schema.isNonEmpty(), Schema.isMaxLength(160)), // oxlint-disable-next-line no-control-regex
  Schema.check(Schema.isPattern(/^[^./\\\0][^/\\\0]*$/)),
  Schema.check(
    Schema.makeFilter((value) => isExportCredentialFreeText(value), {
      message: "An export file name must not contain a secret.",
    }),
  ),
);
export type CanvasExportFileName = typeof CanvasExportFileName.Type;

export const CanvasExportRecordId = brandedUuid("CanvasExportRecordId");
export type CanvasExportRecordId = typeof CanvasExportRecordId.Type;

export const CanvasExportApprovalId = brandedUuid("CanvasExportApprovalId");
export type CanvasExportApprovalId = typeof CanvasExportApprovalId.Type;

export const CanvasExportPayloadDigest = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^sha256:[a-f0-9]{64}$/)),
  Schema.brand("CanvasExportPayloadDigest"),
);
export type CanvasExportPayloadDigest = typeof CanvasExportPayloadDigest.Type;

/** Text a destination or the host shows the person about one export. */
const CanvasExportMessage = canvasExportSafeBounded(CANVAS_EXPORT_MESSAGE_MAX_CHARS);

/** Whether `value` would decode as an export message: bounded and free of paths and secrets. */
export const isCanvasExportMessage = Schema.is(CanvasExportMessage);

/** Honest status of a destination that passed activation. Disabled and uninstalled targets are omitted, not listed. */
export const CanvasExportTargetStatus = Schema.Literals(["not-connected", "ready", "refused"]);
export type CanvasExportTargetStatus = typeof CanvasExportTargetStatus.Type;

/**
 * Who can see a remote export, when the destination keeps one.
 *
 * `secret` keeps the result unlisted — it appears on no profile or search, but
 * anyone holding its link can open it; `public` is listed and visible to
 * anyone, which is a thing to say plainly before it happens. A destination with
 * no audience — a file on this Mac — declares neither.
 */
export const CanvasExportVisibility = Schema.Literals(["secret", "public"]);
export type CanvasExportVisibility = typeof CanvasExportVisibility.Type;

export const CANVAS_EXPORT_FOLDER_TARGET_ID = "folder-on-this-mac";

// A host-only rendering choice. The folder still accepts one PPTX file on the
// existing destination port. No plugin declares or receives an editable deck.
const editableDeckChoice = Schema.Struct({ blockId: CanvasBlockId });
const editableDeckTitle = canvasExportSafeBounded(512);
const editableDeckOffer = Schema.Struct({
  ...editableDeckChoice.fields,
  title: editableDeckTitle,
  unavailable: Schema.optional(CanvasExportMessage),
});

export const CanvasExportTargetOffer = Schema.Struct({
  targetId: CanvasExportTargetId,
  label: canvasExportSafeBounded(CANVAS_EXPORT_LABEL_MAX_CHARS),
  formats: Schema.Array(CanvasExportImplementedFormat).check(
    Schema.isMaxLength(5),
    Schema.makeFilter(canvasExportUniqueFormats, {
      message: "Artifact export formats must be unique.",
    }),
  ),
  status: CanvasExportTargetStatus,
  message: Schema.optional(CanvasExportMessage),
  /** Independent of the browser-drawn slide pictures in formats. */
  editableDecks: Schema.optional(
    Schema.NonEmptyArray(editableDeckOffer).check(Schema.isMaxLength(CANVAS_MAX_BLOCKS)),
  ),
}).check(
  Schema.makeFilter(
    (offer) =>
      offer.editableDecks === undefined ||
      (offer.targetId === CANVAS_EXPORT_FOLDER_TARGET_ID && offer.status === "ready"),
  ),
  Schema.makeFilter((offer) => offer.status !== "ready" || offer.formats.length > 0, {
    message: "A ready export destination must accept a format this host can render.",
  }),
);
export type CanvasExportTargetOffer = typeof CanvasExportTargetOffer.Type;

export const CANVAS_EXPORT_UNCONFIRMED_NOTICE_MAX = 8;

export const CanvasExportUnconfirmedNotice = Schema.Struct({
  exportId: CanvasExportRecordId,
  targetId: CanvasExportTargetId,
  destinationLabel: canvasExportSafeBounded(CANVAS_EXPORT_LABEL_MAX_CHARS),
  format: CanvasExportImplementedFormat,
  sequence: PositiveInt,
});
export type CanvasExportUnconfirmedNotice = typeof CanvasExportUnconfirmedNotice.Type;

export const CanvasExportOfferList = Schema.Struct({
  schemaVersion: CanvasExportSchemaVersion,
  kind: Schema.Literal("canvas-export-offers"),
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  sequence: PositiveInt,
  targets: Schema.Array(CanvasExportTargetOffer).check(Schema.isMaxLength(32)),
  /**
   * Exports of this Canvas a restart cut off before their delivery was
   * recorded, newest first. A later receipt from the same destination
   * retires the notice.
   */
  unconfirmed: Schema.optional(
    Schema.Array(CanvasExportUnconfirmedNotice).check(
      Schema.isMaxLength(CANVAS_EXPORT_UNCONFIRMED_NOTICE_MAX),
    ),
  ),
});
export type CanvasExportOfferList = typeof CanvasExportOfferList.Type;

export const CanvasExportMetadata = Schema.Struct({
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  sequence: PositiveInt,
  byteLength: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(CANVAS_EXPORT_BODY_MAX_BYTES),
  ),
  contentDigest: CanvasExportPayloadDigest,
});
export type CanvasExportMetadata = typeof CanvasExportMetadata.Type;

/**
 * The images a share document carries beside its body (maintainer
 * decision, 2026-11-22). The body stays the text the card shows whole; the
 * images ride here, and the card shows each one.
 */
const exportShareImages = Schema.Array(CanvasShareImage).check(
  Schema.isMaxLength(CANVAS_SHARE_MAX_IMAGES),
);

export const CanvasExportRenderedText = Schema.Struct({
  schemaVersion: CanvasExportSchemaVersion,
  kind: Schema.Literal("canvas-export-output"),
  format: CanvasExportTextFormat,
  title: canvasExportSafeBounded(256),
  body: exportBody,
  /** A share document's images, which only that format carries. */
  images: Schema.optional(exportShareImages),
  metadata: CanvasExportMetadata,
}).check(
  Schema.makeFilter((output) => output.images === undefined || output.format === "share-document", {
    message: "Only a share document carries images.",
  }),
);
export type CanvasExportRenderedText = typeof CanvasExportRenderedText.Type;

/** One file of a picture export, with the bytes the destination writes. */
export const CanvasExportRenderedFile = Schema.Struct({
  name: CanvasExportFileName,
  bytes: Schema.Uint8Array.check(
    Schema.makeFilter((bytes) => bytes.length > 0, {
      message: "An export file must hold at least one byte.",
    }),
  ),
});
export type CanvasExportRenderedFile = typeof CanvasExportRenderedFile.Type;

export const CanvasExportPictureMetadata = Schema.Struct({
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  sequence: PositiveInt,
  byteLength: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(CANVAS_EXPORT_PICTURES_MAX_BYTES),
  ),
  contentDigest: CanvasExportPayloadDigest,
});
export type CanvasExportPictureMetadata = typeof CanvasExportPictureMetadata.Type;

/**
 * A file export: the files the host rendered, in the order they are written.
 * It never crosses the wire — the card carries names and sizes — so the bytes
 * travel as they are, from the host to the destination.
 */
export const CanvasExportRenderedPictures = Schema.Struct({
  schemaVersion: CanvasExportSchemaVersion,
  kind: Schema.Literal("canvas-export-output"),
  format: CanvasExportPictureFormat,
  title: canvasExportSafeBounded(256),
  files: Schema.NonEmptyArray(CanvasExportRenderedFile).check(
    Schema.isMaxLength(CANVAS_EXPORT_PICTURE_FILES_MAX),
    Schema.makeFilter((files) => new Set(files.map((file) => file.name)).size === files.length, {
      message: "Export file names must be unique.",
    }),
  ),
  metadata: CanvasExportPictureMetadata,
});
export type CanvasExportRenderedPictures = typeof CanvasExportRenderedPictures.Type;

/**
 * What a destination receives. A target only ever sees a format it declared,
 * so one that declared text alone never has to handle files; it still narrows
 * on `format` to read the body, which is what keeps that true in the types.
 */
export const CanvasExportRenderedOutput = Schema.Union([
  CanvasExportRenderedText,
  CanvasExportRenderedPictures,
]);
export type CanvasExportRenderedOutput = typeof CanvasExportRenderedOutput.Type;

/** One file as the approval card names it: its name and weight, never its bytes. */
export const CanvasExportApprovalFile = Schema.Struct({
  name: CanvasExportFileName,
  byteLength: PositiveInt,
});
export type CanvasExportApprovalFile = typeof CanvasExportApprovalFile.Type;

const exportUrl = Schema.String.check(
  Schema.isMaxLength(2_048),
  Schema.makeFilter(
    (value) => {
      try {
        const parsed = new URL(value);
        return (
          (parsed.protocol === "http:" || parsed.protocol === "https:") &&
          parsed.username === "" &&
          parsed.password === "" &&
          isCanvasShareSafeText(value)
        );
      } catch {
        return false;
      }
    },
    { message: "An export link must be a credential-free http(s) URL." },
  ),
);

/**
 * A file on this machine, named the way the person will open it.
 *
 * This is the one exported string allowed to be an absolute path. A local
 * destination exists to write a readable file and report where it put it, and
 * the approval card names that file before it is written, so the path is the
 * payload the person is approving. It is still bounded, free of NUL, and
 * scanned for credential-shaped text like every other exported string — the
 * share filter's path rule protects a snapshot leaving the host, and none of
 * this leaves the host.
 */
export const CanvasExportFilePath = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(4_096),
  Schema.makeFilter((value) => value.startsWith("/") && !value.includes("\0"), {
    message: "An export file path must be an absolute path with no NUL.",
  }),
  Schema.makeFilter((value) => isExportCredentialFreeText(value), {
    message: "An export file path must not contain a secret.",
  }),
);
export type CanvasExportFilePath = typeof CanvasExportFilePath.Type;

/**
 * A stable id a remote destination assigned to what it created. Bounded and
 * scanned like every exported string, because it is echoed back to the person.
 */
const exportRemoteId = boundedText(128).check(
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
  Schema.makeFilter((value) => isCanvasShareSafeText(value), {
    message: "An export remote id must not contain a secret.",
  }),
);

export const CanvasExportReceipt = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("link"),
    href: exportUrl,
    /**
     * The remote id of what the link points at, when the destination reports
     * one. A gist's URL and id are one receipt, not two.
     */
    remoteId: Schema.optional(exportRemoteId),
    /** When the link ends, or `null` for never, where the destination says so. */
    expiresAt: Schema.optional(Schema.NullOr(UtcTimestamp)),
  }),
  Schema.Struct({
    kind: Schema.Literal("path"),
    /** The file a local destination wrote, named the way the person will open it. */
    path: CanvasExportFilePath,
  }),
  Schema.Struct({
    kind: Schema.Literal("remote-id"),
    remoteId: exportRemoteId,
  }),
]);
export type CanvasExportReceipt = typeof CanvasExportReceipt.Type;

export const CanvasExportRefusalCode = Schema.Literals([
  "approval-required",
  "not-offered",
  "not-connected",
  "refused",
  "unsupported-format",
  "malformed",
  "too-large",
  "unauthorized",
  "unavailable",
  "expired",
]);
export type CanvasExportRefusalCode = typeof CanvasExportRefusalCode.Type;

export const CanvasExportRefusal = Schema.Struct({
  kind: Schema.Literal("refused"),
  code: CanvasExportRefusalCode,
  message: CanvasExportMessage,
});
export type CanvasExportRefusal = typeof CanvasExportRefusal.Type;

export const CanvasExportDelivery = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("receipt"),
    receipt: CanvasExportReceipt,
  }),
  CanvasExportRefusal,
]);
export type CanvasExportDelivery = typeof CanvasExportDelivery.Type;

/** The longest a link a destination keeps may live, and the default it offers. */
export const CANVAS_EXPORT_LINK_MAX_EXPIRY_DAYS = 365;
export const CANVAS_EXPORT_LINK_DEFAULT_EXPIRY_DAYS = 30;
export const CANVAS_EXPORT_LINK_PASSWORD_MIN_CHARS = 8;
export const CANVAS_EXPORT_LINK_PASSWORD_MAX_CHARS = 256;

/**
 * How long a published link lives. `never` exists only as the person's own
 * choice on the card; a destination's default is always a number of days.
 */
export const CanvasExportLinkExpiry = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("days"),
    days: Schema.Int.check(
      Schema.isBetween({ minimum: 1, maximum: CANVAS_EXPORT_LINK_MAX_EXPIRY_DAYS }),
    ),
  }),
  Schema.Struct({ kind: Schema.Literal("never") }),
]);
export type CanvasExportLinkExpiry = typeof CanvasExportLinkExpiry.Type;

/**
 * A link's password. It travels from the card to the destination and on to
 * the service over TLS; it is never journaled, echoed, or put in a URL.
 */
export const CanvasExportLinkPassword = Schema.String.check(
  Schema.isMinLength(CANVAS_EXPORT_LINK_PASSWORD_MIN_CHARS),
  Schema.isMaxLength(CANVAS_EXPORT_LINK_PASSWORD_MAX_CHARS),
);

/**
 * The terms a link destination offers on the card: its default expiry, and
 * the link an approval would update when one already exists.
 */
export const CanvasExportLinkTerms = Schema.Struct({
  defaultExpiryDays: Schema.Int.check(
    Schema.isBetween({ minimum: 1, maximum: CANVAS_EXPORT_LINK_MAX_EXPIRY_DAYS }),
  ),
  allowsPassword: Schema.Boolean,
  /** The existing link this export replaces the content of, keeping its URL. */
  updatesLink: Schema.optional(exportUrl),
  /** Whether the link it updates has a password, which an update keeps. */
  hasPassword: Schema.optional(Schema.Boolean),
});
export type CanvasExportLinkTerms = typeof CanvasExportLinkTerms.Type;

/** What the person chose for a link on the card. */
export const CanvasExportLinkChoice = Schema.Struct({
  expiry: CanvasExportLinkExpiry,
  password: Schema.optional(CanvasExportLinkPassword),
});
export type CanvasExportLinkChoice = typeof CanvasExportLinkChoice.Type;

/**
 * The frames of one design a picture export is limited to. The host draws
 * them in the design's own order, one sheet each at its own size. The
 * request names them, the card shows them, and the journal keeps them with
 * the export, so the record says which frames left.
 */
export const CanvasExportChosenFrames = Schema.Struct({
  blockId: CanvasBlockId,
  frameIds: Schema.NonEmptyArray(CanvasDesignFrameId).check(
    Schema.isMaxLength(CANVAS_EXPORT_PICTURE_FILES_MAX),
    Schema.makeFilter((frameIds) => new Set(frameIds).size === frameIds.length, {
      message: "Each chosen frame is named once.",
    }),
  ),
});
export type CanvasExportChosenFrames = typeof CanvasExportChosenFrames.Type;

/** Only a picture of a design's frames, a PNG each or one PDF, can be limited to some. */
function choosesFramesForPictures(value: {
  readonly format: string;
  readonly frames?: CanvasExportChosenFrames | undefined;
}): boolean {
  return value.frames === undefined || value.format === "png" || value.format === "pdf";
}

function choosesEditableDeck(value: {
  readonly targetId: CanvasExportTargetId;
  readonly format: CanvasExportFormat;
  readonly editableDeck?: typeof editableDeckChoice.Type | undefined;
}): boolean {
  return (
    value.editableDeck === undefined ||
    (value.format === "pptx" && value.targetId === CANVAS_EXPORT_FOLDER_TARGET_ID)
  );
}

export const CanvasExportApprovalCard = Schema.Struct({
  schemaVersion: CanvasExportSchemaVersion,
  kind: Schema.Literal("canvas-export-approval"),
  approvalId: CanvasExportApprovalId,
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  sequence: PositiveInt,
  targetId: CanvasExportTargetId,
  destinationLabel: canvasExportSafeBounded(CANVAS_EXPORT_LABEL_MAX_CHARS),
  format: CanvasExportImplementedFormat,
  title: canvasExportSafeBounded(256),
  /**
   * The exact file this export will write, when the destination can name one.
   *
   * Naming the file is what makes approving this card the confirmation that an
   * existing file at that path may be replaced; a destination that cannot name
   * one never replaces anything (see the seam's `describeDestination`).
   */
  destinationPath: Schema.optional(CanvasExportFilePath),
  /** Whether a file is already at `destinationPath` and will be replaced. */
  replacesExisting: Schema.optional(Schema.Boolean),
  /**
   * The other files of a picture set that are already there and will be
   * replaced. Approving the card confirms exactly these and `destinationPath`;
   * a file that exists and is not named here is never overwritten.
   */
  alsoReplaces: Schema.optional(
    Schema.Array(CanvasExportFilePath).check(Schema.isMaxLength(CANVAS_EXPORT_PICTURE_FILES_MAX)),
  ),
  /**
   * The account this export will act as, when the destination acts as one.
   * Shown verbatim so the person knows whose name it goes out under.
   */
  destinationAccount: Schema.optional(canvasExportSafeBounded(128)),
  /**
   * The audience the destination offered for this export. `secret` is visible
   * only to the account; `public` is visible to anyone, which
   * `destinationNote` is expected to say plainly. Absent for a destination
   * with no audience.
   */
  destinationVisibility: Schema.optional(CanvasExportVisibility),
  /**
   * The destination's own note about this export, shown verbatim — for example
   * that a public result is visible to anyone. Bounded and free of paths and
   * secrets like every other exported string.
   */
  destinationNote: Schema.optional(CanvasExportMessage),
  /**
   * Present when the document writes a design's frames: the author's markup,
   * exactly as written. The share filter reads values, not markup, so naming
   * this is what makes approving the card the person's acknowledgement that
   * markup leaves unchecked.
   */
  writesDesignMarkup: Schema.optional(Schema.Literal(true)),
  /**
   * Present when the pictures are of a design's frames. Pixels of markup are
   * as unreadable to the share filter as the markup, so naming this is what
   * makes approving the card the person's acknowledgement.
   */
  drawsDesignFrames: Schema.optional(Schema.Literal(true)),
  /** Present when the person chose which frames of one design to export. */
  frames: Schema.optional(CanvasExportChosenFrames),
  /** Only the review carries the sanitized text of the held editable file. */
  editableDeck: Schema.optional(
    Schema.Struct({
      ...editableDeckChoice.fields,
      title: editableDeckTitle,
      slideCount: Schema.Int.check(
        Schema.isBetween({ minimum: 2, maximum: CANVAS_MAX_DECK_SLIDES }),
      ),
      // The writer scans each complete source field before laying it out.
      // Recheck each displayed line without reading a title like “Basic”
      // and the following body as one credential.
      preview: exportBody.check(
        Schema.makeFilter((preview) => preview.split("\n").every(isCanvasShareSafeText)),
      ),
    }),
  ),
  /**
   * The rendered document the person is approving, for a text form. Not a
   * summary of it. A picture form has no text to show and names its files.
   */
  payload: Schema.optional(exportBody),
  /**
   * The images a share document sends beside its payload, each one
   * exactly as it leaves, so approving the card names every image that does.
   */
  images: Schema.optional(exportShareImages),
  /** The files a picture form writes, named and weighed, in writing order. */
  files: Schema.optional(
    Schema.NonEmptyArray(CanvasExportApprovalFile).check(
      Schema.isMaxLength(CANVAS_EXPORT_PICTURE_FILES_MAX),
    ),
  ),
  /** How many pages a PDF holds. */
  pages: Schema.optional(PositiveInt),
  /**
   * How many declared images that resolved were drawn as their placeholders
   * to keep each picture, and the export as a whole, within its image budget.
   * Absent when every image fit.
   */
  imagesLeftOut: Schema.optional(PositiveInt),
  /**
   * Present when the destination publishes a link: its default expiry, whether
   * it takes a password, and the link this export would update.
   */
  destinationLinkTerms: Schema.optional(CanvasExportLinkTerms),
  payloadDigest: CanvasExportPayloadDigest,
  byteLength: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(CANVAS_EXPORT_PICTURES_MAX_BYTES),
  ),
  /** Past this instant the host drops the held approval; answering it expires. */
  expiresAt: UtcTimestamp,
})
  // Only a card that names the file can say what it will do to one. A card
  // claiming a replacement without naming the file would be asking for a
  // confirmation nobody can give.
  .check(
    Schema.makeFilter(
      (card) =>
        (card.replacesExisting === undefined && card.alsoReplaces === undefined) ||
        card.destinationPath !== undefined,
      { message: "Only a card that names a destination path can say it replaces one." },
    ),
  )
  // A text form shows its payload and a picture form names its files, never
  // neither and never both: a card with nothing to approve, or with a body no
  // file will hold, would not be the export it describes.
  .check(
    Schema.makeFilter(
      (card) =>
        isCanvasExportPictureFormat(card.format)
          ? card.payload === undefined && card.files !== undefined
          : card.payload !== undefined &&
            card.files === undefined &&
            card.pages === undefined &&
            card.byteLength <= CANVAS_EXPORT_BODY_MAX_BYTES,
      { message: "A text export card shows its payload; a picture export card names its files." },
    ),
  )
  .check(
    Schema.makeFilter((card) => card.images === undefined || card.format === "share-document", {
      message: "Only a share document's card shows images.",
    }),
  )
  .check(
    Schema.makeFilter(
      (card) =>
        card.editableDeck === undefined ||
        (choosesEditableDeck(card) &&
          card.files?.length === 1 &&
          card.files[0].name.endsWith(".pptx") &&
          card.files[0].byteLength === card.byteLength &&
          card.destinationPath?.endsWith(`/${card.files[0].name}`) === true &&
          !card.replacesExisting &&
          card.alsoReplaces === undefined &&
          card.destinationAccount === undefined &&
          card.destinationVisibility === undefined &&
          card.destinationLinkTerms === undefined &&
          card.writesDesignMarkup === undefined &&
          card.drawsDesignFrames === undefined &&
          card.imagesLeftOut === undefined &&
          card.pages === undefined),
      { message: "An editable deck review names one new PowerPoint file in the chosen folder." },
    ),
    Schema.makeFilter(
      (card) =>
        choosesFramesForPictures(card) &&
        (card.frames === undefined || card.drawsDesignFrames === true),
      { message: "Only a card for PNGs or a PDF of design frames names chosen frames." },
    ),
  )
  .annotate(personDecides);
export type CanvasExportApprovalCard = typeof CanvasExportApprovalCard.Type;

/**
 * The theme a design drawn in the workspace theme is exported in: the scheme
 * and the token values the person's own window draws it with. An exported
 * file has no Octant page to read them from, so the window hands them over.
 * They are values to bound, not markup: a name is a frame token's name and a
 * value cannot end its declaration. The host writes only the tokens a frame
 * receives and checks each value again.
 */
export const CanvasExportFrameTheme = CanvasFrameTheme;
export type CanvasExportFrameTheme = CanvasFrameTheme;

export const CanvasExportPrepareRequest = Schema.Struct({
  schemaVersion: CanvasExportSchemaVersion,
  kind: Schema.Literal("canvas-export-prepare"),
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  expectedSequence: PositiveInt,
  targetId: CanvasExportTargetId,
  format: CanvasExportFormat,
  frameTheme: Schema.optional(CanvasExportFrameTheme),
  /** Limits a PNG or PDF export to these frames of one design. */
  frames: Schema.optional(CanvasExportChosenFrames),
  /** Omitting the choice preserves the original slide-picture PPTX request. */
  editableDeck: Schema.optional(editableDeckChoice),
}).check(
  Schema.makeFilter((request) => choosesEditableDeck(request), {
    message: "Only a PowerPoint copy in a folder can select an editable deck.",
  }),
  Schema.makeFilter((request) => choosesFramesForPictures(request), {
    message: "Only a PNG or PDF export chooses frames.",
  }),
);
export type CanvasExportPrepareRequest = typeof CanvasExportPrepareRequest.Type;

export const CanvasExportPrepareResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("approval"),
    card: CanvasExportApprovalCard,
    /**
     * The most days a link may last there, so a window offers no more. It is
     * beside the card, since a window from before refuses a card with anything
     * in it that it does not know. The card's own note says the same.
     */
    mostLinkDays: Schema.optional(PositiveInt),
  }),
  CanvasExportRefusal,
]);
export type CanvasExportPrepareResult = typeof CanvasExportPrepareResult.Type;

/**
 * The Canvas as one self-contained HTML file a person saves or copies from
 * their own window. It goes to no destination, so it is neither approved nor
 * journaled: the host renders it under the same read authority as opening the
 * Canvas and the file stays on the reader's device.
 *
 * The file may carry the declared images of each design that resolve for the
 * reader, written in as `data:` images. Together they stay inside the image
 * budget, and the whole file inside the size cap, which the host counts as
 * the JSON string the answer carries it in, so the answer fits what a paired
 * device is served (8 MiB); an image past the
 * budget is drawn as a placeholder and counted, and a file past the cap is
 * refused as `too-large`.
 */
export const CANVAS_HTML_FILE_MAX_BYTES = 7 * 1024 * 1024;
export const CANVAS_HTML_FILE_IMAGES_MAX_BYTES = 4 * 1024 * 1024;

/**
 * What one HTML-file request takes: HTML document, mockup TSX handoff, Word
 * `.docx`, CSV, Excel `.xlsx`, editable PowerPoint `.pptx`, one design frame as
 * a PNG (`frame-png`), or one deck slide as a PNG (`slide-png`).
 */
export const CanvasHtmlFileForm = Schema.Literals([
  "document",
  "mockups-tsx",
  "docx",
  "csv",
  "xlsx",
  "pptx",
  "frame-png",
  "slide-png",
]);
export type CanvasHtmlFileForm = typeof CanvasHtmlFileForm.Type;

/** The slide a `slide-png` request draws: a deck of the version, and one of its slides. */
export const CanvasHtmlFileSlide = Schema.Struct({
  deckBlockId: CanvasBlockId,
  slideId: CanvasNodeId,
});
export type CanvasHtmlFileSlide = typeof CanvasHtmlFileSlide.Type;

/**
 * One frame of one design. A `frame-png` request names it, and the host draws
 * that frame as Design Studio draws it, running nothing, for the window that
 * asked: a picture to copy or to send with the person's own message.
 */
export const CanvasHtmlFileFrame = Schema.Struct({
  blockId: CanvasBlockId,
  frameId: CanvasDesignFrameId,
});
export type CanvasHtmlFileFrame = typeof CanvasHtmlFileFrame.Type;

/** Sheet IDs are local to a workbook in the requested version. */
export const CanvasHtmlFileCsv = Schema.Struct({
  blockId: CanvasBlockId,
  sheetId: CanvasSpreadsheetSheet.fields.sheetId,
});
export type CanvasHtmlFileCsv = typeof CanvasHtmlFileCsv.Type;

/** An Excel file carries one whole workbook, never a particular sheet. */
export const CanvasHtmlFileXlsx = Schema.Struct({ blockId: CanvasBlockId });
export type CanvasHtmlFileXlsx = typeof CanvasHtmlFileXlsx.Type;

export const CANVAS_DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const CANVAS_PPTX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.presentationml.presentation";

/** Editable downloads take exactly one deck from the named version. */
export const CanvasHtmlFilePptx = editableDeckChoice;
export type CanvasHtmlFilePptx = typeof CanvasHtmlFilePptx.Type;

export const CanvasHtmlFileRequest = Schema.Struct({
  schemaVersion: CanvasExportSchemaVersion,
  kind: Schema.Literal("canvas-html-file"),
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  /** The theme the window draws a workspace-themed design in, as for an HTML export. */
  frameTheme: Schema.optional(CanvasExportFrameTheme),
  /** `mockups-tsx` returns each mockup's variants as dependency-free components. */
  form: Schema.optional(CanvasHtmlFileForm),
  /** The frame a `frame-png` request draws; no other form names one. */
  frame: Schema.optional(CanvasHtmlFileFrame),
  /** The slide `slide-png` draws; named with that form and no other. */
  slide: Schema.optional(CanvasHtmlFileSlide),
  /** Older CSV clients omit this and receive the first sheet of the first active workbook. */
  csv: Schema.optional(CanvasHtmlFileCsv),
  /** Older Excel clients omit this and receive the first active workbook. */
  xlsx: Schema.optional(CanvasHtmlFileXlsx),
  pptx: Schema.optional(CanvasHtmlFilePptx),
}).check(
  Schema.makeFilter((request) => (request.form === "pptx") === (request.pptx !== undefined), {
    message: "An editable PowerPoint download names one deck, and only it names a deck.",
  }),
  Schema.makeFilter((request) => request.xlsx === undefined || request.form === "xlsx", {
    message: "Only an Excel download can select a whole workbook.",
  }),
  Schema.makeFilter((request) => request.csv === undefined || request.form === "csv", {
    message: "Only a CSV download can select a worksheet.",
  }),
  Schema.makeFilter((request) => (request.form === "frame-png") === (request.frame !== undefined), {
    message: "Only a frame picture names a frame, and it always names one.",
  }),
  Schema.makeFilter((request) => (request.form === "slide-png") === (request.slide !== undefined), {
    message: "A slide is named with the slide-png form, and only with it.",
  }),
);
export type CanvasHtmlFileRequest = typeof CanvasHtmlFileRequest.Type;

export const CanvasHtmlFileResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ready"),
    canvasId: CanvasId,
    versionId: CanvasVersionId,
    /** The name a saved file takes: the Canvas title made safe, with `.html`. */
    fileName: CanvasExportFileName,
    html: Schema.String.check(
      Schema.isMinLength(1),
      Schema.makeFilter(
        (value) => canvasExportBodyByteLength(value) <= CANVAS_HTML_FILE_MAX_BYTES,
        { message: "An artifact HTML file must fit its byte cap." },
      ),
    ),
    /** The file holds design markup as written, which Octant does not check for secrets. */
    writesDesignMarkup: Schema.Boolean,
    /** Declared images that resolved but were drawn as placeholders to keep the file in budget. */
    imagesLeftOut: NonNegativeInt,
  }),
  Schema.Struct({
    kind: Schema.Literal("ready-tsx"),
    canvasId: CanvasId,
    versionId: CanvasVersionId,
    fileName: CanvasExportFileName,
    tsx: Schema.String.check(
      Schema.isMinLength(1),
      Schema.makeFilter(
        (value) => canvasExportBodyByteLength(value) <= CANVAS_HTML_FILE_MAX_BYTES,
        { message: "A mockup TSX file must fit the HTML file's byte cap." },
      ),
    ),
  }),
  // Binary or tabular export (Word `.docx`, CSV, Excel `.xlsx`, PowerPoint `.pptx`), returned
  // directly to the local window for save/download without leaving the host.
  Schema.Struct({
    kind: Schema.Literal("ready-binary"),
    canvasId: CanvasId,
    versionId: CanvasVersionId,
    fileName: CanvasExportFileName,
    mimeType: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
    base64: Schema.String.check(
      Schema.isMinLength(1),
      Schema.makeFilter(
        (value) => canvasExportBodyByteLength(value) <= CANVAS_HTML_FILE_MAX_BYTES * 2,
        {
          message: "An artifact binary export must fit its byte cap.",
        },
      ),
    ),
  }),
  CanvasExportRefusal,
]);
export type CanvasHtmlFileResult = typeof CanvasHtmlFileResult.Type;

export const CanvasExportDecision = Schema.Literals(["approved", "denied"]);
export type CanvasExportDecision = typeof CanvasExportDecision.Type;

export const CanvasExportDecideRequest = Schema.Struct({
  schemaVersion: CanvasExportSchemaVersion,
  kind: Schema.Literal("canvas-export-decision"),
  canvasId: CanvasId,
  approvalId: CanvasExportApprovalId,
  decision: CanvasExportDecision,
  /**
   * The audience the person chose when the approval card offered one. Absent
   * means the destination's own default, which the card showed and the person
   * approved.
   */
  visibility: Schema.optional(CanvasExportVisibility),
  /**
   * The expiry and optional password the person chose when the card offered
   * link terms. Absent means the destination's default expiry and no password.
   */
  link: Schema.optional(CanvasExportLinkChoice),
});
export type CanvasExportDecideRequest = typeof CanvasExportDecideRequest.Type;

/** The person declined. This is not a destination refusal and is not journaled. */
export const CanvasExportDenied = Schema.Struct({
  kind: Schema.Literal("denied"),
  message: CanvasExportMessage,
});
export type CanvasExportDenied = typeof CanvasExportDenied.Type;

const canvasExportRecordFields = {
  schemaVersion: CanvasExportSchemaVersion,
  exportId: CanvasExportRecordId,
  canvasId: CanvasId,
  versionId: CanvasVersionId,
  sequence: PositiveInt,
  targetId: CanvasExportTargetId,
  destinationLabel: canvasExportSafeBounded(CANVAS_EXPORT_LABEL_MAX_CHARS),
  format: CanvasExportImplementedFormat,
  payloadDigest: CanvasExportPayloadDigest,
  approvalId: CanvasExportApprovalId,
  /**
   * The frames the person chose, when an export was limited to some. A host
   * from before chosen frames cannot read such a record and skips it on
   * replay, as it skips any frame that no longer decodes.
   */
  frames: Schema.optional(CanvasExportChosenFrames),
};

/**
 * The approved export the host is about to deliver, journaled before the
 * destination is called. An intent with no recorded outcome means the host
 * stopped mid-delivery: the destination may or may not have published.
 */
export const CanvasExportIntentRecorded = Schema.Struct({
  ...canvasExportRecordFields,
  kind: Schema.Literal("canvas-export-intent"),
});
export type CanvasExportIntentRecorded = typeof CanvasExportIntentRecorded.Type;

/**
 * Startup settled an intent whose delivery was never recorded. The host cannot
 * read an arbitrary destination back, so it never guesses either way and never
 * repeats the delivery; the person checks the destination.
 */
export const CanvasExportUnconfirmedOutcome = Schema.Struct({
  kind: Schema.Literal("unconfirmed"),
  message: CanvasExportMessage,
});
export type CanvasExportUnconfirmedOutcome = typeof CanvasExportUnconfirmedOutcome.Type;

export const CanvasExportRecorded = Schema.Struct({
  ...canvasExportRecordFields,
  kind: Schema.Literal("canvas-export"),
  outcome: Schema.Union([CanvasExportDelivery, CanvasExportUnconfirmedOutcome]),
});
export type CanvasExportRecorded = typeof CanvasExportRecorded.Type;

/** Host read model only. Never return a link, remote identifier or payload in history. */
export const CANVAS_EXPORT_HISTORY_LIMIT = 8;
export const CanvasExportHistoryEntry = Schema.Struct({
  exportId: CanvasExportRecordId,
  approvalId: CanvasExportApprovalId,
  versionId: CanvasVersionId,
  sequence: PositiveInt,
  targetId: CanvasExportTargetId,
  destinationLabel: canvasExportRecordFields.destinationLabel,
  format: CanvasExportImplementedFormat,
  frameCount: Schema.optional(PositiveInt),
  recordedAt: UtcTimestamp,
  outcome: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("saved"), path: CanvasExportFilePath }),
    Schema.Struct({ kind: Schema.Literal("exported") }),
    // Restart notices already have a separate dismissal control.
    Schema.Struct({
      kind: Schema.Literal("unconfirmed"),
      interrupted: Schema.optional(Schema.Literal(true)),
    }),
    CanvasExportRefusal,
  ]),
});
export type CanvasExportHistoryEntry = typeof CanvasExportHistoryEntry.Type;

export const CanvasExportHistory = Schema.Struct({
  schemaVersion: CanvasExportSchemaVersion,
  kind: Schema.Literal("canvas-export-history"),
  canvasId: CanvasId,
  scope: Schema.Literals(["all", "folder"]),
  currentSequence: PositiveInt,
  // Keep the last receipt even when the latest attempts all lack one.
  entries: Schema.Array(CanvasExportHistoryEntry).check(
    Schema.isMaxLength(CANVAS_EXPORT_HISTORY_LIMIT + 1),
  ),
});
export type CanvasExportHistory = typeof CanvasExportHistory.Type;
export const decodeCanvasExportHistory = Schema.decodeUnknownSync(
  CanvasExportHistory,
  STRICT_DECODE_OPTIONS,
);

/**
 * The destination was called but the journal could not take the record, so a
 * restart would not replay this export. The outcome is returned so the person
 * still sees what the destination did.
 */
export const CanvasExportUnrecorded = Schema.Struct({
  kind: Schema.Literal("unrecorded"),
  outcome: CanvasExportDelivery,
  message: CanvasExportMessage,
});
export type CanvasExportUnrecorded = typeof CanvasExportUnrecorded.Type;

export const CanvasExportDecideResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("exported"),
    record: CanvasExportRecorded,
  }),
  CanvasExportUnrecorded,
  CanvasExportDenied,
  CanvasExportRefusal,
]);
export type CanvasExportDecideResult = typeof CanvasExportDecideResult.Type;

/**
 * The person's own answer to an unconfirmed-export notice: they checked the
 * destination and want the notice gone without exporting again. Journaled,
 * and accepted only from a window on this computer.
 */
export const CanvasExportNoticeDismissRequest = Schema.Struct({
  schemaVersion: CanvasExportSchemaVersion,
  kind: Schema.Literal("canvas-export-notice-dismiss"),
  canvasId: CanvasId,
  exportId: CanvasExportRecordId,
});
export type CanvasExportNoticeDismissRequest = typeof CanvasExportNoticeDismissRequest.Type;

export const CanvasExportNoticeDismissResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("dismissed"),
    exportId: CanvasExportRecordId,
  }),
  CanvasExportRefusal,
]);
export type CanvasExportNoticeDismissResult = typeof CanvasExportNoticeDismissResult.Type;

/** The journal frame for a dismissal: the export's third and last event. */
export const CanvasExportNoticeDismissed = Schema.Struct({
  schemaVersion: CanvasExportSchemaVersion,
  kind: Schema.Literal("canvas-export-notice-dismissed"),
  exportId: CanvasExportRecordId,
  canvasId: CanvasId,
});
export type CanvasExportNoticeDismissed = typeof CanvasExportNoticeDismissed.Type;

export const decodeCanvasExportContribution = Schema.decodeUnknownSync(
  CanvasExportContribution,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasExportTargetOffer = Schema.decodeUnknownSync(
  CanvasExportTargetOffer,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasExportOfferList = Schema.decodeUnknownSync(
  CanvasExportOfferList,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasExportRenderedOutput = Schema.decodeUnknownSync(
  CanvasExportRenderedOutput,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasExportReceipt = Schema.decodeUnknownSync(
  CanvasExportReceipt,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasExportDelivery = Schema.decodeUnknownSync(
  CanvasExportDelivery,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasExportApprovalCard = Schema.decodeUnknownSync(
  CanvasExportApprovalCard,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasExportPrepareRequest = Schema.decodeUnknownSync(
  CanvasExportPrepareRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasExportPrepareResult = Schema.decodeUnknownSync(
  CanvasExportPrepareResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasExportDecideRequest = Schema.decodeUnknownSync(
  CanvasExportDecideRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasExportDecideResult = Schema.decodeUnknownSync(
  CanvasExportDecideResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasExportRecorded = Schema.decodeUnknownSync(
  CanvasExportRecorded,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasExportIntentRecorded = Schema.decodeUnknownSync(
  CanvasExportIntentRecorded,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasExportPayloadDigest = Schema.decodeUnknownSync(
  CanvasExportPayloadDigest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasHtmlFileRequest = Schema.decodeUnknownSync(
  CanvasHtmlFileRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasHtmlFileResult = Schema.decodeUnknownSync(
  CanvasHtmlFileResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasExportNoticeDismissRequest = Schema.decodeUnknownSync(
  CanvasExportNoticeDismissRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasExportNoticeDismissResult = Schema.decodeUnknownSync(
  CanvasExportNoticeDismissResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasExportNoticeDismissed = Schema.decodeUnknownSync(
  CanvasExportNoticeDismissed,
  STRICT_DECODE_OPTIONS,
);
