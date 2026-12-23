import { useMemo, type ReactNode } from "react";
import type { PreviewChunk, PreviewManifest } from "@octant/contracts/previews";
import { useFileDisplay } from "../privacy/displayMask";
import { PreviewFidelityNotice } from "./PreviewFidelityNotice";
import { buildDocumentViewModel, type DocumentViewModel } from "./previewChunkModel";

type Block = DocumentViewModel["blocks"][number];
const headings = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;

function renderList(list: Extract<Block, { kind: "list" }>): ReactNode {
  const List = list.ordered ? "ol" : "ul";
  return (
    <List key={list.index}>
      {list.items.map((item) => (
        <li key={item.index}>
          {item.text || "\u00a0"}
          {item.children.map(renderList)}
        </li>
      ))}
    </List>
  );
}

function renderBlock(block: Block) {
  if (block.kind === "list") return renderList(block);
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
                        <p key={index}>{text || "\u00a0"}</p>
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
      <Heading key={block.index}>{block.text}</Heading>
    ) : (
      <div key={block.index} role="heading" aria-level={block.level}>
        {block.text}
      </div>
    );
  }
  return <p key={block.index}>{block.text || "\u00a0"}</p>;
}

/** Read-only DOCX body. Only host-provided roles change the markup. */
export function DocumentViewer(props: {
  readonly manifest: PreviewManifest;
  readonly chunks: ReadonlyArray<PreviewChunk>;
}) {
  const title = useFileDisplay().text(props.manifest.target.displayName);
  const model = useMemo(() => buildDocumentViewModel(props.chunks), [props.chunks]);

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
      </div>
      <div className="preview-viewer__body">
        <article className="preview-document">{model.blocks.map(renderBlock)}</article>
      </div>
    </section>
  );
}
