import { describe, expect, it } from "vitest";
import { CANVAS_SCHEMA_VERSION, decodeCanvasDefinition } from "@octant/contracts/canvas";
import { buildCanvasDocx } from "./canvasDocxExport";

function sampleDocument(blocks: ReadonlyArray<unknown>) {
  return decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Q3 Launch Plan",
    blocks,
    sourceManifest: [],
    provenance: {
      hostId: "33333333-3333-4333-8333-333333333333",
      mode: "chat",
      projectId: null,
      threadId: "44444444-4444-4444-8444-444444444444",
      actor: {
        kind: "local-user",
        actorId: "00000000-0000-4000-8000-000000000002",
      },
      providerInstanceId: "55555555-5555-4555-8555-555555555555",
      modelId: "model-1",
      createdAt: "2026-11-28T12:00:00.000Z",
    },
  });
}

describe("buildCanvasDocx", () => {
  it("produces a valid OOXML ZIP archive with headings, inline formatting, tables, and escaped XML", () => {
    const bytes = buildCanvasDocx(
      sampleDocument([
        {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "heading",
          blockId: "h1",
          level: 1,
          text: "Summary & Risks <v1>",
        },
        {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "rich-text",
          blockId: "p1",
          text: "Ship **fast** with *care*, `strict` types, and [docs](https://example.com/spec).\n- [x] Verify export\n- [ ] Announce",
        },
        {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "table",
          blockId: "t1",
          columns: [
            { id: "name", label: "Metric", type: "text" },
            { id: "value", label: "Value", type: "text" },
          ],
          rows: [{ id: "r1", cells: ["Latency", "42ms"] }],
        },
      ]),
    );

    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);

    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("[Content_Types].xml");
    expect(text).toContain("_rels/.rels");
    expect(text).toContain("word/_rels/document.xml.rels");
    expect(text).toContain("word/styles.xml");
    expect(text).toContain("word/document.xml");
    expect(text).toContain("Summary &amp; Risks &lt;v1&gt;");
    expect(text).toContain("<w:b/>");
    expect(text).toContain("<w:i/>");
    expect(text).toContain("Latency");
    expect(text).toContain("42ms");
  });

  it("redacts secret tokens and host file paths before writing OOXML XML", () => {
    const bytes = buildCanvasDocx(
      sampleDocument([
        {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          kind: "rich-text",
          blockId: "p-secret",
          text: "Token sk-1234567890abcdefghijklmnop at /Users/alice/private/key.pem",
        },
      ]),
    );
    const text = new TextDecoder().decode(bytes);
    expect(text).not.toContain("sk-1234567890abcdefghijklmnop");
    expect(text).not.toContain("/Users/alice/private/key.pem");
    expect(text).toContain("[redacted]");
  });
});
