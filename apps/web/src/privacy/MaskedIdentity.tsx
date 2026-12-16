import { useState, type ReactNode } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import {
  revealIdentityHint,
  revealIdentityLabel,
  useHideAccountIdentities,
  type MaskedValueKind,
} from "./hideAccountIdentities";
import "./masked-identity.css";

export interface MaskedIdentityProps {
  readonly value: string;
  readonly kind: MaskedValueKind;
  readonly className?: string;
  /**
   * When false, the placeholder is not a control: the identity sits inside
   * another button or link that cannot nest one. Reveal happens on a surface
   * that can take a control of its own.
   */
  readonly interactive?: boolean;
}

function identityClassName(...parts: ReadonlyArray<string | undefined>): string {
  return parts.filter((part): part is string => part !== undefined && part !== "").join(" ");
}

/**
 * One account identity as drawn on screen. With the setting off this is the
 * value, and with a class the same span it used to be. With it on, the real
 * value is not in the tree until reveal: a placeholder of similar width
 * stands in, and a click (or Enter or Space) swaps the value in. Blur puts
 * the placeholder back, so a popover that closes or a Tab away re-masks
 * without a timer that would cut a screen-reader short.
 */
export function MaskedIdentity(props: MaskedIdentityProps): ReactNode {
  const hiding = useHideAccountIdentities();
  const [revealed, setRevealed] = useState(false);
  if (props.value === "") return null;
  if (!hiding) {
    return props.className === undefined ? (
      props.value
    ) : (
      <span className={props.className}>{props.value}</span>
    );
  }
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
