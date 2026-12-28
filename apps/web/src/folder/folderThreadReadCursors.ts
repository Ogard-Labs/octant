import { THREAD_READ_KEYS } from "../threads/threadPreferenceMigration";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createReadCursorStore, type ReadCursorStore } from "../threads/readCursorStore";
import type { ThreadReadSync } from "../threads/threadReadSync";

/** Read positions in this browser, scoped to the underlying folder grant. */
export type FolderThreadReadCursorStore = ReadCursorStore<string>;

export function createFolderThreadReadCursorStore(
  storage?: Pick<Storage, "getItem" | "setItem"> | undefined,
  readSync?: ThreadReadSync,
): FolderThreadReadCursorStore {
  return createReadCursorStore<string>({
    ...THREAD_READ_KEYS.folder,
    ...(storage === undefined ? {} : { storage }),
    ...(readSync === undefined ? {} : { sync: readSync.forMode(THREAD_ROUTE.folder) }),
  });
}
