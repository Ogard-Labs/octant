import { mkdir, mkdtemp, realpath, symlink, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeThreadWorkingDirectory } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  resolveBoundThreadWorkingDirectory,
  resolveThreadWorkingDirectory,
  threadWorkingDirectoryCurrent,
} from "./threadWorkingDirectoryAuthority";

describe("thread working-directory authority", () => {
  it("refuses a bound folder an agent replaced with a link, rather than following it", async () => {
    const parent = await realpath(await mkdtemp(join(tmpdir(), "octant-bound-root-")));
    try {
      const root = join(parent, "2026-12-09-plan-1a2b3c4d");
      const home = join(parent, "home");
      await mkdir(root);
      await mkdir(home);
      await expect(
        resolveBoundThreadWorkingDirectory(root, decodeThreadWorkingDirectory(".")),
      ).resolves.toBe(root);
      await rm(root, { recursive: true });
      await symlink(home, root);
      await expect(
        resolveBoundThreadWorkingDirectory(root, decodeThreadWorkingDirectory(".")),
      ).rejects.toThrow("unavailable");
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("invalidates a selected directory when it disappears or is replaced", async () => {
    const parent = await realpath(await mkdtemp(join(tmpdir(), "octant-folder-proof-")));
    try {
      const root = join(parent, "root");
      await mkdir(root);
      const current = threadWorkingDirectoryCurrent(root, root);
      expect(current()).toBe(true);
      await rename(root, join(parent, "previous"));
      expect(current()).toBe(false);
      await mkdir(root);
      expect(current()).toBe(false);
    } finally {
      await rm(parent, { recursive: true, force: true });
    }
  });
  it("resolves the root and one existing nested directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-cwd-"));
    await mkdir(join(root, "packages", "app"), { recursive: true });

    await expect(
      resolveThreadWorkingDirectory(root, decodeThreadWorkingDirectory(".")),
    ).resolves.toBe(await realpath(root));
    await expect(
      resolveThreadWorkingDirectory(root, decodeThreadWorkingDirectory("packages/app")),
    ).resolves.toBe(await realpath(join(root, "packages", "app")));
  });

  it("rejects missing directories and symlink escapes", async () => {
    const parent = await mkdtemp(join(tmpdir(), "octant-cwd-"));
    const root = join(parent, "root");
    const outside = join(parent, "outside");
    await mkdir(root);
    await mkdir(outside);
    await symlink(outside, join(root, "escape"), "dir");

    await expect(
      resolveThreadWorkingDirectory(root, decodeThreadWorkingDirectory("missing")),
    ).rejects.toThrow("unavailable");
    await expect(
      resolveThreadWorkingDirectory(root, decodeThreadWorkingDirectory("escape")),
    ).rejects.toThrow("escapes");
  });
});
