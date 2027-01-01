import { chromium, type Browser, type Page } from "playwright-core";
import { nodeServe } from "../nodeServe";

interface RendererTrace {
  readonly __OCTANT_PERF_MARKS?: ReadonlyArray<{
    readonly layer: string;
    readonly name: string;
    readonly at: number;
    readonly threadId?: string;
  }>;
}

export interface RenderedSwitch {
  readonly phase: "idle" | "streaming";
  readonly requestedThreadId: string;
  readonly renderedThreadId: string;
  readonly requestedAtMs: number;
  readonly burstStartedAtMs?: number;
  readonly transcriptReadyAtMs: number;
  readonly composerUsableAtMs: number;
}

export interface RenderedChangeStreamEvidence {
  readonly opened: boolean;
  readonly streamingNotices: number;
  readonly streamingNavigationRefreshes: number;
}

export interface RenderedSwitchMeasurement {
  readonly attempts: readonly RenderedSwitch[];
  readonly changeStream: RenderedChangeStreamEvidence;
}

async function measureClockOffsetMs(page: Page): Promise<number> {
  let bestRtt = Number.POSITIVE_INFINITY;
  let bestOffset = 0;
  for (let probe = 0; probe < 3; probe++) {
    const before = performance.now();
    const pageNow = await page.evaluate(() => performance.now());
    const after = performance.now();
    const rtt = after - before;
    if (rtt < bestRtt) {
      bestRtt = rtt;
      bestOffset = pageNow - (before + after) / 2;
    }
  }
  return bestOffset;
}

async function countCodeNavigationRefreshes(page: Page): Promise<number> {
  return await page.evaluate(
    () =>
      (globalThis as RendererTrace).__OCTANT_PERF_MARKS?.filter(
        (mark) => mark.layer === "renderer" && mark.name === "code-navigation-refresh",
      ).length ?? 0,
  );
}

async function waitWithTimeout(promise: Promise<void>, timeoutMs: number, message: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// Chromium renders the built app, including its real sidebar, composer and
// live machine-change stream. Serve the in-process host over a real loopback
// listener so streaming endpoints (/api/machine/changes) and request aborts
// behave as they do in the app, while external origins stay blocked.
export async function measureRenderedSwitches(input: {
  readonly origin: string;
  readonly windowId: string;
  readonly capability: string;
  readonly fetch: (request: Request) => Promise<Response>;
  readonly targets: readonly string[];
  readonly warmupRuns: number;
  readonly measuredRuns: number;
  readonly burst: () => void;
}): Promise<RenderedSwitchMeasurement> {
  let changeStreamOpened = false;
  let streamingPhase = false;
  let streamingNotices = 0;
  let streamingNavigationRefreshes = 0;
  const streamOpened = Promise.withResolvers<void>();

  const server = await nodeServe({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const pathname = new URL(request.url).pathname;
      const response = await input.fetch(request);
      if (pathname !== "/api/machine/changes" || !response.ok || response.body === null) {
        return response;
      }
      const decoder = new TextDecoder();
      let pendingLine = "";
      const tapped = response.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            controller.enqueue(chunk);
            if (!changeStreamOpened) {
              changeStreamOpened = true;
              streamOpened.resolve();
            }
            pendingLine += decoder.decode(chunk, { stream: true });
            for (;;) {
              const newline = pendingLine.indexOf("\n");
              if (newline === -1) break;
              const line = pendingLine.slice(0, newline).trim();
              pendingLine = pendingLine.slice(newline + 1);
              if (line.length === 0 || !streamingPhase) continue;
              try {
                const parsed = JSON.parse(line) as {
                  readonly kind?: string;
                  readonly topics?: readonly string[];
                };
                if (
                  parsed.kind === "changed" &&
                  Array.isArray(parsed.topics) &&
                  (parsed.topics.includes("code-navigation") ||
                    parsed.topics.includes("work-navigation"))
                ) {
                  streamingNotices++;
                }
              } catch {
                // Ignore incomplete fragments; the client validates frames.
              }
            }
          },
        }),
      );
      return new Response(tapped, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    },
  });

  const serverOrigin = server.url.origin;
  const executablePath = process.env.OCTANT_BROWSER_EXECUTABLE;
  let browser: Browser | undefined;
  const attempts: RenderedSwitch[] = [];
  try {
    browser = await chromium.launch({
      headless: true,
      ...(executablePath === undefined ? {} : { executablePath }),
    });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      serviceWorkers: "block",
    });
    await context.route(
      (url) => url.origin !== serverOrigin,
      (route) => route.abort(),
    );
    const page = await context.newPage();
    page.setDefaultTimeout(45_000);
    let streamOnRequest = false;
    const burstStarts: number[] = [];
    page.on("console", (line) => {
      if (
        streamOnRequest &&
        line.text().startsWith("octant-perf renderer:thread-open-requested ")
      ) {
        // Console delivery can lag behind the renderer. Record the host's
        // monotonic clock so the report can reject bursts delivered after paint.
        burstStarts.push(performance.now());
        input.burst();
      }
    });
    await page.addInitScript(
      ({ windowId, capability }) => {
        const unavailable = async () => {
          throw new Error("No credentials in this fixture");
        };
        Object.assign(globalThis, {
          __OCTANT_PERF_TRACE: true,
          octantHost: {
            windowId,
            projectWindowCapability: capability,
            subscribeResolvedMaterial: () => () => undefined,
            setSidebarMaterialPreference: () => undefined,
            setProviderCredential: unavailable,
            providerCredentialStatus: unavailable,
            clearProviderCredential: unavailable,
            listProviderApiKeys: unavailable,
            addProviderApiKey: unavailable,
          },
        });
      },
      { windowId: input.windowId, capability: input.capability },
    );
    await page.goto(serverOrigin);
    // Setup opens over the initial pane, before either timed series starts.
    await page.getByRole("button", { name: "Skip setup", exact: true }).click({ timeout: 120_000 });
    await waitWithTimeout(
      streamOpened.promise,
      30_000,
      "Machine change stream did not open before rendered switches",
    );
    // Let the initial active pane finish rendering before starting the first
    // warmup switch so cold startup hydration does not expire the switch trace.
    await page.waitForFunction(
      () => {
        const pane = document.querySelector(".workspace-pane[data-active='true']");
        if (!pane || pane.querySelector("[aria-busy='true']")) return false;
        const row = pane.querySelector("[data-transcript-row]");
        const composer = pane.querySelector(".composer-input:not([disabled]):not([readonly])");
        return Boolean(row && composer);
      },
      undefined,
      { timeout: 60_000 },
    );
    console.log(
      "Initial setup dismissed and machine change stream open. Measuring seeded Code rows.",
    );
    for (const phase of ["idle", "streaming"] as const) {
      streamingPhase = phase === "streaming";
      const refreshMarksBefore =
        phase === "streaming" ? await countCodeNavigationRefreshes(page) : 0;
      // Re-sync Node and Chromium monotonic clocks before each phase so drift
      // across long setup or earlier rounds cannot skew burst timestamps.
      const clockOffsetMs = await measureClockOffsetMs(page);
      for (let round = 0; round < input.warmupRuns + input.measuredRuns; round++) {
        for (const id of input.targets) {
          const row = page.locator(`button[data-thread-id="${id}"]`);
          await row.waitFor();
          const start = await page.evaluate(
            () => (globalThis as RendererTrace).__OCTANT_PERF_MARKS?.length ?? 0,
          );
          streamOnRequest = phase === "streaming";
          const before = burstStarts.length;
          await row.click();
          const ready = await page.waitForFunction(
            ({ start, id }) => {
              const marks = (globalThis as RendererTrace).__OCTANT_PERF_MARKS?.slice(start);
              const requested = marks?.findLast(
                (mark) => mark.layer === "renderer" && mark.name === "thread-open-requested",
              );
              if (requested?.threadId !== id) return undefined;
              const painted = marks?.find(
                (mark) =>
                  mark.layer === "renderer" &&
                  mark.threadId === id &&
                  mark.name === "thread-switch-ready" &&
                  mark.at >= requested.at,
              );
              if (painted) return { requestedAtMs: requested.at, readyAtMs: painted.at };
              return undefined;
            },
            { start, id },
          );
          const timing = await ready.jsonValue();
          await ready.dispose();
          streamOnRequest = false;
          if (phase === "streaming" && burstStarts.length !== before + 1)
            throw new Error("Missing streaming burst during switch");
          const pane = page.locator('.workspace-pane[data-active="true"]:visible');
          const renderedThreadId = await pane.getAttribute("data-pane-thread-id");
          if (!timing || renderedThreadId !== id) throw new Error("Wrong thread after paint");
          if (round >= input.warmupRuns) {
            const burstStart = burstStarts[before];
            attempts.push({
              phase,
              requestedThreadId: id,
              renderedThreadId,
              requestedAtMs: timing.requestedAtMs,
              ...(burstStart === undefined ? {} : { burstStartedAtMs: burstStart + clockOffsetMs }),
              // One production mark confirms both conditions after paint.
              transcriptReadyAtMs: timing.readyAtMs,
              composerUsableAtMs: timing.readyAtMs,
            });
          }
        }
      }
      if (phase === "streaming") {
        streamingNavigationRefreshes =
          (await countCodeNavigationRefreshes(page)) - refreshMarksBefore;
      }
      streamingPhase = false;
      console.log(
        `Captured ${input.measuredRuns * input.targets.length} ${phase} renderer switches.`,
      );
    }
    if (!changeStreamOpened) {
      throw new Error("Machine change stream did not open during capture");
    }
    if (streamingNotices === 0) {
      throw new Error("No live machine-change notices reached Chromium during streaming switches");
    }
    if (streamingNavigationRefreshes === 0) {
      throw new Error(
        "Chromium did not refresh navigation after live machine-change notices during streaming switches",
      );
    }
    return {
      attempts,
      changeStream: {
        opened: changeStreamOpened,
        streamingNotices,
        streamingNavigationRefreshes,
      },
    };
  } finally {
    try {
      await browser?.close();
    } finally {
      await server.stop(true);
    }
  }
}
