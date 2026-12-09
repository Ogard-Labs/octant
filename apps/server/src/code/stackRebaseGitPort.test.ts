import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { StackRebaseGitPort, type StackRebaseGitDependencies } from "./stackRebaseGitPort";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

function commit(cwd: string, file: string, content: string, message: string): string {
  writeFileSync(join(cwd, file), content);
  git(cwd, "add", file);
  git(cwd, "commit", "--quiet", "--message", message);
  return git(cwd, "rev-parse", "HEAD").trim();
}

/**
 * A published two-layer stack (`a` on `main`, `b` on `a`), then `main` moves
 * on, as it does when another pull request lands below the stack.
 */
function publishedStack() {
  const root = mkdtempSync(join(tmpdir(), "octant-stack-rebase-"));
  directories.push(root);
  const remote = join(root, "remote.git");
  execFileSync("git", ["init", "--quiet", "--bare", "--initial-branch=main", remote]);
  const repository = join(root, "repository");
  execFileSync("git", ["clone", "--quiet", remote, repository], { stdio: "ignore" });
  git(repository, "config", "user.name", "Octant Test");
  git(repository, "config", "user.email", "test@octant.local");
  git(repository, "checkout", "--quiet", "-b", "main");
  commit(repository, "base.txt", "base\n", "Base");
  git(repository, "checkout", "--quiet", "-b", "a");
  const a = commit(repository, "a.txt", "a\n", "Layer a");
  git(repository, "checkout", "--quiet", "-b", "b");
  const b = commit(repository, "b.txt", "b\n", "Layer b");
  git(repository, "checkout", "--quiet", "main");
  git(repository, "push", "--quiet", "origin", "main", "a", "b");
  const main = commit(repository, "main.txt", "later\n", "Main moves on");
  git(repository, "push", "--quiet", "origin", "main");
  const remoteHead = (branch: string) => git(remote, "rev-parse", `refs/heads/${branch}`).trim();
  return { root, remote, repository, a, b, main, remoteHead };
}

function port(root: string) {
  return new StackRebaseGitPort({ scratchRoot: join(root, "scratch") });
}

describe("StackRebaseGitPort", () => {
  it("rebases every layer onto the one below and pushes them all, leaving no scratch behind", async () => {
    const stack = publishedStack();
    // A thread checkout holds `b`; it is named, never reset.
    const checkout = join(stack.root, "thread-b");
    git(stack.repository, "worktree", "add", "--quiet", checkout, "b");

    const result = await port(stack.root).rebase(
      {
        repositoryRoot: stack.repository,
        git: "host",
        baseRepository: "origin",
        baseBranch: "main",
        layers: [
          { number: 1, branch: "a", headSha: stack.a, repository: "origin" },
          { number: 2, branch: "b", headSha: stack.b, repository: "origin" },
        ],
      },
      new AbortController().signal,
    );

    expect(result.status).toBe("rebased");
    if (result.status !== "rebased") return;
    expect(result.baseTip).toBe(stack.main);
    expect(result.divergedBranches).toEqual(["b"]);
    const [first, second] = result.layers;
    expect(first?.newHead).toBe(stack.remoteHead("a"));
    expect(second?.newHead).toBe(stack.remoteHead("b"));
    expect(git(stack.remote, "rev-parse", "refs/heads/a~1").trim()).toBe(stack.main);
    expect(git(stack.remote, "rev-parse", "refs/heads/b~1").trim()).toBe(first?.newHead);
    expect(git(checkout, "rev-parse", "HEAD").trim()).toBe(stack.b);
    expect(git(stack.repository, "for-each-ref", "refs/octant/").trim()).toBe("");
    expect(readdirSync(join(stack.root, "scratch"))).toEqual([]);
    expect(git(stack.repository, "worktree", "list").trim().split("\n")).toHaveLength(2);
  });

  it("pushes nothing and names the layer and its paths when a layer conflicts", async () => {
    const stack = publishedStack();
    git(stack.repository, "checkout", "--quiet", "main");
    commit(stack.repository, "a.txt", "main's own a\n", "Main writes a.txt too");
    git(stack.repository, "push", "--quiet", "origin", "main");

    const result = await port(stack.root).rebase(
      {
        repositoryRoot: stack.repository,
        git: "host",
        baseRepository: "origin",
        baseBranch: "main",
        layers: [
          { number: 1, branch: "a", headSha: stack.a, repository: "origin" },
          { number: 2, branch: "b", headSha: stack.b, repository: "origin" },
        ],
      },
      new AbortController().signal,
    );

    expect(result).toMatchObject({ status: "conflict", number: 1, paths: ["a.txt"] });
    expect(stack.remoteHead("a")).toBe(stack.a);
    expect(stack.remoteHead("b")).toBe(stack.b);
    expect(git(stack.repository, "for-each-ref", "refs/octant/").trim()).toBe("");
    expect(
      existsSync(join(stack.root, "scratch")) ? readdirSync(join(stack.root, "scratch")) : [],
    ).toEqual([]);
  });

  it("moves no layer when one branch moved on GitHub after it was read", async () => {
    const stack = publishedStack();
    const elsewhere = join(stack.root, "elsewhere");
    execFileSync("git", ["clone", "--quiet", "--branch", "b", stack.remote, elsewhere], {
      stdio: "ignore",
    });
    git(elsewhere, "config", "user.name", "Someone Else");
    git(elsewhere, "config", "user.email", "else@octant.local");
    // Someone pushes to `b` between the read and the push.
    const dependencies: StackRebaseGitDependencies = {
      execFile: (file, args, environment, signal) => {
        if (args.includes("push")) {
          commit(elsewhere, "late.txt", "late\n", "Pushed meanwhile");
          git(elsewhere, "push", "--quiet", "origin", "b");
        }
        return new Promise((resolve) =>
          execFile(
            file,
            [...args],
            { encoding: "utf8", env: environment, signal },
            (error, stdout, stderr) =>
              resolve({ exitCode: error === null ? 0 : 1, stdout, stderr }),
          ),
        );
      },
    };
    const late = new StackRebaseGitPort({ scratchRoot: join(stack.root, "scratch") }, dependencies);

    const result = await late.rebase(
      {
        repositoryRoot: stack.repository,
        git: "host",
        baseRepository: "origin",
        baseBranch: "main",
        layers: [
          { number: 1, branch: "a", headSha: stack.a, repository: "origin" },
          { number: 2, branch: "b", headSha: stack.b, repository: "origin" },
        ],
      },
      new AbortController().signal,
    );

    expect(result).toMatchObject({ status: "push-refused", moved: [] });
    expect(stack.remoteHead("a")).toBe(stack.a);
    expect(stack.remoteHead("b")).toBe(git(elsewhere, "rev-parse", "HEAD").trim());
  });

  it("refuses a layer whose branch moved since the person confirmed it, before any rebase", async () => {
    const stack = publishedStack();
    const result = await port(stack.root).rebase(
      {
        repositoryRoot: stack.repository,
        git: "host",
        baseRepository: "origin",
        baseBranch: "main",
        layers: [{ number: 1, branch: "a", headSha: stack.b, repository: "origin" }],
      },
      new AbortController().signal,
    );
    expect(result).toEqual({ status: "stale", number: 1, baseTip: stack.main });
    expect(stack.remoteHead("a")).toBe(stack.a);
  });

  it("answers up to date and pushes nothing when the stack already sits on its base", async () => {
    const stack = publishedStack();
    const result = await port(stack.root).rebase(
      {
        repositoryRoot: stack.repository,
        git: "host",
        baseRepository: "origin",
        baseBranch: "a",
        layers: [{ number: 2, branch: "b", headSha: stack.b, repository: "origin" }],
      },
      new AbortController().signal,
    );
    expect(result).toEqual({ status: "up-to-date", baseTip: stack.a });
    expect(stack.remoteHead("b")).toBe(stack.b);
  });
});
