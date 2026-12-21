import { describe, expect, it, vi } from "vitest";
import {
  canvasReadingsMarkdown,
  canvasTableMarkdown,
  copyCanvasText,
  copyPngToClipboard,
  standaloneSvgMarkup,
} from "./canvasCopyOut";

function table(markup: string): HTMLTableElement {
  const host = document.createElement("div");
  host.innerHTML = markup;
  const found = host.querySelector("table");
  if (found === null) throw new Error("expected a table");
  return found;
}

describe("copying readings out of the Canvas", () => {
  it("writes a drawn table as a Markdown table, a pipe escaped and the comment column left out", () => {
    const drawn = table(`
      <table>
        <thead><tr><th class="canvas-block__table-comment">Comments</th><th>Region</th><th>Amount</th></tr></thead>
        <tbody>
          <tr><td class="canvas-block__table-comment">2</td><th>North | East</th><td>1,200</td></tr>
          <tr><td class="canvas-block__table-comment"></td><th>South</th><td>  80 </td></tr>
        </tbody>
      </table>`);
    expect(canvasTableMarkdown(drawn)).toBe(
      ["| Region | Amount |", "| --- | --- |", "| North \\| East | 1,200 |", "| South | 80 |"].join(
        "\n",
      ),
    );
    expect(canvasReadingsMarkdown(drawn)).toBe(canvasTableMarkdown(drawn));
  });

  it("escapes a backslash before a pipe, and keeps each line starting with its pipe", () => {
    const drawn = table(`
      <table>
        <thead><tr><th>Path</th><th>Formula</th></tr></thead>
        <tbody><tr><td>C:\\temp\\|x</td><td>=1+1\t@cmd\r\n-2</td></tr></tbody>
      </table>`);
    const markdown = canvasTableMarkdown(drawn);
    expect(markdown.split("\n")[2]).toBe("| C:\\\\temp\\\\\\|x | =1+1 @cmd -2 |");
    expect(markdown.split("\n").every((line) => line.startsWith("| "))).toBe(true);
  });

  it("joins every reading table under a chart, and takes a first row as the header when there is none", () => {
    const host = document.createElement("div");
    host.innerHTML = `
      <table><tr><td>Slice</td><td>Value</td></tr><tr><td>A</td><td>3</td></tr></table>
      <table><thead><tr><th>Reference line</th></tr></thead><tbody><tr><th>Budget</th></tr></tbody></table>`;
    expect(canvasReadingsMarkdown(host)).toBe(
      "| Slice | Value |\n| --- | --- |\n| A | 3 |\n\n| Reference line |\n| --- |\n| Budget |",
    );
  });

  it("draws a copied picture at the view it is given, at the size the page draws it", () => {
    const host = document.createElement("div");
    host.innerHTML = `<svg viewBox="40 40 100 50" width="200" height="100"><rect width="10" height="10"/></svg>`;
    const svg = host.querySelector("svg");
    if (!(svg instanceof SVGSVGElement)) throw new Error("expected a picture");
    expect(standaloneSvgMarkup(svg).markup).toContain('viewBox="40 40 100 50"');
    const whole = standaloneSvgMarkup(svg, "-24 -24 248 148");
    expect(whole.markup).toContain('viewBox="-24 -24 248 148"');
    expect([whole.width, whole.height]).toEqual([200, 100]);
    expect(svg.getAttribute("viewBox")).toBe("40 40 100 50");
  });

  it("claims no copy when the window offers no clipboard, and copies when it does", async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    expect(await copyCanvasText("| a |")).toBe(false);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    expect(await copyCanvasText("| a |")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("| a |");
    if (original === undefined) {
      Reflect.deleteProperty(navigator, "clipboard");
    } else {
      Object.defineProperty(navigator, "clipboard", original);
    }
  });

  it("hands the clipboard a picture still on its way, and claims no copy when it never comes", async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const originalItem = Object.getOwnPropertyDescriptor(globalThis, "ClipboardItem");
    class FakeClipboardItem {
      readonly items: Record<string, Promise<Blob>>;
      constructor(items: Record<string, Promise<Blob>>) {
        this.items = items;
      }
    }
    Object.defineProperty(globalThis, "ClipboardItem", {
      configurable: true,
      value: FakeClipboardItem,
    });
    const write = vi.fn(async (items: ReadonlyArray<FakeClipboardItem>) => {
      await items[0]?.items["image/png"];
    });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });
    try {
      const png = new Blob(["png"], { type: "image/png" });
      expect(await copyPngToClipboard(() => Promise.resolve(png))).toBe(true);
      expect(write).toHaveBeenCalledTimes(1);
      expect(await copyPngToClipboard(() => Promise.reject(new Error("No picture.")))).toBe(false);
      // With no image clipboard the picture is never asked for.
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
      const draw = vi.fn(() => Promise.resolve(png));
      expect(await copyPngToClipboard(draw)).toBe(false);
      expect(draw).not.toHaveBeenCalled();
    } finally {
      if (original === undefined) Reflect.deleteProperty(navigator, "clipboard");
      else Object.defineProperty(navigator, "clipboard", original);
      if (originalItem === undefined) Reflect.deleteProperty(globalThis, "ClipboardItem");
      else Object.defineProperty(globalThis, "ClipboardItem", originalItem);
    }
  });
});
