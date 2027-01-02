import type { ThreadWithCheckout } from "@octant/contracts/checkout-threads";
import { coordinatorDirectionRefusal, mayDirectThreads } from "@octant/domain";

/** What a window calls a Project conversation wherever it stands beside coordinators. */
export const PROJECT_CONVERSATION_TITLE = "Project conversation";

/** Who directs a thread a person put under a coordinator, with its title when it is listed. */
export function threadDirector(
  thread: { readonly directorThreadId?: string; readonly directionWake?: true },
  titleByCoordinator: ReadonlyMap<string, string>,
): {
  readonly directorThreadId?: string;
  readonly directorTitle?: string;
  readonly directionWake?: boolean;
} {
  if (thread.directorThreadId === undefined) return {};
  const title = titleByCoordinator.get(String(thread.directorThreadId));
  return {
    directorThreadId: String(thread.directorThreadId),
    ...(title === undefined ? {} : { directorTitle: title }),
    ...(thread.directionWake === true ? { directionWake: true } : {}),
  };
}

interface ListedThreads {
  readonly threads: ReadonlyArray<ThreadWithCheckout>;
  readonly projectConversationIds?: ReadonlyArray<string> | undefined;
}

/** The coordinators that can take a thread of one of these Projects, in the list's order. */
export function directionDestinations(
  listed: ListedThreads,
  projectIds: ReadonlySet<string>,
): ReadonlyArray<{ readonly id: string; readonly title: string; readonly projectId: string }> {
  return listed.threads
    .filter((thread) => projectIds.has(String(thread.projectId)) && mayDirectThreads(thread))
    .map((thread) => ({
      id: String(thread.id),
      title:
        listed.projectConversationIds?.some((id) => String(id) === String(thread.id)) === true
          ? PROJECT_CONVERSATION_TITLE
          : thread.title,
      projectId: String(thread.projectId),
    }));
}

/**
 * The threads a window offers Coordinate on: ordinary ones with a coordinator
 * in their Project. The host decides again, with what only it knows.
 */
export function coordinatableThreads(
  listed: ListedThreads,
  plannerThreadIds: ReadonlySet<string>,
): ReadonlySet<string> {
  const coordinators = new Map(
    listed.threads.filter(mayDirectThreads).map((thread) => [String(thread.projectId), thread]),
  );
  const conversations = new Set(listed.projectConversationIds?.map(String));
  return new Set(
    listed.threads
      .filter((thread) => {
        const coordinator = coordinators.get(String(thread.projectId));
        return (
          coordinator !== undefined &&
          coordinatorDirectionRefusal({
            coordinator,
            thread,
            projectConversation: conversations.has(String(thread.id)),
            planner: plannerThreadIds.has(String(thread.id)),
            directed: thread.coordinatorDirection !== undefined,
            modelsShared: true,
          }) === undefined
        );
      })
      .map((thread) => String(thread.id)),
  );
}
