import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { Minus, Plus } from "../ui/icons";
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
interface SharedPageObservers {
  readonly observeNear: (element: Element, onChange: (near: boolean) => void) => () => void;
  readonly observeWidth: (element: Element, onChange: (width: number) => void) => () => void;
}

function createSharedPageObservers(region: HTMLElement): {
  readonly observers: SharedPageObservers;
  readonly disconnect: () => void;
} {
  const nearListeners = new Map<Element, (near: boolean) => void>();
  const widthListeners = new Map<Element, (width: number) => void>();

  const intersection =
    typeof IntersectionObserver === "undefined"
      ? undefined
      : new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              nearListeners.get(entry.target)?.(entry.isIntersecting);
            }
          },
          { root: region, rootMargin: DRAW_AHEAD },
        );

  const resize =
    typeof ResizeObserver === "undefined"
      ? undefined
      : new ResizeObserver((entries) => {
          for (const entry of entries) {
            const shown = Math.round(entry.contentRect.width);
            if (shown > 0) widthListeners.get(entry.target)?.(shown);
          }
        });

  return {
    observers: {
      observeNear(element, onChange) {
        if (intersection === undefined) {
          onChange(true);
          return () => undefined;
        }
        nearListeners.set(element, onChange);
        intersection.observe(element);
        return () => {
          nearListeners.delete(element);
          intersection.unobserve(element);
        };
      },
      observeWidth(element, onChange) {
        if (resize === undefined) {
          onChange(UNMEASURED_PAGE_WIDTH);
          return () => undefined;
        }
        widthListeners.set(element, onChange);
        resize.observe(element);
        return () => {
          widthListeners.delete(element);
          resize.unobserve(element);
        };
      },
    },
    disconnect() {
      intersection?.disconnect();
      resize?.disconnect();
      nearListeners.clear();
      widthListeners.clear();
    },
  };
}

export default function PdfAttachmentViewer(props: {
  readonly name: string;
  readonly bytes: number | undefined;
  readonly read: () => Promise<Blob>;
  /**
   * Where the page count and zoom stand: the dialog footer's leading edge, so
   * the dialog has one footer row. Absent, they stand under the pages.
   */
  readonly controlsHost?: HTMLElement | null;
}) {
  const { read } = props;
  const tooLarge = props.bytes !== undefined && props.bytes > MAX_PDF_ATTACHMENT_BYTES;
  const [opening, setOpening] = useState<Opening>(
    tooLarge ? { status: "failed", reason: "too-large" } : { status: "reading" },
  );
  const [region, setRegion] = useState<HTMLDivElement | null>(null);
  const shared = useMemo(
    () => (region === null ? undefined : createSharedPageObservers(region)),
    [region],
  );
  useEffect(() => {
    if (shared === undefined) return;
    return () => shared.disconnect();
  }, [shared]);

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
        {shared === undefined
          ? null
          : Array.from({ length: shown }, (_, index) => (
              <PdfPage
                key={index}
                observers={shared.observers}
                pageCount={pages.pageCount}
                pageNumber={index + 1}
                pages={pages}
              />
            ))}
      </div>
      {region && shared
        ? placeControls(
            <PdfPageControls
              region={region}
              observers={shared.observers}
              total={pages.pageCount}
              shown={shown}
            />,
            props.controlsHost,
          )
        : null}
    </>
  );
}

function placeControls(controls: ReactElement, host: HTMLElement | null | undefined) {
  if (host === undefined) return controls;
  return host === null ? null : createPortal(controls, host);
}

// Scrolling a long document updates only this line. Even at 10,000 pages
// the centre sheet takes at most fourteen frame measurements to locate.
function PdfPageControls({
  region,
  observers,
  total,
  shown,
}: {
  readonly region: HTMLDivElement;
  readonly observers: SharedPageObservers;
  readonly total: number;
  readonly shown: number;
}) {
  const [current, setCurrent] = useState(1);
  const [zoom, setZoom] = useState(100);
  useEffect(() => {
    if (shown <= 1) return;
    function update() {
      if (region.scrollTop <= 0) return setCurrent(1);
      if (region.scrollTop + region.clientHeight >= region.scrollHeight - 1)
        return setCurrent(shown);
      const centre = region.getBoundingClientRect().top + region.clientHeight / 2;
      let low = 0;
      let high = shown - 1;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        const page = region.children[middle];
        if (page === undefined) return;
        if (page.getBoundingClientRect().bottom < centre) low = middle + 1;
        else high = middle;
      }
      setCurrent(low + 1);
    }
    region.addEventListener("scroll", update);
    const stop = observers.observeWidth(region, update);
    return () => {
      region.removeEventListener("scroll", update);
      stop();
    };
  }, [observers, region, shown]);

  function resize(percent: number) {
    // Hold the same point of the visible page under the reader even when
    // the preceding sheets have different aspect ratios.
    const page = region.children[current - 1];
    if (page === undefined) return;
    const centre = region.getBoundingClientRect().top + region.clientHeight / 2;
    const before = page.getBoundingClientRect();
    const fraction = (centre - before.top) / before.height;
    region.style.gridTemplateColumns = `${percent}%`;
    const after = page.getBoundingClientRect();
    if (before.height > 0) region.scrollTop += after.top + fraction * after.height - centre;
    setZoom(percent);
  }

  return (
    <div className="pdf-attachment__controls">
      <span className="attachment-file-dialog__note">
        Page {current} of {total}
        {shown < total ? `, showing the first ${shown}` : ""}
      </span>
      <div role="group" aria-label="PDF zoom">
        <OctantIconButton
          label="Zoom out"
          disabled={zoom <= 50}
          onClick={() => resize(zoom - 25)}
          type="button"
        >
          <Minus aria-hidden="true" size={16} />
        </OctantIconButton>
        <OctantButton
          aria-label="Fit to width"
          title="Fit to width"
          onClick={() => resize(100)}
          variant="ghost"
          type="button"
        >
          {zoom}%
        </OctantButton>
        <OctantIconButton
          label="Zoom in"
          disabled={zoom >= 200}
          onClick={() => resize(zoom + 25)}
          type="button"
        >
          <Plus aria-hidden="true" size={16} />
        </OctantIconButton>
      </div>
    </div>
  );
}

type PageState = "waiting" | "drawn" | "failed";

function PdfPage(props: {
  readonly pages: PdfPages;
  readonly pageNumber: number;
  readonly pageCount: number;
  /** Shared region-scoped observers so a long PDF holds O(1) observers instead of O(N). */
  readonly observers: SharedPageObservers;
}) {
  const { pages, pageNumber, observers } = props;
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
    return observers.observeNear(element, setNear);
  }, [observers]);

  useEffect(() => {
    const element = frame.current;
    if (element === null) return;
    return observers.observeWidth(element, setWidth);
  }, [observers]);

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
