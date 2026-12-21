import "../../styles/canvas-design-player.css";
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from "react";
import {
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Maximize,
  Minimize,
  Pencil,
  Play,
  RotateCcw,
  Stop,
  X,
} from "../../ui/icons";
import {
  CANVAS_DESIGN_BRIDGE_CHANNEL,
  CANVAS_DESIGN_HEARTBEAT_INTERVAL_MS,
  CANVAS_DESIGN_VIEWPORT,
  type CanvasDesignAssetResolution,
  type CanvasDesignBlock,
  type CanvasDesignDeviceSize,
  type CanvasDesignFontFaceResolution,
  type CanvasDesignSize,
  type CanvasDesignStep,
} from "@octant/contracts/canvas";
import { CANVAS_NETWORK_PAGE_RENEW_INTERVAL_MS } from "@octant/contracts/canvas-network";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { OctantDialogPresence } from "../../ui/base/OctantDialogPresence";
import { OctantStatusDot } from "../../ui/base/OctantStatusDot";
import {
  designAssetUrls,
  designDocument,
  designFrameDimensions,
  designFrameSandbox,
  designFrameTheme,
  readWorkspaceFrameTheme,
  usesBundledDesignFont,
  type DesignAssetRuntime,
  type DesignFontRuntime,
  type DesignFrameThemeValues,
} from "./designDocument";
import { installFrameFonts } from "./designFrameFonts";
import { useReducedMotion } from "./reducedMotion";
import { CanvasLookContext } from "../canvasLookContext";
import { canvasLookFrameTheme } from "@octant/domain/canvas-design-system-policy";
import {
  readDesignBridgeMessage,
  readDesignBridgePayload,
  RUNNING_DESIGN_FIRST_HEARTBEAT_MS,
  RUNNING_DESIGN_HEARTBEAT_TIMEOUT_MS,
  RUNNING_DESIGN_MAX_ERRORS,
  RUNNING_DESIGN_MAX_HEIGHT,
  RUNNING_DESIGN_MAX_MESSAGES_PER_SECOND,
  RUNNING_DESIGN_MIN_HEIGHT,
  prepareDesktopSurface,
  RUNNING_DESIGN_SANDBOX,
  RUNNING_DESIGN_STEP_ANSWER_MS,
  type DesignBridgeMessage,
  type DesignRunRuntime,
  type DesignStepAsk,
} from "./designRunningFrame";
import { DesktopPrototypeSurface } from "./DesktopPrototypeSurface";
import {
  DESIGN_RECORDING_MAX_SECONDS,
  designRecordingFileName,
  designRecordingSupported,
  saveDesignRecording,
  startDesignRecording,
  type DesignRecording,
} from "../designRecording";
import { extractDesignOctantIds } from "@octant/domain";
import { TabRecordButton, TabRecordNote, useTabRecording } from "../TabRecordControls";
import type { TabCapture } from "../tabRecording";
import type { CanvasPreviewStressState } from "../canvasPreviewState";
import type { CanvasDocumentEditRuntime } from "./TextBlocks";

const LazyDesignStudio = lazy(() =>
  import("../studio/DesignStudio").then((module) => ({ default: module.DesignStudio })),
);

const SIZE_NAME: Record<CanvasDesignSize, string> = {
  phone: "Phone",
  tablet: "Tablet",
  desktop: "Desktop",
  slide: "Slide",
  document: "Document",
};

/** How wide a frame is drawn on the board before the board runs out of room. */
const BOARD_FRAME_WIDTH: Record<CanvasDesignDeviceSize, number> = {
  phone: 200,
  tablet: 260,
  desktop: 440,
  slide: 440,
};

/**
 * How tall a document frame may grow before it scrolls inside itself. Past
 * this a page is no longer read in place, and an unbounded frame would let one
 * page make the Canvas as tall as the browser allows.
 */
export const DESIGN_DOCUMENT_MAX_HEIGHT = 12_000;
const DESIGN_DOCUMENT_MIN_HEIGHT = 48;

function initialDocumentHeight(block: CanvasDesignBlock, min: number, max: number): number {
  const hinted = block.size === "document" ? block.frames[0]?.customSize?.height : undefined;
  if (hinted === undefined) return min;
  return Math.min(max, Math.max(min, Math.round(hinted)));
}

/**
 * Screens of an app or site, or the slides of a deck, side by side. Each frame
 * is a picture here; Play (or Present, for slides) opens the design at full
 * size, where its links work. A document is read in place instead, as wide as
 * the Canvas and as tall as its page.
 */
export function DesignBlock({
  block,
  assetRuntime,
  fontRuntime,
  runRuntime,
  editRuntime,
  agentEditing,
  inlineStudio = false,
  compactStudio = false,
  inlineVisual = false,
  previewStress,
  onAttachDesignElement,
  onQuickExport,
}: {
  readonly block: CanvasDesignBlock;
  /** Reaches the host for the design's images; without it they draw as placeholders. */
  readonly assetRuntime?: DesignAssetRuntime;
  /** Reaches the host for bundled/Google `.woff2` font catalog & downloads in Design Studio. */
  readonly fontRuntime?: DesignFontRuntime;
  /** Reaches the host to run a design that runs script; without it, it cannot run here. */
  readonly runRuntime?: DesignRunRuntime;
  /** Enables Figma-like Design Studio direct editing on head static designs. */
  readonly editRuntime?: CanvasDocumentEditRuntime;
  /** Highlights the design while an agent turn is actively revising this Canvas. */
  readonly agentEditing?: boolean;
  /** Renders the pan/zoom Design Studio artboard directly inline for design-only Artifacts. */
  readonly inlineStudio?: boolean;
  /** Starts Layers & Inspector collapsed for narrow dock panes. */
  readonly compactStudio?: boolean;
  /** Renders a thread inline HTML visual chromeless on the conversation surface. */
  readonly inlineVisual?: boolean;
  readonly previewStress?: CanvasPreviewStressState;
  readonly onAttachDesignElement?: (target: {
    readonly kind: "frame";
    readonly blockId: string;
    readonly frameId: string;
    readonly label: string;
  }) => void;
  readonly onQuickExport?: (format: "save-html" | "print-pdf") => void;
}) {
  const anchors = useMemo(
    () =>
      block.runsScript === true
        ? []
        : block.frames.flatMap((f) => {
            const extracted = extractDesignOctantIds(f.html);
            return extracted.ids.map((id) => ({
              frameId: String(f.frameId),
              frameTitle: f.title,
              octantId: id,
            }));
          }),
    [block.frames, block.runsScript],
  );
  // A running design opens in Studio like a static one. Design edits its
  // markup drawn without script; Run hands the centre to the runner below,
  // which alone gives a page script, and never same-origin with it.
  const runView =
    block.runsScript === true ? (
      <RunningDesignBlock
        block={block}
        {...(runRuntime === undefined ? {} : { runtime: runRuntime })}
      />
    ) : undefined;
  if (
    block.runsScript === true &&
    (inlineVisual || block.size === "document" || (!inlineStudio && editRuntime === undefined))
  ) {
    return (
      <RunningDesignBlock
        block={block}
        inlineVisual={inlineVisual}
        {...(runRuntime === undefined ? {} : { runtime: runRuntime })}
      />
    );
  }
  if (block.runsScript === true && !inlineStudio) {
    return (
      <StaticDesignBlock
        block={block}
        {...(runView === undefined ? {} : { runView })}
        {...(runRuntime === undefined ? {} : { runRuntime })}
        {...(assetRuntime === undefined ? {} : { assetRuntime })}
        {...(fontRuntime === undefined ? {} : { fontRuntime })}
        {...(editRuntime === undefined ? {} : { editRuntime })}
        {...(agentEditing === undefined ? {} : { agentEditing })}
        {...(onAttachDesignElement === undefined ? {} : { onAttachDesignElement })}
        {...(onQuickExport === undefined ? {} : { onQuickExport })}
      />
    );
  }
  if (inlineStudio && block.size !== "document") {
    return (
      <StaticDesignBlock
        block={block}
        compactStudio={compactStudio}
        inlineStudio
        {...(runView === undefined ? {} : { runView })}
        {...(assetRuntime === undefined ? {} : { assetRuntime })}
        {...(fontRuntime === undefined ? {} : { fontRuntime })}
        {...(editRuntime === undefined ? {} : { editRuntime })}
        {...(agentEditing === undefined ? {} : { agentEditing })}
        {...(onAttachDesignElement === undefined ? {} : { onAttachDesignElement })}
        {...(onQuickExport === undefined ? {} : { onQuickExport })}
      />
    );
  }
  const stressStyle: CSSProperties | undefined =
    previewStress === undefined
      ? undefined
      : {
          ...(previewStress.viewportWidth === undefined
            ? {}
            : { maxWidth: `${String(previewStress.viewportWidth)}px`, width: "100%" }),
          ...(previewStress.textScale === 1
            ? {}
            : { fontSize: `${String(previewStress.textScale * 100)}%` }),
        };
  return (
    <div style={stressStyle}>
      <StaticDesignBlock
        block={block}
        inlineVisual={inlineVisual}
        {...(assetRuntime === undefined ? {} : { assetRuntime })}
        {...(fontRuntime === undefined ? {} : { fontRuntime })}
        {...(editRuntime === undefined ? {} : { editRuntime })}
        {...(agentEditing === undefined ? {} : { agentEditing })}
        {...(onAttachDesignElement === undefined ? {} : { onAttachDesignElement })}
        {...(onQuickExport === undefined ? {} : { onQuickExport })}
      />
      {anchors.length > 0 && onAttachDesignElement !== undefined ? (
        <div className="canvas-design__anchors" data-testid="canvas-design-octant-anchors">
          <span>Elements:</span>
          {anchors.slice(0, 12).map((anchor) => (
            <OctantButton
              key={`${anchor.frameId}:${anchor.octantId}`}
              onClick={() =>
                onAttachDesignElement({
                  kind: "frame",
                  blockId: String(block.blockId),
                  frameId: anchor.frameId,
                  label: `${anchor.frameTitle} #${anchor.octantId}`,
                })
              }
              size="sm"
              type="button"
              variant="ghost"
            >
              #{anchor.octantId}
            </OctantButton>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function StaticDesignBlock({
  block,
  assetRuntime,
  fontRuntime,
  editRuntime,
  agentEditing = false,
  inlineStudio = false,
  compactStudio = false,
  inlineVisual = false,
  onAttachDesignElement,
  onQuickExport,
  runView,
  runRuntime,
}: {
  readonly block: CanvasDesignBlock;
  readonly assetRuntime?: DesignAssetRuntime;
  readonly fontRuntime?: DesignFontRuntime;
  readonly editRuntime?: CanvasDocumentEditRuntime;
  readonly agentEditing?: boolean;
  /** A running design's runner, which Studio shows when the person switches to Run. */
  readonly runView?: ReactNode;
  /** Runs a running design drawn on the Canvas outside Studio. */
  readonly runRuntime?: DesignRunRuntime;
  readonly inlineStudio?: boolean;
  readonly compactStudio?: boolean;
  readonly inlineVisual?: boolean;
  readonly onAttachDesignElement?: (target: {
    readonly kind: "frame";
    readonly blockId: string;
    readonly frameId: string;
    readonly label: string;
  }) => void;
  readonly onQuickExport?: (format: "save-html" | "print-pdf") => void;
}) {
  const [studioOpen, setStudioOpen] = useState(false);
  const [playingInline, setPlayingInline] = useState<string | undefined>(undefined);
  const studioButton = useRef<HTMLButtonElement>(null);
  const theme = useWorkspaceFrameTheme(designFrameTheme(block) === "workspace");
  const assetUrls = useDesignAssetUrls(block, assetRuntime);
  const resolvedFonts = useDesignResolvedFonts(block, assetRuntime);
  const frame: DesignFrameInputs = {
    theme,
    assetUrls,
    ...(resolvedFonts === undefined ? {} : { resolvedFonts }),
  };
  const dialogNotice =
    editRuntime?.staleConflict ?? editRuntime?.errorMessage ?? editRuntime?.statusMessage;
  const dialogDiscardReload =
    editRuntime?.staleConflict !== undefined ? editRuntime.onDiscardReload : undefined;
  const onOpenStudio = editRuntime === undefined ? undefined : () => setStudioOpen(true);

  if (inlineStudio && block.size !== "document") {
    const firstFrameId = String(block.frames[0]?.frameId ?? "");
    return (
      <>
        <Suspense
          fallback={
            <p className="canvas-view__loading" role="status">
              Opening Design Studio…
            </p>
          }
        >
          <LazyDesignStudio
            agentEditing={agentEditing}
            allowProjectFonts={editRuntime?.allowProjectFonts === true}
            assetUrls={assetUrls}
            block={block}
            canRedo={editRuntime?.canRedo === true}
            canUndo={editRuntime?.canUndo === true}
            compact={compactStudio}
            mode="inline"
            onExpandDialog={() => setStudioOpen(true)}
            onPlay={(frameId) => setPlayingInline(frameId ?? firstFrameId)}
            onUpdateBlock={(next, coalesceKey) => editRuntime?.onUpdateBlock(next, coalesceKey)}
            readOnly={editRuntime === undefined}
            shortcutsActive={!studioOpen && playingInline === undefined}
            {...(editRuntime?.onRedo === undefined ? {} : { onRedo: editRuntime.onRedo })}
            {...(editRuntime?.onSave === undefined ? {} : { onSave: editRuntime.onSave })}
            {...(editRuntime?.onUndo === undefined ? {} : { onUndo: editRuntime.onUndo })}
            {...(fontRuntime === undefined ? {} : { fontRuntime })}
            {...(onAttachDesignElement === undefined ? {} : { onAttachDesignElement })}
            {...(onQuickExport === undefined ? {} : { onQuickExport })}
            {...(resolvedFonts === undefined ? {} : { resolvedFonts })}
            {...(runView === undefined ? {} : { runView })}
            {...(theme === undefined ? {} : { theme })}
          />
        </Suspense>
        <OctantDialogPresence>
          {studioOpen ? (
            <OctantDialog
              className="design-studio-dialog"
              label={`Design Studio: ${block.title}`}
              onClose={() => setStudioOpen(false)}
              open
              restoreFocus={studioButton}
            >
              <Suspense
                fallback={
                  <p className="canvas-view__loading" role="status">
                    Opening Design Studio…
                  </p>
                }
              >
                <LazyDesignStudio
                  agentEditing={agentEditing}
                  allowProjectFonts={editRuntime?.allowProjectFonts === true}
                  assetUrls={assetUrls}
                  block={block}
                  canRedo={editRuntime?.canRedo === true}
                  canUndo={editRuntime?.canUndo === true}
                  mode="dialog"
                  onClose={() => setStudioOpen(false)}
                  onPlay={(frameId) => setPlayingInline(frameId ?? firstFrameId)}
                  onUpdateBlock={(next, coalesceKey) =>
                    editRuntime?.onUpdateBlock(next, coalesceKey)
                  }
                  readOnly={editRuntime === undefined}
                  shortcutsActive={playingInline === undefined}
                  {...(dialogNotice === undefined ? {} : { externalNotice: dialogNotice })}
                  {...(dialogDiscardReload === undefined
                    ? {}
                    : { onDiscardReload: dialogDiscardReload })}
                  {...(editRuntime?.onRedo === undefined ? {} : { onRedo: editRuntime.onRedo })}
                  {...(editRuntime?.onSave === undefined ? {} : { onSave: editRuntime.onSave })}
                  {...(editRuntime?.onUndo === undefined ? {} : { onUndo: editRuntime.onUndo })}
                  {...(fontRuntime === undefined ? {} : { fontRuntime })}
                  {...(onAttachDesignElement === undefined ? {} : { onAttachDesignElement })}
                  {...(onQuickExport === undefined ? {} : { onQuickExport })}
                  {...(resolvedFonts === undefined ? {} : { resolvedFonts })}
                  {...(runView === undefined ? {} : { runView })}
                  {...(theme === undefined ? {} : { theme })}
                />
              </Suspense>
            </OctantDialog>
          ) : null}
        </OctantDialogPresence>
        <OctantDialogPresence>
          {playingInline === undefined ? null : (
            <DesignPlayer
              block={block}
              frame={frame}
              onClose={() => setPlayingInline(undefined)}
              restoreFocus={studioButton}
              size={block.size}
              startFrameId={playingInline}
            />
          )}
        </OctantDialogPresence>
      </>
    );
  }

  return (
    <>
      {runView !== undefined ? (
        <RunningDesignBlock
          block={block}
          studioButton={studioButton}
          {...(runRuntime === undefined ? {} : { runtime: runRuntime })}
          {...(onOpenStudio === undefined ? {} : { onOpenStudio })}
        />
      ) : block.size === "document" ? (
        <DesignDocumentBlock
          agentEditing={agentEditing}
          block={block}
          frame={frame}
          inlineVisual={inlineVisual}
          studioButton={studioButton}
          {...(onOpenStudio === undefined ? {} : { onOpenStudio })}
        />
      ) : (
        <DesignBoard
          agentEditing={agentEditing}
          block={block}
          frame={frame}
          size={block.size}
          studioButton={studioButton}
          {...(onOpenStudio === undefined ? {} : { onOpenStudio })}
        />
      )}
      <OctantDialogPresence>
        {studioOpen && editRuntime !== undefined ? (
          <OctantDialog
            className="design-studio-dialog"
            label={`Design Studio: ${block.title}`}
            onClose={() => setStudioOpen(false)}
            open
            restoreFocus={studioButton}
          >
            <Suspense
              fallback={
                <p className="canvas-view__loading" role="status">
                  Opening Design Studio…
                </p>
              }
            >
              <LazyDesignStudio
                agentEditing={agentEditing}
                allowProjectFonts={editRuntime.allowProjectFonts === true}
                assetUrls={assetUrls}
                block={block}
                canRedo={editRuntime.canRedo === true}
                canUndo={editRuntime.canUndo === true}
                mode="dialog"
                onClose={() => setStudioOpen(false)}
                onUpdateBlock={(next, coalesceKey) => editRuntime.onUpdateBlock(next, coalesceKey)}
                {...(dialogNotice === undefined ? {} : { externalNotice: dialogNotice })}
                {...(dialogDiscardReload === undefined
                  ? {}
                  : { onDiscardReload: dialogDiscardReload })}
                {...(editRuntime.onRedo === undefined ? {} : { onRedo: editRuntime.onRedo })}
                {...(editRuntime.onSave === undefined ? {} : { onSave: editRuntime.onSave })}
                {...(editRuntime.onUndo === undefined ? {} : { onUndo: editRuntime.onUndo })}
                {...(fontRuntime === undefined ? {} : { fontRuntime })}
                {...(onAttachDesignElement === undefined ? {} : { onAttachDesignElement })}
                {...(onQuickExport === undefined ? {} : { onQuickExport })}
                {...(resolvedFonts === undefined ? {} : { resolvedFonts })}
                {...(runView === undefined ? {} : { runView })}
                {...(theme === undefined ? {} : { theme })}
              />
            </Suspense>
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
    </>
  );
}

/** What every frame of one design is drawn with: the theme, images, and resolved `.woff2` fonts. */
interface DesignFrameInputs {
  readonly theme: DesignFrameThemeValues | undefined;
  readonly assetUrls: ReadonlyMap<string, string>;
  readonly resolvedFonts?: ReadonlyArray<CanvasDesignFontFaceResolution>;
}

function useDesignResolvedFonts(
  block: CanvasDesignBlock,
  runtime: DesignAssetRuntime | undefined,
): ReadonlyArray<CanvasDesignFontFaceResolution> | undefined {
  const declared = (block.fonts ?? []).length > 0;
  const [resolved, setResolved] = useState<
    ReadonlyArray<CanvasDesignFontFaceResolution> | undefined
  >(undefined);
  useEffect(() => {
    setResolved(undefined);
    const resolveFonts = runtime?.resolveFonts;
    if (!declared || resolveFonts === undefined) return;
    let current = true;
    resolveFonts(String(block.blockId))
      .then((fonts) => {
        if (current) setResolved(fonts);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [block.blockId, block.fonts, declared, runtime]);
  return resolved;
}

/**
 * Where each of a design's declared images is drawn from. The host is asked
 * once each time the design is drawn, so what a reader sees follows the
 * host's authority now; until it answers, and when it cannot, each image is a
 * placeholder that says why.
 */
function useDesignAssetUrls(
  block: CanvasDesignBlock,
  runtime: DesignAssetRuntime | undefined,
): ReadonlyMap<string, string> {
  const declared = (block.assets ?? []).length > 0;
  const [resolved, setResolved] = useState<ReadonlyArray<CanvasDesignAssetResolution> | undefined>(
    undefined,
  );
  const [answered, setAnswered] = useState(false);
  useEffect(() => {
    setResolved(undefined);
    setAnswered(false);
    if (!declared || runtime === undefined) return;
    let current = true;
    runtime
      .resolve(String(block.blockId))
      .then((assets) => {
        if (!current) return;
        setResolved(assets);
        setAnswered(true);
      })
      .catch(() => {
        if (current) setAnswered(true);
      });
    return () => {
      current = false;
    };
  }, [block.assets, block.blockId, declared, runtime]);
  return useMemo(
    () =>
      designAssetUrls(
        block,
        resolved,
        runtime === undefined || answered ? "not-loaded" : "loading",
      ),
    [answered, block, resolved, runtime],
  );
}

function DesignDocumentBlock({
  block,
  frame,
  agentEditing = false,
  inlineVisual = false,
  studioButton,
  onOpenStudio,
}: {
  readonly block: CanvasDesignBlock;
  readonly frame: DesignFrameInputs;
  readonly agentEditing?: boolean;
  readonly inlineVisual?: boolean;
  readonly studioButton?: RefObject<HTMLButtonElement | null>;
  readonly onOpenStudio?: () => void;
}) {
  return (
    <section
      aria-label={`${block.title}, document`}
      aria-roledescription="design"
      className={inlineVisual ? "canvas-design canvas-design--visual" : "canvas-design"}
      data-agent-editing={agentEditing ? "true" : undefined}
      data-canvas-design={String(block.blockId)}
    >
      {inlineVisual ? null : (
        <header className="canvas-design__header">
          <div className="canvas-design__heading">
            <h3 className="canvas-design__title">{block.title}</h3>
          </div>
          {onOpenStudio === undefined ? null : (
            <OctantButton
              data-testid="design-open-studio"
              onClick={onOpenStudio}
              ref={studioButton}
              size="sm"
              type="button"
              variant="secondary"
            >
              <Pencil aria-hidden="true" size={16} />
              Edit in Studio
            </OctantButton>
          )}
        </header>
      )}
      <DocumentFrame block={block} frame={frame} />
    </section>
  );
}

function DesignBoard({
  block,
  size,
  frame: inputs,
  agentEditing = false,
  studioButton,
  onOpenStudio,
}: {
  readonly block: CanvasDesignBlock;
  readonly size: CanvasDesignDeviceSize;
  readonly frame: DesignFrameInputs;
  readonly agentEditing?: boolean;
  readonly studioButton?: RefObject<HTMLButtonElement | null>;
  readonly onOpenStudio?: () => void;
}) {
  const slides = size === "slide";
  const [playing, setPlaying] = useState<string | undefined>(undefined);
  const playButton = useRef<HTMLButtonElement>(null);
  const [boardRef, board] = useSize();
  const viewport = CANVAS_DESIGN_VIEWPORT[size];
  const count = block.frames.length;
  const singleFrameDims =
    count === 1 && block.frames[0] !== undefined
      ? designFrameDimensions(block, block.frames[0])
      : viewport;
  // One desktop window is the whole design, so it takes the board's width
  // instead of the thumbnail width a row of screens shares.
  const cap = size === "desktop" && count === 1 ? singleFrameDims.width : BOARD_FRAME_WIDTH[size];
  // The stylesheet draws each box as wide as the board allows, up to its cap,
  // from the first paint. The page inside is scaled to the same width once the
  // board is measured, and waits until then: a page scaled for the cap in a
  // narrower column was clipped on the right. Where nothing can measure, the
  // cap stands.
  const frameWidth =
    board === undefined
      ? typeof ResizeObserver === "undefined"
        ? cap
        : undefined
      : Math.min(cap, board.width);
  const frameStyle = { "--canvas-design-frame-cap": `${String(cap)}px` } as CSSProperties;
  const [watchFrame, frameIsNear] = useFramesNearView(block.frames.map((f) => String(f.frameId)));
  const noun = slides ? (count === 1 ? "slide" : "slides") : count === 1 ? "screen" : "screens";
  const first = String(block.frames[0]?.frameId ?? "");

  return (
    <section
      aria-label={`${block.title}, ${SIZE_NAME[block.size]} design`}
      aria-roledescription="design"
      className="canvas-design"
      data-agent-editing={agentEditing ? "true" : undefined}
      data-canvas-design={String(block.blockId)}
    >
      <header className="canvas-design__header">
        <div className="canvas-design__heading">
          <h3 className="canvas-design__title">{block.title}</h3>
          <span className="canvas-design__meta">
            {`${SIZE_NAME[block.size]} · ${String(count)} ${noun}`}
          </span>
        </div>
        <div className="canvas-design__header-actions">
          {onOpenStudio === undefined ? null : (
            <OctantButton
              data-testid="design-open-studio"
              onClick={onOpenStudio}
              ref={studioButton}
              size="sm"
              type="button"
              variant="secondary"
            >
              <Pencil aria-hidden="true" size={16} />
              Edit in Studio
            </OctantButton>
          )}
          <OctantButton
            onClick={() => setPlaying(first)}
            ref={playButton}
            size="sm"
            type="button"
            variant="secondary"
          >
            <Play aria-hidden="true" size={16} />
            {slides ? "Present" : "Play"}
          </OctantButton>
        </div>
      </header>
      <div className="canvas-design__board" ref={boardRef}>
        {block.frames.map((frame, index) => {
          const frameDims = designFrameDimensions(block, frame);
          const scale = frameWidth === undefined ? undefined : frameWidth / frameDims.width;
          return (
            <figure
              className="canvas-design__frame"
              data-canvas-design-frame={String(frame.frameId)}
              key={String(frame.frameId)}
              ref={watchFrame}
              style={frameStyle}
            >
              <figcaption className="canvas-design__caption">
                <span className="canvas-design__index">{String(index + 1)}</span>
                <span className="canvas-design__frame-title">{frame.title}</span>
              </figcaption>
              {/* Chromium draws nothing for a frame inside a button, so the
                  button lies over the picture instead of holding it. */}
              <div
                className="canvas-design__preview"
                style={{
                  aspectRatio: `${String(frameDims.width)} / ${String(frameDims.height)}`,
                }}
              >
                {scale === undefined || !frameIsNear(index) ? null : (
                  <FrameView
                    block={block}
                    frameIds={[String(frame.frameId)]}
                    size={size}
                    still
                    scale={scale}
                    frame={inputs}
                    title={`${frame.title}, ${SIZE_NAME[block.size]} ${slides ? "slide" : "screen"}`}
                  />
                )}
                <OctantButton
                  aria-label={`${slides ? "Present from" : "Play from"} ${frame.title}`}
                  className="canvas-design__open"
                  onClick={() => setPlaying(String(frame.frameId))}
                  type="button"
                  variant="bare"
                />
              </div>
            </figure>
          );
        })}
      </div>
      <OctantDialogPresence>
        {playing === undefined ? null : (
          <DesignPlayer
            block={block}
            onClose={() => setPlaying(undefined)}
            restoreFocus={playButton}
            size={size}
            startFrameId={playing}
            frame={inputs}
          />
        )}
      </OctantDialogPresence>
    </section>
  );
}

function DesignPlayer({
  block,
  size,
  frame: inputs,
  startFrameId,
  onClose,
  restoreFocus,
}: {
  readonly block: CanvasDesignBlock;
  readonly size: CanvasDesignDeviceSize;
  readonly frame: DesignFrameInputs;
  readonly startFrameId: string;
  readonly onClose: () => void;
  readonly restoreFocus: RefObject<HTMLButtonElement | null>;
}) {
  const slides = size === "slide";
  const startIndex = Math.max(
    0,
    block.frames.findIndex((frame) => String(frame.frameId) === startFrameId),
  );
  const [index, setIndex] = useState(startIndex);
  const [notesShown, setNotesShown] = useState(readNotesShown);
  // A deck without a single note offers no toggle, so a presenter sharing a
  // screen is never shown a control that does nothing.
  const hasNotes = slides && block.frames.some((frame) => frame.notes !== undefined);
  const toggleNotes = () =>
    setNotesShown((shown) => {
      writeNotesShown(!shown);
      return !shown;
    });
  // A restart reloads the page, which is the only way back to the start frame
  // of a page that runs no script.
  const [restarts, setRestarts] = useState(0);
  const [stageRef, stage] = useSize();
  // Play is recorded through the browser's capture of this tab, cropped to
  // the stage, so the video holds the design and nothing around it.
  const stageElement = useRef<HTMLDivElement | null>(null);
  const holdStage = useCallback(
    (element: HTMLDivElement | null) => {
      stageElement.current = element;
      stageRef(element);
    },
    [stageRef],
  );
  const recorder = useTabRecording(block.title);
  const recordPlay = () => {
    void recorder
      .capture()
      .then((captured) =>
        captured === undefined
          ? undefined
          : recorder.record(captured, stageElement.current, DESIGN_RECORDING_MAX_SECONDS),
      );
  };
  const fullscreen = useFullscreen<HTMLDivElement>();
  const current = block.frames[index];
  const last = block.frames.length - 1;
  const distinctFrameSizes =
    !slides &&
    block.frames.length > 1 &&
    block.frames.some((frame) => {
      const first = block.frames[0]?.customSize ?? CANVAS_DESIGN_VIEWPORT[size];
      const dims = frame.customSize ?? CANVAS_DESIGN_VIEWPORT[size];
      return dims.width !== first.width || dims.height !== first.height;
    });
  const viewport = current?.customSize ?? CANVAS_DESIGN_VIEWPORT[size];
  const scale =
    stage === undefined
      ? 1
      : Math.min(1, stage.width / viewport.width, stage.height / viewport.height);
  const handleActiveFrameChange = useCallback(
    (nextFrameId: string) => {
      const nextIdx = block.frames.findIndex((frame) => String(frame.frameId) === nextFrameId);
      if (nextIdx !== -1) setIndex(nextIdx);
    },
    [block.frames],
  );

  const step = (by: number) => setIndex((value) => Math.min(last, Math.max(0, value + by)));
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!slides) return;
    if (
      hasNotes &&
      (event.key === "n" || event.key === "N") &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      event.preventDefault();
      toggleNotes();
    } else if (event.key === "ArrowRight" || event.key === "PageDown") {
      event.preventDefault();
      step(1);
    } else if (event.key === "ArrowLeft" || event.key === "PageUp") {
      event.preventDefault();
      step(-1);
    }
  };

  return (
    <OctantDialog
      className="canvas-design-player"
      label={slides ? `Presenting ${block.title}` : `Playing ${block.title}`}
      onClose={onClose}
      open
      restoreFocus={restoreFocus}
    >
      {/* Keys reach the deck here; a slide frame takes no focus or pointer. */}
      <div className="canvas-design-player__body" onKeyDown={onKeyDown} ref={fullscreen.ref}>
        <header className="canvas-design-player__bar">
          <span className="canvas-design-player__title">{block.title}</span>
          {slides ? (
            <span aria-live="polite" className="canvas-design-player__position">
              {`${String(index + 1)} / ${String(last + 1)}`}
            </span>
          ) : (
            <span className="canvas-design-player__hint">Click links to move between screens</span>
          )}
          <div className="canvas-design-player__actions">
            {slides ? (
              <>
                {hasNotes ? (
                  <OctantButton
                    aria-keyshortcuts="N"
                    aria-pressed={notesShown}
                    onClick={toggleNotes}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Notes
                  </OctantButton>
                ) : null}
                <OctantButton
                  aria-label="Previous slide"
                  disabled={index === 0}
                  onClick={() => step(-1)}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <ChevronLeft aria-hidden="true" size={16} />
                </OctantButton>
                <OctantButton
                  aria-label="Next slide"
                  disabled={index === last}
                  onClick={() => step(1)}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <ChevronRight aria-hidden="true" size={16} />
                </OctantButton>
              </>
            ) : (
              <OctantButton
                onClick={() => {
                  setIndex(startIndex);
                  setRestarts((value) => value + 1);
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                <RotateCcw aria-hidden="true" size={16} />
                Restart
              </OctantButton>
            )}
            {slides ? null : <TabRecordButton onRecord={recordPlay} recorder={recorder} />}
            <FullscreenButton fullscreen={fullscreen} />
            <OctantButton
              aria-label="Close"
              onClick={onClose}
              size="icon-sm"
              type="button"
              variant="ghost"
            >
              <X aria-hidden="true" size={16} />
            </OctantButton>
          </div>
        </header>
        {slides ? null : <TabRecordNote className="canvas-record__note" recorder={recorder} />}
        <div className="canvas-design-player__stage" ref={holdStage}>
          <div
            className="canvas-design-player__screen"
            style={{ width: viewport.width * scale, height: viewport.height * scale }}
          >
            {slides ? (
              <>
                {/* The slides either side are loaded and drawn beneath the shown
                    one, so a step shows a page that is already painted; the rest
                    of the deck waits, so a long deck opens as fast as a short
                    one. */}
                {block.frames.map((slide, at) =>
                  Math.abs(at - index) > 1 ? null : (
                    <FrameView
                      block={block}
                      frameIds={[String(slide.frameId)]}
                      beneath={at !== index}
                      key={String(slide.frameId)}
                      scale={scale}
                      size={size}
                      still
                      frame={inputs}
                      title={`${slide.title}, slide ${String(at + 1)}`}
                    />
                  ),
                )}
                <div aria-hidden="true" className="canvas-design__cover" />
              </>
            ) : (
              <FrameView
                block={block}
                {...(distinctFrameSizes && current !== undefined
                  ? {
                      displayedFrameId: String(current.frameId),
                      onActiveFrameChange: handleActiveFrameChange,
                      sandboxOverride: "allow-same-origin" as const,
                    }
                  : {})}
                key={restarts}
                scale={scale}
                size={size}
                startFrameId={startFrameId}
                frame={inputs}
                title={`${block.title}, prototype`}
              />
            )}
          </div>
        </div>
        {hasNotes && notesShown ? (
          <aside aria-label="Presenter notes" className="canvas-design-player__notes">
            {current?.notes === undefined ? (
              <p className="canvas-design-player__notes-empty">No notes for this slide.</p>
            ) : (
              <p>{current.notes}</p>
            )}
          </aside>
        ) : null}
      </div>
    </OctantDialog>
  );
}

const NOTES_SHOWN_KEY = "octant.canvas.presenterNotes";

// Remembered for the browser session only: whether the screen is shared is the
// presenter's call each time, and storage can be blocked.
function readNotesShown(): boolean {
  try {
    return window.sessionStorage.getItem(NOTES_SHOWN_KEY) === "1";
  } catch {
    return false;
  }
}

function writeNotesShown(shown: boolean): void {
  try {
    window.sessionStorage.setItem(NOTES_SHOWN_KEY, shown ? "1" : "0");
  } catch {
    // The toggle still works for this open player.
  }
}

/**
 * One sandboxed page drawn at its design size and scaled to fit. A `still`
 * page takes no focus; whoever shows it lays a cover over it so the pointer
 * never reaches it either. The page itself must stay hit-testable: Chromium
 * stopped painting sandboxed frames that were `inert` or had
 * `pointer-events: none` until one that took the pointer appeared beside them.
 */
/**
 * One static frame of a design, drawn scaled inside a surface that is not the
 * design's own board — a flow board's screen node. It resolves the design's
 * declared images itself, so each screen asks the host as its own drawing
 * does; a design that runs script never reaches a flow, so the frame is
 * always the still picture.
 */
export function DesignFrameView({
  block,
  frameId,
  scale,
  assetRuntime,
  sandboxOverride,
  hostStyles,
  rootAttributes,
}: {
  readonly block: CanvasDesignBlock;
  readonly frameId: string;
  readonly scale: number;
  readonly assetRuntime?: DesignAssetRuntime;
  readonly sandboxOverride?: "" | "allow-same-origin";
  /** Rules the host writes after the author's, such as a slide's builds. */
  readonly hostStyles?: string;
  /**
   * Attributes the host sets on the page's root without reloading it, such
   * as the build step Present has reached. Reaching the page needs it to be
   * same-origin, which a static frame may be: it runs no script.
   */
  readonly rootAttributes?: Readonly<Record<string, string | undefined>>;
}) {
  const size = block.size === "document" ? "desktop" : block.size;
  const theme = useWorkspaceFrameTheme(designFrameTheme(block) === "workspace");
  const assetUrls = useDesignAssetUrls(block, assetRuntime);
  const resolvedFonts = useDesignResolvedFonts(block, assetRuntime);
  const frame = block.frames.find((candidate) => String(candidate.frameId) === frameId);
  if (frame === undefined) return null;
  return (
    <FrameView
      block={block}
      frameIds={[frameId]}
      size={size}
      still
      scale={scale}
      frame={{ theme, assetUrls, ...(resolvedFonts === undefined ? {} : { resolvedFonts }) }}
      title={`${frame.title}, design screen`}
      {...(sandboxOverride === undefined ? {} : { sandboxOverride })}
      {...(hostStyles === undefined ? {} : { hostStyles })}
      {...(rootAttributes === undefined ? {} : { rootAttributes })}
    />
  );
}

function FrameView({
  block,
  size,
  frame: { theme, assetUrls, resolvedFonts },
  frameIds,
  startFrameId,
  displayedFrameId,
  onActiveFrameChange,
  scale,
  title,
  still = false,
  beneath = false,
  sandboxOverride,
  hostStyles,
  rootAttributes,
}: {
  readonly block: CanvasDesignBlock;
  readonly size: CanvasDesignDeviceSize;
  readonly frame: DesignFrameInputs;
  readonly frameIds?: ReadonlyArray<string>;
  readonly startFrameId?: string;
  /** Currently active frame inside the page, used to size the viewport without reloading `srcDoc`. */
  readonly displayedFrameId?: string;
  /** Called when in-frame fragment navigation switches the displayed frame. */
  readonly onActiveFrameChange?: (frameId: string) => void;
  readonly scale: number;
  readonly title: string;
  readonly still?: boolean;
  /**
   * Loaded and painted under the shown page, not hidden: `hidden` is
   * `display: none`, which leaves the page unlaid and unpainted until it is
   * revealed, so a step would still wait on rendering.
   */
  readonly beneath?: boolean;
  /** Widens the sandbox for a surface that reads the page (a flow's Play follows the frame's own anchors). */
  readonly sandboxOverride?: "" | "allow-same-origin";
  readonly hostStyles?: string;
  readonly rootAttributes?: Readonly<Record<string, string | undefined>>;
}) {
  const displayedFrame =
    displayedFrameId !== undefined
      ? block.frames.find((candidate) => String(candidate.frameId) === displayedFrameId)
      : frameIds !== undefined && frameIds.length === 1
        ? block.frames.find((candidate) => String(candidate.frameId) === frameIds[0])
        : startFrameId !== undefined
          ? block.frames.find((candidate) => String(candidate.frameId) === startFrameId)
          : block.frames.length === 1
            ? block.frames[0]
            : undefined;
  const viewport =
    displayedFrame?.customSize !== undefined
      ? displayedFrame.customSize
      : CANVAS_DESIGN_VIEWPORT[size];
  // Keyed by the ids, not the array, so a parent's new array of the same ids
  // does not reload the page. A frame id never holds a line break.
  const frameKey = frameIds?.join("\n");
  // Keyed by value, so a parent's new object of the same attributes does not
  // touch the page.
  const rootKey =
    rootAttributes === undefined
      ? undefined
      : JSON.stringify(rootAttributes, (_name, value: unknown) => value ?? null);
  // The page is written with the root attributes it has when it is written,
  // so a slide's first step is in place before its first paint. A later step
  // is set on the live page and never reloads it.
  // Reduce motion rewrites the page, so a link with a transition moves as a
  // cut; the setting changes rarely, and a still page has nowhere to move.
  const reducedMotion = useReducedMotion() || still;
  const pageInputs = useMemo(
    () => ({ assetUrls, block, frameKey, hostStyles, reducedMotion, startFrameId, theme }),
    [assetUrls, block, frameKey, hostStyles, reducedMotion, startFrameId, theme],
  );
  const [written, setWritten] = useState({ inputs: pageInputs, rootKey });
  if (written.inputs !== pageInputs) setWritten({ inputs: pageInputs, rootKey });
  const startRootKey = written.inputs === pageInputs ? written.rootKey : rootKey;
  const srcDoc = useMemo(
    () =>
      designDocument(pageInputs.block, {
        ...(pageInputs.frameKey === undefined ? {} : { frameIds: pageInputs.frameKey.split("\n") }),
        ...(pageInputs.startFrameId === undefined ? {} : { startFrameId: pageInputs.startFrameId }),
        ...(pageInputs.theme === undefined ? {} : { theme: pageInputs.theme }),
        ...(pageInputs.hostStyles === undefined ? {} : { hostStyles: pageInputs.hostStyles }),
        ...(pageInputs.reducedMotion ? { reducedMotion: true } : {}),
        ...(startRootKey === undefined
          ? {}
          : {
              rootAttributes: JSON.parse(startRootKey) as Readonly<Record<string, string | null>>,
            }),
        assetUrls: pageInputs.assetUrls,
      }),
    [pageInputs, startRootKey],
  );
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const applyRootAttributes = useCallback(() => {
    if (rootKey === undefined) return;
    let root: HTMLElement | undefined;
    try {
      root = iframeRef.current?.contentDocument?.documentElement ?? undefined;
    } catch {
      return;
    }
    if (root === undefined) return;
    for (const [name, value] of Object.entries(
      JSON.parse(rootKey) as Record<string, string | null>,
    )) {
      if (value === null) root.removeAttribute(name);
      else root.setAttribute(name, value);
    }
  }, [rootKey]);
  useEffect(applyRootAttributes, [applyRootAttributes]);
  const navCleanupRef = useRef<(() => void) | undefined>(undefined);
  const sandbox = sandboxOverride ?? designFrameSandbox(block);
  const installsFonts = sandbox === "allow-same-origin";
  const syncFrameNavigation = useCallback(() => {
    const iframe = iframeRef.current;
    if (iframe === null || onActiveFrameChange === undefined) return;
    let view: Window | null = null;
    let doc: Document | null = null;
    try {
      view = iframe.contentWindow;
      doc = iframe.contentDocument;
    } catch {
      return;
    }
    if (view === null) return;
    const rawHash = view.location.hash;
    let hashId = "";
    if (rawHash.startsWith("#")) {
      try {
        hashId = decodeURIComponent(rawHash.slice(1));
      } catch {
        hashId = rawHash.slice(1);
      }
    }
    let matchedFrameId: string | undefined;
    if (hashId.length > 0) {
      const direct = block.frames.find((candidate) => String(candidate.frameId) === hashId);
      if (direct !== undefined) {
        matchedFrameId = String(direct.frameId);
      } else if (doc !== null) {
        const target = doc.getElementById(hashId);
        const enclosingId = target?.closest(".octant-frame")?.getAttribute("id") ?? undefined;
        if (
          enclosingId !== undefined &&
          block.frames.some((candidate) => String(candidate.frameId) === enclosingId)
        ) {
          matchedFrameId = enclosingId;
        }
      }
    }
    const fallbackId = startFrameId ?? String(block.frames[0]?.frameId ?? "");
    const nextId = matchedFrameId ?? fallbackId;
    if (nextId.length > 0) onActiveFrameChange(nextId);
  }, [block.frames, onActiveFrameChange, startFrameId]);

  const attachNavigationListener = useCallback(
    (iframe: HTMLIFrameElement) => {
      navCleanupRef.current?.();
      navCleanupRef.current = undefined;
      if (onActiveFrameChange === undefined) return;
      let view: Window | null = null;
      try {
        view = iframe.contentWindow;
      } catch {
        return;
      }
      if (view === null) return;
      view.addEventListener("hashchange", syncFrameNavigation);
      navCleanupRef.current = () => {
        try {
          view?.removeEventListener("hashchange", syncFrameNavigation);
        } catch {
          // Detached frame windows may no longer allow listener removal.
        }
      };
    },
    [onActiveFrameChange, syncFrameNavigation],
  );

  useEffect(() => () => navCleanupRef.current?.(), []);
  useEffect(() => {
    if (iframeRef.current !== null && onActiveFrameChange !== undefined) {
      attachNavigationListener(iframeRef.current);
    }
  }, [attachNavigationListener, onActiveFrameChange]);
  useEffect(() => {
    if (installsFonts && iframeRef.current !== null) {
      installFrameFonts(iframeRef.current, resolvedFonts);
    }
  }, [installsFonts, resolvedFonts]);
  return (
    <iframe
      aria-hidden={beneath ? true : undefined}
      className={
        beneath ? "canvas-design__page canvas-design__page--beneath" : "canvas-design__page"
      }
      onLoad={
        installsFonts || onActiveFrameChange !== undefined || rootKey !== undefined
          ? (event) => {
              applyRootAttributes();
              if (installsFonts) installFrameFonts(event.currentTarget, resolvedFonts);
              if (onActiveFrameChange !== undefined) {
                attachNavigationListener(event.currentTarget);
                syncFrameNavigation();
              }
            }
          : undefined
      }
      ref={iframeRef}
      referrerPolicy="no-referrer"
      sandbox={sandbox}
      srcDoc={srcDoc}
      style={{
        width: viewport.width,
        height: viewport.height,
        transform: `scale(${String(scale)})`,
      }}
      tabIndex={still ? -1 : undefined}
      title={title}
    />
  );
}

/**
 * A document's page, as wide as the Canvas and as tall as its content. The
 * frame is same-origin and runs no script, so the host reads the page's height
 * itself and follows it as fonts arrive, the column narrows, or a tab opens.
 * Past the height cap the page scrolls inside the frame.
 */
function DocumentFrame({
  block,
  frame: { theme, assetUrls, resolvedFonts },
}: {
  readonly block: CanvasDesignBlock;
  readonly frame: DesignFrameInputs;
}) {
  const [height, setHeight] = useState(() =>
    initialDocumentHeight(block, DESIGN_DOCUMENT_MIN_HEIGHT, DESIGN_DOCUMENT_MAX_HEIGHT),
  );
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  useEffect(() => () => observer.current?.disconnect(), []);
  const srcDoc = useMemo(
    () => designDocument(block, { ...(theme === undefined ? {} : { theme }), assetUrls }),
    [assetUrls, block, theme],
  );
  const sandbox = designFrameSandbox(block);
  const installsFonts =
    sandbox === "allow-same-origin" &&
    (designFrameTheme(block) === "workspace" ||
      (block.fonts !== undefined && block.fonts.length > 0) ||
      (resolvedFonts !== undefined && resolvedFonts.length > 0) ||
      usesBundledDesignFont(block));

  useEffect(() => {
    if (installsFonts && iframeRef.current !== null) {
      installFrameFonts(iframeRef.current, resolvedFonts);
    }
  }, [installsFonts, resolvedFonts]);

  const onLoad = (event: SyntheticEvent<HTMLIFrameElement>) => {
    const frame = event.currentTarget;
    observer.current?.disconnect();
    observer.current = null;
    if (installsFonts) installFrameFonts(frame, resolvedFonts);
    const page = frame.contentDocument;
    const body = page?.body;
    if (page === null || page === undefined || body === null || body === undefined) return;
    const measure = () => {
      const rootStyle = page.defaultView?.getComputedStyle(page.documentElement);
      const htmlPadY =
        rootStyle === undefined
          ? 0
          : (Number.parseFloat(rootStyle.paddingTop) || 0) +
            (Number.parseFloat(rootStyle.paddingBottom) || 0);
      const content = Math.ceil(body.getBoundingClientRect().height + htmlPadY);
      page.documentElement.style.overflowY =
        content > DESIGN_DOCUMENT_MAX_HEIGHT ? "auto" : "hidden";
      setHeight(
        Math.min(DESIGN_DOCUMENT_MAX_HEIGHT, Math.max(DESIGN_DOCUMENT_MIN_HEIGHT, content)),
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const next = new ResizeObserver(measure);
    next.observe(body);
    observer.current = next;
  };

  return (
    <iframe
      className="canvas-design__document"
      onLoad={onLoad}
      ref={iframeRef}
      referrerPolicy="no-referrer"
      sandbox={sandbox}
      srcDoc={srcDoc}
      style={{ height }}
      title={`${block.title}, document`}
    />
  );
}

/** Why a running prototype is not running. */
type RunStopReason =
  | { readonly kind: "stopped" }
  | { readonly kind: "unresponsive" }
  | { readonly kind: "navigated" }
  | { readonly kind: "flooded" }
  | { readonly kind: "refused"; readonly reason: string };

type RunState =
  | { readonly kind: "idle" }
  | { readonly kind: "starting" }
  | { readonly kind: "running"; readonly url: string }
  | { readonly kind: "stopped"; readonly why: RunStopReason };

const STOPPED_TEXT: Record<Exclude<RunStopReason["kind"], "refused">, string> = {
  stopped: "Stopped.",
  unresponsive: "Stopped because the prototype stopped responding.",
  navigated: "Stopped because the prototype tried to load another page.",
  flooded: "Stopped because the prototype sent too many messages.",
};

/** Where a recording of the running page stands. */
type RecordingState =
  | { readonly kind: "idle" }
  | { readonly kind: "recording" }
  | { readonly kind: "done"; readonly message: string };

/**
 * A design that runs its own script: a prototype a person can click through
 * with state. Its page is served by the host for a single-use ticket. In the
 * desktop app it is drawn from a process of its own with no route out, and when
 * that cannot be made it does not run; in a browser it is drawn in a frame
 * sandboxed to `allow-scripts` alone. Octant's chrome around it says it is
 * running and holds Stop, which the page cannot reach. It is removed and shown
 * as stopped when it misses its heartbeat or loads a second page. In the thread
 * it starts only when the person presses Run; the sidebar may start it when it
 * is shown. In the desktop app it can be recorded to a video file: a design
 * with motion records from a fresh start for exactly its length, and any other
 * until the person stops the recording.
 */
function RunningDesignBlock({
  block,
  runtime,
  inlineVisual = false,
  onOpenStudio,
  studioButton,
}: {
  readonly block: CanvasDesignBlock;
  readonly runtime?: DesignRunRuntime;
  readonly inlineVisual?: boolean;
  /** Opens the design in Studio; absent where it cannot be edited. */
  readonly onOpenStudio?: () => void;
  readonly studioButton?: RefObject<HTMLButtonElement | null>;
}) {
  const [state, setState] = useState<RunState>({ kind: "idle" });
  const [errors, setErrors] = useState<ReadonlyArray<string>>([]);
  const stopButton = useRef<HTMLButtonElement>(null);
  const runButton = useRef<HTMLButtonElement>(null);
  const frameRef = useRef<HTMLElement | null>(null);
  const fullscreen = useFullscreen<HTMLElement>();
  const workspaceThemed = block.theme === "workspace";
  const theme = useWorkspaceFrameTheme(workspaceThemed);
  const themeRef = useRef<DesignFrameThemeValues | undefined>(theme);
  themeRef.current = theme;
  const startedThemeKeyRef = useRef<string | undefined>(undefined);
  // Each start or stop is a new generation, so a page asked for earlier
  // never replaces what the person did since.
  const generation = useRef(0);

  const run = useCallback(async () => {
    if (runtime === undefined) return;
    generation.current += 1;
    const asked = generation.current;
    setErrors([]);
    setState({ kind: "starting" });
    const launchTheme = workspaceThemed ? themeRef.current : undefined;
    startedThemeKeyRef.current =
      launchTheme === undefined ? undefined : JSON.stringify(launchTheme);
    let next: RunState;
    try {
      // On the desktop's own surface a prototype is asked for only after the
      // desktop has closed that surface's network, whoever built the runtime.
      const prepared =
        runtime.drawnIn === "desktop-surface"
          ? await prepareDesktopSurface()
          : ({ status: "ready" } as const);
      const started =
        prepared.status === "ready"
          ? launchTheme === undefined
            ? await runtime.start(String(block.blockId))
            : await runtime.start(String(block.blockId), undefined, launchTheme)
          : ({ kind: "refused", reason: prepared.reason } as const);
      next =
        started.kind === "ready"
          ? { kind: "running", url: started.url }
          : { kind: "stopped", why: { kind: "refused", reason: started.reason } };
    } catch {
      next = {
        kind: "stopped",
        why: { kind: "refused", reason: "Octant could not reach this computer to run this." },
      };
    }
    if (asked === generation.current) setState(next);
  }, [block.blockId, runtime, workspaceThemed]);

  // A new version is a new page; the sidebar starts it again on its own. The
  // page is what the design says, not which object says it: the same version
  // read again arrives as a new object, and must not stop a running page.
  const runsOnOpen = runtime?.runsOnOpen === true;
  const page = useMemo(() => JSON.stringify(block), [block]);
  useEffect(() => {
    generation.current += 1;
    setState({ kind: "idle" });
    setErrors([]);
    if (runsOnOpen) void run();
  }, [page, run, runsOnOpen]);

  const onDesktopSurface = runtime?.drawnIn === "desktop-surface";

  // On the desktop surface recording reads the surface's own canvas, where
  // the runtime records video. In a browser frame it records the browser's
  // capture of this tab, cropped to the frame, once the person allows it.
  const [recordable] = useState(designRecordingSupported);
  const canRecord = onDesktopSurface && recordable;
  const tabRecorder = useTabRecording(block.title);
  // An animation recorded in a browser is captured on the press, then run
  // again from its start, and recorded for its length once its frame is up.
  const tabRecordOnStart = useRef<
    { readonly capture: TabCapture; readonly seconds: number } | undefined
  >(undefined);
  const recordTab = () => {
    void tabRecorder.capture().then((captured) => {
      if (captured === undefined) return;
      if (block.motion === undefined) {
        void tabRecorder.record(captured, frameRef.current, DESIGN_RECORDING_MAX_SECONDS);
        return;
      }
      tabRecordOnStart.current = { capture: captured, seconds: block.motion.seconds };
      void run();
    });
  };
  const [recording, setRecording] = useState<RecordingState>({ kind: "idle" });
  const recorder = useRef<DesignRecording | undefined>(undefined);
  // An animation is recorded from a fresh start, for exactly its length.
  const recordOnStart = useRef<number | undefined>(undefined);
  const beginRecording = useCallback(
    (seconds: number) => {
      const surface = frameRef.current;
      const started =
        surface instanceof HTMLCanvasElement ? startDesignRecording(surface, seconds) : undefined;
      if (started === undefined) {
        setRecording({ kind: "done", message: "Octant could not record this prototype." });
        return;
      }
      recorder.current = started;
      setRecording({ kind: "recording" });
      // A recording that ends as the block closes is still saved: it is the
      // person's work, and only the line saying so has nowhere to show.
      void started.outcome
        .then((outcome) => {
          if (recorder.current === started) recorder.current = undefined;
          if (outcome.kind === "failed") {
            setRecording({ kind: "done", message: "Octant could not record this prototype." });
            return;
          }
          const fileName = designRecordingFileName(block.title, outcome.extension);
          setRecording({
            kind: "done",
            message: saveDesignRecording(outcome.video, fileName)
              ? `Saved ${fileName}.`
              : "Octant could not save the recording.",
          });
        })
        .catch(() => {
          setRecording({ kind: "done", message: "Octant could not save the recording." });
        });
    },
    [block.title],
  );
  const record = () => {
    if (block.motion === undefined) {
      beginRecording(DESIGN_RECORDING_MAX_SECONDS);
      return;
    }
    recordOnStart.current = block.motion.seconds;
    void run();
  };
  // A recording ends with the run it records; a run that did not start
  // leaves nothing waiting to be recorded.
  const recordTabFrame = tabRecorder.record;
  const releaseTabCapture = tabRecorder.release;
  const stopTabRecording = tabRecorder.stop;
  useEffect(() => {
    if (state.kind === "running") {
      const seconds = recordOnStart.current;
      recordOnStart.current = undefined;
      if (seconds !== undefined) beginRecording(seconds);
      const waiting = tabRecordOnStart.current;
      tabRecordOnStart.current = undefined;
      if (waiting !== undefined) {
        void recordTabFrame(waiting.capture, frameRef.current, waiting.seconds);
      }
      return;
    }
    recorder.current?.stop();
    stopTabRecording();
    if (state.kind !== "starting") {
      recordOnStart.current = undefined;
      // A run that did not start lets the capture it waited with go.
      const waiting = tabRecordOnStart.current;
      tabRecordOnStart.current = undefined;
      if (waiting !== undefined) releaseTabCapture(waiting.capture);
    }
  }, [beginRecording, recordTabFrame, releaseTabCapture, state, stopTabRecording]);
  useEffect(() => {
    const held = recorder;
    return () => held.current?.stop();
  }, []);

  // Keep workspace-themed running visuals synced with dark/light/theme changes.
  // In a browser iframe, post the new CSS tokens directly so in-frame tab or
  // toggle state survives intact; on the desktop prototype surface, re-render
  // cleanly with the updated theme.
  useEffect(() => {
    if (!workspaceThemed || theme === undefined || state.kind !== "running") return;
    const key = JSON.stringify(theme);
    if (key === startedThemeKeyRef.current) return;
    if (!onDesktopSurface) {
      const element = frameRef.current;
      const target = element instanceof HTMLIFrameElement ? element.contentWindow : null;
      if (target !== null) {
        target.postMessage(
          {
            channel: CANVAS_DESIGN_BRIDGE_CHANNEL,
            type: "theme",
            scheme: theme.scheme,
            tokens: theme.tokens,
          },
          "*",
        );
        startedThemeKeyRef.current = key;
      }
      return;
    }
    void run();
  }, [onDesktopSurface, run, state.kind, theme, workspaceThemed]);

  const stop = useCallback((why: RunStopReason) => {
    generation.current += 1;
    setState((current) =>
      current.kind === "running" || current.kind === "starting"
        ? { kind: "stopped", why }
        : current,
    );
  }, []);
  const reportError = useCallback((message: string) => {
    setErrors((current) => [...current, message].slice(-RUNNING_DESIGN_MAX_ERRORS));
  }, []);

  // A page's network token lives an hour unless this surface, which holds the
  // page open, keeps it alive; once the page is stopped or gone nothing asks
  // again and the token ages out. A page that has no live token (the switch
  // went on after it was run, or the machine slept past the hour) is not
  // asked about again until it is run again.
  const runningUrl = state.kind === "running" ? state.url : undefined;
  const keepNetwork = runtime?.keepNetwork;
  useEffect(() => {
    if (runningUrl === undefined || keepNetwork === undefined) return undefined;
    const timer = window.setInterval(() => {
      void keepNetwork(runningUrl).then(
        (alive) => {
          if (!alive) window.clearInterval(timer);
        },
        // The host could not be reached this time; the next turn asks again.
        () => undefined,
      );
    }, CANVAS_NETWORK_PAGE_RENEW_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [runningUrl, keepNetwork]);

  // The desktop's reserved shortcut is read before anything reaches the page,
  // and hands the keyboard to Stop.
  const leave = useCallback(() => stopButton.current?.focus(), []);

  const contained = runtime?.contained === true;
  const recordingNow = recording.kind === "recording" || tabRecorder.state.kind === "recording";
  const runControls = (
    <div className="canvas-design__run">
      {state.kind === "running" ? (
        <>
          <span
            className="canvas-design__running"
            data-recording={recordingNow ? "true" : undefined}
            role="status"
          >
            {recordingNow ? (
              <>
                <OctantStatusDot live small tone="danger" />
                Recording
              </>
            ) : (
              <>
                <OctantStatusDot small tone="progress" />
                Running
              </>
            )}
          </span>
          {block.size === "document" ? null : <FullscreenButton fullscreen={fullscreen} />}
          {onDesktopSurface ? null : (
            <TabRecordButton
              label={block.motion === undefined ? "Record" : "Record video"}
              onRecord={recordTab}
              recorder={tabRecorder}
              showStatus={false}
              variant={inlineVisual ? "ghost" : "secondary"}
            />
          )}
          {!canRecord ? null : recording.kind === "recording" ? (
            <OctantButton
              data-testid="design-stop-recording"
              onClick={() => recorder.current?.stop()}
              size="sm"
              type="button"
              variant={inlineVisual ? "ghost" : "secondary"}
            >
              <Stop aria-hidden="true" size={16} />
              Stop recording
            </OctantButton>
          ) : (
            <OctantButton
              data-testid="design-record"
              onClick={record}
              size="sm"
              type="button"
              variant={inlineVisual ? "ghost" : "secondary"}
            >
              <CircleDot aria-hidden="true" size={16} />
              {block.motion === undefined ? "Record" : "Record video"}
            </OctantButton>
          )}
          <OctantButton
            onClick={() => {
              stop({ kind: "stopped" });
              runButton.current?.focus();
            }}
            ref={stopButton}
            size="sm"
            type="button"
            variant={inlineVisual ? "ghost" : "secondary"}
          >
            <Stop aria-hidden="true" size={16} weight="fill" />
            Stop
          </OctantButton>
        </>
      ) : (
        <>
          {/* Stopping, by hand or by the watchdog, leaves the section full
              screen; the exit control stays until full screen ends. */}
          {fullscreen.active ? <FullscreenButton fullscreen={fullscreen} /> : null}
          {runtime === undefined ? null : (
            <OctantButton
              disabled={state.kind === "starting"}
              onClick={() => void run()}
              ref={runButton}
              size="sm"
              type="button"
              variant={inlineVisual ? "ghost" : "secondary"}
            >
              <Play aria-hidden="true" size={16} />
              {state.kind === "stopped" ? "Run again" : "Run"}
            </OctantButton>
          )}
        </>
      )}
    </div>
  );
  const notices = (
    <>
      {/* A paired browser and a Nightly client window are given no run
          host, so they say where the prototype does run. */}
      {runtime === undefined ? (
        <p className="canvas-design__notice">
          This prototype runs its own script, and this window does not run prototypes. Open it in
          the Octant app, or in a browser on the computer that holds it.
        </p>
      ) : null}
      {runtime !== undefined && !contained && state.kind !== "running" ? (
        <p className="canvas-design__notice">
          In a browser, a running prototype is not network-contained: if it loads another page, that
          page can reach the network before Octant stops it.
        </p>
      ) : null}
      {/* A page's policy does not cover a peer connection, and a browser has no
          way to stop one, so a prototype there can still connect to another
          computer. The desktop app runs the page in a process with no network
          and no resolver, and the preview browser has no route out either. */}
      {/* The person's own choice for this Canvas, said on every prototype it
          covers for as long as it holds, running or not. */}
      {runtime?.networkOn === true ? (
        <p className="canvas-design__notice" role="note">
          Network on: this prototype can fetch public addresses through this computer and send them
          what this Canvas holds.
        </p>
      ) : null}
      {/* In the desktop app a page with the network on still has no route of
          its own, but it is not without a connection: the line above says
          what it can reach, so this one is not said beside it. */}
      {runtime === undefined ? null : contained ? (
        runtime.networkOn === true || inlineVisual ? null : (
          <p className="canvas-design__notice">A prototype runs with no network connection.</p>
        )
      ) : (
        <p className="canvas-design__notice">
          A prototype&apos;s script can still connect to another computer and send what the
          prototype holds. Octant does not block that in a browser.
        </p>
      )}
      {recording.kind === "done" ? (
        <p className="canvas-design__notice" role="status">
          {recording.message}
        </p>
      ) : null}
      {/* In a browser: why there is no Record while the page runs, or how the
          last recording ended. */}
      {onDesktopSurface ||
      (state.kind !== "running" && tabRecorder.state.kind !== "done") ? null : (
        <TabRecordNote className="canvas-design__notice" recorder={tabRecorder} />
      )}
      {state.kind === "stopped" ? (
        <p className="canvas-design__notice" role="status">
          {state.why.kind === "refused" ? state.why.reason : STOPPED_TEXT[state.why.kind]}
          {/* A browser keeps a spinning page's process for the next frame
              from the same host, so a re-run here can wait behind it. */}
          {state.why.kind === "unresponsive" && !contained
            ? " In a browser, it may not start again in this tab; open Octant in a new tab to run it."
            : null}
        </p>
      ) : null}
    </>
  );
  if (inlineVisual) {
    return (
      <section
        aria-label={`${block.title}, ${SIZE_NAME[block.size]} prototype`}
        aria-roledescription="design"
        className="canvas-design canvas-design--visual"
        data-canvas-design={String(block.blockId)}
        ref={fullscreen.ref}
      >
        {state.kind === "running" ? (
          <RunningFrame
            block={block}
            fitHeight={fullscreen.active}
            frameRef={frameRef}
            inlineVisual
            key={state.url}
            onDesktopSurface={onDesktopSurface}
            onError={reportError}
            onLeave={leave}
            onStop={stop}
            url={state.url}
            {...(workspaceThemed && theme !== undefined ? { liveTheme: theme } : {})}
          />
        ) : null}
        <div className="canvas-design__visual-bar">{runControls}</div>
        {notices}
        {errors.length === 0 ? null : (
          <ul aria-label="Prototype script errors" className="canvas-design__errors">
            {errors.map((message, index) => (
              <li key={`${String(index)}:${message}`}>{message}</li>
            ))}
          </ul>
        )}
      </section>
    );
  }
  return (
    <section
      aria-label={`${block.title}, ${SIZE_NAME[block.size]} prototype`}
      aria-roledescription="design"
      className="canvas-design"
      data-canvas-design={String(block.blockId)}
      ref={fullscreen.ref}
    >
      <header className="canvas-design__header">
        <div className="canvas-design__heading">
          <h3 className="canvas-design__title">{block.title}</h3>
          <span className="canvas-design__meta">{`${SIZE_NAME[block.size]} · prototype`}</span>
        </div>
        {onOpenStudio === undefined ? null : (
          <OctantButton
            data-testid="design-open-studio"
            onClick={onOpenStudio}
            ref={studioButton}
            size="sm"
            type="button"
            variant="secondary"
          >
            <Pencil aria-hidden="true" size={16} />
            Edit in Studio
          </OctantButton>
        )}
        {runControls}
      </header>
      {notices}
      {state.kind === "running" ? (
        <RunningFrame
          block={block}
          fitHeight={fullscreen.active}
          onDesktopSurface={onDesktopSurface}
          frameRef={frameRef}
          key={state.url}
          onError={reportError}
          onLeave={leave}
          onStop={stop}
          url={state.url}
          {...(workspaceThemed && theme !== undefined ? { liveTheme: theme } : {})}
        />
      ) : null}
      {errors.length === 0 ? null : (
        <ul aria-label="Prototype script errors" className="canvas-design__errors">
          {errors.map((message, index) => (
            <li key={`${String(index)}:${message}`}>{message}</li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What a stopped page says, as a line the person reads. */
function runStoppedText(why: RunStopReason): string {
  return why.kind === "refused" ? why.reason : STOPPED_TEXT[why.kind];
}

/**
 * A deck slide's running page: a design that runs script, started at the
 * frame the slide shows and fitted whole into the slide. It is the design's
 * own page, run exactly as the design's Run runs it: the same ticket, page
 * route, sandbox, policy, bridge, watchdogs, and, in the desktop app, the
 * prototype host. It starts when it is drawn and stops when it is removed, so
 * Present draws it only for the slide on screen, after the presenter chose
 * Run, and the host's picture of a deck draws it to take its still. Present's
 * bar holds the Running label and Stop, outside the page. Until the page
 * runs, `still` stands in for it.
 */
export function RunningSlidePage({
  block,
  frameId,
  runtime,
  width,
  height,
  still,
  onStopped,
  onLeave,
  onStepper,
}: {
  readonly block: CanvasDesignBlock;
  readonly frameId: string;
  readonly runtime: DesignRunRuntime;
  readonly width: number;
  readonly height: number;
  readonly still?: ReactNode;
  /** The page stopped on its own, or could not start; says why. */
  readonly onStopped?: (message: string) => void;
  /** The desktop's reserved shortcut was pressed in the page. */
  readonly onLeave?: () => void;
  /**
   * Takes the way to ask the page for Present's next or previous, once the
   * page beats and can be asked; returns its release.
   */
  readonly onStepper?: (ask: DesignStepAsk) => () => void;
}) {
  const [state, setState] = useState<RunState>({ kind: "idle" });
  const frameRef = useRef<HTMLElement | null>(null);
  const theme = useWorkspaceFrameTheme(designFrameTheme(block) === "workspace");
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const stoppedRef = useRef(onStopped);
  stoppedRef.current = onStopped;
  const leaveRef = useRef(onLeave);
  leaveRef.current = onLeave;
  const blockId = String(block.blockId);
  // The page is what the design says, not which object says it.
  const page = useMemo(() => JSON.stringify(block), [block]);
  useEffect(() => {
    let current = true;
    setState({ kind: "starting" });
    const start = async (): Promise<RunState> => {
      try {
        // On the desktop's own surface a page is asked for only after the
        // desktop has closed that surface's network.
        const prepared =
          runtime.drawnIn === "desktop-surface"
            ? await prepareDesktopSurface()
            : ({ status: "ready" } as const);
        if (prepared.status !== "ready") {
          return { kind: "stopped", why: { kind: "refused", reason: prepared.reason } };
        }
        const launchTheme = themeRef.current;
        const started =
          launchTheme === undefined
            ? await runtime.start(blockId, frameId)
            : await runtime.start(blockId, frameId, launchTheme);
        return started.kind === "ready"
          ? { kind: "running", url: started.url }
          : { kind: "stopped", why: { kind: "refused", reason: started.reason } };
      } catch {
        return {
          kind: "stopped",
          why: { kind: "refused", reason: "Octant could not reach this computer to run this." },
        };
      }
    };
    void start().then((next) => {
      if (!current) return;
      setState(next);
      if (next.kind === "stopped") stoppedRef.current?.(runStoppedText(next.why));
    });
    return () => {
      current = false;
    };
  }, [blockId, frameId, page, runtime]);
  const stop = useCallback((why: RunStopReason) => {
    setState((current) =>
      current.kind === "running" || current.kind === "starting"
        ? { kind: "stopped", why }
        : current,
    );
    stoppedRef.current?.(runStoppedText(why));
  }, []);
  // The page's network token is kept alive while it runs, as a design's own
  // Run keeps it.
  const runningUrl = state.kind === "running" ? state.url : undefined;
  const keepNetwork = runtime.keepNetwork;
  useEffect(() => {
    if (runningUrl === undefined || keepNetwork === undefined) return undefined;
    const timer = window.setInterval(() => {
      void keepNetwork(runningUrl).then(
        (alive) => {
          if (!alive) window.clearInterval(timer);
        },
        () => undefined,
      );
    }, CANVAS_NETWORK_PAGE_RENEW_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [runningUrl, keepNetwork]);
  const leave = useCallback(() => leaveRef.current?.(), []);
  const ignoreError = useCallback(() => undefined, []);
  return (
    <div
      className="canvas-deck-slide__running"
      data-running={runningUrl === undefined ? undefined : "true"}
    >
      {state.kind === "running" ? (
        <RunningFrame
          block={block}
          box={{ width, height }}
          fitHeight
          frameId={frameId}
          frameRef={frameRef}
          key={state.url}
          onDesktopSurface={runtime.drawnIn === "desktop-surface"}
          onError={ignoreError}
          onLeave={leave}
          onStop={stop}
          url={state.url}
          {...(onStepper === undefined ? {} : { onStepper })}
        />
      ) : (
        still
      )}
    </div>
  );
}

/**
 * The watch on a running page's bridge, whatever carries its messages: a page
 * that stops beating for too long, or posts more than a renderer can afford to
 * read, is stopped. `admit` counts one message and says whether to read it;
 * `heard` records a heartbeat.
 */
function useBridgeWatchdog(onStop: (why: RunStopReason) => void) {
  const account = useRef({
    lastBeat: 0,
    beating: false,
    windowStart: 0,
    received: 0,
    flooded: false,
  });
  useEffect(() => {
    const now = Date.now();
    account.current = {
      lastBeat: now,
      beating: false,
      windowStart: now,
      received: 0,
      flooded: false,
    };
    // A hidden tab slows every timer, the page's and this one, so a page is
    // only judged while it can be seen, and gets a full allowance on return.
    const watchdog = window.setInterval(() => {
      if (document.visibilityState === "hidden") {
        account.current.lastBeat = Date.now();
        return;
      }
      const allowance = account.current.beating
        ? RUNNING_DESIGN_HEARTBEAT_TIMEOUT_MS
        : RUNNING_DESIGN_FIRST_HEARTBEAT_MS;
      if (Date.now() - account.current.lastBeat > allowance) onStop({ kind: "unresponsive" });
    }, CANVAS_DESIGN_HEARTBEAT_INTERVAL_MS);
    return () => window.clearInterval(watchdog);
  }, [onStop]);
  const admit = useCallback((): boolean => {
    const current = account.current;
    if (current.flooded) return false;
    // Counted before the message is read, so malformed messages flood too.
    const now = Date.now();
    if (now - current.windowStart >= 1_000) {
      current.windowStart = now;
      current.received = 0;
    }
    current.received += 1;
    if (current.received > RUNNING_DESIGN_MAX_MESSAGES_PER_SECOND) {
      current.flooded = true;
      onStop({ kind: "flooded" });
      return false;
    }
    return true;
  }, [onStop]);
  const heard = useCallback(() => {
    account.current.lastBeat = Date.now();
    account.current.beating = true;
  }, []);
  return { admit, heard };
}

/** How wide a running document's page is opened before its column is measured. */
const UNMEASURED_DOCUMENT_WIDTH = 640;

/**
 * The page a running design is drawn as, and its watchdog. In the desktop app
 * it is drawn from the prototype host, a process of its own with no network and
 * no resolver: this names only the host's ticketed page, the main process opens
 * nothing else, and the page's bridge messages arrive as the host's events. In
 * a browser it is a frame. A device size is drawn at its viewport and scaled to
 * the column; a document is as wide as the column and as tall as the page
 * says, within bounds. In a frame, the page's first load is its own; any later
 * load is a page it navigated to, which is removed. The prototype host refuses
 * every navigation itself.
 */
function RunningFrame({
  block,
  url,
  fitHeight,
  inlineVisual = false,
  liveTheme,
  onDesktopSurface,
  frameRef,
  onStop,
  onError,
  onLeave,
  onStepper,
  box,
  frameId,
}: {
  readonly block: CanvasDesignBlock;
  readonly url: string;
  /**
   * A box the page is fitted into whole, scaled up or down and centred, as a
   * deck's slide draws its design; without one the page takes the column.
   */
  readonly box?: { readonly width: number; readonly height: number };
  /** The frame the page starts at, whose size the box fits. */
  readonly frameId?: string;
  /** Full screen: the window is scaled to the stage's height too, not only its width. */
  readonly fitHeight: boolean;
  /** Auto-sized inline document visuals leave thread wheel scrolling alone. */
  readonly inlineVisual?: boolean;
  /** Latest workspace theme to sync into a browser frame once loaded. */
  readonly liveTheme?: DesignFrameThemeValues;
  readonly onDesktopSurface: boolean;
  readonly frameRef: RefObject<HTMLElement | null>;
  readonly onStop: (why: RunStopReason) => void;
  readonly onError: (message: string) => void;
  readonly onLeave: () => void;
  /** Takes the way to ask the page for Present's next or previous; returns its release. */
  readonly onStepper?: (ask: DesignStepAsk) => () => void;
}) {
  const [height, setHeight] = useState(() =>
    initialDocumentHeight(block, RUNNING_DESIGN_MIN_HEIGHT, RUNNING_DESIGN_MAX_HEIGHT),
  );
  const loads = useRef(0);
  // Marked once the page has loaded: a frame's first load, or the first
  // picture of it the prototype host paints.
  const [loaded, setLoaded] = useState(false);
  const painted = useCallback(() => setLoaded(true), []);
  const latestThemeRef = useRef<DesignFrameThemeValues | undefined>(liveTheme);
  latestThemeRef.current = liveTheme;
  const [stageRef, stage] = useSize();
  const { admit, heard } = useBridgeWatchdog(onStop);
  const attach = useCallback(
    (node: HTMLElement | null) => {
      frameRef.current = node;
    },
    [frameRef],
  );
  // Present's next and previous are asked of the page once it beats: each
  // question waits for its answer under its own id, and an answer that does
  // not come in time is a step the page did not use.
  const [beating, setBeating] = useState(false);
  const answers = useRef(new Map<number, (used: boolean) => void>());
  const asked = useRef(0);
  const desktopStepper = useRef<((step: CanvasDesignStep, id: number) => void) | undefined>(
    undefined,
  );
  const take = useCallback(
    (message: DesignBridgeMessage | undefined) => {
      if (message === undefined) return;
      if (message.type === "heartbeat") {
        heard();
        setBeating(true);
      } else if (message.type === "size") setHeight(message.height);
      else if (message.type === "step-result") answers.current.get(message.id)?.(message.used);
      else onError(message.message);
    },
    [heard, onError],
  );
  const ask = useCallback<DesignStepAsk>(
    (step) =>
      new Promise<boolean>((resolve) => {
        asked.current += 1;
        const id = asked.current;
        const settle = (used: boolean) => {
          window.clearTimeout(timer);
          answers.current.delete(id);
          resolve(used);
        };
        const timer = window.setTimeout(() => settle(false), RUNNING_DESIGN_STEP_ANSWER_MS);
        answers.current.set(id, settle);
        const element = frameRef.current;
        const page =
          element !== null && element.tagName === "IFRAME"
            ? (element as HTMLIFrameElement).contentWindow
            : null;
        if (onDesktopSurface && desktopStepper.current !== undefined) {
          desktopStepper.current(step, id);
        } else if (!onDesktopSurface && page !== null) {
          page.postMessage({ channel: CANVAS_DESIGN_BRIDGE_CHANNEL, type: "step", step, id }, "*");
        } else settle(false);
      }),
    [frameRef, onDesktopSurface],
  );
  // A page in a browser frame takes only what its parent window posts, so a
  // page Present draws in the audience's window is never asked from this
  // one: there the arrows move the deck, as they do for a page that never
  // answers.
  useEffect(() => {
    if (!beating || onStepper === undefined) return undefined;
    const holder = frameRef.current?.ownerDocument.defaultView;
    if (!onDesktopSurface && holder !== window) return undefined;
    const release = onStepper(ask);
    const pending = answers.current;
    return () => {
      release();
      for (const settle of [...pending.values()]) settle(false);
    };
  }, [ask, beating, frameRef, onDesktopSurface, onStepper]);
  const countLoad = useCallback(
    (event: SyntheticEvent<HTMLIFrameElement>) => {
      loads.current += 1;
      if (loads.current > 1) {
        onStop({ kind: "navigated" });
        return;
      }
      setLoaded(true);
      const theme = latestThemeRef.current;
      const target = event.currentTarget.contentWindow;
      if (theme !== undefined && target !== null) {
        target.postMessage(
          {
            channel: CANVAS_DESIGN_BRIDGE_CHANNEL,
            type: "theme",
            scheme: theme.scheme,
            tokens: theme.tokens,
          },
          "*",
        );
      }
    },
    [onStop],
  );

  // A frame in a browser posts to the window that holds it, which is this
  // one unless Present draws it in the audience's window; only its own page
  // counts. Read by shape: a frame in the audience's window is of that realm.
  useEffect(() => {
    if (onDesktopSurface) return;
    const holder = frameRef.current?.ownerDocument.defaultView ?? window;
    const onMessage = (event: MessageEvent) => {
      const element = frameRef.current;
      const page =
        element !== null && element.tagName === "IFRAME"
          ? (element as HTMLIFrameElement).contentWindow
          : null;
      if (page === null || event.source !== page || !admit()) return;
      take(readDesignBridgeMessage(event, page));
    };
    holder.addEventListener("message", onMessage);
    return () => holder.removeEventListener("message", onMessage);
  }, [admit, onDesktopSurface, frameRef, take]);

  // The prototype host has no window to post to: its page's bridge messages
  // arrive as the host's events, and so does a page that went away.
  const onBridge = useCallback(
    (payload: unknown) => {
      if (admit()) take(readDesignBridgePayload(payload));
    },
    [admit, take],
  );
  const onGone = useCallback(() => onStop({ kind: "unresponsive" }), [onStop]);

  const frame = (
    style: CSSProperties,
    className: string,
    page: { readonly width: number; readonly height: number },
  ) =>
    onDesktopSurface ? (
      <DesktopPrototypeSurface
        attach={attach}
        captureWheel={!inlineVisual}
        className={className}
        height={page.height}
        onBridge={onBridge}
        onGone={onGone}
        onLeave={onLeave}
        onPainted={painted}
        src={url}
        stepper={desktopStepper}
        style={style}
        title={`${block.title}, running prototype`}
        width={page.width}
      />
    ) : (
      <iframe
        className={className}
        onLoad={countLoad}
        ref={attach}
        referrerPolicy="no-referrer"
        sandbox={RUNNING_DESIGN_SANDBOX}
        src={url}
        style={style}
        title={`${block.title}, running prototype`}
      />
    );

  if (box !== undefined) {
    const shown =
      (frameId === undefined
        ? undefined
        : block.frames.find((candidate) => String(candidate.frameId) === frameId)) ??
      block.frames[0];
    const viewport =
      shown?.customSize ??
      CANVAS_DESIGN_VIEWPORT[block.size === "document" ? "desktop" : block.size];
    const scale = Math.min(box.width / viewport.width, box.height / viewport.height);
    return (
      <div
        className="canvas-design__slide-stage"
        data-loaded={loaded ? "true" : undefined}
        style={{ width: box.width, height: box.height }}
      >
        <div
          className="canvas-design__slide-page"
          style={{ width: viewport.width * scale, height: viewport.height * scale }}
        >
          {frame(
            {
              width: viewport.width,
              height: viewport.height,
              transform: `scale(${String(scale)})`,
            },
            "canvas-design__page",
            viewport,
          )}
        </div>
      </div>
    );
  }
  if (block.size === "document") {
    const width = Math.round(stage?.width ?? UNMEASURED_DOCUMENT_WIDTH);
    return (
      <div data-loaded={loaded ? "true" : undefined} ref={stageRef}>
        {frame(
          onDesktopSurface ? { width: "100%", height } : { height },
          "canvas-design__document",
          { width, height },
        )}
      </div>
    );
  }
  const viewport = block.frames[0]?.customSize ?? CANVAS_DESIGN_VIEWPORT[block.size];
  const scale =
    stage === undefined
      ? 1
      : Math.min(
          1,
          stage.width / viewport.width,
          fitHeight ? stage.height / viewport.height : Infinity,
        );
  return (
    <div className="canvas-design__stage" data-loaded={loaded ? "true" : undefined} ref={stageRef}>
      <div
        className="canvas-design__preview"
        style={{ width: viewport.width * scale, height: viewport.height * scale }}
      >
        {frame(
          {
            width: viewport.width,
            height: viewport.height,
            transform: `scale(${String(scale)})`,
          },
          "canvas-design__page",
          viewport,
        )}
      </div>
    </div>
  );
}

/**
 * Full screen for one element, where the browser offers it. A refusal (a
 * window that may not, a gesture the browser did not count) leaves the page as
 * it was.
 */
export function useFullscreen<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [active, setActive] = useState(false);
  useEffect(() => {
    const sync = () =>
      setActive(ref.current !== null && document.fullscreenElement === ref.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void ref.current?.requestFullscreen().catch(() => undefined);
  };
  return { ref, active, toggle, available: document.fullscreenEnabled === true };
}

export function FullscreenButton({
  fullscreen,
  size = "icon-sm",
}: {
  readonly fullscreen: Pick<ReturnType<typeof useFullscreen>, "active" | "available" | "toggle">;
  /** A full-window player's bar draws its icon buttons at the toolbar's 28px. */
  readonly size?: "icon" | "icon-sm";
}) {
  if (!fullscreen.available) return null;
  return (
    <OctantButton
      aria-label={fullscreen.active ? "Exit full screen" : "Full screen"}
      onClick={fullscreen.toggle}
      size={size}
      type="button"
      variant="ghost"
    >
      {fullscreen.active ? (
        <Minimize aria-hidden="true" size={16} />
      ) : (
        <Maximize aria-hidden="true" size={16} />
      )}
    </OctantButton>
  );
}

/**
 * The workspace theme a themed frame is drawn in, kept current: the theme
 * writes its tokens and mode onto the root element, so a change there redraws
 * the frame in the new theme. Undefined when no frame here is themed.
 */
function useWorkspaceFrameTheme(enabled: boolean): DesignFrameThemeValues | undefined {
  // Inside a Canvas wearing a look, a themed frame draws in the look.
  const look = useContext(CanvasLookContext);
  const lookTheme = useMemo(() => canvasLookFrameTheme(look), [look]);
  const followsWindow = enabled && lookTheme === undefined;
  const [theme, setTheme] = useState<DesignFrameThemeValues | undefined>(() =>
    followsWindow ? readWorkspaceFrameTheme(document.documentElement) : undefined,
  );
  useEffect(() => {
    if (!followsWindow) {
      setTheme(undefined);
      return;
    }
    const root = document.documentElement;
    let last = "";
    const read = () => {
      const next = readWorkspaceFrameTheme(root);
      const key = JSON.stringify(next);
      if (key === last) return;
      last = key;
      setTheme((current) => (JSON.stringify(current) === key ? current : next));
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true });
    // Increased contrast needs no listener of its own: the Settings toggle and
    // the system preference publish `data-octant-increased-contrast` on the
    // root, which the observer above sees. A system light/dark switch moves no
    // attribute while the theme follows the system, so that one is listened for.
    const systemDark =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : undefined;
    systemDark?.addEventListener("change", read);
    return () => {
      observer.disconnect();
      systemDark?.removeEventListener("change", read);
    };
  }, [followsWindow]);
  return enabled && lookTheme !== undefined ? lookTheme : theme;
}

/**
 * Which frames of a board load their page: those that have come into view and
 * their neighbours, so the next slide is drawn before a reader scrolls to it. A
 * frame once loaded stays loaded, so scrolling back reloads nothing. The viewport
 * is watched, not the panel that scrolls, because a frame clipped by a scrolling
 * ancestor does not intersect the viewport either; the neighbour rule is what
 * loads ahead. Where nothing can watch the viewport, every page loads at once.
 * (A six-slide deck took seconds to paint when every slide loaded on mount.)
 */
function useFramesNearView(
  frameIds: ReadonlyArray<string>,
): readonly [
  watch: (element: HTMLElement | null) => (() => void) | undefined,
  near: (index: number) => boolean,
] {
  const lazy = typeof IntersectionObserver !== "undefined";
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const observer = useRef<IntersectionObserver | null>(null);
  const watched = useRef(new Set<Element>());
  useEffect(() => {
    if (!lazy) return;
    const next = new IntersectionObserver((entries) => {
      const shown = entries.flatMap((entry) => {
        const id = entry.isIntersecting
          ? entry.target.getAttribute("data-canvas-design-frame")
          : null;
        return id === null ? [] : [id];
      });
      if (shown.length === 0) return;
      setSeen((current) => {
        if (shown.every((id) => current.has(id))) return current;
        return new Set([...current, ...shown]);
      });
    });
    for (const element of watched.current) next.observe(element);
    observer.current = next;
    return () => {
      next.disconnect();
      observer.current = null;
    };
  }, [lazy]);
  const watch = useCallback((element: HTMLElement | null) => {
    if (element === null) return undefined;
    watched.current.add(element);
    observer.current?.observe(element);
    return () => {
      watched.current.delete(element);
      observer.current?.unobserve(element);
    };
  }, []);
  const near = useCallback(
    (index: number) =>
      !lazy ||
      [index - 1, index, index + 1].some((at) => {
        const id = frameIds[at];
        return id !== undefined && seen.has(id);
      }),
    [frameIds, lazy, seen],
  );
  return [watch, near];
}

/**
 * An element's content size, kept current; undefined until measured. A
 * callback ref, because the player's stage mounts inside a dialog after the
 * component that asks for it.
 */
export function useSize(): readonly [
  (element: HTMLElement | null) => void,
  { readonly width: number; readonly height: number } | undefined,
] {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | undefined>(undefined);
  useEffect(() => {
    if (element === null) return;
    // An element in another window, such as the audience's in Present, is
    // followed by that window's own observer: one from this page's realm
    // does not follow it.
    const Observer =
      element.ownerDocument.defaultView?.ResizeObserver ??
      (typeof ResizeObserver === "undefined" ? undefined : ResizeObserver);
    if (Observer === undefined) return;
    const observer = new Observer(([entry]) => {
      if (entry === undefined) return;
      const { width, height } = entry.contentRect;
      if (width > 0) setSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [setElement, size];
}
