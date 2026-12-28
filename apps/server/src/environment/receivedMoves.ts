import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { WindowReach } from "@octant/domain/shell-policy";
import { threadRoute } from "@octant/domain/thread-policy";
import type { ReceivedMoves } from "@octant/contracts/thread-move-requests";
import type { PersistenceService } from "../persistence/persistenceService";
import { INCOMING_MOVE, moveHead, threadMoveHeld } from "../persistence/threadMoveOwnership";
import {
  windowCanAccessCheckoutProject,
  windowCanAccessFolderProject,
} from "../windowCodeProjectAccess";
import { moveMatchesThread, readMoveThread } from "./moveThread";

/** A recent list. The type/sequence index bounds the work even when many moves were cancelled. */
export function receivedMoves(input: {
  readonly persistence: PersistenceService;
  readonly workspace: WindowReach | undefined;
  readonly self: string;
  readonly sourceName: (id: string) => string | undefined;
  readonly listsFolderless: (threadId: string) => boolean;
}): ReceivedMoves {
  const { persistence, workspace } = input;
  const { connection, journal } = persistence;
  const events = connection
    .prepare(
      `SELECT aggregate_id FROM event_journal
     WHERE stream = ? AND aggregate_version > 0
     ORDER BY global_sequence DESC LIMIT 64`,
    )
    .all(INCOMING_MOVE) as ReadonlyArray<{ readonly aggregate_id: string }>;
  const purged = connection.prepare("SELECT 1 FROM thread_purge_tombstone WHERE thread_id = ?");
  const rows: Array<ReceivedMoves[number]> = [];
  for (const moveId of new Set(events.map((row) => row.aggregate_id))) {
    const record = moveHead(journal, INCOMING_MOVE, moveId)?.record;
    if (record?.phase !== "active" || !record.destinationThreadId) continue;
    const { move, destinationThreadId: threadId } = record;
    if (move.moveId !== moveId || move.destination !== input.self || move.source === input.self)
      continue;
    const from = input.sourceName(move.source);
    if (!from || purged.get(threadId) || threadMoveHeld(journal, threadId)) continue;
    const thread = readMoveThread(connection, threadId);
    if (
      !thread ||
      thread.lifecycle !== "active" ||
      thread.completedAt ||
      thread.snooze ||
      !moveMatchesThread(move, thread)
    )
      continue;
    const destination = move.folder?.project ?? move.checkout?.project;
    if (destination) {
      const { projectId } = thread;
      if (
        !projectId ||
        projectId !== destination.projectId ||
        thread.bindingRevisionId !== destination.bindingRevisionId ||
        thread.completionConfirmed ||
        thread.completionEvidence ||
        (move.checkout && thread.markedDoneAt)
      )
        continue;
      const project = persistence.readProject(projectId);
      if (
        project?.type !== (move.checkout ? THREAD_ROUTE.checkout : THREAD_ROUTE.folder) ||
        project.lifecycle !== "active" ||
        project.bindingHistory.at(-1)?.revisionId !== destination.bindingRevisionId
      )
        continue;
      const visible = move.checkout
        ? windowCanAccessCheckoutProject({
            workspace,
            projectId,
            hasActiveCheckoutProject: (id) => id === project.id,
          })
        : windowCanAccessFolderProject({ workspace, projectId });
      if (!visible) continue;
    } else if (!input.listsFolderless(threadId)) continue;
    rows.push({ mode: threadRoute(thread), threadId, from });
    if (rows.length === 32) break;
  }
  return rows;
}
