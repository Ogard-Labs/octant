import { app, BrowserWindow } from "electron";
import { windowedRelaunch } from "./desktopLaunch";
import { writeDiagnostic } from "./diagnosticLog";
import { runDataFolderMove, type DataFolderMoveOutcome } from "./dataFolderMove";
import { startupFailureDocument } from "./startupFailureWindow";

/**
 * The window a launch shows while it moves Octant's data. Like the startup
 * failure window it is a static document with no script: its buttons are
 * links the window intercepts, and its text is replaced as the copy runs.
 */
const CANCEL_URL = "octant-data-folder-move://cancel";
const OPEN_URL = "octant-data-folder-move://open";
const QUIT_URL = "octant-data-folder-move://quit";
const PROGRESS_INTERVAL_MS = 500;
const TITLE = "Moving Octant's data";

const documentUrl = (document: string): string =>
  `data:text/html;charset=utf-8,${encodeURIComponent(document)}`;

export function formatByteCount(bytes: number): string {
  if (bytes < 1024 ** 2) return `${Math.max(0, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/**
 * Why the move did not happen, what became of the partial copy, and that the
 * old folder is untouched.
 */
export function dataFolderMoveFailureMessage(
  outcome: Exclude<DataFolderMoveOutcome, { readonly kind: "moved" }>,
): string {
  const kept = `Octant keeps using ${outcome.from}; nothing in it changed.`;
  const leftover =
    outcome.keptCopy === undefined
      ? ""
      : ` Octant could not remove the partial copy in ${outcome.keptCopy}; move that folder to the Trash to free its space.`;
  if (outcome.kind === "cancelled") return `Octant stopped the move.${leftover} ${kept}`;
  if (outcome.kind === "failed")
    return outcome.keptCopy === undefined
      ? `Octant could not copy ${outcome.path ?? "its data"} to ${outcome.to}, so it removed the partial copy. ${kept}`
      : `Octant could not copy ${outcome.path ?? "its data"} to ${outcome.to}.${leftover} ${kept}`;
  const reasons = {
    "inside-current": `${outcome.to} is inside Octant's data folder, or holds it.`,
    "not-empty": `${outcome.to} already holds files.`,
    "no-permissions": `The disk that holds ${outcome.to} cannot keep a folder private to your account, which Octant needs for its data. Disks formatted as exFAT or FAT, and many network shares, cannot.`,
    "symbolic-link": `The path to ${outcome.to} goes through a symbolic link.`,
    "not-yours": `${outcome.to} belongs to another account.`,
    "no-space": `The disk that holds ${outcome.to} does not have room for Octant's data.`,
    unavailable: `Octant could not write to ${outcome.to}. If it is on another disk, check that the disk is connected.`,
    "named-by-service": `A service set up with octant server install runs Octant on ${outcome.from}.`,
    "host-running": `Octant was still running on ${outcome.from}, so its data could change during the copy. Quit Octant, and turn off Keep Octant running in the background if it is on, then move the data again.`,
  } as const;
  return `${reasons[outcome.reason]}${leftover} ${kept}`;
}

/**
 * Makes the pending move with a window on screen, then relaunches Octant on
 * whichever folder it should open: the new one after a move, the old one after
 * Cancel. A refusal or failure stays on screen until the person opens Octant
 * or quits. Called while the entry module is still evaluating, so it must not
 * be awaited there: Electron becomes ready only after that.
 */
export async function runDataFolderMoveWindow(options: {
  readonly home: string;
  readonly platform: "darwin" | "linux";
  readonly destination: string;
}): Promise<void> {
  await app.whenReady();
  const window = new BrowserWindow({
    width: 520,
    height: 240,
    useContentSize: true,
    title: TITLE,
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
  let cancelled = false;
  let settled = false;
  const relaunch = () => {
    app.relaunch(windowedRelaunch(process.argv, process.env));
    app.exit(0);
  };
  window.webContents.on("will-navigate", (event, url) => {
    event.preventDefault();
    if (url === CANCEL_URL) cancelled = true;
    if (url === OPEN_URL) relaunch();
    if (url === QUIT_URL) app.exit(0);
  });
  // Closing the window while copying cancels; the launch then relaunches on
  // the old folder once the partial copy is gone.
  window.on("close", (event) => {
    if (settled) return;
    event.preventDefault();
    cancelled = true;
  });
  window.on("closed", () => app.exit(0));
  const show = (message: string, action: { readonly label: string; readonly url: string }) =>
    window
      .loadURL(
        documentUrl(
          startupFailureDocument({
            title: TITLE,
            message,
            action,
            ...(action.url === OPEN_URL
              ? { alternative: { label: "Quit", url: QUIT_URL }, primary: "action" as const }
              : {}),
          }),
        ),
      )
      .catch(() => undefined);
  const cancel = { label: "Cancel", url: CANCEL_URL } as const;
  await show(`Getting ready to move Octant's data to ${options.destination}…`, cancel);
  window.show();

  let shownAt = 0;
  const outcome = await runDataFolderMove({
    home: options.home,
    platform: options.platform,
    env: process.env,
    uid: process.getuid?.() ?? 0,
    cancelled: () => cancelled,
    onProgress: ({ copiedBytes, totalBytes }) => {
      const now = Date.now();
      if (now - shownAt < PROGRESS_INTERVAL_MS || cancelled) return;
      shownAt = now;
      if (!window.isDestroyed())
        window.setProgressBar(totalBytes === 0 ? 1 : Math.min(1, copiedBytes / totalBytes));
      void show(
        `Copying ${formatByteCount(copiedBytes)} of ${formatByteCount(totalBytes)} to ${options.destination}. ` +
          "Octant opens again from there once every file is copied and checked.",
        cancel,
      );
    },
  });
  settled = true;
  if (!window.isDestroyed()) window.setProgressBar(-1);
  if (
    outcome.kind === "moved" ||
    (outcome.kind === "cancelled" && outcome.keptCopy === undefined)
  ) {
    relaunch();
    return;
  }
  const message = dataFolderMoveFailureMessage(outcome);
  writeDiagnostic(`Octant did not move its data: ${message}`);
  if (window.isDestroyed()) {
    relaunch();
    return;
  }
  await show(message, { label: "Open Octant", url: OPEN_URL });
}
