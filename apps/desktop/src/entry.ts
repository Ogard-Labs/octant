import { CANVAS_PROTOTYPE_HOST_SWITCH } from "./canvasPrototypeSwitches";
import { installDesktopProcessErrorNet } from "./desktopProcessErrorNet";
import {
  loadCanvasPrototypeHostRuntime,
  loadNightlyClientRuntime,
  loadTerminalLauncherRuntime,
} from "./desktopRuntimeLoader";
import { app, protocol } from "electron";
import { allowsWorktreeFrontend, WORKTREE_SCHEME } from "./worktreeFrontendPolicy";
import { writeDiagnostic } from "./diagnosticLog";
import { showStartupFailureAndQuit } from "./startupFailureElectron";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { enableCompileCache } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  desktopIdentity,
  desktopIdentityForPackage,
  desktopWindowStorageDirectory,
  nightlyOwnHostPlatform,
} from "@octant/host-runtime/desktop-identity";
import { enableCompileCacheBeneath } from "@octant/host-runtime/paths";
import { createWindowsDesktopLauncher } from "@octant/host-runtime/windows-desktop-launcher";
import {
  loadWindowsHostProfileNative,
  resolveWindowsHostProfile,
} from "@octant/host-runtime/windows-host-profile";
import { launchDesktopApplication, resolvePackagedDesktopLaunch } from "./desktopLaunch";
import {
  closeDesktopPeerStatus,
  ensureNightlyHostReady,
  linuxRendererSandboxDisabled,
  loadDesktopPeerStatus,
  type DesktopPeerStart,
} from "./desktopPeerStatus";
import {
  desktopUserDataDirectory,
  refusedStartingHostRuntimePaths,
  resolveDesktopHostRuntimePaths,
  WINDOWS_HOST_OWNER_FILENAME,
} from "./runtimePaths";
import {
  desktopHomeDirectory,
  resolveHostOwningStartup,
  resolveStartupHostRole,
  storeDesktopDataChoice,
} from "./nightlyTestData";
import { pendingDataFolderMove } from "./dataFolderMove";
import { runDataFolderMoveWindow } from "./dataFolderMoveWindow";
import { createNightlyLaunchLinks } from "./nightlyLaunchLinks";
import {
  defaultProcessIsAlive,
  REPLACED_PROCESS_POLL_MS,
  REPLACED_PROCESS_WAIT_BOUND_MS,
  takeReplacedProcessId,
  waitForReplacedProcessExit,
} from "./portableImageUpdate";
import { desktopStartupFailureByHand, formatDesktopStartupFailure } from "./startupFailureCopy";

// Install the process error net before role checks or runtime imports so any
// unhandled exception or rejection logs a redacted cause and exits non-zero
// instead of opening Electron's blocking error dialog.
installDesktopProcessErrorNet({
  exit: (code) => {
    try {
      app.exit(code);
    } catch {
      process.exit(code);
    }
  },
});

// Identity and launch-role checks precede imports of the host-owning desktop.
const identity = app.isPackaged
  ? desktopIdentityForPackage(
      JSON.parse(readFileSync(join(app.getAppPath(), "package.json"), "utf8")),
    )
  : desktopIdentity("stable");
// A data folder move chosen in Settings runs before anything opens the
// folder, so it is read first; an unreadable choice is reported later by the
// path check, which refuses it.
const pendingDataFolderDestination = readPendingDataFolderMove();
// The large desktop module is compiled by V8 on every launch. A cache beside
// the app's own data (never inside the signed bundle) reuses that work. It
// never creates the data folder, and any failure starts the app as it would
// without one. It must precede the imports of main.mjs below.
try {
  // The folder main.ts will make userData, not Electron's default one, which
  // differs whenever OCTANT_DATA_DIR names another data folder.
  const cacheParent =
    identity.flavor === "stable"
      ? desktopUserDataDirectory({
          identity,
          appDataDirectory: app.getPath("appData"),
          platform: process.platform,
          env: process.env,
        })
      : desktopWindowStorageDirectory(identity, "", app.getPath("appData"));
  // The cache writes into the data folder while the app runs; a move copies it.
  if (cacheParent !== undefined && pendingDataFolderDestination === undefined)
    enableCompileCacheBeneath(cacheParent, enableCompileCache);
} catch {
  // Missing or refused: start without the cache.
}
const launchLinks = createNightlyLaunchLinks(identity.scheme);
let windowsHostOnlyLaunch = false;
// A host the background service starts has no window, so it never makes a
// pending data folder move; the next launch with a window does.
let hostOnlyLaunch = false;

if (
  identity.flavor === "nightly" ||
  (app.isPackaged &&
    (process.platform === "darwin" || process.platform === "linux" || process.platform === "win32"))
) {
  const role = resolvePackagedDesktopLaunch(
    identity,
    process.argv.slice(1),
    identity.flavor === "nightly"
      ? resolveStartupHostRole({
          identity,
          windowStorageDirectory: desktopWindowStorageDirectory(
            identity,
            "",
            app.getPath("appData"),
          ),
          appDataDirectory: app.getPath("appData"),
          platform: process.platform,
          env: process.env,
        })
      : undefined,
  );
  if (role.kind === "host-only") hostOnlyLaunch = true;
  if (role.kind === "host-only" && process.platform === "win32") {
    windowsHostOnlyLaunch = true;
    process.stderr.write('{"windowsHostOnlyPhase":"entry-admitted"}\n');
  }
  if (role.kind === "refused") {
    process.stderr.write(`${role.message}\n`);
    app.exit(1);
  } else if (role.kind === "canvas") {
    await runCanvasPrototypeHostRuntime();
  } else if (role.kind === "terminal") {
    const { runTerminalLauncher } = await loadTerminalLauncherRuntime();
    const code = await runTerminalLauncher(role.args, {
      environment: process.env,
      input: process.stdin,
      stdout: process.stdout,
      stderr: process.stderr,
    });
    app.exit(code);
  } else if (identity.flavor === "nightly") {
    // Registered before any await: a link that launched Nightly arrives while
    // the entry still checks Octant's host, and is not in argv to read later.
    app.on("open-url", (event, url) => {
      event.preventDefault();
      launchLinks.receive(url);
    });
    for (const argument of process.argv) launchLinks.receive(argument);
    // Electron waits for ESM evaluation before ready. The signed client path
    // needs ready to create its window, so it must not hold this module open.
    void launchDesktop().catch((error: unknown) => {
      const message =
        error instanceof NightlyTestHostFailure
          ? error.message
          : "Octant Nightly could not open its authenticated client window.";
      writeDiagnostic(`${identity.productName}: ${message}`);
      void showStartupFailureAndQuit({
        title: identity.productName,
        commandName: identity.commandName,
        message,
      });
    });
  } else {
    await launchDesktop();
  }
} else if (process.argv.includes(CANVAS_PROTOTYPE_HOST_SWITCH)) {
  await runCanvasPrototypeHostRuntime();
} else {
  await launchDesktop();
}

class NightlyTestHostFailure extends Error {}

async function runCanvasPrototypeHostRuntime(): Promise<void> {
  // Electron must not emit ready until this runtime has configured its
  // private storage, resolver switches and privileged scheme. The runtime
  // returns after setup; painting starts later, when Electron is ready.
  const { runCanvasPrototypeHost } = await loadCanvasPrototypeHostRuntime();
  await runCanvasPrototypeHost();
}

async function launchDesktop(): Promise<void> {
  if (identity.flavor === "nightly") {
    app.setName(identity.productName);
    const storage = desktopWindowStorageDirectory(identity, "", app.getPath("appData"));
    mkdirSync(storage, { recursive: true, mode: 0o700 });
    app.setPath("userData", storage);
    app.setPath("sessionData", storage);
    // On its own data Nightly owns a host of its own through the same
    // host-owning desktop Octant runs; it never reads Octant's status or host.
    const role = resolveStartupHostRole({
      identity,
      windowStorageDirectory: storage,
      appDataDirectory: app.getPath("appData"),
      platform: process.platform,
      env: process.env,
    });
    if (role.kind === "test-host") {
      if (showRefusedHostPaths()) return;
      // Nightly's own host's main claims its links.
      launchLinks.stop();
      try {
        // This runs synchronously in the eligible entry, before the dynamic
        // import can yield to app.ready. No handler lives on the default session.
        if (
          allowsWorktreeFrontend({
            packaged: app.isPackaged,
            flavor: identity.flavor,
            role: role.kind,
            platform: process.platform,
            pairedClient: false,
          })
        ) {
          protocol.registerSchemesAsPrivileged([
            {
              scheme: WORKTREE_SCHEME,
              privileges: {
                standard: true,
                secure: true,
                supportFetchAPI: true,
                corsEnabled: true,
                stream: true,
                allowServiceWorkers: false,
                bypassCSP: false,
              },
            },
          ]);
        }
        await import(new URL("./main.mjs", import.meta.url).href);
      } catch (error) {
        throw new NightlyTestHostFailure(
          error instanceof Error && error.message.startsWith("Octant Nightly refused")
            ? error.message
            : "Octant Nightly could not start the host for its own data.",
        );
      }
      return;
    }
    // A launch started by a Linux portable-image self-update waits for the
    // instance it replaces to exit before asking for the single-instance lock,
    // matching `main.ts` so the replacement never loses the lock to a quitting
    // process.
    const replacedProcessId = takeReplacedProcessId(process.env);
    if (replacedProcessId !== undefined) {
      await waitForReplacedProcessExit({
        processId: replacedProcessId,
        boundMs: REPLACED_PROCESS_WAIT_BOUND_MS,
        pollMs: REPLACED_PROCESS_POLL_MS,
        now: () => performance.now(),
        isAlive: defaultProcessIsAlive(),
        sleep: (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms)),
      });
    }
    // The client holds Nightly's single-instance lock in the same window
    // storage the test host locks, so a client and a test host never run
    // together; a second launch focuses the first, as Octant's does.
    if (!app.requestSingleInstanceLock()) {
      app.quit();
      return;
    }
  }
  // A Nightly on these platforms whose renderers would run unsandboxed never reaches the
  // binding, so it neither starts Octant's host nor registers a window.
  const unsandboxed =
    identity.flavor === "nightly" &&
    (process.platform === "linux" || process.platform === "win32") &&
    linuxRendererSandboxDisabled({
      hasSwitch: (name) => app.commandLine.hasSwitch(name),
      argv: process.argv,
      env: process.env,
    });
  const windows = identity.flavor === "nightly" && !unsandboxed ? windowsPeerContext() : undefined;
  const native =
    identity.flavor === "nightly" && !unsandboxed
      ? loadDesktopPeerStatus({
          packaged: app.isPackaged,
          platform: process.platform,
          resourcesPath: process.resourcesPath,
          ...linuxPeerEndpoint(),
          ...(windows === undefined ? {} : { windows: windows.endpoint }),
        })
      : undefined;
  if (identity.mayStartHost && !hostOnlyLaunch && startPendingDataFolderMove()) return;
  // Octant always owns its host; a Nightly that reaches here is only a client.
  if (identity.mayStartHost && showRefusedHostPaths()) return;
  const outcome = await launchDesktopApplication(
    identity,
    async () => {
      const loaded = await import(new URL("./main.mjs", import.meta.url).href);
      if (windowsHostOnlyLaunch)
        process.stderr.write('{"windowsHostOnlyPhase":"main-evaluated"}\n');
      return loaded;
    },
    async () => {
      if (unsandboxed) return { kind: "refused", reason: "unsandboxed-renderer" };
      if (native === undefined) return { kind: "refused", reason: "native-unavailable" };
      const status = await ensureNightlyHostReady(
        windows === undefined
          ? native
          : {
              status: () => native.status(),
              launchStableHost: windows.launchStableHost,
            },
      );
      if (windows !== undefined)
        process.stderr.write(
          `${JSON.stringify({
            windowsNightlyHostPreflight: {
              status: status.kind,
              ...(status.kind === "refused" ? { reason: status.reason } : {}),
            },
          })}\n`,
        );
      const closed = await closeDesktopPeerStatus(native);
      return closed.kind === "closed" ? status : { kind: "refused", reason: closed.reason };
    },
    async () => {
      const { runNightlyClient } = await loadNightlyClientRuntime();
      return runNightlyClient(identity, native, launchLinks);
    },
  );
  if (outcome.kind === "client-bridge-required") {
    app.setName(identity.productName);
    const storage = desktopWindowStorageDirectory(identity, "", app.getPath("appData"));
    app.setPath("userData", storage);
    writeDiagnostic(`${identity.productName}: ${outcome.message}`);
    // A Nightly set to Octant's data can switch to its own data from here, so
    // a missing or older Octant never leaves it with only Quit.
    const ownData =
      identity.testHost !== null && nightlyOwnHostPlatform(process.platform)
        ? { label: "Use Nightly's own data", run: () => void relaunchOnOwnData(storage) }
        : undefined;
    void showStartupFailureAndQuit({
      commandName: identity.commandName,
      title: identity.productName,
      message: outcome.message,
      ...(ownData === undefined ? {} : { alternative: ownData }),
    });
  }
}

/** Octant's own pending data folder move; Nightly and Windows have none. */
function readPendingDataFolderMove(): string | undefined {
  if (identity.flavor !== "stable") return undefined;
  if (process.platform !== "darwin" && process.platform !== "linux") return undefined;
  try {
    return pendingDataFolderMove(
      desktopHomeDirectory(app.getPath("appData"), process.platform),
      process.env,
    );
  } catch {
    return undefined;
  }
}

/**
 * Makes a pending data folder move instead of starting Octant, and says
 * whether it did; `main.mjs` must then stay unloaded, since its window
 * storage and host both live in the folder being copied. The move's own
 * window keeps its browser files apart for the same reason. It is not
 * awaited: Electron becomes ready only after this module is evaluated.
 */
function startPendingDataFolderMove(): boolean {
  const destination = pendingDataFolderDestination;
  if (destination === undefined) return false;
  if (process.platform !== "darwin" && process.platform !== "linux") return false;
  // Octant's single-instance lock lives in the window storage of the folder
  // being copied. Holding it keeps an Octant that is still open, or a second
  // launch, from running beside the move; the Octant that holds it opens its
  // window instead, and the move waits for the next launch.
  let current: string | undefined;
  try {
    current = desktopUserDataDirectory({
      identity,
      appDataDirectory: app.getPath("appData"),
      platform: process.platform,
      env: process.env,
    });
  } catch {
    current = undefined;
  }
  // A folder that cannot be resolved is refused by the path check next.
  if (current === undefined) return false;
  app.setPath("userData", current);
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return true;
  }
  useTemporaryWindowStorage();
  void runDataFolderMoveWindow({
    home: desktopHomeDirectory(app.getPath("appData"), process.platform),
    platform: process.platform,
    destination,
  }).catch(() => {
    writeDiagnostic(`${identity.productName}: the data folder move stopped unexpectedly.`);
    app.exit(1);
  });
  return true;
}

/**
 * Shows the startup failure window when the host-owning desktop's paths are
 * refused, and says whether it did; `main.mjs` must then stay unloaded. Nothing
 * has been started or claimed yet, so Quit has nothing to release. The window
 * is not awaited: Electron becomes ready only after this module is evaluated.
 */
function showRefusedHostPaths(): boolean {
  // Windows resolves its paths through the native profile instead.
  if (process.platform !== "darwin" && process.platform !== "linux") return false;
  const appDataDirectory = app.getPath("appData");
  const startup = resolveHostOwningStartup({
    identity,
    role: resolveStartupHostRole({
      identity,
      windowStorageDirectory: desktopWindowStorageDirectory(identity, "", appDataDirectory),
      appDataDirectory,
      platform: process.platform,
      env: process.env,
    }),
    platform: process.platform,
    appDataDirectory,
    env: process.env,
  });
  // `main.mjs` reports its own refusal to start a host.
  if (startup.kind === "refused") return false;
  const refusal = refusedStartingHostRuntimePaths(
    startup,
    appDataDirectory,
    process.platform,
    process.env,
  );
  if (refusal === undefined) return false;
  const message = formatDesktopStartupFailure(refusal);
  writeDiagnostic(`${identity.productName}: ${message}`);
  // Nightly already keeps its window storage apart from its data.
  if (identity.flavor === "stable") useTemporaryWindowStorage();
  const byHand = desktopStartupFailureByHand(refusal);
  void showStartupFailureAndQuit({
    commandName: identity.commandName,
    title: `${identity.productName} could not start`,
    message,
    ...(byHand === undefined ? {} : { byHand }),
  });
  return true;
}

/**
 * Electron's default `userData` is Octant's own data folder, which is either the
 * refused folder or another running Octant's. The failure window's browser
 * files go to a folder of their own instead. It is left to the system's
 * temporary cleanup: Chromium rewrote it while quitting, after the app's own
 * quit and exit handlers had removed it (observed 2026-11-29).
 */
function useTemporaryWindowStorage(): void {
  const storage = mkdtempSync(join(tmpdir(), "octant-startup-failure-"));
  app.setPath("userData", storage);
  app.setPath("sessionData", storage);
}

/**
 * Stores Nightly's own data as its choice and relaunches; a failed store only
 * quits. A Quit that starts while the choice is being written wins: the app
 * then leaves without coming back.
 */
async function relaunchOnOwnData(storage: string): Promise<void> {
  let quitStarted = false;
  app.once("before-quit", () => {
    quitStarted = true;
  });
  try {
    await storeDesktopDataChoice(storage, "test-data");
    if (!quitStarted) app.relaunch();
  } catch {
    writeDiagnostic(`${identity.productName}: could not store the choice of its own data.`);
  }
  app.quit();
}

/** Octant's Linux window socket and launcher record, from Octant's own host paths. */
function linuxPeerEndpoint() {
  if (process.platform !== "linux" || !app.isPackaged) return {};
  try {
    const paths = resolveDesktopHostRuntimePaths(
      process.env.OCTANT_DATA_DIR,
      app.getPath("appData"),
      process.platform,
      process.env,
    );
    return {
      linux: {
        windowsSocketPath: paths.windowsSocketPath,
        launcherRecordPath: paths.launcherRecordPath,
        version: app.getVersion(),
      },
    };
  } catch {
    // Unresolvable host paths leave the binding unloaded: native-unavailable.
    return {};
  }
}

/** Metadata may be created; this never claims the host owner or opens its journal. */
function windowsPeerContext() {
  if (process.platform !== "win32" || !app.isPackaged) return undefined;
  const native = loadWindowsHostProfileNative(
    join(process.resourcesPath, "native", WINDOWS_HOST_OWNER_FILENAME),
  );
  if (native === undefined) return undefined;
  const profile = resolveWindowsHostProfile({ native, profile: "octant", env: process.env });
  if (profile.status !== "ready") return undefined;
  const launcher = createWindowsDesktopLauncher(native, profile.paths);
  return {
    endpoint: { profileId: profile.paths.profileId, version: app.getVersion() },
    launchStableHost: async (): Promise<DesktopPeerStart> => {
      if (launcher === undefined) return { kind: "refused", reason: "incompatible-host" };
      const outcome = await launcher.launch();
      // A later readiness timeout otherwise hides whether native launch refused
      // or a started host failed before publishing its private projection.
      process.stderr.write(`${JSON.stringify({ windowsNightlyHostLaunch: outcome })}\n`);
      return outcome.status === "started"
        ? { kind: "started" }
        : {
            kind: "refused",
            reason:
              outcome.status === "missing"
                ? "no-launcher-record"
                : outcome.reason === "deadline-exceeded"
                  ? "deadline-exceeded"
                  : "invalid-receipt",
          };
    },
  };
}
