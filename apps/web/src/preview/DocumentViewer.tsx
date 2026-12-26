import { OfficeEditButton } from "./OfficeEditor";
import { DocumentQuote, useDocumentQuoteAvailable } from "./DocumentQuote";
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import type { PreviewChunk, PreviewManifest } from "@octant/contracts/previews";
import { useFileDisplay } from "../privacy/displayMask";
import { PreviewFidelityNotice } from "./PreviewFidelityNotice";
import { buildDocumentViewModel, type DocumentViewModel } from "./previewChunkModel";

type Block = DocumentViewModel["blocks"][number];
const headings = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;

function renderList(
  list: Extract<Block, { kind: "list" }>,
  selected: number | undefined,
  parentLevel = 0,
): ReactNode {
  const List = list.ordered ? "ol" : "ul";
  return (
    <List
      key={list.index}
      start={list.items[0]?.marker?.value}
      style={{ paddingInlineStart: `calc(${list.level - parentLevel} * var(--oct-space-4))` }}
    >
      {list.items.map(({ index, text, marker, children }) => (
        <li
          key={index}
          aria-level={list.level + 1}
          value={marker?.value}
          style={
            marker
              ? ({
                  listStyleType: marker.format,
                  "--word-list-format": marker.format,
                } as CSSProperties)
              : undefined
          }
          data-punctuation={marker?.punctuation === "." ? undefined : marker?.punctuation}
        >
          <span {...paragraphProps(index, selected)}>{text || "\u00a0"}</span>
          {children.map((child) => renderList(child, selected, list.level))}
        </li>
      ))}
    </List>
  );
}

function paragraphProps(index: number, selected: number | undefined) {
  return { "data-paragraph": index, "data-selected": selected === index ? "true" : undefined };
}

function renderBlock(block: Block, selected: number | undefined) {
  if (block.kind === "list") return renderList(block, selected);
  if (block.kind === "table") {
    const label = `Table ${block.table}`;
    return (
      <div
        key={block.index}
        className="table-scroll"
        role="region"
        aria-label={`${label} contents`}
        tabIndex={0}
      >
        <table className="ds-table" aria-label={label}>
          <tbody>
            {block.rows.map(({ row, cells, header }) => {
              const Cell = header ? "th" : "td";
              return (
                <tr key={row}>
                  {cells.map(({ column, paragraphs }) => (
                    <Cell key={column} scope={header ? "col" : undefined}>
                      {paragraphs.map(({ index, text }) => (
                        <p key={index} {...paragraphProps(index, selected)}>
                          {text || "\u00a0"}
                        </p>
                      ))}
                    </Cell>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }
  if (block.level && block.text) {
    const Heading = headings[block.level - 1];
    return Heading ? (
      <Heading key={block.index} {...paragraphProps(block.index, selected)}>
        {block.text}
      </Heading>
    ) : (
      <div
        key={block.index}
        {...paragraphProps(block.index, selected)}
        role="heading"
        aria-level={block.level}
      >
        {block.text}
      </div>
    );
  }
  return (
    <p key={block.index} {...paragraphProps(block.index, selected)}>
      {block.text || "\u00a0"}
    </p>
  );
}

/** Read-only DOCX body. Only host-provided roles change the markup. */
export function DocumentViewer(props: {
  readonly manifest: PreviewManifest;
  readonly chunks: ReadonlyArray<PreviewChunk>;
}) {
  const display = useFileDisplay();
  const title = display.text(props.manifest.target.displayName);
  const model = useMemo(
    () => buildDocumentViewModel(props.chunks, display),
    [props.chunks, display],
  );

  const enabled = useDocumentQuoteAvailable();
  const [chosen, choose] = useState(0);
  const paragraphs = model.selectable;
  const current = Math.max(
    0,
    paragraphs.findIndex((entry) => entry.index === chosen),
  );
  const selected = enabled ? paragraphs[current] : undefined;
  if (model.blocks.length === 0) {
    return (
      <section className="preview-viewer" aria-label="Document preview">
        <PreviewFidelityNotice fidelity={props.manifest.fidelity} />
        <div className="preview-empty" role="status">
          No document text extracted.
        </div>
      </section>
    );
  }

  return (
    <section className="preview-viewer" aria-label="Document preview">
      <PreviewFidelityNotice fidelity={props.manifest.fidelity} />
      <div className="preview-viewer__chrome">
        <h2 className="preview-viewer__title" title={title}>
          {title}
        </h2>
        <div className="preview-viewer__meta">
          <span>
            {model.paragraphCount} {model.paragraphCount === 1 ? "paragraph" : "paragraphs"}
          </span>
        </div>
        {selected && (
          <OfficeEditButton
            manifest={props.manifest}
            selection={{ kind: "document", index: selected.index, text: selected.text }}
          />
        )}
        {selected && (
          <DocumentQuote
            manifest={props.manifest}
            region={{ kind: "document", blockIndex: selected.index }}
            label={`paragraph ${selected.index + 1}`}
            text={selected.text}
          />
        )}
      </div>
      <div className="preview-viewer__body">
        <article
          className="preview-document"
          tabIndex={selected ? 0 : undefined}
          aria-label={selected ? "Document paragraphs" : undefined}
          aria-description={
            selected
              ? `Paragraph ${selected.index + 1}. Use Up or Down to select a paragraph, then Shift+Tab to quote it.`
              : undefined
          }
          aria-keyshortcuts={selected ? "ArrowUp ArrowDown" : undefined}
          onClick={(event) => {
            if (!selected || !(event.target instanceof Element)) return;
            const paragraph = event.target.closest<HTMLElement>("[data-paragraph]");
            if (paragraph?.textContent?.trim()) choose(Number(paragraph.dataset.paragraph));
          }}
          onKeyDown={(event) => {
            if (
              !selected ||
              event.currentTarget !== event.target ||
              event.shiftKey ||
              (event.key !== "ArrowUp" && event.key !== "ArrowDown")
            )
              return;
            event.preventDefault();
            const next = paragraphs[current + (event.key === "ArrowDown" ? 1 : -1)];
            if (!next) return;
            choose(next.index);
            event.currentTarget
              .querySelector<HTMLElement>(`[data-paragraph="${next.index}"]`)
              ?.scrollIntoView?.({ block: "nearest" });
          }}
        >
          {model.blocks.map((block) => renderBlock(block, selected?.index))}
        </article>
      </div>
    </section>
  );
}
