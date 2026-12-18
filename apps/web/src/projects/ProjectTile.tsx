import type { ProjectColor } from "@octant/contracts/projects";
import type { CSSProperties } from "react";
import type { OctantMenuItem } from "../ui/base/OctantMenu";
import { projectMarkHue, projectMarkInitials } from "./ProjectMark";

/**
 * Menu value for "no colour". A colour is optional on the Project, so the menu
 * needs a choice that clears it; no palette role can share the name.
 */
export const NO_PROJECT_COLOR = "none";

const PROJECT_COLOR_LABELS: Readonly<Record<ProjectColor, string>> = {
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  teal: "Teal",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
};

const PROJECT_COLORS: ReadonlyArray<ProjectColor> = [
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
];

/** Menu value for a Project's colour, and the inverse for a value picked from a menu. */
export function projectColorMenuValue(color: ProjectColor | undefined): string {
  return color ?? NO_PROJECT_COLOR;
}

export function projectColorFromMenuValue(value: string): ProjectColor | null | undefined {
  if (value === NO_PROJECT_COLOR) return null;
  return PROJECT_COLORS.find((candidate) => candidate === value);
}

/** The colour dot is the existing view-colour hook, so a swatch follows the theme palette. */
function ColorDot(props: { readonly color?: ProjectColor }) {
  return (
    <span
      aria-hidden="true"
      className="project-tile__dot"
      {...(props.color === undefined ? {} : { "data-view-color": props.color })}
    />
  );
}

export const PROJECT_COLOR_MENU_ITEMS: ReadonlyArray<OctantMenuItem> = [
  { icon: <ColorDot />, label: "No colour", value: NO_PROJECT_COLOR },
  ...PROJECT_COLORS.map((color) => ({
    icon: <ColorDot color={color} />,
    label: PROJECT_COLOR_LABELS[color],
    value: color,
  })),
];

/**
 * A Project's identity: its first letter on a tile filled with the colour the
 * person picked. With no colour picked, and the Project's id known, it is the
 * mark the sidebar's rows draw (two initials on the Project's own hue), so a
 * Project looks the same in the sidebar, the Projects page and its own page;
 * a grey initial here beside a violet pair there read as two Projects. The
 * colour says which Project this is; it never carries status.
 */
export function ProjectTile(props: {
  readonly project: { readonly color?: ProjectColor | undefined; readonly name: string };
  readonly projectId?: string;
}) {
  const initials = projectMarkInitials(props.project.name);
  if (props.project.color === undefined && props.projectId !== undefined && initials !== "") {
    return (
      <span
        aria-hidden="true"
        className="project-mark project-mark--tile"
        style={{ "--project-mark-hue": projectMarkHue(props.projectId) } as CSSProperties}
      >
        <span className="project-mark__letters">{initials}</span>
      </span>
    );
  }
  const initial = Array.from(props.project.name.trim())[0]?.toLocaleUpperCase() ?? "";
  return (
    <span
      aria-hidden="true"
      className="project-tile"
      data-project-color={props.project.color ?? "none"}
      {...(props.project.color === undefined ? {} : { "data-view-color": props.project.color })}
    >
      {initial}
    </span>
  );
}
