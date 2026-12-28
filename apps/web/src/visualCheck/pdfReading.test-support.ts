import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { resolve } from "node:path";
import type { Page } from "playwright-core";
import { expect } from "vitest";

/** Measure the real page and selectable layer, apart from the compared pictures. */
export async function verifyPdfReading(page: Page, artifacts: string) {
  for (const scheme of ["light", "dark"]) {
    const url = new URL(page.url());
    url.searchParams.set("scheme", scheme);
    await page.goto(url.href);
    await page.waitForSelector("html[data-visual-ready='true']");
    await page.addScriptTag({
      type: "module",
      url: "/src/visualCheck/pdfReading.browser.test-support.tsx",
    });
    await page.waitForFunction(() => typeof window.showPdf === "function");
    const probe = page.locator("[data-pdf-probe]");
    for (const mode of [THREAD_ROUTE.folder, THREAD_ROUTE.checkout] as const) {
      const width = mode === THREAD_ROUTE.folder ? 390 : 1080;
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate((mode) => window.showPdf(mode), mode);
      const first = probe.getByRole("document", { name: "Page 1 of 3" });
      const line = first.locator(".preview-pdf__text span").first();
      await line.waitFor();
      const sheet = first.locator("canvas");
      const fit = await sheet.evaluate((el: HTMLCanvasElement) => {
        // The fixture paints a blue rectangle below the first line.
        const pixel = el.getContext("2d")?.getImageData(el.width / 2, el.height / 3, 1, 1).data;
        if (!pixel || (pixel[2] ?? 0) <= (pixel[0] ?? 0)) throw Error("Missing PDF page drawing");
        return el.getBoundingClientRect().width;
      });
      expect(fit).toBeGreaterThan(width - 80);
      expect(fit).toBeLessThanOrEqual(width);
      expect(await probe.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(width);
      expect(await line.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThan(
        fit / 4,
      );
      await line.selectText();
      expect(await page.evaluate(() => window.getSelection()?.toString())).toContain(
        "the editor spec",
      );
      await page.screenshot({ path: resolve(artifacts, `pdf-${mode}-${scheme}-selection.png`) });
      const original = await line.elementHandle();
      await probe.getByRole("button", { name: "Refresh preview" }).click();
      await original.waitForElementState("hidden");
      await line.waitFor();
      expect(await page.evaluate(() => window.getSelection()?.toString())).toContain(
        "the editor spec",
      );
      await probe.getByRole("button", { name: "Zoom in" }).click();
      await expect
        .poll(() => sheet.evaluate((el) => el.getBoundingClientRect().width))
        .toBeGreaterThan(fit * 1.2);
      await first.press("ArrowRight");
      const second = probe.getByRole("document", { name: "Page 2 of 3" });
      await second.getByText("Page two: focus and selection").waitFor();
      await probe.getByRole("button", { name: "Fit to width" }).click();
      await expect
        .poll(() => second.locator("canvas").evaluate((el) => el.getBoundingClientRect().width))
        .toBeCloseTo(fit, 0);
      expect(await probe.locator("canvas").count()).toBe(1);
      await page.screenshot({ path: resolve(artifacts, `pdf-${mode}-${scheme}-fit.png`) });
    }
  }
}
