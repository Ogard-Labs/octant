import { execFile } from "node:child_process";
import { lstat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { runHostGit } from "./hostGitReads";

/**
 * Resolves the user's effective global `core.excludesFile` without enabling
 * arbitrary global Git configuration during repository reads, so files ignored
 * only by the user's global excludes file remain discoverable and readable.
 * Leaves repository-local `core.excludesFile` untouched when configured.
 */
export async function gitGlobalExcludesArgs(
  canonicalRoot: string,
  signal: AbortSignal,
  inherited: NodeJS.ProcessEnv,
  homeDirectory = homedir(),
): Promise<ReadonlyArray<string>> {
  // Respect a repository's own local/worktree `core.excludesFile` instead of
  // overriding it with `-c` (which takes precedence over repository config).
  const repoExcludes = await runHostGit(
    ["-C", canonicalRoot, "config", "--get", "core.excludesFile"],
    signal,
  );
  if (repoExcludes.exitCode === 0 && repoExcludes.stdout.trim() !== "") {
    return [];
  }

  const env: NodeJS.ProcessEnv = {
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  for (const key of ["PATH", "HOME", "XDG_CONFIG_HOME", "GIT_CONFIG_GLOBAL"] as const) {
    const value = inherited[key];
    if (value !== undefined && value !== "") env[key] = value;
  }

  const configured = await new Promise<string | undefined>((resolve) => {
    execFile(
      "git",
      [
        "-C",
        canonicalRoot,
        "config",
        "--global",
        "--includes",
        "--path",
        "--get",
        "core.excludesFile",
      ],
      {
        encoding: "utf8",
        env,
        shell: false,
        signal,
        timeout: 3_000,
        windowsHide: true,
      },
      (error, stdout) => {
        if (error) {
          resolve(undefined);
          return;
        }
        const trimmed = stdout.trim();
        resolve(trimmed === "" ? undefined : trimmed);
      },
    );
  });
  if (configured !== undefined) {
    return ["-c", `core.excludesFile=${configured}`];
  }

  const xdgHome = inherited.XDG_CONFIG_HOME;
  const defaultGlobalIgnore =
    xdgHome !== undefined && xdgHome !== ""
      ? join(xdgHome, "git", "ignore")
      : join(homeDirectory, ".config", "git", "ignore");
  const info = await lstat(defaultGlobalIgnore).catch(() => undefined);
  if (info !== undefined && info.isFile()) {
    return ["-c", `core.excludesFile=${defaultGlobalIgnore}`];
  }
  return [];
}

export type GitIgnoredEntries =
  | {
      readonly status: "listed";
      readonly directories: ReadonlyArray<string>;
      readonly files: ReadonlyArray<string>;
    }
  | { readonly status: "unavailable" };

export async function listGitIgnoredEntries(
  canonicalRoot: string,
  excludesArgs: ReadonlyArray<string>,
  signal: AbortSignal,
): Promise<GitIgnoredEntries> {
  const result = await runHostGit(
    [
      ...excludesArgs,
      "-C",
      canonicalRoot,
      "ls-files",
      "--others",
      "--ignored",
      "--exclude-standard",
      "--directory",
      "--no-empty-directory",
      "-z",
    ],
    signal,
  );

  if (result.exitCode !== 0) return { status: "unavailable" };
  const files: string[] = [];
  const directories: string[] = [];
  for (const entry of result.stdout.split("\0")) {
    if (entry.endsWith("/")) directories.push(entry);
    else if (entry !== "") files.push(entry);
  }
  return { status: "listed", directories, files };
}
