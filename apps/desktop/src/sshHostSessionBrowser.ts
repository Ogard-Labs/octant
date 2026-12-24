import { randomUUID } from "node:crypto";
import { isCanonicalLaunchSessionToken } from "@octant/contracts/launch-session";
import { BrowserWindow, session } from "electron";
import { sshHostSessionBrowserRequest } from "./ipcChannels";

interface Launch {
  readonly owner: BrowserWindow;
  readonly attachmentId: string;
  readonly close: () => void;
}

function sameEndpoint(value: string, port: number, socket = false): boolean {
  try {
    const url = new URL(value);
    return (
      !url.username &&
      !url.password &&
      url.hostname === "127.0.0.1" &&
      url.port === String(port) &&
      url.protocol === (socket ? "ws:" : "http:")
    );
  } catch {
    return false;
  }
}

/** These windows never enter the app's window registry or its Browser profile store. */
export function createSshHostSessionBrowsers() {
  const live = new Set<Launch>();

  function close(owner: BrowserWindow, attachmentId: unknown): void {
    for (const launch of live) {
      if (launch.owner === owner && launch.attachmentId === attachmentId) launch.close();
    }
  }

  async function open(owner: BrowserWindow, input: unknown): Promise<boolean> {
    const request = sshHostSessionBrowserRequest(input);
    if (!request || !isCanonicalLaunchSessionToken(request.launchToken) || owner.isDestroyed())
      return false;
    const { attachmentId, port } = request;
    const origin = "http://127.0.0.1:" + port;
    const root = origin + "/";
    const opened = Promise.withResolvers<boolean>();
    const scripts = Promise.withResolvers<boolean>();
    let child: BrowserWindow | undefined;
    let partition: Electron.Session | undefined;
    const ownerContents = owner.webContents;
    const ownerNavigating = (event: Electron.WebContentsDidStartNavigationEventParams) => {
      if (event.isMainFrame && !event.isSameDocument) stop();
    };
    const launch = { owner, attachmentId, close: stop };
    live.add(launch);
    const timeout = setTimeout(stop, 30_000);

    function stop() {
      if (!live.delete(launch)) return;
      clearTimeout(timeout);
      opened.resolve(false);
      scripts.resolve(false);
      owner.off("closed", stop);
      ownerContents.off("destroyed", stop);
      ownerContents.off("render-process-gone", stop);
      ownerContents.off("did-start-navigation", ownerNavigating);
      if (child && !child.isDestroyed()) child.destroy();
      if (partition) {
        partition.webRequest.onBeforeRequest((_details, answer) => answer({ cancel: true }));
        partition.webRequest.onCompleted(null);
        void partition.closeAllConnections().catch(() => undefined);
        void partition.clearData().catch(() => undefined);
      }
    }

    try {
      owner.once("closed", stop);
      ownerContents.once("destroyed", stop);
      ownerContents.once("render-process-gone", stop);
      ownerContents.on("did-start-navigation", ownerNavigating);
      // Neither a previous listener at this port nor another attachment may have
      // a controlling service worker, cookies or authority in this partition.
      partition = session.fromPartition("octant-ssh-" + randomUUID(), { cache: false });
      partition.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
      partition.setPermissionCheckHandler(() => false);
      partition.setDevicePermissionHandler(() => false);
      partition.on("will-download", (event) => event.preventDefault());
      const window = new BrowserWindow({
        show: false,
        title: "Octant over SSH",
        width: 1280,
        height: 860,
        webPreferences: {
          session: partition,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          webviewTag: false,
          webSecurity: true,
          devTools: false,
          disableDialogs: true,
          spellcheck: false,
          navigateOnDragDrop: false,
        },
      });
      child = window;
      const contents = window.webContents;
      window.once("closed", stop);
      window.on("page-title-updated", (event) => event.preventDefault());
      if (process.platform !== "darwin") window.setMenu(null);
      contents.once("render-process-gone", stop);
      contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
      contents.setWindowOpenHandler(() => ({ action: "deny" }));
      let authenticated = false;
      const confine = (event: { readonly url: string; preventDefault(): void }) => {
        if (!authenticated || !sameEndpoint(event.url, port)) event.preventDefault();
      };
      contents.on("will-navigate", confine);
      contents.on("will-frame-navigate", confine);
      contents.on("will-redirect", confine);
      partition.webRequest.onBeforeRequest((details, answer) => {
        if (!sameEndpoint(details.url, port, details.resourceType === "webSocket"))
          return answer({ cancel: true });
        if (details.resourceType === "script") {
          void scripts.promise.then((ready) => answer({ cancel: !ready || !live.has(launch) }));
        } else answer({ cancel: false });
      });

      // Electron can print a failed load's URL. Commit the bare root first, then
      // set the fragment in the main frame before letting the app's scripts run.
      contents.once("did-navigate", (_event, url, status) => {
        if (!live.has(launch) || url !== root || status !== 200) return stop();
        const fragment = JSON.stringify("#launchToken=" + request.launchToken);
        void contents.mainFrame
          .executeJavaScript("history.replaceState(null, '', " + fragment + ")")
          .then(() => scripts.resolve(true), stop);
      });
      partition.webRequest.onCompleted((details) => {
        if (
          authenticated ||
          !live.has(launch) ||
          details.url !== origin + "/api/shell/launch-session" ||
          details.method !== "POST" ||
          details.webContentsId !== contents.id
        )
          return;
        try {
          if (details.statusCode !== 200 || contents.getURL() !== root) return stop();
          clearTimeout(timeout);
          contents.navigationHistory.clear();
          authenticated = true;
          window.show();
          opened.resolve(true);
        } catch {
          stop();
        }
      });
      void partition
        .setProxy({ mode: "direct" })
        .then(() => {
          if (live.has(launch)) return window.loadURL(root);
        })
        .catch(stop);
    } catch {
      stop();
    }
    return opened.promise;
  }

  return { open, close };
}
