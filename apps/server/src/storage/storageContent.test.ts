import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CLOUD_DOCUMENT_MAX_BYTES } from "@octant/contracts/cloud-documents";
import { getWorkFormatAdapter } from "../folder/workFormatAdapter";
import {
  packageBytes,
  speakerNotesParts,
  substitute,
  wordParts,
  workbookParts,
  type OfficeFormat,
} from "../folder/workOfficeRevisionFixtures";
import { readWorkZip } from "../folder/workZipPort";
import { MAX_PREVIEW_CHUNK_TEXT_BYTES } from "../preview/previewFormatBudget";
import { applyProtectedFilesChoice, currentProtectedFilesChoice } from "../process/secretGuard";
import { holdSecretValue } from "../process/secretRedaction";
import { replaceStorageText, storageText } from "./storageContent";

function encode(format: OfficeFormat, text: string) {
  const adapter = getWorkFormatAdapter(format);
  if (!adapter) throw new Error("Missing Office adapter");
  return adapter.encode(text);
}

describe("linked text", () => {
  it.each(["Notes.md", "Notes.Markdown", "Notes.TXT"])(
    "preserves the BOM, line endings and literal replacements in %s",
    async (name) => {
      const text = "\uFEFF# Før\r\nDraft 🐈\r\n";
      const input = Buffer.from(text);
      expect(await storageText(name, input)).toBe(text);
      const output = await replaceStorageText(name, input, "Draft", "$& $1");
      expect(output).toEqual(new TextEncoder().encode("\uFEFF# Før\r\n$& $1 🐈\r\n"));
      expect(input.toString()).toBe(text);
      expect(await replaceStorageText(name, input, text, "")).toEqual(new Uint8Array());
    },
  );

  it("requires exactly one literal match, including overlaps, and a real change", async () => {
    const input = Buffer.from("aaa 🐈");
    for (const before of ["", "aa", "absent", "\ud83d"]) {
      expect(await replaceStorageText("a.md", input, before, "x")).toBeUndefined();
    }
    for (const after of ["aaa", "\ud800", "bad\0text", "%PDF-1.4"]) {
      expect(await replaceStorageText("a.md", input, "aaa", after)).toBeUndefined();
    }
  });

  it("rejects malformed UTF-8 and binary contents even beyond the sniffed prefix", async () => {
    const prefix = Buffer.from("z" + "a".repeat(4095));
    for (const tail of [[0], [0xc3], [0xff], [0x1b]]) {
      const bytes = Buffer.concat([prefix, Uint8Array.from(tail)]);
      expect(await storageText("a.txt", bytes)).toBeUndefined();
      expect(await replaceStorageText("a.txt", bytes, "z", "b")).toBeUndefined();
    }
  });

  it("applies the rendered limit to complete strings on read and write", async () => {
    const text = "ø".repeat(512 * 1024 - 1) + "z";
    const bytes = Buffer.from(text);
    expect(await storageText("a.md", bytes)).toBe(text);
    expect(await storageText("a.md", Buffer.from(text + "!"))).toBeUndefined();
    expect(await replaceStorageText("a.md", bytes, "z", "zz")).toBeUndefined();
  });

  it("refuses protected names, guarded source text and secrets formed across a replacement", async () => {
    const previous = currentProtectedFilesChoice();
    const release = holdSecretValue("private-synthetic-value");
    try {
      applyProtectedFilesChoice({ added: ["~/private.md"], removed: [] });
      expect(await storageText("Private.md", Buffer.from("Draft"))).toBeUndefined();
      expect(await storageText("a.md", Buffer.from("token=synthetic"))).toBeUndefined();
      expect(await storageText("a.md", Buffer.from("private-synthetic-value"))).toBeUndefined();
      expect(
        await replaceStorageText("a.md", Buffer.from("private-old-value"), "old", "synthetic"),
      ).toBeUndefined();
      const secret = "ghp_" + "x".repeat(24);
      expect(await storageText(secret + ".md", Buffer.from("Draft"))).toBeUndefined();
      expect(await storageText("a.docx", encode("docx", secret))).toBeUndefined();
      expect(
        await replaceStorageText("a.docx", encode("docx", "Draft"), "Draft", secret),
      ).toBeUndefined();
    } finally {
      release();
      applyProtectedFilesChoice(previous);
    }
  });
});

const sheet = "xl/worksheets/sheet1.xml";
const cell = '<c r="B2" t="inlineStr"><is><t>19</t></is></c>';

function sheetParts() {
  const parts = readWorkZip(encode("xlsx", "Label,Amount\nBudget,19"));
  substitute(parts, sheet, cell, '<c r="B2"><v>19</v></c>');
  return parts;
}

describe("linked Office packages", () => {
  it.each([
    {
      name: "Report.docx",
      fixture: wordParts,
      original: "Annual Draft\nDraft\nReview",
      before: "Annual Draft",
      after: "Annual Final",
      part: "word/document.xml",
      from: "<w:t>Draft</w:t>",
      to: "<w:t>Final</w:t>",
    },
    {
      name: "Plan.xlsx",
      fixture: sheetParts,
      original: "Label,Amount\nBudget,19",
      before: "19",
      after: "23",
      part: sheet,
      from: "<v>19</v>",
      to: "<v>23</v>",
    },
    {
      name: "Deck.PPTX",
      fixture: speakerNotesParts,
      original:
        "# First\n- Revenue\n|1.1.1/257.6 Revenue\n> Discuss\n> Revenue\n---\n# Last\n- Fixed",
      before: "Discuss",
      after: "R&D",
      part: "ppt/notesSlides/notesSlide1.xml",
      from: "Discuss",
      to: "R&amp;D",
    },
  ])(
    "changes only the intended XML in $name",
    async ({ name, fixture, original, before, after, part, from, to }) => {
      const parts = fixture();
      const bytes = packageBytes(parts);
      expect(await storageText(name, bytes)).toBe(original);
      const result = await replaceStorageText(name, bytes, before, after);
      if (!result) throw new Error("Expected a preserving edit");
      expect(await storageText(name, result)).toBe(original.replace(before, after));
      expect(bytes).toEqual(packageBytes(parts));
      substitute(parts, part, from, to);
      const reopened = readWorkZip(result);
      expect([...reopened.keys()]).toEqual([...parts.keys()]);
      for (const [key, expected] of parts) {
        const actual = reopened.get(key);
        expect(actual && Buffer.compare(actual, expected), key).toBe(0);
      }
    },
  );

  it("refuses mismatched formats, broken archives and unsupported extensions", async () => {
    const bytes = packageBytes(wordParts());
    for (const name of ["a.xlsx", "a.pptx", "a.txt", "a.docm", "a.pdf", "../a.docx"]) {
      expect(await storageText(name, bytes)).toBeUndefined();
    }
    expect(await storageText("a.docx", bytes.subarray(0, -1))).toBeUndefined();
    expect(await storageText("a.docx", Buffer.from("Draft"))).toBeUndefined();
    expect(await storageText("a.txt", Buffer.from("%PDF-1.4"))).toBeUndefined();
    for (const name of ["a.exe", ".env.md", "NUL.txt", "notes:stream.md"]) {
      expect(await storageText(name, Buffer.from("Draft"))).toBeUndefined();
    }
  });

  it("checks the size of the package, including untouched media, on both read and write", async () => {
    const parts = wordParts();
    // Incompressible media leaves less room than the proposed paragraph needs.
    const media = randomBytes(CLOUD_DOCUMENT_MAX_BYTES);
    parts.set("word/media/photo.png", media.subarray(0, -64 * 1024));
    const source = packageBytes(parts);
    expect(await storageText("a.docx", source)).toBe("Annual Draft\nDraft\nReview");
    const after = media.subarray(0, 96 * 1024).toString("hex");
    expect(await replaceStorageText("a.docx", source, "Annual", after)).toBeUndefined();
    parts.set("word/media/photo.png", media);
    const oversized = packageBytes(parts);
    expect(oversized.length).toBeGreaterThan(CLOUD_DOCUMENT_MAX_BYTES);
    expect(await storageText("a.docx", oversized)).toBeUndefined();
  });

  it("refuses macros, protection and external links before exposing editable text", async () => {
    for (const [path, from, to] of [
      [
        "[Content_Types].xml",
        "wordprocessingml.document.main",
        "ms-word.document.macroEnabled.main",
      ],
      ["word/document.xml", "<w:body>", "<w:body><w:documentProtection/>"],
      ["_rels/.rels", "<Relationship ", '<Relationship TargetMode="External" '],
    ] as const) {
      const parts = wordParts();
      substitute(parts, path, from, to);
      const bytes = packageBytes(parts);
      expect(await storageText("a.docx", bytes)).toBeUndefined();
      expect(await replaceStorageText("a.docx", bytes, "Annual", "Weekly")).toBeUndefined();
    }
  });

  it("rejects truncated previews on either side and requires matching Word paragraphs", async () => {
    const long = "a".repeat(MAX_PREVIEW_CHUNK_TEXT_BYTES + 1);
    expect(await storageText("a.docx", encode("docx", long))).toBeUndefined();
    expect(await storageText("a.pptx", encode("pptx", "# " + long))).toBeUndefined();
    expect(
      await replaceStorageText("a.docx", encode("docx", "Draft"), "Draft", long),
    ).toBeUndefined();
    const parts = wordParts();
    substitute(parts, "word/document.xml", "<w:t>Draft", "<w:tab/><w:t>Draft");
    expect(await storageText("a.docx", packageBytes(parts))).toBeUndefined();
    const grid = sheetParts();
    substitute(grid, sheet, 'r="B2"', 'r="ALM2"');
    expect(await storageText("a.xlsx", packageBytes(grid))).toBeUndefined();
    expect(await storageText("a.xlsx", packageBytes(workbookParts()))).toBeUndefined();
  });

  it("refuses ambiguous, tracked, cross-style and structural replacements", async () => {
    const word = packageBytes(wordParts());
    for (const before of ["Draft", "Review", "Annual Draft", "Annual Draft\nDraft"]) {
      expect(await replaceStorageText("a.docx", word, before, "Replacement")).toBeUndefined();
    }
    const slides = packageBytes(speakerNotesParts());
    expect(await replaceStorageText("a.pptx", slides, "Revenue", "Other")).toBeUndefined();
    expect(await replaceStorageText("a.pptx", slides, "# First", "- First")).toBeUndefined();
    const grid = packageBytes(sheetParts());
    expect(await replaceStorageText("a.xlsx", grid, "19", "text")).toBeUndefined();
    expect(await replaceStorageText("a.xlsx", grid, "19", "19,20")).toBeUndefined();
  });

  it("refuses changes to a formula and any edit that would silently clear its result", async () => {
    const parts = sheetParts();
    substitute(parts, sheet, "<v>19</v>", "<f>1+18</f><v>19</v>");
    const bytes = packageBytes(parts);
    expect(await storageText("a.xlsx", bytes)).toBe("Label,Amount\nBudget,19");
    expect(await replaceStorageText("a.xlsx", bytes, "19", "23")).toBeUndefined();
    expect(await replaceStorageText("a.xlsx", bytes, "Budget", "Plan")).toBeUndefined();
  });
});
