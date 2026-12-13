import { spawn } from "node:child_process";
import { hostGitReadEnvironment, runHostGit } from "./hostGitReads";

/**
 * Past this many names the list says it is incomplete. A monorepo's own source
 * fits well inside it; a checkout with more is one where a quietly partial
 * answer would read as "this repository does not contain that".
 */
export const MAX_CHECKOUT_CANDIDATES = 100_000;

/** How long one content search may run before it stops and says so. */
const GREP_TIME_LIMIT_MS = 20_000;

export type CheckoutCandidates =
  | {
      readonly status: "listed";
      /** Files, relative to the checkout, exactly as Git names them. */
      readonly paths: ReadonlyArray<string>;
      readonly truncated: boolean;
    }
  | { readonly status: "not-git" };

/**
 * The files Git tracks plus the untracked files it does not ignore, so ignored
 * build output and nested managed worktrees never spend a listing or search
 * budget. Git's own rules bring `.gitignore`, `.git/info/exclude` and the
 * global excludes file. A folder where Git cannot answer reports `not-git`,
 * and the caller keeps its bounded directory walk.
 */
export async function readCheckoutCandidates(
  root: string,
  signal: AbortSignal,
  options: { readonly maxNames?: number } = {},
): Promise<CheckoutCandidates> {
  const maxNames = options.maxNames ?? MAX_CHECKOUT_CANDIDATES;
  const [listed, deleted] = await Promise.all([
    runHostGit(
      ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      signal,
      30_000,
    ),
    runHostGit(["-C", root, "ls-files", "-z", "--deleted"], signal, 30_000),
  ]);
  if (listed.exitCode !== 0 || deleted.exitCode !== 0) return { status: "not-git" };
  const gone = new Set(splitNames(deleted.stdout));
  const seen = new Set<string>();
  const paths: string[] = [];
  let truncated = false;
  for (const name of splitNames(listed.stdout)) {
    // A trailing slash is a nested checkout (a managed worktree), not a file.
    if (name.endsWith("/") || gone.has(name) || seen.has(name)) continue;
    if (name === ".git" || name.startsWith(".git/")) continue;
    if (paths.length >= maxNames) {
      truncated = true;
      break;
    }
    seen.add(name);
    paths.push(name);
  }
  return { status: "listed", paths, truncated };
}

function splitNames(output: string): ReadonlyArray<string> {
  return output.split("\0").filter((name) => name.length > 0);
}

export interface CheckoutGrepMatch {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

export type CheckoutGrep =
  | {
      readonly status: "searched";
      readonly matches: ReadonlyArray<CheckoutGrepMatch>;
      /** The match cap or the time limit stopped the search before it finished. */
      readonly truncated: boolean;
    }
  | { readonly status: "not-git" };

/**
 * Literal, case-insensitive search over the files Git tracks or leaves
 * unignored, run by Git in a child process so the host's event loop does not
 * read the files. The output is read as it arrives and the child's process
 * group is stopped at `maxMatches`, because `--max-count` limits one file, not
 * the search.
 */
export async function grepCheckout(
  root: string,
  query: string,
  maxMatches: number,
  signal: AbortSignal,
): Promise<CheckoutGrep> {
  if (signal.aborted) return { status: "searched", matches: [], truncated: true };
  return await new Promise<CheckoutGrep>((resolve) => {
    const child = spawn(
      "git",
      [
        "--no-pager",
        "-C",
        root,
        "grep",
        "-z",
        "-n",
        "-I",
        "-F",
        "-i",
        "--untracked",
        "--exclude-standard",
        "--no-recurse-submodules",
        "-e",
        query,
      ],
      {
        env: hostGitReadEnvironment(process.env),
        shell: false,
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true,
        detached: process.platform !== "win32",
      },
    );
    const matches: CheckoutGrepMatch[] = [];
    let pending = "";
    let stoppedEarly = false;
    let settled = false;
    const stop = () => {
      stoppedEarly = true;
      if (child.pid === undefined) return;
      try {
        process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const finish = (result: CheckoutGrep) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      resolve(result);
    };
    const timer = setTimeout(stop, GREP_TIME_LIMIT_MS);
    signal.addEventListener("abort", stop, { once: true });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (stoppedEarly) return;
      pending += chunk;
      // One record is `path NUL line NUL text LF`.
      for (;;) {
        const first = pending.indexOf("\0");
        const second = first === -1 ? -1 : pending.indexOf("\0", first + 1);
        const end = second === -1 ? -1 : pending.indexOf("\n", second + 1);
        if (end === -1) return;
        const line = Number(pending.slice(first + 1, second));
        if (Number.isInteger(line)) {
          matches.push({
            path: pending.slice(0, first),
            line,
            text: pending.slice(second + 1, end),
          });
        }
        pending = pending.slice(end + 1);
        // The match past the cap is what proves the results are incomplete.
        if (matches.length > maxMatches) {
          matches.pop();
          stop();
          return;
        }
      }
    });
    child.once("error", () => finish({ status: "not-git" }));
    child.once("close", (code) => {
      // Exit 1 is "no match"; anything else that Git did not finish on its own
      // is a folder it cannot search, unless this call stopped it.
      if (stoppedEarly) finish({ status: "searched", matches, truncated: true });
      else if (code === 0 || code === 1) finish({ status: "searched", matches, truncated: false });
      else finish({ status: "not-git" });
    });
  });
}
