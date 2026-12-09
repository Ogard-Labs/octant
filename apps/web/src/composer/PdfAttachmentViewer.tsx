import { useEffect, useRef, useState } from "react";
import { openPdf, type PdfPages } from "./pdfDocument";

/**
 * Past this a PDF is not opened, as the host's file preview refuses a file
 * past 8 MiB. A PDF's pages are decoded in this window, so its size bounds
 * the memory the window gives it.
 */
export const MAX_PDF_ATTACHMENT_BYTES = 8 * 1024 * 1024;

/** Pages past this are not drawn: the host's PDF preview reads no more. */
export const MAX_PDF_ATTACHMENT_PAGES = 10_000;

/** The width a page is drawn at, in CSS pixels: the text dialog's measure. */
const PAGE_WIDTH = 672;

export type PdfViewerFailure = "too-large" | "password" | "damaged" | "unreadable";

type Opening =
  | { readonly status: "reading" }
  | { readonly status: "open"; readonly pages: PdfPages }
  | { readonly status: "failed"; readonly reason: PdfViewerFailure };

const FAILURE_COPY: Readonly<Record<PdfViewerFailure, string>> = {
  "too-large": "This PDF is too large to preview.",
  password: "This PDF is protected by a password, so Octant can't show it.",
  damaged: "This PDF is damaged, so Octant can't show it.",
  unreadable: "Octant couldn't read this file.",
};

/**
 * A PDF attachment's pages, drawn in this window from the bytes an authorized
 * read returned. Each page is drawn only as it scrolls into view. A file that
 * is too large, asks for a password or cannot be parsed says which, and the
 * dialog around it keeps Download.
 */
export default function PdfAttachmentViewer(props: {
  readonly name: string;
  readonly bytes: number | undefined;
  readonly read: () => Promise<Blob>;
}) {
  const { read } = props;
  const tooLarge = props.bytes !== undefined && props.bytes > MAX_PDF_ATTACHMENT_BYTES;
  const [opening, setOpening] = useState<Opening>(
    tooLarge ? { status: "failed", reason: "too-large" } : { status: "reading" },
  );

  useEffect(() => {
    if (tooLarge) return;
    let cancelled = false;
    let opened: PdfPages | undefined;
    void (async () => {
      let data: Uint8Array;
      try {
        const blob = await read();
        // The recorded size is a claim; the bytes are what is decoded.
        if (blob.size > MAX_PDF_ATTACHMENT_BYTES) {
          if (!cancelled) setOpening({ status: "failed", reason: "too-large" });
          return;
        }
        data = new Uint8Array(await blob.arrayBuffer());
      } catch {
        if (!cancelled) setOpening({ status: "failed", reason: "unreadable" });
        return;
      }
      const outcome = await openPdf(data);
      if (outcome.status !== "open") {
        if (!cancelled) setOpening({ status: "failed", reason: outcome.status });
        return;
      }
      if (cancelled) {
        outcome.pages.close();
        return;
      }
      opened = outcome.pages;
      setOpening({ status: "open", pages: outcome.pages });
    })();
    return () => {
      cancelled = true;
      opened?.close();
    };
  }, [read, tooLarge]);

  if (opening.status === "reading") {
    return (
      <p className="octant-confirmation__description" role="status">
        Reading…
      </p>
    );
  }
  if (opening.status === "failed") {
    return (
      <p className="octant-confirmation__description" role="status">
        {FAILURE_COPY[opening.reason]}
      </p>
    );
  }
  const { pages } = opening;
  const shown = Math.min(pages.pageCount, MAX_PDF_ATTACHMENT_PAGES);
  return (
    <>
      <div
        aria-label={`${props.name}, ${pages.pageCount === 1 ? "1 page" : `${String(pages.pageCount)} pages`}`}
        className="pdf-attachment"
        role="region"
        // The pages scroll inside the dialog, so the keyboard needs a stop
        // here to scroll them.
        tabIndex={0}
      >
        {Array.from({ length: shown }, (_, index) => (
          <PdfPage key={index} pageCount={pages.pageCount} pageNumber={index + 1} pages={pages} />
        ))}
      </div>
      <p className="attachment-file-dialog__note">
        {pages.pageCount === 1 ? "1 page" : `${String(pages.pageCount)} pages`}
        {shown < pages.pageCount ? `, showing the first ${String(shown)}` : ""}
      </p>
    </>
  );
}

type PageState = "waiting" | "drawn" | "failed";

function PdfPage(props: {
  readonly pages: PdfPages;
  readonly pageNumber: number;
  readonly pageCount: number;
}) {
  const { pages, pageNumber } = props;
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [state, setState] = useState<PageState>("waiting");
  const [words, setWords] = useState("");

  useEffect(() => {
    const element = frame.current;
    if (element === null) return;
    // Without an observer (a test's document) every page is drawn.
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "400px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const target = canvas.current;
    if (!visible || target === null) return;
    let cancelled = false;
    void pages.draw(pageNumber, target, PAGE_WIDTH).then((outcome) => {
      if (cancelled) return;
      setState(outcome.status);
    });
    void pages.text(pageNumber).then((text) => {
      if (!cancelled) setWords(text);
    });
    return () => {
      cancelled = true;
    };
  }, [visible, pages, pageNumber]);

  const label = `Page ${String(pageNumber)} of ${String(props.pageCount)}`;
  return (
    <div className="pdf-attachment__page" data-state={state} ref={frame}>
      <canvas aria-label={label} className="pdf-attachment__canvas" ref={canvas} role="img" />
      {state === "failed" ? (
        <p className="pdf-attachment__failed">{label} couldn&apos;t be drawn.</p>
      ) : null}
      {words === "" ? null : <p className="sr-only">{words}</p>}
    </div>
  );
}
