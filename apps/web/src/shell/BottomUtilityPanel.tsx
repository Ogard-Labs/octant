import { X } from "../ui/icons";
import { useContext, useEffect, useId, useRef, type CSSProperties, type ReactNode } from "react";
import { DockUtilityLauncher } from "./DockUtilityLauncher";
import { IconButton } from "./IconButton";
import { useBehindSettings } from "./SettingsStage";
import { ShellResizeHandle } from "./ShellResizeHandle";
import { MAX_BOTTOM_PANEL_HEIGHT, MIN_BOTTOM_PANEL_HEIGHT } from "./useShellPresentation";
import type {
  RightUtilityDockSurfaceDescriptor,
  RightUtilityDockSurfaceId,
} from "./rightUtilityDockModel";
import { DockToolStrip } from "./DockToolStrip";
import { dockTerminalTabKey } from "../dockModules/workspaceDockTab";
import {
  DockTerminalProgramKeyContext,
  runningProgramMarkLabel,
  terminalTabLabel,
  useRunningPrograms,
} from "../checkout/terminalRunningPrograms";
import { DockBarRow, useFoldedControls } from "./DockBarRow";
import { DockBarContext, FocusedDockToolContext, useDockBarSlot } from "./dockBarControls";

export interface BottomUtilityPanelProps {
  readonly height: number;
  readonly onClose: (surface?: RightUtilityDockSurfaceId) => void;
  readonly onCommitHeight: (height: number) => void;
  readonly onPreviewHeight: (height: number) => void;
  readonly onOpenTool: (surface: RightUtilityDockSurfaceId) => void;
  /** Takes a tool back to the side panel; its tab's menu offers it. */
  readonly onMoveToSide?: (surface: RightUtilityDockSurfaceId) => void;
  /** Minimizes the Browser from the bottom panel into the thread's live picture-in-picture card. */
  readonly onMinimizeBrowser?: () => void;
  readonly activeSurface: RightUtilityDockSurfaceDescriptor;
  readonly tabs: ReadonlyArray<RightUtilityDockSurfaceDescriptor>;
  readonly launchableSurfaces: ReadonlyArray<RightUtilityDockSurfaceDescriptor>;
  readonly content: ReactNode;
}

/**
 * Horizontal utility region owned by the active pane. Terminal is the first
 * supported tab; the tab strip is deliberate so future horizontal tools do
 * not require another panel model.
 */
export function BottomUtilityPanel(props: BottomUtilityPanelProps) {
  const covered = useBehindSettings();
  // The bottom panel's Terminal is the thread's own shell; its tab names the
  // program running there, as every Terminal tab does.
  const runningPrograms = useRunningPrograms();
  const programKey = useContext(DockTerminalProgramKeyContext);
  const terminalProgram = runningPrograms.get(
    programKey?.("terminal") ?? dockTerminalTabKey("terminal", undefined),
  );
  const tabs =
    terminalProgram === undefined
      ? props.tabs
      : props.tabs.map((tab) =>
          tab.id === "terminal"
            ? { ...tab, label: terminalTabLabel(tab.label, terminalProgram) }
            : tab,
        );
  const busy =
    terminalProgram === undefined
      ? undefined
      : new Map([["terminal", runningProgramMarkLabel(terminalProgram)]]);
  // The shown tool's controls stand in this bar, between the tabs and Hide,
  // under the rules a tile's bar follows: 24px controls with 14px glyphs, 4px
  // apart, folded into one menu before anything is cut. The bar itself stays
  // the 44px band the tabs stand in.
  const { host, items } = useDockBarSlot("bottom");
  const controls = useRef<HTMLDivElement>(null);
  const fold = useFoldedControls(controls, items ?? [], 0);
  const panel = useRef<HTMLElement>(null);
  // The same publication a focused tile makes: the panel's tool is the
  // palette's source while the person is working in it, and unmounting drops
  // only this publication so a tile's own commands stand back up.
  const focusedDockTool = useContext(FocusedDockToolContext);
  const commandOwner = useId();
  // Content updates publish without promoting: fresh items cannot steal the
  // palette from a tile the person is in.
  useEffect(() => {
    if (focusedDockTool === undefined) return;
    // A tool that drops its controls publishes an empty source, not silence:
    // while it is the addressed owner its former commands leave the palette.
    focusedDockTool.set(commandOwner, {
      toolLabel: props.activeSurface.label,
      items: items ?? [],
    });
  }, [commandOwner, focusedDockTool, items, props.activeSurface.label]);
  // Only the person's own pointer or focus promotes this panel to the
  // palette's source; unmount clears this publication and nothing else, so a
  // control refresh never re-asserts it.
  useEffect(() => {
    if (focusedDockTool === undefined) return;
    const promote = () => focusedDockTool.focus(commandOwner);
    const node = panel.current;
    node?.addEventListener("pointerdown", promote, true);
    node?.addEventListener("focusin", promote, true);
    return () => {
      node?.removeEventListener("pointerdown", promote, true);
      node?.removeEventListener("focusin", promote, true);
      focusedDockTool.set(commandOwner, undefined);
    };
  }, [commandOwner, focusedDockTool]);
  return (
    <section
      aria-label="Bottom panel"
      className="bottom-utility-panel window-no-drag"
      hidden={covered || undefined}
      id="bottom-utility-panel"
      ref={panel}
      style={{ "--octant-bottom-panel-height": `${props.height}px` } as CSSProperties}
    >
      <ShellResizeHandle
        accessibleName="Resize bottom panel"
        className="bottom-utility-panel__resize"
        edge="top"
        maximum={MAX_BOTTOM_PANEL_HEIGHT}
        minimum={MIN_BOTTOM_PANEL_HEIGHT}
        onCommit={props.onCommitHeight}
        onPreview={props.onPreviewHeight}
        value={props.height}
      />
      <header className="bottom-utility-panel__toolbar">
        {/* DockToolStrip owns the tablist and its arrow-key movement. Naming
            this wrapper a second one nested the widget and swept the launcher,
            which is a button and not a tab, inside it. */}
        <div className="bottom-utility-panel__tabs">
          <DockToolStrip
            active={props.activeSurface.id}
            {...(props.onMoveToSide === undefined && props.onMinimizeBrowser === undefined
              ? {}
              : {
                  menuFor: (tabId: string) => {
                    const items: Array<{ readonly value: string; readonly label: string }> = [];
                    if (props.onMoveToSide !== undefined) {
                      items.push({ value: "to-side", label: "Move to side panel" });
                    }
                    if (tabId === "browser" && props.onMinimizeBrowser !== undefined) {
                      items.push({ value: "minimize", label: "Minimize to picture-in-picture" });
                    }
                    return items;
                  },
                  onMenuAction: (tabId: string, value: string) => {
                    const surface = props.tabs.find((tab) => tab.id === tabId);
                    if (value === "to-side" && surface !== undefined) {
                      props.onMoveToSide?.(surface.id);
                    } else if (value === "minimize" && surface?.id === "browser") {
                      props.onMinimizeBrowser?.();
                    }
                  },
                })}
            onClose={(tabId) => {
              const surface = props.tabs.find((tab) => tab.id === tabId);
              if (surface !== undefined) props.onClose(surface.id);
            }}
            onSelect={(tabId) => {
              const surface = props.tabs.find((tab) => tab.id === tabId);
              if (surface !== undefined) props.onOpenTool(surface.id);
            }}
            {...(busy === undefined ? {} : { busy })}
            tabs={tabs}
          />
          <DockUtilityLauncher
            onOpen={props.onOpenTool}
            surfaces={props.launchableSurfaces.filter(
              (surface) => !props.tabs.some((tab) => tab.id === surface.id),
            )}
          />
        </div>
        <div className="bottom-utility-panel__controls" ref={controls}>
          <DockBarRow
            fold={fold}
            items={items ?? []}
            scrollCues
            toolLabel={props.activeSurface.label}
          />
        </div>
        <IconButton
          className="dock-tile__control text-muted-foreground"
          icon={X}
          label="Hide bottom panel"
          onClick={() => props.onClose()}
        />
      </header>
      <DockBarContext.Provider value={host}>
        <div className="bottom-utility-panel__content">{props.content}</div>
      </DockBarContext.Provider>
    </section>
  );
}
