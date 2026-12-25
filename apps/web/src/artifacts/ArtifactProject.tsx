import type { ArtifactLibraryEntry } from "@octant/contracts/artifact-library";
import { ProjectNamed } from "../projects/ProjectMark";

/** Where an artifact lives, in a line of words: its Project behind its mark, or that it has none. */
export function ArtifactProject(props: {
  readonly entry: Pick<ArtifactLibraryEntry, "projectId" | "projectName">;
}) {
  const { projectId, projectName } = props.entry;
  if (projectName === undefined) return "No Project";
  return (
    <ProjectNamed
      name={projectName}
      projectId={projectId === undefined ? undefined : String(projectId)}
    />
  );
}
