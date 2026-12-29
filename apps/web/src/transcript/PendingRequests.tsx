import { useContext, type ReactNode } from "react";
import { useFrozenBar } from "../composer/frozenBarScope";
import { AskStack } from "../ui/base/OctantApprovalCard";
import { ThreadAsksContext, ThreadFocusRequestContext, ThreadOpeningContext } from "./threadAsks";
import "./pending-requests.css";

/**
 * Every card that asks the person something, docked at the foot of the thread
 * just above the composer in Chat, Work and Code: the provider's questions and
 * approvals, the tool, sign-in and proposal cards beside them, and then the
 * pane's own asks (`ThreadAsksContext`). They are actionable state: kept here,
 * the answer is never separated from the message field by a long transcript,
 * and the reply that asked still says it waits. Nothing that asks is drawn
 * inside the composer or in the conversation.
 */
export function PendingRequests(props: { readonly children: ReactNode }) {
  const paneAsks = useContext(ThreadAsksContext);
  const opening = useContext(ThreadOpeningContext);
  const focusRequest = useContext(ThreadFocusRequestContext);
  // A move that holds the thread refuses every answer, and its frozen bar
  // stands where the composer was; the pane's asks wait with the composer.
  const held = useFrozenBar() !== undefined;
  return (
    <AskStack
      className="thread-pending-requests thread-column"
      {...(focusRequest === undefined ? {} : { focusRequest })}
      opening={opening}
    >
      {props.children}
      {held ? null : paneAsks}
    </AskStack>
  );
}
