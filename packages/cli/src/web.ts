import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { isWindowsSystemRoot } from "./serviceManager";
import { ensureCanvasPreviewPage, type CanvasPreviewPageOutcome } from "./canvasPreviewPage";
import {
  attachOrCreateHost,
  buildWebClientUrl,
  createDefaultServicePolicyStore,
  createLaunchSession,
  generateWindowCapability,
  generateWindowId,
  type HostLauncherResult,
  type HostServicePolicyReader,
} from "./hostLauncher";
import {
  readBridgeSecretFile,
  readHostInfoFile,
  type BridgeSecretFileInput,
  type HostInfo,
} from "./bridgeSecretFile";

export interface WebCommandOptions {
  readonly bridgeSecret?: string | undefined;
  readonly hostname?: string | undefined;
  readonly port?: number | undefined;
  readonly noOpen?: boolean;
  readonly dev?: boolean;
  readonly attachOrCreateHost?: typeof attachOrCreateHost;
  readonly openBrowser?: (url: URL) => void | Promise<void>;
  readonly fetch?: (input: URL, init: RequestInit) => Promise<Response>;
  readonly startDevServer?: (options: DevServerOptions) => Promise<string>;
  readonly ensureCanvasPreviewPage?: (options: {
    readonly webRoot: string;
  }) => Promise<CanvasPreviewPageOutcome>;
  readonly resolveDevelopmentCodeFileHelperPath?: () => string | undefined;
  readonly generateBridgeSecret?: () => string;
  readonly bridgeSecretInput?: BridgeSecretFileInput;
  readonly stdout?: { write: (chunk: string) => unknown };
  readonly stderr?: { write: (chunk: string) => unknown };
  readonly servicePolicyStore?: HostServicePolicyReader;
  /** False for `octant-nightly`: attach to a running host, never start one. */
  readonly mayStartHost?: boolean;
  /** What to say when no host is running and this command may not start one. */
  readonly hostNotRunning?: string;
}

export interface DevServerOptions {
  readonly hostname: string;
  readonly port: string;
}

export type WebCommandOutput =
  | { readonly kind: "opened"; readonly url: URL }
  | { readonly kind: "served"; readonly url: URL }
  | { readonly kind: "dev"; readonly url: URL }
  | { readonly kind: "disabled"; readonly reason: string }
  | { readonly kind: "start-failed"; readonly reason: string }
  | { readonly kind: "auth-failed"; readonly reason: string }
  | { readonly kind: "renderer-refused"; readonly reason: string };

export async function runWebCommand(options: WebCommandOptions): Promise<WebCommandOutput> {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const attach = options.attachOrCreateHost ?? attachOrCreateHost;
  const generateBridgeSecret = options.generateBridgeSecret ?? defaultGenerateCapability;
  const developmentDataDirectory =
    options.bridgeSecretInput?.env.OCTANT_DATA_DIR ?? process.env.OCTANT_DATA_DIR;
  const bridgeSecretInput =
    options.bridgeSecretInput ?? defaultBridgeSecretInput(developmentDataDirectory);

  const fileBridgeSecret = await readBridgeSecretFile(bridgeSecretInput);
  const explicitBridgeSecret = options.bridgeSecret ?? process.env.OCTANT_DESKTOP_BRIDGE_SECRET;
  const resolvedBridgeSecret = explicitBridgeSecret ?? fileBridgeSecret ?? generateBridgeSecret();

  const hostname = options.hostname;
  const port = options.port;
  const developmentSandboxScopePath =
    process.platform === "darwin"
      ? fileURLToPath(
          new URL("../../../apps/desktop/dist/native/octant-sandbox-scope", import.meta.url),
        )
      : undefined;
  const developmentCodeFileHelperPath =
    options.dev === true
      ? (options.resolveDevelopmentCodeFileHelperPath ?? resolveDevelopmentCodeFileHelperPath)()
      : undefined;
  const devHostname = process.env.OCTANT_VITE_HOSTNAME ?? "127.0.0.1";
  const devPort = process.env.OCTANT_VITE_PORT ?? "5173";
  const webRoot = resolveWebRoot();
  if (options.dev === true) {
    // Vite serves the renderer, but the host screenshots a Canvas from the
    // preview page built beside the web app; without this build every preview
    // on a development host reports no renderer.
    const previewPage = await (options.ensureCanvasPreviewPage ?? ensureCanvasPreviewPage)({
      webRoot,
    });
    if (previewPage.status === "failed") {
      stderr.write(
        `Octant could not build the artifact preview page (exit code ${String(previewPage.exitCode)}); previews on this host report no renderer until \`bun run --cwd apps/web build:canvas-preview\` succeeds.\n`,
      );
    }
  }
  // A host started here admits the Vite renderer's exact origin; any other
  // loopback page is refused local authority. It also reads the web build the
  // preview page was built into, which a host run from source does not find
  // on its own.
  const developmentEnvironment =
    options.dev === true
      ? {
          OCTANT_WEB_URL: `http://${devHostname}:${devPort}`,
          OCTANT_WEB_DIST_PATH: join(webRoot, "dist"),
          ...(developmentDataDirectory === undefined
            ? {}
            : { OCTANT_DATA_DIR: developmentDataDirectory }),
          ...(developmentSandboxScopePath === undefined || !existsSync(developmentSandboxScopePath)
            ? {}
            : { OCTANT_SANDBOX_SCOPE_PATH: developmentSandboxScopePath }),
          ...(developmentCodeFileHelperPath === undefined
            ? {}
            : { OCTANT_CODE_FILE_HELPER_PATH: developmentCodeFileHelperPath }),
        }
      : undefined;

  const host = await attach({
    bridgeSecret: resolvedBridgeSecret,
    hostname,
    port,
    ...(hostname === undefined && port === undefined
      ? {
          resolveAttachedHost: async () => {
            const winner = await readHostInfoFile(bridgeSecretInput);
            return winner === undefined
              ? undefined
              : { url: new URL(winner.url), instanceId: winner.instanceId };
          },
        }
      : {}),
    ...(developmentEnvironment === undefined ? {} : { environment: developmentEnvironment }),
    ...(options.mayStartHost === undefined ? {} : { mayStartHost: options.mayStartHost }),
    ...(options.hostNotRunning === undefined ? {} : { hostNotRunning: options.hostNotRunning }),
    policyStore:
      options.servicePolicyStore ?? createDefaultServicePolicyStore(bridgeSecretInput.env),
  });
  if (host.kind === "disabled") {
    stderr.write(`${host.reason}\n`);
    return host;
  }
  if (host.kind === "start-failed") {
    stderr.write(`${host.reason}\n`);
    return host;
  }

  if (options.dev) {
    // A host that was already running may not have been started with this
    // renderer's origin, and then refuses its local session. Ask before
    // opening a renderer that could never bootstrap.
    const devOrigin = `http://${devHostname}:${devPort}`;
    if (!(await hostAdmitsRenderer(options.fetch ?? globalThis.fetch, host.url, devOrigin))) {
      const reason =
        `The Octant host at ${host.url.toString()} does not admit the renderer origin ${devOrigin}. ` +
        `Stop that host and run this command again, or start it with OCTANT_WEB_URL=${devOrigin}.`;
      stderr.write(`${reason}\n`);
      return { kind: "renderer-refused", reason };
    }
    // An attached host keeps the environment it started with, so one left
    // running from an earlier session never received the web build path and
    // reports no renderer for every preview. Starting it is not this
    // command's call, so it says so and goes on.
    if (host.kind === "attached" && host.canvasPreviewPage === false) {
      stderr.write(
        `The Octant host at ${host.url.toString()} was started without the web build, so artifact previews on it report no renderer. Stop that host and run this command again to start it with OCTANT_WEB_DIST_PATH.\n`,
      );
    }
    const startDevServer = options.startDevServer ?? defaultStartDevServer;
    const devUrl = await startDevServer({ hostname: devHostname, port: devPort });
    const devUrlObject = new URL(devUrl);
    const launchUrl = await mintLaunchUrl(host.url, devUrlObject);
    if (typeof launchUrl === "string") {
      stderr.write(`${launchUrl}\n`);
      return { kind: "auth-failed", reason: launchUrl };
    }
    const opened = options.noOpen
      ? false
      : await openBrowserSafely(options.openBrowser ?? defaultOpenBrowser, launchUrl, stdout);
    stdout.write(`Octant Vite renderer listening on ${devUrlObject.toString()}\n`);
    stdout.write(`Octant host API and authority remain on ${host.url.toString()}.\n`);
    stdout.write(
      developmentDataDirectory === undefined
        ? "Octant development renderer uses the canonical Machine store.\n"
        : `Octant isolated development history persists in ${developmentDataDirectory}.\n`,
    );
    if (options.noOpen) {
      stdout.write(`Octant web client ready at ${launchUrl.toString()}\n`);
    } else if (opened) {
      stdout.write(`Octant web client opened at ${devUrlObject.toString()}\n`);
    }
    return { kind: "dev", url: launchUrl };
  }

  const launchUrl = await mintLaunchUrl(host.url);
  if (typeof launchUrl === "string") {
    stderr.write(`${launchUrl}\n`);
    return { kind: "auth-failed", reason: launchUrl };
  }
  if (options.noOpen) {
    // The one-time link is the only way in, so it is printed here. It works
    // once, for a few minutes, and only from the page origin it names.
    stdout.write(`Octant web client ready at ${launchUrl.toString()}\n`);
    return { kind: "served", url: launchUrl };
  }
  const opened = await openBrowserSafely(
    options.openBrowser ?? defaultOpenBrowser,
    launchUrl,
    stdout,
  );
  if (opened) {
    stdout.write(`Octant web client opened at ${host.url.toString()}\n`);
  }
  return { kind: "opened", url: launchUrl };

  /**
   * A browser session starts only from a one-time launch token minted with
   * the bridge secret, which this OS user read from the owner-only runtime
   * directory. The token is bound to the renderer origin the browser opens.
   */
  async function mintLaunchUrl(serverUrl: URL, rendererUrl?: URL): Promise<URL | string> {
    // The bridge secret goes only to the host this OS user's owner-only
    // receipt names. A health probe proves nothing: while the real host is
    // stopped, another OS user can bind its port and answer `/health`, and
    // `--hostname` can name any server at all.
    const owned = await readHostInfoFile(bridgeSecretInput);
    if (
      owned === undefined ||
      new URL(owned.url).origin !== serverUrl.origin ||
      (host.kind !== "disabled" &&
        host.kind !== "start-failed" &&
        host.instanceId !== undefined &&
        owned.instanceId !== host.instanceId)
    ) {
      return `Octant did not send its bridge secret to ${serverUrl.toString()}: this OS user's host receipt does not name that host. Start the host as this user from the Octant desktop application or \`octant server\`, then run this command again.`;
    }
    // A host that won a start race owns a different secret than the one this
    // command generated; its owner projected that secret into the runtime
    // directory, so it is read again once the host is known.
    const hostBridgeSecret =
      explicitBridgeSecret ??
      (await readBridgeSecretFile(bridgeSecretInput)) ??
      resolvedBridgeSecret;
    const receipt = await createLaunchSession({
      bridgeSecret: hostBridgeSecret,
      serverUrl,
      windowId: generateWindowId(),
      capability: generateWindowCapability(),
      origin: (rendererUrl ?? serverUrl).origin,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
    if (receipt === undefined) return LAUNCH_REFUSED_REASON;
    return buildWebClientUrl({
      serverUrl,
      launchToken: receipt.launchToken,
      ...(rendererUrl === undefined ? {} : { rendererUrl }),
    });
  }
}

const LAUNCH_REFUSED_REASON =
  "The Octant host refused to create a browser launch link. Run this command as the OS user that started the host, or restart the host from the Octant desktop application or `octant server`.";

async function hostAdmitsRenderer(
  fetch: (input: URL, init: RequestInit) => Promise<Response>,
  hostUrl: URL,
  origin: string,
): Promise<boolean> {
  try {
    const response = await fetch(new URL("/api/shell/local-session", hostUrl), {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "POST" },
    });
    return response.status === 204;
  } catch {
    return false;
  }
}

async function openBrowserSafely(
  open: (url: URL) => void | Promise<void>,
  url: URL,
  stdout: { write: (chunk: string) => unknown },
): Promise<boolean> {
  try {
    await open(url);
    return true;
  } catch {
    stdout.write(
      `Octant could not open a browser automatically. Open this URL manually: ${url.toString()}\n`,
    );
    return false;
  }
}

function defaultGenerateCapability(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString("base64url");
}

async function defaultStartDevServer(options: DevServerOptions): Promise<string> {
  const root = resolveWebRoot();
  const child = Bun.spawn({
    cmd: [
      "bun",
      "run",
      "--cwd",
      root,
      "dev",
      "--",
      "--host",
      options.hostname,
      "--port",
      options.port,
    ],
    stdout: "inherit",
    stderr: "inherit",
  });
  void child.exited.catch(() => undefined);
  return `http://${options.hostname}:${options.port}`;
}

export function resolveWebRoot(): string {
  return fileURLToPath(new URL("../../../apps/web", import.meta.url));
}

export function resolveDevelopmentCodeFileHelperPath(): string | undefined {
  if (process.platform !== "darwin") return undefined;
  const path = fileURLToPath(
    new URL("../../../apps/desktop/dist/native/octant-code-file-helper", import.meta.url),
  );
  return existsSync(path) ? path : undefined;
}

function defaultBridgeSecretInput(developmentDataDirectory?: string): BridgeSecretFileInput {
  return {
    env:
      developmentDataDirectory === undefined
        ? process.env
        : { ...process.env, OCTANT_DATA_DIR: developmentDataDirectory },
    platform: process.platform,
    home: process.env.HOME ?? process.env.USERPROFILE ?? "",
  };
}

export interface BrowserOpenerProcess {
  once(event: "error", listener: (error: Error) => void): unknown;
  once(
    event: "exit",
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
}

export type SpawnBrowserOpener = (
  command: string,
  args: readonly string[],
  options: { readonly stdio: "ignore"; readonly shell: false; readonly windowsHide: true },
) => BrowserOpenerProcess;

/** Node's spawn, not Bun's: `octant-nightly` runs under the app's Node runtime. */
export async function defaultOpenBrowser(
  url: URL,
  spawnOpener: SpawnBrowserOpener = (command, args, options) => spawn(command, [...args], options),
): Promise<void> {
  let command: string;
  let args: readonly string[];
  if (process.platform === "win32") {
    const windows = windowsBrowserOpenCommand(url, process.env.SystemRoot ?? "C:\\Windows");
    if (windows.status !== "ready") throw new Error("Octant opens only its own loopback links.");
    ({ command, args } = windows);
  } else {
    command = process.platform === "darwin" ? "open" : "xdg-open";
    args = [url.toString()];
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawnOpener(command, args, {
      stdio: "ignore",
      shell: false,
      windowsHide: true,
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0 && signal === null) {
        resolve();
        return;
      }
      reject(
        new Error(
          signal !== null
            ? `Browser opener ${command} exited with signal ${signal}.`
            : `Browser opener ${command} exited with code ${String(code ?? 1)}.`,
        ),
      );
    });
  });
}

/**
 * How Windows opens a launch link: rundll32 hands the link to the default
 * browser's URL protocol handler, started directly with no shell, so `&`,
 * `^` and `%` in the link are never read as command syntax (as `cmd /c
 * start` would read them) and Explorer's comma splitting never applies.
 * Only plain http(s) to this computer's loopback, with no user info, is
 * opened: every link the CLI opens on Windows comes from the host's own
 * loopback receipt.
 */
export function windowsBrowserOpenCommand(
  url: URL,
  systemRoot: string,
):
  | { readonly status: "ready"; readonly command: string; readonly args: readonly string[] }
  | { readonly status: "refused" } {
  const loopback =
    url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]";
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    !loopback ||
    url.username !== "" ||
    url.password !== "" ||
    !isWindowsSystemRoot(systemRoot)
  )
    return { status: "refused" };
  return {
    status: "ready",
    command: win32.join(systemRoot, "System32", "rundll32.exe"),
    args: ["url.dll,FileProtocolHandler", url.toString()],
  };
}

export type { HostLauncherResult, HostInfo };
