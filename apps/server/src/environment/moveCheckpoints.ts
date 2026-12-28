import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { repositoryFilterCommands, runHostGit } from "../checkout/hostGitReads";
import type { NativeHarnessTurnScope } from "../harness/nativeHarnessTurnObserver";

export const MOVE_CHECKPOINT_AGE = 7 * 86_400_000;
export const MOVE_CHECKPOINT_INTERVAL = 300_000;

// A dirty status can stay identical through several edits. Include metadata,
// never file bodies. The normal move preflight still checks every candidate.
export async function moveCheckpointFiles(root: string) {
  const signal = AbortSignal.timeout(15_000);
  const read = (...args: string[]) => runHostGit(["-C", root, ...args], signal);
  const config = await read("config", "--list", "--show-scope", "-z");
  if (config.exitCode || config.stderr || repositoryFilterCommands(config.stdout).length) return;
  const status = await read(
    "status",
    "--porcelain=v2",
    "--branch",
    "-z",
    "--no-renames",
    "--untracked-files=all",
    "--ignore-submodules=all",
  );
  if (status.exitCode || status.stderr) return;
  const hash = createHash("sha256").update(status.stdout);
  for (const row of status.stdout.split("\0")) {
    if (!row || row.startsWith("# ")) continue;
    signal.throwIfAborted();
    const path = row.startsWith("? ") ? row.slice(2) : /^1 (?:\S+ ){7}(.+)$/s.exec(row)?.[1];
    if (!path) return;
    try {
      const file = await lstat(join(root, path), { bigint: true });
      hash.update([file.size, file.ctimeNs, file.mtimeNs, file.ino].join(":") + "\n");
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
      hash.update("missing\n");
    }
  }
  // A different origin can have the same HEAD, branch and working files.
  // Use the same local, non-including source as the move preflight.
  const origin = await read("config", "--local", "--no-includes", "--get-all", "remote.origin.url");
  if (origin.exitCode || origin.stderr) return;
  return hash.update(origin.stdout).digest("hex");
}

interface SchedulerOptions {
  readonly target: () => string | undefined;
  readonly fingerprint: (id: string) => Promise<string | undefined>;
  readonly send: (
    id: string,
    target: string,
    previous: string | undefined,
    current: () => boolean,
  ) => Promise<{ readonly digest: string } | "skip" | undefined>;
}
interface Candidate {
  readonly destination: string;
  readonly endedAt: number;
  timer?: ReturnType<typeof setTimeout>;
  sent?: { readonly fingerprint: string; readonly digest: string };
}

/** The host tracks only turns it saw end under the current opt-in.
 * Serialize inspections and transfers without delaying the turn or holding its thread. */
export class MoveCheckpoints {
  readonly #options: SchedulerOptions;
  readonly #candidates = new Map<string, Candidate>();
  readonly #interval: ReturnType<typeof setInterval>;
  #running = Promise.resolve();

  constructor(options: SchedulerOptions) {
    this.#options = options;
    this.#interval = setInterval(
      () => this.#enqueue([...this.#candidates]),
      MOVE_CHECKPOINT_INTERVAL,
    );
    this.#interval.unref?.();
  }

  ended({ mode, threadId }: Pick<NativeHarnessTurnScope, "threadId" | "mode">) {
    if (mode === THREAD_ROUTE.text) return;
    const destination = this.#options.target();
    if (!destination) return;
    const last = this.#candidates.get(threadId);
    clearTimeout(last?.timer);
    const entry: Candidate = { destination, endedAt: Date.now() };
    this.#candidates.set(threadId, entry);
    this.#schedule(threadId, entry, 10_000);
  }

  #schedule(threadId: string, entry: Candidate, delay: number) {
    entry.timer = setTimeout(() => {
      delete entry.timer;
      this.#enqueue([[threadId, entry]]);
    }, delay);
    entry.timer.unref?.();
  }

  /** A link edit invalidates stored copies at the peer. Keep candidates
   * only during uninterrupted consent to the same destination. */
  linkChanged(memberId: string) {
    const target = this.#options.target();
    for (const [id, entry] of this.#candidates) {
      if (entry.destination !== memberId) continue;
      if (target !== memberId) {
        clearTimeout(entry.timer);
        this.#candidates.delete(id);
      } else if (!entry.timer || entry.sent) {
        // Replacing the entry also invalidates any in-flight send.
        clearTimeout(entry.timer);
        this.#candidates.set(id, { destination: memberId, endedAt: entry.endedAt });
      }
    }
  }

  #enqueue(batch: readonly [string, Candidate][]) {
    this.#running = this.#running
      .then(async () => {
        for (const [id, entry] of batch) {
          if (entry.timer || this.#candidates.get(id) !== entry) continue;
          const current = () =>
            this.#candidates.get(id) === entry &&
            Date.now() - entry.endedAt < MOVE_CHECKPOINT_AGE &&
            this.#options.target() === entry.destination;
          if (!current()) {
            this.#candidates.delete(id);
            continue;
          }
          const fingerprint = await this.#options.fingerprint(id).catch(() => undefined);
          if (!fingerprint || fingerprint === entry.sent?.fingerprint || !current()) continue;
          const result = await this.#options.send(
            id,
            entry.destination,
            entry.sent?.digest,
            current,
          );
          if (!result) break;
          if (result !== "skip" && current()) {
            // A host tick can follow a turn by milliseconds. Space file-only
            // updates from the last delivery, even when a batch ran late.
            if (result.digest !== entry.sent?.digest)
              this.#schedule(id, entry, MOVE_CHECKPOINT_INTERVAL);
            entry.sent = { fingerprint, digest: result.digest };
          }
        }
      })
      .catch(() => undefined);
  }
  close() {
    clearInterval(this.#interval);
    for (const entry of this.#candidates.values()) clearTimeout(entry.timer);
    this.#candidates.clear();
  }
}
