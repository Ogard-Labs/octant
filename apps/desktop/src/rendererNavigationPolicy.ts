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
  /**
   * Where Present's audience window goes and how its window is guarded. A
   * window without it, such as the audience window itself, opens none.
   */
  readonly presentAudience?: {
    /** The audience window's frame: the display the app is not on, filled. */
    readonly windowOptions: () => PresentAudienceWindowOptions;
    /** Calls back with each window this page opened, to guard it. */
    readonly onChildWindow: (listener: (child: RendererNavigationWebContentsPort) => void) => void;
  };
}

/** The one window a page may open: Present's audience, a blank page the app draws into. */
export const PRESENT_AUDIENCE_WINDOW_NAME = "octant-present-audience";

export interface PresentAudienceWindowOptions {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fullscreen: boolean;
  readonly title: string;
  readonly backgroundColor: string;
  readonly autoHideMenuBar: true;
  readonly webPreferences: {
    readonly sandbox: true;
    readonly contextIsolation: true;
    readonly nodeIntegration: false;
  };
}

export type WindowOpenDecision =
  | Readonly<{ action: "deny" }>
  | Readonly<{ action: "allow"; overrideBrowserWindowOptions: PresentAudienceWindowOptions }>;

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
  // these guards installed, so every popup is refused but one: Present's
  // audience window, a blank page the renderer draws its slide into. That one
  // is allowed only where the host can place it and guard it: its page may
  // never navigate or redirect, and it opens no window of its own.
  const audience = webContents.presentAudience;
  webContents.setWindowOpenHandler((details) =>
    audience !== undefined && isPresentAudienceRequest(details)
      ? { action: "allow", overrideBrowserWindowOptions: audience.windowOptions() }
      : { action: "deny" },
  );
  audience?.onChildWindow((child) => {
    const refuse = (event: { readonly preventDefault: () => void }): void => {
      event.preventDefault();
    };
    child.on("will-navigate", refuse);
    child.on("will-redirect", refuse);
    child.setWindowOpenHandler(() => ({ action: "deny" }));
  });
}

/**
 * The audience window's frame: the first display the app's window is not on,
 * filled, or a window beside the app's on the one display there is.
 */
export function presentAudienceWindowOptions(
  displays: ReadonlyArray<{
    readonly id: number;
    readonly bounds: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };
  }>,
  appDisplayId: number | undefined,
): PresentAudienceWindowOptions {
  const other = displays.find((display) => display.id !== appDisplayId);
  const own = displays.find((display) => display.id === appDisplayId) ?? displays[0];
  const shared = {
    title: "Present",
    backgroundColor: "#000000",
    autoHideMenuBar: true as const,
    webPreferences: {
      sandbox: true as const,
      contextIsolation: true as const,
      nodeIntegration: false as const,
    },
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
