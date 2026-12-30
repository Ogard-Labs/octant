import type { CanvasBlock } from "@octant/contracts/canvas";
import { canvasResolvedProse } from "@octant/domain/canvas-document-policy";
import { CANVAS_DOCUMENT_STARTER_TEXT } from "@octant/domain/canvas-quick-starts";
import { createElement, useContext, useEffect, useRef, useState } from "react";
import { lazyCanvasPart } from "../lazyCanvasPart";
import { Markdown } from "../../markdown/Markdown";
import { CanvasDocumentProseContext } from "../canvasDocumentProseContext";
import type {
  RichTextBlockInsert,
  RichTextChartSource,
  RichTextEditorProps,
  RichTextReferenceOption,
} from "../editor/RichTextEditor";
import { OctantInput } from "../../ui/base/OctantInput";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import { isSafeLinkHref } from "../canvasRuntime";
import { useCanvasStill } from "./canvasStill";

type Block = Extract<
  CanvasBlock,
  { readonly kind: "heading" | "rich-text" | "callout" | "link" | "divider" | "citation" }
>;

export interface CanvasDocumentEditRuntime {
  readonly onUpdateBlock: (block: CanvasBlock, coalesceKey?: string) => void;
  readonly onDeleteBlock?: (blockId: string) => void;
  readonly onMoveBlock?: (blockId: string, direction: "up" | "down") => void;
  /** Moves a block beside another, as a drag of its grip in the document drops it. */
  readonly onMoveBlockTo?: (
    blockId: string,
    targetBlockId: string,
    place: "before" | "after",
  ) => void;
  readonly canUndo?: boolean;
  readonly canRedo?: boolean;
  readonly onUndo?: () => void;
  readonly onRedo?: () => void;
  readonly onSave?: () => void;
  readonly allowProjectFonts?: boolean;
  readonly staleConflict?: string;
  readonly errorMessage?: string;
  readonly statusMessage?: string;
  readonly onDiscardReload?: () => void;
  /** Adds a typed block after this one: what `/` in the text editor inserts. */
  readonly onInsertBlockAfter?: (blockId: string, kind: RichTextBlockInsert) => void;
  /** The Canvas's sheets `/` may chart, and the chart it adds after a text block. */
  readonly chartSources?: ReadonlyArray<RichTextChartSource>;
  readonly onInsertChartAfter?: (blockId: string, sourceId: string) => void;
  /** Opens the picture picker for an image block after this one. */
  readonly onPickImageAfter?: (blockId: string) => void;
  /** Adds a block a block made after it, such as the chart **Chart this** binds to a sheet. */
  readonly onAddBlockAfter?: (blockId: string, block: CanvasBlock) => void;
  /** What `@` in the text editor may name, as the host lists it for this window. */
  readonly searchReferences?: (
    query: string,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<RichTextReferenceOption>>;
}

/**
 * The Markdown itself, in a text box: how a person edits when they ask for the
 * source, and what stands in while the editor loads or if it cannot.
 */
function MarkdownSourceEditor(props: RichTextEditorProps & { readonly standIn?: boolean }) {
  const [draft, setDraft] = useState(props.text);
  return (
    <OctantTextarea
      aria-label={props.label}
      // Standing in while the editor loads, it neither takes focus nor ends
      // the edit when focus moves on to the editor.
      autoFocus={props.standIn !== true}
      className="canvas-block__rich-text-input"
      {...(props.standIn === true ? {} : { onBlur: props.onDone })}
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        if (next.trim().length === 0) return;
        props.onChange(next);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" || ((event.metaKey || event.ctrlKey) && event.key === "Enter")) {
          props.onDone();
        }
      }}
      rows={Math.max(3, Math.min(14, draft.split("\n").length + 1))}
      value={draft}
    />
  );
}

/** The document editor and its styles load when a person first edits text. */
const LazyRichTextEditor = lazyCanvasPart<RichTextEditorProps>(
  async () => (await import("../editor/RichTextEditor")).RichTextEditor,
  (props) => <MarkdownSourceEditor {...props} standIn />,
);

const headingLevel = (level: number): 1 | 2 | 3 | 4 | 5 | 6 => {
  if (level >= 1 && level <= 6) return level as 1 | 2 | 3 | 4 | 5 | 6;
  return 2;
};

/**
 * Toggles the Nth Markdown task list checkbox (`- [ ]` / `- [x]`) in a
 * `rich-text` block so people can check off items directly without switching
 * into raw Markdown editing mode.
 */
export function toggleMarkdownTaskCheckbox(text: string, taskIndex: number): string {
  let seen = 0;
  return text.replace(/^(\s*[-*+]\s+\[)([ xX])(\])/gm, (match, prefix, mark, suffix) => {
    const current = seen;
    seen += 1;
    if (current !== taskIndex) return match;
    return `${String(prefix)}${mark === " " ? "x" : " "}${String(suffix)}`;
  });
}

export interface TranscriptMessage {
  readonly speaker: "You" | "Assistant";
  readonly text: string;
}

/**
 * The messages of a conversation saved as a Canvas. Its blocks are written as
 * `thread-<n>`, each message as the speaker's word on a line of its own above
 * the message, messages a blank line apart. Markdown folds that line into the
 * first sentence ("You Why does…"), so the renderer reads the speaker back out
 * and draws it as a label. Any other block, or one that does not open on a
 * speaker's line, is ordinary Markdown and returns `undefined`.
 */
export function transcriptMessages(block: {
  readonly blockId: string;
  readonly text: string;
}): ReadonlyArray<TranscriptMessage> | undefined {
  if (!/^thread-\d+$/.test(block.blockId)) return undefined;
  if (!/^(You|Assistant)\n/.test(block.text)) return undefined;
  return block.text.split(/\n\n(?=(?:You|Assistant)\n)/).map((part) => {
    const lineEnd = part.indexOf("\n");
    return {
      speaker: part.slice(0, lineEnd) === "You" ? "You" : "Assistant",
      text: part.slice(lineEnd + 1),
    };
  });
}

export function TextBlocks({
  block,
  editRuntime,
}: {
  readonly block: Block;
  readonly editRuntime?: CanvasDocumentEditRuntime;
}) {
  // Still text (a slide) is drawn with no scroll stop in a table.
  const still = useCanvasStill();
  const blockText =
    block.kind === "heading" || block.kind === "rich-text" || block.kind === "callout"
      ? block.text
      : "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(blockText);
  // Text is edited in the document editor unless the person asks for the
  // Markdown; a change from elsewhere while it is open starts it again on the
  // new text.
  const [source, setSource] = useState(false);
  const [editorGeneration, setEditorGeneration] = useState(0);
  const prose = useContext(CanvasDocumentProseContext);
  // What the reader sees: references written as their numbers and footnote
  // calls raised, the notes themselves drawn at the end of the document. The
  // stored text, which editing shows, is unchanged.
  const shownText =
    prose === undefined || (block.kind !== "rich-text" && block.kind !== "callout")
      ? blockText
      : canvasResolvedProse(String(block.blockId), blockText, prose);
  const lastCommittedTextRef = useRef(blockText);
  const prevBlockIdRef = useRef(String(block.blockId));

  useEffect(() => {
    const nextId = String(block.blockId);
    if (nextId !== prevBlockIdRef.current) {
      prevBlockIdRef.current = nextId;
      lastCommittedTextRef.current = blockText;
      setEditing(false);
      setDraft(blockText);
      return;
    }
    if (blockText !== lastCommittedTextRef.current) {
      lastCommittedTextRef.current = blockText;
      setDraft(blockText);
      setEditorGeneration((generation) => generation + 1);
    }
  }, [block.blockId, blockText]);

  // A new document's line is a hint: the editor opens empty over it.
  const unwritten = block.kind === "rich-text" && blockText === CANVAS_DOCUMENT_STARTER_TEXT;

  const startEditing = () => {
    lastCommittedTextRef.current = blockText;
    setDraft(blockText);
    setEditing(true);
  };

  const finishEditing = () => {
    lastCommittedTextRef.current = blockText;
    setDraft(blockText);
    setEditing(false);
    setSource(false);
  };

  switch (block.kind) {
    case "heading": {
      if (editing && editRuntime !== undefined) {
        return (
          <OctantInput
            aria-label={`Edit heading ${block.text}`}
            autoFocus
            className="canvas-block__heading-input"
            onBlur={finishEditing}
            onChange={(event) => {
              const next = event.target.value;
              setDraft(next);
              if (next.trim().length === 0) return;
              lastCommittedTextRef.current = next;
              editRuntime.onUpdateBlock(
                { ...block, text: next },
                `heading:${String(block.blockId)}`,
              );
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === "Escape") finishEditing();
            }}
            type="text"
            value={draft}
          />
        );
      }
      return createElement(
        `h${headingLevel(block.level)}`,
        {
          className: "canvas-block__heading",
          "aria-level": block.level,
          onDoubleClick: editRuntime === undefined ? undefined : startEditing,
        },
        block.text,
      );
    }
    case "rich-text": {
      if (editing && editRuntime !== undefined) {
        const blockId = String(block.blockId);
        const insertAfter = editRuntime.onInsertBlockAfter;
        const chartAfter = editRuntime.onInsertChartAfter;
        const pickImageAfter = editRuntime.onPickImageAfter;
        const editorProps: RichTextEditorProps = {
          text: unwritten ? "" : lastCommittedTextRef.current,
          ...(unwritten ? { placeholder: CANVAS_DOCUMENT_STARTER_TEXT } : {}),
          label: `Edit text block ${blockId}`,
          askBlockId: block.blockId,
          onChange: (next) => {
            setDraft(next);
            lastCommittedTextRef.current = next;
            editRuntime.onUpdateBlock({ ...block, text: next }, `rich-text:${blockId}`);
          },
          onDone: finishEditing,
          ...(source ? {} : { onEditSource: () => setSource(true) }),
          ...(insertAfter === undefined
            ? {}
            : { onInsertBlock: (kind: RichTextBlockInsert) => insertAfter(blockId, kind) }),
          ...(editRuntime.searchReferences === undefined
            ? {}
            : { searchReferences: editRuntime.searchReferences }),
          ...(chartAfter === undefined || editRuntime.chartSources === undefined
            ? {}
            : {
                chartSources: editRuntime.chartSources,
                onInsertChart: (sourceId: string) => chartAfter(blockId, sourceId),
              }),
          ...(pickImageAfter === undefined ? {} : { onInsertImage: () => pickImageAfter(blockId) }),
        };
        return (
          <div className="canvas-block__rich-text-editor">
            {source ? (
              <MarkdownSourceEditor key={`source-${String(editorGeneration)}`} {...editorProps} />
            ) : (
              <LazyRichTextEditor key={`editor-${String(editorGeneration)}`} {...editorProps} />
            )}
          </div>
        );
      }
      const transcript = transcriptMessages({
        blockId: String(block.blockId),
        text: block.text,
      });
      if (transcript !== undefined) {
        return (
          <div
            className="canvas-block__rich-text"
            onDoubleClick={editRuntime === undefined ? undefined : startEditing}
          >
            {transcript.map((message, index) => (
              <div
                className="canvas-transcript-message"
                key={`${String(index)}-${message.speaker}`}
              >
                <p className="canvas-transcript-message__speaker">{message.speaker}</p>
                <Markdown body={message.text} className="thread-rich-text" still={still} />
              </div>
            ))}
          </div>
        );
      }
      return (
        <div
          className="canvas-block__rich-text"
          data-unwritten={unwritten && editRuntime !== undefined ? "true" : undefined}
          onClick={unwritten && editRuntime !== undefined ? startEditing : undefined}
          onDoubleClick={editRuntime === undefined ? undefined : startEditing}
        >
          {/* The transcript's prose recipe, so a Canvas made from a
              conversation keeps its lists, tables and heading scale. */}
          <Markdown
            body={shownText}
            className="thread-rich-text"
            documentFragments={prose !== undefined}
            still={still}
            {...(editRuntime === undefined
              ? {}
              : {
                  onToggleTaskCheckbox: (index) => {
                    editRuntime.onUpdateBlock({
                      ...block,
                      text: toggleMarkdownTaskCheckbox(block.text, index),
                    });
                  },
                })}
          />
        </div>
      );
    }
    case "callout": {
      if (editing && editRuntime !== undefined) {
        return (
          <aside
            role="note"
            className={`canvas-block__callout canvas-block__callout--${block.tone}`}
          >
            {block.title !== undefined ? (
              <strong className="canvas-block__callout-title">{block.title}</strong>
            ) : null}
            <OctantTextarea
              aria-label={`Edit callout ${String(block.blockId)}`}
              autoFocus
              className="canvas-block__callout-input"
              onBlur={finishEditing}
              onChange={(event) => {
                const next = event.target.value;
                setDraft(next);
                if (next.trim().length === 0) return;
                lastCommittedTextRef.current = next;
                editRuntime.onUpdateBlock(
                  { ...block, text: next },
                  `callout:${String(block.blockId)}`,
                );
              }}
              onKeyDown={(event) => {
                if (
                  event.key === "Escape" ||
                  ((event.metaKey || event.ctrlKey) && event.key === "Enter")
                ) {
                  finishEditing();
                }
              }}
              rows={3}
              value={draft}
            />
          </aside>
        );
      }
      return (
        <aside
          role="note"
          className={`canvas-block__callout canvas-block__callout--${block.tone}`}
          onDoubleClick={editRuntime === undefined ? undefined : startEditing}
        >
          {block.title !== undefined ? (
            <strong className="canvas-block__callout-title">{block.title}</strong>
          ) : null}
          <Markdown
            body={shownText}
            className="thread-rich-text"
            documentFragments={prose !== undefined}
            skipHtml
          />
        </aside>
      );
    }
    case "link":
      return isSafeLinkHref(block.href) ? (
        <a
          className="canvas-block__link"
          href={block.href}
          target="_blank"
          rel="noopener noreferrer"
        >
          {block.label}
        </a>
      ) : (
        <span className="canvas-block__link--unsafe">{block.label}</span>
      );
    case "divider":
      return <hr className="canvas-block__divider" />;
    case "citation":
      return (
        <figure className="canvas-block__citation">
          <blockquote>{block.quote}</blockquote>
          <figcaption>{block.label}</figcaption>
        </figure>
      );
  }
}
