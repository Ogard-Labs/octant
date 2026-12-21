import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import { decodeBindingRevisionId, decodeProjectId } from "@octant/contracts";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import * as hostGitReads from "./hostGitReads";
import { createManagedWorktreeNodePorts } from "./managedWorktreeNodePorts";
import {
  deriveExistingWorktreeCheckoutId,
  type RepositoryIdentityObservation,
} from "./repositoryIdentity";
import {
  observeThreadFolder,
  observeThreadRepository,
  selectedRootCurrent,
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

async function linkedWorkspace() {
  const parent = await workspace();
  const mainRoot = await createRepository(parent, "main repository");
  const main = await observeThreadRepository({
    ...binding,
    canonicalRoot: mainRoot,
    repository,
    signal,
  });
  assert.ok(main);
  const canonicalRoot = join(parent, "linked");
  await git(mainRoot, "worktree", "add", "-b", "topic", canonicalRoot, "HEAD");
  const admin = join(mainRoot, ".git", "worktrees", "linked");
  const observe = vi.fn(repository.observe);
  const input = { ...binding, canonicalRoot, candidates: [main], repository: { observe }, signal };
  return { parent, main, mainRoot, admin, observe, input };
}

describe("thread repository identity", () => {
  it("recognizes only the same physical folder outside Git", async () => {
    const parent = await workspace();
    const root = join(parent, "drafts");
    const alias = join(parent, "alias");
    await mkdir(root);
    const selected = observeThreadFolder(binding, root);
    assert.ok(selected);
    expect(selected).toMatchObject({ plainFolder: true, head: { kind: "none" } });
    expect(selectedRootCurrent(selected)).toBe(true);
    expect(threadRepositoryIdentityMatches(selected, observeThreadFolder(binding, root))).toBe(
      true,
    );
    await symlink(root, alias, "junction");
    expect(observeThreadFolder(binding, alias)).toBeUndefined();
    await rename(root, join(parent, "previous"));
    await mkdir(root);
    expect(selectedRootCurrent(selected)).toBe(false);
    expect(threadRepositoryIdentityMatches(selected, observeThreadFolder(binding, root))).toBe(
      false,
    );
  });

  it.each(["checkout", "linked", "bare"])(
    "stops at a %s repository in an ancestor",
    async (kind) => {
      const parent = await workspace();
      const root = join(parent, "nested");
      await mkdir(root);
      const selected = observeThreadFolder(binding, root);
      assert.ok(selected);
      if (kind === "bare") {
        await writeFile(join(parent, "HEAD"), "ref: refs/heads/main");
        await mkdir(join(parent, "objects"));
      } else if (kind === "linked") {
        await writeFile(join(parent, ".git"), "gitdir: /elsewhere");
      } else {
        await mkdir(join(parent, ".git"));
      }
      expect(selectedRootCurrent(selected)).toBe(false);
      expect(observeThreadFolder(binding, root)).toBeUndefined();
    },
  );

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

describe.runIf(process.platform === "darwin" || process.platform === "linux")(
  "selected linked worktree identity",
  () => {
    it("observes the linked HEAD and a distinct checkout through the main root", async () => {
      const { main, mainRoot, input, observe } = await linkedWorkspace();
      const { canonicalRoot } = input;
      const linked = await observeThreadRepository(input);
      assert.ok(linked);
      expect(observe.mock.calls).toEqual([[mainRoot, signal, "selected-root"]]);
      expect(linked).toMatchObject({
        canonicalRoot,
        repositoryId: main.repositoryId,
        checkoutId: deriveExistingWorktreeCheckoutId({
          ...binding,
          canonicalRoot,
          repositoryId: main.repositoryId,
        }),
        worktreeOf: main.checkoutId,
        head: { kind: "branch", name: "topic", oid: await git(canonicalRoot, "rev-parse", "HEAD") },
      });
      expect(linked.checkoutId).not.toBe(main.checkoutId);
      expect(selectedRootCurrent(linked, [main, linked])).toBe(true);
      expect(selectedRootCurrent(linked)).toBe(false);
      expect(selectedRootCurrent(main)).toBe(true);
      await git(canonicalRoot, "checkout", "--detach");
      const moved = await observeThreadRepository({ ...input, expected: linked });
      expect(moved?.head).toEqual({
        kind: "detached",
        oid: await git(mainRoot, "rev-parse", "HEAD"),
      });
      expect(threadRepositoryIdentityMatches(linked, moved)).toBe(true);
      const wrongParent = { ...linked, worktreeOf: linked.checkoutId };
      expect(threadRepositoryIdentityMatches(wrongParent, moved)).toBe(false);
      expect(selectedRootCurrent(wrongParent, [main])).toBe(false);
      observe.mockClear();
      await expect(
        observeThreadRepository({ ...input, expected: wrongParent }),
      ).resolves.toBeUndefined();
      await expect(
        observeThreadRepository({ ...input, candidates: [linked], expected: linked }),
      ).resolves.toBeUndefined();
      expect(observe).not.toHaveBeenCalled();
    });

    it("requires a single usable registration from Git at the attached main root", async () => {
      const { mainRoot, input } = await linkedWorkspace();
      const inventory = vi.spyOn(hostGitReads, "runHostGit");
      onTestFinished(() => inventory.mockRestore());
      const oid = await git(mainRoot, "rev-parse", "HEAD");
      const entry = `worktree ${input.canonicalRoot}\0HEAD ${oid}\0branch refs/heads/topic\0`;
      for (const stdout of [
        `worktree ${mainRoot}\0HEAD ${oid}\0branch refs/heads/main\0\0`,
        `${entry}\0${entry}\0`,
        `${entry}prunable\0\0`,
        `${entry}locked\0\0`,
        `${entry.replace(oid, "0".repeat(40))}\0`,
      ]) {
        inventory.mockResolvedValueOnce({ exitCode: 0, stdout, stderr: "" });
        await expect(observeThreadRepository(input)).resolves.toBeUndefined();
        expect(inventory).toHaveBeenLastCalledWith(
          ["-C", mainRoot, "worktree", "list", "--porcelain", "-z"],
          signal,
        );
      }
    });

    it("rejects unrelated, linked, stale and differently bound parents before Git", async () => {
      const { main, input, parent, observe } = await linkedWorkspace();
      const other = await observeThreadRepository({
        ...binding,
        canonicalRoot: await createRepository(parent, "other"),
        repository,
        signal,
      });
      assert.ok(other);
      for (const candidates of [
        [other],
        [main, main],
        [{ ...main, worktreeOf: other.checkoutId }],
        [{ ...main, checkoutId: other.checkoutId }],
        [{ ...main, repositoryId: other.repositoryId }],
        [{ ...main, inode: "0" }],
      ]) {
        await expect(observeThreadRepository({ ...input, candidates })).resolves.toBeUndefined();
      }
      await expect(
        observeThreadRepository({
          ...input,
          bindingRevisionId: decodeBindingRevisionId("10000000-0000-4000-8000-000000000003"),
        }),
      ).resolves.toBeUndefined();
      expect(observe).not.toHaveBeenCalled();
    });

    it("rechecks the reciprocal pointers and lock before Git and file access", async () => {
      const { main, mainRoot, admin, input, observe } = await linkedWorkspace();
      const marker = join(input.canonicalRoot, ".git");
      await writeFile(marker, `gitdir: ${relative(input.canonicalRoot, admin)}\n`);
      const linked = await observeThreadRepository(input);
      assert.ok(linked);
      observe.mockClear();
      for (const [path, value] of [
        [marker, `gitdir: ${join(mainRoot, ".git", "modules", "linked")}\n`],
        [marker, `gitdir: ${admin}/other/..\n`],
        [marker, `gitdir: ${admin}\ngitdir: ${admin}\n`],
        [marker, `gitdir: ${admin}\0\n`],
        [marker, "x".repeat(4097)],
        [join(admin, "gitdir"), join(mainRoot, ".git")],
        [join(admin, "commondir"), "../..//../.git"],
        [join(admin, "commondir"), mainRoot],
      ] as const) {
        const prior = await readFile(path);
        await writeFile(path, value);
        expect(selectedRootCurrent(linked, [main])).toBe(false);
        await expect(observeThreadRepository(input)).resolves.toBeUndefined();
        await writeFile(path, prior);
      }
      expect(selectedRootCurrent(linked, [main])).toBe(true);
      await git(mainRoot, "worktree", "lock", input.canonicalRoot);
      expect(selectedRootCurrent(linked, [main])).toBe(false);
      await expect(observeThreadRepository(input)).resolves.toBeUndefined();
      expect(observe).not.toHaveBeenCalled();
    });

    it("rejects symlinks to the original worktree metadata", async () => {
      const { main, mainRoot, admin, input, observe } = await linkedWorkspace();
      const linked = await observeThreadRepository(input);
      assert.ok(linked);
      observe.mockClear();
      for (const path of [
        join(input.canonicalRoot, ".git"),
        join(admin, "gitdir"),
        join(admin, "commondir"),
        join(admin, "HEAD"),
        admin,
        join(mainRoot, ".git", "worktrees"),
        join(mainRoot, ".git", "objects"),
        join(mainRoot, ".git"),
      ]) {
        const saved = `${path}-saved`;
        await rename(path, saved);
        await symlink(saved, path);
        expect(selectedRootCurrent(linked, [main])).toBe(false);
        await expect(observeThreadRepository(input)).resolves.toBeUndefined();
        await rm(path);
        await rename(saved, path);
      }
      expect(observe).not.toHaveBeenCalled();
      expect(selectedRootCurrent(linked, [main])).toBe(true);
    });

    it.each(["main", "linked"])("rejects replacement of the %s folder", async (which) => {
      const { main, mainRoot, input, observe, parent } = await linkedWorkspace();
      const linked = await observeThreadRepository(input);
      assert.ok(linked);
      observe.mockClear();
      const target = which === "main" ? mainRoot : input.canonicalRoot;
      const saved = join(parent, "saved");
      await rename(target, saved);
      await mkdir(target);
      await rename(join(saved, ".git"), join(target, ".git"));
      expect(selectedRootCurrent(linked, [main])).toBe(false);
      await expect(
        observeThreadRepository({ ...input, expected: linked }),
      ).resolves.toBeUndefined();
      expect(observe).not.toHaveBeenCalled();
    });

    it("invalidates an otherwise unchanged registration replaced during observation", async () => {
      const { admin, input, observe, parent } = await linkedWorkspace();
      observe.mockImplementationOnce(async (...args) => {
        const result = await repository.observe(...args);
        const saved = join(parent, "old-admin");
        await rename(admin, saved);
        await cp(saved, admin, { recursive: true });
        return result;
      });
      await expect(observeThreadRepository(input)).resolves.toBeUndefined();
    });
  },
);
