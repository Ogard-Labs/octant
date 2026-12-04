import type { ReactNode } from "react";
import { AskStack } from "../ui/base/OctantApprovalCard";
import "./pending-requests.css";

/**
 * Every card that asks the person something, docked at the foot of the thread
 * just above the composer in Chat, Work and Code: the provider's questions and
 * approvals, and the tool, sign-in and proposal cards beside them. They are
 * actionable state: kept here, the answer is never separated from the message
 * field by a long transcript, and the reply that asked still says it waits.
 * Nothing that asks is drawn inside the composer or in the conversation.
 */
export function PendingRequests(props: { readonly children: ReactNode }) {
  return <AskStack className="thread-pending-requests thread-column">{props.children}</AskStack>;
}
