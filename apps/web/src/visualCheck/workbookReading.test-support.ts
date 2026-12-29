import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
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
    for (const mode of [THREAD_ROUTE.folder, THREAD_ROUTE.checkout] as const) {
      const width = mode === THREAD_ROUTE.folder ? 390 : 1080;
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate((mode) => window.showWorkbook(mode), mode);
      const grid = probe.getByRole("grid", {
        name: mode === THREAD_ROUTE.folder ? "Costs" : "Forecast",
      });
      const corner = grid.locator('[data-cell-coord="0:0"][data-frozen-row][data-frozen-column]');
      await corner.click();
      expect(await corner.getAttribute("rowspan")).toBe("2");
      expect(await corner.getAttribute("colspan")).toBe(mode === THREAD_ROUTE.folder ? "1" : "2");
      await page.keyboard.press("ArrowDown");
      await reachable(page, "2:0");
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
      await corner.click({ modifiers: ["Shift"] });
      await reachable(page, "0:0");
      await probe.getByText("A1:Z600", { exact: true }).waitFor();
      if (mode === THREAD_ROUTE.folder) {
        await probe.getByText(/Range too large to quote/).waitFor();
        expect(await probe.getByRole("button", { name: /^Quote / }).count()).toBe(0);
      }
      expect(await grid.locator("tr").count()).toBeLessThan(80);
      await page.keyboard.press("Control+End");
      await reachable(page, "599:25");
      await page.keyboard.press("Home");
      await reachable(page, "599:0");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      await reachable(page, "599:2");
      await probe.getByRole("button", { name: "Refresh preview" }).click();
      await probe.getByText("Cached result 3", { exact: true }).waitFor();
      await reachable(page, "599:2");
      expect(await grid.locator('td[data-frozen-row][data-cell-coord="1:0"]').count()).toBe(0);
      expect(await corner.getAttribute("rowspan")).toBeNull();
      // The next span starts in the first chunk and ends in the second.
      await panel.evaluate((el) => {
        const height = el.querySelector("thead tr")?.getBoundingClientRect().height ?? 0;
        el.scrollTo(0, height * 496);
      });
      await grid.getByRole("gridcell", { name: "C500", exact: true }).click();
      await reachable(page, "499:2");
      await probe.getByRole("region", { name: "Cell C500:D502 contents" }).waitFor();
      expect(await grid.locator('[data-cell-coord="501:3"]').count()).toBe(0);
      const merged = grid.locator('[data-cell-coord="499:2"]');
      expect(
        await merged.evaluate((cell) => {
          const after = cell.closest("table")?.querySelector('[data-cell-coord="502:4"]');
          if (!after) return false;
          const { right, bottom } = cell.getBoundingClientRect();
          const { left, top } = after.getBoundingClientRect();
          return Math.abs(right - left) < 1 && Math.abs(bottom - top) < 1;
        }),
      ).toBe(true);
      await page.screenshot({ path: resolve(artifacts, `workbook-${mode}-${scheme}-merged.png`) });
      await page.keyboard.press("ArrowDown");
      await reachable(page, "502:2");
      await page.keyboard.press("ArrowUp");
      await reachable(page, "499:2");
      await page.keyboard.press("ArrowRight");
      await reachable(page, "499:4");
      await corner.click();
      await page.keyboard.press("ArrowDown");
      await reachable(page, "1:0");
      await page.keyboard.press("ArrowRight");
      await reachable(page, "1:1");
      await probe.getByRole("tab", { name: "Rates" }).click();
      await probe.getByRole("gridcell", { name: "35%", exact: true }).click();
      await page.keyboard.press("ArrowRight");
      await reachable(page, "0:1");
      const cached = probe.getByRole("gridcell", { name: "-12.50%", exact: true });
      expect(await cached.getAttribute("aria-description")).toContain("may be out of date");
      expect(await probe.getByRole("region", { name: "Cell B1 contents" }).textContent()).toBe(
        "=-1/8Cached result -12.50%",
      );
      await page.screenshot({
        path: resolve(artifacts, `workbook-percentages-${mode}-${scheme}.png`),
      });
      await page.keyboard.press("ArrowRight");
      await reachable(page, "0:2");
      const rates = probe.getByRole("grid", { name: "Rates" });
      expect(await rates.locator("td.num").allTextContents()).toEqual([
        "35%",
        "-12.50%",
        "1,234.57",
        "2,469.13",
      ]);
      expect(
        await rates
          .getByRole("row")
          .nth(1)
          .getByRole("gridcell")
          .evaluateAll((cells) =>
            cells.map((cell) => getComputedStyle(cell).textAlign === "right"),
          ),
      ).toEqual([true, true, true, false, true]);
      expect(await probe.getByRole("region", { name: "Cell C1 contents" }).textContent()).toBe(
        "1,234.57",
      );
      if (mode === THREAD_ROUTE.folder) {
        await probe.getByRole("button", { name: "Edit C1" }).click();
        const editor = page.getByRole("dialog", { name: "Edit C1 on sheet 2" });
        expect(await editor.getByRole("textbox", { name: "Proposed change" }).inputValue()).toBe(
          "1234.567",
        );
        await editor.getByRole("button", { name: "Cancel" }).click();
        await editor.waitFor({ state: "hidden" });
      }
      await cached.click();
      await page.keyboard.press("ArrowLeft");
      await reachable(page, "0:0");
      expect(await probe.getByRole("region", { name: "Cell A1 contents" }).textContent()).toBe(
        "35%",
      );
      const edit = probe.getByRole("button", { name: "Edit A1" });
      if (mode === THREAD_ROUTE.folder) {
        await edit.click();
        const dialog = page.getByRole("dialog", { name: "Edit A1 on sheet 2" });
        const field = dialog.getByRole("textbox", { name: "Proposed change" });
        expect(await field.inputValue()).toBe("0.35");
        await field.fill("0.36");
        expect(await dialog.getByRole("button", { name: "Save", exact: true }).isEnabled()).toBe(
          true,
        );
        expect(
          await dialog.evaluate(
            (el) => el.scrollWidth <= el.clientWidth && el.clientWidth <= innerWidth,
          ),
        ).toBe(true);
        await page.screenshot({ path: resolve(artifacts, `workbook-edit-${scheme}.png`) });
        await dialog.getByRole("button", { name: "Cancel" }).click();
        await dialog.waitFor({ state: "hidden" });
      } else {
        expect(await edit.count()).toBe(0);
      }
      if (mode === THREAD_ROUTE.checkout) {
        // The full preview has no composer. Open Document for the same checkout.
        expect(await probe.getByRole("button", { name: /^Quote / }).count()).toBe(0);
        await page.evaluate((mode) => window.showWorkbook(mode, true), mode);
        await probe.getByRole("button", { name: "Quote A1:B2" }).waitFor();
        await probe.getByRole("tab", { name: "Rates" }).click();
      }
      await rates.getByRole("gridcell", { name: "35%", exact: true }).click();
      await edit.waitFor();
      const budget = rates.getByRole("gridcell", { name: "Budget", exact: true });
      await budget.click({ modifiers: ["Shift"] });
      await reachable(page, "1:2");
      await page.keyboard.press("Shift+ArrowUp");
      await reachable(page, "0:2");
      await probe.getByRole("button", { name: "Quote A1:C1" }).waitFor();
      expect(await probe.getByRole("button", { name: /^Edit / }).count()).toBe(0);
      await page.keyboard.press("Shift+ArrowDown");
      await reachable(page, "1:2");
      const quote = probe.getByRole("button", { name: "Quote A1:C2" });
      await quote.waitFor();
      expect(await rates.getByRole("gridcell", { selected: true }).count()).toBe(6);
      expect(await rates.locator('[tabindex="0"]').count()).toBe(1);
      expect(await cached.evaluate((cell) => getComputedStyle(cell).textAlign)).toBe("right");
      expect(
        await budget.evaluate((cell) => {
          const adjacent = cell.nextElementSibling;
          return (
            adjacent &&
            getComputedStyle(cell).backgroundColor !== getComputedStyle(adjacent).backgroundColor
          );
        }),
      ).toBe(true);
      expect(await probe.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: resolve(artifacts, `workbook-range-${mode}-${scheme}.png`) });
      await quote.click();
      await probe.getByText("Added to draft.", { exact: true }).waitFor();
      const draft = await page.evaluate(() => window.workbookDraft);
      expect(draft).toContain(mode + " draft\n\nQuoted from sheet 2, A1:C2 (Rates)");
      expect(draft).toContain(
        '35%\t"=-1/8\nCached result (may be stale): -12.50%"\t1,234.57\nPlan\t\tBudget',
      );
      expect(draft).not.toContain("2,469.13");
      await verifySheetRange(page, artifacts, scheme, width);
    }
  }
}

async function verifySheetRange(page: Page, artifacts: string, scheme: string, width: number) {
  const anchor = "Budget!Z27:AE60";
  const rows = Array.from({ length: 32 }, (_, index) => index + 28);
  const formula = `=SUM(${rows.map((r) => `ROUND(AA${r}*AB${r}+AC${r},2)`).join(",")})`;
  const text = [
    "Item\tCount\tPrice\tTax\tTotal\towner@example.test",
    ...rows.map((r) => `Item ${r - 27}\t2\t10\t1\t21\t`),
    `Total\t\t\t\t${formula}\t`,
  ].join("\n");
  await page.evaluate(({ anchor, text }) => window.showSheetRange(anchor, text), { anchor, text });
  const body = page.locator("[data-workbook-probe] .cloud-document-body");
  const grid = body.getByRole("grid", { name: anchor });
  await grid.getByRole("gridcell", { name: "Z27 Item", exact: true }).click();
  await page.keyboard.press("Control+End");
  await reachable(page, "33:5");
  expect(await body.getByRole("region", { name: "Cell AE60 contents" }).textContent()).toBe(
    "Empty cell",
  );
  const panel = body.locator(".preview-viewer__body");
  expect(await panel.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await panel.evaluate((el) => el.scrollLeft > 0)).toBe(width === 390);
  await page.keyboard.press("ArrowLeft");
  await reachable(page, "33:4");
  const contents = body.getByRole("region", { name: "Cell AD60 contents" });
  expect(await contents.textContent()).toBe(formula);
  expect(
    await body.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.clientWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect(await contents.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: resolve(artifacts, `sheet-range-${width}-${scheme}.png`) });

  // Read the end of the full expression, then return to the same cell.
  await page.keyboard.press("Shift+Tab");
  expect(await contents.evaluate((el) => el === document.activeElement)).toBe(true);
  await page.keyboard.press("End");
  await expect
    .poll(() =>
      contents.evaluate(
        (el) => el.scrollTop > 0 && el.scrollHeight - el.clientHeight - el.scrollTop <= 1,
      ),
    )
    .toBe(true);
  await page.keyboard.press("Tab");
  await reachable(page, "33:4");
  await page.keyboard.press("Control+Home");
  await reachable(page, "0:0");
  expect(await body.getByRole("region", { name: "Cell Z27 contents" }).textContent()).toBe("Item");
  await page.keyboard.press("End");
  await reachable(page, "0:5");
  const owner = body.getByRole("region", { name: "Cell AE27 contents" });
  expect(await owner.textContent()).toBe("owner@example.test");
  await page.evaluate(() => window.maskSheetRange(true));
  await grid.getByRole("gridcell", { name: "AE27 ••••", exact: true }).waitFor();
  await reachable(page, "0:5");
  expect(await owner.textContent()).toBe("••••");
  expect(await body.innerHTML()).not.toContain("owner@example.test");
  await page.screenshot({ path: resolve(artifacts, `sheet-masked-${width}-${scheme}.png`) });
  await page.evaluate(() => window.maskSheetRange(false));
  await grid.getByRole("gridcell", { name: "AE27 owner@example.test", exact: true }).waitFor();
  await reachable(page, "0:5");
  expect(await owner.textContent()).toBe("owner@example.test");
  await verifySheetEditing(page, artifacts, scheme, width);
}

// A person types over a cell, in the bar and past the pane's edge, and presses
// twice on another cell. The cell under the pointer must stay where it is.
async function verifySheetEditing(page: Page, artifacts: string, scheme: string, width: number) {
  const long = "Counted by hand in the north hall, and again at the entrance";
  const rows = Array.from({ length: 8 }, (_, index) =>
    [index === 1 ? long : `Hall ${index}`, "12", "=B2*2", "2026-08-01"].join("\t"),
  );
  await page.evaluate((text) => window.showSheetRange("Halls!B2:E9", text, true), rows.join("\n"));
  const body = page.locator("[data-workbook-probe] .cloud-document-body");
  const cell = (address: string) => body.locator(`td[aria-label^="${address} "]`);
  const places = () =>
    body.evaluate((el) =>
      [...el.querySelectorAll("tbody th, thead th")].map((label) => {
        const { x, y, width } = label.getBoundingClientRect();
        return [x, y, width];
      }),
    );
  for (const address of ["B4", "E4"]) {
    await cell(address).click();
    const before = await places();
    await page.keyboard.type(long);
    expect(await places()).toEqual(before);
    if (address === "E4")
      await page.screenshot({ path: resolve(artifacts, `sheet-typing-${width}-${scheme}.png`) });
    await page.keyboard.press("Escape");
  }
  // From a cell with a long text to one with a short: both presses land on one cell.
  await cell("B3").click();
  const before = await places();
  const bar = body.getByRole("textbox", { name: "Cell B3 contents" });
  // At rest the bar fades where its text goes on.
  expect(await bar.getAttribute("data-more")).toBe(width === 390 ? "end" : null);
  await bar.click();
  await page.keyboard.type(long);
  expect(await places()).toEqual(before);
  await page.keyboard.press("Escape");
  await cell("C6").dblclick();
  const field = body.getByRole("textbox", { name: "Edit cell C6" });
  await field.waitFor();
  // Forced colours take the frame's shadow away, so an outline stands in for it.
  await page.emulateMedia({ forcedColors: "active" });
  expect(await field.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
  await page.emulateMedia({ forcedColors: null });
  await page.keyboard.press("Escape");
  expect(await body.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
}
