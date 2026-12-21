import { deflateRawSync, inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  ooxmlAttribute,
  ooxmlElements,
  ooxmlFirstElement,
  ooxmlText,
  ooxmlTexts,
  readOoxmlArchive,
  type OoxmlInflateRaw,
} from "./canvasOoxmlArchive";
import { ooxmlFixture, ooxmlRels } from "./canvasOoxmlFixtures";

const limits = {
  label: "Word document",
  maxBytes: 64 * 1024,
  maxInflatedBytes: 256 * 1024,
  maxEntries: 8,
  maxRatio: 100,
  maxPartBytes: 48 * 1024,
} as const;

const inflate: OoxmlInflateRaw = (compressed, maxOutputLength) => {
  try {
    return { ok: true, bytes: new Uint8Array(inflateRawSync(compressed, { maxOutputLength })) };
  } catch (error) {
    return { ok: false, reason: error instanceof RangeError ? "too-large" : "unreadable" };
  }
};
const deflate = (bytes: Uint8Array) => new Uint8Array(deflateRawSync(bytes));

describe("reading an Office file within its bounds", () => {
  it("keeps the XML parts, stored or deflated, and leaves media out", () => {
    const archive = readOoxmlArchive(
      ooxmlFixture([
        { path: "word/document.xml", contents: "<w:document/>" },
        { path: "word/styles.xml", contents: "<w:styles/>", deflate },
        { path: "word/media/image1.png", contents: new Uint8Array([1, 2, 3]) },
      ]),
      limits,
      inflate,
    );
    if (!archive.ok) throw new Error(archive.message);
    expect([...archive.xml.keys()]).toEqual(["word/document.xml", "word/styles.xml"]);
    expect(archive.xml.get("word/styles.xml")).toBe("<w:styles/>");
  });

  it("refuses a file past its size, its part count, or what it unpacks to", () => {
    const big = ooxmlFixture([{ path: "word/document.xml", contents: "x".repeat(70 * 1024) }]);
    expect(readOoxmlArchive(big, limits, inflate)).toMatchObject({
      ok: false,
      reason: "too-large",
    });

    const many = ooxmlFixture(
      Array.from({ length: 9 }, (_, index) => ({
        path: `p${String(index)}.xml`,
        contents: "<a/>",
      })),
    );
    expect(readOoxmlArchive(many, limits, inflate)).toMatchObject({
      ok: false,
      reason: "too-large",
      message: "This Word document has more than 8 parts, the most Octant reads.",
    });

    // A few kilobytes that inflate past the bound: refused while inflating.
    const bomb = ooxmlFixture([
      { path: "word/document.xml", contents: "a".repeat(400 * 1024), deflate },
    ]);
    expect(bomb.byteLength).toBeLessThan(limits.maxBytes);
    expect(readOoxmlArchive(bomb, limits, inflate)).toMatchObject({
      ok: false,
      reason: "too-large",
    });

    // Within the bound, but packed past the ratio a real part has.
    const packed = ooxmlFixture([
      { path: "word/document.xml", contents: "a".repeat(200 * 1024), deflate },
    ]);
    expect(readOoxmlArchive(packed, limits, inflate)).toMatchObject({
      ok: false,
      reason: "too-large",
    });
  });

  it("refuses a DOCTYPE or entity declaration and a part that draws on a file outside", () => {
    const doctype = ooxmlFixture([
      {
        path: "word/document.xml",
        contents:
          '<?xml version="1.0"?><!DOCTYPE d [<!ENTITY e SYSTEM "file:///etc/hosts">]><d>&e;</d>',
      },
    ]);
    expect(readOoxmlArchive(doctype, limits, inflate)).toMatchObject({
      ok: false,
      reason: "unsafe-xml",
    });

    const linkedPicture = ooxmlFixture([
      { path: "word/document.xml", contents: "<w:document/>" },
      {
        path: "word/_rels/document.xml.rels",
        contents: ooxmlRels([["rId1", "image", "https://pictures.test/a.png", true]]),
      },
    ]);
    expect(readOoxmlArchive(linkedPicture, limits, inflate)).toMatchObject({
      ok: false,
      reason: "external-reference",
    });

    const hyperlink = ooxmlFixture([
      { path: "word/document.xml", contents: "<w:document/>" },
      {
        path: "word/_rels/document.xml.rels",
        contents: ooxmlRels([["rId1", "hyperlink", "https://octant.test/", true]]),
      },
    ]);
    expect(readOoxmlArchive(hyperlink, limits, inflate).ok).toBe(true);

    // XML lets an attribute sit in single quotes; a file that draws on one is refused the same.
    const singleQuoted = ooxmlFixture([
      { path: "word/document.xml", contents: "<w:document/>" },
      {
        path: "word/_rels/document.xml.rels",
        contents:
          "<Relationships><Relationship Id='rId1' Type='http://x/image' Target='https://pictures.test/a.png' TargetMode='External'/></Relationships>",
      },
    ]);
    expect(readOoxmlArchive(singleQuoted, limits, inflate)).toMatchObject({
      ok: false,
      reason: "external-reference",
    });
  });

  it("holds every part to its bound, stored as well as deflated", () => {
    const stored = ooxmlFixture([{ path: "word/document.xml", contents: "x".repeat(50 * 1024) }]);
    expect(stored.byteLength).toBeLessThan(limits.maxBytes);
    expect(readOoxmlArchive(stored, limits, inflate)).toMatchObject({
      ok: false,
      reason: "too-large",
      message:
        "This Word document has a part that unpacks to more than 0 MB, the most Octant reads.",
    });
    const deflated = ooxmlFixture([
      { path: "word/document.xml", contents: `<d>${"<p>x</p>".repeat(6_400)}</d>`, deflate },
    ]);
    expect(readOoxmlArchive(deflated, limits, inflate)).toMatchObject({
      ok: false,
      reason: "too-large",
    });
  });

  it("refuses what is not a ZIP, a broken deflate stream, and a host that cannot inflate", () => {
    expect(readOoxmlArchive(new TextEncoder().encode("# Notes"), limits, inflate)).toMatchObject({
      ok: false,
      reason: "unreadable",
    });
    const broken = ooxmlFixture([
      {
        path: "word/document.xml",
        contents: "<w:document/>",
        deflate: () => new Uint8Array([255, 255, 255]),
      },
    ]);
    expect(readOoxmlArchive(broken, limits, inflate)).toMatchObject({
      ok: false,
      reason: "unreadable",
    });
    const deflated = ooxmlFixture([
      { path: "word/document.xml", contents: "<w:document/>", deflate },
    ]);
    expect(readOoxmlArchive(deflated, limits, undefined)).toMatchObject({
      ok: false,
      reason: "unreadable",
    });
  });
});

describe("scanning an Office part", () => {
  it("reads a character reference XML does not allow as the replacement character", () => {
    expect(ooxmlText("a&#x110000;b&#55296;c&#65;&#x1F600;&#0;&amp;")).toBe(
      "a\uFFFDb\uFFFDcA\u{1F600}\uFFFD&",
    );
    expect(ooxmlText(`&#x${"f".repeat(40)};`)).toBe("\uFFFD");
  });

  it("reads attributes in either quote, and nested and empty elements", () => {
    expect(ooxmlAttribute(`<w:style w:type='paragraph' w:styleId="Heading1">`, "w:styleId")).toBe(
      "Heading1",
    );
    expect(ooxmlAttribute(`<w:style w:type='paragraph'>`, "w:type")).toBe("paragraph");
    expect(ooxmlAttribute(`<w:style w:typeX="a" w:type = "b">`, "w:type")).toBe("b");
    expect(ooxmlAttribute(`<w:style w:type="open>`, "w:type")).toBeUndefined();
    const xml = "<a><b><b/></b><b>x</b><!-- <b>no</b> --><![CDATA[<b>no</b>]]><c/></a>";
    expect(ooxmlElements(xml, ["b"]).map((element) => element.xml)).toEqual([
      "<b><b/></b>",
      "<b>x</b>",
    ]);
    expect(ooxmlFirstElement(xml, "a")?.inner).toBe(xml.slice(3, -4));
    expect(ooxmlTexts("<t>one</t><t>&lt;two&gt;</t><t>open", "t")).toEqual(["one", "<two>"]);
  });

  it("reads parts of repeated, unclosed, or unterminated tags in time that grows with their length", () => {
    const parts = [
      "<w:style>".repeat(200_000),
      "<w:t>".repeat(200_000),
      `<w:p ${'w:val="'.repeat(200_000)}`,
      "<w:p <w:p ".repeat(200_000),
      `<Relationship ${"x='".repeat(200_000)}>`,
      "&#x".repeat(200_000),
    ];
    for (const part of parts) {
      const started = performance.now();
      ooxmlElements(part, ["w:style", "w:p"]);
      ooxmlFirstElement(part, "w:body");
      ooxmlTexts(part, "w:t");
      ooxmlAttribute(part, "w:styleId");
      ooxmlText(part);
      expect(performance.now() - started).toBeLessThan(1_000);
    }
  });
});
