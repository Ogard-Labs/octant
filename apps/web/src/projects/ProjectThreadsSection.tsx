import type { ProjectSummary } from "@octant/contracts/projects";
import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";
import { orderThreadsByRecency, threadsInProject } from "./projectThreadGrouping";
import { ProjectThreadList, type ProjectThreadListStatus } from "./ProjectThreadList";

/**
 * The active mode's thread navigation, offered to whatever Project Overview the
 * workspace renders.
 *
 * The Overview sits several layers below the shell that owns thread navigation,
 * and the layers between it belong to other surfaces. Rather than thread props
 * through them, the shell publishes the same list and the same selection
 * handler the sidebar uses.
 */
export interface ProjectThreadsAccess {
  readonly errorMessage?: string;
  readonly onRetry?: () => void;
  /** The sidebar's own handler, so a row opens the thread the same way. */
  readonly onSelectThread: (navigationId: string) => void;
  /**
   * The sidebar row's own pin, so a row here is pinned the same way and its
   * row offers Pin as a Code Project's row does. A Chat Project's own page
   * reads it for its rows too (`useProjectThreadsAccess`).
   */
  readonly onPinThread?: (threadId: string, pinned: boolean) => void;
  readonly status: ProjectThreadListStatus;
  /** Every thread the mode navigates, unfiltered; this section groups it. */
  readonly threads: ReadonlyArray<ChatThreadNavigationItem>;
}

const ProjectThreadsContext = createContext<ProjectThreadsAccess | undefined>(undefined);

/** The active mode's thread navigation, for a mode's own Project page. */
export function useProjectThreadsAccess(): ProjectThreadsAccess | undefined {
  return useContext(ProjectThreadsContext);
}

export function ProjectThreadsProvider(props: {
  readonly children: ReactNode;
  readonly value: ProjectThreadsAccess;
}) {
  return (
    <ProjectThreadsContext.Provider value={props.value}>
      {props.children}
    </ProjectThreadsContext.Provider>
  );
}

/**
 * A Project's threads, newest activity first.
 *
 * "Recent activity" here is exactly the thread rows the app already holds,
 * ordered by the `updatedAt` the host reports, with the unread and follow-up
 * markers the navigation already carries. Nothing summarizes a thread's last
 * message, author, or turn count: the renderer has no such projection, and
 * inventing one would read as host truth. A richer feed would need the server
 * to project per-thread last-event detail into thread navigation.
 *
 * Renders nothing when no surface published thread navigation — a surface that
 * never offered threads must not claim this Project has none.
 */
export function ProjectThreadsSection(props: { readonly project: ProjectSummary }) {
  const access = useContext(ProjectThreadsContext);
  const projectName = props.project.name;
  // The list memoizes its rows, so the array and the name accessor have to keep
  // their identity between renders or every row re-renders with them.
  const threads = useMemo(
    () =>
      access === undefined
        ? []
        : orderThreadsByRecency(threadsInProject(access.threads, props.project.id)),
    [access, props.project.id],
  );
  const projectNameForThread = useCallback(() => projectName, [projectName]);
  const onPinThread = access?.onPinThread;
  const actions = useMemo(
    () => (onPinThread === undefined ? undefined : { onPinThread }),
    [onPinThread],
  );
  if (access === undefined) return null;
  return (
    <section
      aria-label={`Threads and recent activity in ${props.project.name}`}
      className="project-overview__threads"
    >
      <header className="project-overview__threads-header">
        <h2>Threads and recent activity</h2>
        <p>Threads in this Project, most recently updated first.</p>
      </header>
      <ProjectThreadList
        {...(actions === undefined ? {} : { actions })}
        emptyMessage="No threads in this Project yet."
        {...(access.errorMessage === undefined ? {} : { errorMessage: access.errorMessage })}
        {...(access.onRetry === undefined ? {} : { onRetry: access.onRetry })}
        onSelectThread={access.onSelectThread}
        projectNameForThread={projectNameForThread}
        status={access.status}
        threads={threads}
      />
    </section>
  );
}
