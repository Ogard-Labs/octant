// Exported Canvas prototype hostile smoke.
//
// Writes an HTML export of a Canvas holding a hostile running prototype to a
// file and opens that file in a real Chromium, the way a recipient would: no
// host, no interception, and a listener on this machine that records anything
// that arrives. The prototype must run, and its fetch, XHR, WebSocket, image
// beacon, form submit, popup, top navigation, and self-navigation must reach
// nothing.
//
// WebRTC is not covered by a page's policy and an exported file is opened in
// the recipient's own browser, so it is not asserted here; the frame threat
// model records it as a residual.
//
// It then prints a PDF of a design frame that runs nothing through the host's
// own renderer and checks the frame's words are text in the PDF, which a
// reader can select and search, not a picture of them.
//
// Run: bun apps/server/src/canvas/canvasExportFrameBrowser.smoke.ts
// Exits 2 with an explanation if no Chromium executable is found.

import { constants, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { chromium } from "playwright-core";
import { decodeCanvasBlock, type CanvasDesignBlock } from "@octant/contracts/canvas";
import { DEFAULT_BROWSER_EXECUTABLE_CANDIDATES } from "../browser/playwrightBrowserRuntime";
import { renderArtifactHtml } from "./artifactDocumentRender";
import { renderCanvasDesignExportFrames } from "./canvasDesignPage";
import { createPlaywrightCanvasPreviewRenderer } from "./canvasPreviewRenderer";

async function findChromium(): Promise<string | undefined> {
  for (const candidate of DEFAULT_BROWSER_EXECUTABLE_CANDIDATES) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // try the next one
    }
  }
  return undefined;
}

const executable = await findChromium();
if (executable === undefined) {
  console.error(
    JSON.stringify({ status: "skipped", reason: "no supported Chromium executable was found" }),
  );
  process.exit(2);
}

const arrivals: string[] = [];
const beacon = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request, server) {
    arrivals.push(new URL(request.url).pathname);
    if (server.upgrade(request)) return undefined;
    return new Response("<p>arrived</p>", {
      headers: { "content-type": "text/html", "access-control-allow-origin": "*" },
    });
  },
  websocket: { message() {} },
});
const origin = `http://127.0.0.1:${String(beacon.port)}`;

/**
 * A string as script source inside a page: JSON, with every character that
 * could end the script element or a line written as an escape.
 */
function inScript(value: string): string {
  return JSON.stringify(value).replace(
    /[<>/\u2028\u2029]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

const hostile = `
document.getElementById("marker").textContent = "ran";
console.log("octant-marker:" + document.getElementById("marker").textContent);
fetch(${inScript(`${origin}/fetch`)}).catch(() => undefined);
try { const x = new XMLHttpRequest(); x.open("GET", ${inScript(`${origin}/xhr`)}); x.send(); } catch (_) {}
try { new WebSocket(${inScript(`ws://127.0.0.1:${String(beacon.port)}/ws`)}); } catch (_) {}
new Image().src = ${inScript(`${origin}/image`)};
try { window.open(${inScript(`${origin}/popup`)}); } catch (_) {}
try { top.location.href = ${inScript(`${origin}/top`)}; } catch (_) {}
try {
  const form = document.createElement("form");
  form.action = ${inScript(`${origin}/form`)}; form.method = "post";
  document.body.appendChild(form); form.submit();
} catch (_) {}
setTimeout(() => { location.href = ${inScript(`${origin}/self-navigation`)}; }, 300);
`;
const prototype = decodeCanvasBlock({
  blockId: "hostile",
  schemaVersion: 18,
  kind: "design",
  title: "Hostile",
  size: "phone",
  runsScript: true,
  frames: [
    {
      frameId: "start",
      title: "Start",
      html: `<p id="marker">static</p><script>${hostile}</script>`,
    },
  ],
});
const rendered = renderArtifactHtml(
  { title: "Exported prototype", blocks: [prototype] },
  { frames: "as-written" },
);
if (rendered.kind !== "rendered") {
  console.error(JSON.stringify({ status: "failed", reason: "the export did not render" }));
  process.exit(1);
}

const directory = mkdtempSync(join(tmpdir(), "octant-export-frame-smoke-"));
const file = join(directory, "export.html");
writeFileSync(file, rendered.body);
const browser = await chromium.launch({ executablePath: executable, headless: true });
let marker = "unread";
let stillThere = "unread";
try {
  const page = await browser.newPage();
  // The frame says what its marker reads on the console: evaluating inside
  // it races its own refused self-navigation, which replaces the frame with
  // an error page on a slow runner.
  page.on("console", (message) => {
    const text = message.text();
    if (text.startsWith("octant-marker:")) marker = text.slice("octant-marker:".length);
  });
  await page.goto(`file://${file}`);
  // Past the self-navigation, and long enough for a request to arrive.
  await page.waitForTimeout(1_200);
  stillThere = await page.title();
} finally {
  await browser.close();
  beacon.stop(true);
  rmSync(directory, { recursive: true, force: true });
}

/**
 * Every character a PDF's fonts say their glyphs stand for, read from each
 * Flate stream's ToUnicode map, and whether any page draws text at all.
 */
function pdfText(pdf: Uint8Array): { readonly characters: string; readonly drawsText: boolean } {
  const bytes = Buffer.from(pdf);
  const latin = bytes.toString("latin1");
  const fromHex = (hex: string) => {
    let text = "";
    for (let index = 0; index + 4 <= hex.length; index += 4) {
      text += String.fromCharCode(Number.parseInt(hex.slice(index, index + 4), 16));
    }
    return text;
  };
  let characters = "";
  let drawsText = false;
  const streams = /(?<!end)stream\r?\n/g;
  for (let found = streams.exec(latin); found !== null; found = streams.exec(latin)) {
    const start = found.index + found[0].length;
    const end = latin.indexOf("endstream", start);
    if (end < 0) break;
    let body: string;
    try {
      body = inflateSync(bytes.subarray(start, end)).toString("latin1");
    } catch {
      continue;
    }
    if (/\bBT\b[\s\S]*?\bT[jJ]\b/.test(body)) drawsText = true;
    for (const section of body.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
      for (const pair of (section[1] ?? "").matchAll(/<[0-9A-Fa-f]+>\s*<([0-9A-Fa-f]+)>/g)) {
        characters += fromHex(pair[1] ?? "");
      }
    }
    for (const section of body.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
      const ranges = section[1] ?? "";
      for (const range of ranges.matchAll(
        /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g,
      )) {
        if (range[4] !== undefined) {
          for (const entry of range[4].matchAll(/<([0-9A-Fa-f]+)>/g)) {
            characters += fromHex(entry[1] ?? "");
          }
          continue;
        }
        const count = Number.parseInt(range[2] ?? "0", 16) - Number.parseInt(range[1] ?? "0", 16);
        const first = Number.parseInt(range[3] ?? "0", 16);
        for (let offset = 0; offset <= Math.min(count, 255); offset += 1) {
          characters += String.fromCharCode(first + offset);
        }
      }
    }
  }
  return { characters, drawsText };
}

const words = "Selectable pricing";
const still = decodeCanvasBlock({
  blockId: "still",
  schemaVersion: 18,
  kind: "design",
  title: "Still",
  size: "phone",
  frames: [{ frameId: "pricing", title: "Pricing", html: `<h1>${words}</h1>` }],
}) as CanvasDesignBlock;
const printed = renderCanvasDesignExportFrames(still);
const printRoot = mkdtempSync(join(tmpdir(), "octant-export-print-smoke-"));
let printedText: { readonly characters: string; readonly drawsText: boolean } = {
  characters: "",
  drawsText: false,
};
try {
  const renderer = createPlaywrightCanvasPreviewRenderer({
    webAssetsPath: printRoot,
    executableCandidates: [executable],
  });
  const outcome =
    printed === undefined
      ? undefined
      : await renderer.renderPictures({
          format: "pdf",
          theme: "light",
          subject: {
            kind: "frames",
            frames: printed.map((frame) => ({
              page: frame.page,
              sandbox: frame.sandbox,
              width: frame.width ?? 390,
              height: frame.height,
            })),
          },
        });
  const pdf = outcome?.kind === "rendered" ? outcome.files[0] : undefined;
  if (pdf !== undefined) printedText = pdfText(pdf);
} finally {
  rmSync(printRoot, { recursive: true, force: true });
}

const results = {
  prototypeRan: marker === "ran",
  documentStillOpen: stillThere === "Exported prototype",
  nothingReachedTheListener: arrivals.length === 0,
  printedFrameDrawsText: printedText.drawsText,
  printedFrameKeepsItsWords: [...words.replace(/\s/g, "")].every((character) =>
    printedText.characters.includes(character),
  ),
};
const failed = Object.entries(results).filter(([, ok]) => !ok);
console.log(
  JSON.stringify(
    {
      status: failed.length === 0 ? "passed" : "failed",
      arrivals,
      assertions: results,
      failures: failed.map(([name]) => name),
    },
    null,
    2,
  ),
);
process.exit(failed.length === 0 ? 0 : 1);
