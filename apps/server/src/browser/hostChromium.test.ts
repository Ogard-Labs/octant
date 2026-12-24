import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPlaywrightCanvasPreviewRenderer } from "../canvas/canvasPreviewRenderer";
import { chromiumInstallerEnvironment, createHostChromium, playwrightShell } from "./hostChromium";

async function fixture() {
  const cache = await mkdtemp(join(tmpdir(), "octant-chromium-"));
  const shell = {
    cache,
    cli: join(cache, "cli.js"),
    executable: join(cache, "shell"),
    marker: join(cache, "complete"),
    fullBrowser: { executable: join(cache, "browser"), marker: join(cache, "full-complete") },
  };
  const finish = async (browser: Pick<typeof shell, "executable" | "marker"> = shell) => {
    await writeFile(browser.executable, "", { mode: 0o755 });
    await writeFile(browser.marker, "");
  };
  const install = vi.fn(async () => finish());
  const options = { candidates: [], shell: () => shell, download: () => true, install };
  return {
    shell,
    finish,
    install,
    options,
    [Symbol.asyncDispose]: () => rm(cache, { force: true, recursive: true }),
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("host Chromium", () => {
  it("uses the pinned driver's platform-specific installer and cache", async () => {
    const shell = playwrightShell();
    expect(shell).toBeDefined();
    if (!shell) return;
    expect((await stat(shell.cli)).isFile()).toBe(true);
    expect(isAbsolute(shell.cache)).toBe(true);
    expect(shell.executable.startsWith(shell.cache)).toBe(true);
    expect(shell.marker.startsWith(shell.cache)).toBe(true);
    expect(shell.fullBrowser?.executable).not.toBe(shell.executable);
  });

  it("runs the bundled CLI for the headless shell in the selected cache", async () => {
    await using f = await fixture();
    await writeFile(
      f.shell.cli,
      `
      const fs = require("node:fs");
      const cache = process.env.PLAYWRIGHT_BROWSERS_PATH;
      fs.writeFileSync(cache + "/shell", process.argv.slice(2).join(" "), {mode: 0o755});
      fs.writeFileSync(cache + "/complete", "");
    `,
    );
    const { candidates, shell, download } = f.options;
    expect(await createHostChromium({ candidates, shell, download }).resolve()).toBe(
      f.shell.executable,
    );
    expect(await readFile(f.shell.executable, "utf8")).toBe(
      "install chromium --only-shell --no-progress",
    );
  });

  it("prefers the configured browser and can use either complete cached browser offline", async () => {
    await using f = await fixture();
    const configured = join(f.shell.cache, "configured");
    await writeFile(configured, "", { mode: 0o755 });
    const options = { ...f.options, download: () => false };
    const offline = createHostChromium(options);
    await f.finish(f.shell.fullBrowser);
    expect(await offline.resolve()).toBe(f.shell.fullBrowser.executable);
    await f.finish();
    expect(await offline.resolve()).toBe(f.shell.executable);
    const local = createHostChromium({ ...options, candidates: ["relative", configured] });
    expect(await local.resolve()).toBe(configured);
    expect(f.install).not.toHaveBeenCalled();
  });

  it("only provisions on first use and shares a completed download with later requests", async () => {
    await using f = await fixture();
    const chromium = createHostChromium(f.options);
    const launch = vi.fn(async () => {
      throw new Error("stop at launch");
    });
    const renderer = createPlaywrightCanvasPreviewRenderer({
      webAssetsPath: ".",
      chromium,
      launch,
    });
    expect(await renderer.available()).toBe(true);
    expect(await chromium.resolve(AbortSignal.abort())).toBeUndefined();
    expect(f.install).not.toHaveBeenCalled();
    await renderer.previewStandaloneHtml?.({
      html: "<p>Example</p>",
      appearance: "dark",
      width: 400,
    });
    expect(launch).toHaveBeenCalledWith(f.shell.executable);
    expect(await createHostChromium(f.options).resolve()).toBe(f.shell.executable);
    expect(f.install).toHaveBeenCalledOnce();
  });

  it("keeps a shared install running when one of two callers cancels", async () => {
    await using f = await fixture();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    f.install.mockImplementation(async () => {
      entered.resolve();
      await release.promise;
      await f.finish();
    });
    const source = createHostChromium(f.options);
    const abort = new AbortController();
    const first = source.resolve(abort.signal);
    await entered.promise;
    const second = source.resolve();
    abort.abort();
    expect(await first).toBeUndefined();
    release.resolve();
    expect(await second).toBe(f.shell.executable);
    expect(f.install).toHaveBeenCalledOnce();
  });

  it("ignores partial extraction, backs off after failure and retries on a later use", async () => {
    await using f = await fixture();
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    await writeFile(f.shell.executable, "", { mode: 0o755 });
    f.install.mockRejectedValueOnce(new Error("offline"));
    const source = createHostChromium(f.options);
    expect(await source.resolve()).toBeUndefined();
    expect(await source.available()).toBe(false);
    expect(await source.resolve()).toBeUndefined();
    expect(f.install).toHaveBeenCalledOnce();
    now.mockReturnValue(61_000);
    expect(await source.resolve()).toBe(f.shell.executable);
    expect(f.install).toHaveBeenCalledTimes(2);
  });

  it("accepts a complete shell even when a later helper fails", async () => {
    await using f = await fixture();
    f.install.mockImplementationOnce(async () => {
      await f.finish();
      throw new Error("helper failed");
    });
    expect(await createHostChromium(f.options).resolve()).toBe(f.shell.executable);
  });

  it("respects both opt-outs and declines unsupported platforms", async () => {
    await using f = await fixture();
    const { shell, install, candidates } = f.options;
    const source = createHostChromium({ shell, install, candidates });
    vi.stubEnv("OCTANT_BROWSER_DOWNLOAD", "0");
    expect(await source.resolve()).toBeUndefined();
    vi.stubEnv("OCTANT_BROWSER_DOWNLOAD", undefined);
    vi.stubEnv("PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD", "true");
    expect(await source.available()).toBe(false);
    vi.stubEnv("PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD", undefined);
    expect(
      await createHostChromium({ candidates, install, shell: () => undefined }).resolve(),
    ).toBeUndefined();
    expect(install).not.toHaveBeenCalled();
    expect(await source.resolve()).toBe(f.shell.executable);
  });

  it("limits the installer to the chosen cache and host network settings", () => {
    const env = chromiumInstallerEnvironment("chosen", {
      PLAYWRIGHT_BROWSERS_PATH: "other",
      PLAYWRIGHT_DOWNLOAD_HOST: "other",
      PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST: "other",
      NODE_OPTIONS: "hook",
      BUN_OPTIONS: "hook",
      PROVIDER_KEY: "private",
      HTTPS_PROXY: "proxy",
      PATH: "bin",
    });
    expect(env).toEqual({
      PLAYWRIGHT_BROWSERS_PATH: "chosen",
      PLAYWRIGHT_SKIP_BROWSER_GC: "1",
      HTTPS_PROXY: "proxy",
      PATH: "bin",
    });
  });
});
