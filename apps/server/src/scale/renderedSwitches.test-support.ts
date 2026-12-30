import { chromium } from "playwright-core";

interface RendererTrace {
  readonly __OCTANT_PERF_MARKS?: ReadonlyArray<{
    readonly layer: string;
    readonly name: string;
    readonly at: number;
    readonly threadId?: string;
  }>;
}

interface RenderedSwitch {
  readonly phase: "idle" | "streaming";
  readonly requestedThreadId: string;
  readonly renderedThreadId: string;
  readonly requestedAtMs: number;
  readonly burstStartedAtMs?: number;
  readonly transcriptReadyAtMs: number;
  readonly composerUsableAtMs: number;
}

// Chromium renders the built app, including its real sidebar and composer. Keep
// the fixture in process like the host reads. No network listener or provider
// credentials are needed, and only the fixture origin is ever served.
export async function measureRenderedSwitches(input: {
  readonly origin: string;
  readonly windowId: string;
  readonly capability: string;
  readonly fetch: (request: Request) => Promise<Response>;
  readonly targets: readonly string[];
  readonly warmupRuns: number;
  readonly measuredRuns: number;
  readonly burst: () => void;
}): Promise<readonly RenderedSwitch[]> {
  const executablePath = process.env.OCTANT_BROWSER_EXECUTABLE;
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath === undefined ? {} : { executablePath }),
  });
  const attempts: RenderedSwitch[] = [];
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      serviceWorkers: "block",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(45_000);
    let streamOnRequest = false;
    const burstStarts: number[] = [];
    page.on("console", (line) => {
      if (
        streamOnRequest &&
        line.text().startsWith("octant-perf renderer:thread-open-requested ")
      ) {
        // Console delivery can lag behind the renderer. Record the actual host
        // time so the report can reject bursts delivered after paint.
        burstStarts.push(performance.timeOrigin + performance.now());
        input.burst();
      }
    });
    await context.route("**/*", async (route) => {
      const request = route.request();
      if (new URL(request.url()).origin !== input.origin) return route.abort();
      const body = request.postDataBuffer();
      const response = await input.fetch(
        new Request(request.url(), {
          method: request.method(),
          headers: request.headers(),
          ...(body === null ? {} : { body: new Uint8Array(body) }),
        }),
      );

      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      });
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
    await page.goto(input.origin);
    const pageOrigin = await page.evaluate(() => performance.timeOrigin);
    // Setup opens over the initial pane, before either timed series starts.
    await page.getByRole("button", { name: "Skip setup", exact: true }).click({ timeout: 120_000 });
    console.log("Initial setup dismissed. Measuring seeded Code rows.");
    for (const phase of ["idle", "streaming"] as const) {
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
              ...(burstStart === undefined ? {} : { burstStartedAtMs: burstStart - pageOrigin }),
              // One production mark confirms both conditions after paint.
              transcriptReadyAtMs: timing.readyAtMs,
              composerUsableAtMs: timing.readyAtMs,
            });
          }
        }
      }
      console.log(
        `Captured ${input.measuredRuns * input.targets.length} ${phase} renderer switches.`,
      );
    }
    return attempts;
  } finally {
    await browser.close();
  }
}
