import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  StrictPreferenceControl,
  strictPreferenceValue,
} from "../settings/StrictPreferenceControl";
import { OctantButton } from "../ui/base/OctantButton";
import type { PermissionMode } from "@octant/contracts/providers";
import type { ProjectSummary } from "@octant/contracts/projects";
import { useState } from "react";
import { useFullAccessWarning } from "../checkout/FullAccessWarning";
import { PERMISSION_MODE_OPTIONS } from "../checkout/PermissionModePicker";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { levelWithinProjectLimit } from "@octant/domain/guardrail-policy";

type BoundProjectSummary = Extract<ProjectSummary, { readonly type: FolderBoundRoute }>;

const FOLLOW_SETTINGS = "settings";

const optionsFor = (modes: ReadonlyArray<(typeof PERMISSION_MODE_OPTIONS)[number]>) => [
  { id: FOLLOW_SETTINGS, label: "Same as Settings" },
  ...modes.map((option) => ({ id: option.id, label: option.label })),
];

export interface ProjectPermissionModeSectionProps {
  readonly project: BoundProjectSummary;
  /**
   * A mode change, or a sandbox change. The sandbox argument is absent when
   * only the mode changed (the Project keeps its choice), and a choice or
   * "settings" when the person changed the sandbox.
   */
  readonly onChange: (
    mode: PermissionMode | undefined,
    strict?: boolean | "inherit",
  ) => Promise<boolean>;
  readonly disabled?: boolean;
  readonly onOpenSandboxRestrictions?: () => void;
}

/**
 * The Project's override of the Settings default mode. A Project that only
 * remembered Full access before modes existed reads as Full access.
 */
export function ProjectPermissionModeSection(props: ProjectPermissionModeSectionProps) {
  // Each command asserts the Project version it read, so a second pick waits
  // for the first rather than being refused as stale.
  const [pending, setPending] = useState(false);
  const warning = useFullAccessWarning({ projectId: String(props.project.id) });
  const value =
    props.project.defaultPermissionMode ??
    (props.project.type === THREAD_ROUTE.checkout &&
    props.project.codeAccessPersistence === "project-default"
      ? "full-access"
      : FOLLOW_SETTINGS);
  return (
    <>
      <OctantSelectField
        aria-label="Default access for this Project"
        className="window-no-drag"
        disabled={props.disabled === true || pending}
        onValueChange={(next) => {
          const mode = PERMISSION_MODE_OPTIONS.find((option) => option.id === next)?.id;
          if (mode === undefined && next !== FOLLOW_SETTINGS) return;
          warning.guard(mode, () => {
            setPending(true);
            void props.onChange(mode).finally(() => setPending(false));
          });
        }}
        // Work shares Code's levels, Plan included. A level above the
        // Project's highest is left out: no thread here could start at it.
        options={optionsFor(
          PERMISSION_MODE_OPTIONS.filter(({ id }) =>
            levelWithinProjectLimit(id, props.project.accessLimit),
          ),
        )}
        value={value}
      />
      <span className="text-xs text-muted-foreground">Strict</span>
      <StrictPreferenceControl
        label="Strict for this Project"
        value={strictPreferenceValue(props.project, true)}
        inherit
        disabled={props.disabled === true || pending}
        onChange={(strict) => {
          setPending(true);
          void props
            .onChange(value === FOLLOW_SETTINGS ? undefined : value, strict)
            .finally(() => setPending(false));
        }}
      />
      {props.onOpenSandboxRestrictions === undefined ? null : (
        <OctantButton
          variant="ghost"
          disabled={props.disabled}
          onClick={props.onOpenSandboxRestrictions}
        >
          Configure protections…
        </OctantButton>
      )}
      {warning.dialog}
    </>
  );
}
