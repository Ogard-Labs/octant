import { useEffect, useRef, useState, type Ref } from "react";
import { Check, ChevronDown } from "../ui/icons";
import { OctantMenu } from "../ui/base/OctantMenu";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";

/** Sentinel meaning “use the provider default” rather than a declared value. */
export const DEFAULT_LEVEL_ID = "__default__";
/**
 * The one word for "no level asked for". Nothing is sent, so the provider runs
 * at its own default level; it does not adapt per turn, which "Auto" claimed.
 */
export const DEFAULT_LEVEL_LABEL = "Default";

/**
 * “medium” reads as “Medium” beside the model the control belongs to. A
 * provider's “xhigh” capitalised as “Xhigh”, which reads as a typo, so it is
 * spelled out.
 */
export function levelLabel(value: string): string {
  if (value === "xhigh") return "Extra high";
  return value.length === 0 ? value : `${value[0]?.toUpperCase() ?? ""}${value.slice(1)}`;
}

const LEVEL_RANK = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

/**
 * Levels read from least to most thinking. A provider may list them the other
 * way round; names this list does not know keep the provider's own order.
 */
export function orderedLevels(values: ReadonlyArray<string>): ReadonlyArray<string> {
  if (!values.every((value) => LEVEL_RANK.includes(value))) return values;
  return [...values].sort((a, b) => LEVEL_RANK.indexOf(a) - LEVEL_RANK.indexOf(b));
}

/** Default first, then every declared level, as the level list and a menu offer them. */
export function levelItems(values: ReadonlyArray<string>): SettingProps["items"] {
  return [
    { value: DEFAULT_LEVEL_ID, label: DEFAULT_LEVEL_LABEL },
    ...orderedLevels(values).map((value) => ({ value, label: levelLabel(value) })),
  ];
}

export interface SettingProps {
  readonly label: string;
  readonly items: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChoose: (value: string) => void;
}

/**
 * The choice just made, shown until the thread's saved value comes back over
 * its round trip. Reading only the saved one made the setting snap back to the
 * old value after every choice and then jump.
 */
function usePendingChoice<Value>(saved: Value, disabled: boolean) {
  const [pending, setPending] = useState<{ readonly value: Value }>();
  const previousDisabled = useRef(disabled);
  useEffect(() => setPending(undefined), [saved]);
  useEffect(() => {
    if (previousDisabled.current && !disabled) setPending(undefined);
    previousDisabled.current = disabled;
  }, [disabled]);
  return {
    value: pending === undefined ? saved : pending.value,
    show: (value: Value) => setPending({ value }),
  };
}

/** How much the model thinks: every level in a column under the provider's own name for it. */
export function LevelList(props: SettingProps & { readonly ref?: Ref<HTMLDivElement> }) {
  const choice = usePendingChoice(props.value, props.disabled);
  return (
    <div ref={props.ref}>
      <p aria-hidden="true" className="composer-model-picker__settings-head">
        {props.label}
      </p>
      <OctantToggleGroup<string>
        aria-label={props.label}
        className="composer-model-picker__levels"
        disabled={props.disabled}
        onValueChange={(next) => {
          const chosen = next[0];
          if (chosen === undefined) return;
          choice.show(chosen);
          props.onChoose(chosen);
        }}
        orientation="vertical"
        value={[choice.value]}
      >
        {props.items.map((item) => (
          <OctantToggleGroupItem
            className="composer-model-picker__level"
            disabled={props.disabled}
            key={item.value}
            value={item.value}
          >
            {item.label}
            {item.value === choice.value ? <Check aria-hidden="true" size={16} /> : null}
          </OctantToggleGroupItem>
        ))}
      </OctantToggleGroup>
    </div>
  );
}

/** Any other setting: its name, its value and a menu of the rest. */
export function SettingMenuRow(props: SettingProps) {
  const choice = usePendingChoice(props.value, props.disabled);
  const chosen = props.items.find((item) => item.value === choice.value)?.label ?? "";
  return (
    <OctantMenu
      align="end"
      items={props.items}
      onValueChange={(next) => {
        choice.show(next);
        props.onChoose(next);
      }}
      trigger={
        <>
          <span className="composer-model-picker__setting-label">{props.label}</span>
          <span className="composer-model-picker__setting-value">{chosen}</span>
          <ChevronDown
            aria-hidden="true"
            className="composer-model-picker__setting-chevron"
            size={12}
          />
        </>
      }
      triggerClassName="composer-model-picker__setting-row"
      triggerDisabled={props.disabled}
      triggerLabel={`${props.label}: ${chosen}`}
      value={choice.value}
    />
  );
}

/** A faster tier beside the standard one is on or off, so it is a switch. */
export function TierSwitchRow(props: {
  readonly ariaLabel: string;
  readonly disabled: boolean;
  /** The faster tier's value and its name as the provider's list has it. */
  readonly fast: { readonly id: string; readonly label: string };
  readonly isFast: boolean;
  readonly onToggle: (fast: boolean) => void;
}) {
  const choice = usePendingChoice(props.isFast, props.disabled);
  const title =
    props.fast.id === "priority"
      ? "Priority speed"
      : props.fast.id === "fast"
        ? "Fast mode"
        : props.fast.label;
  return (
    <div
      aria-label={props.ariaLabel}
      className="composer-model-picker__tier-row"
      role="group"
      title="Faster tokens when available"
    >
      <span className="composer-model-picker__setting-label">{title}</span>
      <OctantSwitch
        checked={choice.value}
        disabled={props.disabled}
        label={title}
        onCheckedChange={(next) => {
          choice.show(next);
          props.onToggle(next);
        }}
      />
    </div>
  );
}
