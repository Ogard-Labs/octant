import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { GitObservationPort } from "../../apps/server/src/code/gitObservationPort";
import { GitHistoryPort } from "../../apps/server/src/code/gitHistoryPort";
import { GitMutationPort } from "../../apps/server/src/code/gitMutationPort";
import { decodeGitHistoryQuery } from "../../packages/contracts/src/gitHistory";
import { makeProcessConfinementLive } from "../../apps/server/src/process/seatbeltProfile";
import { WINDOWS_PROCESS_ENVIRONMENT_NAMES } from "../../apps/server/src/process/windowsEnvironment";
import { windowsSystemProgram } from "../../apps/server/src/process/windowsProcessTree";

const launcherPath = process.argv[2];
const gitOnPath = process.argv[3];
if (process.platform !== "win32" || launcherPath === undefined || gitOnPath === undefined) {
  throw new Error("The Windows launcher and Git executable are required.");
}
console.log(JSON.stringify({ runtime: process.arch, windowsVersion: process.env.ImageOS }));
const execPath = execFileSync(gitOnPath, ["--exec-path"], {
  encoding: "utf8",
  windowsHide: true,
}).trim();
const git = realpathSync.native(join(dirname(dirname(execPath)), "bin", "git.exe"));
const root = realpathSync.native(mkdtempSync(join(tmpdir(), "octant-confined-git-")));
const repo = join(root, "repo");
const temporaryDirectory = join(root, "scratch");
mkdirSync(repo);
mkdirSync(temporaryDirectory);
const confinement = makeProcessConfinementLive({
  platform: "win32",
  unverifiedWindowsConfinement: { launcherPath },
});
const emptyConfig = join(temporaryDirectory, "empty-gitconfig");
writeFileSync(emptyConfig, "");
const windowsEnvironment = Object.fromEntries(
  Object.entries(process.env).flatMap(([name, value]) =>
    value !== undefined && WINDOWS_PROCESS_ENVIRONMENT_NAMES.has(name.toUpperCase())
      ? [[name.toUpperCase(), value]]
      : [],
  ),
);

function run(file: string, args: readonly string[], env = process.env) {
  const started = performance.now();
  const result = spawnSync(file, args, {
    encoding: "utf8",
    timeout: 30_000,
    windowsHide: true,
    env,
  });
  return {
    status: result.status,
    stdout: result.stdout?.trim(),
    stderr: result.stderr?.trim(),
    error: result.error?.message,
    milliseconds: Math.round(performance.now() - started),
  };
}

const repoArgs = (args: readonly string[]) => ["-C", repo, ...args];
const fixtureDirectory = ["-c", "safe.directory=" + repo.split("\\").join("/")];
function fixture(args: readonly string[]) {
  const result = run(git, repoArgs(args));
  if (result.status !== 0) throw new Error(JSON.stringify(result));
}
function confined(
  args: readonly string[],
  writable: boolean,
  executable = git,
  readRoots = [dirname(git)],
  globalConfig = "NUL",
) {
  try {
    const launch = confinement.prepare({
      executable,
      args: executable === git ? [...fixtureDirectory, ...repoArgs(args)] : args,
      boundRoot: repo,
      writeBoundRoot: writable,
      temporaryDirectory,
      networkEgress: "none",
      readRoots,
    });
    return run(launch.command, launch.args, {
      ...windowsEnvironment,
      HOME: temporaryDirectory,
      TEMP: temporaryDirectory,
      TMP: temporaryDirectory,
      GIT_CONFIG_GLOBAL: globalConfig,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_OPTIONAL_LOCKS: "0",
      GIT_TERMINAL_PROMPT: "0",
      ...launch.environment,
    });
  } catch (error) {
    return { error: String(error) };
  }
}

try {
  writeFileSync(join(repo, "fixture.txt"), "before\n");
  fixture(["init", "-q", "-b", "main"]);
  fixture(["config", "user.name", "Octant Fixture"]);
  fixture(["config", "user.email", "octant@example.invalid"]);
  fixture(["add", "fixture.txt"]);
  console.log(
    JSON.stringify({
      operation: "Windows process control",
      confined: confined(["/d", "/c", "exit 7"], false, windowsSystemProgram("cmd.exe"), []),
    }),
  );
  console.log(
    JSON.stringify({
      operation: "Git startup",
      control: run(git, ["--version"]),
      confined: confined(["--version"], false),
      emptyConfig: confined(["--version"], false, git, [dirname(git)], emptyConfig),
    }),
  );
  fixture(["commit", "-m", "Initial fixture"]);
  writeFileSync(join(repo, "fixture.txt"), "after\n");
  fixture(["add", "fixture.txt"]);
  for (const args of [
    ["status", "--short"],
    ["diff", "--cached", "--stat"],
    ["log", "-1", "--format=%s"],
  ]) {
    console.log(
      JSON.stringify({
        operation: args[0],
        control: run(git, repoArgs(args)),
        confined: confined(args, false),
        emptyConfig: confined(args, false, git, [dirname(git)], emptyConfig),
      }),
    );
  }
  const gitOptions = {
    gitExecutable: git,
    temporaryDirectory,
    networkEgress: "none" as const,
    confinement: {
      ...confinement,
      prepare: (input: Parameters<typeof confinement.prepare>[0]) => {
        const launch = confinement.prepare({
          ...input,
          args: [...fixtureDirectory, ...input.args],
        });
        return { ...launch, environment: { ...windowsEnvironment, ...launch.environment } };
      },
    },
  };
  const observation = new GitObservationPort(gitOptions);
  const id = "1e4d8b52-0c37-4a91-9f26-8b3d5c7e0a14";
  const query = decodeGitHistoryQuery({ kind: "history", threadId: id, checkoutId: id });
  const measures: Array<{
    readonly operation: string;
    readonly status: string;
    readonly milliseconds: number;
  }> = [];
  async function measure(operation: string, task: () => Promise<{ readonly status: string }>) {
    const start = performance.now();
    const result = await task();
    measures.push({
      operation,
      status: result.status,
      milliseconds: Math.round(performance.now() - start),
    });
    return result;
  }
  await measure("Octant status", () => observation.observe(repo));
  await measure("Octant staged diff", () =>
    observation.readDiff({ checkoutRoot: repo, scope: { kind: "staged" } }),
  );
  await measure("Octant log", () => new GitHistoryPort(gitOptions).read(repo, query));

  const commit = ["-c", "maintenance.auto=false", "commit", "-m", "Complete fixture"];
  const readOnly = confined(commit, false);
  const writable = confined(commit, true);
  console.log(JSON.stringify({ operation: "commit", readOnly, writable }));
  if ("status" in writable && writable.status === 0) fixture(["reset", "--soft", "HEAD^"]);
  await measure("Octant commit", () =>
    new GitMutationPort(undefined, gitOptions).commit({
      checkoutRoot: repo,
      message: "Complete fixture",
      stagedSummary: [{ path: "fixture.txt", index: "M", worktree: " " }],
      executionPolicy: "full-access",
    }),
  );
  console.log(JSON.stringify({ measures }));
} finally {
  rmSync(root, { recursive: true, force: true });
}
