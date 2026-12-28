import { buildChunk, buildManifest } from "../preview/previewViewTestModel";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import DocumentModule from "../dockModules/DocumentModule";
import { DockDocumentTool } from "./DockDocumentTool";
import { FileDisplayMaskContext } from "../privacy/displayMask";

const threadId = "10000000-0000-4000-8000-000000000001" as never;
const checkoutId = "20000000-0000-4000-8000-000000000002" as never;

function client(text: string) {
  return {
    openFile: vi.fn(async () => ({
      status: "editable" as const,
      fileId: "30000000-0000-4000-8000-000000000003",
      metadata: {
        identity: { device: "1", inode: "2" },
        byteLength: text.length,
        modifiedNanoseconds: "1",
        digest: "a".repeat(64),
      },
      content: {
        contentId: "40000000-0000-4000-8000-000000000004",
        digest: "a".repeat(64),
        byteLength: text.length,
      },
    })),
    content: vi.fn(async () => new TextEncoder().encode(text)),
  };
}

describe("the dock Document tool", () => {
  it("masks the written document path and fallback Markdown while retaining the original editor target", async () => {
    const checkoutThreadClient = client(
      "# owner@example.test\n\n[Notes](https://host.internal/private)",
    );
    const path = "docs/owner@example.test.md";
    const onOpenFile = vi.fn();
    const view = (enabled: boolean) => (
      <FileDisplayMaskContext value={{ enabled }}>
        <DockDocumentTool
          checkoutId={checkoutId}
          client={checkoutThreadClient as never}
          onOpenFile={onOpenFile}
          path={path}
          threadId={threadId}
        />
      </FileDisplayMaskContext>
    );
    const mounted = render(view(true));
    expect(await screen.findByRole("article", { name: "docs/••••" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "••••" })).toBeVisible();
    expect(mounted.container.innerHTML).not.toMatch(/owner@|host\.internal/);
    fireEvent.click(screen.getByRole("button", { name: "Open in editor" }));
    expect(onOpenFile).toHaveBeenCalledWith(path);
    mounted.rerender(view(false));
    expect(screen.getByRole("article", { name: path })).toBeVisible();
    expect(checkoutThreadClient.openFile).toHaveBeenCalledOnce();
  });

  it("reads a Markdown document the thread wrote through the host-authorized file open", async () => {
    const checkoutThreadClient = client("# Handoff\n\nWhat was **done**.\n");
    render(
      <DockDocumentTool
        checkoutId={checkoutId}
        client={checkoutThreadClient as never}
        onOpenFile={vi.fn()}
        path="docs/handoff.md"
        threadId={threadId}
      />,
    );
    expect(await screen.findByRole("heading", { name: "Handoff" })).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "docs/handoff.md" })).toBeInTheDocument();
    const path = screen.getByTitle("docs/handoff.md");
    expect(path).toHaveTextContent("docs/handoff.md");
    expect(path.querySelector(".middle-truncated-text__head")).toHaveTextContent("docs/");
    expect(path.querySelector(".middle-truncated-text__tail")).toHaveTextContent("handoff.md");
    expect(checkoutThreadClient.openFile).toHaveBeenCalledWith(
      threadId,
      checkoutId,
      "docs/handoff.md",
    );
  });

  it("opens only the currently loaded document in the thread editor", async () => {
    const onOpenFile = vi.fn();
    const subject = { mode: "code" as const, threadId, checkoutId };
    const { rerender } = render(
      <DocumentModule
        checkoutThreadClient={client("First draft") as never}
        onOpenFile={onOpenFile}
        subject={subject}
        writtenDocumentPath="draft.txt"
      />,
    );
    const edit = { name: "Open in editor" };
    fireEvent.click(await screen.findByRole("button", edit));
    expect(onOpenFile).toHaveBeenCalledWith("draft.txt");

    rerender(
      <DocumentModule
        checkoutThreadClient={client("# Itinerary") as never}
        onOpenFile={onOpenFile}
        subject={subject}
        writtenDocumentPath="plans/itinerary.md"
      />,
    );
    expect(screen.queryByText("First draft")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", edit)).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Itinerary" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", edit));
    expect(onOpenFile).toHaveBeenLastCalledWith("plans/itinerary.md");
  });

  it("shows plain text as text and says why a document cannot be shown", async () => {
    render(
      <DockDocumentTool
        checkoutId={checkoutId}
        client={client("plain notes") as never}
        onOpenFile={vi.fn()}
        path="NOTES.txt"
        threadId={threadId}
      />,
    );
    expect(await screen.findByText("plain notes")).toBeInTheDocument();

    render(
      <DockDocumentTool
        client={client("unused") as never}
        onOpenFile={vi.fn()}
        path="docs/handoff.md"
        threadId={threadId}
      />,
    );
    expect(
      await screen.findByText("This thread has no checkout to read from."),
    ).toBeInTheDocument();
  });
});

it.each(["work", "code"] as const)(
  "shows a read-only %s document and hands the exact target to a full tab",
  async (mode) => {
    const manifest = buildManifest({ kind: "document", displayName: "draft.docx" });
    const target = {
      ...manifest.target,
      ...(mode === "code" ? { checkoutThreadId: threadId } : {}),
    };
    const chunk = buildChunk({
      kind: "document",
      sequence: 0,
      descriptor: { kind: "document", blockIndex: 0 },
      payload: { kind: "document", text: "The chosen document" },
      isFinal: true,
    });
    const open = vi
      .fn()
      .mockResolvedValueOnce({ kind: "limited-fidelity", manifest: { ...manifest, target } })
      .mockResolvedValue({ kind: "unauthorized", targetId: target.targetId });
    const previewClient = {
      open,
      readChunks: vi.fn().mockResolvedValue({ kind: "chunks", chunks: [chunk] }),
      cancel: vi.fn(),
      text: vi.fn(),
    };
    const onOpenPreview = vi.fn();
    const onOpenFile = vi.fn();
    const subject = {
      mode,
      threadId,
      projectId: target.projectId,
      ...(mode === "code" ? { checkoutId } : {}),
    };
    render(
      <DocumentModule
        subject={subject}
        previewClient={previewClient as never}
        localDocuments={[{ target, origin: "Reports" }]}
        onOpenPreview={onOpenPreview}
        onOpenFile={onOpenFile}
      />,
    );
    expect(await screen.findByText("The chosen document")).toBeVisible();
    expect(screen.getByText(/Read only/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Open in tab" }));
    expect(onOpenPreview).toHaveBeenCalledWith(target);
    expect(onOpenFile).not.toHaveBeenCalled();
    expect(previewClient.text).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh preview" }));
    expect(await screen.findByText(/do not have access/)).toBeVisible();
    expect(screen.queryByText("The chosen document")).toBeNull();
    expect(screen.queryByRole("button", { name: "Open in tab" })).toBeNull();
  },
);
