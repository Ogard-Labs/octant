import type { RightUtilityDockSurfaceId } from "../shell/rightUtilityDockModel";
import { ToolUnavailable, type ToolUnavailableProps } from "../shell/ToolUnavailable";
import { RefreshCw } from "../ui/icons";
import { CHECKOUT_UNREADABLE_TITLE, checkoutUnreadableReason } from "./checkoutUnreadableReason";

/**
 * What every tool that reads a thread's checkout says when it cannot: Files,
 * Terminal, Review, Tests and Run and debug. One title, the reason in one
 * sentence, and one action: Try again where reading again can help, or the one
 * step that does help when it cannot. Four titles and three kinds of action
 * said one fact four ways.
 */
export function CheckoutUnreadable(props: {
  readonly tool: RightUtilityDockSurfaceId;
  /** The host's sentence, or the tool's own; worded for the person here. */
  readonly reason: string;
  /** Reads the checkout again. */
  readonly onRetry?: () => void;
  /** The one step that helps when reading again cannot, in place of Try again. */
  readonly action?: ToolUnavailableProps["action"];
}) {
  const action =
    props.action ??
    (props.onRetry === undefined
      ? undefined
      : { label: "Try again", onClick: props.onRetry, glyph: RefreshCw });
  return (
    <ToolUnavailable
      {...(action === undefined ? {} : { action })}
      reason={checkoutUnreadableReason(props.reason)}
      failed
      title={CHECKOUT_UNREADABLE_TITLE}
      tool={props.tool}
    />
  );
}
