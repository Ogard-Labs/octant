import { resolveSnoozePresets } from "@octant/domain";
import { octantButtonClassName } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { Clock } from "../ui/icons";

/** Choose a reminder in one menu, relative to the instant the preset is picked. */
export function DecisionReminder(props: {
  readonly label: string;
  /** At a row's end the clock stands alone; the word is its tooltip. */
  readonly compact?: boolean;
  readonly disabled: boolean;
  readonly now: number;
  readonly onDefer: (until: string) => void;
}) {
  return (
    <OctantMenu
      trigger={
        <>
          <Clock aria-hidden="true" size={16} />
          {props.compact === true ? null : <span>Snooze</span>}
        </>
      }
      triggerLabel={props.label}
      triggerTitle="Snooze"
      triggerDisabled={props.disabled}
      triggerClassName={
        props.compact === true
          ? octantButtonClassName({ size: "icon", variant: "ghost" })
          : `${octantButtonClassName({ size: "sm", variant: "ghost" })} decision-snooze`
      }
      selectionMode="action"
      value=""
      items={resolveSnoozePresets(new Date(props.now)).map(({ id, label }) => ({
        label,
        value: id,
      }))}
      onValueChange={(id) => {
        const preset = resolveSnoozePresets(new Date()).find((item) => item.id === id);
        if (preset !== undefined) props.onDefer(preset.until);
      }}
    />
  );
}
