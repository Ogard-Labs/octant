import { resolve } from "node:path";
import type { Page } from "playwright-core";
import { expect } from "vitest";

// Check what can actually be clicked. A mounted cell can still be obscured
// by a sticky header, another pane, or the edge of the scrolling panel.
async function reachable(page: Page, coordinate: string) {
  await page.waitForFunction((coordinate) => {
    const cell = document.activeElement;
    if (cell?.getAttribute("data-cell-coord") !== coordinate) return false;
    const { x, y, width, height } = cell.getBoundingClientRect();
    return (
      document.elementFromPoint(x + 2, y + 2) === cell &&
      document.elementFromPoint(x + width - 2, y + height - 2) === cell
    );
  }, coordinate);
}

export async function verifyWorkbookReading(page: Page, artifacts: string) {
  for (const scheme of ["light", "dark"]) {
    const url = new URL(page.url());
    url.searchParams.set("scheme", scheme);
    await page.goto(url.href);
    await page.waitForSelector("html[data-visual-ready='true']");
    await page.addScriptTag({
      type: "module",
      url: "/src/visualCheck/workbookReading.browser.test-support.tsx",
    });
    await page.waitForFunction(() => typeof window.showWorkbook === "function");
    const probe = page.locator("[data-workbook-probe]");
    for (const mode of ["work", "code"] as const) {
      const width = mode === "work" ? 390 : 1080;
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate((mode) => window.showWorkbook(mode), mode);
      const grid = probe.getByRole("grid", { name: mode === "work" ? "Costs" : "Forecast" });
      const corner = grid.locator('[data-cell-coord="0:0"][data-frozen-row][data-frozen-column]');
      await corner.click();
      await page.keyboard.press("Control+End");
      await reachable(page, "599:25");
      const panel = probe.getByRole("tabpanel");
      expect(await panel.evaluate((el) => el.scrollTop > 1000 && el.scrollLeft > 0)).toBe(true);
      expect(await grid.locator("tr").count()).toBeLessThan(80);
      expect(await grid.locator('[tabindex="0"]').count()).toBe(1);
      expect(await probe.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(width);
      // The row number and column letter must stay aligned with the corner.
      const aligned = await corner.evaluate((cell) => {
        const row = cell.parentElement?.querySelector("th");
        const column = cell.closest("table")?.querySelector("thead th:nth-child(2)");
        if (!row || !column) return false;
        const rect = cell.getBoundingClientRect();
        return (
          [cell, row, column].every((node) => {
            const { x, y, width, height } = node.getBoundingClientRect();
            return document.elementFromPoint(x + width / 2, y + height / 2) === node;
          }) &&
          Math.abs(rect.x - row.getBoundingClientRect().right) < 1 &&
          Math.abs(rect.y - column.getBoundingClientRect().bottom) < 1
        );
      });
      expect(aligned).toBe(true);
      await page.screenshot({ path: resolve(artifacts, `workbook-${mode}-${scheme}-frozen.png`) });
      await page.keyboard.press("Home");
      await reachable(page, "599:0");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await reachable(page, "599:2");
      await probe.getByRole("button", { name: "Refresh preview" }).click();
      await probe.getByText("Cached result 3", { exact: true }).waitFor();
      await reachable(page, "599:2");
      expect(await grid.locator('td[data-frozen-row][data-cell-coord="1:0"]').count()).toBe(0);
      await corner.click();
      await page.keyboard.press("ArrowDown");
      await reachable(page, "1:0");
      await page.keyboard.press("ArrowRight");
      await reachable(page, "1:1");
    }
  }
}
