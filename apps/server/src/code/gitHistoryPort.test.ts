import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { decodeGitHistoryQuery } from "@octant/contracts/git-history";
import { createFakeSandboxConfinement } from "../process/fakeSandboxConfinement";
import type { ProcessConfinementPort } from "../process/seatbeltProfile";
import { GitHistoryPort } from "./gitHistoryPort";

const directories: string[] = [];
const scope = {
  threadId: "11111111-1111-4111-8111-111111111111",
  checkoutId: "22222222-2222-4222-8222-222222222222",
};
function git(root: string, ...args: string[]) {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
}
function repository() {
  const root = mkdtempSync(join(tmpdir(), "octant-history-test-"));
  directories.push(root);
  git(root, "init", "-b", "main");
  git(root, "config", "user.name", "Octant Test");
  git(root, "config", "user.email", "test@octant.local");
  // Host signing/fsmonitor must not leak into fixture commits; 102 signed
  // commits miss the unit timeout on a managed Git identity.
  git(root, "config", "commit.gpgsign", "false");
  git(root, "config", "core.fsmonitor", "false");
  return root;
}
function commit(root: string, subject: string) {
  writeFileSync(join(root, "note.txt"), subject);
  git(root, "add", "--", "note.txt");
  git(root, "commit", "-qm", subject);
  return git(root, "rev-parse", "HEAD");
}
const port = (platform?: NodeJS.Platform, launches?: Array<ReadonlyArray<string>>) => {
  const sandbox = createFakeSandboxConfinement();
  directories.push(sandbox.root);
  return new GitHistoryPort({
    confinement: {
      prepare: (input) => {
        launches?.push(input.args);
        return sandbox.confinement.prepare(input);
      },
    },
    temporaryDirectory: sandbox.temporaryDirectory,
    gitExecutable: "/usr/bin/git",
    ...(platform === undefined ? {} : { platform }),
  });
};
afterEach(() => {
  for (const root of directories.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("local Git history", () => {
  it("saves a Windows history launch while keeping unborn and shallow checkout results", async () => {
    const root = repository();
    const baseline = port("darwin");
    const launches: Array<ReadonlyArray<string>> = [];
    const windows = port("win32", launches);
    const history = decodeGitHistoryQuery({ kind: "history", ...scope });
    expect(await windows.read(root, history)).toEqual(await baseline.read(root, history));

    commit(root, "First note");
    const tip = commit(root, "Second note");
    const clone = mkdtempSync(join(tmpdir(), "octant-shallow-history-"));
    directories.push(clone);
    execFileSync("git", ["-C", root, "clone", "-q", "--depth=1", pathToFileURL(root).href, clone]);
    git(clone, "checkout", "--detach", "-q");
    launches.length = 0;
    const result = await windows.read(clone, history);
    expect(result).toEqual(await baseline.read(clone, history));
    expect(result).toMatchObject({ status: "history", head: tip, branch: null, shallow: true });
    expect(launches.filter((args) => args.includes("rev-parse"))).toHaveLength(1);
  });

  it("pages from immutable tips while new commits arrive without changing the checkout", async () => {
    const root = repository();
    // Import the page-sized fixture in one Git process. Hundreds of separate
    // commits make this pagination assertion depend on host process load.
    const history = Array.from({ length: 102 }, (_, index) => {
      const subject = `Saved note ${index}`;
      return `commit refs/heads/main\ncommitter Octant Test <test@octant.local> ${1_700_000_000 + index} +0000\ndata ${subject.length}\n${subject}\nM 100644 inline note.txt\ndata ${subject.length}\n${subject}\n\n`;
    }).join("");
    execFileSync("git", ["-C", root, "fast-import", "--quiet"], { input: history });
    git(root, "reset", "--hard", "HEAD");
    const reader = port();
    const first = await reader.read(root, decodeGitHistoryQuery({ kind: "history", ...scope }));
    expect(first.status).toBe("history");
    if (first.status !== "history") return;
    expect(first.commits).toHaveLength(100);
    expect(first.nextCursor).not.toBeNull();
    const latest = commit(root, "A newer note");
    const next = await reader.read(
      root,
      decodeGitHistoryQuery({ kind: "history", ...scope, cursor: first.nextCursor }),
    );
    expect(next.status).toBe("history");
    if (next.status !== "history") return;
    expect(next.commits.map((entry) => entry.subject)).toEqual(["Saved note 1", "Saved note 0"]);
    expect(next.nextCursor).toBeNull();
    expect(git(root, "rev-parse", "HEAD")).toBe(latest);
  });
  it("reads a root commit and compares either parent of a merge", async () => {
    const root = repository();
    const initial = commit(root, "First note");
    const reader = port();
    const first = await reader.read(
      root,
      decodeGitHistoryQuery({ kind: "commit", ...scope, oid: initial, parent: 0 }),
    );
    expect(first.status).toBe("commit");
    if (first.status !== "commit") return;
    expect(first.parent).toBeNull();
    expect(first.files).toBe(1);
    expect(first.diff).toContain("+First note");
    git(root, "checkout", "-qb", "topic");
    writeFileSync(join(root, "topic.txt"), "Topic\n");
    git(root, "add", "--", "topic.txt");
    git(root, "commit", "-qm", "Topic work");
    const topic = git(root, "rev-parse", "HEAD");
    git(root, "checkout", "-q", "main");
    commit(root, "Main work");
    git(root, "merge", "--no-ff", "-qm", "Joined work", "topic");
    const oid = git(root, "rev-parse", "HEAD");
    const merged = await reader.read(
      root,
      decodeGitHistoryQuery({ kind: "commit", ...scope, oid, parent: 1 }),
    );
    expect(merged.status).toBe("commit");
    if (merged.status !== "commit") return;
    expect(merged.commit.parents).toHaveLength(2);
    expect(merged.parent).toBe(topic);
    expect(merged.diff).toContain("+Main work");
    expect(
      (await reader.read(root, decodeGitHistoryQuery({ kind: "commit", ...scope, oid, parent: 2 })))
        .status,
    ).toBe("unavailable");
  });

  it("hides whitespace-only changes from a commit when asked", async () => {
    const root = repository();
    writeFileSync(join(root, "note.txt"), "alpha\nbeta\n");
    git(root, "add", "--", "note.txt");
    git(root, "commit", "-qm", "Add note");
    writeFileSync(join(root, "note.txt"), "alpha\n    beta\ngamma\n");
    git(root, "add", "--", "note.txt");
    git(root, "commit", "-qm", "Indent and extend");
    const oid = git(root, "rev-parse", "HEAD");
    const reader = port();
    const shown = await reader.read(
      root,
      decodeGitHistoryQuery({ kind: "commit", ...scope, oid, parent: 0 }),
    );
    const ignored = await reader.read(
      root,
      decodeGitHistoryQuery({ kind: "commit", ...scope, oid, parent: 0, ignoreWhitespace: true }),
    );
    if (shown.status !== "commit" || ignored.status !== "commit") throw new Error("not a commit");
    expect(shown.diff).toContain("-beta");
    expect(ignored.diff).not.toContain("-beta");
    expect(ignored.diff).toContain("+gamma");
    expect(ignored.deletions).toBe(0);
  });

  it("lists only commits the upstream does not have, and falls back to the base branch", async () => {
    const remote = repository();
    commit(remote, "Shared");
    const clone = mkdtempSync(join(tmpdir(), "octant-history-clone-"));
    directories.push(clone);
    execFileSync("git", ["clone", "-q", remote, clone]);
    git(clone, "config", "user.name", "Octant Test");
    git(clone, "config", "user.email", "test@octant.local");
    git(clone, "config", "commit.gpgsign", "false");
    commit(clone, "Only here one");
    commit(clone, "Only here two");
    const reader = port();
    const query = decodeGitHistoryQuery({ kind: "local-commits", ...scope });
    const tracked = await reader.read(clone, query);
    if (tracked.status !== "history") throw new Error("not a listing");
    expect(tracked.commits.map((entry) => entry.subject)).toEqual([
      "Only here two",
      "Only here one",
    ]);
    expect(tracked.comparedWith).toMatch(/^origin\//);
    // A branch that was never pushed is measured against the base instead.
    git(clone, "checkout", "-qb", "feature");
    commit(clone, "Feature work");
    const branch = git(clone, "rev-parse", "--abbrev-ref", "origin/HEAD");
    const unpushed = await reader.read(clone, query, undefined, [`refs/remotes/${branch}`]);
    if (unpushed.status !== "history") throw new Error("not a listing");
    expect(unpushed.commits.map((entry) => entry.subject)).toEqual([
      "Feature work",
      "Only here two",
      "Only here one",
    ]);
    expect(unpushed.comparedWith).toBe(branch);
    // With nothing to compare against it says so rather than listing everything.
    const lonely = repository();
    commit(lonely, "Alone");
    const none = await reader.read(lonely, query);
    if (none.status !== "history") throw new Error("not a listing");
    expect(none.commits).toEqual([]);
    expect(none.comparedWith).toBeUndefined();
  });

  it("says so when more local commits exist than one listing holds", async () => {
    const remote = repository();
    commit(remote, "Shared");
    const clone = mkdtempSync(join(tmpdir(), "octant-history-clone-"));
    directories.push(clone);
    execFileSync("git", ["clone", "-q", remote, clone]);
    git(clone, "config", "user.name", "Octant Test");
    git(clone, "config", "user.email", "test@octant.local");
    const shared = git(clone, "rev-parse", "HEAD");
    const history = Array.from({ length: 101 }, (_, index) => {
      const subject = `Local note ${index}`;
      return `commit refs/heads/main\ncommitter Octant Test <test@octant.local> ${1_800_000_000 + index} +0000\ndata ${subject.length}\n${subject}\n${index === 0 ? `from ${shared}\n` : ""}M 100644 inline local.txt\ndata ${subject.length}\n${subject}\n\n`;
    }).join("");
    execFileSync("git", ["-C", clone, "fast-import", "--quiet"], { input: history });
    git(clone, "reset", "--hard", "HEAD");
    const reader = port();
    const query = decodeGitHistoryQuery({ kind: "local-commits", ...scope });
    const full = await reader.read(clone, query);
    if (full.status !== "history") throw new Error("not a listing");
    expect(full.commits).toHaveLength(100);
    expect(full.commits[0]?.subject).toBe("Local note 100");
    expect(full.commitsTruncated).toBe(true);
    // Exactly one page of local commits is complete, not cut.
    git(clone, "reset", "-q", "--hard", "HEAD~1");
    const exact = await reader.read(clone, query);
    if (exact.status !== "history") throw new Error("not a listing");
    expect(exact.commits).toHaveLength(100);
    expect(exact.commitsTruncated).toBeUndefined();
  });

  it("keeps non-text and renamed files and reports bounded diffs honestly", async () => {
    const root = repository();
    commit(root, "First note");
    git(root, "mv", "note.txt", "renamed note.txt");
    writeFileSync(join(root, "picture.bin"), Buffer.from([0, 1, 2, 3]));
    writeFileSync(join(root, "large.txt"), "A long changed line\n".repeat(150_000));
    git(root, "add", "--", "picture.bin", "large.txt");
    git(root, "commit", "-qm", "Move and add files");
    const result = await port().read(
      root,
      decodeGitHistoryQuery({
        kind: "commit",
        ...scope,
        oid: git(root, "rev-parse", "HEAD"),
        parent: 0,
      }),
    );
    expect(result.status).toBe("commit");
    if (result.status !== "commit") return;
    expect(result.files).toBe(3);
    expect(result.truncated).toBe(true);
    expect(Buffer.byteLength(result.diff)).toBeLessThanOrEqual(1024 * 1024);
  });

  it("distinguishes an empty repository and searches beyond the first page", async () => {
    const root = repository();
    const reader = port();
    const empty = await reader.read(root, decodeGitHistoryQuery({ kind: "history", ...scope }));
    expect(empty).toMatchObject({ status: "history", commits: [], head: null });
    const oid = commit(root, "A searchable note");
    git(root, "branch", "forbedring/æøå");
    expect(
      await reader.read(
        root,
        decodeGitHistoryQuery({ kind: "history", ...scope, revision: "refs/heads/forbedring/æøå" }),
      ),
    ).toMatchObject({ status: "history", commits: [{ oid }] });
    git(root, "checkout", "--detach", "-q");
    const searched = await reader.read(
      root,
      decodeGitHistoryQuery({ kind: "history", ...scope, search: oid.slice(0, 9) }),
    );
    expect(searched).toMatchObject({ status: "history", branch: null, commits: [{ oid }] });
  });
  it("reads linked worktrees but refuses a folder inside another repository", async () => {
    const root = repository();
    commit(root, "Initial note");
    const sibling = mkdtempSync(join(tmpdir(), "octant-history-worktree-"));
    directories.push(sibling);
    const worktree = join(sibling, "checkout");
    git(root, "worktree", "add", "-qb", "linked", worktree);
    const reader = port();
    expect(
      await reader.read(worktree, decodeGitHistoryQuery({ kind: "history", ...scope })),
    ).toMatchObject({ status: "history", branch: "linked" });
    const inside = join(root, "nested");
    mkdirSync(inside);
    expect(
      (await reader.read(inside, decodeGitHistoryQuery({ kind: "history", ...scope }))).status,
    ).toBe("unavailable");
  });

  it("reads a linked worktree's history on Linux without sending it extra rules", async () => {
    const root = repository();
    commit(root, "Initial note");
    const sibling = mkdtempSync(join(tmpdir(), "octant-history-worktree-linux-"));
    directories.push(sibling);
    const worktree = join(sibling, "checkout");
    git(root, "worktree", "add", "-qb", "linked", worktree);
    const captured: Parameters<ProcessConfinementPort["prepare"]>[0][] = [];
    const sandbox = createFakeSandboxConfinement();
    directories.push(sandbox.root);
    // The launch runs the same git the port resolved; the confinement shim is
    // replaced by a capture so the assertion is about the request Linux sees.
    const reader = new GitHistoryPort({
      confinement: {
        prepare: (input) => {
          captured.push(input);
          return { command: "/usr/bin/git", args: input.args };
        },
      },
      platform: "linux",
      temporaryDirectory: sandbox.temporaryDirectory,
      gitExecutable: "/usr/bin/git",
    });
    expect(
      await reader.read(worktree, decodeGitHistoryQuery({ kind: "history", ...scope })),
    ).toMatchObject({ status: "history", branch: "linked" });
    expect(captured.length).toBeGreaterThan(0);
    for (const input of captured) expect(input.extraRules).toBeUndefined();
  });
});
