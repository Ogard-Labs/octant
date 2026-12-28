import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import type { ProjectAccessLimit, ProjectSummary } from "@octant/contracts/projects";
import { projectAccessLimitName } from "@octant/domain/guardrail-policy";
import { useId, useState } from "react";
import { OctantSelectField } from "../ui/base/OctantSelect";

type BoundProjectSummary = Extract<ProjectSummary, { readonly type: FolderBoundRoute }>;

const NO_LIMIT = "none";

const OPTIONS: ReadonlyArray<{
  readonly id: ProjectAccessLimit | typeof NO_LIMIT;
  readonly label: string;
}> = [
  { id: NO_LIMIT, label: projectAccessLimitName(undefined) },
  { id: "no-full-access", label: projectAccessLimitName("no-full-access") },
  { id: "ask-first", label: projectAccessLimitName("ask-first") },
];

export interface ProjectAccessLimitSectionProps {
  readonly project: BoundProjectSummary;
  /** Undefined lifts the limit. */
  readonly onChange: (limit: ProjectAccessLimit | undefined) => Promise<boolean>;
  readonly disabled?: boolean;
}

/** The highest access level any thread in this Project may run at. */
export function ProjectAccessLimitSection(props: ProjectAccessLimitSectionProps) {
  // Each command asserts the Project version it read, so a second pick waits
  // for the first rather than being refused as stale.
  const [pending, setPending] = useState(false);
  const detailId = useId();
  return (
    <>
      <OctantSelectField
        aria-describedby={detailId}
        aria-label="Highest access for this Project"
        className="window-no-drag"
        disabled={props.disabled === true || pending}
        onValueChange={(next) => {
          const option = OPTIONS.find((candidate) => candidate.id === next);
          if (option === undefined) return;
          setPending(true);
          void props
            .onChange(option.id === NO_LIMIT ? undefined : option.id)
            .finally(() => setPending(false));
        }}
        options={OPTIONS}
        value={props.project.accessLimit ?? NO_LIMIT}
      />
      <span className="text-xs text-muted-foreground" id={detailId}>
        No thread or automation here gets more access than this. Threads above it move to Ask first,
        and stay there if you raise it.
      </span>
    </>
  );
}
