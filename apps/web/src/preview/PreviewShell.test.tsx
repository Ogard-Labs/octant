import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PreviewClient } from "@octant/client-runtime/preview-client";
import { decodeWorkspaceTabId } from "@octant/contracts/shell";
import {
  decodePreviewSourceVersion,
  type PreviewChunksReply,
  type PreviewManifest,
} from "@octant/contracts/previews";
import { describe, expect, it, vi } from "vitest";
import { PreviewShell } from "./PreviewShell";
import { PreviewWorkspaceTab } from "./PreviewWorkspaceTab";
import { buildChunk, buildManifest } from "./previewViewTestModel";
import type { PreviewControllerModel } from "./usePreviewController";

function renderTab(manifest: PreviewManifest, readChunks: PreviewClient["readChunks"]) {
  const target = manifest.target;
  const client: PreviewClient = {
    open: vi.fn<PreviewClient["open"]>().mockResolvedValue({ kind: "limited-fidelity", manifest }),
    refresh: vi.fn(),
    readChunks,
    cancel: vi.fn(),
    handoff: vi.fn(),
  };
  const tab = {
    ...target,
    kind: "preview" as const,
    id: decodeWorkspaceTabId("00000000-0000-4000-8000-000000000901"),
    mode: "work" as const,
    title: target.displayName,
    targetKind: target.kind,
  };
  const view = render(<PreviewWorkspaceTab tab={tab} client={client} />);
  return { ...view, client, tab };
}

describe("Refreshing a file preview", () => {
  it("keeps the slide chosen while refreshing without taking focus back from another pane", async () => {
    const manifest = buildManifest({ kind: "slides", displayName: "review.pptx" });
    const slides = (text: string): PreviewChunksReply => ({
      kind: "chunks",
      chunks: ["First", text].map((slideText, sequence) =>
        buildChunk({
          kind: "slides",
          sequence,
          isFinal: sequence === 1,
          descriptor: { kind: "slides", slide: sequence + 1 },
          payload: { kind: "slides", slideText },
        }),
      ),
    });
    const pending = Promise.withResolvers<PreviewChunksReply>();
    renderTab(
      manifest,
      vi
        .fn<PreviewClient["readChunks"]>()
        .mockResolvedValueOnce(slides("Before"))
        .mockReturnValueOnce(pending.promise),
    );
    const other = render(<textarea aria-label="Another pane" defaultValue="Draft" />);
    fireEvent.click(await screen.findByRole("button", { name: "Refresh preview" }));
    fireEvent.click(screen.getByRole("button", { name: "Next slide" }));
    const draft = other.getByRole("textbox");
    draft.focus();
    await act(async () => pending.resolve(slides("After")));
    expect(screen.getByRole("document", { name: "Slide 2 text" })).toHaveTextContent("After");
    expect(draft).toHaveFocus();
  });

  it("keeps the page and scroll until a new version has arrived in full, then forgets them after revocation", async () => {
    const manifest = buildManifest({ kind: "pdf", displayName: "report.pdf" });
    const sourceVersion = decodePreviewSourceVersion({
      ...manifest.sourceVersion,
      contentSha256: "1".repeat(64),
    });
    const page = (sequence: number, pageText: string) =>
      buildChunk({
        kind: "pdf",
        sequence,
        descriptor: { kind: "pdf", page: sequence + 1 },
        payload: { kind: "pdf", pageText },
        isFinal: sequence === 1,
      });
    const last = Promise.withResolvers<PreviewChunksReply>();
    const readChunks = vi
      .fn<PreviewClient["readChunks"]>()
      .mockResolvedValueOnce({ kind: "chunks", chunks: [page(0, "First"), page(1, "Old")] })
      .mockResolvedValueOnce({
        kind: "chunks",
        chunks: [{ ...page(0, "New first"), sourceVersion }],
      })
      .mockReturnValueOnce(last.promise)
      .mockResolvedValueOnce({ kind: "unauthorized", targetId: manifest.target.targetId })
      .mockResolvedValueOnce({ kind: "chunks", chunks: [page(0, "First"), page(1, "Old")] });
    const { client, tab, rerender } = renderTab(manifest, readChunks);
    fireEvent.click(await screen.findByRole("button", { name: "Next page" }));
    const scroller = screen.getByRole("document", { name: "Page 2 text" }).parentElement;
    if (!scroller) throw new Error("Missing page scroller");
    scroller.scrollTop = 160;
    vi.mocked(client.open).mockResolvedValueOnce({
      kind: "limited-fidelity",
      manifest: { ...manifest, sourceVersion },
    });
    const refresh = screen.getByRole("button", { name: "Refresh preview" });
    refresh.focus();
    await userEvent.setup().keyboard("{Enter}");
    await waitFor(() => expect(readChunks).toHaveBeenCalledTimes(3));
    expect(screen.getByText("Refreshing…")).toBeVisible();
    expect(refresh).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Open preview externally" })).toBeNull();
    expect(screen.getByRole("document")).toHaveTextContent("Old");
    await act(async () =>
      last.resolve({ kind: "chunks", chunks: [{ ...page(1, "Revised"), sourceVersion }] }),
    );
    const updated = screen.getByRole("document", { name: "Page 2 text" });
    expect(updated).toHaveTextContent("Revised");
    expect(updated.parentElement).toBe(scroller);
    expect(scroller.scrollTop).toBe(160);
    expect(refresh).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Refresh preview" }));
    expect(await screen.findByText(/do not have access/)).toBeVisible();
    expect(screen.queryByRole("document")).toBeNull();
    rerender(<PreviewWorkspaceTab tab={tab} client={undefined} />);
    rerender(<PreviewWorkspaceTab tab={tab} client={client} />);
    expect(await screen.findByRole("document", { name: "Page 1 text" })).toHaveTextContent("First");
  });

  it("keeps the worksheet by name across reorder, retains its cell and clamps a smaller grid", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({ kind: "workbook", displayName: "prices.xlsx" });
    const sheet = (sequence: number, worksheetName: string, value?: string) =>
      buildChunk({
        kind: "workbook",
        sequence,
        descriptor: {
          kind: "workbook",
          worksheet: sequence + 1,
          startRow: 1,
          endRow: 2,
          startColumn: 1,
          endColumn: value === undefined ? 1 : 2,
        },
        payload: {
          kind: "workbook",
          worksheetName,
          ...(value === undefined
            ? {}
            : { cellDetails: [{ row: 2, column: 2, result: "cached" as const, formula: "A2*2" }] }),
          rows:
            value === undefined
              ? [["A"], ["Small"]]
              : [
                  ["A", "B"],
                  ["X", value],
                ],
        },
        isFinal: sequence === 1,
      });
    renderTab(
      manifest,
      vi
        .fn<PreviewClient["readChunks"]>()
        .mockResolvedValueOnce({
          kind: "chunks",
          chunks: [sheet(0, "Plan"), sheet(1, "Actual", "12")],
        })
        .mockResolvedValueOnce({
          kind: "chunks",
          chunks: [sheet(0, "Actual", "23"), sheet(1, "Plan")],
        })
        .mockResolvedValueOnce({ kind: "chunks", chunks: [sheet(0, "Actual"), sheet(1, "Plan")] })
        .mockResolvedValueOnce({ kind: "chunks", chunks: [sheet(0, "Plan"), sheet(1, "Next")] }),
    );
    await user.click(await screen.findByRole("tab", { name: "Actual" }));
    await user.click(screen.getByRole("gridcell", { name: "12" }));
    const bar = screen.getByRole("status", { name: "Formula bar" });
    expect(bar).toHaveTextContent(/B2.*=A2\*2.*Cached result 12/);
    const panel = screen.getByRole("tabpanel");
    panel.scrollLeft = 57;
    panel.scrollTop = 30;
    const refresh = () => user.click(screen.getByRole("button", { name: "Refresh preview" }));
    await refresh();
    expect(await screen.findByRole("gridcell", { name: "23" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("gridcell", { name: "23" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Actual" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toBe(panel);
    expect([panel.scrollLeft, panel.scrollTop]).toEqual([57, 30]);
    expect(bar).toHaveTextContent(/B2.*=A2\*2.*Cached result 23/);
    await refresh();
    expect(await screen.findByRole("gridcell", { name: "Small" })).toHaveAttribute("tabindex", "0");
    expect(bar).toHaveTextContent(/A2.*Small/);
    expect(bar).not.toHaveTextContent("Cached");
    await refresh();
    expect(await screen.findByRole("grid", { name: "Plan" })).toBeVisible();
    expect(screen.getByRole("gridcell", { name: "A" })).toHaveAttribute("tabindex", "0");
  });

  function paragraphs(...blocks: string[]): PreviewChunksReply {
    return {
      kind: "chunks",
      chunks: blocks.map((text, sequence) =>
        buildChunk({
          kind: "document",
          sequence,
          descriptor: { kind: "document", blockIndex: sequence },
          payload: { kind: "document", text },
          isFinal: sequence === blocks.length - 1,
        }),
      ),
    };
  }

  it("clears a selection when refresh removes the paragraph containing its end", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({ kind: "document", displayName: "report.docx" });
    renderTab(
      manifest,
      vi
        .fn<PreviewClient["readChunks"]>()
        .mockResolvedValueOnce(paragraphs("First paragraph.", "Second paragraph."))
        .mockResolvedValueOnce(paragraphs("First paragraph.")),
    );
    const start = (await screen.findByText("First paragraph.")).firstChild;
    const end = screen.getByText("Second paragraph.").firstChild;
    if (!start || !end) throw new Error("Missing paragraphs");
    document.getSelection()?.setBaseAndExtent(start, 6, end, 6);
    expect(document.getSelection()?.toString()).toBe("paragraph.Second");
    await user.click(screen.getByRole("button", { name: "Refresh preview" }));
    await waitFor(() => expect(screen.queryByText("Second paragraph.")).toBeNull());
    expect(document.getSelection()?.toString()).toBe("");
  });

  it("preserves a selection in revised document text only while the selected passage still matches", async () => {
    const user = userEvent.setup();
    const manifest = buildManifest({ kind: "document", displayName: "report.docx" });
    renderTab(
      manifest,
      vi
        .fn<PreviewClient["readChunks"]>()
        .mockResolvedValueOnce(paragraphs("Read this paragraph."))
        .mockResolvedValueOnce(paragraphs("Read this revision."))
        .mockResolvedValueOnce(paragraphs("Read that revision.")),
    );
    const passage = (await screen.findByText("Read this paragraph.")).firstChild;
    if (!passage) throw new Error("Missing passage");
    document.getSelection()?.setBaseAndExtent(passage, 9, passage, 5);
    await user.click(screen.getByRole("button", { name: "Refresh preview" }));
    await screen.findByText("Read this revision.");
    expect(document.getSelection()?.toString()).toBe("this");
    expect(document.getSelection()?.anchorOffset).toBe(9);
    await user.click(screen.getByRole("button", { name: "Refresh preview" }));
    await screen.findByText("Read that revision.");
    expect(document.getSelection()?.toString()).toBe("");
  });
});

describe("PreviewShell structured registry fold", () => {
  it("renders a PDF through PreviewRegistry when the controller carries a manifest", () => {
    const manifest = buildManifest({
      kind: "pdf",
      displayName: "report.pdf",
      fidelity: { level: "limited", notice: "Text extraction only." },
      bounds: { pages: 1 },
    });
    const model: PreviewControllerModel = {
      status: "ready",
      target: manifest.target,
      manifest,
      manifestKind: "pdf",
      sourceVersion: manifest.sourceVersion,
      chunks: [
        buildChunk({
          kind: "pdf",
          sequence: 0,
          descriptor: { kind: "pdf", page: 1 },
          payload: { kind: "pdf", pageText: "Shell PDF body" },
          isFinal: true,
        }),
      ],
      canRetry: false,
      canRevealInFinder: true,
      canQuickLook: true,
      canOpenExternally: true,
    };
    render(<PreviewShell target={manifest.target} model={model} />);
    expect(screen.getByText("Text extraction only.")).toBeInTheDocument();
    expect(screen.getByRole("document", { name: "Page 1 text" })).toHaveTextContent(
      "Shell PDF body",
    );
  });

  it("offers authenticated handoff actions from truthful capabilities", async () => {
    const onHandoff = vi.fn(async () => undefined);
    const manifest = buildManifest({
      kind: "pdf",
      displayName: "report.pdf",
      bounds: { pages: 1 },
    });
    const model: PreviewControllerModel = {
      status: "ready",
      target: manifest.target,
      manifest,
      manifestKind: "pdf",
      sourceVersion: manifest.sourceVersion,
      chunks: [],
      canRetry: false,
      canRevealInFinder: true,
      canQuickLook: true,
      canOpenExternally: true,
    };
    render(<PreviewShell target={manifest.target} model={model} onHandoff={onHandoff} />);
    expect(screen.getByRole("button", { name: "Show preview in Finder" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open preview in Quick Look" })).toBeInTheDocument();
    await screen.getByRole("button", { name: "Open preview externally" }).click();
    expect(onHandoff).toHaveBeenCalledWith("open-external");
  });

  it("hides native handoff actions after the preview source becomes stale", () => {
    const onHandoff = vi.fn(async () => undefined);
    const manifest = buildManifest({
      kind: "pdf",
      displayName: "report.pdf",
      bounds: { pages: 1 },
    });
    const model: PreviewControllerModel = {
      status: "stale",
      target: manifest.target,
      manifest,
      manifestKind: "pdf",
      sourceVersion: manifest.sourceVersion,
      chunks: [],
      canRetry: true,
      canRevealInFinder: true,
      canQuickLook: true,
      canOpenExternally: false,
    };
    render(<PreviewShell target={manifest.target} model={model} onHandoff={onHandoff} />);
    expect(screen.queryByRole("button", { name: "Show preview in Finder" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open preview in Quick Look" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open preview externally" })).toBeNull();
  });

  it("offers cancellation while a native handoff is pending", async () => {
    const onCancelHandoff = vi.fn();
    const manifest = buildManifest({
      kind: "pdf",
      displayName: "report.pdf",
      bounds: { pages: 1 },
    });
    const model: PreviewControllerModel = {
      status: "ready",
      target: manifest.target,
      manifest,
      manifestKind: "pdf",
      sourceVersion: manifest.sourceVersion,
      chunks: [],
      canRetry: false,
      canRevealInFinder: true,
      canQuickLook: true,
      canOpenExternally: true,
    };
    render(
      <PreviewShell
        target={manifest.target}
        model={model}
        onHandoff={vi.fn(async () => undefined)}
        handoffPending
        onCancelHandoff={onCancelHandoff}
      />,
    );
    await screen.getByRole("button", { name: "Cancel native preview handoff" }).click();
    expect(onCancelHandoff).toHaveBeenCalledOnce();
  });

  it("surfaces a handoff status message without disclosing a path", () => {
    const manifest = buildManifest({
      kind: "pdf",
      displayName: "report.pdf",
      bounds: { pages: 1 },
    });
    const model: PreviewControllerModel = {
      status: "ready",
      target: manifest.target,
      manifest,
      manifestKind: "pdf",
      sourceVersion: manifest.sourceVersion,
      chunks: [],
      canRetry: false,
      canRevealInFinder: false,
      canQuickLook: false,
      canOpenExternally: false,
    };
    render(
      <PreviewShell
        target={manifest.target}
        model={model}
        handoffMessage="Opened in the native application."
      />,
    );
    expect(screen.getByText("Opened in the native application.")).toBeInTheDocument();
    expect(screen.queryByText(/\/private\//)).toBeNull();
  });
});
