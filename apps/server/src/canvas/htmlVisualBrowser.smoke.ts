// Run with bun apps/server/src/canvas/htmlVisualBrowser.smoke.ts.
// Only local fixtures are used, including the approved preview asset.
import { strict as assert } from "node:assert";
import { importCanvasHtmlPage } from "@octant/domain";
import { createPlaywrightCanvasPreviewRenderer } from "./canvasPreviewRenderer";
import { publishedVisualText } from "./htmlVisualPreview";

const renderer = createPlaywrightCanvasPreviewRenderer({ webAssetsPath: "." });
const chart = "https://cdn.example.org/chart.js";
const input = {
  html: `<div>Chart</div><script src="${chart}"></script><script src="https://other.example.org/other.js"></script>`,
  appearance: "dark" as const,
  width: 390,
};
const preview = await renderer.previewStandaloneHtml?.({
  ...input,
  publicAssets: new Map([
    [
      chart,
      {
        contentType: "text/javascript",
        bytes: new TextEncoder().encode("console.log('Loaded chart')"),
      },
    ],
  ]),
});
assert.ok(preview?.kind === "rendered", "Set OCTANT_BROWSER_EXECUTABLE to a Chromium executable.");
assert.ok(
  preview.consoleOutput.includes("log: Loaded chart"),
  JSON.stringify(preview.consoleOutput),
);
assert.ok(preview.png.byteLength > 100);
const offline = await renderer.previewStandaloneHtml?.(input);
assert.ok(offline?.kind === "rendered" && !offline.consoleOutput.includes("log: Loaded chart"));
const source = importCanvasHtmlPage(
  '<h2>Budget</h2><div hidden>Private draft</div><output id="total"></output>' +
    '<script>document.querySelector("#total").textContent = "Monthly " + (15 * 4)</script>',
  { blockId: "inline-visual", theme: "workspace" },
);
assert.equal(source.status, "imported");
const text = await publishedVisualText(renderer, source.block);
assert.match(text ?? "", /Monthly 60/);
assert.doesNotMatch(text ?? "", /Private draft|querySelector/);
console.log(
  "Passed mobile-width rendering, approved preview assets, offline isolation and visible text at publication.",
);
