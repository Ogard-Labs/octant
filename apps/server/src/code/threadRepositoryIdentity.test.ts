import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { decodeBindingRevisionId, decodeProjectId } from "@octant/contracts";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createManagedWorktreeNodePorts } from "./managedWorktreeNodePorts";
import {
  deriveExistingWorktreeCheckoutId,
  type RepositoryIdentityObservation,
} from "./repositoryIdentity";
import {
  observeThreadRepository,
  threadRepositoryIdentityMatches,
} from "./threadRepositoryIdentity";

const binding = {
  projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
  bindingRevisionId: decodeBindingRevisionId("10000000-0000-4000-8000-000000000002"),
};
const { repository } = createManagedWorktreeNodePorts();
const signal = new AbortController().signal;
const execute = promisify(execFile);

async function workspace() {
  const path = await mkdtemp(join(tmpdir(), "octant-thread-repository-"));
  onTestFinished(() => rm(path, { recursive: true, force: true }));
  return realpath(path);
}

async function git(cwd: string, ...args: string[]) {
  const result = await execute("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: devNull },
  });
  return result.stdout.trim();
}

async function createRepository(parent: string, name: string) {
  const root = join(parent, name);
  await mkdir(root);
  await git(root, "init", "-b", "main");
  await git(
    root,
    "-c",
    "user.name=Octant Test",
    "-c",
    "user.email=test@octant.local",
    "commit",
    "--allow-empty",
    "-m",
    name,
  );
  return root;
}

describe("thread repository identity", () => {
  it("observes only selected A and B and leaves C outside the thread", async () => {
    const parent = await workspace();
    const a = await createRepository(parent, "A");
    const b = await createRepository(parent, "B");
    const c = await createRepository(a, "C");
    await writeFile(join(a, "more.code-workspace"), JSON.stringify({ folders: [{ path: c }] }));
    await git(b, "checkout", "--detach");
    const observe = vi.fn(repository.observe);
    const input = { ...binding, repository: { observe }, signal };
    const first = await observeThreadRepository({ ...input, canonicalRoot: a });
    const second = await observeThreadRepository({ ...input, canonicalRoot: b });
    expect(observe.mock.calls).toEqual([
      [a, signal, "selected-root"],
      [b, signal, "selected-root"],
    ]);
    assert.ok(first && second);
    for (const identity of [first, second]) {
      const { canonicalRoot, repositoryId } = identity;
      const folder = await lstat(canonicalRoot, { bigint: true });
      expect(identity).toMatchObject({
        device: String(folder.dev),
        inode: String(folder.ino),
        checkoutId: deriveExistingWorktreeCheckoutId({ ...binding, repositoryId, canonicalRoot }),
      });
    }
    const oid = await git(a, "rev-parse", "HEAD");
    expect(first).toMatchObject({ canonicalRoot: a, head: { kind: "branch", name: "main", oid } });
    expect(second).toMatchObject({
      canonicalRoot: b,
      head: { kind: "detached", oid: await git(b, "rev-parse", "HEAD") },
    });
    expect(first.repositoryId).not.toBe(second.repositoryId);
    expect(first.checkoutId).not.toBe(second.checkoutId);
    expect(threadRepositoryIdentityMatches(first, second)).toBe(false);
    await git(a, "checkout", "--detach");
    const moved = await observeThreadRepository({ ...input, canonicalRoot: a });
    expect(moved?.head).toEqual({ kind: "detached", oid });
    expect(threadRepositoryIdentityMatches(first, moved)).toBe(true);
    expect(threadRepositoryIdentityMatches(first, undefined)).toBe(false);
    for (const change of [
      { canonicalRoot: b },
      { device: "different" },
      { inode: "different" },
      { checkoutId: second.checkoutId },
      { repositoryId: second.repositoryId },
    ]) {
      expect(threadRepositoryIdentityMatches({ ...first, ...change }, moved)).toBe(false);
    }
  });

  it("does not probe plain folders, aliases, missing paths or linked worktrees", async () => {
    const parent = await workspace();
    const root = await createRepository(parent, "A");
    const child = join(root, "child");
    const alias = join(parent, "alias");
    const linked = join(parent, "linked");
    const redirected = join(parent, "redirected");
    const missing = join(parent, "missing");
    await mkdir(child);
    await symlink(root, alias, "junction");
    await mkdir(redirected);
    await symlink(join(root, ".git"), join(redirected, ".git"), "junction");
    await git(root, "worktree", "add", "--detach", linked, "HEAD");
    const observe = vi.fn(repository.observe);
    const input = { ...binding, repository: { observe }, signal };
    for (const canonicalRoot of [parent, child, alias, linked, redirected, missing, `${root}/.`]) {
      await expect(observeThreadRepository({ ...input, canonicalRoot })).resolves.toBeUndefined();
    }
    await writeFile(join(root, ".git", "commondir"), join(parent, ".git"));
    await expect(
      observeThreadRepository({ ...input, canonicalRoot: root }),
    ).resolves.toBeUndefined();
    expect(observe).not.toHaveBeenCalled();
    await expect(lstat(join(parent, ".git"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(lstat(missing)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it.each([".", ".git", ".git/objects"])(
    "rejects replacement of %s during observation and invalidates the prior identity",
    async (path) => {
      const parent = await workspace();
      const canonicalRoot = await createRepository(parent, "A");
      const input = { ...binding, canonicalRoot, repository, signal };
      const original = await observeThreadRepository(input);
      assert.ok(original);
      const observe = async (root: string, currentSignal: AbortSignal) => {
        const observation = await repository.observe(root, currentSignal);
        const target = join(root, path);
        const saved = join(parent, "saved");
        await rename(target, saved);
        if (path === ".") {
          // Preserve Git's entire identity while replacing the selected folder.
          await mkdir(root);
          await rename(join(saved, ".git"), join(root, ".git"));
        } else {
          await cp(saved, target, { recursive: true });
        }
        return observation;
      };
      await expect(
        observeThreadRepository({ ...input, repository: { observe } }),
      ).resolves.toBeUndefined();
      const probe = vi.fn(repository.observe);
      await expect(
        observeThreadRepository({
          ...input,
          repository: { observe: probe },
          expected: original,
        }),
      ).resolves.toBeUndefined();
      expect(probe).not.toHaveBeenCalled();
      const replaced = await observeThreadRepository(input);
      assert.ok(replaced);
      expect(threadRepositoryIdentityMatches(original, replaced)).toBe(false);
      if (path === ".") expect(replaced.checkoutId).toBe(original.checkoutId);
      else expect(replaced.repositoryId).not.toBe(original.repositoryId);
    },
  );

  it("refuses mismatched, locked, prunable and failed observations", async () => {
    const parent = await workspace();
    const canonicalRoot = await createRepository(parent, "A");
    const current = await repository.observe(canonicalRoot, signal);
    assert.ok(current.status === "available");
    const { checkout } = current;
    const refused: ReadonlyArray<RepositoryIdentityObservation> = [
      { ...current, repositoryRoot: parent },
      { ...current, commonDirectory: parent },
      { ...current, objectDirectory: parent },
      { ...current, checkout: { ...checkout, canonicalPath: parent } },
      { ...current, checkout: { ...checkout, reportedPath: parent } },
      { ...current, checkout: { ...checkout, locked: "in use" } },
      { ...current, checkout: { ...checkout, prunable: true } },
      { ...current, checkout: { ...checkout, branch: "refs/tags/tag" } },
      { ...current, checkout: { ...checkout, detached: true } },
      { ...current, checkout: { ...checkout, head: "invalid" } },
      { ...current, repositoryId: "repo_invalid" },
      { status: "ineligible", reason: "bare" },
      { status: "ineligible", reason: "submodule" },
      { status: "unavailable", reason: "not-repository" },
      { status: "failed" },
    ];
    for (const result of refused) {
      const observe = async () => result;
      await expect(
        observeThreadRepository({ ...binding, canonicalRoot, repository: { observe }, signal }),
      ).resolves.toBeUndefined();
    }
  });

  it("refuses early cancellation, late cancellation and observer errors", async () => {
    const canonicalRoot = await createRepository(await workspace(), "A");
    const controller = new AbortController();
    const observe = vi.fn(async (root: string, currentSignal: AbortSignal) => {
      const result = await repository.observe(root, currentSignal);
      controller.abort();
      return result;
    });
    const input = { ...binding, canonicalRoot, repository: { observe } };
    await expect(
      observeThreadRepository({ ...input, signal: AbortSignal.abort() }),
    ).resolves.toBeUndefined();
    expect(observe).not.toHaveBeenCalled();
    await expect(
      observeThreadRepository({ ...input, signal: controller.signal }),
    ).resolves.toBeUndefined();
    expect(observe).toHaveBeenCalledWith(canonicalRoot, controller.signal, "selected-root");
    observe.mockRejectedValueOnce(new Error("observation failed"));
    await expect(observeThreadRepository({ ...input, signal })).resolves.toBeUndefined();
  });
});
