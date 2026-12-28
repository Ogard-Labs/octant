import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { join } from "node:path";
import type { ThreadRoute } from "@octant/contracts";

// Stable on-disk names. Provider references can outlive a database upgrade.
const TEXT_STORAGE_FOLDER = "chat";

export function textStorageDirectory(dataDirectory: string): string {
  return join(dataDirectory, TEXT_STORAGE_FOLDER);
}

// Continuation receipts use these paths from the host root. Original text
// attachments use the same scope directory inside the text storage folder.
export const THREAD_SCOPE_DIRECTORIES = {
  [THREAD_ROUTE.text]: "threads",
  [THREAD_ROUTE.folder]: "work-threads",
  [THREAD_ROUTE.checkout]: "code-threads",
} as const satisfies Readonly<Record<ThreadRoute, string>>;

export const THREAD_ATTACHMENT_DIRECTORIES = {
  ...THREAD_SCOPE_DIRECTORIES,
  [THREAD_ROUTE.text]: `${TEXT_STORAGE_FOLDER}/${THREAD_SCOPE_DIRECTORIES[THREAD_ROUTE.text]}`,
} as const;
