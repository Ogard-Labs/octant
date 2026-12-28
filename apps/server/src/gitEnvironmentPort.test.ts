import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSandboxConfinement } from "./process/fakeSandboxConfinement";
import {
  createGitCommandEnvironment,
  createHostGitEnvironment,
  GitEnvironmentPort,
} from "./gitEnvironmentPort";
import { MAX_COUNTED_NEW_FILE_BYTES, MAX_COUNTED_NEW_FILES } from "./newFileLines";

const directories: string[] = [];

function confinedOptions() {
  const fake = createFakeSandboxConfinement();
  directories.push(fake.root);
  return {
    confinement: fake.confinement,
    temporaryDirectory: fake.temporaryDirectory,
    gitExecutable: "/usr/bin/git",
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe("GitEnvironmentPort", () => {
  it("gives the host's own Git its configuration and credentials but never a prompt", () => {
    expect(
      createHostGitEnvironment({ PATH: "/usr/bin", HOME: "/home/test", SSH_AUTH_SOCK: "/agent" }),
    ).toMatchObject({
      PATH: "/usr/bin",
      HOME: "/home/test",
      SSH_AUTH_SOCK: "/agent",
      GIT_TERMINAL_PROMPT: "0",
      GCM_INTERACTIVE: "Never",
    });
    // Apple's Git keeps the keychain credential helper in system configuration.
    expect(createHostGitEnvironment({ PATH: "/usr/bin" })).not.toHaveProperty(
      "GIT_CONFIG_NOSYSTEM",
    );
  });

  it("creates a prompt-disabled allowlisted environment for every Git port", () => {
    expect(
      createGitCommandEnvironment({
        PATH: "/usr/bin",
        HOME: "/home/test",
        GITHUB_TOKEN: "github-secret",
        GH_TOKEN: "gh-secret",
        GITHUB_ENTERPRISE_TOKEN: "enterprise-secret",
        GH_ENTERPRISE_TOKEN: "gh-enterprise-secret",
        GIT_ASKPASS: "/tmp/askpass",
      }),
    ).toEqual({
      PATH: "/usr/bin",
      HOME: "/home/test",
      GIT_TERMINAL_PROMPT: "0",
      GCM_INTERACTIVE: "Never",
      GIT_OPTIONAL_LOCKS: "0",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    });
  });

  it("observes primary and linked worktrees, named and detached branches, and changes", async () => {
    const root = temporaryDirectory();
    const repository = join(root, "repository");
    const linkedWorktree = join(root, "linked-worktree");
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "user.name", "Octant Test");
    git(repository, "config", "user.email", "test@octant.local");
    writeFileSync(join(repository, "README.md"), "test");
    git(repository, "add", "README.md");
    git(repository, "commit", "-m", "initial");
    git(repository, "worktree", "add", "-b", "feature/linked", linkedWorktree);
    const port = new GitEnvironmentPort(undefined, confinedOptions());

    expect(await port.observe(realpathSync(repository))).toMatchObject({
      status: "ready",
      repositoryRoot: realpathSync(repository),
      worktreeRoot: realpathSync(repository),
      branch: { kind: "named", name: "main" },
      changes: "clean",
    });

    expect(await port.observe(realpathSync(linkedWorktree))).toMatchObject({
      status: "ready",
      repositoryRoot: realpathSync(repository),
      worktreeRoot: realpathSync(linkedWorktree),
      branch: { kind: "named", name: "feature/linked" },
    });

    git(linkedWorktree, "checkout", "--detach", "HEAD");
    expect(await port.observe(realpathSync(linkedWorktree))).toMatchObject({
      status: "ready",
      branch: {
        kind: "detached",
        oid: expect.stringMatching(/^[0-9a-f]{40}$/),
      },
    });

    writeFileSync(join(linkedWorktree, "dirty.txt"), "dirty");
    expect(await port.observe(realpathSync(linkedWorktree))).toMatchObject({
      changes: "dirty",
    });
  });

  it("lists every uncommitted path, untracked files included, with its line counts", async () => {
    const root = temporaryDirectory();
    const repository = join(root, "repository");
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "user.name", "Octant Test");
    git(repository, "config", "user.email", "test@octant.local");
    writeFileSync(join(repository, "README.md"), "one\n");
    git(repository, "add", "README.md");
    git(repository, "commit", "-m", "initial");
    writeFileSync(join(repository, "README.md"), "one\ntwo\n");
    writeFileSync(join(repository, "NOTES.md"), "never added\n");
    const port = new GitEnvironmentPort(undefined, confinedOptions());

    const observed = await port.observe(realpathSync(repository));

    expect(observed).toMatchObject({
      status: "ready",
      changedFileCount: 2,
      changedFiles: {
        files: [
          { path: "NOTES.md", change: "untracked", insertions: 1, deletions: 0 },
          { path: "README.md", change: "modified", insertions: 1, deletions: 0 },
        ],
        total: 2,
        truncated: false,
      },
    });
  });

  it("adds the lines of new files to the total, inside new folders too", async () => {
    const repository = committedRepository({ "README.md": "one\n", "src/kept.ts": "kept\n" });
    writeFileSync(join(repository, "README.md"), "one\ntwo\n");
    mkdirSync(join(repository, "docs/deep"), { recursive: true });
    writeFileSync(join(repository, "docs/a.md"), "one\ntwo\nthree\n");
    // The last line has no newline and is a line all the same.
    writeFileSync(join(repository, "docs/deep/b.md"), "one\ntwo");
    writeFileSync(join(repository, "docs/logo.png"), Buffer.from([0x89, 0x50, 0x0a, 0, 0x0a]));
    writeFileSync(join(repository, "empty.txt"), "");
    symlinkSync("/etc/hosts", join(repository, "link"));
    writeFileSync(join(repository, ".gitignore"), "ignored/\n");
    mkdirSync(join(repository, "ignored"));
    writeFileSync(join(repository, "ignored/big.txt"), "no\n");
    const port = new GitEnvironmentPort(undefined, confinedOptions());

    const observed = await port.observe(repository);

    expect(observed).toMatchObject({
      changes: "dirty",
      insertions: 1 + 1 + 3 + 2 + 1,
      deletions: 0,
      changedFileCount: 7,
      changedFiles: {
        files: expect.arrayContaining([
          { path: "docs/a.md", change: "untracked", insertions: 3, deletions: 0 },
          { path: "docs/deep/b.md", change: "untracked", insertions: 2, deletions: 0 },
          {
            path: "docs/logo.png",
            change: "untracked",
            insertions: 0,
            deletions: 0,
            binary: true,
          },
          { path: "link", change: "untracked", insertions: 1, deletions: 0 },
        ]),
      },
    });
    expect(observed).not.toHaveProperty("newFilesUncounted");
    // The same files whichever folder of the checkout the thread works in.
    expect(await port.observe(join(repository, "src"))).toMatchObject({
      insertions: 8,
      changedFileCount: 7,
    });
  });

  it("leaves a new file past the bound out of the total and says so", async () => {
    const repository = committedRepository({ "README.md": "one\n" });
    writeFileSync(join(repository, "README.md"), "one\ntwo\n");
    writeFileSync(join(repository, "NOTES.md"), "note\n");
    writeFileSync(join(repository, "big.csv"), "1,2\n".repeat(MAX_COUNTED_NEW_FILE_BYTES / 4 + 1));
    // As large, but binary: it has no lines to leave out.
    writeFileSync(join(repository, "big.bin"), Buffer.alloc(MAX_COUNTED_NEW_FILE_BYTES + 1));
    const port = new GitEnvironmentPort(undefined, confinedOptions());

    expect(await port.observe(repository)).toMatchObject({
      insertions: 2,
      deletions: 0,
      newFilesUncounted: true,
      changedFileCount: 4,
    });

    rmSync(join(repository, "big.csv"));
    expect(await port.observe(repository)).not.toHaveProperty("newFilesUncounted");
  });

  it("reads a bounded number of new files", async () => {
    const repository = committedRepository({ "README.md": "one\n" });
    mkdirSync(join(repository, "many"));
    for (let index = 0; index < MAX_COUNTED_NEW_FILES + 3; index += 1) {
      writeFileSync(join(repository, "many", `${index}.txt`), "line\n");
    }
    const port = new GitEnvironmentPort(undefined, confinedOptions());

    expect(await port.observe(repository)).toMatchObject({
      insertions: MAX_COUNTED_NEW_FILES,
      newFilesUncounted: true,
      changedFileCount: MAX_COUNTED_NEW_FILES + 3,
      changedFiles: { truncated: true },
    });
  });

  it("keeps a new folder as one entry when its files cannot be listed", async () => {
    const execFile = vi.fn(async (_file: string, args: readonly string[]) => {
      if (args.includes("--show-toplevel")) return { exitCode: 0, stdout: "/repo\n" };
      if (args.includes("worktree")) return { exitCode: 0, stdout: "worktree /repo\n" };
      if (args.includes("symbolic-ref")) return { exitCode: 0, stdout: "main\n" };
      if (args.includes("status")) return { exitCode: 0, stdout: "## main\0?? data/\0" };
      if (args.includes("ls-files")) return { exitCode: 1, stdout: "" };
      return { exitCode: 0, stdout: "2\t1\tREADME.md\0" };
    });
    const port = new GitEnvironmentPort(
      {
        realpath: async (path) => path,
        stat: async () => ({ isDirectory: () => true }),
        execFile,
      },
      confinedOptions(),
    );

    await expect(port.observe("/repo")).resolves.toMatchObject({
      insertions: 2,
      deletions: 1,
      newFilesUncounted: true,
      changedFileCount: 1,
      changedFiles: { files: [{ path: "data", change: "untracked" }] },
    });
  });

  it("counts commits ahead of the branch's upstream when one is configured, and leaves it absent otherwise", async () => {
    const root = temporaryDirectory();
    const remote = join(root, "remote.git");
    const repository = join(root, "repository");
    mkdirSync(remote);
    mkdirSync(repository);
    git(remote, "init", "--bare", "--initial-branch=main");
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "user.name", "Octant Test");
    git(repository, "config", "user.email", "test@octant.local");
    writeFileSync(join(repository, "README.md"), "one\n");
    git(repository, "add", "README.md");
    git(repository, "commit", "-m", "initial");
    const port = new GitEnvironmentPort(undefined, confinedOptions());

    const withoutUpstream = await port.observe(realpathSync(repository));
    expect(withoutUpstream).toMatchObject({ status: "ready" });
    expect(
      "commitsAhead" in withoutUpstream ? withoutUpstream.commitsAhead : undefined,
    ).toBeUndefined();

    git(repository, "remote", "add", "origin", remote);
    git(repository, "push", "-u", "origin", "main");
    writeFileSync(join(repository, "README.md"), "one\ntwo\n");
    git(repository, "add", "README.md");
    git(repository, "commit", "-m", "second");
    writeFileSync(join(repository, "README.md"), "one\ntwo\nthree\n");
    git(repository, "add", "README.md");
    git(repository, "commit", "-m", "third");

    expect(await port.observe(realpathSync(repository))).toMatchObject({
      status: "ready",
      commitsAhead: 2,
    });
  });

  it("counts commits behind the delivery remote's branch from the last fetch, and says nothing without one", async () => {
    const root = temporaryDirectory();
    const remote = join(root, "remote.git");
    const repository = join(root, "repository");
    const other = join(root, "other");
    mkdirSync(remote);
    mkdirSync(repository);
    git(remote, "init", "--bare", "--initial-branch=main");
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "user.name", "Octant Test");
    git(repository, "config", "user.email", "test@octant.local");
    writeFileSync(join(repository, "README.md"), "one\n");
    git(repository, "add", "README.md");
    git(repository, "commit", "-m", "initial");
    git(repository, "remote", "add", "origin", remote);
    git(repository, "push", "origin", "main");
    git(root, "clone", "--quiet", remote, other);
    git(other, "config", "user.name", "Octant Test");
    git(other, "config", "user.email", "test@octant.local");
    git(other, "commit", "--allow-empty", "-m", "second");
    git(other, "commit", "--allow-empty", "-m", "third");
    git(other, "push", "origin", "main");
    const port = new GitEnvironmentPort(undefined, confinedOptions());
    const checkout = realpathSync(repository);

    // No fetch has seen the new commits yet, and no ref names the other branch.
    await expect(port.commitsBehind(checkout, "origin", "main")).resolves.toBe(0);
    await expect(port.commitsBehind(checkout, "origin", "absent")).resolves.toBeUndefined();
    await expect(port.commitsBehind(checkout, "--upload-pack=x", "main")).resolves.toBeUndefined();

    git(repository, "fetch", "--quiet", "origin");
    await expect(port.commitsBehind(checkout, "origin", "main")).resolves.toBe(2);
  });

  it("counts everything a branch changes from where it left its base, committed or not", async () => {
    const root = temporaryDirectory();
    const remote = join(root, "remote.git");
    const repository = join(root, "repository");
    mkdirSync(remote);
    mkdirSync(repository);
    git(remote, "init", "--bare", "--initial-branch=main");
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "user.name", "Octant Test");
    git(repository, "config", "user.email", "test@octant.local");
    writeFileSync(join(repository, "README.md"), "one\ntwo\nthree\n");
    git(repository, "add", "README.md");
    git(repository, "commit", "-m", "initial");
    git(repository, "checkout", "--quiet", "-b", "feature/rows");
    writeFileSync(join(repository, "rows.ts"), "a\nb\n");
    git(repository, "add", "rows.ts");
    git(repository, "commit", "-m", "rows");
    writeFileSync(join(repository, "README.md"), "one\nthree\n");
    const port = new GitEnvironmentPort(undefined, confinedOptions());
    const checkout = realpathSync(repository);

    // Two lines committed and one removed since, against the local branch while
    // no remote copy exists.
    await expect(port.branchChanges(checkout, "origin", "main")).resolves.toEqual({
      baseRef: "main",
      insertions: 2,
      deletions: 1,
      changedFileCount: 2,
    });

    // Work that lands on the base later is not this branch's change.
    git(repository, "remote", "add", "origin", remote);
    git(repository, "stash", "--quiet");
    git(repository, "checkout", "--quiet", "main");
    writeFileSync(join(repository, "other.ts"), "c\n");
    git(repository, "add", "other.ts");
    git(repository, "commit", "-m", "other");
    git(repository, "push", "--quiet", "origin", "main");
    git(repository, "checkout", "--quiet", "feature/rows");
    await expect(port.branchChanges(checkout, "origin", "main")).resolves.toEqual({
      baseRef: "origin/main",
      insertions: 2,
      deletions: 0,
      changedFileCount: 1,
    });

    await expect(port.branchChanges(checkout, "origin", "absent")).resolves.toBeUndefined();
    await expect(port.branchChanges(checkout, "--upload-pack=x", "main")).resolves.toBeUndefined();
    await expect(port.branchChanges(checkout, "origin", "--output=x")).resolves.toBeUndefined();
  });

  it("counts a renamed file's lines from both its old and new path", async () => {
    const root = temporaryDirectory();
    const repository = join(root, "repository");
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "user.name", "Octant Test");
    git(repository, "config", "user.email", "test@octant.local");
    writeFileSync(join(repository, "README.md"), "one\ntwo\nthree\n");
    git(repository, "add", "README.md");
    git(repository, "commit", "-m", "initial");
    git(repository, "mv", "README.md", "GUIDE.md");
    const port = new GitEnvironmentPort(undefined, confinedOptions());

    const observed = await port.observe(realpathSync(repository));

    // Numstat runs without rename detection, so it reports the new path as
    // three lines added and the old path as three lines deleted.
    expect(observed).toMatchObject({
      status: "ready",
      changedFiles: {
        files: [{ path: "GUIDE.md", change: "renamed", insertions: 3, deletions: 3 }],
        total: 1,
      },
    });
  });

  it("counts what a tracked file changed against HEAD", async () => {
    const root = temporaryDirectory();
    const repository = join(root, "repository");
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "user.name", "Octant Test");
    git(repository, "config", "user.email", "test@octant.local");
    writeFileSync(join(repository, "README.md"), "one\ntwo\nthree\n");
    git(repository, "add", "README.md");
    git(repository, "commit", "-m", "initial");
    const port = new GitEnvironmentPort(undefined, confinedOptions());

    // A clean tree has nothing to count, and saying so is not the same as
    // having failed to count.
    expect(await port.observe(realpathSync(repository))).toMatchObject({
      changes: "clean",
      insertions: 0,
      deletions: 0,
    });

    writeFileSync(join(repository, "README.md"), "one\nchanged\nthree\nfour\n");
    expect(await port.observe(realpathSync(repository))).toMatchObject({
      changes: "dirty",
      insertions: 2,
      deletions: 1,
    });
  });

  it("observes worktree, branch, status, and diff facts concurrently", async () => {
    let active = 0;
    let peak = 0;
    const execFile = vi.fn(async (_file: string, args: readonly string[]) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 0));
      active -= 1;
      if (args.includes("--show-toplevel")) return { exitCode: 0, stdout: "/repo\n" };
      if (args.includes("worktree")) {
        return { exitCode: 0, stdout: "worktree /repo\n" };
      }
      if (args.includes("symbolic-ref")) return { exitCode: 0, stdout: "main\n" };
      return { exitCode: 0, stdout: "" };
    });
    const port = new GitEnvironmentPort(
      {
        realpath: async (path) => path,
        stat: async () => ({ isDirectory: () => true }),
        execFile,
      },
      confinedOptions(),
    );

    await expect(port.observe("/repo")).resolves.toMatchObject({ status: "ready" });
    expect(peak).toBe(4);
  });

  it("returns unavailable for missing, non-directory, and non-Git roots", async () => {
    const root = temporaryDirectory();
    const file = join(root, "file");
    const nonGitDirectory = join(root, "not-a-repository");
    writeFileSync(file, "not a directory");
    mkdirSync(nonGitDirectory);
    const port = new GitEnvironmentPort(undefined, confinedOptions());

    expect(await port.observe(join(root, "missing"))).toEqual({
      status: "unavailable",
    });
    expect(await port.observe(file)).toEqual({ status: "unavailable" });
    expect(await port.observe(nonGitDirectory)).toEqual({
      status: "unavailable",
    });

    const execFile = vi.fn(async () => ({ exitCode: 0, stdout: "/file\n" }));
    const nonDirectoryPort = new GitEnvironmentPort(
      {
        realpath: async () => "/file",
        stat: async () => ({ isDirectory: () => false }),
        execFile,
      },
      confinedOptions(),
    );
    expect(await nonDirectoryPort.observe("/file")).toEqual({
      status: "unavailable",
    });
    expect(execFile).not.toHaveBeenCalled();
  });

  it("returns a closed failure and gives Git only a non-interactive allowlisted environment", async () => {
    vi.stubEnv("OCTANT_CREDENTIAL_BROKER_URL", "http://127.0.0.1:41000/");
    vi.stubEnv("OCTANT_CREDENTIAL_BROKER_TOKEN", "broker-secret");
    vi.stubEnv("OCTANT_DESKTOP_BRIDGE_SECRET", "desktop-secret");
    vi.stubEnv("GITHUB_TOKEN", "github-secret");
    vi.stubEnv("GH_TOKEN", "gh-secret");
    vi.stubEnv("OPENAI_API_KEY", "provider-secret");
    vi.stubEnv("AWS_ACCESS_KEY_ID", "cloud-secret");
    vi.stubEnv("AZURE_CLIENT_SECRET", "azure-secret");
    vi.stubEnv("GOOGLE_APPLICATION_CREDENTIALS", "/private/cloud.json");
    vi.stubEnv("OCTANT_TEST_ALLOWED_ENV", "must-not-be-inherited");
    const environments: NodeJS.ProcessEnv[] = [];
    const execFile = vi.fn(
      async (_file: string, _args: readonly string[], environment: NodeJS.ProcessEnv) => {
        environments.push(environment);
        if (environments.length === 1) return { exitCode: 0, stdout: "/canonical\n" };
        throw new Error("private process failure");
      },
    );
    const port = new GitEnvironmentPort(
      {
        realpath: async () => "/canonical",
        stat: async () => ({ isDirectory: () => true }),
        execFile,
      },
      confinedOptions(),
    );

    expect(await port.observe("/candidate")).toEqual({ status: "failed" });
    expect(execFile).toHaveBeenCalledTimes(5);
    for (const environment of environments) {
      expect(environment).toMatchObject({
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        GIT_TERMINAL_PROMPT: "0",
        GCM_INTERACTIVE: "Never",
      });
      for (const secret of [
        "OCTANT_CREDENTIAL_BROKER_URL",
        "OCTANT_CREDENTIAL_BROKER_TOKEN",
        "OCTANT_DESKTOP_BRIDGE_SECRET",
        "GITHUB_TOKEN",
        "GH_TOKEN",
        "OPENAI_API_KEY",
        "AWS_ACCESS_KEY_ID",
        "AZURE_CLIENT_SECRET",
        "GOOGLE_APPLICATION_CREDENTIALS",
        "OCTANT_TEST_ALLOWED_ENV",
      ])
        expect(environment).not.toHaveProperty(secret);
    }
    expect(process.env.OCTANT_CREDENTIAL_BROKER_TOKEN).toBe("broker-secret");
  });

  it.each([
    ["non-hex", "g".repeat(40)],
    ["uppercase", "A".repeat(40)],
    ["wrong-length", "a".repeat(39)],
  ])("normalizes a malformed %s detached identity to failed", async (_case, identity) => {
    const results = [
      { exitCode: 0, stdout: "/canonical\n" },
      { exitCode: 0, stdout: "worktree /canonical\n" },
      { exitCode: 1, stdout: "" },
      { exitCode: 0, stdout: "" },
      // `diff --numstat`, read in the same batch as status.
      { exitCode: 0, stdout: "" },
      { exitCode: 0, stdout: `${identity}\n` },
    ];
    const execFile = vi.fn(async () => results.shift()!);
    const port = new GitEnvironmentPort(
      {
        realpath: async () => "/canonical",
        stat: async () => ({ isDirectory: () => true }),
        execFile,
      },
      confinedOptions(),
    );

    expect(await port.observe("/canonical")).toEqual({ status: "failed" });
  });

  it("fails closed when symbolic-ref fails for a reason other than detached HEAD", async () => {
    const results = [
      { exitCode: 0, stdout: "/canonical\n" },
      { exitCode: 0, stdout: "worktree /canonical\n" },
      { exitCode: 128, stdout: "" },
      { exitCode: 0, stdout: "" },
      { exitCode: 0, stdout: "" },
    ];
    const execFile = vi.fn(async () => results.shift()!);
    const port = new GitEnvironmentPort(
      {
        realpath: async () => "/canonical",
        stat: async () => ({ isDirectory: () => true }),
        execFile,
      },
      confinedOptions(),
    );

    expect(await port.observe("/canonical")).toEqual({ status: "failed" });
    expect(execFile).toHaveBeenCalledTimes(5);
  });

  it("ignores an unrelated stale worktree while preserving primary and active identities", async () => {
    const results = [
      { exitCode: 0, stdout: "/active\n" },
      {
        exitCode: 0,
        stdout:
          "worktree /primary\n\nworktree /stale\nprunable stale metadata\n\nworktree /active\n",
      },
      { exitCode: 0, stdout: "feature/active\n" },
      { exitCode: 0, stdout: "" },
      { exitCode: 0, stdout: "" },
    ];
    const execFile = vi.fn(async () => results.shift()!);
    const port = new GitEnvironmentPort(
      {
        realpath: async (path) => {
          if (path === "/stale") throw new Error("missing worktree");
          return path;
        },
        stat: async () => ({ isDirectory: () => true }),
        execFile,
      },
      confinedOptions(),
    );

    await expect(port.observe("/active")).resolves.toMatchObject({
      status: "ready",
      repositoryRoot: "/primary",
      worktreeRoot: "/active",
      branch: { kind: "named", name: "feature/active" },
    });
  });

  it("fails closed when an inaccessible unrelated worktree is not marked prunable", async () => {
    const results = [
      { exitCode: 0, stdout: "/active\n" },
      {
        exitCode: 0,
        stdout:
          "worktree /primary\n\nworktree /missing\nHEAD aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n\nworktree /active\n",
      },
      { exitCode: 0, stdout: "feature/active\n" },
      { exitCode: 0, stdout: "" },
      { exitCode: 0, stdout: "" },
    ];
    const port = new GitEnvironmentPort(
      {
        realpath: async (path) => {
          if (path === "/missing") throw new Error("missing worktree");
          return path;
        },
        stat: async () => ({ isDirectory: () => true }),
        execFile: vi.fn(async () => results.shift()!),
      },
      confinedOptions(),
    );

    await expect(port.observe("/active")).resolves.toEqual({
      status: "failed",
    });
  });

  it("fails closed when worktree porcelain contains a malformed stanza", async () => {
    const results = [
      { exitCode: 0, stdout: "/active\n" },
      {
        exitCode: 0,
        stdout:
          "worktree /primary\n\nHEAD aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\nbranch refs/heads/ghost\n\nworktree /active\n",
      },
      { exitCode: 0, stdout: "feature/active\n" },
      { exitCode: 0, stdout: "" },
      { exitCode: 0, stdout: "" },
    ];
    const port = new GitEnvironmentPort(
      {
        realpath: async (path) => path,
        stat: async () => ({ isDirectory: () => true }),
        execFile: vi.fn(async () => results.shift()!),
      },
      confinedOptions(),
    );

    await expect(port.observe("/active")).resolves.toEqual({
      status: "failed",
    });
  });

  it("propagates caller cancellation to an active Git command", async () => {
    const commandStarted = deferred<void>();
    let commandSignal: AbortSignal | undefined;
    const execFile = vi.fn(
      async (
        _file: string,
        _args: readonly string[],
        _environment: NodeJS.ProcessEnv,
        signal: AbortSignal,
      ) => {
        commandSignal = signal;
        commandStarted.resolve();
        await aborted(signal);
        return { exitCode: 1, stdout: "" };
      },
    );
    const port = new GitEnvironmentPort(
      {
        realpath: async () => "/canonical",
        stat: async () => ({ isDirectory: () => true }),
        execFile,
      },
      confinedOptions(),
    );
    const controller = new AbortController();

    const observation = port.observe("/canonical", controller.signal);
    await commandStarted.promise;
    controller.abort();

    await expect(observation).resolves.toEqual({ status: "unavailable" });
    expect(commandSignal?.aborted).toBe(true);
  });

  it("aborts a Git command that exceeds the observation timeout", async () => {
    vi.useFakeTimers();
    try {
      let commandSignal: AbortSignal | undefined;
      const execFile = vi.fn(
        async (
          _file: string,
          _args: readonly string[],
          _environment: NodeJS.ProcessEnv,
          signal: AbortSignal,
        ) => {
          commandSignal = signal;
          await aborted(signal);
          return { exitCode: 1, stdout: "" };
        },
      );
      const port = new GitEnvironmentPort(
        {
          realpath: async () => "/canonical",
          stat: async () => ({ isDirectory: () => true }),
          execFile,
        },
        { commandTimeoutMs: 25, ...confinedOptions() },
      );

      const observation = port.observe("/canonical");
      await vi.advanceTimersByTimeAsync(25);

      await expect(observation).resolves.toEqual({ status: "unavailable" });
      expect(commandSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("aborts active Git observation when the port is released", async () => {
    const commandStarted = deferred<void>();
    let commandSignal: AbortSignal | undefined;
    const execFile = vi.fn(
      async (
        _file: string,
        _args: readonly string[],
        _environment: NodeJS.ProcessEnv,
        signal: AbortSignal,
      ) => {
        commandSignal = signal;
        commandStarted.resolve();
        await aborted(signal);
        return { exitCode: 1, stdout: "" };
      },
    );
    const port = new GitEnvironmentPort(
      {
        realpath: async () => "/canonical",
        stat: async () => ({ isDirectory: () => true }),
        execFile,
      },
      confinedOptions(),
    );

    const observation = port.observe("/canonical");
    await commandStarted.promise;
    await port.close();

    expect(commandSignal?.aborted).toBe(true);
    await expect(observation).resolves.toEqual({ status: "unavailable" });
    await expect(port.observe("/canonical")).resolves.toEqual({
      status: "failed",
    });
  });

  it("waits for an aborted Git command to settle before observation and release complete", async () => {
    const commandStarted = deferred<void>();
    const abortObserved = deferred<void>();
    let settleCommand!: () => void;
    const execFile = vi.fn(
      (
        _file: string,
        _args: readonly string[],
        _environment: NodeJS.ProcessEnv,
        signal: AbortSignal,
      ) =>
        new Promise<{ exitCode: number; stdout: string }>((resolve) => {
          settleCommand = () => resolve({ exitCode: 0, stdout: "/canonical\n" });
          signal.addEventListener("abort", () => abortObserved.resolve(), {
            once: true,
          });
          commandStarted.resolve();
        }),
    );
    const port = new GitEnvironmentPort(
      {
        realpath: async () => "/canonical",
        stat: async () => ({ isDirectory: () => true }),
        execFile,
      },
      confinedOptions(),
    );

    let observationSettled = false;
    const observation = port.observe("/canonical").finally(() => {
      observationSettled = true;
    });
    await commandStarted.promise;
    let closeSettled = false;
    const close = port.close().finally(() => {
      closeSettled = true;
    });
    await abortObserved.promise;
    await Promise.resolve();

    expect(observationSettled).toBe(false);
    expect(closeSettled).toBe(false);

    settleCommand();
    await expect(observation).resolves.toEqual({ status: "unavailable" });
    await close;
    expect(observationSettled).toBe(true);
    expect(closeSettled).toBe(true);
  });
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

function aborted(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) =>
    signal.addEventListener("abort", () => resolve(), { once: true }),
  );
}

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "octant-git-environment-"));
  directories.push(directory);
  return directory;
}

/** A repository with these files committed on main, at its real path. */
function committedRepository(files: Readonly<Record<string, string>>): string {
  const repository = join(realpathSync(temporaryDirectory()), "repository");
  mkdirSync(repository);
  git(repository, "init", "--initial-branch=main");
  git(repository, "config", "user.name", "Octant Test");
  git(repository, "config", "user.email", "test@octant.local");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repository, path)), { recursive: true });
    writeFileSync(join(repository, path), text);
  }
  git(repository, "add", ".");
  git(repository, "commit", "-m", "initial");
  return repository;
}

function git(root: string, ...args: string[]): void {
  execFileSync("git", ["-C", root, ...args]);
}
