import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  show(isIntersecting: boolean, index?: number) {
    const chosen =
      index === undefined
        ? this.targets
        : this.targets[index] === undefined
          ? []
          : [this.targets[index]];
    act(() => {
      this.callback(
        chosen.map((target) => ({ target, isIntersecting }) as IntersectionObserverEntry),
        this as unknown as IntersectionObserver,
      );
    });
  }
}

function fakePages(pageCount: number) {
  const cancels: Array<ReturnType<typeof vi.fn>> = [];
  const draw = vi.fn((_page: number, canvas: HTMLCanvasElement, _width: number) => {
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
  it("shows the page at the centre of the scroller and holds it while zooming", async () => {
    const { pages } = fakePages(3);
    vi.mocked(openPdf).mockResolvedValue({ status: "open", pages });
    render(
      <PdfAttachmentViewer bytes={10} name="manual.pdf" read={async () => new Blob(["%PDF"])} />,
    );
    const region = await screen.findByRole("region", { name: "manual.pdf, 3 pages" });
    expect(screen.getByText("Page 1 of 3")).toBeVisible();
    Object.defineProperties(region, {
      clientHeight: { value: 400 },
      scrollHeight: { value: 1700 },
    });
    Array.from(region.children).forEach((page, i) => {
      vi.spyOn(page, "getBoundingClientRect").mockImplementation(() => {
        const scale = Number.parseFloat(region.style.gridTemplateColumns || "100%") / 100;
        const height = 550 * scale;
        return new DOMRect(0, i * (height + 10) - region.scrollTop, 400 * scale, height);
      });
    });
    region.scrollTop = 500;
    fireEvent.scroll(region);
    expect(screen.getByText("Page 2 of 3")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("125%")).toBeVisible();
    // The centre is 140px down the second sheet, with a fixed 10px page gap.
    expect(region.scrollTop).toBeCloseTo((550 + 140) * 1.25 + 10 - 200);
    expect(screen.getByText("Page 2 of 3")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Fit to width" }));
    expect(screen.getByText("100%")).toBeVisible();
    expect(region.scrollTop).toBeCloseTo(500);
    region.scrollTop = 1300;
    fireEvent.scroll(region);
    expect(screen.getByText("Page 3 of 3")).toBeVisible();
  });

  it("draws a page only near view, lets its pixels go when it leaves, keeps its room, and draws it again on return", async () => {
    const { pages, draw, cancels } = fakePages(3);
    vi.mocked(openPdf).mockResolvedValue({ status: "open", pages });
    render(
      <PdfAttachmentViewer bytes={10} name="manual.pdf" read={async () => new Blob(["%PDF"])} />,
    );

    const region = await screen.findByRole("region", { name: "manual.pdf, 3 pages" });
    await waitFor(() => expect(FakeObserver.all).toHaveLength(1));
    await waitFor(() => expect(FakeObserver.all[0]?.targets).toHaveLength(3));
    // Near view is measured against the scrolling region that clips the pages.
    expect(FakeObserver.all[0]?.options?.root).toBe(region);
    expect(draw).not.toHaveBeenCalled();

    const [shared] = FakeObserver.all;
    shared?.show(true, 0);
    await waitFor(() => expect(draw).toHaveBeenCalledOnce());
    const canvas = within(region).getByRole("img", { name: "Page 1 of 3" }) as HTMLCanvasElement;
    const page = canvas.parentElement;
    await waitFor(() => expect(page).toHaveAttribute("data-state", "drawn"));
    expect(canvas.width).toBe(600);
    expect(page?.style.aspectRatio).toMatch(/^0\.75/);

    shared?.show(false, 0);
    expect(cancels[0]).toHaveBeenCalledOnce();
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    expect(page).toHaveAttribute("data-state", "waiting");
    // The released page keeps the drawn page's proportions.
    expect(page?.style.aspectRatio).toMatch(/^0\.75/);
    expect(shared?.disconnected).toBe(false);

    shared?.show(true, 0);
    await waitFor(() => expect(draw).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(page).toHaveAttribute("data-state", "drawn"));
    expect(canvas.width).toBe(600);
  });

  it("draws a page at the width it is shown, and again when that width changes", async () => {
    const sizers: Array<{ callback: ResizeObserverCallback; target?: Element }> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        readonly entry: { callback: ResizeObserverCallback; target?: Element };
        constructor(callback: ResizeObserverCallback) {
          this.entry = { callback };
          sizers.push(this.entry);
        }
        observe(target: Element) {
          this.entry.target = target;
        }
        disconnect() {}
        unobserve() {}
      },
    );
    const resize = (width: number) =>
      act(() => {
        for (const sizer of sizers)
          sizer.callback(
            [{ target: sizer.target, contentRect: { width } } as unknown as ResizeObserverEntry],
            {} as ResizeObserver,
          );
      });
    const { pages, draw, cancels } = fakePages(1);
    vi.mocked(openPdf).mockResolvedValue({ status: "open", pages });
    render(
      <PdfAttachmentViewer bytes={10} name="manual.pdf" read={async () => new Blob(["%PDF"])} />,
    );
    await screen.findByRole("region", { name: "manual.pdf, 1 page" });
    await waitFor(() => expect(sizers).toHaveLength(1));
    FakeObserver.all[0]?.show(true);
    // Nothing is drawn until the page's width is known.
    expect(draw).not.toHaveBeenCalled();

    resize(663.6);
    await waitFor(() => expect(draw).toHaveBeenCalledOnce());
    expect(draw.mock.calls[0]?.[2]).toBe(664);

    resize(480);
    // The old drawing is let go and the page drawn again at the new width.
    expect(cancels[0]).toHaveBeenCalledOnce();
    await waitFor(() => expect(draw).toHaveBeenCalledTimes(2));
    expect(draw.mock.calls[1]?.[2]).toBe(480);
  });

  it("gives a PDF the reading measure and the window's height, with its pages scrolling inside", () => {
    // At the text preview's 480px, a PDF at 1280×800 showed less than one page
    // in a narrow dialog; at 560px the actions fell below the dialog's edge.
    const styles = readFileSync(
      resolve(process.cwd(), "src/composer/attachment-file-dialog.css"),
      "utf8",
    );
    const rule = (selector: string) =>
      new RegExp(
        `(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`,
      ).exec(styles)?.[1] ?? "";
    const dialog = rule(".attachment-file-dialog--pdf");
    expect(dialog).toMatch(/--octant-dialog-width:\s*880px;/);
    expect(dialog).toMatch(/--octant-dialog-height:\s*100dvh;/);
    expect(dialog).toMatch(/flex-direction:\s*column;/);
    expect(rule(".attachment-file-dialog--pdf > .attachment-file-dialog__body")).toMatch(
      /flex:\s*1 1 auto;/,
    );
    // The title, the page count's row and the actions never give way.
    expect(rule(".attachment-file-dialog--pdf > :not(.attachment-file-dialog__body)")).toMatch(
      /flex:\s*none;/,
    );
    // The body's margin is the room under the name; the header adds none to it.
    expect(rule(".attachment-file-dialog--pdf > .octant-dialog__header")).toMatch(
      /--octant-dialog-part-margin:\s*0px;/,
    );
    const region = rule(".attachment-file-dialog__body > .pdf-attachment");
    expect(region).toMatch(/overflow:\s*auto;/);
    expect(region).not.toMatch(/max-height/);
  });
});
