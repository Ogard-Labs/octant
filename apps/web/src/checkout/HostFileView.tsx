import { useFileDisplay } from "../privacy/displayMask";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { CodeCitedFileResult } from "@octant/contracts";
import { useEffect, useId, useMemo, useState } from "react";
import {
  RenderedFileModeToggle,
  RenderedImagePreview,
  RenderedTextFilePreview,
  type FileViewMode,
} from "../preview/RenderedFilePreview";
import { previewableTextFileKind } from "../preview/renderedFileKind";
import { OctantAlert } from "../ui/base/OctantAlert";
import { MonacoEditorAdapter } from "./MonacoEditorAdapter";
import { editorLanguageFor } from "./useCodeEditorFile";

export type HostFileAnswer = Extract<
  CodeCitedFileResult,
  { readonly status: "host-file" | "host-image" | "host-read-only" }
>;

type LoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready-text"; readonly text: string }
  | { readonly kind: "ready-bytes"; readonly bytes: Uint8Array }
  | { readonly kind: "unavailable" };

/**
 * A file a reply cited from outside a thread's bound folder (or from a Chat
 * reply), shown read-only by its full path. Nothing here edits, saves or hands
 * the file to the agent: the host opened it only for the person to read.
 */
export function HostFileView(props: {
  readonly file: HostFileAnswer;
  readonly client?: Pick<CheckoutThreadClient, "content">;
  readonly readContent?: (contentId: string) => Promise<Uint8Array>;
  /** Quiet note at the end of the breadcrumb row. */
  readonly locationNote?: string;
  readonly revealAt?: { readonly line: number; readonly column?: number };
}) {
  const { file, client, readContent } = props;
  const display = useFileDisplay();
  const path = display.text(file.path);
  const previewId = useId();
  const [load, setLoad] = useState<LoadState>({ kind: "loading" });
  const previewKind = file.status === "host-file" ? previewableTextFileKind(file.path) : undefined;
  const [viewMode, setViewMode] = useState<FileViewMode>(() =>
    previewKind !== undefined && props.revealAt === undefined ? "preview" : "source",
  );
  useEffect(() => {
    if (props.revealAt !== undefined) setViewMode("source");
  }, [props.revealAt]);

  const contentId =
    file.status === "host-file" || file.status === "host-image"
      ? file.content.contentId
      : undefined;
  const isImage = file.status === "host-image";
  useEffect(() => {
    if (contentId === undefined) return;
    const fetchContent =
      readContent !== undefined
        ? () => readContent(String(contentId))
        : client !== undefined
          ? () => client.content(contentId)
          : undefined;
    if (fetchContent === undefined) {
      setLoad({ kind: "unavailable" });
      return;
    }
    let current = true;
    setLoad({ kind: "loading" });
    fetchContent()
      .then((bytes) => {
        if (!current) return;
        if (isImage) {
          setLoad({ kind: "ready-bytes", bytes });
        } else {
          setLoad({ kind: "ready-text", text: new TextDecoder().decode(bytes) });
        }
      })
      .catch(() => {
        if (current) setLoad({ kind: "unavailable" });
      });
    return () => {
      current = false;
    };
  }, [client, readContent, contentId, isImage]);
  const revealAt = props.revealAt;
  const reveal = useMemo(() => {
    if (revealAt === undefined) return undefined;
    const column = revealAt.column ?? 1;
    return {
      range: {
        startLineNumber: revealAt.line,
        startColumn: column,
        endLineNumber: revealAt.line,
        endColumn: column,
      },
    };
  }, [revealAt]);

  const crumbs = (
    <nav aria-label="File location" className="code-editor-pane__crumbs">
      <span className="code-editor-pane__path">
        {path
          .split("/")
          .filter((part) => part !== "")
          .map((part, index) => (
            <span key={index}>
              {index > 0 ? <span aria-hidden="true"> / </span> : null}
              {part}
            </span>
          ))}
      </span>
      <span className="code-editor-pane__crumb-note">
        {display.text(props.locationNote ?? "Outside this checkout · read only")}
      </span>
      {previewKind === undefined ? null : (
        <RenderedFileModeToggle mode={viewMode} onChange={setViewMode} />
      )}
    </nav>
  );

  if (file.status === "host-read-only") {
    return (
      <section aria-label={`Read-only file ${path}`} className="code-editor-pane">
        {crumbs}
        <div className="code-editor-pane__readonly">
          <p>
            {file.reason === "binary"
              ? "Binary files are read-only."
              : "Files larger than 5 MiB are read-only."}
          </p>
          <p>{file.byteLength.toLocaleString("en")} bytes</p>
        </div>
      </section>
    );
  }
  if (file.status === "host-image") {
    return (
      <section aria-label={`Image ${path}`} className="code-editor-pane">
        {crumbs}
        {load.kind === "loading" ? <p role="status">Loading image…</p> : null}
        {load.kind === "unavailable" ? (
          <OctantAlert tone="warning">
            The image could not be loaded. Reconnect and open it again.
          </OctantAlert>
        ) : null}
        {load.kind === "ready-bytes" ? (
          <RenderedImagePreview
            byteLength={file.content.byteLength}
            bytes={load.bytes}
            fileName={file.path}
            mediaType={file.mediaType}
          />
        ) : null}
      </section>
    );
  }
  return (
    <section aria-label={`File ${path}`} className="code-editor-pane">
      {crumbs}
      {load.kind === "loading" ? <p role="status">Loading file…</p> : null}
      {load.kind === "unavailable" ? (
        <OctantAlert tone="warning">
          The file's content is unavailable. Reconnect and open it again.
        </OctantAlert>
      ) : null}
      {load.kind === "ready-text" ? (
        previewKind !== undefined && viewMode === "preview" ? (
          <RenderedTextFilePreview fileName={file.path} kind={previewKind} text={load.text} />
        ) : (
          <MonacoEditorAdapter
            // "Editor for" is what the pane's stylesheet sizes the editor by.
            ariaLabel={`Editor for ${path}, read only`}
            language={editorLanguageFor(file.path)}
            // The editor takes only Octant's own schemes; `octant-text` is the
            // one for text no checkout owns, as a preview's source is.
            key={display.enabled ? "masked" : "original"}
            modelUri={
              display.enabled
                ? `octant-text:/masked/${previewId}`
                : `octant-text:/host-file${encodeURI(file.path)}`
            }
            onChange={ignoreEdit}
            readOnly
            {...(reveal === undefined ? {} : { reveal })}
            toolbar={false}
            value={display.lines(load.text)}
          />
        )
      ) : null}
    </section>
  );
}

function ignoreEdit(): void {}
