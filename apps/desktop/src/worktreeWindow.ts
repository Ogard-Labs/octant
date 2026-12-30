import type {
  BrowserWindow,
  BrowserWindowConstructorOptions,
  MessageBoxOptions,
  Session,
} from "electron";
import { OPAQUE_WINDOW_COLOR } from "./windowPresentation";

export function worktreeTitle(name: string, newBuild: boolean): string {
  return "Octant Nightly — Worktree Preview: " + name + (newBuild ? " — New build ready" : "");
}

export function worktreeBrowserOptions(
  base: BrowserWindowConstructorOptions,
  partition: Session,
  name: string,
): BrowserWindowConstructorOptions {
  const { vibrancy: _vibrancy, ...ordinary } = base;
  return {
    ...ordinary,
    title: worktreeTitle(name, false),
    frame: true,
    transparent: false,
    backgroundColor: OPAQUE_WINDOW_COLOR,
    titleBarStyle: "default",
    fullscreenable: false,
    autoHideMenuBar: false,
    webPreferences: {
      ...base.webPreferences,
      session: partition,
      devTools: false,
      disableDialogs: true,
      additionalArguments: [
        ...(base.webPreferences?.additionalArguments ?? []),
        "--octant-worktree-preview",
      ],
    },
  };
}

export function protectWorktreeWindow(
  window: BrowserWindow,
  directory: string,
  recover: () => void,
): void {
  const contents = window.webContents;
  window.on("page-title-updated", (event) => event.preventDefault());
  if (process.platform === "darwin") window.setRepresentedFilename(directory);
  if (process.platform === "linux") window.setMenuBarVisibility(true);
  window.on("enter-full-screen", () => window.setFullScreen(false));
  contents.on("enter-html-full-screen", () => window.setFullScreen(false));
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-redirect", (event) => event.preventDefault());
  contents.on("before-input-event", (event, key) => {
    if (
      key.key === "F5" ||
      key.key === "F11" ||
      ((key.control || key.meta) && key.shift && key.key.toLowerCase() === "r")
    )
      event.preventDefault();
  });
  contents.on("did-fail-load", (_event, code, _description, _url, mainFrame) => {
    // A cancelled navigation leaves the previous document intact. Initial
    // load rejection and a missing ready signal are handled independently.
    if (mainFrame && code !== -3) recover();
  });
  contents.on("unresponsive", recover);
  contents.on("render-process-gone", recover);
}

export function worktreeApproval(
  reason: "select" | "reload" | "restore",
  input: {
    readonly directory: string;
    readonly host: string;
    readonly hasDrafts: boolean;
    readonly browser: boolean;
  },
): MessageBoxOptions | undefined {
  if (reason !== "select" && !input.hasDrafts && !input.browser) return undefined;
  const detail: string[] = [];
  if (reason === "select") {
    detail.push(
      input.directory,
      "Only this window, for this session, on Nightly’s own host at " + input.host + ".",
      "Trust this code and later edits you reload. They can read and change Projects and threads, run agents and terminal commands, edit files in shared folders, and use connectors and signed-in provider accounts. Nightly’s separate data folder does not isolate this computer.",
      "Octant imports, host administration, data changes and app updates are unavailable in preview. Preview drafts and browser storage disappear on reload, restore or close. Choose View → Restore Bundled UI to return.",
    );
  }
  if (input.hasDrafts) {
    detail.push("Check unsent messages, review comments and questionnaire answers.");
    detail.push(
      reason === "select"
        ? "This window has unsent drafts. They won’t move into preview. Cancel to save your work or continue and discard any unsaved drafts."
        : "All unsent preview drafts, including saved drafts, will be discarded. Cancel to copy or send them first.",
    );
  }
  if (input.browser)
    detail.push(
      "Open Browser tabs in this window will close. Running turns and terminal sessions continue.",
    );
  return {
    type: "warning",
    message:
      reason === "select"
        ? "Trust this worktree frontend?"
        : reason === "reload"
          ? "Reload the worktree frontend?"
          : "Restore the bundled UI?",
    detail: detail.join("\n\n"),
    buttons: [
      "Cancel",
      reason === "select"
        ? "Trust and Preview"
        : reason === "reload"
          ? "Reload Worktree Frontend"
          : "Restore Bundled UI",
    ],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
}
