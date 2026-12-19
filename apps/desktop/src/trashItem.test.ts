import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDesktopTrash,
  encodeFreeDesktopTrashPath,
  formatFreeDesktopTrashDeletionDate,
  moveToFreeDesktopTrash,
  resolveLinuxTrashDirectory,
} from "./trashItem";

const temporaryRoots: string[] = [];

afterEach(async () => {
  while (temporaryRoots.length > 0) {
    const root = temporaryRoots.pop();
    if (root === undefined) continue;
    await chmod(root, 0o700).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  }
});

async function makeTemp(prefix: string, base: string = tmpdir()): Promise<string> {
  const dir = await mkdtemp(join(base, prefix));
  temporaryRoots.push(dir);
  return dir;
}

describe("trashItem", () => {
  it("encodes FreeDesktop trashinfo paths and local deletion timestamps", () => {
    expect(encodeFreeDesktopTrashPath("/home/alex/Apps/Octant Nightly.AppImage")).toBe(
      "/home/alex/Apps/Octant%20Nightly.AppImage",
    );
    expect(encodeFreeDesktopTrashPath("/home/henrik/Øgård/file%1\nnext")).toBe(
      "/home/henrik/%C3%98g%C3%A5rd/file%251%0Anext",
    );
    expect(formatFreeDesktopTrashDeletionDate(new Date(2026, 11, 19, 9, 5, 7))).toBe(
      "2026-12-19T09:05:07",
    );
  });

  it("resolves XDG_DATA_HOME/Trash when absolute and falls back to HOME/.local/share/Trash", () => {
    expect(resolveLinuxTrashDirectory({ XDG_DATA_HOME: "/var/data/xdg" }, "/home/alex")).toBe(
      "/var/data/xdg/Trash",
    );
    expect(resolveLinuxTrashDirectory({ XDG_DATA_HOME: "relative/path" }, "/home/alex")).toBe(
      "/home/alex/.local/share/Trash",
    );
    expect(resolveLinuxTrashDirectory({}, "/home/alex")).toBe("/home/alex/.local/share/Trash");
    expect(() => resolveLinuxTrashDirectory({}, "relative")).toThrow(/home directory/);
  });

  it("uses Electron's native trash when it succeeds without touching the Linux fallback", async () => {
    const root = await makeTemp("octant-trash-native-");
    const target = join(root, "Octant-Nightly.AppImage");
    await writeFile(target, "image");
    const electronTrash = vi.fn(async () => undefined);
    const trash = createDesktopTrash(electronTrash, {
      platform: "linux",
      env: { XDG_DATA_HOME: join(root, "xdg-data") },
      home: root,
    });

    await trash(target);

    expect(electronTrash).toHaveBeenCalledExactlyOnceWith(target);
    await expect(lstat(join(root, "xdg-data", "Trash"))).rejects.toThrow();
    expect(await readFile(target, "utf8")).toBe("image");
  });

  it("rethrows Electron trash errors on non-Linux platforms without using the Linux fallback", async () => {
    const root = await makeTemp("octant-trash-darwin-");
    const target = join(root, "Octant Nightly.app");
    await writeFile(target, "bundle");
    const trash = createDesktopTrash(
      async () => {
        throw new Error("native trash refused");
      },
      {
        platform: "darwin",
        env: { XDG_DATA_HOME: join(root, "xdg-data") },
        home: root,
      },
    );

    await expect(trash(target)).rejects.toThrow("native trash refused");
    expect(await readFile(target, "utf8")).toBe("bundle");
  });

  it.runIf(process.platform === "linux")(
    "moves files and directories into FreeDesktop Trash on Linux when gio is unavailable",
    async () => {
      const root = await makeTemp("octant-trash-linux-");
      const xdgData = join(root, "xdg-data");
      const appFile = join(root, "apps", "Octant Nightly.AppImage");
      const dataFolder = join(root, "octant-nightly", "test-data");
      await mkdir(join(root, "apps"), { recursive: true });
      await mkdir(dataFolder, { recursive: true });
      await writeFile(appFile, "nightly-image-bytes");
      await writeFile(join(dataFolder, "state.json"), '{"ok":true}');

      const fixedDate = new Date(2026, 11, 19, 11, 22, 33);
      const trash = createDesktopTrash(
        async () => {
          throw new Error("Failed to move item");
        },
        {
          platform: "linux",
          env: { XDG_DATA_HOME: xdgData },
          home: root,
          now: () => fixedDate,
        },
      );

      await trash(appFile);
      await trash(dataFolder);

      await expect(lstat(appFile)).rejects.toThrow();
      await expect(lstat(dataFolder)).rejects.toThrow();

      const trashedApp = join(xdgData, "Trash", "files", "Octant Nightly.AppImage");
      const trashedAppInfo = join(xdgData, "Trash", "info", "Octant Nightly.AppImage.trashinfo");
      expect(await readFile(trashedApp, "utf8")).toBe("nightly-image-bytes");
      expect((await lstat(trashedAppInfo)).mode & 0o777).toBe(0o600);
      expect(await readFile(trashedAppInfo, "utf8")).toBe(
        `[Trash Info]\nPath=${encodeFreeDesktopTrashPath(appFile)}\nDeletionDate=2026-12-19T11:22:33\n`,
      );

      const trashedDirFile = join(xdgData, "Trash", "files", "test-data", "state.json");
      const trashedDirInfo = join(xdgData, "Trash", "info", "test-data.trashinfo");
      expect(await readFile(trashedDirFile, "utf8")).toBe('{"ok":true}');
      expect(await readFile(trashedDirInfo, "utf8")).toContain(
        `Path=${encodeFreeDesktopTrashPath(dataFolder)}`,
      );
      expect((await lstat(join(xdgData, "Trash"))).mode & 0o777).toBe(0o700);
      expect((await lstat(join(xdgData, "Trash", "files"))).mode & 0o777).toBe(0o700);
      expect((await lstat(join(xdgData, "Trash", "info"))).mode & 0o777).toBe(0o700);
    },
  );

  it.runIf(process.platform === "linux")(
    "preserves both native and fallback errors when neither trash path succeeds on Linux",
    async () => {
      const root = await makeTemp("octant-trash-aggregate-");
      const nativeError = new Error("gio unavailable");
      const trash = createDesktopTrash(
        async () => {
          throw nativeError;
        },
        {
          platform: "linux",
          env: { XDG_DATA_HOME: join(root, "xdg-data") },
          home: root,
        },
      );

      let caught: unknown;
      try {
        await trash(join(root, "missing-file"));
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(AggregateError);
      const aggregate = caught as AggregateError;
      expect(aggregate.errors).toHaveLength(2);
      expect(aggregate.errors[0]).toBe(nativeError);
    },
  );

  it.runIf(process.platform === "linux")(
    "accepts a 0775 user-owned XDG_DATA_HOME parent directory and a symlinked XDG_DATA_HOME holding a real Trash directory",
    async () => {
      const root = await makeTemp("octant-trash-umask-");
      const xdgData = join(root, "xdg-data");
      await mkdir(xdgData, { recursive: true });
      await chmod(xdgData, 0o775);
      const firstTarget = join(root, "Octant-Nightly.AppImage");
      await writeFile(firstTarget, "image");

      const moved = await moveToFreeDesktopTrash(firstTarget, {
        env: { XDG_DATA_HOME: xdgData },
        home: root,
      });
      expect(await readFile(moved.filePath, "utf8")).toBe("image");
      expect((await lstat(join(xdgData, "Trash"))).mode & 0o777).toBe(0o700);

      const linkedDataHome = join(root, "xdg-link");
      await symlink(xdgData, linkedDataHome);
      const secondTarget = join(root, "Second.AppImage");
      await writeFile(secondTarget, "second-image");
      const movedThroughLink = await moveToFreeDesktopTrash(secondTarget, {
        env: { XDG_DATA_HOME: linkedDataHome },
        home: root,
      });
      expect(await readFile(movedThroughLink.filePath, "utf8")).toBe("second-image");
    },
  );

  it.runIf(process.platform === "linux")(
    "allocates unique FreeDesktop Trash names without overwriting earlier trashed or orphan entries",
    async () => {
      const root = await makeTemp("octant-trash-collide-");
      const xdgData = join(root, "xdg-data");
      const orphanDir = join(xdgData, "Trash", "files");
      await mkdir(orphanDir, { recursive: true, mode: 0o700 });
      await chmod(join(xdgData, "Trash"), 0o700);
      await chmod(orphanDir, 0o700);
      await writeFile(join(orphanDir, "Octant-Nightly.AppImage"), "orphan-copy");

      const first = join(root, "a", "Octant-Nightly.AppImage");
      const second = join(root, "b", "Octant-Nightly.AppImage");
      await mkdir(join(root, "a"), { recursive: true });
      await mkdir(join(root, "b"), { recursive: true });
      await writeFile(first, "first-copy");
      await writeFile(second, "second-copy");

      const r1 = await moveToFreeDesktopTrash(first, {
        env: { XDG_DATA_HOME: xdgData },
        home: root,
      });
      const r2 = await moveToFreeDesktopTrash(second, {
        env: { XDG_DATA_HOME: xdgData },
        home: root,
      });

      expect(await readFile(join(orphanDir, "Octant-Nightly.AppImage"), "utf8")).toBe(
        "orphan-copy",
      );
      expect(r1.filePath).toMatch(/Octant-Nightly\.AppImage\.2$/);
      expect(r2.filePath).toMatch(/Octant-Nightly\.AppImage\.3$/);
      expect(await readFile(r1.filePath, "utf8")).toBe("first-copy");
      expect(await readFile(r2.filePath, "utf8")).toBe("second-copy");
      expect(await readFile(r1.infoPath, "utf8")).toContain(
        `Path=${encodeFreeDesktopTrashPath(first)}`,
      );
      expect(await readFile(r2.infoPath, "utf8")).toContain(
        `Path=${encodeFreeDesktopTrashPath(second)}`,
      );
    },
  );

  it.runIf(process.platform === "linux")(
    "moves a symlink target itself into Trash without touching the file it points to",
    async () => {
      const root = await makeTemp("octant-trash-symlink-target-");
      const xdgData = join(root, "xdg-data");
      const realFile = join(root, "real-file.txt");
      const linkPath = join(root, "link-to-real");
      await writeFile(realFile, "stay-intact");
      await symlink(realFile, linkPath);

      const moved = await moveToFreeDesktopTrash(linkPath, {
        env: { XDG_DATA_HOME: xdgData },
        home: root,
      });

      await expect(lstat(linkPath)).rejects.toThrow();
      expect((await lstat(moved.filePath)).isSymbolicLink()).toBe(true);
      expect(await readlink(moved.filePath)).toBe(realFile);
      expect(await readFile(realFile, "utf8")).toBe("stay-intact");
    },
  );

  it.runIf(process.platform === "linux")(
    "refuses symlinked, group-writable, world-writable, or foreign-owned Linux Trash directories without deleting the target",
    async () => {
      const root = await makeTemp("octant-trash-unsafe-");
      const target = join(root, "keep-me.AppImage");
      await writeFile(target, "intact");

      const linkedXdg = join(root, "linked-xdg");
      const realElsewhere = join(root, "elsewhere");
      await mkdir(linkedXdg, { recursive: true });
      await mkdir(realElsewhere, { recursive: true });
      await symlink(realElsewhere, join(linkedXdg, "Trash"));
      await expect(
        moveToFreeDesktopTrash(target, { env: { XDG_DATA_HOME: linkedXdg }, home: root }),
      ).rejects.toThrow(/non-directory/);
      expect(await readFile(target, "utf8")).toBe("intact");

      const writableXdg = join(root, "writable-xdg");
      await mkdir(join(writableXdg, "Trash"), { recursive: true });
      await chmod(join(writableXdg, "Trash"), 0o775);
      await expect(
        moveToFreeDesktopTrash(target, { env: { XDG_DATA_HOME: writableXdg }, home: root }),
      ).rejects.toThrow(/group- or world-writable/);
      expect(await readFile(target, "utf8")).toBe("intact");

      const worldWritableXdg = join(root, "world-writable-xdg");
      await mkdir(worldWritableXdg, { recursive: true });
      await chmod(worldWritableXdg, 0o777);
      await expect(
        moveToFreeDesktopTrash(target, { env: { XDG_DATA_HOME: worldWritableXdg }, home: root }),
      ).rejects.toThrow(/unsafe Linux data directory/);
      expect(await readFile(target, "utf8")).toBe("intact");

      const foreignXdg = join(root, "foreign-xdg");
      await expect(
        moveToFreeDesktopTrash(target, {
          env: { XDG_DATA_HOME: foreignXdg },
          home: root,
          uid: (process.getuid?.() ?? 1000) + 1,
        }),
      ).rejects.toThrow(/unsafe Linux data directory|not owned/);
      expect(await readFile(target, "utf8")).toBe("intact");
    },
  );

  it.runIf(process.platform === "linux")(
    "refuses trashing the Trash directory itself, its ancestors, or missing targets and leaves no orphan trashinfo on rename failure",
    async () => {
      const root = await makeTemp("octant-trash-refuse-");
      const xdgData = join(root, "xdg-data");
      const trashDir = join(xdgData, "Trash");
      await mkdir(trashDir, { recursive: true });

      await expect(
        moveToFreeDesktopTrash(trashDir, { env: { XDG_DATA_HOME: xdgData }, home: root }),
      ).rejects.toThrow(/itself/);
      await expect(
        moveToFreeDesktopTrash(xdgData, { env: { XDG_DATA_HOME: xdgData }, home: root }),
      ).rejects.toThrow(/itself/);
      await expect(
        moveToFreeDesktopTrash(join(root, "does-not-exist"), {
          env: { XDG_DATA_HOME: xdgData },
          home: root,
        }),
      ).rejects.toThrow();

      // Read-only parent directory fails rename cleanly and removes its freshly created .trashinfo.
      if (process.getuid?.() !== 0) {
        const lockedParent = join(root, "locked");
        const lockedFile = join(lockedParent, "Octant-Nightly.AppImage");
        await mkdir(lockedParent, { recursive: true });
        await writeFile(lockedFile, "protected");
        await chmod(lockedParent, 0o555);
        try {
          await expect(
            moveToFreeDesktopTrash(lockedFile, { env: { XDG_DATA_HOME: xdgData }, home: root }),
          ).rejects.toThrow();
          await expect(
            lstat(join(trashDir, "info", "Octant-Nightly.AppImage.trashinfo")),
          ).rejects.toThrow();
        } finally {
          await chmod(lockedParent, 0o700);
        }
        expect(await readFile(lockedFile, "utf8")).toBe("protected");
      }
    },
  );

  it.runIf(process.platform === "linux")(
    "refuses moving an item on a different filesystem into the home Trash without deleting it or leaving trashinfo",
    async () => {
      const shmStat = await stat("/dev/shm", { bigint: true }).catch(() => undefined);
      const tmpStat = await stat(tmpdir(), { bigint: true });
      if (shmStat === undefined || shmStat.dev === tmpStat.dev) return;

      const root = await makeTemp("octant-trash-xdev-home-");
      const xdgData = join(root, "xdg-data");
      const foreignRoot = await makeTemp("octant-trash-xdev-src-", "/dev/shm");
      const foreignFile = join(foreignRoot, "Octant-Nightly.AppImage");
      await writeFile(foreignFile, "cross-volume");

      await expect(
        moveToFreeDesktopTrash(foreignFile, { env: { XDG_DATA_HOME: xdgData }, home: root }),
      ).rejects.toThrow(/different filesystem/);
      expect(await readFile(foreignFile, "utf8")).toBe("cross-volume");
      await expect(
        lstat(join(xdgData, "Trash", "info", "Octant-Nightly.AppImage.trashinfo")),
      ).rejects.toThrow();
    },
  );
});
