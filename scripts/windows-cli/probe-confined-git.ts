import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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
      args: executable === git ? repoArgs(args) : args,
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
  const commit = ["-c", "maintenance.auto=false", "commit", "-m", "Complete fixture"];
  console.log(
    JSON.stringify({
      operation: "commit",
      readOnly: confined(commit, false),
      writable: confined(commit, true),
    }),
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
