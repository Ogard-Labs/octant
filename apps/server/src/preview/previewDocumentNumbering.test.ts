import { describe, expect, it } from "vitest";
import { DEFAULT_DOCUMENT_BUDGET, parseDocument } from "./previewDocumentChunker";
import { buildNumberedDocumentFixture } from "./previewTestFixtures";

const definition = `<d:abstractNum d:abstractNumId="0">
  <d:multiLevelType d:val="multilevel"/>
  <d:lvl d:ilvl="0"><d:start d:val="4"/><d:numFmt d:val="decimal"/><d:lvlText d:val="%1."/></d:lvl>
  <d:lvl d:ilvl="1"><d:start d:val="2"/><d:numFmt d:val="lowerLetter"/><d:lvlText d:val="%2)"/></d:lvl>
  <d:lvl d:ilvl="2"><d:start d:val="1"/><d:numFmt d:val="upperRoman"/><d:lvlText d:val="(%3)"/></d:lvl>
</d:abstractNum>`;
const instance = `<d:num d:numId="7"><d:abstractNumId d:val="0"/></d:num>`;
const restart = `<d:num d:numId="8"><d:abstractNumId d:val="0"/>
  <d:lvlOverride d:ilvl="0"><d:startOverride d:val="1"/></d:lvlOverride>
  <d:lvlOverride d:ilvl="1"><d:startOverride d:val="5"/></d:lvlOverride>
</d:num>`;

function item(id: number, level = 0, text = "Check", properties = "") {
  return `<d:p><d:pPr>${properties}<d:numPr><d:ilvl d:val="${level}"/><d:numId d:val="${id}"/></d:numPr></d:pPr>
    <d:r><d:t>${text}</d:t></d:r></d:p>`;
}

function read(body: string, numbering = definition + instance + restart, maxBlocks = 100) {
  const parsed = parseDocument(buildNumberedDocumentFixture(body, numbering), {
    ...DEFAULT_DOCUMENT_BUDGET,
    maxBlocks,
  });
  if (!parsed) throw new Error("Expected a readable document");
  return parsed;
}

describe("Word list numbering", () => {
  it("counts each list and level independently through interruptions and explicit restarts", () => {
    const parsed = read(
      [
        item(7),
        item(7, 1),
        item(7, 2),
        "<d:p/>",
        item(7, 1),
        item(7, 2),
        item(8),
        item(8, 1),
        item(7),
        item(7, 1),
        item(8),
        item(8, 1),
      ].join(""),
    );
    expect(parsed.blocks).toHaveLength(12);
    expect(parsed.structure.has(3)).toBe(false);
    expect(
      [...parsed.structure.values()].map((entry) => entry.kind === "list" && entry.marker?.value),
    ).toEqual([4, 2, 1, 3, 1, 1, 5, 5, 2, 2, 5]);
    expect(parsed.structure.get(1)).toEqual({
      kind: "list",
      id: 7,
      level: 1,
      ordered: true,
      marker: { value: 2, format: "lower-alpha", punctuation: ")" },
    });
    expect(parsed.structure.get(2)).toMatchObject({
      marker: { value: 1, format: "upper-roman", punctuation: "()" },
    });
  });

  it("counts numbered headings, empty items and cells while keeping their paragraph anchors", () => {
    const parsed = read(
      [
        item(7, 0, "Review", '<d:pStyle d:val="Heading2"/>'),
        item(7, 0, ""),
        `<d:tbl><d:tr><d:tc>${item(7)}</d:tc></d:tr></d:tbl>`,
        item(0),
        item(7, 0, "Approve"),
      ].join(""),
    );
    expect(parsed.blocks).toEqual(["Review", "", "Check", "Check", "Approve"]);
    expect(parsed.structure.get(0)).toEqual({ kind: "heading", level: 2 });
    expect(parsed.structure.get(2)?.kind).toBe("cell");
    expect(parsed.structure.has(3)).toBe(false);
    expect(parsed.structure.get(4)).toMatchObject({ marker: { value: 7 } });
  });

  it("honors zero starts, the never-restart rule and a complete instance level", () => {
    const numbering =
      definition.replace(
        '<d:lvlText d:val="%2)"/>',
        '<d:lvlRestart d:val="0"/><d:lvlText d:val="%2)"/>',
      ) +
      instance.replace(
        "</d:num>",
        `<d:lvlOverride d:ilvl="0">
        <d:startOverride d:val="0"/>
        <d:lvl d:ilvl="0"><d:start d:val="1"/><d:numFmt d:val="decimalZero"/><d:lvlText d:val="%1."/></d:lvl>
      </d:lvlOverride></d:num>`,
      );
    const parsed = read(item(7) + item(7, 1) + item(7) + item(7, 1), numbering);
    expect(parsed.structure.get(0)).toMatchObject({
      marker: { value: 0, format: "decimal-leading-zero" },
    });
    expect(parsed.structure.get(2)).toMatchObject({ marker: { value: 1 } });
    expect(parsed.structure.get(3)).toMatchObject({ marker: { value: 3 } });
  });

  it.each(["lowerLetter", "upperRoman"])(
    "counts past an unsupported zero start for %s",
    (format) => {
      const numbering =
        definition.replace("decimal", format).replace('d:val="4"', 'd:val="0"') + instance;
      const parsed = read(item(7).repeat(3), numbering);
      expect(
        [...parsed.structure.values()].map((entry) => entry.kind === "list" && entry.marker?.value),
      ).toEqual([undefined, 1, 2]);
    },
  );

  it("resets a deeper counter only at the named level, even when that parent is a bullet", () => {
    const numbering = definition
      .replace("decimal", "bullet")
      .replace('<d:lvlText d:val="(%3)"/>', '<d:lvlRestart d:val="1"/><d:lvlText d:val="(%3)"/>');
    const parsed = read(
      item(7, 2) + item(7, 1) + item(7, 2) + item(7) + item(7, 2),
      numbering + instance,
    );
    expect(parsed.structure.get(2)).toMatchObject({ marker: { value: 2 } });
    expect(parsed.structure.get(3)).toMatchObject({ ordered: false });
    expect(parsed.structure.get(4)).toMatchObject({ marker: { value: 1 } });
  });

  it("uses bullets for ambiguous, composite, out-of-range or untrusted definitions", () => {
    for (const numbering of [
      definition + instance + instance,
      definition + definition + instance,
      definition.replace("%1.", "%1.%2.") + instance,
      definition.replace("%1.", "Private text") + instance,
      definition.replace("decimal", "unknown") + instance,
      definition.replace('d:val="4"', 'd:val="9999999999"') + instance,
      definition.replace('d:val="4"', 'd:val="-1"') + instance,
      definition.replace('<d:start d:val="4"/>', '<d:start d:val="2"/><d:start d:val="3"/>') +
        instance,
      definition.replace("<d:numFmt", '<d:lvlPicBulletId d:val="2"/><d:numFmt') + instance,
      definition +
        restart.replace('d:numId="8"', 'd:numId="7"').replace('d:val="1"', 'd:val="1.5"'),
      `<d:foreign>${definition}</d:foreign>` + instance,
    ]) {
      const parsed = read(item(7), numbering);
      expect(parsed.structure.get(0)).toEqual({ kind: "list", id: 7, level: 0, ordered: false });
    }
  });

  it("limits retained instances and never expands a supplied level into a sparse array", () => {
    const numbering = definition + restart + instance;
    expect(read(item(7), numbering, 1).structure.get(0)).toMatchObject({ ordered: false });
    expect(read(item(7, 9999999999)).structure.size).toBe(0);
  });

  it("counts through a dropped marker but ignores malformed, deleted and duplicate references", () => {
    const paragraph = item(7);
    const body = [
      item(7, 0, "A".repeat(120)),
      paragraph.replace('d:val="0"', 'd:val="1e0"'),
      paragraph.replace("</d:numPr>", '<d:numId d:val="8"/></d:numPr>'),
      `<d:del>${paragraph}</d:del>`,
      paragraph,
    ].join("");
    const parsed = parseDocument(buildNumberedDocumentFixture(body, definition + instance), {
      maxBlocks: 10,
      maxBlockTextBytes: 160,
    });
    expect(parsed?.blocks).toEqual(["A".repeat(120), "Check", "Check", "Check"]);
    expect([...(parsed?.structure.keys() ?? [])]).toEqual([3]);
    expect(parsed?.structure.get(3)).toMatchObject({ marker: { value: 5 } });
  });

  it("rejects unsafe XML in the numbering part as in the body", () => {
    const unsafe = '<!DOCTYPE d:numbering [<!ENTITY value SYSTEM "file:///outside">]>';
    const bytes = buildNumberedDocumentFixture(item(7), unsafe + definition + instance);
    expect(parseDocument(bytes, DEFAULT_DOCUMENT_BUDGET)).toBeUndefined();
  });

  it("keeps built-in list approximations separate from explicit lists and respects numId zero", () => {
    const style = '<d:pStyle d:val="ListNumber2"/>';
    const parsed = read(
      `<d:p><d:pPr>${style}</d:pPr></d:p>` +
        item(0, 0, "No list", style) +
        item(7, 0, "Nested", style).replace('<d:ilvl d:val="0"/>', "") +
        item(7, 0, "Explicit", style),
    );
    expect(parsed.structure.get(0)).toEqual({ kind: "list", level: 1, id: 0, ordered: true });
    expect(parsed.structure.has(1)).toBe(false);
    expect(parsed.structure.get(2)).toMatchObject({ level: 1, marker: { value: 2 } });
    expect(parsed.structure.get(3)).toMatchObject({ level: 0, marker: { value: 4 } });
  });
});
