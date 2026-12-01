import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { decodeGitHistoryQuery } from "../../packages/contracts/src/gitHistory";
import { GitHistoryPort } from "../../apps/server/src/code/gitHistoryPort";
import { GitMutationPort } from "../../apps/server/src/code/gitMutationPort";
import { GitObservationPort } from "../../apps/server/src/code/gitObservationPort";
import { GitEnvironmentPort } from "../../apps/server/src/gitEnvironmentPort";
import { createGitSeatbeltConfinement, prepareGitSeatbeltLaunch } from "../../apps/server/src/process/gitSeatbeltLaunch";

const root = mkdtempSync(join(tmpdir(), "octant-windows-git-"));
const repo = join(root, "repo");
mkdirSync(repo);
const tracePath = join(root, "trace.jsonl");
process.env.GIT_TRACE2_EVENT = tracePath;
const { createManagedWorktreeNodePorts } = await import("../../apps/server/src/code/managedWorktreeNodePorts");
const port = createManagedWorktreeNodePorts().git;
const signal = new AbortController().signal;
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
  const worktree = await capture(() => port.addWorktree({
    repositoryRoot: repo, targetPath: join(root, "worktree"), branchIntent: "windows-probe", startPoint: head,
  }, signal));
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
  if (worktree !== "created") throw new Error("The existing worktree port did not create the fixture.");
  for (let folder = 0; folder < 120; folder += 1) {
    const path = join(repo, "d" + folder);
    mkdirSync(path);
    for (let index = 0; index < 100; index += 1) writeFileSync(join(path, "f" + index), "fixture " + folder + "/" + index + "\n");
  }
  git("add", "-A");
  git("commit", "-q", "-m", "large fixture");
  const startPoint = git("rev-parse", "HEAD");
  const samples = { optOut: [], automatic: [] } as Record<"optOut" | "automatic", number[]>;
  const workerCounts = { optOut: [], automatic: [] } as Record<"optOut" | "automatic", number[]>;
  for (let index = 0; index < 6; index += 1) {
    for (const mode of (index % 2 === 0 ? ["optOut", "automatic"] : ["automatic", "optOut"]) as Array<"optOut" | "automatic">) {
      if (mode === "optOut") git("config", "--local", "checkout.workers", "1");
      const targetPath = join(root, "large-" + mode + "-" + index);
      const branchIntent = "benchmark/" + mode + "-" + index;
      const traceBefore = readFileSync(tracePath, "utf8").length;
      const start = performance.now();
      const result = await port.addWorktree({ repositoryRoot: repo, targetPath, branchIntent, startPoint }, signal);
      samples[mode].push(performance.now() - start);
      if (result.status !== "created" || git("-C", targetPath, "rev-parse", "HEAD") !== startPoint ||
          git("-C", targetPath, "symbolic-ref", "--short", "HEAD") !== branchIntent ||
          git("-C", targetPath, "status", "--porcelain") !== "" ||
          readFileSync(join(targetPath, "d119", "f99"), "utf8") !== "fixture 119/99\n") {
        throw new Error(mode + " changed the linked checkout result");
      }
      const trace = readFileSync(tracePath, "utf8").slice(traceBefore).split(/\r?\n/u).filter(Boolean)
        .map((line) => JSON.parse(line));
      workerCounts[mode].push(trace.filter((event) => event.event === "child_start" &&
        Array.isArray(event.argv) && event.argv.includes("checkout--worker")).length);
      git("worktree", "remove", targetPath);
      if (mode === "optOut") git("config", "--local", "--unset", "checkout.workers");
    }
  }
  const median = (values: number[]) => Math.round((values.toSorted((a,b) => a-b).slice(2,4).reduce((a,b) => a+b,0) / 2) * 10) / 10;
  console.log(JSON.stringify({ worktreePort: true, parallelism: availableParallelism(), sameCheckout: true, medians: { optOut: median(samples.optOut), automatic: median(samples.automatic) }, workerCounts }));
  if (workerCounts.optOut.some(Boolean) || (availableParallelism() > 1 && workerCounts.automatic.some((count) => count === 0))) throw new Error("Checkout worker selection did not follow the repository preference.");
} finally {
  rmSync(root, { recursive: true, force: true });
}
