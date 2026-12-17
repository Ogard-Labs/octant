import { execFileSync } from "node:child_process";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  NATIVE_HARNESS_SESSION_AGGREGATE_TYPE,
  SPEND_TURN_AGGREGATE_TYPE,
} from "@octant/contracts";
import { vi } from "vitest";
import { Journal } from "../persistence/journal";
import { git, type RealWorkflowHost } from "./scriptedWorkflowRealHost.test-support";

/*
 * Test support for a Code step's thread creation on the real host: a host
 * that dies as Code journals the checkout it just made, with that checkout's
 * cleanup cut short, and a Git remote that logs every fetch made from it.
 */

const CHECKOUT_OBSERVED = "code.checkout-observed@1";

/** Writes the stopping host still makes as it closes its turns; none decides a launch. */
const STAYS_OPEN: ReadonlySet<string> = new Set([
  "spend-ceiling",
  SPEND_TURN_AGGREGATE_TYPE,
  NATIVE_HARNESS_SESSION_AGGREGATE_TYPE,
]);

function aggregateTypeOf(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null || !("aggregate" in input)) return undefined;
  const aggregate = input.aggregate;
  return typeof aggregate === "object" &&
    aggregate !== null &&
    "aggregateType" in aggregate &&
    typeof aggregate.aggregateType === "string"
    ? aggregate.aggregateType
    : undefined;
}

/** The append records a new managed worktree, not the Project's own checkout. */
function recordsManagedWorktree(input: unknown): boolean {
  if (typeof input !== "object" || input === null || !("events" in input)) return false;
  if (!Array.isArray(input.events)) return false;
  return input.events.some(
    (event: unknown) =>
      typeof event === "object" &&
      event !== null &&
      "eventName" in event &&
      event.eventName === CHECKOUT_OBSERVED &&
      JSON.stringify(event).includes('"kind":"managed-worktree"'),
  );
}

/** The linked worktrees Git lists for a repository, read synchronously. */
function listedWorktrees(repositoryRoot: string): ReadonlyArray<string> {
  const listed = execFileSync("git", ["-C", repositoryRoot, "worktree", "list", "--porcelain"], {
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
  });
  return listed
    .split("\n\n")
    .slice(1)
    .flatMap((entry) => {
      const line = entry.split("\n").find((candidate) => candidate.startsWith("worktree "));
      return line === undefined ? [] : [line.slice("worktree ".length)];
    });
}

export interface CheckoutCrash {
  /** Resolves with the folder Code made, once the host has died at its checkout record. */
  readonly died: Promise<string>;
}

/**
 * The host dies just as Code journals the checkout it made: the worktree is
 * on disk and no record of it is. The dying host's own cleanup of that
 * worktree is cut short, as a crash in the middle of it would leave it: Git
 * holds the folder locked, so the removal fails and the receipt stays
 * `cleanup-pending`. Every later journal write of that boot fails, as a dead
 * process writes nothing. The lock stays until the test lifts it.
 */
export function crashAtCheckoutRecord(host: RealWorkflowHost): CheckoutCrash {
  const dead = new WeakSet<Journal>();
  let armed = true;
  let died: (folder: string) => void = () => undefined;
  const promise = new Promise<string>((resolve) => {
    died = resolve;
  });
  const append = Journal.prototype.append;
  vi.spyOn(Journal.prototype, "append").mockImplementation(
    function (this: Journal, input, options) {
      const aggregateType = aggregateTypeOf(input);
      if (dead.has(this) && (aggregateType === undefined || !STAYS_OPEN.has(aggregateType))) {
        throw new Error("The host crashed.");
      }
      if (armed && recordsManagedWorktree(input)) {
        armed = false;
        const folder = listedWorktrees(host.codeRoot).at(-1);
        if (folder === undefined) throw new Error("Code made no worktree before its record.");
        execFileSync("git", ["-C", host.codeRoot, "worktree", "lock", "--", folder], {
          env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
        });
        dead.add(this);
        died(folder);
        throw new Error("The host crashed.");
      }
      return append.call(this, input, options);
    },
  );
  return { died: promise };
}

/** Lifts the lock the crash left, so the folder can be removed again. */
export async function unlockWorktree(host: RealWorkflowHost, folder: string): Promise<void> {
  await git("-C", host.codeRoot, "worktree", "unlock", "--", folder);
}

/** The person removes a folder Octant could not, as they would in a terminal. */
export async function removeWorktreeByHand(host: RealWorkflowHost, folder: string): Promise<void> {
  await unlockWorktree(host, folder);
  await git("-C", host.codeRoot, "worktree", "remove", "--force", "--", folder);
}

/**
 * Gives the Code repository an `origin` whose every fetch is logged: Git
 * runs `remote.origin.uploadpack` for a fetch over a local path, and this
 * one appends a line to the log before serving the fetch.
 */
export async function loggedOrigin(host: RealWorkflowHost): Promise<{ readonly log: string }> {
  const folder = join(host.directory, "origin");
  await mkdir(folder);
  const remote = join(folder, "remote.git");
  const log = join(folder, "fetches.log");
  const script = join(folder, "upload-pack.sh");
  await git("clone", "--bare", "--quiet", host.codeRoot, remote);
  await writeFile(script, `#!/bin/sh\necho fetch >> '${log}'\nexec git-upload-pack "$@"\n`);
  await chmod(script, 0o755);
  await git("-C", host.codeRoot, "remote", "add", "origin", remote);
  await git("-C", host.codeRoot, "config", "remote.origin.uploadpack", script);
  return { log };
}

/** Writes an unreadable receipt, with its thread index entry, for another thread. */
export async function damagedReceiptOf(
  host: RealWorkflowHost,
  threadId: string,
  receiptId: string,
): Promise<ReadonlyArray<string>> {
  const root = join(host.boot.persistence.dataDirectory, "managed-worktree-receipts");
  const index = join(root, "by-thread", threadId);
  await mkdir(index, { recursive: true });
  const receipt = join(root, `${receiptId}.json`);
  const entry = join(index, `${receiptId}.json`);
  await writeFile(receipt, "{ not a receipt");
  await writeFile(entry, "{ not an index entry");
  return [receipt, entry];
}
