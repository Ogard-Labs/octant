import { useActionShortcut } from "../keybindings/useActionShortcut";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantMenu } from "../ui/base/OctantMenu";
import { OctantSplitButton } from "../ui/base/OctantSplitButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { ChevronDown, Network, SquarePen } from "../ui/icons";
import { IconButton } from "./IconButton";

export function NewThreadButton(props: {
  readonly label: string;
  readonly onNewThread: () => void;
  readonly onNewCoordinator?: (() => void) | undefined;
  readonly navigationId?: string | undefined;
  readonly presentation?: "icon" | "row" | undefined;
}) {
  const shortcut = useActionShortcut("new-thread");
  const coordinatorShortcut = useActionShortcut("new-coordinator");
  if (props.presentation === "row") {
    const action = (
      <OctantTooltip label={props.label} shortcut={shortcut}>
        <OctantButton
          className="sidebar__new-thread sidebar__new-thread--row window-no-drag"
          data-navigation-id={props.navigationId}
          onClick={props.onNewThread}
          type="button"
          variant="bare"
        >
          <SquarePen aria-hidden="true" size={16} />
          <span className="sidebar__new-thread-label">{props.label}</span>
        </OctantButton>
      </OctantTooltip>
    );
    if (props.onNewCoordinator === undefined) return action;
    return (
      <div
        aria-label="Start a thread"
        className="sidebar__new-thread-split window-no-drag"
        role="group"
      >
        {action}
        <OctantMenu
          items={[
            {
              label: "New coordinator",
              icon: <Network size={16} />,
              value: "coordinator",
              ...(coordinatorShortcut === undefined ? {} : { description: coordinatorShortcut }),
            },
          ]}
          onValueChange={props.onNewCoordinator}
          selectionMode="action"
          trigger={<ChevronDown aria-hidden="true" size={16} />}
          triggerClassName="sidebar__new-thread-options window-no-drag"
          triggerLabel="New thread options"
          value=""
        />
      </div>
    );
  }
  const className =
    props.navigationId === undefined ? "window-chrome__button" : "sidebar__new-thread";
  if (props.onNewCoordinator === undefined) {
    return (
      <OctantTooltip label={props.label} shortcut={shortcut}>
        <IconButton
          className={className}
          data-navigation-id={props.navigationId}
          icon={SquarePen}
          label={props.label}
          onClick={props.onNewThread}
          title=""
        />
      </OctantTooltip>
    );
  }
  return (
    <OctantSplitButton
      actionClassName={
        props.navigationId === undefined ? "window-no-drag" : "sidebar__new-thread window-no-drag"
      }
      className="window-no-drag shrink-0"
      groupLabel="Start a thread"
      iconAction={{ label: props.label, shortcut, navigationId: props.navigationId }}
      onClick={props.onNewThread}
      menu={{
        items: [
          {
            label: "New coordinator",
            icon: <Network size={16} />,
            value: "coordinator",
            ...(coordinatorShortcut === undefined ? {} : { description: coordinatorShortcut }),
          },
        ],
        onValueChange: props.onNewCoordinator,
        triggerLabel: "New thread options",
        value: "",
      }}
    >
      <SquarePen aria-hidden="true" size={16} />
    </OctantSplitButton>
  );
}
