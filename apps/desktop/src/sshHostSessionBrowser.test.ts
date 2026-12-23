import { EventEmitter } from "node:events";
import { BrowserWindow } from "electron";
import { afterEach, expect, it, vi } from "vitest";
import { createSshHostSessionBrowsers } from "./sshHostSessionBrowser";

const origin = "http://127.0.0.1:39877";
const request = {
  attachmentId: "ab980000-0000-4000-8000-000000000001",
  port: 39877,
  launchToken: "A".repeat(43),
};

class Partition extends EventEmitter {
  readonly webRequest = { onBeforeRequest: vi.fn(), onCompleted: vi.fn() };
  readonly setProxy = vi.fn(async () => {});
  readonly setPermissionCheckHandler = vi.fn();
  readonly setPermissionRequestHandler = vi.fn();
  readonly setDevicePermissionHandler = vi.fn();
  readonly closeAllConnections = vi.fn(async () => {});
  readonly clearData = vi.fn(async () => {});
}

const fromPartition = vi.fn(() => new Partition());
const windows: Window[] = [];
class Window extends EventEmitter {
  readonly webContents = Object.assign(new EventEmitter(), {
    id: windows.length + 1,
    mainFrame: { executeJavaScript: vi.fn(async () => true) },
    navigationHistory: { clear: vi.fn() },
    getURL: vi.fn(() => origin + "/"),
    setWindowOpenHandler: vi.fn(),
    setWebRTCIPHandlingPolicy: vi.fn(),
  });
  readonly show = vi.fn();
  readonly setMenu = vi.fn();
  readonly loadURL = vi.fn(async () => {});
  destroyed = false;
  constructor(readonly options?: Electron.BrowserWindowConstructorOptions) {
    super();
    windows.push(this);
  }
  isDestroyed() {
    return this.destroyed;
  }
  destroy() {
    if (!this.destroyed) {
      this.destroyed = true;
      this.emit("closed");
    }
  }
}

vi.mock("electron", () => ({
  get BrowserWindow() {
    return Window;
  },
  session: { fromPartition: (...args: []) => fromPartition(...args) },
}));

afterEach(() => {
  for (const window of windows.splice(0)) window.destroy();
  fromPartition.mockClear();
  vi.useRealTimers();
});

function open(
  browsers = createSshHostSessionBrowsers(),
  owner = new BrowserWindow(),
  input = request,
) {
  const result = browsers.open(owner, input);
  const child = windows.at(-1);
  const partition = fromPartition.mock.results.at(-1)?.value;
  if (!child || !(partition instanceof Partition)) throw new Error("Expected a browser");
  const before = partition.webRequest.onBeforeRequest.mock.calls[0]?.[0];
  const complete = partition.webRequest.onCompleted.mock.calls[0]?.[0];
  const finish = async (statusCode = 200) => {
    child.webContents.emit("did-navigate", {}, origin + "/", 200);
    await Promise.resolve();
    complete({
      method: "POST",
      url: origin + "/api/shell/launch-session",
      statusCode,
      webContentsId: child.webContents.id,
    });
    return result;
  };
  return { owner, browsers, child, partition, before, finish, result };
}

it("refuses malformed launches and arbitrary URLs before allocating a browser", async () => {
  const browsers = createSshHostSessionBrowsers();
  const owner = new BrowserWindow();
  for (const value of [
    null,
    { ...request, url: origin },
    { ...request, attachmentId: "another" },
    { ...request, launchToken: "x".repeat(43) },
    { ...request, launchToken: request.launchToken + "&more" },
    ...[0, 80, 123.5, 65536, "8000"].map((port) => ({ ...request, port })),
  ])
    expect(await browsers.open(owner, value)).toBe(false);
  expect(fromPartition).not.toHaveBeenCalled();
});

it("opens one fresh in-memory browser per choice, without a preload or ambient permissions", async () => {
  const a = open();
  const b = open(a.browsers, a.owner);
  expect(await a.finish()).toBe(true);
  expect(await b.finish()).toBe(true);
  expect(fromPartition).toHaveBeenCalledTimes(2);
  const [first, second] = fromPartition.mock.calls;
  expect(first).toEqual([expect.stringMatching(/^octant-ssh-/), { cache: false }]);
  expect(second).not.toEqual(first);
  expect(a.child.options?.webPreferences).toMatchObject({
    session: a.partition,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    devTools: false,
    webviewTag: false,
    disableDialogs: true,
    webSecurity: true,
  });
  expect(a.child.options?.webPreferences).not.toHaveProperty("preload");
  expect(a.partition.setProxy).toHaveBeenCalledWith({ mode: "direct" });
  expect(a.partition.setPermissionCheckHandler.mock.calls[0]?.[0]()).toBe(false);
  expect(a.partition.setDevicePermissionHandler.mock.calls[0]?.[0]()).toBe(false);
  const answer = vi.fn();
  a.partition.setPermissionRequestHandler.mock.calls[0]?.[0]({}, "clipboard-read", answer);
  expect(answer).toHaveBeenCalledWith(false);
  const preventDefault = vi.fn();
  a.partition.emit("will-download", { preventDefault });
  expect(preventDefault).toHaveBeenCalled();
  expect(a.child.webContents.setWindowOpenHandler.mock.calls[0]?.[0]()).toEqual({ action: "deny" });
});

it("keeps the token out of failed load URLs and gates application scripts until the exact root commits", async () => {
  const { child, before, finish } = open();
  await Promise.resolve();
  expect(child.loadURL).toHaveBeenCalledWith(origin + "/");
  const allow = vi.fn();
  before({ url: origin + "/app.js", resourceType: "script" }, allow);
  expect(allow).not.toHaveBeenCalled();
  expect(child.show).not.toHaveBeenCalled();
  expect(child.webContents.mainFrame.executeJavaScript).not.toHaveBeenCalled();
  expect(await finish()).toBe(true);
  expect(child.webContents.mainFrame.executeJavaScript).toHaveBeenCalledWith(
    expect.stringContaining("#launchToken=" + request.launchToken),
  );
  expect(allow).toHaveBeenCalledWith({ cancel: false });
  expect(child.webContents.navigationHistory.clear).toHaveBeenCalled();
  expect(child.show).toHaveBeenCalledOnce();
});

it("denies navigation, redirects and subresources off the one forwarded origin", async () => {
  const { child, before, finish } = open();
  expect(await finish()).toBe(true);
  for (const url of [
    "https://127.0.0.1:39877/",
    "http://localhost:39877/",
    "http://127.0.0.1:39878/",
    "http://person@127.0.0.1:39877/",
    "file:///etc/hosts",
    "mailto:test@example.org",
    "data:text/html,hello",
    "https://example.org/",
    "bad",
  ]) {
    for (const type of ["will-frame-navigate", "will-redirect", "will-navigate"]) {
      const preventDefault = vi.fn();
      child.webContents.emit(type, { url, preventDefault });
      expect(preventDefault).toHaveBeenCalled();
    }
    const answer = vi.fn();
    before({ url, resourceType: "xhr" }, answer);
    expect(answer).toHaveBeenCalledWith({ cancel: true });
  }
  const socket = vi.fn();
  before({ url: "ws://127.0.0.1:39877/events", resourceType: "webSocket" }, socket);
  expect(socket).toHaveBeenCalledWith({ cancel: false });
});

it("releases only the matching owner's attachment including all its pending choices", async () => {
  const a = open();
  const b = open(a.browsers, a.owner);
  const c = open(a.browsers);
  const d = open(a.browsers, a.owner, {
    ...request,
    attachmentId: "ab980000-0000-4000-8000-000000000002",
  });
  expect(await a.finish()).toBe(true);
  a.browsers.close(a.owner, request.attachmentId);
  expect(a.child.destroyed).toBe(true);
  expect(b.child.destroyed).toBe(true);
  expect(await b.result).toBe(false);
  expect(b.child.show).not.toHaveBeenCalled();
  expect(a.partition.clearData).toHaveBeenCalled();
  expect(b.partition.closeAllConnections).toHaveBeenCalled();
  expect(c.child.destroyed).toBe(false);
  expect(d.child.destroyed).toBe(false);
  a.owner.destroy();
  expect(d.child.destroyed).toBe(true);
  expect(c.child.destroyed).toBe(false);
  c.owner.webContents.emit("render-process-gone", {}, { reason: "crashed", exitCode: 2 });
  expect(c.child.destroyed).toBe(true);
});

it("fails closed on a redirect during launch, exchange refusal, an uncleared fragment or timeout", async () => {
  const redirect = open();
  redirect.child.webContents.emit("did-navigate", {}, origin + "/redirect", 200);
  expect(await redirect.result).toBe(false);
  expect(redirect.child.webContents.mainFrame.executeJavaScript).not.toHaveBeenCalled();
  const denied = open();
  expect(await denied.finish(403)).toBe(false);
  const unsanitized = open();
  unsanitized.child.webContents.getURL.mockReturnValue(
    origin + "/#launchToken=" + request.launchToken,
  );
  expect(await unsanitized.finish()).toBe(false);
  vi.useFakeTimers();
  const timeout = open();
  await vi.runAllTimersAsync();
  expect(await timeout.result).toBe(false);
  for (const browser of [redirect, denied, unsanitized, timeout]) {
    expect(browser.child.destroyed).toBe(true);
    expect(browser.child.show).not.toHaveBeenCalled();
  }
});
