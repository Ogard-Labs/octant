import { createHash, randomUUID } from "node:crypto";
import {
  PROJECT_HOOK_RUN_RECORDED,
  decodeEventActor,
  decodeProjectHookRun,
  decodeThreadRetentionThreadId,
  type ProjectHookRun,
} from "@octant/contracts";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import type { Journal } from "../persistence/journal";
import type { SqliteConnection } from "../persistence/sqlitePort";
import { readThreadPurgeTombstone } from "../persistence/threadRetentionProjection";

const AGGREGATE_TYPE = "project-hook-run";
const READ_LIMIT = 100;

function runIdentity(run: Pick<ProjectHookRun, "mode" | "threadId" | "operationId" | "hookId">) {
  const digest = createHash("sha256")
    .update(`project-hook:${run.mode}:${run.threadId}:${run.operationId}:${run.hookId}`)
    .digest("hex");
  const aggregateId = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
  return { aggregateType: AGGREGATE_TYPE, aggregateId };
}

/** The transcript reads directly from the journal; there is no second copy of hook output. */
export function createProjectHookJournal(journal: Journal, connection: SqliteConnection) {
  return {
    record(run: ProjectHookRun) {
      journal.transaction(() => {
        // A command can finish after retention has already erased its thread.
        if (
          readThreadPurgeTombstone(
            connection,
            run.mode,
            decodeThreadRetentionThreadId(run.threadId),
          )
        )
          return;
        const aggregate = runIdentity(run);
        const previous = journal.latestAggregateEvent(aggregate);
        if (previous !== undefined && run.followUp === undefined) return;
        journal.append({
          aggregate,
          expectedVersion: previous?.aggregateVersion ?? 0,
          events: [
            {
              eventId: randomUUID(),
              eventName: PROJECT_HOOK_RUN_RECORDED,
              eventVersion: 1,
              correlationId: run.operationId,
              actor: decodeEventActor({ kind: "system", actorId: OCTANT_LOCAL_ACTOR_ID }),
              occurredAt: run.finishedAt,
              payload: run,
            },
          ],
        });
      });
    },
    read(run: Pick<ProjectHookRun, "mode" | "threadId" | "operationId" | "hookId">) {
      const event = journal.latestAggregateEvent(runIdentity(run));
      return event === undefined ? undefined : decodeProjectHookRun(event.payload);
    },
    recent(input: Pick<ProjectHookRun, "mode" | "threadId">): ReadonlyArray<ProjectHookRun> {
      const results = new Map<string, ProjectHookRun>();
      for (const event of journal.latestAggregateTypeForThread({
        aggregateType: AGGREGATE_TYPE,
        threadId: input.threadId,
        limit: READ_LIMIT * 2,
      })) {
        if (results.size >= READ_LIMIT) break;
        const run = decodeProjectHookRun(event.payload);
        if (run.mode === input.mode && !results.has(event.aggregateId))
          results.set(event.aggregateId, run);
      }
      return [...results.values()];
    },
  };
}
