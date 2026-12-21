import "../styles/surface-table.css";
import "../styles/projects-directory.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { ProjectAvailability, ProjectId, ProjectSummary } from "@octant/contracts/projects";
import { Folder, FolderPlus, PanelLeftClose, Plus, Search } from "../ui/icons";
import { useDeferredValue, useState } from "react";
import { homeRelativePath, shortFolderPath } from "../lib/homeRelativePath";
import { Surface, SurfaceHeader } from "../surface/SurfaceHeader";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { ProjectIcon } from "./ProjectIcon";
import { ProjectTile } from "./ProjectTile";
import { isScratchProject } from "./scratchProject";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";

type ProjectModeFilter = "all" | ProjectSummary["type"];

export interface ProjectsDirectoryProps {
  readonly availabilityByProject?: ReadonlyMap<ProjectId, ProjectAvailability>;
  /**
   * Threads per Project, where the window knows them. Given, a Project absent
   * here holds none and shows 0; not given, the column shows no counts.
   */
  readonly threadCountByProject?: ReadonlyMap<string, number>;
  readonly onAddProject?: () => void;
  readonly onCloneRepositories?: () => void;
  /** Leaves the page for the workspace; the same ghost control every destination page offers. */
  readonly onBack?: () => void;
  readonly onDismiss?: () => void;
  readonly onOpenProject: (project: ProjectSummary) => void;
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly selectedProjectId?: ProjectId;
}

const MODE_FILTERS: ReadonlyArray<{ readonly id: ProjectModeFilter; readonly label: string }> = [
  { id: "all", label: "All" },
  { id: "chat", label: "Chat" },
  { id: "work", label: "Work" },
  { id: "code", label: "Code" },
];

export function ProjectsDirectory(props: ProjectsDirectoryProps) {
  const [mode, setMode] = useState<ProjectModeFilter>("all");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query.trim().toLocaleLowerCase());
  const visibleProjects = props.projects.filter(
    (project) =>
      !isScratchProject(project) &&
      (mode === "all" || project.type === mode) &&
      (deferredQuery === "" || project.name.toLocaleLowerCase().includes(deferredQuery)),
  );
  const filtered = mode !== "all" || query.trim() !== "";
  const clearFilters = () => {
    setMode("all");
    setQuery("");
  };
  const actions =
    props.onAddProject === undefined &&
    props.onCloneRepositories === undefined &&
    props.onDismiss === undefined ? undefined : (
      <>
        {props.onCloneRepositories === undefined ? null : (
          <OctantButton onClick={props.onCloneRepositories} type="button" variant="outline">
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
            <PanelLeftClose aria-hidden="true" size={16} />
          </OctantButton>
        )}
      </>
    );
  // A search or mode with no match keeps the header, the search and the modes
  // where they stand and says so in the rows' place, with the way back as a
  // link: the one no-match every page draws.
  const emptyProps = filtered
    ? {
        title: "No Projects match.",
        action: (
          <OctantButton onClick={clearFilters} type="button" variant="link">
            {mode === "all" ? "Clear search" : "Clear filters"}
          </OctantButton>
        ),
      }
    : {
        title: "No Projects yet",
        detail: "Add a Project to see it here.",
        icon: <FolderPlus size={20} />,
        ...(props.onAddProject === undefined
          ? {}
          : {
              action: (
                <OctantButton onClick={props.onAddProject} type="button" variant="outline">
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
      measure="wide"
      header={
        <SurfaceHeader
          title="Projects"
          {...(actions === undefined ? {} : { actions })}
          {...(props.onBack === undefined ? {} : { onBack: props.onBack })}
        />
      }
    >
      {/* A page with nothing on it is its empty state alone: search and
          filters appear once there is something to filter. */}
      {props.projects.length === 0 ? null : (
        <div className="surface-toolbar surface-toolbar--table">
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
          <OctantToggleGroup<ProjectModeFilter>
            aria-label="Project modes"
            onValueChange={(value) => {
              const selected = value[0];
              if (selected !== undefined) setMode(selected);
            }}
            value={[mode]}
          >
            {MODE_FILTERS.map((filter) => (
              <OctantToggleGroupItem key={filter.id} value={filter.id}>
                {filter.label}
              </OctantToggleGroupItem>
            ))}
          </OctantToggleGroup>
        </div>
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
        <div className="projects-table">
          {/* The column names, drawn once. Each row says the same things in
              its accessible name and description, so this line is for the eye. */}
          <div aria-hidden="true" className="surface-table__head projects-table__head">
            <span>Project</span>
            <span>Mode</span>
            <span className="projects-table__figure">Threads</span>
          </div>
          <ul aria-label="Projects" className="surface-table__rows">
            {visibleProjects.map((project) => {
              const selected = String(project.id) === String(props.selectedProjectId);
              const status = projectStatus(project, props.availabilityByProject?.get(project.id));
              const count =
                props.threadCountByProject === undefined
                  ? undefined
                  : (props.threadCountByProject.get(String(project.id)) ?? 0);
              const rowId = `projects-row-${String(project.id)}`;
              const root = project.type === "chat" ? undefined : project.binding.canonicalRoot;
              // Where the Project lives, and a state only when it needs the
              // person: a healthy Chat Project has no second line.
              const where = root !== undefined || status !== "Available";
              const describedBy = [
                ...(where ? [`${rowId}-where`] : []),
                ...(count === undefined ? [] : [`${rowId}-threads`]),
              ].join(" ");
              return (
                <li
                  className="surface-table__row projects-table__row"
                  data-archived={project.lifecycle === "archived" ? "true" : undefined}
                  data-selected={selected ? "true" : undefined}
                  key={String(project.id)}
                >
                  <OctantButton
                    aria-current={selected ? "page" : undefined}
                    {...(describedBy === "" ? {} : { "aria-describedby": describedBy })}
                    aria-label={`${project.name}, ${projectModeLabel(project.type)} Project, ${status}`}
                    className="surface-table__open surface-table__open--cells projects-table__open"
                    onClick={() => props.onOpenProject(project)}
                    type="button"
                    variant="bare"
                  >
                    <span className="projects-table__project">
                      <ProjectIcon
                        fallback={<ProjectTile project={project} projectId={String(project.id)} />}
                        projectId={String(project.id)}
                        size={20}
                      />
                      <span className="projects-table__name">
                        <span className="oct-row-label surface-table__label">{project.name}</span>
                        {!where ? null : (
                          <span className="oct-meta surface-table__meta" id={`${rowId}-where`}>
                            {root === undefined ? null : (
                              <span className="projects-table__path" title={root}>
                                {/* The short form names the folder; the tooltip
                                    and a screen reader keep the whole path. */}
                                <span aria-hidden="true">{shortFolderPath(root)}</span>
                                <span className="sr-only">{homeRelativePath(root)}</span>
                              </span>
                            )}
                            {root === undefined || status === "Available" ? null : " · "}
                            {status === "Available" ? null : (
                              <span className="projects-table__state" data-status={status}>
                                {status}
                              </span>
                            )}
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="projects-table__mode">{projectModeLabel(project.type)}</span>
                    <span className="projects-table__figure" id={`${rowId}-threads`}>
                      {count === undefined ? null : (
                        <>
                          <span aria-hidden="true">{String(count)}</span>
                          <span className="sr-only">
                            {`${String(count)} ${count === 1 ? "thread" : "threads"}`}
                          </span>
                        </>
                      )}
                    </span>
                  </OctantButton>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Surface>
  );
}

function projectModeLabel(type: ProjectSummary["type"]): string {
  return type === "chat" ? "Chat" : type === "work" ? "Work" : "Code";
}

function projectStatus(project: ProjectSummary, availability?: ProjectAvailability): string {
  if (project.lifecycle === "archived") return "Archived";
  if (project.type === "chat") return "Available";
  if (availability?.status === "unavailable") return "Relink required";
  if (availability?.status === "unverified") return "Unverified";
  return "Available";
}
