import type { ChoicePillProps } from "./ChoicePill";

type Option = ChoicePillProps<string>["options"][number];

/** The native menu has one line for both the name and its distinguishing path. */
export function choiceMenuLabel(option: Option): string {
  return option.detail ? `${option.label} · ${option.detail}` : option.label;
}

/** Keep the same button and spoken name on SwiftUI, Compose and the fallback.
 * A destination with a separate caption can name the action on the button.
 * Its original value still has a check mark inside the menu. */
export function choicePillLabels(
  props: Pick<ChoicePillProps<string>, "options" | "selected" | "selectedLabel" | "title">,
) {
  const chosen = props.options.find((option) => option.id === props.selected);
  return {
    label: props.selectedLabel ?? chosen?.label ?? props.title,
    spoken:
      chosen === undefined || props.selectedLabel === props.title
        ? props.title
        : `${props.title}, ${choiceMenuLabel(chosen)}`,
  };
}
