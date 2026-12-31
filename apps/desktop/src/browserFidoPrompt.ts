/**
 * Native modal sheet / dialog hosting Octant's FIDO security-key prompt.
 *
 * Uses a sandboxed BrowserWindow with strict CSP, zero external resources,
 * token-scoped IPC, and automatic light/dark system appearance.
 */
import { randomBytes } from "node:crypto";
import { BrowserWindow, ipcMain, nativeTheme } from "electron";
import {
  FIDO_PROMPT_CHANNELS,
  type FidoPromptAction,
  type FidoPromptState,
} from "./browserFidoPromptProtocol";
import { FIDO_PROMPT_HTML } from "./browserFidoPromptPage";

export interface FidoPromptHandle {
  readonly update: (state: FidoPromptState) => void;
  readonly waitForAction: (signal?: AbortSignal) => Promise<FidoPromptAction>;
  readonly close: () => void;
}

export type FidoPromptOpener = (options: {
  readonly parent: BrowserWindow | undefined;
  readonly initialState: FidoPromptState;
}) => FidoPromptHandle;

const PROMPT_DATA_URL = `data:text/html;charset=utf-8,${encodeURIComponent(FIDO_PROMPT_HTML)}`;

/** Create a native modal FIDO prompt opener backed by Electron `BrowserWindow`. */
export function createElectronFidoPromptOpener(preloadPath: string): FidoPromptOpener {
  return ({ parent, initialState }): FidoPromptHandle => {
    const token = randomBytes(16).toString("hex");
    let latestState = initialState;
    let rendererReady = false;
    let closed = false;
    const actionQueue: Array<FidoPromptAction> = [];
    const actionWaiters: Array<(action: FidoPromptAction) => void> = [];

    const deliverAction = (action: FidoPromptAction) => {
      const waiter = actionWaiters.shift();
      if (waiter !== undefined) waiter(action);
      else actionQueue.push(action);
    };

    const win = new BrowserWindow({
      width: 400,
      height: 270,
      useContentSize: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      show: false,
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#1e1f24" : "#fdfcf9",
      title: "Security key",
      ...(parent !== undefined && !parent.isDestroyed() ? { parent, modal: true } : {}),
      webPreferences: {
        additionalArguments: [`--octant-fido-prompt-token=${token}`],
        contextIsolation: true,
        nodeIntegration: false,
        preload: preloadPath,
        sandbox: true,
        webSecurity: true,
      },
    });
    win.setMenuBarVisibility(false);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event, url) => {
      if (url !== PROMPT_DATA_URL) event.preventDefault();
    });
    win.webContents.on("will-redirect", (event) => event.preventDefault());

    const pushState = (state: FidoPromptState) => {
      if (!closed && !win.isDestroyed() && rendererReady) {
        win.webContents.send(FIDO_PROMPT_CHANNELS.state, state);
      }
    };

    const onReady = (event: Electron.IpcMainEvent, payload: unknown) => {
      if (event.sender !== win.webContents) return;
      if (typeof payload !== "object" || payload === null) return;
      if ((payload as { readonly token?: unknown }).token !== token) return;
      rendererReady = true;
      pushState(latestState);
      if (!closed && !win.isDestroyed() && !win.isVisible()) {
        win.show();
      }
    };

    const onAction = (event: Electron.IpcMainInvokeEvent, payload: unknown) => {
      if (event.sender !== win.webContents) return false;
      if (typeof payload !== "object" || payload === null) return false;
      const record = payload as { readonly token?: unknown; readonly action?: unknown };
      if (record.token !== token) return false;
      const action = parseAction(record.action);
      if (action === undefined) return false;
      deliverAction(action);
      return true;
    };

    ipcMain.on(FIDO_PROMPT_CHANNELS.ready, onReady);
    win.webContents.ipc.handle(FIDO_PROMPT_CHANNELS.action, onAction);

    const cleanup = () => {
      if (closed) return;
      closed = true;
      ipcMain.removeListener(FIDO_PROMPT_CHANNELS.ready, onReady);
      if (!win.isDestroyed()) {
        win.webContents.ipc.removeHandler(FIDO_PROMPT_CHANNELS.action);
      }
      while (actionWaiters.length > 0) {
        actionWaiters.shift()?.({ type: "cancel" });
      }
    };

    win.on("closed", () => {
      deliverAction({ type: "cancel" });
      cleanup();
    });

    void win.loadURL(PROMPT_DATA_URL);

    return {
      update: (state) => {
        latestState = state;
        pushState(state);
      },
      waitForAction: (signal) => {
        const queued = actionQueue.shift();
        if (queued !== undefined) return Promise.resolve(queued);
        if (closed || signal?.aborted === true) return Promise.resolve({ type: "cancel" });
        return new Promise<FidoPromptAction>((resolve) => {
          const onAbort = () => {
            const idx = actionWaiters.indexOf(wrapped);
            if (idx !== -1) actionWaiters.splice(idx, 1);
            resolve({ type: "cancel" });
          };
          const wrapped = (action: FidoPromptAction) => {
            signal?.removeEventListener("abort", onAbort);
            resolve(action);
          };
          actionWaiters.push(wrapped);
          signal?.addEventListener("abort", onAbort, { once: true });
        });
      },
      close: () => {
        cleanup();
        if (!win.isDestroyed()) win.destroy();
      },
    };
  };
}

function parseAction(value: unknown): FidoPromptAction | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as Readonly<Record<string, unknown>>;
  if (record.type === "cancel") return { type: "cancel" };
  if (record.type === "retry") return { type: "retry" };
  if (record.type === "use-touch-id") return { type: "use-touch-id" };
  if (record.type === "submit-pin" && typeof record.pin === "string") {
    return { type: "submit-pin", pin: record.pin };
  }
  if (
    record.type === "select-account" &&
    typeof record.index === "number" &&
    Number.isInteger(record.index) &&
    record.index >= 0
  ) {
    return { type: "select-account", index: record.index };
  }
  return undefined;
}
