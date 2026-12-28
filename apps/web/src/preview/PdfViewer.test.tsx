import { createHash, webcrypto } from "node:crypto";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { decodePreviewSourceVersion } from "@octant/contracts/previews";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { decodeCodeCheckoutId } from "@octant/contracts/checkout-threads";
import { decodeWorkspaceTabId } from "@octant/contracts/shell";
import { openPdf, type PdfPages, type PdfDrawOutcome } from "../composer/pdfDocument";
import DocumentModule from "../dockModules/DocumentModule";
import { FileDisplayMaskContext } from "../privacy/displayMask";
import { DocumentComposerContext } from "./documentComposer";
import { PreviewWorkspaceTab } from "./PreviewWorkspaceTab";
import { buildChunk, buildManifest } from "./previewViewTestModel";

vi.mock("../composer/pdfDocument", () => ({ openPdf: vi.fn() }));
const source = "%PDF-bounded";
const threadId = decodeThreadId("77777777-7777-4777-8777-777777777777");
const checkoutId = decodeCodeCheckoutId("88888888-8888-4888-8888-888888888888");

function fixture(mode: "code" | "work", bytes = source, versionBytes = bytes) {
  const base = buildManifest({ kind: "pdf", displayName: "brief.pdf", bounds: { pages: 2 } });
  const target = { ...base.target, ...(mode === "code" ? { checkoutThreadId: threadId } : {}) };
  const sourceVersion = decodePreviewSourceVersion({
    ...base.sourceVersion,
    contentSha256: createHash("sha256").update(versionBytes).digest("hex"),
    byteSize: versionBytes.length,
  });
  const manifest = {
    ...base,
    target,
    sourceVersion,
    byteSize: versionBytes.length,
    capabilities: { ...base.capabilities, canZoom: true },
  };
  const chunks = ["First", "Second"].map((pageText, sequence) => ({
    ...buildChunk({
      kind: "pdf",
      sequence,
      descriptor: { kind: "pdf", page: sequence + 1 },
      payload: {
        kind: "pdf",
        pageText,
        ...(sequence === 0 ? { sourceBase64: btoa(bytes), pageObjectNumbers: [3, 5] } : {}),
      },
      isFinal: sequence === 1,
    }),
    sourceVersion,
  }));
  const client = {
    open: vi.fn().mockResolvedValue({ kind: "limited-fidelity", manifest }),
    refresh: vi.fn().mockResolvedValue({ kind: "limited-fidelity", manifest }),
    readChunks: vi.fn().mockResolvedValue({ kind: "chunks", chunks }),
    handoff: vi.fn(),
    cancel: vi.fn().mockResolvedValue({ kind: "cancelled" }),
  };
  const subject = {
    mode,
    threadId,
    projectId: target.projectId,
    ...(mode === "code" ? { checkoutId } : {}),
  };
  const append = vi.fn(() => true);
  const dock = (masked = false) => (
    <FileDisplayMaskContext value={{ enabled: masked }}>
      <DocumentComposerContext value={{ ...subject, checkoutId: subject.checkoutId, append }}>
        <DocumentModule
          subject={subject}
          previewClient={client}
          onOpenFile={vi.fn()}
          localDocuments={[{ target, origin: "Local" }]}
        />
      </DocumentComposerContext>
    </FileDisplayMaskContext>
  );
  const tab = (
    <PreviewWorkspaceTab
      tab={{
        ...target,
        kind: "preview",
        mode,
        title: target.displayName,
        targetKind: target.kind,
        id: decodeWorkspaceTabId("00000000-0000-4000-8000-000000000901"),
      }}
      client={client}
    />
  );
  return { dock, tab, client, target, sourceVersion, append, manifest, chunks };
}

const cancel = vi.fn();
const close = vi.fn();
const draw = vi.fn<PdfPages["draw"]>((page, _canvas, _width, selection) => {
  selection?.layer.append("Selectable " + page);
  return { done: Promise.resolve({ status: "drawn", aspect: 0.75 }), cancel };
});
const pages = { pageCount: 2, draw, close, text: vi.fn() };
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(readonly callback: ResizeObserverCallback) {}
      observe(target: Element) {
        this.callback([{ target, contentRect: { width: 400 } } as ResizeObserverEntry], this);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  vi.mocked(openPdf).mockResolvedValue({ status: "open", pages });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it.each(["work", "code"] as const)(
  "draws the current %s page, keeps zoom and rechecks its quote",
  async (mode) => {
    const { dock, client, target, sourceVersion, append } = fixture(mode);
    const view = render(dock());
    const page = await screen.findByRole("document", { name: "Page 1 of 2" });
    expect(client.readChunks).toHaveBeenCalledWith(
      target,
      sourceVersion,
      0,
      expect.any(AbortSignal),
      true,
    );
    expect(new TextDecoder().decode(vi.mocked(openPdf).mock.calls[0]?.[0])).toBe(source);
    expect(page).toHaveTextContent("Selectable 1");
    expect(draw.mock.calls.at(-1)?.[3]?.pageObjectNumber).toBe(3);
    expect(view.container.querySelectorAll("canvas")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(view.container.querySelector(".preview-pdf__sheet")).toHaveStyle({ width: "125%" });
    expect(draw.mock.calls.at(-1)?.[2]).toBe(500);
    fireEvent.keyDown(page, { key: "ArrowRight" });
    await screen.findByText("Selectable 2");
    expect(draw.mock.calls.at(-1)?.[3]?.pageObjectNumber).toBe(5);
    expect(screen.getByRole("document", { name: "Page 2 of 2" })).toHaveFocus();
    expect(cancel).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh preview" }));
    await waitFor(() => expect(client.readChunks).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("125%")).toBeVisible();
    expect(screen.getByRole("document")).toHaveTextContent("Selectable 2");
    fireEvent.click(screen.getByRole("button", { name: "Fit to width" }));
    expect(screen.getByText("100%")).toBeVisible();
    fireEvent.click(await screen.findByRole("button", { name: "Quote page 2" }));
    await waitFor(() => expect(append).toHaveBeenCalledOnce());
    expect(client.refresh).toHaveBeenCalledWith(target, sourceVersion);
    expect(append).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        text: "Second",
        source: expect.stringContaining(sourceVersion.contentSha256),
      }),
    );
    expect(close).not.toHaveBeenCalled();
    client.refresh.mockResolvedValueOnce({ kind: "unauthorized", targetId: target.targetId });
    fireEvent.click(screen.getByRole("button", { name: "Quote page 2" }));
    expect(await screen.findByText(/do not have access/)).toBeVisible();
    expect(view.container.querySelector("canvas")).toBeNull();
    expect(append).toHaveBeenCalledOnce();
    // React runs the PDF's cleanup effect after detaching the canvas.
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
  },
);

it("omits the source request and removes an existing drawing immediately under file masking", async () => {
  const { dock, client } = fixture("work");
  const { rerender, container } = render(dock());
  await screen.findByText("Selectable 1");
  rerender(dock(true));
  expect(container.querySelector("canvas")).toBeNull();
  expect(await screen.findByRole("document")).toHaveTextContent("First");
  expect(client.readChunks.mock.calls.at(-1)).toHaveLength(4);
  expect(openPdf).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});

it("checks the current display scope when a pending open identifies a PDF", async () => {
  const { dock, client, manifest } = fixture("code");
  const pending = Promise.withResolvers<{ kind: "limited-fidelity"; manifest: typeof manifest }>();
  client.open.mockReturnValueOnce(pending.promise);
  const { rerender } = render(dock());
  rerender(dock(true));
  await act(async () => pending.resolve({ kind: "limited-fidelity", manifest }));
  expect(await screen.findByRole("document")).toHaveTextContent("First");
  expect(client.open).toHaveBeenCalledOnce();
  expect(client.readChunks).toHaveBeenCalledOnce();
  expect(client.readChunks.mock.calls[0]).toHaveLength(4);
  expect(openPdf).not.toHaveBeenCalled();
});

it("refuses a wrong digest even for a matching byte count", async () => {
  const digest = vi.spyOn(webcrypto.subtle, "digest");
  const { tab } = fixture("code", "%PDF-mislead", source);
  render(tab);
  await waitFor(() => expect(digest).toHaveBeenCalledOnce());
  await act(async () => {
    await digest.mock.results[0]?.value;
  });
  digest.mockRestore();
  expect(screen.getByRole("document")).toHaveTextContent("First");
  expect(openPdf).not.toHaveBeenCalled();
});

it("keeps the page size and shows progress through a slow redraw, then restores text on failure", async () => {
  const { container } = render(fixture("work").tab);
  const page = await screen.findByRole("document", { name: "Page 1 of 2" });
  const sheet = container.querySelector(".preview-pdf__sheet");
  const pending = Promise.withResolvers<PdfDrawOutcome>();
  draw.mockReturnValueOnce({ done: pending.promise, cancel });
  fireEvent.keyDown(page, { key: "ArrowRight" });
  expect(page).toHaveAttribute("aria-busy", "true");
  expect(screen.getByText("Loading page 2…")).toBeVisible();
  expect(sheet).toHaveStyle({ aspectRatio: "0.75" });
  expect(sheet).toBeVisible();
  expect(container.querySelector("canvas")).toBeNull();
  await act(async () => pending.resolve({ status: "failed" }));
  expect(page).toHaveAttribute("aria-busy", "false");
  expect(page).toHaveTextContent("Second");
  expect(sheet).not.toBeVisible();
});

it.each(["unchanged", "changed", "moved", "cleared"] as const)(
  "restores only matching, untouched selection endpoints after a PDF revision (%s)",
  async (scenario) => {
    const { dock, client } = fixture("work");
    const { container } = render(dock());
    const initial = (await screen.findByText("Selectable 1")).firstChild;
    if (!(initial instanceof Text)) throw Error("Missing selectable text");
    const selection = document.getSelection();
    selection?.setBaseAndExtent(initial, 6, initial, 2);
    expect(selection?.toString()).toBe("lect");
    const { manifest, chunks } = fixture("work", "%PDF-revised");
    client.open.mockResolvedValueOnce({ kind: "limited-fidelity", manifest });
    client.readChunks.mockResolvedValueOnce({ kind: "chunks", chunks });
    const pending = Promise.withResolvers<PdfDrawOutcome>();
    draw.mockImplementationOnce((_page, _canvas, _width, selection) => {
      const span = document.createElement("span");
      span.textContent = scenario === "changed" ? "altered" : "ectable version two";
      selection?.layer.append("Sel", span);
      return { done: pending.promise, cancel };
    });
    fireEvent.click(screen.getByRole("button", { name: "Refresh preview" }));
    await screen.findByText("Loading page 1…");
    await waitFor(() => expect(draw).toHaveBeenCalledTimes(2));
    expect(container.querySelector("canvas")).toBeNull();
    expect(selection?.toString()).toBe("");
    if (scenario === "moved" || scenario === "cleared") {
      const title = container.querySelector(".preview-viewer__title")?.firstChild;
      if (!(title instanceof Text)) throw Error("Missing title");
      selection?.setBaseAndExtent(title, 0, title, 5);
      if (scenario === "cleared") {
        fireEvent(document, new Event("selectionchange"));
        selection?.removeAllRanges();
      }
    }
    await act(async () => pending.resolve({ status: "drawn", aspect: 0.75 }));
    expect(screen.queryByText("Loading page 1…")).toBeNull();
    if (scenario === "unchanged") {
      expect(selection?.toString()).toBe("lect");
      expect(selection?.anchorOffset).toBe(3);
      expect(selection?.focusOffset).toBe(2);
    } else {
      expect(selection?.toString()).toBe(scenario === "moved" ? "brief" : "");
    }
  },
);

it("discards a late drawing in a full Code tab and falls back when the next page fails", async () => {
  const pending = Promise.withResolvers<PdfDrawOutcome>();
  draw
    .mockReturnValueOnce({ done: pending.promise, cancel })
    .mockReturnValueOnce({ done: Promise.resolve({ status: "failed" }), cancel });
  const { tab } = fixture("code");
  const { container } = render(tab);
  await waitFor(() => expect(draw).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  await act(async () => pending.resolve({ status: "drawn", aspect: 1 }));
  expect(cancel).toHaveBeenCalled();
  expect(screen.getByRole("document")).toHaveTextContent("Second");
  expect(container.querySelector("canvas")).toBeNull();
  expect(screen.queryByRole("group", { name: "PDF zoom" })).toBeNull();
});

it("keeps readable text if the rendered page lost its selectable layer", async () => {
  draw.mockReturnValueOnce({ done: Promise.resolve({ status: "drawn", aspect: 1 }), cancel });
  const { container } = render(fixture("work").tab);
  await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
  expect(screen.getByRole("document")).toHaveTextContent("First");
  expect(container.querySelector("canvas")).toBeNull();
});

it("closes a PDF with a different page count and keeps the host text", async () => {
  vi.mocked(openPdf).mockResolvedValueOnce({ status: "open", pages: { ...pages, pageCount: 3 } });
  render(fixture("work").tab);
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(screen.getByRole("document")).toHaveTextContent("First");
  expect(draw).not.toHaveBeenCalled();
});
