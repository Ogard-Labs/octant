import { Schema } from "effect";
import { NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { CanvasId, CanvasVersionId } from "./canvas";
import {
  CANVAS_EXPORT_BODY_MAX_BYTES,
  CanvasExportLinkExpiry,
  CanvasExportLinkPassword,
} from "./canvasExport";
import {
  CANVAS_SHARE_FINISHED_DOCUMENT_SCHEMA_VERSION,
  CANVAS_SHARE_IMAGES_MAX_BYTES,
  CANVAS_SHARE_IMAGES_SCHEMA_VERSION,
  CanvasShareDocumentSetup,
  CANVAS_SHARE_MAX_IMAGES,
  CanvasShareSchemaVersion,
  CanvasShareImage,
  CanvasStaticExportBlock,
  canvasShareImagesAreConsistent,
  canvasShareLookIsAdmitted,
  canvasShareDeckKitIsAdmitted,
  CANVAS_SHARE_DECK_KIT_REQUIREMENT,
  canvasShareRunningKitIsAdmitted,
  CANVAS_SHARE_RUNNING_KIT_REQUIREMENT,
  canvasShareReactPrototypesIsAdmitted,
  CANVAS_SHARE_REACT_PROTOTYPES_REQUIREMENT,
  canvasShareWhiteboardIsAdmitted,
  CANVAS_SHARE_WHITEBOARD_REQUIREMENT,
  canvasShareDesignDataIsAdmitted,
  CANVAS_SHARE_DESIGN_DATA_REQUIREMENT,
  canvasShareChangeChartsIsAdmitted,
  CANVAS_SHARE_CHANGE_CHARTS_REQUIREMENT,
  canvasShareChartStoriesIsAdmitted,
  CANVAS_SHARE_CHART_STORY_REQUIREMENT,
  canvasShareSheetSummariesIsAdmitted,
  CANVAS_SHARE_SHEET_SUMMARIES_REQUIREMENT,
  canvasShareWhiteboardImagesIsAdmitted,
  CANVAS_SHARE_WHITEBOARD_IMAGES_REQUIREMENT,
  canvasShareDeckBuildsIsAdmitted,
  CANVAS_SHARE_DECK_BUILDS_REQUIREMENT,
  canvasShareRunningSlidesIsAdmitted,
  CANVAS_SHARE_RUNNING_SLIDES_REQUIREMENT,
  canvasShareRevealKitIsAdmitted,
  CANVAS_SHARE_REVEAL_KIT_REQUIREMENT,
  canvasShareJsxScriptIsAdmitted,
  CANVAS_SHARE_JSX_SCRIPT_REQUIREMENT,
  canvasShareSheetCellFormatsIsAdmitted,
  CANVAS_SHARE_SHEET_CELL_FORMATS_REQUIREMENT,
  canvasShareBlockCarriesSheetRows,
  isCanvasShareSafeText,
} from "./canvasShare";
import { CanvasDesignBrand } from "./canvasBrand";
import { AggregateVersion, UtcTimestamp } from "./events";

// A public link is a Canvas published to the public Canvas share service. The
// host sends the share filter's blocks with no host, Project, thread, or source
// identity; the service stores them, can read them, and draws them for anyone
// holding the link. These are the wire shapes between the host and the
// service, and the host's own record of each link. Rules live in
// docs/design/canvas-public-links.md.

/** Version of the host-to-service wire. The service refuses any other. */
export const CANVAS_PUBLIC_SHARE_WIRE_VERSION = 1 as const;
export const CanvasPublicShareWireVersion = Schema.Literal(CANVAS_PUBLIC_SHARE_WIRE_VERSION);

/** The payload budget: the export body budget, measured over the JSON the host sends. */
export const CANVAS_PUBLIC_SHARE_MAX_DOCUMENT_BYTES = CANVAS_EXPORT_BODY_MAX_BYTES;
/**
 * Room a request body has for a share's images on top of the document: the
 * image budget as base64 plus each image's JSON fields. The document budget
 * stays the text the approval card shows whole.
 */
export const CANVAS_PUBLIC_SHARE_MAX_IMAGES_BODY_BYTES =
  Math.ceil(CANVAS_SHARE_IMAGES_MAX_BYTES / 3) * 4 + CANVAS_SHARE_MAX_IMAGES * 256;
export const CANVAS_PUBLIC_SHARE_SUMMARY_MAX_CHARS = 200;
export const CANVAS_PUBLIC_SHARE_REPORT_DETAIL_MAX_CHARS = 1_000;
/** Revoked and expired links answer 410 for this long, then 404. */
export const CANVAS_PUBLIC_SHARE_TOMBSTONE_DAYS = 90;

/**
 * How many links an account may have at once, on a refusal because it has them.
 * A code of its own would be one that a host from before cannot read.
 */
export const CANVAS_PUBLIC_SHARE_MOST_LINKS_HEADER = "octant-share-most-links";

/** Opaque 128-bit id as 22 characters of URL-safe base64. */
export const CanvasPublicShareId = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[A-Za-z0-9_-]{22}$/)),
  Schema.brand("CanvasPublicShareId"),
);
export type CanvasPublicShareId = typeof CanvasPublicShareId.Type;

/** 32 random bytes as URL-safe base64, held by the host and hashed by the service. */
export const CanvasPublicShareOwnerSecret = Schema.String.pipe(
  Schema.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/)),
  Schema.brand("CanvasPublicShareOwnerSecret"),
);
export type CanvasPublicShareOwnerSecret = typeof CanvasPublicShareOwnerSecret.Type;

const safeText = (maximum: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(maximum),
    Schema.makeFilter((value) => isCanvasShareSafeText(value), {
      message: "Public share text must not contain a secret or a file path.",
    }),
  );

/**
 * A service or link address: https, or http only on a loopback host so a
 * self-hosted service can be tried on one computer. No credentials, no
 * fragment.
 */
export const CanvasPublicShareServiceUrl = Schema.String.check(
  Schema.isMaxLength(2_048),
  Schema.makeFilter(
    (value) => {
      try {
        const parsed = new URL(value);
        if (parsed.username !== "" || parsed.password !== "" || parsed.hash !== "") return false;
        if (parsed.protocol === "https:") return true;
        return (
          parsed.protocol === "http:" &&
          (parsed.hostname === "127.0.0.1" ||
            parsed.hostname === "localhost" ||
            parsed.hostname === "[::1]")
        );
      } catch {
        return false;
      }
    },
    {
      message:
        "A public share service address is https, or http on this computer's loopback address.",
    },
  ),
);
export type CanvasPublicShareServiceUrl = typeof CanvasPublicShareServiceUrl.Type;

/**
 * A configured service address, or the empty string when none is set. A host
 * starts with no address, and publishing is refused until the person sets one
 * they run or trust, or takes the one beside their Octant Connect. Link
 * records keep the strict URL, because a link only exists after a publish.
 */
export const CanvasPublicLinkServiceAddress = Schema.Union([
  CanvasPublicShareServiceUrl,
  Schema.Literal(""),
]);
export type CanvasPublicLinkServiceAddress = typeof CanvasPublicLinkServiceAddress.Type;

/**
 * What leaves the host: the shared blocks and what a page and a link preview
 * need, and nothing that names the host, its Project, the thread, the Canvas,
 * or a source. The blocks are the share filter's union, so an action block or
 * a future kind fails here as it does in a snapshot.
 */
export const CanvasPublicShareDocument = Schema.Struct({
  schemaVersion: CanvasPublicShareWireVersion,
  kind: Schema.Literal("canvas-public-share-document"),
  /**
   * The share schema the blocks are written in. A host always publishes the
   * current version; every earlier one stays readable, because a service
   * redeployed with a newer version still holds links published under an
   * older one, which must keep opening until they expire.
   */
  shareSchemaVersion: CanvasShareSchemaVersion,
  title: safeText(256),
  /** The first reading text, shortened, for link previews. */
  summary: Schema.optional(safeText(CANVAS_PUBLIC_SHARE_SUMMARY_MAX_CHARS)),
  publishedAt: UtcTimestamp,
  blocks: Schema.Array(CanvasStaticExportBlock).check(Schema.isMaxLength(128)),
  /**
   * The images the blocks display (maintainer decision, 2026-11-22).
   * They count against the share image budget, not the document budget, which
   * is the text the approval card shows whole.
   */
  images: Schema.optional(
    Schema.Array(CanvasShareImage).check(Schema.isMaxLength(CANVAS_SHARE_MAX_IMAGES)),
  ),
  /**
   * The Canvas's look, from share version 22: brand tokens the service checks
   * with the same rule and writes into a stylesheet of its own for the share.
   */
  look: Schema.optional(CanvasDesignBrand),
  /** The document's header, figures, and notes, from share version 25. */
  document: Schema.optional(CanvasShareDocumentSetup),
}).check(
  Schema.makeFilter(
    (document) =>
      document.shareSchemaVersion >= CANVAS_SHARE_IMAGES_SCHEMA_VERSION ||
      document.images === undefined,
    { message: "Shared images require artifact share version 18." },
  ),
  Schema.makeFilter(
    (document) => canvasShareLookIsAdmitted(document, document.shareSchemaVersion),
    {
      message:
        "A share's look must name its scheme, and a look or a brand that names its scheme or a bundled face requires artifact share version 22.",
    },
  ),
  Schema.makeFilter(
    (document) => canvasShareDeckKitIsAdmitted(document.blocks, document.shareSchemaVersion),
    { message: CANVAS_SHARE_DECK_KIT_REQUIREMENT },
  ),
  Schema.makeFilter(
    (document) => canvasShareRunningKitIsAdmitted(document.blocks, document.shareSchemaVersion),
    { message: CANVAS_SHARE_RUNNING_KIT_REQUIREMENT },
  ),
  Schema.makeFilter(
    (document) =>
      document.shareSchemaVersion >= CANVAS_SHARE_FINISHED_DOCUMENT_SCHEMA_VERSION ||
      document.document === undefined,
    { message: "A shared document header, figures, or notes require artifact share version 25." },
  ),
  Schema.makeFilter(
    (document) =>
      canvasShareReactPrototypesIsAdmitted(document.blocks, document.shareSchemaVersion),
    { message: CANVAS_SHARE_REACT_PROTOTYPES_REQUIREMENT },
  ),
  Schema.makeFilter(
    (document) => canvasShareWhiteboardIsAdmitted(document.blocks, document.shareSchemaVersion),
    { message: CANVAS_SHARE_WHITEBOARD_REQUIREMENT },
  ),
  Schema.makeFilter(
    (document) => canvasShareDesignDataIsAdmitted(document.blocks, document.shareSchemaVersion),
    { message: CANVAS_SHARE_DESIGN_DATA_REQUIREMENT },
  ),
  Schema.makeFilter(
    (document) => canvasShareChangeChartsIsAdmitted(document.blocks, document.shareSchemaVersion),
    { message: CANVAS_SHARE_CHANGE_CHARTS_REQUIREMENT },
  ),
  Schema.makeFilter(
    (document) => canvasShareChartStoriesIsAdmitted(document.blocks, document.shareSchemaVersion),
    { message: CANVAS_SHARE_CHART_STORY_REQUIREMENT },
  ),
  Schema.makeFilter(
    (document) => canvasShareSheetSummariesIsAdmitted(document.blocks, document.shareSchemaVersion),
    { message: CANVAS_SHARE_SHEET_SUMMARIES_REQUIREMENT },
  ),
  Schema.makeFilter(
    (document) =>
      canvasShareWhiteboardImagesIsAdmitted(document.blocks, document.shareSchemaVersion),
    { message: CANVAS_SHARE_WHITEBOARD_IMAGES_REQUIREMENT },
  ),
  Schema.makeFilter(
    (document) => canvasShareDeckBuildsIsAdmitted(document.blocks, document.shareSchemaVersion),
    { message: CANVAS_SHARE_DECK_BUILDS_REQUIREMENT },
  ),
  Schema.makeFilter(
    (document) => canvasShareRunningSlidesIsAdmitted(document.blocks, document.shareSchemaVersion),
    { message: CANVAS_SHARE_RUNNING_SLIDES_REQUIREMENT },
  ),
  Schema.makeFilter(
    (document) => canvasShareRevealKitIsAdmitted(document.blocks, document.shareSchemaVersion),
    { message: CANVAS_SHARE_REVEAL_KIT_REQUIREMENT },
  ),
  Schema.makeFilter(
    (document) => canvasShareJsxScriptIsAdmitted(document.blocks, document.shareSchemaVersion),
    { message: CANVAS_SHARE_JSX_SCRIPT_REQUIREMENT },
  ),
  Schema.makeFilter(
    (document) =>
      canvasShareSheetCellFormatsIsAdmitted(document.blocks, document.shareSchemaVersion),
    { message: CANVAS_SHARE_SHEET_CELL_FORMATS_REQUIREMENT },
  ),
  // The link runs no script, so nothing on it could set a filter: it draws a
  // dashboard as its author left it, and carries none.
  Schema.makeFilter(
    (document) =>
      document.blocks.every((block) => block.kind !== "dashboard" || block.filters === undefined),
    { message: "A public link draws a dashboard unfiltered and carries no filters." },
  ),
  // Nothing on the link runs to open them, so the rows behind a metric or
  // table stay with the snapshot; the link writes the reading itself.
  Schema.makeFilter((document) => !document.blocks.some(canvasShareBlockCarriesSheetRows), {
    message: "A public link carries no rows behind a reading.",
  }),
  Schema.makeFilter((document) => canvasShareImagesAreConsistent(document), {
    message:
      "A share's images must each be named by a block, match their length, and fit the image budget.",
  }),
);
export type CanvasPublicShareDocument = typeof CanvasPublicShareDocument.Type;

/**
 * The bytes a document counts against the document budget: its JSON without
 * the images, which count against the image budget instead.
 */
export function canvasPublicShareDocumentTextBytes(
  document: Pick<CanvasPublicShareDocument, "images">,
): number {
  const { images: _images, ...text } = document;
  return new TextEncoder().encode(JSON.stringify(text)).byteLength;
}

/** `POST /api/v1/shares` */
export const CanvasPublicShareCreateRequest = Schema.Struct({
  schemaVersion: CanvasPublicShareWireVersion,
  kind: Schema.Literal("canvas-public-share-create"),
  document: CanvasPublicShareDocument,
  expiry: CanvasExportLinkExpiry,
  password: Schema.optional(CanvasExportLinkPassword),
});
export type CanvasPublicShareCreateRequest = typeof CanvasPublicShareCreateRequest.Type;

/** A host commits the owner proof and withdrawal intent before sending a document. */
export const CanvasPublicShareOwnedCreateRequest = Schema.Struct({
  schemaVersion: CanvasPublicShareWireVersion,
  kind: Schema.Literal("canvas-public-share-owned-create"),
  shareId: CanvasPublicShareId,
  ownerSecret: CanvasPublicShareOwnerSecret,
  document: CanvasPublicShareDocument,
  expiry: CanvasExportLinkExpiry,
  password: Schema.optional(CanvasExportLinkPassword),
});
export type CanvasPublicShareOwnedCreateRequest = typeof CanvasPublicShareOwnedCreateRequest.Type;
export const CanvasPublicShareIncomingCreateRequest = Schema.Union([
  CanvasPublicShareCreateRequest,
  CanvasPublicShareOwnedCreateRequest,
]);
export const decodeCanvasPublicShareIncomingCreateRequest = Schema.decodeUnknownSync(
  CanvasPublicShareIncomingCreateRequest,
  STRICT_DECODE_OPTIONS,
);

const expiresAt = Schema.NullOr(UtcTimestamp);

export const CanvasPublicShareCreated = Schema.Struct({
  schemaVersion: CanvasPublicShareWireVersion,
  kind: Schema.Literal("canvas-public-share-created"),
  shareId: CanvasPublicShareId,
  url: CanvasPublicShareServiceUrl,
  ownerSecret: CanvasPublicShareOwnerSecret,
  expiresAt,
});
export type CanvasPublicShareCreated = typeof CanvasPublicShareCreated.Type;

/**
 * `PUT /api/v1/shares/<id>` with the owner secret. An absent password keeps
 * the link's existing one; an update never removes a password.
 */
export const CanvasPublicShareUpdateRequest = Schema.Struct({
  schemaVersion: CanvasPublicShareWireVersion,
  kind: Schema.Literal("canvas-public-share-update"),
  document: CanvasPublicShareDocument,
  expiry: CanvasExportLinkExpiry,
  password: Schema.optional(CanvasExportLinkPassword),
});
export type CanvasPublicShareUpdateRequest = typeof CanvasPublicShareUpdateRequest.Type;

export const CanvasPublicShareUpdated = Schema.Struct({
  schemaVersion: CanvasPublicShareWireVersion,
  kind: Schema.Literal("canvas-public-share-updated"),
  shareId: CanvasPublicShareId,
  url: CanvasPublicShareServiceUrl,
  expiresAt,
  updatedAt: UtcTimestamp,
  passwordProtected: Schema.Boolean,
});
export type CanvasPublicShareUpdated = typeof CanvasPublicShareUpdated.Type;

/** `DELETE /api/v1/shares/<id>` with the owner secret. */
export const CanvasPublicShareRevoked = Schema.Struct({
  schemaVersion: CanvasPublicShareWireVersion,
  kind: Schema.Literal("canvas-public-share-revoked"),
  shareId: CanvasPublicShareId,
});
export type CanvasPublicShareRevoked = typeof CanvasPublicShareRevoked.Type;

/** `GET /api/v1/shares/<id>` with the owner secret. */
export const CanvasPublicShareStatus = Schema.Struct({
  schemaVersion: CanvasPublicShareWireVersion,
  kind: Schema.Literal("canvas-public-share-status"),
  shareId: CanvasPublicShareId,
  url: CanvasPublicShareServiceUrl,
  createdAt: UtcTimestamp,
  updatedAt: UtcTimestamp,
  expiresAt,
  passwordProtected: Schema.Boolean,
  byteLength: NonNegativeInt,
  /** An aggregate count; the service keeps nothing about who viewed. */
  viewCount: NonNegativeInt,
});
export type CanvasPublicShareStatus = typeof CanvasPublicShareStatus.Type;

export const CanvasPublicShareReportReason = Schema.Literals([
  "spam",
  "phishing",
  "malware",
  "illegal",
  "harassment",
  "privacy",
  "other",
]);
export type CanvasPublicShareReportReason = typeof CanvasPublicShareReportReason.Type;

/** `POST /api/v1/shares/<id>/reports`. Stored without the reporter's address. */
export const CanvasPublicShareReport = Schema.Struct({
  schemaVersion: CanvasPublicShareWireVersion,
  kind: Schema.Literal("canvas-public-share-report"),
  reason: CanvasPublicShareReportReason,
  detail: Schema.optional(
    Schema.String.check(Schema.isMaxLength(CANVAS_PUBLIC_SHARE_REPORT_DETAIL_MAX_CHARS)),
  ),
});
export type CanvasPublicShareReport = typeof CanvasPublicShareReport.Type;

export const CanvasPublicShareRefusalCode = Schema.Literals([
  "malformed",
  "conflict",
  "too-large",
  "unauthorized",
  "not-found",
  "gone",
  "rate-limited",
  "unavailable",
]);
export type CanvasPublicShareRefusalCode = typeof CanvasPublicShareRefusalCode.Type;

export const CanvasPublicShareRefusal = Schema.Struct({
  schemaVersion: CanvasPublicShareWireVersion,
  kind: Schema.Literal("canvas-public-share-refused"),
  code: CanvasPublicShareRefusalCode,
  message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
});
export type CanvasPublicShareRefusal = typeof CanvasPublicShareRefusal.Type;

// ---------------------------------------------------------------------------
// The host's side: Settings, the record of each link, and its routes.
// ---------------------------------------------------------------------------

/** Settings › Computers & devices › Public links. Off until the person turns it on. */
export const CanvasPublicLinkSettings = Schema.Struct({
  kind: Schema.Literal("canvas-public-link-settings"),
  enabled: Schema.Boolean,
  serviceUrl: CanvasPublicLinkServiceAddress,
  version: AggregateVersion,
  updatedAt: Schema.optional(UtcTimestamp),
});
export type CanvasPublicLinkSettings = typeof CanvasPublicLinkSettings.Type;

/** A person changed the switch or the service address, from the version they read. */
export const CanvasPublicLinkSettingsCommand = Schema.Struct({
  schemaVersion: CanvasPublicShareWireVersion,
  kind: Schema.Literal("set-canvas-public-link-settings"),
  enabled: Schema.Boolean,
  serviceUrl: CanvasPublicLinkServiceAddress,
  expectedVersion: AggregateVersion,
});
export type CanvasPublicLinkSettingsCommand = typeof CanvasPublicLinkSettingsCommand.Type;

export const CanvasPublicLinkSettingsResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("canvas-public-link-settings"),
    settings: CanvasPublicLinkSettings,
  }),
  Schema.Struct({
    kind: Schema.Literal("canvas-public-link-settings-refused"),
    reason: Schema.Literals(["malformed", "stale-version", "unauthorized", "unavailable"]),
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type CanvasPublicLinkSettingsResult = typeof CanvasPublicLinkSettingsResult.Type;

export const CanvasPublicShareRecordStatus = Schema.Literals([
  "active",
  "expired",
  "revoking",
  "revoked",
]);
export type CanvasPublicShareRecordStatus = typeof CanvasPublicShareRecordStatus.Type;

/**
 * The host's record of one link. The owner secret is not here: it lives in
 * the credential broker under `credentialRef` and never reaches a window.
 */
export const CanvasPublicShareRecord = Schema.Struct({
  publicShareId: CanvasPublicShareId,
  canvasId: CanvasId,
  url: CanvasPublicShareServiceUrl,
  serviceUrl: CanvasPublicShareServiceUrl,
  versionId: CanvasVersionId,
  sequence: PositiveInt,
  publishedAt: UtcTimestamp,
  updatedAt: UtcTimestamp,
  expiresAt,
  passwordProtected: Schema.Boolean,
  status: CanvasPublicShareRecordStatus,
  revokedAt: Schema.optional(UtcTimestamp),
});
export type CanvasPublicShareRecord = typeof CanvasPublicShareRecord.Type;

/** What a window is shown for one Canvas. */
export const CanvasPublicShareList = Schema.Struct({
  schemaVersion: CanvasPublicShareWireVersion,
  kind: Schema.Literal("canvas-public-share-list"),
  canvasId: CanvasId,
  enabled: Schema.Boolean,
  serviceUrl: CanvasPublicLinkServiceAddress,
  shares: Schema.Array(CanvasPublicShareRecord).check(Schema.isMaxLength(64)),
});
export type CanvasPublicShareList = typeof CanvasPublicShareList.Type;

export const CanvasPublicShareRevokeRequest = Schema.Struct({
  schemaVersion: CanvasPublicShareWireVersion,
  kind: Schema.Literal("canvas-public-share-revoke"),
  canvasId: CanvasId,
  publicShareId: CanvasPublicShareId,
});
export type CanvasPublicShareRevokeRequest = typeof CanvasPublicShareRevokeRequest.Type;

export const CanvasPublicShareRevokeResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("revoked"),
    share: CanvasPublicShareRecord,
  }),
  Schema.Struct({
    kind: Schema.Literal("revoking"),
    share: CanvasPublicShareRecord,
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
  Schema.Struct({
    kind: Schema.Literal("refused"),
    code: Schema.Literals(["unauthorized", "not-found", "malformed"]),
    message: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(512)),
  }),
]);
export type CanvasPublicShareRevokeResult = typeof CanvasPublicShareRevokeResult.Type;

// Journal payloads. A record event names its Canvas, so purging the Canvas
// erases it; a pending revocation names only the link, so it outlives the
// Canvas until the service confirms the link is gone.

export const CANVAS_PUBLIC_SHARE_AGGREGATE_TYPE = "canvas-public-share";
export const CANVAS_PUBLIC_SHARE_PUBLISHED = "canvas.public-share-published@1";
export const CANVAS_PUBLIC_SHARE_UPDATED = "canvas.public-share-updated@1";
export const CANVAS_PUBLIC_SHARE_REVOKED = "canvas.public-share-revoked@1";
export const CANVAS_PUBLIC_SHARE_EXPIRED = "canvas.public-share-expired@1";
export const CANVAS_PUBLIC_SHARE_REVOCATION_AGGREGATE_TYPE = "canvas-public-share-revocation";
export const CANVAS_PUBLIC_SHARE_PUBLICATION_PENDING = "canvas.public-share-publication-pending@1";
export const CANVAS_PUBLIC_SHARE_REVOCATION_PENDING = "canvas.public-share-revocation-pending@1";
export const CANVAS_PUBLIC_SHARE_REVOCATION_SETTLED = "canvas.public-share-revocation-settled@1";
export const CANVAS_PUBLIC_LINK_SETTINGS_AGGREGATE_TYPE = "canvas-public-link-settings";
export const CANVAS_PUBLIC_LINK_SETTINGS_CHANGED = "canvas.public-link-settings-changed@1";

/** A lowercase UUID naming the owner secret in the credential broker. */
export const CanvasPublicShareCredentialRef = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
);

export const CanvasPublicSharePublished = Schema.Struct({
  record: CanvasPublicShareRecord,
  credentialRef: CanvasPublicShareCredentialRef,
});
export type CanvasPublicSharePublished = typeof CanvasPublicSharePublished.Type;

export const CanvasPublicShareRecordUpdated = Schema.Struct({
  record: CanvasPublicShareRecord,
});
export type CanvasPublicShareRecordUpdated = typeof CanvasPublicShareRecordUpdated.Type;

export const CanvasPublicShareRecordRevoked = Schema.Struct({
  publicShareId: CanvasPublicShareId,
  canvasId: CanvasId,
  revokedAt: UtcTimestamp,
});
export type CanvasPublicShareRecordRevoked = typeof CanvasPublicShareRecordRevoked.Type;

/** The host settled a link past its expiry: the owner secret is already deleted. */
export const CanvasPublicShareRecordExpired = Schema.Struct({
  publicShareId: CanvasPublicShareId,
  canvasId: CanvasId,
  expiredAt: UtcTimestamp,
});
export type CanvasPublicShareRecordExpired = typeof CanvasPublicShareRecordExpired.Type;

export const CanvasPublicShareRevocationPending = Schema.Struct({
  publicShareId: CanvasPublicShareId,
  serviceUrl: CanvasPublicShareServiceUrl,
  credentialRef: CanvasPublicShareCredentialRef,
});
export type CanvasPublicShareRevocationPending = typeof CanvasPublicShareRevocationPending.Type;

export const CanvasPublicShareRevocationSettled = Schema.Struct({
  publicShareId: CanvasPublicShareId,
});
export type CanvasPublicShareRevocationSettled = typeof CanvasPublicShareRevocationSettled.Type;

export const CanvasPublicLinkSettingsChanged = Schema.Struct({
  enabled: Schema.Boolean,
  serviceUrl: CanvasPublicLinkServiceAddress,
});
export type CanvasPublicLinkSettingsChanged = typeof CanvasPublicLinkSettingsChanged.Type;

export const decodeCanvasPublicShareDocument = Schema.decodeUnknownSync(
  CanvasPublicShareDocument,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicShareCreateRequest = Schema.decodeUnknownSync(
  CanvasPublicShareCreateRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicShareCreated = Schema.decodeUnknownSync(
  CanvasPublicShareCreated,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicShareUpdateRequest = Schema.decodeUnknownSync(
  CanvasPublicShareUpdateRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicShareUpdated = Schema.decodeUnknownSync(
  CanvasPublicShareUpdated,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicShareRevoked = Schema.decodeUnknownSync(
  CanvasPublicShareRevoked,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicShareStatus = Schema.decodeUnknownSync(
  CanvasPublicShareStatus,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicShareReport = Schema.decodeUnknownSync(
  CanvasPublicShareReport,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicShareRefusal = Schema.decodeUnknownSync(
  CanvasPublicShareRefusal,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicShareId = Schema.decodeUnknownSync(
  CanvasPublicShareId,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicShareOwnerSecret = Schema.decodeUnknownSync(
  CanvasPublicShareOwnerSecret,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicShareServiceUrl = Schema.decodeUnknownSync(
  CanvasPublicShareServiceUrl,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicLinkSettings = Schema.decodeUnknownSync(
  CanvasPublicLinkSettings,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicLinkSettingsCommand = Schema.decodeUnknownSync(
  CanvasPublicLinkSettingsCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicLinkSettingsResult = Schema.decodeUnknownSync(
  CanvasPublicLinkSettingsResult,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicShareRecord = Schema.decodeUnknownSync(
  CanvasPublicShareRecord,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicShareList = Schema.decodeUnknownSync(
  CanvasPublicShareList,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicShareRevokeRequest = Schema.decodeUnknownSync(
  CanvasPublicShareRevokeRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeCanvasPublicShareRevokeResult = Schema.decodeUnknownSync(
  CanvasPublicShareRevokeResult,
  STRICT_DECODE_OPTIONS,
);
