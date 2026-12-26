import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { decodeCodeThreadId } from "@octant/contracts/code";
import type { PreviewChunk, PreviewManifest } from "@octant/contracts/previews";
import DocumentModule from "../dockModules/DocumentModule";
import { FileDisplayMaskContext } from "../privacy/displayMask";
import { DocumentComposerContext } from "./documentComposer";
import { PreviewShell } from "./PreviewShell";
import { buildChunk, buildManifest, wordListPreview } from "./previewViewTestModel";

const email = "owner@example.test";
const origin = "disk.internal";
const key = [
  "-----BEGIN PRIVATE KEY-----",
  "private material",
  "-----END PRIVATE KEY-----",
] as const;

function dock(manifest: PreviewManifest, chunks: readonly PreviewChunk[]) {
  const before = JSON.stringify({ manifest, chunks });
  const { target } = manifest;
  const subject = {
    mode: "work" as const,
    threadId: decodeCodeThreadId("10000000-0000-4000-8000-000000000001"),
    projectId: target.projectId,
  };
  const append = vi.fn(() => true);
  const outcome = { kind: "limited-fidelity", manifest };
  const client = {
    open: vi.fn().mockResolvedValue(outcome),
    refresh: vi.fn().mockResolvedValue(outcome),
    readChunks: vi.fn().mockResolvedValue({ kind: "chunks", chunks }),
    handoff: vi.fn(),
    cancel: vi.fn().mockResolvedValue({ kind: "cancelled" }),
    text: vi.fn(),
  };
  const composer = { ...subject, checkoutId: undefined, append, canEditOffice: true };
  const view = (enabled: boolean) => (
    <FileDisplayMaskContext value={{ enabled, identities: ["Ada", "Lin Chen", "123456789"] }}>
      <DocumentComposerContext value={composer}>
        <DocumentModule
          subject={subject}
          previewClient={client}
          onOpenFile={vi.fn()}
          localDocuments={[{ target, origin }]}
        />
      </DocumentComposerContext>
    </FileDisplayMaskContext>
  );
  const mounted = render(view(false));
  return {
    client,
    append,
    toggle(enabled: boolean) {
      mounted.rerender(view(enabled));
      if (enabled) {
        expect(document.body.innerHTML).not.toMatch(
          /Ada|owner@|disk\.internal|private material|PRIVATE KEY|192\.0\.2\.9/,
        );
        expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
      }
      expect(JSON.stringify({ manifest, chunks })).toBe(before);
      expect(client.open).toHaveBeenCalledOnce();
      expect(client.readChunks).toHaveBeenCalledOnce();
    },
  };
}

it("keeps a Word selection and quotes the original paragraph across a key spanning list and table blocks", async () => {
  const manifest = buildManifest({
    kind: "document",
    displayName: "Ada.docx",
    bounds: { blocks: 5 },
  });
  const chunks = ["Contact " + email, ...key, "Safe paragraph"].map((text, sequence) =>
    buildChunk({
      kind: "document",
      sequence,
      descriptor: { kind: "document", blockIndex: sequence },
      payload: {
        kind: "document",
        text,
        ...(sequence === 0
          ? { structure: { kind: "heading" as const, level: 1 } }
          : sequence === 1
            ? { structure: { kind: "list" as const, level: 0, id: 2, ordered: false } }
            : sequence === 2
              ? { structure: { kind: "cell" as const, table: 1, row: 1, column: 1, header: false } }
              : {}),
      },
      isFinal: sequence === 4,
    }),
  );
  const { toggle, client, append } = dock(manifest, chunks);
  fireEvent.click(await screen.findByText("private material"));
  toggle(true);
  expect(screen.getByRole("heading", { name: "Contact ••••" })).toBeVisible();
  expect(screen.getByRole("listitem")).toHaveTextContent("••••");
  expect(screen.getByRole("cell")).toHaveTextContent("••••");
  expect(screen.getByText("Safe paragraph")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Quote paragraph 3" }));
  await waitFor(() => expect(append).toHaveBeenCalledOnce());
  expect(append).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      source: expect.stringContaining("paragraph 3 · Ada.docx"),
      text: key[1],
    }),
  );
  expect(client.refresh).toHaveBeenCalledWith(manifest.target, manifest.sourceVersion);
  toggle(false);
  expect(screen.getByText("private material")).toHaveAttribute("data-selected", "true");
  expect(screen.getByText("Contact " + email)).toBeVisible();
});

it("withholds explicit Word counters while preserving selection and the original quotation", async () => {
  const { manifest, chunks } = wordListPreview();
  const { toggle, append } = dock(manifest, chunks);
  const item = await screen.findByText("Case reference");
  expect(item.closest("li")).toHaveAttribute("value", "123456789");
  fireEvent.click(item);
  toggle(true);
  expect(document.body.innerHTML).not.toContain("123456789");
  const selected = screen.getByText("Case reference");
  expect(selected.closest("ul")).not.toBeNull();
  expect(selected).toHaveAttribute("data-selected", "true");
  fireEvent.click(screen.getByRole("button", { name: /^Quote paragraph / }));
  await waitFor(() =>
    expect(append).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ text: "Case reference" }),
    ),
  );
  toggle(false);
  expect(screen.getByText("Case reference").closest("li")).toHaveAttribute("value", "123456789");
});

it("hides an open Office proposal without replacing it or saving a display copy", async () => {
  const manifest = buildManifest({
    kind: "document",
    displayName: "Ada.docx",
    bounds: { blocks: 1 },
  });
  const { toggle, client } = dock(manifest, [
    buildChunk({
      kind: "document",
      sequence: 0,
      isFinal: true,
      descriptor: { kind: "document", blockIndex: 0 },
      payload: { kind: "document", text: email },
    }),
  ]);
  client.text.mockResolvedValue({
    kind: "ready",
    text: email,
    revision: "1".repeat(64),
    fileKey: manifest.sourceVersion.contentSha256,
  });
  fireEvent.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
  const proposed = { name: "Proposed change" };
  fireEvent.change(await screen.findByRole("textbox", proposed), {
    target: { value: "private material" },
  });
  toggle(true);
  expect(screen.queryByRole("dialog")).toBeNull();
  toggle(false);
  expect(await screen.findByRole("textbox", proposed)).toHaveValue("private material");
  expect(client.text).toHaveBeenCalledOnce();
});

it("uses original slide offsets for headings, tables and trailing text and masks notes and fallback text", async () => {
  const manifest = buildManifest({
    kind: "slides",
    displayName: "Ada.pptx",
    bounds: { slides: 2 },
  });
  const slideText = ["Review " + email, ...key, "Total", "Pay $23", "Next steps"].join("\n");
  function range(text: string) {
    const startOffset = slideText.indexOf(text);
    return { startOffset, endOffset: startOffset + text.length };
  }
  const { toggle, append } = dock(manifest, [
    buildChunk({
      kind: "slides",
      sequence: 0,
      descriptor: { kind: "slides", slide: 1 },
      payload: { kind: "slides", slideText: "Fallback\nAda" },
    }),
    buildChunk({
      kind: "slides",
      sequence: 1,
      isFinal: true,
      descriptor: { kind: "slides", slide: 2 },
      payload: {
        kind: "slides",
        slideText,
        speakerNotes: "Call 192.0.2.9",
        tables: [
          {
            headerColumn: false,
            headerRow: true,
            rows: [
              [range(key[1]), range(key[2])],
              [range("Total"), range("Pay $23")],
            ],
          },
        ],
      },
    }),
  ]);
  fireEvent.click(await screen.findByRole("button", { name: "Next slide" }));
  toggle(true);
  expect(screen.getByRole("document", { name: "Slide 2 text" })).toHaveFocus();
  expect(screen.getByRole("heading", { name: "Review ••••" })).toBeVisible();
  expect(screen.getAllByRole("columnheader", { name: "••••" })).toHaveLength(2);
  expect(screen.getByRole("cell", { name: "Total" })).toBeVisible();
  expect(screen.getByRole("cell", { name: "Pay ••••" })).toBeVisible();
  expect(screen.getByText("Next steps")).toBeVisible();
  expect(screen.getByText("Call ••••")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Quote slide 2" }));
  await waitFor(() =>
    expect(append).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ text: slideText }),
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Previous slide" }));
  expect(screen.getByRole("document")).toHaveTextContent("Fallback••••");
  toggle(false);
  expect(screen.getByRole("document")).toHaveTextContent("FallbackAda");
});

it("keeps distinct worksheets, keyboard focus, cached results and quote identity while projecting formulas", async () => {
  const manifest = buildManifest({
    kind: "workbook",
    displayName: "Ada.xlsx",
    bounds: { worksheets: 2, rows: 1, columns: 2 },
  });
  const formula = 'IF(A1,"192.0.2.9","")';
  const chunks = ["Lin   Chen", email].map((worksheetName, sequence) =>
    buildChunk({
      kind: "workbook",
      sequence,
      isFinal: sequence === 1,
      descriptor: {
        kind: "workbook",
        worksheet: sequence + 1,
        startRow: 1,
        endRow: 1,
        startColumn: 1,
        endColumn: 2,
      },
      payload: {
        kind: "workbook",
        worksheetName,
        rows: [[true, email]],
        cellDetails: [{ row: 1, column: 2, result: "cached", formula }],
      },
    }),
  );
  const { toggle, client, append } = dock(manifest, chunks);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("tab", { name: email }));
  await user.click(screen.getByRole("gridcell", { name: email }));
  toggle(true);
  expect(screen.getByRole("tab", { name: "Sheet 1 · ••••" })).toBeVisible();
  expect(screen.getByRole("tab", { name: "Sheet 2 · ••••", selected: true })).toBeVisible();
  expect(screen.getByRole("grid", { name: "Sheet 2 · ••••" })).toBeVisible();
  expect(screen.getByRole("gridcell", { name: "••••", selected: true })).toHaveFocus();
  expect(screen.getByRole("status", { name: "Formula bar" })).toHaveTextContent(
    '=IF(A1,"••••","")Cached result ••••',
  );
  fireEvent.click(screen.getByRole("button", { name: "Quote B1" }));
  await waitFor(() =>
    expect(append).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        source: expect.stringContaining("sheet 2, B1 (" + email + ")"),
        text: "=" + formula + "\nCached result (may be stale): " + email,
      }),
    ),
  );
  toggle(false);
  expect(screen.getByRole("gridcell", { name: email, selected: true })).toHaveFocus();
  expect(screen.getByRole("status", { name: "Formula bar" })).toHaveTextContent(formula);
  toggle(true);
  client.refresh.mockResolvedValueOnce({
    kind: "unauthorized",
    targetId: manifest.target.targetId,
  });
  fireEvent.click(screen.getByRole("button", { name: "Quote B1" }));
  expect(await screen.findByText(/do not have access/)).toBeVisible();
  expect(screen.queryByRole("grid")).toBeNull();
  expect(append).toHaveBeenCalledOnce();
  expect(client.open).toHaveBeenCalledOnce();
});

it("retains a range across masking, including original formula text only in the authorized quote", async () => {
  const manifest = buildManifest({
    kind: "workbook",
    displayName: "Ada.xlsx",
    bounds: { worksheets: 1, rows: 1, columns: 2 },
  });
  const { toggle, append } = dock(manifest, [
    buildChunk({
      kind: "workbook",
      sequence: 0,
      isFinal: true,
      descriptor: {
        kind: "workbook",
        worksheet: 1,
        startRow: 1,
        endRow: 1,
        startColumn: 1,
        endColumn: 2,
      },
      payload: {
        kind: "workbook",
        worksheetName: email,
        rows: [[email, ""]],
        cellDetails: [{ row: 1, column: 2, result: "missing", formula: 'A1="192.0.2.9"' }],
      },
    }),
  ]);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("gridcell", { name: email }));
  await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
  toggle(true);
  expect(screen.getAllByRole("gridcell", { selected: true })).toHaveLength(2);
  expect(screen.getByRole("region", { name: "Cell B1 contents" })).toHaveTextContent(
    '=A1="••••"No cached result',
  );
  await user.click(screen.getByRole("button", { name: "Quote A1:B1" }));
  await waitFor(() =>
    expect(append).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        source: expect.stringContaining("sheet 1, A1:B1 (" + email + ")"),
        text: email + '\t"=A1=""192.0.2.9""\nNo cached result"',
      }),
    ),
  );
});

it("waits for the table before scanning headers and row windows, including embedded line breaks and notices", () => {
  const manifest = buildManifest({
    kind: "table",
    displayName: email + ".csv",
    fidelity: { level: "limited", notice: "Received from " + origin },
  });
  const chunks = [
    [
      [email, "Amount"],
      ["Safe\ntext", key[0]],
    ],
    [
      [key[1], key[2]],
      ["Total", "USD 32"],
    ],
  ].map((rows, sequence) =>
    buildChunk({
      kind: "table",
      sequence,
      isFinal: sequence === 1,
      descriptor: { kind: "table", startRow: sequence * 2 + 1, endRow: sequence * 2 + 2 },
      payload: { kind: "table", rows, delimiter: "," },
    }),
  );
  const view = (enabled: boolean, streaming = false) => (
    <FileDisplayMaskContext value={{ enabled }}>
      <PreviewShell
        target={manifest.target}
        model={{
          status: streaming ? "streaming" : "limited-fidelity",
          manifestKind: manifest.kind,
          manifest,
          chunks: streaming ? chunks.slice(0, 1) : chunks,
          canRetry: false,
          canOpenExternally: false,
          canQuickLook: false,
          canRevealInFinder: false,
        }}
      />
    </FileDisplayMaskContext>
  );
  const mounted = render(view(true, true));
  expect(screen.getByText("Loading preview…")).toBeVisible();
  mounted.rerender(view(true));
  expect(mounted.container.innerHTML).not.toMatch(
    /owner@|disk\.internal|PRIVATE KEY|private material|USD/,
  );
  expect(screen.getByRole("columnheader", { name: "••••" })).toBeVisible();
  expect(screen.getByText("Safe text").textContent).toBe("Safe\ntext");
  expect(screen.getByRole("cell", { name: "Total" })).toBeVisible();
  expect(screen.getByText("Received from ••••")).toBeVisible();
  mounted.rerender(view(false));
  expect(screen.getByRole("cell", { name: "private material" })).toBeVisible();
  expect(screen.getByRole("columnheader", { name: email })).toBeVisible();
});
