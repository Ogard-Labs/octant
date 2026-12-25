import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer } from "vite";
import { expect, it } from "vitest";
import { findLayoutFaults } from "./layoutFaults.test-support";
import { verifyThreadReturn } from "./threadReturn.test-support";
import { verifyPdfReading } from "./pdfReading.test-support";
import { verifyWorkbookReading } from "./workbookReading.test-support";
import { verifyCloudDocumentReading } from "./cloudDocumentReading.test-support";
import { verifyPairedDraftPurge } from "./pairedDraftPurge.test-support";
import { updateMode, visualShard, visualShots, WIDE } from "./sceneList";

/**
 * Draws the key screens in a pinned Chromium and compares each picture with
 * its baseline in `apps/web/visual-baselines`. Gated like the other rendered
 * checks, so ordinary local unit runs do not launch a browser. Baselines are
 * drawn in CI (fonts and anti-aliasing differ on a Mac); see
 * DESIGN.md Enforcement for how an intended change is approved.
 *
 *   OCTANT_VISUAL_CHECK=1        run
 *   OCTANT_VISUAL_UPDATE=1       write the baselines of pictures that changed or are missing
 *   OCTANT_VISUAL_UPDATE=all     write every baseline
 *   OCTANT_QA_ARTIFACTS          where actual, baseline and diff pictures go
 *   OCTANT_BROWSER_EXECUTABLE    a browser to use instead of playwright's own Chromium
 *   OCTANT_VISUAL_SHARD          draw only one part of the pictures, e.g. "1/2"
 */

/**
 * How many pixels may differ before the picture counts as changed. A one-word
 * or one-icon change moves far more; the logged noise of an unchanged screen
 * shows how much room this leaves.
 */
const PIXEL_LIMIT = 50;
/** The clock every scene sees. */
const FIXED_TIME = new Date("2026-08-18T09:00:00.000Z");
/** Bounded context concurrency so the 4-vCPU runner renders shots in parallel without thrashing. */
const VISUAL_CONCURRENCY = 4;

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const baselineDir = resolve(webRoot, "visual-baselines");

interface Comparison {
  readonly sizesMatch: boolean;
  readonly actualSize: string;
  readonly baselineSize: string;
  readonly differing: number;
  readonly total: number;
  readonly diff: string;
}

/** Draws both pictures on canvases and counts the pixels that differ visibly. */
async function compare(
  page: Page,
  actual: Buffer,
  baseline: Buffer,
  tolerance: number,
): Promise<Comparison> {
  return page.evaluate(
    async ({ actualUrl, baselineUrl, tolerance }) => {
      const load = (url: string) =>
        new Promise<HTMLImageElement>((resolveImage, reject) => {
          const image = new Image();
          image.onload = () => resolveImage(image);
          image.onerror = () => reject(new Error("A picture could not be decoded."));
          image.src = url;
        });
      const [a, b] = await Promise.all([load(actualUrl), load(baselineUrl)]);
      const size = (image: HTMLImageElement) => `${image.naturalWidth}x${image.naturalHeight}`;
      if (a.naturalWidth !== b.naturalWidth || a.naturalHeight !== b.naturalHeight) {
        return {
          sizesMatch: false,
          actualSize: size(a),
          baselineSize: size(b),
          differing: 0,
          total: 0,
          diff: "",
        };
      }
      const { naturalWidth: width, naturalHeight: height } = a;
      const pixels = (image: HTMLImageElement) => {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (context === null) throw new Error("No canvas context.");
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, width, height);
      };
      const left = pixels(a);
      const right = pixels(b);
      const out = new ImageData(width, height);
      let differing = 0;
      for (let index = 0; index < left.data.length; index += 4) {
        const delta = Math.max(
          Math.abs((left.data[index] ?? 0) - (right.data[index] ?? 0)),
          Math.abs((left.data[index + 1] ?? 0) - (right.data[index + 1] ?? 0)),
          Math.abs((left.data[index + 2] ?? 0) - (right.data[index + 2] ?? 0)),
          Math.abs((left.data[index + 3] ?? 0) - (right.data[index + 3] ?? 0)),
        );
        if (delta > tolerance) {
          differing += 1;
          out.data[index] = 255;
          out.data[index + 1] = 0;
          out.data[index + 2] = 0;
          out.data[index + 3] = 255;
        } else {
          // The unchanged picture, faded, so the red reads against its context.
          out.data[index] = 255 - Math.round(0.25 * (255 - (right.data[index] ?? 0)));
          out.data[index + 1] = 255 - Math.round(0.25 * (255 - (right.data[index + 1] ?? 0)));
          out.data[index + 2] = 255 - Math.round(0.25 * (255 - (right.data[index + 2] ?? 0)));
          out.data[index + 3] = 255;
        }
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d")?.putImageData(out, 0, 0);
      return {
        sizesMatch: true,
        actualSize: size(a),
        baselineSize: size(b),
        differing,
        total: width * height,
        diff: canvas.toDataURL("image/png").replace(/^data:image\/png;base64,/, ""),
      };
    },
    {
      actualUrl: `data:image/png;base64,${actual.toString("base64")}`,
      baselineUrl: `data:image/png;base64,${baseline.toString("base64")}`,
      tolerance,
    },
  );
}

/**
 * The page's requests still on their way, and a wait for none to be. A part
 * that loads after the window (the rail's usage ring, the composer's Add menu)
 * is asked for once its scene has drawn, and the scene's own settling waits a
 * few frames, not for that answer. On a busy runner the answer came after the
 * picture: one run drew the face with its ring and the Add menu's button, the
 * next drew neither, 930 pixels apart, on code nothing had changed.
 */
function trackLoading(page: Page): { readonly quiet: (shotName: string) => Promise<void> } {
  const pending = new Set<string>();
  let serial = 0;
  const keys = new WeakMap<object, string>();
  page.on("request", (request) => {
    const key = `${String((serial += 1))} ${request.url()}`;
    keys.set(request, key);
    pending.add(key);
  });
  const ended = (request: object) => {
    const key = keys.get(request);
    if (key !== undefined) pending.delete(key);
  };
  page.on("requestfinished", ended);
  page.on("requestfailed", ended);
  // Two frames: what an answer that just arrived needs to be drawn, and to ask
  // for the next part if it has one.
  const frames = () =>
    page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
  return {
    quiet: async (shotName) => {
      const deadline = Date.now() + 30_000;
      let calm = 0;
      while (calm < 2) {
        await frames();
        calm = pending.size === 0 ? calm + 1 : 0;
        if (calm < 2 && Date.now() > deadline) {
          throw new Error(
            `${shotName} was still loading ${[...pending].map((key) => key.replace(/^\d+ /, "")).join(", ")}`,
          );
        }
      }
    },
  };
}

it.runIf(process.env.OCTANT_VISUAL_CHECK === "1")(
  "draws the key screens the way their baselines say",
  { timeout: 610_000 },
  async () => {
    const mode = updateMode(process.env.OCTANT_VISUAL_UPDATE);
    const update = mode !== "off";
    const artifacts = resolve(
      process.env.OCTANT_QA_ARTIFACTS ?? resolve(webRoot, "../../.artifacts/visual-check"),
    );
    await mkdir(artifacts, { recursive: true });
    await mkdir(baselineDir, { recursive: true });
    const server = await createServer({
      root: webRoot,
      server: { host: "127.0.0.1", port: 0 },
      logLevel: "error",
    });
    let browser: Browser | undefined;
    let closing: Promise<void> | undefined;
    const close = () => {
      closing ??= (async () => {
        try {
          if (browser !== undefined) {
            const owned = browser;
            const force = setTimeout(() => void owned.close().catch(() => undefined), 3000);
            try {
              await owned.close();
            } finally {
              clearTimeout(force);
            }
          }
        } finally {
          await server.close();
        }
      })();
      return closing;
    };
    const stop = () => void close();
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    // Bounds a hung run, so it has to stay ahead of a shard's draw: a scene
    // list that outgrows it dies mid-shot as a closed browser, not a timeout.
    // The 74 pictures before the ground scenes took about 260 s on the CI
    // runner; at 232 pictures, half of them took 568 s and the other half ran
    // out, and three shards of 228 took up to 428 s, so at 252 CI draws them
    // in four shards; four of 94 took up to 576 s and one ran out, so at 376
    // it draws them in six. At 542 drawings (the measured Settings pages among
    // them) seven shards of 77 took 284 s to 489 s and one, on a runner half
    // as fast as the quickest, ran out, so it draws them in ten. Add a shard,
    // not time, when a shard nears it.
    const lifetime = setTimeout(stop, 600_000);
    const changed: string[] = [];
    const missing: string[] = [];
    const written: string[] = [];
    // Pixels that differed on a screen that still passed, for tuning the limit.
    const noise: string[] = [];
    try {
      await server.listen();
      const address = server.httpServer?.address();
      if (address === undefined || address === null || typeof address === "string")
        throw Error("The visual check's dev server did not bind its loopback port.");
      const origin = `http://127.0.0.1:${String(address.port)}`;
      const executablePath = process.env.OCTANT_BROWSER_EXECUTABLE;
      if (executablePath !== undefined) expect(existsSync(executablePath)).toBe(true);
      browser = await chromium.launch({
        headless: true,
        timeout: 30_000,
        ...(executablePath === undefined ? {} : { executablePath }),
        args: ["--font-render-hinting=none", "--force-color-profile=srgb", "--disable-lcd-text"],
      });
      browser.once("disconnected", stop);
      // One visit first: Vite's first load of a dependency can reload the page,
      // and that must not land in the middle of a shot.
      const warm = await browser.newContext({ viewport: WIDE });
      try {
        await warm.route("**/*", (route) =>
          new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
        );
        const warmPage = await warm.newPage();
        await warmPage.goto(`${origin}/visual-check.html?scene=new-thread&scheme=dark`, {
          timeout: 60_000,
        });
        await warmPage.waitForSelector("html[data-visual-ready='true']", { timeout: 60_000 });
        await verifyPairedDraftPurge(warmPage);

        // The narrowest baseline is 760px. A split pane can leave less room
        // than the full composer context row normally takes.
        await warmPage.setViewportSize({ width: 320, height: WIDE.height });
        const project = warmPage.getByRole("button", {
          name: "Project: Octant",
        });
        const bounds = await project.boundingBox();
        if (bounds === null) throw new Error("The Project picker is hidden in a narrow draft.");
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
        if ((visualShard(process.env.OCTANT_VISUAL_SHARD)?.index ?? 1) === 1)
          await verifyThreadReturn(warmPage, artifacts);
        if ((visualShard(process.env.OCTANT_VISUAL_SHARD)?.index ?? 2) === 2)
          await verifyPdfReading(warmPage, artifacts);
        if ((visualShard(process.env.OCTANT_VISUAL_SHARD)?.index ?? 3) === 3)
          await verifyWorkbookReading(warmPage, artifacts);
        if ((visualShard(process.env.OCTANT_VISUAL_SHARD)?.index ?? 4) === 4)
          await verifyCloudDocumentReading(warmPage, artifacts);
      } finally {
        await warm.close();
      }
      interface ShotOutcome {
        readonly changed?: string;
        readonly missing?: string;
        readonly written?: string;
        readonly noise?: string;
        readonly failures: ReadonlyArray<string>;
      }
      const allShots = visualShots(visualShard(process.env.OCTANT_VISUAL_SHARD));
      // A shard past the end of the list would pass having compared nothing.
      expect(allShots.length, "This shard holds no pictures to compare.").toBeGreaterThan(0);
      const outcomes: Array<ShotOutcome | undefined> = Array.from({ length: allShots.length });
      let nextIndex = 0;
      const ownedBrowser = browser;
      const runWorker = async (): Promise<void> => {
        const comparer = await ownedBrowser.newPage();
        try {
          for (;;) {
            const index = nextIndex;
            nextIndex += 1;
            const shot = allShots[index];
            if (shot === undefined) return;
            const shotFailures: string[] = [];
            const context = await ownedBrowser.newContext({
              viewport: shot.size,
              deviceScaleFactor: 1,
              colorScheme: shot.scheme,
              reducedMotion: shot.motion ? "no-preference" : "reduce",
              locale: "en-US",
              timezoneId: "UTC",
            });
            try {
              await context.clock.setFixedTime(FIXED_TIME);
              // Only the dev server answers: a font or picture from the network
              // would make the picture depend on it.
              await context.route("**/*", (route) =>
                new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
              );
              const page = await context.newPage();
              page.on("pageerror", (error) => shotFailures.push(`${shot.name}: ${error.message}`));
              const loading = trackLoading(page);
              // Four workers share one Vite dev server on CI; a cold chunk transform can push
              // load past Playwright's 30 s default (observed on home-empty in shard 4/4).
              await page.goto(
                `${origin}/visual-check.html?scene=${shot.scene}&scheme=${shot.scheme}`,
                { timeout: 60_000 },
              );
              // The bare timeout named neither the picture nor why its scene never
              // settled, and a scene step that throws while finishing shows only
              // as a page error, so both go with it.
              await page
                .waitForSelector("html[data-visual-ready='true']", { timeout: 30_000 })
                .catch((error: unknown) => {
                  throw new Error(
                    `${shot.name} never became ready to picture` +
                      (shotFailures.length === 0
                        ? "; the page reported no error."
                        : `; the page reported: ${shotFailures.join(" | ")}`),
                    { cause: error },
                  );
                });
              // Headless Chromium on Linux rests its pointer in the window's corner,
              // where it lit the sidebar's grab edge and tinted a page's first
              // row. Out of the window it hovers nothing; a scene that hovers
              // sends its own events, which this move does not touch.
              await page.mouse.move(-1, -1);
              await loading.quiet(shot.name);
              // Measured, not compared, so no baseline can approve one (layoutFaults.test-support.ts).
              for (const fault of await page.evaluate(findLayoutFaults))
                shotFailures.push(`${shot.name}: ${fault}`);
              const actual = shot.picture
                ? await page.screenshot({ animations: "disabled", caret: "hide" })
                : undefined;
              for (const size of shot.measureAt) {
                await page.setViewportSize(size);
                await page.evaluate(
                  () =>
                    new Promise<void>((done) =>
                      requestAnimationFrame(() => requestAnimationFrame(() => done())),
                    ),
                );
                for (const fault of await page.evaluate(findLayoutFaults))
                  shotFailures.push(
                    `${shot.scene} at ${String(size.width)}x${String(size.height)}: ${fault}`,
                  );
              }
              if (shot.scene === "shell-sidebar-rows") {
                // Give the title exactly its natural width. A fixed percentage cap
                // used to wrap "Windows" above the clip even with space for it.
                const hidden = await page.evaluate(() => {
                  const tail = document.querySelector<HTMLElement>(
                    ".sidebar-navigation__thread-title > .middle-truncated-text__tail",
                  );
                  const title = tail?.parentElement;
                  const head = tail?.previousElementSibling;
                  const ending = tail?.querySelector("bdi");
                  if (!title || !head || !tail || !ending) throw new Error("Missing split title");
                  head.textContent = "Fix list in the ";
                  ending.textContent = "Windows Server";
                  title.style.flex = "none";
                  title.style.width = "max-content";
                  title.style.maxWidth = "none";
                  return ending.getBoundingClientRect().top < tail.getBoundingClientRect().top - 1;
                });
                expect(hidden, "The whole title fits, including Windows Server").toBe(false);
                // The fullest row: a pull request, its stack and two issues with a long
                // key. Two pixels too few once sent the whole ticket off the line. The
                // smaller window caps the sidebar, so its row keeps the ticket alone.
                const issue = await page.evaluate(() => {
                  const chip = document.querySelector<HTMLElement>(
                    ".sidebar-navigation__thread-detail > [data-count='issue-key']",
                  );
                  const key = chip?.querySelector(".sidebar-navigation__thread-issue-key");
                  const shell = chip?.closest<HTMLElement>(".shell-frame");
                  if (!chip?.parentElement || !key || !shell) throw new Error("Missing issue chip");
                  const line = chip.parentElement;
                  const onLine = (part: Element) =>
                    part.getBoundingClientRect().top < line.getBoundingClientRect().bottom;
                  return [220, 275, 280].map((width) => {
                    shell.style.setProperty("--octant-sidebar-width", `${String(width)}px`);
                    return { ticket: onLine(chip), key: onLine(key) };
                  });
                });
                const key = shot.size.width >= 1280;
                expect(issue, "The linked issue stays on its row's line").toEqual([
                  { ticket: true, key: false },
                  { ticket: true, key },
                  { ticket: true, key },
                ]);
              }
              if (actual === undefined) {
                outcomes[index] = { failures: shotFailures };
                continue;
              }
              if (shot.measureAt.length > 0) await page.setViewportSize(shot.size);
              // Hit-test the exposed decision with a real pointer. A locator click
              // would wait for an overlay to disappear before sending the press.
              if (shot.scene === "thread-model-picker-seven") {
                const allow = page.locator("button").filter({ hasText: /^Allow once$/ });
                const bounds = await allow.boundingBox();
                if (!bounds) throw new Error("Missing approval beside the model picker");
                const clicks = await allow.evaluateHandle((button) => {
                  const record = { count: 0 };
                  button.addEventListener("click", () => record.count++);
                  return record;
                });
                const press = () =>
                  page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
                await press();
                await page.locator(".composer-model-picker__menu").waitFor({ state: "hidden" });
                expect(await clicks.jsonValue()).toEqual({ count: 0 });
                await page.locator(".composer-model-picker__trigger:focus").waitFor();
                await press();
                expect(await clicks.jsonValue()).toEqual({ count: 1 });
              }
              // Pictures use reduced transparency for stable rasterisation.
              // Exercise live blur separately, after capturing the opaque state.
              if (shot.scene === "composer-attachments" || shot.scene === "code-transcript") {
                const glass = await page.evaluate(() => {
                  const field = document.querySelector(".thread-composer__surface");
                  const transcript = document.querySelector(".transcript-scroll");
                  if (!field || !transcript) throw new Error("Missing thread or composer");
                  const measure = () => ({
                    filter: getComputedStyle(field).backdropFilter,
                    overlap:
                      transcript.getBoundingClientRect().bottom - field.getBoundingClientRect().top,
                  });
                  const opaque = measure();
                  document.documentElement.dataset.octantReducedTransparency = "false";
                  return { opaque, clear: measure() };
                });
                expect(glass.opaque.filter).toBe("none");
                expect(glass.opaque.overlap).toBeLessThanOrEqual(0);
                expect(glass.clear.filter).toContain("blur(");
                expect(glass.clear.overlap).toBeGreaterThan(0);
              }
              if (shot.scene === "thread-ground-everywhere") {
                const controls = await page.evaluate(() => {
                  const field = document.querySelector(".thread-composer__surface");
                  if (!field) throw new Error("Missing composer over artwork");
                  return getComputedStyle(field).backgroundImage;
                });
                expect(controls).toContain("linear-gradient(");
              }
              const baselinePath = resolve(baselineDir, `${shot.name}.png`);
              const actualPath = resolve(artifacts, `${shot.name}.actual.png`);
              const baseline = existsSync(baselinePath) ? await readFile(baselinePath) : undefined;
              if (baseline === undefined) {
                await writeFile(actualPath, actual);
                if (!update) {
                  outcomes[index] = { missing: shot.name, failures: shotFailures };
                } else {
                  await writeFile(baselinePath, actual);
                  outcomes[index] = { written: shot.name, failures: shotFailures };
                }
                continue;
              }
              if (mode === "all") {
                await writeFile(actualPath, actual);
                await writeFile(baselinePath, actual);
                outcomes[index] = { written: shot.name, failures: shotFailures };
                continue;
              }
              if (actual.equals(baseline)) {
                outcomes[index] = { failures: shotFailures };
                continue;
              }
              const result = await compare(comparer, actual, baseline, shot.tolerance);
              if (result.sizesMatch && result.differing <= PIXEL_LIMIT) {
                outcomes[index] = {
                  noise: `${shot.name}=${String(result.differing)}`,
                  failures: shotFailures,
                };
                continue;
              }
              await writeFile(actualPath, actual);
              if (update) {
                await writeFile(baselinePath, actual);
                outcomes[index] = { written: shot.name, failures: shotFailures };
                continue;
              }
              await writeFile(resolve(artifacts, `${shot.name}.baseline.png`), baseline);
              if (result.sizesMatch)
                await writeFile(
                  resolve(artifacts, `${shot.name}.diff.png`),
                  Buffer.from(result.diff, "base64"),
                );
              outcomes[index] = {
                changed: result.sizesMatch
                  ? `${shot.name} (${String(result.differing)} pixels differ)`
                  : `${shot.name} (size ${result.actualSize}, baseline ${result.baselineSize})`,
                failures: shotFailures,
              };
            } finally {
              await context.close();
            }
          }
        } finally {
          await comparer.close().catch(() => undefined);
        }
      };
      const workerCount = Math.min(VISUAL_CONCURRENCY, allShots.length);
      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
      const failures: string[] = [];
      for (const outcome of outcomes) {
        if (outcome === undefined) continue;
        failures.push(...outcome.failures);
        if (outcome.changed !== undefined) changed.push(outcome.changed);
        if (outcome.missing !== undefined) missing.push(outcome.missing);
        if (outcome.written !== undefined) written.push(outcome.written);
        if (outcome.noise !== undefined) noise.push(outcome.noise);
      }
      console.log(
        `Noise on passing screens (pixels, limit ${String(PIXEL_LIMIT)}): ${noise.length === 0 ? "none" : noise.join(", ")}`,
      );
      if (written.length > 0)
        console.log(`Wrote ${String(written.length)} baselines: ${written.join(", ")}`);
      expect(failures).toEqual([]);
      const problems = [
        ...(changed.length === 0
          ? []
          : [`These screens changed visibly:\n  ${changed.join("\n  ")}`]),
        ...(missing.length === 0
          ? []
          : [`These screens have no baseline yet:\n  ${missing.join("\n  ")}`]),
      ];
      if (problems.length > 0) {
        throw new Error(
          `${problems.join("\n")}\nThe actual, baseline and diff pictures are in ${artifacts}.\nIntended? Add the \`design change\` label, then commit the new pictures with \`bun scripts/visual-baselines-from-ci.ts <run id>\`.`,
        );
      }
    } finally {
      clearTimeout(lifetime);
      process.removeListener("SIGTERM", stop);
      process.removeListener("SIGINT", stop);
      await close();
      expect(server.httpServer?.listening ?? false).toBe(false);
    }
  },
);
