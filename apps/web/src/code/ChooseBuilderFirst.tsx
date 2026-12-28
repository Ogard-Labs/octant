import { useAgentsModelSettings } from "../providers/agentsModelSettings";
import { OctantButton } from "../ui/base/OctantButton";

/**
 * Stands beside Automatic worker review while Settings has no Builder: the
 * host then starts no review and says nothing
 * (docs/design/coordinator-threads.md#running-workers). The window already
 * reads the roles' record. Where it cannot, or the page has no way to
 * Settings, the setting's own words hold the condition alone.
 */
export function ChooseBuilderFirst(props: {
  /** Opens Model roles in Settings. */
  readonly onOpenModelRoles: (() => void) | undefined;
}) {
  const roles = useAgentsModelSettings();
  if (props.onOpenModelRoles === undefined || roles === undefined || roles.builderSetUp) {
    return null;
  }
  return (
    <OctantButton onClick={props.onOpenModelRoles} size="sm" type="button" variant="link">
      Choose a Builder first
    </OctantButton>
  );
}
