import { constants, lstat } from "node:fs/promises";
import { join } from "node:path";
import { openConfinedPath } from "./confinedPathOpen";

/** New files one observation reads before it says the rest were not counted. */
export const MAX_COUNTED_NEW_FILES = 200;
/** The largest new file whose lines are counted. */
export const MAX_COUNTED_NEW_FILE_BYTES = 2 * 1024 * 1024;
/** What one observation reads of new files in all. */
export const MAX_COUNTED_NEW_FILES_BYTES = 8 * 1024 * 1024;

/** Git calls a file binary when a NUL stands in its first 8000 bytes. */
const BINARY_PROBE_BYTES = 8_000;
const READ_CHUNK_BYTES = 64 * 1024;
const NEWLINE = 0x0a;

export type NewFileLines =
  | { readonly kind: "lines"; readonly lines: number }
  | { readonly kind: "binary" }
  /** Past a bound, or not readable: unknown, which is not the same as none. */
  | { readonly kind: "uncounted" };

const UNCOUNTED: NewFileLines = { kind: "uncounted" };

/**
 * The lines of files Git does not track yet, counted as `git diff --numstat`
 * counts an added file, because that command leaves new files out. A binary
 * file costs its first chunk and a file past a bound costs no more, so a huge
 * new file never holds up a checkout's status.
 */
export async function countNewFileLines(
  worktreeRoot: string,
  paths: ReadonlyArray<string>,
  signal: AbortSignal,
): Promise<ReadonlyMap<string, NewFileLines>> {
  const counted = new Map<string, NewFileLines>();
  let remaining = MAX_COUNTED_NEW_FILES_BYTES;
  for (const [index, path] of paths.entries()) {
    if (index >= MAX_COUNTED_NEW_FILES || signal.aborted) {
      counted.set(path, UNCOUNTED);
      continue;
    }
    const read = await readNewFile(join(worktreeRoot, path), remaining);
    remaining -= read.bytes;
    counted.set(path, read.result);
  }
  return counted;
}

async function readNewFile(
  path: string,
  remaining: number,
): Promise<{ readonly result: NewFileLines; readonly bytes: number }> {
  let handle: Awaited<ReturnType<typeof openConfinedPath>>;
  try {
    handle = await openConfinedPath(path, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch {
    // Git stores a link as its target, one line; the target is never opened.
    const link = await lstat(path).then(
      (details) => details.isSymbolicLink(),
      () => false,
    );
    return { result: link ? { kind: "lines", lines: 1 } : UNCOUNTED, bytes: 0 };
  }
  try {
    const details = await handle.stat();
    if (!details.isFile()) return { result: UNCOUNTED, bytes: 0 };
    const chunk = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, Math.max(details.size, 1)));
    let position = 0;
    let lines = 0;
    let last = NEWLINE;
    while (position < details.size) {
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, position);
      if (bytesRead === 0) break;
      const text = chunk.subarray(0, bytesRead);
      if (position === 0) {
        if (text.subarray(0, BINARY_PROBE_BYTES).includes(0)) {
          return { result: { kind: "binary" }, bytes: bytesRead };
        }
        if (details.size > MAX_COUNTED_NEW_FILE_BYTES || details.size > remaining) {
          return { result: UNCOUNTED, bytes: bytesRead };
        }
      }
      for (let at = text.indexOf(NEWLINE); at !== -1; at = text.indexOf(NEWLINE, at + 1)) {
        lines += 1;
      }
      last = text[bytesRead - 1] ?? NEWLINE;
      position += bytesRead;
    }
    return {
      // A last line without its newline is still a line.
      result: { kind: "lines", lines: last === NEWLINE ? lines : lines + 1 },
      bytes: position,
    };
  } catch {
    return { result: UNCOUNTED, bytes: 0 };
  } finally {
    await handle.close().catch(() => undefined);
  }
}
