import { chmod, lstat, mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createScratchFolder,
  prepareScratchRoot,
  resolveScratchRoot,
  scratchFolderName,
} from "./paths";

const uid = process.getuid?.() ?? 0;

describe("the scratch root", () => {
  it("is ~/.octant/scratch while the host keeps its data in the usual place", () => {
    expect(
      resolveScratchRoot({
        platform: "darwin",
        home: "/Users/ada",
        env: {},
        dataDirectory: "/Users/ada/Library/Application Support/Octant",
      }),
    ).toEqual({ status: "available", root: "/Users/ada/.octant/scratch" });
    expect(
      resolveScratchRoot({
        platform: "linux",
        home: "/home/ada",
        env: {},
        dataDirectory: "/home/ada/.local/share/octant",
      }),
    ).toEqual({ status: "available", root: "/home/ada/.octant/scratch" });
    expect(
      resolveScratchRoot({
        platform: "linux",
        home: "/home/ada",
        env: { XDG_DATA_HOME: "/data/ada" },
        dataDirectory: "/data/ada/octant",
      }),
    ).toEqual({ status: "available", root: "/home/ada/.octant/scratch" });
  });

  it("sits in the data folder's scratch-folders when the data folder is moved, never in Chat's scratch", () => {
    const resolved = resolveScratchRoot({
      platform: "darwin",
      home: "/Users/ada",
      env: { OCTANT_DATA_DIR: "/private/tmp/octant-test-host" },
      dataDirectory: "/private/tmp/octant-test-host",
    });
    expect(resolved).toEqual({
      status: "available",
      root: "/private/tmp/octant-test-host/scratch-folders",
    });
    expect(resolved.status === "available" && resolved.root).not.toBe(
      "/private/tmp/octant-test-host/scratch",
    );
  });

  it("is not offered on Windows yet", () => {
    expect(
      resolveScratchRoot({
        platform: "win32",
        home: "C:\\Users\\ada",
        env: {},
        dataDirectory: "C:\\Users\\ada\\AppData\\Local\\Octant",
      }),
    ).toEqual({ status: "unsupported-platform" });
  });
});

describe.runIf(process.platform !== "win32")("preparing the scratch root on disk", () => {
  let base: string;
  beforeEach(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), "octant-scratch-root-")));
  });
  afterEach(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it("makes each missing folder private to the person", async () => {
    const root = join(base, "home", ".octant", "scratch");
    await mkdir(join(base, "home"), { mode: 0o700 });
    await expect(prepareScratchRoot(root, uid, join(base, "home"))).resolves.toEqual({
      status: "ready",
      root,
    });
    expect((await lstat(root)).mode & 0o777).toBe(0o700);
    expect((await lstat(join(base, "home", ".octant"))).mode & 0o777).toBe(0o700);
  });

  it("refuses a symbolic link anywhere below the home folder", async () => {
    await mkdir(join(base, "elsewhere"), { mode: 0o700 });
    await symlink(join(base, "elsewhere"), join(base, ".octant"));
    await expect(
      prepareScratchRoot(join(base, ".octant", "scratch"), uid, base),
    ).resolves.toMatchObject({
      status: "refused",
      reason: "unsafe-symlink",
    });
  });

  it("accepts a home folder reached through a link, as /home is on some Linux systems, and names the root by its real path", async () => {
    await mkdir(join(base, "var", "home", "ada"), { recursive: true, mode: 0o700 });
    await symlink(join(base, "var", "home"), join(base, "home"));
    const linkedHome = join(base, "home", "ada");
    await expect(
      prepareScratchRoot(join(linkedHome, ".octant", "scratch"), uid, linkedHome),
    ).resolves.toEqual({
      status: "ready",
      root: join(base, "var", "home", "ada", ".octant", "scratch"),
    });
  });

  it("still refuses a link on the path to a root outside the home folder", async () => {
    await mkdir(join(base, "real-data"), { mode: 0o700 });
    await symlink(join(base, "real-data"), join(base, "data"));
    await mkdir(join(base, "home"), { mode: 0o700 });
    await expect(
      prepareScratchRoot(join(base, "data", "scratch-folders"), uid, join(base, "home")),
    ).resolves.toMatchObject({ status: "refused", reason: "unsafe-symlink" });
  });

  it("refuses a root others can write to, or one owned by someone else", async () => {
    const root = join(base, ".octant", "scratch");
    await mkdir(root, { recursive: true, mode: 0o700 });
    await chmod(root, 0o777);
    await expect(prepareScratchRoot(root, uid, base)).resolves.toMatchObject({
      status: "refused",
      reason: "unsafe-mode",
    });
    await chmod(root, 0o700);
    await expect(prepareScratchRoot(root, uid + 1, base)).resolves.toMatchObject({
      status: "refused",
      reason: "unsafe-owner",
    });
  });
});

describe("a scratch folder's name", () => {
  const projectId = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

  it("is the date, a slug of the title and the start of the Project's id", () => {
    expect(scratchFolderName({ date: "2026-12-09", title: "Plan the trip", projectId })).toBe(
      "2026-12-09-plan-the-trip-1a2b3c4d",
    );
    expect(
      scratchFolderName({ date: "2026-12-09", title: "Plan the trip", projectId, idLength: 12 }),
    ).toBe("2026-12-09-plan-the-trip-1a2b3c4d5e6f");
  });

  it("cannot leave the scratch root, whatever the title says", () => {
    for (const title of ["../../etc/passwd", "a/b\\c", "..", "C:\\Windows", "con", "\u0000x"]) {
      const name = scratchFolderName({ date: "2026-12-09", title, projectId });
      expect(name).toMatch(/^2026-12-09-[a-z0-9]+(?:-[a-z0-9]+)*-1a2b3c4d$/);
    }
    expect(scratchFolderName({ date: "2026-12-09", title: "Café Ålesund", projectId })).toBe(
      "2026-12-09-cafe-alesund-1a2b3c4d",
    );
    expect(scratchFolderName({ date: "2026-12-09", title: "📝 ✨", projectId })).toBe(
      "2026-12-09-thread-1a2b3c4d",
    );
    expect(
      scratchFolderName({ date: "2026-12-09", title: "x".repeat(200), projectId }).length,
    ).toBe("2026-12-09-".length + 32 + "-1a2b3c4d".length);
  });
});

describe.runIf(process.platform !== "win32")("making a scratch folder", () => {
  let root: string;
  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "octant-scratch-")));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("makes a new private folder and never reuses one that exists", async () => {
    const name = "2026-12-09-plan-1a2b3c4d";
    await expect(createScratchFolder(root, name, uid)).resolves.toEqual({
      status: "created",
      path: join(root, name),
    });
    expect((await lstat(join(root, name))).mode & 0o777).toBe(0o700);
    await expect(createScratchFolder(root, name, uid)).resolves.toEqual({ status: "exists" });
  });

  it("does not follow a link left where the folder would go", async () => {
    const name = "2026-12-09-plan-1a2b3c4d";
    await mkdir(join(root, "..", `${name}-target`), { recursive: true });
    await symlink(join(root, "..", `${name}-target`), join(root, name));
    await expect(createScratchFolder(root, name, uid)).resolves.toEqual({ status: "exists" });
    await rm(join(root, "..", `${name}-target`), { recursive: true, force: true });
  });

  it("checks the new folder's owner again once it is made", async () => {
    await expect(createScratchFolder(root, "2026-12-09-plan-1a2b3c4d", uid + 1)).resolves.toEqual({
      status: "refused",
      reason: "unsafe-owner",
    });
  });

  it("refuses a name that is not a scratch folder's", async () => {
    for (const name of ["../escape", "a/b", "", ".", "2026-12-09-Plan-1a2b3c4d"]) {
      await expect(createScratchFolder(root, name, uid)).resolves.toMatchObject({
        status: "refused",
        reason: "invalid-name",
      });
    }
  });
});
