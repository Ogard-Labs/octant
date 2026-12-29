import type { ProjectId } from "@octant/contracts";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { builderRoleSetUp } from "@octant/domain/helper-model-roles";
import { useEffect, useState } from "react";
import { useAgentsModelSettings } from "../providers/agentsModelSettings";
import { OctantButton } from "../ui/base/OctantButton";

export type ProjectRolesClient = Pick<NativeHarnessClient, "projectRouting">;

/**
 * Stands beside Automatic worker review while no Builder is chosen: the host
 * then starts no review and says nothing
 * (docs/design/coordinator-threads.md#running-workers). The window already
 * reads the roles' record in Settings; a Project's own choice also asks for
 * the Project's roles, which win over them, and only while Settings has no
 * Builder. Where a reading fails, or the page has no way to Settings, the
 * setting's own words hold the condition alone.
 */
export function ChooseBuilderFirst(props: {
  /** Opens Model roles in Settings. */
  readonly onOpenModelRoles: (() => void) | undefined;
  /** The Project the choice is for, where it is a Project's own. */
  readonly project?: { readonly client: ProjectRolesClient; readonly projectId: ProjectId };
}) {
  const settings = useAgentsModelSettings();
  const client = props.project?.client;
  const projectId = props.project === undefined ? undefined : String(props.project.projectId);
  // Unknown until the Project's roles are read, so the link never flashes up
  // over a Builder the Project already has.
  const [projectHasBuilder, setProjectHasBuilder] = useState<boolean>();
  useEffect(() => {
    if (client === undefined || projectId === undefined) return;
    if (settings === undefined || settings.builderSetUp) return;
    let current = true;
    void client.projectRouting(projectId).then(
      (own) => {
        if (current) setProjectHasBuilder(own !== null && builderRoleSetUp(own.configuration));
      },
      () => {
        if (current) setProjectHasBuilder(undefined);
      },
    );
    return () => {
      current = false;
    };
    // A new reading of Settings, after a save here or when the window regains
    // focus, reads the Project's roles again.
  }, [client, projectId, settings]);

  if (props.onOpenModelRoles === undefined) return null;
  if (settings === undefined || settings.builderSetUp) return null;
  if (props.project !== undefined && projectHasBuilder !== false) return null;
  return (
    <OctantButton onClick={props.onOpenModelRoles} size="sm" type="button" variant="link">
      Choose a Builder first
    </OctantButton>
  );
}
