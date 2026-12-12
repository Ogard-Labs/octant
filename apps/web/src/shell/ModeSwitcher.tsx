import type { OctantMode } from "@octant/contracts/modes";
import type { ModeSwitcherPresentation } from "@octant/contracts/shell";
import { ChevronDown, Code, FolderOpen, MessageSquare, type IconComponent } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { visibleModeOf, visibleModes } from "./workKind";

export const modeLabels: Readonly<Record<OctantMode, string>> = {
  chat: "Chat",
  work: "Work",
  code: "Code",
};
const modeDescriptions: Readonly<Record<OctantMode, string>> = {
  chat: "Talk through questions with your models",
  work: "Chat, or work with the files in a folder",
  code: "Build, debug, and ship software",
};
export const modeIcons: Readonly<Record<OctantMode, IconComponent<16>>> = {
  chat: MessageSquare,
  work: FolderOpen,
  code: Code,
};
const SEPARATE_MODE_ORDER: ReadonlyArray<OctantMode> = ["chat", "work", "code"];

export interface ModeSwitcherProps {
  /** The server's active mode; Chat and Work both show as Work. */
  readonly activeMode: OctantMode;
  /** The server modes Settings leaves enabled. */
  readonly modes: ReadonlyArray<OctantMode>;
  /** Folded, this only ever receives Work or Code. */
  readonly onSelectMode: (mode: OctantMode) => void;
  readonly presentation: ModeSwitcherPresentation;
  /**
   * The remote client still lists Chat and Work separately, so it asks for the
   * three server modes; the shell folds Chat into Work.
   */
  readonly separateChat?: boolean;
}

/**
 * The setting keeps its stored "buttons"/"dropdown" values. Buttons is the
 * compact icon pair; dropdown names the current mode alone ("Code", not
 * "Octant Code": the window already says which app it is, maintainer
 * request 2026-12-10). The active
 * surface is marked with `aria-current="page"` in both, so what a screen
 * reader announces never depends on which presentation is on.
 *
 * This is the switch the sidebar's head and the remote client draw.
 */
export function ModeSwitcher(props: ModeSwitcherProps) {
  const separate = props.separateChat === true;
  const modes: ReadonlyArray<OctantMode> = separate
    ? SEPARATE_MODE_ORDER.filter((mode) => props.modes.includes(mode))
    : visibleModes(props.modes);
  const activeMode: OctantMode = separate ? props.activeMode : visibleModeOf(props.activeMode);
  const select = (choice: OctantMode) => {
    if (choice !== activeMode) props.onSelectMode(choice);
  };

  const items: Array<OctantMenuItem> = modes.map((choice) => {
    const ChoiceIcon = iconForVisibleMode(choice, separate);
    return {
      description: modeDescriptions[choice],
      icon: <ChoiceIcon size={16} />,
      label: modeLabels[choice],
      value: choice,
    };
  });

  if (modes.length <= 1) {
    const switcher = (
      <p className="mode-switcher__solo window-no-drag">
        <span className="mode-switcher__context">{modeLabels[activeMode]}</span>
      </p>
    );
    return switcher;
  }

  const switcher =
    props.presentation === "buttons" ? (
      <div
        aria-label="Workspace mode"
        className="modeswitch window-no-drag"
        data-oct-mode-count={modes.length}
        data-oct-modeswitch="icons"
        role="group"
      >
        <span className="modeswitch__tray">
          {modes.map((choice) => {
            const ChoiceIcon = iconForVisibleMode(choice, separate);
            const active = activeMode === choice;
            return (
              <OctantTooltip key={choice} label={modeLabels[choice]}>
                <OctantButton
                  {...(active ? { "aria-current": "page" as const } : {})}
                  aria-label={modeLabels[choice]}
                  className="mode window-no-drag"
                  onClick={() => select(choice)}
                  type="button"
                  variant="bare"
                >
                  <span aria-hidden="true" className="mode__icon-frame">
                    <ChoiceIcon className="icon" size={16} />
                  </span>
                  <span className="mode-label">{modeLabels[choice]}</span>
                </OctantButton>
              </OctantTooltip>
            );
          })}
        </span>
      </div>
    ) : (
      <OctantMenu
        items={items}
        onValueChange={(value) => {
          const choice = modes.find((candidate) => candidate === value);
          if (choice !== undefined) select(choice);
        }}
        trigger={
          <>
            <span className="mode-switcher__context">{modeLabels[activeMode]}</span>
            <ChevronDown aria-hidden="true" className="icon mode-caret" size={16} />
          </>
        }
        triggerClassName="mode-trigger"
        triggerLabel={`Workspace mode, ${modeLabels[activeMode]}`}
        value={activeMode}
      />
    );

  return switcher;
}

/**
 * Work is a conversation surface beside Code; keep the folder mark when Chat stands apart.
 */
export function iconForVisibleMode(mode: OctantMode, separate: boolean): IconComponent<16> {
  if (mode === "work" && !separate) return MessageSquare;
  return modeIcons[mode];
}
