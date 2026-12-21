import { cp } from "node:fs/promises";
import { basename } from "node:path";
import type { CopyOnWriteClonePort, CopyOnWriteRefusal } from "./copyOnWriteClone";

export function createFakeCopyOnWriteClonePort(
  options: {
    readonly refusal?: CopyOnWriteRefusal;
    readonly failOn?: string;
  } = {},
) {
  const calls: Array<{ source: string; target: string }> = [];
  const port: CopyOnWriteClonePort = {
    check: async () => options.refusal,
    clone: async (source, target) => {
      calls.push({ source, target });
      if (basename(source) === options.failOn) return "failed";
      await cp(source, target, {
        recursive: true,
        force: false,
        errorOnExist: true,
        verbatimSymlinks: true,
      });
      return "cloned";
    },
  };
  return { ...port, calls };
}
