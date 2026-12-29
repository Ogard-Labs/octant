import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Browser } from "playwright-core";
import { createServer, type ViteDevServer } from "vite";
import { expect, it } from "vitest";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

it.runIf(process.env.OCTANT_VISUAL_CHECK === "1")(
  "verifies thread-switch-ready against real Chromium CSS, geometry, overlay hit-testing, painted frames, and deadlines",
  { timeout: 60_000 },
  async () => {
    const server: ViteDevServer = await createServer({
      root: webRoot,
      server: { host: "127.0.0.1", port: 0 },
      logLevel: "error",
    });
    let browser: Browser | undefined;
    try {
      await server.listen();
      const address = server.httpServer?.address();
      if (address === null || address === undefined || typeof address === "string") {
        throw new Error("Dev server did not bind a loopback port.");
      }
      const origin = `http://127.0.0.1:${String(address.port)}`;
      const executablePath = process.env.OCTANT_BROWSER_EXECUTABLE;
      browser = await chromium.launch({
        headless: true,
        ...(executablePath === undefined ? {} : { executablePath }),
      });
      const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
      const page = await context.newPage();

      await page.route(`${origin}/readiness-harness.html`, async (route) => {
        await route.fulfill({
          contentType: "text/html; charset=utf-8",
          body: `<!doctype html>
<html>
<head>
<style>
  body { margin: 0; }
  .workspace-pane { width: 800px; height: 600px; padding: 16px; position: relative; }
  [data-transcript-row] { height: 32px; }
  .composer-input { width: 480px; height: 48px; display: block; }
  .overlay { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.5); z-index: 10; }
</style>
</head>
<body>
  <section class="workspace-pane" data-active="true" data-pane-thread-id="thread-target">
    <div data-transcript-window=""><div data-transcript-row="">Rendered reply</div></div>
    <textarea class="composer-input" aria-label="Message"></textarea>
  </section>
  <div class="overlay" id="overlay"></div>
  <script type="module">
    import {
      clearInteractionMarks,
      readInteractionMarks,
      traceThreadSwitchReady,
    } from "/src/polling/interactionTrace.ts";
    window.__OCTANT_PERF_TRACE = true;
    window.__traceApi = { clearInteractionMarks, readInteractionMarks, traceThreadSwitchReady };
  </script>
</body>
</html>`,
        });
      });

      await page.goto(`${origin}/readiness-harness.html`);
      await page.waitForFunction(() => "__traceApi" in window);

      const waitFrames = (count: number) =>
        page.evaluate(
          (n) =>
            new Promise<void>((done) => {
              let remaining = n;
              function step() {
                remaining -= 1;
                if (remaining <= 0) done();
                else requestAnimationFrame(step);
              }
              requestAnimationFrame(step);
            }),
          count,
        );

      // 1. Overlay covering the composer blocks readiness across frames.
      await page.evaluate(() => {
        const api = (
          window as unknown as { __traceApi: Record<string, (...a: unknown[]) => unknown> }
        ).__traceApi;
        api.clearInteractionMarks?.();
        api.traceThreadSwitchReady?.("thread-target");
      });
      await waitFrames(4);
      expect(
        await page.evaluate(() =>
          (
            window as unknown as { __traceApi: { readInteractionMarks: () => unknown[] } }
          ).__traceApi.readInteractionMarks(),
        ),
      ).toEqual([]);

      // 2. Remove overlay but collapse composer to zero height: still blocked.
      await page.evaluate(() => {
        document.getElementById("overlay")?.remove();
        const composer = document.querySelector<HTMLElement>(".composer-input");
        if (composer) {
          composer.style.height = "0px";
          composer.style.padding = "0px";
          composer.style.border = "0px";
        }
      });
      await waitFrames(4);
      expect(
        await page.evaluate(() =>
          (
            window as unknown as { __traceApi: { readInteractionMarks: () => unknown[] } }
          ).__traceApi.readInteractionMarks(),
        ),
      ).toEqual([]);

      // 3. Restore height but hide with opacity: 0: still blocked.
      await page.evaluate(() => {
        const composer = document.querySelector<HTMLElement>(".composer-input");
        if (composer) {
          composer.style.height = "48px";
          composer.style.opacity = "0";
        }
      });
      await waitFrames(4);
      expect(
        await page.evaluate(() =>
          (
            window as unknown as { __traceApi: { readInteractionMarks: () => unknown[] } }
          ).__traceApi.readInteractionMarks(),
        ),
      ).toEqual([]);

      // 4. Restore opacity: after painted frame, thread-switch-ready is emitted.
      await page.evaluate(() => {
        const composer = document.querySelector<HTMLElement>(".composer-input");
        if (composer) composer.style.opacity = "1";
      });
      await page.waitForFunction(() =>
        (
          window as unknown as {
            __traceApi: { readInteractionMarks: () => Array<{ name: string; threadId?: string }> };
          }
        ).__traceApi
          .readInteractionMarks()
          .some((mark) => mark.name === "thread-switch-ready" && mark.threadId === "thread-target"),
      );

      // 5. Expired deadline never emits even when composer is visible and unobstructed.
      await page.evaluate(() => {
        const api = (
          window as unknown as { __traceApi: Record<string, (...a: unknown[]) => unknown> }
        ).__traceApi;
        api.clearInteractionMarks?.();
        api.traceThreadSwitchReady?.("thread-target", { timeoutMs: 0 });
      });
      await waitFrames(4);
      expect(
        await page.evaluate(() =>
          (
            window as unknown as { __traceApi: { readInteractionMarks: () => unknown[] } }
          ).__traceApi.readInteractionMarks(),
        ),
      ).toEqual([]);
    } finally {
      try {
        if (browser !== undefined) await browser.close();
      } catch {
        // Ignore close error so Vite server always closes.
      } finally {
        await server.close();
      }
    }
  },
);
