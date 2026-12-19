/**
 * The groups New Canvas shows its starting points in. A recipe carries no
 * category of its own, so the renderer keeps this small table keyed by the
 * in-tree recipe ids; an id it does not know, such as one a skill adds, goes
 * in the last group, which shows only when it has something.
 */

export const BLANK_START = "blank";

export type CanvasStartGroupId =
  | "documents"
  | "engineering"
  | "slides-and-data"
  | "design"
  | "skills";

interface CanvasStartGroupDefinition {
  readonly id: CanvasStartGroupId;
  readonly label: string;
  readonly ids: ReadonlyArray<string>;
}

const GROUPS: ReadonlyArray<CanvasStartGroupDefinition> = [
  {
    id: "documents",
    label: "Documents",
    ids: [BLANK_START, "memo", "article", "research-brief", "design-brief", "audit-report"],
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
    ids: ["slide-deck", "data-deck", "dashboard", "spreadsheet-model", "route-itinerary"],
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
      "design-system",
      "ui-kit",
    ],
  },
];

const SKILLS_GROUP = { id: "skills", label: "From skills" } as const;

export interface CanvasStartOption {
  readonly value: string;
  readonly title: string;
  readonly description: string;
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
 * name keeps the order it was offered in, in the last group.
 */
export function groupCanvasStartOptions(
  options: ReadonlyArray<CanvasStartOption>,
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
  add(
    SKILLS_GROUP.id,
    SKILLS_GROUP.label,
    options.filter((option) => !known.has(option.value)),
  );
  return groups;
}
