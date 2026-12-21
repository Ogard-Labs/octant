// Recording a player through the browser's capture of this tab, in a real
// Chrome.
//
// Builds the renderer's tab recording for the browser, serves it on this
// computer's loopback with a page that holds a moving player beside other
// content, and presses Record there. Chrome's test switches stand in for the
// person at the share prompt: one run accepts this tab, the other refuses it.
//
// The accepting run must find recording offered, record the player, and save
// a video whose picture is the player's size, not the page's, which proves the
// crop took. The refusing run must record nothing and say the prompt was
// closed.
//
// Run: bun scripts/smoke-tab-recording.ts
// Exits 2 with an explanation if no Chrome executable is found.

import { constants } from "node:fs";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";

const CHROME_CANDIDATES = [
  ...(process.env.OCTANT_BROWSER_EXECUTABLE === undefined
    ? []
    : [process.env.OCTANT_BROWSER_EXECUTABLE]),
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

/** The player's size on the page, which a cropped video keeps. */
const PLAYER = { width: 320, height: 200 };
const VIEWPORT = { width: 1000, height: 700 };

const PAGE = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Tab recording smoke</title>
<style>
  body { margin: 0; font: 16px system-ui; background: #f4f4f4; }
  #outside { height: 120px; padding: 16px; background: #222; color: #fff; }
  #player { width: ${PLAYER.width}px; height: ${PLAYER.height}px; margin: 40px; display: grid; place-items: center; font-size: 48px; }
</style>
</head>
<body>
<div id="outside">Not the player</div>
<div id="player">0</div>
<button id="record" type="button">Record</button>
<script type="module">
  import { browserTabCapture, captureThisTab, tabRecordingSupport } from "/tabRecording.js";
  const player = document.getElementById("player");
  let frame = 0;
  // The player moves on every frame, so the capture always has a new picture.
  const move = () => {
    frame += 1;
    player.textContent = String(frame);
    player.style.background = "hsl(" + ((frame * 7) % 360) + " 70% 60%)";
    requestAnimationFrame(move);
  };
  requestAnimationFrame(move);
  const port = browserTabCapture();
  window.smokeSupport = tabRecordingSupport(port);
  const dimensions = (video) =>
    new Promise((resolve, reject) => {
      const element = document.createElement("video");
      element.muted = true;
      element.onloadedmetadata = () =>
        resolve({ width: element.videoWidth, height: element.videoHeight });
      element.onerror = () => reject(new Error("The saved video does not play."));
      element.src = URL.createObjectURL(video);
    });
  document.getElementById("record").addEventListener("click", async () => {
    try {
      const captured = await captureThisTab(port);
      if (captured.kind === "refused") {
        window.smokeResult = { kind: "refused", message: captured.message };
        return;
      }
      const started = await captured.capture.record(player, 2);
      if (started.kind === "refused") {
        window.smokeResult = { kind: "refused", message: started.message };
        return;
      }
      const outcome = await started.recording.outcome;
      if (outcome.kind !== "recorded") {
        window.smokeResult = { kind: "failed" };
        return;
      }
      window.smokeResult = {
        kind: "recorded",
        extension: outcome.extension,
        bytes: outcome.video.size,
        picture: await dimensions(outcome.video),
      };
    } catch (error) {
      window.smokeResult = { kind: "threw", message: String(error) };
    }
  });
</script>
</body>
</html>`;

async function findChrome(): Promise<string | undefined> {
  for (const candidate of CHROME_CANDIDATES) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // try the next one
    }
  }
  return undefined;
}

type Result =
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "failed" }
  | { readonly kind: "threw"; readonly message: string }
  | {
      readonly kind: "recorded";
      readonly extension: string;
      readonly bytes: number;
      readonly picture: { readonly width: number; readonly height: number };
    };

async function pressRecord(
  executablePath: string,
  origin: string,
  answer: "accept" | "reject",
): Promise<{ readonly support: unknown; readonly result: Result }> {
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: [`--auto-${answer}-this-tab-capture`, "--use-fake-ui-for-media-stream"],
  });
  try {
    const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    await page.goto(`${origin}/`);
    await page.waitForFunction(() => "smokeSupport" in window, undefined, { timeout: 10_000 });
    const support = await page.evaluate(() => Reflect.get(window, "smokeSupport"));
    // A real press, so the page holds the activation the share prompt needs.
    await page.click("#record");
    await page.waitForFunction(() => "smokeResult" in window, undefined, { timeout: 30_000 });
    const result: Result = await page.evaluate(() => Reflect.get(window, "smokeResult"));
    return { support, result };
  } finally {
    await browser.close();
  }
}

async function main(): Promise<number> {
  const executablePath = await findChrome();
  if (executablePath === undefined) {
    console.error(JSON.stringify({ status: "skipped", reason: "no Chrome executable was found" }));
    return 2;
  }
  const out = await mkdtemp(join(tmpdir(), "octant-tab-recording-"));
  const server = await (async () => {
    const build = await Bun.build({
      entrypoints: [resolve("apps/web/src/canvas/tabRecording.ts")],
      target: "browser",
      format: "esm",
      outdir: out,
      naming: "tabRecording.js",
    });
    if (!build.success) throw new Error("The tab recording module could not be built.");
    const script = await readFile(join(out, "tabRecording.js"), "utf8");
    return Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/tabRecording.js") {
          return new Response(script, { headers: { "content-type": "text/javascript" } });
        }
        if (path === "/") return new Response(PAGE, { headers: { "content-type": "text/html" } });
        return new Response("Not found", { status: 404 });
      },
    });
  })();
  const failures: string[] = [];
  try {
    const origin = `http://127.0.0.1:${server.port}`;
    const accepted = await pressRecord(executablePath, origin, "accept");
    if (JSON.stringify(accepted.support) !== JSON.stringify({ kind: "available" })) {
      failures.push(`Recording was not offered: ${JSON.stringify(accepted.support)}`);
    }
    const recorded = accepted.result;
    if (recorded.kind !== "recorded") {
      failures.push(`Accepting this tab recorded nothing: ${JSON.stringify(recorded)}`);
    } else {
      if (recorded.bytes <= 0) failures.push("The saved video is empty.");
      // The crop keeps the player alone: a picture the page's size means it did not take.
      const { width, height } = recorded.picture;
      if (Math.abs(width - PLAYER.width) > 4 || Math.abs(height - PLAYER.height) > 4) {
        failures.push(
          `The video is ${width}×${height}, not the player's ${PLAYER.width}×${PLAYER.height}.`,
        );
      }
    }
    const rejected = await pressRecord(executablePath, origin, "reject");
    if (
      rejected.result.kind !== "refused" ||
      rejected.result.message !== "Nothing was recorded: the browser's prompt was closed."
    ) {
      failures.push(`Refusing the prompt did not refuse: ${JSON.stringify(rejected.result)}`);
    }
    console.log(
      JSON.stringify({
        status: failures.length === 0 ? "passed" : "failed",
        executable: executablePath,
        accepted: accepted.result,
        rejected: rejected.result,
        failures,
      }),
    );
  } finally {
    await server.stop(true);
    await rm(out, { recursive: true, force: true });
  }
  return failures.length === 0 ? 0 : 1;
}

process.exit(await main());
