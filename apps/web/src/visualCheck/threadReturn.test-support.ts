import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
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
    const reply = probe.locator(".thread-rich-text");
    for (const state of ["original", "masked", "restored"]) {
      const masked = state === "masked";
      await page.evaluate((enabled) => window.maskTranscriptReply(enabled), masked);
      const expected = masked ? "•••• at ••••" : "ops@builder at $12.50";
      await reply.getByText("Review", { exact: true }).waitFor();
      await expect.poll(() => reply.innerText()).toBe(`Review the report for ${expected}/hr.`);
      expect(await reply.getByRole("link").count()).toBe(masked ? 0 : 1);
      if (masked) expect(await reply.innerHTML()).not.toMatch(/hidden\.test|ops@|ild|12|50/);
      expect(await reply.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: resolve(artifacts, `transcript-${state}-${width}.png`) });
    }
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
    await page.evaluate(() => window.showThreadReturn("plan"));
    await probe.getByRole("button", { name: "Gantt" }).focus();
    await page.keyboard.press("ArrowRight");
    const openPlan = probe.getByRole("button", { name: "Preview task execution" });
    await expect.poll(() => openPlan.evaluate((el) => document.activeElement === el)).toBe(true);
    await page.keyboard.press("Enter");
    const limit = probe.getByRole("combobox", { name: "Agents at once" });
    expect(await limit.textContent()).toBe("3");
    await page.keyboard.press("Tab");
    const hasFocus = () => limit.evaluate((el) => document.activeElement === el);
    expect(await hasFocus()).toBe(true);
    const summary = probe.getByRole("status");
    for (const [key, count] of [
      ["Home", "1"],
      ["End", "8"],
    ] as const) {
      await page.keyboard.press("Enter");
      // The popup mounts before the select transfers keyboard focus. Sending
      // End or Enter during that transition can reselect the previous limit.
      const focused = page.locator(":focus");
      await page.getByRole("option", { selected: true }).and(focused).waitFor();
      await page.keyboard.press(key);
      await page.getByRole("option", { name: count, exact: true }).and(focused).waitFor();
      await page.keyboard.press("Enter");
      await page.getByRole("listbox").waitFor({ state: "hidden" });
      await expect.poll(hasFocus).toBe(true);
      expect(await limit.textContent()).toBe(count);
      expect(await summary.textContent()).toBe(
        count === "1"
          ? "2 ready · 1 could start · 1 would queue · 1 waiting on prerequisites"
          : "2 ready · 2 could start together · 1 waiting on prerequisites",
      );
      expect(await probe.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      if (count === "1")
        await page.screenshot({
          path: resolve(artifacts, `plan-queue-${width}.png`),
          animations: "disabled",
        });
    }
    await page.evaluate(() => window.showThreadReturn("comparison"));
    const comparison = probe.getByRole("region", { name: "Parallel run outcomes" });
    const mixed = comparison.getByRole("listitem", { name: "Attempt B" });
    await mixed.getByText("Committed and uncommitted").waitFor();
    expect(await mixed.innerText()).toContain("Uncommitted · Shared");
    expect(await mixed.innerText()).toContain("PreviousReleaseAndDownloadHistoryPanel.tsx");
    expect(await comparison.innerText()).toContain("Git could not verify a clean merge");
    const ready = comparison.getByRole("button", { name: "Bring it home" });
    expect(await ready.count()).toBe(1);
    await comparison.getByRole("button", { name: "Re-read" }).focus();
    await page.keyboard.press("Enter");
    expect(await probe.getAttribute("data-reviewed")).toBe(`return-${width}`);
    await page.keyboard.press("Tab");
    expect(await ready.evaluate((el) => el === document.activeElement)).toBe(true);
    expect(await probe.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(
      await comparison
        .getByRole("list")
        .evaluateAll((lists) => lists.every((list) => list.scrollWidth <= list.clientWidth + 1)),
    ).toBe(true);
    await page.screenshot({
      path: resolve(artifacts, `parallel-comparison-${width}.png`),
      animations: "disabled",
    });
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
  await verifyInterruptedFirstSend(page, artifacts);
}

/** Reload only the disposable warm-up page. Its context owns the IndexedDB data. */
async function verifyInterruptedFirstSend(page: Page, artifacts: string) {
  const load = (target: Page) =>
    target.addScriptTag({
      type: "module",
      url: "/src/visualCheck/firstSend.browser.test-support.tsx",
    });
  const read = (target = page) => target.evaluate(() => window.interruptedFirstSend.read());
  await load(page);
  const attempt = await page.evaluate(() => window.interruptedFirstSend.start());
  expect((await read()).receipts).toEqual([]);
  // A second renderer can read the shared store, but must not offer a live start.
  const peer = await page.context().newPage();
  try {
    await peer.goto(page.url(), { timeout: 60_000 });
    await peer.waitForSelector("html[data-visual-ready='true']", { timeout: 60_000 });
    await load(peer);
    expect(await read(peer)).toMatchObject({ records: 1, receipts: [], saved: 0 });
    await page.reload({ timeout: 60_000 });
    await page.waitForSelector("html[data-visual-ready='true']", { timeout: 60_000 });
    expect((await read(peer)).receipts).toMatchObject([{ ...attempt, phase: "sending" }]);
  } finally {
    await peer.close();
  }
  await load(page);
  const reopened = await read();
  expect(reopened).toMatchObject({
    receipts: [
      { ...attempt, mode: THREAD_ROUTE.checkout, hostId: "original-computer", phase: "sending" },
    ],
    hostCalls: 0,
    records: 1,
    saved: 0,
    file: { name: "notes.md", type: "text/markdown", text: "private bytes" },
  });
  await page.evaluate(() => window.interruptedFirstSend.show());
  const notice = page.getByRole("status").filter({ hasText: "Delivery is uncertain" });
  const discard = notice.getByRole("button", { name: "Discard" });
  const dialog = page.getByRole("dialog", { name: "Discard this draft?" });
  for (const width of [WIDE.width, 320]) {
    await page.setViewportSize({ width, height: WIDE.height });
    await notice.getByRole("button", { name: "Check again" }).focus();
    expect(await notice.getByRole("button", { name: "Restore draft" }).count()).toBe(0);
    await page.keyboard.press("Tab");
    expect(await discard.evaluate((el) => el === document.activeElement)).toBe(true);
    const box = await discard.boundingBox();
    if (!box) throw new Error("Missing recovery action");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: resolve(artifacts, `interrupted-first-send-${width}.png`),
      animations: "disabled",
    });
    await page.keyboard.press("Enter");
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    await expect.poll(() => cancel.evaluate((el) => el === document.activeElement)).toBe(true);
    if (width === WIDE.width) {
      await page.keyboard.press("Enter");
      await dialog.waitFor({ state: "hidden" });
      expect(await read()).toEqual(reopened);
    } else {
      await page.keyboard.press("Tab");
      expect(
        await dialog
          .getByRole("button", { name: "Discard" })
          .evaluate((el) => el === document.activeElement),
      ).toBe(true);
      await page.keyboard.press("Enter");
      await dialog.waitFor({ state: "hidden" });
      await notice.waitFor({ state: "detached" });
      expect(await read()).toEqual({
        receipts: [],
        hostCalls: 0,
        records: 0,
        saved: 0,
        file: undefined,
      });
    }
  }
}
