import { act, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PdfAttachmentViewer from "./PdfAttachmentViewer";
import { openPdf, type PdfDrawOutcome, type PdfPages } from "./pdfDocument";

vi.mock("./pdfDocument", () => ({ openPdf: vi.fn() }));

/** An observer the test moves pages in and out of view with. */
class FakeObserver {
  static all: FakeObserver[] = [];
  readonly targets: Element[] = [];
  disconnected = false;
  constructor(
    readonly callback: IntersectionObserverCallback,
    readonly options: IntersectionObserverInit | undefined,
  ) {
    FakeObserver.all.push(this);
  }
  observe(target: Element) {
    this.targets.push(target);
  }
  disconnect() {
    this.disconnected = true;
  }
  unobserve() {}
  takeRecords() {
    return [];
  }
  show(isIntersecting: boolean) {
    act(() => {
      this.callback(
        this.targets.map((target) => ({ target, isIntersecting }) as IntersectionObserverEntry),
        this as unknown as IntersectionObserver,
      );
    });
  }
}

function fakePages(pageCount: number) {
  const cancels: Array<ReturnType<typeof vi.fn>> = [];
  const draw = vi.fn((_page: number, canvas: HTMLCanvasElement) => {
    canvas.width = 600;
    canvas.height = 800;
    const cancel = vi.fn();
    cancels.push(cancel);
    return {
      done: Promise.resolve<PdfDrawOutcome>({ status: "drawn", aspect: 0.75 }),
      cancel,
    };
  });
  const pages: PdfPages = {
    pageCount,
    draw,
    text: vi.fn(async () => ""),
    close: vi.fn(),
  };
  return { pages, draw, cancels };
}

beforeEach(() => {
  FakeObserver.all = [];
  vi.stubGlobal("IntersectionObserver", FakeObserver);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(openPdf).mockReset();
});

describe("PDF attachment viewer", () => {
  it("draws a page only near view, lets its pixels go when it leaves, keeps its room, and draws it again on return", async () => {
    const { pages, draw, cancels } = fakePages(3);
    vi.mocked(openPdf).mockResolvedValue({ status: "open", pages });
    render(
      <PdfAttachmentViewer bytes={10} name="manual.pdf" read={async () => new Blob(["%PDF"])} />,
    );

    const region = await screen.findByRole("region", { name: "manual.pdf, 3 pages" });
    await waitFor(() => expect(FakeObserver.all).toHaveLength(3));
    // Near view is measured against the scrolling region that clips the pages.
    expect(FakeObserver.all.every((observer) => observer.options?.root === region)).toBe(true);
    expect(draw).not.toHaveBeenCalled();

    const [first] = FakeObserver.all;
    first?.show(true);
    await waitFor(() => expect(draw).toHaveBeenCalledOnce());
    const canvas = within(region).getByRole("img", { name: "Page 1 of 3" }) as HTMLCanvasElement;
    const page = canvas.parentElement;
    await waitFor(() => expect(page).toHaveAttribute("data-state", "drawn"));
    expect(canvas.width).toBe(600);
    expect(page?.style.aspectRatio).toMatch(/^0\.75/);

    first?.show(false);
    expect(cancels[0]).toHaveBeenCalledOnce();
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    expect(page).toHaveAttribute("data-state", "waiting");
    // The released page keeps the drawn page's proportions.
    expect(page?.style.aspectRatio).toMatch(/^0\.75/);
    expect(first?.disconnected).toBe(false);

    first?.show(true);
    await waitFor(() => expect(draw).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(page).toHaveAttribute("data-state", "drawn"));
    expect(canvas.width).toBe(600);
  });

  it("keeps the pages no taller than the text preview, so Close and Download stay inside the dialog", () => {
    // The dialog stops at 640px and scrolls past it. At 560px the pages, the
    // title, the page count and the actions passed that, and an 800px-tall
    // window drew the dialog with its actions below its edge.
    const styles = readFileSync(
      resolve(process.cwd(), "src/composer/attachment-file-dialog.css"),
      "utf8",
    );
    const capOf = (selector: string) =>
      new RegExp(`${selector.replace(/[.>]/g, "\\$&")}\\s*\\{[^}]*max-height:\\s*([^;]+);`).exec(
        styles,
      )?.[1];
    const text = capOf(".attachment-file-dialog__body > .preview-viewer");
    expect(text).toBe("min(480px, calc(100dvh - 240px))");
    expect(capOf(".attachment-file-dialog__body > .pdf-attachment")).toBe(text);
  });
});
