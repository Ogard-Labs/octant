import { resolve } from "node:path";
import type { Page } from "playwright-core";
import { expect } from "vitest";
import { WIDE } from "./sceneList";

/** Real row measurement, focus, and wrapping in a desktop window and narrow split. */
export async function verifyThreadReturn(page: Page, artifacts: string) {
  await page.addScriptTag({
    type: "module",
    url: "/src/visualCheck/threadReturn.browser.test-support.tsx",
  });
  await page.waitForFunction(() => typeof window.showThreadReturn === "function");
  const probe = page.locator("[data-return-probe]");
  const scroll = probe.locator("[data-transcript-window]");
  const atEnd = () => scroll.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  for (const width of [WIDE.width, 320]) {
    await page.setViewportSize({ width, height: WIDE.height });
    await page.evaluate(() => window.showThreadReturn("read"));
    await probe.locator('[data-line="79"]').waitFor();
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await expect.poll(atEnd).toBeLessThan(2);
    await page.evaluate(() => window.showThreadReturn("review"));
    await probe.getByRole("table", { name: "Diff for main.ts" }).waitFor();
    const full = probe.getByRole("button", { name: "Full review" });
    const box = await full.boundingBox();
    if (!box) throw Error("Missing Full review control");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await full.focus();
    await page.screenshot({ path: resolve(artifacts, `message-review-${width}.png`) });
    await page.keyboard.press("Enter");
    expect(await probe.getAttribute("data-full-review")).toBe(`return-${width}`);
    await page.evaluate(() => window.showThreadReturn("return"));
    const jump = probe.getByRole("button", { name: "Jump to latest" });
    await jump.waitFor();
    const unseen = probe.locator('[data-line="80"]');
    await expect
      .poll(() =>
        unseen.evaluate((el) => {
          const top = el.getBoundingClientRect().top;
          return top >= 0 && top < 48;
        }),
      )
      .toBe(true);
    await jump.focus();
    await page.screenshot({ path: resolve(artifacts, `thread-return-${width}.png`) });
    await page.keyboard.press("Enter");
    await expect.poll(atEnd).toBeLessThan(2);
    await page.evaluate(() => window.showThreadReturn("conflicts"));
    const warning = probe.getByRole("status", { name: "Branch conflicts" });
    await warning.waitFor();
    expect(await warning.getByRole("button").count()).toBe(1);
    expect(await warning.innerText()).toContain("PreviousReleaseAndDownloadHistoryPanel.tsx");
    expect(await warning.innerText()).toContain("src/index.ts");
    const preview = warning.getByRole("button", {
      name: "Preview branches for Review release notes and Prepare downloads",
    });
    await preview.focus();
    expect(await warning.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await probe.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({
      path: resolve(artifacts, `board-branch-conflicts-${width}.png`),
      animations: "disabled",
    });
    await page.keyboard.press("Enter");
    expect(await probe.getAttribute("data-preview-pair")).toBe(
      `return-${width} release feature/notes feature/downloads`,
    );
    await page.evaluate(() => window.showThreadReturn("snooze"));
    const dialog = page.getByRole("dialog", { name: "Snooze" });
    const request = dialog.getByRole("button", { name: /^Until checks finish GitLab !27/ });
    await request.waitFor();
    await expect
      .poll(() =>
        dialog
          .getByRole("group", { name: "Snooze until" })
          .evaluate((el) => el.firstElementChild === document.activeElement),
      )
      .toBe(true);
    await dialog.getByRole("button", { name: "Custom…" }).focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    expect(await request.evaluate((el) => el === document.activeElement)).toBe(true);
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({
      path: resolve(artifacts, `snooze-checks-${width}.png`),
      animations: "disabled",
    });
    await page.keyboard.press("Enter");
    expect(await probe.getAttribute("data-check-wait")).toBe(`return-${width}-gitlab-27-4`);
    await dialog.waitFor({ state: "hidden" });
  }
}
