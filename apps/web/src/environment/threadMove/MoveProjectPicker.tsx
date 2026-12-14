import type { MoveProjectChoice, PersonalMoveResult } from "@octant/contracts/thread-move-requests";
import { OctantSelectField } from "../../ui/base/OctantSelect";

export function MoveProjectPicker({
  result,
  disabled,
  onChoose,
}: {
  readonly result: Extract<PersonalMoveResult, { status: "projects" }>;
  readonly disabled: boolean;
  readonly onChoose: (choice: MoveProjectChoice) => void;
}) {
  const { projects, name } = result;
  return (
    <>
      <span>Choose a Project on {name}.</span>
      <OctantSelectField
        aria-label={"Project on " + name}
        value=""
        disabled={disabled}
        placeholder="Choose a Project"
        options={projects.map(({ projectId, name }) => {
          const prefix = projectId.slice(0, 8);
          const repeated = projects.some(
            (other) => other.projectId !== projectId && other.projectId.startsWith(prefix),
          );
          return { id: projectId, label: name + " · " + (repeated ? projectId : prefix) };
        })}
        onValueChange={(id) => {
          const selected = projects.find((project) => project.projectId === id);
          if (selected)
            onChoose({
              projectId: selected.projectId,
              bindingRevisionId: selected.bindingRevisionId,
            });
        }}
      />
    </>
  );
}
