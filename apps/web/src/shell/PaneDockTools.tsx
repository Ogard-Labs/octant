import type { OctantMode } from "@octant/contracts/modes";
import type { PaneId } from "@octant/contracts/shell";
import { createContext, useContext, useMemo, useRef } from "react";
import { useActionShortcut } from "../keybindings/useActionShortcut";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { PanelBottomClose, PanelBottomOpen, PanelRightClose, PanelRightOpen } from "../ui/icons";
import { EnvironmentToolButton } from "./DockToolButtons";
import { isDockToolLaunchable, type DockToolCapabilities } from "./dockToolAvailability";
import { DOCK_TOOL_BUTTON_ORDER, type DockToolButtonsModel } from "./dockToolButtonsModel";
import { IconButton } from "./IconButton";
import {
  RIGHT_UTILITY_DOCK_SURFACES,
  type RightUtilityDockSurfaceId,
} from "./rightUtilityDockModel";

/** The two panels a thread's header shows and hides. */
export type ThreadPanel = "side" | "bottom";

/**
 * What a thread pane's header needs to draw its own controls: Environment's
 * button, then the side panel's and the bottom panel's toggles. The panels
 * show the focused thread's tools, so the state describes that thread.
 */
export interface PaneDockTools {
  /** The focused thread's tools; the header draws Environment's button from it. */
  readonly model: DockToolButtonsModel;
  /** The side panel is on screen beside the focused thread. */
  readonly sidePanelShown: boolean;
  /** The bottom panel is on screen; absent where the thread can have none. */
  readonly bottomPanelShown?: boolean;
  /**
   * A press on Environment's button. `fromRest` says the press began while the
   * pane was not the focused one: it then focuses the pane and shows the card
   * there, and never closes it.
   */
  readonly onPress: (
    paneId: PaneId,
    surface: RightUtilityDockSurfaceId,
    opener: HTMLElement,
    fromRest: boolean,
  ) => void;
  readonly onMenuAction: (surface: RightUtilityDockSurfaceId, value: string) => void;
  /**
   * Shows or hides a panel and keeps its tabs. From a pane at rest the press
   * focuses that pane and only ever shows the panel, since nothing of that
   * thread's was on screen to hide.
   */
  readonly onTogglePanel: (
    paneId: PaneId,
    panel: ThreadPanel,
    opener: HTMLElement,
    fromRest: boolean,
  ) => void;
}

export const PaneDockToolsContext = createContext<PaneDockTools | undefined>(undefined);

/**
 * What is known of a thread whose pane is not the focused one. Its plan, its
 * delivery target, its Canvas and its written document are read only for the
 * focused thread, so at rest they count as absent.
 */
const RESTING_CAPABILITIES: DockToolCapabilities = {
  hasPlanArtifact: false,
  hasDelivery: false,
  hasCanvasDocument: false,
  hasWrittenDocument: false,
  hasAppleSimulator: false,
  hasChildRuns: "unknown",
  addAgentInvoked: false,
  hasExistingThread: true,
};

/**
 * The tools of a thread whose pane is not the focused one, from its own mode.
 * Its header draws Environment's button only where that mode has Environment,
 * and the side panel's toggle only where it has a tool: copying the focused
 * thread's would give a Chat pane beside a Code thread a Code thread's
 * Environment.
 */
export function restingDockToolButtons(mode: OctantMode): DockToolButtonsModel {
  const tools = RIGHT_UTILITY_DOCK_SURFACES.filter(
    (surface) =>
      (surface.modes as ReadonlyArray<OctantMode>).includes(mode) &&
      isDockToolLaunchable(surface.id, RESTING_CAPABILITIES),
  ).map((surface) => ({
    id: surface.id,
    label: surface.label,
    pressed: false,
    open: false,
    press: { kind: "open" } as const,
    tabIds: [],
    menu: [],
  }));
  const environment = tools.find((tool) => tool.id === "environment");
  return {
    buttons: DOCK_TOOL_BUTTON_ORDER.flatMap((id) =>
      tools.filter((tool) => tool.id === id && tool !== environment),
    ),
    more: tools.filter((tool) => !DOCK_TOOL_BUTTON_ORDER.includes(tool.id)),
    ...(environment === undefined ? {} : { environment }),
  };
}

/** How long after a press began its click may still arrive. */
const REST_PRESS_WINDOW_MS = 1_000;

/**
 * The controls at the end of a thread pane's header, in every pane of a split:
 * Environment, whose card floats over this thread, then **Show side panel** and
 * the bottom panel's toggle. The tools themselves open from the side panel's
 * own +, so the header holds no row of them: a tray at the sheet's corner
 * named five tools and folded the rest into More tools, beside a side panel
 * that already listed every open one as a tab (maintainer decision,
 * 2026-12-05).
 */
export function PaneDockToolGroup(props: {
  readonly active: boolean;
  readonly paneId: PaneId;
  /** The mode of the thread the pane holds; a pane at rest draws controls only for one. */
  readonly threadMode?: OctantMode | undefined;
}) {
  const tools = useContext(PaneDockToolsContext);
  // When the last press on the group began in a pane at rest, or 0.
  const restPressAt = useRef(0);
  const sideShortcut = useActionShortcut("toggle-side-panel");
  const restMode = props.threadMode;
  const restingModel = useMemo(
    () => (restMode === undefined ? undefined : restingDockToolButtons(restMode)),
    [restMode],
  );
  if (tools === undefined) return null;
  const model = props.active ? tools.model : restingModel;
  if (
    model === undefined ||
    (model.buttons.length + model.more.length === 0 && model.environment === undefined)
  ) {
    return null;
  }
  const paneId = props.paneId;
  // The pane takes the focus on the same pointer or key press, before the
  // click arrives; what the press does is decided by how the pane stood when
  // it began.
  const markPress = () => {
    restPressAt.current = props.active ? 0 : performance.now();
  };
  // The mark only speaks for the click of its own press. A press that never
  // became a click (a right click, a drag off the button) left it set, and a
  // later press with no pointer or key event of its own (an assistive press)
  // was then read as coming from rest and refused to close its tool.
  // 0 is no mark, not a time: read as one, every press in the first second
  // after the window opened came from rest.
  const fromRest = () => {
    const rest =
      !props.active ||
      (restPressAt.current !== 0 && performance.now() - restPressAt.current < REST_PRESS_WINDOW_MS);
    restPressAt.current = 0;
    return rest;
  };
  // A pane at rest shows its own thread's panels as hidden: the panels on
  // screen hold the focused thread's tools.
  const sideShown = props.active && tools.sidePanelShown;
  const bottomShown = props.active && tools.bottomPanelShown === true;
  // A Chat thread has no bottom panel, whichever thread has the focus.
  const bottomToggled =
    tools.bottomPanelShown !== undefined && (props.active || restMode !== "chat");
  const sideLabel = sideShown ? "Hide side panel" : "Show side panel";
  const bottomLabel = bottomShown ? "Hide bottom panel" : "Show bottom panel";
  return (
    <span
      className="workspace-pane__header-tools window-no-drag"
      onKeyDownCapture={markPress}
      onPointerDownCapture={markPress}
    >
      {model.environment === undefined ? null : (
        <EnvironmentToolButton
          button={model.environment}
          onMenuAction={tools.onMenuAction}
          onPress={(surface, opener) => tools.onPress(paneId, surface, opener, fromRest())}
        />
      )}
      <OctantTooltip label={sideLabel} shortcut={sideShortcut}>
        <IconButton
          aria-controls="right-utility-dock"
          aria-expanded={sideShown}
          className="window-chrome__button"
          data-dock-opener="true"
          data-panel-toggle="side"
          icon={sideShown ? PanelRightClose : PanelRightOpen}
          label={sideLabel}
          onClick={(event) => tools.onTogglePanel(paneId, "side", event.currentTarget, fromRest())}
          // The tooltip names the button; a native title would say it twice.
          title=""
          type="button"
        />
      </OctantTooltip>
      {!bottomToggled ? null : (
        <OctantTooltip label={bottomLabel}>
          <IconButton
            aria-expanded={bottomShown}
            className="window-chrome__button"
            data-panel-toggle="bottom"
            icon={bottomShown ? PanelBottomClose : PanelBottomOpen}
            label={bottomLabel}
            onClick={(event) =>
              tools.onTogglePanel(paneId, "bottom", event.currentTarget, fromRest())
            }
            title=""
            type="button"
          />
        </OctantTooltip>
      )}
    </span>
  );
}
