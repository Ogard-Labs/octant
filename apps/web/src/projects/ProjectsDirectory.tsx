import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import "../styles/projects-directory.css";
import "../styles/surface-table.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { ProjectAvailability, ProjectId, ProjectSummary } from "@octant/contracts/projects";
import {
  Ellipsis,
  Folder,
  FolderOpen,
  FolderPlus,
  PanelLeft,
  Pin,
  PinOff,
  Plus,
  Search,
} from "../ui/icons";
import { useDeferredValue, useId, useState } from "react";
import { homeRelativePath } from "../lib/homeRelativePath";
import { useMinuteTick } from "../polling/useMinuteTick";
import { RAIL_FULL_REASON, RAIL_PROJECT_LIMIT } from "../shell/SidebarRail";
import { Surface, SurfaceHeader, SurfaceTools } from "../surface/SurfaceHeader";
import { Age } from "../surface/SurfaceTableCells";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";
import { ProjectMark } from "./ProjectMark";
import { NO_PROJECT_WORK, type ProjectWork } from "./projectThreadCounts";
import { isScratchProject } from "./scratchProject";

export interface ProjectsDirectoryProps {
  readonly availabilityByProject?: ReadonlyMap<ProjectId, ProjectAvailability>;
  /**
   * Each Project's work, where the window knows it. Given, a Project absent
   * here holds no thread and says so; not given, the rows say nothing of it.
   */
  readonly workByProject?: ReadonlyMap<string, ProjectWork>;
  readonly onAddProject?: () => void;
  readonly onCloneRepositories?: () => void;
  readonly onDismiss?: () => void;
  readonly onOpenProject: (project: ProjectSummary) => void;
  readonly projects: ReadonlyArray<ProjectSummary>;
  /** Pinning a Project to the icon rail from its row. Absent in a window that draws no rail. */
  readonly railPins?: ProjectRowRailPins;
  readonly selectedProjectId?: ProjectId;
}

export interface ProjectRowRailPins {
  readonly pinnedIds: ReadonlySet<string>;
  /** The Projects the rail can draw a tile for; the others' rows offer no pin. */
  readonly pinnableIds: ReadonlySet<string>;
  readonly onChange: (projectId: ProjectId, pinned: boolean) => void;
}

export function ProjectsDirectory(props: ProjectsDirectoryProps) {
  const [query, setQuery] = useState("");
  const now = useMinuteTick().getTime();
  const deferredQuery = useDeferredValue(query.trim().toLocaleLowerCase());
  const visibleProjects = props.projects.filter(
    (project) =>
      !isScratchProject(project) &&
      (deferredQuery === "" || project.name.toLocaleLowerCase().includes(deferredQuery)),
  );
  const filtered = query.trim() !== "";
  const clearFilters = () => {
    setQuery("");
  };
  const actions =
    props.onAddProject === undefined &&
    props.onCloneRepositories === undefined &&
    props.onDismiss === undefined ? undefined : (
      <>
        {props.onCloneRepositories === undefined ? null : (
          <OctantButton onClick={props.onCloneRepositories} type="button" variant="secondary">
            <Folder aria-hidden="true" size={16} />
            Clone repositories
          </OctantButton>
        )}
        {props.onAddProject === undefined ? null : (
          <OctantButton onClick={props.onAddProject} type="button" variant="secondary">
            <Plus aria-hidden="true" size={16} />
            Add Project
          </OctantButton>
        )}
        {props.onDismiss === undefined ? null : (
          <OctantButton
            aria-label="Close Projects"
            className="projects-directory__dismiss"
            onClick={props.onDismiss}
            size="icon"
            title="Close Projects"
            type="button"
            variant="ghost"
          >
            <PanelLeft aria-hidden="true" size={16} />
          </OctantButton>
        )}
      </>
    );
  const emptyProps = filtered
    ? {
        title: "No Projects match.",
        action: (
          <OctantButton onClick={clearFilters} type="button" variant="link">
            Clear search
          </OctantButton>
        ),
      }
    : {
        title: "No Projects yet",
        detail:
          "A Project keeps a folder, its threads and what agents should remember about it together.",
        icon: <FolderPlus size={24} />,
        ...(props.onAddProject === undefined
          ? {}
          : {
              action: (
                <OctantButton onClick={props.onAddProject} type="button" variant="secondary">
                  Add Project
                </OctantButton>
              ),
            }),
      };

  return (
    <Surface
      ariaLabel="Projects"
      className="projects-directory"
      landmark="nav"
      header={<SurfaceHeader title="Projects" {...(actions === undefined ? {} : { actions })} />}
    >
      {/* A page with nothing on it is its empty state alone: search appears once there is something to filter. */}
      {props.projects.length === 0 ? null : (
        <SurfaceTools label="Project controls">
          <label className="surface-toolbar__search">
            <Search aria-hidden="true" size={16} />
            <span className="sr-only">Search Projects</span>
            <OctantInput
              aria-label="Search Projects"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search Projects"
              type="search"
              value={query}
            />
          </label>
        </SurfaceTools>
      )}
      {visibleProjects.length === 0 && filtered ? (
        // No match stands where the rows would, under the search, as Artifacts'
        // does; only a page with no Project centres its line in the page's box.
        <div className="projects-directory__no-match">
          <OctantEmpty layout="line" {...emptyProps} />
        </div>
      ) : visibleProjects.length === 0 ? (
        <OctantEmpty layout="line" {...emptyProps} />
      ) : (
        <div className="projects-table" data-work={props.workByProject !== undefined}>
          <div aria-hidden="true" className="surface-table__head projects-table__head">
            <span>Project</span>
            <span className="projects-table__folder">Folder</span>
            <span>State</span>
            {props.workByProject === undefined ? null : (
              <>
                <span className="projects-table__threads">Threads</span>
                <span className="projects-table__age">Last active</span>
              </>
            )}
          </div>
          <ul aria-label="Projects" className="surface-table__rows">
            {visibleProjects.map((project) => (
              <ProjectRow
                key={String(project.id)}
                now={now}
                onOpen={() => props.onOpenProject(project)}
                project={project}
                railPins={props.railPins}
                selected={String(project.id) === String(props.selectedProjectId)}
                status={projectStatus(project, props.availabilityByProject?.get(project.id))}
                work={
                  props.workByProject === undefined
                    ? undefined
                    : (props.workByProject.get(String(project.id)) ?? NO_PROJECT_WORK)
                }
              />
            ))}
          </ul>
        </div>
      )}
    </Surface>
  );
}

/**
 * One Project as a row: its mark and name, where it lives, and what goes on in
 * it. A state shows only when it needs the person or an agent is at work.
 */
function ProjectRow(props: {
  readonly project: ProjectSummary;
  readonly status: string;
  readonly work: ProjectWork | undefined;
  readonly selected: boolean;
  readonly now: number;
  readonly railPins: ProjectRowRailPins | undefined;
  readonly onOpen: () => void;
}) {
  const { project, status, work } = props;
  const describedBy = useId();
  const root = project.type === THREAD_ROUTE.text ? undefined : project.binding.canonicalRoot;
  return (
    <li
      className="surface-table__row projects-table__row"
      data-archived={project.lifecycle === "archived" ? "true" : undefined}
      data-selected={props.selected ? "true" : undefined}
    >
      <OctantButton
        aria-current={props.selected ? "page" : undefined}
        aria-describedby={describedBy}
        aria-label={`${project.name}, Project, ${status}`}
        className="surface-table__open surface-table__open--cells projects-table__open"
        onClick={props.onOpen}
        type="button"
        variant="bare"
      >
        <span className="surface-table__lead">
          <ProjectMark name={project.name} projectId={String(project.id)} size={24} />
          <span className="oct-row-label surface-table__label">{project.name}</span>
        </span>
        <span className="projects-table__facts" id={describedBy}>
          <span className="oct-meta projects-table__folder">
            {root === undefined ? (
              "No folder"
            ) : (
              <span className="projects-table__path" title={root}>
                {/* The row writes as much of the path as it has room for and
                    keeps the end; the tooltip and a screen reader have it all. */}
                <RowPath path={homeRelativePath(root)} />
                <span className="sr-only">{homeRelativePath(root)}</span>
              </span>
            )}
          </span>{" "}
          <span className="projects-table__state">
            {status === "Available" ? null : (
              <span data-tone={status === "Relink required" ? "held" : undefined}>{status}</span>
            )}{" "}
            {work === undefined || work.needsYou === 0 ? null : (
              <span data-tone="held">
                {`${String(work.needsYou)} ${work.needsYou === 1 ? "needs" : "need"} you`}
              </span>
            )}{" "}
            {work === undefined || work.working === 0 ? null : (
              <span>{`${String(work.working)} working`}</span>
            )}
          </span>{" "}
          {work === undefined ? null : (
            <>
              <span className="oct-meta projects-table__threads">
                {work.threads}{" "}
                <span className="sr-only">{work.threads === 1 ? "thread" : "threads"}</span>
              </span>{" "}
              <span className="oct-meta projects-table__age">
                {work.lastActiveAt === undefined ? null : (
                  <>
                    <span className="sr-only">Last active </span>
                    <Age at={work.lastActiveAt} now={props.now} />
                  </>
                )}
              </span>
            </>
          )}
        </span>
      </OctantButton>
      <RowMenu onOpen={props.onOpen} project={project} railPins={props.railPins} />
    </li>
  );
}

/**
 * What a row offers. Pinning puts the Project in the icon rail, whose tile opens
 * its conversation; a full rail holds the choice back with its reason.
 */
function RowMenu(props: {
  readonly project: ProjectSummary;
  readonly railPins: ProjectRowRailPins | undefined;
  readonly onOpen: () => void;
}) {
  const { project, railPins } = props;
  const items: OctantMenuItem[] = [
    { value: "open", label: "Open Project", icon: <FolderOpen size={16} /> },
  ];
  const pinned = railPins?.pinnedIds.has(String(project.id)) === true;
  if (railPins?.pinnableIds.has(String(project.id)) === true) {
    const railFull = !pinned && railPins.pinnedIds.size >= RAIL_PROJECT_LIMIT;
    items.push({
      value: "pin",
      label: pinned ? "Unpin from rail" : "Pin to rail",
      icon: pinned ? <PinOff size={16} /> : <Pin size={16} />,
      ...(railFull ? { disabled: true, description: RAIL_FULL_REASON } : {}),
    });
  }
  return (
    <OctantMenu
      align="end"
      items={items}
      onValueChange={(value) => {
        if (value === "open") props.onOpen();
        else railPins?.onChange(project.id, !pinned);
      }}
      selectionMode="action"
      trigger={<Ellipsis aria-hidden="true" size={16} />}
      triggerClassName={octantButtonClassName({ variant: "ghost", size: "icon" })}
      triggerLabel={`Actions for ${project.name}`}
      value=""
    />
  );
}

/** A path cut in its middle, so the folders nearest the Project always show. */
function RowPath(props: { readonly path: string }) {
  const parent = props.path.lastIndexOf("/", props.path.lastIndexOf("/") - 1);
  if (parent <= 0) return <span aria-hidden="true">{props.path}</span>;
  return (
    <span aria-hidden="true" className="middle-truncated-text">
      <span className="middle-truncated-text__head">{props.path.slice(0, parent)}</span>
      <span className="middle-truncated-text__tail">
        <bdi>{props.path.slice(parent)}</bdi>
      </span>
    </span>
  );
}

function projectStatus(project: ProjectSummary, availability?: ProjectAvailability): string {
  if (project.lifecycle === "archived") return "Archived";
  if (project.type === THREAD_ROUTE.text) return "Available";
  if (availability?.status === "unavailable") return "Relink required";
  if (availability?.status === "unverified") return "Unverified";
  return "Available";
}
