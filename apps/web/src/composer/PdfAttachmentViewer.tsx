import { useEffect, useRef, useState } from "react";
import { openPdf, type PdfPages } from "./pdfDocument";

/**
 * Past this a PDF is not opened, as the host's file preview refuses a file
 * past 8 MiB. A PDF's pages are decoded in this window, so its size bounds
 * the memory the window gives it.
 */
const MAX_PDF_ATTACHMENT_BYTES = 8 * 1024 * 1024;

/** Pages past this are not drawn: the host's PDF preview reads no more. */
const MAX_PDF_ATTACHMENT_PAGES = 10_000;

/**
 * The width a page is drawn at, in CSS pixels, where the document cannot
 * measure the page (a test's). Everywhere else a page is drawn at the width it
 * is shown: drawn at a fixed 672px it was shown at 664px, scaled down and soft.
 */
const UNMEASURED_PAGE_WIDTH = 672;

/** How far outside the scrolling region a page is drawn ahead of being seen. */
const DRAW_AHEAD = "600px 0px";

type PdfViewerFailure = "too-large" | "password" | "damaged" | "unreadable";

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
 * read returned. A page is drawn while it is in or near view and its canvas is
 * let go when it leaves, so a long document holds only the pages around the
 * reader: keeping every page seen held up to 64 MB a page in the window's
 * memory. A file that is too large, asks for a password or cannot be parsed
 * says which, and the dialog around it keeps Download.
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
  const [region, setRegion] = useState<HTMLDivElement | null>(null);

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
      const outcome = await openPdf(data).catch(() => ({ status: "unreadable" as const }));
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
        ref={setRegion}
        role="region"
        // The pages scroll inside the dialog, so the keyboard needs a stop
        // here to scroll them.
        tabIndex={0}
      >
        {region === null
          ? null
          : Array.from({ length: shown }, (_, index) => (
              <PdfPage
                key={index}
                pageCount={pages.pageCount}
                pageNumber={index + 1}
                pages={pages}
                region={region}
              />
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
  /** The scrolling region, which clips the pages: what "near view" is measured against. */
  readonly region: HTMLElement;
}) {
  const { pages, pageNumber, region } = props;
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  // The page's shown width in whole CSS pixels; a change redraws it.
  const [width, setWidth] = useState<number>();
  const [state, setState] = useState<PageState>("waiting");
  // The page's width over its height once drawn, so a released page keeps its
  // room and the scroll does not jump.
  const [aspect, setAspect] = useState<number>();
  const [words, setWords] = useState("");

  useEffect(() => {
    const element = frame.current;
    if (element === null) return;
    // Without an observer (a test's document) every page is drawn.
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const last = entries.at(-1);
        if (last !== undefined) setNear(last.isIntersecting);
      },
      { root: region, rootMargin: DRAW_AHEAD },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [region]);

  useEffect(() => {
    const element = frame.current;
    if (element === null) return;
    if (typeof ResizeObserver === "undefined") {
      setWidth(UNMEASURED_PAGE_WIDTH);
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const shown = Math.round(entries.at(-1)?.contentRect.width ?? 0);
      if (shown > 0) setWidth(shown);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const target = canvas.current;
    if (!near || width === undefined || target === null) return;
    const drawing = pages.draw(pageNumber, target, width);
    let current = true;
    void drawing.done.then((outcome) => {
      if (!current || outcome.status === "cancelled") return;
      if (outcome.status === "drawn") setAspect(outcome.aspect);
      setState(outcome.status);
    });
    return () => {
      current = false;
      drawing.cancel();
      // Letting go of the pixels: a zero-sized canvas holds no backing store.
      target.width = 0;
      target.height = 0;
      setState("waiting");
    };
  }, [near, pages, pageNumber, width]);

  useEffect(() => {
    if (!near || words !== "") return;
    let current = true;
    void pages.text(pageNumber).then((text) => {
      if (current) setWords(text);
    });
    return () => {
      current = false;
    };
  }, [near, pages, pageNumber, words]);

  const label = `Page ${String(pageNumber)} of ${String(props.pageCount)}`;
  return (
    <div
      className="pdf-attachment__page"
      data-state={state}
      ref={frame}
      style={aspect === undefined ? undefined : { aspectRatio: String(aspect) }}
    >
      <canvas aria-label={label} className="pdf-attachment__canvas" ref={canvas} role="img" />
      {state === "failed" ? (
        <p className="pdf-attachment__failed">{label} couldn&apos;t be drawn.</p>
      ) : null}
      {words === "" ? null : <p className="sr-only">{words}</p>}
    </div>
  );
}
