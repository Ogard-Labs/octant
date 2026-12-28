// A deck's picture export in a real Chromium.
//
// Draws a deck through the host's headless browser from the built web app's
// preview page — a slide-kit design slide, a design slide with a large shadow,
// a chart in a layout with a title and takeaway, and a big number — and writes
// what the export would: a PNG per slide, the deck's PDF, and its PowerPoint
// file. It checks that each PNG is 1920 by 1080, that the PDF holds one
// 1440 by 810 point page per slide, and that the PowerPoint file holds one
// picture per slide; the files are left in the output folder so they can be
// reopened. Needs the web app built (`bun run build` in apps/web). Exits 2
// when no Chromium executable is found, as the other Canvas browser smokes do.
//
// Run: bun apps/server/src/canvas/canvasDeckExportBrowser.smoke.ts [output folder]

import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasBlockId,
  decodeCanvasDefinition,
} from "@octant/contracts/canvas";
import { buildCanvasDeckPptx } from "@octant/domain";
import { createPlaywrightCanvasPreviewRenderer } from "./canvasPreviewRenderer";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "../../../../");
const outDir = process.argv[2] ?? mkdtempSync(join(tmpdir(), "octant-deck-export-"));
mkdirSync(outDir, { recursive: true });

const KIT_SLIDE =
  '<section class="oct-slide oct-slide--title"><header class="oct-slide__header"><span>Freight review</span><span>Q3</span></header>' +
  '<div class="oct-slide__body"><p class="oct-slide__eyebrow">Quarterly review</p><h1 class="oct-slide__display">Selectable slide text</h1>' +
  '<p class="oct-slide__subtitle">Three regions, one network</p></div>' +
  '<footer class="oct-slide__footer"><span>Octant</span><span class="oct-slide__count"></span></footer></section>';
const SHADOW_SLIDE =
  '<section class="oct-slide"><div class="oct-slide__body"><div style="padding:48px;border-radius:24px;background:#fff;color:#111;box-shadow:0 40px 96px rgba(0,0,0,.35)">' +
  "<h2>A white card with a large shadow</h2></div></div></section>";

const definition = decodeCanvasDefinition({
  schemaVersion: CANVAS_SCHEMA_VERSION,
  title: "Freight review",
  provenance: {
    hostId: "host-1",
    projectId: "22222222-2222-4222-8222-222222222222",
    mode: THREAD_ROUTE.text,
    threadId: "33333333-3333-4333-8333-333333333333",
    actor: { kind: "agent", actorId: "44444444-4444-4444-8444-444444444444" },
    providerInstanceId: "55555555-5555-4555-8555-555555555555",
    modelId: "model",
    createdAt: "2026-12-20T00:00:00.000Z",
  },
  sourceManifest: [],
  blocks: [
    {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "slides",
      kind: "design",
      title: "Slides",
      size: "slide",
      theme: "workspace",
      frames: [
        { frameId: "cover", title: "Cover", html: KIT_SLIDE },
        { frameId: "card", title: "Card", html: SHADOW_SLIDE },
      ],
    },
    {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "volume",
      kind: "chart",
      chartType: "bar",
      title: "Volume by region",
      series: [
        {
          seriesId: "this-year",
          label: "This year",
          points: [
            { x: "North", y: 1240 },
            { x: "South", y: 1460 },
            { x: "West", y: 1690 },
          ],
        },
      ],
    },
    {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "on-time",
      kind: "metric",
      label: "On-time deliveries",
      value: 97,
      unit: "%",
    },
    {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      blockId: "deck",
      kind: "deck",
      title: "Freight review",
      footer: "Octant",
      slides: [
        { slideId: "s1", blockId: "slides", frameId: "cover" },
        { slideId: "s2", blockId: "slides", frameId: "card" },
        {
          slideId: "s3",
          blockId: "volume",
          title: "West grew fastest",
          takeaway: "Every region grew; the West most.",
        },
        { slideId: "s4", blockId: "on-time", title: "Deliveries held" },
      ],
    },
  ],
});

function pngSize(png: Uint8Array): { width: number; height: number } | undefined {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (png.length < 24 || signature.some((byte, index) => png[index] !== byte)) return undefined;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

const renderer = createPlaywrightCanvasPreviewRenderer({
  webAssetsPath: join(repoRoot, "apps/web/dist"),
});
if (!(await renderer.available())) {
  console.error(
    JSON.stringify({ status: "skipped", reason: "no supported Chromium executable was found" }),
  );
  process.exit(2);
}

const subject = {
  kind: "slides" as const,
  definition,
  deckBlockId: decodeCanvasBlockId("deck"),
};
const failures: string[] = [];

const png = await renderer.renderPictures({ format: "png", theme: "light", subject });
if (png.kind !== "rendered") {
  console.error(JSON.stringify({ status: "failed", step: "png", reason: png.reason }));
  process.exit(1);
}
png.files.forEach((file, index) => {
  writeFileSync(join(outDir, `slide-${String(index + 1)}.png`), file);
  const size = pngSize(file);
  if (size?.width !== 1920 || size.height !== 1080) {
    failures.push(`slide ${String(index + 1)} is ${JSON.stringify(size)}, not 1920 by 1080`);
  }
});
if (png.files.length !== 4) failures.push(`${String(png.files.length)} slide pictures, not 4`);

const pdf = await renderer.renderPictures({ format: "pdf", theme: "light", subject });
if (pdf.kind !== "rendered" || pdf.files[0] === undefined) {
  console.error(JSON.stringify({ status: "failed", step: "pdf" }));
  process.exit(1);
}
const pdfBytes = pdf.files[0];
writeFileSync(join(outDir, "deck.pdf"), pdfBytes);
const pdfText = Buffer.from(pdfBytes).toString("latin1");
const pages = pdfText.match(/\/Type\s*\/Page\b/g)?.length ?? 0;
if (pages !== 4) failures.push(`the PDF holds ${String(pages)} pages, not 4`);
const boxes = pdfText.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g) ?? [];
if (boxes.length === 0 || !boxes.every((box) => /\[\s*0\s+0\s+1440\s+810\s*\]/.test(box))) {
  failures.push(`the PDF's pages are ${JSON.stringify(boxes)}, not 1440 by 810`);
}

const pptx = buildCanvasDeckPptx({
  title: "Freight review",
  slides: png.files.map((picture, index) => ({
    title: ["Cover", "Card", "West grew fastest", "Deliveries held"][index] ?? "Slide",
    picture,
    width: 1920,
    height: 1080,
  })),
  modifiedAt: new Date(),
});
writeFileSync(join(outDir, "deck.pptx"), pptx);
const pptxText = Buffer.from(pptx).toString("latin1");
for (const number of [1, 2, 3, 4]) {
  if (!pptxText.includes(`ppt/media/slide${String(number)}.png`)) {
    failures.push(`the PowerPoint file has no picture for slide ${String(number)}`);
  }
}

console.log(
  JSON.stringify(
    { status: failures.length === 0 ? "passed" : "failed", outDir, pages, failures },
    null,
    2,
  ),
);
process.exit(failures.length === 0 ? 0 : 1);
