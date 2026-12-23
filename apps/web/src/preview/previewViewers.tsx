import { useFileDisplay } from "../privacy/displayMask";
import "../styles/preview.css";
import type { ReactNode } from "react";
import type { PreviewChunk, PreviewKind } from "@octant/contracts/previews";
import { Markdown } from "../markdown/Markdown";
import { RenderedHtmlPreview, RenderedSvgPreview } from "./RenderedFilePreview";
import { previewableTextFileKind } from "./renderedFileKind";

/**
 * Closed viewer registry. Only text, markdown, and image kinds have native
 * viewers in this slice. Every other kind surfaces an honest `unsupported`
 * state through the shell rather than falling back to a generic renderer that
 * might leak host paths or attempt a network load. The registry is closed
 * (not extensible at runtime) so a malformed manifest kind can never select
 * an unvetted viewer.
 */
export type PreviewViewerKind = "text" | "markdown" | "image";

export interface PreviewViewerProps {
  readonly chunks: ReadonlyArray<PreviewChunk>;
  readonly fileName?: string;
  readonly message?: string;
}

export interface PreviewViewerEntry {
  readonly kind: PreviewViewerKind;
  readonly render: (props: PreviewViewerProps) => ReactNode;
}

const VIEWERS: ReadonlyArray<PreviewViewerEntry> = [
  { kind: "text", render: renderText },
  { kind: "markdown", render: renderMarkdown },
  { kind: "image", render: renderImage },
];

export function selectPreviewViewer(kind: PreviewKind): PreviewViewerEntry | undefined {
  return VIEWERS.find((viewer) => viewer.kind === kind);
}

function renderText(props: PreviewViewerProps): ReactNode {
  const text = collectText(props.chunks);
  const previewKind =
    props.fileName === undefined ? undefined : previewableTextFileKind(props.fileName);
  if (previewKind === "html" && props.fileName !== undefined) {
    return <RenderedHtmlPreview fileName={props.fileName} html={text} />;
  }
  if (previewKind === "svg" && props.fileName !== undefined) {
    return <RenderedSvgPreview fileName={props.fileName} svg={text} />;
  }
  return <PreviewTextBody message={props.message} text={text} />;
}

function renderMarkdown(props: PreviewViewerProps): ReactNode {
  return <PreviewMarkdownBody message={props.message} text={collectText(props.chunks)} />;
}

/**
 * The text viewer's body on its own, for text the renderer already holds (an
 * attachment's bytes) rather than a host preview's chunks.
 */
export function PreviewTextBody(props: {
  readonly text: string;
  readonly message?: string | undefined;
}): ReactNode {
  const display = useFileDisplay();
  return (
    <pre className="preview-viewer preview-viewer--text" data-testid="preview-viewer-text">
      {display.lines(props.text === "" ? (props.message ?? "Nothing to show.") : props.text)}
    </pre>
  );
}

/** The markdown viewer's body on its own, as {@link PreviewTextBody}. */
export function PreviewMarkdownBody(props: {
  readonly text: string;
  readonly message?: string | undefined;
}): ReactNode {
  const display = useFileDisplay();
  return (
    <div className="preview-viewer preview-viewer--markdown" data-testid="preview-viewer-markdown">
      {props.text === "" ? (
        <p role="status">{display.text(props.message ?? "Nothing to show.")}</p>
      ) : (
        <Markdown
          body={display.lines(props.text)}
          omitLinkTargets={display.enabled}
          still={display.enabled}
        />
      )}
    </div>
  );
}

function renderImage(props: PreviewViewerProps): ReactNode {
  return <PreviewImageBody {...props} />;
}

function PreviewImageBody(props: PreviewViewerProps) {
  const display = useFileDisplay();
  const dataUrl = collectImageDataUrl(props.chunks);
  if (dataUrl === undefined) {
    return (
      <p
        role="status"
        className="preview-viewer preview-viewer--image"
        data-testid="preview-viewer-image"
      >
        {display.text(props.message ?? "Image is unavailable.")}
      </p>
    );
  }
  return (
    // The data URL is constrained by the contract to data:image/...;base64,...
    // so this img never triggers a network or local-resource load.
    <img
      alt={display.text(props.fileName ?? props.message ?? "Preview image")}
      className="preview-viewer preview-viewer--image"
      data-testid="preview-viewer-image"
      src={dataUrl}
    />
  );
}

function collectText(chunks: ReadonlyArray<PreviewChunk>): string {
  return chunks
    .filter((chunk) => chunk.payload.kind === "text" || chunk.payload.kind === "markdown")
    .map((chunk) =>
      chunk.payload.kind === "text" || chunk.payload.kind === "markdown" ? chunk.payload.text : "",
    )
    .join("");
}

function collectImageDataUrl(chunks: ReadonlyArray<PreviewChunk>): string | undefined {
  for (const chunk of chunks) {
    if (chunk.payload.kind === "image") return chunk.payload.dataUrl;
  }
  return undefined;
}
