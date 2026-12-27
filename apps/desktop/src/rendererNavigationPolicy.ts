import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

export interface RendererNavigationPolicyOptions {
  readonly developmentUrl?: string | undefined;
  readonly packagedRendererPath: string;
}

export interface RendererNavigationPolicy {
  readonly allows: (url: string) => boolean;
}

export interface RendererNavigationWebContentsPort {
  readonly on: (
    event: "will-navigate" | "will-redirect",
    listener: (
      event: { readonly preventDefault: () => void },
      details: { readonly url: string },
    ) => void,
  ) => void;
  readonly setWindowOpenHandler: (
    handler: (details: { readonly url: string; readonly frameName?: string }) => WindowOpenDecision,
  ) => void;
  /** Only a window that can place and guard its children may open one. */
  readonly blankChildren?: {
    /** The audience window's frame: the display the app is not on, filled. */
    readonly audienceWindowOptions: () => PresentAudienceWindowOptions;
    /** Consumes the host's pending tray click for this window, if any. */
    readonly takeNavigatorPanel?: () => NavigatorPanelWindowOptions | undefined;
    /** Calls back with each window this page opened, to guard it. */
    readonly onChildWindow: (listener: (child: RendererNavigationWebContentsPort) => void) => void;
  };
}

export const PRESENT_AUDIENCE_WINDOW_NAME = "octant-present-audience";
export const NAVIGATOR_PANEL_WINDOW_NAME = "octant-navigator-quick-chat";

interface WindowBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const blankWindowPreferences = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
} as const;

export interface PresentAudienceWindowOptions extends WindowBounds {
  readonly fullscreen: boolean;
  readonly title: string;
  readonly backgroundColor: string;
  readonly autoHideMenuBar: true;
  readonly webPreferences: typeof blankWindowPreferences;
}

export interface NavigatorPanelWindowOptions extends WindowBounds {
  readonly type: "panel";
  readonly title: string;
  readonly show: false;
  readonly frame: false;
  readonly skipTaskbar: true;
  readonly resizable: false;
  readonly minimizable: false;
  readonly maximizable: false;
  readonly fullscreenable: false;
  readonly webPreferences: typeof blankWindowPreferences;
}

export type WindowOpenDecision =
  | Readonly<{ action: "deny" }>
  | Readonly<{
      action: "allow";
      overrideBrowserWindowOptions: PresentAudienceWindowOptions | NavigatorPanelWindowOptions;
    }>;

/**
 * Whether a page asks for Present's audience window: a blank page under the
 * audience's own name, and nothing else.
 */
export function isPresentAudienceRequest(details: {
  readonly url: string;
  readonly frameName?: string;
}): boolean {
  return (
    (details.url === "about:blank" || details.url === "") &&
    details.frameName === PRESENT_AUDIENCE_WINDOW_NAME
  );
}

export function createRendererNavigationPolicy(
  options: RendererNavigationPolicyOptions,
): RendererNavigationPolicy {
  const packagedRendererPath = resolve(options.packagedRendererPath);
  const configuredDevelopmentOrigin =
    options.developmentUrl === undefined ? undefined : parseOrigin(options.developmentUrl);

  return Object.freeze({
    allows: (value: string): boolean => {
      const url = parseUrl(value);
      if (url === undefined) return false;
      if (options.developmentUrl !== undefined) {
        return (
          configuredDevelopmentOrigin !== undefined && url.origin === configuredDevelopmentOrigin
        );
      }
      if (
        url.protocol !== "file:" ||
        url.hostname !== "" ||
        url.username !== "" ||
        url.password !== ""
      ) {
        return false;
      }
      try {
        return fileURLToPath(url) === packagedRendererPath;
      } catch {
        return false;
      }
    },
  });
}

export function installRendererNavigationGuards(
  webContents: RendererNavigationWebContentsPort,
  options: RendererNavigationPolicyOptions,
): void {
  const policy = createRendererNavigationPolicy(options);
  const guard = (
    event: { readonly preventDefault: () => void },
    details: { readonly url: string },
  ): void => {
    if (!policy.allows(details.url)) event.preventDefault();
  };
  webContents.on("will-navigate", guard);
  webContents.on("will-redirect", guard);
  // Allowing a popup hands Electron a child window that carries none of the
  // guards above unless they are installed on it. The app's `target="_blank"`
  // links are external and travel through the host's own validated
  // open-external path, and secondary windows are created by the host with
  // these guards installed. Only the two named blank pages the app draws
  // into may open. A malformed request never spends a pending tray click.
  const children = webContents.blankChildren;
  webContents.setWindowOpenHandler((details) => {
    if (children === undefined) return { action: "deny" };
    if (isPresentAudienceRequest(details)) {
      return { action: "allow", overrideBrowserWindowOptions: children.audienceWindowOptions() };
    }
    if (
      (details.url === "about:blank" || details.url === "") &&
      details.frameName === NAVIGATOR_PANEL_WINDOW_NAME
    ) {
      const panel = children.takeNavigatorPanel?.();
      if (panel !== undefined) return { action: "allow", overrideBrowserWindowOptions: panel };
    }
    return { action: "deny" };
  });
  children?.onChildWindow((child) => {
    const refuse = (event: { readonly preventDefault: () => void }): void => {
      event.preventDefault();
    };
    child.on("will-navigate", refuse);
    child.on("will-redirect", refuse);
    child.setWindowOpenHandler(() => ({ action: "deny" }));
  });
}

/** Center under the tray icon, staying on its display even at a screen edge. */
export function navigatorPanelWindowOptions(
  trayBounds: WindowBounds,
  workArea: WindowBounds,
): NavigatorPanelWindowOptions {
  const width = Math.min(396, workArea.width);
  const height = Math.min(212, workArea.height);
  const left = trayBounds.x + Math.round((trayBounds.width - width) / 2);
  const top = trayBounds.y + trayBounds.height + 4;
  return {
    x: Math.min(Math.max(left, workArea.x), workArea.x + workArea.width - width),
    y: Math.min(Math.max(top, workArea.y), workArea.y + workArea.height - height),
    width,
    height,
    type: "panel",
    title: "Navigator",
    show: false,
    frame: false,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    webPreferences: blankWindowPreferences,
  };
}

/**
 * The audience window's frame: the first display the app's window is not on,
 * filled, or a window beside the app's on the one display there is.
 */
export function presentAudienceWindowOptions(
  displays: ReadonlyArray<{
    readonly id: number;
    readonly bounds: WindowBounds;
  }>,
  appDisplayId: number | undefined,
): PresentAudienceWindowOptions {
  const other = displays.find((display) => display.id !== appDisplayId);
  const own = displays.find((display) => display.id === appDisplayId) ?? displays[0];
  const shared = {
    title: "Present",
    backgroundColor: "#000000",
    autoHideMenuBar: true as const,
    webPreferences: blankWindowPreferences,
  };
  if (other !== undefined) return { ...other.bounds, fullscreen: true, ...shared };
  const bounds = own?.bounds ?? { x: 0, y: 0, width: 1280, height: 720 };
  const width = Math.min(1280, bounds.width);
  const height = Math.min(720, bounds.height);
  return {
    x: bounds.x + Math.round((bounds.width - width) / 2),
    y: bounds.y + Math.round((bounds.height - height) / 2),
    width,
    height,
    fullscreen: false,
    ...shared,
  };
}

function parseUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

function parseOrigin(value: string): string | undefined {
  const url = parseUrl(value);
  if (url === undefined || (url.protocol !== "http:" && url.protocol !== "https:"))
    return undefined;
  if (url.username !== "" || url.password !== "") return undefined;
  return url.origin;
}
