import { app, BrowserWindow, WebContentsView } from "electron";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { decodeBrowserContextId, decodeBrowserContextPolicy } from "@octant/contracts";
import {
  createBrowserSurfaceHost,
  type BrowserSurfaceShellWindowPort,
  type BrowserSurfaceViewPort,
} from "./browserSurfaceHost";
import { DESKTOP_IPC_CHANNELS } from "./ipcChannels";

/**
 * The real-Electron proof of find on page and page zoom: the production
 * surface host over window-owned `WebContentsView` pages in a hidden window,
 * as a desktop window draws them. Mocks cannot prove Chromium's match counts,
 * that an isolated zoom stays in its tab, or that the agent's click and a
 * person's pick land on the element they meant once the page is zoomed.
 */
async function probe(root: string) {
  app.commandLine.appendSwitch("host-resolver-rules", "MAP *.octant.test 127.0.0.1");
  app.disableHardwareAcceleration();
  mkdirSync(join(root, "profile"), { mode: 0o700 });
  app.setPath("userData", join(root, "profile"));
  // The target sits away from the page's corner, over a decoy that fills the
  // page, so a click or pick measured at the wrong zoom lands on the decoy.
  const server: Server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<!doctype html><title>Find and zoom</title>
      <style>
        body { margin: 0; font: 16px sans-serif; }
        #decoy { position: absolute; inset: 0; }
        #target { position: absolute; left: 400px; top: 300px; width: 160px; height: 80px; }
      </style>
      <div id="decoy"><p>octant one</p><p>octant two</p><p>octant three</p></div>
      <button id="target" type="button">Target</button>
      <script>
        window.__clicks = [];
        document.addEventListener("click", (event) => window.__clicks.push(event.target.id));
      </script>`);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = (server.address() as AddressInfo).port;
  const page = `http://a.octant.test:${String(port)}/find`;
  await app.whenReady();
  const window = new BrowserWindow({
    show: false,
    width: 1000,
    height: 800,
    useContentSize: true,
    paintWhenInitiallyHidden: true,
  });
  // The host holds each page as the port it was handed; the window places the
  // real view that port stands for.
  const views = new Map<BrowserSurfaceViewPort, WebContentsView>();
  const sent: Array<{ readonly channel: string; readonly payload: unknown }> = [];
  const shell: BrowserSurfaceShellWindowPort = {
    contentView: {
      addChildView: (port) => {
        const view = views.get(port);
        if (view !== undefined) window.contentView.addChildView(view);
      },
      removeChildView: (port) => {
        const view = views.get(port);
        if (view !== undefined) window.contentView.removeChildView(view);
      },
    },
    isDestroyed: () => window.isDestroyed(),
    isVisible: () => true,
    webContents: { send: (channel, payload) => sent.push({ channel, payload }), focus: () => {} },
  };
  const host = createBrowserSurfaceHost({
    createView: (options) => {
      const view = new WebContentsView({
        webPreferences: { partition: options.partition, ...options.webPreferences },
      });
      const surface: BrowserSurfaceViewPort = {
        setBounds: (bounds) => view.setBounds(bounds),
        setVisible: (visible) => view.setVisible(visible),
        webContents: view.webContents,
      };
      views.set(surface, view);
      return surface;
    },
    isOwnerWindowAvailable: () => true,
  });
  const checks: string[] = [];
  try {
    const contextId = decodeBrowserContextId(randomUUID());
    const owner = { windowId: "find-zoom-smoke-window", threadId: randomUUID() };
    await host.createContext({
      contextId,
      owner,
      policy: decodeBrowserContextPolicy({
        profileMode: "isolated",
        profile: { kind: "personal" },
        allowedOrigins: ["*"],
        credentialFieldProtection: true,
        maxConcurrentTabs: 4,
        sessionTimeoutMs: 60_000,
      }),
    });
    host.attach(contextId, owner, shell, { x: 0, y: 0, width: 1000, height: 800 });
    const state = () => host.state(contextId);
    const percent = () => Math.round((state().zoomFactor ?? Number.NaN) * 100);
    // A description is read when the wait fails, so it names what the host
    // last said rather than what it said before the wait.
    const until = async (holds: () => boolean, what: string | (() => string), ms = 8_000) => {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        if (holds()) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw Error(`Timed out waiting for ${typeof what === "string" ? what : what()}.`);
    };
    const matches = () =>
      sent
        .filter((entry) => entry.channel === DESKTOP_IPC_CHANNELS.browserSurfaceFindEvent)
        .map((entry) => entry.payload as { kind: string; active?: number; total?: number })
        .filter((event) => event.kind === "matches");
    steps.push("navigate");
    await host.act(contextId, { kind: "navigate", target: page });
    await until(() => state().url === page && !state().loading, "the page to load");

    // Find counts the page's matches and steps through them.
    steps.push("find");
    await host.find(contextId, owner, {
      kind: "search",
      text: "octant",
      forward: true,
      next: false,
    });
    // A final report may come before the active match is known; wait for the
    // one that names it.
    const counted = (active: number) => {
      const last = matches().at(-1);
      return last?.total === 3 && last.active === active;
    };
    await until(
      () => counted(1),
      () => `1 of 3 (last reported ${JSON.stringify(matches().at(-1))})`,
    );
    checks.push("find-counts");
    await host.find(contextId, owner, {
      kind: "search",
      text: "octant",
      forward: true,
      next: true,
    });
    await until(
      () => counted(2),
      () => `2 of 3 (last reported ${JSON.stringify(matches().at(-1))})`,
    );
    checks.push("find-steps");
    await host.find(contextId, owner, { kind: "stop" });

    // Zoom in from 100% reads 110%, in this tab alone.
    steps.push("zoom");
    if (percent() !== 100) throw Error(`zoom-starts-at-100: read ${String(percent())}%.`);
    await host.zoom(contextId, owner, "in");
    if (percent() !== 110) throw Error(`zoom-in: read ${String(percent())}%, wanted 110%.`);
    checks.push("zoom-in");
    const zoomedTab = state().activeTabId;
    await host.tabCommand(contextId, owner, { kind: "open" });
    const otherTab = state().activeTabId;
    await host.act(contextId, { kind: "navigate", target: page });
    await until(() => state().url === page && !state().loading, "the second view to load");
    if (percent() !== 100)
      throw Error(`zoom-stays-in-its-tab: the second view read ${String(percent())}%.`);
    await host.tabCommand(contextId, owner, { kind: "select", tabId: zoomedTab });
    if (percent() !== 110)
      throw Error(`zoom-stays-in-its-tab: the first view read ${String(percent())}%.`);
    checks.push("zoom-stays-in-its-tab");

    // The tab keeps its zoom when its page navigates, even to another site,
    // whose own level the engine would otherwise apply.
    const elsewhere = `http://b.octant.test:${String(port)}/elsewhere`;
    await host.act(contextId, { kind: "navigate", target: elsewhere });
    await until(() => state().url === elsewhere && !state().loading, "the next page to load");
    await until(
      () => percent() === 110,
      () => `110% after navigating (read ${String(percent())}%)`,
    );
    checks.push("zoom-survives-navigation");

    // At 150% the agent's click by selector presses the target.
    await host.zoom(contextId, owner, "in");
    await host.zoom(contextId, owner, "in");
    if (percent() !== 150) throw Error(`zoom-150: read ${String(percent())}%.`);
    // The other tab still reads its own level.
    await host.tabCommand(contextId, owner, { kind: "select", tabId: otherTab });
    if (percent() !== 100)
      throw Error(`zoom-stays-in-its-tab: the second view read ${String(percent())}% at 150%.`);
    await host.tabCommand(contextId, owner, { kind: "select", tabId: zoomedTab });
    if (percent() !== 150) throw Error(`zoom-150: reselected, read ${String(percent())}%.`);
    const zoomedView = [...views.values()][0];
    if (zoomedView === undefined) throw Error("The zoomed view is missing.");
    const contents = zoomedView.webContents;
    const clicks = async () =>
      String(await contents.executeJavaScript("window.__clicks.join(',')"));
    steps.push("agent click");
    await host.act(contextId, { kind: "snapshot" });
    await host.act(contextId, { kind: "click", target: "#target" });
    const clicked = await clicks();
    if (!clicked.endsWith("target"))
      throw Error(`agent-click-at-150: the page saw clicks on [${clicked}], wanted target.`);
    checks.push("agent-click-at-150");

    // While picking, the outline follows the pointer onto the target. The
    // pointer is the view's own input, in its points: the target's centre in
    // CSS pixels times the zoom.
    steps.push("hover outline");
    const outlined: number[] = [];
    const inspector = contents.debugger;
    const command = inspector.sendCommand.bind(inspector);
    inspector.sendCommand = (method, parameters, sessionId) => {
      if (method === "Overlay.highlightNode" && typeof parameters?.backendNodeId === "number")
        outlined.push(parameters.backendNodeId);
      return command(method, parameters, sessionId);
    };
    const requestId = randomUUID();
    await host.setPointSelection(contextId, owner, true, requestId);
    const press = { x: (400 + 80) * 1.5, y: (300 + 40) * 1.5 };
    contents.emit(
      "before-mouse-event",
      { preventDefault: () => undefined },
      { type: "mouseMove", x: press.x, y: press.y },
    );
    await until(() => outlined.length > 0, "the outline under the pointer");
    const described: unknown = await command("DOM.describeNode", { backendNodeId: outlined[0] });
    const node =
      typeof described === "object" && described !== null && "node" in described
        ? described.node
        : undefined;
    const attributes =
      typeof node === "object" &&
      node !== null &&
      "attributes" in node &&
      Array.isArray(node.attributes)
        ? node.attributes.map(String)
        : [];
    const id = attributes.indexOf("id");
    if (id < 0 || attributes[id + 1] !== "target")
      throw Error(`hover-outline-at-150: outlined a node with [${attributes.join(" ")}].`);
    checks.push("hover-outline-at-150");

    // A person's pick at the same place finds the target.
    steps.push("pick");
    contents.emit(
      "before-mouse-event",
      { preventDefault: () => undefined },
      { type: "mouseDown", button: "left", x: press.x, y: press.y, clickCount: 1 },
    );
    const selection = state().pointSelection;
    if (selection?.status !== "selected")
      throw Error(`pick-at-150: the selection is ${JSON.stringify(selection)}.`);
    const picked = await host.describePoint(
      contextId,
      selection.point,
      new AbortController().signal,
      selection.selectionId,
    );
    const element = picked.status === "described" ? JSON.stringify(picked.element) : "";
    if (!element.includes("target") || element.includes("decoy"))
      throw Error(`pick-at-150: picked ${picked.status} ${element.slice(0, 512)}.`);
    checks.push("pick-at-150");

    return { status: "passed", checks, port };
  } catch (error) {
    const done = checks.length === 0 ? "none" : checks.join(", ");
    throw Error(
      `${error instanceof Error ? error.message : String(error)} — checks passed: ${done}`,
    );
  } finally {
    await host.closeAll().catch(() => undefined);
    if (!window.isDestroyed()) window.destroy();
    server.closeAllConnections();
    if (server.listening)
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error === undefined ? resolve() : reject(error))),
      );
  }
}
const rootIndex = process.argv.indexOf("--octant-fixture-root");
const root = rootIndex < 0 ? undefined : process.argv[rootIndex + 1];
if (root === undefined) throw Error("An owned fixture root is required.");
// The probe closes its last window before the runner reads the result and quits Electron.
app.on("window-all-closed", () => undefined);
const steps: string[] = [];
const pending = probe(root);
void pending.catch(() => undefined);
Object.defineProperty(globalThis, "__octantFindZoomProbe", { value: pending });
Object.defineProperty(globalThis, "__octantFindZoomSteps", { get: () => [...steps] });
