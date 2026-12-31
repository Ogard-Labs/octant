import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import "../styles/projects-directory.css";
import "../styles/surface-table.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { ProjectAvailability, ProjectId, ProjectSummary } from "@octant/contracts/projects";
import { Folder, FolderPlus, PanelLeft, Pin, PinOff, Plus, Search } from "../ui/icons";
import { useDeferredValue, useId, useState } from "react";
import { homeRelativePath } from "../lib/homeRelativePath";
import { absoluteTimeFormatter, relativeTimeLabel } from "../lib/relativeTime";
import { useMinuteTick } from "../polling/useMinuteTick";
import { RAIL_FULL_REASON, RAIL_PROJECT_LIMIT } from "../shell/SidebarRail";
import { Surface, SurfaceHeader, SurfaceTools } from "../surface/SurfaceHeader";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { ProjectMark } from "./ProjectMark";
import { NO_PROJECT_WORK, type ProjectWork } from "./projectThreadCounts";
import { isScratchProject } from "./scratchProject";

export interface ProjectsDirectoryProps {
  readonly availabilityByProject?: ReadonlyMap<ProjectId, ProjectAvailability>;
  /**
   * Each Project's work, where the window knows it. Given, a Project absent
   * here holds no thread and says so; not given, the cards say nothing of it.
   */
  readonly workByProject?: ReadonlyMap<string, ProjectWork>;
  readonly onAddProject?: () => void;
  readonly onCloneRepositories?: () => void;
  readonly onDismiss?: () => void;
  readonly onOpenProject: (project: ProjectSummary) => void;
  readonly projects: ReadonlyArray<ProjectSummary>;
  /** Pinning a Project to the icon rail from its card. Absent in a window that draws no rail. */
  readonly railPins?: ProjectCardRailPins;
  readonly selectedProjectId?: ProjectId;
}

export interface ProjectCardRailPins {
  readonly pinnedIds: ReadonlySet<string>;
  /** The Projects the rail can draw a tile for; the others' cards offer no pin. */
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
          <OctantButton onClick={props.onAddProject} type="button" variant="solid">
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
        <ul aria-label="Projects" className="project-cards">
          {visibleProjects.map((project) => (
            <ProjectCard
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
      )}
    </Surface>
  );
}

/**
 * One Project as a card: its mark and name, where it lives, and what goes on
 * in it. A state shows only when it needs the person.
 */
function ProjectCard(props: {
  readonly project: ProjectSummary;
  readonly status: string;
  readonly work: ProjectWork | undefined;
  readonly selected: boolean;
  readonly now: number;
  readonly railPins: ProjectCardRailPins | undefined;
  readonly onOpen: () => void;
}) {
  const { project, status, work } = props;
  const railPins = props.railPins?.pinnableIds.has(String(project.id)) ? props.railPins : undefined;
  const describedBy = useId();
  const root = project.type === THREAD_ROUTE.text ? undefined : project.binding.canonicalRoot;
  return (
    <li
      className="project-card"
      data-archived={project.lifecycle === "archived" ? "true" : undefined}
    >
      <OctantButton
        aria-current={props.selected ? "page" : undefined}
        aria-describedby={describedBy}
        aria-label={`${project.name}, Project, ${status}`}
        className="project-card__open"
        onClick={props.onOpen}
        type="button"
        variant="bare"
      >
        <span className="project-card__top">
          <ProjectMark name={project.name} projectId={String(project.id)} size={32} />
          <span className="project-card__name">{project.name}</span>
        </span>
        <span className="project-card__facts" id={describedBy}>
          <span className="project-card__where">
            {status === "Available" ? null : (
              <span className="project-card__state" data-status={status}>
                {status}
              </span>
            )}{" "}
            {root === undefined ? (
              status === "Available" ? (
                "No folder"
              ) : null
            ) : (
              <span className="project-card__path" title={root}>
                {/* The card writes as much of the path as it has room for and
                    keeps the end; the tooltip and a screen reader have it all. */}
                <CardPath path={homeRelativePath(root)} />
                <span className="sr-only">{homeRelativePath(root)}</span>
              </span>
            )}
          </span>{" "}
          {work === undefined ? null : (
            <span className="project-card__work">
              {work.needsYou === 0 ? null : (
                <span className="project-card__live" data-tone="held">
                  {`${String(work.needsYou)} ${work.needsYou === 1 ? "needs" : "need"} you`}
                </span>
              )}{" "}
              {work.working === 0 ? null : (
                <span className="project-card__live" data-tone="working">
                  {`${String(work.working)} working`}
                </span>
              )}{" "}
              <span>
                {work.threads === 0
                  ? "No threads yet"
                  : `${String(work.threads)} ${work.threads === 1 ? "thread" : "threads"}`}
              </span>{" "}
              {work.lastActiveAt === undefined ? null : (
                <time
                  className="project-card__age"
                  dateTime={work.lastActiveAt}
                  title={`Last active ${absoluteTimeFormatter.format(new Date(work.lastActiveAt))}`}
                >
                  {relativeTimeLabel(work.lastActiveAt, props.now)}
                </time>
              )}
            </span>
          )}
        </span>
      </OctantButton>
      {railPins === undefined ? null : <RailPinButton project={project} railPins={railPins} />}
    </li>
  );
}

/** A path cut in its middle, so the folders nearest the Project always show. */
function CardPath(props: { readonly path: string }) {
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

/**
 * Pins the card's Project to the icon rail, whose tile opens the Project's
 * conversation. It stands beside the card's own button, not inside it, so a
 * press pins and never opens the Project.
 */
function RailPinButton(props: {
  readonly project: ProjectSummary;
  readonly railPins: ProjectCardRailPins;
}) {
  const { project, railPins } = props;
  const pinned = railPins.pinnedIds.has(String(project.id));
  // Held back rather than disabled, so the pointer and the keyboard still
  // reach the reason.
  const railFull = !pinned && railPins.pinnedIds.size >= RAIL_PROJECT_LIMIT;
  const Icon = pinned ? PinOff : Pin;
  return (
    <OctantIconButton
      {...(railFull ? { "aria-disabled": true } : {})}
      className="project-card__pin"
      label={pinned ? `Unpin ${project.name} from rail` : `Pin ${project.name} to rail`}
      onClick={() => {
        if (!railFull) railPins.onChange(project.id, !pinned);
      }}
      title={railFull ? RAIL_FULL_REASON : pinned ? "Unpin from rail" : "Pin to rail"}
      type="button"
    >
      <Icon aria-hidden="true" size={16} />
    </OctantIconButton>
  );
}

function projectStatus(project: ProjectSummary, availability?: ProjectAvailability): string {
  if (project.lifecycle === "archived") return "Archived";
  if (project.type === THREAD_ROUTE.text) return "Available";
  if (availability?.status === "unavailable") return "Relink required";
  if (availability?.status === "unverified") return "Unverified";
  return "Available";
}
