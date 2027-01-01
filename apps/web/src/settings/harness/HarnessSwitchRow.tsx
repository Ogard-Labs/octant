import type { OctantHarnessSettings } from "@octant/contracts/shell";
import type { ReactNode } from "react";
import { OctantBadge } from "../../ui/base/OctantBadge";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantSwitch } from "../../ui/base/OctantSwitch";
import { SettingRow } from "../primitives";

const MORE =
  "How it works can still change. Turning it off keeps your endpoints, their keys and your threads, and a turn it is running finishes. A workflow that needs it pauses. Voice, images and thread titles can go on using the endpoints.";

/**
 * The one switch of Octant Harness, where a person meets it: under General ›
 * Experimental with the other experiments, and at the top of its own page.
 */
export function HarnessSwitchRow(props: {
  readonly place: "experimental" | "own-page";
  readonly settings: OctantHarnessSettings;
  readonly onChange: (change: Pick<OctantHarnessSettings, "enabled">) => void;
  readonly focused?: boolean;
  /** Why the last press did not last, where the page around it doesn't say so. */
  readonly problem?: ReactNode;
  /** Opens its page, from a place that is not that page. */
  readonly onOpenPage?: (() => void) | undefined;
}) {
  const { settings } = props;
  const ownPage = props.place === "own-page";
  const label = ownPage ? "Use Octant Harness" : "Octant Harness";
  return (
    <SettingRow
      {...(ownPage ? { badge: <OctantBadge variant="secondary">Experimental</OctantBadge> } : {})}
      description={
        ownPage && !settings.enabled
          ? "Off: no thread or agent runs on it."
          : "Octant's own agent, for models you reach with a key or run yourself."
      }
      {...(props.focused === undefined ? {} : { focused: props.focused })}
      label={label}
      more={MORE}
      problem={props.problem}
      scope="host"
      settingId={ownPage ? "octant-harness-enabled" : "octant-harness"}
    >
      <div className="row">
        {props.onOpenPage === undefined ? null : (
          <OctantButton onClick={props.onOpenPage} size="sm" type="button" variant="link">
            Open its settings
          </OctantButton>
        )}
        <OctantSwitch
          checked={settings.enabled}
          label={label}
          onCheckedChange={(enabled) => props.onChange({ enabled })}
        />
      </div>
    </SettingRow>
  );
}
