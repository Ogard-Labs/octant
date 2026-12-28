import { createHash, randomUUID } from "node:crypto";
import {
  linkSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { decodeWindowId } from "@octant/contracts";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlock,
  decodeCanvasSpreadsheetBlock,
} from "@octant/contracts/canvas";
import { decodePreviewTarget, type PreviewTextRequest } from "@octant/contracts/previews";
import {
  buildCanvasDocx,
  buildCanvasEditablePptx,
  buildCanvasSpreadsheetXlsx,
  canvasEditableDeck,
  parseCanvasSpreadsheetXlsx,
} from "@octant/domain";
import { readCanvasPowerPointImport } from "@octant/domain/canvas-powerpoint-import";
import { readCanvasWordImport } from "@octant/domain/canvas-word-import";
import { getWorkFormatAdapter } from "../folder/workFormatAdapter";
import { liveWorkFilesystem } from "../folder/workFilesystemPort";
import {
  wordParts,
  presentationParts,
  slideTableParts,
  splitSlideTableParts,
  speakerNotesParts,
  textBoxParts,
  workbookParts,
  sharedWorkbookParts,
  packageBytes,
  substitute,
} from "../folder/workOfficeRevisionFixtures";
import { readWorkZip } from "../folder/workZipPort";
import { MAX_PREVIEW_CHUNK_TEXT_BYTES } from "./previewFormatBudget";
import { PreviewService, type PreviewAuthorityContext } from "./previewService";
import { buildReviewWorkbookFixture, buildXlsxFixture } from "./previewTestFixtures";

let root: string;
const windowId = decodeWindowId(randomUUID());

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "office-source-")));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

function file(
  format: "docx" | "pptx" | "xlsx",
  source: Map<string, Uint8Array> | Uint8Array,
  maxRenderBytes = 4_194_304,
) {
  const displayName = "Review." + format;
  const target = decodePreviewTarget({
    kind: "file",
    targetId: randomUUID(),
    projectId: randomUUID(),
    hostId: randomUUID(),
    opaqueRef: randomUUID(),
    displayName,
  });
  const path = join(root, displayName);
  const bytes = source instanceof Uint8Array ? source : packageBytes(source);
  writeFileSync(path, bytes);
  const authority: PreviewAuthorityContext = {
    mode: "work",
    projectType: "work",
    activeProjectId: target.projectId,
    activeHostId: target.hostId,
    localWindowId: windowId,
    posture: "approval-gated",
  };
  const scope = vi.fn((): string | undefined => "thread1");
  const current = vi.fn(() => true);
  const service = new PreviewService({
    hostId: target.hostId,
    budget: { maxSniffBytes: 4096, maxByteSize: 8_388_608, maxRenderBytes },
    textBudget: { maxLinesPerChunk: 200, maxBytesPerChunk: 65536 },
    officeScope: scope,
    targetResolver: {
      resolve: async () => ({
        ok: true,
        relativePath: displayName,
        displayName,
        folder: root,
        current,
      }),
    },
    projectRootResolver: { resolve: async () => ({ ok: true, canonicalRoot: root }) },
  });
  function send(
    change?: PreviewTextRequest["change"],
    as = authority,
    workbookCell?: PreviewTextRequest["workbookCell"],
  ) {
    return service.text({
      authority: as,
      request: { target, ...(change && { change }), ...(workbookCell && { workbookCell }) },
      current: async () => true,
      currentWindow: current,
    });
  }
  async function open() {
    const response = await send();
    expect(response.kind).toBe("ready");
    if (response.kind !== "ready") throw new Error(response.kind);
    return response;
  }
  async function preview() {
    const result = await service.open({ authority, target });
    if (result.kind !== "ready" && result.kind !== "limited-fidelity") throw new Error(result.kind);
    const { sourceVersion, capabilities } = result.manifest;
    expect(capabilities.canSelect).toBe(true);
    const reply = await service.readChunks({ authority, target, sourceVersion, afterSequence: 0 });
    if (reply.kind !== "chunks") throw new Error(reply.kind);
    return {
      digest: sourceVersion.contentSha256,
      content: reply.chunks.map((chunk) => chunk.payload),
    };
  }
  return { scope, current, bytes, path, open, send, authority, target, preview };
}

it.each([
  {
    format: "docx",
    fixture: wordParts,
    before: "Annual Draft\nDraft\nReview",
    after: "Annual Final\nDraft\nReview",
    edited: ["word/document.xml"],
  },
  {
    format: "xlsx",
    fixture: workbookParts,
    before: "Label,19,TRUE,45000,38",
    after: "Label,25,TRUE,45000,38",
    edited: ["xl/worksheets/sheet1.xml", "xl/worksheets/totals.xml", "xl/workbook.xml"],
  },
  {
    format: "pptx",
    fixture: presentationParts,
    before: "# First\n- Revenue\n|1.1.1/257.6 Revenue\n---\n# Last\n- Fixed",
    after: "# First\n- Revenue\n|1.1.1/257.6 Revenue\n---\n# Last\n- Final",
    edited: ["ppt/slides/slide1.xml"],
  },
] as const)(
  "edits a local $format and verifies the installed revision without touching unrelated parts",
  async ({ format, fixture, before, after, edited }) => {
    const parts = fixture();
    const { path, bytes, open, send, preview } = file(format, parts);
    const source = await open();
    expect(source.text).toBe(before);
    expect((await preview()).digest).toBe(source.fileKey);
    expect(source.fileKey).toBe(createHash("sha256").update(bytes).digest("hex"));
    const result = await send({ revision: source.revision, text: after });
    const saved = readFileSync(path);
    const expected = format === "xlsx" ? "Label,25,TRUE,45000," : after;
    const legacy = format === "pptx" ? expected.replace("\n|1.1.1/257.6 Revenue", "") : expected;
    expect(getWorkFormatAdapter(format)?.decode(saved)).toBe(legacy);
    expect(result).toEqual({ ...(await open()), kind: "saved" });
    expect(result).toMatchObject({
      text: expected,
      fileKey: createHash("sha256").update(saved).digest("hex"),
    });
    const refreshed = await preview();
    expect(refreshed.digest).toBe(createHash("sha256").update(saved).digest("hex"));
    if (format === "docx") expect(refreshed.content[0]).toMatchObject({ text: "Annual Final" });
    if (format === "pptx")
      expect(refreshed.content[1]).toMatchObject({ slideText: expect.stringContaining("Final") });
    if (format === "xlsx")
      expect(refreshed.content[0]).toMatchObject({
        rows: [["Label", 25, true, expect.anything(), ""]],
        cellDetails: [{ row: 1, column: 5, formula: "B1*2", result: "missing" }],
      });
    const reopened = readWorkZip(saved);
    expect([...reopened.keys()]).toEqual([...parts.keys()]);
    for (const [name, part] of parts) {
      expect(Buffer.compare(reopened.get(name)!, part) !== 0, name).toBe(
        edited.some((key) => key === name),
      );
    }
    if (format === "xlsx") {
      expect(Buffer.from(reopened.get("xl/worksheets/totals.xml")!).toString()).toContain(
        "<f>Sheet1!B1+23</f></c>",
      );
      expect(Buffer.from(reopened.get("xl/workbook.xml")!).toString()).toContain(
        'fullCalcOnLoad="1"',
      );
    }
    expect(await send({ revision: source.revision, text: before })).toEqual({ kind: "conflict" });
    expect(readdirSync(root)).toHaveLength(1);
  },
);

// Leave the exporter ZIP intact on input. Only the expected XML changes below
// may differ after saving, including in the parts that contain the edit.
async function roundTripCanvasFile(
  format: "docx" | "pptx" | "xlsx",
  bytes: Uint8Array,
  before: string,
  text: string,
  edits: ReadonlyArray<readonly [string, string, string]>,
) {
  const { path, open, send, preview } = file(format, bytes);
  const source = await open();
  expect(source.text).toBe(before);
  expect((await preview()).digest).toBe(source.fileKey);
  const result = await send({ revision: source.revision, text });
  expect(result.kind).toBe("saved");
  const reopened = await open();
  expect(reopened.text).toBe(text);
  expect(result).toEqual({ ...reopened, kind: "saved" });
  expect((await preview()).digest).toBe(reopened.fileKey);
  const saved = new Uint8Array(readFileSync(path));
  const expected = readWorkZip(bytes);
  for (const [name, from, to] of edits) substitute(expected, name, from, to);
  expect(readWorkZip(saved)).toEqual(expected);
  return saved;
}

const schemaVersion = CANVAS_SCHEMA_VERSION;
const teams = decodeCanvasBlock({
  schemaVersion,
  kind: "table",
  blockId: "teams",
  columns: [{ id: "team", label: "Team", type: "text" }],
  rows: [{ id: "north", cells: ["North"] }],
});

function canvasWordFile() {
  return buildCanvasDocx({
    title: "Review",
    document: { page: { size: "a4", header: "Internal", footer: "Board" } },
    blocks: [
      decodeCanvasBlock({
        schemaVersion,
        kind: "rich-text",
        blockId: "status",
        text: "Annual **Draft**",
      }),
      teams,
    ],
  });
}

it("refuses a Word paragraph one UTF-8 byte over the preview limit and reopens at the limit", async () => {
  const { path, bytes, open, send, preview } = file("docx", canvasWordFile());
  const source = await open();
  // Both runs count toward the limit. The XML escape for & still contributes just one byte.
  const prefix = "Annual ";
  const value = "x".repeat(MAX_PREVIEW_CHUNK_TEXT_BYTES - Buffer.byteLength(prefix + "&🌍"));
  const edit = (suffix: string) =>
    send({ revision: source.revision, text: source.text.replace("Draft", value + suffix) });

  const refused = await edit("&x🌍");
  const reopened = await send();
  expect([refused.kind, reopened.kind]).toEqual(["unsupported", "ready"]);
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  expect(reopened).toEqual(source);

  const saved = await edit("&🌍");
  expect(saved.kind).toBe("saved");
  const current = await open();
  expect(saved).toEqual({ ...current, kind: "saved" });
  expect(current.text).toBe(source.text.replace("Draft", value + "&🌍"));
  expect((await preview()).content[1]).toMatchObject({ text: prefix + value + "&🌍" });
});

it("refuses editing when the Word preview already omits the last paragraph", async () => {
  const limit = Buffer.byteLength("ReviewAnnual DraftTeamNorth") - 1;
  const { path, send, preview, bytes } = file("docx", canvasWordFile(), limit);
  expect((await preview()).content.at(-1)).toMatchObject({ text: "" });
  expect(await send()).toEqual({ kind: "unsupported" });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
});

it("counts only visible UTF-8 text across all Word paragraphs against the render limit", async () => {
  const blocks = ["Review", "Annual 🌍OK", "Team", "North"];
  const limit = Buffer.byteLength(blocks.join(""));
  const { path, open, send, preview, bytes } = file("docx", canvasWordFile(), limit);
  const source = await open();
  const text = blocks.join("\n");
  // One extra byte in the edited paragraph would hide the last, untouched cell.
  const tooLong = text.replace("OK", "OK!");
  expect(await send({ revision: source.revision, text: tooLong })).toEqual({ kind: "unsupported" });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  expect(await open()).toEqual(source);

  const saved = await send({ revision: source.revision, text });
  expect(saved.kind).toBe("saved");
  expect((await open()).text).toBe(text);
  expect((await preview()).content).toMatchObject(blocks.map((text) => ({ text })));
});

it("round-trips styled Word text beside a table and running headers from Canvas", async () => {
  const saved = await roundTripCanvasFile(
    "docx",
    canvasWordFile(),
    "Review\nAnnual Draft\nTeam\nNorth",
    "Review\nAnnual R&D\nTeam\nNorth",
    [["word/document.xml", ">Draft<", ">R&amp;D<"]],
  );
  expect(readCanvasWordImport(saved, undefined)).toMatchObject({
    ok: true,
    parts: [
      { text: "Review" },
      { markdown: "Annual **R&D**" },
      { kind: "table", header: ["Team"], rows: [["North"]] },
    ],
  });
});

const totalsCell = { worksheet: 2, sheetId: 2, worksheetName: "Totals", row: 2, column: 2 };
const totalsPath = "xl/worksheets/totals.xml";

it("edits a shared string on a later sheet by relationship and invalidates both sheets' formulas", async () => {
  const parts = sharedWorkbookParts();
  const first = "xl/worksheets/sheet1.xml";
  substitute(parts, first, "<f>B1*2</f><v>38</v>", "<f>LEN(Totals!B2)</f><v>5</v>");
  substitute(parts, "xl/workbook.xml", 'sheetId="2"', 'sheetId="42"');
  const cell = { ...totalsCell, sheetId: 42 };
  const { send, path, preview, open } = file("xlsx", parts);
  const source = await send(undefined, undefined, cell);
  if (source.kind !== "ready") throw new Error(source.kind);
  expect(source.text).toBe("5\nYear,Sales\n2025,19");
  expect((await preview()).content[1]).toMatchObject({ sheetId: 42, worksheetName: "Totals" });
  const change = { revision: source.revision, text: source.text.replace("Sales", "Income") };
  const result = await send(change, undefined, cell);
  expect(result).toMatchObject({ kind: "saved", text: "\nYear,Income\n2025,19" });
  expect(result).toEqual({ ...(await send(undefined, undefined, cell)), kind: "saved" });
  expect((await open()).text).toBe("Sales,19,TRUE,45000,,Sales");
  substitute(parts, first, "<v>5</v>", "");
  substitute(parts, totalsPath, "<v>5</v>", "");
  substitute(parts, totalsPath, '<c r="B2" t="s"><v>1', '<c r="B2" t="s"><v>2');
  substitute(parts, "xl/sharedStrings.xml", 'uniqueCount="2"', 'uniqueCount="3"');
  substitute(
    parts,
    "xl/sharedStrings.xml",
    "</sst>",
    '<si><t xml:space="preserve">Income</t></si></sst>',
  );
  substitute(parts, "xl/workbook.xml", 'fullCalcOnLoad="0"', 'fullCalcOnLoad="1"');
  const saved = readFileSync(path);
  const reopened = readWorkZip(saved);
  expect([...reopened.keys()]).toEqual([...parts.keys()]);
  for (const [name, bytes] of parts)
    expect(Buffer.from(bytes).equals(reopened.get(name)!), name).toBe(true);
  expect(await send(change, undefined, cell)).toEqual({ kind: "conflict" });
  expect(readFileSync(path)).toEqual(saved);
});

it("binds a workbook revision to one reviewed sheet and input, including on an identical grid", async () => {
  const parts = workbookParts();
  const first = "xl/worksheets/sheet1.xml";
  parts.set(totalsPath, parts.get(first)!);
  substitute(parts, totalsPath, '<drawing r:id="rId2"/>', "");
  const { send, open, bytes, path, authority } = file("xlsx", parts);
  const cell = { ...totalsCell, row: 1 };
  const source = await send(undefined, undefined, cell);
  if (source.kind !== "ready") throw new Error(source.kind);
  const change = { revision: source.revision, text: source.text.replace("19", "20") };
  expect((await open()).revision).not.toBe(source.revision);
  expect(await send(change)).toEqual({ kind: "conflict" });
  expect(
    await send(change, undefined, { ...cell, worksheet: 1, worksheetName: "Sheet1", sheetId: 1 }),
  ).toEqual({ kind: "conflict" });
  expect(await send(change, undefined, { ...cell, column: 1 })).toEqual({ kind: "conflict" });
  expect(await send(change, { ...authority, posture: "plan" }, cell)).toEqual({
    kind: "unauthorized",
  });
  for (const text of [source.text, change.text].map((value) => value.replace("Label", "Other"))) {
    expect(await send({ ...change, text }, undefined, cell)).toEqual({ kind: "unsupported" });
  }
  for (const invalid of [
    { worksheet: 1 },
    { worksheet: 3 },
    { worksheetName: "Sheet1" },
    { sheetId: 1 },
    { column: 5 },
    { column: 6 },
  ]) {
    expect(await send(undefined, undefined, { ...cell, ...invalid })).toEqual({
      kind: "unsupported",
    });
  }
  expect(readFileSync(path).equals(bytes)).toBe(true);
});

it("does not follow a sheet to a new tab on conflict or redirect a legacy edit", async () => {
  const parts = workbookParts();
  const { send, path } = file("xlsx", parts);
  const source = await send(undefined, undefined, totalsCell);
  if (source.kind !== "ready") throw new Error(source.kind);
  const first = '<sheet name="Sheet1" sheetId="1" r:id="rId1"/>';
  const second = '<sheet name="Totals" sheetId="2" r:id="rId2"/>';
  substitute(parts, "xl/workbook.xml", first + second, second + first);
  const reordered = packageBytes(parts);
  writeFileSync(path, reordered);
  const change = { revision: source.revision, text: source.text.replace("Sales", "Income") };
  expect(await send(change, undefined, totalsCell)).toEqual({ kind: "conflict" });
  expect(await send(undefined, undefined, totalsCell)).toEqual({ kind: "unsupported" });
  expect(await send()).toEqual({ kind: "unsupported" });
  expect(readFileSync(path).equals(reordered)).toBe(true);
  const moved = { ...totalsCell, worksheet: 1 };
  const current = await send(undefined, undefined, moved);
  if (current.kind !== "ready") throw new Error(current.kind);
  expect(current.text).toBe(source.text);
  const saved = await send({ ...change, revision: current.revision }, undefined, moved);
  expect(saved).toMatchObject({ kind: "saved", text: "\nYear,Income\n2025,19" });
});

it.each(["hidden", "veryHidden"])(
  "refuses a %s worksheet and still allows a visible sheet after it",
  async (state) => {
    const parts = workbookParts();
    substitute(parts, "xl/workbook.xml", 'name="Sheet1"', 'name="Sheet1" state="' + state + '"');
    const { send, preview, path, bytes } = file("xlsx", parts);
    expect((await preview()).content[0]).not.toHaveProperty("sheetId");
    expect((await send()).kind).toBe("unsupported");
    const hidden = { worksheet: 1, sheetId: 1, worksheetName: "Sheet1", row: 1, column: 1 };
    expect(await send(undefined, undefined, hidden)).toEqual({ kind: "unsupported" });
    expect(readFileSync(path).equals(bytes)).toBe(true);
    const source = await send(undefined, undefined, totalsCell);
    if (source.kind !== "ready") throw new Error(source.kind);
    const change = { revision: source.revision, text: source.text.replace("Sales", "Income") };
    expect((await send(change, undefined, totalsCell)).kind).toBe("saved");
  },
);

it("withholds all Excel edit actions if a later sheet is protected", async () => {
  const parts = workbookParts();
  substitute(parts, totalsPath, "</sheetData>", "</sheetData><sheetProtection/>");
  const { send, preview, path, bytes } = file("xlsx", parts);
  const sheets = (await preview()).content;
  expect(sheets).toHaveLength(2);
  for (const sheet of sheets) expect(sheet).not.toHaveProperty("sheetId");
  expect(
    await send(undefined, undefined, {
      worksheet: 1,
      sheetId: 1,
      worksheetName: "Sheet1",
      row: 1,
      column: 1,
    }),
  ).toEqual({ kind: "unsupported" });
  expect(readFileSync(path).equals(bytes)).toBe(true);
});

it.each([
  ["protection", "<sheetProtection/>"],
  ["a table", '<tableParts count="1"/>'],
  ["a merged input", '<mergeCells><mergeCell ref="B2:C2"/></mergeCells>'],
])("refuses %s on a later worksheet before editing", async (_, xml) => {
  const parts = workbookParts();
  substitute(parts, totalsPath, "</sheetData>", "</sheetData>" + xml);
  const { send, bytes, path } = file("xlsx", parts);
  expect(await send(undefined, undefined, totalsCell)).toEqual({ kind: "unsupported" });
  expect(readFileSync(path).equals(bytes)).toBe(true);
});

it("refuses to read a cell beyond the visible rows and rejects worksheet selection on Word", async () => {
  const { send } = file("xlsx", workbookParts(), 100);
  expect(await send(undefined, undefined, totalsCell)).toEqual({ kind: "unsupported" });
  expect(await file("docx", wordParts()).send(undefined, undefined, totalsCell)).toEqual({
    kind: "unsupported",
  });
});

it("keeps a visible Excel row at 256 KiB and refuses one extra UTF-8 byte", async () => {
  // Each inline string costs its UTF-8 length plus one byte in the preview.
  const row = Array.from("ABCDEFGH", (letter) => letter.repeat(32_767));
  const { path, bytes, open, send, preview } = file("xlsx", buildXlsxFixture([row]));
  const source = await open();
  expect((await preview()).content).toMatchObject([{ rows: [row] }]);

  const edit = (text: string) => send({ revision: source.revision, text });
  const refused = await edit(source.text.replace("A", "é"));
  expect([refused.kind, (await preview()).content.length]).toEqual(["unsupported", 1]);
  expect(readFileSync(path).equals(bytes)).toBe(true);
  expect(await open()).toEqual(source);

  const text = source.text.replace("AA", "é");
  const saved = await edit(text);
  expect(saved).toMatchObject({ kind: "saved", text });
  expect(saved).toEqual({ ...(await open()), kind: "saved" });
  expect((await preview()).content).toMatchObject([{ rows: [text.split(",")] }]);
});

it("allows new Excel chunk boundaries when a column is already outside the preview", async () => {
  const row = Array.from("ABCDEFGH", (letter) => letter.repeat(32_767));
  row[0] = "A".repeat(32_765); // Leave two bytes for the next visible row.
  const parts = readWorkZip(buildXlsxFixture([row, ["Y", "Outside"]]));
  substitute(parts, "xl/worksheets/sheet1.xml", 'r="B2"', 'r="ALM2"'); // Column 1,001.
  const { open, send, preview } = file("xlsx", parts);
  const source = await open();
  expect((await preview()).content).toMatchObject([{ rows: [row, ["Y"]] }]);

  const text = source.text.replace("A", "é");
  expect((await send({ revision: source.revision, text })).kind).toBe("saved");
  expect((await open()).text).toBe(text);
  expect((await preview()).content).toMatchObject([
    { rows: [row.map((value) => value.replace("A", "é"))] },
    { rows: [["Y"]] },
  ]);
});

it("allows edits in a partial Excel preview without losing another visible row", async () => {
  const rows = [["One"], ["Two"], ["Three"]];
  const { path, bytes, open, send, preview } = file("xlsx", buildXlsxFixture(rows), 8);
  const source = await open();
  expect((await preview()).content).toMatchObject([{ rows: rows.slice(0, 2) }]);
  const edit = (value: string) =>
    send({ revision: source.revision, text: source.text.replace("One", value) });

  const refused = await edit("Öne");
  expect(refused.kind).toBe("unsupported");
  expect(readFileSync(path).equals(bytes)).toBe(true);
  expect(await open()).toEqual(source);

  expect((await edit("Én")).kind).toBe("saved");
  expect((await open()).text).toBe("Én\nTwo\nThree");
  expect((await preview()).content).toMatchObject([{ rows: [["Én"], ["Two"]] }]);
});

it("allows the last visible Excel row to fill the render budget before an empty sheet", async () => {
  const parts = readWorkZip(buildReviewWorkbookFixture());
  const first = "xl/worksheets/sheet1.xml";
  const second = "xl/worksheets/sheet2.xml";
  const input = readWorkZip(buildXlsxFixture([["A"]])).get(first);
  const empty = readWorkZip(buildXlsxFixture([])).get(first);
  if (!input || !empty) throw new Error("Missing test worksheet");
  parts.set(first, input);
  parts.set(second, empty);
  const { open, send, preview, path } = file("xlsx", parts, 3);
  const source = await open();
  expect((await preview()).content).toMatchObject([{ rows: [["A"]] }, { rows: [] }]);

  expect((await send({ revision: source.revision, text: "é" })).kind).toBe("saved");
  expect((await open()).text).toBe("é");
  expect((await preview()).content).toMatchObject([{ rows: [["é"]] }]);
  expect(readWorkZip(readFileSync(path)).get(second)).toEqual(empty);
});

it("keeps later Excel sheets visible when dates, formula details and frozen panes share the render limit", async () => {
  const parts = workbookParts();
  substitute(
    parts,
    "xl/worksheets/sheet1.xml",
    "<cols>",
    '<sheetViews><sheetView workbookViewId="0"><pane state="frozen" ySplit="1"/></sheetView></sheetViews><cols>',
  );
  const frozenPane = { rows: 1, columns: 0 };
  // The two sheets cost 41 and 35 bytes for values, plus 57 and 65 for formula details.
  const limit = 41 + 35 + 57 + 65 + Buffer.byteLength(JSON.stringify({ frozenPane }));
  const { path, bytes, open, send, preview } = file("xlsx", parts, limit);
  const source = await open();
  const totals = { worksheetName: "Totals", rows: [[42], ["Year", "Sales"], [2025, 19]] };
  expect((await preview()).content).toMatchObject([{ frozenPane }, totals]);
  const edit = (label: string) =>
    send({ revision: source.revision, text: source.text.replace("Label", label) });

  // Clearing both numeric caches frees six bytes each, exactly enough for this longer label.
  const label = "Annual sales 2026";
  expect((await edit(label + "!")).kind).toBe("unsupported");
  expect(readFileSync(path).equals(bytes)).toBe(true);
  expect(await open()).toEqual(source);

  expect((await edit(label)).kind).toBe("saved");
  expect((await open()).text).toBe(label + ",19,TRUE,45000,");
  expect((await preview()).content).toMatchObject([
    { frozenPane, rows: [[label, 19, true, "2023-03-15", ""]] },
    { worksheetName: "Totals", rows: [[""], ["Year", "Sales"], [2025, 19]] },
  ]);
});

it("round-trips a Canvas Excel input and clears the dependent cache on another sheet", async () => {
  const sheet = decodeCanvasSpreadsheetBlock({
    schemaVersion,
    kind: "spreadsheet",
    blockId: "budget",
    title: "Budget",
    sheets: [
      {
        sheetId: "plan",
        name: "Plan",
        frozenColumns: 1,
        columns: [
          { id: "team", label: "Team", type: "text", widthPx: 160 },
          { id: "cost", label: "Cost", type: "currency", currencyCode: "EUR" },
        ],
        rows: [{ id: "north", cells: ["North", 17] }],
      },
      {
        sheetId: "summary",
        name: "Summary",
        columns: [{ id: "total", label: "Total", type: "number" }],
        rows: [{ id: "both", cells: [{ formula: "=Plan!B1*2" }] }],
      },
    ],
  });
  const saved = await roundTripCanvasFile(
    "xlsx",
    buildCanvasSpreadsheetXlsx(sheet),
    "Team,Cost\nNorth,17",
    "Team,Cost\nNorth,23",
    [
      ["xl/worksheets/sheet1.xml", "<v>17</v>", "<v>23</v>"],
      ["xl/worksheets/sheet2.xml", "<f>Plan!B2*2</f><v>34</v>", "<f>Plan!B2*2</f>"],
      ["xl/workbook.xml", "</sheets>", '</sheets><calcPr fullCalcOnLoad="1"/>'],
    ],
  );
  expect(parseCanvasSpreadsheetXlsx(saved, { blockId: "ledger", title: "Budget" })).toMatchObject({
    ok: true,
    block: {
      sheets: [
        { name: "Plan", frozenColumns: 1, rows: [{ cells: ["North", 23] }] },
        { name: "Summary", rows: [{ cells: [{ formula: "=Plan!B1*2" }] }] },
      ],
    },
  });
});

it("round-trips a Canvas PowerPoint bullet then a single cell on the second slide", async () => {
  const list = decodeCanvasBlock({
    schemaVersion,
    kind: "rich-text",
    blockId: "list",
    text: "- North\n- South",
  });
  const deck = decodeCanvasBlock({
    schemaVersion,
    kind: "deck",
    blockId: "report",
    title: "Report",
    slides: [
      { slideId: "a", blockId: list.blockId, title: "Regions" },
      { slideId: "b", blockId: teams.blockId, title: "Teams" },
    ],
  });
  const choice = canvasEditableDeck([list, teams, deck], deck.blockId);
  if (choice.kind !== "ready") throw new Error(choice.message);
  const before =
    "# Regions\n- North\n- South\n@1.1/256.8 1 / 2\n---\n# Teams\n|1.1.1/257.4 Team\n|1.2.1/257.4 North\n@1.1/257.8 2 / 2";
  const revised = before.replace("- South", "- East & West");
  const withBullet = await roundTripCanvasFile(
    "pptx",
    buildCanvasEditablePptx(choice, new Date("2026-01-01T00:00:00Z"), {}),
    before,
    revised,
    [["ppt/slides/slide1.xml", ">South<", ">East &amp; West<"]],
  );
  const saved = await roundTripCanvasFile(
    "pptx",
    withBullet,
    revised,
    revised.replace("|1.2.1/257.4 North", "|1.2.1/257.4 R&D"),
    [["ppt/slides/slide2.xml", ">North<", ">R&amp;D<"]],
  );
  expect(readCanvasPowerPointImport(saved, undefined)).toMatchObject({
    ok: true,
    parts: expect.arrayContaining([
      expect.objectContaining({ markdown: expect.stringContaining("- East & West") }),
      { kind: "table", header: ["Team"], rows: [["R&D"]] },
    ]),
  });
});

it("refuses partial, invalid, cross-style and tracked changes, even at Full access", async () => {
  const { path, bytes, open, send, authority } = file("docx", wordParts());
  const source = await open();
  for (const text of [
    "Annual report",
    "Changed\nDraft\nReview",
    source.text.replace("Review", "Reviewed"),
    source.text.replace("Draft", "\u0000"),
  ]) {
    expect(
      await send({ revision: source.revision, text }, { ...authority, posture: "full" }),
    ).toEqual({ kind: "unsupported" });
    expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  }
});

it("refuses changes to formulas, cached results, sparse structure and numeric types", async () => {
  const { path, bytes, open, send } = file("xlsx", workbookParts());
  const source = await open();
  for (const text of [
    source.text.replace("38", "=SUM(B1)"),
    source.text.replace("38", "0"),
    source.text.replace("19", "both"),
    source.text + ",extra",
  ]) {
    expect(await send({ revision: source.revision, text })).toEqual({ kind: "unsupported" });
    expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  }
});

it("fails closed on malformed packages and unsupported protection", async () => {
  const parts = wordParts();
  substitute(parts, "word/document.xml", "<w:body>", "<w:body><w:documentProtection/>");
  const { path, send } = file("docx", parts);
  expect(await send()).toEqual({ kind: "unsupported" });
  writeFileSync(path, "Plain text");
  expect(await send()).toEqual({ kind: "unsupported" });
});

it("rejects a different active thread, a revoked target, Plan, Code and non-local requests", async () => {
  const { open, send, scope, current, authority, path, bytes } = file("docx", wordParts());
  const source = await open();
  const edit = { revision: source.revision, text: source.text.replace("Draft", "Final") };
  const { localWindowId, ...remote } = authority;
  expect(localWindowId).toBe(windowId);
  expect(await send(edit, remote)).toEqual({ kind: "unauthorized" });
  expect(await send(edit, { ...authority, mode: "code" })).toEqual({ kind: "unauthorized" });
  expect(await send(edit, { ...authority, posture: "plan" })).toEqual({ kind: "unauthorized" });
  scope.mockReturnValue("thread2");
  expect(await send(edit)).toEqual({ kind: "conflict" });
  scope.mockReturnValue(undefined);
  expect(await send(edit)).toEqual({ kind: "unauthorized" });
  scope.mockReturnValue("thread1");
  current.mockReturnValue(false);
  expect(await send(edit)).toEqual({ kind: "unauthorized" });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
});

it("rechecks live authority at publication and cleans up its staging file", async () => {
  const { open, send, scope, path, bytes } = file("docx", wordParts());
  const source = await open();
  const publish = liveWorkFilesystem.publishFile!;
  vi.spyOn(liveWorkFilesystem, "publishFile").mockImplementation(async (input) => {
    scope.mockReturnValue(undefined);
    await publish(input);
  });
  expect(
    (await send({ revision: source.revision, text: source.text.replace("Draft", "Final") })).kind,
  ).toBe("unauthorized");
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  expect(readdirSync(root)).toHaveLength(1);
});

it("rejects identical replacements and redirected or multiply linked files", async () => {
  const { open, send, path, bytes } = file("docx", wordParts());
  const source = await open();
  const other = join(root, "new.docx");
  writeFileSync(other, bytes);
  renameSync(other, path);
  const change = { revision: source.revision, text: source.text.replace("Draft", "Final") };
  expect(await send(change)).toEqual({ kind: "conflict" });
  renameSync(path, other);
  symlinkSync(other, path);
  expect((await send(change)).kind).not.toBe("saved");
  renameSync(path, join(root, "link.docx"));
  linkSync(other, path);
  expect((await send(change)).kind).not.toBe("saved");
  expect(readFileSync(other)).toEqual(Buffer.from(bytes));
});

it("serializes stale writers even when the first save changes the inode", async () => {
  const { open, send } = file("docx", wordParts());
  const source = await open();
  const results = await Promise.all(
    ["First", "Other", "Newest"].map((word) =>
      send({ revision: source.revision, text: source.text.replace("Draft", word) }),
    ),
  );
  expect(results.map((result) => result.kind).sort()).toEqual(["conflict", "conflict", "saved"]);
});

it("keeps a pending save ahead of later reads when another window loses authority", async () => {
  const { open, send, scope } = file("docx", wordParts());
  const source = await open();
  const staged = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const publish = liveWorkFilesystem.publishFile!;
  vi.spyOn(liveWorkFilesystem, "publishFile").mockImplementationOnce(async (input) => {
    staged.resolve();
    await resume.promise;
    await publish(input);
  });
  const text = source.text.replace("Draft", "Ready");
  const saved = send({ revision: source.revision, text });
  await staged.promise;
  scope.mockReturnValueOnce(undefined);
  expect(await send()).toEqual({ kind: "unauthorized" });
  const queued = Promise.withResolvers<void>();
  scope.mockImplementationOnce(() => {
    queued.resolve();
    return "thread1";
  });
  const next = open();
  await queued.promise;
  resume.resolve();
  expect((await saved).kind).toBe("saved");
  expect((await next).text).toBe(text);
});

it.each(["", ' xml:space="default"'])(
  "preserves new edge spaces and literal formula-like text in a plain inline cell (%s)",
  async (space) => {
    const parts = workbookParts();
    const first = "xl/worksheets/sheet1.xml";
    substitute(parts, first, "<t>Label</t>", "<t" + space + ">Label</t>");
    const { path, open, send } = file("xlsx", parts);
    const source = await open();
    const change = {
      revision: source.revision,
      text: source.text.replace("Label", "=Value & more "),
    };
    expect((await send(change)).kind).toBe("saved");
    const part = readWorkZip(readFileSync(path)).get(first)!;
    expect(new TextDecoder().decode(part)).toContain(
      '<is><t xml:space="preserve">=Value &amp; more </t></is>',
    );
    expect((await open()).text).toBe("=Value & more ,19,TRUE,45000,");
  },
);

function alternatives(value: string) {
  return (
    '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="mc">' +
    value +
    "</mc:Choice><mc:Fallback>" +
    value +
    "</mc:Fallback></mc:AlternateContent>"
  );
}

it("refuses Word paragraph positions hidden from Document even when the visible text repeats", async () => {
  const parts = wordParts();
  const paragraph = "<w:p><w:r><w:t>Draft</w:t></w:r></w:p>";
  substitute(
    parts,
    "word/document.xml",
    "<w:body>",
    "<w:body>" + alternatives(paragraph) + paragraph.repeat(3),
  );
  const { send, preview, bytes, path } = file("docx", parts);
  expect((await preview()).content.slice(0, 3)).toMatchObject([
    { text: "Draft" },
    { text: "Draft" },
    { text: "Draft" },
  ]);
  expect(await send()).toEqual({ kind: "unsupported" });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
});

it.each([
  [
    "hidden formula",
    "xl/worksheets/totals.xml",
    "<f>Sheet1!B1+23</f>",
    alternatives("<f>Sheet1!B1+23</f>"),
  ],
  [
    "hidden row",
    "xl/worksheets/totals.xml",
    "<sheetData>",
    alternatives('<row r="4"><c r="C4"><f>A1*2</f><v>84</v></c></row>') + "<sheetData>",
  ],
  [
    "hidden merge",
    "xl/worksheets/sheet1.xml",
    "</sheetData>",
    "</sheetData>" + alternatives('<mergeCells><mergeCell ref="A1:B1"/></mergeCells>'),
  ],
  [
    "alternate workbook order",
    "xl/workbook.xml",
    "<sheets>",
    alternatives('<sheets><sheet name="Totals" sheetId="2" r:id="rId2"/></sheets>') + "<sheets>",
  ],
])("rejects a workbook with an unaccounted %s before editing", async (_, part, from, to) => {
  const parts = workbookParts();
  substitute(parts, part, from, to);
  const { send, path, bytes } = file("xlsx", parts);
  expect(await send()).toEqual({ kind: "unsupported" });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
});

it("checks actual worksheet merges even if the preview has no space for a warning", async () => {
  const parts = workbookParts();
  const name = "xl/worksheets/sheet1.xml";
  substitute(parts, name, '<c r="B1" s="0"><v>19</v></c>', "");
  substitute(
    parts,
    name,
    "</sheetData>",
    '</sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells>',
  );
  const { send, open, path, bytes, preview } = file("xlsx", parts, 110);
  const { content } = await preview();
  expect(content[0]).toMatchObject({ kind: "workbook" });
  expect(content[0]).not.toHaveProperty("mergedCells");
  const source = await open();
  for (const text of [source.text.replace("Label", "Other"), source.text.replace(",,", ",gap,")]) {
    expect(await send({ revision: source.revision, text })).toEqual({ kind: "unsupported" });
    expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  }
  expect(
    (await send({ revision: source.revision, text: source.text.replace("TRUE", "FALSE") })).kind,
  ).toBe("saved");
});

it("keeps blank slide positions read-only and lets another slide change", async () => {
  const parts = presentationParts();
  const slide = "ppt/slides/slide1.xml";
  substitute(parts, slide, ">Last<", "><");
  substitute(parts, slide, ">Fixed<", "><");
  const { send, open, path, bytes } = file("pptx", parts);
  const source = await open();
  expect(source.text).toBe("# First\n- Revenue\n|1.1.1/257.6 Revenue\n---\n");
  expect(await send({ revision: source.revision, text: source.text + "# Inserted" })).toEqual({
    kind: "unsupported",
  });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  expect(
    (await send({ revision: source.revision, text: source.text.replace("First", "Plan") })).kind,
  ).toBe("saved");
  expect(Buffer.compare(readWorkZip(readFileSync(path)).get(slide)!, parts.get(slide)!)).toBe(0);
});

it("refuses nested slide order alternatives even if their text matches", async () => {
  const parts = presentationParts();
  substitute(
    parts,
    "ppt/presentation.xml",
    "<p:sldIdLst>",
    alternatives('<p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>') + "<p:sldIdLst>",
  );
  const { send } = file("pptx", parts);
  expect(await send()).toEqual({ kind: "unsupported" });
});

const strictSheet = "http://purl.oclc.org/ooxml/spreadsheetml/main";
const strictWord = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const strictSlides = "http://purl.oclc.org/ooxml/presentationml/main";

it.each([
  {
    feature: "a compensating Word paragraph",
    format: "docx",
    build: wordParts,
    part: "word/document.xml",
    replace: "<w:body>",
    xml:
      "<w:body>" +
      alternatives("<w:p><w:r><w:t>Draft</w:t></w:r></w:p>") +
      ('<s:p xmlns:s="' + strictWord + '"><s:r><s:t>Draft</s:t></s:r></s:p>').repeat(2) +
      "<w:p><w:r><w:t>Draft</w:t></w:r></w:p>".repeat(3),
  },
  {
    feature: "a second slide order",
    format: "pptx",
    build: presentationParts,
    part: "ppt/presentation.xml",
    replace: "<p:sldIdLst>",
    xml:
      '<s:sldIdLst xmlns:s="' +
      strictSlides +
      '"><s:sldId id="256" r:id="rId1"/></s:sldIdLst><p:sldIdLst>',
  },
  {
    feature: "a formula with a stale result",
    format: "xlsx",
    build: workbookParts,
    part: "xl/worksheets/totals.xml",
    replace: "<f>Sheet1!B1+23</f>",
    xml: '<s:f xmlns:s="' + strictSheet + '">Sheet1!B1+23</s:f>',
  },
  {
    feature: "a merged range",
    format: "xlsx",
    build: workbookParts,
    part: "xl/worksheets/sheet1.xml",
    replace: "</sheetData>",
    xml:
      '</sheetData><s:mergeCells xmlns:s="' +
      strictSheet +
      '"><s:mergeCell ref="A1:B1"/></s:mergeCells>',
  },
] as const)(
  "refuses a mixed Strict namespace hiding $feature",
  async ({ format, build, part, replace, xml }) => {
    const parts = build();
    substitute(parts, part, replace, xml);
    const { send, path, bytes } = file(format, parts);
    expect(await send()).toEqual({ kind: "unsupported" });
    expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  },
);

it("omits a synthetic title for a table-only slide but keeps a real Untitled title editable", async () => {
  const parts = presentationParts();
  const first = "ppt/slides/slide2.xml";
  substitute(parts, first, 'type="title"', 'type="pic"');
  substitute(parts, first, 'type="body"', 'type="pic"');
  substitute(parts, "ppt/slides/slide1.xml", ">Last<", ">Untitled<");
  const { open, send, path } = file("pptx", parts);
  const source = await open();
  expect(source.text).toBe("|1.1.1/257.6 Revenue\n---\n# Untitled\n- Fixed");
  const text = source.text.replace("Untitled", "Last heading");
  expect((await send({ revision: source.revision, text })).kind).toBe("saved");
  const saved = readFileSync(path);
  expect(Buffer.compare(readWorkZip(saved).get(first)!, parts.get(first)!)).toBe(0);
  expect(getWorkFormatAdapter("pptx")?.decode(saved)).toBe(
    "# Untitled\n---\n# Last heading\n- Fixed",
  );
  expect((await open()).text).toBe(text);
});

const notesPath = "ppt/notesSlides/notesSlide1.xml";
const notesLink = "ppt/slides/_rels/slide2.xml.rels";
const deckText =
  "# First\n- Revenue\n|1.1.1/257.6 Revenue\n> Discuss\n> Revenue\n---\n# Last\n- Fixed";

it("edits only the linked notes body in presentation order and reopens its exact reviewed text", async () => {
  const parts = speakerNotesParts();
  const { open, send, preview, path } = file("pptx", parts);
  const source = await open();
  expect(source.text).toBe(deckText);
  const before = await preview();
  expect(before.content[0]).toMatchObject({ speakerNotes: "Discuss\nRevenue" });
  const text = deckText.replace("Discuss", "R&D <test> 😃");
  const result = await send({ revision: source.revision, text });
  expect(result).toMatchObject({ kind: "saved", text });
  expect(result).toEqual({ ...(await open()), kind: "saved" });
  const bytes = readFileSync(path);
  expect(getWorkFormatAdapter("pptx")?.decode(bytes)).toBe(
    "# First\n- Revenue\n---\n# Last\n- Fixed",
  );
  substitute(parts, notesPath, "Discuss", "R&amp;D &lt;test&gt; 😃");
  const reopened = readWorkZip(bytes);
  expect([...reopened.keys()]).toEqual([...parts.keys()]);
  for (const [name, part] of parts) expect(Buffer.compare(reopened.get(name)!, part), name).toBe(0);
  expect((await preview()).content).toEqual([
    { ...before.content[0], speakerNotes: "R&D <test> 😃\nRevenue" },
    before.content[1],
  ]);
  expect(await send({ revision: source.revision, text: deckText })).toEqual({ kind: "conflict" });
  expect(readFileSync(path)).toEqual(bytes);
});

it("adds notes on the slide without a notes part, preserving the occupied name and the other slide", async () => {
  const parts = speakerNotesParts();
  const { open, send, path, preview } = file("pptx", parts);
  const source = await open();
  const text = deckText + "\n> ---\n> # Heading\n> - After & before";
  expect(await send({ revision: source.revision, text })).toMatchObject({ kind: "saved", text });
  expect((await open()).text).toBe(text);
  const reopened = readWorkZip(readFileSync(path));
  for (const [name, part] of parts)
    if (name !== "[Content_Types].xml")
      expect(Buffer.compare(reopened.get(name)!, part), name).toBe(0);
  expect((await preview()).content[1]).toMatchObject({
    speakerNotes: "---\n# Heading\n- After & before",
  });
  const next = await open();
  expect((await send({ revision: next.revision, text: deckText })).kind).toBe("saved");
  expect((await preview()).content[1]).not.toHaveProperty("speakerNotes");
  expect((await open()).text).toBe(deckText);
});

it("fills an empty notes body without replacing the paragraph's end formatting", async () => {
  const parts = speakerNotesParts();
  substitute(
    parts,
    notesPath,
    '<a:r><a:rPr b="1"/><a:t>Discuss</a:t></a:r></a:p><a:p><a:r><a:t>Revenue</a:t></a:r>',
    '<a:endParaRPr lang="nb-NO"/>',
  );
  const { open, send, path } = file("pptx", parts);
  const source = await open();
  expect((await send({ revision: source.revision, text: deckText })).kind).toBe("saved");
  expect((await open()).text).toBe(deckText);
  expect(new TextDecoder().decode(readWorkZip(readFileSync(path)).get(notesPath))).toContain(
    '<a:endParaRPr lang="nb-NO"/>',
  );
});

function notesMasterParts(link = "") {
  const parts = speakerNotesParts();
  substitute(parts, notesPath, 'type="body" idx="1"', 'type="body" idx="8"');
  const presentation = "http://schemas.openxmlformats.org/presentationml/2006/main";
  const drawing = "http://schemas.openxmlformats.org/drawingml/2006/main";
  const type = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const master = "ppt/notesMasters/custom.xml";
  const rels = "ppt/slides/_rels/slide1.xml.rels";
  const existing = `<Relationship Id="rId1" Type="${type}/slide" Target="slide2.xml"/>`;
  parts.set(
    rels,
    Buffer.from(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${existing}</Relationships>`,
    ),
  );
  parts.set(
    master,
    Buffer.from(
      `<p:notesMaster xmlns:p="${presentation}" xmlns:a="${drawing}"><p:cSld><p:spTree>` +
        '<p:sp><p:nvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr></p:sp>' +
        '<p:sp><p:nvSpPr><p:nvPr><p:ph type="body" idx="8"/></p:nvPr></p:nvSpPr></p:sp>' +
        '</p:spTree></p:cSld><p:notesStyle><a:lvl1pPr><a:defRPr i="1">' +
        link +
        "</a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>",
    ),
  );
  substitute(
    parts,
    "[Content_Types].xml",
    "</Types>",
    `<Override PartName="/${master}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/></Types>`,
  );
  substitute(
    parts,
    "ppt/presentation.xml",
    "<p:sldIdLst>",
    '<p:notesMasterIdLst><p:notesMasterId r:id="rId4"/></p:notesMasterIdLst><p:sldIdLst>',
  );
  substitute(
    parts,
    "ppt/_rels/presentation.xml.rels",
    "</Relationships>",
    `<Relationship Id="rId4" Type="${type}/notesMaster" Target="notesMasters/custom.xml"/></Relationships>`,
  );
  substitute(
    parts,
    "ppt/notesSlides/_rels/notesSlide1.xml.rels",
    "</Relationships>",
    `<Relationship Id="rId2" Type="${type}/notesMaster" Target="../notesMasters/custom.xml"/></Relationships>`,
  );
  return { parts, rels, existing, master };
}

it("reuses the notes master, keeps existing relationship IDs and matches its placeholder indexes", async () => {
  const { parts, rels, existing } = notesMasterParts();
  const { open, send, path } = file("pptx", parts);
  const { revision } = await open();
  expect((await send({ revision, text: deckText + "\n> Finish" })).kind).toBe("saved");
  const reopened = readWorkZip(readFileSync(path));
  const xml = (name: string) => new TextDecoder().decode(reopened.get(name));
  expect(xml(rels)).toContain(existing + '<Relationship Id="rId2"');
  expect(xml("ppt/notesSlides/notesSlide2.xml")).toContain('type="body" idx="8"');
  expect(xml("ppt/notesSlides/_rels/notesSlide2.xml.rels")).toContain(
    'Target="../notesMasters/custom.xml"',
  );
  for (const [name, part] of parts)
    if (name !== "[Content_Types].xml" && name !== rels)
      expect(Buffer.compare(reopened.get(name)!, part), name).toBe(0);
});

it.each(["hlinkClick", "hlinkMouseOver"])(
  "refuses to edit or add notes with a %s action inherited from the notes master",
  async (link) => {
    const { parts } = notesMasterParts(
      `<a:${link} action="ppaction://hlinkshowjump?jump=firstslide"/>`,
    );
    const { open, send, path, bytes } = file("pptx", parts);
    const { revision } = await open();
    for (const text of [deckText.replace("> Revenue", "> Forecast"), deckText + "\n> Finish"])
      expect(await send({ revision, text })).toEqual({ kind: "unsupported" });
    expect(readFileSync(path)).toEqual(Buffer.from(bytes));
    expect((await open()).revision).toBe(revision);
  },
);

it("edits notes with plain master defaults and preserves the master's exact bytes", async () => {
  const { parts, master } = notesMasterParts();
  const { open, send, path } = file("pptx", parts);
  const { revision } = await open();
  const text = deckText.replace("> Revenue", "> Forecast");
  expect((await send({ revision, text })).kind).toBe("saved");
  expect((await open()).text).toBe(text);
  expect(Buffer.compare(readWorkZip(readFileSync(path)).get(master)!, parts.get(master)!)).toBe(0);
});

it.each([
  [
    "a text lock",
    'name="body"/><p:cNvSpPr><a:spLocks noGrp="1"',
    'name="body"/><p:cNvSpPr><a:spLocks noTextEdit="1"',
  ],
  ["two bodies", 'type="ftr"', 'type="body"'],
  [
    "a field",
    '<a:r><a:rPr b="1"/><a:t>Discuss</a:t></a:r>',
    '<a:fld type="date"><a:t>Discuss</a:t></a:fld>',
  ],
  ["a change spanning styles", "Discuss</a:t>", "Dis</a:t></a:r><a:r><a:t>cuss</a:t>"],
  ["an inherited hyperlink", '<a:rPr b="1"/>', '<a:rPr b="1"><a:hlinkClick/></a:rPr>'],
])("leaves the package intact for %s in the notes body", async (_, before, after) => {
  const parts = speakerNotesParts();
  substitute(parts, notesPath, before, after);
  const { open, send, path, bytes } = file("pptx", parts);
  const source = await open();
  expect(
    await send({ revision: source.revision, text: source.text.replace("Discuss", "Explain") }),
  ).toEqual({ kind: "unsupported" });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
});

it.each(["shared", "backlink", "duplicate", "external", "dangling"])(
  "refuses a %s notes relationship",
  async (kind) => {
    const parts = speakerNotesParts();
    if (kind === "shared") parts.set("ppt/slides/_rels/slide1.xml.rels", parts.get(notesLink)!);
    if (kind === "backlink")
      substitute(parts, "ppt/notesSlides/_rels/notesSlide1.xml.rels", "slide2.xml", "slide1.xml");
    if (kind === "external")
      substitute(parts, notesLink, 'Id="rId1"', 'Id="rId1" TargetMode="External"');
    if (kind === "dangling") substitute(parts, notesLink, "notesSlide1.xml", "notesSlide42.xml");
    if (kind === "duplicate")
      substitute(
        parts,
        notesLink,
        "</Relationships>",
        '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>',
      );
    const { send, path, bytes } = file("pptx", parts);
    const source = await send();
    if (source.kind === "ready")
      expect(
        (await send({ revision: source.revision, text: deckText.replace("Discuss", "Explain") }))
          .kind,
      ).toBe("unsupported");
    else expect(source.kind).toBe("unsupported");
    expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  },
);

it("rejects an unreviewed slide edit alongside notes and checks Work authority before writing", async () => {
  const { open, send, path, bytes, authority, scope } = file("pptx", speakerNotesParts());
  const { revision } = await open();
  const text = deckText.replace("Discuss", "Explain");
  for (const mixed of [
    text + "\n> Other",
    text.replace("First", "Title"),
    text.replace("Explain", "\u0000"),
  ])
    expect((await send({ revision, text: mixed })).kind).toBe("unsupported");
  expect((await send({ revision, text }, { ...authority, posture: "plan" })).kind).toBe(
    "unauthorized",
  );
  scope.mockReturnValue(undefined);
  expect((await send({ revision, text })).kind).toBe("unauthorized");
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
});

it.each(["slide", "deck"])(
  "counts UTF-8 text and notes for the whole %s before replacing the original",
  async (limit) => {
    const parts = speakerNotesParts();
    const slideBytes = Buffer.byteLength("First\nRevenue\nRevenue\nRevenue");
    const other = Buffer.byteLength("Last\nFixed");
    const cap = limit === "slide" ? 256 * 1024 : 100;
    const { open, send, path, preview } = file("pptx", parts, limit === "slide" ? 4_194_304 : cap);
    const source = await open();
    const note = "x".repeat(cap - slideBytes - (limit === "slide" ? 0 : other) - 4) + "😃";
    const text = source.text.replace("Discuss\n> Revenue", note);
    expect((await send({ revision: source.revision, text })).kind).toBe("saved");
    const saved = readFileSync(path);
    const current = await open();
    expect(current.text).toBe(text.replace("\n|1.1.1/257.6 Revenue", ""));
    expect((await preview()).content[0]).toMatchObject({ speakerNotes: note });
    expect(
      (await send({ revision: current.revision, text: current.text.replace("😃", "😃x") })).kind,
    ).toBe("unsupported");
    expect(readFileSync(path)).toEqual(saved);
    expect((await open()).revision).toBe(current.revision);
  },
);

it("keeps unchanged formatted notes paragraphs intact when inserting a first line", async () => {
  const parts = speakerNotesParts();
  const { open, send, path } = file("pptx", parts);
  const { revision } = await open();
  const text = deckText.replace("> Discuss", "> First cue\n> Discuss");
  expect((await send({ revision, text })).kind).toBe("saved");
  substitute(
    parts,
    notesPath,
    '<a:p><a:r><a:rPr b="1"/>',
    '<a:p><a:r><a:t>First cue</a:t></a:r></a:p><a:p><a:r><a:rPr b="1"/>',
  );
  expect(
    Buffer.compare(readWorkZip(readFileSync(path)).get(notesPath)!, parts.get(notesPath)!),
  ).toBe(0);
});

it("fills a linked placeholder that has no text body without creating a second notes page", async () => {
  const parts = speakerNotesParts();
  substitute(
    parts,
    notesPath,
    '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr b="1"/><a:t>Discuss</a:t></a:r></a:p><a:p><a:r><a:t>Revenue</a:t></a:r></a:p></p:txBody>',
    "",
  );
  const { open, send, path, preview } = file("pptx", parts);
  const { revision } = await open();
  expect((await send({ revision, text: deckText })).kind).toBe("saved");
  expect((await preview()).content[0]).toMatchObject({ speakerNotes: "Discuss\nRevenue" });
  expect([...readWorkZip(readFileSync(path)).keys()]).toEqual([...parts.keys()]);
});

it("refuses clipped original notes even when the visible prefix looks editable", async () => {
  const { send, bytes, path } = file("pptx", speakerNotesParts(), 30);
  expect((await send()).kind).toBe("unsupported");
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
});

it("does not attach a second notes page when an orphan still links back to the slide", async () => {
  const parts = speakerNotesParts();
  parts.delete(notesLink);
  const { send, open, bytes, path } = file("pptx", parts);
  const { revision } = await open();
  expect((await send({ revision, text: deckText })).kind).toBe("unsupported");
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
});

it("keeps the bold interior paragraph when inserting a cue and revising the last line", async () => {
  const parts = speakerNotesParts();
  const { open, send, path } = file("pptx", parts);
  const { revision } = await open();
  const text = deckText.replace("> Discuss\n> Revenue", "> Start\n> Discuss\n> Revenue!");
  expect((await send({ revision, text })).kind).toBe("saved");
  substitute(
    parts,
    notesPath,
    '<a:p><a:r><a:rPr b="1"/>',
    '<a:p><a:r><a:t>Start</a:t></a:r></a:p><a:p><a:r><a:rPr b="1"/>',
  );
  substitute(parts, notesPath, ">Revenue<", ">Revenue!<");
  expect(
    Buffer.compare(readWorkZip(readFileSync(path)).get(notesPath)!, parts.get(notesPath)!),
  ).toBe(0);
});

it("refuses to move notes text across styles when the unchanged paragraphs reverse order", async () => {
  const { open, send, path, bytes } = file("pptx", speakerNotesParts());
  const { revision } = await open();
  const text = deckText.replace("> Discuss\n> Revenue", "> Revenue\n> Discuss");
  expect((await send({ revision, text })).kind).toBe("unsupported");
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
});

it("reuses every formatted paragraph when clearing and restoring notes repeatedly", async () => {
  const parts = speakerNotesParts();
  substitute(parts, notesPath, "<a:r><a:t>Revenue", '<a:r><a:rPr i="1"/><a:t>Revenue');
  substitute(parts, notesPath, '<a:p><a:r><a:rPr b="1"/>', '<a:p/><a:p><a:r><a:rPr b="1"/>');
  const { open, send, path } = file("pptx", parts);
  for (let i = 0; i < 3; i++) {
    const before = await open();
    const text = deckText.replace("\n> Discuss\n> Revenue", "");
    expect((await send({ revision: before.revision, text })).kind).toBe("saved");
    const cleared = await open();
    expect(cleared.text).toBe(text);
    expect((await send({ revision: cleared.revision, text: deckText })).kind).toBe("saved");
    expect(
      Buffer.compare(readWorkZip(readFileSync(path)).get(notesPath)!, parts.get(notesPath)!),
    ).toBe(0);
  }
});

it.each(["hlinkClick", "hlinkHover", "hlinkMouseOver"])(
  "refuses a notes shape with an internal %s link",
  async (link) => {
    const parts = speakerNotesParts();
    substitute(
      parts,
      notesPath,
      'name="body"/>',
      `name="body"><a:${link} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/></p:cNvPr>`,
    );
    const { open, send, path, bytes } = file("pptx", parts);
    const { revision } = await open();
    expect((await send({ revision, text: deckText.replace("Discuss", "Introduce") })).kind).toBe(
      "unsupported",
    );
    expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  },
);

it.each([true, false])(
  "fills a styled self-closing run in place with another paragraph present = %s",
  async (other) => {
    const parts = speakerNotesParts();
    if (!other) substitute(parts, notesPath, "<a:p><a:r><a:t>Revenue</a:t></a:r></a:p>", "");
    substitute(parts, notesPath, "<a:t>Discuss</a:t>", "<a:t/>");
    const { open, send, path } = file("pptx", parts);
    const { revision } = await open();
    const text = (other ? deckText : deckText.replace("\n> Revenue", "")).replace(
      "Discuss",
      "A & B",
    );
    expect((await send({ revision, text })).kind).toBe("saved");
    substitute(parts, notesPath, "<a:t/>", "<a:t>A &amp; B</a:t>");
    expect(
      Buffer.compare(readWorkZip(readFileSync(path)).get(notesPath)!, parts.get(notesPath)!),
    ).toBe(0);
  },
);

it("retains repeated cues in order and refuses an ambiguous deletion", async () => {
  const parts = speakerNotesParts();
  substitute(parts, notesPath, ">Revenue<", ">Discuss<");
  const { open, send, path, bytes } = file("pptx", parts);
  const { revision, text } = await open();
  expect((await send({ revision, text: text.replace("\n> Discuss", "") })).kind).toBe(
    "unsupported",
  );
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  const next = text.replace("\n> Discuss", "\n> Discuss\n> New cue");
  expect((await send({ revision, text: next })).kind).toBe("saved");
  substitute(
    parts,
    notesPath,
    "<a:p><a:r><a:t>Discuss",
    "<a:p><a:r><a:t>New cue</a:t></a:r></a:p><a:p><a:r><a:t>Discuss",
  );
  expect(
    Buffer.compare(readWorkZip(readFileSync(path)).get(notesPath)!, parts.get(notesPath)!),
  ).toBe(0);
});

it("refuses to guess between differently styled paragraphs after deleting and clearing cues", async () => {
  const { open, send, path } = file("pptx", speakerNotesParts());
  const revenue = deckText.replace("\n> Discuss", "");
  for (const text of [revenue, revenue.replace("\n> Revenue", "")]) {
    const { revision } = await open();
    expect((await send({ revision, text })).kind).toBe("saved");
  }
  const cleared = await open();
  const bytes = readFileSync(path);
  expect((await send({ revision: cleared.revision, text: revenue })).kind).toBe("unsupported");
  expect(readFileSync(path)).toEqual(bytes);
  expect((await open()).revision).toBe(cleared.revision);
  expect((await send({ revision: cleared.revision, text: deckText })).kind).toBe("saved");
});

it("refuses a partial refill across a revised intervening cue even if both empty cues match", async () => {
  const parts = speakerNotesParts();
  const middle = "<a:p><a:r><a:t>Revenue</a:t></a:r></a:p>";
  substitute(
    parts,
    notesPath,
    middle,
    middle + '<a:p><a:r><a:rPr b="1"/><a:t>Closing</a:t></a:r></a:p>',
  );
  const { open, send, path } = file("pptx", parts);
  const revenue = deckText.replace("\n> Discuss", "");
  expect((await send({ revision: (await open()).revision, text: revenue })).kind).toBe("saved");
  const { revision } = await open();
  const bytes = readFileSync(path);
  const revised = revenue.replace("> Revenue", "> Revenue!\n> Closing");
  expect((await send({ revision, text: revised })).kind).toBe("unsupported");
  expect(readFileSync(path)).toEqual(bytes);
  const anchored = revenue.replace("> Revenue", "> Revenue\n> Closing");
  expect((await send({ revision, text: anchored })).kind).toBe("saved");
  substitute(parts, notesPath, ">Discuss<", "><");
  expect(
    Buffer.compare(readWorkZip(readFileSync(path)).get(notesPath)!, parts.get(notesPath)!),
  ).toBe(0);
});

it("accepts a partial refill when the cleared paragraphs have the same style", async () => {
  const parts = speakerNotesParts();
  substitute(parts, notesPath, '<a:rPr b="1"/>', "");
  const { open, send, path } = file("pptx", parts);
  const { revision } = await open();
  const text = deckText.replace("\n> Discuss\n> Revenue", "");
  expect((await send({ revision, text })).kind).toBe("saved");
  const restored = deckText.replace("\n> Discuss", "");
  expect((await send({ revision: (await open()).revision, text: restored })).kind).toBe("saved");
  substitute(parts, notesPath, ">Revenue<", "><");
  substitute(parts, notesPath, ">Discuss<", ">Revenue<");
  expect(
    Buffer.compare(readWorkZip(readFileSync(path)).get(notesPath)!, parts.get(notesPath)!),
  ).toBe(0);
});

it.each([
  [
    "different paragraph defaults",
    '<a:p><a:pPr lvl="1"/><a:r><a:t/></a:r></a:p><a:p><a:r><a:t/></a:r></a:p>',
  ],
  ["different empty placeholders", '<a:p/><a:p><a:endParaRPr b="1"/></a:p>'],
  ["different runs", '<a:p><a:r><a:rPr b="1"/><a:t/></a:r><a:r><a:rPr i="1"/><a:t/></a:r></a:p>'],
])("refuses to choose between %s when filling a single notes line", async (_, body) => {
  const parts = speakerNotesParts();
  substitute(
    parts,
    notesPath,
    '<a:p><a:r><a:rPr b="1"/><a:t>Discuss</a:t></a:r></a:p><a:p><a:r><a:t>Revenue</a:t></a:r></a:p>',
    body,
  );
  const { open, send, path, bytes } = file("pptx", parts);
  const { revision } = await open();
  expect((await send({ revision, text: deckText.replace("\n> Discuss", "") })).kind).toBe(
    "unsupported",
  );
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
});

it("fills adjacent identically styled self-closing note runs without collapsing either run", async () => {
  const parts = speakerNotesParts();
  const empty = '<a:r><a:rPr b="1"/><a:t/></a:r>';
  substitute(parts, notesPath, '<a:r><a:rPr b="1"/><a:t>Discuss</a:t></a:r>', empty.repeat(2));
  const { open, send, path } = file("pptx", parts);
  const { revision } = await open();
  const text = deckText.replace("Discuss", "Q&A <now>");
  expect((await send({ revision, text })).kind).toBe("saved");
  expect((await open()).text).toBe(text);
  substitute(parts, notesPath, "<a:t/>", "<a:t>Q&amp;A &lt;now&gt;</a:t>");
  expect(
    Buffer.compare(readWorkZip(readFileSync(path)).get(notesPath)!, parts.get(notesPath)!),
  ).toBe(0);
});

const boxSlide = "ppt/slides/slide2.xml";
const lastBox = "@2.3/257.7 Revenue";
const boxText =
  "# First\n@1.1/257.9 Revenue\n- Revenue\n|1.1.1/257.6 Revenue\n@2.1/257.7 Revenue\n" +
  lastBox +
  "\n> Discuss\n> Revenue\n---\n# Last\n- Fixed";

it("keeps box fields local to the reviewed slide, with the same Work authority and file binding", async () => {
  const { open, send, preview, bytes, path, authority, scope } = file("pptx", textBoxParts());
  const { revision, text } = await open();
  expect(text).toBe(boxText);
  const change = { revision, text: text.replace(lastBox, "@2.3/257.7 Goal") };
  for (const proposed of [
    change.text.replace("# Last", "# New"),
    change.text.replace("- Revenue", "- New"),
    change.text.replace("> Discuss", "> Secret"),
    change.text.replace("@2.3/257.7", "@2.3/257.9"),
    change.text.replace("@2.3/257.7", "@2.1/257.7"),
    change.text.replace("@2.3/257.7", "-"),
    change.text.replace("Goal", "Goal\n@3.1/257.5 Hidden"),
    change.text.replace("Goal", ""),
  ])
    expect(await send({ revision, text: proposed })).toEqual({ kind: "unsupported" });
  expect(await send(change, { ...authority, posture: "plan" })).toEqual({ kind: "unauthorized" });
  scope.mockReturnValueOnce(undefined);
  expect(await send(change)).toEqual({ kind: "unauthorized" });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  expect((await send(change)).kind).toBe("saved");
  expect((await preview()).content[0]).toMatchObject({
    slideText: "First\nRevenue\nRevenue\nRevenue\nRevenue\nRevenue\nGoal",
    speakerNotes: "Discuss\nRevenue",
  });
  expect(getWorkFormatAdapter("pptx")?.decode(readFileSync(path))).toBe(
    "# First\n- Revenue\n---\n# Last\n- Fixed",
  );
  expect(await send(change)).toEqual({ kind: "conflict" });
});

it.each([
  ["an ordinary shape", 'txBox="true"', 'txBox="0"'],
  ["a hidden box", 'id="7"', 'id="7" hidden="1"'],
  [
    "a text lock",
    '<p:cNvSpPr txBox="true"/>',
    '<p:cNvSpPr txBox="true"><a:spLocks noTextEdit="1"/></p:cNvSpPr>',
  ],
  [
    "a selection lock",
    '<p:cNvSpPr txBox="true"/>',
    '<p:cNvSpPr txBox="true"><a:spLocks noSelect="true"/></p:cNvSpPr>',
  ],
  [
    "a link",
    '<a:latin typeface="Georgia"/>',
    '<a:hlinkClick action="ppaction://hlinkshowjump?jump=nextslide"/>',
  ],
  ["a field", "<a:t>Reve</a:t>", "<a:fld><a:t>Reve</a:t></a:fld>"],
  ["a line break", '<a:pPr algn="ctr"/>', "<a:br/>"],
  ["an encoded break", ">Reve<", ">Rev&#10;e<"],
  ["WordArt", "<a:spAutoFit/>", '<a:prstTxWarp prst="textArchUp"><a:avLst/></a:prstTxWarp>'],
  ["imported WordArt", 'wrap="none"', 'wrap="none" fromWordArt="1"'],
  ["flat 3D text", "<a:spAutoFit/>", '<a:flatTx z="0"/>'],
  ["an extension", '<a:latin typeface="Georgia"/>', "<a:extLst/>"],
  [
    "an animation range",
    "</p:sld>",
    '<p:timing><p:spTgt spid="7"><p:txEl><p:charRg st="1" end="3"/></p:txEl></p:spTgt></p:timing></p:sld>',
  ],
  [
    "a footer",
    '<p:cNvSpPr txBox="true"/><p:nvPr/>',
    '<p:cNvSpPr txBox="true"/><p:nvPr><p:ph type="ftr"/></p:nvPr>',
  ],
  [
    "an unspecified placeholder",
    '<p:cNvSpPr txBox="true"/><p:nvPr/>',
    '<p:cNvSpPr txBox="true"/><p:nvPr><p:ph/></p:nvPr>',
  ],
])("keeps %s and grouped text read-only beside a supported text box", async (_kind, from, to) => {
  const parts = textBoxParts();
  substitute(parts, boxSlide, from, to);
  substitute(parts, boxSlide, 'name="Logo"/><p:cNvSpPr/>', 'name="Logo"/><p:cNvSpPr txBox="1"/>');
  const { open, send, bytes, path } = file("pptx", parts);
  const { revision, text } = await open();
  expect(text).toBe(deckText.replace("- Revenue", "@1.1/257.9 Revenue\n- Revenue"));
  expect(await send({ revision, text: boxText.replace(lastBox, "@2.3/257.7 New") })).toEqual({
    kind: "unsupported",
  });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  expect(
    (await send({ revision, text: text.replace("@1.1/257.9 Revenue", "@1.1/257.9 Sales") })).kind,
  ).toBe("saved");
  substitute(parts, boxSlide, "<a:t>Revenue</a:t>", "<a:t>Sales</a:t>");
  expect(readWorkZip(readFileSync(path))).toEqual(readWorkZip(packageBytes(parts)));
});

it.each([
  [boxSlide, 'id="7"', 'id="0x7"'],
  [boxSlide, 'id="7"', 'id="7e0"'],
  ["ppt/presentation.xml", 'id="257"', 'id="257.0"'],
  [
    boxSlide,
    "</p:sld>",
    '<p:timing><p:spTgt spid="7e0"><p:txEl><p:charRg st="1" end="3"/></p:txEl></p:spTgt></p:timing></p:sld>',
  ],
])("refuses ambiguous PowerPoint IDs in %s (%s to %s)", async (part, from, to) => {
  const parts = textBoxParts();
  substitute(parts, part, from, to);
  const { send, bytes, path } = file("pptx", parts);
  expect(await send()).toEqual({ kind: "unsupported" });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
});

it("keeps text box edits within a single unambiguous run style", async () => {
  const parts = textBoxParts();
  substitute(parts, boxSlide, 'typeface="Georgia"', 'typeface="Arial"');
  const { open, send, bytes, path } = file("pptx", parts);
  const { revision, text } = await open();
  expect(text).toBe(boxText);
  expect(await send({ revision, text: text.replace(lastBox, "@2.3/257.7 Sales") })).toEqual({
    kind: "unsupported",
  });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  expect((await send({ revision, text: text.replace(lastBox, "@2.3/257.7 Revenues") })).kind).toBe(
    "saved",
  );
});

it("refuses a box field omitted by the review limit while still allowing notes", async () => {
  const parts = textBoxParts();
  substitute(
    parts,
    boxSlide,
    '<a:pPr algn="ctr"/>',
    "<a:r><a:t>More</a:t></a:r></a:p><a:p>".repeat(124),
  );
  const long = file("pptx", parts);
  const current = await long.open();
  expect(
    await long.send({
      revision: current.revision,
      text: current.text.replace("@1.1/257.9 Revenue", "@1.1/257.9 Sales"),
    }),
  ).toEqual({ kind: "unsupported" });
  expect(readFileSync(long.path)).toEqual(Buffer.from(long.bytes));
  expect(
    (
      await long.send({
        revision: current.revision,
        text: current.text.replace("> Discuss", "> Plan"),
      })
    ).kind,
  ).toBe("saved");
});

it("keeps the second box in place when the first is locked and there are no placeholders", async () => {
  const parts = textBoxParts();
  substitute(parts, boxSlide, 'type="title"', 'type="pic"');
  substitute(parts, boxSlide, 'type="body"', 'type="pic"');
  substitute(
    parts,
    boxSlide,
    '<p:cNvSpPr txBox="1"/>',
    '<p:cNvSpPr txBox="1"><a:spLocks noTextEdit="true"/></p:cNvSpPr>',
  );
  substitute(
    parts,
    boxSlide,
    '<p:cNvSpPr txBox="true"/>',
    '<p:cNvSpPr txBox="true"><a:spLocks noTextEdit="false"/></p:cNvSpPr>',
  );
  const { open, send } = file("pptx", parts);
  const source = await open();
  expect(source.text).toBe(
    "|1.1.1/257.6 Revenue\n@2.1/257.7 Revenue\n@2.3/257.7 Revenue\n> Discuss\n> Revenue\n---\n# Last\n- Fixed",
  );
  const text = source.text.replace(lastBox, "@2.3/257.7 Approved");
  expect(await send({ revision: source.revision, text })).toMatchObject({ kind: "saved", text });
  expect((await open()).text).toBe(text);
});

it("refuses duplicate text box IDs even when their text matches", async () => {
  const parts = textBoxParts();
  substitute(parts, boxSlide, 'id="7"', 'id="9"');
  const { send, path, bytes } = file("pptx", parts);
  expect(await send()).toEqual({ kind: "unsupported" });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
});

const lastCell = "|2.2.2/257.7 Revenue";

it("binds a split PowerPoint cell to its slide, frame and coordinates in Work", async () => {
  const { open, send, preview, path, bytes, authority, scope } = file(
    "pptx",
    splitSlideTableParts(),
  );
  const { revision, text } = await open();
  expect(text).toContain(lastCell);
  expect(text).not.toContain("|2.1.2/");
  const change = { revision, text: text.replace(lastCell, "|2.2.2/257.7 Actual") };
  for (const proposed of [
    change.text.replace("|2.2.2/257.7", "|2.2.2/256.7"),
    change.text.replace("|2.2.2/257.7", "|2.2.2/257.6"),
    change.text.replace("|2.2.2/257.7", "|1.2.2/257.7"),
    change.text.replace("|2.2.2/257.7", "|2.1.2/257.7"),
    change.text.replace("|2.2.2/257.7", "|2.2.1/257.7"),
    change.text.replace("|2.1.1/257.7 Revenue", "|2.1.1/257.7 Sales"),
    change.text.replace("- Revenue", "- Sales"),
    change.text.replace("> Discuss", "> Explain"),
    change.text.replace("# Last", "# Another"),
    ...["", "  ", "A\nB", "A\rB", "A\u2028B", "A\u2029B", "A\u0000B"].map((value) =>
      change.text.replace("Actual", value),
    ),
  ]) {
    expect(await send({ revision, text: proposed }, { ...authority, posture: "full" })).toEqual({
      kind: "unsupported",
    });
  }
  expect(await send(change, { ...authority, posture: "plan" })).toEqual({ kind: "unauthorized" });
  scope.mockReturnValueOnce(undefined);
  expect(await send(change)).toEqual({ kind: "unauthorized" });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  expect(await send(change)).toEqual({ ...(await open()), kind: "saved" });
  const refreshed = await preview();
  const slide = refreshed.content[0];
  if (slide?.kind !== "slides") throw new Error("Expected a slide");
  expect(
    slide.tables?.[1]?.rows.map((row) =>
      row.map(({ startOffset, endOffset }) => slide.slideText.slice(startOffset, endOffset)),
    ),
  ).toEqual([
    ["Revenue", ""],
    ["Revenue", "Actual"],
  ]);
  expect(slide.speakerNotes).toBe("Discuss\nRevenue");
  expect(getWorkFormatAdapter("pptx")?.decode(readFileSync(path))).toBe(
    "# First\n- Revenue\n---\n# Last\n- Fixed",
  );
  expect(await send(change)).toEqual({ kind: "conflict" });
});

it.each([
  ["a grouped table", "<p:graphicFrame>", "<p:grpSp><p:graphicFrame>", 2],
  [
    "a locked frame",
    "<p:cNvGraphicFramePr/>",
    '<p:cNvGraphicFramePr><a:graphicFrameLocks noSelect="1"/></p:cNvGraphicFramePr>',
    2,
  ],
  ["a hidden frame", 'id="6"', 'id="6" hidden="true"', 2],
  ["a frame action", 'name="Table"/>', 'name="Table"><a:hlinkClick action="next"/></p:cNvPr>', 2],
  ["an unrelated graphic", "2006/table", "2006/chart", 2],
  ["a merged row", "<a:tc>", '<a:tc rowSpan="2">', 1],
  ["a merged column", "<a:tc>", '<a:tc gridSpan="2">', 1],
  ["a continuation cell", "<a:tc>", '<a:tc hMerge="true">', 1],
  ["an irregular grid", "<a:tblGrid>", '<a:tblGrid><a:gridCol w="1"/>', 1],
  ["a missing grid", '<a:tblGrid><a:gridCol w="800000"/></a:tblGrid>', "", 2],
  ["a nested table", "<a:tc>", "<a:tc><a:tbl><a:tr><a:tc/></a:tr></a:tbl>", 1],
  ["two tables in a frame", "</a:tbl>", "</a:tbl><a:tbl/>", 2],
  [
    "an animated frame",
    "</p:sld>",
    '<p:timing><p:spTgt spid="6"><p:txEl><p:charRg st="0" end="3"/></p:txEl></p:spTgt></p:timing></p:sld>',
    2,
  ],
] as const)(
  "skips %s without retargeting an identical value in a later grid",
  async (_kind, from, to, number) => {
    const parts = slideTableParts();
    substitute(parts, boxSlide, from, to);
    if (to.includes("<p:grpSp>"))
      substitute(parts, boxSlide, "</p:graphicFrame>", "</p:graphicFrame></p:grpSp>");
    const { open, send, path, bytes } = file("pptx", parts);
    const { text, revision } = await open();
    expect(text).not.toContain("/257.6 ");
    const label = `|${number}.2.2/257.7 `;
    expect(text).toContain(label + "Revenue");
    const forged = text.replace(label + "Revenue", "|1.1.1/257.6 Sales");
    expect(await send({ revision, text: forged })).toEqual({ kind: "unsupported" });
    expect(readFileSync(path)).toEqual(Buffer.from(bytes));
    const next = text.replace(label + "Revenue", label + "Sales");
    expect((await send({ revision, text: next })).kind).toBe("saved");
    substitute(parts, boxSlide, "<a:t>Reve&#110;ue</a:t>", "<a:t>Sales</a:t>");
    const installed = readWorkZip(readFileSync(path));
    for (const [part, bytes] of parts)
      expect(installed.get(part), part).toEqual(Buffer.from(bytes));
  },
);

it.each([
  ["blank", "<a:t> </a:t>"],
  ["multiline", "<a:t>Revenue&#10;Growth</a:t>"],
  ["broken", "<a:t>Rev</a:t></a:r><a:br/><a:r><a:t>enue</a:t>"],
  ["multiple paragraphs", "<a:t>Rev</a:t></a:r></a:p><a:p><a:r><a:t>enue</a:t>"],
  ["mixed styles", '<a:t>Rev</a:t></a:r><a:r><a:rPr b="1"/><a:t>enue</a:t>'],
  ["missing run properties", "<a:t>Rev</a:t></a:r><a:r><a:t>enue</a:t>"],
  [
    "reordered style attributes",
    '<a:t>Rev</a:t></a:r><a:r><a:rPr sz="1700" lang="en-US"><a:latin typeface="Georgia"/></a:rPr><a:t>enue</a:t>',
  ],
  ["field", '</a:r><a:fld type="datetime"><a:t>Revenue</a:t></a:fld><a:r>'],
  ["link", '<a:hlinkClick action="next"/>', '<a:latin typeface="Georgia"/>'],
  [
    "default link",
    '<a:pPr><a:defRPr><a:hlinkMouseOver action="next"/></a:defRPr></a:pPr>',
    '<a:pPr algn="r"/>',
  ],
  ["extension", "<a:extLst/>", '<a:latin typeface="Georgia"/>'],
  ["unknown formatting", "<a:unrecognized/>", '<a:latin typeface="Georgia"/>'],
] as const)(
  "keeps a cell with %s content read-only beside a plain neighbour",
  async (_kind, xml, from?: string) => {
    const parts = slideTableParts();
    substitute(parts, boxSlide, from ?? "<a:t>Reve&#110;ue</a:t>", xml);
    const { open, send, path, bytes } = file("pptx", parts);
    const { text, revision } = await open();
    expect(text).not.toContain("|2.2.2/");
    expect(
      await send({ revision, text: text.replace("|2.2.1/257.7 Revenue", "|2.2.2/257.7 Sales") }),
    ).toEqual({ kind: "unsupported" });
    expect(readFileSync(path)).toEqual(Buffer.from(bytes));
    const next = text.replace("|2.2.1/257.7 Revenue", "|2.2.1/257.7 Sales");
    expect((await send({ revision, text: next })).kind).toBe("saved");
  },
);

it.each([
  ["a locked frame", 'noSelect="0"', 'noSelect="1"'],
  ["a line separator", "<a:t>ve</a:t>", "<a:t>v&#x2028;e</a:t>"],
  ["two text nodes in one run", "<a:t>ve</a:t>", "<a:t>v</a:t><a:t>e</a:t>"],
  ["a text attribute", "<a:t>ve</a:t>", '<a:t xml:space="preserve">ve</a:t>'],
  [
    "a link in the last run",
    "</a:rPr><a:t>&#110;ue",
    '<a:hlinkClick action="next"/></a:rPr><a:t>&#110;ue',
  ],
])("omits a split cell with %s and refuses a forged edit", async (_kind, from, to) => {
  const parts = splitSlideTableParts();
  substitute(parts, boxSlide, from, to);
  const { open, send, path, bytes } = file("pptx", parts);
  const { text, revision } = await open();
  expect(text).not.toContain("|2.2.2/");
  const forged = text.replace("\n> Discuss", "\n|2.2.2/257.7 Avenue\n> Discuss");
  expect(await send({ revision, text: forged })).toEqual({ kind: "unsupported" });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
});

it("refuses a stale cell save even when only the identity of the frame changed", async () => {
  const parts = splitSlideTableParts();
  const { open, send, path } = file("pptx", parts);
  const { text, revision } = await open();
  substitute(parts, boxSlide, 'id="7"', 'id="10"');
  const changed = packageBytes(parts);
  writeFileSync(path, changed);
  expect(await send({ revision, text: text.replace(lastCell, "|2.2.2/257.7 Sales") })).toEqual({
    kind: "conflict",
  });
  expect(readFileSync(path)).toEqual(Buffer.from(changed));
  expect((await open()).text).toContain("|2.2.2/257.10 Revenue");
});

it("rejects duplicate frame identities even when every value matches", async () => {
  const parts = slideTableParts();
  substitute(parts, boxSlide, 'id="7"', 'id="06"');
  const { send, path, bytes } = file("pptx", parts);
  expect(await send()).toEqual({ kind: "unsupported" });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
});

it("does not save a cell if its range would no longer fit in the preview", async () => {
  const { open, send, bytes, path } = file("pptx", splitSlideTableParts(), 512);
  const { text, revision } = await open();
  expect(text).toContain(lastCell);
  expect(
    await send({ revision, text: text.replace(lastCell, "|2.2.2/257.7 " + "A".repeat(350)) }),
  ).toEqual({ kind: "unsupported" });
  expect(readFileSync(path)).toEqual(Buffer.from(bytes));
});

it("keeps every cell read-only if a neighbouring cell is merged or the grid is omitted", async () => {
  for (const merged of [true, false]) {
    const parts = splitSlideTableParts();
    if (merged)
      substitute(
        parts,
        boxSlide,
        "<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>",
        '<a:tc rowSpan="2"><a:txBody><a:bodyPr/><a:lstStyle/>',
      );
    const { open, send, path, bytes } = file("pptx", parts, merged ? 4096 : 110);
    const { text, revision } = await open();
    expect(text).not.toContain("/257.7 ");
    const forged = text.replace("\n> Discuss", "\n|2.2.2/257.7 Sales\n> Discuss");
    expect(await send({ revision, text: forged })).toEqual({ kind: "unsupported" });
    expect(readFileSync(path)).toEqual(Buffer.from(bytes));
  }
});
