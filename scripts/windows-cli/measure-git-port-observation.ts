import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { GitObservationPort } from "../../apps/server/src/code/gitObservationPort";
import { GitMutationPort } from "../../apps/server/src/code/gitMutationPort";
import {
  makeProcessConfinementLive,
  type ProcessConfinementPort,
} from "../../apps/server/src/process/seatbeltProfile";
import { WINDOWS_PROCESS_ENVIRONMENT_NAMES } from "../../apps/server/src/process/windowsEnvironment";

if (process.platform !== "win32") throw new Error("Run this fixture on Windows.");
const launcherPath = process.argv[2];
const root = realpathSync.native(mkdtempSync(join(tmpdir(), "octant-git-port-benchmark-")));
const repo = join(root, "repository");
const scratch = join(root, "scratch");
mkdirSync(repo);
mkdirSync(scratch);
const emptyConfig = join(scratch, "gitconfig");
writeFileSync(emptyConfig, "");
const system = Object.fromEntries(
  Object.entries(process.env).flatMap(([name, value]) =>
    value !== undefined && WINDOWS_PROCESS_ENVIRONMENT_NAMES.has(name.toUpperCase())
      ? [[name.toUpperCase(), value]]
      : [],
  ),
);
const environment = {
  ...system,
  HOME: scratch,
  TEMP: scratch,
  TMP: scratch,
  GIT_CONFIG_GLOBAL: emptyConfig,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_AUTHOR_DATE: "2026-12-01T12:00:00Z",
  GIT_COMMITTER_DATE: "2026-12-01T12:00:00Z",
};
const execPath = execFileSync("git", ["--exec-path"], {
  encoding: "utf8",
  windowsHide: true,
}).trim();
const gitExe = realpathSync.native(join(dirname(dirname(execPath)), "bin", "git.exe"));
const narrow =
  launcherPath === undefined
    ? undefined
    : makeProcessConfinementLive({
        platform: "win32",
        unverifiedWindowsConfinement: { launcherPath },
      });
const safeRepository = "safe.directory=" + repo.split("\\").join("/");
const confinement: ProcessConfinementPort = {
  prepare: (input) => {
    if (input.boundRoot !== repo || input.executable !== gitExe)
      throw new Error("The benchmark can only run Git in its own temporary repository.");
    const args = ["-c", safeRepository, ...input.args];
    if (narrow === undefined) return { command: gitExe, args };
    const writes = args.includes("commit");
    return narrow.prepare({
      executable: gitExe,
      args,
      boundRoot: repo,
      writeBoundRoot: writes,
      temporaryDirectory: scratch,
      readRoots: [dirname(gitExe)],
      networkEgress: "none",
      ...(writes ? {} : { allowProcessExec: false, allowProcessFork: false }),
      ownAccountAccess: "none",
    });
  },
};
const fixture = (args: readonly string[]) =>
  execFileSync(gitExe, ["-c", safeRepository, "-C", repo, ...args], {
    encoding: "utf8",
    env: environment,
    windowsHide: true,
    timeout: 30_000,
  }).trim();
function execute(
  file: string,
  args: readonly string[],
  selectedEnvironment: NodeJS.ProcessEnv,
  signal: AbortSignal,
) {
  return new Promise<{ exitCode: number; stdout: string; stderr: string }>((resolve, reject) => {
    execFile(
      file,
      [...args],
      {
        encoding: "utf8",
        env: { ...selectedEnvironment, ...environment },
        shell: false,
        signal,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error === null || typeof error.code === "number") {
          resolve({ exitCode: error?.code ?? 0, stdout, stderr });
        } else reject(error);
      },
    );
  });
}
const compare = async (
  operation: string,
  samples: number,
  run: (platform: "linux" | "win32") => Promise<unknown>,
  prepare: () => void = () => {},
) => {
  const timings = { linux: [] as number[], win32: [] as number[] };
  let expected: string | undefined;
  for (let sample = 0; sample < samples; sample += 1) {
    const order = sample % 2 === 0 ? (["linux", "win32"] as const) : (["win32", "linux"] as const);
    for (const platform of order) {
      prepare();
      const started = performance.now();
      const value = await run(platform);
      timings[platform].push(Math.round((performance.now() - started) * 10) / 10);
      const result = JSON.stringify(value);
      if (expected !== undefined && result !== expected)
        throw new Error("The observed results differ between the two schedules.");
      expected = result;
    }
  }
  const median = (values: number[]) =>
    values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
  console.log(
    JSON.stringify({
      operation,
      matches: true,
      baselineMilliseconds: median(timings.linux),
      candidateMilliseconds: median(timings.win32),
      baselineSamples: timings.linux,
      candidateSamples: timings.win32,
    }),
  );
};
try {
  const tracked = narrow === undefined ? 12_000 : 1_200;
  const untracked = tracked / 10;
  const samples = narrow === undefined ? 7 : 5;
  fixture(["init", "-q", "-b", "main"]);
  fixture(["config", "user.name", "Octant Fixture"]);
  fixture(["config", "user.email", "octant@example.invalid"]);
  fixture(["config", "core.autocrlf", "false"]);
  fixture(["config", "commit.gpgSign", "false"]);
  fixture(["remote", "add", "origin", "https://example.invalid/fixture.git"]);
  fixture(["config", "branch.main.remote", "origin"]);
  fixture(["config", "branch.main.merge", "refs/heads/main"]);
  mkdirSync(join(repo, "data"));
  for (let index = 0; index < tracked; index += 1)
    writeFileSync(join(repo, "data", `file-${index}.txt`), `fixture ${index}\n`);
  fixture(["add", "--", "data"]);
  fixture(["commit", "-qm", "initial"]);
  const head = fixture(["rev-parse", "HEAD"]);
  for (let index = 0; index < 40; index += 1)
    writeFileSync(join(repo, "data", `file-${index}.txt`), `edited ${index}\n`);
  mkdirSync(join(repo, "untracked"));
  for (let index = 0; index < untracked; index += 1)
    writeFileSync(join(repo, "untracked", `file-${index}.txt`), `untracked ${index}\n`);
  fixture(["add", "--", "data/file-0.txt"]);
  const staged = fixture(["status", "--porcelain"]);
  const options = (platform: "linux" | "win32") => ({
    platform,
    confinement,
    gitExecutable: gitExe,
    temporaryDirectory: scratch,
    networkEgress: "none" as const,
    commandTimeoutMs: 45_000,
  });
  console.log(
    JSON.stringify({
      git: fixture(["--version"]),
      runtime: process.arch,
      contained: narrow !== undefined,
      tracked,
      untracked,
      edits: 40,
      samples,
    }),
  );
  await compare("Octant Git observation", samples, async (platform) => {
    const result = await new GitObservationPort(options(platform), {
      realpath,
      execFile: execute,
    }).observe(repo);
    if (result.status !== "ready") throw new Error("Observation returned " + result.status);
    if (result.changedPaths.length !== 41 || result.insertions !== 40 || result.deletions !== 40)
      throw new Error("Observation did not report the fixture changes.");
    return result;
  });
  if (fixture(["status", "--porcelain"]) !== staged)
    throw new Error("Observation modified the fixture.");
  await compare(
    "Octant Git commit",
    samples,
    async (platform) => {
      const port = new GitMutationPort(
        { execFile: execute, pathExists: async (path) => existsSync(path) },
        options(platform),
      );
      const result = await port.commit({
        checkoutRoot: repo,
        message: "fixture change",
        stagedSummary: [{ path: "data/file-0.txt", index: "M", worktree: " " }],
        executionPolicy: "full-access",
      });
      if (result.status !== "applied") throw new Error("Commit returned " + JSON.stringify(result));
      return result;
    },
    () => {
      fixture(["reset", "--soft", head]);
    },
  );
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
