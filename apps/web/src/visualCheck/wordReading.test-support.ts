import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { resolve } from "node:path";
import type { Page } from "playwright-core";
import { expect } from "vitest";

export async function verifyWordReading(page: Page, artifacts: string) {
  for (const scheme of ["light", "dark"]) {
    const url = new URL(page.url());
    url.searchParams.set("scheme", scheme);
    await page.goto(url.href);
    await page.waitForSelector("html[data-visual-ready='true']");
    await page.addScriptTag({
      type: "module",
      url: "/src/visualCheck/wordReading.browser.test-support.tsx",
    });
    await page.waitForFunction(() => typeof window.showWordLists === "function");
    const probe = page.locator("[data-word-probe]");
    for (const mode of [THREAD_ROUTE.folder, THREAD_ROUTE.checkout] as const) {
      const width = mode === THREAD_ROUTE.folder ? 390 : 1080;
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate((mode) => window.showWordLists(mode), mode);
      // Only the dock's completed read has a composer and a selectable article.
      const article = probe.getByRole("article", {
        name: mode === THREAD_ROUTE.folder ? "Document paragraphs" : "",
        exact: true,
      });
      await article.getByText("Case reference").waitFor();
      const markers = await article.getByRole("listitem").evaluateAll((items) =>
        items.map((item) => {
          const text = item.querySelector("[data-paragraph]")?.getBoundingClientRect();
          const box = item.getBoundingClientRect();
          return {
            format: getComputedStyle(item).listStyleType,
            value: item.getAttribute("value"),
            x: box.left,
            // An inside marker must occupy space even after the global list reset.
            visible: !!text && text.left > box.left && text.right <= innerWidth && box.left >= 0,
          };
        }),
      );
      expect(markers.map(({ value }) => value)).toEqual([
        "4",
        "2",
        "5",
        "6",
        "1",
        "12",
        null,
        "123456789",
      ]);
      expect(markers.map(({ format }) => format)).toEqual([
        "decimal",
        "lower-alpha",
        "decimal",
        "decimal",
        "upper-roman",
        "lower-roman",
        "disc",
        "decimal",
      ]);
      expect(markers.every(({ visible }) => visible)).toBe(true);
      expect(markers[1]?.x).toBeGreaterThan(markers[0]?.x ?? 0);
      expect(markers[5]?.x).toBeGreaterThan(markers[1]?.x ?? 0);
      expect(await probe.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(width);
      if (mode === THREAD_ROUTE.folder) {
        await article.getByText("Pause for questions.").click();
        await article.press("ArrowDown");
        await probe.getByRole("button", { name: "Quote paragraph 5" }).waitFor();
        expect(await article.getByText("Agree on owners").getAttribute("data-selected")).toBe(
          "true",
        );
      }
      await page.screenshot({ path: resolve(artifacts, `word-lists-${mode}-${scheme}.png`) });
    }
  }
}
