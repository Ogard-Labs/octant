import type { CanvasBlock } from "@octant/contracts/canvas";
import { canvasResolvedProse } from "@octant/domain/canvas-document-policy";
import { createElement, useContext, useEffect, useRef, useState } from "react";
import { Markdown } from "../../markdown/Markdown";
import { CanvasDocumentProseContext } from "../canvasDocumentProseContext";
import { OctantInput } from "../../ui/base/OctantInput";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import { isSafeLinkHref } from "../canvasRuntime";

type Block = Extract<
  CanvasBlock,
  { readonly kind: "heading" | "rich-text" | "callout" | "link" | "divider" | "citation" }
>;

export interface CanvasDocumentEditRuntime {
  readonly onUpdateBlock: (block: CanvasBlock, coalesceKey?: string) => void;
  readonly onDeleteBlock?: (blockId: string) => void;
  readonly onMoveBlock?: (blockId: string, direction: "up" | "down") => void;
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
}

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
  const blockText =
    block.kind === "heading" || block.kind === "rich-text" || block.kind === "callout"
      ? block.text
      : "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(blockText);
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
    }
  }, [block.blockId, blockText]);

  const startEditing = () => {
    lastCommittedTextRef.current = blockText;
    setDraft(blockText);
    setEditing(true);
  };

  const finishEditing = () => {
    lastCommittedTextRef.current = blockText;
    setDraft(blockText);
    setEditing(false);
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
        return (
          <div className="canvas-block__rich-text-editor">
            <OctantTextarea
              aria-label={`Edit text block ${String(block.blockId)}`}
              autoFocus
              className="canvas-block__rich-text-input"
              onBlur={finishEditing}
              onChange={(event) => {
                const next = event.target.value;
                setDraft(next);
                if (next.trim().length === 0) return;
                lastCommittedTextRef.current = next;
                editRuntime.onUpdateBlock(
                  { ...block, text: next },
                  `rich-text:${String(block.blockId)}`,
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
              rows={Math.max(3, Math.min(14, draft.split("\n").length + 1))}
              value={draft}
            />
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
                <Markdown body={message.text} className="chat-rich-text" />
              </div>
            ))}
          </div>
        );
      }
      return (
        <div
          className="canvas-block__rich-text"
          onDoubleClick={editRuntime === undefined ? undefined : startEditing}
        >
          {/* The transcript's prose recipe, so a Canvas made from a
              conversation keeps its lists, tables and heading scale. */}
          <Markdown
            body={shownText}
            className="chat-rich-text"
            documentFragments={prose !== undefined}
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
            className="chat-rich-text"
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
