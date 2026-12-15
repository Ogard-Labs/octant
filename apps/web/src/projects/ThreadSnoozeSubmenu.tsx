import "../styles/thread-snooze.css";
import { threadSnoozeChoices } from "@octant/domain/thread-completion-policy";
import {
  OctantContextMenuItem,
  OctantContextMenuSeparator,
  OctantContextMenuSub,
  OctantContextMenuSubContent,
  OctantContextMenuSubTrigger,
} from "../ui/base/OctantContextMenu";
import { Clock } from "../ui/icons";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { timestampFormatHour12 } from "../theme/timestampFormat";
import { useSnoozeDialog, type SnoozeTarget } from "./ThreadSnooze";

export function ThreadSnoozeSubmenu(props: SnoozeTarget) {
  return (
    <OctantContextMenuSub>
      <OctantContextMenuSubTrigger className="thread-row-context-menu__item" label="Snooze">
        <span aria-hidden="true" className="thread-row-context-menu__icon">
          <Clock size={16} />
        </span>
        <span className="thread-row-context-menu__item-label">Snooze</span>
      </OctantContextMenuSubTrigger>
      <OctantContextMenuSubContent className="thread-row-context-menu">
        <SnoozeMenuItems {...props} />
      </OctantContextMenuSubContent>
    </OctantContextMenuSub>
  );
}

// The parent can stay mounted for hours. Resolve the labels on submenu open.
function SnoozeMenuItems(props: SnoozeTarget) {
  const open = useSnoozeDialog();
  const hour12 = timestampFormatHour12(useTimestampFormat());
  return (
    <>
      {threadSnoozeChoices(new Date(), hour12).map((preset) => (
        <OctantContextMenuItem
          className="thread-snooze__choice"
          key={preset.id}
          label={preset.label}
          onClick={() => props.onSnooze(preset.until)}
        >
          <span>{preset.label}</span>
          {preset.whenLabel !== undefined && (
            <span className="thread-snooze__when">{preset.whenLabel}</span>
          )}
        </OctantContextMenuItem>
      ))}
      <OctantContextMenuSeparator />
      <OctantContextMenuItem
        className="thread-snooze__choice"
        label="Custom…"
        onClick={() => open?.(props)}
      >
        Custom…
      </OctantContextMenuItem>
    </>
  );
}
