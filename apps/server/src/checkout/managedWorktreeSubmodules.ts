import type { CodeCheckoutId } from "@octant/contracts";
import {
  decodeCheckoutSubmodulesView,
  MAX_DISCOVERED_REPOSITORY_SUBMODULES,
  type CheckoutSubmoduleEntry,
  type CheckoutSubmodulesView,
} from "@octant/contracts/project-repositories";
import { devNull } from "node:os";
import { childProcessEnvironment } from "../childProcessEnvironment";
import { GIT_MUTATION_TIME_LIMIT_MS, runBoundedGit } from "./boundedGit";
import { readWorktreeStatus, runHostGit } from "./hostGitReads";
import { parseCommittedGitModules } from "./projectRepositoryDiscovery";

const SUBMODULE_GIT_ENV: NodeJS.ProcessEnv = {
  ...childProcessEnvironment(process.env),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  GCM_INTERACTIVE: "Never",
};

export type SubmoduleInitOutcome =
  | Readonly<{ status: "none" }>
  | Readonly<{ status: "ready" }>
  | Readonly<{ status: "failed"; message: string }>;

/**
 * Initializes committed submodules inside a ready worktree non-recursively,
 * with hooks disabled (`core.hooksPath=/dev/null`) and `file` transport
 * disabled (`protocol.file.allow=never`).
 *
 * A failure leaves the parent worktree usable and returns a clear reason so
 * the UI can offer a **Try again** action.
 */
export async function initializeWorktreeSubmodules(
  worktreePath: string,
  signal: AbortSignal,
): Promise<SubmoduleInitOutcome> {
  const tracked = await runHostGit(
    ["-C", worktreePath, "ls-files", "-z", "--", ".gitmodules"],
    signal,
  );
  if (tracked.exitCode !== 0) {
    return { status: "failed", message: "Could not inspect submodules in this worktree." };
  }
  if (tracked.stdout.length === 0) {
    return { status: "none" };
  }
  let result: Awaited<ReturnType<typeof runBoundedGit>>;
  try {
    result = await runBoundedGit({
      executable: "git",
      args: [
        "-c",
        `core.hooksPath=${devNull}`,
        "-c",
        "protocol.file.allow=never",
        "-C",
        worktreePath,
        "submodule",
        "update",
        "--init",
      ],
      env: SUBMODULE_GIT_ENV,
      signal,
      timeoutMs: GIT_MUTATION_TIME_LIMIT_MS,
    });
  } catch (error) {
    if (signal.aborted) {
      return { status: "failed", message: "Submodule initialization was cancelled." };
    }
    return {
      status: "failed",
      message:
        error instanceof Error && error.message.trim().length > 0
          ? error.message.trim().slice(0, 512)
          : "Submodule initialization failed.",
    };
  }
  if (result.timedOut) {
    return { status: "failed", message: "Submodule initialization timed out." };
  }
  if (result.exitCode !== 0) {
    const firstLine = result.stderr
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.length > 0);
    return {
      status: "failed",
      message: (firstLine ?? "Submodule initialization failed.").slice(0, 512),
    };
  }
  return { status: "ready" };
}

/**
 * Observes a parent checkout's submodules with their initialization state,
 * recorded vs. checked-out commit pointer diff, and dirty working tree flag.
 * Runs read-only without executing repository-configured filters or hooks.
 */
export async function observeCheckoutSubmodules(input: {
  readonly checkoutId: CodeCheckoutId;
  readonly checkoutRoot: string;
  readonly initFailure?: string;
  readonly signal: AbortSignal;
}): Promise<CheckoutSubmodulesView> {
  const { checkoutId, checkoutRoot, initFailure, signal } = input;
  const gitmodulesBlob = await runHostGit(["-C", checkoutRoot, "show", "HEAD:.gitmodules"], signal);
  const declared =
    gitmodulesBlob.exitCode === 0 ? parseCommittedGitModules(gitmodulesBlob.stdout) : [];
  const nameByPath = new Map<string, string>();
  for (const entry of declared) {
    nameByPath.set(entry.path, entry.name);
  }

  // Read recorded gitlink (mode 160000) OIDs from the index so we can show
  // exact expectedOid -> headOid pointer diffs when a submodule moves.
  const staged = await runHostGit(["-C", checkoutRoot, "ls-files", "-s", "-z"], signal);
  const expectedOidByPath = new Map<string, string>();
  if (staged.exitCode === 0) {
    for (const raw of staged.stdout.split("\0")) {
      if (!raw.startsWith("160000 ")) continue;
      const tab = raw.indexOf("\t");
      if (tab === -1) continue;
      const meta = raw.slice(0, tab).split(" ");
      const oid = meta[1];
      const subPath = raw.slice(tab + 1);
      if (oid !== undefined && subPath.length > 0) {
        expectedOidByPath.set(subPath, oid);
      }
    }
  }

  if (expectedOidByPath.size === 0 && declared.length === 0) {
    return decodeCheckoutSubmodulesView({
      kind: "checkout-submodules",
      checkoutId,
      submodules: [],
      ...(initFailure === undefined ? {} : { initFailure }),
    });
  }

  const statusResult = await runHostGit(["-C", checkoutRoot, "submodule", "status"], signal);
  const entries: CheckoutSubmoduleEntry[] = [];
  const seenPaths = new Set<string>();

  if (statusResult.exitCode === 0) {
    for (const line of statusResult.stdout.split("\n")) {
      if (line.length < 42) continue;
      const prefix = line.charAt(0);
      if (prefix !== " " && prefix !== "-" && prefix !== "+" && prefix !== "U") continue;
      const rest = line.slice(1);
      const firstSpace = rest.indexOf(" ");
      if (firstSpace === -1) continue;
      const oid = rest.slice(0, firstSpace);
      const tail = rest.slice(firstSpace + 1);
      // Tail is `<path>` or `<path> (<describe>)`.
      const paren = tail.indexOf(" (");
      const subPath = (paren === -1 ? tail : tail.slice(0, paren)).trim();
      if (subPath.length === 0 || seenPaths.has(subPath)) continue;
      seenPaths.add(subPath);

      const state: CheckoutSubmoduleEntry["state"] =
        prefix === "-"
          ? "uninitialized"
          : prefix === "+"
            ? "modified"
            : prefix === "U"
              ? "conflict"
              : "clean";
      const expectedOid = expectedOidByPath.get(subPath) ?? oid;
      let dirty: boolean | undefined;
      if (state !== "uninitialized") {
        const subStatus = await readWorktreeStatus(`${checkoutRoot}/${subPath}`, signal);
        if (subStatus.status === "observed" && subStatus.changedPaths > 0) {
          dirty = true;
        }
      }
      entries.push({
        name: nameByPath.get(subPath) ?? subPath,
        path: subPath,
        state,
        ...(expectedOid.length > 0 ? { expectedOid } : {}),
        ...(state === "uninitialized" ? {} : { headOid: oid }),
        ...(dirty === true ? { dirty: true } : {}),
      });
      if (entries.length >= MAX_DISCOVERED_REPOSITORY_SUBMODULES) break;
    }
  }

  // Fall back to declared gitlinks if `git submodule status` omitted any.
  if (entries.length < MAX_DISCOVERED_REPOSITORY_SUBMODULES) {
    for (const [subPath, expectedOid] of expectedOidByPath) {
      if (seenPaths.has(subPath)) continue;
      seenPaths.add(subPath);
      entries.push({
        name: nameByPath.get(subPath) ?? subPath,
        path: subPath,
        state: "uninitialized",
        expectedOid,
      });
      if (entries.length >= MAX_DISCOVERED_REPOSITORY_SUBMODULES) break;
    }
  }

  return decodeCheckoutSubmodulesView({
    kind: "checkout-submodules",
    checkoutId,
    submodules: entries,
    ...(initFailure === undefined ? {} : { initFailure }),
  });
}
