import { realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

/** Where a path a terminal printed leads on this host, or why it leads nowhere. */
export type PrintedPathTarget =
  | { readonly status: "resolved"; readonly path: string; readonly kind: "file" | "folder" }
  | { readonly status: "refused"; readonly reason: "missing" | "outside-folder" };

/**
 * Resolves a printed path for the person's editor. A relative path is read
 * from the folder its shell started in and `~/` from the home folder, and
 * symbolic links are followed. Outside Strict it may lead anywhere on the
 * host, as a stack trace names files in libraries and toolchains; under
 * Strict the real path must stay inside one of the bound folders or the
 * folder the shell started in, a link out of them included. The answer is the
 * real path, so what opens is what was checked.
 */
export async function resolvePrintedPathTarget(input: {
  readonly printed: string;
  /**
   * The folder the host started the shell in, as the host recorded it and
   * never as a window named it. A Work task's shell starts in the task's own
   * worktree, which the Project's folders do not list, so this folder counts
   * as bound too.
   */
  readonly startsIn: string;
  readonly homeDirectory: string;
  readonly strict: boolean;
  readonly boundFolders: ReadonlyArray<string>;
}): Promise<PrintedPathTarget> {
  if (input.printed === "" || input.printed.includes("\0")) {
    return { status: "refused", reason: "missing" };
  }
  const candidate = input.printed.startsWith("~/")
    ? join(input.homeDirectory, input.printed.slice(2))
    : resolve(input.startsIn, input.printed);
  let real: string;
  let kind: "file" | "folder";
  try {
    real = await realpath(candidate);
    const info = await stat(real);
    if (info.isFile()) kind = "file";
    else if (info.isDirectory()) kind = "folder";
    else return { status: "refused", reason: "missing" };
  } catch {
    return { status: "refused", reason: "missing" };
  }
  if (input.strict) {
    const bound = await Promise.all(
      [input.startsIn, ...input.boundFolders].map((folder) =>
        realpath(folder).catch(() => undefined),
      ),
    );
    if (!bound.some((folder) => folder !== undefined && contains(folder, real))) {
      return { status: "refused", reason: "outside-folder" };
    }
  }
  return { status: "resolved", path: real, kind };
}

function contains(folder: string, path: string): boolean {
  const inside = relative(folder, path);
  return (
    inside === "" || (!isAbsolute(inside) && inside !== ".." && !inside.startsWith(`..${sep}`))
  );
}
