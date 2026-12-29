import { useFileDisplay } from "../privacy/displayMask";
import "../styles/rendered-file-preview.css";
import type { PreviewableImageMediaType } from "@octant/contracts";
import { useMemo, useState, type ReactNode } from "react";
import { pathBasename } from "../lib/fileName";
import { Markdown } from "../markdown/Markdown";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import {
  imageDataUrl,
  sandboxedHtmlSrcDoc,
  svgDataUrl,
  type PreviewableTextFileKind,
} from "./renderedFileKind";

export type FileViewMode = "preview" | "source";

/**
 * Compact segmented control switching a previewable file between rendered
 * Preview and raw Source without dialogs or extra chrome.
 */
export function RenderedFileModeToggle(props: {
  readonly mode: FileViewMode;
  readonly onChange: (mode: FileViewMode) => void;
}): ReactNode {
  return (
    <OctantToggleGroup<FileViewMode>
      aria-label="File view mode"
      className="rendered-file-mode-toggle"
      onValueChange={(values) => {
        const next = values[0];
        if (next !== undefined) props.onChange(next);
      }}
      value={[props.mode]}
    >
      <OctantToggleGroupItem value="preview">Preview</OctantToggleGroupItem>
      <OctantToggleGroupItem value="source">Source</OctantToggleGroupItem>
    </OctantToggleGroup>
  );
}

/** Renders Markdown content with Octant's shared Markdown component. */
export function RenderedMarkdownPreview(props: {
  readonly text: string;
  readonly emptyMessage?: string;
}): ReactNode {
  const display = useFileDisplay();
  return (
    <div
      className="rendered-file-preview rendered-file-preview--markdown"
      data-testid="rendered-file-preview-markdown"
    >
      {props.text.trim() === "" ? (
        <p className="rendered-file-preview__empty" role="status">
          {display.text(props.emptyMessage ?? "Nothing to preview.")}
        </p>
      ) : (
        // Set as a reply is, which spaces the same kind of text.
        <Markdown
          className="thread-rich-text"
          body={display.lines(props.text)}
          omitLinkTargets={display.enabled}
          still={display.enabled}
        />
      )}
    </div>
  );
}

/**
 * Renders untrusted HTML inside a strictly sandboxed iframe (`sandbox=""` — no
 * scripts, no same-origin, no forms, no popups, no top navigation) with a
 * strict CSP meta tag blocking external network loads.
 */
export function RenderedHtmlPreview(props: {
  readonly html: string;
  readonly fileName: string;
}): ReactNode {
  const display = useFileDisplay();
  const srcDoc = useMemo(
    () => sandboxedHtmlSrcDoc(display.lines(props.html)),
    [display, props.html],
  );
  return (
    <div
      className="rendered-file-preview rendered-file-preview--html"
      data-testid="rendered-file-preview-html"
    >
      <iframe
        className="rendered-file-preview__iframe"
        referrerPolicy="no-referrer"
        sandbox=""
        srcDoc={srcDoc}
        title={`HTML preview of ${pathBasename(display.text(props.fileName))}`}
      />
    </div>
  );
}

/**
 * Renders SVG text via `<img src="data:image/svg+xml;base64,...">`, never via
 * inline SVG DOM or `dangerouslySetInnerHTML`, so scripts inside SVGs cannot run.
 */
export function RenderedSvgPreview(props: {
  readonly svg: string;
  readonly fileName: string;
}): ReactNode {
  const src = useMemo(
    () => (props.svg.trim() === "" ? undefined : svgDataUrl(props.svg)),
    [props.svg],
  );
  const display = useFileDisplay();
  const label = pathBasename(display.text(props.fileName));
  return (
    <div
      className="rendered-file-preview rendered-file-preview--image"
      data-testid="rendered-file-preview-svg"
    >
      {src === undefined ? (
        <p className="rendered-file-preview__empty" role="status">
          Nothing to preview.
        </p>
      ) : (
        <img alt={label} className="rendered-file-preview__image" src={src} />
      )}
    </div>
  );
}

/** Shared rendered preview for text-backed previewable files (Markdown, HTML, SVG). */
export function RenderedTextFilePreview(props: {
  readonly kind: PreviewableTextFileKind;
  readonly text: string;
  readonly fileName: string;
}): ReactNode {
  switch (props.kind) {
    case "markdown":
      return <RenderedMarkdownPreview text={props.text} />;
    case "html":
      return <RenderedHtmlPreview fileName={props.fileName} html={props.text} />;
    case "svg":
      return <RenderedSvgPreview fileName={props.fileName} svg={props.text} />;
  }
}

/**
 * Renders verified read-only image bytes in an `<img>` element using a safe
 * data URL constrained to the server's verified image media type.
 */
export function RenderedImagePreview(props: {
  readonly bytes: Uint8Array;
  readonly mediaType: PreviewableImageMediaType;
  readonly fileName: string;
  readonly byteLength?: number;
  readonly onOpenInDefaultApp?: () => Promise<void>;
}): ReactNode {
  const [opening, setOpening] = useState(false);
  const [failure, setFailure] = useState<string>();
  const src = useMemo(
    () => imageDataUrl(props.mediaType, props.bytes),
    [props.mediaType, props.bytes],
  );
  const display = useFileDisplay();
  const label = pathBasename(display.text(props.fileName));
  const size = props.byteLength ?? props.bytes.byteLength;

  const openInDefaultApp = async () => {
    if (props.onOpenInDefaultApp === undefined || opening) return;
    setFailure(undefined);
    setOpening(true);
    try {
      await props.onOpenInDefaultApp();
    } catch {
      setFailure("Octant could not open this file in its default app.");
    } finally {
      setOpening(false);
    }
  };

  return (
    <div
      className="rendered-file-preview rendered-file-preview--image"
      data-testid="rendered-file-preview-image"
    >
      <img alt={label} className="rendered-file-preview__image" src={src} />
      <div className="rendered-file-preview__meta">
        <span>
          {props.mediaType} · {size.toLocaleString("en")} bytes
        </span>
        {props.onOpenInDefaultApp === undefined ? null : (
          <OctantButton
            disabled={opening}
            onClick={() => void openInDefaultApp()}
            size="sm"
            type="button"
            variant="secondary"
          >
            {opening ? "Opening…" : "Open in default app"}
          </OctantButton>
        )}
      </div>
      {failure === undefined ? null : (
        <OctantAlert layout="row" tone="warning">
          {failure}
        </OctantAlert>
      )}
    </div>
  );
}
