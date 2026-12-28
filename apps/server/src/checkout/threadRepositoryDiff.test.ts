import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, statSync, writeFileSync } from "node:fs";
import { mkdir, readFile, realpath, rename, symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createGitCommandEnvironment } from "../gitEnvironmentPort";
import * as confinement from "../process/seatbeltProfile";
import { applyProtectedFilesChoice, currentProtectedFilesChoice } from "../process/secretGuard";
import { createGitCheckout } from "./gitCheckoutFixture.test-support";
import { DEFAULT_MAX_GIT_DIFF_BYTES } from "./gitObservationPort";
import {
  readThreadRepositoryDiff,
  threadRepositoryDiffDigest,
  updateThreadRepositoryIndex,
} from "./threadRepositoryDiff";

const execute = promisify(execFile);
const signal = new AbortController().signal;
const current = () => true;
const unavailable = { status: "unavailable" };

async function checkout() {
  const fixture = await createGitCheckout({ "note.txt": "original\n" }, { tracked: ["note.txt"] });
  onTestFinished(fixture.remove);
  const root = await realpath(fixture.root);
  const git = async (...args: string[]) => {
    const result = await execute("git", ["-C", root, ...args], {
      env: createGitCommandEnvironment(process.env),
    });
    return result.stdout.trim();
  };
  const commit = () =>
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "Base");
  return { root, git, commit, note: join(root, "note.txt") };
}

async function review(root: string, scope: "staged" | "unstaged") {
  const changes = await readThreadRepositoryDiff(root, scope, signal, current);
  assert.equal(changes.status, "ready");
  return threadRepositoryDiffDigest(scope, changes);
}

function inspectLaunch(inspect: (input: confinement.ProcessConfinementPrepareInput) => void) {
  const factory = confinement.makeProcessConfinementLive;
  const spy = vi.spyOn(confinement, "makeProcessConfinementLive").mockImplementation((options) => {
    const sandbox = factory(options);
    return {
      prepare(input) {
        const launch = sandbox.prepare(input);
        inspect(input);
        return launch;
      },
    };
  });
  onTestFinished(() => spy.mockRestore());
}

it("binds the digest to the direction, ordered paths and exact patch bytes", () => {
  const changes = {
    status: "ready",
    paths: ["one", "two"],
    diff: { text: "Δ\n", byteLength: 3, truncated: false },
  } as const;
  const digest = threadRepositoryDiffDigest("staged", changes);
  expect(digest).toMatch(/^[a-f0-9]{64}$/);
  expect(threadRepositoryDiffDigest("unstaged", changes)).not.toBe(digest);
  expect(threadRepositoryDiffDigest("staged", { ...changes, paths: ["two", "one"] })).not.toBe(
    digest,
  );
  expect(
    threadRepositoryDiffDigest("staged", { ...changes, diff: { ...changes.diff, text: "Ω\n" } }),
  ).not.toBe(digest);
});

it("refuses aborted requests, expired grants and protected roots before launch", async () => {
  const { root } = await checkout();
  const sandbox = vi.spyOn(confinement, "makeProcessConfinementLive");
  onTestFinished(() => sandbox.mockRestore());
  expect(await readThreadRepositoryDiff(root, "staged", AbortSignal.abort(), current)).toEqual(
    unavailable,
  );
  const expired = await readThreadRepositoryDiff(root, "unstaged", signal, () => false);
  expect(expired).toEqual(unavailable);
  const digest = "0".repeat(64);
  expect(
    await updateThreadRepositoryIndex(root, "staged", digest, AbortSignal.abort(), current),
  ).toBe(false);
  expect(await updateThreadRepositoryIndex(root, "staged", digest, signal, () => false)).toBe(
    false,
  );
  const previous = currentProtectedFilesChoice();
  try {
    applyProtectedFilesChoice({ ...previous, added: [...previous.added, join(root, "future")] });
    expect(await readThreadRepositoryDiff(root, "staged", signal, current)).toEqual(unavailable);
    expect(await updateThreadRepositoryIndex(root, "staged", digest, signal, current)).toBe(false);
    expect(sandbox).not.toHaveBeenCalled();
  } finally {
    applyProtectedFilesChoice(previous);
  }
});

describe.skipIf(
  (process.platform !== "linux" && process.platform !== "darwin") ||
    (process.platform === "linux" &&
      !existsSync("/usr/bin/bwrap") &&
      process.env["OCTANT_REQUIRE_LINUX_ISOLATION"] !== "1") ||
    (process.platform === "darwin" && !existsSync("/usr/bin/sandbox-exec")),
)("live confined thread repository diff", () => {
  it("never falls back to host Git when confinement refuses a launch", async () => {
    const { root } = await checkout();
    const factory = vi.spyOn(confinement, "makeProcessConfinementLive").mockReturnValue({
      prepare: () => {
        throw new Error("Confinement unavailable");
      },
    });
    onTestFinished(() => factory.mockRestore());
    expect(await readThreadRepositoryDiff(root, "staged", signal, current)).toEqual(unavailable);
    expect(await updateThreadRepositoryIndex(root, "staged", "0".repeat(64), signal, current)).toBe(
      false,
    );
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it("stops after the configuration read when the grant expires", async () => {
    const { root } = await checkout();
    const sandbox = confinement.makeProcessConfinementLive();
    let active = true;
    const prepare = vi.fn((input: confinement.ProcessConfinementPrepareInput) => {
      const launch = sandbox.prepare(input);
      queueMicrotask(() => {
        active = false;
      });
      return launch;
    });
    const factory = vi
      .spyOn(confinement, "makeProcessConfinementLive")
      .mockReturnValue({ prepare });
    onTestFinished(() => factory.mockRestore());
    const result = await readThreadRepositoryDiff(root, "staged", signal, () => active);
    expect(result).toEqual(unavailable);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        boundRoot: root,
        args: expect.arrayContaining(["config", "--no-includes", "--name-only"]),
        writeBoundRoot: false,
        networkEgress: "none",
        allowFileReadStar: false,
        allowProcessExec: false,
        allowProcessFork: false,
      }),
    );
  });

  it("separates staged and unstaged edits and preserves exact names and index bytes", async () => {
    const { root, git, commit, note } = await checkout();
    await commit();
    const name = "two\tlines\nø.txt";
    await writeFile(note, "in index\n");
    await writeFile(join(root, name), "another\n");
    await git("add", "--", "note.txt", name);
    await writeFile(note, "working copy\n");
    await writeFile(join(root, "untracked"), "excluded\n");
    const index = await readFile(join(root, ".git/index"));

    const staged = await readThreadRepositoryDiff(root, "staged", signal, current);
    assert.equal(staged.status, "ready");
    expect(staged.paths).toEqual(["note.txt", name]);
    expect(staged.diff.text).toContain("-original\n+in index");
    expect(staged.diff.text).not.toContain("working copy");
    expect(staged.diff.text).toMatch(/index [a-f0-9]{40,64}\.\.[a-f0-9]{40,64}/);
    const unstaged = await readThreadRepositoryDiff(root, "unstaged", signal, current);
    assert.equal(unstaged.status, "ready");
    expect(unstaged.paths).toEqual(["note.txt"]);
    expect(unstaged.diff.text).toContain("-in index\n+working copy");
    expect(unstaged.diff).toMatchObject({
      byteLength: Buffer.byteLength(unstaged.diff.text),
      truncated: false,
    });
    expect(await readFile(join(root, ".git/index"))).toEqual(index);
    expect(existsSync(join(root, ".git/index.lock"))).toBe(false);
  });

  it("bounds the patch on a UTF-8 boundary and refuses malformed text", async () => {
    const { root, note } = await checkout();
    await writeFile(note, "🧭".repeat(80_000));
    const result = await readThreadRepositoryDiff(root, "unstaged", signal, current);
    assert.equal(result.status, "ready");
    expect(result.paths).toEqual(["note.txt"]);
    expect(result.diff.truncated).toBe(true);
    expect(result.diff.byteLength).toBeLessThanOrEqual(DEFAULT_MAX_GIT_DIFF_BYTES);
    expect(result.diff.byteLength).toBeGreaterThan(DEFAULT_MAX_GIT_DIFF_BYTES - 4);
    expect(result.diff.byteLength).toBe(Buffer.byteLength(result.diff.text));
    expect(result.diff.text).not.toContain("\uFFFD");
    const digest = threadRepositoryDiffDigest("unstaged", result);
    expect(await updateThreadRepositoryIndex(root, "unstaged", digest, signal, current)).toBe(
      false,
    );
    await writeFile(note, Buffer.from([0xff, 0x0a]));
    expect(await readThreadRepositoryDiff(root, "unstaged", signal, current)).toEqual(unavailable);
    expect(await updateThreadRepositoryIndex(root, "unstaged", digest, signal, current)).toBe(
      false,
    );
  });

  it("stages reviewed edits and unstages without changing newer files", async () => {
    const { root, git, commit, note } = await checkout();
    const name = ":(glob)*\tø.txt";
    const unusual = join(root, name);
    await writeFile(unusual, "before\n");
    await git("--literal-pathspecs", "add", "--", name);
    await commit();
    const head = await git("rev-parse", "HEAD");
    await writeFile(note, "already staged\n");
    await git("add", "--", "note.txt");
    await unlink(unusual);
    await writeFile(note, "reviewed  \ncontent\n");
    await writeFile(join(root, "untracked.txt"), "stay out\n");
    await git("config", "apply.whitespace", "fix");
    const hook = join(root, ".git/hooks/post-index-change");
    await writeFile(hook, "#!/bin/sh\ntouch hook-ran\n", { mode: 0o755 });
    const digest = await review(root, "unstaged");
    const launches: confinement.ProcessConfinementPrepareInput[] = [];
    inspectLaunch((input) => launches.push(input));
    expect(await updateThreadRepositoryIndex(root, "unstaged", digest, signal, current)).toBe(true);
    expect(await git("show", ":note.txt")).toBe("reviewed  \ncontent");
    expect(await git("ls-files")).toBe("note.txt");
    expect(await updateThreadRepositoryIndex(root, "unstaged", digest, signal, current)).toBe(
      false,
    );

    const staged = await review(root, "staged");
    await writeFile(note, "later working copy\n");
    expect(await updateThreadRepositoryIndex(root, "staged", staged, signal, current)).toBe(true);
    expect(await git("diff", "--cached")).toBe("");
    expect(await git("rev-parse", "HEAD")).toBe(head);
    expect(await readFile(note, "utf8")).toBe("later working copy\n");
    expect(existsSync(unusual)).toBe(false);
    expect(existsSync(join(root, "hook-ran"))).toBe(false);
    expect(existsSync(join(root, ".git/index.lock"))).toBe(false);
    const writes = launches.filter(({ args }) => args.includes("apply"));
    expect(writes).toHaveLength(2);
    expect(writes[0]?.args).not.toContain("--reverse");
    expect(writes[1]?.args).toContain("--reverse");
    for (const launch of launches) {
      expect(launch).toMatchObject({
        boundRoot: root,
        writeBoundRoot: false,
        networkEgress: "none",
        allowProcessExec: false,
        allowProcessFork: false,
        allowFileReadStar: false,
      });
      if (launch.args.includes("apply")) {
        expect(launch.additionalWriteRoots).toEqual([join(root, ".git/objects")]);
        expect(launch.args).toContain("--cached");
        expect(launch.args).not.toContain(name);
      } else expect(launch.additionalWriteRoots).toBeUndefined();
    }
  });

  it("refuses empty, stale, filtered and mixed binary changes", async () => {
    const { root, git, note } = await checkout();
    const index = await readFile(join(root, ".git/index"));
    const update = (digest: string) =>
      updateThreadRepositoryIndex(root, "unstaged", digest, signal, current);
    expect(await update(await review(root, "unstaged"))).toBe(false);
    await writeFile(note, "reviewed\n");
    const digest = await review(root, "unstaged");
    await writeFile(note, "different\n");
    expect(await update(digest)).toBe(false);
    expect(await readFile(join(root, ".git/index"))).toEqual(index);
    await writeFile(note, "reviewed\n");
    await writeFile(join(root, "binary"), "before\n");
    await git("add", "--", "binary");
    const withBinary = await readFile(join(root, ".git/index"));
    await writeFile(join(root, "binary"), Buffer.from([0, 1, 2]));
    expect(await update(await review(root, "unstaged"))).toBe(false);
    expect(await readFile(join(root, ".git/index"))).toEqual(withBinary);
    await writeFile(join(root, "binary"), "before\n");
    await git("config", "filter.custom.clean", "false");
    expect(await update(digest)).toBe(false);
    expect(await readFile(join(root, ".git/index"))).toEqual(withBinary);
  });

  it("leaves a competing index lock intact and refuses a linked checkout", async () => {
    const { root, note } = await checkout();
    await writeFile(note, "new content\n");
    const digest = await review(root, "unstaged");
    const lock = join(root, ".git/index.lock");
    await writeFile(lock, "someone else");
    expect(await updateThreadRepositoryIndex(root, "unstaged", digest, signal, current)).toBe(
      false,
    );
    expect(await readFile(lock, "utf8")).toBe("someone else");
    const linked = join(root, "linked");
    await mkdir(linked);
    await writeFile(join(linked, ".git"), `gitdir: ${root}/.git\n`);
    expect(await updateThreadRepositoryIndex(linked, "unstaged", digest, signal, current)).toBe(
      false,
    );
  });

  it.each(["revocation", "cancellation", "edit"])(
    "keeps the real index unchanged on a late %s",
    async (reason) => {
      const { root, note } = await checkout();
      await writeFile(note, "approved\n");
      const digest = await review(root, "unstaged");
      const index = await readFile(join(root, ".git/index"));
      const controller = new AbortController();
      let active = true;
      let interrupted = false;
      inspectLaunch(({ args }) => {
        if (args.includes("apply") && reason !== "edit") {
          interrupted = true;
          if (reason === "revocation") active = false;
          else queueMicrotask(() => controller.abort());
        }
        // The final comparison runs after the replacement index is complete.
        const lock = join(root, ".git/index.lock");
        if (
          reason === "edit" &&
          args.includes("diff") &&
          statSync(lock, { throwIfNoEntry: false })?.size
        ) {
          interrupted = true;
          writeFileSync(note, "changed during apply\n");
        }
      });
      const result = await updateThreadRepositoryIndex(
        root,
        "unstaged",
        digest,
        controller.signal,
        () => active,
      );
      expect(interrupted).toBe(true);
      expect(result).toBe(false);
      expect(await readFile(join(root, ".git/index"))).toEqual(index);
      expect(existsSync(join(root, ".git/index.lock"))).toBe(false);
    },
  );

  it("skips gitlinks, filesystem monitors, text conversion and external diffs", async () => {
    const { root, git, commit, note } = await checkout();
    await commit();
    const head = await git("rev-parse", "HEAD");
    await git("update-index", "--add", "--cacheinfo", `160000,${head},nested`);
    await writeFile(join(root, ".gitattributes"), "*.txt diff=custom\n");
    await git("config", "diff.custom.textconv", "false");
    await git("config", "diff.external", "false");
    await git("config", "core.fsmonitor", "false-command");
    await writeFile(note, "plain content\n");
    const result = await readThreadRepositoryDiff(root, "unstaged", signal, current);
    assert.equal(result.status, "ready");
    expect(result.paths).toEqual(["note.txt"]);
    expect(result.diff.text).toContain("+plain content");
    expect(await readThreadRepositoryDiff(root, "staged", signal, current)).toEqual({
      status: "ready",
      paths: [],
      diff: { text: "", byteLength: 0, truncated: false },
    });
  });

  it.each(["filter.custom.clean", "filter.custom.process", "include.path", "core.worktree"])(
    "refuses a repository configured with %s",
    async (key) => {
      const { root, git, note } = await checkout();
      await writeFile(note, "changed\n");
      await git("config", key, "other");
      const result = await readThreadRepositoryDiff(root, "unstaged", signal, current);
      expect(result).toEqual(unavailable);
    },
  );

  it("refuses linked checkouts, redirected common directories and alternates", async () => {
    const { root } = await checkout();
    const other = await checkout();
    const linked = join(root, "linked");
    await mkdir(linked);
    await writeFile(join(linked, ".git"), `gitdir: ${other.root}/.git\n`);
    expect(await readThreadRepositoryDiff(linked, "staged", signal, current)).toEqual(unavailable);
    await writeFile(join(root, ".git/objects/info/alternates"), `${other.root}/.git/objects\n`);
    expect(await readThreadRepositoryDiff(root, "staged", signal, current)).toEqual(unavailable);
    await writeFile(join(other.root, ".git/commondir"), `${root}/.git\n`);
    const redirected = await readThreadRepositoryDiff(other.root, "staged", signal, current);
    expect(redirected).toEqual(unavailable);
  });

  it("cannot read a staged blob redirected to a sibling in shared temporary storage", async () => {
    const { root, git } = await checkout();
    const other = await checkout();
    expect(await readThreadRepositoryDiff(root, "staged", signal, current)).toMatchObject({
      status: "ready",
      paths: ["note.txt"],
    });
    const oid = await git("rev-parse", ":note.txt");
    const blob = join(root, ".git/objects", oid.slice(0, 2), oid.slice(2));
    const outside = join(other.root, "outside");
    // Git may reuse an identical working file for a staged patch. Force
    // this read to need the object, even when the index is up to date.
    await writeFile(join(root, "note.txt"), "no longer matches index\n");
    await rename(blob, outside);
    await symlink(outside, blob);
    expect(await readThreadRepositoryDiff(root, "staged", signal, current)).toEqual(unavailable);
  });
});
