import { resolve } from "node:path";
import type { Page } from "playwright-core";
import { expect } from "vitest";

export async function verifyDisplayMasking(page: Page, artifacts: string) {
  await page.reload();
  await page.waitForSelector("html[data-visual-ready='true']");
  await page.addScriptTag({
    type: "module",
    url: "/src/visualCheck/displayMasking.browser.test-support.tsx",
  });
  await page.waitForFunction(() => typeof window.showDisplayMask === "function");
  const probe = page.locator("[data-mask-probe]");
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const surface of ["history", "usage", "terminal", "ssh"] as const) {
      for (const state of ["original", "masked", "restored"]) {
        const masked = state === "masked";
        await page.evaluate(({ surface, masked }) => window.showDisplayMask(surface, masked), {
          surface,
          masked,
        });
        if (surface === "history") {
          if (state === "original") await probe.locator(".imported-history__summary").click();
          const body = probe.locator(".imported-history__text");
          await body.waitFor();
          await expect.poll(() => body.innerText()).toContain(masked ? "••••" : "192.0.2.12");
          await probe.locator(".create-from__row").waitFor();
          if (masked)
            expect(await probe.innerHTML()).not.toMatch(
              /mira@|build\.test|privateuser|192\.0\.2\.12/,
            );
        } else if (surface === "usage") {
          if (masked) {
            await probe.getByText("Costs hidden", { exact: true }).waitFor();
            expect(await probe.textContent()).not.toContain("$");
            expect(await probe.innerHTML()).not.toMatch(/\$20\.90|\$11\.80|\$9\.10|Cost source/);
            expect(await probe.locator('[aria-label^="Cost by provider"]').count()).toBe(0);
            await page.getByText(/Costs are in USD/).waitFor({ state: "detached" });
          } else {
            await probe.getByRole("heading", { name: "$20.90", exact: true }).waitFor();
            if (state === "original") {
              await probe.getByRole("button", { name: "About these costs" }).press("Enter");
              await page.getByText(/Costs are in USD/).waitFor();
            }
          }
        } else if (surface === "terminal") {
          await probe.locator(".xterm-screen").waitFor();
          await expect
            .poll(() => probe.innerHTML())
            .toSatisfy((html: string) => html.includes("privateuser") !== masked);
          if (masked) {
            const rows = probe.locator(".xterm-rows");
            await expect.poll(() => rows.textContent()).toContain("Contact: ••••");
            await page.evaluate(() => window.appendDisplayOutput("Live: alice@"));
            await page.evaluate(() =>
              window.appendDisplayOutput("\x1b[34mexample.test\x1b[0m done\r\n"),
            );
            await expect.poll(() => rows.textContent()).toContain("done");
            expect(await rows.textContent()).not.toMatch(/alice|example\.test/);
            expect(await rows.textContent()).not.toMatch(/mira|build\.test/);
            expect(await probe.locator(".xterm-screen canvas").count()).toBe(0);
          }
        } else {
          const dialog = page.getByRole("dialog");
          await dialog.waitFor();
          if (masked) {
            await dialog
              .getByText(/Review the SSH login and the remote computer’s identity/)
              .waitFor();
            expect(await dialog.getByRole("button", { name: "Reuse running Octant" }).count()).toBe(
              0,
            );
          } else {
            await dialog.getByRole("button", { name: "Reuse running Octant" }).waitFor();
          }
          await expect
            .poll(() => dialog.innerHTML())
            .toSatisfy((html: string) =>
              masked
                ? !/testbuilder|privateuser|remoteuser|computer-42|b{64}/.test(html)
                : html.includes("computer-42"),
            );
        }
        await page.screenshot({
          path: resolve(artifacts, `display-${surface}-${state}-${width}.png`),
        });
      }
    }
  }
}
