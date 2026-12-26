import { useActionShortcut } from "../keybindings/useActionShortcut";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { Network, SquarePen } from "../ui/icons";
import { IconButton } from "./IconButton";

/**
 * New coordinator and New thread, two icons of one size side by side: in the
 * sidebar's search row, and in the window's row while the sidebar is hidden.
 */
export function NewThreadButton(props: {
  readonly label: string;
  readonly className: string;
  readonly onNewThread: () => void;
  readonly onNewCoordinator?: (() => void) | undefined;
  readonly navigationId?: string | undefined;
}) {
  const shortcut = useActionShortcut("new-thread");
  const coordinatorShortcut = useActionShortcut("new-coordinator");
  return (
    <>
      {props.onNewCoordinator === undefined ? null : (
        <OctantTooltip label="New coordinator" shortcut={coordinatorShortcut}>
          <IconButton
            className={props.className}
            icon={Network}
            label="New coordinator"
            onClick={props.onNewCoordinator}
            title=""
          />
        </OctantTooltip>
      )}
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
    </>
  );
}
