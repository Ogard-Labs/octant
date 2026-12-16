import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { writeStoredDataLocation } from "@octant/host-runtime/data-location";

const fixture = vi.hoisted(() => ({
  appData: "",
  failure: vi.fn(),
  move: vi.fn(async () => undefined),
  setPath: vi.fn(),
  exit: vi.fn(),
  quit: vi.fn(),
  lock: vi.fn(() => true),
}));
vi.mock("electron", () => ({
  app: {
    isPackaged: false,
    on: vi.fn(),
    getPath: () => fixture.appData,
    setName: vi.fn(),
    setPath: fixture.setPath,
    whenReady: () => new Promise<void>(() => undefined),
    exit: fixture.exit,
    quit: fixture.quit,
    requestSingleInstanceLock: fixture.lock,
  },
}));
vi.mock("./startupFailureElectron", () => ({ showStartupFailureAndQuit: fixture.failure }));
vi.mock("./dataFolderMoveWindow", () => ({ runDataFolderMoveWindow: fixture.move }));

const roots: string[] = [];
beforeEach(() => {
  vi.resetModules();
  for (const mock of [fixture.failure, fixture.move, fixture.setPath, fixture.exit, fixture.quit])
    mock.mockClear();
  fixture.lock.mockReset().mockReturnValue(true);
});

async function pendingMove(prefix: string) {
  const root = await mkdtemp(join(await realpath(tmpdir()), prefix));
  roots.push(root);
  const home = join(root, "home");
  fixture.appData =
    process.platform === "darwin"
      ? join(home, "Library", "Application Support")
      : join(home, ".config");
  const destination = join(root, "Disk", "Octant Data");
  await writeStoredDataLocation(home, { moveTo: destination });
  vi.stubEnv("OCTANT_DATA_DIR", undefined);
  vi.stubEnv("XDG_DATA_HOME", undefined);
  return { root, home, destination };
}
afterAll(async () => {
  vi.unstubAllEnvs();
  for (const [name, directory] of fixture.setPath.mock.calls)
    if (name === "userData") roots.push(String(directory));
  for (const root of roots) await rm(root, { recursive: true, force: true });
});

it.runIf(process.platform === "darwin" || process.platform === "linux")(
  "makes a pending data folder move instead of starting Octant, holding Octant's lock with window storage outside both folders",
  async () => {
    const { root, home, destination } = await pendingMove("octant-pending-move-");
    const current =
      process.platform === "darwin"
        ? join(fixture.appData, "Octant")
        : join(home, ".local", "share", "octant");

    // The source tree has no built main.mjs: loading it would reject here.
    await import("./entry");

    expect(fixture.move).toHaveBeenCalledExactlyOnceWith({
      home,
      platform: process.platform,
      destination,
    });
    expect(fixture.failure).not.toHaveBeenCalled();
    expect(fixture.exit).not.toHaveBeenCalled();
    // The lock is taken in the running Octant's window storage, the data
    // folder; the move window's own files then go elsewhere.
    expect(fixture.setPath.mock.calls[0]).toEqual(["userData", current]);
    expect(fixture.lock).toHaveBeenCalledOnce();
    expect(fixture.setPath.mock.invocationCallOrder[0]).toBeLessThan(
      fixture.lock.mock.invocationCallOrder[0] ?? 0,
    );
    const moveStorage = fixture.setPath.mock.calls.slice(1);
    expect(moveStorage.map(([name]) => name)).toEqual(["userData", "sessionData"]);
    for (const [, directory] of moveStorage) {
      expect(String(directory).startsWith(fixture.appData)).toBe(false);
      expect(String(directory).startsWith(join(root, "Disk"))).toBe(false);
    }
  },
  30_000,
);

it.runIf(process.platform === "darwin" || process.platform === "linux")(
  "leaves a pending move to the next launch while another Octant holds the lock",
  async () => {
    await pendingMove("octant-pending-move-held-");
    fixture.lock.mockReturnValue(false);

    await import("./entry");

    expect(fixture.quit).toHaveBeenCalledOnce();
    expect(fixture.move).not.toHaveBeenCalled();
    expect(fixture.failure).not.toHaveBeenCalled();
  },
  30_000,
);
