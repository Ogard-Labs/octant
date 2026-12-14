import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A host that is still starting leaves this record beside its host-info
 * receipt so the desktop can tell a start that is working from one that is
 * stuck. The desktop used to stop any host that had not opened its store in
 * 60 s, which a large journal or a loaded machine crossed on every launch.
 *
 * The record is advisory and disposable: a missing, malformed or stale file
 * reads as "no progress", which leaves the plain 60 s bound in force.
 */
export const HOST_START_PROGRESS_FILE = "octant-start-progress.json";

export type HostStartPhase =
  | "backing-up"
  | "migrating"
  | "verifying"
  | "catching-up"
  | "rebuilding";

export interface HostStartProgress {
  readonly phase: HostStartPhase;
  readonly done: number;
  readonly total: number;
  readonly updatedAt: string;
}

export interface HostStartProgressWriter {
  readonly report: (phase: HostStartPhase, done: number, total: number) => void;
  readonly clear: () => void;
}

const MIN_WRITE_INTERVAL_MS = 500;

/**
 * Writes the record at most twice a second, plus at every phase change. The
 * scans it reports run synchronously and block the event loop, so the writer
 * is called from inside them rather than from a timer.
 */
export function createHostStartProgressWriter(
  directory: string,
  options: { readonly now?: () => number } = {},
): HostStartProgressWriter {
  const now = options.now ?? Date.now;
  const path = join(directory, HOST_START_PROGRESS_FILE);
  let lastPhase: HostStartPhase | undefined;
  let lastWriteAt = Number.NEGATIVE_INFINITY;
  return {
    report: (phase, done, total) => {
      const at = now();
      if (phase === lastPhase && at - lastWriteAt < MIN_WRITE_INTERVAL_MS) return;
      lastPhase = phase;
      lastWriteAt = at;
      const record: HostStartProgress = {
        phase,
        done,
        total,
        updatedAt: new Date(at).toISOString(),
      };
      const temporary = `${path}.${process.pid}.tmp`;
      try {
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        writeFileSync(temporary, JSON.stringify(record), { encoding: "utf8", mode: 0o600 });
        renameSync(temporary, path);
      } catch {
        // Progress only informs the desktop's wait; a start must not fail for it.
        rmSync(temporary, { force: true });
      }
    },
    clear: () => {
      lastPhase = undefined;
      rmSync(path, { force: true });
    },
  };
}

/** The record as one comparable token, or undefined when there is none. */
export function readHostStartProgressToken(directory: string): string | undefined {
  try {
    const text = readFileSync(join(directory, HOST_START_PROGRESS_FILE), "utf8");
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? text : undefined;
  } catch {
    return undefined;
  }
}
