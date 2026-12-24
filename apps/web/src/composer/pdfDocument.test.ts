import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface FakeTask {
  readonly promise: Promise<unknown>;
  readonly destroy: ReturnType<typeof vi.fn>;
}

const pdfjs = vi.hoisted(() => {
  class PasswordException extends Error {}
  const workers: Array<{ readonly port: unknown; readonly destroy: ReturnType<typeof vi.fn> }> = [];
  return {
    PasswordException,
    workers,
    getDocument: vi.fn(),
    create: vi.fn((params: { readonly port: unknown }) => {
      const worker = { port: params.port, destroy: vi.fn() };
      workers.push(worker);
      return worker;
    }),
  };
});

vi.mock("pdfjs-dist", () => ({
  getDocument: pdfjs.getDocument,
  PasswordException: pdfjs.PasswordException,
  PDFWorker: { create: pdfjs.create },
  TextLayer: class {
    readonly textDivs = [];
    constructor(readonly input: { readonly textContentSource: ReadableStream }) {}
    render() {
      return this.input.textContentSource.pipeTo(new WritableStream());
    }
    cancel() {}
  },
}));

const ports = vi.hoisted(() => {
  const started: Array<{ terminate: ReturnType<typeof vi.fn>; addEventListener: () => void }> = [];
  return {
    started,
    startPdfWorker: vi.fn(() => {
      const port = { terminate: vi.fn(), addEventListener: vi.fn() };
      started.push(port);
      return port;
    }),
  };
});

vi.mock("./pdfWorkerPort", () => ({ startPdfWorker: ports.startPdfWorker }));

function document(pageCount: number) {
  return {
    numPages: pageCount,
    cleanup: vi.fn(async () => undefined),
    loadingTask: { destroy: vi.fn(async () => undefined) },
  };
}

function task(promise: Promise<unknown>): FakeTask {
  return { promise, destroy: vi.fn(async () => undefined) };
}

beforeEach(() => {
  vi.resetModules();
  pdfjs.workers.length = 0;
  ports.started.length = 0;
  pdfjs.getDocument.mockReset();
  pdfjs.create.mockClear();
  ports.startPdfWorker.mockClear();
});

afterEach(() => vi.useRealTimers());

describe("opening a PDF attachment", () => {
  it("bounds the combined backing stores across documents and releases them on cancel and close", async () => {
    const { openPdf } = await import("./pdfDocument");
    const page = {
      getViewport: ({ scale }: { scale: number }) => ({ width: 400 * scale, height: 400 * scale }),
      cleanup: vi.fn(),
      render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
    };
    const load = async () => {
      pdfjs.getDocument.mockReturnValueOnce(
        task(Promise.resolve({ ...document(3), getPage: async () => page })),
      );
      const opened = await openPdf(new Uint8Array([1]));
      if (opened.status !== "open") throw Error("Expected PDF");
      return opened.pages;
    };
    const a = await load();
    const b = await load();
    const canvas = () => ({ width: 0, height: 0 }) as HTMLCanvasElement;
    const first = canvas();
    const drawing = a.draw(1, first, 10_000);
    expect(await drawing.done).toMatchObject({ status: "drawn" });
    expect(first.width * first.height).toBe(16_000_000);
    expect(await a.draw(2, canvas(), 10_000).done).toMatchObject({ status: "drawn" });
    expect(await b.draw(1, canvas(), 400).done).toEqual({ status: "failed" });
    drawing.cancel();
    drawing.cancel();
    expect(first.width).toBe(0);
    expect(await b.draw(1, canvas(), 400).done).toMatchObject({ status: "drawn" });
    a.close();
    expect(await b.draw(2, canvas(), 10_000).done).toMatchObject({ status: "drawn" });
    b.close();
  });

  it.each([{ num: 5, gen: 0 }, { num: 3, gen: 1 }, null])(
    "refuses a page with a different object identity (%j) before rendering",
    async (ref) => {
      const { openPdf } = await import("./pdfDocument");
      const page = { ref, getViewport: vi.fn(), render: vi.fn(), cleanup: vi.fn() };
      pdfjs.getDocument.mockReturnValueOnce(
        task(Promise.resolve({ ...document(2), getPage: async () => page })),
      );
      const opened = await openPdf(new Uint8Array([1]));
      if (opened.status !== "open") throw Error("Expected PDF");
      const layer = Object.assign({} as HTMLElement, { replaceChildren: vi.fn() });
      const drawing = opened.pages.draw(1, {} as HTMLCanvasElement, 400, {
        layer,
        pageObjectNumber: 3,
      });
      expect(await drawing.done).toEqual({ status: "failed" });
      expect(page.getViewport).not.toHaveBeenCalled();
      expect(page.render).not.toHaveBeenCalled();
      expect(page.cleanup).toHaveBeenCalledOnce();
      opened.pages.close();
    },
  );

  it("releases each page's images and operators only after its last overlapping draw", async () => {
    const { openPdf } = await import("./pdfDocument");
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const third = Promise.withResolvers<void>();
    const page = {
      getViewport: () => ({ width: 400, height: 600 }),
      render: vi
        .fn()
        .mockReturnValueOnce({
          promise: first.promise,
          cancel: () => first.reject(Error("cancelled")),
        })
        .mockReturnValueOnce({ promise: second.promise, cancel: vi.fn() })
        .mockReturnValueOnce({
          promise: third.promise,
          cancel: () => third.reject(Error("cancelled")),
        }),
      cleanup: vi.fn(),
    };
    pdfjs.getDocument.mockReturnValueOnce(
      task(Promise.resolve({ ...document(1), getPage: async () => page })),
    );
    const opened = await openPdf(new Uint8Array([1]));
    if (opened.status !== "open") throw Error("Expected PDF");
    const draw = () => opened.pages.draw(1, {} as HTMLCanvasElement, 400);
    const old = draw();
    const replacement = draw();
    await Promise.resolve();
    expect(page.render).toHaveBeenCalledTimes(2);
    old.cancel();
    expect(await old.done).toEqual({ status: "cancelled" });
    expect(page.cleanup).not.toHaveBeenCalled();
    second.resolve();
    expect(await replacement.done).toMatchObject({ status: "drawn" });
    expect(page.cleanup).toHaveBeenCalledOnce();
    const next = draw();
    await Promise.resolve();
    replacement.cancel();
    expect(page.cleanup).toHaveBeenCalledOnce();
    next.cancel();
    expect(await next.done).toEqual({ status: "cancelled" });
    expect(page.cleanup).toHaveBeenCalledTimes(2);
    opened.pages.close();
    expect(page.cleanup).toHaveBeenCalledTimes(2);
  });

  it("releases shared images only when all pages are idle and waits before drawing again", async () => {
    const { openPdf } = await import("./pdfDocument");
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    const cleaning = Promise.withResolvers<void>();
    const text = Promise.withResolvers<{ items: { str: string }[] }>();
    const sharedImages = new Set<string>();
    const page = (promise: Promise<void>) => ({
      getViewport: () => ({ width: 400, height: 600 }),
      render: vi.fn(() => {
        sharedImages.add("shared photo");
        return { promise, cancel: vi.fn() };
      }),
      getTextContent: () => text.promise,
      cleanup: vi.fn(() => true),
    });
    const a = page(first.promise);
    const b = page(second.promise);
    const pdf = {
      ...document(2),
      getPage: vi.fn(async (number: number) => (number === 1 ? a : b)),
      cleanup: vi.fn(async () => {
        await cleaning.promise;
        sharedImages.clear();
      }),
    };
    pdfjs.getDocument.mockReturnValueOnce(task(Promise.resolve(pdf)));
    const opened = await openPdf(new Uint8Array([1]));
    if (opened.status !== "open") throw Error("Expected PDF");
    const draw = (number: number) => opened.pages.draw(number, {} as HTMLCanvasElement, 400);
    const one = draw(1);
    const two = draw(2);
    const words = opened.pages.text(2);
    first.resolve();
    expect(await one.done).toMatchObject({ status: "drawn" });
    expect(a.cleanup).toHaveBeenCalledOnce();
    expect(pdf.cleanup).not.toHaveBeenCalled();
    second.resolve();
    expect(await two.done).toMatchObject({ status: "drawn" });
    expect(b.cleanup).toHaveBeenCalledOnce();
    expect(sharedImages.size).toBe(1);
    expect(pdf.cleanup).not.toHaveBeenCalled();
    text.resolve({ items: [{ str: "Second" }] });
    expect(await words).toBe("Second");
    expect(pdf.cleanup).toHaveBeenCalledOnce();

    const skipped = draw(1);
    const back = draw(2);
    skipped.cancel();
    expect(await skipped.done).toEqual({ status: "cancelled" });
    expect(pdf.getPage).toHaveBeenCalledTimes(3);
    expect(b.render).toHaveBeenCalledOnce();
    cleaning.resolve();
    expect(await back.done).toMatchObject({ status: "drawn" });
    expect(a.render).toHaveBeenCalledOnce();
    expect(b.render).toHaveBeenCalledTimes(2);
    expect(pdf.cleanup).toHaveBeenCalledTimes(2);
    expect(sharedImages.size).toBe(0);
    opened.pages.close();
  });

  it("retries cleanup after a cancelled stream drains and stops retrying on close", async () => {
    vi.useFakeTimers();
    const { openPdf } = await import("./pdfDocument");
    const pending = Promise.withResolvers<void>();
    const page = {
      getViewport: () => ({ width: 400, height: 600 }),
      render: vi
        .fn()
        .mockReturnValueOnce({
          promise: pending.promise,
          cancel: () => pending.reject(Error("cancelled")),
        })
        .mockReturnValueOnce({ promise: Promise.resolve(), cancel: vi.fn() }),
      cleanup: vi.fn().mockReturnValueOnce(false).mockReturnValue(true),
    };
    const pdf = { ...document(1), getPage: async () => page };
    pdf.cleanup.mockRejectedValueOnce(Error("still draining"));
    pdfjs.getDocument.mockReturnValueOnce(task(Promise.resolve(pdf)));
    const opened = await openPdf(new Uint8Array([1]));
    if (opened.status !== "open") throw Error("Expected PDF");
    const draw = () => opened.pages.draw(1, {} as HTMLCanvasElement, 400);
    const drawing = draw();
    await Promise.resolve();
    drawing.cancel();
    expect(await drawing.done).toEqual({ status: "cancelled" });
    expect(pdf.cleanup).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(500);
    expect(pdf.cleanup).toHaveBeenCalledTimes(2);
    pdf.cleanup.mockRejectedValueOnce(Error("closing"));
    expect(await draw().done).toMatchObject({ status: "drawn" });
    expect(pdf.cleanup).toHaveBeenCalledTimes(3);
    opened.pages.close();
    await vi.advanceTimersByTimeAsync(500);
    expect(pdf.cleanup).toHaveBeenCalledTimes(3);
    expect(pdf.loadingTask.destroy).toHaveBeenCalledOnce();
  });

  it("cancels a pending open without retiring the shared worker", async () => {
    const { openPdf } = await import("./pdfDocument");
    const pending = task(new Promise(() => undefined));
    pdfjs.getDocument.mockReturnValueOnce(pending);
    const abort = new AbortController();
    const opening = openPdf(new Uint8Array([1]), abort.signal);
    abort.abort();
    expect(await opening).toMatchObject({ status: "unreadable" });
    expect(pending.destroy).toHaveBeenCalledOnce();
    expect(ports.started[0]?.terminate).not.toHaveBeenCalled();
  });

  it("bounds the selectable text across streamed runs and releases a failed page", async () => {
    const { openPdf } = await import("./pdfDocument");
    const page = {
      ref: { num: 3, gen: 0 },
      cleanup: vi.fn(),
      getViewport: () => ({ width: 400, height: 600, userUnit: 1 }),
      render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
      streamTextContent: () =>
        new ReadableStream({
          start(controller) {
            controller.enqueue({ items: [{ str: "ø".repeat(128 * 1024) }] });
            controller.enqueue({ items: [{ str: "x" }] });
            controller.close();
          },
        }),
    };
    pdfjs.getDocument.mockReturnValueOnce(
      task(Promise.resolve({ ...document(1), getPage: async () => page })),
    );
    const opened = await openPdf(new Uint8Array([1]));
    if (opened.status !== "open") throw Error("Expected PDF");
    const canvas = { width: 0, height: 0 } as HTMLCanvasElement;
    const layer = Object.assign({} as HTMLElement, {
      style: { setProperty: vi.fn() },
      replaceChildren: vi.fn(),
    });
    expect(await opened.pages.draw(1, canvas, 400, { layer, pageObjectNumber: 3 }).done).toEqual({
      status: "failed",
    });
    expect(page.cleanup).toHaveBeenCalledOnce();
    expect(canvas.width).toBe(0);
    expect(layer.replaceChildren).toHaveBeenCalledOnce();
    opened.pages.close();
  });

  it("opens the next PDF after the last one was closed while it was still loading", async () => {
    const { openPdf } = await import("./pdfDocument");
    let failA: (reason: unknown) => void = () => undefined;
    const a = task(
      new Promise((_, reject) => {
        failA = reject;
      }),
    );
    const b = task(Promise.resolve(document(4)));
    pdfjs.getDocument.mockReturnValueOnce(a).mockReturnValueOnce(b);

    const openingA = openPdf(new Uint8Array([1]));
    // A is let go of mid-load: its task is destroyed and its open fails.
    failA(new Error("Worker was destroyed"));
    await openingA;
    const opened = await openPdf(new Uint8Array([2]));

    expect(opened).toMatchObject({ status: "open", pages: { pageCount: 4 } });
    // Both were handed the one worker, which no document's task owns.
    const [first, second] = pdfjs.getDocument.mock.calls;
    expect(first?.[0].worker).toBe(pdfjs.workers[0]);
    expect(second?.[0].worker).toBe(pdfjs.workers[0]);
    expect(pdfjs.workers[0]?.destroy).not.toHaveBeenCalled();
    expect(ports.startPdfWorker).toHaveBeenCalledOnce();
  });

  it("opens with nothing from the file allowed to run and nothing fetched", async () => {
    const { openPdf } = await import("./pdfDocument");
    pdfjs.getDocument.mockReturnValueOnce(task(Promise.resolve(document(1))));
    await openPdf(new Uint8Array([1]));
    expect(pdfjs.getDocument.mock.calls[0]?.[0]).toMatchObject({
      enableXfa: false,
      useWasm: false,
      disableWorkerRendering: true,
      disableRange: true,
      disableStream: true,
      disableAutoFetch: true,
      useWorkerFetch: false,
    });
  });

  it("reads a PDF the worker never answers for as unreadable, and gives the next PDF a new worker", async () => {
    vi.useFakeTimers();
    const { openPdf, PDF_WORK_TIMEOUT_MS } = await import("./pdfDocument");
    const stuck = task(new Promise(() => undefined));
    pdfjs.getDocument
      .mockReturnValueOnce(stuck)
      .mockReturnValueOnce(task(Promise.resolve(document(2))));

    const opening = openPdf(new Uint8Array([1]));
    await vi.advanceTimersByTimeAsync(PDF_WORK_TIMEOUT_MS);
    expect(await opening).toEqual({ status: "unreadable" });
    expect(stuck.destroy).toHaveBeenCalled();
    expect(ports.started[0]?.terminate).toHaveBeenCalledOnce();

    expect(await openPdf(new Uint8Array([2]))).toMatchObject({ status: "open" });
    expect(ports.startPdfWorker).toHaveBeenCalledTimes(2);
    expect(pdfjs.getDocument.mock.calls[1]?.[0].worker).toBe(pdfjs.workers[1]);
  });

  it("says a password-protected PDF asks for a password and a broken one is damaged", async () => {
    const { openPdf } = await import("./pdfDocument");
    pdfjs.getDocument
      .mockReturnValueOnce(task(Promise.reject(new pdfjs.PasswordException("No password given"))))
      .mockReturnValueOnce(task(Promise.reject(new Error("Invalid PDF structure."))));
    expect(await openPdf(new Uint8Array([1]))).toEqual({ status: "password" });
    expect(await openPdf(new Uint8Array([2]))).toEqual({ status: "damaged" });
  });

  it("reads a worker that cannot start as unreadable rather than waiting", async () => {
    const { openPdf } = await import("./pdfDocument");
    ports.startPdfWorker.mockImplementationOnce(() => {
      throw new Error("Failed to load worker script");
    });
    expect(await openPdf(new Uint8Array([1]))).toEqual({ status: "unreadable" });
  });

  it("keeps the worker a newer PDF is on when a PDF let go of mid-load times out later", async () => {
    vi.useFakeTimers();
    const { openPdf, PDF_WORK_TIMEOUT_MS } = await import("./pdfDocument");
    const stuck = task(new Promise(() => undefined));
    pdfjs.getDocument
      .mockReturnValueOnce(stuck)
      .mockReturnValueOnce(task(Promise.resolve(document(2))))
      .mockReturnValueOnce(task(Promise.resolve(document(1))));

    // The first PDF's dialog closed while it loaded; the second opened on the same worker.
    const first = openPdf(new Uint8Array([1]));
    const second = await openPdf(new Uint8Array([2]));
    expect(second.status).toBe("open");
    await vi.advanceTimersByTimeAsync(PDF_WORK_TIMEOUT_MS);
    expect(await first).toEqual({ status: "unreadable" });
    expect(ports.started[0]?.terminate).not.toHaveBeenCalled();
    expect(pdfjs.workers[0]?.destroy).not.toHaveBeenCalled();

    // The next PDF is not sent to the worker that timed out, and that worker
    // ends once the PDF still on it closes.
    expect(await openPdf(new Uint8Array([3]))).toMatchObject({ status: "open" });
    expect(ports.startPdfWorker).toHaveBeenCalledTimes(2);
    if (second.status === "open") second.pages.close();
    expect(ports.started[0]?.terminate).toHaveBeenCalledOnce();
    expect(ports.started[1]?.terminate).not.toHaveBeenCalled();
  });

  it("keeps the worker when a drawing let go of while it waited for its page times out", async () => {
    vi.useFakeTimers();
    const { openPdf, PDF_WORK_TIMEOUT_MS } = await import("./pdfDocument");
    const waiting = { ...document(3), getPage: vi.fn(() => new Promise(() => undefined)) };
    pdfjs.getDocument
      .mockReturnValueOnce(task(Promise.resolve(waiting)))
      .mockReturnValueOnce(task(Promise.resolve(document(1))));
    const opened = await openPdf(new Uint8Array([1]));
    if (opened.status !== "open") throw new Error("The PDF did not open.");

    const drawing = opened.pages.draw(1, {} as HTMLCanvasElement, 600);
    drawing.cancel();
    await vi.advanceTimersByTimeAsync(PDF_WORK_TIMEOUT_MS);
    expect(await drawing.done).toEqual({ status: "cancelled" });

    expect(await openPdf(new Uint8Array([2]))).toMatchObject({ status: "open" });
    expect(ports.startPdfWorker).toHaveBeenCalledOnce();
  });
});
