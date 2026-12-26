import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { PreviewClient } from "@octant/client-runtime/preview-client";
import {
  decodePreviewSourceVersion,
  type PreviewChunk,
  type PreviewManifest,
  type PreviewOutcome,
} from "@octant/contracts/previews";
import { findComposerQuotes } from "../composer/composerQuote";
import DocumentModule from "../dockModules/DocumentModule";
import {
  DocumentComposerProvider,
  DocumentPaneActive,
  useDocumentComposer,
} from "./documentComposer";
import { buildChunk, buildManifest, wordListPreview } from "./previewViewTestModel";

const threadId = "10000000-0000-4000-8000-000000000001" as never;
const checkoutId = "20000000-0000-4000-8000-000000000002" as never;

function Composer({ mode, active }: { readonly mode: "code" | "work"; readonly active: boolean }) {
  const [text, setText] = useState("My draft");
  const ref = useRef<HTMLTextAreaElement>(null);
  useDocumentComposer({
    mode,
    threadId,
    projectId: word.target.projectId,
    checkoutId: mode === "code" ? checkoutId : undefined,
    enabled: active,
    input: ref,
    setDraft: setText,
    typedScope: mode + threadId,
  });
  return (
    <textarea
      aria-label="Draft"
      ref={ref}
      value={text}
      onChange={(event) => setText(event.target.value)}
    />
  );
}

const word = buildManifest({ kind: "document", displayName: "report.docx", bounds: { blocks: 2 } });
const paragraphs = ["Introduction", "The last paragraph."].map((text, sequence) =>
  buildChunk({
    kind: "document",
    sequence,
    descriptor: { kind: "document", blockIndex: sequence },
    payload: { kind: "document", text },
    isFinal: sequence === 1,
  }),
);

function fixture(
  mode: "work" | "code",
  manifest: PreviewManifest = word,
  chunks: ReadonlyArray<PreviewChunk> = paragraphs,
) {
  const target = {
    ...manifest.target,
    ...(mode === "code" ? { boundCodeThreadId: threadId } : {}),
  };
  const subject = {
    mode,
    threadId,
    projectId: target.projectId,
    ...(mode === "code" ? { checkoutId } : {}),
  };
  const outcome = { kind: "limited-fidelity" as const, manifest };
  const client = {
    open: vi.fn().mockResolvedValue(outcome),
    refresh: vi.fn<PreviewClient["refresh"]>().mockResolvedValue(outcome),
    readChunks: vi.fn().mockResolvedValue({ kind: "chunks", chunks }),
    cancel: vi.fn().mockResolvedValue({ kind: "cancelled" }),
    handoff: vi.fn(),
  };
  const view = (scope = "A", active = true) => (
    <DocumentComposerProvider scope={scope}>
      <DocumentPaneActive value={true}>
        <Composer mode={mode} active={active} />
      </DocumentPaneActive>
      <DocumentModule
        subject={subject}
        previewClient={client}
        onOpenFile={vi.fn()}
        localDocuments={[{ target, origin: "Local" }]}
      />
    </DocumentComposerProvider>
  );
  const { rerender } = render(view());
  return {
    client,
    target,
    outcome,
    rerender: (scope: string, active = true) => rerender(view(scope, active)),
  };
}
const draft = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Draft" });

const sales = buildManifest({
  kind: "workbook",
  displayName: "Sales.xlsx",
  bounds: { worksheets: 3, rows: 3, columns: 4 },
});
function salesWindows() {
  return [0, 1].map((sequence) =>
    buildChunk({
      kind: "workbook",
      sequence,
      isFinal: sequence === 1,
      descriptor: {
        kind: "workbook",
        worksheet: 3,
        startRow: sequence === 0 ? 1 : 2,
        endRow: sequence === 0 ? 1 : 3,
        startColumn: 1,
        endColumn: 4,
      },
      payload: {
        kind: "workbook",
        worksheetName: "Sales",
        ...(sequence === 0
          ? {
              rows: [['Q1\t"forecast"', "35%", "", "Outside"]],
              mergedCells: [{ startRow: 1, endRow: 2, startColumn: 2, endColumn: 3 }],
            }
          : {
              rows: [[0], [false, "#N/A", "1,234.51", "Outside"]],
              cellDetails: [
                { row: 2, column: 1, result: "cached" as const, formula: "B7-2" },
                { row: 3, column: 1, result: "cached" as const, formula: null },
                { row: 3, column: 2, result: "error" as const, formula: "NA()" },
                { row: 3, column: 3, result: "cached" as const, formula: "C8+1" },
              ],
            }),
      },
    }),
  );
}

describe("Document quotes", () => {
  it("selects the resumed item by its paragraph and quotes only the original words", async () => {
    const user = userEvent.setup();
    const { manifest, chunks } = wordListPreview();
    fixture("work", manifest, chunks);
    await user.click(await screen.findByText("Pause for questions."));
    screen.getByRole("article").focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByText("Agree on owners")).toHaveAttribute("data-selected", "true");
    await user.click(screen.getByRole("button", { name: "Quote paragraph 5" }));
    await waitFor(() =>
      expect(findComposerQuotes(draft().value)[0]).toMatchObject({
        source: expect.stringContaining("paragraph 5"),
        text: "Agree on owners",
      }),
    );
  });

  it.each(["work", "code"] as const)(
    "adds only the chosen paragraph to the current %s draft after a bound read",
    async (mode) => {
      const user = userEvent.setup();
      const { client, target, outcome } = fixture(mode);
      const pending = Promise.withResolvers<PreviewOutcome>();
      client.refresh.mockReturnValueOnce(pending.promise);
      const article = await screen.findByRole("article");
      article.focus();
      await user.keyboard("{ArrowDown}");
      await user.click(screen.getByRole("button", { name: "Quote paragraph 2" }));
      await waitFor(() => expect(client.refresh).toHaveBeenCalledWith(target, word.sourceVersion));
      fireEvent.change(draft(), { target: { value: "Still writing" } });
      await act(async () => pending.resolve(outcome));
      await waitFor(() => expect(draft().value).toContain("The last paragraph."));
      expect(draft().value).toMatch(/^Still writing/);
      expect(draft().value).not.toContain(target.opaqueRef);
      const [quote] = findComposerQuotes(draft().value);
      expect(quote?.source).toContain("report.docx");
      expect(quote?.source).toContain("paragraph 2");
      expect(quote?.source).toContain(target.targetId);
      expect(quote?.source).toContain(word.sourceVersion.contentSha256);
      expect(quote?.text).toBe("The last paragraph.");
      expect(draft()).toHaveFocus();
    },
  );

  it.each([
    ["code", "35%", 0],
    ["code", "35%", "-12.50%"],
    ["work", "35%", "-12.50%"],
    ["code", "1,234.51", "2,500.00"],
    ["work", "1,234.51", "2,500.00"],
  ] as const)(
    "quotes the displayed %s cell %s and keeps the formula and stale warning for %s",
    async (mode, display, result) => {
      const manifest = buildManifest({
        kind: "workbook",
        displayName: "sales.xlsx",
        bounds: { worksheets: 3, rows: 1, columns: 2 },
      });
      fixture(mode, manifest, [
        buildChunk({
          kind: "workbook",
          sequence: 0,
          isFinal: true,
          descriptor: {
            kind: "workbook",
            worksheet: 3,
            startRow: 1,
            endRow: 1,
            startColumn: 1,
            endColumn: 2,
          },
          payload: {
            kind: "workbook",
            worksheetName: "Sales",
            rows: [[display, result]],
            cellDetails: [{ row: 1, column: 2, formula: "C9-42", result: "cached" }],
          },
        }),
      ]);
      const user = userEvent.setup();
      await user.click(await screen.findByRole("gridcell", { name: display }));
      expect(screen.getByRole("region", { name: "Cell A1 contents" })).toHaveTextContent(display);
      await user.click(screen.getByRole("button", { name: "Quote A1" }));
      await waitFor(() => expect(findComposerQuotes(draft().value)[0]?.text).toBe(display));
      await user.click(screen.getByRole("gridcell", { name: String(result) }));
      expect(screen.getByRole("gridcell", { selected: true })).toHaveAccessibleDescription(
        /out of date/,
      );
      expect(screen.getByRole("region", { name: "Cell B1 contents" })).toHaveTextContent(
        "Cached result " + result,
      );
      fireEvent.click(screen.getByRole("button", { name: "Quote B1" }));
      await waitFor(() => expect(draft().value).toContain("C9-42"));
      const quote = findComposerQuotes(draft().value).find((entry) => entry.text.includes("C9-42"));
      expect(quote?.source).toContain("sheet 3, B1 (Sales)");
      expect(quote?.text).toBe("=C9-42\nCached result (may be stale): " + result);
    },
  );

  it.each(["work", "code"] as const)(
    "quotes the complete rectangle in reading order to the current %s draft, including a merge across windows",
    async (mode) => {
      const user = userEvent.setup();
      const { client, target } = fixture(mode, sales, salesWindows());
      await user.click(await screen.findByRole("gridcell", { name: "1,234.51" }));
      await user.keyboard("{Shift>}{ArrowLeft}{ArrowLeft}{ArrowUp}{ArrowUp}{/Shift}");
      expect(screen.getAllByRole("gridcell", { selected: true })).toHaveLength(6);
      expect(client.refresh).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Quote A1:C3" }));
      await waitFor(() => expect(draft()).toHaveFocus());
      expect(client.refresh).toHaveBeenCalledExactlyOnceWith(target, sales.sourceVersion);
      expect(draft().value).toMatch(/^My draft/);
      const quotes = findComposerQuotes(draft().value);
      expect(quotes).toHaveLength(1);
      expect(quotes[0]?.source).toContain("sheet 3, A1:C3 (Sales)");
      expect(quotes[0]?.source).toContain(sales.sourceVersion.contentSha256);
      expect(quotes[0]?.text).toBe(
        [
          '"Q1\t""forecast"""\t35%\t',
          '"=B7-2\nCached result (may be stale): 0"\t\t',
          '"Formula unavailable\nCached result (may be stale): FALSE"\t"=NA()\nError: #N/A"\t"=C8+1\nCached result (may be stale): 1,234.51"',
        ].join("\n"),
      );
    },
  );

  it.each(["narrower bounds", "access loss", "new selection", "new pane"] as const)(
    "discards a pending Code range quote after %s",
    async (reason) => {
      const { client, outcome, rerender } = fixture("code", sales, salesWindows());
      const pending = Promise.withResolvers<PreviewOutcome>();
      client.refresh.mockReturnValueOnce(pending.promise);
      const user = userEvent.setup();
      await user.click(await screen.findByRole("gridcell", { name: "0" }));
      await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
      fireEvent.click(screen.getByRole("button", { name: "Quote A1:C2" }));
      await waitFor(() => expect(client.refresh).toHaveBeenCalledOnce());
      if (reason === "new selection") await user.keyboard("{Shift>}{ArrowDown}{/Shift}");
      if (reason === "new pane") rerender("B");
      const reply: PreviewOutcome =
        reason === "narrower bounds"
          ? { ...outcome, manifest: { ...sales, bounds: { ...sales.bounds, columns: 2 } } }
          : reason === "access loss"
            ? { kind: "unauthorized", targetId: sales.target.targetId }
            : outcome;
      await act(async () => pending.resolve(reply));
      if (reason === "narrower bounds" || reason === "access loss")
        expect(screen.queryByRole("grid")).toBeNull();
      expect(draft()).toHaveValue("My draft");
    },
  );

  it("drops the rectangle but keeps the active cell when a different version replaces the sheet", async () => {
    const user = userEvent.setup();
    const chunks = salesWindows();
    const { client, outcome } = fixture("work", sales, chunks);
    await user.click(await screen.findByRole("gridcell", { name: "1,234.51" }));
    await user.keyboard("{Shift>}{ArrowLeft}{/Shift}");
    expect(screen.getByRole("button", { name: "Quote B3:C3" })).toBeVisible();
    const sourceVersion = decodePreviewSourceVersion({
      ...sales.sourceVersion,
      contentSha256: "f".repeat(64),
    });
    client.open.mockResolvedValueOnce({ ...outcome, manifest: { ...sales, sourceVersion } });
    client.readChunks.mockResolvedValueOnce({
      kind: "chunks",
      chunks: chunks.map((chunk) => ({ ...chunk, sourceVersion })),
    });
    await user.click(screen.getByRole("button", { name: "Refresh preview" }));
    expect(await screen.findByRole("button", { name: "Quote B3" })).toBeVisible();
    expect(screen.getByRole("gridcell", { selected: true })).toHaveFocus();
  });

  it("counts separators and escaped fields against the quote limit and never adds a partial range", async () => {
    const user = userEvent.setup();
    // A quote, 3,994 letters, three escapes, a tab and one digit fit exactly.
    const title = '"' + "a".repeat(3994);
    const { client } = fixture("work", sales, [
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
          endColumn: 3,
        },
        payload: { kind: "workbook", worksheetName: "Costs", rows: [[title, 0, ""]] },
      }),
    ]);
    await user.click(await screen.findByRole("gridcell", { selected: true }));
    await user.keyboard("{Shift>}{ArrowRight}{ArrowRight}{/Shift}");
    expect(screen.getByText(/range too large to quote/i)).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Quote/ })).toBeNull();
    expect(client.refresh).not.toHaveBeenCalled();
    expect(draft()).toHaveValue("My draft");
    await user.keyboard("{Shift>}{ArrowLeft}{/Shift}");
    await user.click(screen.getByRole("button", { name: "Quote A1:B1" }));
    await waitFor(() => expect(draft()).toHaveFocus());
    expect(findComposerQuotes(draft().value)[0]?.text).toBe('""' + title + '"\t0');
  });

  it("withholds quotes for windows whose rows no longer match their worksheet addresses", async () => {
    const chunks = salesWindows().map((chunk) =>
      chunk.sequence === 1 && chunk.descriptor.kind === "workbook"
        ? { ...chunk, descriptor: { ...chunk.descriptor, startRow: 3, endRow: 4 } }
        : chunk,
    );
    const user = userEvent.setup();
    const { client } = fixture("work", sales, chunks);
    await user.click(await screen.findByRole("gridcell", { name: "1,234.51" }));
    await user.keyboard("{Shift>}{ArrowLeft}{/Shift}");
    expect(screen.queryByRole("button", { name: /^Quote/ })).toBeNull();
    expect(client.refresh).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "rechecks the full merged range and quotes only its stored anchor when it fits (%s)",
    async (fits) => {
      const manifest = buildManifest({
        kind: "workbook",
        displayName: "sales.xlsx",
        bounds: { worksheets: 1, rows: 2, columns: 3 },
      });
      const range = { startRow: 1, endRow: 2, startColumn: 2, endColumn: 3 };
      const { client, outcome } = fixture("work", manifest, [
        buildChunk({
          kind: "workbook",
          sequence: 0,
          isFinal: true,
          descriptor: { kind: "workbook", worksheet: 1, ...range, startColumn: 1 },
          payload: {
            kind: "workbook",
            worksheetName: "Sales",
            rows: [
              ["Revenue", 0],
              ["Q1", "", ""],
            ],
            mergedCells: [range],
            cellDetails: [{ row: 1, column: 2, formula: "C9-42", result: "cached" }],
          },
        }),
      ]);
      if (!fits)
        client.refresh.mockResolvedValue({
          ...outcome,
          manifest: { ...manifest, bounds: { ...manifest.bounds, columns: 2 } },
        });
      const user = userEvent.setup();
      await user.click(await screen.findByRole("gridcell", { name: "Q1" }));
      await user.keyboard("{End}");
      expect(screen.getByRole("gridcell", { selected: true })).toHaveAccessibleDescription(
        /out of date/,
      );
      await user.click(screen.getByRole("button", { name: "Quote B1:C2" }));
      if (!fits) {
        expect(await screen.findByText(/source changed/i)).toBeVisible();
        expect(draft().value).toBe("My draft");
        return;
      }
      await waitFor(() => expect(draft().value).toContain("C9-42"));
      const [quote] = findComposerQuotes(draft().value);
      expect(quote?.source).toContain("sheet 1, B1:C2 (Sales)");
      expect(quote?.text).toBe("=C9-42\nCached result (may be stale): 0");
    },
  );

  it("copies slide text without speaker notes, preserving the revision even for a long filename", async () => {
    const manifest = buildManifest({
      kind: "slides",
      displayName: "a".repeat(154) + ".pptx",
      bounds: { slides: 1 },
    });
    fixture("work", manifest, [
      buildChunk({
        kind: "slides",
        sequence: 0,
        isFinal: true,
        descriptor: { kind: "slides", slide: 1 },
        payload: { kind: "slides", slideText: "Quarterly review", speakerNotes: "Do not copy" },
      }),
    ]);
    fireEvent.click(await screen.findByRole("button", { name: "Quote slide 1" }));
    await waitFor(() => expect(draft().value).toContain("Quarterly review"));
    const [quote] = findComposerQuotes(draft().value);
    expect(quote?.source).toContain("slide 1");
    expect(quote?.source).toContain(manifest.sourceVersion.contentSha256);
    expect(quote?.text).toBe("Quarterly review");
  });

  it("labels a bounded PDF excerpt without splitting a surrogate pair", async () => {
    const manifest = buildManifest({
      kind: "pdf",
      displayName: "budget.pdf",
      bounds: { pages: 1 },
    });
    const body = "a".repeat(3999);
    fixture("work", manifest, [
      buildChunk({
        kind: "pdf",
        sequence: 0,
        isFinal: true,
        descriptor: { kind: "pdf", page: 1 },
        payload: { kind: "pdf", pageText: body + "🗂end" },
      }),
    ]);
    fireEvent.click(await screen.findByRole("button", { name: "Quote page 1 (excerpt)" }));
    await waitFor(() => expect(draft().value).toContain(body));
    const [quote] = findComposerQuotes(draft().value);
    expect(quote?.text).toBe(body + "…");
  });

  it.each([
    "unauthorized",
    "stale",
    "changed digest",
    "other reference",
    "selection disabled",
  ] as const)("clears the view instead of quoting on %s", async (reason) => {
    const { client, target, outcome } = fixture("work");
    const reply: PreviewOutcome =
      reason === "unauthorized"
        ? { kind: "unauthorized", targetId: target.targetId }
        : reason === "stale"
          ? { kind: "stale", target, knownVersion: word.sourceVersion }
          : {
              ...outcome,
              manifest: {
                ...word,
                ...(reason === "changed digest"
                  ? {
                      sourceVersion: {
                        ...word.sourceVersion,
                        contentSha256: "f".repeat(64) as never,
                      },
                    }
                  : reason === "other reference"
                    ? { target: { ...target, opaqueRef: "other" as never } }
                    : { capabilities: { ...word.capabilities, canSelect: false } }),
              },
            };
    client.refresh.mockResolvedValueOnce(reply);
    fireEvent.click(await screen.findByText("The last paragraph."));
    fireEvent.click(screen.getByRole("button", { name: "Quote paragraph 2" }));
    await waitFor(() => expect(screen.queryByText("The last paragraph.")).toBeNull());
    expect(draft()).toHaveValue("My draft");
  });

  it.each(["pane", "read-only", "refresh", "selection"] as const)(
    "discards the outstanding quote after a %s change",
    async (change) => {
      const { client, outcome, rerender } = fixture("work");
      const pending = Promise.withResolvers<PreviewOutcome>();
      client.refresh.mockReturnValueOnce(pending.promise);
      fireEvent.click(await screen.findByRole("button", { name: "Quote paragraph 1" }));
      await waitFor(() => expect(client.refresh).toHaveBeenCalledOnce());
      if (change === "pane") rerender("B");
      if (change === "read-only") rerender("A", false);
      if (change === "refresh")
        fireEvent.click(screen.getByRole("button", { name: "Refresh preview" }));
      if (change === "selection") fireEvent.click(screen.getByText("The last paragraph."));
      await act(async () => pending.resolve(outcome));
      expect(draft()).toHaveValue("My draft");
    },
  );
});
