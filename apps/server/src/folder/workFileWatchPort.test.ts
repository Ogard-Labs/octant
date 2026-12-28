import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { codeCheckoutMetadata, liveWorkFileWatchPort } from "./workFileWatchPort";

describe.runIf(process.platform === "darwin" || process.platform === "linux")(
  "codeCheckoutMetadata",
  () => {
    it("skips root Git administration but includes ignored files and nested submodule edits", async () => {
      const root = await realpath(await mkdtemp(join(tmpdir(), "octant-quiet-code-")));
      const { signal } = new AbortController();
      const capture = async () => {
        const result = await codeCheckoutMetadata([root], signal);
        if (result === undefined) throw new Error("Expected complete checkout metadata");
        return result;
      };
      try {
        await mkdir(join(root, ".git", "modules", "lib"), { recursive: true });
        await mkdir(join(root, "lib"));
        await writeFile(join(root, ".gitignore"), "cache.log\n");
        await writeFile(join(root, "cache.log"), "one");
        await writeFile(join(root, ".gitmodules"), '[submodule "lib"]\n\tpath = lib\n');
        await writeFile(join(root, "lib", ".git"), "gitdir: ../.git/modules/lib\n");
        await writeFile(join(root, "lib", "index.ts"), "initial");
        const before = await capture();
        const workBefore = await liveWorkFileWatchPort.snapshot?.([root], signal);
        expect(workBefore).toBeDefined();
        await writeFile(join(root, ".git", "index.lock"), "refresh");
        expect(await capture()).toBe(before);
        expect(await liveWorkFileWatchPort.snapshot?.([root], signal)).not.toBe(workBefore);
        await writeFile(join(root, "cache.log"), "one more");
        const ignoredEdit = await capture();
        expect(ignoredEdit).not.toBe(before);
        await writeFile(join(root, "lib", "index.ts"), "new contents");
        const submoduleEdit = await capture();
        expect(submoduleEdit).not.toBe(ignoredEdit);
        await writeFile(join(root, "lib", ".git"), "gitdir: ../.git/modules/other\n");
        expect(await capture()).not.toBe(submoduleEdit);
        await symlink("lib", join(root, "alias"));
        expect(await codeCheckoutMetadata([root], signal)).toBeUndefined();
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });

    it("skips a root worktree pointer and requires every root to be observed", async () => {
      const root = await realpath(await mkdtemp(join(tmpdir(), "octant-quiet-worktree-")));
      const { signal } = new AbortController();
      try {
        await writeFile(join(root, ".git"), "gitdir: ../project/.git/worktrees/one\n");
        const before = await codeCheckoutMetadata([root], signal);
        expect(before).toBeDefined();
        await writeFile(join(root, ".git"), "gitdir: ../project/.git/worktrees/second\n");
        expect(await codeCheckoutMetadata([root], signal)).toBe(before);
        expect(await codeCheckoutMetadata([root, join(root, "gone")], signal)).toBeUndefined();
        expect(await codeCheckoutMetadata([], signal)).toBeUndefined();
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });
  },
);
