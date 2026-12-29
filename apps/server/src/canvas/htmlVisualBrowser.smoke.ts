// Run with bun apps/server/src/canvas/htmlVisualBrowser.smoke.ts.
// Only local fixtures are used, including the approved preview asset.
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { strict as assert } from "node:assert";
import { importCanvasHtmlPage } from "@octant/domain";
import { DEFAULT_BROWSER_EXECUTABLE_CANDIDATES, createHostChromium } from "../browser/hostChromium";
import { CanvasNetworkProxy } from "./canvasNetworkProxy";
import { createPlaywrightCanvasPreviewRenderer } from "./canvasPreviewRenderer";
import { exerciseSavedSlider } from "./savedVisualInteraction.test-support";
import { reopenSavedVisual } from "./savedVisual.test-support";
import { previewHtmlForThread, publishedVisualText } from "./htmlVisualPreview";

const chromium = createHostChromium({ candidates: DEFAULT_BROWSER_EXECUTABLE_CANDIDATES });
const renderer = createPlaywrightCanvasPreviewRenderer({ webAssetsPath: ".", chromium });
const executable = await chromium.resolve();
assert.ok(executable, "Set OCTANT_BROWSER_EXECUTABLE to a Chromium executable.");
const chart = "https://cdn.example.org/chart.js";
const html = `<div>Chart</div><script src="${chart}"></script>
  <script src="https://other.example.org/other.js"></script>
  <script>console.log(innerWidth, matchMedia("(prefers-color-scheme: dark)").matches)</script>`;
const requests: string[] = [];
const preview = previewHtmlForThread({
  threadId: "11111111-1111-4111-8111-111111111111",
  renderer,
  allowed: () => true,
  ask: async (detail) => {
    assert.equal(detail, chart);
    requests.push("ask");
    return requests.length === 1 ? "denied" : "approved";
  },
  network: new CanvasNetworkProxy({
    reserved: () => ({ addresses: [], hosts: [] }),
    resolveAll: async (hostname) => {
      requests.push(hostname);
      return ["93.184.216.34"];
    },
    connect: async (url) => {
      requests.push(url.href);
      return new Response("console.log('Loaded chart')", {
        headers: { "Content-Type": "text/javascript" },
      });
    },
  }),
});

const mobile = { html, appearance: "dark" as const, width: 390, publicAssets: [chart] };
assert.equal((await preview(mobile)).status, "unavailable");
assert.deepEqual(requests, ["ask"]);
const approved = await preview(mobile);
assert.equal(approved.status, "previewed");
assert.ok(approved.consoleOutput?.includes("log: Loaded chart"));
assert.ok(approved.consoleOutput?.includes("log: 390 true"));
// The PNG's IHDR width starts at byte 16. Check the screenshot as well as the CSS viewport.
const [picture] = approved.images ?? [];
assert.ok(picture);
assert.equal(Buffer.from(picture.data, "base64").readUInt32BE(16), 390);
assert.equal(approved.warnings, undefined);

// The next preview must not inherit the permission or the approved bytes.
const offline = await preview({ html, appearance: "light", width: 728 });
assert.equal(offline.status, "previewed");
assert.ok(offline.consoleOutput?.includes("log: 728 false"));
assert.ok(!offline.consoleOutput?.includes("log: Loaded chart"));
assert.deepEqual(requests, ["ask", "ask", "cdn.example.org", chart]);

// A long report reaches the agent whole, in pictures it can read.
const report = await preview({
  html: '<div style="height:9000px"></div><p>Last row</p>',
  appearance: "dark",
  width: 728,
});
assert.equal(report.status, "previewed");
assert.ok(report.contentHeight > 9_000 && report.contentHeight < 9_200);
const heights = (report.images ?? []).map((page) =>
  Buffer.from(page.data, "base64").readUInt32BE(20),
);
assert.deepEqual(heights.slice(0, 2), [4_096, 4_096]);
assert.equal(
  heights.reduce((sum, height) => sum + height, 0),
  report.contentHeight,
);

const source = importCanvasHtmlPage(
  '<h2>Budget</h2><div hidden>Private draft</div><output id="total"></output>' +
    '<input id="seats" type="range" min="1" max="20" value="4">' +
    '<script>const seats = document.querySelector("#seats");' +
    'seats.oninput = () => document.querySelector("#total").textContent = "Monthly " + (15 * seats.value);' +
    "seats.oninput();</script>",
  { blockId: "inline-visual", theme: "workspace" },
);
assert.equal(source.status, "imported");
const text = await publishedVisualText(renderer, source.block);
assert.match(text ?? "", /Monthly 60/);
assert.doesNotMatch(text ?? "", /Private draft|querySelector/);
// The number exists only after script execution. Its search hit must still
// open the correct turn after the browser and the first store have let go.
assert.ok(text);
for (const mode of [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout] as const) {
  const reopened = await reopenSavedVisual(mode, "Monthly 60", async (publish) => {
    publish("Budget", source.block, text);
  });
  assert.match((await publishedVisualText(renderer, reopened)) ?? "", /Monthly 60/);
  await exerciseSavedSlider(reopened, executable);
}
console.log(
  "Passed saved slider interaction across Chat, Work and Code, viewport and theme retention, Stop, a whole long report, asset refusal and approval, offline isolation and visible text at publication.",
);
