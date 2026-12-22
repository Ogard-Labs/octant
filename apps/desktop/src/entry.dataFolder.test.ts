import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  appData: "",
  failure: vi.fn(),
  setPath: vi.fn(),
  exit: vi.fn(),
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
    quit: vi.fn(),
  },
}));
vi.mock("./startupFailureElectron", () => ({ showStartupFailureAndQuit: fixture.failure }));

const roots: string[] = [];
afterAll(async () => {
  vi.unstubAllEnvs();
  for (const [name, directory] of fixture.setPath.mock.calls)
    if (name === "userData") roots.push(String(directory));
  for (const root of roots) await rm(root, { recursive: true, force: true });
});

// Only macOS checks the whole data path while resolving it; Linux refuses the
// same link later, inside the host-owning desktop's own failure handling.
it.runIf(process.platform === "darwin")(
  "shows the startup failure window for a data folder reached through a symbolic link",
  async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), "octant-linked-data-"));
    roots.push(root);
    fixture.appData = join(root, "home", "Library", "Application Support");
    await mkdir(join(root, "real"), { recursive: true });
    await symlink(join(root, "real"), join(root, "link"));
    vi.stubEnv("OCTANT_DATA_DIR", join(root, "link", "data"));

    // The source tree has no built main.mjs, so evaluating past the refusal
    // would reject here, as the packaged app crashed.
    await import("./entry");

    expect(fixture.failure).toHaveBeenCalledExactlyOnceWith({
      commandName: "octant",
      title: "Octant could not start",
      message: expect.stringContaining(`symbolic link: ${join(root, "link")}.`),
    });
    expect(fixture.exit).not.toHaveBeenCalled();
    // Chromium's own files must not land in the refused folder or in the
    // default one, which may belong to a running Octant.
    for (const [, directory] of fixture.setPath.mock.calls) {
      expect(String(directory).startsWith(join(root, "link"))).toBe(false);
      expect(String(directory).startsWith(fixture.appData)).toBe(false);
    }
    expect(fixture.setPath.mock.calls.map(([name]) => name)).toEqual(["userData", "sessionData"]);
  },
  30_000,
);
