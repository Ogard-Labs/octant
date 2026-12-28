import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeThreadId, type Thread } from "@octant/contracts/thread";
import type { PersonalMove } from "@octant/contracts/thread-move-requests";
import { hasThreadCheckout, hasThreadFolder } from "@octant/domain/thread-policy";
import type { SqliteConnection } from "../persistence/sqlitePort";
import { readThread } from "../persistence/threadProjection";

/** A move names only the id. Never choose a workspace by trying readers in order. */
export function readMoveThread(connection: SqliteConnection, id: string) {
  const thread = readThread(connection, decodeThreadId(id));
  if (thread && !thread.toolsOff) return thread;
}

export function readMoveCheckout(connection: SqliteConnection, id: string) {
  const thread = readMoveThread(connection, id);
  if (thread && hasThreadCheckout(thread)) return thread;
}

/** A saved receipt describes the capabilities it moved. It cannot change them. */
export function moveMatchesThread(move: PersonalMove, thread: Thread) {
  const checkout = hasThreadCheckout(thread);
  return (
    !!move[THREAD_ROUTE.checkout] === checkout &&
    !!move[THREAD_ROUTE.folder] === (hasThreadFolder(thread) && !checkout)
  );
}
