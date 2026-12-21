import { OctantCollapsible } from "../../ui/base/OctantCollapsible";
import { createContext, useContext, useEffect, useState, type CSSProperties } from "react";
import { MessageSquare } from "../../ui/icons";
import {
  Bell,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  File,
  Filter,
  Folder,
  House,
  Info,
  Lock,
  Mail,
  Menu,
  Pencil,
  Plus,
  Search,
  Settings,
  Share2,
  Star,
  Trash2,
  TriangleAlert,
  User,
  X,
  type IconComponent,
} from "../../ui/icons";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantInput } from "../../ui/base/OctantInput";
import { OctantSelectField } from "../../ui/base/OctantSelect";
import type {
  CanvasMockupBlock,
  CanvasMockupComponent,
  CanvasMockupIcon,
  CanvasMockupNode,
} from "@octant/contracts/canvas";
import {
  CANVAS_MOCKUP_DEVICE_NAME,
  alignMockupNodes,
  canvasMockupCallouts,
  canvasMockupFrames,
  canvasMockupNodeReading,
  distributeMockupNodes,
  measureMockupSelectionGaps,
  mockupBreakpointForWidth,
  replaceMockupTokenInSelection,
  resolveMockupNodeAtWidth,
  type CanvasMockupBranch,
  type CanvasMockupFrame,
} from "@octant/domain";
import {
  applyPreviewStressToMockupNode,
  type CanvasPreviewStressState,
} from "../canvasPreviewState";
import type { CanvasDocumentEditRuntime } from "./TextBlocks";

// The bundled icon set: each meaning in the contract maps to one glyph here.
const ICON: Record<CanvasMockupIcon, IconComponent> = {
  search: Search,
  settings: Settings,
  user: User,
  bell: Bell,
  home: House,
  plus: Plus,
  close: X,
  check: Check,
  "chevron-right": ChevronRight,
  "chevron-down": ChevronDown,
  menu: Menu,
  more: Ellipsis,
  mail: Mail,
  lock: Lock,
  calendar: Calendar,
  folder: Folder,
  file: File,
  trash: Trash2,
  edit: Pencil,
  star: Star,
  share: Share2,
  filter: Filter,
  info: Info,
  warning: TriangleAlert,
};

// Layout containers draw their children, not their own label; the label is
// still the item's spoken name.
const CONTAINERS: ReadonlySet<CanvasMockupComponent> = new Set([
  "list",
  "stack",
  "row",
  "grid",
  "nav",
  "chat",
  "instance",
]);

/** Callout numbers by node id: a callout's number is its place in the list. */
export type Callouts = ReadonlyMap<string, number>;

/**
 * The nodes a surface makes navigable, by node id: what running its control
 * does. Only a click-through surface passes this; the document's drawing
 * never does, so every control stays inert there.
 */
export type MockupHotspots = ReadonlyMap<string, () => void>;

/** A field a person types in on a click-through surface: what it holds and what a change does. */
export interface MockupField {
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/**
 * The fields a click-through surface lets a person fill in, by node id. Play
 * passes a prototype's validated fields, so they are typed in on the screen
 * itself; the document's drawing never does.
 */
export type MockupFields = ReadonlyMap<string, MockupField>;

const MockupFieldsContext = createContext<MockupFields | undefined>(undefined);

/**
 * Comment markers on a mockup's nodes: where the open threads are, and what
 * opens the block's comment drawer. The marker is the table row's — a reader
 * sees where the threads are before the drawer opens.
 */
export interface MockupNodeComments {
  readonly openCounts: ReadonlyMap<string, number>;
  readonly onOpen: () => void;
}

/**
 * One frame of a mockup: the device chrome and the screen tree of a single
 * variant. The block's own board draws one per variant; a flow board draws
 * the one variant a flow screen names, from the same piece.
 */
export function MockupFrame({
  block,
  frame,
  callouts,
  deviceDetail,
  fields,
  hotspots,
  nodeComments,
}: {
  readonly block: CanvasMockupBlock;
  readonly frame: CanvasMockupFrame;
  readonly callouts: Callouts;
  /** The block's device detail, computed once by the surface that owns the block. */
  readonly deviceDetail: string;
  /** The fields a person fills in on a click-through surface. */
  readonly fields?: MockupFields;
  /** The flow's named controls, made navigable on a click-through surface. */
  readonly hotspots?: MockupHotspots;
  /** Where the open comment threads sit, drawn as a marker per node. */
  readonly nodeComments?: MockupNodeComments;
}) {
  return (
    <div className="canvas-mockup__frame" data-device={block.device} style={frameStyle(block)}>
      <div className="canvas-mockup__chrome" aria-hidden="true">
        <span className="canvas-mockup__chrome-dots" />
        <span className="canvas-mockup__chrome-title">{block.title}</span>
        <span className="canvas-mockup__chrome-device">{deviceDetail}</span>
      </div>
      <div className="canvas-mockup__screen">
        <MockupFieldsContext.Provider value={fields}>
          <ul
            className="canvas-mockup__tree"
            role="tree"
            aria-label={
              frame.label === undefined ? block.title : `${frame.label ?? ""}: ${block.title}`
            }
          >
            {frame.roots.map((branch) => (
              <MockupItem
                branch={branch}
                callouts={callouts}
                key={String(branch.node.nodeId)}
                {...(hotspots === undefined ? {} : { hotspots })}
                {...(nodeComments === undefined ? {} : { nodeComments })}
              />
            ))}
          </ul>
        </MockupFieldsContext.Provider>
      </div>
    </div>
  );
}

function spoken(node: CanvasMockupNode, callouts: Callouts): string {
  return canvasMockupNodeReading(node, callouts.get(String(node.nodeId)));
}

function frameStyle(block: CanvasMockupBlock): CSSProperties | undefined {
  if (block.size === undefined) return undefined;
  // A custom frame is drawn at its own aspect, no wider than the column.
  return {
    "--canvas-mockup-frame-w": `${String(block.size.width)}px`,
    "--canvas-mockup-frame-ratio": `${String(block.size.width)} / ${String(block.size.height)}`,
  } as CSSProperties;
}

export function MockupBlock({
  block,
  nodeComments,
  editRuntime,
  previewStress,
  onAttachElement,
}: {
  readonly block: CanvasMockupBlock;
  readonly nodeComments?: MockupNodeComments;
  readonly editRuntime?: CanvasDocumentEditRuntime;
  readonly previewStress?: CanvasPreviewStressState;
  readonly onAttachElement?: (target: {
    readonly kind: "node";
    readonly blockId: string;
    readonly nodeId: string;
    readonly label: string;
  }) => void;
}) {
  const [selectedIds, setSelectedIds] = useState<ReadonlyArray<string>>([]);
  const [inlineEditId, setInlineEditId] = useState<string | undefined>(undefined);
  const [swapFrom, setSwapFrom] = useState("$color-surface");
  const [swapTo, setSwapTo] = useState("$color-accent");

  const displayBlock: CanvasMockupBlock =
    previewStress === undefined
      ? block
      : {
          ...block,
          nodes: block.nodes.map((node) =>
            applyPreviewStressToMockupNode(
              resolveMockupNodeAtWidth(node, previewStress.viewportWidth),
              previewStress,
            ),
          ),
        };
  const fidelity = displayBlock.fidelity ?? "wireframe";
  const callouts = canvasMockupCallouts(displayBlock);
  const labels = new Map(displayBlock.nodes.map((node) => [String(node.nodeId), node.label]));
  const frames = canvasMockupFrames(displayBlock);
  const deviceDetail =
    previewStress?.viewportWidth !== undefined
      ? `${String(previewStress.viewportWidth)}px (${mockupBreakpointForWidth(previewStress.viewportWidth)})`
      : block.size === undefined
        ? CANVAS_MOCKUP_DEVICE_NAME[block.device]
        : `${String(block.size.width)} × ${String(block.size.height)}`;
  const editable = editRuntime !== undefined;
  const primaryId = selectedIds[0];
  const primaryNode =
    primaryId === undefined
      ? undefined
      : block.nodes.find((node) => String(node.nodeId) === primaryId);
  const [labelDraft, setLabelDraft] = useState<string>();
  useEffect(() => {
    setLabelDraft(undefined);
  }, [primaryNode?.nodeId, primaryNode?.label]);
  const gapMeasurement =
    selectedIds.length > 0 ? measureMockupSelectionGaps(block, selectedIds) : undefined;

  const commitMockup = (next: CanvasMockupBlock, coalesceKey?: string) => {
    editRuntime?.onUpdateBlock(next, coalesceKey);
  };

  const updatePrimaryNode = (
    updater: (node: CanvasMockupNode) => CanvasMockupNode,
    coalesceKey?: string,
  ) => {
    if (primaryId === undefined || editRuntime === undefined) return;
    commitMockup(
      {
        ...block,
        nodes: block.nodes.map((node) =>
          String(node.nodeId) === primaryId ? updater(node) : node,
        ),
      },
      coalesceKey,
    );
  };

  const handleSelectNode = (nodeId: string, additive: boolean) => {
    setInlineEditId(undefined);
    setSelectedIds((prev) => {
      if (!additive) return [nodeId];
      return prev.includes(nodeId) ? prev.filter((id) => id !== nodeId) : [...prev, nodeId];
    });
  };

  const previewWrapperStyle: CSSProperties | undefined =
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
    <div
      className="canvas-mockup-block"
      data-preview-breakpoint={
        previewStress?.viewportWidth === undefined
          ? undefined
          : mockupBreakpointForWidth(previewStress.viewportWidth)
      }
      style={previewWrapperStyle}
    >
      <section
        className={`canvas-mockup canvas-mockup--${block.device} canvas-mockup--${fidelity}`}
        aria-label={`${block.title}, ${CANVAS_MOCKUP_DEVICE_NAME[block.device]} mockup`}
        aria-roledescription="mockup"
        data-device={block.device}
        data-fidelity={fidelity}
        onClick={(event) => {
          const el = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-node-id]");
          const clickedId = el?.dataset.nodeId;
          if (clickedId !== undefined && clickedId !== "") {
            handleSelectNode(clickedId, event.shiftKey);
          }
        }}
        onDoubleClick={(event) => {
          if (!editable) return;
          const el = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-node-id]");
          const clickedId = el?.dataset.nodeId;
          if (clickedId !== undefined && clickedId !== "") {
            setSelectedIds([clickedId]);
            setInlineEditId(clickedId);
          }
        }}
      >
        <div className="canvas-mockup__frames" data-count={frames.length}>
          {frames.map((frame) => (
            <figure key={frame.key} className="canvas-mockup__variant">
              {frame.label === undefined ? null : (
                <figcaption className="canvas-mockup__variant-label">{frame.label}</figcaption>
              )}
              <MockupFrame
                block={displayBlock}
                frame={frame}
                callouts={callouts}
                deviceDetail={deviceDetail}
                {...(nodeComments === undefined ? {} : { nodeComments })}
              />
            </figure>
          ))}
        </div>
      </section>
      {primaryNode !== undefined ? (
        <div className="canvas-mockup__inspector" data-testid="canvas-mockup-inspector">
          <div className="canvas-mockup__inspector-header">
            <strong>
              {primaryNode.component}: {primaryNode.label}
              {selectedIds.length > 1 ? ` (+${String(selectedIds.length - 1)} selected)` : ""}
            </strong>
            {onAttachElement === undefined ? null : (
              <OctantButton
                onClick={() =>
                  onAttachElement({
                    kind: "node",
                    blockId: String(block.blockId),
                    nodeId: String(primaryNode.nodeId),
                    label: primaryNode.label,
                  })
                }
                size="sm"
                type="button"
                variant="ghost"
              >
                Attach to chat
              </OctantButton>
            )}
            <OctantButton
              onClick={() => {
                setSelectedIds([]);
                setInlineEditId(undefined);
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              Done
            </OctantButton>
          </div>
          {gapMeasurement === undefined ? null : (
            <div className="canvas-mockup__gap-ruler" data-testid="canvas-mockup-gap-ruler">
              Container {gapMeasurement.containerId}: {gapMeasurement.direction} · gap{" "}
              {gapMeasurement.gapToken} · padding {gapMeasurement.paddingToken} (
              {String(gapMeasurement.siblingCount)} items)
            </div>
          )}
          {editable ? (
            <div className="canvas-mockup__inspector-fields">
              <label>
                Label
                <OctantInput
                  aria-label="Mockup node label"
                  autoFocus={inlineEditId === String(primaryNode.nodeId)}
                  onBlur={() => setLabelDraft(undefined)}
                  onChange={(event) => {
                    const next = event.target.value;
                    setLabelDraft(next);
                    if (next.trim().length === 0) return;
                    updatePrimaryNode(
                      (node) => ({ ...node, label: next }),
                      `mockup-label:${String(block.blockId)}:${String(primaryNode.nodeId)}`,
                    );
                  }}
                  value={labelDraft ?? primaryNode.label}
                />
              </label>
              <label>
                Tone
                <OctantSelectField
                  aria-label="Mockup node tone"
                  onValueChange={(nextTone) => {
                    updatePrimaryNode((node) => {
                      if (nextTone === "") {
                        const { tone: _removed, ...rest } = node;
                        return rest;
                      }
                      return { ...node, tone: nextTone as NonNullable<CanvasMockupNode["tone"]> };
                    });
                  }}
                  options={[
                    { id: "", label: "Default" },
                    { id: "accent", label: "Accent" },
                    { id: "neutral", label: "Neutral" },
                    { id: "success", label: "Success" },
                    { id: "warning", label: "Warning" },
                    { id: "danger", label: "Danger" },
                  ]}
                  value={primaryNode.tone ?? ""}
                />
              </label>
              <label>
                Gap
                <OctantSelectField
                  aria-label="Mockup node gap"
                  onValueChange={(nextGap) => {
                    if (nextGap === "") return;
                    const bp =
                      previewStress?.viewportWidth === undefined
                        ? undefined
                        : mockupBreakpointForWidth(previewStress.viewportWidth);
                    updatePrimaryNode((node) => {
                      if (bp !== undefined) {
                        const existingBp = node.breakpoints?.[bp];
                        return {
                          ...node,
                          breakpoints: {
                            ...(node.breakpoints ?? {}),
                            [bp]: {
                              ...(existingBp ?? {}),
                              layout: {
                                ...(existingBp?.layout ?? {}),
                                gap: nextGap as NonNullable<CanvasMockupNode["layout"]>["gap"],
                              },
                            },
                          },
                        };
                      }
                      return {
                        ...node,
                        layout: {
                          ...(node.layout ?? {}),
                          gap: nextGap as NonNullable<CanvasMockupNode["layout"]>["gap"],
                        },
                      };
                    });
                  }}
                  options={[
                    { id: "", label: "Default" },
                    { id: "$space-none", label: "None" },
                    { id: "$space-xs", label: "XS" },
                    { id: "$space-sm", label: "SM" },
                    { id: "$space-md", label: "MD" },
                    { id: "$space-lg", label: "LG" },
                    { id: "$space-xl", label: "XL" },
                  ]}
                  value={
                    primaryNode.layout?.gap === undefined ? "" : String(primaryNode.layout.gap)
                  }
                />
              </label>
              <div className="canvas-mockup__inspector-actions">
                <OctantButton
                  onClick={() => commitMockup(alignMockupNodes(block, selectedIds, "center"))}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Align center
                </OctantButton>
                {selectedIds.length >= 2 ? (
                  <OctantButton
                    onClick={() =>
                      commitMockup(distributeMockupNodes(block, selectedIds, "row", "$space-md"))
                    }
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Distribute row
                  </OctantButton>
                ) : null}
                <OctantButton
                  onClick={() => {
                    const copyId =
                      `${String(primaryNode.nodeId)}-copy-${String(Date.now()).slice(-4)}` as CanvasMockupNode["nodeId"];
                    const copy: CanvasMockupNode = {
                      ...primaryNode,
                      nodeId: copyId,
                      label: `${primaryNode.label} copy`,
                    };
                    commitMockup({ ...block, nodes: [...block.nodes, copy] });
                    setSelectedIds([String(copyId)]);
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Duplicate
                </OctantButton>
                {block.nodes.length > 1 ? (
                  <OctantButton
                    onClick={() => {
                      const nextNodes = block.nodes.filter(
                        (node) => String(node.nodeId) !== String(primaryNode.nodeId),
                      );
                      if (nextNodes.length > 0) {
                        commitMockup({ ...block, nodes: nextNodes });
                        setSelectedIds([]);
                      }
                    }}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Delete
                  </OctantButton>
                ) : null}
              </div>
              <div className="canvas-mockup__token-swap">
                <OctantInput
                  aria-label="Replace token from"
                  onChange={(event) => setSwapFrom(event.target.value)}
                  placeholder="From token"
                  value={swapFrom}
                />
                <OctantInput
                  aria-label="Replace token to"
                  onChange={(event) => setSwapTo(event.target.value)}
                  placeholder="To token"
                  value={swapTo}
                />
                <OctantButton
                  onClick={() => {
                    const swapped = replaceMockupTokenInSelection(
                      block,
                      selectedIds,
                      swapFrom.trim(),
                      swapTo.trim(),
                    );
                    if (swapped.replacedCount > 0) commitMockup(swapped.block);
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Swap token
                </OctantButton>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
      {block.annotations === undefined || block.annotations.length === 0 ? null : (
        <ol className="canvas-mockup__callouts" aria-label={`Callouts on ${block.title}`}>
          {block.annotations.map((annotation, index) => (
            <li
              key={String(annotation.nodeId)}
              className="canvas-mockup__callout"
              data-node-id={annotation.nodeId}
            >
              <span className="canvas-mockup__callout-mark" aria-hidden="true">
                {index + 1}
              </span>
              <span>
                <span className="canvas-mockup__callout-target">
                  {labels.get(String(annotation.nodeId)) ?? String(annotation.nodeId)}
                </span>
                {` — ${annotation.note}`}
              </span>
            </li>
          ))}
        </ol>
      )}
      <OctantCollapsible className="canvas-mockup__outline" summary="Outline">
        {frames.map((frame) => (
          <div key={frame.key} className="canvas-mockup__outline-frame">
            {frame.label === undefined ? null : (
              <p className="canvas-mockup__outline-variant">{frame.label}</p>
            )}
            <MockupOutline branches={frame.roots} callouts={callouts} />
          </div>
        ))}
      </OctantCollapsible>
    </div>
  );
}

/**
 * The component tree as a plain nested list: what a reader gets when the
 * drawing does not suit them, and what the Markdown and HTML exports write.
 */
function MockupOutline({
  branches,
  callouts,
}: {
  readonly branches: ReadonlyArray<CanvasMockupBranch>;
  readonly callouts: Callouts;
}) {
  if (branches.length === 0) return null;
  return (
    <ul>
      {branches.map((branch) => (
        <li key={String(branch.node.nodeId)}>
          {spoken(branch.node, callouts)}
          <MockupOutline branches={branch.children} callouts={callouts} />
        </li>
      ))}
    </ul>
  );
}

function MockupItem({
  branch,
  callouts,
  hotspots,
  nodeComments,
}: {
  readonly branch: CanvasMockupBranch;
  readonly callouts: Callouts;
  readonly hotspots?: MockupHotspots;
  readonly nodeComments?: MockupNodeComments;
}) {
  const { node } = branch;
  const hotspot = hotspots?.get(String(node.nodeId));
  const field = useContext(MockupFieldsContext)?.get(String(node.nodeId));
  const openCount = nodeComments?.openCounts.get(String(node.nodeId)) ?? 0;
  const marker =
    nodeComments === undefined || openCount === 0 ? null : (
      <OctantButton
        aria-label={`${String(openCount)} open ${openCount === 1 ? "comment" : "comments"} on ${node.label}`}
        className="canvas-block__row-comment-marker"
        data-has-comments="true"
        onClick={nodeComments.onOpen}
        type="button"
        variant="bare"
      >
        <MessageSquare aria-hidden="true" size={12} />
        <span>{String(openCount)}</span>
      </OctantButton>
    );
  const callout = callouts.get(String(node.nodeId));
  const common = {
    role: "treeitem",
    "aria-disabled": true,
    "aria-label": spoken(node, callouts),
    "data-component": node.component,
    "data-node-id": node.nodeId,
    ...(node.tone === undefined ? {} : { "data-tone": node.tone }),
  } as const;
  if (node.component === "window") {
    return (
      <li className="canvas-mockup__window" {...common}>
        {callout === undefined ? null : (
          <span className="canvas-mockup__face canvas-mockup__window-mark" aria-hidden="true">
            <CalloutMark number={callout} />
          </span>
        )}
        {marker}
        <WindowBody
          branches={branch.children}
          callouts={callouts}
          {...(hotspots === undefined ? {} : { hotspots })}
          {...(nodeComments === undefined ? {} : { nodeComments })}
        />
      </li>
    );
  }
  if (node.component === "modal") {
    return (
      <li className="canvas-mockup__node canvas-mockup__node--modal" {...common}>
        <div className="canvas-mockup__modal-box">
          <span className="canvas-mockup__face" aria-hidden="true">
            <CalloutMark number={callout} />
            <span className="canvas-mockup__modal-title">{node.label}</span>
          </span>
          {marker}
          <MockupGroup
            branches={branch.children}
            callouts={callouts}
            {...(hotspots === undefined ? {} : { hotspots })}
            {...(nodeComments === undefined ? {} : { nodeComments })}
          />
        </div>
      </li>
    );
  }
  // A tabs node draws every child as a strip label in its Face; only the
  // selected tab — the first child, since this wireframe never changes
  // selection — also gets the panel beneath the strip. The other children
  // stay labels: a wireframe shows one tab's content, not all of them at once.
  const panel = node.component === "tabs" ? branch.children.slice(0, 1) : branch.children;
  const style =
    node.component === "grid"
      ? ({ "--canvas-mockup-grid-columns": String(node.gridColumns ?? 2) } as CSSProperties)
      : undefined;
  return (
    <li
      className={`canvas-mockup__node canvas-mockup__node--${node.component}${node.on === true ? " is-on" : ""}`}
      {...common}
      style={style}
    >
      {field !== undefined ? (
        <label className="canvas-mockup__field">
          <CalloutMark number={callout} />
          <span className="canvas-mockup__label">{node.label}</span>
          <OctantInput
            aria-label={node.label}
            onChange={(event) => field.onChange(event.target.value)}
            value={field.value}
          />
        </label>
      ) : hotspot === undefined ? (
        CONTAINERS.has(node.component) && callout === undefined ? null : (
          <span className="canvas-mockup__face" aria-hidden="true">
            <CalloutMark number={callout} />
            {CONTAINERS.has(node.component) ? null : <Face branch={branch} />}
          </span>
        )
      ) : (
        <OctantButton
          className="canvas-mockup__hotspot"
          onClick={hotspot}
          type="button"
          variant="secondary"
        >
          <CalloutMark number={callout} />
          {node.label}
        </OctantButton>
      )}
      {marker}
      <MockupGroup
        branches={panel}
        callouts={callouts}
        {...(hotspots === undefined ? {} : { hotspots })}
        {...(nodeComments === undefined ? {} : { nodeComments })}
      />
    </li>
  );
}

function CalloutMark({ number }: { readonly number: number | undefined }) {
  if (number === undefined) return null;
  return <span className="canvas-mockup__callout-mark">{number}</span>;
}

function WindowBody({
  branches,
  callouts,
  hotspots,
  nodeComments,
}: {
  readonly branches: ReadonlyArray<CanvasMockupBranch>;
  readonly callouts: Callouts;
  readonly hotspots?: MockupHotspots;
  readonly nodeComments?: MockupNodeComments;
}) {
  const header = branches.filter((branch) => branch.node.component === "header");
  const sidebar = branches.filter((branch) => branch.node.component === "sidebar");
  const main = branches.filter(
    (branch) => branch.node.component !== "header" && branch.node.component !== "sidebar",
  );
  return (
    <>
      {header.length === 0 ? null : (
        <div className="canvas-mockup__header-slot">
          <MockupGroup
            branches={header}
            callouts={callouts}
            {...(hotspots === undefined ? {} : { hotspots })}
            {...(nodeComments === undefined ? {} : { nodeComments })}
          />
        </div>
      )}
      <div className="canvas-mockup__columns">
        {sidebar.length === 0 ? null : (
          <div className="canvas-mockup__sidebar-slot">
            <MockupGroup
              branches={sidebar}
              callouts={callouts}
              {...(hotspots === undefined ? {} : { hotspots })}
              {...(nodeComments === undefined ? {} : { nodeComments })}
            />
          </div>
        )}
        <div className="canvas-mockup__main">
          <MockupGroup
            branches={main}
            callouts={callouts}
            {...(hotspots === undefined ? {} : { hotspots })}
            {...(nodeComments === undefined ? {} : { nodeComments })}
          />
        </div>
      </div>
    </>
  );
}

function MockupGroup({
  branches,
  callouts,
  hotspots,
  nodeComments,
}: {
  readonly branches: ReadonlyArray<CanvasMockupBranch>;
  readonly callouts: Callouts;
  readonly hotspots?: MockupHotspots;
  readonly nodeComments?: MockupNodeComments;
}) {
  if (branches.length === 0) return null;
  return (
    <ul role="group">
      {branches.map((branch) => (
        <MockupItem
          branch={branch}
          callouts={callouts}
          key={String(branch.node.nodeId)}
          {...(hotspots === undefined ? {} : { hotspots })}
          {...(nodeComments === undefined ? {} : { nodeComments })}
        />
      ))}
    </ul>
  );
}

function Glyph({ icon }: { readonly icon: CanvasMockupIcon | undefined }) {
  if (icon === undefined) return null;
  const Icon = ICON[icon];
  return <Icon className="canvas-mockup__glyph" size={16} />;
}

function initials(label: string): string {
  return label
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
}

function Face({ branch }: { readonly branch: CanvasMockupBranch }) {
  const { node, children } = branch;
  switch (node.component) {
    case "search":
      return (
        <span className="canvas-mockup__search">
          <Glyph icon="search" />
          <span className="canvas-mockup__label">{node.value ?? node.label}</span>
        </span>
      );
    case "breadcrumb":
    case "pagination":
      return <span className="canvas-mockup__label">{node.label}</span>;
    case "stepper":
    case "progress":
      return (
        <span className="canvas-mockup__progress">
          <span className="canvas-mockup__label">{node.label}</span>
          <span className="canvas-mockup__progress-track">
            <span
              className="canvas-mockup__progress-fill"
              style={{ width: `${String(node.progress ?? 0)}%` }}
            />
          </span>
        </span>
      );
    case "slider":
      return (
        <span className="canvas-mockup__progress">
          <span className="canvas-mockup__label">{node.label}</span>
          <span className="canvas-mockup__slider-track">
            <span
              className="canvas-mockup__slider-knob"
              style={{ left: `${String(node.progress ?? 0)}%` }}
            />
          </span>
        </span>
      );
    case "menu":
      return (
        <span className="canvas-mockup__field">
          <span className="canvas-mockup__label">{node.label}</span>
          <ChevronDown className="canvas-mockup__glyph" size={16} />
        </span>
      );
    case "footer":
      return <span className="canvas-mockup__label">{node.label}</span>;
    case "hero":
      return (
        <span className="canvas-mockup__hero">
          <span className="canvas-mockup__hero-title">{node.label}</span>
          {node.value === undefined ? null : (
            <span className="canvas-mockup__hero-lede">{node.value}</span>
          )}
        </span>
      );
    case "media":
    case "map":
      return (
        <span className="canvas-mockup__media">
          <span className="canvas-mockup__label">{node.label}</span>
        </span>
      );
    case "chat":
      return <span className="canvas-mockup__label">{node.label}</span>;
    case "chat-message":
      return (
        <span className="canvas-mockup__bubble">
          <span className="canvas-mockup__label">{node.label}</span>
        </span>
      );
    case "instance":
      return <span className="canvas-mockup__label">{node.label}</span>;
    case "form-field":
      return (
        <span className="canvas-mockup__field">
          <span className="canvas-mockup__label">{node.label}</span>
          <span className="canvas-mockup__field-box">
            {node.value === undefined ? null : (
              <span className="canvas-mockup__value">{node.value}</span>
            )}
          </span>
        </span>
      );
    case "select":
      return (
        <span className="canvas-mockup__field">
          <span className="canvas-mockup__label">{node.label}</span>
          <span className="canvas-mockup__field-box canvas-mockup__field-box--select">
            <span className="canvas-mockup__value">{node.value ?? ""}</span>
            <ChevronDown className="canvas-mockup__glyph" size={16} />
          </span>
        </span>
      );
    case "button":
      return (
        <span className="canvas-mockup__button">
          <Glyph icon={node.icon} />
          {node.label}
        </span>
      );
    case "toggle":
      return (
        <span className="canvas-mockup__toggle">
          <span className="canvas-mockup__label">{node.label}</span>
          <span className={`canvas-mockup__switch${node.on === true ? " is-on" : ""}`}>
            <span className="canvas-mockup__knob" />
          </span>
        </span>
      );
    case "checkbox":
      return (
        <span className="canvas-mockup__check">
          <span className={`canvas-mockup__box${node.on === true ? " is-on" : ""}`}>
            {node.on === true ? <Check size={12} weight="fill" /> : null}
          </span>
          <span className="canvas-mockup__label">{node.label}</span>
        </span>
      );
    case "tabs":
      return (
        <span className="canvas-mockup__tab-strip">
          {children.map((child, index) => (
            <span
              key={String(child.node.nodeId)}
              className={`canvas-mockup__tab${index === 0 ? " is-shown" : ""}`}
            >
              {child.node.label}
            </span>
          ))}
        </span>
      );
    case "image-placeholder":
      return (
        <span className="canvas-mockup__image">
          <span className="canvas-mockup__label">{node.label}</span>
        </span>
      );
    case "table":
      return (
        <table className="canvas-mockup__table">
          <thead>
            <tr>
              {(node.columns ?? []).map((column, index) => (
                <th key={index}>{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(node.rows ?? []).map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((value, index) => (
                  <td key={index}>{value}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case "avatar":
      return <span className="canvas-mockup__avatar">{initials(node.label)}</span>;
    case "badge":
      return <span className="canvas-mockup__badge">{node.label}</span>;
    case "icon":
      return (
        <span className="canvas-mockup__icon">
          <Glyph icon={node.icon ?? "info"} />
        </span>
      );
    case "toast":
      return <span className="canvas-mockup__toast">{node.label}</span>;
    case "heading":
      return <span className="canvas-mockup__heading">{node.label}</span>;
    case "list-row":
      return (
        <span className="canvas-mockup__row-face">
          <Glyph icon={node.icon} />
          <span className="canvas-mockup__label">{node.label}</span>
        </span>
      );
    case "header":
      return <span className="canvas-mockup__header-title">{node.label}</span>;
    case "window":
    case "modal":
    case "sidebar":
    case "list":
    case "stack":
    case "row":
    case "grid":
    case "nav":
    case "card":
    case "text":
      return <span className="canvas-mockup__label">{node.label}</span>;
    default: {
      const exhaustive: never = node.component;
      return exhaustive;
    }
  }
}
