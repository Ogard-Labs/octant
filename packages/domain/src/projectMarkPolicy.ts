import type { ProjectColor, ProjectOrigin, ProjectSummary } from "@octant/contracts/projects";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";

/*
 * Which small landscape stands for a Project, and in what colour. The desktop
 * and the phone read it here, so a Project looks the same on both.
 */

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
 * of them never read as one colour. Orange and yellow are left out: ember means
 * a thread is held, and every row carries a mark. A person may still pick them.
 */
export const ASSIGNED_PROJECT_HUES = [25, 145, 185, 225, 262, 302, 345] as const;

/**
 * The landscapes a mark can show. Each client draws them in its own way. Two that follow each
 * other differ in where the sun stands, which is what is seen first.
 */
export const PROJECT_MARK_SCENES = [
  "sun-right",
  "night",
  "dusk",
  "hill",
  "noon",
  "sun-left",
] as const;

export type ProjectMarkScene = (typeof PROJECT_MARK_SCENES)[number];

/** What tells one Project's mark from another's. */
export interface ProjectMarkLook {
  /** In oklch degrees. */
  readonly hue: number;
  readonly scene: ProjectMarkScene;
}

type MarkedProject = Pick<ProjectSummary, "id" | "type" | "createdAt" | "color"> & {
  readonly origin?: ProjectOrigin | undefined;
};

/** A folder Octant made for one thread, which has no mark of its own. */
function isScratch(project: MarkedProject): boolean {
  return project.type !== THREAD_ROUTE.text && project.origin === "scratch";
}

function preferredSlot(key: string): number {
  let hash = 2166136261;
  for (const char of key) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619);
  }
  return (hash >>> 0) % ASSIGNED_PROJECT_HUES.length;
}

/** The look a hue's Projects get: the first of them, then each younger one, a landscape of its own. */
function assignedLook(slot: number, older: number): ProjectMarkLook {
  return {
    hue: ASSIGNED_PROJECT_HUES[slot] ?? ASSIGNED_PROJECT_HUES[0],
    scene:
      PROJECT_MARK_SCENES[(slot + older) % PROJECT_MARK_SCENES.length] ?? PROJECT_MARK_SCENES[0],
  };
}

/** The look of a Project this window has no list entry for, from its id alone. */
export function fallbackProjectMarkLook(projectId: string): ProjectMarkLook {
  return assignedLook(preferredSlot(projectId), 0);
}

/**
 * Every Project's hue and landscape. Oldest first, each takes the first of the
 * least used hues counted from its own preferred one, so no hue repeats until
 * all of them stand on a Project, and a hue that does repeat has another
 * landscape. A new Project never changes an older one. A picked colour is drawn
 * instead of the assigned hue, which stays the Project's own: picking one
 * Project's colour leaves every other as it was.
 */
export function projectMarkLooks(
  projects: ReadonlyArray<MarkedProject>,
): ReadonlyMap<string, ProjectMarkLook> {
  const used = ASSIGNED_PROJECT_HUES.map(() => 0);
  const looks = new Map<string, ProjectMarkLook>();
  const oldestFirst = projects
    .filter((project) => !isScratch(project))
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
    const look = assignedLook(slot, least);
    looks.set(
      id,
      project.color === undefined ? look : { ...look, hue: PROJECT_COLOR_HUES[project.color] },
    );
  }
  return looks;
}
