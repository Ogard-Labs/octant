// Bundled and started by scripts/smoke-packaged-chromium.ts, once per process.
import { strict as assert } from "node:assert";
import { readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { importCanvasHtmlPage } from "@octant/domain";
import { chromium as playwright } from "playwright-core";
import { canvasDesignPageHeaders, renderCanvasDesignPage } from "../canvas/canvasDesignPage";
import { budgetVisualHtml } from "../canvas/htmlVisualFixture.test-support";
import { createPlaywrightCanvasPreviewRenderer } from "../canvas/canvasPreviewRenderer";
import { createHostChromium, playwrightShell } from "./hostChromium";

const mode = process.argv[2];
assert.ok(mode === "fresh" || mode === "restart");
const driver = playwrightShell();
assert.ok(driver, "The staged browser driver could not find its pinned Chromium shell");
assert.equal(driver.cli, resolve(import.meta.dirname, "../node_modules/playwright-core/cli.js"));
assert.equal(driver.cache, join(process.cwd(), "browsers"));

// Even on a runner with Chrome installed, the only possible browser here is
// the one provisioned by Octant in this smoke's private Playwright cache.
const chromium = createHostChromium({ candidates: [], shell: playwrightShell });
const renderer = createPlaywrightCanvasPreviewRenderer({ chromium, webAssetsPath: "." });
assert.equal(await renderer.available(), true);
if (mode === "fresh") {
  assert.deepEqual(await readdir(driver.cache), [], "Capability checks must leave the cache empty");
} else {
  assert.equal(process.env.OCTANT_BROWSER_DOWNLOAD, "0");
  assert.equal(await chromium.resolve(), driver.executable, "Restart must reuse the pinned shell");
}

const preview = await renderer.previewStandaloneHtml?.({
  html: '<output>Ready</output><script>console.log("Preview", innerWidth)</script>',
  appearance: "light",
  width: 390,
});
if (preview?.kind !== "rendered") {
  const reason = preview?.kind === "unavailable" ? preview.reason : "missing preview";
  throw new Error(`Failed to render the ${mode} preview (${reason}).`);
}
assert.ok(preview.consoleOutput.includes("log: Preview 390"));
assert.equal(Buffer.from(preview.pngs[0] ?? []).readUInt32BE(16), 390);
assert.equal(await chromium.resolve(), driver.executable);
console.log(`Passed ${mode} preview using the staged driver and its pinned shell.`);

if (mode === "restart") {
  const source = importCanvasHtmlPage(budgetVisualHtml, {
    blockId: "inline-visual",
    theme: "workspace",
  });
  assert.equal(source.status, "imported");
  const html = renderCanvasDesignPage(source.block, "page", []);
  const browser = await playwright.launch({ executablePath: driver.executable, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const url = "https://visual.example.test/inline";
    await page.route("**/*", (route) =>
      route.request().url() === url
        ? route.fulfill({
            headers: canvasDesignPageHeaders("text/html; charset=utf-8"),
            body: html,
          })
        : route.abort(),
    );
    await page.goto(url);
    assert.equal(await page.textContent("#total"), "60");
    await page.getByRole("button", { name: "Add 15" }).click();
    await page.setViewportSize({ width: 1024, height: 720 });
    assert.equal(await page.textContent("#total"), "75");
    console.log("Passed inline control and resize after restart.");
  } finally {
    await browser.close();
  }
}
