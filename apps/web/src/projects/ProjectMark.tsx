import { useContext, type CSSProperties } from "react";
import { Folder } from "../ui/icons";
import { ProjectHuesContext, ProjectIcon } from "./ProjectIcon";
import { fallbackProjectHue } from "./projectMarkHues";
import { SCRATCH_PROJECT_GROUP_LABEL } from "./scratchProject";

/**
 * The two letters a Project's mark carries: the first letters of its first two
 * words, or the first two letters of a single word, in capitals. A name with no
 * letters at all yields none, and the mark draws a folder instead.
 */
export function projectMarkInitials(name: string): string {
  const words = name
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0)
    .map((word) => [...word]);
  const first = words[0];
  if (first === undefined) return "";
  const second = words[1];
  const letters = second === undefined ? first.slice(0, 2) : [first[0] ?? "", second[0] ?? ""];
  return letters.join("").toLocaleUpperCase();
}

/** Letters so wide that a pair with one runs to the mark's edge at the common size. */
const WIDE_LETTERS = /[MWÆŒЖШЩЮ\p{Lo}]/gu;

/** What a mark is drawn at: 12 on a thread row, 16 beside a name, 20 on the rail and in a list, 24 on a card, 32 on its own card in Projects. */
export type ProjectMarkSize = 12 | 16 | 20 | 24 | 32;

/**
 * A Project's mark, the one drawing of it everywhere: its own icon when the
 * host found or was given one, otherwise two initials on a rounded square in
 * the Project's colour, the one a person picked or the one Octant assigned. A
 * thread with no Project gets a neutral folder. The mark is decoration; the
 * Project's name is always beside it or on the control that holds it.
 */
export function ProjectMark(props: {
  readonly name: string;
  readonly projectId?: string | undefined;
  /** Left out, the mark takes the size its row sets, 16px when it sets none. */
  readonly size?: ProjectMarkSize;
}) {
  const hues = useContext(ProjectHuesContext);
  const initials = projectMarkInitials(props.name);
  if (
    props.projectId === undefined ||
    initials === "" ||
    props.name === SCRATCH_PROJECT_GROUP_LABEL
  ) {
    return (
      <span aria-hidden="true" className="project-mark" data-neutral="true">
        <Folder aria-hidden="true" size={16} />
      </span>
    );
  }
  const size = (
    props.size === undefined ? {} : { "--project-mark-size": props.size }
  ) as CSSProperties;
  const hue = {
    "--project-mark-hue": hues.get(props.projectId) ?? fallbackProjectHue(props.projectId),
  } as CSSProperties;
  const wide = { "--project-mark-wide": initials.match(WIDE_LETTERS)?.length } as CSSProperties;
  return (
    <ProjectIcon
      fallback={
        <span aria-hidden="true" className="project-mark" style={{ ...size, ...hue }}>
          <span className="project-mark__letters" style={wide}>
            {initials}
          </span>
        </span>
      }
      projectId={props.projectId}
      style={size}
    />
  );
}

/** A Project named in a line of words, behind its mark. With no Project it is the words alone. */
export function ProjectNamed(props: {
  readonly name: string;
  readonly projectId?: string | undefined;
}) {
  if (props.projectId === undefined || props.name === SCRATCH_PROJECT_GROUP_LABEL) {
    return props.name;
  }
  return (
    <span className="project-named">
      <ProjectMark name={props.name} projectId={props.projectId} />
      {props.name}
    </span>
  );
}
