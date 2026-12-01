import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeGitHistoryQuery } from "../../packages/contracts/src/gitHistory";
import { GitHistoryPort } from "../../apps/server/src/code/gitHistoryPort";
import { GitMutationPort } from "../../apps/server/src/code/gitMutationPort";
import { GitObservationPort } from "../../apps/server/src/code/gitObservationPort";
import { createManagedWorktreeNodePorts } from "../../apps/server/src/code/managedWorktreeNodePorts";
import { GitEnvironmentPort } from "../../apps/server/src/gitEnvironmentPort";
import { createGitSeatbeltConfinement, prepareGitSeatbeltLaunch } from "../../apps/server/src/process/gitSeatbeltLaunch";

const root = mkdtempSync(join(tmpdir(), "octant-windows-git-"));
const repo = join(root, "repo");
mkdirSync(repo);
const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", windowsHide: true }).trim();
const capture = async (run: () => Promise<{ readonly status: string }>) => {
  try {
    return (await run()).status;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};
try {
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Octant Fixture");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "core.autocrlf", "false");
  git("config", "commit.gpgSign", "false");
  writeFileSync(join(repo, "sample.txt"), "before\n");
  git("add", "--", "sample.txt");
  git("commit", "-q", "-m", "initial");
  const head = git("rev-parse", "HEAD");
  writeFileSync(join(repo, "sample.txt"), "after\n");
  git("add", "--", "sample.txt");
  const cli = { version: git("--version"), status: git("status", "--short"), diff: git("diff", "--cached", "--stat"), log: git("log", "-1", "--format=%s") };
  const id = "1e4d8b52-0c37-4a91-9f26-8b3d5c7e0a14";
  const query = decodeGitHistoryQuery({ kind: "history", threadId: id, checkoutId: id });
  const observation = await capture(() => new GitObservationPort().observe(repo));
  const diff = await capture(() => new GitObservationPort().readDiff({ checkoutRoot: repo, scope: { kind: "staged" } }));
  const history = await capture(() => new GitHistoryPort().read(repo, query));
  const environment = await capture(() => new GitEnvironmentPort().observe(repo));
  const commit = await capture(() => new GitMutationPort().commit({
    checkoutRoot: repo, message: "complete fixture", stagedSummary: [{ path: "sample.txt", index: "M", worktree: " " }], executionPolicy: "full-access",
  }));
  const worktree = await capture(() => createManagedWorktreeNodePorts().git.addWorktree({
    repositoryRoot: repo, targetPath: join(root, "worktree"), branchIntent: "windows-probe", startPoint: head,
  }));
  let launch: string;
  try {
    const prepared = prepareGitSeatbeltLaunch({
      ...createGitSeatbeltConfinement(), checkoutRoot: repo, args: ["-C", repo, "status"],
    });
    launch = prepared.command;
  } catch (error) {
    launch = error instanceof Error ? error.message : String(error);
  }
  console.log(JSON.stringify({ cli, observation, diff, history, environment, commit, worktree, launch, headChanged: git("rev-parse", "HEAD") !== head, staged: git("diff", "--cached", "--name-only") }));
} finally {
  rmSync(root, { recursive: true, force: true });
}
