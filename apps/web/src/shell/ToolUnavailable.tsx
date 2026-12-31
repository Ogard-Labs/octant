import { OctantButton } from "../ui/base/OctantButton";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { IconComponent } from "../ui/icons";
import { DockToolIcon } from "./dockToolIcons";
import {
  RIGHT_UTILITY_DOCK_SURFACES,
  type RightUtilityDockSurfaceId,
} from "./rightUtilityDockModel";

export interface ToolUnavailableProps {
  /** The tool whose mark the state wears. */
  readonly tool: RightUtilityDockSurfaceId;
  readonly title: string;
  /** Why, in one plain sentence: never a host's own words about authority. */
  readonly reason: string;
  /** The one step that helps, where there is one. */
  readonly action?: {
    readonly label: string;
    readonly onClick: () => void;
    readonly glyph?: IconComponent;
  };
  /** It failed while the person was in the tool, so it is read out at once. */
  readonly failed?: boolean;
}

/** The title of a tool that has nothing to show for this thread or in this window. */
export function toolCannotOpen(tool: RightUtilityDockSurfaceId): string {
  const label = RIGHT_UTILITY_DOCK_SURFACES.find(({ id }) => id === tool)?.label ?? "This tool";
  return `${label} can't open here`;
}

/**
 * The one state every tool draws when it cannot show anything here: the tool's
 * own mark, a title, one reason and at most one button, in the pane's middle.
 * It is all the pane shows; nothing that cannot work stands beside it.
 */
export function ToolUnavailable(props: ToolUnavailableProps) {
  const { action } = props;
  return (
    <OctantEmpty
      {...(action === undefined
        ? {}
        : {
            action: (
              <OctantButton onClick={action.onClick} type="button" variant="secondary">
                {action.glyph === undefined ? null : <action.glyph aria-hidden="true" size={16} />}
                {action.label}
              </OctantButton>
            ),
          })}
      detail={props.reason}
      heading
      icon={<DockToolIcon surface={props.tool} />}
      layout="line"
      {...(props.failed === true ? { role: "alert" } : {})}
      title={props.title}
    />
  );
}
