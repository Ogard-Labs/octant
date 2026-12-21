import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { IconComponent } from "../ui/icons";
import { CHECKOUT_UNREADABLE_TITLE, checkoutUnreadableReason } from "./checkoutUnreadableReason";

/**
 * The one state every tool that reads a thread's checkout draws when it
 * cannot: Files, Terminal, Review, Tests and Run and debug. One title, the
 * reason in one sentence, and one action: Try again where reading again can
 * help, or the one step that does help when it cannot. Four titles and three
 * kinds of action said one fact four ways.
 */
export function CheckoutUnreadable(props: {
  /** The host's sentence, or the tool's own; worded for the person here. */
  readonly reason: string;
  /** Reads the checkout again. */
  readonly onRetry?: () => void;
  /** The one step that helps when reading again cannot, in place of Try again. */
  readonly action?: {
    readonly label: string;
    readonly onClick: () => void;
    readonly glyph?: IconComponent;
  };
}) {
  const action =
    props.action ??
    (props.onRetry === undefined ? undefined : { label: "Try again", onClick: props.onRetry });
  return (
    <OctantEmpty
      {...(action === undefined ? {} : { action })}
      message={checkoutUnreadableReason(props.reason)}
      role="alert"
      state="warning"
      title={CHECKOUT_UNREADABLE_TITLE}
    />
  );
}
