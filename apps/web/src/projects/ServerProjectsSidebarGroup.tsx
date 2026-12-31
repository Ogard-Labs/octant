import { Monitor, SquarePen } from "../ui/icons";
import type { ProjectId } from "@octant/contracts/projects";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import { SidebarFoldRow } from "../shell/SidebarGroup";
import { useListFolds } from "../shell/sidebarFolds";
import { OctantButton } from "../ui/base/OctantButton";
import { ProjectStatusMarks } from "./ProjectSidebarSection";
import { projectThreadRowKey } from "./projectThreadGrouping";
import { ProjectThreadList, type ProjectThreadListProps } from "./ProjectThreadList";
import type { ServerCheckoutProject } from "./serverProjectEntries";

/**
 * The checkout and folder Projects on the person's servers, under the local ones.
 * Each says where it is (`alias:folder`) and folds its threads like a local
 * Project. New thread opens the composer in it, which is what binds the window
 * to it, and with no threads to fold the row itself does the same; the host
 * refuses every command a server Project does not take.
 */
export function ServerProjectsSidebarGroup(props: {
  readonly projects: ReadonlyArray<ServerCheckoutProject>;
  /** Server threads in this window; only those in a listed Project appear here. */
  readonly threads: ReadonlyArray<ThreadNavigationItem>;
  readonly activeProjectId?: ProjectId;
  readonly activeThreadId?: string;
  readonly openThreadIds?: ReadonlyArray<string>;
  readonly actions?: ProjectThreadListProps["actions"];
  readonly onOpenProject: (projectId: ProjectId) => void;
  readonly onSelectThread: ProjectThreadListProps["onSelectThread"];
  readonly onRenameThread?: ProjectThreadListProps["onRenameThread"];
}) {
  const folds = useListFolds();
  if (props.projects.length === 0) return null;
  return (
    <section aria-label="On your servers" className="project-section">
      <div className="project-section__header sidebar-section">
        <h2>On your servers</h2>
      </div>
      {props.projects.map((project) => {
        const threads = props.threads.filter(
          (thread) =>
            thread.projectId !== undefined && thread.projectId === String(project.projectId),
        );
        const active =
          props.activeProjectId !== undefined &&
          String(props.activeProjectId) === String(project.projectId) &&
          !threads.some((thread) => projectThreadRowKey(thread) === props.activeThreadId);
        const id = String(project.projectId);
        const folded = folds.folded(id);
        const listed = folded
          ? threads.filter((thread) => projectThreadRowKey(thread) === props.activeThreadId)
          : threads;
        const listId = `project-threads-${id}`;
        const name = (
          <>
            <Monitor aria-hidden="true" size={16} />
            <span className="project-row__copy">
              <span>
                {project.name}
                <span className="project-row__where">{` · ${project.location}`}</span>
              </span>
            </span>
          </>
        );
        return (
          <div
            className="project-block"
            data-folded={folded || threads.length === 0 ? "true" : undefined}
            key={id}
          >
            {threads.length === 0 ? (
              <div className="project-row" data-active={active ? "true" : "false"}>
                <OctantButton
                  aria-label={`${project.name} on ${project.location}. New thread`}
                  className="project-row__select sidebar-fold window-no-drag"
                  onClick={() => props.onOpenProject(project.projectId)}
                  title={project.location}
                  type="button"
                  variant="bare"
                >
                  <span className="project-row__name">{name}</span>
                </OctantButton>
              </div>
            ) : (
              <SidebarFoldRow
                active={active}
                controls={listId}
                // The Project conversation is listed, never counted as a thread.
                count={threads.filter((thread) => thread.projectConversation !== true).length}
                folded={folded}
                name={`${project.name} on ${project.location}`}
                onFold={(next) => folds.setFolded([id], next)}
                title={project.location}
                trailing={
                  <>
                    {folded ? (
                      <ProjectStatusMarks projectName={project.name} threads={threads} />
                    ) : null}
                    <OctantButton
                      aria-label={`New thread in ${project.name}`}
                      className="project-row__action project-row__action--icon project-row__new-thread window-no-drag"
                      onClick={() => props.onOpenProject(project.projectId)}
                      size="icon-sm"
                      title="New thread"
                      type="button"
                      variant="ghost"
                    >
                      <SquarePen aria-hidden="true" size={16} />
                    </OctantButton>
                  </>
                }
              >
                {name}
              </SidebarFoldRow>
            )}
            {listed.length === 0 ? null : (
              <ProjectThreadList
                {...(props.actions === undefined ? {} : { actions: props.actions })}
                {...(props.activeThreadId === undefined
                  ? {}
                  : { activeThreadId: props.activeThreadId })}
                {...(props.openThreadIds === undefined
                  ? {}
                  : { openThreadIds: props.openThreadIds })}
                {...(props.onRenameThread === undefined
                  ? {}
                  : { onRenameThread: props.onRenameThread })}
                id={listId}
                label={`Threads in ${project.name}`}
                onSelectThread={props.onSelectThread}
                projectNameForThread={() => project.name}
                threads={listed}
              />
            )}
          </div>
        );
      })}
    </section>
  );
}
