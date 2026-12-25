import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (name: string): string => readFileSync(new URL(`./${name}`, import.meta.url), "utf8");

/** Every `<OctantDialog ...>` opening tag in a source file. */
function dialogTags(source: string): ReadonlyArray<string> {
  return Array.from(source.matchAll(/<OctantDialog\b[^>]*>/g), (match) => match[0]);
}

/**
 * A dialog is named by a title a person can see: the shared title block, in
 * the dialog title role, with its sentence in the detail role under it. Named
 * only for a screen reader, a Canvas dialog opened on a line of body text,
 * and its first sentence read as a row of the list under it.
 */
describe("the Canvas's dialogs", () => {
  it.each(["CanvasWorkspaceTab.tsx", "CanvasGeneratorDialog.tsx"])(
    "names every dialog in %s by its visible title",
    (file) => {
      const tags = dialogTags(read(file));
      expect(tags.length).toBeGreaterThan(0);
      for (const tag of tags) {
        expect(tag, tag.replace(/\s+/g, " ")).toMatch(/\blabelledBy=/);
      }
    },
  );

  it.each([
    ["CanvasRefreshPanel.tsx", "canvas-refresh-title"],
    ["CanvasSharePanel.tsx", "canvas-share-title"],
    ["CanvasExportPanel.tsx", "canvas-export-title"],
    ["CanvasSaveCopyPanel.tsx", "canvas-export-title"],
    ["CanvasExportHistoryView.tsx", "canvas-export-title"],
  ])("draws %s's own title with the shared dialog header", (file, titleId) => {
    const source = read(file);
    expect(source).toMatch(new RegExp(`<OctantDialogHeader[^>]*titleId="${titleId}"`));
    expect(source).not.toMatch(/<h2\b/);
  });
});
