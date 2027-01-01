import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { AskPresentationState } from "@octant/theme/status-presentation";
import { useActionShortcut } from "../keybindings/useActionShortcut";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { Maximize2, Minimize2, PanelBottom, PanelRight } from "../ui/icons";
import { EnvironmentToolButton } from "./DockToolButtons";
import type { DockToolButtonsModel } from "./dockToolButtonsModel";
import { IconButton } from "./IconButton";
import { usePanelToggleSlot } from "./panelToggleSlot";
import type { RightUtilityDockSurfaceId } from "./rightUtilityDockModel";

/** The two panels a thread's header shows and hides. */
export type ThreadPanel = "side" | "bottom";

/**
 * What the header of the pane in use and the expanded side panel's bar need to
 * draw their window panel controls: Environment stays at the end of the header,
 * while the bottom-panel and side-panel toggles sit together with the
 * bottom-panel toggle on the left — at the header's end while the side panel is
 * hidden, and at the side panel bar's trailing edge while it is open.
 */
export interface PaneDockTools {
  /** The tools of the thread in use; the header draws Environment's button from it. */
  readonly model: DockToolButtonsModel;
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
    /** Octant read them out of finished replies, so the thread does not wait. */
    readonly suggested?: boolean | undefined;
    readonly onOpen: () => void;
  };
  /** The bottom panel is on screen; absent where the thread can have none. */
  readonly bottomPanelShown?: boolean;
  /** A press on Environment's button. */
  readonly onPress: (surface: RightUtilityDockSurfaceId, opener: HTMLElement) => void;
  readonly onMenuAction: (surface: RightUtilityDockSurfaceId, value: string) => void;
  /** Shows or hides a panel and keeps its tabs. */
  readonly onTogglePanel: (panel: ThreadPanel, opener: HTMLElement) => void;
  /** The side panel covers the thread column and the bottom panel. */
  readonly sidePanelMaximized?: boolean;
  /** Maximizes or restores the side panel; absent while it has no tool to maximize. */
  readonly onToggleSidePanelMaximized?: () => void;
}

export const PaneDockToolsContext = createContext<PaneDockTools | undefined>(undefined);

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
            // whether the panel is shown.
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
 * Draws its children in the place another part offers, or else where it stands
 * itself. They keep their elements when the place comes or goes, so a button
 * that has the keyboard still has it after the move.
 */
function DrawnInPlace(props: { readonly place: HTMLElement | null; readonly children: ReactNode }) {
  const { place } = props;
  const home = useRef<HTMLSpanElement>(null);
  const [box] = useState(() => {
    const element = document.createElement("span");
    element.style.display = "contents";
    return element;
  });
  useLayoutEffect(() => {
    const focused = document.activeElement;
    (place ?? home.current)?.append(box);
    if (focused instanceof HTMLElement && box.contains(focused)) {
      focused.focus({ preventScroll: true });
    }
  }, [box, place]);
  useLayoutEffect(() => () => box.remove(), [box]);
  return (
    <span ref={home} style={{ display: "contents" }}>
      {createPortal(props.children, box)}
    </span>
  );
}

/**
 * The controls that end the header of the pane in use: Environment, then the
 * bottom-panel toggle (left) and the side-panel toggle (right) while the side
 * panel is hidden. Once the side panel expands on a wide window, both panel
 * toggles move to the far right of the side panel's own bar
 * ({@link SidePanelWindowToggles}) and Environment stays anchored to the thread
 * header (maintainer decision, 2026-12-06). Beside a pinned Environment they
 * end its head, which has the corner (maintainer request, 2027-01-02). A pane
 * the person is not in has none of them (maintainer decision, 2026-12-30).
 */
export function PaneDockToolGroup() {
  const tools = useContext(PaneDockToolsContext);
  const sideShortcut = useActionShortcut("toggle-side-panel");
  const corner = usePanelToggleSlot();
  if (tools === undefined) return null;
  const { buttons, environment, more } = tools.model;
  if (buttons.length + more.length === 0 && environment === undefined) return null;
  // While the side panel is expanded on a wide window, both panel toggles live
  // on the side panel bar's trailing edge so they stay at the window's corner.
  const togglesInSidePanel = tools.sidePanelShown && tools.narrow !== true;
  if (environment === undefined && togglesInSidePanel) return null;
  return (
    <span className="workspace-pane__header-tools window-no-drag">
      {environment === undefined ? null : (
        <EnvironmentToolButton
          button={environment}
          onMenuAction={tools.onMenuAction}
          onPress={tools.onPress}
        />
      )}
      {togglesInSidePanel ? null : (
        <DrawnInPlace place={corner}>
          <PanelToggleButtons
            bottomShown={tools.bottomPanelShown === true}
            bottomToggled={tools.bottomPanelShown !== undefined}
            onToggle={tools.onTogglePanel}
            sideShortcut={sideShortcut}
            sideShown={tools.sidePanelShown}
          />
        </DrawnInPlace>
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
        onToggle={tools.onTogglePanel}
        sideShortcut={sideShortcut}
        pendingFocus={tools.pendingSidePanelFocus}
        sideShown={tools.sidePanelShown}
      />
    </span>
  );
}
