import { DESKTOP_FLAVOR_IDENTITIES } from "@octant/host-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: {
    commandLine: { hasSwitch: vi.fn(() => false), getSwitchValue: vi.fn(), appendSwitch: vi.fn() },
    getPath: vi.fn(() => "/tmp"),
    on: vi.fn(),
    quit: vi.fn(),
    requestSingleInstanceLock: vi.fn(() => true),
    setAsDefaultProtocolClient: vi.fn(() => true),
    setName: vi.fn(),
    setPath: vi.fn(),
    whenReady: vi.fn(() => new Promise<void>(() => undefined)),
  },
  BrowserWindow: class {
    static fromWebContents() {
      return null;
    }
  },
  dialog: { showErrorBox: vi.fn(), showOpenDialog: vi.fn() },
  ipcMain: { handle: vi.fn() },
  nativeTheme: {
    prefersReducedTransparency: false,
    shouldUseHighContrastColors: false,
  },
  powerMonitor: {},
  powerSaveBlocker: { start: vi.fn(() => 1), stop: vi.fn(), isStarted: vi.fn(() => true) },
  protocol: { registerSchemesAsPrivileged: vi.fn() },
  screen: {},
  systemPreferences: {},
}));

import {
  installNativeMenuIpcHandlers,
  installProviderCredentialIpcHandlers,
  installHubAdministrationIpcHandlers,
  installPrivateListenerIpcHandlers,
  installRemoteDeviceIpcHandlers,
  installHostIdentityIpcHandlers,
  createMainBrowserWindowOptions,
  createProjectWindowAuthorityRefresh,
  createTrustedRendererRequestRegistry,
  decorateTrustedRendererHeaders,
  preconnectRendererOrigins,
  prepareDevelopmentRendererUrl,
  preparePackagedRendererQuery,
  createDesktopWindowContextRegistry,
  createProjectWindowAuthorityLifecycle,
  createProjectWindowPreparationCleanup,
  refreshProjectWindowAuthoritiesAfterHostRestart,
  requestProjectWindowWhileRunning,
  restartDesktopHostAndRefreshWindowAuthorities,
  resolveBrowserSurfaceBounds,
  decideBeforeQuit,
  decideInteractiveQuit,
  planHostQuitAfterLastClient,
  signalStartsForcedQuit,
  resolveDesktopDataDirectory,
  resolveDesktopHostCapabilities,
  resolveConfiguredServerPort,
  shouldRecoverWindowAfterRendererExit,
  resolveCodeFileHelperPath,
  resolveKeychainHelperPath,
  validateProjectWindowTarget,
} from "./main";
import type { RemoteDeviceControlService } from "./remoteDeviceControls";
import { CredentialStoreFailure, type CredentialStore } from "@octant/host-runtime";
import { ProjectWindowAuthorityUnavailableError } from "./projectRootPicker";

describe("packaged desktop storage identity", () => {
  it("uses the canonical Octant Application Support directory on macOS", () => {
    expect(
      resolveDesktopDataDirectory(undefined, "/Users/test/Library/Application Support", "darwin"),
    ).toBe("/Users/test/Library/Application Support/Octant");
  });

  it("uses the XDG data home on Linux", () => {
    expect(resolveDesktopDataDirectory(undefined, "/home/test/.config", "linux")).toBe(
      "/home/test/.local/share/octant",
    );
  });

  it("honors Linux XDG_DATA_HOME when resolving the data directory", () => {
    expect(
      resolveDesktopDataDirectory(undefined, "/home/test/.config", "linux", {
        XDG_DATA_HOME: "/mnt/data",
      }),
    ).toBe("/mnt/data/octant");
  });

  it("preserves an explicit isolated data directory", () => {
    expect(
      resolveDesktopDataDirectory(
        "/tmp/octant-qa",
        "/Users/test/Library/Application Support",
        "darwin",
      ),
    ).toBe("/private/tmp/octant-qa");
    expect(resolveDesktopDataDirectory("/tmp/octant-qa", "/home/test/.config", "linux")).toBe(
      "/tmp/octant-qa",
    );
  });
});

describe("canonical local host endpoint", () => {
  it("uses the same stable port for Electron and browser clients by default", () => {
    expect(resolveConfiguredServerPort({})).toBe(13_773);
    expect(resolveConfiguredServerPort({ OCTANT_SERVER_PORT: "14000" })).toBe(14_000);
  });

  it("starts Nightly's test host on its own port unless OCTANT_SERVER_PORT overrides it", () => {
    expect(resolveConfiguredServerPort({}, 13_774)).toBe(13_774);
    expect(resolveConfiguredServerPort({ OCTANT_SERVER_PORT: "14000" }, 13_774)).toBe(14_000);
  });
});

describe("packaged desktop host capabilities", () => {
  it("reports Glass for macOS and Windows 11, the Simulator frame only for macOS, and the Android frame on every host", () => {
    expect(resolveDesktopHostCapabilities("darwin")).toEqual({
      liveBrowserSupported: false,
      liveAndroidFrameSupported: true,
      liveSimulatorFrameSupported: true,
      sidebarVibrancySupported: true,
    });
    expect(resolveDesktopHostCapabilities("linux")).toEqual({
      liveBrowserSupported: false,
      liveAndroidFrameSupported: true,
      liveSimulatorFrameSupported: false,
      sidebarVibrancySupported: false,
    });
    // Glass on Windows is Mica, which Windows 11 22H2 (build 22621) first draws.
    expect(resolveDesktopHostCapabilities("win32", false, "10.0.22621")).toMatchObject({
      sidebarVibrancySupported: true,
    });
    expect(resolveDesktopHostCapabilities("win32", false, "10.0.19045")).toMatchObject({
      sidebarVibrancySupported: false,
    });
    expect(resolveDesktopHostCapabilities("darwin", true)).toEqual({
      liveBrowserSupported: true,
      liveAndroidFrameSupported: true,
      liveSimulatorFrameSupported: true,
      sidebarVibrancySupported: true,
    });
  });
});

describe("native browser surface bounds under renderer zoom", () => {
  const windowWithZoom = (zoomFactor: number, content = { width: 1200, height: 800 }) => ({
    getContentBounds: () => content,
    webContents: { getZoomFactor: () => zoomFactor },
  });

  it("scales CSS-pixel rectangles to DIPs for zoom < 1, 1, and > 1 and rejects bounds outside the window", () => {
    expect(
      resolveBrowserSurfaceBounds({ x: 750, y: 100, width: 750, height: 900 }, windowWithZoom(0.8)),
    ).toEqual({ x: 600, y: 80, width: 600, height: 720 });

    expect(
      resolveBrowserSurfaceBounds({ x: 600, y: 80, width: 600, height: 720 }, windowWithZoom(1)),
    ).toEqual({ x: 600, y: 80, width: 600, height: 720 });

    expect(
      resolveBrowserSurfaceBounds({ x: 480, y: 80, width: 480, height: 560 }, windowWithZoom(1.25)),
    ).toEqual({ x: 600, y: 100, width: 600, height: 700 });

    expect(() =>
      resolveBrowserSurfaceBounds({ x: 480, y: 80, width: 520, height: 560 }, windowWithZoom(1.25)),
    ).toThrow("Octant rejected Browser surface bounds outside the owning window.");
  });

  it("clamps zoomed-out top edges up to the 36-DIP inset while still rejecting invalid raw top bounds", () => {
    expect(
      resolveBrowserSurfaceBounds({ x: 750, y: 36, width: 750, height: 964 }, windowWithZoom(0.8)),
    ).toEqual({ x: 600, y: 36, width: 600, height: 764 });

    expect(
      resolveBrowserSurfaceBounds({ x: 0, y: 36, width: 1791, height: 1158 }, windowWithZoom(0.67)),
    ).toEqual({ x: 0, y: 36, width: 1200, height: 764 });

    expect(() =>
      resolveBrowserSurfaceBounds({ x: 750, y: 20, width: 750, height: 964 }, windowWithZoom(0.8)),
    ).toThrow("Octant rejected Browser surface bounds outside the owning window.");

    expect(() =>
      resolveBrowserSurfaceBounds({ x: 750, y: 36, width: 750, height: 5 }, windowWithZoom(0.8)),
    ).toThrow("Octant rejected Browser surface bounds outside the owning window.");

    expect(() =>
      resolveBrowserSurfaceBounds({ x: 600, y: 35, width: 600, height: 720 }, windowWithZoom(1)),
    ).toThrow("Octant rejected Browser surface bounds outside the owning window.");
  });

  it("clamps zoomed-in rounding overshoot at window edges while rejecting genuinely out-of-window bounds", () => {
    const nonDivisible = windowWithZoom(1.25, { width: 1202, height: 802 });

    expect(
      resolveBrowserSurfaceBounds({ x: 0, y: 36, width: 962, height: 606 }, nonDivisible),
    ).toEqual({ x: 0, y: 45, width: 1202, height: 757 });

    expect(() =>
      resolveBrowserSurfaceBounds({ x: 0, y: 36, width: 1400, height: 606 }, nonDivisible),
    ).toThrow("Octant rejected Browser surface bounds outside the owning window.");

    expect(() =>
      resolveBrowserSurfaceBounds(
        { x: 0, y: 36, width: 1203, height: 700 },
        windowWithZoom(1, { width: 1202, height: 802 }),
      ),
    ).toThrow("Octant rejected Browser surface bounds outside the owning window.");
  });
});

describe("a person's quit after a failed start", () => {
  const settled = {
    startupFailed: false,
    preparingQuit: false,
    quitPrepared: false,
    quitAccepted: false,
    quitCanPrompt: false,
    quittingForNativeUpdate: false,
    systemShuttingDown: false,
  };

  it("a quit chosen from the menu after a failed start is handed to the failed start's quit instead of being dropped as a quit already running", () => {
    // A failed start leaves preparingQuit set while it waits for before-quit
    // to reach the failed start's own quit or the recovery screen.
    expect(decideInteractiveQuit({ ...settled, startupFailed: true, preparingQuit: true })).toBe(
      "end-failed-start",
    );
    expect(decideInteractiveQuit({ ...settled, preparingQuit: true })).toBe("already-quitting");
    expect(decideInteractiveQuit(settled)).toBe("ask");
    // A failed start that no longer holds the quit has nothing to hand it to.
    expect(decideInteractiveQuit({ ...settled, startupFailed: true })).toBe("ask");
  });
});

describe("native update quit precedence", () => {
  it("runs noninteractive quit when a portable-image or native update races with an interactive quit", () => {
    expect(
      decideBeforeQuit({
        preparingQuit: false,
        quitCanPrompt: true,
        quittingForNativeUpdate: true,
        platform: "linux",
        hasWindows: true,
        systemShuttingDown: false,
        quitFromSignal: false,
      }),
    ).toBe("prepare-noninteractive-quit");

    expect(
      decideBeforeQuit({
        preparingQuit: false,
        quitCanPrompt: true,
        quittingForNativeUpdate: false,
        platform: "linux",
        hasWindows: true,
        systemShuttingDown: false,
        quitFromSignal: false,
      }),
    ).toBe("interactive-local-quit");

    expect(
      decideBeforeQuit({
        preparingQuit: false,
        quitCanPrompt: false,
        quittingForNativeUpdate: true,
        platform: "darwin",
        hasWindows: true,
        systemShuttingDown: false,
        quitFromSignal: false,
      }),
    ).toBe("prepare-noninteractive-quit");
  });

  it("quits without asking anything when SIGTERM, SIGINT or SIGHUP asks it to, even with windows open on macOS", () => {
    const signalled = {
      preparingQuit: false,
      quittingForNativeUpdate: false,
      platform: "darwin",
      hasWindows: true,
      systemShuttingDown: false,
      quitFromSignal: true,
    };
    // Without the signal, the same quit is the Dock's Quit and asks first.
    expect(decideBeforeQuit({ ...signalled, quitCanPrompt: false, quitFromSignal: false })).toBe(
      "preflight-native-quit",
    );
    expect(decideBeforeQuit({ ...signalled, quitCanPrompt: false })).toBe(
      "prepare-noninteractive-quit",
    );
    // A person's quit that the Files check already let through does not ask
    // about running work once a signal arrives either.
    expect(decideBeforeQuit({ ...signalled, quitCanPrompt: true })).toBe(
      "prepare-noninteractive-quit",
    );
    expect(decideBeforeQuit({ ...signalled, quitCanPrompt: false, preparingQuit: true })).toBe(
      "ignore",
    );
  });

  it("leaves a quit that is already under way to its own course when a signal arrives", () => {
    const idle = { preparingQuit: false, quitPrepared: false, askingAboutUnsavedEdits: false };
    expect(signalStartsForcedQuit(idle)).toBe(true);
    // The person may still cancel a quit that is asking; a signal must not
    // mark it as forced and leave that mark for the next quit.
    expect(signalStartsForcedQuit({ ...idle, preparingQuit: true })).toBe(false);
    expect(signalStartsForcedQuit({ ...idle, quitPrepared: true })).toBe(false);
    // Nor may it skip the person's answer about unsaved edits.
    expect(signalStartsForcedQuit({ ...idle, askingAboutUnsavedEdits: true })).toBe(false);
  });

  it("keeps last-client host quit noninteractive and uncancelled when a native update quit races in", () => {
    expect(
      planHostQuitAfterLastClient({
        quitPrepared: false,
        preparingQuit: false,
        quittingForNativeUpdate: true,
      }),
    ).toEqual({
      action: "prepare",
      interactive: false,
      checkStillRequested: false,
    });

    expect(
      planHostQuitAfterLastClient({
        quitPrepared: false,
        preparingQuit: false,
        quittingForNativeUpdate: false,
      }),
    ).toEqual({
      action: "prepare",
      interactive: true,
      checkStillRequested: true,
    });

    expect(
      planHostQuitAfterLastClient({
        quitPrepared: true,
        preparingQuit: false,
        quittingForNativeUpdate: true,
      }),
    ).toEqual({ action: "already-prepared" });

    expect(
      planHostQuitAfterLastClient({
        quitPrepared: false,
        preparingQuit: true,
        quittingForNativeUpdate: true,
      }),
    ).toEqual({ action: "already-preparing" });
  });
});

describe("development renderer startup", () => {
  it("warms the host and development origins without opening duplicate sockets", () => {
    const preconnect = vi.fn();
    preconnectRendererOrigins(
      { preconnect },
      {
        serverUrl: "http://127.0.0.1:13773/api/shell/bootstrap",
        developmentUrl: "http://localhost:5173/?serverUrl=http://127.0.0.1:13773",
      },
    );

    expect(preconnect.mock.calls).toEqual([
      [{ url: "http://127.0.0.1:13773", numSockets: 2 }],
      [{ url: "http://localhost:5173", numSockets: 1 }],
    ]);

    preconnectRendererOrigins(
      { preconnect },
      {
        serverUrl: "http://127.0.0.1:13773",
        developmentUrl: "http://127.0.0.1:13773/dev",
      },
    );
    expect(preconnect).toHaveBeenLastCalledWith({
      url: "http://127.0.0.1:13773",
      numSockets: 2,
    });
    expect(preconnect).toHaveBeenCalledTimes(3);
  });

  it("keeps connection warming best-effort", () => {
    expect(() =>
      preconnectRendererOrigins(
        {
          preconnect: () => {
            throw new Error("network service unavailable");
          },
        },
        { serverUrl: "http://127.0.0.1:13773", developmentUrl: "not a URL" },
      ),
    ).not.toThrow();
  });

  it("carries the window, server, and development authority parameters to Vite", () => {
    const url = new URL(
      prepareDevelopmentRendererUrl(
        "http://localhost:5173/?existing=keep",
        "window-a",
        "http://127.0.0.1:13773",
      ),
    );
    expect(url.searchParams.get("existing")).toBe("keep");
    expect(url.searchParams.get("windowId")).toBe("window-a");
    expect(url.searchParams.get("serverUrl")).toBe("http://127.0.0.1:13773");
    expect(url.searchParams.has("developmentWebBootstrap")).toBe(false);
  });

  it("gives the launch window's development page no host address before its host runs", () => {
    const url = new URL(prepareDevelopmentRendererUrl("http://localhost:5173/", "window-a"));
    expect(url.searchParams.get("windowId")).toBe("window-a");
    expect(url.searchParams.has("serverUrl")).toBe(false);
  });

  it("loads the packaged renderer with the server URL and no caller-selected window identity", () => {
    expect(preparePackagedRendererQuery("http://127.0.0.1:13773")).toEqual({
      serverUrl: "http://127.0.0.1:13773",
    });
  });

  it("strips forged renderer identity and injects it only for the trusted shell frame", () => {
    const context = {
      serverOrigin: "http://127.0.0.1:13773",
      rendererIdentity: "A".repeat(43),
      developmentOrigin: "http://localhost:5173",
    };
    const trusted = decorateTrustedRendererHeaders({
      requestHeaders: {
        "X-Octant-Renderer-Identity": "forged",
        "X-Octant-Human-Presentation": "forged",
        "X-Octant-Native-Main-Authority": "forged",
        accept: "application/json",
      },
      requestUrl: "http://127.0.0.1:13773/api/shell/bootstrap",
      frameUrl: "http://localhost:5173/?serverUrl=http%3A%2F%2F127.0.0.1%3A13773",
      context,
    });
    expect(trusted).toMatchObject({
      accept: "application/json",
      "x-octant-renderer-identity": context.rendererIdentity,
    });
    expect(trusted["X-Octant-Renderer-Identity"]).toBeUndefined();
    expect(trusted["X-Octant-Human-Presentation"]).toBeUndefined();
    expect(trusted["x-octant-human-presentation"]).toBeUndefined();
    expect(trusted["X-Octant-Native-Main-Authority"]).toBeUndefined();
    expect(trusted["x-octant-native-main-authority"]).toBeUndefined();

    const untrustedFrame = decorateTrustedRendererHeaders({
      requestHeaders: { "x-octant-renderer-identity": "forged" },
      requestUrl: "http://127.0.0.1:13773/api/shell/bootstrap",
      frameUrl: "file:///tmp/renderer.html",
      context,
    });
    expect(untrustedFrame["x-octant-renderer-identity"]).toBeUndefined();

    const otherServer = decorateTrustedRendererHeaders({
      requestHeaders: { "x-octant-renderer-identity": "forged" },
      requestUrl: "http://localhost:13773/api/shell/bootstrap",
      frameUrl: "http://localhost:5173/",
      context,
    });
    expect(otherServer["x-octant-renderer-identity"]).toBeUndefined();
  });

  it("removes a renderer request context when its window closes", () => {
    const registry = createTrustedRendererRequestRegistry();
    const context = {
      serverOrigin: "http://127.0.0.1:13773",
      rendererIdentity: "A".repeat(43),
    };
    registry.set(42, context);
    expect(registry.get(42)).toBe(context);
    registry.remove(42);
    expect(registry.get(42)).toBeUndefined();
  });
});

function deferred() {
  let resolve: (() => void) | undefined;
  const promise = new Promise<void>((next) => {
    resolve = next;
  });
  return { promise, resolve: () => resolve?.() };
}

describe("Project window BrowserWindow construction", () => {
  it("labels only a Nightly application window through its local preload bootstrap", () => {
    const input: Parameters<typeof createMainBrowserWindowOptions>[0] = {
      bounds: { x: 10, y: 20, width: 1000, height: 720 },
      capability: "A".repeat(43),
      windowId: "00000000-0000-4000-8000-000000000201",
      preloadPath: "/app/preload.mjs",
      browserWindow: { backgroundColor: "#131417", frame: true },
    };
    expect(
      createMainBrowserWindowOptions({
        ...input,
        applicationFlavor: "nightly",
        productName: DESKTOP_FLAVOR_IDENTITIES.nightly.productName,
      }).webPreferences?.additionalArguments,
    ).toContain("--octant-application-flavor=nightly");
    expect(
      createMainBrowserWindowOptions({
        ...input,
        applicationFlavor: "nightly",
        productName: DESKTOP_FLAVOR_IDENTITIES.nightly.productName,
      }).webPreferences?.additionalArguments,
    ).toContain("--octant-application-name=Octant Nightly");
    expect(
      createMainBrowserWindowOptions({
        ...input,
        applicationFlavor: "nightly",
        productName: "Other",
      }).webPreferences?.additionalArguments,
    ).not.toContain("--octant-application-flavor=nightly");
    expect(createMainBrowserWindowOptions(input).webPreferences?.additionalArguments).not.toContain(
      "--octant-application-flavor=nightly",
    );
    expect(
      createMainBrowserWindowOptions({
        ...input,
        applicationFlavor: "nightly",
        productName: DESKTOP_FLAVOR_IDENTITIES.nightly.productName,
        applicationData: "test-data",
      }).webPreferences?.additionalArguments,
    ).toContain("--octant-application-data=test-data");
    expect(
      createMainBrowserWindowOptions({ ...input, applicationData: "test-data" }).webPreferences
        ?.additionalArguments,
    ).not.toContain("--octant-application-data=test-data");
  });

  it("consumes the resolved native presentation without overriding the frameless contract", () => {
    const options = createMainBrowserWindowOptions({
      bounds: { x: 10, y: 20, width: 1000, height: 720 },
      capability: "A".repeat(43),
      windowId: "00000000-0000-4000-8000-000000000201",
      preloadPath: "/app/preload.mjs",
      browserWindow: {
        backgroundColor: "#00000000",
        titleBarStyle: "hiddenInset",
        transparent: true,
        vibrancy: "sidebar",
      },
    });
    expect(options).not.toHaveProperty("trafficLightPosition");
    expect(options).toMatchObject({
      x: 10,
      y: 20,
      width: 1000,
      height: 720,
      minWidth: 900,
      minHeight: 600,
      backgroundColor: "#00000000",
      titleBarStyle: "hiddenInset",
      transparent: true,
      vibrancy: "sidebar",
      visualEffectState: "active",
      webPreferences: {
        additionalArguments: [
          `--octant-project-capability=${"A".repeat(43)}`,
          "--octant-window-id=00000000-0000-4000-8000-000000000201",
        ],
        preload: "/app/preload.mjs",
        sandbox: true,
        webSecurity: true,
      },
    });
  });

  it("passes an optional one-time Project target only to the requested window", () => {
    expect(
      createMainBrowserWindowOptions({
        bounds: { x: 10, y: 20, width: 1000, height: 720 },
        capability: "A".repeat(43),
        windowId: "00000000-0000-4000-8000-000000000201",
        initialProjectId: "00000000-0000-4000-8000-000000000203",
        preloadPath: "/app/preload.mjs",
        browserWindow: {
          backgroundColor: "#00000000",
          titleBarStyle: "hiddenInset",
          transparent: true,
        },
      }).webPreferences?.additionalArguments,
    ).toEqual([
      `--octant-project-capability=${"A".repeat(43)}`,
      "--octant-window-id=00000000-0000-4000-8000-000000000201",
      "--octant-initial-project-id=00000000-0000-4000-8000-000000000203",
    ]);
  });

  it("passes an exact Project thread target to a secondary renderer", () => {
    expect(
      createMainBrowserWindowOptions({
        bounds: { x: 10, y: 20, width: 1000, height: 720 },
        capability: "A".repeat(43),
        windowId: "00000000-0000-4000-8000-000000000201",
        initialProjectId: "00000000-0000-4000-8000-000000000203",
        initialThreadMode: "code",
        initialThreadId: "00000000-0000-4000-8000-000000000204",
        preloadPath: "/app/preload.mjs",
        browserWindow: {
          backgroundColor: "#00000000",
          titleBarStyle: "hiddenInset",
          transparent: true,
        },
      }).webPreferences?.additionalArguments,
    ).toEqual([
      `--octant-project-capability=${"A".repeat(43)}`,
      "--octant-window-id=00000000-0000-4000-8000-000000000201",
      "--octant-initial-project-id=00000000-0000-4000-8000-000000000203",
      "--octant-initial-thread-mode=code",
      "--octant-initial-thread-id=00000000-0000-4000-8000-000000000204",
    ]);
  });

  it("rejects initial thread arguments without their Project authority", () => {
    expect(() =>
      createMainBrowserWindowOptions({
        bounds: { x: 10, y: 20, width: 1000, height: 720 },
        capability: "A".repeat(43),
        windowId: "00000000-0000-4000-8000-000000000201",
        initialThreadMode: "code",
        initialThreadId: "00000000-0000-4000-8000-000000000204",
        preloadPath: "/app/preload.mjs",
        browserWindow: {
          backgroundColor: "#00000000",
          titleBarStyle: "hiddenInset",
          transparent: true,
        },
      }),
    ).toThrow("initial thread target requires a Project");
  });

  it("strictly validates the renderer Project window request", () => {
    const target = validateProjectWindowTarget({
      kind: "project",
      projectId: "00000000-0000-4000-8000-000000000203",
    });
    expect(target).toEqual({
      kind: "project",
      projectId: "00000000-0000-4000-8000-000000000203",
    });
    expect(Object.isFrozen(target)).toBe(true);

    expect(
      validateProjectWindowTarget({
        kind: "project-thread",
        projectId: "00000000-0000-4000-8000-000000000203",
        mode: "code",
        threadId: "00000000-0000-4000-8000-000000000204",
      }),
    ).toEqual({
      kind: "project-thread",
      projectId: "00000000-0000-4000-8000-000000000203",
      mode: "code",
      threadId: "00000000-0000-4000-8000-000000000204",
    });

    for (const value of [
      { kind: "project", projectId: "not-a-uuid" },
      { kind: "project", projectId: "00000000-0000-4000-8000-000000000203", extra: true },
      { kind: "thread", projectId: "00000000-0000-4000-8000-000000000203" },
      null,
    ]) {
      expect(() => validateProjectWindowTarget(value)).toThrow(
        "Octant rejected an invalid Project window target.",
      );
    }
  });
});

describe("desktop Project window ownership", () => {
  it("resolves only independently registered live windows and removes exact ownership", () => {
    const registry = createDesktopWindowContextRegistry<{
      readonly id: number;
      readonly isDestroyed: () => boolean;
      readonly name: string;
    }>();
    const primary = { id: 1, isDestroyed: () => false, name: "primary" };
    const secondary = { id: 2, isDestroyed: () => false, name: "secondary" };
    registry.register(primary, { windowId: "window-a", capability: "A".repeat(43) });
    registry.register(secondary, { windowId: "window-b", capability: "B".repeat(43) });

    expect(registry.resolve(primary)).toMatchObject({
      window: primary,
      windowId: "window-a",
      capability: "A".repeat(43),
    });
    expect(registry.resolve(secondary)).toMatchObject({
      window: secondary,
      windowId: "window-b",
      capability: "B".repeat(43),
    });
    expect(() => registry.resolve({ id: 3, isDestroyed: () => false, name: "unknown" })).toThrow(
      "Octant rejected an unauthorized native window request.",
    );

    registry.remove(primary);
    expect(() => registry.resolve(primary)).toThrow(
      "Octant rejected an unauthorized native window request.",
    );
    expect(registry.resolve(secondary).window).toBe(secondary);
  });

  it("fails closed for a destroyed or replaced BrowserWindow identity", () => {
    const registry = createDesktopWindowContextRegistry<{
      readonly id: number;
      readonly isDestroyed: () => boolean;
    }>();
    let destroyed = false;
    const window = { id: 1, isDestroyed: () => destroyed };
    registry.register(window, { windowId: "window-a", capability: "A".repeat(43) });

    expect(() => registry.resolve({ id: 1, isDestroyed: () => false })).toThrow(
      "Octant rejected an unauthorized native window request.",
    );
    destroyed = true;
    expect(() => registry.resolve(window)).toThrow(
      "Octant rejected an unauthorized native window request.",
    );
  });

  it("replaces authority only for the exact live window after a host restart", () => {
    const registry = createDesktopWindowContextRegistry<{
      readonly id: number;
      readonly isDestroyed: () => boolean;
    }>();
    let secondaryDestroyed = false;
    const primary = { id: 1, isDestroyed: () => false };
    const secondary = { id: 2, isDestroyed: () => secondaryDestroyed };
    registry.register(primary, { windowId: "window-a", capability: "A".repeat(43) });
    registry.register(secondary, { windowId: "window-b", capability: "B".repeat(43) });

    expect(registry.active().map(({ windowId }) => windowId)).toEqual(["window-a", "window-b"]);
    expect(registry.replaceCapability(primary, "C".repeat(43))).toMatchObject({
      window: primary,
      windowId: "window-a",
      capability: "C".repeat(43),
    });
    expect(registry.resolve(primary).capability).toBe("C".repeat(43));

    secondaryDestroyed = true;
    expect(registry.active().map(({ windowId }) => windowId)).toEqual(["window-a"]);
    expect(registry.replaceCapability(secondary, "D".repeat(43))).toBeUndefined();
  });
});

describe("Project window authority production lifecycle", () => {
  it("coalesces one authority refresh per replacement host instance", async () => {
    const refreshing = deferred();
    const refresh = vi.fn(async () => refreshing.promise);
    const replace = createProjectWindowAuthorityRefresh("initial-instance", refresh);
    const host = {
      url: "http://127.0.0.1:13773/",
      instanceId: "replacement-instance",
      ownership: "desktop-owned" as const,
    };

    const first = replace(host);
    const second = replace(host);
    expect(refresh).toHaveBeenCalledOnce();
    refreshing.resolve();
    await Promise.all([first, second]);
    await replace(host);

    expect(refresh).toHaveBeenCalledOnce();
  });

  it("refreshes every live Project window after the replacement host starts", async () => {
    const host = {
      url: "http://127.0.0.1:13773/",
      instanceId: "replacement-instance",
      ownership: "desktop-owned" as const,
    };
    const primary = vi.fn().mockResolvedValue(undefined);
    const secondary = vi.fn().mockResolvedValue(undefined);

    await refreshProjectWindowAuthoritiesAfterHostRestart(host, [
      { refreshAuthorityAfterHostRestart: primary },
      { refreshAuthorityAfterHostRestart: secondary },
    ]);

    expect(primary).toHaveBeenCalledWith(host);
    expect(secondary).toHaveBeenCalledWith(host);
  });

  it("does not complete a desktop host restart before live window authorities are fresh", async () => {
    const order: string[] = [];
    const host = {
      url: "http://127.0.0.1:13773/",
      instanceId: "replacement-instance",
      ownership: "desktop-owned" as const,
    };

    await expect(
      restartDesktopHostAndRefreshWindowAuthorities({
        restart: async () => {
          order.push("restart");
          return { status: "running", host };
        },
        refreshWindowAuthorities: async (replacement) => {
          order.push(`refresh:${replacement.instanceId}`);
        },
      }),
    ).resolves.toEqual({ status: "running", host, windowAuthorities: "ready" });
    expect(order).toEqual(["restart", "refresh:replacement-instance"]);
  });

  it("returns a healthy replacement host separately when window authority refresh needs retry", async () => {
    const host = {
      url: "http://127.0.0.1:13773/",
      instanceId: "replacement-instance",
      ownership: "desktop-owned" as const,
    };

    await expect(
      restartDesktopHostAndRefreshWindowAuthorities({
        restart: vi.fn().mockResolvedValue({ status: "running", host }),
        refreshWindowAuthorities: vi.fn().mockRejectedValue(new Error("window closed")),
      }),
    ).resolves.toEqual({ status: "running", host, windowAuthorities: "attention-required" });
  });

  it("refreshes no window authority when quit refused the restart", async () => {
    const refreshWindowAuthorities = vi.fn(async () => undefined);
    await expect(
      restartDesktopHostAndRefreshWindowAuthorities({
        restart: async () => ({ status: "closing" }),
        refreshWindowAuthorities,
      }),
    ).resolves.toEqual({ status: "closing" });
    expect(refreshWindowAuthorities).not.toHaveBeenCalled();
  });

  it("awaits registration before construction and renderer load", async () => {
    const order: string[] = [];
    const registered = deferred();
    const lifecycle = createProjectWindowAuthorityLifecycle();
    const opening = lifecycle.open({
      register: async () => {
        order.push("register-start");
        await registered.promise;
        order.push("register-end");
        return { capability: "A".repeat(43), revoke: vi.fn() };
      },
      construct: (capability) => {
        order.push(`construct:${capability}`);
        return { id: "window" };
      },
      prepare: () => order.push("prepare"),
      load: async () => void order.push("load"),
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(["register-start"]);
    registered.resolve();
    await opening;
    expect(order).toEqual([
      "register-start",
      "register-end",
      `construct:${"A".repeat(43)}`,
      "prepare",
      "load",
    ]);
  });

  it("prevents construction and load when registration fails", async () => {
    const construct = vi.fn();
    const load = vi.fn();
    const lifecycle = createProjectWindowAuthorityLifecycle();

    await expect(
      lifecycle.open({
        register: vi.fn().mockRejectedValue(new Error("private capability")),
        construct,
        prepare: vi.fn(),
        load,
      }),
    ).rejects.toMatchObject({ message: "Octant could not open its Project window." });
    expect(construct).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it("tells the user which host state refused the window, not a generic sentence", async () => {
    const lifecycle = createProjectWindowAuthorityLifecycle();

    await expect(
      lifecycle.open({
        register: vi.fn().mockRejectedValue(new ProjectWindowAuthorityUnavailableError()),
        construct: vi.fn(),
        prepare: vi.fn(),
        load: vi.fn(),
      }),
    ).rejects.toMatchObject({
      message: "Octant cannot authorize this Project window while host time recovery is required.",
    });
  });

  it("waits for close revocation before recreating with a distinct capability", async () => {
    const revoking = deferred();
    const firstRevoke = vi.fn(() => revoking.promise);
    const secondRevoke = vi.fn().mockResolvedValue(undefined);
    const register = vi
      .fn()
      .mockResolvedValueOnce({ capability: "A".repeat(43), revoke: firstRevoke })
      .mockResolvedValueOnce({ capability: "B".repeat(43), revoke: secondRevoke });
    const constructed: string[] = [];
    const lifecycle = createProjectWindowAuthorityLifecycle();
    const options = () => ({
      register,
      construct: (capability: string) => {
        constructed.push(capability);
        return {};
      },
      prepare: vi.fn(),
      load: vi.fn().mockResolvedValue(undefined),
    });

    const first = await lifecycle.open(options());
    const closing = first.close();
    const second = lifecycle.open(options());
    await Promise.resolve();
    await Promise.resolve();
    expect(firstRevoke).toHaveBeenCalledOnce();
    expect(register).toHaveBeenCalledOnce();

    revoking.resolve();
    await closing;
    await second;
    expect(register).toHaveBeenCalledTimes(2);
    expect(constructed).toEqual(["A".repeat(43), "B".repeat(43)]);
  });

  it("replaces stale authority after a host restart and revokes the replacement on close", async () => {
    const firstRevoke = vi.fn().mockResolvedValue(undefined);
    const replacementRevoke = vi.fn().mockResolvedValue(undefined);
    const lifecycle = createProjectWindowAuthorityLifecycle();
    const opened = await lifecycle.open({
      register: async () => ({ capability: "A".repeat(43), revoke: firstRevoke }),
      construct: () => ({}),
      prepare: vi.fn(),
      load: vi.fn().mockResolvedValue(undefined),
    });

    await expect(
      lifecycle.refreshAfterHostRestart(async () => ({
        capability: "B".repeat(43),
        revoke: replacementRevoke,
      })),
    ).resolves.toMatchObject({ capability: "B".repeat(43) });
    await opened.close();

    expect(firstRevoke).not.toHaveBeenCalled();
    expect(replacementRevoke).toHaveBeenCalledOnce();
  });

  it("revokes once before server stop during quit", async () => {
    const order: string[] = [];
    const lifecycle = createProjectWindowAuthorityLifecycle();
    const opened = await lifecycle.open({
      register: async () => ({
        capability: "A".repeat(43),
        revoke: async () => void order.push("revoke"),
      }),
      construct: () => ({}),
      prepare: vi.fn(),
      load: vi.fn().mockResolvedValue(undefined),
    });

    await lifecycle.shutdown(async () => void order.push("stop-server"));
    await opened.close();

    expect(order).toEqual(["revoke", "stop-server"]);
  });

  it("waits for in-flight registration before quit revokes and stops the server", async () => {
    const order: string[] = [];
    const registered = deferred();
    const lifecycle = createProjectWindowAuthorityLifecycle();
    const opening = lifecycle.open({
      register: async () => {
        order.push("register-start");
        await registered.promise;
        order.push("register-end");
        return {
          capability: "A".repeat(43),
          revoke: async () => void order.push("revoke"),
        };
      },
      construct: () => ({}),
      prepare: vi.fn(),
      load: vi.fn().mockResolvedValue(undefined),
    });
    const shutdown = lifecycle.shutdown(async () => void order.push("stop-server"));

    await Promise.resolve();
    await Promise.resolve();
    expect(order).toEqual(["register-start"]);
    registered.resolve();
    await opening;
    await shutdown;
    expect(order).toEqual(["register-start", "register-end", "revoke", "stop-server"]);
  });

  it("makes shutdown terminal before its first await and rejects late opens", async () => {
    const registered = deferred();
    const firstRegister = vi.fn(async () => {
      await registered.promise;
      return { capability: "A".repeat(43), revoke: vi.fn() };
    });
    const lifecycle = createProjectWindowAuthorityLifecycle();
    const opening = lifecycle.open({
      register: firstRegister,
      construct: () => ({}),
      prepare: vi.fn(),
      load: vi.fn().mockResolvedValue(undefined),
    });
    const stopServer = vi.fn().mockResolvedValue(undefined);
    const shutdown = lifecycle.shutdown(stopServer);
    const secondShutdown = lifecycle.shutdown(vi.fn().mockResolvedValue(undefined));
    const lateRegister = vi.fn();
    const lateConstruct = vi.fn();
    const lateLoad = vi.fn();

    const lateOpen = lifecycle.open({
      register: lateRegister,
      construct: lateConstruct,
      prepare: vi.fn(),
      load: lateLoad,
    });
    expect(secondShutdown).toBe(shutdown);

    registered.resolve();
    await opening;
    await shutdown;
    await expect(lateOpen).rejects.toMatchObject({
      message: "Octant Project window lifecycle is unavailable.",
    });
    expect(lateRegister).not.toHaveBeenCalled();
    expect(lateConstruct).not.toHaveBeenCalled();
    expect(lateLoad).not.toHaveBeenCalled();
    expect(firstRegister).toHaveBeenCalledOnce();
    expect(stopServer).toHaveBeenCalledOnce();
  });

  it("contains revoke failure and still gates recreation and shutdown", async () => {
    const register = vi
      .fn()
      .mockResolvedValueOnce({
        capability: "A".repeat(43),
        revoke: vi.fn().mockRejectedValue(new Error("private capability")),
      })
      .mockResolvedValueOnce({
        capability: "B".repeat(43),
        revoke: vi.fn().mockRejectedValue(new Error("private capability")),
      });
    const lifecycle = createProjectWindowAuthorityLifecycle();
    const options = () => ({
      register,
      construct: () => ({}),
      prepare: vi.fn(),
      load: vi.fn().mockResolvedValue(undefined),
    });

    const first = await lifecycle.open(options());
    await expect(first.close()).resolves.toBeUndefined();
    await expect(lifecycle.open(options())).resolves.toBeDefined();
    const stopServer = vi.fn().mockResolvedValue(undefined);
    await expect(lifecycle.shutdown(stopServer)).resolves.toBeUndefined();
    expect(stopServer).toHaveBeenCalledOnce();
  });

  it.each(["construct", "prepare", "load"] as const)(
    "revokes before surfacing a redacted %s failure",
    async (stage) => {
      const order: string[] = [];
      const lifecycle = createProjectWindowAuthorityLifecycle();
      const opening = lifecycle.open({
        register: async () => ({
          capability: "A".repeat(43),
          revoke: async () => void order.push("revoke"),
        }),
        construct: () => {
          order.push("construct");
          if (stage === "construct") throw new Error("private capability");
          return {};
        },
        prepare: () => {
          order.push("prepare");
          if (stage === "prepare") throw new Error("private capability");
        },
        load: async () => {
          order.push("load");
          if (stage === "load") throw new Error("private capability");
        },
        dispose: () => void order.push("dispose"),
      });

      await expect(opening).rejects.toMatchObject({
        message: "Octant could not open its Project window.",
      });
      expect(order.at(-1)).toBe("revoke");
      expect(JSON.stringify(order)).not.toContain("private capability");
    },
  );
});

describe("Keychain helper runtime path", () => {
  it("uses the canonical Resources/native helper in packaged production", () => {
    expect(
      resolveKeychainHelperPath({
        packaged: true,
        resourcesPath: "/Applications/Octant.app/Contents/Resources",
        moduleUrl:
          "file:///Applications/Octant.app/Contents/Resources/app/apps/desktop/dist/main.mjs",
      }),
    ).toBe("/Applications/Octant.app/Contents/Resources/native/octant-keychain-helper");
  });

  it("keeps the built dist/native helper fallback for development", () => {
    expect(
      resolveKeychainHelperPath({
        packaged: false,
        resourcesPath: "/unused",
        moduleUrl: "file:///repo/apps/desktop/dist/main.mjs",
      }),
    ).toBe("/repo/apps/desktop/dist/native/octant-keychain-helper");
  });
});

describe("Code file helper runtime path", () => {
  it("uses the canonical Resources/native helper in packaged production", () => {
    expect(
      resolveCodeFileHelperPath({
        packaged: true,
        resourcesPath: "/Applications/Octant.app/Contents/Resources",
        moduleUrl:
          "file:///Applications/Octant.app/Contents/Resources/app/apps/desktop/dist/main.mjs",
      }),
    ).toBe("/Applications/Octant.app/Contents/Resources/native/octant-code-file-helper");
  });

  it("uses the built dist/native helper in development", () => {
    expect(
      resolveCodeFileHelperPath({
        packaged: false,
        resourcesPath: "/unused",
        moduleUrl: "file:///repo/apps/desktop/dist/main.mjs",
      }),
    ).toBe("/repo/apps/desktop/dist/native/octant-code-file-helper");
  });
});

describe("Project window production preparation cleanup", () => {
  it("disposes thermal and presentation resources once after later preparation failure", () => {
    const order: string[] = [];
    const controller = { dispose: vi.fn(() => void order.push("controller")) };
    const stopThermal = vi.fn(() => void order.push("thermal"));
    const cleanup = createProjectWindowPreparationCleanup();

    cleanup.trackPresentationController(controller);
    cleanup.trackThermalObserver(stopThermal);
    cleanup.dispose();
    cleanup.dispose();

    expect(order).toEqual(["thermal", "controller"]);
    expect(stopThermal).toHaveBeenCalledOnce();
    expect(controller.dispose).toHaveBeenCalledOnce();
  });

  it("disposes a presentation controller when thermal setup fails before tracking", () => {
    const controller = { dispose: vi.fn() };
    const cleanup = createProjectWindowPreparationCleanup();
    cleanup.trackPresentationController(controller);

    cleanup.dispose();

    expect(controller.dispose).toHaveBeenCalledOnce();
  });

  it("runs tracked production cleanup when a later prepare step throws", async () => {
    const controller = { dispose: vi.fn() };
    const stopThermal = vi.fn();
    const cleanup = createProjectWindowPreparationCleanup();
    const lifecycle = createProjectWindowAuthorityLifecycle();

    await expect(
      lifecycle.open({
        register: async () => ({ capability: "A".repeat(43), revoke: vi.fn() }),
        construct: () => ({}),
        prepare: () => {
          cleanup.trackPresentationController(controller);
          cleanup.trackThermalObserver(stopThermal);
          throw new Error("listener setup failed");
        },
        load: vi.fn(),
        dispose: () => cleanup.dispose(),
      }),
    ).rejects.toMatchObject({ message: "Octant could not open its Project window." });
    expect(stopThermal).toHaveBeenCalledOnce();
    expect(controller.dispose).toHaveBeenCalledOnce();
  });
});

describe("Project window production request gate", () => {
  it("holds a recovery request until replacement preparation settles", async () => {
    let finish = () => {};
    const prepared = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let settled = false;
    const recovery = requestProjectWindowWhileRunning({
      isTearingDown: () => false,
      request: () => prepared,
      handleFailure: vi.fn(),
    }).then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    finish();
    await recovery;
    expect(settled).toBe(true);
  });
  it("does not request a window after teardown begins", () => {
    const request = vi.fn();
    const handleFailure = vi.fn();

    requestProjectWindowWhileRunning({
      isTearingDown: () => true,
      request,
      handleFailure,
    });

    expect(request).not.toHaveBeenCalled();
    expect(handleFailure).not.toHaveBeenCalled();
  });

  it("contains a request rejection when teardown begins before it settles", async () => {
    const handleFailure = vi.fn();
    let tearingDown = false;

    requestProjectWindowWhileRunning({
      isTearingDown: () => tearingDown,
      request: vi.fn().mockRejectedValue(new Error("late lifecycle rejection")),
      handleFailure,
    });
    tearingDown = true;
    await Promise.resolve();
    await Promise.resolve();

    expect(handleFailure).not.toHaveBeenCalled();
  });
});

describe("renderer exit window recovery", () => {
  it("reopens the window for crash-class renderer exits", () => {
    for (const reason of [
      "crashed",
      "abnormal-exit",
      "oom",
      "unresponsive",
      "launch-failed",
      "integrity-failure",
    ]) {
      expect(shouldRecoverWindowAfterRendererExit(reason)).toBe(true);
    }
  });

  it("does not resurrect a window whose renderer exited deliberately", () => {
    for (const reason of ["clean-exit", "killed"]) {
      expect(shouldRecoverWindowAfterRendererExit(reason)).toBe(false);
    }
  });
});

describe("provider credential host operations", () => {
  const providerInstanceId = "7d444840-9dc0-11d1-b245-5ffdce74fad2";

  it("requires an owned window and exposes status without credential reads", async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const sender = {};
    const values = new Map([[providerInstanceId, "private-value"]]);
    const store = credentialStore(values);
    installProviderCredentialIpcHandlers({
      handle: (channel, handler) => void handlers.set(channel, handler),
      resolveOwnedWindow: (event) => {
        if (event !== sender) throw new Error("unauthorized");
      },
      store,
    });

    await expect(
      handlers.get("octant:provider-credential:status")?.(sender, providerInstanceId),
    ).resolves.toBe("stored");
    await expect(
      handlers.get("octant:provider-credential:status")?.({}, providerInstanceId),
    ).rejects.toThrow("Octant rejected an unauthorized credential request.");
    expect(store.resolve).not.toHaveBeenCalled();
    expect([...handlers.keys()]).toEqual([
      "octant:provider-credential:set",
      "octant:provider-credential:status",
      "octant:provider-credential:clear",
      "octant:provider-api-key:list",
      "octant:provider-api-key:add",
      "octant:provider-api-key:rename",
      "octant:provider-api-key:replace",
      "octant:provider-api-key:remove",
      "octant:provider-api-key:set-active",
      "octant:provider-api-key:move",
    ]);
  });

  it("validates again in main and sanitizes store failures", async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const store = credentialStore();
    vi.mocked(store.set).mockRejectedValue(new Error("private-value raw Keychain diagnostic"));
    installProviderCredentialIpcHandlers({
      handle: (channel, handler) => void handlers.set(channel, handler),
      resolveOwnedWindow: vi.fn(),
      store,
    });
    const set = handlers.get("octant:provider-credential:set")!;

    await expect(set({}, "not-a-uuid", "value")).rejects.toThrow(
      "Octant rejected an invalid credential request.",
    );
    await expect(set({}, providerInstanceId, "")).rejects.toThrow(
      "Octant rejected an invalid credential request.",
    );
    const failure = await Promise.resolve(set({}, providerInstanceId, "private-value")).catch(
      (error: unknown) => error,
    );
    expect(String(failure)).toBe("Error: Octant could not store the provider credential.");
  });

  it("rejects foreign senders for set and clear before touching the store", async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const owner = {};
    const store = credentialStore();
    installProviderCredentialIpcHandlers({
      handle: (channel, handler) => void handlers.set(channel, handler),
      resolveOwnedWindow: (event) => {
        if (event !== owner) throw new Error("foreign sender");
      },
      store,
    });

    await expect(
      handlers.get("octant:provider-credential:set")?.({}, providerInstanceId, "fixture-value"),
    ).rejects.toThrow("Octant rejected an unauthorized credential request.");
    await expect(
      handlers.get("octant:provider-credential:clear")?.({}, providerInstanceId),
    ).rejects.toThrow("Octant rejected an unauthorized credential request.");
    expect(store.set).not.toHaveBeenCalled();
    expect(store.delete).not.toHaveBeenCalled();
  });

  it("rejects invalid status and clear UUIDs before touching the store", async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const store = credentialStore();
    installProviderCredentialIpcHandlers({
      handle: (channel, handler) => void handlers.set(channel, handler),
      resolveOwnedWindow: vi.fn(),
      store,
    });

    await expect(
      handlers.get("octant:provider-credential:status")?.({}, "not-a-uuid"),
    ).rejects.toThrow("Octant rejected an invalid credential request.");
    await expect(
      handlers.get("octant:provider-credential:clear")?.({}, "not-a-uuid"),
    ).rejects.toThrow("Octant rejected an invalid credential request.");
    expect(store.has).not.toHaveBeenCalled();
    expect(store.delete).not.toHaveBeenCalled();
  });

  it("rejects non-string credentials and enforces the exact UTF-8 byte boundary", async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const store = credentialStore();
    installProviderCredentialIpcHandlers({
      handle: (channel, handler) => void handlers.set(channel, handler),
      resolveOwnedWindow: vi.fn(),
      store,
    });
    const set = handlers.get("octant:provider-credential:set")!;
    const exactBoundary = "€".repeat(4_096);

    await expect(set({}, providerInstanceId, { credential: "fixture-value" })).rejects.toThrow(
      "Octant rejected an invalid credential request.",
    );
    await expect(set({}, providerInstanceId, exactBoundary)).resolves.toBeUndefined();
    await expect(set({}, providerInstanceId, `${exactBoundary}a`)).rejects.toThrow(
      "Octant rejected an invalid credential request.",
    );
    expect(store.set).toHaveBeenCalledOnce();
    expect(vi.mocked(store.set).mock.calls[0]?.[1]).toHaveLength(4_096);
  });
});

function credentialStore(values = new Map<string, string>()): CredentialStore {
  return {
    set: vi.fn(async (instanceId, credential) => void values.set(instanceId, credential)),
    has: vi.fn(async (instanceId) => values.has(instanceId)),
    resolve: vi.fn(async (instanceId) => values.get(instanceId) ?? ""),
    delete: vi.fn(async (instanceId) => void values.delete(instanceId)),
  };
}

describe("provider credential that points at a linked secret store", () => {
  const providerInstanceId = "7d444840-9dc0-11d1-b245-5ffdce74fad2";
  const pointer = `octant-linked-secret:v1:${JSON.stringify({
    store: "onepassword",
    reference: "op://Private/Gateway/credential",
  })}`;

  function installPointed() {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const store = credentialStore(new Map([[providerInstanceId, pointer]]));
    installProviderCredentialIpcHandlers({
      handle: (channel, handler) => void handlers.set(channel, handler),
      resolveOwnedWindow: vi.fn(),
      store,
    });
    return { handlers, store };
  }

  it("keeps a pasted key, a clear, and a key edit from silently replacing the pointer", async () => {
    const { handlers, store } = installPointed();
    const message =
      "This provider's key comes from a linked password manager. Remove the link in Settings first.";

    await expect(
      handlers.get("octant:provider-credential:set")?.({}, providerInstanceId, "sk-pasted"),
    ).rejects.toThrow(message);
    await expect(
      handlers.get("octant:provider-credential:clear")?.({}, providerInstanceId),
    ).rejects.toThrow(message);
    await expect(
      handlers.get("octant:provider-api-key:add")?.({}, providerInstanceId, "sk-pasted"),
    ).rejects.toThrow(message);
    await expect(
      handlers.get("octant:provider-api-key:remove")?.({}, providerInstanceId, "default"),
    ).rejects.toThrow(message);
    expect(store.set).not.toHaveBeenCalled();
    expect(store.delete).not.toHaveBeenCalled();
  });

  it("lists no keys for a pointer and reports the credential as stored", async () => {
    const { handlers } = installPointed();
    await expect(
      handlers.get("octant:provider-api-key:list")?.({}, providerInstanceId),
    ).resolves.toEqual([]);
    await expect(
      handlers.get("octant:provider-credential:status")?.({}, providerInstanceId),
    ).resolves.toBe("stored");
  });
});

describe("provider API key host operations", () => {
  const providerInstanceId = "7d444840-9dc0-11d1-b245-5ffdce74fad2";
  const FIRST = "sk-ant-first-0000";
  const SECOND = "sk-ant-second-1111";

  function installKeys(values = new Map<string, string>()) {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const sender = {};
    const store = credentialStore(values);
    installProviderCredentialIpcHandlers({
      handle: (channel, handler) => void handlers.set(channel, handler),
      resolveOwnedWindow: (event) => {
        if (event !== sender) throw new Error("unauthorized");
      },
      store,
    });
    const call = (channel: string, ...args: unknown[]) =>
      handlers.get(`octant:provider-api-key:${channel}`)?.(sender, ...args);
    return { call, store, values };
  }

  it("lists labels for a plain stored key without returning its secret", async () => {
    const { call } = installKeys(new Map([[providerInstanceId, FIRST]]));
    const listed = await call("list", providerInstanceId);
    expect(listed).toEqual([{ id: "default", label: "Default", active: true }]);
    expect(JSON.stringify(listed)).not.toContain(FIRST);
  });

  it("adds keys in order with the labels the person chose", async () => {
    const { call, values } = installKeys();
    await call("add", providerInstanceId, FIRST, "Work");
    await call("add", providerInstanceId, SECOND, "Personal");
    const listed = await call("list", providerInstanceId);
    expect(listed).toEqual([
      expect.objectContaining({ label: "Work" }),
      expect.objectContaining({ label: "Personal" }),
    ]);
    expect(values.get(providerInstanceId)).toContain(SECOND);
  });

  it("keeps a plain key and adds the new one after it", async () => {
    const { call, values } = installKeys(new Map([[providerInstanceId, FIRST]]));
    await call("add", providerInstanceId, SECOND, "Team");
    expect(await call("list", providerInstanceId)).toEqual([
      { id: "default", label: "Default", active: false },
      expect.objectContaining({ label: "Team", active: true }),
    ]);
    expect(values.get(providerInstanceId)).toContain(FIRST);
  });

  it("refuses a duplicate label and changes nothing", async () => {
    const { call, values } = installKeys();
    await call("add", providerInstanceId, FIRST, "Work");
    const before = values.get(providerInstanceId);
    await expect(call("add", providerInstanceId, SECOND, "work")).rejects.toThrow(
      "Two keys for this provider cannot have the same label.",
    );
    expect(values.get(providerInstanceId)).toBe(before);
  });

  it("tells the person why the Linux keyring would not take a key, in words they can act on", async () => {
    const { call, store } = installKeys();
    for (const [cause, words] of [
      ["locked", "Your keyring is locked"],
      ["no-login-collection", "no Login keyring"],
      ["no-service", "No keyring is running"],
      ["no-tool", "secret-tool program"],
      ["denied", "refused Octant access"],
      ["timed-out", "did not answer"],
    ] as const) {
      vi.mocked(store.set).mockRejectedValueOnce(new CredentialStoreFailure("unavailable", cause));
      await expect(call("add", providerInstanceId, FIRST, "Work")).rejects.toThrow(words);
    }
    vi.mocked(store.set).mockRejectedValueOnce(new CredentialStoreFailure("unavailable"));
    await expect(call("add", providerInstanceId, FIRST, "Work")).rejects.toThrow(
      "could not reach a secure credential store",
    );
    vi.mocked(store.set).mockRejectedValueOnce(new CredentialStoreFailure("failed"));
    await expect(call("add", providerInstanceId, FIRST, "Work")).rejects.toThrow(
      "keyring refused to keep the key",
    );
  });

  it("removes the last key by deleting the stored entry", async () => {
    const { call, store } = installKeys();
    await call("add", providerInstanceId, FIRST, "Only");
    const [only] = (await call("list", providerInstanceId)) as Array<{ id: string }>;
    await call("remove", providerInstanceId, only?.id);
    expect(store.delete).toHaveBeenCalledWith(providerInstanceId);
  });

  it("rejects a key id that is not a key id before touching the store", async () => {
    const { call, store } = installKeys(new Map([[providerInstanceId, FIRST]]));
    await expect(call("remove", providerInstanceId, "../../etc")).rejects.toThrow(
      "Octant rejected an invalid API key request.",
    );
    expect(store.set).not.toHaveBeenCalled();
    expect(store.delete).not.toHaveBeenCalled();
  });

  it("refuses to change a key on an instance with nothing stored", async () => {
    const { call } = installKeys();
    await expect(call("rename", providerInstanceId, "default", "Renamed")).rejects.toThrow(
      "That API key is no longer stored.",
    );
  });

  it("makes a chosen key active and reports it as active in the list", async () => {
    const { call, values } = installKeys();
    await call("add", providerInstanceId, FIRST, "Work");
    const second = (await call("add", providerInstanceId, SECOND, "Personal")) as { id: string };
    await call("set-active", providerInstanceId, second.id);
    expect(await call("list", providerInstanceId)).toEqual([
      { id: expect.any(String), label: "Work", active: false },
      { id: second.id, label: "Personal", active: true },
    ]);
    expect(values.get(providerInstanceId)).toContain(FIRST);
  });

  it("moves a key up or down, and rejects a direction it does not know", async () => {
    const { call } = installKeys();
    await call("add", providerInstanceId, FIRST, "Work");
    const second = (await call("add", providerInstanceId, SECOND, "Personal")) as { id: string };
    await call("move", providerInstanceId, second.id, "up");
    expect(
      ((await call("list", providerInstanceId)) as Array<{ label: string }>).map(
        (key) => key.label,
      ),
    ).toEqual(["Personal", "Work"]);
    await expect(call("move", providerInstanceId, second.id, "sideways")).rejects.toThrow(
      "Octant rejected an invalid API key request.",
    );
  });

  it("rejects foreign senders before reading or writing keys", async () => {
    const values = new Map([[providerInstanceId, FIRST]]);
    const store = credentialStore(values);
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    installProviderCredentialIpcHandlers({
      handle: (channel, handler) => void handlers.set(channel, handler),
      resolveOwnedWindow: () => {
        throw new Error("unauthorized");
      },
      store,
    });
    await expect(
      handlers.get("octant:provider-api-key:list")?.({}, providerInstanceId),
    ).rejects.toThrow("Octant rejected an unauthorized credential request.");
    expect(store.has).not.toHaveBeenCalled();
  });
});

function disabledStatus() {
  return {
    enabled: false,
    state: "disabled" as const,
    hostname: null,
    port: null,
    origin: null,
    exposureClass: null,
    certificateFingerprint: null,
    certificateReady: false,
    certificateSource: null,
    tlsPin: null,
  };
}

function readyStatus(overrides: Record<string, unknown> = {}) {
  return {
    enabled: true,
    state: "ready" as const,
    hostname: "192.168.1.20",
    port: 9443,
    origin: "https://192.168.1.20:9443",
    exposureClass: "lan-private" as const,
    certificateFingerprint: "ab".repeat(32),
    certificateReady: true,
    certificateSource: "pasted" as const,
    tlsPin: null,
    ...overrides,
  };
}

describe("hub administration IPC handlers", () => {
  it("refuses a sender that is not a trusted local window and reaches the host for one that is", async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const fetch = vi.fn(async () => Response.json({ publicEntrance: {} }));
    installHubAdministrationIpcHandlers({
      handle: (channel, handler) => {
        handlers.set(channel, handler);
      },
      runtimeFor: (event) => {
        if (event !== "owned") throw new Error("unauthorized");
        return {
          serverUrl: "http://127.0.0.1:4317",
          desktopBridgeSecret: "bridge-secret",
          windowCapability: "A".repeat(43),
          fetch: fetch as unknown as typeof globalThis.fetch,
        };
      },
    });

    const handler = handlers.get("octant:hub-administration:request");
    expect(handler).toBeTypeOf("function");
    await expect(handler?.("foreign", "status")).rejects.toThrow(/unauthorized request/);
    expect(fetch).not.toHaveBeenCalled();
    await expect(handler?.("owned", "status")).resolves.toEqual({
      status: 200,
      body: { publicEntrance: {} },
    });
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe("private listener IPC handlers", () => {
  it("reconciles authoritative native status and rejects unauthorized callers", async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const service = {
      getStatus: vi.fn(() => disabledStatus()),
      syncStatus: vi.fn(async () => disabledStatus()),
      enable: vi.fn(),
      restart: vi.fn(),
      disable: vi.fn(),
    };
    installPrivateListenerIpcHandlers({
      handle: (channel, handler) => {
        handlers.set(channel, handler);
      },
      resolveOwnedWindow: (event) => {
        if (event !== "owned") throw new Error("unauthorized");
      },
      resolveService: () => service,
    });

    const statusHandler = handlers.get("octant:private-listener:status");
    expect(statusHandler).toBeTypeOf("function");
    await expect(statusHandler?.("owned")).resolves.toMatchObject({
      enabled: false,
      state: "disabled",
    });
    expect(service.syncStatus).toHaveBeenCalledOnce();
    await expect(statusHandler?.("foreign")).rejects.toThrow(
      /unauthorized private listener request/,
    );
  });

  it("enable/restart require local confirmation and never return certificate material", async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const service = {
      getStatus: vi.fn(() => disabledStatus()),
      syncStatus: vi.fn(async () => disabledStatus()),
      enable: vi.fn(async () => readyStatus()),
      restart: vi.fn(async () =>
        readyStatus({ hostname: "100.64.1.3", exposureClass: "tailscale" }),
      ),
      disable: vi.fn(async () => disabledStatus()),
    };
    installPrivateListenerIpcHandlers({
      handle: (channel, handler) => {
        handlers.set(channel, handler);
      },
      resolveOwnedWindow: () => undefined,
      resolveService: () => service,
    });

    const request = {
      hostname: "192.168.1.20",
      port: 9443,
      origin: "https://192.168.1.20:9443",
      certificatePem: "-----BEGIN CERTIFICATE-----\nABC\n-----END CERTIFICATE-----",
      privateKeyPem: "-----BEGIN PRIVATE KEY-----\nDEF\n-----END PRIVATE KEY-----",
      localConfirmation: true,
    };
    const enable = handlers.get("octant:private-listener:enable");
    const restart = handlers.get("octant:private-listener:restart");
    const disable = handlers.get("octant:private-listener:disable");

    const status = await enable?.("owned", request);
    expect(status).toMatchObject({
      enabled: true,
      certificateFingerprint: "ab".repeat(32),
      certificateReady: true,
      certificateSource: "pasted" as const,
      tlsPin: null,
    });
    expect(service.enable).toHaveBeenCalledWith(
      expect.objectContaining({ localConfirmation: true }),
    );
    expect(JSON.stringify(status)).not.toContain("PRIVATE KEY");
    expect(JSON.stringify(status)).not.toContain("BEGIN CERTIFICATE");

    await expect(restart?.("owned", request)).resolves.toMatchObject({
      hostname: "100.64.1.3",
      exposureClass: "tailscale",
    });
    expect(service.restart).toHaveBeenCalledOnce();

    await expect(disable?.("owned")).resolves.toMatchObject({ enabled: false, state: "disabled" });
  });
});

describe("local remote device IPC handlers", () => {
  const ticketId = "11111111-1111-4111-8111-111111111111";
  const deviceId = "22222222-2222-4222-8222-222222222222";
  const device = {
    hostId: "33333333-3333-4333-8333-333333333333",
    deviceId,
    deviceKeyFingerprint: "a".repeat(64),
    deviceLabel: "Safari",
    origin: "https://mac.example.test",
    protocolFloor: 1,
    credentialGeneration: 1,
    createdAt: "2026-08-01T10:00:00.000Z",
    expiresAt: "2026-10-30T10:00:00.000Z",
    lastSeenAt: "2026-08-01T10:00:00.000Z",
    state: "active" as const,
  };

  it("authorizes owned windows and dispatches local pairing and inventory controls", async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const handle = vi.fn((channel, handler) => {
      handlers.set(channel, handler);
    });
    const service: RemoteDeviceControlService = {
      mintPairingTicket: vi.fn(async (sourceClass) => ({
        ticketId,
        ticketProof: "p".repeat(43),
        expiresAt: 1_785_000_000_000,
        sourceClass: sourceClass as "lan-private",
      })),
      listPairingRequests: vi.fn(async () => []),
      approvePairingRequest: vi.fn(async () => ({ decision: "approved" as const, device })),
      denyPairingRequest: vi.fn(async () => ({ decision: "denied" as const })),
      getDeviceInventory: vi.fn(async () => [device]),
      renameDevice: vi.fn(async () => device),
      revokeDevice: vi.fn(async () => ({
        commandId: "44444444-4444-4444-8444-444444444444",
        result: "applied" as const,
        occurredAt: "2026-08-01T10:00:00.000Z",
      })),
      revokeAllDevices: vi.fn(async () => ({
        commandId: "55555555-5555-4555-8555-555555555555",
        result: "applied" as const,
        occurredAt: "2026-08-01T10:00:00.000Z",
      })),
      reconcileExpiredDevices: vi.fn(async () => ({
        commandId: "66666666-6666-4666-8666-666666666666",
        result: "applied" as const,
        occurredAt: "2026-08-01T10:00:00.000Z",
      })),
      setDeviceAccessLevel: vi.fn(async () => undefined),
      readRemoteAccessPaused: vi.fn(async () => false),
      setRemoteAccessPaused: vi.fn(async (paused) => paused === true),
      undoAccessChangeNotice: vi.fn(async () => undefined),
    };
    installRemoteDeviceIpcHandlers({
      handle,
      resolveOwnedWindow: (event) => {
        if (event !== "owned") throw new Error("foreign");
      },
      service,
    });

    await expect(
      handlers.get("octant:remote-device:pairing-ticket")?.("owned", "lan-private"),
    ).resolves.toMatchObject({ ticketId, sourceClass: "lan-private" });
    await expect(handlers.get("octant:remote-device:pairing-requests")?.("owned")).resolves.toEqual(
      [],
    );
    await expect(
      handlers.get("octant:remote-device:pairing-approve")?.("owned", ticketId),
    ).resolves.toMatchObject({ decision: "approved", device: { deviceId } });
    await expect(
      handlers.get("octant:remote-device:pairing-deny")?.("owned", ticketId, "user-denied"),
    ).resolves.toEqual({ decision: "denied" });
    await expect(handlers.get("octant:remote-device:inventory")?.("owned")).resolves.toEqual([
      device,
    ]);
    await expect(
      handlers.get("octant:remote-device:rename")?.("owned", deviceId, "Living Room"),
    ).resolves.toEqual(device);
    await expect(
      handlers.get("octant:remote-device:revoke")?.("owned", deviceId),
    ).resolves.toMatchObject({ result: "applied" });
    await expect(handlers.get("octant:remote-device:revoke-all")?.("owned")).resolves.toMatchObject(
      { result: "applied" },
    );
    await expect(
      handlers.get("octant:remote-device:reconcile-expired")?.("owned"),
    ).resolves.toMatchObject({ result: "applied" });

    await expect(handlers.get("octant:remote-device:inventory")?.("foreign")).rejects.toThrow(
      /unauthorized local device request/,
    );
    expect(JSON.stringify([...handlers.keys()])).not.toMatch(/secret|private/i);
  });

  it("keeps unavailable failures typed and does not leak runtime diagnostics", async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    installRemoteDeviceIpcHandlers({
      handle: (channel, handler) => handlers.set(channel, handler),
      resolveOwnedWindow: () => undefined,
      service: {
        listPairingRequests: vi.fn(async () => {
          throw new Error("raw sqlite private diagnostic");
        }),
      } as unknown as RemoteDeviceControlService,
    });

    const failure = await Promise.resolve(
      handlers.get("octant:remote-device:pairing-requests")?.("owned"),
    ).catch((error: unknown) => error);
    expect(String(failure)).toContain("local device controls");
    expect(String(failure)).not.toMatch(/sqlite|private diagnostic/i);
  });
});

describe("local host identity IPC handlers", () => {
  it("keeps recovery and rotation behind owned-window authorization", async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const service = {
      probeRecoveryState: vi.fn(async () => ({
        status: "ready" as const,
        reason: null,
        remoteIdentityUsable: true as const,
        localDesktopUsable: true as const,
        fingerprint: "a".repeat(64),
      })),
      rotateIdentityKey: vi.fn(async () => ({ fingerprint: "b".repeat(64) })),
      ensureIdentityKey: vi.fn(async () => ({ fingerprint: "b".repeat(64) })),
      sign: vi.fn(async () => ({ fingerprint: "a".repeat(64), signature: "sig" })),
    };
    installHostIdentityIpcHandlers({
      handle: (channel, handler) => handlers.set(channel, handler),
      resolveOwnedWindow: (event) => {
        if (event !== "owned") throw new Error("foreign");
      },
      service,
    });
    await expect(
      handlers.get("octant:remote-host-identity:status")?.("owned"),
    ).resolves.toMatchObject({
      status: "ready",
      fingerprint: "a".repeat(64),
    });
    await expect(handlers.get("octant:remote-host-identity:rotate")?.("owned")).resolves.toEqual({
      status: "rotated",
      fingerprint: "b".repeat(64),
    });
    await expect(
      handlers.get("octant:remote-host-identity:recover")?.("owned"),
    ).resolves.toMatchObject({
      status: "ready",
    });
    await expect(handlers.get("octant:remote-host-identity:status")?.("foreign")).rejects.toThrow(
      /unauthorized host-identity request/,
    );
    expect(service.ensureIdentityKey).toHaveBeenCalledOnce();
  });
});

describe("native menu authority", () => {
  it("refuses untrusted and embedded windows before presenting any native menu", () => {
    let invoke: (event: unknown, value: unknown) => unknown = () => undefined;
    const popup = vi.fn(() => ({ kind: "dismissed" }));
    const owner = { id: "workspace" };
    installNativeMenuIpcHandlers({
      handle: (_channel, handler) => {
        invoke = handler;
      },
      resolveOwnedTopLevelWindow: (event) => {
        if (event !== "trusted-main-frame") throw new Error("Untrusted window");
        return owner;
      },
      popup,
    });
    expect(() => invoke("external-origin", {})).toThrow("Untrusted window");
    expect(() => invoke("embedded-frame", {})).toThrow("Untrusted window");
    expect(popup).not.toHaveBeenCalled();
    expect(invoke("trusted-main-frame", { items: [] })).toEqual({ kind: "dismissed" });
    expect(popup).toHaveBeenCalledWith(owner, { items: [] });
  });
});

describe("start-up after a self-update", () => {
  // The entry decides at evaluation whether it waits, so each case evaluates
  // the whole desktop module graph again. That took 1.2 s on an idle machine
  // and 4.6 s with the processors oversubscribed, and a hosted macOS runner
  // that reported 258 s of import time ran a test past its 5 s limit while
  // still importing. Start in a separately timed `beforeEach` so Vitest
  // clears mock history before launch and the test sees every lock request.
  async function startWith(replacedProcessId: string | undefined) {
    vi.resetModules();
    const { app } = await import("electron");
    vi.mocked(app.requestSingleInstanceLock).mockClear();
    if (replacedProcessId === undefined) delete process.env.OCTANT_REPLACED_PROCESS_ID;
    else process.env.OCTANT_REPLACED_PROCESS_ID = replacedProcessId;
    await import("./main");
    return app;
  }
  let app: Awaited<ReturnType<typeof startWith>>;

  describe("on an ordinary launch", () => {
    beforeEach(async () => {
      app = await startWith(undefined);
    }, 60_000);

    it("asks for the single-instance lock at once on an ordinary launch", () => {
      expect(app.requestSingleInstanceLock).toHaveBeenCalledTimes(1);
    });
  });

  describe("on a launch that replaces a running instance", () => {
    let replacedIsRunning: boolean;
    let kill: { mockRestore(): void };
    beforeEach(async () => {
      replacedIsRunning = true;
      vi.useFakeTimers();
      kill = vi.spyOn(process, "kill").mockImplementation(((pid: number) => {
        if (pid === 424242 && !replacedIsRunning) {
          throw Object.assign(new Error("no such process"), { code: "ESRCH" });
        }
        return true;
      }) as typeof process.kill);
      app = await startWith("424242");
    }, 60_000);
    afterEach(() => {
      kill.mockRestore();
      vi.useRealTimers();
    });

    it("asks for the lock only after the instance it replaces has exited, and passes nothing on", async () => {
      await vi.advanceTimersByTimeAsync(5_000);

      expect(app.requestSingleInstanceLock).not.toHaveBeenCalled();
      expect(process.env.OCTANT_REPLACED_PROCESS_ID).toBeUndefined();

      replacedIsRunning = false;
      await vi.advanceTimersByTimeAsync(200);

      expect(app.requestSingleInstanceLock).toHaveBeenCalledTimes(1);
    });
  });
});

describe("replacing a Nightly frontend without closing its logical Project window", () => {
  it("keeps only the replacement registered when an old window closes late", async () => {
    const windows = createDesktopWindowContextRegistry<{
      id: number;
      isDestroyed: () => boolean;
    }>();
    const old = { id: 1, isDestroyed: () => false };
    const next = { id: 2, isDestroyed: () => false };
    const sibling = { id: 3, isDestroyed: () => false };
    const lifecycle = createProjectWindowAuthorityLifecycle();
    const revokeOld = vi.fn(async () => {});
    const revokeNew = vi.fn(async () => {});
    const session = await lifecycle.open({
      register: async () => ({ capability: "old", revoke: revokeOld }),
      construct: () => old,
      prepare: () => windows.register(old, { windowId: "same", capability: "old" }),
      load: async () => {},
    });
    windows.register(sibling, { windowId: "sibling", capability: "other" });
    await lifecycle.replaceRenderer(async () => ({ capability: "new", revoke: revokeNew }));
    windows.remove(old);
    windows.register(next, { windowId: "same", capability: "new" });
    windows.remove(old);
    expect(windows.replaceCapability(old, "late")).toBeUndefined();
    expect(() => windows.resolve(old)).toThrow();
    expect(windows.resolve(next).capability).toBe("new");
    expect(windows.resolve(sibling).capability).toBe("other");
    expect(revokeOld).not.toHaveBeenCalled();
    expect(revokeNew).not.toHaveBeenCalled();
    await session.close();
    expect(revokeNew).toHaveBeenCalledOnce();
  });

  it("reconciles a lost rotation before a logical close lets the next registration through", async () => {
    const order: string[] = [];
    const lifecycle = createProjectWindowAuthorityLifecycle();
    const options = {
      register: async () => {
        order.push("register");
        return { capability: "one", revoke: async () => void order.push("revoke") };
      },
      construct: () => ({}),
      prepare: vi.fn(),
      load: async () => {},
    };
    const first = await lifecycle.open(options);
    const started = deferred(),
      lost = deferred(),
      answer = deferred();
    const turn = lifecycle.replaceRenderer(
      async () => {
        started.resolve();
        await lost.promise;
        throw new Error("lost");
      },
      async () => {
        order.push("check");
        await answer.promise;
        order.push("reconciled");
      },
    );
    await started.promise;
    const closing = first.close();
    const opening = lifecycle.open(options);
    lost.resolve();
    await expect(turn).rejects.toThrow();
    await Promise.resolve();
    expect(order).toEqual(["register", "check"]);
    answer.resolve();
    await closing;
    await opening;
    expect(order).toEqual(["register", "check", "reconciled", "revoke", "register"]);
  });

  it("refuses admin IPC, subframes, retired senders and another window's preview", async () => {
    const { authorizeWorktreeIpc } = await import("./worktreeFrontendPolicy");
    const { DESKTOP_IPC_CHANNELS: channels } = await import("./ipcChannels");
    const origin = "octant-worktree://" + "b".repeat(48);
    const page = { url: origin + "/" };
    const sender = { mainFrame: page };
    const send = (channel: string, frame = page, retired = false) =>
      authorizeWorktreeIpc({
        channel,
        origin,
        retired,
        senderFrame: frame,
        mainFrame: sender.mainFrame,
      });
    expect(() => send(channels.windowStartup)).not.toThrow();
    expect(() => send(channels.worktreeFrontendReady)).not.toThrow();
    expect(() => send(channels.worktreeFrontendReady, { ...page })).toThrow();
    expect(() => send(channels.windowStartup, page, true)).toThrow();
    expect(() => send(channels.nightlyDataImport)).toThrow();
    page.url = "octant-worktree://" + "a".repeat(48) + "/";
    expect(() => send(channels.selectProjectRoot)).toThrow();
    expect(() =>
      authorizeWorktreeIpc({
        channel: channels.worktreeFrontendReady,
        origin: undefined,
        retired: false,
        senderFrame: page,
        mainFrame: page,
      }),
    ).toThrow();
  });
});
