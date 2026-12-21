// Recording a player through the browser's capture of this tab, in a real
// Chrome.
//
// Builds the renderer's tab recording for the browser, serves it on this
// computer's loopback with a page that holds a moving player beside other
// content, and presses Record there. Chrome's test switches stand in for the
// person at the share prompt, and pick one of two answers:
//
// - This tab. Chrome's fake media UI grants the tab that asks, without the
//   prompt. Recording must be offered, the capture limited to the player with
//   Element Capture where this Chrome has it (the crop otherwise), and the
//   saved video's picture must be the player's size, not the page's, which
//   proves the limit took.
// - Another tab. A second tab is open in the same browser, and the prompt's
//   automatic choice by title picks it. The capture is a browser tab, so only
//   the limits can tell it is not this one: neither may take, and nothing may
//   be recorded.
//
// The fake media UI is left off the second run: it answers before the prompt
// does, with the tab that asks, so no choice the prompt makes would count.
// Chrome's prompt for the current tab ignores the automatic choice by title
// and waits for a person, so the second run asks without `preferCurrentTab`:
// the check under test reads what the prompt handed over, whichever prompt
// that was, and every other option is the one the renderer asks with.
//
// Closing the prompt, a window, a screen, and sound are covered by the unit
// tests; picking a window or a screen here would need the runner's screen
// recording consent.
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

/** The other tab's title, which the prompt's automatic choice matches. */
const OTHER_TITLE = "octant-smoke-other-tab";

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
  /* As the player's own stylesheet: Element Capture records the marked element alone. */
  [data-octant-recording-target] { isolation: isolate; transform-style: flat; }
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
  const real = browserTabCapture();
  window.smokeSupport = tabRecordingSupport(real);
  window.smokeElementCapture = real.restrictTo !== undefined;
  // What the prompt handed over, and how each limit answered, for the log.
  const seen = {};
  window.smokeSeen = seen;
  // The run that picks another tab asks the prompt that lists every tab.
  const anyTab = new URLSearchParams(location.search).has("any-tab");
  const port = {
    ...real,
    getDisplayMedia: async (options) => {
      const { preferCurrentTab, ...listed } = options;
      seen.preferCurrentTab = anyTab ? false : preferCurrentTab;
      const stream = await real.getDisplayMedia(anyTab ? listed : options);
      const [track] = stream.getVideoTracks();
      seen.surface = track === undefined ? null : track.getSettings().displaySurface;
      seen.label = track === undefined ? null : track.label;
      // The other tab names itself, so the log says which tab was captured.
      seen.handle =
        track === undefined || typeof track.getCaptureHandle !== "function"
          ? null
          : track.getCaptureHandle();
      seen.audioTracks = stream.getAudioTracks().length;
      return stream;
    },
    ...(real.restrictTo === undefined
      ? {}
      : {
          restrictTo: async (track, element) => {
            try {
              await real.restrictTo(track, element);
              seen.restrict = "took";
            } catch (error) {
              seen.restrict = String(error && error.name) + ": " + String(error && error.message);
              throw error;
            }
          },
        }),
    cropTo: async (track, element) => {
      try {
        await real.cropTo(track, element);
        seen.crop = "took";
      } catch (error) {
        seen.crop = String(error && error.name) + ": " + String(error && error.message);
        throw error;
      }
    },
  };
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
        limit: started.limit,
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

const OTHER_PAGE = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>${OTHER_TITLE}</title></head>
<body style="margin: 0; height: 100vh; background: #b22; color: #fff; font: 32px system-ui">
<p>Another tab</p>
<script>
  navigator.mediaDevices.setCaptureHandleConfig?.({ handle: "other-tab", permittedOrigins: ["*"] });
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
  | { readonly kind: "timeout" }
  | { readonly kind: "threw"; readonly message: string }
  | {
      readonly kind: "recorded";
      readonly limit: "element" | "region";
      readonly extension: string;
      readonly bytes: number;
      readonly picture: { readonly width: number; readonly height: number };
    };

interface Seen {
  readonly preferCurrentTab?: boolean;
  readonly surface?: string | null;
  readonly label?: string | null;
  readonly handle?: unknown;
  readonly audioTracks?: number;
  readonly restrict?: string;
  readonly crop?: string;
}

async function pressRecord(
  executablePath: string,
  origin: string,
  picks: "this-tab" | "other-tab",
): Promise<{
  readonly support: unknown;
  readonly elementCapture: boolean;
  readonly seen: Seen;
  readonly result: Result;
}> {
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args:
      picks === "this-tab"
        ? ["--use-fake-ui-for-media-stream"]
        : [`--auto-select-tab-capture-source-by-title=${OTHER_TITLE}`],
  });
  try {
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    if (picks === "other-tab") {
      const other = await context.newPage();
      await other.goto(`${origin}/other`);
      // The prompt matches the tab's title, so it must be in place before anyone asks.
      const title = await other.title();
      if (title !== OTHER_TITLE) throw new Error(`The other tab reads "${title}".`);
    }
    const page = await context.newPage();
    await page.goto(picks === "other-tab" ? `${origin}/?any-tab` : `${origin}/`);
    await page.bringToFront();
    await page.waitForFunction(() => "smokeSupport" in window, undefined, { timeout: 10_000 });
    const support = await page.evaluate(() => Reflect.get(window, "smokeSupport"));
    const elementCapture = await page.evaluate(
      () => Reflect.get(window, "smokeElementCapture") === true,
    );
    // A real press, so the page holds the activation the share prompt needs.
    await page.click("#record");
    const answered = await page
      .waitForFunction(() => "smokeResult" in window, undefined, { timeout: 20_000 })
      .then(
        () => true,
        () => false,
      );
    const seen: Seen = await page.evaluate(() => Reflect.get(window, "smokeSeen"));
    const result: Result = answered
      ? await page.evaluate(() => Reflect.get(window, "smokeResult"))
      : { kind: "timeout" };
    return { support, elementCapture, seen, result };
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
        if (path === "/other") {
          return new Response(OTHER_PAGE, { headers: { "content-type": "text/html" } });
        }
        return new Response("Not found", { status: 404 });
      },
    });
  })();
  const failures: string[] = [];
  try {
    const origin = `http://127.0.0.1:${server.port}`;
    const accepted = await pressRecord(executablePath, origin, "this-tab");
    if (JSON.stringify(accepted.support) !== JSON.stringify({ kind: "available" })) {
      failures.push(`Recording was not offered: ${JSON.stringify(accepted.support)}`);
    }
    const recorded = accepted.result;
    if (recorded.kind !== "recorded") {
      failures.push(`Picking this tab recorded nothing: ${JSON.stringify(recorded)}`);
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
    // Element Capture where this Chrome has it; the crop only where it does not.
    const expected = accepted.elementCapture ? "element" : "region";
    if (recorded.kind === "recorded" && recorded.limit !== expected) {
      failures.push(
        `The recording was limited by ${recorded.limit}, not ${expected}: ${JSON.stringify(accepted.seen)}`,
      );
    }
    if (accepted.seen.restrict !== "took" && accepted.seen.crop !== "took") {
      failures.push(`No limit took on this tab: ${JSON.stringify(accepted.seen)}`);
    }
    const elsewhere = await pressRecord(executablePath, origin, "other-tab");
    // The prompt must have handed over a tab, or the run proves nothing about the crop.
    if (elsewhere.seen.surface !== "browser") {
      failures.push(`The prompt did not pick the other tab: ${JSON.stringify(elsewhere.seen)}`);
    }
    if (elsewhere.seen.restrict === "took" || elsewhere.seen.crop === "took") {
      failures.push(`A limit took on another tab: ${JSON.stringify(elsewhere.seen)}`);
    }
    if (
      elsewhere.result.kind !== "refused" ||
      elsewhere.result.message !==
        "Nothing was recorded: that was not this tab. To record, choose this tab when the browser asks."
    ) {
      failures.push(`Picking another tab was not refused: ${JSON.stringify(elsewhere.result)}`);
    }
    console.log(
      JSON.stringify({
        status: failures.length === 0 ? "passed" : "failed",
        executable: executablePath,
        elementCapture: accepted.elementCapture,
        thisTab: { seen: accepted.seen, result: accepted.result },
        otherTab: { seen: elsewhere.seen, result: elsewhere.result },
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
