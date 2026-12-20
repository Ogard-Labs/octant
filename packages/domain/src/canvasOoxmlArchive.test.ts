import { deflateRawSync, inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readOoxmlArchive, type OoxmlInflateRaw } from "./canvasOoxmlArchive";
import { ooxmlFixture, ooxmlRels } from "./canvasOoxmlFixtures";

const limits = {
  label: "Word document",
  maxBytes: 64 * 1024,
  maxInflatedBytes: 256 * 1024,
  maxEntries: 8,
  maxRatio: 100,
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
