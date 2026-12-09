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
  return { numPages: pageCount, loadingTask: { destroy: vi.fn(async () => undefined) } };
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
