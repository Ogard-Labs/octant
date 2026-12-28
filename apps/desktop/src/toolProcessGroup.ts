import type { ChildProcess } from "node:child_process";

/**
 * Signals a tool and every process it started. A tool spawned `detached` leads
 * a process group of its own, and the group outlives it: a tool stopped while
 * it still waits for its worker has not yet arranged to take the worker along.
 * One that leads no group is signalled alone.
 */
export function signalToolProcess(child: ChildProcess, signal: "SIGTERM" | "SIGKILL"): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // Already gone.
    }
  }
}
