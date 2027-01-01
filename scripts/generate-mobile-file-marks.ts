/**
 * Draws the phone's marks of files from the renderer's, so both name a type by
 * the same shape. React Native has no SVG of its own and the lists tint each
 * mark, so a mark is one white PNG per type.
 *
 *   bun scripts/generate-mobile-file-marks.ts
 *
 * The marks that carry a notice the phone app does not ship are left out, and
 * those types have an icon of the app's own family (`FileMark.tsx`).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

const PIXELS = 60;
const root = resolve(import.meta.dirname, "..");
const out = resolve(root, "apps/mobile/assets/files");
mkdirSync(out, { recursive: true });

const source = readFileSync(resolve(root, "apps/web/public/file-marks.svg"), "utf8");
const noticed = new Set(
  (/From Octicons \(MIT[^:]*:([^]*?)\n\n/.exec(source)?.[1] ?? "")
    .split(",")
    .map((id) => id.trim()),
);
if (noticed.size < 2) throw new Error("file-marks.svg no longer says which marks carry a notice.");

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: PIXELS, height: PIXELS } });
  for (const [, id, viewBox, drawing] of source.matchAll(
    /<symbol id="([^"]+)" viewBox="([^"]+)">([^]*?)<\/symbol>/g,
  )) {
    if (id === undefined || noticed.has(id)) continue;
    await page.setContent(
      `<style>body{margin:0;color:#fff}svg{display:block}</style><svg width="${PIXELS}" height="${PIXELS}" viewBox="${viewBox}">${drawing}</svg>`,
    );
    writeFileSync(
      resolve(out, `${id}.png`),
      await page.screenshot({ omitBackground: true, type: "png" }),
    );
  }
} finally {
  await browser.close();
}
