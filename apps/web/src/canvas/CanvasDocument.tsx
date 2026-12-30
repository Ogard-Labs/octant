import type {
  CanvasBlock,
  CanvasBlockId,
  CanvasDefinition,
  CanvasStatusTone,
} from "@octant/contracts/canvas";
import { canvasDesignSystemStyle, canvasLookScheme } from "./canvasDesignSystemStyle";
import { CanvasLookContext } from "./canvasLookContext";
import { useMemo, useState, type DragEvent, type ReactNode } from "react";
import {
  canvasBlockAnchorId,
  canvasDocumentDateLabel,
  canvasDocumentOutline,
  canvasDocumentProse,
  canvasDocumentShowsContents,
  canvasFootnoteAnchorId,
  canvasPrintPageCss,
  canvasResolveCrossReferences,
  canvasResolvedProse,
  type CanvasDocumentProse,
} from "@octant/domain/canvas-document-policy";
import { CanvasDocumentProseContext } from "./canvasDocumentProseContext";
import { Markdown } from "../markdown/Markdown";
import { MessageSquare, Pin } from "../ui/icons";
import type { CanvasActionBlock } from "@octant/contracts/canvas-actions";
import { canvasReadingOrder, type CanvasReadingItem } from "@octant/domain/canvas-dashboard-layout";
import { canvasBlockLabel } from "./canvasBlockLabel";
import { isHomePinnableCanvasBlock } from "./homeCanvasPinning";
import type { CanvasCommentMark } from "./canvasTools";
import { CanvasBlockRenderer, type CanvasAttachElementCallback } from "./blocks/CanvasBlock";
import type { CanvasPreviewStressState } from "./canvasPreviewState";
import { CanvasLayoutGroup } from "./blocks/LayoutGroups";
import { DashboardBlock } from "./blocks/DashboardBlock";
import { DashboardFilterNote, DashboardFilters } from "./blocks/DashboardFilters";
import { FlowBoard } from "./blocks/FlowBoard";
import { DeckBlock } from "./blocks/DeckBlock";
import type { DiagramBoardLayoutRuntime } from "./blocks/DiagramBoard";
import type { PlanTaskRuntime } from "./blocks/PlanBlock";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { CanvasActionPanel } from "./CanvasActionPanel";
import type { CanvasActionRuntime } from "./canvasActionRuntime";
import type { DesignAssetRuntime, DesignFontRuntime } from "./blocks/designDocument";
import type { DesignRunRuntime } from "./blocks/designRunningFrame";
import type { CanvasVideoRuntime } from "./blocks/GeneratedVideoBlock";
import type { CanvasMapTileRuntime } from "./blocks/MapBlock";
import type { CanvasWhiteboardAgentRuntime } from "./blocks/WhiteboardBlock";
import type { CanvasChoiceRuntime } from "./blocks/ChoiceBlock";
import type { CanvasDocumentEditRuntime } from "./blocks/TextBlocks";
import { CanvasBlockGrip } from "./CanvasBlockGrip";
import { canvasBlockStep, type CanvasBlockPlace } from "./canvasBlockOrder";
import "../styles/canvas.css";

export interface CanvasDocumentProps {
  readonly definition: CanvasDefinition;
  /**
   * Host-owned dispatch for typed actions. Actions are only offered when the
   * workspace supplies a runtime; without one the blocks stay declarative and
   * no control is rendered, because the renderer never mints authority.
   */
  readonly actionRuntime?: CanvasActionRuntime;
  /**
   * Host-owned journaling for a board drag. Without it a diagram still zooms
   * and pans but its nodes stay where the version put them.
   */
  readonly layoutRuntime?: DiagramBoardLayoutRuntime;
  /** Host-owned journaling for a plan task's status. Without it a plan reads only. */
  readonly planRuntime?: PlanTaskRuntime;
  /**
   * Host-owned resolution of a design's declared images, asked on every
   * draw. Without it a design draws each image as a placeholder.
   */
  readonly designAssetRuntime?: DesignAssetRuntime;
  /** Host-owned font catalog & Google Fonts download runtime for Design Studio. */
  readonly designFontRuntime?: DesignFontRuntime;
  /**
   * Host-owned tickets for a prototype's page. Without it a design that runs
   * script says it cannot run here.
   */
  readonly designRunRuntime?: DesignRunRuntime;
  /** Host-owned clip tickets for generated video blocks. */
  readonly videoRuntime?: CanvasVideoRuntime;
  /** Host-owned opt-in map tile proxy; absent, maps draw offline only. */
  readonly mapTileRuntime?: CanvasMapTileRuntime;
  /** Local-first document editing runtime for editable text/document blocks on head. */
  readonly documentEditRuntime?: CanvasDocumentEditRuntime;
  /** True while an agent turn is actively revising this Canvas. */
  readonly agentEditing?: boolean;
  /** Renders a single static visual design Artifact edge-to-edge in Design Studio. */
  readonly inlineStudio?: boolean;
  /** Starts inline Design Studio sidebars collapsed in narrow dock panes. */
  readonly compactStudio?: boolean;
  /** Non-destructive viewport/text-scale/stress preview state. */
  readonly previewStress?: CanvasPreviewStressState;
  /** Attach an element inside a mockup or static design into the thread composer. */
  readonly onAttachElement?: CanvasAttachElementCallback;
  /** Quick export shortcut from Design Studio. */
  readonly onQuickExport?: (format: "save-html" | "print-pdf") => void;
  /**
   * Sends a person's answer to a choice block to the Canvas's own thread, or
   * says why this surface cannot. Without it a choice reads only.
   */
  readonly choiceRuntime?: CanvasChoiceRuntime;
  /** Asks the Canvas's thread to turn a whiteboard section into another kind; omitted, it cannot. */
  readonly whiteboardRuntime?: CanvasWhiteboardAgentRuntime;
  /**
   * Comment markers beside each block and on each table row that carries an
   * id. Offered only when the host journals comments; `openCounts` holds the
   * unresolved threads anchored to a block, including those on its rows or
   * nodes, and `openRowCounts` those on each row, by block then row id.
   */
  readonly comments?: CanvasDocumentComments;
  /**
   * Pin a displayable block from a saved Canvas to Home. Absent on ephemeral
   * previews with no `canvasId` or read-only share surfaces.
   */
  readonly pinToHome?: CanvasDocumentHomePin;
  /**
   * `thread` draws the document inside a conversation, where the frame around
   * it already names the Canvas, so the document drops its own title.
   */
  readonly placement?: "document" | "thread";
}

export interface CanvasDocumentHomePin {
  readonly isPinned: (blockId: CanvasBlockId) => boolean;
  readonly onPin: (block: CanvasBlock) => void;
}

export interface CanvasDocumentComments {
  /** What the comments drawer calls each block, by its id, so its marker says the same. */
  readonly names?: ReadonlyMap<string, string>;
  readonly openCounts: ReadonlyMap<string, number>;
  readonly openRowCounts: ReadonlyMap<string, ReadonlyMap<string, number>>;
  /** Unresolved threads anchored to a mockup or board node, by block then node. */
  readonly openNodeCounts: ReadonlyMap<string, ReadonlyMap<string, number>>;
  /**
   * The marks drawn over a block: those of its unresolved threads, and the
   * one a person has just made and not yet commented on.
   */
  readonly marks?: ReadonlyMap<string, ReadonlyArray<CanvasBlockMark>>;
  readonly onOpen: (blockId: string, rowId?: string) => void;
}

/** One mark on a block, in percent of the block's drawn box. */
export interface CanvasBlockMark {
  readonly key: string;
  readonly mark: CanvasCommentMark;
  /** A note's words, drawn where it is pinned. */
  readonly text?: string;
  /** Made and waiting for its comment. */
  readonly draft?: boolean;
}

const NO_ROW_COMMENTS: ReadonlyMap<string, number> = new Map();

export function CanvasDocument({
  definition,
  actionRuntime,
  layoutRuntime,
  planRuntime,
  designAssetRuntime,
  designFontRuntime,
  designRunRuntime,
  videoRuntime,
  mapTileRuntime,
  documentEditRuntime,
  agentEditing,
  inlineStudio = false,
  compactStudio = false,
  previewStress,
  onAttachElement,
  onQuickExport,
  choiceRuntime,
  whiteboardRuntime,
  comments,
  pinToHome,
  placement = "document",
}: CanvasDocumentProps) {
  // Action blocks are collected out of the inline flow into one panel so the
  // document reads as content and every offered action sits under a single
  // labeled group, rather than a heading repeating per block.
  const actions: ReadonlyArray<CanvasActionBlock> = definition.blocks.filter(
    (block): block is CanvasActionBlock => block.kind === "action",
  );
  const content = definition.blocks.filter((block) => block.kind !== "action");
  // The block a grip is dragging, and where it would land: view state only.
  const [drag, setDrag] = useState<
    | {
        readonly blockId: string;
        readonly over?: { readonly blockId: string; readonly place: CanvasBlockPlace };
      }
    | undefined
  >(undefined);
  const isInlineVisual =
    placement === "thread" &&
    definition.blocks.length === 1 &&
    definition.blocks[0]?.kind === "design" &&
    definition.blocks[0].size === "document" &&
    String(definition.blocks[0].blockId) === "inline-visual";
  const designSystemStyle = canvasDesignSystemStyle(definition.designSystem);
  const lookScheme = canvasLookScheme(definition.designSystem);
  // Figure numbers and footnotes are the document's, counted in reading order
  // by the same functions every export asks.
  const prose = useMemo(() => canvasDocumentProse(definition.blocks), [definition.blocks]);
  const pageCss = canvasPrintPageCss(definition.document);
  // What comments add to a block: its marker in the margin and the marks
  // people drew on it.
  const commentMarks = (block: CanvasDefinition["blocks"][number], card = false) =>
    comments === undefined ? null : (
      <>
        {(comments.marks?.get(String(block.blockId)) ?? []).map((item) => (
          <BlockMark item={item} key={item.key} />
        ))}
        <CardControl card={card} control="comment">
          <CommentMarker
            count={comments.openCounts.get(String(block.blockId)) ?? 0}
            label={comments.names?.get(String(block.blockId)) ?? canvasBlockLabel(block)}
            onOpen={() => comments.onOpen(String(block.blockId))}
          />
        </CardControl>
      </>
    );
  // While the person edits, each block that reads at the top level has a grip
  // in the left margin: dragged, it moves the block above or below the one it
  // is dropped on; opened, it moves the block a step at a time. Blocks a
  // dashboard, a group, a deck, or a flow places move with their placer.
  const topLevel = canvasReadingOrder(content);
  const topLevelIds = topLevel.map((item) => String(readingItemBlock(item).blockId));
  const moveBlockTo = documentEditRuntime?.onMoveBlockTo;
  const reorder =
    moveBlockTo !== undefined && placement === "document" && !inlineStudio && topLevelIds.length > 1
      ? moveBlockTo
      : undefined;
  const reorderProps = (blockId: string) => {
    if (reorder === undefined) return {};
    return {
      "data-drop": drag?.over?.blockId === blockId ? drag.over.place : undefined,
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (drag === undefined || drag.blockId === blockId) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        const box = event.currentTarget.getBoundingClientRect();
        const place: CanvasBlockPlace =
          event.clientY < box.top + box.height / 2 ? "before" : "after";
        if (drag.over?.blockId !== blockId || drag.over.place !== place) {
          setDrag({ blockId: drag.blockId, over: { blockId, place } });
        }
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        if (drag === undefined || drag.blockId === blockId) return;
        event.preventDefault();
        reorder(drag.blockId, blockId, drag.over?.blockId === blockId ? drag.over.place : "after");
        setDrag(undefined);
      },
    };
  };
  const grip = (block: CanvasDefinition["blocks"][number]) => {
    if (reorder === undefined) return null;
    const blockId = String(block.blockId);
    const step = (direction: "up" | "down") => {
      const move = canvasBlockStep(topLevelIds, blockId, direction);
      if (move === undefined) return undefined;
      return () => {
        reorder(blockId, move.targetBlockId, move.place);
        // A block that leaves a row of metrics is drawn anew, so the grip the
        // keyboard was on is found again by its block.
        requestAnimationFrame(() => {
          for (const found of document.querySelectorAll<HTMLElement>("[data-grip-for]")) {
            if (found.dataset["gripFor"] === blockId) found.focus();
          }
        });
      };
    };
    const label = canvasBlockLabel(block);
    const tools = BLOCK_TOOLS_WORDS[block.kind];
    return (
      <CanvasBlockGrip
        blockId={blockId}
        label={label}
        onDragEnd={() => setDrag(undefined)}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", label);
          setDrag({ blockId });
        }}
        onMoveDown={step("down")}
        onMoveUp={step("up")}
        {...(tools === undefined
          ? {}
          : {
              tools: {
                label: tools,
                // The menu gives focus back to its grip as it closes; the tools
                // are drawn for as long as one of them has it.
                onOpen: () => requestAnimationFrame(() => focusBlockTools(blockId)),
              },
            })}
      />
    );
  };
  // A metric is a card wherever it stands; a dashboard makes one of any block.
  const blockSection = (
    block: CanvasDefinition["blocks"][number],
    top = false,
    card = block.kind === "metric",
  ) => {
    const figure = prose.figures.get(String(block.blockId));
    const captionId = `${canvasBlockAnchorId(String(block.blockId))}-caption`;
    return (
      <section
        key={block.blockId}
        id={canvasBlockAnchorId(String(block.blockId))}
        className={figure === undefined ? "canvas-block" : "canvas-block canvas-block--figure"}
        data-block-id={block.blockId}
        data-block-kind={block.kind}
        data-title-repeats={blockTitleRepeats(block, definition) ? "true" : undefined}
        {...(figure === undefined ? {} : { "aria-describedby": captionId })}
        {...(top ? reorderProps(String(block.blockId)) : {})}
      >
        {top && reorder !== undefined ? (
          <CardControl card={card} control="grip">
            {grip(block)}
          </CardControl>
        ) : null}
        <CanvasBlockRenderer
          block={block}
          allBlocks={definition.blocks}
          {...(layoutRuntime === undefined ? {} : { layoutRuntime })}
          {...(planRuntime === undefined ? {} : { planRuntime })}
          {...(actionRuntime === undefined ? {} : { actionRuntime })}
          {...(designAssetRuntime === undefined ? {} : { designAssetRuntime })}
          {...(designFontRuntime === undefined ? {} : { designFontRuntime })}
          {...(designRunRuntime === undefined ? {} : { designRunRuntime })}
          {...(videoRuntime === undefined ? {} : { videoRuntime })}
          {...(mapTileRuntime === undefined ? {} : { mapTileRuntime })}
          {...(documentEditRuntime === undefined ? {} : { documentEditRuntime })}
          {...(agentEditing === undefined ? {} : { agentEditing })}
          {...(inlineStudio ? { inlineStudio: true } : {})}
          {...(compactStudio ? { compactStudio: true } : {})}
          {...(isInlineVisual ? { inlineVisual: true } : {})}
          {...(previewStress === undefined ? {} : { previewStress })}
          {...(onAttachElement === undefined ? {} : { onAttachElement })}
          {...(onQuickExport === undefined ? {} : { onQuickExport })}
          {...(choiceRuntime === undefined ? {} : { choiceRuntime })}
          {...(whiteboardRuntime === undefined ? {} : { whiteboardRuntime })}
          placement={placement}
          {...(comments === undefined || block.kind !== "table"
            ? {}
            : {
                rowComments: {
                  openCounts: comments.openRowCounts.get(String(block.blockId)) ?? NO_ROW_COMMENTS,
                  onOpen: (rowId: string) => comments.onOpen(String(block.blockId), rowId),
                },
              })}
          {...(comments === undefined || block.kind !== "mockup"
            ? {}
            : {
                nodeComments: {
                  openCounts: comments.openNodeCounts.get(String(block.blockId)) ?? NO_ROW_COMMENTS,
                  onOpen: () => comments.onOpen(String(block.blockId)),
                },
              })}
        />
        {figure === undefined ? null : (
          <p className="canvas-figure-caption" id={captionId}>
            <span className="canvas-figure-caption__label">{figure.label}.</span>{" "}
            {canvasResolveCrossReferences(figure.caption, prose.figures, (label) => label)}
          </p>
        )}
        {commentMarks(block, card)}
        {pinToHome !== undefined && placement === "document" && isHomePinnableCanvasBlock(block) ? (
          <CardControl card={card} control="pin">
            <PinToHomeButton
              block={block}
              onPin={() => pinToHome.onPin(block)}
              pinned={pinToHome.isPinned(block.blockId)}
            />
          </CardControl>
        ) : null}
      </section>
    );
  };

  const dashboardSection = (
    item: Extract<ReadingItem, { readonly kind: "dashboard" }>,
    top: boolean,
  ) => (
    <section
      key={item.dashboard.blockId}
      className="canvas-block"
      data-block-id={item.dashboard.blockId}
      data-block-kind="dashboard"
      data-title-repeats={blockTitleRepeats(item.dashboard, definition) ? "true" : undefined}
      {...(top ? reorderProps(String(item.dashboard.blockId)) : {})}
    >
      {top ? grip(item.dashboard) : null}
      <DashboardFilters blocks={definition.blocks} dashboard={item.dashboard}>
        {(filters) => (
          <DashboardBlock
            title={item.dashboard.title}
            columns={item.columns}
            cells={item.cells}
            cellKey={(block) => String(block.blockId)}
            cellKind={(block) => block.kind}
            renderCell={(block) => (
              <>
                {blockSection(block, false, true)}
                <DashboardFilterNote block={block} />
              </>
            )}
            toolbar={filters}
          />
        )}
      </DashboardFilters>
      {commentMarks(item.dashboard)}
    </section>
  );

  const flowSection = (item: Extract<ReadingItem, { readonly kind: "flow" }>, top: boolean) => (
    <section
      key={item.flow.blockId}
      className="canvas-block"
      data-block-id={item.flow.blockId}
      data-block-kind="flow"
      {...(top ? reorderProps(String(item.flow.blockId)) : {})}
    >
      {top ? grip(item.flow) : null}
      <FlowBoard
        block={item.flow}
        blocks={definition.blocks}
        {...(layoutRuntime === undefined ? {} : { layoutRuntime })}
        {...(designAssetRuntime === undefined ? {} : { designAssetRuntime })}
      />
      {commentMarks(item.flow)}
    </section>
  );

  const deckSection = (item: Extract<ReadingItem, { readonly kind: "deck" }>, top: boolean) => (
    <section
      key={item.deck.blockId}
      className="canvas-block"
      data-block-id={item.deck.blockId}
      data-block-kind="deck"
      data-title-repeats={blockTitleRepeats(item.deck, definition) ? "true" : undefined}
      {...(top ? reorderProps(String(item.deck.blockId)) : {})}
    >
      {top ? grip(item.deck) : null}
      <DeckBlock
        block={item.deck}
        blocks={definition.blocks}
        {...(blockTitleRepeats(item.deck, definition) ? { presentTitle: definition.title } : {})}
        {...(designSystemStyle === undefined ? {} : { designSystemStyle })}
        {...(designAssetRuntime === undefined ? {} : { designAssetRuntime })}
        {...(designRunRuntime === undefined ? {} : { designRunRuntime })}
      />
      {commentMarks(item.deck)}
    </section>
  );

  // A tab pane or a column draws its children through the same flow as the
  // document, so a dashboard in a pane is the same grid it is at the top.
  const flow = (items: ReadonlyArray<ReadingItem>, top = false): ReactNode =>
    runsOfMetrics(items).map((run) => {
      const first = run[0];
      if (first?.kind === "dashboard") return dashboardSection(first, top);
      if (first?.kind === "flow") return flowSection(first, top);
      if (first?.kind === "deck") return deckSection(first, top);
      if (first?.kind === "group") {
        // The group is a block a comment can anchor to, so it carries its own
        // marker just as a dashboard does; its children keep theirs.
        return (
          <section
            key={first.group.blockId}
            className="canvas-block canvas-block--group"
            data-block-id={first.group.blockId}
            data-block-kind={first.group.kind}
            {...(top ? reorderProps(String(first.group.blockId)) : {})}
          >
            {top ? grip(first.group) : null}
            <CanvasLayoutGroup
              block={first.group}
              renderSection={(index) => flow(first.sections[index] ?? [])}
            />
            {commentMarks(first.group)}
          </section>
        );
      }
      const sections = run.map((item) =>
        item.kind === "block" ? blockSection(item.block, top) : null,
      );
      return first?.kind === "block" && first.block.kind === "metric" ? (
        <div className="canvas-metrics" key={`metrics-${first.block.blockId}`}>
          {sections}
        </div>
      ) : (
        sections
      );
    });
  const showsContents = placement === "document" && canvasDocumentShowsContents(definition);
  return (
    <CanvasLookContext.Provider
      value={lookScheme === undefined ? undefined : definition.designSystem}
    >
      <CanvasDocumentProseContext.Provider value={prose}>
        <article
          className={
            inlineStudio
              ? "canvas-view canvas-view--studio"
              : placement === "thread"
                ? "canvas-view canvas-view--thread"
                : "canvas-view"
          }
          aria-label={definition.title}
          data-design-system={definition.designSystem?.name}
          data-look={lookScheme}
          data-cover={definition.document?.page?.cover === true ? "true" : undefined}
          style={designSystemStyle}
        >
          {pageCss === "" || placement !== "document" ? null : <style>{pageCss}</style>}
          {placement === "thread" || inlineStudio ? null : (
            <DocumentHeader definition={definition} />
          )}
          {showsContents ? <DocumentContents definition={definition} /> : null}
          <div className="canvas-view__body">
            {content.length === 0 && actions.length === 0 ? (
              <OctantEmpty
                message="Ask in its thread for what it should hold."
                title="Nothing in this artifact yet"
              />
            ) : (
              flow(topLevel, true)
            )}
          </div>
          <DocumentNotes prose={prose} />
          {actionRuntime !== undefined && actions.length > 0 ? (
            <CanvasActionPanel
              actions={actions}
              availability={actionRuntime.availability}
              onExecute={actionRuntime.onExecute}
              {...(actionRuntime.onCancel === undefined
                ? {}
                : { onCancel: actionRuntime.onCancel })}
            />
          ) : null}
        </article>
      </CanvasDocumentProseContext.Provider>
    </CanvasLookContext.Provider>
  );
}

/** A document's status wears the same badge a status block does. */
const DOCUMENT_STATUS_CLASS: Readonly<Record<CanvasStatusTone, string>> = {
  neutral: "badge",
  info: "badge badge-accent",
  success: "badge badge-ok",
  warning: "badge badge-warn",
  danger: "badge badge-danger",
};

/**
 * The document's title and the header under it: a subtitle, the byline and
 * date on one line, and a status badge. On paper with a cover it is the
 * cover, alone on the first page.
 */
function DocumentHeader({ definition }: { readonly definition: CanvasDefinition }) {
  const setup = definition.document;
  const meta = [
    setup?.byline,
    setup?.date === undefined ? undefined : canvasDocumentDateLabel(setup.date),
  ].filter((part): part is string => part !== undefined);
  return (
    <header className="canvas-view__header">
      <h1>{definition.title}</h1>
      {setup?.subtitle === undefined ? null : (
        <p className="canvas-view__subtitle">{setup.subtitle}</p>
      )}
      {meta.length === 0 && setup?.status === undefined ? null : (
        <p className="canvas-view__byline">
          {meta.length === 0 ? null : <span>{meta.join(" · ")}</span>}
          {setup?.status === undefined ? null : (
            <span className={`canvas-view__status ${DOCUMENT_STATUS_CLASS[setup.status.tone]}`}>
              {setup.status.label}
            </span>
          )}
        </p>
      )}
    </header>
  );
}

/** A contents list of the document's headings, each linked to its section. */
function DocumentContents({ definition }: { readonly definition: CanvasDefinition }) {
  const outline = canvasDocumentOutline(definition.blocks);
  return (
    <nav aria-label="Contents" className="canvas-view__contents">
      <h2 className="canvas-view__contents-title">Contents</h2>
      <ol>
        {outline.map((entry) => (
          <li data-level={entry.level} key={entry.blockId}>
            <a
              href={`#${canvasBlockAnchorId(entry.blockId)}`}
              onClick={(event) => {
                const root = event.currentTarget.closest(".canvas-view");
                const target = root?.querySelector(
                  `[id="${CSS.escape(canvasBlockAnchorId(entry.blockId))}"]`,
                );
                if (!(target instanceof HTMLElement)) return;
                event.preventDefault();
                target.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            >
              {entry.text}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** The document's footnotes, numbered across it, after its last block. */
function DocumentNotes({ prose }: { readonly prose: CanvasDocumentProse }) {
  if (prose.footnotes.notes.length === 0) return null;
  return (
    <section aria-label="Notes" className="canvas-view__notes">
      <h2 className="canvas-view__notes-title">Notes</h2>
      <ol>
        {prose.footnotes.notes.map((note) => (
          <li id={canvasFootnoteAnchorId(note.number)} key={note.number} value={note.number}>
            <Markdown
              body={canvasResolvedProse(note.blockId, note.text, prose)}
              className="thread-rich-text"
              documentFragments
              skipHtml
            />
          </li>
        ))}
      </ol>
    </section>
  );
}

type ReadingItem = CanvasReadingItem<CanvasDefinition["blocks"][number]>;

/** The block a reading item draws: the block itself, or the one that places others. */
function readingItemBlock(item: ReadingItem): CanvasDefinition["blocks"][number] {
  switch (item.kind) {
    case "block":
      return item.block;
    case "dashboard":
      return item.dashboard;
    case "flow":
      return item.flow;
    case "deck":
      return item.deck;
    case "group":
      return item.group;
  }
}

/**
 * The blocks whose data has tools of its own, drawn while the block is pointed
 * at or holds focus, and the words that lead to them from the block's menu.
 */
const BLOCK_TOOLS_WORDS: Partial<Record<CanvasDefinition["blocks"][number]["kind"], string>> = {
  chart: "Chart data",
  spreadsheet: "Formula bar and filter",
  table: "Filter, group and copy",
};

function focusBlockTools(blockId: string): void {
  document
    .getElementById(canvasBlockAnchorId(blockId))
    ?.querySelector<HTMLElement>(
      ".canvas-block__tools :is(input:not(:disabled), button:not(:disabled), summary)",
    )
    ?.focus();
}

/**
 * Whether a block's own title only repeats the document's name: the same
 * words, or the same words and one more that says what the document is
 * ("Launch review" in "Launch review deck"). The card or tab already names
 * the document, so the block's header leaves its title out and a name shows
 * once.
 */
export function blockTitleRepeats(
  block: CanvasDefinition["blocks"][number],
  definition: Pick<CanvasDefinition, "title">,
): boolean {
  if (!("title" in block) || typeof block.title !== "string") return false;
  const own = block.title.trim().toLocaleLowerCase();
  const name = definition.title.trim().toLocaleLowerCase();
  if (own.length === 0) return false;
  if (own === name) return true;
  return name.startsWith(`${own} `) && !/\s/.test(name.slice(own.length + 1).trim());
}

/**
 * The document in reading order, with each run of consecutive metrics
 * gathered so they sit side by side as tiles instead of one number per line.
 * A dashboard is its own run; the metrics it places are tiles in its grid.
 */
function runsOfMetrics(
  items: ReadonlyArray<ReadingItem>,
): ReadonlyArray<ReadonlyArray<ReadingItem>> {
  const runs: Array<Array<ReadingItem>> = [];
  for (const item of items) {
    const last = runs.at(-1)?.[0];
    const isMetric = item.kind === "block" && item.block.kind === "metric";
    if (isMetric && last?.kind === "block" && last.block.kind === "metric") runs.at(-1)?.push(item);
    else runs.push([item]);
  }
  return runs;
}

/**
 * A mark over its block. It is hidden from assistive technology because the
 * comment it belongs to is already counted on the block's marker and read in
 * the drawer; the mark only shows a sighted reader where it sits.
 */
function BlockMark({ item }: { readonly item: CanvasBlockMark }) {
  const { mark } = item;
  const draft = item.draft === true ? "true" : "false";
  if (mark.kind === "stroke") {
    return (
      <svg
        aria-hidden="true"
        className="canvas-block__stroke"
        data-draft={draft}
        preserveAspectRatio="none"
        viewBox="0 0 100 100"
      >
        <polyline
          points={mark.points.map((point) => `${String(point.x)},${String(point.y)}`).join(" ")}
        />
      </svg>
    );
  }
  if (mark.kind === "note") {
    return (
      <span
        aria-hidden="true"
        className="canvas-block__note"
        data-draft={draft}
        style={{ left: `${String(mark.x)}%`, top: `${String(mark.y)}%` }}
      >
        {item.text === undefined ? null : (
          <span className="canvas-block__note-text">{item.text}</span>
        )}
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="canvas-block__area"
      data-draft={draft}
      style={{
        left: `${String(mark.x)}%`,
        top: `${String(mark.y)}%`,
        width: `${String(mark.width)}%`,
        height: `${String(mark.height)}%`,
      }}
    />
  );
}

/**
 * The ground a block's control stands on where the block is a card. A card
 * has no margin of its own, so its controls stand across its top edge.
 */
function CardControl(props: {
  readonly card: boolean;
  readonly control: "comment" | "grip" | "pin";
  readonly children: ReactNode;
}) {
  return props.card ? (
    <span className="canvas-block__card-control" data-control={props.control}>
      {props.children}
    </span>
  ) : (
    props.children
  );
}

function PinToHomeButton(props: {
  readonly block: CanvasBlock;
  readonly pinned: boolean;
  readonly onPin: () => void;
}) {
  const label = canvasBlockLabel(props.block);
  return (
    <OctantButton
      aria-label={props.pinned ? `Pinned ${label} to Home` : `Pin ${label} to Home`}
      className="canvas-block__pin-home"
      data-pinned={props.pinned ? "true" : "false"}
      onClick={props.onPin}
      size="icon"
      title={props.pinned ? "Pinned to Home" : "Pin to Home"}
      type="button"
      variant="ghost"
    >
      <Pin aria-hidden="true" size={16} />
      <span className="sr-only">{props.pinned ? "Pinned to Home" : "Pin to Home"}</span>
    </OctantButton>
  );
}

function CommentMarker(props: {
  readonly count: number;
  readonly label: string;
  readonly onOpen: () => void;
}) {
  return (
    <OctantButton
      aria-label={
        props.count === 0
          ? `Comment on ${props.label}`
          : `${String(props.count)} open ${props.count === 1 ? "comment" : "comments"} on ${props.label}`
      }
      className="canvas-block__comment-marker"
      data-has-comments={props.count === 0 ? "false" : "true"}
      onClick={props.onOpen}
      size={props.count === 0 ? "icon" : "default"}
      type="button"
      variant="ghost"
    >
      <MessageSquare aria-hidden="true" size={16} />
      {props.count === 0 ? null : <span>{props.count}</span>}
    </OctantButton>
  );
}
