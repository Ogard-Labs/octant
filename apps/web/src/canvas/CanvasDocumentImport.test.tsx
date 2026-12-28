import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { CanvasCreationContext } from "./CreateCanvasDraft";
import { CanvasCreatePanel } from "./CanvasCreatePanel";

const threadId = "11111111-1111-4111-8111-111111111111";

const chatContext: CanvasCreationContext = {
  hostId: "local" as import("@octant/contracts/host").HostId,
  mode: "chat",
  workspace: { kind: "chat-virtual", projectId: null },
  originThreadId: threadId as import("@octant/contracts/canvas-cards").CanvasOriginThreadId,
  requestedAuthority: {
    filesystem: false,
    shell: false,
    git: false,
    network: false,
    tools: true,
    subagents: false,
    executionPolicy: "plan",
    permissionPersistence: "current-session",
  },
  sourceManifest: [],
};

const card = { canvasId: "20000000-0000-4000-8000-000000000002", title: "Board update" };

describe("Import document on the Create Canvas panel", () => {
  it("sends a Word document as base64 in the thread's scope and says what was left out", async () => {
    const user = userEvent.setup();
    const importDocument = vi.fn().mockResolvedValue({
      kind: "imported",
      receipt: {},
      card,
      leftOut: { images: 2, markup: 0, truncated: true },
    });
    const onDocumentImported = vi.fn();
    const client = { create: vi.fn(), importDocument } as unknown as CanvasClient;
    render(
      <CanvasCreatePanel
        client={client}
        context={chatContext}
        onDocumentImported={onDocumentImported}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Import document…" }));
    const choose = await screen.findByRole("button", { name: "Choose a file…" });
    expect(choose).toHaveAccessibleDescription("Nothing chosen yet");
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff]);
    await user.upload(
      await screen.findByLabelText("File"),
      new File([bytes], "Board update.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    );
    // The chosen file is named in Octant's words, beside a button to choose another.
    expect(screen.getByRole("button", { name: "Choose another…" })).toHaveAccessibleDescription(
      "Board update.docx · Word document, 5 B",
    );
    await user.click(screen.getByRole("button", { name: "Import" }));

    await waitFor(() => expect(onDocumentImported).toHaveBeenCalledWith(card));
    expect(importDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "canvas-document-import",
        format: "word",
        content: "UEsDBP8=",
        fileName: "Board update.docx",
        mode: "chat",
        workspace: chatContext.workspace,
        originThreadId: threadId,
      }),
    );
    expect(importDocument.mock.calls[0]?.[0]).not.toHaveProperty("title");
    const result = screen.getByTestId("canvas-import-document-result");
    expect(within(result).getByText("“Board update” is ready")).toBeInTheDocument();
    const leftOut = within(result).getByTestId("canvas-import-document-left-out");
    expect(leftOut).toHaveTextContent("2 pictures");
    expect(leftOut).toHaveTextContent("the part past what one artifact holds");
  });

  it("sends a Markdown file as text with the typed title and shows the host's refusal", async () => {
    const user = userEvent.setup();
    const importDocument = vi.fn().mockResolvedValue({
      kind: "refused",
      reason: "empty",
      message: "This Markdown file holds nothing to import.",
    });
    const client = { create: vi.fn(), importDocument } as unknown as CanvasClient;
    render(<CanvasCreatePanel client={client} context={chatContext} />);

    await user.click(screen.getByRole("button", { name: "Import document…" }));
    await user.upload(
      await screen.findByLabelText("File"),
      new File(["<!-- nothing -->"], "notes.md", { type: "text/markdown" }),
    );
    await user.type(screen.getByLabelText("Title (optional)"), "Notes");
    await user.click(screen.getByRole("button", { name: "Import" }));

    expect(await screen.findByTestId("canvas-import-document-problem")).toHaveTextContent(
      "This Markdown file holds nothing to import.",
    );
    expect(importDocument).toHaveBeenCalledWith(
      expect.objectContaining({ format: "markdown", content: "<!-- nothing -->", title: "Notes" }),
    );
  });

  it("refuses a file past its format's bound without sending it, and Cancel returns to the create form", async () => {
    const user = userEvent.setup();
    const importDocument = vi.fn();
    const client = { create: vi.fn(), importDocument } as unknown as CanvasClient;
    render(<CanvasCreatePanel client={client} context={chatContext} />);

    await user.click(screen.getByRole("button", { name: "Import document…" }));
    await user.upload(
      await screen.findByLabelText("File"),
      new File(["x".repeat(1024 * 1024 + 1)], "long.md", { type: "text/markdown" }),
    );
    await user.click(screen.getByRole("button", { name: "Import" }));

    expect(await screen.findByTestId("canvas-import-document-problem")).toHaveTextContent(
      "This Markdown file is larger than 1 MB, the most Octant imports.",
    );
    expect(importDocument).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("canvas-import-document-form")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import document…" })).toBeInTheDocument();
  });

  it("offers no document import where the host has no route for it", () => {
    const client = { create: vi.fn() } as unknown as CanvasClient;
    render(<CanvasCreatePanel client={client} context={chatContext} />);
    expect(screen.queryByRole("button", { name: "Import document…" })).not.toBeInTheDocument();
  });
});
