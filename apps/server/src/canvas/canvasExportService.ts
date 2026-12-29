import { createHash } from "node:crypto";
import {
  canvasImageBlockAssets,
  type CanvasBlock,
  type CanvasBlockId,
  type CanvasDefinition,
  type CanvasDesignAssetResolution,
  type CanvasDesignBlock,
  type CanvasDesignFontFaceResolution,
  type CanvasId,
  type CanvasProvenance,
  type CanvasVersionId,
} from "@octant/contracts/canvas";
import {
  CANVAS_EXPORT_APPROVAL_TTL_MS,
  CANVAS_EXPORT_MAX_PENDING_PER_CANVAS,
  CANVAS_EXPORT_PICTURES_MAX_BYTES,
  canvasExportBodyByteLength,
  decodeCanvasExportApprovalCard,
  decodeCanvasExportDecideResult,
  decodeCanvasExportDelivery,
  decodeCanvasExportHistory,
  type CanvasExportHistory,
  decodeCanvasExportOfferList,
  decodeCanvasExportPayloadDigest,
  decodeCanvasExportPrepareResult,
  decodeCanvasExportIntentRecorded,
  decodeCanvasExportRecorded,
  decodeCanvasExportRenderedOutput,
  CANVAS_EXPORT_UNCONFIRMED_NOTICE_MAX,
  isCanvasExportImplementedFormat,
  isCanvasExportPictureFormat,
  CanvasExportApprovalId,
  CanvasExportRecordId,
  type CanvasExportApprovalCard,
  type CanvasExportChosenFrames,
  type CanvasExportDecideResult,
  type CanvasExportDelivery,
  type CanvasExportFrameTheme,
  type CanvasExportOfferList,
  type CanvasExportTargetOffer,
  type CanvasExportPictureFormat,
  type CanvasExportRecorded,
  type CanvasExportNoticeDismissResult,
  type CanvasExportUnconfirmedNotice,
  type CanvasExportPrepareRequest,
  type CanvasExportPrepareResult,
  type CanvasExportRefusal,
  type CanvasExportRenderedOutput,
  type CanvasExportTargetId,
  type CanvasExportTextFormat,
  type CanvasExportLinkChoice,
  type CanvasExportVisibility,
  CANVAS_EXPORT_BODY_MAX_BYTES,
  CANVAS_HTML_FILE_IMAGES_MAX_BYTES,
} from "@octant/contracts/canvas-export";
import type { CanvasPublicShareDocument } from "@octant/contracts/canvas-public-share";
import {
  buildCanvasPublicShareDocument,
  canvasDeckExportText,
  canvasEditableDeck,
  canvasEditableSlidePreview,
  canvasShareActiveBlocks,
  canvasShareImageKey,
  CanvasSharePolicyRejected,
  type CanvasShareResolvedImages,
  type CanvasShareSlideStillSource,
} from "@octant/domain";
import type { CanvasShareImage } from "@octant/contracts/canvas-share";
import type {
  CanvasExportDestination,
  CanvasExportTarget,
} from "@octant/plugin-host/ports/canvas-export";
import {
  offerCanvasExportTargets,
  type CanvasExportActivationFacts,
} from "@octant/plugin-host/canvas-export-contributions";
import type { EventActor, UtcTimestamp } from "@octant/contracts";
import {
  buildCanvasDeckPptx,
  CANVAS_DECK_SLIDE_SIZE,
  canvasDesignPageData,
  canvasDeckSlideBlocks,
  canvasDeckSlideTitle,
  canvasExportPictureFileNames,
  defaultWorkspaceFrameTheme,
  referencedBundledDesignFonts,
  type DesignFrameThemeValues,
} from "@octant/domain";
import { canvasLookFrameTheme } from "@octant/domain/canvas-design-system-policy";
import { Schema } from "effect";
import { CanvasExportHistoryProjection } from "./canvasExportHistory";
import { renderCanvasEditablePowerPoint } from "./canvasEditableExport";
import { renderArtifactDocument, type ArtifactDocumentRender } from "./artifactDocumentRender";
import type { CanvasDesignFontResolutionTarget } from "./canvasFontCatalogService";
import type { CanvasDesignAssetVersionContext } from "./canvasDesignAssets";
import {
  CanvasExportImages,
  designAssetsReferencedBy,
  renderCanvasDesignExportFrames,
  renderCanvasDesignPage,
} from "./canvasDesignPage";
import { loadCanvasJsxTransform, transformCanvasJsx } from "./canvasDesignJsx";
import { CanvasExportEventStore } from "./canvasExportEventStore";
import type {
  CanvasExportPictureFrame,
  CanvasExportPictureRequest,
  CanvasExportRenderer,
  CanvasPreviewDesignPage,
} from "./canvasPreviewRenderer";
import { FOLDER_EXPORT_TARGET_ID, FolderCopyDestination } from "./folderExportTarget";
import { PUBLIC_LINK_EXPORT_TARGET_ID, PublicLinkDestination } from "./publicLinkExportTarget";

/**
 * Server-owned Canvas export.
 *
 * A destination is reached only through the export port, and
 * only after the person approves the rendered payload and that destination.
 * Preparing an approval may describe the destination offline, but never
 * invokes exportDocument or journals an export. Denying one does neither. The journal records the completed export
 * so a restart can replay it.
 */
export interface CanvasExportTargetBinding {
  readonly facts: CanvasExportActivationFacts;
  readonly target: CanvasExportTarget;
}

export interface CanvasExportDocument {
  readonly canvasId: CanvasId;
  readonly versionId: CanvasVersionId;
  readonly sequence: number;
  /** Needed for the selected version's editable Office file. */
  readonly createdAt?: UtcTimestamp;
  readonly title: string;
  readonly blocks: ReadonlyArray<CanvasBlock>;
  /**
   * The whole definition, which a picture of the document is drawn from with
   * the thread's own renderer. A loader that hands over the blocks alone can
   * still export text and a design's frames.
   */
  readonly definition?: CanvasDefinition;
}

export interface CanvasExportServiceOptions {
  readonly load: (
    canvasId: CanvasId,
    versionId?: CanvasVersionId,
  ) => CanvasExportDocument | undefined;
  /**
   * The destinations offered for one Canvas. Facts are per Canvas: whether a
   * destination is connected can depend on where that Canvas's Project exports.
   */
  readonly targets: (canvasId: CanvasId) => ReadonlyArray<CanvasExportTargetBinding>;
  readonly eventStore: CanvasExportEventStore;
  readonly uuid: () => string;
  readonly clock: () => UtcTimestamp;
  /**
   * The host's own browser, which draws a picture export. Absent on a host
   * that has none, where a picture export is refused as a value.
   */
  readonly renderer?: CanvasExportRenderer;
  /**
   * The images a share document carries, resolved under the
   * version's provenance. Absent, a share document carries none.
   */
  readonly resolveShareImages?: (
    definition: CanvasDefinition,
    version?: CanvasShareImagesVersion,
  ) => Promise<CanvasShareResolvedImages>;
  /**
   * The images a block shows, resolved under the version's provenance, so a
   * picture of the document draws them as the thread does. Absent, they draw
   * as placeholders.
   */
  readonly resolveDesignAssets?: (
    block: Pick<CanvasDesignBlock, "blockId" | "assets">,
    provenance: CanvasProvenance,
    version?: CanvasDesignAssetVersionContext,
  ) => Promise<ReadonlyArray<CanvasDesignAssetResolution>>;
  /**
   * Verified WOFF2 font faces declared on a design block, resolved under the
   * version's provenance so HTML, PNG, and PDF exports match Studio typography.
   */
  readonly resolveDesignFonts?: (
    block: CanvasDesignFontResolutionTarget,
    provenance: CanvasProvenance | undefined,
    version: CanvasShareImagesVersion,
  ) => Promise<ReadonlyArray<CanvasDesignFontFaceResolution>>;
  /**
   * Whether the thread owning this Canvas is currently in Plan mode. Plan is
   * read-only outside its own Canvas revisions, so export and publish stay
   * refused at both prepare and decide.
   */
  readonly planMode?: (document: CanvasExportDocument) => boolean;
}

/**
 * A held approval, or a tombstone for one already released. The tombstone
 * keeps a closed-or-evicted dialog answerable exactly once — as an `expired`
 * refusal — while dropping the payload it used to pin.
 */
type PendingExport =
  | {
      readonly released?: undefined;
      readonly canvasId: CanvasId;
      readonly card: CanvasExportPrepareResult & { readonly kind: "approval" };
      readonly output: CanvasExportRenderedOutput;
      /**
       * The destination the card named, if it named one. Passed back to the
       * target on approval, which is what lets it replace an existing file.
       */
      readonly confirmedDestination?: CanvasExportDestination;
      /** Instant past which answering this approval is an `expired` refusal. */
      readonly expiresAtMs: number;
    }
  | {
      readonly released: true;
      readonly canvasId: CanvasId;
    };

const decodeApprovalId = Schema.decodeUnknownSync(CanvasExportApprovalId);
const decodeRecordId = Schema.decodeUnknownSync(CanvasExportRecordId);

/**
 * The version that images and fonts are resolved for: what is kept with the
 * artifact of just that one is found by it, and the stills of a share's slides
 * that run script are drawn from its own pages.
 */
export interface CanvasShareImagesVersion {
  readonly canvasId: CanvasId;
  readonly versionId: CanvasVersionId;
}

/** A deck's slides drawn once for every reader who steps through them, or why not. */
type DrawnSlides =
  | { readonly kind: "drawn"; readonly pictures: ReadonlyArray<Uint8Array> }
  | { readonly kind: "unavailable"; readonly message: string };

/** How many decks' drawn slides the host keeps, so stepping through one draws it once. */
const SLIDE_PICTURE_DECKS_KEPT = 3;

const NO_SLIDE_BROWSER = "This computer has no browser to draw slides with.";
const BUSY_DRAWING_SLIDES = "This computer is drawing other pictures. Try again in a moment.";
const SLIDES_TOOK_TOO_LONG = "The browser took too long to draw this deck.";

function refused(code: CanvasExportRefusal["code"], message: string): CanvasExportRefusal {
  return { kind: "refused", code, message };
}

interface FramePictureInput {
  readonly canvasId: CanvasId;
  readonly versionId: CanvasVersionId;
  readonly blockId: string;
  readonly frameId: string;
  readonly frameTheme: CanvasExportFrameTheme | undefined;
}

type FramePictureResult =
  | { readonly kind: "picture"; readonly title: string; readonly bytes: Uint8Array }
  | CanvasExportRefusal;

export class CanvasExportService {
  readonly #load: CanvasExportServiceOptions["load"];
  readonly #targets: CanvasExportServiceOptions["targets"];
  readonly #eventStore: CanvasExportEventStore;
  readonly #uuid: () => string;
  readonly #clock: () => UtcTimestamp;
  readonly #renderer: CanvasExportRenderer | undefined;
  readonly #resolveShareImages: CanvasExportServiceOptions["resolveShareImages"];
  readonly #resolveDesignAssets: CanvasExportServiceOptions["resolveDesignAssets"];
  readonly #resolveDesignFonts: CanvasExportServiceOptions["resolveDesignFonts"];
  readonly #planMode: CanvasExportServiceOptions["planMode"];
  readonly #history = new CanvasExportHistoryProjection();
  readonly #pending = new Map<string, PendingExport>();
  /** Exports a restart cut off, per Canvas, oldest first; see `settleUnconfirmed`. */
  readonly #unconfirmed = new Map<string, CanvasExportRecorded[]>();
  /**
   * The decks whose slides were drawn most recently, newest last, each by
   * version, deck, and frame theme: one drawing serves every slide a reader
   * steps to. A version never changes, so a drawing goes stale only when more
   * of what the version shows comes from another computer (`redraw`).
   */
  readonly #slidePictures = new Map<string, DrawnSlides>();
  /**
   * The decks being drawn, by the same key: a reader who asks for one meets
   * its drawing rather than starting another, and a drawing stays here, not
   * among those kept, until it ends, so none is ever dropped while it runs.
   */
  readonly #drawingSlides = new Map<string, Promise<DrawnSlides>>();

  constructor(options: CanvasExportServiceOptions) {
    this.#load = options.load;
    this.#targets = options.targets;
    this.#eventStore = options.eventStore;
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    this.#renderer = options.renderer;
    this.#resolveShareImages = options.resolveShareImages;
    this.#resolveDesignAssets = options.resolveDesignAssets;
    this.#resolveDesignFonts = options.resolveDesignFonts;
    this.#planMode = options.planMode;
  }

  history(
    canvasId: CanvasId,
    scope: CanvasExportHistory["scope"],
  ): CanvasExportHistory | undefined {
    const current = this.#load(canvasId);
    if (current === undefined) return undefined;
    return decodeCanvasExportHistory({
      schemaVersion: 1,
      kind: "canvas-export-history",
      canvasId,
      scope,
      currentSequence: current.sequence,
      entries: this.#history.entries(canvasId, scope),
    });
  }

  async offers(
    canvasId: CanvasId,
    folderVersionId?: CanvasVersionId,
  ): Promise<CanvasExportOfferList | undefined> {
    const document = this.#load(canvasId, folderVersionId);
    if (
      document === undefined ||
      (folderVersionId !== undefined && document.versionId !== folderVersionId)
    )
      return undefined;
    // Availability only checks for the executable. Never start the browser to list formats.
    const pictures = (await this.#renderer?.available().catch(() => false)) === true;
    // Save a copy only offers the built-in folder, even if a publisher
    // is ready. Resolve duplicates before selecting that destination.
    const included = (target: { readonly targetId: CanvasExportTargetId }) =>
      folderVersionId === undefined || target.targetId === FOLDER_EXPORT_TARGET_ID;
    return decodeCanvasExportOfferList({
      schemaVersion: 1,
      kind: "canvas-export-offers",
      canvasId: document.canvasId,
      versionId: document.versionId,
      sequence: document.sequence,
      targets: offeredForDocument(
        offerCanvasExportTargets(
          this.#targets(canvasId).map((binding) => ({
            contribution: binding.target.contribution,
            facts: binding.facts,
          })),
        ),
        document,
        pictures,
      ).filter(included),
      unconfirmed: (this.#unconfirmed.get(String(canvasId)) ?? [])
        .filter(included)
        .slice(-CANVAS_EXPORT_UNCONFIRMED_NOTICE_MAX)
        .reverse()
        .map((record): CanvasExportUnconfirmedNotice => ({
          exportId: record.exportId,
          targetId: record.targetId,
          destinationLabel: record.destinationLabel,
          format: record.format,
          sequence: record.sequence,
        })),
    });
  }

  /**
   * Run once at startup, before any export is decided. An export whose intent
   * was journaled but whose outcome never was may or may not have reached its
   * destination. The host cannot read an arbitrary destination back, so it
   * records the export as unconfirmed rather than guessing, and never
   * delivers it again: a repeated publish could post twice. The Canvas keeps
   * showing the notice until dismissed or superseded by a receipt or newer notice.
   */
  settleUnconfirmed(actor: EventActor): void {
    const { records, unsettled, dismissed } = this.#eventStore.replayAll();
    const settled = [...records];
    for (const intent of unsettled) {
      const record = decodeCanvasExportRecorded({
        ...intent,
        kind: "canvas-export",
        outcome: {
          kind: "unconfirmed",
          message: `Octant stopped before ${intent.destinationLabel} confirmed this export. Check there before exporting again.`,
        },
      });
      const recordedAt = this.#clock();
      try {
        this.#eventStore.append({ record, occurredAt: recordedAt, actor });
      } catch {
        console.error("An unconfirmed artifact export could not be settled; it stays unsettled.");
      }
      // Shown either way: the journal still holds only the intent, which the
      // next start settles again, and the person must not read silence.
      settled.push({ record, recordedAt });
    }
    // A dismissed record still retires the older notices it superseded live;
    // only its own notice is suppressed, so replay matches the live state.
    for (const { record, recordedAt } of settled) {
      this.#history.apply(record, recordedAt);
      this.#noteRecorded(record, dismissed.has(String(record.exportId)));
    }
  }

  /**
   * The person checked the destination and wants the notice gone without
   * exporting again. The host's own person may dismiss it, at a local window
   * or on a device they paired; a hub-introduced or restricted device cannot.
   */
  dismissUnconfirmed(input: {
    readonly canvasId: CanvasId;
    readonly exportId: CanvasExportRecordId;
    readonly permitted: boolean;
    readonly actor: EventActor;
    readonly personPairedDevice?: boolean;
  }): CanvasExportNoticeDismissResult {
    const allowedActor =
      input.actor.kind === "local-user" ||
      (input.actor.kind === "remote-device" && input.personPairedDevice === true);
    if (!input.permitted || !allowedActor) {
      return refused(
        "unauthorized",
        "An unconfirmed export can be dismissed only from a window on this computer.",
      );
    }
    const key = String(input.canvasId);
    const notices = this.#unconfirmed.get(key) ?? [];
    const notice = notices.find((record) => String(record.exportId) === String(input.exportId));
    if (notice === undefined) {
      return refused("unavailable", "That export has no unconfirmed notice on this artifact.");
    }
    try {
      this.#eventStore.appendNoticeDismissed({
        dismissal: {
          schemaVersion: 1,
          kind: "canvas-export-notice-dismissed",
          exportId: notice.exportId,
          canvasId: notice.canvasId,
        },
        occurredAt: this.#clock(),
        actor: input.actor,
      });
    } catch {
      return refused("unavailable", "This host could not record the dismissal; the notice stays.");
    }
    const kept = notices.filter((record) => record !== notice);
    if (kept.length === 0) this.#unconfirmed.delete(key);
    else this.#unconfirmed.set(key, kept);
    return { kind: "dismissed", exportId: notice.exportId };
  }

  /** A refusal cannot settle an earlier uncertain export. */
  #noteRecorded(record: CanvasExportRecorded, dismissed = false): void {
    if (record.outcome.kind === "refused") return;
    const key = String(record.canvasId);
    const kept = (this.#unconfirmed.get(key) ?? []).filter(
      (earlier) => String(earlier.targetId) !== String(record.targetId),
    );
    if (record.outcome.kind === "unconfirmed" && !dismissed) kept.push(record);
    if (kept.length === 0) this.#unconfirmed.delete(key);
    else this.#unconfirmed.set(key, kept);
  }

  /**
   * Render the document and hold an approval card. The destination is not
   * invoked to export. A text form renders at once; a picture form is drawn in the host's
   * browser first, so the card names exactly the files it holds and a host
   * with no browser refuses here, before anything is held.
   */
  async prepare(
    request: CanvasExportPrepareRequest,
    permitted: boolean,
    /** Who asked, as the transport authenticated it. A link needs a local window. */
    requester: "local-window" | "remote-device" = "local-window",
  ): Promise<CanvasExportPrepareResult> {
    if (!permitted) {
      return decodeCanvasExportPrepareResult(
        refused("unauthorized", "Export is not authorized for this artifact."),
      );
    }
    const document = this.#load(request.canvasId, request.versionId);
    if (document === undefined) {
      return decodeCanvasExportPrepareResult(refused("unavailable", "Artifact is unavailable."));
    }
    if (this.#planMode?.(document) === true) {
      return decodeCanvasExportPrepareResult(
        refused(
          "unauthorized",
          "The artifact of a thread with Plan access cannot be exported or published.",
        ),
      );
    }
    if (
      String(document.versionId) !== String(request.versionId) ||
      document.sequence !== request.expectedSequence
    ) {
      return decodeCanvasExportPrepareResult(
        refused("malformed", "Export does not match the open artifact version."),
      );
    }
    if (!isCanvasExportImplementedFormat(request.format)) {
      return decodeCanvasExportPrepareResult(
        refused("unsupported-format", "This host cannot render that format."),
      );
    }
    const offer = this.#offerFor(request.targetId, document.canvasId);
    if (offer === undefined) {
      return decodeCanvasExportPrepareResult(
        refused("not-offered", "That destination is not offered."),
      );
    }
    if (offer.status === "not-connected") {
      return decodeCanvasExportPrepareResult(
        refused("not-connected", offer.message ?? "This destination is not connected."),
      );
    }
    if (offer.status !== "ready" || !offer.formats.includes(request.format)) {
      return decodeCanvasExportPrepareResult(
        refused("refused", offer.message ?? "That destination cannot accept this export."),
      );
    }

    const binding = this.#soleTargetBinding(offer.targetId, document.canvasId);
    let rendered: Rendered | CanvasExportRefusal;
    if (request.editableDeck !== undefined) {
      if (
        request.format !== "pptx" ||
        request.targetId !== FOLDER_EXPORT_TARGET_ID ||
        request.frames !== undefined
      ) {
        return refused("malformed", "Only a folder PowerPoint copy can select an editable deck.");
      }
      rendered = renderEditableDeckCopy(document, request.editableDeck);
    } else {
      // An editable deck never draws designs or loads their transforms.
      const frameTheme =
        canvasLookFrameTheme(document.definition?.designSystem) ?? request.frameTheme;
      await loadCanvasJsxTransform(document.blocks);
      if (isCanvasExportPictureFormat(request.format)) {
        rendered = await this.#renderPictures(document, request.format, frameTheme, request.frames);
      } else {
        if (request.frames !== undefined) {
          return refused("malformed", "Only a PNG or PDF export chooses frames.");
        }
        rendered = renderText(
          document,
          request.format,
          frameTheme,
          this.#clock(),
          request.format === "share-document" &&
            document.definition !== undefined &&
            this.#resolveShareImages !== undefined
            ? await this.#resolveShareImages(document.definition, {
                canvasId: document.canvasId,
                versionId: document.versionId,
              })
            : undefined,
          request.format === "html"
            ? await this.#resolveDocumentFonts(document, frameTheme)
            : undefined,
        );
      }
    }
    if (rendered.kind === "refused") return decodeCanvasExportPrepareResult(rendered);
    const title =
      request.editableDeck === undefined
        ? document.title
        : canvasDeckExportText(document.title, "Artifact");
    const approvalId = decodeApprovalId(this.#uuid());
    let output: CanvasExportRenderedOutput;
    try {
      output = decodeCanvasExportRenderedOutput({
        schemaVersion: 1,
        kind: "canvas-export-output",
        format: rendered.format,
        title,
        ...(rendered.kind === "text"
          ? {
              body: rendered.body,
              ...(rendered.images === undefined ? {} : { images: rendered.images }),
            }
          : { files: rendered.files }),
        metadata: {
          canvasId: document.canvasId,
          versionId: document.versionId,
          sequence: document.sequence,
          byteLength: rendered.byteLength,
          contentDigest: rendered.payloadDigest,
        },
      });
    } catch {
      return decodeCanvasExportPrepareResult(
        refused("malformed", "The rendered document cannot be exported."),
      );
    }
    // A destination that can describe itself does so here, so the person
    // approves a place and its terms rather than a destination's promise.
    if (
      binding === undefined ||
      this.#offerFor(offer.targetId, document.canvasId)?.status !== "ready"
    ) {
      return decodeCanvasExportPrepareResult(
        refused("not-offered", "That destination is not offered."),
      );
    }
    let destination: CanvasExportDestination | undefined;
    let descriptionDeadline: ReturnType<typeof setTimeout> | undefined;
    try {
      destination = withoutChoice(
        await Promise.race([
          Promise.resolve().then(() => binding.target.describeDestination?.(output)),
          new Promise<never>((_, reject) => {
            descriptionDeadline = setTimeout(
              () => reject(new Error("Destination description timed out.")),
              10_000,
            );
          }),
        ]),
      );
    } catch {
      return decodeCanvasExportPrepareResult(
        refused("unavailable", "The destination could not describe this export."),
      );
    } finally {
      if (descriptionDeadline !== undefined) clearTimeout(descriptionDeadline);
    }
    const currentBinding = this.#soleTargetBinding(offer.targetId, document.canvasId);
    const currentOffer = this.#offerFor(offer.targetId, document.canvasId);
    if (
      currentBinding === undefined ||
      currentOffer?.status !== "ready" ||
      !currentOffer.formats.includes(request.format)
    ) {
      return decodeCanvasExportPrepareResult(
        refused("not-offered", "That destination is not offered."),
      );
    }
    if (
      offer.targetId === FOLDER_EXPORT_TARGET_ID &&
      !(destination instanceof FolderCopyDestination)
    ) {
      return decodeCanvasExportPrepareResult(
        refused("unavailable", "Choose a writable folder with room for a new copy."),
      );
    }
    // The route admits the person's own paired device as a local window.
    if (
      requester !== "local-window" &&
      (destination?.linkTerms !== undefined || offer.targetId === PUBLIC_LINK_EXPORT_TARGET_ID)
    ) {
      return decodeCanvasExportPrepareResult(
        refused(
          "unauthorized",
          "A public link can be published only from a window on this computer.",
        ),
      );
    }
    if (offer.targetId === PUBLIC_LINK_EXPORT_TARGET_ID && destination?.linkTerms === undefined) {
      return decodeCanvasExportPrepareResult(
        refused(
          "unavailable",
          "This link uses another service. Select its service in Settings to update it.",
        ),
      );
    }
    const nowMs = Date.parse(this.#clock());
    const expiresAtMs = nowMs + CANVAS_EXPORT_APPROVAL_TTL_MS;
    let card: CanvasExportApprovalCard;
    try {
      // A numbered copy has the same bytes but the reviewed names are part of the digest.
      if (
        destination instanceof FolderCopyDestination &&
        rendered.kind === "files" &&
        rendered.files.some((file, index) => file.name !== destination.names[index])
      ) {
        const files = rendered.files.map((file, index) => ({
          ...file,
          name: destination.names[index] ?? file.name,
        }));
        output = decodeCanvasExportRenderedOutput({
          ...output,
          files,
          metadata: { ...output.metadata, contentDigest: digestOfFiles(files) },
        });
      }
      const destinationNote =
        destination instanceof FolderCopyDestination
          ? folderContentNote(document, rendered)
          : destination?.note;
      card = decodeCanvasExportApprovalCard({
        schemaVersion: 1,
        kind: "canvas-export-approval",
        approvalId,
        canvasId: document.canvasId,
        versionId: document.versionId,
        sequence: document.sequence,
        targetId: offer.targetId,
        destinationLabel: offer.label,
        format: rendered.format,
        title,
        ...(destination?.path === undefined
          ? {}
          : {
              destinationPath: destination.path,
              replacesExisting: destination.replacesExisting ?? false,
              ...(destination.alsoReplaces === undefined || destination.alsoReplaces.length === 0
                ? {}
                : { alsoReplaces: destination.alsoReplaces }),
            }),
        ...(destination?.account === undefined ? {} : { destinationAccount: destination.account }),
        ...(destination?.visibility === undefined
          ? {}
          : { destinationVisibility: destination.visibility }),
        ...(destinationNote === undefined ? {} : { destinationNote }),
        ...rendered.card,
        ...("files" in output && destination instanceof FolderCopyDestination
          ? {
              files: output.files.map((file) => ({
                name: file.name,
                byteLength: file.bytes.length,
              })),
            }
          : {}),
        ...(destination?.linkTerms === undefined
          ? {}
          : { destinationLinkTerms: destination.linkTerms }),
        payloadDigest: output.metadata.contentDigest,
        byteLength: rendered.byteLength,
        expiresAt: new Date(expiresAtMs).toISOString(),
      });
    } catch {
      return decodeCanvasExportPrepareResult(
        refused("unavailable", "The destination description cannot be shown safely."),
      );
    }
    const mostLinkDays =
      destination instanceof PublicLinkDestination ? destination.review.mostDays : undefined;
    const result = decodeCanvasExportPrepareResult({
      kind: "approval",
      card,
      ...(mostLinkDays === undefined ? {} : { mostLinkDays }),
    });
    if (result.kind === "approval") {
      this.#holdPending(document.canvasId, {
        card: result,
        output,
        expiresAtMs,
        ...(destination === undefined ? {} : { confirmedDestination: destination }),
      });
    }
    return result;
  }

  /**
   * Release a held approval. A denial, an expired or missing approval, and a
   * destination that is no longer ready never call the target. The completed
   * export is journaled under `actor` — the authenticated transport principal
   * of the request that was approved — so a remote approval never replays as
   * a local one.
   */
  async decide(input: {
    readonly canvasId: CanvasId;
    readonly approvalId: CanvasExportApprovalId;
    readonly decision: "approved" | "denied";
    readonly permitted: boolean;
    readonly actor: EventActor;
    readonly personPairedDevice?: boolean;
    /**
     * The audience the person chose on the card. Absent keeps whatever the
     * destination described; a destination that offered no audience ignores it.
     */
    readonly visibility?: CanvasExportVisibility;
    /** The expiry and password the person chose, when the card offered link terms. */
    readonly link?: CanvasExportLinkChoice;
  }): Promise<CanvasExportDecideResult> {
    const key = String(input.approvalId);
    const pending = this.#pending.get(key);
    if (pending === undefined) {
      return decodeCanvasExportDecideResult(
        refused("approval-required", "Export requires approval."),
      );
    }
    // An evicted or swept approval keeps a payload-free tombstone so the closed
    // dialog is answered once as expired, then forgotten.
    if (pending.released === true) {
      this.#pending.delete(key);
      return decodeCanvasExportDecideResult(
        refused("expired", "This export approval has expired."),
      );
    }
    if (String(pending.card.card.canvasId) !== String(input.canvasId)) {
      return decodeCanvasExportDecideResult(
        refused("unauthorized", "Export is not authorized for this artifact."),
      );
    }
    if (!input.permitted || input.decision === "denied") {
      this.#pending.delete(key);
      if (!input.permitted) {
        return decodeCanvasExportDecideResult(
          refused("unauthorized", "Export is not authorized for this artifact."),
        );
      }
      return decodeCanvasExportDecideResult({
        kind: "denied",
        message: "Export was not approved.",
      });
    }
    if (pending.expiresAtMs <= Date.parse(this.#clock())) {
      this.#pending.delete(key);
      return decodeCanvasExportDecideResult(
        refused("expired", "This export approval has expired."),
      );
    }
    if (this.#planMode !== undefined) {
      const currentDocument = this.#load(pending.card.card.canvasId, pending.card.card.versionId);
      if (currentDocument === undefined || this.#planMode(currentDocument)) {
        this.#pending.delete(key);
        return decodeCanvasExportDecideResult(
          refused(
            "unauthorized",
            "The artifact of a thread with Plan access cannot be exported or published.",
          ),
        );
      }
    }

    if (
      pending.confirmedDestination?.linkTerms !== undefined &&
      input.actor.kind === "remote-device" &&
      input.personPairedDevice !== true
    ) {
      this.#pending.delete(key);
      return decodeCanvasExportDecideResult(
        refused(
          "unauthorized",
          "A public link can be published only from a window on this computer.",
        ),
      );
    }
    const offer = this.#offerFor(pending.card.card.targetId, pending.card.card.canvasId);
    if (
      offer === undefined ||
      offer.status !== "ready" ||
      !offer.formats.includes(pending.output.format)
    ) {
      this.#pending.delete(key);
      return decodeCanvasExportDecideResult(
        refused("not-offered", "That destination is not offered."),
      );
    }
    // Delivery goes through the binding the offer was made from. Two bindings
    // sharing one id is ambiguous: the offer omits it, and a stale approval
    // for it is refused rather than resolved by binding order.
    const binding = this.#soleTargetBinding(pending.card.card.targetId, pending.card.card.canvasId);
    if (binding === undefined) {
      this.#pending.delete(key);
      return decodeCanvasExportDecideResult(
        refused("not-offered", "That destination is not offered."),
      );
    }

    this.#pending.delete(key);
    const exportId = decodeRecordId(this.#uuid());
    const intent = decodeCanvasExportIntentRecorded({
      schemaVersion: 1,
      kind: "canvas-export-intent",
      exportId,
      canvasId: pending.output.metadata.canvasId,
      versionId: pending.output.metadata.versionId,
      sequence: pending.output.metadata.sequence,
      targetId: pending.card.card.targetId,
      destinationLabel: pending.card.card.destinationLabel,
      format: pending.output.format,
      payloadDigest: pending.output.metadata.contentDigest,
      approvalId: pending.card.card.approvalId,
      ...(pending.card.card.frames === undefined ? {} : { frames: pending.card.card.frames }),
    });
    // The intent is journaled before the destination is called, so a crash
    // mid-delivery leaves a trace startup settles. Without it, nothing is sent.
    try {
      const occurredAt = this.#clock();
      this.#eventStore.recordIntent({ intent, occurredAt, actor: input.actor });
      this.#history.apply(intent, occurredAt);
    } catch {
      return decodeCanvasExportDecideResult(
        refused("unavailable", "This host could not record the export, so nothing was sent."),
      );
    }
    // The audience the person chose on the card travels back to the target as
    // part of the approved destination; the target described the default it
    // showed, and nothing here lets a choice reach a destination that never
    // offered one.
    const delivery = await this.#deliver(
      binding.target,
      pending.output,
      confirmedDestination(pending.confirmedDestination, input.visibility, input.link),
    );
    const record = decodeCanvasExportRecorded({
      ...intent,
      kind: "canvas-export",
      outcome: delivery,
    });
    // Preserve the destination's outcome, including a partial save. Only a
    // receipt confirms delivery, regardless of whether the journal accepts it.
    const recordedAt = this.#clock();
    try {
      this.#eventStore.append({ record, occurredAt: recordedAt, actor: input.actor });
    } catch {
      console.error("The artifact export outcome could not be journaled.");
      return decodeCanvasExportDecideResult({
        kind: "unrecorded",
        outcome: delivery,
        message:
          delivery.kind === "receipt"
            ? "The export was delivered, but Octant could not record it."
            : "Octant could not record the export result.",
      });
    }
    this.#history.apply(record, recordedAt);
    this.#noteRecorded(record);
    return decodeCanvasExportDecideResult({ kind: "exported", record });
  }

  /**
   * Hold a new approval within the per-canvas bound. An expired or evicted
   * entry releases its payload; nothing is held past its expiry in practice,
   * and eviction is reported as `expired` when an answer arrives.
   */
  #holdPending(
    canvasId: CanvasId,
    pending: Omit<Extract<PendingExport, { readonly released?: undefined }>, "canvasId">,
  ): void {
    const canvasKey = String(canvasId);
    this.#sweepExpired();
    const held = [...this.#pending.entries()].filter(
      (entry): entry is [string, Extract<PendingExport, { readonly released?: undefined }>] =>
        entry[1].released !== true && String(entry[1].canvasId) === canvasKey,
    );
    while (held.length >= CANVAS_EXPORT_MAX_PENDING_PER_CANVAS) {
      const oldest = held.shift();
      if (oldest !== undefined) {
        // Release the payload, but keep the id answerable once as expired.
        this.#pending.set(oldest[0], { released: true, canvasId });
      }
    }
    this.#pending.set(String(pending.card.card.approvalId), { ...pending, canvasId });
  }

  /** Drop payloads whose deadline passed; an unanswered dialog cannot pin one. */
  #sweepExpired(): void {
    const nowMs = Date.parse(this.#clock());
    for (const [key, entry] of this.#pending) {
      if (entry.released === true) continue;
      if (entry.expiresAtMs <= nowMs) {
        this.#pending.set(key, { released: true, canvasId: entry.canvasId });
      }
    }
  }

  #offerFor(targetId: CanvasExportTargetId, canvasId: CanvasId) {
    return offerCanvasExportTargets(
      this.#targets(canvasId).map((binding) => ({
        contribution: binding.target.contribution,
        facts: binding.facts,
      })),
    ).find((offer) => String(offer.targetId) === String(targetId));
  }

  #targetBindings(
    targetId: CanvasExportTargetId,
    canvasId: CanvasId,
  ): ReadonlyArray<CanvasExportTargetBinding> {
    return this.#targets(canvasId).filter(
      (binding) => String(binding.target.contribution.targetId) === String(targetId),
    );
  }

  /** The one binding that declares this id, or nothing when the id is ambiguous. */
  #soleTargetBinding(
    targetId: CanvasExportTargetId,
    canvasId: CanvasId,
  ): CanvasExportTargetBinding | undefined {
    const bindings = this.#targetBindings(targetId, canvasId);
    return bindings.length === 1 ? bindings[0] : undefined;
  }

  /**
   * One frame of one design as a PNG, for the window that asked: drawn as
   * Design Studio draws it, running nothing, even for a design that runs
   * script, because that is the picture the person sees while they work.
   * It goes to no destination, so nothing is approved or journaled; the
   * caller has already run the same read check as opening the Canvas.
   *
   * Each picture starts the browser, so it takes its turn with every other
   * picture this computer draws, slides and exports alike: the renderer
   * draws one at a time, keeps a few waiting, refuses any beyond them as
   * busy, and gives each its deadline.
   */
  async framePicture(input: FramePictureInput): Promise<FramePictureResult> {
    const loaded = this.#load(input.canvasId, input.versionId);
    if (loaded === undefined || String(loaded.versionId) !== String(input.versionId)) {
      return refused("unavailable", "Artifact is unavailable.");
    }
    const renderer = this.#renderer;
    if (renderer === undefined || !(await renderer.available())) {
      return refused("unavailable", "This computer has no browser to draw pictures with.");
    }
    const source = loaded.blocks.find((block) => String(block.blockId) === input.blockId);
    if (source?.kind !== "design") {
      return refused("unavailable", "That design is no longer on the artifact.");
    }
    // A document-size design is one page that grows with its content, with
    // no frame of a fixed size to draw.
    if (source.size === "document") {
      return refused(
        "unavailable",
        "A document-size design has no frame picture. Export it whole.",
      );
    }
    const frame = source.frames.find((entry) => String(entry.frameId) === input.frameId);
    if (frame === undefined)
      return refused("unavailable", "That frame is no longer in the design.");
    // Drawn still: a running design's markup with its script kept but never
    // run, as Studio's Design draws it, one frame to a page.
    const still = stillDesign(source);
    const document: CanvasExportDocument = { ...loaded, blocks: [still] };
    const frameTheme = canvasLookFrameTheme(loaded.definition?.designSystem) ?? input.frameTheme;
    const designFonts = await this.#resolveDocumentFonts(document, frameTheme);
    const pick = { blockId: input.blockId, frameIds: [input.frameId] };
    const images = await this.#resolveFrameImages(document, designsDrawnAsFrames(document, pick));
    const subject = chosenFramesSubject(document, frameTheme, designFonts, images, pick);
    if (subject.kind === "refused") return subject;
    const drawn = await renderer.renderPictures({
      format: "png",
      theme: frameTheme?.scheme ?? "light",
      subject,
    });
    if (drawn.kind !== "rendered") {
      return refused(
        "unavailable",
        drawn.reason === "no-browser"
          ? "This computer has no browser to draw pictures with."
          : drawn.reason === "no-renderer"
            ? "This build carries no artifact renderer to draw pictures with."
            : drawn.reason === "busy"
              ? "This computer is drawing other pictures. Try again in a moment."
              : drawn.reason === "timed-out"
                ? "The browser took too long to draw this frame."
                : "The browser could not draw this frame.",
      );
    }
    const bytes = drawn.files[0];
    if (bytes === undefined)
      return refused("unavailable", "The browser could not draw this frame.");
    return { kind: "picture", title: frame.title, bytes };
  }

  async #deliver(
    target: CanvasExportTarget,
    output: CanvasExportRenderedOutput,
    confirmed?: CanvasExportDestination,
  ): Promise<CanvasExportDelivery> {
    try {
      return decodeCanvasExportDelivery(await target.exportDocument(output, confirmed));
    } catch {
      return refused(
        "unavailable",
        "The destination did not confirm completion. Check it before exporting again.",
      );
    }
  }

  /**
   * Draw the pictures in the host's browser. A design's device-size frames are
   * drawn one to a picture, the way the HTML export writes them; a Canvas with
   * none is drawn as the thread draws it. A host with no browser, a build with
   * no renderer, and a drawing that failed are each a refusal the person reads.
   */
  async #resolveDocumentFonts(
    document: CanvasExportDocument,
    frameTheme: CanvasExportFrameTheme | undefined,
  ): Promise<ReadonlyMap<string, ReadonlyArray<CanvasDesignFontFaceResolution>> | undefined> {
    const resolve = this.#resolveDesignFonts;
    if (resolve === undefined) return undefined;
    const provenance = document.definition?.provenance;
    const { canvasId, versionId } = document;
    const resolved = new Map<string, ReadonlyArray<CanvasDesignFontFaceResolution>>();
    for (const block of document.blocks) {
      if (block.kind !== "design") continue;
      // A themed design is drawn in the frame theme, so the faces a look names
      // travel with it as well as the ones the design names itself.
      const target = frameTheme === undefined ? block : { ...block, frameTheme };
      if ((block.fonts?.length ?? 0) === 0 && referencedBundledDesignFonts(target).length === 0) {
        continue;
      }
      const faces = await resolve(target, provenance, { canvasId, versionId });
      if (faces.length > 0) resolved.set(String(block.blockId), faces);
    }
    return resolved.size === 0 ? undefined : resolved;
  }

  /**
   * The images the drawn frames show, resolved under the version's own
   * provenance as the window resolves them when it draws the design, so a
   * picture of a frame draws its images rather than their placeholders.
   * Only the images those frames, or their design's styles, name are
   * resolved. Each page drawn gets the frame picture's budget, within a
   * bound for the whole export.
   */
  async #resolveFrameImages(
    document: CanvasExportDocument,
    drawn: ReadonlyArray<CanvasDesignBlock>,
  ): Promise<CanvasExportImages | undefined> {
    const resolve = this.#resolveDesignAssets;
    const provenance = document.definition?.provenance;
    if (resolve === undefined || provenance === undefined) return undefined;
    const resolved = new Map<string, ReadonlyArray<CanvasDesignAssetResolution>>();
    for (const block of drawn) {
      const named = designAssetsReferencedBy([
        ...block.frames.map((frame) => frame.html),
        block.styles ?? "",
      ]);
      const assets = (block.assets ?? []).filter((asset) => named.has(String(asset.assetId)));
      if (assets.length === 0) continue;
      resolved.set(
        String(block.blockId),
        await resolve({ blockId: block.blockId, assets }, provenance, {
          canvasId: document.canvasId,
          versionId: document.versionId,
          marks: "labelled",
        }),
      );
    }
    return resolved.size === 0
      ? undefined
      : new CanvasExportImages(
          resolved,
          PICTURE_EXPORT_IMAGES_BUDGET_CHARACTERS,
          FRAME_PICTURE_IMAGES_BUDGET_CHARACTERS,
        );
  }

  /** The faces the version's look declares, resolved under its provenance. */
  async #resolveLookFonts(
    document: CanvasExportDocument,
  ): Promise<ReadonlyArray<CanvasDesignFontFaceResolution>> {
    const resolve = this.#resolveDesignFonts;
    const fonts = document.definition?.designSystem?.fonts ?? [];
    if (resolve === undefined || fonts.length === 0) return [];
    const { canvasId, versionId } = document;
    return resolve({ fonts }, document.definition?.provenance, { canvasId, versionId });
  }

  /**
   * A document or deck picture with the images and fonts its image blocks and
   * designs show, resolved under the version's provenance as the thread
   * resolves them.
   */
  async #withDocumentImages(
    subject: Extract<
      CanvasExportPictureRequest["subject"],
      { readonly kind: "document" } | { readonly kind: "slides" }
    >,
    document: Pick<CanvasExportDocument, "canvasId" | "versionId">,
    designFonts: ReadonlyMap<string, ReadonlyArray<CanvasDesignFontFaceResolution>> | undefined,
    frameTheme: CanvasExportFrameTheme | undefined,
  ): Promise<CanvasExportPictureRequest["subject"]> {
    const resolve = this.#resolveDesignAssets;
    if (resolve === undefined && (designFonts === undefined || designFonts.size === 0)) {
      return subject;
    }
    const designAssets: Array<{
      readonly blockId: string;
      readonly assets: ReadonlyArray<CanvasDesignAssetResolution>;
      readonly resolvedFonts?: ReadonlyArray<CanvasDesignFontFaceResolution>;
    }> = [];
    for (const block of subject.definition.blocks) {
      const id = String(block.blockId);
      const declaring =
        block.kind === "design"
          ? block
          : block.kind === "image"
            ? { blockId: block.blockId, assets: canvasImageBlockAssets(block) }
            : undefined;
      const faces = block.kind === "design" ? designFonts?.get(id) : undefined;
      const hasAssets =
        resolve !== undefined && declaring !== undefined && (declaring.assets ?? []).length > 0;
      if (!hasAssets && (faces === undefined || faces.length === 0)) continue;
      const assets = hasAssets
        ? await resolve(declaring, subject.definition.provenance, {
            canvasId: document.canvasId,
            versionId: document.versionId,
            marks: "labelled",
          })
        : [];
      designAssets.push({
        blockId: id,
        assets,
        ...(faces === undefined || faces.length === 0 ? {} : { resolvedFonts: faces }),
      });
    }
    if (designAssets.length === 0) return subject;
    // A deck's slides draw a static design as its frame, and a slide that
    // runs script from its running page, built again with the images it shows.
    if (subject.kind === "slides") {
      const designPages = deckRunningPages(
        subject.definition,
        subject.deckBlockId,
        designFonts,
        frameTheme,
        (blockId) => designAssets.find((entry) => entry.blockId === blockId)?.assets ?? [],
      );
      return {
        ...subject,
        designAssets,
        ...(designPages.length === 0 ? {} : { designPages }),
      };
    }
    // A running design is drawn from its own page, so that page is built
    // again with the images and fonts it shows, as the agent's preview builds it.
    const designPages = subject.definition.blocks
      .filter(
        (block): block is CanvasDesignBlock => block.kind === "design" && block.runsScript === true,
      )
      .map((block) => {
        const id = String(block.blockId);
        return {
          blockId: id,
          html: renderCanvasDesignPage(
            block,
            String(block.frames[0]?.frameId ?? ""),
            designAssets.find((entry) => entry.blockId === id)?.assets ?? [],
            undefined,
            designFonts?.get(id),
            pictureFrameTheme(frameTheme),
            canvasDesignPageData(block, subject.definition.blocks),
          ),
        };
      });
    return { ...subject, designAssets, designPages };
  }

  /**
   * One slide of a deck as a PNG at 1920 by 1080, drawn as the PNG export
   * draws it, for a reader the route has already checked: the phone shows a
   * deck's slides as these pictures, and Copy as PNG copies one. Nothing is
   * written anywhere and nothing is journaled. The deck is drawn whole once
   * per version and frame theme and kept for the next slide a reader asks
   * for; a host with no browser answers that it cannot draw.
   */
  async slidePicture(input: {
    readonly canvasId: CanvasId;
    readonly versionId: CanvasVersionId;
    readonly deckBlockId: CanvasBlockId;
    readonly slideId: string;
    readonly frameTheme: CanvasExportFrameTheme | undefined;
  }): Promise<
    | { readonly kind: "drawn"; readonly png: Uint8Array; readonly position: number }
    | { readonly kind: "unavailable"; readonly message: string }
  > {
    const document = this.#load(input.canvasId, input.versionId);
    const definition = document?.definition;
    if (
      document === undefined ||
      definition === undefined ||
      String(document.versionId) !== String(input.versionId)
    ) {
      return {
        kind: "unavailable",
        message: "Artifact is unavailable. Reopen it from the Project.",
      };
    }
    const deck = definition.blocks.find(
      (block): block is Extract<CanvasBlock, { kind: "deck" }> =>
        block.kind === "deck" && String(block.blockId) === String(input.deckBlockId),
    );
    const index =
      deck === undefined
        ? -1
        : canvasDeckSlideBlocks(deck, definition.blocks).findIndex(
            (entry) => String(entry.slide.slideId) === input.slideId,
          );
    if (deck === undefined || index < 0) {
      return { kind: "unavailable", message: "That slide is not in this version of the deck." };
    }
    // A Canvas wearing a look draws in the look, whatever the reader's theme.
    const frameTheme = canvasLookFrameTheme(definition.designSystem) ?? input.frameTheme;
    const drawn = await this.#deckPictures(document, definition, deck.blockId, frameTheme);
    if (drawn.kind !== "drawn") return drawn;
    const png = drawn.pictures[index];
    return png === undefined
      ? { kind: "unavailable", message: "The browser could not draw this slide." }
      : { kind: "drawn", png, position: index + 1 };
  }

  /**
   * The stills of a version's slides that run script, for a share of that
   * version: each deck that holds one is drawn once, as its PNG export draws
   * it, in the Canvas's look or else light. A still the host cannot draw is
   * left out, and its slide leaves without one.
   */
  async shareStills(
    version: CanvasShareImagesVersion,
    stills: ReadonlyArray<CanvasShareSlideStillSource>,
  ): Promise<ReadonlyMap<string, Uint8Array>> {
    const drawn = new Map<string, Uint8Array>();
    const document = this.#load(version.canvasId, version.versionId);
    const definition = document?.definition;
    if (
      document === undefined ||
      definition === undefined ||
      String(document.versionId) !== String(version.versionId)
    ) {
      return drawn;
    }
    const frameTheme = canvasLookFrameTheme(definition.designSystem);
    // A share leaves out a discarded direction's blocks, so its stills are
    // drawn from the blocks it carries: a running page reads no table or
    // sheet, and a deck shows no slide, that the share leaves behind.
    const blocks = canvasShareActiveBlocks(definition);
    const shared =
      blocks.length === definition.blocks.length ? definition : { ...definition, blocks };
    const sharedDocument =
      shared === definition ? document : { ...document, blocks, definition: shared };
    const decks = new Set(stills.map((still) => String(still.deckBlockId)));
    for (const deck of shared.blocks) {
      if (deck.kind !== "deck" || !decks.has(String(deck.blockId))) continue;
      const pictures = await this.#deckPictures(sharedDocument, shared, deck.blockId, frameTheme);
      if (pictures.kind !== "drawn") continue;
      canvasDeckSlideBlocks(deck, shared.blocks).forEach((entry, index) => {
        const source: CanvasShareSlideStillSource = {
          kind: "slide-still",
          deckBlockId: deck.blockId,
          slideId: entry.slide.slideId,
        };
        const key = canvasShareImageKey(source);
        const png = pictures.pictures[index];
        if (png !== undefined && stills.some((still) => canvasShareImageKey(still) === key)) {
          drawn.set(key, png);
        }
      });
    }
    return drawn;
  }

  /** More of what this artifact shows is on this computer now, so its decks are drawn again. */
  redraw(canvasId: string): void {
    for (const decks of [this.#slidePictures, this.#drawingSlides]) {
      for (const key of decks.keys()) {
        if ((JSON.parse(key) as ReadonlyArray<unknown>)[0] === canvasId) decks.delete(key);
      }
    }
  }

  /**
   * Every slide of one deck as a PNG, drawn once per version and frame theme
   * and kept for the next reader who asks, so stepping through a deck, or
   * sharing it after, draws it once.
   */
  async #deckPictures(
    document: CanvasExportDocument,
    definition: CanvasDefinition,
    deckBlockId: CanvasBlockId,
    frameTheme: CanvasExportFrameTheme | undefined,
  ): Promise<DrawnSlides> {
    const renderer = this.#renderer;
    if (renderer === undefined || !(await renderer.available())) {
      return { kind: "unavailable", message: NO_SLIDE_BROWSER };
    }
    // The deck is drawn in the theme it resolves to, which also names it,
    // so a reader who named no theme and one who named the same theme in
    // another order meet one drawing.
    const theme = resolvedPictureTheme(frameTheme);
    const key = JSON.stringify([
      String(document.canvasId),
      String(document.versionId),
      String(deckBlockId),
      theme,
      // A share's drawing leaves out a discarded direction's blocks.
      definition.blocks.length,
    ]);
    const kept = this.#slidePictures.get(key);
    if (kept !== undefined) {
      this.#slidePictures.delete(key);
      this.#slidePictures.set(key, kept);
      return kept;
    }
    const running = this.#drawingSlides.get(key);
    if (running !== undefined) return running;
    const drawing = this.#drawDeckSlides(renderer, document, definition, deckBlockId, theme);
    this.#drawingSlides.set(key, drawing);
    const drawn = await drawing;
    // More of what it shows came meanwhile, so the next reader has it drawn anew.
    if (this.#drawingSlides.get(key) !== drawing) return drawn;
    this.#drawingSlides.delete(key);
    // A drawing that failed is tried again by the next reader who asks.
    if (drawn.kind === "drawn") {
      while (this.#slidePictures.size >= SLIDE_PICTURE_DECKS_KEPT) {
        const oldest = this.#slidePictures.keys().next().value;
        if (oldest === undefined) break;
        this.#slidePictures.delete(oldest);
      }
      this.#slidePictures.set(key, drawn);
    }
    return drawn;
  }

  /** Every slide of one deck as a PNG, in order, with the images and faces it shows. */
  async #drawDeckSlides(
    renderer: CanvasExportRenderer,
    document: CanvasExportDocument,
    definition: CanvasDefinition,
    deckBlockId: CanvasBlockId,
    frameTheme: CanvasExportFrameTheme | undefined,
  ): Promise<DrawnSlides> {
    try {
      await loadCanvasJsxTransform(document.blocks);
      const designFonts = await this.#resolveDocumentFonts(document, frameTheme);
      const designPages = deckRunningPages(definition, deckBlockId, designFonts, frameTheme);
      const imaged = await this.#withDocumentImages(
        {
          kind: "slides",
          definition,
          deckBlockId,
          ...(designPages.length === 0 ? {} : { designPages }),
        },
        document,
        designFonts,
        frameTheme,
      );
      const lookFonts = await this.#resolveLookFonts(document);
      const drawn = await renderer.renderPictures({
        format: "png",
        theme: frameTheme?.scheme ?? "light",
        subject:
          lookFonts.length === 0 || imaged.kind === "frames" ? imaged : { ...imaged, lookFonts },
      });
      if (drawn.kind === "rendered") return { kind: "drawn", pictures: drawn.files };
      return {
        kind: "unavailable",
        message:
          drawn.reason === "no-browser"
            ? NO_SLIDE_BROWSER
            : drawn.reason === "no-renderer"
              ? "This build carries no artifact renderer to draw slides with."
              : drawn.reason === "busy"
                ? BUSY_DRAWING_SLIDES
                : drawn.reason === "timed-out"
                  ? SLIDES_TOOK_TOO_LONG
                  : "The browser could not draw this deck.",
      };
    } catch {
      return { kind: "unavailable", message: "The browser could not draw this deck." };
    }
  }

  async #renderPictures(
    document: CanvasExportDocument,
    format: CanvasExportPictureFormat,
    frameTheme: CanvasExportFrameTheme | undefined,
    frames: CanvasExportChosenFrames | undefined,
  ): Promise<Rendered | CanvasExportRefusal> {
    if (frames !== undefined && format === "pptx") {
      return refused("malformed", "Only a PNG or PDF export chooses frames.");
    }
    const renderer = this.#renderer;
    if (renderer === undefined || !(await renderer.available())) {
      return refused(
        "unavailable",
        "This host has no browser to draw pictures with. Export as HTML or Markdown instead.",
      );
    }
    const designFonts = await this.#resolveDocumentFonts(document, frameTheme);
    const pick =
      frames === undefined
        ? undefined
        : { blockId: String(frames.blockId), frameIds: frames.frameIds.map(String) };
    const images = await this.#resolveFrameImages(document, designsDrawnAsFrames(document, pick));
    // Chosen frames are the subject on their own: no deck, and no other
    // design, is drawn beside them.
    const chosen =
      pick === undefined
        ? pictureSubject(document, frameTheme, designFonts, images)
        : chosenFramesSubject(document, frameTheme, designFonts, images, pick);
    if (chosen.kind === "refused") return chosen;
    // Images that resolved but did not fit their page, or the export's
    // bound, are drawn as placeholders, and the card says how many.
    const imagesLeftOut = images?.leftOut ?? 0;
    // A PowerPoint file is a deck's slides alone; the designs it does not
    // place stay in the PNG and PDF forms.
    if (format === "pptx" && chosen.kind !== "slides") {
      return refused("refused", NO_DECK_FOR_POWERPOINT);
    }
    const picked =
      format === "pptx" && chosen.kind === "slides"
        ? {
            kind: chosen.kind,
            definition: chosen.definition,
            deckBlockId: chosen.deckBlockId,
            ...(chosen.designPages === undefined ? {} : { designPages: chosen.designPages }),
          }
        : chosen;
    const imaged =
      picked.kind === "document" || picked.kind === "slides"
        ? await this.#withDocumentImages(picked, document, designFonts, frameTheme)
        : picked;
    const lookFonts = await this.#resolveLookFonts(document);
    const subject =
      lookFonts.length === 0 || imaged.kind === "frames" ? imaged : { ...imaged, lookFonts };
    const drawn = await renderer.renderPictures({
      format: format === "pptx" ? "png" : format,
      theme: frameTheme?.scheme ?? "light",
      subject,
    });
    if (drawn.kind !== "rendered") {
      return refused(
        "unavailable",
        drawn.reason === "no-browser"
          ? "This host has no browser to draw pictures with. Export as HTML or Markdown instead."
          : drawn.reason === "no-renderer"
            ? "This build carries no artifact renderer to draw pictures with."
            : drawn.reason === "busy"
              ? "This computer is drawing other pictures. Try exporting again in a moment."
              : drawn.reason === "timed-out"
                ? "The browser took too long to draw this artifact. Export as HTML or Markdown instead."
                : "The browser could not draw this artifact.",
      );
    }
    const slides = subject.kind === "slides" ? deckSlides(subject) : [];
    const written =
      format === "pptx"
        ? [
            buildCanvasDeckPptx({
              title: document.title,
              slides: drawn.files.map((picture, index) => ({
                title: slides[index]?.title ?? `Slide ${String(index + 1)}`,
                picture,
                width: CANVAS_DECK_SLIDE_SIZE.width,
                height: CANVAS_DECK_SLIDE_SIZE.height,
              })),
              modifiedAt: new Date(this.#clock()),
            }),
          ]
        : drawn.files;
    const names = canvasExportPictureFileNames(document.title, format, written.length);
    const files = written.map((bytes, index) => ({
      name: names[index] ?? `${String(index + 1)}.${format}`,
      bytes,
    }));
    const byteLength = files.reduce((total, file) => total + file.bytes.length, 0);
    if (byteLength > CANVAS_EXPORT_PICTURES_MAX_BYTES) {
      return refused("too-large", "The rendered pictures are too large to export.");
    }
    // A PDF is one page per design frame, or one per deck slide followed by
    // the design frames the deck does not place.
    const pages =
      format !== "pdf"
        ? undefined
        : subject.kind === "frames"
          ? subject.frames.length
          : subject.kind === "slides"
            ? slides.length + (subject.frames?.length ?? 0)
            : undefined;
    return {
      kind: "files",
      subject: subject.kind,
      format,
      files,
      byteLength,
      payloadDigest: decodeCanvasExportPayloadDigest(digestOfFiles(files)),
      card: {
        files: files.map((file) => ({ name: file.name, byteLength: file.bytes.length })),
        ...(pages === undefined ? {} : { pages }),
        ...(subject.kind === "frames" ||
        (subject.kind === "slides" &&
          (slides.some((slide) => slide.design) || (subject.frames?.length ?? 0) > 0))
          ? { drawsDesignFrames: true as const }
          : {}),
        ...(frames === undefined ? {} : { frames }),
        ...(imagesLeftOut === 0 ? {} : { imagesLeftOut }),
      },
    };
  }
}

/**
 * What one prepare rendered: the output's own part, its weight and digest,
 * and what the card shows of it — the body of a text form, the files of a
 * picture form.
 */
type Rendered =
  | {
      readonly kind: "text";
      readonly format: CanvasExportTextFormat;
      readonly body: string;
      readonly byteLength: number;
      readonly payloadDigest: ReturnType<typeof decodeCanvasExportPayloadDigest>;
      /** A share document's images, sent beside its body and shown on its card. */
      readonly images?: ReadonlyArray<CanvasShareImage>;
      readonly card: Pick<CanvasExportApprovalCard, "payload" | "writesDesignMarkup" | "images">;
    }
  | {
      readonly kind: "files";
      readonly subject: CanvasExportPictureRequest["subject"]["kind"];
      readonly format: CanvasExportPictureFormat;
      readonly files: ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array }>;
      readonly byteLength: number;
      readonly payloadDigest: ReturnType<typeof decodeCanvasExportPayloadDigest>;
      readonly card: {
        readonly editableDeck?: CanvasExportApprovalCard["editableDeck"];
        readonly files: ReadonlyArray<{ readonly name: string; readonly byteLength: number }>;
        readonly pages?: number;
        readonly drawsDesignFrames?: true;
        readonly imagesLeftOut?: number;
        readonly frames?: CanvasExportChosenFrames;
      };
    };

function renderEditableDeckCopy(
  document: CanvasExportDocument,
  choice: NonNullable<CanvasExportPrepareRequest["editableDeck"]>,
): Rendered | CanvasExportRefusal {
  const { definition, createdAt } = document;
  if (definition === undefined || createdAt === undefined) {
    return refused("unavailable", "The selected deck is unavailable in this version.");
  }
  const file = renderCanvasEditablePowerPoint({ definition, createdAt }, choice);
  if (file.kind === "refused") return file;
  const files = [{ name: file.fileName, bytes: file.bytes }];
  const byteLength = file.bytes.byteLength;
  return {
    kind: "files",
    subject: "slides",
    format: "pptx",
    files,
    byteLength,
    payloadDigest: decodeCanvasExportPayloadDigest(digestOfFiles(files)),
    card: {
      files: [{ name: file.fileName, byteLength }],
      editableDeck: {
        blockId: choice.blockId,
        title: file.deck.title || "Untitled deck",
        slideCount: file.deck.slides.length,
        preview: file.deck.slides.map(canvasEditableSlidePreview).join("\n\n"),
      },
    },
  };
}

/** Explain the actual rendered scope without reading or naming omitted content. */
function folderContentNote(document: CanvasExportDocument, rendered: Rendered): string | undefined {
  if (rendered.kind === "text") {
    return rendered.format === "markdown" &&
      document.blocks.some((block) => block.kind === "design")
      ? "Markdown includes design titles only. The frames are left out."
      : undefined;
  }
  if (rendered.card.frames !== undefined) return "Only the selected frames are included.";
  if (rendered.card.editableDeck !== undefined) {
    return "Text and tables stay editable. Layout and fonts may differ. Detected paths and secrets are redacted. Speaker notes, animations and other blocks stay in Octant.";
  }
  if (rendered.subject === "slides") {
    return rendered.format === "pptx"
      ? "Only the deck slides are included. Other blocks and separate frames are left out."
      : "Only the slides and any separate device frames are included. Other blocks are left out.";
  }
  return rendered.subject === "frames" &&
    document.blocks.some((block) => block.kind !== "design" || block.size === "document")
    ? "Only the device frames are included. Other blocks are left out."
    : undefined;
}

/**
 * The document an export writes: the Canvas's blocks with its design system,
 * so a Canvas wearing a look leaves in it.
 */
function exportedDefinition(
  exported: CanvasExportDocument,
): CanvasExportDocument & Pick<CanvasDefinition, "designSystem" | "document"> {
  const designSystem = exported.definition?.designSystem;
  const setup = exported.definition?.document;
  return {
    ...exported,
    ...(designSystem === undefined ? {} : { designSystem }),
    ...(setup === undefined ? {} : { document: setup }),
  };
}

/**
 * A design's frames are written into the HTML form, and the card says so:
 * approving it is the person's acknowledgement that markup leaves as
 * written, which the share filter cannot check.
 */
function renderText(
  document: CanvasExportDocument,
  format: CanvasExportTextFormat,
  frameTheme: CanvasExportFrameTheme | undefined,
  publishedAt: UtcTimestamp,
  shareImages: CanvasShareResolvedImages | undefined,
  designFonts: ReadonlyMap<string, ReadonlyArray<CanvasDesignFontFaceResolution>> | undefined,
): Rendered | CanvasExportRefusal {
  const share =
    format === "share-document"
      ? renderShareDocument(document, publishedAt, shareImages)
      : undefined;
  const rendered =
    share !== undefined
      ? share
      : renderArtifactDocument(exportedDefinition(document), format, {
          frames: "as-written",
          ...(frameTheme === undefined ? {} : { frameTheme }),
          ...(designFonts === undefined ? {} : { designFonts }),
        });
  if (rendered.kind === "refused") return refused("refused", rendered.message);
  if (rendered.kind === "too-large") {
    return refused("too-large", "The rendered document is too large to export.");
  }
  const images = share?.kind === "rendered" ? share.images : undefined;
  return {
    kind: "text",
    format,
    body: rendered.body,
    byteLength: canvasExportBodyByteLength(rendered.body),
    // The digest the approval answers covers the images as well as the body,
    // so approving the card approves exactly the images it showed.
    payloadDigest: decodeCanvasExportPayloadDigest(
      images === undefined ? digestOf(rendered.body) : digestOfShare(rendered.body, images),
    ),
    ...(images === undefined ? {} : { images }),
    card: {
      payload: rendered.body,
      ...(rendered.writesDesignMarkup ? { writesDesignMarkup: true as const } : {}),
      ...(images === undefined ? {} : { images }),
    },
  };
}

/**
 * The slides a deck's picture export draws, in order: each one's name for a
 * PowerPoint file's outline, and whether it shows a design's frame.
 */
function deckSlides(
  subject: Extract<CanvasExportPictureRequest["subject"], { readonly kind: "slides" }>,
): ReadonlyArray<{ readonly title: string; readonly design: boolean }> {
  const deck = subject.definition.blocks.find(
    (block): block is Extract<CanvasBlock, { kind: "deck" }> =>
      block.kind === "deck" && block.blockId === subject.deckBlockId,
  );
  if (deck === undefined) return [];
  return canvasDeckSlideBlocks(deck, subject.definition.blocks).map((entry, index) => ({
    title: canvasDeckSlideTitle(entry, index + 1),
    design: entry.block.kind === "design",
  }));
}

const NO_DECK_FOR_POWERPOINT = "Only a deck exports to PowerPoint. This artifact holds none.";

/**
 * How much of a picture's frame pages their images may fill, as `data:`
 * characters: the HTML file's image budget, so a frame drawn for a picture
 * holds what the same frame holds in a file the window saves. An image past
 * it draws as its placeholder.
 */
const FRAME_PICTURE_IMAGES_BUDGET_CHARACTERS = Math.ceil(CANVAS_HTML_FILE_IMAGES_MAX_BYTES / 3) * 4;

/**
 * How much image data every page of one picture export may carry together:
 * four pages' worth, so a long export hands the browser a bounded set of
 * pages while each page still has its own budget.
 */
const PICTURE_EXPORT_IMAGES_BUDGET_CHARACTERS = 4 * FRAME_PICTURE_IMAGES_BUDGET_CHARACTERS;

/**
 * The designs a picture export draws as pages of their own, each holding
 * the frames it draws: the chosen frames of one design, or else every
 * device-size design (beside a deck, the ones the deck does not place).
 */
function designsDrawnAsFrames(
  document: CanvasExportDocument,
  chosen: { readonly blockId: string; readonly frameIds: ReadonlyArray<string> } | undefined,
): ReadonlyArray<CanvasDesignBlock> {
  if (chosen !== undefined) {
    const block = document.blocks.find((entry) => String(entry.blockId) === chosen.blockId);
    if (block?.kind !== "design") return [];
    const wanted = new Set(chosen.frameIds);
    return [
      { ...block, frames: block.frames.filter((frame) => wanted.has(String(frame.frameId))) },
    ];
  }
  const deck = document.blocks.find(
    (block): block is Extract<CanvasBlock, { kind: "deck" }> => block.kind === "deck",
  );
  const placed =
    deck === undefined || document.definition === undefined
      ? []
      : canvasDeckSlideBlocks(deck, document.definition.blocks);
  const named = new Set(placed.map((entry) => String(entry.block.blockId)));
  return document.blocks.filter(
    (block): block is CanvasDesignBlock =>
      block.kind === "design" && block.size !== "document" && !named.has(String(block.blockId)),
  );
}

/** Whether a picture export of this Canvas draws a deck's slides (`pictureSubject`). */
function presentsDeck(document: CanvasExportDocument): boolean {
  const deck = document.blocks.find((block) => block.kind === "deck");
  return (
    deck !== undefined &&
    document.definition !== undefined &&
    canvasDeckSlideBlocks(deck, document.definition.blocks).length > 0
  );
}

/**
 * A PowerPoint file is a deck's slides alone, so a Canvas without a deck is
 * not offered one. A destination that takes nothing else says why.
 */
function offeredForDocument(
  targets: ReadonlyArray<CanvasExportTargetOffer>,
  document: CanvasExportDocument,
  pictures: boolean,
): ReadonlyArray<CanvasExportTargetOffer> {
  const holdsDeck = presentsDeck(document);
  return targets.map((target): CanvasExportTargetOffer => {
    const formats = target.formats.filter(
      (format) =>
        !isCanvasExportPictureFormat(format) || (pictures && (format !== "pptx" || holdsDeck)),
    );
    // Only the built-in folder can take the native rendering. Keep the
    // picture offer separate, including on hosts without a browser.
    if (
      target.targetId === FOLDER_EXPORT_TARGET_ID &&
      target.status === "ready" &&
      target.formats.includes("pptx") &&
      document.definition !== undefined &&
      document.createdAt !== undefined
    ) {
      const blocks = canvasShareActiveBlocks(document.definition);
      const [first, ...rest] = blocks
        .filter((block) => block.kind === "deck")
        .map((block) => {
          const deck = canvasEditableDeck(blocks, block.blockId);
          return {
            blockId: block.blockId,
            title: canvasDeckExportText(block.title) || "Untitled deck",
            ...(deck.kind === "unavailable" ? { unavailable: deck.message } : {}),
          };
        });
      if (first !== undefined) return { ...target, formats, editableDecks: [first, ...rest] };
    }
    return formats.length > 0 || target.status !== "ready"
      ? { ...target, formats }
      : {
          ...target,
          formats,
          status: "refused",
          message: pictures
            ? NO_DECK_FOR_POWERPOINT
            : "This computer cannot draw pictures for export.",
        };
  });
}

/**
 * What a picture export draws: every device-size frame of every design, each
 * the standalone page the HTML export writes for it, or — when the Canvas
 * holds none — the document itself, with a running design's page built as
 * the preview builds it so a prototype runs in the picture.
 *
 * A themed design needs the theme the window draws it with; the window sends
 * it with every picture request, so refusing without one is the honest
 * answer to a request that did not come from the window.
 */
function pictureSubject(
  document: CanvasExportDocument,
  frameTheme: CanvasExportFrameTheme | undefined,
  designFonts?: ReadonlyMap<string, ReadonlyArray<CanvasDesignFontFaceResolution>>,
  images?: CanvasExportImages,
): CanvasExportPictureRequest["subject"] | CanvasExportRefusal {
  // A Canvas that holds a deck presents it: the deck's slides are the
  // subject, one 1920 by 1080 sheet each, so a picture export is one deck
  // page per slide.
  const deck = document.blocks.find(
    (block): block is Extract<CanvasBlock, { kind: "deck" }> => block.kind === "deck",
  );
  const definition = document.definition;
  if (deck !== undefined && definition !== undefined) {
    const entries = canvasDeckSlideBlocks(deck, definition.blocks);
    if (entries.length > 0) {
      // A design the deck does not place keeps its own sheets after the
      // deck's slides, so presenting one Canvas drops no screens it holds
      // beside it.
      const named = new Set(entries.map((entry) => String(entry.block.blockId)));
      const loose: CanvasExportPictureFrame[] = [];
      for (const block of document.blocks) {
        if (
          block.kind !== "design" ||
          block.size === "document" ||
          named.has(String(block.blockId))
        ) {
          continue;
        }
        const pages = renderCanvasDesignExportFrames(
          block,
          frameTheme,
          images,
          designFonts?.get(String(block.blockId)),
          canvasDesignPageData(block, document.blocks),
        );
        if (pages === undefined) {
          return refused(
            "malformed",
            "A design in the workspace theme needs the theme the window draws it with.",
          );
        }
        for (const page of pages) {
          if (page.width === undefined) continue;
          loose.push({
            page: page.page,
            sandbox: page.sandbox,
            width: page.width,
            height: page.height,
          });
        }
      }
      const designPages = deckRunningPages(definition, deck.blockId, designFonts, frameTheme);
      return {
        kind: "slides",
        definition,
        deckBlockId: deck.blockId,
        ...(designPages.length === 0 ? {} : { designPages }),
        ...(loose.length === 0 ? {} : { frames: loose }),
      };
    }
  }
  const frames: CanvasExportPictureFrame[] = [];
  for (const block of document.blocks) {
    if (block.kind !== "design" || block.size === "document") continue;
    const pages = renderCanvasDesignExportFrames(
      block,
      frameTheme,
      images,
      designFonts?.get(String(block.blockId)),
      canvasDesignPageData(block, document.blocks),
    );
    if (pages === undefined) {
      return refused(
        "malformed",
        "A design in the workspace theme needs the theme the window draws it with.",
      );
    }
    for (const page of pages) {
      if (page.width === undefined) continue;
      frames.push({
        page: page.page,
        sandbox: page.sandbox,
        width: page.width,
        height: page.height,
      });
    }
  }
  if (frames.length > 0) return { kind: "frames", frames };
  if (definition === undefined) {
    return refused("unavailable", "This artifact cannot be drawn as a picture on this host.");
  }
  return {
    kind: "document",
    definition,
    designPages: definition.blocks
      .filter(
        (block): block is CanvasDesignBlock => block.kind === "design" && block.runsScript === true,
      )
      .map((block) => ({
        blockId: String(block.blockId),
        html: renderCanvasDesignPage(
          block,
          String(block.frames[0]?.frameId ?? ""),
          [],
          undefined,
          designFonts?.get(String(block.blockId)),
          undefined,
          canvasDesignPageData(block, definition.blocks),
        ),
      })),
  };
}

/** A design drawn still: its markup with any script kept but never run. */
function stillDesign(block: CanvasDesignBlock): CanvasDesignBlock {
  if (block.runsScript !== true) return block;
  const {
    runsScript: _runs,
    libraries: _libraries,
    motion: _motion,
    data: _data,
    ...still
  } = block;
  return still;
}

/**
 * The chosen frames of one design, each on a sheet of its own size, in the
 * order the design holds them. Only a design that runs no script has a page
 * per frame; a running design is one program, so it is refused here.
 */
function chosenFramesSubject(
  document: CanvasExportDocument,
  frameTheme: CanvasExportFrameTheme | undefined,
  designFonts: ReadonlyMap<string, ReadonlyArray<CanvasDesignFontFaceResolution>> | undefined,
  images: CanvasExportImages | undefined,
  chosen: { readonly blockId: string; readonly frameIds: ReadonlyArray<string> },
):
  | Extract<CanvasExportPictureRequest["subject"], { readonly kind: "frames" }>
  | CanvasExportRefusal {
  const block = document.blocks.find((entry) => String(entry.blockId) === chosen.blockId);
  if (block?.kind !== "design" || block.size === "document") {
    return refused("malformed", "Only a design's frames can be chosen for a picture.");
  }
  if (block.runsScript === true) {
    return refused(
      "refused",
      "A design that runs script is one running page; export it without choosing frames.",
    );
  }
  const wanted = new Set(chosen.frameIds);
  if (
    wanted.size === 0 ||
    [...wanted].some((frameId) => !block.frames.some((frame) => String(frame.frameId) === frameId))
  ) {
    return refused("malformed", "A chosen frame is not in that design.");
  }
  // Only the chosen frames are drawn, so a frame left out spends none of
  // the images' budget.
  const pages = renderCanvasDesignExportFrames(
    { ...block, frames: block.frames.filter((frame) => wanted.has(String(frame.frameId))) },
    frameTheme,
    images,
    designFonts?.get(String(block.blockId)),
    canvasDesignPageData(block, document.blocks),
  );
  if (pages === undefined) {
    return refused(
      "malformed",
      "A design in the workspace theme needs the theme the window draws it with.",
    );
  }
  const frames: CanvasExportPictureFrame[] = [];
  for (const page of pages) {
    if (page.width === undefined) continue;
    frames.push({ page: page.page, sandbox: page.sandbox, width: page.width, height: page.height });
  }
  return { kind: "frames", frames };
}

/**
 * The theme a picture's running page is drawn in: the one the picture is
 * drawn in, which is light when neither a look nor the reader named one, so
 * a design in the workspace theme matches the picture around it rather than
 * falling back to the dark a page drawn with no theme takes.
 */
function pictureFrameTheme(frameTheme: CanvasExportFrameTheme | undefined): DesignFrameThemeValues {
  return frameTheme ?? defaultWorkspaceFrameTheme("light");
}

/**
 * The theme a deck's pictures are drawn in, written one way: the look's or
 * the reader's, or light when neither names one, as `pictureFrameTheme`
 * draws it, with each token once, its last value, in name order, as a page
 * reads them.
 */
function resolvedPictureTheme(
  frameTheme: CanvasExportFrameTheme | undefined,
): CanvasExportFrameTheme {
  const theme = pictureFrameTheme(frameTheme);
  const tokens = [...new Map(theme.tokens.map(([name, value]) => [name, value] as const))].sort(
    ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0),
  );
  return { scheme: theme.scheme, tokens };
}

/**
 * The running page of each slide that shows a design that runs script, one
 * for each frame the deck shows, built as the agent's preview builds a
 * running design's page, so a deck's pictures draw the running page's still
 * rather than its markup. A slide's page starts at the frame it shows, and a
 * document design's page shows that frame alone, as Present runs it. A design
 * in the workspace theme is drawn in `frameTheme`, the look's or the reader's,
 * as the slide's own page runs in it, or else in light, as the picture is.
 */
function deckRunningPages(
  definition: CanvasDefinition,
  deckBlockId: CanvasBlockId,
  designFonts: ReadonlyMap<string, ReadonlyArray<CanvasDesignFontFaceResolution>> | undefined,
  frameTheme: CanvasExportFrameTheme | undefined,
  assetsFor: (blockId: string) => ReadonlyArray<CanvasDesignAssetResolution> = () => [],
): ReadonlyArray<CanvasPreviewDesignPage> {
  const deck = definition.blocks.find(
    (block): block is Extract<CanvasBlock, { kind: "deck" }> =>
      block.kind === "deck" && String(block.blockId) === String(deckBlockId),
  );
  if (deck === undefined) return [];
  const pages: CanvasPreviewDesignPage[] = [];
  const drawn = new Set<string>();
  for (const { slide, block } of canvasDeckSlideBlocks(deck, definition.blocks)) {
    if (block.kind !== "design" || block.runsScript !== true) continue;
    const id = String(block.blockId);
    const frameId = String(slide.frameId ?? block.frames[0]?.frameId ?? "");
    const key = `${id}\n${frameId}`;
    if (drawn.has(key)) continue;
    drawn.add(key);
    pages.push({
      blockId: id,
      frameId,
      html: renderCanvasDesignPage(
        block,
        frameId,
        assetsFor(id),
        undefined,
        designFonts?.get(id),
        pictureFrameTheme(frameTheme),
        canvasDesignPageData(block, definition.blocks),
        true,
      ),
    });
  }
  return pages;
}

/**
 * The share document a link destination draws itself, as the JSON it sends.
 * It is built by the same filter an authenticated snapshot passes, without
 * host, Project, thread, Canvas, or source identity; the card shows it whole.
 */
function renderShareDocument(
  document: CanvasExportDocument,
  publishedAt: UtcTimestamp,
  shareImages: CanvasShareResolvedImages | undefined,
):
  | (Extract<ArtifactDocumentRender, { readonly kind: "rendered" }> & {
      readonly images?: ReadonlyArray<CanvasShareImage>;
    })
  | Exclude<ArtifactDocumentRender, { readonly kind: "rendered" }>
  | { readonly kind: "refused"; readonly message: string } {
  // A running frame written in JSX leaves with the plain script the host's
  // transform makes of it, so the link can run it; a share that holds too
  // much with that beside it leaves without it, and the link says the frame
  // needs Octant to run.
  const build = (withScript: boolean) =>
    buildCanvasPublicShareDocument({
      definition: exportedDefinition(document),
      publishedAt,
      // The card this body is shown on says the markup leaves as written, and
      // approving it is the acknowledgement; nothing is sent before that.
      markupAcknowledged: true,
      ...(shareImages === undefined ? {} : { images: shareImages }),
      ...(withScript ? { jsxTransform: transformCanvasJsx } : {}),
    });
  // The body is the text the card shows whole; the images leave beside it
  // and the card shows each of them.
  const bodyOf = (shared: CanvasPublicShareDocument) => {
    const { images: _images, ...text } = shared;
    return JSON.stringify(text, null, 2);
  };
  let shared: CanvasPublicShareDocument;
  let body: string;
  try {
    shared = build(true);
    body = bodyOf(shared);
    if (canvasExportBodyByteLength(body) > CANVAS_EXPORT_BODY_MAX_BYTES) {
      shared = build(false);
      body = bodyOf(shared);
    }
  } catch (error) {
    if (error instanceof CanvasSharePolicyRejected) {
      return {
        kind: "refused",
        message: "This artifact holds something a public link cannot carry.",
      };
    }
    throw error;
  }
  const { images } = shared;
  if (canvasExportBodyByteLength(body) > CANVAS_EXPORT_BODY_MAX_BYTES) return { kind: "too-large" };
  return {
    kind: "rendered",
    title: shared.title,
    body,
    writesDesignMarkup: shared.blocks.some((block) => block.kind === "design"),
    ...(images === undefined ? {} : { images }),
  };
}

/** A described destination never carries a choice; only the host adds one. */
function withoutChoice(
  destination: CanvasExportDestination | undefined,
): CanvasExportDestination | undefined {
  if (destination?.link === undefined) return destination;
  const { link: _link, ...described } = destination;
  return described;
}

/** One digest over a share document: its body, then each image's name and digest. */
function digestOfShare(body: string, images: ReadonlyArray<CanvasShareImage>): string {
  const hash = createHash("sha256").update(body).update("\0");
  for (const image of images) {
    hash.update(String(image.imageRef)).update("\0").update(image.sha256).update("\0");
  }
  return `sha256:${hash.digest("hex")}`;
}

function digestOf(body: string): string {
  return `sha256:${createHash("sha256").update(body).digest("hex")}`;
}

/** One digest over the set: each file's name and bytes, in writing order. */
function digestOfFiles(
  files: ReadonlyArray<{ readonly name: string; readonly bytes: Uint8Array }>,
): string {
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(file.name).update("\0").update(file.bytes).update("\0");
  }
  return `sha256:${hash.digest("hex")}`;
}

/**
 * The approved destination, with the audience the person chose folded in.
 *
 * Without a choice the destination's own description stands. A choice only
 * ever reaches a destination that offered an audience on its card — one that
 * described none never hears a choice — and it only ever adds the audience
 * field, so a destination the person never confirmed still cannot replace an
 * existing file.
 */
function confirmedDestination(
  destination: CanvasExportDestination | undefined,
  visibility: CanvasExportVisibility | undefined,
  link: CanvasExportLinkChoice | undefined,
): CanvasExportDestination | undefined {
  if (destination === undefined) return undefined;
  const withVisibility =
    visibility === undefined || destination.visibility === undefined
      ? destination
      : { ...destination, visibility };
  // A link destination always hears an expiry: the person's choice, or the
  // default the card showed them. A destination that offered no terms hears
  // no choice, as with the audience.
  if (destination.linkTerms === undefined) return withVisibility;
  const choice: CanvasExportLinkChoice = link ?? {
    expiry: { kind: "days", days: destination.linkTerms.defaultExpiryDays },
  };
  if (destination instanceof PublicLinkDestination) {
    return new PublicLinkDestination(destination.review, choice);
  }
  return { ...withVisibility, link: choice };
}
