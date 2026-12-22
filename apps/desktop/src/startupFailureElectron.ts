import { app, BrowserWindow, dialog } from "electron";
import { writeDiagnostic } from "./diagnosticLog";
import { startupTriageHint, type StartupFailureByHand } from "./startupFailureCopy";
import {
  createNotices,
  showStartupFailureWindow,
  STARTUP_FAILURE_FIT_URL,
  STARTUP_FAILURE_MEASURE,
  STARTUP_FAILURE_WINDOW_HEIGHT,
  startupFailureContentHeight,
  type StartupFailureAlternative,
  type StartupFailureWindow,
} from "./startupFailureWindow";

// A failed launch has no renderer or host to show anything, so the failure is a
// plain window of its own: sandboxed, no script, no preload, and it loads only
// the document built in startupFailureWindow.
//
// `front` is for a failure that ends the app. The launch window stays on
// screen saying only "Octant could not start", and a packaged launch opened the
// window that says why behind it (2026-12-17). So that window is owned by a
// visible window of the app, which keeps it above that window, and takes focus
// when shown. A start refused before the launch window's first paint showed
// this window first and the launch window then opened over it (packaged app,
// 2026-12-18), so a window shown later becomes the owner too.
/** The isolated world the window measures its page in; the page has none of its own. */
const FIT_WORLD = 1999;

function createStartupFailureWindow(title: string, front = false): StartupFailureWindow {
  const window = new BrowserWindow({
    width: 520,
    height: STARTUP_FAILURE_WINDOW_HEIGHT,
    useContentSize: true,
    title,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  // The window is as tall as its page, measured in a world of its own after
  // each load and whenever the fold opens or closes: at a fixed 260px a short
  // reason left an empty band under the closed fold. The renderer's own
  // preferred-size report never arrived in Electron 45 (2026-12-18). A page
  // that cannot be measured keeps the height it has.
  const fit = async (): Promise<void> => {
    if (window.isDestroyed()) return;
    try {
      const measured: unknown = await window.webContents.executeJavaScriptInIsolatedWorld(
        FIT_WORLD,
        [{ code: STARTUP_FAILURE_MEASURE }],
      );
      if (typeof measured !== "number" || !Number.isFinite(measured) || window.isDestroyed()) {
        return;
      }
      const [width = 520, height] = window.getContentSize();
      const fitted = startupFailureContentHeight(measured);
      if (fitted !== height) window.setContentSize(width, fitted);
    } catch {
      // The window keeps its height.
    }
  };
  window.webContents.on("will-navigate", (event, url) => {
    if (url !== STARTUP_FAILURE_FIT_URL) return;
    event.preventDefault();
    void fit();
  });
  const standInFront = () => {
    if (window.isDestroyed()) return;
    if (window.getParentWindow() === null) {
      const owner = BrowserWindow.getAllWindows().find(
        (other) => other !== window && !other.isDestroyed() && other.isVisible(),
      );
      if (owner !== undefined) window.setParentWindow(owner);
    }
    window.moveTop();
    window.focus();
  };
  if (front) {
    const standOver = (other: BrowserWindow) => {
      if (other === window) return;
      other.on("show", () => {
        if (!window.isDestroyed() && window.isVisible()) standInFront();
      });
    };
    for (const other of BrowserWindow.getAllWindows()) standOver(other);
    const onCreated = (_event: unknown, other: BrowserWindow) => standOver(other);
    app.on("browser-window-created", onCreated);
    window.once("closed", () => app.off("browser-window-created", onCreated));
  }
  return {
    // Fitted before it resolves, so the window is shown at its page's height.
    load: async (url) => {
      await window.loadURL(url);
      await fit();
    },
    show: () => {
      window.show();
      if (!front) return;
      standInFront();
      if (process.platform === "darwin") app.focus({ steal: true });
    },
    onNavigate: (listener) => {
      window.webContents.on("will-navigate", (event, url) =>
        listener(url, () => event.preventDefault()),
      );
    },
    onClosed: (listener) => window.on("closed", listener),
    close: () => window.close(),
    destroy: () => {
      if (!window.isDestroyed()) window.destroy();
    },
  };
}

/**
 * Shows why the app cannot go on, in a window, and returns once it is on
 * screen. `quit` ends the app. Never an alert without a parent: on macOS that
 * runs a nested modal loop which a signal cannot interrupt. A quit requested
 * before the app is ready creates no window.
 */
export async function showStartupFailure(options: {
  readonly commandName?: "octant" | "octant-nightly";
  readonly title: string;
  readonly message: string;
  readonly quit: () => void;
  readonly quitRequested: () => boolean;
  readonly alternative?: StartupFailureAlternative;
  readonly byHand?: StartupFailureByHand;
}): Promise<void> {
  const hint = startupTriageHint(options.commandName);
  await showStartupFailureWindow({
    ready: () => app.whenReady(),
    createWindow: (title) => createStartupFailureWindow(title, true),
    onCreated: (window) => failureWindows.add(window),
    ...options,
    message: hint ? options.message + "\n\n" + hint : options.message,
  });
}

const failureWindows = new Set<StartupFailureWindow>();

/**
 * Removes the failure window before the app quits. A graceful close of a
 * window that is still loading waited on its renderer: in a packaged run a
 * SIGTERM 50 ms after the window was created left app.quit() unfinished until
 * the 3 s close-grace deadline ended the app. Nothing in this window needs a
 * graceful close, so a quit destroys it.
 */
export function destroyFailureWindows(): void {
  for (const window of failureWindows) window.destroy();
  failureWindows.clear();
}

let nightlyFailureShown = false;

/**
 * The failure view for the Nightly launch paths, which have no quit
 * bookkeeping of their own: Quit or closing the window calls `app.quit()`. At
 * most one window is ever shown, however many times a path reports.
 */
export async function showStartupFailureAndQuit(options: {
  readonly commandName?: "octant" | "octant-nightly";
  readonly title: string;
  readonly message: string;
  /** A second way forward; `run` decides whether and how the app ends. */
  readonly alternative?: StartupFailureAlternative;
  /** A fix the person can make themselves, folded under the buttons. */
  readonly byHand?: StartupFailureByHand;
}): Promise<void> {
  if (nightlyFailureShown) return;
  nightlyFailureShown = true;
  let leaving = false;
  app.once("before-quit", () => {
    leaving = true;
    destroyFailureWindows();
  });
  await showStartupFailure({
    ...options,
    quit: () => {
      leaving = true;
      app.quit();
    },
    quitRequested: () => leaving,
  });
}

// A closing notice must not read as "the last window closed" to the
// window-all-closed rule that quits a windowless Windows or Linux app.
let noticeClosing = false;
export const noticeWindowIsClosing = (): boolean => noticeClosing;

function createNoticeWindow(title: string): StartupFailureWindow {
  const window = createStartupFailureWindow(title);
  return {
    ...window,
    onClosed: (listener) => {
      window.onClosed(() => {
        // The flag stays up through the tick that emits window-all-closed.
        noticeClosing = true;
        setTimeout(() => (noticeClosing = false), 0);
        listener();
      });
    },
  };
}

const notices = createNotices<BrowserWindow>({
  createWindow: createNoticeWindow,
  showSheet: (owner, title, message) => {
    void dialog.showMessageBox(owner, { type: "error", title, message: title, detail: message });
  },
});

/**
 * Tells a person something went wrong while the app keeps running: a sheet on
 * a visible window, otherwise a small window of its own (see `createNotices`).
 * Never an alert without a parent.
 */
export function showNoticeWithoutBlocking(
  owner: BrowserWindow | undefined,
  title: string,
  message: string,
): void {
  void notices.notify(owner, title, message).catch(() => {
    writeDiagnostic(`${title}: ${message}`);
  });
}
