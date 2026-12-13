import { chmod, lstat, readdir, rm, unlink } from "node:fs/promises";
import { join } from "node:path";

import type { CommittedAppend, OctantMode } from "@octant/contracts";
import {
  PERSON_MEMORY_THREAD_UNTRACED,
  PersonMemoryThreadUntraced,
} from "@octant/contracts/person-memory";
import { prepareScratchRoot } from "@octant/host-runtime/paths";
import type { ProviderRuntimeScratch } from "@octant/provider-sdk";
import { Schema } from "effect";

import { threadLeftTheLists, threadsArchivedBy } from "../threadArchiveWatch";

/** The host's folder, under its data directory, for runtimes' own scratch. */
export const RUNTIME_SCRATCH_DIRECTORY = "runtime-scratch";

const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const SWEEP_BATCH = 50;

const decodeThreadUntraced = Schema.decodeUnknownSync(PersonMemoryThreadUntraced);

/** A thread's scratch folder, or nothing for a name that is not a thread id. */
export function runtimeScratchFolderPath(
  dataDirectory: string,
  threadId: string,
): string | undefined {
  return THREAD_ID.test(threadId)
    ? join(dataDirectory, RUNTIME_SCRATCH_DIRECTORY, threadId)
    : undefined;
}

export interface ThreadRuntimeScratchOptions {
  readonly dataDirectory: string;
  readonly platform: NodeJS.Platform;
  /** Absent where the platform has no user ids. */
  readonly uid: number | undefined;
  /** The person's home folder; links above it are resolved, not refused. */
  readonly home: string;
  readonly leavesNoTrace: (thread: {
    readonly mode: OctantMode;
    readonly threadId: string;
  }) => boolean;
  readonly onDiagnostic?: (message: string) => void;
}

/**
 * Each thread's private folder for a runtime's own scratch, kept under the data
 * directory so that a reboot or a host restart does not take the files a
 * resumed session still names. `/tmp` is emptied at boot on macOS and held in
 * memory on many Linux systems.
 */
export class ThreadRuntimeScratch {
  readonly #options: ThreadRuntimeScratchOptions;

  constructor(options: ThreadRuntimeScratchOptions) {
    this.#options = options;
  }

  /**
   * What a turn of this thread hands its runtime. Nothing means the runtime's
   * default: a durable folder protects no hard line, so a turn is never refused
   * for the want of one.
   */
  async forLaunch(thread: {
    readonly mode: OctantMode;
    readonly threadId: string;
  }): Promise<ProviderRuntimeScratch | undefined> {
    const { platform, uid, dataDirectory, home } = this.#options;
    // The private-folder checks have no Windows form.
    if ((platform !== "darwin" && platform !== "linux") || uid === undefined) return undefined;
    if (this.#options.leavesNoTrace(thread)) return { kind: "launch" };
    const folder = runtimeScratchFolderPath(dataDirectory, thread.threadId);
    if (folder === undefined) return undefined;
    const prepared = await prepareScratchRoot(folder, uid, home);
    if (prepared.status !== "ready") {
      this.#diagnose(
        `Claude runtime scratch for this thread is unavailable (${prepared.reason}); the runtime keeps its default.`,
      );
      return undefined;
    }
    // The launch accepts only a folder nobody else can read, because it holds
    // command output. A runtime that recreates its tree after an archive
    // removed the folder makes it with the default mode, which other users can
    // read; without this every later launch of the thread would fall back.
    try {
      await chmod(prepared.root, 0o700);
    } catch {
      this.#diagnose(
        "Claude runtime scratch for this thread could not be made private; the runtime keeps its default.",
      );
      return undefined;
    }
    return { kind: "thread", folder: prepared.root };
  }

  /** Removes the thread's folder. A link left in its place is unlinked, never followed. */
  async remove(threadId: string): Promise<void> {
    const folder = runtimeScratchFolderPath(this.#options.dataDirectory, threadId);
    if (folder === undefined) return;
    try {
      const found = await lstat(folder);
      if (found.isSymbolicLink()) await unlink(folder);
      else await rm(folder, { recursive: true, force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      this.#diagnose("A thread's runtime scratch folder could not be removed.");
    }
  }

  /**
   * Removes the folders of threads the caller no longer keeps: ones that left
   * the lists while the host was down, or whose removal failed. Only entries
   * named by a thread id are ever touched.
   */
  async sweep(keeps: (threadId: string) => boolean): Promise<number> {
    let names: ReadonlyArray<string>;
    try {
      names = await readdir(join(this.#options.dataDirectory, RUNTIME_SCRATCH_DIRECTORY));
    } catch {
      return 0;
    }
    let removed = 0;
    let looked = 0;
    for (const name of names) {
      looked += 1;
      if (looked % SWEEP_BATCH === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      // Asked just before removing, so a thread restored mid-sweep is kept.
      if (!THREAD_ID.test(name) || keeps(name)) continue;
      await this.remove(name);
      removed += 1;
    }
    return removed;
  }

  #diagnose(message: string): void {
    this.#options.onDiagnostic?.(message);
  }
}

/**
 * Which folders the sweep at host start keeps: a thread of some mode that is
 * neither archived nor deleted and leaves a trace. A thread that cannot be read
 * keeps its folder, because removing it cannot be undone.
 */
export function keepsThreadRuntimeScratch(input: {
  readonly readThread: Readonly<
    Record<OctantMode, (threadId: string) => { readonly lifecycle: string } | undefined>
  >;
  readonly leavesNoTrace: ThreadRuntimeScratchOptions["leavesNoTrace"];
}): (threadId: string) => boolean {
  return (threadId) => {
    for (const mode of ["chat", "work", "code"] as const) {
      try {
        const thread = input.readThread[mode](threadId);
        if (thread === undefined) continue;
        return !threadLeftTheLists(thread.lifecycle) && !input.leavesNoTrace({ mode, threadId });
      } catch {
        return true;
      }
    }
    return false;
  };
}

/**
 * Removes a thread's folder when it is archived or deleted in any mode, or
 * marked Leave no trace.
 */
export function watchThreadRuntimeScratch(
  journal: {
    readonly subscribeCommitted: (listener: (append: CommittedAppend) => void) => () => void;
  },
  scratch: Pick<ThreadRuntimeScratch, "remove">,
): () => void {
  return journal.subscribeCommitted((append) => {
    const threadIds = new Set(threadsArchivedBy(append));
    for (const event of append.events) {
      if (event.eventName !== PERSON_MEMORY_THREAD_UNTRACED) continue;
      try {
        const mark = decodeThreadUntraced(event.payload);
        if (mark.leavesNoTrace) threadIds.add(String(mark.threadId));
      } catch {
        // A mark this host cannot read removes nothing; the next start's
        // sweep asks person memory again.
      }
    }
    for (const threadId of threadIds) void scratch.remove(threadId).catch(() => undefined);
  });
}
