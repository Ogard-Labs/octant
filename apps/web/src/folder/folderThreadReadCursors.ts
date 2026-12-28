import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createReadCursorStore, type ReadCursorStore } from "../threads/readCursorStore";
import type { ThreadReadSync } from "../threads/threadReadSync";

/**
 * Work's read cursors, on this device. Work keeps its own record, as Chat and
 * Code do, so one mode's cursors never read as another's.
 */
export type FolderThreadReadCursorStore = ReadCursorStore<string>;

const WORK_READ_CURSOR_STORAGE_KEY = "octant.work.readCursors.v2";

export function createFolderThreadReadCursorStore(
  storage?: Pick<Storage, "getItem" | "setItem"> | undefined,
  readSync?: ThreadReadSync,
): FolderThreadReadCursorStore {
  return createReadCursorStore<string>({
    storageKey: WORK_READ_CURSOR_STORAGE_KEY,
    ...(storage === undefined ? {} : { storage }),
    ...(readSync === undefined ? {} : { sync: readSync.forMode(THREAD_ROUTE.folder) }),
  });
}
