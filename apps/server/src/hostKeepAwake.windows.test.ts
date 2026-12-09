import { describe, expect, it, vi } from "vitest";
import {
  createProcessKeepAwakeInhibitor,
  keepAwakeInhibitorCommand,
  readWindowsPowerLineStatus,
} from "./hostKeepAwake";

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("the host's keep-awake hold on Windows", () => {
  it.runIf(process.platform === "win32")(
    "the real inhibitor holds through Windows PowerShell and leaves no child after release",
    async () => {
      const command = keepAwakeInhibitorCommand("win32", process.pid, process.env, false);
      expect(command.kind).toBe("spawn");
      const lost = vi.fn();
      const failures: string[] = [];
      // The hold counts only after PowerShell says SetThreadExecutionState succeeded.
      const hold = await createProcessKeepAwakeInhibitor(command, undefined, (detail) =>
        failures.push(detail),
      ).acquire(lost);
      if (hold?.pid === undefined) {
        throw new Error(`Windows PowerShell did not hold: ${failures.join("; ")}`);
      }
      const pid = hold.pid;
      expect(running(pid)).toBe(true);
      hold.release();
      await vi.waitFor(() => expect(running(pid)).toBe(false), { timeout: 10_000 });
      expect(lost).not.toHaveBeenCalled();
    },
    60_000,
  );

  it.runIf(process.platform === "win32")(
    "reads the computer's power line through Windows PowerShell without waiting on stdin",
    async () => {
      const started = Date.now();
      await expect(readWindowsPowerLineStatus(process.env)).resolves.toMatch(
        /^(Online|Offline|Unknown)$/,
      );
      // A read that waited on stdin would run into the 10 s timeout.
      expect(Date.now() - started).toBeLessThan(9_000);
    },
    60_000,
  );
});
