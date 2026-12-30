import { describe, expect, it } from "vitest";
import { canvasPublicShareDocumentTextBytes } from "@octant/contracts/canvas-public-share";
import { buildCanvasPublicShareDocument } from "@octant/domain/canvas-share-policy";
import { buildThreadSnapshot, type ThreadFileChanges } from "./threadShareSnapshot";

const publishedAt = "2026-12-01T00:00:00.000Z";
const changed = (...excerpts: string[]) => ({ excerpts, missingTurns: 0 });
const share = (texts: readonly string[], changes?: ThreadFileChanges) => {
  const definition = buildThreadSnapshot({
    title: "Planning",
    entries: texts.map((text, i) => ({ role: i % 2 === 0 ? "user" : "assistant", text })),
    ...(changes === undefined ? {} : { changes }),
  });
  return buildCanvasPublicShareDocument({ definition, publishedAt, markupAcknowledged: false });
};

describe("reviewed thread snapshots", () => {
  it.each([
    { text: "Check /workspace/project/src/app.ts", changes: "+new line" },
    { text: "Add a file", changes: "--- /dev/null\n+++ b/app.ts" },
  ])(
    "keeps paths editable in private but refuses publication until removed ($text)",
    ({ text, changes }) => {
      const definition = buildThreadSnapshot({
        title: "Changes",
        entries: [{ role: "user", text }],
        changes: changed(changes),
      });
      expect(definition.blocks).toMatchObject([
        { text: "You\n" + text },
        { text: "Changes to files\n\n" + changes },
      ]);
      expect(() =>
        buildCanvasPublicShareDocument({ definition, publishedAt, markupAcknowledged: false }),
      ).toThrow(/forbidden secret or path shape/);
    },
  );

  it("names another sender by its kind and never as the person", () => {
    const definition = buildThreadSnapshot({
      title: "Planning",
      entries: [
        { role: "user", text: "Check the totals" },
        { role: "user", text: "Use the March numbers", sender: "thread" },
        { role: "user", text: "Nightly check", sender: "automation" },
      ],
    });
    expect(definition.blocks).toMatchObject([
      {
        text: "You\nCheck the totals\n\nAnother thread\nUse the March numbers\n\nAutomation\nNightly check",
      },
    ]);
  });

  it("says in plain words which file changes are not in the copy", () => {
    const last = (changes: ThreadFileChanges) =>
      buildThreadSnapshot({
        title: "Planning",
        entries: [{ role: "user", text: "Hi" }],
        changes,
      }).blocks.at(-1);
    expect(last({ excerpts: [], missingTurns: 1 })).toMatchObject({
      text: "Any file changes made in this thread are not in this copy.",
    });
    expect(last({ excerpts: ["lib.ts\n+hello"], missingTurns: 2 })).toMatchObject({
      text: "Changes to files\n\nChanges from 2 turns are not in this copy.\n\nlib.ts\n+hello",
    });
  });

  it("keeps exactly 200 short entries and labels unavailable evidence", () => {
    const messages = Array.from({ length: 200 }, (_, i) => "message " + i + ".");
    const doc = share(messages, changed());
    const text = JSON.stringify(doc.blocks);
    expect(text).toContain("message 0.");
    expect(text).toContain("message 199.");
    expect(text).not.toContain("earlier messages omitted");
    expect(text).toContain("No file changes were recorded in this thread.");
    expect(doc.blocks.length).toBeLessThan(4);
  });
  it("trims a single oversized message without splitting a surrogate pair", () => {
    const doc = share(["🟢".repeat(100000)]);
    expect(JSON.stringify(doc.blocks)).toContain("message truncated");
    expect(JSON.stringify(doc.blocks)).not.toMatch(/\\ud[89ab][a-f0-9]{2}/i);
  });
  it("keeps the newest 200 messages in speaker order and leaves room for changes", () => {
    const document = share(
      Array.from({ length: 203 }, (_, i) => "line-" + i + "."),
      changed("lib.ts\n+hello"),
    );
    const rendered = JSON.stringify(document);
    expect(rendered).not.toContain("line-2.");
    expect(rendered).toContain("3 earlier messages omitted");
    expect(rendered.indexOf("line-3.")).toBeLessThan(rendered.indexOf("line-202."));
    expect(rendered).toContain("Assistant");
    expect(rendered).toContain("You");
    expect(rendered).toContain("lib.ts");
    expect(document.blocks.length).toBeLessThanOrEqual(128);
  });
  it("measures the final escaped UTF-8 payload and reports truncation", () => {
    const document = share(
      [...Array.from({ length: 32 }, () => '😃"\\'.repeat(10000)), "newest"],
      changed("diff".repeat(14000)),
    );
    expect(canvasPublicShareDocumentTextBytes(document)).toBeLessThanOrEqual(262144);
    expect(JSON.stringify(document)).toContain("newest");
    expect(JSON.stringify(document)).toContain("truncated");
    expect(JSON.stringify(document)).not.toContain("�");
    expect(document.blocks.length).toBeLessThanOrEqual(128);
  });
});
