import type { CodeClient } from "@octant/client-runtime/code-client";
import type { CodeCitedFileResult } from "@octant/contracts";
import { useEffect, useMemo, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { MonacoEditorAdapter } from "./MonacoEditorAdapter";
import { editorLanguageFor } from "./useCodeEditorFile";

export type HostFileAnswer = Extract<
  CodeCitedFileResult,
  { readonly status: "host-file" | "host-read-only" }
>;

type LoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly text: string }
  | { readonly kind: "unavailable" };

/**
 * A file a reply cited from outside the thread's checkout, shown read-only by
 * its full path. Nothing here edits, saves or hands the file to the agent:
 * the host opened it only for the person to read.
 */
export function HostFileView(props: {
  readonly file: HostFileAnswer;
  readonly client: Pick<CodeClient, "content">;
  readonly revealAt?: { readonly line: number; readonly column?: number };
}) {
  const { file, client } = props;
  const [load, setLoad] = useState<LoadState>({ kind: "loading" });
  const contentId = file.status === "host-file" ? file.content.contentId : undefined;
  useEffect(() => {
    if (contentId === undefined) return;
    let current = true;
    setLoad({ kind: "loading" });
    client
      .content(contentId)
      .then((bytes) => {
        if (current) setLoad({ kind: "ready", text: new TextDecoder().decode(bytes) });
      })
      .catch(() => {
        if (current) setLoad({ kind: "unavailable" });
      });
    return () => {
      current = false;
    };
  }, [client, contentId]);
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
        {file.path
          .split("/")
          .filter((part) => part !== "")
          .map((part, index) => (
            <span key={index}>
              {index > 0 ? <span aria-hidden="true"> / </span> : null}
              {part}
            </span>
          ))}
      </span>
      <span className="code-editor-pane__crumb-note">Outside this checkout · read only</span>
    </nav>
  );

  if (file.status === "host-read-only") {
    return (
      <section aria-label={`Read-only file ${file.path}`} className="code-editor-pane">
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
  return (
    <section aria-label={`File ${file.path}`} className="code-editor-pane">
      {crumbs}
      {load.kind === "loading" ? <p role="status">Loading file…</p> : null}
      {load.kind === "unavailable" ? (
        <OctantAlert tone="warning">
          The file's content is unavailable. Reconnect and open it again.
        </OctantAlert>
      ) : null}
      {load.kind === "ready" ? (
        <MonacoEditorAdapter
          // "Editor for" is what the pane's stylesheet sizes the editor by.
          ariaLabel={`Editor for ${file.path}, read only`}
          language={editorLanguageFor(file.path)}
          // The editor takes only Octant's own schemes; `octant-text` is the
          // one for text no checkout owns, as a preview's source is.
          modelUri={`octant-text:/host-file${encodeURI(file.path)}`}
          onChange={ignoreEdit}
          readOnly
          {...(reveal === undefined ? {} : { reveal })}
          toolbar={false}
          value={load.text}
        />
      ) : null}
    </section>
  );
}

function ignoreEdit(): void {}
