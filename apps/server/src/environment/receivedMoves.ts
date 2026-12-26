import type { WindowReach } from "@octant/domain/shell-policy";
import { decodeChatThreadId, decodeCodeThreadId, decodeWorkThreadId } from "@octant/contracts";
import type { ReceivedMoves } from "@octant/contracts/thread-move-requests";
import type { PersistenceService } from "../persistence/persistenceService";
import { INCOMING_MOVE, moveHead, threadMoveHeld } from "../persistence/threadMoveOwnership";
import { windowCanAccessCodeProject, windowCanAccessWorkProject } from "../windowCodeProjectAccess";
import type { WorkThreadProjection } from "../work/workThreadProjection";

/** A recent list. The type/sequence index bounds the work even when many moves were cancelled. */
export function receivedMoves(input: {
  readonly persistence: PersistenceService;
  readonly work?: Pick<WorkThreadProjection, "read">;
  readonly workspace: WindowReach | undefined;
  readonly self: string;
  readonly sourceName: (id: string) => string | undefined;
  readonly listsChat: (threadId: string) => boolean;
}): ReceivedMoves {
  const { persistence, workspace } = input;
  const { connection, journal } = persistence;
  const events = connection
    .prepare(
      `SELECT aggregate_id FROM event_journal
     WHERE aggregate_type = ? AND aggregate_version > 0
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
    if (move.work) {
      const thread = input.work?.read(decodeWorkThreadId(threadId));
      if (
        move.code ||
        !thread ||
        thread.lifecycle !== "active" ||
        thread.completedAt ||
        thread.snooze ||
        thread.completionConfirmed ||
        thread.completionEvidence ||
        String(thread.projectId) !== move.work.project.projectId ||
        thread.bindingRevisionId !== move.work.project.bindingRevisionId ||
        !windowCanAccessWorkProject({ workspace, projectId: thread.projectId })
      )
        continue;
      const project = persistence.readProject(thread.projectId);
      if (
        project?.type !== "work" ||
        project.lifecycle !== "active" ||
        project.bindingHistory.at(-1)?.revisionId !== thread.bindingRevisionId
      )
        continue;
      rows.push({ mode: "work", threadId, from });
    } else if (move.code) {
      const thread = persistence.readCodeThread(decodeCodeThreadId(threadId));
      if (
        !thread ||
        thread.lifecycle !== "active" ||
        thread.completedAt ||
        thread.snooze ||
        thread.markedDoneAt ||
        String(thread.projectId) !== move.code.project.projectId
      )
        continue;
      const project = persistence.readProject(thread.projectId);
      if (
        project?.type !== "code" ||
        project.lifecycle !== "active" ||
        project.bindingHistory.at(-1)?.revisionId !== move.code.project.bindingRevisionId ||
        !windowCanAccessCodeProject({
          workspace,
          projectId: thread.projectId,
          hasActiveCodeProject: (id) => id === project.id,
        })
      )
        continue;
      rows.push({ mode: "code", threadId, from });
    } else {
      if (!input.listsChat(threadId)) continue;
      const thread = persistence.readChatThread(decodeChatThreadId(threadId));
      if (!thread || thread.completedAt || thread.snooze) continue;
      rows.push({ mode: "chat", threadId, from });
    }
    if (rows.length === 32) break;
  }
  return rows;
}
