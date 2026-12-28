import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** Older Git can preview an order without supporting merge-tree's -X option. */
export function supportsMergeTreeStrategy(gitExecutable: string) {
  const help = spawnSync(gitExecutable, ["merge-tree", "-h"], {
    encoding: "utf8",
    env: gitEnvironment(),
  });
  return /^\s*-X(?:,|\s)/m.test(`${help.stdout}\n${help.stderr}`);
}

/** A real Git checkout in a temporary folder, for tests of what Git itself reports. */
export async function createGitCheckout(
  files: Readonly<Record<string, string>>,
  options: {
    readonly tracked?: ReadonlyArray<string>;
    /** The checkout's own Git config, as a person or another tool may have set it. */
    readonly config?: Readonly<Record<string, string>>;
  } = {},
): Promise<{ readonly root: string; readonly remove: () => Promise<void> }> {
  const root = await mkdtemp(join(tmpdir(), "octant-git-checkout-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", root, ...args], { stdio: "ignore", env: gitEnvironment() });
  git("init", "-q");
  for (const [key, value] of Object.entries(options.config ?? {})) git("config", key, value);
  // Written together: thousands of sequential file writes outlast a test's
  // timeout on a busy machine.
  await Promise.all(
    Object.entries(files).map(async ([path, text]) => {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
    }),
  );
  if (options.tracked !== undefined && options.tracked.length > 0) {
    git("add", "-f", "--", ...options.tracked);
  }
  return { root, remove: () => rm(root, { recursive: true, force: true }) };
}

export async function linkInCheckout(root: string, name: string, target: string): Promise<void> {
  await symlink(target, join(root, name));
}

function gitEnvironment(): NodeJS.ProcessEnv {
  return { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
}
