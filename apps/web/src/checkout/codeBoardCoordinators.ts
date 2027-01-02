/**
 * The window's coordinators, by id, with their titles. A card carries its
 * worker's coordinator id from the host; the title comes from the window's
 * thread list, since a title is the thread's own and the board read names
 * only the worker (docs/design/workspace.md#coordinators). The designated
 * planner is listed, because it reads as a coordinator.
 */
export interface CodeBoardCoordinators {
  readonly titleByCoordinator: ReadonlyMap<string, string>;
  /**
   * Whether the Show workers setting lists workers on the board for this
   * Project (docs/design/workspace.md#coordinators). Absent shows every worker.
   */
  readonly workersOnBoard?: (projectId: string) => boolean;
  /** Each coordinator's Project, so the Coordinator filter offers only those shown. */
  readonly projectByCoordinator?: ReadonlyMap<string, string>;
}

/**
 * The title of the coordinator that directs each thread in the window's list,
 * for the "via <coordinator>" label on its Needs you and Inbox rows.
 */
export function coordinatorTitleByWorker(
  threads: ReadonlyArray<{
    readonly threadId: string;
    readonly title: string;
    readonly coordinator?: true;
    readonly coordinatorThreadId?: string;
    readonly directorThreadId?: string;
  }>,
): ReadonlyMap<string, string> {
  const { titleByCoordinator } = codeBoardCoordinators(threads);
  const byWorker = new Map<string, string>();
  for (const thread of threads) {
    const directorId = thread.coordinatorThreadId ?? thread.directorThreadId;
    if (directorId === undefined) continue;
    const title = titleByCoordinator.get(String(directorId));
    if (title !== undefined) byWorker.set(String(thread.threadId), title);
  }
  return byWorker;
}

export function codeBoardCoordinators(
  threads: ReadonlyArray<{
    readonly threadId: string;
    readonly title: string;
    readonly projectId?: string;
    readonly coordinator?: true | boolean;
  }>,
  workersOnBoard?: (projectId: string) => boolean,
): CodeBoardCoordinators {
  const coordinators = threads.filter((thread) => thread.coordinator === true);
  return {
    titleByCoordinator: new Map(
      coordinators.map((thread) => [String(thread.threadId), thread.title]),
    ),
    ...(workersOnBoard === undefined
      ? {}
      : {
          workersOnBoard,
          projectByCoordinator: new Map(
            coordinators.flatMap((thread) =>
              thread.projectId === undefined
                ? []
                : [[String(thread.threadId), String(thread.projectId)] as const],
            ),
          ),
        }),
  };
}
