import { CANVAS_MAX_DESIGN_FRAMES, type CanvasDesignBlock } from "@octant/contracts/canvas";
import type { DesignLayerSummary } from "@octant/domain";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Copy, Eye, EyeOff, Plus, Trash2 } from "../../ui/icons";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantTooltip } from "../../ui/base/OctantTooltip";
import { designFrameDimensions } from "../blocks/designDocument";
import { studioLayerRole, studioLayerWords } from "./studioLayerRole";
import { STUDIO_FRAME_PRESETS, type StudioFramePreset, type StudioSelection } from "./studioTypes";

export interface DesignLayersPanelProps {
  readonly block: CanvasDesignBlock;
  readonly selection: StudioSelection;
  readonly hoveredLayerId?: string;
  readonly layers: ReadonlyArray<DesignLayerSummary>;
  readonly readOnly?: boolean;
  readonly onSelectFrame: (frameId: string) => void;
  readonly onSelectLayer: (layerId: string) => void;
  readonly onHoverLayer: (layerId: string | undefined) => void;
  readonly onAddFrame: (preset: StudioFramePreset) => void;
  readonly onDuplicateFrame: (frameId: string) => void;
  readonly onDeleteFrame: (frameId: string) => void;
  readonly onToggleLayerVisibility: (layerId: string, hidden: boolean) => void;
  readonly onDuplicateLayer: (layerId: string) => void;
  readonly onDeleteLayer: (layerId: string) => void;
  readonly onMoveLayer: (layerId: string, direction: "up" | "down") => void;
}

/**
 * Which containers are unfolded. The frame's outer layers are; what groups
 * inside them hold starts folded, until the person opens it or picks one of
 * its layers on the board. A pick unfolds down to its layer and scrolls its
 * row into view; folding again afterwards is the person's.
 */
function useLayerFolds(layers: ReadonlyArray<DesignLayerSummary>, selection: StudioSelection) {
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [shown, setShown] = useState<string>();
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const foldKey = (id: string) => `${selection.frameId}/${id}`;
  const isOpen = (layer: DesignLayerSummary) => folds.get(foldKey(layer.id)) ?? layer.depth < 2;
  const ancestors = (id: string) => {
    const found: DesignLayerSummary[] = [];
    let parentId = byId.get(id)?.parentId;
    while (parentId !== undefined) {
      const parent = byId.get(parentId);
      if (parent === undefined) break;
      found.unshift(parent);
      parentId = parent.parentId;
    }
    return found;
  };

  const picked = selection.layerId;
  const pickKey = picked === undefined || !byId.has(picked) ? undefined : foldKey(picked);
  if (pickKey !== shown) {
    setShown(pickKey);
    const folded =
      picked === undefined || pickKey === undefined
        ? []
        : ancestors(picked).filter((layer) => !isOpen(layer));
    if (folded.length > 0) {
      setFolds(new Map([...folds, ...folded.map((layer) => [foldKey(layer.id), true] as const)]));
    }
  }

  return {
    isOpen,
    toggle: (layer: DesignLayerSummary) =>
      setFolds(new Map([...folds, [foldKey(layer.id), !isOpen(layer)]])),
    /** The row that stands for a layer: its own, or the folded group it is in. */
    rowOf: (id: string | undefined) =>
      id === undefined ? undefined : (ancestors(id).find((layer) => !isOpen(layer))?.id ?? id),
    rows: layers.filter((layer) => ancestors(layer.id).every(isOpen)),
  };
}

export function DesignLayersPanel({
  block,
  selection,
  hoveredLayerId,
  layers,
  readOnly = false,
  onSelectFrame,
  onSelectLayer,
  onHoverLayer,
  onAddFrame,
  onDuplicateFrame,
  onDeleteFrame,
  onToggleLayerVisibility,
  onDuplicateLayer,
  onDeleteLayer,
  onMoveLayer,
}: DesignLayersPanelProps) {
  const defaultPreset = STUDIO_FRAME_PRESETS[0];
  const atFrameLimit = block.frames.length >= CANVAS_MAX_DESIGN_FRAMES;
  const { isOpen, rowOf, rows, toggle } = useLayerFolds(layers, selection);
  const hoveredRowId = rowOf(hoveredLayerId);
  const pickedRowId = rowOf(selection.layerId);
  const listRef = useRef<HTMLUListElement>(null);
  const picked = layers.some((layer) => layer.id === selection.layerId)
    ? selection.layerId
    : undefined;
  useEffect(() => {
    if (picked === undefined) return;
    const row = listRef.current?.querySelector(`[data-layer-id="${CSS.escape(picked)}"]`);
    row?.scrollIntoView?.({ block: "nearest" });
  }, [picked, selection.frameId]);
  return (
    <aside
      aria-label="Frames and layers"
      className="design-studio__panel design-studio__panel--left"
      data-testid="design-studio-layers"
    >
      <section className="design-studio__section">
        <header className="design-studio__section-header">
          <span className="oct-section-label">Frames</span>
          {readOnly || defaultPreset === undefined ? null : (
            <OctantTooltip
              label={
                atFrameLimit
                  ? `Maximum ${String(CANVAS_MAX_DESIGN_FRAMES)} frames reached`
                  : "Add frame"
              }
              side="top"
            >
              <OctantButton
                aria-label="Add frame"
                data-testid="design-studio-add-frame"
                disabled={atFrameLimit}
                onClick={() => onAddFrame(defaultPreset)}
                size="icon-sm"
                type="button"
                variant="ghost"
              >
                <Plus aria-hidden="true" size={16} />
              </OctantButton>
            </OctantTooltip>
          )}
        </header>
        <ul className="design-studio__frame-list" role="list">
          {block.frames.map((frame) => {
            const id = String(frame.frameId);
            const active = selection.frameId === id;
            const dims = designFrameDimensions(block, frame);
            return (
              <li
                className={
                  active ? "design-studio__row design-studio__row--selected" : "design-studio__row"
                }
                key={id}
              >
                <OctantButton
                  className="design-studio__row-main"
                  onClick={() => onSelectFrame(id)}
                  size="sm"
                  type="button"
                  variant="bare"
                >
                  <span className="design-studio__row-label">{frame.title}</span>
                  <span className="design-studio__row-meta">
                    {`${String(dims.width)}×${String(dims.height)}`}
                  </span>
                </OctantButton>
                {readOnly ? null : (
                  <span className="design-studio__row-actions">
                    <OctantTooltip
                      label={
                        atFrameLimit
                          ? `Maximum ${String(CANVAS_MAX_DESIGN_FRAMES)} frames reached`
                          : `Duplicate ${frame.title}`
                      }
                      side="top"
                    >
                      <OctantButton
                        aria-label={`Duplicate ${frame.title}`}
                        disabled={atFrameLimit}
                        onClick={() => onDuplicateFrame(id)}
                        size="icon-sm"
                        type="button"
                        variant="ghost"
                      >
                        <Copy aria-hidden="true" size={16} />
                      </OctantButton>
                    </OctantTooltip>
                    {block.frames.length > 1 ? (
                      <OctantTooltip label={`Delete ${frame.title}`} side="top">
                        <OctantButton
                          aria-label={`Delete ${frame.title}`}
                          onClick={() => onDeleteFrame(id)}
                          size="icon-sm"
                          type="button"
                          variant="ghost"
                        >
                          <Trash2 aria-hidden="true" size={16} />
                        </OctantButton>
                      </OctantTooltip>
                    ) : null}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="design-studio__section design-studio__section--grow">
        <header className="design-studio__section-header">
          <span className="oct-section-label">Layers</span>
          <span className="design-studio__section-count">{String(layers.length)}</span>
        </header>
        {layers.length === 0 ? (
          <p className="design-studio__empty-note">No layers in this frame yet.</p>
        ) : (
          <ul
            className="design-studio__layer-list"
            data-testid="design-studio-layer-list"
            ref={listRef}
            role="list"
          >
            {rows.map((layer) => {
              const selected = selection.layerId === layer.id;
              // A folded group stands for the layer inside it that is pointed at or picked.
              const hovered = hoveredRowId === layer.id || pickedRowId === layer.id;
              const role = studioLayerRole(layer);
              const RoleIcon = role.icon;
              const words = layer.showsText ? layer.readingText : layer.name;
              const hint = studioLayerWords(layer);
              const called = layer.showsText ? layer.label : (layer.name ?? role.name);
              const container = layer.childIds.length > 0;
              return (
                <li
                  className={[
                    "design-studio__row",
                    selected ? "design-studio__row--selected" : "",
                    hovered && !selected ? "design-studio__row--hovered" : "",
                    layer.hidden ? "design-studio__row--hidden" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  data-layer-id={layer.id}
                  key={layer.id}
                  onMouseEnter={() => onHoverLayer(layer.id)}
                  onMouseLeave={() => onHoverLayer(undefined)}
                  style={{ paddingLeft: `${String(2 + Math.min(layer.depth, 6) * 10)}px` }}
                >
                  {container ? (
                    <OctantButton
                      aria-expanded={isOpen(layer)}
                      aria-label={`Layers in ${words === undefined ? role.name : `${role.name}, ${words}`}`}
                      className="design-studio__row-fold"
                      data-testid={`design-layer-fold-${layer.id}`}
                      onClick={() => toggle(layer)}
                      size="icon-sm"
                      type="button"
                      variant="bare"
                    >
                      <ChevronRight aria-hidden="true" size={12} />
                    </OctantButton>
                  ) : (
                    <span aria-hidden="true" className="design-studio__row-fold" />
                  )}
                  <OctantButton
                    // The row shows the text shortened; its name reads it whole.
                    aria-label={words === undefined ? role.name : `${role.name}, ${words}`}
                    className="design-studio__row-main"
                    data-testid={`design-layer-select-${layer.id}`}
                    onClick={() => onSelectLayer(layer.id)}
                    size="sm"
                    type="button"
                    variant="bare"
                  >
                    <RoleIcon aria-hidden="true" size={16} />
                    <span className="design-studio__row-role">{role.name}</span>
                    {hint === undefined ? null : (
                      <span className="design-studio__row-label design-studio__row-hint">
                        {hint}
                      </span>
                    )}
                  </OctantButton>
                  {readOnly ? null : (
                    <span className="design-studio__row-actions">
                      <OctantButton
                        aria-label={layer.hidden ? `Show ${called}` : `Hide ${called}`}
                        onClick={() => onToggleLayerVisibility(layer.id, !layer.hidden)}
                        size="icon-sm"
                        type="button"
                        variant="ghost"
                      >
                        {layer.hidden ? (
                          <EyeOff aria-hidden="true" size={16} />
                        ) : (
                          <Eye aria-hidden="true" size={16} />
                        )}
                      </OctantButton>
                      <OctantButton
                        aria-label={`Move ${called} up`}
                        onClick={() => onMoveLayer(layer.id, "up")}
                        size="icon-sm"
                        type="button"
                        variant="ghost"
                      >
                        <ArrowUp aria-hidden="true" size={16} />
                      </OctantButton>
                      <OctantButton
                        aria-label={`Move ${called} down`}
                        onClick={() => onMoveLayer(layer.id, "down")}
                        size="icon-sm"
                        type="button"
                        variant="ghost"
                      >
                        <ArrowDown aria-hidden="true" size={16} />
                      </OctantButton>
                      <OctantButton
                        aria-label={`Duplicate ${called}`}
                        onClick={() => onDuplicateLayer(layer.id)}
                        size="icon-sm"
                        type="button"
                        variant="ghost"
                      >
                        <Copy aria-hidden="true" size={16} />
                      </OctantButton>
                      <OctantButton
                        aria-label={`Delete ${called}`}
                        onClick={() => onDeleteLayer(layer.id)}
                        size="icon-sm"
                        type="button"
                        variant="ghost"
                      >
                        <Trash2 aria-hidden="true" size={16} />
                      </OctantButton>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </aside>
  );
}
