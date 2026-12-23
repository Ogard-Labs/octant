import "../styles/thread-snooze.css";
import { useState } from "react";
import { useSnoozeChoices } from "./useSnoozeChoices";
import {
  OctantContextMenuItem,
  OctantContextMenuSeparator,
  OctantContextMenuSub,
  OctantContextMenuSubContent,
  OctantContextMenuSubTrigger,
} from "../ui/base/OctantContextMenu";
import { Clock } from "../ui/icons";
import { useSnoozeDialog, type SnoozeTarget } from "./ThreadSnooze";
import { ThreadSnoozeChecks } from "./ThreadSnoozeChecks";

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
function SnoozeMenuItems(current: SnoozeTarget) {
  // Preserve the row versions visible on open through timed and custom choices.
  const [props] = useState(current);
  const open = useSnoozeDialog();
  const choices = useSnoozeChoices(props.onSnooze);
  return (
    <>
      {choices.map((preset) => (
        <OctantContextMenuItem
          className="thread-snooze__choice"
          key={preset.id}
          label={preset.label}
          onFocus={preset.onFocus}
          onClick={preset.onClick}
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
      {props.checkChoices && (
        <ThreadSnoozeChecks key={props.checkChoices.threadId} choices={props.checkChoices} menu />
      )}
    </>
  );
}
