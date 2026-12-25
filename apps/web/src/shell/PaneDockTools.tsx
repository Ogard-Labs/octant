import { decodePaneId, type PaneId } from "@octant/contracts/shell";
import type { OctantMode } from "@octant/contracts/modes";
import { createContext, type RefObject, useContext, useLayoutEffect, useMemo, useRef } from "react";
import { ASK_PRESENTATION, type AskPresentationState } from "@octant/theme/status-presentation";
import { useActionShortcut } from "../keybindings/useActionShortcut";
import { OctantButton } from "../ui/base/OctantButton";
import { StatusMark } from "../ui/StatusMark";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { Maximize2, Minimize2, PanelBottom, PanelRight } from "../ui/icons";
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

/** Fallback pane id when a standalone test harness omits `activePaneId`. */
const FALLBACK_ACTIVE_PANE_ID = decodePaneId("00000000-0000-4000-8000-000000000000");

/**
 * What a thread pane's header and expanded side panel bar need to draw their
 * window panel controls: Environment stays at the end of the thread pane's
 * header, while the bottom-panel and side-panel toggles sit together with the
 * bottom-panel toggle on the left — at the thread header's end while the side
 * panel is hidden, and at the side panel bar's trailing edge while it is open.
 */
export interface PaneDockTools {
  /** The focused thread's tools; the header draws Environment's button from it. */
  readonly model: DockToolButtonsModel;
  /** The focused pane id, used when toggling panels from the side panel bar. */
  readonly activePaneId?: PaneId;
  /** Narrow windows open the side panel as a modal sheet with its own Close button. */
  readonly narrow?: boolean;
  /** The side panel is on screen beside the focused thread. */
  readonly sidePanelShown: boolean;
  /** The opener held focus when the thread handed the toggle to the side panel. */
  readonly pendingSidePanelFocus?: RefObject<boolean>;
  /** Requests on the focused thread, announced while its conversation is out of view. */
  readonly pendingCount?: number;
  /** What the focused thread waits on the person to decide; absent with nothing waiting. */
  readonly decisions?: {
    readonly count: number;
    /** What they all ask for; absent when some ask a question and some a permission. */
    readonly asks?: AskPresentationState | undefined;
    readonly onOpen: () => void;
  };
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
  /** The side panel covers the thread column and the bottom panel. */
  readonly sidePanelMaximized?: boolean;
  /** Maximizes or restores the side panel; absent while it has no tool to maximize. */
  readonly onToggleSidePanelMaximized?: () => void;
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
  const capabilities =
    mode === "chat" ? { ...RESTING_CAPABILITIES, chatMode: true } : RESTING_CAPABILITIES;
  const tools = RIGHT_UTILITY_DOCK_SURFACES.filter(
    (surface) =>
      (surface.modes as ReadonlyArray<OctantMode>).includes(mode) &&
      isDockToolLaunchable(surface.id, capabilities),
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

function PanelToggleButtons(props: {
  readonly bottomShown: boolean;
  readonly bottomToggled: boolean;
  readonly sideShown: boolean;
  readonly pendingFocus?: RefObject<boolean> | undefined;
  readonly sideShortcut: string | undefined;
  readonly onToggle: (panel: ThreadPanel, opener: HTMLElement) => void;
}) {
  const sideButton = useRef<HTMLButtonElement>(null);
  const pendingFocus = props.pendingFocus;
  // On first open the panel may finish loading after the header toggle is gone.
  // Follow it to the bar unless the person already moved focus elsewhere.
  useLayoutEffect(() => {
    if (!pendingFocus?.current) return;
    pendingFocus.current = false;
    if (document.activeElement === null || document.activeElement === document.body) {
      sideButton.current?.focus({ preventScroll: true });
    }
  }, [pendingFocus]);
  const bottomLabel = props.bottomShown ? "Hide bottom panel" : "Show bottom panel";
  const sideLabel = props.sideShown ? "Hide side panel" : "Show side panel";
  return (
    <>
      {!props.bottomToggled ? null : (
        <OctantTooltip label={bottomLabel}>
          <IconButton
            aria-expanded={props.bottomShown}
            className="window-chrome__button"
            data-panel-toggle="bottom"
            // One drawing in both states: the pressed face and the name say
            // whether the panel is shown. The bottom-panel outline is the
            // family's 20px drawing fitted to 16, pairing with the side
            // toggle's panel (maintainer decision, 2026-12-10).
            icon={PanelBottom}
            label={bottomLabel}
            onClick={(event) => props.onToggle("bottom", event.currentTarget)}
            title=""
            type="button"
          />
        </OctantTooltip>
      )}
      <OctantTooltip label={sideLabel} shortcut={props.sideShortcut}>
        <IconButton
          aria-controls="right-utility-dock"
          aria-expanded={props.sideShown}
          className="window-chrome__button"
          data-dock-opener="true"
          data-panel-toggle="side"
          // One 16px drawing in both states, as the bottom panel's toggle.
          icon={PanelRight}
          label={sideLabel}
          ref={sideButton}
          onClick={(event) => props.onToggle("side", event.currentTarget)}
          // The tooltip names the button; a native title would say it twice.
          title=""
          type="button"
        />
      </OctantTooltip>
    </>
  );
}

/**
 * The controls at the end of a thread pane's header, in every pane of a split:
 * how many decisions wait on the person, while any do, then Environment,
 * followed by the bottom-panel
 * toggle (left) and the side-panel toggle (right) while the side panel is
 * hidden (maintainer decision, 2026-12-06). Once the side panel expands on a
 * wide window, both panel toggles move to the far right of the side panel's own
 * bar ({@link SidePanelWindowToggles}) and Environment stays anchored to the
 * thread header.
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
  // While the side panel is expanded on a wide window, both panel toggles live
  // on the side panel bar's trailing edge so they stay at the window's corner.
  const togglesInSidePanel = sideShown && tools.narrow !== true;
  const decisions = props.active ? tools.decisions : undefined;
  if (model.environment === undefined && togglesInSidePanel && decisions === undefined) return null;
  return (
    <span
      className="workspace-pane__header-tools window-no-drag"
      onKeyDownCapture={markPress}
      onPointerDownCapture={markPress}
    >
      {decisions === undefined ? null : (
        <OctantTooltip label="Decisions">
          <OctantButton
            aria-label={`Decisions, ${decisions.count} waiting${
              decisions.asks ? `: ${ASK_PRESENTATION[decisions.asks].label.toLowerCase()}` : ""
            }`}
            onClick={decisions.onOpen}
            size="sm"
            type="button"
            variant="ghost"
          >
            {/* A mixed count takes the question mark every Needs you group takes. */}
            <StatusMark state={ASK_PRESENTATION[decisions.asks ?? "user-input"]} />
            {decisions.count}
          </OctantButton>
        </OctantTooltip>
      )}
      {model.environment === undefined ? null : (
        <EnvironmentToolButton
          button={model.environment}
          onMenuAction={tools.onMenuAction}
          onPress={(surface, opener) => tools.onPress(paneId, surface, opener, fromRest())}
        />
      )}
      {togglesInSidePanel ? null : (
        <PanelToggleButtons
          bottomShown={bottomShown}
          bottomToggled={bottomToggled}
          onToggle={(panel, opener) => tools.onTogglePanel(paneId, panel, opener, fromRest())}
          sideShortcut={sideShortcut}
          sideShown={sideShown}
        />
      )}
    </span>
  );
}

/**
 * The bottom-panel (left) and side-panel (right) toggles at the trailing edge
 * of an expanded side panel's top bar. Hidden when the side panel is collapsed
 * or shown as a narrow modal sheet.
 */
export function SidePanelWindowToggles() {
  const tools = useContext(PaneDockToolsContext);
  const sideShortcut = useActionShortcut("toggle-side-panel");
  if (tools === undefined || !tools.sidePanelShown || tools.narrow === true) return null;
  const maximized = tools.sidePanelMaximized === true;
  const paneId = tools.activePaneId ?? FALLBACK_ACTIVE_PANE_ID;
  return (
    <span className="side-panel-bar__toggles window-no-drag">
      {tools.onToggleSidePanelMaximized === undefined ? null : (
        <OctantTooltip label={maximized ? "Restore panel" : "Maximize panel"}>
          <IconButton
            aria-pressed={maximized}
            className="window-chrome__button"
            data-panel-maximize="side"
            icon={maximized ? Minimize2 : Maximize2}
            label={maximized ? "Restore panel" : "Maximize panel"}
            onClick={tools.onToggleSidePanelMaximized}
            title=""
            type="button"
          />
        </OctantTooltip>
      )}
      <PanelToggleButtons
        bottomShown={tools.bottomPanelShown === true}
        bottomToggled={tools.bottomPanelShown !== undefined}
        onToggle={(panel, opener) => tools.onTogglePanel(paneId, panel, opener, false)}
        sideShortcut={sideShortcut}
        pendingFocus={tools.pendingSidePanelFocus}
        sideShown={tools.sidePanelShown}
      />
    </span>
  );
}
