import type { Project, ProjectId } from "@octant/contracts";
import { offerUndo } from "../app/threadRestUndoStore";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";

export interface ArchiveProjectDialogProps {
  readonly project: Pick<Project, "id" | "name">;
  /** Every thread the sidebar lists, of any Project. */
  readonly threads: ReadonlyArray<ThreadNavigationItem>;
  /** Always the window's newest action: Undo needs the version the archive made. */
  readonly setArchived: (projectId: ProjectId, archived: boolean) => Promise<boolean>;
  readonly onClose: () => void;
}

/** What leaves with the Project, and what of it is still going on. */
export function archiveProjectWords(threads: ReadonlyArray<ThreadNavigationItem>): string {
  const count = threads.length;
  const working = threads.filter((thread) => thread.activity === "working").length;
  const waiting = threads.filter((thread) => thread.activity === "attention").length;
  const leaves =
    count === 0
      ? "It leaves the sidebar."
      : count === 1
        ? "Its one thread leaves the sidebar with it."
        : `Its ${String(count)} threads leave the sidebar with it.`;
  const going = [
    ...(waiting === 0 ? [] : [`${String(waiting)} ${waiting === 1 ? "waits" : "wait"} for you`]),
    ...(working === 0 ? [] : [`${String(working)} ${working === 1 ? "is" : "are"} still working`]),
  ];
  return [
    leaves,
    ...(going.length === 0 ? [] : [`Of these, ${going.join(" and ")}.`]),
    "Nothing is deleted, and you can restore the Project from the Archive page.",
  ].join(" ");
}

/**
 * Asked before a Project is archived, because every thread in it goes along.
 * Undo stands for five seconds afterwards, as after archiving one thread.
 */
export function ArchiveProjectDialog(props: ArchiveProjectDialogProps) {
  const { project, setArchived } = props;
  const threads = props.threads.filter(
    (thread) =>
      String(thread.projectId) === String(project.id) && thread.projectConversation !== true,
  );
  const archive = async () => {
    props.onClose();
    if (!(await setArchived(project.id, true))) return;
    offerUndo({
      title: "Project archived",
      detail: project.name,
      undo: () => void setArchived(project.id, false),
    });
  };
  return (
    <OctantConfirmDialog
      confirmLabel="Archive Project"
      onCancel={props.onClose}
      onConfirm={() => void archive()}
      title={`Archive ${project.name}?`}
    >
      {archiveProjectWords(threads)}
    </OctantConfirmDialog>
  );
}
