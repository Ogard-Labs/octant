import { trimTrailingUrlPunctuation } from "./trimTrailing";
import { designBrandTokenRefusal, withDrawnDesignAssetAddresses } from "./canvasDesignFrameKit";
import { canvasBrandWithoutFaces } from "./canvasLibraryPolicy";
import { designJsxAsPlainScript, type CanvasJsxTransform } from "./canvasDesignJsx";
import {
  CANVAS_DOCUMENT_MAX_FOOTNOTE_LENGTH,
  CANVAS_DOCUMENT_MAX_FOOTNOTES,
  canvasDocumentProse,
  canvasPlainProse,
  canvasPlainReading,
  type CanvasDocumentProse,
} from "./canvasDocumentPolicy";
import {
  CANVAS_SHARE_IMAGES_MAX_BYTES,
  CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION,
  CANVAS_SHARE_MAX_IMAGES,
  CANVAS_SHARE_SCHEMA_VERSION,
  CanvasShareImageRef,
  decodeCanvasStaticExportRequest,
  type CanvasShareDocumentSetup,
  type CanvasShareImage,
  type CanvasRedactedProvenance,
  type CanvasStaticExportBlock,
  type CanvasStaticExportDocument,
  type CanvasStaticExportRequest,
  type CanvasStaticExportSourceEntry,
} from "@octant/contracts/canvas-share";
import { spreadsheetTotalsRowValues } from "./canvasSpreadsheetSheetTools";
import { canvasDashboardSharedFilters } from "./canvasDashboardFilters";
import { canvasSheetReadingRows } from "./canvasSheetReadings";
import {
  spreadsheetSummaryTables,
  type SpreadsheetComputedSummary,
} from "./canvasSpreadsheetSummary";
import {
  CANVAS_MAX_SPREADSHEET_ROWS,
  CANVAS_SHEET_READING_MAX_ROWS,
  canvasBrandScheme,
  canvasImageBlockAssets,
  decodeCanvasBlockId,
  canvasTableRowCells,
  type CanvasBarListRow,
  type CanvasChartPoint,
  type CanvasBlock,
  type CanvasDeckSlide,
  type CanvasDefinition,
  type CanvasRichTextBlock,
  type CanvasDesignAsset,
  type CanvasSpreadsheetColumn,
  type CanvasSpreadsheetRow,
  type CanvasSpreadsheetSheet,
  type CanvasVersion,
} from "@octant/contracts/canvas";
import type { UtcTimestamp } from "@octant/contracts/events";
import { Schema } from "effect";
import {
  CANVAS_PUBLIC_SHARE_SUMMARY_MAX_CHARS,
  CANVAS_PUBLIC_SHARE_WIRE_VERSION,
  canvasPublicShareDocumentTextBytes,
  decodeCanvasPublicShareDocument,
  type CanvasPublicShareDocument,
} from "@octant/contracts/canvas-public-share";

export type CanvasShareDenialCode =
  | "malformed-request"
  | "sharing-disabled"
  | "consent-required"
  | "scope-mismatch"
  | "stale-version"
  | "unsafe-payload"
  | "unsupported-channel";

export class CanvasSharePolicyRejected extends Error {
  override readonly name = "CanvasSharePolicyRejected";

  constructor(
    readonly denialCode: CanvasShareDenialCode,
    message: string,
  ) {
    super(message);
  }
}

function reject(code: CanvasShareDenialCode, message: string): never {
  throw new CanvasSharePolicyRejected(code, message);
}

const SECRET_KEY_PATTERN =
  /(?:password|passwd|secret|token|api[_-]?key|authorization|cookie|credential|private[_-]?key)/i;
const SECRET_VALUE_PATTERN =
  /(?:ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-proj-[A-Za-z0-9._-]{10,}|sk-[A-Za-z0-9]{10,}|AKIA[0-9A-Z]{16}|Basic\s+[A-Za-z0-9+/=]{12,}|Bearer\s+[A-Za-z0-9._~+/=-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;
const FILE_PATH_PATTERN =
  /(?:^|[\s"'`()[\]{}<>|,;])(?:file:\/\/\/?[^\s"'`<>]+|\/(?:[A-Za-z0-9._-]+\/)+[A-Za-z0-9._-]+|\.\.(?:\/|\\)|[A-Za-z]:\\[^\s"'`<>]*)/i;
const CREDENTIAL_QUERY_KEY_PATTERN =
  /^(?:token|access_token|id_token|refresh_token|auth|authorization|signature|sig|x-amz-signature|x-amz-credential|x-amz-security-token|api[_-]?key|key|password|passwd|secret|session|code|jwt)$/i;

export interface CanvasSharePolicyContext {
  readonly sharingEnabled: boolean;
  readonly hostId: string;
  readonly projectId: string;
  readonly nowIso: UtcTimestamp | string;
  /**
   * Authoritative local-user principal for the export request. When provided,
   * consent.acknowledgedBy must match this identity exactly.
   */
  readonly actor: {
    readonly kind: "local-user";
    readonly actorId: string;
  };
}

function extractCandidateUrls(value: string): string[] {
  const candidates = new Set<string>();
  const trimmed = value.trim();
  if (trimmed) candidates.add(trimmed);
  for (const match of embeddedUrls(value)) {
    candidates.add(trimTrailingUrlPunctuation(match));
  }
  return [...candidates];
}

const URL_SCHEME_CHAR = /^[A-Za-z0-9+.-]$/;
const URL_SCHEME_START = /^[A-Za-z]$/;
const URL_END_CHAR = /[\s"'`<>]/;

/**
 * Every `scheme://rest` run in the text, found by a linear scan from each
 * `://`. A single regex over the whole text backtracked quadratically on a
 * long run of scheme letters with no `://`, and public links now feed this
 * text from outside the host.
 */
function embeddedUrls(value: string): string[] {
  const found: string[] = [];
  let from = 0;
  for (;;) {
    const separator = value.indexOf("://", from);
    if (separator < 0) return found;
    let start = separator;
    while (start > 0 && URL_SCHEME_CHAR.test(value.charAt(start - 1))) start -= 1;
    while (start < separator && !URL_SCHEME_START.test(value.charAt(start))) start += 1;
    let end = separator + 3;
    while (end < value.length && !URL_END_CHAR.test(value.charAt(end))) end += 1;
    if (start < separator && end > separator + 3) found.push(value.slice(start, end));
    from = Math.max(end, separator + 3);
  }
}

function assertNoCredentialBearingUrl(value: string, path: string): void {
  for (const candidate of extractCandidateUrls(value)) {
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      continue;
    }

    // file: URLs disclose host filesystem locations even without credentials.
    if (parsed.protocol === "file:") {
      reject("unsafe-payload", `Artifact export field ${path} contains a filesystem URL.`);
    }

    // Any scheme may carry userinfo credentials (for example postgres://user:pass@host/db).
    if (parsed.username !== "" || parsed.password !== "") {
      reject(
        "unsafe-payload",
        `Artifact export field ${path} contains a credential-bearing URL userinfo segment.`,
      );
    }

    for (const [key] of parsed.searchParams) {
      if (SECRET_KEY_PATTERN.test(key) || CREDENTIAL_QUERY_KEY_PATTERN.test(key)) {
        reject(
          "unsafe-payload",
          `Artifact export field ${path} contains a credential-bearing URL query parameter.`,
        );
      }
    }

    // Signed/query-token URLs sometimes hide credentials only in the fragment.
    if (parsed.hash.includes("=")) {
      const fragmentQuery = parsed.hash.startsWith("#") ? parsed.hash.slice(1) : parsed.hash;
      const fragmentParams = new URLSearchParams(fragmentQuery);
      for (const [key] of fragmentParams) {
        if (SECRET_KEY_PATTERN.test(key) || CREDENTIAL_QUERY_KEY_PATTERN.test(key)) {
          reject(
            "unsafe-payload",
            `Artifact export field ${path} contains a credential-bearing URL fragment parameter.`,
          );
        }
      }
    }
  }
}

function assertNoSecretShape(value: unknown, path: string): void {
  if (value === null || typeof value === "boolean" || typeof value === "number") {
    return;
  }
  if (typeof value === "string") {
    if (SECRET_VALUE_PATTERN.test(value) || FILE_PATH_PATTERN.test(value)) {
      reject(
        "unsafe-payload",
        `Artifact export field ${path} contains a forbidden secret or path shape.`,
      );
    }
    assertNoCredentialBearingUrl(value, path);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertNoSecretShape(entry, `${path}[${index}]`));
    return;
  }
  if (typeof value === "object") {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_PATTERN.test(key)) {
        reject(
          "unsafe-payload",
          `Artifact export field ${path}.${key} uses a forbidden secret key.`,
        );
      }
      assertNoSecretShape(entry, `${path}.${key}`);
    }
  }
}

/**
 * An image the host resolved for a share, under the Canvas version's own
 * authority, before the share was built: the sniffed raster type, the bytes
 * as base64, their length, and their SHA-256 in hex.
 */
export interface CanvasShareResolvedImage {
  readonly mediaType: CanvasShareImage["mediaType"];
  readonly data: string;
  readonly byteLength: number;
  readonly sha256: string;
}

/** Resolved images by the key `canvasShareImageKey` gives their source. */
export type CanvasShareResolvedImages = ReadonlyMap<string, CanvasShareResolvedImage>;

/**
 * One image a document displays, named the way the host resolves it: an
 * image a block or design shows, or the still of a deck slide that runs
 * script, which the host draws from the slide's running page.
 */
export type CanvasShareImageSource = CanvasDesignAsset["source"] | CanvasShareSlideStillSource;

/** The still of a deck slide that shows a design that runs script. */
export interface CanvasShareSlideStillSource {
  readonly kind: "slide-still";
  readonly deckBlockId: CanvasBlock["blockId"];
  readonly slideId: CanvasDeckSlide["slideId"];
}

/**
 * A key that names one image source, so an image shown twice, by an image
 * block and a design or by two designs, is resolved and carried once.
 */
export function canvasShareImageKey(source: CanvasShareImageSource): string {
  switch (source.kind) {
    case "generated-image":
      return `generated-image:${String(source.imageId)}`;
    case "browser-capture":
      return `browser-capture:${String(source.captureId)}`;
    case "project-file":
      return `project-file:${source.path}`;
    case "kept-image":
      return `kept-image:${source.sha256}`;
    case "slide-still":
      return `slide-still:${String(source.deckBlockId)}:${String(source.slideId)}`;
  }
}

/**
 * The images a document displays, which a share carries (maintainer
 * decision, 2026-11-22): each image block's picture (a generated image, a
 * Project file, or a Browser capture), and every image a design declares and
 * shows. An image is carried only when the document shows it; nothing else on
 * this computer leaves.
 */
export function canvasShareImageSources(
  definition: Pick<CanvasDefinition, "blocks">,
): ReadonlyArray<CanvasShareImageSource> {
  const sources = new Map<string, CanvasShareImageSource>();
  const add = (source: CanvasShareImageSource) => {
    const key = canvasShareImageKey(source);
    if (!sources.has(key)) sources.set(key, source);
  };
  for (const block of definition.blocks) {
    if (block.kind === "image") {
      for (const asset of canvasImageBlockAssets(block)) add(asset.source);
    }
    if (block.kind === "design") {
      const shown = designAssetsShown(block);
      for (const asset of block.assets ?? []) {
        if (shown.has(String(asset.assetId))) add(asset.source);
      }
    }
  }
  // A slide that runs script leaves as the picture the host takes of it, so
  // its still is drawn only for a slide the share shows.
  const running = runningDesignsOf(definition.blocks);
  for (const block of definition.blocks) {
    if (block.kind !== "deck") continue;
    for (const slide of block.slides) {
      if (running.has(String(slide.blockId))) {
        add({ kind: "slide-still", deckBlockId: block.blockId, slideId: slide.slideId });
      }
    }
  }
  return [...sources.values()];
}

/** The designs that run script, which a deck's slide shows as its still. */
function runningDesignsOf(blocks: ReadonlyArray<CanvasBlock>): ReadonlySet<string> {
  return new Set(
    blocks
      .filter((block) => block.kind === "design" && block.runsScript === true)
      .map((block) => String(block.blockId)),
  );
}

/**
 * The declared assets a design's frames or stylesheet actually name in an
 * image position. A declared image nothing names is never shown, so a share
 * never carries it.
 */
function designAssetsShown(
  block: Pick<Extract<CanvasBlock, { readonly kind: "design" }>, "styles" | "frames">,
): ReadonlySet<string> {
  const shown = new Set<string>();
  // A reference inside a comment is never drawn, so it does not show the
  // image; comments are found the way a browser reads the markup.
  const collect = (assetId: string) => {
    shown.add(assetId);
    return "";
  };
  withDrawnDesignAssetAddresses(block.styles ?? "", "css", collect);
  for (const frame of block.frames) withDrawnDesignAssetAddresses(frame.html, "html", collect);
  return shown;
}

const decodeShareImageRef = Schema.decodeSync(CanvasShareImageRef);

/**
 * The images one share carries, named in the order the blocks first show
 * them, each once however often it is shown. An image the host did not
 * resolve, or one past the share's image count or budget, is not carried and
 * its block reads as its description.
 */
class SharedImages {
  readonly #resolved: CanvasShareResolvedImages;
  readonly #refs = new Map<string, CanvasShareImageRef>();
  readonly #images: CanvasShareImage[] = [];
  #spent = 0;

  constructor(resolved: CanvasShareResolvedImages) {
    this.#resolved = resolved;
  }

  refFor(source: CanvasShareImageSource): CanvasShareImageRef | undefined {
    const key = canvasShareImageKey(source);
    const known = this.#refs.get(key);
    if (known !== undefined) return known;
    const image = this.#resolved.get(key);
    if (image === undefined) return undefined;
    if (
      this.#images.length >= CANVAS_SHARE_MAX_IMAGES ||
      this.#spent + image.byteLength > CANVAS_SHARE_IMAGES_MAX_BYTES
    ) {
      return undefined;
    }
    const imageRef = decodeShareImageRef(`image-${String(this.#images.length + 1)}`);
    this.#refs.set(key, imageRef);
    this.#images.push({
      imageRef,
      mediaType: image.mediaType,
      byteLength: image.byteLength,
      sha256: image.sha256,
      data: image.data,
    });
    this.#spent += image.byteLength;
    return imageRef;
  }

  get images(): ReadonlyArray<CanvasShareImage> {
    return this.#images;
  }
}

/** A shared block names the newest Canvas version this share version represents. */
function sharedBlockVersion(block: CanvasStaticExportBlock): CanvasStaticExportBlock {
  return block.schemaVersion > CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION
    ? { ...block, schemaVersion: CANVAS_SHARE_MAX_BLOCK_SCHEMA_VERSION }
    : block;
}

/**
 * A sheet as a share carries it. Its validation, banding, and data bars are
 * the grid's tools, which the share version predates, so they stay on the
 * host; its totals leave as a last row of values, so a reader sees the sums
 * the grid draws. A sheet already at its row limit leaves without them, and
 * so does a sheet a running design reads (`withTotals` false): the design
 * reads only the sheet's own rows in Octant and must read the same rows from
 * the share, not a sum it would count again.
 */
function sharedSheet(sheet: CanvasSpreadsheetSheet, withTotals: boolean): SharedSheet {
  const { banded: _banded, dataBars: _dataBars, summaries: _summaries, ...rest } = sheet;
  const plain = ({ validation: _validation, total: _total, ...column }: CanvasSpreadsheetColumn) =>
    column;
  const [firstColumn, ...otherColumns] = rest.columns;
  const totals = withTotals ? spreadsheetTotalsRowValues(sheet) : undefined;
  const rows =
    totals === undefined || sheet.rows.length >= CANVAS_MAX_SPREADSHEET_ROWS
      ? rest.rows
      : [...rest.rows, { id: totalsRowId(rest.rows), cells: totals }];
  // A summary leaves as the table the host computed from the sheet's own
  // rows, before the totals row joins them, so a share never computes.
  const summaries = spreadsheetSummaryTables(sheet).map((table) => ({
    summaryId: table.summaryId,
    title: table.title,
    columns: table.columns,
    rows: table.rows,
    total: table.total,
  }));
  return {
    ...rest,
    columns: [plain(firstColumn), ...otherColumns.map(plain)],
    rows,
    ...(summaries.length === 0 ? {} : { summaries }),
  };
}

/** A sheet as a share carries it, with its summaries as computed tables. */
type SharedSheet = Omit<CanvasSpreadsheetSheet, "summaries"> & {
  readonly summaries?: ReadonlyArray<SpreadsheetComputedSummary>;
};

/**
 * The blocks a design in the share names in its `data`, which it reads with
 * `octant.data` when it runs from the share.
 */
function blocksReadByDesigns(blocks: ReadonlyArray<CanvasBlock>): ReadonlySet<string> {
  const read = new Set<string>();
  for (const block of blocks) {
    if (block.kind !== "design") continue;
    for (const source of block.data ?? []) read.add(String(source.blockId));
  }
  return read;
}

/**
 * The tables a share holds. A table's rows leave as their cells without the
 * ids a slide's builds name, so a slide showing one leaves without builds.
 */
function tablesOf(blocks: ReadonlyArray<CanvasBlock>): ReadonlySet<string> {
  return new Set(
    blocks.filter((block) => block.kind === "table").map((block) => String(block.blockId)),
  );
}

function totalsRowId(rows: ReadonlyArray<CanvasSpreadsheetRow>): CanvasSpreadsheetRow["id"] {
  const taken = new Set(rows.map((row) => String(row.id)));
  let id = "totals";
  for (let suffix = 2; taken.has(id); suffix += 1) id = `totals-${String(suffix)}`;
  return id as CanvasSpreadsheetRow["id"];
}

/**
 * A design as it leaves: its frames, as written. The secret filter reads
 * values, and markup is not one, so only what a pattern can still recognise
 * anywhere in text is refused here: a token or key in a known shape. Host
 * paths are not searched for, because every closing tag reads as one.
 */
function sharedDesign(
  block: Extract<CanvasBlock, { readonly kind: "design" }>,
  images: SharedImages,
): CanvasStaticExportBlock {
  // A share carries no declared face, so a brand that names one falls back
  // to the faces after it in each stack, as a reader without it would see.
  // Components stay behind: their instances are already drawn in the frames.
  // Motion stays behind too: it says how long a recording lasts, and a reader
  // of a share records nothing.
  const { assets: declared, fonts, components: _components, motion: _motion, ...unfaced } = block;
  const design =
    unfaced.brand === undefined || fonts === undefined
      ? unfaced
      : {
          ...unfaced,
          brand: canvasBrandWithoutFaces(
            unfaced.brand,
            fonts.map((font) => font.family),
          ),
        };
  // The images a frame shows leave with it, as the host resolved them; one
  // the host could not resolve draws as a placeholder.
  const shown = designAssetsShown(block);
  const assets = (declared ?? []).flatMap((asset) => {
    if (!shown.has(String(asset.assetId))) return [];
    const imageRef = images.refFor(asset.source);
    return imageRef === undefined ? [] : [{ assetId: asset.assetId, imageRef }];
  });
  const markup = [design.styles ?? "", ...design.frames.map((frame) => frame.html)];
  if (markup.some((text) => SECRET_VALUE_PATTERN.test(text))) {
    reject(
      "unsafe-payload",
      `Artifact design ${block.blockId} holds what reads as a credential in its markup.`,
    );
  }
  // A brand leaves as validated values: the same rule that admitted it to the
  // Canvas is applied again, so a share never carries a token that could end a
  // declaration or load something in the viewer.
  for (const [name, value] of Object.entries(design.brand ?? {})) {
    const refusal = designBrandTokenRefusal(name, value);
    if (refusal !== undefined) {
      reject("unsafe-payload", `Artifact design ${block.blockId} brand ${refusal}.`);
    }
  }
  // Everything about the design that is not markup is a value like any other
  // block's, ids included, and the acknowledgement does not cover it.
  const { styles: _styles, frames, ...values } = design;
  assertNoSecretShape(
    { ...values, frames: frames.map(({ html: _html, notes: _notes, ...frame }) => frame) },
    `block.${block.blockId}`,
  );
  // Presenter notes are the author's, like speaker notes in a deck: a share or
  // public link carries the slides, never what the presenter meant to say.
  const withoutNotes = {
    ...design,
    frames: design.frames.map(({ notes: _notes, ...frame }) => frame),
    ...(assets.length === 0 ? {} : { assets }),
  };
  return withoutNotes as CanvasStaticExportBlock;
}

function sanitizeBlock(
  block: CanvasBlock,
  markupAcknowledged: boolean,
  images: SharedImages,
  readByDesigns: ReadonlySet<string>,
  rowsWithoutIds: ReadonlySet<string> = new Set(),
  runningDesigns: ReadonlySet<string> = new Set(),
): CanvasStaticExportBlock {
  // Drop live source ids from reference-like blocks so the offline snapshot
  // cannot be used to re-resolve host-local authority later.
  switch (block.kind) {
    case "citation":
    case "code-excerpt":
    case "diff":
    case "source-reference":
    case "artifact-reference":
    case "file-reference":
    case "preview-reference":
    case "browser-reference":
    case "evidence-reference": {
      const { sourceId: _sourceId, ...rest } = block as CanvasBlock & { sourceId?: string };
      assertNoSecretShape(rest, `block.${block.blockId}`);
      return rest as CanvasStaticExportBlock;
    }
    case "image": {
      // A generated image's id, a kept copy's digest, and a capture id are
      // host identity like a source id, so they never leave; the picture itself
      // does, as one of the share's images. The share service predates an
      // image's title and badge, so they lead the caption as text instead.
      const {
        sourceId: _sourceId,
        generatedImageId: _generatedImageId,
        keptImage: _keptImage,
        browserCaptureId: _browserCaptureId,
        title,
        badge,
        caption,
        ...rest
      } = block;
      const sharedCaption = [
        [badge === undefined ? undefined : `[${badge.label}]`, title]
          .filter((part) => part !== undefined)
          .join(" "),
        caption,
      ]
        .filter((part) => part !== undefined && part !== "")
        .join(": ");
      const shared = sharedCaption === "" ? rest : { ...rest, caption: sharedCaption };
      assertNoSecretShape(shared, `block.${block.blockId}`);
      const [asset] = canvasImageBlockAssets(block);
      const imageRef = asset === undefined ? undefined : images.refFor(asset.source);
      return (imageRef === undefined ? shared : { ...shared, imageRef }) as CanvasStaticExportBlock;
    }
    case "video": {
      // A generated video's job id is host authority and raw video bytes never
      // leave the host in a static export or public share, nor the moment of
      // them a poster shows.
      const { generatedVideoJobId: _generatedVideoJobId, posterAt: _posterAt, ...rest } = block;
      assertNoSecretShape(rest, `block.${block.blockId}`);
      return rest as CanvasStaticExportBlock;
    }
    case "spreadsheet": {
      const withTotals = !readByDesigns.has(String(block.blockId));
      // Named ranges stay behind: a share carries the values the host
      // worked out, and nothing in a share evaluates a formula again.
      const { names: _names, ...book } = block;
      const [first, ...rest] = book.sheets;
      const sheets: readonly [SharedSheet, ...SharedSheet[]] = [
        sharedSheet(first, withTotals),
        ...rest.map((sheet) => sharedSheet(sheet, withTotals)),
      ];
      const shared = { ...book, sheets };
      assertNoSecretShape(shared, `block.${block.blockId}`);
      return shared as CanvasStaticExportBlock;
    }
    case "choice": {
      // An option that stands for a look or a template names a Canvas of
      // this host; the choice leaves as its questions, without that link.
      const { candidates: _candidates, ...shared } = block;
      assertNoSecretShape(shared, `block.${block.blockId}`);
      return shared as CanvasStaticExportBlock;
    }
    case "flow": {
      const { scenarios: _scenarios, ...flowRest } = block;
      const screens = flowRest.screens.map(({ presentation: _presentation, ...screen }) => screen);
      // A transition's motion stays behind, as a deck's does: a share draws a
      // flow's screens and moves between them without motion, so a flow that
      // names one still leaves at a share version its service already reads.
      const edges = flowRest.edges.map(
        ({
          action: _action,
          validateScreen: _validateScreen,
          asyncOutcome: _asyncOutcome,
          transition: _transition,
          ...edge
        }) => edge,
      );
      // A flow that never named its layout is laid out automatically; the
      // share names that, since its readers expect a layout on every flow.
      const shared = { ...flowRest, layout: flowRest.layout ?? "auto", screens, edges };
      assertNoSecretShape(shared, `block.${block.blockId}`);
      return shared as CanvasStaticExportBlock;
    }
    case "design":
      // A design's markup leaves as written, so it leaves only when the
      // person sharing it has said they know that.
      if (!markupAcknowledged) {
        return reject(
          "consent-required",
          `Artifact design ${block.blockId} is markup, which is shared as written; sharing it needs that acknowledgement.`,
        );
      }
      return sharedDesign(block, images);
    case "deck": {
      // A deck's notes are the presenter's, which never leave the host. Its
      // transition stays too: a share moves between slides without motion.
      // A slide's builds leave (share version 33), so a share steps through
      // them as Present does, except on a table, whose rows leave without
      // the ids a build names: that slide is drawn finished. A slide that
      // runs script leaves with its still (share version 34), the picture
      // the host took of its running page, as one of the share's images; a
      // slide the host could not draw leaves without one.
      const { transition: _transition, ...rest } = block;
      const slides = block.slides.map(({ notes: _notes, builds, ...slide }) => {
        const kept =
          builds === undefined || rowsWithoutIds.has(String(slide.blockId))
            ? slide
            : { ...slide, builds };
        if (!runningDesigns.has(String(slide.blockId))) return kept;
        const still = images.refFor({
          kind: "slide-still",
          deckBlockId: block.blockId,
          slideId: slide.slideId,
        });
        return still === undefined ? kept : { ...kept, still };
      });
      const shared = { ...rest, slides };
      assertNoSecretShape(shared, `block.${block.blockId}`);
      return shared as CanvasStaticExportBlock;
    }
    case "plan": {
      const tasks = block.tasks.map(({ sourceIds: _sourceIds, ...task }) => task);
      const shared = { ...block, tasks };
      assertNoSecretShape(shared, `block.${block.blockId}`);
      return shared;
    }
    case "chart": {
      // Share version 11 predates a chart's title, subtitle, and point
      // callouts, and the share service refuses a format it does not know, so
      // a shared chart leaves as its readings and the Canvas around it names it.
      // An orientation, scale, unit, reference lines, value labels, and small
      // multiples arrived after the share service last changed, so they stay
      // behind too and the shared chart draws its readings upright on a
      // linear axis, its series together in one chart. A waterfall step's
      // total and a bullet row's target and bands are readings rather than
      // callouts, so they leave with the share (share version 29). A data
      // story leaves whole, its steps' text and the state each sets, which a
      // public link writes in order under the readings (share version 30).
      const withoutCallout = ({ note: _note, emphasis: _emphasis, ...point }: CanvasChartPoint) =>
        point;
      const {
        title: _title,
        subtitle: _subtitle,
        sourceSheet: _sourceSheet,
        orientation: _orientation,
        scale: _scale,
        unit: _unit,
        referenceLines: _referenceLines,
        valueLabels: _valueLabels,
        smallMultiples: _smallMultiples,
        ...rest
      } = block;
      const shared = {
        ...rest,
        series: rest.series.map((series) => {
          const [first, ...others] = series.points;
          return {
            ...series,
            points: [withoutCallout(first), ...others.map(withoutCallout)] as const,
          };
        }),
      };
      assertNoSecretShape(shared, `block.${block.blockId}`);
      return shared;
    }
    case "dashboard": {
      // The filters name the live sheet's columns, which a share's reader
      // cannot read; a snapshot carries them as the host works them out
      // (`withSharedDashboardFilters`), and a public link leaves without them.
      const { filters: _filters, ...shared } = block;
      assertNoSecretShape(shared, `block.${block.blockId}`);
      return shared;
    }
    case "metric": {
      // A target arrived after the share service last changed, so a shared
      // metric reads its value and caption without the target's tone. The
      // sheet it reads stays behind as an address: the value is already the
      // sheet's, and a snapshot carries the rows behind it on their own
      // (`withSharedSheetRows`).
      const { target: _target, sourceSheet: _sourceSheet, ...shared } = block;
      assertNoSecretShape(shared, `block.${block.blockId}`);
      return shared;
    }
    case "table": {
      // A row id is the identity a comment anchors to. A snapshot carries no
      // comments, so the rows leave as their cells in the author's order. A
      // table drawn from a sheet leaves as the rows it read, its address
      // behind.
      const { sourceSheet: _sourceSheet, ...table } = block;
      const shared = { ...table, rows: table.rows.map(canvasTableRowCells) };
      assertNoSecretShape(shared, `block.${block.blockId}`);
      return shared;
    }
    case "treemap": {
      const nodes = block.nodes.map(({ sourceId: _sourceId, ...node }) => node);
      const shared = { ...block, nodes };
      assertNoSecretShape(shared, `block.${block.blockId}`);
      return shared;
    }
    case "bar-list": {
      const withoutSource = ({ sourceId: _sourceId, ...row }: CanvasBarListRow) => row;
      const [first, ...rest] = block.rows;
      const shared = {
        ...block,
        rows: [withoutSource(first), ...rest.map(withoutSource)] as const,
      };
      assertNoSecretShape(shared, `block.${block.blockId}`);
      return shared;
    }
    default:
      assertNoSecretShape(block, `block.${block.blockId}`);
      return block as CanvasStaticExportBlock;
  }
}

function redactProvenance(definition: CanvasDefinition): CanvasRedactedProvenance {
  const provenance = definition.provenance;
  // A share names the Project it was taken from; a Canvas owned by its thread
  // has none, so it is not shared (see `authorizeCanvasShareRequest`).
  if (provenance.projectId === null) {
    reject("scope-mismatch", THREAD_OWNED_SHARE_REFUSAL);
  }
  return {
    hostId: provenance.hostId,
    projectId: provenance.projectId,
    mode: provenance.mode,
    threadId: provenance.threadId,
    createdAt: provenance.createdAt,
    providerLabel: "provider",
    modelLabel: (() => {
      const modelLabel = String(provenance.modelId);
      assertNoSecretShape(modelLabel, "provenance.modelLabel");
      return modelLabel;
    })(),
    actorKind: provenance.actor.kind,
  };
}

function redactSources(definition: CanvasDefinition): CanvasStaticExportSourceEntry[] {
  return definition.sourceManifest.map((entry) => {
    assertNoSecretShape(entry.displayName, "source.displayName");
    assertNoSecretShape(entry.opaqueRef, "source.opaqueRef");
    return {
      sourceId: entry.sourceId,
      kind: entry.kind,
      displayName: entry.displayName,
      opaqueRef: entry.opaqueRef,
    };
  });
}

/**
 * Validate explicit consent and host/project binding before any export body is
 * built. Local-only hosts keep full Canvas use when sharingEnabled is false.
 */
export function validateCanvasStaticExportRequest(input: {
  readonly request: unknown;
  readonly current: CanvasVersion;
  readonly context: CanvasSharePolicyContext;
}): CanvasStaticExportRequest {
  let request: CanvasStaticExportRequest;
  try {
    request = decodeCanvasStaticExportRequest(input.request);
  } catch {
    reject("malformed-request", "Artifact static export request is malformed.");
  }

  if (!input.context.sharingEnabled) {
    reject("sharing-disabled", "Artifact sharing is disabled; local use remains available.");
  }
  if (request.channel !== "static-export") {
    reject("unsupported-channel", "Only static artifact export is available in this slice.");
  }
  if (
    request.consent.acknowledgedOfflineSnapshot !== true ||
    request.consent.acknowledgedNoCredentials !== true
  ) {
    reject("consent-required", "Artifact static export requires explicit dual consent.");
  }
  if (request.consent.acknowledgedBy.kind !== "local-user") {
    reject(
      "consent-required",
      "Artifact static export consent must be acknowledged by a local user.",
    );
  }
  if (input.context.actor.kind !== "local-user") {
    reject(
      "consent-required",
      "Artifact static export requires an authenticated local-user caller.",
    );
  }
  if (
    request.consent.acknowledgedBy.kind !== input.context.actor.kind ||
    String(request.consent.acknowledgedBy.actorId) !== String(input.context.actor.actorId)
  ) {
    reject(
      "consent-required",
      "Artifact static export consent must match the authenticated local-user caller.",
    );
  }
  if (String(request.canvasId) !== String(input.current.canvasId)) {
    reject("scope-mismatch", "Artifact export does not match the artifact identity.");
  }
  if (String(request.versionId) !== String(input.current.versionId)) {
    reject("scope-mismatch", "Artifact export does not match the artifact version identity.");
  }
  if (request.expectedSequence !== input.current.sequence) {
    reject("stale-version", "Artifact export expected sequence is stale.");
  }
  if (
    request.hostId !== input.context.hostId ||
    request.hostId !== input.current.definition.provenance.hostId
  ) {
    reject("scope-mismatch", "Artifact export host does not match the authoritative host.");
  }
  if (input.current.definition.provenance.projectId === null) {
    reject("scope-mismatch", THREAD_OWNED_SHARE_REFUSAL);
  }
  if (
    String(request.projectId) !== String(input.context.projectId) ||
    String(request.projectId) !== String(input.current.definition.provenance.projectId)
  ) {
    reject("scope-mismatch", "Artifact export Project does not match the authoritative Project.");
  }
  return request;
}

/**
 * The images a share of this definition would carry, named and ordered as
 * the share would name them, for a panel that shows the person exactly what
 * leaves before they agree. A block the share would refuse adds none.
 */
export function canvasShareImagesFor(
  definition: Pick<CanvasDefinition, "blocks">,
  resolved: CanvasShareResolvedImages,
): ReadonlyArray<CanvasShareImage> {
  const images = new SharedImages(resolved);
  const readByDesigns = blocksReadByDesigns(definition.blocks);
  const rowsWithoutIds = tablesOf(definition.blocks);
  const running = runningDesignsOf(definition.blocks);
  for (const block of definition.blocks) {
    try {
      sanitizeBlock(block, true, images, readByDesigns, rowsWithoutIds, running);
    } catch {
      // The share refuses this block; what it would have shown never leaves.
    }
  }
  return images.images;
}

// A share record and its snapshot name the Project they were taken from, and
// a reader's access is judged against that Project. A Chat Canvas owned by
// its thread has none, so sharing it is refused rather than given a Project
// it does not belong to.
const THREAD_OWNED_SHARE_REFUSAL =
  "An artifact that belongs to a Chat thread outside a Project cannot be shared.";

/**
 * The blocks a share carries: every block but those of a discarded
 * direction. Anything drawn for a share, its slides' stills included, is
 * drawn from these, so it shows nothing the share leaves behind.
 */
export function canvasShareActiveBlocks(
  definition: Pick<CanvasDefinition, "blocks" | "directions">,
): ReadonlyArray<CanvasBlock> {
  const directions = definition.directions;
  if (directions === undefined || directions.length === 0) return definition.blocks;
  const discardedBlockIds = new Set<string>();
  for (const direction of directions) {
    if (direction.status !== "discarded") continue;
    for (const blockId of direction.blockIds) discardedBlockIds.add(String(blockId));
  }
  if (discardedBlockIds.size === 0) return definition.blocks;
  return definition.blocks.filter((block) => !discardedBlockIds.has(String(block.blockId)));
}

/**
 * The blocks a share draws, each as the document reads it: a figure's caption
 * leaves the block for the share's document part, and prose has its
 * references written as their numbers ("Figure 2"), its footnote calls as
 * `[n]`, and each Canvas or thread it names inline as the name alone, its
 * notes drawn at the end. Prose that held only footnotes is left
 * out, as it draws nothing.
 */
function documentShareBlocks(
  blocks: ReadonlyArray<CanvasBlock>,
  prose: CanvasDocumentProse,
): ReadonlyArray<CanvasBlock> {
  const out: CanvasBlock[] = [];
  for (const block of blocks) {
    let shared: CanvasBlock = block;
    if ("figure" in shared && shared.figure !== undefined) {
      const { figure: _figure, ...rest } = shared;
      shared = rest as CanvasBlock;
    }
    if (shared.kind === "rich-text" || shared.kind === "callout") {
      const text = canvasPlainProse(String(shared.blockId), shared.text, prose);
      if (text.trim().length === 0) continue;
      shared = { ...shared, text };
    }
    out.push(shared);
  }
  return out;
}

/**
 * The document part of a share: its header, whether a contents list leads,
 * each figure's number and caption, and its footnotes as plain text. Absent
 * when the Canvas carries none of them, so an older share keeps its shape.
 */
function clippedNote(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= CANVAS_DOCUMENT_MAX_FOOTNOTE_LENGTH) return trimmed;
  return `${trimmed.slice(0, CANVAS_DOCUMENT_MAX_FOOTNOTE_LENGTH - 1).trimEnd()}…`;
}

function sharedDocumentSetup(
  definition: Pick<CanvasDefinition, "document">,
  prose: CanvasDocumentProse,
): CanvasShareDocumentSetup | undefined {
  const setup = definition.document;
  const figures = [...prose.figures.values()].map((figure) => ({
    blockId: decodeCanvasBlockId(figure.blockId),
    label: figure.label,
    caption: canvasPlainReading(figure.caption, prose),
  }));
  // The write policy holds notes to these bounds from the finished-document
  // version on; a block written before it is held here, so an older Canvas
  // still shares: a note with nothing to read is left out, a long one is cut.
  const notes = prose.footnotes.notes
    .slice(0, CANVAS_DOCUMENT_MAX_FOOTNOTES)
    .map((note) => ({
      number: note.number,
      text: clippedNote(canvasPlainReading(note.text, prose)),
    }))
    .filter((note) => note.text.length > 0);
  const shared: CanvasShareDocumentSetup = {
    ...(setup?.subtitle === undefined ? {} : { subtitle: setup.subtitle }),
    ...(setup?.byline === undefined ? {} : { byline: setup.byline }),
    ...(setup?.date === undefined ? {} : { date: setup.date }),
    ...(setup?.status === undefined ? {} : { status: setup.status }),
    ...(setup?.contents === true ? { contents: true as const } : {}),
    ...(figures.length === 0 ? {} : { figures }),
    ...(notes.length === 0 ? {} : { notes }),
  };
  if (Object.keys(shared).length === 0) return undefined;
  assertNoSecretShape(shared, "document");
  return shared;
}

export function buildCanvasStaticExportDocument(input: {
  readonly request: CanvasStaticExportRequest;
  readonly current: CanvasVersion;
  readonly exportedAt: UtcTimestamp | string;
  /** The generated images the host resolved for this version; absent, none leave. */
  readonly images?: CanvasShareResolvedImages;
}): CanvasStaticExportDocument {
  const definition = input.current.definition;
  const markupAcknowledged = input.request.consent.acknowledgedMarkupSharedAsWritten === true;
  const images = new SharedImages(input.images ?? new Map());
  const active = canvasShareActiveBlocks(definition);
  const prose = canvasDocumentProse(active);
  const readByDesigns = blocksReadByDesigns(active);
  const rowsWithoutIds = tablesOf(active);
  const running = runningDesignsOf(active);
  const blocks = withSharedSheetRows(
    withSharedDashboardFilters(
      documentShareBlocks(active, prose).map((block) =>
        sharedBlockVersion(
          sanitizeBlock(block, markupAcknowledged, images, readByDesigns, rowsWithoutIds, running),
        ),
      ),
      active,
    ),
    active,
  );
  const documentSetup = sharedDocumentSetup(definition, prose);
  assertNoSecretShape(definition.title, "title");
  const exportedAtRaw = String(input.exportedAt);
  if (
    !Number.isFinite(Date.parse(exportedAtRaw)) ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(exportedAtRaw)
  ) {
    reject("malformed-request", "Artifact export timestamp is invalid.");
  }
  const exportedAt = exportedAtRaw as UtcTimestamp;
  const look = sharedLook(definition.designSystem);

  return {
    schemaVersion: CANVAS_SHARE_SCHEMA_VERSION,
    kind: "canvas-static-export-document",
    exportId: input.request.exportId,
    canvasId: input.current.canvasId,
    versionId: input.current.versionId,
    sequence: input.current.sequence,
    exportedAt,
    title: definition.title,
    channel: "static-export",
    sharingEnabled: true,
    provenance: redactProvenance(definition),
    sourceManifest: redactSources(definition),
    blocks,
    ...(images.images.length === 0 ? {} : { images: images.images }),
    ...(look === undefined ? {} : { look }),
    ...(documentSetup === undefined ? {} : { document: documentSetup }),
    threatModelId: "canvas-share-static-export-v1",
  };
}

/**
 * A snapshot's dashboards with the filters their reader sets, as the host
 * works them out from the live sheet (share version 38): the viewer only
 * hides the points a pick leaves out, and computes nothing. A public link
 * runs no script, so its dashboards leave without them.
 */
function withSharedDashboardFilters(
  shared: ReadonlyArray<CanvasStaticExportBlock>,
  live: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<CanvasStaticExportBlock> {
  const dashboards = new Map(
    live.flatMap((block) =>
      block.kind === "dashboard" ? [[String(block.blockId), block] as const] : [],
    ),
  );
  if (dashboards.size === 0) return shared;
  const sharedCharts = new Map(
    shared.flatMap((block) =>
      block.kind === "chart" ? [[String(block.blockId), block.blockId] as const] : [],
    ),
  );
  return shared.map((block) => {
    if (block.kind !== "dashboard") return block;
    const dashboard = dashboards.get(String(block.blockId));
    const worked =
      dashboard === undefined ? undefined : canvasDashboardSharedFilters(dashboard, live);
    // A filter with no values to offer has nothing to pick, and the
    // dashboard then travels unfiltered rather than with a list it refuses.
    const filters = worked?.filters.flatMap((filter): ReadonlyArray<SharedDashboardFilter> => {
      const [value, ...values] = filter.values;
      return value === undefined ? [] : [{ label: filter.label, values: [value, ...values] }];
    });
    const [first, ...rest] = filters ?? [];
    if (worked === undefined || first === undefined || rest.length + 1 !== worked.filters.length) {
      return block;
    }
    const withFilters: SharedDashboardBlock = {
      ...block,
      filters: {
        filters: [first, ...rest],
        charts: worked.charts.flatMap((chart) => {
          const blockId = sharedCharts.get(chart.blockId);
          return blockId === undefined ? [] : [{ blockId, points: chart.points }];
        }),
      },
    };
    assertNoSecretShape(withFilters, `block.${block.blockId}`);
    return withFilters;
  });
}

/**
 * A snapshot's metrics and tables drawn from a sheet, each with the rows
 * behind it as the host reads them (share version 39): values only, the way
 * the shared sheet carries them, so the viewer opens them without a sheet and
 * computes nothing. Only a sheet the share holds lends its rows, and a table
 * whose rows no longer match its range's travels without them. A public link
 * leaves without them.
 */
function withSharedSheetRows(
  shared: ReadonlyArray<CanvasStaticExportBlock>,
  live: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<CanvasStaticExportBlock> {
  const readers = new Map(
    live.flatMap((block) =>
      (block.kind === "metric" || block.kind === "table") && block.sourceSheet !== undefined
        ? [[String(block.blockId), block] as const]
        : [],
    ),
  );
  if (readers.size === 0) return shared;
  const sharedSheets = new Set(
    shared.flatMap((block) => (block.kind === "spreadsheet" ? [String(block.blockId)] : [])),
  );
  return shared.map((block) => {
    if (block.kind !== "metric" && block.kind !== "table") return block;
    const reader = readers.get(String(block.blockId));
    const source = reader?.sourceSheet;
    if (reader === undefined || source === undefined) return block;
    if (!sharedSheets.has(String(source.blockId))) return block;
    const drill = canvasSheetReadingRows(reader, live);
    if (drill === undefined) return block;
    if (drill.rows.length > CANVAS_SHEET_READING_MAX_ROWS) return block;
    if (block.kind === "table" && drill.rows.length !== block.rows.length) return block;
    const [first, ...rest] = drill.columns.map((column) => ({
      id: column.id,
      label: column.label,
      type: column.type,
      ...(column.format === undefined ? {} : { format: column.format }),
      ...(column.currencyCode === undefined ? {} : { currencyCode: column.currencyCode }),
    }));
    if (first === undefined) return block;
    const sheetRows: SharedSheetRows = {
      sheetName: drill.sheetName,
      columns: [first, ...rest],
      rows: drill.rows.map((row) => ({ rowNumber: row.rowNumber, cells: row.cells })),
    };
    const withRows = { ...block, sheetRows };
    assertNoSecretShape(withRows, `block.${block.blockId}`);
    return withRows;
  });
}

type SharedSheetRows = NonNullable<
  Extract<CanvasStaticExportBlock, { readonly kind: "metric" }>["sheetRows"]
>;

type SharedDashboardBlock = Extract<CanvasStaticExportBlock, { readonly kind: "dashboard" }>;
type SharedDashboardFilter = NonNullable<SharedDashboardBlock["filters"]>["filters"][number];

/**
 * The look a share carries: the Canvas design system's brand when it names its
 * scheme, so it is a complete look. A design system that lends only chart
 * colours and an accent is not carried, as before looks. The same rule that
 * admitted each token to the Canvas is applied again as it leaves.
 */
function sharedLook(
  designSystem: CanvasDefinition["designSystem"],
): Readonly<Record<string, string>> | undefined {
  if (designSystem === undefined || canvasBrandScheme(designSystem.brand) === undefined) {
    return undefined;
  }
  // The share serves the bundled faces only; a face the look declares stays
  // on this host, and its stacks fall back to the faces after it.
  const brand = canvasBrandWithoutFaces(
    designSystem.brand,
    (designSystem.fonts ?? []).map((font) => font.family),
  );
  for (const [name, value] of Object.entries(brand)) {
    const refusal = designBrandTokenRefusal(name, value);
    if (refusal !== undefined) reject("unsafe-payload", `The artifact look ${refusal}.`);
  }
  return brand;
}

/**
 * The payload of a public link: the same filtered blocks a snapshot carries,
 * with nothing that names the host, its Project, the thread, the Canvas, or a
 * source, because the link leaves for a service anyone with the URL can read.
 * `markupAcknowledged` is the person's approval of a card that said a design's
 * markup leaves as written; without it a design refuses the whole payload.
 */
export function buildCanvasPublicShareDocument(input: {
  readonly definition: Pick<
    CanvasDefinition,
    "title" | "blocks" | "directions" | "designSystem" | "document"
  >;
  readonly publishedAt: UtcTimestamp | string;
  readonly markupAcknowledged: boolean;
  /** The generated images the host resolved for this version; absent, none leave. */
  readonly images?: CanvasShareResolvedImages;
  /**
   * The host's pinned JSX transform. With it, a running frame written in JSX
   * also leaves as plain script (share version 36), which a public link runs
   * because the share service transforms nothing; without it, or where a
   * script does not transform, the frame leaves as written and the link says
   * it needs Octant to run.
   */
  readonly jsxTransform?: CanvasJsxTransform;
}): CanvasPublicShareDocument {
  const definition = input.definition;
  const activeBlocks = canvasShareActiveBlocks(definition);
  for (const block of activeBlocks) {
    if (block.kind === "action") {
      reject(
        "unsafe-payload",
        `Artifact action ${block.blockId} runs on this host, so a public link cannot carry it.`,
      );
    }
  }
  assertNoSecretShape(definition.title, "title");
  const images = new SharedImages(input.images ?? new Map());
  const prose = canvasDocumentProse(activeBlocks);
  const readByDesigns = blocksReadByDesigns(activeBlocks);
  const rowsWithoutIds = tablesOf(activeBlocks);
  const running = runningDesignsOf(activeBlocks);
  const blocks = documentShareBlocks(activeBlocks, prose).map((block) =>
    sharedBlockVersion(
      sanitizeBlock(
        block,
        input.markupAcknowledged,
        images,
        readByDesigns,
        rowsWithoutIds,
        running,
      ),
    ),
  );
  const transform = input.jsxTransform;
  const runnable =
    transform === undefined
      ? blocks
      : blocks.map((block) => withJsxAsPlainScript(block, activeBlocks, transform));
  const look = sharedLook(definition.designSystem);
  const documentSetup = sharedDocumentSetup(definition, prose);
  try {
    return decodeCanvasPublicShareDocument(
      publicShareFields(
        definition.title,
        runnable,
        String(input.publishedAt),
        images.images,
        look,
        documentSetup,
      ),
    );
  } catch {
    return reject("unsafe-payload", "This artifact holds something a public link cannot carry.");
  }
}

/**
 * A shared running design whose frames write script as JSX, with each such
 * frame's plain script beside it as `runningHtml`, checked against the design
 * policy with the assets the design declares. Anything else is as it was.
 */
function withJsxAsPlainScript(
  block: CanvasStaticExportBlock,
  activeBlocks: ReadonlyArray<CanvasBlock>,
  transform: CanvasJsxTransform,
): CanvasStaticExportBlock {
  if (block.kind !== "design" || block.runsScript !== true) return block;
  const source = activeBlocks.find(
    (candidate) =>
      candidate.kind === "design" && String(candidate.blockId) === String(block.blockId),
  );
  const assets = new Set(
    (source?.kind === "design" ? (source.assets ?? []) : []).map((asset) => String(asset.assetId)),
  );
  let changed = false;
  const frames = block.frames.map((frame) => {
    const runningHtml = designJsxAsPlainScript(frame.html, transform, assets);
    if (runningHtml === undefined) return frame;
    changed = true;
    return { ...frame, runningHtml };
  });
  return changed ? { ...block, frames } : block;
}

function publicShareFields(
  title: string,
  blocks: readonly CanvasStaticExportBlock[],
  publishedAt: string,
  images: readonly CanvasShareImage[],
  look?: Readonly<Record<string, string>>,
  documentSetup?: CanvasShareDocumentSetup,
) {
  const summary = publicShareSummary(blocks);
  return {
    schemaVersion: CANVAS_PUBLIC_SHARE_WIRE_VERSION,
    kind: "canvas-public-share-document",
    shareSchemaVersion: CANVAS_SHARE_SCHEMA_VERSION,
    title,
    ...(summary === undefined ? {} : { summary }),
    publishedAt,
    blocks,
    ...(images.length === 0 ? {} : { images }),
    ...(look === undefined ? {} : { look }),
    ...(documentSetup === undefined ? {} : { document: documentSetup }),
  };
}

/** Measure a private text draft without approving its contents for publication.
 * Every publication timestamp has the same width on the wire. */
export function canvasPublicTextDraftBytes(definition: {
  readonly title: string;
  readonly blocks: readonly CanvasRichTextBlock[];
}): number {
  return canvasPublicShareDocumentTextBytes(
    publicShareFields(definition.title, definition.blocks, "1970-01-01T00:00:00.000Z", []),
  );
}

/** The first reading text, on one line and cut at a word, for a link preview. */
function publicShareSummary(blocks: ReadonlyArray<CanvasStaticExportBlock>): string | undefined {
  for (const block of blocks) {
    if (block.kind !== "rich-text" && block.kind !== "callout") continue;
    const line = block.text
      .replace(/[`*_#>[\]()]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (line === "") continue;
    if (line.length <= CANVAS_PUBLIC_SHARE_SUMMARY_MAX_CHARS) return line;
    const cut = line.slice(0, CANVAS_PUBLIC_SHARE_SUMMARY_MAX_CHARS - 1);
    const space = cut.lastIndexOf(" ");
    return `${(space > 80 ? cut.slice(0, space) : cut).trimEnd()}…`;
  }
  return undefined;
}

export const CANVAS_SHARE_THREAT_MODEL_ID = "canvas-share-static-export-v1" as const;
