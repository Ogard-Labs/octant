import type { ProjectColor, ProjectOrigin, ProjectSummary } from "@octant/contracts/projects";
import { isScratchProject } from "./scratchProject";

/** The hue (oklch degrees) each colour a person can pick draws on a Project's mark. */
export const PROJECT_COLOR_HUES: Readonly<Record<ProjectColor, number>> = {
  red: 25,
  orange: 55,
  yellow: 90,
  green: 145,
  teal: 185,
  blue: 262,
  purple: 302,
  pink: 345,
};

/**
 * The hues a Project gets when nobody picked one, spread over the circle so two
 * of them never read as one colour. Orange and yellow are left out: amber means
 * a thread is held, and every row carries a mark. A person may still pick them.
 */
export const ASSIGNED_PROJECT_HUES = [25, 145, 185, 225, 262, 302, 345] as const;

type MarkedProject = Pick<ProjectSummary, "id" | "type" | "createdAt" | "color"> & {
  readonly origin?: ProjectOrigin | undefined;
};

function preferredSlot(key: string): number {
  let hash = 2166136261;
  for (const char of key) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619);
  }
  return (hash >>> 0) % ASSIGNED_PROJECT_HUES.length;
}

/** The hue of a Project this window has no list entry for, from its id alone. */
export function fallbackProjectHue(projectId: string): number {
  return ASSIGNED_PROJECT_HUES[preferredSlot(projectId)] ?? ASSIGNED_PROJECT_HUES[0];
}

/**
 * Every Project's hue. Oldest first, each takes the first of the least used
 * hues counted from its own preferred one, so no hue repeats until all of them
 * stand on a Project, and a new Project never recolours an older one. A picked
 * colour is drawn instead of the assigned hue, which stays the Project's own:
 * picking one Project's colour leaves every other as it was.
 */
export function projectMarkHues(
  projects: ReadonlyArray<MarkedProject>,
): ReadonlyMap<string, number> {
  const used = ASSIGNED_PROJECT_HUES.map(() => 0);
  const hues = new Map<string, number>();
  const oldestFirst = projects
    .filter((project) => !isScratchProject(project))
    .toSorted(
      (left, right) =>
        String(left.createdAt).localeCompare(String(right.createdAt)) ||
        String(left.id).localeCompare(String(right.id)),
    );
  for (const project of oldestFirst) {
    const id = String(project.id);
    const least = Math.min(...used);
    let slot = preferredSlot(id);
    while (used[slot] !== least) slot = (slot + 1) % used.length;
    used[slot] = least + 1;
    hues.set(
      id,
      project.color === undefined
        ? (ASSIGNED_PROJECT_HUES[slot] ?? ASSIGNED_PROJECT_HUES[0])
        : PROJECT_COLOR_HUES[project.color],
    );
  }
  return hues;
}
