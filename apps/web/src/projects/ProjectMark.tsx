import { useContext, type CSSProperties } from "react";
import { Folder } from "../ui/icons";
import { ProjectIcon, ProjectMarkLooksContext } from "./ProjectIcon";
import { fallbackProjectMarkLook } from "./projectMarkLook";
import { SCRATCH_PROJECT_GROUP_LABEL } from "./scratchProject";

/** What a mark is drawn at: 12 in a line of words, 16 beside a name, 20 on the rail and in a list, 24 on a card, 32 on its own card in Projects. */
export type ProjectMarkSize = 12 | 16 | 20 | 24 | 32;

/**
 * A Project's mark, the one drawing of it everywhere: its own icon when the
 * host found or was given one, otherwise a small landscape in the Project's
 * colour, the one a person picked or the one Octant assigned. A thread with no
 * Project gets a neutral folder. The mark is decoration; the Project's name is
 * always beside it or on the control that holds it.
 */
export function ProjectMark(props: {
  readonly name: string;
  readonly projectId?: string | undefined;
  /** Left out, the mark takes the size its row sets, 16px when it sets none. */
  readonly size?: ProjectMarkSize;
}) {
  const looks = useContext(ProjectMarkLooksContext);
  if (props.projectId === undefined || props.name === SCRATCH_PROJECT_GROUP_LABEL) {
    return (
      <span aria-hidden="true" className="project-mark" data-neutral="true">
        <Folder aria-hidden="true" size={16} />
      </span>
    );
  }
  const size = (
    props.size === undefined ? {} : { "--project-mark-size": props.size }
  ) as CSSProperties;
  const look = looks.get(props.projectId) ?? fallbackProjectMarkLook(props.projectId);
  const hue = { "--project-mark-hue": look.hue } as CSSProperties;
  return (
    <ProjectIcon
      fallback={
        <span
          aria-hidden="true"
          className="project-mark"
          data-scene={look.scene}
          style={{ ...size, ...hue }}
        />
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
