import type { OctantMode } from "@octant/contracts/modes";
import type { ModeSwitcherPresentation } from "@octant/contracts/shell";
import {
  ChevronDown,
  Code,
  FolderOpen,
  MessageSquare,
  Network,
  type IconComponent,
} from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { ORCHESTRATOR_DESCRIPTION, ORCHESTRATOR_LABEL } from "./orchestratorView";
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

/** What the switch offers: a mode, or Code narrowed to its coordinators. */
type SwitchChoice = OctantMode | "orchestrator";
const choiceLabel = (choice: SwitchChoice): string =>
  choice === "orchestrator" ? ORCHESTRATOR_LABEL : modeLabels[choice];
const choiceDescription = (choice: SwitchChoice): string =>
  choice === "orchestrator" ? ORCHESTRATOR_DESCRIPTION : modeDescriptions[choice];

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
  /**
   * Orchestrator, the last choice: Code with its list narrowed to coordinators
   * (shell/orchestratorView.ts). Offered where this is given and Code is
   * enabled. While it is active, choosing Code asks `onSelectMode` for Code
   * although Code is already the server's mode, so the owner can end the view.
   */
  readonly orchestrator?: { readonly active: boolean; readonly onSelect: () => void };
}

/**
 * The setting keeps its stored "buttons"/"dropdown" values. Buttons is the
 * compact icon pair; dropdown still names the current mode. The active
 * surface is marked with `aria-current="page"` in both, so what a screen
 * reader announces never depends on which presentation is on.
 *
 * This is the switch the sidebar's head, the window's row while the sidebar is
 * hidden, and the remote client draw.
 */
export function ModeSwitcher(props: ModeSwitcherProps) {
  const separate = props.separateChat === true;
  const modes: ReadonlyArray<OctantMode> = separate
    ? SEPARATE_MODE_ORDER.filter((mode) => props.modes.includes(mode))
    : visibleModes(props.modes);
  const activeMode: OctantMode = separate ? props.activeMode : visibleModeOf(props.activeMode);
  const orchestrator = modes.includes("code") ? props.orchestrator : undefined;
  const choices: ReadonlyArray<SwitchChoice> =
    orchestrator === undefined ? modes : [...modes, "orchestrator"];
  const activeChoice: SwitchChoice =
    orchestrator?.active === true && activeMode === "code" ? "orchestrator" : activeMode;
  const select = (choice: SwitchChoice) => {
    if (choice === activeChoice) return;
    if (choice === "orchestrator") orchestrator?.onSelect();
    else props.onSelectMode(choice);
  };
  const iconFor = (choice: SwitchChoice): IconComponent<16> =>
    choice === "orchestrator" ? Network : iconForVisibleMode(choice, separate);

  const items: Array<OctantMenuItem> = choices.map((choice) => {
    const ChoiceIcon = iconFor(choice);
    return {
      description: choiceDescription(choice),
      icon: <ChoiceIcon size={16} />,
      label: choiceLabel(choice),
      value: choice,
    };
  });

  if (choices.length <= 1) {
    const switcher = (
      <p className="mode-switcher__solo window-no-drag">
        <span className="mode-switcher__brand">Octant</span>
        <span className="mode-switcher__context">{choiceLabel(activeChoice)}</span>
      </p>
    );
    return switcher;
  }

  const switcher =
    props.presentation === "buttons" ? (
      <div
        aria-label="Workspace mode"
        className="modeswitch window-no-drag"
        data-oct-mode-count={choices.length}
        data-oct-modeswitch="icons"
        role="group"
      >
        <span className="modeswitch__tray">
          {choices.map((choice) => {
            const ChoiceIcon = iconFor(choice);
            const active = activeChoice === choice;
            return (
              <OctantTooltip key={choice} label={choiceLabel(choice)}>
                <OctantButton
                  {...(active ? { "aria-current": "page" as const } : {})}
                  aria-label={choiceLabel(choice)}
                  className="mode window-no-drag"
                  onClick={() => select(choice)}
                  type="button"
                  variant="bare"
                >
                  <span aria-hidden="true" className="mode__icon-frame">
                    <ChoiceIcon className="icon" size={16} />
                  </span>
                  <span className="mode-label">{choiceLabel(choice)}</span>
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
          const choice = choices.find((candidate) => candidate === value);
          if (choice !== undefined) select(choice);
        }}
        trigger={
          <>
            <span className="mode-switcher__brand">Octant</span>
            <span className="mode-switcher__context">{choiceLabel(activeChoice)}</span>
            <ChevronDown aria-hidden="true" className="icon mode-caret" size={16} />
          </>
        }
        triggerClassName="mode-trigger"
        triggerLabel={`Workspace mode, ${choiceLabel(activeChoice)}`}
        value={activeChoice}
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
