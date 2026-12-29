import { spawn } from "node:child_process";
import { hostGitReadEnvironment } from "./hostGitReads";

/**
 * Past this many names the list says it is incomplete. A monorepo's own source
 * fits well inside it; a checkout with more is one where a quietly partial
 * answer would read as "this repository does not contain that".
 */
export const MAX_CHECKOUT_CANDIDATES = 100_000;

/** How long one listing may run before it is treated as not answered. */
const LIST_TIME_LIMIT_MS = 30_000;

/** How long one content search may run before it stops and says so. */
const GREP_TIME_LIMIT_MS = 20_000;

/**
 * How much of one matching line is kept. The preview shows 240 characters and
 * the rest only places the column, while one line of a minified file can run
 * to megabytes that would otherwise sit whole in the host's memory.
 */
export const MAX_CHECKOUT_GREP_TEXT_LENGTH = 4_096;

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
  // Both lists are streamed: a monorepo's listing passes any fixed read buffer,
  // and a failed read would send the caller back to the walk this replaces.
  const gone = new Set<string>();
  const deleted = await streamGitNames(root, ["ls-files", "-z", "--deleted"], signal, (name) => {
    gone.add(name);
    return gone.size <= maxNames;
  });
  if (deleted === "failed") return { status: "not-git" };
  const seen = new Set<string>();
  const paths: string[] = [];
  let truncated = deleted === "stopped";
  const listed = await streamGitNames(
    root,
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    signal,
    (name) => {
      // A trailing slash is a nested checkout (a managed worktree), not a file.
      if (name.endsWith("/") || gone.has(name) || seen.has(name)) return true;
      if (name === ".git" || name.startsWith(".git/")) return true;
      if (paths.length >= maxNames) {
        truncated = true;
        return false;
      }
      seen.add(name);
      paths.push(name);
      return true;
    },
  );
  if (listed === "failed") return { status: "not-git" };
  return { status: "listed", paths, truncated };
}

/**
 * Reads NUL-separated names as Git prints them and stops the child when
 * `accept` returns false. `stopped` means names were left unread.
 */
async function streamGitNames(
  root: string,
  args: ReadonlyArray<string>,
  signal: AbortSignal,
  accept: (name: string) => boolean,
): Promise<"done" | "stopped" | "failed"> {
  if (signal.aborted) return "failed";
  return await new Promise((resolve) => {
    const child = spawn("git", ["--no-pager", "-C", root, ...args], {
      env: hostGitReadEnvironment(process.env),
      shell: false,
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    let pending = "";
    let stoppedEarly = false;
    let settled = false;
    const stop = () => {
      if (child.pid === undefined) return;
      try {
        process.kill(process.platform === "win32" ? child.pid : -child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const finish = (result: "done" | "stopped" | "failed") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      resolve(result);
    };
    const timer = setTimeout(stop, LIST_TIME_LIMIT_MS);
    signal.addEventListener("abort", stop, { once: true });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (stoppedEarly) return;
      pending += chunk;
      for (let end = pending.indexOf("\0"); end !== -1; end = pending.indexOf("\0")) {
        const name = pending.slice(0, end);
        pending = pending.slice(end + 1);
        if (name.length > 0 && !accept(name)) {
          stoppedEarly = true;
          stop();
          return;
        }
      }
    });
    child.once("error", () => finish("failed"));
    child.once("close", (code) => {
      if (stoppedEarly) finish("stopped");
      else if (code === 0 && !signal.aborted) finish("done");
      else finish("failed");
    });
  });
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
        // The checkout's own config can turn on color, a column field or
        // top-relative names, and the reader below would misread each one.
        "--no-color",
        "--no-column",
        "--no-full-name",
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
    // One record is `path NUL line NUL text LF`. The text is kept up to its
    // bound and the rest of the line is passed over until the LF, so a line of
    // megabytes is neither held whole nor scanned again with each chunk.
    let header = "";
    let separators = 0;
    let text = "";
    child.stdout.on("data", (chunk: string) => {
      if (stoppedEarly) return;
      let at = 0;
      while (at < chunk.length) {
        if (separators < 2) {
          const separator = chunk.indexOf("\0", at);
          if (separator === -1) {
            header += chunk.slice(at);
            return;
          }
          header += chunk.slice(at, separator + 1);
          separators += 1;
          at = separator + 1;
          continue;
        }
        const lineEnd = chunk.indexOf("\n", at);
        const textEnd = lineEnd === -1 ? chunk.length : lineEnd;
        const room = MAX_CHECKOUT_GREP_TEXT_LENGTH - text.length;
        if (room > 0) text += chunk.slice(at, Math.min(textEnd, at + room));
        if (lineEnd === -1) return;
        at = lineEnd + 1;
        const first = header.indexOf("\0");
        const line = Number(header.slice(first + 1, -1));
        if (Number.isInteger(line)) matches.push({ path: header.slice(0, first), line, text });
        header = "";
        separators = 0;
        text = "";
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
