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
    for (const surface of [
      "history",
      "usage",
      "billing",
      "settings",
      "limits",
      "setup",
      "terminal",
      "ssh",
    ] as const) {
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
            expect(await probe.innerHTML()).not.toMatch(
              /\$20\.90|\$11\.80|\$9\.10|Cost source|costs unknown/,
            );
            expect(await probe.locator('[aria-label^="Cost by provider"]').count()).toBe(0);
            await page.getByText(/Costs are in USD/).waitFor({ state: "detached" });
          } else {
            await probe.getByRole("heading", { name: "$20.90", exact: true }).waitFor();
            if (state === "original") {
              await probe.getByRole("button", { name: "About these costs" }).press("Enter");
              await page.getByText(/Costs are in USD/).waitFor();
            }
          }
        } else if (surface === "billing") {
          const amount = probe.getByLabel("Project money ceiling in US dollars");
          if (state === "original") {
            await amount.fill("87.64");
            await probe.getByRole("button", { name: /Show context usage/ }).click();
          }
          // Keep the portal open while the underlying draft changes display.
          const meter = page.getByRole("dialog", { name: "Context and usage" });
          await meter.getByText("328", { exact: true }).waitFor();
          await expect
            .poll(() => meter.innerHTML())
            .toSatisfy((html: string) => html.includes("12.37") !== masked);
          if (masked) {
            expect(await probe.innerHTML()).not.toContain("87.64");
            expect(
              await probe.evaluate((el) =>
                Array.from(el.querySelectorAll("input"), (field) => field.value),
              ),
            ).not.toContain("87.64");
          } else {
            expect(await amount.inputValue()).toBe("87.64");
          }
        } else if (surface === "settings") {
          const cap = probe.getByLabel("Monthly cap in US dollars");
          const item = probe.getByLabel("Item reference in 1Password");
          const host = probe.getByLabel("Host", { exact: true });
          const port = probe.getByLabel("Port (optional)", { exact: true });
          const draft = "op://DraftVault/Service/token";
          if (state === "original") {
            await cap.fill("731");
            await probe.getByText("op://WorkVault/Gateway/token").waitFor();
            await probe.getByRole("button", { name: "Change the item for Build provider" }).click();
            await item.fill(draft);
            await host.fill("draftnode");
            await port.fill("51274");
          }
          await probe.getByText(/7 requests/).waitFor();
          const trust = probe.getByRole("button", { name: "Trust cdn.example.org:8443" });
          if (masked) {
            const hiddenTrust = probe.getByRole("button", { name: "Trust hidden place" });
            await hiddenTrust.waitFor();
            expect(await hiddenTrust.isDisabled()).toBe(true);
            expect(await trust.count()).toBe(0);
            const details =
              /32\.17|96\.00|WorkVault|DraftVault|registry\.example\.org|cdn\.example\.org|draftnode|51274/;
            expect(await probe.innerHTML()).not.toMatch(details);
            const values = await probe.evaluate((element) =>
              Array.from(element.querySelectorAll("input"), (field) => field.value),
            );
            expect(values).not.toContain("731");
            expect(values.join("\n")).not.toMatch(details);
          } else {
            await trust.waitFor();
            await probe.getByText("registry.example.org", { exact: true }).waitFor();
            await probe.getByText(/\$32\.17 of \$96\.00/).waitFor();
            expect(await cap.inputValue()).toBe("731");
            expect(await item.inputValue()).toBe(draft);
            expect(await host.inputValue()).toBe("draftnode");
            expect(await port.inputValue()).toBe("51274");
          }
        } else if (surface === "limits") {
          const accounts = probe.locator(".provider-limits__accounts");
          if (state === "original") await accounts.getByText("Each account").click();
          const first = accounts.locator(".provider-limits__account").first();
          await first.waitFor();
          await first.scrollIntoViewIfNeeded();
          await expect.poll(() => first.innerText()).toMatch(masked ? /Account 1/ : /Claude Max/);
          const pool = probe.locator('[data-pooled-window="five_hour"]');
          await expect
            .poll(() =>
              pool
                .getByRole("meter")
                .evaluateAll((meters) => meters.map((m) => m.getAttribute("aria-valuenow"))),
            )
            .toEqual(["66", "18"]);
          await pool.locator("time").first().waitFor();
          if (masked) {
            expect(await probe.innerHTML()).not.toMatch(
              /Claude Max|Claude Team|Private plan|20000000-0000-/,
            );
          } else {
            await probe.getByText(/Private plan/).waitFor();
          }
        } else if (surface === "setup") {
          const selector = probe.getByRole("combobox", { name: "Registered server to check" });
          const folder = probe.getByRole("textbox", { name: "Directory to check on the server" });
          if (state === "original") {
            await selector.click();
            await page.getByRole("option", { name: "privateuser@testbuilder" }).click();
            await folder.fill("/srv/private-source");
            await probe.getByRole("button", { name: "Run read-only checks" }).click();
          }
          await probe.getByText(/The read-only SSH check completed/).waitFor();
          await expect
            .poll(() => selector.innerText())
            .toContain(masked ? "Server 1" : "privateuser@testbuilder");
          if (masked) {
            expect(await folder.inputValue()).toBe("••••");
            expect(await folder.isEditable()).toBe(false);
            await probe.getByText(/Server directory: ••••/).waitFor();
            const privateDetails =
              /testbuilder|privateuser|private-source|remoteuser|resolved|50000000-0000-/;
            expect(await probe.innerHTML()).not.toMatch(privateDetails);
            await selector.click();
            const option = page.getByRole("option", { name: "Server 1", exact: true });
            await option.waitFor();
            expect(await page.getByRole("listbox").innerHTML()).not.toMatch(privateDetails);
            await page.keyboard.press("Escape");
            await option.waitFor({ state: "hidden" });
          } else {
            expect(await folder.inputValue()).toBe("/srv/private-source");
            await probe.getByText(/\/home\/remoteuser\/resolved/).waitFor();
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
