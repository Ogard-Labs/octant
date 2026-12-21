import {
  canvasImageBlockAssets,
  decodeCanvasId,
  type CanvasDesignAssetResolution,
  type CanvasDesignBlock,
  type CanvasDesignFontFaceResolution,
  type CanvasProvenance,
} from "@octant/contracts/canvas";
import type { ProviderToolImage } from "@octant/contracts";
import {
  canvasDesignPageData,
  defaultWorkspaceFrameTheme,
  effectiveCanvasPresentation,
  referencedBundledDesignFonts,
} from "@octant/domain";
import { getDefaultToken } from "@octant/theme";
import type {
  CanvasAuthorizationContext,
  CanvasProjectRecord,
  CanvasService,
} from "./canvasService";
import {
  canvasPreviewDesignWarnings,
  canvasPreviewWarnings,
  type CanvasPreviewPalette,
  type CanvasPreviewWarning,
} from "./canvasPreviewWarnings";
import type { CanvasPreviewElementMeasurement } from "./canvasPreviewFrames";
import { renderCanvasDesignPage } from "./canvasDesignPage";
import { loadCanvasJsxTransform } from "./canvasDesignJsx";
import type { CanvasDesignAssetVersionContext } from "./canvasDesignAssets";
import type { CanvasPreviewRenderer } from "./canvasPreviewRenderer";

/**
 * Looking at a Canvas before it is sent.
 *
 * The service answers one question honestly: what does this document read as,
 * and can this turn be shown a picture of it? The layout reading is computed
 * from the document and the target width, so it is reported whether or not a
 * browser rendered anything. The picture is added only when a Chromium the host
 * may drive exists and the model driving this turn accepts images in a tool
 * result; otherwise the warning list still comes back and the result says which
 * of the two was missing.
 *
 * It is bounded the way a person previewing a document is: one look per thread
 * at a time, and a small allowance per minute, so a loop cannot spend the
 * host's browser or a model's context on the same page repeatedly.
 */
export interface CanvasPreviewServiceOptions {
  readonly canvas: Pick<CanvasService, "get" | "history">;
  readonly renderer: CanvasPreviewRenderer;
  /**
   * Resolves a design's declared images under the version's own provenance,
   * the same way a reader's draw does. Absent, every declared image reads as
   * refused and is reported as a warning.
   */
  readonly resolveDesignAssets?: (
    block: Pick<CanvasDesignBlock, "blockId" | "assets">,
    provenance: CanvasProvenance,
    version?: CanvasDesignAssetVersionContext,
  ) => Promise<ReadonlyArray<CanvasDesignAssetResolution>>;
  /**
   * Resolves a design's declared Project and Google `.woff2` font faces under
   * the version's provenance so agent previews and layout readings match Studio.
   */
  readonly resolveDesignFonts?: (
    block: Pick<CanvasDesignBlock, "fonts"> &
      Partial<Pick<CanvasDesignBlock, "styles" | "frames" | "brand" | "theme" | "size">>,
    provenance: CanvasProvenance,
  ) => Promise<ReadonlyArray<CanvasDesignFontFaceResolution>>;
  /** Milliseconds since the epoch; injectable so a test owns the clock. */
  readonly now?: () => number;
  readonly previewsPerWindow?: number;
  readonly windowMs?: number;
}

export interface CanvasPreviewRequest {
  readonly canvasId: ReturnType<typeof decodeCanvasId>;
  readonly threadKey: string;
  /** A specific version sequence, or the current version when absent. */
  readonly version?: number;
  readonly width: CanvasPreviewWidth;
  readonly theme: "light" | "dark";
  /** Whether the model driving this turn accepts images in a tool result. */
  readonly imagesInToolResults: boolean;
}

export type CanvasPreviewWidth = "inline" | "sidebar" | number;

/**
 * `no-browser`: no Chromium on this host. `no-renderer`: this build carries no
 * Canvas preview page. `render-failed`: the page did not settle or the
 * screenshot failed. `provider-cannot-take-images`: the model driving the turn
 * is not shown images in a tool result.
 */
export type CanvasPreviewImageOmitted =
  | "no-browser"
  | "no-renderer"
  | "render-failed"
  | "provider-cannot-take-images";

export type CanvasPreviewOutcome =
  | {
      readonly kind: "preview";
      readonly canvasId: string;
      readonly versionId: string;
      readonly sequence: number;
      readonly width: number;
      readonly warnings: ReadonlyArray<CanvasPreviewWarning>;
      /** Present only when the picture could be taken this time. */
      readonly image?: ProviderToolImage;
      /** The picture's drawn height in CSS pixels; present with the picture. */
      readonly height?: number;
      /** Why no picture accompanies the warnings, when one does not. */
      readonly imageOmitted?: CanvasPreviewImageOmitted;
      /** Bounded computed bounding boxes and styles for addressed design elements. */
      readonly designMeasurements?: ReadonlyArray<{
        readonly blockId: string;
        readonly elements: ReadonlyArray<CanvasPreviewElementMeasurement>;
      }>;
    }
  | { readonly kind: "unavailable"; readonly message: string }
  | { readonly kind: "busy" }
  | { readonly kind: "rate-limited" };

/**
 * The drawn width a named layout asks for. Inline is the thread's default
 * column (`--oct-thread-measure`), so the height an inline preview measures is
 * the height a reader sees; at the 380 px it once used, a summary that fit the
 * column measured about twice as tall.
 */
const INLINE_WIDTH = 760;
const SIDEBAR_WIDTH = 720;
/**
 * How tall the thread draws an inline Canvas whole before it fades the rest
 * (`.thread-canvas__body` in `apps/web/src/styles/canvas-inline.css`).
 */
export const CANVAS_INLINE_SHOWN_WHOLE_HEIGHT = 2_000;
/** A preview is at least a phone and never wider than the image ceiling allows. */
const MIN_WIDTH = 320;
const MAX_WIDTH = 1_200;
const PREVIEWS_PER_WINDOW = 6;
const PREVIEW_WINDOW_MS = 60_000;

/**
 * The series hues in the fixed categorical order the design pins them to:
 * brass, teal, rose, violet, green, blue.
 */
const SERIES_TOKEN_IDS: ReadonlyArray<string> = [
  "palette-orange",
  "palette-teal",
  "palette-pink",
  "palette-purple",
  "palette-green",
  "palette-blue",
];

/** The palette a preview is read against, from the chosen theme's own tokens. */
export function canvasPreviewPalette(theme: "light" | "dark"): CanvasPreviewPalette {
  const token = (id: string): string => getDefaultToken(id, theme);
  return {
    workspace: token("workspace"),
    ink: token("text-primary"),
    muted: token("text-secondary"),
    accent: token("accent"),
    series: SERIES_TOKEN_IDS.map(token),
  };
}

export function canvasPreviewWidth(width: CanvasPreviewWidth): number {
  const requested = width === "inline" ? INLINE_WIDTH : width === "sidebar" ? SIDEBAR_WIDTH : width;
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(requested)));
}

export function createCanvasPreviewService(
  options: CanvasPreviewServiceOptions,
): CanvasPreviewService {
  const now = options.now ?? (() => Date.now());
  const previewsPerWindow = options.previewsPerWindow ?? PREVIEWS_PER_WINDOW;
  const windowMs = options.windowMs ?? PREVIEW_WINDOW_MS;
  const inFlight = new Map<string, Promise<void>>();
  const recent = new Map<string, number[]>();

  const service: CanvasPreviewService = {
    async preview(
      request: CanvasPreviewRequest,
      context: CanvasAuthorizationContext,
      project: CanvasProjectRecord | undefined,
    ): Promise<CanvasPreviewOutcome> {
      if (inFlight.has(request.threadKey)) return { kind: "busy" };
      let resolveDone: () => void = () => undefined;
      const done = new Promise<void>((resolvePromise) => {
        resolveDone = resolvePromise;
      });
      inFlight.set(request.threadKey, done);
      try {
        if (exceedsRateLimit(recent, request.threadKey, now(), previewsPerWindow, windowMs)) {
          return { kind: "rate-limited" };
        }
        const version = resolveVersion(options.canvas, request, context, project);
        if (version.kind === "unavailable") return version;
        const definition = version.version.definition;
        const width = canvasPreviewWidth(request.width);
        const presentation =
          request.width === "inline" ? "inline" : effectiveCanvasPresentation(definition);
        const palette = canvasPreviewPalette(request.theme);
        const designAssets = new Map<string, ReadonlyArray<CanvasDesignAssetResolution>>();
        const resolveDesignAssets = options.resolveDesignAssets;
        if (resolveDesignAssets !== undefined) {
          for (const block of definition.blocks) {
            // An image block's generated image resolves as a design declaring it.
            const declaring =
              block.kind === "design"
                ? block
                : block.kind === "image"
                  ? { blockId: block.blockId, assets: canvasImageBlockAssets(block) }
                  : undefined;
            if (declaring === undefined || (declaring.assets ?? []).length === 0) continue;
            designAssets.set(
              String(block.blockId),
              await resolveDesignAssets(declaring, definition.provenance, {
                canvasId: version.version.canvasId,
                versionId: version.version.versionId,
                marks: "labelled",
              }),
            );
          }
        }
        const designFonts = new Map<string, ReadonlyArray<CanvasDesignFontFaceResolution>>();
        const resolveDesignFonts = options.resolveDesignFonts;
        if (resolveDesignFonts !== undefined) {
          for (const block of definition.blocks) {
            if (block.kind !== "design") continue;
            const hasDeclared = (block.fonts?.length ?? 0) > 0;
            const needsBundled =
              block.runsScript === true && referencedBundledDesignFonts(block).length > 0;
            if (!hasDeclared && !needsBundled) continue;
            const faces = await resolveDesignFonts(
              block.runsScript === true ? block : { fonts: block.fonts },
              definition.provenance,
            );
            if (faces.length > 0) designFonts.set(String(block.blockId), faces);
          }
        }
        await loadCanvasJsxTransform(definition.blocks);
        // The faces the look declares, for the typed blocks drawn in it.
        const declaredLookFonts = definition.designSystem?.fonts ?? [];
        const lookFonts =
          resolveDesignFonts === undefined || declaredLookFonts.length === 0
            ? []
            : await resolveDesignFonts({ fonts: declaredLookFonts }, definition.provenance);
        const warnings = canvasPreviewWarnings({
          definition,
          width,
          palette,
          designAssets,
        });
        const base = {
          kind: "preview",
          canvasId: String(version.version.canvasId),
          versionId: String(version.version.versionId),
          sequence: version.version.sequence,
          width,
          warnings,
        } as const;
        // A design's frame warnings are measured in the drawn page, so a
        // Canvas that holds a design is drawn even for a model that is shown
        // no picture; every other Canvas is read from its document alone.
        const designs = definition.blocks.filter((block) => block.kind === "design");
        if (!request.imagesInToolResults && designs.length === 0) {
          return { ...base, imageOmitted: "provider-cannot-take-images" };
        }
        if (!(await options.renderer.available())) {
          return { ...base, imageOmitted: "no-browser" };
        }
        const previewBlockIds = new Set<string>([...designAssets.keys(), ...designFonts.keys()]);
        const rendered = await options.renderer.render({
          definition,
          width,
          theme: request.theme,
          placement: presentation === "inline" ? "thread" : "document",
          ...(lookFonts.length === 0 ? {} : { lookFonts }),
          designAssets: [...previewBlockIds].map((blockId) => {
            const resolvedFonts = designFonts.get(blockId);
            return {
              blockId,
              assets: designAssets.get(blockId) ?? [],
              ...(resolvedFonts === undefined || resolvedFonts.length === 0
                ? {}
                : { resolvedFonts }),
            };
          }),
          designPages: designs
            .filter((block) => block.runsScript === true)
            .map((block) => {
              const id = String(block.blockId);
              return {
                blockId: id,
                html: renderCanvasDesignPage(
                  block,
                  String(block.frames[0]?.frameId ?? ""),
                  designAssets.get(id) ?? [],
                  undefined,
                  designFonts.get(id),
                  block.theme === "workspace"
                    ? defaultWorkspaceFrameTheme(request.theme)
                    : undefined,
                  canvasDesignPageData(block, definition.blocks),
                ),
              };
            }),
        });
        if (rendered.kind !== "rendered") {
          return {
            ...base,
            imageOmitted:
              rendered.reason === "no-browser"
                ? "no-browser"
                : rendered.reason === "no-renderer"
                  ? "no-renderer"
                  : "render-failed",
          };
        }
        const pastCap: ReadonlyArray<CanvasPreviewWarning> =
          presentation === "inline" && rendered.height > CANVAS_INLINE_SHOWN_WHOLE_HEIGHT
            ? [
                {
                  kind: "inline-past-cap",
                  height: rendered.height,
                  cap: CANVAS_INLINE_SHOWN_WHOLE_HEIGHT,
                },
              ]
            : [];
        const designMeasurements = rendered.designs
          .filter((d) => (d.elements?.length ?? 0) > 0)
          .map((d) => ({ blockId: d.blockId, elements: d.elements ?? [] }));
        const measured = {
          ...base,
          warnings: [
            ...warnings,
            ...canvasPreviewDesignWarnings(rendered.designs, definition.blocks),
            ...pastCap,
          ],
          ...(designMeasurements.length === 0 ? {} : { designMeasurements }),
        };
        if (!request.imagesInToolResults) {
          return { ...measured, imageOmitted: "provider-cannot-take-images" };
        }
        return {
          ...measured,
          height: rendered.height,
          image: { mimeType: "image/png", data: Buffer.from(rendered.png).toString("base64") },
        };
      } finally {
        inFlight.delete(request.threadKey);
        resolveDone();
      }
    },
  };
  return service;
}

export interface CanvasPreviewService {
  preview(
    request: CanvasPreviewRequest,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
  ): Promise<CanvasPreviewOutcome>;
}

function resolveVersion(
  canvas: Pick<CanvasService, "get" | "history">,
  request: CanvasPreviewRequest,
  context: CanvasAuthorizationContext,
  project: CanvasProjectRecord | undefined,
):
  | { readonly kind: "ready"; readonly version: CanvasServiceVersion }
  | { readonly kind: "unavailable"; readonly message: string } {
  if (request.version === undefined) {
    const outcome = canvas.get(request.canvasId, context, project);
    return outcome.kind === "ready"
      ? { kind: "ready", version: outcome.version }
      : { kind: "unavailable", message: "That Canvas is unavailable." };
  }
  const history = canvas.history(request.canvasId, context, project);
  if (history.kind !== "ready")
    return { kind: "unavailable", message: "That Canvas is unavailable." };
  const entry = history.history.entries.find((row) => row.sequence === request.version);
  if (entry === undefined) {
    return {
      kind: "unavailable",
      message: `This Canvas has no version ${String(request.version)}.`,
    };
  }
  const outcome = canvas.get(request.canvasId, context, project, entry.versionId);
  return outcome.kind === "ready"
    ? { kind: "ready", version: outcome.version }
    : { kind: "unavailable", message: "That Canvas version is unavailable." };
}

type CanvasServiceVersion = Extract<
  ReturnType<CanvasService["get"]>,
  { readonly kind: "ready" }
>["version"];

function exceedsRateLimit(
  recent: Map<string, number[]>,
  threadKey: string,
  at: number,
  perWindow: number,
  windowMs: number,
): boolean {
  const stamps = (recent.get(threadKey) ?? []).filter((stamp) => at - stamp < windowMs);
  if (stamps.length >= perWindow) {
    recent.set(threadKey, stamps);
    return true;
  }
  stamps.push(at);
  recent.set(threadKey, stamps);
  return false;
}

/** Re-exported so the tool and its tests share one definition of the palette type. */
export type { CanvasPreviewPalette, CanvasPreviewWarning };
