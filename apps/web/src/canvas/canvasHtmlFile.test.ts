// @vitest-environment jsdom
import {
  decodeCanvasBlockId,
  decodeCanvasDefinition,
  decodeCanvasVersionId,
} from "@octant/contracts/canvas";
import { decodeUtcTimestamp } from "@octant/contracts/events";
import { CANVAS_DOCX_MIME_TYPE, CANVAS_PPTX_MIME_TYPE } from "@octant/contracts/canvas-export";
import { expect, it, vi } from "vitest";
import {
  quarterlyCanvasId as canvasId,
  roadmapCanvasId,
} from "../projects/canvasInventoryFixtures";
import {
  buildCanvasDocx,
  buildCanvasEditablePptx,
  buildCanvasSpreadsheetXlsx,
  canvasDocxPreview,
  canvasEditableDeck,
  canvasEditablePptxPreview,
  canvasSpreadsheetCsvPreview,
  canvasSpreadsheetXlsxPreview,
} from "@octant/domain";
import { bytesToBase64 } from "../preview/renderedFileKind";
import { budgetWorkbook, canvasFixture, earlierSpreadsheetDocument } from "./test-fixtures";
import { saveCanvasHtmlFile } from "./canvasHtmlFile";

it("requires a CSV review and refuses substitutions before creating a browser download", async () => {
  const { definition, forecast } = earlierSpreadsheetDocument("csv");
  const sheet = forecast.sheets.find(({ sheetId }) => sheetId === "costs");
  if (!sheet) throw new Error("Expected the costs worksheet.");
  const preview = canvasSpreadsheetCsvPreview(forecast, sheet.sheetId, definition.title);
  if (preview.kind !== "ready") throw new Error("Expected a CSV preview.");
  const versionId = decodeCanvasVersionId("22222222-2222-4222-8222-222222222222");
  const request = {
    schemaVersion: 1,
    kind: "canvas-html-file",
    canvasId,
    versionId,
    form: "csv",
    csv: { blockId: forecast.blockId, sheetId: sheet.sheetId },
  } as const;
  const result = {
    kind: "ready-binary",
    canvasId,
    versionId,
    fileName: "Earlier report.csv",
    mimeType: "text/csv;charset=utf-8",
    base64: btoa("Net\r\n50\r\n"),
  } as const;
  const load = vi.fn(async () => result);
  expect(await saveCanvasHtmlFile(load, request)).toContain("Review the CSV file");
  expect(load).not.toHaveBeenCalled();
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  try {
    for (const mismatch of [
      { canvasId: roadmapCanvasId },
      { versionId: decodeCanvasVersionId("44444444-4444-4444-8444-444444444444") },
      { mimeType: "text/plain" },
      { fileName: "Other.csv" },
      { base64: btoa("Net\r\n25\r\n") },
    ]) {
      expect(
        await saveCanvasHtmlFile(async () => ({ ...result, ...mismatch }), request, preview),
      ).toMatch(/selected version|differs from the preview/);
    }
    expect(click).not.toHaveBeenCalled();
  } finally {
    click.mockRestore();
  }
});

it("refuses a missing Excel review or a substituted workbook before browser handoff", async () => {
  const { definition, forecast } = earlierSpreadsheetDocument("xlsx");
  const preview = canvasSpreadsheetXlsxPreview(forecast, definition);
  if (preview.kind !== "ready") throw new Error("Expected an Excel preview");
  const versionId = decodeCanvasVersionId("22222222-2222-4222-8222-222222222222");
  const request = {
    schemaVersion: 1,
    kind: "canvas-html-file",
    canvasId,
    versionId,
    form: "xlsx",
    xlsx: { blockId: forecast.blockId },
  } as const;
  const result = {
    kind: "ready-binary",
    canvasId,
    versionId,
    fileName: preview.fileName,
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    base64: bytesToBase64(buildCanvasSpreadsheetXlsx(forecast)),
  } as const;
  const load = vi.fn(async () => result);
  expect(await saveCanvasHtmlFile(load, request)).toContain("Review the Excel file");
  expect(load).not.toHaveBeenCalled();
  const create = vi.fn(() => "blob:xlsx");
  const original = URL.createObjectURL;
  const revoke = URL.revokeObjectURL;
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  URL.createObjectURL = create;
  URL.revokeObjectURL = vi.fn();
  try {
    for (const mismatch of [
      { canvasId: roadmapCanvasId },
      { versionId: decodeCanvasVersionId("44444444-4444-4444-8444-444444444444") },
      { mimeType: CANVAS_DOCX_MIME_TYPE },
      { fileName: "Other.xlsx" },
      { base64: bytesToBase64(buildCanvasSpreadsheetXlsx(budgetWorkbook)) },
    ]) {
      expect(
        await saveCanvasHtmlFile(async () => ({ ...result, ...mismatch }), request, preview),
      ).toMatch(/selected version|differs from the preview/);
    }
    expect(create).not.toHaveBeenCalled();
    const renamed = canvasSpreadsheetXlsxPreview(forecast, { title: "Bearer:abcdefghijklm" });
    if (renamed.kind !== "ready") throw new Error("Expected the fallback file name");
    expect(
      await saveCanvasHtmlFile(
        async () => ({ ...result, fileName: "Bearer abcdefghijklm.xlsx" }),
        request,
        renamed,
      ),
    ).toBe("Download requested for canvas.xlsx.");
    expect(click.mock.contexts[0]).toMatchObject({ download: "canvas.xlsx" });
  } finally {
    click.mockRestore();
    URL.createObjectURL = original;
    URL.revokeObjectURL = revoke;
  }
});

it("rejects a same-size deck from the same version before handing PowerPoint to the browser", async () => {
  const versionId = decodeCanvasVersionId("33333333-3333-4333-8333-333333333333");
  const createdAt = decodeUtcTimestamp("2026-09-09T15:01:22.000Z");
  const definition = decodeCanvasDefinition({
    ...canvasFixture,
    title: "Results",
    blocks: ["East", "West"].flatMap((region) => [
      { schemaVersion: 1, kind: "rich-text", blockId: `intro-${region}`, text: region },
      { schemaVersion: 1, kind: "metric", blockId: `cost-${region}`, label: "Cost", value: 50 },
      {
        schemaVersion: 1,
        kind: "deck",
        title: "Results",
        blockId: region,
        slides: [
          { slideId: `a-${region}`, blockId: `intro-${region}` },
          { slideId: `b-${region}`, blockId: `cost-${region}` },
        ],
      },
    ]),
  });
  const file = (region: string) => {
    const deck = canvasEditableDeck(definition.blocks, decodeCanvasBlockId(region));
    if (deck.kind !== "ready") throw new Error(deck.message);
    return buildCanvasEditablePptx(deck, new Date(createdAt), {});
  };
  const bytes = file("East");
  const other = file("West");
  expect(bytes.byteLength).toBe(other.byteLength);
  const request = {
    schemaVersion: 1,
    kind: "canvas-html-file",
    form: "pptx",
    canvasId,
    versionId,
    pptx: { blockId: decodeCanvasBlockId("East") },
  } as const;
  const preview = canvasEditablePptxPreview({ definition, createdAt }, request.pptx.blockId);
  if (preview.kind !== "ready") throw new Error("Expected a PowerPoint preview");
  expect(JSON.stringify(preview.slides)).toContain("East");
  expect(JSON.stringify(preview.slides)).not.toContain("West");
  const result = {
    kind: "ready-binary",
    canvasId,
    versionId,
    fileName: "Results.pptx",
    mimeType: CANVAS_PPTX_MIME_TYPE,
    base64: bytesToBase64(bytes),
  } as const;
  const load = vi.fn(async () => result);
  expect(await saveCanvasHtmlFile(load, request)).toContain("Review the PowerPoint file");
  expect(load).not.toHaveBeenCalled();
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const create = vi.fn((_blob: Blob) => "blob:pptx");
  const original = URL.createObjectURL;
  const revoke = URL.revokeObjectURL;
  URL.createObjectURL = create;
  URL.revokeObjectURL = vi.fn();
  try {
    for (const mismatch of [
      { mimeType: "image/png" },
      { versionId: decodeCanvasVersionId("44444444-4444-4444-8444-444444444444") },
      { canvasId: roadmapCanvasId },
      { fileName: "Other.pptx" },
      { base64: bytesToBase64(bytes.slice(0, -1)) },
      { base64: bytesToBase64(other) },
    ]) {
      expect(
        await saveCanvasHtmlFile(async () => ({ ...result, ...mismatch }), request, preview),
      ).toMatch(/selected version|differs from the preview/);
    }
    expect(create).not.toHaveBeenCalled();
    click.mockImplementationOnce(() => {
      throw new Error("Download blocked");
    });
    expect(await saveCanvasHtmlFile(load, request, preview)).toContain("Check Downloads");
    expect(click).toHaveBeenCalledOnce();
    expect(document.querySelector("a[download]")).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledOnce();
    expect(await saveCanvasHtmlFile(load, request, preview)).toBe(
      "Download requested for Results.pptx.",
    );
    expect(click).toHaveBeenCalledTimes(2);
    const blob = create.mock.calls[0]?.[0];
    expect(blob?.type).toBe(CANVAS_PPTX_MIME_TYPE);
    expect(await blob?.arrayBuffer()).toEqual(bytes.buffer);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:pptx");
  } finally {
    click.mockRestore();
    URL.createObjectURL = original;
    URL.revokeObjectURL = revoke;
  }
});

it("passes only the reviewed Word file to the browser, even for a same-size change", async () => {
  const versionId = decodeCanvasVersionId("33333333-3333-4333-8333-333333333333");
  const request = {
    schemaVersion: 1,
    kind: "canvas-html-file",
    canvasId,
    versionId,
    form: "docx",
  } as const;
  const preview = canvasDocxPreview(canvasFixture);
  if (preview.kind !== "ready") throw new Error("Expected a Word preview");
  const bytes = buildCanvasDocx(canvasFixture, new Date("2026-03-09T10:00:00Z"));
  const result = {
    kind: "ready-binary",
    canvasId,
    versionId,
    fileName: "Signed Q3 report.docx",
    mimeType: CANVAS_DOCX_MIME_TYPE,
    base64: bytesToBase64(bytes),
  } as const;
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const create = vi.fn((_blob: Blob) => "blob:docx");
  const original = URL.createObjectURL;
  const revoke = URL.revokeObjectURL;
  URL.createObjectURL = create;
  URL.revokeObjectURL = vi.fn();
  try {
    for (const mismatch of [
      { mimeType: CANVAS_PPTX_MIME_TYPE },
      { canvasId: roadmapCanvasId },
      { versionId: decodeCanvasVersionId("44444444-4444-4444-8444-444444444444") },
      { fileName: "Different.docx" },
      { base64: bytesToBase64(buildCanvasDocx({ ...canvasFixture, title: "Signed Q4 report" })) },
    ]) {
      expect(
        await saveCanvasHtmlFile(async () => ({ ...result, ...mismatch }), request, preview),
      ).toMatch(/selected version|differs from the preview/);
    }
    expect(
      await saveCanvasHtmlFile(async () => Promise.reject(new Error("Offline")), request, preview),
    ).toContain("Word file could not be made");
    expect(create).not.toHaveBeenCalled();
    expect(await saveCanvasHtmlFile(async () => result, request, preview)).toBe(
      "Download requested for Signed Q3 report.docx.",
    );
    expect(click).toHaveBeenCalledOnce();
    const blob = create.mock.calls[0]?.[0];
    expect(blob?.type).toBe(CANVAS_DOCX_MIME_TYPE);
    expect(await blob?.arrayBuffer()).toEqual(bytes.buffer);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:docx");
  } finally {
    click.mockRestore();
    URL.createObjectURL = original;
    URL.revokeObjectURL = revoke;
  }
});
