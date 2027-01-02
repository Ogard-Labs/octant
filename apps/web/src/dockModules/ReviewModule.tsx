import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
import { unavailable } from "./moduleState";
import { ReviewWorkspace } from "../gitHistory/ReviewWorkspace";
import { decodeThreadId } from "@octant/contracts";
import { Suspense } from "react";
import type { CodeLineNotesSendResult } from "../checkout/CodeLineNotes";
import { sendFollowUpFromOutside } from "../checkout/followUpFromOutside";
import type { CheckoutThreadController } from "../checkout/useCheckoutThreadController";

type Props = Pick<
  ThreadUtilityDockContentProps,
  | "checkoutThreadClient"
  | "checkoutThreadController"
  | "codeDiffLayout"
  | "checkoutThreadView"
  | "hostBridge"
  | "onOpenFile"
  | "onOpenGit"
  | "pullRequestReviewClient"
  | "serverUrl"
  | "subject"
  | "windowCapability"
  | "agentRunClient"
  | "requestedAgentReview"
  | "requestedCodeReviewFile"
  | "onAgentReviewBack"
  | "onFullReview"
>;

const LINE_NOTES_REFUSED: CodeLineNotesSendResult = {
  status: "refused",
  message: "The thread did not accept the notes; its reason shows there.",
};

/** Sends line notes as one ordinary follow-up. */
export async function sendLineNotesAsFollowUp(
  controller: Pick<CheckoutThreadController, "sendFollowUp">,
  message: string,
): Promise<CodeLineNotesSendResult> {
  const outcome = await sendFollowUpFromOutside(controller, message);
  return outcome.status === "sent" ? { status: "sent" } : LINE_NOTES_REFUSED;
}

export default function ReviewModule(props: Props) {
  if (props.subject.mode !== THREAD_ROUTE.checkout) {
    return unavailable("review", "Open a thread with a checkout.");
  }
  const threadId = decodeThreadId(props.subject.threadId);
  const controller = props.checkoutThreadController;
  // Line notes go out as an ordinary follow-up through the thread's own
  // controller, so the host applies the same mode and access checks as the
  // composer. Only the controller showing this thread may send for it.
  const sendsForThread =
    controller?.activeView !== undefined &&
    String(controller.activeView.thread.id) === String(threadId);
  const lineNotesSendUnavailable = !sendsForThread
    ? "Open this thread to send its notes."
    : controller.turnStatus === "sending" || controller.turnStatus === "running"
      ? "Send when the current turn finishes. Your notes are kept."
      : undefined;
  return (
    <Suspense fallback={<OctantEmpty state="loading" title="Loading review" />}>
      <ReviewWorkspace
        {...(props.onFullReview === undefined ? {} : { onFullReview: props.onFullReview })}
        {...(props.requestedCodeReviewFile === undefined
          ? {}
          : { requestedCodeReviewFile: props.requestedCodeReviewFile })}
        {...(props.agentRunClient === undefined ? {} : { agentRunClient: props.agentRunClient })}
        {...(props.requestedAgentReview === undefined
          ? {}
          : { requestedAgentReview: props.requestedAgentReview })}
        {...(props.onAgentReviewBack === undefined
          ? {}
          : { onAgentReviewBack: props.onAgentReviewBack })}
        {...(props.checkoutThreadClient === undefined
          ? {}
          : { client: props.checkoutThreadClient })}
        {...(props.codeDiffLayout === undefined ? {} : { defaultDiffLayout: props.codeDiffLayout })}
        {...(props.checkoutThreadView === undefined ? {} : { view: props.checkoutThreadView })}
        threadId={threadId}
        {...(controller === undefined || !sendsForThread
          ? {}
          : {
              onSendLineNotes: (message: string) => sendLineNotesAsFollowUp(controller, message),
            })}
        {...(lineNotesSendUnavailable === undefined ? {} : { lineNotesSendUnavailable })}
        {...(props.subject.checkoutId === undefined
          ? {}
          : { checkoutId: props.subject.checkoutId })}
        {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
        onOpenFile={props.onOpenFile}
        {...(props.onOpenGit === undefined ? {} : { onCommit: props.onOpenGit })}
        {...(props.pullRequestReviewClient === undefined
          ? {}
          : { pullRequestReviewClient: props.pullRequestReviewClient })}
        {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
        {...(props.windowCapability === undefined
          ? {}
          : { windowCapability: props.windowCapability })}
      />
    </Suspense>
  );
}
