import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, type BrowserServer, type Page } from "playwright-core";
import { createServer } from "vite";
import { expect, it } from "vitest";

async function checkFolderCopy(page: Page, origin: string, artifacts: string) {
  const path = "/home/example/Studio sync/Reports/Earlier report (2).md";
  for (const mode of ["light", "dark"]) {
    for (const width of [340, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${origin}/canvas-inventory-browser-evidence.html?folder-copy=${mode}`);
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const capture = async (stage: string) => {
        const dialog = page.getByRole("dialog").last();
        const file = `folder-${stage}-${mode}-${width}.png`;
        await page.screenshot({ path: resolve(artifacts, file) });
        expect(
          await dialog.evaluate((element) => {
            const box = element.getBoundingClientRect();
            return (
              box.left >= -1 &&
              box.right <= innerWidth + 1 &&
              box.top >= -1 &&
              box.bottom <= innerHeight + 1 &&
              element.scrollWidth <= element.clientWidth + 1
            );
          }),
          file,
        ).toBe(true);
      };
      await button("Choose folder…").click();
      await button("Studio sync").click();
      await button("Reports").waitFor();
      expect(await page.locator("html").getAttribute("data-octant-theme-mode")).toBe(mode);
      const picker = page.getByRole("dialog", { name: "Export folder" });
      expect(await picker.innerText()).toContain("Custom locations work too.");
      await capture("picker");
      await button("Select").click();
      await button("Review copy").click();
      expect(await page.getByTestId("canvas-export-destination").innerText()).toBe(
        `Writes ${path}`,
      );
      await page.getByText(/Version 1 · Markdown · 16 bytes/).waitFor();
      await capture("review");
      await button("Save a copy").click();
      await button("Copy path").click();
      await button("Path copied").waitFor();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(path);
      expect(
        await page.getByTestId("canvas-export-panel").getByRole("status").innerText(),
      ).toContain("Saved locally · Version 1 · Markdown");
      await capture("receipt");
      await button("Done").click();
      await button("Save a copy…").click();
      await page.getByText("Export history", { exact: true }).click();
      await page.getByText("Version 2 is newer.").waitFor();
      await page.getByText(path, { exact: true }).waitFor();
      await capture("history");
      // The folder chooser should wrap before it squeezes the path into a narrow column.
      const folder = page.getByTestId("canvas-export-folder");
      expect(await folder.evaluate((element) => element.clientWidth)).toBeGreaterThan(130);

      await page.goto(`${origin}/canvas-inventory-browser-evidence.html?folder-copy=${mode}&decks`);
      await page.getByRole("combobox", { name: "Format" }).click();
      await page.getByRole("option", { name: "PowerPoint (editable)", exact: true }).click();
      await page.getByText(/Slide 2 cannot be made editable/).waitFor();
      expect(await button("Review copy").isDisabled()).toBe(true);
      await capture("unsupported-deck");
      const deck = page.getByRole("combobox", { name: "Deck" });
      await deck.press("Enter");
      await page.getByRole("option", { name: "2. Quarterly review" }).waitFor();
      await page.keyboard.press("End");
      await page.keyboard.press("Enter");
      expect(await deck.innerText()).toContain("2. Quarterly review");
      await button("Review copy").click();
      const preview = page.getByRole("region", { name: "PowerPoint preview" });
      expect(await preview.innerText()).toContain("[redacted]");
      expect(await page.getByTestId("canvas-export-pptx-pictures").count()).toBe(0);
      await capture("editable-deck");
      await button("Save a copy").click();
      await button("Copy path").waitFor();
      const receipt = await page.getByTestId("canvas-export-panel").getByRole("status").innerText();
      expect(receipt).toContain("Saved locally · Version 1 · PowerPoint");
      expect(receipt).toContain("/Studio sync/Reports/Quarterly review.pptx");
      expect(receipt).not.toContain("slide pictures");
      await capture("editable-receipt");
    }
  }
}

// Hosted, isolated rendered QA; ordinary local unit runs do not launch an app.
it.runIf(process.env.OCTANT_PAIRED_CANVAS_RENDERED === "1")(
  "checks paired public links and a local folder copy through receipt history",
  async () => {
    const executablePath = process.env.OCTANT_BROWSER_EXECUTABLE ?? "/usr/bin/google-chrome";
    expect(process.env.CI).toBe("true");
    expect(existsSync(executablePath)).toBe(true);
    const artifacts = resolve(process.env.OCTANT_QA_ARTIFACTS ?? "../../.artifacts/paired-canvas");
    await mkdir(artifacts, { recursive: true });
    const server = await createServer({
      server: { host: "127.0.0.1", port: 0 },
      logLevel: "error",
    });
    let browser: BrowserServer | undefined;
    let browserClosing: Promise<void> | undefined;
    const close = async () => {
      try {
        if (browser !== undefined) {
          const owned = browser;
          browserClosing ??= (async () => {
            const force = setTimeout(() => void owned.kill(), 3000);
            try {
              await owned.close();
            } finally {
              clearTimeout(force);
            }
          })();
          await browserClosing;
        }
      } finally {
        await server.close();
      }
    };
    const stop = () => {
      void close();
    };
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    // Allow for cold Vite optimization and all fixture navigations. Bound a
    // hung browser ahead of the test timeout so its owner can close it.
    const lifetime = setTimeout(stop, 210_000);
    try {
      await server.listen();
      const address = server.httpServer?.address();
      if (address === undefined || address === null || typeof address === "string")
        throw Error("The owned rendered fixture did not bind its loopback port.");
      const origin = `http://127.0.0.1:${address.port}`;
      browser = await chromium.launchServer({ executablePath, headless: true, timeout: 15_000 });
      const connection = await chromium.connect(browser.wsEndpoint());
      connection.once("disconnected", stop);
      const context = await connection.newContext({
        permissions: ["clipboard-read", "clipboard-write"],
      });
      const page = await context.newPage();
      const failures: string[] = [];
      page.on("pageerror", (error) => failures.push(error.message));
      await context.route("**/*", (route) =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
      );
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(`${origin}/canvas-inventory-browser-evidence.html?public-links=ready`, {
          timeout: 60_000,
        });
        await page.getByRole("heading", { name: "Signed Q3 report" }).waitFor();
        // Share stands in the Canvas toolbar. A paired reader has no owner
        // action to wait in the menu beside it, so no menu is drawn.
        const share = page.getByRole("button", { name: "Share", exact: true });
        await share.waitFor();
        expect(await page.getByRole("button", { name: "More Canvas actions" }).count()).toBe(0);
        expect(await page.getByRole("button", { name: /^(Refine|Export)/ }).count()).toBe(0);
        await share.click();
        // The dialog is named by the title it draws, as every Canvas dialog is.
        const dialog = page.getByRole("dialog", { name: "Share", exact: true });
        expect(
          await page
            .locator(".octant-dialog__viewport")
            .last()
            .evaluate((element) => getComputedStyle(element).position),
        ).toBe("fixed");
        const bounds = await dialog.boundingBox();
        if (bounds === null) throw Error("The shared dialog is not rendered.");
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.y).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
        expect(bounds.y + bounds.height).toBeLessThanOrEqual(845);
        await page.getByRole("button", { name: "Copy link" }).click();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
          "https://shares.example.test/s/AAAAAAAAAAAAAAAAAAAAAA",
        );
        expect(await page.getByRole("button", { name: "Update", exact: true }).count()).toBe(0);
        expect(await page.getByRole("button", { name: "Revoke", exact: true }).count()).toBe(0);
        await page.screenshot({
          path: resolve(artifacts, `public-links-${width}.png`),
        });
        await page.keyboard.press("Escape");
        await page.waitForFunction(
          () => document.activeElement?.textContent?.trim() === "Share",
          undefined,
          { timeout: 3000 },
        );
      }
      await page.goto(`${origin}/canvas-inventory-browser-evidence.html?public-links=error`, {
        timeout: 60_000,
      });
      await page.getByRole("button", { name: "Share", exact: true }).click();
      await page.getByText("Public links could not be read from this computer.").waitFor();
      await page.screenshot({
        path: resolve(artifacts, "public-links-unavailable.png"),
      });
      await checkFolderCopy(page, origin, artifacts);
      expect(failures).toEqual([]);
      await context.close();
    } finally {
      clearTimeout(lifetime);
      process.removeListener("SIGTERM", stop);
      process.removeListener("SIGINT", stop);
      await close();
      expect(server.httpServer?.listening ?? false).toBe(false);
      expect(browser?.process()?.exitCode !== null || browser?.process()?.signalCode !== null).toBe(
        true,
      );
    }
  },
  225_000,
);
