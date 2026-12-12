/** How often watched terminals that printed or were typed into are read, at most. */
export const RUNNING_PROGRAM_ACTIVE_READ_MS = 1_000;
/** How often a watched terminal that stayed quiet is read again. */
export const RUNNING_PROGRAM_IDLE_READ_MS = 15_000;
/**
 * How long a window that opens a shell no window read lately waits for one
 * fresh read, so a close it may lead to asks about what runs now; under half
 * a second, as an open or a close should not visibly wait.
 */
export const RUNNING_PROGRAM_SETTLE_MS = 400;
/** How long a terminal stays watched after a window last asked what runs in it. */
export const RUNNING_PROGRAM_WATCHED_MS = 5_000;

/**
 * Reads the program running in each of several shells, by the shell's process
 * id, in as few process-table queries as the platform allows. A shell missing
 * from the answer names nothing. A read that could not ask the process table
 * (it failed or timed out) rejects, so the names already read stand.
 */
export type ReadRunningPrograms = (
  pids: ReadonlyArray<number>,
) => Promise<ReadonlyMap<number, string | undefined>>;

/** One shell's program, as the watch last read it. */
export interface WatchedProgram {
  /**
   * The name last read, or undefined while the first read is out or at the
   * prompt. A failed read leaves the last name. Asking keeps the shell watched.
   */
  readonly current: () => string | undefined;
  /**
   * The name as it is now, for a close deciding whether to ask: a shell no
   * window read within the active interval is read once first, for at most
   * `withinMs`; a read that fails or takes longer leaves the last name. Asking
   * keeps the shell watched, as `current` does.
   */
  readonly settled: (withinMs: number) => Promise<string | undefined>;
  /** The shell printed or was typed into, so what runs in it may have changed. */
  readonly stirred: () => void;
  readonly stop: () => void;
}

export interface RunningProgramWatch {
  readonly follow: (pid: number) => WatchedProgram;
}

interface Entry {
  name: string | undefined;
  askedAt: number;
  /** When a read of it last answered, which is how fresh its name is. */
  readAt: number;
  stirred: boolean;
}

/**
 * Watches the programs running in a host's terminals with one shared timer and
 * one process-table query per tick for every shell that needs reading.
 *
 * A window asks what runs in a terminal about once a second while it follows
 * it, and on macOS each read starts `ps`; reading every terminal every second
 * for as long as it was open is what this replaces. A shell is read only while
 * a window asked about it lately, and then only after it printed or was typed
 * into (a program starting or ending does one or the other), or once every
 * idle interval in case one ended in silence.
 */
export function createRunningProgramWatch(options: {
  readonly read: ReadRunningPrograms;
  readonly now?: () => number;
  /** How often watched shells are read at most; `RUNNING_PROGRAM_ACTIVE_READ_MS` by default. */
  readonly activeReadMs?: number;
}): RunningProgramWatch {
  const now = options.now ?? Date.now;
  const activeReadMs = options.activeReadMs ?? RUNNING_PROGRAM_ACTIVE_READ_MS;
  const entries = new Map<number, Entry>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reading = false;
  // One idle recheck for all watched shells, so quiet ones share its query.
  let idleReadAt = Number.NEGATIVE_INFINITY;
  const watched = (entry: Entry, at: number) => at - entry.askedAt < RUNNING_PROGRAM_WATCHED_MS;

  // Only an answer clears a name: a read that failed says nothing about what
  // runs, and a close would otherwise stop a busy shell without asking. The
  // shells it missed are read again on the next tick rather than at the next
  // idle interval, up to fifteen seconds on.
  const readNow = async (pids: ReadonlyArray<number>) => {
    let answers: ReadonlyMap<number, string | undefined>;
    try {
      answers = await options.read(pids);
    } catch {
      for (const pid of pids) {
        const entry = entries.get(pid);
        if (entry !== undefined) entry.stirred = true;
      }
      return;
    }
    const at = now();
    for (const pid of pids) {
      const entry = entries.get(pid);
      if (entry === undefined) continue;
      entry.name = answers.get(pid);
      entry.readAt = at;
    }
  };

  const tick = () => {
    timer = undefined;
    if (reading) {
      schedule();
      return;
    }
    const at = now();
    const idle = at - idleReadAt >= RUNNING_PROGRAM_IDLE_READ_MS;
    const pids: Array<number> = [];
    for (const [pid, entry] of entries) {
      if (!watched(entry, at) || !(entry.stirred || idle)) continue;
      entry.stirred = false;
      pids.push(pid);
    }
    if (idle && pids.length > 0) idleReadAt = at;
    if (pids.length > 0) {
      reading = true;
      void readNow(pids).finally(() => {
        reading = false;
      });
    }
    schedule();
  };

  // The timer runs only while some shell is watched, so a host whose windows
  // are all closed reads nothing.
  function schedule() {
    if (timer !== undefined) return;
    const at = now();
    for (const entry of entries.values()) {
      if (watched(entry, at)) {
        timer = setTimeout(tick, activeReadMs);
        timer.unref?.();
        return;
      }
    }
  }

  return {
    follow: (pid) => {
      const entry: Entry = {
        name: undefined,
        askedAt: Number.NEGATIVE_INFINITY,
        readAt: Number.NEGATIVE_INFINITY,
        stirred: true,
      };
      entries.set(pid, entry);
      return {
        current: () => {
          entry.askedAt = now();
          schedule();
          return entry.name;
        },
        settled: async (withinMs) => {
          const at = now();
          const fresh = at - entry.askedAt < activeReadMs && at - entry.readAt < activeReadMs;
          entry.askedAt = at;
          schedule();
          if (fresh) return entry.name;
          entry.stirred = false;
          let timeout: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([
            readNow([pid]),
            new Promise<void>((resolve) => {
              timeout = setTimeout(resolve, withinMs);
              timeout.unref?.();
            }),
          ]);
          clearTimeout(timeout);
          return entry.name;
        },
        stirred: () => {
          entry.stirred = true;
        },
        stop: () => {
          if (entries.get(pid) === entry) entries.delete(pid);
        },
      };
    },
  };
}
