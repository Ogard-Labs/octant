import "../styles/page-list.css";
import "../styles/archive-view.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type {
  ChatArchivedThreads,
  CodeArchivedThreads,
  ThreadQuietUpdate,
  WorkArchivedThreads,
} from "@octant/contracts";
import { threadActivityTime } from "@octant/domain/thread-completion-policy";
import type { OctantMode } from "@octant/contracts/modes";
import { Archive, Search } from "../ui/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMinuteTick } from "../polling/useMinuteTick";
import { ProjectNamed } from "../projects/ProjectMark";
import { SCRATCH_PROJECT_GROUP_LABEL } from "../projects/scratchProject";
import { FilterMenu, FilterMenuGroup } from "../surface/FilterMenu";
import { Surface, SurfaceHeader } from "../surface/SurfaceHeader";
import { Age } from "../surface/SurfaceTableCells";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";

export interface ArchivedThreadEntry {
  readonly mode: OctantMode;
  readonly projectId?: string;
  readonly threadId: string;
  readonly title: string;
  readonly updatedAt?: string;
  /** A Work task marked Done, whose Restore clears the mark and whose Undo puts it back. */
  readonly workDone?: boolean;
}

export interface ArchiveProject {
  readonly id: string;
  readonly name: string;
}

export interface ArchiveViewProps {
  /** Archived threads page from the host, a mode at a time; navigation does not list them. */
  readonly chatClient?: ArchiveReader<ChatArchivedThreads["threads"][number]>;
  readonly codeClient?: ArchiveReader<CodeArchivedThreads["threads"][number]>;
  readonly workClient?: ArchiveReader<WorkArchivedThreads["threads"][number]>;
  readonly onOpenThread: (entry: ArchivedThreadEntry) => void;
  /**
   * Restore, with Undo; true once the host accepted it, and the row then
   * leaves the page. `onUndone` brings it back once the Undo archived it again.
   */
  readonly onRestoreThread?: (entry: ArchivedThreadEntry, onUndone: () => void) => Promise<boolean>;
  readonly projects: ReadonlyArray<ArchiveProject>;
}

interface ArchiveRow extends ArchivedThreadEntry {
  readonly updatedAt: string;
  readonly quietUpdate?: ThreadQuietUpdate | undefined;
}

/** The archived threads of one mode, a page at a time; `nextCursor` is present while older ones remain. */
interface ArchivePages {
  readonly status: "loading" | "ready" | "unavailable";
  readonly entries: ReadonlyArray<ArchiveRow>;
  readonly nextCursor?: string;
  readonly loadingMore: boolean;
}

const ARCHIVE_PAGE_SIZE = 50;
const ARCHIVE_OUTLINE_ROWS = ["first", "second", "third", "fourth"] as const;

export interface ArchiveReader<T> {
  archivedThreads(page: {
    readonly before?: string;
    readonly limit: number;
  }): Promise<{ readonly threads: ReadonlyArray<T>; readonly nextCursor?: string | undefined }>;
}

function useArchivePages<T>(
  reader: ArchiveReader<T> | undefined,
  toEntry: (thread: T) => ArchiveRow,
): { readonly pages: ArchivePages; readonly loadMore: () => void } {
  const [pages, setPages] = useState<ArchivePages>({
    status: "loading",
    entries: [],
    loadingMore: false,
  });
  const toEntryRef = useRef(toEntry);
  toEntryRef.current = toEntry;
  const readMore = useRef<((before: string) => void) | undefined>(undefined);
  useEffect(() => {
    if (reader === undefined) {
      setPages({ status: "ready", entries: [], loadingMore: false });
      return;
    }
    let active = true;
    const load = async (before?: string) => {
      let cursor = before;
      const seen = new Set(before === undefined ? [] : [before]);
      try {
        while (active) {
          const page = await reader.archivedThreads({
            limit: ARCHIVE_PAGE_SIZE,
            ...(cursor === undefined ? {} : { before: cursor }),
          });
          if (!active) return;
          // Code checks Project access after paging. An entirely hidden page
          // gives no boundary for the merge, so follow it until one is known.
          if (page.threads.length === 0 && page.nextCursor !== undefined) {
            if (seen.has(page.nextCursor)) throw new Error("Archive cursor repeated.");
            seen.add(page.nextCursor);
            cursor = page.nextCursor;
            continue;
          }
          const entries = page.threads.map(toEntryRef.current);
          setPages((current) => ({
            status: "ready",
            entries: before === undefined ? entries : [...current.entries, ...entries],
            ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
            loadingMore: false,
          }));
          return;
        }
      } catch {
        if (!active) return;
        if (before === undefined)
          setPages({ status: "unavailable", entries: [], loadingMore: false });
        else setPages((current) => ({ ...current, loadingMore: false }));
      }
    };
    readMore.current = (before) => {
      setPages((current) => ({ ...current, loadingMore: true }));
      void load(before);
    };
    setPages({ status: "loading", entries: [], loadingMore: false });
    void load();
    return () => {
      active = false;
      readMore.current = undefined;
    };
  }, [reader]);
  const loadMore = () => {
    if (pages.nextCursor !== undefined && !pages.loadingMore) readMore.current?.(pages.nextCursor);
  };
  return { pages, loadMore };
}

const ALL_PROJECTS = "all";
const UNFILED = "unfiled";

// Match the phone's host order. Within a mode the host already breaks ties by id.
const MODE_ORDER: Readonly<Record<OctantMode, number>> = { chat: 0, work: 1, code: 2 };

function compareArchiveRows(left: ArchiveRow, right: ArchiveRow): number {
  const a = threadActivityTime(left);
  const b = threadActivityTime(right);
  if (a !== b) return a > b ? -1 : 1;
  return MODE_ORDER[left.mode] - MODE_ORDER[right.mode];
}

/**
 * A row beyond the newest page end waits until that mode catches up. Include
 * the mode in the cut so a tie on the next page cannot jump a visible row.
 */
function loadedHorizon(sources: ReadonlyArray<ArchivePages>): ArchiveRow | undefined {
  let horizon: ArchiveRow | undefined;
  for (const source of sources) {
    if (source.nextCursor === undefined) continue;
    const oldest = source.entries.at(-1);
    if (
      oldest !== undefined &&
      (horizon === undefined || compareArchiveRows(oldest, horizon) < 0)
    ) {
      horizon = oldest;
    }
  }
  return horizon;
}

/** A thread matches by its title or its Project's name. */
function matchesSearch(
  entry: ArchiveRow,
  projectNames: ReadonlyMap<string, string>,
  search: string,
): boolean {
  const query = search.trim().toLowerCase();
  return (
    query === "" ||
    entry.title.toLowerCase().includes(query) ||
    (projectNames.get(entry.projectId ?? "") ?? "").toLowerCase().includes(query)
  );
}

export function ArchiveView(props: ArchiveViewProps) {
  const [projectFilter, setProjectFilter] = useState(ALL_PROJECTS);
  const [search, setSearch] = useState("");
  const now = useMinuteTick().getTime();
  const chat = useArchivePages(props.chatClient, (thread) => ({
    mode: "chat",
    threadId: String(thread.id),
    title: thread.title,
    ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
    updatedAt: thread.updatedAt,
    ...(thread.quietUpdate === undefined ? {} : { quietUpdate: thread.quietUpdate }),
  }));
  const code = useArchivePages(props.codeClient, (thread) => ({
    mode: "code",
    threadId: String(thread.id),
    title: thread.title,
    projectId: String(thread.projectId),
    updatedAt: thread.updatedAt,
    ...(thread.quietUpdate === undefined ? {} : { quietUpdate: thread.quietUpdate }),
  }));
  const work = useArchivePages(props.workClient, (thread) => ({
    mode: "work",
    threadId: String(thread.id),
    title: thread.title,
    ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
    updatedAt: thread.updatedAt,
    ...(thread.quietUpdate === undefined ? {} : { quietUpdate: thread.quietUpdate }),
    ...(thread.completionConfirmed === true ? { workDone: true } : {}),
  }));

  // Rows the host restored leave the page until their Undo archives them
  // again; the rest wait on their answer.
  const [restored, setRestored] = useState<ReadonlySet<string>>(() => new Set());
  const [restoring, setRestoring] = useState<ReadonlySet<string>>(() => new Set());
  const rowKey = (entry: ArchivedThreadEntry) => `${entry.mode}:${entry.threadId}`;
  const onRestoreThread = props.onRestoreThread;
  const restore = (entry: ArchivedThreadEntry) => {
    if (onRestoreThread === undefined) return;
    const key = rowKey(entry);
    setRestoring((current) => new Set(current).add(key));
    const undone = () =>
      setRestored((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    void onRestoreThread(entry, undone)
      .catch(() => false)
      .then((accepted) => {
        setRestoring((current) => {
          const next = new Set(current);
          next.delete(key);
          return next;
        });
        if (accepted) setRestored((current) => new Set(current).add(key));
      });
  };

  const projectNames = useMemo(
    () => new Map(props.projects.map((project) => [project.id, project.name])),
    [props.projects],
  );

  const horizon = loadedHorizon([code.pages, work.pages, chat.pages]);
  const entries = useMemo(() => {
    const combined = [...code.pages.entries, ...work.pages.entries, ...chat.pages.entries];
    return combined
      .filter((entry) => {
        if (restored.has(`${entry.mode}:${entry.threadId}`)) return false;
        if (horizon !== undefined && compareArchiveRows(entry, horizon) > 0) return false;
        if (!matchesSearch(entry, projectNames, search)) return false;
        if (projectFilter === ALL_PROJECTS) return true;
        if (projectFilter === UNFILED) return entry.projectId === undefined;
        return entry.projectId === projectFilter;
      })
      .sort(compareArchiveRows);
  }, [
    chat.pages.entries,
    code.pages.entries,
    horizon,
    projectFilter,
    projectNames,
    restored,
    search,
    work.pages.entries,
  ]);

  // Until every mode has a visible row, ends or fails, another mode's first
  // row might still belong above every row already received.
  const firstLoad =
    chat.pages.status === "loading" ||
    code.pages.status === "loading" ||
    work.pages.status === "loading";
  // Once a filter is chosen it stays, as the way out of its result.
  const narrowed = projectFilter !== ALL_PROJECTS || search.trim() !== "";
  const nothingArchived = !firstLoad && !narrowed && entries.length === 0;
  const olderArchived =
    code.pages.nextCursor !== undefined ||
    work.pages.nextCursor !== undefined ||
    chat.pages.nextCursor !== undefined;
  // A read that failed is not an empty archive: the empty line says so
  // instead of "Nothing archived", and a partial list keeps its status line.
  const archiveUnreadable =
    code.pages.status === "unavailable" ||
    work.pages.status === "unavailable" ||
    chat.pages.status === "unavailable";
  // Only the mode whose loaded pages end at the horizon holds rows back; a
  // page from another mode would add rows that stay hidden.
  const loadOlderArchived = () => {
    for (const source of [code, work, chat]) {
      if (source.pages.nextCursor !== undefined && source.pages.entries.at(-1) === horizon) {
        source.loadMore();
      }
    }
  };

  const searching = search.trim() !== "";
  const showOlder = olderArchived ? (
    <OctantButton
      disabled={code.pages.loadingMore || work.pages.loadingMore || chat.pages.loadingMore}
      onClick={loadOlderArchived}
      size="sm"
      type="button"
      variant="secondary"
    >
      Show older
    </OctantButton>
  ) : null;

  return (
    <Surface ariaLabel="Archive" header={<SurfaceHeader title="Archive" />}>
      {nothingArchived || firstLoad ? null : (
        <div className="surface-toolbar surface-toolbar--table">
          <label className="surface-toolbar__search">
            <span className="sr-only">Search archived threads</span>
            <Search aria-hidden="true" size={16} />
            <OctantInput
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search archived threads"
              type="search"
              value={search}
            />
          </label>
          <FilterMenu
            count={projectFilter === ALL_PROJECTS ? 0 : 1}
            onReset={() => setProjectFilter(ALL_PROJECTS)}
          >
            <FilterMenuGroup<string>
              label="Project"
              onChange={setProjectFilter}
              options={[
                { value: ALL_PROJECTS, label: "All Projects" },
                { value: UNFILED, label: SCRATCH_PROJECT_GROUP_LABEL },
                ...props.projects.map((project) => ({
                  value: String(project.id),
                  label: project.name,
                })),
              ]}
              value={projectFilter}
            />
          </FilterMenu>
        </div>
      )}

      {firstLoad ? (
        // The rows in outline, where the list will be: a spinner in the middle
        // of the page was swapped for a row at the top when the read arrived.
        <div aria-label="Loading archive" className="surface-loading__rows" role="status">
          {ARCHIVE_OUTLINE_ROWS.map((row) => (
            <span aria-hidden="true" className="skeleton surface-loading__row" key={row} />
          ))}
        </div>
      ) : entries.length === 0 ? (
        <OctantEmpty
          layout="line"
          icon={<Archive size={24} />}
          detail={
            archiveUnreadable
              ? "Some of the archive could not be read for now."
              : !narrowed
                ? "Threads you archive are kept here, and so are settled threads once the time set in Settings has passed. Restore brings one back."
                : searching
                  ? olderArchived
                    ? "None of the archived threads shown so far match the search."
                    : "No archived threads match the search."
                  : olderArchived
                    ? "None of the archived threads shown so far belong to this Project."
                    : "No archived threads belong to this Project."
          }
          title={
            archiveUnreadable
              ? "Archive unavailable"
              : !narrowed
                ? "Nothing archived"
                : olderArchived
                  ? "No match so far"
                  : "No match"
          }
          {...(showOlder === null ? {} : { action: showOlder })}
        />
      ) : (
        <div className="archive-view__list">
          <ul aria-label="Archived threads" className="page-list">
            {entries.map((entry) => (
              <li key={rowKey(entry)}>
                <div className="page-row">
                  <OctantButton
                    className="page-row__open"
                    onClick={() => props.onOpenThread(entry)}
                    type="button"
                    variant="bare"
                  >
                    <span className="page-row__title">{entry.title}</span>
                    <span className="page-row__meta page-row__meta--project">
                      <ProjectNamed
                        name={
                          projectNames.get(entry.projectId ?? "") ?? SCRATCH_PROJECT_GROUP_LABEL
                        }
                        projectId={entry.projectId}
                      />
                    </span>
                    <span className="page-row__age archive-view__age">
                      <span className="sr-only">Archived </span>
                      <Age at={threadActivityTime(entry)} now={now} />
                    </span>
                  </OctantButton>
                  {onRestoreThread === undefined ? null : (
                    <span className="page-row__actions page-row__actions--quiet">
                      <OctantButton
                        aria-label={`Restore ${entry.title}`}
                        disabled={restoring.has(rowKey(entry))}
                        onClick={() => restore(entry)}
                        size="sm"
                        type="button"
                        variant="secondary"
                      >
                        Restore
                      </OctantButton>
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!firstLoad && entries.length > 0 && showOlder !== null ? (
        <div className="archive-view__more">{showOlder}</div>
      ) : null}

      {!firstLoad && entries.length > 0 && archiveUnreadable ? (
        <p className="oct-meta" role="status">
          Some archived threads are unavailable for now.
        </p>
      ) : null}
    </Surface>
  );
}
