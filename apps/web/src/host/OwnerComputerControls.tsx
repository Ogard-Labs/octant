import type { OwnerSpoke } from "@octant/client-runtime";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { useSettingsDisplay } from "../privacy/displayMask";
import { openExternalUrl } from "../shell/openExternalUrl";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";

/** A browser passkey can act only at that computer's origin. Keep its address out of the masked DOM. */
export function OwnerComputerLink(props: { readonly url: string; readonly label: string }) {
  const display = useSettingsDisplay();
  return display.enabled ? (
    <OctantButton
      type="button"
      size="sm"
      variant="secondary"
      onClick={() => openExternalUrl(undefined, props.url)}
    >
      {props.label}
    </OctantButton>
  ) : (
    <a
      className={octantButtonClassName({ size: "sm", variant: "secondary" })}
      href={props.url}
      rel="noopener noreferrer"
      target="_blank"
    >
      {props.label}
    </a>
  );
}

/** BrowserOwnerSection supplies the same projected names as its alerts. The select
 * also renders a hidden value, so resolve the alias back to an ID on selection. */
export function OwnerComputerPicker(props: {
  readonly label: string;
  readonly computers: ReadonlyArray<OwnerSpoke>;
  readonly current: OwnerSpoke | undefined;
  readonly disabled: boolean;
  readonly onSelect: (id: string) => void;
}) {
  const display = useSettingsDisplay();
  const optionId = (computer: OwnerSpoke) => (display.enabled ? computer.name : computer.memberId);
  return (
    <label>
      Computer
      <OctantSelectField
        aria-label={props.label}
        disabled={props.disabled}
        value={props.current === undefined ? "" : optionId(props.current)}
        options={props.computers.map((computer) => ({
          id: optionId(computer),
          label: computer.name,
        }))}
        onValueChange={(value) => {
          const selected = props.computers.find((computer) => optionId(computer) === value);
          if (selected) props.onSelect(selected.memberId);
        }}
      />
    </label>
  );
}
