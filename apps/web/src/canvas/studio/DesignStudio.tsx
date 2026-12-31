import "../../styles/canvas-bar.css";
import "../../styles/canvas-design-studio.css";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  CANVAS_MAX_DESIGN_FONTS,
  CANVAS_MAX_DESIGN_FRAMES,
  CanvasDesignFrameId,
  type CanvasDesignBlock,
  type CanvasDesignFont,
  type CanvasDesignFontFaceResolution,
  type CanvasDesignFrame,
  type CanvasFlowTransition,
} from "@octant/contracts/canvas";
import { Schema } from "effect";
import {
  applyDesignFrameLayerOps,
  designComponentInstanceHtml,
  designFrameEntrances,
  designInstanceId,
  designLayerInstance,
  detachDesignInstance,
  ensureDesignLayerIds,
  keepDesignInstanceEdits,
  makeDesignComponent,
  readDesignFrameLayers,
  type CanvasDesignLayerOp,
} from "@octant/domain";
import {
  ChevronDown,
  Move,
  Maximize2,
  MessageSquare,
  MousePointer2,
  PanelLeft,
  PanelRight,
  Play,
  Sparkles,
  Square,
  SquareDashed,
  Type,
  X,
} from "../../ui/icons";
import { OctantButton, octantButtonClassName } from "../../ui/base/OctantButton";
import { OctantDialogPresence } from "../../ui/base/OctantDialogPresence";
import { OctantMenu, type OctantMenuItem } from "../../ui/base/OctantMenu";
import { OctantTooltip } from "../../ui/base/OctantTooltip";
import { CanvasHistoryButtons } from "../CanvasHistoryButtons";
import { BoardZoomControls } from "../blocks/BoardZoomControls";
import {
  designFrameDimensions,
  type DesignFontRuntime,
  type DesignFrameThemeValues,
} from "../blocks/designDocument";
import {
  DesignArtboard,
  readComputedLayerPosition,
  type StudioComputedPosition,
  type StudioPrototypeConnect,
} from "./DesignArtboard";
import { studioLayerCalled } from "./studioLayerRole";
import { DesignInspectorPanel } from "./DesignInspectorPanel";
import { DesignLayersPanel } from "./DesignLayersPanel";
import { useDesignStudioHost, type DesignStudioAgentOutcome } from "./designStudioHost";
import { StudioAskBar } from "./StudioAskBar";
import {
  StudioExploreDialog,
  StudioPhoneDialog,
  StudioStartFromDialog,
} from "./StudioAgentDialogs";
import {
  StudioAssetsPanel,
  StudioPrototypePanel,
  StudioSidePanel,
  type StudioSideTab,
} from "./StudioSidePanels";
import { printStudioFrames } from "./studioPrintFrames";
import {
  STUDIO_DEFAULT_BOX_HTML,
  STUDIO_DEFAULT_TEXT_HTML,
  studioDrawnBoxHtml,
  STUDIO_FRAME_PRESETS,
  STUDIO_PRESET_GROUP_LABEL,
  STUDIO_RESPONSIVE_WIDTHS,
  type StudioElementRect,
  type StudioFramePreset,
  type StudioMark,
  type StudioMarkKind,
  type StudioPick,
  type StudioSelection,
  type StudioTool,
} from "./studioTypes";

export interface DesignStudioProps {
  readonly block: CanvasDesignBlock;
  readonly theme?: DesignFrameThemeValues;
  readonly assetUrls: ReadonlyMap<string, string>;
  readonly resolvedFonts?: ReadonlyArray<CanvasDesignFontFaceResolution>;
  readonly fontRuntime?: DesignFontRuntime;
  readonly allowProjectFonts?: boolean;
  readonly agentEditing?: boolean;
  /** `inline` fills the Artifacts pane directly; `dialog` renders inside the full-viewport modal. */
  readonly mode?: "inline" | "dialog";
  /** Starts Layers & Inspector collapsed so narrow side docks give the artboard maximum room. */
  readonly compact?: boolean;
  /** True on historical versions: pan/zoom & layer inspection stay active while edits stay closed. */
  readonly readOnly?: boolean;
  /** False when a modal dialog or player sits above this Studio instance and owns keyboard shortcuts. */
  readonly shortcutsActive?: boolean;
  readonly canUndo?: boolean;
  readonly canRedo?: boolean;
  readonly onUndo?: () => void;
  readonly onRedo?: () => void;
  readonly onSave?: () => void;
  readonly onUpdateBlock: (block: CanvasDesignBlock, coalesceKey?: string) => void;
  readonly onAttachDesignElement?: (target: {
    readonly kind: "frame";
    readonly blockId: string;
    readonly frameId: string;
    readonly label: string;
  }) => void;
  readonly onQuickExport?: (format: "save-html" | "print-pdf") => void;
  readonly onPlay?: (frameId?: string) => void;
  readonly onExpandDialog?: () => void;
  readonly onClose?: () => void;
  /** Host save conflict, error, or file status surfaced inside full-viewport dialog mode. */
  readonly externalNotice?: string;
  /** Discards conflicting local edits and reloads the latest server head. */
  readonly onDiscardReload?: () => void;
  /**
   * A running design's Run view, drawn in place of the artboard when the
   * person switches to Run. In Design its markup is edited like a static
   * frame's, drawn without script in the Studio's own sandbox.
   */
  readonly runView?: ReactNode;
}

/** The most picks and marks one ask carries; the host turns them into at most 16 selections. */
const MAX_STUDIO_PICKS = 12;
const MAX_STUDIO_MARKS = 12;

/** The gap the stage keeps between frames (`--oct-space-12`). */
const STAGE_GAP = 48;
const NO_WIDTHS: ReadonlyArray<number> = [];
const RESPONSIVE_PIXELS: ReadonlyArray<number> = STUDIO_RESPONSIVE_WIDTHS.map(
  (entry) => entry.width,
);

/** A menu that stands in the bar wears the bar's ghost button, chevron and all. */
const BAR_MENU_CLASS = octantButtonClassName({ variant: "ghost" });
type StudioAgentDialog = "explore" | "start-from" | "phone";

function samePick(left: StudioPick, right: StudioPick): boolean {
  if (left.frameId !== right.frameId) return false;
  if (left.kind === "frame" && right.kind === "frame") return true;
  if (left.kind === "layer" && right.kind === "layer") return left.layerId === right.layerId;
  return false;
}

function isEditableFocus(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable;
}

const MAX_DESIGN_FRAME_ID_LENGTH = 128;

function uniqueFrameId(block: CanvasDesignBlock, base: string): string {
  const existing = new Set(block.frames.map((frame) => String(frame.frameId)));
  const clampedBase = base.slice(0, MAX_DESIGN_FRAME_ID_LENGTH);
  if (!existing.has(clampedBase)) return clampedBase;
  let index = 2;
  for (;;) {
    const suffix = `-${String(index)}`;
    const prefix = base.slice(0, Math.max(1, MAX_DESIGN_FRAME_ID_LENGTH - suffix.length));
    const candidate = `${prefix}${suffix}`;
    if (!existing.has(candidate)) return candidate;
    index += 1;
  }
}

/** The smallest zoom the Studio reaches, by fitting or by zooming out. */
const MIN_STUDIO_ZOOM = 0.1;
const MAX_STUDIO_ZOOM = 3;

/** Height kept free under the frame for the floating tool bar. */
const FLOATING_BAR_ROOM = 56;

/** A frame's caption and the gap under it, in the board's own pixels, which the zoom scales. */
const FRAME_CAPTION_ROOM = 32;

export function computeFitView(
  viewport: { readonly width: number; readonly height: number } | undefined,
  frameDims: { readonly width: number; readonly height: number },
  frameOffsetX = 0,
  hasNeighbours = false,
): { readonly zoom: number; readonly pan: { readonly x: number; readonly y: number } } {
  if (viewport === undefined || viewport.width <= 0 || viewport.height <= 0) {
    return { zoom: 0.6, pan: { x: 48, y: 36 } };
  }
  // The whole frame is fitted into the pane, so on first open nothing runs
  // past its edges at any width: a frame held at a 50% floor ran past a side
  // pane and past a narrow window. A frame much taller than the pane (a long
  // page) is fitted to the width alone and starts at its top, so its text
  // stays readable and the person pans down it.
  const padX = 32;
  const padY = 24;
  const availW = Math.max(120, viewport.width - padX * 2);
  const availH = Math.max(120, viewport.height - padY * 2 - FLOATING_BAR_ROOM);
  const widthFit = availW / frameDims.width;
  const height = frameDims.height + FRAME_CAPTION_ROOM;
  const heightFit = availH / height;
  // Where the width decides, a frame among others leaves a little less than
  // the gap between them at its sides: with more, a strip of the next one showed.
  const besideFit = viewport.width / (frameDims.width + STAGE_GAP * 1.8);
  // No fit goes over 100%: a phone frame with room to spare at its sides is
  // not a long page, and its foot stands clear of the tools.
  const byWidth = Math.min(1, hasNeighbours ? Math.max(widthFit, besideFit) : widthFit);
  const rawZoom = heightFit < byWidth * 0.6 ? byWidth : Math.min(byWidth, heightFit);
  const zoom = Math.max(MIN_STUDIO_ZOOM, Math.min(1, Math.floor(rawZoom * 1000) / 1000));
  const scaledW = frameDims.width * zoom;
  const scaledH = height * zoom;
  const x = Math.round(
    (scaledW <= viewport.width ? (viewport.width - scaledW) / 2 : padX) - frameOffsetX * zoom,
  );
  const y = Math.round(Math.max(padY, (viewport.height - FLOATING_BAR_ROOM - scaledH) / 2));
  return { zoom, pan: { x, y } };
}

function fontFaceKey(face: CanvasDesignFontFaceResolution): string {
  return face.status === "resolved"
    ? `${face.family.toLowerCase()}|${face.weight}|${face.style}`
    : `${face.family.toLowerCase()}|unavailable`;
}

function hasBalancedParens(expr: string): boolean {
  let depth = 0;
  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr.charAt(i);
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

const CSS_IMPORTANT_RE = /\s*!\s*important$/i;

function splitCssTokens(raw: string): ReadonlyArray<string> {
  const tokens: string[] = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charAt(i);
    if (ch === "(") {
      if (start === -1) start = i;
      depth += 1;
    } else if (ch === ")") {
      if (depth > 0) depth -= 1;
    } else if (/\s/.test(ch) && depth === 0) {
      if (start !== -1) {
        tokens.push(raw.slice(start, i));
        start = -1;
      }
    } else if (start === -1) {
      start = i;
    }
  }
  if (start !== -1) tokens.push(raw.slice(start));
  return tokens;
}

function extractMarginShorthandEdge(raw: string, edge: "top" | "left"): string | undefined {
  const trimmed = raw.trim();
  const important = CSS_IMPORTANT_RE.test(trimmed);
  const body = important ? trimmed.replace(CSS_IMPORTANT_RE, "").trim() : trimmed;
  const tokens = splitCssTokens(body);
  let token: string | undefined;
  if (tokens.length === 1) token = tokens[0];
  else if (tokens.length === 2 || tokens.length === 3)
    token = edge === "top" ? tokens[0] : tokens[1];
  else if (tokens.length === 4) token = edge === "top" ? tokens[0] : tokens[3];
  if (token === undefined || /^(?:auto|inherit|initial|unset|revert)$/i.test(token)) {
    return undefined;
  }
  return important ? `${token} !important` : token;
}

function isKeywordCssLength(raw: string): boolean {
  const body = raw.trim().replace(CSS_IMPORTANT_RE, "").trim();
  return /^(?:auto|inherit|initial|unset|revert)$/i.test(body);
}

function resolveInlineMarginBase(
  styles: Readonly<Record<string, string>> | undefined,
  prop: "margin-left" | "margin-top",
): string | undefined {
  if (styles === undefined) return undefined;
  const longhand = styles[prop];
  const shorthand = styles.margin;
  const edge = prop === "margin-top" ? "top" : "left";
  const usableLonghand =
    longhand !== undefined && !isKeywordCssLength(longhand) ? longhand : undefined;
  if (longhand === undefined) {
    return shorthand === undefined ? undefined : extractMarginShorthandEdge(shorthand, edge);
  }
  if (shorthand === undefined) return usableLonghand;
  const longImportant = CSS_IMPORTANT_RE.test(longhand.trim());
  const shortImportant = CSS_IMPORTANT_RE.test(shorthand.trim());
  if (shortImportant && !longImportant) {
    return extractMarginShorthandEdge(shorthand, edge);
  }
  if (longImportant && !shortImportant) return usableLonghand;
  const keys = Object.keys(styles);
  if (keys.indexOf("margin") > keys.indexOf(prop)) {
    return extractMarginShorthandEdge(shorthand, edge);
  }
  return usableLonghand;
}

function adjustCssLength(raw: string | undefined, deltaPx: number): string {
  const rawTrimmed = raw?.trim() ?? "";
  const important = CSS_IMPORTANT_RE.test(rawTrimmed);
  const trimmed = important ? rawTrimmed.replace(CSS_IMPORTANT_RE, "").trim() : rawTrimmed;
  const suffix = important ? " !important" : "";
  if (
    trimmed === "" ||
    trimmed === "0" ||
    /^(?:auto|inherit|initial|unset|revert)$/i.test(trimmed)
  ) {
    return `${String(deltaPx)}px${suffix}`;
  }
  const pxMatch = /^(-?\d+(?:\.\d+)?)px$/i.exec(trimmed);
  if (pxMatch !== null && pxMatch[1] !== undefined) {
    const base = Number.parseFloat(pxMatch[1]);
    const next = Math.round((base + deltaPx) * 100) / 100;
    return `${String(next)}px${suffix}`;
  }
  const calcMatch = /^calc\(\s*(.+?)\s*([+-])\s*(-?\d+(?:\.\d+)?)px\s*\)$/i.exec(trimmed);
  if (
    calcMatch !== null &&
    calcMatch[1] !== undefined &&
    calcMatch[2] !== undefined &&
    calcMatch[3] !== undefined &&
    hasBalancedParens(calcMatch[1].trim())
  ) {
    const expr = calcMatch[1].trim();
    const signedOffset = (calcMatch[2] === "-" ? -1 : 1) * Number.parseFloat(calcMatch[3]);
    const total = Math.round((signedOffset + deltaPx) * 100) / 100;
    if (total === 0) return `${expr}${suffix}`;
    return `calc(${expr} ${total >= 0 ? "+" : "-"} ${String(Math.abs(total))}px)${suffix}`;
  }
  const outerCalc = /^calc\((.*)\)$/i.exec(trimmed);
  const inner =
    outerCalc?.[1] !== undefined && hasBalancedParens(outerCalc[1].trim())
      ? outerCalc[1].trim()
      : trimmed;
  return `calc(${inner} ${deltaPx >= 0 ? "+" : "-"} ${String(Math.abs(deltaPx))}px)${suffix}`;
}

function isUsableComputedOffset(value: string | undefined): boolean {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 && !/^(?:auto|normal)$/i.test(trimmed);
}

function computePositionDeltaStyles(
  layer: { readonly styles: Readonly<Record<string, string>> } | undefined,
  dx: number,
  dy: number,
  computed?: StudioComputedPosition,
): Record<string, string> {
  const styles: Record<string, string> = {};
  const position = (layer?.styles.position ?? computed?.position)?.trim().toLowerCase();
  if (dx !== 0) {
    const useLeft =
      position === "relative" ||
      ((position === "absolute" || position === "fixed") &&
        (layer?.styles.left !== undefined || isUsableComputedOffset(computed?.left)));
    const prop = useLeft ? "left" : "margin-left";
    const base = useLeft
      ? (layer?.styles.left ?? computed?.left)
      : (resolveInlineMarginBase(layer?.styles, "margin-left") ?? computed?.marginLeft);
    styles[prop] = adjustCssLength(base, dx);
  }
  if (dy !== 0) {
    const useTop =
      position === "relative" ||
      ((position === "absolute" || position === "fixed") &&
        (layer?.styles.top !== undefined || isUsableComputedOffset(computed?.top)));
    const prop = useTop ? "top" : "margin-top";
    const base = useTop
      ? (layer?.styles.top ?? computed?.top)
      : (resolveInlineMarginBase(layer?.styles, "margin-top") ?? computed?.marginTop);
    styles[prop] = adjustCssLength(base, dy);
  }
  return styles;
}

/** The open frame and its responsive copies as the row the stage lays them in. */
function withResponsiveCopies(frame: { readonly width: number; readonly height: number }): {
  readonly width: number;
  readonly height: number;
} {
  return {
    width: RESPONSIVE_PIXELS.reduce((total, width) => total + STAGE_GAP + width, frame.width),
    height: frame.height,
  };
}

function frameStageOffsetX(block: CanvasDesignBlock, targetFrameId: string): number {
  let offset = 0;
  for (const frame of block.frames) {
    if (String(frame.frameId) === targetFrameId) return offset;
    offset += designFrameDimensions(block, frame).width + STAGE_GAP;
  }
  return 0;
}

export function DesignStudio({
  block,
  theme,
  assetUrls,
  resolvedFonts,
  fontRuntime,
  allowProjectFonts = false,
  agentEditing = false,
  mode = "dialog",
  compact: inPanel = false,
  readOnly = false,
  shortcutsActive = true,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onSave,
  onUpdateBlock,
  onAttachDesignElement,
  onQuickExport,
  onPlay,
  onExpandDialog,
  onClose,
  externalNotice,
  onDiscardReload,
  runView,
}: DesignStudioProps) {
  const firstFrameId = String(block.frames[0]?.frameId ?? "");
  const host = useDesignStudioHost();
  const running = block.runsScript === true;
  const documentSize = block.size === "document";
  const [stage, setStage] = useState<"design" | "run">("design");
  const [responsive, setResponsive] = useState(false);
  const [picks, setPicks] = useState<ReadonlyArray<StudioPick>>([]);
  const [marks, setMarks] = useState<ReadonlyArray<StudioMark>>([]);
  const [markKind, setMarkKind] = useState<StudioMarkKind>("arrow");
  const [askOpen, setAskOpen] = useState(false);
  const [sideTab, setSideTab] = useState<StudioSideTab>("inspect");
  const [agentDialog, setAgentDialog] = useState<StudioAgentDialog | undefined>(undefined);
  const agentMenuRef = useRef<HTMLButtonElement | null>(null);
  const handoffMenuRef = useRef<HTMLButtonElement | null>(null);
  const studioRootRef = useRef<HTMLDivElement | null>(null);
  const [studioFocused, setStudioFocused] = useState(false);
  const [selection, setSelection] = useState<StudioSelection>({ frameId: firstFrameId });
  const [hoveredLayerId, setHoveredLayerId] = useState<string | undefined>(undefined);
  const [tool, setTool] = useState<StudioTool>("select");
  const [zoom, setZoom] = useState(0.6);
  const [pan, setPan] = useState<{ readonly x: number; readonly y: number }>({ x: 48, y: 36 });
  // A narrow window's studio, in a tab or expanded, floats its panels over the
  // board as a side panel's does, rather than leaving no room for the board.
  const [narrowWindow] = useState(
    () => globalThis.matchMedia?.("(max-width: 760px)").matches === true,
  );
  const compact = inPanel || narrowWindow;
  const [layersOpen, setLayersOpen] = useState(!compact);
  const [inspectorOpen, setInspectorOpen] = useState(!compact);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  const [sessionFonts, setSessionFonts] = useState<ReadonlyArray<CanvasDesignFontFaceResolution>>(
    [],
  );
  const viewportSizeRef = useRef<{ readonly width: number; readonly height: number } | undefined>(
    undefined,
  );
  // The view the Studio last fitted on its own. While the person has not
  // panned or zoomed away from it, a resized pane (a dock turning into a
  // sheet in a narrow window) is fitted again, so the frame keeps inside it.
  const autoFitRef = useRef<
    { readonly zoom: number; readonly pan: { readonly x: number; readonly y: number } } | undefined
  >(undefined);
  const viewRef = useRef({ zoom, pan });
  viewRef.current = { zoom, pan };

  const effectiveResolvedFonts = useMemo<
    ReadonlyArray<CanvasDesignFontFaceResolution> | undefined
  >(() => {
    const base = resolvedFonts ?? [];
    if (base.length === 0 && sessionFonts.length === 0) return resolvedFonts;
    const seen = new Set<string>();
    const merged: Array<CanvasDesignFontFaceResolution> = [];
    for (const face of [...sessionFonts, ...base]) {
      const key = fontFaceKey(face);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(face);
    }
    return merged;
  }, [resolvedFonts, sessionFonts]);

  const activeFrame = useMemo<CanvasDesignFrame | undefined>(
    () =>
      block.frames.find((frame) => String(frame.frameId) === selection.frameId) ?? block.frames[0],
    [block.frames, selection.frameId],
  );

  const activeFrameId = activeFrame === undefined ? firstFrameId : String(activeFrame.frameId);
  const latestBlockRef = useRef({ block, activeFrameId, onUpdateBlock });
  latestBlockRef.current = { block, activeFrameId, onUpdateBlock };
  const activeFrameDims = useMemo(
    () => designFrameDimensions(block, activeFrame),
    [activeFrame, block],
  );

  // What a fit brings into view: the open frame, and beside it the copies
  // Widths draws of it.
  const fitDims = useMemo(
    () => (responsive ? withResponsiveCopies(activeFrameDims) : activeFrameDims),
    [activeFrameDims, responsive],
  );

  const handleViewportSize = useCallback(
    (size: { readonly width: number; readonly height: number }) => {
      viewportSizeRef.current = size;
      const lastFit = autoFitRef.current;
      const view = viewRef.current;
      const untouched =
        lastFit === undefined ||
        (lastFit.zoom === view.zoom &&
          lastFit.pan.x === view.pan.x &&
          lastFit.pan.y === view.pan.y);
      if (!untouched) return;
      const fitted = computeFitView(
        size,
        fitDims,
        lastFit === undefined ? 0 : frameStageOffsetX(block, activeFrameId),
        block.frames.length > 1,
      );
      autoFitRef.current = fitted;
      setZoom(fitted.zoom);
      setPan(fitted.pan);
    },
    [activeFrameId, block, fitDims],
  );

  const normalizedFrameHtml = useMemo(
    () => (activeFrame === undefined ? "" : ensureDesignLayerIds(activeFrame.html).html),
    [activeFrame],
  );

  const layers = useMemo(() => readDesignFrameLayers(normalizedFrameHtml), [normalizedFrameHtml]);

  const selectedLayer = useMemo(
    () =>
      selection.layerId === undefined
        ? undefined
        : layers.find((layer) => layer.id === selection.layerId),
    [layers, selection.layerId],
  );

  const commitFrameOps = useCallback(
    (
      frameId: string,
      ops: ReadonlyArray<CanvasDesignLayerOp>,
      coalesceKey?: string,
    ):
      | {
          readonly createdIds: ReadonlyArray<string>;
          readonly duplicatedIdMap: Readonly<Record<string, string>>;
        }
      | undefined => {
      const targetFrame = block.frames.find((frame) => String(frame.frameId) === frameId);
      if (targetFrame === undefined) return undefined;
      const normalizedTarget: CanvasDesignFrame = {
        ...targetFrame,
        html: ensureDesignLayerIds(targetFrame.html).html,
      };
      const result = applyDesignFrameLayerOps({
        frame: normalizedTarget,
        ops,
        declaredAssets: new Set((block.assets ?? []).map((asset) => String(asset.assetId))),
        runsScript: block.runsScript === true,
      });
      if (!result.ok) {
        setNotice(result.message);
        return undefined;
      }
      // An edit inside an instance that is not its own becomes its
      // component's, so every instance takes it rather than losing it.
      const kept = keepDesignInstanceEdits(
        {
          ...block,
          frames: block.frames.map((frame) =>
            String(frame.frameId) === frameId ? result.frame : frame,
          ),
        },
        frameId,
      );
      if (!kept.ok) {
        setNotice(kept.message);
        return undefined;
      }
      const changed = kept.componentIds.map(
        (componentId) =>
          kept.block.components?.find((component) => String(component.componentId) === componentId)
            ?.name ?? componentId,
      );
      setNotice(
        changed.length === 0
          ? undefined
          : `Changed ${changed.join(" and ")} and every instance of ${changed.length === 1 ? "it" : "them"}. Detach an instance to change it alone.`,
      );
      onUpdateBlock(kept.block, coalesceKey);
      return { createdIds: result.createdIds, duplicatedIdMap: result.duplicatedIdMap };
    },
    [block, onUpdateBlock],
  );

  const handleToggleLayerVisibility = useCallback(
    (layerId: string, hidden: boolean) => {
      const layer = layers.find((entry) => entry.id === layerId);
      if (hidden) {
        const authoredDisplay = layer?.styles.display?.trim();
        const hasAuthoredVisibleDisplay =
          authoredDisplay !== undefined &&
          authoredDisplay.length > 0 &&
          !/^none(?:\s*!\s*important)?$/i.test(authoredDisplay);
        const displayIsImportant =
          hasAuthoredVisibleDisplay && CSS_IMPORTANT_RE.test(authoredDisplay);
        const ops: CanvasDesignLayerOp[] = [
          ...(hasAuthoredVisibleDisplay
            ? [
                {
                  op: "set-attribute" as const,
                  targetId: layerId,
                  attributes: { "data-octant-display": authoredDisplay },
                },
              ]
            : []),
          {
            op: "set-style",
            targetId: layerId,
            styles: { display: displayIsImportant ? "none !important" : "none" },
          },
        ];
        commitFrameOps(activeFrameId, ops);
        return;
      }
      const restoredDisplay = layer?.savedDisplay?.trim();
      const clearVisibility =
        layer?.styles.visibility !== undefined &&
        /^hidden(?:\s*!\s*important)?$/i.test(layer.styles.visibility);
      const ops: CanvasDesignLayerOp[] = [
        {
          op: "set-style",
          targetId: layerId,
          styles: {
            display:
              restoredDisplay !== undefined && restoredDisplay.length > 0 ? restoredDisplay : null,
            ...(clearVisibility ? { visibility: null } : {}),
          },
        },
        ...(layer?.savedDisplay !== undefined
          ? [
              {
                op: "set-attribute" as const,
                targetId: layerId,
                attributes: { "data-octant-display": null },
              },
            ]
          : []),
      ];
      commitFrameOps(activeFrameId, ops);
    },
    [activeFrameId, commitFrameOps, layers],
  );

  // While a responsive width is chosen, a style is written as a media rule
  // for that width and narrower instead of onto the layer itself.
  const responsiveWidth = responsive ? selection.width : undefined;
  const styleOp = useCallback(
    (layerId: string, styles: Readonly<Record<string, string | null>>): CanvasDesignLayerOp =>
      responsiveWidth === undefined
        ? { op: "set-style", targetId: layerId, styles }
        : { op: "set-style", targetId: layerId, styles, media: { maxWidth: responsiveWidth } },
    [responsiveWidth],
  );

  const handleSetLayerStyle = useCallback(
    (layerId: string, styles: Readonly<Record<string, string | null>>, coalesceKey?: string) => {
      commitFrameOps(
        activeFrameId,
        [styleOp(layerId, styles)],
        coalesceKey === undefined || responsiveWidth === undefined
          ? coalesceKey
          : `${coalesceKey}@${String(responsiveWidth)}`,
      );
    },
    [activeFrameId, commitFrameOps, responsiveWidth, styleOp],
  );

  const handleSetLayerText = useCallback(
    (frameId: string, layerId: string, text: string) => {
      commitFrameOps(frameId, [{ op: "set-text", targetId: layerId, text }], `text:${layerId}`);
    },
    [commitFrameOps],
  );

  const handleDuplicateLayer = useCallback(
    (layerId: string) => {
      const outcome = commitFrameOps(activeFrameId, [{ op: "duplicate", targetId: layerId }]);
      const copyId = outcome?.duplicatedIdMap[layerId] ?? outcome?.createdIds[0];
      if (copyId !== undefined) {
        setSelection({ frameId: activeFrameId, layerId: copyId });
      }
    },
    [activeFrameId, commitFrameOps],
  );

  const handleDeleteLayer = useCallback(
    (layerId: string) => {
      const root = studioRootRef.current;
      const hadFocus = root !== null && root.contains(document.activeElement);
      const outcome = commitFrameOps(activeFrameId, [{ op: "delete", targetId: layerId }]);
      if (outcome !== undefined) {
        setSelection({ frameId: activeFrameId });
        if (hadFocus) {
          // Deleting a layer unmounts its row button; keep focus in this Studio so
          // immediate Cmd+Z or further shortcuts stay scoped to this editor.
          root.focus({ preventScroll: true });
        }
      }
    },
    [activeFrameId, commitFrameOps],
  );

  const handleMoveLayer = useCallback(
    (layerId: string, direction: "up" | "down") => {
      const target = layers.find((layer) => layer.id === layerId);
      if (target === undefined) return;
      const siblings = layers.filter((layer) => layer.parentId === target.parentId);
      const index = siblings.findIndex((layer) => layer.id === layerId);
      if (index === -1) return;
      if (direction === "up") {
        const previous = siblings[index - 1];
        if (previous === undefined) return;
        commitFrameOps(activeFrameId, [
          {
            op: "reorder",
            targetId: layerId,
            ...(target.parentId === undefined ? {} : { parentId: target.parentId }),
            beforeId: previous.id,
          },
        ]);
        return;
      }
      const afterNext = siblings[index + 2];
      commitFrameOps(activeFrameId, [
        {
          op: "reorder",
          targetId: layerId,
          ...(target.parentId === undefined ? {} : { parentId: target.parentId }),
          ...(afterNext === undefined ? {} : { beforeId: afterNext.id }),
        },
      ]);
    },
    [activeFrameId, commitFrameOps, layers],
  );

  const handleInsertElementAt = useCallback(
    (
      frameId: string,
      parentId: string | undefined,
      kind: "box" | "text",
      drawn?: StudioElementRect,
    ) => {
      const html =
        kind === "text"
          ? STUDIO_DEFAULT_TEXT_HTML
          : drawn === undefined
            ? STUDIO_DEFAULT_BOX_HTML
            : studioDrawnBoxHtml(drawn);
      const outcome = commitFrameOps(frameId, [
        {
          op: "insert-html",
          ...(parentId === undefined ? {} : { parentId }),
          html,
        },
      ]);
      const created = outcome?.createdIds[0];
      if (created !== undefined) {
        setSelection({ frameId, layerId: created });
        setTool("select");
      }
    },
    [commitFrameOps],
  );

  const handleResizeLayer = useCallback(
    (
      frameId: string,
      layerId: string,
      width: number | undefined,
      height: number | undefined,
      dx = 0,
      dy = 0,
      computedPosition?: StudioComputedPosition,
    ) => {
      const targetFrame = block.frames.find((frame) => String(frame.frameId) === frameId);
      const layer =
        targetFrame === undefined || (dx === 0 && dy === 0)
          ? undefined
          : readDesignFrameLayers(ensureDesignLayerIds(targetFrame.html).html).find(
              (entry) => entry.id === layerId,
            );
      const styles: Record<string, string> = {
        ...(width === undefined ? {} : { width: `${String(width)}px` }),
        ...(height === undefined ? {} : { height: `${String(height)}px` }),
        ...computePositionDeltaStyles(layer, dx, dy, computedPosition),
      };
      if (Object.keys(styles).length === 0) return;
      commitFrameOps(frameId, [styleOp(layerId, styles)], `resize:${layerId}`);
    },
    [block.frames, commitFrameOps, styleOp],
  );

  const handleMoveLayerPosition = useCallback(
    (
      frameId: string,
      layerId: string,
      dx: number,
      dy: number,
      computedPosition?: StudioComputedPosition,
    ) => {
      const targetFrame = block.frames.find((frame) => String(frame.frameId) === frameId);
      if (targetFrame === undefined) return;
      const frameLayers = readDesignFrameLayers(ensureDesignLayerIds(targetFrame.html).html);
      const layer = frameLayers.find((entry) => entry.id === layerId);
      const positionStyles = computePositionDeltaStyles(layer, dx, dy, computedPosition);
      if (Object.keys(positionStyles).length === 0) return;
      commitFrameOps(frameId, [styleOp(layerId, positionStyles)], `move:${layerId}`);
    },
    [block.frames, commitFrameOps, styleOp],
  );

  const handleAddFrame = useCallback(
    (preset: StudioFramePreset) => {
      if (block.frames.length >= CANVAS_MAX_DESIGN_FRAMES) {
        setNotice(`A design can hold at most ${String(CANVAS_MAX_DESIGN_FRAMES)} frames.`);
        return;
      }
      const nextId = Schema.decodeUnknownSync(CanvasDesignFrameId)(
        uniqueFrameId(block, `frame-${preset.id}`),
      );
      const nextFrame: CanvasDesignFrame = {
        frameId: nextId,
        title: `${preset.label} ${String(block.frames.length + 1)}`,
        html: '<section data-octant-id="root" style="padding:32px;display:flex;flex-direction:column;gap:16px"><h1 data-octant-id="heading">New frame</h1><p data-octant-id="body">Click or use Box / Text tools to build.</p></section>',
        customSize: { width: preset.width, height: preset.height },
      };
      setNotice(undefined);
      onUpdateBlock({ ...block, frames: [...block.frames, nextFrame] });
      setSelection({ frameId: String(nextId) });
      setTool("select");
    },
    [block, onUpdateBlock],
  );

  const handleDuplicateFrame = useCallback(
    (frameId: string) => {
      if (block.frames.length >= CANVAS_MAX_DESIGN_FRAMES) {
        setNotice(`A design can hold at most ${String(CANVAS_MAX_DESIGN_FRAMES)} frames.`);
        return;
      }
      const source = block.frames.find((frame) => String(frame.frameId) === frameId);
      if (source === undefined) return;
      const copyBase = `${frameId.slice(0, Math.max(1, MAX_DESIGN_FRAME_ID_LENGTH - "-copy".length))}-copy`;
      const nextId = Schema.decodeUnknownSync(CanvasDesignFrameId)(uniqueFrameId(block, copyBase));
      const copy: CanvasDesignFrame = {
        ...source,
        frameId: nextId,
        title: `${source.title} copy`,
      };
      setNotice(undefined);
      onUpdateBlock({ ...block, frames: [...block.frames, copy] });
      setSelection({ frameId: String(nextId) });
    },
    [block, onUpdateBlock],
  );

  const handleDeleteFrame = useCallback(
    (frameId: string) => {
      if (block.frames.length <= 1) return;
      const remaining = block.frames.filter((frame) => String(frame.frameId) !== frameId);
      onUpdateBlock({ ...block, frames: remaining });
      setSelection({ frameId: String(remaining[0]?.frameId ?? "") });
    },
    [block, onUpdateBlock],
  );

  const handleUpdateFrameMeta = useCallback(
    (
      frameId: string,
      patch: {
        readonly title?: string;
        readonly customSize?: { readonly width: number; readonly height: number };
      },
    ) => {
      onUpdateBlock(
        {
          ...block,
          frames: block.frames.map((frame) =>
            String(frame.frameId) === frameId
              ? {
                  ...frame,
                  ...(patch.title === undefined || patch.title.trim() === ""
                    ? {}
                    : { title: patch.title.trim() }),
                  ...(patch.customSize === undefined ? {} : { customSize: patch.customSize }),
                }
              : frame,
          ),
        },
        `frame-meta:${frameId}`,
      );
    },
    [block, onUpdateBlock],
  );

  const handleAddDesignFont = useCallback(
    (
      font: CanvasDesignFont,
      applyToLayerId?: string,
      downloadedFaces?: ReadonlyArray<CanvasDesignFontFaceResolution>,
      targetFrameId?: string,
    ): { readonly ok: true } | { readonly ok: false; readonly message: string } => {
      // Read the latest block draft so an async Google Font download never
      // overwrites concurrent layer edits or newly added frames.
      const {
        block: latestBlock,
        activeFrameId: latestActiveFrameId,
        onUpdateBlock: latestOnUpdateBlock,
      } = latestBlockRef.current;
      const existing = latestBlock.fonts ?? [];
      const deduped = existing.filter(
        (entry) => entry.family.toLowerCase() !== font.family.toLowerCase(),
      );
      if (deduped.length >= CANVAS_MAX_DESIGN_FONTS) {
        const message = `A design can declare at most ${String(CANVAS_MAX_DESIGN_FONTS)} font families. Remove or replace an existing font first.`;
        setNotice(message);
        return { ok: false, message };
      }
      if (downloadedFaces !== undefined && downloadedFaces.length > 0) {
        setSessionFonts((previous) => {
          const seen = new Set(downloadedFaces.map(fontFaceKey));
          return [...downloadedFaces, ...previous.filter((face) => !seen.has(fontFaceKey(face)))];
        });
      }
      let nextFrames = latestBlock.frames;
      const resolvedFrameId = targetFrameId ?? latestActiveFrameId;
      const targetFrame = latestBlock.frames.find(
        (frame) => String(frame.frameId) === resolvedFrameId,
      );
      if (applyToLayerId !== undefined && targetFrame !== undefined) {
        const normalizedTarget: CanvasDesignFrame = {
          ...targetFrame,
          html: ensureDesignLayerIds(targetFrame.html).html,
        };
        const applied = applyDesignFrameLayerOps({
          frame: normalizedTarget,
          ops: [
            {
              op: "set-style",
              targetId: applyToLayerId,
              styles: { "font-family": `"${font.family}", sans-serif` },
            },
          ],
          declaredAssets: new Set((latestBlock.assets ?? []).map((asset) => String(asset.assetId))),
          runsScript: latestBlock.runsScript === true,
        });
        if (applied.ok) {
          nextFrames = latestBlock.frames.map((frame) =>
            String(frame.frameId) === resolvedFrameId ? applied.frame : frame,
          );
        }
      }
      setNotice(undefined);
      latestOnUpdateBlock({
        ...latestBlock,
        fonts: [...deduped, font],
        frames: nextFrames,
      });
      return { ok: true };
    },
    [],
  );

  const handleRemoveDesignFont = useCallback((family: string) => {
    const lower = family.toLowerCase();
    const { block: latestBlock, onUpdateBlock: latestOnUpdateBlock } = latestBlockRef.current;
    const remaining = (latestBlock.fonts ?? []).filter(
      (entry) => entry.family.toLowerCase() !== lower,
    );
    setSessionFonts((previous) => previous.filter((face) => face.family.toLowerCase() !== lower));
    setNotice(undefined);
    const { fonts: _removed, ...rest } = latestBlock;
    latestOnUpdateBlock(remaining.length === 0 ? rest : { ...rest, fonts: remaining });
  }, []);

  const focusFrame = useCallback(
    (frameId: string) => {
      setSelection({ frameId });
      const target = block.frames.find((frame) => String(frame.frameId) === frameId);
      if (target === undefined || viewportSizeRef.current === undefined) return;
      const fitted = computeFitView(
        viewportSizeRef.current,
        designFrameDimensions(block, target),
        frameStageOffsetX(block, frameId),
        block.frames.length > 1,
      );
      setZoom(fitted.zoom);
      setPan(fitted.pan);
    },
    [block],
  );

  const handleResetView = useCallback(() => {
    const fitted = computeFitView(
      viewportSizeRef.current,
      fitDims,
      frameStageOffsetX(block, activeFrameId),
      block.frames.length > 1,
    );
    autoFitRef.current = fitted;
    setZoom(fitted.zoom);
    setPan(fitted.pan);
  }, [activeFrameId, block, fitDims]);

  // Turning Widths on or off brings what it draws, or the frame alone, into view.
  const resetViewRef = useRef(handleResetView);
  resetViewRef.current = handleResetView;
  const fittedResponsiveRef = useRef(responsive);
  useEffect(() => {
    if (fittedResponsiveRef.current === responsive) return;
    fittedResponsiveRef.current = responsive;
    resetViewRef.current();
  }, [responsive]);

  const toggleLayers = useCallback(() => {
    setLayersOpen((open) => {
      const next = !open;
      if (compact && next) setInspectorOpen(false);
      return next;
    });
  }, [compact]);

  const toggleInspector = useCallback(() => {
    setInspectorOpen((open) => {
      const next = !open;
      if (compact && next) setLayersOpen(false);
      return next;
    });
  }, [compact]);

  useEffect(() => {
    if (onAttachDesignElement === undefined && tool === "comment") {
      setTool("select");
    }
  }, [onAttachDesignElement, tool]);

  const handleAttachDesignElement = useCallback(
    (frameId: string, _layerId: string | undefined, label: string) => {
      if (onAttachDesignElement === undefined) return;
      onAttachDesignElement({
        kind: "frame",
        blockId: String(block.blockId),
        frameId,
        label,
      });
      setNotice(`Attached ${label} to thread composer.`);
    },
    [block.blockId, onAttachDesignElement],
  );

  const handlePick = useCallback((pick: StudioPick, additive: boolean) => {
    setPicks((current) => {
      if (current.some((entry) => samePick(entry, pick))) {
        return current.filter((entry) => !samePick(entry, pick));
      }
      return (additive ? [...current, pick] : [pick]).slice(-MAX_STUDIO_PICKS);
    });
    setAskOpen(true);
  }, []);

  const handleMark = useCallback((mark: StudioMark) => {
    setMarks((current) => [...current, mark].slice(-MAX_STUDIO_MARKS));
    setAskOpen(true);
  }, []);

  const pickedFrameIds = useMemo(
    () => picks.flatMap((pick) => (pick.kind === "frame" ? [pick.frameId] : [])),
    [picks],
  );

  const frameTitle = useCallback(
    (frameId: string) =>
      block.frames.find((frame) => String(frame.frameId) === frameId)?.title ?? frameId,
    [block.frames],
  );

  // A pick may be on any frame, while `layers` holds only the one shown.
  const pickedLayers = useMemo(() => {
    const picked = new Set(picks.map((pick) => pick.frameId));
    return new Map(
      block.frames
        .filter((frame) => picked.has(String(frame.frameId)))
        .map((frame) => [
          String(frame.frameId),
          readDesignFrameLayers(ensureDesignLayerIds(frame.html).html),
        ]),
    );
  }, [block.frames, picks]);
  const layerOf = useCallback(
    (frameId: string, layerId: string) =>
      pickedLayers.get(frameId)?.find((layer) => layer.id === layerId),
    [pickedLayers],
  );

  const reportAgent = useCallback((outcome: DesignStudioAgentOutcome, sent: string) => {
    setNotice(outcome.status === "sent" ? sent : outcome.message);
  }, []);

  // The ask the host has not answered yet. A press with the same words,
  // picks and marks retries it under the same id; anything else is a new
  // ask, and the host lets go of the old one.
  const pendingAskRef = useRef<{ readonly askId: string; readonly content: string } | undefined>(
    undefined,
  );
  const forgetPendingAsk = useCallback(() => {
    const pending = pendingAskRef.current;
    pendingAskRef.current = undefined;
    if (pending !== undefined) host?.forgetAsk?.(pending.askId);
  }, [host]);
  const forgetPendingAskRef = useRef(forgetPendingAsk);
  forgetPendingAskRef.current = forgetPendingAsk;
  useEffect(() => () => forgetPendingAskRef.current(), []);

  const handleAsk = useCallback(
    async (prompt: string): Promise<DesignStudioAgentOutcome> => {
      if (host?.ask === undefined) {
        return { status: "refused", message: "This artifact has no thread to ask." };
      }
      const blockId = String(block.blockId);
      const content = JSON.stringify([blockId, prompt, picks, marks]);
      if (pendingAskRef.current?.content !== content) forgetPendingAsk();
      const askId = pendingAskRef.current?.askId ?? crypto.randomUUID();
      pendingAskRef.current = { askId, content };
      const outcome = await host.ask({ askId, blockId, prompt, picks, marks });
      if (outcome.status !== "refused" || outcome.unconfirmed !== true) {
        if (pendingAskRef.current?.askId === askId) pendingAskRef.current = undefined;
      }
      if (outcome.status === "sent") {
        setPicks([]);
        setMarks([]);
        setTool("select");
      }
      return outcome;
    },
    [block.blockId, forgetPendingAsk, host, marks, picks],
  );

  const handleCritique = useCallback(() => {
    const critique = host?.critique;
    if (critique === undefined) return;
    void critique({ blockId: String(block.blockId), frameIds: pickedFrameIds }).then(
      (outcome) =>
        reportAgent(
          outcome,
          "Asked the thread for a critique. Its findings arrive as comments on the layers.",
        ),
      () => setNotice("The thread did not take the request. Try again."),
    );
  }, [block.blockId, host, pickedFrameIds, reportAgent]);

  const handleBuildInCode = useCallback(() => {
    host?.buildInCode?.({ blockId: String(block.blockId), frameIds: pickedFrameIds });
  }, [block.blockId, host, pickedFrameIds]);

  const handlePrintFrames = useCallback(() => {
    const frameIds = pickedFrameIds.length > 0 ? pickedFrameIds : [activeFrameId];
    void printStudioFrames(block, frameIds, {
      assetUrls,
      ...(theme === undefined ? {} : { theme }),
      ...(effectiveResolvedFonts === undefined ? {} : { resolvedFonts: effectiveResolvedFonts }),
    }).then(setNotice);
  }, [activeFrameId, assetUrls, block, effectiveResolvedFonts, pickedFrameIds, theme]);

  const handleExportFrames = useCallback(() => {
    const frameIds = pickedFrameIds.length > 0 ? pickedFrameIds : [activeFrameId];
    host?.exportFrames?.({ blockId: String(block.blockId), frameIds });
  }, [activeFrameId, block.blockId, host, pickedFrameIds]);

  const handleCopyFrame = useCallback(() => {
    const copyFrame = host?.copyFrame;
    if (copyFrame === undefined) return;
    // One frame: the one picked, or else the one open.
    const frameId =
      pickedFrameIds.length === 1 ? (pickedFrameIds[0] ?? activeFrameId) : activeFrameId;
    void copyFrame({ blockId: String(block.blockId), frameId }).then(setNotice);
  }, [activeFrameId, block.blockId, host, pickedFrameIds]);

  const handleInsertAsset = useCallback(
    (html: string) => {
      const anchor = selectedLayer;
      const siblings =
        anchor === undefined ? [] : layers.filter((layer) => layer.parentId === anchor.parentId);
      const next =
        anchor === undefined
          ? undefined
          : siblings[siblings.findIndex((layer) => layer.id === anchor.id) + 1];
      const outcome = commitFrameOps(activeFrameId, [
        {
          op: "insert-html",
          ...(anchor?.parentId === undefined ? {} : { parentId: anchor.parentId }),
          ...(next === undefined ? {} : { beforeId: next.id }),
          html,
        },
      ]);
      const created = outcome?.createdIds[0];
      if (created !== undefined) setSelection({ frameId: activeFrameId, layerId: created });
    },
    [activeFrameId, commitFrameOps, layers, selectedLayer],
  );

  const selectedInstance = useMemo(
    () =>
      selection.layerId === undefined
        ? undefined
        : designLayerInstance(normalizedFrameHtml, selection.layerId),
    [normalizedFrameHtml, selection.layerId],
  );

  const handlePlaceComponent = useCallback(
    (componentId: string) => {
      const component = block.components?.find(
        (entry) => String(entry.componentId) === componentId,
      );
      const html =
        component === undefined
          ? undefined
          : designComponentInstanceHtml(
              component,
              designInstanceId(normalizedFrameHtml, componentId),
            );
      if (html !== undefined) handleInsertAsset(html);
    },
    [block.components, handleInsertAsset, normalizedFrameHtml],
  );

  /** The design with its active frame's layers named, as the layer list shows them. */
  const withNamedLayers = useCallback(
    (): CanvasDesignBlock => ({
      ...block,
      frames: block.frames.map((frame) =>
        String(frame.frameId) === activeFrameId ? { ...frame, html: normalizedFrameHtml } : frame,
      ),
    }),
    [activeFrameId, block, normalizedFrameHtml],
  );

  const handleMakeComponent = useCallback(
    (layerId: string, name: string) => {
      const made = makeDesignComponent(withNamedLayers(), {
        frameId: activeFrameId,
        layerId,
        name,
      });
      if (!made.ok) {
        setNotice(made.message);
        return;
      }
      setNotice(undefined);
      onUpdateBlock(made.block);
    },
    [activeFrameId, onUpdateBlock, withNamedLayers],
  );

  const handleDetachInstance = useCallback(
    (instanceId: string) => {
      const detached = detachDesignInstance(withNamedLayers(), {
        frameId: activeFrameId,
        layerId: instanceId,
      });
      if (!detached.ok) {
        setNotice(detached.message);
        return;
      }
      setNotice(undefined);
      onUpdateBlock(detached.block);
    },
    [activeFrameId, onUpdateBlock, withNamedLayers],
  );

  const handleLinkLayer = useCallback(
    (layerId: string, frameId: string | null, transition?: CanvasFlowTransition | null) => {
      commitFrameOps(activeFrameId, [
        {
          op: "link",
          targetId: layerId,
          frameId,
          ...(transition === undefined ? {} : { transition }),
        },
      ]);
    },
    [activeFrameId, commitFrameOps],
  );

  // While Prototype is open, a link is drawn from the selected layer to a
  // frame on the artboard, and each frame names the motion a link enters it with.
  const prototypeOpen = inspectorOpen && stage === "design" && !readOnly && sideTab === "prototype";
  const entrances = useMemo(
    () =>
      designFrameEntrances(
        block.frames.map((frame) => ({ frameId: String(frame.frameId), html: frame.html })),
      ),
    [block.frames],
  );
  // While a link is being drawn, Escape belongs to the artboard, which ends
  // the link and leaves the layer selected.
  const linkDrawingRef = useRef(false);
  const handleLinkDrawing = useCallback((drawing: boolean) => {
    linkDrawingRef.current = drawing;
  }, []);
  const prototypeConnect = useMemo<StudioPrototypeConnect | undefined>(
    () =>
      prototypeOpen
        ? {
            entrances,
            onLink: (frameId, layerId, toFrameId) => {
              setSelection({ frameId, layerId });
              commitFrameOps(frameId, [{ op: "link", targetId: layerId, frameId: toFrameId }]);
            },
            onDrawing: handleLinkDrawing,
            // A link is drawn from the open frame's selected layer.
            calledLayer: (layerId) =>
              studioLayerCalled(
                layers.find((layer) => layer.id === layerId),
                layerId,
              ),
          }
        : undefined,
    [commitFrameOps, entrances, handleLinkDrawing, layers, prototypeOpen],
  );

  const agentItems = useMemo(() => {
    const items: OctantMenuItem[] = [];
    if (host?.ask !== undefined) {
      items.push({
        label: "Ask about a selection",
        description: "Point, select, or mark, then prompt",
        value: "ask",
      });
    }
    if (host?.critique !== undefined) {
      items.push({
        label: "Critique",
        description: "Findings left as comments on layers",
        value: "critique",
      });
    }
    if (host?.explore !== undefined && !readOnly) {
      items.push({
        label: "Explore directions…",
        description: "Two to five, each with its own model",
        value: "explore",
      });
    }
    if (host?.startFrom !== undefined && !readOnly) {
      items.push({
        label: "Start from a picture…",
        description: "Recreate a screenshot as layers",
        value: "start-from",
      });
    }
    return items;
  }, [host, readOnly]);

  const handoffItems = useMemo(() => {
    const items: OctantMenuItem[] = [];
    if (host?.buildInCode !== undefined) {
      items.push({
        label: "Build in a new thread",
        description: "Use this design in a new thread in this Project",
        value: "build",
      });
    }
    if (host?.phoneLink !== undefined) {
      items.push({
        label: "Open on phone…",
        description: "A code the phone app reads",
        value: "phone",
      });
    }
    if (host?.sendToPhone !== undefined) {
      items.push({
        label: "Continue on phone…",
        description: "A phone paired with this computer opens the design",
        value: "send-phone",
      });
    }
    // A document-size design is one page that grows with its content, not
    // frames of a fixed size, so the host draws no picture of it and its
    // frames cannot be chosen for an export; it exports whole, from the Canvas.
    if (host?.copyFrame !== undefined && !documentSize) {
      items.push({
        label: "Copy as PNG",
        description: pickedFrameIds.length === 1 ? "The picked frame" : "The open frame",
        value: "copy-png",
      });
    }
    // A running design is one program, so it exports whole, from the Canvas.
    if (host?.exportFrames !== undefined && !running && !documentSize) {
      items.push({
        label: pickedFrameIds.length > 1 ? "Export chosen frames…" : "Export this frame…",
        description: "PNGs or one PDF, to an export destination",
        value: "export",
      });
    }
    items.push({
      label: pickedFrameIds.length > 1 ? "Print chosen frames…" : "Print this frame…",
      description: "Save as one PDF from the print dialog",
      value: "print",
    });
    return items;
  }, [documentSize, host, pickedFrameIds.length, running]);
  // The tooltip names only what the menu offers here.
  const handoffTooltip = useMemo(() => {
    const offered = new Set(handoffItems.map((item) => item.value));
    const words = [
      offered.has("build") ? "build" : undefined,
      offered.has("phone") || offered.has("send-phone") ? "phone" : undefined,
      offered.has("copy-png") ? "copy" : undefined,
      offered.has("export") ? "export" : undefined,
      "print",
    ].filter((word) => word !== undefined);
    return `Hand off: ${words.join(", ")}`;
  }, [handoffItems]);

  const draftCommittersRef = useRef(new Set<() => void>());
  const registerDraftCommitter = useCallback((commit: () => void) => {
    draftCommittersRef.current.add(commit);
    return () => {
      draftCommittersRef.current.delete(commit);
    };
  }, []);
  const commitPendingDrafts = useCallback(() => {
    for (const commit of draftCommittersRef.current) {
      commit();
    }
  }, []);

  useLayoutEffect(() => {
    if (!shortcutsActive || agentDialog !== undefined || (running && stage === "run")) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (mode === "inline") {
        if (document.querySelector('[role="dialog"]') !== null) return;
        // Scope inline Studio shortcuts strictly to the editor that owns focus so
        // split panes never delete, undo, or mutate an inactive design artifact.
        const root = studioRootRef.current;
        if (root === null) return;
        const targetNode = event.target instanceof Node ? event.target : null;
        const activeEl = document.activeElement;
        const insideThisStudio =
          (targetNode !== null && root.contains(targetNode)) ||
          (activeEl !== null && root.contains(activeEl));
        if (!insideThisStudio) return;
      }
      const key = event.key.toLowerCase();
      if (!readOnly && (event.metaKey || event.ctrlKey) && key === "s") {
        event.preventDefault();
        commitPendingDrafts();
        onSave?.();
        return;
      }
      if (isEditableFocus(event.target)) return;
      if (!readOnly && (event.metaKey || event.ctrlKey) && key === "z") {
        event.preventDefault();
        if (event.shiftKey) onRedo?.();
        else onUndo?.();
        return;
      }
      if (!readOnly && event.ctrlKey && !event.metaKey && key === "y") {
        event.preventDefault();
        onRedo?.();
        return;
      }
      if (
        !readOnly &&
        (event.metaKey || event.ctrlKey) &&
        key === "d" &&
        selectedLayer !== undefined
      ) {
        event.preventDefault();
        handleDuplicateLayer(selectedLayer.id);
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "Escape" && linkDrawingRef.current) return;
      if (event.key === "Escape" && (tool === "lasso" || tool === "mark")) {
        event.preventDefault();
        setTool("select");
        return;
      }
      if (event.key === "Escape" && selection.layerId !== undefined) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        setSelection({ frameId: activeFrameId });
        return;
      }
      if (key === "v") setTool("select");
      else if (key === "h") setTool("hand");
      else if (!readOnly && key === "f") {
        const preset = STUDIO_FRAME_PRESETS[0];
        if (preset !== undefined) handleAddFrame(preset);
      } else if (!readOnly && key === "r") setTool("box");
      else if (!readOnly && key === "t") setTool("text");
      else if (key === "c" && onAttachDesignElement !== undefined) setTool("comment");
      else if (key === "l" && host?.ask !== undefined) {
        setTool("lasso");
        setAskOpen(true);
      } else if (key === "m" && host?.ask !== undefined) {
        setTool("mark");
        setAskOpen(true);
      } else if (key === "0") handleResetView();
      else if (key === "=" || key === "+") {
        setZoom((z) => Math.min(MAX_STUDIO_ZOOM, Math.round((z + 0.1) * 100) / 100));
      } else if (key === "-") {
        setZoom((z) => Math.max(MIN_STUDIO_ZOOM, Math.round((z - 0.1) * 100) / 100));
      } else if (
        !readOnly &&
        (event.key === "Backspace" || event.key === "Delete") &&
        selectedLayer !== undefined
      ) {
        event.preventDefault();
        handleDeleteLayer(selectedLayer.id);
      } else if (
        !readOnly &&
        selectedLayer !== undefined &&
        (event.key === "ArrowUp" ||
          event.key === "ArrowDown" ||
          event.key === "ArrowLeft" ||
          event.key === "ArrowRight")
      ) {
        event.preventDefault();
        const step = event.shiftKey ? 8 : 1;
        const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
        const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
        const frameIframe =
          studioRootRef.current?.querySelector<HTMLIFrameElement>(
            `[data-studio-frame="${CSS.escape(activeFrameId)}"] iframe`,
          ) ?? null;
        const computedPosition = readComputedLayerPosition(frameIframe, selectedLayer.id);
        const positionStyles = computePositionDeltaStyles(selectedLayer, dx, dy, computedPosition);
        if (Object.keys(positionStyles).length > 0) {
          handleSetLayerStyle(selectedLayer.id, positionStyles, `nudge:${selectedLayer.id}`);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [
    activeFrameId,
    agentDialog,
    commitPendingDrafts,
    handleAddFrame,
    handleDeleteLayer,
    handleDuplicateLayer,
    handleResetView,
    handleSetLayerStyle,
    mode,
    onAttachDesignElement,
    onRedo,
    onSave,
    onUndo,
    readOnly,
    host,
    running,
    selectedLayer,
    selection.layerId,
    shortcutsActive,
    stage,
    tool,
  ]);

  const framePresetItems = useMemo(
    () =>
      STUDIO_FRAME_PRESETS.map((preset) => ({
        label: preset.label,
        description: `${STUDIO_PRESET_GROUP_LABEL[preset.group]} · ${String(preset.width)} × ${String(preset.height)}`,
        value: preset.id,
      })),
    [],
  );

  const framePickerItems = useMemo(
    () =>
      block.frames.map((frame) => ({
        label: frame.title,
        value: String(frame.frameId),
      })),
    [block.frames],
  );

  return (
    <div
      className={[
        "design-studio",
        mode === "inline" ? "design-studio--inline" : "",
        compact ? "design-studio--compact" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-mode={mode}
      data-testid="design-studio"
      onBlur={(event) => {
        const nextFocus = event.relatedTarget;
        if (!(nextFocus instanceof Node) || !event.currentTarget.contains(nextFocus)) {
          setStudioFocused(false);
        }
      }}
      onFocus={() => setStudioFocused(true)}
      onPointerDownCapture={(event) => {
        if (mode !== "inline") return;
        const root = studioRootRef.current;
        if (root === null) return;
        const target = event.target instanceof HTMLElement ? event.target : null;
        if (
          target !== null &&
          target.closest("button, input, textarea, select, [tabindex], [contenteditable]") !== null
        ) {
          return;
        }
        if (!root.contains(document.activeElement)) {
          root.focus({ preventScroll: true });
        }
      }}
      ref={studioRootRef}
      tabIndex={-1}
    >
      {/* The app's one Canvas bar: what is open at its left, history and zoom
          after it, and what acts on the design at its right. */}
      <header className="canvas-bar design-studio__topbar">
        <OctantTooltip label={layersOpen ? "Hide layers" : "Show layers"} side="bottom">
          <OctantButton
            aria-label={layersOpen ? "Hide layers panel" : "Show layers panel"}
            aria-pressed={layersOpen}
            onClick={toggleLayers}
            size="icon"
            type="button"
            variant={layersOpen ? "secondary" : "ghost"}
          >
            <PanelLeft aria-hidden="true" size={16} />
          </OctantButton>
        </OctantTooltip>
        {/* The expanded studio has no Canvas bar above it, so it names the
            design; in a tab that bar already does. Each frame's caption on the
            board names the frame, so the frame picker counts them. */}
        {mode === "dialog" ? (
          <span className="canvas-bar__name" title={block.title}>
            {block.title}
          </span>
        ) : null}
        {host?.pages !== undefined &&
        (host.pages.list.length > 1 || (host.pages.onAdd !== undefined && !readOnly)) ? (
          <OctantMenu
            {...(host.pages.onAdd === undefined || readOnly
              ? {}
              : { actions: [{ label: "New page", onSelect: host.pages.onAdd }] })}
            items={host.pages.list.map((page) => ({
              label: page.title,
              value: page.blockId,
              ...(page.runsScript ? { description: "Runs script" } : {}),
            }))}
            onValueChange={host.pages.onSelect}
            selectionMode="radio"
            trigger={
              <>
                <span data-testid="design-studio-pages">
                  {host.pages.list.length > 1
                    ? `Page ${String(
                        host.pages.list.findIndex(
                          (page) => page.blockId === host.pages?.activeBlockId,
                        ) + 1,
                      )} of ${String(host.pages.list.length)}`
                    : "1 page"}
                </span>
                <ChevronDown aria-hidden="true" size={12} />
              </>
            }
            triggerClassName={BAR_MENU_CLASS}
            triggerLabel={`Pages, ${block.title} open`}
            value={host.pages.activeBlockId}
          />
        ) : null}
        {activeFrame !== undefined && block.frames.length > 1 ? (
          <OctantMenu
            items={framePickerItems}
            onValueChange={focusFrame}
            selectionMode="radio"
            trigger={
              <>
                <span>{`${String(block.frames.length)} frames`}</span>
                <ChevronDown aria-hidden="true" size={12} />
              </>
            }
            triggerClassName={BAR_MENU_CLASS}
            triggerLabel={`${String(block.frames.length)} frames, ${activeFrame.title} active`}
            value={activeFrameId}
          />
        ) : null}
        {running && runView !== undefined ? (
          <div
            aria-label="Design or run"
            className="design-studio__stage-switch"
            data-testid="design-studio-stage"
            role="group"
          >
            <OctantButton
              aria-pressed={stage === "design"}
              data-testid="design-studio-stage-design"
              onClick={() => setStage("design")}
              type="button"
              variant={stage === "design" ? "secondary" : "ghost"}
            >
              Design
            </OctantButton>
            <OctantButton
              aria-pressed={stage === "run"}
              data-testid="design-studio-stage-run"
              onClick={() => {
                commitPendingDrafts();
                setStage("run");
              }}
              type="button"
              variant={stage === "run" ? "secondary" : "ghost"}
            >
              Run
            </OctantButton>
          </div>
        ) : null}
        {stage === "run" ? null : (
          <span className="canvas-bar__middle">
            {readOnly ? null : (
              <CanvasHistoryButtons
                canRedo={canRedo && onRedo !== undefined}
                canUndo={canUndo && onUndo !== undefined}
                onRedo={() => onRedo?.()}
                onUndo={() => onUndo?.()}
              />
            )}
            <BoardZoomControls
              atMax={zoom >= MAX_STUDIO_ZOOM}
              atMin={zoom <= MIN_STUDIO_ZOOM}
              fitLabel="Fit frame to view (0)"
              label="Zoom"
              onFit={handleResetView}
              onZoomIn={() =>
                setZoom((z) => Math.min(MAX_STUDIO_ZOOM, Math.round((z + 0.1) * 100) / 100))
              }
              onZoomOut={() =>
                setZoom((z) => Math.max(MIN_STUDIO_ZOOM, Math.round((z - 0.1) * 100) / 100))
              }
              zoom={zoom}
            />
          </span>
        )}
        {readOnly ? (
          <span className="design-studio__readonly-pill" data-testid="design-studio-readonly">
            Older version
          </span>
        ) : null}
        {agentEditing ? (
          <span
            className="design-studio__agent-pill"
            data-testid="design-studio-agent-editing"
            role="status"
          >
            <span aria-hidden="true" className="design-studio__agent-dot" />
            Agent editing
          </span>
        ) : null}
        <span className="canvas-bar__end">
          {agentItems.length === 0 || stage === "run" ? null : (
            <OctantMenu
              items={agentItems}
              onValueChange={(value) => {
                if (value === "ask") setAskOpen(true);
                else if (value === "critique") handleCritique();
                else if (value === "explore" || value === "start-from") setAgentDialog(value);
              }}
              selectionMode="action"
              trigger={
                <>
                  <Sparkles aria-hidden="true" size={16} />
                  <span className="canvas-bar__word">Agent</span>
                  <ChevronDown aria-hidden="true" className="canvas-bar__word" size={12} />
                </>
              }
              triggerClassName={BAR_MENU_CLASS}
              triggerLabel="Agent"
              triggerRef={agentMenuRef}
              triggerTooltip="Work on this design with the agent"
              value=""
            />
          )}
          {stage === "run" ? null : (
            <OctantMenu
              items={handoffItems}
              onValueChange={(value) => {
                if (value === "build") handleBuildInCode();
                else if (value === "phone") setAgentDialog("phone");
                else if (value === "send-phone")
                  host?.sendToPhone?.({ blockId: String(block.blockId) });
                else if (value === "copy-png") handleCopyFrame();
                else if (value === "export") handleExportFrames();
                else if (value === "print") handlePrintFrames();
              }}
              selectionMode="action"
              trigger={
                <>
                  <span>Hand off</span>
                  <ChevronDown aria-hidden="true" size={12} />
                </>
              }
              triggerClassName={BAR_MENU_CLASS}
              triggerLabel="Hand off"
              triggerRef={handoffMenuRef}
              triggerTooltip={handoffTooltip}
              value=""
            />
          )}
          {/* A slide has one size, so it has no other widths to show. */}
          {stage === "run" || block.size === "slide" ? null : (
            <OctantTooltip
              label={
                responsive ? "Hide the phone and tablet widths" : "Show phone and tablet widths"
              }
              side="bottom"
            >
              <OctantButton
                aria-label="Responsive widths"
                aria-pressed={responsive}
                data-testid="design-studio-responsive"
                onClick={() => {
                  if (responsive && selection.width !== undefined) {
                    setSelection({
                      frameId: selection.frameId,
                      ...(selection.layerId === undefined ? {} : { layerId: selection.layerId }),
                    });
                  }
                  // A floating panel would stand over the copies this draws.
                  if (compact && !responsive) {
                    setLayersOpen(false);
                    setInspectorOpen(false);
                  }
                  setResponsive((value) => !value);
                }}
                type="button"
                variant={responsive ? "secondary" : "ghost"}
              >
                Widths
              </OctantButton>
            </OctantTooltip>
          )}
          {onPlay === undefined ? null : (
            <OctantTooltip
              label={block.size === "slide" ? "Present slides" : "Play design"}
              side="bottom"
            >
              <OctantButton
                aria-label={block.size === "slide" ? "Present" : "Play"}
                onClick={() => onPlay(activeFrameId)}
                size="icon"
                type="button"
                variant="ghost"
              >
                <Play aria-hidden="true" size={16} />
              </OctantButton>
            </OctantTooltip>
          )}
          {readOnly || stage === "run" ? null : (
            <OctantTooltip label={inspectorOpen ? "Hide panel" : "Show panel"} side="bottom">
              <OctantButton
                aria-label={inspectorOpen ? "Hide design panel" : "Show design panel"}
                aria-pressed={inspectorOpen}
                data-testid="design-studio-panel-toggle"
                onClick={toggleInspector}
                size="icon"
                type="button"
                variant={inspectorOpen ? "secondary" : "ghost"}
              >
                <PanelRight aria-hidden="true" size={16} />
              </OctantButton>
            </OctantTooltip>
          )}
          {mode === "inline" && onExpandDialog !== undefined ? (
            <OctantTooltip label="Expand Design Studio" side="bottom">
              <OctantButton
                aria-label="Expand Design Studio"
                data-testid="design-studio-expand"
                onClick={onExpandDialog}
                size="icon"
                type="button"
                variant="ghost"
              >
                <Maximize2 aria-hidden="true" size={16} />
              </OctantButton>
            </OctantTooltip>
          ) : null}
          {mode === "dialog" && onClose !== undefined ? (
            <OctantButton
              aria-label="Close Design Studio"
              data-testid="design-studio-close"
              onClick={onClose}
              type="button"
              variant="secondary"
            >
              <X aria-hidden="true" size={16} />
              Done
            </OctantButton>
          ) : null}
        </span>
      </header>

      {notice === undefined ? null : (
        <p className="design-studio__notice" role="status">
          {notice}
        </p>
      )}
      {responsiveWidth === undefined || stage === "run" ? null : (
        <p className="design-studio__notice" data-testid="design-studio-width-note">
          {`Styles you change now apply at ${String(responsiveWidth)} px and narrower. Pick the frame itself to change them everywhere.`}
        </p>
      )}
      {mode === "dialog" && externalNotice !== undefined ? (
        <div
          className="design-studio__notice"
          data-testid="design-studio-external-notice"
          role="status"
        >
          <span>{externalNotice}</span>
          {onDiscardReload === undefined ? null : (
            <>
              {" "}
              <OctantButton
                data-testid="design-studio-reload-discard"
                onClick={onDiscardReload}
                size="sm"
                type="button"
                variant="secondary"
              >
                Reload latest
              </OctantButton>
            </>
          )}
        </div>
      ) : null}

      <div className="design-studio__workspace">
        {layersOpen ? (
          <DesignLayersPanel
            block={block}
            layers={layers}
            onAddFrame={handleAddFrame}
            onDeleteFrame={handleDeleteFrame}
            onDeleteLayer={handleDeleteLayer}
            onDuplicateFrame={handleDuplicateFrame}
            onDuplicateLayer={handleDuplicateLayer}
            onHoverLayer={setHoveredLayerId}
            onMoveLayer={handleMoveLayer}
            onSelectFrame={focusFrame}
            onSelectLayer={(layerId) =>
              setSelection({
                frameId: activeFrameId,
                layerId,
                // A layer picked from the list keeps the width being edited.
                ...(responsiveWidth === undefined ? {} : { width: responsiveWidth }),
              })
            }
            onToggleLayerVisibility={handleToggleLayerVisibility}
            readOnly={readOnly}
            selection={selection}
            {...(hoveredLayerId === undefined ? {} : { hoveredLayerId })}
          />
        ) : null}

        <div className="design-studio__center">
          {running && stage === "run" && runView !== undefined ? (
            <div className="design-studio__run" data-testid="design-studio-run">
              {runView}
            </div>
          ) : (
            <DesignArtboard
              agentEditing={agentEditing}
              marks={marks}
              markKind={markKind}
              picks={picks}
              responsiveWidths={responsive ? RESPONSIVE_PIXELS : NO_WIDTHS}
              assetUrls={assetUrls}
              block={block}
              onCommitInlineText={handleSetLayerText}
              onHoverLayer={setHoveredLayerId}
              onInsertElementAt={handleInsertElementAt}
              onMoveLayerPosition={handleMoveLayerPosition}
              onPanChange={setPan}
              onResizeLayer={handleResizeLayer}
              onSelect={setSelection}
              onViewportSize={handleViewportSize}
              onZoomChange={setZoom}
              pan={pan}
              readOnly={readOnly}
              registerDraftCommitter={registerDraftCommitter}
              selection={selection}
              shortcutsActive={shortcutsActive && (mode === "dialog" || studioFocused)}
              tool={tool}
              zoom={zoom}
              {...(hoveredLayerId === undefined ? {} : { hoveredLayerId })}
              {...(onAttachDesignElement === undefined
                ? {}
                : {
                    onCommentAt: handleAttachDesignElement,
                  })}
              {...(effectiveResolvedFonts === undefined
                ? {}
                : { resolvedFonts: effectiveResolvedFonts })}
              {...(theme === undefined ? {} : { theme })}
              {...(host?.ask === undefined ? {} : { onPick: handlePick, onMark: handleMark })}
              {...(prototypeConnect === undefined ? {} : { prototype: prototypeConnect })}
            />
          )}

          {askOpen && host?.ask !== undefined && stage === "design" ? (
            <StudioAskBar
              frameTitle={frameTitle}
              layerOf={layerOf}
              markKind={markKind}
              marks={marks}
              onClearMarks={() => setMarks([])}
              onClose={() => {
                forgetPendingAsk();
                setAskOpen(false);
                setPicks([]);
                setMarks([]);
                if (tool === "lasso" || tool === "mark") setTool("select");
              }}
              onRemovePick={(index) =>
                setPicks((current) => current.filter((_, position) => position !== index))
              }
              onSend={handleAsk}
              onSetMarkKind={setMarkKind}
              onSetTool={setTool}
              picks={picks}
              tool={tool}
            />
          ) : null}

          {stage === "run" ? null : (
            <div
              aria-label="Design Studio tools"
              className="design-studio__floating-bar octant-glass"
              data-testid="design-studio-toolbar"
              role="toolbar"
            >
              <OctantTooltip label="Select (V)" side="top">
                <OctantButton
                  aria-label="Select tool"
                  aria-pressed={tool === "select"}
                  onClick={() => setTool("select")}
                  size="icon-sm"
                  type="button"
                  variant={tool === "select" ? "secondary" : "ghost"}
                >
                  <MousePointer2 aria-hidden="true" size={16} />
                </OctantButton>
              </OctantTooltip>
              <OctantTooltip label="Hand pan (H)" side="top">
                <OctantButton
                  aria-label="Hand tool"
                  aria-pressed={tool === "hand"}
                  onClick={() => setTool("hand")}
                  size="icon-sm"
                  type="button"
                  variant={tool === "hand" ? "secondary" : "ghost"}
                >
                  <Move aria-hidden="true" size={16} />
                </OctantButton>
              </OctantTooltip>
              {readOnly ? null : (
                <>
                  <OctantMenu
                    items={framePresetItems}
                    onValueChange={(presetId) => {
                      const preset = STUDIO_FRAME_PRESETS.find((p) => p.id === presetId);
                      if (preset !== undefined) handleAddFrame(preset);
                    }}
                    selectionMode="action"
                    trigger={<SquareDashed aria-hidden="true" size={16} />}
                    triggerLabel="Add frame preset (F)"
                    value=""
                  />
                  <OctantTooltip label="Draw a box (R)" side="top">
                    <OctantButton
                      aria-label="Box tool"
                      aria-pressed={tool === "box"}
                      data-testid="design-studio-tool-box"
                      onClick={() => setTool("box")}
                      size="icon-sm"
                      type="button"
                      variant={tool === "box" ? "secondary" : "ghost"}
                    >
                      <Square aria-hidden="true" size={16} />
                    </OctantButton>
                  </OctantTooltip>
                  <OctantTooltip label="Insert text (T)" side="top">
                    <OctantButton
                      aria-label="Text tool"
                      aria-pressed={tool === "text"}
                      data-testid="design-studio-tool-text"
                      onClick={() => setTool("text")}
                      size="icon-sm"
                      type="button"
                      variant={tool === "text" ? "secondary" : "ghost"}
                    >
                      <Type aria-hidden="true" size={16} />
                    </OctantButton>
                  </OctantTooltip>
                </>
              )}
              {onAttachDesignElement === undefined ? null : (
                <OctantTooltip label="Comment / attach element (C)" side="top">
                  <OctantButton
                    aria-label="Comment tool"
                    aria-pressed={tool === "comment"}
                    onClick={() => setTool("comment")}
                    size="icon-sm"
                    type="button"
                    variant={tool === "comment" ? "secondary" : "ghost"}
                  >
                    <MessageSquare aria-hidden="true" size={16} />
                  </OctantButton>
                </OctantTooltip>
              )}
            </div>
          )}
        </div>

        {inspectorOpen && stage === "design" && !readOnly ? (
          <StudioSidePanel onTabChange={setSideTab} tab={sideTab}>
            {sideTab === "assets" ? (
              <StudioAssetsPanel
                block={block}
                onDetachInstance={handleDetachInstance}
                onInsert={(html) => handleInsertAsset(html)}
                onMakeComponent={handleMakeComponent}
                onPlaceComponent={handlePlaceComponent}
                {...(selection.layerId === undefined ? {} : { selectedLayerId: selection.layerId })}
                {...(selectedInstance === undefined ? {} : { selectedInstance })}
                {...(host?.systemComponents?.add === undefined
                  ? {}
                  : {
                      systemComponents: host.systemComponents,
                      onAddSystemComponent: (componentId: string) =>
                        host.systemComponents?.add?.({
                          blockId: String(block.blockId),
                          frameId: activeFrameId,
                          componentId,
                          ...(selection.layerId === undefined
                            ? {}
                            : { afterLayerId: selection.layerId }),
                        }) ??
                        Promise.resolve<DesignStudioAgentOutcome>({
                          status: "refused",
                          message: "This artifact has no thread to ask.",
                        }),
                    })}
                {...(host?.generateImage === undefined
                  ? {}
                  : {
                      onGenerateImage: (layerId: string, prompt: string) =>
                        host.generateImage?.({
                          blockId: String(block.blockId),
                          frameId: activeFrameId,
                          layerId,
                          prompt,
                        }) ??
                        Promise.resolve<DesignStudioAgentOutcome>({
                          status: "refused",
                          message: "This artifact has no thread to ask.",
                        }),
                    })}
              />
            ) : sideTab === "prototype" ? (
              <StudioPrototypePanel
                activeFrameId={activeFrameId}
                block={block}
                layers={layers}
                onLink={handleLinkLayer}
                onSelectLayer={(frameId, layerId) => setSelection({ frameId, layerId })}
                {...(selection.layerId === undefined ? {} : { selectedLayerId: selection.layerId })}
              />
            ) : activeFrame === undefined ? null : (
              <DesignInspectorPanel
                activeFrame={activeFrame}
                allowProjectFonts={allowProjectFonts}
                block={block}
                onAddDesignFont={handleAddDesignFont}
                onDeleteLayer={handleDeleteLayer}
                onDuplicateLayer={handleDuplicateLayer}
                onRemoveDesignFont={handleRemoveDesignFont}
                onSetLayerStyle={handleSetLayerStyle}
                onSetLayerText={(layerId, text) => handleSetLayerText(activeFrameId, layerId, text)}
                onUpdateFrameMeta={handleUpdateFrameMeta}
                registerDraftCommitter={registerDraftCommitter}
                {...(effectiveResolvedFonts === undefined
                  ? {}
                  : { resolvedFonts: effectiveResolvedFonts })}
                {...(fontRuntime === undefined ? {} : { fontRuntime })}
                {...(onAttachDesignElement === undefined
                  ? {}
                  : {
                      onAttachLayer: handleAttachDesignElement,
                    })}
                {...(onQuickExport === undefined ? {} : { onQuickExport })}
                {...(selectedLayer === undefined ? {} : { selectedLayer })}
              />
            )}
          </StudioSidePanel>
        ) : null}
      </div>

      <OctantDialogPresence>
        {agentDialog === "explore" && host?.explore !== undefined ? (
          <StudioExploreDialog
            onClose={() => setAgentDialog(undefined)}
            onStart={async (briefs) => {
              const outcome = await (host.explore?.start({
                blockId: String(block.blockId),
                briefs,
              }) ??
                Promise.resolve<DesignStudioAgentOutcome>({
                  status: "refused",
                  message: "Directions are unavailable here.",
                }));
              if (outcome.status === "sent") {
                setAgentDialog(undefined);
                setNotice(
                  `Asked for ${String(briefs.length)} directions. Each arrives as its own page.`,
                );
              }
              return outcome;
            }}
            providerGroups={host.explore.providerGroups}
            restoreFocus={agentMenuRef}
          />
        ) : null}
        {agentDialog === "start-from" && host?.startFrom !== undefined ? (
          <StudioStartFromDialog
            onClose={() => setAgentDialog(undefined)}
            onStart={async (source, note) => {
              const outcome = await (host.startFrom?.({
                blockId: String(block.blockId),
                source,
                note,
              }) ??
                Promise.resolve<DesignStudioAgentOutcome>({
                  status: "refused",
                  message: "Starting from a picture is unavailable here.",
                }));
              if (outcome.status === "sent") {
                setAgentDialog(undefined);
                setNotice("Asked the thread to recreate the picture as a new frame.");
              }
              return outcome;
            }}
            restoreFocus={agentMenuRef}
          />
        ) : null}
        {agentDialog === "phone" && host?.phoneLink !== undefined ? (
          <StudioPhoneDialog
            link={host.phoneLink}
            onClose={() => setAgentDialog(undefined)}
            restoreFocus={handoffMenuRef}
          />
        ) : null}
      </OctantDialogPresence>
    </div>
  );
}
