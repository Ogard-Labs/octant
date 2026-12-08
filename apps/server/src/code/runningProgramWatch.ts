/** How often watched terminals that printed or were typed into are read, at most. */
export const RUNNING_PROGRAM_ACTIVE_READ_MS = 1_000;
/** How often a watched terminal that stayed quiet is read again. */
export const RUNNING_PROGRAM_IDLE_READ_MS = 15_000;
/** How long a terminal stays watched after a window last asked what runs in it. */
export const RUNNING_PROGRAM_WATCHED_MS = 5_000;

/**
 * Reads the program running in each of several shells, by the shell's process
 * id, in as few process-table queries as the platform allows. A shell missing
 * from the answer names nothing.
 */
export type ReadRunningPrograms = (
  pids: ReadonlyArray<number>,
) => Promise<ReadonlyMap<number, string | undefined>>;

/** One shell's program, as the watch last read it. */
export interface WatchedProgram {
  /**
   * The name last read, or undefined while the first read is out, at the
   * prompt, or after a read failed. Asking keeps the shell watched.
   */
  readonly current: () => string | undefined;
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
}): RunningProgramWatch {
  const now = options.now ?? Date.now;
  const entries = new Map<number, Entry>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reading = false;
  // One idle recheck for all watched shells, so quiet ones share its query.
  let idleReadAt = Number.NEGATIVE_INFINITY;
  const watched = (entry: Entry, at: number) => at - entry.askedAt < RUNNING_PROGRAM_WATCHED_MS;

  const readNow = async (pids: ReadonlyArray<number>) => {
    let answers: ReadonlyMap<number, string | undefined>;
    try {
      answers = await options.read(pids);
    } catch {
      answers = new Map();
    }
    for (const pid of pids) {
      const entry = entries.get(pid);
      if (entry !== undefined) entry.name = answers.get(pid);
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
        timer = setTimeout(tick, RUNNING_PROGRAM_ACTIVE_READ_MS);
        timer.unref?.();
        return;
      }
    }
  }

  return {
    follow: (pid) => {
      const entry: Entry = { name: undefined, askedAt: Number.NEGATIVE_INFINITY, stirred: true };
      entries.set(pid, entry);
      return {
        current: () => {
          entry.askedAt = now();
          schedule();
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
