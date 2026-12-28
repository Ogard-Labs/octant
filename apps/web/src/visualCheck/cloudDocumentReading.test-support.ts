import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { resolve } from "node:path";
import type { Locator, Page } from "playwright-core";
import { expect } from "vitest";

const reference = "Station-" + "1742".repeat(60);
const notes = Array.from(
  { length: 96 },
  (_, index) => `Station ${index + 1} · Check the north entrance and record the platform length.`,
);
const last = '<a href="https://example.test">End of survey</a>';
const lines = [reference, ...notes, last];
const plainText = lines.join("\n");
const samples = [
  {
    id: "paragraph",
    title: "Survey report",
    content: { kind: "paragraph", anchor: "72", text: lines.join(" ") },
  },
  {
    id: "shape",
    title: "Station plans",
    content: {
      kind: "shape",
      anchor: "station_survey_north_entrance_access_summary",
      text: plainText,
    },
  },
  {
    id: "text",
    title: "Field notes.txt",
    content: { kind: "bytes", base64: Buffer.from(plainText).toString("base64") },
  },
  // A ZIP header with NUL bytes. The fallback must never unpack the file.
  { id: "binary", title: "Report.docx", content: { kind: "bytes", base64: "UEsDBBQAAAAI" } },
  {
    id: "oversized",
    title: "Archive.txt",
    content: { kind: "bytes", base64: Buffer.alloc(65_537, 97).toString("base64") },
  },
] as const;

async function tabTo(page: Page, target: Locator, reverse = false) {
  await page.keyboard.press(reverse ? "Shift+Tab" : "Tab");
  expect(await target.evaluate((el) => el === document.activeElement)).toBe(true);
}

// Both ends of the actual text must be reachable inside the pane, including
// unbroken references. A fully mounted but clipped field would pass a text check.
async function readText(page: Page, field: Locator, native: boolean) {
  await tabTo(page, field);
  expect(
    await field.evaluate((el) => {
      const { top, bottom, left, right } = el.getBoundingClientRect();
      return (
        top >= 0 &&
        bottom <= innerHeight &&
        left >= 0 &&
        right <= innerWidth &&
        el.clientHeight > 100 &&
        el.scrollHeight > el.clientHeight &&
        el.scrollWidth <= el.clientWidth + 1 &&
        document.elementFromPoint(left + 10, top + 10) === el &&
        document.elementFromPoint(left + 10, bottom - 10) === el
      );
    }),
  ).toBe(true);
  await page.keyboard.press(native ? "Control+End" : "End");
  await expect
    .poll(() =>
      field.evaluate((el) => {
        // A text caret can stop just before the field's bottom inset.
        const inset = parseFloat(getComputedStyle(el).paddingBottom);
        return el.scrollTop > 0 && el.scrollHeight - el.clientHeight - el.scrollTop <= inset + 1;
      }),
    )
    .toBe(true);
  await page.keyboard.press(native ? "Control+Home" : "Home");
  await expect
    .poll(() =>
      field.evaluate((el) => el.scrollTop <= parseFloat(getComputedStyle(el).paddingTop) + 1),
    )
    .toBe(true);
}

export async function verifyCloudDocumentReading(page: Page, artifacts: string) {
  // The visual runner already blocks external loads. Fail even on an attempt.
  const origin = new URL(page.url()).origin;
  let externalRequests = 0;
  let popups = 0;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if ((url.protocol === "http:" || url.protocol === "https:") && url.origin !== origin)
      externalRequests++;
  });
  page.on("popup", () => popups++);
  for (const scheme of ["light", "dark"]) {
    const url = new URL(page.url());
    url.searchParams.set("scheme", scheme);
    await page.goto(url.href);
    await page.waitForSelector("html[data-visual-ready='true']");
    expect(await page.locator("html").getAttribute("data-octant-theme-mode")).toBe(scheme);
    await page.addScriptTag({
      type: "module",
      url: "/src/visualCheck/cloudDocumentReading.browser.test-support.tsx",
    });
    await page.waitForFunction(() => typeof window.showCloudDocument === "function");
    const probe = page.locator("[data-cloud-probe]");
    const body = probe.locator(".cloud-document-body");
    const back = probe.getByRole("button", { name: "Back" });
    for (const mode of [THREAD_ROUTE.folder, THREAD_ROUTE.checkout] as const) {
      const width = mode === THREAD_ROUTE.folder ? 390 : 1080;
      await page.setViewportSize({ width, height: 800 });
      for (const { id, title, content } of samples) {
        await page.evaluate(
          ({ mode, title, content }) => window.showCloudDocument(mode, title, content),
          { mode, title, content },
        );
        const account = content.kind === "bytes" ? /^OneDrive/ : /^Drive/;
        await probe.getByRole("button", { name: account }).press("Enter");
        const item = probe.getByRole("button", { name: title, exact: true });
        await item.press("Enter");
        if (content.kind !== "bytes") {
          const paragraph = content.kind === "paragraph";
          const address = body.getByRole("textbox", {
            name: paragraph ? "Paragraph number" : "Shape ID",
          });
          await address.press("Control+a");
          await page.keyboard.insertText(content.anchor);
          expect(await body.locator("textarea").inputValue()).toBe("Overview");
          await page.keyboard.press("Enter");
          const name =
            (paragraph ? "Paragraph" : "Shape") + " · " + content.anchor + " · Read only";
          const field = body.getByRole("textbox", { name, exact: true });
          expect(await field.inputValue()).toBe(content.text);
          expect(await field.isEditable()).toBe(false);
          await body
            .getByText((paragraph ? "Page" : "Slide") + " layout and formatting aren't shown.")
            .waitFor();
          await back.focus();
          const open = body.getByRole("button", { name: "Open selection" });
          await tabTo(page, address);
          await tabTo(page, open);
          await readText(page, field, true);
          await tabTo(page, open, true);
          await tabTo(page, address, true);
          await tabTo(page, back, true);
        } else {
          const size = Buffer.from(content.base64, "base64").length.toLocaleString("en-US");
          await body.getByText("Read only · " + size + " bytes").waitFor();
          const field = body.getByRole("region", { name: "Plain text preview" });
          await back.focus();
          if (id === "text") {
            expect(await field.textContent()).toBe(plainText);
            await readText(page, field, false);
            await tabTo(page, back, true);
          } else {
            await body.getByText("A preview isn't available for this file.").waitFor();
            expect(await field.count()).toBe(0);
          }
        }
        expect(await body.locator("a, img, iframe, object, embed, script").count()).toBe(0);
        expect(await body.getByRole("button", { name: /Save/ }).count()).toBe(0);
        expect(
          await body.evaluate(
            (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
          ),
        ).toBe(true);
        expect(await probe.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(width);
        await page.screenshot({ path: resolve(artifacts, `cloud-${id}-${width}-${scheme}.png`) });
        await page.keyboard.press("Enter");
        await item.waitFor();
        expect({ externalRequests, popups }).toEqual({ externalRequests: 0, popups: 0 });
      }
      // Binary workbooks cannot be previewed. A collision must still be distinguishable
      // from a stale source, including in the narrow Document pane.
      for (const conflict of ["source", "name"] as const) {
        const title = conflict + ".xlsx";
        await page.evaluate(
          ({ mode, title, conflict }) =>
            window.showCloudDocument(
              mode,
              title,
              { kind: "bytes", base64: "UEsDBBQAAAAAAA==" },
              conflict,
            ),
          { mode, title, conflict },
        );
        await probe.getByRole("button", { name: /^OneDrive/ }).click();
        await probe.getByRole("button", { name: title, exact: true }).click();
        const useCurrent = probe.getByRole("button", { name: "Use current version" });
        const copy = probe.getByRole("button", { name: "Save a copy" });
        if (conflict === "source") {
          await useCurrent.waitFor();
          expect(await copy.count()).toBe(0);
          await probe.getByText("Earlier version", { exact: true }).waitFor();
          await probe.getByText("Current version", { exact: true }).waitFor();
        } else {
          await probe.getByText(/different name or destination/).waitFor();
          expect(await useCurrent.count()).toBe(0);
        }
        expect(await probe.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(width);
        await page.screenshot({
          path: resolve(artifacts, `cloud-conflict-${conflict}-${width}-${scheme}.png`),
        });
        if (conflict === "source") await useCurrent.click();
        await copy.click();
        await probe.getByRole("textbox", { name: "Name", exact: true }).waitFor();
        expect(await probe.getByRole("button", { name: "Create copy" }).isDisabled()).toBe(true);
        expect({ externalRequests, popups }).toEqual({ externalRequests: 0, popups: 0 });
      }
    }
  }
}
