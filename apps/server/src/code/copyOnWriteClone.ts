import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstat, realpath, rename, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";

export type CopyOnWriteRefusal = "not-macos" | "not-apfs" | "other-volume";
export interface CopyOnWriteClonePort {
  readonly check: (
    source: string,
    targetParent: string,
    signal: AbortSignal,
  ) => Promise<CopyOnWriteRefusal | undefined>;
  /** Call only after check accepts this source and destination. */
  readonly clone: (
    source: string,
    target: string,
    signal: AbortSignal,
  ) => Promise<"cloned" | "present" | "failed">;
}

type Run = (
  file: string,
  args: ReadonlyArray<string>,
  signal: AbortSignal,
) => Promise<{ readonly exitCode: number }>;

const runSystemTool: Run = (file, args, signal) =>
  new Promise((resolve) => {
    // Abort reports an error before the process exits. Wait for close so cp
    // cannot keep writing to a temporary folder we have already removed.
    const child = execFile(file, args, { shell: false, signal, killSignal: "SIGKILL" });
    let failed = false;
    child.once("error", () => {
      failed = true;
    });
    child.once("close", (code) =>
      resolve({ exitCode: failed || signal.aborted ? 1 : (code ?? 1) }),
    );
  });

/** Includes dangling symlinks. An inconclusive read must never authorize a write. */
export async function cloneTargetPresent(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export function createCopyOnWriteClonePort(
  options: {
    readonly platform?: NodeJS.Platform;
    readonly uuid?: () => string;
    readonly run?: Run;
  } = {},
): CopyOnWriteClonePort {
  const run = options.run ?? runSystemTool;
  const uuid = options.uuid ?? randomUUID;
  const platform = options.platform ?? process.platform;
  return {
    check: async (source, targetParent, signal) => {
      if (platform !== "darwin") return "not-macos";
      // cp -c can silently copy bytes on an unsupported or different volume.
      for (const path of [source, targetParent]) {
        signal.throwIfAborted();
        if ((await run("/bin/df", ["-T", "apfs", path], signal)).exitCode !== 0) return "not-apfs";
      }
      const [from, to] = await Promise.all([stat(source), stat(targetParent)]);
      return from.dev === to.dev ? undefined : "other-volume";
    },
    clone: async (source, target, signal) => {
      const temporary = `${target}.octant-clone-${uuid()}`;
      const parent = dirname(target);
      let started = false;
      try {
        if (platform !== "darwin" || signal.aborted) return "failed";
        if (await cloneTargetPresent(target)) return "present";
        if (await cloneTargetPresent(temporary)) return "failed";
        if ((await realpath(parent)) !== parent || (await realpath(source)) !== source)
          return "failed";
        started = true;
        const result = await run("/bin/cp", ["-c", "-R", source, temporary], signal);
        if (result.exitCode !== 0 || signal.aborted || (await realpath(parent)) !== parent)
          return "failed";
        if (await cloneTargetPresent(target)) return "present";
        signal.throwIfAborted();
        await rename(temporary, target);
        started = false;
        return "cloned";
      } catch {
        return "failed";
      } finally {
        if (started && (await realpath(parent).catch(() => undefined)) === parent) {
          await rm(temporary, { recursive: true, force: true }).catch(() => undefined);
        }
      }
    },
  };
}
