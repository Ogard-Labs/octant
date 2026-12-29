import { useEffect, useRef, useState, type Ref } from "react";
import type { HelpersOfStartedThreads, ThreadHelperModel } from "@octant/contracts";
import {
  threadHelperModelOptions,
  type ThreadHelperModelOption,
} from "@octant/domain/thread-helper-model-policy";
import { ChevronDown } from "../ui/icons";
import { OctantMenu } from "../ui/base/OctantMenu";
import type { AgentsModelSettings } from "./agentsModelSettings";

/** The footer row's name. The interface calls every agent a thread starts an agent. */
export const AGENTS_ROW_LABEL = "Agents";
/** The title the picker's list takes while it chooses the agents' model. */
export const AGENTS_LIST_TITLE = "Agents' model";

export type AgentsMenuValue = ThreadHelperModelOption;

const SETTINGS_WORDS: Readonly<Record<HelpersOfStartedThreads, string>> = {
  "thread-model": "the thread's model",
  "model-roles": "model roles",
};

/** Use Settings, named with what Settings says now. */
export function agentsUseSettingsLabel(settings: HelpersOfStartedThreads): string {
  return `Use Settings (${SETTINGS_WORDS[settings]})`;
}

const LABELS: Readonly<Record<Exclude<AgentsMenuValue, "settings">, string>> = {
  "thread-model": "The thread's model",
  "model-roles": "Model roles",
  model: "Choose a model…",
};

/**
 * What each choice means, under its label. While Settings says the thread's
 * model, Use Settings and The thread's model run the agents on the same model
 * now, so each line says what a later change does to it.
 */
const HELP: Readonly<Record<AgentsMenuValue, string>> = {
  settings: "Changes when you change the choice in Settings.",
  "thread-model": "Stays this way, whatever Settings says.",
  "model-roles": "Picks the model for each kind of work.",
  model: "Runs every agent on one model you pick.",
};

/**
 * The row's choices. Model roles is offered once roles are set up, and stays
 * listed while it is the thread's choice so the row can still name it.
 */
export function agentsMenuItems(
  settings: AgentsModelSettings,
  choice: ThreadHelperModel | undefined,
): ReadonlyArray<{
  readonly value: AgentsMenuValue;
  readonly label: string;
  readonly description: string;
}> {
  return threadHelperModelOptions({
    rolesSetUp: settings.rolesSetUp || choice?.kind === "model-roles",
  }).map((value) => ({
    value,
    label: value === "settings" ? agentsUseSettingsLabel(settings.settings) : LABELS[value],
    description: HELP[value],
  }));
}

/**
 * What the row says the thread's agents run on: the choice in words, or the
 * picked model's name with its reasoning level.
 */
export function agentsRowValue(input: {
  readonly settings: AgentsModelSettings;
  readonly choice: ThreadHelperModel | undefined;
  /** The picked model's name as the picker's list shows it. */
  readonly modelName: (choice: Extract<ThreadHelperModel, { kind: "model" }>) => string;
  /** The picked model's reasoning level in the footer's words, when it has one. */
  readonly levelName: (choice: Extract<ThreadHelperModel, { kind: "model" }>) => string | undefined;
}): string {
  const { choice } = input;
  if (choice === undefined) return agentsUseSettingsLabel(input.settings.settings);
  if (choice.kind !== "model") return LABELS[choice.kind];
  const level = input.levelName(choice);
  return level === undefined ? input.modelName(choice) : `${input.modelName(choice)} · ${level}`;
}

/**
 * The Agents row of the picker's footer, in the footer's row pattern: its
 * name leading, its value and a chevron trailing, the whole row opening its
 * menu.
 */
export function AgentsSettingRow(props: {
  readonly items: ReturnType<typeof agentsMenuItems>;
  readonly value: AgentsMenuValue;
  readonly valueText: string;
  readonly disabled: boolean;
  readonly onChoose: (value: AgentsMenuValue) => void;
  readonly triggerRef: Ref<HTMLButtonElement>;
}) {
  // The saved choice comes back over a round trip; the row names the choice
  // just made meanwhile, so it never snaps back to the old one first.
  const [pending, setPending] = useState<string>();
  const previousDisabled = useRef(props.disabled);
  useEffect(() => setPending(undefined), [props.value, props.valueText]);
  useEffect(() => {
    if (previousDisabled.current && !props.disabled) setPending(undefined);
    previousDisabled.current = props.disabled;
  }, [props.disabled]);
  const shown = pending ?? props.valueText;
  return (
    <OctantMenu
      align="end"
      items={props.items}
      onValueChange={(next) => {
        const item = props.items.find((candidate) => candidate.value === next);
        if (item === undefined) return;
        // Choose a model… opens the list; the row changes once a model is chosen.
        if (item.value !== "model") setPending(item.label);
        props.onChoose(item.value);
      }}
      trigger={
        <>
          <span className="composer-model-picker__setting-label">{AGENTS_ROW_LABEL}</span>
          <span className="composer-model-picker__setting-value">{shown}</span>
          <ChevronDown
            aria-hidden="true"
            className="composer-model-picker__setting-chevron"
            size={12}
          />
        </>
      }
      triggerClassName="composer-model-picker__setting-row"
      triggerDisabled={props.disabled}
      triggerLabel={`${AGENTS_ROW_LABEL}: ${shown}`}
      triggerRef={props.triggerRef}
      value={props.value}
    />
  );
}
