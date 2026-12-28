/**
 * The background tasks a restart cut off, for the next turn of their thread.
 *
 * A folder or checkout thread's kept session runs its live tasks (a dev server, a
 * watch) only in memory (`OutlivingSessions`). A crash, a quit or a reboot
 * ends them with the host, and the agent's next turn would otherwise go on
 * believing they still run. The host keeps each thread's live tasks in its
 * own table as they change, leaves the rows alone while it shuts down, so a
 * quit and a crash read the same, and at start-up marks every row cut off.
 * The thread's next admitted turn carries one note naming them, and the row
 * is then removed.
 *
 * Only the host writes or reads the table (migration
 * `create_thread_background_task_store`): it is not journaled, not imported,
 * and a purged thread's row goes with its other `thread_id` rows. The note
 * starts nothing and refuses nothing; its bounds only keep it small.
 */
import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import type { SqliteConnection } from "../persistence/sqlitePort";
import { redactHostSecrets } from "../process/secretRedaction";
import type { LiveTasks } from "./outlivingSessions";

/** At most this many of a thread's tasks are kept. */
const MAX_RECORDED_TASKS = 16;
/** At most this many are named in the note; the rest are counted. */
const MAX_NAMED_TASKS = 8;
/** A label is one line of the runtime's own description, cut to this many characters. */
const MAX_LABEL_CHARACTERS = 160;

export interface CutOffTask {
  readonly taskId: string;
  readonly label?: string;
  readonly startedAt?: string;
}

/** What a turn reads: the note for a thread, and that it was delivered. */
export interface RestartCutOffNotes {
  readonly note: (threadId: string) => string | undefined;
  readonly delivered: (threadId: string) => void;
}

export interface RestartCutOffTasks extends RestartCutOffNotes {
  /** Every row this mode left is a thread whose tasks the restart cut off. */
  readonly markCutOffAtStart: () => void;
  /** Follows a thread's live tasks as the keeper reports them. */
  readonly record: (threadId: string, live: LiveTasks | undefined) => void;
  /** From now on the keeper's stops are the host shutting down: rows stay. */
  readonly holdForShutdown: () => void;
}

/**
 * The runtime wrote the description, so it is quoted as data: one line, the
 * host's secrets redacted, and bounded. Control and format characters go
 * first, since `\s` misses most of them: a direction override or a
 * zero-width joiner would make the line read as something other than it is.
 */
function label(description: string | undefined): string | undefined {
  if (description === undefined) return undefined;
  const line = redactHostSecrets(description)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (line.length === 0) return undefined;
  const characters = Array.from(line);
  return characters.length <= MAX_LABEL_CHARACTERS
    ? line
    : `${characters.slice(0, MAX_LABEL_CHARACTERS - 1).join("")}…`;
}

/** The one note a thread's next turn carries after a restart cut its tasks off. */
export function restartCutOffNote(tasks: ReadonlyArray<CutOffTask>): string {
  const named = tasks
    .slice(0, MAX_NAMED_TASKS)
    .map((task) => (task.label === undefined ? "an unnamed task" : JSON.stringify(task.label)));
  const more = tasks.length - named.length;
  const list = more > 0 ? `${named.join(", ")}, and ${more} more` : named.join(", ");
  return `Octant restarted. These background tasks were running when it stopped and may no longer be running: ${list}. This is a report, not a request: start one again only if still needed.`;
}

function cutOffTasks(json: string): ReadonlyArray<CutOffTask> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const tasks: CutOffTask[] = [];
  for (const entry of parsed.slice(0, MAX_RECORDED_TASKS)) {
    if (typeof entry !== "object" || entry === null) continue;
    const { taskId, label: taskLabel, startedAt } = entry as Record<string, unknown>;
    if (typeof taskId !== "string") continue;
    tasks.push({
      taskId,
      ...(typeof taskLabel === "string" ? { label: taskLabel } : {}),
      ...(typeof startedAt === "string" ? { startedAt } : {}),
    });
  }
  return tasks;
}

export function createRestartCutOffTasks(
  connection: SqliteConnection,
  mode: FolderBoundRoute,
  clock: () => string,
): RestartCutOffTasks {
  let shuttingDown = false;
  return {
    markCutOffAtStart: () => {
      connection
        .prepare("UPDATE thread_background_task_store SET cut_off = 1 WHERE mode = ?")
        .run(mode);
    },
    record: (threadId, live) => {
      if (shuttingDown) return;
      const tasks = (live?.tasks ?? []).slice(0, MAX_RECORDED_TASKS).map((task) => {
        const taskLabel = label(task.description);
        return {
          taskId: task.taskId,
          ...(taskLabel === undefined ? {} : { label: taskLabel }),
          ...(task.startedAt === undefined ? {} : { startedAt: task.startedAt }),
        };
      });
      // A cut-off row waits for its note; only this run's own record changes.
      if (tasks.length === 0) {
        connection
          .prepare(
            "DELETE FROM thread_background_task_store WHERE mode = ? AND thread_id = ? AND cut_off = 0",
          )
          .run(mode, threadId);
        return;
      }
      connection
        .prepare(
          `INSERT INTO thread_background_task_store (mode, thread_id, tasks_json, recorded_at, cut_off)
           VALUES (?, ?, ?, ?, 0)
           ON CONFLICT(mode, thread_id) DO UPDATE SET
             tasks_json = excluded.tasks_json, recorded_at = excluded.recorded_at
           WHERE cut_off = 0`,
        )
        .run(mode, threadId, JSON.stringify(tasks), clock());
    },
    holdForShutdown: () => {
      shuttingDown = true;
    },
    // The note is a courtesy to the agent: a table that cannot be read costs
    // the turn its note, and a row that cannot be cleared repeats the note on
    // the thread's next turn; neither fails the turn.
    note: (threadId) => {
      let row: unknown;
      try {
        row = connection
          .prepare(
            "SELECT tasks_json FROM thread_background_task_store WHERE mode = ? AND thread_id = ? AND cut_off = 1",
          )
          .get(mode, threadId);
      } catch (error) {
        console.error("[live tasks] The tasks a restart cut off could not be read.", error);
        return undefined;
      }
      if (typeof row !== "object" || row === null || !("tasks_json" in row)) return undefined;
      if (typeof row.tasks_json !== "string") return undefined;
      const tasks = cutOffTasks(row.tasks_json);
      return tasks.length === 0 ? undefined : restartCutOffNote(tasks);
    },
    delivered: (threadId) => {
      try {
        connection
          .prepare(
            "DELETE FROM thread_background_task_store WHERE mode = ? AND thread_id = ? AND cut_off = 1",
          )
          .run(mode, threadId);
      } catch (error) {
        console.error("[live tasks] A delivered restart note could not be cleared.", error);
      }
    },
  };
}
