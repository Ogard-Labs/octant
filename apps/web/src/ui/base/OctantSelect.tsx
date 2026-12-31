import { Fragment, useEffect, useId, useRef, useState, type ReactNode, type Ref } from "react";
import {
  Select as AuthoredSelect,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectPortal,
  SelectPositioner,
  SelectTrigger,
  SelectValue,
} from "../shadcn/select";
import { cn } from "../shadcn/utils";

export {
  AuthoredSelect as OctantSelectRoot,
  SelectGroup as OctantSelectGroup,
  SelectGroupLabel as OctantSelectGroupLabel,
  SelectItem as OctantSelectItem,
  SelectPopup as OctantSelectPopup,
  SelectPortal as OctantSelectPortal,
  SelectPositioner as OctantSelectPositioner,
  SelectTrigger as OctantSelectTrigger,
  SelectValue as OctantSelectValue,
};

export interface OctantSelectOption {
  /**
   * What choosing it does, on a second line under its name. Named apart from
   * the `detail` some option lists carry for their own menus, so passing one
   * of those to a select does not change what it draws.
   */
  readonly choiceDetail?: string;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
  readonly id: string;
  readonly label: string;
  /**
   * Options sharing a group render under one label, in the order groups first
   * appear. Ungrouped options render bare, so existing callers are unaffected.
   */
  readonly group?: string;
}

export interface OctantSelectFieldProps {
  readonly "aria-describedby"?: string;
  /** The choice is wrong: the red edge, with the reason in a field error under it. */
  readonly "aria-invalid"?: true | undefined;
  readonly "aria-label"?: string;
  readonly "data-testid"?: string;
  readonly className?: string;
  readonly defaultValue?: string;
  readonly disabled?: boolean;
  readonly id?: string;
  readonly name?: string;
  readonly onValueChange?: (value: string) => void;
  readonly options: ReadonlyArray<OctantSelectOption>;
  readonly placeholder?: ReactNode;
  /**
   * Which edge of the trigger a list wider than it lines up with. In Settings
   * it is "end" unless this says otherwise: a select stands at its row's end,
   * so its list keeps the controls' edge instead of standing out past it on
   * both sides.
   */
  readonly popupAlign?: "start" | "center" | "end";
  readonly triggerClassName?: string;
  /** The button that opens the list, for a dialog that starts in this field. */
  readonly triggerRef?: Ref<HTMLButtonElement> | undefined;
  readonly value?: string;
  readonly variant?: "default" | "bare";
}

/**
 * Base UI rejects an empty item value, but product filters still use "" for
 * "all" / "default". Encode only at the recipe boundary.
 */
const EMPTY_SELECT_VALUE = "octant-select:empty";

function encodeSelectValue(id: string): string {
  return id === "" ? EMPTY_SELECT_VALUE : id;
}

function decodeSelectValue(value: string): string {
  return value === EMPTY_SELECT_VALUE ? "" : value;
}

interface OptionSegment {
  readonly group: string | undefined;
  readonly options: ReadonlyArray<OctantSelectOption>;
}

/** Consecutive options sharing a group become one segment, in first-seen order. */
function segmentOptions(options: ReadonlyArray<OctantSelectOption>): ReadonlyArray<OptionSegment> {
  const segments: Array<{ group: string | undefined; options: Array<OctantSelectOption> }> = [];
  for (const option of options) {
    const last = segments.at(-1);
    if (last !== undefined && last.group === option.group) {
      last.options.push(option);
      continue;
    }
    segments.push({ group: option.group, options: [option] });
  }
  return segments;
}

/**
 * Convenience select for product forms. Compound primitives remain available
 * for advanced layouts.
 */
export function OctantSelectField(props: OctantSelectFieldProps) {
  const initialValue = props.defaultValue ?? props.value ?? props.options[0]?.id ?? "";
  const [uncontrolledValue, setUncontrolledValue] = useState(initialValue);
  const [inSettings, setInSettings] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const reasonIdPrefix = useId();
  const selectedId = props.value ?? uncontrolledValue;
  const selectedOption = props.options.find((option) => option.id === selectedId);
  const popupAlign = props.popupAlign ?? (inSettings ? "end" : undefined);

  useEffect(() => {
    if (props.value !== undefined) return undefined;
    const form = rootRef.current?.closest("form");
    if (form === null || form === undefined) return undefined;
    const onReset = () => {
      setUncontrolledValue(props.defaultValue ?? props.options[0]?.id ?? "");
    };
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, [props.defaultValue, props.options, props.value]);

  const changeValue = (next: string) => {
    if (props.value === undefined) setUncontrolledValue(next);
    props.onValueChange?.(next);
  };
  return (
    <span className="contents" ref={rootRef}>
      <AuthoredSelect
        disabled={props.disabled}
        onOpenChange={(open) => {
          if (open) setInSettings(rootRef.current?.closest(".settings-view") != null);
        }}
        onValueChange={(value) => {
          if (typeof value !== "string") return;
          const next = decodeSelectValue(value);
          changeValue(next);
        }}
        // No option matches: nothing is chosen. Told of a value that has left the
        // list, Base UI chose the select's first value again by itself.
        value={selectedOption === undefined ? null : encodeSelectValue(selectedId)}
      >
        <SelectTrigger
          aria-describedby={props["aria-describedby"]}
          aria-invalid={props["aria-invalid"]}
          {...(props["aria-label"] === undefined ? {} : { "aria-label": props["aria-label"] })}
          {...(props["data-testid"] === undefined ? {} : { "data-testid": props["data-testid"] })}
          className={cn("window-no-drag", props.triggerClassName, props.className)}
          ref={props.triggerRef}
          {...(props.id === undefined ? {} : { id: props.id })}
          {...(props.variant === undefined ? {} : { variant: props.variant })}
        >
          {/* The recipe encodes "" as a real value, so Base UI never sees an empty
              selection; show the placeholder whenever no option matches. With no
              placeholder either, Base UI fell back to printing the encoded value,
              and an empty Project planner read "octant-select:empty". */}
          {/* One line that ellipsizes: a long label otherwise ran out of the
              trigger and pushed its chevron past a narrow drawer's edge. */}
          <SelectValue className="min-w-0 truncate" placeholder={props.placeholder}>
            {selectedOption?.label ?? props.placeholder ?? ""}
          </SelectValue>
        </SelectTrigger>
        <SelectPortal>
          {/* Above an open dialog (its viewport stacks at 51): a select inside
              Add endpoint's dialog opened its list underneath, out of reach. */}
          <SelectPositioner
            alignItemWithTrigger={false}
            {...(popupAlign === undefined ? {} : { align: popupAlign })}
            className="z-[var(--oct-z-popup)] outline-none window-no-drag"
            sideOffset={4}
          >
            {/* A list whose choices say what they do is as wide as the
              composer's Access list, or a sentence wrapped to three lines in a
              list as narrow as its button. */}
            <SelectPopup
              {...(props.options.some((option) => option.choiceDetail !== undefined)
                ? {
                    "data-choice-detail": true,
                    // Taller too: at 18rem the fifth two-line choice was cut.
                    className:
                      "w-[332px] max-w-(--available-width) max-h-[min(24rem,var(--available-height,24rem))]",
                  }
                : inSettings
                  ? { "data-fits-select": true }
                  : {})}
            >
              {segmentOptions(props.options).map((segment, index) => {
                const items = segment.options.map((option, optionIndex) => {
                  const reasonId = `${reasonIdPrefix}-${String(index)}-${String(optionIndex)}`;
                  // A disabled option's reason stands where its detail would.
                  const secondLine = option.disabledReason ?? option.choiceDetail;
                  return (
                    <SelectItem
                      disabled={option.disabled}
                      key={encodeSelectValue(option.id)}
                      value={encodeSelectValue(option.id)}
                      // The option is still named by its label alone; the second
                      // line is its description, not part of its name.
                      {...(secondLine === undefined
                        ? {}
                        : {
                            "aria-label": option.label,
                            "aria-describedby": reasonId,
                          })}
                    >
                      {/* A disabled option says why on a second line, where a
                        pointer-less reader sees it too; a native title showed
                        only on hover. */}
                      {secondLine !== undefined ? (
                        <>
                          <span className="block truncate">{option.label}</span>
                          <span className="block whitespace-normal oct-menu-detail" id={reasonId}>
                            {secondLine}
                          </span>
                        </>
                      ) : (
                        option.label
                      )}
                    </SelectItem>
                  );
                });
                if (segment.group === undefined) {
                  return <Fragment key={`ungrouped-${index}`}>{items}</Fragment>;
                }
                return (
                  <SelectGroup key={`${segment.group}-${index}`}>
                    <SelectGroupLabel>{segment.group}</SelectGroupLabel>
                    {items}
                  </SelectGroup>
                );
              })}
            </SelectPopup>
          </SelectPositioner>
        </SelectPortal>
      </AuthoredSelect>
      {props.name === undefined ? null : (
        <input name={props.name} type="hidden" value={selectedId} />
      )}
    </span>
  );
}
