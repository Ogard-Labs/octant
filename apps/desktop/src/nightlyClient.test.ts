import { EventEmitter } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { beforeAll, beforeEach, afterEach, expect, it, vi } from "vitest";
import { desktopIdentity } from "@octant/host-runtime";
import { CANVAS_DESIGN_PAGE_PATH } from "@octant/contracts/canvas";
import type { NativeMenuOutcome } from "@octant/contracts/shell";
import { DESKTOP_IPC_CHANNELS } from "./ipcChannels";
import { createNightlyLaunchLinks, type NightlyLaunchLinks } from "./nightlyLaunchLinks";

class Contents extends EventEmitter {
  readonly id = 101;
  readonly mainFrame = {};
  url = "";
  readonly sent: Array<readonly [string, unknown]> = [];
  getURL() {
    return this.url;
  }
  isDestroyed() {
    return false;
  }
  send(channel: string, value?: unknown) {
    this.sent.push([channel, value]);
  }
  setWindowOpenHandler() {}
  setWebRTCIPHandlingPolicy = vi.fn();
}
class Window extends EventEmitter {
  static getFocusedWindow() {
    return fixture.windows[0] ?? null;
  }
  readonly webContents = new Contents();
  bounds = { x: 0, y: 0, width: 900, height: 600 };
  maximized = false;
  fullScreen = false;
  focused = true;
  setVibrancy() {}
  setBackgroundColor() {}
  setBackgroundMaterial() {}
  focus() {}
  restore() {}
  setBounds(bounds: { x: number; y: number; width: number; height: number }) {
    this.bounds = bounds;
  }
  getNormalBounds() {
    return this.bounds;
  }
  isMaximized() {
    return this.maximized;
  }
  unmaximize() {
    this.maximized = false;
  }
  destroyed = false;
  constructor() {
    super();
    fixture.windows.push(this);
  }
  async loadFile(path: string) {
    this.webContents.url = pathToFileURL(path).href;
  }
  show() {
    this.emit("show");
  }
  isDestroyed() {
    return this.destroyed;
  }
  isVisible() {
    return true;
  }
  isMinimized() {
    return false;
  }
  isFullScreen() {
    return this.fullScreen;
  }
  isFocused() {
    return this.focused;
  }
  destroy() {
    if (!this.destroyed) {
      this.destroyed = true;
      this.emit("closed");
    }
  }
}
const fixture = {
  app: Object.assign(new EventEmitter(), {
    whenReady: async () => {},
    quit: vi.fn(),
    getPath: () => join(tmpdir(), `octant-native-menu-${fixture.dataId}`),
    getVersion: () => "0.1.0-preview.20261104.1",
    isPackaged: true,
    setAsDefaultProtocolClient: vi.fn(),
    dock: { setBadge: vi.fn() },
    commandLine: {
      hasSwitch: vi.fn((_name: string) => false),
      getSwitchValue: vi.fn((_name: string) => ""),
      appendSwitch: vi.fn(),
    },
  }),
  menus: [] as unknown[],
  openExternal: vi.fn(async (_url: string) => {}),
  powerMonitor: Object.assign(new EventEmitter(), { getCurrentThermalState: () => "nominal" }),
  dialog: {
    showErrorBox: vi.fn(),
    showMessageBox: vi.fn(
      async (_window: unknown, _options: { buttons?: string[]; defaultId?: number }) => ({
        response: 0,
        checkboxChecked: false,
      }),
    ),
  },
  dataId: randomUUID(),
  updater: new EventEmitter(),
  handlers: new Map<string, (event: unknown, ...values: unknown[]) => unknown>(),
  windows: [] as Window[],
  popup: vi.fn<(window: unknown, value: unknown) => Promise<NativeMenuOutcome>>(async () => ({
    kind: "selected",
    id: "0",
  })),
  editing: vi.fn(),
};
vi.mock("electron", () => ({
  app: fixture.app,
  autoUpdater: fixture.updater,
  BrowserWindow: Window,
  dialog: fixture.dialog,
  Menu: {
    buildFromTemplate: (template: unknown) => template,
    setApplicationMenu: (menu: unknown) => fixture.menus.push(menu),
  },
  Notification: Object.assign(class {}, { isSupported: () => false }),
  nativeTheme: Object.assign(new EventEmitter(), {
    prefersReducedTransparency: false,
    shouldUseHighContrastColors: false,
  }),
  powerMonitor: fixture.powerMonitor,
  screen: {
    getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 2000, height: 1200 } }],
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  },
  shell: { openExternal: fixture.openExternal, trashItem: vi.fn() },
  systemPreferences: {
    getMediaAccessStatus: () => "granted",
    getAnimationSettings: () => ({ shouldRenderRichAnimation: true }),
  },
  desktopCapturer: { getSources: async () => [] },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...values: unknown[]) => unknown) => {
      fixture.handlers.set(channel, handler);
    },
  },
  session: { defaultSession: { webRequest: { onBeforeSendHeaders: vi.fn() } } },
}));
vi.mock("@octant/client-runtime", () => ({
  createBrowserPresentationClient: () => ({ execute: async () => ({ status: "refused" }) }),
}));
vi.mock("./nativeContextMenus", () => ({
  popupNativeMenu: fixture.popup,
  installNativeEditingMenus: fixture.editing,
}));

const menu = {
  x: 40,
  y: 60,
  items: [{ kind: "item", id: "0", label: "Synthetic choice", enabled: true }],
};
// The client keeps its windows, handlers and badge counts inside each
// `runNightlyClient` call, so one evaluated module serves every test. It is
// imported in `beforeAll` rather than statically because the Electron mock
// reads `fixture`, which a hoisted import would evaluate too early.
let runNightlyClient: typeof import("./nightlyClient").runNightlyClient;
let resolveNightlyHostCapabilities: typeof import("./nightlyClient").resolveNightlyHostCapabilities;
// A start still running when its test is abandoned, so `afterEach` can let it
// finish and destroy its window before the next test reads the shared fixture.
let starting: Promise<unknown> = Promise.resolve();
async function open(
  platform: NodeJS.Platform = process.platform,
  launchLinks: NightlyLaunchLinks = createNightlyLaunchLinks("octant-nightly"),
) {
  Object.defineProperty(process, "platform", { value: platform });
  const started = runNightlyClient(
    desktopIdentity("nightly"),
    {
      listenWindows: async () => ({ kind: "started" }),
      replyWindow: () => false,
      stopWindows: async () => ({ kind: "closed" }),
      openWindow: async () => ({
        kind: "registered",
        protocol: 1,
        windowId: "00000000-0000-4000-8000-000000000936",
        generation: 1,
        hostOrigin: "http://127.0.0.1:13773",
        hostInstance: "00000000-0000-4000-8000-000000000937",
        capability: "A".repeat(43),
        rendererIdentity: "B".repeat(42) + "A",
        leaseMs: 15_000,
      }),
      renewWindow: async () => ({ kind: "renewed", leaseMs: 15_000 }),
      revokeWindow: async () => ({ kind: "revoked" }),
    },
    launchLinks,
  );
  starting = started.catch(() => {});
  const result = await started;
  expect(result).toEqual({ kind: "started" });
  const window = fixture.windows[0],
    handler = fixture.handlers.get(DESKTOP_IPC_CHANNELS.nativeMenu);
  if (window === undefined || handler === undefined)
    throw new Error("Native window consumer unavailable");
  const event = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
  return { window, event, invoke: (target: unknown = event) => handler(target, menu) };
}
// The client's module graph is large, so it is evaluated once, outside any
// test's time limit. Evaluating it again for every test took about 0.7 s per
// test on an idle machine and 2.3 to 4.5 s with the processors oversubscribed,
// and a hosted macOS runner that reported 234 s of import time timed a test
// out at the 5 s limit.
beforeAll(async () => {
  ({ runNightlyClient, resolveNightlyHostCapabilities } = await import("./nightlyClient"));
}, 60_000);
beforeEach(() => {
  fixture.handlers.clear();
  fixture.windows.length = 0;
  fixture.app.removeAllListeners();
  fixture.updater.removeAllListeners();
  fixture.powerMonitor.removeAllListeners();
  fixture.dataId = randomUUID();
  fixture.popup.mockReset().mockResolvedValue({ kind: "selected", id: "0" });
  fixture.editing.mockClear();
  fixture.menus.length = 0;
  fixture.openExternal.mockClear();
  fixture.app.dock.setBadge.mockClear();
});
const platform = process.platform;
afterEach(async () => {
  Object.defineProperty(process, "platform", { value: platform });
  // A test that timed out in the middle of a start once left that start to
  // open its window during the next test, which then read the stale window as
  // its own: closing it left the Dock badge at "3" instead of "".
  await starting;
  for (const window of fixture.windows) window.destroy();
  fixture.app.removeAllListeners();
});

it("opens the existing local native menu for the owned Nightly renderer", async () => {
  const f = await open();
  expect(await f.invoke()).toEqual({ kind: "selected", id: "0" });
  expect(fixture.popup).toHaveBeenCalledExactlyOnceWith(f.window, menu);
  expect(fixture.editing).toHaveBeenCalledExactlyOnceWith(f.window);
});
it("refuses unowned frames and renderer navigation before a popup has any effect", async () => {
  const f = await open();
  await expect(
    Promise.resolve().then(() => f.invoke({ ...f.event, senderFrame: {} })),
  ).rejects.toThrow(/unauthorized/);
  f.window.webContents.url = "https://untrusted.invalid/";
  await expect(Promise.resolve().then(() => f.invoke())).rejects.toThrow(/unauthorized/);
  expect(fixture.popup).not.toHaveBeenCalled();
});
it("refuses a late selected item after its owning window has retired", async () => {
  let finish: ((value: NativeMenuOutcome) => void) | undefined;
  fixture.popup.mockImplementationOnce(
    () =>
      new Promise((done) => {
        finish = done;
      }),
  );
  const f = await open();
  const selected = f.invoke();
  expect(fixture.popup).toHaveBeenCalledOnce();
  f.window.destroy();
  finish?.({ kind: "selected", id: "0" });
  expect(await selected).toEqual({ kind: "refused" });
});
it("refuses unanswered channels by their class instead of asking for a newer Octant", async () => {
  const f = await open();
  const refusal = async (channel: string) => {
    const handler = fixture.handlers.get(channel);
    if (handler === undefined) throw new Error(`No handler for ${channel}`);
    return Promise.resolve()
      .then(() => handler(f.event))
      .then(
        () => "answered",
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
  };
  expect(await refusal(DESKTOP_IPC_CHANNELS.hubAdministrationRequest)).toMatch(
    /^Managed in Octant\./,
  );
  expect(await refusal(DESKTOP_IPC_CHANNELS.pairedComputerPair)).toMatch(/^Managed in Octant\./);
  expect(await refusal(DESKTOP_IPC_CHANNELS.canvasPrototypeOpen)).toBe(
    "Not available in Octant Nightly yet.",
  );
  expect(await refusal(DESKTOP_IPC_CHANNELS.browserSurfaceAttach)).toMatch(/Browser presentation/);
  // A brokered flow the host did not grant this window says so, rather than "not yet".
  expect(await refusal(DESKTOP_IPC_CHANNELS.selectRuntimeBinary)).toMatch(
    /^Needs a newer Octant\./,
  );
  for (const channel of Object.values(DESKTOP_IPC_CHANNELS))
    expect(fixture.handlers.has(channel)).toBe(true);
  for (const channel of [
    DESKTOP_IPC_CHANNELS.hubAdministrationRequest,
    DESKTOP_IPC_CHANNELS.canvasPrototypeOpen,
    DESKTOP_IPC_CHANNELS.browserSurfaceAttach,
  ])
    expect(await refusal(channel)).not.toMatch(/newer Octant/);
});

const invoke = (channel: string, event: unknown, ...values: unknown[]) => {
  const handler = fixture.handlers.get(channel);
  if (handler === undefined) throw new Error(`No handler for ${channel}`);
  return Promise.resolve().then(() => handler(event, ...values));
};
type MenuItem = {
  readonly label?: string;
  readonly role?: string;
  readonly accelerator?: string;
  readonly click?: (...args: unknown[]) => void;
  readonly submenu?: ReadonlyArray<MenuItem>;
};

it.each(["darwin", "linux", "win32"] as const)(
  "keeps the shared-host %s client on its bundled page",
  async (platform) => {
    const { window, event } = await open(platform);
    expect(window.webContents.url).toMatch(/^file:/);
    expect(JSON.stringify(fixture.menus)).not.toMatch(/Worktree Frontend|Restore Bundled UI/);
    await expect(invoke(DESKTOP_IPC_CHANNELS.worktreeFrontendReady, event)).rejects.toThrow(
      /Managed in Octant/,
    );
  },
);

it("names the app, opens Settings with ⌘, and offers no developer tools when packaged", async () => {
  const f = await open("darwin");
  const template = fixture.menus.at(-1) as ReadonlyArray<MenuItem>;
  expect(template[0]?.label).toBe("Octant Nightly");
  const items = template.flatMap((item) => [item, ...(item.submenu ?? [])]);
  expect(items.map((item) => item.role)).not.toContain("toggleDevTools");
  expect(items.map((item) => item.role)).not.toContain("reload");
  expect(items.map((item) => item.role)).not.toContain("viewMenu");
  const settings = items.find((item) => item.accelerator === "CommandOrControl+,");
  settings?.click?.();
  expect(f.window.webContents.sent).toContainEqual([DESKTOP_IPC_CHANNELS.openSettings, undefined]);
  expect(items.find((item) => item.label === "Quit Octant Nightly")?.accelerator).toBe(
    "CmdOrCtrl+Q",
  );
});

it("opens only plain web pages in the default browser", async () => {
  const f = await open();
  await invoke(
    DESKTOP_IPC_CHANNELS.browserSurfaceOpenExternal,
    f.event,
    "https://accounts.example.test/authorize?state=1",
  );
  expect(fixture.openExternal).toHaveBeenCalledExactlyOnceWith(
    "https://accounts.example.test/authorize?state=1",
  );
  for (const url of ["file:///etc/hosts", "javascript:alert(1)", "octant-nightly://code/x"])
    await expect(
      invoke(DESKTOP_IPC_CHANNELS.browserSurfaceOpenExternal, f.event, url),
    ).rejects.toThrow("Octant rejected an invalid external Browser URL.");
  expect(fixture.openExternal).toHaveBeenCalledOnce();
});

it("claims its own link scheme and routes a link that arrived before the client once its window loads", async () => {
  const launchLinks = createNightlyLaunchLinks("octant-nightly");
  const thread = "00000000-0000-4000-8000-000000000123";
  // Delivered while the entry was still checking Octant's host.
  launchLinks.receive(`octant-nightly://code/thread/${thread}`);
  launchLinks.receive(`octant://code/thread/${thread}`);
  launchLinks.receive("octant-nightly://code/thread/not-a-thread");
  const f = await open(process.platform, launchLinks);
  expect(fixture.app.setAsDefaultProtocolClient).toHaveBeenCalledWith("octant-nightly");
  const delivered = () =>
    f.window.webContents.sent.filter(
      ([channel]) => channel === DESKTOP_IPC_CHANNELS.desktopDeepLink,
    );
  expect(delivered()).toEqual([]);
  f.window.webContents.emit("did-finish-load");
  f.window.webContents.emit("did-finish-load");
  expect(delivered()).toEqual([
    [DESKTOP_IPC_CHANNELS.desktopDeepLink, { kind: "thread", mode: "code", threadId: thread }],
  ]);
  launchLinks.receive(`octant-nightly://code/project/${thread}`);
  expect(delivered()).toHaveLength(2);
});

it("sums the Dock badge across windows and clears a closed window's count", async () => {
  const f = await open();
  await invoke(DESKTOP_IPC_CHANNELS.attentionBadge, f.event, 3);
  expect(fixture.app.dock.setBadge).toHaveBeenLastCalledWith("3");
  f.window.destroy();
  expect(fixture.app.dock.setBadge).toHaveBeenLastCalledWith("");
});

it("centres the window again when its bounds are reset", async () => {
  const f = await open();
  f.window.maximized = true;
  await invoke(DESKTOP_IPC_CHANNELS.resetBounds, f.event);
  expect(f.window.maximized).toBe(false);
  // The fixture's display is 2000 by 1200: a reset window takes 80% of its width and 85% of its
  // height, as a first window does.
  expect(f.window.bounds).toEqual({ x: 200, y: 90, width: 1600, height: 1020 });
});

it("registers no Linux window while its renderers would run without Chromium's sandbox", async () => {
  const original = process.platform;
  Object.defineProperty(process, "platform", { value: "linux" });
  fixture.app.commandLine.hasSwitch.mockImplementation((name) => name === "no-sandbox");
  const openWindow = vi.fn();
  try {
    const result = await runNightlyClient(
      desktopIdentity("nightly"),
      {
        listenWindows: async () => ({ kind: "started" }),
        replyWindow: () => false,
        stopWindows: async () => ({ kind: "closed" }),
        openWindow,
        renewWindow: async () => ({ kind: "renewed", leaseMs: 15_000 }),
        revokeWindow: async () => ({ kind: "revoked" }),
      },
      createNightlyLaunchLinks("octant-nightly"),
    );
    expect(result).toEqual({
      kind: "refused",
      message: expect.stringContaining("Chromium's sandbox"),
    });
    expect(openWindow).not.toHaveBeenCalled();
  } finally {
    fixture.app.commandLine.hasSwitch.mockImplementation(() => false);
    Object.defineProperty(process, "platform", { value: original });
  }
});

it("asks its windows' Files drafts before an unmarked macOS quit", async () => {
  const f = await open("darwin");
  fixture.app.quit.mockClear();
  const preventDefault = vi.fn();
  fixture.app.emit("before-quit", { preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  // The Dock's Quit carries no mark, so the Files preflight asks the window.
  let requestId = -1;
  await vi.waitFor(() => {
    const pushed = f.window.webContents.sent.find(
      ([channel, payload]) =>
        channel === DESKTOP_IPC_CHANNELS.filesCloseRequest &&
        (payload as { kind: string }).kind === "check",
    );
    expect(pushed).toBeDefined();
    requestId = (pushed![1] as { requestId: number }).requestId;
  });
  await expect(
    invoke(DESKTOP_IPC_CHANNELS.filesCloseReply, f.event, {
      requestId,
      answer: "checking",
    }),
  ).resolves.toBe(true);
  await expect(
    invoke(DESKTOP_IPC_CHANNELS.filesCloseReply, f.event, { requestId, answer: "allow" }),
  ).resolves.toBe(true);
  await vi.waitFor(() => expect(fixture.app.quit).toHaveBeenCalled());
});

it("keeps its windows when Files cancel an unmarked macOS quit", async () => {
  const f = await open("darwin");
  fixture.app.quit.mockClear();
  fixture.app.emit("before-quit", { preventDefault: vi.fn() });
  let requestId = -1;
  await vi.waitFor(() => {
    const pushed = f.window.webContents.sent.find(
      ([channel, payload]) =>
        channel === DESKTOP_IPC_CHANNELS.filesCloseRequest &&
        (payload as { kind: string }).kind === "check",
    );
    expect(pushed).toBeDefined();
    requestId = (pushed![1] as { requestId: number }).requestId;
  });
  await expect(
    invoke(DESKTOP_IPC_CHANNELS.filesCloseReply, f.event, {
      requestId,
      answer: "checking",
    }),
  ).resolves.toBe(true);
  await expect(
    invoke(DESKTOP_IPC_CHANNELS.filesCloseReply, f.event, { requestId, answer: "cancel" }),
  ).resolves.toBe(true);
  // The cancelled preflight settles on microtasks; no quit may follow it.
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(fixture.app.quit).not.toHaveBeenCalled();
  expect(f.window.isDestroyed()).toBe(false);
});

it("lets a system shutdown close without asking about Files", async () => {
  const f = await open("darwin");
  fixture.app.quit.mockClear();
  fixture.powerMonitor.emit("shutdown");
  fixture.app.emit("before-quit", { preventDefault: vi.fn() });
  await vi.waitFor(() => expect(fixture.app.quit).toHaveBeenCalled());
  // The machine's quit never put the person's question to the window.
  expect(
    f.window.webContents.sent.some(
      ([channel]) => channel === DESKTOP_IPC_CHANNELS.filesCloseRequest,
    ),
  ).toBe(false);
});

it("asks natively when a window cannot answer its Files check on quit", async () => {
  const f = await open("darwin");
  fixture.app.quit.mockClear();
  fixture.dialog.showMessageBox.mockClear();
  fixture.app.emit("before-quit", { preventDefault: vi.fn() });
  await vi.waitFor(() =>
    expect(
      f.window.webContents.sent.some(
        ([channel]) => channel === DESKTOP_IPC_CHANNELS.filesCloseRequest,
      ),
    ).toBe(true),
  );
  // The renderer never answers: after the acknowledgement deadline the
  // native fallback asks the person instead of silently stalling.
  await vi.waitFor(() => expect(fixture.dialog.showMessageBox).toHaveBeenCalled(), {
    timeout: 10_000,
  });
  const options = fixture.dialog.showMessageBox.mock.calls[0]?.[1];
  expect(options?.buttons).toEqual(["Cancel", "Close anyway"]);
  expect(options?.defaultId).toBe(0);
  // Cancel: no quit proceeds, and the window stands.
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(fixture.app.quit).not.toHaveBeenCalled();
  expect(f.window.isDestroyed()).toBe(false);
}, 15_000);

it("enables Canvas iframe process isolation and installs Canvas frame guards on Nightly windows", async () => {
  fixture.app.commandLine.appendSwitch.mockClear();
  const f = await open("darwin");
  expect(fixture.app.commandLine.appendSwitch).toHaveBeenCalledWith(
    "enable-features",
    expect.stringContaining("IsolateSandboxedIframes"),
  );
  expect(f.window.webContents.setWebRTCIPHandlingPolicy).toHaveBeenCalledWith(
    "disable_non_proxied_udp",
  );
  const preventDefault = vi.fn();
  f.window.webContents.emit("will-frame-navigate", {
    url: `http://127.0.0.1:13773${CANVAS_DESIGN_PAGE_PATH}`,
    isMainFrame: false,
    preventDefault,
  });
  expect(preventDefault).toHaveBeenCalledTimes(1);
});

it("emits initial and updated windowFullScreen and windowActive events to the Nightly renderer", async () => {
  const f = await open("darwin");
  f.window.fullScreen = true;
  f.window.focused = false;
  f.window.webContents.emit("did-finish-load");
  expect(f.window.webContents.sent).toContainEqual([DESKTOP_IPC_CHANNELS.windowFullScreen, true]);
  expect(f.window.webContents.sent).toContainEqual([DESKTOP_IPC_CHANNELS.windowActive, false]);

  f.window.webContents.sent.length = 0;
  f.window.fullScreen = false;
  f.window.emit("leave-full-screen");
  f.window.fullScreen = true;
  f.window.emit("enter-full-screen");
  f.window.focused = true;
  f.window.emit("focus");
  f.window.focused = false;
  f.window.emit("blur");

  expect(f.window.webContents.sent).toEqual([
    [DESKTOP_IPC_CHANNELS.windowFullScreen, false],
    [DESKTOP_IPC_CHANNELS.windowFullScreen, true],
    [DESKTOP_IPC_CHANNELS.windowActive, true],
    [DESKTOP_IPC_CHANNELS.windowActive, false],
  ]);
});

it("wires the portable image port for Linux AppImage self-updates instead of refusing as unsupported-install", async () => {
  const directory = await mkdtemp(join(tmpdir(), "octant-nightly-appimage-"));
  const imagePath = join(directory, "Octant-Nightly.AppImage");
  const header = Buffer.alloc(64);
  header[8] = 0x41;
  header[9] = 0x49;
  header[10] = 0x02;
  await writeFile(imagePath, header);
  const previousAppImage = process.env.APPIMAGE;
  process.env.APPIMAGE = imagePath;
  const fetchSpy = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("offline fixture feed"));
  try {
    const f = await open("linux");
    const state = (await invoke(DESKTOP_IPC_CHANNELS.appUpdateCheck, f.event)) as {
      readonly status: string;
      readonly refusal?: string;
    };
    expect(state.refusal).not.toBe("unsupported-install");
    expect(fetchSpy).toHaveBeenCalledOnce();
  } finally {
    fetchSpy.mockRestore();
    if (previousAppImage === undefined) delete process.env.APPIMAGE;
    else process.env.APPIMAGE = previousAppImage;
    await rm(directory, { recursive: true, force: true });
  }
});

it("reports Glass support on macOS and Windows 11 Mica, and false on Windows 10 and Linux", () => {
  expect(resolveNightlyHostCapabilities("darwin")).toMatchObject({
    sidebarVibrancySupported: true,
    liveBrowserSupported: true,
    embeddedBrowserSupported: true,
  });
  expect(resolveNightlyHostCapabilities("win32", "10.0.22621")).toMatchObject({
    sidebarVibrancySupported: true,
  });
  expect(resolveNightlyHostCapabilities("win32", "10.0.19045")).toMatchObject({
    sidebarVibrancySupported: false,
  });
  expect(resolveNightlyHostCapabilities("linux")).toMatchObject({
    sidebarVibrancySupported: false,
  });
});
