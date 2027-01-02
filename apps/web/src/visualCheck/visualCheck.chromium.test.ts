import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { expect, it } from "vitest";
import { CHOSEN_PICTURES } from "./chosenPictures.test-support";
import { sceneRequests } from "./sceneRequests.test-support";
import { findLayoutFaults } from "./layoutFaults.test-support";
import { failureOf, pictureFile, reportMarkdown, reportPage } from "./pictureReport.test-support";
import type { PictureChange, PictureReport } from "./pictureReport.test-support";
import { verifyDisplayMasking } from "./displayMasking.test-support";
import { verifyThreadReturn } from "./threadReturn.test-support";
import { verifyPdfReading } from "./pdfReading.test-support";
import { verifySlideReading } from "./slideReading.test-support";
import { verifyWordReading } from "./wordReading.test-support";
import { verifyWorkbookReading } from "./workbookReading.test-support";
import { verifyCloudDocumentReading } from "./cloudDocumentReading.test-support";
import { verifyPairedDraftPurge } from "./pairedDraftPurge.test-support";
import { inShard, picturesOf, visualShard, visualShots, WIDE } from "./sceneList";
import type { SceneMeta, VisualShot } from "./sceneList";

/**
 * Draws the key screens in a pinned Chromium and fails on a broken one. Given a
 * second checkout, it also draws each scene by that checkout's own code and
 * shows the two beside each other. Both are drawn in one run on one machine, so
 * only the code can differ, and the repository keeps no pictures. Gated like
 * the other rendered checks, so ordinary local unit runs do not launch a
 * browser. See DESIGN.md Enforcement.
 *
 *   OCTANT_VISUAL_CHECK=1        run
 *   OCTANT_VISUAL_BASE           the folder of the checkout to compare with, its dependencies
 *                                installed; without it the screens are checked for breakage only
 *   OCTANT_VISUAL_SCENES=all     draw every scene, not only the chosen pictures
 *   OCTANT_VISUAL_SHARD          make only one part of the drawings, e.g. "1/2"
 *   OCTANT_QA_ARTIFACTS          where the pictures and the report go
 *   OCTANT_BROWSER_EXECUTABLE    a browser to use instead of playwright's own Chromium
 */

/**
 * When a picture counts as changed. The same code drawn twice gives the same
 * picture to the byte, or lines a fraction of a pixel away: up to 1,000 pixels
 * off by up to 18 of 255. So a mark or a word that moved is known by a few
 * pixels that differ clearly, by more than the scene's tolerance, and a fill a
 * step lighter by many that differ at all.
 */
const CLEAR_PIXELS = 20;
const FAINT = { channel: 1, pixels: 4000 };
/** The clock every scene sees. */
const FIXED_TIME = new Date("2026-08-18T09:00:00.000Z");
/** Bounded context concurrency so the 4-vCPU runner renders shots in parallel without thrashing. */
const VISUAL_CONCURRENCY = 4;
/** What the scene page sets on its root once the scene may be pictured. */
const READY = "html[data-visual-ready='true']";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** Counts the pixels that differ, clearly and at all, and draws them red over the faded picture. */
async function compare(page: Page, before: Buffer, after: Buffer, tolerance: number) {
  const { clear, faint, difference } = await page.evaluate(
    async ({ beforeUrl, afterUrl, tolerance, faintest }) => {
      const pixels = async (url: string) => {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d");
        if (context === null) throw new Error("No canvas context.");
        context.drawImage(image, 0, 0);
        return { canvas, context, data: context.getImageData(0, 0, canvas.width, canvas.height) };
      };
      const [left, right] = await Promise.all([pixels(beforeUrl), pixels(afterUrl)]);
      const { data } = right.data;
      let clear = 0;
      let faint = 0;
      for (let index = 0; index < data.length; index += 4) {
        let delta = 0;
        for (let channel = index; channel < index + 4; channel += 1) {
          const now = data[channel] ?? 0;
          delta = Math.max(delta, Math.abs(now - (left.data.data[channel] ?? 0)));
          // The unchanged picture, faded, so the red reads against its context.
          data[channel] = 255 - 0.25 * (255 - now);
        }
        if (delta <= faintest) continue;
        faint += 1;
        if (delta > tolerance) clear += 1;
        data.set([255, 0, 0, 255], index);
      }
      right.context.putImageData(right.data, 0, 0);
      return { clear, faint, difference: right.canvas.toDataURL("image/png") };
    },
    {
      beforeUrl: `data:image/png;base64,${before.toString("base64")}`,
      afterUrl: `data:image/png;base64,${after.toString("base64")}`,
      tolerance,
      faintest: FAINT.channel,
    },
  );
  return {
    clear,
    faint,
    difference: Buffer.from(difference.slice(difference.indexOf(",") + 1), "base64"),
  };
}

/** Two frames: what a change that just reached the page needs to be drawn. */
const twoFrames = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );

/**
 * Gives the page another size and waits until the page itself knows it. On a
 * busy runner the new size reaches the layout a moment before the page's
 * resize event. Zen's desk places its cards from that event, so one run
 * measured them where the size before had put them, 104 pixels outside.
 */
async function resizeTo(
  page: Page,
  size: { readonly width: number; readonly height: number },
): Promise<void> {
  await page.setViewportSize(size);
  await page.waitForFunction(
    ({ width, height }) => window.innerWidth === width && window.innerHeight === height,
    { width: size.width, height: size.height },
  );
  await twoFrames(page);
}

/**
 * What is wrong with a page once it has followed its new size. A busy runner
 * has been later with the resize event than the two frames above, and then a
 * desk that was right a moment after was reported as broken. What is still
 * wrong five seconds later is wrong.
 */
async function faultsAtRest(page: Page): Promise<ReadonlyArray<string>> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const faults = await page.evaluate(findLayoutFaults);
    if (faults.length === 0 || Date.now() > deadline) return faults;
    await twoFrames(page);
  }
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
  const { pending, started, ended } = sceneRequests();
  page.on("request", started);
  page.on("requestfinished", ended);
  page.on("requestfailed", ended);
  return {
    quiet: async (shotName) => {
      const deadline = Date.now() + 30_000;
      let calm = 0;
      while (calm < 2) {
        // An answer that just arrived is drawn, and asks for the next part if it has one.
        await twoFrames(page);
        calm = pending.size === 0 ? calm + 1 : 0;
        if (calm < 2 && Date.now() > deadline) {
          throw new Error(`${shotName} was still loading ${[...pending.keys()].join(", ")}`);
        }
      }
    },
  };
}

/** The checkout a change is compared with: its own dev server, and what its code can draw. */
interface Base {
  readonly origin: string;
  readonly scenes: ReadonlyArray<SceneMeta>;
  readonly chosen: ReadonlyArray<string>;
}

/** The checks of reading and returning; each part of a run takes its share of them. */
const READING_CHECKS = [
  verifyThreadReturn,
  verifyDisplayMasking,
  verifyPdfReading,
  verifyWorkbookReading,
  verifyCloudDocumentReading,
  verifyWordReading,
  verifySlideReading,
];

it.runIf(process.env.OCTANT_VISUAL_CHECK === "1")(
  "draws the key screens whole",
  { timeout: 610_000 },
  async () => {
    const shard = visualShard(process.env.OCTANT_VISUAL_SHARD);
    const everyScene = process.env.OCTANT_VISUAL_SCENES === "all";
    const baseFolder = process.env.OCTANT_VISUAL_BASE ?? "";
    const artifacts = resolve(
      process.env.OCTANT_QA_ARTIFACTS ?? resolve(webRoot, "../../.artifacts/visual-check"),
    );
    await mkdir(artifacts, { recursive: true });
    const servers: ViteDevServer[] = [];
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
          await Promise.all(servers.map((server) => server.close()));
        }
      })();
      return closing;
    };
    const stop = () => void close();
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    // Bounds a hung run, so it has to stay ahead of a part's drawings: a list
    // that outgrows it dies mid-shot as a closed browser, not a timeout. Add a
    // part in visual-check.yml, not time, when one nears it.
    const lifetime = setTimeout(stop, 600_000);

    /** Starts a checkout's dev server, so its own code draws its scenes. */
    const serve = async (root: string) => {
      const server = await createServer({
        root,
        server: { host: "127.0.0.1", port: 0 },
        logLevel: "error",
      });
      servers.push(server);
      await server.listen();
      const address = server.httpServer?.address();
      if (address === undefined || address === null || typeof address === "string")
        throw Error("The visual check's dev server did not bind its loopback port.");
      return { server, origin: `http://127.0.0.1:${String(address.port)}` };
    };
    const openBase = async (): Promise<Base | undefined> => {
      if (baseFolder === "") return undefined;
      if (!existsSync(baseFolder)) throw Error(`There is no checkout at ${baseFolder}.`);
      const root = resolve(baseFolder, "apps/web");
      const scenes = resolve(root, "src/visualCheck/sceneList.ts");
      const chosen = resolve(root, "src/visualCheck/chosenPictures.test-support.ts");
      if (!existsSync(scenes)) return undefined;
      const { server, origin } = await serve(root);
      return {
        origin,
        scenes: (await server.ssrLoadModule(scenes)).SCENE_LIST,
        // A base from before the chosen list still draws every scene it has.
        chosen: existsSync(chosen) ? (await server.ssrLoadModule(chosen)).CHOSEN_PICTURES : [],
      };
    };

    try {
      const [{ origin }, base] = await Promise.all([serve(webRoot), openBase()]);
      const executablePath = process.env.OCTANT_BROWSER_EXECUTABLE;
      if (executablePath !== undefined) expect(existsSync(executablePath)).toBe(true);
      const owned = await chromium.launch({
        headless: true,
        timeout: 30_000,
        ...(executablePath === undefined ? {} : { executablePath }),
        args: [
          "--font-render-hinting=none",
          "--force-color-profile=srgb",
          "--disable-lcd-text",
          // Only the dev servers answer: a font or picture from the network would make the
          // picture depend on it. The browser refuses the rest itself, since asking this
          // process about each of a scene's 2,800 modules took a quarter of its time.
          "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
        ],
      });
      browser = owned;
      browser.once("disconnected", stop);

      // One visit first: Vite's first load of a dependency can reload the page,
      // and that must not land in the middle of a shot.
      const warmUp = async (from: string) => {
        const context = await owned.newContext({ viewport: WIDE });
        const page = await context.newPage();
        await page.goto(`${from}/visual-check.html?scene=new-thread&scheme=dark`, {
          timeout: 60_000,
        });
        await page.waitForSelector(READY, { timeout: 60_000 });
        return page;
      };
      const [warmPage] = await Promise.all([
        warmUp(origin),
        // A base whose first scene is broken still gets every scene tried below.
        base === undefined ? undefined : warmUp(base.origin).catch(() => undefined),
      ]);
      try {
        await verifyPairedDraftPurge(warmPage);

        // The narrowest picture is 760px. A split pane can leave less room
        // than the full composer context row normally takes.
        await warmPage.setViewportSize({ width: 320, height: WIDE.height });
        const project = warmPage.getByRole("button", {
          name: "Project: Octant",
        });
        const bounds = await project.boundingBox();
        if (bounds === null) throw new Error("The Project picker is hidden in a narrow draft.");
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
        for (const verify of inShard(READING_CHECKS, shard)) await verify(warmPage, artifacts);
      } finally {
        await warmPage.context().close();
      }

      const broken: string[] = [];
      const changes: PictureChange[] = [];
      // Pixels that differed on a screen that still passed, for tuning the limit.
      const noise: string[] = [];

      /** Opens a scene in a window of its own, waits until it may be pictured, and closes it. */
      const inScene = async <Drawn>(
        from: string,
        shot: VisualShot,
        errors: string[],
        draw: (page: Page) => Promise<Drawn>,
      ): Promise<Drawn> => {
        const context = await owned.newContext({
          viewport: shot.size,
          deviceScaleFactor: 1,
          colorScheme: shot.scheme,
          reducedMotion: shot.motion ? "no-preference" : "reduce",
          locale: "en-US",
          timezoneId: "UTC",
        });
        try {
          await context.clock.setFixedTime(FIXED_TIME);
          // An error thrown in a timer is only logged, by the fixed clock, and so is
          // one React hands to an error boundary. Both are page errors all the same.
          await context.addInitScript(() => {
            const log = console.error;
            console.error = (...parts: unknown[]) => {
              log(...parts);
              for (const part of parts) if (part instanceof Error) reportError(part);
            };
          });
          const page = await context.newPage();
          page.on("pageerror", (error) => errors.push(error.message));
          const loading = trackLoading(page);
          // Four workers share one Vite dev server on CI; a cold chunk transform can push
          // load past Playwright's 30 s default (observed on home-empty in shard 4/4).
          await page.goto(`${from}/visual-check.html?scene=${shot.scene}&scheme=${shot.scheme}`, {
            timeout: 60_000,
          });
          // The bare timeout named neither the picture nor why its scene never
          // settled, and a scene step that throws while finishing shows only
          // as a page error, so both go with it.
          await page.waitForSelector(READY, { timeout: 30_000 }).catch((error: unknown) => {
            const reported = errors.splice(0).join(" | ");
            throw new Error(
              `never became ready to picture; the page reported ${reported === "" ? "no error" : reported}`,
              { cause: error },
            );
          });
          // Headless Chromium on Linux rests its pointer in the window's corner,
          // where it lit the sidebar's grab edge and tinted a page's first
          // row. Out of the window it hovers nothing; a scene that hovers
          // sends its own events, which this move does not touch.
          await page.mouse.move(-1, -1);
          await loading.quiet(shot.name);
          return await draw(page);
        } finally {
          await context.close();
        }
      };
      const picture = (page: Page) => page.screenshot({ animations: "disabled", caret: "hide" });

      /** Draws and measures one scene of this checkout, with the checks some scenes have of their own. */
      const drawHead = (shot: VisualShot, shotFailures: string[]) =>
        inScene(origin, shot, shotFailures, async (page) => {
          // Measured, not compared: a fault is one however the screen looks (layoutFaults.test-support.ts).
          shotFailures.push(...(await page.evaluate(findLayoutFaults)));
          const actual = shot.picture ? await picture(page) : undefined;
          for (const size of shot.measureAt) {
            await resizeTo(page, size);
            for (const fault of await faultsAtRest(page))
              shotFailures.push(`at ${String(size.width)}x${String(size.height)}: ${fault}`);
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
            // The fullest row's last line: the computer, a pull request, its
            // stack and two issues with a long key. The computer's name gives
            // way first, so the ticket and a readable piece of its key stay,
            // down to the narrowest sidebar. Everything there is whole or gone:
            // the name is never cut, nor the pull request's count, nor the
            // number of the key, which gives up letters of its prefix alone,
            // and the prefix whole where an ellipsis no longer fits.
            const issue = await page.evaluate(() => {
              const chip = document.querySelector<HTMLElement>(
                ".sidebar-navigation__thread-detail [data-count='issue-key']",
              );
              const key = chip?.querySelector(".sidebar-navigation__thread-issue-key");
              const line = chip?.closest<HTMLElement>(".sidebar-navigation__thread-detail");
              const shell = chip?.closest<HTMLElement>(".shell-frame");
              const number = key?.lastElementChild;
              const prefix = key?.firstElementChild;
              const more = line?.querySelector(".sidebar-navigation__thread-pr-more");
              const name = line?.querySelector(".sidebar-navigation__thread-environment-label");
              if (!chip || !key || !line || !shell || !number || !prefix || !more || !name)
                throw new Error("Missing issue chip");
              const dots = document.createElement("span");
              dots.textContent = "…-";
              dots.style.position = "absolute";
              line.append(dots);
              const ellipsis = dots.getBoundingClientRect().width;
              dots.remove();
              const onLine = (part: Element) => {
                const [box, room] = [part.getBoundingClientRect(), line.getBoundingClientRect()];
                return box.top < room.bottom && box.right <= room.right + 1;
              };
              return [220, 224, 228, 275, 280].map((width) => {
                shell.style.setProperty("--octant-sidebar-width", `${String(width)}px`);
                return {
                  ticket: onLine(chip),
                  key: onLine(key) && key.getBoundingClientRect().width >= 24,
                  number: onLine(number) && number.scrollWidth <= number.clientWidth + 1,
                  prefix: !onLine(prefix) || prefix.getBoundingClientRect().width >= ellipsis,
                  more: onLine(more),
                  // Whole on the line, or wrapped out of it.
                  name: !onLine(name) || name.scrollWidth <= name.clientWidth + 1,
                };
              });
            });
            const whole = {
              ticket: true,
              key: true,
              number: true,
              prefix: true,
              more: true,
              name: true,
            };
            expect(issue, "The linked issue stays on its row's line").toEqual([
              whole,
              whole,
              whole,
              whole,
              whole,
            ]);
          }
          if (actual === undefined) return undefined;
          if (shot.measureAt.length > 0) await page.setViewportSize(shot.size);
          if (shot.scene === "new-thread") {
            const prompt = page.getByRole("textbox", { name: "First message" });
            await prompt.pressSequentially("ft");
            await page.keyboard.press("ArrowLeft");
            await prompt.blur();
            expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
            // A locator press would focus the prompt before the first key reaches the page.
            await page.keyboard.press("i");
            expect(await prompt.evaluate((el) => el === document.activeElement)).toBe(true);
            expect(await prompt.textContent()).toBe("fit");
            await page.keyboard.type("rs");
            expect(await prompt.textContent()).toBe("first");
          }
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
                // The box's glass is a layer behind what it holds.
                filter: getComputedStyle(field, "::before").backdropFilter,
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
          // Over artwork the box is glass: a tone of its own, and what lies behind it soft.
          if (shot.scene === "thread-ground-everywhere") {
            const glass = await page.evaluate(() => {
              const field = document.querySelector(".thread-composer__surface");
              if (!field) throw new Error("Missing composer over artwork");
              const { backdropFilter, backgroundColor } = getComputedStyle(field, "::before");
              return { backdropFilter, backgroundColor };
            });
            expect(glass.backdropFilter).toContain("blur(");
            expect(glass.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
          }
          return actual;
        });

      const pictured = [
        ...CHOSEN_PICTURES,
        "settings-harness-light-760",
        "settings-harness-tools-light-1280",
        "settings-harness-provider-light-1280",
      ];
      const headShots = visualShots(everyScene ? undefined : pictured).map((shot) =>
        shot.scene.includes("harness") ? { ...shot, picture: true } : shot,
      );
      const headNames = new Set(headShots.map((shot) => shot.name));
      const removed = new Set(
        picturesOf(base?.scenes ?? []).filter(
          ({ name }) => !headNames.has(name) && (everyScene || base?.chosen.includes(name)),
        ),
      );
      const shots = inShard([...headShots, ...removed], shard);
      // A part past the end of the list would pass having drawn nothing.
      expect(shots.length, "This part holds nothing to draw.").toBeGreaterThan(0);

      const save = (shot: VisualShot, side: "before" | "after" | "difference", data: Buffer) =>
        writeFile(resolve(artifacts, pictureFile(shot.name, side)), data);
      /** One scene that breaks is one finding; only a browser that is gone ends the run. */
      const caught = (error: unknown): Error => {
        if (!owned.isConnected() || !(error instanceof Error)) throw error;
        return error;
      };
      const drawAndCompare = async (shot: VisualShot, comparer: Page) => {
        const { name } = shot;
        const failures: string[] = [];
        const after = removed.has(shot)
          ? undefined
          : await drawHead(shot, failures).catch((error: unknown) => {
              failures.push(caught(error).message);
              return undefined;
            });
        broken.push(...failures.map((failure) => `${name}: ${failure}`));
        if (after === undefined && !removed.has(shot)) return;
        if (base === undefined) {
          // Nothing to compare with, so the picture itself is what a person can look at.
          if (after !== undefined) await save(shot, "after", after);
          return;
        }
        const before = base.scenes.some((scene) => scene.id === shot.scene)
          ? await inScene(base.origin, shot, [], picture).catch(caught)
          : undefined;
        if (after === undefined) {
          if (Buffer.isBuffer(before)) await save(shot, "before", before);
          changes.push({ name, kind: "removed", detail: "only the base draws it" });
          return;
        }
        if (!Buffer.isBuffer(before)) {
          await save(shot, "after", after);
          const why =
            before === undefined
              ? "has no such scene"
              : `could not draw it. Run the check again, unless this change mends that: ${before.message}`;
          changes.push({ name, kind: "new", detail: `the base ${why}` });
          return;
        }
        if (after.equals(before)) return;
        const { clear, faint, difference } = await compare(comparer, before, after, shot.tolerance);
        if (clear <= CLEAR_PIXELS && faint <= FAINT.pixels) {
          noise.push(`${name}=${String(clear)}/${String(faint)}`);
          return;
        }
        await save(shot, "before", before);
        await save(shot, "after", after);
        await save(shot, "difference", difference);
        changes.push({ name, kind: "changed", detail: `${String(faint)} pixels differ` });
      };

      let nextIndex = 0;
      const runWorker = async (): Promise<void> => {
        const comparer = await owned.newPage();
        try {
          for (;;) {
            const shot = shots[nextIndex];
            nextIndex += 1;
            if (shot === undefined) return;
            await drawAndCompare(shot, comparer);
          }
        } finally {
          await comparer.close().catch(() => undefined);
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(VISUAL_CONCURRENCY, shots.length) }, () => runWorker()),
      );

      const checkedAlone = "The screens were checked for breakage only.";
      const report: PictureReport = {
        ...(shard.count === 1 ? {} : { part: `${String(shard.index)} of ${String(shard.count)}` }),
        comparison:
          base !== undefined
            ? `Each picture is compared with the same scene drawn from the base in the same run${changes.length === 0 ? ", and none changed visibly" : ""}.`
            : baseFolder === ""
              ? checkedAlone
              : `The base has no scene list to draw from, so nothing was compared. ${checkedAlone}`,
        broken: broken.toSorted(),
        changes: changes.toSorted((a, b) => a.name.localeCompare(b.name)),
      };
      await writeFile(
        resolve(artifacts, `summary-${String(shard.index)}.md`),
        reportMarkdown(report),
      );
      await writeFile(
        resolve(artifacts, `changes-${String(shard.index)}.html`),
        reportPage(report),
      );
      console.log(
        `Noise on passing screens (pixels clearly/faintly off, limits ${String(CLEAR_PIXELS)}/${String(FAINT.pixels)}): ${noise.length === 0 ? "none" : noise.join(", ")}`,
      );
      console.log(reportMarkdown(report));
      const failure = failureOf(report);
      if (failure !== undefined) throw new Error(`${failure}\nThe pictures are in ${artifacts}.`);
    } finally {
      clearTimeout(lifetime);
      process.removeListener("SIGTERM", stop);
      process.removeListener("SIGINT", stop);
      await close();
      for (const server of servers) expect(server.httpServer?.listening ?? false).toBe(false);
    }
  },
);
