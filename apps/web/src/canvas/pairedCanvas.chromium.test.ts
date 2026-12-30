import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { parseCanvasSpreadsheetXlsx } from "@octant/domain";
import { readCanvasPowerPointImport } from "@octant/domain/canvas-powerpoint-import";
import { readCanvasWordImport } from "@octant/domain/canvas-word-import";
import { resolve } from "node:path";
import { chromium, type BrowserServer, type Page } from "playwright-core";
import { createServer } from "vite";
import { expect, it } from "vitest";

async function checkDialogBounds(page: Page, name: string, file: string) {
  const dialog = page.getByRole("dialog", { name });
  await page.screenshot({ path: file });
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
}

async function checkWordDownload(page: Page, origin: string, artifacts: string) {
  for (const mode of ["light", "dark"]) {
    for (const width of [340, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${origin}/canvas-inventory-browser-evidence.html?word=${mode}`);
      await page.getByRole("button", { name: "More artifact actions" }).press("Enter");
      await page.getByRole("menuitem", { name: "Save as Word (.docx)…" }).click();
      const dialog = page.getByRole("dialog", { name: "Save as Word" });
      const preview = dialog.getByRole("region", { name: "Word preview" });
      await preview.waitFor();
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("aria-label") === "Word preview",
      );
      expect(await page.locator("html").getAttribute("data-octant-theme-mode")).toBe(mode);
      expect(await dialog.innerText()).toContain("Version 1 · A newer version is available.");
      expect(await dialog.textContent()).toContain("Print / Save PDF");
      expect(await preview.innerText()).toContain("Approved text\n\n[redacted]");
      expect(await preview.innerText()).not.toMatch(/private|Discarded budget|Signed Q3/);
      const file = `word-${mode}-${width}`;
      await checkDialogBounds(page, "Save as Word", resolve(artifacts, `${file}.png`));
      await tabToAnswers(page);
      await page.keyboard.press("Tab");
      expect(
        await dialog
          .getByRole("button", { name: "Download DOCX" })
          .evaluate((element) => element === document.activeElement),
      ).toBe(true);
      const pending = page.waitForEvent("download");
      await page.keyboard.press("Enter");
      const download = await pending;
      expect(download.suggestedFilename()).toBe("Earlier report.docx");
      const path = resolve(artifacts, `${file}.docx`);
      await download.saveAs(path);
      const word = readCanvasWordImport(await readFile(path), undefined);
      if (!word.ok) throw new Error(word.message);
      expect(word.parts).toContainEqual({ kind: "heading", level: 1, text: "Earlier report" });
      expect(word.parts).toContainEqual({ kind: "text", markdown: "**Approved** text" });
      expect(word.parts).toContainEqual({ kind: "text", markdown: "\\[redacted\\]" });
      await page.getByText("Download requested for Earlier report.docx.").waitFor();
    }
  }
}

/** From a preview past "What the file holds" to Cancel, the first of the answers. */
async function tabToAnswers(page: Page) {
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("SUMMARY");
  await page.keyboard.press("Tab");
}

async function checkPowerPointDownload(page: Page, origin: string, artifacts: string) {
  for (const mode of ["light", "dark"]) {
    for (const width of [340, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${origin}/canvas-inventory-browser-evidence.html?powerpoint=${mode}`);
      await page.getByRole("article", { name: "Earlier report" }).waitFor();
      await page.getByRole("button", { name: "More artifact actions" }).press("Enter");
      await page.getByRole("menuitem", { name: "Save as PowerPoint (.pptx)…" }).click();
      const dialog = page.getByRole("dialog", { name: "Save as PowerPoint" });
      const button = dialog.getByRole("button", { name: "Download PPTX" });
      await dialog.getByRole("button", { name: "Print / Save PDF" }).waitFor();
      expect(await button.count()).toBe(0);
      expect(await dialog.innerText()).toContain("Slide 2 cannot be made editable");
      expect(await page.locator("html").getAttribute("data-octant-theme-mode")).toBe(mode);
      const file = `powerpoint-${mode}-${width}`;
      await checkDialogBounds(
        page,
        "Save as PowerPoint",
        resolve(artifacts, `${file}-blocked.png`),
      );
      await dialog.getByRole("combobox", { name: "Deck" }).press("Enter");
      await page.getByRole("option", { name: "2. Report" }).waitFor();
      expect(await page.getByRole("option", { name: /Discarded deck/ }).count()).toBe(0);
      await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "option");
      await page.keyboard.press("End");
      await page.waitForFunction(() => document.activeElement?.textContent?.includes("2. Report"));
      await page.keyboard.press("Enter");
      const preview = dialog.getByRole("region", { name: "PowerPoint preview" });
      await preview.waitFor();
      await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "combobox");
      expect(await dialog.innerText()).toContain("Version 1 · A newer version is available.");
      expect(await dialog.innerText()).toMatch(/Earlier report\.pptx · \d+ KB · 3 editable slides/);
      expect(await preview.getByRole("row", { name: "Design 150" }).count()).toBe(1);
      expect(await preview.getByRole("row", { name: "[redacted] 80" }).count()).toBe(1);
      expect(await preview.innerText()).not.toMatch(/private|My own notes|Last slide|Signed Q3/);
      await page.keyboard.press("Tab");
      expect(
        await preview.evaluate(
          (element) =>
            element === document.activeElement && element.scrollWidth <= element.clientWidth + 1,
        ),
      ).toBe(true);
      await checkDialogBounds(page, "Save as PowerPoint", resolve(artifacts, `${file}.png`));
      await tabToAnswers(page);
      await page.keyboard.press("Tab");
      expect(await button.evaluate((element) => element === document.activeElement)).toBe(true);
      const pending = page.waitForEvent("download");
      await page.keyboard.press("Enter");
      const download = await pending;
      expect(download.suggestedFilename()).toBe("Earlier report.pptx");
      const path = resolve(artifacts, `${file}.pptx`);
      await download.saveAs(path);
      const deck = readCanvasPowerPointImport(await readFile(path), undefined);
      if (!deck.ok) throw new Error(deck.message);
      expect(deck.found.images).toBe(0);
      expect(deck.parts.filter((part) => part.kind === "heading")).toHaveLength(3);
      expect(deck.parts.find((part) => part.kind === "table")).toMatchObject({
        header: ["Team", "Cost"],
        rows: [
          ["Design", "150"],
          ["[redacted]", "80"],
        ],
      });
      await page.getByText("Download requested for Earlier report.pptx.").waitFor();
    }
  }
}

async function checkExcelDownload(page: Page, origin: string, artifacts: string) {
  for (const mode of ["light", "dark"]) {
    for (const width of [340, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${origin}/canvas-inventory-browser-evidence.html?excel=${mode}`);
      await page.getByRole("button", { name: "More artifact actions" }).press("Enter");
      await page.getByRole("menuitem", { name: "Save as Excel (.xlsx)…" }).click();
      const dialog = page.getByRole("dialog", { name: "Save as Excel" });
      const preview = dialog.getByRole("region", { name: "Excel preview" });
      await preview.getByRole("table", { name: "Costs" }).waitFor();
      await dialog.getByRole("combobox", { name: "Workbook" }).press("Enter");
      await page.getByRole("option", { name: "2. Budget" }).waitFor();
      expect(await page.getByRole("option", { name: /Old budget/ }).count()).toBe(0);
      await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "option");
      await page.keyboard.press("End");
      await page.waitForFunction(() => document.activeElement?.textContent?.includes("2. Budget"));
      await page.keyboard.press("Enter");
      await preview.getByRole("table", { name: "Inputs", exact: true }).waitFor();
      await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "combobox");
      expect(await page.locator("html").getAttribute("data-octant-theme-mode")).toBe(mode);
      expect(await dialog.innerText()).toContain("Version 1 · A newer version is available.");
      expect(await preview.innerText()).toContain("Café & tea");
      expect(await preview.innerText()).toContain("[redacted]");
      expect(await preview.innerText()).not.toMatch(/private|Outside|Design|Signed Q3/);
      expect(await preview.getByRole("table", { name: "Inputs (2)" }).innerText()).toContain("50");
      const file = `excel-${mode}-${width}`;
      await page.keyboard.press("Tab");
      expect(
        await preview.evaluate(
          (element) =>
            element === document.activeElement && element.scrollWidth <= element.clientWidth + 1,
        ),
        file,
      ).toBe(true);
      await checkDialogBounds(page, "Save as Excel", resolve(artifacts, `${file}.png`));
      await page.keyboard.press("End");
      await page.waitForFunction(() => {
        const element = document.activeElement;
        return (
          element !== null && element.scrollTop + element.clientHeight >= element.scrollHeight - 1
        );
      });
      await checkDialogBounds(page, "Save as Excel", resolve(artifacts, `${file}-end.png`));
      await tabToAnswers(page);
      await page.keyboard.press("Tab");
      expect(
        await dialog
          .getByRole("button", { name: "Download XLSX" })
          .evaluate((element) => element === document.activeElement),
      ).toBe(true);
      const pending = page.waitForEvent("download");
      await page.keyboard.press("Enter");
      const download = await pending;
      expect(download.suggestedFilename()).toBe("Earlier report.xlsx");
      const path = resolve(artifacts, `${file}.xlsx`);
      await download.saveAs(path);
      const workbook = parseCanvasSpreadsheetXlsx(await readFile(path), {
        blockId: "fresh",
        title: "Report",
      });
      if (!workbook.ok) throw new Error(workbook.message);
      expect(workbook.block.sheets.map((sheet) => sheet.name)).toEqual([
        "Inputs",
        "Inputs (2)",
        "redacted",
      ]);
      expect(workbook.block.sheets[0].rows[1]?.cells[1]).toBe("[redacted]");
      expect(workbook.block.sheets[0].rows[3]?.cells[1]).toBe("Outside sample");
      expect(workbook.block.sheets[1]?.rows[0]?.cells[0]).toEqual({
        formula: "=Inputs!A1*2",
        cached: 50,
      });
      await page.getByText("Download requested for Earlier report.xlsx.").waitFor();
      await checkCsvDownload(page, artifacts, `csv-${mode}-${width}`);
    }
  }
}

async function checkCsvDownload(page: Page, artifacts: string, file: string) {
  await page.getByRole("button", { name: "More artifact actions" }).press("Enter");
  await page.getByRole("menuitem", { name: "Save as CSV…" }).click();
  const dialog = page.getByRole("dialog", { name: "Save as CSV" });
  const preview = dialog.getByRole("region", { name: "CSV preview" });
  await dialog.getByRole("combobox", { name: "Workbook" }).press("Enter");
  await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "option");
  await page.keyboard.press("End");
  await page.waitForFunction(() => document.activeElement?.textContent?.includes("2. Budget"));
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "combobox");
  await preview.filter({ hasText: /Café & tea/ }).waitFor();
  expect(await preview.innerText()).toContain("[redacted]");
  expect(await preview.innerText()).not.toMatch(/private|Outside sample|Design/);
  expect(await dialog.innerText()).toContain("Version 1 · A newer version is available.");
  expect(await dialog.innerText()).toMatch(/Earlier report\.csv · \d+ B · 4 columns · 4 data rows/);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  expect(await preview.evaluate((element) => element === document.activeElement)).toBe(true);
  await checkDialogBounds(page, "Save as CSV", resolve(artifacts, `${file}.png`));
  await tabToAnswers(page);
  await page.keyboard.press("Tab");
  const button = dialog.getByRole("button", { name: "Download CSV" });
  expect(await button.evaluate((element) => element === document.activeElement)).toBe(true);
  const pending = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  const download = await pending;
  expect(download.suggestedFilename()).toBe("Earlier report.csv");
  const path = resolve(artifacts, `${file}.csv`);
  await download.saveAs(path);
  expect(await readFile(path, "utf8")).toBe(
    "Net,Memo,Paid,Outside\r\n25,Café & tea,false,Outside\r\n0,[redacted],true,\r\n" +
      `42,${"Extra".repeat(12)},true,\r\n30,Outside sample,false,\r\n`,
  );
  await page.getByText("Download requested for Earlier report.csv.").waitFor();
}

async function checkPublishingReceipt(page: Page, origin: string, artifacts: string) {
  const url = "https://shared-reports.example.test/s/-AAAAAAAAAAAAAAAAAAAAA";
  for (const mode of ["light", "dark"]) {
    for (const width of [340, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`${origin}/canvas-inventory-browser-evidence.html?publishing=${mode}`);
      const dialog = page.getByRole("dialog", { name: "Export" });
      const button = (name: string) => dialog.getByRole("button", { name, exact: true });
      // A public link leaves this computer, so the person picks it.
      expect(await button("Review export").isDisabled()).toBe(true);
      await dialog.getByRole("combobox", { name: "Destination" }).press("Enter");
      await page.getByRole("option", { name: "Public link" }).click();
      await button("Review export").click();
      await dialog.getByText(`Updates ${url}`).waitFor();
      expect(await button("Copy link").count()).toBe(0);
      // Ready to be pressed: Enter on a button still held back does nothing.
      await button("Approve export").click({ trial: true });
      await button("Approve export").press("Enter");
      const description = dialog.getByText("Exported. Version 1 · Artifact page · Public link");
      await description.waitFor();
      await page.waitForFunction(() =>
        document.activeElement?.textContent?.startsWith("Exported. Version 1"),
      );
      await page.keyboard.press("Tab");
      expect(
        await button("Copy link").evaluate((element) => element === document.activeElement),
      ).toBe(true);
      await page.keyboard.press("Enter");
      await dialog.getByText("Link copied.").waitFor();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
      expect(await page.locator("html").getAttribute("data-octant-theme-mode")).toBe(mode);
      await checkDialogBounds(
        page,
        "Export",
        resolve(artifacts, `publishing-${mode}-${width}.png`),
      );
      await button("Done").click();
      await dialog.waitFor({ state: "hidden" });
    }
  }
}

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
      await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "option");
      await page.keyboard.press("End");
      await page.waitForFunction(() =>
        document.activeElement?.textContent?.includes("2. Quarterly review"),
      );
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
  "checks paired public links, reviewed Office downloads and a folder copy through receipt history",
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
        expect(await page.getByRole("button", { name: "More artifact actions" }).count()).toBe(0);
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
        const links = dialog.getByRole("region", { name: "Public links" });
        await links.getByText(/Published version 1/).waitFor();
        await links.getByText(/Version 2 is newer/).waitFor();
        expect(await links.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
        await links.getByRole("button", { name: "Copy link" }).click();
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
      await checkWordDownload(page, origin, artifacts);
      await checkPowerPointDownload(page, origin, artifacts);
      await checkExcelDownload(page, origin, artifacts);
      await checkFolderCopy(page, origin, artifacts);
      await checkPublishingReceipt(page, origin, artifacts);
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
