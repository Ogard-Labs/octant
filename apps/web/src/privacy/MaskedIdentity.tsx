import { lazy, Suspense, type ReactNode } from "react";
import { useHideAccountIdentities, type MaskedValueKind } from "./hideAccountIdentities";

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

const MaskedIdentityControl = lazy(async () => {
  const module = await import("./MaskedIdentityControl");
  return { default: module.MaskedIdentityControl };
});

/**
 * One account identity as drawn on screen. With the setting off this is the
 * value, and with a class the same span it used to be. With it on, the real
 * value is not in the tree until reveal: a placeholder of similar width
 * stands in, and a click (or Enter or Space) swaps the value in. Blur puts
 * the placeholder back, so a popover that closes or a Tab away re-masks
 * without a timer that would cut a screen-reader short.
 *
 * The reveal control and its stylesheet load with the view that needs them,
 * not on the first paint of the shell.
 */
export function MaskedIdentity(props: MaskedIdentityProps): ReactNode {
  const hiding = useHideAccountIdentities();
  if (props.value === "") return null;
  if (!hiding) {
    return props.className === undefined ? (
      props.value
    ) : (
      <span className={props.className}>{props.value}</span>
    );
  }
  return (
    <Suspense
      fallback={
        <span
          aria-hidden="true"
          className={props.className}
          data-masked="true"
          style={{ display: "inline-block", width: `${String(Math.max(props.value.length, 4))}ch` }}
        >
          {"•".repeat(Math.max(props.value.length, 4))}
        </span>
      }
    >
      <MaskedIdentityControl {...props} />
    </Suspense>
  );
}
