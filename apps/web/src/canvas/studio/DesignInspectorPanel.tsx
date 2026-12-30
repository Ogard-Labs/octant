import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  CANVAS_DESIGN_FRAME_MAX_HEIGHT,
  CANVAS_DESIGN_FRAME_MAX_WIDTH,
  CANVAS_DESIGN_FRAME_MIN_HEIGHT,
  CANVAS_DESIGN_FRAME_MIN_WIDTH,
  CANVAS_MAX_DESIGN_FONTS,
  type CanvasDesignAssetUnavailableReason,
  type CanvasDesignBlock,
  type CanvasDesignFont,
  type CanvasDesignFontCatalogEntry,
  type CanvasDesignFontFaceResolution,
  type CanvasDesignFrame,
} from "@octant/contracts/canvas";
import {
  BUNDLED_DESIGN_FONTS,
  CURATED_GOOGLE_FONTS,
  normalizeGoogleFontFamily,
  type DesignLayerSummary,
} from "@octant/domain";
import { getDefaultToken } from "@octant/theme";
import { Copy, Download, Paperclip, Trash2, X } from "../../ui/icons";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantInput } from "../../ui/base/OctantInput";
import { OctantSelectField, type OctantSelectOption } from "../../ui/base/OctantSelect";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import { OctantTooltip } from "../../ui/base/OctantTooltip";
import { designFrameDimensions, type DesignFontRuntime } from "../blocks/designDocument";
import { studioLayerRole } from "./studioLayerRole";
import { STUDIO_FRAME_PRESETS, type StudioFramePreset } from "./studioTypes";

/** The longer side a frame size is drawn at in its button. */
const PRESET_OUTLINE_PX = 24;

export interface DesignInspectorPanelProps {
  readonly block: CanvasDesignBlock;
  readonly activeFrame: CanvasDesignFrame;
  readonly selectedLayer?: DesignLayerSummary;
  readonly resolvedFonts?: ReadonlyArray<CanvasDesignFontFaceResolution>;
  readonly fontRuntime?: DesignFontRuntime;
  readonly allowProjectFonts?: boolean;
  readonly onSetLayerStyle: (
    layerId: string,
    styles: Readonly<Record<string, string | null>>,
    coalesceKey?: string,
  ) => void;
  readonly onSetLayerText: (layerId: string, text: string) => void;
  readonly onDuplicateLayer: (layerId: string) => void;
  readonly onDeleteLayer: (layerId: string) => void;
  readonly onAttachLayer?: (frameId: string, layerId: string, label: string) => void;
  readonly onAddDesignFont: (
    font: CanvasDesignFont,
    applyToLayerId?: string,
    resolvedFaces?: ReadonlyArray<CanvasDesignFontFaceResolution>,
    targetFrameId?: string,
  ) => { readonly ok: true } | { readonly ok: false; readonly message: string };
  readonly onRemoveDesignFont?: (family: string) => void;
  readonly onUpdateFrameMeta: (
    frameId: string,
    patch: {
      readonly title?: string;
      readonly customSize?: { readonly width: number; readonly height: number };
    },
  ) => void;
  readonly onQuickExport?: (format: "save-html" | "print-pdf") => void;
  readonly registerDraftCommitter?: (commit: () => void) => () => void;
}

const DISPLAY_OPTIONS: ReadonlyArray<OctantSelectOption> = [
  { id: "", label: "Not set" },
  { id: "block", label: "Block" },
  { id: "flex", label: "Flex" },
  { id: "grid", label: "Grid" },
  { id: "inline-flex", label: "Inline flex" },
  { id: "none", label: "Hidden (none)" },
];

const FLEX_DIRECTION_OPTIONS: ReadonlyArray<OctantSelectOption> = [
  { id: "", label: "Not set" },
  { id: "row", label: "Row" },
  { id: "column", label: "Column" },
  { id: "row-reverse", label: "Row reverse" },
  { id: "column-reverse", label: "Column reverse" },
];

const JUSTIFY_OPTIONS: ReadonlyArray<OctantSelectOption> = [
  { id: "", label: "Not set" },
  { id: "flex-start", label: "Start" },
  { id: "center", label: "Center" },
  { id: "flex-end", label: "End" },
  { id: "space-between", label: "Space between" },
];

const ALIGN_OPTIONS: ReadonlyArray<OctantSelectOption> = [
  { id: "", label: "Not set" },
  { id: "stretch", label: "Stretch" },
  { id: "flex-start", label: "Start" },
  { id: "center", label: "Center" },
  { id: "flex-end", label: "End" },
  { id: "baseline", label: "Baseline" },
];

const TEXT_ALIGN_OPTIONS: ReadonlyArray<OctantSelectOption> = [
  { id: "", label: "Inherit" },
  { id: "left", label: "Left" },
  { id: "center", label: "Center" },
  { id: "right", label: "Right" },
];

// Built dynamically so the utility CSS scanner does not emit a dead wrap rule
// into the initial renderer stylesheet.
const CSS_PROP_TEXT_WRAP = ["text", "wrap"].join("-");

const TEXT_WRAP_OPTIONS: ReadonlyArray<OctantSelectOption> = [
  { id: "", label: "Inherit" },
  { id: "balance", label: "Balance" },
  { id: "pretty", label: "Pretty" },
  { id: "nowrap", label: "No wrap" },
];

const SHADOW_PRESETS: ReadonlyArray<OctantSelectOption> = [
  { id: "", label: "None" },
  { id: "0 1px 2px color-mix(in srgb, currentColor 8%, transparent)", label: "Subtle" },
  { id: "0 4px 16px color-mix(in srgb, currentColor 10%, transparent)", label: "Card" },
  { id: "0 12px 32px color-mix(in srgb, currentColor 16%, transparent)", label: "Elevated" },
];

const COLOR_NAMES: Readonly<Record<string, string>> = { fg: "Text", bg: "Page" };

/** A value with each color of the app under its name: `var(--oct-surface)` reads "Surface". */
function namedColors(value: string): string {
  return value.replace(
    /var\(\s*--(?:octant|oct|canvas)-([a-z0-9-]+)\s*(?:,[^()]*(?:\([^()]*\))?[^()]*)?\)/g,
    (_match, token: string) => {
      const words = COLOR_NAMES[token] ?? token.replaceAll("-", " ");
      return `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`;
    },
  );
}

/** A color or border field: it reads as words until it is edited, and then as the CSS it holds. */
function ColorField(props: {
  readonly label: string;
  readonly testId?: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const named = namedColors(props.value);
  return (
    <OctantInput
      aria-label={props.label}
      data-testid={props.testId}
      onBlur={() => setEditing(false)}
      onChange={(event) => props.onChange(event.target.value)}
      onFocus={() => setEditing(true)}
      placeholder={props.placeholder}
      title={named === props.value ? undefined : props.value}
      type="text"
      value={editing ? props.value : named}
    />
  );
}

const NEUTRAL_SWATCHES: ReadonlyArray<{ readonly label: string; readonly color: string }> = [
  { label: "Workspace", color: getDefaultToken("workspace", "light") },
  { label: "Surface", color: getDefaultToken("control-hover", "light") },
  { label: "Sidebar", color: getDefaultToken("sidebar", "light") },
  { label: "Ink", color: getDefaultToken("text-primary", "light") },
  { label: "Muted", color: getDefaultToken("text-secondary", "light") },
  { label: "Accent", color: getDefaultToken("accent", "light") },
];

type UnavailableFontReason = CanvasDesignAssetUnavailableReason | "on-its-way";

function describeUnavailableFontReason(reason: UnavailableFontReason): string {
  switch (reason) {
    case "on-its-way":
      return "not here yet from your other computer";
    case "missing":
      return "file not found in this Project";
    case "refused":
      return "not allowed in this workspace";
    case "too-large":
      return "exceeds the 512 KiB per-font limit";
    case "design-budget":
      return "exceeds the 2 MiB design font budget";
    case "not-an-image":
      return "not a valid WOFF2 font file";
    case "changed":
      return "changed since this version";
  }
}

export function DesignInspectorPanel({
  block,
  activeFrame,
  selectedLayer,
  resolvedFonts,
  fontRuntime,
  allowProjectFonts = false,
  onSetLayerStyle,
  onSetLayerText,
  onDuplicateLayer,
  onDeleteLayer,
  onAttachLayer,
  onAddDesignFont,
  onRemoveDesignFont,
  onUpdateFrameMeta,
  onQuickExport,
  registerDraftCommitter,
}: DesignInspectorPanelProps) {
  const [catalog, setCatalog] = useState<ReadonlyArray<CanvasDesignFontCatalogEntry>>([]);
  const [googleFamilyInput, setGoogleFamilyInput] = useState("");
  const [fontBusy, setFontBusy] = useState(false);
  const [fontStatus, setFontStatus] = useState<string | undefined>(undefined);
  const [pendingProjectFont, setPendingProjectFont] = useState<string | undefined>(undefined);
  const [projectFontFamily, setProjectFontFamily] = useState("");
  const [projectFontPath, setProjectFontPath] = useState("");
  const onAddDesignFontRef = useRef(onAddDesignFont);
  onAddDesignFontRef.current = onAddDesignFont;
  const mountedRef = useRef(true);
  const fontDownloadRequestRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      fontDownloadRequestRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (fontRuntime === undefined) return;
    let alive = true;
    void fontRuntime
      .listCatalog()
      .then((outcome) => {
        if (!alive || outcome.kind !== "ready") return;
        setCatalog(outcome.fonts);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [fontRuntime]);

  const fontOptions = useMemo<ReadonlyArray<OctantSelectOption>>(() => {
    const options: Array<OctantSelectOption> = [{ id: "", label: "Inherit" }];
    for (const font of BUNDLED_DESIGN_FONTS) {
      const stack =
        font.category === "serif"
          ? `"${font.family}", Georgia, serif`
          : font.category === "mono"
            ? `"${font.family}", ui-monospace, monospace`
            : `"${font.family}", system-ui, sans-serif`;
      options.push({ id: stack, label: font.family, group: "Bundled offline" });
    }
    const declaredSeen = new Set<string>();
    for (const declared of block.fonts ?? []) {
      if (declaredSeen.has(declared.family)) continue;
      declaredSeen.add(declared.family);
      options.push({
        id: `"${declared.family}", sans-serif`,
        label: declared.family,
        group: "Declared in design",
      });
    }
    options.push(
      { id: "system-ui, -apple-system, sans-serif", label: "System UI", group: "System" },
      { id: "Georgia, serif", label: "Georgia", group: "System" },
      { id: "ui-monospace, monospace", label: "Monospace", group: "System" },
    );
    return options;
  }, [block.fonts]);

  const googleSuggestions = useMemo(() => {
    const cached = new Set(
      catalog.filter((entry) => entry.cached).map((entry) => entry.family.toLowerCase()),
    );
    return CURATED_GOOGLE_FONTS.map((font) => ({
      ...font,
      cached: cached.has(font.family.toLowerCase()),
    }));
  }, [catalog]);

  const brandSwatches = useMemo(() => {
    const brand = block.brand ?? {};
    const entries = Object.entries(brand)
      .filter(([, value]) => /^#|^rgb|^hsl|^oklch/i.test(value.trim()))
      .slice(0, 6)
      .map(([name, color]) => ({ label: name, color }));
    return entries.length > 0 ? entries : NEUTRAL_SWATCHES;
  }, [block.brand]);

  const unavailableFontsByFamily = useMemo(() => {
    const resolvedFamilies = new Set<string>();
    const unavailable = new Map<string, UnavailableFontReason>();
    for (const face of resolvedFonts ?? []) {
      const lower = face.family.toLowerCase();
      if (face.status === "resolved") {
        resolvedFamilies.add(lower);
        unavailable.delete(lower);
      } else if (!resolvedFamilies.has(lower) && !unavailable.has(lower)) {
        unavailable.set(lower, face.onItsWay === true ? "on-its-way" : face.reason);
      }
    }
    return { resolvedFamilies, unavailable };
  }, [resolvedFonts]);

  useEffect(() => {
    if (pendingProjectFont === undefined || resolvedFonts === undefined) return;
    const lower = pendingProjectFont.toLowerCase();
    if (unavailableFontsByFamily.resolvedFamilies.has(lower)) {
      setFontStatus(`Loaded Project font ${pendingProjectFont}.`);
      setPendingProjectFont(undefined);
      return;
    }
    const reason = unavailableFontsByFamily.unavailable.get(lower);
    if (reason !== undefined) {
      setFontStatus(
        `Project font ${pendingProjectFont} is unavailable: ${describeUnavailableFontReason(reason)}.`,
      );
      setPendingProjectFont(undefined);
    }
  }, [pendingProjectFont, resolvedFonts, unavailableFontsByFamily]);

  const dims = designFrameDimensions(block, activeFrame);
  const activeFrameId = String(activeFrame.frameId);
  const [frameTitleDraft, setFrameTitleDraft] = useState<string | undefined>(undefined);
  const [frameWidthDraft, setFrameWidthDraft] = useState<string | undefined>(undefined);
  const [frameHeightDraft, setFrameHeightDraft] = useState<string | undefined>(undefined);
  const frameTitleDraftRef = useRef<string | undefined>(frameTitleDraft);
  const frameWidthDraftRef = useRef<string | undefined>(frameWidthDraft);
  const frameHeightDraftRef = useRef<string | undefined>(frameHeightDraft);
  frameTitleDraftRef.current = frameTitleDraft;
  frameWidthDraftRef.current = frameWidthDraft;
  frameHeightDraftRef.current = frameHeightDraft;

  const prevFrameTitleKeyRef = useRef(`${activeFrameId}\u0000${activeFrame.title}`);
  useEffect(() => {
    const nextKey = `${activeFrameId}\u0000${activeFrame.title}`;
    if (prevFrameTitleKeyRef.current === nextKey) return;
    prevFrameTitleKeyRef.current = nextKey;
    frameTitleDraftRef.current = undefined;
    setFrameTitleDraft(undefined);
  }, [activeFrameId, activeFrame.title]);

  const prevFrameWidthKeyRef = useRef(`${activeFrameId}\u0000${String(dims.width)}`);
  useEffect(() => {
    const nextKey = `${activeFrameId}\u0000${String(dims.width)}`;
    if (prevFrameWidthKeyRef.current === nextKey) return;
    prevFrameWidthKeyRef.current = nextKey;
    frameWidthDraftRef.current = undefined;
    setFrameWidthDraft(undefined);
  }, [activeFrameId, dims.width]);

  const prevFrameHeightKeyRef = useRef(`${activeFrameId}\u0000${String(dims.height)}`);
  useEffect(() => {
    const nextKey = `${activeFrameId}\u0000${String(dims.height)}`;
    if (prevFrameHeightKeyRef.current === nextKey) return;
    prevFrameHeightKeyRef.current = nextKey;
    frameHeightDraftRef.current = undefined;
    setFrameHeightDraft(undefined);
  }, [activeFrameId, dims.height]);

  const commitFrameTitleDraft = (raw: string | undefined) => {
    if (raw === undefined) return;
    const trimmed = raw.trim();
    frameTitleDraftRef.current = undefined;
    setFrameTitleDraft(undefined);
    if (trimmed !== "" && trimmed !== activeFrame.title) {
      onUpdateFrameMeta(activeFrameId, { title: trimmed });
    }
  };

  const parseBoundedFrameInt = (raw: string, min: number, max: number): number | undefined => {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return undefined;
    const value = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(value) || value < min || value > max) return undefined;
    return value;
  };

  const commitFrameWidthDraft = (raw: string | undefined) => {
    if (raw === undefined) return;
    const width = parseBoundedFrameInt(
      raw,
      CANVAS_DESIGN_FRAME_MIN_WIDTH,
      CANVAS_DESIGN_FRAME_MAX_WIDTH,
    );
    frameWidthDraftRef.current = undefined;
    setFrameWidthDraft(undefined);
    if (width !== undefined && width !== dims.width) {
      onUpdateFrameMeta(activeFrameId, {
        customSize: { width, height: dims.height },
      });
    }
  };

  const commitFrameHeightDraft = (raw: string | undefined) => {
    if (raw === undefined) return;
    const height = parseBoundedFrameInt(
      raw,
      CANVAS_DESIGN_FRAME_MIN_HEIGHT,
      CANVAS_DESIGN_FRAME_MAX_HEIGHT,
    );
    frameHeightDraftRef.current = undefined;
    setFrameHeightDraft(undefined);
    if (height !== undefined && height !== dims.height) {
      onUpdateFrameMeta(activeFrameId, {
        customSize: { width: dims.width, height },
      });
    }
  };

  const commitPendingFrameDrafts = () => {
    const rawTitle = frameTitleDraftRef.current;
    const rawWidth = frameWidthDraftRef.current;
    const rawHeight = frameHeightDraftRef.current;
    if (rawTitle === undefined && rawWidth === undefined && rawHeight === undefined) return;

    frameTitleDraftRef.current = undefined;
    frameWidthDraftRef.current = undefined;
    frameHeightDraftRef.current = undefined;
    setFrameTitleDraft(undefined);
    setFrameWidthDraft(undefined);
    setFrameHeightDraft(undefined);

    const trimmedTitle = rawTitle?.trim();
    const nextTitle =
      trimmedTitle !== undefined && trimmedTitle !== "" && trimmedTitle !== activeFrame.title
        ? trimmedTitle
        : undefined;
    const parsedWidth =
      rawWidth === undefined
        ? undefined
        : parseBoundedFrameInt(
            rawWidth,
            CANVAS_DESIGN_FRAME_MIN_WIDTH,
            CANVAS_DESIGN_FRAME_MAX_WIDTH,
          );
    const parsedHeight =
      rawHeight === undefined
        ? undefined
        : parseBoundedFrameInt(
            rawHeight,
            CANVAS_DESIGN_FRAME_MIN_HEIGHT,
            CANVAS_DESIGN_FRAME_MAX_HEIGHT,
          );
    const nextWidth = parsedWidth ?? dims.width;
    const nextHeight = parsedHeight ?? dims.height;
    const sizeChanged = nextWidth !== dims.width || nextHeight !== dims.height;
    if (nextTitle !== undefined || sizeChanged) {
      onUpdateFrameMeta(activeFrameId, {
        ...(nextTitle === undefined ? {} : { title: nextTitle }),
        ...(sizeChanged ? { customSize: { width: nextWidth, height: nextHeight } } : {}),
      });
    }
  };

  const commitPendingFrameDraftsRef = useRef(commitPendingFrameDrafts);
  commitPendingFrameDraftsRef.current = commitPendingFrameDrafts;

  useLayoutEffect(() => {
    if (registerDraftCommitter === undefined) return;
    return registerDraftCommitter(() => {
      commitPendingFrameDraftsRef.current();
    });
  }, [registerDraftCommitter]);

  const applyStyle = (key: string, value: string, coalesceSuffix?: string) => {
    if (selectedLayer === undefined) return;
    const trimmed = value.trim();
    onSetLayerStyle(
      selectedLayer.id,
      { [key]: trimmed === "" ? null : trimmed },
      coalesceSuffix === undefined ? undefined : `style:${selectedLayer.id}:${coalesceSuffix}`,
    );
  };

  const handleDownloadGoogleFont = async (rawFamily: string) => {
    if (fontRuntime === undefined) return;
    const family = normalizeGoogleFontFamily(rawFamily);
    if (family === undefined) {
      setFontStatus(
        "Enter a valid Google Font family name (for example, Inter or Playfair Display).",
      );
      return;
    }
    const existingFonts = block.fonts ?? [];
    const replacesExisting = existingFonts.some(
      (entry) => entry.family.toLowerCase() === family.toLowerCase(),
    );
    if (!replacesExisting && existingFonts.length >= CANVAS_MAX_DESIGN_FONTS) {
      setFontStatus(
        `A design can declare at most ${String(CANVAS_MAX_DESIGN_FONTS)} font families. Remove or replace an existing font first.`,
      );
      return;
    }
    const targetFrameId = String(activeFrame.frameId);
    const targetLayerId = selectedLayer?.id;
    const requestId = (fontDownloadRequestRef.current += 1);
    setPendingProjectFont(undefined);
    setFontBusy(true);
    setFontStatus(`Downloading ${family}…`);
    try {
      const outcome = await fontRuntime.downloadGoogleFont({
        family,
        weights: [400, 500, 600, 700],
      });
      if (!mountedRef.current || fontDownloadRequestRef.current !== requestId) return;
      if (outcome.kind !== "ready") {
        setFontStatus(outcome.reason);
        return;
      }
      const fontDecl: CanvasDesignFont = {
        family: outcome.family,
        source: {
          kind: "google-font",
          weights: [400, 500, 600, 700],
        },
      };
      const added = onAddDesignFontRef.current(
        fontDecl,
        targetLayerId,
        outcome.faces,
        targetFrameId,
      );
      if (!added.ok) {
        setFontStatus(added.message);
        return;
      }
      setFontStatus(
        outcome.cached ? `${outcome.family} added.` : `${outcome.family} downloaded and added.`,
      );
      setGoogleFamilyInput("");
      const refreshed = await fontRuntime.listCatalog();
      if (!mountedRef.current || fontDownloadRequestRef.current !== requestId) return;
      if (refreshed.kind === "ready") setCatalog(refreshed.fonts);
    } catch {
      if (!mountedRef.current || fontDownloadRequestRef.current !== requestId) return;
      setFontStatus(`Could not download ${family}.`);
    } finally {
      if (mountedRef.current && fontDownloadRequestRef.current === requestId) {
        setFontBusy(false);
      }
    }
  };

  const handleAddProjectFont = () => {
    const family = normalizeGoogleFontFamily(projectFontFamily);
    const relativePath = projectFontPath.trim();
    if (family === undefined || !relativePath.toLowerCase().endsWith(".woff2")) {
      setFontStatus("Provide a font family name and a Project-relative .woff2 path.");
      return;
    }
    const added = onAddDesignFontRef.current(
      {
        family,
        source: { kind: "project-file", path: relativePath, weight: "100 900", style: "normal" },
      },
      selectedLayer?.id,
      undefined,
      String(activeFrame.frameId),
    );
    if (!added.ok) {
      setFontStatus(added.message);
      return;
    }
    setProjectFontFamily("");
    setProjectFontPath("");
    const lower = family.toLowerCase();
    const unavailableReason = unavailableFontsByFamily.unavailable.get(lower);
    if (unavailableReason !== undefined) {
      setPendingProjectFont(undefined);
      setFontStatus(
        `Project font ${family} is unavailable: ${describeUnavailableFontReason(unavailableReason)}.`,
      );
      return;
    }
    if (unavailableFontsByFamily.resolvedFamilies.has(lower)) {
      setPendingProjectFont(undefined);
      setFontStatus(`Loaded Project font ${family}.`);
      return;
    }
    setPendingProjectFont(family);
    setFontStatus(`Declared Project font ${family}. Verifying file…`);
  };

  return (
    <div className="design-studio__side-content" data-testid="design-studio-inspector">
      {selectedLayer !== undefined ? (
        <>
          <section className="design-studio__section">
            <header className="design-studio__section-header">
              <span className="design-studio__layer-title">
                <span className="oct-section-label">{studioLayerRole(selectedLayer).name}</span>
                <span className="design-studio__tag" title="Its HTML tag and id">
                  {`${selectedLayer.tag} #${selectedLayer.id}`}
                </span>
              </span>
              <span className="design-studio__row-actions">
                {onAttachLayer === undefined ? null : (
                  <OctantTooltip label="Attach layer to thread">
                    <OctantButton
                      aria-label="Attach layer to thread"
                      onClick={() =>
                        onAttachLayer(
                          String(activeFrame.frameId),
                          selectedLayer.id,
                          `${activeFrame.title} #${selectedLayer.id}`,
                        )
                      }
                      size="icon-sm"
                      type="button"
                      variant="ghost"
                    >
                      <Paperclip aria-hidden="true" size={16} />
                    </OctantButton>
                  </OctantTooltip>
                )}
                <OctantTooltip label="Duplicate layer">
                  <OctantButton
                    aria-label="Duplicate selected layer"
                    onClick={() => onDuplicateLayer(selectedLayer.id)}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  >
                    <Copy aria-hidden="true" size={16} />
                  </OctantButton>
                </OctantTooltip>
                <OctantTooltip label="Delete layer">
                  <OctantButton
                    aria-label="Delete selected layer"
                    onClick={() => onDeleteLayer(selectedLayer.id)}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  >
                    <Trash2 aria-hidden="true" size={16} />
                  </OctantButton>
                </OctantTooltip>
              </span>
            </header>

            {selectedLayer.childIds.length === 0 ? (
              <label className="design-studio__field">
                <span>Text</span>
                <OctantTextarea
                  aria-label="Layer text"
                  data-testid="design-inspector-text"
                  onChange={(event) => onSetLayerText(selectedLayer.id, event.target.value)}
                  rows={2}
                  value={selectedLayer.textContent ?? selectedLayer.textPreview ?? ""}
                />
              </label>
            ) : null}
          </section>

          <section className="design-studio__section">
            <header className="design-studio__section-header">
              <span className="oct-section-label">Layout</span>
            </header>
            <div className="design-studio__grid-2">
              <label className="design-studio__field">
                <span>Display</span>
                <OctantSelectField
                  aria-label="Display"
                  onValueChange={(value) => applyStyle("display", value)}
                  options={DISPLAY_OPTIONS}
                  value={selectedLayer.styles.display ?? ""}
                />
              </label>
              <label className="design-studio__field">
                <span>Direction</span>
                <OctantSelectField
                  aria-label="Flex direction"
                  onValueChange={(value) => applyStyle("flex-direction", value)}
                  options={FLEX_DIRECTION_OPTIONS}
                  value={selectedLayer.styles["flex-direction"] ?? ""}
                />
              </label>
              <label className="design-studio__field">
                <span>Justify</span>
                <OctantSelectField
                  aria-label="Justify content"
                  onValueChange={(value) => applyStyle("justify-content", value)}
                  options={JUSTIFY_OPTIONS}
                  value={selectedLayer.styles["justify-content"] ?? ""}
                />
              </label>
              <label className="design-studio__field">
                <span>Align</span>
                <OctantSelectField
                  aria-label="Align items"
                  onValueChange={(value) => applyStyle("align-items", value)}
                  options={ALIGN_OPTIONS}
                  value={selectedLayer.styles["align-items"] ?? ""}
                />
              </label>
              <label className="design-studio__field">
                <span>Width</span>
                <OctantInput
                  aria-label="Width"
                  onChange={(event) => applyStyle("width", event.target.value, "width")}
                  placeholder="auto"
                  type="text"
                  value={selectedLayer.styles.width ?? ""}
                />
              </label>
              <label className="design-studio__field">
                <span>Height</span>
                <OctantInput
                  aria-label="Height"
                  onChange={(event) => applyStyle("height", event.target.value, "height")}
                  placeholder="auto"
                  type="text"
                  value={selectedLayer.styles.height ?? ""}
                />
              </label>
              <label className="design-studio__field">
                <span>Gap</span>
                <OctantInput
                  aria-label="Gap"
                  onChange={(event) => applyStyle("gap", event.target.value, "gap")}
                  placeholder="12px"
                  type="text"
                  value={selectedLayer.styles.gap ?? ""}
                />
              </label>
              <label className="design-studio__field">
                <span>Padding</span>
                <OctantInput
                  aria-label="Padding"
                  onChange={(event) => applyStyle("padding", event.target.value, "padding")}
                  placeholder="16px"
                  type="text"
                  value={selectedLayer.styles.padding ?? ""}
                />
              </label>
            </div>
          </section>

          <section className="design-studio__section">
            <header className="design-studio__section-header">
              <span className="oct-section-label">Typography</span>
            </header>
            <label className="design-studio__field">
              <span>Font family</span>
              <OctantSelectField
                aria-label="Font family"
                data-testid="design-inspector-font-family"
                onValueChange={(value) => applyStyle("font-family", value)}
                options={fontOptions}
                value={
                  fontOptions.some((o) => o.id === (selectedLayer.styles["font-family"] ?? ""))
                    ? (selectedLayer.styles["font-family"] ?? "")
                    : ""
                }
              />
            </label>
            <div className="design-studio__grid-2">
              <label className="design-studio__field">
                <span>Size</span>
                <OctantInput
                  aria-label="Font size"
                  data-testid="design-inspector-font-size"
                  onChange={(event) => applyStyle("font-size", event.target.value, "font-size")}
                  placeholder="16px"
                  type="text"
                  value={selectedLayer.styles["font-size"] ?? ""}
                />
              </label>
              <label className="design-studio__field">
                <span>Weight</span>
                <OctantInput
                  aria-label="Font weight"
                  onChange={(event) => applyStyle("font-weight", event.target.value, "font-weight")}
                  placeholder="500"
                  type="text"
                  value={selectedLayer.styles["font-weight"] ?? ""}
                />
              </label>
              <label className="design-studio__field">
                <span>Line height</span>
                <OctantInput
                  aria-label="Line height"
                  onChange={(event) => applyStyle("line-height", event.target.value, "line-height")}
                  placeholder="1.4"
                  type="text"
                  value={selectedLayer.styles["line-height"] ?? ""}
                />
              </label>
              <label className="design-studio__field">
                <span>Tracking</span>
                <OctantInput
                  aria-label="Letter spacing"
                  onChange={(event) =>
                    applyStyle("letter-spacing", event.target.value, "letter-spacing")
                  }
                  placeholder="-0.02em"
                  type="text"
                  value={selectedLayer.styles["letter-spacing"] ?? ""}
                />
              </label>
              <label className="design-studio__field">
                <span>Align</span>
                <OctantSelectField
                  aria-label="Text align"
                  onValueChange={(value) => applyStyle("text-align", value)}
                  options={TEXT_ALIGN_OPTIONS}
                  value={selectedLayer.styles["text-align"] ?? ""}
                />
              </label>
              <label className="design-studio__field">
                <span>Wrap</span>
                <OctantSelectField
                  aria-label="Text wrap"
                  onValueChange={(value) => applyStyle(CSS_PROP_TEXT_WRAP, value)}
                  options={TEXT_WRAP_OPTIONS}
                  value={selectedLayer.styles[CSS_PROP_TEXT_WRAP] ?? ""}
                />
              </label>
            </div>
            <label className="design-studio__field">
              <span>Text color</span>
              <ColorField
                label="Text color"
                onChange={(value) => applyStyle("color", value, "color")}
                placeholder="Inherit"
                value={selectedLayer.styles.color ?? ""}
              />
            </label>
          </section>

          <section className="design-studio__section">
            <header className="design-studio__section-header">
              <span className="oct-section-label">Fill &amp; Appearance</span>
            </header>
            <div className="design-studio__swatches" role="group" aria-label="Color swatches">
              {brandSwatches.map((swatch) => (
                <OctantButton
                  aria-label={`Set fill ${swatch.label}`}
                  className="design-studio__swatch"
                  key={`${swatch.label}:${swatch.color}`}
                  onClick={() => applyStyle("background-color", swatch.color)}
                  size="icon-sm"
                  style={{ backgroundColor: swatch.color }}
                  type="button"
                  variant="bare"
                />
              ))}
            </div>
            <div className="design-studio__grid-2">
              <label className="design-studio__field">
                <span>Fill</span>
                <ColorField
                  label="Background color"
                  onChange={(value) => applyStyle("background-color", value, "background-color")}
                  placeholder="None"
                  testId="design-inspector-fill"
                  value={
                    selectedLayer.styles["background-color"] ??
                    selectedLayer.styles.background ??
                    ""
                  }
                />
              </label>
              <label className="design-studio__field">
                <span>Opacity</span>
                <OctantInput
                  aria-label="Opacity"
                  onChange={(event) => applyStyle("opacity", event.target.value, "opacity")}
                  placeholder="1"
                  type="text"
                  value={selectedLayer.styles.opacity ?? ""}
                />
              </label>
              <label className="design-studio__field">
                <span>Radius</span>
                <OctantInput
                  aria-label="Border radius"
                  onChange={(event) =>
                    applyStyle("border-radius", event.target.value, "border-radius")
                  }
                  placeholder="12px"
                  type="text"
                  value={selectedLayer.styles["border-radius"] ?? ""}
                />
              </label>
              <label className="design-studio__field">
                <span>Border</span>
                <ColorField
                  label="Border"
                  onChange={(value) => applyStyle("border", value, "border")}
                  placeholder="None"
                  value={selectedLayer.styles.border ?? ""}
                />
              </label>
            </div>
            <label className="design-studio__field">
              <span>Shadow</span>
              <OctantSelectField
                aria-label="Box shadow"
                onValueChange={(value) => applyStyle("box-shadow", value)}
                options={SHADOW_PRESETS}
                value={
                  SHADOW_PRESETS.some((o) => o.id === (selectedLayer.styles["box-shadow"] ?? ""))
                    ? (selectedLayer.styles["box-shadow"] ?? "")
                    : ""
                }
              />
            </label>
          </section>
        </>
      ) : (
        <section className="design-studio__section">
          <p className="design-studio__empty-note">
            Click any element on the artboard or in Layers to inspect and edit its typography,
            layout, and fill.
          </p>
        </section>
      )}

      {fontRuntime !== undefined ? (
        <section className="design-studio__section" data-testid="design-studio-google-fonts">
          <header className="design-studio__section-header">
            <span className="oct-section-label">More fonts from Google</span>
          </header>
          <div className="design-studio__font-row">
            <OctantInput
              aria-label="Google Font family"
              data-testid="design-google-font-input"
              onChange={(event) => setGoogleFamilyInput(event.target.value)}
              placeholder="e.g. Playfair Display"
              type="text"
              value={googleFamilyInput}
            />
            <OctantButton
              data-testid="design-google-font-download"
              disabled={fontBusy || googleFamilyInput.trim() === ""}
              onClick={() => void handleDownloadGoogleFont(googleFamilyInput)}
              size="sm"
              type="button"
              variant="secondary"
            >
              <Download aria-hidden="true" size={16} />
              Download
            </OctantButton>
          </div>
          <div className="design-studio__font-chips">
            {googleSuggestions.slice(0, 6).map((font) => (
              <OctantButton
                disabled={fontBusy}
                key={font.family}
                onClick={() => void handleDownloadGoogleFont(font.family)}
                size="sm"
                type="button"
                variant="ghost"
              >
                {font.cached ? `${font.family} ✓` : font.family}
              </OctantButton>
            ))}
          </div>
          {fontStatus === undefined ? null : (
            <p
              className="design-studio__status-note"
              data-testid="design-font-status"
              role="status"
            >
              {fontStatus}
            </p>
          )}
        </section>
      ) : null}

      {allowProjectFonts ? (
        <section className="design-studio__section">
          <header className="design-studio__section-header">
            <span className="oct-section-label">Project .woff2 font</span>
          </header>
          <div className="design-studio__grid-2">
            <OctantInput
              aria-label="Project font family"
              onChange={(event) => setProjectFontFamily(event.target.value)}
              placeholder="Family name"
              type="text"
              value={projectFontFamily}
            />
            <OctantInput
              aria-label="Project font path"
              onChange={(event) => setProjectFontPath(event.target.value)}
              placeholder="fonts/display.woff2"
              type="text"
              value={projectFontPath}
            />
          </div>
          <OctantButton
            disabled={projectFontFamily.trim() === "" || projectFontPath.trim() === ""}
            onClick={handleAddProjectFont}
            size="sm"
            type="button"
            variant="secondary"
          >
            Add Project font
          </OctantButton>
          {fontRuntime === undefined && fontStatus !== undefined ? (
            <p
              className="design-studio__status-note"
              data-testid="design-font-status"
              role="status"
            >
              {fontStatus}
            </p>
          ) : null}
        </section>
      ) : null}

      {(block.fonts ?? []).length === 0 ? null : (
        <section className="design-studio__section">
          <header className="design-studio__section-header">
            <span className="oct-section-label">
              {`Declared fonts (${String((block.fonts ?? []).length)}/${String(CANVAS_MAX_DESIGN_FONTS)})`}
            </span>
          </header>
          <div className="design-studio__declared-fonts" aria-label="Attached design fonts">
            {(block.fonts ?? []).map((font) => {
              const unavailableReason = unavailableFontsByFamily.unavailable.get(
                font.family.toLowerCase(),
              );
              return (
                <span
                  className="design-studio__font-badge"
                  key={font.family}
                  {...(unavailableReason === undefined
                    ? {}
                    : { title: describeUnavailableFontReason(unavailableReason) })}
                >
                  <span>
                    {unavailableReason === undefined
                      ? font.family
                      : `${font.family} (${unavailableReason === "on-its-way" ? "not here yet" : "unavailable"})`}
                  </span>
                  {onRemoveDesignFont === undefined ? null : (
                    <OctantButton
                      aria-label={`Remove font ${font.family}`}
                      onClick={() => {
                        onRemoveDesignFont(font.family);
                        if (pendingProjectFont?.toLowerCase() === font.family.toLowerCase()) {
                          setPendingProjectFont(undefined);
                        }
                        setFontStatus(undefined);
                      }}
                      size="icon-sm"
                      type="button"
                      variant="ghost"
                    >
                      <X aria-hidden="true" size={16} />
                    </OctantButton>
                  )}
                </span>
              );
            })}
          </div>
        </section>
      )}

      <section className="design-studio__section">
        <header className="design-studio__section-header">
          <span className="oct-section-label">Frame</span>
        </header>
        <label className="design-studio__field">
          <span>Title</span>
          <OctantInput
            aria-label="Frame title"
            data-testid="design-inspector-frame-title"
            onBlur={() => commitFrameTitleDraft(frameTitleDraftRef.current)}
            onChange={(event) => {
              const raw = event.target.value;
              frameTitleDraftRef.current = raw;
              setFrameTitleDraft(raw);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commitFrameTitleDraft(frameTitleDraftRef.current);
              } else if (event.key === "Escape") {
                frameTitleDraftRef.current = undefined;
                setFrameTitleDraft(undefined);
              }
            }}
            type="text"
            value={frameTitleDraft ?? activeFrame.title}
          />
        </label>
        <div className="design-studio__grid-2">
          <label className="design-studio__field">
            <span>Width (px)</span>
            <OctantInput
              aria-label="Frame width"
              data-testid="design-inspector-frame-width"
              max={CANVAS_DESIGN_FRAME_MAX_WIDTH}
              min={CANVAS_DESIGN_FRAME_MIN_WIDTH}
              onBlur={() => commitFrameWidthDraft(frameWidthDraftRef.current)}
              onChange={(event) => {
                const raw = event.target.value;
                frameWidthDraftRef.current = raw;
                setFrameWidthDraft(raw);
                const width = parseBoundedFrameInt(
                  raw,
                  CANVAS_DESIGN_FRAME_MIN_WIDTH,
                  CANVAS_DESIGN_FRAME_MAX_WIDTH,
                );
                if (width !== undefined) {
                  onUpdateFrameMeta(activeFrameId, {
                    customSize: { width, height: dims.height },
                  });
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  commitFrameWidthDraft(frameWidthDraftRef.current);
                } else if (event.key === "Escape") {
                  frameWidthDraftRef.current = undefined;
                  setFrameWidthDraft(undefined);
                }
              }}
              type="number"
              value={frameWidthDraft ?? String(dims.width)}
            />
          </label>
          <label className="design-studio__field">
            <span>Height (px)</span>
            <OctantInput
              aria-label="Frame height"
              data-testid="design-inspector-frame-height"
              max={CANVAS_DESIGN_FRAME_MAX_HEIGHT}
              min={CANVAS_DESIGN_FRAME_MIN_HEIGHT}
              onBlur={() => commitFrameHeightDraft(frameHeightDraftRef.current)}
              onChange={(event) => {
                const raw = event.target.value;
                frameHeightDraftRef.current = raw;
                setFrameHeightDraft(raw);
                const height = parseBoundedFrameInt(
                  raw,
                  CANVAS_DESIGN_FRAME_MIN_HEIGHT,
                  CANVAS_DESIGN_FRAME_MAX_HEIGHT,
                );
                if (height !== undefined) {
                  onUpdateFrameMeta(activeFrameId, {
                    customSize: { width: dims.width, height },
                  });
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  commitFrameHeightDraft(frameHeightDraftRef.current);
                } else if (event.key === "Escape") {
                  frameHeightDraftRef.current = undefined;
                  setFrameHeightDraft(undefined);
                }
              }}
              type="number"
              value={frameHeightDraft ?? String(dims.height)}
            />
          </label>
        </div>
        <div aria-label="Frame sizes" className="design-studio__preset-grid" role="group">
          {STUDIO_FRAME_PRESETS.map((preset: StudioFramePreset) => {
            const chosen = preset.width === dims.width && preset.height === dims.height;
            const drawn = PRESET_OUTLINE_PX / Math.max(preset.width, preset.height);
            return (
              <OctantButton
                aria-pressed={chosen}
                className="design-studio__preset"
                key={preset.id}
                onClick={() => {
                  setFrameWidthDraft(undefined);
                  setFrameHeightDraft(undefined);
                  onUpdateFrameMeta(activeFrameId, {
                    customSize: { width: preset.width, height: preset.height },
                  });
                }}
                title={`${String(preset.width)} × ${String(preset.height)}`}
                type="button"
                variant={chosen ? "secondary" : "ghost"}
              >
                <span aria-hidden="true" className="design-studio__preset-art">
                  <span
                    className="design-studio__preset-outline"
                    style={{ width: preset.width * drawn, height: preset.height * drawn }}
                  />
                </span>
                {preset.label}
              </OctantButton>
            );
          })}
        </div>
        {onQuickExport === undefined ? null : (
          <div className="design-studio__export-row">
            <OctantButton
              onClick={() => onQuickExport("save-html")}
              size="sm"
              type="button"
              variant="secondary"
            >
              Export HTML
            </OctantButton>
            <OctantButton
              onClick={() => onQuickExport("print-pdf")}
              size="sm"
              type="button"
              variant="secondary"
            >
              Print / PDF
            </OctantButton>
          </div>
        )}
      </section>
    </div>
  );
}
