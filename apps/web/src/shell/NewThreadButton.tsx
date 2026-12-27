import { useActionShortcut } from "../keybindings/useActionShortcut";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { SquarePen } from "../ui/icons";
import { IconButton } from "./IconButton";

/**
 * New thread: in the sidebar's search row, and in the window's row while the
 * sidebar is hidden. The one way to start: that the thread coordinates workers
 * is a choice on the page it opens (docs/design/coordinator-threads.md).
 */
export function NewThreadButton(props: {
  readonly label: string;
  readonly className: string;
  readonly onNewThread: () => void;
  readonly navigationId?: string | undefined;
}) {
  const shortcut = useActionShortcut("new-thread");
  return (
    <OctantTooltip label={props.label} shortcut={shortcut}>
      <IconButton
        className={props.className}
        data-navigation-id={props.navigationId}
        icon={SquarePen}
        label={props.label}
        onClick={props.onNewThread}
        title=""
      />
    </OctantTooltip>
  );
}
