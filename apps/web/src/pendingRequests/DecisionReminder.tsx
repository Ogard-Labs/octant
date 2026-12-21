import { resolveSnoozePresets } from "@octant/domain";
import { octantButtonClassName } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { AlarmClock } from "../ui/icons";

/** Choose a reminder in one menu, relative to the instant the preset is picked. */
export function DecisionReminder(props: {
  readonly label: string;
  readonly disabled: boolean;
  readonly now: number;
  readonly onDefer: (until: string) => void;
}) {
  return (
    <OctantMenu
      trigger={
        <>
          <AlarmClock aria-hidden="true" size={16} />
          <span>Remind me…</span>
        </>
      }
      triggerLabel={props.label}
      triggerTitle="Remind me…"
      triggerDisabled={props.disabled}
      triggerClassName={`${octantButtonClassName({ size: "sm", variant: "ghost" })} decision-tool`}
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
