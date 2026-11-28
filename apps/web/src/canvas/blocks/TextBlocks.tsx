import type { CanvasBlock } from "@octant/contracts/canvas";
import { createElement, useState } from "react";
import { Markdown } from "../../markdown/Markdown";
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

export function TextBlocks({
  block,
  editRuntime,
}: {
  readonly block: Block;
  readonly editRuntime?: CanvasDocumentEditRuntime;
}) {
  const [editing, setEditing] = useState(false);

  switch (block.kind) {
    case "heading": {
      if (editing && editRuntime !== undefined) {
        return (
          <OctantInput
            aria-label={`Edit heading ${block.text}`}
            autoFocus
            className="canvas-block__heading-input"
            onBlur={() => setEditing(false)}
            onChange={(event) => {
              const next = event.target.value;
              if (next.trim().length === 0) return;
              editRuntime.onUpdateBlock(
                { ...block, text: next },
                `heading:${String(block.blockId)}`,
              );
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === "Escape") setEditing(false);
            }}
            type="text"
            value={block.text}
          />
        );
      }
      return createElement(
        `h${headingLevel(block.level)}`,
        {
          className: "canvas-block__heading",
          "aria-level": block.level,
          onDoubleClick: editRuntime === undefined ? undefined : () => setEditing(true),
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
              onBlur={() => setEditing(false)}
              onChange={(event) => {
                const next = event.target.value;
                if (next.trim().length === 0) return;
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
                  setEditing(false);
                }
              }}
              rows={Math.max(3, Math.min(14, block.text.split("\n").length + 1))}
              value={block.text}
            />
          </div>
        );
      }
      return (
        <div
          className="canvas-block__rich-text"
          onClick={(event) => {
            if (editRuntime === undefined) return;
            const target = event.target;
            if (
              target instanceof HTMLInputElement &&
              target.type === "checkbox" &&
              target.closest(".canvas-block__rich-text") !== null
            ) {
              const checkboxes = Array.from(
                event.currentTarget.querySelectorAll('input[type="checkbox"]'),
              );
              const index = checkboxes.indexOf(target);
              if (index >= 0) {
                event.preventDefault();
                editRuntime.onUpdateBlock({
                  ...block,
                  text: toggleMarkdownTaskCheckbox(block.text, index),
                });
              }
            }
          }}
          onDoubleClick={editRuntime === undefined ? undefined : () => setEditing(true)}
        >
          <Markdown body={block.text} />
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
              onBlur={() => setEditing(false)}
              onChange={(event) => {
                const next = event.target.value;
                if (next.trim().length === 0) return;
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
                  setEditing(false);
                }
              }}
              rows={3}
              value={block.text}
            />
          </aside>
        );
      }
      return (
        <aside
          role="note"
          className={`canvas-block__callout canvas-block__callout--${block.tone}`}
          onDoubleClick={editRuntime === undefined ? undefined : () => setEditing(true)}
        >
          {block.title !== undefined ? (
            <strong className="canvas-block__callout-title">{block.title}</strong>
          ) : null}
          <Markdown body={block.text} skipHtml />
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
