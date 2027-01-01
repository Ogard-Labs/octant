import { execFile, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSandboxConfinement } from "../process/fakeSandboxConfinement";
import {
  gitLinkedWorktreeMetadataRules,
  prepareGitSeatbeltLaunch,
} from "../process/gitSeatbeltLaunch";
import type {
  ProcessConfinementPort,
  ProcessConfinementPrepareInput,
} from "../process/seatbeltProfile";
import { GitMutationPort, type GitMutationDependencies } from "./gitMutationPort";

const directories: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

/** The launches one checkpoint makes, in order, by Git subcommand or file tool. */
const CHECKPOINT_LAUNCHES = [
  "rev-parse",
  "cp",
  "write-tree",
  "add",
  "write-tree",
  "rev-parse",
  "update-ref",
  "rm",
];

/** A checkout id shaped the way the host mints them: a UUID. */
const checkoutId = "1e4d8b52-0c37-4a91-9f26-8b3d5c7e0a14";

function confinedOptions() {
  const fake = createFakeSandboxConfinement();
  directories.push(fake.root);
  return {
    confinement: fake.confinement,
    temporaryDirectory: fake.temporaryDirectory,
    gitExecutable: "/usr/bin/git",
  };
}

describe("GitMutationPort", () => {
  it("makes a Windows host commit without starting automatic maintenance or changing repository config", async () => {
    const repository = createRepository(temporaryDirectory());
    writeFileSync(join(repository, "noted.txt"), "noted\n");
    git(repository, "add", "--", "noted.txt");
    git(repository, "config", "maintenance.auto", "true");
    const launch = vi.fn(liveExecFile);
    const port = new GitMutationPort(
      { execFile: launch, pathExists: async (path) => existsSync(path) },
      { ...confinedOptions(), platform: "win32" },
    );

    await expect(
      port.commit({
        checkoutRoot: repository,
        message: "Record the note",
        stagedSummary: [{ path: "noted.txt", index: "A", worktree: " " }],
      }),
    ).resolves.toMatchObject({ status: "applied" });
    expect(launch.mock.calls.find(([, args]) => args.includes("commit"))?.[1]).toContain(
      "maintenance.auto=false",
    );
    expect(gitOutput(repository, "log", "-1", "--format=%s").trim()).toBe("Record the note");
    expect(gitOutput(repository, "config", "--get", "maintenance.auto").trim()).toBe("true");
  });

  it("stages only listed paths, commits the exact message, and pushes a confirmed refspec", async () => {
    const root = temporaryDirectory();
    const repository = createRepository(root);
    const remote = join(root, "remote.git");
    execFileSync("git", ["init", "--bare", remote], { stdio: "ignore" });
    git(repository, "remote", "add", "origin", remote);
    writeFileSync(join(repository, "listed.txt"), "listed\n");
    writeFileSync(join(repository, "unlisted.txt"), "unlisted\n");
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(port.stage({ checkoutRoot: repository, paths: ["listed.txt"] })).resolves.toEqual({
      status: "applied",
    });
    expect(gitOutput(repository, "diff", "--cached", "--name-only").trim()).toBe("listed.txt");
    await expect(
      port.commit({
        checkoutRoot: repository,
        message: "Exact message",
        stagedSummary: [{ path: "listed.txt", index: "A", worktree: " " }],
      }),
    ).resolves.toMatchObject({
      status: "applied",
      oid: expect.stringMatching(/^[a-f0-9]{40}$/),
    });
    expect(gitOutput(repository, "log", "-1", "--pretty=%B").trimEnd()).toBe("Exact message");
    // Asked last: whoever wanted this push may no longer have it made.
    await expect(
      port.push({
        checkoutRoot: repository,
        remote: "origin",
        localRef: "refs/heads/main",
        remoteRef: "refs/heads/main",
        confirmation: { remote: "origin", refspec: "refs/heads/main:refs/heads/main" },
        beforeWrite: () => false,
      }),
    ).resolves.toEqual({ status: "rejected", reason: "stale-state" });
    expect(execFileSync("git", ["--git-dir", remote, "for-each-ref"], { encoding: "utf8" })).toBe(
      "",
    );
    await expect(
      port.push({
        checkoutRoot: repository,
        remote: "origin",
        localRef: "refs/heads/main",
        remoteRef: "refs/heads/main",
        confirmation: {
          remote: "origin",
          refspec: "refs/heads/main:refs/heads/main",
        },
      }),
    ).resolves.toEqual({ status: "applied", createdBranch: true });
    const pushed = execFileSync("git", ["--git-dir", remote, "rev-parse", "refs/heads/main"], {
      encoding: "utf8",
    }).trim();
    expect(pushed).toMatch(/^[a-f0-9]{40}$/);
    // Reading the remote afterwards is how a push the host lost is settled: the
    // branch it named points at what was pushed, and a branch never pushed is
    // reported absent rather than guessed.
    await expect(
      port.remoteHead({ checkoutRoot: repository, remote: "origin", remoteRef: "refs/heads/main" }),
    ).resolves.toEqual({ status: "found", oid: pushed });
    await expect(
      port.remoteHead({
        checkoutRoot: repository,
        remote: "origin",
        remoteRef: "refs/heads/never-pushed",
      }),
    ).resolves.toEqual({ status: "absent" });
  });

  it("replaces an amended branch only when the remote head is the one the lease names", async () => {
    const root = temporaryDirectory();
    const repository = createRepository(root);
    const remote = join(root, "remote.git");
    execFileSync("git", ["init", "--bare", remote], { stdio: "ignore" });
    git(repository, "remote", "add", "origin", remote);
    const port = new GitMutationPort(undefined, confinedOptions());
    const push = (force?: Parameters<GitMutationPort["push"]>[0]["force"]) =>
      port.push({
        checkoutRoot: repository,
        remote: "origin",
        localRef: "refs/heads/main",
        remoteRef: "refs/heads/main",
        confirmation: { remote: "origin", refspec: "refs/heads/main:refs/heads/main" },
        ...(force === undefined ? {} : { force }),
      });
    const remoteHead = () =>
      execFileSync("git", ["--git-dir", remote, "rev-parse", "refs/heads/main"], {
        encoding: "utf8",
      }).trim();

    await expect(push()).resolves.toEqual({ status: "applied", createdBranch: true });
    const published = remoteHead();
    git(repository, "commit", "--amend", "--allow-empty", "--message", "Amended");
    const amended = gitOutput(repository, "rev-parse", "HEAD").trim();

    // A plain push cannot replace history, and a lease on a head the remote
    // does not have must not either. Git reported both refusals, so neither
    // is left unconfirmed.
    await expect(push()).resolves.toEqual({ status: "failed", detail: expect.any(String) });
    await expect(push({ mode: "with-lease", expectedRemoteOid: "f".repeat(40) })).resolves.toEqual({
      status: "failed",
      detail: expect.any(String),
    });
    expect(remoteHead()).toBe(published);

    await expect(push({ mode: "with-lease", expectedRemoteOid: published })).resolves.toEqual({
      status: "applied",
    });
    expect(remoteHead()).toBe(amended);

    git(repository, "commit", "--amend", "--allow-empty", "--message", "Amended again");
    await expect(push({ mode: "plain" })).resolves.toEqual({ status: "applied" });
    expect(remoteHead()).toBe(gitOutput(repository, "rev-parse", "HEAD").trim());
  });

  it("does not say a push made a branch that was on the remote, though this clone never saw it", async () => {
    const root = temporaryDirectory();
    const repository = createRepository(root);
    const remote = join(root, "remote.git");
    execFileSync("git", ["init", "--bare", remote], { stdio: "ignore" });
    git(repository, "remote", "add", "origin", remote);
    git(repository, "push", "--quiet", "origin", "main");
    execFileSync("git", ["--git-dir", remote, "branch", "fix/login", "main"], { stdio: "ignore" });
    git(repository, "switch", "--quiet", "--create", "fix/login");
    git(repository, "commit", "--allow-empty", "--message", "More work");
    const ref = "refs/heads/fix/login";

    await expect(
      new GitMutationPort(undefined, confinedOptions()).push({
        checkoutRoot: repository,
        remote: "origin",
        localRef: ref,
        remoteRef: ref,
        confirmation: { remote: "origin", refspec: `${ref}:${ref}` },
      }),
    ).resolves.toEqual({ status: "applied" });
  });

  it("says a push made a branch only when every address of the remote had none", async () => {
    const root = temporaryDirectory();
    const repository = createRepository(root);
    const [first, second] = ["main.git", "mirror.git"].map((name) => join(root, name));
    for (const remote of [first, second])
      execFileSync("git", ["init", "--bare", String(remote)], { stdio: "ignore" });
    git(repository, "push", "--quiet", String(first), "main:refs/heads/fix/login");
    git(repository, "remote", "add", "origin", String(first));
    git(repository, "remote", "set-url", "--add", "--push", "origin", String(first));
    git(repository, "remote", "set-url", "--add", "--push", "origin", String(second));
    git(repository, "switch", "--quiet", "--create", "fix/login");
    git(repository, "commit", "--allow-empty", "--message", "More work");
    const push = (ref: string) =>
      new GitMutationPort(undefined, confinedOptions()).push({
        checkoutRoot: repository,
        remote: "origin",
        localRef: ref,
        remoteRef: ref,
        confirmation: { remote: "origin", refspec: `${ref}:${ref}` },
      });

    await expect(push("refs/heads/fix/login")).resolves.toEqual({ status: "applied" });
    git(repository, "switch", "--quiet", "--create", "fix/new");
    await expect(push("refs/heads/fix/new")).resolves.toEqual({
      status: "applied",
      createdBranch: true,
    });
  });

  it("fast-forwards a branch to its remote on the host's Git and refuses one that diverged", async () => {
    const root = temporaryDirectory();
    const repository = createRepository(root);
    const remote = join(root, "remote.git");
    execFileSync("git", ["init", "--bare", "--initial-branch=main", remote], { stdio: "ignore" });
    git(repository, "remote", "add", "origin", remote);
    git(repository, "push", "--quiet", "origin", "main");
    const other = join(root, "other");
    execFileSync("git", ["clone", "--quiet", remote, other], { stdio: "ignore" });
    git(other, "config", "user.name", "Octant Test");
    git(other, "config", "user.email", "test@octant.local");
    git(other, "commit", "--allow-empty", "--message", "From elsewhere");
    git(other, "push", "--quiet", "origin", "main");
    const published = gitOutput(other, "rev-parse", "HEAD").trim();
    const port = new GitMutationPort(undefined, confinedOptions());
    const pull = (branch = "main") =>
      port.fastForward({
        checkoutRoot: repository,
        remote: "origin",
        branch,
        expectedHeadOid: gitOutput(repository, "rev-parse", "HEAD").trim(),
        git: "host",
        timeoutMs: 60_000,
      });

    // A background fetch writes the remote-tracking ref and nothing else, and
    // runs no hook the repository names.
    const marker = join(root, "hook-ran");
    const hook = join(repository, ".git", "hooks", "reference-transaction");
    writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\n`);
    chmodSync(hook, 0o755);
    await expect(
      port.fetchRemote({
        checkoutRoot: repository,
        remote: "origin",
        git: "host",
        timeoutMs: 60_000,
        background: true,
      }),
    ).resolves.toEqual({ status: "fetched" });
    expect(gitOutput(repository, "rev-parse", "refs/remotes/origin/main").trim()).toBe(published);
    expect(existsSync(join(repository, ".git", "FETCH_HEAD"))).toBe(false);
    expect(existsSync(marker)).toBe(false);
    rmSync(hook);
    expect(gitOutput(repository, "rev-parse", "HEAD").trim()).not.toBe(published);

    await expect(pull()).resolves.toEqual({ status: "applied", oid: published });
    expect(gitOutput(repository, "rev-parse", "HEAD").trim()).toBe(published);

    await expect(pull("absent")).resolves.toEqual({
      status: "rejected",
      reason: "no-remote-branch",
    });

    git(other, "commit", "--allow-empty", "--message", "Remote moves on");
    git(other, "push", "--quiet", "origin", "main");
    git(repository, "commit", "--allow-empty", "--message", "Local moves on");
    const local = gitOutput(repository, "rev-parse", "HEAD").trim();
    await expect(pull()).resolves.toEqual({ status: "rejected", reason: "not-fast-forward" });
    expect(gitOutput(repository, "rev-parse", "HEAD").trim()).toBe(local);
  });

  it("tells refused credentials and a missing branch apart from what Git really prints", async () => {
    const root = temporaryDirectory();
    const repository = createRepository(root);
    const remote = join(root, "remote.git");
    execFileSync("git", ["init", "--bare", "--initial-branch=main", remote], { stdio: "ignore" });
    git(repository, "remote", "add", "origin", remote);
    git(repository, "push", "--quiet", "origin", "main");
    const port = new GitMutationPort(undefined, confinedOptions());
    await expect(
      port.fetchRemote({
        checkoutRoot: repository,
        remote: "origin",
        branch: "absent",
        git: "host",
        timeoutMs: 60_000,
      }),
    ).resolves.toEqual({ status: "failed", reason: "no-remote-branch" });

    // A remote that asks for a sign-in Git cannot give without a prompt.
    const server = createServer((_request, response) => {
      response.writeHead(401, { "WWW-Authenticate": 'Basic realm="octant"' });
      response.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      const port80 = typeof address === "object" && address !== null ? address.port : 0;
      git(repository, "remote", "add", "guarded", `http://127.0.0.1:${port80}/repo.git`);
      await expect(
        port.fetchRemote({
          checkoutRoot: repository,
          remote: "guarded",
          git: "host",
          timeoutMs: 60_000,
        }),
      ).resolves.toEqual({ status: "failed", reason: "auth-failed" });

      // A background fetch never runs an askpass program the person's
      // configuration names, so it cannot open a sign-in prompt.
      const marker = join(root, "askpass-ran");
      const askPass = join(root, "askpass.sh");
      writeFileSync(askPass, `#!/bin/sh\ntouch '${marker}'\necho secret\n`);
      chmodSync(askPass, 0o755);
      git(repository, "config", "core.askPass", askPass);
      await expect(
        port.fetchRemote({
          checkoutRoot: repository,
          remote: "guarded",
          git: "host",
          timeoutMs: 60_000,
          background: true,
        }),
      ).resolves.toEqual({ status: "failed", reason: "auth-failed" });
      expect(existsSync(marker)).toBe(false);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("runs no post-merge hook on the automatic pull, and the person's own Pull keeps it", async () => {
    const root = temporaryDirectory();
    const repository = createRepository(root);
    const remote = join(root, "remote.git");
    execFileSync("git", ["init", "--bare", "--initial-branch=main", remote], { stdio: "ignore" });
    git(repository, "remote", "add", "origin", remote);
    git(repository, "push", "--quiet", "origin", "main");
    const other = join(root, "other");
    execFileSync("git", ["clone", "--quiet", "--branch", "main", remote, other], {
      stdio: "ignore",
    });
    git(other, "config", "user.name", "Octant Test");
    git(other, "config", "user.email", "test@octant.local");
    const publish = (message: string) => {
      git(other, "commit", "--allow-empty", "--message", message);
      git(other, "push", "--quiet", "origin", "main");
    };
    const marker = join(root, "post-merge-ran");
    const hook = join(repository, ".git", "hooks", "post-merge");
    writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\n`);
    chmodSync(hook, 0o755);
    const port = new GitMutationPort(undefined, confinedOptions());
    const pull = (fetched: boolean) =>
      port.fastForward({
        checkoutRoot: repository,
        remote: "origin",
        branch: "main",
        expectedHeadOid: gitOutput(repository, "rev-parse", "HEAD").trim(),
        git: "host",
        timeoutMs: 60_000,
        ...(fetched ? { fetched: true as const } : {}),
      });

    publish("For the automatic pull");
    await port.fetchRemote({
      checkoutRoot: repository,
      remote: "origin",
      git: "host",
      timeoutMs: 60_000,
      background: true,
    });
    await expect(pull(true)).resolves.toMatchObject({ status: "applied" });
    expect(existsSync(marker)).toBe(false);

    publish("For the person's Pull");
    await expect(pull(false)).resolves.toMatchObject({ status: "applied" });
    expect(existsSync(marker)).toBe(true);
  });

  it("moves nothing when the checkout changed branch while the pull was fetching", async () => {
    const root = temporaryDirectory();
    const repository = createRepository(root);
    const remote = join(root, "remote.git");
    execFileSync("git", ["init", "--bare", "--initial-branch=main", remote], { stdio: "ignore" });
    git(repository, "remote", "add", "origin", remote);
    git(repository, "push", "--quiet", "origin", "main");
    const other = join(root, "other");
    execFileSync("git", ["clone", "--quiet", remote, other], { stdio: "ignore" });
    git(other, "config", "user.name", "Octant Test");
    git(other, "config", "user.email", "test@octant.local");
    git(other, "commit", "--allow-empty", "--message", "From elsewhere");
    git(other, "push", "--quiet", "origin", "main");
    // `main` and `feature` start at the same commit; the switch lands while
    // the fetch is on the network.
    const start = gitOutput(repository, "rev-parse", "HEAD").trim();
    git(repository, "branch", "feature");
    const port = new GitMutationPort(
      {
        execFile: async (file, args, environment, signal, stdin) => {
          const result = await liveExecFile(file, args, environment, signal, stdin);
          if (args.includes("fetch")) git(repository, "switch", "--quiet", "feature");
          return result;
        },
        pathExists: async (path) => existsSync(path),
      },
      confinedOptions(),
    );

    await expect(
      port.fastForward({
        checkoutRoot: repository,
        remote: "origin",
        branch: "main",
        expectedHeadOid: start,
        git: "host",
        timeoutMs: 60_000,
      }),
    ).resolves.toEqual({ status: "rejected", reason: "stale-state" });
    expect(gitOutput(repository, "rev-parse", "refs/heads/feature").trim()).toBe(start);
    expect(gitOutput(repository, "rev-parse", "refs/heads/main").trim()).toBe(start);
  });

  it("reports a push whose connection broke as unconfirmed rather than failed", async () => {
    const root = temporaryDirectory();
    const repository = createRepository(root);
    const remote = join(root, "remote.git");
    execFileSync("git", ["init", "--bare", remote], { stdio: "ignore" });
    git(repository, "remote", "add", "origin", remote);
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    // The network drops after Git has started sending: Git exits with its
    // transport error and no per-ref status, so the remote may hold the push.
    const port = new GitMutationPort(
      {
        execFile: (file, args, environment, signal, stdin) =>
          args.includes("push")
            ? Promise.resolve({
                exitCode: 128,
                stdout: "",
                stderr: "fatal: the remote end hung up unexpectedly",
              })
            : liveExecFile(file, args, environment, signal, stdin),
        pathExists: async (path) => existsSync(path),
      },
      {
        confinement: fake.confinement,
        temporaryDirectory: fake.temporaryDirectory,
        gitExecutable: "/usr/bin/git",
      },
    );

    await expect(
      port.push({
        checkoutRoot: repository,
        remote: "origin",
        localRef: "refs/heads/main",
        remoteRef: "refs/heads/main",
        confirmation: { remote: "origin", refspec: "refs/heads/main:refs/heads/main" },
      }),
    ).resolves.toEqual({
      status: "failed",
      detail: "fatal: the remote end hung up unexpectedly",
      unconfirmed: true,
    });
  });

  it("names a refused push's category from Git's ref status, which it writes to stdout", async () => {
    const root = temporaryDirectory();
    const repository = createRepository(root);
    const remote = join(root, "remote.git");
    execFileSync("git", ["init", "--bare", "--initial-branch=main", remote], { stdio: "ignore" });
    git(repository, "remote", "add", "origin", remote);
    git(repository, "push", "--quiet", "origin", "main");
    const push = () =>
      new GitMutationPort(undefined, confinedOptions()).push({
        checkoutRoot: repository,
        remote: "origin",
        localRef: "refs/heads/main",
        remoteRef: "refs/heads/main",
        confirmation: { remote: "origin", refspec: "refs/heads/main:refs/heads/main" },
      });

    // Someone else moved the remote branch first.
    const elsewhere = join(root, "elsewhere");
    execFileSync("git", ["clone", "--quiet", "--branch", "main", remote, elsewhere], {
      stdio: "ignore",
    });
    git(
      elsewhere,
      "-c",
      "user.name=Else",
      "-c",
      "user.email=else@octant.local",
      "commit",
      "--allow-empty",
      "-m",
      "Theirs",
    );
    git(elsewhere, "push", "--quiet", "origin", "HEAD:main");
    git(
      repository,
      "-c",
      "user.name=Me",
      "-c",
      "user.email=me@octant.local",
      "commit",
      "--allow-empty",
      "-m",
      "Mine",
    );
    const behind = await push();
    expect(behind.status).toBe("failed");
    expect(behind.status === "failed" ? behind.detail?.split("\n")[0] : undefined).toBe(
      "push status: not a fast-forward",
    );

    // The remote's own hook refuses a push that would fast-forward.
    git(repository, "pull", "--quiet", "--rebase", "origin", "main");
    writeFileSync(
      join(remote, "hooks", "pre-receive"),
      "#!/bin/sh\necho 'nope from hook'\nexit 1\n",
      {
        mode: 0o755,
      },
    );
    const refused = await push();
    expect(refused.status === "failed" ? refused.detail?.split("\n")[0] : undefined).toBe(
      "push status: refused by the remote",
    );
  });

  it("keeps no user name or token from a remote URL in what a failed push reports", async () => {
    const root = temporaryDirectory();
    const repository = createRepository(root);
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    const port = new GitMutationPort(
      {
        execFile: (file, args, environment, signal, stdin) =>
          args.includes("push")
            ? Promise.resolve({
                exitCode: 128,
                stdout: "",
                stderr:
                  "fatal: unable to access 'https://person:ghp_secret@github.com/octant/octant.git/': Could not resolve host: github.com",
              })
            : liveExecFile(file, args, environment, signal, stdin),
        pathExists: async (path) => existsSync(path),
      },
      {
        confinement: fake.confinement,
        temporaryDirectory: fake.temporaryDirectory,
        gitExecutable: "/usr/bin/git",
      },
    );
    const result = await port.push({
      checkoutRoot: repository,
      remote: "origin",
      localRef: "refs/heads/main",
      remoteRef: "refs/heads/main",
      confirmation: { remote: "origin", refspec: "refs/heads/main:refs/heads/main" },
    });
    expect(result).toMatchObject({
      status: "failed",
      detail:
        "fatal: unable to access 'https://github.com/octant/octant.git/': Could not resolve host: github.com",
    });
  });

  it("refuses a lease that is not a full object id before Git runs", async () => {
    const root = temporaryDirectory();
    const repository = createRepository(root);
    const port = new GitMutationPort(undefined, confinedOptions());
    await expect(
      port.push({
        checkoutRoot: repository,
        remote: "origin",
        localRef: "refs/heads/main",
        remoteRef: "refs/heads/main",
        confirmation: { remote: "origin", refspec: "refs/heads/main:refs/heads/main" },
        force: { mode: "with-lease", expectedRemoteOid: "--force" },
      }),
    ).resolves.toEqual({ status: "rejected", reason: "invalid-refspec" });
  });

  it("rejects an active index lock and broad, ambiguous, or force-shaped inputs before mutation", async () => {
    const root = temporaryDirectory();
    const repository = createRepository(root);
    writeFileSync(join(repository, ".git", "index.lock"), "locked");
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(port.stage({ checkoutRoot: repository, paths: ["README.md"] })).resolves.toEqual({
      status: "rejected",
      reason: "index-locked",
    });
    unlinkSync(join(repository, ".git", "index.lock"));
    for (const paths of [[], ["."], ["../outside"], ["/absolute"], ["--all"]]) {
      await expect(port.stage({ checkoutRoot: repository, paths })).resolves.toMatchObject({
        status: "rejected",
      });
    }
    await expect(
      port.push({
        checkoutRoot: repository,
        remote: "origin",
        localRef: "refs/heads/main",
        remoteRef: "refs/heads/main",
        confirmation: {
          remote: "other",
          refspec: "refs/heads/main:refs/heads/main",
        },
      }),
    ).resolves.toEqual({ status: "rejected", reason: "unconfirmed-target" });
    await expect(
      port.push({
        checkoutRoot: repository,
        remote: "origin",
        localRef: "+refs/heads/main",
        remoteRef: "refs/heads/main",
        confirmation: {
          remote: "origin",
          refspec: "+refs/heads/main:refs/heads/main",
        },
      }),
    ).resolves.toEqual({ status: "rejected", reason: "invalid-refspec" });
  });

  it("runs ordinary Git commands through Seatbelt without ambient GitHub tokens or prompts", async () => {
    vi.stubEnv("GITHUB_TOKEN", "secret");
    vi.stubEnv("GH_TOKEN", "secret");
    const environments: NodeJS.ProcessEnv[] = [];
    const files: string[] = [];
    const execFile = vi.fn(
      async (file: string, _args: readonly string[], environment: NodeJS.ProcessEnv) => {
        files.push(file);
        environments.push(environment);
        return { exitCode: 0, stdout: "/repo/.git/index.lock\n", stderr: "" };
      },
    );
    const options = confinedOptions();
    const port = new GitMutationPort(
      {
        execFile,
        pathExists: async () => false,
      },
      options,
    );

    await port.stage({ checkoutRoot: "/repo", paths: ["file.txt"] });

    expect(files[0]).toContain("sandbox-exec");
    expect(environments).not.toHaveLength(0);
    for (const environment of environments) {
      expect(environment).toMatchObject({
        GIT_TERMINAL_PROMPT: "0",
        GCM_INTERACTIVE: "Never",
      });
      expect(environment).not.toHaveProperty("GITHUB_TOKEN");
      expect(environment).not.toHaveProperty("GH_TOKEN");
    }
  });

  it("reverts only one explicit commit by creating a new commit", async () => {
    const root = temporaryDirectory();
    const repository = createRepository(root);
    writeFileSync(join(repository, "README.md"), "changed\n");
    git(repository, "add", "--", "README.md");
    git(repository, "commit", "-m", "change to revert");
    const target = gitOutput(repository, "rev-parse", "HEAD").trim();
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(
      port.revertCommit({ checkoutRoot: repository, oid: target }),
    ).resolves.toMatchObject({
      status: "applied",
      oid: expect.stringMatching(/^[a-f0-9]{40}$/),
    });

    expect(gitOutput(repository, "show", "HEAD:README.md")).toBe("initial\n");
    expect(gitOutput(repository, "rev-list", "--count", "HEAD").trim()).toBe("3");
  });

  it("restores listed paths from HEAD and leaves the rest of the checkout alone", async () => {
    const repository = createRepository(temporaryDirectory());
    writeFileSync(join(repository, "kept.txt"), "kept\n");
    git(repository, "add", "--", "kept.txt");
    git(repository, "commit", "-m", "add kept");
    writeFileSync(join(repository, "README.md"), "edited\n");
    writeFileSync(join(repository, "kept.txt"), "edited too\n");
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(port.discard({ checkoutRoot: repository, paths: ["README.md"] })).resolves.toEqual(
      { status: "applied" },
    );

    expect(readFileSync(join(repository, "README.md"), "utf8")).toBe("initial\n");
    // Everything the caller did not list keeps its uncommitted state.
    expect(readFileSync(join(repository, "kept.txt"), "utf8")).toBe("edited too\n");
  });

  it("drops a staged change for the listed path as well as the working-tree one", async () => {
    const repository = createRepository(temporaryDirectory());
    writeFileSync(join(repository, "README.md"), "staged edit\n");
    git(repository, "add", "--", "README.md");
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(port.discard({ checkoutRoot: repository, paths: ["README.md"] })).resolves.toEqual(
      { status: "applied" },
    );

    expect(gitOutput(repository, "status", "--porcelain").trim()).toBe("");
    expect(readFileSync(join(repository, "README.md"), "utf8")).toBe("initial\n");
  });

  it("discards a staged copy whose name contains brackets without touching uncommitted edits in a sibling file", async () => {
    const repository = createRepository(temporaryDirectory());
    writeFileSync(join(repository, "source.txt"), "copied body\n");
    writeFileSync(join(repository, "Report copy 1.txt"), "original sibling\n");
    git(repository, "add", "--", "source.txt", "Report copy 1.txt");
    git(repository, "commit", "-m", "add source and sibling");

    // Stage a copy with glob brackets in its filename and edit the matching sibling.
    writeFileSync(join(repository, "Report copy [1].txt"), "copied body\n");
    git(repository, "--literal-pathspecs", "add", "--", "Report copy [1].txt");
    writeFileSync(join(repository, "Report copy 1.txt"), "uncommitted sibling edit\n");

    const port = new GitMutationPort(undefined, confinedOptions());
    await expect(
      port.discard({ checkoutRoot: repository, paths: ["Report copy [1].txt"] }),
    ).resolves.toEqual({ status: "applied" });

    expect(readFileSync(join(repository, "Report copy 1.txt"), "utf8")).toBe(
      "uncommitted sibling edit\n",
    );
    expect(readFileSync(join(repository, "source.txt"), "utf8")).toBe("copied body\n");
    expect(gitOutput(repository, "status", "--porcelain")).not.toContain("Report copy [1].txt");
  });

  it("takes a path back out of the index while its edit survives in the working tree", async () => {
    const repository = createRepository(temporaryDirectory());
    writeFileSync(join(repository, "README.md"), "staged edit\n");
    git(repository, "add", "--", "README.md");
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(port.unstage({ checkoutRoot: repository, paths: ["README.md"] })).resolves.toEqual(
      { status: "applied" },
    );

    expect(gitOutput(repository, "diff", "--cached", "--name-only").trim()).toBe("");
    expect(gitOutput(repository, "status", "--porcelain").trimEnd()).toBe(" M README.md");
    expect(readFileSync(join(repository, "README.md"), "utf8")).toBe("staged edit\n");
  });

  it("refuses to unstage when it cannot tell an unborn branch from a failed probe", async () => {
    const repository = createRepository(temporaryDirectory());
    writeFileSync(join(repository, "README.md"), "staged edit\n");
    git(repository, "add", "--", "README.md");
    // A probe the command timeout aborted reports exactly as an unborn branch
    // does. Guessing wrong here does not merely unstage: against a repository
    // that has commits, dropping the path from the index leaves the file
    // deleted and untracked, so an indeterminate answer has to fail.
    const indeterminate: GitMutationDependencies = {
      execFile: async () => ({ exitCode: 128, stdout: "", stderr: "" }),
      pathExists: async () => false,
    };
    const port = new GitMutationPort(indeterminate, confinedOptions());

    await expect(port.unstage({ checkoutRoot: repository, paths: ["README.md"] })).resolves.toEqual(
      { status: "failed" },
    );

    expect(gitOutput(repository, "status", "--porcelain").trimEnd()).toBe("M  README.md");
  });

  it("takes a path back out of the index before the first commit exists", async () => {
    const repository = createEmptyRepository(temporaryDirectory());
    writeFileSync(join(repository, "README.md"), "first draft\n");
    git(repository, "add", "--", "README.md");
    // An edit after staging is what makes the unborn case awkward: the index
    // matches neither the file nor a HEAD that does not exist yet.
    writeFileSync(join(repository, "README.md"), "still drafting\n");
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(port.unstage({ checkoutRoot: repository, paths: ["README.md"] })).resolves.toEqual(
      { status: "applied" },
    );

    expect(gitOutput(repository, "status", "--porcelain").trimEnd()).toBe("?? README.md");
    expect(readFileSync(join(repository, "README.md"), "utf8")).toBe("still drafting\n");
  });

  it("rejects a discard path shaped like a Git option", async () => {
    const repository = createRepository(temporaryDirectory());
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(port.discard({ checkoutRoot: repository, paths: ["--hard"] })).resolves.toEqual({
      status: "rejected",
      reason: "invalid-paths",
    });
  });

  it("carries Git's own words when a commit has no identity to use", async () => {
    const repository = createEmptyRepository(temporaryDirectory());
    writeFileSync(join(repository, "README.md"), "draft");
    git(repository, "add", "--", "README.md");
    // The confined launch reproduces this by hiding the global config; a
    // probe says the checkout is usable while the commit itself has no
    // identity to put in it.
    const identityMissing: GitMutationDependencies = {
      execFile: async (file, args) =>
        args.includes("commit")
          ? {
              exitCode: 128,
              stdout: "",
              stderr: [
                "*** Please tell me who you are.",
                "fatal: unable to auto-detect email address (got 'unknown@octant.test')",
              ].join("\n"),
            }
          : {
              exitCode: 0,
              stdout: join(repository, ".git", "index.lock"),
              stderr: "",
            },
      pathExists: async () => false,
    };
    const port = new GitMutationPort(identityMissing, confinedOptions());

    const result = await port.commit({
      checkoutRoot: repository,
      message: "Exact message",
      stagedSummary: [{ path: "README.md", index: "A", worktree: " " }],
    });

    expect(result).toEqual({
      status: "failed",
      detail: expect.stringMatching(/unable to auto-detect email address|tell me who you are/i),
    });
  });

  it("fills a missing commit identity from the host profile", async () => {
    // A checkout whose identity lives only in the user's global config is the
    // common case OCT-263 records: confinement hides that file, so the host
    // profile is the only identity left to commit under.
    const root = temporaryDirectory();
    const repository = join(root, "repository");
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    writeFileSync(join(repository, "README.md"), "host identity fallback");
    git(repository, "add", "--", "README.md");
    const port = new GitMutationPort(undefined, {
      ...confinedOptions(),
      commitIdentity: () => ({ name: "Ada Lovelace", email: "ada@octant.test" }),
    });

    const result = await port.commit({
      checkoutRoot: repository,
      message: "Host identity fallback",
      stagedSummary: [{ path: "README.md", index: "A", worktree: " " }],
    });

    expect(result).toMatchObject({ status: "applied" });
    expect(gitOutput(repository, "log", "-1", "--format=%an <%ae>").trim()).toBe(
      "Ada Lovelace <ada@octant.test>",
    );
  });

  it("lets the checkout's own identity win over the host profile", async () => {
    const repository = createRepository(temporaryDirectory());
    writeFileSync(join(repository, "README.md"), "local identity");
    git(repository, "add", "--", "README.md");
    const port = new GitMutationPort(undefined, {
      ...confinedOptions(),
      commitIdentity: () => ({ name: "Host Profile", email: "host@octant.test" }),
    });

    const result = await port.commit({
      checkoutRoot: repository,
      message: "Local identity",
      stagedSummary: [{ path: "README.md", index: "A", worktree: " " }],
    });

    expect(result).toMatchObject({ status: "applied" });
    expect(gitOutput(repository, "log", "-1", "--format=%an <%ae>").trim()).toBe(
      "Octant Test <test@octant.local>",
    );
  });

  it("refuses a commit with no identity anywhere and says identity-missing", async () => {
    const root = temporaryDirectory();
    const repository = join(root, "repository");
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    writeFileSync(join(repository, "README.md"), "no identity");
    git(repository, "add", "--", "README.md");
    const port = new GitMutationPort(undefined, confinedOptions());

    const result = await port.commit({
      checkoutRoot: repository,
      message: "No identity",
      stagedSummary: [{ path: "README.md", index: "A", worktree: " " }],
    });

    expect(result).toEqual({ status: "rejected", reason: "identity-missing" });
  });

  it("gives a merge the host identity when the checkout has none", async () => {
    const root = temporaryDirectory();
    const repository = join(root, "repository");
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "--local", "user.name", "Checkout Author");
    git(repository, "config", "--local", "user.email", "author@octant.test");
    writeFileSync(join(repository, "README.md"), "initial");
    git(repository, "add", "--", "README.md");
    git(repository, "commit", "-m", "initial");
    git(repository, "checkout", "-b", "feature");
    writeFileSync(join(repository, "feature.txt"), "feature");
    git(repository, "add", "--", "feature.txt");
    git(repository, "commit", "-m", "feature");
    git(repository, "checkout", "main");
    // The checkout identity is removed after history exists so only the host
    // profile can name the author of the merge commit itself.
    git(repository, "config", "--local", "--unset", "user.name");
    git(repository, "config", "--local", "--unset", "user.email");
    const port = new GitMutationPort(undefined, {
      ...confinedOptions(),
      commitIdentity: () => ({ name: "Ada Lovelace", email: "ada@octant.test" }),
    });

    const result = await port.mergeBranch({
      checkoutRoot: repository,
      branch: "feature",
    });

    expect(result).toMatchObject({ status: "applied" });
    expect(gitOutput(repository, "log", "-1", "--format=%an <%ae>").trim()).toBe(
      "Ada Lovelace <ada@octant.test>",
    );
  });

  it("gives a revert the host identity when the checkout has none", async () => {
    const root = temporaryDirectory();
    const repository = join(root, "repository");
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "--local", "user.name", "Checkout Author");
    git(repository, "config", "--local", "user.email", "author@octant.test");
    writeFileSync(join(repository, "README.md"), "initial");
    git(repository, "add", "--", "README.md");
    git(repository, "commit", "-m", "initial");
    writeFileSync(join(repository, "doomed.txt"), "doomed");
    git(repository, "add", "--", "doomed.txt");
    git(repository, "commit", "-m", "add doomed");
    const target = gitOutput(repository, "rev-parse", "HEAD").trim();
    git(repository, "config", "--local", "--unset", "user.name");
    git(repository, "config", "--local", "--unset", "user.email");
    const port = new GitMutationPort(undefined, {
      ...confinedOptions(),
      commitIdentity: () => ({ name: "Ada Lovelace", email: "ada@octant.test" }),
    });

    const result = await port.revertCommit({
      checkoutRoot: repository,
      oid: target,
    });

    expect(result).toMatchObject({ status: "applied" });
    expect(gitOutput(repository, "log", "-1", "--format=%an <%ae>").trim()).toBe(
      "Ada Lovelace <ada@octant.test>",
    );
  });

  it("combines a partial host profile with the fields the checkout supplies", async () => {
    const root = temporaryDirectory();
    const repository = join(root, "repository");
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    // The checkout names an author but no address; a profile carrying only an
    // address must be able to complete that identity.
    git(repository, "config", "--local", "user.name", "Checkout Author");
    writeFileSync(join(repository, "README.md"), "combined identity");
    git(repository, "add", "--", "README.md");
    const port = new GitMutationPort(undefined, {
      ...confinedOptions(),
      commitIdentity: () => ({ email: "ada@octant.test" }) as never,
    });

    const result = await port.commit({
      checkoutRoot: repository,
      message: "Combined identity",
      stagedSummary: [{ path: "README.md", index: "A", worktree: " " }],
    });

    expect(result).toMatchObject({ status: "applied" });
    expect(gitOutput(repository, "log", "-1", "--format=%an <%ae>").trim()).toBe(
      "Checkout Author <ada@octant.test>",
    );
  });

  it("copies a checkout's staged, unstaged and untracked work onto a new worktree and leaves the source as it was", async () => {
    // A thread moving into its own worktree is this capture, a worktree made
    // at the captured head on a new branch, and the trees laid over it.
    const repository = createRepository(temporaryDirectory());
    writeFileSync(join(repository, "README.md"), "staged\n");
    git(repository, "add", "--", "README.md");
    writeFileSync(join(repository, "README.md"), "staged then edited\n");
    writeFileSync(join(repository, "notes.txt"), "untracked\n");
    const before = gitOutput(repository, "status", "--porcelain");
    const port = new GitMutationPort(undefined, confinedOptions());

    const captured = await port.snapshotWorkingTree({ checkoutRoot: repository, checkoutId });
    if (captured.status !== "captured") throw new Error("expected a capture");
    const head = gitOutput(repository, "rev-parse", "HEAD").trim();
    expect(captured.snapshot.head).toBe(head);
    const worktree = join(temporaryDirectory(), "moved");
    git(repository, "worktree", "add", "-b", "octant/moved", worktree, head);

    await expect(
      port.restoreWorkingTree({ checkoutRoot: worktree, snapshot: captured.snapshot }),
    ).resolves.toEqual({ status: "applied" });

    expect(readFileSync(join(worktree, "README.md"), "utf8")).toBe("staged then edited\n");
    expect(readFileSync(join(worktree, "notes.txt"), "utf8")).toBe("untracked\n");
    expect(gitOutput(worktree, "show", ":README.md")).toBe("staged\n");
    // The source keeps every change it had.
    expect(gitOutput(repository, "status", "--porcelain")).toBe(before);
    expect(readFileSync(join(repository, "README.md"), "utf8")).toBe("staged then edited\n");
  });

  it("names a dirty submodule and an untracked nested repository that a capture cannot copy", async () => {
    const root = temporaryDirectory();
    const library = createRepository(temporaryDirectory());
    const repository = createRepository(root);
    execFileSync(
      "git",
      [
        "-C",
        repository,
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        library,
        "vendor/lib",
      ],
      { stdio: "ignore" },
    );
    git(repository, "commit", "-m", "add submodule");
    const port = new GitMutationPort(undefined, confinedOptions());
    expect(await port.uncopyableNestedChanges({ checkoutRoot: repository })).toEqual({
      submodules: [],
      nestedRepositories: [],
    });

    writeFileSync(join(repository, "vendor/lib/README.md"), "changed inside\n");
    const nested = join(repository, "scratch");
    mkdirSync(nested);
    git(nested, "init", "--initial-branch=main");
    writeFileSync(join(nested, "notes.txt"), "nested\n");

    expect(await port.uncopyableNestedChanges({ checkoutRoot: repository })).toEqual({
      submodules: ["vendor/lib"],
      nestedRepositories: ["scratch"],
    });
  });

  it("skips ignored folders inside an untracked folder, as a capture does", async () => {
    const repository = createRepository(temporaryDirectory());
    writeFileSync(join(repository, ".gitignore"), "build/\n");
    git(repository, "add", ".gitignore");
    git(repository, "commit", "-m", "ignore build");
    const ignoredRepository = join(repository, "vendor", "build", "cache");
    mkdirSync(ignoredRepository, { recursive: true });
    git(ignoredRepository, "init", "--initial-branch=main");
    writeFileSync(join(repository, "vendor", "README.md"), "untracked parent\n");
    const port = new GitMutationPort(undefined, confinedOptions());

    expect(await port.uncopyableNestedChanges({ checkoutRoot: repository })).toEqual({
      submodules: [],
      nestedRepositories: [],
    });
  });

  it("skips an ignored folder whose name contains glob characters inside an untracked folder", async () => {
    const repository = createRepository(temporaryDirectory());
    writeFileSync(join(repository, ".gitignore"), "x\\*/\n");
    git(repository, "add", ".gitignore");
    git(repository, "commit", "-m", "ignore literal x* dir");
    const ignoredRepository = join(repository, "vendor", "x*", "cache");
    mkdirSync(ignoredRepository, { recursive: true });
    git(ignoredRepository, "init", "--initial-branch=main");
    writeFileSync(join(repository, "vendor", "README.md"), "untracked parent\n");
    const port = new GitMutationPort(undefined, confinedOptions());

    expect(await port.uncopyableNestedChanges({ checkoutRoot: repository })).toEqual({
      submodules: [],
      nestedRepositories: [],
    });
  });

  it("checks a folder named like a Git pathspec as itself, not as the path it spells", async () => {
    const repository = createRepository(temporaryDirectory());
    writeFileSync(join(repository, ".gitignore"), "build/\n");
    git(repository, "add", ".gitignore");
    git(repository, "commit", "-m", "ignore build");
    const nested = join(repository, ":build", "lib");
    mkdirSync(nested, { recursive: true });
    git(nested, "init", "--initial-branch=main");
    writeFileSync(join(nested, "notes.txt"), "nested\n");
    writeFileSync(join(repository, ":build", "README.md"), "untracked parent\n");
    const port = new GitMutationPort(undefined, confinedOptions());

    expect(await port.uncopyableNestedChanges({ checkoutRoot: repository })).toEqual({
      submodules: [],
      nestedRepositories: [":build/lib"],
    });
  });

  it("names a nested repository below a folder that is untracked as a whole", async () => {
    const repository = createRepository(temporaryDirectory());
    const nested = join(repository, "vendor", "lib");
    mkdirSync(nested, { recursive: true });
    git(nested, "init", "--initial-branch=main");
    writeFileSync(join(nested, "notes.txt"), "nested\n");
    writeFileSync(join(repository, "vendor", "README.md"), "untracked parent\n");
    const port = new GitMutationPort(undefined, confinedOptions());

    expect(await port.uncopyableNestedChanges({ checkoutRoot: repository })).toEqual({
      submodules: [],
      nestedRepositories: ["vendor/lib"],
    });
  });

  it.each(["selected", "folder", "index lock"] as const)(
    "preserves a newer staged version when the working file still matches the rewind preview (%s)",
    async (phase) => {
      const checkoutRoot = createRepository(temporaryDirectory());
      const file = join(checkoutRoot, "README.md");
      writeFileSync(file, "new staged version\n");
      const newer = gitOutput(checkoutRoot, "hash-object", "-w", "README.md").trim();
      writeFileSync(file, "initial\n");
      let staged = false;
      const port = new GitMutationPort(
        {
          execFile: async (command, args, environment, signal, stdin) => {
            const preflight = phase === "selected" ? "diff-files" : "ls-files";
            const atIndexWrite =
              !environment.GIT_INDEX_FILE &&
              (args.includes("restore") || args.includes("read-tree"));
            if (!staged && (phase === "index lock" ? atIndexWrite : args.includes(preflight))) {
              staged = true;
              git(checkoutRoot, "update-index", "--cacheinfo", "100644", newer, "README.md");
            }
            return liveExecFile(command, args, environment, signal, stdin);
          },
          pathExists: async (path) => existsSync(path),
        },
        confinedOptions(),
      );
      const capture = async () => {
        const result = await port.snapshotWorkingTree({ checkoutRoot, checkoutId });
        if (result.status !== "captured") throw new Error("Checkpoint missing");
        return result.snapshot;
      };
      const snapshot = await capture();
      writeFileSync(file, "turn staged version\n");
      git(checkoutRoot, "add", "README.md");
      writeFileSync(file, "working version\n");
      const result = await port.restoreWorkingTree({
        checkoutRoot,
        snapshot,
        expected: await capture(),
        ...(phase === "folder" ? {} : { paths: ["README.md"] }),
      });
      expect(staged).toBe(true);
      expect(result.status).not.toBe("applied");
      expect(gitOutput(checkoutRoot, "show", ":README.md")).toBe("new staged version\n");
      expect(readFileSync(file, "utf8")).toBe("working version\n");
    },
  );

  it.each([
    ["selected", "preflight"],
    ["folder", "preflight"],
    ["selected", "before index"],
    ["folder", "before index"],
    ["selected", "worktree only"],
    ["folder", "worktree only"],
    ["selected", "after index"],
    ["folder", "after index"],
  ] as const)("rechecks rewind authority before each %s write (%s)", async (scope, phase) => {
    const checkoutRoot = createRepository(temporaryDirectory());
    const file = join(checkoutRoot, "README.md");
    let current = true;
    const port = new GitMutationPort(
      {
        execFile: async (command, args, environment, signal, stdin) => {
          const result = await liveExecFile(command, args, environment, signal, stdin);
          if (
            (phase === "preflight" && args.includes("ls-tree")) ||
            ((phase === "before index" || phase === "worktree only") &&
              args.includes("diff-files")) ||
            (phase === "after index" && !environment.GIT_INDEX_FILE && args.includes("read-tree"))
          )
            current = false;
          return result;
        },
        pathExists: async (path) => existsSync(path),
      },
      confinedOptions(),
    );
    const original = await port.snapshotWorkingTree({ checkoutRoot, checkoutId });
    writeFileSync(file, "turn staged version\n");
    if (phase !== "worktree only") git(checkoutRoot, "add", "README.md");
    writeFileSync(file, "working version\n");
    const now = await port.snapshotWorkingTree({ checkoutRoot, checkoutId });
    if (original.status !== "captured" || now.status !== "captured")
      throw new Error("Checkpoint missing");
    const result = await port.restoreWorkingTree({
      checkoutRoot,
      snapshot: original.snapshot,
      expected: now.snapshot,
      ...(scope === "selected" ? { paths: ["README.md"] } : {}),
      current: () => current,
    });
    expect(current).toBe(false);
    expect(result).toEqual(
      phase === "after index"
        ? { status: "failed" }
        : { status: "rejected", reason: "stale-state" },
    );
    expect(gitOutput(checkoutRoot, "show", ":README.md")).toBe(
      phase === "preflight" || phase === "before index" ? "turn staged version\n" : "initial\n",
    );
    expect(readFileSync(file, "utf8")).toBe("working version\n");
  });

  it("preserves an editor save during the final index check of an unstaged rewind", async () => {
    const checkoutRoot = createRepository(temporaryDirectory());
    const file = join(checkoutRoot, "README.md");
    const port = new GitMutationPort(
      {
        execFile: async (command, args, environment, signal, stdin) => {
          if (!environment.GIT_INDEX_FILE && args.includes("write-tree"))
            writeFileSync(file, "saved by an editor\n");
          return liveExecFile(command, args, environment, signal, stdin);
        },
        pathExists: async (path) => existsSync(path),
      },
      confinedOptions(),
    );
    const original = await port.snapshotWorkingTree({ checkoutRoot, checkoutId });
    writeFileSync(file, "working version\n");
    const now = await port.snapshotWorkingTree({ checkoutRoot, checkoutId });
    if (original.status !== "captured" || now.status !== "captured")
      throw new Error("Checkpoint missing");
    await expect(
      port.restoreWorkingTree({
        checkoutRoot,
        snapshot: original.snapshot,
        expected: now.snapshot,
        paths: ["README.md"],
      }),
    ).resolves.toEqual({ status: "rejected", reason: "stale-state" });
    expect(readFileSync(file, "utf8")).toBe("saved by an editor\n");
    expect(gitOutput(checkoutRoot, "show", ":README.md")).toBe("initial\n");
  });

  it("refuses to overwrite an ignored file created during selective restore preflight", async () => {
    const checkoutRoot = createRepository(temporaryDirectory());
    const file = join(checkoutRoot, "README.md");
    const port = new GitMutationPort(
      {
        execFile: async (command, args, environment, signal, stdin) => {
          if (args.includes("diff-files") && !existsSync(file)) writeFileSync(file, "private");
          return liveExecFile(command, args, environment, signal, stdin);
        },
        pathExists: async (path) => existsSync(path),
      },
      confinedOptions(),
    );
    const original = await port.snapshotWorkingTree({ checkoutRoot, checkoutId });
    git(checkoutRoot, "rm", "README.md");
    writeFileSync(join(checkoutRoot, ".gitignore"), "README.md\n");
    const now = await port.snapshotWorkingTree({ checkoutRoot, checkoutId });
    if (original.status !== "captured" || now.status !== "captured")
      throw new Error("Checkpoint missing");
    await expect(
      port.restoreWorkingTree({
        checkoutRoot,
        snapshot: original.snapshot,
        paths: ["README.md"],
        expected: now.snapshot,
      }),
    ).resolves.toMatchObject({ status: "rejected" });
    expect(readFileSync(file, "utf8")).toBe("private");
    expect(gitOutput(checkoutRoot, "ls-files", "README.md")).toBe("");
  });

  it("refuses a selective restore that would remove an unselected staged ancestor or ignored file", async () => {
    const checkoutRoot = createRepository(temporaryDirectory());
    const port = new GitMutationPort(undefined, confinedOptions());
    const capture = async () => {
      const result = await port.snapshotWorkingTree({ checkoutRoot, checkoutId });
      if (result.status !== "captured") throw new Error("Checkpoint missing");
      return result.snapshot;
    };
    const parent = join(checkoutRoot, "nested");
    const child = join(parent, "file");
    mkdirSync(parent);
    writeFileSync(child, "initial");
    git(checkoutRoot, "add", "nested/file");
    const snapshot = await capture();
    rmSync(parent, { recursive: true });
    writeFileSync(parent, "only in the index");
    git(checkoutRoot, "add", "-A");
    rmSync(parent);
    mkdirSync(parent);
    writeFileSync(child, "current");
    const restore = async () =>
      port.restoreWorkingTree({
        checkoutRoot,
        snapshot,
        paths: ["nested/file"],
        expected: await capture(),
      });
    expect(await restore()).toMatchObject({ status: "rejected" });
    expect(gitOutput(checkoutRoot, "show", ":nested")).toBe("only in the index");
    expect(readFileSync(child, "utf8")).toBe("current");
    git(checkoutRoot, "rm", "--cached", "-f", "nested");
    writeFileSync(join(checkoutRoot, ".gitignore"), "nested/file\n");
    expect(await restore()).toMatchObject({ status: "rejected" });
    expect(readFileSync(child, "utf8")).toBe("current");
    expect(gitOutput(checkoutRoot, "ls-files", "nested")).toBe("");
  });

  it("checkpoints the working tree and puts every kind of change back on restore", async () => {
    const repository = createRepository(temporaryDirectory());
    writeFileSync(join(repository, "doomed.txt"), "doomed\n");
    git(repository, "add", "--", "doomed.txt");
    git(repository, "commit", "-m", "add doomed");
    writeFileSync(join(repository, "README.md"), "checkpointed\n");
    writeFileSync(join(repository, "untracked.txt"), "untracked\n");
    writeFileSync(join(repository, ".gitignore"), "ignored.txt\n");
    writeFileSync(join(repository, "ignored.txt"), "ignored\n");
    git(repository, "add", "--", "README.md");
    const port = new GitMutationPort(undefined, confinedOptions());

    const captured = await port.snapshotWorkingTree({ checkoutRoot: repository, checkoutId });
    expect(captured).toMatchObject({ status: "captured" });
    if (captured.status !== "captured") return;
    // Taking a checkpoint must leave the checkout exactly as the user had it,
    // staged set included.
    expect(gitOutput(repository, "status", "--porcelain").trim().split("\n")).toEqual([
      "M  README.md",
      "?? .gitignore",
      "?? untracked.txt",
    ]);

    // Every way an agent can change a checkout, then a restore.
    writeFileSync(join(repository, "README.md"), "clobbered\n");
    writeFileSync(join(repository, "untracked.txt"), "clobbered\n");
    writeFileSync(join(repository, "added.txt"), "added after\n");
    writeFileSync(join(repository, "ignored.txt"), "still mine\n");
    rmSync(join(repository, "doomed.txt"));

    await expect(
      port.restoreWorkingTree({ checkoutRoot: repository, snapshot: captured.snapshot }),
    ).resolves.toEqual({ status: "applied" });

    expect(readFileSync(join(repository, "README.md"), "utf8")).toBe("checkpointed\n");
    expect(readFileSync(join(repository, "untracked.txt"), "utf8")).toBe("untracked\n");
    expect(readFileSync(join(repository, "doomed.txt"), "utf8")).toBe("doomed\n");
    expect(existsSync(join(repository, "added.txt"))).toBe(false);
    // An ignored file is in no checkpoint, so a restore never touches it.
    expect(readFileSync(join(repository, "ignored.txt"), "utf8")).toBe("still mine\n");
    // The staged/unstaged split comes back too, not a flattened approximation.
    expect(gitOutput(repository, "status", "--porcelain").trim().split("\n")).toEqual([
      "M  README.md",
      "?? .gitignore",
      "?? untracked.txt",
    ]);
  });

  it("leaves the checkout untouched when a snapshot tree cannot be read", async () => {
    const repository = createRepository(temporaryDirectory());
    const port = new GitMutationPort(undefined, confinedOptions());
    const captured = await port.snapshotWorkingTree({ checkoutRoot: repository, checkoutId });
    expect(captured).toMatchObject({ status: "captured" });
    if (captured.status !== "captured") return;
    writeFileSync(join(repository, "README.md"), "edited after the checkpoint\n");

    await expect(
      port.restoreWorkingTree({
        checkoutRoot: repository,
        // Well-formed but absent, which is what a pruned or foreign snapshot
        // looks like by the time a restore is attempted.
        snapshot: { ...captured.snapshot, index: "a".repeat(40) },
      }),
    ).resolves.toEqual({ status: "rejected", reason: "invalid-commit" });

    // A refused restore must not have already overwritten the working tree.
    expect(readFileSync(join(repository, "README.md"), "utf8")).toBe(
      "edited after the checkpoint\n",
    );
  });

  it("refuses a restore that would overwrite a file the checkout now ignores", async () => {
    const repository = createRepository(temporaryDirectory());
    const port = new GitMutationPort(undefined, confinedOptions());
    writeFileSync(join(repository, "secrets.env"), "checkpointed\n");
    git(repository, "add", "--", "secrets.env");
    git(repository, "commit", "-m", "secrets");
    const captured = await port.snapshotWorkingTree({ checkoutRoot: repository, checkoutId });
    expect(captured).toMatchObject({ status: "captured" });
    if (captured.status !== "captured") return;

    // The ordinary life of a checked-in secret: taken out of Git, ignored, and
    // rewritten locally. It is now in the snapshot and ignored at the same time.
    git(repository, "rm", "--cached", "--", "secrets.env");
    writeFileSync(join(repository, ".gitignore"), "secrets.env\n");
    git(repository, "add", "--", ".gitignore");
    git(repository, "commit", "-m", "ignore secrets");
    writeFileSync(join(repository, "secrets.env"), "the only copy\n");

    await expect(
      port.restoreWorkingTree({ checkoutRoot: repository, snapshot: captured.snapshot }),
    ).resolves.toEqual({ status: "rejected", reason: "ignored-path-collision" });

    // The undo point a restore hands back is built with `git add -A`, which
    // skips ignored files, so overwriting this would have been irreversible.
    expect(readFileSync(join(repository, "secrets.env"), "utf8")).toBe("the only copy\n");
  });

  it("refuses a restore over an ignored file whose name contains glob characters even when a tracked file matches the glob", async () => {
    const repository = createRepository(temporaryDirectory());
    const port = new GitMutationPort(undefined, confinedOptions());
    writeFileSync(join(repository, "xa.log"), "tracked\n");
    writeFileSync(join(repository, "x*.log"), "checkpointed\n");
    git(repository, "add", "--", "xa.log", "x*.log");
    git(repository, "commit", "-m", "add logs");
    const captured = await port.snapshotWorkingTree({ checkoutRoot: repository, checkoutId });
    expect(captured).toMatchObject({ status: "captured" });
    if (captured.status !== "captured") return;

    // Keep `xa.log` tracked while taking only the literal `x*.log` out of the
    // index; without `--literal-pathspecs`, `git rm` itself expands `x*.log`.
    git(repository, "--literal-pathspecs", "rm", "--cached", "--", "x*.log");
    writeFileSync(join(repository, ".gitignore"), "*.log\n");
    git(repository, "add", "--", ".gitignore");
    git(repository, "commit", "-m", "ignore logs while keeping xa.log tracked");
    expect(gitOutput(repository, "ls-files", "--", "xa.log").trim()).toBe("xa.log");
    writeFileSync(join(repository, "x*.log"), "local ignored copy\n");

    await expect(
      port.restoreWorkingTree({ checkoutRoot: repository, snapshot: captured.snapshot }),
    ).resolves.toEqual({ status: "rejected", reason: "ignored-path-collision" });
    expect(readFileSync(join(repository, "x*.log"), "utf8")).toBe("local ignored copy\n");
  });

  it("refuses a restore onto a file now inside a submodule so local submodule edits stay intact", async () => {
    const repository = createRepository(temporaryDirectory());
    const library = createRepository(temporaryDirectory());
    writeFileSync(join(library, "config.toml"), "upstream = true\n");
    git(library, "add", "--", "config.toml");
    git(library, "commit", "-m", "add library config");

    mkdirSync(join(repository, "vendor", "lib"), { recursive: true });
    writeFileSync(join(repository, "vendor", "lib", "config.toml"), "old = true\n");
    git(repository, "add", "--", "vendor/lib/config.toml");
    git(repository, "commit", "-m", "regular directory");
    const port = new GitMutationPort(undefined, confinedOptions());
    const captured = await port.snapshotWorkingTree({ checkoutRoot: repository, checkoutId });
    expect(captured).toMatchObject({ status: "captured" });
    if (captured.status !== "captured") return;

    git(repository, "rm", "-rf", "--", "vendor/lib");
    git(repository, "commit", "-m", "remove regular directory");
    execFileSync(
      "git",
      [
        "-C",
        repository,
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        library,
        "vendor/lib",
      ],
      { stdio: "ignore" },
    );
    git(repository, "commit", "-m", "replace with submodule");
    writeFileSync(join(repository, "vendor", "lib", "config.toml"), "local submodule edit\n");

    await expect(
      port.restoreWorkingTree({ checkoutRoot: repository, snapshot: captured.snapshot }),
    ).resolves.toEqual({ status: "failed" });
    expect(readFileSync(join(repository, "vendor", "lib", "config.toml"), "utf8")).toBe(
      "local submodule edit\n",
    );
  });

  it("restores a file over an ignored directory that holds only tracked files, and refuses once an ignored file sits inside it", async () => {
    const repository = createRepository(temporaryDirectory());
    const port = new GitMutationPort(undefined, confinedOptions());
    writeFileSync(join(repository, "config"), "old file\n");
    git(repository, "add", "--", "config");
    git(repository, "commit", "-m", "config as file");
    const captured = await port.snapshotWorkingTree({ checkoutRoot: repository, checkoutId });
    expect(captured).toMatchObject({ status: "captured" });
    if (captured.status !== "captured") return;

    git(repository, "rm", "--", "config");
    mkdirSync(join(repository, "config"));
    writeFileSync(join(repository, "config", "default.toml"), "tracked = true\n");
    writeFileSync(join(repository, ".gitignore"), "config/\n");
    git(repository, "add", "-f", "--", ".gitignore", "config/default.toml");
    git(repository, "commit", "-m", "config as ignored dir with tracked file");

    // With an ignored local override present, restore must refuse.
    writeFileSync(join(repository, "config", "local.toml"), "secret override\n");
    await expect(
      port.restoreWorkingTree({ checkoutRoot: repository, snapshot: captured.snapshot }),
    ).resolves.toEqual({ status: "rejected", reason: "ignored-path-collision" });
    expect(readFileSync(join(repository, "config", "local.toml"), "utf8")).toBe(
      "secret override\n",
    );

    // Once only tracked files remain inside `config/`, restore succeeds.
    rmSync(join(repository, "config", "local.toml"));
    await expect(
      port.restoreWorkingTree({ checkoutRoot: repository, snapshot: captured.snapshot }),
    ).resolves.toEqual({ status: "applied" });
    expect(readFileSync(join(repository, "config"), "utf8")).toBe("old file\n");
  });

  it("restores over an ignored path the snapshot carries when nothing is there to lose", async () => {
    const repository = createRepository(temporaryDirectory());
    const port = new GitMutationPort(undefined, confinedOptions());
    writeFileSync(join(repository, "secrets.env"), "checkpointed\n");
    git(repository, "add", "--", "secrets.env");
    git(repository, "commit", "-m", "secrets");
    const captured = await port.snapshotWorkingTree({ checkoutRoot: repository, checkoutId });
    expect(captured).toMatchObject({ status: "captured" });
    if (captured.status !== "captured") return;

    git(repository, "rm", "--", "secrets.env");
    writeFileSync(join(repository, ".gitignore"), "secrets.env\n");
    git(repository, "add", "--", ".gitignore");
    git(repository, "commit", "-m", "ignore secrets");

    await expect(
      port.restoreWorkingTree({ checkoutRoot: repository, snapshot: captured.snapshot }),
    ).resolves.toEqual({ status: "applied" });

    expect(readFileSync(join(repository, "secrets.env"), "utf8")).toBe("checkpointed\n");
  });

  it("keeps a checkpoint restorable across a pruning garbage collection", async () => {
    const repository = createRepository(temporaryDirectory());
    writeFileSync(join(repository, "README.md"), "checkpointed\n");
    writeFileSync(join(repository, "untracked.txt"), "untracked\n");
    const port = new GitMutationPort(undefined, confinedOptions());

    const captured = await port.snapshotWorkingTree({ checkoutRoot: repository, checkoutId });
    expect(captured).toMatchObject({ status: "captured" });
    if (captured.status !== "captured") return;
    expect(checkpointRefs(repository, checkoutId)).toEqual([
      `refs/octant/checkpoints/${checkoutId}/${captured.anchorId}/index`,
      `refs/octant/checkpoints/${checkoutId}/${captured.anchorId}/worktree`,
    ]);

    // Move the checkout on so nothing but the anchors can reach the recorded
    // trees, then run the collection that used to eat them.
    git(repository, "checkout", "--", "README.md");
    rmSync(join(repository, "untracked.txt"));
    git(repository, "gc", "--prune=now");

    // Restoring a checkpoint from before the collection is the whole point.
    await expect(
      port.restoreWorkingTree({ checkoutRoot: repository, snapshot: captured.snapshot }),
    ).resolves.toEqual({ status: "applied" });
    expect(readFileSync(join(repository, "README.md"), "utf8")).toBe("checkpointed\n");
    expect(readFileSync(join(repository, "untracked.txt"), "utf8")).toBe("untracked\n");
  });

  it("releases only the capture it is asked to release, and scopes anchors to one checkout", async () => {
    const repository = createRepository(temporaryDirectory());
    const port = new GitMutationPort(undefined, confinedOptions());
    const sibling = "9c2f7a10-4d3b-4f61-8e05-1a7b6c3d2e94";

    // Two captures of an unchanged checkout record the identical trees. Each
    // still has to own its anchors, or releasing one strips the other.
    const first = await port.snapshotWorkingTree({ checkoutRoot: repository, checkoutId });
    const second = await port.snapshotWorkingTree({ checkoutRoot: repository, checkoutId });
    const other = await port.snapshotWorkingTree({ checkoutRoot: repository, checkoutId: sibling });
    expect(first).toMatchObject({ status: "captured" });
    expect(second).toMatchObject({ status: "captured" });
    expect(other).toMatchObject({ status: "captured" });
    if (first.status !== "captured" || second.status !== "captured") return;
    expect(second.snapshot).toEqual(first.snapshot);

    await port.releaseCheckpoint({
      checkoutRoot: repository,
      checkoutId,
      anchorId: second.anchorId,
    });

    expect(checkpointRefs(repository, checkoutId)).toEqual([
      `refs/octant/checkpoints/${checkoutId}/${first.anchorId}/index`,
      `refs/octant/checkpoints/${checkoutId}/${first.anchorId}/worktree`,
    ]);
    // A checkout sharing this object database keeps its own anchors.
    expect(checkpointRefs(repository, sibling)).toHaveLength(2);
    // The released capture's trees are still reachable through the anchors the
    // first capture kept, so the surviving checkpoint still restores.
    git(repository, "gc", "--prune=now");
    await expect(
      port.restoreWorkingTree({ checkoutRoot: repository, snapshot: first.snapshot }),
    ).resolves.toEqual({ status: "applied" });
  });

  it.each(["darwin", "linux"] as const)(
    "copies a linked worktree's scratch index through the confined launch on %s and cleans it up",
    async (platform) => {
      const root = temporaryDirectory();
      const repository = createRepository(root);
      const linked = join(root, "linked");
      git(repository, "worktree", "add", "--detach", linked);
      // The worktree's index lives in the parent's gitdir, outside the bound
      // root — exactly where a host-side copy would escape the sandbox.
      const gitdir = readFileSync(join(linked, ".git"), "utf8")
        .replace(/^gitdir:\s*/, "")
        .trim();
      writeFileSync(join(linked, "staged.txt"), "staged\n");
      git(linked, "add", "--", "staged.txt");

      const launches: { readonly file: string; readonly args: readonly string[] }[] = [];
      const fake = createFakeSandboxConfinement();
      directories.push(fake.root);
      const prepare = vi.spyOn(fake.confinement, "prepare");
      const port = new GitMutationPort(
        {
          execFile: (file, args, environment, signal, stdin) => {
            launches.push({ file, args });
            return liveExecFile(file, args, environment, signal, stdin);
          },
          pathExists: async (path) => existsSync(path),
        },
        {
          confinement: fake.confinement,
          platform,
          temporaryDirectory: fake.temporaryDirectory,
          gitExecutable: "/usr/bin/git",
        },
      );

      const captured = await port.snapshotWorkingTree({ checkoutRoot: linked, checkoutId });
      expect(captured).toMatchObject({ status: "captured" });
      if (captured.status !== "captured") return;

      // Every child — Git, the copy in, and the discard out — ran through the
      // confined launch; nothing touched the worktree's gitdir as this host
      // process.
      expect(launches).not.toHaveLength(0);
      expect(launches.every((launch) => launch.file === fake.sandboxPath)).toBe(true);
      const scratchOps = launches.filter((launch) =>
        launch.args.some((arg) => arg.includes("octant-checkpoint-index")),
      );
      expect(scratchOps.length).toBeGreaterThanOrEqual(2);
      const fileTools = prepare.mock.calls
        .map(([input]) => input)
        .filter((input) => /\/(cp|rm)$/.test(input.executable));
      expect(fileTools).toHaveLength(2);
      for (const input of fileTools) {
        if (platform === "linux") {
          expect(input.extraRules).toBeUndefined();
          expect(input.additionalWriteRoots).toEqual([gitdir]);
        } else {
          expect(input.extraRules).toContain(`(allow file-write* (subpath "${gitdir}"))`);
        }
      }

      // The scratch index is gone and the checkout kept its staged set.
      expect(
        readdirSync(gitdir).filter((name) => name.startsWith("octant-checkpoint-index")),
      ).toEqual([]);
      expect(gitOutput(linked, "status", "--porcelain").trimEnd()).toBe("A  staged.txt");

      // A restore on the same worktree exercises the other copy site.
      writeFileSync(join(linked, "staged.txt"), "edited later\n");
      writeFileSync(join(linked, "new.txt"), "new\n");
      await expect(
        port.restoreWorkingTree({ checkoutRoot: linked, snapshot: captured.snapshot }),
      ).resolves.toEqual({ status: "applied" });
      expect(readFileSync(join(linked, "staged.txt"), "utf8")).toBe("staged\n");
      expect(existsSync(join(linked, "new.txt"))).toBe(false);
      expect(gitOutput(linked, "status", "--porcelain").trimEnd()).toBe("A  staged.txt");
      expect(
        readdirSync(gitdir).filter((name) => name.startsWith("octant-checkpoint-index")),
      ).toEqual([]);
    },
  );

  // The port picks each grant by platform, so a test pinned to the machine it
  // runs on checks only one of them: this one passed on macOS and failed on
  // Linux CI, where a file tool binds the scratch index's directory instead.
  it.each(["darwin", "linux"] as const)(
    "each of the checkpoint's launches gets the profile today's builder makes for it on %s",
    async (platform) => {
      const root = temporaryDirectory();
      const repository = createRepository(root);
      const linked = join(root, "linked");
      git(repository, "worktree", "add", "--detach", linked);
      const gitdir = readFileSync(join(linked, ".git"), "utf8")
        .replace(/^gitdir:\s*/, "")
        .trim();
      writeFileSync(join(linked, "edited.txt"), "edited\n");
      const fake = createFakeSandboxConfinement();
      directories.push(fake.root);
      const prepared: ProcessConfinementPrepareInput[] = [];
      const port = new GitMutationPort(
        { execFile: liveExecFile, pathExists: async (path) => existsSync(path) },
        {
          confinement: {
            prepare: (input) => {
              prepared.push(input);
              return fake.confinement.prepare(input);
            },
          },
          platform,
          temporaryDirectory: fake.temporaryDirectory,
          gitExecutable: "/usr/bin/git",
        },
      );

      await expect(
        port.snapshotWorkingTree({ checkoutRoot: linked, checkoutId }),
      ).resolves.toMatchObject({ status: "captured" });

      // What today's builders hand the sandbox for one command, built afresh.
      const gitProfile = (args: ReadonlyArray<string>) => {
        let built: ProcessConfinementPrepareInput | undefined;
        prepareGitSeatbeltLaunch({
          confinement: {
            prepare: (input) => {
              built = input;
              return { command: input.executable, args: input.args };
            },
          },
          platform,
          gitExecutable: "/usr/bin/git",
          checkoutRoot: linked,
          args,
          temporaryDirectory: fake.temporaryDirectory,
          networkEgress: "allow",
          writable: true,
        });
        return built;
      };
      // A file tool reaches the linked worktree's scratch index through rules
      // on macOS and through a bound directory on Linux.
      const fileToolProfile = (input: ProcessConfinementPrepareInput) => {
        const extraRules =
          platform === "linux" ? [] : gitLinkedWorktreeMetadataRules(linked, { writable: true });
        const indexRoots = platform === "linux" ? [gitdir] : [];
        return {
          executable: input.executable,
          args: input.args,
          boundRoot: linked,
          temporaryDirectory: fake.temporaryDirectory,
          networkEgress: "none",
          allowFileReadStar: true,
          allowProcessExec: false,
          allowProcessFork: false,
          readRoots: [linked, dirname(input.executable), ...indexRoots],
          ...(indexRoots.length === 0 ? {} : { additionalWriteRoots: indexRoots }),
          ...(extraRules.length === 0 ? {} : { extraRules }),
        };
      };
      const isGit = (input: ProcessConfinementPrepareInput) => input.executable === "/usr/bin/git";
      // Each launch is prepared on its own; none shares another's profile.
      expect(
        prepared.map((input) => (isGit(input) ? input.args[2] : basename(input.executable))),
      ).toEqual(CHECKPOINT_LAUNCHES);
      for (const input of prepared)
        expect(input).toEqual(isGit(input) ? gitProfile(input.args) : fileToolProfile(input));
    },
  );

  it("a checkpoint anchors both trees in one transaction, or neither", async () => {
    const repository = createRepository(temporaryDirectory());
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    const refExists = (name: string) => {
      try {
        git(repository, "show-ref", "--verify", "--quiet", name);
        return true;
      } catch {
        return false;
      }
    };
    const transactions: string[] = [];
    let takeIndexName = false;
    let worktreeAnchorWritten: boolean | undefined;
    const port = new GitMutationPort(
      {
        execFile: async (file, args, environment, signal, stdin) => {
          const transaction = args.includes("update-ref") && args.includes("--stdin");
          const [worktreeName, indexName] = (stdin ?? "")
            .trim()
            .split("\n")
            .map((line) => line.split(" ")[1] ?? "");
          if (transaction) {
            transactions.push(stdin ?? "");
            // Something else already holds the index anchor's name.
            if (takeIndexName && indexName !== undefined)
              git(repository, "update-ref", indexName, "HEAD");
          }
          const result = await liveExecFile(file, args, environment, signal, stdin);
          if (transaction && takeIndexName && worktreeName !== undefined)
            worktreeAnchorWritten = refExists(worktreeName);
          return result;
        },
        pathExists: async (path) => existsSync(path),
      },
      {
        confinement: fake.confinement,
        temporaryDirectory: fake.temporaryDirectory,
        gitExecutable: "/usr/bin/git",
      },
    );

    await expect(
      port.snapshotWorkingTree({ checkoutRoot: repository, checkoutId }),
    ).resolves.toMatchObject({ status: "captured" });
    expect(transactions).toHaveLength(1);
    expect(transactions[0]).toMatch(
      /^create refs\/octant\/checkpoints\/\S+\/worktree [0-9a-f]{40,64}\ncreate refs\/octant\/checkpoints\/\S+\/index [0-9a-f]{40,64}\n$/,
    );
    expect(checkpointRefs(repository, checkoutId)).toHaveLength(2);

    takeIndexName = true;
    await expect(
      port.snapshotWorkingTree({ checkoutRoot: repository, checkoutId }),
    ).resolves.toEqual({ status: "failed" });
    // The transaction refused as a whole: the worktree anchor was never written.
    expect(worktreeAnchorWritten).toBe(false);
    expect(checkpointRefs(repository, checkoutId)).toHaveLength(2);
  });

  it("answers a capture before its scratch index is removed, and removes it after", async () => {
    const repository = createRepository(temporaryDirectory());
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    let releaseRemoval: (() => void) | undefined;
    const removalHeld = new Promise<void>((resolve) => {
      releaseRemoval = resolve;
    });
    let scratch: string | undefined;
    const port = new GitMutationPort(
      {
        execFile: async (file, args, environment, signal, stdin) => {
          const removal = args.indexOf("-f");
          if (removal !== -1) {
            scratch = args[removal + 1];
            await removalHeld;
          }
          return liveExecFile(file, args, environment, signal, stdin);
        },
        pathExists: async (path) => existsSync(path),
      },
      {
        confinement: fake.confinement,
        temporaryDirectory: fake.temporaryDirectory,
        gitExecutable: "/usr/bin/git",
      },
    );

    const capture = await port.captureWorkingTree({ checkoutRoot: repository, checkoutId });
    expect(capture.result).toMatchObject({ status: "captured" });
    expect(checkpointRefs(repository, checkoutId)).toHaveLength(2);
    await vi.waitFor(() => expect(scratch).toBeDefined());
    expect(existsSync(scratch ?? "")).toBe(true);
    releaseRemoval?.();
    await capture.removed;
    expect(existsSync(scratch ?? "")).toBe(false);
  });

  it("refuses to capture against a checkout id it cannot name a ref from", async () => {
    const repository = createRepository(temporaryDirectory());
    const port = new GitMutationPort(undefined, confinedOptions());

    // A snapshot with nowhere to anchor would be collected out from under the
    // turn that advertised it, so no snapshot is better than that one.
    await expect(
      port.snapshotWorkingTree({ checkoutRoot: repository, checkoutId: "../../refs/heads/main" }),
    ).resolves.toEqual({ status: "failed" });
    expect(gitOutput(repository, "for-each-ref", "--format=%(refname)", "refs/octant").trim()).toBe(
      "",
    );
  });

  it("refuses Plan git mutations the same sandbox flags as a Plan provider launch", async () => {
    let captured: Parameters<ProcessConfinementPort["prepare"]>[0] | undefined;
    const fake = createFakeSandboxConfinement();
    directories.push(fake.root);
    // Production constructs one shared port with no executionPolicy. Plan
    // confinement has to be a per-call flag, or a later non-Plan thread would
    // inherit a read-only git child — or a Plan thread would inherit a writable
    // one.
    const port = new GitMutationPort(undefined, {
      confinement: {
        prepare: (input) => {
          captured = input;
          return fake.confinement.prepare(input);
        },
      },
      // The assertions below read Seatbelt spellings; on other backends the
      // same metadata arrives as binds and `extraRules` is never written.
      platform: "darwin",
      temporaryDirectory: fake.temporaryDirectory,
      gitExecutable: "/usr/bin/git",
    });

    await port.stage({
      checkoutRoot: temporaryDirectory(),
      paths: ["README.md"],
      executionPolicy: "plan",
    });
    const planFlags = captured;
    expect(planFlags !== undefined && planFlags.writeBoundRoot === false).toBe(true);
    expect(planFlags !== undefined && planFlags.allowProcessExec === false).toBe(true);
    expect(planFlags !== undefined && planFlags.allowProcessFork === false).toBe(true);

    await port.stage({ checkoutRoot: temporaryDirectory(), paths: ["README.md"] });
    const defaultFlags = captured;
    expect(defaultFlags !== undefined && defaultFlags.writeBoundRoot !== false).toBe(true);
    expect(defaultFlags !== undefined && defaultFlags.allowProcessExec !== false).toBe(true);
    expect(defaultFlags !== undefined && defaultFlags.allowProcessFork !== false).toBe(true);

    // The flags above are not the whole posture. The linked-worktree rules
    // reach the profile through `extraRules`, which is appended last, and
    // Seatbelt resolves by last matching rule — so a write allow emitted there
    // outranks the `writeBoundRoot: false` this Plan launch just set. A Plan
    // stage could otherwise write the worktree's index and reach the parent
    // repository's shared objects and refs, outside the bound root.
    const worktree = linkedWorktreeCheckout();
    await port.stage({ checkoutRoot: worktree, paths: ["README.md"], executionPolicy: "plan" });
    const planRules = captured?.extraRules ?? [];
    expect(planRules.some((rule) => rule.includes("file-write"))).toBe(false);

    await port.stage({ checkoutRoot: worktree, paths: ["README.md"] });
    const writableRules = captured?.extraRules ?? [];
    expect(writableRules.some((rule) => rule.includes("file-write"))).toBe(true);
  });

  it("fails closed when Seatbelt confinement is unavailable", async () => {
    const port = new GitMutationPort(undefined, {
      platform: "linux",
      gitExecutable: "/usr/bin/git",
      temporaryDirectory: temporaryDirectory(),
    });
    await expect(
      port.stage({ checkoutRoot: temporaryDirectory(), paths: ["README.md"] }),
    ).resolves.toEqual({ status: "failed" });
  });

  it("switches a clean checkout to an existing local branch", async () => {
    const repository = createRepository(temporaryDirectory());
    git(repository, "branch", "feature");
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(
      port.switchBranch({ checkoutRoot: repository, branch: "feature", dirty: "refuse" }),
    ).resolves.toMatchObject({ status: "applied", oid: expect.stringMatching(/^[a-f0-9]{40}$/) });
    expect(gitOutput(repository, "branch", "--show-current").trim()).toBe("feature");
  });

  it("refuses a branch that is not an exact local ref", async () => {
    const repository = createRepository(temporaryDirectory());
    const port = new GitMutationPort(undefined, confinedOptions());

    for (const branch of ["missing", "main~1", "HEAD", "-bad"]) {
      await expect(
        port.switchBranch({ checkoutRoot: repository, branch, dirty: "refuse" }),
      ).resolves.toEqual({ status: "rejected", reason: "invalid-branch" });
    }
    expect(gitOutput(repository, "branch", "--show-current").trim()).toBe("main");
  });

  it("refuses a branch another worktree holds", async () => {
    const repository = createRepository(temporaryDirectory());
    git(repository, "branch", "held");
    const other = join(temporaryDirectory(), "other-worktree");
    git(repository, "worktree", "add", other, "held");
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(
      port.switchBranch({ checkoutRoot: repository, branch: "held", dirty: "refuse" }),
    ).resolves.toEqual({ status: "rejected", reason: "branch-in-use" });
    expect(gitOutput(repository, "branch", "--show-current").trim()).toBe("main");
    // The branch this very checkout already holds is never "in use elsewhere".
    git(repository, "switch", "-c", "here");
    await expect(
      port.switchBranch({ checkoutRoot: repository, branch: "here", dirty: "refuse" }),
    ).resolves.toMatchObject({ status: "applied" });
  });

  it("leaves a dirty tree alone when the caller asked to refuse", async () => {
    const repository = createRepository(temporaryDirectory());
    git(repository, "branch", "feature");
    writeFileSync(join(repository, "README.md"), "edited\n");
    writeFileSync(join(repository, "new.txt"), "untracked\n");
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(
      port.switchBranch({ checkoutRoot: repository, branch: "feature", dirty: "refuse" }),
    ).resolves.toEqual({ status: "rejected", reason: "dirty-checkout" });
    expect(gitOutput(repository, "branch", "--show-current").trim()).toBe("main");
    expect(readFileSync(join(repository, "README.md"), "utf8")).toBe("edited\n");
    expect(existsSync(join(repository, "new.txt"))).toBe(true);
    expect(gitOutput(repository, "stash", "list").trim()).toBe("");
  });

  it("stashes tracked and untracked work aside, then switches", async () => {
    const repository = createRepository(temporaryDirectory());
    git(repository, "branch", "feature");
    writeFileSync(join(repository, "README.md"), "edited\n");
    writeFileSync(join(repository, "new.txt"), "untracked\n");
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(
      port.switchBranch({ checkoutRoot: repository, branch: "feature", dirty: "stash" }),
    ).resolves.toMatchObject({ status: "applied" });
    expect(gitOutput(repository, "branch", "--show-current").trim()).toBe("feature");
    // The save stays put: the stash entry remains and nothing was popped back.
    expect(gitOutput(repository, "stash", "list").trim()).toContain("stash@{0}");
    const stash = gitOutput(repository, "stash", "show", "--include-untracked", "--name-only");
    expect(stash).toContain("README.md");
    expect(stash).toContain("new.txt");
  });

  it("keeps the stash and reports the failure when the switch itself fails", async () => {
    const repository = createRepository(temporaryDirectory());
    git(repository, "branch", "feature");
    // An ignored file whose ignored twin exists on the branch makes
    // `--no-overwrite-ignore` stop the switch after the stash happened.
    writeFileSync(join(repository, ".gitignore"), "built.txt\n");
    git(repository, "add", "--", ".gitignore");
    git(repository, "commit", "-m", "ignore built");
    git(repository, "switch", "feature");
    writeFileSync(join(repository, "built.txt"), "tracked\n");
    git(repository, "add", "--", "built.txt");
    git(repository, "commit", "-m", "tracked built");
    git(repository, "switch", "main");
    writeFileSync(join(repository, "built.txt"), "ignored\n");
    writeFileSync(join(repository, "README.md"), "edited\n");
    const port = new GitMutationPort(undefined, confinedOptions());

    const outcome = await port.switchBranch({
      checkoutRoot: repository,
      branch: "feature",
      dirty: "stash",
    });
    expect(outcome.status).toBe("failed");
    // The failure names where the work went: Git's stderr alone never would.
    if (outcome.status !== "failed" || outcome.detail === undefined)
      throw new Error("Expected a detail-carrying failure.");
    expect(outcome.detail).toContain("stash");
    expect(gitOutput(repository, "branch", "--show-current").trim()).toBe("main");
    expect(gitOutput(repository, "stash", "list").trim()).toContain("stash@{0}");
  });

  it("leaves a dirty tree untouched when it is asked for the branch it already holds", async () => {
    const repository = createRepository(temporaryDirectory());
    writeFileSync(join(repository, "README.md"), "edited\n");
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(
      port.switchBranch({ checkoutRoot: repository, branch: "main", dirty: "stash" }),
    ).resolves.toMatchObject({ status: "applied", branch: "main" });
    // Idempotent: no stash was made and the work is exactly where it was.
    expect(gitOutput(repository, "stash", "list").trim()).toBe("");
    expect(readFileSync(join(repository, "README.md"), "utf8")).toBe("edited\n");
  });

  it("makes a branch at the current commit and carries staged, unstaged and new files onto it", async () => {
    const repository = createRepository(temporaryDirectory());
    writeFileSync(join(repository, "staged.txt"), "staged\n");
    git(repository, "add", "--", "staged.txt");
    writeFileSync(join(repository, "README.md"), "edited\n");
    writeFileSync(join(repository, "new.txt"), "untracked\n");
    const before = gitOutput(repository, "status", "--porcelain");
    const head = gitOutput(repository, "rev-parse", "HEAD").trim();
    // A tracking rule of the person's must not point the branch at another's remote.
    git(repository, "config", "branch.autoSetupMerge", "always");
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(
      port.createBranch({ checkoutRoot: repository, branch: "feature/from-phone" }),
    ).resolves.toEqual({ status: "applied", oid: head, branch: "feature/from-phone" });
    expect(gitOutput(repository, "status", "--porcelain")).toBe(before);
    expect(gitOutput(repository, "rev-parse", "main").trim()).toBe(head);
    expect(gitOutput(repository, "stash", "list").trim()).toBe("");
    expect(gitOutput(repository, "for-each-ref", "--format=%(upstream)", "refs/heads").trim()).toBe(
      "",
    );
  });

  it("makes a branch in a linked worktree without moving the main checkout", async () => {
    const repository = createRepository(temporaryDirectory());
    const linked = join(temporaryDirectory(), "linked");
    git(repository, "worktree", "add", "-b", "held", linked);
    writeFileSync(join(linked, "README.md"), "edited\n");
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(
      port.createBranch({ checkoutRoot: linked, branch: "team/nested/name" }),
    ).resolves.toMatchObject({ status: "applied", branch: "team/nested/name" });
    expect(gitOutput(repository, "branch", "--show-current").trim()).toBe("main");
    expect(readFileSync(join(linked, "README.md"), "utf8")).toBe("edited\n");
  });

  it("refuses a branch name that is taken or that Git does not accept, moving nothing", async () => {
    const repository = createRepository(temporaryDirectory());
    git(repository, "branch", "taken");
    writeFileSync(join(repository, "README.md"), "edited\n");
    const port = new GitMutationPort(undefined, confinedOptions());

    for (const branch of ["taken", "main"])
      await expect(port.createBranch({ checkoutRoot: repository, branch })).resolves.toEqual({
        status: "rejected",
        reason: "branch-exists",
      });
    for (const branch of ["-bad", "a..b", "name.lock", "a/.hidden", "trailing.", "HEAD", "@{-1}"])
      await expect(port.createBranch({ checkoutRoot: repository, branch })).resolves.toEqual({
        status: "rejected",
        reason: "invalid-branch",
      });
    await expect(
      port.createBranch({ checkoutRoot: repository, branch: "fresh", current: () => false }),
    ).resolves.toEqual({ status: "rejected", reason: "stale-state" });
    expect(gitOutput(repository, "branch", "--show-current").trim()).toBe("main");
    expect(gitOutput(repository, "branch", "--list", "fresh").trim()).toBe("");
    expect(readFileSync(join(repository, "README.md"), "utf8")).toBe("edited\n");
  });

  it("refuses the stash and the switch when admission lapsed before the first write", async () => {
    const repository = createRepository(temporaryDirectory());
    git(repository, "branch", "feature");
    writeFileSync(join(repository, "README.md"), "edited\n");
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(
      port.switchBranch({
        checkoutRoot: repository,
        branch: "feature",
        dirty: "stash",
        current: () => false,
      }),
    ).resolves.toEqual({ status: "rejected", reason: "stale-state" });
    expect(gitOutput(repository, "stash", "list").trim()).toBe("");
    expect(gitOutput(repository, "branch", "--show-current").trim()).toBe("main");
    expect(readFileSync(join(repository, "README.md"), "utf8")).toBe("edited\n");
  });

  it("keeps the stash and names it when admission lapses between the stash and the switch", async () => {
    const repository = createRepository(temporaryDirectory());
    git(repository, "branch", "feature");
    writeFileSync(join(repository, "README.md"), "edited\n");
    const port = new GitMutationPort(undefined, confinedOptions());
    // Both stash-side checks admit, the switch check does not: the work
    // already saved is not the person's to lose, so the stash stays and says
    // so.
    let checks = 0;
    const outcome = await port.switchBranch({
      checkoutRoot: repository,
      branch: "feature",
      dirty: "stash",
      current: () => {
        checks += 1;
        return checks < 3;
      },
    });

    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed" || outcome.detail === undefined)
      throw new Error("Expected a detail-carrying failure.");
    expect(outcome.detail).toContain("stash");
    expect(gitOutput(repository, "branch", "--show-current").trim()).toBe("main");
    expect(gitOutput(repository, "stash", "list").trim()).toContain("stash@{0}");
  });

  it("refuses the stash when admission lapses while its commit identity resolves", async () => {
    const repository = createRepository(temporaryDirectory());
    git(repository, "branch", "feature");
    writeFileSync(join(repository, "README.md"), "edited\n");
    const port = new GitMutationPort(undefined, confinedOptions());
    // The first admission check passes; resolving the stash's identity runs
    // its own probes, and the answer may lapse during them — so the check
    // runs once more immediately before the stash write.
    let checks = 0;
    await expect(
      port.switchBranch({
        checkoutRoot: repository,
        branch: "feature",
        dirty: "stash",
        current: () => {
          checks += 1;
          return checks < 2;
        },
      }),
    ).resolves.toEqual({ status: "rejected", reason: "stale-state" });
    expect(gitOutput(repository, "stash", "list").trim()).toBe("");
    expect(gitOutput(repository, "branch", "--show-current").trim()).toBe("main");
    expect(readFileSync(join(repository, "README.md"), "utf8")).toBe("edited\n");
  });

  it("stashes with the host's configured identity when the checkout names none", async () => {
    const repository = createRepository(temporaryDirectory());
    git(repository, "config", "--unset", "user.name");
    git(repository, "config", "--unset", "user.email");
    git(repository, "branch", "feature");
    writeFileSync(join(repository, "README.md"), "edited\n");
    const port = new GitMutationPort(undefined, {
      ...confinedOptions(),
      commitIdentity: () => ({ name: "Octant Host", email: "host@octant.local" }),
    });

    await expect(
      port.switchBranch({ checkoutRoot: repository, branch: "feature", dirty: "stash" }),
    ).resolves.toMatchObject({ status: "applied" });
    // A stash is a commit: the identity overlay the host supplied is the
    // author recorded on it.
    expect(gitOutput(repository, "show", "-s", "--format=%an <%ae>", "stash@{0}").trim()).toBe(
      "Octant Host <host@octant.local>",
    );
  });

  it("refuses the stash when no commit identity can be resolved", async () => {
    const repository = createRepository(temporaryDirectory());
    git(repository, "config", "--unset", "user.name");
    git(repository, "config", "--unset", "user.email");
    git(repository, "branch", "feature");
    writeFileSync(join(repository, "README.md"), "edited\n");
    const port = new GitMutationPort(undefined, confinedOptions());

    await expect(
      port.switchBranch({ checkoutRoot: repository, branch: "feature", dirty: "stash" }),
    ).resolves.toEqual({ status: "rejected", reason: "identity-missing" });
    expect(gitOutput(repository, "stash", "list").trim()).toBe("");
    expect(gitOutput(repository, "branch", "--show-current").trim()).toBe("main");
  });

  it("refuses to stash on a status manifest it cannot bound", async () => {
    const repository = createRepository(temporaryDirectory());
    const writes: string[] = [];
    const dependencies: GitMutationDependencies = {
      execFile: async (_file, args) => {
        // Confinement wraps the launch, so `-C` is not fixed at index 0.
        const at = args.findIndex((arg) => arg === "-C");
        const command = (at === -1 ? args : args.slice(at + 2)).join(" ");
        if (
          command.startsWith("stash") ||
          command.startsWith("switch") ||
          command.startsWith("-c ")
        )
          writes.push(command);
        if (command === "rev-parse --path-format=absolute --git-path index.lock")
          return { exitCode: 0, stdout: `${repository}/.git/index.lock\n`, stderr: "" };
        if (command === "version")
          return { exitCode: 0, stdout: "git version 2.39.0\n", stderr: "" };
        if (command.startsWith("show-ref")) return { exitCode: 0, stdout: "", stderr: "" };
        if (command === "branch --show-current")
          return { exitCode: 0, stdout: "main\n", stderr: "" };
        if (command === "worktree list --porcelain")
          return {
            exitCode: 0,
            stdout: `worktree ${repository}\nHEAD ${"a".repeat(40)}\nbranch refs/heads/main\n\n`,
            stderr: "",
          };
        if (command.startsWith("status --porcelain"))
          return {
            exitCode: 0,
            stdout: `?? ${"nested/".repeat(80_000)}file\n`,
            stderr: "",
          };
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      pathExists: async () => false,
    };
    const port = new GitMutationPort(dependencies, confinedOptions());

    await expect(
      port.switchBranch({ checkoutRoot: repository, branch: "feature", dirty: "stash" }),
    ).resolves.toEqual({ status: "rejected", reason: "status-oversized" });
    expect(writes).toEqual([]);
  });
});

function createEmptyRepository(root: string): string {
  const repository = join(root, "repository");
  mkdirSync(repository);
  git(repository, "init", "--initial-branch=main");
  git(repository, "config", "user.name", "Octant Test");
  git(repository, "config", "user.email", "test@octant.local");
  return repository;
}

function createRepository(root: string): string {
  const repository = createEmptyRepository(root);
  writeFileSync(join(repository, "README.md"), "initial\n");
  git(repository, "add", "--", "README.md");
  git(repository, "commit", "-m", "initial");
  return repository;
}

/**
 * A checkout shaped like a linked worktree: its `.git` is a file naming a
 * gitdir inside another repository's "worktrees" directory, and the gitdir
 * carries Git's reciprocal record — a "gitdir" file pointing back at the
 * marker and a "commondir" naming the shared repository metadata. Both sit
 * outside the bound root, which is what makes the launch's out-of-root
 * metadata rules apply to it.
 */
function linkedWorktreeCheckout(): string {
  const root = temporaryDirectory();
  const checkout = join(root, "worktree");
  const gitdir = join(root, "main.git", "worktrees", "feature");
  mkdirSync(checkout);
  mkdirSync(gitdir, { recursive: true });
  writeFileSync(join(checkout, ".git"), `gitdir: ${gitdir}\n`);
  writeFileSync(join(gitdir, "gitdir"), `${join(checkout, ".git")}\n`);
  writeFileSync(join(gitdir, "commondir"), `${join(root, "main.git")}\n`);
  return checkout;
}

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "octant-git-mutation-"));
  directories.push(directory);
  return directory;
}

function git(root: string, ...args: string[]): void {
  execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
}

function checkpointRefs(root: string, id: string): string[] {
  return gitOutput(root, "for-each-ref", "--format=%(refname)", `refs/octant/checkpoints/${id}`)
    .split("\n")
    .filter((name) => name.length > 0);
}

function gitOutput(root: string, ...args: string[]): string {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
}

/** The production execFile shape, so recorded launches still really run. */
const liveExecFile: GitMutationDependencies["execFile"] = (
  file,
  args,
  environment,
  signal,
  stdin,
) =>
  new Promise((resolve) => {
    const child = execFile(
      file,
      [...args],
      { encoding: "utf8", env: environment, shell: false, signal, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({
          exitCode: error && typeof error.code === "number" ? error.code : error ? 1 : 0,
          stdout,
          stderr,
        });
      },
    );
    // As production does: a launch given input reads it and then its end.
    if (stdin !== undefined) {
      child.stdin?.on("error", () => {});
      child.stdin?.end(stdin);
    }
  });
