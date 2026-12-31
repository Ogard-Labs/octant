import "../styles/page-list.css";
import "../styles/archive-view.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { threadActivityTime } from "@octant/domain/thread-completion-policy";
import { Archive, Search } from "../ui/icons";
import { useMemo, useState, type ReactNode } from "react";
import { useMinuteTick } from "../polling/useMinuteTick";
import { ProjectNamed } from "../projects/ProjectMark";
import { SCRATCH_PROJECT_GROUP_LABEL } from "../projects/scratchProject";
import { FilterMenu, FilterMenuGroup } from "../surface/FilterMenu";
import { PageSection } from "../surface/PageSection";
import { Surface, SurfaceHeader, SurfaceTools } from "../surface/SurfaceHeader";
import { Age } from "../surface/SurfaceTableCells";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import {
  useArchivedThreads,
  type ArchivedThreadEntry,
  type ArchiveReaders,
  type ArchiveRow,
} from "./archivedThreads";

export interface ArchiveProject {
  readonly id: string;
  readonly name: string;
}

export interface ArchiveViewProps extends ArchiveReaders {
  readonly onOpenThread: (entry: ArchivedThreadEntry) => void;
  /**
   * Restore, with Undo; true once the host accepted it, and the row then
   * leaves the page. `onUndone` brings it back once the Undo archived it again.
   */
  readonly onRestoreThread?: (entry: ArchivedThreadEntry, onUndone: () => void) => Promise<boolean>;
  readonly projects: ReadonlyArray<ArchiveProject>;
  /** Changes when a thread leaves or joins the lists, so the newest page is read again. */
  readonly revision?: string;
  /** The Projects the person archived, whose threads left the sidebar with them. */
  readonly archivedProjects?: ReadonlyArray<ArchiveProject>;
  /** Brings an archived Project back; the row leaves once the host accepted it. */
  readonly onRestoreProject?: (projectId: string) => Promise<unknown>;
}

const ARCHIVE_OUTLINE_ROWS = ["first", "second", "third", "fourth"] as const;

const ALL_PROJECTS = "all";
const UNFILED = "unfiled";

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

/** The threads, under a name of their own only where archived Projects stand above them. */
function ThreadsPart(props: { readonly named: boolean; readonly children: ReactNode }) {
  const list = <div className="archive-view__list">{props.children}</div>;
  return props.named ? <PageSection label="Threads">{list}</PageSection> : list;
}

export function ArchiveView(props: ArchiveViewProps) {
  const [projectFilter, setProjectFilter] = useState(ALL_PROJECTS);
  const [search, setSearch] = useState("");
  const now = useMinuteTick().getTime();
  const archive = useArchivedThreads(props, props.revision);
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

  const entries = useMemo(
    () =>
      archive.rows.filter((entry) => {
        if (restored.has(`${entry.mode}:${entry.threadId}`)) return false;
        if (!matchesSearch(entry, projectNames, search)) return false;
        if (projectFilter === ALL_PROJECTS) return true;
        if (projectFilter === UNFILED) return entry.projectId === undefined;
        return entry.projectId === projectFilter;
      }),
    [archive.rows, projectFilter, projectNames, restored, search],
  );

  const query = search.trim().toLowerCase();
  const archivedProjects = (props.archivedProjects ?? []).filter(
    (project) =>
      (projectFilter === ALL_PROJECTS || project.id === projectFilter) &&
      project.name.toLowerCase().includes(query),
  );
  const onRestoreProject = props.onRestoreProject;
  const restoreProject = (id: string) => {
    const key = `project:${id}`;
    setRestoring((current) => new Set(current).add(key));
    void onRestoreProject?.(id)
      .catch(() => undefined)
      .then(() =>
        setRestoring((current) => {
          const next = new Set(current);
          next.delete(key);
          return next;
        }),
      );
  };

  const firstLoad = archive.loading;
  // Once a filter is chosen it stays, as the way out of its result.
  const narrowed = projectFilter !== ALL_PROJECTS || search.trim() !== "";
  const nothingArchived =
    !firstLoad && !narrowed && entries.length === 0 && archivedProjects.length === 0;
  const olderArchived = archive.older;
  // A read that failed is not an empty archive: the empty line says so
  // instead of "Nothing archived", and a partial list keeps its status line.
  const archiveUnreadable = archive.unavailable;

  const searching = search.trim() !== "";
  const showOlder = olderArchived ? (
    <OctantButton
      disabled={archive.loadingMore}
      onClick={archive.loadOlder}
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
        <SurfaceTools label="Archive controls">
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
        </SurfaceTools>
      )}

      {firstLoad || archivedProjects.length === 0 ? null : (
        <PageSection count={archivedProjects.length} label="Projects">
          <ul aria-label="Archived Projects" className="page-list">
            {archivedProjects.map((project) => (
              <li key={project.id}>
                <div className="page-row archive-view__project">
                  <ProjectNamed name={project.name} projectId={project.id} />
                  {onRestoreProject === undefined ? null : (
                    <span className="page-row__actions">
                      <OctantButton
                        aria-label={`Restore ${project.name}`}
                        disabled={restoring.has(`project:${project.id}`)}
                        onClick={() => restoreProject(project.id)}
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
        </PageSection>
      )}

      {firstLoad ? (
        // The rows in outline, where the list will be: a spinner in the middle
        // of the page was swapped for a row at the top when the read arrived.
        <div aria-label="Loading archive" className="surface-loading__rows" role="status">
          {ARCHIVE_OUTLINE_ROWS.map((row) => (
            <span aria-hidden="true" className="skeleton surface-loading__row" key={row} />
          ))}
        </div>
      ) : entries.length > 0 ||
        (archivedProjects.length > 0 && !archiveUnreadable && showOlder === null) ? null : (
        <OctantEmpty
          layout="line"
          icon={<Archive size={24} />}
          detail={
            archiveUnreadable
              ? "Some of the archive could not be read for now."
              : !narrowed
                ? "Projects and threads you archive, and threads left settled past the time set in Settings, stay here until you restore them."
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
      )}
      {firstLoad || entries.length === 0 ? null : (
        <ThreadsPart named={archivedProjects.length > 0}>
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
        </ThreadsPart>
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
