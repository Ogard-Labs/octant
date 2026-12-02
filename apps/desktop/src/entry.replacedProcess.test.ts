import { afterEach, expect, it, vi } from "vitest";
import { REPLACED_PROCESS_VARIABLE } from "./portableImageUpdate";

const fixture = vi.hoisted(() => {
  const order: string[] = [];
  let releaseWait: (() => void) | undefined;
  return {
    order,
    requestSingleInstanceLock: vi.fn(() => {
      order.push("lock");
      return false;
    }),
    waitForReplacedProcessExit: vi.fn(
      () =>
        new Promise<{ readonly kind: "exited"; readonly waitedMs: number }>((resolve) => {
          order.push("wait:start");
          releaseWait = () => {
            order.push("wait:done");
            resolve({ kind: "exited", waitedMs: 10 });
          };
        }),
    ),
    releaseWait: () => releaseWait?.(),
    quit: vi.fn(),
  };
});

vi.mock("electron", () => ({
  app: {
    isPackaged: true,
    on: vi.fn(),
    getAppPath: () => "/fixture",
    getPath: () => "/fixture/Library/Application Support",
    setName: vi.fn(),
    setPath: vi.fn(),
    whenReady: async () => undefined,
    requestSingleInstanceLock: fixture.requestSingleInstanceLock,
    exit: vi.fn(),
    quit: fixture.quit,
  },
  dialog: { showErrorBox: vi.fn() },
}));
vi.mock("node:fs", async (original) => ({
  ...(await original<typeof import("node:fs")>()),
  mkdirSync: vi.fn(),
  readFileSync: () =>
    JSON.stringify({ octantDesktopFlavor: "nightly", version: "0.1.0-preview.20261104.1" }),
}));
vi.mock("./nightlyTestData", async (original) => ({
  ...(await original<typeof import("./nightlyTestData")>()),
  resolveStartupHostRole: () => ({ kind: "octant-client" }),
}));
vi.mock("./desktopPeerStatus", () => ({
  loadDesktopPeerStatus: vi.fn(),
  ensureNightlyHostReady: vi.fn(),
  closeDesktopPeerStatus: vi.fn(),
  linuxRendererSandboxDisabled: () => false,
}));
vi.mock("./desktopLaunch", async (original) => ({
  ...(await original<typeof import("./desktopLaunch")>()),
  resolvePackagedDesktopLaunch: () => ({ kind: "desktop" }),
}));
vi.mock("./desktopRuntimeLoader", async (original) => ({
  ...(await original<typeof import("./desktopRuntimeLoader")>()),
  loadNightlyClientRuntime: async () => ({ runNightlyClient: vi.fn() }),
}));
vi.mock("./portableImageUpdate", async (original) => ({
  ...(await original<typeof import("./portableImageUpdate")>()),
  waitForReplacedProcessExit: fixture.waitForReplacedProcessExit,
}));

afterEach(() => {
  delete process.env[REPLACED_PROCESS_VARIABLE];
});

it("waits for a replaced Nightly process to exit before requesting the single-instance lock", async () => {
  process.env[REPLACED_PROCESS_VARIABLE] = "4242";
  await import("./entry");
  await vi.waitFor(() => expect(fixture.waitForReplacedProcessExit).toHaveBeenCalledOnce());
  expect(fixture.waitForReplacedProcessExit).toHaveBeenCalledWith(
    expect.objectContaining({ processId: 4242 }),
  );
  expect(process.env[REPLACED_PROCESS_VARIABLE]).toBeUndefined();
  expect(fixture.requestSingleInstanceLock).not.toHaveBeenCalled();

  fixture.releaseWait();
  await vi.waitFor(() => expect(fixture.requestSingleInstanceLock).toHaveBeenCalledOnce());
  expect(fixture.order).toEqual(["wait:start", "wait:done", "lock"]);
}, 30_000);
