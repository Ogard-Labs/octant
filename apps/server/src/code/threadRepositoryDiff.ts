import { isUtf8 } from "node:buffer";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { folderContainsPath } from "@octant/domain";
import { statConfinedPath } from "../confinedPathOpen";
import { withoutSandboxToolPolicy } from "../process/sandboxRuntimePolicy";
import {
  makeProcessConfinementLive,
  seatbeltAllowLiteralMetadataRule,
  seatbeltAllowLiteralReadRule,
} from "../process/seatbeltProfile";
import { secretGuardNativeReadOverlap } from "../process/secretGuard";
import {
  DEFAULT_MAX_GIT_DIFF_BYTES,
  parseTreeNumstat,
  type GitScopedDiffResult,
} from "./gitObservationPort";
import { hostGitReadEnvironment } from "./hostGitReads";

const execute = promisify(execFile);
const unavailable = { status: "unavailable" } as const;

function unsafeConfigKey(key: string): boolean {
  return (
    /^(?:include(?:if)?|filter)\./i.test(key) ||
    /^(?:core\.worktree|extensions\.worktreeconfig|diff\.orderfile)$/i.test(key) ||
    /^(?:extensions\.partialclone|remote\..+\.promisor)$/i.test(key)
  );
}

// Run the native tool directly. Neither the macOS Git shim nor its developer
// tool lookup can run children under this profile.
function nativeGit(): string | undefined {
  if (process.platform === "linux") return "/usr/bin/git";
  if (process.platform !== "darwin") return undefined;
  return [
    "/var/db/xcode_select_link/usr/bin/git",
    "/Applications/Xcode.app/Contents/Developer/usr/bin/git",
    "/Library/Developer/CommandLineTools/usr/bin/git",
  ].find(existsSync);
}

// Git canonicalizes its working directory one ancestor at a time. Permit
// stat on each parent without opening its contents or listing its children.
function ancestorRules(paths: readonly string[]) {
  const parents = new Set<string>();
  for (const path of paths) {
    for (let parent = dirname(path); parent !== "/"; parent = dirname(parent)) {
      parents.add(parent);
    }
  }
  return [...parents].map(seatbeltAllowLiteralMetadataRule);
}

function prepareRead(
  root: string,
  executable: string,
  temporaryDirectory: string,
  args: readonly string[],
) {
  const otherMetadata = [join(root, ".git/worktrees"), join(root, ".git/modules")];
  // This host read inherits neither a tool call's folders nor the ordinary
  // Git launcher's linked worktree grants. Use the disposable home for
  // Seatbelt's directory walk so it never enumerates sibling checkouts.
  const confinement = makeProcessConfinementLive({ usersDirectory: temporaryDirectory });
  return withoutSandboxToolPolicy(() =>
    confinement.prepare({
      executable,
      args: ["--no-pager", ...args],
      boundRoot: root,
      writeBoundRoot: false,
      temporaryDirectory,
      readOnlySharedTemporaryRoots: true,
      networkEgress: "none",
      allowProcessFork: false,
      allowProcessExec: false,
      allowFileReadStar: false,
      ownAccountAccess: "none",
      ...(process.platform === "darwin"
        ? {
            readRoots: [
              executable,
              join(dirname(executable), "../lib"),
              "/usr/lib",
              "/usr/share",
              "/dev/null",
              "/dev/urandom",
            ],
            isolatedRoots: otherMetadata,
            // The macOS 27 loader opens the root directory at startup.
            // Match only that directory. No subpath gets a read grant.
            extraRules: [
              seatbeltAllowLiteralReadRule("/"),
              ...ancestorRules([root, temporaryDirectory, executable]),
            ],
          }
        : {
            additionalDenyReadPaths: ["/opt", "/usr/local", ...otherMetadata].filter(existsSync),
          }),
    }),
  );
}

async function optionalMetadata(path: string) {
  return statConfinedPath(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
}

// The caller already matched the selected identity. Keep the read on that
// ordinary layout, including between inspecting the configuration and diffing.
async function checkoutStamp(root: string) {
  const git = join(root, ".git");
  const directories = await Promise.all(
    [root, git, join(git, "objects"), join(git, "refs")].map(statConfinedPath),
  );
  if (!directories.every((entry) => entry.isDirectory())) return undefined;
  const [head, config, index, common, alternates] = await Promise.all([
    statConfinedPath(join(git, "HEAD")),
    statConfinedPath(join(git, "config")),
    optionalMetadata(join(git, "index")),
    optionalMetadata(join(git, "commondir")),
    optionalMetadata(join(git, "objects/info/alternates")),
  ]);
  if (
    !head.isFile() ||
    !config.isFile() ||
    (index !== undefined && !index.isFile()) ||
    common !== undefined ||
    alternates !== undefined
  ) {
    return undefined;
  }
  return [
    ...directories.map((entry) => `${entry.dev}:${entry.ino}`),
    ...[head, config, index].map((entry) =>
      entry === undefined ? "-" : `${entry.dev}:${entry.ino}:${entry.ctimeNs}`,
    ),
  ].join("/");
}

function parseDiff(output: Buffer): GitScopedDiffResult {
  if (output.length === 0) {
    return { status: "ready", paths: [], diff: { text: "", byteLength: 0, truncated: false } };
  }
  // One Git invocation keeps the paths and patch together even during edits.
  // With renames off each numstat record has one path, followed by an extra
  // NUL between the last record and the patch.
  const boundary = output.indexOf("\0\0");
  if (boundary < 0) return unavailable;
  const records = parseTreeNumstat(output.toString("utf8", 0, boundary));
  if (
    records === undefined ||
    records.some(({ path }) =>
      path
        .split("/")
        .some((part) => !part || part === "." || part === ".." || part.toLowerCase() === ".git"),
    )
  ) {
    return unavailable;
  }
  const patch = output.subarray(boundary + 2);
  const truncated = patch.length > DEFAULT_MAX_GIT_DIFF_BYTES;
  const text = new TextDecoder().decode(patch.subarray(0, DEFAULT_MAX_GIT_DIFF_BYTES), {
    stream: truncated,
  });
  return {
    status: "ready",
    paths: records.map((record) => record.path),
    diff: { text, byteLength: Buffer.byteLength(text), truncated },
  };
}

/** Only the owner's live grant for this exact selected checkout reaches this reader. */
export async function readThreadRepositoryDiff(
  root: string,
  scope: "staged" | "unstaged",
  signal: AbortSignal,
  current: () => boolean,
): Promise<GitScopedDiffResult> {
  const live = () => !signal.aborted && current();
  try {
    if (
      !live() ||
      (scope !== "staged" && scope !== "unstaged") ||
      resolve(root) !== root ||
      secretGuardNativeReadOverlap([root]) !== undefined
    ) {
      return unavailable;
    }
    const git = nativeGit();
    if (git === undefined || (await realpath(root)) !== root) return unavailable;
    const executable = await realpath(git);
    const stamp = await checkoutStamp(root);
    const parent = await realpath(tmpdir());
    if (
      stamp === undefined ||
      folderContainsPath(root, parent) ||
      folderContainsPath(root, executable) ||
      !live()
    ) {
      return unavailable;
    }
    const temporaryDirectory = await mkdtemp(join(parent, "octant-thread-diff-"));
    let output: Buffer | undefined;
    try {
      const env = {
        ...hostGitReadEnvironment({
          HOME: temporaryDirectory,
          TMPDIR: temporaryDirectory,
          LC_ALL: "C",
        }),
        GIT_CEILING_DIRECTORIES: parent,
        GIT_ALLOW_PROTOCOL: "",
        GIT_ATTR_NOSYSTEM: "1",
        GIT_NO_LAZY_FETCH: "1",
        GIT_NO_REPLACE_OBJECTS: "1",
      };
      const run = async (args: readonly string[]) => {
        if (!live() || secretGuardNativeReadOverlap([root, temporaryDirectory]) !== undefined) {
          return undefined;
        }
        const launch = prepareRead(root, executable, temporaryDirectory, args);
        if (!live()) return undefined;
        const execution = execute(launch.command, [...launch.args], {
          cwd: temporaryDirectory,
          env,
          encoding: "buffer",
          shell: false,
          timeout: 5_000,
          killSignal: "SIGKILL",
          maxBuffer: 2 * 1024 * 1024,
        });
        // execFile's signal option can reject before the child exits. Keep
        // revocation pending until the process has actually closed.
        const stop = () => execution.child.kill("SIGKILL");
        signal.addEventListener("abort", stop, { once: true });
        try {
          if (signal.aborted) stop();
          const { stdout, stderr } = await execution;
          if (stderr.length !== 0 || !isUtf8(stdout) || !live()) return undefined;
          return stdout;
        } finally {
          signal.removeEventListener("abort", stop);
        }
      };

      // Inspect keys only, outside repository discovery. Never follow an
      // include to find out whether a filter or another worktree was named.
      const config = await run([
        "-C",
        temporaryDirectory,
        "config",
        "--file",
        join(root, ".git/config"),
        "--no-includes",
        "--name-only",
        "--list",
        "-z",
      ]);
      if (
        config === undefined ||
        config.toString("utf8").split("\0").some(unsafeConfigKey) ||
        (await checkoutStamp(root)) !== stamp
      ) {
        return unavailable;
      }
      output = await run([
        "-C",
        root,
        "--git-dir=.git",
        "--work-tree=.",
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "core.attributesFile=/dev/null",
        "-c",
        "core.excludesFile=/dev/null",
        "-c",
        "core.preloadIndex=false",
        "-c",
        "index.threads=1",
        "-c",
        "core.quotePath=false",
        "diff",
        "--no-ext-diff",
        "--no-color",
        "--no-textconv",
        "--full-index",
        "--no-renames",
        "--src-prefix=a/",
        "--dst-prefix=b/",
        "--ignore-submodules=all",
        ...(scope === "staged" ? ["--cached"] : []),
        "--numstat",
        "--patch",
        "-z",
        "--",
      ]);
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
    if (
      output === undefined ||
      !live() ||
      secretGuardNativeReadOverlap([root]) !== undefined ||
      (await checkoutStamp(root)) !== stamp ||
      !live()
    ) {
      return unavailable;
    }
    return parseDiff(output);
  } catch {
    return unavailable;
  }
}
