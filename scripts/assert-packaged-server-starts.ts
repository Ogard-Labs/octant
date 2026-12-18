import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  desktopIdentity,
  desktopIdentityForPackage,
  type DesktopIdentity,
} from "@octant/host-runtime";
import {
  appOutputContext,
  packagedServerEnvironment,
  spawnPackagedApplication,
  runBoundedCommand,
  stagePackagedAppBundle,
} from "./packaged-smoke-process";

import { validateDesktopRuntimeFuses, validateNodeRuntimeFuses } from "./desktop-client-runtime";
import { DESKTOP_PACKAGE_TARGETS, linuxPackageDirectoryName } from "./package-desktop";
import {
  DESKTOP_PEER_LINUX_FILENAME,
  NIGHTLY_CLIENT_RUNTIME_FILENAME,
  resolveDesktopNodeRuntime,
  TERMINAL_LAUNCHER_RUNTIME_FILENAME,
} from "../apps/desktop/src/runtimePaths";
import { DESKTOP_TERMINAL_SWITCH } from "../apps/desktop/src/desktopLaunch";

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

export type PackagedServerPlatform = "darwin" | "linux";
export type PackagedLinuxArch = "x64" | "arm64";

function resolveSupportedHost(
  platform: NodeJS.Platform,
  arch: string,
):
  | { readonly platform: "darwin"; readonly arch: "arm64" }
  | { readonly platform: "linux"; readonly arch: PackagedLinuxArch } {
  if (platform === "darwin" && arch === "arm64") return { platform: "darwin", arch: "arm64" };
  if (platform === "linux" && (arch === "x64" || arch === "x86_64")) {
    return { platform: "linux", arch: "x64" };
  }
  if (platform === "linux" && (arch === "arm64" || arch === "aarch64")) {
    return { platform: "linux", arch: "arm64" };
  }
  throw new Error(
    "The packaged-server start check requires Apple Silicon macOS (darwin/arm64) or Linux (linux/x64, linux/arm64).",
  );
}

export function packagedServerBundle(
  repositoryRootPath: string,
  identity: DesktopIdentity = desktopIdentity("stable"),
  platform: PackagedServerPlatform = "darwin",
  linuxArch: PackagedLinuxArch = "x64",
): string {
  return resolve(
    repositoryRootPath,
    "out",
    platform === "darwin"
      ? `${identity.productName}.app`
      : linuxPackageDirectoryName(DESKTOP_PACKAGE_TARGETS[`linux-${linuxArch}`], identity),
  );
}

export function packagedServerResources(
  appBundle: string,
  platform: PackagedServerPlatform = "darwin",
): string {
  return resolve(appBundle, platform === "darwin" ? "Contents/Resources" : "resources");
}

export function packagedServerEntry(
  appBundle: string,
  platform: PackagedServerPlatform = "darwin",
): string {
  return resolve(packagedServerResources(appBundle, platform), "app/apps/server/dist/main.mjs");
}

export function packagedServerExecutable(
  appBundle: string,
  identity: DesktopIdentity = desktopIdentity("stable"),
  platform: PackagedServerPlatform = "darwin",
): string {
  return platform === "darwin"
    ? resolve(appBundle, "Contents/MacOS", identity.productName)
    : resolve(appBundle, identity.productName);
}

export function parseAssertServerCommand(
  argv: ReadonlyArray<string>,
  defaultRepositoryRoot: string = repositoryRoot,
): { readonly repositoryRoot: string } {
  if (argv.length === 0) return { repositoryRoot: defaultRepositoryRoot };
  const [flag, value] = argv;
  if (
    argv.length === 2 &&
    flag === "--repository-root" &&
    value !== undefined &&
    value !== "" &&
    !value.startsWith("--")
  ) {
    return { repositoryRoot: resolve(value) };
  }
  throw new Error("Usage: assert-packaged-server-starts.ts [--repository-root <path>]");
}

async function waitForStorageReady(
  url: string,
  timeoutMs: number,
  outputTail: () => string,
  hasExited: () => boolean,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (hasExited()) {
      throw new Error(
        `Packaged Octant server exited before becoming storage-ready.${appOutputContext(outputTail)}`,
      );
    }
    try {
      const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(500) });
      const body = (await response.json()) as Record<string, unknown>;
      if (
        response.ok &&
        body.product === "Octant" &&
        body.status === "ok" &&
        body.storage === "ready"
      ) {
        return;
      }
    } catch {
      // The packaged Node-mode server may still be binding, or it may have
      // already died on a missing import. The output tail names that.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  throw new Error(
    `Packaged Octant server was not storage-ready within ${timeoutMs}ms.${appOutputContext(outputTail)}`,
  );
}

async function assertLinuxNightlyTerminalLauncher(
  nodeRuntime: string,
  terminalLauncherRuntime: string,
): Promise<void> {
  const dataDirectory = await mkdtemp(resolve(tmpdir(), "octant-packaged-client-start."));
  try {
    const output = await runBoundedCommand(
      nodeRuntime,
      [
        "--input-type=module",
        "--eval",
        [
          'import { pathToFileURL } from "node:url";',
          "const { runTerminalLauncher } = await import(pathToFileURL(process.argv[1]).href);",
          'const code = await runTerminalLauncher(["mcp", "--help"], {',
          "  environment: process.env,",
          "  input: process.stdin,",
          "  stdout: process.stdout,",
          "  stderr: process.stderr,",
          "});",
          "process.exitCode = code;",
        ].join("\n"),
        terminalLauncherRuntime,
      ],
      {
        ...packagedServerEnvironment(process.env, dataDirectory),
        ELECTRON_RUN_AS_NODE: "1",
      },
      20_000,
    );
    if (!output.startsWith("octant mcp\n"))
      throw new Error("Nightly did not run its scoped terminal command.");
    if ((await readdir(dataDirectory)).length !== 0)
      throw new Error("Nightly's terminal command wrote host data.");
  } finally {
    await rm(dataDirectory, { recursive: true, force: true });
  }
}

export async function assertPackagedServerStarts(input: {
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly repositoryRoot: string;
  readonly identity?: DesktopIdentity;
  readonly port?: number;
  readonly validateNodeFuses?: (executablePath: string) => Promise<void>;
}): Promise<void> {
  const host = resolveSupportedHost(input.platform, input.arch);
  const platform = host.platform;
  const identity = input.identity ?? desktopIdentity("stable");
  const sourceBundle = packagedServerBundle(
    input.repositoryRoot,
    identity,
    platform,
    host.platform === "linux" ? host.arch : "x64",
  );
  if (!existsSync(sourceBundle)) {
    throw new Error(`Packaged ${basename(sourceBundle)} is missing at ${sourceBundle}.`);
  }
  const appBundle = stagePackagedAppBundle(sourceBundle);
  try {
    const resourcesPath = packagedServerResources(appBundle, platform);
    const executable = packagedServerExecutable(appBundle, identity, platform);
    if (platform === "darwin" && identity.flavor === "nightly") {
      if (!existsSync(resolve(resourcesPath, "app.asar")))
        throw new Error("Nightly is missing its sealed application archive.");
      await validateDesktopRuntimeFuses(appBundle);
      const dataDirectory = await mkdtemp(resolve(tmpdir(), "octant-packaged-client-start."));
      try {
        const output = await runBoundedCommand(
          executable,
          [DESKTOP_TERMINAL_SWITCH, "mcp", "--help"],
          packagedServerEnvironment(process.env, dataDirectory),
          20_000,
        );
        if (!output.startsWith("octant mcp\n"))
          throw new Error("Nightly did not run its scoped terminal command.");
        if ((await readdir(dataDirectory)).length !== 0)
          throw new Error("Nightly's terminal command wrote host data.");
      } finally {
        await rm(dataDirectory, { recursive: true, force: true });
      }
      return;
    }
    const serverEntry = packagedServerEntry(appBundle, platform);
    if (!existsSync(executable) || !existsSync(serverEntry)) {
      throw new Error(
        `The packaged app is missing its ${identity.productName} executable or server entry.`,
      );
    }
    const nodeRuntime = resolveDesktopNodeRuntime({
      packaged: true,
      platform,
      resourcesPath,
      execPath: executable,
    });
    if (platform === "linux") {
      // Linux ships unpacked (`asar: false`) without a separate worker runtime,
      // so both Stable and Nightly (which owns its own host by default on Linux)
      // rely on `RunAsNode` staying enabled on the main executable. Headless
      // release runners also cannot launch Chromium's sandboxed browser process
      // without a display or per-binary AppArmor profile (and `--no-sandbox` is
      // never passed), so Nightly verifies its manifest, native peer addon,
      // terminal launcher via Electron-as-Node, and staged server startup.
      await (input.validateNodeFuses ?? validateNodeRuntimeFuses)(nodeRuntime);
      const manifestPath = resolve(resourcesPath, "app/package.json");
      if (!existsSync(manifestPath)) {
        throw new Error(`The packaged app is missing its runtime manifest at ${manifestPath}.`);
      }
      const packagedIdentity = desktopIdentityForPackage(
        JSON.parse(await readFile(manifestPath, "utf8")),
      );
      if (packagedIdentity.flavor !== identity.flavor) {
        throw new Error(
          `Expected packaged ${identity.flavor} flavor, found ${packagedIdentity.flavor}.`,
        );
      }
      const peerAddon = resolve(resourcesPath, "native", DESKTOP_PEER_LINUX_FILENAME);
      if (!existsSync(peerAddon)) {
        throw new Error(
          `The packaged Linux app is missing its peer addon ${DESKTOP_PEER_LINUX_FILENAME}.`,
        );
      }
      if (identity.flavor === "nightly") {
        const entryPath = resolve(resourcesPath, "app/apps/desktop/dist/entry.mjs");
        const nightlyRuntime = resolve(
          resourcesPath,
          "app/apps/desktop/dist",
          NIGHTLY_CLIENT_RUNTIME_FILENAME,
        );
        const terminalLauncherRuntime = resolve(
          resourcesPath,
          "app/apps/desktop/dist",
          TERMINAL_LAUNCHER_RUNTIME_FILENAME,
        );
        for (const requiredPath of [entryPath, nightlyRuntime, terminalLauncherRuntime]) {
          if (!existsSync(requiredPath)) {
            throw new Error(`The packaged Nightly app is missing ${basename(requiredPath)}.`);
          }
        }
        await assertLinuxNightlyTerminalLauncher(nodeRuntime, terminalLauncherRuntime);
      }
    }
    const dataDirectory = await mkdtemp(resolve(tmpdir(), "octant-packaged-server-start."));
    const port = input.port ?? 13_776;
    const serverUrl = `http://127.0.0.1:${port}`;
    const env = {
      ...packagedServerEnvironment(process.env, dataDirectory),
      ELECTRON_RUN_AS_NODE: "1",
      OCTANT_SERVER_PORT: String(port),
    };
    const { child, outputTail } = spawnPackagedApplication({
      executable: nodeRuntime,
      args: [serverEntry],
      env,
    });
    let spawnError: Error | undefined;
    child.once("error", (error) => {
      spawnError = error;
    });
    try {
      await waitForStorageReady(
        serverUrl,
        20_000,
        () => (spawnError === undefined ? outputTail() : `${spawnError.message}\n${outputTail()}`),
        () => spawnError !== undefined || child.exitCode !== null || child.signalCode !== null,
      );
    } finally {
      const pid = child.pid;
      if (pid !== undefined) {
        try {
          process.kill(-pid, "SIGKILL");
        } catch {
          try {
            process.kill(pid, "SIGKILL");
          } catch {
            // The process may already have exited on the missing import.
          }
        }
        await new Promise<void>((resolveExit) => {
          if (child.exitCode !== null || child.signalCode !== null) {
            resolveExit();
            return;
          }
          const timer = setTimeout(resolveExit, 2_000);
          child.once("exit", () => {
            clearTimeout(timer);
            resolveExit();
          });
        });
      }
      await rm(dataDirectory, { recursive: true, force: true });
    }
  } finally {
    if (appBundle !== sourceBundle) {
      await rm(dirname(appBundle), { recursive: true, force: true });
    }
  }
}

async function main(): Promise<void> {
  const { repositoryRoot: targetRepositoryRoot } = parseAssertServerCommand(
    process.argv.slice(2),
    repositoryRoot,
  );
  const identity = desktopIdentity(process.env.OCTANT_PACKAGE_FLAVOR ?? "stable");
  await assertPackagedServerStarts({
    platform: process.platform,
    arch: process.arch,
    repositoryRoot: targetRepositoryRoot,
    identity,
  });
  console.log(
    identity.flavor === "nightly"
      ? process.platform === "linux"
        ? "Packaged Nightly scoped terminal command ran without host data and its server started outside the checkout."
        : "Packaged Nightly scoped terminal command ran outside the checkout without host data."
      : "Packaged server started outside the checkout.",
  );
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
