import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type { BrowserToolApproval } from "@octant/contracts/browser-automation-rpc";
import { useCallback, useContext, useEffect, useState } from "react";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useRequestRereadMs,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { samePollingData } from "../polling/samePollingData";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { announceShellSettingsWritten } from "../shell/shellSettingsNotifications";
import { useSayInThread } from "../shell/threadNotices";
import { ThreadFocusRequestContext } from "../transcript/threadAsks";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { browserApprovalDetail, browserApprovalSummary } from "../browser/browserProfileCopy";

/**
 * A CLI waiting on this answer has no turn the window can see, so the window
 * looks often enough that the person is asked while still at the terminal.
 */
const POLL_MS = 1_500;

export interface TerminalBrowserApprovalPromptProps {
  readonly client: Pick<BrowserAutomationClient, "listApprovals" | "decideApproval">;
  readonly threadId: string;
  readonly threadTitle: string;
  readonly className?: string;
}

/**
 * Asks the person before a program in one of this checkout thread's terminals
 * opens a new site in the thread's Browser.
 *
 * In Code, the host's Browser approval service is asked by a terminal's
 * Browser grant, and by the thread's own agent to hand the page over for a
 * sign-in and before an upload or a download save: a managed checkout turn's site
 * asks go through its own operation approval. A Private site ask listed here
 * came from a terminal, and the card says so, because the person must not
 * mistake it for the thread's own agent. A site ask that names a signed-in
 * profile is the agent's: a terminal's grant cannot reach a profile. An
 * upload or a save is the agent's too, since a terminal's grant cannot
 * transfer a file, and its card is the one a folder thread shows.
 */
export function TerminalBrowserApprovalPrompt(props: TerminalBrowserApprovalPromptProps) {
  const [approvals, setApprovals] = useState<ReadonlyArray<BrowserToolApproval>>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const sayInThread = useSayInThread();
  const listApprovals = props.client.listApprovals;

  const revision = useThreadActivityRevision("toolApprovals");

  // A different thread or client starts clean; a notice never clears the list.
  useEffect(() => {
    setApprovals([]);
  }, [listApprovals, props.threadId]);

  const refresh = useCallback(
    async (signal: AbortSignal) => {
      if (listApprovals === undefined) return;
      try {
        const listed = await listApprovals(signal);
        if (signal.aborted) return;
        const mine = listed.filter(
          (approval) =>
            approval.mode === THREAD_ROUTE.checkout &&
            String(approval.threadId) === String(props.threadId),
        );
        setApprovals((current) => (samePollingData(current, mine) ? current : mine));
      } catch {
        if (!signal.aborted) setApprovals([]);
      }
    },
    [listApprovals, props.threadId],
  );
  // Notices stay the fast path; fall back to short polling only when push
  // notices are unavailable.
  useVisibleRefresh(
    refresh,
    revision,
    useRequestRereadMs(revision === undefined ? POLL_MS : THREAD_ACTIVITY_RECOVERY_MS),
  );

  const focusRequestId = useContext(ThreadFocusRequestContext)?.requestId;
  const pending =
    (focusRequestId === undefined
      ? undefined
      : approvals.find((approval) => String(approval.approvalId) === focusRequestId)) ??
    approvals[0];
  if (pending === undefined || props.client.decideApproval === undefined) return null;

  const decide = async (decision: "approved" | "denied", remember?: "site" | "profile") => {
    if (busy || props.client.decideApproval === undefined) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const settled = await props.client.decideApproval({
        approvalId: pending.approvalId,
        decision,
        ...(remember === "site" ? { remember: true } : {}),
        ...(remember === "profile" ? { rememberProfile: true } : {}),
      });
      setApprovals((current) =>
        current.filter((approval) => approval.approvalId !== pending.approvalId),
      );
      if (!settled) {
        // The card is gone with the request, so the thread's pill says it.
        sayInThread?.(props.threadId, {
          tone: "neutral",
          text:
            pending.secretInput !== undefined
              ? `The agent's request to fill “${pending.secretInput.label}” on ${pending.origin} had already ended, so nothing was typed.`
              : pending.signIn !== undefined
                ? `The agent's sign-in request for ${pending.origin} had already ended.`
                : pending.upload !== undefined
                  ? `The agent's upload to ${pending.origin} had already ended, so nothing was sent.`
                  : pending.download !== undefined
                    ? `The agent's download from ${pending.origin} had already ended, so nothing was saved.`
                    : `The terminal's request to open ${pending.origin} had already ended, so nothing was let through.`,
        });
      } else if (decision === "approved" && remember !== undefined) {
        announceShellSettingsWritten();
      }
    } catch {
      setMessage("The answer could not be sent. The request is still open; try again.");
    } finally {
      setBusy(false);
    }
  };

  // The thread's own agent asks the person to sign in through the same list;
  // that question, like an exact-source script permission or one call of a
  // tool the page declares, is never remembered.
  if (
    pending.signIn !== undefined ||
    pending.script !== undefined ||
    pending.pageTool !== undefined ||
    pending.secretInput !== undefined
  ) {
    return (
      <OctantApprovalCard
        actions={
          <>
            <AskAnswer disabled={busy} onClick={() => void decide("denied")} tone="way-out">
              Cancel
            </AskAnswer>
            <AskAnswer
              grantsAccess
              disabled={busy}
              onClick={() => void decide("approved")}
              tone="proceed"
            >
              {pending.secretInput !== undefined
                ? "Fill secret"
                : pending.pageTool !== undefined
                  ? "Call once"
                  : pending.script === undefined
                    ? "Continue"
                    : "Run once"}
            </AskAnswer>
          </>
        }
        {...(props.className === undefined ? {} : { className: props.className })}
        detail={
          pending.script === undefined
            ? browserApprovalDetail(pending)
            : `Thread: ${props.threadTitle}. ${browserApprovalDetail(pending)}`
        }
        context={
          pending.script === undefined ? undefined : (
            <AskWell copyable label="The script it asks to run" text={pending.script.source} />
          )
        }
        error={message}
        // A sign-in or a secret hands the page to the person for one entry; a
        // script or a page's tool is a call the agent asks permission to make.
        kind={
          pending.signIn !== undefined || pending.secretInput !== undefined
            ? "sign-in"
            : "permission"
        }
        label={
          pending.secretInput !== undefined
            ? "Browser secret"
            : pending.pageTool !== undefined
              ? "Browser page tool"
              : pending.script === undefined
                ? "Browser sign-in"
                : "Browser script permission"
        }
        requestId={String(pending.approvalId)}
        summary={browserApprovalSummary(pending)}
      />
    );
  }

  // "Always allow" covers this direction, this site and this thread's
  // checkout, never a whole profile.
  if (pending.upload !== undefined || pending.download !== undefined) {
    return (
      <OctantApprovalCard
        actions={
          <>
            <AskAnswer disabled={busy} onClick={() => void decide("denied")} tone="way-out">
              Deny
            </AskAnswer>
            <AskAnswer
              grantsAccess
              disabled={busy}
              onClick={() => void decide("approved", "site")}
              tone="quiet"
            >
              Always allow
            </AskAnswer>
            <AskAnswer
              grantsAccess
              disabled={busy}
              onClick={() => void decide("approved")}
              tone="proceed"
            >
              {pending.download === undefined ? "Upload once" : "Save once"}
            </AskAnswer>
          </>
        }
        {...(props.className === undefined ? {} : { className: props.className })}
        detail={browserApprovalDetail(pending)}
        error={message}
        kind="permission"
        label={
          pending.download === undefined ? "Browser upload approval" : "Browser download approval"
        }
        requestId={String(pending.approvalId)}
        summary={browserApprovalSummary(pending)}
      />
    );
  }

  return (
    <OctantApprovalCard
      actions={
        <>
          <AskAnswer disabled={busy} onClick={() => void decide("denied")} tone="way-out">
            Deny
          </AskAnswer>
          {pending.script === undefined ? (
            <AskAnswer
              grantsAccess
              disabled={busy}
              onClick={() => void decide("approved", "site")}
              tone="quiet"
            >
              Always allow
            </AskAnswer>
          ) : null}
          {pending.script === undefined && pending.profile !== undefined ? (
            <AskAnswer
              grantsAccess
              disabled={busy}
              onClick={() => void decide("approved", "profile")}
              tone="quiet"
            >
              Allow all sites in this profile
            </AskAnswer>
          ) : null}
          <AskAnswer
            grantsAccess
            disabled={busy}
            onClick={() => void decide("approved")}
            tone="proceed"
          >
            Approve once
          </AskAnswer>
        </>
      }
      {...(props.className === undefined ? {} : { className: props.className })}
      // A terminal's grant reaches Private pages only, so a site ask that
      // names a profile is the thread's own agent on a signed-in page.
      detail={
        pending.profile === undefined
          ? `Asked by a program in a terminal of “${props.threadTitle}”, not by this thread's agent`
          : browserApprovalDetail(pending)
      }
      error={message}
      kind="permission"
      label={
        pending.profile === undefined
          ? "Browser request from a terminal"
          : "Browser origin approval"
      }
      requestId={String(pending.approvalId)}
      summary={
        pending.profile === undefined
          ? `Let the terminal open ${pending.origin} in the Browser?`
          : browserApprovalSummary(pending)
      }
    />
  );
}
