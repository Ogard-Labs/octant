import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

if (process.platform !== "win32") throw new Error("This benchmark needs native Windows.");
const root = mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), "octant-git-baseline-"));
const repo = join(root, "repo");
mkdirSync(repo);
const env = { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_CONFIG_GLOBAL: "NUL", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" };
const noAuto = ["-c", "gc.auto=0", "-c", "maintenance.auto=false"];
const outputs = new Map<string, number[]>();
function git(args: string[], options: { allowFailure?: boolean; trace?: string } = {}) {
  const at = performance.now();
  const result = Bun.spawnSync(["git", ...args], {
    cwd: repo,
    env: { ...env, ...(options.trace ? { GIT_TRACE2_EVENT: options.trace } : {}) },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 30_000,
  });
  const ms = performance.now() - at;
  if (result.exitCode !== 0 && !options.allowFailure) throw new Error(args.join(" ") + ": " + result.stderr.toString().slice(0, 400));
  return { ms, stdout: result.stdout.toString(), status: result.exitCode };
}
function note(name: string, run: () => unknown) {
  const at = performance.now();
  const result = run();
  const series = outputs.get(name) ?? [];
  series.push(performance.now() - at);
  outputs.set(name, series);
  return result;
}
function report(values: number[]) {
  const ordered = [...values].sort((a,b) => a-b);
  return { n: ordered.length, medianMs: Number((ordered[Math.floor(ordered.length / 2)] ?? 0).toFixed(1)), p90Ms: Number((ordered[Math.ceil(ordered.length * 0.9) - 1] ?? 0).toFixed(1)) };
}
const baselineArgs = {
  status: ["status", "--porcelain=v1", "-z", "--untracked-files=normal"],
  diff: ["diff", "--no-ext-diff", "--no-color", "HEAD", "--"],
  numstat: ["diff", "--numstat", "-z", "--no-ext-diff", "--no-color", "HEAD", "--"],
  log: ["log", "--topo-order", "--no-decorate", "-z", "--format=%H%x00%P%x00%at%x00%s", "--max-count=51", "HEAD", "--"],
};
try {
  console.log(JSON.stringify({ git: git(["--version"]).stdout.trim(), platform: process.platform, commit: process.env.GITHUB_SHA, tracked: 12000, untracked: 1200, changed: 40 }));
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.name", "Octant Benchmark"]);
  git(["config", "user.email", "fixture@example.invalid"]);
  git(["config", "core.autocrlf", "false"]);
  git(["config", "commit.gpgSign", "false"]);
  git(["remote", "add", "origin", join(root, "local-origin")]);
  git(["config", "branch.main.remote", "origin"]);
  git(["config", "branch.main.merge", "refs/heads/main"]);
  for (let dir = 0; dir < 120; dir += 1) {
    const folder = join(repo, "d" + dir);
    mkdirSync(folder);
    for (let index = 0; index < 100; index += 1) writeFileSync(join(folder, "f" + index), "fixture " + dir + "/" + index + "\n");
  }
  git(["add", "-A"]);
  git(["commit", "-q", "--message", "seed"]);
  for (let i = 0; i < 60; i += 1) git(["commit", "-q", "--allow-empty", "--message", "history " + i]);
  const head = git(["rev-parse", "HEAD"]).stdout.trim();
  const makeDirty = () => {
    for (let dir = 0; dir < 40; dir += 1) writeFileSync(join(repo, "d" + dir, "f0"), "edited " + dir + "\n");
  };
  const unknown = join(repo, "untracked");
  mkdirSync(unknown);
  for (let i = 0; i < 1200; i += 1) writeFileSync(join(unknown, "u" + i), "");
  makeDirty();
  for (const args of Object.values(baselineArgs)) git(args);
  for (let sample = 0; sample < 9; sample += 1) {
    note("launch", () => git(["--version"]));
    const pairs = sample % 2 === 0 ? [["default", []], ["no-auto", noAuto]] : [["no-auto", noAuto], ["default", []]];
    for (const [mode, flags] of pairs as Array<[string, string[]]>) {
      for (const [name, args] of Object.entries(baselineArgs)) {
        note(mode + "." + name, () => git([...flags, ...args]));
      }
      note(mode + ".observation-sequence", () => {
        for (const args of [
          ["rev-parse", "--show-toplevel"], ["rev-parse", "--verify", "HEAD"],
          ["symbolic-ref", "--quiet", "--short", "HEAD"], baselineArgs.status, baselineArgs.diff,
          baselineArgs.numstat, ["remote", "-v"], ["config", "--get", "branch.main.remote"],
          ["config", "--get", "branch.main.merge"], ["worktree", "list", "--porcelain", "-z"],
        ]) git([...flags, ...args]);
      });
      git(["add", "--", "d0/f0"]);
      note(mode + ".commit", () => git([...flags, "commit", "--message", "benchmark edit"]));
      git(["reset", "--hard", head]);
      makeDirty();
      const target = join(root, "wt-" + sample + "-" + mode);
      note(mode + ".worktree", () => git([...flags, "worktree", "add", "--detach", target, head]));
      git(["worktree", "remove", "--force", target]);
    }
  }
  for (const [mode, flags] of [["default", []], ["no-auto", noAuto]] as Array<[string, string[]]>) {
    const trace = join(root, mode + ".jsonl");
    git(["add", "--", "d0/f0"]);
    git([...flags, "commit", "--message", "trace edit"], { trace });
    const children = readFileSync(trace, "utf8").split(/\r?\n/u).filter(Boolean).map((line) => JSON.parse(line)).filter((event) => event.event === "child_start").map((event) => event.argv);
    console.log(JSON.stringify({ mode, commitChildren: children }));
    git(["reset", "--hard", head]);
    makeDirty();
  }
  const sameReads = Object.values(baselineArgs).every((args) => git(args).stdout === git([...noAuto, ...args]).stdout);
  if (!sameReads) throw new Error("Candidate changed Git results");
  console.log(JSON.stringify({ sameReads, measurements: Object.fromEntries([...outputs].map(([name, values]) => [name, report(values)])) }));
} finally {
  rmSync(root, { recursive: true, force: true });
}
