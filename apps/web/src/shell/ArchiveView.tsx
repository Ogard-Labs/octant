import "../styles/archive-view.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type {
  ChatArchivedThreads,
  CodeArchivedThreads,
  WorkArchivedThreads,
} from "@octant/contracts";
import type { OctantMode } from "@octant/contracts/modes";
import { Archive } from "../ui/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { Surface, SurfaceHeader } from "../surface/SurfaceHeader";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";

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
  readonly onClose: () => void;
  readonly onOpenThread: (entry: ArchivedThreadEntry) => void;
  /**
   * Restore, with Undo; true once the host accepted it, and the row then
   * leaves the page. `onUndone` brings it back once the Undo archived it again.
   */
  readonly onRestoreThread?: (entry: ArchivedThreadEntry, onUndone: () => void) => Promise<boolean>;
  readonly projects: ReadonlyArray<ArchiveProject>;
}

/** The archived threads of one mode, a page at a time; `nextCursor` is present while older ones remain. */
interface ArchivePages {
  readonly status: "loading" | "ready" | "unavailable";
  readonly entries: ReadonlyArray<ArchivedThreadEntry>;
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
  toEntry: (thread: T) => ArchivedThreadEntry,
): { readonly pages: ArchivePages; readonly loadMore: () => void } {
  const [pages, setPages] = useState<ArchivePages>({
    status: "loading",
    entries: [],
    loadingMore: false,
  });
  const toEntryRef = useRef(toEntry);
  toEntryRef.current = toEntry;
  useEffect(() => {
    let active = true;
    if (reader === undefined) {
      setPages({ status: "ready", entries: [], loadingMore: false });
      return () => {
        active = false;
      };
    }
    setPages({ status: "loading", entries: [], loadingMore: false });
    void reader
      .archivedThreads({ limit: ARCHIVE_PAGE_SIZE })
      .then((page) => {
        if (!active) return;
        setPages({
          status: "ready",
          entries: page.threads.map(toEntryRef.current),
          ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
          loadingMore: false,
        });
      })
      .catch(() => {
        if (active) setPages({ status: "unavailable", entries: [], loadingMore: false });
      });
    return () => {
      active = false;
    };
  }, [reader]);
  const loadMore = () => {
    const before = pages.nextCursor;
    if (reader === undefined || before === undefined || pages.loadingMore) return;
    setPages((current) => ({ ...current, loadingMore: true }));
    void reader
      .archivedThreads({ before, limit: ARCHIVE_PAGE_SIZE })
      .then((page) =>
        setPages((current) => ({
          status: "ready",
          entries: [...current.entries, ...page.threads.map(toEntryRef.current)],
          ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
          loadingMore: false,
        })),
      )
      .catch(() => setPages((current) => ({ ...current, loadingMore: false })));
  };
  return { pages, loadMore };
}

const ALL_PROJECTS = "all";
const UNFILED = "unfiled";

/**
 * The oldest time every paged mode has loaded back to. The modes page
 * separately, newest first, so a mode with older pages left may still hold
 * threads newer than another mode's loaded ones: a row older than this horizon
 * is held back, or the next page would land above rows already shown.
 */
function loadedHorizon(sources: ReadonlyArray<ArchivePages>): string | undefined {
  let horizon: string | undefined;
  for (const source of sources) {
    if (source.nextCursor === undefined) continue;
    const oldest = source.entries.at(-1)?.updatedAt ?? "";
    if (horizon === undefined || oldest > horizon) horizon = oldest;
  }
  return horizon;
}

export function ArchiveView(props: ArchiveViewProps) {
  const [projectFilter, setProjectFilter] = useState(ALL_PROJECTS);
  const chat = useArchivePages(props.chatClient, (thread) => ({
    mode: "chat",
    threadId: String(thread.id),
    title: thread.title,
    ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
    updatedAt: thread.updatedAt,
  }));
  const code = useArchivePages(props.codeClient, (thread) => ({
    mode: "code",
    threadId: String(thread.id),
    title: thread.title,
    projectId: String(thread.projectId),
    updatedAt: thread.updatedAt,
  }));
  const work = useArchivePages(props.workClient, (thread) => ({
    mode: "work",
    threadId: String(thread.id),
    title: thread.title,
    ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
    updatedAt: thread.updatedAt,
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

  const horizon = loadedHorizon([code.pages, work.pages, chat.pages]);
  const entries = useMemo(() => {
    const combined = [...code.pages.entries, ...work.pages.entries, ...chat.pages.entries];
    return combined
      .filter((entry) => {
        if (restored.has(`${entry.mode}:${entry.threadId}`)) return false;
        if (horizon !== undefined && (entry.updatedAt ?? "") < horizon) return false;
        if (projectFilter === ALL_PROJECTS) return true;
        if (projectFilter === UNFILED) return entry.projectId === undefined;
        return entry.projectId === projectFilter;
      })
      .sort((left, right) => (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""));
  }, [
    chat.pages.entries,
    code.pages.entries,
    horizon,
    projectFilter,
    restored,
    work.pages.entries,
  ]);

  // A filter over nothing frames the one empty line in controls that cannot
  // change it. Once a filter is chosen it stays, as the way out of its result.
  const loadingArchive =
    chat.pages.status === "loading" ||
    code.pages.status === "loading" ||
    work.pages.status === "loading";
  const firstLoad = loadingArchive && entries.length === 0;
  const nothingArchived = !loadingArchive && projectFilter === ALL_PROJECTS && entries.length === 0;
  const olderArchived =
    code.pages.nextCursor !== undefined ||
    work.pages.nextCursor !== undefined ||
    chat.pages.nextCursor !== undefined;
  // A read that failed is not an empty archive: the empty line says so
  // instead of "Nothing archived", and the status lines stay for a list.
  const archiveUnreadable =
    code.pages.status === "unavailable" ||
    work.pages.status === "unavailable" ||
    chat.pages.status === "unavailable";
  // Only the mode whose loaded pages end at the horizon holds rows back; a
  // page from another mode would add rows that stay hidden.
  const loadOlderArchived = () => {
    for (const source of [code, work, chat]) {
      if (
        source.pages.nextCursor !== undefined &&
        (source.pages.entries.at(-1)?.updatedAt ?? "") === horizon
      ) {
        source.loadMore();
      }
    }
  };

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

  const projectNames = useMemo(
    () => new Map(props.projects.map((project) => [project.id, project.name])),
    [props.projects],
  );

  return (
    <Surface
      ariaLabel="Archive"
      measure="wide"
      header={<SurfaceHeader onBack={props.onClose} title="Archive" />}
    >
      {nothingArchived || firstLoad ? null : (
        <div className="surface-toolbar">
          <OctantSelectField
            aria-label="Filter archive by Project"
            className="w-auto min-w-[12rem]"
            onValueChange={(value) => setProjectFilter(value)}
            options={[
              { id: ALL_PROJECTS, label: "All Projects" },
              { id: UNFILED, label: "No Project" },
              ...props.projects.map((project) => ({
                id: project.id,
                label: project.name,
              })),
            ]}
            value={projectFilter}
          />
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
          icon={<Archive size={20} />}
          detail={
            archiveUnreadable
              ? "Some of the archive could not be read for now."
              : projectFilter === ALL_PROJECTS
                ? "Archived threads will appear here."
                : olderArchived
                  ? "None of the archived threads shown so far belong to this Project."
                  : "No archived threads belong to this Project."
          }
          title={
            archiveUnreadable
              ? "Archive unavailable"
              : projectFilter === ALL_PROJECTS
                ? "Nothing archived"
                : olderArchived
                  ? "No match so far"
                  : "No match"
          }
          {...(showOlder === null ? {} : { action: showOlder })}
        />
      ) : (
        <ul className="surface-list">
          {entries.map((entry) => (
            <li className="surface-row archive-view__item" key={rowKey(entry)}>
              <OctantButton
                className="archive-view__row"
                onClick={() => props.onOpenThread(entry)}
                type="button"
                variant="bare"
              >
                <span className="surface-row__copy">
                  <span className="oct-row-label">{entry.title}</span>
                  <span className="oct-meta">
                    {projectNames.get(entry.projectId ?? "") ?? "No Project"}
                  </span>
                </span>
                <span className="oct-meta">{modeLabel(entry.mode)}</span>
              </OctantButton>
              {onRestoreThread === undefined ? null : (
                <span className="surface-row__control">
                  <OctantButton
                    aria-label={`Restore ${entry.title}`}
                    disabled={restoring.has(rowKey(entry))}
                    onClick={() => restore(entry)}
                    type="button"
                    variant="secondary"
                  >
                    Restore
                  </OctantButton>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {entries.length > 0 && showOlder !== null ? (
        <div className="archive-view__more">{showOlder}</div>
      ) : null}

      {entries.length > 0 &&
      (code.pages.status === "unavailable" || work.pages.status === "unavailable") ? (
        <p className="oct-meta" role="status">
          Some Work or Code archive is unavailable for now.
        </p>
      ) : null}

      {entries.length > 0 && chat.pages.status === "unavailable" ? (
        <p className="oct-meta" role="status">
          Chat archive is unavailable for now. Work and Code results still show.
        </p>
      ) : null}
    </Surface>
  );
}

function modeLabel(mode: OctantMode): string {
  if (mode === "chat") return "Chat";
  if (mode === "work") return "Work";
  return "Code";
}
