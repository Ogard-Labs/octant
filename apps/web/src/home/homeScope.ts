import type { ProjectSummary } from "@octant/contracts/projects";
import { windowAdmitsProject, type WindowReach } from "@octant/domain/shell-policy";

const names = new Intl.ListFormat("en", { type: "conjunction" });

/**
 * Which Projects Home's numbers cover, in one sentence, when they do not cover
 * them all. The host answers a window for the Projects it has open and for no
 * other, so a fresh window would otherwise show one turn for a day of fifteen.
 */
export function homeScopeSentence(
  projects: ReadonlyArray<Pick<ProjectSummary, "id" | "lifecycle" | "name" | "type">>,
  workspace: WindowReach | undefined,
): string | undefined {
  if (workspace === undefined) return undefined;
  const active = projects.filter((project) => project.lifecycle === "active");
  const open = active.filter((project) => windowAdmitsProject(workspace, project.type, project.id));
  if (open.length === active.length) return undefined;
  if (open.length === 0) {
    return "Turns, runs and questions in replies are not counted here, because this window has no Project open.";
  }
  return `Turns, runs and questions in replies are counted for ${names.format(open.map(({ name }) => name))} only, open in this window.`;
}
