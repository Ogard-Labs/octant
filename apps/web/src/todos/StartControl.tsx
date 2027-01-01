import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { StableHostId } from "@octant/contracts/remote-access";
import type { TodoProjectLink } from "@octant/contracts/todos";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { ProjectMark } from "../projects/ProjectMark";
import { MessageSquare } from "../ui/icons";
import type { TodoProjectSource } from "./todoListModel";
import type { TodoStartTarget } from "./todoThreadModel";

/** A Project on a paired computer a thread can start in. */
export interface StartProject {
  readonly hostId: string;
  readonly hostName: string;
  readonly projectId: string;
  readonly name: string;
}

/**
 * Start opens the ordinary new-thread draft; nothing starts until the person
 * sends. With one of this host's Projects it goes there; with several the
 * person picks one; with none, Chat or any Project.
 */
export function StartControl(props: {
  /** The button's words, and the verb its accessible name begins with. */
  readonly words: string;
  readonly verb: string;
  readonly name: string;
  readonly variant: "default" | "secondary" | "ghost";
  readonly size?: "sm";
  readonly disabled?: boolean;
  readonly links: ReadonlyArray<TodoProjectLink>;
  readonly otherProjects?: ReadonlyArray<StartProject> | undefined;
  readonly hostId: StableHostId;
  readonly projects: ReadonlyArray<TodoProjectSource>;
  readonly onStart: (target: TodoStartTarget) => void;
}) {
  const all: ReadonlyArray<TodoStartTarget> = [
    ...props.projects.map((project): TodoStartTarget => ({
      kind: "project",
      projectId: String(project.id),
      name: project.name,
    })),
    ...(props.otherProjects ?? []).map((project): TodoStartTarget => ({
      kind: "project",
      hostId: project.hostId,
      projectId: project.projectId,
      name: `${project.name} · ${project.hostName}`,
    })),
  ];
  const linked = all.filter(
    (target) =>
      target.kind === "project" &&
      props.links.some(
        (link) =>
          String(link.hostId) === (target.hostId ?? String(props.hostId)) &&
          String(link.projectId) === target.projectId,
      ),
  );
  const targets: ReadonlyArray<TodoStartTarget> =
    linked.length > 0 ? linked : [{ kind: THREAD_ROUTE.text }, ...all];
  const only = targets.length === 1 ? targets[0] : undefined;
  const { variant, size } = props;
  const label = `${props.verb} ${props.name}`;
  if (only !== undefined) {
    return (
      <OctantButton
        aria-label={label}
        disabled={props.disabled === true}
        onClick={() => props.onStart(only)}
        size={size}
        type="button"
        variant={variant}
      >
        {props.words}
      </OctantButton>
    );
  }
  const valueOf = (target: TodoStartTarget) =>
    target.kind === THREAD_ROUTE.text
      ? "no-project"
      : `project:${target.hostId ?? String(props.hostId)}:${target.projectId}`;
  return (
    <OctantMenu
      items={targets.map((target) =>
        target.kind === THREAD_ROUTE.text
          ? {
              icon: <MessageSquare aria-hidden="true" size={16} />,
              label: "No Project",
              value: valueOf(target),
            }
          : {
              icon: <ProjectMark name={target.name} projectId={target.projectId} />,
              label: target.name,
              value: valueOf(target),
            },
      )}
      onValueChange={(value) => {
        const target = targets.find((entry) => valueOf(entry) === value);
        if (target !== undefined) props.onStart(target);
      }}
      selectionMode="action"
      trigger={props.words}
      triggerClassName={octantButtonClassName({ variant, size })}
      triggerDisabled={props.disabled === true}
      triggerLabel={label}
      value=""
    />
  );
}
