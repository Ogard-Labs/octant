import "../styles/preview.css";
import { OctantIconButton } from "../ui/base/OctantButton";
import { Pencil } from "../ui/icons";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { ToolUnavailable, toolCannotOpen } from "./ToolUnavailable";
import { PaneBar } from "./PaneBar";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { CodeCheckoutId, CodeRelativePath } from "@octant/contracts/checkout-threads";
import { decodeCodeRelativePath } from "@octant/contracts/checkout-threads";
import { useEffect, useState } from "react";
import { useCodeFileChangeWatch, noticeTouches } from "../checkout/useCodeFileChangeWatch";
import { MiddleTruncatedText } from "../lib/MiddleTruncatedText";
import { Markdown } from "../markdown/Markdown";
import { useFileDisplay } from "../privacy/displayMask";

export interface DockDocumentToolProps {
  readonly client: Pick<CheckoutThreadClient, "openFile" | "content">;
  readonly threadId: ThreadId;
  readonly checkoutId?: CodeCheckoutId;
  /** Checkout-relative path of the document the thread wrote. */
  readonly path: string;
  readonly onOpenFile: (path: CodeRelativePath) => void;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
}

type DocumentLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly path: CodeRelativePath; readonly text: string }
  | { readonly kind: "unavailable"; readonly message: string };

const MARKDOWN_EXTENSIONS: ReadonlySet<string> = new Set(["md", "markdown", "mdx"]);

function isMarkdownPath(path: string): boolean {
  const dot = path.lastIndexOf(".");
  return dot !== -1 && MARKDOWN_EXTENSIONS.has(path.slice(dot + 1).toLowerCase());
}

/**
 * Reads the document a turn wrote, beside the transcript.
 *
 * The file is opened through the same host-authorized path the editor uses,
 * so the dock never receives a root path and a Plan-mode or unreadable file
 * is refused the same way. A rewrite reaches the tool through the checkout
 * watch; the person keeps reading the document as it grows.
 */
export function DockDocumentTool(props: DockDocumentToolProps) {
  const [load, setLoad] = useState<DocumentLoad>({ kind: "loading" });
  const [revision, setRevision] = useState(0);
  const { client, threadId, checkoutId, path } = props;
  const display = useFileDisplay();

  useCodeFileChangeWatch({
    enabled: checkoutId !== undefined,
    threadId,
    checkoutId,
    serverUrl: props.serverUrl,
    windowCapability: props.windowCapability,
    onChanged: (notice) => {
      if (noticeTouches(notice, path)) setRevision((current) => current + 1);
    },
  });

  useEffect(() => {
    let alive = true;
    if (checkoutId === undefined) {
      setLoad({ kind: "unavailable", message: "This thread has no checkout to read from." });
      return;
    }
    let relativePath: CodeRelativePath;
    try {
      relativePath = decodeCodeRelativePath(path);
    } catch {
      setLoad({ kind: "unavailable", message: "The document path could not be read." });
      return;
    }
    // A rewrite keeps the last text on screen until the new one arrives, so
    // the document does not flash to a spinner every time the agent saves.
    setLoad((current) => (current.kind === "ready" ? current : { kind: "loading" }));
    void client
      .openFile(threadId, checkoutId, relativePath)
      .then(async (result) => {
        if (result.status !== "editable") {
          return {
            kind: "unavailable" as const,
            message:
              result.status === "read-only"
                ? result.reason === "binary"
                  ? "This file is binary and cannot be shown as a document."
                  : "This file is too large to show here."
                : "The document is not available right now.",
          };
        }
        const bytes = await client.content(result.content.contentId);
        try {
          return {
            kind: "ready" as const,
            path: relativePath,
            text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
          };
        } catch {
          return {
            kind: "unavailable" as const,
            message: "This file is not plain text, so it cannot be shown.",
          };
        }
      })
      .catch(() => ({
        kind: "unavailable" as const,
        message: "The document could not be read.",
      }))
      .then((next) => {
        if (alive) setLoad(next);
      });
    return () => {
      alive = false;
    };
  }, [client, threadId, checkoutId, path, revision]);

  if (load.kind === "loading") {
    return <OctantEmpty state="loading" title="Loading document" />;
  }
  if (load.kind === "unavailable") {
    return (
      <ToolUnavailable reason={load.message} title={toolCannotOpen("document")} tool="document" />
    );
  }
  const shownPath = display.text(path);
  return (
    <article aria-label={shownPath} className="dock-document-tool">
      <PaneBar>
        <span className="dock-document-tool__path oct-meta oct-meta--mono">
          <MiddleTruncatedText value={shownPath} />
        </span>
        <OctantIconButton label="Open in editor" onClick={() => props.onOpenFile(load.path)}>
          <Pencil aria-hidden="true" size={16} />
        </OctantIconButton>
      </PaneBar>
      {isMarkdownPath(path) ? (
        <div className="preview-viewer preview-viewer--markdown dock-document-tool__body">
          {load.text === "" ? (
            <p role="status">The document is empty.</p>
          ) : (
            <Markdown
              body={display.lines(load.text)}
              omitLinkTargets={display.enabled}
              still={display.enabled}
            />
          )}
        </div>
      ) : (
        <pre className="preview-viewer preview-viewer--text dock-document-tool__body">
          {load.text === "" ? "The document is empty." : display.lines(load.text)}
        </pre>
      )}
    </article>
  );
}
