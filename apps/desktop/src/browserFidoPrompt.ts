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

export interface FidoPromptHandle {
  readonly update: (state: FidoPromptState) => void;
  readonly waitForAction: (signal?: AbortSignal) => Promise<FidoPromptAction>;
  readonly close: () => void;
}

export type FidoPromptOpener = (options: {
  readonly parent: BrowserWindow | undefined;
  readonly initialState: FidoPromptState;
}) => FidoPromptHandle;

const PROMPT_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<title>Security key</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #f6f6f7;
    --surface: #ffffff;
    --border: rgba(0, 0, 0, 0.12);
    --text: #161618;
    --muted: #5e5e66;
    --accent: #0a66ff;
    --accent-text: #ffffff;
    --danger: #c62828;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #1e1e20;
      --surface: #27272a;
      --border: rgba(255, 255, 255, 0.14);
      --text: #f2f2f5;
      --muted: #a1a1aa;
      --accent: #3b82f6;
      --accent-text: #ffffff;
      --danger: #f87171;
    }
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
    font-size: 13px;
    line-height: 1.45;
    user-select: none;
    overflow: hidden;
  }
  .dialog {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 20px 22px 18px;
    height: 100vh;
  }
  .header {
    display: flex;
    align-items: flex-start;
    gap: 12px;
  }
  .key-icon {
    width: 34px;
    height: 34px;
    border-radius: 9px;
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--accent);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .header-text { min-width: 0; flex: 1; }
  h1 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .subtitle {
    margin: 2px 0 0;
    font-size: 12px;
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .device-badge {
    display: inline-block;
    margin-top: 6px;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 11px;
    color: var(--muted);
    background: var(--surface);
    border: 1px solid var(--border);
  }
  .body {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    min-height: 0;
  }
  .copy {
    margin: 0;
    color: var(--muted);
  }
  .pulse-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 14px;
    border-radius: 10px;
    background: var(--surface);
    border: 1px solid var(--border);
  }
  .pulse-dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--accent);
    flex-shrink: 0;
    animation: pulse 1.3s ease-in-out infinite;
  }
  @keyframes pulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.35; transform: scale(0.8); }
  }
  .pin-form {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .pin-input {
    width: 100%;
    padding: 8px 10px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    outline: none;
  }
  .pin-input:focus {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 25%, transparent);
  }
  .pin-error {
    margin: 0;
    font-size: 12px;
    color: var(--danger);
  }
  .pin-actions {
    display: flex;
    justify-content: flex-end;
    margin-top: 2px;
  }
  .account-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 150px;
    overflow-y: auto;
  }
  .account-item {
    width: 100%;
    text-align: left;
    padding: 8px 12px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    cursor: pointer;
  }
  .account-item:hover, .account-item:focus-visible {
    border-color: var(--accent);
    outline: none;
  }
  .footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    padding-top: 6px;
    border-top: 1px solid var(--border);
  }
  .spacer { flex: 1; }
  button.btn {
    padding: 6px 14px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-weight: 500;
    cursor: pointer;
  }
  button.btn-primary {
    border-color: transparent;
    background: var(--accent);
    color: var(--accent-text);
  }
  button.btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  button.btn-link {
    border-color: transparent;
    background: transparent;
    color: var(--accent);
    padding-left: 0;
    padding-right: 4px;
  }
  [hidden] { display: none !important; }
</style>
</head>
<body>
  <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="title">
    <div class="header">
      <div class="key-icon" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="8" cy="15" r="4"></circle>
          <path d="M10.85 12.15 19 4"></path>
          <path d="m18 5 2 2"></path>
          <path d="m15 8 2 2"></path>
        </svg>
      </div>
      <div class="header-text">
        <h1 id="title">Security key</h1>
        <div id="subtitle" class="subtitle"></div>
        <div id="device-badge" class="device-badge" hidden></div>
      </div>
    </div>

    <div class="body" aria-live="polite">
      <div id="section-waiting" hidden>
        <div class="pulse-row">
          <span class="pulse-dot" aria-hidden="true"></span>
          <p id="waiting-copy" class="copy"></p>
        </div>
      </div>

      <div id="section-touch" hidden>
        <div class="pulse-row">
          <span class="pulse-dot" aria-hidden="true"></span>
          <p id="touch-copy" class="copy"></p>
        </div>
      </div>

      <div id="section-pin" hidden>
        <form id="pin-form" class="pin-form">
          <input id="pin-input" class="pin-input" type="password" autocomplete="off" spellcheck="false" />
          <div id="pin-confirm-group" hidden>
            <input id="pin-confirm" class="pin-input" type="password" autocomplete="off" spellcheck="false" placeholder="Confirm PIN" />
          </div>
          <p id="pin-error" class="pin-error" hidden></p>
          <div class="pin-actions">
            <button id="pin-submit" class="btn btn-primary" type="submit" disabled>Continue</button>
          </div>
        </form>
      </div>

      <div id="section-accounts" hidden>
        <div id="account-list" class="account-list"></div>
      </div>

      <div id="section-error" hidden>
        <p id="error-message" class="copy"></p>
      </div>
    </div>

    <div class="footer">
      <button id="use-touch-id" class="btn btn-link" type="button" hidden>Use Touch ID</button>
      <span class="spacer"></span>
      <button id="retry" class="btn" type="button" hidden>Try again</button>
      <button id="cancel" class="btn" type="button">Cancel</button>
    </div>
  </div>
</body>
</html>`;

const PROMPT_DATA_URL = `data:text/html;charset=utf-8,${encodeURIComponent(PROMPT_HTML)}`;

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
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#1e1e20" : "#f6f6f7",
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
