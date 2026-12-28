import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodePreviewTarget, type PreviewTextRequest } from "@octant/contracts/previews";
import { expect, it, onTestFinished } from "vitest";
import {
  nestedWordParts,
  packageBytes,
  sharedWorkbookParts,
  slideTableParts,
  splitSlideTableParts,
  speakerNotesParts,
  textBoxParts,
  substitute,
  type OfficeFormat,
} from "../folder/workOfficeRevisionFixtures";
import { readWorkZip } from "../folder/workZipPort";
import { editPreviewOffice } from "./previewOfficeEditor";

// The tests update the expected parts in memory. The editor always reads from disk.
function createOfficeFile(format: OfficeFormat, parts: Map<string, Uint8Array>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "office-preservation-")));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const relativePath = "Report." + format;
  const path = join(root, relativePath);
  writeFileSync(path, packageBytes(parts));
  const target = decodePreviewTarget({
    kind: "file",
    targetId: randomUUID(),
    projectId: randomUUID(),
    hostId: randomUUID(),
    opaqueRef: randomUUID(),
    displayName: relativePath,
  });
  const send = (change?: PreviewTextRequest["change"]) =>
    editPreviewOffice({
      format,
      root,
      relativePath,
      path,
      request: { target, ...(change && { change }) },
      maxRenderBytes: 4_194_304,
      scope: () => "local",
      current: async () => true,
    });
  return async (before: string, proposed: string, expected = proposed) => {
    const source = await send();
    if (source.kind !== "ready") throw new Error(source.kind);
    expect(source.text).toBe(before);
    const change = { revision: source.revision, text: proposed };
    const result = await send(change);
    expect(result.kind).toBe("saved");
    const reopened = await send();
    expect(reopened).toMatchObject({ kind: "ready", text: expected });
    expect(result).toEqual({ ...reopened, kind: "saved" });
    const installed = readFileSync(path);
    const saved = readWorkZip(installed);
    expect([...saved.keys()]).toEqual([...parts.keys()]);
    for (const [name, bytes] of parts) expect(saved.get(name), name).toEqual(Buffer.from(bytes));
    expect(await send(change)).toEqual({ kind: "conflict" });
    expect(readFileSync(path)).toEqual(installed);
    expect(await send()).toEqual(reopened);
  };
}

it("preserves matching Word text in tracked changes and headers across nested cell and heading edits", async () => {
  const parts = nestedWordParts();
  const body = "word/document.xml";
  substitute(parts, body, "<w:t>Review</w:t>", "<w:t>Dr&#97;ft</w:t>");
  const save = createOfficeFile("docx", parts);
  const before = "Annual Draft\nDraft\nDraft\n\nDraft\n\nDraft";
  const revised = "Annual Draft\nDraft\nDraft\n\n R&D <plan> \n\nDraft";
  substitute(
    parts,
    body,
    "<w:t>Dr</w:t>",
    '<w:t xml:space="preserve"> R&amp;D &lt;plan&gt; </w:t>',
  );
  substitute(parts, body, "<w:t>aft</w:t>", "<w:t></w:t>");
  await save(before, revised);
  substitute(parts, body, "<w:t>Draft</w:t>", "<w:t>Final</w:t>");
  await save(revised, revised.replace("Annual Draft", "Annual Final"));
});

it("splits a shared Excel label and clears a cached error beside an identical literal error", async () => {
  const parts = sharedWorkbookParts();
  const first = "xl/worksheets/sheet1.xml";
  const totals = "xl/worksheets/totals.xml";
  const strings = "xl/sharedStrings.xml";
  const error = '<c r="A1" t="e"><f>1/Sheet1!F1</f><v>#VALUE!</v></c>';
  substitute(
    parts,
    totals,
    '<c r="A1"><f>LEN(Sheet1!A1)</f><v>5</v></c>',
    error + '<c r="B1" t="e"><v>#VALUE!</v></c>',
  );
  const save = createOfficeFile("xlsx", parts);
  substitute(parts, first, '<c r="F1" t="s"><v>1</v>', '<c r="F1" t="s"><v>2</v>');
  substitute(parts, first, "<v>38</v>", "");
  substitute(parts, totals, error, '<c r="A1"><f>1/Sheet1!F1</f></c>');
  substitute(parts, "xl/workbook.xml", 'fullCalcOnLoad="0"', 'fullCalcOnLoad="1"');
  // The existing "Year" is bold. The edited label must keep its own style.
  substitute(parts, strings, 'uniqueCount="2"', 'uniqueCount="3"');
  substitute(parts, strings, "</sst>", '<si><t xml:space="preserve">Year</t></si></sst>');
  const revised = "Sales,19,TRUE,45000,,Year";
  await save("Sales,19,TRUE,45000,38,Sales", "Sales,19,TRUE,45000,38,Year", revised);
  substitute(parts, first, '<c r="C1" t="b"><v>1</v>', '<c r="C1" t="b"><v>0</v>');
  await save(revised, "Sales,19,FALSE,45000,,Year");
});

it("keeps duplicate PowerPoint text in a group, table and footer across notes and slide edits", async () => {
  const parts = speakerNotesParts();
  const slide = "ppt/slides/slide2.xml";
  const notes = "ppt/notesSlides/notesSlide1.xml";
  substitute(parts, slide, "<a:t>First</a:t>", "<a:t>Revenue</a:t>");
  const save = createOfficeFile("pptx", parts);
  const before =
    "# Revenue\n- Revenue\n|1.1.1/257.6 Revenue\n> Discuss\n> Revenue\n---\n# Last\n- Fixed";
  const revised = before.replace("> Revenue", "> R&D");
  substitute(parts, notes, "<a:t>Revenue</a:t>", "<a:t>R&amp;D</a:t>");
  await save(before, revised);
  substitute(parts, slide, "<a:t>enue</a:t>", "<a:t>ised &amp; approved</a:t>");
  await save(revised, revised.replace("- Revenue", "- Revised & approved"));
});

it("patches only the repeated text in the chosen box and paragraph on consecutive saves", async () => {
  const parts = textBoxParts();
  const slide = "ppt/slides/slide2.xml";
  const save = createOfficeFile("pptx", parts);
  const before =
    "# First\n@1.1/257.9 Revenue\n- Revenue\n|1.1.1/257.6 Revenue\n@2.1/257.7 Revenue\n@2.3/257.7 Revenue\n> Discuss\n> Revenue\n---\n# Last\n- Fixed";
  const revised = before.replace("@2.3/257.7 Revenue", "@2.3/257.7  R&D <final> 😃 ");
  substitute(parts, slide, "<a:t>Reve</a:t>", "<a:t> R&amp;D &lt;final&gt; 😃 </a:t>");
  substitute(parts, slide, "<a:t>nue</a:t>", "<a:t></a:t>");
  await save(before, revised);
  substitute(parts, slide, "<a:t>Revenue</a:t>", "<a:t>--- and # heading</a:t>");
  await save(revised, revised.replace("@1.1/257.9 Revenue", "@1.1/257.9 --- and # heading"));
});

const tableText =
  "# First\n- Revenue\n|1.1.1/257.6 Revenue\n|2.1.1/257.7 Revenue\n|2.2.1/257.7 Revenue\n|2.2.2/257.7 Revenue" +
  "\n> Discuss\n> Revenue\n---\n# Last\n- Fixed";

it("keeps all XML outside the selected table run byte-for-byte across two cell saves", async () => {
  const parts = slideTableParts();
  const slide = "ppt/slides/slide2.xml";
  const save = createOfficeFile("pptx", parts);
  const after = tableText.replace("|2.2.2/257.7 Revenue", "|2.2.2/257.7  R&D <final> 😃 ");
  substitute(parts, slide, "<a:t>Reve&#110;ue</a:t>", "<a:t> R&amp;D &lt;final&gt; 😃 </a:t>");
  await save(tableText, after);
  substitute(
    parts,
    slide,
    "<a:t> R&amp;D &lt;final&gt; 😃 </a:t>",
    "<a:t>--- and &gt; notes</a:t>",
  );
  await save(after, after.replace(" R&D <final> 😃 ", "--- and > notes"));
});

it("preserves styled table runs through a boundary insertion and a change across three runs", async () => {
  const parts = splitSlideTableParts();
  const slide = "ppt/slides/slide2.xml";
  const save = createOfficeFile("pptx", parts);
  const inserted = tableText.replace("|2.2.2/257.7 Revenue", "|2.2.2/257.7 Re🔹venue");
  substitute(parts, slide, "<a:t>Re</a:t>", "<a:t>Re🔹</a:t>");
  await save(tableText, inserted);
  substitute(parts, slide, "<a:t>Re🔹</a:t>", "<a:t> R&amp;D &lt;Q1&gt; val</a:t>");
  substitute(parts, slide, "<a:t>ve</a:t>", "<a:t></a:t>");
  substitute(parts, slide, "<a:t>&#110;ue</a:t>", "<a:t>ue</a:t>");
  await save(inserted, inserted.replace("Re🔹venue", " R&D <Q1> value"));
});

it("keeps complete Unicode characters and empty runs in a cell without run properties", async () => {
  const parts = slideTableParts();
  const slide = "ppt/slides/slide2.xml";
  substitute(
    parts,
    slide,
    "<a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>Revenue</a:t>",
    "<a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t/></a:r><a:r><a:t>A</a:t></a:r><a:r><a:t>😀</a:t>",
  );
  const save = createOfficeFile("pptx", parts);
  const before = tableText.replace("|1.1.1/257.6 Revenue", "|1.1.1/257.6 A😀");
  // Only the low surrogates match, so no part of the old emoji may stay behind.
  substitute(parts, slide, "<a:t>A</a:t>", "<a:t>B\u{1F200}</a:t>");
  substitute(parts, slide, "<a:t>😀</a:t>", "<a:t></a:t>");
  await save(before, before.replace("A😀", "B\u{1F200}"));
});
