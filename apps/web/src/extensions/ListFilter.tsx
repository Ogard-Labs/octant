import { useRef } from "react";
import { OctantIconButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { Search, X } from "../ui/icons";

/** The field that narrows a long list on this page, with its own way to clear it. */
export function ListFilter(props: {
  readonly label: string;
  readonly placeholder: string;
  readonly clearLabel: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="extensions-settings__installed-filter">
      <Search aria-hidden="true" size={16} />
      <OctantInput
        aria-label={props.label}
        onChange={(event) => props.onChange(event.currentTarget.value)}
        placeholder={props.placeholder}
        ref={field}
        type="search"
        value={props.value}
      />
      {props.value === "" ? null : (
        <OctantIconButton
          className="extensions-settings__installed-filter-clear"
          label={props.clearLabel}
          onClick={() => {
            props.onChange("");
            field.current?.focus();
          }}
          type="button"
        >
          <X aria-hidden="true" size={16} />
        </OctantIconButton>
      )}
    </div>
  );
}
