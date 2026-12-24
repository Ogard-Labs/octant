import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join } from "node:path";

export const DEFAULT_BROWSER_EXECUTABLE_CANDIDATES = [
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
  ...(process.platform === "win32"
    ? [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA]
        .filter((base): base is string => base !== undefined && isAbsolute(base))
        .flatMap((base) => [
          join(base, "Google", "Chrome", "Application", "chrome.exe"),
          join(base, "Microsoft", "Edge", "Application", "msedge.exe"),
        ])
    : []),
] as const;

export interface HostChromium {
  /** A capability check, including the export menu. Never starts an installer. */
  available(): Promise<boolean>;
  /** Resolve on demand. Cancelling one wait leaves other consumers alone. */
  resolve(signal?: AbortSignal): Promise<string | undefined>;
}

interface BrowserInstallation {
  readonly executable: string;
  readonly marker: string;
}

interface PlaywrightShell extends BrowserInstallation {
  readonly cli: string;
  readonly cache: string;
  readonly fullBrowser?: BrowserInstallation;
}

// Keep the driver-specific lookup in one place. chromium.executablePath() names
// full Chrome. The headless shell has a different revision folder and filename
// on each platform, both owned by the same pinned package as the installer.
export function playwrightShell(): PlaywrightShell | undefined {
  try {
    const load = createRequire(import.meta.url);
    const { registry } = load("playwright-core/lib/coreBundle") as {
      readonly registry: {
        readonly registryDirectory: string;
        readonly browserDirectoryToMarkerFilePath: (directory: string) => string;
        readonly registry: {
          findExecutable(name: string):
            | {
                readonly directory: string;
                executablePath(): string | undefined;
              }
            | undefined;
        };
      };
    };
    const installation = (name: string) => {
      const entry = registry.registry.findExecutable(name);
      const executable = entry?.executablePath();
      if (!entry || !executable || !isAbsolute(executable)) return undefined;
      return { executable, marker: registry.browserDirectoryToMarkerFilePath(entry.directory) };
    };
    const shell = installation("chromium-headless-shell");
    if (shell === undefined) return undefined;
    const fullBrowser = installation("chromium");
    return {
      ...shell,
      cli: join(dirname(load.resolve("playwright-core/package.json")), "cli.js"),
      cache: registry.registryDirectory,
      ...(fullBrowser === undefined ? {} : { fullBrowser }),
    };
  } catch {
    // Unsupported platform or a build without the browser driver.
    return undefined;
  }
}

export async function isBrowserExecutable(path: string): Promise<boolean> {
  if (!isAbsolute(path)) return false;
  try {
    if (!(await stat(path)).isFile()) return false;
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function chromiumInstallerEnvironment(
  cache: string,
  source: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PLAYWRIGHT_BROWSERS_PATH: cache,
    PLAYWRIGHT_SKIP_BROWSER_GC: "1",
  };
  // Do not pass project configuration, executable overrides, provider secrets,
  // custom download hosts or runtime startup hooks to the installer.
  for (const name of [
    "HOME",
    "USERPROFILE",
    "LOCALAPPDATA",
    "SystemRoot",
    "PATH",
    "TEMP",
    "TMP",
    "TMPDIR",
    "HTTPS_PROXY",
    "https_proxy",
    "NO_PROXY",
    "no_proxy",
    "NODE_EXTRA_CA_CERTS",
  ]) {
    if (source[name] !== undefined) env[name] = source[name];
  }
  if (process.versions.electron !== undefined) env.ELECTRON_RUN_AS_NODE = "1";
  return env;
}

/** Playwright serializes installs between processes and writes a completion
 * marker after extraction. Run its pinned CLI in a child so a failed install
 * cannot change the host exit code or write installer output to a thread. */
export function installChromiumShell(shell: PlaywrightShell): Promise<void> {
  const args =
    process.versions.bun === undefined
      ? []
      : [
          "--config=" + (process.platform === "win32" ? "NUL" : "/dev/null"),
          "--no-env-file",
          "--no-install",
          "--no-macros",
        ];
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [...args, shell.cli, "install", "chromium", "--only-shell", "--no-progress"],
      {
        cwd: dirname(shell.cli),
        env: chromiumInstallerEnvironment(shell.cache, process.env),
        windowsHide: true,
        timeout: 5 * 60_000,
        maxBuffer: 256 * 1024,
      },
      () => resolve(),
    );
  });
}

export function createHostChromium(options: {
  readonly candidates: readonly string[];
  readonly executable?: (path: string) => Promise<boolean>;
  /** Omitted for an explicitly supplied, local-only browser list. */
  readonly shell?: () => PlaywrightShell | undefined;
  readonly install?: (shell: PlaywrightShell) => Promise<void>;
  readonly download?: () => boolean;
}): HostChromium {
  const executable = options.executable ?? isBrowserExecutable;
  const install = options.install ?? installChromiumShell;
  const download =
    options.download ??
    (() =>
      process.env.OCTANT_BROWSER_DOWNLOAD !== "0" &&
      !/^(1|true|yes)$/i.test(process.env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD ?? ""));
  let pending: Promise<string | undefined> | undefined;
  let retryAt = 0;

  async function complete(browser: BrowserInstallation): Promise<boolean> {
    return (
      (await stat(browser.marker).catch(() => undefined))?.isFile() === true &&
      (await executable(browser.executable))
    );
  }

  async function find(): Promise<string | PlaywrightShell | undefined> {
    for (const candidate of options.candidates) {
      if (isAbsolute(candidate) && (await executable(candidate))) return candidate;
    }
    const shell = options.shell?.();
    if (shell === undefined) return undefined;
    if (await complete(shell)) return shell.executable;
    if (shell.fullBrowser && (await complete(shell.fullBrowser)))
      return shell.fullBrowser.executable;
    return download() && Date.now() >= retryAt ? shell : undefined;
  }

  async function provision(shell: PlaywrightShell) {
    try {
      await install(shell);
    } catch {
      // A read-only cache, offline host or missing installer leaves the
      // existing no-browser paths available to previews and exports.
    }
    // A helper can fail after Chromium is ready. Only the completed browser
    // determines whether this request can proceed.
    if (await complete(shell)) return shell.executable;
    // One failed preview must not trigger another download on publication.
    retryAt = Date.now() + 60_000;
    return undefined;
  }

  return {
    available: async () => (await find()) !== undefined,
    resolve: async (signal) => {
      if (signal?.aborted) return undefined;
      const found = await find();
      if (signal?.aborted || found === undefined) return undefined;
      if (typeof found === "string") return found;
      pending ??= provision(found).finally(() => {
        pending = undefined;
      });
      if (signal === undefined) return pending;
      const { promise: stopped, resolve } = Promise.withResolvers<undefined>();
      const stop = () => resolve(undefined);
      signal.addEventListener("abort", stop, { once: true });
      try {
        return await Promise.race([pending, stopped]);
      } finally {
        signal.removeEventListener("abort", stop);
      }
    },
  };
}

/** Shared per host. The Playwright cache also survives a host restart. */
export const hostChromium = createHostChromium({
  candidates: DEFAULT_BROWSER_EXECUTABLE_CANDIDATES,
  shell: playwrightShell,
});

export interface HostChromiumOptions {
  readonly chromium?: HostChromium;
  readonly executableCandidates?: ReadonlyArray<string>;
  readonly executable?: (path: string) => Promise<boolean>;
}

export function chromiumFor(options: HostChromiumOptions): HostChromium {
  if (options.chromium !== undefined) return options.chromium;
  if (options.executableCandidates === undefined && options.executable === undefined)
    return hostChromium;
  // Explicit candidate lists are local-only, including an empty list.
  return createHostChromium({
    candidates: options.executableCandidates ?? DEFAULT_BROWSER_EXECUTABLE_CANDIDATES,
    executable: options.executable ?? isBrowserExecutable,
  });
}
