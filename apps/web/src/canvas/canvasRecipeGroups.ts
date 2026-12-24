import type { MiniatureBlock } from "./CanvasMiniature";

/**
 * The groups a template chooser shows its starting points in. A recipe carries no
 * category of its own, so the renderer keeps this small table keyed by the
 * in-tree recipe ids and the host's quick starts (a blank document, sheet,
 * or presentation); an id it does not know, such as one a skill adds, goes
 * in the skills group with the templates skills offer, and the person's own
 * templates in the last group. Each of those shows only when it has
 * something.
 */

const LIBRARY_START_PREFIX = "library:";

/** The chooser's value for one of the person's own templates, or one a skill offers. */
export function libraryStartValue(templateId: string): string {
  return `${LIBRARY_START_PREFIX}${templateId}`;
}

export type CanvasStartGroupId =
  | "documents"
  | "engineering"
  | "slides-and-data"
  | "design"
  | "skills"
  | "yours";

interface CanvasStartGroupDefinition {
  readonly id: CanvasStartGroupId;
  readonly label: string;
  readonly ids: ReadonlyArray<string>;
}

const GROUPS: ReadonlyArray<CanvasStartGroupDefinition> = [
  {
    id: "documents",
    label: "Documents",
    ids: [
      "quick-start-document",
      "memo",
      "article",
      "research-brief",
      "design-brief",
      "audit-report",
    ],
  },
  {
    id: "engineering",
    label: "Engineering",
    ids: [
      "implementation-plan",
      "design-spec",
      "architecture-review",
      "architecture-diagram",
      "data-model",
      "repository-map",
      "code-review",
      "postmortem",
    ],
  },
  {
    id: "slides-and-data",
    label: "Slides and data",
    ids: [
      "quick-start-presentation",
      "quick-start-sheet",
      "slide-deck",
      "data-deck",
      "dashboard",
      "spreadsheet-model",
      "route-itinerary",
    ],
  },
  {
    id: "design",
    label: "Design",
    ids: [
      "design-studio",
      "design-prototype",
      "clickable-prototype",
      "app-redesign-prototype",
      "website-redesign",
      "app-flow",
      "workshop-board",
      "design-system",
      "ui-kit",
    ],
  },
];

const SKILLS_GROUP = { id: "skills", label: "From skills" } as const;
const YOURS_GROUP = { id: "yours", label: "Your templates" } as const;

export interface CanvasStartOption {
  readonly value: string;
  readonly title: string;
  readonly description: string;
  /** What its tile draws. */
  readonly blocks: ReadonlyArray<MiniatureBlock>;
}

export interface CanvasStartGroup {
  readonly id: CanvasStartGroupId;
  readonly label: string;
  /** Never empty: a group with nothing to offer is left out. */
  readonly options: readonly [CanvasStartOption, ...CanvasStartOption[]];
}

/**
 * The offered options in their groups, each group in the table's order. An
 * in-tree id the host does not offer is skipped; an option the table does not
 * name keeps the order it was offered in, in the skills group, followed by the
 * templates skills offer. The person's own templates come last, as the
 * library lists them.
 */
export function groupCanvasStartOptions(
  options: ReadonlyArray<CanvasStartOption>,
  yours: ReadonlyArray<CanvasStartOption> = [],
  fromSkills: ReadonlyArray<CanvasStartOption> = [],
): ReadonlyArray<CanvasStartGroup> {
  const byValue = new Map(options.map((option) => [option.value, option]));
  const known = new Set(GROUPS.flatMap((group) => group.ids));
  const groups: CanvasStartGroup[] = [];
  const add = (
    id: CanvasStartGroupId,
    label: string,
    members: ReadonlyArray<CanvasStartOption>,
  ) => {
    const [first, ...rest] = members;
    if (first !== undefined) groups.push({ id, label, options: [first, ...rest] });
  };
  for (const group of GROUPS) {
    add(
      group.id,
      group.label,
      group.ids.flatMap((id) => {
        const option = byValue.get(id);
        return option === undefined ? [] : [option];
      }),
    );
  }
  add(SKILLS_GROUP.id, SKILLS_GROUP.label, [
    ...options.filter((option) => !known.has(option.value)),
    ...fromSkills,
  ]);
  add(YOURS_GROUP.id, YOURS_GROUP.label, yours);
  return groups;
}
