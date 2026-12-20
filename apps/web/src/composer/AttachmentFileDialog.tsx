import { MAX_PREVIEW_EDITOR_BYTES } from "@octant/contracts/previews";
import { lazy, Suspense, useEffect, useId, useRef, useState } from "react";
import { PreviewMarkdownBody, PreviewTextBody } from "../preview/previewViewers";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter } from "../ui/base/OctantDialogParts";
import type { AttachmentOpenKind } from "./attachmentOpenKind";
import "./attachment-file-dialog.css";

// The PDF renderer is large, so it loads only when a PDF opens. A window left
// open across an update asks for a chunk the new build no longer serves; the
// PDF then says it can't be shown here, and Download stays.
const PdfAttachmentViewer = lazy(() =>
  import("./PdfAttachmentViewer").catch(() => ({ default: PdfViewerUnavailable })),
);

function PdfViewerUnavailable() {
  return (
    <p className="octant-confirmation__description" role="status">
      Octant can&apos;t show this PDF here. Reload Octant to try again.
    </p>
  );
}

/**
 * More than this is cut, so a large log does not stall the window drawing it.
 * The cut is made on the bytes, before any of them is decoded: an attachment
 * may be tens of megabytes.
 */
const SHOWN_TEXT_BYTES = 200_000;

export interface AttachmentFileDialogProps {
  readonly name: string;
  /** What the file is. A picture or a video comes here only when it could not be drawn. */
  readonly kind: AttachmentOpenKind;
  /** The file's size as recorded when it was attached, where known. */
  readonly bytes?: number | undefined;
  /** The file's bytes through the route that already serves them; absent where none does. */
  readonly read: (() => Promise<Blob>) | undefined;
  /** Why there is nothing to show: the host no longer has the file, or reading it failed. */
  readonly unavailable?: "gone" | "failed" | undefined;
  readonly onClose: () => void;
  readonly restoreFocus?: React.RefObject<HTMLElement | null>;
}

type Reading =
  | { readonly status: "reading" }
  | { readonly status: "read"; readonly text: string; readonly cut: boolean }
  | { readonly status: "failed" };

/**
 * An attachment opened from its chip that the viewer does not draw. Text and
 * code show in the app's text preview. A PDF's pages show in the PDF viewer
 * with the file offered as a download beside them. Every other kind says
 * plainly that this window cannot open it, and offers the file itself where
 * its bytes can be read: no route hands an attachment to the computer's own
 * apps. A file the host no longer has, or one whose read failed, says that and
 * nothing about its kind.
 */
export default function AttachmentFileDialog(props: AttachmentFileDialogProps) {
  const { kind, read, unavailable } = props;
  const textLike = kind === "text" || kind === "markdown";
  // Past the cap every other file preview keeps, text is not read at all: it
  // says it is too large and offers the file itself.
  const tooLarge = textLike && props.bytes !== undefined && props.bytes > MAX_PREVIEW_EDITOR_BYTES;
  const shows = unavailable === undefined && textLike && !tooLarge;
  const showsPdf = unavailable === undefined && kind === "pdf" && read !== undefined;
  const [reading, setReading] = useState<Reading>({ status: "reading" });
  const titleId = useId();
  const close = useRef<HTMLButtonElement>(null);
  const [pdfControls, setPdfControls] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!shows || read === undefined) return;
    let cancelled = false;
    read()
      .then(async (blob) => {
        const cut = blob.size > SHOWN_TEXT_BYTES;
        const text = await blob.slice(0, SHOWN_TEXT_BYTES).text();
        if (cancelled) return;
        // A cut can land inside one character, which decodes as U+FFFD.
        setReading({ status: "read", text: cut ? text.replace(/\uFFFD$/, "") : text, cut });
      })
      .catch(() => {
        if (!cancelled) setReading({ status: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [read, shows]);

  async function download() {
    if (read === undefined) return;
    let blob: Blob;
    try {
      blob = await read();
    } catch {
      setReading({ status: "failed" });
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = props.name;
    link.click();
    URL.revokeObjectURL(url);
  }

  const cannotRead =
    unavailable === "gone"
      ? "Octant no longer has this file."
      : unavailable === "failed" || reading.status === "failed"
        ? "Octant couldn't read this file."
        : read === undefined
          ? "This window can't read the file."
          : undefined;
  const cannotOpen = tooLarge
    ? "This file is too large to preview."
    : kind === "pdf"
      ? "Octant can't show this PDF here."
      : kind === "other"
        ? "Octant can't open this kind of file here."
        : undefined;

  return (
    <OctantDialog
      className={
        showsPdf
          ? "attachment-file-dialog attachment-file-dialog--pdf"
          : shows
            ? "attachment-file-dialog attachment-file-dialog--text"
            : "attachment-file-dialog"
      }
      initialFocus={close}
      label={props.name}
      labelledBy={titleId}
      onClose={props.onClose}
      open
      {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
    >
      <h2 className="octant-confirmation__title attachment-file-dialog__title" id={titleId}>
        {props.name}
      </h2>
      {unavailable !== undefined || reading.status === "failed" ? (
        <p className="octant-confirmation__description" role="status">
          {cannotRead}
        </p>
      ) : showsPdf ? (
        <div className="attachment-file-dialog__body">
          <Suspense
            fallback={
              <p className="octant-confirmation__description" role="status">
                Reading…
              </p>
            }
          >
            <PdfAttachmentViewer
              bytes={props.bytes}
              controlsHost={pdfControls}
              name={props.name}
              read={read}
            />
          </Suspense>
        </div>
      ) : shows ? (
        <div className="attachment-file-dialog__body">
          {read === undefined ? (
            <p className="octant-confirmation__description" role="status">
              {cannotRead}
            </p>
          ) : reading.status === "reading" ? (
            <p className="octant-confirmation__description" role="status">
              Reading…
            </p>
          ) : kind === "markdown" ? (
            <PreviewMarkdownBody text={reading.text} />
          ) : (
            <PreviewTextBody text={reading.text} />
          )}
          {reading.status === "read" && reading.cut ? (
            <p className="attachment-file-dialog__note">
              Showing the first {(SHOWN_TEXT_BYTES / 1000).toLocaleString()} KB.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="octant-confirmation__description">
          {[cannotOpen, cannotRead ?? "Download it to open it in another app."]
            .filter((sentence) => sentence !== undefined)
            .join(" ")}
        </p>
      )}
      {/* One footer row: a PDF's page count and zoom at its leading edge,
          the answers at its trailing edge. */}
      <OctantDialogFooter
        {...(showsPdf
          ? { leading: <div className="attachment-file-dialog__pdf-bar" ref={setPdfControls} /> }
          : {})}
      >
        <OctantButton onClick={props.onClose} ref={close} type="button" variant="outline">
          Close
        </OctantButton>
        {shows || cannotRead !== undefined ? null : (
          <OctantButton onClick={() => void download()} type="button" variant="solid">
            Download
          </OctantButton>
        )}
      </OctantDialogFooter>
    </OctantDialog>
  );
}
