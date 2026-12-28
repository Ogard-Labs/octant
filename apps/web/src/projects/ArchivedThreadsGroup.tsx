import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useMemo } from "react";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { threadActivityTime } from "@octant/domain/thread-completion-policy";
import {
  useArchivedThreads,
  type ArchivedThreadEntry,
  type ArchiveReaders,
} from "../shell/archivedThreads";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import { SidebarGroup } from "../shell/SidebarGroup";
import { ARCHIVED_THREADS_GROUP_ID, type SidebarFolds } from "../shell/sidebarFolds";
import { SidebarThreadDragContext } from "../shell/useWorkspaceTabDrag";
import { OctantButton } from "../ui/base/OctantButton";
import type { ThreadListActions } from "./mergeThreadRowActions";
import { ProjectThreadRows } from "./ProjectThreadList";
import { SidebarSelectionContext } from "./sidebarSelection";

/** Where the sidebar reads archived threads, and what a row of one does. */
export interface ArchivedThreadsSource extends ArchiveReaders {
  readonly onOpenThread: (entry: ArchivedThreadEntry) => void;
  readonly onRestoreThread: (entry: ArchivedThreadEntry) => void;
}

const key = (mode: ThreadRoute | undefined, threadId: string) => `${mode ?? ""}:${threadId}`;

/**
 * The newest archived threads, last at the sidebar's foot while the person
 * shows them. They come from the host's archive pages, since the thread lists
 * carry none, and the Archive page has the rest.
 */
export function ArchivedThreadsGroup(props: {
  readonly source: ArchivedThreadsSource;
  readonly onOpenArchive?: () => void;
  readonly folds: SidebarFolds;
  /** Every thread the sidebar lists. One that leaves it may have been archived, so the read follows it. */
  readonly listedThreads: ReadonlyArray<ThreadNavigationItem>;
  readonly activeThreadId?: string;
  readonly openThreadIds?: ReadonlyArray<string>;
  readonly collapsedLimit: number;
  readonly projectNameForThread: (thread: ThreadNavigationItem) => string | undefined;
}) {
  const { source } = props;
  const listed = useMemo(
    () => new Set(props.listedThreads.map(({ mode, threadId }) => key(mode, threadId))),
    [props.listedThreads],
  );
  const archive = useArchivedThreads(source, [...listed].sort().join(" "));
  const entries = useMemo(
    () =>
      new Map(
        archive.rows
          // A thread the person just restored is back in the list above.
          .filter((entry) => !listed.has(key(entry.mode, entry.threadId)))
          .map((entry) => [key(entry.mode, entry.threadId), entry]),
      ),
    [archive.rows, listed],
  );
  const threads = useMemo(
    () =>
      [...entries.values()].map((entry): ThreadNavigationItem => ({
        mode: entry.mode,
        threadId: entry.threadId,
        title: entry.title,
        ...(entry.projectId === undefined ? {} : { projectId: entry.projectId }),
        updatedAt: threadActivityTime(entry),
        archived: true,
      })),
    [entries],
  );
  const { onOpenThread, onRestoreThread } = source;
  const actions = useMemo<ThreadListActions>(() => {
    const restores = (mode: ThreadRoute) => ({
      onReopenThread: (threadId: string) => {
        const entry = entries.get(key(mode, threadId));
        if (entry !== undefined) onRestoreThread(entry);
      },
    });
    return {
      byMode: {
        [THREAD_ROUTE.text]: restores(THREAD_ROUTE.text),
        [THREAD_ROUTE.folder]: restores(THREAD_ROUTE.folder),
        [THREAD_ROUTE.checkout]: restores(THREAD_ROUTE.checkout),
      },
    };
  }, [entries, onRestoreThread]);
  return (
    <SidebarGroup
      // The host says that older ones remain and not how many, so the count
      // stands only once every archived thread has been read.
      count={archive.older ? 0 : threads.length}
      folds={props.folds}
      id={ARCHIVED_THREADS_GROUP_ID}
      label="Archived"
      rowsClassName="project-threads"
      shelf={ARCHIVED_THREADS_GROUP_ID}
    >
      {(folded) => (
        // An archived thread is opened or restored. It is not dragged, or
        // picked with the threads above for a change it cannot take.
        <SidebarThreadDragContext.Provider value={null}>
          <SidebarSelectionContext.Provider value={null}>
            <ProjectThreadRows
              actions={actions}
              {...(props.activeThreadId === undefined
                ? {}
                : { activeThreadId: props.activeThreadId })}
              {...(props.openThreadIds === undefined ? {} : { openThreadIds: props.openThreadIds })}
              collapsedLimit={props.collapsedLimit}
              onSelectThread={(threadId, mode) => {
                const entry = entries.get(key(mode, threadId));
                if (entry !== undefined) onOpenThread(entry);
              }}
              projectNameForThread={props.projectNameForThread}
              threads={folded ? [] : threads}
            />
            {folded ? null : (
              <>
                {archive.loading || (threads.length > 0 && !archive.unavailable) ? null : (
                  <p className="project-nav__empty" role="status">
                    {archive.unavailable
                      ? "Some archived threads are unavailable for now."
                      : "Nothing archived."}
                  </p>
                )}
                {props.onOpenArchive === undefined ||
                (threads.length === 0 && !archive.unavailable) ? null : (
                  <OctantButton
                    className="project-threads__more justify-start window-no-drag"
                    onClick={props.onOpenArchive}
                    type="button"
                    variant="bare"
                  >
                    Open Archive
                  </OctantButton>
                )}
              </>
            )}
          </SidebarSelectionContext.Provider>
        </SidebarThreadDragContext.Provider>
      )}
    </SidebarGroup>
  );
}
