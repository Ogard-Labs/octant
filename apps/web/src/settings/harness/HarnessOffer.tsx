import { useId, useState } from "react";
import { OctantSwitch } from "../../ui/base/OctantSwitch";
import type { OctantHarnessControl } from "./harnessPage";

/**
 * Octant Harness's switch as one field of a form for something that needs it.
 * The field is there only when the harness was off to begin with, and it stays
 * once it is on, so the switch the person pressed keeps the focus.
 */
export function HarnessOffer(props: {
  readonly harness: OctantHarnessControl | undefined;
  /** What goes without it, said while it is off. */
  readonly need: string;
}) {
  const id = useId();
  const settings = props.harness?.settings;
  const off = settings?.enabled === false;
  const [offered, setOffered] = useState(off);
  if (off && !offered) setOffered(true);
  if (props.harness === undefined || settings === undefined || !(offered || off)) return null;
  const { busy, onChange } = props.harness;
  return (
    <div className="host-settings__field harness-offer">
      <div>
        <span className="harness-offer__name">Octant Harness</span>
        <p aria-live="polite" id={`${id}-need`}>
          {off ? props.need : "On. You find its endpoints under Models › Octant Harness."}
        </p>
      </div>
      <OctantSwitch
        checked={settings.enabled}
        describedBy={`${id}-need`}
        disabled={busy}
        label="Octant Harness"
        onCheckedChange={(enabled) => onChange({ ...settings, enabled })}
      />
    </div>
  );
}
