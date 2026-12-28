import type { MobileRemoteTransport } from "@octant/client-runtime";
import { sendMobileIssueAction } from "@octant/client-runtime/mobile-issues-client";
import type { CreatedIssue, IssueActionCommand } from "@octant/contracts/issue-actions";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { hapticFailure, hapticSend, hapticSuccess } from "../ui/haptics";
import { issueOutcomeNotice, type IssueNotice } from "./issuePresentation";
import { issuesPlace } from "./issuesPlace";
import { ISSUES_COPY } from "./issuesCopy";

type WithoutRequest<Command> = Command extends unknown ? Omit<Command, "requestId"> : never;
/** An answer as the page builds it; its request id is given when it is sent. */
export type IssueAnswer = WithoutRequest<IssueActionCommand>;

const MOST_UNANSWERED = 20;
/** After this, the same words are a new answer and not a second try. */
const RETRY_WINDOW_MS = 10 * 60_000;

/**
 * Request ids of answers whose outcome never came back, by what they say. The
 * same answer sent again carries the same id, so the computer tells what the
 * first one did instead of posting a comment twice.
 */
const unanswered = new Map<string, { readonly id: string; readonly at: number }>();

function requestIdFor(said: string): string {
  const now = Date.now();
  const earlier = unanswered.get(said);
  const { id, at } =
    earlier !== undefined && now - earlier.at < RETRY_WINDOW_MS
      ? earlier
      : { id: globalThis.crypto.randomUUID(), at: now };
  // Held before it is sent: an answer the page never hears of is one of these.
  unanswered.delete(said);
  unanswered.set(said, { id, at });
  for (const oldest of unanswered.keys()) {
    if (unanswered.size <= MOST_UNANSWERED) break;
    unanswered.delete(oldest);
  }
  return id;
}

export function forgetUnansweredIssueAnswers(): void {
  unanswered.clear();
}

export type IssueAnswerResult =
  | { readonly done: true; readonly created: CreatedIssue | undefined }
  | { readonly done: false; readonly reread: boolean };

/** Sends the person's answers through one computer, one at a time, and says what came of each. */
export function useIssueAnswer(transport: MobileRemoteTransport | undefined): {
  readonly busy: boolean;
  readonly notice: IssueNotice | undefined;
  readonly clearNotice: () => void;
  readonly send: (answer: IssueAnswer) => Promise<IssueAnswerResult>;
} {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<IssueNotice>();
  const sending = useRef(false);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  const send = useCallback(
    async (answer: IssueAnswer): Promise<IssueAnswerResult> => {
      if (transport === undefined || sending.current) return { done: false, reread: false };
      sending.current = true;
      setBusy(true);
      setNotice(undefined);
      hapticSend();
      const said = JSON.stringify([transport.hostId, answer]);
      const reply = await sendMobileIssueAction(transport, {
        ...answer,
        requestId: requestIdFor(said),
      } as IssueActionCommand);
      sending.current = false;
      if (reply.status !== "no-answer") unanswered.delete(said);
      const next: IssueNotice =
        reply.status === "answered"
          ? issueOutcomeNotice(reply.value, answer.kind, answer.forge)
          : {
              tone: "failed",
              text:
                reply.status === "needs-update"
                  ? ISSUES_COPY.needsUpdate
                  : reply.status === "refused"
                    ? ISSUES_COPY.actionsNeedFullAccess
                    : ISSUES_COPY.noAnswer,
            };
      const done = reply.status === "answered" && reply.value.status === "done";
      const unsure =
        reply.status === "no-answer" ||
        (reply.status === "answered" && reply.value.status === "unconfirmed");
      if (done || unsure) issuesPlace.changed();
      // A hidden review keeps its state while React pauses its effects.
      // Always finish the send, but only announce it on the visible page.
      setBusy(false);
      setNotice(next);
      if (!gone.current) {
        AccessibilityInfo.announceForAccessibility(next.text);
        if (done) hapticSuccess();
        else hapticFailure();
      }
      return reply.status === "answered" && reply.value.status === "done"
        ? { done: true, created: reply.value.created }
        : { done: false, reread: reply.status === "answered" };
    },
    [transport],
  );
  const clearNotice = useCallback(() => setNotice(undefined), []);
  return { busy, notice, clearNotice, send };
}
