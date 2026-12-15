import { expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  start: vi.fn(),
  attach: vi.fn(),
  onWindow: vi.fn(),
  close: vi.fn(),
  stop: vi.fn(),
  loaded: vi.fn(),
  options: vi.fn(),
  channels: new Map<string, (event: unknown, ...args: ReadonlyArray<unknown>) => unknown>(),
  contents: {
    on: vi.fn(),
    send: vi.fn(),
    mainFrame: { url: "" },
    setWindowOpenHandler: vi.fn(),
    setWebRTCIPHandlingPolicy: vi.fn(),
  },
}));
vi.mock("./localEnvironment", () => ({
  localEnvironment: () => false,
  pairedUpdatePreferences: vi.fn(() => ({ ring: "candidate", automaticChecks: true })),
}));
vi.mock("./hostLifecycle", async (original) => {
  const actual = await original<typeof import("./hostLifecycle")>();
  return {
    ...actual,
    createHostLifecycleController: () =>
      actual.createHostLifecycleController({
        attach: fixture.attach,
        start: fixture.start,
        stop: fixture.stop,
      }),
  };
});
vi.mock("electron", () => ({
  app: {
    commandLine: { hasSwitch: vi.fn(() => false), getSwitchValue: vi.fn(), appendSwitch: vi.fn() },
    getPath: vi.fn(() => "/tmp"),
    getVersion: () => "0.1.0",
    on: vi.fn(),
    quit: vi.fn(),
    requestSingleInstanceLock: vi.fn(() => true),
    setAsDefaultProtocolClient: vi.fn(),
    setName: vi.fn(),
    setPath: vi.fn(),
    whenReady: async () => undefined,
  },
  autoUpdater: { on: vi.fn() },
  BrowserWindow: class {
    static getAllWindows() {
      return [];
    }
    webContents = fixture.contents;
    constructor(options: unknown) {
      fixture.options(options);
    }
    once = vi.fn();
    on = fixture.onWindow;
    close = fixture.close;
    show = vi.fn();
    isDestroyed = () => false;
    async loadFile(path: string) {
      fixture.contents.mainFrame.url = new URL("file://" + path).href;
      fixture.loaded(path);
    }
  },
  ipcMain: {
    handle: (
      channel: string,
      handler: (event: unknown, ...args: ReadonlyArray<unknown>) => unknown,
    ) => fixture.channels.set(channel, handler),
  },
  nativeTheme: { prefersReducedTransparency: false, shouldUseDarkColors: false },
  session: { defaultSession: { webRequest: { onBeforeSendHeaders: vi.fn() } } },
  dialog: { showErrorBox: vi.fn() },
  powerMonitor: { on: vi.fn() },
  powerSaveBlocker: { start: vi.fn(), stop: vi.fn(), isStarted: vi.fn() },
  protocol: { registerSchemesAsPrivileged: vi.fn() },
  screen: {},
  systemPreferences: {},
}));
it("starts a stable client without attaching to, starting or stopping a local host and accepts only its main frame", async () => {
  const { DESKTOP_IPC_CHANNELS: channels } = await import("./ipcChannels");
  await import("./main");
  await vi.waitFor(() => expect(fixture.loaded).toHaveBeenCalled());
  expect(fixture.options).toHaveBeenCalledWith(
    expect.objectContaining({
      webPreferences: expect.objectContaining({
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        additionalArguments: ["--octant-paired-client"],
      }),
    }),
  );
  expect(fixture.attach).not.toHaveBeenCalled();
  expect(fixture.start).not.toHaveBeenCalled();
  expect(fixture.stop).not.toHaveBeenCalled();
  expect(fixture.channels.has(channels.privateListenerEnable)).toBe(false);
  expect(fixture.channels.has(channels.pairedComputerPair)).toBe(true);
  const close = fixture.onWindow.mock.calls.find(([name]) => name === "close")?.[1];
  const preventDefault = vi.fn();
  close({ preventDefault });
  expect(preventDefault).toHaveBeenCalled();
  expect(fixture.contents.send).toHaveBeenCalledWith(channels.filesCloseRequest, {
    requestId: 1,
    kind: "check",
  });
  const context = { sender: fixture.contents, senderFrame: fixture.contents.mainFrame };
  const updateState = fixture.channels.get(channels.appUpdateState);
  expect(updateState?.(context)).toMatchObject({ automaticChecks: true, ring: "candidate" });
  expect(() =>
    updateState?.({ ...context, senderFrame: { ...fixture.contents.mainFrame } }),
  ).toThrow();
  expect(fixture.channels.has(channels.appUpdateCheck)).toBe(true);
  expect(fixture.channels.has(channels.appUpdateDownload)).toBe(true);
  expect(await fixture.channels.get(channels.appUpdateInstall)?.(context)).toMatchObject({
    kind: "not-ready",
  });
  expect(fixture.channels.get(channels.appUpdateAutomatic)?.(context, false)).toMatchObject({
    automaticChecks: false,
  });
  expect(fixture.attach).not.toHaveBeenCalled();
  expect(fixture.start).not.toHaveBeenCalled();
  const respond = fixture.channels.get(channels.filesCloseReply);
  expect(respond?.(context, { requestId: 1, answer: "checking" })).toBe(true);
  expect(respond?.(context, { requestId: 1, answer: "cancel" })).toBe(true);
  await Promise.resolve();
  expect(fixture.close).not.toHaveBeenCalled();
  close({ preventDefault });
  expect(respond?.(context, { requestId: 2, answer: "checking" })).toBe(true);
  expect(respond?.(context, { requestId: 2, answer: "allow" })).toBe(true);
  await vi.waitFor(() => expect(fixture.close).toHaveBeenCalledTimes(1));
  const setting = fixture.channels.get(channels.localEnvironment);
  expect(setting?.({ sender: fixture.contents, senderFrame: fixture.contents.mainFrame })).toBe(
    false,
  );
  expect(() =>
    setting?.({ sender: fixture.contents, senderFrame: { ...fixture.contents.mainFrame } }, true),
  ).toThrow();
  expect(() => setting?.({ sender: {}, senderFrame: fixture.contents.mainFrame }, true)).toThrow();
  fixture.contents.mainFrame.url = "https://example.org";
  expect(() =>
    setting?.({ sender: fixture.contents, senderFrame: fixture.contents.mainFrame }, true),
  ).toThrow();
}, 30000);
