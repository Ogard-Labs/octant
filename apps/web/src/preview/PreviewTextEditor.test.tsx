import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { decodePreviewTarget, type PreviewChunksReply } from "@octant/contracts/previews";
import { decodeWorkspaceTabId } from "@octant/contracts/shell";
import { PreviewTextEditor } from "./PreviewTextEditor";
import { FileDisplayMaskContext } from "../privacy/displayMask";
import { PreviewWorkspaceTab } from "./PreviewWorkspaceTab";
import { buildChunk, buildManifest } from "./previewViewTestModel";
import type { PreviewClient } from "@octant/client-runtime/preview-client";

vi.mock("../checkout/MonacoEditorAdapter", () => ({
  MonacoEditorAdapter: (props: { value: string; onChange: (text: string) => void }) => (
    <textarea
      className="resize-none"
      aria-label="Source text"
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    />
  ),
}));
vi.mock("../checkout/MonacoDiffAdapter", () => ({
  MonacoDiffAdapter: (props: { original: string; modified: string }) => (
    <pre aria-label="Comparison">
      {props.original} → {props.modified}
    </pre>
  ),
}));
const target = decodePreviewTarget({
  targetId: "11111111-1111-4111-8111-111111111111",
  projectId: "22222222-2222-4222-8222-222222222222",
  hostId: "33333333-3333-4333-8333-333333333333",
  kind: "file",
  opaqueRef: "notes",
  displayName: "notes.md",
});
const ready = {
  kind: "ready" as const,
  fileKey: "c".repeat(64),
  text: "# Original\n",
  revision: "a".repeat(64),
};
function client(): PreviewClient & Required<Pick<PreviewClient, "text">> {
  return {
    open: vi.fn(),
    refresh: vi.fn(),
    readChunks: vi.fn(),
    cancel: vi.fn(),
    handoff: vi.fn(),
    text: vi.fn().mockResolvedValue(ready),
  };
}
describe("Work source editing", () => {
  it("withholds the source model and restores its private draft without saving or reading again", async () => {
    const api = client();
    const view = (enabled: boolean) => (
      <FileDisplayMaskContext value={{ enabled }}>
        <PreviewTextEditor target={target} client={api}>
          <p>Preview body</p>
        </PreviewTextEditor>
      </FileDisplayMaskContext>
    );
    const mounted = render(view(false));
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    const editor = await screen.findByLabelText("Source text");
    fireEvent.change(editor, { target: { value: "private edit" } });
    mounted.rerender(view(true));
    expect(screen.getByText("Preview body")).toBeVisible();
    expect(screen.queryByLabelText("Source text")).toBeNull();
    expect(mounted.container.innerHTML).not.toContain("private edit");
    mounted.rerender(view(false));
    expect(await screen.findByLabelText("Source text")).toHaveValue("private edit");
    expect(api.text).toHaveBeenCalledOnce();
  });

  it("keeps memory-only edits through reauthorization for the same physical file only", async () => {
    localStorage.clear();
    const api = client();
    const manifest = buildManifest({ kind: "markdown", displayName: target.displayName });
    vi.mocked(api.open).mockResolvedValue({
      kind: "limited-fidelity",
      manifest: {
        ...manifest,
        target,
        capabilities: { ...manifest.capabilities, canEditInMonaco: true },
      },
    });
    vi.mocked(api.readChunks).mockResolvedValue({ kind: "chunks", chunks: [] });
    const view = (bindingKey: string) => (
      <PreviewWorkspaceTab
        client={api}
        bindingKey={bindingKey}
        tab={{
          ...target,
          kind: "preview",
          targetKind: target.kind,
          mode: "work",
          title: target.displayName,
          id: decodeWorkspaceTabId("00000000-0000-4000-8000-000000000901"),
        }}
      />
    );
    const { rerender } = render(view("original"));
    const open = async () => fireEvent.click(await screen.findByRole("button", { name: "Source" }));
    await open();
    const editor = await screen.findByLabelText("Source text");
    const writes = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("storage full");
    });
    try {
      fireEvent.change(editor, { target: { value: "private edit" } });
      expect(screen.getByText(/held in this window only/)).toBeVisible();
    } finally {
      writes.mockRestore();
    }
    expect(localStorage.length).toBe(0);

    vi.mocked(api.open).mockResolvedValueOnce({ kind: "unauthorized", targetId: target.targetId });
    rerender(view("removed"));
    expect(editor).not.toBeInTheDocument();
    await screen.findByText(/do not have access/);
    expect(api.text).toHaveBeenCalledOnce();

    vi.mocked(api.text).mockResolvedValueOnce({
      ...ready,
      fileKey: "d".repeat(64),
      text: "other folder",
    });
    rerender(view("replacement"));
    await open();
    expect(await screen.findByLabelText("Source text")).toHaveValue("other folder");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    const pending = Promise.withResolvers<typeof ready>();
    vi.mocked(api.text).mockReturnValueOnce(pending.promise);
    rerender(view("restored"));
    await open();
    expect(screen.queryByLabelText("Source text")).toBeNull();
    await act(async () => pending.resolve(ready));
    expect(await screen.findByLabelText("Source text")).toHaveValue("private edit");
    expect(screen.getByText(/held in this window only/)).toBeVisible();
    expect(api.text).toHaveBeenCalledTimes(3);
  });

  it("leaves a draft and its selection alone when an earlier preview refresh completes", async () => {
    localStorage.clear();
    const api = client();
    const pending = Promise.withResolvers<PreviewChunksReply>();
    const manifest = buildManifest({ kind: "markdown", displayName: target.displayName });
    vi.mocked(api.open).mockResolvedValue({
      kind: "limited-fidelity",
      manifest: {
        ...manifest,
        target,
        capabilities: { ...manifest.capabilities, canEditInMonaco: true },
      },
    });
    vi.mocked(api.readChunks)
      .mockResolvedValueOnce({ kind: "chunks", chunks: [] })
      .mockReturnValueOnce(pending.promise);
    render(
      <PreviewWorkspaceTab
        client={api}
        tab={{
          ...target,
          kind: "preview",
          targetKind: target.kind,
          mode: "work",
          title: target.displayName,
          id: decodeWorkspaceTabId("00000000-0000-4000-8000-000000000901"),
        }}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Refresh preview" }));
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    const editor = await screen.findByLabelText<HTMLTextAreaElement>("Source text");
    fireEvent.change(editor, { target: { value: "my draft" } });
    editor.setSelectionRange(3, 8);
    await act(async () =>
      pending.resolve({
        kind: "chunks",
        chunks: [
          buildChunk({
            kind: "markdown",
            sequence: 0,
            isFinal: true,
            descriptor: { kind: "markdown", startLine: 1, endLine: 1 },
            payload: { kind: "markdown", text: "Updated preview", encoding: "utf-8" },
          }),
        ],
      }),
    );
    expect(screen.getByLabelText("Source text")).toBe(editor);
    expect(editor).toHaveValue("my draft");
    expect([editor.selectionStart, editor.selectionEnd]).toEqual([3, 8]);
    expect(api.text).toHaveBeenCalledOnce();
  });

  it("loads full source only on request, previews a draft, saves and clears recovery", async () => {
    localStorage.clear();
    const api = client();
    render(
      <PreviewTextEditor target={target} client={api}>
        <p>Original preview</p>
      </PreviewTextEditor>,
    );
    expect(api.text).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    const editor = await screen.findByLabelText("Source text");
    fireEvent.change(editor, { target: { value: "# Changed\n" } });
    fireEvent.click(screen.getByRole("button", { name: "Split" }));
    expect(await screen.findByRole("heading", { name: "Changed" })).toBeVisible();
    vi.mocked(api.text).mockResolvedValueOnce({
      kind: "saved",
      fileKey: ready.fileKey,
      text: "# Changed\n",
      revision: "b".repeat(64),
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved");
    expect(api.text).toHaveBeenLastCalledWith({
      target,
      change: { text: "# Changed\n", revision: ready.revision },
    });
    expect(localStorage.length).toBe(0);
  });
  it("recovers edits against a changed disk revision and requires explicit reconciliation", async () => {
    localStorage.clear();
    const api = client();
    const first = render(
      <PreviewTextEditor target={target} client={api}>
        <p>Preview</p>
      </PreviewTextEditor>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    fireEvent.change(await screen.findByLabelText("Source text"), {
      target: { value: "my draft" },
    });
    first.unmount();
    vi.mocked(api.text).mockResolvedValue({
      ...ready,
      text: "agent changes",
      revision: "b".repeat(64),
    });
    render(
      <PreviewTextEditor
        target={decodePreviewTarget({ ...target, opaqueRef: "reissued-reference" })}
        client={api}
      >
        <p>Preview</p>
      </PreviewTextEditor>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    expect(await screen.findByLabelText("Source text")).toHaveValue("my draft");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(await screen.findByLabelText("Comparison")).toHaveTextContent(
      "agent changes → my draft",
    );
    fireEvent.click(screen.getByRole("button", { name: "Keep draft against this version" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
    await act(async () => undefined);
  });
});
