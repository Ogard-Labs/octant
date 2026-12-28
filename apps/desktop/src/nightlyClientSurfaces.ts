import { homedir, release as systemRelease } from "node:os";
import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  powerMonitor,
  screen,
  shell,
  systemPreferences,
  type IpcMainInvokeEvent,
} from "electron";
import type { DesktopIdentity } from "@octant/host-runtime";
import {
  buildApplicationMenuTemplate,
  DEFAULT_VIEW_MENU_SHORTCUTS,
  type ViewMenuShortcuts,
} from "./applicationMenu";
import {
  attentionBadgeLabel,
  attentionNotificationPresentation,
  decodeAttentionBadgeCount,
  decodeAttentionNotificationRequest,
} from "./attentionNotifications";
import { createBrowserProofSaver } from "./browserProofSaver";
import { parseDesktopDeepLink, type DesktopDeepLink } from "./desktopDeepLinks";
import { validateExternalBrowserUrl } from "./externalBrowserUrl";
import { writeDiagnostic } from "./diagnosticLog";
import { DESKTOP_IPC_CHANNELS } from "./ipcChannels";
import { centeredNativeWindowState } from "./nativeWindowState";
import {
  applicationExists,
  applicationIconReader,
  listOpenInApplications,
} from "./openInApplications";
import { createQuitShortcutGuard } from "./quitShortcutGuard";
import { createWindowCapture } from "./windowCapture";
import { MACOS_FULL_DISK_ACCESS_SETTINGS_URL, macAppBundlePath } from "./safariCookieImport";
import { grabWindowFrame } from "./windowFrameGrab";
import { applyWindowMaterial, windowGlass } from "./windowGlass";
import {
  createWindowPresentationController,
  glassSafeAtStart,
  INITIAL_SIDEBAR_MATERIAL_PREFERENCE,
  nativeMaterialSupported,
  observeThermalPerformance,
  resolveWindowPresentation,
  type GlassRefusal,
  type ResolvedSidebarMaterial,
  type WindowMaterial,
  type WindowPresentation,
  type WindowPresentationController,
} from "./windowPresentation";

type Handler = (event: IpcMainInvokeEvent, ...values: unknown[]) => unknown;

/**
 * Holds `octant-nightly://` links until a Nightly window has loaded a
 * renderer that can open them. A link that does not parse, or that names
 * anything beyond a checkout Project, file, diff or test, a Code, Work or Chat
 * thread or new thread, or a Code pull request, is dropped without changing
 * any state, as it is in Octant.
 */
export function createDesktopDeepLinkInbox(options: {
  readonly scheme: string;
  /** Hands the link to a loaded window; false when none can take it yet. */
  readonly deliver: (link: DesktopDeepLink) => boolean;
}): {
  readonly accept: (url: string) => void;
  readonly flush: (send: (link: DesktopDeepLink) => void) => void;
} {
  const pending: DesktopDeepLink[] = [];
  return {
    accept: (url) => {
      let link: DesktopDeepLink;
      try {
        link = parseDesktopDeepLink(url, options.scheme);
      } catch {
        return;
      }
      if (!options.deliver(link)) pending.push(link);
    },
    flush: (send) => {
      for (const link of pending.splice(0)) send(link);
    },
  };
}

interface ClientWindow {
  readonly window: BrowserWindow;
  readonly windowId: string;
  readonly presentation: WindowPresentationController;
  /** What the renderer was last told, repeated when it loads again. */
  readonly shown: {
    material: ResolvedSidebarMaterial;
    windowMaterial: WindowMaterial | null;
    glassRefusal: GlassRefusal | null;
  };
  loaded: boolean;
}

/**
 * The native surfaces an Octant Nightly client window gets from Nightly's own
 * main process, none of which needs Octant's host: the application menu,
 * external links, notifications and the Dock badge, Code links, window
 * placement and sidebar material, window capture under Nightly's own Screen
 * Recording grant, the Open in list and saving Browser proof pictures.
 *
 * It never imports the host-owning main; each handler is registered through
 * the caller's ownership check, so only a current Nightly window reaches it.
 */
export function installNightlyClientSurfaces(options: {
  readonly identity: DesktopIdentity;
  readonly platform: NodeJS.Platform;
  readonly register: (channel: string, handler: Handler) => void;
  readonly owns: (event: IpcMainInvokeEvent) => BrowserWindow;
  readonly quit: () => void;
}): {
  /** Window options a new client window is built with, matching Octant's. */
  readonly presentation: () => WindowPresentation;
  readonly attach: (window: BrowserWindow, windowId: string) => void;
  /** Accepts a launch argument or `open-url` value; anything else is ignored. */
  readonly acceptCodeLink: (url: string) => void;
} {
  const { identity, platform, register, owns } = options;
  const clients = new Map<number, ClientWindow>();
  const live = () => [...clients.values()].filter((client) => !client.window.isDestroyed());
  const frontWindow = (): BrowserWindow | undefined => {
    const focused = BrowserWindow.getFocusedWindow();
    const candidates = live();
    return candidates.find((client) => client.window === focused)?.window ?? candidates[0]?.window;
  };
  const clientFor = (event: IpcMainInvokeEvent): ClientWindow => {
    const window = owns(event);
    const client = clients.get(event.sender.id);
    if (client === undefined || client.window !== window)
      throw new Error("Octant rejected an unauthorized Nightly window request.");
    return client;
  };

  // The renderer reports the person's setting once settings load; until
  // then, and for anything but an explicit false, the guard stays on.
  let quitNeedsSecondPress = true;
  register(DESKTOP_IPC_CHANNELS.quitShortcutSecondPress, (_event, value) => {
    quitNeedsSecondPress = value !== false;
  });
  const quitShortcut = createQuitShortcutGuard({
    now: () => performance.now(),
    needsSecondPress: () => quitNeedsSecondPress,
    showNotice: () => {
      const window = frontWindow();
      if (window === undefined) return false;
      window.webContents.send(DESKTOP_IPC_CHANNELS.quitShortcutHint);
      return true;
    },
    quit: options.quit,
  });
  let viewShortcuts: ViewMenuShortcuts | undefined;
  const installMenu = () =>
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        buildApplicationMenuTemplate({
          appName: identity.productName,
          developerTools: !app.isPackaged,
          onOpenSettings: () => frontWindow()?.webContents.send(DESKTOP_IPC_CHANNELS.openSettings),
          onViewCommand: (command) =>
            frontWindow()?.webContents.send(DESKTOP_IPC_CHANNELS.viewMenuCommand, command),
          ...(viewShortcuts === undefined ? {} : { viewShortcuts }),
          onQuit: (request) => quitShortcut.request(request),
        }),
      ),
    );
  register(DESKTOP_IPC_CHANNELS.viewMenuShortcuts, (_event, value) => {
    const chord = (command: "toggle-sidebar" | "toggle-terminal") => {
      const reported =
        typeof value === "object" && value !== null ? Reflect.get(value, command) : undefined;
      return typeof reported === "string" && reported.length <= 64 ? reported : undefined;
    };
    const next: ViewMenuShortcuts = {
      "toggle-sidebar": chord("toggle-sidebar") ?? DEFAULT_VIEW_MENU_SHORTCUTS["toggle-sidebar"],
      "toggle-terminal": chord("toggle-terminal") ?? DEFAULT_VIEW_MENU_SHORTCUTS["toggle-terminal"],
    };
    if (
      next["toggle-sidebar"] === viewShortcuts?.["toggle-sidebar"] &&
      next["toggle-terminal"] === viewShortcuts?.["toggle-terminal"]
    )
      return;
    viewShortcuts = next;
    if (platform === "darwin") installMenu();
  });
  if (platform === "darwin") installMenu();
  // Elsewhere a packaged client shows no menu bar at all rather than
  // Electron's default one, which carries Reload and developer tools.
  else if (app.isPackaged) Menu.setApplicationMenu(null);

  const desktopLinks = createDesktopDeepLinkInbox({
    scheme: identity.scheme,
    deliver: (link) => {
      const client = live().find((candidate) => candidate.loaded);
      if (client === undefined) return false;
      client.window.webContents.send(DESKTOP_IPC_CHANNELS.desktopDeepLink, link);
      return true;
    },
  });

  register(DESKTOP_IPC_CHANNELS.browserSurfaceOpenExternal, async (_event, value) => {
    await shell.openExternal(validateExternalBrowserUrl(value));
  });

  const activeNotifications = new Set<Notification>();
  register(DESKTOP_IPC_CHANNELS.attentionNotify, (event, request) => {
    const window = owns(event);
    // A focused window already shows the thread; a banner would repeat it.
    if (window.isFocused() || !Notification.isSupported()) return;
    const presentation = attentionNotificationPresentation(
      decodeAttentionNotificationRequest(request),
    );
    const notification = new Notification({
      title: presentation.title,
      body: presentation.body,
      silent: presentation.silent,
    });
    activeNotifications.add(notification);
    const release = () => activeNotifications.delete(notification);
    notification.once("close", release);
    notification.on("click", () => {
      release();
      if (window.isDestroyed()) return;
      if (platform === "darwin") app.focus({ steal: true });
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    });
    notification.show();
  });
  // Multiple Nightly windows share the same host state, so take the maximum
  // reported count rather than double-counting across windows.
  const badgeCounts = new Map<number, number>();
  const applyBadge = () => {
    let maxCount = 0;
    for (const count of badgeCounts.values()) {
      if (count > maxCount) maxCount = count;
    }
    app.dock?.setBadge(attentionBadgeLabel(maxCount));
  };
  register(DESKTOP_IPC_CHANNELS.attentionBadge, (event, value) => {
    owns(event);
    const count = decodeAttentionBadgeCount(value);
    if (count === 0) badgeCounts.delete(event.sender.id);
    else badgeCounts.set(event.sender.id, count);
    applyBadge();
  });
  // Octant's menu bar lists the host's threads; Nightly has no menu-bar item
  // of its own, so the open-thread report has nowhere to go.
  register(DESKTOP_IPC_CHANNELS.menuBarOpenThread, () => undefined);
  register(DESKTOP_IPC_CHANNELS.showMenuBarWindow, () => undefined);

  const readApplicationIcon = applicationIconReader(
    {
      getFileIcon: (path) => app.getFileIcon(path),
      createThumbnailFromPath: (path, size) => nativeImage.createThumbnailFromPath(path, size),
    },
    platform,
  );
  register(DESKTOP_IPC_CHANNELS.listOpenInApplications, () =>
    listOpenInApplications({
      exists: applicationExists,
      homeDirectory: homedir(),
      platform,
      readIcon: readApplicationIcon,
      ...(process.env.PATH === undefined ? {} : { pathEnv: process.env.PATH }),
    }),
  );

  register(DESKTOP_IPC_CHANNELS.resetBounds, (event) => {
    const client = clientFor(event);
    const state = centeredNativeWindowState(
      screen.getAllDisplays().map(({ workArea }) => workArea),
      client.windowId,
    );
    if (client.window.isMaximized()) client.window.unmaximize();
    client.window.setBounds(state.bounds);
  });
  register(DESKTOP_IPC_CHANNELS.sidebarMaterialPreference, (event, preference) => {
    const client = clientFor(event);
    if (preference !== "opaque" && preference !== "system")
      throw new Error("Octant rejected an invalid sidebar material preference.");
    client.presentation.update({ sidebarMaterial: preference });
  });
  register(DESKTOP_IPC_CHANNELS.sidebarVibrancyMode, (event, mode) => {
    const client = clientFor(event);
    if (mode !== "off" && mode !== "subtle" && mode !== "strong")
      throw new Error("Octant rejected an invalid sidebar vibrancy mode.");
    client.presentation.update({ sidebarVibrancyMode: mode });
  });

  // Window capture runs under Nightly's own Screen Recording grant. Listing
  // reads only titles; a capture reads only the one window the person picked.
  const windowCapture = createWindowCapture({
    platform,
    screenAccess: () => systemPreferences.getMediaAccessStatus("screen"),
    // Zero-size thumbnails: a non-zero size would read every window's pixels.
    windowSources: async () =>
      await desktopCapturer.getSources({
        types: ["window"],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false,
      }),
    grabFrame: grabWindowFrame,
    openScreenRecordingSettings: () =>
      shell.openExternal(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
      ),
  });
  register(DESKTOP_IPC_CHANNELS.windowCaptureList, async () => await windowCapture.list());
  register(
    DESKTOP_IPC_CHANNELS.windowCapturePermission,
    async () => await windowCapture.requestPermission(),
  );
  register(DESKTOP_IPC_CHANNELS.windowCaptureTake, async (_event, windowId) => {
    if (typeof windowId !== "string" || windowId.length === 0 || windowId.length > 256)
      throw new Error("Octant rejected an invalid window to capture.");
    return await windowCapture.capture(windowId);
  });
  register(DESKTOP_IPC_CHANNELS.openFullDiskAccessSettings, async () => {
    if (platform !== "darwin") return;
    await shell.openExternal(MACOS_FULL_DISK_ACCESS_SETTINGS_URL);
  });
  register(DESKTOP_IPC_CHANNELS.revealAppInFinder, async () => {
    if (platform !== "darwin") return;
    shell.showItemInFolder(macAppBundlePath(process.execPath));
  });

  const saveProof = createBrowserProofSaver<BrowserWindow>({
    dialog: {
      showOpenDialog: async (owner, request) => {
        const chosen = await dialog.showOpenDialog(owner, {
          title: request.title,
          buttonLabel: request.buttonLabel,
          defaultPath: request.defaultPath,
          properties: [...request.properties],
        });
        return { canceled: chosen.canceled, filePaths: chosen.filePaths };
      },
    },
    defaultDirectory: app.getPath("downloads"),
    resolveOwnedWindow: (sender) =>
      live().find((client) => client.window.webContents === sender)?.window,
  });
  register(
    DESKTOP_IPC_CHANNELS.saveBrowserProofScreenshots,
    async (event, files) => await saveProof.choose(event, files),
  );
  register(
    DESKTOP_IPC_CHANNELS.writeBrowserProofScreenshot,
    async (event, picture) => await saveProof.write(event, picture),
  );

  const presentationInput = () => ({
    platform,
    sidebarMaterial: INITIAL_SIDEBAR_MATERIAL_PREFERENCE,
    sidebarVibrancyMode: "off" as const,
    compositionSupported: nativeMaterialSupported(platform, systemRelease()),
    nativeGlassAvailable: windowGlass(writeDiagnostic).available,
    performanceSafe: glassSafeAtStart(platform, powerMonitor),
  });

  return {
    presentation: () =>
      resolveWindowPresentation({
        ...presentationInput(),
        prefersReducedTransparency: nativeTheme.prefersReducedTransparency,
        highContrast: nativeTheme.shouldUseHighContrastColors,
      }),
    attach: (window, windowId) => {
      const id = window.webContents.id;
      const shown: ClientWindow["shown"] = {
        material: "opaque",
        windowMaterial: null,
        glassRefusal: null,
      };
      const publish = (channel: string, value: unknown) => {
        if (!window.webContents.isDestroyed()) window.webContents.send(channel, value);
      };
      const presentation = createWindowPresentationController({
        ...presentationInput(),
        nativeTheme,
        window: {
          applyWindowMaterial: (material) =>
            applyWindowMaterial(window, material, platform, windowGlass(writeDiagnostic)),
          publishResolvedMaterial: (value) => {
            shown.material = value;
            publish(DESKTOP_IPC_CHANNELS.resolvedMaterial, value);
          },
          publishWindowMaterial: (value) => {
            shown.windowMaterial = value;
            publish(DESKTOP_IPC_CHANNELS.resolvedSidebarVibrancy, value);
          },
          publishGlassRefusal: (value) => {
            shown.glassRefusal = value;
            publish(DESKTOP_IPC_CHANNELS.resolvedGlassRefusal, value);
          },
        },
        report: writeDiagnostic,
      });
      const client: ClientWindow = { window, windowId, presentation, shown, loaded: false };
      clients.set(id, client);
      const stopThermal = observeThermalPerformance({
        platform,
        powerMonitor,
        report: writeDiagnostic,
        updatePerformanceSafe: (performanceSafe) => presentation.update({ performanceSafe }),
      });
      window.webContents.on("did-start-navigation", (_event, _url, isInPlace, isMainFrame) => {
        if (isMainFrame && !isInPlace) client.loaded = false;
      });
      window.webContents.on("did-finish-load", () => {
        publish(DESKTOP_IPC_CHANNELS.resolvedMaterial, shown.material);
        publish(DESKTOP_IPC_CHANNELS.resolvedSidebarVibrancy, shown.windowMaterial);
        publish(DESKTOP_IPC_CHANNELS.resolvedGlassRefusal, shown.glassRefusal);
        publish(DESKTOP_IPC_CHANNELS.windowFullScreen, window.isFullScreen());
        publish(DESKTOP_IPC_CHANNELS.windowActive, window.isFocused());
        client.loaded = true;
        desktopLinks.flush((link) => publish(DESKTOP_IPC_CHANNELS.desktopDeepLink, link));
      });
      window.on("enter-full-screen", () => {
        if (!window.isDestroyed()) publish(DESKTOP_IPC_CHANNELS.windowFullScreen, true);
      });
      window.on("leave-full-screen", () => {
        if (!window.isDestroyed()) publish(DESKTOP_IPC_CHANNELS.windowFullScreen, false);
      });
      const publishWindowActive = () => {
        if (!window.isDestroyed()) publish(DESKTOP_IPC_CHANNELS.windowActive, window.isFocused());
      };
      window.on("focus", publishWindowActive);
      window.on("blur", publishWindowActive);
      window.once("closed", () => {
        presentation.dispose();
        stopThermal();
        clients.delete(id);
        if (badgeCounts.delete(id)) applyBadge();
      });
    },
    acceptCodeLink: (url) => {
      desktopLinks.accept(url);
      const window = frontWindow();
      if (window === undefined) return;
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    },
  };
}
