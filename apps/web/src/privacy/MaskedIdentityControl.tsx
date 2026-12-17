import { useState, type ReactNode } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import {
  revealIdentityHint,
  revealIdentityLabel,
  type MaskedValueKind,
} from "./hideAccountIdentities";
import "./masked-identity.css";

export interface MaskedIdentityControlProps {
  readonly value: string;
  readonly kind: MaskedValueKind;
  readonly className?: string;
  readonly interactive?: boolean;
}

function identityClassName(...parts: ReadonlyArray<string | undefined>): string {
  return parts.filter((part): part is string => part !== undefined && part !== "").join(" ");
}

/**
 * The reveal control and its stylesheet. Loaded with the view that draws a
 * hidden identity, not on the first paint of the shell.
 */
export function MaskedIdentityControl(props: MaskedIdentityControlProps): ReactNode {
  const [revealed, setRevealed] = useState(false);
  const placeholder = (
    <span
      aria-hidden="true"
      className="masked-identity__placeholder"
      style={{ width: `${String(Math.max(props.value.length, 4))}ch` }}
    >
      {"•".repeat(Math.max(props.value.length, 4))}
    </span>
  );
  if (props.interactive === false) {
    return (
      <span className={identityClassName("masked-identity", props.className)} data-masked="true">
        {placeholder}
      </span>
    );
  }
  const open = revealed;
  const control = (
    <OctantButton
      className={identityClassName(
        "masked-identity",
        "h-auto p-0 inline select-text",
        props.className,
      )}
      data-masked={open ? "false" : "true"}
      data-revealed={open ? "true" : "false"}
      onBlur={() => setRevealed(false)}
      onClick={() => setRevealed((shown) => !shown)}
      type="button"
      variant="bare"
      {...(open ? {} : { "aria-label": revealIdentityLabel(props.kind) })}
    >
      {open ? props.value : placeholder}
    </OctantButton>
  );
  // Keep this one button mounted: wrapping it only while masked remounted it
  // on reveal, so it lost focus and blur never hid the value again.
  return (
    <OctantTooltip disabled={open} label={revealIdentityHint(props.kind)} side="top">
      {control}
    </OctantTooltip>
  );
}
