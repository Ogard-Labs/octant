import type { ThreadRowActivity } from "../shell/navigationModel";

/** A folder or checkout thread as the Projects page counts it. */
export interface CountedModeThread {
  readonly id: string;
  readonly lifecycle: string;
  readonly projectId?: string | undefined;
}

/** What a sidebar row says of a thread's work. */
interface CountedRowState {
  readonly activity?: ThreadRowActivity | undefined;
  readonly updatedAt?: string | undefined;
}

/** A Work or Code row, which marks a Project's own conversation. */
export interface CountedNavigationRow extends CountedRowState {
  readonly threadId: string;
  readonly projectConversation?: boolean | undefined;
}

/** A row of the Chat sidebar, which lists only threads that are not archived. */
export interface CountedFolderlessThreadRow extends CountedRowState {
  readonly projectId?: string | undefined;
}

/** A Project's work at a glance, as its card says it. */
export interface ProjectWork {
  readonly threads: number;
  readonly working: number;
  readonly needsYou: number;
  /** When a thread of it last moved, where a row says so. */
  readonly lastActiveAt?: string;
}

export const NO_PROJECT_WORK: ProjectWork = { threads: 0, working: 0, needsYou: 0 };

/**
 * What each Project holds, keyed by Project id, as the Projects page's cards
 * say it: every folder and checkout thread that is not archived, every row the
 * Chat sidebar lists under the Project, how many of them work or ask, and
 * when one last moved.
 */
export function projectWork(input: {
  readonly modeThreads: ReadonlyArray<CountedModeThread>;
  readonly navigationRows: ReadonlyArray<CountedNavigationRow>;
  readonly textThreadRows: ReadonlyArray<CountedFolderlessThreadRow>;
}): ReadonlyMap<string, ProjectWork> {
  const rows = new Map(input.navigationRows.map((row) => [String(row.threadId), row]));
  const work = new Map<string, ProjectWork>();
  const add = (projectId: string, row: CountedRowState | undefined) => {
    const held = work.get(projectId) ?? NO_PROJECT_WORK;
    const at = row?.updatedAt;
    const last =
      at !== undefined && (held.lastActiveAt === undefined || at > held.lastActiveAt)
        ? at
        : held.lastActiveAt;
    work.set(projectId, {
      threads: held.threads + 1,
      working: held.working + (row?.activity === "working" ? 1 : 0),
      needsYou: held.needsYou + (row?.activity === "attention" ? 1 : 0),
      ...(last === undefined ? {} : { lastActiveAt: last }),
    });
  };
  for (const thread of input.modeThreads) {
    if (thread.lifecycle === "archived" || thread.projectId === undefined) continue;
    const row = rows.get(String(thread.id));
    // A Project's conversation is not one of its threads: counted, the list
    // said 3 beside a Project whose own page listed 2.
    if (row?.projectConversation === true) continue;
    add(String(thread.projectId), row);
  }
  // A memory Project's threads are the rows the Chat sidebar lists under it:
  // left out, a memory Project with six threads read 0.
  for (const row of input.textThreadRows) {
    if (row.projectId !== undefined) add(row.projectId, row);
  }
  return work;
}
