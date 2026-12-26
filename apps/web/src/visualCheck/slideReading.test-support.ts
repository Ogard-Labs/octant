import { resolve } from "node:path";
import type { Page } from "playwright-core";
import { expect } from "vitest";

export async function verifySlideReading(page: Page, artifacts: string) {
  for (const mode of ["work", "code"] as const) {
    const url = new URL(page.url());
    url.searchParams.set("scheme", mode === "work" ? "light" : "dark");
    await page.setViewportSize({ width: mode === "work" ? 390 : 1080, height: 800 });
    await page.goto(url.href);
    await page.waitForSelector("html[data-visual-ready='true']");
    await page.addScriptTag({
      type: "module",
      url: "/src/visualCheck/slideReading.browser.test-support.tsx",
    });
    await page.waitForFunction(() => typeof window.showSlideBoxes === "function");
    await page.evaluate((mode) => window.showSlideBoxes(mode), mode);
    await page.getByRole("button", { name: "Edit slide 1" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit slide 1" });
    const menu = dialog.getByRole("combobox", { name: "Slide text" });
    await menu.click();
    await page.getByRole("option", { name: "Text box 2, line 1" }).click();
    expect(await menu.textContent()).toContain("Text box 2, line 1");
    const proposal = dialog.getByRole("textbox", { name: "Proposed change" });
    expect(await proposal.inputValue()).toBe("Draft");
    await proposal.fill("Approved for review");
    expect(await dialog.getByRole("button", { name: "Save" }).isEnabled()).toBe(true);
    expect(
      await dialog.evaluate(
        (el) => el.scrollWidth <= el.clientWidth && el.clientWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({ path: resolve(artifacts, `slide-text-box-${mode}.png`) });
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "hidden" });
    await page
      .getByRole("region", { name: "Speaker notes" })
      .getByText("Review on Friday")
      .waitFor();
  }
}
