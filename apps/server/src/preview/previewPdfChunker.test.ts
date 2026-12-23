import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  decodePreviewChunkId,
  decodePreviewTargetId,
  type PreviewChunkId,
  type PreviewTargetId,
} from "@octant/contracts/previews";
import { computePreviewSourceVersion } from "./previewSourceVersion";
import {
  computePdfBounds,
  parsePdf,
  producePdfChunks,
  DEFAULT_PDF_BUDGET,
} from "./previewPdfChunker";
import { buildPdfFixture } from "./previewTestFixtures";

const root = mkdtempSync(join(tmpdir(), "preview-pdf-"));
const filePath = join(root, "doc.pdf");
const targetId = decodePreviewTargetId("11111111-1111-4111-8111-111111111111") as PreviewTargetId;
const chunkId = decodePreviewChunkId("22222222-2222-4222-8222-222222222222") as PreviewChunkId;

beforeEach(() => {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function versionOfFile() {
  const v = computePreviewSourceVersion(filePath);
  if (!v.ok) throw new Error("source version unavailable");
  return v.sourceVersion;
}

describe("parsePdf", () => {
  it("keeps drawings when page text mentions PDF footer markers", () => {
    const bytes = buildPdfFixture([["The startxref keyword"], ["The %%EOF marker"]]);
    const parsed = parsePdf(bytes, { maxPages: 100, maxPageTextBytes: 4096 });
    expect(parsed?.pageObjectNumbers).toHaveLength(2);
    expect(parsed?.pages[0]).toContain("The startxref keyword");
    expect(parsed?.pages[1]).toContain("The %%EOF marker");
  });

  it("extracts per-page text from uncompressed content streams", () => {
    const bytes = buildPdfFixture([["Hello World", "Second line"], ["Page two body"]]);
    const parsed = parsePdf(bytes, { maxPages: 100, maxPageTextBytes: 4096 });
    expect(parsed?.pages).toHaveLength(2);
    expect(parsed?.pages[0]).toContain("Hello World");
    expect(parsed?.pages[0]).toContain("Second line");
    expect(parsed?.pages[1]).toContain("Page two body");
  });

  it("reports a page whose text it cut at the page text limit", () => {
    const bytes = buildPdfFixture([["a".repeat(100)], ["short"]]);
    const parsed = parsePdf(bytes, { maxPages: 100, maxPageTextBytes: 40 });
    expect(parsed?.pages[0]).toHaveLength(40);
    expect(parsed?.truncated).toBe(true);
    expect(parsePdf(bytes, { maxPages: 100, maxPageTextBytes: 4096 })?.truncated).toBe(false);
  });

  it("returns undefined for a non-PDF input", () => {
    const parsed = parsePdf(Buffer.from("not a pdf"), {
      maxPages: 100,
      maxPageTextBytes: 4096,
    });
    expect(parsed).toBeUndefined();
  });

  it("honors PDF string escapes for parentheses", () => {
    const bytes = buildPdfFixture([["escaped (paren) text"]]);
    const parsed = parsePdf(bytes, { maxPages: 100, maxPageTextBytes: 4096 });
    expect(parsed?.pages[0]).toContain("escaped (paren) text");
  });
});

describe("computePdfBounds", () => {
  it("reports the page count", () => {
    const bytes = buildPdfFixture([["a"], ["b"], ["c"]]);
    expect(computePdfBounds(bytes).pages).toBe(3);
  });

  it("returns empty bounds for a non-PDF input", () => {
    expect(computePdfBounds(Buffer.from("not a pdf"))).toEqual({});
  });
});

describe("producePdfChunks", () => {
  it("withholds drawings when a compressed revision swaps content without changing page numbers", () => {
    const original = Buffer.from(buildPdfFixture([["First"], ["Second"]]));
    const previous = /startxref\s+(\d+)/.exec(original.toString("latin1"))?.[1];
    if (!previous) throw Error("Missing fixture cross-reference table");
    // Keep page objects 3 and 5 but point them at one another's content
    // streams. The new page definitions live only inside object stream 8.
    const page = (contents: number) =>
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents ${contents} 0 R >>\n`;
    const header = `3 0 5 ${page(6).length} `;
    const data = deflateSync(header + page(6) + page(4));
    const objects = Buffer.concat([
      Buffer.from(
        `8 0 obj\n<< /Type /ObjStm /N 2 /First ${header.length} /Filter /FlateDecode /Length ${data.length} >>\nstream\n`,
      ),
      data,
      Buffer.from("\nendstream\nendobj\n"),
    ]);
    const offset = original.length + objects.length;
    const entry = (kind: number, position: number, index: number) => {
      const bytes = Buffer.alloc(7);
      bytes.writeUInt8(kind, 0);
      bytes.writeUInt32BE(position, 1);
      bytes.writeUInt16BE(index, 5);
      return bytes;
    };
    const xref = Buffer.concat([
      entry(2, 8, 0),
      entry(2, 8, 1),
      entry(1, original.length, 0),
      entry(1, offset, 0),
    ]);
    const verifiedSource = Buffer.concat([
      original,
      objects,
      Buffer.from(
        `9 0 obj\n<< /Type /XRef /Size 10 /Root 1 0 R /Prev ${previous} /Index [3 1 5 1 8 2] /W [1 4 2] /Length ${xref.length} >>\nstream\n`,
      ),
      xref,
      Buffer.from(`\nendstream\nendobj\nstartxref\n${offset}\n%%EOF\n`),
    ]);
    writeFileSync(filePath, verifiedSource);
    const chunks = [
      ...producePdfChunks({
        filePath,
        targetId,
        chunkId,
        verifiedSource,
        sourceVersion: versionOfFile(),
        budget: { ...DEFAULT_PDF_BUDGET, maxRenderBytes: 1024 * 1024 },
      }),
    ];
    expect(chunks.map(({ payload }) => payload)).toEqual([
      { kind: "pdf", pageText: "First" },
      { kind: "pdf", pageText: "Second" },
    ]);
  });

  it.each(["/Prev", "/Pr#65v", "/XRefStm", "/XRef#53tm"])(
    "keeps the text but omits page references when a single trailer names %s",
    (key) => {
      const original = Buffer.from(buildPdfFixture([["First"]])).toString("latin1");
      const bytes = Buffer.from(original.replace("trailer\n<<", `trailer\n<< ${key} 64`), "latin1");
      const parsed = parsePdf(bytes, DEFAULT_PDF_BUDGET);
      expect(parsed?.pages).toEqual(["First"]);
      expect(parsed?.pageObjectNumbers).toBeUndefined();
    },
  );

  it("keeps only host text when an incremental revision reverses the page order", () => {
    const original = Buffer.from(buildPdfFixture([["First"], ["Second"]]));
    const previous = /startxref\s+(\d+)/.exec(original.toString("latin1"))?.[1];
    if (!previous) throw Error("Missing fixture cross-reference table");
    const catalog = "8 0 obj\n<< /Type /Catalog /Pages 9 0 R >>\nendobj\n";
    const tree = "9 0 obj\n<< /Type /Pages /Kids [5 0 R 3 0 R] /Count 2 >>\nendobj\n";
    const xref = [
      "xref",
      "8 2",
      original.length.toString().padStart(10, "0") + " 00000 n ",
      (original.length + catalog.length).toString().padStart(10, "0") + " 00000 n ",
      "trailer",
      `<< /Size 10 /Root 8 0 R /Prev ${previous} >>`,
      "startxref",
      String(original.length + catalog.length + tree.length),
      "%%EOF",
      "",
    ].join("\n");
    const verifiedSource = Buffer.concat([original, Buffer.from(catalog + tree + xref)]);
    writeFileSync(filePath, verifiedSource);
    const chunks = [
      ...producePdfChunks({
        filePath,
        targetId,
        chunkId,
        verifiedSource,
        sourceVersion: versionOfFile(),
        budget: { ...DEFAULT_PDF_BUDGET, maxRenderBytes: 1024 * 1024 },
      }),
    ];
    expect(chunks.map(({ payload }) => payload)).toEqual([
      { kind: "pdf", pageText: "First" },
      { kind: "pdf", pageText: "Second" },
    ]);
  });

  it("emits one chunk per page with the page number and extracted text", () => {
    writeFileSync(filePath, buildPdfFixture([["Page one text"], ["Page two text"]]));
    const chunks = [
      ...producePdfChunks({
        filePath,
        targetId,
        chunkId,
        sourceVersion: versionOfFile(),
        budget: DEFAULT_PDF_BUDGET,
      }),
    ];
    expect(chunks).toHaveLength(2);
    expect(chunks[0]?.descriptor).toEqual({ kind: "pdf", page: 1 });
    expect(chunks[0]?.payload).toMatchObject({ kind: "pdf", pageText: "Page one text" });
    expect(chunks.at(-1)?.isFinal).toBe(true);
  });

  it("yields nothing for a non-PDF file", () => {
    writeFileSync(filePath, Buffer.from("not a pdf"));
    const chunks = [
      ...producePdfChunks({
        filePath,
        targetId,
        chunkId,
        sourceVersion: versionOfFile(),
        budget: DEFAULT_PDF_BUDGET,
      }),
    ];
    expect(chunks).toHaveLength(0);
  });
});
